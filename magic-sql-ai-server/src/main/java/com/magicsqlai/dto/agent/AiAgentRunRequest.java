package com.magicsqlai.dto.agent;

import java.lang.reflect.Array;
import java.util.ArrayList;
import java.util.Collections;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

/**
 * Agent run 创建请求。
 *
 * <p>连接、SQL、结果、错误与选中对象上下文在创建 run 时快照一次，run 生命周期内不再变化——
 * 工作台后续切换连接或修改页面状态不会让正在执行的 run 上下文漂移。
 *
 * @param conversationId 会话 ID，null 时由服务端生成
 * @param prompt         用户输入
 * @param context        连接上下文快照
 * @param provider       指定 AI 提供商，null 用默认
 * @param maxTurns       客户端建议的最大轮次，服务端会收敛到 [5, 30]
 */
public record AiAgentRunRequest(
        String conversationId,
        String prompt,
        AiAgentRunContext context,
        String provider,
        Integer maxTurns
) {

    /**
     * run 创建时的不可变上下文快照。
     *
     * @param dataSourceId   数据源 ID
     * @param databaseName   数据库名
     * @param schemaName     schema 名
     * @param workbenchTabId 发起该 run 的工作台 Tab，仅用于前端归位
     * @param currentSql     当前 SQL 文本
     * @param resultSummary  当前结果摘要，可为嵌套集合
     * @param errorSummary   当前错误摘要，可为嵌套集合
     * @param selectedObject 当前选中对象，可为嵌套集合
     */
    public record AiAgentRunContext(
            Long dataSourceId,
            String databaseName,
            String schemaName,
            String workbenchTabId,
            String currentSql,
            Object resultSummary,
            Object errorSummary,
            Object selectedObject
    ) {
        public AiAgentRunContext {
            resultSummary = immutableValue(resultSummary);
            errorSummary = immutableValue(errorSummary);
            selectedObject = immutableValue(selectedObject);
        }

        /** 兼容只传连接信息的旧 Java 调用与旧 JSON。 */
        public AiAgentRunContext(Long dataSourceId, String databaseName, String schemaName, String workbenchTabId) {
            this(dataSourceId, databaseName, schemaName, workbenchTabId, null, null, null, null);
        }

        public static AiAgentRunContext empty() {
            return new AiAgentRunContext(null, null, null, null, null, null, null, null);
        }

        public AiAgentRunContext snapshot() {
            return new AiAgentRunContext(dataSourceId, databaseName, schemaName, workbenchTabId,
                    currentSql, resultSummary, errorSummary, selectedObject);
        }

        private static Object immutableValue(Object value) {
            if (value == null || value instanceof String || value instanceof Number || value instanceof Boolean) {
                return value;
            }
            if (value instanceof Map<?, ?> map) {
                Map<String, Object> copy = new LinkedHashMap<>();
                map.forEach((key, item) -> copy.put(String.valueOf(key), immutableValue(item)));
                return Collections.unmodifiableMap(copy);
            }
            if (value instanceof Iterable<?> iterable) {
                List<Object> copy = new ArrayList<>();
                iterable.forEach(item -> copy.add(immutableValue(item)));
                return Collections.unmodifiableList(copy);
            }
            if (value.getClass().isArray()) {
                List<Object> copy = new ArrayList<>(Array.getLength(value));
                for (int i = 0; i < Array.getLength(value); i++) {
                    copy.add(immutableValue(Array.get(value, i)));
                }
                return Collections.unmodifiableList(copy);
            }
            return String.valueOf(value);
        }
    }

    public AiAgentRunContext contextOrEmpty() {
        return context != null ? context.snapshot() : AiAgentRunContext.empty();
    }

    public String trimmedPrompt() {
        return prompt == null ? null : prompt.trim();
    }
}
