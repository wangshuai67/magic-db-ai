package com.magicsqlai.service.tool.impl;

import com.fasterxml.jackson.databind.JsonNode;
import com.magicsqlai.service.tool.AiToolArgumentException;
import com.magicsqlai.service.tool.AiToolContext;

/**
 * 工具实现共用的上下文校验。
 */
final class AiToolContexts {

    /** 模型不允许通过 arguments 覆盖的连接字段。 */
    private static final String[] CONNECTION_FIELDS = {"dataSourceId", "databaseName", "schemaName"};

    private AiToolContexts() {
    }

    /**
     * 取快照中的 dataSourceId，缺失即拒绝执行。
     */
    static Long requireDataSourceId(AiToolContext context) {
        Long dataSourceId = context == null ? null : context.dataSourceId();
        if (dataSourceId == null) {
            throw new AiToolArgumentException("当前会话未选择数据源，无法查询数据库信息");
        }
        return dataSourceId;
    }

    /**
     * 显式拒绝模型尝试覆盖连接上下文，避免越权切换数据源。
     */
    static void rejectConnectionOverride(JsonNode arguments) {
        if (arguments == null) {
            return;
        }
        for (String forbidden : CONNECTION_FIELDS) {
            if (arguments.hasNonNull(forbidden)) {
                throw new AiToolArgumentException("不允许通过参数指定 " + forbidden + "，连接上下文由工作台决定");
            }
        }
    }
}
