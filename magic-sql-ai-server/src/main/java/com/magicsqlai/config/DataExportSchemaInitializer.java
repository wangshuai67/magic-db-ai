package com.magicsqlai.config;

import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Component;

@Slf4j
@Component
@RequiredArgsConstructor
public class DataExportSchemaInitializer {

    private final JdbcTemplate jdbcTemplate;

    public void initialize() {
        jdbcTemplate.execute("""
                CREATE TABLE IF NOT EXISTS data_export_task (
                    task_id VARCHAR(64) PRIMARY KEY,
                    data_source_id BIGINT,
                    database_name VARCHAR(200),
                    schema_name VARCHAR(200),
                    source_type VARCHAR(20),
                    table_name VARCHAR(300),
                    sql_preview TEXT,
                    format VARCHAR(20),
                    channel VARCHAR(20),
                    status VARCHAR(20),
                    file_name VARCHAR(500),
                    file_path VARCHAR(1000),
                    total_rows BIGINT DEFAULT 0,
                    exported_rows BIGINT DEFAULT 0,
                    file_size BIGINT DEFAULT 0,
                    progress INT DEFAULT 0,
                    message TEXT,
                    deleted TINYINT DEFAULT 0,
                    create_time TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
                    finish_time TIMESTAMP,
                    update_time TIMESTAMP DEFAULT CURRENT_TIMESTAMP
                )
                """);
        jdbcTemplate.execute("ALTER TABLE data_export_task ADD COLUMN IF NOT EXISTS data_source_id BIGINT");
        jdbcTemplate.execute("ALTER TABLE data_export_task ADD COLUMN IF NOT EXISTS database_name VARCHAR(200)");
        jdbcTemplate.execute("ALTER TABLE data_export_task ADD COLUMN IF NOT EXISTS schema_name VARCHAR(200)");
        jdbcTemplate.execute("ALTER TABLE data_export_task ADD COLUMN IF NOT EXISTS source_type VARCHAR(20)");
        jdbcTemplate.execute("ALTER TABLE data_export_task ADD COLUMN IF NOT EXISTS table_name VARCHAR(300)");
        jdbcTemplate.execute("ALTER TABLE data_export_task ADD COLUMN IF NOT EXISTS sql_preview TEXT");
        jdbcTemplate.execute("ALTER TABLE data_export_task ADD COLUMN IF NOT EXISTS format VARCHAR(20)");
        jdbcTemplate.execute("ALTER TABLE data_export_task ADD COLUMN IF NOT EXISTS channel VARCHAR(20)");
        jdbcTemplate.execute("ALTER TABLE data_export_task ADD COLUMN IF NOT EXISTS status VARCHAR(20)");
        jdbcTemplate.execute("ALTER TABLE data_export_task ADD COLUMN IF NOT EXISTS file_name VARCHAR(500)");
        jdbcTemplate.execute("ALTER TABLE data_export_task ADD COLUMN IF NOT EXISTS file_path VARCHAR(1000)");
        jdbcTemplate.execute("ALTER TABLE data_export_task ADD COLUMN IF NOT EXISTS total_rows BIGINT DEFAULT 0");
        jdbcTemplate.execute("ALTER TABLE data_export_task ADD COLUMN IF NOT EXISTS exported_rows BIGINT DEFAULT 0");
        jdbcTemplate.execute("ALTER TABLE data_export_task ADD COLUMN IF NOT EXISTS file_size BIGINT DEFAULT 0");
        jdbcTemplate.execute("ALTER TABLE data_export_task ADD COLUMN IF NOT EXISTS progress INT DEFAULT 0");
        jdbcTemplate.execute("ALTER TABLE data_export_task ADD COLUMN IF NOT EXISTS message TEXT");
        jdbcTemplate.execute("ALTER TABLE data_export_task ADD COLUMN IF NOT EXISTS deleted TINYINT DEFAULT 0");
        jdbcTemplate.execute("ALTER TABLE data_export_task ADD COLUMN IF NOT EXISTS create_time TIMESTAMP DEFAULT CURRENT_TIMESTAMP");
        jdbcTemplate.execute("ALTER TABLE data_export_task ADD COLUMN IF NOT EXISTS finish_time TIMESTAMP");
        jdbcTemplate.execute("ALTER TABLE data_export_task ADD COLUMN IF NOT EXISTS update_time TIMESTAMP DEFAULT CURRENT_TIMESTAMP");
        jdbcTemplate.execute("CREATE INDEX IF NOT EXISTS idx_data_export_task_status_time ON data_export_task(status, create_time)");
        jdbcTemplate.execute("CREATE INDEX IF NOT EXISTS idx_data_export_task_ds_time ON data_export_task(data_source_id, create_time)");
        log.info("[data-export] schema initialized");
    }
}
