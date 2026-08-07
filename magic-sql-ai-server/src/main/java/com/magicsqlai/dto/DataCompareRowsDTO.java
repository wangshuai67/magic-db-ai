package com.magicsqlai.dto;

import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.NotEmpty;
import jakarta.validation.constraints.NotNull;
import lombok.Data;

import java.util.List;
import java.util.Map;

@Data
public class DataCompareRowsDTO {

    @NotNull(message = "源数据源ID不能为空")
    private Long sourceDataSourceId;

    private String sourceDatabaseName;

    private String sourceSchemaName;

    @NotNull(message = "目标数据源ID不能为空")
    private Long targetDataSourceId;

    private String targetDatabaseName;

    private String targetSchemaName;

    @NotBlank(message = "请指定表名")
    private String tableName;

    @NotEmpty(message = "请指定用于定位记录的字段")
    private List<String> keyColumns;

    @NotEmpty(message = "请选择要比对的记录")
    private List<Map<String, Object>> keys;

    private List<String> compareColumns;
}
