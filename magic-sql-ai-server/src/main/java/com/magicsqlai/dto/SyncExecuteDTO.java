package com.magicsqlai.dto;

import jakarta.validation.constraints.NotEmpty;
import jakarta.validation.constraints.NotNull;
import lombok.Data;

import java.util.List;

@Data
public class SyncExecuteDTO {
    @NotNull(message = "目标数据源ID不能为空")
    private Long targetDataSourceId;
    private String targetDatabaseName;
    private String targetSchemaName;
    @NotEmpty(message = "请选择要执行的脚本")
    private List<String> scripts;
}
