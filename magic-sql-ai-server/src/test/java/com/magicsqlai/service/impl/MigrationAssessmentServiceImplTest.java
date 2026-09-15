package com.magicsqlai.service.impl;

import com.magicsqlai.config.DynamicDataSource;
import com.magicsqlai.dto.MigrationAssessmentDTO;
import com.magicsqlai.entity.DataSource;
import com.magicsqlai.service.DataSourcePasswordCrypto;
import com.magicsqlai.service.DataSourceService;
import com.magicsqlai.vo.MigrationAssessmentReportVO;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.mockito.MockedStatic;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.core.RowMapper;

import java.sql.ResultSet;
import java.sql.SQLException;
import java.util.ArrayList;
import java.util.List;
import java.util.Set;

import static org.junit.jupiter.api.Assertions.assertAll;
import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertNotNull;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.mockStatic;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

/**
 * MigrationAssessmentServiceImpl.assess() 的编排逻辑单元测试。
 *
 * <p>与 {@link MigrationAssessmentCoreTest} 的分工：Core 测 {@code TypeMappingHelper} 的纯函数映射，
 * 本类测 assess() 的完整编排——版本探测、列扫描、类型聚合、风险汇总、建议生成。
 *
 * <p>不依赖真实数据源：{@code DynamicDataSource.getJdbcTemplate} 走静态 mock，
 * JdbcTemplate 由 mock 驱动 RowMapper，因此 tests/13_xinchuang 里那 4 个需要
 * 在线 MySQL 的正向用例在这里得到脱环境覆盖。
 */
class MigrationAssessmentServiceImplTest {

    private static final Set<String> RISK_LEVELS = Set.of("LOW", "MEDIUM", "HIGH", "CRITICAL");
    private static final String DB = "shop";

    private DataSourceService dataSourceService;
    private DataSourcePasswordCrypto passwordCrypto;
    private JdbcTemplate jdbc;
    private MigrationAssessmentServiceImpl service;

    @BeforeEach
    void setUp() {
        dataSourceService = mock(DataSourceService.class);
        passwordCrypto = mock(DataSourcePasswordCrypto.class);
        jdbc = mock(JdbcTemplate.class);
        service = new MigrationAssessmentServiceImpl(dataSourceService, passwordCrypto);

        when(dataSourceService.getById(1L)).thenReturn(mysqlDataSource());
        when(passwordCrypto.decryptIfPresent("enc:password")).thenReturn("plain-password");
        when(jdbc.queryForObject("SELECT VERSION()", String.class)).thenReturn("8.0.32");
    }

    // ── 对应 tests/13_xinchuang 用例 1：MySQL→DM 报告骨架 ──────────────────
    @Test
    void mysqlToDmReportHasCompleteSkeleton() {
        stubColumns(
                column("orders", "id", "int"),
                column("orders", "status", "enum('NEW','PAID')"),
                column("orders", "created_at", "datetime"),
                column("users", "name", "varchar(64)"));

        MigrationAssessmentReportVO report = assess("DM", "8.1");

        assertAll(
                () -> assertTrue(RISK_LEVELS.contains(report.getOverallRisk()),
                        "风险级别非法: " + report.getOverallRisk()),
                () -> assertNotNull(report.getTypeIssues(), "typeIssues 不应为 null"),
                () -> assertNotNull(report.getObjectIssues(), "objectIssues 不应为 null"),
                () -> assertNotNull(report.getRecommendations(), "recommendations 不应为 null"),
                () -> assertNotNull(report.getEstimatedEffort(), "estimatedEffort 不应为 null"),
                // orders + users 两张表，加上本次评估识别出的兼容性问题条数。
                // 不写死常量：MySQL→达梦 的版本能力提示会随规则增补而变化，
                // 这里锁的是"表数 + 问题数"这个口径本身。
                () -> assertEquals(2 + report.getObjectIssues().size(), report.getTotalObjects()));
    }

    /**
     * MySQL→达梦 是最典型的信创迁移方向，必须给出语法改写、标识符大小写、空串语义这三类
     * 无条件成立的差异提示。此前这条路径的 objectIssues 恒为空，用户在「对象兼容性」页
     * 只能看到一片空白，误以为可以直接迁。
     */
    @Test
    void mysqlToDmSurfacesVersionFeatureGaps() {
        stubColumns(column("orders", "id", "int"));

        MigrationAssessmentReportVO report = assess("DM", "8.1");

        List<String> names = report.getObjectIssues().stream()
                .filter(o -> "VERSION_FEATURE".equals(o.getCategory()))
                .map(MigrationAssessmentReportVO.ObjectIssue::getObjectName)
                .toList();

        assertAll(
                () -> assertTrue(names.stream().anyMatch(n -> n.contains("语法")),
                        "应提示 MySQL 语法到达梦的改写: " + names),
                () -> assertTrue(names.stream().anyMatch(n -> n.contains("大小写")),
                        "应提示标识符大小写敏感性（建库时不可逆的选择）: " + names),
                () -> assertTrue(names.stream().anyMatch(n -> n.contains("空字符串")),
                        "应提示空串与 NULL 语义: " + names),
                () -> assertEquals("HIGH", report.getOverallRisk(),
                        "存在无条件 HIGH 版本差异时总体风险应为 HIGH"),
                () -> assertTrue(report.getObjectIssues().stream()
                                .allMatch(o -> "VERSION_FEATURE".equals(o.getCategory())),
                        "源库里没有存储过程等真实对象，不应出现 OBJECT 类问题"));
    }

    /**
     * 版本差异提示不能和"库里真实存在的对象"同权参与风险汇总：
     * MySQL→达梦 有 3 条无条件 HIGH，若同权则任何一次评估都直接 CRITICAL，等级失去区分度。
     */
    @Test
    void unconditionalVersionFeaturesAloneDoNotReachCritical() {
        stubColumns(column("orders", "id", "int"));

        MigrationAssessmentReportVO report = assess("DM", "8.1");

        assertEquals("HIGH", report.getOverallRisk(),
                "仅有版本能力差异（无证据类硬阻塞）时应停在 HIGH，不应升到 CRITICAL");
    }

    /**
     * 单个 HIGH 类型问题不能把结论顶到 CRITICAL。
     *
     * <p>MySQL→达梦 的版本能力提示里恒有 3 条 HIGH，若判据写成"有 HIGH 证据 + versionHigh>=3"，
     * 那么一张表里有一列 JSON 就等于 CRITICAL，和真正需要重做方案的迁移分不开。
     */
    @Test
    void oneHighTypeIssueDoesNotEscalateToCritical() {
        stubColumns(column("orders", "payload", "json"));

        MigrationAssessmentReportVO report = assess("DM", "8.1");

        assertAll(
                () -> assertEquals("HIGH", typeIssue(report, "JSON").getRisk()),
                () -> assertEquals("HIGH", report.getOverallRisk(),
                        "只有一列 JSON，不应判为 CRITICAL"));
    }

    /**
     * CRITICAL 的判据是"待人工改写的源库对象数量"，不是"某个分支写了几条 HIGH 提示"。
     *
     * <p>达梦分支写 3 条 HIGH、金仓分支写 1 条，但同样 N 个存储过程的改造量是一样的，
     * 两个方向的评级必须一致，否则评级反映的是规则文案的多少而非真实工作量。
     */
    @Test
    void criticalThresholdIsDrivenByRewriteVolumeNotByBranchVerbosity() {
        stubColumns(column("orders", "id", "int"));
        stubProcedures(MigrationAssessmentServiceImpl.REWRITE_OBJECTS_CRITICAL_THRESHOLD);

        assertAll(
                () -> assertEquals("CRITICAL", assess("DM", "8.1").getOverallRisk()),
                () -> assertEquals("CRITICAL", assess("KINGBASE", "V8R6").getOverallRisk(),
                        "金仓方向同样的改写量应得到同样的评级"));
    }

    @Test
    void aFewRewriteObjectsStayAtHighNotCritical() {
        stubColumns(column("orders", "id", "int"));
        stubProcedures(MigrationAssessmentServiceImpl.REWRITE_OBJECTS_CRITICAL_THRESHOLD - 1);

        assertEquals("HIGH", assess("DM", "8.1").getOverallRisk(),
                "少量对象改写是常规工作量，不应判为 CRITICAL");
    }

    /** 版本差异也是实打实的改造工作量，不能计 0 天，否则需要整体改写的迁移会报"< 1 人天"。 */
    @Test
    void versionFeatureGapsAreChargedInEffortEstimate() {
        stubColumns(column("orders", "id", "int"));

        MigrationAssessmentReportVO report = assess("DM", "8.1");

        assertTrue(!"< 1 人天".equals(report.getEstimatedEffort()),
                "MySQL→达梦 需语法改写与大小写整改，工期不应估为 < 1 人天: "
                        + report.getEstimatedEffort());
    }

    // ── 对应用例 2：MySQL→Oracle 异构 ──────────────────────────────────────
    @Test
    void mysqlToOracleHeterogeneousAssessmentSucceeds() {
        stubColumns(
                column("orders", "status", "enum('NEW','PAID')"),
                column("orders", "amount", "decimal(10,2)"));

        MigrationAssessmentReportVO report = assess("ORACLE", "19c");

        assertAll(
                () -> assertTrue(RISK_LEVELS.contains(report.getOverallRisk())),
                () -> assertTrue(report.getTypeIssues().stream()
                                .anyMatch(t -> "ENUM".equals(t.getSourceType())),
                        "MySQL ENUM 迁到 Oracle 应产生类型问题"));
    }

    // ── 对应用例 3：MySQL→Kingbase ────────────────────────────────────────
    @Test
    void mysqlToKingbaseAssessmentSucceeds() {
        stubColumns(column("orders", "tags", "set('a','b')"));

        MigrationAssessmentReportVO report = assess("KINGBASE", "V8R6");

        assertAll(
                () -> assertTrue(RISK_LEVELS.contains(report.getOverallRisk())),
                () -> assertTrue(report.getTypeIssues().stream()
                                .anyMatch(t -> "SET".equals(t.getSourceType())),
                        "MySQL SET 迁到金仓应产生类型问题"));
    }

    // ── 对应用例 4：版本感知 DM8 vs DM7 ───────────────────────────────────
    @Test
    void dm7ReportsAtLeastAsManyIssuesAsDm8() {
        stubColumns(
                column("orders", "status", "enum('NEW','PAID')"),
                column("orders", "created_at", "datetime"));

        int dm8 = issueCount(assess("DM", "8.1"));
        int dm7 = issueCount(assess("DM", "7.6"));

        assertTrue(dm7 >= dm8, "DM7 兼容性问题不应少于 DM8: DM7=" + dm7 + " DM8=" + dm8);
    }

    /**
     * DM7 与 DM8 的差异必须落到具体条目上。原用例只断言 {@code dm7 >= dm8}，
     * 在两边都返回 0 条时也会通过——那正是「版本感知」形同虚设时的表现。
     */
    @Test
    void dm7DowngradesAutoIncrementAndJsonComparedToDm8() {
        stubColumns(column("orders", "id", "int"));
        // AUTO_INCREMENT / JSON 的探测走 queryForObject(COUNT)，两者都置为存在
        when(jdbc.queryForObject(anyString(), eq(Integer.class), any(Object[].class))).thenReturn(1);

        MigrationAssessmentReportVO dm8 = assess("DM", "8.1");
        MigrationAssessmentReportVO dm7 = assess("DM", "7.6");

        assertAll(
                () -> assertEquals("MEDIUM", objectIssue(dm8, "AUTO_INCREMENT 自增列").getRisk(),
                        "DM8 有 IDENTITY，自增列风险应低一档"),
                () -> assertEquals("HIGH", objectIssue(dm7, "AUTO_INCREMENT 自增列").getRisk(),
                        "DM7 只能靠序列+触发器模拟，应为 HIGH"),
                () -> assertTrue(objectIssue(dm7, "AUTO_INCREMENT 自增列")
                                .getRecommendation().contains("触发器"),
                        "DM7 建议应给出序列+触发器的替代方案"),
                () -> assertTrue(hasObjectIssue(dm7, "JSON 类型与函数"),
                        "DM7 无 JSON 类型，存在 JSON 列时必须提示"),
                () -> assertTrue(!hasObjectIssue(dm8, "JSON 类型与函数"),
                        "DM8 支持 JSON，不应重复报告"));
    }

    @Test
    void autoIncrementIssueIsOmittedWhenSourceHasNoSuchColumn() {
        stubColumns(column("orders", "id", "int"));
        // 探测返回 0：源库没有自增列，就不该出现这条提示
        when(jdbc.queryForObject(anyString(), eq(Integer.class), any(Object[].class))).thenReturn(0);

        MigrationAssessmentReportVO report = assess("DM", "8.1");

        assertTrue(!hasObjectIssue(report, "AUTO_INCREMENT 自增列"),
                "证据不成立时不能报告自增列问题: " + objectNames(report));
    }

    @Test
    void mysqlToKingbaseSurfacesPgFamilyGaps() {
        stubColumns(column("orders", "id", "int"));
        when(jdbc.queryForObject(anyString(), eq(Integer.class), any(Object[].class))).thenReturn(1);

        MigrationAssessmentReportVO v8r6 = assess("KINGBASE", "V8R6");
        MigrationAssessmentReportVO v8r3 = assess("KINGBASE", "V8R3");

        assertAll(
                () -> assertTrue(hasObjectIssue(v8r6, "MySQL 语法到 人大金仓"),
                        "应给出 MySQL -> 金仓的语法改写提示: " + objectNames(v8r6)),
                () -> assertTrue(hasObjectIssue(v8r6, "排序规则与大小写敏感")),
                () -> assertTrue(hasObjectIssue(v8r6, "金仓兼容模式选择")),
                () -> assertTrue(objectIssue(v8r6, "AUTO_INCREMENT 自增列")
                                .getRecommendation().contains("setval()"),
                        "PG 系导数据后必须推进序列，建议里要写明"),
                () -> assertTrue(!hasObjectIssue(v8r6, "目标版本内核偏旧"),
                        "V8R6 不应提示内核偏旧"),
                () -> assertTrue(hasObjectIssue(v8r3, "目标版本内核偏旧"),
                        "V8R3 基于 PG 9.6，应提示内核偏旧"));
    }

    @Test
    void openGaussGetsPgGapsWithoutKingbaseSpecificAdvice() {
        stubColumns(column("orders", "id", "int"));

        MigrationAssessmentReportVO report = assess("OPENGAUSS", "5.0");

        assertAll(
                () -> assertTrue(hasObjectIssue(report, "MySQL 语法到 openGauss"),
                        "目标名应为 openGauss: " + objectNames(report)),
                () -> assertTrue(!hasObjectIssue(report, "金仓兼容模式选择"),
                        "金仓专属提示不应出现在 openGauss 评估里"));
    }

    private MigrationAssessmentReportVO.ObjectIssue objectIssue(
            MigrationAssessmentReportVO report, String objectName) {
        return report.getObjectIssues().stream()
                .filter(o -> objectName.equals(o.getObjectName()))
                .findFirst()
                .orElseThrow(() -> new AssertionError(
                        "缺少对象问题 " + objectName + "，实际: " + objectNames(report)));
    }

    private boolean hasObjectIssue(MigrationAssessmentReportVO report, String objectName) {
        return report.getObjectIssues().stream()
                .anyMatch(o -> objectName.equals(o.getObjectName()));
    }

    private List<String> objectNames(MigrationAssessmentReportVO report) {
        return report.getObjectIssues().stream()
                .map(MigrationAssessmentReportVO.ObjectIssue::getObjectName)
                .toList();
    }

    @Test
    void blankTargetVersionAddsUnspecifiedVersionIssue() {
        stubColumns(column("orders", "id", "int"));

        MigrationAssessmentReportVO report = assess("DM", null);

        assertTrue(report.getObjectIssues().stream()
                        .anyMatch(o -> "未指定目标版本".equals(o.getObjectName())
                                && "LOW".equals(o.getRisk())),
                "目标版本为空时应提示未指定目标版本");
    }

    @Test
    void sameTypeAcrossColumnsIsAggregatedIntoOneIssue() {
        stubColumns(
                column("orders", "status", "enum('NEW','PAID')"),
                column("users", "level", "enum('A','B')"),
                column("users", "id", "int"));

        MigrationAssessmentReportVO report = assess("DM", "8.1");

        MigrationAssessmentReportVO.TypeIssue enumIssue = report.getTypeIssues().stream()
                .filter(t -> "ENUM".equals(t.getSourceType()))
                .findFirst()
                .orElseThrow(() -> new AssertionError("缺少 ENUM 类型问题"));

        assertAll(
                () -> assertEquals(2, enumIssue.getAffectedCount(), "两列 ENUM 应聚合为 affectedCount=2"),
                () -> assertEquals("MEDIUM", enumIssue.getRisk()),
                () -> assertTrue(enumIssue.getWarning().contains("手动")),
                () -> assertEquals(1, report.getTypeIssues().stream()
                        .filter(t -> "ENUM".equals(t.getSourceType())).count(), "ENUM 只应出现一条"));
    }

    /**
     * 纯整型列不应产生类型问题 —— 这是"不误报"的下界。
     *
     * <p>原用例把 INT/DATETIME/TEXT 一起断言为"均兼容、不产生类型问题"，那个断言本身是错的：
     * MySQL DATETIME 允许 '0000-00-00' 而达梦不允许，TEXT 落到 CLOB 后不能建普通索引也不能等值比较，
     * 都是真实的迁移改造点。断言为空等于把「类型兼容性」标签永久锁成空列表。
     * 这里只保留真正无风险的整型，DATETIME/TEXT 的预期改由下面两个用例正面锁定。
     */
    @Test
    void plainIntegerColumnsProduceNoTypeIssues() {
        stubColumns(
                column("orders", "id", "int"),
                column("orders", "qty", "smallint"));

        MigrationAssessmentReportVO report = assess("DM", "8.1");

        assertTrue(report.getTypeIssues().isEmpty(),
                "有符号整型到达梦无风险，不应误报类型问题: " + report.getTypeIssues());
    }

    @Test
    void mysqlDatetimeAndTextToDmAreFlaggedWithActionableReason() {
        stubColumns(
                column("orders", "created_at", "datetime"),
                column("orders", "memo", "text"));

        MigrationAssessmentReportVO report = assess("DM", "8.1");

        MigrationAssessmentReportVO.TypeIssue datetime = typeIssue(report, "DATETIME");
        MigrationAssessmentReportVO.TypeIssue text = typeIssue(report, "TEXT");

        assertAll(
                () -> assertEquals("MEDIUM", datetime.getRisk()),
                () -> assertTrue(datetime.getWarning().contains("0000-00-00"),
                        "DATETIME 提示应点出零值日期这个具体阻塞点: " + datetime.getWarning()),
                () -> assertEquals("MEDIUM", text.getRisk()),
                () -> assertTrue(text.getWarning().contains("CLOB"),
                        "TEXT 提示应说明落到 CLOB 后的限制: " + text.getWarning()),
                () -> assertEquals(List.of("orders.created_at"), datetime.getAffectedColumns(),
                        "应能下钻到具体列"));
    }

    /**
     * VARCHAR 的字节/字符语义是 MySQL→达梦 最高频的建表失败原因，必须按声明长度分级：
     * 短列给出截断提示（MEDIUM），长到全中文会超过 VARCHAR2 4000 字节上限的给 HIGH。
     */
    @Test
    void longVarcharToDmIsHighRiskBecauseOfByteSemantics() {
        stubColumns(column("docs", "content", "varchar(2000)"));

        MigrationAssessmentReportVO report = assess("DM", "8.1");

        MigrationAssessmentReportVO.TypeIssue varchar = typeIssue(report, "VARCHAR");

        assertAll(
                () -> assertEquals("HIGH", varchar.getRisk()),
                () -> assertTrue(varchar.getWarning().contains("6000"),
                        "应算出最坏情况字节数: " + varchar.getWarning()),
                () -> assertTrue(varchar.getWarning().contains("4000"),
                        "应点出 VARCHAR2 字节上限: " + varchar.getWarning()));
    }

    @Test
    void shortVarcharToDmIsMediumRiskWithCharSemanticsHint() {
        stubColumns(column("users", "nickname", "varchar(50)"));

        MigrationAssessmentReportVO report = assess("DM", "8.1");

        MigrationAssessmentReportVO.TypeIssue varchar = typeIssue(report, "VARCHAR");

        assertAll(
                () -> assertEquals("MEDIUM", varchar.getRisk()),
                () -> assertTrue(varchar.getWarning().contains("CHAR"),
                        "应给出 VARCHAR2(n CHAR) 这种可执行的规避写法: " + varchar.getWarning()));
    }

    @Test
    void bigintUnsignedToDmOverflowsNumber19() {
        stubColumns(column("orders", "seq", "bigint(20) unsigned"));

        MigrationAssessmentReportVO report = assess("DM", "8.1");

        MigrationAssessmentReportVO.TypeIssue bigint = typeIssue(report, "BIGINT");

        assertAll(
                () -> assertEquals("HIGH", bigint.getRisk()),
                () -> assertTrue(bigint.getWarning().contains("NUMBER(20)"),
                        "应给出具体的目标类型修正: " + bigint.getWarning()));
    }

    @Test
    void sameFamilyMigrationSkipsCrossFamilyTypeRules() {
        stubColumns(
                column("orders", "memo", "text"),
                column("orders", "created_at", "datetime"));

        MigrationAssessmentReportVO report = assess("TIDB", null);

        assertTrue(report.getTypeIssues().isEmpty(),
                "MySQL→TiDB 属同族迁移，不应套用跨族类型规则: " + report.getTypeIssues());
    }

    private MigrationAssessmentReportVO.TypeIssue typeIssue(
            MigrationAssessmentReportVO report, String sourceType) {
        return report.getTypeIssues().stream()
                .filter(t -> sourceType.equals(t.getSourceType()))
                .findFirst()
                .orElseThrow(() -> new AssertionError(
                        "缺少 " + sourceType + " 类型问题，实际: " + report.getTypeIssues()));
    }

    @Test
    void consistencyCheckRecommendationIsAlwaysPresent() {
        stubColumns(column("orders", "id", "int"));

        MigrationAssessmentReportVO report = assess("DM", "8.1");

        assertTrue(report.getRecommendations().stream()
                        .anyMatch(r -> "P2".equals(r.getPriority())
                                && r.getTitle().contains("一致性校验")),
                "无论风险高低都应给出迁移后一致性校验建议");
    }

    @Test
    void typeWarningsProduceTypeMappingRecommendation() {
        stubColumns(column("orders", "status", "enum('NEW','PAID')"));

        MigrationAssessmentReportVO report = assess("DM", "8.1");

        MigrationAssessmentReportVO.Recommendation rec = report.getRecommendations().stream()
                .filter(r -> "数据类型映射确认".equals(r.getTitle()))
                .findFirst()
                .orElseThrow(() -> new AssertionError("存在类型警告时应给出数据类型映射建议"));

        assertAll(
                () -> assertEquals("P1", rec.getPriority()),
                () -> assertEquals("types", rec.getTargetSection(),
                        "类型建议应能跳转到类型兼容性 tab"),
                () -> assertTrue(rec.getRelatedItems().stream().anyMatch(i -> i.startsWith("ENUM →")),
                        "relatedItems 应给出真实的类型映射对: " + rec.getRelatedItems()),
                () -> assertTrue(rec.getDetail().contains("影响 1 列"),
                        "建议正文应带真实影响列数: " + rec.getDetail()));
    }

    @Test
    void objectIssuesAreCategorizedAndDriveDistinctRecommendations() {
        stubColumns(column("orders", "id", "int"));

        // targetVersion 为空会产生一条 VERSION_FEATURE 归类的问题，
        // 它不对应源库里的任何对象，不能和"需要改写的存储过程"混为一谈。
        MigrationAssessmentReportVO report = assess("DM", null);

        MigrationAssessmentReportVO.ObjectIssue versionIssue = report.getObjectIssues().stream()
                .filter(o -> "未指定目标版本".equals(o.getObjectName()))
                .findFirst()
                .orElseThrow(() -> new AssertionError("缺少未指定目标版本问题"));

        assertAll(
                () -> assertEquals("VERSION_FEATURE", versionIssue.getCategory(),
                        "版本能力差异应归类为 VERSION_FEATURE"),
                () -> assertTrue(report.getRecommendations().stream()
                                .anyMatch(r -> "目标库版本能力确认".equals(r.getTitle())),
                        "存在版本能力差异时应给出独立的版本确认建议"),
                () -> assertTrue(report.getRecommendations().stream()
                                .noneMatch(r -> "高风险对象改写".equals(r.getTitle())),
                        "没有真实高风险对象时不应报告对象改写建议"));
    }

    @Test
    void everyRecommendationCarriesTargetSection() {
        stubColumns(column("orders", "status", "enum('NEW','PAID')"));

        MigrationAssessmentReportVO report = assess("DM", null);

        assertTrue(report.getRecommendations().stream()
                        .allMatch(r -> Set.of("types", "objects", "none").contains(r.getTargetSection())),
                "每条建议都要能定位到章节，便于前端跳转: " + report.getRecommendations().stream()
                        .map(MigrationAssessmentReportVO.Recommendation::getTargetSection).toList());
    }

    @Test
    void metaCarriesAssessmentContextForExport() {
        stubColumns(
                column("orders", "id", "int"),
                column("orders", "status", "enum('A','B')"),
                column("users", "name", "varchar(64)"));

        MigrationAssessmentReportVO report = assess("DM", "8.1");
        MigrationAssessmentReportVO.Meta meta = report.getMeta();

        assertAll(
                () -> assertNotNull(meta, "导出报告需要 meta 作为表头来源"),
                () -> assertEquals("office-mysql", meta.getSourceName()),
                () -> assertEquals("MYSQL", meta.getSourceDbType()),
                () -> assertEquals(DB, meta.getSourceDatabase()),
                () -> assertEquals("8.0.32", meta.getSourceVersion()),
                () -> assertEquals("DM", meta.getTargetDbType()),
                () -> assertEquals("8.1", meta.getTargetVersion()),
                () -> assertNotNull(meta.getAssessedAt()),
                () -> assertEquals(2, meta.getTableCount(), "orders + users"),
                () -> assertEquals(3, meta.getColumnCount()));
    }

    @Test
    void perconaDisplayNameStillProbesSourceVersion() {
        // 持久化 dbType 是显示名（"Percona Server for MySQL"），版本探测按
        // MySQL 家族放行 SELECT VERSION()，否则 meta.sourceVersion 为 null、54 真实门失败。
        DataSource percona = mysqlDataSource();
        percona.setDbType("Percona Server for MySQL");
        when(dataSourceService.getById(1L)).thenReturn(percona);
        stubColumns(column("orders", "id", "int"));

        MigrationAssessmentReportVO report = assess("DM", "8.1");

        assertEquals("8.0.32", report.getMeta().getSourceVersion(),
                "Percona 显示名应走 MySQL 家族版本探测");
        assertAll(
                () -> assertEquals(1, report.getMeta().getTableCount(),
                        "Percona 列扫描不得降级为空结果"),
                () -> assertEquals(false, report.getPartial(),
                        "列/对象扫描支持 Percona，报告不得标记 partial"),
                () -> assertTrue(report.getScanWarnings().stream()
                                .noneMatch(w -> w.contains("Percona")),
                        "不应再出现 Percona 不支持扫描的降级告警: " + report.getScanWarnings()));
    }

    @Test
    void blankTargetVersionIsNormalizedToNullInMeta() {
        stubColumns(column("orders", "id", "int"));
        MigrationAssessmentDTO dto = dto("DM", "   ");

        MigrationAssessmentReportVO report = assessWith(dto);

        assertEquals(null, report.getMeta().getTargetVersion(),
                "空白版本不应作为字面量出现在导出报告表头里");
    }

    @Test
    void typeIssueCarriesAffectedColumnSamplesAndTableCount() {
        stubColumns(
                column("orders", "status", "enum('NEW','PAID')"),
                column("users", "level", "enum('A','B')"));

        MigrationAssessmentReportVO report = assess("DM", "8.1");

        MigrationAssessmentReportVO.TypeIssue enumIssue = report.getTypeIssues().stream()
                .filter(t -> "ENUM".equals(t.getSourceType()))
                .findFirst()
                .orElseThrow(() -> new AssertionError("缺少 ENUM 类型问题"));

        assertAll(
                () -> assertEquals(2, enumIssue.getAffectedCount()),
                () -> assertEquals(2, enumIssue.getAffectedTableCount(), "跨 orders/users 两张表"),
                () -> assertEquals(List.of("orders.status", "users.level"), enumIssue.getAffectedColumns(),
                        "受影响列应可下钻定位"),
                () -> assertEquals(false, enumIssue.getTruncated()));
    }

    @Test
    void affectedColumnSamplesAreCappedAndFlaggedTruncated() {
        Column[] columns = new Column[MigrationAssessmentReportVO.AFFECTED_COLUMN_SAMPLE_LIMIT + 5];
        for (int i = 0; i < columns.length; i++) {
            columns[i] = column("t" + i, "c" + i, "enum('A','B')");
        }
        stubColumns(columns);

        MigrationAssessmentReportVO report = assess("DM", "8.1");

        MigrationAssessmentReportVO.TypeIssue enumIssue = report.getTypeIssues().stream()
                .filter(t -> "ENUM".equals(t.getSourceType()))
                .findFirst()
                .orElseThrow(() -> new AssertionError("缺少 ENUM 类型问题"));

        assertAll(
                () -> assertEquals(columns.length, enumIssue.getAffectedCount(),
                        "总数不受样本上限影响"),
                () -> assertEquals(MigrationAssessmentReportVO.AFFECTED_COLUMN_SAMPLE_LIMIT,
                        enumIssue.getAffectedColumns().size(), "样本应封顶"),
                () -> assertEquals(true, enumIssue.getTruncated(),
                        "截断必须显式标注，否则用户以为只有这么多列"));
    }

    @Test
    void cleanScanIsNotMarkedPartial() {
        stubColumns(column("orders", "id", "int"));

        MigrationAssessmentReportVO report = assess("DM", "8.1");

        assertAll(
                () -> assertEquals(false, report.getPartial()),
                () -> assertTrue(report.getScanWarnings().isEmpty(),
                        "扫描完整时不应有降级告警: " + report.getScanWarnings()));
    }

    @Test
    void unsupportedSourceTypeIsReportedAsIncompleteNotClean() {
        DataSource kafka = mysqlDataSource();
        kafka.setDbType("KAFKA");
        when(dataSourceService.getById(1L)).thenReturn(kafka);

        MigrationAssessmentReportVO report = assess("DM", "8.1");

        assertAll(
                () -> assertTrue(report.getTypeIssues().isEmpty()),
                () -> assertEquals(true, report.getPartial(),
                        "不支持扫描的源类型必须标记为不完整，空列表不等于没问题"),
                () -> assertTrue(report.getScanWarnings().stream()
                                .anyMatch(w -> w.contains("KAFKA")),
                        "降级原因应指名不支持的源类型: " + report.getScanWarnings()));
    }

    @Test
    void columnScanFailureDegradesToEmptyReportInsteadOfThrowing() {
        when(jdbc.query(anyString(), any(RowMapper.class)))
                .thenThrow(new org.springframework.jdbc.BadSqlGrammarException(
                        "scan", "SELECT 1", new SQLException("information_schema 不可读")));

        MigrationAssessmentReportVO report = assess("DM", "8.1");

        assertAll(
                // 扫描失败 => 没有任何来自源库的证据，类型问题和真实对象问题都必须为空
                () -> assertTrue(report.getTypeIssues().isEmpty()),
                () -> assertTrue(report.getObjectIssues().stream()
                                .allMatch(o -> "VERSION_FEATURE".equals(o.getCategory())),
                        "扫描失败时不能凭空报告源库对象问题: " + report.getObjectIssues()),
                // 版本能力差异只取决于迁移方向，与扫描是否成功无关，所以仍会保留，
                // 总体风险也随之停在 HIGH —— 这比"扫描失败却报 LOW"安全得多。
                () -> assertEquals("HIGH", report.getOverallRisk()),
                // 关键: 降级后的空报告必须自证不可信，否则用户会当成"没问题"
                () -> assertEquals(true, report.getPartial(),
                        "扫描失败降级后必须标记 partial"),
                () -> assertTrue(report.getScanWarnings().stream()
                                .anyMatch(w -> w.contains("列类型") && w.contains("information_schema 不可读")),
                        "降级告警应保留失败原因: " + report.getScanWarnings()));
    }

    @Test
    void missingDataSourceIsRejectedBeforeConnecting() {
        when(dataSourceService.getById(1L)).thenReturn(null);

        IllegalArgumentException error = assertThrows(IllegalArgumentException.class,
                () -> assess("DM", "8.1"));

        assertAll(
                () -> assertTrue(error.getMessage().contains("数据源不存在: 1")),
                () -> verify(passwordCrypto, never()).decryptIfPresent(anyString()));
    }

    @Test
    void connectionFailureIsWrappedWithContext() {
        MigrationAssessmentDTO dto = dto("DM", "8.1");

        try (MockedStatic<DynamicDataSource> dynamicDataSource = mockStatic(DynamicDataSource.class)) {
            dynamicDataSource.when(() -> DynamicDataSource.getJdbcTemplate(any(DataSource.class), eq(DB)))
                    .thenThrow(new SQLException("connection refused"));

            RuntimeException error = assertThrows(RuntimeException.class, () -> service.assess(dto));

            assertAll(
                    () -> assertTrue(error.getMessage().contains("获取数据源连接失败")),
                    () -> assertTrue(error.getMessage().contains("connection refused")),
                    () -> assertNotNull(error.getCause()));
        }
    }

    @Test
    void passwordIsDecryptedOnACopyLeavingStoredEntityUntouched() {
        DataSource stored = mysqlDataSource();
        when(dataSourceService.getById(1L)).thenReturn(stored);
        stubColumns(column("orders", "id", "int"));

        assess("DM", "8.1");

        assertAll(
                () -> verify(passwordCrypto).decryptIfPresent("enc:password"),
                () -> assertEquals("enc:password", stored.getPassword(),
                        "解密应发生在副本上，不能改写库里的实体"));
    }

    @Test
    void explicitSourceVersionSkipsVersionProbe() {
        stubColumns(column("orders", "id", "int"));
        MigrationAssessmentDTO dto = dto("DM", "8.1");
        dto.setSourceVersion("5.7.44");

        assessWith(dto);

        verify(jdbc, never()).queryForObject("SELECT VERSION()", String.class);
    }

    // ── helpers ───────────────────────────────────────────────────────────

    private MigrationAssessmentReportVO assess(String targetDbType, String targetVersion) {
        return assessWith(dto(targetDbType, targetVersion));
    }

    private MigrationAssessmentReportVO assessWith(MigrationAssessmentDTO dto) {
        try (MockedStatic<DynamicDataSource> dynamicDataSource = mockStatic(DynamicDataSource.class)) {
            dynamicDataSource.when(() -> DynamicDataSource.getJdbcTemplate(any(DataSource.class), eq(DB)))
                    .thenReturn(jdbc);
            return service.assess(dto);
        }
    }

    /**
     * 让 mock 的 JdbcTemplate 返回 n 个存储过程给 scanMySQLRoutines 的 RowMapper。
     *
     * <p>走的是带 varargs 的 {@code query(sql, rowMapper, args)} 重载，与列扫描用的
     * 两参数重载不冲突，因此两个 stub 可以并存。
     */
    @SuppressWarnings("unchecked")
    private void stubProcedures(int count) {
        when(jdbc.query(anyString(), any(RowMapper.class), any(Object[].class))).thenAnswer(invocation -> {
            RowMapper<Object> mapper = invocation.getArgument(1);
            List<Object> rows = new ArrayList<>();
            for (int i = 0; i < count; i++) {
                ResultSet rs = mock(ResultSet.class);
                when(rs.getString("ROUTINE_NAME")).thenReturn("proc_" + i);
                when(rs.getString("ROUTINE_TYPE")).thenReturn("PROCEDURE");
                rows.add(mapper.mapRow(rs, i));
            }
            return rows;
        });
    }

    /** 让 mock 的 JdbcTemplate 把给定列喂给 scanColumns 的 RowMapper。 */
    @SuppressWarnings("unchecked")
    private void stubColumns(Column... columns) {
        when(jdbc.query(anyString(), any(RowMapper.class))).thenAnswer(invocation -> {
            RowMapper<Object> mapper = invocation.getArgument(1);
            List<Object> rows = new ArrayList<>();
            int rowNum = 0;
            for (Column column : columns) {
                rows.add(mapper.mapRow(resultSetFor(column), rowNum++));
            }
            return rows;
        });
    }

    private ResultSet resultSetFor(Column column) throws SQLException {
        ResultSet rs = mock(ResultSet.class);
        when(rs.getString("table_name")).thenReturn(column.table());
        when(rs.getString("column_name")).thenReturn(column.name());
        when(rs.getString("data_type")).thenReturn(column.dataType());
        return rs;
    }

    private MigrationAssessmentDTO dto(String targetDbType, String targetVersion) {
        MigrationAssessmentDTO dto = new MigrationAssessmentDTO();
        dto.setSourceConnectionId(1L);
        dto.setSourceDatabase(DB);
        dto.setTargetDbType(targetDbType);
        dto.setTargetVersion(targetVersion);
        return dto;
    }

    private DataSource mysqlDataSource() {
        DataSource dataSource = new DataSource();
        dataSource.setId(1L);
        dataSource.setName("office-mysql");
        dataSource.setDbType("MYSQL");
        dataSource.setPassword("enc:password");
        return dataSource;
    }

    private int issueCount(MigrationAssessmentReportVO report) {
        return report.getTypeIssues().size() + report.getObjectIssues().size();
    }

    private Column column(String table, String name, String dataType) {
        return new Column(table, name, dataType);
    }

    private record Column(String table, String name, String dataType) {
    }
}
