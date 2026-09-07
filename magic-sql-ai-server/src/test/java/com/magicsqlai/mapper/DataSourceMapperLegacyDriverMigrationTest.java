package com.magicsqlai.mapper;

import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.test.context.ActiveProfiles;
import org.springframework.transaction.annotation.Transactional;

import java.time.LocalDateTime;
import java.util.Map;
import java.util.UUID;

import static org.junit.jupiter.api.Assertions.assertEquals;

@SpringBootTest(properties = "spring.main.lazy-initialization=true")
@ActiveProfiles("test")
@Transactional
class DataSourceMapperLegacyDriverMigrationTest {

    private static final String LEGACY_GBASE_CLASS = "com.informix.jdbc.IfxDriver";
    private static final String GBASE_CLASS = "com.gbasedbt.jdbc.Driver";
    private static final String LEGACY_BIGQUERY_CLASS = "com.simba.googlebigquery.jdbc.Driver";
    private static final String BIGQUERY_CLASS = "com.google.cloud.bigquery.jdbc.BigQueryDriver";
    private static final String LEGACY_BIGQUERY_URL =
            "jdbc:bigquery://https://www.googleapis.com/bigquery/v2:443;ProjectId=test";
    private static final String BIGQUERY_URL =
            "jdbc:bigquery://https://bigquery.googleapis.com:443;ProjectId=test;OAuthType=3";
    private static final LocalDateTime FIXED_UPDATE_TIME = LocalDateTime.of(2024, 1, 2, 3, 4, 5);

    @Autowired
    private DataSourceMapper dataSourceMapper;

    @Autowired
    private JdbcTemplate jdbcTemplate;

    @Test
    void migratesOnlyLiveExactLegacyClassesWithoutTouchingOtherColumns() {
        String prefix = "legacy-class-" + UUID.randomUUID();
        insert(prefix + "-gbase", "gbase8s", LEGACY_GBASE_CLASS, "jdbc:keep:gbase", "gbase-key", 0);
        insert(prefix + "-gbase-custom", "GBASE8S", "com.example.GbaseDriver", "jdbc:keep:custom", "custom-key", 0);
        insert(prefix + "-gbase-deleted", "GBASE8S", LEGACY_GBASE_CLASS, "jdbc:keep:deleted", "deleted-key", 1);
        insert(prefix + "-gbase-other", "INFORMIX", LEGACY_GBASE_CLASS, "jdbc:keep:other", "other-key", 0);
        insert(prefix + "-bigquery", "bigquery", LEGACY_BIGQUERY_CLASS, "jdbc:keep:bigquery", "bigquery-key", 0);
        insert(prefix + "-bigquery-custom", "BIGQUERY", "com.example.BigQueryDriver", "jdbc:keep:custom", "custom-key", 0);
        insert(prefix + "-bigquery-deleted", "BIGQUERY", LEGACY_BIGQUERY_CLASS, "jdbc:keep:deleted", "deleted-key", 1);
        insert(prefix + "-bigquery-other", "MYSQL", LEGACY_BIGQUERY_CLASS, "jdbc:keep:other", "other-key", 0);

        assertEquals(1, dataSourceMapper.migrateLegacyGbase8sDriverClass());
        assertEquals(1, dataSourceMapper.migrateLegacyBigQueryDriverClass());
        assertEquals(0, dataSourceMapper.migrateLegacyGbase8sDriverClass());
        assertEquals(0, dataSourceMapper.migrateLegacyBigQueryDriverClass());

        assertRow(prefix + "-gbase", GBASE_CLASS, "jdbc:keep:gbase", "gbase-key", FIXED_UPDATE_TIME);
        assertRow(prefix + "-gbase-custom", "com.example.GbaseDriver", "jdbc:keep:custom", "custom-key", FIXED_UPDATE_TIME);
        assertRow(prefix + "-gbase-deleted", LEGACY_GBASE_CLASS, "jdbc:keep:deleted", "deleted-key", FIXED_UPDATE_TIME);
        assertRow(prefix + "-gbase-other", LEGACY_GBASE_CLASS, "jdbc:keep:other", "other-key", FIXED_UPDATE_TIME);
        assertRow(prefix + "-bigquery", BIGQUERY_CLASS, "jdbc:keep:bigquery", "bigquery-key", FIXED_UPDATE_TIME);
        assertRow(prefix + "-bigquery-custom", "com.example.BigQueryDriver", "jdbc:keep:custom", "custom-key", FIXED_UPDATE_TIME);
        assertRow(prefix + "-bigquery-deleted", LEGACY_BIGQUERY_CLASS, "jdbc:keep:deleted", "deleted-key", FIXED_UPDATE_TIME);
        assertRow(prefix + "-bigquery-other", LEGACY_BIGQUERY_CLASS, "jdbc:keep:other", "other-key", FIXED_UPDATE_TIME);
    }

    @Test
    void migratesOnlyLiveExactLegacyBigQueryUrlIndependentlyAndIdempotently() {
        String prefix = "legacy-url-" + UUID.randomUUID();
        insert(prefix + "-url-only", "bigquery", "com.example.CustomDriver", LEGACY_BIGQUERY_URL, "url-only-key", 0);
        insert(prefix + "-class-only", "BIGQUERY", LEGACY_BIGQUERY_CLASS, "jdbc:keep:custom", "class-only-key", 0);
        insert(prefix + "-different-url", "BIGQUERY", LEGACY_BIGQUERY_CLASS, LEGACY_BIGQUERY_URL + ";OAuthType=0", "different-key", 0);
        insert(prefix + "-deleted", "BIGQUERY", LEGACY_BIGQUERY_CLASS, LEGACY_BIGQUERY_URL, "deleted-key", 1);
        insert(prefix + "-other-type", "MYSQL", LEGACY_BIGQUERY_CLASS, LEGACY_BIGQUERY_URL, "other-key", 0);

        assertEquals(2, dataSourceMapper.migrateLegacyBigQueryDriverClass());
        assertEquals(1, dataSourceMapper.migrateLegacyBigQueryUrl());
        assertEquals(0, dataSourceMapper.migrateLegacyBigQueryDriverClass());
        assertEquals(0, dataSourceMapper.migrateLegacyBigQueryUrl());

        assertRow(prefix + "-url-only", "com.example.CustomDriver", BIGQUERY_URL, "url-only-key", FIXED_UPDATE_TIME);
        assertRow(prefix + "-class-only", BIGQUERY_CLASS, "jdbc:keep:custom", "class-only-key", FIXED_UPDATE_TIME);
        assertRow(prefix + "-different-url", BIGQUERY_CLASS, LEGACY_BIGQUERY_URL + ";OAuthType=0", "different-key", FIXED_UPDATE_TIME);
        assertRow(prefix + "-deleted", LEGACY_BIGQUERY_CLASS, LEGACY_BIGQUERY_URL, "deleted-key", FIXED_UPDATE_TIME);
        assertRow(prefix + "-other-type", LEGACY_BIGQUERY_CLASS, LEGACY_BIGQUERY_URL, "other-key", FIXED_UPDATE_TIME);
    }

    @Test
    void migratesLegacyMongoAliasesToCanonicalNativeTypeAndClearsJdbcFields() {
        String prefix = "legacy-mongodb-" + UUID.randomUUID();
        insert(prefix + "-upper", "MONGODB", "com.example.MongoDriver", "jdbc:mongodb://upper", "mongodb", 0);
        insert(prefix + "-mixed", "MongoDB", "com.example.MongoDriver", "jdbc:mongodb://mixed", "mongodb", 0);
        insert(prefix + "-spaced", "MongoDB Native", "com.example.MongoDriver", "jdbc:mongodb://spaced", "mongodb", 0);
        insert(prefix + "-compact", "MongoDBNative", "com.example.MongoDriver", "jdbc:mongodb://compact", "mongodb", 0);
        insert(prefix + "-hyphen", "mongodb-native", "com.example.MongoDriver", "jdbc:mongodb://hyphen", "mongodb", 0);
        insert(prefix + "-canonical-stale", "MONGODB_NATIVE", "keep.Canonical", "native://keep", "mongodb-native", 0);
        insert(prefix + "-canonical-clean", "MONGODB_NATIVE", null, null, null, 0);
        insert(prefix + "-deleted", "MongoDB", "keep.Deleted", "jdbc:mongodb://deleted", "mongodb", 1);
        insert(prefix + "-other", "MYSQL", "keep.Other", "jdbc:mysql://keep", "mysql", 0);

        assertEquals(6, dataSourceMapper.migrateLegacyMongoDbNativeDataSources());
        assertEquals(0, dataSourceMapper.migrateLegacyMongoDbNativeDataSources());

        assertMongoRow(prefix + "-upper", "MONGODB_NATIVE", null, null, null);
        assertMongoRow(prefix + "-mixed", "MONGODB_NATIVE", null, null, null);
        assertMongoRow(prefix + "-spaced", "MONGODB_NATIVE", null, null, null);
        assertMongoRow(prefix + "-compact", "MONGODB_NATIVE", null, null, null);
        assertMongoRow(prefix + "-hyphen", "MONGODB_NATIVE", null, null, null);
        assertMongoRow(prefix + "-canonical-stale", "MONGODB_NATIVE", null, null, null);
        assertMongoRow(prefix + "-canonical-clean", "MONGODB_NATIVE", null, null, null);
        assertMongoRow(prefix + "-deleted", "MongoDB", "keep.Deleted", "jdbc:mongodb://deleted", "mongodb");
        assertMongoRow(prefix + "-other", "MYSQL", "keep.Other", "jdbc:mysql://keep", "mysql");
    }

    private void insert(String name, String dbType, String driverClass, String url,
                        String driverKey, int deleted) {
        jdbcTemplate.update("""
                        INSERT INTO data_source(
                            name, db_type, driver_class, url, driver_key, deleted, update_time
                        ) VALUES (?, ?, ?, ?, ?, ?, ?)
                        """,
                name, dbType, driverClass, url, driverKey, deleted, FIXED_UPDATE_TIME);
    }

    private void assertMongoRow(String name, String dbType, String driverClass,
                                String url, String driverKey) {
        Map<String, Object> row = jdbcTemplate.queryForMap("""
                SELECT db_type, driver_class, url, driver_key, update_time
                FROM data_source
                WHERE name = ?
                """, name);
        assertEquals(dbType, row.get("DB_TYPE"));
        assertEquals(driverClass, row.get("DRIVER_CLASS"));
        assertEquals(url, row.get("URL"));
        assertEquals(driverKey, row.get("DRIVER_KEY"));
        assertEquals(FIXED_UPDATE_TIME, ((java.sql.Timestamp) row.get("UPDATE_TIME")).toLocalDateTime());
    }

    private void assertRow(String name, String driverClass, String url,
                           String driverKey, LocalDateTime updateTime) {
        Map<String, Object> row = jdbcTemplate.queryForMap("""
                SELECT driver_class, url, driver_key, update_time
                FROM data_source
                WHERE name = ?
                """, name);
        assertEquals(driverClass, row.get("DRIVER_CLASS"));
        assertEquals(url, row.get("URL"));
        assertEquals(driverKey, row.get("DRIVER_KEY"));
        assertEquals(updateTime, ((java.sql.Timestamp) row.get("UPDATE_TIME")).toLocalDateTime());
    }
}
