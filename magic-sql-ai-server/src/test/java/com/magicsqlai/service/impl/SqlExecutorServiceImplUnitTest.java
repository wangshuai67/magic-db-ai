package com.magicsqlai.service.impl;

import com.magicsqlai.dto.SqlExecuteDTO;
import com.magicsqlai.vo.SqlBatchItemVO;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.CsvSource;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.DriverManagerDataSource;
import org.springframework.jdbc.datasource.SingleConnectionDataSource;

import java.lang.reflect.Method;
import java.util.List;

import static org.junit.jupiter.api.Assertions.*;

class SqlExecutorServiceImplUnitTest {

    private SqlExecutorServiceImpl service;

    @BeforeEach
    void setUp() throws Exception {
        service = new SqlExecutorServiceImpl(null, null, null, null, null);
        setField("defaultMaxRows", 500);
        setField("hardMaxRows", 2000);
    }

    // ── detectSqlType ──────────────────────────────────────────────────────────

    @ParameterizedTest
    @CsvSource({
        "SELECT * FROM t,                    QUERY",
        "  select id from users,             QUERY",
        "SHOW TABLES,                        QUERY",
        "DESCRIBE foo,                       QUERY",
        "EXPLAIN SELECT 1,                   QUERY",
        "WITH cte AS (SELECT 1) SELECT *,    QUERY",
        "INSERT INTO t VALUES (1),           INSERT",
        "UPDATE t SET a=1,                   UPDATE",
        "DELETE FROM t WHERE id=1,           DELETE",
        "CREATE TABLE t (id INT),            DDL",
        "ALTER TABLE t ADD COLUMN x INT,     DDL",
        "DROP TABLE t,                       DDL",
        "TRUNCATE TABLE t,                   DDL",
        "CALL my_proc(),                     OTHER",
    })
    void detectSqlType(String sql, String expected) throws Exception {
        assertEquals(expected, invokeDetectSqlType(sql.trim()));
    }

    // ── splitBySemicolon ───────────────────────────────────────────────────────

    @Test
    void splitBySemicolon_singleStatement() throws Exception {
        List<String> result = invokeSplitBySemicolon("SELECT 1");
        assertEquals(List.of("SELECT 1"), result);
    }

    @Test
    void splitBySemicolon_multipleStatements() throws Exception {
        List<String> result = invokeSplitBySemicolon("SELECT 1; SELECT 2; SELECT 3");
        assertEquals(3, result.size());
    }

    @Test
    void splitBySemicolon_semicolonInsideQuotesIsIgnored() throws Exception {
        List<String> result = invokeSplitBySemicolon("SELECT 'a;b' FROM t");
        assertEquals(List.of("SELECT 'a;b' FROM t"), result);
    }

    @Test
    void splitBySemicolon_emptyInput() throws Exception {
        List<String> result = invokeSplitBySemicolon("");
        assertTrue(result.isEmpty());
    }

    @Test
    void splitBySemicolon_dollarQuotedBodyIsNotSplitOnInnerSemicolons() throws Exception {
        // PG 函数体用 $$ 美元引用,内部的 ; 不能被当作语句分隔符切碎
        String fn = "CREATE FUNCTION f() RETURNS int AS $$ BEGIN a := 1; RETURN a; END; $$ LANGUAGE plpgsql";
        List<String> result = invokeSplitBySemicolon(fn + "; SELECT 2");
        assertEquals(2, result.size());
        assertEquals(fn, result.get(0));
        assertEquals("SELECT 2", result.get(1));
    }

    @Test
    void splitBySemicolon_taggedDollarQuoteIsRespected() throws Exception {
        // 带标签的美元引用 $body$ …; … $body$ 同样整体保留
        String sql = "SELECT $body$ x; y $body$ AS c; SELECT 9";
        List<String> result = invokeSplitBySemicolon(sql);
        assertEquals(2, result.size());
        assertEquals("SELECT $body$ x; y $body$ AS c", result.get(0));
        assertEquals("SELECT 9", result.get(1));
    }

    // ── splitMySqlByDelimiter ──────────────────────────────────────────────────

    @Test
    void splitMySqlByDelimiter_customDelimiter() throws Exception {
        String sql = """
                DELIMITER //
                CREATE PROCEDURE p() BEGIN SELECT 1; END //
                DELIMITER ;
                SELECT 2;
                """;
        List<String> result = invokeSplitMySqlByDelimiter(sql);
        assertEquals(2, result.size());
        assertTrue(result.get(0).contains("CREATE PROCEDURE"));
        assertTrue(result.get(1).contains("SELECT 2"));
    }

    // ── resolveMaxRows ─────────────────────────────────────────────────────────

    @Test
    void resolveMaxRows_nullUsesDefault() throws Exception {
        com.magicsqlai.dto.SqlExecuteDTO dto = new com.magicsqlai.dto.SqlExecuteDTO();
        dto.setMaxRows(null);
        assertEquals(500, invokeResolveMaxRows(dto));
    }

    @Test
    void resolveMaxRows_zeroUsesDefault() throws Exception {
        com.magicsqlai.dto.SqlExecuteDTO dto = new com.magicsqlai.dto.SqlExecuteDTO();
        dto.setMaxRows(0);
        assertEquals(500, invokeResolveMaxRows(dto));
    }

    @Test
    void resolveMaxRows_clampsToHardMax() throws Exception {
        com.magicsqlai.dto.SqlExecuteDTO dto = new com.magicsqlai.dto.SqlExecuteDTO();
        dto.setMaxRows(9999);
        assertEquals(2000, invokeResolveMaxRows(dto));
    }

    @Test
    void resolveMaxRows_respectsValidValue() throws Exception {
        com.magicsqlai.dto.SqlExecuteDTO dto = new com.magicsqlai.dto.SqlExecuteDTO();
        dto.setMaxRows(100);
        assertEquals(100, invokeResolveMaxRows(dto));
    }

    @Test
    void executeBatch_transactionalStopsAndRollsBackOnError() throws Exception {
        DriverManagerDataSource dataSource = new DriverManagerDataSource("jdbc:h2:mem:batch_tx_" + System.nanoTime() + ";MODE=MYSQL", "sa", "");
        JdbcTemplate jdbc = new JdbcTemplate(dataSource);
        SqlExecuteDTO dto = new SqlExecuteDTO();
        List<String> statements = List.of(
                "CREATE TABLE batch_tx_ok (id INT)",
                "CREATE TABLE batch_tx_ok (id INT)",
                "CREATE TABLE batch_tx_after_error (id INT)"
        );

        Object stats = invokeExecuteBatch(jdbc, dto, statements, true, true);
        @SuppressWarnings("unchecked")
        List<SqlBatchItemVO> items = (List<SqlBatchItemVO>) stats.getClass().getDeclaredMethod("items").invoke(stats);
        boolean hasErrors = (boolean) stats.getClass().getDeclaredMethod("hasErrors").invoke(stats);

        assertTrue(hasErrors);
        assertEquals(2, items.size());
        assertTrue(Boolean.TRUE.equals(items.get(0).getSuccess()));
        assertFalse(Boolean.TRUE.equals(items.get(1).getSuccess()));
        Integer tableCount = jdbc.queryForObject(
                "SELECT COUNT(*) FROM INFORMATION_SCHEMA.TABLES WHERE TABLE_NAME IN ('BATCH_TX_OK', 'BATCH_TX_AFTER_ERROR')",
                Integer.class
        );
        assertEquals(0, tableCount);
    }

    /**
     * 多语句执行里的 SELECT 必须按 dto.limit 装载行数。
     *
     * 背景：前端 WorkbenchView.runSql 只发 limit，不发 maxRows。批量分支原来调 resolveMaxRows，
     * 它只看 maxRows，于是对前端请求恒等于 defaultMaxRows —— 用户把「结果行数上限」调到 5000，
     * 多语句脚本里的每条 SELECT 仍然只回 500 行，且没有任何提示。
     * 这里把 defaultMaxRows 压到 2，limit 给 5：走 resolveMaxRows 会得到 2 行，走 resolvePageLimit 才是 5 行。
     */
    @Test
    void executeBatch_queryHonoursLimitNotOnlyMaxRows() throws Exception {
        setField("defaultMaxRows", 2);
        DriverManagerDataSource dataSource = new DriverManagerDataSource(
                "jdbc:h2:mem:batch_limit_" + System.nanoTime() + ";MODE=MYSQL;DB_CLOSE_DELAY=-1", "sa", "");
        JdbcTemplate jdbc = new JdbcTemplate(dataSource);
        jdbc.execute("CREATE TABLE batch_limit_rows (id INT)");
        for (int i = 1; i <= 10; i++) {
            jdbc.update("INSERT INTO batch_limit_rows VALUES (?)", i);
        }

        SqlExecuteDTO dto = new SqlExecuteDTO();
        dto.setLimit(5);

        List<SqlBatchItemVO> items = batchItems(
                invokeExecuteBatch(jdbc, dto, List.of("SELECT * FROM batch_limit_rows ORDER BY id"), true, false));

        assertEquals(1, items.size());
        SqlBatchItemVO item = items.get(0);
        assertTrue(Boolean.TRUE.equals(item.getSuccess()), () -> "执行失败: " + item.getMessage());
        assertEquals(5, item.getData().size(),
                "批量分支应按 limit 装载，得到 " + item.getData().size() + " 行说明又走回只看 maxRows 的 resolveMaxRows");
        assertEquals(5, item.getMaxRows());
        assertTrue(Boolean.TRUE.equals(item.getTruncated()), "10 行只取 5 行，应标记 truncated 供前端提示");
    }

    /** limit 缺省时仍回落 maxRows，再回落 defaultMaxRows —— 老调用方（不发 limit）行为不变。 */
    @Test
    void executeBatch_queryFallsBackToMaxRowsWhenLimitAbsent() throws Exception {
        setField("defaultMaxRows", 2);
        DriverManagerDataSource dataSource = new DriverManagerDataSource(
                "jdbc:h2:mem:batch_fallback_" + System.nanoTime() + ";MODE=MYSQL;DB_CLOSE_DELAY=-1", "sa", "");
        JdbcTemplate jdbc = new JdbcTemplate(dataSource);
        jdbc.execute("CREATE TABLE batch_fallback_rows (id INT)");
        for (int i = 1; i <= 10; i++) {
            jdbc.update("INSERT INTO batch_fallback_rows VALUES (?)", i);
        }

        SqlExecuteDTO withMaxRows = new SqlExecuteDTO();
        withMaxRows.setMaxRows(4);
        assertEquals(4, batchItems(invokeExecuteBatch(
                jdbc, withMaxRows, List.of("SELECT * FROM batch_fallback_rows ORDER BY id"), true, false))
                .get(0).getData().size());

        SqlExecuteDTO bare = new SqlExecuteDTO();
        assertEquals(2, batchItems(invokeExecuteBatch(
                jdbc, bare, List.of("SELECT * FROM batch_fallback_rows ORDER BY id"), true, false))
                .get(0).getData().size(), "都不给时应落到 defaultMaxRows");
    }

    // ── helpers ────────────────────────────────────────────────────────────────

    @Test
    void switchSchema_h2UsesSetSchemaAndCreatesTableInSelectedSchema() throws Exception {
        SingleConnectionDataSource dataSource = new SingleConnectionDataSource(
                "jdbc:h2:mem:switch_schema_" + System.nanoTime() + ";DB_CLOSE_DELAY=-1", "sa", "", true);
        JdbcTemplate jdbc = new JdbcTemplate(dataSource);
        jdbc.execute("CREATE SCHEMA \"APP_SCHEMA\"");

        invokeSwitchSchema(jdbc, "H2", "APP_SCHEMA");
        jdbc.execute("CREATE TABLE schema_switch_probe (id INT)");

        assertEquals("APP_SCHEMA", jdbc.queryForObject("SELECT CURRENT_SCHEMA", String.class));
        assertEquals(1, jdbc.queryForObject(
                "SELECT COUNT(*) FROM INFORMATION_SCHEMA.TABLES WHERE TABLE_SCHEMA = 'APP_SCHEMA' AND TABLE_NAME = 'SCHEMA_SWITCH_PROBE'",
                Integer.class));
    }

    @Test
    void switchDatabase_h2UsesDatabaseNameAsSchemaFallback() throws Exception {
        SingleConnectionDataSource dataSource = new SingleConnectionDataSource(
                "jdbc:h2:mem:switch_database_" + System.nanoTime() + ";DB_CLOSE_DELAY=-1", "sa", "", true);
        JdbcTemplate jdbc = new JdbcTemplate(dataSource);
        jdbc.execute("CREATE SCHEMA \"FALLBACK_SCHEMA\"");

        invokeSwitchDatabase(jdbc, "H2", "FALLBACK_SCHEMA", null);

        assertEquals("FALLBACK_SCHEMA", jdbc.queryForObject("SELECT CURRENT_SCHEMA", String.class));
    }

    @SuppressWarnings("unchecked")
    private List<SqlBatchItemVO> batchItems(Object stats) throws Exception {
        return (List<SqlBatchItemVO>) stats.getClass().getDeclaredMethod("items").invoke(stats);
    }

    private String invokeDetectSqlType(String sql) throws Exception {
        Method m = SqlExecutorServiceImpl.class.getDeclaredMethod("detectSqlType", String.class);
        m.setAccessible(true);
        return (String) m.invoke(service, sql);
    }

    // Phase 3：切分逻辑已抽到 SqlScriptSplitter，这里改为经 splitStatements(dbType, sql) 委托入口验证
    // 端到端行为（更细粒度的切分单测见 SqlScriptSplitterTest）。
    private List<String> invokeSplitBySemicolon(String sql) throws Exception {
        // 非 MySQL/Oracle/SQLServer 方言 → 走通用分号+引号+dollar-quote 扫描（等价旧 splitBySemicolon）
        return invokeSplitStatements("POSTGRESQL", sql);
    }

    private List<String> invokeSplitMySqlByDelimiter(String sql) throws Exception {
        // MySQL + DELIMITER 指令 → 走 DELIMITER 切分分支
        return invokeSplitStatements("MYSQL", sql);
    }

    @SuppressWarnings("unchecked")
    private List<String> invokeSplitStatements(String dbType, String sql) throws Exception {
        Method m = SqlExecutorServiceImpl.class.getDeclaredMethod("splitStatements", String.class, String.class);
        m.setAccessible(true);
        return (List<String>) m.invoke(service, dbType, sql);
    }

    private int invokeResolveMaxRows(com.magicsqlai.dto.SqlExecuteDTO dto) throws Exception {
        Method m = SqlExecutorServiceImpl.class.getDeclaredMethod("resolveMaxRows", com.magicsqlai.dto.SqlExecuteDTO.class);
        m.setAccessible(true);
        return (int) m.invoke(service, dto);
    }

    private Object invokeExecuteBatch(JdbcTemplate jdbc, SqlExecuteDTO dto, List<String> statements, boolean stopOnError, boolean transactional) throws Exception {
        Method m = SqlExecutorServiceImpl.class.getDeclaredMethod("executeBatch", JdbcTemplate.class, SqlExecuteDTO.class, List.class, boolean.class, boolean.class);
        m.setAccessible(true);
        return m.invoke(service, jdbc, dto, statements, stopOnError, transactional);
    }

    private void invokeSwitchSchema(JdbcTemplate jdbc, String dbType, String schemaName) throws Exception {
        Method m = SqlExecutorServiceImpl.class.getDeclaredMethod(
                "switchSchema", JdbcTemplate.class, String.class, String.class);
        m.setAccessible(true);
        m.invoke(service, jdbc, dbType, schemaName);
    }

    private void invokeSwitchDatabase(
            JdbcTemplate jdbc,
            String dbType,
            String databaseName,
            String schemaName
    ) throws Exception {
        Method m = SqlExecutorServiceImpl.class.getDeclaredMethod(
                "switchDatabase", JdbcTemplate.class, String.class, String.class, String.class);
        m.setAccessible(true);
        m.invoke(service, jdbc, dbType, databaseName, schemaName);
    }

    private void setField(String name, int value) throws Exception {
        java.lang.reflect.Field f = SqlExecutorServiceImpl.class.getDeclaredField(name);
        f.setAccessible(true);
        f.set(service, value);
    }
}
