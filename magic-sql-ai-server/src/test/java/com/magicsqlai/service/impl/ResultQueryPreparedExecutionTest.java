package com.magicsqlai.service.impl;

import com.magicsqlai.dto.ColumnTypeDTO;
import com.magicsqlai.dto.ResultFilterRuleDTO;
import com.magicsqlai.dto.ResultQueryDTO;
import com.magicsqlai.service.ResultQueryCompiler;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.DriverManagerDataSource;

import java.lang.reflect.Field;
import java.lang.reflect.Method;
import java.lang.reflect.Proxy;
import java.math.BigDecimal;
import java.sql.PreparedStatement;
import java.sql.Types;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;

import static org.junit.jupiter.api.Assertions.*;

class ResultQueryPreparedExecutionTest {

    private final ResultQueryCompiler compiler = new ResultQueryCompiler();
    private JdbcTemplate jdbc;

    @BeforeEach
    void setUp() {
        DriverManagerDataSource dataSource = new DriverManagerDataSource(
                "jdbc:h2:mem:result_query_" + System.nanoTime() + ";MODE=MYSQL;DB_CLOSE_DELAY=-1", "sa", "");
        jdbc = new JdbcTemplate(dataSource);
        jdbc.execute("CREATE TABLE people (id BIGINT PRIMARY KEY, name VARCHAR(100), score INT)");
        jdbc.update("INSERT INTO people VALUES (?, ?, ?)", 1, "Alice", 90);
        jdbc.update("INSERT INTO people VALUES (?, ?, ?)", 2, "Bob", 70);
        jdbc.update("INSERT INTO people VALUES (?, ?, ?)", 3, "A%_!\\' OR 1=1 --", 80);
    }

    @Test
    @SuppressWarnings("unchecked")
    void preparedPageAndCountExecuteEscapedLikeWithSpecialCharacters() throws Exception {
        ResultQueryDTO dto = query();
        ResultFilterRuleDTO filter = new ResultFilterRuleDTO();
        filter.setColumn("NAME");
        filter.setOperator("CONTAINS");
        filter.setValue("A%_!\\' OR 1=1 --");
        dto.setFilters(List.of(filter));
        dto.setSorts(new ArrayList<>());
        dto.setLimit(10);
        dto.setOffset(0);
        ResultQueryCompiler.CompileResult compiled = compiler.compile(dto, "H2", false);

        Object queryResult = invoke("executePreparedQuery", compiled.pageSql(), compiled.parameters());
        Method dataAccessor = queryResult.getClass().getDeclaredMethod("data");
        dataAccessor.setAccessible(true);
        List<Map<String, Object>> rows = (List<Map<String, Object>>) dataAccessor.invoke(queryResult);

        assertEquals(1, rows.size());
        assertEquals(3, ((Number) rows.get(0).get("ID")).intValue());
        assertFalse(compiled.previewSql().contains("OR 1=1"));
        assertTrue(compiled.filteredSql().contains("LIKE ? ESCAPE '!'"));

        ResultQueryCompiler.CompileResult countCompiled = compiler.compile(dto, "H2", true);
        long total = (long) invoke("executePreparedCount", countCompiled.pageSql(), countCompiled.parameters());
        assertEquals(1L, total);
    }

    @Test
    void preparedCountIsIndependentOfPageLimitAndSort() throws Exception {
        ResultQueryDTO dto = query();
        ResultFilterRuleDTO filter = new ResultFilterRuleDTO();
        filter.setColumn("SCORE");
        filter.setOperator("GTE");
        filter.setValue(80);
        dto.setFilters(List.of(filter));
        dto.setLimit(1);
        ResultQueryCompiler.CompileResult compiled = compiler.compile(dto, "H2", true);

        long total = (long) invoke("executePreparedCount", compiled.pageSql(), compiled.parameters());

        assertEquals(2L, total);
        assertFalse(compiled.pageSql().contains("LIMIT"));
    }

    @Test
    @SuppressWarnings("unchecked")
    void preparedQueryReturnsJdbcColumnMetadataAndExecutesMaxBigintFilter() throws Exception {
        ResultQueryDTO dto = query();
        dto.setColumnTypes(Map.of("ID", columnType(Types.BIGINT, "BIGINT")));
        ResultFilterRuleDTO filter = new ResultFilterRuleDTO();
        filter.setColumn("ID");
        filter.setOperator("LTE");
        filter.setValue("9223372036854775807");
        dto.setFilters(List.of(filter));
        ResultQueryCompiler.CompileResult compiled = compiler.compile(dto, "H2", false);

        Object queryResult = invoke("executePreparedQuery", compiled.pageSql(), compiled.parameters());
        Method dataAccessor = queryResult.getClass().getDeclaredMethod("data");
        Method typesAccessor = queryResult.getClass().getDeclaredMethod("columnTypes");
        dataAccessor.setAccessible(true);
        typesAccessor.setAccessible(true);
        List<Map<String, Object>> rows = (List<Map<String, Object>>) dataAccessor.invoke(queryResult);
        Map<String, ColumnTypeDTO> columnTypes = (Map<String, ColumnTypeDTO>) typesAccessor.invoke(queryResult);

        assertEquals(3, rows.size());
        assertEquals(Types.BIGINT, columnTypes.get("ID").getJdbcType());
        assertEquals(Types.VARCHAR, columnTypes.get("NAME").getJdbcType());
        assertFalse(columnTypes.get("ID").getTypeName().isBlank());
    }

    @Test
    void bindParametersUsesTypedAndLegacySetObjectOverloads() throws Exception {
        List<Object[]> calls = new ArrayList<>();
        PreparedStatement statement = (PreparedStatement) Proxy.newProxyInstance(
                getClass().getClassLoader(),
                new Class<?>[]{PreparedStatement.class},
                (proxy, method, args) -> {
                    if ("setObject".equals(method.getName())) calls.add(args);
                    return null;
                });
        Method bind = SqlExecutorServiceImpl.class.getDeclaredMethod("bindParameters", PreparedStatement.class, List.class);
        bind.setAccessible(true);

        bind.invoke(null, statement, List.of(
                new ResultQueryCompiler.BoundParameter(Long.MAX_VALUE, Types.BIGINT),
                new ResultQueryCompiler.BoundParameter(new BigDecimal("1.2300"), Types.NUMERIC),
                new ResultQueryCompiler.BoundParameter(10, null)
        ));

        assertArrayEquals(new Object[]{1, Long.MAX_VALUE, Types.BIGINT}, calls.get(0));
        assertArrayEquals(new Object[]{2, new BigDecimal("1.2300"), Types.NUMERIC}, calls.get(1));
        assertArrayEquals(new Object[]{3, 10}, calls.get(2));
    }

    private ResultQueryDTO query() {
        ResultQueryDTO dto = new ResultQueryDTO();
        dto.setDataSourceId(1L);
        dto.setBaseSql("SELECT id, name, score FROM people");
        dto.setColumns(List.of("ID", "NAME", "SCORE"));
        return dto;
    }

    private static ColumnTypeDTO columnType(int jdbcType, String typeName) {
        ColumnTypeDTO type = new ColumnTypeDTO();
        type.setJdbcType(jdbcType);
        type.setTypeName(typeName);
        return type;
    }

    private Object invoke(String methodName, String sql, List<?> parameters) throws Exception {
        Class<?> optionsType = Class.forName(SqlExecutorServiceImpl.class.getName() + "$ExecutionOptions");
        Field none = optionsType.getDeclaredField("NONE");
        none.setAccessible(true);
        Object options = none.get(null);
        Method method = SqlExecutorServiceImpl.class.getDeclaredMethod(
                methodName, JdbcTemplate.class, String.class, List.class, optionsType);
        method.setAccessible(true);
        return method.invoke(null, jdbc, sql, parameters, options);
    }
}
