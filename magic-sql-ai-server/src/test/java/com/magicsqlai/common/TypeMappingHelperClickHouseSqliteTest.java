package com.magicsqlai.common;

import org.junit.jupiter.api.Test;

import static org.junit.jupiter.api.Assertions.*;

/**
 * TypeMappingHelper 新增的 ClickHouse / SQLite 目标族通用映射测试。
 */
class TypeMappingHelperClickHouseSqliteTest {

    // ── ClickHouse 目标族 ───────────────────────────────────────────────────

    @Test
    void mysqlToClickHouse_commonMappings() {
        assertEquals("String", TypeMappingHelper.mapType("VARCHAR", "MYSQL", "CLICKHOUSE").getTargetType());
        assertEquals("String", TypeMappingHelper.mapType("TEXT", "MYSQL", "CLICKHOUSE").getTargetType());
        assertEquals("DateTime", TypeMappingHelper.mapType("DATETIME", "MYSQL", "CLICKHOUSE").getTargetType());
        assertEquals("DateTime", TypeMappingHelper.mapType("TIMESTAMP", "MYSQL", "CLICKHOUSE").getTargetType());
        assertEquals("Date", TypeMappingHelper.mapType("DATE", "MYSQL", "CLICKHOUSE").getTargetType());
        assertEquals("Int32", TypeMappingHelper.mapType("INT", "MYSQL", "CLICKHOUSE").getTargetType());
        assertEquals("Int64", TypeMappingHelper.mapType("BIGINT", "MYSQL", "CLICKHOUSE").getTargetType());
        assertEquals("Decimal", TypeMappingHelper.mapType("DECIMAL", "MYSQL", "CLICKHOUSE").getTargetType());
        assertEquals("Float64", TypeMappingHelper.mapType("FLOAT", "MYSQL", "CLICKHOUSE").getTargetType());
        assertEquals("Float64", TypeMappingHelper.mapType("DOUBLE", "MYSQL", "CLICKHOUSE").getTargetType());
    }

    @Test
    void mysqlToClickHouse_boolMapsToUInt8() {
        assertEquals("UInt8", TypeMappingHelper.mapType("BOOLEAN", "MYSQL", "CLICKHOUSE").getTargetType());
        assertEquals("UInt8", TypeMappingHelper.mapType("BOOL", "MYSQL", "CLICKHOUSE").getTargetType());
    }

    @Test
    void pgToClickHouse_textMapsToString() {
        assertEquals("String", TypeMappingHelper.mapType("TEXT", "POSTGRESQL", "CLICKHOUSE").getTargetType());
        assertEquals("Int32", TypeMappingHelper.mapType("INTEGER", "POSTGRESQL", "CLICKHOUSE").getTargetType());
        assertEquals("String", TypeMappingHelper.mapType("BYTEA", "GREENPLUM", "CLICKHOUSE").getTargetType());
    }

    @Test
    void clickHouseToClickHouse_sameFamilyPassThrough() {
        TypeMappingHelper.TypeMappingResult r = TypeMappingHelper.mapType("String", "CLICKHOUSE", "CLICKHOUSE");
        assertEquals("String", r.getTargetType());
        assertNull(r.getWarning());
    }

    // ── SQLite 目标族（亲和类型 TEXT/INTEGER/REAL/BLOB） ─────────────────────

    @Test
    void mysqlToSqlite_affinityMappings() {
        assertEquals("TEXT", TypeMappingHelper.mapType("VARCHAR", "MYSQL", "SQLITE").getTargetType());
        assertEquals("TEXT", TypeMappingHelper.mapType("DATETIME", "MYSQL", "SQLITE").getTargetType());
        assertEquals("TEXT", TypeMappingHelper.mapType("DATE", "MYSQL", "SQLITE").getTargetType());
        assertEquals("INTEGER", TypeMappingHelper.mapType("INT", "MYSQL", "SQLITE").getTargetType());
        assertEquals("INTEGER", TypeMappingHelper.mapType("BIGINT", "MYSQL", "SQLITE").getTargetType());
        assertEquals("INTEGER", TypeMappingHelper.mapType("BOOLEAN", "MYSQL", "SQLITE").getTargetType());
        assertEquals("REAL", TypeMappingHelper.mapType("DOUBLE", "MYSQL", "SQLITE").getTargetType());
        assertEquals("REAL", TypeMappingHelper.mapType("DECIMAL", "MYSQL", "SQLITE").getTargetType());
        assertEquals("BLOB", TypeMappingHelper.mapType("BLOB", "MYSQL", "SQLITE").getTargetType());
    }

    @Test
    void pgToSqlite_affinityMappings() {
        assertEquals("TEXT", TypeMappingHelper.mapType("TEXT", "POSTGRESQL", "SQLITE").getTargetType());
        assertEquals("INTEGER", TypeMappingHelper.mapType("BIGSERIAL", "POSTGRESQL", "SQLITE").getTargetType());
        assertEquals("BLOB", TypeMappingHelper.mapType("BYTEA", "POSTGRESQL", "SQLITE").getTargetType());
        assertEquals("INTEGER", TypeMappingHelper.mapType("BIGSERIAL", "GREENPLUM", "SQLITE").getTargetType());
        assertEquals("BLOB", TypeMappingHelper.mapType("BYTEA", "GREENPLUM", "SQLITE").getTargetType());
    }

    // ── 既有行为不回归 ──────────────────────────────────────────────────────

    @Test
    void mysqlToPg_existingMappingsUnchanged() {
        assertEquals("TIMESTAMP", TypeMappingHelper.mapType("DATETIME", "MYSQL", "POSTGRESQL").getTargetType());
        assertEquals("BYTEA", TypeMappingHelper.mapType("BLOB", "MYSQL", "POSTGRESQL").getTargetType());
        assertEquals("NUMERIC(20)", TypeMappingHelper.mapType("BIGINT UNSIGNED", "MYSQL", "POSTGRESQL").getTargetType());
        assertEquals("TIMESTAMP", TypeMappingHelper.mapType("DATETIME", "MYSQL", "GREENPLUM").getTargetType());
        assertEquals("BYTEA", TypeMappingHelper.mapType("BLOB", "MYSQL", "GREENPLUM").getTargetType());
    }

    @Test
    void unmappedCombination_stillPassesThroughWithWarning() {
        // H2 目标仍无映射：非常见类型按原样透传并给出告警
        TypeMappingHelper.TypeMappingResult r = TypeMappingHelper.mapType("GEOGRAPHY", "MYSQL", "H2");
        assertEquals("GEOGRAPHY", r.getTargetType());
        assertNotNull(r.getWarning());
    }
}
