package com.magicsqlai.controller;

import com.magicsqlai.common.Result;
import com.magicsqlai.service.AiMetricsService;
import com.magicsqlai.vo.AiCallMetricsVO;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.web.bind.annotation.*;

@Slf4j
@RestController
@RequestMapping("/api/ai/metrics")
@RequiredArgsConstructor
public class AiMetricsController {

    private final AiMetricsService aiMetricsService;

    @GetMapping
    public Result<AiCallMetricsVO> getMetrics() {
        log.info("[ai-metrics] getMetrics");
        AiCallMetricsVO result = aiMetricsService.getMetrics();
        log.info("[ai-metrics] getMetrics success");
        return Result.success(result);
    }

    @PostMapping("/reset")
    public Result<Void> reset() {
        log.info("[ai-metrics] reset");
        aiMetricsService.reset();
        log.info("[ai-metrics] reset success");
        return Result.success();
    }
}
