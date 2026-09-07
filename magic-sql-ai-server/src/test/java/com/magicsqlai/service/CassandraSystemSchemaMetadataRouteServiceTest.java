package com.magicsqlai.service;

import com.magicsqlai.config.DynamicDataSource;
import com.magicsqlai.entity.DataSource;
import com.magicsqlai.mapper.DataSourceMapper;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.mockito.MockedStatic;

import java.sql.Connection;
import java.sql.ResultSet;
import java.sql.Statement;
import java.util.List;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertTrue;
import static org.mockito.ArgumentMatchers.argThat;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.mockStatic;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.verifyNoInteractions;
import static org.mockito.Mockito.when;

class CassandraSystemSchemaMetadataRouteServiceTest {

    private DataSourceMapper dataSourceMapper;
    private DataSourcePasswordCrypto passwordCrypto;
    private CassandraSystemSchemaMetadataRouteService service;

    @BeforeEach
    void setUp() {
        dataSourceMapper = mock(DataSourceMapper.class);
        passwordCrypto = mock(DataSourcePasswordCrypto.class);
        service = new CassandraSystemSchemaMetadataRouteService(dataSourceMapper, passwordCrypto);
    }

    @Test
    void nonCassandraFamilyReturnsNotHandledWithoutOpeningConnection() throws Exception {
        DataSource mysql = source("MYSQL", "stored");
        when(dataSourceMapper.selectById(7L)).thenReturn(mysql);

        CassandraSystemSchemaMetadataRouteService.RouteResult result = service.routeDatabases(7L);

        assertFalse(result.handled());
        assertEquals(List.of(), result.values());
        verifyNoInteractions(passwordCrypto);
    }

    @Test
    void scyllaDatabasesUseDecryptedCopyAndReturnHandledResults() throws Exception {
        DataSource scylla = source("ScyllaDB", "enc:stored");
        when(dataSourceMapper.selectById(8L)).thenReturn(scylla);
        when(passwordCrypto.decryptIfPresent("enc:stored")).thenReturn("runtime-password");
        javax.sql.DataSource jdbcDataSource = mock(javax.sql.DataSource.class);
        Connection connection = mock(Connection.class);
        Statement statement = mock(Statement.class);
        ResultSet resultSet = mock(ResultSet.class);
        when(jdbcDataSource.getConnection()).thenReturn(connection);
        when(connection.createStatement()).thenReturn(statement);
        when(statement.executeQuery("SELECT keyspace_name FROM system_schema.keyspaces")).thenReturn(resultSet);
        when(resultSet.next()).thenReturn(true, false);
        when(resultSet.getString(1)).thenReturn("fixture_space");

        try (MockedStatic<DynamicDataSource> dynamicDataSource = mockStatic(DynamicDataSource.class)) {
            dynamicDataSource.when(() -> DynamicDataSource.getDataSource(argThat(config ->
                            "runtime-password".equals(config.getPassword())
                                    && "ScyllaDB".equals(config.getDbType()))))
                    .thenReturn(jdbcDataSource);

            CassandraSystemSchemaMetadataRouteService.RouteResult result = service.routeDatabases(8L);

            assertTrue(result.handled());
            assertEquals(List.of("fixture_space"), result.values());
            dynamicDataSource.verify(() -> DynamicDataSource.getDataSource(argThat(config ->
                    "runtime-password".equals(config.getPassword())
                            && "ScyllaDB".equals(config.getDbType()))));
        }
        assertEquals("enc:stored", scylla.getPassword());
        verify(connection).close();
    }

    @Test
    void cassandraTablesTreatEmptyResultAsHandled() throws Exception {
        DataSource cassandra = source("Cassandra", "plain");
        when(dataSourceMapper.selectById(9L)).thenReturn(cassandra);
        when(passwordCrypto.decryptIfPresent("plain")).thenReturn("plain");
        javax.sql.DataSource jdbcDataSource = mock(javax.sql.DataSource.class);
        Connection connection = mock(Connection.class);
        Statement statement = mock(Statement.class);
        ResultSet resultSet = mock(ResultSet.class);
        when(jdbcDataSource.getConnection()).thenReturn(connection);
        when(connection.createStatement()).thenReturn(statement);
        when(statement.executeQuery(
                "SELECT table_name FROM system_schema.tables WHERE keyspace_name = 'tenant''s'"
        )).thenReturn(resultSet);
        when(resultSet.next()).thenReturn(false);

        try (MockedStatic<DynamicDataSource> dynamicDataSource = mockStatic(DynamicDataSource.class)) {
            dynamicDataSource.when(() -> DynamicDataSource.getDataSource(argThat(config ->
                    "Cassandra".equals(config.getDbType())))).thenReturn(jdbcDataSource);

            CassandraSystemSchemaMetadataRouteService.RouteResult result =
                    service.routeTables(9L, "tenant's");

            assertTrue(result.handled());
            assertEquals(List.of(), result.values());
        }
        verify(connection).close();
    }

    private DataSource source(String dbType, String password) {
        DataSource source = new DataSource();
        source.setId(1L);
        source.setDbType(dbType);
        source.setPassword(password);
        return source;
    }
}
