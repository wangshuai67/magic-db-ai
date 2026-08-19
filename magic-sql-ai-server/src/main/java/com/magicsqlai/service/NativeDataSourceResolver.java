package com.magicsqlai.service;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.magicsqlai.common.BusinessException;
import com.magicsqlai.dto.DataSourceDTO;
import com.magicsqlai.entity.DataSource;
import com.magicsqlai.enums.DbTypeEnum;
import com.magicsqlai.mapper.DataSourceMapper;
import lombok.RequiredArgsConstructor;
import org.springframework.beans.BeanUtils;
import org.springframework.stereotype.Service;

import java.util.Iterator;
import java.util.Locale;
import java.util.Map;
import java.util.Set;

/**
 * Resolves saved and transient native connection forms into a detached configuration with decrypted
 * primary credentials. Product services must never return this object through a controller or VO.
 */
@Service
@RequiredArgsConstructor
public class NativeDataSourceResolver {

    private static final Set<String> SECRET_KEY_FRAGMENTS = Set.of(
            "password", "passwd", "token", "secret", "credential", "apikey", "privatekey",
            "passphrase", "cookie", "authorization", "accesskeysecret");
    private static final Set<String> SAFE_FALSE_POSITIVES = Set.of("tlsskipverify");

    private final DataSourceMapper dataSourceMapper;
    private final DataSourcePasswordCrypto passwordCrypto;
    private final ObjectMapper objectMapper;

    public DataSource resolveSaved(Long id, DbTypeEnum expectedType) {
        if (id == null) {
            throw new BusinessException("数据源 ID 不能为空");
        }
        DataSource stored = dataSourceMapper.selectById(id);
        if (stored == null || Integer.valueOf(1).equals(stored.getDeleted())) {
            throw new BusinessException("数据源不存在");
        }
        DataSource resolved = detached(stored);
        validateType(resolved, expectedType);
        decryptSecrets(resolved);
        rejectPlaintextSecrets(resolved.getProperties());
        return resolved;
    }

    public DataSource resolve(DataSourceDTO dto, DbTypeEnum expectedType) {
        if (dto == null) {
            throw new BusinessException("连接配置不能为空");
        }
        if (dto.getId() == null) {
            DataSource resolved = new DataSource();
            BeanUtils.copyProperties(dto, resolved);
            validateType(resolved, expectedType);
            rejectPlaintextSecrets(resolved.getProperties());
            return resolved;
        }

        DataSource resolved = resolveSaved(dto.getId(), expectedType);
        overlay(resolved, dto);
        validateType(resolved, expectedType);
        rejectPlaintextSecrets(resolved.getProperties());
        return resolved;
    }

    private DataSource detached(DataSource source) {
        DataSource copy = new DataSource();
        BeanUtils.copyProperties(source, copy);
        return copy;
    }

    private void decryptSecrets(DataSource value) {
        value.setPassword(passwordCrypto.decryptIfPresent(value.getPassword()));
        value.setSshPassword(passwordCrypto.decryptIfPresent(value.getSshPassword()));
        value.setSshPassphrase(passwordCrypto.decryptIfPresent(value.getSshPassphrase()));
        value.setHttpProxyPassword(passwordCrypto.decryptIfPresent(value.getHttpProxyPassword()));
    }

    private void overlay(DataSource target, DataSourceDTO source) {
        if (hasText(source.getName())) target.setName(source.getName());
        if (hasText(source.getDbType())) target.setDbType(source.getDbType());
        if (hasText(source.getHost())) target.setHost(source.getHost());
        if (source.getPort() != null) target.setPort(source.getPort());
        if (source.getDatabaseName() != null) target.setDatabaseName(source.getDatabaseName());
        if (source.getEnvironment() != null) target.setEnvironment(source.getEnvironment());
        if (source.getUsername() != null) target.setUsername(source.getUsername());
        if (hasText(source.getPassword())) target.setPassword(source.getPassword());
        if (source.getProperties() != null) target.setProperties(source.getProperties());
        if (source.getUrl() != null) target.setUrl(source.getUrl());
    }

    private void validateType(DataSource value, DbTypeEnum expectedType) {
        if (expectedType == null || !expectedType.isNative()) {
            throw new IllegalArgumentException("expectedType 必须是 Native 数据源类型");
        }
        final DbTypeEnum actual;
        try {
            actual = DbTypeEnum.fromName(value.getDbType());
        } catch (RuntimeException e) {
            throw new BusinessException("不支持的数据源类型: " + value.getDbType());
        }
        if (actual != expectedType) {
            throw new BusinessException("数据源类型不匹配，期望 " + expectedType.getDisplayName()
                    + "，实际 " + actual.getDisplayName());
        }
    }

    private void rejectPlaintextSecrets(String rawProperties) {
        if (rawProperties == null || rawProperties.isBlank()) {
            return;
        }
        final JsonNode root;
        try {
            root = objectMapper.readTree(rawProperties);
        } catch (Exception e) {
            throw new BusinessException("Native 连接 properties 必须是有效 JSON");
        }
        inspectProperties(root, "properties");
    }

    private void inspectProperties(JsonNode node, String path) {
        if (node == null) return;
        if (node.isObject()) {
            Iterator<Map.Entry<String, JsonNode>> fields = node.fields();
            while (fields.hasNext()) {
                Map.Entry<String, JsonNode> field = fields.next();
                String normalized = field.getKey().replaceAll("[^A-Za-z0-9]", "")
                        .toLowerCase(Locale.ROOT);
                boolean secret = !SAFE_FALSE_POSITIVES.contains(normalized)
                        && SECRET_KEY_FRAGMENTS.stream().anyMatch(normalized::contains);
                if (secret && !field.getValue().isNull()
                        && !(field.getValue().isTextual() && field.getValue().asText().isBlank())) {
                    throw new BusinessException("Native 连接秘密字段不能明文存入 properties: "
                            + path + "." + field.getKey());
                }
                inspectProperties(field.getValue(), path + "." + field.getKey());
            }
        } else if (node.isArray()) {
            for (int i = 0; i < node.size(); i++) {
                inspectProperties(node.get(i), path + "[" + i + "]");
            }
        }
    }

    private boolean hasText(String value) {
        return value != null && !value.isBlank();
    }
}
