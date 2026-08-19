package com.magicsqlai.entity;

import com.baomidou.mybatisplus.annotation.IdType;
import com.baomidou.mybatisplus.annotation.TableId;
import com.baomidou.mybatisplus.annotation.TableName;
import lombok.Data;

import java.time.LocalDateTime;

@Data
@TableName("driver_download_task")
public class DriverDownloadTask {

    @TableId(value = "task_id", type = IdType.INPUT)
    private String taskId;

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
    private Integer registryRevision;
    private String rootCoordinates;
    private String artifactSetId;
    private String installKey;
    private String artifactFingerprint;
    private String activeInstallKey;
    private String sourceAttemptHistory;
    private String actualSource;
    private String verificationStatus;
    private String expectedSha256;
    private String actualSha256;
    private String failureCode;
    private Long speedBytesPerSecond;
    private Integer recoverable;
    private String retryOfTaskId;
    private Integer cancelable;
    private Integer cancelRequested;
    private LocalDateTime createTime;
    private LocalDateTime startTime;
    private LocalDateTime finishTime;
    private LocalDateTime updateTime;
}