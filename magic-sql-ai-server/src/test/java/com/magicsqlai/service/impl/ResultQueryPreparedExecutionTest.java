package com.magicsqlai.service.impl;

import com.magicsqlai.dto.ResultFilterRuleDTO;
import com.magicsqlai.dto.ResultQueryDTO;
import com.magicsqlai.service.ResultQueryCompiler;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.DriverManagerDataSource;

import java.lang.reflect.Field;
import java.lang.reflect.Method;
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
        jdbc.execute("CREATE TABLE people (id INT PRIMARY KEY, name VARCHAR(100), score INT)");
        jdbc.update("INSERT INTO people VALUES (?, ?, ?)", 1, "Alice", 90);
        jdbc.update("INSERT INTO people VALUES (?, ?, ?)", 2, "Bob", 70);
        jdbc.update("INSERT INTO people VALUES (?, ?, ?)", 3, "A%_\\' OR 1=1 --", 80);
    }

    @Test
    @SuppressWarnings("unchecked")
    void preparedPageBindsInjectionLikeValueAndPaginationParameters() throws Exception {
        ResultQueryDTO dto = query();
        ResultFilterRuleDTO filter = new ResultFilterRuleDTO();
        filter.setColumn("NAME");
        filter.setOperator("EQ");
        filter.setValue("A%_\\' OR 1=1 --");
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

    private ResultQueryDTO query() {
        ResultQueryDTO dto = new ResultQueryDTO();
        dto.setDataSourceId(1L);
        dto.setBaseSql("SELECT id, name, score FROM people");
        dto.setColumns(List.of("ID", "NAME", "SCORE"));
        return dto;
    }

    private Object invoke(String methodName, String sql, List<Object> parameters) throws Exception {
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
