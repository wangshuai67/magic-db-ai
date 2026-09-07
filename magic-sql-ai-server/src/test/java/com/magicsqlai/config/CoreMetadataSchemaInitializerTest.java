package com.magicsqlai.config;

import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.DriverManagerDataSource;

import javax.sql.DataSource;
import java.nio.file.Path;
import java.util.List;

import static org.assertj.core.api.Assertions.assertThat;

class CoreMetadataSchemaInitializerTest {

    private static final List<String> UPGRADE_TABLES = List.of(
            "DRIVER_DESCRIPTOR",
            "DRIVER_LIBRARY",
            "SAVED_QUERY",
            "AI_CHAT_HISTORY"
    );

    @Test
    void upgradesLegacyH2DatabasePreservesRowsAndIsIdempotent(@TempDir Path dataDir) {
        DataSource dataSource = h2DataSource(dataDir.resolve("legacy-metadata"));
        JdbcTemplate jdbc = new JdbcTemplate(dataSource);
        jdbc.execute("""
                CREATE TABLE data_source (
                    id BIGINT PRIMARY KEY,
                    name VARCHAR(100) NOT NULL,
                    db_type VARCHAR(20) NOT NULL,
                    host VARCHAR(200),
                    port INT,
                    database_name VARCHAR(100),
                    username VARCHAR(100),
                    password VARCHAR(200),
                    url VARCHAR(500),
                    driver_class VARCHAR(200),
                    properties TEXT,
                    deleted TINYINT DEFAULT 0,
                    create_time TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
                    update_time TIMESTAMP DEFAULT CURRENT_TIMESTAMP
                )
                """);
        jdbc.update("INSERT INTO data_source (id, name, db_type) VALUES (?, ?, ?)", 99L, "keep-me", "MySQL");
        jdbc.execute("""
                CREATE TABLE driver_download_task (
                    task_id VARCHAR(64) PRIMARY KEY,
                    driver_key VARCHAR(200) NOT NULL,
                    library_id BIGINT,
                    status VARCHAR(32) NOT NULL,
                    message TEXT
                )
                """);
        jdbc.update("INSERT INTO driver_download_task(task_id, driver_key, status, message) VALUES (?, ?, ?, ?)",
                "legacy-task", "iotdb", "FAILED", "keep-legacy-task");

        CoreMetadataSchemaInitializer initializer = new CoreMetadataSchemaInitializer(dataSource);
        initializer.initialize();
        initializer.initialize();

        assertThat(dataSourceDbTypeLength(jdbc)).isEqualTo(64L);
        assertThat(jdbc.queryForObject(
                "SELECT name FROM data_source WHERE id = 99", String.class)).isEqualTo("keep-me");
        assertThat(jdbc.queryForObject(
                "SELECT COUNT(*) FROM data_source WHERE id = 99", Integer.class)).isEqualTo(1);
        jdbc.update("INSERT INTO data_source (id, name, db_type) VALUES (?, ?, ?)",
                100L, "percona-after-upgrade", "Percona Server for MySQL");
        assertThat(jdbc.queryForObject(
                "SELECT db_type FROM data_source WHERE id = 100", String.class))
                .isEqualTo("Percona Server for MySQL");
        assertThat(jdbc.queryForObject(
                "SELECT message FROM driver_download_task WHERE task_id = 'legacy-task'", String.class))
                .isEqualTo("keep-legacy-task");
        assertThat(jdbc.queryForList("""
                SELECT column_name FROM information_schema.columns
                WHERE table_name = 'DRIVER_DOWNLOAD_TASK'
                """, String.class)).contains(
                "REGISTRY_REVISION", "ARTIFACT_SET_ID", "INSTALL_KEY", "ARTIFACT_FINGERPRINT",
                "ACTIVE_INSTALL_KEY", "SOURCE_ATTEMPT_HISTORY", "ACTUAL_SOURCE", "VERIFICATION_STATUS",
                "EXPECTED_SHA256", "ACTUAL_SHA256", "FAILURE_CODE", "SPEED_BYTES_PER_SECOND",
                "RECOVERABLE", "RETRY_OF_TASK_ID");

        for (String table : UPGRADE_TABLES) {
            assertThat(tableExists(jdbc, table)).as("table %s must exist", table).isTrue();
        }
        assertThat(indexExists(jdbc, "UK_DRIVER_DESCRIPTOR_KEY")).isTrue();
        assertThat(indexExists(jdbc, "IDX_AI_CHAT_SESSION")).isTrue();
        assertThat(indexExists(jdbc, "UK_DRIVER_DOWNLOAD_TASK_ACTIVE_INSTALL")).isTrue();
    }

    @Test
    void initializesBlankStandaloneH2DatabaseWhenSpringSqlInitIsDisabled(@TempDir Path dataDir) {
        DataSource dataSource = h2DataSource(dataDir.resolve("blank-metadata"));
        JdbcTemplate jdbc = new JdbcTemplate(dataSource);

        new CoreMetadataSchemaInitializer(dataSource).initialize();

        assertThat(tableExists(jdbc, "DATA_SOURCE")).isTrue();
        assertThat(dataSourceDbTypeLength(jdbc)).isEqualTo(64L);
        jdbc.update("INSERT INTO data_source (name, db_type) VALUES (?, ?)",
                "percona-on-new-schema", "Percona Server for MySQL");
        assertThat(jdbc.queryForObject(
                "SELECT db_type FROM data_source WHERE name = 'percona-on-new-schema'", String.class))
                .isEqualTo("Percona Server for MySQL");
        assertThat(tableExists(jdbc, "SYS_USER")).isTrue();
        assertThat(tableExists(jdbc, "DRIVER_DESCRIPTOR")).isTrue();
        assertThat(tableExists(jdbc, "AI_CHAT_HISTORY")).isTrue();
    }

    private DataSource h2DataSource(Path databasePath) {
        DriverManagerDataSource dataSource = new DriverManagerDataSource();
        dataSource.setDriverClassName("org.h2.Driver");
        dataSource.setUrl("jdbc:h2:file:" + databasePath.toAbsolutePath()
                + ";MODE=MYSQL;DB_CLOSE_DELAY=-1;DB_CLOSE_ON_EXIT=FALSE");
        dataSource.setUsername("sa");
        dataSource.setPassword("");
        return dataSource;
    }

    private long dataSourceDbTypeLength(JdbcTemplate jdbc) {
        Long length = jdbc.queryForObject("""
                SELECT CHARACTER_MAXIMUM_LENGTH
                FROM INFORMATION_SCHEMA.COLUMNS
                WHERE TABLE_SCHEMA = 'PUBLIC'
                  AND TABLE_NAME = 'DATA_SOURCE'
                  AND COLUMN_NAME = 'DB_TYPE'
                """, Long.class);
        return length != null ? length : -1L;
    }

    private boolean tableExists(JdbcTemplate jdbc, String tableName) {
        Integer count = jdbc.queryForObject(
                "SELECT COUNT(*) FROM INFORMATION_SCHEMA.TABLES "
                        + "WHERE TABLE_SCHEMA = 'PUBLIC' AND TABLE_NAME = ?",
                Integer.class, tableName);
        return count != null && count > 0;
    }

    private boolean indexExists(JdbcTemplate jdbc, String indexName) {
        Integer count = jdbc.queryForObject(
                "SELECT COUNT(*) FROM INFORMATION_SCHEMA.INDEXES "
                        + "WHERE TABLE_SCHEMA = 'PUBLIC' AND INDEX_NAME = ?",
                Integer.class, indexName);
        return count != null && count > 0;
    }
}
