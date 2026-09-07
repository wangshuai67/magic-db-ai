package com.magicsqlai.dto;

import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.NotNull;
import lombok.Data;

@Data
public class DataTransferProfileDTO {
    private Long id;

    @NotBlank(message = "配置名称不能为空")
    private String name;

    @NotNull(message = "源数据源ID不能为空")
    private Long sourceDatasourceId;

    private String sourceDatabase;
    private String sourceSchemaName;

    @NotNull(message = "目标数据源ID不能为空")
    private Long targetDatasourceId;

    private String targetDatabase;
    private String targetSchemaName;

    private String tables;

    private Boolean transferStructure;
    private Boolean transferData;
    private Integer batchSize;
}
