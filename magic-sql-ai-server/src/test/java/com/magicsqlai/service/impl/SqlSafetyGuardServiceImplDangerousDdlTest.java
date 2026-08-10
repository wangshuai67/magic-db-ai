package com.magicsqlai.service.impl;

import com.magicsqlai.config.SqlSafetyConfig;
import com.magicsqlai.service.analyzer.DruidSqlAnalyzer;
import com.magicsqlai.vo.SqlSafetyCheckVO;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;

import static org.junit.jupiter.api.Assertions.*;

class SqlSafetyGuardServiceImplDangerousDdlTest {

    private SqlSafetyGuardServiceImpl guard;
    private SqlSafetyConfig config;

    @BeforeEach
    void setUp() {
        config = new SqlSafetyConfig();
        config.setGuardEnabled(true);
        config.setReadOnlyDefault(true);
        guard = new SqlSafetyGuardServiceImpl(config, new DruidSqlAnalyzer());
    }

    @Test
    void dropTable_shouldBeBlocked() {
        SqlSafetyCheckVO r = guard.inspect("DROP TABLE users");
        assertFalse(r.isSafe());
        assertEquals("HIGH", r.getRiskLevel());
    }

    @Test
    void truncateTable_shouldBeBlocked() {
        SqlSafetyCheckVO r = guard.inspect("TRUNCATE TABLE orders");
        assertFalse(r.isSafe());
        assertEquals("HIGH", r.getRiskLevel());
    }

    @Test
    void dropWithLeadingComment_shouldBeBlocked() {
        SqlSafetyCheckVO r = guard.inspect("/* safe comment */ DROP VIEW v1");
        assertFalse(r.isSafe());
        assertEquals("HIGH", r.getRiskLevel());
    }

    @Test
    void selectWithDropInIdentifier_shouldBeSafe() {
        SqlSafetyCheckVO r = guard.inspect("SELECT drop_column FROM users");
        assertTrue(r.isSafe());
    }
}
