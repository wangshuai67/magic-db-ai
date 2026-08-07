package com.magicsqlai.service.tool;

import java.util.function.BooleanSupplier;

/**
 * Agent 工具执行上下文（冻结快照）。
 *
 * <p>快照在 run 启动时生成，之后不可变。模型无法通过 tool arguments 覆盖 {@code dataSourceId}
 * 等连接信息，避免越权切换连接。
 *
 * @param runId          run 标识
 * @param conversationId 会话标识
 * @param dataSourceId   数据源 ID（权威来源，工具不接受模型传入的 dataSourceId）
 * @param databaseName   数据库名
 * @param schemaName     Schema 名
 * @param workbenchTabId 工作台 Tab 标识（仅用于观测）
 * @param cancelToken    取消检查器，返回 true 表示已请求取消
 * @param deadlineMillis run 截止时间（{@code System.currentTimeMillis()} 口径），null 表示不限制
 */
public record AiToolContext(
        String runId,
        String conversationId,
        Long dataSourceId,
        String databaseName,
        String schemaName,
        String workbenchTabId,
        BooleanSupplier cancelToken,
        Long deadlineMillis
) {

    /**
     * 是否已请求取消。
     */
    public boolean cancelled() {
        return cancelToken != null && cancelToken.getAsBoolean();
    }

    /**
     * 距 run 截止时间的剩余毫秒数；无截止时间时返回 {@link Long#MAX_VALUE}。
     */
    public long remainingMillis() {
        if (deadlineMillis == null) {
            return Long.MAX_VALUE;
        }
        return deadlineMillis - System.currentTimeMillis();
    }

    /**
     * 是否已超过 run 截止时间。
     */
    public boolean expired() {
        return remainingMillis() <= 0;
    }

    /**
     * 构造最小上下文（测试与无取消场景使用）。
     */
    public static AiToolContext of(Long dataSourceId, String databaseName, String schemaName) {
        return new AiToolContext(null, null, dataSourceId, databaseName, schemaName, null, null, null);
    }
}
