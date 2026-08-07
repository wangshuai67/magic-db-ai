package com.magicsqlai.importtask.dto;

import jakarta.validation.Valid;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.NotEmpty;
import jakarta.validation.constraints.NotNull;
import lombok.Data;

import java.util.List;

@Data
public class ImportTaskCreateDTO {
    @NotNull(message = "数据源ID不能为空")
    private Long dataSourceId;
    private String databaseName;
    private String schemaName;
    private String tableName;
    @NotBlank(message = "文件名不能为空")
    private String fileName;
    @NotBlank(message = "导入类型不能为空")
    private String importType;
    @NotBlank(message = "事务模式不能为空")
    private String transactionMode;
    private String preludeSql;
    @NotEmpty(message = "导入批次不能为空")
    @Valid
    private List<ImportTaskBatchDTO> batches;
}
