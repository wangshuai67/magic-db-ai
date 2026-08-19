package com.magicsqlai.common;

import java.util.*;

/**
 * 跨数据库类型映射工具
 * 将源数据库列类型映射到目标数据库方言类型
 */
public class TypeMappingHelper {

    private static final Set<String> PG_FAMILY = Set.of(
            "POSTGRESQL", "GREENPLUM", "OPENGAUSS", "GAUSSDB", "KINGBASE", "KINGBASE_ES", "SUNDB", "COCKROACHDB", "REDSHIFT", "DUCKDB",
            "TIMESCALEDB", "EDB", "NEON", "SUPABASE", "RISINGWAVE", "MATERIALIZE", "CRATEDB", "AURORA_POSTGRESQL"
    );

    private static final Set<String> MYSQL_FAMILY = Set.of(
            "MYSQL", "MARIADB", "OCEANBASE", "TIDB", "DORIS", "STARROCKS",
            "PERCONA", "MATRIXONE", "GREPTIMEDB", "AURORA_MYSQL"
    );

    // Source type (uppercase) -> { target family -> target type }
    private static final Map<String, Map<String, String>> TYPE_MAP = new HashMap<>();

    // 目标族通用映射（无逐对映射的目标）：源类型(大写) -> 目标类型
    // 注意 ClickHouse 类型大小写敏感，不能经 addMapping（会转大写）
    private static final Map<String, String> TO_CLICKHOUSE = new HashMap<>();
    private static final Map<String, String> TO_SQLITE = new HashMap<>();
    private static final Map<String, String> TO_ORACLE = new HashMap<>();

    static {
        // ClickHouse 目标族常用映射
        for (String t : new String[]{"VARCHAR", "CHAR", "TEXT", "TINYTEXT", "MEDIUMTEXT", "LONGTEXT",
                "NVARCHAR", "VARCHAR2", "NVARCHAR2", "CLOB", "ENUM", "SET", "TIME", "BLOB", "BYTEA"}) {
            TO_CLICKHOUSE.put(t, "String");
        }
        TO_CLICKHOUSE.put("DATETIME", "DateTime");
        TO_CLICKHOUSE.put("TIMESTAMP", "DateTime");
        TO_CLICKHOUSE.put("DATE", "Date");
        TO_CLICKHOUSE.put("INT", "Int32");
        TO_CLICKHOUSE.put("INTEGER", "Int32");
        TO_CLICKHOUSE.put("MEDIUMINT", "Int32");
        TO_CLICKHOUSE.put("BIGINT", "Int64");
        TO_CLICKHOUSE.put("SMALLINT", "Int16");
        TO_CLICKHOUSE.put("TINYINT", "Int8");
        TO_CLICKHOUSE.put("DECIMAL", "Decimal");
        TO_CLICKHOUSE.put("NUMERIC", "Decimal");
        TO_CLICKHOUSE.put("NUMBER", "Decimal");
        TO_CLICKHOUSE.put("FLOAT", "Float64");
        TO_CLICKHOUSE.put("DOUBLE", "Float64");
        TO_CLICKHOUSE.put("REAL", "Float64");
        TO_CLICKHOUSE.put("DOUBLE PRECISION", "Float64");
        TO_CLICKHOUSE.put("BOOL", "UInt8");
        TO_CLICKHOUSE.put("BOOLEAN", "UInt8");
        TO_CLICKHOUSE.put("BIT", "UInt8");

        // SQLite 目标族：亲和类型 TEXT/INTEGER/REAL/BLOB
        for (String t : new String[]{"VARCHAR", "CHAR", "TEXT", "TINYTEXT", "MEDIUMTEXT", "LONGTEXT",
                "NVARCHAR", "VARCHAR2", "NVARCHAR2", "CLOB", "ENUM", "SET",
                "DATE", "TIME", "DATETIME", "TIMESTAMP"}) {
            TO_SQLITE.put(t, "TEXT");
        }
        for (String t : new String[]{"INT", "INTEGER", "BIGINT", "SMALLINT", "TINYINT", "MEDIUMINT",
                "BOOL", "BOOLEAN", "BIT", "SERIAL", "BIGSERIAL", "SMALLSERIAL"}) {
            TO_SQLITE.put(t, "INTEGER");
        }
        for (String t : new String[]{"FLOAT", "DOUBLE", "REAL", "DOUBLE PRECISION",
                "DECIMAL", "NUMERIC", "NUMBER"}) {
            TO_SQLITE.put(t, "REAL");
        }
        for (String t : new String[]{"BLOB", "BYTEA", "BINARY", "VARBINARY", "IMAGE"}) {
            TO_SQLITE.put(t, "BLOB");
        }

        // Oracle 目标族：Oracle 无 TEXT / BOOLEAN(<23c) / DATETIME / AUTO_INCREMENT，
        // 缺失映射会让 TEXT 等类型静默透传、目标端建表直接失败
        for (String t : new String[]{"TEXT", "TINYTEXT", "MEDIUMTEXT", "LONGTEXT", "NTEXT", "CLOB", "JSON", "JSONB", "XML"}) {
            TO_ORACLE.put(t, "CLOB");
        }
        for (String t : new String[]{"BLOB", "BYTEA", "BINARY", "VARBINARY", "IMAGE", "LONGBLOB", "MEDIUMBLOB", "TINYBLOB"}) {
            TO_ORACLE.put(t, "BLOB");
        }
        TO_ORACLE.put("VARCHAR", "VARCHAR2");
        TO_ORACLE.put("CHARACTER VARYING", "VARCHAR2");
        TO_ORACLE.put("NVARCHAR", "NVARCHAR2");
        TO_ORACLE.put("UUID", "VARCHAR2(36)");
        TO_ORACLE.put("UNIQUEIDENTIFIER", "VARCHAR2(36)");
        TO_ORACLE.put("ENUM", "VARCHAR2(255)");
        TO_ORACLE.put("SET", "VARCHAR2(255)");
        TO_ORACLE.put("TINYINT", "NUMBER(3)");
        TO_ORACLE.put("SMALLINT", "NUMBER(5)");
        TO_ORACLE.put("MEDIUMINT", "NUMBER(7)");
        TO_ORACLE.put("INT", "NUMBER(10)");
        TO_ORACLE.put("INTEGER", "NUMBER(10)");
        TO_ORACLE.put("BIGINT", "NUMBER(19)");
        TO_ORACLE.put("SERIAL", "NUMBER(10)");
        TO_ORACLE.put("BIGSERIAL", "NUMBER(19)");
        TO_ORACLE.put("SMALLSERIAL", "NUMBER(5)");
        TO_ORACLE.put("BOOL", "NUMBER(1)");
        TO_ORACLE.put("BOOLEAN", "NUMBER(1)");
        TO_ORACLE.put("BIT", "NUMBER(1)");
        TO_ORACLE.put("DECIMAL", "NUMBER");
        TO_ORACLE.put("NUMERIC", "NUMBER");
        TO_ORACLE.put("MONEY", "NUMBER(19,4)");
        TO_ORACLE.put("SMALLMONEY", "NUMBER(10,4)");
        TO_ORACLE.put("FLOAT", "BINARY_FLOAT");
        TO_ORACLE.put("REAL", "BINARY_FLOAT");
        TO_ORACLE.put("DOUBLE", "BINARY_DOUBLE");
        TO_ORACLE.put("DOUBLE PRECISION", "BINARY_DOUBLE");
        TO_ORACLE.put("DATETIME", "TIMESTAMP");
        TO_ORACLE.put("DATETIME2", "TIMESTAMP");
        TO_ORACLE.put("SMALLDATETIME", "TIMESTAMP");
        TO_ORACLE.put("TIMESTAMP WITHOUT TIME ZONE", "TIMESTAMP");
        TO_ORACLE.put("TIMESTAMP WITH TIME ZONE", "TIMESTAMP WITH TIME ZONE");
        // Oracle 无独立 TIME 类型，用 INTERVAL DAY TO SECOND 承载时刻差值
        TO_ORACLE.put("TIME", "INTERVAL DAY(0) TO SECOND");
        TO_ORACLE.put("TIME WITHOUT TIME ZONE", "INTERVAL DAY(0) TO SECOND");
        TO_ORACLE.put("TIME WITH TIME ZONE", "INTERVAL DAY(0) TO SECOND");
        TO_ORACLE.put("YEAR", "NUMBER(4)");
    }

    static {
        // MySQL -> PG mappings
        Map<String, String> mysql2pg = new HashMap<>();
        mysql2pg.put("TINYINT", "SMALLINT");
        mysql2pg.put("TINYINT UNSIGNED", "SMALLINT");
        mysql2pg.put("SMALLINT UNSIGNED", "INTEGER");
        mysql2pg.put("INT UNSIGNED", "BIGINT");
        mysql2pg.put("BIGINT UNSIGNED", "NUMERIC(20)");
        mysql2pg.put("MEDIUMINT", "INTEGER");
        mysql2pg.put("MEDIUMINT UNSIGNED", "INTEGER");
        mysql2pg.put("DATETIME", "TIMESTAMP");
        mysql2pg.put("BIT", "BOOLEAN");
        mysql2pg.put("TINYTEXT", "TEXT");
        mysql2pg.put("MEDIUMTEXT", "TEXT");
        mysql2pg.put("LONGTEXT", "TEXT");
        mysql2pg.put("TINYBLOB", "BYTEA");
        mysql2pg.put("MEDIUMBLOB", "BYTEA");
        mysql2pg.put("LONGBLOB", "BYTEA");
        mysql2pg.put("BLOB", "BYTEA");
        mysql2pg.put("DOUBLE", "DOUBLE PRECISION");
        mysql2pg.put("ENUM", "VARCHAR");
        mysql2pg.put("SET", "VARCHAR");
        TYPE_MAP.put("MYSQL", Map.of("PG", "PG"));
        for (var e : mysql2pg.entrySet()) {
            addMapping(e.getKey(), "MYSQL", "PG", e.getValue());
        }

        // PG -> MySQL mappings
        addMapping("SERIAL", "PG", "MYSQL", "INT AUTO_INCREMENT");
        addMapping("BIGSERIAL", "PG", "MYSQL", "BIGINT AUTO_INCREMENT");
        addMapping("SMALLSERIAL", "PG", "MYSQL", "SMALLINT AUTO_INCREMENT");
        addMapping("BOOLEAN", "PG", "MYSQL", "TINYINT(1)");
        addMapping("BYTEA", "PG", "MYSQL", "BLOB");
        addMapping("TEXT", "PG", "MYSQL", "LONGTEXT");
        addMapping("TIMESTAMP WITH TIME ZONE", "PG", "MYSQL", "DATETIME");
        addMapping("TIMESTAMP WITHOUT TIME ZONE", "PG", "MYSQL", "DATETIME");
        addMapping("TIME WITH TIME ZONE", "PG", "MYSQL", "TIME");
        addMapping("CHARACTER VARYING", "PG", "MYSQL", "VARCHAR");
        addMapping("DOUBLE PRECISION", "PG", "MYSQL", "DOUBLE");
        addMapping("REAL", "PG", "MYSQL", "FLOAT");

        // Oracle -> PG mappings
        addMapping("NUMBER", "ORACLE", "PG", "NUMERIC");
        addMapping("VARCHAR2", "ORACLE", "PG", "VARCHAR");
        addMapping("NVARCHAR2", "ORACLE", "PG", "VARCHAR");
        addMapping("CLOB", "ORACLE", "PG", "TEXT");
        addMapping("BLOB", "ORACLE", "PG", "BYTEA");
        addMapping("DATE", "ORACLE", "PG", "TIMESTAMP");

        // Oracle -> MySQL mappings
        addMapping("NUMBER", "ORACLE", "MYSQL", "DECIMAL");
        addMapping("VARCHAR2", "ORACLE", "MYSQL", "VARCHAR");
        addMapping("NVARCHAR2", "ORACLE", "MYSQL", "NVARCHAR");
        addMapping("CLOB", "ORACLE", "MYSQL", "LONGTEXT");
        addMapping("DATE", "ORACLE", "MYSQL", "DATETIME");

        // SQL Server -> PG mappings
        addMapping("NVARCHAR", "SQLSERVER", "PG", "VARCHAR");
        addMapping("NCHAR", "SQLSERVER", "PG", "CHAR");
        addMapping("NTEXT", "SQLSERVER", "PG", "TEXT");
        addMapping("IMAGE", "SQLSERVER", "PG", "BYTEA");
        addMapping("MONEY", "SQLSERVER", "PG", "NUMERIC(19,4)");
        addMapping("SMALLMONEY", "SQLSERVER", "PG", "NUMERIC(10,4)");
        addMapping("DATETIME2", "SQLSERVER", "PG", "TIMESTAMP");
        addMapping("BIT", "SQLSERVER", "PG", "BOOLEAN");

        // SQL Server -> MySQL mappings
        addMapping("NVARCHAR", "SQLSERVER", "MYSQL", "VARCHAR");
        addMapping("NCHAR", "SQLSERVER", "MYSQL", "CHAR");
        addMapping("NTEXT", "SQLSERVER", "MYSQL", "LONGTEXT");
        addMapping("IMAGE", "SQLSERVER", "MYSQL", "BLOB");
        addMapping("MONEY", "SQLSERVER", "MYSQL", "DECIMAL(19,4)");
        addMapping("DATETIME2", "SQLSERVER", "MYSQL", "DATETIME");
        addMapping("UNIQUEIDENTIFIER", "SQLSERVER", "MYSQL", "CHAR(36)");
    }

    private static void addMapping(String sourceType, String sourceFamily, String targetFamily, String targetType) {
        String key = sourceType.toUpperCase();
        TYPE_MAP.computeIfAbsent(key, k -> new HashMap<>()).put(sourceFamily + "->" + targetFamily, targetType.toUpperCase());
    }

    private static String getFamily(String dbType) {
        String upper = dbType.toUpperCase();
        if (MYSQL_FAMILY.contains(upper)) return "MYSQL";
        if (PG_FAMILY.contains(upper)) return "PG";
        // DM (达梦) is Oracle-compatible; treat as ORACLE family for type mappings
        if (upper.equals("ORACLE") || upper.equals("OCEANBASE_ORACLE") || upper.equals("ORACLE_AUTONOMOUS") || upper.equals("DM") || upper.equals("DAMENG")) return "ORACLE";
        if (upper.equals("SQLSERVER") || upper.equals("AZURE_SQL") || upper.equals("AZURE_SYNAPSE") || upper.equals("BABELFISH")) return "SQLSERVER";
        return upper;
    }

    /**
     * Map a source column type to the target database type.
     *
     * @param sourceType source column type name (e.g., "VARCHAR", "TINYINT")
     * @param sourceDbType source database type enum name
     * @param targetDbType target database type enum name
     * @return mapping result with target type and optional warning
     */
    public static TypeMappingResult mapType(String sourceType, String sourceDbType, String targetDbType) {
        String sourceFamily = getFamily(sourceDbType);
        String targetFamily = getFamily(targetDbType);

        // Same family: no conversion needed
        if (sourceFamily.equals(targetFamily)) {
            return new TypeMappingResult(sourceType, null);
        }

        String key = sourceType.toUpperCase();
        // Try exact match first
        Map<String, String> familyMap = TYPE_MAP.get(key);
        if (familyMap != null) {
            String mapped = familyMap.get(sourceFamily + "->" + targetFamily);
            if (mapped != null) {
                String warning = null;
                if (key.equals("ENUM") || key.equals("SET")) {
                    warning = "ENUM/SET 类型需要手动处理（PG 使用 CHECK 或 CREATE TYPE）";
                }
                return new TypeMappingResult(mapped, warning);
            }
        }

        // Target-family generic mappings (ClickHouse / SQLite targets)
        if ("CLICKHOUSE".equals(targetFamily)) {
            String mapped = TO_CLICKHOUSE.get(key);
            if (mapped != null) {
                return new TypeMappingResult(mapped, null);
            }
        } else if ("SQLITE".equals(targetFamily)) {
            String mapped = TO_SQLITE.get(key);
            if (mapped != null) {
                return new TypeMappingResult(mapped, null);
            }
        } else if ("ORACLE".equals(targetFamily)) {
            String mapped = TO_ORACLE.get(key);
            if (mapped != null) {
                String warning = null;
                if (key.equals("BOOL") || key.equals("BOOLEAN") || key.equals("BIT")) {
                    warning = "Oracle 无原生 BOOLEAN（23c 前），已映射为 NUMBER(1)，写入需转 1/0";
                } else if (key.startsWith("TIME") && !key.startsWith("TIMESTAMP")) {
                    warning = "Oracle 无独立 TIME 类型，已映射为 INTERVAL DAY TO SECOND，可能需手动调整";
                } else if (key.equals("ENUM") || key.equals("SET")) {
                    warning = "ENUM/SET 类型需要手动处理（Oracle 使用 CHECK 约束）";
                }
                return new TypeMappingResult(mapped, warning);
            }
        }

        // Common types that pass through without conversion
        Set<String> universal = Set.of(
                "VARCHAR", "CHAR", "TEXT", "INTEGER", "INT", "BIGINT", "SMALLINT",
                "FLOAT", "REAL", "DECIMAL", "NUMERIC", "DATE", "TIME", "TIMESTAMP",
                "BINARY", "VARBINARY"
        );
        if (universal.contains(key)) {
            return new TypeMappingResult(sourceType, null);
        }

        // No mapping found — pass through with a warning
        return new TypeMappingResult(sourceType, "类型 " + sourceType + " 可能需要手动调整");
    }

    public static class TypeMappingResult {
        private final String targetType;
        private final String warning;

        public TypeMappingResult(String targetType, String warning) {
            this.targetType = targetType;
            this.warning = warning;
        }

        public String getTargetType() { return targetType; }
        public String getWarning() { return warning; }
    }
}
