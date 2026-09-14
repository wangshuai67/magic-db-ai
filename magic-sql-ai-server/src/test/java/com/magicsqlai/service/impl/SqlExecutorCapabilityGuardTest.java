package com.magicsqlai.service.impl;

import com.magicsqlai.common.BusinessException;
import com.magicsqlai.config.DynamicDataSource;
import com.magicsqlai.config.SqlSafetyConfig;
import com.magicsqlai.dto.ResultQueryDTO;
import com.magicsqlai.dto.SqlExecuteDTO;
import com.magicsqlai.entity.DataSource;
import com.magicsqlai.mapper.DataSourceMapper;
import com.magicsqlai.mapper.SqlHistoryMapper;
import com.magicsqlai.service.DataSourcePasswordCrypto;
import com.magicsqlai.service.SqlSafetyGuardService;
import com.magicsqlai.vo.SqlResultVO;
import com.magicsqlai.vo.SqlSafetyCheckVO;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.mockito.MockedStatic;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.SingleConnectionDataSource;
import org.springframework.test.util.ReflectionTestUtils;

import java.sql.Connection;
import java.sql.ResultSet;
import java.sql.ResultSetMetaData;
import java.sql.Statement;
import java.util.List;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.mockStatic;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

class SqlExecutorCapabilityGuardTest {

    private DataSourceMapper dataSourceMapper;
    private SqlHistoryMapper sqlHistoryMapper;
    private SqlSafetyGuardService sqlSafetyGuardService;
    private SqlSafetyConfig sqlSafetyConfig;
    private SqlExecutorServiceImpl service;

    @BeforeEach
    void setUp() {
        dataSourceMapper = mock(DataSourceMapper.class);
        sqlHistoryMapper = mock(SqlHistoryMapper.class);
        DataSourcePasswordCrypto passwordCrypto = mock(DataSourcePasswordCrypto.class);
        sqlSafetyGuardService = mock(SqlSafetyGuardService.class);
        sqlSafetyConfig = mock(SqlSafetyConfig.class);
        service = new SqlExecutorServiceImpl(
                dataSourceMapper, sqlHistoryMapper, passwordCrypto, sqlSafetyGuardService, sqlSafetyConfig);
        ReflectionTestUtils.setField(service, "defaultMaxRows", 500);
        ReflectionTestUtils.setField(service, "hardMaxRows", 100_000);
        ReflectionTestUtils.setField(service, "maxQueryTimeoutSecs", 3600);
        ReflectionTestUtils.setField(service, "maxFetchSize", 10_000);
        when(passwordCrypto.decryptIfPresent(any())).thenReturn("");
        when(sqlSafetyConfig.isGuardEnabled()).thenReturn(false);
    }

    @Test
    void conservativeProfileRejectsDmlDdlTransactionsAndArbitraryRoutineBeforeJdbc() {
        for (String sql : List.of(
                "INSERT INTO t VALUES (1)",
                "UPDATE t SET value = 1",
                "DELETE FROM t",
                "CREATE TABLE t (id INT)",
                "CALL unsafe_proc()")) {
            BusinessException error = assertThrows(
                    BusinessException.class,
                    () -> service.execute(dto("KWDB", sql, false)));
            assertEquals(422, error.getCode());
            assertTrue(error.getMessage().startsWith("[能力清单]"), error.getMessage());
        }

        BusinessException transactionError = assertThrows(
                BusinessException.class,
                () -> service.execute(dto("TRINO", "SELECT 1", true)));
        assertEquals(422, transactionError.getCode());
        assertTrue(transactionError.getMessage().contains("事务执行"), transactionError.getMessage());
        verify(sqlSafetyGuardService, never()).inspect(any(), any());
    }

    @Test
    void clickHouseRegularDmlIsRejectedButServerImportGuardAllowsIt() {
        BusinessException regular = assertThrows(
                BusinessException.class,
                () -> invokeGuard("CLICKHOUSE", "INSERT INTO t VALUES (1)", false));
        assertEquals(422, regular.getCode());
        assertTrue(regular.getMessage().contains("表数据编辑"), regular.getMessage());

        // 导入是仅服务端内部入口：能力清单 importData=true 时允许 INSERT，
        // HTTP 普通 execute 仍由上面的三参数 guard 拒绝。
        ReflectionTestUtils.invokeMethod(
                service,
                "enforceExecutionCapabilities",
                "CLICKHOUSE",
                List.of("INSERT INTO t VALUES (1)"),
                dto("CLICKHOUSE", "INSERT INTO t VALUES (1)", false),
                true);
    }

    @Test
    void mysqlFamilyProfileKeepsWriteCapabilitiesOpen() {
        invokeGuard("MYSQL", "INSERT INTO t VALUES (1)", false);
        invokeGuard("MYSQL", "CREATE TABLE t (id INT)", false);
        invokeGuard("MYSQL", "CALL rebuild_index()", false);
        invokeGuard("MYSQL", "SELECT 1", true);
    }

    @Test
    void unknownAndNoSqlTypesFailClosed() {
        BusinessException unknown = assertThrows(
                BusinessException.class,
                () -> service.execute(dto("FUTURE_DB", "SELECT 1", false)));
        assertEquals(422, unknown.getCode());
        assertTrue(unknown.getMessage().contains("未知数据库类型"), unknown.getMessage());

        BusinessException redis = assertThrows(
                BusinessException.class,
                () -> service.execute(dto("REDIS", "SELECT 1", false)));
        assertEquals(422, redis.getCode());
        assertTrue(redis.getMessage().contains("不支持 SQL 查询"), redis.getMessage());
    }

    @Test
    void verifiedIoTdbAndManticoreReadResultCommandsPassWithoutRoutinePermission() throws Exception {
        assertReadResultCommand("IOTDB", "COUNT TIMESERIES root.**", "iotdb");
        assertReadResultCommand("MANTICORE", "CALL PQ('products', 'laptop')", "manticore");
        verify(sqlSafetyGuardService, never()).inspect(any(), any());
    }

    @Test
    void manticoreReadCallAllowlistIsExact() {
        for (String sql : List.of(
                "CALL KEYWORDS('laptop', 'products')",
                "CALL PQ_ADMIN('products')",
                "EXEC PQ('products', 'laptop')")) {
            BusinessException error = assertThrows(
                    BusinessException.class,
                    () -> service.execute(dto("MANTICORE", sql, false)));
            assertEquals(422, error.getCode());
            assertTrue(error.getMessage().contains("存储过程执行"), error.getMessage());
        }
    }

    @Test
    void safetyGuardKeepsExactManticorePqReadableButInspectsMixedScripts() throws Exception {
        when(sqlSafetyConfig.isGuardEnabled()).thenReturn(true);
        assertReadResultCommand("MANTICORE", "CALL PQ('products', 'laptop')", "manticore");
        verify(sqlSafetyGuardService, never()).inspect(any(), any());

        SqlSafetyCheckVO rejected = new SqlSafetyCheckVO();
        rejected.setSafe(false);
        rejected.setReason("opaque routine");
        when(sqlSafetyGuardService.inspect(any(), any())).thenReturn(rejected);

        BusinessException error = assertThrows(
                BusinessException.class,
                () -> service.execute(dto(
                        "MANTICORE",
                        "CALL PQ('products', 'laptop'); SELECT 1",
                        false)));

        assertEquals(403, error.getCode());
        assertTrue(error.getMessage().contains("安全守卫"), error.getMessage());
        verify(sqlSafetyGuardService).inspect(
                "CALL PQ('products', 'laptop'); SELECT 1",
                "MANTICORE");
    }

    @Test
    void paginatedSelectCountAndResultQueryUseManifestGuards() {
        SqlExecuteDTO page = dto("REDIS", "SELECT 1", false);
        page.setOffset(0);
        page.setLimit(10);
        BusinessException queryError = assertThrows(
                BusinessException.class,
                () -> service.executeSelect(page));
        assertEquals(422, queryError.getCode());

        BusinessException countError = assertThrows(
                BusinessException.class,
                () -> service.countRows(dto("REDIS", "SELECT 1", false)));
        assertEquals(422, countError.getCode());

        ResultQueryDTO resultQuery = resultQuery("REDIS");
        BusinessException resultPageError = assertThrows(
                BusinessException.class,
                () -> service.queryResultPage(resultQuery));
        assertEquals(422, resultPageError.getCode());
        BusinessException resultCountError = assertThrows(
                BusinessException.class,
                () -> service.countResultRows(resultQuery));
        assertEquals(422, resultCountError.getCode());

        ResultQueryDTO unknownResultQuery = resultQuery("FUTURE_DB");
        BusinessException unknownResultPageError = assertThrows(
                BusinessException.class,
                () -> service.queryResultPage(unknownResultQuery));
        assertEquals(422, unknownResultPageError.getCode());
        BusinessException unknownResultCountError = assertThrows(
                BusinessException.class,
                () -> service.countResultRows(unknownResultQuery));
        assertEquals(422, unknownResultCountError.getCode());
    }

    @Test
    void explainUsesManifestGuardAndAllowsSupportedProfile() {
        BusinessException explainError = assertThrows(
                BusinessException.class,
                () -> service.explain(dto("ELASTICSEARCH", "SELECT * FROM logs", false)));
        assertEquals(422, explainError.getCode());
        assertTrue(explainError.getMessage().contains("EXPLAIN"), explainError.getMessage());

        Connection connection = mock(Connection.class);
        Statement statement = mock(Statement.class);
        ResultSet resultSet = mock(ResultSet.class);
        ResultSetMetaData metaData = mock(ResultSetMetaData.class);
        try {
            when(connection.createStatement()).thenReturn(statement);
            when(statement.executeQuery("EXPLAIN SELECT 1")).thenReturn(resultSet);
            when(resultSet.getMetaData()).thenReturn(metaData);
            when(metaData.getColumnCount()).thenReturn(0);
            when(resultSet.next()).thenReturn(false);
        } catch (Exception error) {
            throw new AssertionError(error);
        }
        JdbcTemplate jdbc = new JdbcTemplate(new SingleConnectionDataSource(connection, true));
        try (MockedStatic<DynamicDataSource> mocked = mockStatic(DynamicDataSource.class)) {
            mocked.when(() -> DynamicDataSource.getJdbcTemplate(any())).thenReturn(jdbc);

            SqlResultVO result = service.explain(dto("MYSQL", "SELECT 1", false));

            assertTrue(Boolean.TRUE.equals(result.getSuccess()), result.getMessage());
            try {
                verify(statement).executeQuery("EXPLAIN SELECT 1");
            } catch (Exception error) {
                throw new AssertionError(error);
            }
        }
    }

    private void invokeGuard(String dbType, String sql, boolean transactional) {
        ReflectionTestUtils.invokeMethod(
                service,
                "enforceExecutionCapabilities",
                dbType,
                List.of(sql),
                dto(dbType, sql, transactional));
    }

    private SqlExecuteDTO dto(String dbType, String sql, boolean transactional) {
        stubDataSource(dbType);

        SqlExecuteDTO dto = new SqlExecuteDTO();
        dto.setDataSourceId(1L);
        dto.setSql(sql);
        dto.setTransactional(transactional);
        return dto;
    }

    private ResultQueryDTO resultQuery(String dbType) {
        stubDataSource(dbType);
        ResultQueryDTO dto = new ResultQueryDTO();
        dto.setDataSourceId(1L);
        dto.setBaseSql("SELECT 1 AS value");
        dto.setColumns(List.of("value"));
        dto.setOffset(0);
        dto.setLimit(10);
        return dto;
    }

    private void stubDataSource(String dbType) {
        DataSource dataSource = new DataSource();
        dataSource.setId(1L);
        dataSource.setDbType(dbType);
        when(dataSourceMapper.selectById(1L)).thenReturn(dataSource);
    }

    private void assertReadResultCommand(String dbType, String sql, String value) throws Exception {
        Connection connection = mock(Connection.class);
        Statement statement = mock(Statement.class);
        ResultSet resultSet = mock(ResultSet.class);
        ResultSetMetaData metaData = mock(ResultSetMetaData.class);
        when(connection.createStatement()).thenReturn(statement);
        when(statement.execute(sql)).thenReturn(true);
        when(statement.getResultSet()).thenReturn(resultSet);
        when(resultSet.getMetaData()).thenReturn(metaData);
        when(metaData.getColumnCount()).thenReturn(1);
        when(metaData.getColumnLabel(1)).thenReturn("value");
        when(resultSet.next()).thenReturn(true, false);
        when(resultSet.getObject(1)).thenReturn(value);

        JdbcTemplate jdbc = new JdbcTemplate(new SingleConnectionDataSource(connection, true));
        try (MockedStatic<DynamicDataSource> mocked = mockStatic(DynamicDataSource.class)) {
            mocked.when(() -> DynamicDataSource.getJdbcTemplate(any(), any())).thenReturn(jdbc);
            SqlResultVO result = service.execute(dto(dbType, sql, false));

            assertTrue(Boolean.TRUE.equals(result.getSuccess()), result.getMessage());
            assertEquals("QUERY", result.getSqlType());
            assertEquals(value, result.getData().get(0).get("value"));
        }
    }
}
