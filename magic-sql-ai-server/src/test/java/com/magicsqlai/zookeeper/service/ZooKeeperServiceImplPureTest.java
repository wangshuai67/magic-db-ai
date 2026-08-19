package com.magicsqlai.zookeeper.service;

import com.magicsqlai.common.BusinessException;
import org.junit.jupiter.api.Test;

import java.nio.charset.StandardCharsets;
import java.util.Base64;

import static org.junit.jupiter.api.Assertions.*;

class ZooKeeperServiceImplPureTest {

    @Test
    void strictUtf8IsPreservedWithoutBase64() {
        byte[] bytes = "配置-✓".getBytes(StandardCharsets.UTF_8);

        ZooKeeperServiceImpl.EncodedPayload result = ZooKeeperServiceImpl.encodeForRead(bytes);

        assertEquals("UTF8", result.encoding());
        assertEquals("配置-✓", result.payload());
    }

    @Test
    void malformedUtf8FallsBackToLosslessBase64() {
        byte[] bytes = {(byte) 0xc3, (byte) 0x28, 0, (byte) 0xff};

        ZooKeeperServiceImpl.EncodedPayload result = ZooKeeperServiceImpl.encodeForRead(bytes);

        assertEquals("BASE64", result.encoding());
        assertArrayEquals(bytes, Base64.getDecoder().decode(result.payload()));
        assertFalse(result.payload().contains("�"));
    }

    @Test
    void emptyNodeDataRemainsUtf8EmptyString() {
        ZooKeeperServiceImpl.EncodedPayload result = ZooKeeperServiceImpl.encodeForRead(null);

        assertEquals("UTF8", result.encoding());
        assertEquals("", result.payload());
    }

    @Test
    void payloadDecoderSupportsUtf8AndBase64Aliases() {
        assertArrayEquals("你好".getBytes(StandardCharsets.UTF_8),
                ZooKeeperServiceImpl.decodePayload("你好", "utf-8"));
        assertArrayEquals(new byte[]{0, 1, (byte) 0xff},
                ZooKeeperServiceImpl.decodePayload("AAH/", "base64"));
    }

    @Test
    void payloadDecoderRejectsUnsupportedOrMalformedEncoding() {
        BusinessException unsupported = assertThrows(BusinessException.class,
                () -> ZooKeeperServiceImpl.decodePayload("x", "hex"));
        assertTrue(unsupported.getMessage().contains("UTF8 or BASE64"));

        BusinessException malformed = assertThrows(BusinessException.class,
                () -> ZooKeeperServiceImpl.decodePayload("not base64!", "BASE64"));
        assertTrue(malformed.getMessage().contains("invalid"));
    }

    @Test
    void pathValidationAcceptsCanonicalAbsolutePaths() {
        assertEquals("/", ZooKeeperServiceImpl.normalizePath(" / "));
        assertEquals("/services/api", ZooKeeperServiceImpl.normalizePath(" /services/api "));
    }

    @Test
    void pathValidationRejectsRelativeTraversalAndTrailingSlash() {
        assertThrows(BusinessException.class, () -> ZooKeeperServiceImpl.normalizePath("services"));
        assertThrows(BusinessException.class, () -> ZooKeeperServiceImpl.normalizePath("/services/"));
        assertThrows(BusinessException.class, () -> ZooKeeperServiceImpl.normalizePath("/a//b"));
        assertThrows(BusinessException.class, () -> ZooKeeperServiceImpl.normalizePath("/a/../b"));
        assertThrows(BusinessException.class, () -> ZooKeeperServiceImpl.normalizePath("/a/./b"));
    }

    @Test
    void limitDefaultsAndEnforcesBounds() {
        assertEquals(200, ZooKeeperServiceImpl.normalizeLimit(null));
        assertEquals(1, ZooKeeperServiceImpl.normalizeLimit(1));
        assertEquals(1000, ZooKeeperServiceImpl.normalizeLimit(1000));
        assertThrows(BusinessException.class, () -> ZooKeeperServiceImpl.normalizeLimit(0));
        assertThrows(BusinessException.class, () -> ZooKeeperServiceImpl.normalizeLimit(1001));
    }
}
