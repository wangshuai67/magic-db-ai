package com.magicsqlai.service.impl;

import com.magicsqlai.common.BusinessException;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.CsvSource;
import org.junit.jupiter.params.provider.ValueSource;

import java.lang.reflect.Method;
import java.util.List;

import static org.junit.jupiter.api.Assertions.*;

/**
 * 分页方言分支（buildPaginatedSql）、已有分页识别（hasExistingPagination）
 * 与 DELIMITER 方言识别（splitStatements）的单元测试。
 */
class SqlExecutorPaginationDialectTest {

    private SqlExecutorServiceImpl service;

    @BeforeEach
    void setUp() throws Exception {
        service = new SqlExecutorServiceImpl(null, null, null, null, null);
        setField("defaultMaxRows", 500);
        setField("hardMaxRows", 2000);
    }

    // ── buildPaginatedSql：方言分支 ─────────────────────────────────────────

    @Test
    void informix_usesSkipFirstAfterSelect() throws Exception {
        String sql = invokeBuildPaginatedSql("SELECT * FROM users", "INFORMIX", 20, 10);
        assertEquals("SELECT SKIP 20 FIRST 10 * FROM users", sql);
    }

    @Test
    void gbase8s_usesSkipFirstAfterSelect() throws Exception {
        String sql = invokeBuildPaginatedSql("select id from t order by id", "GBASE8S", 5, 25);
        assertTrue(sql.startsWith("select SKIP 5 FIRST 25 "), sql);
        assertFalse(sql.contains("LIMIT"), sql);
    }

    @Test
    void informix_skipFirstNotAppendedAtTail() throws Exception {
        // Informix 的 SKIP/FIRST 在语句尾部是非法语法，必须注入 SELECT 之后
        String sql = invokeBuildPaginatedSql("SELECT a, b FROM t WHERE b > 1", "INFORMIX", 0, 50);
        assertEquals("SELECT SKIP 0 FIRST 50 a, b FROM t WHERE b > 1", sql);
    }

    @Test
    void hive_offsetZero_appendsLimitOnly() throws Exception {
        String sql = invokeBuildPaginatedSql("SELECT * FROM t", "HIVE", 0, 10);
        assertEquals("SELECT * FROM t LIMIT 10", sql);
    }

    @Test
    void hive_positiveOffset_throwsExplicitError() throws Exception {
        Exception ex = assertThrows(Exception.class,
                () -> invokeBuildPaginatedSql("SELECT * FROM t", "HIVE", 10, 10));
        Throwable cause = ex.getCause() != null ? ex.getCause() : ex;
        assertInstanceOf(BusinessException.class, cause);
        assertTrue(cause.getMessage().contains("Hive"), cause.getMessage());
    }

    @ParameterizedTest
    @ValueSource(strings = {"CASSANDRA", "SCYLLADB"})
    void cassandraFamily_offsetZero_appendsLimitOnly(String dbType) throws Exception {
        assertEquals("SELECT * FROM t LIMIT 10",
                invokeBuildPaginatedSql("SELECT * FROM t", dbType, 0, 10));
    }

    @ParameterizedTest
    @ValueSource(strings = {"CASSANDRA", "SCYLLADB"})
    void cassandraFamily_positiveOffset_throwsExplicitError(String dbType) {
        BusinessException error = assertThrows(BusinessException.class,
                () -> invokeBuildPaginatedSql("SELECT * FROM t", dbType, 10, 10));
        assertTrue(error.getMessage().contains("不支持 OFFSET"), error.getMessage());
    }

    @Test
    void spark_usesLimitThenOffset() throws Exception {
        assertEquals("SELECT * FROM t LIMIT 10 OFFSET 20",
                invokeBuildPaginatedSql("SELECT * FROM t", "SPARK", 20, 10));
    }

    @Test
    void manticore_usesOffsetCountLimit() throws Exception {
        assertEquals("SELECT * FROM t LIMIT 20, 10",
                invokeBuildPaginatedSql("SELECT * FROM t", "MANTICORE", 20, 10));
    }

    @Test
    void mysql_keepsLimitOffset() throws Exception {
        assertEquals("SELECT * FROM t LIMIT 10 OFFSET 20",
                invokeBuildPaginatedSql("SELECT * FROM t", "MYSQL", 20, 10));
    }

    @Test
    void sqlserver_keepsOffsetFetch() throws Exception {
        String sql = invokeBuildPaginatedSql("SELECT * FROM t ORDER BY id", "SQLSERVER", 20, 10);
        assertTrue(sql.endsWith("OFFSET 20 ROWS FETCH NEXT 10 ROWS ONLY"), sql);
    }

    @Test
    void oracle_offsetZero_usesRownumWrap() throws Exception {
        // Oracle 11g 无 OFFSET/FETCH（12c+ 才有）：首页走 ROWNUM 简单包装
        assertEquals("SELECT * FROM (SELECT * FROM t) WHERE ROWNUM <= 10",
                invokeBuildPaginatedSql("SELECT * FROM t", "ORACLE", 0, 10));
    }

    @Test
    void oracle_positiveOffset_usesRownumDoubleWrap() throws Exception {
        String rn = SqlExecutorServiceImpl.ROWNUM_PAGE_ALIAS;
        assertEquals("SELECT * FROM (SELECT p0_.*, ROWNUM " + rn + " FROM (SELECT * FROM t) p0_"
                        + " WHERE ROWNUM <= 30) WHERE " + rn + " > 20",
                invokeBuildPaginatedSql("SELECT * FROM t", "ORACLE", 20, 10));
    }

    @ParameterizedTest
    @ValueSource(strings = {"DM", "OCEANBASE_ORACLE"})
    void oracleFamily_usesRownumWrap(String dbType) throws Exception {
        String sql = invokeBuildPaginatedSql("SELECT * FROM t", dbType, 20, 10);
        assertTrue(sql.contains("ROWNUM"), sql);
        assertFalse(sql.contains("FETCH FIRST"), dbType + " 不应再生成 12c+ 语法: " + sql);
    }

    @Test
    void oracle_generatedPageSqlNotMisreadAsPrePaginated() throws Exception {
        // 防回归：ROWNUM 包装结果若再进 hasExistingPagination 不应被当成"已有分页"而跳过包装
        String paged = invokeBuildPaginatedSql("SELECT * FROM t", "ORACLE", 0, 10);
        assertFalse(invokeHasExistingPagination(paged), paged);
    }

    @Test
    void db2_keepsFetchFirst() throws Exception {
        assertEquals("SELECT * FROM t OFFSET 20 ROWS FETCH FIRST 10 ROWS ONLY",
                invokeBuildPaginatedSql("SELECT * FROM t", "DB2", 20, 10));
    }

    // ── hasExistingPagination：字面量/注释剥离 + TOP 识别 ────────────────────

    @Test
    void existingPagination_limitDetected() throws Exception {
        assertTrue(invokeHasExistingPagination("SELECT * FROM t LIMIT 100"));
        assertTrue(invokeHasExistingPagination("SELECT * FROM t LIMIT 100 OFFSET 5"));
        assertTrue(invokeHasExistingPagination("SELECT * FROM t OFFSET 5 ROWS FETCH FIRST 10 ROWS ONLY"));
    }

    @Test
    void existingPagination_limitInSingleQuoteLiteral_notDetected() throws Exception {
        assertFalse(invokeHasExistingPagination("SELECT * FROM t WHERE remark = 'limit 100'"));
    }

    @Test
    void existingPagination_offsetInDoubleQuoteLiteral_notDetected() throws Exception {
        assertFalse(invokeHasExistingPagination("SELECT * FROM t WHERE remark = \"offset 5\""));
    }

    @Test
    void existingPagination_limitInBacktickIdentifier_notDetected() throws Exception {
        assertFalse(invokeHasExistingPagination("SELECT `limit 100` FROM t"));
    }

    @Test
    void existingPagination_keywordsInComments_notDetected() throws Exception {
        assertFalse(invokeHasExistingPagination("SELECT * FROM t -- limit 100"));
        assertFalse(invokeHasExistingPagination("SELECT * FROM t /* offset 5 fetch first 10 rows only */"));
    }

    @Test
    void existingPagination_topN_detected() throws Exception {
        assertTrue(invokeHasExistingPagination("SELECT TOP 10 * FROM users"));
        assertTrue(invokeHasExistingPagination("select top (10) id from users"));
    }

    @Test
    void existingPagination_topInsideLiteral_notDetected() throws Exception {
        assertFalse(invokeHasExistingPagination("SELECT * FROM t WHERE remark = 'SELECT TOP 10 * FROM x'"));
    }

    @Test
    void existingPagination_limitInsideSubquery_notDetected() throws Exception {
        // 子查询里的 LIMIT 不代表顶层已分页
        assertFalse(invokeHasExistingPagination("SELECT * FROM (SELECT * FROM t LIMIT 10) x"));
    }

    @Test
    void existingPagination_plainSelect_notDetected() throws Exception {
        assertFalse(invokeHasExistingPagination("SELECT * FROM t WHERE id = 1"));
    }

    // ── splitStatements：DELIMITER 方言识别 ─────────────────────────────────

    @ParameterizedTest
    @ValueSource(strings = {"MYSQL", "MARIADB", "TIDB", "OCEANBASE"})
    void splitStatements_delimiterDialects_useMySqlDelimiterSplit(String dbType) throws Exception {
        String script = """
                DELIMITER //
                CREATE PROCEDURE p() BEGIN SELECT 1; END //
                DELIMITER ;
                SELECT 2;
                """;
        List<String> stmts = invokeSplitStatements(dbType, script);
        assertEquals(2, stmts.size(), dbType + " 应走 splitMySqlByDelimiter: " + stmts);
        assertTrue(stmts.get(0).contains("CREATE PROCEDURE"), stmts.get(0));
        assertTrue(stmts.get(1).contains("SELECT 2"), stmts.get(1));
    }

    @Test
    void splitStatements_postgres_ignoresDelimiterDirective() throws Exception {
        // 非 MySQL 系方言不识别 DELIMITER，按分号拆分
        List<String> stmts = invokeSplitStatements("POSTGRESQL", "SELECT 1; SELECT 2");
        assertEquals(List.of("SELECT 1", "SELECT 2"), stmts);
    }

    // ── helpers ─────────────────────────────────────────────────────────────

    private String invokeBuildPaginatedSql(String baseSql, String dbType, int offset, int limit) throws Exception {
        Method m = SqlExecutorServiceImpl.class.getDeclaredMethod(
                "buildPaginatedSql", String.class, String.class, int.class, int.class);
        m.setAccessible(true);
        try {
            return (String) m.invoke(service, baseSql, dbType, offset, limit);
        } catch (java.lang.reflect.InvocationTargetException e) {
            if (e.getCause() instanceof RuntimeException re) throw re;
            throw e;
        }
    }

    private boolean invokeHasExistingPagination(String sql) throws Exception {
        Method m = SqlExecutorServiceImpl.class.getDeclaredMethod("hasExistingPagination", String.class);
        m.setAccessible(true);
        return (boolean) m.invoke(service, sql);
    }

    // ==== Oracle 分页行号别名不应出现在结果网格 ====

    /**
     * 回归：Oracle offset > 0 时分页包装多投影一列 ROWNUM，它会随 ResultSetMetaData 进结果网格，
     * 用户翻到第二页就多出个 PRN_ 列。别名带 magic_exec_ 前缀避免撞业务真列，
     * 取数后由 isPaginationAliasColumn 剔掉。
     */
    @Test
    void isPaginationAliasColumn_recognizesAliasIgnoringCase() {
        assertTrue(SqlExecutorServiceImpl.isPaginationAliasColumn(
                SqlExecutorServiceImpl.ROWNUM_PAGE_ALIAS.toUpperCase()));
        assertTrue(SqlExecutorServiceImpl.isPaginationAliasColumn(
                SqlExecutorServiceImpl.ROWNUM_PAGE_ALIAS.toLowerCase()));
    }

    @Test
    void isPaginationAliasColumn_doesNotMatchBusinessColumns() {
        assertFalse(SqlExecutorServiceImpl.isPaginationAliasColumn("PRN_"));
        assertFalse(SqlExecutorServiceImpl.isPaginationAliasColumn("ROWNUM"));
        assertFalse(SqlExecutorServiceImpl.isPaginationAliasColumn("RN_"));
    }

    @Test
    void isPaginationAliasColumn_toleratesNull() {
        assertFalse(SqlExecutorServiceImpl.isPaginationAliasColumn(null));
    }

    @SuppressWarnings("unchecked")
    private List<String> invokeSplitStatements(String dbType, String sql) throws Exception {
        Method m = SqlExecutorServiceImpl.class.getDeclaredMethod("splitStatements", String.class, String.class);
        m.setAccessible(true);
        return (List<String>) m.invoke(service, dbType, sql);
    }

    private void setField(String name, int value) throws Exception {
        java.lang.reflect.Field f = SqlExecutorServiceImpl.class.getDeclaredField(name);
        f.setAccessible(true);
        f.set(service, value);
    }
}
