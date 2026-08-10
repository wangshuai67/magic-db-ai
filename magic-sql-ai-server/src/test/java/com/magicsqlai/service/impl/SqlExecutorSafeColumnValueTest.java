package com.magicsqlai.service.impl;

import org.junit.jupiter.api.Test;

import java.lang.reflect.Method;
import java.sql.ResultSet;

import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.Mockito.*;

/**
 * safeColumnValue 序列化精度与格式：Long 超 2^53 转 String，
 * Timestamp/Date/Time 转固定格式字符串（前端网格与无主键全列匹配 WHERE 依赖）。
 */
class SqlExecutorSafeColumnValueTest {

    private Object invokeSafeColumnValue(ResultSet rs, int index) throws Exception {
        Method m = SqlExecutorServiceImpl.class.getDeclaredMethod("safeColumnValue", ResultSet.class, int.class);
        m.setAccessible(true);
        return m.invoke(null, rs, index);
    }

    private ResultSet rsReturning(Object value) throws Exception {
        ResultSet rs = mock(ResultSet.class);
        when(rs.getObject(1)).thenReturn(value);
        return rs;
    }

    @Test
    void longBeyondJsSafeInteger_convertedToString() throws Exception {
        Object v = invokeSafeColumnValue(rsReturning(9007199254740993L), 1); // 2^53 + 1
        assertInstanceOf(String.class, v);
        assertEquals("9007199254740993", v);
    }

    @Test
    void negativeLongBeyondJsSafeInteger_convertedToString() throws Exception {
        Object v = invokeSafeColumnValue(rsReturning(-9007199254740993L), 1);
        assertEquals("-9007199254740993", v);
    }

    @Test
    void longWithinJsSafeInteger_keptAsLong() throws Exception {
        Object v = invokeSafeColumnValue(rsReturning(9007199254740991L), 1); // 2^53 - 1
        assertInstanceOf(Long.class, v);
        assertEquals(9007199254740991L, v);
    }

    @Test
    void smallLong_keptAsLong() throws Exception {
        assertEquals(42L, invokeSafeColumnValue(rsReturning(42L), 1));
    }

    @Test
    void integerAndBigDecimal_untouched() throws Exception {
        assertEquals(7, invokeSafeColumnValue(rsReturning(7), 1));
        java.math.BigDecimal bd = new java.math.BigDecimal("12345678901234567890.5");
        assertEquals(bd, invokeSafeColumnValue(rsReturning(bd), 1));
    }

    @Test
    void timestampWithoutMillis_formattedAsDateTimeString() throws Exception {
        java.sql.Timestamp ts = java.sql.Timestamp.valueOf("2026-07-18 10:20:30");
        assertEquals("2026-07-18 10:20:30", invokeSafeColumnValue(rsReturning(ts), 1));
    }

    @Test
    void timestampWithMillis_appendsSss() throws Exception {
        java.sql.Timestamp ts = java.sql.Timestamp.valueOf("2026-07-18 10:20:30.123");
        assertEquals("2026-07-18 10:20:30.123", invokeSafeColumnValue(rsReturning(ts), 1));
    }

    @Test
    void sqlDate_formattedAsDateString() throws Exception {
        java.sql.Date d = java.sql.Date.valueOf("2026-07-18");
        assertEquals("2026-07-18", invokeSafeColumnValue(rsReturning(d), 1));
    }

    @Test
    void sqlTime_formattedAsTimeString() throws Exception {
        java.sql.Time t = java.sql.Time.valueOf("10:20:30");
        assertEquals("10:20:30", invokeSafeColumnValue(rsReturning(t), 1));
    }

    @Test
    void nullValue_returnsNull() throws Exception {
        assertNull(invokeSafeColumnValue(rsReturning(null), 1));
    }

    // ========== java.time.* 类型测试（MySQL Connector/J 8.x、ClickHouse JDBC 返回类型）==========

    @Test
    void localDateTime_formattedWithSpaceSeparator() throws Exception {
        // MySQL DATETIME 列通过 getObject() 返回 LocalDateTime
        java.time.LocalDateTime ldt = java.time.LocalDateTime.parse("2026-08-04T10:30:00");
        String result = (String) invokeSafeColumnValue(rsReturning(ldt), 1);
        assertEquals("2026-08-04 10:30:00", result);
        assertFalse(result.contains("T"), "不应包含 ISO 8601 的 T 分隔符");
    }

    @Test
    void localDateTimeWithMicros_preservesPrecision() throws Exception {
        // MySQL datetime(6) 场景：保留微秒精度
        java.time.LocalDateTime ldt = java.time.LocalDateTime.of(2026, 8, 4, 10, 30, 0, 123_456_000);
        assertEquals("2026-08-04 10:30:00.123456", invokeSafeColumnValue(rsReturning(ldt), 1));
    }

    @Test
    void localDateTimeWithMillis_trimsTrailingZeros() throws Exception {
        // 123 毫秒 = 123000000 纳秒，末尾零应被去除
        java.time.LocalDateTime ldt = java.time.LocalDateTime.of(2026, 8, 4, 10, 30, 0, 123_000_000);
        assertEquals("2026-08-04 10:30:00.123", invokeSafeColumnValue(rsReturning(ldt), 1));
    }

    @Test
    void localDate_formattedAsDateString() throws Exception {
        // ClickHouse Date 列返回 LocalDate
        java.time.LocalDate ld = java.time.LocalDate.parse("2026-08-04");
        assertEquals("2026-08-04", invokeSafeColumnValue(rsReturning(ld), 1));
    }

    @Test
    void localTime_formattedAsTimeString() throws Exception {
        java.time.LocalTime lt = java.time.LocalTime.parse("10:30:00");
        assertEquals("10:30:00", invokeSafeColumnValue(rsReturning(lt), 1));
    }

    @Test
    void localTimeWithMillis_includesFraction() throws Exception {
        java.time.LocalTime lt = java.time.LocalTime.parse("10:30:00.123");
        assertEquals("10:30:00.123", invokeSafeColumnValue(rsReturning(lt), 1));
    }

    @Test
    void offsetDateTime_convertsToLocalTime() throws Exception {
        // PostgreSQL timestamptz 可能返回 OffsetDateTime
        java.time.OffsetDateTime odt = java.time.OffsetDateTime.parse("2026-08-04T10:30:00+08:00");
        String result = (String) invokeSafeColumnValue(rsReturning(odt), 1);
        assertTrue(result.matches("\\d{4}-\\d{2}-\\d{2} \\d{2}:\\d{2}:\\d{2}"));
        assertFalse(result.contains("T"));
        assertFalse(result.contains("+"));
    }

    @Test
    void instant_convertsToSystemTimezone() throws Exception {
        java.time.Instant instant = java.time.Instant.parse("2026-08-04T02:30:00Z");
        String result = (String) invokeSafeColumnValue(rsReturning(instant), 1);
        assertTrue(result.matches("\\d{4}-\\d{2}-\\d{2} \\d{2}:\\d{2}:\\d{2}"));
        assertFalse(result.contains("T"));
        assertFalse(result.contains("Z"));
    }

    @Test
    void zonedDateTime_stripsTimezone() throws Exception {
        java.time.ZonedDateTime zdt = java.time.ZonedDateTime.parse("2026-08-04T10:30:00+08:00[Asia/Shanghai]");
        String result = (String) invokeSafeColumnValue(rsReturning(zdt), 1);
        assertTrue(result.startsWith("2026-08-04 10:30:00"));
        assertFalse(result.contains("Asia"));
        assertFalse(result.contains("+"));
    }
}
