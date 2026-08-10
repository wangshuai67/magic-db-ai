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
import com.magicsqlai.vo.SqlCountResultVO;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.mockito.MockedStatic;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.SingleConnectionDataSource;
import org.springframework.test.util.ReflectionTestUtils;

import java.util.ArrayList;
import java.util.List;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.mockStatic;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

/**
 * Phase 2：{@code POST /sql/count} 的服务层行为。
 *
 * <p>统计是查询的附属动作，它失败只能影响「总数」这一个字段：调用方已经拿到并显示的结果集
 * 不受影响，成功状态也不该被拖成失败。所以这里重点断言三件事：
 * 成功时 totalRows/totalState 正确、失败与取消时 totalRows 保持 {@code null} 而不是 0、
 * 以及统计不写执行历史（否则历史会被同一次查询的重复 COUNT 刷满）。
 */
class SqlExecutorCountRowsTest {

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

    private JdbcTemplate h2(int rowCount) {
        SingleConnectionDataSource ds = new SingleConnectionDataSource(
                "jdbc:h2:mem:count_" + System.nanoTime() + ";DB_CLOSE_DELAY=-1", "sa", "", true);
        openDataSources.add(ds);
        JdbcTemplate jt = new JdbcTemplate(ds);
        jt.execute("CREATE TABLE t (id INT PRIMARY KEY, name VARCHAR(50))");
        if (rowCount > 0) {
            jt.update("INSERT INTO t (id, name) SELECT X, 'n' || X FROM SYSTEM_RANGE(1, ?)", rowCount);
        }
        return jt;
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

    // ── 成功路径 ────────────────────────────────────────────────────────────────

    @Test
    @DisplayName("统计成功返回精确总数并回显 executionId")
    void countReturnsExactTotalAndEchoesExecutionId() {
        JdbcTemplate jt = h2(42);
        try (MockedStatic<DynamicDataSource> mocked = mockStatic(DynamicDataSource.class)) {
            mocked.when(() -> DynamicDataSource.getJdbcTemplate(any(), any())).thenReturn(jt);

            SqlCountResultVO vo = service.countRows(dto("SELECT * FROM t", "count-1"));

            assertThat(vo.getSuccess()).isTrue();
            assertThat(vo.getExecutionId()).isEqualTo("count-1");
            assertThat(vo.getTotalRows()).isEqualTo(42L);
            assertThat(vo.getTotalState()).isEqualTo("exact");
            assertThat(vo.getStatus()).isEqualTo("success");
        }
    }

    @Test
    @DisplayName("空表统计出确定的 0，而不是未知")
    void countOnEmptyTableIsExactZeroNotUnknown() {
        JdbcTemplate jt = h2(0);
        try (MockedStatic<DynamicDataSource> mocked = mockStatic(DynamicDataSource.class)) {
            mocked.when(() -> DynamicDataSource.getJdbcTemplate(any(), any())).thenReturn(jt);

            SqlCountResultVO vo = service.countRows(dto("SELECT * FROM t", "count-empty"));

            assertThat(vo.getSuccess()).isTrue();
            assertThat(vo.getTotalRows()).isEqualTo(0L);
            // 0 是「空表」这个确定事实，绝不能被当成 unknown。
            assertThat(vo.getTotalState()).isEqualTo("exact");
        }
    }

    @Test
    @DisplayName("未传 executionId 时服务端补一个并回显，保证统计仍可被取消")
    void countGeneratesExecutionIdWhenMissing() {
        JdbcTemplate jt = h2(3);
        try (MockedStatic<DynamicDataSource> mocked = mockStatic(DynamicDataSource.class)) {
            mocked.when(() -> DynamicDataSource.getJdbcTemplate(any(), any())).thenReturn(jt);

            SqlCountResultVO vo = service.countRows(dto("SELECT * FROM t", null));

            assertThat(vo.getExecutionId()).isNotBlank();
            assertThat(vo.getTotalRows()).isEqualTo(3L);
        }
    }

    /**
     * 回退计数上限。{@code FALLBACK_COUNT_MAX_ROWS} 是编译期常量（javac 会内联到使用处），
     * 反射改不动，所以这里按真实边界造数据来验证阈值。
     */
    private static final int FALLBACK_CAP = 100000;

    @Test
    @DisplayName("总数正好到达回退上限时标成 estimated，表示真实总数只会更多")
    void countAtFallbackCapIsEstimated() {
        JdbcTemplate jt = h2(FALLBACK_CAP);
        try (MockedStatic<DynamicDataSource> mocked = mockStatic(DynamicDataSource.class)) {
            mocked.when(() -> DynamicDataSource.getJdbcTemplate(any(), any())).thenReturn(jt);

            SqlCountResultVO vo = service.countRows(dto("SELECT * FROM t", "count-at-cap"));

            assertThat(vo.getSuccess()).isTrue();
            assertThat(vo.getTotalRows()).isEqualTo((long) FALLBACK_CAP);
            // 数到上限就无法区分「刚好这么多」和「还有更多」，只能报下限。
            assertThat(vo.getTotalState()).isEqualTo("estimated");
        }
    }

    @Test
    @DisplayName("总数差一行没到上限时仍是 exact，边界不能提前降级")
    void countJustBelowFallbackCapStaysExact() {
        JdbcTemplate jt = h2(FALLBACK_CAP - 1);
        try (MockedStatic<DynamicDataSource> mocked = mockStatic(DynamicDataSource.class)) {
            mocked.when(() -> DynamicDataSource.getJdbcTemplate(any(), any())).thenReturn(jt);

            SqlCountResultVO vo = service.countRows(dto("SELECT * FROM t", "count-below-cap"));

            assertThat(vo.getTotalRows()).isEqualTo((long) (FALLBACK_CAP - 1));
            assertThat(vo.getTotalState()).isEqualTo("exact");
        }
    }

    // ── 失败路径：只降级总数，不影响结果集 ──────────────────────────────────────

    @Test
    @DisplayName("统计失败时 totalRows 保持 null 而不是 0，状态为 unknown")
    void countFailureLeavesTotalNullNotZero() {
        JdbcTemplate jt = h2(1);
        try (MockedStatic<DynamicDataSource> mocked = mockStatic(DynamicDataSource.class)) {
            mocked.when(() -> DynamicDataSource.getJdbcTemplate(any(), any())).thenReturn(jt);

            SqlCountResultVO vo = service.countRows(dto("SELECT * FROM no_such_table", "count-fail"));

            assertThat(vo.getSuccess()).isFalse();
            assertThat(vo.getStatus()).isEqualTo("error");
            // 失败填 0 会让前端显示「共 0 行」，把一次统计故障伪装成空结果。
            assertThat(vo.getTotalRows()).isNull();
            assertThat(vo.getTotalState()).isEqualTo("unknown");
            assertThat(vo.getMessage()).isNotBlank();
        }
    }

    @Test
    @DisplayName("用户取消统计判成 cancelled，不算失败")
    void cancelledCountIsNotReportedAsError() {
        JdbcTemplate jt = h2(5);
        try (MockedStatic<DynamicDataSource> mocked = mockStatic(DynamicDataSource.class)) {
            mocked.when(() -> DynamicDataSource.getJdbcTemplate(any(), any())).thenReturn(jt);

            // 先登记取消，统计语句一创建就被 cancel
            service.cancelExecution("count-cancel");
            SqlCountResultVO vo = service.countRows(dto("SELECT * FROM t", "count-cancel"));

            assertThat(vo.getStatus()).isEqualTo("cancelled");
            if (!Boolean.TRUE.equals(vo.getSuccess())) {
                // 取消是用户主动行为，不该被当成统计故障留下 error 状态
                assertThat(vo.getTotalRows()).isNull();
                assertThat(vo.getTotalState()).isEqualTo("unknown");
            }
        }
    }

    @Test
    @DisplayName("统计结束后注册项被清理，不泄漏")
    void countUnregistersExecution() {
        JdbcTemplate jt = h2(2);
        try (MockedStatic<DynamicDataSource> mocked = mockStatic(DynamicDataSource.class)) {
            mocked.when(() -> DynamicDataSource.getJdbcTemplate(any(), any())).thenReturn(jt);

            service.countRows(dto("SELECT * FROM t", "count-cleanup"));

            assertThat(registry().activeCount()).isZero();
            assertThat(registry().isActive("count-cleanup")).isFalse();
        }
    }

    @Test
    @DisplayName("统计失败时注册项同样被清理")
    void countUnregistersAfterFailure() {
        JdbcTemplate jt = h2(1);
        try (MockedStatic<DynamicDataSource> mocked = mockStatic(DynamicDataSource.class)) {
            mocked.when(() -> DynamicDataSource.getJdbcTemplate(any(), any())).thenReturn(jt);

            service.countRows(dto("SELECT * FROM nope", "count-fail-cleanup"));

            assertThat(registry().activeCount()).isZero();
        }
    }

    // ── 不写执行历史 ────────────────────────────────────────────────────────────

    @Test
    @DisplayName("统计不写 sql_history：否则历史会被同一次查询的重复 COUNT 刷满")
    void countDoesNotWriteHistory() {
        JdbcTemplate jt = h2(9);
        try (MockedStatic<DynamicDataSource> mocked = mockStatic(DynamicDataSource.class)) {
            mocked.when(() -> DynamicDataSource.getJdbcTemplate(any(), any())).thenReturn(jt);

            service.countRows(dto("SELECT * FROM t", "count-nohistory"));

            verify(sqlHistoryMapper, never()).insert(any());
        }
    }

    @Test
    @DisplayName("统计失败也不写执行历史")
    void failedCountDoesNotWriteHistory() {
        JdbcTemplate jt = h2(1);
        try (MockedStatic<DynamicDataSource> mocked = mockStatic(DynamicDataSource.class)) {
            mocked.when(() -> DynamicDataSource.getJdbcTemplate(any(), any())).thenReturn(jt);

            service.countRows(dto("SELECT * FROM nope", "count-nohistory-fail"));

            verify(sqlHistoryMapper, never()).insert(any());
        }
    }

    // ── 入口校验 ────────────────────────────────────────────────────────────────

    @Test
    @DisplayName("非查询语句不允许统计：不能借 count 接口跑 DML/DDL")
    void countRejectsNonQueryStatements() {
        assertThatThrownBy(() -> service.countRows(dto("UPDATE t SET name = 'x'", "count-dml")))
                .isInstanceOf(BusinessException.class)
                .hasMessageContaining("只允许统计查询语句");
        assertThatThrownBy(() -> service.countRows(dto("DROP TABLE t", "count-ddl")))
                .isInstanceOf(BusinessException.class);
    }

    @Test
    @DisplayName("数据源不存在时抛业务异常，而不是返回一个总数为 0 的成功结果")
    void countRejectsMissingDataSource() {
        SqlExecuteDTO d = dto("SELECT * FROM t", "count-nods");
        d.setDataSourceId(999L);

        assertThatThrownBy(() -> service.countRows(d)).isInstanceOf(BusinessException.class);
    }

    @Test
    @DisplayName("安全守卫拦下的 SQL 不执行统计")
    void countRespectsSafetyGuard() {
        when(sqlSafetyConfig.isGuardEnabled()).thenReturn(true);
        var check = new com.magicsqlai.vo.SqlSafetyCheckVO();
        check.setSafe(false);
        check.setReason("blocked by test");
        when(sqlSafetyGuardService.inspect(any(), any())).thenReturn(check);

        assertThatThrownBy(() -> service.countRows(dto("SELECT * FROM t", "count-guard")))
                .isInstanceOf(BusinessException.class)
                .hasMessageContaining("blocked by test");
    }
}
