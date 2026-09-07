package com.magicsqlai.service.impl;

import com.baomidou.mybatisplus.core.conditions.query.LambdaQueryWrapper;
import com.baomidou.mybatisplus.core.conditions.update.LambdaUpdateWrapper;
import com.fasterxml.jackson.core.JsonProcessingException;
import com.fasterxml.jackson.core.type.TypeReference;
import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.magicsqlai.common.BusinessException;
import com.magicsqlai.driver.DriverKeyPolicy;
import com.magicsqlai.entity.DataSource;
import com.magicsqlai.entity.SshProfile;
import com.magicsqlai.mapper.DataSourceMapper;
import com.magicsqlai.mapper.SshProfileMapper;
import com.magicsqlai.service.ConnectionBackupCrypto;
import com.magicsqlai.service.ConnectionBackupRestoreService;
import com.magicsqlai.service.DataSourcePasswordCrypto;
import com.magicsqlai.service.DataSourceResourceCleanupService;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.transaction.support.TransactionSynchronization;
import org.springframework.transaction.support.TransactionSynchronizationManager;

import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;

/**
 * 连接备份恢复实现。
 * 顺序：解密 → 全量校验（任何无效在写库前失败）→ 单事务内先 sshProfiles 后 dataSources
 * → 提交成功后清理受影响数据源缓存。
 * 不复用 DataSourceServiceImpl.create：恢复需要保留备份全部字段、按 name 冲突策略
 * 处理并维护 sourceId→targetId 映射，语义与交互式创建不同。
 */
@Slf4j
@Service
@RequiredArgsConstructor
public class ConnectionBackupRestoreServiceImpl implements ConnectionBackupRestoreService {

    static final String PAYLOAD_FORMAT = "magicdb-backup-payload";
    static final int PAYLOAD_VERSION = 1;

    private static final Set<String> VALID_STRATEGIES =
            Set.of(STRATEGY_SKIP, STRATEGY_RENAME, STRATEGY_OVERWRITE);
    private static final String RENAME_SUFFIX = " 备份";

    private final ConnectionBackupCrypto backupCrypto;
    private final DataSourceMapper dataSourceMapper;
    private final SshProfileMapper sshProfileMapper;
    private final DataSourcePasswordCrypto passwordCrypto;
    private final DataSourceResourceCleanupService resourceCleanupService;

    private final ObjectMapper objectMapper = new ObjectMapper();

    @Override
    @Transactional
    public RestoreResult restore(byte[] fileBytes, char[] passphrase, String conflictStrategy) {
        String strategy = normalizeStrategy(conflictStrategy);
        if (fileBytes == null || fileBytes.length == 0) {
            throw new BusinessException("备份文件内容为空");
        }

        String payloadJson = decrypt(fileBytes, passphrase);
        BackupPayload payload = parseAndValidate(payloadJson);

        RestoreResult result = new RestoreResult();
        result.setClientMetadata(payload.clientMetadata());

        restoreSshProfiles(payload, strategy, result);
        restoreDataSources(payload, strategy, result);

        registerCleanupAfterCommit(new ArrayList<>(result.getDataSourceIdMap().values()));
        return result;
    }

    private String normalizeStrategy(String conflictStrategy) {
        if (conflictStrategy == null || conflictStrategy.isBlank()) {
            throw new BusinessException("冲突处理策略不能为空，可选值: SKIP/RENAME/OVERWRITE");
        }
        String strategy = conflictStrategy.trim().toUpperCase(Locale.ROOT);
        if (!VALID_STRATEGIES.contains(strategy)) {
            throw new BusinessException("不支持的冲突处理策略: " + conflictStrategy + "，可选值: SKIP/RENAME/OVERWRITE");
        }
        return strategy;
    }

    private String decrypt(byte[] fileBytes, char[] passphrase) {
        final String payloadJson;
        try {
            payloadJson = backupCrypto.decryptBackup(fileBytes, passphrase);
        } catch (BusinessException e) {
            throw e;
        } catch (RuntimeException e) {
            throw new BusinessException("备份解密失败，请确认备份文件与口令是否正确: " + e.getMessage());
        }
        if (payloadJson == null || payloadJson.isBlank()) {
            throw new BusinessException("备份解密失败: 解密结果为空");
        }
        return payloadJson;
    }

    /**
     * 全量解析与校验：format/version、条目结构、必填字段。
     * 任何违规都抛 BusinessException——此时尚未写库，保证无部分写入。
     */
    private BackupPayload parseAndValidate(String payloadJson) {
        final JsonNode root;
        try {
            root = objectMapper.readTree(payloadJson);
        } catch (JsonProcessingException e) {
            throw new BusinessException("备份内容不是合法的 JSON: " + e.getOriginalMessage());
        }
        if (root == null || !root.isObject()) {
            throw new BusinessException("备份内容格式不正确: 顶层必须是 JSON 对象");
        }
        String format = textOrNull(root, "format");
        if (!PAYLOAD_FORMAT.equals(format)) {
            throw new BusinessException("备份内容格式不正确: format=" + format);
        }
        JsonNode versionNode = root.get("version");
        if (versionNode == null || !versionNode.isIntegralNumber() || versionNode.asInt() != PAYLOAD_VERSION) {
            throw new BusinessException("不支持的备份版本: " + (versionNode == null ? "缺失" : versionNode.asText()));
        }

        List<JsonNode> sshProfiles = arrayItems(root, "sshProfiles");
        List<JsonNode> dataSources = arrayItems(root, "dataSources");

        List<String> violations = new ArrayList<>();
        validateEntries(sshProfiles, "sshProfiles", violations, false);
        validateEntries(dataSources, "dataSources", violations, true);
        if (!violations.isEmpty()) {
            throw new BusinessException("备份内容校验失败: " + String.join("；", violations));
        }

        Map<String, Object> clientMetadata = new LinkedHashMap<>();
        JsonNode metadataNode = root.get("clientMetadata");
        if (metadataNode != null && metadataNode.isObject()) {
            clientMetadata = objectMapper.convertValue(metadataNode, new TypeReference<>() {
            });
        }
        return new BackupPayload(sshProfiles, dataSources, clientMetadata);
    }

    private List<JsonNode> arrayItems(JsonNode root, String field) {
        JsonNode node = root.get(field);
        if (node == null || node.isNull()) {
            return List.of();
        }
        if (!node.isArray()) {
            throw new BusinessException("备份内容格式不正确: " + field + " 必须是数组");
        }
        List<JsonNode> items = new ArrayList<>();
        node.forEach(items::add);
        return items;
    }

    private void validateEntries(List<JsonNode> entries, String label, List<String> violations, boolean dataSource) {
        for (int i = 0; i < entries.size(); i++) {
            JsonNode node = entries.get(i);
            String prefix = label + "[" + i + "]";
            if (node == null || !node.isObject()) {
                violations.add(prefix + " 必须是对象");
                continue;
            }
            JsonNode sourceId = node.get("sourceId");
            if (sourceId == null || !sourceId.isIntegralNumber()) {
                violations.add(prefix + " 缺少有效的 sourceId");
            }
            if (textOrNull(node, "name") == null) {
                violations.add(prefix + " 缺少 name");
            }
            if (dataSource && textOrNull(node, "dbType") == null) {
                violations.add(prefix + " 缺少 dbType");
            }
            if (!dataSource && textOrNull(node, "host") == null) {
                violations.add(prefix + " 缺少 host");
            }
        }
    }

    private void restoreSshProfiles(BackupPayload payload, String strategy, RestoreResult result) {
        for (JsonNode node : payload.sshProfiles()) {
            long sourceId = node.get("sourceId").asLong();
            String name = textOrNull(node, "name");
            SshProfile existing = findProfileByName(name);
            if (existing == null) {
                SshProfile entity = buildSshProfile(node, name);
                sshProfileMapper.insert(entity);
                result.getSshProfileIdMap().put(sourceId, entity.getId());
                result.setRestored(result.getRestored() + 1);
                result.setSshProfilesCreated(result.getSshProfilesCreated() + 1);
                continue;
            }
            switch (strategy) {
                case STRATEGY_SKIP -> {
                    result.getSshProfileIdMap().put(sourceId, existing.getId());
                    result.setSkipped(result.getSkipped() + 1);
                    result.setSshProfilesSkipped(result.getSshProfilesSkipped() + 1);
                    result.getWarnings().add("SSH 配置 '" + name + "' 已存在，按 SKIP 策略跳过，引用指向现有配置(id=" + existing.getId() + ")");
                }
                case STRATEGY_RENAME -> {
                    String newName = nextAvailableProfileName(name);
                    SshProfile entity = buildSshProfile(node, newName);
                    sshProfileMapper.insert(entity);
                    result.getSshProfileIdMap().put(sourceId, entity.getId());
                    result.setRestored(result.getRestored() + 1);
                    result.setSshProfilesCreated(result.getSshProfilesCreated() + 1);
                    result.getWarnings().add("SSH 配置 '" + name + "' 已存在，按 RENAME 策略恢复为 '" + newName + "'");
                }
                case STRATEGY_OVERWRITE -> {
                    SshProfile entity = buildSshProfile(node, name);
                    entity.setId(existing.getId());
                    sshProfileMapper.updateById(entity);
                    result.getSshProfileIdMap().put(sourceId, existing.getId());
                    result.setRestored(result.getRestored() + 1);
                    result.setSshProfilesUpdated(result.getSshProfilesUpdated() + 1);
                    result.getWarnings().add("SSH 配置 '" + name + "' 已存在，按 OVERWRITE 策略覆盖更新(id=" + existing.getId() + ")");
                }
                default -> throw new IllegalStateException("未知冲突策略: " + strategy);
            }
        }
    }

    private void restoreDataSources(BackupPayload payload, String strategy, RestoreResult result) {
        for (JsonNode node : payload.dataSources()) {
            long sourceId = node.get("sourceId").asLong();
            String name = textOrNull(node, "name");
            Long sshProfileId = remapSshProfileId(node, name, result);
            DataSource existing = findDataSourceByName(name);
            if (existing == null) {
                DataSource entity = buildDataSource(node, name, sshProfileId);
                dataSourceMapper.insert(entity);
                result.getDataSourceIdMap().put(sourceId, entity.getId());
                result.setRestored(result.getRestored() + 1);
                result.setDataSourcesCreated(result.getDataSourcesCreated() + 1);
                continue;
            }
            switch (strategy) {
                case STRATEGY_SKIP -> {
                    result.getDataSourceIdMap().put(sourceId, existing.getId());
                    result.setSkipped(result.getSkipped() + 1);
                    result.setDataSourcesSkipped(result.getDataSourcesSkipped() + 1);
                    result.getWarnings().add("数据源 '" + name + "' 已存在，按 SKIP 策略跳过(id=" + existing.getId() + ")");
                }
                case STRATEGY_RENAME -> {
                    String newName = nextAvailableDataSourceName(name);
                    DataSource entity = buildDataSource(node, newName, sshProfileId);
                    dataSourceMapper.insert(entity);
                    result.getDataSourceIdMap().put(sourceId, entity.getId());
                    result.setRestored(result.getRestored() + 1);
                    result.setDataSourcesCreated(result.getDataSourcesCreated() + 1);
                    result.getWarnings().add("数据源 '" + name + "' 已存在，按 RENAME 策略恢复为 '" + newName + "'");
                }
                case STRATEGY_OVERWRITE -> {
                    DataSource entity = buildDataSource(node, name, sshProfileId);
                    entity.setId(existing.getId());
                    dataSourceMapper.updateById(entity);
                    if (entity.getDriverKey() == null) {
                        dataSourceMapper.update(null, new LambdaUpdateWrapper<DataSource>()
                                .eq(DataSource::getId, existing.getId())
                                .set(DataSource::getDriverKey, null));
                    }
                    result.getDataSourceIdMap().put(sourceId, existing.getId());
                    result.setRestored(result.getRestored() + 1);
                    result.setDataSourcesUpdated(result.getDataSourcesUpdated() + 1);
                    result.getWarnings().add("数据源 '" + name + "' 已存在，按 OVERWRITE 策略覆盖更新(id=" + existing.getId() + ")");
                }
                default -> throw new IllegalStateException("未知冲突策略: " + strategy);
            }
        }
    }

    private Long remapSshProfileId(JsonNode node, String dataSourceName, RestoreResult result) {
        JsonNode ref = node.get("sshProfileId");
        if (ref == null || ref.isNull()) {
            return null;
        }
        long sourceProfileId = ref.asLong();
        Long targetId = result.getSshProfileIdMap().get(sourceProfileId);
        if (targetId == null) {
            result.getWarnings().add("数据源 '" + dataSourceName + "' 引用的 SSH 配置(sourceId="
                    + sourceProfileId + ") 未包含在备份中，已清除该引用");
        }
        return targetId;
    }

    private SshProfile buildSshProfile(JsonNode node, String name) {
        SshProfile entity = new SshProfile();
        entity.setName(name);
        entity.setHost(textOrNull(node, "host"));
        entity.setPort(intOrNull(node, "port"));
        entity.setUsername(textOrNull(node, "username"));
        entity.setAuthType(textOrNull(node, "authType"));
        entity.setTimeout(intOrNull(node, "timeout"));
        entity.setPassword(passwordCrypto.encryptIfPresent(textOrNull(node, "password")));
        entity.setPrivateKey(passwordCrypto.encryptIfPresent(textOrNull(node, "privateKey")));
        entity.setPassphrase(passwordCrypto.encryptIfPresent(textOrNull(node, "passphrase")));
        return entity;
    }

    private DataSource buildDataSource(JsonNode node, String name, Long sshProfileId) {
        DataSource entity = new DataSource();
        entity.setName(name);
        entity.setDbType(textOrNull(node, "dbType"));
        entity.setHost(textOrNull(node, "host"));
        entity.setPort(intOrNull(node, "port"));
        entity.setDatabaseName(textOrNull(node, "databaseName"));
        entity.setEnvironment(textOrNull(node, "environment"));
        entity.setUsername(textOrNull(node, "username"));
        entity.setPassword(passwordCrypto.encryptIfPresent(textOrNull(node, "password")));
        entity.setUrl(textOrNull(node, "url"));
        entity.setDriverClass(textOrNull(node, "driverClass"));
        String driverKey = textOrNull(node, "driverKey");
        entity.setDriverKey(DriverKeyPolicy.isApplicationClasspathOnly(driverKey) ? null : driverKey);
        entity.setProperties(textOrNull(node, "properties"));
        entity.setSshEnabled(sshEnabledOrNull(node));
        entity.setSshHost(textOrNull(node, "sshHost"));
        entity.setSshPort(intOrNull(node, "sshPort"));
        entity.setSshUsername(textOrNull(node, "sshUsername"));
        entity.setSshPassword(passwordCrypto.encryptIfPresent(textOrNull(node, "sshPassword")));
        entity.setSshPrivateKey(passwordCrypto.encryptIfPresent(textOrNull(node, "sshPrivateKey")));
        entity.setSshPassphrase(passwordCrypto.encryptIfPresent(textOrNull(node, "sshPassphrase")));
        entity.setSshProfileId(sshProfileId);
        entity.setFolderPath(textOrNull(node, "folderPath"));
        try {
            if (com.magicsqlai.enums.DbTypeEnum.fromName(entity.getDbType())
                    == com.magicsqlai.enums.DbTypeEnum.MONGODB_NATIVE) {
                entity.setDbType(com.magicsqlai.enums.DbTypeEnum.MONGODB_NATIVE.name());
                entity.setUrl("");
                entity.setDriverClass("");
                entity.setDriverKey(null);
            }
        } catch (IllegalArgumentException ignored) {
            // Unknown historical types retain their original backup fields.
        }
        return entity;
    }

    /**
     * 事务提交成功后再清理缓存：清理失败不影响恢复结果，回滚则完全不触发。
     */
    private void registerCleanupAfterCommit(List<Long> dataSourceIds) {
        if (dataSourceIds.isEmpty()) {
            return;
        }
        if (TransactionSynchronizationManager.isSynchronizationActive()) {
            TransactionSynchronizationManager.registerSynchronization(new TransactionSynchronization() {
                @Override
                public void afterCommit() {
                    cleanupQuietly(dataSourceIds);
                }
            });
        } else {
            cleanupQuietly(dataSourceIds);
        }
    }

    private void cleanupQuietly(List<Long> dataSourceIds) {
        for (Long id : dataSourceIds) {
            try {
                resourceCleanupService.cleanup(id);
            } catch (RuntimeException e) {
                log.warn("恢复后清理数据源缓存失败 dataSourceId={}: {}", id, e.getMessage(), e);
            }
        }
    }

    private SshProfile findProfileByName(String name) {
        List<SshProfile> matches = sshProfileMapper.selectList(
                new LambdaQueryWrapper<SshProfile>().eq(SshProfile::getName, name));
        return matches.isEmpty() ? null : matches.get(0);
    }

    private DataSource findDataSourceByName(String name) {
        List<DataSource> matches = dataSourceMapper.selectList(
                new LambdaQueryWrapper<DataSource>().eq(DataSource::getName, name));
        return matches.isEmpty() ? null : matches.get(0);
    }

    private String nextAvailableProfileName(String base) {
        String candidate = base + RENAME_SUFFIX;
        int seq = 2;
        while (findProfileByName(candidate) != null) {
            candidate = base + RENAME_SUFFIX + seq++;
        }
        return candidate;
    }

    private String nextAvailableDataSourceName(String base) {
        String candidate = base + RENAME_SUFFIX;
        int seq = 2;
        while (findDataSourceByName(candidate) != null) {
            candidate = base + RENAME_SUFFIX + seq++;
        }
        return candidate;
    }

    private String textOrNull(JsonNode node, String field) {
        JsonNode value = node.get(field);
        if (value == null || value.isNull()) {
            return null;
        }
        String text = value.isTextual() ? value.asText() : value.toString();
        return text.isBlank() ? null : text;
    }

    private Integer intOrNull(JsonNode node, String field) {
        JsonNode value = node.get(field);
        if (value == null || value.isNull() || !value.isNumber()) {
            return null;
        }
        return value.asInt();
    }

    private Integer sshEnabledOrNull(JsonNode node) {
        JsonNode value = node.get("sshEnabled");
        if (value == null || value.isNull()) {
            return null;
        }
        if (value.isBoolean()) {
            return value.asBoolean() ? 1 : 0;
        }
        if (value.isNumber()) {
            return value.asInt();
        }
        return null;
    }

    private record BackupPayload(List<JsonNode> sshProfiles,
                                 List<JsonNode> dataSources,
                                 Map<String, Object> clientMetadata) {
    }
}
