package com.magicsqlai.service.impl;

import com.magicsqlai.common.BusinessException;
import com.magicsqlai.dto.SqlExecuteDTO;
import com.magicsqlai.enums.DbTypeEnum;
import com.magicsqlai.vo.SqlBatchItemVO;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.SingleConnectionDataSource;
import org.springframework.test.util.ReflectionTestUtils;

import java.lang.reflect.InvocationTargetException;
import java.lang.reflect.Method;
import java.sql.Connection;
import java.sql.ResultSet;
import java.sql.ResultSetMetaData;
import java.sql.Statement;
import java.util.List;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;

class P1SqlExecutorDialectTest {

    private SqlExecutorServiceImpl service;
    private Method buildPaginatedSql;

    @BeforeEach
    void setUp() throws Exception {
        service = new SqlExecutorServiceImpl(null, null, null, null, null);
        ReflectionTestUtils.setField(service, "hardMaxRows", 10_000);
        buildPaginatedSql = SqlExecutorServiceImpl.class.getDeclaredMethod(
                "buildPaginatedSql", String.class, String.class, int.class, int.class);
        buildPaginatedSql.setAccessible(true);
    }

    @Test
    void emitsVendorCorrectP1Pagination() throws Exception {
        assertEquals("SELECT * FROM t LIMIT 10 OFFSET 20", page("IOTDB", 20, 10));
        assertEquals("SELECT * FROM t LIMIT 10 OFFSET 20", page("CLOUDBERRY", 20, 10));
        assertEquals("SELECT * FROM t LIMIT 10 OFFSET 20", page("SELECTDB", 20, 10));
        assertEquals("SELECT * FROM t LIMIT 10 OFFSET 20", page("KWDB", 20, 10));
        assertEquals("SELECT * FROM t LIMIT 10 OFFSET 20", page("GOLDENDB", 20, 10));
        assertEquals("SELECT * FROM t LIMIT 10 OFFSET 20", page("TDSQL", 20, 10));
        assertEquals("SELECT * FROM t LIMIT 10 OFFSET 20", page("POLARDB", 20, 10));
        assertEquals("SELECT * FROM t LIMIT 10 OFFSET 20", page("GREATSQL", 20, 10));
        assertEquals("SELECT * FROM t LIMIT 20, 30", page("QUESTDB", 20, 10));
        assertEquals("SELECT * FROM t LIMIT 20, 10", page("MANTICORE", 20, 10));
        assertEquals("SELECT * FROM t OFFSET 20 ROWS LIMIT 10", page("TRINO", 20, 10));
        assertEquals("SELECT * FROM t LIMIT 10 OFFSET 20", page("SPARK", 20, 10));
    }

    @Test
    void trinoKeepsCatalogWhenCatalogAndSchemaNamesCoincide() {
        SqlExecutorServiceImpl.ExecutionContext context = SqlExecutorServiceImpl.resolveExecutionContext(
                DbTypeEnum.TRINO, "hive", "hive");

        assertEquals("hive", context.databaseName());
        assertEquals("hive", context.schemaName());
    }

    @Test
    @SuppressWarnings("unchecked")
    void unknownLeadingKeywordsUseStatementExecuteResultSetContract() throws Exception {
        Connection connection = mock(Connection.class);
        String iotdbSql = "COUNT TIMESERIES root.**";
        String sparkSql = "SET spark.sql.shuffle.partitions=8";
        String manticoreSql = "CALL PQ('products', 'laptop')";
        Statement iotdbStatement = resultStatement(iotdbSql, "iotdb");
        Statement sparkStatement = resultStatement(sparkSql, "spark");
        Statement manticoreStatement = resultStatement(manticoreSql, "manticore");
        when(connection.createStatement()).thenReturn(iotdbStatement, sparkStatement, manticoreStatement);

        JdbcTemplate jdbc = new JdbcTemplate(new SingleConnectionDataSource(connection, true));
        SqlExecuteDTO dto = new SqlExecuteDTO();
        dto.setLimit(10);
        List<String> sql = List.of(iotdbSql, sparkSql, manticoreSql);

        Object stats = invokeExecuteBatch(jdbc, dto, sql);
        Method itemsAccessor = stats.getClass().getDeclaredMethod("items");
        itemsAccessor.setAccessible(true);
        List<SqlBatchItemVO> items = (List<SqlBatchItemVO>) itemsAccessor.invoke(stats);

        assertEquals(3, items.size());
        for (SqlBatchItemVO item : items) {
            assertTrue(Boolean.TRUE.equals(item.getSuccess()), item.getMessage());
            assertEquals("QUERY", item.getSqlType());
            assertEquals(1, item.getData().size());
        }
        assertEquals("iotdb", items.get(0).getData().get(0).get("value"));
        assertEquals("spark", items.get(1).getData().get(0).get("value"));
        assertEquals("manticore", items.get(2).getData().get(0).get("value"));
    }

    private Statement resultStatement(String sql, String value) throws Exception {
        Statement statement = mock(Statement.class);
        ResultSet resultSet = mock(ResultSet.class);
        ResultSetMetaData metaData = mock(ResultSetMetaData.class);
        when(statement.execute(sql)).thenReturn(true);
        when(statement.getResultSet()).thenReturn(resultSet);
        when(resultSet.getMetaData()).thenReturn(metaData);
        when(metaData.getColumnCount()).thenReturn(1);
        when(metaData.getColumnLabel(1)).thenReturn("value");
        when(resultSet.next()).thenReturn(true, false);
        when(resultSet.getObject(1)).thenReturn(value);
        return statement;
    }

    private Object invokeExecuteBatch(JdbcTemplate jdbc, SqlExecuteDTO dto, List<String> statements) throws Exception {
        Method method = SqlExecutorServiceImpl.class.getDeclaredMethod(
                "executeBatch", JdbcTemplate.class, SqlExecuteDTO.class, List.class, boolean.class, boolean.class);
        method.setAccessible(true);
        return method.invoke(service, jdbc, dto, statements, true, false);
    }

    private String page(String dbType, int offset, int limit) throws Exception {
        try {
            return (String) buildPaginatedSql.invoke(service, "SELECT * FROM t", dbType, offset, limit);
        } catch (InvocationTargetException e) {
            if (e.getCause() instanceof RuntimeException runtime) throw runtime;
            throw e;
        }
    }
}
