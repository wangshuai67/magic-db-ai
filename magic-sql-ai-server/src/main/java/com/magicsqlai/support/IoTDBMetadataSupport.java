package com.magicsqlai.support;

import com.magicsqlai.vo.TableVO;

import java.sql.Connection;
import java.sql.DatabaseMetaData;
import java.sql.ResultSet;
import java.sql.SQLException;
import java.sql.Statement;
import java.util.ArrayList;
import java.util.List;

public final class IoTDBMetadataSupport {

    static final String SHOW_DATABASES_SQL = "SHOW DATABASES";

    private IoTDBMetadataSupport() {
    }

    public static List<String> listDatabases(Connection connection) throws SQLException {
        List<String> databases = new ArrayList<>();
        try (Statement statement = connection.createStatement();
             ResultSet resultSet = statement.executeQuery(SHOW_DATABASES_SQL)) {
            while (resultSet.next()) {
                String database = resultSet.getString(1);
                if (database != null && !database.isBlank()) {
                    databases.add(database.trim());
                }
            }
        }
        return databases;
    }

    public static List<String> listTables(Connection connection, String database) throws SQLException {
        List<String> tables = new ArrayList<>();
        ResultSet resultSet = connection.getMetaData()
                .getTables(null, database, "%", new String[]{"TABLE"});
        if (resultSet == null) {
            return tables;
        }
        try (resultSet) {
            while (resultSet.next()) {
                String tableName = getString(resultSet, "TABLE_NAME", 3);
                if (tableName != null && !tableName.isBlank()) {
                    tables.add(qualifyTableName(database, tableName.trim()));
                }
            }
        }
        return tables;
    }

    public static TableVO describeTable(Connection connection, String database, String fullTableName) throws SQLException {
        TableVO table = emptyTable(fullTableName);
        String relativeName = relativeTableName(database, fullTableName);
        List<TableVO.ColumnVO> columns = new ArrayList<>();
        ResultSet resultSet = connection.getMetaData().getColumns(null, database, relativeName, "%");
        if (resultSet != null) {
            try (resultSet) {
                while (resultSet.next()) {
                    TableVO.ColumnVO column = new TableVO.ColumnVO();
                    column.setColumnName(getString(resultSet, "COLUMN_NAME", 4));
                    column.setDataType(getString(resultSet, "TYPE_NAME", 6));
                    column.setColumnSize(getNullableInt(resultSet, "COLUMN_SIZE"));
                    column.setDecimalDigits(getNullableInt(resultSet, "DECIMAL_DIGITS"));
                    column.setNullable(null);
                    column.setDefaultValue(getString(resultSet, "COLUMN_DEF", 13));
                    column.setColumnComment(getString(resultSet, "REMARKS", 12));
                    column.setPrimaryKey(null);
                    column.setAutoIncrement(null);
                    columns.add(column);
                }
            }
        }
        table.setColumns(columns);
        return table;
    }

    public static String qualifyTableName(String database, String tableName) {
        if (tableName == null || tableName.isBlank()) {
            return tableName;
        }
        String trimmedTable = tableName.trim();
        if (database == null || database.isBlank()) {
            return trimmedTable;
        }
        String trimmedDatabase = database.trim();
        if (trimmedTable.equalsIgnoreCase(trimmedDatabase)
                || trimmedTable.regionMatches(true, 0, trimmedDatabase + ".", 0, trimmedDatabase.length() + 1)) {
            return trimmedTable;
        }
        return trimmedDatabase + "." + trimmedTable;
    }

    public static String relativeTableName(String database, String fullTableName) {
        if (fullTableName == null || fullTableName.isBlank()) {
            return fullTableName;
        }
        String trimmedTable = fullTableName.trim();
        if (database == null || database.isBlank()) {
            return trimmedTable;
        }
        String prefix = database.trim() + ".";
        if (trimmedTable.regionMatches(true, 0, prefix, 0, prefix.length())) {
            return trimmedTable.substring(prefix.length());
        }
        return trimmedTable;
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

    private static Integer getNullableInt(ResultSet resultSet, String label) throws SQLException {
        int value = resultSet.getInt(label);
        return resultSet.wasNull() ? null : value;
    }
}
