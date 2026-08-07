package com.magicsqlai.dto;

import jakarta.validation.constraints.NotBlank;
import lombok.Data;

import java.util.List;
import java.util.Map;

@Data
public class AiAnalyzeResultDTO {

    @NotBlank(message = "SQL不能为空")
    private String sql;

    private String dbType;

    private String modelProvider;

    private List<ColumnStats> columns;

    private int rowCount;

    /**
     * 用户针对结果集提出的问题（可选）。
     *
     * <p>非空时，prompt 会引导 LLM 优先回答该问题，而非泛化的"数据概况/发现/异常/可视化建议"四段式。
     */
    private String question;

    /**
     * 样例数据行（可选），用于 AI 问数时提供具体数据示例。
     */
    private List<Map<String, Object>> sampleRows;

    @Data
    public static class ColumnStats {
        private String name;
        private String dataType;
        private Object min;
        private Object max;
        private Double avg;
        private Integer nullCount;
        private Integer distinctCount;
        private List<Map<String, Object>> topValues;
    }
}
