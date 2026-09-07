package com.magicsqlai.config;

import java.nio.file.Path;
import java.nio.file.Paths;

/**
 * 桌面端 schema 初始化标记工具（方案 3：跳过每次启动的 schema 初始化）。
 *
 * 首次启动 / 版本升级时执行 schema.sql + data.sql（幂等），执行完写下版本标记文件；
 * 后续启动若标记存在则跳过初始化脚本，缩短冷启动。
 *
 * 升级只需递增 {@link #SCHEMA_VERSION}：旧标记文件名不匹配 → 自动重跑幂等脚本 → 写新标记。
 *
 * 纯逻辑，无 Spring 依赖，便于单测。
 */
public final class SchemaBootstrapMarker {

    private SchemaBootstrapMarker() {}

    /** schema/data.sql 的内容版本。任何 schema.sql/data.sql 结构性变更都应递增此值。 */
    public static final int SCHEMA_VERSION = 3;

    private static final String H2_FILE_PREFIX = "jdbc:h2:file:";
    private static final String DEFAULT_DATA_DIR = "./data";
    private static final String H2_DB_SUFFIX = ".mv.db";

    /**
     * 从数据源 URL 推导数据目录（H2 file 库文件所在目录）。
     * 例：jdbc:h2:file:./data/magic-sql-ai;MODE=MYSQL → ./data
     * 非 H2 file 或无法解析时回退到 ./data。
     */
    public static Path resolveDataDir(String datasourceUrl) {
        if (datasourceUrl != null) {
            int idx = datasourceUrl.indexOf(H2_FILE_PREFIX);
            if (idx >= 0) {
                String rest = datasourceUrl.substring(idx + H2_FILE_PREFIX.length());
                int semicolon = rest.indexOf(';');
                if (semicolon >= 0) {
                    rest = rest.substring(0, semicolon);
                }
                rest = rest.trim();
                if (!rest.isEmpty()) {
                    Path dbPath = Paths.get(rest);
                    Path parent = dbPath.getParent();
                    return parent != null ? parent : Paths.get(".");
                }
            }
        }
        return Paths.get(DEFAULT_DATA_DIR);
    }

    /**
     * 从 H2 file URL 推导数据库主文件（.mv.db）路径。
     * 例：jdbc:h2:file:./data/magic-sql-ai;MODE=MYSQL → ./data/magic-sql-ai.mv.db
     * 非 H2 file URL 返回 null（无法据文件存在性判断，交由调用方回退到仅标记逻辑）。
     */
    public static Path resolveH2DbFile(String datasourceUrl) {
        if (datasourceUrl == null) return null;
        int idx = datasourceUrl.indexOf(H2_FILE_PREFIX);
        if (idx < 0) return null;
        String rest = datasourceUrl.substring(idx + H2_FILE_PREFIX.length());
        int semicolon = rest.indexOf(';');
        if (semicolon >= 0) {
            rest = rest.substring(0, semicolon);
        }
        rest = rest.trim();
        if (rest.isEmpty()) return null;
        return Paths.get(rest + H2_DB_SUFFIX);
    }

    /** 当前版本对应的标记文件名。 */
    public static String markerFileName() {
        return markerFileName(SCHEMA_VERSION);
    }

    public static String markerFileName(int version) {
        return ".schema-init-v" + version + ".done";
    }

    /** 当前版本标记文件的完整路径。 */
    public static Path markerPath(String datasourceUrl) {
        return resolveDataDir(datasourceUrl).resolve(markerFileName());
    }
}
