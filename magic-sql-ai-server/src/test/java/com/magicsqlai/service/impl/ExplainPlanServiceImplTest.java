package com.magicsqlai.service.impl;

import com.magicsqlai.common.BusinessException;
import com.magicsqlai.common.DbContextSwitcher;
import com.magicsqlai.config.DynamicDataSource;
import com.magicsqlai.dto.SqlExecuteDTO;
import com.magicsqlai.entity.DataSource;
import com.magicsqlai.mapper.DataSourceMapper;
import com.magicsqlai.service.DataSourcePasswordCrypto;
import com.magicsqlai.service.SqlExecutionRegistry;
import com.magicsqlai.vo.ExplainPlanVO;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.mockito.MockedStatic;
import org.springframework.jdbc.core.ConnectionCallback;
import org.springframework.jdbc.core.JdbcTemplate;

import java.sql.Connection;
import java.sql.ResultSet;
import java.sql.ResultSetMetaData;
import java.sql.SQLException;
import java.sql.Statement;
import java.util.ArrayList;
import java.util.Collections;
import java.util.IdentityHashMap;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.TimeUnit;
import java.util.function.Consumer;

import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.ArgumentMatchers.*;
import static org.mockito.Mockito.*;

/**
 * ExplainPlanServiceImpl 单元测试。
 * 覆盖各方言 EXPLAIN 分支：MySQL JSON/表格、PostgreSQL JSON、SQLite、Oracle、
 * SQL Server、ClickHouse、通用文本 fallback，以及异常路径。
 * 通过 mockStatic 拦截 DynamicDataSource / DbContextSwitcher，jdbc 返回预置结果，
 * 不依赖真实数据库。
 */
class ExplainPlanServiceImplTest {

    private DataSourceMapper dataSourceMapper;
    private DataSourcePasswordCrypto passwordCrypto;
    private ExplainPlanServiceImpl service;
    private JdbcTemplate jdbc;
    private Connection connection;
    private SqlExecutionRegistry executionRegistry;
    private List<Statement> statements;
    private Map<Statement, Integer> statementTimeouts;
    private Consumer<Statement> statementCustomizer;

    private MockedStatic<DynamicDataSource> dynamicDataSourceMock;
    private MockedStatic<DbContextSwitcher> dbContextSwitcherMock;

    @BeforeEach
    @SuppressWarnings({"rawtypes", "unchecked"})
    void setUp() throws Exception {
        dataSourceMapper = mock(DataSourceMapper.class);
        passwordCrypto = mock(DataSourcePasswordCrypto.class);
        jdbc = mock(JdbcTemplate.class);
        connection = mock(Connection.class);
        executionRegistry = new SqlExecutionRegistry();
        statements = Collections.synchronizedList(new ArrayList<>());
        statementTimeouts = Collections.synchronizedMap(new IdentityHashMap<>());
        statementCustomizer = ignored -> { };
        service = new ExplainPlanServiceImpl(dataSourceMapper, passwordCrypto, executionRegistry);

        when(passwordCrypto.decryptIfPresent(any())).thenReturn("pw");
        when(connection.createStatement()).thenAnswer(ignored -> createStatement());
        when(jdbc.execute(any(ConnectionCallback.class))).thenAnswer(invocation -> {
            ConnectionCallback callback = invocation.getArgument(0);
            return callback.doInConnection(connection);
        });

        dynamicDataSourceMock = mockStatic(DynamicDataSource.class);
        dynamicDataSourceMock.when(() -> DynamicDataSource.getJdbcTemplate(any(), any()))
                .thenReturn(jdbc);
        dbContextSwitcherMock = mockStatic(DbContextSwitcher.class);
    }

    @AfterEach
    void tearDown() {
        dynamicDataSourceMock.close();
        dbContextSwitcherMock.close();
    }

    private void stubDataSource(String dbType) {
        DataSource ds = new DataSource();
        ds.setId(1L);
        ds.setDbType(dbType);
        ds.setPassword("enc");
        when(dataSourceMapper.selectById(1L)).thenReturn(ds);
    }

    private SqlExecuteDTO dto(String sql) {
        SqlExecuteDTO dto = new SqlExecuteDTO();
        dto.setDataSourceId(1L);
        dto.setSql(sql);
        return dto;
    }

    private Statement createStatement() throws Exception {
        Statement statement = mock(Statement.class);
        statements.add(statement);
        doAnswer(invocation -> {
            statementTimeouts.put(statement, invocation.getArgument(0));
            return null;
        }).when(statement).setQueryTimeout(anyInt());
        when(statement.executeQuery(anyString())).thenAnswer(invocation ->
                resultSet(queryRows(invocation.getArgument(0))));
        when(statement.execute(anyString())).thenAnswer(invocation -> {
            jdbc.execute((String) invocation.getArgument(0));
            return false;
        });
        statementCustomizer.accept(statement);
        return statement;
    }

    private List<Map<String, Object>> queryRows(String sql) {
        if (sql.startsWith("EXPLAIN FORMAT=JSON")) {
            String value = jdbc.queryForObject(sql, String.class);
            Map<String, Object> row = new LinkedHashMap<>();
            row.put("EXPLAIN", value);
            return List.of(row);
        }
        return jdbc.queryForList(sql);
    }

    private ResultSet resultSet(List<Map<String, Object>> rows) throws Exception {
        List<Map<String, Object>> safeRows = rows == null ? List.of() : rows;
        List<String> columns = safeRows.isEmpty()
                ? List.of()
                : new ArrayList<>(safeRows.get(0).keySet());
        ResultSetMetaData metadata = mock(ResultSetMetaData.class);
        when(metadata.getColumnCount()).thenReturn(columns.size());
        when(metadata.getColumnLabel(anyInt())).thenAnswer(invocation ->
                columns.get((int) invocation.getArgument(0) - 1));
        when(metadata.getColumnName(anyInt())).thenAnswer(invocation ->
                columns.get((int) invocation.getArgument(0) - 1));

        ResultSet resultSet = mock(ResultSet.class);
        int[] index = {-1};
        when(resultSet.next()).thenAnswer(ignored -> ++index[0] < safeRows.size());
        when(resultSet.getMetaData()).thenReturn(metadata);
        when(resultSet.getObject(anyInt())).thenAnswer(invocation ->
                safeRows.get(index[0]).get(columns.get((int) invocation.getArgument(0) - 1)));
        return resultSet;
    }

    // ── 数据源不存在 ────────────────────────────────────────────────────────

    @Test
    void explain_dataSourceNotFound_throwsBusinessException() {
        when(dataSourceMapper.selectById(1L)).thenReturn(null);
        BusinessException ex = assertThrows(BusinessException.class,
                () -> service.explain(dto("SELECT 1")));
        assertTrue(ex.getMessage().contains("数据源不存在"));
    }

    // ── MySQL: EXPLAIN FORMAT=JSON ──────────────────────────────────────────

    @Test
    void explain_mysqlJson_parsesNodesAndFlagsFullScan() {
        stubDataSource("MYSQL");
        // parseMySQLBlock 直接从传入的 query_block 读取 table_name/access_type，不下钻 table 子节点
        String json = "{\"query_block\":{\"table_name\":\"users\"," +
                "\"access_type\":\"ALL\",\"rows_examined_per_scan\":1000," +
                "\"cost_info\":{\"read_cost\":\"12.34\"},\"using_filesort\":true}}";
        when(jdbc.queryForObject(startsWith("EXPLAIN FORMAT=JSON"), eq(String.class))).thenReturn(json);

        ExplainPlanVO vo = service.explain(dto("SELECT * FROM users"));

        assertEquals(json, vo.getRawText());
        assertNotNull(vo.getNodes());
        assertFalse(vo.getNodes().isEmpty());
        ExplainPlanVO.PlanNode node = vo.getNodes().stream()
                .filter(n -> "users".equals(n.getTable())).findFirst().orElse(null);
        assertNotNull(node, "应解析出 users 表节点");
        assertEquals("FULL TABLE SCAN", node.getOperation());
        assertEquals(1000L, node.getRows());
        assertTrue(node.isWarn(), "ALL + filesort 应标记为告警节点");
        assertTrue(node.getExtra().contains("filesort"));
    }

    @Test
    void explain_stripsLeadingStaticExplainKeyword() {
        stubDataSource("MYSQL");
        when(jdbc.queryForObject(anyString(), eq(String.class)))
                .thenReturn("{\"query_block\":{\"table\":{\"table_name\":\"t\",\"access_type\":\"ref\"}}}");

        service.explain(dto("/* lead */ EXPLAIN /* static */ SELECT * FROM t"));

        verify(jdbc).queryForObject("EXPLAIN FORMAT=JSON SELECT * FROM t", String.class);
    }

    @Test
    void explain_rejectsAnalyzeVariantsBeforeJdbcExecution() {
        String[] forbidden = {
                "EXPLAIN ANALYZE SELECT * FROM t",
                "/* lead */ eXpLaIn /* middle */\n AnAlYzE SELECT * FROM t",
                "EXPLAIN (ANALYZE, FORMAT JSON) SELECT * FROM t"
        };

        for (String sql : forbidden) {
            BusinessException ex = assertThrows(BusinessException.class, () -> service.explain(dto(sql)));
            assertTrue(ex.getMessage().contains("EXPLAIN ANALYZE"), ex.getMessage());
        }
        verifyNoInteractions(dataSourceMapper, jdbc);
    }

    @Test
    void explain_setsTimeoutPerStatementWithoutMutatingSharedJdbcTemplate() {
        stubDataSource("MYSQL");
        when(jdbc.queryForObject(anyString(), eq(String.class)))
                .thenReturn("{\"query_block\":{\"table_name\":\"t\",\"access_type\":\"ref\"}}");
        SqlExecuteDTO first = dto("SELECT * FROM t");
        first.setTimeoutSecs(7);
        SqlExecuteDTO second = dto("SELECT * FROM t");
        second.setTimeoutSecs(13);

        service.explain(first);
        service.explain(second);

        assertEquals(List.of(7, 13), statements.stream().map(statementTimeouts::get).toList());
        verify(jdbc, never()).setQueryTimeout(anyInt());
        verify(jdbc, never()).getQueryTimeout();
    }

    @Test
    void explain_mysqlJsonFails_fallsBackToTabular() {
        stubDataSource("MYSQL");
        when(jdbc.queryForObject(startsWith("EXPLAIN FORMAT=JSON"), eq(String.class)))
                .thenThrow(new RuntimeException("JSON not supported"));
        Map<String, Object> row = new LinkedHashMap<>();
        row.put("id", 1);
        row.put("table", "orders");
        row.put("type", "ALL");
        row.put("rows", 500L);
        row.put("Extra", "Using where");
        when(jdbc.queryForList(startsWith("EXPLAIN "))).thenReturn(List.of(row));

        ExplainPlanVO vo = service.explain(dto("SELECT * FROM orders"));

        assertEquals(1, vo.getNodes().size());
        ExplainPlanVO.PlanNode node = vo.getNodes().get(0);
        assertEquals("orders", node.getTable());
        assertEquals("FULL TABLE SCAN", node.getOperation());
        assertEquals(500L, node.getRows());
        assertTrue(node.isWarn());
    }

    // ── PostgreSQL: static EXPLAIN (FORMAT JSON) ─────────────────────────────

    @Test
    void explain_postgresJson_usesStaticPlanRowsAndParsesNestedPlans() {
        stubDataSource("POSTGRESQL");
        String json = "[{\"Plan\":{\"Node Type\":\"Hash Join\",\"Total Cost\":100.0," +
                "\"Plan Rows\":120,\"Actual Rows\":50,\"Hash Cond\":\"(a.id = b.id)\",\"Plans\":[" +
                "{\"Node Type\":\"Seq Scan\",\"Relation Name\":\"a\",\"Total Cost\":40.0," +
                "\"Plan Rows\":75,\"Actual Rows\":2,\"Filter\":\"(a.x > 1)\"}]}}]";
        Map<String, Object> row = new LinkedHashMap<>();
        row.put("QUERY PLAN", json);
        when(jdbc.queryForList("EXPLAIN (FORMAT JSON) SELECT * FROM a JOIN b ON a.id=b.id"))
                .thenReturn(List.of(row));

        ExplainPlanVO vo = service.explain(dto("SELECT * FROM a JOIN b ON a.id=b.id"));

        verify(jdbc, never()).queryForList(contains("ANALYZE"));
        assertEquals(2, vo.getNodes().size());
        ExplainPlanVO.PlanNode root = vo.getNodes().get(0);
        assertEquals("Hash Join", root.getOperation());
        assertEquals(120L, root.getRows(), "必须读取静态估算 Plan Rows，而非 Actual Rows");
        assertTrue(root.isWarn(), "Hash Join 应标记告警");
        assertEquals(0, root.getDepth());
        ExplainPlanVO.PlanNode child = vo.getNodes().get(1);
        assertEquals("Seq Scan", child.getOperation());
        assertEquals("a", child.getTable());
        assertEquals(75L, child.getRows(), "嵌套节点也必须读取 Plan Rows");
        assertEquals(1, child.getDepth());
        assertTrue(child.isWarn(), "Seq Scan 应标记告警");
        assertTrue(child.getExtra().contains("Filter"));
        assertEquals(100.0, root.getPercent(), 0.001);
    }

    @Test
    void explain_postgresDml_usesPlainFormatJson() {
        stubDataSource("POSTGRESQL");
        String json = "[{\"Plan\":{\"Node Type\":\"Update\",\"Total Cost\":5.0,\"Plan Rows\":0}}]";
        Map<String, Object> row = new LinkedHashMap<>();
        row.put("QUERY PLAN", json);
        when(jdbc.queryForList(startsWith("EXPLAIN (FORMAT JSON)"))).thenReturn(List.of(row));

        ExplainPlanVO vo = service.explain(dto("UPDATE a SET x=1"));

        assertEquals(1, vo.getNodes().size());
        assertEquals("Update", vo.getNodes().get(0).getOperation());
        verify(jdbc, never()).queryForList(contains("ANALYZE"));
    }

    @Test
    void explain_postgresJsonError_fallsBackToStaticText() {
        stubDataSource("POSTGRESQL");
        when(jdbc.queryForList(startsWith("EXPLAIN (FORMAT JSON)"))).thenThrow(new RuntimeException("boom"));
        Map<String, Object> row = new LinkedHashMap<>();
        row.put("QUERY PLAN", "Seq Scan on a  (cost=0.00..1.00 rows=1)");
        when(jdbc.queryForList(argThat(s -> s != null && s.startsWith("EXPLAIN ") && !s.contains("FORMAT"))))
                .thenReturn(List.of(row));

        ExplainPlanVO vo = service.explain(dto("SELECT * FROM a"));

        assertFalse(vo.getNodes().isEmpty());
        verify(jdbc, never()).queryForList(contains("ANALYZE"));
    }

    // ── SQLite / DuckDB: EXPLAIN QUERY PLAN ────────────────────────────────

    @Test
    void explain_sqlite_parsesQueryPlanRowsAndDetectsScan() {
        stubDataSource("SQLITE");
        Map<String, Object> r1 = new LinkedHashMap<>();
        r1.put("id", 2);
        r1.put("parent", 0);
        r1.put("detail", "SCAN TABLE users");
        Map<String, Object> r2 = new LinkedHashMap<>();
        r2.put("id", 3);
        r2.put("parent", 0);
        r2.put("detail", "SEARCH TABLE orders USING INDEX idx_o");
        when(jdbc.queryForList(startsWith("EXPLAIN QUERY PLAN"))).thenReturn(List.of(r1, r2));

        ExplainPlanVO vo = service.explain(dto("SELECT * FROM users"));

        assertEquals(2, vo.getNodes().size());
        assertEquals("SCAN TABLE users", vo.getNodes().get(0).getOperation());
        assertTrue(vo.getNodes().get(0).isWarn(), "无索引全表扫描应告警");
        assertFalse(vo.getNodes().get(1).isWarn(), "USING INDEX 不应告警");
    }

    @Test
    void explain_sqliteError_fallsBackToText() {
        stubDataSource("SQLITE");
        when(jdbc.queryForList(startsWith("EXPLAIN QUERY PLAN"))).thenThrow(new RuntimeException("boom"));
        Map<String, Object> row = new LinkedHashMap<>();
        row.put("detail", "generic plan");
        when(jdbc.queryForList(argThat(s -> s != null && s.startsWith("EXPLAIN ") && !s.contains("QUERY PLAN"))))
                .thenReturn(List.of(row));

        ExplainPlanVO vo = service.explain(dto("SELECT 1"));
        assertFalse(vo.getNodes().isEmpty());
    }

    // ── Oracle / DM: EXPLAIN PLAN FOR ───────────────────────────────────────

    @Test
    void explain_oracle_parsesPlanTableOutput() {
        stubDataSource("ORACLE");
        Map<String, Object> h = new LinkedHashMap<>();
        h.put("PLAN_TABLE_OUTPUT", "---------------------------------");
        Map<String, Object> l1 = new LinkedHashMap<>();
        l1.put("PLAN_TABLE_OUTPUT", "| 0 | SELECT STATEMENT | | |");
        Map<String, Object> l2 = new LinkedHashMap<>();
        l2.put("PLAN_TABLE_OUTPUT", "| 1 | TABLE ACCESS FULL | EMP | |");
        when(jdbc.queryForList(startsWith("SELECT plan_table_output"))).thenReturn(List.of(h, l1, l2));

        ExplainPlanVO vo = service.explain(dto("SELECT * FROM emp"));

        verify(jdbc).execute(startsWith("EXPLAIN PLAN FOR"));
        // 2 条以 | 开头且非分隔线的行
        assertEquals(2, vo.getNodes().size());
        assertTrue(vo.getNodes().get(1).isWarn(), "TABLE ACCESS FULL 应告警");
        assertTrue(vo.getRawText().contains("TABLE ACCESS FULL"));
    }

    @Test
    void explain_dm_currentDeployment_throwsExplicitUnsupported() {
        // DM8 实测（<private-DM-host>:5237）：EXPLAIN PLAN FOR 报 -2007；ET() 需 INI 开启；
        // V$SQL_PLAN 需 DBA。当前部署无法提供计划，必须显式失败而非返回空 data 假成功。
        stubDataSource("DM");

        BusinessException ex = assertThrows(BusinessException.class,
                () -> service.explain(dto("SELECT * FROM \"P_T\"")));
        assertTrue(String.valueOf(ex.getMessage()).contains("DM 当前部署不支持执行计划"));
        verify(jdbc, never()).execute(startsWith("EXPLAIN PLAN FOR"));
        verify(jdbc, never()).execute(contains("DBMS_XPLAN"));
    }

    // ── SQL Server: SET SHOWPLAN_TEXT ───────────────────────────────────────

    @Test
    void explain_sqlServer_parsesShowplanAndTogglesOff() throws Exception {
        stubDataSource("SQLSERVER");
        Map<String, Object> r1 = new LinkedHashMap<>();
        r1.put("StmtText", "  |--Table Scan(OBJECT:([db].[dbo].[t]))");
        when(jdbc.queryForList(argThat(s -> s != null && !s.startsWith("SET")))).thenReturn(List.of(r1));

        ExplainPlanVO vo = service.explain(dto("SELECT * FROM t"));

        verify(jdbc).execute("SET SHOWPLAN_TEXT ON");
        verify(jdbc).execute("SET SHOWPLAN_TEXT OFF");
        verify(connection, times(1)).createStatement();
        Statement statement = statements.get(0);
        var order = inOrder(statement);
        order.verify(statement).setQueryTimeout(30);
        order.verify(statement).execute("SET SHOWPLAN_TEXT ON");
        order.verify(statement).executeQuery("SELECT * FROM t");
        order.verify(statement).execute("SET SHOWPLAN_TEXT OFF");
        assertEquals(1, vo.getNodes().size());
        assertTrue(vo.getNodes().get(0).isWarn(), "TABLE SCAN 应告警");
        assertEquals(1, vo.getNodes().get(0).getDepth(), "缩进 2 空格 → depth 1");
    }

    @Test
    void explain_sqlServerQueryFailure_stillTurnsShowplanOffOnSameStatement() throws Exception {
        stubDataSource("SQLSERVER");
        statementCustomizer = statement -> {
            try {
                when(statement.executeQuery("SELECT 1")).thenThrow(new SQLException("plan failed"));
            } catch (SQLException e) {
                throw new AssertionError(e);
            }
        };

        assertThrows(BusinessException.class, () -> service.explain(dto("SELECT 1")));

        verify(connection, times(1)).createStatement();
        Statement statement = statements.get(0);
        verify(statement).execute("SET SHOWPLAN_TEXT ON");
        verify(statement).execute("SET SHOWPLAN_TEXT OFF");
    }

    @Test
    void explain_sqlServerError_throwsBusinessException() {
        stubDataSource("SQLSERVER");
        doThrow(new RuntimeException("no perm")).when(jdbc).execute("SET SHOWPLAN_TEXT ON");
        assertThrows(BusinessException.class, () -> service.explain(dto("SELECT 1")));
    }

    // ── ClickHouse: EXPLAIN PLAN ────────────────────────────────────────────

    @Test
    void explain_clickHouse_parsesIndentedPlan() {
        stubDataSource("CLICKHOUSE");
        Map<String, Object> r1 = new LinkedHashMap<>();
        r1.put("explain", "Expression");
        Map<String, Object> r2 = new LinkedHashMap<>();
        r2.put("explain", "  ReadFromMergeTree");
        when(jdbc.queryForList(startsWith("EXPLAIN PLAN"))).thenReturn(List.of(r1, r2));

        ExplainPlanVO vo = service.explain(dto("SELECT * FROM t"));

        assertEquals(2, vo.getNodes().size());
        assertEquals("Expression", vo.getNodes().get(0).getOperation());
        assertEquals(1, vo.getNodes().get(1).getDepth());
    }

    @Test
    void explain_clickHouseError_throwsBusinessException() {
        stubDataSource("CLICKHOUSE");
        when(jdbc.queryForList(startsWith("EXPLAIN PLAN"))).thenThrow(new RuntimeException("boom"));
        assertThrows(BusinessException.class, () -> service.explain(dto("SELECT 1")));
    }

    // ── 通用文本 fallback ───────────────────────────────────────────────────

    @Test
    void explain_unknownDbType_usesGenericTextFallback() {
        stubDataSource("H2");
        Map<String, Object> row = new LinkedHashMap<>();
        row.put("PLAN", "SELECT 1 /* direct */");
        when(jdbc.queryForList(startsWith("EXPLAIN "))).thenReturn(List.of(row));

        ExplainPlanVO vo = service.explain(dto("SELECT 1"));

        assertEquals(1, vo.getNodes().size());
        assertEquals("SELECT 1 /* direct */", vo.getNodes().get(0).getOperation());
    }

    @Test
    void explain_genericTextError_throwsBusinessException() {
        stubDataSource("H2");
        when(jdbc.queryForList(startsWith("EXPLAIN "))).thenThrow(new RuntimeException("boom"));
        assertThrows(BusinessException.class, () -> service.explain(dto("SELECT 1")));
    }

    @Test
    void explain_cancelRegistryCancelsAttachedStatementAndAlwaysUnregisters() throws Exception {
        stubDataSource("H2");
        CountDownLatch queryStarted = new CountDownLatch(1);
        CountDownLatch cancelIssued = new CountDownLatch(1);
        statementCustomizer = statement -> {
            try {
                doAnswer(ignored -> {
                    queryStarted.countDown();
                    assertTrue(cancelIssued.await(2, TimeUnit.SECONDS), "取消请求应唤醒阻塞中的 JDBC 查询");
                    throw new SQLException("cancelled");
                }).when(statement).executeQuery("EXPLAIN SELECT 1");
                doAnswer(ignored -> {
                    cancelIssued.countDown();
                    return null;
                }).when(statement).cancel();
            } catch (SQLException e) {
                throw new AssertionError(e);
            }
        };
        SqlExecuteDTO request = dto("SELECT 1");
        request.setExecutionId("explain-cancel-1");
        SqlExecutionRegistry.CancelOutcome[] outcome = new SqlExecutionRegistry.CancelOutcome[1];
        Thread canceller = new Thread(() -> {
            try {
                assertTrue(queryStarted.await(2, TimeUnit.SECONDS));
                outcome[0] = executionRegistry.cancelOrRemember("explain-cancel-1");
            } catch (InterruptedException e) {
                Thread.currentThread().interrupt();
            }
        });
        canceller.start();

        assertThrows(BusinessException.class, () -> service.explain(request));
        canceller.join(2_000L);

        assertEquals(SqlExecutionRegistry.CancelOutcome.CANCELLED, outcome[0]);
        verify(statements.get(0)).cancel();
        assertFalse(executionRegistry.isActive("explain-cancel-1"));
    }

    @Test
    void explain_getJdbcTemplateFails_throwsBusinessException() {
        stubDataSource("MYSQL");
        dynamicDataSourceMock.when(() -> DynamicDataSource.getJdbcTemplate(any(), any()))
                .thenThrow(new java.sql.SQLException("conn refused"));
        BusinessException ex = assertThrows(BusinessException.class,
                () -> service.explain(dto("SELECT 1")));
        assertTrue(ex.getMessage().contains("获取数据源连接失败"));
    }
}
