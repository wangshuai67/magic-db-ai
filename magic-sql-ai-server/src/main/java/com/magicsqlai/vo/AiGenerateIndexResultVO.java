package com.magicsqlai.vo;

import lombok.Data;

import java.util.List;

/**
 * AI 索引建议响应（结构化）。
 */
@Data
public class AiGenerateIndexResultVO {

    /** 索引建议列表（每条含 DDL + 收益 + 写入成本说明）。 */
    private List<IndexSuggestion> suggestions;

    /** 原始 LLM 响应，便于调试。 */
    private String rawResponse;

    @Data
    public static class IndexSuggestion {
        /** 索引 DDL（如 `CREATE INDEX idx_user_email ON user(email)`）。 */
        private String ddl;

        /** 适用 SQL 模式说明。 */
        private String applicableSql;

        /** 预期查询收益（如"将全表扫描转为索引查找"）。 */
        private String expectedBenefit;

        /** 写入成本说明（如"INSERT/UPDATE 时多写一次 B+ 树"）。 */
        private String writeCost;
    }
}
