package com.magicsqlai.service.impl;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.magicsqlai.service.RuntimeSettingsService;
import com.magicsqlai.vo.RuntimeJvmMemoryVO;
import com.magicsqlai.vo.RuntimeSettingsResponseVO;
import com.magicsqlai.vo.RuntimeSettingsVO;
import com.magicsqlai.vo.RuntimeSystemMemoryVO;
import lombok.extern.slf4j.Slf4j;
import org.springframework.stereotype.Service;

import java.io.IOException;
import java.lang.management.ManagementFactory;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.List;
import java.util.Map;

@Slf4j
@Service
public class RuntimeSettingsServiceImpl implements RuntimeSettingsService {

    private static final ObjectMapper MAPPER = new ObjectMapper();
    private static final String MODE_AUTO = "auto";
    private static final String MODE_PRESET = "preset";
    private static final String MODE_CUSTOM = "custom";
    private static final int MIN_HEAP_MB = 512;
    private static final int MAX_RECOMMENDED_HEAP_MB = 32768;
    private static final List<Integer> BACKEND_HEAP_PRESETS_MB = List.of(1024, 2048, 4096, 6144, 8192);

    private final Path userDataDir;
    private final Path runtimeSettingsPath;
    private final RuntimeSettingsVO activeSettings;

    public RuntimeSettingsServiceImpl() {
        this(resolveUserDataDir(System.getenv(), Path.of(System.getProperty("user.home"))));
    }

    static Path resolveUserDataDir(Map<String, String> environment, Path homeDir) {
        String explicitHome = nonBlank(environment.get("MAGIC_SQL_AI_HOME"));
        if (explicitHome != null) {
            return Path.of(explicitHome).normalize();
        }

        String privateRoot = nonBlank(environment.get("MAGIC_DB_PRIVATE_ROOT"));
        if (privateRoot != null) {
            return Path.of(privateRoot).resolve(Path.of("runtime", "electron-home")).normalize();
        }

        return homeDir.resolve(".magic-sql-ai").normalize();
    }

    private static String nonBlank(String value) {
        return value == null || value.isBlank() ? null : value.trim();
    }

    RuntimeSettingsServiceImpl(Path userDataDir) {
        this.userDataDir = userDataDir;
        this.runtimeSettingsPath = userDataDir.resolve("runtime-settings.json");
        this.activeSettings = readRuntimeSettings();
    }

    @Override
    public RuntimeSettingsResponseVO getSettings() {
        return buildResponse(readRuntimeSettings());
    }

    @Override
    public RuntimeSettingsResponseVO saveSettings(RuntimeSettingsVO settings) {
        RuntimeSettingsVO normalized = normalizeRuntimeSettings(settings);
        try {
            Files.createDirectories(userDataDir);
            MAPPER.writerWithDefaultPrettyPrinter().writeValue(runtimeSettingsPath.toFile(), normalized);
        } catch (IOException e) {
            throw new IllegalStateException("failed to save runtime settings: " + e.getMessage(), e);
        }
        return buildResponse(normalized);
    }

    private RuntimeSettingsResponseVO buildResponse(RuntimeSettingsVO savedSettings) {
        RuntimeSettingsResponseVO response = new RuntimeSettingsResponseVO();
        response.setSettings(copySettings(savedSettings));
        response.setActiveSettings(copySettings(activeSettings));
        response.setSystem(getSystemMemoryInfo());
        response.setJvm(getJvmMemoryInfo());
        return response;
    }

    private RuntimeSettingsVO readRuntimeSettings() {
        if (!Files.exists(runtimeSettingsPath)) {
            return defaultRuntimeSettings();
        }
        try {
            RuntimeSettingsVO raw = MAPPER.readValue(runtimeSettingsPath.toFile(), RuntimeSettingsVO.class);
            return normalizeRuntimeSettingsForRead(raw);
        } catch (Exception e) {
            log.warn("[runtime] failed to read runtime settings: {}", e.getMessage());
            return defaultRuntimeSettings();
        }
    }

    private RuntimeSettingsVO normalizeRuntimeSettingsForRead(RuntimeSettingsVO input) {
        if (input == null) {
            return defaultRuntimeSettings();
        }
        String mode = input.getBackendMaxHeapMode();
        if (mode == null || mode.isBlank()) {
            return defaultRuntimeSettings();
        }
        mode = mode.trim().toLowerCase();

        Integer heapMb = normalizeHeapMb(input.getBackendMaxHeapMb());

        if (MODE_PRESET.equals(mode) && heapMb != null && BACKEND_HEAP_PRESETS_MB.contains(heapMb)) {
            return settings(MODE_PRESET, heapMb);
        }
        if (MODE_CUSTOM.equals(mode) && heapMb != null) {
            return settings(MODE_CUSTOM, heapMb);
        }
        if (MODE_AUTO.equals(mode)) {
            return settings(MODE_AUTO, null);
        }
        return defaultRuntimeSettings();
    }

    private RuntimeSettingsVO normalizeRuntimeSettings(RuntimeSettingsVO input) {
        if (input == null) {
            throw new IllegalArgumentException("运行时设置不能为 null");
        }
        String mode = input.getBackendMaxHeapMode();
        if (mode == null || mode.isBlank()) {
            throw new IllegalArgumentException("backendMaxHeapMode 不能为空");
        }
        mode = mode.trim().toLowerCase();

        Integer heapMb = normalizeHeapMb(input.getBackendMaxHeapMb());

        if (MODE_PRESET.equals(mode)) {
            if (heapMb == null) {
                throw new IllegalArgumentException("preset 模式需要指定有效的 backendMaxHeapMb");
            }
            if (!BACKEND_HEAP_PRESETS_MB.contains(heapMb)) {
                throw new IllegalArgumentException(
                    String.format("preset 模式的堆内存必须是预设值之一：%s，实际值：%d MB",
                        BACKEND_HEAP_PRESETS_MB, heapMb));
            }
            return settings(MODE_PRESET, heapMb);
        }

        if (MODE_CUSTOM.equals(mode)) {
            if (heapMb == null) {
                throw new IllegalArgumentException(
                    String.format("custom 模式的堆内存必须在 %d MB 到 %d MB 之间",
                        MIN_HEAP_MB, getSystemMemoryInfo().getMaxRecommendedHeapMb()));
            }
            return settings(MODE_CUSTOM, heapMb);
        }

        if (MODE_AUTO.equals(mode)) {
            return settings(MODE_AUTO, null);
        }

        throw new IllegalArgumentException(
            String.format("backendMaxHeapMode 必须是 auto、preset 或 custom 之一，实际值：%s", mode));
    }

    private Integer normalizeHeapMb(Integer value) {
        if (value == null) {
            return null;
        }
        int maxRecommendedHeapMb = getSystemMemoryInfo().getMaxRecommendedHeapMb();
        if (value < MIN_HEAP_MB || value > maxRecommendedHeapMb) {
            return null;
        }
        return value;
    }

    private RuntimeSettingsVO defaultRuntimeSettings() {
        return settings(MODE_AUTO, null);
    }

    private RuntimeSettingsVO settings(String mode, Integer heapMb) {
        RuntimeSettingsVO settings = new RuntimeSettingsVO();
        settings.setBackendMaxHeapMode(mode);
        settings.setBackendMaxHeapMb(heapMb);
        return settings;
    }

    private RuntimeSettingsVO copySettings(RuntimeSettingsVO source) {
        if (source == null) {
            return null;
        }
        return settings(source.getBackendMaxHeapMode(), source.getBackendMaxHeapMb());
    }

    private RuntimeSystemMemoryVO getSystemMemoryInfo() {
        int totalMemoryMb = detectTotalPhysicalMemoryMb();
        if (totalMemoryMb <= 0) {
            totalMemoryMb = Math.max(2048, getJvmMemoryInfo().getHeapMaxMb() * 4);
        }

        RuntimeSystemMemoryVO system = new RuntimeSystemMemoryVO();
        system.setTotalMemoryMb(totalMemoryMb);
        system.setDefaultJvmMaxHeapMb((int) Math.floor(totalMemoryMb * 0.25d));
        system.setMaxRecommendedHeapMb(Math.max(MIN_HEAP_MB,
                Math.min(MAX_RECOMMENDED_HEAP_MB, (int) Math.floor(totalMemoryMb * 0.75d))));
        system.setPresetsMb(BACKEND_HEAP_PRESETS_MB);
        return system;
    }

    private RuntimeJvmMemoryVO getJvmMemoryInfo() {
        Runtime runtime = Runtime.getRuntime();
        RuntimeJvmMemoryVO jvm = new RuntimeJvmMemoryVO();
        jvm.setHeapCommittedMb(bytesToMb(runtime.totalMemory()));
        jvm.setHeapUsedMb(bytesToMb(runtime.totalMemory() - runtime.freeMemory()));
        jvm.setHeapMaxMb(bytesToMb(runtime.maxMemory()));
        return jvm;
    }

    @SuppressWarnings("deprecation")
    private int detectTotalPhysicalMemoryMb() {
        java.lang.management.OperatingSystemMXBean osBean = ManagementFactory.getOperatingSystemMXBean();
        if (osBean instanceof com.sun.management.OperatingSystemMXBean sunOsBean) {
            return bytesToMb(sunOsBean.getTotalPhysicalMemorySize());
        }
        return 0;
    }

    private int bytesToMb(long bytes) {
        if (bytes <= 0) {
            return 0;
        }
        return (int) Math.round(bytes / 1024d / 1024d);
    }
}
