package com.magicsqlai.dto;

import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.NotNull;
import jakarta.validation.constraints.Pattern;
import lombok.Data;

@Data
public class RenameObjectDTO {

    @NotNull(message = "请选择数据源")
    private Long dataSourceId;

    private String databaseName;

    private String schemaName;

    @NotBlank(message = "对象类型不能为空")
    @Pattern(regexp = "^(table|view)$", message = "仅支持 table 或 view")
    private String objectType;

    @NotBlank(message = "原名称不能为空")
    @Pattern(regexp = "^[a-zA-Z0-9_\\-$\\u4e00-\\u9fa5]+$", message = "名称包含非法字符")
    private String oldName;

    @NotBlank(message = "新名称不能为空")
    @Pattern(regexp = "^[a-zA-Z0-9_\\-$\\u4e00-\\u9fa5]+$", message = "名称包含非法字符")
    private String newName;
}
