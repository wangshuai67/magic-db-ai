package com.magicsqlai.support;

import java.sql.Connection;
import java.sql.PreparedStatement;
import java.sql.ResultSet;
import java.sql.SQLException;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.List;
import java.util.Locale;

/**
 * Read-only table listing for products whose JDBC MySQL metadata SQL is not accepted by the server.
 */
public final class InformationSchemaMetadataSupport {

    static final String TABLES_SQL =
            "SELECT table_name, table_type FROM information_schema.tables ORDER BY table_name";
    static final String TABLES_IN_SCHEMA_SQL =
            "SELECT table_name, table_type FROM information_schema.tables "
                    + "WHERE table_schema = ? ORDER BY table_name";

    private InformationSchemaMetadataSupport() {
    }

    public static List<String> listTables(Connection connection, String databaseName) throws SQLException {
        String schema = databaseName == null ? "" : databaseName.trim();
        String sql = schema.isEmpty() ? TABLES_SQL : TABLES_IN_SCHEMA_SQL;
        List<String> tables = new ArrayList<>();

        try (PreparedStatement statement = connection.prepareStatement(sql)) {
            if (!schema.isEmpty()) {
                statement.setString(1, schema);
            }
            try (ResultSet resultSet = statement.executeQuery()) {
                while (resultSet.next()) {
                    String tableName = firstNonBlank(resultSet, "TABLE_NAME", "table_name");
                    if (tableName == null) {
                        tableName = trimToNull(resultSet.getString(1));
                    }
                    if (tableName == null || !isTable(resultSet)) {
                        continue;
                    }
                    tables.add(tableName);
                }
            }
        }

        tables.sort(Comparator.naturalOrder());
        return tables;
    }

    private static boolean isTable(ResultSet resultSet) {
        String tableType = firstNonBlank(resultSet, "TABLE_TYPE", "table_type");
        if (tableType == null) {
            try {
                tableType = trimToNull(resultSet.getString(2));
            } catch (SQLException ignored) {
                return true;
            }
        }
        if (tableType == null) {
            return true;
        }
        String normalized = tableType.toUpperCase(Locale.ROOT);
        return "TABLE".equals(normalized)
                || "BASE TABLE".equals(normalized)
                || "SYSTEM TABLE".equals(normalized)
                || "LOCAL TEMPORARY".equals(normalized)
                || "GLOBAL TEMPORARY".equals(normalized);
    }

    private static String firstNonBlank(ResultSet resultSet, String... labels) {
        for (String label : labels) {
            try {
                String value = trimToNull(resultSet.getString(label));
                if (value != null) {
                    return value;
                }
            } catch (SQLException ignored) {
                // Try the alternate case used by the server/driver.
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
