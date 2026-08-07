package com.magicsqlai.vo;

import lombok.Data;

/** 数据库级结果查询的独立总数统计响应。 */
@Data
public class ResultQueryCountVO {

    private Boolean supported;

    private String reason;

    /** 仅含 ? 占位符，不回显用户筛选值。 */
    private String previewSql;

    private SqlCountResultVO result;
}
