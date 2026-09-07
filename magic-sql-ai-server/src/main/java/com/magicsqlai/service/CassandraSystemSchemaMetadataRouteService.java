package com.magicsqlai.service;

import com.magicsqlai.config.DynamicDataSource;
import com.magicsqlai.entity.DataSource;
import com.magicsqlai.enums.DbTypeEnum;
import com.magicsqlai.mapper.DataSourceMapper;
import com.magicsqlai.support.CassandraSystemSchemaMetadataSupport;
import lombok.RequiredArgsConstructor;
import org.springframework.beans.BeanUtils;
import org.springframework.stereotype.Service;

import java.sql.Connection;
import java.sql.SQLException;
import java.util.List;

/**
 * HTTP metadata route for Cassandra-family drivers whose DatabaseMetaData schema map is incomplete.
 */
@Service
@RequiredArgsConstructor
public class CassandraSystemSchemaMetadataRouteService {

    private final DataSourceMapper dataSourceMapper;
    private final DataSourcePasswordCrypto passwordCrypto;

    public RouteResult routeDatabases(Long dataSourceId) throws SQLException {
        DataSource config = cassandraFamilyConfig(dataSourceId);
        if (config == null) {
            return RouteResult.notHandled();
        }
        try (Connection connection = connection(config)) {
            return RouteResult.handled(CassandraSystemSchemaMetadataSupport.listKeyspaces(connection));
        }
    }

    public RouteResult routeTables(Long dataSourceId, String databaseName) throws SQLException {
        DataSource config = cassandraFamilyConfig(dataSourceId);
        if (config == null) {
            return RouteResult.notHandled();
        }
        try (Connection connection = connection(config)) {
            return RouteResult.handled(CassandraSystemSchemaMetadataSupport.listTables(connection, databaseName));
        }
    }

    private DataSource cassandraFamilyConfig(Long dataSourceId) {
        DataSource config = dataSourceMapper.selectById(dataSourceId);
        if (config == null || !isCassandraFamily(config.getDbType())) {
            return null;
        }
        return config;
    }

    private Connection connection(DataSource config) throws SQLException {
        DataSource decrypted = new DataSource();
        BeanUtils.copyProperties(config, decrypted);
        decrypted.setPassword(passwordCrypto.decryptIfPresent(config.getPassword()));
        return DynamicDataSource.getDataSource(decrypted).getConnection();
    }

    private boolean isCassandraFamily(String dbType) {
        try {
            DbTypeEnum resolved = DbTypeEnum.fromName(dbType);
            return resolved == DbTypeEnum.CASSANDRA || resolved == DbTypeEnum.SCYLLADB;
        } catch (IllegalArgumentException ignored) {
            return false;
        }
    }

    public record RouteResult(boolean handled, List<String> values) {
        public RouteResult {
            values = List.copyOf(values);
        }

        public static RouteResult handled(List<String> values) {
            return new RouteResult(true, values);
        }

        public static RouteResult notHandled() {
            return new RouteResult(false, List.of());
        }
    }
}
