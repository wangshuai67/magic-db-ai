package com.magicsqlai.enums;

import org.junit.jupiter.api.Test;

import java.util.List;

import static org.junit.jupiter.api.Assertions.*;

class DbTypeEnumTest {

    @Test
    void shouldResolveDbTypeCaseInsensitive() {
        assertEquals(DbTypeEnum.MYSQL, DbTypeEnum.fromName("mysql"));
        assertEquals(DbTypeEnum.POSTGRESQL, DbTypeEnum.fromName("PostgreSQL"));
        assertEquals(DbTypeEnum.GREENPLUM, DbTypeEnum.fromName("greenplum"));
        assertEquals(DbTypeEnum.KINGBASE, DbTypeEnum.fromName("kingbase"));
    }

    @Test
    void shouldThrowOnUnknownType() {
        assertThrows(IllegalArgumentException.class, () -> DbTypeEnum.fromName("unknown-db"));
    }

    @Test
    void shouldBuildUrlForRepresentativeTypes() {
        assertEquals(
                "jdbc:mysql://127.0.0.1:3306/demo?useSSL=false&serverTimezone=UTC&allowPublicKeyRetrieval=true",
                DbTypeEnum.MYSQL.buildUrl("127.0.0.1", 3306, "demo")
        );
        assertEquals(
                "jdbc:postgresql://pg-host:5432/postgres",
                DbTypeEnum.POSTGRESQL.buildUrl("pg-host", 5432, "postgres")
        );
        assertEquals(
                "jdbc:postgresql://gp-host:5432/postgres",
                DbTypeEnum.GREENPLUM.buildUrl("gp-host", 5432, "postgres")
        );
        assertEquals(
                "jdbc:sqlserver://sql-host:1433;databaseName=master;encrypt=false",
                DbTypeEnum.SQLSERVER.buildUrl("sql-host", 1433, "master")
        );
        assertEquals(
                "jdbc:sqlite:C:/tmp/demo.db",
                DbTypeEnum.SQLITE.buildUrl(null, null, "C:/tmp/demo.db")
        );
    }

    @Test
    void buildUrlNullDatabase_mysqlStripsTrailingSlashAndParams() {
        String url = DbTypeEnum.MYSQL.buildUrl("localhost", 3306, null);
        assertFalse(url.endsWith("/"), "should not end with /");
        assertFalse(url.contains("/?"), "should not contain /?");
    }

    @Test
    void buildUrlNullDatabase_sqlserverStripsDbNameKey() {
        String url = DbTypeEnum.SQLSERVER.buildUrl("localhost", 1433, null);
        assertFalse(url.contains("databaseName"), "databaseName key should be removed");
    }

    @Test
    void buildUrlNullDatabase_oracleStripsTrailingColon() {
        String url = DbTypeEnum.ORACLE.buildUrl("localhost", 1521, null);
        assertFalse(url.endsWith(":"), "should not end with :");
    }

    @Test
    void buildUrlNullDatabase_postgresqlStripsTrailingSlash() {
        String url = DbTypeEnum.POSTGRESQL.buildUrl("localhost", 5432, null);
        assertFalse(url.endsWith("/"), "should not end with /");
    }

    @Test
    void buildUrlNullDatabase_greenplumStripsTrailingSlash() {
        String url = DbTypeEnum.GREENPLUM.buildUrl("localhost", 5432, null);
        assertFalse(url.endsWith("/"), "should not end with /");
    }

    @Test
    void shouldUseVerifiedGBase8sDriverWithPortableDefaultUrl() {
        assertEquals("com.gbasedbt.jdbc.IfxDriver", DbTypeEnum.GBASE8S.getDriverClass());
        assertEquals(
                "jdbc:gbasedbt-sqli://127.0.0.1:9088/magic_test:INFORMIXSERVER=myserver;",
                DbTypeEnum.GBASE8S.buildUrl("127.0.0.1", 9088, "magic_test")
        );
    }

    @Test
    void shouldBuildGBase8sUrlFromConfigurableAdvancedProperties() {
        String properties = """
                {"extraParams":"INFORMIXSERVER=gbase01&DB_LOCALE=zh_CN.utf8&CLIENT_LOCALE=zh_CN.utf8"}
                """;

        assertEquals(
                "jdbc:gbasedbt-sqli://127.0.0.1:9088/magic_test:INFORMIXSERVER=gbase01;DB_LOCALE=zh_CN.utf8;CLIENT_LOCALE=zh_CN.utf8;",
                DbTypeEnum.GBASE8S.buildUrl("127.0.0.1", 9088, "magic_test", properties)
        );
    }

    @Test
    void shouldAcceptGBaseServerAliasFromDriverProperties() {
        String properties = """
                {"driverProps":[{"key":"GBASEDBTSERVER","value":"gbase01"},{"key":"IFX_LOCK_MODE_WAIT","value":"30"}]}
                """;

        assertEquals(
                "jdbc:gbasedbt-sqli://db-host:9088/testdb:GBASEDBTSERVER=gbase01;IFX_LOCK_MODE_WAIT=30;",
                DbTypeEnum.GBASE8S.buildUrl("db-host", 9088, "testdb", properties)
        );
    }

    @Test
    void getSupportedTypesContains38Types() {
        List<DbTypeEnum> types = DbTypeEnum.getSupportedTypes();
        assertEquals(38, types.size());
    }

    @Test
    void getSupportedTypesContainsExpectedEntries() {
        List<DbTypeEnum> types = DbTypeEnum.getSupportedTypes();
        assertTrue(types.contains(DbTypeEnum.MYSQL));
        assertTrue(types.contains(DbTypeEnum.POSTGRESQL));
        assertTrue(types.contains(DbTypeEnum.GREENPLUM));
        assertTrue(types.contains(DbTypeEnum.DUCKDB));
        assertTrue(types.contains(DbTypeEnum.CLICKHOUSE));
    }
}
