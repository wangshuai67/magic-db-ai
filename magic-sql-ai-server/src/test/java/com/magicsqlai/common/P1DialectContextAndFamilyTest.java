package com.magicsqlai.common;

import org.junit.jupiter.api.Test;

import static org.junit.jupiter.api.Assertions.assertAll;
import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertNull;
import static org.junit.jupiter.api.Assertions.assertTrue;

class P1DialectContextAndFamilyTest {

    @Test
    void buildsOnlyContextsThatRemainValidAcrossPooledConnections() {
        assertAll(
                () -> assertNull(DbContextSwitcher.buildContextSwitchSql(
                        "IOTDB", "root.factory.line1", null)),
                () -> assertEquals("SET search_path TO \"analytics\"",
                        DbContextSwitcher.buildContextSwitchSql("CLOUDBERRY", "postgres", "analytics")),
                () -> assertNull(DbContextSwitcher.buildContextSwitchSql(
                        "KWDB", "defaultdb", null)),
                () -> assertNull(DbContextSwitcher.buildContextSwitchSql(
                        "TRINO", "hive", "default")),
                () -> assertNull(DbContextSwitcher.buildContextSwitchSql(
                        "TRINO", null, "default")),
                () -> assertEquals("USE `default`",
                        DbContextSwitcher.buildContextSwitchSql("SPARK", "default", null)),
                () -> assertNull(DbContextSwitcher.buildContextSwitchSql("QUESTDB", "qdb", "public")),
                () -> assertNull(DbContextSwitcher.buildContextSwitchSql("MANTICORE", "search", null))
        );
    }

    @Test
    void classifiesProtocolFamiliesConservatively() {
        assertAll(
                () -> assertTrue(SqlDialectHelper.isMySQLFamily("SELECTDB")),
                () -> assertTrue(SqlDialectHelper.isMySQLFamily("GOLDENDB")),
                () -> assertTrue(SqlDialectHelper.isMySQLFamily("TDSQL")),
                () -> assertTrue(SqlDialectHelper.isMySQLFamily("POLARDB")),
                () -> assertTrue(SqlDialectHelper.isMySQLFamily("GREATSQL")),
                () -> assertTrue(SqlDialectHelper.isMySQLFamily("MANTICORE")),
                () -> assertTrue(SqlDialectHelper.isPGFamily("CLOUDBERRY")),
                () -> assertTrue(SqlDialectHelper.isPGFamily("KWDB")),
                () -> assertFalse(SqlDialectHelper.isPGFamily("QUESTDB")),
                () -> assertFalse(SqlDialectHelper.isPGFamily("TRINO"))
        );
    }
}
