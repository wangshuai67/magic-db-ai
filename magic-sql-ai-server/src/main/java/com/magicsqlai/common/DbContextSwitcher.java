package com.magicsqlai.common;

import com.magicsqlai.enums.DbTypeEnum;
import com.magicsqlai.utils.SqlIdentifierUtils;
import lombok.extern.slf4j.Slf4j;
import org.springframework.jdbc.core.JdbcTemplate;

/**
 * 统一的数据库/Schema 上下文切换工具。
 * 所有 Service 应通过此类生成或执行上下文切换 SQL，不要各自实现 switchDb()。
 */
@Slf4j
public final class DbContextSwitcher {

    private DbContextSwitcher() {}

    public static void switchContext(JdbcTemplate jdbc, String dbType,
                                     String databaseName, String schemaName) {
        String sql = buildContextSwitchSql(dbType, databaseName, schemaName);
        if (sql != null) {
            try {
                jdbc.execute(sql);
            } catch (Exception e) {
                log.warn("Failed to switch context: {}", e.getMessage());
            }
        }
    }

    /**
     * 根据具体数据库方言生成上下文切换 SQL。
     * SchemaStrategy 只描述元数据层级，不能直接代表数据库支持哪一种 SET/USE 语法。
     */
    public static String buildContextSwitchSql(String dbType, String databaseName, String schemaName) {
        DbTypeEnum dbEnum;
        try {
            dbEnum = DbTypeEnum.fromName(dbType);
        } catch (IllegalArgumentException e) {
            return null;
        }

        // These contexts are fixed by the JDBC endpoint/URL. A standalone USE issued
        // through JdbcTemplate may run on a different pooled connection than the query:
        // - IoTDB tree-model databases are path filters, not switchable SQL catalogs;
        // - QuestDB and Manticore do not expose compatible session switching;
        // - Trino persists catalog/schema in /catalog/schema on every physical connection.
        if (dbEnum == DbTypeEnum.IOTDB || dbEnum == DbTypeEnum.QUESTDB
                || dbEnum == DbTypeEnum.MANTICORE || dbEnum == DbTypeEnum.TRINO
                || dbEnum == DbTypeEnum.STARBURST) {
            return null;
        }
        // Spark SQL/HiveServer2 uses USE database; its identifiers follow Hive backticks.
        if (dbEnum == DbTypeEnum.SPARK) {
            return hasText(databaseName)
                    ? "USE " + SqlIdentifierUtils.quoteId(databaseName.trim(), dbType)
                    : null;
        }

        return switch (dbEnum.getSchemaStrategy()) {
            case CATALOG_ONLY -> hasText(databaseName)
                    ? "USE " + SqlIdentifierUtils.quoteId(databaseName, dbType)
                    : null;
            case CATALOG_THEN_SCHEMA -> buildCatalogThenSchemaSql(
                    dbEnum, dbType, databaseName, schemaName);
            case SCHEMA_ONLY -> buildSchemaOnlySql(dbEnum, dbType, databaseName, schemaName);
            case FLAT -> null;
        };
    }

    private static String buildCatalogThenSchemaSql(DbTypeEnum dbEnum, String dbType,
                                                     String databaseName, String schemaName) {
        if (dbEnum == DbTypeEnum.SQLSERVER || dbEnum == DbTypeEnum.AZURE_SQL
                || dbEnum == DbTypeEnum.AZURE_SYNAPSE || dbEnum == DbTypeEnum.BABELFISH) {
            return hasText(databaseName)
                    ? "USE " + SqlIdentifierUtils.quoteId(databaseName, dbType)
                    : null;
        }

        // H2/DB2 的顶层 catalog 不能用 USE 切换，调用方传下来的名字实际是当 schema 用的，
        // 所以这两个方言保留 databaseName 回落。
        String fallbackSchema = hasText(schemaName) ? schemaName : databaseName;

        return switch (dbEnum) {
            case H2 -> hasText(fallbackSchema)
                    ? "SET SCHEMA " + SqlIdentifierUtils.quoteId(fallbackSchema, dbType)
                    : null;
            case DB2 -> hasText(fallbackSchema)
                    ? "SET CURRENT SCHEMA " + SqlIdentifierUtils.quoteId(fallbackSchema, dbType)
                    : null;
            // BigQuery 的 project/dataset 是限定名层级，不支持 PostgreSQL search_path。
            case BIGQUERY -> null;
            // PostgreSQL 系：databaseName 是真正的 catalog（已经由连接 URL 选定），永远不是 schema。
            // 这里曾经也回落到 databaseName，于是 schema 缺省时会发出 SET search_path TO "postgres"
            // —— 不存在这个 schema，public 被踢出搜索路径，之后所有不带限定名的 SQL 全部报
            // relation ... does not exist（批量数据生成、备份恢复都踩过）。而且故障完全静默：
            // PG 在 SET 时不校验 schema 是否存在，switchContext 又只 log.warn。
            // schema 缺省时就不要动搜索路径，让会话保持默认的 "$user", public。
            default -> hasText(schemaName)
                    ? "SET search_path TO " + SqlIdentifierUtils.quoteId(schemaName, dbType)
                    : null;
        };
    }

    private static String buildSchemaOnlySql(DbTypeEnum dbEnum, String dbType,
                                              String databaseName, String schemaName) {
        String targetSchema = hasText(schemaName) ? schemaName : databaseName;
        if (!hasText(targetSchema)) {
            return null;
        }

        return switch (dbEnum) {
            case DM -> "SET SCHEMA " + SqlIdentifierUtils.quoteId(targetSchema, dbType);
            // Informix/GBase8s 通过 owner.table 限定对象，不支持 Oracle 的会话切换语法。
            case INFORMIX, GBASE8S -> null;
            default -> "ALTER SESSION SET CURRENT_SCHEMA = "
                    + SqlIdentifierUtils.quoteId(targetSchema, dbType);
        };
    }

    private static boolean hasText(String value) {
        return value != null && !value.isBlank();
    }

    public static void switchSchema(JdbcTemplate jdbc, String dbType, String schemaName) {
        switchContext(jdbc, dbType, null, schemaName);
    }
}
