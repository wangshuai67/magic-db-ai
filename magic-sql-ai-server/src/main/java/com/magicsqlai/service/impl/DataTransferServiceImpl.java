package com.magicsqlai.service.impl;

import static com.magicsqlai.common.SqlDialectHelper.*;

import com.magicsqlai.common.BusinessException;
import com.magicsqlai.common.DbContextSwitcher;
import com.magicsqlai.common.SqlDialectHelper;
import com.magicsqlai.common.TypeMappingHelper;
import com.magicsqlai.config.DynamicDataSource;
import com.magicsqlai.dto.DataTransferDTO;
import com.magicsqlai.dto.TableTransferConfig;
import com.magicsqlai.entity.DataSource;
import com.magicsqlai.mapper.DataSourceMapper;
import com.magicsqlai.service.DataSourcePasswordCrypto;
import com.magicsqlai.service.DataTransferService;
import com.magicsqlai.service.MetadataService;
import com.magicsqlai.vo.DataMigrationPrecheckVO;
import com.magicsqlai.vo.DataTransferPreviewVO;
import com.magicsqlai.vo.DataTransferProgressVO;
import com.magicsqlai.vo.DataTransferResultVO;
import com.magicsqlai.vo.TableVO;
import java.sql.Connection;
import java.sql.Date;
import java.sql.ResultSet;
import java.sql.ResultSetMetaData;
import java.sql.Timestamp;
import java.time.LocalDate;
import java.time.LocalDateTime;
import java.util.*;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.ConcurrentHashMap;
import java.util.stream.Collectors;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.beans.BeanUtils;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;

@Slf4j
@Service
@RequiredArgsConstructor
public class DataTransferServiceImpl implements DataTransferService {

    private final MetadataService metadataService;
    private final DataSourceMapper dataSourceMapper;
    private final DataSourcePasswordCrypto passwordCrypto;

    private final ConcurrentHashMap<
        String,
        DataTransferProgressVO
    > progressMap = new ConcurrentHashMap<>();

    private static final Set<String> NON_RELATIONAL_DB_TYPES = Set.of(
        "MONGODB",
        "MONGODBNATIVE",
        "MONGODB_NATIVE",
        "REDIS",
        "KAFKA",
        "ELASTICSEARCH"
    );

    /**
     * 具备完整迁移能力声明（含类型映射）的库。ClickHouse/SQLite 已有目标族映射；
     * H2/DB2/DM 仍无映射，从「已知」降级，预检时对源/目标给出明确 WARN。
     */
    private static final Set<String> KNOWN_MIGRATION_DB_TYPES = Set.of(
        "MYSQL",
        "MARIADB",
        "OCEANBASE",
        "TIDB",
        "DORIS",
        "STARROCKS",
        "POSTGRESQL",
        "OPENGAUSS",
        "GAUSSDB",
        "KINGBASE",
        "KINGBASE_ES",
        "SUNDB",
        "COCKROACHDB",
        "REDSHIFT",
        "DUCKDB",
        "ORACLE",
        "OCEANBASE_ORACLE",
        "SQLSERVER",
        "SQLITE",
        "CLICKHOUSE"
    );

    private static final Set<String> EXPERIMENTAL_MIGRATION_DB_TYPES = Set.of(
        "CLICKHOUSE",
        "DORIS",
        "STARROCKS",
        "SQLITE",
        "H2",
        "DUCKDB",
        "DB2",
        "DM",
        "REDSHIFT"
    );

    @Override
    public DataMigrationPrecheckVO precheckMigration(DataTransferDTO dto) {
        String sourceDbType = resolveDbType(dto.getSourceDataSourceId());
        String targetDbType = resolveDbType(dto.getTargetDataSourceId());
        String normalizedSource = normalizeDbType(sourceDbType);
        String normalizedTarget = normalizeDbType(targetDbType);

        DataMigrationPrecheckVO result = new DataMigrationPrecheckVO();
        result.setSourceDbType(sourceDbType);
        result.setTargetDbType(targetDbType);
        List<DataMigrationPrecheckVO.PrecheckIssue> issues = new ArrayList<>();
        List<DataMigrationPrecheckVO.TablePrecheck> tablePrechecks =
            new ArrayList<>();

        if (isNonRelationalDb(normalizedSource)) {
            issues.add(
                issue(
                    "BLOCKED",
                    "UNSUPPORTED_SOURCE",
                    "源数据源为 " + sourceDbType + "，当前数据迁移仅支持关系型数据库之间迁移。"
                )
            );
        }
        if (isNonRelationalDb(normalizedTarget)) {
            issues.add(
                issue(
                    "BLOCKED",
                    "UNSUPPORTED_TARGET",
                    "目标数据源为 " + targetDbType + "，当前数据迁移仅支持关系型数据库之间迁移。"
                )
            );
        }
        if (!isKnownMigrationDb(normalizedSource)) {
            issues.add(
                issue(
                    "WARN",
                    "UNKNOWN_SOURCE_DIALECT",
                    "源数据库类型 " + sourceDbType + " 暂无完整迁移能力声明，请重点确认分页、类型映射和建表语法。"
                )
            );
        }
        if (!isKnownMigrationDb(normalizedTarget)) {
            issues.add(
                issue(
                    "WARN",
                    "UNKNOWN_TARGET_DIALECT",
                    "目标数据库类型 " + targetDbType + " 暂无完整迁移能力声明，请重点确认写入、类型映射和建表语法。"
                )
            );
        }
        if (
            EXPERIMENTAL_MIGRATION_DB_TYPES.contains(normalizedSource) ||
            EXPERIMENTAL_MIGRATION_DB_TYPES.contains(normalizedTarget)
        ) {
            issues.add(
                issue(
                    "WARN",
                    "EXPERIMENTAL_DIALECT",
                    "源或目标包含实验支持的数据库类型，建议先迁移少量表并核对 DDL 与行数。"
                )
            );
        }
        if (sameDbFamily(sourceDbType, targetDbType)) {
            issues.add(
                issue(
                    "INFO",
                    "SAME_FAMILY",
                    "源和目标属于同类数据库，轻量搬运场景也可以使用数据传输入口。"
                )
            );
        }

        if (hasBlockingIssue(issues)) {
            result.setIssues(issues);
            result.setTables(tablePrechecks);
            finishPrecheckSummary(result);
            return result;
        }

        try {
            List<TableTransferConfig> tableConfigs = resolvePrecheckTables(dto);
            Set<String> targetTableSet = new HashSet<>(
                metadataService.getTables(
                    dto.getTargetDataSourceId(),
                    dto.getTargetDatabaseName(),
                    dto.getTargetSchemaName()
                )
            );
            for (TableTransferConfig cfg : tableConfigs) {
                DataMigrationPrecheckVO.TablePrecheck tp =
                    new DataMigrationPrecheckVO.TablePrecheck();
                String srcTable = cfg.getSourceTableName();
                String tgtTable =
                    cfg.getTargetTableName() != null &&
                        !cfg.getTargetTableName().isBlank()
                        ? cfg.getTargetTableName()
                        : srcTable;
                tp.setSourceTableName(srcTable);
                tp.setTargetTableName(tgtTable);
                tp.setExistsInTarget(targetTableSet.contains(tgtTable));

                TableVO sourceMeta = metadataService.getTableDetail(
                    dto.getSourceDataSourceId(),
                    dto.getSourceDatabaseName(),
                    dto.getSourceSchemaName(),
                    srcTable
                );
                List<DataMigrationPrecheckVO.ColumnMappingPrecheck> mappings =
                    new ArrayList<>();
                String tableStatus = "OK";
                for (TableVO.ColumnVO col : sourceMeta.getColumns()) {
                    DataMigrationPrecheckVO.ColumnMappingPrecheck cm =
                        buildColumnPrecheck(
                            col,
                            cfg,
                            sourceDbType,
                            targetDbType
                        );
                    mappings.add(cm);
                    tableStatus = maxStatus(tableStatus, cm.getStatus());
                    result.setTotalColumns(result.getTotalColumns() + 1);
                    incrementStatusCounter(result, cm.getStatus());
                }
                tp.setStatus(tableStatus);
                tp.setColumnMappings(mappings);
                tablePrechecks.add(tp);
            }
            result.setTotalTables(tablePrechecks.size());
            result.setIssues(issues);
            result.setTables(tablePrechecks);
            finishPrecheckSummary(result);
            return result;
        } catch (Exception e) {
            throw new BusinessException("迁移预检失败: " + e.getMessage(), e);
        }
    }

    @Override
    public DataTransferPreviewVO previewTransfer(DataTransferDTO dto) {
        String sourceDbType = resolveDbType(dto.getSourceDataSourceId());
        String targetDbType = resolveDbType(dto.getTargetDataSourceId());

        DataTransferPreviewVO preview = new DataTransferPreviewVO();
        List<DataTransferPreviewVO.TableTransferPreview> tables =
            new ArrayList<>();

        try {
            List<String> sourceTables = metadataService.getTables(
                dto.getSourceDataSourceId(),
                dto.getSourceDatabaseName(),
                dto.getSourceSchemaName()
            );
            List<String> targetTables = metadataService.getTables(
                dto.getTargetDataSourceId(),
                dto.getTargetDatabaseName(),
                dto.getTargetSchemaName()
            );
            Set<String> targetTableSet = new HashSet<>(targetTables);

            for (TableTransferConfig cfg : dto.getTables()) {
                DataTransferPreviewVO.TableTransferPreview tp =
                    new DataTransferPreviewVO.TableTransferPreview();
                String srcTable = cfg.getSourceTableName();
                String tgtTable =
                    cfg.getTargetTableName() != null
                        ? cfg.getTargetTableName()
                        : srcTable;
                tp.setSourceTableName(srcTable);
                tp.setTargetTableName(tgtTable);
                tp.setExistsInTarget(targetTableSet.contains(tgtTable));

                List<DataTransferPreviewVO.ColumnMappingPreview> colMappings =
                    new ArrayList<>();
                List<String> warnings = new ArrayList<>();

                TableVO sourceMeta = metadataService.getTableDetail(
                    dto.getSourceDataSourceId(),
                    dto.getSourceDatabaseName(),
                    dto.getSourceSchemaName(),
                    srcTable
                );
                for (TableVO.ColumnVO col : sourceMeta.getColumns()) {
                    DataTransferPreviewVO.ColumnMappingPreview cm =
                        new DataTransferPreviewVO.ColumnMappingPreview();
                    cm.setSourceColumn(col.getColumnName());
                    cm.setTargetColumn(col.getColumnName());
                    cm.setSourceType(col.getDataType());

                    // Check manual override
                    if (cfg.getColumnMappings() != null) {
                        for (TableTransferConfig.ColumnMappingDTO m : cfg.getColumnMappings()) {
                            if (
                                m.getSourceColumn().equals(col.getColumnName())
                            ) {
                                cm.setTargetColumn(m.getTargetColumn());
                                if (m.getTargetType() != null) {
                                    cm.setTargetType(m.getTargetType());
                                }
                            }
                        }
                    }

                    // Auto type mapping if not manually set
                    if (cm.getTargetType() == null) {
                        TypeMappingHelper.TypeMappingResult result =
                            TypeMappingHelper.mapType(
                                col.getDataType(),
                                sourceDbType,
                                targetDbType
                            );
                        cm.setTargetType(result.getTargetType());
                        if (result.getWarning() != null) {
                            cm.setWarning(result.getWarning());
                            warnings.add(
                                col.getColumnName() + ": " + result.getWarning()
                            );
                        }
                    }

                    colMappings.add(cm);
                }

                tp.setColumnMappings(colMappings);
                tp.setWarnings(warnings);
                tables.add(tp);
            }
        } catch (Exception e) {
            throw new BusinessException("预览失败: " + e.getMessage());
        }

        preview.setTables(tables);
        return preview;
    }

    @Override
    public DataTransferResultVO executeTransfer(DataTransferDTO dto) {
        String taskId = UUID.randomUUID().toString().substring(0, 8);
        return executeTransfer(dto, taskId);
    }

    /**
     * 允许调用方传入 taskId,使异步路径的进度对象与外部轮询用的 taskId 一致。
     * 旧实现里异步 executeTransfer 自建内层 taskId,transferData 只更新内层进度,
     * 外层轮询的进度一直停在 0,直到整体结束才跳到终值。
     */
    private DataTransferResultVO executeTransfer(DataTransferDTO dto, String taskId) {
        DataTransferProgressVO progress = progressMap.get(taskId);
        if (progress == null) {
            progress = new DataTransferProgressVO();
            progress.setTaskId(taskId);
            progress.setTotalTables(dto.getTables().size());
            progress.setCompletedTables(0);
            progress.setStatus("RUNNING");
            progressMap.put(taskId, progress);
        }

        long startTime = System.currentTimeMillis();
        DataTransferResultVO result = new DataTransferResultVO();
        result.setTotalTables(dto.getTables().size());
        List<DataTransferResultVO.TableTransferResult> tableResults =
            new ArrayList<>();
        int successCount = 0;
        int failCount = 0;
        long totalRows = 0;

        String sourceDbType = resolveDbType(dto.getSourceDataSourceId());
        String targetDbType = resolveDbType(dto.getTargetDataSourceId());
        String sourceSqlSchema = effectiveSqlSchema(
            dto.getSourceSchemaName(), dto.getSourceDatabaseName(), sourceDbType
        );
        String targetSqlSchema = effectiveSqlSchema(
            dto.getTargetSchemaName(), dto.getTargetDatabaseName(), targetDbType
        );
        JdbcTemplate sourceJdbc = getJdbcTemplate(
            dto.getSourceDataSourceId(),
            dto.getSourceDatabaseName(),
            dto.getSourceSchemaName()
        );
        JdbcTemplate targetJdbc = getJdbcTemplate(
            dto.getTargetDataSourceId(),
            dto.getTargetDatabaseName(),
            dto.getTargetSchemaName()
        );

        for (int i = 0; i < dto.getTables().size(); i++) {
            TableTransferConfig cfg = dto.getTables().get(i);
            String srcTable = cfg.getSourceTableName();
            String tgtTable =
                cfg.getTargetTableName() != null
                    ? cfg.getTargetTableName()
                    : srcTable;

            progress.setCurrentTable(srcTable + " → " + tgtTable);

            DataTransferResultVO.TableTransferResult tr =
                new DataTransferResultVO.TableTransferResult();
            tr.setTableName(srcTable + " → " + tgtTable);
            long tableStart = System.currentTimeMillis();

            try {
                // Structure transfer
                if (
                    Boolean.TRUE.equals(dto.getTransferStructure()) &&
                    Boolean.TRUE.equals(cfg.getCreateTargetTable())
                ) {
                    String createSql = generateCreateTableSql(
                        dto,
                        cfg,
                        sourceDbType,
                        targetDbType
                    );
                    if (createSql != null && !createSql.isBlank()) {
                        targetJdbc.execute(createSql);
                        tr.setStructureCreated(true);
                    }
                }

                // Data transfer
                long rows = 0;
                if (Boolean.TRUE.equals(dto.getTransferData())) {
                    rows = transferData(
                        sourceJdbc,
                        targetJdbc,
                        srcTable,
                        tgtTable,
                        cfg,
                        normalizeBatchSize(dto.getBatchSize()),
                        progress,
                        taskId,
                        sourceSqlSchema,
                        targetSqlSchema
                    );
                    totalRows += rows;
                }

                tr.setRowsTransferred(rows);
                tr.setSuccess(true);
                successCount++;
            } catch (Exception e) {
                tr.setSuccess(false);
                tr.setError(e.getMessage());
                failCount++;
                if (Boolean.TRUE.equals(dto.getStopOnError())) {
                    progress.setStatus("FAILED");
                    progress.setMessage(
                        "传输失败: " + srcTable + " - " + e.getMessage()
                    );
                    // 失败表明细（含 error）也要进结果集，否则前端只拿到 failedTables 计数、
                    // 不知道哪张表因何失败；随后再 break 停止后续表。
                    tr.setDurationMs(System.currentTimeMillis() - tableStart);
                    tableResults.add(tr);
                    progress.setCompletedTables(i + 1);
                    break;
                }
            }

            tr.setDurationMs(System.currentTimeMillis() - tableStart);
            tableResults.add(tr);
            progress.setCompletedTables(i + 1);
            progress.setCurrentTableRowsTransferred(0);
        }

        if ("RUNNING".equals(progress.getStatus())) {
            progress.setStatus("COMPLETED");
        }

        result.setSuccessTables(successCount);
        result.setFailedTables(failCount);
        result.setTotalRowsTransferred(totalRows);
        result.setTotalDurationMs(System.currentTimeMillis() - startTime);
        result.setTableResults(tableResults);

        // 异步路径下前端只轮询 /progress，拿不到上面这个 result 对象。
        // 同样的终态汇总挂到 progress 上，结果页的按表明细和失败表数才有数据；
        // 否则前端只能从 message 里正则抠失败数，明细表永远是空的。
        progress.setSuccessTables(successCount);
        progress.setFailedTables(failCount);
        progress.setTotalRowsTransferred(totalRows);
        progress.setTotalDurationMs(result.getTotalDurationMs());
        progress.setTableResults(tableResults);

        // Clean up progress after 5 minutes
        new Timer().schedule(
            new TimerTask() {
                @Override
                public void run() {
                    progressMap.remove(taskId);
                }
            },
            300_000
        );

        return result;
    }

    @Override
    public String executeTransferAsync(DataTransferDTO dto) {
        String taskId = UUID.randomUUID().toString().substring(0, 8);
        DataTransferProgressVO progress = new DataTransferProgressVO();
        progress.setTaskId(taskId);
        progress.setTotalTables(dto.getTables().size());
        progress.setCompletedTables(0);
        progress.setStatus("RUNNING");
        progressMap.put(taskId, progress);

        CompletableFuture.runAsync(() -> {
            try {
                // 传入同一 taskId,让 transferData 更新的正是外部轮询的这个 progress
                DataTransferResultVO result = executeTransfer(dto, taskId);
                progress.setTotalTables(result.getTotalTables());
                progress.setCompletedTables(result.getTotalTables());
                progress.setCurrentTableRowsTransferred(
                    result.getTotalRowsTransferred()
                );
                if (
                    result.getFailedTables() > 0 &&
                    result.getSuccessTables() == 0
                ) {
                    progress.setStatus("FAILED");
                    progress.setMessage("传输失败: 全部表传输失败");
                } else if (result.getFailedTables() > 0) {
                    progress.setStatus("COMPLETED_WITH_ERRORS");
                    progress.setMessage(
                        "传输完成: " + result.getFailedTables() + " 个表失败"
                    );
                } else {
                    progress.setStatus("COMPLETED");
                }
            } catch (Exception e) {
                log.error("Data transfer async failed", e);
                progress.setStatus("FAILED");
                progress.setMessage("传输失败: " + e.getMessage());
            }
        });

        // Clean up progress after 5 minutes
        new Timer().schedule(
            new TimerTask() {
                @Override
                public void run() {
                    progressMap.remove(taskId);
                }
            },
            300_000
        );

        return taskId;
    }

    @Override
    public DataTransferProgressVO getProgress(String taskId) {
        return progressMap.getOrDefault(taskId, new DataTransferProgressVO());
    }

    private String generateCreateTableSql(
        DataTransferDTO dto,
        TableTransferConfig cfg,
        String sourceDbType,
        String targetDbType
    ) {
        try {
            TableVO sourceMeta = metadataService.getTableDetail(
                dto.getSourceDataSourceId(),
                dto.getSourceDatabaseName(),
                effectiveSqlSchema(dto.getSourceSchemaName(), dto.getSourceDatabaseName(), sourceDbType),
                cfg.getSourceTableName()
            );
            String tgtTable =
                cfg.getTargetTableName() != null
                    ? cfg.getTargetTableName()
                    : cfg.getSourceTableName();
            StringBuilder sb = new StringBuilder();
            sb.append("CREATE TABLE ")
                .append(qualifyTableName(
                    tgtTable,
                    effectiveSqlSchema(dto.getTargetSchemaName(), dto.getTargetDatabaseName(), targetDbType),
                    targetDbType
                ))
                .append(" (\n");

            List<String> colDefs = new ArrayList<>();
            List<String> pkCols = new ArrayList<>();
            int idx = 0;

            for (TableVO.ColumnVO col : sourceMeta.getColumns()) {
                String targetColName = col.getColumnName();
                String targetType = col.getDataType();

                // Check manual mapping
                if (cfg.getColumnMappings() != null) {
                    for (TableTransferConfig.ColumnMappingDTO m : cfg.getColumnMappings()) {
                        if (m.getSourceColumn().equals(col.getColumnName())) {
                            targetColName = m.getTargetColumn();
                            if (m.getTargetType() != null) targetType =
                                m.getTargetType();
                        }
                    }
                }

                // Auto type mapping
                if (
                    cfg.getColumnMappings() == null ||
                    cfg
                        .getColumnMappings()
                        .stream()
                        .noneMatch(
                            m ->
                                m
                                    .getSourceColumn()
                                    .equals(col.getColumnName()) &&
                                m.getTargetType() != null
                        )
                ) {
                    TypeMappingHelper.TypeMappingResult result =
                        TypeMappingHelper.mapType(
                            col.getDataType(),
                            sourceDbType,
                            targetDbType
                        );
                    targetType = result.getTargetType();
                }

                StringBuilder colDef = new StringBuilder();
                colDef
                    .append("  ")
                    .append(SqlDialectHelper.q(targetColName, targetDbType))
                    .append(" ")
                    .append(targetType);

                // 若映射后的类型已自带尺寸/精度(如 NUMERIC(20)、CHAR(36)、DOUBLE PRECISION),
                // 不能再追加 col 的尺寸,否则会得到 NUMERIC(20)(20) 这类非法 DDL。
                boolean alreadySized = targetType.indexOf('(') >= 0;
                if (
                    col.getColumnSize() != null &&
                    !alreadySized &&
                    needsSize(targetType, targetDbType)
                ) {
                    if (
                        col.getDecimalDigits() != null &&
                        col.getDecimalDigits() > 0
                    ) {
                        colDef
                            .append("(")
                            .append(col.getColumnSize())
                            .append(",")
                            .append(col.getDecimalDigits())
                            .append(")");
                    } else {
                        colDef
                            .append("(")
                            .append(col.getColumnSize())
                            .append(")");
                    }
                }

                if (
                    Boolean.TRUE.equals(col.getAutoIncrement()) &&
                    SqlDialectHelper.isMySQLFamily(targetDbType)
                ) {
                    colDef.append(" NOT NULL AUTO_INCREMENT");
                } else if (!Boolean.TRUE.equals(col.getNullable())) {
                    colDef.append(" NOT NULL");
                }

                colDefs.add(colDef.toString());

                if (Boolean.TRUE.equals(col.getPrimaryKey())) {
                    pkCols.add(SqlDialectHelper.q(targetColName, targetDbType));
                }
            }

            sb.append(String.join(",\n", colDefs));
            if (!pkCols.isEmpty()) {
                sb.append(",\n  PRIMARY KEY (")
                    .append(String.join(", ", pkCols))
                    .append(")");
            }
            sb.append("\n)");
            return sb.toString();
        } catch (Exception e) {
            throw new BusinessException("生成建表SQL失败: " + e.getMessage());
        }
    }

    private long transferData(
        JdbcTemplate sourceJdbc,
        JdbcTemplate targetJdbc,
        String srcTable,
        String tgtTable,
        TableTransferConfig cfg,
        int batchSize,
        DataTransferProgressVO progress,
        String taskId,
        String srcSchema,
        String tgtSchema
    ) {
        // Resolve db types once to avoid repeated connection metadata lookups
        String srcDbType = resolveDbTypeFromJdbc(sourceJdbc);
        String tgtDbType = resolveDbTypeFromJdbc(targetJdbc);

        // 源列名(小写) → 目标列名映射;数据阶段必须尊重列映射,否则重命名列时
        // INSERT 用源列名写入目标(目标已按目标列名建表)会报 unknown column。
        Map<String, String> colMap = new java.util.HashMap<>();
        if (cfg != null && cfg.getColumnMappings() != null) {
            for (TableTransferConfig.ColumnMappingDTO m : cfg.getColumnMappings()) {
                if (m.getSourceColumn() != null && m.getTargetColumn() != null
                        && !m.getTargetColumn().isBlank()) {
                    colMap.put(m.getSourceColumn().toLowerCase(Locale.ROOT), m.getTargetColumn());
                }
            }
        }

        // PostgreSQL/Oracle 使用显式 schema.table，不能依赖连接级上下文或 search_path。
        String srcQualified = qualifyTableName(srcTable, srcSchema, srcDbType);
        String tgtQualified = qualifyTableName(tgtTable, tgtSchema, tgtDbType);

        // Get total count
        Long total = sourceJdbc.queryForObject(
            "SELECT COUNT(*) FROM " + srcQualified,
            Long.class
        );
        if (total == null || total == 0) return 0;

        // 分页必须带稳定排序,否则 LIMIT/OFFSET 跨批可能重复/漏行。优先按主键排序;
        // 无主键时退回无序分页(记 warn),避免因排序 LOB 列等报错。
        List<String> pkColumns = resolvePrimaryKeyColumns(sourceJdbc, srcTable, srcSchema);
        String orderByClause = "";
        if (!pkColumns.isEmpty()) {
            orderByClause = " ORDER BY " + pkColumns.stream()
                    .map(c -> SqlDialectHelper.q(c, srcDbType))
                    .collect(Collectors.joining(", "));
        } else {
            log.warn("表 {} 无主键,分页传输无法保证稳定排序,批次间可能重复或遗漏行", srcTable);
        }

        long transferred = 0;
        int offset = 0;
        String insertSql = null;
        List<String> colNames = null;

        while (offset < total) {
            // Fetch batch from source。SQLServer 的 OFFSET/FETCH 需要 ORDER BY:
            // 有主键排序时用它,否则用占位 ORDER BY (SELECT NULL)。
            String fetchSql = buildFetchSql(
                srcDbType,
                srcQualified,
                orderByClause,
                offset,
                batchSize
            );

            // 传输链路读原始行,不能用 sanitizeRows —— 它是给 JSON 展示用的,会把 byte[]
            // 编码成 Base64 字符串,写进目标 BLOB/BYTEA 就是二次编码的乱码。原始值交给
            // convertJdbcParam 逐个转成 JDBC 标准类型(byte[] 原样保留)。
            List<Map<String, Object>> batch = sourceJdbc.queryForList(fetchSql);
            if (batch.isEmpty()) break;
            // 分页包装注入的行号列不属于源表,在这里一次剥净
            stripPaginationAlias(batch);

            // Lazily build INSERT SQL once from first batch
            if (insertSql == null) {
                colNames = new ArrayList<>(batch.get(0).keySet());
                List<String> quotedCols = new ArrayList<>();
                for (String col : colNames) {
                    // 源列名按映射转成目标列名(无映射则同名)
                    String tgtCol = colMap.getOrDefault(col.toLowerCase(Locale.ROOT), col);
                    quotedCols.add(SqlDialectHelper.q(tgtCol, tgtDbType));
                }
                insertSql =
                    "INSERT INTO " +
                    tgtQualified +
                    " (" +
                    String.join(", ", quotedCols) +
                    ") VALUES (" +
                    String.join(
                        ", ",
                        java.util.Collections.nCopies(colNames.size(), "?")
                    ) +
                    ")";
            }

            List<Object[]> batchArgs = new ArrayList<>();
            for (Map<String, Object> row : batch) {
                Object[] args = new Object[colNames.size()];
                for (int i = 0; i < colNames.size(); i++) {
                    args[i] = convertJdbcParam(row.get(colNames.get(i)));
                }
                batchArgs.add(args);
            }
            targetJdbc.batchUpdate(insertSql, batchArgs);

            transferred += batch.size();
            offset += batchSize;
            progress.setCurrentTableRowsTransferred(transferred);
            progressMap.put(taskId, progress);
        }

        return transferred;
    }

    private String resolveDbType(Long dataSourceId) {
        DataSource ds = dataSourceMapper.selectById(dataSourceId);
        if (ds == null) throw new BusinessException(
            "数据源不存在: " + dataSourceId
        );
        return ds.getDbType();
    }

    private List<TableTransferConfig> resolvePrecheckTables(
        DataTransferDTO dto
    ) {
        if (dto.getTables() != null && !dto.getTables().isEmpty()) {
            return dto.getTables();
        }
        try {
            List<String> sourceTables = metadataService.getTables(
                dto.getSourceDataSourceId(),
                dto.getSourceDatabaseName(),
                dto.getSourceSchemaName()
            );
            List<TableTransferConfig> configs = new ArrayList<>();
            for (String table : sourceTables) {
                TableTransferConfig cfg = new TableTransferConfig();
                cfg.setSourceTableName(table);
                cfg.setTargetTableName(table);
                cfg.setCreateTargetTable(true);
                configs.add(cfg);
            }
            return configs;
        } catch (Exception e) {
            throw new BusinessException(
                "获取源表列表失败: " + e.getMessage(),
                e
            );
        }
    }

    private DataMigrationPrecheckVO.ColumnMappingPrecheck buildColumnPrecheck(
        TableVO.ColumnVO col,
        TableTransferConfig cfg,
        String sourceDbType,
        String targetDbType
    ) {
        TableTransferConfig.ColumnMappingDTO override =
            findColumnMapping(cfg, col.getColumnName());
        String targetColumn =
            override != null && override.getTargetColumn() != null
                ? override.getTargetColumn()
                : col.getColumnName();
        String targetType =
            override != null && override.getTargetType() != null
                ? override.getTargetType()
                : TypeMappingHelper
                    .mapType(col.getDataType(), sourceDbType, targetDbType)
                    .getTargetType();

        ColumnAssessment assessment = assessColumnMapping(
            col.getDataType(),
            targetType,
            sourceDbType,
            targetDbType,
            override != null && override.getTargetType() != null
        );

        DataMigrationPrecheckVO.ColumnMappingPrecheck cm =
            new DataMigrationPrecheckVO.ColumnMappingPrecheck();
        cm.setSourceColumn(col.getColumnName());
        cm.setTargetColumn(targetColumn);
        cm.setSourceType(col.getDataType());
        cm.setTargetType(targetType);
        cm.setStatus(assessment.status());
        cm.setMessage(assessment.message());
        return cm;
    }

    private TableTransferConfig.ColumnMappingDTO findColumnMapping(
        TableTransferConfig cfg,
        String sourceColumn
    ) {
        if (cfg.getColumnMappings() == null) return null;
        for (TableTransferConfig.ColumnMappingDTO mapping : cfg.getColumnMappings()) {
            if (sourceColumn.equals(mapping.getSourceColumn())) {
                return mapping;
            }
        }
        return null;
    }

    private ColumnAssessment assessColumnMapping(
        String sourceType,
        String targetType,
        String sourceDbType,
        String targetDbType,
        boolean manualOverride
    ) {
        String type = normalizeType(sourceType);
        if (type.isBlank()) {
            return new ColumnAssessment(
                "MANUAL",
                "源字段类型为空，请手动确认目标类型。"
            );
        }
        if (containsAny(type, "GEOMETRY", "GEOGRAPHY", "SQL_VARIANT", "HIERARCHYID", "CURSOR")) {
            return new ColumnAssessment(
                "BLOCKED",
                "当前版本不支持自动迁移 " + sourceType + " 类型，请改用手工脚本或专用迁移方案。"
            );
        }
        if (
            containsAny(
                type,
                "ENUM",
                "SET",
                "ARRAY",
                "JSON",
                "JSONB",
                "UUID",
                "XML",
                "HSTORE",
                "INET",
                "CIDR",
                "MACADDR",
                "MONEY",
                "INTERVAL"
            )
        ) {
            return new ColumnAssessment(
                manualOverride ? "WARN" : "MANUAL",
                "复杂类型 " + sourceType + " 需要确认目标库语义和约束表达。"
            );
        }
        if (!sameDbFamily(sourceDbType, targetDbType) && isRiskyPortableType(type)) {
            return new ColumnAssessment(
                "WARN",
                sourceType + " 到 " + targetType + " 可能存在精度、时区、字符集或大字段语义差异。"
            );
        }
        return new ColumnAssessment("OK", "");
    }

    private boolean isRiskyPortableType(String normalizedType) {
        return containsAny(
            normalizedType,
            "UNSIGNED",
            "DATE",
            "TIME",
            "TIMESTAMP",
            "DATETIME",
            "DECIMAL",
            "NUMERIC",
            "FLOAT",
            "DOUBLE",
            "REAL",
            "TEXT",
            "CLOB",
            "BLOB",
            "BYTEA",
            "BINARY"
        );
    }

    private boolean containsAny(String value, String... tokens) {
        for (String token : tokens) {
            if (value.contains(token)) return true;
        }
        return false;
    }

    private void incrementStatusCounter(
        DataMigrationPrecheckVO result,
        String status
    ) {
        switch (status) {
            case "BLOCKED" -> result.setBlockedCount(result.getBlockedCount() + 1);
            case "MANUAL" -> result.setManualCount(result.getManualCount() + 1);
            case "WARN" -> result.setWarnCount(result.getWarnCount() + 1);
            default -> result.setOkCount(result.getOkCount() + 1);
        }
    }

    private void finishPrecheckSummary(DataMigrationPrecheckVO result) {
        boolean hasBlocked =
            result.getBlockedCount() > 0 ||
            hasBlockingIssue(result.getIssues());
        boolean hasManual = result.getManualCount() > 0;
        boolean hasWarn =
            result.getWarnCount() > 0 ||
            hasWarnIssue(result.getIssues());
        String status = hasBlocked
            ? "BLOCKED"
            : hasManual
                ? "MANUAL"
                : hasWarn
                    ? "WARN"
                    : "OK";
        result.setStatus(status);
        result.setBlocked(hasBlocked);
        result.setSupported(!hasBlocked);
        if (hasBlocked) {
            result.setSummary("存在阻断项，当前不能直接执行迁移。");
        } else if (hasManual) {
            result.setSummary("存在需要人工确认的字段映射，确认后可继续迁移。");
        } else if (hasWarn) {
            result.setSummary("存在兼容性提示，建议先迁移少量数据验证。");
        } else {
            result.setSummary("预检通过，未发现阻断项。");
        }
    }

    private boolean hasBlockingIssue(
        List<DataMigrationPrecheckVO.PrecheckIssue> issues
    ) {
        if (issues == null) return false;
        return issues
            .stream()
            .anyMatch(i -> "BLOCKED".equalsIgnoreCase(i.getLevel()));
    }

    private boolean hasWarnIssue(
        List<DataMigrationPrecheckVO.PrecheckIssue> issues
    ) {
        if (issues == null) return false;
        return issues
            .stream()
            .anyMatch(i -> "WARN".equalsIgnoreCase(i.getLevel()));
    }

    private DataMigrationPrecheckVO.PrecheckIssue issue(
        String level,
        String code,
        String message
    ) {
        DataMigrationPrecheckVO.PrecheckIssue issue =
            new DataMigrationPrecheckVO.PrecheckIssue();
        issue.setLevel(level);
        issue.setCode(code);
        issue.setMessage(message);
        return issue;
    }

    private String maxStatus(String current, String next) {
        return statusRank(next) > statusRank(current) ? next : current;
    }

    private int statusRank(String status) {
        return switch (status) {
            case "BLOCKED" -> 4;
            case "MANUAL" -> 3;
            case "WARN" -> 2;
            default -> 1;
        };
    }

    private String normalizeDbType(String dbType) {
        return defaultString(dbType, "")
            .trim()
            .toUpperCase(Locale.ROOT)
            .replace("-", "_")
            .replace(" ", "_");
    }

    private String normalizeType(String type) {
        return defaultString(type, "")
            .trim()
            .toUpperCase(Locale.ROOT)
            .replaceAll("\\s+", " ");
    }

    private boolean isNonRelationalDb(String normalizedDbType) {
        return NON_RELATIONAL_DB_TYPES.contains(normalizedDbType);
    }

    private boolean isKnownMigrationDb(String normalizedDbType) {
        return KNOWN_MIGRATION_DB_TYPES.contains(normalizedDbType) ||
            isNonRelationalDb(normalizedDbType);
    }

    private boolean sameDbFamily(String sourceDbType, String targetDbType) {
        return dbFamily(sourceDbType).equals(dbFamily(targetDbType));
    }

    private String dbFamily(String dbType) {
        String normalized = normalizeDbType(dbType);
        if (Set.of("MYSQL", "MARIADB", "OCEANBASE", "TIDB", "DORIS", "STARROCKS",
                "PERCONA", "MATRIXONE", "GREPTIMEDB", "AURORA_MYSQL").contains(normalized)) {
            return "MYSQL";
        }
        if (Set.of("POSTGRESQL", "OPENGAUSS", "GAUSSDB", "KINGBASE", "KINGBASE_ES", "SUNDB", "COCKROACHDB", "REDSHIFT", "DUCKDB",
                "TIMESCALEDB", "EDB", "NEON", "SUPABASE", "RISINGWAVE", "MATERIALIZE", "CRATEDB", "AURORA_POSTGRESQL").contains(normalized)) {
            return "PG";
        }
        if (Set.of("ORACLE", "OCEANBASE_ORACLE", "ORACLE_AUTONOMOUS", "DM").contains(normalized)) {
            return "ORACLE";
        }
        return normalized;
    }

    private String defaultString(String value, String fallback) {
        return value == null || value.isBlank() ? fallback : value;
    }

    private record ColumnAssessment(String status, String message) {}

    /**
     * 通过 JDBC 元数据取源表主键列(按 KEY_SEQ 排序)。取不到时返回空列表,
     * 调用方据此决定是否降级为无序分页。
     */
    private List<String> resolvePrimaryKeyColumns(JdbcTemplate jdbc, String table, String schema) {
        try {
            List<String> pk = jdbc.execute((Connection conn) -> {
                java.util.TreeMap<Short, String> bySeq = new java.util.TreeMap<>();
                String metadataSchema = schema != null && !schema.isBlank() ? schema : conn.getSchema();
                try (ResultSet rs = conn.getMetaData().getPrimaryKeys(conn.getCatalog(), metadataSchema, table)) {
                    while (rs.next()) {
                        bySeq.put(rs.getShort("KEY_SEQ"), rs.getString("COLUMN_NAME"));
                    }
                }
                return new ArrayList<String>(bySeq.values());
            });
            return pk == null ? List.of() : pk;
        } catch (Exception e) {
            log.warn("取表 {} 主键失败,分页将降级为无序: {}", table, e.getMessage());
            return List.of();
        }
    }

    private String resolveDbTypeFromJdbc(JdbcTemplate jdbc) {
        try (Connection connection = jdbc.getDataSource().getConnection()) {
            String url = connection.getMetaData().getURL();
            if (url == null) return "UNKNOWN";
            String lower = url.toLowerCase(Locale.ROOT);
            if (lower.contains("postgresql")) return "POSTGRESQL";
            if (lower.contains("mariadb")) return "MARIADB";
            if (lower.contains("mysql")) return "MYSQL";
            if (lower.contains("oracle")) return "ORACLE";
            if (lower.contains("sqlserver")) return "SQLSERVER";
            if (lower.contains("duckdb")) return "DUCKDB";
            if (lower.contains("sqlite")) return "SQLITE";
            if (lower.contains("clickhouse")) return "CLICKHOUSE";
            if (lower.contains("gbasedbt")) return "GBASE8S";
            if (lower.contains("gbase")) return "GBASE8A";
            if (lower.contains("informix")) return "INFORMIX";
            if (lower.contains("hive2")) return "HIVE";
            if (lower.contains("presto")) return "PRESTO";
            if (lower.contains("trino")) return "TRINO";
            if (lower.contains("xugu")) return "XUGUDB";
            if (lower.contains("kingbase")) return "KINGBASE";
            if (lower.contains("jdbc:dm:")) return "DM";
            if (lower.contains("h2")) return "H2";
            // 真正未知的方言不再回落 MYSQL（会错误套用反引号与 MySQL 语法），
            // 用中性 UNKNOWN 值，引号风格由 SqlIdentifierUtils 按 SQL 标准双引号处理
            return "UNKNOWN";
        } catch (Exception e) {
            return "UNKNOWN";
        }
    }

    private JdbcTemplate getJdbcTemplate(
        Long dataSourceId,
        String databaseName,
        String schemaName
    ) {
        DataSource config = dataSourceMapper.selectById(dataSourceId);
        if (config == null) throw new BusinessException(
            "数据源不存在: " + dataSourceId
        );
        DataSource copy = new DataSource();
        BeanUtils.copyProperties(config, copy);
        copy.setPassword(passwordCrypto.decryptIfPresent(config.getPassword()));
        try {
            JdbcTemplate jdbc = DynamicDataSource.getJdbcTemplate(
                copy,
                databaseName
            );
            DbContextSwitcher.switchContext(
                jdbc,
                config.getDbType(),
                databaseName,
                schemaName
            );
            return jdbc;
        } catch (Exception e) {
            throw new BusinessException("获取连接失败: " + e.getMessage());
        }
    }

    private static final Set<String> FETCH_FIRST_DB = Set.of(
        "DB2"
    );

    /**
     * 组装源端取批 SQL。Oracle 系（Oracle/DM/OceanBase Oracle 模式）11g 无
     * OFFSET/FETCH FIRST（12c+ 才有），用 ROWNUM 双层包装，全版本可用；
     * 其余方言在基础查询尾部追加 {@link #buildPaginationClause}。
     */
    private String buildFetchSql(String dbType, String quotedTable, String orderByClause, int offset, int limit) {
        String baseSql = "SELECT * FROM " + quotedTable + orderByClause;
        if (SqlDialectHelper.isOracleFamily(dbType)) {
            // Oracle 分页要靠 ROWNUM 双层包装,包装用的行号别名会出现在 queryForList 的结果键里。
            // 别名取 MAGIC_DT_RN_ 这种带前缀的名字,避免撞上业务真列(旧实现用 rn_,源表真有 RN_ 列时
            // 会被后续过滤误删);取出后由 stripPaginationAlias 统一剥掉,下游拿到的就是纯源列。
            return "SELECT * FROM (SELECT t_.*, ROWNUM " + ORACLE_PAGE_ROW_ALIAS + " FROM (" + baseSql + ") t_"
                    + " WHERE ROWNUM <= " + (offset + limit) + ") WHERE " + ORACLE_PAGE_ROW_ALIAS + " > " + offset;
        }
        return baseSql + buildPaginationClause(dbType, offset, limit, !orderByClause.isEmpty());
    }

    /** Oracle 分页包装的行号别名。带 magic_dt_ 前缀,实际业务表不会用这个列名。 */
    static final String ORACLE_PAGE_ROW_ALIAS = "magic_dt_rn_";

    /**
     * 剥掉 Oracle 分页包装注入的行号列。
     * buildFetchSql 的 Oracle 分支会多投影一个 ROWNUM 别名,它不属于源表,
     * 既不能进 INSERT 列表也不该参与数据搬运。在取数边界一次剥净,
     * 下游(建 INSERT、取值)就不必再关心分页实现细节。
     * Oracle 会把未加引号的标识符折成大写,所以按忽略大小写匹配。
     */
    static void stripPaginationAlias(List<Map<String, Object>> rows) {
        if (rows == null) return;
        for (Map<String, Object> row : rows) {
            if (row == null) continue;
            row.keySet().removeIf(k -> k != null && k.equalsIgnoreCase(ORACLE_PAGE_ROW_ALIAS));
        }
    }

    /**
     * 钳制 batchSize:null 或 <=0 会导致 NPE 或 LIMIT 0 静默传 0 行"成功"。
     * 缺省/非法值回落到 1000,上限 100000 防止一次拉爆内存。
     */
    static int normalizeBatchSize(Integer batchSize) {
        if (batchSize == null || batchSize <= 0) return 1000;
        return Math.min(batchSize, 100000);
    }

    private String buildPaginationClause(String dbType, int offset, int limit) {
        return buildPaginationClause(dbType, offset, limit, false);
    }

    private String buildPaginationClause(String dbType, int offset, int limit, boolean hasOrderBy) {
        String upper = dbType.toUpperCase();
        if ("SQLSERVER".equals(upper)) {
            // 已有外部 ORDER BY 时不再补占位排序,避免出现两个 ORDER BY
            String orderPrefix = hasOrderBy ? "" : " ORDER BY (SELECT NULL)";
            return (
                orderPrefix +
                " OFFSET " +
                offset +
                " ROWS FETCH NEXT " +
                limit +
                " ROWS ONLY"
            );
        }
        if (FETCH_FIRST_DB.contains(upper)) {
            return (
                " OFFSET " +
                offset +
                " ROWS FETCH FIRST " +
                limit +
                " ROWS ONLY"
            );
        }
        return " LIMIT " + limit + " OFFSET " + offset;
    }

    /**
     * 将参数值转换为适合 JDBC PreparedStatement 的类型，避免数据库类型不匹配
     */
    private static Object convertJdbcParam(Object val) {
        if (val == null) return null;
        // 已经是 JDBC 标准类型，直接返回
        if (
            val instanceof String ||
            val instanceof Number ||
            val instanceof Boolean ||
            val instanceof java.sql.Date ||
            val instanceof java.sql.Timestamp ||
            val instanceof java.sql.Time ||
            val instanceof byte[]
        ) {
            return val;
        }
        // java.time.LocalDate → java.sql.Date
        if (val instanceof LocalDate ld) {
            return Date.valueOf(ld);
        }
        // java.time.LocalDateTime → java.sql.Timestamp
        if (val instanceof LocalDateTime ldt) {
            return Timestamp.valueOf(ldt);
        }
        // java.time.LocalTime → java.sql.Time
        if (val instanceof java.time.LocalTime lt) {
            return java.sql.Time.valueOf(lt);
        }
        // 其他类型（如驱动特有类型）回退到字符串
        return val.toString();
    }

    private boolean needsSize(String type, String dbType) {
        String upper = type.toUpperCase();
        Set<String> noSize = Set.of(
            "TEXT",
            "BLOB",
            "BYTEA",
            "DATE",
            "TIMESTAMP",
            "DATETIME",
            "BOOLEAN",
            "BIGINT",
            "INTEGER",
            "INT",
            "SMALLINT",
            "TINYINT",
            "FLOAT",
            "DOUBLE",
            "DOUBLE PRECISION",
            "REAL",
            "SERIAL",
            "BIGSERIAL",
            "SMALLSERIAL",
            "CLOB",
            "LONGTEXT",
            "MEDIUMTEXT",
            "TINYTEXT",
            "LONGBLOB",
            "MEDIUMBLOB",
            "TINYBLOB",
            // ClickHouse 目标族映射类型：尺寸语义不同，不能追加源列尺寸
            "STRING",
            "INT8",
            "INT16",
            "INT32",
            "INT64",
            "UINT8",
            "UINT16",
            "UINT32",
            "UINT64",
            "FLOAT32",
            "FLOAT64",
            // PostgreSQL 具名整数类型（int2/int4/int8、float4/float8）不接受尺寸参数
            "INT2",
            "INT4",
            "FLOAT4",
            "FLOAT8"
        );
        return !noSize.contains(upper);
    }

    private String effectiveSqlSchema(String schemaName, String databaseName, String dbType) {
        if (schemaName != null && !schemaName.isBlank()) return schemaName;
        // Oracle historically used databaseName as the owner/schema input.
        // Preserve that compatibility without ever treating a PostgreSQL database as a schema.
        return SqlDialectHelper.isOracleFamily(dbType) ? databaseName : schemaName;
    }

    /**
     * 为 PostgreSQL/Oracle 生成 schema.table 格式的全限定表名。
     * 其他方言保留既有行为，由数据库上下文负责切库/切 schema。
     */
    private String qualifyTableName(String tableName, String schemaName, String dbType) {
        if (schemaName == null || schemaName.isBlank()) {
            return SqlDialectHelper.q(tableName, dbType);
        }
        if (SqlDialectHelper.isPGFamily(dbType) || SqlDialectHelper.isOracleFamily(dbType)) {
            return SqlDialectHelper.q(schemaName, dbType) + "." +
                   SqlDialectHelper.q(tableName, dbType);
        }
        // 其他数据库暂不强制 schema 前缀，保持既有上下文切换行为
        return SqlDialectHelper.q(tableName, dbType);
    }

}
