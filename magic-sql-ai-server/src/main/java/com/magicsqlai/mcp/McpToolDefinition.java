package com.magicsqlai.mcp;

import com.fasterxml.jackson.databind.JsonNode;

/**
 * 工具定义。
 *
 * @param name        工具名，如 {@code sql.execute_select}
 * @param description 工具描述，会直接进入客户端的模型上下文
 * @param inputSchema JSON Schema
 * @param access      访问级别，注册处显式声明，用于 tools/list 过滤与执行前拦截
 */
public record McpToolDefinition(
        String name,
        String description,
        JsonNode inputSchema,
        McpToolAccess access
) {

    /** 是否为写入类工具。 */
    public boolean isWrite() {
        return access == McpToolAccess.WRITE;
    }
}
