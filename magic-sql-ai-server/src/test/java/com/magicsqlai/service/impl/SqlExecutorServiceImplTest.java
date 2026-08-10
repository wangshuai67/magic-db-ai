package com.magicsqlai.service.impl;

import com.magicsqlai.common.BusinessException;
import com.magicsqlai.dto.SqlExecuteDTO;
import com.magicsqlai.service.SqlExecutorService;
import com.magicsqlai.vo.SqlHistoryVO;
import com.magicsqlai.vo.SqlResultVO;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.test.context.ActiveProfiles;
import org.springframework.test.util.ReflectionTestUtils;

import java.util.List;

import static org.junit.jupiter.api.Assertions.*;

@SpringBootTest
@ActiveProfiles("test")
class SqlExecutorServiceImplTest {

    @Autowired
    private SqlExecutorService sqlExecutorService;

    @Test
    void shouldTruncateLargeQueryResultByMaxRows() {
        SqlExecuteDTO dto = new SqlExecuteDTO();
        dto.setDataSourceId(1L);
        dto.setSql("""
                WITH RECURSIVE seq(n) AS (
                    SELECT 1
                    UNION ALL
                    SELECT n + 1 FROM seq WHERE n < 20
                )
                SELECT n FROM seq
                """);
        dto.setMaxRows(5);

        SqlResultVO result = sqlExecutorService.execute(dto);

        assertTrue(Boolean.TRUE.equals(result.getSuccess()));
        assertEquals("QUERY", result.getSqlType());
        assertEquals(5, result.getRowCount());
        assertEquals(5, result.getData().size());
        assertTrue(Boolean.TRUE.equals(result.getTruncated()));
        assertEquals(5, result.getMaxRows());
    }

    @Test
    void execute_nonExistentDataSource_throwsBusinessException() {
        SqlExecuteDTO dto = new SqlExecuteDTO();
        dto.setDataSourceId(999999L);
        dto.setSql("SELECT 1");
        assertThrows(BusinessException.class, () -> sqlExecutorService.execute(dto));
    }

    @Test
    void executeSelect_withDml_throwsBusinessException() {
        SqlExecuteDTO dto = new SqlExecuteDTO();
        dto.setDataSourceId(1L);
        dto.setSql("INSERT INTO foo VALUES (1)");
        assertThrows(BusinessException.class, () -> sqlExecutorService.executeSelect(dto));
    }

    @Test
    void executeSelect_withSelect_succeeds() {
        SqlExecuteDTO dto = new SqlExecuteDTO();
        dto.setDataSourceId(1L);
        dto.setSql("SELECT 1 AS val");
        SqlResultVO result = sqlExecutorService.executeSelect(dto);
        assertTrue(Boolean.TRUE.equals(result.getSuccess()));
        assertEquals("QUERY", result.getSqlType());
    }

    private static final String SEQ_20_SQL = """
            WITH RECURSIVE seq(n) AS (
                SELECT 1
                UNION ALL
                SELECT n + 1 FROM seq WHERE n < 20
            )
            SELECT n FROM seq
            """;

    /**
     * Phase 2 起分页取数默认不再同步跑 COUNT：装满的页拿不到免费的总数，
     * 就必须留 null + unknown，而不是填 0（0 表示确实是空表）。总数由前端另发
     * {@code POST /sql/count} 异步取，好处是第一页不再被大表 COUNT 拖住。
     */
    @Test
    void executeSelect_withPagination_fullPageLeavesTotalUnknown() {
        SqlExecuteDTO dto = new SqlExecuteDTO();
        dto.setDataSourceId(1L);
        dto.setSql(SEQ_20_SQL);
        dto.setOffset(5);
        dto.setLimit(5);

        SqlResultVO result = sqlExecutorService.executeSelect(dto);

        assertTrue(Boolean.TRUE.equals(result.getSuccess()));
        assertEquals("QUERY", result.getSqlType());
        assertEquals(5, result.getRowCount());
        assertEquals(5, result.getData().size());
        assertNull(result.getTotalRows(), "装满的页无法免费得知总数，不能用 0 顶替");
        assertEquals("unknown", result.getTotalState());
        assertEquals(5, result.getOffset());
        assertEquals(5, result.getLimit());
        assertFalse(Boolean.TRUE.equals(result.getTruncated()));
    }

    @Test
    void executeSelect_withPagination_includeTotalStillReturnsExactTotal() {
        SqlExecuteDTO dto = new SqlExecuteDTO();
        dto.setDataSourceId(1L);
        dto.setSql(SEQ_20_SQL);
        dto.setOffset(5);
        dto.setLimit(5);
        // MCP / 导出这类非交互调用仍需要一次请求拿到总数，用 includeTotal 显式要求。
        dto.setIncludeTotal(true);

        SqlResultVO result = sqlExecutorService.executeSelect(dto);

        assertEquals(5, result.getData().size());
        assertEquals(20L, result.getTotalRows());
        assertEquals("exact", result.getTotalState());
    }

    @Test
    void executeSelect_withPagination_partialPageDerivesExactTotalForFree() {
        SqlExecuteDTO dto = new SqlExecuteDTO();
        dto.setDataSourceId(1L);
        dto.setSql(SEQ_20_SQL);
        dto.setOffset(15);
        dto.setLimit(10);

        SqlResultVO result = sqlExecutorService.executeSelect(dto);

        assertEquals(5, result.getData().size());
        // 这一页没装满 → 后面没有更多行，总数 = offset + 本页行数，无需 COUNT。
        assertEquals(20L, result.getTotalRows());
        assertEquals("exact", result.getTotalState());
    }

    @Test
    void executeSelect_withScalarUnionPagination_returnsRequestedPage() {
        SqlExecuteDTO dto = new SqlExecuteDTO();
        dto.setDataSourceId(1L);
        dto.setSql("SELECT 1 AS n UNION ALL SELECT 2 UNION ALL SELECT 3");
        dto.setOffset(0);
        dto.setLimit(2);

        SqlResultVO result = sqlExecutorService.executeSelect(dto);

        assertTrue(Boolean.TRUE.equals(result.getSuccess()));
        assertEquals(2, result.getRowCount());
        assertEquals(2, result.getData().size());
        assertNull(result.getTotalRows(), "2 行装满了 limit=2 的页，总数仍未知");
        assertEquals("unknown", result.getTotalState());
        assertEquals(1, ((Number) result.getData().get(0).values().iterator().next()).intValue());
        assertEquals(2, ((Number) result.getData().get(1).values().iterator().next()).intValue());
    }

    @Test
    void getHistory_nullLimit_defaultsTo50() {
        List<SqlHistoryVO> history = sqlExecutorService.getHistory(1L, null);
        assertNotNull(history);
    }

    @Test
    void getHistory_largeLimit_clampedTo200() {
        List<SqlHistoryVO> history = sqlExecutorService.getHistory(1L, 9999);
        assertNotNull(history);
        assertTrue(history.size() <= 200);
    }

    @Test
    void getHistory_zeroLimit_defaultsTo50() {
        List<SqlHistoryVO> history = sqlExecutorService.getHistory(1L, 0);
        assertNotNull(history);
    }

    @Test
    void execute_showTables_isQuery() {
        SqlExecuteDTO dto = new SqlExecuteDTO();
        dto.setDataSourceId(1L);
        dto.setSql("SELECT name FROM sqlite_master WHERE type='table'");
        SqlResultVO result = sqlExecutorService.execute(dto);
        assertTrue(Boolean.TRUE.equals(result.getSuccess()));
        assertEquals("QUERY", result.getSqlType());
    }

    @Test
    @SuppressWarnings("unchecked")
    void splitStatements_preservesPostgresDollarQuotedBodies() {
        String sql = """
                CREATE OR REPLACE FUNCTION e2e_trigger_func()
                RETURNS TRIGGER AS $$
                BEGIN
                  PERFORM 1;
                  RETURN NEW;
                END;
                $$ LANGUAGE plpgsql;
                DROP TRIGGER IF EXISTS e2e_trigger ON e2e_table;
                CREATE TRIGGER e2e_trigger
                BEFORE INSERT ON e2e_table
                FOR EACH ROW
                EXECUTE FUNCTION e2e_trigger_func();
                """;

        List<String> statements = (List<String>) ReflectionTestUtils.invokeMethod(
                sqlExecutorService,
                "splitStatements",
                "PostgreSQL",
                sql
        );

        assertNotNull(statements);
        assertEquals(3, statements.size());
        assertTrue(statements.get(0).contains("PERFORM 1;"));
        assertTrue(statements.get(0).contains("RETURN NEW;"));
        assertTrue(statements.get(1).startsWith("DROP TRIGGER"));
        assertTrue(statements.get(2).startsWith("CREATE TRIGGER"));
    }
}
