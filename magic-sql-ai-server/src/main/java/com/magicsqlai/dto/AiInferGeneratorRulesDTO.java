package com.magicsqlai.dto;

import jakarta.validation.constraints.NotBlank;
import lombok.Data;

import java.util.List;

@Data
public class AiInferGeneratorRulesDTO {

    @NotBlank(message = "表名不能为空")
    private String tableName;

    private String dbType;

    private List<ColumnInfo> columns;

    private String modelProvider;

    @Data
    public static class ColumnInfo {
        private String name;
        private String dataType;
        private String comment;
        private Boolean nullable;
    }
}
