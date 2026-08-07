package com.magicsqlai.dto;

import jakarta.validation.constraints.NotBlank;
import lombok.Data;

/**
 * SQL 兼容性改写请求
 */
@Data
public class SqlRewriteDTO {
    /** 源 SQL */
    @NotBlank(message = "sourceSql 不能为空")
    private String sourceSql;
    /** 源数据库类型 */
    @NotBlank(message = "sourceDbType 不能为空")
    private String sourceDbType;
    /** 目标数据库类型 */
    @NotBlank(message = "targetDbType 不能为空")
    private String targetDbType;
    /** 对象类型: PROCEDURE / FUNCTION / TRIGGER / VIEW / QUERY */
    private String objectType;
    /** 目标数据库版本，如 "4.2" / "V8R6" / "8.1"，影响可用语法（如 OFFSET/FETCH、IDENTITY） */
    private String targetVersion;
    /** 是否在规则改写后调用 AI 处理规则未覆盖的部分（默认 false，保证响应速度） */
    private Boolean useAi;
    /** AI 提供商（useAi=true 时生效，为空用默认） */
    private String modelProvider;
}
