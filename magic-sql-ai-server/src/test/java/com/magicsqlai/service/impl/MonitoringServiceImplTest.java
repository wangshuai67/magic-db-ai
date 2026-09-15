package com.magicsqlai.service.impl;

import com.magicsqlai.common.BusinessException;
import com.magicsqlai.config.DynamicDataSource;
import com.magicsqlai.entity.DataSource;
import com.magicsqlai.mapper.DataSourceMapper;
import com.magicsqlai.service.DataSourcePasswordCrypto;
import com.magicsqlai.vo.ProcessListItem;
import com.magicsqlai.vo.ServerStatusVO;
import com.magicsqlai.vo.SlowQueryItem;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.mockito.MockedStatic;
import org.springframework.dao.EmptyResultDataAccessException;
import org.springframework.jdbc.UncategorizedSQLException;
import org.springframework.jdbc.core.ConnectionCallback;
import org.mockito.ArgumentCaptor;
import org.springframework.jdbc.core.JdbcTemplate;

import java.sql.Connection;
import java.sql.ResultSet;
import java.sql.SQLException;
import java.sql.Statement;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.ArgumentMatchers.*;
import static org.mockito.Mockito.*;

/**
 * MonitoringServiceImpl 单元测试。
 * 覆盖 MySQL/PG/通用状态解析、进程列表、Kill、变量、慢查询，以及异常降级。
 * jt.execute(ConnectionCallback) 被 stub 为直接返回预置数据，绕开真实连接。
 */
class MonitoringServiceImplTest {

    private DataSourceMapper dataSourceMapper;
    private DataSourcePasswordCrypto passwordCrypto;
    private MonitoringServiceImpl service;
    private JdbcTemplate jt;

    private MockedStatic<DynamicDataSource> dynamicDataSourceMock;

    @BeforeEach
    void setUp() throws Exception {
        dataSourceMapper = mock(DataSourceMapper.class);
        passwordCrypto = mock(DataSourcePasswordCrypto.class);
        jt = mock(JdbcTemplate.class);
        service = new MonitoringServiceImpl(dataSourceMapper, passwordCrypto);
        when(passwordCrypto.decryptIfPresent(any())).thenReturn("pw");

        dynamicDataSourceMock = mockStatic(DynamicDataSource.class);
        dynamicDataSourceMock.when(() -> DynamicDataSource.getJdbcTemplate(any()))
                .thenReturn(jt);
    }

    @AfterEach
    void tearDown() {
        dynamicDataSourceMock.close();
    }

    private void stubDataSource(String dbType) {
        DataSource ds = new DataSource();
        ds.setId(1L);
        ds.setDbType(dbType);
        ds.setHost("127.0.0.1");
        ds.setPort(3306);
        ds.setPassword("enc");
        when(dataSourceMapper.selectById(1L)).thenReturn(ds);
    }

    private String metric(ServerStatusVO vo, String key) {
        return vo.getMetrics().stream()
                .filter(m -> key.equals(m.getKey()))
                .map(ServerStatusVO.MetricItem::getValue)
                .findFirst().orElse(null);
    }

    // ── 数据源不存在 ────────────────────────────────────────────────────────

    @Test
    void getServerStatus_dataSourceNotFound_throwsBusinessException() {
        when(dataSourceMapper.selectById(1L)).thenReturn(null);
        BusinessException ex = assertThrows(BusinessException.class,
                () -> service.getServerStatus(1L, null));
        assertTrue(ex.getMessage().contains("数据源不存在"));
    }

    // ── MySQL 状态解析 ──────────────────────────────────────────────────────

    @Test
    void getServerStatus_mysql_parsesMetricsAndFormats() throws Exception {
        stubDataSource("MYSQL");
        Map<String, String> status = new LinkedHashMap<>();
        status.put("Threads_connected", "12");
        status.put("Threads_running", "3");
        status.put("Queries", "1000");
        status.put("Com_commit", "50");
        status.put("Slow_queries", "7");
        status.put("Bytes_received", "2048");
        status.put("Bytes_sent", "1048576");
        status.put("Innodb_buffer_pool_read_requests", "1000");
        status.put("Innodb_buffer_pool_reads", "10");
        status.put("Uptime", "3661");
        Map<String, String> vars = new LinkedHashMap<>();
        vars.put("max_connections", "151");
        // 两次 execute：SHOW GLOBAL STATUS → status，SHOW GLOBAL VARIABLES → vars
        when(jt.execute(any(ConnectionCallback.class))).thenReturn(status, vars);

        ServerStatusVO vo = service.getServerStatus(1L, null);

        assertEquals("MYSQL", vo.getDbType());
        assertEquals("127.0.0.1", vo.getHost());
        assertEquals("12", metric(vo, "active_connections"));
        assertEquals("151", metric(vo, "max_connections"));
        assertEquals("3", metric(vo, "threads_running"));
        assertEquals("7", metric(vo, "slow_queries"));
        assertEquals("2.0 KB", metric(vo, "bytes_received"));
        assertEquals("1.0 MB", metric(vo, "bytes_sent"));
        assertEquals("99.0%", metric(vo, "buffer_pool_usage"));
        assertEquals("1 时 1 分", metric(vo, "uptime"));
    }

    @Test
    void getServerStatus_mysql_missingValuesFallBackToQuestionMark() throws Exception {
        stubDataSource("MYSQL");
        when(jt.execute(any(ConnectionCallback.class)))
                .thenReturn(new LinkedHashMap<String, String>(), new LinkedHashMap<String, String>());

        ServerStatusVO vo = service.getServerStatus(1L, null);
        assertEquals("?", metric(vo, "active_connections"));
        assertEquals("?", metric(vo, "max_connections"));
        // 缺失字节数按 0 格式化
        assertEquals("0 B", metric(vo, "bytes_received"));
    }

    // ── PostgreSQL 状态解析（含 querySingleValue 降级） ─────────────────────

    @Test
    void getServerStatus_postgres_parsesSettingsAndCounts() throws Exception {
        stubDataSource("POSTGRESQL");
        Map<String, String> settings = new LinkedHashMap<>();
        settings.put("max_connections", "100");
        settings.put("shared_buffers", "128MB");
        settings.put("effective_cache_size", "4GB");
        // 第一个 execute 是 queryKeyValue(settings)，随后 6 个 querySingleValue 返回字符串
        when(jt.execute(any(ConnectionCallback.class)))
                .thenReturn(settings, "5", "2", "7", "3", "PostgreSQL 15.2", "2026-07-01 00:00:00");

        ServerStatusVO vo = service.getServerStatus(1L, "postgres");

        assertEquals("5", metric(vo, "active_connections"));
        assertEquals("100", metric(vo, "max_connections"));
        assertEquals("2", metric(vo, "idle_connections"));
        assertEquals("128MB", metric(vo, "shared_buffers"));
        assertEquals("PostgreSQL 15.2", metric(vo, "version"));
    }

    @Test
    void getServerStatus_postgres_querySingleValueException_degradesToQuestionMark() throws Exception {
        stubDataSource("POSTGRESQL");
        Map<String, String> settings = new LinkedHashMap<>();
        settings.put("max_connections", "100");
        // settings 正常，之后 querySingleValue 抛异常 → 降级为 "?"
        when(jt.execute(any(ConnectionCallback.class)))
                .thenReturn(settings)
                .thenThrow(new RuntimeException("query failed"));

        ServerStatusVO vo = service.getServerStatus(1L, null);
        assertEquals("?", metric(vo, "active_connections"));
        assertEquals("100", metric(vo, "max_connections"));
    }

    // ── 不支持的服务器级监控 ────────────────────────────────────────────────

    @Test
    void getServerStatus_sqlite_throwsBusinessException() {
        stubDataSource("SQLITE");

        BusinessException ex = assertThrows(BusinessException.class, () -> service.getServerStatus(1L, null));

        assertEquals("SQLite 不支持服务器级状态监控", ex.getMessage());
        verify(jt, never()).execute(any(ConnectionCallback.class));
    }

    // ── 进程列表 ────────────────────────────────────────────────────────────

    @Test
    void getProcessList_mysql_returnsItems() throws Exception {
        stubDataSource("MYSQL");
        ProcessListItem item = new ProcessListItem();
        item.setId("42");
        item.setUser("root");
        item.setCommand("Query");
        when(jt.execute(any(ConnectionCallback.class))).thenReturn(List.of(item));

        List<ProcessListItem> list = service.getProcessList(1L);
        assertEquals(1, list.size());
        assertEquals("42", list.get(0).getId());
    }

    @Test
    void getProcessList_perconaDisplayName_routesToMysqlFamily() throws Exception {
        // 持久化 dbType 是显示名；直接 toUpperCase 会错过家族集合并误报"暂不支持活动进程监控"。
        stubDataSource("Percona Server for MySQL");
        ProcessListItem item = new ProcessListItem();
        item.setId("7");
        when(jt.execute(any(ConnectionCallback.class))).thenReturn(List.of(item));

        List<ProcessListItem> list = service.getProcessList(1L);

        assertEquals(1, list.size());
        assertEquals("7", list.get(0).getId());
        verify(jt).execute(any(ConnectionCallback.class));
    }

    @Test
    void getProcessList_sqlite_throwsBusinessException() {
        stubDataSource("SQLITE");

        BusinessException ex = assertThrows(BusinessException.class, () -> service.getProcessList(1L));

        assertEquals("SQLite 不支持活动进程监控", ex.getMessage());
        verify(jt, never()).execute(any(ConnectionCallback.class));
    }

    // ── Kill 进程 ───────────────────────────────────────────────────────────

    @Test
    void killProcess_mysql_success() throws Exception {
        stubDataSource("MYSQL");
        doNothing().when(jt).execute("KILL 42");

        assertTrue(service.killProcess(1L, "42"));

        verify(jt).execute("KILL 42");
    }

    @Test
    void killProcess_mysqlSelfKillInterruptedAndTargetGone_returnsTrue() throws Exception {
        stubDataSource("MYSQL");
        doThrow(mysqlError("Query execution was interrupted", "70100", 1317))
                .when(jt).execute("KILL 42");
        when(jt.queryForObject(
                "SELECT COUNT(*) FROM information_schema.processlist WHERE Id = ?",
                Integer.class,
                42L
        )).thenReturn(0);

        assertTrue(service.killProcess(1L, "42"));
    }

    @Test
    void killProcess_mysqlInterruptedButTargetStillExists_throwsStableBusinessException() {
        stubDataSource("MYSQL");
        doThrow(mysqlError("Query execution was interrupted", "70100", 1317))
                .when(jt).execute("KILL 42");
        when(jt.queryForObject(
                "SELECT COUNT(*) FROM information_schema.processlist WHERE Id = ?",
                Integer.class,
                42L
        )).thenReturn(1);

        BusinessException ex = assertThrows(BusinessException.class, () -> service.killProcess(1L, "42"));

        assertEquals("终止进程 42 未成功，目标进程仍在运行，请刷新进程列表后重试", ex.getMessage());
    }

    @Test
    void killProcess_mysqlInterruptedAndVerificationFails_throwsStableBusinessException() {
        stubDataSource("MYSQL");
        doThrow(mysqlError("Query execution was interrupted", "70100", 1317))
                .when(jt).execute("KILL 42");
        when(jt.queryForObject(
                "SELECT COUNT(*) FROM information_schema.processlist WHERE Id = ?",
                Integer.class,
                42L
        )).thenThrow(mysqlError("connection is closed", "08003", 0));

        BusinessException ex = assertThrows(BusinessException.class, () -> service.killProcess(1L, "42"));

        assertEquals("终止进程 42 的结果无法确认，请刷新进程列表后重试", ex.getMessage());
        assertEquals(1, ex.getCause().getSuppressed().length);
    }

    @Test
    void killProcess_mysqlUnknownThread_throwsStableBusinessException() {
        stubDataSource("MYSQL");
        doThrow(mysqlError("Unknown thread id: 42", "HY000", 1094))
                .when(jt).execute("KILL 42");

        BusinessException ex = assertThrows(BusinessException.class, () -> service.killProcess(1L, "42"));

        assertEquals("进程 42 已结束或不存在", ex.getMessage());
    }

    @Test
    void killProcess_mysqlOtherFailure_throwsStableBusinessException() {
        stubDataSource("MYSQL");
        doThrow(mysqlError("KILL command denied", "42000", 1142))
                .when(jt).execute("KILL 42");

        BusinessException ex = assertThrows(BusinessException.class, () -> service.killProcess(1L, "42"));

        assertEquals("终止进程 42 失败，请刷新进程列表后重试", ex.getMessage());
    }

    /**
     * PG 的 Kill 必须销毁会话，不能只取消查询。
     * 真机验证（PostgreSQL，测试实例）：pid 272822 上跑 {@code pg_sleep(60)}，
     * 走 pg_cancel_backend 时接口返回成功，但该 pid 仍留在 pg_stat_activity 里
     * （state 由 active 变 idle），UI 进程列表那行不消失，E2E 报
     * 「进程 272822 在 Kill 后仍存在于真实进程列表」。
     * 另外 cancel_backend 只要 pid 合法、权限够就返回 true，原来写在它后面的
     * terminate 分支是取不到的死代码。MySQL / SQL Server 的 KILL、Oracle 的
     * ALTER SYSTEM KILL SESSION 都是销毁会话，这里必须同语义。
     */
    @Test
    void killProcess_postgres_terminatesBackendInsteadOfOnlyCancellingQuery() throws Exception {
        stubDataSource("POSTGRESQL");
        when(jt.queryForObject(anyString(), eq(Boolean.class), eq(42L)))
                .thenReturn(true, false);

        assertTrue(service.killProcess(1L, "42"));
        assertFalse(service.killProcess(1L, "42"), "terminate 返回 false 时不能报成功");

        ArgumentCaptor<String> sql = ArgumentCaptor.forClass(String.class);
        verify(jt, times(2)).queryForObject(sql.capture(), eq(Boolean.class), eq(42L));
        for (String s : sql.getAllValues()) {
            assertTrue(s.contains("pg_terminate_backend"), "PG 的 Kill 必须销毁会话，实际: " + s);
            assertFalse(s.contains("pg_cancel_backend"), "不能只取消查询，实际: " + s);
        }
    }

    /**
     * pid 必须 CAST 成 INTEGER 再传给 pg_terminate_backend。
     * 真机验证（PostgreSQL 测试实例）：pid 是 Java long，JDBC 绑成 bigint，
     * 而 pg_terminate_backend 只声明了 integer 重载，于是 kill-process 返回 500
     * 「function pg_terminate_backend(bigint) does not exist」，长查询照跑满 60s。
     * pg_cancel_backend 也只有 integer 重载，所以这条与选 cancel 还是 terminate 无关。
     */
    @Test
    void killProcess_postgres_castsPidToIntegerSoPgResolvesTheFunction() throws Exception {
        stubDataSource("POSTGRESQL");
        when(jt.queryForObject(anyString(), eq(Boolean.class), eq(42L))).thenReturn(true);

        service.killProcess(1L, "42");

        ArgumentCaptor<String> sql = ArgumentCaptor.forClass(String.class);
        verify(jt).queryForObject(sql.capture(), eq(Boolean.class), eq(42L));
        String actual = sql.getValue().replaceAll("\\s+", " ");
        assertTrue(actual.matches(".*CAST\\(\\s*\\?\\s+AS\\s+INTEGER\\s*\\).*|.*\\?::int.*"),
                "pid 必须显式转 integer，否则 bigint 绑定让 PG 找不到函数，实际: " + actual);
    }

    @Test
    void killProcess_sqlite_throwsBusinessException() {
        stubDataSource("SQLITE");

        BusinessException ex = assertThrows(BusinessException.class, () -> service.killProcess(1L, "42"));

        assertEquals("SQLite 不支持终止数据库进程", ex.getMessage());
        verify(jt, never()).execute(anyString());
    }

    @Test
    void killProcess_invalidProcessId_throwsBusinessException() {
        stubDataSource("MYSQL");

        BusinessException ex = assertThrows(BusinessException.class, () -> service.killProcess(1L, "not-a-number"));

        assertEquals("无效的进程 ID: not-a-number", ex.getMessage());
        verify(jt, never()).execute(anyString());
    }

    // ── 变量 ────────────────────────────────────────────────────────────────

    @Test
    void getVariables_mysql_withLike_returnsMap() throws Exception {
        stubDataSource("MYSQL");
        Map<String, String> vars = new LinkedHashMap<>();
        vars.put("max_connections", "151");
        when(jt.execute(any(ConnectionCallback.class))).thenReturn(vars);

        Map<String, String> result = service.getVariables(1L, "max");
        assertEquals("151", result.get("max_connections"));
    }

    @Test
    void getVariables_sqlite_throwsBusinessException() {
        stubDataSource("SQLITE");

        BusinessException ex = assertThrows(BusinessException.class, () -> service.getVariables(1L, null));

        assertEquals("SQLite 不支持服务器变量查询", ex.getMessage());
        verify(jt, never()).execute(any(ConnectionCallback.class));
    }

    // ── 慢查询 ──────────────────────────────────────────────────────────────

    @Test
    void getSlowQueries_mysql_returnsItems() throws Exception {
        stubDataSource("MYSQL");
        SlowQueryItem item = new SlowQueryItem();
        item.setSqlText("SELECT * FROM big");
        item.setExecutionTimeMs("123.45");
        when(jt.execute(any(ConnectionCallback.class))).thenReturn(List.of(item));

        List<SlowQueryItem> list = service.getSlowQueries(1L, "db", 10);
        assertEquals(1, list.size());
        assertEquals("SELECT * FROM big", list.get(0).getSqlText());
        verify(jt).execute(any(ConnectionCallback.class));
    }

    @Test
    void getSlowQueries_mysql_usesSupportedPerformanceSchemaTimerColumn() throws Exception {
        stubDataSource("MYSQL");
        FakeDb db = fakeDb();
        db.defaultRow("SELECT SLEEP(?)", "100.0", "1", "1", "db", "2026-09-11T00:00:00");

        service.getSlowQueries(1L, "db", 10);

        String sql = db.sqlContaining("performance_schema.events_statements_summary_by_digest");
        assertTrue(sql.contains("MAX_TIMER_WAIT"), sql);
        assertFalse(sql.contains("MAX_TIMER_READ"), sql);
    }

    @Test
    void getSlowQueries_postgresExtensionMissing_degradesToEmpty() throws Exception {
        stubDataSource("POSTGRESQL");
        when(jt.execute(any(ConnectionCallback.class)))
                .thenThrow(new RuntimeException("pg_stat_statements not installed"));

        List<SlowQueryItem> list = service.getSlowQueries(1L, null, 10);
        assertTrue(list.isEmpty());
    }

    @Test
    void getSlowQueries_postgresPermissionDenied_reportsActionableMessage() {
        stubDataSource("POSTGRESQL");
        when(jt.execute(any(ConnectionCallback.class)))
                .thenThrow(new UncategorizedSQLException("pg stats", "SELECT pg_stat_statements",
                        new SQLException("permission denied for view pg_stat_statements", "42501", 0)));

        BusinessException ex = assertThrows(BusinessException.class,
                () -> service.getSlowQueries(1L, "postgres", 10));

        assertEquals("读取 PostgreSQL 慢查询需要 pg_stat_statements 查询权限，请联系管理员授权后重试", ex.getMessage());
    }

    @Test
    void getSlowQueries_postgresUnknownFailure_isNotPresentedAsEmpty() {
        stubDataSource("POSTGRESQL");
        when(jt.execute(any(ConnectionCallback.class)))
                .thenThrow(new RuntimeException("connection reset"));

        BusinessException ex = assertThrows(BusinessException.class,
                () -> service.getSlowQueries(1L, "postgres", 10));

        assertTrue(ex.getMessage().contains("读取 PostgreSQL 慢查询失败"), ex.getMessage());
    }

    @Test
    void getSlowQueries_oraclePermissionDenied_reportsVSqlAccessRequirement() throws Exception {
        stubDataSource("ORACLE");
        Connection conn = mock(Connection.class);
        Statement stmt = mock(Statement.class);
        when(conn.createStatement()).thenReturn(stmt);
        when(stmt.executeQuery(anyString())).thenThrow(new SQLException("ORA-01031: insufficient privileges", "42000", 1031));
        when(jt.execute(any(ConnectionCallback.class))).thenAnswer(invocation ->
                ((ConnectionCallback<?>) invocation.getArgument(0)).doInConnection(conn));

        BusinessException ex = assertThrows(BusinessException.class,
                () -> service.getSlowQueries(1L, "SYSTEM", 10));

        assertEquals("读取 Oracle 慢查询需要 v$sql 访问权限，请联系管理员授权后重试", ex.getMessage());
    }

    @Test
    void getSlowQueries_oracleViewMissing_reportsVSqlAccessRequirement() throws Exception {
        stubDataSource("ORACLE");
        Connection conn = mock(Connection.class);
        Statement stmt = mock(Statement.class);
        when(conn.createStatement()).thenReturn(stmt);
        when(stmt.executeQuery(anyString())).thenThrow(new SQLException("ORA-00942: table or view does not exist", "42000", 942));
        when(jt.execute(any(ConnectionCallback.class))).thenAnswer(invocation ->
                ((ConnectionCallback<?>) invocation.getArgument(0)).doInConnection(conn));

        BusinessException ex = assertThrows(BusinessException.class,
                () -> service.getSlowQueries(1L, "SYSTEM", 10));

        assertEquals("读取 Oracle 慢查询需要 v$sql 访问权限，请联系管理员授权后重试", ex.getMessage());
    }

    @Test
    void getSlowQueries_sqlite_throwsBusinessException() {
        stubDataSource("SQLITE");

        BusinessException ex = assertThrows(BusinessException.class, () -> service.getSlowQueries(1L, null, 10));

        assertEquals("SQLite 不支持慢查询监控", ex.getMessage());
        verify(jt, never()).execute(any(ConnectionCallback.class));
    }

    private UncategorizedSQLException mysqlError(String message, String sqlState, int errorCode) {
        return new UncategorizedSQLException(
                "MySQL statement failed",
                "KILL 42",
                new SQLException(message, sqlState, errorCode)
        );
    }

    // ── SQL 捕获夹具 ────────────────────────────────────────────────────────
    //
    // 上面的用例把 jt.execute(ConnectionCallback) stub 成直接返回成品对象，callback 从不执行，
    // 因此方言 SQL 文本和 ResultSet→VO 的映射都没被验证过。下面的 FakeDb 真正跑 callback：
    // 把 callback 喂给一个 mock Connection，其 Statement.executeQuery(sql) 记录 SQL 并按规则返回行。
    // 这样既能断言"发出去的 SQL 是什么"，也能断言"列位置映射对不对"。

    private static final class FakeDb {
        private final List<String> executedSql = new ArrayList<>();
        private final List<Rule> rules = new ArrayList<>();
        private List<String[]> defaultRows = List.of();

        private record Rule(String sqlContains, List<String[]> rows) {}

        /** SQL 里包含 sqlContains 片段时返回这些行；先注册先匹配。 */
        FakeDb onRows(String sqlContains, String[]... rows) {
            rules.add(new Rule(sqlContains, List.of(rows)));
            return this;
        }

        /** 单行结果的简写：querySingleValue 之类只取一行一列。 */
        FakeDb on(String sqlContains, String... singleRow) {
            return onRows(sqlContains, singleRow);
        }

        /** 未命中任何规则的 SQL 返回这些行。 */
        FakeDb defaultRows(String[]... rows) {
            this.defaultRows = List.of(rows);
            return this;
        }

        /** 单行结果的简写。 */
        FakeDb defaultRow(String... cells) {
            return defaultRows(cells);
        }

        List<String> executedSql() {
            return executedSql;
        }

        String sqlContaining(String fragment) {
            return executedSql.stream()
                    .filter(s -> s.contains(fragment))
                    .findFirst()
                    .orElseThrow(() -> new AssertionError(
                            "没有任何一条已执行 SQL 包含 [" + fragment + "]，实际执行了: " + executedSql));
        }

        private List<String[]> rowsFor(String sql) {
            for (Rule rule : rules) {
                if (sql.contains(rule.sqlContains())) return rule.rows();
            }
            return defaultRows;
        }

        private ResultSet resultSetFor(String sql) throws SQLException {
            List<String[]> rows = rowsFor(sql);
            ResultSet rs = mock(ResultSet.class);
            int[] cursor = {-1};
            when(rs.next()).thenAnswer(inv -> ++cursor[0] < rows.size());
            when(rs.getString(anyInt())).thenAnswer(inv -> {
                int col = inv.getArgument(0);
                String[] row = rows.get(cursor[0]);
                return col <= row.length ? row[col - 1] : null;
            });
            when(rs.getDouble(anyInt())).thenAnswer(inv -> {
                int col = inv.getArgument(0);
                String[] row = rows.get(cursor[0]);
                try {
                    return Double.parseDouble(row[col - 1]);
                } catch (Exception e) {
                    return 0d;
                }
            });
            return rs;
        }

        /** 把 jt.execute(ConnectionCallback) 接到这个假库上。 */
        void install(JdbcTemplate jt) throws SQLException {
            Connection conn = mock(Connection.class);
            Statement stmt = mock(Statement.class);
            when(conn.createStatement()).thenReturn(stmt);
            when(stmt.executeQuery(anyString())).thenAnswer(inv -> {
                String sql = inv.getArgument(0);
                executedSql.add(sql);
                return resultSetFor(sql);
            });
            when(jt.execute(any(ConnectionCallback.class))).thenAnswer(inv -> {
                ConnectionCallback<?> callback = inv.getArgument(0);
                return callback.doInConnection(conn);
            });
        }
    }

    private FakeDb fakeDb() throws SQLException {
        FakeDb db = new FakeDb();
        db.install(jt);
        return db;
    }

    // ── SQL Server：状态 ────────────────────────────────────────────────────

    @Test
    void getServerStatus_sqlServer_mapsEachDmvToItsOwnMetric() throws Exception {
        stubDataSource("SQLSERVER");
        FakeDb db = fakeDb();
        db.on("FROM sys.dm_exec_sessions WHERE is_user_process = 1", "17")
                .on("FROM sys.dm_exec_requests WHERE session_id", "4")
                .on("@@MAX_CONNECTIONS", "32767")
                .on("FROM sys.databases WHERE state = 0", "9")
                .on("@@VERSION", "Microsoft SQL Server 2022")
                .on("sqlserver_start_time", "2026-07-01T08:00:00");

        ServerStatusVO vo = service.getServerStatus(1L, "master");

        assertEquals("SQLSERVER", vo.getDbType());
        assertEquals("17", metric(vo, "active_connections"));
        assertEquals("4", metric(vo, "running_requests"));
        assertEquals("32767", metric(vo, "max_connections"));
        assertEquals("9", metric(vo, "databases"));
        assertEquals("Microsoft SQL Server 2022", metric(vo, "version"));
        assertEquals("2026-07-01T08:00:00", metric(vo, "uptime"));
    }

    @Test
    void getServerStatus_sqlServer_singleMetricFailureDoesNotSinkWholePanel() throws Exception {
        stubDataSource("SQLSERVER");
        Connection conn = mock(Connection.class);
        Statement stmt = mock(Statement.class);
        when(conn.createStatement()).thenReturn(stmt);
        // 只让 @@VERSION 失败，其余正常：querySingleValue 应把该项降级为 "?" 而不是让整个请求抛错
        when(stmt.executeQuery(anyString())).thenAnswer(inv -> {
            String sql = inv.getArgument(0);
            if (sql.contains("@@VERSION")) throw new SQLException("permission denied");
            ResultSet rs = mock(ResultSet.class);
            when(rs.next()).thenReturn(true, false);
            when(rs.getString(anyInt())).thenReturn("1");
            return rs;
        });
        when(jt.execute(any(ConnectionCallback.class))).thenAnswer(inv -> {
            ConnectionCallback<?> cb = inv.getArgument(0);
            return cb.doInConnection(conn);
        });

        ServerStatusVO vo = service.getServerStatus(1L, null);

        assertEquals("?", metric(vo, "version"));
        assertEquals("1", metric(vo, "active_connections"));
    }

    @Test
    void getServerStatus_sqlServer_allMetricsFailureReportsUnavailable() throws Exception {
        stubDataSource("SQLSERVER");
        when(jt.execute(any(ConnectionCallback.class)))
                .thenThrow(new org.springframework.dao.DataAccessResourceFailureException("connection refused"));

        BusinessException error = assertThrows(BusinessException.class,
                () -> service.getServerStatus(1L, "master"));

        assertTrue(error.getMessage().contains("服务器状态不可用"), error.getMessage());
    }

    // ── SQL Server：进程列表 ────────────────────────────────────────────────

    @Test
    void getProcessList_sqlServer_queriesUserSessionsAndMapsColumnsInOrder() throws Exception {
        stubDataSource("SQLSERVER");
        FakeDb db = fakeDb();
        db.defaultRow(
                "58", "sa", "APPHOST", "shop", "SELECT", "12", "running", "SELECT * FROM orders"
        );

        List<ProcessListItem> list = service.getProcessList(1L);

        assertEquals(1, list.size());
        ProcessListItem item = list.get(0);
        assertEquals("58", item.getId());
        assertEquals("sa", item.getUser());
        assertEquals("APPHOST", item.getHost());
        assertEquals("shop", item.getDb());
        assertEquals("SELECT", item.getCommand());
        assertEquals("12", item.getTime());
        assertEquals("running", item.getState());
        assertEquals("SELECT * FROM orders", item.getInfo());

        String sql = db.sqlContaining("dm_exec_sessions");
        // 只看用户会话、排除自身，且 elapsed_time 毫秒转秒后再排序
        assertTrue(sql.contains("s.is_user_process = 1"), sql);
        assertTrue(sql.contains("s.session_id <> @@SPID"), sql);
        assertTrue(sql.contains("dm_exec_sql_text"), sql);
    }

    // ── SQL Server：Kill / 变量 / 慢查询 ────────────────────────────────────

    @Test
    void killProcess_sqlServer_issuesKillWithNumericSessionId() throws Exception {
        stubDataSource("SQLSERVER");
        doNothing().when(jt).execute("KILL 58");

        assertTrue(service.killProcess(1L, "58"));

        verify(jt).execute("KILL 58");
    }

    @Test
    void killProcess_sqlServer_rejectsNonNumericIdBeforeTouchingDb() {
        stubDataSource("SQLSERVER");

        BusinessException ex = assertThrows(BusinessException.class,
                () -> service.killProcess(1L, "58; DROP DATABASE shop"));

        assertEquals("无效的进程 ID: 58; DROP DATABASE shop", ex.getMessage());
        verify(jt, never()).execute(anyString());
    }

    @Test
    void getVariables_sqlServer_readsConfigurationsAndEscapesLike() throws Exception {
        stubDataSource("SQLSERVER");
        FakeDb db = fakeDb();
        db.defaultRow("max server memory (MB)", "8192");

        Map<String, String> vars = service.getVariables(1L, "mem'ory");

        assertEquals("8192", vars.get("max server memory (MB)"));
        String sql = db.sqlContaining("sys.configurations");
        assertTrue(sql.contains("value_in_use"), sql);
        // 单引号被转义成两个，不会截断字符串字面量
        assertTrue(sql.contains("'%mem''ory%'"), sql);
    }

    @Test
    void getVariables_sqlServer_withoutLike_readsAllConfigurations() throws Exception {
        stubDataSource("SQLSERVER");
        FakeDb db = fakeDb();
        db.defaultRow("fill factor (%)", "0");

        assertEquals("0", service.getVariables(1L, null).get("fill factor (%)"));

        String sql = db.sqlContaining("sys.configurations");
        assertFalse(sql.contains("LIKE"), sql);
        assertTrue(sql.contains("ORDER BY name"), sql);
    }

    @Test
    void getSlowQueries_sqlServer_appliesTopLimitAndMapsColumns() throws Exception {
        stubDataSource("SQLSERVER");
        FakeDb db = fakeDb();
        db.defaultRow(
                "SELECT * FROM orders", "1500.5", "9000", "120", "shop", "2026-07-30T10:00:00"
        );

        List<SlowQueryItem> list = service.getSlowQueries(1L, "shop", 25);

        assertEquals(1, list.size());
        SlowQueryItem item = list.get(0);
        assertEquals("SELECT * FROM orders", item.getSqlText());
        assertEquals("1500.5", item.getExecutionTimeMs());
        assertEquals("9000", item.getRowsExamined());
        assertEquals("120", item.getRowsSent());
        assertEquals("shop", item.getSchema());
        assertEquals("2026-07-30T10:00:00", item.getStartTime());

        String sql = db.sqlContaining("dm_exec_query_stats");
        assertTrue(sql.contains("TOP (25)"), sql);
        assertTrue(sql.contains("ORDER BY qs.max_elapsed_time DESC"), sql);
    }

    @Test
    void getSlowQueries_sqlServer_clampsAbsurdLimitIntoTopClause() throws Exception {
        stubDataSource("SQLSERVER");
        FakeDb db = fakeDb();
        db.defaultRows();

        service.getSlowQueries(1L, null, 100_000);
        assertTrue(db.sqlContaining("dm_exec_query_stats").contains("TOP (200)"));

        FakeDb db2 = fakeDb();
        db2.defaultRows();
        service.getSlowQueries(1L, null, 0);
        assertTrue(db2.sqlContaining("dm_exec_query_stats").contains("TOP (1)"));
    }

    @Test
    void sqlServerBranch_acceptsMssqlAliasAndUnderscoreSpelling() throws Exception {
        for (String alias : List.of("MSSQL", "SQL_SERVER", "sqlserver")) {
            stubDataSource(alias);
            FakeDb db = fakeDb();
            db.defaultRow("1", "sa", "h", "d", "c", "0", "s", "");

            assertEquals(1, service.getProcessList(1L).size(), alias + " 应走 SQL Server 分支");
            assertTrue(db.sqlContaining("dm_exec_sessions").contains("@@SPID"), alias);
        }
    }

    // ── Oracle：状态 ────────────────────────────────────────────────────────

    @Test
    void getServerStatus_oracle_readsSessionCountsAndParameters() throws Exception {
        stubDataSource("ORACLE");
        FakeDb db = fakeDb();
        db.on("status = 'ACTIVE'", "6")
                .on("WHERE type <> 'BACKGROUND'", "23")
                .on("name = 'sessions'", "472")
                .on("name = 'processes'", "300")
                .on("name = 'sga_max_size'", "2147483648")
                .on("v$version", "Oracle Database 19c Enterprise Edition")
                .on("v$instance", "2026-07-01T08:00:00");

        ServerStatusVO vo = service.getServerStatus(1L, "XE");

        assertEquals("6", metric(vo, "active_connections"));
        assertEquals("23", metric(vo, "total_connections"));
        assertEquals("472", metric(vo, "max_connections"));
        assertEquals("300", metric(vo, "processes"));
        assertEquals("2147483648", metric(vo, "sga_max_size"));
        assertEquals("Oracle Database 19c Enterprise Edition", metric(vo, "version"));
        assertEquals("2026-07-01T08:00:00", metric(vo, "uptime"));
        // 不能退回通用分支：通用分支会发 SELECT VERSION()，Oracle 上直接语法错
        assertTrue(db.executedSql().stream().noneMatch(s -> s.equals("SELECT VERSION()")),
                "Oracle 不应执行 SELECT VERSION()，实际: " + db.executedSql());
    }

    @Test
    void getServerStatus_oracle_allMetricsFailureReportsUnavailable() throws Exception {
        stubDataSource("ORACLE");
        when(jt.execute(any(ConnectionCallback.class)))
                .thenThrow(new org.springframework.dao.DataAccessResourceFailureException("connection refused"));

        BusinessException error = assertThrows(BusinessException.class,
                () -> service.getServerStatus(1L, "SYSTEM"));

        assertTrue(error.getMessage().contains("服务器状态不可用"), error.getMessage());
    }

    // ── Oracle：进程列表 ────────────────────────────────────────────────────

    @Test
    void getProcessList_oracle_readsVSessionExcludingBackgroundAndSelf() throws Exception {
        stubDataSource("ORACLE");
        FakeDb db = fakeDb();
        db.defaultRow(
                "142", "SCOTT", "APPHOST / sqlplus", "XE", "ACTIVE", "37", "WAITING", "SELECT * FROM emp"
        );

        List<ProcessListItem> list = service.getProcessList(1L);

        assertEquals(1, list.size());
        ProcessListItem item = list.get(0);
        assertEquals("142", item.getId());
        assertEquals("SCOTT", item.getUser());
        assertEquals("APPHOST / sqlplus", item.getHost());
        assertEquals("XE", item.getDb());
        assertEquals("ACTIVE", item.getCommand());
        assertEquals("37", item.getTime());
        assertEquals("WAITING", item.getState());
        assertEquals("SELECT * FROM emp", item.getInfo());

        String sql = db.sqlContaining("v$session");
        assertTrue(sql.contains("s.type <> 'BACKGROUND'"), sql);
        assertTrue(sql.contains("SYS_CONTEXT('USERENV', 'SID')"), sql);
        // sql_text 要靠 v$sql 关联，否则 Info 列永远是空
        assertTrue(sql.contains("LEFT JOIN v$sql"), sql);
    }

    /**
     * v$sql 一个 sql_id 对应多个子游标，只按 sql_id 关联会把一条会话放大成多行。
     * 真机验证（测试实例 XE 11.2）：sql_id {@code 9gkq7rruycsjp} 有 9 个子游标，
     * 只按 sql_id join 出 9 行，补上 {@code q.child_number = s.sql_child_number} 后
     * 回到 1 行。缺这个谓词时 UI 进程列表会出现重复会话（曾观察到 sid=31 出现两次）。
     */
    @Test
    void getProcessList_oracle_joinsVSqlByChildNumberToAvoidDuplicateRows() throws Exception {
        stubDataSource("ORACLE");
        FakeDb db = fakeDb();
        db.defaultRow("142", "SCOTT", "H", "XE", "ACTIVE", "1", "WAITING", "SELECT 1 FROM dual");

        service.getProcessList(1L);

        String sql = db.sqlContaining("v$session").replaceAll("\\s+", " ");
        assertTrue(sql.contains("q.child_number = s.sql_child_number"),
                "v$sql 关联必须带 child_number，否则多子游标会话在进程列表里重复出现，实际: " + sql);
    }

    @Test
    void getProcessList_oracle_truncatesOverlongSqlTextLikeOtherDialects() throws Exception {
        stubDataSource("ORACLE");
        FakeDb db = fakeDb();
        String longSql = "S".repeat(600);
        db.defaultRow("1", "U", "H", "XE", "ACTIVE", "0", "WAITED", longSql);

        String info = service.getProcessList(1L).get(0).getInfo();

        assertEquals(501, info.length());
        assertTrue(info.endsWith("…"));
    }

    // ── Oracle：Kill ────────────────────────────────────────────────────────

    @Test
    void killProcess_oracle_looksUpSerialThenKillsWithSidSerialPair() throws Exception {
        stubDataSource("ORACLE");
        when(jt.queryForObject("SELECT serial# FROM v$session WHERE sid = ?", Long.class, 142L))
                .thenReturn(8891L);

        assertTrue(service.killProcess(1L, "142"));

        // Oracle 的 KILL 必须是 'sid,serial#'，只给 SID 会 ORA-00026
        verify(jt).execute("ALTER SYSTEM KILL SESSION '142,8891' IMMEDIATE");
    }

    @Test
    void killProcess_oracle_sessionAlreadyGone_reportsStableMessage() {
        stubDataSource("ORACLE");
        when(jt.queryForObject("SELECT serial# FROM v$session WHERE sid = ?", Long.class, 142L))
                .thenThrow(new EmptyResultDataAccessException(1));

        BusinessException ex = assertThrows(BusinessException.class, () -> service.killProcess(1L, "142"));

        assertEquals("进程 142 已结束或不存在", ex.getMessage());
        verify(jt, never()).execute(anyString());
    }

    @Test
    void killProcess_oracle_nullSerial_reportsStableMessage() {
        stubDataSource("ORACLE");
        when(jt.queryForObject("SELECT serial# FROM v$session WHERE sid = ?", Long.class, 142L))
                .thenReturn(null);

        BusinessException ex = assertThrows(BusinessException.class, () -> service.killProcess(1L, "142"));

        assertEquals("进程 142 已结束或不存在", ex.getMessage());
        verify(jt, never()).execute(anyString());
    }

    @Test
    void killProcess_oracle_serialLookupFails_reportsUnconfirmedRatherThanSuccess() {
        stubDataSource("ORACLE");
        when(jt.queryForObject("SELECT serial# FROM v$session WHERE sid = ?", Long.class, 142L))
                .thenThrow(new UncategorizedSQLException("lookup", "SELECT serial#",
                        new SQLException("ORA-00942: table or view does not exist", "42000", 942)));

        BusinessException ex = assertThrows(BusinessException.class, () -> service.killProcess(1L, "142"));

        assertEquals("终止进程 142 的结果无法确认，请刷新进程列表后重试", ex.getMessage());
        verify(jt, never()).execute(anyString());
    }

    @Test
    void killProcess_oracle_ora00030_treatedAsAlreadyGone() {
        stubDataSource("ORACLE");
        when(jt.queryForObject("SELECT serial# FROM v$session WHERE sid = ?", Long.class, 142L))
                .thenReturn(8891L);
        doThrow(new UncategorizedSQLException("kill", "ALTER SYSTEM KILL SESSION",
                new SQLException("ORA-00030: User session ID does not exist", "60000", 30)))
                .when(jt).execute("ALTER SYSTEM KILL SESSION '142,8891' IMMEDIATE");

        BusinessException ex = assertThrows(BusinessException.class, () -> service.killProcess(1L, "142"));

        assertEquals("进程 142 已结束或不存在", ex.getMessage());
    }

    /**
     * ORA-00031 是 Kill 被接受的信号，不是失败。
     * <p>
     * 真机验证（测试实例 XE 11.2）：对一条正在跑的长查询发
     * {@code ALTER SYSTEM KILL SESSION '<sid>,<serial#>' IMMEDIATE}，Oracle 返回
     * ORA-00031「标记要终止的会话」，同时长查询侧收到 ORA-00028
     * "your session has been killed"、该 SID 的 serial# 递增（会话被回收）。
     * 原实现把它和 ORA-00030 一起归成"已结束或不存在"并抛异常 → 接口 500，
     * 用户在 UI 上看到失败提示，实际却已经杀成功。
     */
    @Test
    void killProcess_oracle_ora00031MarkedForKill_isSuccessNotFailure() throws Exception {
        stubDataSource("ORACLE");
        when(jt.queryForObject("SELECT serial# FROM v$session WHERE sid = ?", Long.class, 142L))
                .thenReturn(8891L);
        doThrow(new UncategorizedSQLException("kill", "ALTER SYSTEM KILL SESSION",
                new SQLException("ORA-00031: session marked for kill", "60000", 31)))
                .when(jt).execute("ALTER SYSTEM KILL SESSION '142,8891' IMMEDIATE");

        assertTrue(service.killProcess(1L, "142"),
                "ORA-00031 表示 Kill 已被 Oracle 接受并会异步完成，必须返回成功");
    }

    @Test
    void killProcess_oracle_ora00031Localized_isSuccessNotFailure() throws Exception {
        stubDataSource("ORACLE");
        when(jt.queryForObject("SELECT serial# FROM v$session WHERE sid = ?", Long.class, 142L))
                .thenReturn(8891L);
        // 中文环境下驱动回的是本地化文案，只有 ORA 编号是稳定的匹配依据
        doThrow(new UncategorizedSQLException("kill", "ALTER SYSTEM KILL SESSION",
                new SQLException("ORA-00031: 标记要终止的会话\n", "60000", 31)))
                .when(jt).execute("ALTER SYSTEM KILL SESSION '142,8891' IMMEDIATE");

        assertTrue(service.killProcess(1L, "142"),
                "本地化后的 ORA-00031 同样必须判成功，不能依赖英文文案");
    }

    @Test
    void killProcess_oracle_insufficientPrivilege_reportsFailureNotSuccess() {
        stubDataSource("ORACLE");
        when(jt.queryForObject("SELECT serial# FROM v$session WHERE sid = ?", Long.class, 142L))
                .thenReturn(8891L);
        doThrow(new UncategorizedSQLException("kill", "ALTER SYSTEM KILL SESSION",
                new SQLException("ORA-01031: insufficient privileges", "42000", 1031)))
                .when(jt).execute("ALTER SYSTEM KILL SESSION '142,8891' IMMEDIATE");

        BusinessException ex = assertThrows(BusinessException.class, () -> service.killProcess(1L, "142"));

        assertEquals("终止进程 142 失败，请刷新进程列表后重试", ex.getMessage());
    }

    // ── Oracle：变量 / 慢查询 ───────────────────────────────────────────────

    @Test
    void getVariables_oracle_readsVParameterAndLowercasesLike() throws Exception {
        stubDataSource("ORACLE");
        FakeDb db = fakeDb();
        db.defaultRow("sessions", "472");

        Map<String, String> vars = service.getVariables(1L, "SESS'IONS");

        assertEquals("472", vars.get("sessions"));
        String sql = db.sqlContaining("v$parameter");
        // v$parameter.name 是小写，LIKE 两侧都折成小写才匹配得上
        assertTrue(sql.contains("LOWER(name) LIKE '%sess''ions%'"), sql);
    }

    @Test
    void getVariables_oracle_withoutLike_readsAllParameters() throws Exception {
        stubDataSource("ORACLE");
        FakeDb db = fakeDb();
        db.defaultRow("processes", "300");

        assertEquals("300", service.getVariables(1L, null).get("processes"));

        String sql = db.sqlContaining("v$parameter");
        assertFalse(sql.contains("LIKE"), sql);
        assertTrue(sql.contains("ORDER BY name"), sql);
    }

    @Test
    void getSlowQueries_oracle_convertsMicrosecondsAndLimitsByRownum() throws Exception {
        stubDataSource("ORACLE");
        FakeDb db = fakeDb();
        db.defaultRow(
                "SELECT * FROM emp", "1500.5", "9000", "120", "SCOTT", "2026-07-30T10:00:00"
        );

        List<SlowQueryItem> list = service.getSlowQueries(1L, "scott", 25);

        assertEquals(1, list.size());
        assertEquals("SELECT * FROM emp", list.get(0).getSqlText());
        assertEquals("1500.5", list.get(0).getExecutionTimeMs());
        assertEquals("SCOTT", list.get(0).getSchema());

        String sql = db.sqlContaining("v$sql");
        // elapsed_time 是微秒，必须除 1000 才是毫秒，否则面板显示会大 1000 倍
        assertTrue(sql.contains("elapsed_time / 1000"), sql);
        assertTrue(sql.contains("ROWNUM <= 25"), sql);
        // Oracle 没有库维度，databaseName 落到 schema 上且要大写
        assertTrue(sql.contains("parsing_schema_name = 'SCOTT'"), sql);
    }

    @Test
    void getSlowQueries_oracle_clampsLimitAndOmitsSchemaFilterWhenBlank() throws Exception {
        stubDataSource("ORACLE");
        FakeDb db = fakeDb();
        db.defaultRows();

        service.getSlowQueries(1L, "  ", 100_000);

        String sql = db.sqlContaining("v$sql");
        assertTrue(sql.contains("ROWNUM <= 200"), sql);
        assertFalse(sql.contains("parsing_schema_name ="), sql);
    }

    @Test
    void oracleBranch_coversOceanBaseOracleButNotDameng() throws Exception {
        stubDataSource("OCEANBASE_ORACLE");
        FakeDb db = fakeDb();
        db.defaultRow("1", "U", "H", "XE", "ACTIVE", "0", "WAITED", "");
        assertEquals(1, service.getProcessList(1L).size());
        assertTrue(db.sqlContaining("v$session").contains("BACKGROUND"));

        // 达梦 v$ 视图列名与 Oracle 有差异，未实测前显式不支持，而不是发一条会报错的 SQL
        stubDataSource("DM");
        BusinessException ex = assertThrows(BusinessException.class, () -> service.getProcessList(1L));
        assertEquals("DM 暂不支持活动进程监控", ex.getMessage());
    }

    @Test
    void perSecond_dividesCounterByUptime_notRawCounter() {
        // 累计计数 4,800,000 次 / 运行 86,400 秒 ≈ 55.56/s,而非原始 480 万
        assertEquals("55.56", service.perSecond("4800000", "86400"));
        // uptime 缺失 / 为 0 / 计数缺失 → "?",不显示误导数字
        assertEquals("?", service.perSecond("4800000", null));
        assertEquals("?", service.perSecond("4800000", "0"));
        assertEquals("?", service.perSecond(null, "86400"));
    }
}
