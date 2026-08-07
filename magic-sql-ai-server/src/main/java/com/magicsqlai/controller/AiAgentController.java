package com.magicsqlai.controller;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.magicsqlai.common.BusinessException;
import com.magicsqlai.common.Result;
import com.magicsqlai.config.AiAgentProperties;
import com.magicsqlai.dto.agent.AiAgentEvent;
import com.magicsqlai.dto.agent.AiAgentErrorCode;
import com.magicsqlai.dto.agent.AiAgentEventType;
import com.magicsqlai.dto.agent.AiAgentRunRequest;
import com.magicsqlai.dto.agent.AiAgentRunStatus;
import com.magicsqlai.dto.agent.AiToolDefinition;
import com.magicsqlai.service.agent.AiAgentRuntimeService;
import com.magicsqlai.service.agent.SseAgentEventTransport;
import com.magicsqlai.service.tool.AiToolRegistry;
import jakarta.servlet.http.HttpServletResponse;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.http.MediaType;
import org.springframework.web.bind.annotation.DeleteMapping;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;
import org.springframework.web.servlet.mvc.method.annotation.SseEmitter;

import java.nio.charset.StandardCharsets;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

/**
 * Agent Runtime HTTP 入口（开发指导 §9）。
 *
 * <p>独立于 {@code AiController}：既有 generate/explain/fix/optimize 接口不受影响。
 * 本控制器只做参数校验、SSE 生命周期和取消入口，不含业务逻辑。
 */
@Slf4j
@RestController
@RequestMapping("/api/ai/agent")
@RequiredArgsConstructor
public class AiAgentController {

    private final AiAgentRuntimeService runtimeService;
    private final AiAgentProperties properties;
    private final AiToolRegistry toolRegistry;
    private final ObjectMapper objectMapper = new ObjectMapper();

    /**
     * 创建并流式执行一个 Agent run。
     */
    @PostMapping(value = "/runs", produces = MediaType.TEXT_EVENT_STREAM_VALUE + ";charset=UTF-8")
    public SseEmitter createRun(@RequestBody AiAgentRunRequest request, HttpServletResponse response) {
        // 在响应上钉死 charset：事件里的错误提示和工具摘要都是中文。SseEmitter 只会补 text/event-stream
        // 而不带 charset，那时字符集取决于 StringHttpMessageConverter 的默认值，中文会变成 ?
        response.setContentType(MediaType.TEXT_EVENT_STREAM_VALUE + ";charset=UTF-8");
        response.setCharacterEncoding(StandardCharsets.UTF_8.name());
        // emitter 超时留出余量：Runtime 自己的 run 超时先触发，前端总能收到终态事件
        SseEmitter emitter = new SseEmitter(properties.getRunTimeoutMs() + 30_000L);
        SseAgentEventTransport transport = new SseAgentEventTransport(emitter, objectMapper);
        try {
            var run = runtimeService.start(request, transport);
            // 客户端断开 / 超时都当作取消，避免后台继续跑工具
            emitter.onCompletion(() -> runtimeService.cancel(run.getRunId()));
            emitter.onTimeout(() -> runtimeService.cancel(run.getRunId()));
            emitter.onError(e -> runtimeService.cancel(run.getRunId()));
        } catch (BusinessException e) {
            emitRejection(transport, e.getMessage());
        } catch (Exception e) {
            log.error("Agent run 创建失败: {}", e.getMessage(), e);
            emitRejection(transport, "AI 助手启动失败");
        }
        return emitter;
    }

    /**
     * 取消一个 run。重复取消幂等，已结束的 run 返回 accepted=false。
     *
     * <p>规范路由是 {@code POST /runs/{runId}/cancel}，与 backup / import / driver / sql
     * 各模块的取消入口一致（异步任务统一契约 {@code POST /<module>/tasks/{taskId}/cancel}），
     * 也是前端 {@code cancelAgentRun} 实际调用的地址。
     */
    @PostMapping("/runs/{runId}/cancel")
    public Result<Map<String, Object>> cancelRun(@PathVariable String runId) {
        boolean accepted = runtimeService.cancel(runId);
        Map<String, Object> data = new LinkedHashMap<>();
        data.put("runId", runId);
        data.put("accepted", accepted);
        data.put("status", accepted ? AiAgentRunStatus.CANCELLING.name() : "NOT_RUNNING");
        return Result.success(data);
    }

    /**
     * {@code DELETE /runs/{runId}} 兼容别名：Python 回归（tests/04_ai/test_agent_runtime.py）
     * 与 Kimi 测试指导按开发指导 §9 用的是这个形式，保留以免破坏既有脚本。
     * 行为与 {@link #cancelRun(String)} 完全一致。
     */
    @DeleteMapping("/runs/{runId}")
    public Result<Map<String, Object>> cancelRunByDelete(@PathVariable String runId) {
        return cancelRun(runId);
    }

    /**
     * Agent 可用工具与运行参数，供前端展示工具卡片文案。
     */
    @GetMapping("/capabilities")
    public Result<Map<String, Object>> capabilities() {
        Map<String, Object> data = new LinkedHashMap<>();
        data.put("toolsEnabled", properties.isToolsEnabled());
        data.put("maxTurns", properties.getMaxTurns());
        data.put("runTimeoutMs", properties.getRunTimeoutMs());
        data.put("toolTimeoutMs", properties.getToolTimeoutMs());
        data.put("events", AiAgentEventType.ALL_EVENTS);
        data.put("terminalEvents", AiAgentEventType.TERMINAL_EVENTS);
        // 工具关闭时对外报空列表，前端不必自己判断 toolsEnabled 再决定是否渲染工具卡片
        data.put("tools", properties.isToolsEnabled()
                ? toolRegistry.definitions().stream().map(AiToolDefinition::name).toList()
                : List.of());
        return Result.success(data);
    }

    /**
     * 创建阶段就被拒绝时，仍然按事件协议吐一个 run.failed，前端只需处理一套状态机。
     */
    private void emitRejection(SseAgentEventTransport transport, String message) {
        transport.send(new AiAgentEvent(
                1L,
                AiAgentEventType.RUN_FAILED,
                null,
                null,
                0,
                System.currentTimeMillis(),
                AiAgentEvent.data(
                        "status", AiAgentRunStatus.FAILED.name(),
                        "errorCode", AiAgentErrorCode.INVALID_REQUEST.code(),
                        "errorMessage", message == null || message.isBlank() ? "请求不合法" : message
                )
        ));
        transport.complete();
    }
}
