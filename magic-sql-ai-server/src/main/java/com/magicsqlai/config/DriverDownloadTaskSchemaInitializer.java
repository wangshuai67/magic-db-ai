package com.magicsqlai.config;

import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Component;

import java.util.List;

@Slf4j
@Component
@RequiredArgsConstructor
public class DriverDownloadTaskSchemaInitializer {

    private final JdbcTemplate jdbcTemplate;

    public void initialize() {
        jdbcTemplate.execute("""
                CREATE TABLE IF NOT EXISTS driver_download_task (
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
                    registry_revision INT,
                    root_coordinates VARCHAR(300),
                    artifact_set_id VARCHAR(200),
                    install_key VARCHAR(64),
                    artifact_fingerprint VARCHAR(64),
                    active_install_key VARCHAR(64),
                    source_attempt_history TEXT,
                    actual_source VARCHAR(1000),
                    verification_status VARCHAR(32),
                    expected_sha256 TEXT,
                    actual_sha256 TEXT,
                    failure_code VARCHAR(64),
                    speed_bytes_per_second BIGINT,
                    recoverable TINYINT DEFAULT 0,
                    retry_of_task_id VARCHAR(64),
                    cancelable TINYINT DEFAULT 1,
                    cancel_requested TINYINT DEFAULT 0,
                    create_time TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
                    start_time TIMESTAMP,
                    finish_time TIMESTAMP,
                    update_time TIMESTAMP DEFAULT CURRENT_TIMESTAMP
                )
                """);
        List.of(
                "registry_revision INT",
                "root_coordinates VARCHAR(300)",
                "artifact_set_id VARCHAR(200)",
                "install_key VARCHAR(64)",
                "artifact_fingerprint VARCHAR(64)",
                "active_install_key VARCHAR(64)",
                "source_attempt_history TEXT",
                "actual_source VARCHAR(1000)",
                "verification_status VARCHAR(32)",
                "expected_sha256 TEXT",
                "actual_sha256 TEXT",
                "failure_code VARCHAR(64)",
                "speed_bytes_per_second BIGINT",
                "recoverable TINYINT DEFAULT 0",
                "retry_of_task_id VARCHAR(64)"
        ).forEach(column -> jdbcTemplate.execute(
                "ALTER TABLE driver_download_task ADD COLUMN IF NOT EXISTS " + column));
        jdbcTemplate.execute("CREATE INDEX IF NOT EXISTS idx_driver_download_task_target ON driver_download_task(driver_key, library_id)");
        jdbcTemplate.execute("CREATE INDEX IF NOT EXISTS idx_driver_download_task_status ON driver_download_task(status)");
        jdbcTemplate.execute("CREATE UNIQUE INDEX IF NOT EXISTS uk_driver_download_task_active_install ON driver_download_task(active_install_key)");
        log.info("[driver-download-task] schema initialized");
    }
}