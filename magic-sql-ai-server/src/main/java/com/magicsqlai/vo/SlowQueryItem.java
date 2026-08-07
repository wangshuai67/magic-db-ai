package com.magicsqlai.vo;

import lombok.Data;

import java.util.List;

@Data
public class SlowQueryItem {
    private String sqlText;
    private String executionTimeMs;
    private String rowsExamined;
    private String rowsSent;
    private String schema;
    private String startTime;
}
