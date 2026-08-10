package com.magicsqlai.utils;

import org.junit.jupiter.api.Test;

import static org.junit.jupiter.api.Assertions.assertEquals;

class SqlIdentifierUtilsTest {

    @Test
    void quoteIdSupportsSqlServerDisplayName() {
        assertEquals("[dbo]", SqlIdentifierUtils.quoteId("dbo", "SQL Server"));
        assertEquals("[a]]b]", SqlIdentifierUtils.quoteId("a]b", "SQL Server"));
    }

    @Test
    void trinoPrestoElasticsearchKylin_useDoubleQuotes() {
        assertEquals("\"t\"", SqlIdentifierUtils.quoteId("t", "TRINO"));
        assertEquals("\"t\"", SqlIdentifierUtils.quoteId("t", "PRESTO"));
        assertEquals("\"t\"", SqlIdentifierUtils.quoteId("t", "ELASTICSEARCH"));
        assertEquals("\"t\"", SqlIdentifierUtils.quoteId("t", "APACHE_KYLIN"));
        assertEquals("\"a\"\"b\"", SqlIdentifierUtils.quoteId("a\"b", "GREENPLUM"));
    }

    @Test
    void bigQuery_usesBackticks_notDoubleQuotes() {
        // 既定决策（与前端保持一致）：BigQuery 走反引号
        assertEquals("`t`", SqlIdentifierUtils.quoteId("t", "BIGQUERY"));
        assertEquals("`t`", SqlIdentifierUtils.quoteId("t", "BigQuery"));
    }

    @Test
    void unknownDialect_usesSqlStandardDoubleQuotes() {
        // 未识别方言按 SQL 标准双引号，而不是默认反引号
        assertEquals("\"t\"", SqlIdentifierUtils.quoteId("t", "UNKNOWN"));
        assertEquals("\"a\"\"b\"", SqlIdentifierUtils.quoteId("a\"b", "UNKNOWN"));
    }

    @Test
    void mysqlFamily_stillBackticks() {
        assertEquals("`t`", SqlIdentifierUtils.quoteId("t", "MYSQL"));
        assertEquals("`t`", SqlIdentifierUtils.quoteId("t", "MARIADB"));
    }

    @Test
    void upperCaseDbs_stillUppercaseDoubleQuoted() {
        assertEquals("\"T\"", SqlIdentifierUtils.quoteId("t", "ORACLE"));
        assertEquals("\"T\"", SqlIdentifierUtils.quoteId("t", "DM"));
    }
}
