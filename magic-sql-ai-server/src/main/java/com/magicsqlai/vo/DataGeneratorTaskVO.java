package com.magicsqlai.vo;

import java.time.LocalDateTime;
import java.util.List;
import lombok.Builder;
import lombok.Data;

@Data
@Builder
public class DataGeneratorTaskVO {

    private String taskId;

    private String status;

    private String tableName;

    private long totalRows;

    private long insertedRows;

    private long failedRows;

    private long skippedRows;

    private int progress;

    private String message;

    private String errorMessage;

    private List<String> errorSamples;

    private LocalDateTime createTime;

    private LocalDateTime startTime;

    private LocalDateTime finishTime;
}
