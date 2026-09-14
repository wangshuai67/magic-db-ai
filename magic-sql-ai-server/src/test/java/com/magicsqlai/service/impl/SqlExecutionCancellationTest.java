package com.magicsqlai.service.impl;

import com.magicsqlai.common.BusinessException;
import com.magicsqlai.config.DynamicDataSource;
import com.magicsqlai.config.SqlSafetyConfig;
import com.magicsqlai.dto.SqlExecuteDTO;
import com.magicsqlai.entity.DataSource;
import com.magicsqlai.mapper.DataSourceMapper;
import com.magicsqlai.mapper.SqlHistoryMapper;
import com.magicsqlai.service.DataSourcePasswordCrypto;
import com.magicsqlai.service.SqlExecutionRegistry;
import com.magicsqlai.service.SqlSafetyGuardService;
import com.magicsqlai.vo.SqlCancelResultVO;
import com.magicsqlai.vo.SqlResultVO;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.mockito.MockedStatic;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.DelegatingDataSource;
import org.springframework.jdbc.datasource.SingleConnectionDataSource;
import org.springframework.test.util.ReflectionTestUtils;

import java.lang.reflect.InvocationHandler;
import java.lang.reflect.InvocationTargetException;
import java.lang.reflect.Proxy;
import java.sql.CallableStatement;
import java.sql.Connection;
import java.sql.PreparedStatement;
import java.sql.SQLException;
import java.sql.Statement;
import java.util.ArrayList;
import java.util.List;
import java.util.concurrent.atomic.AtomicInteger;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.mockStatic;
import static org.mockito.Mockito.when;

/**
 * SQL 执行取消与超时在服务层的行为测试（真实 H2 内存库）。
 *
 * <p>验证的是「点了停止到底有没有真的作用到数据库语句上」这条链路：executionId 回显、
 * 语句被注册进取消注册表并真的收到 {@code Statement.cancel()}、终态被判成
 * cancelled / timed_out 而不是一次普通 SQL 错误。
 *
 * <p>取消是否真的能让某个驱动中断一条正在跑的语句由驱动决定，H2 对「取消请求早于语句开始」
 * 的场景并不中止执行。所以这里不去断言 H2 的中止行为（那会变成靠时序碰运气的脆弱测试），
 * 而是断言两件确定的事：cancel 调用确实到达了语句对象，以及服务端据此给出的终态。
 * 注册表自身的并发和幂等语义由 {@code SqlExecutionRegistryTest} 覆盖。
 */
class SqlExecutionCancellationTest {

    private DataSourceMapper dataSourceMapper;
    private SqlHistoryMapper sqlHistoryMapper;
    private DataSourcePasswordCrypto passwordCrypto;
    private SqlSafetyGuardService sqlSafetyGuardService;
    private SqlSafetyConfig sqlSafetyConfig;
    private SqlExecutorServiceImpl service;

    private final List<SingleConnectionDataSource> openDataSources = new ArrayList<>();

    @BeforeEach
    void setUp() {
        dataSourceMapper = mock(DataSourceMapper.class);
        sqlHistoryMapper = mock(SqlHistoryMapper.class);
        passwordCrypto = mock(DataSourcePasswordCrypto.class);
        sqlSafetyGuardService = mock(SqlSafetyGuardService.class);
        sqlSafetyConfig = mock(SqlSafetyConfig.class);
        service = new SqlExecutorServiceImpl(
                dataSourceMapper, sqlHistoryMapper, passwordCrypto, sqlSafetyGuardService, sqlSafetyConfig);
        // @Value 字段在单测里不会被注入，手动给出与 application.yml 一致的默认值。
        ReflectionTestUtils.setField(service, "defaultMaxRows", 500);
        ReflectionTestUtils.setField(service, "hardMaxRows", 100000);
        ReflectionTestUtils.setField(service, "maxQueryTimeoutSecs", 3600);
        ReflectionTestUtils.setField(service, "maxFetchSize", 10000);

        when(passwordCrypto.decryptIfPresent(any())).thenReturn("");
        when(sqlSafetyConfig.isGuardEnabled()).thenReturn(false);

        DataSource ds = new DataSource();
        ds.setId(1L);
        ds.setDbType("H2");
        when(dataSourceMapper.selectById(1L)).thenReturn(ds);
    }

    @AfterEach
    void tearDown() {
        openDataSources.forEach(SingleConnectionDataSource::destroy);
        openDataSources.clear();
    }

    private CancelSpyDataSource h2DataSource() {
        SingleConnectionDataSource ds = new SingleConnectionDataSource(
                "jdbc:h2:mem:cancel_" + System.nanoTime() + ";DB_CLOSE_DELAY=-1", "sa", "", true);
        openDataSources.add(ds);
        return new CancelSpyDataSource(ds);
    }

    /** 建一张含 rowCount 行的表，返回带 cancel 计数的模板。 */
    private JdbcTemplate h2(int rowCount) {
        JdbcTemplate jt = new JdbcTemplate(h2DataSource());
        jt.execute("CREATE TABLE t (id INT PRIMARY KEY, name VARCHAR(50))");
        if (rowCount > 0) {
            jt.update("INSERT INTO t (id, name) SELECT X, 'n' || X FROM SYSTEM_RANGE(1, ?)", rowCount);
        }
        return jt;
    }

    private static CancelSpyDataSource spyOf(JdbcTemplate jt) {
        return (CancelSpyDataSource) jt.getDataSource();
    }

    private SqlExecuteDTO dto(String sql, String executionId) {
        SqlExecuteDTO d = new SqlExecuteDTO();
        d.setDataSourceId(1L);
        d.setSql(sql);
        d.setExecutionId(executionId);
        return d;
    }

    private SqlExecutionRegistry registry() {
        return (SqlExecutionRegistry) ReflectionTestUtils.getField(service, "executionRegistry");
    }

    @Test
    @DisplayName("执行结果回显客户端传入的 executionId 并给出 success 状态")
    void executeEchoesExecutionIdAndStatus() {
        JdbcTemplate jt = h2(3);
        try (MockedStatic<DynamicDataSource> mocked = mockStatic(DynamicDataSource.class)) {
            mocked.when(() -> DynamicDataSource.getJdbcTemplate(any(), any())).thenReturn(jt);

            SqlResultVO result = service.execute(dto("SELECT * FROM t", "client-exec-1"));

            assertThat(result.getExecutionId()).isEqualTo("client-exec-1");
            assertThat(result.getStatus()).isEqualTo("success");
            assertThat(result.getSuccess()).isTrue();
        }
    }

    @Test
    @DisplayName("未传 executionId 时服务端补一个并回显")
    void executeGeneratesExecutionIdWhenMissing() {
        JdbcTemplate jt = h2(1);
        try (MockedStatic<DynamicDataSource> mocked = mockStatic(DynamicDataSource.class)) {
            mocked.when(() -> DynamicDataSource.getJdbcTemplate(any(), any())).thenReturn(jt);

            SqlResultVO result = service.execute(dto("SELECT * FROM t", null));

            assertThat(result.getExecutionId()).isNotBlank().startsWith("srv-");
            assertThat(result.getStatus()).isEqualTo("success");
        }
    }

    @Test
    @DisplayName("执行结束后注册表已清空，不泄漏注册项")
    void executionIsUnregisteredAfterCompletion() {
        JdbcTemplate jt = h2(1);
        try (MockedStatic<DynamicDataSource> mocked = mockStatic(DynamicDataSource.class)) {
            mocked.when(() -> DynamicDataSource.getJdbcTemplate(any(), any())).thenReturn(jt);

            service.execute(dto("SELECT * FROM t", "exec-cleanup"));

            assertThat(registry().activeCount()).isZero();
            assertThat(registry().isActive("exec-cleanup")).isFalse();
        }
    }

    @Test
    @DisplayName("SQL 执行失败时注册项同样被清理")
    void executionIsUnregisteredAfterFailure() {
        JdbcTemplate jt = h2(1);
        try (MockedStatic<DynamicDataSource> mocked = mockStatic(DynamicDataSource.class)) {
            mocked.when(() -> DynamicDataSource.getJdbcTemplate(any(), any())).thenReturn(jt);

            SqlResultVO result = service.execute(dto("SELECT * FROM no_such_table", "exec-fail"));

            assertThat(result.getSuccess()).isFalse();
            assertThat(result.getStatus()).isEqualTo("error");
            assertThat(registry().activeCount()).isZero();
        }
    }

    @Test
    @DisplayName("SELECT 语句被注册：取消请求真的到达了 Statement")
    void queryStatementReceivesDriverCancel() {
        JdbcTemplate jt = h2(5);
        try (MockedStatic<DynamicDataSource> mocked = mockStatic(DynamicDataSource.class)) {
            mocked.when(() -> DynamicDataSource.getJdbcTemplate(any(), any())).thenReturn(jt);

            // 先登记取消，语句一创建就会被 cancel —— 借此验证 attach 链路通了。
            service.cancelExecution("exec-query-cancel");
            service.execute(dto("SELECT * FROM t", "exec-query-cancel"));

            assertThat(spyOf(jt).cancelCount.get()).isGreaterThanOrEqualTo(1);
        }
    }

    @Test
    @DisplayName("DML 语句被注册：UPDATE 也能收到取消，不再是不可中断的黑盒")
    void dmlStatementReceivesDriverCancel() {
        JdbcTemplate jt = h2(20);
        try (MockedStatic<DynamicDataSource> mocked = mockStatic(DynamicDataSource.class)) {
            mocked.when(() -> DynamicDataSource.getJdbcTemplate(any(), any())).thenReturn(jt);

            service.cancelExecution("exec-dml-cancel");
            service.execute(dto("UPDATE t SET name = 'x'", "exec-dml-cancel"));

            // 改造前 DML 走 jdbcTemplate.update()，Statement 被 Spring 私有持有，
            // 外部拿不到句柄，长 UPDATE 根本无法取消。
            assertThat(spyOf(jt).cancelCount.get()).isGreaterThanOrEqualTo(1);
        }
    }

    @Test
    @DisplayName("分页查询路径的语句同样被注册")
    void paginatedStatementReceivesDriverCancel() {
        JdbcTemplate jt = h2(30);
        try (MockedStatic<DynamicDataSource> mocked = mockStatic(DynamicDataSource.class)) {
            mocked.when(() -> DynamicDataSource.getJdbcTemplate(any(), any())).thenReturn(jt);

            service.cancelExecution("exec-page-cancel");

            SqlExecuteDTO d = dto("SELECT * FROM t", "exec-page-cancel");
            d.setOffset(0);
            d.setLimit(10);
            service.executeSelect(d);

            assertThat(spyOf(jt).cancelCount.get()).isGreaterThanOrEqualTo(1);
        }
    }

    @Test
    @DisplayName("取消期间语句报错时判为 cancelled，而不是普通 SQL 错误")
    void failureDuringCancelIsReportedAsCancelled() {
        JdbcTemplate jt = h2(1);
        try (MockedStatic<DynamicDataSource> mocked = mockStatic(DynamicDataSource.class)) {
            mocked.when(() -> DynamicDataSource.getJdbcTemplate(any(), any())).thenReturn(jt);

            service.cancelExecution("exec-cancel-error");
            // 语句失败 + 取消标记已置：终态必须是 cancelled。
            // 驱动把「被取消」报成 SQLTimeoutException / 语法类错误 / 自定义错误码都有，
            // 靠错误文案匹配一定漏判，所以只看注册表的取消标记。
            SqlResultVO result = service.execute(dto("SELECT * FROM no_such_table", "exec-cancel-error"));

            assertThat(result.getSuccess()).isFalse();
            assertThat(result.getStatus()).isEqualTo("cancelled");
            assertThat(result.getMessage()).isEqualTo("查询已取消");
        }
    }

    @Test
    @DisplayName("取消到得太晚、语句已跑完时如实报 success，不谎报取消")
    void lateCancelOnFinishedStatementStillReportsSuccess() {
        JdbcTemplate jt = h2(3);
        try (MockedStatic<DynamicDataSource> mocked = mockStatic(DynamicDataSource.class)) {
            mocked.when(() -> DynamicDataSource.getJdbcTemplate(any(), any())).thenReturn(jt);

            service.cancelExecution("exec-too-late");
            SqlResultVO result = service.execute(dto("SELECT * FROM t", "exec-too-late"));

            // 取消请求已发出，但这条语句还是完整跑完了，结果是可信的。
            assertThat(result.getSuccess()).isTrue();
            assertThat(result.getStatus()).isEqualTo("success");
            assertThat(result.getRowCount()).isEqualTo(3);
        }
    }

    @Test
    @DisplayName("取消后批量脚本不再执行剩余语句，且不报 success")
    void cancelStopsRemainingBatchStatements() {
        JdbcTemplate jt = h2(5);
        try (MockedStatic<DynamicDataSource> mocked = mockStatic(DynamicDataSource.class)) {
            mocked.when(() -> DynamicDataSource.getJdbcTemplate(any(), any())).thenReturn(jt);

            service.cancelExecution("exec-batch-stop");

            SqlResultVO result = service.execute(dto(
                    "UPDATE t SET name='a'; UPDATE t SET name='b'; UPDATE t SET name='c'", "exec-batch-stop"));

            // 第一条之后就该停下，剩下两条不能继续发给数据库。
            assertThat(result.getBatchItems()).hasSize(1);
            assertThat(result.getStatus()).isEqualTo("cancelled");
            assertThat(result.getMessage()).contains("剩余语句未执行");
            // 第二、三条没执行过，name 只应停在 'a'。
            assertThat(jt.queryForObject("SELECT DISTINCT name FROM t", String.class)).isEqualTo("a");
        }
    }

    @Test
    @DisplayName("未取消的批量脚本正常跑完所有语句")
    void batchWithoutCancelRunsAllStatements() {
        JdbcTemplate jt = h2(5);
        try (MockedStatic<DynamicDataSource> mocked = mockStatic(DynamicDataSource.class)) {
            mocked.when(() -> DynamicDataSource.getJdbcTemplate(any(), any())).thenReturn(jt);

            SqlResultVO result = service.execute(dto(
                    "UPDATE t SET name='a'; UPDATE t SET name='b'; UPDATE t SET name='c'", "exec-batch-full"));

            assertThat(result.getBatchItems()).hasSize(3);
            assertThat(result.getStatus()).isEqualTo("success");
            assertThat(jt.queryForObject("SELECT DISTINCT name FROM t", String.class)).isEqualTo("c");
        }
    }

    @Test
    @DisplayName("取消请求到达时语句已跑完，返回 already_finished")
    void cancelAfterCompletionReportsAlreadyFinished() {
        JdbcTemplate jt = h2(2);
        try (MockedStatic<DynamicDataSource> mocked = mockStatic(DynamicDataSource.class)) {
            mocked.when(() -> DynamicDataSource.getJdbcTemplate(any(), any())).thenReturn(jt);

            SqlResultVO result = service.execute(dto("SELECT * FROM t", "exec-late-cancel"));
            assertThat(result.getSuccess()).isTrue();

            SqlCancelResultVO cancelVo = service.cancelExecution("exec-late-cancel");

            // 前端据此接受原始结果，而不是显示误导性的「已手动中断执行」。
            assertThat(cancelVo.getStatus()).isEqualTo("already_finished");
            assertThat(cancelVo.getFound()).isTrue();
            assertThat(cancelVo.getCancelRequested()).isFalse();
        }
    }

    @Test
    @DisplayName("取消尚未开始的执行时登记取消意图，返回 pending")
    void cancelBeforeExecutionStartsIsRemembered() {
        SqlCancelResultVO vo = service.cancelExecution("not-started-yet");

        // 不能报 not_found：前端先 abort 了 HTTP、取消请求可能早于执行线程注册到达，
        // 此时必须记住取消意图，等语句一开始就立刻取消。
        assertThat(vo.getStatus()).isEqualTo("pending");
        assertThat(vo.getCancelRequested()).isTrue();
    }

    @Test
    @DisplayName("重复使用运行中的 executionId 被拒绝（409）")
    void duplicateExecutionIdRejected() {
        JdbcTemplate jt = h2(1);
        try (MockedStatic<DynamicDataSource> mocked = mockStatic(DynamicDataSource.class)) {
            mocked.when(() -> DynamicDataSource.getJdbcTemplate(any(), any())).thenReturn(jt);

            SqlExecutionRegistry reg = registry();
            SqlExecutionRegistry.Registration held = reg.register("busy-id", 1L, null);
            try {
                assertThatThrownBy(() -> service.execute(dto("SELECT * FROM t", "busy-id")))
                        .isInstanceOf(BusinessException.class)
                        .hasMessageContaining("正在使用中");
            } finally {
                reg.unregister(held);
            }
        }
    }

    @Test
    @DisplayName("timeoutSecs 生效：超时被判为 timed_out 而不是普通错误")
    void queryTimeoutMarksResultTimedOut() {
        JdbcTemplate jt = h2(0);
        try (MockedStatic<DynamicDataSource> mocked = mockStatic(DynamicDataSource.class)) {
            mocked.when(() -> DynamicDataSource.getJdbcTemplate(any(), any())).thenReturn(jt);

            // H2 没有内建 sleep，用三表笛卡尔积做一个必然超过 1s 的查询。
            jt.execute("CREATE TABLE big (id INT)");
            jt.update("INSERT INTO big SELECT X FROM SYSTEM_RANGE(1, 3000)");

            SqlExecuteDTO d = dto("SELECT COUNT(*) FROM big a, big b, big c", "exec-timeout");
            d.setTimeoutSecs(1);

            SqlResultVO result = service.execute(d);

            assertThat(result.getSuccess()).isFalse();
            assertThat(result.getStatus()).isEqualTo("timed_out");
            assertThat(result.getMessage()).isEqualTo("查询已超时并被中止");
        }
    }

    @Test
    @DisplayName("PostgreSQL JDBC 以 SQLState 57014 表达 query timeout 时仍被识别")
    void postgresqlQueryTimeoutSqlStateIsRecognized() {
        var wrapped = new org.springframework.jdbc.UncategorizedSQLException(
                "query", "SELECT pg_sleep(20)",
                new java.sql.SQLException("canceling statement due to user request", "57014"));

        Boolean timeout = ReflectionTestUtils.invokeMethod(service, "isTimeout", wrapped);

        assertThat(timeout).isTrue();
    }

    @Test
    @DisplayName("普通 JDBC 错误不能因 SQLState 非 57014 被误判为超时")
    void ordinarySqlStateRemainsError() {
        Boolean timeout = ReflectionTestUtils.invokeMethod(
                service,
                "isTimeout",
                new java.sql.SQLException("syntax error", "42000"));
        assertThat(timeout).isFalse();
    }

    @Test
    @DisplayName("timeoutSecs 被收敛到服务端上限")
    void timeoutIsClampedToServerMax() {
        ReflectionTestUtils.setField(service, "maxQueryTimeoutSecs", 5);
        SqlExecuteDTO d = dto("SELECT 1", "exec-clamp");

        d.setTimeoutSecs(99999);
        assertThat((Integer) ReflectionTestUtils.invokeMethod(service, "resolveTimeoutSecs", d)).isEqualTo(5);
        d.setTimeoutSecs(3);
        assertThat((Integer) ReflectionTestUtils.invokeMethod(service, "resolveTimeoutSecs", d)).isEqualTo(3);
        d.setTimeoutSecs(0);
        assertThat((Integer) ReflectionTestUtils.invokeMethod(service, "resolveTimeoutSecs", d)).isZero();
        d.setTimeoutSecs(null);
        assertThat((Integer) ReflectionTestUtils.invokeMethod(service, "resolveTimeoutSecs", d)).isZero();
        d.setTimeoutSecs(-5);
        assertThat((Integer) ReflectionTestUtils.invokeMethod(service, "resolveTimeoutSecs", d)).isZero();
    }

    @Test
    @DisplayName("fetchSize 被收敛到服务端上限")
    void fetchSizeIsClampedToServerMax() {
        ReflectionTestUtils.setField(service, "maxFetchSize", 1000);
        SqlExecuteDTO d = dto("SELECT 1", "exec-fetch");

        d.setFetchSize(50000);
        assertThat((Integer) ReflectionTestUtils.invokeMethod(service, "resolveFetchSize", d)).isEqualTo(1000);
        d.setFetchSize(200);
        assertThat((Integer) ReflectionTestUtils.invokeMethod(service, "resolveFetchSize", d)).isEqualTo(200);
        d.setFetchSize(null);
        assertThat((Integer) ReflectionTestUtils.invokeMethod(service, "resolveFetchSize", d)).isZero();
        d.setFetchSize(0);
        assertThat((Integer) ReflectionTestUtils.invokeMethod(service, "resolveFetchSize", d)).isZero();
    }

    @Test
    @DisplayName("传入 fetchSize 后查询结果不受影响")
    void fetchSizeDoesNotBreakQuery() {
        JdbcTemplate jt = h2(10);
        try (MockedStatic<DynamicDataSource> mocked = mockStatic(DynamicDataSource.class)) {
            mocked.when(() -> DynamicDataSource.getJdbcTemplate(any(), any())).thenReturn(jt);

            SqlExecuteDTO d = dto("SELECT * FROM t", "exec-fetch-ok");
            d.setFetchSize(5);
            SqlResultVO result = service.execute(d);

            assertThat(result.getSuccess()).isTrue();
            assertThat(result.getRowCount()).isEqualTo(10);
        }
    }

    @Test
    @DisplayName("shutdown 取消在跑的执行并清空注册表")
    void shutdownClearsRegistry() {
        SqlExecutionRegistry reg = registry();
        SqlExecutionRegistry.Registration held = reg.register("shutdown-exec", 1L, null);
        assertThat(reg.activeCount()).isEqualTo(1);

        service.shutdownExecutions();

        assertThat(reg.activeCount()).isZero();
        assertThat(held.isCancelRequested()).isTrue();
    }

    /**
     * 包一层数据源，把每个 Statement 上的 {@code cancel()} 调用计数。
     *
     * <p>用它验证「语句确实被注册进取消注册表」——这是本阶段的核心改动。是否真的中止
     * 一条在跑的语句取决于驱动，不在服务端可断言的范围内。
     */
    private static final class CancelSpyDataSource extends DelegatingDataSource {

        private final AtomicInteger cancelCount = new AtomicInteger();

        CancelSpyDataSource(javax.sql.DataSource target) {
            super(target);
        }

        @Override
        public Connection getConnection() throws SQLException {
            return wrapConnection(super.getConnection());
        }

        @Override
        public Connection getConnection(String username, String password) throws SQLException {
            return wrapConnection(super.getConnection(username, password));
        }

        private Connection wrapConnection(Connection target) {
            return (Connection) Proxy.newProxyInstance(
                    getClass().getClassLoader(), new Class<?>[]{Connection.class}, handlerFor(target));
        }

        private InvocationHandler handlerFor(Connection target) {
            return (proxy, method, args) -> {
                Object returned = invoke(target, method, args);
                if (returned instanceof Statement stmt) {
                    return wrapStatement(stmt);
                }
                return returned;
            };
        }

        private Statement wrapStatement(Statement target) {
            Class<?> iface = target instanceof CallableStatement ? CallableStatement.class
                    : target instanceof PreparedStatement ? PreparedStatement.class
                    : Statement.class;
            return (Statement) Proxy.newProxyInstance(
                    getClass().getClassLoader(),
                    new Class<?>[]{iface},
                    (proxy, method, args) -> {
                        if ("cancel".equals(method.getName()) && (args == null || args.length == 0)) {
                            cancelCount.incrementAndGet();
                        }
                        return invoke(target, method, args);
                    });
        }

        private static Object invoke(Object target, java.lang.reflect.Method method, Object[] args) throws Throwable {
            try {
                return method.invoke(target, args);
            } catch (InvocationTargetException e) {
                throw e.getCause() != null ? e.getCause() : e;
            }
        }
    }
}
