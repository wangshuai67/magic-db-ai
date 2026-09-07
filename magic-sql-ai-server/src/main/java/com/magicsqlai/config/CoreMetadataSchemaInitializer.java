package com.magicsqlai.config;

import jakarta.annotation.PostConstruct;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.context.annotation.Lazy;
import org.springframework.core.io.ClassPathResource;
import org.springframework.jdbc.datasource.init.DatabasePopulatorUtils;
import org.springframework.jdbc.datasource.init.ResourceDatabasePopulator;
import org.springframework.stereotype.Component;

import javax.sql.DataSource;
import java.nio.charset.StandardCharsets;
import java.sql.Connection;
import java.sql.SQLException;

/**
 * Ensures the embedded H2 metadata database always has the current core schema.
 *
 * <p>The Electron profile may skip Spring's schema.sql execution after a version marker is
 * present, while the standalone server profile intentionally sets spring.sql.init.mode=never.
 * Existing user databases therefore need an independent, idempotent schema repair path. The
 * canonical schema.sql contains idempotent CREATE and compatible ALTER statements, so replaying
 * it is safe and preserves user rows. data.sql is deliberately not replayed here.</p>
 */
@Slf4j
@Lazy(false)
@Component
@RequiredArgsConstructor
public class CoreMetadataSchemaInitializer {

    private static final String H2_PRODUCT_NAME = "H2";

    private final DataSource dataSource;

    @PostConstruct
    public void initialize() {
        if (!isH2MetadataDatabase()) {
            log.info("[schema] core metadata schema replay skipped for non-H2 datasource");
            return;
        }

        long startedAt = System.nanoTime();
        ResourceDatabasePopulator populator = new ResourceDatabasePopulator();
        populator.setSqlScriptEncoding(StandardCharsets.UTF_8.name());
        populator.addScript(new ClassPathResource("schema.sql"));
        DatabasePopulatorUtils.execute(populator, dataSource);

        long elapsedMs = (System.nanoTime() - startedAt) / 1_000_000L;
        log.info("[schema] core metadata schema verified/repaired in {} ms", elapsedMs);
    }

    private boolean isH2MetadataDatabase() {
        try (Connection connection = dataSource.getConnection()) {
            return H2_PRODUCT_NAME.equalsIgnoreCase(connection.getMetaData().getDatabaseProductName());
        } catch (SQLException e) {
            throw new IllegalStateException("Unable to inspect metadata datasource before schema initialization", e);
        }
    }
}
