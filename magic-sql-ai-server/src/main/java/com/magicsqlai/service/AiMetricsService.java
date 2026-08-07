package com.magicsqlai.service;

import com.magicsqlai.vo.AiCallMetricsVO;

public interface AiMetricsService {

    void record(String function, String provider, String dbType, long elapsedMs, boolean success, String errorType, String errorMessage);

    AiCallMetricsVO getMetrics();

    void reset();
}
