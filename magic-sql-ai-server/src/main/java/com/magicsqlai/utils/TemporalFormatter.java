package com.magicsqlai.utils;

import java.time.*;
import java.time.format.DateTimeFormatter;
import java.time.temporal.TemporalAccessor;

/**
 * 统一的时间类型格式化工具，确保所有时间值在序列化为 JSON 前已规范化为数据库兼容的字符串格式。
 * 格式规范：日期用空格分隔（非 ISO 8601 的 T），小数秒最多 9 位且去除末尾零。
 */
public class TemporalFormatter {

    private static final DateTimeFormatter DATE_FORMAT = DateTimeFormatter.ofPattern("yyyy-MM-dd");
    private static final DateTimeFormatter TIME_FORMAT = DateTimeFormatter.ofPattern("HH:mm:ss");
    private static final DateTimeFormatter DATETIME_FORMAT = DateTimeFormatter.ofPattern("yyyy-MM-dd HH:mm:ss");

    /**
     * 格式化任意 java.time.* 类型为数据库兼容的字符串。
     * 对 LocalDateTime / OffsetDateTime / ZonedDateTime：输出 "yyyy-MM-dd HH:mm:ss[.SSSSSSSSS]"
     * 对 Instant：转为系统时区后输出同上格式
     * 对 LocalDate：输出 "yyyy-MM-dd"
     * 对 LocalTime：输出 "HH:mm:ss[.SSSSSSSSS]"
     */
    public static String format(TemporalAccessor temporal) {
        if (temporal instanceof LocalDateTime ldt) {
            return formatDateTime(ldt);
        }
        if (temporal instanceof OffsetDateTime odt) {
            // 转为本地时区，避免时区偏移导致的时钟错位
            return formatDateTime(odt.atZoneSameInstant(ZoneId.systemDefault()).toLocalDateTime());
        }
        if (temporal instanceof ZonedDateTime zdt) {
            return formatDateTime(zdt.toLocalDateTime());
        }
        if (temporal instanceof Instant instant) {
            return formatDateTime(LocalDateTime.ofInstant(instant, ZoneId.systemDefault()));
        }
        if (temporal instanceof LocalDate ld) {
            return ld.format(DATE_FORMAT);
        }
        if (temporal instanceof LocalTime lt) {
            return formatTime(lt);
        }
        // 兜底：调用 toString()，但这不应该发生
        return temporal.toString();
    }

    /**
     * 格式化 LocalDateTime，含小数秒处理（最多 9 位，末尾零去除）
     */
    private static String formatDateTime(LocalDateTime ldt) {
        String base = ldt.format(DATETIME_FORMAT);
        return appendFractional(base, ldt.getNano());
    }

    /**
     * 格式化 LocalTime，含小数秒处理
     */
    private static String formatTime(LocalTime lt) {
        String base = lt.format(TIME_FORMAT);
        return appendFractional(base, lt.getNano());
    }

    /**
     * 将纳秒追加为小数部分，末尾零去除。
     * 例：123456789 → ".123456789"，123000000 → ".123"，0 → ""
     */
    private static String appendFractional(String base, int nanos) {
        if (nanos == 0) return base;
        // 转为 9 位字符串，去除末尾 0
        String frac = String.format("%09d", nanos).replaceAll("0+$", "");
        return base + "." + frac;
    }

    /**
     * 格式化 java.sql.Timestamp（复用已有逻辑，保持向后兼容）
     */
    public static String formatTimestamp(java.sql.Timestamp ts) {
        LocalDateTime ldt = ts.toLocalDateTime();
        String base = ldt.format(DATETIME_FORMAT);
        int millis = ldt.getNano() / 1_000_000;
        return millis > 0 ? String.format("%s.%03d", base, millis) : base;
    }
}
