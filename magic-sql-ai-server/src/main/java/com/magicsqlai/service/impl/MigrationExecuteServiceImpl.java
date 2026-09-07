package com.magicsqlai.service.impl;

import com.magicsqlai.common.DbVersionHelper;
import com.magicsqlai.common.SqlRewriteRules;
import com.magicsqlai.config.DynamicDataSource;
import com.magicsqlai.dto.MigrationExecuteDTO;
import com.magicsqlai.entity.DataSource;
import com.magicsqlai.enums.DbTypeEnum;
import com.magicsqlai.service.DataSourcePasswordCrypto;
import com.magicsqlai.service.DataSourceService;
import com.magicsqlai.service.MigrationExecuteService;
import com.magicsqlai.vo.MigrationExecuteResultVO;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.sql.ResultSetMetaData;
import java.util.*;
import java.util.concurrent.atomic.AtomicLong;

/**
 * 迁移执行服务实现 — 分阶段执行结构+数据迁移
 */
@Slf4j
@Service
@RequiredArgsConstructor
public class MigrationExecuteServiceImpl implements MigrationExecuteService {

    private final DataSourceService dataSourceService;
    private final DataSourcePasswordCrypto passwordCrypto;

    @Override
    public MigrationExecuteResultVO execute(MigrationExecuteDTO dto) {
        log.info("开始迁移执行: {} 表, 结构={}, 数据={}",
                dto.getTables().size(), dto.getMigrateStructure(), dto.getMigrateData());

        try {
            return executeInternal(dto);
        } catch (IllegalArgumentException e) {
            throw e;
        } catch (Exception e) {
            log.error("迁移执行失败", e);
            throw new RuntimeException("迁移执行失败: " + e.getMessage(), e);
        }
    }

    private MigrationExecuteResultVO executeInternal(MigrationExecuteDTO dto) throws Exception {

        // 1. 获取源和目标连接
        DataSource sourceDs = dataSourceService.getById(dto.getSourceConnectionId());
        DataSource targetDs = dataSourceService.getById(dto.getTargetConnectionId());
        if (sourceDs == null) {
            throw new IllegalArgumentException("源数据源不存在: " + dto.getSourceConnectionId());
        }
        if (targetDs == null) {
            throw new IllegalArgumentException("目标数据源不存在: " + dto.getTargetConnectionId());
        }

        // 解密密码并获取 JdbcTemplate
        DataSource sourceDsCopy = new DataSource();
        org.springframework.beans.BeanUtils.copyProperties(sourceDs, sourceDsCopy);
        sourceDsCopy.setPassword(passwordCrypto.decryptIfPresent(sourceDs.getPassword()));

        DataSource targetDsCopy = new DataSource();
        org.springframework.beans.BeanUtils.copyProperties(targetDs, targetDsCopy);
        targetDsCopy.setPassword(passwordCrypto.decryptIfPresent(targetDs.getPassword()));

        JdbcTemplate sourceJdbc = DynamicDataSource.getJdbcTemplate(sourceDsCopy, dto.getSourceDatabase());
        JdbcTemplate targetJdbc = DynamicDataSource.getJdbcTemplate(targetDsCopy, dto.getTargetDatabase());

        String sourceDbType = sourceDs.getDbType();
        String targetDbType = targetDs.getDbType();
        try {
            DbTypeEnum sourceType = DbTypeEnum.fromName(sourceDbType);
            DbTypeEnum targetType = DbTypeEnum.fromName(targetDbType);
            if (sourceType.getDriverFamily() == DbTypeEnum.DriverFamily.MYSQL
                    && targetType.getDriverFamily() == DbTypeEnum.DriverFamily.MYSQL) {
                sourceDbType = DbTypeEnum.MYSQL.name();
                targetDbType = DbTypeEnum.MYSQL.name();
            }
        } catch (IllegalArgumentException ignored) {
            // 未知类型保持原值，继续沿用现有通用/异构迁移逻辑。
        }

        List<String> logs = new ArrayList<>();
        List<String> successTables = new ArrayList<>();
        List<MigrationExecuteResultVO.FailedTable> failedTables = new ArrayList<>();

        int totalTables = dto.getTables().size();
        int completedTables = 0;

        // 2. 确定起始点（断点续传）
        int startIndex = 0;
        if (dto.getResumeFromTable() != null) {
            startIndex = dto.getTables().indexOf(dto.getResumeFromTable());
            if (startIndex == -1) startIndex = 0;
            logs.add(String.format("从表 %s 继续执行（索引 %d）", dto.getResumeFromTable(), startIndex));
        }

        String currentTable = null;
        Long currentTableTotalRows = 0L;
        AtomicLong currentTableMigratedRows = new AtomicLong(0L);

        try {
            // 3. 阶段1: 结构迁移（DDL）
            if (Boolean.TRUE.equals(dto.getMigrateStructure())) {
                logs.add("=== 阶段 1: 结构迁移 ===");
                for (int i = startIndex; i < dto.getTables().size(); i++) {
                    String tableName = dto.getTables().get(i);
                    currentTable = tableName;

                    try {
                        migrateTableStructure(sourceJdbc, targetJdbc, sourceDbType, targetDbType,
                                dto.getSourceDatabase(), dto.getTargetDatabase(),
                                dto.getSourceSchema(), dto.getTargetSchema(),
                                tableName, dto.getTargetVersion(),
                                Boolean.TRUE.equals(dto.getMigrateIndexes()), logs);
                        logs.add(String.format("✓ 表 %s 结构迁移成功", tableName));
                        if (!Boolean.TRUE.equals(dto.getMigrateData())) {
                            successTables.add(tableName);
                            completedTables++;
                        }
                    } catch (Exception e) {
                        String errMsg = String.format("✗ 表 %s 结构迁移失败: %s", tableName, e.getMessage());
                        logs.add(errMsg);
                        log.error(errMsg, e);
                        failedTables.add(MigrationExecuteResultVO.FailedTable.builder()
                                .tableName(tableName).phase("STRUCTURE").reason(e.getMessage()).build());

                        if ("FAIL".equals(dto.getConflictStrategy())) {
                            throw new RuntimeException("结构迁移失败，停止执行: " + e.getMessage(), e);
                        }
                    }
                }
            }

            // 4. 阶段2: 数据迁移
            if (Boolean.TRUE.equals(dto.getMigrateData())) {
                logs.add("=== 阶段 2: 数据迁移 ===");
                int batchSize = dto.getBatchSize() != null ? dto.getBatchSize() : 1000;

                for (int i = startIndex; i < dto.getTables().size(); i++) {
                    String tableName = dto.getTables().get(i);
                    currentTable = tableName;
                    currentTableMigratedRows.set(0L);

                    // 跳过结构迁移失败的表
                    boolean structureFailed = failedTables.stream()
                            .anyMatch(f -> f.getTableName().equals(tableName) && "STRUCTURE".equals(f.getPhase()));
                    if (structureFailed) {
                        logs.add(String.format("⊘ 表 %s 结构迁移失败，跳过数据迁移", tableName));
                        continue;
                    }

                    try {
                        long startOffset = (tableName.equals(dto.getResumeFromTable()) && dto.getResumeFromOffset() != null)
                                ? dto.getResumeFromOffset() : 0L;

                        long migratedRows = migrateTableData(sourceJdbc, targetJdbc, sourceDbType, targetDbType,
                                dto.getSourceSchema(), dto.getTargetSchema(), tableName,
                                batchSize, startOffset, dto.getConflictStrategy(), currentTableMigratedRows, logs);

                        currentTableTotalRows = migratedRows;
                        logs.add(String.format("✓ 表 %s 数据迁移成功: %d 行", tableName, migratedRows));
                        successTables.add(tableName);
                        completedTables++;

                    } catch (Exception e) {
                        String errMsg = String.format("✗ 表 %s 数据迁移失败: %s", tableName, e.getMessage());
                        logs.add(errMsg);
                        log.error(errMsg, e);
                        failedTables.add(MigrationExecuteResultVO.FailedTable.builder()
                                .tableName(tableName).phase("DATA")
                                .reason(e.getMessage()).build());

                        if ("FAIL".equals(dto.getConflictStrategy())) {
                            throw new RuntimeException("数据迁移失败，停止执行: " + e.getMessage(), e);
                        }
                    }
                }
            }

            // 5. 阶段3: 外键迁移（最后才加，避免插入顺序问题）
            if (Boolean.TRUE.equals(dto.getMigrateForeignKeys())) {
                logs.add("=== 阶段 3: 外键迁移 ===");
                for (String tableName : dto.getTables()) {
                    try {
                        migrateForeignKeys(sourceJdbc, targetJdbc, sourceDbType, targetDbType,
                                dto.getSourceDatabase(), dto.getTargetDatabase(),
                                dto.getSourceSchema(), dto.getTargetSchema(), tableName, logs);
                        logs.add(String.format("✓ 表 %s 外键迁移成功", tableName));
                    } catch (Exception e) {
                        logs.add(String.format("✗ 表 %s 外键迁移失败: %s", tableName, e.getMessage()));
                        log.warn("外键迁移失败: {}", e.getMessage());
                        // 外键失败不算致命错误
                    }
                }
            }

            logs.add("=== 迁移完成 ===");
            return MigrationExecuteResultVO.builder()
                    .phase("COMPLETED")
                    .totalTables(totalTables)
                    .completedTables(completedTables)
                    .currentTable(currentTable)
                    .currentTableTotalRows(currentTableTotalRows)
                    .currentTableMigratedRows(currentTableMigratedRows.get())
                    .overallProgress(100)
                    .successTables(successTables)
                    .failedTables(failedTables)
                    .logs(logs)
                    .build();

        } catch (Exception e) {
            log.error("迁移执行失败", e);
            logs.add("!!! 迁移执行失败: " + e.getMessage());
            return MigrationExecuteResultVO.builder()
                    .phase("FAILED")
                    .totalTables(totalTables)
                    .completedTables(completedTables)
                    .currentTable(currentTable)
                    .currentTableTotalRows(currentTableTotalRows)
                    .currentTableMigratedRows(currentTableMigratedRows.get())
                    .overallProgress((completedTables * 100) / Math.max(1, totalTables))
                    .successTables(successTables)
                    .failedTables(failedTables)
                    .resumeTable(currentTable)
                    .resumeOffset(currentTableMigratedRows.get())
                    .logs(logs)
                    .build();
        }
    }

    /**
     * 迁移表结构（CREATE TABLE）
     */
    private void migrateTableStructure(JdbcTemplate sourceJdbc, JdbcTemplate targetJdbc,
                                       String sourceDbType, String targetDbType,
                                       String sourceDatabase, String targetDatabase,
                                       String sourceSchema, String targetSchema,
                                       String tableName, String targetVersion,
                                       boolean includeIndexes, List<String> logs) {
        // 1. 读取源表结构
        String sourceTableDdl = getTableDdl(sourceJdbc, sourceDbType, sourceDatabase, sourceSchema, tableName);

        // 2. 使用 SqlRewriteRules 改写 DDL
        SqlRewriteRules.RewriteResult rewriteResult = SqlRewriteRules.applyRules(
                sourceTableDdl, sourceDbType, targetDbType);

        String targetDdl = rewriteResult.sql();

        // 3. 手动处理规则引擎未覆盖的场景
        targetDdl = postProcessDdl(targetDdl, sourceDbType, targetDbType, targetVersion);
        targetDdl = qualifyCreateTableDdl(targetDdl, targetDbType, targetSchema, tableName);

        // 4. 目标库执行 DDL（先 DROP IF EXISTS）
        String dropSql = String.format("DROP TABLE IF EXISTS %s",
                qualifyTableName(tableName, targetSchema, targetDbType));
        try {
            targetJdbc.execute(dropSql);
        } catch (Exception e) {
            log.debug("DROP TABLE 失败（可能表不存在）: {}", e.getMessage());
        }

        targetJdbc.execute(targetDdl);
        logs.add(String.format("  执行 DDL: %s", targetDdl.substring(0, Math.min(80, targetDdl.length())) + "..."));
    }

    /**
     * 迁移表数据（批量 INSERT）
     */
    private long migrateTableData(JdbcTemplate sourceJdbc, JdbcTemplate targetJdbc,
                                  String sourceDbType, String targetDbType,
                                  String sourceSchema, String targetSchema,
                                  String tableName, int batchSize, long startOffset,
                                  String conflictStrategy, AtomicLong progress, List<String> logs) {
        // 1. 读取源表列定义
        String selectSql = buildColumnMetadataSelect(sourceDbType, sourceSchema, tableName);
        List<String> columns = new ArrayList<>();
        sourceJdbc.query(selectSql, rs -> {
            ResultSetMetaData meta = rs.getMetaData();
            for (int i = 1; i <= meta.getColumnCount(); i++) {
                columns.add(meta.getColumnName(i));
            }
        });

        if (columns.isEmpty()) {
            logs.add(String.format("  表 %s 无列定义，跳过数据迁移", tableName));
            return 0L;
        }

        // 2. 分批读取并插入
        long offset = startOffset;
        long totalMigrated = 0L;

        while (true) {
            String batchSelectSql = buildPaginatedSelect(
                    sourceDbType, sourceSchema, tableName, columns, offset, batchSize);
            List<Map<String, Object>> rows = sourceJdbc.queryForList(batchSelectSql);

            if (rows.isEmpty()) break;

            // 3. 批量 INSERT
            for (Map<String, Object> row : rows) {
                String insertSql = buildInsertSql(
                        targetDbType, targetSchema, tableName, columns, row, conflictStrategy);
                try {
                    int affectedRows = targetJdbc.update(insertSql);
                    if (affectedRows > 0) {
                        totalMigrated += affectedRows;
                        progress.addAndGet(affectedRows);
                    } else {
                        log.debug("插入未写入数据: table={}", tableName);
                    }
                } catch (Exception e) {
                    if ("FAIL".equals(conflictStrategy)) {
                        throw new RuntimeException("插入失败: " + e.getMessage(), e);
                    } else if ("SKIP".equals(conflictStrategy)) {
                        log.debug("跳过冲突行: {}", e.getMessage());
                    } else { // REPLACE
                        // 尝试 UPDATE（需要主键，这里简化为记录日志）
                        log.warn("REPLACE 策略需主键支持，当前跳过冲突行");
                    }
                }
            }

            offset += batchSize;
            if (rows.size() < batchSize) break; // 最后一批
        }

        return totalMigrated;
    }

    /**
     * 迁移外键约束
     */
    private void migrateForeignKeys(JdbcTemplate sourceJdbc, JdbcTemplate targetJdbc,
                                    String sourceDbType, String targetDbType,
                                    String sourceDatabase, String targetDatabase,
                                    String sourceSchema, String targetSchema,
                                    String tableName, List<String> logs) {
        String normalizedDbType = sourceDbType.toUpperCase();

        try {
            List<ForeignKeyInfo> foreignKeys = new ArrayList<>();

            // MySQL/MariaDB: 查询 information_schema.KEY_COLUMN_USAGE
            if (normalizedDbType.equals("MYSQL") || normalizedDbType.equals("MARIADB")) {
                String sql = "SELECT CONSTRAINT_NAME, COLUMN_NAME, REFERENCED_TABLE_NAME, REFERENCED_COLUMN_NAME " +
                             "FROM information_schema.KEY_COLUMN_USAGE " +
                             "WHERE TABLE_SCHEMA = ? AND TABLE_NAME = ? AND REFERENCED_TABLE_NAME IS NOT NULL";

                List<Map<String, Object>> rows = sourceJdbc.queryForList(sql, sourceDatabase, tableName);
                for (Map<String, Object> row : rows) {
                    foreignKeys.add(ForeignKeyInfo.builder()
                        .constraintName(row.get("CONSTRAINT_NAME").toString())
                        .columnName(row.get("COLUMN_NAME").toString())
                        .referencedTable(row.get("REFERENCED_TABLE_NAME").toString())
                        .referencedColumn(row.get("REFERENCED_COLUMN_NAME").toString())
                        .build());
                }
            }

            // Oracle: 查询 USER_CONSTRAINTS + USER_CONS_COLUMNS
            else if (normalizedDbType.equals("ORACLE")) {
                String sql = "SELECT uc.CONSTRAINT_NAME, ucc1.COLUMN_NAME, " +
                             "uc2.TABLE_NAME AS REFERENCED_TABLE_NAME, ucc2.COLUMN_NAME AS REFERENCED_COLUMN_NAME " +
                             "FROM USER_CONSTRAINTS uc " +
                             "JOIN USER_CONS_COLUMNS ucc1 ON uc.CONSTRAINT_NAME = ucc1.CONSTRAINT_NAME " +
                             "JOIN USER_CONSTRAINTS uc2 ON uc.R_CONSTRAINT_NAME = uc2.CONSTRAINT_NAME " +
                             "JOIN USER_CONS_COLUMNS ucc2 ON uc2.CONSTRAINT_NAME = ucc2.CONSTRAINT_NAME " +
                             "WHERE uc.TABLE_NAME = ? AND uc.CONSTRAINT_TYPE = 'R' " +
                             "AND ucc1.POSITION = ucc2.POSITION";

                List<Map<String, Object>> rows = sourceJdbc.queryForList(sql, tableName.toUpperCase());
                for (Map<String, Object> row : rows) {
                    foreignKeys.add(ForeignKeyInfo.builder()
                        .constraintName(row.get("CONSTRAINT_NAME").toString())
                        .columnName(row.get("COLUMN_NAME").toString())
                        .referencedTable(row.get("REFERENCED_TABLE_NAME").toString())
                        .referencedColumn(row.get("REFERENCED_COLUMN_NAME").toString())
                        .build());
                }
            }

            // PostgreSQL/KingbaseES/OpenGauss: 查询 information_schema.table_constraints
            else if (normalizedDbType.equals("POSTGRESQL") || normalizedDbType.equals("KINGBASE_ES")
                    || normalizedDbType.equals("OPENGAUSS")) {
                String sql = "SELECT tc.constraint_name, kcu.column_name, " +
                             "ccu.table_name AS referenced_table_name, ccu.column_name AS referenced_column_name " +
                             "FROM information_schema.table_constraints tc " +
                             "JOIN information_schema.key_column_usage kcu " +
                             "  ON tc.constraint_name = kcu.constraint_name " +
                             " AND tc.constraint_schema = kcu.constraint_schema " +
                             "JOIN information_schema.constraint_column_usage ccu " +
                             "  ON tc.constraint_name = ccu.constraint_name " +
                             " AND tc.constraint_schema = ccu.constraint_schema " +
                             "WHERE tc.constraint_type = 'FOREIGN KEY' " +
                             "  AND tc.table_name = ? " +
                             "  AND tc.table_schema = ?";

                List<Map<String, Object>> rows = sourceJdbc.queryForList(
                        sql, tableName, effectiveSchema(sourceSchema, sourceDbType));
                for (Map<String, Object> row : rows) {
                    foreignKeys.add(ForeignKeyInfo.builder()
                        .constraintName(row.get("constraint_name").toString())
                        .columnName(row.get("column_name").toString())
                        .referencedTable(row.get("referenced_table_name").toString())
                        .referencedColumn(row.get("referenced_column_name").toString())
                        .build());
                }
            }

            // SQL Server: 查询 sys.foreign_keys
            else if (normalizedDbType.equals("SQLSERVER")) {
                String sql = "SELECT fk.name AS constraint_name, " +
                             "COL_NAME(fkc.parent_object_id, fkc.parent_column_id) AS column_name, " +
                             "OBJECT_NAME(fk.referenced_object_id) AS referenced_table_name, " +
                             "COL_NAME(fkc.referenced_object_id, fkc.referenced_column_id) AS referenced_column_name " +
                             "FROM sys.foreign_keys fk " +
                             "JOIN sys.foreign_key_columns fkc ON fk.object_id = fkc.constraint_object_id " +
                             "WHERE OBJECT_NAME(fk.parent_object_id) = ?";

                List<Map<String, Object>> rows = sourceJdbc.queryForList(sql, tableName);
                for (Map<String, Object> row : rows) {
                    foreignKeys.add(ForeignKeyInfo.builder()
                        .constraintName(row.get("constraint_name").toString())
                        .columnName(row.get("column_name").toString())
                        .referencedTable(row.get("referenced_table_name").toString())
                        .referencedColumn(row.get("referenced_column_name").toString())
                        .build());
                }
            }

            else {
                logs.add(String.format("  数据库类型 %s 暂不支持外键提取，跳过", sourceDbType));
                return;
            }

            if (foreignKeys.isEmpty()) {
                logs.add(String.format("  表 %s 无外键约束", tableName));
                return;
            }

            // 在目标库创建外键
            for (ForeignKeyInfo fk : foreignKeys) {
                String alterSql = String.format(
                    "ALTER TABLE %s ADD CONSTRAINT %s FOREIGN KEY (%s) REFERENCES %s(%s)",
                    qualifyTableName(tableName, targetSchema, targetDbType),
                    quoteIdentifier(fk.constraintName, targetDbType),
                    quoteIdentifier(fk.columnName, targetDbType),
                    qualifyTableName(fk.referencedTable, targetSchema, targetDbType),
                    quoteIdentifier(fk.referencedColumn, targetDbType)
                );

                try {
                    targetJdbc.execute(alterSql);
                    logs.add(String.format("    ✓ 外键 %s 创建成功", fk.constraintName));
                } catch (Exception e) {
                    logs.add(String.format("    ✗ 外键 %s 创建失败: %s", fk.constraintName, e.getMessage()));
                    log.warn("外键创建失败: {}", alterSql, e);
                }
            }

        } catch (Exception e) {
            logs.add(String.format("  外键查询失败: %s", e.getMessage()));
            log.error("外键迁移失败: table={}", tableName, e);
        }
    }

    @lombok.Data
    @lombok.Builder
    private static class ForeignKeyInfo {
        private String constraintName;
        private String columnName;
        private String referencedTable;
        private String referencedColumn;
    }

    // ── 工具方法 ──────────────────────────────────────────────────────────

    /**
     * 从源库提取表的 DDL（CREATE TABLE 语句）
     */
    private String getTableDdl(JdbcTemplate jdbc, String dbType, String database, String schema, String tableName) {
        String normalizedDbType = dbType.toUpperCase();

        try {
            // MySQL/MariaDB: SHOW CREATE TABLE
            if (normalizedDbType.equals("MYSQL") || normalizedDbType.equals("MARIADB")) {
                String sql = String.format("SHOW CREATE TABLE %s", quoteIdentifier(tableName, dbType));
                return jdbc.queryForMap(sql).get("Create Table").toString();
            }

            // Oracle: 从 USER_TAB_COLUMNS 和 USER_CONSTRAINTS 拼装 DDL
            if (normalizedDbType.equals("ORACLE")) {
                return buildOracleDdl(jdbc, tableName);
            }

            // PostgreSQL/KingbaseES/OpenGauss: 通过元数据拼装
            if (normalizedDbType.equals("POSTGRESQL") || normalizedDbType.equals("KINGBASE_ES")
                    || normalizedDbType.equals("OPENGAUSS")) {
                return buildPostgresDdl(jdbc, schema != null ? schema : "public", tableName);
            }

            // DM/OceanBase: 尝试 SHOW CREATE TABLE（兼容 MySQL 语法）
            if (normalizedDbType.equals("DM") || normalizedDbType.startsWith("OCEANBASE")) {
                String sql = String.format("SHOW CREATE TABLE %s", quoteIdentifier(tableName, dbType));
                Map<String, Object> result = jdbc.queryForMap(sql);
                // DM 可能返回 "Create Table" 或 "TABLE_DDL"
                Object ddl = result.get("Create Table");
                if (ddl == null) ddl = result.get("TABLE_DDL");
                if (ddl != null) return ddl.toString();
            }

            // SQL Server: 通过 INFORMATION_SCHEMA 拼装
            if (normalizedDbType.equals("SQLSERVER")) {
                return buildSqlServerDdl(jdbc, schema != null ? schema : "dbo", tableName);
            }

            // 兜底：通过 JDBC 元数据拼装通用 DDL
            log.warn("数据库类型 {} 无专用 DDL 提取逻辑，使用通用元数据方式", dbType);
            return buildGenericDdl(jdbc, tableName, dbType);

        } catch (Exception e) {
            log.error("提取表 {} DDL 失败: {}", tableName, e.getMessage(), e);
            throw new RuntimeException("无法提取表 DDL: " + e.getMessage(), e);
        }
    }

    private String buildOracleDdl(JdbcTemplate jdbc, String tableName) {
        StringBuilder ddl = new StringBuilder("CREATE TABLE ").append(tableName).append(" (\n");

        String sql = "SELECT COLUMN_NAME, DATA_TYPE, DATA_LENGTH, DATA_PRECISION, DATA_SCALE, NULLABLE " +
                     "FROM USER_TAB_COLUMNS WHERE TABLE_NAME = ? ORDER BY COLUMN_ID";

        List<Map<String, Object>> columns = jdbc.queryForList(sql, tableName.toUpperCase());
        for (int i = 0; i < columns.size(); i++) {
            Map<String, Object> col = columns.get(i);
            ddl.append("  ").append(col.get("COLUMN_NAME"));

            String dataType = col.get("DATA_TYPE").toString();
            if (dataType.equals("NUMBER")) {
                Integer precision = (Integer) col.get("DATA_PRECISION");
                Integer scale = (Integer) col.get("DATA_SCALE");
                if (precision != null) {
                    ddl.append(" NUMBER(").append(precision);
                    if (scale != null && scale > 0) ddl.append(",").append(scale);
                    ddl.append(")");
                } else {
                    ddl.append(" NUMBER");
                }
            } else if (dataType.equals("VARCHAR2") || dataType.equals("CHAR")) {
                ddl.append(" ").append(dataType).append("(").append(col.get("DATA_LENGTH")).append(")");
            } else {
                ddl.append(" ").append(dataType);
            }

            if ("N".equals(col.get("NULLABLE"))) {
                ddl.append(" NOT NULL");
            }

            if (i < columns.size() - 1) ddl.append(",\n");
        }

        ddl.append("\n)");
        return ddl.toString();
    }

    private String buildPostgresDdl(JdbcTemplate jdbc, String schema, String tableName) {
        StringBuilder ddl = new StringBuilder("CREATE TABLE ").append(quoteIdentifier(tableName, "POSTGRESQL")).append(" (\n");

        String sql = "SELECT column_name, data_type, character_maximum_length, numeric_precision, numeric_scale, is_nullable " +
                     "FROM information_schema.columns WHERE table_schema = ? AND table_name = ? ORDER BY ordinal_position";

        List<Map<String, Object>> columns = jdbc.queryForList(sql, schema, tableName);
        for (int i = 0; i < columns.size(); i++) {
            Map<String, Object> col = columns.get(i);
            ddl.append("  ").append(quoteIdentifier(col.get("column_name").toString(), "POSTGRESQL"));

            String dataType = col.get("data_type").toString().toUpperCase();
            if (dataType.equals("CHARACTER VARYING") || dataType.equals("VARCHAR")) {
                ddl.append(" VARCHAR");
                if (col.get("character_maximum_length") != null) {
                    ddl.append("(").append(col.get("character_maximum_length")).append(")");
                }
            } else if (dataType.equals("NUMERIC")) {
                ddl.append(" NUMERIC");
                if (col.get("numeric_precision") != null) {
                    ddl.append("(").append(col.get("numeric_precision"));
                    if (col.get("numeric_scale") != null && ((Number)col.get("numeric_scale")).intValue() > 0) {
                        ddl.append(",").append(col.get("numeric_scale"));
                    }
                    ddl.append(")");
                }
            } else {
                ddl.append(" ").append(dataType);
            }

            if ("NO".equals(col.get("is_nullable"))) {
                ddl.append(" NOT NULL");
            }

            if (i < columns.size() - 1) ddl.append(",\n");
        }

        ddl.append("\n)");
        return ddl.toString();
    }

    private String buildSqlServerDdl(JdbcTemplate jdbc, String schema, String tableName) {
        StringBuilder ddl = new StringBuilder("CREATE TABLE ").append(quoteIdentifier(tableName, "SQLSERVER")).append(" (\n");

        String sql = "SELECT COLUMN_NAME, DATA_TYPE, CHARACTER_MAXIMUM_LENGTH, NUMERIC_PRECISION, NUMERIC_SCALE, IS_NULLABLE " +
                     "FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = ? AND TABLE_NAME = ? ORDER BY ORDINAL_POSITION";

        List<Map<String, Object>> columns = jdbc.queryForList(sql, schema, tableName);
        for (int i = 0; i < columns.size(); i++) {
            Map<String, Object> col = columns.get(i);
            ddl.append("  ").append(quoteIdentifier(col.get("COLUMN_NAME").toString(), "SQLSERVER"));

            String dataType = col.get("DATA_TYPE").toString().toUpperCase();
            if (dataType.equals("VARCHAR") || dataType.equals("NVARCHAR") || dataType.equals("CHAR")) {
                ddl.append(" ").append(dataType);
                if (col.get("CHARACTER_MAXIMUM_LENGTH") != null) {
                    int len = ((Number)col.get("CHARACTER_MAXIMUM_LENGTH")).intValue();
                    ddl.append("(").append(len == -1 ? "MAX" : String.valueOf(len)).append(")");
                }
            } else if (dataType.equals("DECIMAL") || dataType.equals("NUMERIC")) {
                ddl.append(" ").append(dataType);
                if (col.get("NUMERIC_PRECISION") != null) {
                    ddl.append("(").append(col.get("NUMERIC_PRECISION"));
                    if (col.get("NUMERIC_SCALE") != null) {
                        ddl.append(",").append(col.get("NUMERIC_SCALE"));
                    }
                    ddl.append(")");
                }
            } else {
                ddl.append(" ").append(dataType);
            }

            if ("NO".equals(col.get("IS_NULLABLE"))) {
                ddl.append(" NOT NULL");
            }

            if (i < columns.size() - 1) ddl.append(",\n");
        }

        ddl.append("\n)");
        return ddl.toString();
    }

    private String buildGenericDdl(JdbcTemplate jdbc, String tableName, String dbType) {
        StringBuilder ddl = new StringBuilder("CREATE TABLE ").append(quoteIdentifier(tableName, dbType)).append(" (\n");

        String sql = "SELECT * FROM " + quoteIdentifier(tableName, dbType) + " WHERE 1=0";
        jdbc.query(sql, rs -> {
            ResultSetMetaData meta = rs.getMetaData();
            for (int i = 1; i <= meta.getColumnCount(); i++) {
                if (i > 1) ddl.append(",\n");
                ddl.append("  ").append(quoteIdentifier(meta.getColumnName(i), dbType))
                   .append(" ").append(meta.getColumnTypeName(i));

                int size = meta.getColumnDisplaySize(i);
                if (size > 0 && size < 1000000) { // 避免 TEXT/BLOB 类型显示过大尺寸
                    ddl.append("(").append(size).append(")");
                }

                if (meta.isNullable(i) == ResultSetMetaData.columnNoNulls) {
                    ddl.append(" NOT NULL");
                }
            }
        });

        ddl.append("\n)");
        return ddl.toString();
    }

    private String postProcessDdl(String ddl, String sourceDbType, String targetDbType, String targetVersion) {
        // 处理序列/自增转换
        if (ddl.contains("AUTO_INCREMENT") && "DM".equalsIgnoreCase(targetDbType)) {
            if (DbVersionHelper.isDM8OrNewer(targetVersion)) {
                ddl = ddl.replace("AUTO_INCREMENT", "GENERATED BY DEFAULT AS IDENTITY");
            } else {
                // DM7 需要序列+触发器，这里简化为移除 AUTO_INCREMENT
                ddl = ddl.replace("AUTO_INCREMENT", "");
            }
        }
        return ddl;
    }

    private String buildColumnMetadataSelect(String dbType, String schema, String tableName) {
        String qualifiedTable = qualifyTableName(tableName, schema, dbType);
        if (dbType.equalsIgnoreCase("SQLSERVER")) {
            return String.format("SELECT TOP 1 * FROM %s", qualifiedTable);
        }
        if (dbType.equalsIgnoreCase("MYSQL") || dbType.equalsIgnoreCase("MARIADB")
                || isPostgresFamily(dbType) || dbType.equalsIgnoreCase("SQLITE")
                || dbType.equalsIgnoreCase("CLICKHOUSE") || dbType.toUpperCase().startsWith("OCEANBASE")) {
            return String.format("SELECT * FROM %s LIMIT 1", qualifiedTable);
        }
        return String.format("SELECT * FROM %s FETCH FIRST 1 ROWS ONLY", qualifiedTable);
    }

    private String buildPaginatedSelect(String dbType, String schema, String tableName,
                                        List<String> columns, long offset, int limit) {
        String columnList = String.join(", ", columns.stream()
                .map(c -> quoteIdentifier(c, dbType)).toArray(String[]::new));
        String qualifiedTable = qualifyTableName(tableName, schema, dbType);

        if (dbType.equalsIgnoreCase("MYSQL") || dbType.equalsIgnoreCase("MARIADB")
                || dbType.equalsIgnoreCase("SQLITE") || dbType.equalsIgnoreCase("CLICKHOUSE")
                || dbType.toUpperCase().startsWith("OCEANBASE")) {
            return String.format("SELECT %s FROM %s LIMIT %d OFFSET %d",
                    columnList, qualifiedTable, limit, offset);
        } else if (isPostgresFamily(dbType)) {
            return String.format("SELECT %s FROM %s LIMIT %d OFFSET %d",
                    columnList, qualifiedTable, limit, offset);
        } else if (dbType.equalsIgnoreCase("SQLSERVER")) {
            return String.format("SELECT %s FROM %s ORDER BY (SELECT NULL) OFFSET %d ROWS FETCH NEXT %d ROWS ONLY",
                    columnList, qualifiedTable, offset, limit);
        } else {
            return String.format("SELECT %s FROM %s OFFSET %d ROWS FETCH NEXT %d ROWS ONLY",
                    columnList, qualifiedTable, offset, limit);
        }
    }

    private String buildInsertSql(String dbType, String schema, String tableName,
                                  List<String> columns, Map<String, Object> row,
                                  String conflictStrategy) {
        String columnList = String.join(", ", columns.stream()
                .map(c -> quoteIdentifier(c, dbType)).toArray(String[]::new));

        List<String> values = new ArrayList<>();
        for (String col : columns) {
            Object val = row.get(col);
            if (val == null) {
                values.add("NULL");
            } else if (val instanceof String) {
                values.add("'" + ((String) val).replace("'", "''") + "'");
            } else {
                values.add(val.toString());
            }
        }
        String valueList = String.join(", ", values);

        return String.format("INSERT INTO %s (%s) VALUES (%s)",
                qualifyTableName(tableName, schema, dbType), columnList, valueList);
    }

    private String qualifyCreateTableDdl(String ddl, String dbType, String schema, String tableName) {
        if (!isPostgresFamily(dbType)) {
            return ddl;
        }
        int createTableIndex = ddl.toUpperCase(Locale.ROOT).indexOf("CREATE TABLE");
        if (createTableIndex < 0) {
            return ddl;
        }
        int tableNameStart = createTableIndex + "CREATE TABLE".length();
        int columnListStart = ddl.indexOf('(', tableNameStart);
        if (columnListStart < 0) {
            return ddl;
        }
        return ddl.substring(0, tableNameStart) + " "
                + qualifyTableName(tableName, schema, dbType)
                + " " + ddl.substring(columnListStart);
    }

    private String qualifyTableName(String tableName, String schema, String dbType) {
        if (!isPostgresFamily(dbType)) {
            return quoteIdentifier(tableName, dbType);
        }
        return quoteIdentifier(effectiveSchema(schema, dbType), dbType)
                + "." + quoteIdentifier(tableName, dbType);
    }

    private String effectiveSchema(String schema, String dbType) {
        if (isPostgresFamily(dbType) && (schema == null || schema.isBlank())) {
            return "public";
        }
        return schema;
    }

    private boolean isPostgresFamily(String dbType) {
        return dbType.equalsIgnoreCase("POSTGRESQL")
                || dbType.equalsIgnoreCase("KINGBASE_ES")
                || dbType.equalsIgnoreCase("OPENGAUSS");
    }

    private String quoteIdentifier(String id, String dbType) {
        if (dbType.equalsIgnoreCase("MYSQL") || dbType.equalsIgnoreCase("MARIADB")) {
            return "`" + id.replace("`", "``") + "`";
        } else {
            return "\"" + id.replace("\"", "\"\"") + "\"";
        }
    }
}
