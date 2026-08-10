package com.magicsqlai.utils;

import org.junit.jupiter.api.Test;

import static org.junit.jupiter.api.Assertions.assertEquals;

class AiResponseParserTest {

    @Test
    void extractCode_prefersSqlBlockFromMarkdown() {
        String response = "可以使用：\n```sql\nSELECT * FROM users;\n```\n说明文本";

        assertEquals("SELECT * FROM users;", AiResponseParser.extractCode(response, false, false));
    }

    @Test
    void extractCode_readsSqlFromJsonFence() {
        String response = "```json\n{\"sql\":\"SELECT 1\"}\n```\n后续说明";

        assertEquals("SELECT 1", AiResponseParser.extractCode(response, false, false));
    }

    @Test
    void extractCode_readsNestedSqlFromJsonSnippet() {
        String response = "结果：{\"data\":{\"optimizedSql\":\"SELECT id FROM users WHERE active = 1\"}}";

        assertEquals("SELECT id FROM users WHERE active = 1", AiResponseParser.extractCode(response, false, false));
    }

    @Test
    void extractCode_keepsPlainMarkdownAsFallback() {
        String response = "建议先确认表结构，然后再执行查询。";

        assertEquals(response, AiResponseParser.extractCode(response, false, false));
    }

    @Test
    void extractJsonArray_fromJsonCodeBlockWithMarkdown() {
        String response = "规则如下：\n```json\n[{\"columnName\":\"name\",\"ruleType\":\"NAME\"}]\n```\n请确认";

        assertEquals("[{\"columnName\":\"name\",\"ruleType\":\"NAME\"}]", AiResponseParser.extractJsonArray(response));
    }

    @Test
    void extractJsonArray_fromObjectSnippet() {
        String response = "```json\n{\"rules\":[{\"columnName\":\"age\",\"ruleType\":\"NUMBER\"}],\"note\":\"ok\"}\n```";

        assertEquals("[{\"columnName\":\"age\",\"ruleType\":\"NUMBER\"}]", AiResponseParser.extractJsonArray(response));
    }

    @Test
    void extractJsonObject_fromJsonFenceWithMarkdown() {
        String response = "返回如下：\n```json\n{\"sql\":\"SELECT * FROM t\",\"explanation\":\"ok\"}\n```";

        assertEquals("{\"sql\":\"SELECT * FROM t\",\"explanation\":\"ok\"}", AiResponseParser.extractJsonObject(response));
    }

    @Test
    void extractJsonArray_returnsEmptyArrayWhenMissing() {
        assertEquals("[]", AiResponseParser.extractJsonArray("没有 JSON"));
    }

    @Test
    void extractExplanation_removesFencedBlocksAndMarkdownHeading() {
        String response = "## 原因\n已修复语法错误。\n```sql\nSELECT 1;\n```";

        assertEquals("原因\n已修复语法错误。", AiResponseParser.extractExplanation(response));
    }

    /**
     * 复现 AI 设计表问题：模型把说明文字也写进 ```sql``` 代码块时，
     * extractCode 会把 SQL 和说明一起当成 ddl 返回。
     */
    @Test
    void extractCode_whenExplanationInsideSqlBlock_returnsSqlWithExplanation() {
        String response = "```sql\nCREATE TABLE users (\n  id INT PRIMARY KEY\n);\n\n设计思路：存储用户信息\n关键字段：id 主键\n```";

        String ddl = AiResponseParser.extractCode(response, false, false);
        assertEquals("CREATE TABLE users (\n  id INT PRIMARY KEY\n);\n\n设计思路：存储用户信息\n关键字段：id 主键", ddl);
        assertEquals(true, ddl.contains("设计思路"));
    }

    /**
     * 复现 AI 设计表问题：说明文字在 ```sql``` 代码块内部时，
     * extractExplanation 删除整个代码块后外面没有文字，返回空。
     */
    @Test
    void extractExplanation_whenExplanationInsideSqlBlock_returnsEmpty() {
        String response = "```sql\nCREATE TABLE users (\n  id INT PRIMARY KEY\n);\n\n设计思路：存储用户信息\n关键字段：id 主键\n```";

        assertEquals("", AiResponseParser.extractExplanation(response));
    }

    @Test
    void extractExplanation_whenExplanationInsideSqlBlockAsComments_returnsEmpty() {
        String response = "```sql\n-- 设计思路：存储用户信息\n-- 关键字段：id 主键\nCREATE TABLE users (\n  id INT PRIMARY KEY\n);\n```";

        assertEquals("", AiResponseParser.extractExplanation(response));
    }
}
