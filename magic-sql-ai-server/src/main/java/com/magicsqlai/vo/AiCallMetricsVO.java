package com.magicsqlai.vo;

import lombok.Data;

import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

@Data
public class AiCallMetricsVO {

    private long totalCalls;
    private long successCalls;
    private long failedCalls;
    private double avgLatencyMs;
    private double p95LatencyMs;
    private double p99LatencyMs;
    private Map<String, Long> errorTypeDistribution = new LinkedHashMap<>();
    private Map<String, Long> functionDistribution = new LinkedHashMap<>();
    private Map<String, Long> providerDistribution = new LinkedHashMap<>();
    private List<AiCallRecordVO> recentRecords;
}
