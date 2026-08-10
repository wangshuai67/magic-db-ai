package com.magicsqlai.common;

import org.junit.jupiter.api.Test;

import static org.junit.jupiter.api.Assertions.*;

class ResultTest {

    @Test
    void successNoData() {
        Result<Void> r = Result.success();
        assertEquals(200, r.getCode());
        assertEquals("success", r.getMessage());
        assertNull(r.getData());
        assertTrue(r.isSuccess());
    }

    @Test
    void successWithData() {
        Result<String> r = Result.success("hello");
        assertEquals(200, r.getCode());
        assertEquals("hello", r.getData());
        assertTrue(r.isSuccess());
    }

    @Test
    void errorDefaultCode() {
        Result<Void> r = Result.error("something went wrong");
        assertEquals(500, r.getCode());
        assertEquals("something went wrong", r.getMessage());
        assertNull(r.getData());
        assertFalse(r.isSuccess());
    }

    @Test
    void errorCustomCode() {
        Result<Void> r = Result.error(404, "not found");
        assertEquals(404, r.getCode());
        assertEquals("not found", r.getMessage());
        assertFalse(r.isSuccess());
    }

    @Test
    void isSuccessReturnsFalseForNullCode() {
        Result<Void> r = new Result<>();
        assertFalse(r.isSuccess());
    }

    @Test
    void timestampIsSet() {
        long before = System.currentTimeMillis();
        Result<Void> r = Result.success();
        assertNotNull(r.getTimestamp());
        assertTrue(r.getTimestamp() >= before);
    }
}
