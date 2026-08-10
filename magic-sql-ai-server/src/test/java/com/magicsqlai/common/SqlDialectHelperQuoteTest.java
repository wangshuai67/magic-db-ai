package com.magicsqlai.common;

import org.junit.jupiter.api.Test;

import static org.junit.jupiter.api.Assertions.assertEquals;

/**
 * SqlDialectHelper.q 委托 SqlIdentifierUtils.quoteId 后的行为测试：
 * 方言引号风格统一、内嵌引号转义。
 */
class SqlDialectHelperQuoteTest {

    @Test
    void mysqlFamily_backticksWithEscaping() {
        assertEquals("`t`", SqlDialectHelper.q("t", "MYSQL"));
        assertEquals("`a``b`", SqlDialectHelper.q("a`b", "MYSQL"));
    }

    @Test
    void sqlServer_bracketsWithEscaping() {
        assertEquals("[t]", SqlDialectHelper.q("t", "SQLSERVER"));
        assertEquals("[a]]b]", SqlDialectHelper.q("a]b", "SQLSERVER"));
    }

    @Test
    void postgresql_doubleQuotesWithEscaping() {
        assertEquals("\"t\"", SqlDialectHelper.q("t", "POSTGRESQL"));
        assertEquals("\"a\"\"b\"", SqlDialectHelper.q("a\"b", "POSTGRESQL"));
        assertEquals("\"schema\".\"orders\"", SqlDialectHelper.q("schema", "GREENPLUM") + "." + SqlDialectHelper.q("orders", "GREENPLUM"));
    }

    @Test
    void oracle_casePreserved_notUppercased() {
        // q() 的调用方传入的标识符大小写已正确（来自元数据/用户输入），
        // 历史上 q() 不做大写转换，委托后仍保持该行为（upperCaseIds=false）
        assertEquals("\"t\"", SqlDialectHelper.q("t", "ORACLE"));
        assertEquals("\"v_sales\"", SqlDialectHelper.q("v_sales", "H2"));
    }

    @Test
    void bigQuery_backticks() {
        assertEquals("`t`", SqlDialectHelper.q("t", "BIGQUERY"));
    }

    @Test
    void unknownDialect_doubleQuotes() {
        assertEquals("\"t\"", SqlDialectHelper.q("t", "UNKNOWN"));
    }

    @Test
    void nullName_returnsEmpty() {
        assertEquals("", SqlDialectHelper.q(null, "MYSQL"));
    }
}
