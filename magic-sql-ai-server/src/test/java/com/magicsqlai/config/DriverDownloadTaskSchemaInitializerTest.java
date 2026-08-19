package com.magicsqlai.config;

import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;
import org.springframework.dao.DataIntegrityViolationException;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.DriverManagerDataSource;

import java.nio.file.Path;
import java.util.List;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;

class DriverDownloadTaskSchemaInitializerTest {

    @TempDir
    Path tempDir;

    @Test
    void upgradesLegacyFileDatabaseWithoutDataLossAndIsIdempotent() {
        String databasePath = tempDir.resolve("legacy-driver-tasks").toAbsolutePath().toString().replace('\\', '/');
        DriverManagerDataSource dataSource = new DriverManagerDataSource(
                "jdbc:h2:file:" + databasePath + ";DB_CLOSE_ON_EXIT=FALSE", "sa", "");
        dataSource.setDriverClassName("org.h2.Driver");
        JdbcTemplate jdbcTemplate = new JdbcTemplate(dataSource);
        jdbcTemplate.execute("""
                CREATE TABLE driver_download_task (
                    task_id VARCHAR(64) PRIMARY KEY,
                    driver_key VARCHAR(200) NOT NULL,
                    driver_name VARCHAR(300),
                    library_id BIGINT,
                    library_index INT,
                    library_name VARCHAR(500),
                    status VARCHAR(32) NOT NULL,
                    current_step VARCHAR(32),
                    progress INT,
                    completed_units BIGINT DEFAULT 0,
                    total_units BIGINT,
                    message TEXT,
                    error_message TEXT,
                    result_reference VARCHAR(500),
                    cancelable TINYINT DEFAULT 1,
                    cancel_requested TINYINT DEFAULT 0,
                    create_time TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
                    start_time TIMESTAMP,
                    finish_time TIMESTAMP,
                    update_time TIMESTAMP DEFAULT CURRENT_TIMESTAMP
                )
                """);
        jdbcTemplate.update("""
                INSERT INTO driver_download_task(task_id, driver_key, driver_name, status, message)
                VALUES (?, ?, ?, ?, ?)
                """, "legacy-task", "iotdb", "Apache IoTDB", "FAILED", "legacy row");

        DriverDownloadTaskSchemaInitializer initializer = new DriverDownloadTaskSchemaInitializer(jdbcTemplate);
        initializer.initialize();
        initializer.initialize();

        assertEquals("legacy row", jdbcTemplate.queryForObject(
                "SELECT message FROM driver_download_task WHERE task_id = 'legacy-task'", String.class));
        List<String> columns = jdbcTemplate.queryForList("""
                SELECT column_name FROM information_schema.columns
                WHERE table_name = 'DRIVER_DOWNLOAD_TASK'
                """, String.class);
        assertTrue(columns.containsAll(List.of(
                "REGISTRY_REVISION", "ROOT_COORDINATES", "ARTIFACT_SET_ID", "INSTALL_KEY", "ARTIFACT_FINGERPRINT",
                "ACTIVE_INSTALL_KEY", "SOURCE_ATTEMPT_HISTORY", "ACTUAL_SOURCE", "VERIFICATION_STATUS",
                "EXPECTED_SHA256", "ACTUAL_SHA256", "FAILURE_CODE", "SPEED_BYTES_PER_SECOND",
                "RECOVERABLE", "RETRY_OF_TASK_ID")));

        jdbcTemplate.update("""
                INSERT INTO driver_download_task(task_id, driver_key, status, active_install_key)
                VALUES ('active-1', 'iotdb', 'RUNNING', 'same-install-key')
                """);
        assertThrows(DataIntegrityViolationException.class, () -> jdbcTemplate.update("""
                INSERT INTO driver_download_task(task_id, driver_key, status, active_install_key)
                VALUES ('active-2', 'iotdb', 'PENDING', 'same-install-key')
                """));
        jdbcTemplate.execute("SHUTDOWN");
    }
}
