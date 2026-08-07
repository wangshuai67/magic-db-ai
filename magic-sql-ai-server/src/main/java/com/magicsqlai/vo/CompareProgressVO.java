package com.magicsqlai.vo;

import lombok.Data;

@Data
public class CompareProgressVO {
    private String taskId;
    private String tableName;
    private long processedRows;
    private long totalRows;
    private String status; // RUNNING, COMPLETED, FAILED
    private String message;
}
