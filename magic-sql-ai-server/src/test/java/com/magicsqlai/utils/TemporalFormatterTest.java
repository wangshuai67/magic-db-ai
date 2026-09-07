package com.magicsqlai.utils;

import org.junit.jupiter.api.Test;

import java.sql.Timestamp;
import java.time.*;

import static org.junit.jupiter.api.Assertions.*;

class TemporalFormatterTest {

    @Test
    void testFormatLocalDateTime() {
        LocalDateTime ldt = LocalDateTime.parse("2026-08-04T10:30:00.123456");
        assertEquals("2026-08-04 10:30:00.123456", TemporalFormatter.format(ldt));
    }

    @Test
    void testFormatLocalDateTimeWithZeroFraction() {
        LocalDateTime ldt = LocalDateTime.parse("2026-08-04T10:30:00");
        assertEquals("2026-08-04 10:30:00", TemporalFormatter.format(ldt));
    }

    @Test
    void testFormatLocalDateTimeWithMillis() {
        LocalDateTime ldt = LocalDateTime.parse("2026-08-04T10:30:00.123");
        assertEquals("2026-08-04 10:30:00.123", TemporalFormatter.format(ldt));
    }

    @Test
    void testFormatLocalDateTimeWithTrailingZeros() {
        // 123000000 纳秒 = 123 毫秒，末尾零应该被去除
        LocalDateTime ldt = LocalDateTime.of(2026, 8, 4, 10, 30, 0, 123_000_000);
        assertEquals("2026-08-04 10:30:00.123", TemporalFormatter.format(ldt));
    }

    @Test
    void testFormatLocalDateTimeWithMicros() {
        // MySQL datetime(6) 场景：123456 微秒
        LocalDateTime ldt = LocalDateTime.of(2026, 8, 4, 10, 30, 0, 123_456_000);
        assertEquals("2026-08-04 10:30:00.123456", TemporalFormatter.format(ldt));
    }

    @Test
    void testFormatLocalDateTimeWithNanos() {
        // 完整 9 位纳秒
        LocalDateTime ldt = LocalDateTime.of(2026, 8, 4, 10, 30, 0, 123_456_789);
        assertEquals("2026-08-04 10:30:00.123456789", TemporalFormatter.format(ldt));
    }

    @Test
    void testFormatLocalDate() {
        LocalDate ld = LocalDate.parse("2026-08-04");
        assertEquals("2026-08-04", TemporalFormatter.format(ld));
    }

    @Test
    void testFormatLocalTime() {
        LocalTime lt = LocalTime.parse("10:30:00");
        assertEquals("10:30:00", TemporalFormatter.format(lt));
    }

    @Test
    void testFormatLocalTimeWithMillis() {
        LocalTime lt = LocalTime.parse("10:30:00.123");
        assertEquals("10:30:00.123", TemporalFormatter.format(lt));
    }

    @Test
    void testFormatLocalTimeWithMicros() {
        assertEquals("10:30:00.123456", TemporalFormatter.format(LocalTime.parse("10:30:00.123456")));
    }

    @Test
    void testFormatOffsetTimePreservesOffset() {
        assertEquals("10:30:00.123456+08:00",
                TemporalFormatter.format(OffsetTime.parse("10:30:00.123456+08:00")));
    }

    @Test
    void testFormatOffsetDateTimePreservesOffsetAndInstant() {
        OffsetDateTime odt = OffsetDateTime.parse("2026-08-04T10:30:00.123456+08:00");
        String result = TemporalFormatter.format(odt);
        assertEquals("2026-08-04 10:30:00.123456+08:00", result);
        assertEquals(odt.toInstant(), OffsetDateTime.parse(result.replace(' ', 'T')).toInstant());
    }

    @Test
    void testFormatInstantUsesUtcWithoutSystemTimezone() {
        Instant instant = Instant.parse("2026-08-04T02:30:00.123456Z");
        assertEquals("2026-08-04 02:30:00.123456Z", TemporalFormatter.format(instant));
    }

    @Test
    void testFormatTimestamp() {
        Timestamp ts = Timestamp.valueOf("2026-08-04 10:30:00.123456");
        assertEquals("2026-08-04 10:30:00.123456", TemporalFormatter.formatTimestamp(ts));
    }

    @Test
    void testFormatTimestampPreservesNanosAndTrimsOnlyTrailingZeros() {
        Timestamp ts = Timestamp.valueOf("2026-08-04 10:30:00.123456789");
        assertEquals("2026-08-04 10:30:00.123456789", TemporalFormatter.formatTimestamp(ts));
        assertEquals("2026-08-04 10:30:00.1205",
                TemporalFormatter.formatTimestamp(Timestamp.valueOf("2026-08-04 10:30:00.120500000")));
    }

    @Test
    void testFormatTimestampWithoutMillis() {
        Timestamp ts = Timestamp.valueOf("2026-08-04 10:30:00");
        assertEquals("2026-08-04 10:30:00", TemporalFormatter.formatTimestamp(ts));
    }

    @Test
    void testFormatZonedDateTimePreservesEffectiveOffset() {
        ZonedDateTime zdt = ZonedDateTime.parse("2026-08-04T10:30:00.123456+08:00[Asia/Shanghai]");
        String result = TemporalFormatter.format(zdt);
        assertEquals("2026-08-04 10:30:00.123456+08:00", result);
        assertEquals(zdt.toInstant(), OffsetDateTime.parse(result.replace(' ', 'T')).toInstant());
    }

    @Test
    void testNoTSeparator() {
        // 确保所有输出都不包含 ISO 8601 的 T 分隔符
        LocalDateTime ldt = LocalDateTime.parse("2026-08-04T10:30:00");
        String result = TemporalFormatter.format(ldt);
        assertFalse(result.contains("T"), "输出不应包含 T 分隔符");
    }

    @Test
    void testSpaceSeparator() {
        // 确保日期和时间用空格分隔
        LocalDateTime ldt = LocalDateTime.parse("2026-08-04T10:30:00");
        String result = TemporalFormatter.format(ldt);
        assertTrue(result.contains(" "), "日期和时间应该用空格分隔");
        assertEquals("2026-08-04 10:30:00", result);
    }
}
