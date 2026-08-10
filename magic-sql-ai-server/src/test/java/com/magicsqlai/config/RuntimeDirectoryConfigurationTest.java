package com.magicsqlai.config;

import org.junit.jupiter.api.Test;

import java.nio.file.Files;
import java.nio.file.Path;

import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertTrue;

class RuntimeDirectoryConfigurationTest {

    @Test
    void applicationYmlExposesDedicatedRuntimeDirectoryOverrides() throws Exception {
        String yml = Files.readString(Path.of("src/main/resources/application.yml"));

        assertTrue(yml.contains("url: jdbc:h2:file:${MAGIC_SQL_AI_DATA_DIR:./data}/magic-sql-ai;"));
        assertTrue(yml.contains("name: ${MAGIC_SQL_AI_LOG_DIR:./logs}/backend.log"));
        assertTrue(yml.contains("name: ${MAGIC_SQL_AI_ERROR_LOG:${MAGIC_SQL_AI_LOG_DIR:./logs}/error.log}"));
        assertTrue(yml.contains("output-dir: ${MAGIC_SQL_AI_EXPORT_DIR:${DATA_EXPORT_OUTPUT_DIR:./data/exports}}"));
        assertTrue(yml.contains("dir: ${MAGIC_SQL_AI_BACKUP_DIR:${BACKUP_DIR:./backups}}"));
        assertTrue(yml.contains("dir: ${MAGIC_SQL_AI_DRIVER_DIR:${DRIVER_CENTER_DIR:./drivers}}"));
        assertTrue(yml.contains("datasource-secret: ${MAGIC_SQL_AI_DATASOURCE_SECRET}"));
        assertFalse(yml.contains("MAGIC_SQL_AI_DATASOURCE_SECRET:"));
    }

    @Test
    void electronProfileExposesDataLogAndExportOverridesWithoutChangingDefaults() throws Exception {
        String yml = Files.readString(Path.of("src/main/resources/application-electron.yml"));

        assertTrue(yml.contains("url: jdbc:h2:file:${MAGIC_SQL_AI_DATA_DIR:./data}/magic-sql-ai;"));
        assertTrue(yml.contains("name: ${MAGIC_SQL_AI_LOG_DIR:${user.home}/.magic-sql-ai/logs}/backend.log"));
        assertTrue(yml.contains("name: ${MAGIC_SQL_AI_ERROR_LOG:${MAGIC_SQL_AI_LOG_DIR:${user.home}/.magic-sql-ai/logs}/error.log}"));
        assertTrue(yml.contains("output-dir: ${MAGIC_SQL_AI_EXPORT_DIR:${DATA_EXPORT_OUTPUT_DIR:./data/exports}}"));
        assertTrue(yml.contains("datasource-secret: ${MAGIC_SQL_AI_DATASOURCE_SECRET}"));
        assertFalse(yml.contains("MAGIC_SQL_AI_DATASOURCE_SECRET:"));
    }
}
