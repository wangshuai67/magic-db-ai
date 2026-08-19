package com.magicsqlai.support;

import com.magicsqlai.vo.TableVO;

import java.sql.Connection;
import java.sql.ResultSet;
import java.sql.SQLException;
import java.sql.Statement;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;

public final class SparkMetadataSupport {

    static final String SHOW_DATABASES_SQL = "SHOW DATABASES";

    private SparkMetadataSupport() {
    }

    public static List<String> listDatabases(Connection connection) throws SQLException {
        return readNames(connection, SHOW_DATABASES_SQL, "namespace", "databaseName", "database_name");
    }

    public static List<String> listTables(Connection connection, String databaseName) throws SQLException {
        String sql = "SHOW TABLES";
        if (databaseName != null && !databaseName.isBlank()) {
            sql += " IN " + quoteIdentifier(databaseName);
        }
        List<String> tables = new ArrayList<>();
        try (Statement statement = connection.createStatement();
             ResultSet resultSet = statement.executeQuery(sql)) {
            while (resultSet.next()) {
                String name = firstNonBlank(resultSet, "tableName", "table_name", "tab_name");
                if (name == null) {
                    name = trimToNull(resultSet.getString(1));
                }
                if (name != null && !isTemporary(resultSet)) {
                    tables.add(name);
                }
            }
        }
        return tables;
    }

    public static TableVO describeTable(Connection connection, String databaseName, String tableName) throws SQLException {
        String qualifiedName = quoteIdentifier(tableName);
        if (databaseName != null && !databaseName.isBlank()) {
            qualifiedName = quoteIdentifier(databaseName) + "." + qualifiedName;
        }

        Map<String, TableVO.ColumnVO> columnsByName = new LinkedHashMap<>();
        try (Statement statement = connection.createStatement();
             ResultSet resultSet = statement.executeQuery("DESCRIBE " + qualifiedName)) {
            while (resultSet.next()) {
                String name = firstNonBlank(resultSet, "col_name", "column_name", "name");
                if (name == null) {
                    name = trimToNull(resultSet.getString(1));
                }
                if (name == null || isDescribeSectionHeader(name)) {
                    continue;
                }
                String type = firstNonBlank(resultSet, "data_type", "type");
                if (type == null) {
                    type = trimToNull(resultSet.getString(2));
                }
                if (type == null) {
                    continue;
                }

                TableVO.ColumnVO column = new TableVO.ColumnVO();
                column.setColumnName(name);
                column.setDataType(type);
                column.setNullable(null);
                column.setColumnComment(firstNonBlank(resultSet, "comment", "remarks"));
                column.setPrimaryKey(null);
                column.setAutoIncrement(null);
                columnsByName.putIfAbsent(name, column);
            }
        }

        TableVO table = new TableVO();
        table.setTableName(tableName);
        table.setColumns(new ArrayList<>(columnsByName.values()));
        table.setIndices(new ArrayList<>());
        table.setForeignKeys(new ArrayList<>());
        table.setCheckConstraints(new ArrayList<>());
        table.setTriggers(new ArrayList<>());
        table.setTableOptions(new TableVO.TableOptionsVO());
        return table;
    }

    static String quoteIdentifier(String identifier) throws SQLException {
        if (identifier == null || identifier.isBlank()) {
            throw new SQLException("Spark identifier must not be blank");
        }
        return "`" + identifier.replace("`", "``") + "`";
    }

    private static boolean isTemporary(ResultSet resultSet) {
        try {
            return resultSet.getBoolean("isTemporary");
        } catch (SQLException ignored) {
            return false;
        }
    }

    private static boolean isDescribeSectionHeader(String name) {
        String lower = name.toLowerCase(Locale.ROOT);
        return name.startsWith("# ")
                || lower.startsWith("# partition information")
                || lower.startsWith("# col_name")
                || lower.startsWith("# detailed");
    }

    private static List<String> readNames(Connection connection, String sql, String... labels) throws SQLException {
        List<String> names = new ArrayList<>();
        try (Statement statement = connection.createStatement();
             ResultSet resultSet = statement.executeQuery(sql)) {
            while (resultSet.next()) {
                String name = firstNonBlank(resultSet, labels);
                if (name == null) {
                    name = trimToNull(resultSet.getString(1));
                }
                if (name != null) {
                    names.add(name);
                }
            }
        }
        return names;
    }

    private static String firstNonBlank(ResultSet resultSet, String... labels) {
        for (String label : labels) {
            try {
                String value = trimToNull(resultSet.getString(label));
                if (value != null) {
                    return value;
                }
            } catch (SQLException ignored) {
                // Try the next Spark/Hive result label.
            }
        }
        return null;
    }

    private static String trimToNull(String value) {
        if (value == null || value.isBlank()) {
            return null;
        }
        return value.trim();
    }
}
