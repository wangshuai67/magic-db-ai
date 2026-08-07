package com.magicsqlai.config;

import org.springframework.boot.SpringApplication;
import org.springframework.boot.env.EnvironmentPostProcessor;
import org.springframework.core.Ordered;
import org.springframework.core.env.ConfigurableEnvironment;
import org.springframework.core.env.MapPropertySource;

import java.nio.file.Files;
import java.util.Collections;

/**
 * 方案 3：桌面端跳过每次启动的 schema 初始化。
 *
 * 仅在 electron profile 下生效：若当前版本的 schema 标记文件已存在，说明 schema.sql/data.sql
 * 之前已成功执行过，则把 spring.sql.init.mode 覆盖为 never，跳过重复的建表脚本执行。
 * 标记不存在（首次启动 / 版本升级）时不干预，保持配置里的 always，正常执行初始化脚本。
 *
 * 只切换 Spring 原生初始化开关，不接管建表，因此不影响 DataSourceInitializer 与
 * 依赖它的 Bean 的执行顺序。
 */
public class SchemaInitModeEnvironmentPostProcessor implements EnvironmentPostProcessor, Ordered {

    private static final String PROPERTY_SOURCE_NAME = "schemaInitModeOverride";
    private static final String INIT_MODE_KEY = "spring.sql.init.mode";

    @Override
    public void postProcessEnvironment(ConfigurableEnvironment environment, SpringApplication application) {
        if (!isElectronProfileActive(environment)) {
            return;
        }

        String datasourceUrl = environment.getProperty("spring.datasource.url");
        java.nio.file.Path marker = SchemaBootstrapMarker.markerPath(datasourceUrl);

        if (!Files.exists(marker)) {
            return;
        }

        // 标记必须与真实数据库文件绑定：若 H2 库文件已不存在（用户删库 / 恢复 / 替换），
        // 标记为陈旧标记，不能据此跳过初始化，否则会进入"应用就绪但核心表缺失"的损坏状态。
        // 此时保持配置里的 always，重跑幂等脚本重建 schema。
        java.nio.file.Path dbFile = SchemaBootstrapMarker.resolveH2DbFile(datasourceUrl);
        if (dbFile != null && !Files.exists(dbFile)) {
            return;
        }

        // 标记存在且库文件在（或非 H2 file 无法据文件判断）：schema 已初始化过，跳过脚本执行。
        environment.getPropertySources().addFirst(new MapPropertySource(
                PROPERTY_SOURCE_NAME,
                Collections.singletonMap(INIT_MODE_KEY, "never")
        ));
    }

    private boolean isElectronProfileActive(ConfigurableEnvironment environment) {
        for (String profile : environment.getActiveProfiles()) {
            if ("electron".equalsIgnoreCase(profile)) {
                return true;
            }
        }
        // 兜底：命令行 --spring.profiles.active=electron 在 EPP 阶段可能尚未反映到 getActiveProfiles()
        String active = environment.getProperty("spring.profiles.active", "");
        for (String profile : active.split(",")) {
            if ("electron".equalsIgnoreCase(profile.trim())) {
                return true;
            }
        }
        return false;
    }

    @Override
    public int getOrder() {
        // 在 ConfigDataEnvironmentPostProcessor 之后运行，确保能读到 application-electron.yml 里的属性。
        return Ordered.LOWEST_PRECEDENCE;
    }
}
