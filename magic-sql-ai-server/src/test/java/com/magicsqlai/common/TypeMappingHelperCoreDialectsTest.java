package com.magicsqlai.common;

import org.junit.jupiter.api.Test;

import static org.junit.jupiter.api.Assertions.*;

/**
 * TypeMappingHelper 的 MySQL / PostgreSQL / Oracle / SQLServer 四库互映射测试。
 * 既有 TypeMappingHelperClickHouseSqliteTest 只覆盖 ClickHouse/SQLite 目标族，
 * 这里按 main 代码 TYPE_MAP 的实际映射规则逐对锁定（含无映射时的透传/告警现状）。
 */
class TypeMappingHelperCoreDialectsTest {

    // ── MySQL → PostgreSQL ──────────────────────────────────────────────────

    @Test
    void mysqlToPg_explicitMappings() {
        assertEquals("SMALLINT", TypeMappingHelper.mapType("TINYINT", "MYSQL", "POSTGRESQL").getTargetType());
        assertEquals("SMALLINT", TypeMappingHelper.mapType("TINYINT UNSIGNED", "MYSQL", "POSTGRESQL").getTargetType());
        assertEquals("INTEGER", TypeMappingHelper.mapType("SMALLINT UNSIGNED", "MYSQL", "POSTGRESQL").getTargetType());
        assertEquals("BIGINT", TypeMappingHelper.mapType("INT UNSIGNED", "MYSQL", "POSTGRESQL").getTargetType());
        assertEquals("NUMERIC(20)", TypeMappingHelper.mapType("BIGINT UNSIGNED", "MYSQL", "POSTGRESQL").getTargetType());
        assertEquals("INTEGER", TypeMappingHelper.mapType("MEDIUMINT", "MYSQL", "POSTGRESQL").getTargetType());
        assertEquals("TIMESTAMP", TypeMappingHelper.mapType("DATETIME", "MYSQL", "POSTGRESQL").getTargetType());
        assertEquals("BOOLEAN", TypeMappingHelper.mapType("BIT", "MYSQL", "POSTGRESQL").getTargetType());
        assertEquals("TEXT", TypeMappingHelper.mapType("LONGTEXT", "MYSQL", "POSTGRESQL").getTargetType());
        assertEquals("TEXT", TypeMappingHelper.mapType("MEDIUMTEXT", "MYSQL", "POSTGRESQL").getTargetType());
        assertEquals("BYTEA", TypeMappingHelper.mapType("BLOB", "MYSQL", "POSTGRESQL").getTargetType());
        assertEquals("BYTEA", TypeMappingHelper.mapType("LONGBLOB", "MYSQL", "POSTGRESQL").getTargetType());
        assertEquals("DOUBLE PRECISION", TypeMappingHelper.mapType("DOUBLE", "MYSQL", "POSTGRESQL").getTargetType());
    }

    @Test
    void mysqlToPg_enumSetMapToVarcharWithWarning() {
        TypeMappingHelper.TypeMappingResult r = TypeMappingHelper.mapType("ENUM", "MYSQL", "POSTGRESQL");
        assertEquals("VARCHAR", r.getTargetType());
        assertNotNull(r.getWarning(), "ENUM/SET 必须带手动处理告警");
        assertTrue(TypeMappingHelper.mapType("SET", "MYSQL", "POSTGRESQL").getWarning() != null);
    }

    @Test
    void mysqlToPg_universalTypesPassThrough() {
        // 无逐对映射但属通用类型：原样透传且无告警
        assertEquals("INT", TypeMappingHelper.mapType("INT", "MYSQL", "POSTGRESQL").getTargetType());
        assertEquals("VARCHAR", TypeMappingHelper.mapType("VARCHAR", "MYSQL", "POSTGRESQL").getTargetType());
        assertEquals("DECIMAL", TypeMappingHelper.mapType("DECIMAL", "MYSQL", "POSTGRESQL").getTargetType());
        assertNull(TypeMappingHelper.mapType("BIGINT", "MYSQL", "POSTGRESQL").getWarning());
    }

    // ── PostgreSQL → MySQL ──────────────────────────────────────────────────

    @Test
    void pgToMysql_explicitMappings() {
        assertEquals("INT AUTO_INCREMENT", TypeMappingHelper.mapType("SERIAL", "POSTGRESQL", "MYSQL").getTargetType());
        assertEquals("BIGINT AUTO_INCREMENT", TypeMappingHelper.mapType("BIGSERIAL", "POSTGRESQL", "MYSQL").getTargetType());
        assertEquals("SMALLINT AUTO_INCREMENT", TypeMappingHelper.mapType("SMALLSERIAL", "POSTGRESQL", "MYSQL").getTargetType());
        assertEquals("TINYINT(1)", TypeMappingHelper.mapType("BOOLEAN", "POSTGRESQL", "MYSQL").getTargetType());
        assertEquals("BLOB", TypeMappingHelper.mapType("BYTEA", "POSTGRESQL", "MYSQL").getTargetType());
        assertEquals("LONGTEXT", TypeMappingHelper.mapType("TEXT", "POSTGRESQL", "MYSQL").getTargetType());
        assertEquals("DATETIME", TypeMappingHelper.mapType("TIMESTAMP WITH TIME ZONE", "POSTGRESQL", "MYSQL").getTargetType());
        assertEquals("DATETIME", TypeMappingHelper.mapType("TIMESTAMP WITHOUT TIME ZONE", "POSTGRESQL", "MYSQL").getTargetType());
        assertEquals("VARCHAR", TypeMappingHelper.mapType("CHARACTER VARYING", "POSTGRESQL", "MYSQL").getTargetType());
        assertEquals("DOUBLE", TypeMappingHelper.mapType("DOUBLE PRECISION", "POSTGRESQL", "MYSQL").getTargetType());
        assertEquals("FLOAT", TypeMappingHelper.mapType("REAL", "POSTGRESQL", "MYSQL").getTargetType());
    }

    // ── Oracle → PostgreSQL / MySQL ─────────────────────────────────────────

    @Test
    void oracleToPg_explicitMappings() {
        assertEquals("NUMERIC", TypeMappingHelper.mapType("NUMBER", "ORACLE", "POSTGRESQL").getTargetType());
        assertEquals("VARCHAR", TypeMappingHelper.mapType("VARCHAR2", "ORACLE", "POSTGRESQL").getTargetType());
        assertEquals("VARCHAR", TypeMappingHelper.mapType("NVARCHAR2", "ORACLE", "POSTGRESQL").getTargetType());
        assertEquals("TEXT", TypeMappingHelper.mapType("CLOB", "ORACLE", "POSTGRESQL").getTargetType());
        assertEquals("BYTEA", TypeMappingHelper.mapType("BLOB", "ORACLE", "POSTGRESQL").getTargetType());
        assertEquals("TIMESTAMP", TypeMappingHelper.mapType("DATE", "ORACLE", "POSTGRESQL").getTargetType());
    }

    @Test
    void oracleToMysql_explicitMappings() {
        assertEquals("DECIMAL", TypeMappingHelper.mapType("NUMBER", "ORACLE", "MYSQL").getTargetType());
        assertEquals("VARCHAR", TypeMappingHelper.mapType("VARCHAR2", "ORACLE", "MYSQL").getTargetType());
        assertEquals("NVARCHAR", TypeMappingHelper.mapType("NVARCHAR2", "ORACLE", "MYSQL").getTargetType());
        assertEquals("LONGTEXT", TypeMappingHelper.mapType("CLOB", "ORACLE", "MYSQL").getTargetType());
        assertEquals("DATETIME", TypeMappingHelper.mapType("DATE", "ORACLE", "MYSQL").getTargetType());
    }

    // ── SQL Server → PostgreSQL / MySQL ─────────────────────────────────────

    @Test
    void sqlServerToPg_explicitMappings() {
        assertEquals("VARCHAR", TypeMappingHelper.mapType("NVARCHAR", "SQLSERVER", "POSTGRESQL").getTargetType());
        assertEquals("CHAR", TypeMappingHelper.mapType("NCHAR", "SQLSERVER", "POSTGRESQL").getTargetType());
        assertEquals("TEXT", TypeMappingHelper.mapType("NTEXT", "SQLSERVER", "POSTGRESQL").getTargetType());
        assertEquals("BYTEA", TypeMappingHelper.mapType("IMAGE", "SQLSERVER", "POSTGRESQL").getTargetType());
        assertEquals("NUMERIC(19,4)", TypeMappingHelper.mapType("MONEY", "SQLSERVER", "POSTGRESQL").getTargetType());
        assertEquals("NUMERIC(10,4)", TypeMappingHelper.mapType("SMALLMONEY", "SQLSERVER", "POSTGRESQL").getTargetType());
        assertEquals("TIMESTAMP", TypeMappingHelper.mapType("DATETIME2", "SQLSERVER", "POSTGRESQL").getTargetType());
        assertEquals("BOOLEAN", TypeMappingHelper.mapType("BIT", "SQLSERVER", "POSTGRESQL").getTargetType());
    }

    @Test
    void sqlServerToMysql_explicitMappings() {
        assertEquals("VARCHAR", TypeMappingHelper.mapType("NVARCHAR", "SQLSERVER", "MYSQL").getTargetType());
        assertEquals("CHAR", TypeMappingHelper.mapType("NCHAR", "SQLSERVER", "MYSQL").getTargetType());
        assertEquals("LONGTEXT", TypeMappingHelper.mapType("NTEXT", "SQLSERVER", "MYSQL").getTargetType());
        assertEquals("BLOB", TypeMappingHelper.mapType("IMAGE", "SQLSERVER", "MYSQL").getTargetType());
        assertEquals("DECIMAL(19,4)", TypeMappingHelper.mapType("MONEY", "SQLSERVER", "MYSQL").getTargetType());
        assertEquals("DATETIME", TypeMappingHelper.mapType("DATETIME2", "SQLSERVER", "MYSQL").getTargetType());
        assertEquals("CHAR(36)", TypeMappingHelper.mapType("UNIQUEIDENTIFIER", "SQLSERVER", "MYSQL").getTargetType());
    }

    // ── 反向（→Oracle）：TO_ORACLE 目标族映射 ─────────────────────────────────

    @Test
    void mysqlToOracle_mapsIntegerAndDatetime() {
        assertEquals("NUMBER(10)", TypeMappingHelper.mapType("INT", "MYSQL", "ORACLE").getTargetType());
        assertEquals("NUMBER(19)", TypeMappingHelper.mapType("BIGINT", "MYSQL", "ORACLE").getTargetType());
        assertEquals("NUMBER(3)", TypeMappingHelper.mapType("TINYINT", "MYSQL", "ORACLE").getTargetType());
        assertEquals("VARCHAR2", TypeMappingHelper.mapType("VARCHAR", "MYSQL", "ORACLE").getTargetType());

        // Oracle 无 DATETIME，必须落到 TIMESTAMP 而不是透传
        TypeMappingHelper.TypeMappingResult datetime = TypeMappingHelper.mapType("DATETIME", "MYSQL", "ORACLE");
        assertEquals("TIMESTAMP", datetime.getTargetType());
        assertNull(datetime.getWarning());
    }

    @Test
    void mysqlToOracle_mapsTextAndBlobFamilies() {
        assertEquals("CLOB", TypeMappingHelper.mapType("LONGTEXT", "MYSQL", "ORACLE").getTargetType());
        assertEquals("CLOB", TypeMappingHelper.mapType("MEDIUMTEXT", "MYSQL", "ORACLE").getTargetType());
        assertEquals("BLOB", TypeMappingHelper.mapType("LONGBLOB", "MYSQL", "ORACLE").getTargetType());
    }

    @Test
    void pgToOracle_mapsTextAndBooleanWithWarning() {
        // Oracle 无 TEXT 类型：必须映射为 CLOB，不能再走 universal 静默透传
        TypeMappingHelper.TypeMappingResult text = TypeMappingHelper.mapType("TEXT", "POSTGRESQL", "ORACLE");
        assertEquals("CLOB", text.getTargetType());
        assertNull(text.getWarning());

        assertEquals("CLOB", TypeMappingHelper.mapType("JSONB", "POSTGRESQL", "ORACLE").getTargetType());
        assertEquals("BLOB", TypeMappingHelper.mapType("BYTEA", "POSTGRESQL", "ORACLE").getTargetType());
        assertEquals("NUMBER(10)", TypeMappingHelper.mapType("SERIAL", "POSTGRESQL", "ORACLE").getTargetType());
        assertEquals("BINARY_DOUBLE", TypeMappingHelper.mapType("DOUBLE PRECISION", "POSTGRESQL", "ORACLE").getTargetType());

        // Oracle 23c 前无原生 BOOLEAN：映射为 NUMBER(1) 且必须带告警
        TypeMappingHelper.TypeMappingResult bool = TypeMappingHelper.mapType("BOOLEAN", "POSTGRESQL", "ORACLE");
        assertEquals("NUMBER(1)", bool.getTargetType());
        assertNotNull(bool.getWarning(), "BOOLEAN→Oracle 应提示需转 1/0");
    }

    @Test
    void sqlServerToOracle_mapsNCharAndMoney() {
        assertEquals("NVARCHAR2", TypeMappingHelper.mapType("NVARCHAR", "SQLSERVER", "ORACLE").getTargetType());
        assertEquals("CLOB", TypeMappingHelper.mapType("NTEXT", "SQLSERVER", "ORACLE").getTargetType());
        assertEquals("BLOB", TypeMappingHelper.mapType("IMAGE", "SQLSERVER", "ORACLE").getTargetType());
        assertEquals("NUMBER(19,4)", TypeMappingHelper.mapType("MONEY", "SQLSERVER", "ORACLE").getTargetType());
        assertEquals("VARCHAR2(36)", TypeMappingHelper.mapType("UNIQUEIDENTIFIER", "SQLSERVER", "ORACLE").getTargetType());
        assertEquals("TIMESTAMP", TypeMappingHelper.mapType("DATETIME2", "SQLSERVER", "ORACLE").getTargetType());

        TypeMappingHelper.TypeMappingResult bit = TypeMappingHelper.mapType("BIT", "SQLSERVER", "ORACLE");
        assertEquals("NUMBER(1)", bit.getTargetType());
        assertNotNull(bit.getWarning());
    }

    @Test
    void toOracle_timeMapsToIntervalWithWarning() {
        TypeMappingHelper.TypeMappingResult time = TypeMappingHelper.mapType("TIME", "MYSQL", "ORACLE");
        assertEquals("INTERVAL DAY(0) TO SECOND", time.getTargetType());
        assertNotNull(time.getWarning(), "TIME→Oracle 应提示可能需手动调整");

        // TIMESTAMP 前缀不能被 TIME 分支误伤
        assertEquals("TIMESTAMP", TypeMappingHelper.mapType("TIMESTAMP WITHOUT TIME ZONE", "POSTGRESQL", "ORACLE").getTargetType());
    }

    // ── 同族与大小写 ─────────────────────────────────────────────────────────

    @Test
    void sameFamily_passesThroughWithoutWarning() {
        assertEquals("VARCHAR2", TypeMappingHelper.mapType("VARCHAR2", "ORACLE", "ORACLE").getTargetType());
        assertEquals("TINYINT", TypeMappingHelper.mapType("TINYINT", "MYSQL", "MARIADB").getTargetType());
        assertEquals("TEXT", TypeMappingHelper.mapType("TEXT", "POSTGRESQL", "GREENPLUM").getTargetType());
        assertNull(TypeMappingHelper.mapType("NVARCHAR", "SQLSERVER", "SQLSERVER").getWarning());
    }

    @Test
    void sourceTypeLookupIsCaseInsensitive() {
        assertEquals("VARCHAR", TypeMappingHelper.mapType("varchar2", "ORACLE", "POSTGRESQL").getTargetType());
        assertEquals("TIMESTAMP", TypeMappingHelper.mapType("datetime", "MYSQL", "POSTGRESQL").getTargetType());
    }
}
