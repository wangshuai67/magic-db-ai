package com.magicsqlai.service.tool;

import java.util.concurrent.Callable;

/**
 * 工具调用线程内的执行控制信息。
 *
 * <p>不放进模型可见 arguments，也不扩展 {@link AiToolContext} 的公共快照契约。
 * Runtime 在调用工具前绑定，工具完成后必须恢复，线程池复用时不会串到下一次调用。
 */
public final class AiToolExecutionContext {

    private static final ThreadLocal<SqlExecution> CURRENT_SQL_EXECUTION = new ThreadLocal<>();

    private AiToolExecutionContext() {
    }

    public record SqlExecution(String executionId, int timeoutSecs) {
    }

    public static SqlExecution currentSqlExecution() {
        return CURRENT_SQL_EXECUTION.get();
    }

    public static <T> T withSqlExecution(String executionId, int timeoutSecs, Callable<T> action) throws Exception {
        SqlExecution previous = CURRENT_SQL_EXECUTION.get();
        CURRENT_SQL_EXECUTION.set(new SqlExecution(executionId, timeoutSecs));
        try {
            return action.call();
        } finally {
            if (previous == null) {
                CURRENT_SQL_EXECUTION.remove();
            } else {
                CURRENT_SQL_EXECUTION.set(previous);
            }
        }
    }
}
