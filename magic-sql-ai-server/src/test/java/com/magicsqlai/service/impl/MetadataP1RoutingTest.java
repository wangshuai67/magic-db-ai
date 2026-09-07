package com.magicsqlai.service.impl;

import com.magicsqlai.config.DynamicDataSource;
import com.magicsqlai.entity.DataSource;
import com.magicsqlai.mapper.DataSourceMapper;
import com.magicsqlai.service.DataSourcePasswordCrypto;
import com.magicsqlai.vo.SchemaHintVO;
import com.magicsqlai.vo.TableVO;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.Arguments;
import org.junit.jupiter.params.provider.MethodSource;
import org.mockito.MockedStatic;

import java.sql.Connection;
import java.sql.DatabaseMetaData;
import java.sql.PreparedStatement;
import java.sql.ResultSet;
import java.sql.ResultSetMetaData;
import java.sql.SQLException;
import java.sql.Statement;
import java.util.ArrayList;
import java.util.List;
import java.util.stream.Stream;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyInt;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.ArgumentMatchers.nullable;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.mockStatic;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

class MetadataP1RoutingTest {

    private static final List<String> JDBC_GET_COLUMNS_LABELS = List.of(
            "TABLE_CAT", "TABLE_SCHEM", "TABLE_NAME", "COLUMN_NAME", "DATA_TYPE", "TYPE_NAME",
            "COLUMN_SIZE", "BUFFER_LENGTH", "DECIMAL_DIGITS", "NUM_PREC_RADIX", "NULLABLE",
            "REMARKS", "COLUMN_DEF", "SQL_DATA_TYPE", "SQL_DATETIME_SUB", "CHAR_OCTET_LENGTH",
            "ORDINAL_POSITION", "IS_NULLABLE", "SCOPE_CATALOG", "SCOPE_SCHEMA", "SCOPE_TABLE",
            "SOURCE_DATA_TYPE", "IS_AUTOINCREMENT", "IS_GENERATEDCOLUMN"
    );

    private DataSourceMapper mapper;
    private DataSourcePasswordCrypto passwordCrypto;
    private MetadataServiceImpl service;

    @BeforeEach
    void setUp() {
        mapper = mock(DataSourceMapper.class);
        passwordCrypto = mock(DataSourcePasswordCrypto.class);
        service = new MetadataServiceImpl(mapper, passwordCrypto);
        when(passwordCrypto.decryptIfPresent(nullable(String.class))).thenReturn("");
    }

    @Test
    void iotdbDatabaseRouteDoesNotTouchJdbcMetadata() throws Exception {
        Connection connection = mock(Connection.class);
        Statement statement = mock(Statement.class);
        ResultSet resultSet = mock(ResultSet.class);
        when(connection.createStatement()).thenReturn(statement);
        when(statement.executeQuery("SHOW DATABASES")).thenReturn(resultSet);
        when(resultSet.next()).thenReturn(true, false);
        when(resultSet.getString(1)).thenReturn("root.prod");

        List<String> databases = withConnection("Apache IoTDB", connection, () -> service.getDatabases(7L));

        assertEquals(List.of("root.prod"), databases);
        verify(connection, never()).getMetaData();
    }

    @Test
    void iotdbViewsReturnEmptyBeforeCreatingDataSource() throws Exception {
        configureDataSource("Apache IoTDB");
        try (MockedStatic<DynamicDataSource> dynamicDataSource = mockStatic(DynamicDataSource.class)) {
            assertEquals(List.of(), service.getViews(7L, "root.factory", null));
            dynamicDataSource.verifyNoInteractions();
        }
    }

    @Test
    void iotdbSchemaHintSmartAndSqlContextsUseTheSameFullTableName() throws Exception {
        List<SchemaHintVO> hints = List.of(
                withIotdbContext(() -> service.getSchemaHint(7L, "root.factory", null, true)),
                withIotdbContext(() -> service.getSmartSchemaContext(
                        7L, "root.factory", null, "device1 temperature")),
                withIotdbContext(() -> service.getSchemaContextForSql(
                        7L, "root.factory", null, "SELECT temperature FROM line1.device1"))
        );

        for (SchemaHintVO hint : hints) {
            assertEquals(List.of("root.factory.line1.device1"), hint.getTables());
            assertEquals(List.of("temperature"), hint.getColumns().get("root.factory.line1.device1"));
            assertEquals(List.of("temperature: FLOAT"),
                    hint.getColumnDetails().get("root.factory.line1.device1"));
        }
    }

    @Test
    void manticoreTableRouteUsesShowTablesInsteadOfJdbcMetadata() throws Exception {
        Connection connection = mock(Connection.class);
        Statement statement = mock(Statement.class);
        ResultSet resultSet = mock(ResultSet.class);
        when(connection.createStatement()).thenReturn(statement);
        when(statement.executeQuery("SHOW TABLES")).thenReturn(resultSet);
        when(resultSet.next()).thenReturn(true, false);
        when(resultSet.getString("Table")).thenReturn("products");

        List<String> tables = withConnection("Manticore Search", connection,
                () -> service.getTables(7L, null, null));

        assertEquals(List.of("products"), tables);
        verify(connection, never()).getMetaData();
    }

    @Test
    void manticoreSchemaHintUsesDescInsteadOfBatchJdbcColumns() throws Exception {
        Connection listConnection = mock(Connection.class);
        Statement listStatement = mock(Statement.class);
        ResultSet tables = mock(ResultSet.class);
        when(listConnection.createStatement()).thenReturn(listStatement);
        when(listStatement.executeQuery("SHOW TABLES")).thenReturn(tables);
        when(tables.next()).thenReturn(true, false);
        when(tables.getString("Table")).thenReturn("products");

        Connection detailConnection = mock(Connection.class);
        Statement descStatement = mock(Statement.class);
        Statement indexStatement = mock(Statement.class);
        ResultSet columns = mock(ResultSet.class);
        ResultSet indices = mock(ResultSet.class);
        when(detailConnection.createStatement()).thenReturn(descStatement, indexStatement);
        when(descStatement.executeQuery("DESC `products`")).thenReturn(columns);
        when(columns.next()).thenReturn(true, false);
        when(columns.getString("Field")).thenReturn("title");
        when(columns.getString("Type")).thenReturn("text");
        when(indexStatement.executeQuery("SHOW TABLE `products` INDEXES")).thenReturn(indices);
        when(indices.next()).thenReturn(false);

        SchemaHintVO hint = withConnections("Manticore Search", List.of(listConnection, detailConnection),
                () -> service.getSchemaHint(7L, null, null, true));

        assertEquals(List.of("title"), hint.getColumns().get("products"));
        verify(listConnection, never()).getMetaData();
        verify(detailConnection, never()).getMetaData();
    }

    @Test
    void neo4jDatabaseRouteUsesActiveCatalogWithoutListingDatabases() throws Exception {
        Connection connection = mock(Connection.class);
        DatabaseMetaData metaData = mock(DatabaseMetaData.class);
        when(connection.getCatalog()).thenReturn("neo4j");

        List<String> databases = withConnection("Neo4j", "configured", connection,
                () -> service.getDatabases(7L));

        assertEquals(List.of("neo4j"), databases);
        verify(connection, never()).getMetaData();
        verify(metaData, never()).getCatalogs();
    }

    @Test
    void neo4jDatabaseRouteFallsBackToConfiguredDatabase() throws Exception {
        Connection connection = mock(Connection.class);
        DatabaseMetaData metaData = mock(DatabaseMetaData.class);
        when(connection.getCatalog()).thenReturn(" ");
        when(connection.getMetaData()).thenReturn(metaData);

        List<String> databases = withConnection("Neo4j", "configured", connection,
                () -> service.getDatabases(7L));

        assertEquals(List.of("configured"), databases);
        verify(connection, never()).getMetaData();
        verify(metaData, never()).getCatalogs();
    }

    @Test
    void sparkDatabaseRouteUsesShowDatabases() throws Exception {
        Connection connection = mock(Connection.class);
        Statement statement = mock(Statement.class);
        ResultSet resultSet = mock(ResultSet.class);
        when(connection.createStatement()).thenReturn(statement);
        when(statement.executeQuery("SHOW DATABASES")).thenReturn(resultSet);
        when(resultSet.next()).thenReturn(true, false);
        when(resultSet.getString("namespace")).thenReturn("analytics");

        List<String> databases = withConnection("Apache Spark", connection, () -> service.getDatabases(7L));

        assertEquals(List.of("analytics"), databases);
        verify(connection, never()).getMetaData();
    }

    @Test
    void sparkSmartContextUsesDescribeInsteadOfBatchJdbcColumns() throws Exception {
        Connection listConnection = mock(Connection.class);
        Statement listStatement = mock(Statement.class);
        ResultSet tables = mock(ResultSet.class);
        when(listConnection.createStatement()).thenReturn(listStatement);
        when(listStatement.executeQuery("SHOW TABLES IN `analytics`")).thenReturn(tables);
        when(tables.next()).thenReturn(true, false);
        when(tables.getString("tableName")).thenReturn("events");
        when(tables.getBoolean("isTemporary")).thenReturn(false);

        Connection detailConnection = mock(Connection.class);
        Statement describeStatement = mock(Statement.class);
        ResultSet columns = mock(ResultSet.class);
        when(detailConnection.createStatement()).thenReturn(describeStatement);
        when(describeStatement.executeQuery("DESCRIBE `analytics`.`events`")).thenReturn(columns);
        when(columns.next()).thenReturn(true, false);
        when(columns.getString("col_name")).thenReturn("event_time");
        when(columns.getString("data_type")).thenReturn("timestamp");

        SchemaHintVO hint = withConnections("Apache Spark", List.of(listConnection, detailConnection),
                () -> service.getSmartSchemaContext(7L, "analytics", null, "events"));

        assertEquals(List.of("event_time"), hint.getColumns().get("events"));
        verify(listConnection, never()).getMetaData();
        verify(detailConnection, never()).getMetaData();
    }

    @ParameterizedTest
    @MethodSource("cassandraFamilyTypes")
    void cassandraFamilyDatabasesUseKeyspacesFromSchemas(String dbType) throws Exception {
        Connection connection = mock(Connection.class);
        DatabaseMetaData metaData = mock(DatabaseMetaData.class);
        ResultSet schemas = mock(ResultSet.class);
        when(connection.getMetaData()).thenReturn(metaData);
        when(metaData.getSchemas()).thenReturn(schemas);
        when(schemas.next()).thenReturn(true, true, true, false);
        when(schemas.getString("TABLE_SCHEM")).thenReturn("system", " ", null);

        List<String> databases = withConnection(dbType, connection, () -> service.getDatabases(7L));

        assertEquals(List.of("system"), databases);
        verify(metaData).getSchemas();
        verify(metaData, never()).getCatalogs();
    }

    @ParameterizedTest
    @MethodSource("cassandraFamilyTypes")
    void cassandraFamilyTablesAndViewsUseKeyspaceAsSchema(String dbType) throws Exception {
        Connection connection = mock(Connection.class);
        DatabaseMetaData metaData = mock(DatabaseMetaData.class);
        ResultSet tables = mock(ResultSet.class);
        ResultSet views = mock(ResultSet.class);
        when(connection.getMetaData()).thenReturn(metaData);
        when(metaData.getTables(null, "system", "%", new String[]{"TABLE"})).thenReturn(tables);
        when(metaData.getTables(null, "system", "%", new String[]{"VIEW"})).thenReturn(views);
        when(tables.next()).thenReturn(true, false);
        when(tables.getString("TABLE_NAME")).thenReturn("local");
        when(views.next()).thenReturn(true, false);
        when(views.getString("TABLE_NAME")).thenReturn("system_view");

        List<List<String>> objects = withConnection(dbType, connection, () -> List.of(
                service.getTables(7L, "system", "ignored_schema"),
                service.getViews(7L, "system", "ignored_schema")));

        assertEquals(List.of(List.of("local"), List.of("system_view")), objects);
        verify(metaData).getTables(null, "system", "%", new String[]{"TABLE"});
        verify(metaData).getTables(null, "system", "%", new String[]{"VIEW"});
    }

    @ParameterizedTest
    @MethodSource("cassandraFamilyTypes")
    void cassandraFamilyTableDetailUsesOneKeyspaceScopeForAllMetadata(String dbType) throws Exception {
        Connection connection = mock(Connection.class);
        DatabaseMetaData metaData = mock(DatabaseMetaData.class);
        ResultSet tableInfo = mock(ResultSet.class);
        ResultSet primaryKeys = mock(ResultSet.class);
        ResultSet columns = mock(ResultSet.class);
        ResultSet indices = mock(ResultSet.class);
        ResultSet importedKeys = mock(ResultSet.class);
        when(connection.getMetaData()).thenReturn(metaData);
        when(metaData.getTables(null, "system", "local", new String[]{"TABLE"})).thenReturn(tableInfo);
        when(tableInfo.next()).thenReturn(false);
        when(metaData.getPrimaryKeys(null, "system", "local")).thenReturn(primaryKeys);
        when(primaryKeys.next()).thenReturn(false);
        when(metaData.getColumns(null, "system", "local", "%")).thenReturn(columns);
        when(columns.next()).thenReturn(false);
        when(metaData.getDatabaseProductName()).thenReturn(dbType);
        when(metaData.getIndexInfo(null, "system", "local", false, false)).thenReturn(indices);
        when(indices.next()).thenReturn(false);
        when(metaData.getImportedKeys(null, "system", "local")).thenReturn(importedKeys);
        when(importedKeys.next()).thenReturn(false);

        TableVO table = withConnection(dbType, connection,
                () -> service.getTableDetail(7L, "system", "ignored_schema", "local"));

        assertEquals("local", table.getTableName());
        verify(metaData).getTables(null, "system", "local", new String[]{"TABLE"});
        verify(metaData).getPrimaryKeys(null, "system", "local");
        verify(metaData).getColumns(null, "system", "local", "%");
        verify(metaData).getIndexInfo(null, "system", "local", false, false);
        verify(metaData).getImportedKeys(null, "system", "local");
    }

    @ParameterizedTest
    @MethodSource("cassandraFamilyTypes")
    void cassandraFamilySchemaHintPathsBatchColumnsByKeyspaceSchema(String dbType) throws Exception {
        BatchHintCall direct = invokeCassandraBatchHint(dbType, false);
        assertEquals(List.of("partition_key"), direct.hint().getColumns().get("local"));
        verify(direct.listMetadata()).getTables(null, "system", "%", new String[]{"TABLE"});
        verify(direct.columnMetadata()).getColumns(null, "system", "%", "%");

        BatchHintCall built = invokeCassandraBatchHint(dbType, true);
        assertEquals(List.of("partition_key"), built.hint().getColumns().get("local"));
        verify(built.listMetadata()).getTables(null, "system", "%", new String[]{"TABLE"});
        verify(built.columnMetadata()).getColumns(null, "system", "%", "%");
    }

    static Stream<String> cassandraFamilyTypes() {
        return Stream.of("Cassandra", "ScyllaDB");
    }

    @Test
    void getTables_duckdbUsesBaseTableAndKeepsFlatStrategy() throws Exception {
        Connection connection = mock(Connection.class);
        DatabaseMetaData metaData = mock(DatabaseMetaData.class);
        ResultSet resultSet = mock(ResultSet.class);
        when(connection.getMetaData()).thenReturn(metaData);
        when(metaData.getTables(null, null, "%", new String[]{"BASE TABLE"})).thenReturn(resultSet);
        when(resultSet.next()).thenReturn(true, false);
        when(resultSet.getString("TABLE_NAME")).thenReturn("events");

        List<String> tables = withConnection("DuckDB", connection,
                () -> service.getTables(7L, "ignored_catalog", "ignored_schema"));

        assertEquals(List.of("events"), tables);
        verify(metaData).getTables(null, null, "%", new String[]{"BASE TABLE"});
    }

    @ParameterizedTest
    @MethodSource("standardTableStrategyCases")
    void getTables_standardTypesUseTableForEverySchemaStrategy(
            String dbType, String databaseName, String schemaName,
            String expectedCatalog, String expectedSchema) throws Exception {
        Connection connection = mock(Connection.class);
        DatabaseMetaData metaData = mock(DatabaseMetaData.class);
        ResultSet resultSet = mock(ResultSet.class);
        when(connection.getMetaData()).thenReturn(metaData);
        when(metaData.getTables(expectedCatalog, expectedSchema, "%", new String[]{"TABLE"}))
                .thenReturn(resultSet);
        when(resultSet.next()).thenReturn(true, false);
        when(resultSet.getString("TABLE_NAME")).thenReturn("events");

        List<String> tables = withConnection(dbType, connection,
                () -> service.getTables(7L, databaseName, schemaName));

        assertEquals(List.of("events"), tables);
        verify(metaData).getTables(expectedCatalog, expectedSchema, "%", new String[]{"TABLE"});
    }

    static Stream<Arguments> standardTableStrategyCases() {
        return Stream.of(
                Arguments.of("MySQL", "catalog", "ignored", "catalog", null),
                Arguments.of("PostgreSQL", "catalog", "app", "catalog", "app"),
                Arguments.of("Oracle", "ignored", "app", null, "app"),
                Arguments.of("SQLite", "ignored", "ignored", null, null)
        );
    }

    @ParameterizedTest
    @MethodSource("informationSchemaTableCases")
    void getTables_informationSchemaProductsUseExplicitReadOnlyQuery(
            String dbType, String databaseName, String expectedSql, boolean bindSchema) throws Exception {
        Connection connection = mock(Connection.class);
        PreparedStatement statement = mock(PreparedStatement.class);
        ResultSet resultSet = mock(ResultSet.class);
        when(connection.prepareStatement(expectedSql)).thenReturn(statement);
        when(statement.executeQuery()).thenReturn(resultSet);
        when(resultSet.next()).thenReturn(true, false);
        when(resultSet.getString("TABLE_NAME")).thenReturn("events");
        when(resultSet.getString("TABLE_TYPE")).thenReturn("BASE TABLE");

        List<String> tables = withConnection(dbType, databaseName, connection,
                () -> service.getTables(7L, databaseName, null));

        assertEquals(List.of("events"), tables);
        if (bindSchema) {
            verify(statement).setString(1, databaseName);
        }
        verify(connection, never()).getMetaData();
    }

    static Stream<Arguments> informationSchemaTableCases() {
        return Stream.of(
                Arguments.of(
                        "MatrixOne", "analytics",
                        "SELECT table_name, table_type FROM information_schema.tables "
                                + "WHERE table_schema = ? ORDER BY table_name", true),
                Arguments.of(
                        "GreptimeDB", null,
                        "SELECT table_name, table_type FROM information_schema.tables ORDER BY table_name", false)
        );
    }

    @Test
    void getTableDetail_duckdbCandidateQueryUsesBaseTable() throws Exception {
        TableDetailCall call = invokeTableDetail("DuckDB", null);

        assertEquals("event_id", call.table().getColumns().get(0).getColumnName());
        verify(call.metaData()).getTables(null, null, "events", new String[]{"BASE TABLE"});
    }

    @Test
    void getTableDetail_hiveAcceptsUppercaseAutoIncrementColumn() throws Exception {
        assertHiveAutoIncrementColumn("IS_AUTOINCREMENT", true);
    }

    @Test
    void getTableDetail_hiveAcceptsLowercaseUnderscoredAutoIncrementColumn() throws Exception {
        assertHiveAutoIncrementColumn("is_auto_increment", true);
    }

    @Test
    void getTableDetail_hiveWithoutAutoIncrementColumnReturnsCorrectColumn() throws Exception {
        assertHiveAutoIncrementColumn(null, false);
    }

    @Test
    void questDbRouteKeepsStandardJdbcMetadataAsFirstChoice() throws Exception {
        Connection connection = mock(Connection.class);
        DatabaseMetaData metaData = mock(DatabaseMetaData.class);
        ResultSet resultSet = mock(ResultSet.class);
        when(connection.getMetaData()).thenReturn(metaData);
        when(metaData.getTables("qdb", "public", "%", new String[]{"TABLE"})).thenReturn(resultSet);
        when(resultSet.next()).thenReturn(true, false);
        when(resultSet.getString("TABLE_NAME")).thenReturn("trades");

        List<String> tables = withConnection("QuestDB", connection,
                () -> service.getTables(7L, "qdb", "public"));

        assertEquals(List.of("trades"), tables);
        verify(connection, never()).createStatement();
    }

    @Test
    void questDbSqlContextUsesPerTableMetadataAndFunctionIndexFallback() throws Exception {
        Connection listConnection = mock(Connection.class);
        DatabaseMetaData listMetadata = mock(DatabaseMetaData.class);
        ResultSet listedTables = mock(ResultSet.class);
        when(listConnection.getMetaData()).thenReturn(listMetadata);
        when(listMetadata.getTables("qdb", "public", "%", new String[]{"TABLE"})).thenReturn(listedTables);
        when(listedTables.next()).thenReturn(true, false);
        when(listedTables.getString("TABLE_NAME")).thenReturn("trades");

        Connection detailConnection = mock(Connection.class);
        DatabaseMetaData detailMetadata = mock(DatabaseMetaData.class);
        ResultSet table = mock(ResultSet.class);
        ResultSet primaryKeys = mock(ResultSet.class);
        ResultSet columns = mock(ResultSet.class);
        ResultSet indices = mock(ResultSet.class);
        PreparedStatement fallbackStatement = mock(PreparedStatement.class);
        ResultSet fallbackIndices = mock(ResultSet.class);
        when(detailConnection.getMetaData()).thenReturn(detailMetadata);
        when(detailMetadata.getTables("qdb", "public", "trades", new String[]{"TABLE"})).thenReturn(table);
        when(table.next()).thenReturn(false);
        when(detailMetadata.getPrimaryKeys("qdb", "public", "trades")).thenReturn(primaryKeys);
        when(primaryKeys.next()).thenReturn(false);
        when(detailMetadata.getColumns("qdb", "public", "trades", "%")).thenReturn(columns);
        when(columns.next()).thenReturn(true, false);
        when(columns.getString("COLUMN_NAME")).thenReturn("symbol");
        when(columns.getString("TYPE_NAME")).thenReturn("SYMBOL");
        when(columns.wasNull()).thenReturn(true);
        when(detailMetadata.getIndexInfo("qdb", "public", "trades", false, false)).thenReturn(indices);
        when(indices.next()).thenReturn(false);
        when(detailConnection.prepareStatement("SELECT * FROM table_columns(?)")).thenReturn(fallbackStatement);
        when(fallbackStatement.executeQuery()).thenReturn(fallbackIndices);
        when(fallbackIndices.next()).thenReturn(true, false);
        when(fallbackIndices.getString("column")).thenReturn("symbol");
        when(fallbackIndices.getBoolean("indexed")).thenReturn(true);
        when(fallbackIndices.wasNull()).thenReturn(false);

        SchemaHintVO hint = withConnections("QuestDB", List.of(listConnection, detailConnection),
                () -> service.getSchemaContextForSql(7L, "qdb", "public", "SELECT symbol FROM trades"));

        assertEquals(List.of("symbol"), hint.getColumns().get("trades"));
        verify(detailMetadata).getColumns("qdb", "public", "trades", "%");
        verify(detailMetadata, never()).getColumns("qdb", "public", "%", "%");
        verify(fallbackStatement).setString(1, "trades");
    }

    @Test
    void trinoUsesGenericCatalogSchemaAndTableMetadataContract() throws Exception {
        Connection connection = mock(Connection.class);
        DatabaseMetaData metaData = mock(DatabaseMetaData.class);
        ResultSet catalogs = mock(ResultSet.class);
        ResultSet schemas = mock(ResultSet.class);
        ResultSet tables = mock(ResultSet.class);
        when(connection.getMetaData()).thenReturn(metaData);
        when(metaData.getCatalogs()).thenReturn(catalogs);
        when(catalogs.next()).thenReturn(true, false);
        when(catalogs.getString("TABLE_CAT")).thenReturn("hive");
        when(metaData.getSchemas("hive", null)).thenReturn(schemas);
        when(schemas.next()).thenReturn(true, false);
        when(schemas.getString("TABLE_SCHEM")).thenReturn("analytics");
        when(metaData.getTables("hive", "analytics", "%", new String[]{"TABLE"})).thenReturn(tables);
        when(tables.next()).thenReturn(true, false);
        when(tables.getString("TABLE_NAME")).thenReturn("events");

        List<List<String>> metadata = withConnection("Trino", connection, () -> List.of(
                service.getDatabases(7L),
                service.getSchemas(7L, "hive"),
                service.getTables(7L, "hive", "analytics")));

        assertEquals(List.of(List.of("hive"), List.of("analytics"), List.of("events")), metadata);
        verify(metaData).getCatalogs();
        verify(metaData).getSchemas("hive", null);
        verify(metaData).getTables("hive", "analytics", "%", new String[]{"TABLE"});
    }

    private BatchHintCall invokeCassandraBatchHint(String dbType, boolean buildPath) throws Exception {
        Connection listConnection = mock(Connection.class);
        DatabaseMetaData listMetadata = mock(DatabaseMetaData.class);
        ResultSet tables = mock(ResultSet.class);
        when(listConnection.getMetaData()).thenReturn(listMetadata);
        when(listMetadata.getTables(null, "system", "%", new String[]{"TABLE"})).thenReturn(tables);
        when(tables.next()).thenReturn(true, false);
        when(tables.getString("TABLE_NAME")).thenReturn("local");

        Connection columnConnection = mock(Connection.class);
        DatabaseMetaData columnMetadata = mock(DatabaseMetaData.class);
        ResultSet columns = mock(ResultSet.class);
        when(columnConnection.getMetaData()).thenReturn(columnMetadata);
        when(columnMetadata.getColumns(null, "system", "%", "%")).thenReturn(columns);
        when(columns.next()).thenReturn(true, false);
        when(columns.getString("TABLE_NAME")).thenReturn("local");
        when(columns.getString("COLUMN_NAME")).thenReturn("partition_key");
        when(columns.getString("TYPE_NAME")).thenReturn("text");

        SchemaHintVO hint = withConnections(dbType, List.of(listConnection, columnConnection),
                () -> buildPath
                        ? service.getSmartSchemaContext(7L, "system", "ignored_schema", "local")
                        : service.getSchemaHint(7L, "system", "ignored_schema", true));
        return new BatchHintCall(hint, listMetadata, columnMetadata);
    }

    private record BatchHintCall(SchemaHintVO hint, DatabaseMetaData listMetadata,
                                 DatabaseMetaData columnMetadata) {
    }

    private void assertHiveAutoIncrementColumn(String metadataLabel, boolean expectedAutoIncrement)
            throws Exception {
        TableDetailCall call = invokeTableDetail("Hive", metadataLabel);

        assertEquals(1, call.table().getColumns().size());
        TableVO.ColumnVO column = call.table().getColumns().get(0);
        assertEquals("event_id", column.getColumnName());
        assertEquals("BIGINT", column.getDataType());
        assertEquals(19, column.getColumnSize());
        assertEquals(expectedAutoIncrement, column.getAutoIncrement());
        verify(call.metaData()).getTables("analytics", null, "events", new String[]{"TABLE"});
    }

    private TableDetailCall invokeTableDetail(String dbType, String autoIncrementLabel) throws Exception {
        Connection connection = mock(Connection.class);
        DatabaseMetaData metaData = mock(DatabaseMetaData.class);
        ResultSet tableInfo = mock(ResultSet.class);
        ResultSet primaryKeys = mock(ResultSet.class);
        ResultSet columns = mock(ResultSet.class);
        ResultSetMetaData columnsMetaData = mock(ResultSetMetaData.class);
        ResultSet indices = mock(ResultSet.class);
        ResultSet importedKeys = mock(ResultSet.class);

        boolean duckDb = "DuckDB".equals(dbType);
        String databaseName = duckDb ? "ignored_catalog" : "analytics";
        String catalog = duckDb ? null : databaseName;
        String[] tableTypes = duckDb ? new String[]{"BASE TABLE"} : new String[]{"TABLE"};
        List<String> columnLabels = new ArrayList<>(JDBC_GET_COLUMNS_LABELS);
        int autoIncrementIndex = columnLabels.indexOf("IS_AUTOINCREMENT");
        if (autoIncrementLabel == null) {
            columnLabels.remove(autoIncrementIndex);
        } else {
            columnLabels.set(autoIncrementIndex, autoIncrementLabel);
        }

        when(connection.getMetaData()).thenReturn(metaData);
        when(metaData.getTables(catalog, null, "events", tableTypes)).thenReturn(tableInfo);
        when(tableInfo.next()).thenReturn(false);
        when(metaData.getPrimaryKeys(catalog, null, "events")).thenReturn(primaryKeys);
        when(primaryKeys.next()).thenReturn(false);
        when(metaData.getColumns(catalog, null, "events", "%")).thenReturn(columns);
        when(columns.getMetaData()).thenReturn(columnsMetaData);
        when(columnsMetaData.getColumnCount()).thenReturn(columnLabels.size());
        for (int index = 0; index < columnLabels.size(); index++) {
            int jdbcIndex = index + 1;
            String label = columnLabels.get(index);
            when(columnsMetaData.getColumnLabel(jdbcIndex)).thenReturn(label);
            when(columnsMetaData.getColumnName(jdbcIndex)).thenReturn(label);
        }
        when(columns.next()).thenReturn(true, false);
        when(columns.getString(anyInt())).thenAnswer(invocation -> {
            int jdbcIndex = invocation.getArgument(0);
            if (jdbcIndex < 1 || jdbcIndex > columnLabels.size()) {
                throw new SQLException("Column index does not exist: " + jdbcIndex);
            }
            String label = columnLabels.get(jdbcIndex - 1);
            return "ISAUTOINCREMENT".equalsIgnoreCase(label.replace("_", "")) ? "YES" : null;
        });
        when(columns.getString(anyString())).thenAnswer(invocation -> {
            String label = invocation.getArgument(0);
            if (!columnLabels.contains(label)) {
                throw new SQLException("Column label does not exist: " + label);
            }
            return switch (label) {
                case "COLUMN_NAME" -> "event_id";
                case "TYPE_NAME" -> "BIGINT";
                default -> null;
            };
        });
        when(columns.getInt("COLUMN_SIZE")).thenReturn(19);
        when(columns.wasNull()).thenReturn(true);
        when(columns.getInt("NULLABLE")).thenReturn(DatabaseMetaData.columnNoNulls);
        when(metaData.getDatabaseProductName()).thenReturn(dbType);
        when(metaData.getIndexInfo(catalog, null, "events", false, false)).thenReturn(indices);
        when(indices.next()).thenReturn(false);
        when(metaData.getImportedKeys(catalog, null, "events")).thenReturn(importedKeys);
        when(importedKeys.next()).thenReturn(false);

        TableVO table = withConnection(dbType, databaseName, connection,
                () -> service.getTableDetail(7L, databaseName, null, "events"));
        return new TableDetailCall(table, metaData);
    }

    private SchemaHintVO withIotdbContext(SqlSupplier<SchemaHintVO> action) throws Exception {
        Connection listConnection = mock(Connection.class);
        DatabaseMetaData listMetadata = mock(DatabaseMetaData.class);
        ResultSet tables = mock(ResultSet.class);
        when(listConnection.getMetaData()).thenReturn(listMetadata);
        when(listMetadata.getTables(null, "root.factory", "%", new String[]{"TABLE"})).thenReturn(tables);
        when(tables.next()).thenReturn(true, false);
        when(tables.getString("TABLE_NAME")).thenReturn("line1.device1");

        Connection detailConnection = mock(Connection.class);
        DatabaseMetaData detailMetadata = mock(DatabaseMetaData.class);
        ResultSet columns = mock(ResultSet.class);
        when(detailConnection.getMetaData()).thenReturn(detailMetadata);
        when(detailMetadata.getColumns(null, "root.factory", "line1.device1", "%")).thenReturn(columns);
        when(columns.next()).thenReturn(true, false);
        when(columns.getString("COLUMN_NAME")).thenReturn("temperature");
        when(columns.getString("TYPE_NAME")).thenReturn("FLOAT");
        when(columns.wasNull()).thenReturn(true);

        SchemaHintVO hint = withConnections("Apache IoTDB", List.of(listConnection, detailConnection), action);
        verify(listMetadata, never()).getTables(
                "root.factory", null, "%", new String[]{"TABLE"});
        verify(listMetadata, never()).getColumns(null, "root.factory", "%", "%");
        verify(detailMetadata).getColumns(null, "root.factory", "line1.device1", "%");
        verify(detailMetadata, never()).getColumns(
                "root.factory", null, "line1.device1", "%");
        return hint;
    }

    private <T> T withConnection(String dbType, Connection connection, SqlSupplier<T> action) throws Exception {
        return withConnection(dbType, null, connection, action);
    }

    private <T> T withConnection(String dbType, String databaseName, Connection connection,
                                 SqlSupplier<T> action) throws Exception {
        configureDataSource(dbType, databaseName);
        return withConnections(List.of(connection), action);
    }

    private <T> T withConnections(String dbType, List<Connection> connections, SqlSupplier<T> action) throws Exception {
        configureDataSource(dbType, null);
        return withConnections(connections, action);
    }

    private <T> T withConnections(List<Connection> connections, SqlSupplier<T> action) throws Exception {
        javax.sql.DataSource jdbcDataSource = mock(javax.sql.DataSource.class);
        Connection first = connections.get(0);
        Connection[] remaining = connections.subList(1, connections.size()).toArray(Connection[]::new);
        when(jdbcDataSource.getConnection()).thenReturn(first, remaining);
        try (MockedStatic<DynamicDataSource> dynamicDataSource = mockStatic(DynamicDataSource.class)) {
            dynamicDataSource.when(() -> DynamicDataSource.getDataSource(any(DataSource.class)))
                    .thenReturn(jdbcDataSource);
            return action.get();
        }
    }

    private void configureDataSource(String dbType) {
        configureDataSource(dbType, null);
    }

    private void configureDataSource(String dbType, String databaseName) {
        DataSource config = new DataSource();
        config.setId(7L);
        config.setDbType(dbType);
        config.setDatabaseName(databaseName);
        config.setPassword("");
        when(mapper.selectById(7L)).thenReturn(config);
    }

    private record TableDetailCall(TableVO table, DatabaseMetaData metaData) {
    }

    @FunctionalInterface
    private interface SqlSupplier<T> {
        T get() throws Exception;
    }
}
