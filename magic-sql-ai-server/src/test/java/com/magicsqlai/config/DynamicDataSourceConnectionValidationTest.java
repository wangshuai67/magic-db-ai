package com.magicsqlai.config;

import org.junit.jupiter.api.Test;

import java.sql.Connection;
import java.sql.SQLException;
import java.sql.SQLFeatureNotSupportedException;
import java.sql.Statement;

import com.magicsqlai.enums.DbTypeEnum;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

class DynamicDataSourceConnectionValidationTest {

    @Test
    void usesInformixCompatibleValidationQueryForGBaseFamily() {
        assertEquals("SELECT FIRST 1 1 FROM systables",
                DynamicDataSource.getValidationQuery(DbTypeEnum.GBASE8S));
        assertEquals("SELECT FIRST 1 1 FROM systables",
                DynamicDataSource.getValidationQuery(DbTypeEnum.INFORMIX));
        assertEquals("SELECT 1 FROM DUAL",
                DynamicDataSource.getValidationQuery(DbTypeEnum.ORACLE));
        assertEquals("SELECT 1",
                DynamicDataSource.getValidationQuery(DbTypeEnum.MYSQL));
    }

    @Test
    void usesJdbcIsValidWhenDriverSupportsIt() throws Exception {
        Connection connection = mock(Connection.class);
        when(connection.isValid(5)).thenReturn(true);

        assertTrue(DynamicDataSource.isConnectionValid(connection, "SELECT 1", 5));

        verify(connection).isValid(5);
        verify(connection, never()).createStatement();
    }

    @Test
    void fallsBackToValidationQueryForLegacyDriverWithoutIsValid() throws Exception {
        Connection connection = mock(Connection.class);
        Statement statement = mock(Statement.class);
        when(connection.isValid(5)).thenThrow(new AbstractMethodError("legacy JDBC driver"));
        when(connection.createStatement()).thenReturn(statement);

        assertTrue(DynamicDataSource.isConnectionValid(connection, "SELECT 1", 5));

        verify(statement).setQueryTimeout(5);
        verify(statement).execute("SELECT 1");
        verify(statement).close();
    }

    @Test
    void fallsBackWhenDriverExplicitlyReportsUnsupportedFeature() throws Exception {
        Connection connection = mock(Connection.class);
        Statement statement = mock(Statement.class);
        when(connection.isValid(3)).thenThrow(new SQLFeatureNotSupportedException("not supported"));
        when(connection.createStatement()).thenReturn(statement);

        assertTrue(DynamicDataSource.isConnectionValid(connection, "SELECT 1", 3));

        verify(statement).execute("SELECT 1");
    }

    @Test
    void propagatesValidationQueryFailure() throws Exception {
        Connection connection = mock(Connection.class);
        Statement statement = mock(Statement.class);
        when(connection.isValid(5)).thenThrow(new AbstractMethodError("legacy JDBC driver"));
        when(connection.createStatement()).thenReturn(statement);
        when(statement.execute("SELECT 1")).thenThrow(new SQLException("query failed"));

        assertThrows(SQLException.class,
                () -> DynamicDataSource.isConnectionValid(connection, "SELECT 1", 5));
    }
}
