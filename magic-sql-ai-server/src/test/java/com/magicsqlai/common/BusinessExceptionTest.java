package com.magicsqlai.common;

import org.junit.jupiter.api.Test;

import static org.junit.jupiter.api.Assertions.*;

class BusinessExceptionTest {

    @Test
    void messageOnly_codeIs500() {
        BusinessException ex = new BusinessException("something failed");
        assertEquals(500, ex.getCode());
        assertEquals("something failed", ex.getMessage());
    }

    @Test
    void customCode_setsCode() {
        BusinessException ex = new BusinessException(404, "not found");
        assertEquals(404, ex.getCode());
        assertEquals("not found", ex.getMessage());
    }

    @Test
    void withCause_preservesCause() {
        RuntimeException cause = new RuntimeException("root cause");
        BusinessException ex = new BusinessException("wrapper", cause);
        assertEquals(500, ex.getCode());
        assertSame(cause, ex.getCause());
    }
}
