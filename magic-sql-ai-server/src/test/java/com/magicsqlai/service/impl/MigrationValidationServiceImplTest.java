package com.magicsqlai.service.impl;

import com.magicsqlai.config.DynamicDataSource;
import com.magicsqlai.dto.MigrationValidationDTO;
import com.magicsqlai.entity.DataSource;
import com.magicsqlai.service.DataSourcePasswordCrypto;
import com.magicsqlai.service.DataSourceService;
import com.magicsqlai.vo.MigrationValidationResultVO;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;
import org.mockito.MockedStatic;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.SingleConnectionDataSource;

import java.lang.reflect.Method;
import java.sql.SQLException;
import java.util.ArrayList;
import java.util.List;

import static org.junit.jupiter.api.Assertions.assertAll;
import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertNotNull;
import static org.junit.jupiter.api.Assertions.assertNull;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.mockStatic;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

/**
 * MigrationValidationServiceImpl 的 P0 行级一致性约束。
 * 数据比对使用真实 H2，连接获取使用项目既有的 DynamicDataSource 静态 mock 模式。
 */
class MigrationValidationServiceImplTest {

    private DataSourceService dataSourceService;
    private DataSourcePasswordCrypto passwordCrypto;
    private MigrationValidationServiceImpl service;
    private final List<SingleConnectionDataSource> openDataSources = new ArrayList<>();

    @BeforeEach
    void setUp() {
        dataSourceService = mock(DataSourceService.class);
        passwordCrypto = mock(DataSourcePasswordCrypto.class);
        service = new MigrationValidationServiceImpl(dataSourceService, passwordCrypto);

        when(dataSourceService.getById(1L)).thenReturn(dataSource(1L));
        when(dataSourceService.getById(2L)).thenReturn(dataSource(2L));
        when(passwordCrypto.decryptIfPresent("enc:password")).thenReturn("plain-password");
    }

    @AfterEach
    void tearDown() {
        openDataSources.forEach(SingleConnectionDataSource::destroy);
        openDataSources.clear();
    }

    @Test
    void sameRowCountAndSameDataIsConsistent() {
        List<Row> rows = List.of(row(1, "Alice", "A"), row(2, "Bob", "B"));

        MigrationValidationResultVO result = validate(h2(rows), h2(rows), dto(1.0d, List.of("id"), "t"));
        MigrationValidationResultVO.TableValidationResult table = onlyTable(result);

        assertAll(
                () -> assertTrue(table.getConsistent()),
                () -> assertEquals(2L, table.getSourceRowCount()),
                () -> assertEquals(2L, table.getTargetRowCount()),
                () -> assertEquals(0L, table.getRowCountDiff()),
                () -> assertEquals(0L, table.getSampleInconsistentRows()),
                () -> assertNull(table.getDiffSummary()),
                () -> assertEquals(1, result.getConsistentTables()),
                () -> assertEquals(0, result.getInconsistentTables())
        );
    }

    @Test
    void sameRowCountButDifferentValuesIsInconsistent() {
        JdbcTemplate source = h2(List.of(row(1, "Alice", null), row(2, "Bob", "same")));
        JdbcTemplate target = h2(List.of(row(1, "Alice", null), row(2, "Changed", "same")));

        MigrationValidationResultVO.TableValidationResult table = onlyTable(
                validate(source, target, dto(1.0d, List.of("id"), "t")));

        assertAll(
                () -> assertFalse(table.getConsistent()),
                () -> assertEquals(0L, table.getRowCountDiff()),
                () -> assertEquals(1L, table.getSampleInconsistentRows()),
                () -> assertTrue(table.getDiffSummary().contains("数据内容不一致"))
        );
    }

    @Test
    void sourceHasMoreRowsIsInconsistentWithoutReadingContent() {
        JdbcTemplate source = h2(List.of(row(1, "A", null), row(2, "B", null)));
        JdbcTemplate target = h2(List.of(row(1, "A", null)));

        MigrationValidationResultVO.TableValidationResult table = onlyTable(
                validate(source, target, dto(null, List.of("id"), "t")));

        assertAll(
                () -> assertFalse(table.getConsistent()),
                () -> assertEquals(-1L, table.getRowCountDiff()),
                () -> assertTrue(table.getDiffSummary().contains("源 2 行, 目标 1 行")),
                () -> assertNull(table.getSampleInconsistentRows())
        );
    }

    @Test
    void targetHasMoreRowsIsInconsistent() {
        JdbcTemplate source = h2(List.of(row(1, "A", null)));
        JdbcTemplate target = h2(List.of(row(1, "A", null), row(2, "B", null)));

        MigrationValidationResultVO.TableValidationResult table = onlyTable(
                validate(source, target, dto(1.0d, List.of("id"), "t")));

        assertAll(
                () -> assertFalse(table.getConsistent()),
                () -> assertEquals(1L, table.getRowCountDiff()),
                () -> assertTrue(table.getDiffSummary().contains("差异 +1 行"))
        );
    }

    @Test
    void nullValuesCompareEqualAndDifferentFromNonNull() {
        JdbcTemplate source = h2(List.of(row(1, null, null), row(2, "", "x")));
        JdbcTemplate sameTarget = h2(List.of(row(2, "", "x"), row(1, null, null)));
        JdbcTemplate changedTarget = h2(List.of(row(1, "", null), row(2, "", "x")));

        assertTrue(onlyTable(validate(source, sameTarget, dto(1.0d, null, "t"))).getConsistent());
        assertFalse(onlyTable(validate(source, changedTarget, dto(1.0d, null, "t"))).getConsistent());
    }

    @Test
    void physicalRowOrderDoesNotAffectFullComparison() {
        JdbcTemplate source = h2(List.of(row(1, "A", null), row(2, "B", null), row(3, "C", null)));
        JdbcTemplate target = h2(List.of(row(3, "C", null), row(1, "A", null), row(2, "B", null)));

        assertTrue(onlyTable(validate(source, target, dto(1.0d, null, "t"))).getConsistent());
    }

    @Test
    void samplingWithPrimaryKeyUsesSameOrderedSlice() {
        JdbcTemplate source = h2(List.of(row(3, "source-only-outside-sample", null),
                row(1, "A", null), row(2, "B", null), row(4, "D", null)));
        JdbcTemplate target = h2(List.of(row(4, "D", null), row(2, "B", null),
                row(1, "A", null), row(3, "target-only-outside-sample", null)));

        MigrationValidationResultVO.TableValidationResult table = onlyTable(
                validate(source, target, dto(0.5d, List.of("id"), "t")));

        assertAll(
                () -> assertTrue(table.getConsistent()),
                () -> assertTrue(table.getDiffSummary().contains("比较 2/4 行")),
                () -> assertTrue(table.getDiffSummary().contains("按主键排序"))
        );
    }

    @Test
    void samplingWithoutPrimaryKeyIsDeterministicAcrossPhysicalOrder() {
        JdbcTemplate source = h2(List.of(row(4, "D", null), row(1, "A", null),
                row(3, "C", null), row(2, "B", null)));
        JdbcTemplate target = h2(List.of(row(2, "B", null), row(3, "C", null),
                row(1, "A", null), row(4, "D", null)));

        MigrationValidationResultVO.TableValidationResult table = onlyTable(
                validate(source, target, dto(0.5d, null, "t")));

        assertAll(
                () -> assertTrue(table.getConsistent()),
                () -> assertTrue(table.getDiffSummary().contains("无主键")),
                () -> assertTrue(table.getDiffSummary().contains("确定性选样"))
        );
    }

    @Test
    void samplingDetectsDifferenceInsidePrimaryKeySlice() {
        JdbcTemplate source = h2(List.of(row(1, "source", null), row(2, "same", null)));
        JdbcTemplate target = h2(List.of(row(1, "target", null), row(2, "same", null)));

        MigrationValidationResultVO.TableValidationResult table = onlyTable(
                validate(source, target, dto(0.5d, List.of("id"), "t")));

        assertAll(
                () -> assertFalse(table.getConsistent()),
                () -> assertEquals(1L, table.getSampleInconsistentRows()),
                () -> assertTrue(table.getDiffSummary().contains("抽样数据不一致"))
        );
    }

    @ParameterizedTest
    @ValueSource(doubles = {0.0d, -0.01d, 1.01d, 2.0d})
    void invalidSamplingRateIsRejected(double samplingRate) {
        IllegalArgumentException error = assertThrows(IllegalArgumentException.class,
                () -> service.validate(dto(samplingRate, List.of("id"), "t")));

        assertTrue(error.getMessage().contains("samplingRate"));
        verify(dataSourceService, never()).getById(any());
    }

    @Test
    void nonFiniteSamplingRateIsRejected() {
        assertThrows(IllegalArgumentException.class,
                () -> service.validate(dto(Double.NaN, List.of("id"), "t")));
        assertThrows(IllegalArgumentException.class,
                () -> service.validate(dto(Double.POSITIVE_INFINITY, List.of("id"), "t")));
    }

    @Test
    void nullAndOneSamplingRatesBothMeanFullComparison() {
        JdbcTemplate source = h2(List.of(row(1, "A", null)));
        JdbcTemplate target = h2(List.of(row(1, "B", null)));

        assertFalse(onlyTable(validate(source, target, dto(null, List.of("id"), "t"))).getConsistent());
        assertFalse(onlyTable(validate(source, target, dto(1.0d, List.of("id"), "t"))).getConsistent());
    }

    @Test
    void failedTableDoesNotBlockLaterTables() {
        JdbcTemplate source = h2(List.of(row(1, "A", null)));
        JdbcTemplate target = h2(List.of(row(1, "A", null)));

        MigrationValidationResultVO result = validate(
                source, target, dto(1.0d, List.of("id"), "missing_table", "t"));

        assertAll(
                () -> assertEquals(2, result.getTotalTables()),
                () -> assertEquals(1, result.getConsistentTables()),
                () -> assertEquals(1, result.getInconsistentTables()),
                () -> assertFalse(result.getTableResults().get(0).getConsistent()),
                () -> assertTrue(result.getTableResults().get(0).getDiffSummary().startsWith("校验失败:")),
                () -> assertTrue(result.getTableResults().get(1).getConsistent())
        );
    }

    @Test
    void injectionStyleTableNameIsRejectedAndCannotAffectFollowingTable() {
        JdbcTemplate source = h2(List.of(row(1, "A", null)));
        JdbcTemplate target = h2(List.of(row(1, "A", null)));

        MigrationValidationResultVO result = validate(
                source, target, dto(1.0d, List.of("id"), "t; DROP TABLE t", "t"));

        assertAll(
                () -> assertFalse(result.getTableResults().get(0).getConsistent()),
                () -> assertTrue(result.getTableResults().get(0).getDiffSummary().contains("非法标识符")),
                () -> assertTrue(result.getTableResults().get(1).getConsistent())
        );
    }

    @Test
    void missingDataSourceReturnsClearFailure() {
        when(dataSourceService.getById(1L)).thenReturn(null);

        IllegalArgumentException error = assertThrows(IllegalArgumentException.class,
                () -> service.validate(dto(1.0d, List.of("id"), "t")));

        assertTrue(error.getMessage().contains("源数据源不存在: 1"));
        verify(passwordCrypto, never()).decryptIfPresent(any());
    }

    @Test
    void missingTargetDataSourceReturnsClearBadRequestFailure() {
        when(dataSourceService.getById(2L)).thenReturn(null);

        IllegalArgumentException error = assertThrows(IllegalArgumentException.class,
                () -> service.validate(dto(1.0d, List.of("id"), "t")));

        assertTrue(error.getMessage().contains("目标数据源不存在: 2"));
        verify(passwordCrypto, never()).decryptIfPresent(any());
    }

    @Test
    void passwordDecryptionFailureIsWrapped() {
        when(passwordCrypto.decryptIfPresent("enc:password"))
                .thenThrow(new IllegalStateException("数据源口令解密失败"));

        RuntimeException error = assertThrows(RuntimeException.class,
                () -> service.validate(dto(1.0d, List.of("id"), "t")));

        assertAll(
                () -> assertTrue(error.getMessage().contains("数据源口令解密失败")),
                () -> assertNotNull(error.getCause())
        );
    }

    @Test
    void connectionCreationFailureIsWrapped() throws SQLException {
        try (MockedStatic<DynamicDataSource> dynamicDataSource = mockStatic(DynamicDataSource.class)) {
            dynamicDataSource.when(() -> DynamicDataSource.getJdbcTemplate(any(DataSource.class), eq("srcdb")))
                    .thenThrow(new SQLException("connection refused"));

            RuntimeException error = assertThrows(RuntimeException.class,
                    () -> service.validate(dto(1.0d, List.of("id"), "t")));

            assertTrue(error.getMessage().contains("connection refused"));
        }
    }

    @Test
    void samplingSqlUsesDialectSpecificSafeQuotingAndLimits() throws Exception {
        assertAll(
                () -> assertEquals("SELECT * FROM `sales`.`orders` ORDER BY `id` LIMIT 5",
                        buildDataSql("MYSQL", "sales.orders", 5)),
                () -> assertEquals("SELECT TOP (5) * FROM [sales].[orders] ORDER BY [id]",
                        buildDataSql("SQLSERVER", "sales.orders", 5)),
                () -> assertEquals("SELECT * FROM (SELECT * FROM \"sales\".\"orders\" ORDER BY \"id\") WHERE ROWNUM <= 5",
                        buildDataSql("ORACLE", "sales.orders", 5)),
                () -> assertEquals("SELECT * FROM \"sales\".\"orders\" ORDER BY \"id\" FETCH FIRST 5 ROWS ONLY",
                        buildDataSql("DB2", "sales.orders", 5)),
                () -> assertEquals("SELECT FIRST 5 * FROM \"sales\".\"orders\" ORDER BY \"id\"",
                        buildDataSql("INFORMIX", "sales.orders", 5))
        );
    }

    private String buildDataSql(String dbType, String tableName, int limit) throws Exception {
        Method method = MigrationValidationServiceImpl.class.getDeclaredMethod(
                "buildDataSql", String.class, String.class, List.class, boolean.class, int.class);
        method.setAccessible(true);
        return (String) method.invoke(service, dbType, tableName, List.of("id"), true, limit);
    }

    private MigrationValidationResultVO validate(JdbcTemplate source, JdbcTemplate target,
                                                  MigrationValidationDTO dto) {
        try (MockedStatic<DynamicDataSource> dynamicDataSource = mockStatic(DynamicDataSource.class)) {
            dynamicDataSource.when(() -> DynamicDataSource.getJdbcTemplate(any(DataSource.class), eq("srcdb")))
                    .thenReturn(source);
            dynamicDataSource.when(() -> DynamicDataSource.getJdbcTemplate(any(DataSource.class), eq("tgtdb")))
                    .thenReturn(target);
            return service.validate(dto);
        }
    }

    private JdbcTemplate h2(List<Row> rows) {
        SingleConnectionDataSource dataSource = new SingleConnectionDataSource(
                "jdbc:h2:mem:migration_validation_" + System.nanoTime()
                        + ";DB_CLOSE_DELAY=-1;MODE=MYSQL", "sa", "", true);
        openDataSources.add(dataSource);
        JdbcTemplate jdbc = new JdbcTemplate(dataSource);
        jdbc.execute("CREATE TABLE \"t\" (\"id\" INT PRIMARY KEY, \"value\" VARCHAR(100), \"note\" VARCHAR(100))");
        for (Row row : rows) {
            jdbc.update("INSERT INTO \"t\" (\"id\", \"value\", \"note\") VALUES (?, ?, ?)",
                    row.id(), row.value(), row.note());
        }
        return jdbc;
    }

    private MigrationValidationDTO dto(Double samplingRate, List<String> primaryKeys, String... tables) {
        MigrationValidationDTO dto = new MigrationValidationDTO();
        dto.setSourceConnectionId(1L);
        dto.setSourceDatabase("srcdb");
        dto.setTargetConnectionId(2L);
        dto.setTargetDatabase("tgtdb");
        dto.setTables(List.of(tables));
        dto.setPrimaryKeyColumns(primaryKeys);
        dto.setSamplingRate(samplingRate);
        return dto;
    }

    private DataSource dataSource(long id) {
        DataSource dataSource = new DataSource();
        dataSource.setId(id);
        dataSource.setDbType("H2");
        dataSource.setPassword("enc:password");
        return dataSource;
    }

    private MigrationValidationResultVO.TableValidationResult onlyTable(MigrationValidationResultVO result) {
        assertEquals(1, result.getTableResults().size());
        return result.getTableResults().get(0);
    }

    private Row row(int id, String value, String note) {
        return new Row(id, value, note);
    }

    private record Row(int id, String value, String note) {
    }
}
