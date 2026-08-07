package com.magicsqlai.dto;

import jakarta.validation.constraints.NotBlank;
import lombok.Data;

/** 工作台数据库级结果排序规则。 */
@Data
public class ResultSortRuleDTO {

    @NotBlank(message = "排序列不能为空")
    private String column;

    /** ASC / DESC。 */
    private String direction;
}
