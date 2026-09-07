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
    void exactNumericTypesUseSafeJsonStringsWhileOrdinaryNumbersKeepTheirTypes() throws Exception {
        assertEquals("12345678901234567890.123456789012345678",
                invokeSafeColumnValue(rsReturning(new java.math.BigDecimal("12345678901234567890.123456789012345678")), 1));
        assertEquals("1.230000000000000000",
                invokeSafeColumnValue(rsReturning(new java.math.BigDecimal("1.230000000000000000")), 1));
        assertEquals("1000", invokeSafeColumnValue(rsReturning(new java.math.BigDecimal("1E+3")), 1));
        assertEquals("123456789012345678901234567890",
                invokeSafeColumnValue(rsReturning(new java.math.BigInteger("123456789012345678901234567890")), 1));

        assertInstanceOf(Integer.class, invokeSafeColumnValue(rsReturning(7), 1));
        assertInstanceOf(Short.class, invokeSafeColumnValue(rsReturning((short) 8), 1));
        assertInstanceOf(Float.class, invokeSafeColumnValue(rsReturning(1.25f), 1));
        assertInstanceOf(Double.class, invokeSafeColumnValue(rsReturning(2.5d), 1));
    }

    @Test
    void sanitizeRowsUsesTheSameExactNumericBoundary() {
        java.util.Map<String, Object> row = new java.util.LinkedHashMap<>();
        row.put("amount", new java.math.BigDecimal("12345678901234567890.120000000000000000"));
        row.put("big_id", new java.math.BigInteger("123456789012345678901"));
        row.put("safe_long", 42L);
        row.put("unsafe_long", Long.MIN_VALUE);
        row.put("nil", null);

        SqlExecutorServiceImpl.sanitizeRows(java.util.List.of(row));

        assertEquals("12345678901234567890.120000000000000000", row.get("amount"));
        assertEquals("123456789012345678901", row.get("big_id"));
        assertEquals(42L, row.get("safe_long"));
        assertEquals(Long.toString(Long.MIN_VALUE), row.get("unsafe_long"));
        assertNull(row.get("nil"));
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
    void timestampWithMicrosPreservesSixDigits() throws Exception {
        java.sql.Timestamp ts = java.sql.Timestamp.valueOf("2026-09-12 13:45:57.123456");
        assertEquals("2026-09-12 13:45:57.123456", invokeSafeColumnValue(rsReturning(ts), 1));
    }

    @Test
    void sqlTimeUsesJdbc42LocalTimeWhenDriverCanPreserveMicros() throws Exception {
        ResultSet rs = rsReturning(java.sql.Time.valueOf("13:45:57"));
        java.sql.ResultSetMetaData meta = mock(java.sql.ResultSetMetaData.class);
        when(rs.getMetaData()).thenReturn(meta);
        when(meta.getColumnType(1)).thenReturn(java.sql.Types.TIME);
        when(rs.getObject(1, java.time.LocalTime.class))
                .thenReturn(java.time.LocalTime.parse("13:45:57.123456"));

        assertEquals("13:45:57.123456", invokeSafeColumnValue(rs, 1));
    }

    @Test
    void timestamptzUsesJdbc42OffsetWithoutChangingInstant() throws Exception {
        ResultSet rs = rsReturning(java.sql.Timestamp.valueOf("2026-09-12 13:45:57.123456"));
        java.sql.ResultSetMetaData meta = mock(java.sql.ResultSetMetaData.class);
        java.time.OffsetDateTime offset = java.time.OffsetDateTime.parse("2026-09-12T13:45:57.123456Z");
        when(rs.getMetaData()).thenReturn(meta);
        when(meta.getColumnType(1)).thenReturn(java.sql.Types.TIMESTAMP_WITH_TIMEZONE);
        when(rs.getObject(1, java.time.OffsetDateTime.class)).thenReturn(offset);

        String result = (String) invokeSafeColumnValue(rs, 1);
        assertEquals("2026-09-12 13:45:57.123456Z", result);
        assertEquals(offset.toInstant(), java.time.OffsetDateTime.parse(result.replace(' ', 'T')).toInstant());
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
    void offsetDateTime_preservesFractionAndOffset() throws Exception {
        java.time.OffsetDateTime odt = java.time.OffsetDateTime.parse("2026-08-04T10:30:00.123456+08:00");
        String result = (String) invokeSafeColumnValue(rsReturning(odt), 1);
        assertEquals("2026-08-04 10:30:00.123456+08:00", result);
        assertEquals(odt.toInstant(), java.time.OffsetDateTime.parse(result.replace(' ', 'T')).toInstant());
    }

    @Test
    void instant_usesStableUtcProtocol() throws Exception {
        java.time.Instant instant = java.time.Instant.parse("2026-08-04T02:30:00.123456Z");
        assertEquals("2026-08-04 02:30:00.123456Z", invokeSafeColumnValue(rsReturning(instant), 1));
    }

    @Test
    void zonedDateTime_preservesItsEffectiveOffset() throws Exception {
        java.time.ZonedDateTime zdt = java.time.ZonedDateTime.parse("2026-08-04T10:30:00.123456+08:00[Asia/Shanghai]");
        assertEquals("2026-08-04 10:30:00.123456+08:00", invokeSafeColumnValue(rsReturning(zdt), 1));
    }
}
