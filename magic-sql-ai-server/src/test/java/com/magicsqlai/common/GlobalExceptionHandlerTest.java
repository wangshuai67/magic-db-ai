package com.magicsqlai.common;

import org.junit.jupiter.api.Test;
import org.springframework.http.ResponseEntity;
import com.magicsqlai.driver.registry.DriverRegistryChangedException;
import org.springframework.web.servlet.resource.NoResourceFoundException;

import java.sql.SQLException;
import java.sql.SQLTimeoutException;

import static org.junit.jupiter.api.Assertions.*;

/**
 * 后端异常回传契约回归测试。
 *
 * 本产品是本地桌面客户端（见 docs/产品形态与安全范围决策.md），使用者是持有该数据库权限的
 * 运维/开发本人。原先的 P0-05"脱敏"把 SQLException / Exception 的原始 message 一律替换成
 * "数据库操作失败，请检查连接或稍后重试。" / "系统暂时无法完成该操作，请稍后重试。"，
 * 结果是：真实可定位的错误（Unknown column、ORA-00942）被抹平，纯服务端 bug
 * （Null key for a Map not allowed in JSON）也被藏成一句无信息量的提示。
 *
 * 现行红线反过来：
 *  - SQLException 必须回传原始 message，并附 SQLState / errorCode。
 *  - 通用 Exception 必须回传异常类型 + 原始 message，并顺着 cause 链附上根因
 *    （Spring 会把驱动异常包成 BadSqlGrammarException，外层 message 无信息量）。
 *  - message 为空时仍要有非空兜底文案。
 *  - BusinessException 消息原样保留；Result 契约（code）不变。
 */
class GlobalExceptionHandlerTest {

    private final GlobalExceptionHandler handler = new GlobalExceptionHandler();

    @Test
    void sqlExceptionKeepsOriginalMessageAndSqlState() {
        SQLException e = new SQLException(
                "Communications link failure: jdbc:mysql://internal-host:3306/appdb", "08S01");
        Result<Void> r = handler.handleSQLException(e);

        assertEquals(400, r.getCode());
        String msg = r.getMessage();
        assertNotNull(msg);
        assertTrue(msg.contains("Communications link failure"), "应保留驱动原始错误");
        assertTrue(msg.contains("SQLState=08S01"), "应附带 SQLState 便于查驱动文档");
    }

    @Test
    void sqlExceptionKeepsVendorErrorCode() {
        // MySQL 1054 = Unknown column
        SQLException e = new SQLException("Unknown column 'no_such_col' in 'field list'", "42S22", 1054);
        Result<Void> r = handler.handleSQLException(e);

        assertEquals(400, r.getCode());
        assertTrue(r.getMessage().contains("Unknown column 'no_such_col'"));
        assertTrue(r.getMessage().contains("SQLState=42S22"));
        assertTrue(r.getMessage().contains("errorCode=1054"));
    }

    @Test
    void oracleObjectMissingErrorReachesUser() {
        SQLException e = new SQLException("ORA-00942: table or view does not exist", "42000", 942);
        Result<Void> r = handler.handleSQLException(e);

        assertTrue(r.getMessage().contains("ORA-00942"), "Oracle 错误码是排障主要线索，必须回传");
    }

    @Test
    void sqlTimeoutKeepsOriginalMessage() {
        Result<Void> r = handler.handleSQLException(new SQLTimeoutException("statement timed out after 30s"));

        assertEquals(400, r.getCode());
        assertTrue(r.getMessage().contains("statement timed out after 30s"));
    }

    @Test
    void sqlExceptionWithoutMessageStillReturnsNonBlankText() {
        Result<Void> r = handler.handleSQLException(new SQLException((String) null));

        assertEquals(400, r.getCode());
        assertNotNull(r.getMessage());
        assertFalse(r.getMessage().isBlank());
    }

    @Test
    void sqlExceptionWithoutStateOrCodeOmitsBracket() {
        Result<Void> r = handler.handleSQLException(new SQLException("plain driver failure"));

        assertEquals("plain driver failure", r.getMessage());
    }

    @Test
    void genericExceptionKeepsTypeAndMessage() {
        Exception e = new RuntimeException("Null key for a Map not allowed in JSON");
        Result<Void> r = handler.handleException(e);

        assertEquals(500, r.getCode());
        String msg = r.getMessage();
        assertTrue(msg.contains("RuntimeException"), "应回传异常类型");
        assertTrue(msg.contains("Null key for a Map not allowed in JSON"), "应回传原始 message");
    }

    @Test
    void wrappedExceptionExposesRootCause() {
        // Spring 把驱动异常包成 BadSqlGrammarException，外层只有 "bad SQL grammar [...]"，
        // 真正有用的 "Table 'x' doesn't exist" 在 cause 里
        SQLException driver = new SQLException("Table 'test_db.zzz' doesn't exist", "42S02", 1146);
        Exception wrapped = new RuntimeException("bad SQL grammar [SELECT * FROM zzz]", driver);

        Result<Void> r = handler.handleException(wrapped);

        assertEquals(500, r.getCode());
        assertTrue(r.getMessage().contains("bad SQL grammar"), "应保留外层上下文");
        assertTrue(r.getMessage().contains("Table 'test_db.zzz' doesn't exist"), "应追加根因");
    }

    @Test
    void doesNotDuplicateRootCauseAlreadyInOuterMessage() {
        Exception root = new IllegalStateException("boom");
        Exception wrapped = new RuntimeException("wrapper failed: boom", root);

        String msg = handler.handleException(wrapped).getMessage();

        assertEquals(1, countOccurrences(msg, "boom"), "根因文本已在外层时不应重复拼接: " + msg);
    }

    @Test
    void survivesCyclicCauseChain() {
        // cause 成环时不能死循环
        CyclicException a = new CyclicException("first");
        CyclicException b = new CyclicException("second");
        a.setCyclicCause(b);
        b.setCyclicCause(a);

        Result<Void> r = handler.handleException(a);

        assertEquals(500, r.getCode());
        assertNotNull(r.getMessage());
        assertFalse(r.getMessage().isBlank());
    }

    @Test
    void selfReferencingCauseDoesNotHang() {
        SelfCause e = new SelfCause("self");

        Result<Void> r = handler.handleException(e);

        assertEquals(500, r.getCode());
        assertTrue(r.getMessage().contains("self"));
    }

    private static int countOccurrences(String haystack, String needle) {
        int count = 0;
        int idx = haystack.indexOf(needle);
        while (idx >= 0) {
            count++;
            idx = haystack.indexOf(needle, idx + needle.length());
        }
        return count;
    }

    /** cause 可被改成任意对象（含成环），用于验证根因遍历的环检测 */
    private static class CyclicException extends RuntimeException {
        private Throwable cyclicCause;

        CyclicException(String message) {
            super(message);
        }

        void setCyclicCause(Throwable cause) {
            this.cyclicCause = cause;
        }

        @Override
        public synchronized Throwable getCause() {
            return cyclicCause;
        }
    }

    /** getCause 返回自身 */
    private static class SelfCause extends RuntimeException {
        SelfCause(String message) {
            super(message);
        }

        @Override
        public synchronized Throwable getCause() {
            return this;
        }
    }

    @Test
    void nullMessageExceptionFallsBackToClassName() {
        Result<Void> r = handler.handleException(new RuntimeException((String) null));

        assertEquals(500, r.getCode());
        assertNotNull(r.getMessage());
        assertFalse(r.getMessage().isBlank());
        assertTrue(r.getMessage().contains("RuntimeException"));
    }

    @Test
    void registryChangedUsesHttp409AndStableCode() {
        ResponseEntity<Result<Void>> response = handler
                .handleDriverRegistryChanged(new DriverRegistryChangedException());

        assertEquals(409, response.getStatusCode().value());
        assertNotNull(response.getBody());
        assertEquals(409, response.getBody().getCode());
        assertEquals("REGISTRY_CHANGED", response.getBody().getMessage());
    }

    @Test
    void businessExceptionMessagePreserved() {
        BusinessException e = new BusinessException(404, "表不存在，请检查表名");
        Result<Void> r = handler.handleBusinessException(e);

        assertEquals(404, r.getCode());
        assertEquals("表不存在，请检查表名", r.getMessage());
    }

    @Test
    void unmatchedPathReturns404Not500() {
        // Spring 6.1+ 未匹配路径抛 NoResourceFoundException，应返回 404 而非落入通用 500 兜底
        NoResourceFoundException e = new NoResourceFoundException(
                org.springframework.http.HttpMethod.POST, "/api/ai/inline-completion");
        ResponseEntity<Result<Void>> response = handler.handleNoResourceFound(e);
        Result<Void> r = response.getBody();

        assertEquals(404, response.getStatusCode().value());
        assertNotNull(r);
        assertEquals(404, r.getCode());
        assertNotNull(r.getMessage());
        assertTrue(r.getMessage().contains("接口不存在"));
        assertTrue(r.getMessage().contains("/api/ai/inline-completion"));
    }
}
