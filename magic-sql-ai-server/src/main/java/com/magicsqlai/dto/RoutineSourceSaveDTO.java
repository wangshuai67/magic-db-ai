package com.magicsqlai.dto;

import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.NotNull;
import jakarta.validation.constraints.Pattern;
import jakarta.validation.constraints.Size;
import lombok.Data;

@Data
public class RoutineSourceSaveDTO {

    @NotNull(message = "请选择数据源")
    private Long dataSourceId;

    private String databaseName;

    private String schemaName;

    @NotBlank(message = "对象类型不能为空")
    @Pattern(regexp = "^(function|procedure|package|package_body)$", message = "不支持的程序对象类型")
    private String objectKind;

    @NotBlank(message = "对象名称不能为空")
    private String objectName;

    @NotBlank(message = "源码不能为空")
    @Size(max = 2097152, message = "源码不能超过 2MB")
    private String source;
}
