package com.magicsqlai.service.agent;

import com.magicsqlai.dto.agent.AiAgentRunRequest;

/**
 * Agent Runtime：状态机 + 工具循环。
 *
 * <p>本层不直接接触 JDBC，也不感知 HTTP/SSE，只通过 {@link AiAgentEventTransport} 输出事件。
 */
public interface AiAgentRuntimeService {

    /**
     * 创建并异步启动一个 run。方法立即返回，事件通过 transport 异步推送。
     *
     * @param request   run 请求
     * @param transport 事件出口
     * @return 已注册的 run（含 runId / conversationId）
     * @throws com.magicsqlai.common.BusinessException 参数不合法或并发已达上限
     */
    AiAgentRun start(AiAgentRunRequest request, AiAgentEventTransport transport);

    /**
     * 同步执行一个 run（在当前线程跑完整个循环），供测试与内部编排使用。
     */
    AiAgentRun execute(AiAgentRunRequest request, AiAgentEventTransport transport);

    /**
     * 取消一个 run。重复取消幂等。
     *
     * @return true 表示取消请求被接受；false 表示 run 不存在或已进入终态
     */
    boolean cancel(String runId);
}
