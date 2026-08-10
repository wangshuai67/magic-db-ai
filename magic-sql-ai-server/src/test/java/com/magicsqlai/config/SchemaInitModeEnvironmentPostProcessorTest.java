package com.magicsqlai.config;

import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;
import org.springframework.boot.env.EnvironmentPostProcessor;
import org.springframework.core.io.support.SpringFactoriesLoader;
import org.springframework.mock.env.MockEnvironment;

import java.nio.file.Files;
import java.nio.file.Path;
import java.util.List;

import static org.assertj.core.api.Assertions.assertThat;

class SchemaInitModeEnvironmentPostProcessorTest {

    @Test
    void isRegisteredAsEnvironmentPostProcessorViaSpringFactories() {
        List<String> names = SpringFactoriesLoader
                .loadFactoryNames(EnvironmentPostProcessor.class, getClass().getClassLoader());
        assertThat(names).contains(SchemaInitModeEnvironmentPostProcessor.class.getName());
    }

    private final SchemaInitModeEnvironmentPostProcessor processor =
            new SchemaInitModeEnvironmentPostProcessor();

    private String h2Url(Path dataDir) {
        return "jdbc:h2:file:" + dataDir.resolve("magic-sql-ai") + ";MODE=MYSQL";
    }

    /** 同时准备标记 + H2 库文件（.mv.db），模拟正常"已初始化"状态。 */
    private void writeMarkerAndDb(Path dataDir) throws Exception {
        Files.writeString(dataDir.resolve(SchemaBootstrapMarker.markerFileName()), "x");
        Files.writeString(dataDir.resolve("magic-sql-ai.mv.db"), "db");
    }

    @Test
    void overridesInitModeToNeverWhenMarkerAndDbFileExistUnderElectronProfile(@TempDir Path dataDir) throws Exception {
        writeMarkerAndDb(dataDir);

        MockEnvironment env = new MockEnvironment();
        env.setActiveProfiles("electron");
        env.setProperty("spring.datasource.url", h2Url(dataDir));

        processor.postProcessEnvironment(env, null);

        assertThat(env.getProperty("spring.sql.init.mode")).isEqualTo("never");
    }

    @Test
    void doesNotSkipWhenMarkerExistsButDbFileMissing(@TempDir Path dataDir) throws Exception {
        // P1-2 回归：删库但标记残留 → 必须重跑初始化，不能跳过
        Files.writeString(dataDir.resolve(SchemaBootstrapMarker.markerFileName()), "x");
        // 故意不创建 magic-sql-ai.mv.db

        MockEnvironment env = new MockEnvironment();
        env.setActiveProfiles("electron");
        env.setProperty("spring.datasource.url", h2Url(dataDir));
        env.setProperty("spring.sql.init.mode", "always");

        processor.postProcessEnvironment(env, null);

        assertThat(env.getProperty("spring.sql.init.mode")).isEqualTo("always");
    }

    @Test
    void oldVersionMarkerForcesUpgradeEvenWhenDatabaseFileExists(@TempDir Path dataDir) throws Exception {
        Files.writeString(dataDir.resolve(SchemaBootstrapMarker.markerFileName(1)), "old");
        Files.writeString(dataDir.resolve("magic-sql-ai.mv.db"), "db");

        MockEnvironment env = new MockEnvironment();
        env.setActiveProfiles("electron");
        env.setProperty("spring.datasource.url", h2Url(dataDir));
        env.setProperty("spring.sql.init.mode", "always");

        processor.postProcessEnvironment(env, null);

        assertThat(env.getProperty("spring.sql.init.mode")).isEqualTo("always");
    }

    @Test
    void doesNotOverrideWhenMarkerMissing(@TempDir Path dataDir) {
        MockEnvironment env = new MockEnvironment();
        env.setActiveProfiles("electron");
        env.setProperty("spring.datasource.url", h2Url(dataDir));
        env.setProperty("spring.sql.init.mode", "always");

        processor.postProcessEnvironment(env, null);

        // 标记不存在，保持原值 always
        assertThat(env.getProperty("spring.sql.init.mode")).isEqualTo("always");
    }

    @Test
    void isNoOpWhenElectronProfileInactive(@TempDir Path dataDir) throws Exception {
        // 即使标记存在，非 electron profile 也不干预
        Files.writeString(dataDir.resolve(SchemaBootstrapMarker.markerFileName()), "x");

        MockEnvironment env = new MockEnvironment();
        env.setActiveProfiles("dev");
        env.setProperty("spring.datasource.url", h2Url(dataDir));
        env.setProperty("spring.sql.init.mode", "always");

        processor.postProcessEnvironment(env, null);

        assertThat(env.getProperty("spring.sql.init.mode")).isEqualTo("always");
    }

    @Test
    void detectsElectronProfileFromProfilesActiveProperty(@TempDir Path dataDir) throws Exception {
        writeMarkerAndDb(dataDir);

        MockEnvironment env = new MockEnvironment();
        // 不用 setActiveProfiles，改走 spring.profiles.active 属性兜底路径
        env.setProperty("spring.profiles.active", "electron");
        env.setProperty("spring.datasource.url", h2Url(dataDir));

        processor.postProcessEnvironment(env, null);

        assertThat(env.getProperty("spring.sql.init.mode")).isEqualTo("never");
    }
}
