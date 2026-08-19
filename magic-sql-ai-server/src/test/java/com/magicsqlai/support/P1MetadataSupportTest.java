package com.magicsqlai.support;

import com.magicsqlai.vo.TableVO;
import org.junit.jupiter.api.Test;

import java.sql.Connection;
import java.sql.DatabaseMetaData;
import java.sql.PreparedStatement;
import java.sql.ResultSet;
import java.sql.SQLException;
import java.sql.Statement;
import java.util.List;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertNull;
import static org.junit.jupiter.api.Assertions.assertSame;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;
import static org.mockito.Mockito.inOrder;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

class P1MetadataSupportTest {

    @Test
    void iotdbListsDatabasesThroughShowDatabasesAndClosesResources() throws Exception {
        Connection connection = mock(Connection.class);
        Statement statement = mock(Statement.class);
        ResultSet resultSet = mock(ResultSet.class);
        when(connection.createStatement()).thenReturn(statement);
        when(statement.executeQuery("SHOW DATABASES")).thenReturn(resultSet);
        when(resultSet.next()).thenReturn(true, true, false);
        when(resultSet.getString(1)).thenReturn("root.factory", " root.office ");

        assertEquals(List.of("root.factory", "root.office"), IoTDBMetadataSupport.listDatabases(connection));
        verify(connection, never()).getMetaData();
        verify(resultSet).close();
        verify(statement).close();
    }

    @Test
    void iotdbTableNamesAreQualifiedAndNullMetadataResultIsEmpty() throws Exception {
        Connection connection = mock(Connection.class);
        DatabaseMetaData metaData = mock(DatabaseMetaData.class);
        ResultSet resultSet = mock(ResultSet.class);
        when(connection.getMetaData()).thenReturn(metaData);
        when(metaData.getTables(null, "root.factory", "%", new String[]{"TABLE"})).thenReturn(resultSet);
        when(resultSet.next()).thenReturn(true, false);
        when(resultSet.getString("TABLE_NAME")).thenReturn("line1.device1");

        assertEquals(List.of("root.factory.line1.device1"),
                IoTDBMetadataSupport.listTables(connection, "root.factory"));
        verify(metaData, never()).getTables("root.factory", null, "%", new String[]{"TABLE"});
        verify(resultSet).close();

        when(metaData.getTables(null, "root.empty", "%", new String[]{"TABLE"})).thenReturn(null);
        assertEquals(List.of(), IoTDBMetadataSupport.listTables(connection, "root.empty"));
    }

    @Test
    void iotdbDetailQueriesRelativeNameButKeepsFullExternalName() throws Exception {
        Connection connection = mock(Connection.class);
        DatabaseMetaData metaData = mock(DatabaseMetaData.class);
        ResultSet columns = mock(ResultSet.class);
        when(connection.getMetaData()).thenReturn(metaData);
        when(metaData.getColumns(null, "root.factory", "line1.device1", "%")).thenReturn(columns);
        when(columns.next()).thenReturn(true, false);
        when(columns.getString("COLUMN_NAME")).thenReturn("temperature");
        when(columns.getString("TYPE_NAME")).thenReturn("FLOAT");
        when(columns.wasNull()).thenReturn(true);

        TableVO detail = IoTDBMetadataSupport.describeTable(
                connection, "root.factory", "root.factory.line1.device1");

        assertEquals("root.factory.line1.device1", detail.getTableName());
        assertEquals(List.of("temperature"), detail.getColumns().stream()
                .map(TableVO.ColumnVO::getColumnName).toList());
        assertNull(detail.getColumns().get(0).getNullable());
        assertNull(detail.getColumns().get(0).getPrimaryKey());
        verify(metaData, never()).getColumns("root.factory", null, "line1.device1", "%");
        verify(columns).close();
    }

    @Test
    void manticoreDoesNotTurnPropertiesOrJsonExpressionsIntoColumnMetadata() throws Exception {
        Connection connection = mock(Connection.class);
        Statement descStatement = mock(Statement.class);
        Statement indexStatement = mock(Statement.class);
        ResultSet columns = mock(ResultSet.class);
        ResultSet indices = mock(ResultSet.class);
        when(connection.createStatement()).thenReturn(descStatement, indexStatement);
        when(descStatement.executeQuery("DESC `products`")).thenReturn(columns);
        when(columns.next()).thenReturn(true, true, false);
        when(columns.getString("Field")).thenReturn("id", "payload");
        when(columns.getString("Type")).thenReturn("bigint", "json");
        when(columns.getString("Properties")).thenReturn("stored", "indexed stored");
        when(indexStatement.executeQuery("SHOW TABLE `products` INDEXES")).thenReturn(indices);
        when(indices.next()).thenReturn(true, true, false);
        when(indices.getString("Name")).thenReturn("payload", "payload.color");

        TableVO detail = ManticoreMetadataSupport.describeTable(connection, "products");

        assertTrue(detail.getColumns().stream().allMatch(column -> column.getColumnComment() == null));
        assertEquals(List.of("payload"), detail.getIndices().get(0).getColumnNames());
        assertEquals(List.of(), detail.getIndices().get(1).getColumnNames());
        verify(columns).close();
        verify(indices).close();
        verify(descStatement).close();
        verify(indexStatement).close();
    }

    @Test
    void manticoreOnlySuppressesExplicitUnsupportedIndexSyntax() throws Exception {
        Connection connection = mock(Connection.class);
        Statement descStatement = mock(Statement.class);
        Statement indexStatement = mock(Statement.class);
        ResultSet columns = mock(ResultSet.class);
        when(connection.createStatement()).thenReturn(descStatement, indexStatement);
        when(descStatement.executeQuery("DESC `products`")).thenReturn(columns);
        when(columns.next()).thenReturn(false);
        when(indexStatement.executeQuery("SHOW TABLE `products` INDEXES"))
                .thenThrow(new SQLException("syntax error near INDEXES", "42000", 1064));

        assertEquals(List.of(), ManticoreMetadataSupport.describeTable(connection, "products").getIndices());
        verify(columns).close();
        verify(descStatement).close();
        verify(indexStatement).close();
    }

    @Test
    void manticorePropagatesNetworkIndexFailureAndStillClosesStatement() throws Exception {
        Connection connection = mock(Connection.class);
        Statement descStatement = mock(Statement.class);
        Statement indexStatement = mock(Statement.class);
        ResultSet columns = mock(ResultSet.class);
        SQLException networkFailure = new SQLException("connection reset", "08006");
        when(connection.createStatement()).thenReturn(descStatement, indexStatement);
        when(descStatement.executeQuery("DESC `products`")).thenReturn(columns);
        when(columns.next()).thenReturn(false);
        when(indexStatement.executeQuery("SHOW TABLE `products` INDEXES")).thenThrow(networkFailure);

        assertSame(networkFailure, assertThrows(SQLException.class,
                () -> ManticoreMetadataSupport.describeTable(connection, "products")));
        verify(columns).close();
        verify(indexStatement).close();
    }

    @Test
    void sparkFiltersTemporaryTablesButTreatsMissingFlagAsNonTemporary() throws Exception {
        Connection connection = mock(Connection.class);
        Statement statement = mock(Statement.class);
        ResultSet tables = mock(ResultSet.class);
        when(connection.createStatement()).thenReturn(statement);
        when(statement.executeQuery("SHOW TABLES IN `analytics`")).thenReturn(tables);
        when(tables.next()).thenReturn(true, true, false);
        when(tables.getString("tableName")).thenReturn("events", "temp_events");
        when(tables.getBoolean("isTemporary")).thenReturn(false, true);

        assertEquals(List.of("events"), SparkMetadataSupport.listTables(connection, "analytics"));
        verify(tables).close();
        verify(statement).close();

        ResultSet oldDriverTables = mock(ResultSet.class);
        when(connection.createStatement()).thenReturn(statement);
        when(statement.executeQuery("SHOW TABLES")).thenReturn(oldDriverTables);
        when(oldDriverTables.next()).thenReturn(true, false);
        when(oldDriverTables.getString("tableName")).thenReturn("legacy_table");
        when(oldDriverTables.getBoolean("isTemporary")).thenThrow(new SQLException("unknown column"));
        assertEquals(List.of("legacy_table"), SparkMetadataSupport.listTables(connection, null));
    }

    @Test
    void sparkKeepsHashPrefixedColumnsAndReportsUnknownFlagsAsNull() throws Exception {
        Connection connection = mock(Connection.class);
        Statement statement = mock(Statement.class);
        ResultSet columns = mock(ResultSet.class);
        when(connection.createStatement()).thenReturn(statement);
        when(statement.executeQuery("DESCRIBE `analytics`.`events`")).thenReturn(columns);
        when(columns.next()).thenReturn(true, true, true, false);
        when(columns.getString("col_name"))
                .thenReturn("#sensor", "# Partition Information", "# col_name");
        when(columns.getString("data_type")).thenReturn("string", "", "");

        TableVO detail = SparkMetadataSupport.describeTable(connection, "analytics", "events");

        assertEquals(List.of("#sensor"), detail.getColumns().stream()
                .map(TableVO.ColumnVO::getColumnName).toList());
        assertNull(detail.getColumns().get(0).getNullable());
        assertNull(detail.getColumns().get(0).getPrimaryKey());
        assertNull(detail.getColumns().get(0).getAutoIncrement());
        verify(columns).close();
        verify(statement).close();
    }

    @Test
    void questDbDefaultsJdbcTableMetadataToPublicSchemaAndUsesThirdColumnFallback() throws Exception {
        Connection connection = mock(Connection.class);
        DatabaseMetaData metaData = mock(DatabaseMetaData.class);
        ResultSet resultSet = mock(ResultSet.class);
        when(connection.getMetaData()).thenReturn(metaData);
        when(metaData.getTables("qdb", "public", "%", new String[]{"TABLE"})).thenReturn(resultSet);
        when(resultSet.next()).thenReturn(true, false);
        when(resultSet.getString("TABLE_NAME")).thenThrow(new SQLException("label unavailable"));
        when(resultSet.getString(3)).thenReturn("trades");

        assertEquals(List.of("trades"), QuestDbMetadataSupport.listTables(connection, "qdb", null));
        verify(resultSet).close();
        verify(connection, never()).createStatement();
    }

    @Test
    void questDbUsesProvidedCatalogAndSchemaForEveryJdbcDetailLookup() throws Exception {
        Connection connection = mock(Connection.class);
        DatabaseMetaData metaData = mock(DatabaseMetaData.class);
        ResultSet table = mock(ResultSet.class);
        ResultSet primaryKeys = mock(ResultSet.class);
        ResultSet columns = mock(ResultSet.class);
        ResultSet indices = mock(ResultSet.class);
        when(connection.getMetaData()).thenReturn(metaData);
        when(metaData.getTables("qdb", "analytics", "trades", new String[]{"TABLE"})).thenReturn(table);
        when(table.next()).thenReturn(false);
        when(metaData.getPrimaryKeys("qdb", "analytics", "trades")).thenReturn(primaryKeys);
        when(primaryKeys.next()).thenReturn(false);
        when(metaData.getColumns("qdb", "analytics", "trades", "%")).thenReturn(columns);
        when(columns.next()).thenReturn(true, false);
        when(columns.getString("COLUMN_NAME")).thenReturn("symbol");
        when(columns.getString("TYPE_NAME")).thenReturn("SYMBOL");
        when(columns.wasNull()).thenReturn(true);
        when(metaData.getIndexInfo("qdb", "analytics", "trades", false, false)).thenReturn(indices);
        when(indices.next()).thenReturn(true, false);
        when(indices.getString("INDEX_NAME")).thenReturn("symbol_idx");
        when(indices.getString("COLUMN_NAME")).thenReturn("symbol");

        TableVO detail = QuestDbMetadataSupport.describeTable(
                connection, "qdb", "analytics", "trades");

        assertEquals(List.of("symbol"), detail.getColumns().stream()
                .map(TableVO.ColumnVO::getColumnName).toList());
        verify(metaData).getTables("qdb", "analytics", "trades", new String[]{"TABLE"});
        verify(metaData).getPrimaryKeys("qdb", "analytics", "trades");
        verify(metaData).getColumns("qdb", "analytics", "trades", "%");
        verify(metaData).getIndexInfo("qdb", "analytics", "trades", false, false);
        verify(connection, never()).prepareStatement("SELECT * FROM table_columns(?)");
    }

    @Test
    void questDbFallbackRejectsNonPublicSchemaInsteadOfSilentlyDroppingIt() throws Exception {
        Connection connection = mock(Connection.class);
        DatabaseMetaData metaData = mock(DatabaseMetaData.class);
        ResultSet jdbcTables = mock(ResultSet.class);
        when(connection.getMetaData()).thenReturn(metaData);
        when(metaData.getTables("qdb", "analytics", "%", new String[]{"TABLE"})).thenReturn(jdbcTables);
        when(jdbcTables.next()).thenReturn(false);

        SQLException failure = assertThrows(SQLException.class,
                () -> QuestDbMetadataSupport.listTables(connection, "qdb", "analytics"));

        assertEquals("0A000", failure.getSQLState());
        verify(connection, never()).createStatement();
    }

    @Test
    void questDbTableFallbackDowngradesOnlyForMissingVersionFields() throws Exception {
        Connection connection = mock(Connection.class);
        DatabaseMetaData metaData = mock(DatabaseMetaData.class);
        ResultSet jdbcTables = mock(ResultSet.class);
        Statement modern = mock(Statement.class);
        Statement legacy = mock(Statement.class);
        ResultSet legacyTables = mock(ResultSet.class);
        when(connection.getMetaData()).thenReturn(metaData);
        when(metaData.getTables("qdb", "public", "%", new String[]{"TABLE"})).thenReturn(jdbcTables);
        when(jdbcTables.next()).thenReturn(false);
        when(connection.createStatement()).thenReturn(modern, legacy);
        when(modern.executeQuery("SELECT table_name FROM tables() WHERE table_type = 'T'"))
                .thenThrow(new SQLException("column table_type does not exist", "42703"));
        when(legacy.executeQuery("SELECT table_name FROM tables() WHERE matView = false")).thenReturn(legacyTables);
        when(legacyTables.next()).thenReturn(true, false);
        when(legacyTables.getString("table_name")).thenReturn("telemetry");

        assertEquals(List.of("telemetry"), QuestDbMetadataSupport.listTables(connection, "qdb", "public"));
        verify(modern).close();
        verify(legacyTables).close();
        verify(legacy).close();
    }

    @Test
    void questDbTableFallbackCanReachOldestContractAfterBothFieldsAreMissing() throws Exception {
        Connection connection = mock(Connection.class);
        DatabaseMetaData metaData = mock(DatabaseMetaData.class);
        ResultSet jdbcTables = mock(ResultSet.class);
        Statement modern = mock(Statement.class);
        Statement legacy = mock(Statement.class);
        Statement oldest = mock(Statement.class);
        ResultSet oldestTables = mock(ResultSet.class);
        when(connection.getMetaData()).thenReturn(metaData);
        when(metaData.getTables("qdb", "public", "%", new String[]{"TABLE"})).thenReturn(jdbcTables);
        when(jdbcTables.next()).thenReturn(false);
        when(connection.createStatement()).thenReturn(modern, legacy, oldest);
        when(modern.executeQuery("SELECT table_name FROM tables() WHERE table_type = 'T'"))
                .thenThrow(new SQLException("unknown column table_type"));
        when(legacy.executeQuery("SELECT table_name FROM tables() WHERE matView = false"))
                .thenThrow(new SQLException("unknown column matView"));
        when(oldest.executeQuery("SELECT table_name FROM tables()")).thenReturn(oldestTables);
        when(oldestTables.next()).thenReturn(true, false);
        when(oldestTables.getString("table_name")).thenReturn("legacy_table");

        assertEquals(List.of("legacy_table"), QuestDbMetadataSupport.listTables(connection, "qdb", "public"));
        verify(modern).close();
        verify(legacy).close();
        verify(oldest).close();
        verify(oldestTables).close();
    }

    @Test
    void questDbTableFallbackPropagatesPermissionFailureWithoutDowngrade() throws Exception {
        Connection connection = mock(Connection.class);
        DatabaseMetaData metaData = mock(DatabaseMetaData.class);
        ResultSet jdbcTables = mock(ResultSet.class);
        Statement modern = mock(Statement.class);
        SQLException denied = new SQLException("permission denied", "42501");
        when(connection.getMetaData()).thenReturn(metaData);
        when(metaData.getTables("qdb", "public", "%", new String[]{"TABLE"})).thenReturn(jdbcTables);
        when(jdbcTables.next()).thenReturn(false);
        when(connection.createStatement()).thenReturn(modern);
        when(modern.executeQuery("SELECT table_name FROM tables() WHERE table_type = 'T'"))
                .thenThrow(denied);

        assertSame(denied, assertThrows(SQLException.class,
                () -> QuestDbMetadataSupport.listTables(connection, "qdb", "public")));
        verify(connection).createStatement();
        verify(modern).close();
    }

    @Test
    void questDbFunctionFallbackUsesDesignatedNullabilityAndUnknownFlags() throws Exception {
        Connection connection = mock(Connection.class);
        DatabaseMetaData metaData = mock(DatabaseMetaData.class);
        PreparedStatement statement = mock(PreparedStatement.class);
        ResultSet resultSet = mock(ResultSet.class);
        when(connection.getMetaData()).thenReturn(metaData);
        when(metaData.getTables("qdb", "public", "trades", new String[]{"TABLE"}))
                .thenThrow(new SQLException("unsupported metadata"));
        when(connection.prepareStatement("SELECT * FROM table_columns(?)")).thenReturn(statement);
        when(statement.executeQuery()).thenReturn(resultSet);
        when(resultSet.next()).thenReturn(true, true, false);
        when(resultSet.getString("column")).thenReturn("ts", "value");
        when(resultSet.getString("type")).thenReturn("TIMESTAMP", "DOUBLE");
        when(resultSet.getBoolean("designated")).thenReturn(true, false);
        when(resultSet.getBoolean("indexed")).thenReturn(false, false);
        when(resultSet.wasNull()).thenReturn(false);

        TableVO detail = QuestDbMetadataSupport.describeTable(connection, "qdb", "public", "trades");

        assertFalse(detail.getColumns().get(0).getNullable());
        assertNull(detail.getColumns().get(1).getNullable());
        assertNull(detail.getColumns().get(0).getPrimaryKey());
        assertNull(detail.getColumns().get(0).getAutoIncrement());
        verify(statement).setString(1, "trades");
        verify(resultSet).close();
        verify(statement).close();
    }

    @Test
    void questDbEmptyJdbcIndexesAreCompletedFromTableColumns() throws Exception {
        QuestDetailMocks mocks = questDetailMocks(false);

        TableVO detail = QuestDbMetadataSupport.describeTable(
                mocks.connection, "qdb", "public", "trades");

        assertEquals(List.of("symbol"), detail.getIndices().get(0).getColumnNames());
        verify(mocks.indexResultSet).close();
        verify(mocks.fallbackResultSet).close();
        verify(mocks.fallbackStatement).close();
    }

    @Test
    void questDbFailedJdbcIndexesAreCompletedFromTableColumns() throws Exception {
        QuestDetailMocks mocks = questDetailMocks(true);

        TableVO detail = QuestDbMetadataSupport.describeTable(
                mocks.connection, "qdb", "public", "trades");

        assertEquals("symbol", detail.getIndices().get(0).getIndexName());
        verify(mocks.fallbackResultSet).close();
        verify(mocks.fallbackStatement).close();
    }

    private QuestDetailMocks questDetailMocks(boolean failIndexMetadata) throws Exception {
        Connection connection = mock(Connection.class);
        DatabaseMetaData metaData = mock(DatabaseMetaData.class);
        ResultSet tableResultSet = mock(ResultSet.class);
        ResultSet primaryKeys = mock(ResultSet.class);
        ResultSet columns = mock(ResultSet.class);
        ResultSet indexResultSet = mock(ResultSet.class);
        PreparedStatement fallbackStatement = mock(PreparedStatement.class);
        ResultSet fallbackResultSet = mock(ResultSet.class);
        when(connection.getMetaData()).thenReturn(metaData);
        when(metaData.getTables("qdb", "public", "trades", new String[]{"TABLE"})).thenReturn(tableResultSet);
        when(tableResultSet.next()).thenReturn(false);
        when(metaData.getPrimaryKeys("qdb", "public", "trades")).thenReturn(primaryKeys);
        when(primaryKeys.next()).thenReturn(false);
        when(metaData.getColumns("qdb", "public", "trades", "%")).thenReturn(columns);
        when(columns.next()).thenReturn(true, false);
        when(columns.getString("COLUMN_NAME")).thenReturn("symbol");
        when(columns.getString("TYPE_NAME")).thenReturn("SYMBOL");
        when(columns.wasNull()).thenReturn(true);
        if (failIndexMetadata) {
            when(metaData.getIndexInfo("qdb", "public", "trades", false, false))
                    .thenThrow(new SQLException("index metadata unavailable"));
        } else {
            when(metaData.getIndexInfo("qdb", "public", "trades", false, false)).thenReturn(indexResultSet);
            when(indexResultSet.next()).thenReturn(false);
        }
        when(connection.prepareStatement("SELECT * FROM table_columns(?)")).thenReturn(fallbackStatement);
        when(fallbackStatement.executeQuery()).thenReturn(fallbackResultSet);
        when(fallbackResultSet.next()).thenReturn(true, false);
        when(fallbackResultSet.getString("column")).thenReturn("symbol");
        when(fallbackResultSet.getBoolean("indexed")).thenReturn(true);
        when(fallbackResultSet.wasNull()).thenReturn(false);
        return new QuestDetailMocks(connection, indexResultSet, fallbackStatement, fallbackResultSet);
    }

    private record QuestDetailMocks(Connection connection, ResultSet indexResultSet,
                                    PreparedStatement fallbackStatement, ResultSet fallbackResultSet) {
    }
}
