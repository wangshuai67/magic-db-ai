package com.magicsqlai.common;

import org.junit.jupiter.api.Test;

import static org.junit.jupiter.api.Assertions.*;

/**
 * DbVersionHelper 单元测试
 */
class DbVersionHelperTest {

    @Test
    void parseVersion_standardFormat_shouldParse() {
        int[] v = DbVersionHelper.parseVersion("5.7.36");
        assertArrayEquals(new int[]{5, 7, 36}, v);

        v = DbVersionHelper.parseVersion("8.0.30");
        assertArrayEquals(new int[]{8, 0, 30}, v);

        v = DbVersionHelper.parseVersion("12.1.0.2.0");
        assertArrayEquals(new int[]{12, 1, 0}, v);
    }

    @Test
    void parseVersion_withSuffix_shouldParse() {
        int[] v = DbVersionHelper.parseVersion("8.0.30-log");
        assertArrayEquals(new int[]{8, 0, 30}, v);

        v = DbVersionHelper.parseVersion("OceanBase 4.2.1");
        assertArrayEquals(new int[]{4, 2, 1}, v);

        v = DbVersionHelper.parseVersion("PostgreSQL 14.5 on x86_64");
        assertArrayEquals(new int[]{14, 5, 0}, v);
    }

    @Test
    void parseVersion_invalidFormat_shouldReturnNull() {
        assertNull(DbVersionHelper.parseVersion(null));
        assertNull(DbVersionHelper.parseVersion("invalid"));
        assertNull(DbVersionHelper.parseVersion(""));
    }

    @Test
    void isMySql55OrOlder_shouldIdentify() {
        assertTrue(DbVersionHelper.isMySql55OrOlder("5.5.62"));
        assertTrue(DbVersionHelper.isMySql55OrOlder("5.1.73"));
        assertFalse(DbVersionHelper.isMySql55OrOlder("5.6.50"));
        assertFalse(DbVersionHelper.isMySql55OrOlder("5.7.36"));
        assertFalse(DbVersionHelper.isMySql55OrOlder("8.0.30"));
    }

    @Test
    void isMySql8OrNewer_shouldIdentify() {
        assertTrue(DbVersionHelper.isMySql8OrNewer("8.0.30"));
        assertTrue(DbVersionHelper.isMySql8OrNewer("8.1.0"));
        assertFalse(DbVersionHelper.isMySql8OrNewer("5.7.36"));
        assertFalse(DbVersionHelper.isMySql8OrNewer("5.5.62"));
    }

    @Test
    void isOceanBase3x_shouldIdentify() {
        assertTrue(DbVersionHelper.isOceanBase3x("3.1.4"));
        assertTrue(DbVersionHelper.isOceanBase3x("3.2.3"));
        assertFalse(DbVersionHelper.isOceanBase3x("4.0.0"));
        assertFalse(DbVersionHelper.isOceanBase3x("2.2.77"));
    }

    @Test
    void isOceanBase4OrNewer_shouldIdentify() {
        assertTrue(DbVersionHelper.isOceanBase4OrNewer("4.0.0"));
        assertTrue(DbVersionHelper.isOceanBase4OrNewer("4.2.1"));
        assertTrue(DbVersionHelper.isOceanBase4OrNewer("5.0.0"));
        assertFalse(DbVersionHelper.isOceanBase4OrNewer("3.2.3"));
    }

    @Test
    void isDM8OrNewer_shouldIdentify() {
        assertTrue(DbVersionHelper.isDM8OrNewer("8.1.2.128"));
        assertTrue(DbVersionHelper.isDM8OrNewer("8.0.0"));
        assertFalse(DbVersionHelper.isDM8OrNewer("7.6.0.197"));
    }

    @Test
    void isOracle12cOrNewer_shouldIdentify() {
        assertTrue(DbVersionHelper.isOracle12cOrNewer("12.1.0.2.0"));
        assertTrue(DbVersionHelper.isOracle12cOrNewer("12.2.0.1.0"));
        assertTrue(DbVersionHelper.isOracle12cOrNewer("19.3.0.0.0"));
        assertTrue(DbVersionHelper.isOracle12cOrNewer("21.3.0.0.0"));
        assertFalse(DbVersionHelper.isOracle12cOrNewer("11.2.0.4.0"));
    }

    @Test
    void isKingbaseV8R6OrNewer_shouldIdentify() {
        assertTrue(DbVersionHelper.isKingbaseV8R6OrNewer("V8R6C7B0036"));
        assertTrue(DbVersionHelper.isKingbaseV8R6OrNewer("V8R7C1"));
        assertFalse(DbVersionHelper.isKingbaseV8R6OrNewer("V8R3C3"));
        assertFalse(DbVersionHelper.isKingbaseV8R6OrNewer("V8R2C6"));
    }

    @Test
    void isSqlServer2012OrNewer_shouldIdentify() {
        assertTrue(DbVersionHelper.isSqlServer2012OrNewer("11.0.2100.60")); // SQL Server 2012
        assertTrue(DbVersionHelper.isSqlServer2012OrNewer("13.0.5026.0"));  // SQL Server 2016
        assertTrue(DbVersionHelper.isSqlServer2012OrNewer("14.0.3048.4"));  // SQL Server 2017
        assertFalse(DbVersionHelper.isSqlServer2012OrNewer("10.50.6000.34")); // SQL Server 2008 R2
    }

    @Test
    void isPostgreSQL10OrNewer_shouldIdentify() {
        assertTrue(DbVersionHelper.isPostgreSQL10OrNewer("10.23"));
        assertTrue(DbVersionHelper.isPostgreSQL10OrNewer("12.14"));
        assertTrue(DbVersionHelper.isPostgreSQL10OrNewer("14.5"));
        assertFalse(DbVersionHelper.isPostgreSQL10OrNewer("9.6.24"));
    }
}
