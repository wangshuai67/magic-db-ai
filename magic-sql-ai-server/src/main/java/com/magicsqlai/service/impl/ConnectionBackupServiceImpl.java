package com.magicsqlai.service.impl;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.magicsqlai.common.BusinessException;
import com.magicsqlai.dto.backup.BackupClientMetadata;
import com.magicsqlai.dto.backup.BackupDataSourceRecord;
import com.magicsqlai.dto.backup.BackupSshProfileRecord;
import com.magicsqlai.dto.backup.ConnectionBackupExportRequest;
import com.magicsqlai.dto.backup.ConnectionBackupInspectResponse;
import com.magicsqlai.dto.backup.ConnectionBackupPayload;
import com.magicsqlai.entity.DataSource;
import com.magicsqlai.entity.SshProfile;
import com.magicsqlai.service.ConnectionBackupCrypto;
import com.magicsqlai.service.ConnectionBackupService;
import com.magicsqlai.service.DataSourcePasswordCrypto;
import com.magicsqlai.service.DataSourceService;
import com.magicsqlai.service.SshProfileService;
import lombok.extern.slf4j.Slf4j;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Service;

import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.time.Instant;
import java.time.temporal.ChronoUnit;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Map;

/**
 * 连接备份导出/预览实现。
 */
@Slf4j
@Service
public class ConnectionBackupServiceImpl implements ConnectionBackupService {

    private final DataSourceService dataSourceService;
    private final SshProfileService sshProfileService;
    private final DataSourcePasswordCrypto passwordCrypto;
    private final ConnectionBackupCrypto backupCrypto;
    private final ObjectMapper objectMapper;
    private final String configuredAppVersion;

    public ConnectionBackupServiceImpl(DataSourceService dataSourceService,
                                       SshProfileService sshProfileService,
                                       DataSourcePasswordCrypto passwordCrypto,
                                       ConnectionBackupCrypto backupCrypto,
                                       ObjectMapper objectMapper,
                                       @Value("${app.version:unknown}") String configuredAppVersion) {
        this.dataSourceService = dataSourceService;
        this.sshProfileService = sshProfileService;
        this.passwordCrypto = passwordCrypto;
        this.backupCrypto = backupCrypto;
        this.objectMapper = objectMapper;
        this.configuredAppVersion = configuredAppVersion;
    }

    @Override
    public byte[] exportBackup(ConnectionBackupExportRequest request) {
        if (request == null || request.getPassphrase() == null || request.getPassphrase().isBlank()) {
            throw new BusinessException("备份口令不能为空");
        }
        String appVersion = (request.getAppVersion() != null && !request.getAppVersion().isBlank())
                ? request.getAppVersion() : configuredAppVersion;

        ConnectionBackupPayload payload = new ConnectionBackupPayload();
        payload.setExportedAt(Instant.now().truncatedTo(ChronoUnit.SECONDS).toString());
        payload.setAppVersion(appVersion);
        payload.setDataSources(buildDataSourceRecords());
        payload.setSshProfiles(buildSshProfileRecords());
        payload.setClientMetadata(request.getClientMetadata() != null
                ? request.getClientMetadata() : new BackupClientMetadata());

        try {
            String innerJson = objectMapper.writeValueAsString(payload);
            byte[] envelope = backupCrypto.encryptBackup(innerJson, request.getPassphrase().toCharArray(), appVersion);
            log.info("[datasource-backup] export dataSources={} sshProfiles={} envelopeBytes={}",
                    payload.getDataSources().size(), payload.getSshProfiles().size(), envelope.length);
            return envelope;
        } catch (BusinessException e) {
            throw e;
        } catch (Exception e) {
            throw new BusinessException("备份导出失败", e);
        }
    }

    @Override
    public ConnectionBackupInspectResponse inspectBackup(byte[] envelope, char[] passphrase) {
        String innerJson = backupCrypto.decryptBackup(envelope, passphrase);
        JsonNode payload = readPayload(innerJson);

        List<JsonNode> dataSources = arrayItems(payload.path("dataSources"));
        List<JsonNode> sshProfiles = arrayItems(payload.path("sshProfiles"));

        ConnectionBackupInspectResponse response = new ConnectionBackupInspectResponse();
        response.setAppVersion(payload.path("appVersion").asText(null));
        response.setExportedAt(payload.path("exportedAt").asText(null));
        response.setDataSourceCount(dataSources.size());
        response.setSshProfileCount(sshProfiles.size());
        response.setTagCount(objectKeyCount(payload.path("clientMetadata").path("tags")));
        response.setFavoriteCount(payload.path("clientMetadata").path("favorites").isArray()
                ? payload.path("clientMetadata").path("favorites").size() : 0);
        response.setGroupCount(objectKeyCount(payload.path("clientMetadata").path("groups")));
        response.setFingerprint(sha256Hex(innerJson.getBytes(StandardCharsets.UTF_8)));
        response.setConflicts(buildConflicts(dataSources, sshProfiles));
        log.info("[datasource-backup] inspect dataSources={} sshProfiles={} conflicts={}",
                dataSources.size(), sshProfiles.size(), response.getConflicts().size());
        return response;
    }

    private List<BackupDataSourceRecord> buildDataSourceRecords() {
        List<BackupDataSourceRecord> records = new ArrayList<>();
        for (DataSource entity : dataSourceService.list()) {
            BackupDataSourceRecord record = new BackupDataSourceRecord();
            record.setSourceId(entity.getId());
            record.setName(entity.getName());
            record.setDbType(entity.getDbType());
            record.setHost(entity.getHost());
            record.setPort(entity.getPort());
            record.setDatabaseName(entity.getDatabaseName());
            record.setEnvironment(entity.getEnvironment());
            record.setUsername(entity.getUsername());
            record.setPassword(passwordCrypto.decryptIfPresent(entity.getPassword()));
            record.setUrl(entity.getUrl());
            record.setDriverClass(entity.getDriverClass());
            record.setDriverKey(entity.getDriverKey());
            record.setProperties(entity.getProperties());
            record.setSshEnabled(entity.getSshEnabled());
            record.setSshHost(entity.getSshHost());
            record.setSshPort(entity.getSshPort());
            record.setSshUsername(entity.getSshUsername());
            record.setSshPassword(passwordCrypto.decryptIfPresent(entity.getSshPassword()));
            record.setSshPrivateKey(passwordCrypto.decryptIfPresent(entity.getSshPrivateKey()));
            record.setSshPassphrase(passwordCrypto.decryptIfPresent(entity.getSshPassphrase()));
            record.setSshProfileId(entity.getSshProfileId());
            record.setFolderPath(entity.getFolderPath());
            records.add(record);
        }
        return records;
    }

    private List<BackupSshProfileRecord> buildSshProfileRecords() {
        List<BackupSshProfileRecord> records = new ArrayList<>();
        for (SshProfile entity : sshProfileService.list()) {
            BackupSshProfileRecord record = new BackupSshProfileRecord();
            record.setSourceId(entity.getId());
            record.setName(entity.getName());
            record.setHost(entity.getHost());
            record.setPort(entity.getPort());
            record.setUsername(entity.getUsername());
            record.setAuthType(entity.getAuthType());
            record.setPassword(passwordCrypto.decryptIfPresent(entity.getPassword()));
            record.setPrivateKey(passwordCrypto.decryptIfPresent(entity.getPrivateKey()));
            record.setPassphrase(passwordCrypto.decryptIfPresent(entity.getPassphrase()));
            record.setTimeout(entity.getTimeout());
            records.add(record);
        }
        return records;
    }

    /**
     * 冲突预览：备份中的名称与当前库中已有名称冲突时给出提示，仅只读比对，不写库。
     */
    private List<ConnectionBackupInspectResponse.ConflictItem> buildConflicts(
            List<JsonNode> dataSources, List<JsonNode> sshProfiles) {
        Map<String, Long> existingDataSources = new HashMap<>();
        for (DataSource entity : dataSourceService.list()) {
            if (entity.getName() != null) {
                existingDataSources.putIfAbsent(entity.getName(), entity.getId());
            }
        }
        Map<String, Long> existingProfiles = new HashMap<>();
        for (SshProfile entity : sshProfileService.list()) {
            if (entity.getName() != null) {
                existingProfiles.putIfAbsent(entity.getName(), entity.getId());
            }
        }

        List<ConnectionBackupInspectResponse.ConflictItem> conflicts = new ArrayList<>();
        for (JsonNode node : dataSources) {
            String name = node.path("name").asText(null);
            if (name != null && existingDataSources.containsKey(name)) {
                conflicts.add(new ConnectionBackupInspectResponse.ConflictItem(
                        "DATASOURCE", name, existingDataSources.get(name), "NAME_EXISTS"));
            }
        }
        for (JsonNode node : sshProfiles) {
            String name = node.path("name").asText(null);
            if (name != null && existingProfiles.containsKey(name)) {
                conflicts.add(new ConnectionBackupInspectResponse.ConflictItem(
                        "SSH_PROFILE", name, existingProfiles.get(name), "NAME_EXISTS"));
            }
        }
        return conflicts;
    }

    private JsonNode readPayload(String innerJson) {
        try {
            return objectMapper.readTree(innerJson);
        } catch (Exception e) {
            throw new BusinessException("备份内容解析失败", e);
        }
    }

    private static List<JsonNode> arrayItems(JsonNode array) {
        List<JsonNode> items = new ArrayList<>();
        if (array != null && array.isArray()) {
            array.forEach(items::add);
        }
        return items;
    }

    private static int objectKeyCount(JsonNode node) {
        return node != null && node.isObject() ? node.size() : 0;
    }

    private static String sha256Hex(byte[] bytes) {
        try {
            byte[] digest = MessageDigest.getInstance("SHA-256").digest(bytes);
            StringBuilder hex = new StringBuilder(digest.length * 2);
            for (byte b : digest) {
                hex.append(Character.forDigit((b >> 4) & 0xF, 16));
                hex.append(Character.forDigit(b & 0xF, 16));
            }
            return hex.toString();
        } catch (NoSuchAlgorithmException e) {
            throw new IllegalStateException("SHA-256 不可用", e);
        }
    }
}
