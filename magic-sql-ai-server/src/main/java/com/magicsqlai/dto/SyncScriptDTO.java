package com.magicsqlai.dto;

import jakarta.validation.constraints.NotEmpty;
import jakarta.validation.constraints.NotNull;
import lombok.Data;

import java.util.List;

@Data
public class SyncScriptDTO {
    @NotNull(message = "源数据源ID不能为空")
    private Long sourceDataSourceId;
    private String sourceDatabaseName;
    private String sourceSchemaName;
    @NotNull(message = "目标数据源ID不能为空")
    private Long targetDataSourceId;
    private String targetDatabaseName;
    private String targetSchemaName;
    @NotEmpty(message = "请选择要同步的表")
    private List<String> tableNames;
}
