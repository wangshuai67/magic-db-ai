package com.magicsqlai.support;

import org.junit.jupiter.api.Test;

import java.sql.Connection;
import java.sql.PreparedStatement;
import java.sql.ResultSet;
import java.util.List;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

class InformationSchemaMetadataSupportTest {

    @Test
    void listTablesUsesParameterizedSchemaFilterAndExcludesViews() throws Exception {
        Connection connection = mock(Connection.class);
        PreparedStatement statement = mock(PreparedStatement.class);
        ResultSet resultSet = mock(ResultSet.class);
        when(connection.prepareStatement(InformationSchemaMetadataSupport.TABLES_IN_SCHEMA_SQL))
                .thenReturn(statement);
        when(statement.executeQuery()).thenReturn(resultSet);
        when(resultSet.next()).thenReturn(true, true, false);
        when(resultSet.getString("TABLE_NAME")).thenReturn("orders", "view_orders");
        when(resultSet.getString("TABLE_TYPE")).thenReturn("BASE TABLE", "VIEW");

        assertEquals(List.of("orders"),
                InformationSchemaMetadataSupport.listTables(connection, "analytics"));
        verify(statement).setString(1, "analytics");
    }

    @Test
    void listTablesAcceptsEmptyTableTypeWhenServerOmitsIt() throws Exception {
        Connection connection = mock(Connection.class);
        PreparedStatement statement = mock(PreparedStatement.class);
        ResultSet resultSet = mock(ResultSet.class);
        when(connection.prepareStatement(InformationSchemaMetadataSupport.TABLES_SQL))
                .thenReturn(statement);
        when(statement.executeQuery()).thenReturn(resultSet);
        when(resultSet.next()).thenReturn(true, false);
        when(resultSet.getString("TABLE_NAME")).thenReturn("events");
        when(resultSet.getString("TABLE_TYPE")).thenReturn(null);

        assertEquals(List.of("events"),
                InformationSchemaMetadataSupport.listTables(connection, null));
    }
}
