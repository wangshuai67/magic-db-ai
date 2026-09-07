package com.magicsqlai.service.impl;

import com.magicsqlai.common.SqlDialectHelper;
import com.magicsqlai.mapper.DataSourceMapper;
import com.magicsqlai.service.DataSourcePasswordCrypto;
import com.magicsqlai.service.MetadataService;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;
import org.springframework.jdbc.core.JdbcTemplate;

import java.lang.reflect.Method;
import java.util.Arrays;
import java.util.List;

import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.Mockito.*;

/**
 * Oracle 11g 兼容性防回归：OFFSET/FETCH FIRST 是 12c+ 语法，11g 报 ORA-00933。
 * 数据浏览（SqlExecutorServiceImpl）、数据对比（DataCompareServiceImpl）、
 * 数据传输（DataTransferServiceImpl）、数据生成器（DataGeneratorServiceImpl）
 * 四条链路对 Oracle 系（Oracle/DM/OceanBase Oracle）都必须改走 ROWNUM。
 * SqlExecutorServiceImpl.buildPaginatedSql 的用例见 SqlExecutorPaginationDialectTest。
 */
class OracleRownumPaginationTest {

    // ── SqlDialectHelper.isOracleFamily ─────────────────────────────────────

    @ParameterizedTest
    @ValueSource(strings = {"ORACLE", "Oracle", "oracle", "DM", "OCEANBASE_ORACLE", "OceanBase_Oracle"})
    void isOracleFamily_oracleDialects_true(String dbType) {
        assertTrue(SqlDialectHelper.isOracleFamily(dbType), dbType);
    }

    @ParameterizedTest
    @ValueSource(strings = {"MYSQL", "POSTGRESQL", "SQLSERVER", "DB2", "OCEANBASE", "H2"})
    void isOracleFamily_otherDialects_false(String dbType) {
        assertFalse(SqlDialectHelper.isOracleFamily(dbType), dbType);
    }

    // ── DataCompareServiceImpl.buildChecksumSql / fetchChecksumBatch ───────

    @ParameterizedTest
    @ValueSource(strings = {"ORACLE", "DM", "OCEANBASE_ORACLE"})
    void compare_checksumSql_oracleFamily_usesRownumDoubleWrap(String dbType) throws Exception {
        String sql = invokeBuildChecksumSql(dbType);
        assertTrue(sql.contains("ROWNUM <= ?"), sql);
        assertTrue(sql.contains("chk_rn_ > ?"), sql);
        assertFalse(sql.contains("FETCH FIRST"), dbType + " 不应再生成 12c+ 语法: " + sql);
        // 绑定顺序约定：先 ROWNUM 上限（offset+batchSize），后 rn 下界（offset）
        assertTrue(sql.indexOf("ROWNUM <= ?") < sql.indexOf("chk_rn_ > ?"), sql);
        // ORDER BY 必须留在最内层子查询里，ROWNUM 过滤才作用在已排序结果上
        assertTrue(sql.indexOf("ORDER BY") < sql.indexOf("ROWNUM <= ?"), sql);
    }

    @Test
    void compare_checksumSql_db2_keepsFetchFirst() throws Exception {
        String sql = invokeBuildChecksumSql("DB2");
        assertTrue(sql.contains("OFFSET ? ROWS FETCH FIRST ? ROWS ONLY"), sql);
    }

    @Test
    void compare_fetchChecksumBatch_oracle_bindsUpperBoundThenOffset() throws Exception {
        DataCompareServiceImpl service = new DataCompareServiceImpl(
                mock(MetadataService.class), mock(DataSourceMapper.class), mock(DataSourcePasswordCrypto.class));
        JdbcTemplate jdbc = mock(JdbcTemplate.class);
        final Object[][] captured = new Object[1][];
        when(jdbc.queryForList(anyString(), any(Object[].class))).thenAnswer(inv -> {
            Object[] a = inv.getArguments();
            captured[0] = Arrays.copyOfRange(a, 1, a.length);
            return List.of();
        });

        Method m = DataCompareServiceImpl.class.getDeclaredMethod(
                "fetchChecksumBatch", JdbcTemplate.class, String.class, String.class,
                long.class, int.class, List.class);
        m.setAccessible(true);
        m.invoke(service, jdbc, "SELECT ... ROWNUM <= ? ... chk_rn_ > ?", "ORACLE", 5000L, 5000, List.of("ID"));

        assertArrayEquals(new Object[]{10000, 5000}, captured[0],
                "Oracle 绑定顺序必须是 (offset+batchSize, offset)");
    }

    // ── DataTransferServiceImpl.buildFetchSql ───────────────────────────────

    @ParameterizedTest
    @ValueSource(strings = {"ORACLE", "DM", "OCEANBASE_ORACLE"})
    void transfer_fetchSql_oracleFamily_usesRownumDoubleWrap(String dbType) throws Exception {
        String sql = invokeBuildFetchSql(dbType, "\"EMP\"", " ORDER BY \"ID\"", 2000, 1000);
        // 行号别名用常量而非字面量：别名本身是实现细节（带 magic_dt_ 前缀防撞业务列名），
        // 断言要盯的是 ROWNUM 双层包装结构和边界值，不是别名叫什么。
        String rn = DataTransferServiceImpl.ORACLE_PAGE_ROW_ALIAS;
        assertEquals("SELECT * FROM (SELECT t_.*, ROWNUM " + rn + " FROM (SELECT * FROM \"EMP\" ORDER BY \"ID\") t_"
                + " WHERE ROWNUM <= 3000) WHERE " + rn + " > 2000", sql);
    }

    @Test
    void transfer_fetchSql_db2_keepsFetchFirstClause() throws Exception {
        String sql = invokeBuildFetchSql("DB2", "\"EMP\"", " ORDER BY \"ID\"", 20, 10);
        assertTrue(sql.endsWith("OFFSET 20 ROWS FETCH FIRST 10 ROWS ONLY"), sql);
    }

    @Test
    void transfer_fetchSql_mysql_keepsLimitOffset() throws Exception {
        String sql = invokeBuildFetchSql("MYSQL", "`emp`", " ORDER BY `id`", 20, 10);
        assertTrue(sql.endsWith("LIMIT 10 OFFSET 20"), sql);
    }

    // ── DataGeneratorServiceImpl.buildDistinctRefValuesSql ─────────────────

    @ParameterizedTest
    @ValueSource(strings = {"ORACLE", "DM", "OCEANBASE_ORACLE"})
    void generator_refValuesSql_oracleFamily_usesRownum(String dbType) {
        String sql = DataGeneratorServiceImpl.buildDistinctRefValuesSql(dbType, "DEPT", "ID");
        assertTrue(sql.contains("ROWNUM <= 10000"), sql);
        assertFalse(sql.contains("LIMIT"), sql);
    }

    @Test
    void generator_refValuesSql_sqlserver_usesTop() {
        String sql = DataGeneratorServiceImpl.buildDistinctRefValuesSql("SQLSERVER", "DEPT", "ID");
        assertTrue(sql.contains("TOP 10000"), sql);
        assertFalse(sql.contains("LIMIT"), sql);
    }

    @Test
    void generator_refValuesSql_mysql_keepsLimit() {
        String sql = DataGeneratorServiceImpl.buildDistinctRefValuesSql("MYSQL", "DEPT", "ID");
        assertTrue(sql.endsWith("LIMIT 10000"), sql);
    }

    // ── helpers ─────────────────────────────────────────────────────────────

    private String invokeBuildChecksumSql(String dbType) throws Exception {
        DataCompareServiceImpl service = new DataCompareServiceImpl(
                mock(MetadataService.class), mock(DataSourceMapper.class), mock(DataSourcePasswordCrypto.class));
        Method m = DataCompareServiceImpl.class.getDeclaredMethod(
                "buildChecksumSql", String.class, String.class, String.class, List.class, List.class);
        m.setAccessible(true);
        return (String) m.invoke(service, dbType, null, "EMP", List.of("ID"), List.of("ID", "NAME"));
    }

    private String invokeBuildFetchSql(String dbType, String quotedTable, String orderByClause,
                                       int offset, int limit) throws Exception {
        DataTransferServiceImpl service = new DataTransferServiceImpl(
                mock(MetadataService.class), mock(DataSourceMapper.class), mock(DataSourcePasswordCrypto.class));
        Method m = DataTransferServiceImpl.class.getDeclaredMethod(
                "buildFetchSql", String.class, String.class, String.class, int.class, int.class);
        m.setAccessible(true);
        return (String) m.invoke(service, dbType, quotedTable, orderByClause, offset, limit);
    }
}
