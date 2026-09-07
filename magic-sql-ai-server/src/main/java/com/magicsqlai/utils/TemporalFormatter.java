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
     * 格式化任意 java.time.* 类型为稳定的数据库兼容字符串。
     * 本地时间使用空格分隔并保留最多 9 位小数秒；带时区类型保留显式 offset，
     * Instant 固定输出 UTC 的 Z，避免结果依赖服务器系统时区。
     */
    public static String format(TemporalAccessor temporal) {
        if (temporal instanceof LocalDateTime ldt) {
            return formatDateTime(ldt);
        }
        if (temporal instanceof OffsetDateTime odt) {
            return formatDateTime(odt.toLocalDateTime()) + odt.getOffset().getId();
        }
        if (temporal instanceof ZonedDateTime zdt) {
            return formatDateTime(zdt.toLocalDateTime()) + zdt.getOffset().getId();
        }
        if (temporal instanceof Instant instant) {
            return formatDateTime(LocalDateTime.ofInstant(instant, ZoneOffset.UTC)) + "Z";
        }
        if (temporal instanceof LocalDate ld) {
            return ld.format(DATE_FORMAT);
        }
        if (temporal instanceof OffsetTime ot) {
            return formatTime(ot.toLocalTime()) + ot.getOffset().getId();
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
        return appendFractional(ldt.format(DATETIME_FORMAT), ldt.getNano());
    }

    /**
     * 格式化 LocalTime，含小数秒处理
     */
    private static String formatTime(LocalTime lt) {
        return appendFractional(lt.format(TIME_FORMAT), lt.getNano());
    }

    /**
     * 将纳秒追加为小数部分，末尾零去除。
     * 例：123456789 → ".123456789"，123000000 → ".123"，0 → ""
     */
    private static String appendFractional(String base, int nanos) {
        if (nanos == 0) return base;
        String frac = String.format("%09d", nanos).replaceAll("0+$", "");
        return base + "." + frac;
    }

    /**
     * 格式化 java.sql.Timestamp，保留驱动提供的最多 9 位小数秒。
     */
    public static String formatTimestamp(java.sql.Timestamp ts) {
        return formatDateTime(ts.toLocalDateTime());
    }
}
