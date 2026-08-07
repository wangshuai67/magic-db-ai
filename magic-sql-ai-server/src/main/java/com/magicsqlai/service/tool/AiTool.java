package com.magicsqlai.service.tool;

import com.fasterxml.jackson.databind.JsonNode;
import com.magicsqlai.dto.agent.AiToolDefinition;

/**
 * Agent 工具（协议无关）。
 *
 * <p>与 MCP 协议解耦：MCP 侧的 {@code McpToolService} 保持不动，本接口只服务于 Agent Runtime。
 * P0 仅实现只读工具。
 */
public interface AiTool {

    /**
     * 工具定义（名称、描述、JSON Schema、只读与并行标记、超时与结果上限）。
     */
    AiToolDefinition definition();

    /**
     * 执行工具。
     *
     * @param context   run 冻结快照
     * @param arguments 模型传入的参数（可能为 null 或空对象）
     * @return 结构化结果；业务失败用 {@link AiToolResult#error} 表达，不抛异常
     * @throws AiToolArgumentException 参数不符合 schema
     * @throws Exception              底层不可恢复异常，由 Registry 统一脱敏
     */
    AiToolResult execute(AiToolContext context, JsonNode arguments) throws Exception;
}
