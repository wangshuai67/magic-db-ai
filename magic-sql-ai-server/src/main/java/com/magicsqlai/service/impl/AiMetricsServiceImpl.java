package com.magicsqlai.service.impl;

import com.magicsqlai.service.AiMetricsService;
import com.magicsqlai.vo.AiCallMetricsVO;
import com.magicsqlai.vo.AiCallRecordVO;
import org.springframework.stereotype.Service;

import java.util.ArrayList;
import java.util.Collections;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.CopyOnWriteArrayList;
import java.util.concurrent.atomic.AtomicLong;

@Service
public class AiMetricsServiceImpl implements AiMetricsService {

    private static final int MAX_RECENT = 200;

    private final AtomicLong totalCalls = new AtomicLong(0);
    private final AtomicLong successCalls = new AtomicLong(0);
    private final AtomicLong failedCalls = new AtomicLong(0);
    private final List<Long> latencies = new CopyOnWriteArrayList<>();
    private final Map<String, AtomicLong> errorTypes = new ConcurrentHashMap<>();
    private final Map<String, AtomicLong> functionCounts = new ConcurrentHashMap<>();
    private final Map<String, AtomicLong> providerCounts = new ConcurrentHashMap<>();
    private final List<AiCallRecordVO> recentRecords = new CopyOnWriteArrayList<>();

    @Override
    public void record(String function, String provider, String dbType, long elapsedMs,
                       boolean success, String errorType, String errorMessage) {
        String normalizedFunction = normalize(function, "unknown");
        String normalizedProvider = normalize(provider, "default");
        String normalizedDbType = normalize(dbType, null);
        String normalizedErrorType = success ? null : normalize(errorType, "UnknownError");
        long safeElapsedMs = Math.max(0, elapsedMs);

        totalCalls.incrementAndGet();
        if (success) {
            successCalls.incrementAndGet();
        } else {
            failedCalls.incrementAndGet();
        }
        latencies.add(safeElapsedMs);
        if (normalizedErrorType != null) {
            errorTypes.computeIfAbsent(normalizedErrorType, k -> new AtomicLong(0)).incrementAndGet();
        }
        functionCounts.computeIfAbsent(normalizedFunction, k -> new AtomicLong(0)).incrementAndGet();
        providerCounts.computeIfAbsent(normalizedProvider, k -> new AtomicLong(0)).incrementAndGet();

        AiCallRecordVO record = new AiCallRecordVO();
        record.setFunction(normalizedFunction);
        record.setProvider(normalizedProvider);
        record.setDbType(normalizedDbType);
        record.setStartTime(System.currentTimeMillis() - safeElapsedMs);
        record.setElapsedMs(safeElapsedMs);
        record.setSuccess(success);
        record.setErrorType(normalizedErrorType);
        record.setErrorMessage(errorMessage);
        recentRecords.add(record);
        while (recentRecords.size() > MAX_RECENT) {
            recentRecords.remove(0);
        }
    }

    @Override
    public AiCallMetricsVO getMetrics() {
        AiCallMetricsVO vo = new AiCallMetricsVO();
        vo.setTotalCalls(totalCalls.get());
        vo.setSuccessCalls(successCalls.get());
        vo.setFailedCalls(failedCalls.get());

        List<Long> sorted = new ArrayList<>(latencies);
        Collections.sort(sorted);
        if (!sorted.isEmpty()) {
            vo.setAvgLatencyMs(sorted.stream().mapToLong(Long::longValue).average().orElse(0));
            vo.setP95LatencyMs(percentile(sorted, 0.95));
            vo.setP99LatencyMs(percentile(sorted, 0.99));
        }

        vo.setErrorTypeDistribution(toMap(errorTypes));
        vo.setFunctionDistribution(toMap(functionCounts));
        vo.setProviderDistribution(toMap(providerCounts));
        vo.setRecentRecords(new ArrayList<>(recentRecords));
        return vo;
    }

    @Override
    public void reset() {
        totalCalls.set(0);
        successCalls.set(0);
        failedCalls.set(0);
        latencies.clear();
        errorTypes.clear();
        functionCounts.clear();
        providerCounts.clear();
        recentRecords.clear();
    }

    private double percentile(List<Long> sorted, double p) {
        if (sorted.isEmpty()) return 0;
        int index = (int) Math.ceil(p * sorted.size()) - 1;
        if (index < 0) index = 0;
        if (index >= sorted.size()) index = sorted.size() - 1;
        return sorted.get(index);
    }

    private Map<String, Long> toMap(Map<String, AtomicLong> map) {
        Map<String, Long> result = new LinkedHashMap<>();
        map.forEach((k, v) -> result.put(k, v.get()));
        return result;
    }

    private String normalize(String value, String fallback) {
        if (value == null || value.trim().isEmpty()) {
            return fallback;
        }
        return value.trim();
    }
}
