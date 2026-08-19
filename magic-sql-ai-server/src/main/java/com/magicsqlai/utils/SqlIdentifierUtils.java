package com.magicsqlai.utils;

import com.magicsqlai.enums.DbTypeEnum;

import java.util.Set;

/**
 * SQL 标识符（表名、列名等）方言引号工具。
 * 统一处理 MySQL 反引号、PostgreSQL/Oracle 双引号、SQL Server 方括号等差异。
 */
public final class SqlIdentifierUtils {

    private SqlIdentifierUtils() {
        // utility class
    }

    /** 使用双引号的数据库类型；UNKNOWN（未识别方言）按 SQL 标准走双引号 */
    private static final Set<String> DOUBLE_QUOTE = Set.of(
            "POSTGRESQL", "GREENPLUM", "OPENGAUSS", "GAUSSDB", "KINGBASE", "KINGBASE_ES", "SUNDB",
            "COCKROACHDB", "REDSHIFT", "CLOUDBERRY", "KWDB", "QUESTDB", "DUCKDB",
            "YUGABYTEDB", "ALLOYDB", "HIGHGO", "VASTBASE", "VERTICA",
            "TIMESCALEDB", "EDB", "NEON", "SUPABASE", "RISINGWAVE", "MATERIALIZE", "CRATEDB",
            "AURORA_POSTGRESQL", "STARBURST",
            "ORACLE", "DM", "GBASE8S", "INFORMIX", "OCEANBASE_ORACLE", "ORACLE_AUTONOMOUS", "XUGUDB", "DB2", "H2",
            "SNOWFLAKE", "SAP_HANA", "FIREBIRD", "TERADATA", "EXASOL",
            "TRINO", "PRESTO", "ELASTICSEARCH", "APACHE_KYLIN", "UNKNOWN"
    );

    /** Oracle/DB2/DM 等数据库默认将未引号标识符存储为 UPPERCASE */
    private static final Set<String> UPPER_CASE_DB = Set.of(
            "ORACLE", "DM", "DB2", "H2", "OCEANBASE_ORACLE", "ORACLE_AUTONOMOUS", "XUGUDB",
            "SNOWFLAKE", "SAP_HANA", "FIREBIRD", "TERADATA", "EXASOL"
    );

    /**
     * 根据数据库类型为标识符添加正确的引号。
     *
     * @param name   标识符名称
     * @param dbType 数据库类型（如 MYSQL、POSTGRESQL、SQLSERVER）
     * @return 带引号的标识符
     */
    public static String quoteId(String name, String dbType) {
        return quoteId(name, dbType, true);
    }

    /**
     * @param upperCaseIds 对 ORACLE/DM/DB2/H2 等默认按未引号大写存储的库是否转大写。
     *                     调用方传入的标识符本身已是正确大小写（如来自元数据的
     *                     区分大小写 quoted 名称）时应传 false，避免破坏其大小写。
     */
    public static String quoteId(String name, String dbType, boolean upperCaseIds) {
        if (name == null || dbType == null) {
            return name;
        }
        String upper = normalizeDbType(dbType);
        if ("IOTDB".equals(upper) && name.indexOf('.') >= 0) {
            // IoTDB tree-model paths are node sequences. Quoting root.sg.device
            // as one identifier changes its meaning.
            return name;
        }
        // Sybase ASE speaks T-SQL through jTDS, so it uses the same bracket quoting.
        if ("SQLSERVER".equals(upper) || "SYBASE".equals(upper)
                || "AZURE_SQL".equals(upper) || "AZURE_SYNAPSE".equals(upper) || "BABELFISH".equals(upper)) {
            return "[" + name.replace("]", "]]") + "]";
        }
        if (DOUBLE_QUOTE.contains(upper)) {
            String n = upperCaseIds && UPPER_CASE_DB.contains(upper) ? name.toUpperCase() : name;
            return "\"" + n.replace("\"", "\"\"") + "\"";
        }
        return "`" + name.replace("`", "``") + "`";
    }

    private static String normalizeDbType(String dbType) {
        try {
            return DbTypeEnum.fromName(dbType).name();
        } catch (IllegalArgumentException e) {
            return dbType.toUpperCase();
        }
    }
}
