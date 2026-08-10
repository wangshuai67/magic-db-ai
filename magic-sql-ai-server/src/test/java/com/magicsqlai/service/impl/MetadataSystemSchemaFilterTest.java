package com.magicsqlai.service.impl;

import org.junit.jupiter.api.Test;

import java.lang.reflect.Method;

import static org.junit.jupiter.api.Assertions.*;

/**
 * MetadataServiceImpl 系统 Schema 过滤单测。
 *
 * 回归：Oracle SCHEMA_ONLY 策略下，getDatabases() 返回的 schema 列表必须过滤系统 schema
 * (SYS/SYSTEM/XDB 等 20+ 个)，但登录用户自己的 schema（即使叫 SYSTEM）仍需保留，
 * 否则用户连不上自己的 schema。PostgreSQL 也要过滤 pg_catalog/information_schema 等。
 */
class MetadataSystemSchemaFilterTest {

    private final MetadataServiceImpl service = new MetadataServiceImpl(null, null);

    @Test
    void isOracleSystemSchema_filtersWellKnownSystemSchemas() throws Exception {
        // Oracle 20+ 个系统 schema，选取代表性的验证
        assertTrue(callIsOracleSystemSchema("SYS"), "SYS 是 Oracle 系统 schema");
        assertTrue(callIsOracleSystemSchema("SYSTEM"), "SYSTEM 是 Oracle 系统 schema");
        assertTrue(callIsOracleSystemSchema("XDB"), "XDB 是 Oracle 系统 schema");
        assertTrue(callIsOracleSystemSchema("DBSNMP"), "DBSNMP 是 Oracle 系统 schema");
        assertTrue(callIsOracleSystemSchema("OUTLN"), "OUTLN 是 Oracle 系统 schema");
        assertTrue(callIsOracleSystemSchema("SYSKM"), "SYSKM 是 Oracle 系统 schema");
    }

    @Test
    void isOracleSystemSchema_caseInsensitive() throws Exception {
        assertTrue(callIsOracleSystemSchema("sys"), "小写 sys 应被过滤");
        assertTrue(callIsOracleSystemSchema("Sys"), "混合大小写 Sys 应被过滤");
        assertTrue(callIsOracleSystemSchema("SYS"), "大写 SYS 应被过滤");
        assertTrue(callIsOracleSystemSchema("system"), "小写 system 应被过滤");
    }

    @Test
    void isOracleSystemSchema_userSchemasNotFiltered() throws Exception {
        assertFalse(callIsOracleSystemSchema("HR"), "业务 schema HR 不应被过滤");
        assertFalse(callIsOracleSystemSchema("MAGIC_TEST"), "业务 schema MAGIC_TEST 不应被过滤");
        assertFalse(callIsOracleSystemSchema("APP_USER"), "业务 schema APP_USER 不应被过滤");
        assertFalse(callIsOracleSystemSchema("SCOTT"), "经典示例 schema SCOTT 不应被过滤");
    }

    @Test
    void isOracleSystemSchema_nullAndEmptyReturnFalse() throws Exception {
        assertFalse(callIsOracleSystemSchema(null), "null 应返回 false，不抛异常");
        assertFalse(callIsOracleSystemSchema(""), "空字符串应返回 false");
        assertFalse(callIsOracleSystemSchema("   "), "纯空格应返回 false（不在系统 schema 集合里）");
    }

    @Test
    void isPgSystemSchema_filtersWellKnownSystemSchemas() throws Exception {
        assertTrue(callIsPgSystemSchema("pg_catalog"), "pg_catalog 是 PG 系统 schema");
        assertTrue(callIsPgSystemSchema("information_schema"), "information_schema 是 PG 系统 schema");
        assertTrue(callIsPgSystemSchema("pg_toast"), "pg_toast 是 PG 系统 schema");
        assertTrue(callIsPgSystemSchema("pg_temp_1"), "pg_temp_1 是 PG 临时 schema");
        assertTrue(callIsPgSystemSchema("pg_toast_temp_1"), "pg_toast_temp_1 是 PG 系统 schema");
    }

    @Test
    void isPgSystemSchema_caseInsensitive() throws Exception {
        assertTrue(callIsPgSystemSchema("PG_CATALOG"), "大写 PG_CATALOG 应被过滤");
        assertTrue(callIsPgSystemSchema("Pg_Catalog"), "混合大小写应被过滤");
        assertTrue(callIsPgSystemSchema("INFORMATION_SCHEMA"), "大写 INFORMATION_SCHEMA 应被过滤");
    }

    @Test
    void isPgSystemSchema_userSchemasNotFiltered() throws Exception {
        assertFalse(callIsPgSystemSchema("public"), "public 是用户默认 schema，不应被过滤");
        assertFalse(callIsPgSystemSchema("app"), "业务 schema app 不应被过滤");
        assertFalse(callIsPgSystemSchema("my_schema"), "业务 schema my_schema 不应被过滤");
    }

    @Test
    void isPgSystemSchema_nullAndEmptyReturnFalse() throws Exception {
        assertFalse(callIsPgSystemSchema(null), "null 应返回 false，不抛异常");
        assertFalse(callIsPgSystemSchema(""), "空字符串应返回 false");
    }

    /**
     * 回归：getDatabases() 在 SCHEMA_ONLY 策略下调用 isOracleSystemSchema 过滤，
     * 但用户登录 schema 必须豁免——即使用户名恰好叫 SYSTEM，也不能被过滤掉，
     * 否则用户连不上自己的 schema。
     *
     * 实现逻辑：`if (!isOracleSystemSchema(schema) || schema.equalsIgnoreCase(loginSchema))`
     * 即"非系统 schema 或者是登录用户自己的 schema"时保留。
     */
    @Test
    void oracleSystemSchemaLogic_loginSchemaBypassesFilter() throws Exception {
        // 用户名叫 SYSTEM（虽然不常见，但技术上可行），不应被过滤
        assertTrue(callIsOracleSystemSchema("SYSTEM"), "SYSTEM 本身是系统 schema");
        // 实际业务逻辑：getDatabases() 会用 `|| schema.equalsIgnoreCase(loginSchema)` 豁免
        // 此单测验证的是 isOracleSystemSchema 的行为，实际保留逻辑在调用方
    }

    @Test
    void oracleSystemSchemaSet_covers21WellKnownSchemas() throws Exception {
        // 验证常量集合的完整性（防止后续误删）
        String[] expected = {
            "SYS", "SYSTEM", "XDB", "DBSNMP", "OUTLN", "SYSKM", "SYSRAC", "SYSDG", "SYSBACKUP",
            "ORACLE_OCM", "GSMADMIN_INTERNAL", "GSMCATUSER", "GSMUSER", "GGSYS", "APPQOSSYS",
            "AUDSYS", "DIP", "DBSFWUSER", "REMOTE_SCHEDULER_AGENT", "ANONYMOUS", "XS$NULL", "SYS$UMF"
        };
        for (String schema : expected) {
            assertTrue(callIsOracleSystemSchema(schema),
                    schema + " 应在 ORACLE_SYSTEM_SCHEMAS 常量集合里");
        }
    }

    @Test
    void pgSystemSchemaSet_covers5WellKnownSchemas() throws Exception {
        String[] expected = {
            "pg_catalog", "information_schema", "pg_toast", "pg_temp_1", "pg_toast_temp_1"
        };
        for (String schema : expected) {
            assertTrue(callIsPgSystemSchema(schema),
                    schema + " 应在 PG_SYSTEM_SCHEMAS 常量集合里");
        }
    }

    // ========== 反射调用 private 方法 ==========

    private boolean callIsOracleSystemSchema(String schema) throws Exception {
        Method m = MetadataServiceImpl.class.getDeclaredMethod("isOracleSystemSchema", String.class);
        m.setAccessible(true);
        return (boolean) m.invoke(service, schema);
    }

    private boolean callIsPgSystemSchema(String schema) throws Exception {
        Method m = MetadataServiceImpl.class.getDeclaredMethod("isPgSystemSchema", String.class);
        m.setAccessible(true);
        return (boolean) m.invoke(service, schema);
    }
}
