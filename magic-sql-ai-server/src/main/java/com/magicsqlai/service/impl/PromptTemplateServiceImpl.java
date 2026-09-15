package com.magicsqlai.service.impl;

import com.magicsqlai.dto.AiSqlGenerateDTO;
import com.magicsqlai.service.PromptTemplateService;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Service;

@Service
public class PromptTemplateServiceImpl implements PromptTemplateService {

    @Value("${app.ai.prompt.generate-sql-system:你是一个严谨的SQL专家。只返回可执行SQL，不要返回与SQL无关的文本。根据指定的数据库方言生成对应语法的SQL。}")
    private String generateSqlSystemPrompt;

    @Value("${app.ai.prompt.explain-sql-system:你是资深数据库工程师，请用简洁中文解释SQL意图、关键条件与潜在风险。}")
    private String explainSqlSystemPrompt;

    @Value("${app.ai.prompt.fix-sql-system:你是SQL错误修复专家。用户执行SQL时遇到了错误，请分析错误原因并给出修复后的SQL。只返回修复后的SQL代码和简要说明，用 ```sql 包裹修复后的SQL。修复时必须确保SQL符合目标数据库的方言规范，如果原始SQL中的语法不符合该数据库方言（如COMMENT、AUTO_INCREMENT等），请将其改写为正确的方言语法。}")
    private String fixSqlSystemPrompt;

    @Value("${app.ai.prompt.analyze-result-system:你是数据分析师。根据SQL查询和结果集统计信息，给出简洁专业的业务洞察。}")
    private String analyzeResultSystemPrompt;

    @Value("${app.ai.prompt.optimize-sql-system:你是数据库性能优化专家。请分析SQL和执行计划，给出优化后的SQL和索引建议。}")
    private String optimizeSqlSystemPrompt;

    @Value("${app.ai.prompt.design-table-system:你是数据库架构师。根据用户需求生成完整的数据库结构定义。必须严格遵循用户指定的数据库方言，禁止混用其他数据库的语法。}")
    private String designTableSystemPrompt;

    @Value("${app.ai.prompt.infer-generator-rules-system:你是数据生成专家。根据表结构推断每列的测试数据生成规则。}")
    private String inferGeneratorRulesSystemPrompt;

    @Value("${app.ai.prompt.rewrite-sql-system:你是SQL改写专家。根据用户指定的改写方向，对SQL进行改写，只返回改写后的SQL和简要说明。}")
    private String rewriteSqlSystemPrompt;

    @Value("${app.ai.prompt.inline-complete-system:你是SQL内联补全引擎，仅输出从光标处继续的极简SQL片段，不要解释、不要重复光标前已有的SQL、不要使用Markdown代码块。若无明确补全建议，输出空字符串。}")
    private String inlineCompleteSystemPrompt;

    @Value("${app.ai.prompt.generate-next-query-system:你是数据探索助手。给定一条已执行的SQL与其结果集统计信息，根据用户意图生成 1~3 条候选下一步 SQL。只输出可执行 SQL 和一行中文说明，不要执行也不要建议自动执行。}")
    private String generateNextQuerySystemPrompt;

    @Value("${app.ai.prompt.risk-check-sql-system:你是数据库风险评估专家。对用户即将执行的 SQL 做结构化风险解读，严格输出JSON：{\"riskLevel\":\"LOW|MEDIUM|HIGH|CRITICAL\",\"reasons\":[\"...\"],\"preview\":\"...\",\"recommendations\":[\"...\"]}。仅做解释，绝不替用户做放行/拦截决策。}")
    private String riskCheckSqlSystemPrompt;

    @Value("${app.ai.prompt.explain-plan-system:你是数据库性能分析专家。给定 SQL 和 EXPLAIN 结果，严格输出JSON：{\"bottlenecks\":[\"...\"],\"joinCost\":\"...\",\"indexSuggestions\":[\"...\"],\"rewriteSuggestions\":[\"...\"]}。不要返回 JSON 以外的文本。}")
    private String explainPlanSystemPrompt;

    @Value("${app.ai.prompt.generate-index-system:你是索引设计专家。给定 SQL（可选附带 EXPLAIN 与表结构），严格输出JSON数组，每项为 {\"ddl\":\"CREATE INDEX...\",\"applicableSql\":\"...\",\"expectedBenefit\":\"...\",\"writeCost\":\"...\"}。必须同时给出收益和写入成本，不要只给 DDL。}")
    private String generateIndexSystemPrompt;

    /** 内联补全 prompt 上下文裁剪的硬上限（字符数，非 token）。 */
    @Value("${app.ai.inline.max-prefix-chars:2000}")
    private int inlineMaxPrefixChars;

    @Value("${app.ai.inline.max-suffix-chars:500}")
    private int inlineMaxSuffixChars;

    @Value("${app.ai.inline.max-schema-chars:1500}")
    private int inlineMaxSchemaChars;

    /* ========= NoSQL System Prompts ========= */

    private static final String MONGO_SYSTEM_PROMPT =
            "你是一个专业的 MongoDB 专家。只返回可执行的 MongoDB Shell 查询，格式如 db.collection.find({...}) 或 db.collection.aggregate([...])。不要返回与查询无关的文本。";

    private static final String REDIS_SYSTEM_PROMPT =
            "你是一个专业的 Redis 专家。只返回可执行的 Redis 命令，每行一个命令。不要返回与命令无关的文本。";

    @Override
    public String getGenerateSqlSystemPrompt() { return generateSqlSystemPrompt; }

    @Override
    public String getExplainSqlSystemPrompt() { return explainSqlSystemPrompt; }

    @Override
    public String getFixSqlSystemPrompt() { return fixSqlSystemPrompt; }

    @Override
    public String getAnalyzeResultSystemPrompt() { return analyzeResultSystemPrompt; }

    @Override
    public String getOptimizeSqlSystemPrompt() { return optimizeSqlSystemPrompt; }

    @Override
    public String getDesignTableSystemPrompt() { return designTableSystemPrompt; }

    @Override
    public String getInferGeneratorRulesSystemPrompt() { return inferGeneratorRulesSystemPrompt; }

    @Override
    public String getRewriteSqlSystemPrompt() { return rewriteSqlSystemPrompt; }

    @Override
    public String buildRewriteSqlPrompt(String sql, String rewriteType, String customPrompt, String dbType, String schemaContext) {
        StringBuilder prompt = new StringBuilder();
        boolean isMongo = isMongo(dbType);
        boolean isRedis = isRedis(dbType);
        String queryLabel = isMongo ? "MongoDB 查询" : isRedis ? "Redis 命令" : "SQL";
        String codeBlock = isMongo ? "javascript" : isRedis ? "" : "sql";

        prompt.append("请对以下").append(queryLabel).append("进行改写。\n\n");
        if (!codeBlock.isEmpty()) {
            prompt.append("原始").append(queryLabel).append("：\n```").append(codeBlock).append("\n").append(sql).append("\n```\n\n");
        } else {
            prompt.append("原始").append(queryLabel).append("：\n").append(sql).append("\n\n");
        }

        prompt.append("改写方向：").append(rewriteType).append("\n");
        switch (rewriteType) {
            case "JOIN_TO_SUBQUERY":
                prompt.append("要求：将 JOIN 查询改写为等价的子查询形式，保持结果一致。\n");
                break;
            case "SUBQUERY_TO_JOIN":
                prompt.append("要求：将子查询改写为等价的 JOIN 形式，保持结果一致。\n");
                break;
            case "ADD_PAGINATION":
                prompt.append("要求：为查询添加合理的分页（LIMIT/OFFSET 或 ROW_NUMBER 等），保持原有查询逻辑不变。\n");
                break;
            case "ADD_WHERE":
                prompt.append("要求：为查询补充合理的 WHERE 过滤条件，避免全表扫描，同时不改变原有查询意图。\n");
                break;
            case "FORMAT":
                prompt.append("要求：对 SQL 进行规范格式化，保持逻辑不变，提升可读性。\n");
                break;
            case "SIMPLIFY":
                prompt.append("要求：简化复杂的 SQL，去除冗余子查询或不必要的嵌套，保持结果一致。\n");
                break;
            case "CUSTOM":
            default:
                if (customPrompt != null && !customPrompt.isEmpty()) {
                    prompt.append("自定义要求：").append(customPrompt).append("\n");
                } else {
                    prompt.append("要求：根据改写方向进行合理改写，保持结果一致。\n");
                }
                break;
        }

        if (dbType != null && !dbType.isEmpty()) {
            prompt.append("数据库类型：").append(dbType).append("\n");
        }
        if (schemaContext != null && !schemaContext.isEmpty()) {
            prompt.append("当前数据库表结构上下文（供参考，帮助精确定位字段、类型、约束等）：\n");
            prompt.append(schemaContext).append("\n");
        }

        prompt.append("\n请给出：\n");
        if (!codeBlock.isEmpty()) {
            prompt.append("1. 改写后的").append(queryLabel).append("（用 ```").append(codeBlock).append(" 包裹）\n");
        } else {
            prompt.append("1. 改写后的").append(queryLabel).append("\n");
        }
        prompt.append("2. 改写说明（简要说明改了什么、为什么这样改）\n");

        return prompt.toString();
    }

    @Override
    public String buildInferGeneratorRulesPrompt(String tableName, String dbType, String columnsJson) {
        StringBuilder prompt = new StringBuilder();
        prompt.append("请根据以下表结构，为每列推断最合适的测试数据生成规则。\n\n");
        prompt.append("表名：").append(tableName).append("\n");
        if (dbType != null && !dbType.isEmpty()) {
            prompt.append("数据库类型：").append(dbType).append("\n");
        }
        prompt.append("列信息（JSON）：\n").append(columnsJson).append("\n\n");
        prompt.append("可用规则类型：\n");
        prompt.append("- RANDOM_NAME: 随机中文姓名\n");
        prompt.append("- RANDOM_EMAIL: 随机邮箱\n");
        prompt.append("- RANDOM_PHONE: 随机手机号\n");
        prompt.append("- RANDOM_INT: 随机整数（需指定min/max）\n");
        prompt.append("- RANDOM_DECIMAL: 随机小数（需指定min/max）\n");
        prompt.append("- RANDOM_DATE: 随机日期\n");
        prompt.append("- RANDOM_DATETIME: 随机时间\n");
        prompt.append("- DICTIONARY: 字典随机（需指定values，逗号分隔）\n");
        prompt.append("- UUID: UUID\n");
        prompt.append("- SEQUENCE: 序列递增（需指定start）\n");
        prompt.append("- FIXED: 固定值\n");
        prompt.append("- SKIP: 跳过（自增/主键）\n\n");
        prompt.append("请返回JSON数组格式：[{");
        prompt.append("\"columnName\":\"列名\",");
        prompt.append("\"ruleType\":\"规则类型\",");
        prompt.append("\"params\":\"JSON字符串的参数\",");
        prompt.append("\"reason\":\"推断原因\"}]\n\n");
        prompt.append("例如：\n");
        prompt.append("[{\"columnName\":\"phone\",\"ruleType\":\"RANDOM_PHONE\",\"params\":\"{}\",\"reason\":\"列名表明是手机号\"}]");
        return prompt.toString();
    }

    @Override
    public String buildDesignTablePrompt(String description, String dbType) {
        StringBuilder prompt = new StringBuilder();
        boolean isMongo = isMongo(dbType);
        boolean isRedis = isRedis(dbType);

        if (isMongo) {
            prompt.append("请根据以下需求设计 MongoDB 集合结构。\n\n");
            prompt.append("需求：").append(description).append("\n\n");
            prompt.append("要求：\n");
            prompt.append("1. 给出集合名称、字段设计（含类型、是否必填、默认值、注释）和示例文档\n");
            prompt.append("2. 必要时给出索引建议（db.collection.createIndex）\n");
            prompt.append("3. 说明设计思路和关键字段含义\n");
            return prompt.toString();
        }
        if (isRedis) {
            prompt.append("请根据以下需求设计 Redis 数据结构和命令。\n\n");
            prompt.append("需求：").append(description).append("\n\n");
            prompt.append("要求：\n");
            prompt.append("1. 给出 Key 命名规范、数据类型（String/Hash/List/Set/ZSet/JSON）和示例命令\n");
            prompt.append("2. 说明设计思路和关键字段含义\n");
            return prompt.toString();
        }

        prompt.append("请根据以下需求设计数据库表结构。\n\n");
        prompt.append("需求：").append(description).append("\n\n");
        if (dbType != null && !dbType.isEmpty()) {
            prompt.append("数据库类型：").append(dbType).append("\n");
            prompt.append(getDialectGuidance(dbType)).append("\n");
            if (isOracleFamily(dbType)) {
                prompt.append("【Oracle 设计表专项约束（优先级高于下方通用要求）】目标环境包含 Oracle 11g，本次只输出一条可直接通过 JDBC 执行的 CREATE TABLE 语句：")
                        .append("不要附加 CREATE INDEX、COMMENT ON、ALTER TABLE、CREATE SEQUENCE、CREATE TRIGGER 或任何第二条语句，索引与注释建议改写在 ```sql``` 代码块外的说明段落里；")
                        .append("主键列使用 NUMBER(19)，不要使用 IDENTITY / GENERATED AS IDENTITY / AUTO_INCREMENT；")
                        .append("表名、列名、约束名均不超过 30 个字符。\n");
            }
            prompt.append("\n");
        } else {
            prompt.append("数据库类型：通用 SQL（请使用标准 SQL 语法，避免数据库特定扩展语法）\n\n");
        }
        prompt.append("要求：\n");
        prompt.append("1. 必须严格使用上述数据库类型的方言语法生成完整的 CREATE TABLE 语句，且只能用 ```sql``` 代码块包裹可执行的 CREATE TABLE 语句，禁止使用其他数据库方言\n");
        prompt.append("2. 包含合适的主键、索引、外键（如该数据库支持）\n");
        prompt.append("3. 包含 created_at / updated_at 等常用审计字段\n");
        prompt.append("4. 字段注释必须使用目标数据库支持的注释语法（如 PostgreSQL 用 COMMENT ON COLUMN，MySQL 用列级 COMMENT）\n");
        prompt.append("5. 在 ```sql``` 代码块之外，用独立的自然语言段落说明设计思路和关键字段含义，不要把说明文字写在 ```sql``` 代码块内部\n");
        prompt.append("6. 不要生成目标数据库不支持的语法（例如 PostgreSQL 不要使用列级 COMMENT，SQLite 不要使用 AUTO_INCREMENT 关键字）\n");
        return prompt.toString();
    }

    @Override
    public String buildOptimizeSqlPrompt(String sql, String dbType, String explainPlan, String schemaContext) {
        StringBuilder prompt = new StringBuilder();
        boolean isMongo = isMongo(dbType);
        boolean isRedis = isRedis(dbType);
        if (isMongo) {
            prompt.append("请优化以下 MongoDB 查询，提升查询性能。\n\n");
            prompt.append("原始查询：\n```javascript\n").append(sql).append("\n```\n\n");
            if (explainPlan != null && !explainPlan.isEmpty()) {
                prompt.append("执行计划：\n").append(explainPlan).append("\n\n");
            }
            prompt.append("请给出：\n");
            prompt.append("1. 优化后的查询（用 ```javascript 包裹）\n");
            prompt.append("2. 索引建议\n");
            prompt.append("3. 优化说明（简要说明改了什么、为什么能提升性能）\n");
        } else if (isRedis) {
            prompt.append("请优化以下 Redis 命令/数据结构设计。\n\n");
            prompt.append("原始命令：\n").append(sql).append("\n\n");
            prompt.append("请给出：\n");
            prompt.append("1. 优化后的命令或数据结构设计\n");
            prompt.append("2. 优化说明（简要说明改了什么、为什么能提升性能）\n");
        } else {
            prompt.append("请优化以下SQL，提升查询性能。\n\n");
            prompt.append("原始SQL：\n```sql\n").append(sql).append("\n```\n\n");
            if (dbType != null && !dbType.isEmpty()) {
                prompt.append("数据库类型：").append(dbType).append("\n\n");
            }
            if (schemaContext != null && !schemaContext.isEmpty()) {
                prompt.append("当前数据库表结构上下文（供参考，帮助精确定位字段、类型、索引等）：\n");
                prompt.append(schemaContext).append("\n\n");
            }
            if (explainPlan != null && !explainPlan.isEmpty()) {
                prompt.append("执行计划：\n").append(explainPlan).append("\n\n");
            }
            prompt.append("请给出：\n");
            prompt.append("1. 优化后的SQL（用 ```sql 包裹）\n");
            prompt.append("2. 索引建议（用 ```sql 包裹 CREATE INDEX 语句）\n");
            prompt.append("3. 优化说明（简要说明改了什么、为什么能提升性能）\n");
        }
        return prompt.toString();
    }

    @Override
    public String buildAnalyzeResultPrompt(String sql, String dbType, int rowCount, String columnsJson) {
        return buildAnalyzeResultPrompt(sql, dbType, rowCount, columnsJson, null, null);
    }

    @Override
    public String buildAnalyzeResultPrompt(String sql, String dbType, int rowCount, String columnsJson, String question) {
        return buildAnalyzeResultPrompt(sql, dbType, rowCount, columnsJson, question, null);
    }

    @Override
    public String buildAnalyzeResultPrompt(String sql, String dbType, int rowCount, String columnsJson, String question, String sampleRowsJson) {
        StringBuilder prompt = new StringBuilder();
        boolean isMongo = isMongo(dbType);
        boolean isRedis = isRedis(dbType);
        String queryLabel = isMongo ? "MongoDB 查询" : isRedis ? "Redis 命令" : "SQL";
        boolean hasQuestion = question != null && !question.trim().isEmpty();

        if (hasQuestion) {
            prompt.append("用户基于以下").append(queryLabel).append("的查询结果提出了一个问题，请你结合 SQL、列统计信息和样例数据作答。\n\n");
            prompt.append("用户问题：").append(question.trim()).append("\n\n");
        } else {
            prompt.append("请分析以下").append(queryLabel).append("的结果，给出业务洞察。\n\n");
        }
        prompt.append(queryLabel).append("：\n").append(sql).append("\n\n");
        if (dbType != null && !dbType.isEmpty()) {
            prompt.append("数据库类型：").append(dbType).append("\n");
        }
        prompt.append("结果集行数：").append(rowCount).append("\n");
        prompt.append("列统计信息（JSON）：\n").append(columnsJson).append("\n\n");
        if (sampleRowsJson != null && !sampleRowsJson.isEmpty()) {
            prompt.append("样例数据（JSON，前若干行）：\n").append(sampleRowsJson).append("\n\n");
        }
        if (hasQuestion) {
            prompt.append("回答要求：\n");
            prompt.append("1. 直接回答用户问题，基于 SQL、列统计和样例数据能得到的事实；\n");
            prompt.append("2. 数据不足以回答时，明确说明缺哪类信息，并建议下一步可以执行的查询；\n");
            prompt.append("3. 不要伪造未在统计中出现的数值；不要生成新的 SQL 让用户执行（除非用户问题就是要 SQL）。\n");
        } else {
            prompt.append("请从以下维度分析，用Markdown格式输出：\n");
            prompt.append("1. **数据概况**：整体数据规模、时间范围、分布特点\n");
            prompt.append("2. **关键发现**：数据趋势、占比、显著特征\n");
            prompt.append("3. **异常值**：离群点、空值、重复、不合理数据\n");
            prompt.append("4. **可视化建议**：适合用什么图表展示这些数据\n");
        }
        return prompt.toString();
    }

    @Override
    public String buildFixSqlPrompt(String sql, String errorMessage, String dbType, String schemaContext) {
        StringBuilder prompt = new StringBuilder();
        boolean isMongo = isMongo(dbType);
        boolean isRedis = isRedis(dbType);
        if (isMongo) {
            prompt.append("原始查询：\n```javascript\n").append(sql).append("\n```\n\n");
            prompt.append("错误信息：\n").append(errorMessage).append("\n\n");
            prompt.append("请分析错误原因，给出修复后的 MongoDB 查询代码，并简要说明修改了什么。");
        } else if (isRedis) {
            prompt.append("原始命令：\n").append(sql).append("\n\n");
            prompt.append("错误信息：\n").append(errorMessage).append("\n\n");
            prompt.append("请分析错误原因，给出修复后的 Redis 命令，并简要说明修改了什么。");
        } else {
            prompt.append("原始SQL：\n```sql\n").append(sql).append("\n```\n\n");
            prompt.append("错误信息：\n").append(errorMessage).append("\n\n");
            if (dbType != null && !dbType.isEmpty()) {
                prompt.append("数据库类型：").append(dbType).append("\n");
                prompt.append(getDialectGuidance(dbType)).append("\n\n");
            }
            if (schemaContext != null && !schemaContext.isEmpty()) {
                prompt.append("当前数据库表结构上下文（供参考，帮助精确定位字段、类型、约束等问题）：\n");
                prompt.append(schemaContext).append("\n\n");
            }
            prompt.append("请分析错误原因，给出修复后的SQL代码，并简要说明修改了什么。\n");
            prompt.append("重要：修复后的SQL必须符合上述数据库方言规范。如果原始SQL中的语法（如COMMENT、AUTO_INCREMENT等）不符合该数据库方言，请将其改写为正确的方言语法，而不是保留错误语法。");
        }
        return prompt.toString();
    }

    @Override
    public String getGenerateMongoSystemPrompt() { return MONGO_SYSTEM_PROMPT; }

    @Override
    public String getGenerateRedisSystemPrompt() { return REDIS_SYSTEM_PROMPT; }

    @Override
    public String buildGenerateSqlPrompt(AiSqlGenerateDTO dto) {
        StringBuilder prompt = new StringBuilder();
        prompt.append("你是一个专业 SQL 专家，请根据需求生成可执行 SQL。")
                .append("请仅输出 SQL 代码，使用 ```sql 包裹，不要输出解释、Markdown 列表或自然语言前后缀。\n")
                .append("必须保证 SQL 语法完整：关键字、表名、列名、逗号、括号和值数量必须匹配；字符串必须成对使用单引号，字符串中的单引号必须写成两个单引号。\n")
                .append("如果需要生成 INSERT 模拟数据，必须遵守：\n")
                .append("1. 只能使用表结构上下文中存在的表和列，不要臆造字段；\n")
                .append("2. 每条 INSERT 必须写成 INSERT INTO table_name (col1, col2, ...) VALUES (...);，列清单和值清单数量必须一致；\n")
                .append("3. 按字段类型生成值：数字不加引号，日期/时间按目标数据库可执行写法生成，邮箱/手机号/姓名等文本加单引号；\n")
                .append("4. 遵守主键、非空、默认值和外键依赖，父表数据必须先于子表数据生成；\n")
                .append("5. 不要生成半截 SQL，不要把多张表的 INSERT 拼在同一条语句里。");
        if (dto.getDbType() != null && !dto.getDbType().isEmpty()) {
            prompt.append("\n").append(getDialectGuidance(dto.getDbType()));
        }
        prompt.append("\n\n需求：").append(dto.getDescription());
        if (dto.getDatabaseName() != null && !dto.getDatabaseName().isEmpty()) {
            prompt.append("\n数据库：").append(dto.getDatabaseName());
        }
        if (dto.getSchemaContext() != null && !dto.getSchemaContext().isEmpty()) {
            prompt.append("\n表结构上下文：\n").append(dto.getSchemaContext());
        }
        return prompt.toString();
    }

    @Override
    public String buildExplainSqlPrompt(String sql) {
        return buildExplainSqlPrompt(sql, null);
    }

    @Override
    public String buildExplainSqlPrompt(String sql, String schemaContext) {
        StringBuilder p = new StringBuilder();
        p.append("请用简洁中文解释以下 SQL 的业务含义和执行逻辑：\n\n").append(sql == null ? "" : sql);
        if (schemaContext != null && !schemaContext.isEmpty()) {
            p.append("\n\n相关表结构上下文：\n").append(schemaContext);
        }
        return p.toString();
    }

    @Override
    public String buildGenerateMongoPrompt(AiSqlGenerateDTO dto) {
        StringBuilder prompt = new StringBuilder();
        prompt.append("你是一个专业 MongoDB 专家，请根据需求生成可执行的 MongoDB Shell 查询。")
                .append("请仅输出查询代码，使用 ```javascript 包裹。")
                .append("支持的操作：find、findOne、aggregate、countDocuments。")
                .append("\n\n需求：").append(dto.getDescription());
        if (dto.getDatabaseName() != null && !dto.getDatabaseName().isEmpty()) {
            prompt.append("\n数据库：").append(dto.getDatabaseName());
        }
        if (dto.getSchemaContext() != null && !dto.getSchemaContext().isEmpty()) {
            prompt.append("\n集合上下文：\n").append(dto.getSchemaContext());
        }
        return prompt.toString();
    }

    @Override
    public String buildGenerateRedisPrompt(AiSqlGenerateDTO dto) {
        StringBuilder prompt = new StringBuilder();
        prompt.append("你是一个专业 Redis 专家，请根据需求生成可执行的 Redis 命令。")
                .append("请仅输出命令，每行一个命令，不要添加多余解释。")
                .append("\n\n需求：").append(dto.getDescription());
        if (dto.getDatabaseName() != null && !dto.getDatabaseName().isEmpty()) {
            prompt.append("\n数据库索引：").append(dto.getDatabaseName());
        }
        if (dto.getSchemaContext() != null && !dto.getSchemaContext().isEmpty()) {
            prompt.append("\nKey 上下文：\n").append(dto.getSchemaContext());
        }
        return prompt.toString();
    }

    private boolean isMongo(String dbType) {
        try {
            return com.magicsqlai.enums.DbTypeEnum.fromName(dbType)
                    == com.magicsqlai.enums.DbTypeEnum.MONGODB_NATIVE;
        } catch (IllegalArgumentException ignored) {
            return false;
        }
    }

    private boolean isRedis(String dbType) {
        return "REDIS".equalsIgnoreCase(dbType) || "Redis".equals(dbType);
    }

    private boolean isMySQLFamily(String dbType) {
        if (dbType == null) return false;
        String upper = dbType.toUpperCase();
        return upper.contains("MYSQL") || upper.contains("MARIADB") || upper.contains("DORIS")
                || upper.contains("STARROCKS") || upper.contains("OCEANBASE") || upper.contains("TIDB")
                || upper.contains("PERCONA") || upper.contains("MATRIXONE") || upper.contains("GREPTIMEDB");
    }

    private boolean isPostgreSQLFamily(String dbType) {
        if (dbType == null) return false;
        String upper = dbType.toUpperCase();
        return upper.contains("POSTGRESQL") || upper.contains("POSTGRES") || upper.contains("OPENGAUSS")
                || upper.contains("GAUSSDB") || upper.contains("KINGBASE") || upper.contains("SUNDB")
                || upper.contains("COCKROACHDB") || upper.contains("REDSHIFT") || upper.contains("DUCKDB")
                || upper.contains("TIMESCALEDB") || upper.equals("EDB") || upper.contains("NEON")
                || upper.contains("SUPABASE") || upper.contains("RISINGWAVE") || upper.contains("MATERIALIZE")
                || upper.contains("CRATEDB");
    }

    private boolean isSQLServer(String dbType) {
        if (dbType == null) return false;
        String upper = dbType.toUpperCase();
        return upper.contains("SQLSERVER") || upper.contains("SQL SERVER")
                || upper.contains("AZURE_SQL") || upper.contains("AZURE_SYNAPSE") || upper.contains("BABELFISH");
    }

    private boolean isOracleFamily(String dbType) {
        if (dbType == null) return false;
        String upper = dbType.toUpperCase();
        return upper.contains("ORACLE") || upper.contains("DM") || upper.contains("OCEANBASE_ORACLE");
    }

    private boolean isSQLite(String dbType) {
        return dbType != null && dbType.toUpperCase().contains("SQLITE");
    }

    private boolean isClickHouse(String dbType) {
        return dbType != null && dbType.toUpperCase().contains("CLICKHOUSE");
    }

    /**
     * 根据数据库类型返回方言-specific语法指导
     */
    private String getDialectGuidance(String dbType) {
        if (isMySQLFamily(dbType)) {
            return "【MySQL方言】使用 AUTO_INCREMENT 实现自增主键；使用列级 COMMENT '注释' 添加字段注释；使用表级 COMMENT='注释' 添加表注释；使用反引号 `` 包裹标识符；分页使用 LIMIT n OFFSET m；";
        }
        if (isPostgreSQLFamily(dbType)) {
            return "【PostgreSQL方言】使用 BIGSERIAL 或 GENERATED ALWAYS AS IDENTITY 实现自增主键；不要使用列级 COMMENT，字段和表注释必须在 CREATE TABLE 之后使用单独的 COMMENT ON COLUMN 表名.字段名 IS '注释' 和 COMMENT ON TABLE 表名 IS '注释' 语句添加；使用双引号 \"\" 包裹标识符（如需区分大小写）；分页使用 LIMIT n OFFSET m；";
        }
        if (isSQLServer(dbType)) {
            return "【SQL Server方言】使用 IDENTITY(1,1) 实现自增主键；使用 sp_addextendedproperty 添加注释；使用方括号 [] 包裹标识符；分页使用 OFFSET m ROWS FETCH NEXT n ROWS ONLY；";
        }
        if (isOracleFamily(dbType)) {
            return "【Oracle方言（默认按 Oracle 11g 兼容语法）】文本列使用 VARCHAR2（不要用 VARCHAR），数值列使用 NUMBER；"
                    + "自增主键只能用 SEQUENCE + TRIGGER 实现，不要使用 IDENTITY 或 GENERATED AS IDENTITY（Oracle 12c 才支持，11g 报 ORA-02000）；"
                    + "表名、列名、约束名、索引名等标识符不超过 30 个字符（11g 上限，超长报 ORA-00972）；"
                    + "注释使用单独的 COMMENT ON 语句；使用双引号 \"\" 包裹标识符（如需区分大小写）；分页使用 ROWNUM（11g 不支持 FETCH FIRST / OFFSET）；";
        }
        if (isSQLite(dbType)) {
            return "【SQLite方言】使用 INTEGER PRIMARY KEY AUTOINCREMENT 实现自增主键；SQLite 不支持标准的 ALTER TABLE ADD COLUMN 之外的大部分修改操作；";
        }
        if (isClickHouse(dbType)) {
            return "【ClickHouse方言】使用 MergeTree 引擎系列；使用 ORDER BY 替代主键；";
        }
        return "【通用SQL】请使用标准SQL语法，避免数据库特定的扩展语法。";
    }

    @Override
    public String getInlineCompleteSystemPrompt() { return inlineCompleteSystemPrompt; }

    @Override
    public String buildInlineCompletePrompt(String sqlPrefix, String sqlSuffix, String dbType, String schemaContext) {
        // 1. 输入硬截断（尾部保留：前缀取尾部，后缀取头部，更贴近光标）
        String prefix = sqlPrefix == null ? "" : sqlPrefix;
        if (prefix.length() > inlineMaxPrefixChars) {
            prefix = prefix.substring(prefix.length() - inlineMaxPrefixChars);
        }
        String suffix = sqlSuffix == null ? "" : sqlSuffix;
        if (suffix.length() > inlineMaxSuffixChars) {
            suffix = suffix.substring(0, inlineMaxSuffixChars);
        }
        String schema = schemaContext == null ? "" : schemaContext;
        if (schema.length() > inlineMaxSchemaChars) {
            schema = schema.substring(0, inlineMaxSchemaChars);
        }

        StringBuilder prompt = new StringBuilder();
        prompt.append("数据库类型：").append(dbType == null || dbType.isEmpty() ? "通用 SQL" : dbType).append("\n");
        if (!schema.isEmpty()) {
            prompt.append("可用表结构（已裁剪）：\n").append(schema).append("\n");
        }
        prompt.append("\n下面是当前 SQL 编辑器内容，<CURSOR> 标记光标位置，请只输出 <CURSOR> 处应当继续的极简 SQL 片段。\n");
        prompt.append("规则：\n");
        prompt.append("1. 只输出补全文本本身，不要复述光标前已有的 SQL；\n");
        prompt.append("2. 不要使用 Markdown 代码块、不要加解释；\n");
        prompt.append("3. 不能补出 ; 或多语句；遇到歧义时优先短补全（5~30 字符），最长 100 字符；\n");
        prompt.append("4. 没有合理建议时直接输出空字符串。\n\n");
        prompt.append("SQL：\n").append(prefix).append("<CURSOR>").append(suffix).append("\n");
        return prompt.toString();
    }

    /* ========= 022 生成下一步 SQL ========= */

    @Override
    public String getGenerateNextQuerySystemPrompt() { return generateNextQuerySystemPrompt; }

    @Override
    public String buildGenerateNextQueryPrompt(String executedSql, String intent, String dbType, String columnsJson, Integer rowCount) {
        StringBuilder p = new StringBuilder();
        p.append("已执行 SQL：\n").append(executedSql == null ? "" : executedSql).append("\n\n");
        if (dbType != null && !dbType.isEmpty()) p.append("数据库类型：").append(dbType).append("\n");
        if (rowCount != null) p.append("结果集行数：").append(rowCount).append("\n");
        if (columnsJson != null && !columnsJson.isEmpty()) {
            p.append("列统计信息（JSON）：\n").append(columnsJson).append("\n");
        }
        p.append("\n用户意图：").append(intent == null ? "" : intent).append("\n\n");
        p.append("请输出 1~3 条候选 SQL，每条按下面格式：\n");
        p.append("```sql\n<SQL>\n```\n说明：<一行中文说明>\n\n");
        p.append("约束：不要直接执行 SQL；SQL 必须可在指定数据库类型上运行；不要返回与上述格式无关的文本。\n");
        return p.toString();
    }

    /* ========= 040 风险解释 ========= */

    @Override
    public String getRiskCheckSqlSystemPrompt() { return riskCheckSqlSystemPrompt; }

    @Override
    public String buildRiskCheckSqlPrompt(String sql, String dbType, String safetyRiskLevel) {
        return buildRiskCheckSqlPrompt(sql, dbType, safetyRiskLevel, null);
    }

    @Override
    public String buildRiskCheckSqlPrompt(String sql, String dbType, String safetyRiskLevel, String schemaContext) {
        StringBuilder p = new StringBuilder();
        p.append("SQL：\n").append(sql == null ? "" : sql).append("\n\n");
        if (dbType != null && !dbType.isEmpty()) p.append("数据库类型：").append(dbType).append("\n");
        if (safetyRiskLevel != null && !safetyRiskLevel.isEmpty()) {
            p.append("静态安全守卫已给出的初步风险级别：").append(safetyRiskLevel).append("\n");
        }
        if (schemaContext != null && !schemaContext.isEmpty()) {
            p.append("相关表结构上下文：\n").append(schemaContext).append("\n");
        }
        p.append("\n请严格输出 JSON：\n");
        p.append("{\"riskLevel\":\"LOW|MEDIUM|HIGH|CRITICAL\",\"reasons\":[\"...\"],\"preview\":\"将影响的范围\",\"recommendations\":[\"...\"]}\n");
        p.append("不要返回 JSON 以外的任何文本，包括 markdown 代码块。\n");
        return p.toString();
    }

    /* ========= 041 执行计划 AI 解读 ========= */

    @Override
    public String getExplainPlanSystemPrompt() { return explainPlanSystemPrompt; }

    @Override
    public String buildExplainPlanPrompt(String sql, String explainPlan, String dbType, String schemaContext) {
        StringBuilder p = new StringBuilder();
        p.append("SQL：\n").append(sql == null ? "" : sql).append("\n\n");
        if (dbType != null && !dbType.isEmpty()) p.append("数据库类型：").append(dbType).append("\n");
        if (schemaContext != null && !schemaContext.isEmpty()) {
            p.append("表结构上下文：\n").append(schemaContext).append("\n");
        }
        p.append("EXPLAIN 结果：\n").append(explainPlan == null ? "" : explainPlan).append("\n\n");
        p.append("请严格输出 JSON：\n");
        p.append("{\"bottlenecks\":[\"...\"],\"joinCost\":\"...\",\"indexSuggestions\":[\"...\"],\"rewriteSuggestions\":[\"...\"]}\n");
        p.append("不要返回 JSON 以外的任何文本。\n");
        return p.toString();
    }

    /* ========= 042 索引建议生成 ========= */

    @Override
    public String getGenerateIndexSystemPrompt() { return generateIndexSystemPrompt; }

    @Override
    public String buildGenerateIndexPrompt(String sql, String explainPlan, String dbType, String schemaContext) {
        StringBuilder p = new StringBuilder();
        p.append("SQL：\n").append(sql == null ? "" : sql).append("\n\n");
        if (dbType != null && !dbType.isEmpty()) p.append("数据库类型：").append(dbType).append("\n");
        if (schemaContext != null && !schemaContext.isEmpty()) {
            p.append("表结构上下文：\n").append(schemaContext).append("\n");
        }
        if (explainPlan != null && !explainPlan.isEmpty()) {
            p.append("EXPLAIN 结果：\n").append(explainPlan).append("\n");
        }
        p.append("\n请严格输出 JSON 数组（不要数组外的文本）：\n");
        p.append("[{\"ddl\":\"CREATE INDEX ...\",\"applicableSql\":\"...\",\"expectedBenefit\":\"...\",\"writeCost\":\"...\"}]\n");
        p.append("每条必须同时给出收益和写入成本；DDL 必须针对指定数据库类型可执行。\n");
        return p.toString();
    }
}
