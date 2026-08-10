package com.magicsqlai.common;

import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;

import static org.junit.jupiter.api.Assertions.*;

/**
 * 版本对判定测试：覆盖用户明确点名的迁移路径
 * MySQL 5.5 -> OceanBase 4.x / MySQL 8 -> OceanBase 3.x / SQL Server -> OceanBase|金仓|达梦
 */
class DbVersionPairTest {

    @Test
    @DisplayName("MySQL 5.5 -> OceanBase 4.x: 源为旧版，目标为新版")
    void mysql55ToOceanBase4x() {
        String sourceVersion = "5.5.62";
        String targetVersion = "4.2.1";

        assertTrue(DbVersionHelper.isMySql55OrOlder(sourceVersion));
        assertFalse(DbVersionHelper.isMySql8OrNewer(sourceVersion));

        assertTrue(DbVersionHelper.isOceanBase4OrNewer(targetVersion));
        assertFalse(DbVersionHelper.isOceanBase3x(targetVersion));
    }

    @Test
    @DisplayName("MySQL 8.0 -> OceanBase 3.x: 高版本到低版本，特性收缩方向")
    void mysql8ToOceanBase3x() {
        String sourceVersion = "8.0.30-log";
        String targetVersion = "3.1.4";

        assertTrue(DbVersionHelper.isMySql8OrNewer(sourceVersion));
        assertFalse(DbVersionHelper.isMySql55OrOlder(sourceVersion));

        assertTrue(DbVersionHelper.isOceanBase3x(targetVersion));
        assertFalse(DbVersionHelper.isOceanBase4OrNewer(targetVersion));
    }

    @Test
    @DisplayName("源/目标版本判定必须独立：同一版本串不应同时满足两侧断言")
    void sourceAndTargetPredicatesAreIndependent() {
        // 这是之前的缺陷根源：把源版本传给目标断言会得到恒假/恒真的死分支
        String mysql8 = "8.0.30";
        // MySQL 8.0 的版本串喂给 OceanBase 3.x 断言必定为 false —— 若代码这样写，分支永远进不去
        assertFalse(DbVersionHelper.isOceanBase3x(mysql8),
                "MySQL 8.0 版本串不应被判定为 OceanBase 3.x");

        String oracle12c = "12.1.0.2.0";
        // Oracle 12c 的版本串喂给 isDM8OrNewer 会得到 true(12>=8) —— 反而让 DM7 分支被跳过
        assertTrue(DbVersionHelper.isDM8OrNewer(oracle12c),
                "Oracle 12c 版本串会被误判为 DM8+，证明必须用独立的 targetVersion");
    }

    @Test
    @DisplayName("SQL Server 2012+ 判定")
    void sqlServerVersions() {
        assertTrue(DbVersionHelper.isSqlServer2012OrNewer("11.0.7001.0"));   // 2012
        assertTrue(DbVersionHelper.isSqlServer2012OrNewer("15.0.2000.5"));   // 2019
        assertFalse(DbVersionHelper.isSqlServer2012OrNewer("10.50.6000.34")); // 2008 R2
    }

    @Test
    @DisplayName("达梦 DM7 / DM8 目标版本判定")
    void dmTargetVersions() {
        assertFalse(DbVersionHelper.isDM8OrNewer("7.6.0.197"));
        assertTrue(DbVersionHelper.isDM8OrNewer("8.1.2.128"));
        // 前端下拉可能只传主版本号
        assertTrue(DbVersionHelper.isDM8OrNewer("DM8"));
        assertFalse(DbVersionHelper.isDM8OrNewer("DM7"));
        assertTrue(DbVersionHelper.isDM8OrNewer("8"));
        assertFalse(DbVersionHelper.isDM8OrNewer("7"));
    }

    @Test
    @DisplayName("人大金仓 V8R3 / V8R6 目标版本判定")
    void kingbaseTargetVersions() {
        assertTrue(DbVersionHelper.isKingbaseV8R6OrNewer("V8R6C7B0036"));
        assertTrue(DbVersionHelper.isKingbaseV8R6OrNewer("V8R6"));
        assertFalse(DbVersionHelper.isKingbaseV8R6OrNewer("V8R3C1B0031"));
        assertFalse(DbVersionHelper.isKingbaseV8R6OrNewer("V8R3"));
    }

    @Test
    @DisplayName("目标版本为空时所有版本断言应为 false，触发『未指定目标版本』提示")
    void nullTargetVersionYieldsFalse() {
        assertFalse(DbVersionHelper.isOceanBase3x(null));
        assertFalse(DbVersionHelper.isOceanBase4OrNewer(null));
        assertFalse(DbVersionHelper.isDM8OrNewer(null));
        assertFalse(DbVersionHelper.isKingbaseV8R6OrNewer(null));
        assertFalse(DbVersionHelper.isOceanBase3x(""));
        assertFalse(DbVersionHelper.isDM8OrNewer(""));
    }

    @Test
    @DisplayName("前端下拉传入的 OceanBase 主版本值应可解析")
    void oceanBaseMajorOnlyValues() {
        assertTrue(DbVersionHelper.isOceanBase3x("3"));
        assertTrue(DbVersionHelper.isOceanBase4OrNewer("4"));
        assertFalse(DbVersionHelper.isOceanBase3x("4"));
        assertFalse(DbVersionHelper.isOceanBase4OrNewer("3"));
    }
}
