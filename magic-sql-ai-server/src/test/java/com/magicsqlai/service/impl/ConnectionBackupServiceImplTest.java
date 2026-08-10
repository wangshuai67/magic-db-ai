package com.magicsqlai.service.impl;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.magicsqlai.common.BusinessException;
import com.magicsqlai.dto.backup.BackupClientMetadata;
import com.magicsqlai.dto.backup.ConnectionBackupExportRequest;
import com.magicsqlai.dto.backup.ConnectionBackupInspectResponse;
import com.magicsqlai.entity.DataSource;
import com.magicsqlai.entity.SshProfile;
import com.magicsqlai.service.ConnectionBackupCrypto;
import com.magicsqlai.service.DataSourcePasswordCrypto;
import com.magicsqlai.service.DataSourceService;
import com.magicsqlai.service.SshProfileService;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;

import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.util.HexFormat;
import java.util.List;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

class ConnectionBackupServiceImplTest {

    private static final char[] PASSPHRASE = "backup-passphrase".toCharArray();

    private final ObjectMapper objectMapper = new ObjectMapper();
    private final ConnectionBackupCrypto backupCrypto = new ConnectionBackupCrypto();

    private DataSourceService dataSourceService;
    private SshProfileService sshProfileService;
    private DataSourcePasswordCrypto passwordCrypto;
    private ConnectionBackupServiceImpl service;

    @BeforeEach
    void setUp() {
        dataSourceService = mock(DataSourceService.class);
        sshProfileService = mock(SshProfileService.class);
        passwordCrypto = mock(DataSourcePasswordCrypto.class);
        service = new ConnectionBackupServiceImpl(dataSourceService, sshProfileService,
                passwordCrypto, backupCrypto, objectMapper, "2026.8.301");

        DataSource dataSource = new DataSource();
        dataSource.setId(1L);
        dataSource.setName("orders");
        dataSource.setDbType("MYSQL");
        dataSource.setHost("192.0.2.8");
        dataSource.setPort(3306);
        dataSource.setDatabaseName("orders");
        dataSource.setEnvironment("PROD");
        dataSource.setUsername("root");
        dataSource.setPassword("enc:db-password");
        dataSource.setSshEnabled(1);
        dataSource.setSshHost("bastion");
        dataSource.setSshPort(22);
        dataSource.setSshUsername("ops");
        dataSource.setSshPassword("enc:ssh-password");
        dataSource.setSshPrivateKey("enc:ssh-key");
        dataSource.setSshPassphrase("enc:ssh-passphrase");
        dataSource.setSshProfileId(5L);
        dataSource.setFolderPath("生产/MySQL");
        when(dataSourceService.list()).thenReturn(List.of(dataSource));

        SshProfile profile = new SshProfile();
        profile.setId(5L);
        profile.setName("bastion");
        profile.setHost("192.0.2.1");
        profile.setPort(22);
        profile.setUsername("ops");
        profile.setAuthType("PRIVATE_KEY");
        profile.setPassword("enc:profile-password");
        profile.setPrivateKey("enc:profile-key");
        profile.setPassphrase("enc:profile-passphrase");
        profile.setTimeout(30);
        when(sshProfileService.list()).thenReturn(List.of(profile));

        when(passwordCrypto.decryptIfPresent(any())).thenAnswer(invocation -> {
            String stored = invocation.getArgument(0);
            return stored != null && stored.startsWith("enc:") ? "plain-" + stored.substring(4) : stored;
        });
    }

    private ConnectionBackupExportRequest exportRequest() {
        ConnectionBackupExportRequest request = new ConnectionBackupExportRequest();
        request.setPassphrase(new String(PASSPHRASE));
        BackupClientMetadata metadata = new BackupClientMetadata();
        metadata.setTags(objectMapper.createObjectNode().put("prod", "1,2"));
        metadata.setFavorites(objectMapper.createArrayNode().add(1).add(2).add(3));
        metadata.setGroups(objectMapper.createObjectNode().put("g1", "desc"));
        request.setClientMetadata(metadata);
        return request;
    }

    @Test
    void exportDecryptsAllCredentialsIntoEncryptedEnvelope() {
        byte[] envelope = service.exportBackup(exportRequest());

        // 信封内不得出现任何明文凭据
        String envelopeText = new String(envelope, StandardCharsets.UTF_8);
        assertFalse(envelopeText.contains("plain-db-password"));
        assertFalse(envelopeText.contains("plain-ssh-key"));

        // 解密回内层 payload：凭据已解密、字段完整、clientMetadata 透传
        String innerJson;
        try {
            innerJson = backupCrypto.decryptBackup(envelope, PASSPHRASE);
        } catch (Exception e) {
            throw new IllegalStateException(e);
        }
        assertTrue(innerJson.contains("\"password\":\"plain-db-password\""));
        assertTrue(innerJson.contains("\"sshPassword\":\"plain-ssh-password\""));
        assertTrue(innerJson.contains("\"sshPrivateKey\":\"plain-ssh-key\""));
        assertTrue(innerJson.contains("\"sshPassphrase\":\"plain-ssh-passphrase\""));
        assertTrue(innerJson.contains("\"folderPath\":\"生产/MySQL\""));
        assertTrue(innerJson.contains("\"environment\":\"PROD\""));
        assertTrue(innerJson.contains("\"sshProfileId\":5"));
        assertTrue(innerJson.contains("\"privateKey\":\"plain-profile-key\""));
        assertTrue(innerJson.contains("\"format\":\"magicdb-backup-payload\""));
        assertFalse(innerJson.contains("enc:"));

        // 数据源 4 个密文字段 + SSH profile 3 个密文字段均经过解密
        verify(passwordCrypto).decryptIfPresent("enc:db-password");
        verify(passwordCrypto).decryptIfPresent("enc:ssh-password");
        verify(passwordCrypto).decryptIfPresent("enc:ssh-key");
        verify(passwordCrypto).decryptIfPresent("enc:ssh-passphrase");
        verify(passwordCrypto).decryptIfPresent("enc:profile-password");
        verify(passwordCrypto).decryptIfPresent("enc:profile-key");
        verify(passwordCrypto).decryptIfPresent("enc:profile-passphrase");
    }

    @Test
    void inspectReturnsSectionCountsConflictsAndFingerprintWithoutWrites() throws Exception {
        byte[] envelope = service.exportBackup(exportRequest());
        String innerJson = backupCrypto.decryptBackup(envelope, PASSPHRASE);
        String expectedFingerprint = HexFormat.of().formatHex(
                MessageDigest.getInstance("SHA-256").digest(innerJson.getBytes(StandardCharsets.UTF_8)));

        ConnectionBackupInspectResponse response = service.inspectBackup(envelope, PASSPHRASE);

        assertEquals(1, response.getDataSourceCount());
        assertEquals(1, response.getSshProfileCount());
        assertEquals(1, response.getTagCount());
        assertEquals(3, response.getFavoriteCount());
        assertEquals(1, response.getGroupCount());
        assertEquals(expectedFingerprint, response.getFingerprint());
        assertEquals("2026.8.301", response.getAppVersion());

        // 名称与当前库冲突：orders / bastion 各一条
        assertEquals(2, response.getConflicts().size());
        ConnectionBackupInspectResponse.ConflictItem dsConflict = response.getConflicts().stream()
                .filter(c -> "DATASOURCE".equals(c.getType())).findFirst().orElseThrow();
        assertEquals("orders", dsConflict.getName());
        assertEquals(1L, dsConflict.getExistingId());
        assertEquals("NAME_EXISTS", dsConflict.getConflictType());
        ConnectionBackupInspectResponse.ConflictItem profileConflict = response.getConflicts().stream()
                .filter(c -> "SSH_PROFILE".equals(c.getType())).findFirst().orElseThrow();
        assertEquals("bastion", profileConflict.getName());
        assertEquals(5L, profileConflict.getExistingId());

        // inspect 只读：不允许任何写库调用
        verify(dataSourceService, never()).save(any(DataSource.class));
        verify(dataSourceService, never()).saveOrUpdate(any(DataSource.class));
        verify(sshProfileService, never()).save(any(SshProfile.class));
        verify(sshProfileService, never()).saveOrUpdate(any(SshProfile.class));
    }

    @Test
    void inspectReportsNoConflictsWhenNamesAreFree() {
        byte[] envelope = service.exportBackup(exportRequest());
        when(dataSourceService.list()).thenReturn(List.of());
        when(sshProfileService.list()).thenReturn(List.of());

        ConnectionBackupInspectResponse response = service.inspectBackup(envelope, PASSPHRASE);

        assertTrue(response.getConflicts().isEmpty());
        assertEquals(1, response.getDataSourceCount());
    }

    @Test
    void inspectRejectsWrongPassphrase() {
        byte[] envelope = service.exportBackup(exportRequest());

        assertThrows(BusinessException.class,
                () -> service.inspectBackup(envelope, "wrong".toCharArray()));
    }

    @Test
    void exportRejectsBlankPassphrase() {
        ConnectionBackupExportRequest request = exportRequest();
        request.setPassphrase("  ");

        assertThrows(BusinessException.class, () -> service.exportBackup(request));
    }

    @Test
    void payloadEnvelopeIsCompatibleWithCryptoContract() throws Exception {
        byte[] envelope = service.exportBackup(exportRequest());

        JsonNode root = objectMapper.readTree(envelope);
        assertEquals("magicdb-backup", root.path("format").asText());
        assertEquals(1, root.path("version").asInt());
        assertEquals("2026.8.301", root.path("appVersion").asText());
    }
}
