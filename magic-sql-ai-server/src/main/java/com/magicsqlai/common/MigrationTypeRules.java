package com.magicsqlai.common;

import java.util.ArrayList;
import java.util.List;
import java.util.Locale;
import java.util.Set;

/**
 * 迁移评估专用的类型风险规则。
 *
 * <p>为什么不直接改 {@link TypeMappingHelper#mapType}：那个方法的返回值被
 * {@code DataTransferServiceImpl} 用于生成目标端建表 DDL，改变它的 targetType/warning
 * 语义会连带影响真实的数据传输行为。迁移评估需要的是"风险提示"，不是"建表类型"，
 * 因此单独一层，只读 mapType 的结果，不改它。
 *
 * <p>另一个原因是精度信息：{@code mapType} 接收的是归一化后的类型名（VARCHAR），
 * 而信创迁移里最常见的失败恰恰藏在被丢掉的括号里 —— MySQL {@code VARCHAR(n)} 是
 * n 个字符，达梦/Oracle 的 {@code VARCHAR2(n)} 默认是 n 个字节，UTF-8 下一个汉字
 * 3 字节，{@code VARCHAR(4000)} 存中文直接超上限建表失败。所以本类一律接收
 * 原始声明类型（{@code varchar(255)} / {@code bigint unsigned} / {@code bit(8)}）。
 */
public final class MigrationTypeRules {

    private MigrationTypeRules() {
    }

    /** Oracle/达梦 VARCHAR2 的默认字节上限（未开 MAX_STRING_SIZE=EXTENDED 时） */
    private static final int ORACLE_VARCHAR_BYTE_LIMIT = 4000;

    /** UTF-8 下一个常用汉字占 3 字节 */
    private static final int UTF8_CJK_BYTES = 3;

    /** Oracle/达梦 NUMBER 的最大精度；MySQL DECIMAL 最大 65 */
    private static final int ORACLE_NUMBER_MAX_PRECISION = 38;

    private static final Set<String> MYSQL_FAMILY = Set.of(
            "MYSQL", "MARIADB", "TIDB", "OCEANBASE", "DORIS", "STARROCKS",
            "PERCONA", "MATRIXONE", "GREPTIMEDB", "AURORA_MYSQL");

    private static final Set<String> ORACLE_FAMILY = Set.of(
            "ORACLE", "DM", "DAMENG", "OCEANBASE_ORACLE", "ORACLE_AUTONOMOUS");

    private static final Set<String> PG_FAMILY = Set.of(
            "POSTGRESQL", "OPENGAUSS", "GAUSSDB", "KINGBASE", "KINGBASE_ES", "SUNDB", "COCKROACHDB",
            "TIMESCALEDB", "EDB", "NEON", "SUPABASE", "RISINGWAVE", "MATERIALIZE", "CRATEDB", "AURORA_POSTGRESQL");

    /** 单条类型风险。risk 用于向上聚合 overallRisk，message 直接进报告 */
    public static class TypeFinding {
        private final String risk;
        private final String message;

        public TypeFinding(String risk, String message) {
            this.risk = risk;
            this.message = message;
        }

        public String getRisk() {
            return risk;
        }

        public String getMessage() {
            return message;
        }
    }

    /**
     * 评估单个列的原始声明类型在指定迁移方向下的风险。
     *
     * @param rawType      原始声明类型，含长度/修饰符，如 {@code varchar(255)}、{@code bigint unsigned}
     * @param sourceDbType 源库类型枚举名
     * @param targetDbType 目标库类型枚举名
     * @return 命中的风险列表；无风险返回空列表（不返回 null）
     */
    public static List<TypeFinding> evaluate(String rawType, String sourceDbType, String targetDbType) {
        List<TypeFinding> findings = new ArrayList<>();
        if (rawType == null || rawType.isBlank()) return findings;

        String src = upper(sourceDbType);
        String tgt = upper(targetDbType);
        // 同族迁移（MySQL -> TiDB）不套用这些跨族规则，否则全是噪音
        if (sameFamily(src, tgt)) return findings;

        String bare = bareType(rawType);
        Integer length = firstNumber(rawType);
        boolean unsigned = upper(rawType).contains("UNSIGNED");

        if (MYSQL_FAMILY.contains(src) && ORACLE_FAMILY.contains(tgt)) {
            mysqlToOracle(findings, bare, length, unsigned, tgt);
        } else if (MYSQL_FAMILY.contains(src) && PG_FAMILY.contains(tgt)) {
            mysqlToPg(findings, bare, length, unsigned, tgt);
        }

        return findings;
    }

    // ── MySQL 家族 -> Oracle 家族（达梦 / OceanBase Oracle 模式）────────────────
    private static void mysqlToOracle(List<TypeFinding> out, String bare, Integer length,
                                      boolean unsigned, String tgt) {
        String tgtName = ORACLE_FAMILY.contains(tgt) && !tgt.equals("ORACLE") ? "达梦" : "Oracle";

        switch (bare) {
            case "VARCHAR", "CHAR" -> {
                // 字节 vs 字符语义：这是 MySQL->达梦 最高频的建表/截断故障
                if (length != null) {
                    int worstCaseBytes = length * UTF8_CJK_BYTES;
                    if (worstCaseBytes > ORACLE_VARCHAR_BYTE_LIMIT) {
                        out.add(new TypeFinding("HIGH", String.format(
                                "%s(%d) 全为中文时需 %d 字节，超过 %s VARCHAR2 的 %d 字节上限，"
                                        + "目标端建表会失败；需改用 CLOB 或建库时设置 VARCHAR2 为字符语义（CHAR）",
                                bare, length, worstCaseBytes, tgtName, ORACLE_VARCHAR_BYTE_LIMIT)));
                    } else {
                        out.add(new TypeFinding("MEDIUM", String.format(
                                "MySQL %s(%d) 按字符计数，%s VARCHAR2(%d) 默认按字节计数，"
                                        + "UTF-8 下一个汉字占 3 字节，含中文时会截断；建议声明为 VARCHAR2(%d CHAR)",
                                bare, length, tgtName, length, length)));
                    }
                }
                // 注意这条是"语义差异"而非"必然失败"：是否真有空串取决于数据，扫描阶段没查。
                // 定为 MEDIUM 而不是 HIGH —— 任何 MySQL 库都有 VARCHAR 列，若给 HIGH，
                // 每一次 MySQL→达梦 评估的总体风险都会被这一条顶到 HIGH，等级就失去区分度。
                out.add(new TypeFinding("MEDIUM",
                        tgtName + " 把空字符串 '' 视为 NULL，MySQL 视为有效值；"
                                + "NOT NULL 列存有空串时迁移会报违反非空约束，"
                                + "且 col = '' 这类条件在目标端恒为假，需先清洗数据并改写 SQL"));
            }
            case "TEXT", "TINYTEXT", "MEDIUMTEXT", "LONGTEXT" -> out.add(new TypeFinding("MEDIUM",
                    bare + " 映射为 CLOB；CLOB 不能直接建普通索引、不能用 = / GROUP BY / DISTINCT 比较，"
                            + "涉及这些列的 SQL 需改写（短文本可考虑降级为 VARCHAR2）"));
            case "JSON" -> out.add(new TypeFinding("HIGH",
                    "JSON 映射为 CLOB，MySQL 的 JSON_EXTRACT / -> / ->> 与 JSON 路径索引在 "
                            + tgtName + " 无同名实现，相关 SQL 必须改写"));
            case "DATETIME" -> out.add(new TypeFinding("MEDIUM",
                    "DATETIME 映射为 TIMESTAMP；MySQL 允许的零值日期 '0000-00-00 00:00:00' 在 "
                            + tgtName + " 是非法日期，迁移前需清洗为 NULL 或有效日期"));
            case "TIMESTAMP" -> out.add(new TypeFinding("MEDIUM",
                    "MySQL TIMESTAMP 的 DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP 自动更新语义，"
                            + tgtName + " 需改用触发器实现"));
            case "TINYINT" -> {
                if (length != null && length == 1) {
                    out.add(new TypeFinding("MEDIUM",
                            "TINYINT(1) 在 MySQL 生态里按布尔使用（JDBC 默认映射为 Boolean），"
                                    + "映射为 NUMBER(3) 后变成数值，应用层取值与判断逻辑需复核"));
                }
                if (unsigned) {
                    out.add(unsignedFinding(tgtName));
                }
            }
            case "BIT" -> {
                if (length != null && length > 1) {
                    out.add(new TypeFinding("HIGH", String.format(
                            "BIT(%d) 被映射为 NUMBER(1)，只能容纳 1 位，高位数据会丢失；"
                                    + "应改为 NUMBER(%d) 或 RAW 存储", length, ORACLE_NUMBER_MAX_PRECISION)));
                }
            }
            case "BIGINT" -> {
                if (unsigned) {
                    out.add(new TypeFinding("HIGH",
                            "BIGINT UNSIGNED 上限 18446744073709551615 共 20 位，超出映射目标 NUMBER(19) 的精度，"
                                    + "大值会溢出；需显式改为 NUMBER(20)"));
                }
            }
            case "INT", "INTEGER", "SMALLINT", "MEDIUMINT" -> {
                if (unsigned) {
                    out.add(unsignedFinding(tgtName));
                }
            }
            case "DECIMAL", "NUMERIC" -> {
                if (length != null && length > ORACLE_NUMBER_MAX_PRECISION) {
                    out.add(new TypeFinding("HIGH", String.format(
                            "DECIMAL(%d,..) 精度超过 %s NUMBER 的上限 %d 位，高位会被截断",
                            length, tgtName, ORACLE_NUMBER_MAX_PRECISION)));
                }
            }
            case "DOUBLE", "FLOAT" -> out.add(new TypeFinding("LOW",
                    bare + " 映射为 BINARY_DOUBLE / BINARY_FLOAT，二进制浮点的舍入行为与 MySQL 不完全一致；"
                            + "金额类字段建议改用 NUMBER(p,s) 定点数"));
            default -> {
            }
        }
    }

    // ── MySQL 家族 -> PG 家族（人大金仓 / openGauss / GaussDB）──────────────────
    private static void mysqlToPg(List<TypeFinding> out, String bare, Integer length,
                                 boolean unsigned, String tgt) {
        String tgtName = switch (tgt) {
            case "KINGBASE", "KINGBASE_ES" -> "人大金仓";
            case "OPENGAUSS" -> "openGauss";
            case "GAUSSDB" -> "GaussDB";
            default -> "PostgreSQL";
        };

        switch (bare) {
            case "TINYINT" -> {
                if (length != null && length == 1) {
                    out.add(new TypeFinding("MEDIUM",
                            "TINYINT(1) 在 MySQL 生态里按布尔使用，映射为 SMALLINT 后变成数值；"
                                    + "若改用 BOOLEAN 则应用层取值方式也要跟着改"));
                }
                if (unsigned) {
                    out.add(unsignedFinding(tgtName));
                }
            }
            case "BIGINT" -> {
                if (unsigned) {
                    out.add(new TypeFinding("MEDIUM",
                            tgtName + " 无 UNSIGNED，BIGINT UNSIGNED 需降级为 NUMERIC(20)；"
                                    + "从定长整型变为变长数值，索引体积与运算性能都会下降"));
                }
            }
            case "INT", "INTEGER", "SMALLINT", "MEDIUMINT" -> {
                if (unsigned) {
                    out.add(unsignedFinding(tgtName));
                }
            }
            case "DATETIME" -> out.add(new TypeFinding("MEDIUM",
                    "DATETIME 映射为 TIMESTAMP；MySQL 允许的零值日期 '0000-00-00 00:00:00' 在 "
                            + tgtName + " 会直接报错，迁移前需清洗"));
            case "TIMESTAMP" -> out.add(new TypeFinding("MEDIUM",
                    "MySQL TIMESTAMP 的 ON UPDATE CURRENT_TIMESTAMP 自动更新语义，"
                            + tgtName + " 需改用触发器实现"));
            case "JSON" -> out.add(new TypeFinding("MEDIUM",
                    tgtName + " 用 JSONB 与 -> / #>> 运算符，MySQL 的 JSON_EXTRACT / JSON_CONTAINS 等函数名不同，"
                            + "相关 SQL 需改写"));
            case "BIT" -> {
                if (length != null && length > 1) {
                    out.add(new TypeFinding("HIGH", String.format(
                            "BIT(%d) 被映射为 BOOLEAN，只能容纳 1 位，高位数据会丢失；"
                                    + "应改为 BIT(%d) 或 INTEGER 存储", length, length)));
                }
            }
            default -> {
            }
        }
    }

    private static TypeFinding unsignedFinding(String tgtName) {
        return new TypeFinding("MEDIUM",
                tgtName + " 无 UNSIGNED 修饰符，负值不再被数据库拒绝；"
                        + "需在应用层或用 CHECK (col >= 0) 约束补回校验");
    }

    /**
     * 取原始声明类型的基础类型名：{@code varchar(255)} -> {@code VARCHAR}，
     * {@code bigint(20) unsigned zerofill} -> {@code BIGINT}。
     * {@code double precision} 这类含空格的类型名整体保留。
     */
    static String bareType(String rawType) {
        String t = upper(rawType).replaceAll("\\(.*?\\)", " ").trim();
        if (t.startsWith("DOUBLE PRECISION")) return "DOUBLE PRECISION";
        if (t.startsWith("CHARACTER VARYING")) return "CHARACTER VARYING";
        int space = t.indexOf(' ');
        return space > 0 ? t.substring(0, space) : t;
    }

    /** 取括号里第一个整数：{@code decimal(65,30)} -> 65，{@code varchar} -> null */
    static Integer firstNumber(String rawType) {
        int open = rawType.indexOf('(');
        if (open < 0) return null;
        int close = rawType.indexOf(')', open);
        if (close < 0) return null;
        String inner = rawType.substring(open + 1, close);
        String first = inner.split(",")[0].trim();
        try {
            return Integer.parseInt(first);
        } catch (NumberFormatException e) {
            // ENUM('a','b') / SET(...) 括号里不是数字，属正常情况
            return null;
        }
    }

    private static boolean sameFamily(String src, String tgt) {
        return (MYSQL_FAMILY.contains(src) && MYSQL_FAMILY.contains(tgt))
                || (ORACLE_FAMILY.contains(src) && ORACLE_FAMILY.contains(tgt))
                || (PG_FAMILY.contains(src) && PG_FAMILY.contains(tgt));
    }

    private static String upper(String s) {
        return s == null ? "" : s.toUpperCase(Locale.ROOT);
    }
}
