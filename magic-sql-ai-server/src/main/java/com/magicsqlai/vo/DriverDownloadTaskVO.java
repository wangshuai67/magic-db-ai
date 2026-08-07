package com.magicsqlai.vo;

import lombok.AllArgsConstructor;
import lombok.Builder;
import lombok.Data;
import lombok.NoArgsConstructor;

import java.time.LocalDateTime;

@Data
@Builder
@NoArgsConstructor
@AllArgsConstructor
public class DriverDownloadTaskVO {
    private String taskId;
    private String taskType;
    private String title;
    private String driverKey;
    private String driverName;
    private Long libraryId;
    private Integer libraryIndex;
    private String libraryName;
    private String status;
    private String currentStep;
    private Integer progress;
    private Long completedUnits;
    private Long totalUnits;
    private String message;
    private String errorMessage;
    private String resultReference;
    private Boolean cancelable;
    private LocalDateTime createTime;
    private LocalDateTime startTime;
    private LocalDateTime finishTime;
    private LocalDateTime updateTime;
}