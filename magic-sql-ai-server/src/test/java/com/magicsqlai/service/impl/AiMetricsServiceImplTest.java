package com.magicsqlai.service.impl;

import com.magicsqlai.vo.AiCallMetricsVO;
import org.junit.jupiter.api.Test;

import static org.junit.jupiter.api.Assertions.*;

class AiMetricsServiceImplTest {

    @Test
    void recordNormalizesMetricDimensions() {
        AiMetricsServiceImpl service = new AiMetricsServiceImpl();

        service.record(" explainSql ", null, " MySQL ", -1, false, "", "failed");

        AiCallMetricsVO metrics = service.getMetrics();

        assertEquals(1, metrics.getTotalCalls());
        assertEquals(0, metrics.getSuccessCalls());
        assertEquals(1, metrics.getFailedCalls());
        assertEquals(1L, metrics.getFunctionDistribution().get("explainSql"));
        assertEquals(1L, metrics.getProviderDistribution().get("default"));
        assertEquals(1L, metrics.getErrorTypeDistribution().get("UnknownError"));
        assertEquals(0, metrics.getRecentRecords().get(0).getElapsedMs());
        assertEquals("MySQL", metrics.getRecentRecords().get(0).getDbType());
    }

    @Test
    void resetClearsRecordedMetrics() {
        AiMetricsServiceImpl service = new AiMetricsServiceImpl();
        service.record("generateSql", "openai", null, 10, true, null, null);

        service.reset();

        AiCallMetricsVO metrics = service.getMetrics();
        assertEquals(0, metrics.getTotalCalls());
        assertTrue(metrics.getRecentRecords().isEmpty());
        assertTrue(metrics.getFunctionDistribution().isEmpty());
    }
}
