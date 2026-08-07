package com.magicsqlai.dto;

import jakarta.validation.constraints.NotBlank;
import lombok.Data;

import java.util.List;
import java.util.Map;

/**
 * AI 生成下一步 SQL 请求（基于当前查询结果 + 用户意图）。
 */
@Data
public class AiGenerateNextQueryDTO {

    /** 上一条已执行的 SQL（必填，作为上下文）。 */
    @NotBlank(message = "executedSql 不能为空")
    private String executedSql;

    /** 用户意图（如"按部门聚合"/"找出 amount > 1000 的行"）。 */
    @NotBlank(message = "intent 不能为空")
    private String intent;

    /** 数据库类型（影响方言）。 */
    private String dbType;

    /** 当前结果集列统计（与 analyzeResult 共用结构）。 */
    private List<Map<String, Object>> columns;

    /** 结果集行数（可选）。 */
    private Integer rowCount;

    /** 模型提供商（可选）。 */
    private String modelProvider;
}
