package com.magicsqlai.service.impl;

import com.magicsqlai.config.SqlSafetyConfig;
import com.magicsqlai.service.analyzer.DruidSqlAnalyzer;
import com.magicsqlai.vo.SqlSafetyCheckVO;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;

import static org.junit.jupiter.api.Assertions.*;

/**
 * 安全守卫新增分支：WITH 绕过（CTE 之后的顶层写动词）、
 * BACKUP/RESTORE/SHUTDOWN/KILL/FLUSH 高危识别、RENAME TABLE 写识别、
 * 未识别语句放行但不得标 LOW。
 */
class SqlSafetyGuardServiceImplWithBypassTest {

    private SqlSafetyGuardServiceImpl guard;
    private SqlSafetyConfig config;

    @BeforeEach
    void setUp() {
        config = new SqlSafetyConfig();
        config.setGuardEnabled(true);
        config.setReadOnlyDefault(true);
        guard = new SqlSafetyGuardServiceImpl(config, new DruidSqlAnalyzer());
    }

    // ── WITH 之后的顶层写动词（只读模式下拦截） ─────────────────────────────

    @Test
    void withCteDelete_blockedInReadOnly() {
        SqlSafetyCheckVO r = guard.inspect("WITH x AS (SELECT * FROM users) DELETE FROM users WHERE id IN (SELECT id FROM x)");
        assertFalse(r.isSafe());
        assertFalse(r.isReadOnly());
        assertEquals("MEDIUM", r.getRiskLevel());
    }

    @Test
    void withCteUpdate_blockedInReadOnly() {
        SqlSafetyCheckVO r = guard.inspect("WITH x AS (SELECT 1 AS a) UPDATE t SET c = 1");
        assertFalse(r.isSafe());
        assertEquals("MEDIUM", r.getRiskLevel());
    }

    @Test
    void withCteInsert_blockedInReadOnly() {
        SqlSafetyCheckVO r = guard.inspect("WITH x AS (SELECT * FROM a) INSERT INTO b SELECT * FROM x");
        assertFalse(r.isSafe());
        assertEquals("MEDIUM", r.getRiskLevel());
    }

    @Test
    void withCteMerge_blockedInReadOnly() {
        SqlSafetyCheckVO r = guard.inspect("WITH x AS (SELECT 1 AS a) MERGE INTO t USING x ON t.id = x.a WHEN MATCHED THEN DELETE");
        assertFalse(r.isSafe());
        assertEquals("MEDIUM", r.getRiskLevel());
    }

    @Test
    void withMultipleCtesThenDelete_blockedInReadOnly() {
        SqlSafetyCheckVO r = guard.inspect(
                "WITH a AS (SELECT 1 AS v), b AS (SELECT v FROM a) DELETE FROM t WHERE id = 1");
        assertFalse(r.isSafe());
        assertEquals("MEDIUM", r.getRiskLevel());
    }

    @Test
    void withRecursiveCteDelete_blockedInReadOnly() {
        SqlSafetyCheckVO r = guard.inspect(
                "WITH RECURSIVE seq(n) AS (SELECT 1 UNION ALL SELECT n + 1 FROM seq WHERE n < 3) DELETE FROM t WHERE id = 1");
        assertFalse(r.isSafe());
        assertEquals("MEDIUM", r.getRiskLevel());
    }

    @Test
    void withCteDelete_allowedWhenNotReadOnlyDefault() {
        config.setReadOnlyDefault(false);
        SqlSafetyCheckVO r = guard.inspect("WITH x AS (SELECT 1 AS a) DELETE FROM t WHERE id = 1");
        assertTrue(r.isSafe());
        assertEquals("MEDIUM", r.getRiskLevel(), "写操作放行但风险等级不得为 LOW");
        assertFalse(r.isReadOnly());
    }

    @Test
    void withCteSelect_stillReadOnlyLow() {
        SqlSafetyCheckVO r = guard.inspect("WITH cte AS (SELECT 1) SELECT * FROM cte");
        assertTrue(r.isSafe());
        assertTrue(r.isReadOnly());
        assertEquals("LOW", r.getRiskLevel());
    }

    @Test
    void withCteColumnListThenSelect_stillReadOnlyLow() {
        SqlSafetyCheckVO r = guard.inspect("WITH cte(a, b) AS (SELECT 1, 2) SELECT a FROM cte");
        assertTrue(r.isSafe());
        assertEquals("LOW", r.getRiskLevel());
    }

    @Test
    void withUnparseableCte_passedButNotLow() {
        // CTE 结构无法解析：维持放行，但风险等级不得标 LOW，需提示人工确认
        SqlSafetyCheckVO r = guard.inspect("WITH x AS SELECT 1");
        assertTrue(r.isSafe());
        assertEquals("MEDIUM", r.getRiskLevel());
        assertTrue(r.getReason().contains("人工确认"), r.getReason());
    }

    // ── 新增高危关键词 ──────────────────────────────────────────────────────

    @Test
    void backupDatabase_highRisk() {
        SqlSafetyCheckVO r = guard.inspect("BACKUP DATABASE mydb TO DISK = '/tmp/x.bak'");
        assertFalse(r.isSafe());
        assertEquals("HIGH", r.getRiskLevel());
    }

    @Test
    void restoreDatabase_highRisk() {
        SqlSafetyCheckVO r = guard.inspect("RESTORE DATABASE mydb FROM DISK = '/tmp/x.bak'");
        assertFalse(r.isSafe());
        assertEquals("HIGH", r.getRiskLevel());
    }

    @Test
    void shutdown_highRisk() {
        SqlSafetyCheckVO r = guard.inspect("SHUTDOWN");
        assertFalse(r.isSafe());
        assertEquals("HIGH", r.getRiskLevel());
    }

    @Test
    void killSession_highRisk() {
        SqlSafetyCheckVO r = guard.inspect("KILL 123");
        assertFalse(r.isSafe());
        assertEquals("HIGH", r.getRiskLevel());
    }

    @Test
    void flushTables_highRisk() {
        SqlSafetyCheckVO r = guard.inspect("FLUSH TABLES");
        assertFalse(r.isSafe());
        assertEquals("HIGH", r.getRiskLevel());
    }

    // ── RENAME TABLE 写识别 ─────────────────────────────────────────────────

    @Test
    void renameTable_blockedInReadOnly() {
        SqlSafetyCheckVO r = guard.inspect("RENAME TABLE old_t TO new_t");
        assertFalse(r.isSafe());
        assertEquals("MEDIUM", r.getRiskLevel());
    }

    @Test
    void renameTable_allowedWhenNotReadOnlyDefault() {
        config.setReadOnlyDefault(false);
        SqlSafetyCheckVO r = guard.inspect("RENAME TABLE old_t TO new_t");
        assertTrue(r.isSafe());
        assertEquals("MEDIUM", r.getRiskLevel());
    }

    // ── 未识别语句：放行但不得 LOW ──────────────────────────────────────────

    @Test
    void unrecognizedStatement_mediumNotLow() {
        SqlSafetyCheckVO r = guard.inspect("VACUUM ANALYZE");
        assertTrue(r.isSafe());
        assertEquals("MEDIUM", r.getRiskLevel());
        assertTrue(r.getReason().contains("人工确认"), r.getReason());
    }

    // ── extractVerbAfterCtes 解析器本身 ────────────────────────────────────

    @Test
    void extractVerbAfterCtes_basicCases() {
        assertEquals("SELECT", SqlSafetyGuardServiceImpl.extractVerbAfterCtes("WITH x AS (SELECT 1) SELECT * FROM x"));
        assertEquals("DELETE", SqlSafetyGuardServiceImpl.extractVerbAfterCtes("WITH x AS (SELECT 1) DELETE FROM t"));
        assertEquals("UPDATE", SqlSafetyGuardServiceImpl.extractVerbAfterCtes("with x as (select 'a)b' ) update t set c=1"));
        assertNull(SqlSafetyGuardServiceImpl.extractVerbAfterCtes("SELECT * FROM t"));
        assertNull(SqlSafetyGuardServiceImpl.extractVerbAfterCtes("WITH x AS SELECT 1"));
    }
}
