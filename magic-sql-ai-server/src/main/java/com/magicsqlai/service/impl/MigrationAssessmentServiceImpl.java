package com.magicsqlai.service.impl;

import com.magicsqlai.common.DbVersionHelper;
import com.magicsqlai.common.MigrationTypeRules;
import com.magicsqlai.common.TypeMappingHelper;
import com.magicsqlai.config.DynamicDataSource;
import com.magicsqlai.entity.DataSource;
import com.magicsqlai.enums.DbTypeEnum;
import com.magicsqlai.vo.MigrationAssessmentReportVO;
import com.magicsqlai.dto.MigrationAssessmentDTO;
import com.magicsqlai.service.DataSourceService;
import com.magicsqlai.service.DataSourcePasswordCrypto;
import com.magicsqlai.service.MigrationAssessmentService;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;

import java.util.*;
import java.util.stream.Collectors;
import java.util.stream.Stream;

/**
 * 迁移兼容性评估服务实现
 */
@Slf4j
@Service
@RequiredArgsConstructor
public class MigrationAssessmentServiceImpl implements MigrationAssessmentService {

    private final DataSourceService dataSourceService;
    private final DataSourcePasswordCrypto passwordCrypto;

    @Override
    public MigrationAssessmentReportVO assess(MigrationAssessmentDTO request) {
        DataSource ds = dataSourceService.getById(request.getSourceConnectionId());
        if (ds == null) {
            throw new IllegalArgumentException("数据源不存在: " + request.getSourceConnectionId());
        }

        String sourceDbType = ds.getDbType();
        String targetDbType = request.getTargetDbType();
        String database = request.getSourceDatabase();

        log.info("开始评估迁移: {} ({}) -> {}, database={}", ds.getName(), sourceDbType, targetDbType, database);

        JdbcTemplate jdbc;
        try {
            DataSource dsCopy = new DataSource();
            org.springframework.beans.BeanUtils.copyProperties(ds, dsCopy);
            dsCopy.setPassword(passwordCrypto.decryptIfPresent(ds.getPassword()));
            jdbc = DynamicDataSource.getJdbcTemplate(dsCopy, database);
        } catch (Exception e) {
            throw new RuntimeException("获取数据源连接失败: " + e.getMessage(), e);
        }

        // 0. 获取源数据库版本 (请求可显式覆盖，否则自动探测)
        String sourceVersion = request.getSourceVersion() != null && !request.getSourceVersion().isBlank()
                ? request.getSourceVersion()
                : getDbVersion(jdbc, sourceDbType);
        String targetVersion = request.getTargetVersion();
        log.info("源数据库版本: {}, 目标数据库版本: {}", sourceVersion, targetVersion);

        // 扫描降级收集器：任何一次扫描失败都要留痕，否则空报告和"无问题"无法区分
        ScanDiagnostics diagnostics = new ScanDiagnostics();

        // 1. 扫描所有表和列类型
        List<ColumnInfo> columns = scanColumns(jdbc, sourceDbType, database, diagnostics);

        // 2. 分析类型兼容性
        List<MigrationAssessmentReportVO.TypeIssue> typeIssues = analyzeTypeCompatibility(columns, sourceDbType, targetDbType);

        // 3. 扫描对象 (存储过程、触发器、序列)
        List<MigrationAssessmentReportVO.ObjectIssue> objectIssues = scanObjects(jdbc, sourceDbType, targetDbType, database, diagnostics);

        // 4. 版本特定兼容性检查
        objectIssues.addAll(checkVersionSpecificIssues(
                sourceDbType, sourceVersion, targetDbType, targetVersion, jdbc, database));

        // 每条对象问题都标注归类：真实对象 vs 目标库版本能力差异
        objectIssues.forEach(this::applyCategory);

        // 5. 综合风险评估
        String overallRisk = calculateOverallRisk(typeIssues, objectIssues);
        String estimatedEffort = estimateEffort(typeIssues, objectIssues);

        // 6. 生成建议
        List<MigrationAssessmentReportVO.Recommendation> recommendations = generateRecommendations(typeIssues, objectIssues, sourceDbType, targetDbType);

        int tableCount = (int) columns.stream()
                .map(c -> c.tableName)
                .distinct()
                .count();
        int totalObjects = tableCount + objectIssues.size();

        MigrationAssessmentReportVO.Meta meta = MigrationAssessmentReportVO.Meta.builder()
                .sourceName(ds.getName())
                .sourceDbType(sourceDbType)
                .sourceDatabase(database)
                .sourceVersion(sourceVersion)
                .targetDbType(targetDbType)
                .targetVersion(targetVersion == null || targetVersion.isBlank() ? null : targetVersion)
                .assessedAt(java.time.LocalDateTime.now().toString())
                .tableCount(tableCount)
                .columnCount(columns.size())
                .build();

        return MigrationAssessmentReportVO.builder()
                .overallRisk(overallRisk)
                .estimatedEffort(estimatedEffort)
                .totalObjects(totalObjects)
                .typeIssues(typeIssues)
                .objectIssues(objectIssues)
                .recommendations(recommendations)
                .meta(meta)
                .partial(!diagnostics.warnings.isEmpty())
                .scanWarnings(List.copyOf(diagnostics.warnings))
                .build();
    }

    /**
     * VERSION_FEATURE 条目描述的是目标库版本能力差异，不是源库里的某个对象。
     * 混在一起会让"对象兼容性"的计数和工作量估算失真。
     */
    private void applyCategory(MigrationAssessmentReportVO.ObjectIssue issue) {
        boolean versionFeature = "VERSION_FEATURE".equals(issue.getObjectType());
        issue.setCategory(versionFeature ? "VERSION_FEATURE" : "OBJECT");
    }

    /** 扫描降级留痕。空列表意味着所有扫描都真正执行成功。 */
    private static class ScanDiagnostics {
        final List<String> warnings = new ArrayList<>();

        void degraded(String scope, String reason) {
            warnings.add(scope + "扫描失败，该部分结果不完整: " + reason);
        }

        void unsupported(String scope) {
            warnings.add(scope);
        }
    }

    /**
     * 取最深层原因的消息。Spring 的 DataAccessException 家族 getMessage() 只给出
     * "bad SQL grammar [...]" 这类壳信息，真正可执行的原因（权限不足 / 表不存在 / 连接中断）
     * 在 cause 里；直接用 getMessage() 会让降级告警失去诊断价值。
     */
    private String rootCauseMessage(Exception e) {
        Throwable cause = e;
        while (cause.getCause() != null && cause.getCause() != cause) {
            cause = cause.getCause();
        }
        String deepest = cause.getMessage();
        String outer = e.getMessage();
        if (deepest == null || deepest.isBlank()) {
            return outer == null || outer.isBlank() ? e.getClass().getSimpleName() : outer;
        }
        if (cause == e || outer == null || outer.contains(deepest)) {
            return deepest;
        }
        return outer + " (根因: " + deepest + ")";
    }

    private String getDbVersion(JdbcTemplate jdbc, String dbType) {
        try {
            String upper = dbType.toUpperCase();

            if (upper.equals("MYSQL") || upper.equals("MARIADB") || upper.equals("TIDB") ||
                upper.equals("OCEANBASE") || upper.equals("DORIS") || upper.equals("STARROCKS") ||
                upper.equals("PERCONA") || upper.equals("PERCONA SERVER FOR MYSQL")) {
                return jdbc.queryForObject("SELECT VERSION()", String.class);
            }

            if (upper.equals("POSTGRESQL") || upper.equals("OPENGAUSS") || upper.equals("KINGBASE") ||
                upper.equals("KINGBASE_ES") || upper.equals("GAUSSDB") || upper.equals("COCKROACHDB")) {
                return jdbc.queryForObject("SELECT VERSION()", String.class);
            }

            if (upper.equals("ORACLE") || upper.equals("DM") || upper.equals("DAMENG") || upper.equals("OCEANBASE_ORACLE")) {
                return jdbc.queryForObject("SELECT BANNER FROM V$VERSION WHERE ROWNUM = 1", String.class);
            }

            if (upper.equals("SQLSERVER")) {
                return jdbc.queryForObject("SELECT @@VERSION", String.class);
            }

            return null;
        } catch (Exception e) {
            log.warn("获取数据库版本失败: {}", e.getMessage());
            return null;
        }
    }

    /**
     * 版本特定兼容性检查。
     * sourceVersion 由探测或请求覆盖得到；targetVersion 由用户在前端选择（可为空，为空按目标类型主流版本处理）。
     */
    private List<MigrationAssessmentReportVO.ObjectIssue> checkVersionSpecificIssues(
            String sourceDbType, String sourceVersion,
            String targetDbType, String targetVersion,
            JdbcTemplate jdbc, String database) {

        List<MigrationAssessmentReportVO.ObjectIssue> issues = new ArrayList<>();
        String src = sourceDbType == null ? "" : sourceDbType.toUpperCase();
        String tgt = targetDbType == null ? "" : targetDbType.toUpperCase();

        boolean srcIsMySqlFamily = src.equals("MYSQL") || src.equals("MARIADB") || src.equals("TIDB");
        boolean tgtIsOceanBaseMySql = tgt.equals("OCEANBASE");
        boolean tgtIsOceanBaseOracle = tgt.equals("OCEANBASE_ORACLE");
        boolean tgtIsDm = tgt.equals("DM") || tgt.equals("DAMENG");
        boolean tgtIsKingbase = tgt.equals("KINGBASE") || tgt.equals("KINGBASE_ES");

        // ── MySQL 家族 -> OceanBase (MySQL 模式) ──────────────────────────────
        if (srcIsMySqlFamily && tgtIsOceanBaseMySql) {
            boolean tgtIsOb3x = DbVersionHelper.isOceanBase3x(targetVersion);
            boolean tgtIsOb4Plus = DbVersionHelper.isOceanBase4OrNewer(targetVersion);

            // MySQL 5.5 -> OceanBase 4.x: 目标库更新，源侧缺失特性可在迁移后启用
            if (DbVersionHelper.isMySql55OrOlder(sourceVersion) && tgtIsOb4Plus) {
                issues.add(MigrationAssessmentReportVO.ObjectIssue.builder()
                        .objectType("VERSION_FEATURE")
                        .objectName("JSON / 生成列")
                        .risk("LOW")
                        .reason("源库 MySQL 5.5 不支持 JSON 与生成列，目标 OceanBase 4.x（兼容 MySQL 8.0）均支持")
                        .recommendation("迁移可直接进行；迁移后可考虑把存放 JSON 文本的 TEXT 列改造为 JSON 类型")
                        .build());

                issues.add(MigrationAssessmentReportVO.ObjectIssue.builder()
                        .objectType("VERSION_FEATURE")
                        .objectName("utf8mb3 字符集")
                        .risk("MEDIUM")
                        .reason("MySQL 5.5 的 utf8 实为 utf8mb3，无法存储 4 字节 emoji；OceanBase 4.x 默认 utf8mb4")
                        .recommendation("目标端建库统一使用 utf8mb4，注意索引前缀长度上限从 767 字节变化带来的建表差异")
                        .build());
            }

            // MySQL 8.0 -> OceanBase 3.x: 目标库更旧，8.0 新特性可能不支持
            if (DbVersionHelper.isMySql8OrNewer(sourceVersion) && tgtIsOb3x) {
                if (hasWindowFunctions(jdbc, database)) {
                    issues.add(MigrationAssessmentReportVO.ObjectIssue.builder()
                            .objectType("VERSION_FEATURE")
                            .objectName("窗口函数")
                            .risk("HIGH")
                            .reason("检测到源库使用窗口函数；OceanBase 3.x 兼容 MySQL 5.6/5.7，3.2 之前不支持窗口函数")
                            .recommendation("升级目标到 OceanBase 3.2+ 或 4.x，或将窗口函数改写为自连接/子查询")
                            .build());
                }

                issues.add(MigrationAssessmentReportVO.ObjectIssue.builder()
                        .objectType("VERSION_FEATURE")
                        .objectName("CTE (WITH 子句)")
                        .risk("HIGH")
                        .reason("MySQL 8.0 的公用表表达式与递归 CTE 在 OceanBase 3.x（MySQL 5.7 兼容级别）不支持")
                        .recommendation("改写为临时表或派生表；递归查询需用存储过程循环实现。建议优先升级目标到 4.x")
                        .build());

                issues.add(MigrationAssessmentReportVO.ObjectIssue.builder()
                        .objectType("VERSION_FEATURE")
                        .objectName("字符集与排序规则")
                        .risk("MEDIUM")
                        .reason("MySQL 8.0 默认 utf8mb4_0900_ai_ci，OceanBase 3.x 无该排序规则")
                        .recommendation("目标端改用 utf8mb4_general_ci 或 utf8mb4_bin，注意字符串比较与排序结果可能变化")
                        .build());

                issues.add(MigrationAssessmentReportVO.ObjectIssue.builder()
                        .objectType("VERSION_FEATURE")
                        .objectName("降级迁移方向")
                        .risk("MEDIUM")
                        .reason("本次为高版本到低版本迁移（MySQL 8.0 -> OceanBase 3.x），属于特性收缩方向")
                        .recommendation("务必在目标端回放全部业务 SQL 做兼容性验证，不要只验证结构与数据")
                        .build());
            }
        }

        // ── MySQL 家族 -> OceanBase (Oracle 模式) ────────────────────────────
        if (srcIsMySqlFamily && tgtIsOceanBaseOracle) {
            issues.add(MigrationAssessmentReportVO.ObjectIssue.builder()
                    .objectType("VERSION_FEATURE")
                    .objectName("MySQL 语法到 Oracle 模式")
                    .risk("HIGH")
                    .reason("目标为 OceanBase Oracle 模式，MySQL 的反引号、LIMIT、AUTO_INCREMENT、IFNULL 等均不可用")
                    .recommendation("使用「兼容性改写」工具批量转换语法；标识符默认大写需确认应用侧大小写敏感性")
                    .build());
        }

        // ── SQL Server -> OceanBase ──────────────────────────────────────────
        if (src.equals("SQLSERVER") && (tgtIsOceanBaseMySql || tgtIsOceanBaseOracle)) {
            String mode = tgtIsOceanBaseOracle ? "Oracle 模式" : "MySQL 模式";
            String rewriteTo = tgtIsOceanBaseOracle
                    ? "ROWNUM/FETCH FIRST、NVL、SUBSTR、|| 连接"
                    : "LIMIT、IFNULL、SUBSTRING、CONCAT() 连接";

            issues.add(MigrationAssessmentReportVO.ObjectIssue.builder()
                    .objectType("VERSION_FEATURE")
                    .objectName("T-SQL 语法 -> OceanBase " + mode)
                    .risk("HIGH")
                    .reason("T-SQL 专有语法（TOP、OUTPUT、PIVOT/UNPIVOT、方括号标识符、+ 字符串连接）在 OceanBase " + mode + " 不支持")
                    .recommendation("改写为 " + rewriteTo + "；方括号标识符需转为对应引用符")
                    .build());

            issues.add(MigrationAssessmentReportVO.ObjectIssue.builder()
                    .objectType("VERSION_FEATURE")
                    .objectName("T-SQL 存储过程与函数")
                    .risk("HIGH")
                    .reason("T-SQL 过程体（@变量、临时表 #tmp、TRY...CATCH、RAISERROR）与 OceanBase " + mode + " 过程语法不兼容")
                    .recommendation("逐个改写，优先用「兼容性改写」工具生成初稿后人工复核；复杂过程考虑上移到应用层")
                    .build());

            issues.add(MigrationAssessmentReportVO.ObjectIssue.builder()
                    .objectType("VERSION_FEATURE")
                    .objectName("数据类型差异")
                    .risk("MEDIUM")
                    .reason(tgtIsOceanBaseOracle
                            ? "NVARCHAR(MAX)/VARCHAR(MAX) -> CLOB，DATETIME2 -> TIMESTAMP，BIT -> NUMBER(1)，UNIQUEIDENTIFIER 无原生对应"
                            : "NVARCHAR(MAX)/VARCHAR(MAX) -> LONGTEXT，DATETIME2 -> DATETIME(6)，BIT -> TINYINT(1)，UNIQUEIDENTIFIER -> CHAR(36)")
                    .recommendation("确认精度损失：DATETIME2 最高 7 位小数秒，目标端最高 6 位")
                    .build());

            if (DbVersionHelper.isSqlServer2012OrNewer(sourceVersion)) {
                issues.add(MigrationAssessmentReportVO.ObjectIssue.builder()
                        .objectType("VERSION_FEATURE")
                        .objectName("SEQUENCE 与窗口函数")
                        .risk(tgtIsOceanBaseMySql && DbVersionHelper.isOceanBase3x(targetVersion) ? "HIGH" : "MEDIUM")
                        .reason("SQL Server 2012+ 的 SEQUENCE 与 OFFSET/FETCH 分页在 OceanBase " + mode + " 支持程度不同")
                        .recommendation(tgtIsOceanBaseOracle
                                ? "Oracle 模式原生支持 SEQUENCE，可直接映射"
                                : "MySQL 模式无 SEQUENCE，需改为 AUTO_INCREMENT 或用序列表模拟")
                        .build());
            }
        }

        // ── SQL Server -> 人大金仓 ───────────────────────────────────────────
        if (src.equals("SQLSERVER") && tgtIsKingbase) {
            boolean kbV8R6Plus = DbVersionHelper.isKingbaseV8R6OrNewer(targetVersion);

            issues.add(MigrationAssessmentReportVO.ObjectIssue.builder()
                    .objectType("VERSION_FEATURE")
                    .objectName("T-SQL 语法")
                    .risk("HIGH")
                    .reason("T-SQL 专有语法（TOP、OUTPUT、PIVOT、方括号标识符、+ 字符串连接）需改写为 PostgreSQL 风格")
                    .recommendation("TOP n -> LIMIT n，ISNULL -> COALESCE，GETDATE() -> CURRENT_TIMESTAMP，[x] -> \"x\"")
                    .build());

            issues.add(MigrationAssessmentReportVO.ObjectIssue.builder()
                    .objectType("VERSION_FEATURE")
                    .objectName("金仓兼容模式选择")
                    .risk("MEDIUM")
                    .reason("KingbaseES 支持 PG 模式与 Oracle 模式，两种模式下 T-SQL 的改写目标完全不同")
                    .recommendation("SQL Server 迁移建议选 PG 模式（语法距离更近），建库时确定，后续不可切换")
                    .build());

            if (!kbV8R6Plus) {
                issues.add(MigrationAssessmentReportVO.ObjectIssue.builder()
                        .objectType("VERSION_FEATURE")
                        .objectName("目标版本内核偏旧")
                        .risk("MEDIUM")
                        .reason("KingbaseES V8R3 基于 PostgreSQL 9.6，缺少 V8R6（PG 12）的过程语法增强与分区表改进")
                        .recommendation("如可选，优先选用 V8R6 及以上；否则避免使用 PG 10+ 特性（声明式分区、并行查询增强）")
                        .build());
            }
        }

        // ── SQL Server -> 达梦 ──────────────────────────────────────────────
        if (src.equals("SQLSERVER") && tgtIsDm) {
            issues.add(MigrationAssessmentReportVO.ObjectIssue.builder()
                    .objectType("VERSION_FEATURE")
                    .objectName("T-SQL 到 PL/SQL")
                    .risk("HIGH")
                    .reason("达梦兼容 Oracle PL/SQL，T-SQL 过程体需整体改写（@变量 -> 声明段、#临时表 -> 全局临时表、TRY...CATCH -> EXCEPTION）")
                    .recommendation("两种语法差异较大；建议用「兼容性改写」生成初稿后人工复核，复杂过程考虑重构到应用层")
                    .build());

            issues.add(MigrationAssessmentReportVO.ObjectIssue.builder()
                    .objectType("VERSION_FEATURE")
                    .objectName("标识符大小写")
                    .risk("MEDIUM")
                    .reason("SQL Server 默认不区分大小写，达梦默认将未加引号标识符转为大写")
                    .recommendation("建库时确认 CASE_SENSITIVE 参数，或统一在应用侧使用大写标识符")
                    .build());

            if (!DbVersionHelper.isDM8OrNewer(targetVersion)) {
                issues.add(MigrationAssessmentReportVO.ObjectIssue.builder()
                        .objectType("VERSION_FEATURE")
                        .objectName("IDENTITY 自增列")
                        .risk("MEDIUM")
                        .reason("SQL Server IDENTITY 列在 DM7 无直接对应（DM8 才提供 IDENTITY 语法）")
                        .recommendation("DM7 下改用序列 + 触发器；或升级目标到 DM8")
                        .build());
            }
        }

        // ── MySQL 家族 -> 达梦 ──────────────────────────────────────────────
        // 这是国内信创迁移最高频的方向，缺了它 DM7/DM8 评估结果完全一样
        if (srcIsMySqlFamily && tgtIsDm) {
            boolean dm8Plus = DbVersionHelper.isDM8OrNewer(targetVersion);

            issues.add(MigrationAssessmentReportVO.ObjectIssue.builder()
                    .objectType("VERSION_FEATURE")
                    .objectName("MySQL 语法到 DM (Oracle 兼容模式)")
                    .risk("HIGH")
                    .reason("达梦默认兼容 Oracle 语法：反引号标识符、LIMIT/OFFSET 分页、IFNULL、"
                            + "GROUP_CONCAT、INSERT ... ON DUPLICATE KEY UPDATE、DATE_FORMAT 均不可直接使用")
                    .recommendation("反引号 -> 双引号，LIMIT n -> ROWNUM 或 DM8 的 LIMIT 兼容语法，"
                            + "IFNULL -> NVL，GROUP_CONCAT -> WM_CONCAT/LISTAGG，"
                            + "ON DUPLICATE KEY -> MERGE INTO；可先用「兼容性改写」工具生成初稿")
                    .build());

            issues.add(MigrationAssessmentReportVO.ObjectIssue.builder()
                    .objectType("VERSION_FEATURE")
                    .objectName("标识符大小写")
                    .risk("HIGH")
                    .reason("Linux 下 MySQL 表名通常为小写，达梦默认把未加引号的标识符转为大写，"
                            + "迁移后应用按小写名访问会报「对象不存在」")
                    .recommendation("建库时设置 CASE_SENSITIVE=Y 保留原大小写，或统一改造应用侧标识符；"
                            + "该参数建库后不可更改，必须在建库前决定")
                    .build());

            issues.add(MigrationAssessmentReportVO.ObjectIssue.builder()
                    .objectType("VERSION_FEATURE")
                    .objectName("空字符串与 NULL 语义")
                    .risk("HIGH")
                    .reason("达梦沿用 Oracle 语义把 '' 视为 NULL，MySQL 视为有效值；"
                            + "NOT NULL 列存有空串会导入失败，且 col = '' 的查询条件在达梦恒为假")
                    .recommendation("迁移前把 '' 清洗为占位值或允许 NULL；SQL 中 col = '' 改为 col IS NULL")
                    .build());

            if (hasAutoIncrementColumns(jdbc, database)) {
                issues.add(MigrationAssessmentReportVO.ObjectIssue.builder()
                        .objectType("VERSION_FEATURE")
                        .objectName("AUTO_INCREMENT 自增列")
                        .risk(dm8Plus ? "MEDIUM" : "HIGH")
                        .reason(dm8Plus
                                ? "检测到源库使用 AUTO_INCREMENT；DM8 提供 IDENTITY 语法可对应，但需确认起始值与步长的迁移"
                                : "检测到源库使用 AUTO_INCREMENT；DM7 无 IDENTITY 语法，只能用序列 + 触发器模拟")
                        .recommendation(dm8Plus
                                ? "改写为 IDENTITY(seed, increment)，迁移后核对当前最大值以免主键冲突"
                                : "为每个自增列建序列 + BEFORE INSERT 触发器；或升级目标到 DM8 直接用 IDENTITY")
                        .build());
            }

            if (!dm8Plus && hasJsonColumns(jdbc, database)) {
                issues.add(MigrationAssessmentReportVO.ObjectIssue.builder()
                        .objectType("VERSION_FEATURE")
                        .objectName("JSON 类型与函数")
                        .risk("HIGH")
                        .reason("检测到源库存在 JSON 列；DM7 无 JSON 数据类型，"
                                + "JSON_EXTRACT / JSON_CONTAINS 等函数也无对应实现")
                        .recommendation("升级目标到 DM8（提供 JSON 支持），或降级为 CLOB 并把 JSON 解析上移到应用层")
                        .build());
            }
        }

        // ── MySQL 家族 -> 人大金仓 / openGauss / GaussDB ─────────────────────
        boolean tgtIsPgCompatible = tgtIsKingbase
                || tgt.equals("OPENGAUSS") || tgt.equals("GAUSSDB");
        if (srcIsMySqlFamily && tgtIsPgCompatible) {
            String tgtName = tgtIsKingbase ? "人大金仓" : (tgt.equals("OPENGAUSS") ? "openGauss" : "GaussDB");

            issues.add(MigrationAssessmentReportVO.ObjectIssue.builder()
                    .objectType("VERSION_FEATURE")
                    .objectName("MySQL 语法到 " + tgtName)
                    .risk("HIGH")
                    .reason("PostgreSQL 系不支持反引号标识符、IFNULL、GROUP_CONCAT、"
                            + "INSERT ... ON DUPLICATE KEY UPDATE、DATE_FORMAT 与隐式类型转换")
                    .recommendation("反引号 -> 双引号，IFNULL -> COALESCE，GROUP_CONCAT -> STRING_AGG，"
                            + "ON DUPLICATE KEY -> INSERT ... ON CONFLICT，"
                            + "并逐一检查依赖隐式转换的比较条件（PG 要求显式 CAST）")
                    .build());

            issues.add(MigrationAssessmentReportVO.ObjectIssue.builder()
                    .objectType("VERSION_FEATURE")
                    .objectName("排序规则与大小写敏感")
                    .risk("MEDIUM")
                    .reason("MySQL 默认 utf8mb4_general_ci 不区分大小写，" + tgtName
                            + " 默认排序规则区分大小写，WHERE / ORDER BY / UNIQUE 结果都会变化")
                    .recommendation("需要不区分大小写时改用 CITEXT 扩展或统一 LOWER() 后比较并建函数索引；"
                            + "唯一约束受影响的列要先排查重复数据")
                    .build());

            if (hasAutoIncrementColumns(jdbc, database)) {
                issues.add(MigrationAssessmentReportVO.ObjectIssue.builder()
                        .objectType("VERSION_FEATURE")
                        .objectName("AUTO_INCREMENT 自增列")
                        .risk("MEDIUM")
                        .reason("检测到源库使用 AUTO_INCREMENT；" + tgtName
                                + " 需改用 SERIAL/IDENTITY 或序列，二者的当前值不会随数据导入自动前进")
                        .recommendation("改为 GENERATED BY DEFAULT AS IDENTITY 或 SERIAL；"
                                + "导完数据后必须执行 setval() 把序列推到当前最大值，否则新增记录主键冲突")
                        .build());
            }

            if (tgtIsKingbase) {
                issues.add(MigrationAssessmentReportVO.ObjectIssue.builder()
                        .objectType("VERSION_FEATURE")
                        .objectName("金仓兼容模式选择")
                        .risk("MEDIUM")
                        .reason("KingbaseES 支持 PG 模式与 Oracle 模式，MySQL 迁移在两种模式下的改写目标不同")
                        .recommendation("MySQL 迁移建议选 PG 模式；该模式建库时确定，后续不可切换")
                        .build());

                if (!DbVersionHelper.isKingbaseV8R6OrNewer(targetVersion)) {
                    issues.add(MigrationAssessmentReportVO.ObjectIssue.builder()
                            .objectType("VERSION_FEATURE")
                            .objectName("目标版本内核偏旧")
                            .risk("MEDIUM")
                            .reason("KingbaseES V8R3 基于 PostgreSQL 9.6，缺少声明式分区、"
                                    + "INSERT ... ON CONFLICT 之后的增强与并行查询改进")
                            .recommendation("优先选用 V8R6 及以上；否则避免使用 PG 10+ 特性")
                            .build());
                }
            }
        }

        // ── Oracle -> 达梦：版本差异 ─────────────────────────────────────────
        if (src.equals("ORACLE") && tgtIsDm) {
            if (DbVersionHelper.isOracle12cOrNewer(sourceVersion) && !DbVersionHelper.isDM8OrNewer(targetVersion)) {
                if (hasIdentityColumns(jdbc)) {
                    issues.add(MigrationAssessmentReportVO.ObjectIssue.builder()
                            .objectType("VERSION_FEATURE")
                            .objectName("Identity 列")
                            .risk("MEDIUM")
                            .reason("检测到 Oracle 12c+ Identity 列，DM7 不支持该语法")
                            .recommendation("改用序列 + 触发器方式，或升级目标到 DM8")
                            .build());
                }

                issues.add(MigrationAssessmentReportVO.ObjectIssue.builder()
                        .objectType("VERSION_FEATURE")
                        .objectName("OFFSET/FETCH 分页")
                        .risk("MEDIUM")
                        .reason("Oracle 12c 的 OFFSET n ROWS FETCH NEXT m ROWS ONLY 在 DM7 支持不完整")
                        .recommendation("改写为 ROWNUM 嵌套子查询分页，或升级目标到 DM8")
                        .build());
            }
        }

        // ── Oracle -> 人大金仓：内核版本差异 ────────────────────────────────
        if (src.equals("ORACLE") && tgtIsKingbase && !DbVersionHelper.isKingbaseV8R6OrNewer(targetVersion)) {
            issues.add(MigrationAssessmentReportVO.ObjectIssue.builder()
                    .objectType("VERSION_FEATURE")
                    .objectName("目标版本内核偏旧")
                    .risk("MEDIUM")
                    .reason("KingbaseES V8R3 基于 PostgreSQL 9.6，Oracle 兼容层对 PL/SQL 包与集合类型的支持弱于 V8R6")
                    .recommendation("含 PACKAGE 的迁移优先选 V8R6 及以上")
                    .build());
        }

        // ── 通用：目标版本未指定 ─────────────────────────────────────────────
        boolean targetVersionSensitive = tgtIsOceanBaseMySql || tgtIsOceanBaseOracle || tgtIsDm || tgtIsKingbase;
        if (targetVersionSensitive && (targetVersion == null || targetVersion.isBlank())) {
            issues.add(MigrationAssessmentReportVO.ObjectIssue.builder()
                    .objectType("VERSION_FEATURE")
                    .objectName("未指定目标版本")
                    .risk("LOW")
                    .reason("未选择目标数据库版本，版本相关的兼容性差异（OceanBase 3.x/4.x、DM7/DM8、金仓 V8R3/V8R6）无法判定")
                    .recommendation("在评估表单中选择目标版本后重新评估，可获得更准确的风险清单")
                    .build());
        }

        return issues;
    }

    /**
     * 检测源库是否使用窗口函数。扫描视图定义与存储过程/函数体。
     * 注意：只能覆盖库内对象，应用侧 SQL 无法静态检测。
     */
    private boolean hasWindowFunctions(JdbcTemplate jdbc, String database) {
        String viewSql = """
            SELECT COUNT(*) FROM information_schema.VIEWS
            WHERE TABLE_SCHEMA = ?
              AND (UPPER(VIEW_DEFINITION) LIKE '%ROW_NUMBER%'
                   OR UPPER(VIEW_DEFINITION) LIKE '%RANK(%'
                   OR UPPER(VIEW_DEFINITION) LIKE '%DENSE_RANK%'
                   OR UPPER(VIEW_DEFINITION) LIKE '%LAG(%'
                   OR UPPER(VIEW_DEFINITION) LIKE '%LEAD(%'
                   OR UPPER(VIEW_DEFINITION) LIKE '%OVER (%'
                   OR UPPER(VIEW_DEFINITION) LIKE '%OVER(%')
            """;
        String routineSql = """
            SELECT COUNT(*) FROM information_schema.ROUTINES
            WHERE ROUTINE_SCHEMA = ?
              AND (UPPER(ROUTINE_DEFINITION) LIKE '%ROW_NUMBER%'
                   OR UPPER(ROUTINE_DEFINITION) LIKE '%RANK(%'
                   OR UPPER(ROUTINE_DEFINITION) LIKE '%DENSE_RANK%'
                   OR UPPER(ROUTINE_DEFINITION) LIKE '%LAG(%'
                   OR UPPER(ROUTINE_DEFINITION) LIKE '%LEAD(%'
                   OR UPPER(ROUTINE_DEFINITION) LIKE '%OVER (%'
                   OR UPPER(ROUTINE_DEFINITION) LIKE '%OVER(%')
            """;

        return countGreaterThanZero(jdbc, viewSql, database)
                || countGreaterThanZero(jdbc, routineSql, database);
    }

    private boolean countGreaterThanZero(JdbcTemplate jdbc, String sql, Object... args) {
        try {
            Integer count = jdbc.queryForObject(sql, Integer.class, args);
            return count != null && count > 0;
        } catch (Exception e) {
            log.debug("特性检测查询失败(忽略): {}", e.getMessage());
            return false;
        }
    }

    /** 检测 MySQL 家族源库是否存在 AUTO_INCREMENT 列 */
    private boolean hasAutoIncrementColumns(JdbcTemplate jdbc, String database) {
        String sql = """
            SELECT COUNT(*) FROM information_schema.COLUMNS
            WHERE TABLE_SCHEMA = ? AND EXTRA LIKE '%auto_increment%'
            """;
        return countGreaterThanZero(jdbc, sql, database);
    }

    /** 检测 MySQL 家族源库是否存在 JSON 列 */
    private boolean hasJsonColumns(JdbcTemplate jdbc, String database) {
        String sql = """
            SELECT COUNT(*) FROM information_schema.COLUMNS
            WHERE TABLE_SCHEMA = ? AND UPPER(DATA_TYPE) = 'JSON'
            """;
        return countGreaterThanZero(jdbc, sql, database);
    }

    private boolean hasIdentityColumns(JdbcTemplate jdbc) {
        try {
            // Oracle 12c+ Identity 列检查
            String sql = """
                SELECT COUNT(*) FROM USER_TAB_COLUMNS
                WHERE IDENTITY_COLUMN = 'YES'
                """;
            Integer count = jdbc.queryForObject(sql, Integer.class);
            return count != null && count > 0;
        } catch (Exception e) {
            return false;
        }
    }

    private List<ColumnInfo> scanColumns(JdbcTemplate jdbc, String dbType, String database,
                                         ScanDiagnostics diagnostics) {
        if (!isColumnScanSupported(dbType)) {
            diagnostics.unsupported("暂不支持扫描 " + dbType + " 的列类型，类型兼容性结果为空不代表没有问题");
            return Collections.emptyList();
        }
        try {
            String sql = buildColumnScanSql(dbType, database);
            return jdbc.query(sql, (rs, rowNum) -> {
                ColumnInfo info = new ColumnInfo();
                info.tableName = rs.getString("table_name");
                info.columnName = rs.getString("column_name");
                info.dataType = rs.getString("data_type");
                return info;
            });
        } catch (Exception e) {
            log.warn("扫描列类型失败: {}", e.getMessage());
            diagnostics.degraded("列类型", rootCauseMessage(e));
            return Collections.emptyList();
        }
    }

    private boolean isColumnScanSupported(String dbType) {
        if (dbType == null) return false;
        String upper = dbType.toUpperCase();
        return upper.equals("MYSQL") || upper.equals("MARIADB") || upper.equals("TIDB")
                || upper.equals("DORIS") || upper.equals("STARROCKS") || upper.equals("OCEANBASE")
                || upper.equals("PERCONA") || upper.equals("PERCONA SERVER FOR MYSQL")
                || upper.equals("POSTGRESQL") || upper.equals("OPENGAUSS") || upper.equals("GAUSSDB")
                || upper.equals("KINGBASE") || upper.equals("KINGBASE_ES") || upper.equals("COCKROACHDB")
                || upper.equals("ORACLE") || upper.equals("DM") || upper.equals("DAMENG")
                || upper.equals("OCEANBASE_ORACLE") || upper.equals("SQLSERVER");
    }

    private String buildColumnScanSql(String dbType, String database) {
        String upper = dbType.toUpperCase();

        if (upper.equals("MYSQL") || upper.equals("MARIADB") || upper.equals("TIDB") ||
            upper.equals("DORIS") || upper.equals("STARROCKS") || upper.equals("OCEANBASE") ||
            upper.equals("PERCONA") || upper.equals("PERCONA SERVER FOR MYSQL")) {
            return """
                SELECT TABLE_NAME as table_name, COLUMN_NAME as column_name,
                       COLUMN_TYPE as data_type
                FROM information_schema.COLUMNS
                WHERE TABLE_SCHEMA = '%s'
                ORDER BY TABLE_NAME, ORDINAL_POSITION
                """.formatted(database);
        }

        if (upper.equals("POSTGRESQL") || upper.equals("OPENGAUSS") || upper.equals("GAUSSDB") ||
            upper.equals("KINGBASE") || upper.equals("KINGBASE_ES") || upper.equals("COCKROACHDB")) {
            return """
                SELECT table_name, column_name,
                       CASE
                         WHEN character_maximum_length IS NOT NULL
                           THEN udt_name || '(' || character_maximum_length || ')'
                         WHEN numeric_precision IS NOT NULL
                           THEN udt_name || '(' || numeric_precision || ',' || numeric_scale || ')'
                         ELSE udt_name
                       END as data_type
                FROM information_schema.columns
                WHERE table_catalog = '%s' AND table_schema = 'public'
                ORDER BY table_name, ordinal_position
                """.formatted(database);
        }

        if (upper.equals("ORACLE") || upper.equals("DM") || upper.equals("DAMENG") || upper.equals("OCEANBASE_ORACLE")) {
            return """
                SELECT TABLE_NAME as table_name, COLUMN_NAME as column_name,
                       DATA_TYPE ||
                       CASE
                         WHEN DATA_TYPE IN ('VARCHAR2', 'NVARCHAR2', 'CHAR', 'NCHAR')
                           THEN '(' || DATA_LENGTH || ')'
                         WHEN DATA_TYPE = 'NUMBER' AND DATA_PRECISION IS NOT NULL
                           THEN '(' || DATA_PRECISION || ',' || DATA_SCALE || ')'
                         ELSE ''
                       END as data_type
                FROM USER_TAB_COLUMNS
                ORDER BY TABLE_NAME, COLUMN_ID
                """;
        }

        if (upper.equals("SQLSERVER")) {
            return """
                SELECT t.name as table_name, c.name as column_name,
                       tp.name +
                       CASE
                         WHEN tp.name IN ('varchar', 'nvarchar', 'char', 'nchar')
                           THEN '(' + CAST(c.max_length as varchar) + ')'
                         WHEN tp.name IN ('decimal', 'numeric')
                           THEN '(' + CAST(c.precision as varchar) + ',' + CAST(c.scale as varchar) + ')'
                         ELSE ''
                       END as data_type
                FROM sys.tables t
                JOIN sys.columns c ON t.object_id = c.object_id
                JOIN sys.types tp ON c.user_type_id = tp.user_type_id
                WHERE t.type = 'U'
                ORDER BY t.name, c.column_id
                """;
        }

        // Fallback: 返回空结果
        return "SELECT '' as table_name, '' as column_name, '' as data_type WHERE 1=0";
    }

    private List<MigrationAssessmentReportVO.TypeIssue> analyzeTypeCompatibility(
            List<ColumnInfo> columns, String sourceDbType, String targetDbType) {

        Map<String, TypeMappingHelper.TypeMappingResult> mappings = new HashMap<>();
        Map<String, Integer> countMap = new HashMap<>();
        // 保留受影响列明细：只给"影响 N 列"用户无法定位到要改哪里
        Map<String, List<String>> affectedColumns = new LinkedHashMap<>();
        Map<String, Set<String>> affectedTables = new HashMap<>();
        // 迁移专用规则命中的额外提示（按声明类型判定，去重后并入 warning）
        Map<String, Set<String>> ruleMessages = new LinkedHashMap<>();
        Map<String, String> ruleRisk = new HashMap<>();
        // 触发了最高风险的列优先进样例：否则用户看到的是按扫描顺序的头几列，未必是要改的那几列
        Map<String, List<String>> riskyColumns = new LinkedHashMap<>();

        for (ColumnInfo col : columns) {
            String sourceType = normalizeType(col.dataType);
            String key = sourceType;

            if (!mappings.containsKey(key)) {
                mappings.put(key, TypeMappingHelper.mapType(sourceType, sourceDbType, targetDbType));
            }
            countMap.merge(key, 1, Integer::sum);

            List<String> samples = affectedColumns.computeIfAbsent(key, k -> new ArrayList<>());
            if (samples.size() < MigrationAssessmentReportVO.AFFECTED_COLUMN_SAMPLE_LIMIT) {
                samples.add(qualifiedColumn(col));
            }
            affectedTables.computeIfAbsent(key, k -> new LinkedHashSet<>())
                    .add(col.tableName == null ? "" : col.tableName);

            // 用原始声明类型（含长度/UNSIGNED）判定：normalizeType 已经把这些信息丢了
            List<MigrationTypeRules.TypeFinding> findings =
                    MigrationTypeRules.evaluate(col.dataType, sourceDbType, targetDbType);
            if (findings.isEmpty()) continue;

            Set<String> messages = ruleMessages.computeIfAbsent(key, k -> new LinkedHashSet<>());
            for (var f : findings) {
                messages.add(f.getMessage());
                ruleRisk.merge(key, f.getRisk(), MigrationAssessmentServiceImpl::higherRisk);
            }
            String worst = findings.stream().map(MigrationTypeRules.TypeFinding::getRisk)
                    .reduce(MigrationAssessmentServiceImpl::higherRisk).orElse("LOW");
            if (RISK_RANK.getOrDefault(worst, 0) >= RISK_RANK.get("MEDIUM")) {
                List<String> risky = riskyColumns.computeIfAbsent(key, k -> new ArrayList<>());
                if (risky.size() < MigrationAssessmentReportVO.AFFECTED_COLUMN_SAMPLE_LIMIT) {
                    risky.add(qualifiedColumn(col));
                }
            }
        }

        return mappings.entrySet().stream()
                .map(e -> {
                    String sourceType = e.getKey();
                    TypeMappingHelper.TypeMappingResult result = e.getValue();
                    String warning = result.getWarning();

                    String risk;
                    if (warning == null) {
                        risk = "LOW";
                    } else if (warning.contains("手动") || warning.contains("ENUM") || warning.contains("SET")) {
                        risk = "MEDIUM";
                    } else {
                        risk = "LOW";
                    }

                    // 迁移规则命中时，风险取两者更高者，提示合并（mapType 的提示在前）
                    Set<String> extra = ruleMessages.getOrDefault(sourceType, Set.of());
                    if (!extra.isEmpty()) {
                        risk = higherRisk(risk, ruleRisk.getOrDefault(sourceType, "LOW"));
                        String merged = String.join("；", extra);
                        warning = (warning == null || warning.isBlank()) ? merged : warning + "；" + merged;
                    }

                    int total = countMap.get(sourceType);
                    // 命中风险的列优先展示，不足则用扫描顺序的样例补齐
                    List<String> samples = new ArrayList<>(riskyColumns.getOrDefault(sourceType, List.of()));
                    for (String s : affectedColumns.getOrDefault(sourceType, List.of())) {
                        if (samples.size() >= MigrationAssessmentReportVO.AFFECTED_COLUMN_SAMPLE_LIMIT) break;
                        if (!samples.contains(s)) samples.add(s);
                    }

                    return MigrationAssessmentReportVO.TypeIssue.builder()
                            .sourceType(sourceType)
                            .targetType(result.getTargetType())
                            .risk(risk)
                            .warning(warning != null ? warning : "兼容")
                            .affectedCount(total)
                            .affectedTableCount(affectedTables.getOrDefault(sourceType, Set.of()).size())
                            .affectedColumns(List.copyOf(samples))
                            .truncated(total > samples.size())
                            .build();
                })
                .filter(issue -> issue.getWarning() != null && !issue.getWarning().equals("兼容"))
                // 按风险语义排序，不能按字符串：字典序下 LOW 会排在 MEDIUM 之前
                .sorted(Comparator.comparingInt(
                                (MigrationAssessmentReportVO.TypeIssue i) -> RISK_RANK.getOrDefault(i.getRisk(), 0))
                        .thenComparingInt(MigrationAssessmentReportVO.TypeIssue::getAffectedCount)
                        .reversed())
                .collect(Collectors.toList());
    }

    /** 风险等级语义序，用于排序与聚合取最高 */
    private static final Map<String, Integer> RISK_RANK =
            Map.of("LOW", 1, "MEDIUM", 2, "HIGH", 3, "CRITICAL", 4);

    /** 跨族迁移下，需人工改写的源库对象达到此数量即判为 CRITICAL，详见 {@link #calculateOverallRisk} */
    static final int REWRITE_OBJECTS_CRITICAL_THRESHOLD = 10;

    private static String higherRisk(String a, String b) {
        return RISK_RANK.getOrDefault(a, 0) >= RISK_RANK.getOrDefault(b, 0) ? a : b;
    }

    private String qualifiedColumn(ColumnInfo col) {
        String table = col.tableName == null ? "" : col.tableName;
        String column = col.columnName == null ? "" : col.columnName;
        return table.isEmpty() ? column : table + "." + column;
    }

    private String normalizeType(String dataType) {
        if (dataType == null) return "UNKNOWN";

        // 去掉长度/精度: VARCHAR(255) -> VARCHAR
        String type = dataType.toUpperCase().replaceAll("\\(.*\\)", "").trim();

        // 去掉 UNSIGNED 等修饰符
        type = type.replaceAll("\\s+UNSIGNED", "").replaceAll("\\s+SIGNED", "").trim();

        return type;
    }

    private List<MigrationAssessmentReportVO.ObjectIssue> scanObjects(
            JdbcTemplate jdbc, String sourceDbType, String targetDbType, String database,
            ScanDiagnostics diagnostics) {

        List<MigrationAssessmentReportVO.ObjectIssue> issues = new ArrayList<>();

        String upper = sourceDbType.toUpperCase();

        // 存储过程和函数
        if (upper.equals("ORACLE") || upper.equals("DM") || upper.equals("DAMENG") || upper.equals("OCEANBASE_ORACLE")) {
            issues.addAll(scanOracleProcedures(jdbc, targetDbType, diagnostics));
            issues.addAll(scanOracleTriggers(jdbc, targetDbType, diagnostics));
            issues.addAll(scanOracleSequences(jdbc, targetDbType, diagnostics));
        } else if (upper.equals("MYSQL") || upper.equals("MARIADB")
                || upper.equals("PERCONA") || upper.equals("PERCONA SERVER FOR MYSQL")) {
            issues.addAll(scanMySQLRoutines(jdbc, database, targetDbType, diagnostics));
            issues.addAll(scanMySQLTriggers(jdbc, database, targetDbType, diagnostics));
        } else if (upper.equals("POSTGRESQL") || upper.equals("OPENGAUSS") || upper.equals("KINGBASE") || upper.equals("KINGBASE_ES")) {
            issues.addAll(scanPgFunctions(jdbc, targetDbType, diagnostics));
            issues.addAll(scanPgTriggers(jdbc, targetDbType, diagnostics));
        } else if (upper.equals("SQLSERVER")) {
            issues.addAll(scanSqlServerProcedures(jdbc, targetDbType, diagnostics));
            issues.addAll(scanSqlServerTriggers(jdbc, targetDbType, diagnostics));
        } else {
            diagnostics.unsupported("暂不支持扫描 " + sourceDbType
                    + " 的存储过程/触发器/序列，对象兼容性结果为空不代表没有问题");
        }

        return issues;
    }

    private List<MigrationAssessmentReportVO.ObjectIssue> scanOracleProcedures(JdbcTemplate jdbc, String targetDbType, ScanDiagnostics diagnostics) {
        try {
            String sql = """
                SELECT OBJECT_NAME, OBJECT_TYPE
                FROM USER_OBJECTS
                WHERE OBJECT_TYPE IN ('PROCEDURE', 'FUNCTION', 'PACKAGE', 'PACKAGE BODY')
                ORDER BY OBJECT_NAME
                """;

            return jdbc.query(sql, (rs, rowNum) -> {
                String name = rs.getString("OBJECT_NAME");
                String type = rs.getString("OBJECT_TYPE");

                boolean isOracleTarget = targetDbType.toUpperCase().matches("ORACLE|DM|DAMENG|OCEANBASE_ORACLE");

                if (isOracleTarget) {
                    return null; // 目标也是 Oracle-like,无风险
                }

                String risk = type.equals("PACKAGE") || type.equals("PACKAGE BODY") ? "HIGH" : "MEDIUM";
                String reason = type.equals("PACKAGE") ? "目标库不支持 Package" : "PL/SQL 语法需改写";
                String recommendation = type.equals("PACKAGE")
                    ? "拆分为独立存储过程/函数"
                    : "人工检查语法差异，使用 AI 辅助改写";

                return MigrationAssessmentReportVO.ObjectIssue.builder()
                        .objectType(type)
                        .objectName(name)
                        .risk(risk)
                        .reason(reason)
                        .recommendation(recommendation)
                        .build();
            }).stream().filter(Objects::nonNull).toList();

        } catch (Exception e) {
            log.warn("扫描 Oracle 存储过程失败: {}", e.getMessage());
            diagnostics.degraded("Oracle 存储过程/函数", rootCauseMessage(e));
            return Collections.emptyList();
        }
    }

    private List<MigrationAssessmentReportVO.ObjectIssue> scanOracleTriggers(JdbcTemplate jdbc, String targetDbType, ScanDiagnostics diagnostics) {
        try {
            String sql = "SELECT TRIGGER_NAME FROM USER_TRIGGERS";
            List<String> triggers = jdbc.queryForList(sql, String.class);

            boolean isOracleTarget = targetDbType.toUpperCase().matches("ORACLE|DM|DAMENG|OCEANBASE_ORACLE");

            return triggers.stream()
                    .map(name -> MigrationAssessmentReportVO.ObjectIssue.builder()
                            .objectType("TRIGGER")
                            .objectName(name)
                            .risk(isOracleTarget ? "LOW" : "MEDIUM")
                            .reason(isOracleTarget ? "语法兼容" : "触发器语法差异")
                            .recommendation(isOracleTarget ? "直接迁移" : "人工检查触发器体")
                            .build())
                    .toList();
        } catch (Exception e) {
            log.warn("扫描 Oracle 触发器失败: {}", e.getMessage());
            diagnostics.degraded("Oracle 触发器", rootCauseMessage(e));
            return Collections.emptyList();
        }
    }

    private List<MigrationAssessmentReportVO.ObjectIssue> scanOracleSequences(JdbcTemplate jdbc, String targetDbType, ScanDiagnostics diagnostics) {
        try {
            String sql = "SELECT SEQUENCE_NAME FROM USER_SEQUENCES";
            List<String> sequences = jdbc.queryForList(sql, String.class);

            String upper = targetDbType.toUpperCase();
            boolean supportsSequence = upper.matches("ORACLE|DM|DAMENG|OCEANBASE_ORACLE|POSTGRESQL|OPENGAUSS|KINGBASE|KINGBASE_ES|GAUSSDB");

            return sequences.stream()
                    .map(name -> MigrationAssessmentReportVO.ObjectIssue.builder()
                            .objectType("SEQUENCE")
                            .objectName(name)
                            .risk(supportsSequence ? "LOW" : "MEDIUM")
                            .reason(supportsSequence ? "目标库支持序列" : "目标库不支持序列")
                            .recommendation(supportsSequence ? "直接迁移" : "改用 AUTO_INCREMENT 或触发器")
                            .build())
                    .toList();
        } catch (Exception e) {
            log.warn("扫描 Oracle 序列失败: {}", e.getMessage());
            diagnostics.degraded("Oracle 序列", rootCauseMessage(e));
            return Collections.emptyList();
        }
    }

    private List<MigrationAssessmentReportVO.ObjectIssue> scanMySQLRoutines(JdbcTemplate jdbc, String database, String targetDbType, ScanDiagnostics diagnostics) {
        try {
            String sql = """
                SELECT ROUTINE_NAME, ROUTINE_TYPE
                FROM information_schema.ROUTINES
                WHERE ROUTINE_SCHEMA = ?
                """;

            return jdbc.query(sql, (rs, rowNum) -> {
                String name = rs.getString("ROUTINE_NAME");
                String type = rs.getString("ROUTINE_TYPE");

                boolean isMySQLTarget = targetDbType.toUpperCase().matches("MYSQL|MARIADB|TIDB|OCEANBASE|DORIS|STARROCKS");

                if (isMySQLTarget) {
                    return null;
                }

                return MigrationAssessmentReportVO.ObjectIssue.builder()
                        .objectType(type)
                        .objectName(name)
                        .risk("MEDIUM")
                        .reason("存储过程语法差异")
                        .recommendation("人工检查 MySQL 特有语法")
                        .build();
            }, database).stream().filter(Objects::nonNull).toList();

        } catch (Exception e) {
            log.warn("扫描 MySQL 存储过程失败: {}", e.getMessage());
            diagnostics.degraded("MySQL 存储过程/函数", rootCauseMessage(e));
            return Collections.emptyList();
        }
    }

    private List<MigrationAssessmentReportVO.ObjectIssue> scanMySQLTriggers(JdbcTemplate jdbc, String database, String targetDbType, ScanDiagnostics diagnostics) {
        try {
            String sql = "SELECT TRIGGER_NAME FROM information_schema.TRIGGERS WHERE TRIGGER_SCHEMA = ?";
            List<String> triggers = jdbc.queryForList(sql, String.class, database);

            boolean isMySQLTarget = targetDbType.toUpperCase().matches("MYSQL|MARIADB|TIDB|OCEANBASE");

            return triggers.stream()
                    .map(name -> MigrationAssessmentReportVO.ObjectIssue.builder()
                            .objectType("TRIGGER")
                            .objectName(name)
                            .risk(isMySQLTarget ? "LOW" : "MEDIUM")
                            .reason(isMySQLTarget ? "语法兼容" : "触发器语法差异")
                            .recommendation(isMySQLTarget ? "直接迁移" : "人工检查")
                            .build())
                    .toList();
        } catch (Exception e) {
            log.warn("扫描 MySQL 触发器失败: {}", e.getMessage());
            diagnostics.degraded("MySQL 触发器", rootCauseMessage(e));
            return Collections.emptyList();
        }
    }

    private List<MigrationAssessmentReportVO.ObjectIssue> scanPgFunctions(JdbcTemplate jdbc, String targetDbType, ScanDiagnostics diagnostics) {
        try {
            String sql = """
                SELECT proname, prokind
                FROM pg_proc p
                JOIN pg_namespace n ON p.pronamespace = n.oid
                WHERE n.nspname = 'public'
                """;

            return jdbc.query(sql, (rs, rowNum) -> {
                String name = rs.getString("proname");
                String kind = rs.getString("prokind");
                String type = kind.equals("p") ? "PROCEDURE" : "FUNCTION";

                boolean isPgTarget = targetDbType.toUpperCase().matches("POSTGRESQL|OPENGAUSS|KINGBASE|KINGBASE_ES|GAUSSDB|COCKROACHDB");

                if (isPgTarget) {
                    return null;
                }

                return MigrationAssessmentReportVO.ObjectIssue.builder()
                        .objectType(type)
                        .objectName(name)
                        .risk("MEDIUM")
                        .reason("PostgreSQL 函数语法差异")
                        .recommendation("人工检查 PL/pgSQL 语法")
                        .build();
            }).stream().filter(Objects::nonNull).toList();

        } catch (Exception e) {
            log.warn("扫描 PostgreSQL 函数失败: {}", e.getMessage());
            diagnostics.degraded("PostgreSQL 函数", rootCauseMessage(e));
            return Collections.emptyList();
        }
    }

    private List<MigrationAssessmentReportVO.ObjectIssue> scanPgTriggers(JdbcTemplate jdbc, String targetDbType, ScanDiagnostics diagnostics) {
        try {
            String sql = "SELECT tgname FROM pg_trigger WHERE tgisinternal = false";
            List<String> triggers = jdbc.queryForList(sql, String.class);

            boolean isPgTarget = targetDbType.toUpperCase().matches("POSTGRESQL|OPENGAUSS|KINGBASE|KINGBASE_ES|GAUSSDB");

            return triggers.stream()
                    .map(name -> MigrationAssessmentReportVO.ObjectIssue.builder()
                            .objectType("TRIGGER")
                            .objectName(name)
                            .risk(isPgTarget ? "LOW" : "MEDIUM")
                            .reason(isPgTarget ? "语法兼容" : "触发器语法差异")
                            .recommendation(isPgTarget ? "直接迁移" : "人工检查")
                            .build())
                    .toList();
        } catch (Exception e) {
            log.warn("扫描 PostgreSQL 触发器失败: {}", e.getMessage());
            diagnostics.degraded("PostgreSQL 触发器", rootCauseMessage(e));
            return Collections.emptyList();
        }
    }

    private List<MigrationAssessmentReportVO.ObjectIssue> scanSqlServerProcedures(JdbcTemplate jdbc, String targetDbType, ScanDiagnostics diagnostics) {
        try {
            String sql = """
                SELECT name, type_desc
                FROM sys.objects
                WHERE type IN ('P', 'FN', 'IF', 'TF')
                """;

            return jdbc.query(sql, (rs, rowNum) -> {
                String name = rs.getString("name");
                String typeDesc = rs.getString("type_desc");

                boolean isSqlServerTarget = targetDbType.toUpperCase().equals("SQLSERVER");

                if (isSqlServerTarget) {
                    return null;
                }

                return MigrationAssessmentReportVO.ObjectIssue.builder()
                        .objectType(typeDesc)
                        .objectName(name)
                        .risk("MEDIUM")
                        .reason("T-SQL 语法差异")
                        .recommendation("人工检查 SQL Server 特有语法")
                        .build();
            }).stream().filter(Objects::nonNull).toList();

        } catch (Exception e) {
            log.warn("扫描 SQL Server 存储过程失败: {}", e.getMessage());
            diagnostics.degraded("SQL Server 存储过程/函数", rootCauseMessage(e));
            return Collections.emptyList();
        }
    }

    private List<MigrationAssessmentReportVO.ObjectIssue> scanSqlServerTriggers(JdbcTemplate jdbc, String targetDbType, ScanDiagnostics diagnostics) {
        try {
            String sql = "SELECT name FROM sys.triggers WHERE is_disabled = 0";
            List<String> triggers = jdbc.queryForList(sql, String.class);

            boolean isSqlServerTarget = targetDbType.toUpperCase().equals("SQLSERVER");

            return triggers.stream()
                    .map(name -> MigrationAssessmentReportVO.ObjectIssue.builder()
                            .objectType("TRIGGER")
                            .objectName(name)
                            .risk(isSqlServerTarget ? "LOW" : "MEDIUM")
                            .reason(isSqlServerTarget ? "语法兼容" : "触发器语法差异")
                            .recommendation(isSqlServerTarget ? "直接迁移" : "人工检查")
                            .build())
                    .toList();
        } catch (Exception e) {
            log.warn("扫描 SQL Server 触发器失败: {}", e.getMessage());
            diagnostics.degraded("SQL Server 触发器", rootCauseMessage(e));
            return Collections.emptyList();
        }
    }

    /**
     * 汇总总体风险。
     *
     * <p>证据类问题（类型问题、库内真实对象）与版本能力提示分开计数：前者是"你的库里确实有这个东西"，
     * 后者是"这两个库之间本来就有这个差异"。像 MySQL→达梦 这种方向，语法改写/标识符大小写/空串语义
     * 三条 HIGH 是无条件成立的，如果和证据类问题同权，任何一次 MySQL→达梦 评估都会直接顶到 CRITICAL，
     * 总体风险就失去了区分度。因此版本能力提示可以把结论抬到 HIGH，但单靠它们不足以判定 CRITICAL。
     */
    private String calculateOverallRisk(
            List<MigrationAssessmentReportVO.TypeIssue> typeIssues,
            List<MigrationAssessmentReportVO.ObjectIssue> objectIssues) {

        List<String> evidenceRisks = new ArrayList<>();
        typeIssues.forEach(t -> evidenceRisks.add(t.getRisk()));
        objectIssues.stream()
                .filter(o -> !"VERSION_FEATURE".equals(o.getCategory()))
                .forEach(o -> evidenceRisks.add(o.getRisk()));

        List<String> versionRisks = objectIssues.stream()
                .filter(o -> "VERSION_FEATURE".equals(o.getCategory()))
                .map(MigrationAssessmentReportVO.ObjectIssue::getRisk)
                .toList();

        long evidenceHigh = evidenceRisks.stream().filter(r -> "HIGH".equals(r) || "CRITICAL".equals(r)).count();
        long evidenceMedium = evidenceRisks.stream().filter("MEDIUM"::equals).count();
        long versionHigh = versionRisks.stream().filter(r -> "HIGH".equals(r) || "CRITICAL".equals(r)).count();
        long versionMedium = versionRisks.stream().filter("MEDIUM"::equals).count();

        // 需要人工改写的源库对象数量：CRITICAL 与 HIGH 的真正分界是"改造量大到要重新评估迁移方案"，
        // 而不是"有没有出现某一条 HIGH"。用真实对象数做这个判据，比数风险标签更贴近工作量。
        long rewriteObjects = objectIssues.stream()
                .filter(o -> !"VERSION_FEATURE".equals(o.getCategory()))
                .count();

        if (evidenceHigh >= 3) return "CRITICAL";
        // 版本方向本身需要全局改写（跨族迁移都会命中至少一条 HIGH），同时库里还有大量待改写对象
        // —— 这已经不是逐点修补能收尾的迁移。
        //
        // 两个判据都不能单独用：
        // - 只看 evidenceHigh >= 1 + versionHigh：MySQL→达梦 的 versionHigh 恒为 3，
        //   一列 JSON 就会把结论顶到 CRITICAL；
        // - 只看 rewriteObjects：MySQL→TiDB 同族迁移里，存储过程基本可以原样搬，不该因为数量多就 CRITICAL。
        //
        // 阈值也不能按"某个分支写了几条 HIGH"来定：达梦分支写 3 条、金仓分支写 1 条，
        // 但同样 21 个待改写存储过程的改造量是一样的，评级不应因此不同。
        if (versionHigh >= 1 && rewriteObjects >= REWRITE_OBJECTS_CRITICAL_THRESHOLD) return "CRITICAL";
        if (evidenceHigh >= 1 || versionHigh >= 1) return "HIGH";
        if (evidenceMedium + versionMedium >= 5) return "MEDIUM";
        if (evidenceMedium >= 1 || versionMedium >= 1) return "LOW";
        return "LOW";
    }

    private String estimateEffort(
            List<MigrationAssessmentReportVO.TypeIssue> typeIssues,
            List<MigrationAssessmentReportVO.ObjectIssue> objectIssues) {

        int days = 0;

        // 类型问题: HIGH 0.5天/10列, MEDIUM 0.2天/10列
        for (var issue : typeIssues) {
            if (issue.getRisk().equals("HIGH")) {
                days += Math.max(1, issue.getAffectedCount() / 20);
            } else if (issue.getRisk().equals("MEDIUM")) {
                days += Math.max(1, issue.getAffectedCount() / 50);
            }
        }

        // 对象问题: PACKAGE 2天, PROCEDURE/FUNCTION 0.5天, TRIGGER 0.3天
        for (var issue : objectIssues) {
            if ("VERSION_FEATURE".equals(issue.getCategory())) {
                // 版本能力差异同样要占工期：MySQL→达梦 的语法改写、标识符大小写整改都是实打实的工作量，
                // 全部计 0 会让"< 1 人天"这种明显偏低的结论出现在需要整体改写的迁移上
                if ("HIGH".equals(issue.getRisk()) || "CRITICAL".equals(issue.getRisk())) {
                    days += 2;
                } else if ("MEDIUM".equals(issue.getRisk())) {
                    days += 1;
                }
            } else if (issue.getObjectType().contains("PACKAGE")) {
                days += 2;
            } else if (issue.getObjectType().matches("PROCEDURE|FUNCTION")) {
                days += 1;
            } else if (issue.getObjectType().equals("TRIGGER")) {
                days += 1;
            }
        }

        if (days == 0) return "< 1 人天";
        if (days <= 2) return "1-2 人天";
        if (days <= 5) return "3-5 人天";
        if (days <= 10) return "6-10 人天";
        return days + " 人天";
    }

    private List<MigrationAssessmentReportVO.Recommendation> generateRecommendations(
            List<MigrationAssessmentReportVO.TypeIssue> typeIssues,
            List<MigrationAssessmentReportVO.ObjectIssue> objectIssues,
            String sourceDbType, String targetDbType) {

        List<MigrationAssessmentReportVO.Recommendation> recs = new ArrayList<>();

        // 真实对象和"目标库版本能力差异"要分开建议：前者要改写代码，后者要改部署方案，
        // 混在一条里会让用户按错误的方向排期。
        List<MigrationAssessmentReportVO.ObjectIssue> realObjects = objectIssues.stream()
                .filter(o -> !"VERSION_FEATURE".equals(o.getCategory()))
                .toList();
        List<MigrationAssessmentReportVO.ObjectIssue> versionFeatures = objectIssues.stream()
                .filter(o -> "VERSION_FEATURE".equals(o.getCategory()))
                .toList();

        List<MigrationAssessmentReportVO.ObjectIssue> highRiskObjects = realObjects.stream()
                .filter(o -> "HIGH".equals(o.getRisk()) || "CRITICAL".equals(o.getRisk()))
                .toList();

        if (!highRiskObjects.isEmpty()) {
            recs.add(MigrationAssessmentReportVO.Recommendation.builder()
                    .priority("P0")
                    .title("高风险对象改写")
                    .detail(String.format("%d 个对象无法自动迁移，需人工改写或 AI 辅助改写后逐个验证：%s",
                            highRiskObjects.size(), summarizeObjectTypes(highRiskObjects)))
                    .relatedItems(describeObjects(highRiskObjects))
                    .targetSection("objects")
                    .build());
        }

        if (!versionFeatures.isEmpty()) {
            List<MigrationAssessmentReportVO.ObjectIssue> highVersionFeatures = versionFeatures.stream()
                    .filter(o -> "HIGH".equals(o.getRisk()) || "CRITICAL".equals(o.getRisk()))
                    .toList();
            boolean blocking = !highVersionFeatures.isEmpty();
            recs.add(MigrationAssessmentReportVO.Recommendation.builder()
                    .priority(blocking ? "P0" : "P1")
                    .title("目标库版本能力确认")
                    .detail(String.format("%d 项能力差异来自目标库版本而非具体对象，%s",
                            versionFeatures.size(),
                            blocking ? "建议先确认目标库版本或升级版本，再评估改写量" : "建议在目标环境实测确认"))
                    .relatedItems(versionFeatures.stream()
                            .map(MigrationAssessmentReportVO.ObjectIssue::getReason)
                            .filter(Objects::nonNull)
                            .distinct()
                            .toList())
                    .targetSection("objects")
                    .build());
        }

        List<MigrationAssessmentReportVO.ObjectIssue> mediumRiskObjects = realObjects.stream()
                .filter(o -> "MEDIUM".equals(o.getRisk()))
                .toList();

        if (!mediumRiskObjects.isEmpty()) {
            recs.add(MigrationAssessmentReportVO.Recommendation.builder()
                    .priority("P1")
                    .title("对象语法检查与测试")
                    .detail(String.format("%d 个对象语法大体兼容但存在方言差异，需逐个语法检查并回归测试：%s",
                            mediumRiskObjects.size(), summarizeObjectTypes(mediumRiskObjects)))
                    .relatedItems(describeObjects(mediumRiskObjects))
                    .targetSection("objects")
                    .build());
        }

        List<MigrationAssessmentReportVO.TypeIssue> typeWarnings = typeIssues.stream()
                .filter(t -> t.getWarning() != null && !t.getWarning().equals("兼容"))
                .toList();

        if (!typeWarnings.isEmpty()) {
            int affectedColumns = typeWarnings.stream()
                    .mapToInt(t -> t.getAffectedCount() == null ? 0 : t.getAffectedCount())
                    .sum();
            recs.add(MigrationAssessmentReportVO.Recommendation.builder()
                    .priority("P1")
                    .title("数据类型映射确认")
                    .detail(String.format("%d 种源类型需转换，共影响 %d 列，建议执行 DDL 前人工确认映射与精度",
                            typeWarnings.size(), affectedColumns))
                    .relatedItems(typeWarnings.stream()
                            .map(t -> t.getSourceType() + " → " + t.getTargetType())
                            .toList())
                    .targetSection("types")
                    .build());
        }

        recs.add(MigrationAssessmentReportVO.Recommendation.builder()
                .priority("P2")
                .title("迁移后一致性校验")
                .detail("使用数据对比工具进行行级校验，确保数据完整性")
                .relatedItems(List.of())
                .targetSection("none")
                .build());

        return recs;
    }

    /** 把对象列表压成 "PROCEDURE 3 个, TRIGGER 1 个" 这样的可读摘要 */
    private String summarizeObjectTypes(List<MigrationAssessmentReportVO.ObjectIssue> issues) {
        Map<String, Long> byType = new LinkedHashMap<>();
        for (MigrationAssessmentReportVO.ObjectIssue issue : issues) {
            String type = issue.getObjectType() == null ? "UNKNOWN" : issue.getObjectType();
            byType.merge(type, 1L, Long::sum);
        }
        return byType.entrySet().stream()
                .map(e -> e.getKey() + " " + e.getValue() + " 个")
                .collect(java.util.stream.Collectors.joining(", "));
    }

    /** relatedItems 用 "TYPE: name" 形式，前端直接展示即可定位到对象 */
    private List<String> describeObjects(List<MigrationAssessmentReportVO.ObjectIssue> issues) {
        return issues.stream()
                .map(o -> (o.getObjectType() == null ? "" : o.getObjectType() + ": ")
                        + (o.getObjectName() == null ? "" : o.getObjectName()))
                .toList();
    }

    private static class ColumnInfo {
        String tableName;
        String columnName;
        String dataType;
    }
}
