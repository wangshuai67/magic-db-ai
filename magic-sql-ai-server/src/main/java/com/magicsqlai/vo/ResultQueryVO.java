package com.magicsqlai.vo;

import lombok.Data;

/** 数据库级结果查询响应：明确返回能力状态和四层 SQL，避免静默退回当前页语义。 */
@Data
public class ResultQueryVO {

    private Boolean supported;

    private String reason;

    private String baseSql;

    private String filteredSql;

    private String sortedSql;

    private String pageSql;

    /** 仅含 ? 占位符，不回显用户筛选值。 */
    private String previewSql;

    private SqlResultVO result;
}
