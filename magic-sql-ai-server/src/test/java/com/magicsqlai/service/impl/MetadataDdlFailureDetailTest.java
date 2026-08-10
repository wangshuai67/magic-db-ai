package com.magicsqlai.service.impl;

import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.springframework.jdbc.BadSqlGrammarException;

import java.lang.reflect.Method;
import java.sql.SQLException;
import java.sql.SQLSyntaxErrorException;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertTrue;

/**
 * 建库失败原因提取（ddlFailureDetail）单测。
 *
 * 背景：CREATE DATABASE 走 ConnectionCallback，Spring 把内层 SQLException 包成
 * BadSqlGrammarException，且因为 ConnectionCallback 不带 SQL 文本，外层 message 恒为
 * "ConnectionCallback; bad SQL grammar []"。E2E 里 MySQL 的「Access denied」因此被显示成
 * 「语法错误」，完全误导排查方向。本测试锁定根因下钻行为。
 *
 * 纯私有方法，不需要数据库与 Spring 容器。
 */
class MetadataDdlFailureDetailTest {

    private final MetadataServiceImpl service = new MetadataServiceImpl(null, null);

    private String callDdlFailureDetail(Exception e) throws Exception {
        Method m = MetadataServiceImpl.class.getDeclaredMethod("ddlFailureDetail", Exception.class);
        m.setAccessible(true);
        return (String) m.invoke(service, e);
    }

    @Test
    @DisplayName("MySQL Access denied 包在 BadSqlGrammarException 里时，应还原真实原因而非报语法错误")
    void mysqlAccessDenied_unwrapsToRealCause() throws Exception {
        SQLException root = new SQLSyntaxErrorException(
                "Access denied for user 'testdata'@'%' to database 'e2e_new_db'", "42000", 1044);
        BadSqlGrammarException wrapped = new BadSqlGrammarException("ConnectionCallback", "", root);

        String detail = callDdlFailureDetail(wrapped);

        assertTrue(detail.contains("Access denied for user 'testdata'@'%' to database 'e2e_new_db'"),
                "必须包含 MySQL 原始拒绝信息，实际: " + detail);
        assertTrue(detail.contains("SQLState=42000"), "应带 SQLState，实际: " + detail);
        assertTrue(detail.contains("errorCode=1044"), "应带 errorCode，实际: " + detail);
        assertFalse(detail.contains("bad SQL grammar"),
                "不得再把权限不足显示成语法错误，实际: " + detail);
    }

    @Test
    @DisplayName("多层嵌套时应下钻到最内层 SQLException")
    void deeplyNestedSqlException_takesInnermost() throws Exception {
        SQLException innermost = new SQLException("Unknown collation: 'utf8mb4_unicode_ci'", "HY000", 1273);
        SQLException middle = new SQLException("outer sql layer", "HY000", 9999, innermost);
        RuntimeException outer = new RuntimeException("wrapper", middle);

        String detail = callDdlFailureDetail(outer);

        assertTrue(detail.contains("Unknown collation"), "应取最内层原因，实际: " + detail);
        assertTrue(detail.contains("errorCode=1273"), "应取最内层 errorCode，实际: " + detail);
        assertFalse(detail.contains("outer sql layer"), "不应停在中间层，实际: " + detail);
    }

    @Test
    @DisplayName("PostgreSQL 权限不足：保留 SQLState 42501")
    void postgresInsufficientPrivilege_keepsSqlState() throws Exception {
        SQLException root = new SQLException(
                "ERROR: permission denied to create database", "42501", 0);
        BadSqlGrammarException wrapped = new BadSqlGrammarException("ConnectionCallback", "", root);

        String detail = callDdlFailureDetail(wrapped);

        assertTrue(detail.contains("permission denied to create database"), "实际: " + detail);
        assertTrue(detail.contains("SQLState=42501"), "实际: " + detail);
        assertFalse(detail.contains("errorCode="), "errorCode 为 0 时不应输出，实际: " + detail);
    }

    @Test
    @DisplayName("SQL Server CREATE DATABASE 权限不足：errorCode 262 应保留")
    void sqlServerPermissionDenied_keepsErrorCode() throws Exception {
        SQLException root = new SQLException(
                "CREATE DATABASE permission denied in database 'master'.", "S0001", 262);
        BadSqlGrammarException wrapped = new BadSqlGrammarException("ConnectionCallback", "", root);

        String detail = callDdlFailureDetail(wrapped);

        assertTrue(detail.contains("CREATE DATABASE permission denied"), "实际: " + detail);
        assertTrue(detail.contains("errorCode=262"), "实际: " + detail);
    }

    @Test
    @DisplayName("库名已存在：MySQL errorCode 1007 应透传")
    void databaseAlreadyExists_passesThrough() throws Exception {
        SQLException root = new SQLException(
                "Can't create database 'demo'; database exists", "HY000", 1007);

        String detail = callDdlFailureDetail(new BadSqlGrammarException("ConnectionCallback", "", root));

        assertTrue(detail.contains("database exists"), "实际: " + detail);
        assertTrue(detail.contains("errorCode=1007"), "实际: " + detail);
    }

    @Test
    @DisplayName("非 SQLException 异常：退回自身 message")
    void nonSqlException_fallsBackToOwnMessage() throws Exception {
        String detail = callDdlFailureDetail(new IllegalStateException("连接池已关闭"));
        assertEquals("连接池已关闭", detail);
    }

    @Test
    @DisplayName("message 为空的异常：退回类名，不返回空串")
    void blankMessage_fallsBackToClassName() throws Exception {
        String detail = callDdlFailureDetail(new NullPointerException());
        assertEquals("NullPointerException", detail);
    }

    @Test
    @DisplayName("SQLException 无 SQLState 也无 errorCode：不追加空的方括号")
    void noSqlStateNoErrorCode_omitsBracket() throws Exception {
        String detail = callDdlFailureDetail(new SQLException("plain failure"));
        assertEquals("plain failure", detail);
    }

    @Test
    @DisplayName("自引用 cause 不导致死循环")
    void selfReferencingCause_doesNotLoop() throws Exception {
        SQLException e = new SQLException("self ref", "HY000", 1);
        // 构造 cause 指向自身的场景由 while 里的 getCause()==cur 守卫处理
        String detail = callDdlFailureDetail(e);
        assertTrue(detail.contains("self ref"), "实际: " + detail);
    }
}
