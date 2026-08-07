package com.magicsqlai.dto;

import java.util.List;
import java.util.Map;
import lombok.Data;

@Data
public class DataGeneratorDTO {

    private Long dataSourceId;
    private String databaseName;
    private String schemaName;
    private String tableName;
    private int rowCount;
    private int nullPct;
    private int batchSize = 500;
    private List<ColumnRule> rules;
    private boolean preview;
    private String errorStrategy = "STOP_ON_ERROR";
    private int maxErrorRows = 100;

    @Data
    public static class ColumnRule {

        private String columnName;
        private String ruleType; // RANDOM_NAME, RANDOM_EMAIL, RANDOM_PHONE, RANDOM_INT, RANDOM_DECIMAL, RANDOM_DATE, RANDOM_DATETIME, DICTIONARY, UUID, SEQUENCE, FIXED, SKIP, BOOLEAN
        private Map<String, String> params; // min, max, values, format, value
        private Boolean nullable; // 列是否允许 NULL，用于控制空值生成
    }
}
