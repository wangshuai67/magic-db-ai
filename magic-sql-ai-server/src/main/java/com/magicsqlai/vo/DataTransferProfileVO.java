package com.magicsqlai.vo;

import lombok.Data;

import java.time.LocalDateTime;

@Data
public class DataTransferProfileVO {
    private Long id;
    private String name;
    private Long sourceDatasourceId;
    private String sourceDatabase;
    private Long targetDatasourceId;
    private String targetDatabase;
    private String tables;
    private Boolean transferStructure;
    private Boolean transferData;
    private Integer batchSize;
    private LocalDateTime createTime;
}
