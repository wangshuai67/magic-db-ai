package com.magicsqlai.common;

import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.CsvSource;
import org.junit.jupiter.params.provider.ValueSource;

import static org.junit.jupiter.api.Assertions.*;

/**
 * SqlDialectHelper.nullabilityAndDefaultSql 的方言级单测。
 *
 * Oracle 不接受 `col NUMBER NOT NULL DEFAULT 0`（ORA-00907「缺失右括号」），
 * DEFAULT 必须写在 NOT NULL 之前。后端有六处各自拼列定义（结构对比建表、
 * 同步加列/建表、DDL 导出、备份导出、数据传输建表），此前全部按
 * 「NOT NULL 在前」拼，Oracle 上凡是「非空且有默认值」的列都会让
 * Schema·DDL / 数据同步 / 备份与恢复 三条链路直接执行失败。
 *
 * 这里既钉住 Oracle 的正确顺序，也钉住其它方言输出不变（避免修复顺序时顺手改坏）。
 */
class SqlDialectHelperNullabilityDefaultTest {

    // ── Oracle 系：DEFAULT 必须在 NOT NULL 之前 ──────────────────────────────

    @ParameterizedTest
    @ValueSource(strings = {"Oracle", "ORACLE", "DM", "DAMENG", "OCEANBASE_ORACLE"})
    void oracleFamily_putsDefaultBeforeNotNull(String dbType) {
        String sql = SqlDialectHelper.nullabilityAndDefaultSql(dbType, true, "0");
        assertEquals(" DEFAULT 0 NOT NULL", sql, dbType + " 必须 DEFAULT 在前");
        assertFalse(sql.contains("NOT NULL DEFAULT"), dbType + " 会抛 ORA-00907: " + sql);
    }

    @Test
    void oracle_nullableWithDefault_emitsOnlyDefault() {
        assertEquals(" DEFAULT 'seed'", SqlDialectHelper.nullabilityAndDefaultSql("Oracle", false, "'seed'"));
    }

    @Test
    void oracle_notNullWithoutDefault_emitsOnlyNotNull() {
        assertEquals(" NOT NULL", SqlDialectHelper.nullabilityAndDefaultSql("Oracle", true, null));
    }

    // ── 其它方言：保持原有「NOT NULL 在前」，输出逐字节不变 ────────────────────

    @ParameterizedTest
    @CsvSource({"MySQL", "MariaDB", "TiDB", "PostgreSQL", "SQLServer", "SQLite", "ClickHouse", "DB2"})
    void otherDialects_keepNotNullFirst(String dbType) {
        assertEquals(" NOT NULL DEFAULT 0", SqlDialectHelper.nullabilityAndDefaultSql(dbType, true, "0"));
    }

    // ── 边界：空默认值不能拼出裸 DEFAULT ─────────────────────────────────────

    @ParameterizedTest
    @CsvSource({"Oracle", "MySQL", "PostgreSQL", "SQLServer"})
    void blankDefaultIsTreatedAsAbsent(String dbType) {
        // 拼出 `col NUMBER DEFAULT  NOT NULL` 会是语法错误，空串/空白必须视为没有默认值
        assertEquals(" NOT NULL", SqlDialectHelper.nullabilityAndDefaultSql(dbType, true, ""));
        assertEquals(" NOT NULL", SqlDialectHelper.nullabilityAndDefaultSql(dbType, true, "   "));
        assertEquals(" NOT NULL", SqlDialectHelper.nullabilityAndDefaultSql(dbType, true, null));
    }

    @Test
    void nothingToEmit_returnsEmptyString() {
        assertEquals("", SqlDialectHelper.nullabilityAndDefaultSql("Oracle", false, null));
        assertEquals("", SqlDialectHelper.nullabilityAndDefaultSql("MySQL", false, ""));
    }

    /** 默认值表达式原样透传，不做二次转义（调用方已渲染好字面量）。 */
    @Test
    void defaultExpressionIsPassedThroughVerbatim() {
        assertEquals(" DEFAULT CURRENT_TIMESTAMP NOT NULL",
                SqlDialectHelper.nullabilityAndDefaultSql("Oracle", true, "CURRENT_TIMESTAMP"));
        assertEquals(" NOT NULL DEFAULT 'it''s'",
                SqlDialectHelper.nullabilityAndDefaultSql("MySQL", true, "'it''s'"));
    }
}
