package com.magicsqlai.service.tool;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.magicsqlai.common.BusinessException;
import com.magicsqlai.dto.SqlExecuteDTO;
import com.magicsqlai.service.DataSourceService;
import com.magicsqlai.service.ExplainPlanService;
import com.magicsqlai.service.MetadataService;
import com.magicsqlai.service.SqlExecutionRegistries;
import com.magicsqlai.service.SqlExecutionRegistry;
import com.magicsqlai.service.SqlExecutorService;
import com.magicsqlai.service.SqlSafetyGuardService;
import com.magicsqlai.service.analyzer.SqlScriptSplitter;
import com.magicsqlai.service.tool.impl.DescribeTableAiTool;
import com.magicsqlai.service.tool.impl.ExecuteSelectAiTool;
import com.magicsqlai.service.tool.impl.ExplainQueryAiTool;
import com.magicsqlai.service.tool.impl.ListTablesAiTool;
import com.magicsqlai.vo.DataSourceVO;
import com.magicsqlai.vo.ExplainPlanVO;
import com.magicsqlai.vo.SqlResultVO;
import com.magicsqlai.vo.SqlSafetyCheckVO;
import com.magicsqlai.vo.TableVO;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.mockito.ArgumentCaptor;

import java.sql.Statement;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.stream.IntStream;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertNotNull;
import static org.junit.jupiter.api.Assertions.assertNull;
import static org.junit.jupiter.api.Assertions.assertTrue;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyLong;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.doAnswer;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

/**
 * 四个只读工具的单元测试。
 *
 * <p>覆盖阶段 B 必测项：参数缺失/类型错误拒绝、dataSourceId 只来自快照、
 * MetadataService 调用正确、execute select 强制只读+limit+maxRows、explain 不支持返回结构化错误、结果裁剪。
 */
class ReadOnlyAiToolsTest {

    private static final long DS_ID = 42L;
    private static final String DB = "sales";
    private static final String SCHEMA = "public";

    private final ObjectMapper objectMapper = new ObjectMapper();
    private final SqlScriptSplitter splitter = new SqlScriptSplitter();

    private MetadataService metadataService;
    private SqlExecutorService sqlExecutorService;
    private ExplainPlanService explainPlanService;
    private SqlSafetyGuardService safetyGuardService;
    private DataSourceService dataSourceService;

    private ListTablesAiTool listTables;
    private DescribeTableAiTool describeTable;
    private ExecuteSelectAiTool executeSelect;
    private ExplainQueryAiTool explainQuery;

    @BeforeEach
    void setUp() {
        metadataService = mock(MetadataService.class);
        sqlExecutorService = mock(SqlExecutorService.class);
        explainPlanService = mock(ExplainPlanService.class);
        safetyGuardService = mock(SqlSafetyGuardService.class);
        dataSourceService = mock(DataSourceService.class);

        when(safetyGuardService.inspect(anyString(), any())).thenReturn(safetyCheck(true));
        DataSourceVO vo = new DataSourceVO();
        vo.setId(DS_ID);
        vo.setDbType("MYSQL");
        when(dataSourceService.getDetail(anyLong())).thenReturn(vo);

        listTables = new ListTablesAiTool(metadataService);
        describeTable = new DescribeTableAiTool(metadataService);
        executeSelect = new ExecuteSelectAiTool(sqlExecutorService, safetyGuardService, splitter, dataSourceService);
        explainQuery = new ExplainQueryAiTool(explainPlanService, safetyGuardService, splitter, dataSourceService);
    }

    private AiToolRegistry registry() {
        return new AiToolRegistry(List.of(listTables, describeTable, executeSelect, explainQuery));
    }

    private AiToolContext context() {
        return new AiToolContext("run-1", "conv-1", DS_ID, DB, SCHEMA, "tab-1", () -> false, null);
    }

    private JsonNode args(String json) {
        try {
            return objectMapper.readTree(json);
        } catch (Exception e) {
            throw new IllegalStateException(e);
        }
    }

    private SqlSafetyCheckVO safetyCheck(boolean readOnly) {
        SqlSafetyCheckVO vo = new SqlSafetyCheckVO();
        vo.setSafe(readOnly);
        vo.setReadOnly(readOnly);
        vo.setRiskLevel(readOnly ? "LOW" : "HIGH");
        vo.setReason(readOnly ? null : "检测到写操作");
        return vo;
    }

    // ── 注册表整体 ───────────────────────────────────────────────────────────

    @Test
    void allFourToolsShouldRegisterWithUniqueReadOnlyDefinitions() {
        AiToolRegistry registry = registry();

        assertEquals(4, registry.size());
        assertTrue(registry.contains("metadata.tables"));
        assertTrue(registry.contains("metadata.table_detail"));
        assertTrue(registry.contains("sql.execute_select"));
        assertTrue(registry.contains("sql.explain"));
        registry.definitions().forEach(definition -> {
            assertTrue(definition.readOnly(), definition.name() + " 必须是只读工具");
            assertNotNull(definition.inputSchema());
            assertTrue(definition.maxResultChars() > 0);
            assertTrue(definition.defaultTimeoutMs() > 0);
        });
        // 重查询不允许并行，避免打满连接池
        assertFalse(registry.definition("sql.execute_select").orElseThrow().parallelSafe());
        assertTrue(registry.definition("metadata.tables").orElseThrow().parallelSafe());
    }

    // ── metadata.tables ─────────────────────────────────────────────────────

    @Test
    void listTablesShouldUseContextSnapshotForConnection() throws Exception {
        when(metadataService.getTables(DS_ID, DB, SCHEMA)).thenReturn(List.of("orders", "order_items", "users"));

        AiToolResult result = listTables.execute(context(), args("{}"));

        assertTrue(result.ok());
        verify(metadataService).getTables(DS_ID, DB, SCHEMA);
        assertEquals(List.of("orders", "order_items", "users"), result.data().get("tables"));
        assertEquals(3, result.data().get("count"));
        assertEquals(false, result.data().get("truncated"));
    }

    @Test
    void listTablesShouldFilterByNamePatternCaseInsensitively() throws Exception {
        when(metadataService.getTables(DS_ID, DB, SCHEMA)).thenReturn(List.of("Orders", "order_items", "users"));

        AiToolResult result = listTables.execute(context(), args("{\"namePattern\":\"ORDER\"}"));

        assertEquals(List.of("Orders", "order_items"), result.data().get("tables"));
    }

    @Test
    void listTablesShouldTruncateAndReportWhenOverLimit() throws Exception {
        List<String> many = IntStream.range(0, 30).mapToObj(i -> "t" + i).toList();
        when(metadataService.getTables(DS_ID, DB, SCHEMA)).thenReturn(many);

        AiToolResult result = listTables.execute(context(), args("{\"limit\":10}"));

        assertEquals(10, result.data().get("count"));
        assertEquals(30, result.data().get("matchedTotal"));
        assertEquals(true, result.data().get("truncated"));
        assertTrue(result.truncated());
        assertTrue(result.summary().contains("30"));
    }

    @Test
    void listTablesShouldRejectModelSuppliedDataSourceId() {
        AiToolRegistry registry = registry();

        AiToolResult result = registry.invoke("metadata.tables", context(),
                args("{\"dataSourceId\":999}"));

        assertFalse(result.ok());
        assertEquals(AiToolErrorCode.TOOL_ARGUMENT_INVALID, result.errorCode());
        assertTrue(result.errorMessage().contains("dataSourceId"));
    }

    @Test
    void listTablesShouldRejectModelSuppliedDatabaseName() {
        AiToolRegistry registry = registry();

        AiToolResult result = registry.invoke("metadata.tables", context(),
                args("{\"databaseName\":\"other_db\"}"));

        assertEquals(AiToolErrorCode.TOOL_ARGUMENT_INVALID, result.errorCode());
    }

    @Test
    void listTablesShouldRejectWrongArgumentTypes() {
        AiToolRegistry registry = registry();

        assertEquals(AiToolErrorCode.TOOL_ARGUMENT_INVALID,
                registry.invoke("metadata.tables", context(), args("{\"namePattern\":123}")).errorCode());
        assertEquals(AiToolErrorCode.TOOL_ARGUMENT_INVALID,
                registry.invoke("metadata.tables", context(), args("{\"limit\":\"20\"}")).errorCode());
        assertEquals(AiToolErrorCode.TOOL_ARGUMENT_INVALID,
                registry.invoke("metadata.tables", context(), args("{\"limit\":0}")).errorCode());
    }

    @Test
    void listTablesShouldRejectMissingDataSourceInContext() {
        AiToolRegistry registry = registry();
        AiToolContext noDataSource = new AiToolContext("run", "conv", null, null, null, null, () -> false, null);

        AiToolResult result = registry.invoke("metadata.tables", noDataSource, args("{}"));

        assertEquals(AiToolErrorCode.TOOL_ARGUMENT_INVALID, result.errorCode());
        assertTrue(result.errorMessage().contains("数据源"));
    }

    // ── metadata.table_detail ───────────────────────────────────────────────

    @Test
    void describeTableShouldProjectOnlyModelRelevantFields() throws Exception {
        when(metadataService.getTableDetail(DS_ID, DB, SCHEMA, "orders")).thenReturn(sampleTable());

        AiToolResult result = describeTable.execute(context(), args("{\"tableName\":\"orders\"}"));

        assertTrue(result.ok());
        verify(metadataService).getTableDetail(DS_ID, DB, SCHEMA, "orders");
        assertEquals("orders", result.data().get("tableName"));
        assertEquals("订单表", result.data().get("tableComment"));
        assertEquals(List.of("id"), result.data().get("primaryKeys"));

        @SuppressWarnings("unchecked")
        List<Map<String, Object>> columns = (List<Map<String, Object>>) result.data().get("columns");
        assertEquals(2, columns.size());
        assertEquals("id", columns.get(0).get("name"));
        assertEquals("BIGINT(20)", columns.get(0).get("type"));
        assertEquals(true, columns.get(0).get("primaryKey"));
        assertEquals(false, columns.get(0).get("nullable"));
        assertEquals("VARCHAR(64)", columns.get(1).get("type"));
        assertEquals("订单号", columns.get(1).get("comment"));
        // UI 专用字段不下发
        assertNull(result.data().get("triggers"));
        assertNull(result.data().get("tableOptions"));
        assertNull(result.data().get("checkConstraints"));

        @SuppressWarnings("unchecked")
        List<Map<String, Object>> indexes = (List<Map<String, Object>>) result.data().get("indexes");
        assertEquals(1, indexes.size());
        assertEquals("uk_no", indexes.get(0).get("indexName"));
        assertEquals(true, indexes.get(0).get("unique"));

        @SuppressWarnings("unchecked")
        List<Map<String, Object>> fks = (List<Map<String, Object>>) result.data().get("foreignKeys");
        assertEquals("customer_id", fks.get(0).get("column"));
        assertEquals("customers", fks.get(0).get("referencedTable"));
    }

    @Test
    void describeTableShouldRejectMissingTableName() {
        AiToolRegistry registry = registry();

        AiToolResult result = registry.invoke("metadata.table_detail", context(), args("{}"));

        assertEquals(AiToolErrorCode.TOOL_ARGUMENT_INVALID, result.errorCode());
        assertTrue(result.errorMessage().contains("tableName"));
    }

    @Test
    void describeTableShouldRejectNonStringTableName() {
        AiToolRegistry registry = registry();

        AiToolResult result = registry.invoke("metadata.table_detail", context(),
                args("{\"tableName\":[\"orders\"]}"));

        assertEquals(AiToolErrorCode.TOOL_ARGUMENT_INVALID, result.errorCode());
        assertTrue(result.errorMessage().contains("字符串"));
    }

    @Test
    void describeTableShouldReportMissingTableAsStructuredError() throws Exception {
        when(metadataService.getTableDetail(anyLong(), any(), any(), anyString())).thenReturn(null);
        AiToolRegistry registry = registry();

        AiToolResult result = registry.invoke("metadata.table_detail", context(),
                args("{\"tableName\":\"ghost\"}"));

        assertFalse(result.ok());
        assertEquals(AiToolErrorCode.TOOL_EXECUTION_FAILED, result.errorCode());
        assertTrue(result.errorMessage().contains("ghost"));
    }

    @Test
    void describeTableShouldTruncateWideTables() throws Exception {
        TableVO wide = new TableVO();
        wide.setTableName("wide");
        List<TableVO.ColumnVO> columns = new ArrayList<>();
        for (int i = 0; i < 200; i++) {
            TableVO.ColumnVO column = new TableVO.ColumnVO();
            column.setColumnName("c" + i);
            column.setDataType("INT");
            columns.add(column);
        }
        wide.setColumns(columns);
        when(metadataService.getTableDetail(anyLong(), any(), any(), anyString())).thenReturn(wide);

        AiToolResult result = describeTable.execute(context(), args("{\"tableName\":\"wide\"}"));

        assertTrue(result.truncated());
        assertEquals(200, result.data().get("columnCount"));
        @SuppressWarnings("unchecked")
        List<Map<String, Object>> projected = (List<Map<String, Object>>) result.data().get("columns");
        assertEquals(120, projected.size());
    }

    @Test
    void describeTableShouldNotLeakConnectionStringOnFailure() throws Exception {
        when(metadataService.getTableDetail(anyLong(), any(), any(), anyString()))
                .thenThrow(new BusinessException(
                        "连接失败 jdbc:mysql://192.0.2.9:3306/sales?user=root&password=Hunter2"));
        AiToolRegistry registry = registry();

        AiToolResult result = registry.invoke("metadata.table_detail", context(),
                args("{\"tableName\":\"orders\"}"));

        assertFalse(result.ok());
        assertFalse(result.errorMessage().contains("Hunter2"), result.errorMessage());
        assertFalse(result.errorMessage().contains("jdbc:mysql"), result.errorMessage());
    }

    // ── sql.execute_select ──────────────────────────────────────────────────

    @Test
    void executeSelectShouldAlwaysSendOffsetLimitAndMaxRows() throws Exception {
        when(sqlExecutorService.executeSelect(any())).thenReturn(sampleResult(2));

        AiToolResult result = executeSelect.execute(context(), args("{\"sql\":\"select id from orders\"}"));

        assertTrue(result.ok());
        ArgumentCaptor<SqlExecuteDTO> captor = ArgumentCaptor.forClass(SqlExecuteDTO.class);
        verify(sqlExecutorService).executeSelect(captor.capture());
        SqlExecuteDTO dto = captor.getValue();
        // offset/limit 同时非 null 才不会 fallback 到通用 execute
        assertEquals(0, dto.getOffset());
        assertEquals(200, dto.getLimit());
        assertEquals(200, dto.getMaxRows());
        assertEquals(DS_ID, dto.getDataSourceId());
        assertEquals(DB, dto.getDatabaseName());
        assertEquals(SCHEMA, dto.getSchemaName());
        assertEquals(Boolean.FALSE, dto.getTransactional());
        assertTrue(dto.getExecutionId().startsWith("agent-sql-"));
        assertEquals(30, dto.getTimeoutSecs());
        verify(sqlExecutorService, never()).execute(any());
    }

    @Test
    void executeSelectShouldPropagateRuntimeExecutionIdAndTimeout() throws Exception {
        when(sqlExecutorService.executeSelect(any())).thenReturn(sampleResult(1));

        AiToolExecutionContext.withSqlExecution("agent-sql-runtime-1", 7,
                () -> executeSelect.execute(context(), args("{\"sql\":\"select 1\"}")));

        ArgumentCaptor<SqlExecuteDTO> captor = ArgumentCaptor.forClass(SqlExecuteDTO.class);
        verify(sqlExecutorService).executeSelect(captor.capture());
        assertEquals("agent-sql-runtime-1", captor.getValue().getExecutionId());
        assertEquals(7, captor.getValue().getTimeoutSecs());
        verify(sqlExecutorService, never()).execute(any());
    }

    @Test
    void executeSelectShouldClampLimitToHardMax() throws Exception {
        when(sqlExecutorService.executeSelect(any())).thenReturn(sampleResult(1));

        executeSelect.execute(context(), args("{\"sql\":\"select 1\",\"limit\":99999}"));

        ArgumentCaptor<SqlExecuteDTO> captor = ArgumentCaptor.forClass(SqlExecuteDTO.class);
        verify(sqlExecutorService).executeSelect(captor.capture());
        assertEquals(1000, captor.getValue().getLimit());
        assertEquals(1000, captor.getValue().getMaxRows());
    }

    @Test
    void executeSelectShouldRejectMultiStatementSql() {
        AiToolRegistry registry = registry();

        AiToolResult result = registry.invoke("sql.execute_select", context(),
                args("{\"sql\":\"select 1; drop table users\"}"));

        assertFalse(result.ok());
        assertEquals(AiToolErrorCode.TOOL_ARGUMENT_INVALID, result.errorCode());
        assertTrue(result.errorMessage().contains("单条"), result.errorMessage());
        verify(sqlExecutorService, never()).executeSelect(any());
        verify(sqlExecutorService, never()).execute(any());
    }

    @Test
    void executeSelectShouldRejectWriteAndDdlStatements() {
        AiToolRegistry registry = registry();
        String[] forbidden = {
                "update orders set status = 1",
                "delete from orders",
                "insert into orders(id) values (1)",
                "drop table orders",
                "truncate table orders",
                "alter table orders add column x int",
                "create table t(id int)"
        };

        for (String sql : forbidden) {
            AiToolResult result = registry.invoke("sql.execute_select", context(),
                    args(objectMapper.createObjectNode().put("sql", sql).toString()));
            assertFalse(result.ok(), "应拒绝: " + sql);
            assertEquals(AiToolErrorCode.TOOL_ARGUMENT_INVALID, result.errorCode(), "应拒绝: " + sql);
        }
        verify(sqlExecutorService, never()).executeSelect(any());
        verify(sqlExecutorService, never()).execute(any());
    }

    @Test
    void executeSelectShouldConsultSafetyGuardRegardlessOfGlobalFlag() throws Exception {
        // 守卫判定非只读时必须拒绝，即使语句以 SELECT 开头（例如 SELECT ... INTO OUTFILE）
        when(safetyGuardService.inspect(anyString(), any())).thenReturn(safetyCheck(false));
        AiToolRegistry registry = registry();

        AiToolResult result = registry.invoke("sql.execute_select", context(),
                args("{\"sql\":\"select * from orders into outfile '/tmp/x'\"}"));

        assertFalse(result.ok());
        assertEquals(AiToolErrorCode.TOOL_ARGUMENT_INVALID, result.errorCode());
        verify(safetyGuardService).inspect(anyString(), eq("MYSQL"));
        verify(sqlExecutorService, never()).executeSelect(any());
    }

    @Test
    void executeSelectShouldRejectMissingSql() {
        AiToolRegistry registry = registry();

        assertEquals(AiToolErrorCode.TOOL_ARGUMENT_INVALID,
                registry.invoke("sql.execute_select", context(), args("{}")).errorCode());
        assertEquals(AiToolErrorCode.TOOL_ARGUMENT_INVALID,
                registry.invoke("sql.execute_select", context(), args("{\"sql\":\"   \"}")).errorCode());
        assertEquals(AiToolErrorCode.TOOL_ARGUMENT_INVALID,
                registry.invoke("sql.execute_select", context(), args("{\"sql\":42}")).errorCode());
    }

    @Test
    void executeSelectShouldReturnColumnsRowsTotalsAndTiming() throws Exception {
        when(sqlExecutorService.executeSelect(any())).thenReturn(sampleResult(2));

        AiToolResult result = executeSelect.execute(context(), args("{\"sql\":\"select id, name from orders\"}"));

        assertEquals(List.of("id", "name"), result.data().get("columns"));
        assertEquals(2, result.data().get("rowCount"));
        assertEquals(120L, result.data().get("totalRows"));
        assertEquals(15L, result.data().get("executionTimeMs"));
        assertTrue(result.summary().contains("2 行"));
        assertTrue(result.summary().contains("15ms"));
    }

    @Test
    void executeSelectShouldMarkTruncatedWhenRowsReachLimit() throws Exception {
        when(sqlExecutorService.executeSelect(any())).thenReturn(sampleResult(5));

        AiToolResult result = executeSelect.execute(context(),
                args("{\"sql\":\"select id, name from orders\",\"limit\":5}"));

        assertTrue(result.truncated());
        assertEquals(true, result.data().get("truncated"));
    }

    @Test
    void executeSelectShouldNotFakeSuccessWhenExecutorReportsFailure() {
        SqlResultVO failed = new SqlResultVO();
        failed.setSuccess(false);
        failed.setMessage("Unknown column 'nope'");
        when(sqlExecutorService.executeSelect(any())).thenReturn(failed);
        AiToolRegistry registry = registry();

        AiToolResult result = registry.invoke("sql.execute_select", context(),
                args("{\"sql\":\"select nope from orders\"}"));

        assertFalse(result.ok());
        assertEquals(AiToolErrorCode.TOOL_EXECUTION_FAILED, result.errorCode());
        assertTrue(result.errorMessage().contains("nope"));
    }

    @Test
    void executeSelectShouldClipOversizedCells() throws Exception {
        SqlResultVO vo = new SqlResultVO();
        vo.setSuccess(true);
        vo.setColumns(List.of("payload"));
        Map<String, Object> row = new LinkedHashMap<>();
        row.put("payload", "y".repeat(2_000));
        vo.setData(List.of(row));
        when(sqlExecutorService.executeSelect(any())).thenReturn(vo);

        AiToolResult result = executeSelect.execute(context(), args("{\"sql\":\"select payload from blobs\"}"));

        @SuppressWarnings("unchecked")
        List<Map<String, Object>> rows = (List<Map<String, Object>>) result.data().get("rows");
        String cell = (String) rows.get(0).get("payload");
        assertTrue(cell.length() < 400, "单元格应被截断，实际长度 " + cell.length());
        assertTrue(cell.endsWith("..."));
    }

    // ── sql.explain ─────────────────────────────────────────────────────────

    @Test
    void explainShouldFlattenPlanTree() throws Exception {
        ExplainPlanVO plan = new ExplainPlanVO();
        ExplainPlanVO.PlanNode child = new ExplainPlanVO.PlanNode();
        child.setOperation("Index Scan");
        child.setTable("orders");
        child.setType("ref");
        child.setRows(10L);
        child.setDepth(1);
        ExplainPlanVO.PlanNode root = new ExplainPlanVO.PlanNode();
        root.setOperation("Nested Loop");
        root.setDepth(0);
        root.setCost(3.5);
        root.setWarn(true);
        root.setChildren(List.of(child));
        plan.setNodes(List.of(root));
        plan.setRawText("{\"query_block\":{}}");
        when(explainPlanService.explain(any())).thenReturn(plan);

        AiToolResult result = explainQuery.execute(context(), args("{\"sql\":\"select * from orders\"}"));

        assertTrue(result.ok());
        assertEquals("MYSQL", result.data().get("dbType"));
        assertEquals(2, result.data().get("nodeCount"));
        @SuppressWarnings("unchecked")
        List<Map<String, Object>> nodes = (List<Map<String, Object>>) result.data().get("nodes");
        assertEquals("Nested Loop", nodes.get(0).get("operation"));
        assertEquals(true, nodes.get(0).get("warn"));
        assertEquals("Index Scan", nodes.get(1).get("operation"));
        assertEquals("ref", nodes.get(1).get("accessType"));
        assertEquals(10L, nodes.get(1).get("rows"));
    }

    @Test
    void explainShouldRejectAnalyzeVariantsWithoutCallingPlanService() {
        AiToolRegistry registry = registry();
        String[] forbidden = {
                "EXPLAIN ANALYZE SELECT * FROM orders",
                "/* lead */ eXpLaIn /* middle */\n  AnAlYzE   SELECT * FROM orders",
                "EXPLAIN (ANALYZE, FORMAT JSON) SELECT * FROM orders"
        };

        for (String sql : forbidden) {
            AiToolResult result = registry.invoke("sql.explain", context(),
                    args(objectMapper.createObjectNode().put("sql", sql).toString()));
            assertFalse(result.ok(), "应拒绝: " + sql);
            assertEquals(AiToolErrorCode.TOOL_ARGUMENT_INVALID, result.errorCode(), "应拒绝: " + sql);
            assertTrue(result.errorMessage().contains("ANALYZE"), result.errorMessage());
        }
        verify(explainPlanService, never()).explain(any());
    }

    @Test
    void explainShouldPropagateExecutionIdTimeoutAndReportJdbcCancellation() throws Exception {
        ExplainPlanVO plan = new ExplainPlanVO();
        plan.setRawText("static plan");
        when(explainPlanService.explain(any())).thenReturn(plan);

        AiToolResult result = AiToolExecutionContext.withSqlExecution("agent-explain-1", 7,
                () -> explainQuery.execute(context(), args("{\"sql\":\"EXPLAIN /* static */ SELECT 1\"}")));

        ArgumentCaptor<SqlExecuteDTO> captor = ArgumentCaptor.forClass(SqlExecuteDTO.class);
        verify(explainPlanService).explain(captor.capture());
        assertEquals("SELECT 1", captor.getValue().getSql());
        assertEquals("agent-explain-1", captor.getValue().getExecutionId());
        assertEquals(7, captor.getValue().getTimeoutSecs());
        assertEquals(true, result.data().get("staticOnly"));
        assertEquals(7, result.data().get("queryTimeoutSeconds"));
        assertEquals(true, result.data().get("cancellationSupported"));
        assertTrue(((String) result.data().get("cancellationLimitation")).contains("JDBC driver"));
        assertTrue(result.summary().contains("staticOnly=true"), result.summary());
        assertTrue(result.summary().contains("支持运行中请求 JDBC 取消"), result.summary());
        verify(safetyGuardService).inspect("SELECT 1", "MYSQL");
    }

    @Test
    void explainShouldForwardRunCancellationToRegisteredJdbcStatement() throws Exception {
        SqlExecutionRegistry executionRegistry = SqlExecutionRegistries.shared();
        Statement statement = mock(Statement.class);
        CountDownLatch attached = new CountDownLatch(1);
        CountDownLatch cancelIssued = new CountDownLatch(1);
        AtomicBoolean cancelled = new AtomicBoolean(false);
        doAnswer(ignored -> {
            cancelIssued.countDown();
            return null;
        }).when(statement).cancel();
        when(explainPlanService.explain(any())).thenAnswer(invocation -> {
            SqlExecuteDTO dto = invocation.getArgument(0);
            try (SqlExecutionRegistry.Registration registration = executionRegistry.register(
                    dto.getExecutionId(), dto.getDataSourceId(), dto.getDatabaseName())) {
                registration.attach(statement);
                attached.countDown();
                assertTrue(cancelIssued.await(2, TimeUnit.SECONDS),
                        "run 取消必须转换为注册 Statement 的 cancel");
                registration.detach();
                ExplainPlanVO plan = new ExplainPlanVO();
                plan.setRawText("cancel acknowledged");
                return plan;
            }
        });
        AiToolContext cancellableContext = new AiToolContext(
                "run-cancel", "conv-1", DS_ID, DB, SCHEMA, "tab-1", cancelled::get, null);
        Thread trigger = new Thread(() -> {
            try {
                assertTrue(attached.await(2, TimeUnit.SECONDS));
                cancelled.set(true);
            } catch (InterruptedException e) {
                Thread.currentThread().interrupt();
            }
        });
        trigger.start();

        AiToolResult result = AiToolExecutionContext.withSqlExecution("agent-explain-cancel", 5,
                () -> explainQuery.execute(cancellableContext, args("{\"sql\":\"SELECT 1\"}")));
        trigger.join(2_000L);

        assertTrue(result.ok(), result.errorMessage());
        verify(statement).cancel();
        assertFalse(executionRegistry.isActive("agent-explain-cancel"));
    }

    @Test
    void explainShouldReturnUnsupportedForNoSqlDataSource() {
        DataSourceVO redis = new DataSourceVO();
        redis.setId(DS_ID);
        redis.setDbType("REDIS");
        when(dataSourceService.getDetail(anyLong())).thenReturn(redis);
        AiToolRegistry registry = registry();

        AiToolResult result = registry.invoke("sql.explain", context(), args("{\"sql\":\"select 1\"}"));

        assertFalse(result.ok());
        assertEquals(AiToolErrorCode.TOOL_UNSUPPORTED, result.errorCode());
        verify(explainPlanService, never()).explain(any());
    }

    @Test
    void explainShouldReturnUnsupportedForMongoNativeAndHistoricalAliasesWithoutJdbcExplain() {
        DataSourceVO mongo = new DataSourceVO();
        mongo.setId(DS_ID);
        when(dataSourceService.getDetail(anyLong())).thenReturn(mongo);
        AiToolRegistry registry = registry();
        String[] dbTypes = {
                "MONGODB_NATIVE", "MONGODB", "MongoDB", "MongoDB Native", "MongoDBNative", "mongodb-native"
        };

        for (String dbType : dbTypes) {
            mongo.setDbType(dbType);
            AiToolResult result = registry.invoke("sql.explain", context(), args("{\"sql\":\"select 1\"}"));

            assertFalse(result.ok(), dbType);
            assertEquals(AiToolErrorCode.TOOL_UNSUPPORTED, result.errorCode(), dbType);
        }
        verify(explainPlanService, never()).explain(any());
    }

    @Test
    void explainShouldReturnUnsupportedWhenPlanIsEmpty() {
        when(explainPlanService.explain(any())).thenReturn(new ExplainPlanVO());
        AiToolRegistry registry = registry();

        AiToolResult result = registry.invoke("sql.explain", context(), args("{\"sql\":\"select 1\"}"));

        assertEquals(AiToolErrorCode.TOOL_UNSUPPORTED, result.errorCode());
    }

    @Test
    void explainShouldReturnUnsupportedWhenDialectRejectsExplain() {
        when(explainPlanService.explain(any()))
                .thenThrow(new BusinessException("syntax error at or near \"EXPLAIN\""));
        AiToolRegistry registry = registry();

        AiToolResult result = registry.invoke("sql.explain", context(), args("{\"sql\":\"select 1\"}"));

        assertFalse(result.ok());
        assertEquals(AiToolErrorCode.TOOL_UNSUPPORTED, result.errorCode());
    }

    @Test
    void explainShouldRejectWriteStatements() {
        AiToolRegistry registry = registry();

        AiToolResult result = registry.invoke("sql.explain", context(),
                args("{\"sql\":\"delete from orders\"}"));

        assertEquals(AiToolErrorCode.TOOL_ARGUMENT_INVALID, result.errorCode());
        verify(explainPlanService, never()).explain(any());
    }

    @Test
    void explainShouldTruncateHugeRawText() throws Exception {
        ExplainPlanVO plan = new ExplainPlanVO();
        plan.setRawText("z".repeat(10_000));
        when(explainPlanService.explain(any())).thenReturn(plan);

        AiToolResult result = explainQuery.execute(context(), args("{\"sql\":\"select 1\"}"));

        assertTrue(result.ok());
        assertTrue(result.truncated());
        assertTrue(((String) result.data().get("rawText")).length() < 4_100);
    }

    @Test
    void explainShouldPassContextSnapshotToPlanService() throws Exception {
        ExplainPlanVO plan = new ExplainPlanVO();
        plan.setRawText("plan");
        when(explainPlanService.explain(any())).thenReturn(plan);

        explainQuery.execute(context(), args("{\"sql\":\"select 1\"}"));

        ArgumentCaptor<SqlExecuteDTO> captor = ArgumentCaptor.forClass(SqlExecuteDTO.class);
        verify(explainPlanService).explain(captor.capture());
        assertEquals(DS_ID, captor.getValue().getDataSourceId());
        assertEquals(DB, captor.getValue().getDatabaseName());
        assertEquals(SCHEMA, captor.getValue().getSchemaName());
        assertTrue(captor.getValue().getExecutionId().startsWith("agent-explain-"));
    }

    // ── input schema 契约 ───────────────────────────────────────────────────

    @Test
    void toolSchemasShouldDeclareCorrectRequiredParameters() {
        AiToolRegistry registry = registry();

        assertEquals(List.of(), requiredOf(registry, "metadata.tables"));
        assertEquals(List.of("tableName"), requiredOf(registry, "metadata.table_detail"));
        assertEquals(List.of("sql"), requiredOf(registry, "sql.execute_select"));
        assertEquals(List.of("sql"), requiredOf(registry, "sql.explain"));
    }

    @SuppressWarnings("unchecked")
    private List<String> requiredOf(AiToolRegistry registry, String name) {
        Map<String, Object> schema = registry.definition(name).orElseThrow().inputSchema();
        assertNotNull(schema, name + " 必须声明 inputSchema");
        return (List<String>) schema.get("required");
    }

    // ── 连接上下文覆盖拒绝（describeTable / executeSelect / explain） ────────────

    @Test
    void describeTableShouldRejectConnectionOverride() throws Exception {
        AiToolRegistry registry = registry();
        String[] overrides = {
                "{\"tableName\":\"orders\",\"dataSourceId\":999}",
                "{\"tableName\":\"orders\",\"databaseName\":\"other_db\"}",
                "{\"tableName\":\"orders\",\"schemaName\":\"other_schema\"}"
        };

        for (String json : overrides) {
            AiToolResult result = registry.invoke("metadata.table_detail", context(), args(json));
            assertFalse(result.ok(), "应拒绝: " + json);
            assertEquals(AiToolErrorCode.TOOL_ARGUMENT_INVALID, result.errorCode(), "应拒绝: " + json);
        }
        verify(metadataService, never()).getTableDetail(anyLong(), any(), any(), anyString());
    }

    @Test
    void executeSelectShouldRejectConnectionOverride() {
        AiToolRegistry registry = registry();
        String[] overrides = {
                "{\"sql\":\"select 1\",\"dataSourceId\":999}",
                "{\"sql\":\"select 1\",\"databaseName\":\"other_db\"}",
                "{\"sql\":\"select 1\",\"schemaName\":\"other_schema\"}"
        };

        for (String json : overrides) {
            AiToolResult result = registry.invoke("sql.execute_select", context(), args(json));
            assertFalse(result.ok(), "应拒绝: " + json);
            assertEquals(AiToolErrorCode.TOOL_ARGUMENT_INVALID, result.errorCode(), "应拒绝: " + json);
        }
        verify(sqlExecutorService, never()).executeSelect(any());
        verify(sqlExecutorService, never()).execute(any());
    }

    @Test
    void explainShouldRejectConnectionOverride() {
        AiToolRegistry registry = registry();
        String[] overrides = {
                "{\"sql\":\"select 1\",\"dataSourceId\":999}",
                "{\"sql\":\"select 1\",\"databaseName\":\"other_db\"}",
                "{\"sql\":\"select 1\",\"schemaName\":\"other_schema\"}"
        };

        for (String json : overrides) {
            AiToolResult result = registry.invoke("sql.explain", context(), args(json));
            assertFalse(result.ok(), "应拒绝: " + json);
            assertEquals(AiToolErrorCode.TOOL_ARGUMENT_INVALID, result.errorCode(), "应拒绝: " + json);
        }
        verify(explainPlanService, never()).explain(any());
    }

    // ── sql.execute_select 语句头变体 ──────────────────────────────────────

    @Test
    void executeSelectShouldAcceptUppercaseAndLeadingWhitespace() throws Exception {
        when(sqlExecutorService.executeSelect(any())).thenReturn(sampleResult(1));

        AiToolResult result = executeSelect.execute(context(), args("{\"sql\":\"  SELECT 1\"}"));

        assertTrue(result.ok(), result.errorMessage());
        verify(sqlExecutorService).executeSelect(any());
    }

    @Test
    void executeSelectShouldAcceptLeadingComments() throws Exception {
        when(sqlExecutorService.executeSelect(any())).thenReturn(sampleResult(1));

        AiToolResult result = executeSelect.execute(context(), args("{\"sql\":\"  -- 注释\\nSELECT 1\"}"));

        assertTrue(result.ok(), result.errorMessage());
        verify(sqlExecutorService).executeSelect(any());
    }

    @Test
    void executeSelectShouldPreserveLeadingCommentsForExecutionAndInspection() throws Exception {
        when(sqlExecutorService.executeSelect(any())).thenReturn(sampleResult(1));
        String sql = "/* trace */\n-- explain why\nSELECT 1";

        AiToolResult result = executeSelect.execute(context(),
                args("{\"sql\":\"/* trace */\\n-- explain why\\nSELECT 1\"}"));

        assertTrue(result.ok(), result.errorMessage());
        ArgumentCaptor<SqlExecuteDTO> captor = ArgumentCaptor.forClass(SqlExecuteDTO.class);
        verify(sqlExecutorService).executeSelect(captor.capture());
        assertEquals(sql, captor.getValue().getSql());
        verify(safetyGuardService).inspect(sql, "MYSQL");
    }

    @Test
    void executeSelectShouldRejectTextBeforeLaterSelect() {
        AiToolResult result = registry().invoke("sql.execute_select", context(),
                args("{\"sql\":\"not a comment\\nSELECT 1\"}"));

        assertFalse(result.ok());
        assertEquals(AiToolErrorCode.TOOL_ARGUMENT_INVALID, result.errorCode());
        verify(sqlExecutorService, never()).executeSelect(any());
    }

    @Test
    void explainShouldAcceptLeadingCommentsAndPreserveOriginalSql() throws Exception {
        ExplainPlanVO plan = new ExplainPlanVO();
        plan.setRawText("plan");
        when(explainPlanService.explain(any())).thenReturn(plan);
        String sql = "-- reason\n/* detail */\nSELECT 1";

        AiToolResult result = explainQuery.execute(context(),
                args("{\"sql\":\"-- reason\\n/* detail */\\nSELECT 1\"}"));

        assertTrue(result.ok(), result.errorMessage());
        ArgumentCaptor<SqlExecuteDTO> captor = ArgumentCaptor.forClass(SqlExecuteDTO.class);
        verify(explainPlanService).explain(captor.capture());
        assertEquals(sql, captor.getValue().getSql());
        verify(safetyGuardService).inspect(sql, "MYSQL");
    }

    @Test
    void executeSelectShouldAcceptCte() throws Exception {
        when(sqlExecutorService.executeSelect(any())).thenReturn(sampleResult(1));

        AiToolResult result = executeSelect.execute(context(),
                args("{\"sql\":\"WITH x AS (SELECT 1) SELECT * FROM x\"}"));

        assertTrue(result.ok(), result.errorMessage());
        verify(sqlExecutorService).executeSelect(any());
    }

    @Test
    void executeSelectShouldRejectExplainWrappedWrite() {
        // EXPLAIN 在只读头白名单内，必须靠安全守卫识别出被包装的写语句
        when(safetyGuardService.inspect(anyString(), any())).thenReturn(safetyCheck(false));
        AiToolRegistry registry = registry();

        AiToolResult result = registry.invoke("sql.execute_select", context(),
                args("{\"sql\":\"EXPLAIN DELETE FROM orders\"}"));

        assertFalse(result.ok());
        assertEquals(AiToolErrorCode.TOOL_ARGUMENT_INVALID, result.errorCode());
        verify(sqlExecutorService, never()).executeSelect(any());
        verify(sqlExecutorService, never()).execute(any());
    }

    @Test
    void explainShouldRejectExplainWrappedWrite() {
        when(safetyGuardService.inspect(anyString(), any())).thenReturn(safetyCheck(false));
        AiToolRegistry registry = registry();

        AiToolResult result = registry.invoke("sql.explain", context(),
                args("{\"sql\":\"EXPLAIN DELETE FROM orders\"}"));

        assertFalse(result.ok());
        assertEquals(AiToolErrorCode.TOOL_ARGUMENT_INVALID, result.errorCode());
        verify(explainPlanService, never()).explain(any());
    }

    // ── metadata.table_detail 空白参数 ──────────────────────────────────────

    @Test
    void describeTableShouldRejectBlankTableName() throws Exception {
        AiToolRegistry registry = registry();

        AiToolResult result = registry.invoke("metadata.table_detail", context(),
                args("{\"tableName\":\"   \"}"));

        assertEquals(AiToolErrorCode.TOOL_ARGUMENT_INVALID, result.errorCode());
        verify(metadataService, never()).getTableDetail(anyLong(), any(), any(), anyString());
    }

    // ── fixtures ────────────────────────────────────────────────────────────

    private TableVO sampleTable() {
        TableVO table = new TableVO();
        table.setTableName("orders");
        table.setTableComment("订单表");

        TableVO.ColumnVO id = new TableVO.ColumnVO();
        id.setColumnName("id");
        id.setDataType("BIGINT");
        id.setColumnSize(20);
        id.setNullable(false);
        id.setPrimaryKey(true);
        id.setAutoIncrement(true);

        TableVO.ColumnVO no = new TableVO.ColumnVO();
        no.setColumnName("order_no");
        no.setDataType("VARCHAR");
        no.setColumnSize(64);
        no.setNullable(true);
        no.setColumnComment("订单号");
        table.setColumns(List.of(id, no));

        TableVO.IndexVO index = new TableVO.IndexVO();
        index.setIndexName("uk_no");
        index.setUnique(true);
        index.setColumnNames(List.of("order_no"));
        table.setIndices(List.of(index));

        TableVO.ForeignKeyVO fk = new TableVO.ForeignKeyVO();
        fk.setConstraintName("fk_customer");
        fk.setColumnName("customer_id");
        fk.setReferencedTableName("customers");
        fk.setReferencedColumnName("id");
        table.setForeignKeys(List.of(fk));

        TableVO.TriggerVO trigger = new TableVO.TriggerVO();
        trigger.setTriggerName("trg_orders");
        trigger.setBody("BEGIN END");
        table.setTriggers(List.of(trigger));

        TableVO.TableOptionsVO options = new TableVO.TableOptionsVO();
        options.setEngine("InnoDB");
        table.setTableOptions(options);
        return table;
    }

    private SqlResultVO sampleResult(int rows) {
        SqlResultVO vo = new SqlResultVO();
        vo.setSuccess(true);
        vo.setColumns(List.of("id", "name"));
        List<Map<String, Object>> data = new ArrayList<>();
        for (int i = 0; i < rows; i++) {
            Map<String, Object> row = new LinkedHashMap<>();
            row.put("id", i + 1);
            row.put("name", "n" + i);
            data.add(row);
        }
        vo.setData(data);
        vo.setTotalRows(120L);
        vo.setExecutionTime(15L);
        return vo;
    }
}
