package com.magicsqlai.dto;

import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.NotEmpty;
import jakarta.validation.constraints.NotNull;
import lombok.Data;

import java.util.List;
import java.util.Map;

@Data
public class DataCompareScriptDTO {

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

    @NotEmpty(message = "请选择要同步的差异行")
    private List<SelectedDiff> selectedDiffs;

    @Data
    public static class SelectedDiff {
        /** ADDED / DELETED / MODIFIED */
        private String diffType;
        /** 主键列值 */
        private Map<String, Object> pkValues;
        /** 源端行数据（ADDED/MODIFIED 时使用） */
        private Map<String, Object> sourceValues;
    }
}