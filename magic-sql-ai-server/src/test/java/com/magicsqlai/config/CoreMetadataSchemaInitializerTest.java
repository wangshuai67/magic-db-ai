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
        jdbc.execute("CREATE TABLE data_source (id BIGINT PRIMARY KEY, name VARCHAR(100) NOT NULL)");
        jdbc.update("INSERT INTO data_source (id, name) VALUES (?, ?)", 99L, "keep-me");

        CoreMetadataSchemaInitializer initializer = new CoreMetadataSchemaInitializer(dataSource);
        initializer.initialize();
        initializer.initialize();

        assertThat(jdbc.queryForObject(
                "SELECT name FROM data_source WHERE id = 99", String.class)).isEqualTo("keep-me");
        assertThat(jdbc.queryForObject(
                "SELECT COUNT(*) FROM data_source WHERE id = 99", Integer.class)).isEqualTo(1);

        for (String table : UPGRADE_TABLES) {
            assertThat(tableExists(jdbc, table)).as("table %s must exist", table).isTrue();
        }
        assertThat(indexExists(jdbc, "UK_DRIVER_DESCRIPTOR_KEY")).isTrue();
        assertThat(indexExists(jdbc, "IDX_AI_CHAT_SESSION")).isTrue();
    }

    @Test
    void initializesBlankStandaloneH2DatabaseWhenSpringSqlInitIsDisabled(@TempDir Path dataDir) {
        DataSource dataSource = h2DataSource(dataDir.resolve("blank-metadata"));
        JdbcTemplate jdbc = new JdbcTemplate(dataSource);

        new CoreMetadataSchemaInitializer(dataSource).initialize();

        assertThat(tableExists(jdbc, "DATA_SOURCE")).isTrue();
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
