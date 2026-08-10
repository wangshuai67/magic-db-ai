package com.magicsqlai.service.impl;

import com.magicsqlai.service.impl.DatabaseObjectMetadataServiceImpl.ObjectQuery;
import com.magicsqlai.vo.DbObjectInfoVO;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;

import java.sql.Timestamp;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertNull;
import static org.junit.jupiter.api.Assertions.assertTrue;

/**
 * P0-A：强类型对象枚举的 SQL 构造与行映射断言。
 * 全部针对纯函数，不需要真实数据库。
 */
class DatabaseObjectMetadataServiceImplTest {

    private static Map<String, Object> row(Object... kv) {
        Map<String, Object> map = new LinkedHashMap<>();
        for (int i = 0; i < kv.length; i += 2) {
            map.put(String.valueOf(kv[i]), kv[i + 1]);
        }
        return map;
    }

    // ==================== Oracle ====================

    @Test
    @DisplayName("Oracle 枚举包含 PACKAGE 与 PACKAGE BODY，owner 与类型均为绑定参数")
    void oracleQueryCoversPackages() {
        ObjectQuery query = DatabaseObjectMetadataServiceImpl.oracleObjectQuery(
                "HR", DatabaseObjectMetadataServiceImpl.resolveKinds(null));

        assertTrue(query.sql().contains("FROM ALL_OBJECTS"));
        assertTrue(query.sql().contains("WHERE OWNER = ?"), "owner 必须绑定参数");
        assertFalse(query.sql().contains("'HR'"), "owner 不得拼接进 SQL");
        assertTrue(query.sql().contains("OBJECT_TYPE IN (?, ?, ?, ?)"), "对象类型必须绑定参数");
        assertEquals(List.of("HR", "PROCEDURE", "FUNCTION", "PACKAGE", "PACKAGE BODY"), query.args());
    }

    @Test
    @DisplayName("Oracle 单一类型过滤只绑定该类型")
    void oracleQuerySingleKind() {
        ObjectQuery query = DatabaseObjectMetadataServiceImpl.oracleObjectQuery(
                "HR", DatabaseObjectMetadataServiceImpl.resolveKinds("package_body"));

        assertTrue(query.sql().contains("OBJECT_TYPE IN (?)"));
        assertEquals(List.of("HR", "PACKAGE BODY"), query.args());
    }

    @Test
    @DisplayName("PACKAGE BODY 归一化为 package_body，STATUS 映射为 valid")
    void oracleRowMapping() {
        List<DbObjectInfoVO> objects = DatabaseObjectMetadataServiceImpl.mapOracleRows(List.of(
                row("OBJECT_NAME", "ORDER_PKG", "OBJECT_TYPE", "PACKAGE", "OWNER", "HR",
                        "STATUS", "VALID",
                        "CREATED", Timestamp.valueOf("2026-01-02 03:04:05"),
                        "LAST_DDL_TIME", Timestamp.valueOf("2026-02-03 04:05:06")),
                row("OBJECT_NAME", "ORDER_PKG", "OBJECT_TYPE", "PACKAGE BODY", "OWNER", "HR",
                        "STATUS", "INVALID", "CREATED", null, "LAST_DDL_TIME", null),
                row("OBJECT_NAME", "F_CALC", "OBJECT_TYPE", "FUNCTION", "OWNER", "HR",
                        "STATUS", "", "CREATED", null, "LAST_DDL_TIME", null)));

        assertEquals(3, objects.size());

        DbObjectInfoVO pkg = objects.get(0);
        assertEquals("package", pkg.getObjectType());
        assertEquals("PACKAGE", pkg.getSignature(), "原生类型保留在 signature");
        assertEquals("HR", pkg.getSchemaName());
        assertEquals(Boolean.TRUE, pkg.getValid());
        assertEquals("2026-01-02T03:04:05", pkg.getCreatedAt());
        assertEquals("2026-02-03T04:05:06", pkg.getUpdatedAt());

        DbObjectInfoVO body = objects.get(1);
        assertEquals("package_body", body.getObjectType(), "PACKAGE BODY 必须归一化");
        assertEquals("ORDER_PKG", body.getName(), "Package 与 Package Body 同名时作为两条对象返回");
        assertEquals(Boolean.FALSE, body.getValid());
        assertNull(body.getCreatedAt());

        assertNull(objects.get(2).getValid(), "未知 STATUS 必须降级为 null，不得默认 true");
    }

    // ==================== SQL Server ====================

    @Test
    @DisplayName("SQL Server 函数覆盖 FS/FT、过程覆盖 PC，schema 为绑定参数")
    void sqlServerQueryCoversClrTypes() {
        ObjectQuery query = DatabaseObjectMetadataServiceImpl.sqlServerObjectQuery(
                "SalesDb", "dbo", DatabaseObjectMetadataServiceImpl.resolveKinds(null));

        assertTrue(query.sql().contains("[SalesDb].sys.objects"));
        assertTrue(query.sql().contains("[SalesDb].sys.schemas"));
        assertTrue(query.sql().contains("MS_Description"), "注释必须取 MS_Description");
        assertTrue(query.sql().contains("s.name = ?"), "schema 必须绑定参数");
        assertFalse(query.sql().contains("'dbo'"), "schema 不得拼接进 SQL");
        assertTrue(query.sql().contains("o.type IN (?, ?, ?, ?, ?, ?, ?)"));
        assertEquals(List.of("P", "PC", "FN", "IF", "TF", "FS", "FT", "dbo"), query.args());
    }

    @Test
    @DisplayName("SQL Server 仅查函数时包含 FS/FT，不含过程类型")
    void sqlServerFunctionOnly() {
        ObjectQuery query = DatabaseObjectMetadataServiceImpl.sqlServerObjectQuery(
                null, "dbo", DatabaseObjectMetadataServiceImpl.resolveKinds("function"));

        assertEquals(List.of("FN", "IF", "TF", "FS", "FT", "dbo"), query.args());
        assertTrue(query.sql().contains("FROM sys.objects o"), "库名为空时不加 catalog 前缀");
    }

    @Test
    @DisplayName("catalog 含空格或右括号时安全引用")
    void sqlServerCatalogQuoting() {
        ObjectQuery spaced = DatabaseObjectMetadataServiceImpl.sqlServerObjectQuery(
                "Sales DB", "dbo", List.of("procedure"));
        assertTrue(spaced.sql().contains("[Sales DB].sys.objects"));

        ObjectQuery tricky = DatabaseObjectMetadataServiceImpl.sqlServerObjectQuery(
                "we]ird", "dbo", List.of("procedure"));
        assertTrue(tricky.sql().contains("[we]]ird].sys.objects"));
    }

    @Test
    @DisplayName("SQL Server 默认 schema 为 dbo")
    void sqlServerDefaultSchema() {
        assertEquals("dbo", DatabaseObjectMetadataServiceImpl.effectiveSqlServerSchema(null));
        assertEquals("dbo", DatabaseObjectMetadataServiceImpl.effectiveSqlServerSchema("  "));
        assertEquals("sales", DatabaseObjectMetadataServiceImpl.effectiveSqlServerSchema("sales"));
    }

    @Test
    @DisplayName("SQL Server 行映射：类型归一化、注释、时间、CLR 不可编辑")
    void sqlServerRowMapping() {
        List<DbObjectInfoVO> objects = DatabaseObjectMetadataServiceImpl.mapSqlServerRows(List.of(
                row("OBJECT_NAME", "usp_sync", "OBJECT_TYPE", "P ", "SCHEMA_NAME", "dbo",
                        "CREATED_AT", Timestamp.valueOf("2026-03-04 05:06:07"),
                        "UPDATED_AT", Timestamp.valueOf("2026-03-05 05:06:07"),
                        "OBJECT_COMMENT", " 同步过程 "),
                row("OBJECT_NAME", "clr_proc", "OBJECT_TYPE", "PC", "SCHEMA_NAME", "dbo",
                        "CREATED_AT", null, "UPDATED_AT", null, "OBJECT_COMMENT", null),
                row("OBJECT_NAME", "clr_fn", "OBJECT_TYPE", "FS", "SCHEMA_NAME", "sales",
                        "CREATED_AT", null, "UPDATED_AT", null, "OBJECT_COMMENT", "  ")));

        DbObjectInfoVO proc = objects.get(0);
        assertEquals("procedure", proc.getObjectType());
        assertEquals("P", proc.getSignature(), "char(2) 尾随空格必须去掉");
        assertEquals("同步过程", proc.getComment());
        assertEquals("2026-03-04T05:06:07", proc.getCreatedAt());
        assertEquals("2026-03-05T05:06:07", proc.getUpdatedAt());
        assertEquals(Boolean.TRUE, proc.getEditable());
        assertNull(proc.getValid(), "SQL Server 不提供 valid，必须为 null");

        assertEquals("procedure", objects.get(1).getObjectType());
        assertEquals(Boolean.FALSE, objects.get(1).getEditable(), "CLR 过程源码不可编辑");

        DbObjectInfoVO clrFn = objects.get(2);
        assertEquals("function", clrFn.getObjectType());
        assertEquals("sales", clrFn.getSchemaName(), "必须返回数据库真实 schema");
        assertEquals(Boolean.FALSE, clrFn.getEditable());
        assertNull(clrFn.getComment(), "空白注释归一化为 null");
    }

    // ==================== 类型归一化 ====================

    @Test
    @DisplayName("对象类型过滤归一化，未知类型返回空避免全量扫描")
    void resolveKindsNormalization() {
        assertEquals(List.of("procedure", "function", "package", "package_body"),
                DatabaseObjectMetadataServiceImpl.resolveKinds(null));
        assertEquals(List.of("procedure", "function", "package", "package_body"),
                DatabaseObjectMetadataServiceImpl.resolveKinds("  "));
        assertEquals(List.of("procedure", "function", "package", "package_body"),
                DatabaseObjectMetadataServiceImpl.resolveKinds("ALL"));
        assertEquals(List.of("package_body"), DatabaseObjectMetadataServiceImpl.resolveKinds("PACKAGE BODY"));
        assertEquals(List.of("package_body"), DatabaseObjectMetadataServiceImpl.resolveKinds("package-body"));
        assertEquals(List.of(), DatabaseObjectMetadataServiceImpl.resolveKinds("table"));
    }

    @Test
    @DisplayName("方言识别覆盖 Oracle 家族与 SQL Server 别名")
    void dialectDetection() {
        assertTrue(DatabaseObjectMetadataServiceImpl.isOracleFamily("ORACLE"));
        assertTrue(DatabaseObjectMetadataServiceImpl.isOracleFamily("oceanbase_oracle"));
        assertTrue(DatabaseObjectMetadataServiceImpl.isOracleFamily("DM"));
        assertFalse(DatabaseObjectMetadataServiceImpl.isOracleFamily("MYSQL"));
        assertTrue(DatabaseObjectMetadataServiceImpl.isSqlServer("SQLSERVER"));
        assertTrue(DatabaseObjectMetadataServiceImpl.isSqlServer("sql_server"));
        assertFalse(DatabaseObjectMetadataServiceImpl.isSqlServer("POSTGRESQL"));
    }
}
