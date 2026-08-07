package com.magicsqlai.vo;

import lombok.Data;

/**
 * SQL 安全检查结果。
 */
@Data
public class SqlSafetyCheckVO {

    /**
     * 是否可安全执行。
     */
    private boolean safe;

    /**
     * 风险等级：LOW/MEDIUM/HIGH
     */
    private String riskLevel;

    /**
     * 风险原因。
     */
    private String reason;

    /**
     * 是否只读语句。
     */
    private boolean readOnly;
}
