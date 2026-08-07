package com.magicsqlai.service.impl;

import com.fasterxml.jackson.core.type.TypeReference;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.magicsqlai.config.SqlSafetyConfig;
import com.magicsqlai.service.SqlSafetySettingsService;
import com.magicsqlai.service.UserSettingService;
import jakarta.annotation.PostConstruct;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.context.annotation.Lazy;
import org.springframework.stereotype.Service;

import java.util.LinkedHashMap;
import java.util.Map;

/**
 * 启动时把持久化的 SQL 安全设置加载进 SqlSafetyConfig。若懒加载，首次 SQL 执行前会用
 * application 默认值而非用户已保存的设置，属于正确性问题，因此保持饿汉初始化。
 */
@Slf4j
@Lazy(false)
@Service
@RequiredArgsConstructor
public class SqlSafetySettingsServiceImpl implements SqlSafetySettingsService {

    private static final String SETTINGS_KEY = "sql_safety";
    private static final int SCHEMA_VERSION = 1;

    private final SqlSafetyConfig sqlSafetyConfig;
    private final UserSettingService userSettingService;
    private final ObjectMapper objectMapper;

    @PostConstruct
    public void loadPersistedSettings() {
        try {
            String raw = userSettingService.get(SETTINGS_KEY);
            Map<String, Object> saved = objectMapper.readValue(raw, new TypeReference<>() {});
            applyIfBoolean(saved, "guardEnabled");
            applyIfBoolean(saved, "readOnlyDefault");
            log.info("[settings] sql safety settings loaded from persistence");
        } catch (Exception e) {
            log.info("[settings] no persisted sql safety settings, using application defaults");
        }
    }

    @Override
    public Map<String, Object> current() {
        Map<String, Object> result = new LinkedHashMap<>();
        result.put("version", SCHEMA_VERSION);
        result.put("guardEnabled", sqlSafetyConfig.isGuardEnabled());
        result.put("readOnlyDefault", sqlSafetyConfig.isReadOnlyDefault());
        return result;
    }

    @Override
    public void update(Map<String, Boolean> body) {
        if (body == null || body.isEmpty()) {
            return;
        }
        if (body.containsKey("guardEnabled") && body.get("guardEnabled") != null) {
            sqlSafetyConfig.setGuardEnabled(body.get("guardEnabled"));
        }
        if (body.containsKey("readOnlyDefault") && body.get("readOnlyDefault") != null) {
            sqlSafetyConfig.setReadOnlyDefault(body.get("readOnlyDefault"));
        }
        persist();
    }

    private void applyIfBoolean(Map<String, Object> saved, String key) {
        Object value = saved.get(key);
        if (!(value instanceof Boolean bool)) {
            return;
        }
        if ("guardEnabled".equals(key)) {
            sqlSafetyConfig.setGuardEnabled(bool);
        } else if ("readOnlyDefault".equals(key)) {
            sqlSafetyConfig.setReadOnlyDefault(bool);
        }
    }

    private void persist() {
        try {
            userSettingService.save(SETTINGS_KEY, objectMapper.writeValueAsString(current()));
        } catch (Exception e) {
            throw new IllegalArgumentException("failed to persist sql safety settings: " + e.getMessage(), e);
        }
    }
}
