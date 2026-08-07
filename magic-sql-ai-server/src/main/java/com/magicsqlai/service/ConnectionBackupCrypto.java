package com.magicsqlai.service;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.node.ObjectNode;
import com.magicsqlai.common.BusinessException;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.stereotype.Service;

import javax.crypto.Cipher;
import javax.crypto.SecretKeyFactory;
import javax.crypto.spec.GCMParameterSpec;
import javax.crypto.spec.PBEKeySpec;
import javax.crypto.spec.SecretKeySpec;
import java.io.ByteArrayInputStream;
import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.security.GeneralSecurityException;
import java.security.SecureRandom;
import java.time.Instant;
import java.time.temporal.ChronoUnit;
import java.util.Base64;
import java.util.zip.GZIPInputStream;
import java.util.zip.GZIPOutputStream;

/**
 * 连接备份加密内核。
 *
 * 信封（envelope）为明文 JSON：
 * {format,version,appVersion,createdAt,kdf:{algorithm,iterations,salt},cipher:{algorithm,iv},payload}
 * payload = Base64(AES-256-GCM(gzip(内层 JSON)))，GCM tag 128-bit 随密文尾部。
 * AAD 绑定 format/version/appVersion/createdAt，改动信封中任一字段即解密失败。
 *
 * 口令错误或文件被篡改统一抛出不含细节的 {@link BusinessException}，不区分失败原因。
 */
@Service
public class ConnectionBackupCrypto {

    public static final String FORMAT = "magicdb-backup";
    public static final int VERSION = 1;
    public static final String PAYLOAD_FORMAT = "magicdb-backup-payload";

    static final String KDF_ALGORITHM = "PBKDF2WithHmacSHA256";
    static final int KDF_ITERATIONS = 200_000;
    static final int KEY_LENGTH_BITS = 256;
    static final String CIPHER_ALGORITHM = "AES/GCM/NoPadding";
    static final int SALT_LENGTH = 16;
    static final int IV_LENGTH = 12;
    static final int TAG_LENGTH_BITS = 128;

    static final long DEFAULT_MAX_ENVELOPE_BYTES = 50L * 1024 * 1024;
    static final long DEFAULT_MAX_DECOMPRESSED_BYTES = 100L * 1024 * 1024;
    static final int DEFAULT_MAX_RECORDS = 10_000;

    static final String MSG_DECRYPT_FAILED = "备份口令错误或备份文件已损坏";
    static final String MSG_NOT_BACKUP = "不是有效的 MagicDB 备份文件";

    private static final ObjectMapper MAPPER = new ObjectMapper();

    private final SecureRandom secureRandom = new SecureRandom();
    private final long maxEnvelopeBytes;
    private final long maxDecompressedBytes;
    private final int maxRecords;

    @Autowired
    public ConnectionBackupCrypto() {
        this(DEFAULT_MAX_ENVELOPE_BYTES, DEFAULT_MAX_DECOMPRESSED_BYTES, DEFAULT_MAX_RECORDS);
    }

    /** 测试用：以较小资源上限构造，验证超限拒绝路径。 */
    ConnectionBackupCrypto(long maxEnvelopeBytes, long maxDecompressedBytes, int maxRecords) {
        this.maxEnvelopeBytes = maxEnvelopeBytes;
        this.maxDecompressedBytes = maxDecompressedBytes;
        this.maxRecords = maxRecords;
    }

    /**
     * 加密内层 payload JSON，返回信封 JSON 字节。
     */
    public byte[] encryptBackup(String innerJson, char[] passphrase, String appVersion) {
        requirePassphrase(passphrase);
        if (innerJson == null) {
            throw new BusinessException("备份内容不能为空");
        }
        String effectiveAppVersion = (appVersion == null || appVersion.isBlank()) ? "unknown" : appVersion;
        String createdAt = Instant.now().truncatedTo(ChronoUnit.SECONDS).toString();
        try {
            byte[] compressed = gzip(innerJson.getBytes(StandardCharsets.UTF_8));

            byte[] salt = new byte[SALT_LENGTH];
            byte[] iv = new byte[IV_LENGTH];
            secureRandom.nextBytes(salt);
            secureRandom.nextBytes(iv);

            Cipher cipher = Cipher.getInstance(CIPHER_ALGORITHM);
            cipher.init(Cipher.ENCRYPT_MODE, deriveKey(passphrase, salt, KDF_ITERATIONS),
                    new GCMParameterSpec(TAG_LENGTH_BITS, iv));
            cipher.updateAAD(aad(effectiveAppVersion, createdAt));
            byte[] encrypted = cipher.doFinal(compressed);

            ObjectNode root = MAPPER.createObjectNode();
            root.put("format", FORMAT);
            root.put("version", VERSION);
            root.put("appVersion", effectiveAppVersion);
            root.put("createdAt", createdAt);
            ObjectNode kdf = root.putObject("kdf");
            kdf.put("algorithm", KDF_ALGORITHM);
            kdf.put("iterations", KDF_ITERATIONS);
            kdf.put("salt", Base64.getEncoder().encodeToString(salt));
            ObjectNode cipherNode = root.putObject("cipher");
            cipherNode.put("algorithm", CIPHER_ALGORITHM);
            cipherNode.put("iv", Base64.getEncoder().encodeToString(iv));
            root.put("payload", Base64.getEncoder().encodeToString(encrypted));

            byte[] envelope = MAPPER.writeValueAsBytes(root);
            if (envelope.length > maxEnvelopeBytes) {
                throw new BusinessException("备份文件超过大小限制（" + maxEnvelopeBytes / 1024 / 1024 + "MiB）");
            }
            return envelope;
        } catch (BusinessException e) {
            throw e;
        } catch (GeneralSecurityException | IOException e) {
            throw new BusinessException("备份加密失败", e);
        }
    }

    /**
     * 解密信封，返回内层 payload JSON。口令错误、篡改、格式非法均抛出不含细节的 BusinessException。
     */
    public String decryptBackup(byte[] envelope, char[] passphrase) {
        requirePassphrase(passphrase);
        if (envelope == null || envelope.length == 0) {
            throw new BusinessException(MSG_NOT_BACKUP);
        }
        if (envelope.length > maxEnvelopeBytes) {
            throw new BusinessException("备份文件超过大小限制（" + maxEnvelopeBytes / 1024 / 1024 + "MiB）");
        }

        JsonNode root;
        try {
            root = MAPPER.readTree(envelope);
        } catch (Exception e) {
            throw new BusinessException(MSG_NOT_BACKUP);
        }
        if (root == null || !root.isObject()
                || !FORMAT.equals(root.path("format").asText(null))
                || root.path("version").asInt(-1) != VERSION) {
            throw new BusinessException(MSG_NOT_BACKUP);
        }
        String appVersion = root.path("appVersion").asText(null);
        String createdAt = root.path("createdAt").asText(null);
        JsonNode kdf = root.path("kdf");
        JsonNode cipherNode = root.path("cipher");
        if (appVersion == null || createdAt == null || !kdf.isObject() || !cipherNode.isObject()) {
            throw new BusinessException(MSG_NOT_BACKUP);
        }
        if (!KDF_ALGORITHM.equals(kdf.path("algorithm").asText(null))
                || !CIPHER_ALGORITHM.equals(cipherNode.path("algorithm").asText(null))) {
            throw new BusinessException(MSG_NOT_BACKUP);
        }
        int iterations = kdf.path("iterations").asInt(-1);
        if (iterations < 10_000 || iterations > 10_000_000) {
            throw new BusinessException(MSG_NOT_BACKUP);
        }

        byte[] salt = decodeBase64(kdf.path("salt").asText(null));
        byte[] iv = decodeBase64(cipherNode.path("iv").asText(null));
        byte[] payload = decodeBase64(root.path("payload").asText(null));
        if (salt == null || salt.length < 8 || salt.length > 64
                || iv == null || iv.length != IV_LENGTH
                || payload == null || payload.length == 0) {
            throw new BusinessException(MSG_NOT_BACKUP);
        }

        byte[] compressed;
        try {
            Cipher cipher = Cipher.getInstance(CIPHER_ALGORITHM);
            cipher.init(Cipher.DECRYPT_MODE, deriveKey(passphrase, salt, iterations),
                    new GCMParameterSpec(TAG_LENGTH_BITS, iv));
            cipher.updateAAD(aad(appVersion, createdAt));
            compressed = cipher.doFinal(payload);
        } catch (GeneralSecurityException e) {
            // 口令错误与篡改在 GCM 下都表现为 tag 校验失败，对外统一口径。
            throw new BusinessException(MSG_DECRYPT_FAILED);
        }

        byte[] innerBytes;
        try {
            innerBytes = gunzipLimited(compressed, maxDecompressedBytes);
        } catch (LimitExceededException e) {
            throw new BusinessException("备份内容超过解压大小限制（" + maxDecompressedBytes / 1024 / 1024 + "MiB）");
        } catch (IOException e) {
            throw new BusinessException(MSG_DECRYPT_FAILED);
        }

        String innerJson = new String(innerBytes, StandardCharsets.UTF_8);
        validatePayload(innerJson);
        return innerJson;
    }

    private void validatePayload(String innerJson) {
        JsonNode payload;
        try {
            payload = MAPPER.readTree(innerJson);
        } catch (Exception e) {
            throw new BusinessException(MSG_DECRYPT_FAILED);
        }
        if (payload == null || !payload.isObject()
                || !PAYLOAD_FORMAT.equals(payload.path("format").asText(null))) {
            throw new BusinessException(MSG_DECRYPT_FAILED);
        }
        int records = (payload.path("dataSources").isArray() ? payload.path("dataSources").size() : 0)
                + (payload.path("sshProfiles").isArray() ? payload.path("sshProfiles").size() : 0);
        if (records > maxRecords) {
            throw new BusinessException("备份记录数量超过上限（" + maxRecords + "）");
        }
    }

    private byte[] aad(String appVersion, String createdAt) {
        return (FORMAT + "\n" + VERSION + "\n" + appVersion + "\n" + createdAt)
                .getBytes(StandardCharsets.UTF_8);
    }

    private SecretKeySpec deriveKey(char[] passphrase, byte[] salt, int iterations)
            throws GeneralSecurityException {
        PBEKeySpec spec = new PBEKeySpec(passphrase, salt, iterations, KEY_LENGTH_BITS);
        try {
            byte[] key = SecretKeyFactory.getInstance(KDF_ALGORITHM).generateSecret(spec).getEncoded();
            return new SecretKeySpec(key, "AES");
        } finally {
            spec.clearPassword();
        }
    }

    private static void requirePassphrase(char[] passphrase) {
        if (passphrase == null || passphrase.length == 0) {
            throw new BusinessException("备份口令不能为空");
        }
    }

    private static byte[] decodeBase64(String value) {
        if (value == null) {
            return null;
        }
        try {
            return Base64.getDecoder().decode(value);
        } catch (IllegalArgumentException e) {
            return null;
        }
    }

    private static byte[] gzip(byte[] raw) throws IOException {
        ByteArrayOutputStream out = new ByteArrayOutputStream();
        try (GZIPOutputStream gzip = new GZIPOutputStream(out)) {
            gzip.write(raw);
        }
        return out.toByteArray();
    }

    private static byte[] gunzipLimited(byte[] compressed, long maxBytes) throws IOException {
        try (GZIPInputStream in = new GZIPInputStream(new ByteArrayInputStream(compressed));
             ByteArrayOutputStream out = new ByteArrayOutputStream()) {
            byte[] buffer = new byte[8192];
            long total = 0;
            int n;
            while ((n = in.read(buffer)) >= 0) {
                total += n;
                if (total > maxBytes) {
                    throw new LimitExceededException();
                }
                out.write(buffer, 0, n);
            }
            return out.toByteArray();
        }
    }

    private static final class LimitExceededException extends IOException {
    }
}
