package com.magicsqlai.support;

import org.junit.jupiter.api.Test;

import java.sql.Connection;
import java.sql.ResultSet;
import java.sql.Statement;
import java.util.List;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

class CassandraSystemSchemaMetadataSupportTest {

    @Test
    void listKeyspacesFiltersBlankValuesSortsNaturallyAndClosesResources() throws Exception {
        Connection connection = mock(Connection.class);
        Statement statement = mock(Statement.class);
        ResultSet resultSet = mock(ResultSet.class);
        when(connection.createStatement()).thenReturn(statement);
        when(statement.executeQuery(CassandraSystemSchemaMetadataSupport.KEYSPACES_SQL)).thenReturn(resultSet);
        when(resultSet.next()).thenReturn(true, true, true, false);
        when(resultSet.getString(1)).thenReturn(" zeta ", " ", "alpha");

        assertEquals(List.of("alpha", "zeta"),
                CassandraSystemSchemaMetadataSupport.listKeyspaces(connection));
        verify(resultSet).close();
        verify(statement).close();
    }

    @Test
    void listTablesStrictlyEscapesSingleQuotesAndClosesResources() throws Exception {
        Connection connection = mock(Connection.class);
        Statement statement = mock(Statement.class);
        ResultSet resultSet = mock(ResultSet.class);
        when(connection.createStatement()).thenReturn(statement);
        when(statement.executeQuery(
                "SELECT table_name FROM system_schema.tables WHERE keyspace_name = 'tenant''s'"
        )).thenReturn(resultSet);
        when(resultSet.next()).thenReturn(true, true, false);
        when(resultSet.getString(1)).thenReturn("orders", "accounts");

        assertEquals(List.of("accounts", "orders"),
                CassandraSystemSchemaMetadataSupport.listTables(connection, "tenant's"));
        verify(resultSet).close();
        verify(statement).close();
    }
}
