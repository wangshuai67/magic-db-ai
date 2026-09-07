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
