package com.magicsqlai.service.impl;

import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.DriverManagerDataSource;

import java.lang.reflect.Method;
import java.util.List;
import java.util.Map;

import static org.junit.jupiter.api.Assertions.*;

/**
 * 内存分页（用户 SQL 自带分页子句时的翻页、int 溢出防护）与
 * COUNT 失败回退上限（countRowsWithCap）的 H2 集成测试。
 */
class SqlExecutorInMemoryPaginationTest {

    private SqlExecutorServiceImpl service;
    private JdbcTemplate jdbc;

    @BeforeEach
    void setUp() throws Exception {
        service = new SqlExecutorServiceImpl(null, null, null, null, null);
        setField("defaultMaxRows", 500);
        setField("hardMaxRows", 2000);
        DriverManagerDataSource ds = new DriverManagerDataSource(
                "jdbc:h2:mem:pagination_" + System.nanoTime() + ";DB_CLOSE_DELAY=-1", "sa", "");
        jdbc = new JdbcTemplate(ds);
        jdbc.execute("CREATE TABLE t (id INT PRIMARY KEY, name VARCHAR(50))");
        for (int i = 1; i <= 10; i++) {
            jdbc.update("INSERT INTO t VALUES (?, ?)", i, "n" + i);
        }
    }

    // ── 用户 SQL 自带分页：内存切片保证翻页生效（修复前第 2 页与第 1 页数据相同） ──

    @Test
    @SuppressWarnings("unchecked")
    void userSqlWithLimit_page2ReturnsDifferentRows() throws Exception {
        String sql = "SELECT * FROM t ORDER BY id LIMIT 6";
        Object page1 = invokeExecutePaginatedQuery(jdbc, "H2", sql, 0, 3);
        Object page2 = invokeExecutePaginatedQuery(jdbc, "H2", sql, 3, 3);

        List<Map<String, Object>> rows1 = (List<Map<String, Object>>) page1.getClass().getDeclaredMethod("data").invoke(page1);
        List<Map<String, Object>> rows2 = (List<Map<String, Object>>) page2.getClass().getDeclaredMethod("data").invoke(page2);
        long total1 = (long) page1.getClass().getDeclaredMethod("totalRows").invoke(page1);

        assertEquals(3, rows1.size());
        assertEquals(3, rows2.size());
        assertEquals(1, ((Number) rows1.get(0).get("ID")).intValue());
        assertEquals(4, ((Number) rows2.get(0).get("ID")).intValue(), "第 2 页应切到第 4 行开始");
        // totalRows 取切片前实际获取行数（LIMIT 6 → 6）
        assertEquals(6, total1);
    }

    @Test
    @SuppressWarnings("unchecked")
    void userSqlWithLimit_offsetBeyondRows_returnsEmptyPage() throws Exception {
        Object page = invokeExecutePaginatedQuery(jdbc, "H2",
                "SELECT * FROM t ORDER BY id LIMIT 6", 100, 10);
        List<Map<String, Object>> rows = (List<Map<String, Object>>) page.getClass().getDeclaredMethod("data").invoke(page);
        long total = (long) page.getClass().getDeclaredMethod("totalRows").invoke(page);
        assertTrue(rows.isEmpty(), "offset 超过实际行数应返回空页而不是异常");
        assertEquals(6, total);
    }

    @Test
    @SuppressWarnings("unchecked")
    void userSqlWithLimit_maxIntOffset_noOverflowEmptyPage() throws Exception {
        // 修复前 offset + limit int 溢出为负，可能抛出越界异常或返回错误切片
        Object page = invokeExecutePaginatedQuery(jdbc, "H2",
                "SELECT * FROM t ORDER BY id LIMIT 6", Integer.MAX_VALUE, 10);
        List<Map<String, Object>> rows = (List<Map<String, Object>>) page.getClass().getDeclaredMethod("data").invoke(page);
        assertTrue(rows.isEmpty());
    }

    // ── countRowsWithCap：COUNT 失败回退带上限 ──────────────────────────────

    @Test
    void countRowsWithCap_countsAllWhenBelowCap() throws Exception {
        long n = invokeCountRowsWithCap(jdbc, "SELECT * FROM t", 100000);
        assertEquals(10, n);
    }

    @Test
    void countRowsWithCap_returnsCapWhenExceeding() throws Exception {
        long n = invokeCountRowsWithCap(jdbc, "SELECT * FROM t", 3);
        assertEquals(3, n, "超出上限应按上限值返回");
    }

    // ── helpers ─────────────────────────────────────────────────────────────

    private Object invokeExecutePaginatedQuery(JdbcTemplate jdbc, String dbType, String sql,
                                               int offset, int limit) throws Exception {
        Method m = SqlExecutorServiceImpl.class.getDeclaredMethod("executePaginatedQuery",
                JdbcTemplate.class, String.class, String.class, int.class, int.class);
        m.setAccessible(true);
        return m.invoke(service, jdbc, dbType, sql, offset, limit);
    }

    private long invokeCountRowsWithCap(JdbcTemplate jdbc, String sql, int maxRows) throws Exception {
        Method m = SqlExecutorServiceImpl.class.getDeclaredMethod("countRowsWithCap",
                JdbcTemplate.class, String.class, int.class);
        m.setAccessible(true);
        return (long) m.invoke(null, jdbc, sql, maxRows);
    }

    private void setField(String name, int value) throws Exception {
        java.lang.reflect.Field f = SqlExecutorServiceImpl.class.getDeclaredField(name);
        f.setAccessible(true);
        f.set(service, value);
    }
}
