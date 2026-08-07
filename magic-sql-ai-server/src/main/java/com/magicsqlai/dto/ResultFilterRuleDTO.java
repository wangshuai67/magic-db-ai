package com.magicsqlai.dto;

import jakarta.validation.constraints.NotBlank;
import lombok.Data;

import java.util.List;

/** 工作台数据库级结果筛选规则。列名与操作符由服务端校验，值只通过 JDBC 参数绑定。 */
@Data
public class ResultFilterRuleDTO {

    @NotBlank(message = "筛选列不能为空")
    private String column;

    @NotBlank(message = "筛选操作符不能为空")
    private String operator;

    /** 当前规则与前一条规则的连接方式：AND / OR。第一条规则忽略此字段。 */
    private String conjunction;

    private Object value;

    private Object endValue;

    private List<Object> values;
}
