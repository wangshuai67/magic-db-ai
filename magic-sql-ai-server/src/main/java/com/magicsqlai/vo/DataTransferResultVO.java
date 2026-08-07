package com.magicsqlai.vo;

import lombok.Data;

import java.util.List;

@Data
public class DataTransferResultVO {
    private String taskId;
    private int totalTables;
    private int successTables;
    private int failedTables;
    private long totalRowsTransferred;
    private long totalDurationMs;
    private List<TableTransferResult> tableResults;

    @Data
    public static class TableTransferResult {
        private String tableName;
        private boolean structureCreated;
        private long rowsTransferred;
        private boolean success;
        private String error;
        private long durationMs;
    }
}
