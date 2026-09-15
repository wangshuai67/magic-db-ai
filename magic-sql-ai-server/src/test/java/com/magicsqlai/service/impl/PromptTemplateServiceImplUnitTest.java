package com.magicsqlai.service.impl;

import org.junit.jupiter.api.Test;

import static org.junit.jupiter.api.Assertions.*;

class PromptTemplateServiceImplUnitTest {

    private final PromptTemplateServiceImpl service = new PromptTemplateServiceImpl();

    @Test
    void buildDesignTablePrompt_includesDialectGuidance_forMySQL() {
        String prompt = service.buildDesignTablePrompt("设计用户和角色表", "MySQL");
        assertTrue(prompt.contains("数据库类型：MySQL"), "应包含数据库类型");
        assertTrue(prompt.contains("【MySQL方言】"), "应包含 MySQL 方言指导");
        assertTrue(prompt.contains("AUTO_INCREMENT"), "应提示 MySQL 自增语法");
        assertTrue(prompt.contains("列级 COMMENT"), "应提示 MySQL 注释语法");
        assertTrue(prompt.contains("必须严格使用上述数据库类型的方言语法"), "应要求严格使用方言");
        assertTrue(prompt.contains("只能用 ```sql``` 代码块包裹可执行的 CREATE TABLE 语句"), "应要求 SQL 块只包含可执行语句");
        assertTrue(prompt.contains("在 ```sql``` 代码块之外，用独立的自然语言段落说明"), "应要求说明写在 SQL 块外");
    }

    @Test
    void buildDesignTablePrompt_includesDialectGuidance_forPostgreSQL() {
        String prompt = service.buildDesignTablePrompt("设计用户和角色表", "PostgreSQL");
        assertTrue(prompt.contains("数据库类型：PostgreSQL"), "应包含数据库类型");
        assertTrue(prompt.contains("【PostgreSQL方言】"), "应包含 PostgreSQL 方言指导");
        assertTrue(prompt.contains("BIGSERIAL"), "应提示 PostgreSQL 自增语法");
        assertTrue(prompt.contains("COMMENT ON COLUMN"), "应提示 PostgreSQL 注释语法");
    }

    @Test
    void buildDesignTablePrompt_includesDialectGuidance_forSQLServer() {
        String prompt = service.buildDesignTablePrompt("设计用户和角色表", "SQL Server");
        assertTrue(prompt.contains("数据库类型：SQL Server"), "应包含数据库类型");
        assertTrue(prompt.contains("【SQL Server方言】"), "应包含 SQL Server 方言指导");
        assertTrue(prompt.contains("IDENTITY(1,1)"), "应提示 SQL Server 自增语法");
    }

    @Test
    void buildDesignTablePrompt_restrictsOracleTo11gCompatibleSingleStatement() {
        String prompt = service.buildDesignTablePrompt("设计订单表", "Oracle");
        assertTrue(prompt.contains("数据库类型：Oracle"), "应包含数据库类型");
        assertTrue(prompt.contains("【Oracle方言（默认按 Oracle 11g 兼容语法）】"), "应默认 Oracle 11g 兼容");
        assertTrue(prompt.contains("不要使用 IDENTITY 或 GENERATED AS IDENTITY"), "11g 不支持 IDENTITY，应明确禁止");
        assertTrue(prompt.contains("VARCHAR2"), "应提示 VARCHAR2 类型");
        assertTrue(prompt.contains("30 个字符"), "应提示标识符 30 字符上限");
        assertTrue(prompt.contains("ROWNUM"), "11g 分页应使用 ROWNUM");
        assertTrue(prompt.contains("【Oracle 设计表专项约束"), "设计表 prompt 应包含 Oracle 专项约束");
        assertTrue(prompt.contains("只输出一条可直接通过 JDBC 执行的 CREATE TABLE"), "应限定单条可执行 CREATE TABLE");
        assertTrue(prompt.contains("CREATE INDEX"), "应禁止附加 CREATE INDEX");
        assertTrue(prompt.contains("COMMENT ON"), "应禁止附加 COMMENT ON 语句");
        assertTrue(prompt.contains("AUTO_INCREMENT"), "应禁止混入 MySQL 自增语法");
    }

    @Test
    void buildFixSqlPrompt_usesOracle11gGuidance_withoutDesignTableConstraints() {
        String prompt = service.buildFixSqlPrompt(
                "SELECT name FROM t FETCH FIRST 10 ROWS ONLY", "ORA-00933", "Oracle", null);
        assertTrue(prompt.contains("【Oracle方言（默认按 Oracle 11g 兼容语法）】"), "修复 prompt 应包含 11g 方言指导");
        assertTrue(prompt.contains("ROWNUM"), "应提示 11g 分页语法 ROWNUM");
        assertTrue(prompt.contains("不要使用 IDENTITY 或 GENERATED AS IDENTITY"), "应禁止 12c IDENTITY 语法");
        assertFalse(prompt.contains("【Oracle 设计表专项约束"), "修复 prompt 不应包含设计表专项约束");
    }

    @Test
    void buildDesignTablePrompt_fallsBackToGenericSql_whenDbTypeEmpty() {
        String prompt = service.buildDesignTablePrompt("设计用户和角色表", "");
        assertTrue(prompt.contains("数据库类型：通用 SQL"), "空数据库类型时应回退到通用 SQL");
        assertFalse(prompt.contains("【"), "通用 SQL 时不应包含具体方言指导");
    }

    @org.junit.jupiter.params.ParameterizedTest
    @org.junit.jupiter.params.provider.ValueSource(strings = {
            "MONGODB_NATIVE", "MONGODB", "MongoDB", "MongoDB Native", "MongoDBNative"
    })
    void buildDesignTablePrompt_routesMongoAliasesToNativePrompt(String dbType) {
        String prompt = service.buildDesignTablePrompt("设计用户集合", dbType);
        assertTrue(prompt.contains("MongoDB 集合结构"), "MongoDB 时应设计集合结构");
        assertFalse(prompt.contains("CREATE TABLE"), "MongoDB 时不应进入 SQL prompt");
    }

    @Test
    void buildDesignTablePrompt_handlesRedis() {
        String prompt = service.buildDesignTablePrompt("设计用户缓存", "Redis");
        assertTrue(prompt.contains("Redis 数据结构和命令"), "Redis 时应设计数据结构和命令");
        assertFalse(prompt.contains("CREATE TABLE"), "Redis 时不应要求 CREATE TABLE");
    }
}
