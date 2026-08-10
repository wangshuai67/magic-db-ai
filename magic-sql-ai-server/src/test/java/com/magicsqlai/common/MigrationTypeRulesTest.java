package com.magicsqlai.common;

import org.junit.jupiter.api.Test;

import java.util.List;

import static org.junit.jupiter.api.Assertions.assertAll;
import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertTrue;

/**
 * {@link MigrationTypeRules} 的规则级单元测试。
 *
 * <p>为什么单独测这一层：这些规则判定依赖的是**原始声明类型**里的括号和 UNSIGNED
 * （{@code varchar(2000)} / {@code bigint(20) unsigned} / {@code bit(8)}），
 * 而 {@code TypeMappingHelper.normalizeType} 恰好会把这些信息抹掉。
 * 通过 Service 层只能验证聚合后的结果，覆盖不到解析边界。
 */
class MigrationTypeRulesTest {

    // ── bareType / firstNumber 解析边界 ───────────────────────────────────

    @Test
    void bareTypeStripsLengthAndModifiers() {
        assertAll(
                () -> assertEquals("VARCHAR", MigrationTypeRules.bareType("varchar(255)")),
                () -> assertEquals("BIGINT", MigrationTypeRules.bareType("bigint(20) unsigned")),
                () -> assertEquals("BIGINT", MigrationTypeRules.bareType("bigint unsigned zerofill")),
                () -> assertEquals("DECIMAL", MigrationTypeRules.bareType("decimal(10,2)")),
                () -> assertEquals("ENUM", MigrationTypeRules.bareType("enum('NEW','PAID')")),
                () -> assertEquals("INT", MigrationTypeRules.bareType("int")),
                // 双词类型不能被空格切断
                () -> assertEquals("DOUBLE PRECISION", MigrationTypeRules.bareType("double precision")),
                () -> assertEquals("CHARACTER VARYING",
                        MigrationTypeRules.bareType("character varying(50)")));
    }

    @Test
    void firstNumberReadsPrecisionAndIgnoresNonNumericParens() {
        assertAll(
                () -> assertEquals(255, MigrationTypeRules.firstNumber("varchar(255)")),
                () -> assertEquals(65, MigrationTypeRules.firstNumber("decimal(65,30)"),
                        "DECIMAL 取精度而非小数位"),
                () -> assertEquals(1, MigrationTypeRules.firstNumber("tinyint(1)")),
                () -> assertEquals(null, MigrationTypeRules.firstNumber("int"),
                        "无括号应为 null，不能当 0 处理"),
                () -> assertEquals(null, MigrationTypeRules.firstNumber("enum('a','b')"),
                        "枚举值不是长度，解析失败要返回 null 而不是抛异常"),
                () -> assertEquals(null, MigrationTypeRules.firstNumber("set('x')")));
    }

    // ── 边界与短路 ────────────────────────────────────────────────────────

    @Test
    void blankOrSameFamilyInputProducesNoFindings() {
        assertAll(
                () -> assertTrue(MigrationTypeRules.evaluate(null, "MYSQL", "DM").isEmpty()),
                () -> assertTrue(MigrationTypeRules.evaluate("   ", "MYSQL", "DM").isEmpty()),
                // MySQL -> TiDB / MariaDB 同族，跨族规则会变成纯噪音
                () -> assertTrue(MigrationTypeRules.evaluate("varchar(4000)", "MYSQL", "TIDB").isEmpty()),
                () -> assertTrue(MigrationTypeRules.evaluate("json", "MYSQL", "MARIADB").isEmpty()),
                // Oracle -> 达梦 同族，同样不套 MySQL 规则
                () -> assertTrue(MigrationTypeRules.evaluate("varchar2(100)", "ORACLE", "DM").isEmpty()));
    }

    @Test
    void unrecognizedTargetFamilyIsNoOp() {
        // MySQL -> ClickHouse 目前没有规则，必须安静返回而不是误报
        assertTrue(MigrationTypeRules.evaluate("varchar(2000)", "MYSQL", "CLICKHOUSE").isEmpty());
    }

    // ── MySQL -> 达梦 / Oracle ───────────────────────────────────────────

    @Test
    void varcharBeyondByteLimitIsHighRisk() {
        // 2000 字符 * 3 字节 = 6000 > 4000，目标端建表直接失败
        MigrationTypeRules.TypeFinding worst = worstOf("varchar(2000)", "MYSQL", "DM");

        assertAll(
                () -> assertEquals("HIGH", worst.getRisk()),
                () -> assertTrue(worst.getMessage().contains("6000")),
                () -> assertTrue(worst.getMessage().contains("4000")),
                () -> assertTrue(worst.getMessage().contains("达梦"),
                        "达梦目标应称达梦而非 Oracle: " + worst.getMessage()));
    }

    @Test
    void varcharWithinByteLimitIsMediumWithCharSemanticsAdvice() {
        List<MigrationTypeRules.TypeFinding> findings =
                MigrationTypeRules.evaluate("varchar(100)", "MYSQL", "DM");

        assertAll(
                () -> assertTrue(findings.stream().allMatch(f -> "MEDIUM".equals(f.getRisk())),
                        "100 字符最坏 300 字节未超限，不应升到 HIGH: " + messages(findings)),
                () -> assertTrue(findings.stream()
                                .anyMatch(f -> f.getMessage().contains("VARCHAR2(100 CHAR)")),
                        "应给出可直接照抄的规避写法: " + messages(findings)),
                () -> assertTrue(findings.stream().anyMatch(f -> f.getMessage().contains("空字符串")),
                        "字符类型还应提示空串即 NULL 的语义差异: " + messages(findings)));
    }

    @Test
    void oracleTargetIsNamedOracleNotDameng() {
        MigrationTypeRules.TypeFinding worst = worstOf("varchar(4000)", "MYSQL", "ORACLE");
        assertTrue(worst.getMessage().contains("Oracle"), worst.getMessage());
    }

    @Test
    void bigintUnsignedOverflowsNumber19() {
        MigrationTypeRules.TypeFinding worst = worstOf("bigint(20) unsigned", "MYSQL", "DM");

        assertAll(
                () -> assertEquals("HIGH", worst.getRisk()),
                () -> assertTrue(worst.getMessage().contains("NUMBER(20)"),
                        "要给出修正后的目标类型: " + worst.getMessage()));
    }

    @Test
    void signedBigintProducesNoFinding() {
        assertTrue(MigrationTypeRules.evaluate("bigint(20)", "MYSQL", "DM").isEmpty(),
                "有符号 BIGINT 落在 NUMBER(19) 内，无风险");
    }

    @Test
    void multiBitBitTypeLosesHighOrderBits() {
        MigrationTypeRules.TypeFinding worst = worstOf("bit(8)", "MYSQL", "DM");

        assertAll(
                () -> assertEquals("HIGH", worst.getRisk()),
                () -> assertTrue(worst.getMessage().contains("NUMBER(1)"),
                        "要指出被映射成什么才丢位: " + worst.getMessage()));
    }

    @Test
    void singleBitIsNotFlagged() {
        assertTrue(MigrationTypeRules.evaluate("bit(1)", "MYSQL", "DM").isEmpty(),
                "BIT(1) 落到 NUMBER(1) 不丢数据");
    }

    @Test
    void decimalPrecisionBeyond38IsTruncated() {
        MigrationTypeRules.TypeFinding worst = worstOf("decimal(65,30)", "MYSQL", "DM");

        assertAll(
                () -> assertEquals("HIGH", worst.getRisk()),
                () -> assertTrue(worst.getMessage().contains("38"), worst.getMessage()));
    }

    @Test
    void decimalWithinPrecisionIsClean() {
        assertTrue(MigrationTypeRules.evaluate("decimal(10,2)", "MYSQL", "DM").isEmpty());
    }

    @Test
    void unsignedIntSuggestsCheckConstraintAsReplacement() {
        MigrationTypeRules.TypeFinding worst = worstOf("int(11) unsigned", "MYSQL", "DM");

        assertAll(
                () -> assertEquals("MEDIUM", worst.getRisk()),
                () -> assertTrue(worst.getMessage().contains("CHECK"),
                        "无 UNSIGNED 时要给出补回校验的办法: " + worst.getMessage()));
    }

    @Test
    void tinyintOneIsFlaggedAsBooleanByConvention() {
        MigrationTypeRules.TypeFinding worst = worstOf("tinyint(1)", "MYSQL", "DM");

        assertAll(
                () -> assertEquals("MEDIUM", worst.getRisk()),
                () -> assertTrue(worst.getMessage().contains("布尔"), worst.getMessage()));
    }

    @Test
    void widerTinyintIsNotTreatedAsBoolean() {
        assertTrue(MigrationTypeRules.evaluate("tinyint(4)", "MYSQL", "DM").isEmpty(),
                "TINYINT(4) 是普通小整数，不该按布尔提示");
    }

    @Test
    void textFamilyMapsToClobWithQueryRestrictions() {
        for (String type : List.of("tinytext", "text", "mediumtext", "longtext")) {
            MigrationTypeRules.TypeFinding worst = worstOf(type, "MYSQL", "DM");
            assertAll(
                    () -> assertEquals("MEDIUM", worst.getRisk(), type),
                    () -> assertTrue(worst.getMessage().contains("CLOB"), type + ": " + worst.getMessage()));
        }
    }

    @Test
    void jsonToOracleFamilyIsHighRisk() {
        MigrationTypeRules.TypeFinding worst = worstOf("json", "MYSQL", "DM");

        assertAll(
                () -> assertEquals("HIGH", worst.getRisk()),
                () -> assertTrue(worst.getMessage().contains("JSON_EXTRACT"),
                        "要点名会失效的函数: " + worst.getMessage()));
    }

    @Test
    void datetimeAndTimestampCarryDifferentReasons() {
        MigrationTypeRules.TypeFinding datetime = worstOf("datetime", "MYSQL", "DM");
        MigrationTypeRules.TypeFinding timestamp = worstOf("timestamp", "MYSQL", "DM");

        assertAll(
                () -> assertTrue(datetime.getMessage().contains("0000-00-00"),
                        "DATETIME 的坑是零值日期: " + datetime.getMessage()),
                () -> assertTrue(timestamp.getMessage().contains("ON UPDATE"),
                        "TIMESTAMP 的坑是自动更新语义: " + timestamp.getMessage()));
    }

    @Test
    void binaryFloatIsOnlyLowRisk() {
        MigrationTypeRules.TypeFinding worst = worstOf("double", "MYSQL", "DM");

        assertAll(
                () -> assertEquals("LOW", worst.getRisk()),
                () -> assertTrue(worst.getMessage().contains("NUMBER(p,s)"),
                        "金额场景要给出定点数替代: " + worst.getMessage()));
    }

    @Test
    void damengFamilyAliasesShareTheSameRules() {
        for (String target : List.of("DM", "DAMENG", "OCEANBASE_ORACLE")) {
            assertEquals("HIGH", worstOf("bit(8)", "MYSQL", target).getRisk(), target);
        }
    }

    @Test
    void mysqlFamilyAliasesAreAllRecognizedAsSource() {
        for (String source : List.of("MYSQL", "MARIADB", "OCEANBASE", "DORIS", "STARROCKS")) {
            assertTrue(!MigrationTypeRules.evaluate("json", source, "DM").isEmpty(), source);
        }
    }

    // ── MySQL -> PostgreSQL 家族（金仓 / openGauss / GaussDB）─────────────

    @Test
    void bigintUnsignedToPgDegradesToNumericNotOverflow() {
        MigrationTypeRules.TypeFinding worst = worstOf("bigint(20) unsigned", "MYSQL", "KINGBASE");

        assertAll(
                // PG 家族有 NUMERIC 可用，代价是索引与运算性能，不是溢出，所以低一档
                () -> assertEquals("MEDIUM", worst.getRisk()),
                () -> assertTrue(worst.getMessage().contains("NUMERIC"), worst.getMessage()));
    }

    @Test
    void jsonToPgIsMediumBecauseJsonbExists() {
        MigrationTypeRules.TypeFinding worst = worstOf("json", "MYSQL", "OPENGAUSS");

        assertAll(
                () -> assertEquals("MEDIUM", worst.getRisk(),
                        "PG 家族有 JSONB，风险低于 Oracle 家族的 CLOB"),
                () -> assertTrue(worst.getMessage().contains("JSONB"), worst.getMessage()));
    }

    @Test
    void multiBitBitToPgIsHighRisk() {
        assertEquals("HIGH", worstOf("bit(8)", "MYSQL", "GAUSSDB").getRisk());
    }

    @Test
    void varcharToPgIsCleanBecauseSemanticsMatch() {
        // PG 的 varchar(n) 同样按字符计数，没有 Oracle 家族的字节陷阱
        assertTrue(MigrationTypeRules.evaluate("varchar(2000)", "MYSQL", "KINGBASE").isEmpty(),
                "PG 家族不应继承 Oracle 的字节语义告警");
    }

    @Test
    void textToPgIsCleanBecauseTextIsFirstClass() {
        assertTrue(MigrationTypeRules.evaluate("longtext", "MYSQL", "KINGBASE").isEmpty(),
                "PG 的 TEXT 可索引可比较，不该报 CLOB 限制");
    }

    @Test
    void pgFamilyAliasesAreAllRecognized() {
        for (String target : List.of("POSTGRESQL", "OPENGAUSS", "GAUSSDB", "KINGBASE", "SUNDB")) {
            assertTrue(!MigrationTypeRules.evaluate("datetime", "MYSQL", target).isEmpty(), target);
        }
    }

    // ── helpers ──────────────────────────────────────────────────────────

    /** 取风险最高的一条，方便断言"这个类型的主要问题是什么"。 */
    private MigrationTypeRules.TypeFinding worstOf(String rawType, String source, String target) {
        List<MigrationTypeRules.TypeFinding> findings =
                MigrationTypeRules.evaluate(rawType, source, target);
        assertTrue(!findings.isEmpty(), rawType + " -> " + target + " 应产生风险提示");
        return findings.stream()
                .max((a, b) -> Integer.compare(rank(a.getRisk()), rank(b.getRisk())))
                .orElseThrow();
    }

    private int rank(String risk) {
        return switch (risk) {
            case "CRITICAL" -> 4;
            case "HIGH" -> 3;
            case "MEDIUM" -> 2;
            default -> 1;
        };
    }

    private List<String> messages(List<MigrationTypeRules.TypeFinding> findings) {
        return findings.stream().map(MigrationTypeRules.TypeFinding::getMessage).toList();
    }
}
