package com.magicsqlai.common;

import com.magicsqlai.utils.SqlIdentifierUtils;
import com.magicsqlai.vo.TableVO;

public final class SqlDialectHelper {

    private SqlDialectHelper() {}

    public static boolean isMySQLFamily(String dbType) {
        return switch (dbType.toUpperCase()) {
            case "MYSQL", "MARIADB", "OCEANBASE", "TIDB", "DORIS", "STARROCKS",
                    "SELECTDB", "GOLDENDB", "TDSQL", "POLARDB", "GREATSQL", "MANTICORE",
                    "SINGLESTORE", "PERCONA", "MATRIXONE", "GREPTIMEDB", "AURORA_MYSQL" -> true;
            default -> false;
        };
    }

    public static boolean isPGFamily(String dbType) {
        return switch (dbType.toUpperCase()) {
            case "POSTGRESQL", "GREENPLUM", "OPENGAUSS", "GAUSSDB", "KINGBASE", "KINGBASE_ES", "SUNDB",
                    "COCKROACHDB", "REDSHIFT", "CLOUDBERRY", "KWDB", "YUGABYTEDB", "ALLOYDB",
                    "HIGHGO", "VASTBASE", "TIMESCALEDB", "EDB", "NEON", "SUPABASE",
                    "RISINGWAVE", "MATERIALIZE", "CRATEDB", "AURORA_POSTGRESQL" -> true;
            // QuestDB uses PostgreSQL wire transport, but its SQL/session semantics are
            // intentionally not promoted to the complete PostgreSQL family.
            default -> false;
        };
    }

    /**
     * Oracle 系（Oracle / DM / OceanBase Oracle 模式）：支持 ROWNUM，
     * 11g 无 OFFSET/FETCH FIRST（12c+ 才有），分页需走 ROWNUM 包装。
     */
    public static boolean isOracleFamily(String dbType) {
        if (dbType == null) return false;
        return switch (dbType.toUpperCase().replace(" ", "").replace("-", "_")) {
            case "ORACLE", "DM", "DAMENG", "OCEANBASE_ORACLE", "OCEANBASEORACLE" -> true;
            default -> false;
        };
    }

    /**
     * 统一委托 SqlIdentifierUtils.quoteId：按方言选择引号风格并转义内嵌引号，
     * 消除此前 q() 不转义、默认双引号与 SqlIdentifierUtils 相反的双轨行为。
     * upperCaseIds=false：q() 的调用方（DDL 导出/数据比对/传输等）传入的是
     * 来自元数据或用户输入、大小写已正确的标识符，历史上 q() 不做大写转换，
     * 保持该行为避免破坏大小写敏感的 quoted 对象名。
     * 未列入双引号集合的类型（如 CLICKHOUSE/HIVE）按 SqlIdentifierUtils 约定使用反引号。
     */
    public static String q(String name, String dbType) {
        if (name == null) return "";
        return SqlIdentifierUtils.quoteId(name, dbType, false);
    }

    /**
     * 按方言拼接列定义的 NOT NULL / DEFAULT 两个后缀。
     *
     * Oracle 要求 DEFAULT 写在 NOT NULL 之前：`col NUMBER NOT NULL DEFAULT 0`
     * 会直接抛 ORA-00907「缺失右括号」，必须是 `col NUMBER DEFAULT 0 NOT NULL`。
     * MySQL / PostgreSQL / SQLServer 两种顺序都接受，所以统一按方言分流即可，
     * 非 Oracle 系输出与原先逐字节一致。
     *
     * 抽成公共方法是因为后端有六处各自拼 DDL（结构对比建表、同步加列/改列/建表、
     * DDL 导出、备份导出、数据传输建表），任一处漏改都会在 Oracle 上炸掉，
     * 而这些正是数据库节点右键里 Schema·DDL / 数据同步 / 备份与恢复 的执行路径。
     *
     * @param notNull     该列是否非空
     * @param defaultExpr 已渲染好的默认值表达式，null / 空表示没有默认值
     */
    public static String nullabilityAndDefaultSql(String dbType, boolean notNull, String defaultExpr) {
        boolean hasDefault = defaultExpr != null && !defaultExpr.isBlank();
        String def = hasDefault ? " DEFAULT " + defaultExpr : "";
        String nn = notNull ? " NOT NULL" : "";
        return isOracleFamily(dbType) ? def + nn : nn + def;
    }

    public static String colTypeSql(TableVO.ColumnVO col, String dbType) {
        String type = col.getDataType();
        if (type == null) return "VARCHAR(255)";

        if (isPGFamily(dbType) && Boolean.TRUE.equals(col.getAutoIncrement())) {
            if (type.equalsIgnoreCase("integer") || type.equalsIgnoreCase("int4")) return "SERIAL";
            if (type.equalsIgnoreCase("bigint") || type.equalsIgnoreCase("int8")) return "BIGSERIAL";
            if (type.equalsIgnoreCase("smallint") || type.equalsIgnoreCase("int2")) return "SMALLSERIAL";
        }

        String upper = type.toUpperCase();
        if (needsSize(upper)) {
            if (col.getDecimalDigits() != null && col.getDecimalDigits() > 0) {
                return type + "(" + col.getColumnSize() + "," + col.getDecimalDigits() + ")";
            }
            if (col.getColumnSize() != null && col.getColumnSize() > 0 && needsExplicitSize(upper, col.getColumnSize())) {
                return type + "(" + col.getColumnSize() + ")";
            }
        }
        return type;
    }

    public static boolean needsSize(String upperType) {
        return upperType.contains("CHAR") || upperType.contains("VARCHAR") || upperType.contains("BINARY")
                || upperType.contains("VARBINARY") || upperType.contains("DECIMAL") || upperType.contains("NUMERIC")
                || upperType.equals("FLOAT") || upperType.equals("DOUBLE") || upperType.equals("REAL");
    }

    public static boolean needsExplicitSize(String upperType, int size) {
        if (upperType.contains("VARCHAR") || upperType.contains("CHAR") || upperType.contains("BINARY") || upperType.contains("VARBINARY"))
            return true;
        if (upperType.equals("DECIMAL") || upperType.equals("NUMERIC")) return true;
        return false;
    }

    public static String defaultValueSql(String val, String dbType) {
        if (val == null) return "NULL";
        String trimmed = val.trim();
        // PostgreSQL JDBC COLUMN_DEF is already a complete SQL expression. Re-quoting values such as
        // 'pending'::text, nextval('orders_id_seq'::regclass), or clock_timestamp() corrupts the DDL.
        if (dbType != null && isPGFamily(dbType)) return trimmed;
        if (trimmed.equalsIgnoreCase("NULL") || trimmed.equalsIgnoreCase("CURRENT_TIMESTAMP")
                || trimmed.equalsIgnoreCase("NOW()") || trimmed.toUpperCase().startsWith("CURRENT_")
                || trimmed.endsWith("()") || trimmed.matches("-?\\d+(\\.\\d+)?")) {
            return trimmed;
        }
        return "'" + trimmed.replace("'", "''") + "'";
    }

    public static String fkRuleName(int rule) {
        return switch (rule) {
            case 0 -> "CASCADE";
            case 1 -> "RESTRICT";
            case 2 -> "SET NULL";
            case 4 -> "SET DEFAULT";
            default -> "NO ACTION";
        };
    }

    public static String escapeComment(String comment) {
        if (comment == null) return "";
        return comment.replace("'", "''");
    }
}
