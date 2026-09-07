package com.magicsqlai.support;

import java.sql.Connection;
import java.sql.ResultSet;
import java.sql.SQLException;
import java.sql.Statement;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.List;

/**
 * Read-only Cassandra/Scylla metadata queries that avoid the driver's incomplete DatabaseMetaData.
 */
public final class CassandraSystemSchemaMetadataSupport {

    static final String KEYSPACES_SQL =
            "SELECT keyspace_name FROM system_schema.keyspaces";

    private CassandraSystemSchemaMetadataSupport() {
    }

    public static List<String> listKeyspaces(Connection connection) throws SQLException {
        return queryNames(connection, KEYSPACES_SQL);
    }

    public static List<String> listTables(Connection connection, String keyspaceName) throws SQLException {
        String escapedKeyspace = escapeLiteral(keyspaceName == null ? "" : keyspaceName);
        return queryNames(connection,
                "SELECT table_name FROM system_schema.tables WHERE keyspace_name = '"
                        + escapedKeyspace + "'");
    }

    private static List<String> queryNames(Connection connection, String sql) throws SQLException {
        List<String> names = new ArrayList<>();
        try (Statement statement = connection.createStatement();
             ResultSet resultSet = statement.executeQuery(sql)) {
            while (resultSet.next()) {
                String name = trimToNull(resultSet.getString(1));
                if (name != null) {
                    names.add(name);
                }
            }
        }
        names.sort(Comparator.naturalOrder());
        return names;
    }

    private static String escapeLiteral(String value) {
        return value.replace("'", "''");
    }

    private static String trimToNull(String value) {
        if (value == null || value.isBlank()) {
            return null;
        }
        return value.trim();
    }
}
