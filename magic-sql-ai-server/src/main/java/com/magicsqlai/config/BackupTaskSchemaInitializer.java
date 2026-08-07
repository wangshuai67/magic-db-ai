package com.magicsqlai.config;

import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Component;

@Slf4j
@Component
@RequiredArgsConstructor
public class BackupTaskSchemaInitializer {

    private final JdbcTemplate jdbcTemplate;

    public void initialize() {
        jdbcTemplate.execute("""
                CREATE TABLE IF NOT EXISTS backup_task (
                    task_id VARCHAR(64) PRIMARY KEY,
                    task_type VARCHAR(20) NOT NULL,
                    title VARCHAR(300),
                    data_source_id BIGINT,
                    database_name VARCHAR(300),
                    backup_id BIGINT,
                    status VARCHAR(30) NOT NULL,
                    progress INT,
                    current_step VARCHAR(1000),
                    completed_units BIGINT DEFAULT 0,
                    total_units BIGINT,
                    success_units BIGINT DEFAULT 0,
                    failed_units BIGINT DEFAULT 0,
                    result_reference VARCHAR(1000),
                    error_message TEXT,
                    cancelable TINYINT DEFAULT 1,
                    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
                    started_at TIMESTAMP,
                    finished_at TIMESTAMP,
                    updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
                )
                """);
        jdbcTemplate.execute("CREATE INDEX IF NOT EXISTS idx_backup_task_status_time ON backup_task(status, created_at)");
        jdbcTemplate.execute("CREATE INDEX IF NOT EXISTS idx_backup_task_ds_time ON backup_task(data_source_id, created_at)");
        log.info("[backup-task] schema initialized");
    }
}