package com.magicsqlai.service.impl;

import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.SingleConnectionDataSource;

import java.lang.reflect.Constructor;
import java.lang.reflect.Field;
import java.lang.reflect.Method;
import java.util.List;
import java.util.Map;

import static org.junit.jupiter.api.Assertions.*;

/**
 * Phase 2：分页结果的总行数状态（totalRows / totalState）。
 *
 * <p>核心不变量：{@code totalRows == 0} 表示"确实是空表"，永远不能用来表示"还不知道总数"，
 * 后者必须是 {@code null} + {@code unknown}。默认路径不再同步跑 COUNT，只在
 * 「这一页没装满」这种能免费得到精确总数的情况下才填 exact。
 */
class SqlExecutorPaginationTotalTest {

    private SqlExecutorServiceImpl service;
    private JdbcTemplate jdbc;

    @BeforeEach
    void setUp() throws Exception {
        service = new SqlExecutorServiceImpl(null, null, null, null, null);
        setField("defaultMaxRows", 500);
        setField("hardMaxRows", 2000);

        SingleConnectionDataSource dataSource = new SingleConnectionDataSource(
                "jdbc:h2:mem:page_total_" + System.nanoTime() + ";DB_CLOSE_DELAY=-1", "sa", "", true);
        jdbc = new JdbcTemplate(dataSource);
        jdbc.execute("CREATE TABLE items (id INT PRIMARY KEY, name VARCHAR(32))");
    }

    private void seed(int rows) {
        for (int i = 1; i <= rows; i++) {
            jdbc.update("INSERT INTO items (id, name) VALUES (?, ?)", i, "row-" + i);
        }
    }

    // ── 标准 SELECT：装满的页 → 总数未知 ──────────────────────────────────────────

    @Test
    void standardSelect_fullPage_leavesTotalUnknownInsteadOfZero() throws Exception {
        seed(25);

        Object page = invokePaginated("SELECT * FROM items ORDER BY id", 0, 10, false);

        assertEquals(10, data(page).size(), "第一页应取满 limit 行");
        assertNull(totalRows(page), "装满的页无法免费得知总数，必须留 null 而不是 0");
        assertEquals("unknown", totalState(page));
    }

    @Test
    void standardSelect_fullPage_doesNotRunCountByDefault() throws Exception {
        seed(25);

        // 默认路径不跑 COUNT：把 COUNT 包装会用到的语法弄成必然失败也不影响取页。
        // 这里用行为断言代替 SQL 计数——总数为 null 就说明没跑过任何统计。
        Object page = invokePaginated("SELECT * FROM items ORDER BY id", 10, 10, false);

        assertEquals(10, data(page).size());
        assertNull(totalRows(page), "默认不做同步 COUNT");
        assertEquals("unknown", totalState(page));
    }

    // ── 标准 SELECT：没装满的页 → 免费拿到精确总数 ───────────────────────────────

    @Test
    void standardSelect_partialFirstPage_derivesExactTotalWithoutCount() throws Exception {
        seed(7);

        Object page = invokePaginated("SELECT * FROM items ORDER BY id", 0, 10, false);

        assertEquals(7, data(page).size());
        assertEquals(7L, totalRows(page), "这一页没装满，说明后面没有更多行，总数就是 offset + 本页行数");
        assertEquals("exact", totalState(page));
    }

    @Test
    void standardSelect_partialLaterPage_derivesExactTotalFromOffset() throws Exception {
        seed(25);

        Object page = invokePaginated("SELECT * FROM items ORDER BY id", 20, 10, false);

        assertEquals(5, data(page).size());
        assertEquals(25L, totalRows(page), "offset(20) + 本页 5 行 = 25");
        assertEquals("exact", totalState(page));
    }

    @Test
    void standardSelect_emptyTable_reportsExactZeroNotUnknown() throws Exception {
        Object page = invokePaginated("SELECT * FROM items ORDER BY id", 0, 10, false);

        assertTrue(data(page).isEmpty());
        assertEquals(0L, totalRows(page), "空表的总数是确定的 0");
        assertEquals("exact", totalState(page), "0 是确定事实，不是 unknown");
    }

    @Test
    void standardSelect_offsetBeyondEnd_reportsExactTotalAtOffset() throws Exception {
        seed(5);

        Object page = invokePaginated("SELECT * FROM items ORDER BY id", 40, 10, false);

        assertTrue(data(page).isEmpty());
        assertEquals(40L, totalRows(page), "越界页返回 offset 本身，状态仍是确定的");
        assertEquals("exact", totalState(page));
    }

    // ── includeTotal=true：调用方显式要求同步统计 ────────────────────────────────

    @Test
    void standardSelect_includeTotal_runsSyncCountAndReturnsExact() throws Exception {
        seed(25);

        Object page = invokePaginated("SELECT * FROM items ORDER BY id", 0, 10, true);

        assertEquals(10, data(page).size(), "同步统计不改变这一页的行数");
        assertEquals(25L, totalRows(page), "includeTotal=true 时同步 COUNT 出真实总数");
        assertEquals("exact", totalState(page));
    }

    @Test
    void standardSelect_includeTotal_onEmptyTableStillReportsZeroExact() throws Exception {
        Object page = invokePaginated("SELECT * FROM items ORDER BY id", 0, 10, true);

        assertEquals(0L, totalRows(page));
        assertEquals("exact", totalState(page));
    }

    // ── 已在内存里的三条分支：总数就是结果集大小 ────────────────────────────────

    @Test
    void nonSubquerySql_usesInMemorySizeAsExactTotal() throws Exception {
        seed(3);

        // SHOW/DESCRIBE/EXPLAIN 不能包子查询，整个结果集已在内存，总数即其大小。
        Object page = invokePaginated("SHOW TABLES", 0, 10, false);

        assertNotNull(totalRows(page));
        assertEquals("exact", totalState(page));
        assertEquals(data(page).size(), totalRows(page).intValue(),
                "结果集全在内存里时，总数与本页行数一致");
    }

    @Test
    void scalarSelectWithoutFrom_reportsExactSingleRow() throws Exception {
        Object page = invokePaginated("SELECT 1", 0, 10, false);

        assertEquals(1, data(page).size());
        assertEquals(1L, totalRows(page));
        assertEquals("exact", totalState(page));
    }

    @Test
    void sqlWithExistingPagination_countsWhatItActuallyReturned() throws Exception {
        seed(25);

        // SQL 自带 LIMIT → 不再套一层分页，返回的行数就是全部
        Object page = invokePaginated("SELECT * FROM items ORDER BY id LIMIT 6", 0, 10, false);

        assertEquals(6, data(page).size());
        assertEquals(6L, totalRows(page), "自带分页时总数是它实际返回的行数");
        assertEquals("exact", totalState(page));
    }

    @Test
    void sqlWithExistingPagination_truncatedByHardMaxRowsIsEstimated() throws Exception {
        seed(30);
        setField("hardMaxRows", 10);

        // hardMaxRows 截断意味着后面还有行，总数只能是"至少这么多"
        Object page = invokePaginated("SELECT * FROM items ORDER BY id LIMIT 25", 0, 10, false);

        assertEquals(10L, totalRows(page));
        assertEquals("estimated", totalState(page), "被 hardMaxRows 截断时总数只是下限");
    }

    // ── buildPageMessage：三种文案 ───────────────────────────────────────────────

    @Test
    void buildPageMessage_unknownTotalDoesNotClaimZeroOrNull() throws Exception {
        String msg = invokeBuildPageMessage(rowsOf(10), null, "unknown");

        assertEquals("Query succeeded, loaded 10 rows, total unknown", msg);
        assertFalse(msg.contains("total 0"), "未知总数不能写成 total 0");
        assertFalse(msg.contains("null"), "未知总数不能把 null 写进文案");
    }

    @Test
    void buildPageMessage_estimatedTotalSaysAtLeast() throws Exception {
        assertEquals("Query succeeded, total at least 100000 rows",
                invokeBuildPageMessage(rowsOf(10), 100000L, "estimated"));
    }

    @Test
    void buildPageMessage_exactTotalStatesTheNumber() throws Exception {
        assertEquals("Query succeeded, total 25 rows",
                invokeBuildPageMessage(rowsOf(10), 25L, "exact"));
        assertEquals("Query succeeded, total 0 rows",
                invokeBuildPageMessage(List.of(), 0L, "exact"));
    }

    // ── reflection helpers ─────────────────────────────────────────────────────

    /** 调 executePaginatedQuery(jdbc, dbType, sql, offset, limit, ExecutionOptions.NONE, includeTotal)。 */
    private Object invokePaginated(String sql, int offset, int limit, boolean includeTotal) throws Exception {
        Class<?> optionsClass = optionsClass();
        Method m = SqlExecutorServiceImpl.class.getDeclaredMethod(
                "executePaginatedQuery", JdbcTemplate.class, String.class, String.class,
                int.class, int.class, optionsClass, boolean.class);
        m.setAccessible(true);
        return m.invoke(service, jdbc, "H2", sql, offset, limit, executionOptionsNone(), includeTotal);
    }

    private String invokeBuildPageMessage(List<Map<String, Object>> rows, Long totalRows, String totalState)
            throws Exception {
        Class<?> pageClass = Class.forName(
                "com.magicsqlai.service.impl.SqlExecutorServiceImpl$PaginatedQueryResult");
        Constructor<?> ctor = pageClass.getDeclaredConstructors()[0];
        ctor.setAccessible(true);
        Object page = ctor.newInstance(List.of("id"), rows, totalRows, totalState);

        Method m = SqlExecutorServiceImpl.class.getDeclaredMethod("buildPageMessage", pageClass);
        m.setAccessible(true);
        return (String) m.invoke(null, page);
    }

    private static Class<?> optionsClass() throws Exception {
        return Class.forName("com.magicsqlai.service.impl.SqlExecutorServiceImpl$ExecutionOptions");
    }

    private static Object executionOptionsNone() throws Exception {
        Field f = optionsClass().getDeclaredField("NONE");
        f.setAccessible(true);
        return f.get(null);
    }

    @SuppressWarnings("unchecked")
    private static List<Map<String, Object>> data(Object page) throws Exception {
        return (List<Map<String, Object>>) accessor(page, "data");
    }

    private static Long totalRows(Object page) throws Exception {
        return (Long) accessor(page, "totalRows");
    }

    private static String totalState(Object page) throws Exception {
        return (String) accessor(page, "totalState");
    }

    private static Object accessor(Object page, String name) throws Exception {
        Method m = page.getClass().getDeclaredMethod(name);
        m.setAccessible(true);
        return m.invoke(page);
    }

    private static List<Map<String, Object>> rowsOf(int count) {
        return java.util.stream.IntStream.range(0, count)
                .<Map<String, Object>>mapToObj(i -> Map.of("id", i))
                .toList();
    }

    private void setField(String name, int value) throws Exception {
        Field f = SqlExecutorServiceImpl.class.getDeclaredField(name);
        f.setAccessible(true);
        f.set(service, value);
    }
}
