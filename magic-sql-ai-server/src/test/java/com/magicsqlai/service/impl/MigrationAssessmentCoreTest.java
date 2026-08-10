package com.magicsqlai.service.impl;

import com.magicsqlai.common.TypeMappingHelper;
import org.junit.jupiter.api.Test;

import static org.junit.jupiter.api.Assertions.*;

/**
 * MigrationAssessmentService 核心逻辑单元测试
 */
class MigrationAssessmentCoreTest {

    @Test
    void typeMapping_MySQLToKingbase_shouldMapCorrectly() {
        // TINYINT -> SMALLINT
        var result = TypeMappingHelper.mapType("TINYINT", "MYSQL", "KINGBASE_ES");
        assertEquals("SMALLINT", result.getTargetType());
        assertNull(result.getWarning());

        // DATETIME -> TIMESTAMP
        result = TypeMappingHelper.mapType("DATETIME", "MYSQL", "KINGBASE_ES");
        assertEquals("TIMESTAMP", result.getTargetType());
        assertNull(result.getWarning());

        // LONGTEXT -> TEXT
        result = TypeMappingHelper.mapType("LONGTEXT", "MYSQL", "KINGBASE_ES");
        assertEquals("TEXT", result.getTargetType());
        assertNull(result.getWarning());
    }

    @Test
    void typeMapping_OracleToDM_shouldPassThrough() {
        // Oracle -> DM 同族,无转换
        var result = TypeMappingHelper.mapType("VARCHAR2", "ORACLE", "DM");
        assertEquals("VARCHAR2", result.getTargetType());
        assertNull(result.getWarning());

        result = TypeMappingHelper.mapType("NUMBER", "ORACLE", "DAMENG");
        assertEquals("NUMBER", result.getTargetType());
        assertNull(result.getWarning());
    }

    @Test
    void typeMapping_MySQLToDM_shouldUseOracleTarget() {
        // MySQL -> DM 走 Oracle 目标族映射
        var result = TypeMappingHelper.mapType("TEXT", "MYSQL", "DM");
        assertEquals("CLOB", result.getTargetType());
        assertNull(result.getWarning());

        result = TypeMappingHelper.mapType("TINYINT", "MYSQL", "DM");
        assertEquals("NUMBER(3)", result.getTargetType());
        assertNull(result.getWarning());

        result = TypeMappingHelper.mapType("DATETIME", "MYSQL", "DM");
        assertEquals("TIMESTAMP", result.getTargetType());
        assertNull(result.getWarning());
    }

    @Test
    void typeMapping_OracleToKingbase_shouldMapToPG() {
        // Oracle -> Kingbase 走 Oracle->PG 映射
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
    void typeMapping_enumAndSet_shouldWarn() {
        // ENUM/SET 需要手动处理
        var result = TypeMappingHelper.mapType("ENUM", "MYSQL", "KINGBASE");
        assertTrue(result.getWarning() != null && result.getWarning().contains("手动"));

        result = TypeMappingHelper.mapType("SET", "MYSQL", "OPENGAUSS");
        assertTrue(result.getWarning() != null && result.getWarning().contains("手动"));
    }
}
