package com.magicsqlai.service.impl;

import com.baomidou.mybatisplus.core.conditions.query.LambdaQueryWrapper;
import com.baomidou.mybatisplus.core.conditions.update.LambdaUpdateWrapper;
import com.magicsqlai.common.BusinessException;
import com.magicsqlai.common.DbContextSwitcher;
import com.magicsqlai.common.SqlDialectHelper;
import com.magicsqlai.config.DataExportSchemaInitializer;
import com.magicsqlai.config.DynamicDataSource;
import com.magicsqlai.config.SqlSafetyConfig;
import com.magicsqlai.dto.DataExportRequest;
import com.magicsqlai.utils.TemporalFormatter;
import com.magicsqlai.entity.DataExportTask;
import com.magicsqlai.entity.DataSource;
import com.magicsqlai.enums.DbTypeEnum;
import com.magicsqlai.mapper.DataExportTaskMapper;
import com.magicsqlai.mapper.DataSourceMapper;
import com.magicsqlai.service.DataExportService;
import com.magicsqlai.service.DataSourcePasswordCrypto;
import com.magicsqlai.service.SqlSafetyGuardService;
import com.magicsqlai.utils.SqlIdentifierUtils;
import com.magicsqlai.vo.DataExportEstimateVO;
import com.magicsqlai.vo.DataExportTaskVO;
import com.magicsqlai.vo.PageResult;
import jakarta.annotation.PostConstruct;
import jakarta.annotation.PreDestroy;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.apache.poi.ss.usermodel.Cell;
import org.apache.poi.ss.usermodel.Row;
import org.apache.poi.ss.usermodel.Sheet;
import org.apache.poi.xssf.streaming.SXSSFWorkbook;
import org.springframework.beans.BeanUtils;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.context.annotation.Lazy;
import org.springframework.jdbc.core.ConnectionCallback;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;

import java.io.BufferedWriter;
import java.io.IOException;
import java.io.OutputStreamWriter;
import java.math.BigDecimal;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.Paths;
import java.sql.Connection;
import java.sql.ResultSet;
import java.sql.ResultSetMetaData;
import java.sql.Statement;
import java.time.LocalDateTime;
import java.time.temporal.TemporalAccessor;
import java.util.ArrayList;
import java.util.Base64;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.regex.Pattern;
import java.util.zip.ZipEntry;
import java.util.zip.ZipOutputStream;

/**
 * 启动时建 data_export_task 表并把中断的导出任务（PENDING/RUNNING）标记为 FAILED。
 * 这是"重启即恢复"语义，需在启动时执行，因此保持饿汉初始化。
 */
@Slf4j
@Lazy(false)
@Service
@RequiredArgsConstructor
public class DataExportServiceImpl implements DataExportService {

    private static final Pattern READONLY_QUERY_PATTERN =
            Pattern.compile("^\\s*(SELECT|WITH|VALUES|TABLE)\\b", Pattern.CASE_INSENSITIVE);
    private static final int XLSX_SHEET_DATA_ROW_LIMIT = 1_048_575;
    private static final long PROGRESS_UPDATE_ROW_INTERVAL = 1_000;
    private static final long PROGRESS_UPDATE_MS_INTERVAL = 1_000;

    private final DataExportSchemaInitializer schemaInitializer;
    private final DataExportTaskMapper dataExportTaskMapper;
    private final DataSourceMapper dataSourceMapper;
    private final DataSourcePasswordCrypto passwordCrypto;
    private final SqlSafetyGuardService sqlSafetyGuardService;
    private final SqlSafetyConfig sqlSafetyConfig;

    private final Map<String, RunningExportTask> tasks = new ConcurrentHashMap<>();
    private final ExecutorService executor = Executors.newFixedThreadPool(2);

    @Value("${data.export.ordinary-threshold-rows:100000}")
    private long ordinaryThresholdRows;

    @Value("${data.export.big-max-rows:5000000}")
    private long bigMaxRows;

    @Value("${data.export.output-dir:./data/exports}")
    private String outputDir;

    @Value("${data.export.retention-days:7}")
    private int retentionDays;

    @PostConstruct
    public void initialize() {
        schemaInitializer.initialize();
        DataExportTask update = new DataExportTask();
        update.setStatus("FAILED");
        update.setMessage("服务重启，导出任务已中断");
        update.setFinishTime(LocalDateTime.now());
        update.setUpdateTime(LocalDateTime.now());
        dataExportTaskMapper.update(update, new LambdaUpdateWrapper<DataExportTask>()
                .in(DataExportTask::getStatus, List.of("PENDING", "RUNNING")));
    }

    @Override
    public DataExportEstimateVO estimate(DataExportRequest request) {
        ExportContext ctx = buildContext(request);
        long rows = ctx.jdbcTemplate.queryForObject(buildCountSql(ctx), Long.class);
        return DataExportEstimateVO.builder()
                .estimatedRows(rows)
                .ordinaryThresholdRows(ordinaryThresholdRows)
                .ordinaryExportSupported(rows <= ordinaryThresholdRows)
                .channelRecommendation(rows <= ordinaryThresholdRows ? "STANDARD" : "BIG_DATA")
                .message(rows <= ordinaryThresholdRows
                        ? "Rows are within the ordinary export threshold."
                        : "Rows exceed the ordinary export threshold. Use big data export.")
                .build();
    }

    @Override
    public DataExportTaskVO createTask(DataExportRequest request) {
        ExportContext ctx = buildContext(request);
        long estimatedRows = ctx.jdbcTemplate.queryForObject(buildCountSql(ctx), Long.class);
        long effectiveRows = resolveEffectiveRows(request, estimatedRows);
        String channel = normalizeChannel(request.getChannel());

        if ("STANDARD".equals(channel) && effectiveRows > ordinaryThresholdRows) {
            throw new BusinessException("Standard export supports up to " + ordinaryThresholdRows
                    + " rows. Please use big data export.");
        }
        if ("BIG_DATA".equals(channel) && effectiveRows > bigMaxRows) {
            throw new BusinessException("Big data export supports up to " + bigMaxRows
                    + " rows. Please narrow the SQL range or adjust data.export.big-max-rows.");
        }

        String taskId = UUID.randomUUID().toString().replace("-", "");
        DataExportTask record = buildTaskRecord(taskId, request, ctx, channel, effectiveRows);
        dataExportTaskMapper.insert(record);

        RunningExportTask task = new RunningExportTask();
        task.request = copyRequest(request);
        task.context = ctx;
        task.record = record;
        task.vo = toVO(record);
        tasks.put(taskId, task);

        executor.submit(() -> runExport(taskId, task));
        return task.vo;
    }

    @Override
    public PageResult<DataExportTaskVO> listTasks(String status, Long dataSourceId, String keyword, int page, int pageSize) {
        if (page < 1) page = 1;
        if (pageSize < 1 || pageSize > 100) pageSize = 20;

        LambdaQueryWrapper<DataExportTask> wrapper = new LambdaQueryWrapper<>();
        if (status != null && !status.isBlank()) {
            wrapper.eq(DataExportTask::getStatus, status.trim().toUpperCase(Locale.ROOT));
        }
        if (dataSourceId != null) {
            wrapper.eq(DataExportTask::getDataSourceId, dataSourceId);
        }
        if (keyword != null && !keyword.isBlank()) {
            String q = keyword.trim();
            wrapper.and(w -> w.like(DataExportTask::getFileName, q)
                    .or()
                    .like(DataExportTask::getTableName, q)
                    .or()
                    .like(DataExportTask::getSqlPreview, q));
        }

        Long total = dataExportTaskMapper.selectCount(wrapper);
        wrapper.orderByDesc(DataExportTask::getCreateTime);
        int offset = (page - 1) * pageSize;
        wrapper.last("LIMIT " + pageSize + " OFFSET " + offset);
        List<DataExportTaskVO> records = dataExportTaskMapper.selectList(wrapper)
                .stream()
                .map(this::toVO)
                .toList();
        return PageResult.of(records, total, page, pageSize);
    }

    @Override
    public DataExportTaskVO getTask(String taskId) {
        RunningExportTask task = tasks.get(taskId);
        if (task != null) {
            return task.vo;
        }
        DataExportTask record = dataExportTaskMapper.selectById(taskId);
        if (record == null) {
            // 404 而不是默认 500：download 接口先调本方法拿文件名，
            // 靠 BusinessException.code 才能把 HTTP 状态一起降下来。
            throw new BusinessException(404, "导出任务不存在: " + taskId);
        }
        return toVO(record);
    }

    @Override
    public Path getTaskFile(String taskId) {
        // 这两种「拿不到文件」都带 404：download 接口是 ResponseEntity<Resource>，
        // 若退回默认 500 业务码，客户端拿到的是 HTTP 200 + JSON 错误体，
        // 会被 Electron 当成导出内容存成 .xlsx / .csv。
        DataExportTask record = dataExportTaskMapper.selectById(taskId);
        if (record == null) {
            throw new BusinessException(404, "导出任务不存在: " + taskId);
        }
        Path file = record.getFilePath() == null ? null : Paths.get(record.getFilePath());
        if (!"SUCCESS".equals(record.getStatus()) || file == null || !Files.exists(file)) {
            throw new BusinessException(404, "导出文件尚未生成完成");
        }
        return file;
    }

    @Override
    public void deleteTask(String taskId) {
        RunningExportTask running = tasks.get(taskId);
        DataExportTask record = running != null ? running.record : dataExportTaskMapper.selectById(taskId);
        if (record == null) {
            throw new BusinessException(404, "导出任务不存在: " + taskId);
        }
        if ("PENDING".equals(record.getStatus()) || "RUNNING".equals(record.getStatus())) {
            // 409：任务在跑不是「找不到」，是状态冲突，客户端可据此提示用户先取消
            throw new BusinessException(409, "正在运行的导出任务不能删除");
        }
        if (record.getFilePath() != null && !record.getFilePath().isBlank()) {
            try {
                Files.deleteIfExists(Paths.get(record.getFilePath()));
            } catch (IOException e) {
                log.warn("[data-export] delete file failed taskId={} path={}", taskId, record.getFilePath(), e);
            }
        }
        dataExportTaskMapper.deleteById(taskId);
    }

    @PreDestroy
    public void shutdown() {
        executor.shutdownNow();
    }

    private void runExport(String taskId, RunningExportTask task) {
        try {
            task.vo.setStatus("RUNNING");
            task.record.setStatus("RUNNING");
            task.record.setUpdateTime(LocalDateTime.now());
            dataExportTaskMapper.updateById(task.record);
            task.vo.setMessage("正在导出");
            task.record.setMessage(task.vo.getMessage());
            dataExportTaskMapper.updateById(task.record);
            String format = normalizeFormat(task.request.getFormat());
            long totalRows = task.vo.getTotalRows();
            int splitRows = resolveSplitRows(task.request, format);
            boolean zip = shouldZip(task.request, format, totalRows, splitRows);
            String baseName = safeFileBaseName(task.request.getFileName(), task.context);
            String extension = zip ? ".zip" : "." + extensionFor(format);
            if (task.vo.getFileName() == null || task.vo.getFileName().isBlank()) {
                task.vo.setFileName(baseName + extension);
                task.record.setFileName(task.vo.getFileName());
            }
            task.file = createTaskFile(taskId, task.vo.getFileName());
            task.record.setFilePath(task.file.toString());
            dataExportTaskMapper.updateById(task.record);

            exportQuery(task, format, splitRows, zip, baseName);

            task.vo.setFileSize(Files.size(task.file));
            task.vo.setProgress(100);
            task.vo.setStatus("SUCCESS");
            task.vo.setMessage("导出完成");
            task.vo.setDownloadUrl("/api/data-export/download/" + taskId);
            task.vo.setFinishTime(LocalDateTime.now());
            syncRecordFromVo(task);
            dataExportTaskMapper.updateById(task.record);
        } catch (Exception e) {
            log.error("[data-export] task failed taskId={}", taskId, e);
            task.vo.setStatus("FAILED");
            task.vo.setMessage(e.getMessage() != null ? e.getMessage() : "导出失败");
            task.vo.setFinishTime(LocalDateTime.now());
            syncRecordFromVo(task);
            dataExportTaskMapper.updateById(task.record);
        } finally {
            tasks.remove(taskId);
        }
    }

    private void exportQuery(RunningExportTask task, String format, int splitRows, boolean zip, String baseName) {
        task.context.jdbcTemplate.execute((ConnectionCallback<Void>) con -> {
            boolean oldAutoCommit = con.getAutoCommit();
            if (isCursorFriendly(task.context.dbType)) {
                con.setAutoCommit(false);
            }
            try (Statement stmt = con.createStatement(ResultSet.TYPE_FORWARD_ONLY, ResultSet.CONCUR_READ_ONLY)) {
                configureStatement(stmt, task.request, task.context.dbType);
                try (ResultSet rs = stmt.executeQuery(task.context.querySql)) {
                    try {
                        switch (format) {
                            case "XLSX" -> exportXlsx(rs, task, splitRows, zip, baseName);
                            case "JSONL" -> exportJsonl(rs, task, splitRows, zip, baseName);
                            case "INSERT_SQL" -> exportInsertSql(rs, task, splitRows, zip, baseName);
                            default -> exportCsv(rs, task, splitRows, zip, baseName);
                        }
                    } catch (Exception e) {
                        throw new IllegalStateException(e);
                    }
                }
            } finally {
                if (isCursorFriendly(task.context.dbType)) {
                    con.setAutoCommit(oldAutoCommit);
                }
            }
            return null;
        });
    }

    private void exportCsv(ResultSet rs, RunningExportTask task, int splitRows, boolean zip, String baseName) throws Exception {
        List<String> columns = columns(rs.getMetaData());
        if (zip) {
            try (ZipOutputStream zos = new ZipOutputStream(Files.newOutputStream(task.file), StandardCharsets.UTF_8)) {
                CsvZipPart part = null;
                long rowsInPart = 0;
                int partNo = 0;
                while (rs.next() && canExportMore(task)) {
                    if (part == null || rowsInPart >= splitRows) {
                        if (part != null) part.closeEntry();
                        partNo++;
                        part = new CsvZipPart(zos, baseName + "_" + partNo + ".csv");
                        rowsInPart = 0;
                        if (includeHeader(task.request)) part.writeLine(columns);
                    }
                    part.writeLine(rowValues(rs, columns.size()));
                    rowsInPart++;
                    markRow(task);
                }
                if (part == null) {
                    part = new CsvZipPart(zos, baseName + "_1.csv");
                    if (includeHeader(task.request)) part.writeLine(columns);
                }
                part.closeEntry();
            }
        } else {
            try (BufferedWriter writer = Files.newBufferedWriter(task.file, StandardCharsets.UTF_8)) {
                if (includeHeader(task.request)) writeCsvLine(writer, columns);
                while (rs.next() && canExportMore(task)) {
                    writeCsvLine(writer, rowValues(rs, columns.size()));
                    markRow(task);
                }
            }
        }
    }

    private void exportJsonl(ResultSet rs, RunningExportTask task, int splitRows, boolean zip, String baseName) throws Exception {
        List<String> columns = columns(rs.getMetaData());
        if (zip) {
            try (ZipOutputStream zos = new ZipOutputStream(Files.newOutputStream(task.file), StandardCharsets.UTF_8)) {
                JsonZipPart part = null;
                long rowsInPart = 0;
                int partNo = 0;
                while (rs.next() && canExportMore(task)) {
                    if (part == null || rowsInPart >= splitRows) {
                        if (part != null) part.closeEntry();
                        partNo++;
                        part = new JsonZipPart(zos, baseName + "_" + partNo + ".jsonl");
                        rowsInPart = 0;
                    }
                    part.writeLine(buildJsonLine(columns, rowValues(rs, columns.size())));
                    rowsInPart++;
                    markRow(task);
                }
                if (part == null) part = new JsonZipPart(zos, baseName + "_1.jsonl");
                part.closeEntry();
            }
        } else {
            try (BufferedWriter writer = Files.newBufferedWriter(task.file, StandardCharsets.UTF_8)) {
                while (rs.next() && canExportMore(task)) {
                    writer.write(buildJsonLine(columns, rowValues(rs, columns.size())));
                    writer.newLine();
                    markRow(task);
                }
            }
        }
    }

    private void exportInsertSql(ResultSet rs, RunningExportTask task, int splitRows, boolean zip, String baseName) throws Exception {
        List<String> columns = columns(rs.getMetaData());
        String table = SqlIdentifierUtils.quoteId(
                (task.request.getTableName() == null || task.request.getTableName().isBlank()) ? "export_result" : task.request.getTableName(),
                task.context.dbType
        );
        if (zip) {
            try (ZipOutputStream zos = new ZipOutputStream(Files.newOutputStream(task.file), StandardCharsets.UTF_8)) {
                JsonZipPart part = null;
                long rowsInPart = 0;
                int partNo = 0;
                while (rs.next() && canExportMore(task)) {
                    if (part == null || rowsInPart >= splitRows) {
                        if (part != null) part.closeEntry();
                        partNo++;
                        part = new JsonZipPart(zos, baseName + "_" + partNo + ".sql");
                        rowsInPart = 0;
                    }
                    part.writeLine(buildInsertLine(table, columns, rowValues(rs, columns.size()), task.context.dbType));
                    rowsInPart++;
                    markRow(task);
                }
                if (part == null) part = new JsonZipPart(zos, baseName + "_1.sql");
                part.closeEntry();
            }
        } else {
            try (BufferedWriter writer = Files.newBufferedWriter(task.file, StandardCharsets.UTF_8)) {
                while (rs.next() && canExportMore(task)) {
                    writer.write(buildInsertLine(table, columns, rowValues(rs, columns.size()), task.context.dbType));
                    writer.newLine();
                    markRow(task);
                }
            }
        }
    }

    private void exportXlsx(ResultSet rs, RunningExportTask task, int splitRows, boolean zip, String baseName) throws Exception {
        List<String> columns = columns(rs.getMetaData());
        if (zip) {
            try (ZipOutputStream zos = new ZipOutputStream(Files.newOutputStream(task.file), StandardCharsets.UTF_8)) {
                XlsxPart part = null;
                long rowsInPart = 0;
                int partNo = 0;
                while (rs.next() && canExportMore(task)) {
                    if (part == null || rowsInPart >= splitRows) {
                        if (part != null) part.writeToZip(zos);
                        partNo++;
                        part = new XlsxPart(baseName + "_" + partNo + ".xlsx", columns, includeHeader(task.request));
                        rowsInPart = 0;
                    }
                    part.writeRow(rowValues(rs, columns.size()));
                    rowsInPart++;
                    markRow(task);
                }
                if (part == null) part = new XlsxPart(baseName + "_1.xlsx", columns, includeHeader(task.request));
                part.writeToZip(zos);
            }
        } else {
            XlsxPart part = new XlsxPart(baseName + ".xlsx", columns, includeHeader(task.request));
            while (rs.next() && canExportMore(task)) {
                part.writeRow(rowValues(rs, columns.size()));
                markRow(task);
            }
            part.writeToFile(task.file);
        }
    }

    private ExportContext buildContext(DataExportRequest request) {
        validateRequest(request);
        DataSource ds = dataSourceMapper.selectById(request.getDataSourceId());
        if (ds == null) {
            throw new BusinessException("数据源不存在");
        }
        DbTypeEnum dbEnum = DbTypeEnum.fromName(ds.getDbType());
        if (dbEnum.isNoSql()) {
            throw new BusinessException("当前导出功能暂不支持 NoSQL 数据源");
        }

        DataSource decrypted = new DataSource();
        BeanUtils.copyProperties(ds, decrypted);
        decrypted.setPassword(passwordCrypto.decryptIfPresent(ds.getPassword()));

        String targetDb = (request.getDatabaseName() != null && !request.getDatabaseName().isBlank()
                && dbEnum.getSchemaStrategy() != DbTypeEnum.SchemaStrategy.FLAT)
                ? request.getDatabaseName()
                : null;
        if (targetDb != null
                && dbEnum.getSchemaStrategy() == DbTypeEnum.SchemaStrategy.CATALOG_THEN_SCHEMA
                && targetDb.equals(request.getSchemaName())) {
            targetDb = null;
        }

        try {
            JdbcTemplate jdbcTemplate = DynamicDataSource.getJdbcTemplate(decrypted, targetDb);
            switchSchema(jdbcTemplate, ds.getDbType(), request.getSchemaName());
            String querySql = buildQuerySql(request, ds.getDbType());
            return new ExportContext(jdbcTemplate, ds.getDbType(), querySql);
        } catch (Exception e) {
            throw new BusinessException("创建导出连接失败: " + e.getMessage(), e);
        }
    }

    private void validateRequest(DataExportRequest request) {
        if (request == null || request.getDataSourceId() == null) {
            throw new BusinessException("请选择数据源");
        }
        String sourceType = normalizeSourceType(request.getSourceType());
        if ("TABLE".equals(sourceType)) {
            if (request.getTableName() == null || request.getTableName().isBlank()) {
                throw new BusinessException("请选择导出表");
            }
            return;
        }
        if (request.getSql() == null || request.getSql().isBlank()) {
            throw new BusinessException("请输入导出 SQL");
        }
        String cleaned = cleanSql(request.getSql());
        if (!READONLY_QUERY_PATTERN.matcher(cleaned).find()) {
            throw new BusinessException("全量导出只允许只读查询 SQL");
        }
        if (sqlSafetyConfig.isGuardEnabled()) {
            // 在 validateRequest 内部获取 dataSource 以传递 dbType
            DataSource ds = dataSourceMapper.selectById(request.getDataSourceId());
            String dbType = ds != null ? ds.getDbType() : null;
            var safety = sqlSafetyGuardService.inspect(cleaned, dbType);
            if (!safety.isSafe()) {
                throw new BusinessException(403, "[安全守卫] " + safety.getReason());
            }
        }
    }

    private String buildQuerySql(DataExportRequest request, String dbType) {
        if ("TABLE".equals(normalizeSourceType(request.getSourceType()))) {
            return "SELECT * FROM " + qualifiedTableName(request, dbType);
        }
        return cleanSql(request.getSql());
    }

    private String buildCountSql(ExportContext ctx) {
        // SQL Server 不允许派生表内带 ORDER BY（"The ORDER BY clause is invalid in
        // views, inline functions, derived tables..."）；count 与顺序无关，剥掉即可。
        // 2026-09-10 四引擎导出实测：SQLServer 因用户 SQL 尾部 ORDER BY 创建任务 500。
        String inner = ctx.querySql;
        if (ctx.dbType != null && ctx.dbType.toUpperCase(Locale.ROOT).contains("SQLSERVER")) {
            inner = stripTrailingOrderBy(inner);
        }
        return "SELECT COUNT(*) FROM (" + inner + ") export_count";
    }

    /** 剥离 SQL 尾部的顶层 ORDER BY 子句（不处理括号内的——count 包装只影响顶层）。 */
    private String stripTrailingOrderBy(String sql) {
        String trimmed = sql == null ? "" : sql.trim();
        if (trimmed.endsWith(";")) {
            trimmed = trimmed.substring(0, trimmed.length() - 1).trim();
        }
        java.util.regex.Matcher m = java.util.regex.Pattern
                .compile("\\)\\s*ORDER\\s+BY\\s+[^()]+$", java.util.regex.Pattern.CASE_INSENSITIVE)
                .matcher(trimmed);
        if (m.find()) {
            return trimmed.substring(0, m.start() + 1);
        }
        // 无括号包裹的简单形态：... ORDER BY col1, col2（结尾处、顶层）
        m = java.util.regex.Pattern
                .compile("(^|[\\s)])ORDER\\s+BY\\s+[\\w\\s,.`\"\\[\\]]+$", java.util.regex.Pattern.CASE_INSENSITIVE)
                .matcher(trimmed);
        if (m.find() && m.start() > 0) {
            return trimmed.substring(0, m.start());
        }
        return trimmed;
    }

    private String qualifiedTableName(DataExportRequest request, String dbType) {
        List<String> parts = new ArrayList<>();
        if (request.getSchemaName() != null && !request.getSchemaName().isBlank()) {
            parts.add(SqlIdentifierUtils.quoteId(request.getSchemaName(), dbType));
        }
        parts.add(SqlIdentifierUtils.quoteId(request.getTableName(), dbType));
        return String.join(".", parts);
    }

    private void switchSchema(JdbcTemplate jdbcTemplate, String dbType, String schemaName) {
        String sql = DbContextSwitcher.buildContextSwitchSql(dbType, null, schemaName);
        if (sql != null) {
            jdbcTemplate.execute(sql);
        }
    }

    private void configureStatement(Statement stmt, DataExportRequest request, String dbType) throws java.sql.SQLException {
        int fetchSize = request.getFetchSize() != null && request.getFetchSize() > 0 ? request.getFetchSize() : 1000;
        String upper = dbType == null ? "" : dbType.toUpperCase(Locale.ROOT);
        if (upper.contains("MYSQL") || "MARIADB".equals(upper) || "TIDB".equals(upper)) {
            stmt.setFetchSize(Integer.MIN_VALUE);
        } else {
            stmt.setFetchSize(fetchSize);
        }
    }

    private boolean isCursorFriendly(String dbType) {
        String upper = dbType == null ? "" : dbType.toUpperCase(Locale.ROOT);
        return upper.contains("POSTGRES") || upper.contains("GAUSS") || upper.contains("KINGBASE");
    }

    private boolean canExportMore(RunningExportTask task) {
        return task.vo.getExportedRows() < task.vo.getTotalRows();
    }

    private void markRow(RunningExportTask task) {
        long exported = task.vo.getExportedRows() + 1;
        task.vo.setExportedRows(exported);
        long total = Math.max(task.vo.getTotalRows(), 1);
        task.vo.setProgress((int) Math.min(99, exported * 100 / total));
        maybePersistProgress(task, false);
    }

    private void maybePersistProgress(RunningExportTask task, boolean force) {
        long now = System.currentTimeMillis();
        long exported = task.vo.getExportedRows();
        boolean rowDue = exported - task.lastPersistRows >= PROGRESS_UPDATE_ROW_INTERVAL;
        boolean timeDue = now - task.lastPersistTime >= PROGRESS_UPDATE_MS_INTERVAL;
        if (!force && !rowDue && !timeDue) {
            return;
        }
        syncRecordFromVo(task);
        dataExportTaskMapper.updateById(task.record);
        task.lastPersistRows = exported;
        task.lastPersistTime = now;
    }

    private void syncRecordFromVo(RunningExportTask task) {
        task.record.setStatus(task.vo.getStatus());
        task.record.setFileName(task.vo.getFileName());
        task.record.setFilePath(task.file == null ? task.record.getFilePath() : task.file.toString());
        task.record.setTotalRows(task.vo.getTotalRows());
        task.record.setExportedRows(task.vo.getExportedRows());
        task.record.setFileSize(task.vo.getFileSize());
        task.record.setProgress(task.vo.getProgress());
        task.record.setMessage(task.vo.getMessage());
        task.record.setFinishTime(task.vo.getFinishTime());
        task.record.setUpdateTime(LocalDateTime.now());
    }

    /**
     * 列名与 SqlExecutorServiceImpl 保持同一口径：空标签补 column_N，重名补 _N 后缀。
     * 导出的 JSON/Excel 以列名做 key，空/重名会导致列丢失或字段互相覆盖。
     */
    private List<String> columns(ResultSetMetaData meta) throws Exception {
        return SqlExecutorServiceImpl.buildColumnKeys(meta);
    }

    private List<Object> rowValues(ResultSet rs, int count) throws Exception {
        List<Object> values = new ArrayList<>(count);
        for (int i = 1; i <= count; i++) {
            values.add(safeValue(rs, i));
        }
        return values;
    }

    private Object safeValue(ResultSet rs, int index) {
        try {
            Object value = rs.getObject(index);
            if (value instanceof byte[] bytes) return Base64.getEncoder().encodeToString(bytes);
            if (value instanceof java.sql.Array array) return array.getArray();
            if (value instanceof java.sql.Timestamp ts) {
                try {
                    if (rs.getMetaData().getColumnType(index) == java.sql.Types.TIMESTAMP_WITH_TIMEZONE) {
                        java.time.OffsetDateTime offset = rs.getObject(index, java.time.OffsetDateTime.class);
                        if (offset != null) return TemporalFormatter.format(offset);
                    }
                } catch (Exception ignored) {
                    // 驱动不支持 JDBC 4.2 typed getObject 时保留 Timestamp 回退。
                }
                return TemporalFormatter.formatTimestamp(ts);
            }
            if (value instanceof java.sql.Date d) return d.toLocalDate().format(java.time.format.DateTimeFormatter.ISO_LOCAL_DATE);
            if (value instanceof java.sql.Time t) {
                try {
                    if (rs.getMetaData().getColumnType(index) == java.sql.Types.TIME_WITH_TIMEZONE) {
                        java.time.OffsetTime offset = rs.getObject(index, java.time.OffsetTime.class);
                        if (offset != null) return TemporalFormatter.format(offset);
                    }
                    java.time.LocalTime local = rs.getObject(index, java.time.LocalTime.class);
                    if (local != null) return TemporalFormatter.format(local);
                } catch (Exception ignored) {
                    // java.sql.Time 本身不携带亚秒；仅在驱动支持时读取更高精度类型。
                }
                return TemporalFormatter.format(t.toLocalTime());
            }
            if (value instanceof java.time.temporal.TemporalAccessor temporal) return TemporalFormatter.format(temporal);
            return value;
        } catch (Exception e) {
            try {
                return rs.getString(index);
            } catch (Exception ignored) {
                return null;
            }
        }
    }

    private void writeCsvLine(BufferedWriter writer, List<?> values) throws Exception {
        for (int i = 0; i < values.size(); i++) {
            if (i > 0) writer.write(',');
            writer.write(csvValue(values.get(i)));
        }
        writer.newLine();
    }

    private String csvValue(Object value) {
        if (value == null) return "";
        String s = value instanceof BigDecimal decimal ? decimal.toPlainString() : String.valueOf(value);
        return s.matches(".*[\",\\r\\n].*") ? "\"" + s.replace("\"", "\"\"") + "\"" : s;
    }

    private String buildJsonLine(List<String> columns, List<Object> values) {
        StringBuilder sb = new StringBuilder("{");
        for (int i = 0; i < columns.size(); i++) {
            if (i > 0) sb.append(',');
            sb.append('"').append(jsonEscape(columns.get(i))).append("\":");
            Object value = values.get(i);
            if (value == null) {
                sb.append("null");
            } else if (value instanceof BigDecimal decimal) {
                sb.append('"').append(decimal.toPlainString()).append('"');
            } else if (value instanceof java.math.BigInteger
                    || value instanceof Long l && (l > 9007199254740991L || l < -9007199254740991L)) {
                sb.append('"').append(value).append('"');
            } else if (value instanceof Number || value instanceof Boolean) {
                sb.append(value);
            } else {
                sb.append('"').append(jsonEscape(String.valueOf(value))).append('"');
            }
        }
        return sb.append('}').toString();
    }

    private String jsonEscape(String value) {
        return value
                .replace("\\", "\\\\")
                .replace("\"", "\\\"")
                .replace("\r", "\\r")
                .replace("\n", "\\n")
                .replace("\t", "\\t");
    }

    private String buildInsertLine(String table, List<String> columns, List<Object> values, String dbType) {
        StringBuilder sb = new StringBuilder("INSERT INTO ").append(table).append(" (");
        for (int i = 0; i < columns.size(); i++) {
            if (i > 0) sb.append(", ");
            sb.append(SqlIdentifierUtils.quoteId(columns.get(i), dbType));
        }
        sb.append(") VALUES (");
        for (int i = 0; i < values.size(); i++) {
            if (i > 0) sb.append(", ");
            sb.append(sqlValue(values.get(i), dbType));
        }
        return sb.append(");").toString();
    }

    private String sqlValue(Object value, String dbType) {
        if (value == null) return "NULL";
        if (value instanceof BigDecimal decimal) return decimal.toPlainString();
        if (value instanceof Number) return String.valueOf(value);
        if (value instanceof Boolean b) {
            return SqlDialectHelper.isPGFamily(dbType) ? (b ? "TRUE" : "FALSE") : (b ? "1" : "0");
        }
        return "'" + String.valueOf(value).replace("'", "''") + "'";
    }

    private long resolveEffectiveRows(DataExportRequest request, long estimatedRows) {
        if (request.getMaxRows() != null && request.getMaxRows() > 0) {
            return Math.min(estimatedRows, request.getMaxRows());
        }
        return estimatedRows;
    }

    private int resolveSplitRows(DataExportRequest request, String format) {
        int requested = request.getSplitRows() != null && request.getSplitRows() > 0
                ? request.getSplitRows()
                : 100_000;
        if ("XLSX".equals(format)) {
            return Math.max(1, Math.min(requested, XLSX_SHEET_DATA_ROW_LIMIT));
        }
        return Math.max(1, requested);
    }

    private boolean shouldZip(DataExportRequest request, String format, long totalRows, int splitRows) {
        if (Boolean.TRUE.equals(request.getCompressed())) return true;
        if ("BIG_DATA".equals(normalizeChannel(request.getChannel()))) return true;
        return totalRows > splitRows || ("XLSX".equals(format) && totalRows > XLSX_SHEET_DATA_ROW_LIMIT);
    }

    private boolean includeHeader(DataExportRequest request) {
        return request.getIncludeHeader() == null || Boolean.TRUE.equals(request.getIncludeHeader());
    }

    private String cleanSql(String sql) {
        String cleaned = sql == null ? "" : sql.trim();
        while (cleaned.endsWith(";")) {
            cleaned = cleaned.substring(0, cleaned.length() - 1).trim();
        }
        return cleaned;
    }

    private String normalizeSourceType(String sourceType) {
        return "TABLE".equalsIgnoreCase(sourceType) ? "TABLE" : "SQL";
    }

    private String normalizeChannel(String channel) {
        return "BIG_DATA".equalsIgnoreCase(channel) ? "BIG_DATA" : "STANDARD";
    }

    private String normalizeFormat(String format) {
        String value = format == null ? "XLSX" : format.trim().toUpperCase(Locale.ROOT);
        return switch (value) {
            case "CSV", "XLSX", "JSONL", "INSERT_SQL" -> value;
            default -> "XLSX";
        };
    }

    private String extensionFor(String format) {
        return switch (format) {
            case "JSONL" -> "jsonl";
            case "INSERT_SQL" -> "sql";
            case "CSV" -> "csv";
            default -> "xlsx";
        };
    }

    private String safeFileBaseName(String requested, ExportContext ctx) {
        String raw = requested == null || requested.isBlank() ? "data_export" : requested;
        raw = raw.replaceAll("\\.[A-Za-z0-9]+$", "");
        String safe = raw.replaceAll("[\\\\/:*?\"<>|\\s]+", "_");
        return safe.isBlank() ? "data_export" : safe;
    }

    private DataExportTask buildTaskRecord(String taskId, DataExportRequest request, ExportContext ctx,
                                           String channel, long totalRows) {
        String format = normalizeFormat(request.getFormat());
        int splitRows = resolveSplitRows(request, format);
        boolean zip = shouldZip(request, format, totalRows, splitRows);
        String baseName = safeFileBaseName(request.getFileName(), ctx);
        String extension = zip ? ".zip" : "." + extensionFor(format);
        LocalDateTime now = LocalDateTime.now();

        DataExportTask record = new DataExportTask();
        record.setTaskId(taskId);
        record.setDataSourceId(request.getDataSourceId());
        record.setDatabaseName(request.getDatabaseName());
        record.setSchemaName(request.getSchemaName());
        record.setSourceType(normalizeSourceType(request.getSourceType()));
        record.setTableName(request.getTableName());
        record.setSqlPreview(previewSql(ctx.querySql));
        record.setFormat(format);
        record.setChannel(channel);
        record.setStatus("PENDING");
        record.setFileName(baseName + extension);
        record.setTotalRows(totalRows);
        record.setExportedRows(0L);
        record.setFileSize(0L);
        record.setProgress(0);
        record.setMessage("等待导出");
        record.setDeleted(0);
        record.setCreateTime(now);
        record.setUpdateTime(now);
        return record;
    }

    private DataExportTaskVO toVO(DataExportTask record) {
        LocalDateTime retainedUntil = record.getCreateTime() == null || retentionDays <= 0
                ? null
                : record.getCreateTime().plusDays(retentionDays);
        return DataExportTaskVO.builder()
                .taskId(record.getTaskId())
                .dataSourceId(record.getDataSourceId())
                .databaseName(record.getDatabaseName())
                .schemaName(record.getSchemaName())
                .sourceType(record.getSourceType())
                .tableName(record.getTableName())
                .sqlPreview(record.getSqlPreview())
                .format(record.getFormat())
                .channel(record.getChannel())
                .status(record.getStatus())
                .fileName(record.getFileName())
                .downloadUrl("SUCCESS".equals(record.getStatus()) ? "/api/data-export/download/" + record.getTaskId() : null)
                .totalRows(record.getTotalRows() == null ? 0 : record.getTotalRows())
                .exportedRows(record.getExportedRows() == null ? 0 : record.getExportedRows())
                .fileSize(record.getFileSize() == null ? 0 : record.getFileSize())
                .progress(record.getProgress() == null ? 0 : record.getProgress())
                .message(record.getMessage())
                .createTime(record.getCreateTime())
                .finishTime(record.getFinishTime())
                .retainedUntil(retainedUntil)
                .build();
    }

    private Path createTaskFile(String taskId, String fileName) throws IOException {
        Path dir = Paths.get(outputDir).toAbsolutePath().normalize();
        Files.createDirectories(dir);
        return dir.resolve(taskId + "_" + safeOutputFileName(fileName)).normalize();
    }

    private String safeOutputFileName(String fileName) {
        String raw = fileName == null || fileName.isBlank() ? "data_export.xlsx" : fileName;
        String safe = raw.replaceAll("[\\\\/:*?\"<>|\\s]+", "_");
        return safe.isBlank() ? "data_export.xlsx" : safe;
    }

    private String previewSql(String sql) {
        String value = sql == null ? "" : sql.replaceAll("\\s+", " ").trim();
        return value.length() <= 1000 ? value : value.substring(0, 1000);
    }

    private DataExportRequest copyRequest(DataExportRequest request) {
        DataExportRequest copy = new DataExportRequest();
        BeanUtils.copyProperties(request, copy);
        return copy;
    }

    private record ExportContext(JdbcTemplate jdbcTemplate, String dbType, String querySql) {}

    private static class RunningExportTask {
        DataExportRequest request;
        ExportContext context;
        DataExportTask record;
        DataExportTaskVO vo;
        Path file;
        long lastPersistRows;
        long lastPersistTime;
    }

    private class CsvZipPart {
        private final ZipOutputStream zos;
        private final BufferedWriter writer;

        CsvZipPart(ZipOutputStream zos, String entryName) throws Exception {
            this.zos = zos;
            zos.putNextEntry(new ZipEntry(entryName));
            this.writer = new BufferedWriter(new OutputStreamWriter(zos, StandardCharsets.UTF_8));
        }

        void writeLine(List<?> values) throws Exception {
            for (int i = 0; i < values.size(); i++) {
                if (i > 0) writer.write(',');
                writer.write(csvValue(values.get(i)));
            }
            writer.newLine();
        }

        void closeEntry() throws Exception {
            writer.flush();
            zos.closeEntry();
        }
    }

    private class JsonZipPart {
        private final ZipOutputStream zos;
        private final BufferedWriter writer;

        JsonZipPart(ZipOutputStream zos, String entryName) throws Exception {
            this.zos = zos;
            zos.putNextEntry(new ZipEntry(entryName));
            this.writer = new BufferedWriter(new OutputStreamWriter(zos, StandardCharsets.UTF_8));
        }

        void writeLine(String line) throws Exception {
            writer.write(line);
            writer.newLine();
        }

        void closeEntry() throws Exception {
            writer.flush();
            zos.closeEntry();
        }
    }

    private static class XlsxPart {
        private final String entryName;
        private final SXSSFWorkbook workbook;
        private final Sheet sheet;
        private int rowIndex = 0;

        XlsxPart(String entryName, List<String> columns, boolean includeHeader) {
            this.entryName = entryName;
            this.workbook = new SXSSFWorkbook(100);
            this.sheet = workbook.createSheet("Result");
            if (includeHeader) {
                Row row = sheet.createRow(rowIndex++);
                for (int i = 0; i < columns.size(); i++) {
                    row.createCell(i).setCellValue(columns.get(i));
                }
            }
        }

        void writeRow(List<Object> values) {
            Row row = sheet.createRow(rowIndex++);
            for (int i = 0; i < values.size(); i++) {
                writeCell(row.createCell(i), values.get(i));
            }
        }

        void writeToZip(ZipOutputStream zos) throws Exception {
            zos.putNextEntry(new ZipEntry(entryName));
            workbook.write(zos);
            zos.closeEntry();
            workbook.dispose();
            workbook.close();
        }

        void writeToFile(Path file) throws Exception {
            try (var out = Files.newOutputStream(file)) {
                workbook.write(out);
            } finally {
                workbook.dispose();
                workbook.close();
            }
        }

        private void writeCell(Cell cell, Object value) {
            if (value == null) {
                cell.setBlank();
            } else if (value instanceof BigDecimal decimal) {
                cell.setCellValue(decimal.toPlainString());
            } else if (value instanceof java.math.BigInteger
                    || value instanceof Long l && (l > 9007199254740991L || l < -9007199254740991L)) {
                cell.setCellValue(String.valueOf(value));
            } else if (value instanceof Number n) {
                cell.setCellValue(n.doubleValue());
            } else if (value instanceof Boolean b) {
                cell.setCellValue(b);
            } else {
                cell.setCellValue(String.valueOf(value));
            }
        }
    }
}
