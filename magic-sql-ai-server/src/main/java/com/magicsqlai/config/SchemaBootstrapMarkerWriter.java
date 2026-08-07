package com.magicsqlai.config;

import lombok.extern.slf4j.Slf4j;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.boot.ApplicationArguments;
import org.springframework.boot.ApplicationRunner;
import org.springframework.context.annotation.Profile;
import org.springframework.stereotype.Component;

import java.nio.file.Files;
import java.nio.file.Path;
import java.time.Instant;

/**
 * 方案 3 配套：启动完成（schema.sql/data.sql 已执行）后写下当前版本的 schema 标记文件。
 * 之后重启时 {@link SchemaInitModeEnvironmentPostProcessor} 检测到标记即跳过初始化脚本。
 *
 * 仅 electron profile 生效。ApplicationRunner 在上下文刷新、数据源初始化之后运行，
 * 确保标记只在脚本确实执行过之后落地。写标记失败不影响应用运行（下次启动最多重跑一次幂等脚本）。
 */
@Slf4j
@Component
@Profile("electron")
public class SchemaBootstrapMarkerWriter implements ApplicationRunner {

    @Value("${spring.datasource.url:}")
    private String datasourceUrl;

    @Override
    public void run(ApplicationArguments args) {
        try {
            Path marker = SchemaBootstrapMarker.markerPath(datasourceUrl);
            if (Files.exists(marker)) {
                return;
            }
            Path dir = marker.getParent();
            if (dir != null) {
                Files.createDirectories(dir);
            }
            Files.writeString(marker,
                    "schema-version=" + SchemaBootstrapMarker.SCHEMA_VERSION
                            + "\ninitialized-at=" + Instant.now());
            log.info("[schema] bootstrap marker written: {} (v{})", marker, SchemaBootstrapMarker.SCHEMA_VERSION);
        } catch (Exception e) {
            log.warn("[schema] failed to write bootstrap marker: {}", e.getMessage());
        }
    }
}
