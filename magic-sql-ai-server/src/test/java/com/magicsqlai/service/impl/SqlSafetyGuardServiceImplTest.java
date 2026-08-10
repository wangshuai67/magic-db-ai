package com.magicsqlai.service.impl;

import com.magicsqlai.config.SqlSafetyConfig;
import com.magicsqlai.service.analyzer.DruidSqlAnalyzer;
import com.magicsqlai.vo.SqlSafetyCheckVO;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;

import static org.junit.jupiter.api.Assertions.*;

class SqlSafetyGuardServiceImplTest {

    private SqlSafetyGuardServiceImpl guard;
    private SqlSafetyConfig config;

    @BeforeEach
    void setUp() {
        config = new SqlSafetyConfig();
        config.setGuardEnabled(true);
        config.setReadOnlyDefault(true);
        guard = new SqlSafetyGuardServiceImpl(config, new DruidSqlAnalyzer());
    }

    @Test
    void emptySql_highRisk() {
        SqlSafetyCheckVO r = guard.inspect("");
        assertFalse(r.isSafe());
        assertEquals("HIGH", r.getRiskLevel());
    }

    @Test
    void nullSql_highRisk() {
        SqlSafetyCheckVO r = guard.inspect(null);
        assertFalse(r.isSafe());
        assertEquals("HIGH", r.getRiskLevel());
    }

    @Test
    void selectStatement_safe() {
        SqlSafetyCheckVO r = guard.inspect("SELECT * FROM users");
        assertTrue(r.isSafe());
        assertTrue(r.isReadOnly());
        assertEquals("LOW", r.getRiskLevel());
    }

    @Test
    void showCreateView_safe() {
        SqlSafetyCheckVO r = guard.inspect("SHOW CREATE VIEW my_view");
        assertTrue(r.isSafe());
        assertTrue(r.isReadOnly());
        assertEquals("LOW", r.getRiskLevel());
    }

    @Test
    void showTables_safe() {
        SqlSafetyCheckVO r = guard.inspect("SHOW TABLES");
        assertTrue(r.isSafe());
        assertTrue(r.isReadOnly());
    }

    @Test
    void describeTable_safe() {
        SqlSafetyCheckVO r = guard.inspect("DESCRIBE users");
        assertTrue(r.isSafe());
        assertTrue(r.isReadOnly());
    }

    @Test
    void descTable_safe() {
        SqlSafetyCheckVO r = guard.inspect("DESC users");
        assertTrue(r.isSafe());
        assertTrue(r.isReadOnly());
    }

    @Test
    void explainSelect_safe() {
        SqlSafetyCheckVO r = guard.inspect("EXPLAIN SELECT * FROM users");
        assertTrue(r.isSafe());
        assertTrue(r.isReadOnly());
    }

    @Test
    void withCte_safe() {
        SqlSafetyCheckVO r = guard.inspect("WITH cte AS (SELECT 1) SELECT * FROM cte");
        assertTrue(r.isSafe());
        assertTrue(r.isReadOnly());
    }

    @Test
    void useDatabase_safe() {
        SqlSafetyCheckVO r = guard.inspect("USE mydb");
        assertTrue(r.isSafe());
        assertTrue(r.isReadOnly());
    }

    @Test
    void setVariable_safe() {
        SqlSafetyCheckVO r = guard.inspect("SET search_path TO public");
        assertTrue(r.isSafe());
        assertTrue(r.isReadOnly());
    }

    @Test
    void dropStatement_highRisk() {
        SqlSafetyCheckVO r = guard.inspect("DROP TABLE users");
        assertFalse(r.isSafe());
        assertEquals("HIGH", r.getRiskLevel());
    }

    @Test
    void truncateStatement_highRisk() {
        SqlSafetyCheckVO r = guard.inspect("TRUNCATE TABLE orders");
        assertFalse(r.isSafe());
        assertEquals("HIGH", r.getRiskLevel());
    }

    @Test
    void alterStatement_writeInReadOnly() {
        SqlSafetyCheckVO r = guard.inspect("ALTER TABLE users ADD COLUMN age INT");
        assertFalse(r.isSafe());
        assertEquals("MEDIUM", r.getRiskLevel());
    }

    @Test
    void createTable_writeInReadOnly() {
        SqlSafetyCheckVO r = guard.inspect("CREATE TABLE test (id INT)");
        assertFalse(r.isSafe());
        assertEquals("MEDIUM", r.getRiskLevel());
    }

    @Test
    void callProcedure_highRiskEvenInReadOnly() {
        SqlSafetyCheckVO r = guard.inspect("CALL my_procedure()");
        assertFalse(r.isSafe());
        assertEquals("HIGH", r.getRiskLevel());
    }

    @Test
    void callProcedure_highRiskEvenWhenNotReadOnlyDefault() {
        config.setReadOnlyDefault(false);
        SqlSafetyCheckVO r = guard.inspect("CALL my_procedure()");
        assertFalse(r.isSafe());
        assertEquals("HIGH", r.getRiskLevel());
    }

    @Test
    void execStatement_highRisk() {
        SqlSafetyCheckVO r = guard.inspect("EXEC my_procedure");
        assertFalse(r.isSafe());
        assertEquals("HIGH", r.getRiskLevel());
    }

    @Test
    void executeStatement_highRisk() {
        SqlSafetyCheckVO r = guard.inspect("EXECUTE my_procedure");
        assertFalse(r.isSafe());
        assertEquals("HIGH", r.getRiskLevel());
    }

    @Test
    void callStatement_caseInsensitive_highRisk() {
        SqlSafetyCheckVO r = guard.inspect("call My_Procedure()");
        assertFalse(r.isSafe());
        assertEquals("HIGH", r.getRiskLevel());
    }

    @Test
    void insertInReadOnlyMode_blocked() {
        SqlSafetyCheckVO r = guard.inspect("INSERT INTO users VALUES (1, 'test')");
        assertFalse(r.isSafe());
        assertEquals("MEDIUM", r.getRiskLevel());
    }

    @Test
    void updateInReadOnlyMode_blocked() {
        SqlSafetyCheckVO r = guard.inspect("UPDATE users SET name='x' WHERE id=1");
        assertFalse(r.isSafe());
        assertEquals("MEDIUM", r.getRiskLevel());
    }

    @Test
    void deleteInReadOnlyMode_blocked() {
        SqlSafetyCheckVO r = guard.inspect("DELETE FROM users WHERE id=1");
        assertFalse(r.isSafe());
        assertEquals("MEDIUM", r.getRiskLevel());
    }

    @Test
    void unrecognizedStatement_passWithWarning() {
        SqlSafetyCheckVO r = guard.inspect("VACUUM ANALYZE");
        assertTrue(r.isSafe());
        assertEquals("MEDIUM", r.getRiskLevel());
    }

    @Test
    void insertAllowedWhenNotReadOnly() {
        config.setReadOnlyDefault(false);
        SqlSafetyCheckVO r = guard.inspect("INSERT INTO users VALUES (1, 'test')");
        assertTrue(r.isSafe());
        assertEquals("MEDIUM", r.getRiskLevel());
    }

    @Test
    void grantStatement_highRisk() {
        SqlSafetyCheckVO r = guard.inspect("GRANT ALL ON users TO admin");
        assertFalse(r.isSafe());
        assertEquals("HIGH", r.getRiskLevel());
    }

    @Test
    void dropView_highRisk() {
        SqlSafetyCheckVO r = guard.inspect("DROP VIEW my_view");
        assertFalse(r.isSafe());
        assertEquals("HIGH", r.getRiskLevel());
    }

    @Test
    void mixedCaseDrop_highRisk() {
        SqlSafetyCheckVO r = guard.inspect("DrOp TaBle users");
        assertFalse(r.isSafe());
        assertEquals("HIGH", r.getRiskLevel());
    }

    @Test
    void mixedCaseTruncate_highRisk() {
        SqlSafetyCheckVO r = guard.inspect("TrUnCaTe TABLE orders");
        assertFalse(r.isSafe());
        assertEquals("HIGH", r.getRiskLevel());
    }

    @Test
    void selectWithDangerousWordInStringLiteral_stillFlaggedByCurrentImplementation() {
        // 已知局限：DANGEROUS_PATTERN 仅做词边界匹配，不区分字符串字面量与真实关键字，
        // 因此字符串里出现 DROP 也会被判定为高危。这里记录当前实际行为，避免未来改动时误以为是回归。
        SqlSafetyCheckVO r = guard.inspect("SELECT * FROM logs WHERE msg = 'DROP the mic'");
        assertFalse(r.isSafe());
        assertEquals("HIGH", r.getRiskLevel());
    }
}
