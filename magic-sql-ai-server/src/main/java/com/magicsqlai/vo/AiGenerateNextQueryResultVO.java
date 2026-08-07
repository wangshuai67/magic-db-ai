package com.magicsqlai.vo;

import lombok.Data;

import java.util.List;

/**
 * AI 生成下一步 SQL 响应。
 *
 * <p>注意：候选 SQL 不应被默认执行，前端展示后由用户决定复制/插入编辑器/执行。
 */
@Data
public class AiGenerateNextQueryResultVO {

    /** 候选 SQL 列表（通常 1-3 条）。 */
    private List<Candidate> candidates;

    /** 原始 LLM 响应。 */
    private String rawResponse;

    @Data
    public static class Candidate {
        private String sql;
        private String explanation;
    }
}
