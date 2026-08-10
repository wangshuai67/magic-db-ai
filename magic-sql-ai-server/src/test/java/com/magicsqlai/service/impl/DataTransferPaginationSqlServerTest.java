package com.magicsqlai.service.impl;

import org.junit.jupiter.api.Test;

import java.lang.reflect.Method;

import static org.junit.jupiter.api.Assertions.*;

/**
 * DataTransferServiceImpl SQL Server 分页方言单测。
 *
 * 回归：SQL Server OFFSET/FETCH 语法要求必须有 ORDER BY，
 * 无主键表传输时需补占位排序 ORDER BY (SELECT NULL)，否则报语法错。
 */
class DataTransferPaginationSqlServerTest {

    private final DataTransferServiceImpl service = new DataTransferServiceImpl(null, null, null);

    @Test
    void buildPaginationClause_sqlServer_withOrderBy_noPlaceholder() throws Exception {
        String clause = callBuildPaginationClause("SQLSERVER", 100, 50, true);

        assertEquals(" OFFSET 100 ROWS FETCH NEXT 50 ROWS ONLY", clause,
                "有外部 ORDER BY 时不应补占位排序");
        assertFalse(clause.contains("SELECT NULL"), "不应出现占位排序");
    }

    @Test
    void buildPaginationClause_sqlServer_withoutOrderBy_addsPlaceholder() throws Exception {
        String clause = callBuildPaginationClause("SQLSERVER", 0, 10, false);

        assertTrue(clause.startsWith(" ORDER BY (SELECT NULL)"),
                "无外部 ORDER BY 时必须补占位排序，避免 OFFSET 语法错");
        assertTrue(clause.contains("OFFSET 0 ROWS FETCH NEXT 10 ROWS ONLY"),
                "必须生成 OFFSET...FETCH NEXT 标准语法");
    }

    @Test
    void buildPaginationClause_sqlServer_caseInsensitive() throws Exception {
        String upper = callBuildPaginationClause("SQLSERVER", 20, 5, false);
        String lower = callBuildPaginationClause("sqlserver", 20, 5, false);
        String mixed = callBuildPaginationClause("SqlServer", 20, 5, false);

        assertEquals(upper, lower, "方言判断应忽略大小写");
        assertEquals(upper, mixed, "SQL Server / sqlserver / SqlServer 应归一化到同一分支");
    }

    @Test
    void buildFetchSql_sqlServer_withPrimaryKey_usesPkOrder() throws Exception {
        String sql = callBuildFetchSql("SQLSERVER", "[dbo].[users]", " ORDER BY [id]", 50, 20);

        assertTrue(sql.startsWith("SELECT * FROM [dbo].[users] ORDER BY [id]"),
                "有主键时应用主键排序");
        assertFalse(sql.contains("SELECT NULL"),
                "有真实 ORDER BY 时不应补占位排序");
        assertTrue(sql.contains("OFFSET 50 ROWS FETCH NEXT 20 ROWS ONLY"),
                "SQL Server 分页必须用 OFFSET...FETCH NEXT 语法");
    }

    @Test
    void buildFetchSql_sqlServer_noPrimaryKey_addsPlaceholder() throws Exception {
        String sql = callBuildFetchSql("SQLSERVER", "[dbo].[logs]", "", 0, 100);

        assertTrue(sql.contains("ORDER BY (SELECT NULL)"),
                "无主键时必须补占位排序，否则 OFFSET 报语法错");
        assertTrue(sql.contains("OFFSET 0 ROWS FETCH NEXT 100 ROWS ONLY"),
                "分页子句必须紧随 ORDER BY");
        assertEquals(1, countOccurrences(sql, "ORDER BY"),
                "只应有一个 ORDER BY（占位排序）");
    }

    @Test
    void buildPaginationClause_mysql_usesLimit() throws Exception {
        String clause = callBuildPaginationClause("MYSQL", 10, 5, false);

        assertEquals(" LIMIT 5 OFFSET 10", clause,
                "MySQL 应使用 LIMIT...OFFSET 语法，不是 FETCH");
        assertFalse(clause.contains("FETCH"), "MySQL 不应出现 FETCH 关键字");
    }

    @Test
    void buildPaginationClause_postgresql_usesLimit() throws Exception {
        String clause = callBuildPaginationClause("POSTGRESQL", 0, 20, false);

        assertEquals(" LIMIT 20 OFFSET 0", clause,
                "PostgreSQL 应使用 LIMIT...OFFSET 语法");
    }

    @Test
    void buildPaginationClause_db2_usesFetchFirst() throws Exception {
        String clause = callBuildPaginationClause("DB2", 5, 10, false);

        assertEquals(" OFFSET 5 ROWS FETCH FIRST 10 ROWS ONLY", clause,
                "DB2 应使用 FETCH FIRST（不是 FETCH NEXT）");
        assertTrue(clause.contains("FETCH FIRST"), "DB2 分页关键字是 FETCH FIRST");
    }

    @Test
    void buildFetchSql_oracle_usesRownumWrapping() throws Exception {
        String sql = callBuildFetchSql("ORACLE", "\"MAGIC_TEST\".\"T_USER\"", " ORDER BY \"ID\"", 10, 5);

        assertTrue(sql.contains("ROWNUM"), "Oracle 分页必须用 ROWNUM 双层包装");
        assertTrue(sql.contains(DataTransferServiceImpl.ORACLE_PAGE_ROW_ALIAS),
                "Oracle 分页应使用防撞名行号别名");
        assertTrue(sql.contains("WHERE ROWNUM <= 15"), "外层包装应限制 offset+limit");
        assertTrue(sql.contains("WHERE " + DataTransferServiceImpl.ORACLE_PAGE_ROW_ALIAS + " > 10"),
                "内层过滤应剥掉前 offset 行");
    }

    // ========== 反射调用 private 方法 ==========

    private String callBuildPaginationClause(String dbType, int offset, int limit, boolean hasOrderBy)
            throws Exception {
        Method m = DataTransferServiceImpl.class.getDeclaredMethod(
                "buildPaginationClause", String.class, int.class, int.class, boolean.class);
        m.setAccessible(true);
        return (String) m.invoke(service, dbType, offset, limit, hasOrderBy);
    }

    private String callBuildFetchSql(String dbType, String quotedTable, String orderByClause, int offset, int limit)
            throws Exception {
        Method m = DataTransferServiceImpl.class.getDeclaredMethod(
                "buildFetchSql", String.class, String.class, String.class, int.class, int.class);
        m.setAccessible(true);
        return (String) m.invoke(service, dbType, quotedTable, orderByClause, offset, limit);
    }

    private int countOccurrences(String text, String substring) {
        int count = 0;
        int idx = 0;
        while ((idx = text.indexOf(substring, idx)) != -1) {
            count++;
            idx += substring.length();
        }
        return count;
    }
}
