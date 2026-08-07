package com.magicsqlai.config;

import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Component;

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
                    cancelable TINYINT DEFAULT 1,
                    cancel_requested TINYINT DEFAULT 0,
                    create_time TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
                    start_time TIMESTAMP,
                    finish_time TIMESTAMP,
                    update_time TIMESTAMP DEFAULT CURRENT_TIMESTAMP
                )
                """);
        jdbcTemplate.execute("CREATE INDEX IF NOT EXISTS idx_driver_download_task_target ON driver_download_task(driver_key, library_id)");
        jdbcTemplate.execute("CREATE INDEX IF NOT EXISTS idx_driver_download_task_status ON driver_download_task(status)");
        log.info("[driver-download-task] schema initialized");
    }
}