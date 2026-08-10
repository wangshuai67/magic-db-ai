package com.magicsqlai.common;

import org.junit.jupiter.api.Test;
import static org.junit.jupiter.api.Assertions.*;

/**
 * TypeMappingHelper 单元测试
 */
class TypeMappingHelperTest {

    @Test
    void testOracleToDM_shouldMapWithoutWarnings() {
        // Oracle -> DM (达梦) 应当视为同族，无需转换
        var result = TypeMappingHelper.mapType("VARCHAR2", "ORACLE", "DM");
        assertEquals("VARCHAR2", result.getTargetType());
        assertNull(result.getWarning(), "Oracle->DM should not generate warnings for VARCHAR2");

        result = TypeMappingHelper.mapType("NUMBER", "ORACLE", "DM");
        assertEquals("NUMBER", result.getTargetType());
        assertNull(result.getWarning());

        result = TypeMappingHelper.mapType("CLOB", "ORACLE", "DM");
        assertEquals("CLOB", result.getTargetType());
        assertNull(result.getWarning());
    }

    @Test
    void testDMToOracle_shouldMapWithoutWarnings() {
        // DM -> Oracle 反向迁移同样应当无缝
        var result = TypeMappingHelper.mapType("VARCHAR2", "DM", "ORACLE");
        assertEquals("VARCHAR2", result.getTargetType());
        assertNull(result.getWarning());
    }

    @Test
    void testMySQLToKingbase_shouldApplyPGMappings() {
        // MySQL -> Kingbase (金仓) 应当走 MySQL->PG 映射
        var result = TypeMappingHelper.mapType("TINYINT", "MYSQL", "KINGBASE");
        assertEquals("SMALLINT", result.getTargetType());
        assertNull(result.getWarning());

        result = TypeMappingHelper.mapType("DATETIME", "MYSQL", "KINGBASE_ES");
        assertEquals("TIMESTAMP", result.getTargetType());
        assertNull(result.getWarning());

        result = TypeMappingHelper.mapType("LONGTEXT", "MYSQL", "KINGBASE");
        assertEquals("TEXT", result.getTargetType());
        assertNull(result.getWarning());
    }

    @Test
    void testMySQLToDM_shouldApplyOracleMappings() {
        // MySQL -> DM 应当走 MySQL->Oracle 路径（当前无显式映射，会走通用目标族映射）
        var result = TypeMappingHelper.mapType("TEXT", "MYSQL", "DM");
        assertEquals("CLOB", result.getTargetType());
        assertNull(result.getWarning());

        result = TypeMappingHelper.mapType("DATETIME", "MYSQL", "DM");
        assertEquals("TIMESTAMP", result.getTargetType());
        assertNull(result.getWarning());

        result = TypeMappingHelper.mapType("TINYINT", "MYSQL", "DM");
        assertEquals("NUMBER(3)", result.getTargetType());
        assertNull(result.getWarning());
    }

    @Test
    void testOracleToKingbase_shouldMapToPostgreSQL() {
        // Oracle -> Kingbase 应当走 Oracle->PG 映射
        var result = TypeMappingHelper.mapType("VARCHAR2", "ORACLE", "KINGBASE");
        assertEquals("VARCHAR", result.getTargetType());
        assertNull(result.getWarning());

        result = TypeMappingHelper.mapType("CLOB", "ORACLE", "KINGBASE_ES");
        assertEquals("TEXT", result.getTargetType());
        assertNull(result.getWarning());

        result = TypeMappingHelper.mapType("NUMBER", "ORACLE", "KINGBASE");
        assertEquals("NUMERIC", result.getTargetType());
        assertNull(result.getWarning());
    }

    @Test
    void testDamengVariant_shouldRecognizeAsOracle() {
        // DAMENG 作为 DM 的别名也应被识别
        var result = TypeMappingHelper.mapType("VARCHAR2", "DAMENG", "ORACLE");
        assertEquals("VARCHAR2", result.getTargetType());
        assertNull(result.getWarning());
    }
}
