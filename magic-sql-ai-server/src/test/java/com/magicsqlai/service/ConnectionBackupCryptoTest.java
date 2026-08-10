package com.magicsqlai.service;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.magicsqlai.common.BusinessException;
import org.junit.jupiter.api.Test;

import java.nio.charset.StandardCharsets;
import java.util.Arrays;
import java.util.Base64;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertNotEquals;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;

class ConnectionBackupCryptoTest {

    private static final ObjectMapper MAPPER = new ObjectMapper();
    private static final char[] PASSPHRASE = "correct horse battery staple".toCharArray();

    private final ConnectionBackupCrypto crypto = new ConnectionBackupCrypto();

    private static String samplePayload() {
        return "{\"format\":\"magicdb-backup-payload\",\"version\":1,"
                + "\"exportedAt\":\"2026-08-03T12:00:00Z\",\"appVersion\":\"2026.8.301\","
                + "\"dataSources\":[{\"sourceId\":1,\"name\":\"orders\",\"password\":\"plain-secret\"}],"
                + "\"sshProfiles\":[{\"sourceId\":5,\"name\":\"bastion\",\"privateKey\":\"KEY\"}],"
                + "\"clientMetadata\":{\"tags\":{\"prod\":[1]},\"favorites\":[1],\"groups\":{\"g\":[]}}}";
    }

    @Test
    void roundTripRestoresInnerJsonVerbatim() {
        String innerJson = samplePayload();

        byte[] envelope = crypto.encryptBackup(innerJson, PASSPHRASE, "2026.8.301");
        String decrypted = crypto.decryptBackup(envelope, PASSPHRASE);

        assertEquals(innerJson, decrypted);
    }

    @Test
    void envelopeCarriesKdfAndCipherParametersButNoPlaintext() throws Exception {
        byte[] envelope = crypto.encryptBackup(samplePayload(), PASSPHRASE, "2026.8.301");

        JsonNode root = MAPPER.readTree(envelope);
        assertEquals("magicdb-backup", root.path("format").asText());
        assertEquals(1, root.path("version").asInt());
        assertEquals("2026.8.301", root.path("appVersion").asText());
        assertFalse(root.path("createdAt").asText().isBlank());
        assertEquals("PBKDF2WithHmacSHA256", root.path("kdf").path("algorithm").asText());
        assertEquals(200_000, root.path("kdf").path("iterations").asInt());
        assertEquals(16, Base64.getDecoder().decode(root.path("kdf").path("salt").asText()).length);
        assertEquals("AES/GCM/NoPadding", root.path("cipher").path("algorithm").asText());
        assertEquals(12, Base64.getDecoder().decode(root.path("cipher").path("iv").asText()).length);
        // 明文凭据不得以任何形式出现在信封里
        String envelopeText = new String(envelope, StandardCharsets.UTF_8);
        assertFalse(envelopeText.contains("plain-secret"));
        assertFalse(envelopeText.contains("orders"));
    }

    @Test
    void sameInputEncryptsToDifferentEnvelopeEachTime() throws Exception {
        byte[] first = crypto.encryptBackup(samplePayload(), PASSPHRASE, "2026.8.301");
        byte[] second = crypto.encryptBackup(samplePayload(), PASSPHRASE, "2026.8.301");

        JsonNode firstNode = MAPPER.readTree(first);
        JsonNode secondNode = MAPPER.readTree(second);
        assertNotEquals(firstNode.path("kdf").path("salt").asText(),
                secondNode.path("kdf").path("salt").asText());
        assertNotEquals(firstNode.path("cipher").path("iv").asText(),
                secondNode.path("cipher").path("iv").asText());
        assertNotEquals(firstNode.path("payload").asText(), secondNode.path("payload").asText());
    }

    @Test
    void wrongPassphraseFailsWithoutLeakingCryptoDetails() {
        byte[] envelope = crypto.encryptBackup(samplePayload(), PASSPHRASE, "2026.8.301");

        BusinessException error = assertThrows(BusinessException.class,
                () -> crypto.decryptBackup(envelope, "wrong-passphrase".toCharArray()));

        assertEquals(ConnectionBackupCrypto.MSG_DECRYPT_FAILED, error.getMessage());
        assertFalse(error.getMessage().toLowerCase().contains("gcm"));
        assertFalse(error.getMessage().toLowerCase().contains("tag"));
    }

    @Test
    void tamperedCiphertextFailsWithSameMessageAsWrongPassphrase() throws Exception {
        byte[] envelope = crypto.encryptBackup(samplePayload(), PASSPHRASE, "2026.8.301");

        JsonNode root = MAPPER.readTree(envelope);
        byte[] payload = Base64.getDecoder().decode(root.path("payload").asText());
        payload[payload.length - 1] ^= 0x01;
        String tampered = new String(envelope, StandardCharsets.UTF_8)
                .replace(root.path("payload").asText(), Base64.getEncoder().encodeToString(payload));

        BusinessException error = assertThrows(BusinessException.class,
                () -> crypto.decryptBackup(tampered.getBytes(StandardCharsets.UTF_8), PASSPHRASE));
        assertEquals(ConnectionBackupCrypto.MSG_DECRYPT_FAILED, error.getMessage());
    }

    @Test
    void tamperedAadFieldsBreakDecryption() {
        byte[] envelope = crypto.encryptBackup(samplePayload(), PASSPHRASE, "2026.8.301");
        String text = new String(envelope, StandardCharsets.UTF_8);

        String tamperedAppVersion = text.replace("\"appVersion\":\"2026.8.301\"", "\"appVersion\":\"9.9.9\"");
        BusinessException versionError = assertThrows(BusinessException.class,
                () -> crypto.decryptBackup(tamperedAppVersion.getBytes(StandardCharsets.UTF_8), PASSPHRASE));
        assertEquals(ConnectionBackupCrypto.MSG_DECRYPT_FAILED, versionError.getMessage());

        JsonNode root;
        try {
            root = MAPPER.readTree(envelope);
        } catch (Exception e) {
            throw new IllegalStateException(e);
        }
        String createdAt = root.path("createdAt").asText();
        String tamperedCreatedAt = text.replace("\"createdAt\":\"" + createdAt + "\"",
                "\"createdAt\":\"2000-01-01T00:00:00Z\"");
        BusinessException createdAtError = assertThrows(BusinessException.class,
                () -> crypto.decryptBackup(tamperedCreatedAt.getBytes(StandardCharsets.UTF_8), PASSPHRASE));
        assertEquals(ConnectionBackupCrypto.MSG_DECRYPT_FAILED, createdAtError.getMessage());
    }

    @Test
    void rejectsNonBackupContentAndMissingPassphrase() {
        assertThrows(BusinessException.class,
                () -> crypto.decryptBackup("{\"format\":\"other\"}".getBytes(StandardCharsets.UTF_8), PASSPHRASE));
        assertThrows(BusinessException.class,
                () -> crypto.decryptBackup("not-json".getBytes(StandardCharsets.UTF_8), PASSPHRASE));
        assertThrows(BusinessException.class, () -> crypto.decryptBackup(new byte[0], PASSPHRASE));
        assertThrows(BusinessException.class,
                () -> crypto.decryptBackup(crypto.encryptBackup(samplePayload(), PASSPHRASE, "v"), new char[0]));
        assertThrows(BusinessException.class,
                () -> crypto.encryptBackup(samplePayload(), null, "v"));
    }

    @Test
    void rejectsOversizedEnvelopeBeforeParsing() {
        ConnectionBackupCrypto smallLimit = new ConnectionBackupCrypto(128, 1024 * 1024, 10_000);
        byte[] oversized = new byte[129];
        Arrays.fill(oversized, (byte) '{');

        BusinessException error = assertThrows(BusinessException.class,
                () -> smallLimit.decryptBackup(oversized, PASSPHRASE));
        assertTrue(error.getMessage().contains("大小限制"));
    }

    @Test
    void rejectsDecompressedPayloadBeyondLimit() {
        ConnectionBackupCrypto tight = new ConnectionBackupCrypto(1024 * 1024, 64, 10_000);
        byte[] envelope = crypto.encryptBackup(samplePayload(), PASSPHRASE, "v");

        BusinessException error = assertThrows(BusinessException.class,
                () -> tight.decryptBackup(envelope, PASSPHRASE));
        assertTrue(error.getMessage().contains("解压大小限制"));
    }

    @Test
    void rejectsPayloadBeyondRecordLimit() {
        ConnectionBackupCrypto tight = new ConnectionBackupCrypto(1024 * 1024, 1024 * 1024, 1);
        byte[] envelope = crypto.encryptBackup(samplePayload(), PASSPHRASE, "v");

        BusinessException error = assertThrows(BusinessException.class,
                () -> tight.decryptBackup(envelope, PASSPHRASE));
        assertTrue(error.getMessage().contains("记录数量超过上限"));
    }

    @Test
    void rejectsTamperedKdfParameters() {
        byte[] envelope = crypto.encryptBackup(samplePayload(), PASSPHRASE, "v");
        String text = new String(envelope, StandardCharsets.UTF_8);
        String downgraded = text.replace("\"iterations\":200000", "\"iterations\":1");

        assertThrows(BusinessException.class,
                () -> crypto.decryptBackup(downgraded.getBytes(StandardCharsets.UTF_8), PASSPHRASE));
    }
}
