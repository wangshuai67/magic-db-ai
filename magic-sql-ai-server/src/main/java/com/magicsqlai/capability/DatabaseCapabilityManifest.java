package com.magicsqlai.capability;

import com.magicsqlai.enums.DbTypeEnum;

import java.util.EnumMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;

/**
 * Single backend source of truth for product capabilities of every supported DbTypeEnum.
 */
public final class DatabaseCapabilityManifest {

    private static final Map<DbTypeEnum, DatabaseCapabilityDto> CAPABILITIES = buildCapabilities();

    private DatabaseCapabilityManifest() {
    }

    public static List<DatabaseCapabilityDto> all() {
        return DbTypeEnum.getSupportedTypes().stream()
                .map(CAPABILITIES::get)
                .toList();
    }

    public static DatabaseCapabilityDto forType(DbTypeEnum dbType) {
        if (dbType == null) {
            return unknown(null);
        }
        return CAPABILITIES.get(dbType);
    }

    public static DatabaseCapabilityDto resolve(String dbType) {
        if (dbType == null || dbType.isBlank()) {
            return unknown(dbType);
        }
        try {
            return forType(DbTypeEnum.fromName(dbType.trim()));
        } catch (IllegalArgumentException ignored) {
            return unknown(dbType);
        }
    }

    public static DatabaseCapabilityDto unknown(String requestedType) {
        String displayName = requestedType == null || requestedType.isBlank()
                ? "Unknown"
                : requestedType.trim();
        String databaseType = requestedType == null || requestedType.isBlank()
                ? "UNKNOWN"
                : requestedType.trim().toUpperCase(Locale.ROOT);
        String reason = "Unknown database type '" + displayName + "'; capability disabled by default.";
        DatabaseCapabilitySupport unsupported = DatabaseCapabilitySupport.disabled(reason);
        return new DatabaseCapabilityDto(
                databaseType,
                displayName,
                false,
                DbTypeEnum.SchemaStrategy.FLAT,
                DatabaseCapabilityDialectFamily.GENERIC,
                DatabaseCapabilityIdentifierQuote.NONE,
                DatabaseCapabilityIdentifierCase.PRESERVE,
                new DatabaseCapabilityFeatures(
                        unsupported, unsupported, unsupported, unsupported, unsupported,
                        unsupported, unsupported, unsupported, unsupported, unsupported
                )
        );
    }

    private static Map<DbTypeEnum, DatabaseCapabilityDto> buildCapabilities() {
        EnumMap<DbTypeEnum, DatabaseCapabilityDto> result = new EnumMap<>(DbTypeEnum.class);

        register(result, DbTypeEnum.MYSQL, DatabaseCapabilityDialectFamily.MYSQL, DatabaseCapabilityIdentifierQuote.BACKTICK, DatabaseCapabilityIdentifierCase.PRESERVE, true, true, true, true, true, true, true, true, true, true);
        register(result, DbTypeEnum.MARIADB, DatabaseCapabilityDialectFamily.MYSQL, DatabaseCapabilityIdentifierQuote.BACKTICK, DatabaseCapabilityIdentifierCase.PRESERVE, true, true, true, true, true, true, true, true, true, true);
        register(result, DbTypeEnum.POSTGRESQL, DatabaseCapabilityDialectFamily.POSTGRESQL, DatabaseCapabilityIdentifierQuote.DOUBLE_QUOTE, DatabaseCapabilityIdentifierCase.LOWER, true, true, true, true, true, true, true, false, true, true);
        register(result, DbTypeEnum.GREENPLUM, DatabaseCapabilityDialectFamily.POSTGRESQL, DatabaseCapabilityIdentifierQuote.DOUBLE_QUOTE, DatabaseCapabilityIdentifierCase.LOWER, true, true, true, false, true, true, true, false, true, true);
        register(result, DbTypeEnum.OPENGAUSS, DatabaseCapabilityDialectFamily.POSTGRESQL, DatabaseCapabilityIdentifierQuote.DOUBLE_QUOTE, DatabaseCapabilityIdentifierCase.LOWER, true, true, true, true, true, true, true, false, true, true);
        register(result, DbTypeEnum.KINGBASE, DatabaseCapabilityDialectFamily.POSTGRESQL, DatabaseCapabilityIdentifierQuote.DOUBLE_QUOTE, DatabaseCapabilityIdentifierCase.LOWER, true, true, true, true, true, true, true, false, true, true);
        register(result, DbTypeEnum.KINGBASE_ES, DatabaseCapabilityDialectFamily.POSTGRESQL, DatabaseCapabilityIdentifierQuote.DOUBLE_QUOTE, DatabaseCapabilityIdentifierCase.LOWER, true, true, true, true, true, true, true, false, true, true);
        register(result, DbTypeEnum.GAUSSDB, DatabaseCapabilityDialectFamily.POSTGRESQL, DatabaseCapabilityIdentifierQuote.DOUBLE_QUOTE, DatabaseCapabilityIdentifierCase.LOWER, true, true, true, true, true, true, true, false, true, true);
        register(result, DbTypeEnum.SUNDB, DatabaseCapabilityDialectFamily.POSTGRESQL, DatabaseCapabilityIdentifierQuote.DOUBLE_QUOTE, DatabaseCapabilityIdentifierCase.LOWER, true, true, true, false, true, true, true, false, true, true);
        register(result, DbTypeEnum.COCKROACHDB, DatabaseCapabilityDialectFamily.POSTGRESQL, DatabaseCapabilityIdentifierQuote.DOUBLE_QUOTE, DatabaseCapabilityIdentifierCase.LOWER, true, true, true, false, true, true, true, false, true, true);
        register(result, DbTypeEnum.REDSHIFT, DatabaseCapabilityDialectFamily.POSTGRESQL, DatabaseCapabilityIdentifierQuote.DOUBLE_QUOTE, DatabaseCapabilityIdentifierCase.LOWER, false, true, true, false, true, true, true, false, true, true);

        register(result, DbTypeEnum.ORACLE, DatabaseCapabilityDialectFamily.ORACLE, DatabaseCapabilityIdentifierQuote.DOUBLE_QUOTE, DatabaseCapabilityIdentifierCase.UPPER, true, true, true, true, true, true, true, false, true, true);
        register(result, DbTypeEnum.DM, DatabaseCapabilityDialectFamily.ORACLE, DatabaseCapabilityIdentifierQuote.DOUBLE_QUOTE, DatabaseCapabilityIdentifierCase.UPPER, true, true, true, true, true, true, true, false, true, true);
        register(result, DbTypeEnum.GBASE8A, DatabaseCapabilityDialectFamily.MYSQL, DatabaseCapabilityIdentifierQuote.BACKTICK, DatabaseCapabilityIdentifierCase.PRESERVE, false, true, true, false, true, true, true, true, false, true);
        register(result, DbTypeEnum.GBASE8S, DatabaseCapabilityDialectFamily.ANSI, DatabaseCapabilityIdentifierQuote.DOUBLE_QUOTE, DatabaseCapabilityIdentifierCase.UPPER, true, true, true, true, true, true, true, false, true, true);
        register(result, DbTypeEnum.DB2, DatabaseCapabilityDialectFamily.ANSI, DatabaseCapabilityIdentifierQuote.DOUBLE_QUOTE, DatabaseCapabilityIdentifierCase.UPPER, true, true, true, true, true, true, true, false, true, true);
        register(result, DbTypeEnum.INFORMIX, DatabaseCapabilityDialectFamily.ANSI, DatabaseCapabilityIdentifierQuote.DOUBLE_QUOTE, DatabaseCapabilityIdentifierCase.UPPER, true, true, true, true, true, true, true, false, true, true);
        register(result, DbTypeEnum.SQLSERVER, DatabaseCapabilityDialectFamily.SQLSERVER, DatabaseCapabilityIdentifierQuote.BRACKET, DatabaseCapabilityIdentifierCase.PRESERVE, true, true, true, true, true, true, true, true, true, true);
        register(result, DbTypeEnum.SQLITE, DatabaseCapabilityDialectFamily.SQLITE, DatabaseCapabilityIdentifierQuote.DOUBLE_QUOTE, DatabaseCapabilityIdentifierCase.PRESERVE, true, true, true, false, true, true, false, false, true, false);
        register(result, DbTypeEnum.H2, DatabaseCapabilityDialectFamily.ANSI, DatabaseCapabilityIdentifierQuote.DOUBLE_QUOTE, DatabaseCapabilityIdentifierCase.UPPER, true, true, true, false, true, true, true, false, true, true);

        register(result, DbTypeEnum.HIVE, DatabaseCapabilityDialectFamily.ANSI, DatabaseCapabilityIdentifierQuote.BACKTICK, DatabaseCapabilityIdentifierCase.PRESERVE, false, true, true, false, true, true, false, false, false, true);
        register(result, DbTypeEnum.CLICKHOUSE, DatabaseCapabilityDialectFamily.ANSI, DatabaseCapabilityIdentifierQuote.BACKTICK, DatabaseCapabilityIdentifierCase.PRESERVE, false, true, true, false, true, true, true, false, false, true);
        register(result, DbTypeEnum.DORIS, DatabaseCapabilityDialectFamily.MYSQL, DatabaseCapabilityIdentifierQuote.BACKTICK, DatabaseCapabilityIdentifierCase.PRESERVE, true, true, true, false, true, true, true, true, true, true);
        register(result, DbTypeEnum.STARROCKS, DatabaseCapabilityDialectFamily.MYSQL, DatabaseCapabilityIdentifierQuote.BACKTICK, DatabaseCapabilityIdentifierCase.PRESERVE, true, true, true, false, true, true, true, true, true, true);
        register(result, DbTypeEnum.OCEANBASE, DatabaseCapabilityDialectFamily.MYSQL, DatabaseCapabilityIdentifierQuote.BACKTICK, DatabaseCapabilityIdentifierCase.PRESERVE, true, true, true, true, true, true, true, true, true, true);
        register(result, DbTypeEnum.OCEANBASE_ORACLE, DatabaseCapabilityDialectFamily.ORACLE, DatabaseCapabilityIdentifierQuote.DOUBLE_QUOTE, DatabaseCapabilityIdentifierCase.UPPER, true, true, true, true, true, true, true, false, true, true);
        register(result, DbTypeEnum.TIDB, DatabaseCapabilityDialectFamily.MYSQL, DatabaseCapabilityIdentifierQuote.BACKTICK, DatabaseCapabilityIdentifierCase.PRESERVE, true, true, true, false, true, true, true, true, true, true);
        register(result, DbTypeEnum.PRESTO, DatabaseCapabilityDialectFamily.ANSI, DatabaseCapabilityIdentifierQuote.DOUBLE_QUOTE, DatabaseCapabilityIdentifierCase.LOWER, false, false, true, false, false, true, true, false, false, true);
        register(result, DbTypeEnum.APACHE_KYLIN, DatabaseCapabilityDialectFamily.ANSI, DatabaseCapabilityIdentifierQuote.DOUBLE_QUOTE, DatabaseCapabilityIdentifierCase.PRESERVE, false, false, true, false, false, true, false, false, false, true);
        register(result, DbTypeEnum.XUGUDB, DatabaseCapabilityDialectFamily.ANSI, DatabaseCapabilityIdentifierQuote.DOUBLE_QUOTE, DatabaseCapabilityIdentifierCase.UPPER, true, true, true, true, true, true, true, false, true, true);
        register(result, DbTypeEnum.BIGQUERY, DatabaseCapabilityDialectFamily.ANSI, DatabaseCapabilityIdentifierQuote.BACKTICK, DatabaseCapabilityIdentifierCase.PRESERVE, false, true, true, false, true, true, true, true, false, true);
        register(result, DbTypeEnum.ELASTICSEARCH, DatabaseCapabilityDialectFamily.GENERIC, DatabaseCapabilityIdentifierQuote.DOUBLE_QUOTE, DatabaseCapabilityIdentifierCase.PRESERVE, false, false, false, false, false, true, false, false, false, false);
        register(result, DbTypeEnum.TDENGINE, DatabaseCapabilityDialectFamily.ANSI, DatabaseCapabilityIdentifierQuote.BACKTICK, DatabaseCapabilityIdentifierCase.PRESERVE, false, true, false, false, true, true, false, true, false, true);
        register(result, DbTypeEnum.MONGODB, DatabaseCapabilityDialectFamily.NOSQL, DatabaseCapabilityIdentifierQuote.NONE, DatabaseCapabilityIdentifierCase.PRESERVE, false, false, false, false, false, false, false, false, false, false);
        register(result, DbTypeEnum.MONGODB_NATIVE, DatabaseCapabilityDialectFamily.NOSQL, DatabaseCapabilityIdentifierQuote.NONE, DatabaseCapabilityIdentifierCase.PRESERVE, false, false, false, false, false, false, false, false, false, false);
        register(result, DbTypeEnum.REDIS, DatabaseCapabilityDialectFamily.NOSQL, DatabaseCapabilityIdentifierQuote.NONE, DatabaseCapabilityIdentifierCase.PRESERVE, false, false, false, false, false, false, false, false, false, false);
        register(result, DbTypeEnum.KAFKA, DatabaseCapabilityDialectFamily.NOSQL, DatabaseCapabilityIdentifierQuote.NONE, DatabaseCapabilityIdentifierCase.PRESERVE, false, false, false, false, false, false, false, false, false, false);
        register(result, DbTypeEnum.DUCKDB, DatabaseCapabilityDialectFamily.SQLITE, DatabaseCapabilityIdentifierQuote.DOUBLE_QUOTE, DatabaseCapabilityIdentifierCase.PRESERVE, true, true, true, false, true, true, false, false, true, true);

        register(result, DbTypeEnum.IOTDB, DatabaseCapabilityDialectFamily.ANSI, DatabaseCapabilityIdentifierQuote.BACKTICK, DatabaseCapabilityIdentifierCase.PRESERVE, false, false, true, false, false, true, false, false, false, true);
        register(result, DbTypeEnum.CLOUDBERRY, DatabaseCapabilityDialectFamily.POSTGRESQL, DatabaseCapabilityIdentifierQuote.DOUBLE_QUOTE, DatabaseCapabilityIdentifierCase.LOWER, true, true, true, false, true, true, true, false, true, true);
        register(result, DbTypeEnum.SELECTDB, DatabaseCapabilityDialectFamily.MYSQL, DatabaseCapabilityIdentifierQuote.BACKTICK, DatabaseCapabilityIdentifierCase.PRESERVE, false, false, true, false, false, true, false, false, false, true);
        register(result, DbTypeEnum.KWDB, DatabaseCapabilityDialectFamily.POSTGRESQL, DatabaseCapabilityIdentifierQuote.DOUBLE_QUOTE, DatabaseCapabilityIdentifierCase.LOWER, false, false, true, false, false, true, false, false, false, true);
        register(result, DbTypeEnum.GOLDENDB, DatabaseCapabilityDialectFamily.MYSQL, DatabaseCapabilityIdentifierQuote.BACKTICK, DatabaseCapabilityIdentifierCase.PRESERVE, true, true, true, true, true, true, true, true, true, true);
        register(result, DbTypeEnum.TDSQL, DatabaseCapabilityDialectFamily.MYSQL, DatabaseCapabilityIdentifierQuote.BACKTICK, DatabaseCapabilityIdentifierCase.PRESERVE, true, true, true, true, true, true, true, true, true, true);
        register(result, DbTypeEnum.POLARDB, DatabaseCapabilityDialectFamily.MYSQL, DatabaseCapabilityIdentifierQuote.BACKTICK, DatabaseCapabilityIdentifierCase.PRESERVE, true, true, true, true, true, true, true, true, true, true);
        register(result, DbTypeEnum.GREATSQL, DatabaseCapabilityDialectFamily.MYSQL, DatabaseCapabilityIdentifierQuote.BACKTICK, DatabaseCapabilityIdentifierCase.PRESERVE, true, true, true, true, true, true, true, true, true, true);
        register(result, DbTypeEnum.QUESTDB, DatabaseCapabilityDialectFamily.POSTGRESQL, DatabaseCapabilityIdentifierQuote.DOUBLE_QUOTE, DatabaseCapabilityIdentifierCase.LOWER, false, false, true, false, false, true, false, false, false, true);
        register(result, DbTypeEnum.MANTICORE, DatabaseCapabilityDialectFamily.MYSQL, DatabaseCapabilityIdentifierQuote.BACKTICK, DatabaseCapabilityIdentifierCase.PRESERVE, false, false, true, false, false, true, false, false, false, true);
        register(result, DbTypeEnum.TRINO, DatabaseCapabilityDialectFamily.ANSI, DatabaseCapabilityIdentifierQuote.DOUBLE_QUOTE, DatabaseCapabilityIdentifierCase.LOWER, false, false, true, false, false, true, false, false, false, true);
        register(result, DbTypeEnum.SPARK, DatabaseCapabilityDialectFamily.ANSI, DatabaseCapabilityIdentifierQuote.BACKTICK, DatabaseCapabilityIdentifierCase.PRESERVE, false, true, true, false, false, true, false, false, false, true);

        register(result, DbTypeEnum.YUGABYTEDB, DatabaseCapabilityDialectFamily.POSTGRESQL, DatabaseCapabilityIdentifierQuote.DOUBLE_QUOTE, DatabaseCapabilityIdentifierCase.LOWER, true, true, true, false, true, true, true, false, true, true);
        register(result, DbTypeEnum.ALLOYDB, DatabaseCapabilityDialectFamily.POSTGRESQL, DatabaseCapabilityIdentifierQuote.DOUBLE_QUOTE, DatabaseCapabilityIdentifierCase.LOWER, true, true, true, false, true, true, true, false, true, true);
        register(result, DbTypeEnum.SINGLESTORE, DatabaseCapabilityDialectFamily.MYSQL, DatabaseCapabilityIdentifierQuote.BACKTICK, DatabaseCapabilityIdentifierCase.PRESERVE, true, true, true, false, true, true, true, true, true, true);
        // Snowflake / Firebird / Sybase ASE / SAP HANA are new engine families with no live
        // handshake yet, so they follow the conservative P1 profile: read + explain + export
        // only. Promote a flag here once a real instance verifies that surface.
        register(result, DbTypeEnum.SNOWFLAKE, DatabaseCapabilityDialectFamily.ANSI, DatabaseCapabilityIdentifierQuote.DOUBLE_QUOTE, DatabaseCapabilityIdentifierCase.UPPER, false, false, true, false, false, true, false, false, false, true);
        register(result, DbTypeEnum.FIREBIRD, DatabaseCapabilityDialectFamily.ANSI, DatabaseCapabilityIdentifierQuote.DOUBLE_QUOTE, DatabaseCapabilityIdentifierCase.UPPER, false, false, true, false, false, true, false, false, false, true);
        register(result, DbTypeEnum.SYBASE, DatabaseCapabilityDialectFamily.SQLSERVER, DatabaseCapabilityIdentifierQuote.BRACKET, DatabaseCapabilityIdentifierCase.PRESERVE, false, false, true, false, false, true, false, false, false, true);
        register(result, DbTypeEnum.SAP_HANA, DatabaseCapabilityDialectFamily.ANSI, DatabaseCapabilityIdentifierQuote.DOUBLE_QUOTE, DatabaseCapabilityIdentifierCase.UPPER, false, false, true, false, false, true, false, false, false, true);

        // Same conservative profile for the second batch: contract-level support only.
        // HighGo and Vastbase are PostgreSQL forks and follow PG identifier folding.
        register(result, DbTypeEnum.VERTICA, DatabaseCapabilityDialectFamily.ANSI, DatabaseCapabilityIdentifierQuote.DOUBLE_QUOTE, DatabaseCapabilityIdentifierCase.LOWER, false, false, true, false, false, true, false, false, false, true);
        register(result, DbTypeEnum.TERADATA, DatabaseCapabilityDialectFamily.ANSI, DatabaseCapabilityIdentifierQuote.DOUBLE_QUOTE, DatabaseCapabilityIdentifierCase.UPPER, false, false, true, false, false, true, false, false, false, true);
        register(result, DbTypeEnum.EXASOL, DatabaseCapabilityDialectFamily.ANSI, DatabaseCapabilityIdentifierQuote.DOUBLE_QUOTE, DatabaseCapabilityIdentifierCase.UPPER, false, false, true, false, false, true, false, false, false, true);
        register(result, DbTypeEnum.HIGHGO, DatabaseCapabilityDialectFamily.POSTGRESQL, DatabaseCapabilityIdentifierQuote.DOUBLE_QUOTE, DatabaseCapabilityIdentifierCase.LOWER, false, false, true, false, false, true, false, false, false, true);
        register(result, DbTypeEnum.VASTBASE, DatabaseCapabilityDialectFamily.POSTGRESQL, DatabaseCapabilityIdentifierQuote.DOUBLE_QUOTE, DatabaseCapabilityIdentifierCase.LOWER, false, false, true, false, false, true, false, false, false, true);

        // Graph JDBC engines remain contract-level until live metadata and mutation tests exist.
        register(result, DbTypeEnum.NEO4J, DatabaseCapabilityDialectFamily.GENERIC, DatabaseCapabilityIdentifierQuote.BACKTICK, DatabaseCapabilityIdentifierCase.PRESERVE, false, false, true, false, false, true, false, false, false, true);
        register(result, DbTypeEnum.ORIENTDB, DatabaseCapabilityDialectFamily.GENERIC, DatabaseCapabilityIdentifierQuote.BACKTICK, DatabaseCapabilityIdentifierCase.PRESERVE, false, false, true, false, false, true, false, false, false, true);

        // Newly curated JDBC families stay export-only until live capability handshakes verify more.
        register(result, DbTypeEnum.CASSANDRA, DatabaseCapabilityDialectFamily.ANSI, DatabaseCapabilityIdentifierQuote.DOUBLE_QUOTE, DatabaseCapabilityIdentifierCase.PRESERVE, false, false, false, false, false, true, false, false, false, false);
        register(result, DbTypeEnum.DATABEND, DatabaseCapabilityDialectFamily.ANSI, DatabaseCapabilityIdentifierQuote.DOUBLE_QUOTE, DatabaseCapabilityIdentifierCase.PRESERVE, false, false, false, false, false, true, false, false, false, false);
        register(result, DbTypeEnum.DATABRICKS, DatabaseCapabilityDialectFamily.ANSI, DatabaseCapabilityIdentifierQuote.BACKTICK, DatabaseCapabilityIdentifierCase.PRESERVE, false, false, false, false, false, true, false, false, false, false);
        register(result, DbTypeEnum.YASHANDB, DatabaseCapabilityDialectFamily.ORACLE, DatabaseCapabilityIdentifierQuote.DOUBLE_QUOTE, DatabaseCapabilityIdentifierCase.UPPER, false, false, false, false, false, true, false, false, false, false);
        register(result, DbTypeEnum.IRIS, DatabaseCapabilityDialectFamily.GENERIC, DatabaseCapabilityIdentifierQuote.DOUBLE_QUOTE, DatabaseCapabilityIdentifierCase.PRESERVE, false, false, false, false, false, true, false, false, false, false);
        register(result, DbTypeEnum.ACCESS, DatabaseCapabilityDialectFamily.SQLITE, DatabaseCapabilityIdentifierQuote.DOUBLE_QUOTE, DatabaseCapabilityIdentifierCase.PRESERVE, false, false, false, false, false, true, false, false, false, false);
        register(result, DbTypeEnum.ATHENA, DatabaseCapabilityDialectFamily.ANSI, DatabaseCapabilityIdentifierQuote.DOUBLE_QUOTE, DatabaseCapabilityIdentifierCase.LOWER, false, false, false, false, false, true, false, false, false, false);
        register(result, DbTypeEnum.ZOOKEEPER, DatabaseCapabilityDialectFamily.NOSQL, DatabaseCapabilityIdentifierQuote.NONE, DatabaseCapabilityIdentifierCase.PRESERVE, false, false, false, false, false, false, false, false, false, false);
        register(result, DbTypeEnum.RABBITMQ, DatabaseCapabilityDialectFamily.NOSQL, DatabaseCapabilityIdentifierQuote.NONE, DatabaseCapabilityIdentifierCase.PRESERVE, false, false, false, false, false, false, false, false, false, false);
        register(result, DbTypeEnum.ROCKETMQ, DatabaseCapabilityDialectFamily.NOSQL, DatabaseCapabilityIdentifierQuote.NONE, DatabaseCapabilityIdentifierCase.PRESERVE, false, false, false, false, false, false, false, false, false, false);
        register(result, DbTypeEnum.PULSAR, DatabaseCapabilityDialectFamily.NOSQL, DatabaseCapabilityIdentifierQuote.NONE, DatabaseCapabilityIdentifierCase.PRESERVE, false, false, false, false, false, false, false, false, false, false);
        register(result, DbTypeEnum.QDRANT, DatabaseCapabilityDialectFamily.NOSQL, DatabaseCapabilityIdentifierQuote.NONE, DatabaseCapabilityIdentifierCase.PRESERVE, false, false, false, false, false, false, false, false, false, false);
        register(result, DbTypeEnum.MILVUS, DatabaseCapabilityDialectFamily.NOSQL, DatabaseCapabilityIdentifierQuote.NONE, DatabaseCapabilityIdentifierCase.PRESERVE, false, false, false, false, false, false, false, false, false, false);
        register(result, DbTypeEnum.WEAVIATE, DatabaseCapabilityDialectFamily.NOSQL, DatabaseCapabilityIdentifierQuote.NONE, DatabaseCapabilityIdentifierCase.PRESERVE, false, false, false, false, false, false, false, false, false, false);
        register(result, DbTypeEnum.CHROMA, DatabaseCapabilityDialectFamily.NOSQL, DatabaseCapabilityIdentifierQuote.NONE, DatabaseCapabilityIdentifierCase.PRESERVE, false, false, false, false, false, false, false, false, false, false);

        // Protocol-compatible aliases reusing existing drivers; none have a live handshake yet,
        // so each follows the most conservative profile of its driver family.
        register(result, DbTypeEnum.TIMESCALEDB, DatabaseCapabilityDialectFamily.POSTGRESQL, DatabaseCapabilityIdentifierQuote.DOUBLE_QUOTE, DatabaseCapabilityIdentifierCase.LOWER, false, false, true, false, false, true, false, false, false, true);
        register(result, DbTypeEnum.EDB, DatabaseCapabilityDialectFamily.POSTGRESQL, DatabaseCapabilityIdentifierQuote.DOUBLE_QUOTE, DatabaseCapabilityIdentifierCase.LOWER, false, false, true, false, false, true, false, false, false, true);
        register(result, DbTypeEnum.NEON, DatabaseCapabilityDialectFamily.POSTGRESQL, DatabaseCapabilityIdentifierQuote.DOUBLE_QUOTE, DatabaseCapabilityIdentifierCase.LOWER, false, false, true, false, false, true, false, false, false, true);
        register(result, DbTypeEnum.SUPABASE, DatabaseCapabilityDialectFamily.POSTGRESQL, DatabaseCapabilityIdentifierQuote.DOUBLE_QUOTE, DatabaseCapabilityIdentifierCase.LOWER, false, false, true, false, false, true, false, false, false, true);
        register(result, DbTypeEnum.RISINGWAVE, DatabaseCapabilityDialectFamily.POSTGRESQL, DatabaseCapabilityIdentifierQuote.DOUBLE_QUOTE, DatabaseCapabilityIdentifierCase.LOWER, false, false, true, false, false, true, false, false, false, true);
        register(result, DbTypeEnum.MATERIALIZE, DatabaseCapabilityDialectFamily.POSTGRESQL, DatabaseCapabilityIdentifierQuote.DOUBLE_QUOTE, DatabaseCapabilityIdentifierCase.LOWER, false, false, true, false, false, true, false, false, false, true);
        register(result, DbTypeEnum.CRATEDB, DatabaseCapabilityDialectFamily.POSTGRESQL, DatabaseCapabilityIdentifierQuote.DOUBLE_QUOTE, DatabaseCapabilityIdentifierCase.LOWER, false, false, true, false, false, true, false, false, false, true);
        register(result, DbTypeEnum.AURORA_POSTGRESQL, DatabaseCapabilityDialectFamily.POSTGRESQL, DatabaseCapabilityIdentifierQuote.DOUBLE_QUOTE, DatabaseCapabilityIdentifierCase.LOWER, false, false, true, false, false, true, false, false, false, true);
        // Percona Server for MySQL 与 MySQL 协议/功能完全兼容，且已有常驻实测实例
        // （测试服务器 13311，严格清单 writeFixture），52/53/54 真实闭环 spec 按全量档验证。
        register(result, DbTypeEnum.PERCONA, DatabaseCapabilityDialectFamily.MYSQL, DatabaseCapabilityIdentifierQuote.BACKTICK, DatabaseCapabilityIdentifierCase.PRESERVE, true, true, true, true, true, true, true, true, true, true);
        register(result, DbTypeEnum.MATRIXONE, DatabaseCapabilityDialectFamily.MYSQL, DatabaseCapabilityIdentifierQuote.BACKTICK, DatabaseCapabilityIdentifierCase.PRESERVE, false, false, true, false, false, true, false, false, false, true);
        register(result, DbTypeEnum.GREPTIMEDB, DatabaseCapabilityDialectFamily.MYSQL, DatabaseCapabilityIdentifierQuote.BACKTICK, DatabaseCapabilityIdentifierCase.PRESERVE, false, false, true, false, false, true, false, false, false, true);
        register(result, DbTypeEnum.AURORA_MYSQL, DatabaseCapabilityDialectFamily.MYSQL, DatabaseCapabilityIdentifierQuote.BACKTICK, DatabaseCapabilityIdentifierCase.PRESERVE, false, false, true, false, false, true, false, false, false, true);
        register(result, DbTypeEnum.AZURE_SQL, DatabaseCapabilityDialectFamily.SQLSERVER, DatabaseCapabilityIdentifierQuote.BRACKET, DatabaseCapabilityIdentifierCase.PRESERVE, false, false, true, false, false, true, false, false, false, true);
        register(result, DbTypeEnum.AZURE_SYNAPSE, DatabaseCapabilityDialectFamily.SQLSERVER, DatabaseCapabilityIdentifierQuote.BRACKET, DatabaseCapabilityIdentifierCase.PRESERVE, false, false, true, false, false, true, false, false, false, true);
        register(result, DbTypeEnum.BABELFISH, DatabaseCapabilityDialectFamily.SQLSERVER, DatabaseCapabilityIdentifierQuote.BRACKET, DatabaseCapabilityIdentifierCase.PRESERVE, false, false, true, false, false, true, false, false, false, true);
        register(result, DbTypeEnum.ORACLE_AUTONOMOUS, DatabaseCapabilityDialectFamily.ORACLE, DatabaseCapabilityIdentifierQuote.DOUBLE_QUOTE, DatabaseCapabilityIdentifierCase.UPPER, false, false, false, false, false, true, false, false, false, false);
        register(result, DbTypeEnum.SCYLLADB, DatabaseCapabilityDialectFamily.ANSI, DatabaseCapabilityIdentifierQuote.DOUBLE_QUOTE, DatabaseCapabilityIdentifierCase.PRESERVE, true, true, false, false, false, true, false, false, false, false);
        register(result, DbTypeEnum.KYUUBI, DatabaseCapabilityDialectFamily.ANSI, DatabaseCapabilityIdentifierQuote.BACKTICK, DatabaseCapabilityIdentifierCase.PRESERVE, false, false, true, false, false, true, false, false, false, true);
        register(result, DbTypeEnum.STARBURST, DatabaseCapabilityDialectFamily.ANSI, DatabaseCapabilityIdentifierQuote.DOUBLE_QUOTE, DatabaseCapabilityIdentifierCase.LOWER, false, false, true, false, false, true, false, false, false, true);
        register(result, DbTypeEnum.BYCONITY, DatabaseCapabilityDialectFamily.ANSI, DatabaseCapabilityIdentifierQuote.BACKTICK, DatabaseCapabilityIdentifierCase.PRESERVE, false, true, true, false, true, true, true, false, false, true);

        if (result.size() != DbTypeEnum.values().length) {
            throw new IllegalStateException("Database capability manifest must cover every DbTypeEnum");
        }
        return Map.copyOf(result);
    }

    private static void register(
            EnumMap<DbTypeEnum, DatabaseCapabilityDto> target,
            DbTypeEnum dbType,
            DatabaseCapabilityDialectFamily dialectFamily,
            DatabaseCapabilityIdentifierQuote identifierQuote,
            DatabaseCapabilityIdentifierCase identifierCase,
            boolean tableDataEdit,
            boolean ddl,
            boolean explain,
            boolean routineExecution,
            boolean importData,
            boolean exportData,
            boolean systemSchemas,
            boolean crossDatabase,
            boolean transactions,
            boolean cancelQuery
    ) {
        DatabaseCapabilityDto previous = target.put(dbType, new DatabaseCapabilityDto(
                dbType.name(),
                dbType.getDisplayName(),
                true,
                dbType.getSchemaStrategy(),
                dialectFamily,
                identifierQuote,
                identifierCase,
                features(
                        dbType,
                        tableDataEdit,
                        ddl,
                        explain,
                        routineExecution,
                        importData,
                        exportData,
                        systemSchemas,
                        crossDatabase,
                        transactions,
                        cancelQuery
                )
        ));
        if (previous != null) {
            throw new IllegalStateException("Duplicate database capability entry: " + dbType);
        }
    }

    private static DatabaseCapabilityFeatures features(
            DbTypeEnum dbType,
            boolean tableDataEdit,
            boolean ddl,
            boolean explain,
            boolean routineExecution,
            boolean importData,
            boolean exportData,
            boolean systemSchemas,
            boolean crossDatabase,
            boolean transactions,
            boolean cancelQuery
    ) {
        return new DatabaseCapabilityFeatures(
                support(dbType, "table data editing", tableDataEdit),
                support(dbType, "DDL", ddl),
                support(dbType, "EXPLAIN", explain),
                support(dbType, "routine execution", routineExecution),
                support(dbType, "data import", importData),
                support(dbType, "data export", exportData),
                support(dbType, "system schemas", systemSchemas),
                support(dbType, "cross-database operations", crossDatabase),
                support(dbType, "transactions", transactions),
                support(dbType, "query cancellation", cancelQuery)
        );
    }

    private static DatabaseCapabilitySupport support(DbTypeEnum dbType, String feature, boolean supported) {
        if (supported) {
            return DatabaseCapabilitySupport.enabled();
        }
        return DatabaseCapabilitySupport.disabled(
                dbType.getDisplayName() + " does not expose " + feature + " in the current MagicDB capability manifest."
        );
    }
}
