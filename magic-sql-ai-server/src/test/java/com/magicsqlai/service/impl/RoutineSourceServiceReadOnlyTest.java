package com.magicsqlai.service.impl;

import com.magicsqlai.common.BusinessException;
import org.junit.jupiter.api.Test;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatCode;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

/**
 * MySQL/PostgreSQL 只读源码查看测试
 * 验证：读路径允许，写路径拒绝
 */
class RoutineSourceServiceReadOnlyTest {

    private final RoutineSourceServiceImpl service = new RoutineSourceServiceImpl(null, null, null);

    // ========== requireReadSupported 测试（允许 MySQL/PG） ==========

    @Test
    void testRequireReadSupported_MySqlProcedure_allowed() throws Exception {
        java.lang.reflect.Method method = RoutineSourceServiceImpl.class
                .getDeclaredMethod("requireReadSupported", String.class, String.class);
        method.setAccessible(true);

        method.invoke(service, "MYSQL", "procedure");
        // 不抛异常即通过
    }

    @Test
    void testRequireReadSupported_MySqlFunction_allowed() throws Exception {
        java.lang.reflect.Method method = RoutineSourceServiceImpl.class
                .getDeclaredMethod("requireReadSupported", String.class, String.class);
        method.setAccessible(true);

        method.invoke(service, "MYSQL", "function");
    }

    @Test
    void testRequireReadSupported_PostgreSqlProcedure_allowed() throws Exception {
        java.lang.reflect.Method method = RoutineSourceServiceImpl.class
                .getDeclaredMethod("requireReadSupported", String.class, String.class);
        method.setAccessible(true);

        method.invoke(service, "POSTGRESQL", "procedure");
    }

    @Test
    void testRequireReadSupported_PostgreSqlFunction_allowed() throws Exception {
        java.lang.reflect.Method method = RoutineSourceServiceImpl.class
                .getDeclaredMethod("requireReadSupported", String.class, String.class);
        method.setAccessible(true);

        method.invoke(service, "POSTGRESQL", "function");
    }

    @Test
    void testRequireReadSupported_unsupportedDb_denied() throws Exception {
        java.lang.reflect.Method method = RoutineSourceServiceImpl.class
                .getDeclaredMethod("requireReadSupported", String.class, String.class);
        method.setAccessible(true);

        try {
            method.invoke(service, "CLICKHOUSE", "procedure");
            throw new AssertionError("应该抛出 BusinessException");
        } catch (java.lang.reflect.InvocationTargetException e) {
            assertThat(e.getCause())
                    .isInstanceOf(BusinessException.class)
                    .hasMessageContaining("不支持源码查看");
        }
    }

    // ========== requireWriteSupported 测试（拒绝 MySQL/PG） ==========

    @Test
    void testRequireWriteSupported_MySqlProcedure_denied() throws Exception {
        java.lang.reflect.Method method = RoutineSourceServiceImpl.class
                .getDeclaredMethod("requireWriteSupported", String.class, String.class);
        method.setAccessible(true);

        try {
            method.invoke(service, "MYSQL", "procedure");
            throw new AssertionError("应该抛出 BusinessException");
        } catch (java.lang.reflect.InvocationTargetException e) {
            assertThat(e.getCause())
                    .isInstanceOf(BusinessException.class)
                    .hasMessageContaining("不支持源码编辑保存");
        }
    }

    @Test
    void testRequireWriteSupported_PostgreSqlFunction_denied() throws Exception {
        java.lang.reflect.Method method = RoutineSourceServiceImpl.class
                .getDeclaredMethod("requireWriteSupported", String.class, String.class);
        method.setAccessible(true);

        try {
            method.invoke(service, "POSTGRESQL", "function");
            throw new AssertionError("应该抛出 BusinessException");
        } catch (java.lang.reflect.InvocationTargetException e) {
            assertThat(e.getCause())
                    .isInstanceOf(BusinessException.class)
                    .hasMessageContaining("不支持源码编辑保存");
        }
    }

    @Test
    void testRequireWriteSupported_Oracle_allowed() throws Exception {
        java.lang.reflect.Method method = RoutineSourceServiceImpl.class
                .getDeclaredMethod("requireWriteSupported", String.class, String.class);
        method.setAccessible(true);

        method.invoke(service, "ORACLE", "procedure");
    }

    @Test
    void testRequireWriteSupported_SqlServer_allowed() throws Exception {
        java.lang.reflect.Method method = RoutineSourceServiceImpl.class
                .getDeclaredMethod("requireWriteSupported", String.class, String.class);
        method.setAccessible(true);

        method.invoke(service, "SQLSERVER", "procedure");
    }

    // ========== quoteMySqlIdentifier 单元测试 ==========

    @Test
    void testQuoteMySqlIdentifier_normal() throws Exception {
        java.lang.reflect.Method method = RoutineSourceServiceImpl.class
                .getDeclaredMethod("quoteMySqlIdentifier", String.class);
        method.setAccessible(true);

        assertThat(method.invoke(service, "test_proc")).isEqualTo("`test_proc`");
        assertThat(method.invoke(service, "my`procedure")).isEqualTo("`my``procedure`");
        assertThat(method.invoke(service, (String) null)).isEqualTo("``");
    }
}
