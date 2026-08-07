package com.magicsqlai.vo;

import lombok.Data;

import java.time.Instant;

@Data
public class AiCallRecordVO {

    private String function;
    private String provider;
    private String dbType;
    private long startTime;
    private long elapsedMs;
    private boolean success;
    private String errorType;
    private String errorMessage;
}
