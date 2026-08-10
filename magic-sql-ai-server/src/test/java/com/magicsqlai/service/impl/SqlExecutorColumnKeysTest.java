package com.magicsqlai.service.impl;

import org.junit.jupiter.api.Test;

import java.sql.ResultSetMetaData;
import java.sql.SQLException;
import java.util.List;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertTrue;
import static org.mockito.ArgumentMatchers.anyInt;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;

/**
 * 覆盖 buildColumnKeys：结果集列名必须非空、唯一。
 *
 * 回归背景：
 * - SELECT '' / SELECT 1 AS " " 在 MySQL 下列标签为空，getColumnName 也为空，
 *   旧逻辑把空串/null 塞进 LinkedHashMap，Jackson 抛 "Null key for a Map not allowed in JSON"，
 *   请求 500，用户只看到"系统暂时无法完成该操作，请稍后重试。"
 * - SELECT 1, 1 / SELECT 1 AS x, 2 AS x 列名重复，同名 key 互相覆盖，
 *   前端第一列会显示最后一列的值（静默错数据）。
 */
class SqlExecutorColumnKeysTest {

    @Test
    void fillsSyntheticNameForNullLabel() throws SQLException {
        ResultSetMetaData meta = meta(new String[]{null}, new String[]{null});

        assertEquals(List.of("column_1"), SqlExecutorServiceImpl.buildColumnKeys(meta));
    }

    @Test
    void fillsSyntheticNameForEmptyLabel() throws SQLException {
        // SELECT '' —— 标签为空串
        ResultSetMetaData meta = meta(new String[]{""}, new String[]{""});

        assertEquals(List.of("column_1"), SqlExecutorServiceImpl.buildColumnKeys(meta));
    }

    @Test
    void fillsSyntheticNameForBlankLabel() throws SQLException {
        // SELECT 1 AS " " —— 标签是纯空格
        ResultSetMetaData meta = meta(new String[]{"   "}, new String[]{"   "});

        assertEquals(List.of("column_1"), SqlExecutorServiceImpl.buildColumnKeys(meta));
    }

    @Test
    void fallsBackToColumnNameWhenLabelBlank() throws SQLException {
        ResultSetMetaData meta = meta(new String[]{""}, new String[]{"real_name"});

        assertEquals(List.of("real_name"), SqlExecutorServiceImpl.buildColumnKeys(meta));
    }

    @Test
    void keepsMixedBlankAndNamedColumnsPositional() throws SQLException {
        // SELECT '普通字符串', '单引号''转义', ''
        ResultSetMetaData meta = meta(
                new String[]{"普通字符串", "单引号'转义", ""},
                new String[]{"普通字符串", "单引号'转义", ""});

        assertEquals(List.of("普通字符串", "单引号'转义", "column_3"),
                SqlExecutorServiceImpl.buildColumnKeys(meta));
    }

    @Test
    void deduplicatesIdenticalLabels() throws SQLException {
        // SELECT 1, 1
        ResultSetMetaData meta = meta(new String[]{"1", "1"}, new String[]{"1", "1"});

        List<String> keys = SqlExecutorServiceImpl.buildColumnKeys(meta);

        assertEquals(2, keys.size());
        assertEquals("1", keys.get(0));
        assertEquals("1_2", keys.get(1));
        assertEquals(2, keys.stream().distinct().count());
    }

    @Test
    void deduplicatesIdenticalAliases() throws SQLException {
        // SELECT 1 AS x, 2 AS x —— 旧逻辑下第一列会显示第二列的值
        ResultSetMetaData meta = meta(new String[]{"x", "x"}, new String[]{"x", "x"});

        assertEquals(List.of("x", "x_2"), SqlExecutorServiceImpl.buildColumnKeys(meta));
    }

    @Test
    void deduplicatesTripleCollisionAndPreCollidingSuffix() throws SQLException {
        // 三列同名 + 已存在的 x_2 字面列名，去重后仍必须全局唯一
        ResultSetMetaData meta = meta(
                new String[]{"x", "x", "x_2", "x"},
                new String[]{"x", "x", "x_2", "x"});

        List<String> keys = SqlExecutorServiceImpl.buildColumnKeys(meta);

        assertEquals(4, keys.size());
        assertEquals("x", keys.get(0));
        assertEquals(4, keys.stream().distinct().count(), "去重后列名必须全局唯一: " + keys);
        assertTrue(keys.stream().noneMatch(k -> k == null || k.isBlank()));
    }

    @Test
    void deduplicatesBlankColumnsAgainstEachOther() throws SQLException {
        // SELECT '', '' —— 两列都补 column_N，且不能撞在一起
        ResultSetMetaData meta = meta(new String[]{"", ""}, new String[]{null, null});

        assertEquals(List.of("column_1", "column_2"), SqlExecutorServiceImpl.buildColumnKeys(meta));
    }

    @Test
    void keepsNormalColumnsUntouched() throws SQLException {
        ResultSetMetaData meta = meta(
                new String[]{"id", "order_no", "total_amount"},
                new String[]{"id", "order_no", "total_amount"});

        assertEquals(List.of("id", "order_no", "total_amount"),
                SqlExecutorServiceImpl.buildColumnKeys(meta));
    }

    private static ResultSetMetaData meta(String[] labels, String[] names) throws SQLException {
        ResultSetMetaData meta = mock(ResultSetMetaData.class);
        when(meta.getColumnCount()).thenReturn(labels.length);
        when(meta.getColumnLabel(anyInt())).thenAnswer(inv -> labels[(Integer) inv.getArgument(0) - 1]);
        when(meta.getColumnName(anyInt())).thenAnswer(inv -> names[(Integer) inv.getArgument(0) - 1]);
        return meta;
    }
}
