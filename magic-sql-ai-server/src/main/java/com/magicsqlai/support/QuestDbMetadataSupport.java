package com.magicsqlai.support;

import com.magicsqlai.vo.TableVO;

import java.sql.Connection;
import java.sql.DatabaseMetaData;
import java.sql.PreparedStatement;
import java.sql.ResultSet;
import java.sql.SQLException;
import java.sql.Statement;
import java.util.ArrayList;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Locale;
import java.util.Set;

public final class QuestDbMetadataSupport {

    static final String TABLES_FALLBACK_SQL = "SELECT table_name FROM tables() WHERE table_type = 'T'";
    static final String TABLES_LEGACY_FALLBACK_SQL = "SELECT table_name FROM tables() WHERE matView = false";
    static final String TABLES_UNFILTERED_FALLBACK_SQL = "SELECT table_name FROM tables()";
    static final String COLUMNS_FALLBACK_SQL = "SELECT * FROM table_columns(?)";
    static final String DATABASE_FALLBACK_SQL = "SELECT current_database()";

    private QuestDbMetadataSupport() {
    }

    public static List<String> listDatabases(Connection connection) throws SQLException {
        SQLException standardFailure = null;
        try {
            List<String> catalogs = new ArrayList<>();
            try (ResultSet resultSet = connection.getMetaData().getCatalogs()) {
                while (resultSet.next()) {
                    addNonBlank(catalogs, getString(resultSet, "TABLE_CAT", 1));
                }
            }
            if (!catalogs.isEmpty()) {
                return catalogs;
            }
        } catch (SQLException e) {
            standardFailure = e;
        }
        return runFallbackNames(connection, DATABASE_FALLBACK_SQL, "current_database", standardFailure);
    }

    public static List<String> listTables(Connection connection, String catalog, String schema) throws SQLException {
        String effectiveSchema = effectiveSchema(schema);
        SQLException standardFailure = null;
        try {
            List<String> tables = new ArrayList<>();
            try (ResultSet resultSet = connection.getMetaData()
                    .getTables(catalog, effectiveSchema, "%", new String[]{"TABLE"})) {
                while (resultSet.next()) {
                    addNonBlank(tables, getString(resultSet, "TABLE_NAME", 3));
                }
            }
            if (!tables.isEmpty()) {
                return tables;
            }
        } catch (SQLException e) {
            standardFailure = e;
        }
        requireSingleSchemaFallback(effectiveSchema, standardFailure);
        return runTableFallbacks(connection, standardFailure);
    }

    public static TableVO describeTable(Connection connection, String catalog, String schema,
                                        String tableName) throws SQLException {
        String effectiveSchema = effectiveSchema(schema);
        SQLException standardFailure = null;
        try {
            TableVO standard = describeWithJdbcMetadata(connection, catalog, effectiveSchema, tableName);
            if (!standard.getColumns().isEmpty()) {
                return standard;
            }
        } catch (SQLException e) {
            standardFailure = e;
        }

        requireSingleSchemaFallback(effectiveSchema, standardFailure);
        try {
            return describeWithQuestDbFunctions(connection, tableName);
        } catch (SQLException fallbackFailure) {
            if (standardFailure != null) {
                fallbackFailure.addSuppressed(standardFailure);
            }
            throw fallbackFailure;
        }
    }

    private static TableVO describeWithJdbcMetadata(Connection connection, String catalog, String schema,
                                                     String tableName) throws SQLException {
        DatabaseMetaData metaData = connection.getMetaData();
        TableVO table = emptyTable(tableName);
        String actualTableName = tableName;

        try (ResultSet resultSet = metaData.getTables(catalog, schema, tableName, new String[]{"TABLE"})) {
            if (resultSet.next()) {
                String metadataName = getString(resultSet, "TABLE_NAME", 3);
                if (metadataName != null && !metadataName.isBlank()) {
                    actualTableName = metadataName;
                }
                table.setTableComment(getString(resultSet, "REMARKS", 5));
            }
        }

        Set<String> primaryKeys = new LinkedHashSet<>();
        Set<String> primaryKeyNames = new LinkedHashSet<>();
        try (ResultSet resultSet = metaData.getPrimaryKeys(catalog, schema, actualTableName)) {
            while (resultSet.next()) {
                addNonBlank(primaryKeys, getString(resultSet, "COLUMN_NAME", 4));
                addNonBlank(primaryKeyNames, getString(resultSet, "PK_NAME", 6));
            }
        } catch (SQLException ignored) {
            // QuestDB's PGWire metadata support varies by server version.
        }

        List<TableVO.ColumnVO> columns = new ArrayList<>();
        try (ResultSet resultSet = metaData.getColumns(catalog, schema, actualTableName, "%")) {
            while (resultSet.next()) {
                TableVO.ColumnVO column = new TableVO.ColumnVO();
                String name = getString(resultSet, "COLUMN_NAME", 4);
                column.setColumnName(name);
                column.setDataType(getString(resultSet, "TYPE_NAME", 6));
                int size = resultSet.getInt("COLUMN_SIZE");
                column.setColumnSize(resultSet.wasNull() ? null : size);
                int decimalDigits = resultSet.getInt("DECIMAL_DIGITS");
                column.setDecimalDigits(resultSet.wasNull() ? null : decimalDigits);
                int nullable = resultSet.getInt("NULLABLE");
                column.setNullable(resultSet.wasNull()
                        ? null
                        : nullable == DatabaseMetaData.columnNullable);
                column.setDefaultValue(getString(resultSet, "COLUMN_DEF", 13));
                column.setColumnComment(getString(resultSet, "REMARKS", 12));
                column.setPrimaryKey(name != null && primaryKeys.stream().anyMatch(name::equalsIgnoreCase));
                column.setAutoIncrement("YES".equalsIgnoreCase(getString(resultSet, "IS_AUTOINCREMENT", 23)));
                columns.add(column);
            }
        }
        table.setColumns(columns);

        List<TableVO.IndexVO> indices = new ArrayList<>();
        SQLException indexFailure = null;
        try (ResultSet resultSet = metaData.getIndexInfo(catalog, schema, actualTableName, false, false)) {
            TableVO.IndexVO current = null;
            String currentName = null;
            while (resultSet.next()) {
                String indexName = getString(resultSet, "INDEX_NAME", 6);
                if (indexName == null) {
                    continue;
                }
                if (!indexName.equals(currentName)) {
                    current = new TableVO.IndexVO();
                    current.setIndexName(indexName);
                    current.setUnique(!resultSet.getBoolean("NON_UNIQUE"));
                    current.setPrimaryKey(primaryKeyNames.stream().anyMatch(indexName::equalsIgnoreCase));
                    current.setColumnNames(new ArrayList<>());
                    indices.add(current);
                    currentName = indexName;
                }
                String columnName = getString(resultSet, "COLUMN_NAME", 9);
                if (columnName != null) {
                    current.getColumnNames().add(columnName);
                }
            }
        } catch (SQLException e) {
            indexFailure = e;
        }
        if (indices.isEmpty()) {
            try {
                requireSingleSchemaFallback(schema, indexFailure);
                indices = readFallbackIndices(connection, actualTableName);
            } catch (SQLException fallbackFailure) {
                if (indexFailure != null) {
                    fallbackFailure.addSuppressed(indexFailure);
                }
                throw fallbackFailure;
            }
        }
        table.setIndices(indices);
        return table;
    }

    private static TableVO describeWithQuestDbFunctions(Connection connection, String tableName) throws SQLException {
        TableVO table = emptyTable(tableName);
        List<TableVO.ColumnVO> columns = new ArrayList<>();
        List<TableVO.IndexVO> indices = new ArrayList<>();

        try (PreparedStatement statement = connection.prepareStatement(COLUMNS_FALLBACK_SQL)) {
            statement.setString(1, tableName);
            try (ResultSet resultSet = statement.executeQuery()) {
                while (resultSet.next()) {
                    String name = getString(resultSet, "column", 1);
                    TableVO.ColumnVO column = new TableVO.ColumnVO();
                    column.setColumnName(name);
                    column.setDataType(getString(resultSet, "type", 2));
                    boolean designated = resultSet.getBoolean("designated");
                    column.setNullable(!resultSet.wasNull() && designated ? false : null);
                    column.setPrimaryKey(null);
                    column.setAutoIncrement(null);
                    columns.add(column);

                    boolean indexed = resultSet.getBoolean("indexed");
                    if (!resultSet.wasNull() && indexed) {
                        indices.add(fallbackIndex(name));
                    }
                }
            }
        }
        table.setColumns(columns);
        table.setIndices(indices);
        return table;
    }

    private static List<TableVO.IndexVO> readFallbackIndices(Connection connection, String tableName) throws SQLException {
        List<TableVO.IndexVO> indices = new ArrayList<>();
        try (PreparedStatement statement = connection.prepareStatement(COLUMNS_FALLBACK_SQL)) {
            statement.setString(1, tableName);
            try (ResultSet resultSet = statement.executeQuery()) {
                while (resultSet.next()) {
                    String name = getString(resultSet, "column", 1);
                    boolean indexed = resultSet.getBoolean("indexed");
                    if (!resultSet.wasNull() && indexed) {
                        indices.add(fallbackIndex(name));
                    }
                }
            }
        }
        return indices;
    }

    private static TableVO.IndexVO fallbackIndex(String columnName) {
        TableVO.IndexVO index = new TableVO.IndexVO();
        index.setIndexName(columnName);
        index.setUnique(false);
        index.setPrimaryKey(false);
        index.setColumnNames(columnName == null
                ? new ArrayList<>()
                : new ArrayList<>(List.of(columnName)));
        return index;
    }

    private static List<String> runTableFallbacks(Connection connection, SQLException standardFailure) throws SQLException {
        try {
            return runFallbackNames(connection, TABLES_FALLBACK_SQL, "table_name", standardFailure);
        } catch (SQLException modernFailure) {
            if (!isMissingColumn(modernFailure, "table_type")) {
                throw modernFailure;
            }
            try {
                return runFallbackNames(connection, TABLES_LEGACY_FALLBACK_SQL, "table_name", standardFailure);
            } catch (SQLException legacyFailure) {
                if (!isMissingColumn(legacyFailure, "matview")) {
                    legacyFailure.addSuppressed(modernFailure);
                    throw legacyFailure;
                }
                try {
                    return runFallbackNames(connection, TABLES_UNFILTERED_FALLBACK_SQL, "table_name", standardFailure);
                } catch (SQLException oldestFailure) {
                    oldestFailure.addSuppressed(modernFailure);
                    oldestFailure.addSuppressed(legacyFailure);
                    throw oldestFailure;
                }
            }
        }
    }

    static String effectiveSchema(String schema) {
        return schema == null || schema.isBlank() ? "public" : schema.trim();
    }

    static void requireSingleSchemaFallback(String schema, SQLException standardFailure) throws SQLException {
        if ("public".equalsIgnoreCase(schema)) {
            return;
        }
        SQLException unsupported = new SQLException(
                "QuestDB function metadata fallback cannot preserve schema '" + schema + "'", "0A000");
        if (standardFailure != null) {
            unsupported.addSuppressed(standardFailure);
        }
        throw unsupported;
    }

    static boolean isMissingColumn(SQLException exception, String columnName) {
        if ("42703".equals(exception.getSQLState())) {
            return true;
        }
        String message = exception.getMessage() == null
                ? ""
                : exception.getMessage().toLowerCase(Locale.ROOT);
        String lowerColumn = columnName.toLowerCase(Locale.ROOT);
        return message.contains(lowerColumn)
                && (message.contains("unknown column")
                || message.contains("column does not exist")
                || message.contains("invalid column")
                || message.contains("undefined column"));
    }

    private static List<String> runFallbackNames(Connection connection, String sql, String label,
                                                  SQLException standardFailure) throws SQLException {
        try {
            List<String> names = new ArrayList<>();
            try (Statement statement = connection.createStatement();
                 ResultSet resultSet = statement.executeQuery(sql)) {
                while (resultSet.next()) {
                    addNonBlank(names, getString(resultSet, label, 1));
                }
            }
            return names;
        } catch (SQLException fallbackFailure) {
            if (standardFailure != null) {
                fallbackFailure.addSuppressed(standardFailure);
            }
            throw fallbackFailure;
        }
    }

    private static TableVO emptyTable(String tableName) {
        TableVO table = new TableVO();
        table.setTableName(tableName);
        table.setColumns(new ArrayList<>());
        table.setIndices(new ArrayList<>());
        table.setForeignKeys(new ArrayList<>());
        table.setCheckConstraints(new ArrayList<>());
        table.setTriggers(new ArrayList<>());
        table.setTableOptions(new TableVO.TableOptionsVO());
        return table;
    }

    private static String getString(ResultSet resultSet, String label, int fallbackIndex) throws SQLException {
        try {
            return resultSet.getString(label);
        } catch (SQLException ignored) {
            return resultSet.getString(fallbackIndex);
        }
    }

    private static void addNonBlank(java.util.Collection<String> values, String value) {
        if (value != null && !value.isBlank()) {
            values.add(value.trim());
        }
    }
}
