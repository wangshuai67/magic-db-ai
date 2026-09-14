package com.magicsqlai.service;

import com.magicsqlai.common.BusinessException;
import com.magicsqlai.dto.ColumnTypeDTO;
import com.magicsqlai.dto.ResultFilterRuleDTO;
import com.magicsqlai.dto.ResultQueryDTO;
import com.magicsqlai.dto.ResultSortRuleDTO;
import org.junit.jupiter.api.Test;

import java.math.BigDecimal;
import java.sql.Types;
import java.time.LocalDate;
import java.time.OffsetDateTime;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;

import static org.junit.jupiter.api.Assertions.*;

class ResultQueryCompilerTest {

    private final ResultQueryCompiler compiler = new ResultQueryCompiler();

    @Test
    void compilesFiltersAndSortsWithQuotedAllowlistedColumnsAndBoundValues() {
        ResultQueryDTO dto = query("SELECT id, user_name, amount FROM orders", "id", "user_name", "amount");
        dto.setFilters(List.of(
                filter("user_name", "CONTAINS", "A%_\\' OR 1=1 --", null, null, "AND"),
                filter("amount", "BETWEEN", 10, 99, null, "OR"),
                filter("id", "IN", null, null, List.of(1, 2, 3), "AND")
        ));
        dto.setSorts(List.of(sort("amount", "DESC")));
        dto.setLimit(25);
        dto.setOffset(50);

        ResultQueryCompiler.CompileResult result = compiler.compile(dto, "MySQL", false);

        assertTrue(result.supported());
        assertTrue(result.filteredSql().contains("`magic_result`.`user_name` LIKE ?"));
        assertTrue(result.filteredSql().contains("OR (`magic_result`.`amount` BETWEEN ? AND ?)"));
        assertTrue(result.filteredSql().contains("AND (`magic_result`.`id` IN (?, ?, ?))"));
        assertTrue(result.sortedSql().endsWith("ORDER BY `magic_result`.`amount` DESC"));
        assertTrue(result.pageSql().endsWith("LIMIT ? OFFSET ?"));
        assertTrue(result.filteredSql().contains("LIKE ? ESCAPE '!'"));
        assertEquals(List.of("%A!%!_\\' OR 1=1 --%", 10, 99, 1, 2, 3, 25, 50), result.parameters().stream().map(ResultQueryCompiler.BoundParameter::value).toList());
        assertFalse(result.previewSql().contains("OR 1=1"), "预览 SQL 不能回显筛选值");
        assertEquals(result.pageSql(), result.previewSql());
    }

    @Test
    void rejectsColumnsOutsideOriginalResultAllowlist() {
        ResultQueryDTO dto = query("SELECT id FROM users", "id");
        dto.setFilters(List.of(filter("password", "EQ", "secret", null, null, "AND")));

        BusinessException error = assertThrows(BusinessException.class,
                () -> compiler.compile(dto, "PostgreSQL", false));

        assertTrue(error.getMessage().contains("不在结果集中"));
    }

    @Test
    void quotesEmbeddedIdentifierDelimitersWithoutTreatingThemAsValues() {
        ResultQueryDTO dto = query("SELECT 1 AS \"odd\"\"name\"", "odd\"name");
        dto.setFilters(List.of(filter("odd\"name", "EQ", "value", null, null, "AND")));

        ResultQueryCompiler.CompileResult result = compiler.compile(dto, "PostgreSQL", false);

        assertTrue(result.filteredSql().contains("\"magic_result\".\"odd\"\"name\" = ?"));
        assertEquals(List.of("value", 100, 0), result.parameters().stream().map(ResultQueryCompiler.BoundParameter::value).toList());
    }

    @Test
    void countUsesFilteredSqlOnlyAndKeepsSortOutOfCount() {
        ResultQueryDTO dto = query("SELECT id, status FROM jobs", "id", "status");
        dto.setFilters(List.of(filter("status", "IS_NOT_NULL", null, null, null, "AND")));
        dto.setSorts(List.of(sort("id", "DESC")));

        ResultQueryCompiler.CompileResult result = compiler.compile(dto, "H2", true);

        assertTrue(result.supported());
        assertTrue(result.pageSql().startsWith("SELECT COUNT(*) FROM"));
        assertTrue(result.pageSql().contains("IS NOT NULL"));
        assertFalse(result.pageSql().contains("ORDER BY"));
        assertTrue(result.parameters().stream().map(ResultQueryCompiler.BoundParameter::value).toList().isEmpty());
    }

    @Test
    void usesOracle11gRownumAndSqlServerOffsetFetchPagination() {
        ResultQueryDTO oracle = query("SELECT id FROM t", "id");
        oracle.setOffset(20);
        oracle.setLimit(10);
        ResultQueryCompiler.CompileResult oracleResult = compiler.compile(oracle, "Oracle", false);
        assertTrue(oracleResult.pageSql().contains("ROWNUM <= ?"), oracleResult.pageSql());
        assertTrue(oracleResult.pageSql().contains("\"magic_page\".\"id\""), oracleResult.pageSql());
        assertFalse(oracleResult.pageSql().contains("OFFSET"), oracleResult.pageSql());
        assertEquals(List.of(30L, 20), oracleResult.parameters().stream().map(ResultQueryCompiler.BoundParameter::value).toList());

        ResultQueryDTO oracleFirstPage = query("SELECT id FROM t", "id");
        oracleFirstPage.setOffset(0);
        oracleFirstPage.setLimit(10);
        ResultQueryCompiler.CompileResult firstPage = compiler.compile(oracleFirstPage, "Oracle", false);
        assertTrue(firstPage.pageSql().endsWith("WHERE ROWNUM <= ?"), firstPage.pageSql());
        assertEquals(List.of(10), firstPage.parameters().stream().map(ResultQueryCompiler.BoundParameter::value).toList());

        for (String oracleFamily : List.of("DM", "OceanBase Oracle")) {
            ResultQueryCompiler.CompileResult result = compiler.compile(oracle, oracleFamily, false);
            assertTrue(result.pageSql().contains("ROWNUM"), oracleFamily + ": " + result.pageSql());
            assertFalse(result.pageSql().contains("OFFSET"), oracleFamily + ": " + result.pageSql());
        }

        ResultQueryDTO sqlServer = query("SELECT id FROM t", "id");
        ResultQueryCompiler.CompileResult sqlServerResult = compiler.compile(sqlServer, "SQL Server", false);
        assertTrue(sqlServerResult.pageSql().contains("ORDER BY (SELECT 0)"));
        assertTrue(sqlServerResult.pageSql().endsWith("OFFSET ? ROWS FETCH NEXT ? ROWS ONLY"));
        assertEquals(List.of(0, 100), sqlServerResult.parameters().stream().map(ResultQueryCompiler.BoundParameter::value).toList());
    }

    @Test
    void compilesSingleCharacterLikeEscapeForAllReleaseGateDatabases() {
        Map<String, String> quotedColumns = Map.of(
                "MySQL", "`magic_result`.`name`",
                "PostgreSQL", "\"magic_result\".\"name\"",
                "SQL Server", "[magic_result].[name]",
                "Oracle", "\"magic_result\".\"name\"");
        Map<String, String> expectedPatterns = Map.of(
                "CONTAINS", "%50!%!_!!\\path'%",
                "STARTS_WITH", "50!%!_!!\\path'%",
                "ENDS_WITH", "%50!%!_!!\\path'");

        for (String dbType : quotedColumns.keySet()) {
            for (Map.Entry<String, String> operator : expectedPatterns.entrySet()) {
                ResultQueryDTO dto = query("SELECT name FROM people", "name");
                dto.setFilters(List.of(filter("name", operator.getKey(), "50%_!\\path'", null, null, "AND")));

                ResultQueryCompiler.CompileResult result = compiler.compile(dto, dbType, false);

                assertTrue(result.filteredSql().contains(
                        quotedColumns.get(dbType) + " LIKE ? ESCAPE '!'"), dbType + " " + operator.getKey());
                assertFalse(result.filteredSql().contains("ESCAPE '\\\\'"),
                        dbType + " must not emit a two-character escape");
                assertEquals(operator.getValue(), result.parameters().get(0).value(),
                        dbType + " " + operator.getKey());
            }
        }
    }

    @Test
    void supportsUnionAndCteWhereSafe() {
        ResultQueryDTO union = query("SELECT id FROM a UNION ALL SELECT id FROM b", "id");
        assertTrue(compiler.compile(union, "MySQL", false).supported());

        ResultQueryDTO cte = query("WITH x AS (SELECT id FROM t) SELECT id FROM x", "id");
        assertTrue(compiler.compile(cte, "PostgreSQL", false).supported());
    }

    @Test
    void explicitlyDegradesUnsafeTopLevelShapes() {
        assertUnsupported("UPDATE t SET name = 'x'", "MySQL", "仅支持 SELECT/CTE");
        assertUnsupported("SELECT * FROM t ORDER BY id", "MySQL", "顶层 ORDER BY");
        assertUnsupported("SELECT * FROM t LIMIT 10", "MySQL", "LIMIT");
        assertUnsupported("SELECT TOP 10 * FROM t", "SQL Server", "TOP");
        assertUnsupported("SELECT * FROM t FOR UPDATE", "MySQL", "锁定查询");
        assertUnsupported("WITH x AS (SELECT id FROM t) SELECT id FROM x", "SQL Server", "SQL Server CTE");
    }

    @Test
    void topLevelScannerIgnoresNestedOrderingStringsAndComments() {
        String sql = "SELECT '-- ORDER BY LIMIT' AS note, id FROM (SELECT id FROM t ORDER BY id LIMIT 2) x /* TOP */";
        ResultQueryDTO dto = query(sql, "note", "id");

        ResultQueryCompiler.CompileResult result = compiler.compile(dto, "MySQL", false);

        assertTrue(result.supported());
    }

    @Test
    void convertsFilterValuesFromJdbcMetadataAndLeavesPaginationUntyped() {
        ResultQueryDTO dto = query(
                "SELECT id, amount, created_on, happened_at FROM events",
                "id", "amount", "created_on", "happened_at");
        dto.setColumnTypes(Map.of(
                "id", columnType(Types.BIGINT, "int8"),
                "amount", columnType(Types.NUMERIC, "numeric"),
                "created_on", columnType(Types.DATE, "date"),
                "happened_at", columnType(Types.TIMESTAMP_WITH_TIMEZONE, "timestamptz")
        ));
        dto.setFilters(List.of(
                filter("id", "BETWEEN", "-2", "9223372036854775807", null, "AND"),
                filter("amount", "EQ", "1234567890.00100", null, null, "AND"),
                filter("created_on", "EQ", "2026-09-04", null, null, "AND"),
                filter("happened_at", "EQ", "2026-09-04 12:30:45.123456+08:00", null, null, "AND")
        ));
        dto.setLimit(20);
        dto.setOffset(5);

        List<ResultQueryCompiler.BoundParameter> parameters = compiler.compile(dto, "PostgreSQL", false).parameters();

        assertEquals(-2L, parameters.get(0).value());
        assertEquals(Types.BIGINT, parameters.get(0).jdbcType());
        assertEquals(Long.MAX_VALUE, parameters.get(1).value());
        assertEquals(new BigDecimal("1234567890.00100"), parameters.get(2).value());
        assertEquals(Types.NUMERIC, parameters.get(2).jdbcType());
        assertEquals(LocalDate.of(2026, 9, 4), parameters.get(3).value());
        assertEquals(OffsetDateTime.parse("2026-09-04T12:30:45.123456+08:00"), parameters.get(4).value());
        assertEquals(List.of(20, 5), parameters.subList(5, 7).stream().map(ResultQueryCompiler.BoundParameter::value).toList());
        assertTrue(parameters.subList(5, 7).stream().allMatch(parameter -> parameter.jdbcType() == null));
    }

    @Test
    void rejectsInvalidTypedFilterValueWithColumnAndTypeContext() {
        ResultQueryDTO dto = query("SELECT id FROM events", "id");
        dto.setColumnTypes(Map.of("id", columnType(Types.BIGINT, "BIGINT")));
        dto.setFilters(List.of(filter("id", "EQ", "not-a-long", null, null, "AND")));

        BusinessException error = assertThrows(BusinessException.class,
                () -> compiler.compile(dto, "PostgreSQL", false));

        assertTrue(error.getMessage().contains("id"));
        assertTrue(error.getMessage().contains("BIGINT"));
    }

    @Test
    void validatesOperatorsAndRequiredValues() {
        ResultQueryDTO emptyIn = query("SELECT id FROM t", "id");
        emptyIn.setFilters(List.of(filter("id", "IN", null, null, List.of(), "AND")));
        assertThrows(BusinessException.class, () -> compiler.compile(emptyIn, "H2", false));

        ResultQueryDTO missingBetween = query("SELECT id FROM t", "id");
        missingBetween.setFilters(List.of(filter("id", "BETWEEN", 1, null, null, "AND")));
        assertThrows(BusinessException.class, () -> compiler.compile(missingBetween, "H2", false));
    }

    private void assertUnsupported(String sql, String dbType, String reasonFragment) {
        ResultQueryCompiler.CompileResult result = compiler.compile(query(sql, "id"), dbType, false);
        assertFalse(result.supported());
        assertTrue(result.reason().contains(reasonFragment), result.reason());
        assertNull(result.previewSql());
        assertTrue(result.parameters().stream().map(ResultQueryCompiler.BoundParameter::value).toList().isEmpty());
    }

    private static ResultQueryDTO query(String sql, String... columns) {
        ResultQueryDTO dto = new ResultQueryDTO();
        dto.setDataSourceId(1L);
        dto.setBaseSql(sql);
        dto.setColumns(List.of(columns));
        dto.setFilters(new ArrayList<>());
        dto.setSorts(new ArrayList<>());
        return dto;
    }

    private static ColumnTypeDTO columnType(int jdbcType, String typeName) {
        ColumnTypeDTO type = new ColumnTypeDTO();
        type.setJdbcType(jdbcType);
        type.setTypeName(typeName);
        return type;
    }

    private static ResultFilterRuleDTO filter(
            String column,
            String operator,
            Object value,
            Object endValue,
            List<Object> values,
            String conjunction) {
        ResultFilterRuleDTO rule = new ResultFilterRuleDTO();
        rule.setColumn(column);
        rule.setOperator(operator);
        rule.setValue(value);
        rule.setEndValue(endValue);
        rule.setValues(values);
        rule.setConjunction(conjunction);
        return rule;
    }

    private static ResultSortRuleDTO sort(String column, String direction) {
        ResultSortRuleDTO rule = new ResultSortRuleDTO();
        rule.setColumn(column);
        rule.setDirection(direction);
        return rule;
    }
}
