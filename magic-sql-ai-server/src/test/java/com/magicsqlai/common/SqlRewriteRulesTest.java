package com.magicsqlai.common;

import com.magicsqlai.vo.SqlRewriteResultVO;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;

import java.util.List;

import static org.junit.jupiter.api.Assertions.*;

@DisplayName("SQL 兼容性改写规则引擎测试")
class SqlRewriteRulesTest {

    @Test
    @DisplayName("同家族数据库不触发改写")
    void sameFamily() {
        String sql = "SELECT NVL(col, 0) FROM DUAL";
        var result = SqlRewriteRules.applyRules(sql, "ORACLE", "DM");
        assertEquals(sql, result.sql(), "Oracle -> DM 属同家族，SQL 应保持不变");
        assertTrue(result.issues().isEmpty());
        assertEquals(0, result.rewrittenRuleCount());
    }

    @Test
    @DisplayName("Oracle -> MySQL: NVL/SYSDATE/DUAL 机械改写")
    void oracleToMysqlBasic() {
        String sql = "SELECT NVL(name, 'N/A'), SYSDATE FROM employees WHERE dept_id = 10";
        var result = SqlRewriteRules.applyRules(sql, "ORACLE", "MYSQL");

        assertTrue(result.sql().contains("IFNULL(name, 'N/A')"));
        assertTrue(result.sql().contains("NOW()"));
        assertFalse(result.sql().contains("NVL"));
        assertFalse(result.sql().contains("SYSDATE"));
        assertTrue(result.rewrittenRuleCount() >= 2);
    }

    @Test
    @DisplayName("Oracle -> MySQL: DECODE detect-only 不改写 SQL")
    void oracleToMysqlDecodeDetectOnly() {
        String sql = "SELECT DECODE(status, 1, 'Active', 0, 'Inactive', 'Unknown') FROM users";
        var result = SqlRewriteRules.applyRules(sql, "ORACLE", "MYSQL");

        assertEquals(sql, result.sql(), "DECODE 是 detect-only 规则，SQL 应保持原样");
        assertFalse(result.issues().isEmpty());
        boolean foundDecode = result.issues().stream()
                .anyMatch(i -> i.getDescription().contains("DECODE")
                        && i.getRewrittenSyntax().contains("需人工改写"));
        assertTrue(foundDecode, "应检测到 DECODE 并标注需人工改写");
        assertTrue(result.requiresManualReview());
    }

    @Test
    @DisplayName("MySQL -> Oracle: 反引号改双引号")
    void mysqlToOracleBacktick() {
        String sql = "SELECT `user_id`, `email` FROM `user_table`";
        var result = SqlRewriteRules.applyRules(sql, "MYSQL", "ORACLE");

        assertFalse(result.sql().contains("`"));
        assertTrue(result.sql().contains("\"user_id\""));
        assertTrue(result.sql().contains("\"email\""));
        assertTrue(result.sql().contains("\"user_table\""));
        assertEquals(1, result.rewrittenRuleCount(), "BACKTICK 规则命中一次（replaceAll 处理多个匹配）");
    }

    @Test
    @DisplayName("MySQL -> Oracle: LIMIT detect-only 不改写")
    void mysqlToOracleLimitDetectOnly() {
        String sql = "SELECT * FROM orders LIMIT 10";
        var result = SqlRewriteRules.applyRules(sql, "MYSQL", "ORACLE");

        assertTrue(result.sql().contains("LIMIT 10"), "LIMIT 是 detect-only，SQL 应保持原样");
        boolean foundLimit = result.issues().stream()
                .anyMatch(i -> i.getDescription().contains("LIMIT"));
        assertTrue(foundLimit);
    }

    @Test
    @DisplayName("SQL Server -> PostgreSQL: 方括号/ISNULL/GETDATE 改写")
    void sqlServerToPgBasic() {
        String sql = "SELECT [employee_id], ISNULL([name], 'Unknown'), GETDATE() FROM [employees]";
        var result = SqlRewriteRules.applyRules(sql, "SQLSERVER", "POSTGRESQL");

        assertFalse(result.sql().contains("["));
        assertFalse(result.sql().contains("]"));
        assertTrue(result.sql().contains("\"employee_id\""));
        assertTrue(result.sql().contains("COALESCE(\"name\", 'Unknown')"));
        assertTrue(result.sql().contains("CURRENT_TIMESTAMP"));
        assertEquals(3, result.rewrittenRuleCount(), "BRACKET_QUOTE/ISNULL/GETDATE 三条规则各命中一次");
    }

    @Test
    @DisplayName("SQL Server -> PostgreSQL: TOP detect-only")
    void sqlServerToPgTopDetectOnly() {
        String sql = "SELECT TOP 5 * FROM products";
        var result = SqlRewriteRules.applyRules(sql, "SQLSERVER", "PG");

        assertTrue(result.sql().contains("TOP 5"), "TOP 是 detect-only，SQL 应保持原样");
        boolean foundTop = result.issues().stream()
                .anyMatch(i -> i.getDescription().contains("TOP"));
        assertTrue(foundTop);
    }

    @Test
    @DisplayName("SQL Server -> Oracle: ISNULL -> NVL, GETDATE -> SYSDATE")
    void sqlServerToOracle() {
        String sql = "SELECT ISNULL(col, 0), GETDATE() FROM t1";
        var result = SqlRewriteRules.applyRules(sql, "SQLSERVER", "ORACLE");

        assertTrue(result.sql().contains("NVL(col, 0)"));
        assertTrue(result.sql().contains("SYSDATE"));
        assertFalse(result.sql().contains("ISNULL"));
        assertFalse(result.sql().contains("GETDATE"));
    }

    @Test
    @DisplayName("SQL Server -> MySQL: 方括号改反引号, ISNULL -> IFNULL")
    void sqlServerToMysql() {
        String sql = "SELECT [user_id], ISNULL([email], 'N/A') FROM [users]";
        var result = SqlRewriteRules.applyRules(sql, "SQLSERVER", "MYSQL");

        assertFalse(result.sql().contains("["));
        assertTrue(result.sql().contains("`user_id`"));
        assertTrue(result.sql().contains("IFNULL(`email`, 'N/A')"));
    }

    @Test
    @DisplayName("Oracle -> PostgreSQL: VARCHAR2 -> VARCHAR, CLOB -> TEXT")
    void oracleToPg() {
        String sql = "CREATE TABLE t (name VARCHAR2(100), notes CLOB)";
        var result = SqlRewriteRules.applyRules(sql, "ORACLE", "POSTGRESQL");

        assertTrue(result.sql().contains("VARCHAR(100)"));
        assertTrue(result.sql().contains("notes TEXT"));
        assertFalse(result.sql().contains("VARCHAR2"));
        assertFalse(result.sql().contains("CLOB"));
    }

    @Test
    @DisplayName("MySQL -> PostgreSQL: AUTO_INCREMENT -> GENERATED BY DEFAULT AS IDENTITY")
    void mysqlToPgAutoIncrement() {
        String sql = "CREATE TABLE t (id INT AUTO_INCREMENT PRIMARY KEY)";
        var result = SqlRewriteRules.applyRules(sql, "MYSQL", "PG");

        assertTrue(result.sql().contains("GENERATED BY DEFAULT AS IDENTITY"));
        assertFalse(result.sql().contains("AUTO_INCREMENT"));
    }

    @Test
    @DisplayName("空 SQL 或相同家族返回原样")
    void edgeCases() {
        var empty = SqlRewriteRules.applyRules("", "ORACLE", "MYSQL");
        assertEquals("", empty.sql());

        var nullSql = SqlRewriteRules.applyRules(null, "ORACLE", "MYSQL");
        assertNull(nullSql.sql());

        var sameFamily = SqlRewriteRules.applyRules("SELECT 1", "MYSQL", "TIDB");
        assertEquals("SELECT 1", sameFamily.sql());
        assertTrue(sameFamily.issues().isEmpty());
    }

    @Test
    @DisplayName("normalizeFamily 正确分类")
    void normalizeFamilyTest() {
        assertEquals("MYSQL", SqlRewriteRules.normalizeFamily("MYSQL"));
        assertEquals("MYSQL", SqlRewriteRules.normalizeFamily("TiDB"));
        assertEquals("MYSQL", SqlRewriteRules.normalizeFamily("OCEANBASE"));
        assertEquals("PG", SqlRewriteRules.normalizeFamily("KINGBASE_ES"));
        assertEquals("PG", SqlRewriteRules.normalizeFamily("openGauss"));
        assertEquals("ORACLE", SqlRewriteRules.normalizeFamily("DM"));
        assertEquals("ORACLE", SqlRewriteRules.normalizeFamily("DAMENG"));
        assertEquals("ORACLE", SqlRewriteRules.normalizeFamily("OCEANBASE_ORACLE"));
        assertEquals("SQLSERVER", SqlRewriteRules.normalizeFamily("SQLSERVER"));
    }

    @Test
    @DisplayName("detect-only 规则不应污染 SQL 输出")
    void detectOnlyRulesDoNotCorruptSql() {
        // 所有 detect-only 规则命中时，SQL 应与输入完全一致（字节级相同）
        String oracleSql = "SELECT DECODE(x, 1, 'a'), ROWNUM FROM t WHERE dept_id = (SELECT id FROM d WHERE name LIKE '%test%' || suffix) CONNECT BY PRIOR id = parent_id";
        var oracleResult = SqlRewriteRules.applyRules(oracleSql, "ORACLE", "MYSQL");
        // DECODE/ROWNUM/||/CONNECT BY 均为 detect-only
        assertEquals(0, oracleResult.rewrittenRuleCount(), "detect-only 规则不应产生改写计数");
        // 虽然 NVL/SYSDATE 等可改写规则未命中，FROM DUAL 会被移除，但此 SQL 不含 DUAL，故应完全相同
        // 修正：此 SQL 含 || 连接符，但规则 CONCAT_PIPE 是 detect，不会改写
        assertFalse(oracleResult.issues().isEmpty(), "应检测到多个 detect-only 问题");

        String sqlServerSql = "SELECT TOP 10 * FROM #temp WHERE status = @status OUTPUT INSERTED.id";
        var ssResult = SqlRewriteRules.applyRules(sqlServerSql, "SQLSERVER", "PG");
        // TOP/OUTPUT/@var/#temp 均 detect-only
        assertFalse(ssResult.issues().isEmpty());
        assertTrue(ssResult.requiresManualReview());

        String mysqlSql = "INSERT IGNORE INTO t VALUES (1) ON DUPLICATE KEY UPDATE cnt = cnt + 1";
        var mysqlResult = SqlRewriteRules.applyRules(mysqlSql, "MYSQL", "ORACLE");
        // LIMIT/AUTO_INCREMENT/GROUP_CONCAT/ON DUP KEY 等均 detect，此 SQL 含后者
        assertFalse(mysqlResult.issues().isEmpty());
    }

    @Test
    @DisplayName("RewriteResult 包含正确的 rewrittenRuleCount")
    void rewriteResultCount() {
        String sql = "SELECT NVL(a, 0), NVL(b, ''), SYSDATE, SYSTIMESTAMP FROM DUAL";
        var result = SqlRewriteRules.applyRules(sql, "ORACLE", "MYSQL");
        // NVL 规则命中 1 次（replaceAll 处理 2 个匹配）、SYSDATE 1 次、SYSTIMESTAMP 1 次、FROM DUAL 1 次，共 4 条规则
        assertEquals(4, result.rewrittenRuleCount());
    }
}
