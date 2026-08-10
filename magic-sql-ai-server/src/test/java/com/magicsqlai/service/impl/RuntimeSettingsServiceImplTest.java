package com.magicsqlai.service.impl;

import com.magicsqlai.vo.RuntimeSettingsResponseVO;
import com.magicsqlai.vo.RuntimeSettingsVO;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.CleanupMode;
import org.junit.jupiter.api.io.TempDir;

import java.io.IOException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.Map;

import static org.junit.jupiter.api.Assertions.*;

/**
 * RuntimeSettingsServiceImpl 单元测试
 *
 * 覆盖：
 * - mode 大小写不敏感、trim
 * - preset/custom/auto 边界校验
 * - 非法输入抛出 IllegalArgumentException（不静默降级）
 * - 文件读取降级逻辑
 */
class RuntimeSettingsServiceImplTest {

    @TempDir(cleanup = CleanupMode.ALWAYS)
    Path tempDir;

    private RuntimeSettingsServiceImpl service;

    @BeforeEach
    void setUp() {
        service = new RuntimeSettingsServiceImpl(tempDir);
    }

    @Test
    void saveSettings_大写_CUSTOM_应规范化为小写_custom() {
        RuntimeSettingsVO input = new RuntimeSettingsVO();
        input.setBackendMaxHeapMode("CUSTOM");
        input.setBackendMaxHeapMb(2048);

        RuntimeSettingsResponseVO response = service.saveSettings(input);

        assertEquals("custom", response.getSettings().getBackendMaxHeapMode());
        assertEquals(2048, response.getSettings().getBackendMaxHeapMb());
    }

    @Test
    void saveSettings_mode前后空格应被trim() {
        RuntimeSettingsVO input = new RuntimeSettingsVO();
        input.setBackendMaxHeapMode("  preset  ");
        input.setBackendMaxHeapMb(4096);

        RuntimeSettingsResponseVO response = service.saveSettings(input);

        assertEquals("preset", response.getSettings().getBackendMaxHeapMode());
    }

    @Test
    void saveSettings_preset模式堆内存不在预设列表中应报错() {
        RuntimeSettingsVO input = new RuntimeSettingsVO();
        input.setBackendMaxHeapMode("preset");
        input.setBackendMaxHeapMb(3000); // 不在 [1024, 2048, 4096, 6144, 8192] 中

        IllegalArgumentException ex = assertThrows(IllegalArgumentException.class,
            () -> service.saveSettings(input));

        assertTrue(ex.getMessage().contains("preset 模式的堆内存必须是预设值之一"));
        assertTrue(ex.getMessage().contains("3000"));
    }

    @Test
    void saveSettings_preset模式缺少堆内存应报错() {
        RuntimeSettingsVO input = new RuntimeSettingsVO();
        input.setBackendMaxHeapMode("preset");
        input.setBackendMaxHeapMb(null);

        IllegalArgumentException ex = assertThrows(IllegalArgumentException.class,
            () -> service.saveSettings(input));

        assertTrue(ex.getMessage().contains("preset 模式需要指定有效的 backendMaxHeapMb"));
    }

    @Test
    void saveSettings_custom模式堆内存小于512MB应报错() {
        RuntimeSettingsVO input = new RuntimeSettingsVO();
        input.setBackendMaxHeapMode("custom");
        input.setBackendMaxHeapMb(256);

        IllegalArgumentException ex = assertThrows(IllegalArgumentException.class,
            () -> service.saveSettings(input));

        assertTrue(ex.getMessage().contains("custom 模式的堆内存必须在"));
        assertTrue(ex.getMessage().contains("512 MB"));
    }

    @Test
    void saveSettings_custom模式缺少堆内存应报错() {
        RuntimeSettingsVO input = new RuntimeSettingsVO();
        input.setBackendMaxHeapMode("custom");
        input.setBackendMaxHeapMb(null);

        IllegalArgumentException ex = assertThrows(IllegalArgumentException.class,
            () -> service.saveSettings(input));

        assertTrue(ex.getMessage().contains("custom 模式的堆内存必须在"));
    }

    @Test
    void saveSettings_未知mode应报错() {
        RuntimeSettingsVO input = new RuntimeSettingsVO();
        input.setBackendMaxHeapMode("unknown");
        input.setBackendMaxHeapMb(2048);

        IllegalArgumentException ex = assertThrows(IllegalArgumentException.class,
            () -> service.saveSettings(input));

        assertTrue(ex.getMessage().contains("backendMaxHeapMode 必须是 auto、preset 或 custom 之一"));
        assertTrue(ex.getMessage().contains("unknown"));
    }

    @Test
    void saveSettings_mode为null应报错() {
        RuntimeSettingsVO input = new RuntimeSettingsVO();
        input.setBackendMaxHeapMode(null);
        input.setBackendMaxHeapMb(2048);

        IllegalArgumentException ex = assertThrows(IllegalArgumentException.class,
            () -> service.saveSettings(input));

        assertTrue(ex.getMessage().contains("backendMaxHeapMode 不能为空"));
    }

    @Test
    void saveSettings_mode为空字符串应报错() {
        RuntimeSettingsVO input = new RuntimeSettingsVO();
        input.setBackendMaxHeapMode("  ");
        input.setBackendMaxHeapMb(2048);

        IllegalArgumentException ex = assertThrows(IllegalArgumentException.class,
            () -> service.saveSettings(input));

        assertTrue(ex.getMessage().contains("backendMaxHeapMode 不能为空"));
    }

    @Test
    void saveSettings_input为null应报错() {
        IllegalArgumentException ex = assertThrows(IllegalArgumentException.class,
            () -> service.saveSettings(null));

        assertTrue(ex.getMessage().contains("运行时设置不能为 null"));
    }

    @Test
    void saveSettings_auto模式不需要堆内存() {
        RuntimeSettingsVO input = new RuntimeSettingsVO();
        input.setBackendMaxHeapMode("auto");
        input.setBackendMaxHeapMb(null);

        assertSavedAndPersisted(input, "auto", null);
    }

    @Test
    void saveSettings_合法preset配置应成功() {
        RuntimeSettingsVO input = new RuntimeSettingsVO();
        input.setBackendMaxHeapMode("preset");
        input.setBackendMaxHeapMb(4096);

        assertSavedAndPersisted(input, "preset", 4096);
    }

    @Test
    void saveSettings_合法custom配置应成功() {
        RuntimeSettingsVO input = new RuntimeSettingsVO();
        input.setBackendMaxHeapMode("custom");
        input.setBackendMaxHeapMb(2048);

        assertSavedAndPersisted(input, "custom", 2048);
    }

    @Test
    void getSettings_文件不存在时应返回auto默认值() {
        RuntimeSettingsResponseVO response = service.getSettings();

        assertEquals("auto", response.getSettings().getBackendMaxHeapMode());
        assertNull(response.getSettings().getBackendMaxHeapMb());
    }

    @Test
    void getSettings_读取已保存的配置() {
        RuntimeSettingsVO input = new RuntimeSettingsVO();
        input.setBackendMaxHeapMode("preset");
        input.setBackendMaxHeapMb(2048);
        service.saveSettings(input);

        RuntimeSettingsResponseVO response = new RuntimeSettingsServiceImpl(tempDir).getSettings();

        assertEquals("preset", response.getSettings().getBackendMaxHeapMode());
        assertEquals(2048, response.getSettings().getBackendMaxHeapMb());
    }

    @Test
    void readRuntimeSettings_文件损坏时应降级到auto() throws IOException {
        Path settingsFile = tempDir.resolve("runtime-settings.json");
        Files.writeString(settingsFile, "{ invalid json }");

        RuntimeSettingsResponseVO response = new RuntimeSettingsServiceImpl(tempDir).getSettings();

        assertEquals("auto", response.getSettings().getBackendMaxHeapMode());
        assertNull(response.getSettings().getBackendMaxHeapMb());
    }

    @Test
    void readRuntimeSettings_文件包含大写mode时应规范化() throws IOException {
        Path settingsFile = tempDir.resolve("runtime-settings.json");
        Files.writeString(settingsFile, "{\"backendMaxHeapMode\":\"PRESET\",\"backendMaxHeapMb\":4096}");

        RuntimeSettingsResponseVO response = new RuntimeSettingsServiceImpl(tempDir).getSettings();

        assertEquals("preset", response.getSettings().getBackendMaxHeapMode());
        assertEquals(4096, response.getSettings().getBackendMaxHeapMb());
    }

    @Test
    void resolveUserDataDir_专用HOME优先于私有根目录() {
        Path explicitHome = tempDir.resolve("explicit-home");

        Path resolved = RuntimeSettingsServiceImpl.resolveUserDataDir(
            Map.of(
                "MAGIC_SQL_AI_HOME", explicitHome.toString(),
                "MAGIC_DB_PRIVATE_ROOT", tempDir.resolve("private").toString()
            ),
            tempDir.resolve("home")
        );

        assertEquals(explicitHome, resolved);
    }

    @Test
    void resolveUserDataDir_私有根目录映射到runtimeElectronHome() {
        Path privateRoot = tempDir.resolve("private");

        Path resolved = RuntimeSettingsServiceImpl.resolveUserDataDir(
            Map.of("MAGIC_DB_PRIVATE_ROOT", privateRoot.toString()),
            tempDir.resolve("home")
        );

        assertEquals(privateRoot.resolve("runtime/electron-home"), resolved);
    }

    @Test
    void resolveUserDataDir_无环境变量保持用户目录默认值() {
        Path home = tempDir.resolve("home");

        assertEquals(home.resolve(".magic-sql-ai"),
            RuntimeSettingsServiceImpl.resolveUserDataDir(Map.of(), home));
    }

    private void assertSavedAndPersisted(RuntimeSettingsVO input, String expectedMode, Integer expectedHeapMb) {
        RuntimeSettingsResponseVO saved = service.saveSettings(input);
        assertEquals(expectedMode, saved.getSettings().getBackendMaxHeapMode());
        assertEquals(expectedHeapMb, saved.getSettings().getBackendMaxHeapMb());

        RuntimeSettingsResponseVO persisted = new RuntimeSettingsServiceImpl(tempDir).getSettings();
        assertEquals(expectedMode, persisted.getSettings().getBackendMaxHeapMode());
        assertEquals(expectedHeapMb, persisted.getSettings().getBackendMaxHeapMb());
    }
}
