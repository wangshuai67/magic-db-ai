package com.magicsqlai.service.impl;

import com.baomidou.mybatisplus.core.conditions.query.LambdaQueryWrapper;
import com.baomidou.mybatisplus.core.conditions.update.LambdaUpdateWrapper;
import com.magicsqlai.common.BusinessException;
import com.magicsqlai.common.DbContextSwitcher;
import com.magicsqlai.config.BackupTaskSchemaInitializer;
import com.magicsqlai.config.DynamicDataSource;
import com.magicsqlai.dto.BackupTaskCreateDTO;
import com.magicsqlai.entity.BackupRecord;
import com.magicsqlai.entity.BackupTask;
import com.magicsqlai.entity.DataSource;
import com.magicsqlai.mapper.BackupRecordMapper;
import com.magicsqlai.mapper.BackupTaskMapper;
import com.magicsqlai.mapper.DataSourceMapper;
import com.magicsqlai.service.BackupService;
import com.magicsqlai.service.DataSourcePasswordCrypto;
import com.magicsqlai.common.SqlDialectHelper;
import com.magicsqlai.utils.SqlIdentifierUtils;
import com.magicsqlai.vo.BackupTaskVO;
import jakarta.annotation.PostConstruct;
import jakarta.annotation.PreDestroy;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.jdbc.core.ConnectionCallback;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;

import java.io.BufferedReader;
import java.io.BufferedWriter;
import java.io.ByteArrayInputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.InputStreamReader;
import java.io.Reader;
import java.io.OutputStream;
import java.io.OutputStreamWriter;
import java.io.UncheckedIOException;
import java.io.Writer;
import java.nio.charset.StandardCharsets;
import java.nio.file.AtomicMoveNotSupportedException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.Paths;
import java.nio.file.StandardCopyOption;
import java.sql.Blob;
import java.sql.Clob;
import java.sql.Connection;
import java.sql.DatabaseMetaData;
import java.sql.ResultSet;
import java.sql.ResultSetMetaData;
import java.sql.SQLException;
import java.sql.Types;
import java.time.LocalDateTime;
import java.util.*;
import java.util.concurrent.ArrayBlockingQueue;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.RejectedExecutionException;
import java.util.concurrent.ThreadPoolExecutor;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.zip.GZIPInputStream;
import java.util.zip.GZIPOutputStream;

@Slf4j
@Service
@RequiredArgsConstructor
public class BackupServiceImpl implements BackupService {

    private final BackupRecordMapper backupRecordMapper;
    private final DataSourceMapper dataSourceMapper;
    private final DataSourcePasswordCrypto passwordCrypto;

    @Autowired
    private BackupTaskMapper backupTaskMapper;

    @Autowired
    private BackupTaskSchemaInitializer backupTaskSchemaInitializer;

    private static final AtomicInteger BACKUP_THREAD_SEQUENCE = new AtomicInteger();
    private static final long TASK_PROGRESS_PERSIST_INTERVAL_MS = 500L;
    private static final Set<String> TERMINAL_TASK_STATUSES = Set.of("COMPLETED", "FAILED", "CANCELED");

    private final Map<String, RunningBackupTask> runningBackupTasks = new ConcurrentHashMap<>();
    private final ExecutorService backupTaskExecutor = new ThreadPoolExecutor(
            2,
            2,
            0L,
            TimeUnit.MILLISECONDS,
            new ArrayBlockingQueue<>(32),
            runnable -> {
                Thread thread = new Thread(runnable, "backup-task-" + BACKUP_THREAD_SEQUENCE.incrementAndGet());
                thread.setDaemon(true);
                return thread;
            },
            new ThreadPoolExecutor.AbortPolicy());

    @Value("${app.backup.dir:./backups}")
    private String backupDir;

    @PostConstruct
    public void initializeBackupTaskSupport() {
        backupTaskSchemaInitializer.initialize();
        LocalDateTime now = LocalDateTime.now();
        LambdaUpdateWrapper<BackupTask> interrupted = new LambdaUpdateWrapper<>();
        interrupted.in(BackupTask::getStatus, "PENDING", "RUNNING", "CANCELING")
                .set(BackupTask::getStatus, "FAILED")
                .set(BackupTask::getCancelable, 0)
                .set(BackupTask::getCurrentStep, "任务已中断")
                .set(BackupTask::getErrorMessage, "应用退出导致任务中断，请重新发起")
                .set(BackupTask::getFinishedAt, now)
                .set(BackupTask::getUpdatedAt, now);
        int recovered = backupTaskMapper.update(null, interrupted);
        if (recovered > 0) {
            log.warn("[backup-task] marked {} interrupted tasks as FAILED", recovered);
        }
    }

    @PreDestroy
    public void shutdownBackupTaskExecutor() {
        backupTaskExecutor.shutdownNow();
    }
    @Override
    public List<BackupRecord> listBackups(Long dataSourceId) {
        LambdaQueryWrapper<BackupRecord> wrapper = new LambdaQueryWrapper<>();
        if (dataSourceId != null) {
            wrapper.eq(BackupRecord::getDataSourceId, dataSourceId);
        }
        wrapper.orderByDesc(BackupRecord::getCreateTime);
        return backupRecordMapper.selectList(wrapper);
    }

    @Override
    public BackupRecord createBackup(Long dataSourceId, String databaseName, String name,
                                      String backupType, boolean includeData, boolean includeStructure,
                                      boolean compressed) throws SQLException {
        return executeBackup(dataSourceId, databaseName, name, backupType,
                includeData, includeStructure, compressed, BackupProgressListener.NOOP);
    }

    @Override
    public BackupTaskVO createTask(BackupTaskCreateDTO request) {
        if (request == null) {
            throw new BusinessException("任务参数不能为空");
        }
        String taskType = normalizeTaskType(request.getTaskType());
        DataSource dataSource;
        BackupRecord sourceBackup = null;
        if ("RESTORE".equals(taskType)) {
            if (request.getBackupId() == null) {
                throw new BusinessException("恢复任务必须选择备份记录");
            }
            sourceBackup = backupRecordMapper.selectById(request.getBackupId());
            if (sourceBackup == null || !"completed".equalsIgnoreCase(sourceBackup.getStatus())) {
                throw new BusinessException("只能恢复已完成的备份");
            }
            if (sourceBackup.getFilePath() == null || !Files.isRegularFile(Paths.get(sourceBackup.getFilePath()))) {
                throw new BusinessException("备份文件不存在，请重新创建备份");
            }
            if (request.getDataSourceId() == null) {
                request.setDataSourceId(sourceBackup.getDataSourceId());
            }
            if (request.getDatabaseName() == null || request.getDatabaseName().isBlank()) {
                request.setDatabaseName(sourceBackup.getDatabaseName());
            }
        } else if (!Boolean.TRUE.equals(request.getIncludeData())
                && !Boolean.TRUE.equals(request.getIncludeStructure())) {
            throw new BusinessException("备份内容不能为空，请至少选择数据或结构");
        }
        if (request.getDataSourceId() == null) {
            throw new BusinessException("数据源不能为空");
        }
        if (request.getDatabaseName() == null || request.getDatabaseName().isBlank()) {
            throw new BusinessException("数据库不能为空");
        }
        dataSource = getDataSource(request.getDataSourceId());

        LocalDateTime now = LocalDateTime.now();
        BackupTask task = new BackupTask();
        task.setTaskId(UUID.randomUUID().toString());
        task.setTaskType(taskType);
        task.setTitle(buildTaskTitle(taskType, request, dataSource, sourceBackup));
        task.setDataSourceId(request.getDataSourceId());
        task.setDatabaseName(request.getDatabaseName().trim());
        task.setBackupId(request.getBackupId());
        task.setStatus("PENDING");
        task.setProgress(0);
        task.setCurrentStep("等待开始");
        task.setCompletedUnits(0L);
        task.setSuccessUnits(0L);
        task.setFailedUnits(0L);
        task.setCancelable(1);
        task.setCreatedAt(now);
        task.setUpdatedAt(now);
        backupTaskMapper.insert(task);

        RunningBackupTask runningTask = new RunningBackupTask(task, copyTaskRequest(request));
        runningBackupTasks.put(task.getTaskId(), runningTask);
        BackupTaskVO snapshot = toTaskVO(task);
        try {
            backupTaskExecutor.execute(() -> executeTask(runningTask));
        } catch (RejectedExecutionException e) {
            runningBackupTasks.remove(task.getTaskId());
            backupTaskMapper.deleteById(task.getTaskId());
            throw new BusinessException("后台备份任务较多，请稍后重试");
        }
        return snapshot;
    }

    @Override
    public BackupTaskVO getTask(String taskId) {
        BackupTask task = backupTaskMapper.selectById(taskId);
        if (task == null) {
            throw new BusinessException(404, "备份任务不存在: " + taskId);
        }
        return toTaskVO(task);
    }

    @Override
    public List<BackupTaskVO> listTasks(Long dataSourceId, int limit) {
        int safeLimit = Math.max(1, Math.min(limit, 100));
        LambdaQueryWrapper<BackupTask> wrapper = new LambdaQueryWrapper<>();
        if (dataSourceId != null) {
            wrapper.eq(BackupTask::getDataSourceId, dataSourceId);
        }
        wrapper.orderByDesc(BackupTask::getCreatedAt).last("LIMIT " + safeLimit);
        return backupTaskMapper.selectList(wrapper).stream().map(this::toTaskVO).toList();
    }

    @Override
    public BackupTaskVO cancelTask(String taskId) {
        BackupTask task = backupTaskMapper.selectById(taskId);
        if (task == null) {
            throw new BusinessException("备份任务不存在: " + taskId);
        }
        if (TERMINAL_TASK_STATUSES.contains(task.getStatus())) {
            return toTaskVO(task);
        }

        task.setStatus("CANCELING");
        task.setCancelable(0);
        task.setCurrentStep("正在安全停止，将在当前表或语句完成后停止");
        BackupTask persisted = persistTaskIfCurrentStatus(task, Set.of("PENDING", "RUNNING"));
        if (!"CANCELING".equals(persisted.getStatus())) {
            return toTaskVO(persisted);
        }

        RunningBackupTask runningTask = runningBackupTasks.get(taskId);
        if (runningTask == null) {
            markTaskCanceled(persisted);
            return toTaskVO(persisted);
        }
        copyTaskState(runningTask.task, persisted);
        runningTask.cancelRequested.set(true);
        return toTaskVO(persisted);
    }

    @Override
    public void deleteTask(String taskId) {
        BackupTask task = backupTaskMapper.selectById(taskId);
        if (task == null) {
            throw new BusinessException(404, "备份任务不存在: " + taskId);
        }
        if (!TERMINAL_TASK_STATUSES.contains(task.getStatus())) {
            throw new BusinessException(409, "只能删除已完成、失败或已取消的备份任务");
        }
        backupTaskMapper.deleteById(taskId);
    }

    private BackupRecord executeBackup(Long dataSourceId, String databaseName, String name,
                                       String backupType, boolean includeData, boolean includeStructure,
                                       boolean compressed, BackupProgressListener progressListener) throws SQLException {
        progressListener.checkCancellation();
        DataSource ds = getDataSource(dataSourceId);
        JdbcTemplate jt = getJdbcTemplate(ds, databaseName);

        BackupRecord record = new BackupRecord();
        record.setName(name != null ? name : ds.getName() + " — " + databaseName);
        record.setDataSourceId(dataSourceId);
        record.setDatabaseName(databaseName);
        record.setBackupType(backupType != null ? backupType : "full");
        record.setIncludeData(includeData ? 1 : 0);
        record.setIncludeStructure(includeStructure ? 1 : 0);
        record.setCompressed(compressed ? 1 : 0);
        record.setStatus("running");
        backupRecordMapper.insert(record);

        Path tempPath = null;
        try {
            progressListener.update("准备备份", 0, null, true);
            Path[] paths = prepareBackupPaths(record.getId(), compressed);
            Path finalPath = paths[0];
            tempPath = paths[1];

            try (Writer writer = openBackupWriter(tempPath, compressed)) {
                writer.write("-- Magic-DB-AI Backup\n");
                writer.write("-- Source: " + ds.getName() + " / " + databaseName + "\n");
                writer.write("-- Generated at: " + new Date() + "\n\n");

                DbContextSwitcher.switchContext(jt, ds.getDbType(), databaseName, null);
                validateBackupTarget(jt, ds.getDbType(), databaseName);

                List<BackupTable> tables = getBackupTables(jt, ds.getDbType(), databaseName);
                record.setTableCount(tables.size());
                progressListener.update("准备备份", 0, (long) tables.size(), true);
                long totalRows = 0;
                long completedTables = 0;

                for (BackupTable table : tables) {
                    String label = qualifiedLabel(table);
                    progressListener.checkCancellation();
                    progressListener.update("正在备份 " + label, completedTables, (long) tables.size(), false);
                    if (includeStructure) {
                        writer.write("-- ---------- TABLE: " + label + " ----------\n");
                        String ddl = getTableDdl(jt, ds.getDbType(), databaseName, table);
                        writer.write(ddl);
                        writer.write(";\n\n");
                    }
                    if (includeData) {
                        writer.write("-- DATA FOR: " + label + "\n");
                        totalRows += exportTableData(writer, jt, table, ds.getDbType());
                        writer.write("\n");
                    }
                    completedTables++;
                    progressListener.update("已完成 " + label, completedTables, (long) tables.size(), false);
                    progressListener.checkCancellation();
                }

                record.setRowCount(totalRows);
            }

            progressListener.checkCancellation();
            progressListener.update("完成校验", record.getTableCount() == null ? 0L : record.getTableCount().longValue(),
                    record.getTableCount() == null ? null : record.getTableCount().longValue(), true);
            moveTempFile(tempPath, finalPath);
            tempPath = null;
            record.setFileSize(Files.size(finalPath));
            record.setFilePath(finalPath.toAbsolutePath().toString());
            record.setStatus("completed");
        } catch (BackupTaskCanceledException e) {
            deleteTempFile(tempPath);
            record.setStatus("canceled");
            record.setErrorMsg(null);
            log.info("Backup canceled for dataSourceId={} recordId={}", dataSourceId, record.getId());
        } catch (Exception e) {
            deleteTempFile(tempPath);
            record.setStatus("failed");
            record.setErrorMsg(truncate(e.getMessage(), 500));
            log.error("Backup failed for dataSourceId={}", dataSourceId, e);
        }

        backupRecordMapper.updateById(record);
        return record;
    }
    @Override
    public Path downloadBackup(Long backupId) {
        // 这三种「拿不到文件」的情况都带 404：下载接口是 ResponseEntity<Resource>，
        // 靠 BusinessException.code 才能让 BackupController 把 HTTP 状态也降下来。
        // 否则客户端拿到的是 HTTP 200 + JSON 错误体，会被当成备份内容存成 .sql。
        BackupRecord record = backupRecordMapper.selectById(backupId);
        if (record == null) throw new BusinessException(404, "备份记录不存在");
        if (record.getFilePath() == null) throw new BusinessException(404, "备份数据不可用（备份失败或未完成）");
        Path path = Paths.get(record.getFilePath());
        if (!Files.exists(path)) throw new BusinessException(404, "备份文件已不存在，请重新备份");
        try {
            if (!Files.isRegularFile(path)) throw new BusinessException("Backup file is not readable");
            return path;
        } catch (BusinessException e) {
            throw e;
        } catch (Exception e) {
            throw new BusinessException("读取备份文件失败: " + e.getMessage());
        }
    }

    @Override
    public void deleteBackup(Long backupId) {
        BackupRecord record = backupRecordMapper.selectById(backupId);
        if (record != null && record.getFilePath() != null) {
            try {
                Files.deleteIfExists(Paths.get(record.getFilePath()));
            } catch (IOException e) {
                log.warn("Failed to delete backup file: {}", record.getFilePath(), e);
            }
        }
        backupRecordMapper.deleteById(backupId);
    }

    // --- File storage ---

    private Path[] prepareBackupPaths(Long backupId, boolean compressed) {
        try {
            Path dir = Paths.get(backupDir);
            Files.createDirectories(dir);
            String ext = compressed ? ".sql.gz" : ".sql";
            String fileName = "backup_" + backupId + "_" + System.currentTimeMillis() + ext;
            return new Path[]{dir.resolve(fileName), dir.resolve(fileName + ".tmp")};
        } catch (IOException e) {
            throw new BusinessException("Create backup directory failed: " + e.getMessage());
        }
    }

    private Writer openBackupWriter(Path tempPath, boolean compressed) {
        try {
            OutputStream output = Files.newOutputStream(tempPath);
            if (compressed) {
                output = new GZIPOutputStream(output);
            }
            return new BufferedWriter(new OutputStreamWriter(output, StandardCharsets.UTF_8));
        } catch (IOException e) {
            throw new BusinessException("Write backup file failed: " + e.getMessage());
        }
    }

    private void moveTempFile(Path tempPath, Path finalPath) {
        try {
            try {
                Files.move(tempPath, finalPath, StandardCopyOption.ATOMIC_MOVE, StandardCopyOption.REPLACE_EXISTING);
            } catch (AtomicMoveNotSupportedException e) {
                Files.move(tempPath, finalPath, StandardCopyOption.REPLACE_EXISTING);
            }
        } catch (IOException e) {
            throw new BusinessException("Finalize backup file failed: " + e.getMessage());
        }
    }

    private void deleteTempFile(Path tempPath) {
        if (tempPath == null) return;
        try {
            Files.deleteIfExists(tempPath);
        } catch (IOException e) {
            log.warn("Failed to delete temp backup file: {}", tempPath, e);
        }
    }

    // --- SQL generation helpers ---

    /**
     * DbContextSwitcher intentionally logs and tolerates context-switch failures because it is shared by
     * interactive tools. A backup must be stricter: continuing on the previous catalog would create a
     * misleading empty or wrong-database backup marked as completed.
     */
    private void validateBackupTarget(JdbcTemplate jt, String dbType, String databaseName) {
        if (databaseName == null || databaseName.isBlank()) return;

        String upper = dbType == null ? "" : dbType.toUpperCase(Locale.ROOT);
        if ("SQLITE".equals(upper)) {
            List<String> attached = jt.query(
                    "PRAGMA database_list",
                    (rs, rowNum) -> rs.getString("name"));
            if (attached.stream().noneMatch(databaseName::equalsIgnoreCase)) {
                throw new BusinessException("Backup target SQLite database is not attached: " + databaseName);
            }
            return;
        }

        String currentCatalog = queryCurrentCatalog(jt, upper);
        if (requiresCatalogValidation(upper) && (currentCatalog == null || currentCatalog.isBlank())) {
            throw new BusinessException("Backup target database is not active: " + databaseName);
        }
        if (currentCatalog != null && !currentCatalog.isBlank()
                && !databaseName.equalsIgnoreCase(currentCatalog)) {
            throw new BusinessException("Backup target database mismatch: requested " + databaseName
                    + ", current " + currentCatalog);
        }
    }

    private boolean requiresCatalogValidation(String upperDbType) {
        return Set.of(
                "MYSQL", "MARIADB", "TIDB", "OCEANBASE", "DORIS", "STARROCKS", "GBASE8A",
                "PERCONA", "MATRIXONE", "GREPTIMEDB", "AURORA_MYSQL", "BYCONITY",
                "CLICKHOUSE", "POSTGRESQL", "OPENGAUSS", "GAUSSDB", "COCKROACHDB",
                "TIMESCALEDB", "EDB", "NEON", "SUPABASE", "RISINGWAVE", "MATERIALIZE", "CRATEDB",
                "AURORA_POSTGRESQL", "AZURE_SQL", "AZURE_SYNAPSE", "BABELFISH",
                "KINGBASE", "KINGBASE_ES", "REDSHIFT", "SQLSERVER", "H2")
                .contains(upperDbType);
    }

    private String queryCurrentCatalog(JdbcTemplate jt, String upperDbType) {
        if (Set.of("MYSQL", "MARIADB", "TIDB", "OCEANBASE", "DORIS", "STARROCKS", "GBASE8A",
                "PERCONA", "MATRIXONE", "GREPTIMEDB", "AURORA_MYSQL")
                .contains(upperDbType)) {
            return jt.queryForObject("SELECT DATABASE()", String.class);
        }
        if ("CLICKHOUSE".equals(upperDbType) || "BYCONITY".equals(upperDbType)) {
            return jt.queryForObject("SELECT currentDatabase()", String.class);
        }
        if (Set.of("POSTGRESQL", "OPENGAUSS", "GAUSSDB", "COCKROACHDB", "KINGBASE", "KINGBASE_ES", "REDSHIFT",
                "TIMESCALEDB", "EDB", "NEON", "SUPABASE", "RISINGWAVE", "MATERIALIZE", "CRATEDB",
                "AURORA_POSTGRESQL")
                .contains(upperDbType)) {
            return jt.queryForObject("SELECT current_database()", String.class);
        }
        if ("SQLSERVER".equals(upperDbType) || "AZURE_SQL".equals(upperDbType)
                || "AZURE_SYNAPSE".equals(upperDbType) || "BABELFISH".equals(upperDbType)) {
            return jt.queryForObject("SELECT DB_NAME()", String.class);
        }
        if ("H2".equals(upperDbType)) {
            return jt.queryForObject("SELECT CURRENT_CATALOG", String.class);
        }
        return null;
    }

    /**
     * 备份只有 databaseName 一个作用域入参（对应对象树的「数据库节点」），所以枚举口径必须和
     * MetadataServiceImpl.getTables 的 SchemaStrategy 一致，否则备份出来的东西和用户在树上看到的不是一回事：
     * <ul>
     *   <li>CATALOG_ONLY（MySQL 系）：库=catalog，没有 schema 层，schema 恒为 null；</li>
     *   <li>CATALOG_THEN_SCHEMA（PG / SQL Server 系）：库节点 = 该 catalog 下<b>全部</b> schema 的并集，
     *       不能写死 'public' / 当前 schema；</li>
     *   <li>SCHEMA_ONLY（Oracle / DM）：库节点<b>本身就是</b> schema，必须按 owner 过滤 ALL_TABLES，
     *       不能用 USER_TABLES —— 那是连接用户自己的表，和请求的 schema 无关。</li>
     * </ul>
     * 每张表都带上自己的 schema 返回，后续 DDL / 数据导出全部用限定名，不再依赖会话上下文
     * （PG 的 search_path 在库级作用域下会被 DbContextSwitcher 设成库名，本就指不到任何 schema）。
     */
    private List<BackupTable> getBackupTables(JdbcTemplate jt, String dbType, String databaseName) {
        String upper = dbType == null ? "" : dbType.toUpperCase(Locale.ROOT);

        if (Set.of("MYSQL", "MARIADB", "TIDB", "OCEANBASE", "DORIS", "STARROCKS", "GBASE8A", "CLICKHOUSE").contains(upper)) {
            return jt.queryForList(
                            "SELECT TABLE_NAME FROM INFORMATION_SCHEMA.TABLES WHERE TABLE_SCHEMA = '"
                                    + safeLiteral(databaseName) + "' AND TABLE_TYPE = 'BASE TABLE' ORDER BY TABLE_NAME",
                            String.class)
                    .stream().map(name -> new BackupTable(null, name)).toList();
        }

        if (Set.of("POSTGRESQL", "OPENGAUSS", "GAUSSDB", "COCKROACHDB", "KINGBASE", "KINGBASE_ES", "GREENPLUM",
                "REDSHIFT", "SUNDB").contains(upper)) {
            return jt.query(
                    "SELECT schemaname, tablename FROM pg_tables"
                            + " WHERE schemaname NOT IN ('pg_catalog', 'information_schema')"
                            + " AND schemaname NOT LIKE 'pg\\_toast%' AND schemaname NOT LIKE 'pg\\_temp%'"
                            + " ORDER BY schemaname, tablename",
                    (rs, rowNum) -> new BackupTable(rs.getString(1), rs.getString(2)));
        }

        if (Set.of("ORACLE", "DM").contains(upper)) {
            String owner = databaseName == null ? null : databaseName.trim();
            if (owner == null || owner.isBlank()) {
                // 没给 schema 就只能退回连接用户自己的表。
                return jt.queryForList("SELECT TABLE_NAME FROM USER_TABLES ORDER BY TABLE_NAME", String.class)
                        .stream().map(name -> new BackupTable(null, name)).toList();
            }
            return jt.query(
                    "SELECT OWNER, TABLE_NAME FROM ALL_TABLES WHERE OWNER = ?"
                            + " AND NESTED = 'NO' AND SECONDARY = 'N' AND TABLE_NAME NOT LIKE 'BIN$%'"
                            + " ORDER BY TABLE_NAME",
                    (rs, rowNum) -> new BackupTable(rs.getString(1), rs.getString(2)),
                    owner.toUpperCase(Locale.ROOT));
        }

        if ("SQLITE".equals(upper)) {
            return jt.queryForList(
                            "SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY name",
                            String.class)
                    .stream().map(name -> new BackupTable(null, name)).toList();
        }

        // SQL Server / DB2 / H2 等：INFORMATION_SCHEMA 本身就限定在当前 catalog，把 schema 一起取回来。
        return jt.query(
                "SELECT TABLE_SCHEMA, TABLE_NAME FROM INFORMATION_SCHEMA.TABLES"
                        + " WHERE TABLE_TYPE = 'BASE TABLE' ORDER BY TABLE_SCHEMA, TABLE_NAME",
                (rs, rowNum) -> new BackupTable(rs.getString(1), rs.getString(2)));
    }

    /** 保留 String 版本供既有单测与只关心表名的调用方使用。 */
    private List<String> getTables(JdbcTemplate jt, String dbType, String databaseName) {
        return getBackupTables(jt, dbType, databaseName).stream().map(BackupTable::name).toList();
    }

    private String safeLiteral(String value) {
        return value == null ? "" : value.replace("'", "''");
    }

    /** schema 已知就输出 "schema"."table"，否则退回裸表名（MySQL / SQLite 这类没有 schema 层的方言）。 */
    private String qualify(BackupTable table, String dbType) {
        String name = SqlIdentifierUtils.quoteId(table.name(), dbType);
        if (table.schema() == null || table.schema().isBlank()) {
            return name;
        }
        return SqlIdentifierUtils.quoteId(table.schema(), dbType) + "." + name;
    }

    private String getTableDdl(JdbcTemplate jt, String dbType, String databaseName, String tableName) {
        return getTableDdl(jt, dbType, databaseName, new BackupTable(null, tableName));
    }

    private String getTableDdl(JdbcTemplate jt, String dbType, String databaseName, BackupTable table) {
        String tableName = table.name();
        // Use SHOW CREATE TABLE for MySQL family
        String upper = dbType.toUpperCase();
        if (Set.of("MYSQL", "MARIADB", "TIDB", "OCEANBASE", "DORIS", "STARROCKS", "GBASE8A", "CLICKHOUSE").contains(upper)) {
            try {
                Map<String, Object> row = jt.queryForMap("SHOW CREATE TABLE " + qualify(table, dbType));
                for (Object val : row.values()) {
                    String s = val != null ? val.toString() : null;
                    if (s != null && s.toUpperCase().startsWith("CREATE")) return s;
                }
            } catch (Exception ignored) {}
        }

        if ("SQLITE".equals(upper)) {
            String ddl = jt.queryForObject(
                    "SELECT sql FROM sqlite_master WHERE type = 'table' AND name = ?",
                    String.class,
                    tableName);
            if (ddl != null && !ddl.isBlank()) {
                return ddl;
            }
        }

        // Fallback: generate CREATE TABLE from metadata
        return generateCreateTable(jt, dbType, table);
    }

    private String generateCreateTable(JdbcTemplate jt, String dbType, String tableName) {
        return generateCreateTable(jt, dbType, new BackupTable(null, tableName));
    }

    private String generateCreateTable(JdbcTemplate jt, String dbType, BackupTable table) {
        String tableName = table.name();
        TableMetadata metadata = jt.execute((ConnectionCallback<TableMetadata>) connection ->
                readTableMetadata(connection, table.schema(), tableName));
        if (metadata == null || metadata.columns().isEmpty()) {
            throw new BusinessException("Unable to read table metadata: " + qualifiedLabel(table));
        }

        StringBuilder sb = new StringBuilder();
        sb.append("CREATE TABLE ").append(qualify(table, dbType)).append(" (\n");

        List<String> definitions = new ArrayList<>();
        for (ColumnMetadata column : metadata.columns()) {
            StringBuilder definition = new StringBuilder("  ");
            definition.append(SqlIdentifierUtils.quoteId(column.name(), dbType))
                    .append(" ")
                    .append(renderColumnType(column, dbType));
            definition.append(SqlDialectHelper.nullabilityAndDefaultSql(
                    dbType, !column.nullable(), column.defaultValue()));
            definitions.add(definition.toString());
        }
        if (!metadata.primaryKeys().isEmpty()) {
            String primaryKey = metadata.primaryKeys().stream()
                    .map(column -> SqlIdentifierUtils.quoteId(column, dbType))
                    .reduce((left, right) -> left + ", " + right)
                    .orElse("");
            definitions.add("  PRIMARY KEY (" + primaryKey + ")");
        }

        sb.append(String.join(",\n", definitions));
        sb.append("\n)");
        return sb.toString();
    }

    private TableMetadata readTableMetadata(Connection connection, String tableName) throws SQLException {
        return readTableMetadata(connection, null, tableName);
    }

    /**
     * 枚举阶段拿到的 schema 优先，拿不到才退回连接自身的 schema —— 库级备份下连接的 schema 往往
     * 不是这张表所在的 schema（PG 的 search_path 被设成了库名，Oracle 的 CURRENT_SCHEMA 也不影响元数据）。
     */
    private TableMetadata readTableMetadata(Connection connection, String tableSchema, String tableName)
            throws SQLException {
        DatabaseMetaData metadata = connection.getMetaData();
        String catalog = safeCatalog(connection);
        String schema = (tableSchema != null && !tableSchema.isBlank()) ? tableSchema : safeSchema(connection);

        List<ColumnMetadata> columns = readColumns(metadata, catalog, schema, tableName);
        if (columns.isEmpty() && schema != null) {
            columns = readColumns(metadata, catalog, null, tableName);
        }
        if (columns.isEmpty() && catalog != null) {
            columns = readColumns(metadata, null, schema, tableName);
        }
        if (columns.isEmpty()) {
            columns = readColumns(metadata, null, null, tableName);
        }

        List<String> primaryKeys = readPrimaryKeys(metadata, catalog, schema, tableName);
        if (primaryKeys.isEmpty() && schema != null) {
            primaryKeys = readPrimaryKeys(metadata, catalog, null, tableName);
        }
        if (primaryKeys.isEmpty() && catalog != null) {
            primaryKeys = readPrimaryKeys(metadata, null, schema, tableName);
        }
        if (primaryKeys.isEmpty()) {
            primaryKeys = readPrimaryKeys(metadata, null, null, tableName);
        }
        return new TableMetadata(columns, primaryKeys);
    }

    private List<ColumnMetadata> readColumns(DatabaseMetaData metadata, String catalog, String schema,
                                               String tableName) throws SQLException {
        List<ColumnMetadata> columns = new ArrayList<>();
        try (ResultSet rs = metadata.getColumns(catalog, schema, tableName, null)) {
            while (rs.next()) {
                int size = rs.getInt("COLUMN_SIZE");
                if (rs.wasNull()) size = 0;
                int scale = rs.getInt("DECIMAL_DIGITS");
                if (rs.wasNull()) scale = 0;
                columns.add(new ColumnMetadata(
                        rs.getInt("ORDINAL_POSITION"),
                        rs.getString("COLUMN_NAME"),
                        rs.getInt("DATA_TYPE"),
                        rs.getString("TYPE_NAME"),
                        size,
                        scale,
                        rs.getInt("NULLABLE") != DatabaseMetaData.columnNoNulls,
                        rs.getString("COLUMN_DEF")));
            }
        }
        columns.sort(Comparator.comparingInt(ColumnMetadata::ordinal));
        return columns;
    }

    private List<String> readPrimaryKeys(DatabaseMetaData metadata, String catalog, String schema,
                                          String tableName) throws SQLException {
        Map<Short, String> keys = new TreeMap<>();
        try (ResultSet rs = metadata.getPrimaryKeys(catalog, schema, tableName)) {
            while (rs.next()) {
                keys.put(rs.getShort("KEY_SEQ"), rs.getString("COLUMN_NAME"));
            }
        }
        return new ArrayList<>(keys.values());
    }

    private String safeCatalog(Connection connection) {
        try {
            return connection.getCatalog();
        } catch (SQLException ignored) {
            return null;
        }
    }

    private String safeSchema(Connection connection) {
        try {
            return connection.getSchema();
        } catch (SQLException | AbstractMethodError ignored) {
            return null;
        }
    }

    private String renderColumnType(ColumnMetadata column, String dbType) {
        String typeName = column.typeName();
        if (typeName == null || typeName.isBlank()) {
            typeName = "VARCHAR";
        }
        if (typeName.contains("(")) {
            return typeName;
        }

        return switch (column.jdbcType()) {
            case Types.CHAR, Types.VARCHAR, Types.NCHAR, Types.NVARCHAR,
                    Types.BINARY, Types.VARBINARY -> renderSizedType(typeName, column.size(), dbType);
            case Types.DECIMAL, Types.NUMERIC -> column.size() > 0
                    ? typeName + "(" + column.size() + "," + Math.max(column.scale(), 0) + ")"
                    : typeName;
            default -> typeName;
        };
    }

    private String renderSizedType(String typeName, int size, String dbType) {
        if (size <= 0) return typeName;
        if ("SQLSERVER".equalsIgnoreCase(dbType) && size >= 1_000_000) {
            return typeName + "(max)";
        }
        // JDBC drivers commonly use very large sentinel values for an unbounded VARCHAR/BINARY.
        return size < 1_000_000 ? typeName + "(" + size + ")" : typeName;
    }

    private long exportTableData(Writer writer, JdbcTemplate jt, String tableName, String dbType) throws IOException {
        return exportTableData(writer, jt, new BackupTable(null, tableName), dbType);
    }

    private long exportTableData(Writer writer, JdbcTemplate jt, BackupTable table, String dbType) throws IOException {
        String qualified = qualify(table, dbType);
        String sql = "SELECT * FROM " + qualified;
        long[] exportedRows = {0L};
        try {
            jt.query(sql, rs -> {
                ResultSetMetaData meta = rs.getMetaData();
                int columnCount = meta.getColumnCount();
                String[] cols = new String[columnCount];
                for (int i = 0; i < columnCount; i++) {
                    String label = meta.getColumnLabel(i + 1);
                    cols[i] = (label == null || label.isBlank()) ? meta.getColumnName(i + 1) : label;
                }

                while (rs.next()) {
                    try {
                        writer.write("INSERT INTO ");
                        writer.write(qualified);
                        writer.write(" (");
                        for (int i = 0; i < cols.length; i++) {
                            if (i > 0) writer.write(", ");
                            writer.write(SqlIdentifierUtils.quoteId(cols[i], dbType));
                        }
                        writer.write(") VALUES (");
                        for (int i = 0; i < cols.length; i++) {
                            if (i > 0) writer.write(", ");
                            writeSqlLiteral(writer, rs.getObject(i + 1), dbType);
                        }
                        writer.write(");\n");
                        exportedRows[0]++;
                    } catch (IOException e) {
                        throw new UncheckedIOException(e);
                    }
                }
                return null;
            });
            return exportedRows[0];
        } catch (UncheckedIOException e) {
            throw e.getCause();
        } catch (Exception e) {
            throw new BusinessException("Export table " + qualifiedLabel(table) + " failed: " + e.getMessage(), e);
        }
    }

    private void writeSqlLiteral(Writer writer, Object value, String dbType) throws IOException {
        if (value == null) {
            writer.write("NULL");
            return;
        }
        if (value instanceof byte[] bytes) {
            try (InputStream input = new ByteArrayInputStream(bytes)) {
                writeBinaryLiteral(writer, input, dbType);
            }
            return;
        }
        if (value instanceof Blob blob) {
            try (InputStream input = blob.getBinaryStream()) {
                writeBinaryLiteral(writer, input, dbType);
            } catch (SQLException e) {
                throw new IOException("Read BLOB failed", e);
            }
            return;
        }
        if (value instanceof Clob clob) {
            writeClobLiteral(writer, clob);
            return;
        }
        if (value instanceof Number) {
            writer.write(String.valueOf(value));
            return;
        }
        if (value instanceof Boolean bool) {
            String upper = dbType == null ? "" : dbType.toUpperCase(Locale.ROOT);
            if (Set.of("MYSQL", "MARIADB", "TIDB", "OCEANBASE", "DORIS", "STARROCKS", "SQLSERVER", "SQLITE")
                    .contains(upper)) {
                writer.write(bool ? "1" : "0");
            } else {
                writer.write(bool ? "TRUE" : "FALSE");
            }
            return;
        }
        writeQuotedText(writer, String.valueOf(value));
    }

    private void writeClobLiteral(Writer writer, Clob clob) throws IOException {
        writer.write("'");
        try (Reader reader = clob.getCharacterStream()) {
            char[] buffer = new char[4096];
            int count;
            while ((count = reader.read(buffer)) >= 0) {
                for (int i = 0; i < count; i++) {
                    char ch = buffer[i];
                    writer.write(ch);
                    if (ch == '\'') writer.write('\'');
                }
            }
        } catch (SQLException e) {
            throw new IOException("Read CLOB failed", e);
        }
        writer.write("'");
    }

    private void writeQuotedText(Writer writer, String text) throws IOException {
        writer.write("'");
        writer.write(text.replace("'", "''"));
        writer.write("'");
    }

    private void writeBinaryLiteral(Writer writer, InputStream input, String dbType) throws IOException {
        String upper = dbType == null ? "" : dbType.toUpperCase(Locale.ROOT);
        String suffix;
        if (Set.of("POSTGRESQL", "OPENGAUSS", "GAUSSDB", "COCKROACHDB", "KINGBASE", "KINGBASE_ES")
                .contains(upper)) {
            writer.write("decode('");
            suffix = "','hex')";
        } else if (Set.of("ORACLE", "DM", "OCEANBASE_ORACLE").contains(upper)) {
            writer.write("HEXTORAW('");
            suffix = "')";
        } else if ("CLICKHOUSE".equals(upper)) {
            writer.write("unhex('");
            suffix = "')";
        } else if (Set.of("MYSQL", "MARIADB", "TIDB", "OCEANBASE", "DORIS", "STARROCKS", "GBASE8A", "SQLSERVER")
                .contains(upper)) {
            writer.write("0x");
            suffix = "";
        } else {
            writer.write("X'");
            suffix = "'";
        }

        char[] hex = "0123456789ABCDEF".toCharArray();
        byte[] buffer = new byte[4096];
        int count;
        while ((count = input.read(buffer)) >= 0) {
            for (int i = 0; i < count; i++) {
                int value = buffer[i] & 0xff;
                writer.write(hex[value >>> 4]);
                writer.write(hex[value & 0x0f]);
            }
        }
        writer.write(suffix);
    }

    private void executeTask(RunningBackupTask runningTask) {
        BackupTask task = runningTask.task;
        try {
            if (runningTask.cancelRequested.get()) {
                markTaskCanceled(task);
                return;
            }
            LocalDateTime now = LocalDateTime.now();
            task.setStatus("RUNNING");
            task.setStartedAt(now);
            task.setUpdatedAt(now);
            task.setCurrentStep("BACKUP".equals(task.getTaskType()) ? "准备备份" : "准备恢复");
            BackupTask started = persistTaskIfCurrentStatus(task, Set.of("PENDING"));
            if (started != task) {
                copyTaskState(task, started);
            }
            if (!"RUNNING".equals(task.getStatus())) {
                if ("CANCELING".equals(task.getStatus())) {
                    markTaskCanceled(task);
                }
                return;
            }

            TaskProgressListener progress = new TaskProgressListener(runningTask);
            if ("RESTORE".equals(task.getTaskType())) {
                executeRestoreTask(runningTask, progress);
            } else {
                executeBackupTask(runningTask, progress);
            }
        } catch (BackupTaskCanceledException e) {
            markTaskCanceled(task);
        } catch (Exception e) {
            markTaskFailed(task, e);
        } finally {
            runningBackupTasks.remove(task.getTaskId());
        }
    }

    private void executeBackupTask(RunningBackupTask runningTask, TaskProgressListener progress) throws SQLException {
        BackupTaskCreateDTO request = runningTask.request;
        BackupRecord record = executeBackup(
                request.getDataSourceId(),
                request.getDatabaseName(),
                request.getName(),
                request.getBackupType(),
                Boolean.TRUE.equals(request.getIncludeData()),
                Boolean.TRUE.equals(request.getIncludeStructure()),
                Boolean.TRUE.equals(request.getCompressed()),
                progress);
        BackupTask task = runningTask.task;
        task.setBackupId(record.getId());
        if ("canceled".equalsIgnoreCase(record.getStatus())) {
            markTaskCanceled(task);
            return;
        }
        if (!"completed".equalsIgnoreCase(record.getStatus())) {
            throw new BusinessException(record.getErrorMsg() == null ? "备份执行失败" : record.getErrorMsg());
        }
        task.setStatus("COMPLETED");
        task.setProgress(100);
        task.setCompletedUnits(task.getTotalUnits() == null ? task.getCompletedUnits() : task.getTotalUnits());
        task.setSuccessUnits(task.getCompletedUnits());
        task.setFailedUnits(0L);
        task.setCurrentStep("备份完成");
        task.setResultReference("backup:" + record.getId());
        task.setCancelable(0);
        task.setFinishedAt(LocalDateTime.now());
        completeTask(task);
    }

    private void executeRestoreTask(RunningBackupTask runningTask, TaskProgressListener progress) throws Exception {
        BackupTask task = runningTask.task;
        BackupTaskCreateDTO request = runningTask.request;
        BackupRecord backup = backupRecordMapper.selectById(request.getBackupId());
        if (backup == null || backup.getFilePath() == null) {
            throw new BusinessException("恢复所需的备份记录不存在");
        }
        Path backupFile = Paths.get(backup.getFilePath());
        if (!Files.isRegularFile(backupFile)) {
            throw new BusinessException("恢复所需的备份文件不存在");
        }
        boolean compressed = Integer.valueOf(1).equals(backup.getCompressed())
                || backupFile.getFileName().toString().toLowerCase(Locale.ROOT).endsWith(".gz");

        progress.update("正在分析恢复脚本", 0L, null, true);
        AtomicInteger statementCount = new AtomicInteger();
        streamSqlStatements(backupFile, compressed, statement -> statementCount.incrementAndGet(), progress::checkCancellation);
        int totalStatements = statementCount.get();
        if (totalStatements == 0) {
            throw new BusinessException("备份文件中没有可执行的 SQL 语句");
        }
        progress.update("恢复脚本分析完成", 0L, (long) totalStatements, true);

        DataSource dataSource = getDataSource(request.getDataSourceId());
        JdbcTemplate jdbcTemplate = getJdbcTemplate(dataSource, request.getDatabaseName());
        DbContextSwitcher.switchContext(jdbcTemplate, dataSource.getDbType(), request.getDatabaseName(), null);
        validateBackupTarget(jdbcTemplate, dataSource.getDbType(), request.getDatabaseName());

        AtomicInteger executed = new AtomicInteger();
        streamSqlStatements(backupFile, compressed, statement -> {
            progress.checkCancellation();
            int current = executed.get() + 1;
            progress.update("正在恢复第 " + current + " / " + totalStatements + " 条语句",
                    executed.get(), (long) totalStatements, false);
            try {
                jdbcTemplate.execute(statement);
            } catch (Exception e) {
                Throwable cause = e;
                while (cause.getCause() != null && cause.getCause() != cause) {
                    cause = cause.getCause();
                }
                String causeMessage = cause.getMessage();
                String diagnostic = causeMessage == null || causeMessage.isBlank() ? e.getMessage() : causeMessage;
                throw new BusinessException("第 " + current + " 条 SQL 执行失败（目标库可能已部分恢复）: "
                        + sanitizeTaskError(diagnostic) + "；SQL: " + truncate(statement.replaceAll("\\s+", " "), 180));
            }
            int completed = executed.incrementAndGet();
            progress.update("已恢复 " + completed + " / " + totalStatements + " 条语句",
                    completed, (long) totalStatements, false);
        }, progress::checkCancellation);

        task.setStatus("COMPLETED");
        task.setProgress(100);
        task.setCompletedUnits((long) totalStatements);
        task.setTotalUnits((long) totalStatements);
        task.setSuccessUnits((long) totalStatements);
        task.setFailedUnits(0L);
        task.setCurrentStep("恢复完成");
        task.setResultReference("backup:" + backup.getId());
        task.setCancelable(0);
        task.setFinishedAt(LocalDateTime.now());
        completeTask(task);
    }

    private void streamSqlStatements(Path backupFile, boolean compressed, SqlStatementConsumer consumer,
                                     CancellationCheck cancellationCheck) throws Exception {
        try (InputStream fileInput = Files.newInputStream(backupFile);
             InputStream input = compressed ? new GZIPInputStream(fileInput) : fileInput;
             BufferedReader reader = new BufferedReader(new InputStreamReader(input, StandardCharsets.UTF_8))) {
            StringBuilder statement = new StringBuilder();
            boolean singleQuoted = false;
            boolean doubleQuoted = false;
            boolean backtickQuoted = false;
            String line;
            while ((line = reader.readLine()) != null) {
                cancellationCheck.check();
                for (int i = 0; i < line.length(); i++) {
                    char ch = line.charAt(i);
                    char next = i + 1 < line.length() ? line.charAt(i + 1) : '\0';
                    if (!singleQuoted && !doubleQuoted && !backtickQuoted && ch == '-' && next == '-') {
                        break;
                    }
                    if (ch == '\'' && !doubleQuoted && !backtickQuoted) {
                        statement.append(ch);
                        if (singleQuoted && next == '\'') {
                            statement.append(next);
                            i++;
                            continue;
                        }
                        singleQuoted = !singleQuoted;
                        continue;
                    }
                    if (ch == '"' && !singleQuoted && !backtickQuoted) {
                        doubleQuoted = !doubleQuoted;
                    } else if (ch == '`' && !singleQuoted && !doubleQuoted) {
                        backtickQuoted = !backtickQuoted;
                    }
                    if (ch == ';' && !singleQuoted && !doubleQuoted && !backtickQuoted) {
                        String executable = statement.toString().trim();
                        if (!executable.isEmpty()) {
                            consumer.accept(executable);
                        }
                        statement.setLength(0);
                    } else {
                        statement.append(ch);
                    }
                }
                if (!statement.isEmpty()) {
                    statement.append('\n');
                }
            }
            String executable = statement.toString().trim();
            if (!executable.isEmpty()) {
                consumer.accept(executable);
            }
        }
    }

    private void markTaskCanceled(BackupTask task) {
        task.setStatus("CANCELED");
        task.setCancelable(0);
        task.setCurrentStep("任务已取消");
        task.setErrorMessage(null);
        task.setFinishedAt(LocalDateTime.now());
        BackupTask persisted = persistTaskIfCurrentStatus(task, Set.of("PENDING", "RUNNING", "CANCELING"));
        if (persisted != task) {
            copyTaskState(task, persisted);
        }
    }

    private void markTaskFailed(BackupTask task, Exception error) {
        task.setStatus("FAILED");
        task.setCancelable(0);
        task.setFailedUnits(1L);
        task.setCurrentStep("任务执行失败");
        task.setErrorMessage(truncate(sanitizeTaskError(error.getMessage()), 1000));
        task.setFinishedAt(LocalDateTime.now());
        BackupTask persisted = persistTaskIfCurrentStatus(task, Set.of("PENDING", "RUNNING"));
        if (persisted != task) {
            copyTaskState(task, persisted);
        }
        if ("CANCELING".equals(task.getStatus())) {
            markTaskCanceled(task);
            return;
        }
        if ("FAILED".equals(task.getStatus())) {
            log.error("[backup-task] taskId={} type={} failed", task.getTaskId(), task.getTaskType(), error);
        }
    }

    private void completeTask(BackupTask task) {
        BackupTask persisted = persistTaskIfCurrentStatus(task, Set.of("RUNNING"));
        if (persisted != task) {
            copyTaskState(task, persisted);
        }
        if ("CANCELING".equals(task.getStatus())) {
            markTaskCanceled(task);
        }
    }

    private BackupTask persistTaskIfCurrentStatus(BackupTask task, Set<String> expectedStatuses) {
        task.setUpdatedAt(LocalDateTime.now());
        LambdaUpdateWrapper<BackupTask> expectedState = new LambdaUpdateWrapper<>();
        expectedState.eq(BackupTask::getTaskId, task.getTaskId())
                .in(BackupTask::getStatus, expectedStatuses);
        if (backupTaskMapper.update(task, expectedState) == 1) {
            return task;
        }
        BackupTask actual = backupTaskMapper.selectById(task.getTaskId());
        if (actual == null) {
            throw new BusinessException("备份任务不存在: " + task.getTaskId());
        }
        return actual;
    }

    private void copyTaskState(BackupTask target, BackupTask source) {
        org.springframework.beans.BeanUtils.copyProperties(source, target);
    }

    private void persistTask(BackupTask task) {
        task.setUpdatedAt(LocalDateTime.now());
        backupTaskMapper.updateById(task);
    }

    private String normalizeTaskType(String taskType) {
        String normalized = taskType == null || taskType.isBlank()
                ? "BACKUP"
                : taskType.trim().toUpperCase(Locale.ROOT);
        if (!Set.of("BACKUP", "RESTORE").contains(normalized)) {
            throw new BusinessException("不支持的备份任务类型: " + taskType);
        }
        return normalized;
    }

    private String buildTaskTitle(String taskType, BackupTaskCreateDTO request, DataSource dataSource,
                                  BackupRecord sourceBackup) {
        if ("RESTORE".equals(taskType)) {
            String backupName = sourceBackup == null || sourceBackup.getName() == null
                    ? "备份 #" + request.getBackupId()
                    : sourceBackup.getName();
            return "恢复 " + backupName + " 到 " + request.getDatabaseName();
        }
        String backupName = request.getName() == null || request.getName().isBlank()
                ? dataSource.getName() + " / " + request.getDatabaseName()
                : request.getName().trim();
        return "备份 " + backupName;
    }

    private BackupTaskCreateDTO copyTaskRequest(BackupTaskCreateDTO request) {
        BackupTaskCreateDTO copy = new BackupTaskCreateDTO();
        copy.setTaskType(normalizeTaskType(request.getTaskType()));
        copy.setDataSourceId(request.getDataSourceId());
        copy.setDatabaseName(request.getDatabaseName().trim());
        copy.setBackupId(request.getBackupId());
        copy.setName(request.getName());
        copy.setBackupType(request.getBackupType() == null ? "full" : request.getBackupType());
        copy.setIncludeData(Boolean.TRUE.equals(request.getIncludeData()));
        copy.setIncludeStructure(Boolean.TRUE.equals(request.getIncludeStructure()));
        copy.setCompressed(Boolean.TRUE.equals(request.getCompressed()));
        return copy;
    }

    private BackupTaskVO toTaskVO(BackupTask task) {
        return BackupTaskVO.builder()
                .taskId(task.getTaskId())
                .taskType(task.getTaskType())
                .title(task.getTitle())
                .dataSourceId(task.getDataSourceId())
                .databaseName(task.getDatabaseName())
                .backupId(task.getBackupId())
                .status(task.getStatus())
                .progress(task.getProgress())
                .currentStep(task.getCurrentStep())
                .completedUnits(task.getCompletedUnits())
                .totalUnits(task.getTotalUnits())
                .successUnits(task.getSuccessUnits())
                .failedUnits(task.getFailedUnits())
                .resultReference(task.getResultReference())
                .errorMessage(task.getErrorMessage())
                .cancelable(Integer.valueOf(1).equals(task.getCancelable()))
                .createdAt(task.getCreatedAt())
                .startedAt(task.getStartedAt())
                .finishedAt(task.getFinishedAt())
                .updatedAt(task.getUpdatedAt())
                .build();
    }

    private String sanitizeTaskError(String message) {
        if (message == null || message.isBlank()) {
            return "任务执行失败，请查看后端日志";
        }
        return message
                .replaceAll("(?i)((?:password|pwd|token|api[-_ ]?key)\\s*[=:]\\s*)[^\\s,;]+", "$1***")
                .replaceAll("(?i)(://[^:/\\s]+:)[^@\\s]+@", "$1***@");
    }

    private interface BackupProgressListener {
        BackupProgressListener NOOP = new BackupProgressListener() {
            @Override
            public void update(String currentStep, long completedUnits, Long totalUnits, boolean force) {
            }

            @Override
            public void checkCancellation() {
            }
        };

        void update(String currentStep, long completedUnits, Long totalUnits, boolean force);

        void checkCancellation();
    }

    private class TaskProgressListener implements BackupProgressListener {
        private final RunningBackupTask runningTask;
        private long lastPersistAt;
        private Integer lastPersistedProgress = 0;

        private TaskProgressListener(RunningBackupTask runningTask) {
            this.runningTask = runningTask;
        }

        @Override
        public void update(String currentStep, long completedUnits, Long totalUnits, boolean force) {
            checkCancellation();
            BackupTask task = runningTask.task;
            task.setCurrentStep(currentStep);
            task.setCompletedUnits(Math.max(task.getCompletedUnits() == null ? 0L : task.getCompletedUnits(), completedUnits));
            if (totalUnits != null) {
                task.setTotalUnits(totalUnits);
                int calculated = totalUnits <= 0
                        ? 0
                        : (int) Math.min(99L, task.getCompletedUnits() * 100L / totalUnits);
                int previous = task.getProgress() == null ? 0 : task.getProgress();
                task.setProgress(Math.max(previous, calculated));
            } else {
                task.setTotalUnits(null);
                task.setProgress(null);
            }
            long now = System.currentTimeMillis();
            Integer currentProgress = task.getProgress();
            boolean progressed = currentProgress != null
                    && (lastPersistedProgress == null || currentProgress >= lastPersistedProgress + 1);
            if (force || progressed || now - lastPersistAt >= TASK_PROGRESS_PERSIST_INTERVAL_MS) {
                persistTask(task);
                lastPersistAt = now;
                lastPersistedProgress = currentProgress;
            }
        }

        @Override
        public void checkCancellation() {
            if (runningTask.cancelRequested.get()) {
                throw new BackupTaskCanceledException();
            }
        }
    }

    private static class RunningBackupTask {
        private final BackupTask task;
        private final BackupTaskCreateDTO request;
        private final AtomicBoolean cancelRequested = new AtomicBoolean(false);

        private RunningBackupTask(BackupTask task, BackupTaskCreateDTO request) {
            this.task = task;
            this.request = request;
        }
    }

    private static class BackupTaskCanceledException extends RuntimeException {
    }

    @FunctionalInterface
    private interface SqlStatementConsumer {
        void accept(String statement) throws Exception;
    }

    @FunctionalInterface
    private interface CancellationCheck {
        void check();
    }
    /** 备份目标表。schema 为 null 表示该方言没有 schema 层（MySQL 系 / SQLite），用裸表名即可。 */
    record BackupTable(String schema, String name) {
    }

    private String qualifiedLabel(BackupTable table) {
        return (table.schema() == null || table.schema().isBlank())
                ? table.name()
                : table.schema() + "." + table.name();
    }

    private record ColumnMetadata(int ordinal, String name, int jdbcType, String typeName, int size,
                                  int scale, boolean nullable, String defaultValue) {
    }

    private record TableMetadata(List<ColumnMetadata> columns, List<String> primaryKeys) {
    }

    private DataSource getDataSource(Long id) {
        DataSource ds = dataSourceMapper.selectById(id);
        if (ds == null) throw new BusinessException("数据源不存在: " + id);
        return ds;
    }

    private JdbcTemplate getJdbcTemplate(DataSource ds, String targetDatabase) throws SQLException {
        DataSource copy = new DataSource();
        org.springframework.beans.BeanUtils.copyProperties(ds, copy);
        copy.setPassword(passwordCrypto.decryptIfPresent(ds.getPassword()));
        // H2 catalogs (for example TEST-H2) are logical names, not file paths. Passing one as the
        // target database makes DynamicDataSource discard jdbc:h2:file:/mem: URLs and rebuild a
        // tcp://host:port URL, so H2 backups must stay pinned to the configured URL instead.
        String effectiveTargetDatabase = "H2".equalsIgnoreCase(ds.getDbType()) ? null : targetDatabase;
        return DynamicDataSource.getJdbcTemplate(copy, effectiveTargetDatabase);
    }

    private String truncate(String s, int max) {
        return s == null ? null : (s.length() > max ? s.substring(0, max) + "…" : s);
    }
}
