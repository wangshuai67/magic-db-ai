package com.magicsqlai.service.impl;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.magicsqlai.dto.DriverDownloadConfigDTO;
import com.magicsqlai.service.DriverDownloadConfigService;
import com.magicsqlai.service.UserSettingService;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;
import org.mockito.ArgumentCaptor;

import java.nio.file.Path;
import java.util.List;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

class DriverDownloadConfigServiceImplTest {

    @TempDir
    Path tempDir;

    @Test
    void defaultsToChinaAndPersistsOnlyModeAndValidatedCustomUrl() throws Exception {
        UserSettingService settings = mock(UserSettingService.class);
        when(settings.get(DriverDownloadConfigServiceImpl.SETTING_KEY)).thenReturn("{}");
        DriverDownloadConfigServiceImpl service = service(settings);

        DriverDownloadConfigDTO current = service.getConfig();
        assertEquals(DriverDownloadConfigDTO.Mode.CHINA, current.getMode());
        assertEquals(List.of(
                "https://cnb.example.invalid/maven",
                "https://maven.aliyun.com/repository/public",
                "https://repo.maven.apache.org/maven2"), current.getResolvedRepositories());
        assertEquals(tempDir.toAbsolutePath().normalize().toString(), current.getStorageDirectory());

        service.saveConfig(new DriverDownloadConfigDTO(
                DriverDownloadConfigDTO.Mode.CUSTOM,
                "https://packages.example.invalid/maven/",
                List.of("https://ignored.example.invalid"),
                "ignored"));

        ArgumentCaptor<String> json = ArgumentCaptor.forClass(String.class);
        verify(settings).save(eq(DriverDownloadConfigServiceImpl.SETTING_KEY), json.capture());
        DriverDownloadConfigDTO stored = new ObjectMapper().readValue(json.getValue(), DriverDownloadConfigDTO.class);
        assertEquals(DriverDownloadConfigDTO.Mode.CUSTOM, stored.getMode());
        assertEquals("https://packages.example.invalid/maven", stored.getCustomUrl());
        assertFalse(json.getValue().contains("resolvedRepositories"));
        assertFalse(json.getValue().contains("storageDirectory"));
    }

    @Test
    void blankCnbUrlSkipsCnbAndKeepsPublicFallbacks() {
        UserSettingService settings = mock(UserSettingService.class);
        when(settings.get(DriverDownloadConfigServiceImpl.SETTING_KEY)).thenReturn("{}");
        DriverDownloadConfigServiceImpl service = new DriverDownloadConfigServiceImpl(
                settings, new ObjectMapper(), tempDir.toString(), "",
                "https://maven.aliyun.com/repository/public",
                "https://repo.maven.apache.org/maven2", "");

        assertEquals(List.of("aliyun-public", "maven-central"),
                service.resolvedRepositories().stream()
                        .map(DriverDownloadConfigService.Repository::id).toList());
        assertEquals(List.of(
                        "https://maven.aliyun.com/repository/public",
                        "https://repo.maven.apache.org/maven2"),
                service.getConfig().getResolvedRepositories());
    }

    @Test
    void resolvesEveryModeDynamicallyAndDeduplicatesUrlsInOrder() {
        UserSettingService settings = mock(UserSettingService.class);
        DriverDownloadConfigServiceImpl service = new DriverDownloadConfigServiceImpl(
                settings, new ObjectMapper(), tempDir.toString(),
                "https://maven.aliyun.com/repository/public/",
                "https://maven.aliyun.com/repository/public",
                "https://repo.maven.apache.org/maven2", "");

        when(settings.get(DriverDownloadConfigServiceImpl.SETTING_KEY))
                .thenReturn("{\"mode\":\"INTERNATIONAL\"}")
                .thenReturn("{\"mode\":\"CUSTOM\",\"customUrl\":\"https://repo.maven.apache.org/maven2/\"}");

        assertEquals(List.of("maven-central", "cnb-curated"),
                service.resolvedRepositories().stream().map(DriverDownloadConfigService.Repository::id).toList());
        assertEquals(List.of("custom", "cnb-curated"),
                service.resolvedRepositories().stream().map(DriverDownloadConfigService.Repository::id).toList());
    }

    @Test
    void systemRepositoriesRejectNonHttpsAndCredentialBearingUrlsBeforeExposure() {
        UserSettingService settings = mock(UserSettingService.class);

        for (String invalidCnb : List.of(
                "http://cnb.example.invalid/maven",
                "https://user:secret@cnb.example.invalid/maven",
                "https://cnb.example.invalid/maven?token=secret")) {
            IllegalArgumentException error = assertThrows(IllegalArgumentException.class,
                    () -> new DriverDownloadConfigServiceImpl(
                            settings, new ObjectMapper(), tempDir.toString(), invalidCnb,
                            "https://maven.aliyun.com/repository/public",
                            "https://repo.maven.apache.org/maven2", ""));
            assertEquals("系统驱动下载源配置无效", error.getMessage());
            assertFalse(error.getMessage().contains("secret"));
        }
    }

    @Test
    void customModeRejectsNonHttpsCredentialsQueryAndFragmentWithoutEchoingSecrets() {
        UserSettingService settings = mock(UserSettingService.class);
        DriverDownloadConfigServiceImpl service = service(settings);
        List<String> invalid = List.of(
                "http://packages.example.invalid/maven",
                "https://user:test-fixture-credential@packages.example.invalid/maven",
                "https://packages.example.invalid/maven?token=test-fixture-credential",
                "https://packages.example.invalid/maven#test-fixture-credential");

        for (String url : invalid) {
            IllegalArgumentException error = assertThrows(IllegalArgumentException.class,
                    () -> service.saveConfig(new DriverDownloadConfigDTO(
                            DriverDownloadConfigDTO.Mode.CUSTOM, url, null, null)));
            assertFalse(error.getMessage().contains("test-fixture-credential"));
            assertFalse(error.getMessage().contains("token="));
        }
    }

    private DriverDownloadConfigServiceImpl service(UserSettingService settings) {
        return new DriverDownloadConfigServiceImpl(
                settings, new ObjectMapper(), tempDir.toString(),
                "https://cnb.example.invalid/maven",
                "https://maven.aliyun.com/repository/public",
                "https://repo.maven.apache.org/maven2", "");
    }
}
