package com.magicsqlai.common;

import org.junit.jupiter.api.Test;
import org.springframework.jdbc.core.JdbcTemplate;

import static org.junit.jupiter.api.Assertions.assertAll;
import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertNull;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;

class DbContextSwitcherTest {

    @Test
    void buildsDialectSpecificContextSql() {
        assertAll(
                () -> assertEquals("USE `demo`",
                        DbContextSwitcher.buildContextSwitchSql("MySQL", "demo", null)),
                () -> assertEquals("SET search_path TO \"app\"",
                        DbContextSwitcher.buildContextSwitchSql("PostgreSQL", "demo", "app")),
                () -> assertEquals("SET SCHEMA \"APP\"",
                        DbContextSwitcher.buildContextSwitchSql("H2", null, "app")),
                () -> assertEquals("SET CURRENT SCHEMA \"APP\"",
                        DbContextSwitcher.buildContextSwitchSql("DB2", null, "app")),
                () -> assertEquals("USE [demo]",
                        DbContextSwitcher.buildContextSwitchSql("SQL Server", "demo", "dbo")),
                () -> assertEquals("ALTER SESSION SET CURRENT_SCHEMA = \"APP\"",
                        DbContextSwitcher.buildContextSwitchSql("Oracle", null, "app")),
                () -> assertEquals("SET SCHEMA \"APP\"",
                        DbContextSwitcher.buildContextSwitchSql("DM", null, "app"))
        );
    }

    @Test
    void usesDatabaseNameAsSchemaFallbackWhereSupported() {
        assertAll(
                () -> assertEquals("SET SCHEMA \"FALLBACK\"",
                        DbContextSwitcher.buildContextSwitchSql("H2", "fallback", null)),
                () -> assertEquals("SET CURRENT SCHEMA \"FALLBACK\"",
                        DbContextSwitcher.buildContextSwitchSql("DB2", "fallback", null)),
                () -> assertEquals("ALTER SESSION SET CURRENT_SCHEMA = \"FALLBACK\"",
                        DbContextSwitcher.buildContextSwitchSql("Oracle", "fallback", null))
        );
    }

    /**
     * PostgreSQL 系的 databaseName 是 catalog，不是 schema。schema 缺省时必须保持会话默认搜索路径，
     * 否则会发出 SET search_path TO "<库名>"，把 public 踢出路径，之后所有不带限定名的 SQL 都失败。
     */
    @Test
    void postgresFamilyNeverTreatsDatabaseNameAsSchema() {
        assertAll(
                () -> assertNull(DbContextSwitcher.buildContextSwitchSql("PostgreSQL", "postgres", null)),
                () -> assertNull(DbContextSwitcher.buildContextSwitchSql("PostgreSQL", "postgres", "  ")),
                () -> assertNull(DbContextSwitcher.buildContextSwitchSql("Greenplum", "gpdb", null)),
                () -> assertNull(DbContextSwitcher.buildContextSwitchSql("openGauss", "og", null)),
                () -> assertNull(DbContextSwitcher.buildContextSwitchSql("KingBase", "kb", null)),
                () -> assertNull(DbContextSwitcher.buildContextSwitchSql("CockroachDB", "crdb", null)),
                () -> assertNull(DbContextSwitcher.buildContextSwitchSql("Redshift", "rs", null)),
                // 显式给了 schema 才切，并且只用 schema，不掺 databaseName。
                () -> assertEquals("SET search_path TO \"public\"",
                        DbContextSwitcher.buildContextSwitchSql("PostgreSQL", "postgres", "public"))
        );
    }

    @Test
    void postgresSwitchContextIssuesNoStatementWithoutSchema() {
        JdbcTemplate jdbc = mock(JdbcTemplate.class);

        DbContextSwitcher.switchContext(jdbc, "PostgreSQL", "postgres", null);

        verify(jdbc, never()).execute(anyString());
    }

    /** 其余三种 SchemaStrategy 的行为不受 PG 修复影响。 */
    @Test
    void otherStrategiesKeepDatabaseOnlyBehaviour() {
        assertAll(
                // CATALOG_ONLY
                () -> assertEquals("USE `demo`",
                        DbContextSwitcher.buildContextSwitchSql("MySQL", "demo", null)),
                // CATALOG_THEN_SCHEMA 里 SQLServer 走 USE，schema 缺省不影响
                () -> assertEquals("USE [demo]",
                        DbContextSwitcher.buildContextSwitchSql("SQL Server", "demo", null)),
                // SCHEMA_ONLY：databaseName 就是 schema，回落必须保留
                () -> assertEquals("ALTER SESSION SET CURRENT_SCHEMA = \"MAGIC_TEST\"",
                        DbContextSwitcher.buildContextSwitchSql("Oracle", "MAGIC_TEST", null)),
                // FLAT
                () -> assertNull(DbContextSwitcher.buildContextSwitchSql("SQLite", "main", null))
        );
    }

    @Test
    void doesNotGenerateKnownUnsupportedSessionSwitchStatements() {
        assertAll(
                () -> assertNull(DbContextSwitcher.buildContextSwitchSql("BigQuery", "project", "dataset")),
                () -> assertNull(DbContextSwitcher.buildContextSwitchSql("Informix", null, "owner")),
                () -> assertNull(DbContextSwitcher.buildContextSwitchSql("GBase8s", null, "owner")),
                () -> assertNull(DbContextSwitcher.buildContextSwitchSql("SQLite", "main", null)),
                () -> assertNull(DbContextSwitcher.buildContextSwitchSql("unknown", "demo", "app"))
        );
    }

    @Test
    void h2SwitchContextExecutesSetSchema() {
        JdbcTemplate jdbc = mock(JdbcTemplate.class);

        DbContextSwitcher.switchContext(jdbc, "H2", null, "app");

        verify(jdbc).execute("SET SCHEMA \"APP\"");
    }

    @Test
    void sqlServerDisplayNameUsesDatabaseContextOnly() {
        JdbcTemplate jdbc = mock(JdbcTemplate.class);

        DbContextSwitcher.switchContext(jdbc, "SQL Server", "demo", "dbo");

        verify(jdbc).execute("USE [demo]");
        verify(jdbc, never()).execute("SET search_path TO [dbo]");
    }

    @Test
    void sqlServerSchemaOnlyDoesNotUseSearchPath() {
        JdbcTemplate jdbc = mock(JdbcTemplate.class);

        DbContextSwitcher.switchSchema(jdbc, "SQL Server", "dbo");

        verify(jdbc, never()).execute("SET search_path TO [dbo]");
    }
}
