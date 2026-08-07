package com.magicsqlai.common;

import java.util.regex.Matcher;
import java.util.regex.Pattern;

/**
 * 数据库版本解析与特性判断
 */
public class DbVersionHelper {

    private static final Pattern VERSION_PATTERN = Pattern.compile("(\\d+)\\.(\\d+)(?:\\.(\\d+))?");
    /** 仅主版本号的兜底格式，用于前端下拉传入的 "DM8" / "8" / "3" 这类值 */
    private static final Pattern MAJOR_ONLY_PATTERN = Pattern.compile("(\\d+)");

    /**
     * 解析版本号
     * @param versionString 版本字符串 (e.g., "5.7.36", "8.0.30-log", "OceanBase 4.2.1", "DM8")
     * @return [major, minor, patch] 或 null
     */
    public static int[] parseVersion(String versionString) {
        if (versionString == null) return null;

        Matcher matcher = VERSION_PATTERN.matcher(versionString);
        if (matcher.find()) {
            int major = Integer.parseInt(matcher.group(1));
            int minor = Integer.parseInt(matcher.group(2));
            int patch = matcher.group(3) != null ? Integer.parseInt(matcher.group(3)) : 0;
            return new int[]{major, minor, patch};
        }

        // 兜底：只有主版本号，如 "DM8" / "8" / "OceanBase 4"
        Matcher majorOnly = MAJOR_ONLY_PATTERN.matcher(versionString);
        if (majorOnly.find()) {
            return new int[]{Integer.parseInt(majorOnly.group(1)), 0, 0};
        }

        return null;
    }

    /**
     * 比较版本 a >= b
     */
    public static boolean isVersionAtLeast(int[] version, int major, int minor) {
        if (version == null) return false;
        if (version[0] > major) return true;
        if (version[0] == major && version[1] >= minor) return true;
        return false;
    }

    /**
     * MySQL 5.5 特有限制
     * - 不支持 JSON 类型
     * - 不支持生成列 (GENERATED ALWAYS)
     * - DATETIME 无小数秒精度
     * - TIMESTAMP 范围: 1970-2038
     */
    public static boolean isMySql55OrOlder(String versionString) {
        int[] v = parseVersion(versionString);
        return v != null && (v[0] < 5 || (v[0] == 5 && v[1] <= 5));
    }

    /**
     * MySQL 8.0+ 新特性
     * - 窗口函数
     * - CTE (WITH 子句)
     * - 降序索引
     * - 不可见列
     */
    public static boolean isMySql8OrNewer(String versionString) {
        int[] v = parseVersion(versionString);
        return isVersionAtLeast(v, 8, 0);
    }

    /**
     * OceanBase 3.x 兼容性
     * - 3.x 主要兼容 MySQL 5.6/5.7
     * - 部分不支持 MySQL 8.0 特性 (窗口函数/CTE 从 3.2 开始支持)
     */
    public static boolean isOceanBase3x(String versionString) {
        int[] v = parseVersion(versionString);
        return v != null && v[0] == 3;
    }

    /**
     * OceanBase 4.x 兼容性
     * - 4.x 兼容 MySQL 8.0 大部分特性
     * - 完整支持窗口函数/CTE
     */
    public static boolean isOceanBase4OrNewer(String versionString) {
        int[] v = parseVersion(versionString);
        return isVersionAtLeast(v, 4, 0);
    }

    /**
     * SQL Server 版本判断
     * - 2012 (11.x): 窗口函数、OFFSET/FETCH
     * - 2016 (13.x): JSON 支持、时态表
     * - 2017 (14.x): GRAPH 表
     */
    public static boolean isSqlServer2012OrNewer(String versionString) {
        int[] v = parseVersion(versionString);
        return isVersionAtLeast(v, 11, 0);
    }

    /**
     * Kingbase 版本特性
     * - ES V8 R3: 兼容 PostgreSQL 9.6
     * - ES V8 R6: 兼容 PostgreSQL 12
     */
    public static boolean isKingbaseV8R6OrNewer(String versionString) {
        // Kingbase 版本格式: "V8R6C7B0036"
        if (versionString == null) return false;
        if (versionString.contains("V8R6") || versionString.contains("V8R7") || versionString.contains("V8R8")) {
            return true;
        }
        return false;
    }

    /**
     * 达梦版本特性
     * - DM7: 主要兼容 Oracle 11g
     * - DM8: 兼容 Oracle 12c+, 支持 Identity 列
     */
    public static boolean isDM8OrNewer(String versionString) {
        int[] v = parseVersion(versionString);
        return isVersionAtLeast(v, 8, 0);
    }

    /**
     * Oracle 版本特性
     * - 12c (12.1): Identity 列、隐藏列
     * - 18c (18.x): 多态表函数
     * - 21c (21.x): Blockchain 表
     * - 23c (23.x): 原生 BOOLEAN、JSON Schema
     */
    public static boolean isOracle12cOrNewer(String versionString) {
        int[] v = parseVersion(versionString);
        return isVersionAtLeast(v, 12, 1);
    }

    /**
     * PostgreSQL 版本特性
     * - 9.5: UPSERT (ON CONFLICT)
     * - 10: 分区表改进、逻辑复制
     * - 12: 生成列
     * - 14: 多范围类型
     */
    public static boolean isPostgreSQL10OrNewer(String versionString) {
        int[] v = parseVersion(versionString);
        return isVersionAtLeast(v, 10, 0);
    }
}
