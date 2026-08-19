package com.magicsqlai.support;

import com.magicsqlai.vo.TableVO;

import java.sql.Connection;
import java.sql.ResultSet;
import java.sql.SQLException;
import java.sql.Statement;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;

public final class ManticoreMetadataSupport {

    static final String SHOW_TABLES_SQL = "SHOW TABLES";

    private ManticoreMetadataSupport() {
    }

    public static List<String> listTables(Connection connection) throws SQLException {
        List<String> tables = new ArrayList<>();
        try (Statement statement = connection.createStatement();
             ResultSet resultSet = statement.executeQuery(SHOW_TABLES_SQL)) {
            while (resultSet.next()) {
                String table = firstNonBlank(resultSet, "Table", "Index");
                if (table == null) {
                    table = trimToNull(resultSet.getString(1));
                }
                if (table != null) {
                    tables.add(table);
                }
            }
        }
        return tables;
    }

    public static TableVO describeTable(Connection connection, String tableName) throws SQLException {
        String quotedTable = quoteIdentifier(tableName);
        TableVO table = emptyTable(tableName);
        List<TableVO.ColumnVO> columns = new ArrayList<>();
        Map<String, String> fieldsByLowerName = new LinkedHashMap<>();

        try (Statement statement = connection.createStatement();
             ResultSet resultSet = statement.executeQuery("DESC " + quotedTable)) {
            while (resultSet.next()) {
                String field = firstNonBlank(resultSet, "Field", "field");
                if (field == null) {
                    field = trimToNull(resultSet.getString(1));
                }
                if (field == null) {
                    continue;
                }
                String type = firstNonBlank(resultSet, "Type", "type");
                if (type == null) {
                    type = trimToNull(resultSet.getString(2));
                }

                TableVO.ColumnVO column = new TableVO.ColumnVO();
                column.setColumnName(field);
                column.setDataType(type);
                column.setNullable(true);
                column.setPrimaryKey("id".equalsIgnoreCase(field));
                column.setAutoIncrement(false);
                column.setColumnComment(null);
                columns.add(column);
                fieldsByLowerName.putIfAbsent(field.toLowerCase(Locale.ROOT), field);
            }
        }
        table.setColumns(columns);

        List<TableVO.IndexVO> indices = new ArrayList<>();
        try (Statement statement = connection.createStatement();
             ResultSet resultSet = statement.executeQuery("SHOW TABLE " + quotedTable + " INDEXES")) {
            Set<String> seen = new LinkedHashSet<>();
            while (resultSet.next()) {
                String name = firstNonBlank(resultSet, "Name", "name");
                if (name == null) {
                    name = trimToNull(resultSet.getString(1));
                }
                if (name == null || !seen.add(name.toLowerCase(Locale.ROOT))) {
                    continue;
                }
                TableVO.IndexVO index = new TableVO.IndexVO();
                index.setIndexName(name);
                index.setUnique(false);
                index.setPrimaryKey(false);
                String field = fieldsByLowerName.get(name.toLowerCase(Locale.ROOT));
                index.setColumnNames(field == null
                        ? new ArrayList<>()
                        : new ArrayList<>(List.of(field)));
                indices.add(index);
            }
        } catch (SQLException e) {
            if (!isUnsupportedIndexSyntax(e)) {
                throw e;
            }
        }
        table.setIndices(indices);
        return table;
    }

    static boolean isUnsupportedIndexSyntax(SQLException exception) {
        String message = exception.getMessage() == null
                ? ""
                : exception.getMessage().toLowerCase(Locale.ROOT);
        boolean syntaxCode = "42000".equals(exception.getSQLState()) || exception.getErrorCode() == 1064;
        boolean unsupportedMessage = message.contains("syntax")
                || message.contains("unsupported")
                || message.contains("unknown");
        boolean indexStatementMessage = message.contains("indexes")
                || message.contains("show table")
                || message.contains("index metadata")
                || message.contains("unsupported");
        return syntaxCode && unsupportedMessage && indexStatementMessage;
    }

    static String quoteIdentifier(String identifier) throws SQLException {
        if (identifier == null || identifier.isBlank()) {
            throw new SQLException("Manticore table name must not be blank");
        }
        return "`" + identifier.replace("`", "``") + "`";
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

    private static String firstNonBlank(ResultSet resultSet, String... labels) {
        for (String label : labels) {
            try {
                String value = trimToNull(resultSet.getString(label));
                if (value != null) {
                    return value;
                }
            } catch (SQLException ignored) {
                // Try the next driver-specific label.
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
