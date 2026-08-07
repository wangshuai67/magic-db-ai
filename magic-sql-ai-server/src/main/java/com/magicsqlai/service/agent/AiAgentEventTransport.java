package com.magicsqlai.service.agent;

import com.magicsqlai.dto.agent.AiAgentEvent;

/**
 * 事件出口抽象。生产实现写 SSE，测试实现收集到内存列表，
 * Runtime 不感知传输细节，因此单测不需要起 Web 容器。
 */
public interface AiAgentEventTransport {

    /**
     * 发送一个事件。实现应保证异常不向上抛（客户端断开不应影响 Runtime 收尾）。
     */
    void send(AiAgentEvent event);

    /**
     * run 结束后关闭传输。必须幂等。
     */
    void complete();
}
