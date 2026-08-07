package com.magicsqlai.service.impl;

import com.baomidou.mybatisplus.core.conditions.query.LambdaQueryWrapper;
import com.baomidou.mybatisplus.core.conditions.update.LambdaUpdateWrapper;
import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.magicsqlai.common.BusinessException;
import com.magicsqlai.config.AiProviderCatalog;
import com.magicsqlai.dto.AiProviderConfigDTO;
import com.magicsqlai.dto.ProviderModelsQueryDTO;
import com.magicsqlai.entity.AiProviderConfig;
import com.magicsqlai.mapper.AiProviderConfigMapper;
import com.magicsqlai.service.AiProviderConfigService;
import com.magicsqlai.service.tool.ProviderErrorDescriber;
import com.magicsqlai.vo.AiProviderConfigVO;
import com.magicsqlai.vo.AiProviderPresetVO;
import com.magicsqlai.vo.ProviderListVO;
import com.magicsqlai.vo.ProviderModelsVO;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.cache.annotation.CacheEvict;
import org.springframework.cache.annotation.Cacheable;
import org.springframework.http.HttpEntity;
import org.springframework.http.HttpHeaders;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.stereotype.Service;
import org.springframework.util.StringUtils;
import org.springframework.web.client.HttpStatusCodeException;
import org.springframework.web.client.RestClientException;
import org.springframework.web.client.RestTemplate;

import javax.crypto.Cipher;
import javax.crypto.spec.SecretKeySpec;
import java.net.URI;
import java.net.URISyntaxException;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.Base64;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.stream.Collectors;

/**
 * AI 供应商配置服务实现
 */
@Slf4j
@Service
@RequiredArgsConstructor
public class AiProviderConfigServiceImpl implements AiProviderConfigService {

    private static final String AES_KEY = "MagicSqlAi2024!";

    private final AiProviderConfigMapper aiProviderConfigMapper;
    private final RestTemplate restTemplate;
    private final ObjectMapper objectMapper;

    @Override
    @Cacheable(value = "aiProviders", key = "'enabled'")
    public List<AiProviderConfigVO> listEnabled() {
        LambdaQueryWrapper<AiProviderConfig> qw = new LambdaQueryWrapper<>();
        qw.eq(AiProviderConfig::getEnabled, 1)
          .orderByAsc(AiProviderConfig::getSortOrder)
          .orderByAsc(AiProviderConfig::getId);
        return aiProviderConfigMapper.selectList(qw).stream()
                .map(this::toVO)
                .collect(Collectors.toList());
    }

    @Override
    public AiProviderConfig getDefault() {
        LambdaQueryWrapper<AiProviderConfig> qw = new LambdaQueryWrapper<>();
        qw.eq(AiProviderConfig::getIsDefault, 1)
          .eq(AiProviderConfig::getEnabled, 1)
          .last("LIMIT 1");
        return aiProviderConfigMapper.selectOne(qw);
    }

    @Override
    public AiProviderConfig findByKey(String providerKey) {
        LambdaQueryWrapper<AiProviderConfig> qw = new LambdaQueryWrapper<>();
        qw.eq(AiProviderConfig::getProviderKey, providerKey)
          .eq(AiProviderConfig::getEnabled, 1)
          .last("LIMIT 1");
        AiProviderConfig config = aiProviderConfigMapper.selectOne(qw);
        if (config != null && StringUtils.hasText(config.getApiKey())) {
            config.setApiKey(decrypt(config.getApiKey()));
        }
        return config;
    }

    @Override
    public List<AiProviderConfigVO> listAll() {
        LambdaQueryWrapper<AiProviderConfig> qw = new LambdaQueryWrapper<>();
        qw.orderByAsc(AiProviderConfig::getSortOrder)
          .orderByAsc(AiProviderConfig::getId);
        return aiProviderConfigMapper.selectList(qw).stream()
                .map(this::toVO)
                .collect(Collectors.toList());
    }

    @Override
    @CacheEvict(value = "aiProviders", allEntries = true)
    public void saveOrUpdateProvider(AiProviderConfigDTO dto) {
        validateProvider(dto);
        AiProviderConfig entity = new AiProviderConfig();
        entity.setId(dto.getId());
        entity.setProviderKey(dto.getProviderKey());
        entity.setProviderName(dto.getProviderName());
        entity.setProviderType(dto.getProviderType());
        entity.setBaseUrl(dto.getBaseUrl());
        entity.setCompletionsPath(dto.getCompletionsPath());
        entity.setModel(dto.getModel());

        // 加密存储 API Key（如果提供了新值）
        if (StringUtils.hasText(dto.getApiKey())) {
            entity.setApiKey(encrypt(dto.getApiKey()));
        } else if (dto.getId() != null) {
            // 保留原值
            AiProviderConfig existing = aiProviderConfigMapper.selectById(dto.getId());
            if (existing != null) {
                entity.setApiKey(existing.getApiKey());
            }
        }

        entity.setTemperature(dto.getTemperature());
        entity.setMaxTokens(dto.getMaxTokens());
        entity.setTimeoutSeconds(dto.getTimeoutSeconds());
        entity.setIsDefault(dto.getIsDefault() != null && dto.getIsDefault() ? 1 : 0);
        entity.setEnabled(dto.getEnabled() != null && dto.getEnabled() ? 1 : 0);
        entity.setRegion(dto.getRegion());
        entity.setSortOrder(dto.getSortOrder());

        if (dto.getIsDefault() != null && dto.getIsDefault()) {
            // 清除其他默认标记
            LambdaUpdateWrapper<AiProviderConfig> uw = new LambdaUpdateWrapper<>();
            uw.set(AiProviderConfig::getIsDefault, 0);
            aiProviderConfigMapper.update(null, uw);
        }

        if (dto.getId() == null) {
            aiProviderConfigMapper.insert(entity);
        } else {
            aiProviderConfigMapper.updateById(entity);
        }
    }

    private void validateProvider(AiProviderConfigDTO dto) {
        if (dto == null) {
            throw new BusinessException("供应商配置不能为空");
        }
        if (!StringUtils.hasText(dto.getProviderKey())) {
            throw new BusinessException("供应商 Key 不能为空");
        }
        if (!dto.getProviderKey().matches("^[a-zA-Z0-9][a-zA-Z0-9_-]{1,63}$")) {
            throw new BusinessException("供应商 Key 仅支持字母、数字、下划线和中划线，长度 2-64");
        }
        if (!StringUtils.hasText(dto.getProviderName())) {
            throw new BusinessException("供应商名称不能为空");
        }
        if (!StringUtils.hasText(dto.getBaseUrl())) {
            throw new BusinessException("Base URL 不能为空");
        }
        validateBaseUrl(dto.getBaseUrl());
        if (!StringUtils.hasText(dto.getModel())) {
            throw new BusinessException("模型不能为空");
        }
        if (dto.getTemperature() != null && (dto.getTemperature() < 0 || dto.getTemperature() > 2)) {
            throw new BusinessException("Temperature 必须在 0 到 2 之间");
        }
        if (dto.getMaxTokens() != null && (dto.getMaxTokens() < 100 || dto.getMaxTokens() > 16000)) {
            throw new BusinessException("Max Tokens 必须在 100 到 16000 之间");
        }
        if (dto.getTimeoutSeconds() != null && (dto.getTimeoutSeconds() < 5 || dto.getTimeoutSeconds() > 300)) {
            throw new BusinessException("超时时间必须在 5 到 300 秒之间");
        }
        if (Boolean.TRUE.equals(dto.getIsDefault()) && Boolean.FALSE.equals(dto.getEnabled())) {
            throw new BusinessException("默认供应商必须保持启用");
        }
        LambdaQueryWrapper<AiProviderConfig> qw = new LambdaQueryWrapper<>();
        qw.eq(AiProviderConfig::getProviderKey, dto.getProviderKey());
        if (dto.getId() != null) {
            qw.ne(AiProviderConfig::getId, dto.getId());
        }
        if (aiProviderConfigMapper.selectCount(qw) > 0) {
            throw new BusinessException("供应商 Key 已存在");
        }
        if (dto.getId() != null && Boolean.FALSE.equals(dto.getEnabled())) {
            AiProviderConfig existing = aiProviderConfigMapper.selectById(dto.getId());
            if (existing != null && existing.getIsDefault() != null && existing.getIsDefault() == 1) {
                throw new BusinessException("默认供应商不能禁用，请先设置其他默认供应商");
            }
        }
    }

    private void validateBaseUrl(String baseUrl) {
        try {
            URI uri = new URI(baseUrl.trim());
            String scheme = uri.getScheme();
            if (!("http".equalsIgnoreCase(scheme) || "https".equalsIgnoreCase(scheme)) || !StringUtils.hasText(uri.getHost())) {
                throw new BusinessException("Base URL 必须是有效的 http(s) 地址");
            }
        } catch (URISyntaxException e) {
            throw new BusinessException("Base URL 格式不正确");
        }
    }

    @Override
    @CacheEvict(value = "aiProviders", allEntries = true)
    public void deleteProvider(Long id) {
        AiProviderConfig existing = aiProviderConfigMapper.selectById(id);
        if (existing == null) {
            throw new BusinessException("供应商配置不存在");
        }
        if (existing.getIsBuiltin() != null && existing.getIsBuiltin() == 1) {
            throw new BusinessException("内置供应商配置不允许删除");
        }
        if (existing.getIsDefault() != null && existing.getIsDefault() == 1) {
            throw new BusinessException("默认供应商配置不允许删除，请先设置其他默认");
        }
        aiProviderConfigMapper.deleteById(id);
    }

    @Override
    public List<ProviderListVO> listTemplates() {
        // 返回所有内置供应商作为模板
        LambdaQueryWrapper<AiProviderConfig> qw = new LambdaQueryWrapper<>();
        qw.eq(AiProviderConfig::getIsBuiltin, 1)
          .orderByAsc(AiProviderConfig::getSortOrder);
        return aiProviderConfigMapper.selectList(qw).stream()
                .map(e -> {
                    ProviderListVO vo = new ProviderListVO();
                    vo.setId(e.getId());
                    vo.setProviderKey(e.getProviderKey());
                    vo.setProviderName(e.getProviderName());
                    vo.setRegion(e.getRegion());
                    return vo;
                })
                .collect(Collectors.toList());
    }

    @Override
    @CacheEvict(value = "aiProviders", allEntries = true)
    public void setDefaultProvider(Long id) {
        AiProviderConfig target = aiProviderConfigMapper.selectById(id);
        if (target == null) {
            throw new BusinessException("供应商配置不存在");
        }
        if (target.getEnabled() == null || target.getEnabled() == 0) {
            throw new BusinessException("禁用的供应商不能设为默认");
        }
        // 清除其他默认标记
        LambdaUpdateWrapper<AiProviderConfig> uw = new LambdaUpdateWrapper<>();
        uw.set(AiProviderConfig::getIsDefault, 0);
        aiProviderConfigMapper.update(null, uw);
        // 设置当前为默认
        target.setIsDefault(1);
        aiProviderConfigMapper.updateById(target);
    }

    @Override
    public String testProvider(Long id) {
        AiProviderConfig config = aiProviderConfigMapper.selectById(id);
        if (config == null) {
            throw new BusinessException("供应商配置不存在");
        }
        if (config.getEnabled() == null || config.getEnabled() == 0) {
            throw new BusinessException("供应商已禁用");
        }
        String apiKey = decrypt(config.getApiKey());
        if (!StringUtils.hasText(apiKey)) {
            throw new BusinessException("未配置 API Key");
        }

        String baseUrl = config.getBaseUrl();
        String path = config.getCompletionsPath();
        String url = normalizeUrl(baseUrl, path);

        // 构造极简测试请求：max_tokens=1，降低消耗
        Map<String, Object> payload = Map.of(
                "model", config.getModel(),
                "messages", List.of(Map.of("role", "user", "content", "Hi")),
                "max_tokens", 1
        );

        HttpHeaders headers = new HttpHeaders();
        headers.setContentType(MediaType.APPLICATION_JSON);
        headers.setBearerAuth(apiKey);

        long start = System.currentTimeMillis();
        try {
            ResponseEntity<String> response = restTemplate.postForEntity(
                    url, new HttpEntity<>(payload, headers), String.class
            );
            long elapsed = System.currentTimeMillis() - start;
            if (!response.getStatusCode().is2xxSuccessful()) {
                // 失败必须抛：返回字符串会被 Controller 当成功记日志并回 200，
                // UI 上就是绿色提示 + 失败原因，看不出连接已经断了
                throw new BusinessException("连接失败: " + ProviderErrorDescriber.describe(
                        response.getStatusCode().value(), response.getBody()));
            }
            // 尝试解析响应，确认格式正确
            JsonNode root = objectMapper.readTree(response.getBody());
            JsonNode choices = root.get("choices");
            if (choices == null || !choices.isArray() || choices.isEmpty()) {
                throw new BusinessException("连接成功，但响应格式异常：未返回 choices");
            }
            return "连接测试通过，响应时间 " + elapsed + "ms";
        } catch (HttpStatusCodeException e) {
            String detail = ProviderErrorDescriber.describe(
                    e.getStatusCode().value(), e.getResponseBodyAsString());
            log.warn("Provider test failed for {}: {}", config.getProviderKey(), detail);
            throw new BusinessException("连接失败: " + detail);
        } catch (RestClientException e) {
            log.warn("Provider test failed for {}: {}", config.getProviderKey(), e.getMessage());
            throw new BusinessException("连接失败: " + e.getMessage());
        } catch (BusinessException e) {
            throw e;
        } catch (Exception e) {
            log.warn("Provider test parse error for {}: {}", config.getProviderKey(), e.getMessage());
            throw new BusinessException("响应解析失败: " + e.getMessage());
        }
    }

    @Override
    public ProviderModelsVO listModels(ProviderModelsQueryDTO query) {
        if (query == null) {
            throw new BusinessException("请求参数不能为空");
        }

        AiProviderConfig stored = query.getId() == null ? null : aiProviderConfigMapper.selectById(query.getId());
        if (query.getId() != null && stored == null) {
            throw new BusinessException("供应商配置不存在");
        }

        String providerKey = firstNonBlank(query.getProviderKey(), stored == null ? null : stored.getProviderKey());
        if (!StringUtils.hasText(providerKey)) {
            throw new BusinessException("供应商 Key 不能为空");
        }

        AiProviderCatalog.Preset preset = AiProviderCatalog.find(providerKey);
        String baseUrl = firstNonBlank(query.getBaseUrl(),
                stored == null ? null : stored.getBaseUrl(),
                preset == null ? null : preset.baseUrl());
        String apiKey = StringUtils.hasText(query.getApiKey())
                ? query.getApiKey()
                : (stored == null ? null : decrypt(stored.getApiKey()));

        ProviderModelsVO vo = new ProviderModelsVO();
        vo.setProviderKey(providerKey);

        // 自定义供应商（不在预设目录里）：按 OpenAI 惯例试 /v1/models
        String modelsPath = preset != null ? preset.modelsPath() : "/v1/models";
        AiProviderCatalog.ModelsAuth auth = preset != null ? preset.modelsAuth() : AiProviderCatalog.ModelsAuth.BEARER;
        boolean keyRequired = preset == null || preset.apiKeyRequired();

        if (!StringUtils.hasText(modelsPath)) {
            return fallback(vo, providerKey, "该供应商没有公开的模型列表接口，以下为内置候选，可直接手工输入模型名");
        }
        if (!StringUtils.hasText(baseUrl)) {
            return fallback(vo, providerKey, "未配置 Base URL，无法在线获取模型列表");
        }
        if (keyRequired && !StringUtils.hasText(apiKey)) {
            return fallback(vo, providerKey, "未配置 API Key，无法在线获取模型列表");
        }

        try {
            List<String> remote = fetchRemoteModels(normalizeUrl(baseUrl, modelsPath), apiKey, auth);
            if (remote.isEmpty()) {
                return fallback(vo, providerKey, "供应商返回的模型列表为空，以下为内置候选");
            }
            vo.setModels(remote);
            vo.setSource("remote");
            vo.setMessage("已从供应商获取 " + remote.size() + " 个模型");
            return vo;
        } catch (Exception e) {
            log.warn("Fetch models failed for {}: {}", providerKey, e.getMessage());
            return fallback(vo, providerKey, "在线获取失败(" + brief(e.getMessage()) + ")，以下为内置候选");
        }
    }

    private ProviderModelsVO fallback(ProviderModelsVO vo, String providerKey, String message) {
        vo.setModels(new ArrayList<>(AiProviderCatalog.fallbackModels(providerKey)));
        vo.setSource("fallback");
        vo.setMessage(message);
        return vo;
    }

    /**
     * 调供应商的 models 接口。兼容两种响应形态：
     * OpenAI / Anthropic / Ollama 的 {@code {data:[{id}]}}，以及 Gemini 原生的 {@code {models:[{name}]}}。
     */
    private List<String> fetchRemoteModels(String url, String apiKey, AiProviderCatalog.ModelsAuth auth) throws Exception {
        HttpHeaders headers = new HttpHeaders();
        switch (auth) {
            case X_API_KEY -> {
                headers.set("x-api-key", apiKey);
                headers.set("anthropic-version", "2023-06-01");
            }
            case BEARER -> headers.setBearerAuth(apiKey);
            case NONE -> {
                // 本地部署无需认证
            }
        }

        ResponseEntity<String> response = restTemplate.exchange(
                url, org.springframework.http.HttpMethod.GET, new HttpEntity<>(headers), String.class);
        if (!response.getStatusCode().is2xxSuccessful()) {
            throw new BusinessException("HTTP " + response.getStatusCode().value());
        }

        JsonNode root = objectMapper.readTree(response.getBody());
        JsonNode list = root.get("data");
        if (list == null || !list.isArray()) {
            list = root.get("models");
        }
        if (list == null || !list.isArray()) {
            return List.of();
        }

        Set<String> models = new LinkedHashSet<>();
        for (JsonNode node : list) {
            String id = node.hasNonNull("id") ? node.get("id").asText()
                    : (node.hasNonNull("name") ? node.get("name").asText() : null);
            if (!StringUtils.hasText(id)) {
                continue;
            }
            // Gemini 原生返回 "models/gemini-2.5-pro"，去掉前缀
            models.add(id.startsWith("models/") ? id.substring("models/".length()) : id);
        }
        return new ArrayList<>(models);
    }

    private String brief(String message) {
        if (!StringUtils.hasText(message)) {
            return "未知错误";
        }
        return message.length() > 80 ? message.substring(0, 80) + "..." : message;
    }

    private String firstNonBlank(String... values) {
        for (String value : values) {
            if (StringUtils.hasText(value)) {
                return value.trim();
            }
        }
        return null;
    }

    @Override
    public List<AiProviderPresetVO> listPresets() {
        return AiProviderCatalog.all().stream().map(p -> {
            AiProviderPresetVO vo = new AiProviderPresetVO();
            vo.setProviderKey(p.providerKey());
            vo.setProviderName(p.providerName());
            vo.setProviderType(p.providerType());
            vo.setBaseUrl(p.baseUrl());
            vo.setCompletionsPath(p.completionsPath());
            vo.setDefaultModel(p.defaultModel());
            vo.setFallbackModels(p.fallbackModels());
            vo.setSupportsModelListing(StringUtils.hasText(p.modelsPath()));
            vo.setApiKeyRequired(p.apiKeyRequired());
            vo.setRegion(p.region());
            vo.setSortOrder(p.sortOrder());
            return vo;
        }).collect(Collectors.toList());
    }

    private String normalizeUrl(String baseUrl, String path) {
        String b = baseUrl == null ? "" : baseUrl.trim();
        String p = path == null ? "" : path.trim();
        if (b.endsWith("/") && p.startsWith("/")) {
            return b.substring(0, b.length() - 1) + p;
        }
        if (!b.endsWith("/") && !p.startsWith("/")) {
            return b + "/" + p;
        }
        return b + p;
    }

    private AiProviderConfigVO toVO(AiProviderConfig e) {
        AiProviderConfigVO vo = new AiProviderConfigVO();
        vo.setId(e.getId());
        vo.setProviderKey(e.getProviderKey());
        vo.setProviderName(e.getProviderName());
        vo.setProviderType(e.getProviderType());
        vo.setBaseUrl(e.getBaseUrl());
        vo.setCompletionsPath(e.getCompletionsPath());
        vo.setModel(e.getModel());
        vo.setHasApiKey(StringUtils.hasText(e.getApiKey()));
        vo.setTemperature(e.getTemperature());
        vo.setMaxTokens(e.getMaxTokens());
        vo.setTimeoutSeconds(e.getTimeoutSeconds());
        vo.setIsDefault(e.getIsDefault() != null && e.getIsDefault() == 1);
        vo.setIsBuiltin(e.getIsBuiltin() != null && e.getIsBuiltin() == 1);
        vo.setEnabled(e.getEnabled() != null && e.getEnabled() == 1);
        vo.setRegion(e.getRegion());
        vo.setSortOrder(e.getSortOrder());
        return vo;
    }

    private String encrypt(String plain) {
        try {
            SecretKeySpec key = new SecretKeySpec(padKey(AES_KEY).getBytes(StandardCharsets.UTF_8), "AES");
            Cipher cipher = Cipher.getInstance("AES/ECB/PKCS5Padding");
            cipher.init(Cipher.ENCRYPT_MODE, key);
            return Base64.getEncoder().encodeToString(cipher.doFinal(plain.getBytes(StandardCharsets.UTF_8)));
        } catch (Exception ex) {
            throw new RuntimeException("API Key 加密失败", ex);
        }
    }

    String decrypt(String encrypted) {
        if (!StringUtils.hasText(encrypted)) return null;
        try {
            SecretKeySpec key = new SecretKeySpec(padKey(AES_KEY).getBytes(StandardCharsets.UTF_8), "AES");
            Cipher cipher = Cipher.getInstance("AES/ECB/PKCS5Padding");
            cipher.init(Cipher.DECRYPT_MODE, key);
            return new String(cipher.doFinal(Base64.getDecoder().decode(encrypted)), StandardCharsets.UTF_8);
        } catch (Exception ex) {
            log.warn("API Key 解密失败，可能已经是明文", ex);
            return encrypted;
        }
    }

    private String padKey(String key) {
        // AES-128 需要 16 字节密钥
        if (key.length() >= 16) return key.substring(0, 16);
        StringBuilder sb = new StringBuilder(key);
        while (sb.length() < 16) sb.append('0');
        return sb.toString();
    }
}
