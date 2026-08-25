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
    void payloadDecoderRejectsEveryInvalidClientEncodingWithBadRequest() {
        assertBadRequest("UTF8 or BASE64",
                () -> ZooKeeperServiceImpl.decodePayload("x", "hex"));
        assertBadRequest("UTF8 or BASE64",
                () -> ZooKeeperServiceImpl.decodePayload("x", null));
        assertBadRequest("payload is required",
                () -> ZooKeeperServiceImpl.decodePayload(null, "UTF8"));
        assertBadRequest("BASE64 payload is invalid",
                () -> ZooKeeperServiceImpl.decodePayload("not base64!", "BASE64"));
        assertBadRequest("UTF8 payload is invalid",
                () -> ZooKeeperServiceImpl.decodePayload("\ud800", "UTF8"));
    }

    @Test
    void pathValidationAcceptsCanonicalAbsolutePathsWithoutRewritingNodeNames() {
        assertEquals("/", ZooKeeperServiceImpl.normalizePath("/"));
        assertEquals("/services/api", ZooKeeperServiceImpl.normalizePath("/services/api"));
        assertEquals("/ services ", ZooKeeperServiceImpl.normalizePath("/ services "));
    }

    @Test
    void pathValidationRejectsMalformedPathsAndIllegalControlCharactersWithBadRequest() {
        for (String invalid : new String[]{
                "", "services", " /services", "/services/", "/a//b", "/a/../b", "/a/./b",
                "/bad\u0000node", "/bad\u0001node", "/bad\u001fnode", "/bad\u007fnode", "/bad\u009fnode",
                "/bad\uf8ffnode", "/bad\ufff0node"
        }) {
            assertBadRequest("ZooKeeper path", () -> ZooKeeperServiceImpl.normalizePath(invalid));
        }
    }

    @Test
    void numericRequestValidationUsesBadRequestCode() {
        assertEquals(200, ZooKeeperServiceImpl.normalizeLimit(null));
        assertEquals(1, ZooKeeperServiceImpl.normalizeLimit(1));
        assertEquals(1000, ZooKeeperServiceImpl.normalizeLimit(1000));
        assertBadRequest("child limit", () -> ZooKeeperServiceImpl.normalizeLimit(0));
        assertBadRequest("child limit", () -> ZooKeeperServiceImpl.normalizeLimit(1001));
        assertEquals(0, ZooKeeperServiceImpl.normalizeExpectedVersion(0));
        assertBadRequest("expectedVersion", () -> ZooKeeperServiceImpl.normalizeExpectedVersion(null));
        assertBadRequest("expectedVersion", () -> ZooKeeperServiceImpl.normalizeExpectedVersion(-1));
    }

    @Test
    void recursiveDeleteRequestEstimateUsesUtf8PathBytesAndAcceptsExactLimits() {
        assertEquals(64L + "/配置".getBytes(StandardCharsets.UTF_8).length,
                ZooKeeperServiceImpl.estimateDeleteOperationBytes("/配置"));
        assertDoesNotThrow(() -> ZooKeeperServiceImpl.enforceRecursiveDeleteLimits(
                ZooKeeperServiceImpl.MAX_RECURSIVE_DELETE_NODES,
                ZooKeeperServiceImpl.MAX_RECURSIVE_DELETE_REQUEST_BYTES));
    }

    @Test
    void recursiveDeleteLimitViolationsReturnClearPayloadTooLargeErrors() {
        BusinessException nodes = assertThrows(BusinessException.class,
                () -> ZooKeeperServiceImpl.enforceRecursiveDeleteLimits(
                        ZooKeeperServiceImpl.MAX_RECURSIVE_DELETE_NODES + 1,
                        ZooKeeperServiceImpl.MAX_RECURSIVE_DELETE_REQUEST_BYTES));
        assertEquals(413, nodes.getCode());
        assertTrue(nodes.getMessage().contains("node limit"), nodes.getMessage());
        assertTrue(nodes.getMessage().contains("513 > 512"), nodes.getMessage());

        BusinessException bytes = assertThrows(BusinessException.class,
                () -> ZooKeeperServiceImpl.enforceRecursiveDeleteLimits(
                        ZooKeeperServiceImpl.MAX_RECURSIVE_DELETE_NODES,
                        ZooKeeperServiceImpl.MAX_RECURSIVE_DELETE_REQUEST_BYTES + 1));
        assertEquals(413, bytes.getCode());
        assertTrue(bytes.getMessage().contains("request limit"), bytes.getMessage());
        assertTrue(bytes.getMessage().contains("524289 bytes > 524288 bytes"), bytes.getMessage());
    }

    private void assertBadRequest(String messagePart, org.junit.jupiter.api.function.Executable executable) {
        BusinessException error = assertThrows(BusinessException.class, executable);
        assertEquals(400, error.getCode());
        assertTrue(error.getMessage().contains(messagePart), error.getMessage());
    }
}
