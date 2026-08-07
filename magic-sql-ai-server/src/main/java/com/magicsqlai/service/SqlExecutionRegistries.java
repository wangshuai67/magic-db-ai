package com.magicsqlai.service;

/**
 * SQL 执行注册表共享入口。
 *
 * <p>工作台执行与静态 EXPLAIN 必须登记到同一个注册表，取消入口才能按 executionId
 * 找到当前 JDBC Statement。保持为进程内单例，不改变 {@link SqlExecutionRegistry} 的公共契约。
 */
public final class SqlExecutionRegistries {

    private static final SqlExecutionRegistry SHARED = new SqlExecutionRegistry();

    private SqlExecutionRegistries() {
    }

    public static SqlExecutionRegistry shared() {
        return SHARED;
    }
}
