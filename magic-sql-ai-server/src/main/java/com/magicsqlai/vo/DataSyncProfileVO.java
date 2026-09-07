package com.magicsqlai.vo;

import lombok.Data;

import java.time.LocalDateTime;
import java.util.List;

@Data
public class DataSyncProfileVO {
    private Long id;
    private String name;
    private Long sourceDatasourceId;
    private String sourceDatabase;
    private String sourceSchemaName;
    private Long targetDatasourceId;
    private String targetDatabase;
    private String targetSchemaName;
    private List<String> tableNames;
    private String options;
    private LocalDateTime createTime;
}
