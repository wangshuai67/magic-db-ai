package com.magicsqlai.service.impl;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.magicsqlai.dto.DriverDownloadConfigDTO;
import com.magicsqlai.service.DriverDownloadConfigService;
import com.magicsqlai.service.UserSettingService;
import lombok.extern.slf4j.Slf4j;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Service;

import java.net.URI;
import java.nio.file.Path;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;

@Slf4j
@Service
public class DriverDownloadConfigServiceImpl implements DriverDownloadConfigService {

    static final String SETTING_KEY = "driver.download.config";
    private static final String DEFAULT_ALIYUN = "https://maven.aliyun.com/repository/public";
    private static final String DEFAULT_CENTRAL = "https://repo.maven.apache.org/maven2";

    private final UserSettingService userSettingService;
    private final ObjectMapper objectMapper;
    private final Path storageDirectory;
    private final Repository cnb;
    private final Repository aliyun;
    private final Repository central;

    @Autowired
    public DriverDownloadConfigServiceImpl(
            UserSettingService userSettingService,
            ObjectMapper objectMapper,
            @Value("${app.drivers.dir:./drivers}") String driversDir,
            @Value("${app.drivers.repositories.cnb-url:}") String cnbUrl,
            @Value("${app.drivers.repositories.aliyun-url:}") String aliyunUrl,
            @Value("${app.drivers.repositories.central-url:}") String centralUrl,
            @Value("${app.drivers.maven-repositories:https://repo1.maven.org/maven2,https://maven.aliyun.com/repository/public}") String legacyRepositories) {
        this.userSettingService = userSettingService;
        this.objectMapper = objectMapper;
        this.storageDirectory = Path.of(driversDir).toAbsolutePath().normalize();
        this.cnb = repository("cnb-curated", cnbUrl);
        this.aliyun = repository("aliyun-public", firstNonBlank(aliyunUrl,
                recognizedLegacyRepository(legacyRepositories, true), DEFAULT_ALIYUN));
        this.central = repository("maven-central", firstNonBlank(centralUrl,
                recognizedLegacyRepository(legacyRepositories, false), DEFAULT_CENTRAL));
    }

    @Override
    public DriverDownloadConfigDTO getConfig() {
        StoredConfig stored = current();
        List<Repository> repositories = resolve(stored.mode(), stored.customUrl());
        return new DriverDownloadConfigDTO(stored.mode(), stored.customUrl(),
                repositories.stream().map(Repository::url).toList(), storageDirectory.toString());
    }

    @Override
    public DriverDownloadConfigDTO saveConfig(DriverDownloadConfigDTO config) {
        StoredConfig stored = validate(config);
        try {
            userSettingService.save(SETTING_KEY, objectMapper.writeValueAsString(stored));
        } catch (Exception e) {
            throw new RuntimeException("保存驱动下载源配置失败", e);
        }
        List<Repository> repositories = resolve(stored.mode(), stored.customUrl());
        return new DriverDownloadConfigDTO(stored.mode(), stored.customUrl(),
                repositories.stream().map(Repository::url).toList(), storageDirectory.toString());
    }

    @Override
    public List<Repository> resolvedRepositories() {
        StoredConfig stored = current();
        return resolve(stored.mode(), stored.customUrl());
    }

    private StoredConfig current() {
        try {
            String json = userSettingService.get(SETTING_KEY);
            if (json == null || json.isBlank() || "{}".equals(json.trim())) {
                return new StoredConfig(DriverDownloadConfigDTO.Mode.CHINA, null);
            }
            StoredConfig stored = objectMapper.readValue(json, StoredConfig.class);
            if (stored == null || stored.mode() == null) {
                return new StoredConfig(DriverDownloadConfigDTO.Mode.CHINA, null);
            }
            return validate(new DriverDownloadConfigDTO(stored.mode(), stored.customUrl(), null, null));
        } catch (Exception e) {
            log.warn("Stored driver download config is invalid, using CHINA mode");
            return new StoredConfig(DriverDownloadConfigDTO.Mode.CHINA, null);
        }
    }

    private StoredConfig validate(DriverDownloadConfigDTO config) {
        if (config == null || config.getMode() == null) {
            throw new IllegalArgumentException("驱动下载源模式不能为空");
        }
        if (config.getMode() != DriverDownloadConfigDTO.Mode.CUSTOM) {
            return new StoredConfig(config.getMode(), null);
        }
        String customUrl = validateCustomUrl(config.getCustomUrl());
        return new StoredConfig(config.getMode(), customUrl);
    }

    private List<Repository> resolve(DriverDownloadConfigDTO.Mode mode, String customUrl) {
        List<Repository> ordered = new ArrayList<>();
        switch (mode) {
            case CHINA -> addAll(ordered, cnb, aliyun, central);
            case INTERNATIONAL -> addAll(ordered, central, cnb, aliyun);
            case CUSTOM -> addAll(ordered, new Repository("custom", validateCustomUrl(customUrl)), cnb, aliyun, central);
        }
        LinkedHashMap<String, Repository> unique = new LinkedHashMap<>();
        for (Repository repository : ordered) {
            if (repository != null && repository.url() != null && !repository.url().isBlank()) {
                unique.putIfAbsent(repository.url().toLowerCase(Locale.ROOT), repository);
            }
        }
        return List.copyOf(unique.values());
    }

    private static void addAll(List<Repository> repositories, Repository... candidates) {
        for (Repository candidate : candidates) {
            if (candidate != null) {
                repositories.add(candidate);
            }
        }
    }

    private static Repository repository(String id, String url) {
        if (url == null || url.isBlank()) {
            return null;
        }
        return new Repository(id, validateRepositoryUrl(url, "系统驱动下载源配置无效"));
    }

    private static String validateCustomUrl(String value) {
        if (value == null || value.isBlank()) {
            throw new IllegalArgumentException("CUSTOM 模式必须配置自定义下载源 URL");
        }
        return validateRepositoryUrl(value, "自定义下载源必须使用 HTTPS，且不得包含凭据、查询或片段");
    }

    private static String validateRepositoryUrl(String value, String errorMessage) {
        final URI uri;
        try {
            uri = URI.create(value.trim());
        } catch (IllegalArgumentException e) {
            throw new IllegalArgumentException(errorMessage);
        }
        if (!"https".equalsIgnoreCase(uri.getScheme()) || uri.getHost() == null || uri.getHost().isBlank()
                || uri.getRawUserInfo() != null || uri.getRawQuery() != null || uri.getRawFragment() != null) {
            throw new IllegalArgumentException(errorMessage);
        }
        return stripTrailingSlash(uri.toASCIIString());
    }

    private static String stripTrailingSlash(String value) {
        String result = value;
        while (result.endsWith("/") && result.length() > "https://x".length()) {
            result = result.substring(0, result.length() - 1);
        }
        return result;
    }

    private static String recognizedLegacyRepository(String repositories, boolean aliyun) {
        if (repositories == null || repositories.isBlank()) {
            return null;
        }
        for (String value : repositories.split(",")) {
            String candidate = value.trim();
            try {
                URI uri = URI.create(candidate);
                String host = uri.getHost() == null ? "" : uri.getHost().toLowerCase(Locale.ROOT);
                if (aliyun && "maven.aliyun.com".equals(host)) {
                    return candidate;
                }
                if (!aliyun && "repo.maven.apache.org".equals(host)) {
                    return candidate;
                }
                if (!aliyun && "repo1.maven.org".equals(host)) {
                    return DEFAULT_CENTRAL;
                }
            } catch (IllegalArgumentException ignored) {
            }
        }
        return null;
    }

    private static String firstNonBlank(String preferred, String compatible, String fallback) {
        if (preferred != null && !preferred.isBlank()) {
            return preferred;
        }
        return compatible == null || compatible.isBlank() ? fallback : compatible;
    }

    private record StoredConfig(DriverDownloadConfigDTO.Mode mode, String customUrl) {
    }
}
