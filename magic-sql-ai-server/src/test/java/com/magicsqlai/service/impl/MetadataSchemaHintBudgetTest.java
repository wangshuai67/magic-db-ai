package com.magicsqlai.service.impl;

import com.magicsqlai.config.DynamicDataSource;
import com.magicsqlai.entity.DataSource;
import com.magicsqlai.mapper.DataSourceMapper;
import com.magicsqlai.service.DataSourcePasswordCrypto;
import com.magicsqlai.vo.SchemaHintVO;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.mockito.MockedStatic;

import java.sql.Connection;
import java.sql.DatabaseMetaData;
import java.sql.ResultSet;
import java.util.ArrayList;
import java.util.List;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.stream.IntStream;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertTrue;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.ArgumentMatchers.isNull;
import static org.mockito.ArgumentMatchers.nullable;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.mockStatic;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.times;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

class MetadataSchemaHintBudgetTest {

    private DataSourceMapper mapper;
    private MetadataServiceImpl service;

    @BeforeEach
    void setUp() {
        mapper = mock(DataSourceMapper.class);
        DataSourcePasswordCrypto passwordCrypto = mock(DataSourcePasswordCrypto.class);
        when(passwordCrypto.decryptIfPresent(nullable(String.class))).thenReturn("");
        service = new MetadataServiceImpl(mapper, passwordCrypto);

        DataSource config = new DataSource();
        config.setId(7L);
        config.setDbType("MySQL");
        config.setDatabaseName("testdata");
        config.setPassword("");
        when(mapper.selectById(7L)).thenReturn(config);
    }

    @Test
    void includeColumnsFalseReturnsEveryTableIncludingNewTableAfterBudget() throws Exception {
        List<String> tables = largeTableNames();
        HintCall call = invoke(tables, List.of(), false);

        assertEquals(202, call.hint().getTables().size());
        assertEquals(tables, call.hint().getTables());
        assertEquals(tables, new ArrayList<>(call.hint().getColumns().keySet()));
        assertTrue(call.hint().getColumns().values().stream().allMatch(List::isEmpty));
        assertEquals("mdb_e2e_new_table", call.hint().getTables().get(201));
        verify(call.jdbcDataSource(), times(1)).getConnection();
        verify(call.columnMetadata(), never()).getColumns(anyString(), isNull(), anyString(), anyString());
    }

    @Test
    void defaultOverloadReturnsEveryTableButOnlyBudgetedColumns() throws Exception {
        List<String> tables = largeTableNames();
        HintCall call = invoke(tables, List.of(
                new ColumnRow("base_table_000", "id"),
                new ColumnRow("base_table_199", "budget_edge"),
                new ColumnRow("base_table_200", "outside_budget"),
                new ColumnRow("mdb_e2e_new_table", "new_table_column")
        ), null);

        assertEquals(tables, call.hint().getTables());
        assertEquals(tables, new ArrayList<>(call.hint().getColumns().keySet()));
        assertEquals(List.of("id"), call.hint().getColumns().get("base_table_000"));
        assertEquals(List.of("budget_edge"), call.hint().getColumns().get("base_table_199"));
        assertEquals(List.of(), call.hint().getColumns().get("base_table_200"));
        assertEquals(List.of(), call.hint().getColumns().get("mdb_e2e_new_table"));
        verify(call.jdbcDataSource(), times(2)).getConnection();
        verify(call.columnMetadata(), times(1)).getColumns("testdata", null, "%", "%");
    }

    @Test
    void includeColumnsTrueKeepsSmallSchemaOrderAndColumns() throws Exception {
        List<String> tables = List.of("customers", "orders", "order_items");
        HintCall call = invoke(tables, List.of(
                new ColumnRow("customers", "customer_id"),
                new ColumnRow("orders", "order_id"),
                new ColumnRow("order_items", "item_id")
        ), true);

        assertEquals(tables, call.hint().getTables());
        assertEquals(tables, new ArrayList<>(call.hint().getColumns().keySet()));
        assertEquals(List.of("customer_id"), call.hint().getColumns().get("customers"));
        assertEquals(List.of("order_id"), call.hint().getColumns().get("orders"));
        assertEquals(List.of("item_id"), call.hint().getColumns().get("order_items"));
    }

    private HintCall invoke(List<String> tableNames, List<ColumnRow> columnRows,
                            Boolean includeColumns) throws Exception {
        Connection listConnection = mock(Connection.class);
        DatabaseMetaData listMetadata = mock(DatabaseMetaData.class);
        ResultSet tableResultSet = tableResultSet(tableNames);
        when(listConnection.getMetaData()).thenReturn(listMetadata);
        when(listMetadata.getTables(anyString(), isNull(), anyString(), any(String[].class)))
                .thenReturn(tableResultSet);

        Connection columnConnection = mock(Connection.class);
        DatabaseMetaData columnMetadata = mock(DatabaseMetaData.class);
        ResultSet columnResultSet = columnResultSet(columnRows);
        when(columnConnection.getMetaData()).thenReturn(columnMetadata);
        when(columnMetadata.getColumns("testdata", null, "%", "%"))
                .thenReturn(columnResultSet);

        javax.sql.DataSource jdbcDataSource = mock(javax.sql.DataSource.class);
        when(jdbcDataSource.getConnection()).thenReturn(listConnection, columnConnection);

        try (MockedStatic<DynamicDataSource> dynamicDataSource = mockStatic(DynamicDataSource.class)) {
            dynamicDataSource.when(() -> DynamicDataSource.getDataSource(any(DataSource.class)))
                    .thenReturn(jdbcDataSource);
            SchemaHintVO hint = includeColumns == null
                    ? service.getSchemaHint(7L, "testdata", null)
                    : service.getSchemaHint(7L, "testdata", null, includeColumns);
            return new HintCall(hint, jdbcDataSource, columnMetadata);
        }
    }

    private static ResultSet tableResultSet(List<String> tableNames) throws Exception {
        ResultSet resultSet = mock(ResultSet.class);
        AtomicInteger index = new AtomicInteger(-1);
        when(resultSet.next()).thenAnswer(ignored -> index.incrementAndGet() < tableNames.size());
        when(resultSet.getString("TABLE_NAME")).thenAnswer(ignored -> tableNames.get(index.get()));
        return resultSet;
    }

    private static ResultSet columnResultSet(List<ColumnRow> rows) throws Exception {
        ResultSet resultSet = mock(ResultSet.class);
        AtomicInteger index = new AtomicInteger(-1);
        when(resultSet.next()).thenAnswer(ignored -> index.incrementAndGet() < rows.size());
        when(resultSet.getString("TABLE_NAME")).thenAnswer(ignored -> rows.get(index.get()).tableName());
        when(resultSet.getString("COLUMN_NAME")).thenAnswer(ignored -> rows.get(index.get()).columnName());
        return resultSet;
    }

    private static List<String> largeTableNames() {
        List<String> tables = new ArrayList<>(IntStream.range(0, 201)
                .mapToObj(index -> "base_table_%03d".formatted(index))
                .toList());
        tables.add("mdb_e2e_new_table");
        return tables;
    }

    private record ColumnRow(String tableName, String columnName) {
    }

    private record HintCall(SchemaHintVO hint, javax.sql.DataSource jdbcDataSource,
                            DatabaseMetaData columnMetadata) {
    }
}
