package com.magicsqlai.controller;

import com.magicsqlai.common.GlobalExceptionHandler;
import com.magicsqlai.service.AiMetricsService;
import com.magicsqlai.vo.AiCallMetricsVO;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.setup.MockMvcBuilders;

import java.util.List;

import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

/**
 * AI 指标 HTTP 入口的协议层契约测试：getMetrics 返回 VO 结构、reset 透传调用，
 * 服务层用替身，不起 Spring 上下文。
 */
@DisplayName("AI 指标控制器 HTTP 契约")
class AiMetricsControllerTest {

    private AiMetricsService service;
    private MockMvc mockMvc;

    @BeforeEach
    void setUp() {
        service = mock(AiMetricsService.class);
        mockMvc = MockMvcBuilders.standaloneSetup(new AiMetricsController(service))
                .setControllerAdvice(new GlobalExceptionHandler())
                .build();
    }

    @Test
    @DisplayName("GET /api/ai/metrics 返回完整指标结构")
    void getMetricsReturnsVo() throws Exception {
        AiCallMetricsVO vo = new AiCallMetricsVO();
        vo.setTotalCalls(10);
        vo.setSuccessCalls(9);
        vo.setFailedCalls(1);
        vo.setAvgLatencyMs(123.5);
        vo.setP95LatencyMs(300.0);
        vo.setP99LatencyMs(420.0);
        vo.setRecentRecords(List.of());
        when(service.getMetrics()).thenReturn(vo);

        mockMvc.perform(get("/api/ai/metrics"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.code").value(200))
                .andExpect(jsonPath("$.data.totalCalls").value(10))
                .andExpect(jsonPath("$.data.successCalls").value(9))
                .andExpect(jsonPath("$.data.failedCalls").value(1))
                .andExpect(jsonPath("$.data.avgLatencyMs").value(123.5))
                .andExpect(jsonPath("$.data.p95LatencyMs").value(300.0))
                .andExpect(jsonPath("$.data.p99LatencyMs").value(420.0))
                .andExpect(jsonPath("$.data.recentRecords.length()").value(0));
    }

    @Test
    @DisplayName("POST /api/ai/metrics/reset 透传 reset 并返回成功")
    void resetCallsService() throws Exception {
        mockMvc.perform(post("/api/ai/metrics/reset"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.code").value(200))
                .andExpect(jsonPath("$.message").value("success"));

        verify(service).reset();
    }
}
