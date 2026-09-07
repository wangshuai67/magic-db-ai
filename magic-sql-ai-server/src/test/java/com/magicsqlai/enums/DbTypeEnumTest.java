package com.magicsqlai.enums;

import org.junit.jupiter.api.Test;

import java.util.List;

import static org.junit.jupiter.api.Assertions.*;

class DbTypeEnumTest {

    @Test
    void shouldResolveDbTypeCaseInsensitive() {
        assertEquals(DbTypeEnum.MYSQL, DbTypeEnum.fromName("mysql"));
        assertEquals(DbTypeEnum.POSTGRESQL, DbTypeEnum.fromName("PostgreSQL"));
        assertEquals(DbTypeEnum.GREENPLUM, DbTypeEnum.fromName("greenplum"));
        assertEquals(DbTypeEnum.KINGBASE, DbTypeEnum.fromName("kingbase"));
    }

    @Test
    void shouldThrowOnUnknownType() {
        assertThrows(IllegalArgumentException.class, () -> DbTypeEnum.fromName("unknown-db"));
    }

    @Test
    void shouldBuildUrlForRepresentativeTypes() {
        assertEquals(
                "jdbc:mysql://127.0.0.1:3306/demo?useSSL=false&serverTimezone=UTC&allowPublicKeyRetrieval=true",
                DbTypeEnum.MYSQL.buildUrl("127.0.0.1", 3306, "demo")
        );
        assertEquals(
                "jdbc:postgresql://pg-host:5432/postgres",
                DbTypeEnum.POSTGRESQL.buildUrl("pg-host", 5432, "postgres")
        );
        assertEquals(
                "jdbc:postgresql://gp-host:5432/postgres",
                DbTypeEnum.GREENPLUM.buildUrl("gp-host", 5432, "postgres")
        );
        assertEquals(
                "jdbc:sqlserver://sql-host:1433;databaseName=master;encrypt=false",
                DbTypeEnum.SQLSERVER.buildUrl("sql-host", 1433, "master")
        );
        assertEquals(
                "jdbc:sqlite:C:/tmp/demo.db",
                DbTypeEnum.SQLITE.buildUrl(null, null, "C:/tmp/demo.db")
        );
    }

    @Test
    void buildUrlNullDatabase_mysqlStripsTrailingSlashAndParams() {
        String url = DbTypeEnum.MYSQL.buildUrl("localhost", 3306, null);
        assertFalse(url.endsWith("/"), "should not end with /");
        assertFalse(url.contains("/?"), "should not contain /?");
    }

    @Test
    void buildUrlNullDatabase_sqlserverStripsDbNameKey() {
        String url = DbTypeEnum.SQLSERVER.buildUrl("localhost", 1433, null);
        assertFalse(url.contains("databaseName"), "databaseName key should be removed");
    }

    @Test
    void buildUrlNullDatabase_oracleStripsTrailingColon() {
        String url = DbTypeEnum.ORACLE.buildUrl("localhost", 1521, null);
        assertFalse(url.endsWith(":"), "should not end with :");
    }

    @Test
    void buildUrlNullDatabase_postgresqlStripsTrailingSlash() {
        String url = DbTypeEnum.POSTGRESQL.buildUrl("localhost", 5432, null);
        assertFalse(url.endsWith("/"), "should not end with /");
    }

    @Test
    void buildUrlNullDatabase_greenplumStripsTrailingSlash() {
        String url = DbTypeEnum.GREENPLUM.buildUrl("localhost", 5432, null);
        assertFalse(url.endsWith("/"), "should not end with /");
    }

    @Test
    void shouldUseVerifiedGBase8sDriverWithPortableDefaultUrl() {
        assertEquals("com.gbasedbt.jdbc.Driver", DbTypeEnum.GBASE8S.getDriverClass());
        assertEquals(DbTypeEnum.DriverFamily.GBASE8S, DbTypeEnum.GBASE8S.getDriverFamily());
        assertEquals("com.gbasedbt:jdbc:3.6.3.2", DbTypeEnum.DriverFamily.GBASE8S.getMavenCoords());
        assertEquals(
                "jdbc:gbasedbt-sqli://127.0.0.1:9088/magic_test:INFORMIXSERVER=myserver;",
                DbTypeEnum.GBASE8S.buildUrl("127.0.0.1", 9088, "magic_test")
        );
    }

    @Test
    void shouldExposeUpdatedJdbcDriverContracts() {
        assertEquals("com.xugu.cloudjdbc.Driver", DbTypeEnum.XUGUDB.getDriverClass());
        assertEquals("jdbc:xugu://${host}:${port}/${database}", DbTypeEnum.XUGUDB.getUrlTemplate());
        assertEquals(DbTypeEnum.DriverFamily.XUGUDB, DbTypeEnum.XUGUDB.getDriverFamily());
        assertEquals("com.xugudb:xugu-jdbc:12.3.8", DbTypeEnum.DriverFamily.XUGUDB.getMavenCoords());

        assertEquals("com.google.cloud.bigquery.jdbc.BigQueryDriver", DbTypeEnum.BIGQUERY.getDriverClass());
        assertEquals(
                "jdbc:bigquery://https://bigquery.googleapis.com:443;ProjectId=${database};OAuthType=3",
                DbTypeEnum.BIGQUERY.getUrlTemplate()
        );
        assertEquals(
                "jdbc:bigquery://https://bigquery.googleapis.com:443;ProjectId=sample-project;OAuthType=3",
                DbTypeEnum.BIGQUERY.buildUrl("ignored-host", 443, "sample-project")
        );
        assertEquals(DbTypeEnum.DriverFamily.BIGQUERY, DbTypeEnum.BIGQUERY.getDriverFamily());
        assertEquals("com.google.cloud:google-cloud-bigquery-jdbc:1.2.0", DbTypeEnum.DriverFamily.BIGQUERY.getMavenCoords());

        assertEquals("org.elasticsearch.xpack.sql.jdbc.EsDriver", DbTypeEnum.ELASTICSEARCH.getDriverClass());
        assertEquals("jdbc:es://${host}:${port}", DbTypeEnum.ELASTICSEARCH.getUrlTemplate());
        assertEquals("jdbc:es://localhost:9200", DbTypeEnum.ELASTICSEARCH.buildUrl("localhost", 9200, null));
        assertEquals(DbTypeEnum.DriverFamily.ELASTICSEARCH, DbTypeEnum.ELASTICSEARCH.getDriverFamily());
        assertEquals("org.elasticsearch.plugin:x-pack-sql-jdbc:8.11.3", DbTypeEnum.DriverFamily.ELASTICSEARCH.getMavenCoords());
    }

    @Test
    void shouldExposeCuratedJdbcDriverContracts() {
        record Contract(DbTypeEnum dbType, String driverClass, String urlTemplate,
                        DbTypeEnum.DriverFamily family, String mavenCoords) {}

        List<Contract> contracts = List.of(
                new Contract(DbTypeEnum.CASSANDRA, "com.ing.data.cassandra.jdbc.CassandraDriver", "jdbc:cassandra://${host}:${port}/${database}", DbTypeEnum.DriverFamily.CASSANDRA, "com.ing.data:cassandra-jdbc-wrapper:4.12.0"),
                new Contract(DbTypeEnum.DATABEND, "com.databend.jdbc.DatabendDriver", "jdbc:databend://${host}:${port}/${database}", DbTypeEnum.DriverFamily.DATABEND, "com.databend:databend-jdbc:0.4.6"),
                new Contract(DbTypeEnum.DATABRICKS, "com.databricks.client.jdbc.Driver", "jdbc:databricks://${host}:${port}/${database}", DbTypeEnum.DriverFamily.DATABRICKS, "com.databricks:databricks-jdbc:3.3.3"),
                new Contract(DbTypeEnum.YASHANDB, "com.yashandb.jdbc.Driver", "jdbc:yasdb://${host}:${port}/${database}", DbTypeEnum.DriverFamily.YASHANDB, "com.yashandb:yashandb-jdbc:1.10.7"),
                new Contract(DbTypeEnum.IRIS, "com.intersystems.jdbc.IRISDriver", "jdbc:IRIS://${host}:${port}/${database}", DbTypeEnum.DriverFamily.IRIS, "com.intersystems:intersystems-jdbc:3.10.5"),
                new Contract(DbTypeEnum.ACCESS, "net.ucanaccess.jdbc.UcanaccessDriver", "jdbc:ucanaccess://${database}", DbTypeEnum.DriverFamily.ACCESS, "io.github.spannm:ucanaccess:5.1.6"),
                new Contract(DbTypeEnum.ATHENA, "com.amazon.athena.jdbc.AthenaDriver", "jdbc:athena://Region=us-east-1;WorkGroup=primary;", DbTypeEnum.DriverFamily.ATHENA, "com.magicsqlai.curated.vendor.amazon.athena:athena-jdbc-with-dependencies:3.7.0")
        );

        for (Contract contract : contracts) {
            assertEquals(contract.driverClass(), contract.dbType().getDriverClass(), contract.dbType().name());
            assertEquals(contract.urlTemplate(), contract.dbType().getUrlTemplate(), contract.dbType().name());
            assertEquals(contract.family(), contract.dbType().getDriverFamily(), contract.dbType().name());
            assertEquals(contract.mavenCoords(), contract.family().getMavenCoords(), contract.dbType().name());
        }

        assertEquals("jdbc:cassandra://db-host:9042/keyspace", DbTypeEnum.CASSANDRA.buildUrl("db-host", 9042, "keyspace"));
        assertEquals("jdbc:databend://db-host:8000/analytics", DbTypeEnum.DATABEND.buildUrl("db-host", 8000, "analytics"));
        assertEquals("jdbc:databricks://db-host:443/warehouse", DbTypeEnum.DATABRICKS.buildUrl("db-host", 443, "warehouse"));
        assertEquals("jdbc:yasdb://db-host:1688/yashan", DbTypeEnum.YASHANDB.buildUrl("db-host", 1688, "yashan"));
        assertEquals("jdbc:IRIS://db-host:1972/USER", DbTypeEnum.IRIS.buildUrl("db-host", 1972, "USER"));
        assertEquals("jdbc:ucanaccess://C:/data/demo.accdb", DbTypeEnum.ACCESS.buildUrl(null, null, "C:/data/demo.accdb"));
        assertEquals("jdbc:athena://Region=us-east-1;WorkGroup=primary;", DbTypeEnum.ATHENA.buildUrl(null, null, "direct"));
    }

    @Test
    void shouldBuildBigQueryUrlWithoutEmptyProjectId() {
        assertEquals(
                "jdbc:bigquery://https://bigquery.googleapis.com:443;OAuthType=3",
                DbTypeEnum.BIGQUERY.buildUrl("ignored-host", 443, null)
        );
    }

    @Test
    void shouldBuildBigQueryUrlFromPersistedProjectAndDataset() {
        assertEquals(
                "jdbc:bigquery://https://bigquery.googleapis.com:443;ProjectId=sample-project;DefaultDataset=analytics;OAuthType=3",
                DbTypeEnum.BIGQUERY.buildUrl("ignored-host", 1234, "sample-project",
                        "{\"bigQueryDataset\":\"analytics\"}")
        );
    }

    @Test
    void shouldBuildBigQueryServiceAccountUrlAndIgnoreReservedExtraProperties() {
        String properties = """
                {
                  "bigQueryDataset":"analytics",
                  "bigQueryAuthMode":"service-account",
                  "bigQueryServiceAccountKeyPath":"C:/keys/bigquery.json",
                  "extraParams":"Timeout=30;projectid=override;DEFAULTDATASET=override;oauthType=3;oauthpvtkeypath=override",
                  "driverProps":[
                    {"key":"UseQueryCache","value":"false"},
                    {"key":"ProjectId","value":"driver-override"}
                  ]
                }
                """;

        assertEquals(
                "jdbc:bigquery://https://bigquery.googleapis.com:443;ProjectId=sample-project;DefaultDataset=analytics;OAuthType=0;OAuthPvtKeyPath=C:/keys/bigquery.json;Timeout=30;UseQueryCache=false",
                DbTypeEnum.BIGQUERY.buildUrl("ignored-host", null, "sample-project", properties)
        );
    }

    @Test
    void shouldBuildGBase8sUrlFromConfigurableAdvancedProperties() {
        String properties = """
                {"extraParams":"INFORMIXSERVER=gbase01&DB_LOCALE=zh_CN.utf8&CLIENT_LOCALE=zh_CN.utf8"}
                """;

        assertEquals(
                "jdbc:gbasedbt-sqli://127.0.0.1:9088/magic_test:INFORMIXSERVER=gbase01;DB_LOCALE=zh_CN.utf8;CLIENT_LOCALE=zh_CN.utf8;",
                DbTypeEnum.GBASE8S.buildUrl("127.0.0.1", 9088, "magic_test", properties)
        );
    }

    @Test
    void shouldAcceptGBaseServerAliasFromDriverProperties() {
        String properties = """
                {"driverProps":[{"key":"GBASEDBTSERVER","value":"gbase01"},{"key":"IFX_LOCK_MODE_WAIT","value":"30"}]}
                """;

        assertEquals(
                "jdbc:gbasedbt-sqli://db-host:9088/testdb:GBASEDBTSERVER=gbase01;IFX_LOCK_MODE_WAIT=30;",
                DbTypeEnum.GBASE8S.buildUrl("db-host", 9088, "testdb", properties)
        );
    }

    @Test
    void shouldExposeP1DatabaseRegistrationContract() {
        record Contract(DbTypeEnum dbType, String displayName, String driverClass, String urlTemplate,
                        DbTypeEnum.SchemaStrategy strategy, DbTypeEnum.DriverFamily family) {}

        List<Contract> contracts = List.of(
                new Contract(DbTypeEnum.IOTDB, "Apache IoTDB", "org.apache.iotdb.jdbc.IoTDBDriver", "jdbc:iotdb://${host}:${port}/", DbTypeEnum.SchemaStrategy.SCHEMA_ONLY, DbTypeEnum.DriverFamily.IOTDB),
                new Contract(DbTypeEnum.REDSHIFT, "Redshift", "com.amazon.redshift.Driver", "jdbc:redshift://${host}:${port}/${database}", DbTypeEnum.SchemaStrategy.CATALOG_THEN_SCHEMA, DbTypeEnum.DriverFamily.REDSHIFT),
                new Contract(DbTypeEnum.CLOUDBERRY, "Apache Cloudberry", "org.postgresql.Driver", "jdbc:postgresql://${host}:${port}/${database}", DbTypeEnum.SchemaStrategy.CATALOG_THEN_SCHEMA, DbTypeEnum.DriverFamily.POSTGRESQL),
                new Contract(DbTypeEnum.SELECTDB, "SelectDB", "com.mysql.cj.jdbc.Driver", "jdbc:mysql://${host}:${port}/${database}?useSSL=false&serverTimezone=UTC&allowPublicKeyRetrieval=true", DbTypeEnum.SchemaStrategy.CATALOG_ONLY, DbTypeEnum.DriverFamily.MYSQL),
                new Contract(DbTypeEnum.KWDB, "KWDB", "com.kaiwudb.Driver", "jdbc:kaiwudb://${host}:${port}/${database}", DbTypeEnum.SchemaStrategy.CATALOG_THEN_SCHEMA, DbTypeEnum.DriverFamily.KWDB),
                new Contract(DbTypeEnum.GOLDENDB, "GoldenDB", "com.mysql.cj.jdbc.Driver", "jdbc:mysql://${host}:${port}/${database}?useSSL=false&serverTimezone=UTC&allowPublicKeyRetrieval=true", DbTypeEnum.SchemaStrategy.CATALOG_ONLY, DbTypeEnum.DriverFamily.MYSQL),
                new Contract(DbTypeEnum.TDSQL, "TDSQL", "com.mysql.cj.jdbc.Driver", "jdbc:mysql://${host}:${port}/${database}?useSSL=false&serverTimezone=UTC&allowPublicKeyRetrieval=true", DbTypeEnum.SchemaStrategy.CATALOG_ONLY, DbTypeEnum.DriverFamily.MYSQL),
                new Contract(DbTypeEnum.POLARDB, "PolarDB", "com.mysql.cj.jdbc.Driver", "jdbc:mysql://${host}:${port}/${database}?useSSL=false&serverTimezone=UTC&allowPublicKeyRetrieval=true", DbTypeEnum.SchemaStrategy.CATALOG_ONLY, DbTypeEnum.DriverFamily.MYSQL),
                new Contract(DbTypeEnum.GREATSQL, "GreatSQL", "com.mysql.cj.jdbc.Driver", "jdbc:mysql://${host}:${port}/${database}?useSSL=false&serverTimezone=UTC&allowPublicKeyRetrieval=true", DbTypeEnum.SchemaStrategy.CATALOG_ONLY, DbTypeEnum.DriverFamily.MYSQL),
                new Contract(DbTypeEnum.QUESTDB, "QuestDB", "org.postgresql.Driver", "jdbc:postgresql://${host}:${port}/${database}", DbTypeEnum.SchemaStrategy.CATALOG_THEN_SCHEMA, DbTypeEnum.DriverFamily.POSTGRESQL),
                new Contract(DbTypeEnum.MANTICORE, "Manticore Search", "com.mysql.cj.jdbc.Driver", "jdbc:mysql://${host}:${port}/${database}?characterEncoding=utf8&maxAllowedPacket=512000&serverTimezone=UTC", DbTypeEnum.SchemaStrategy.FLAT, DbTypeEnum.DriverFamily.MYSQL),
                new Contract(DbTypeEnum.TRINO, "Trino", "io.trino.jdbc.TrinoDriver", "jdbc:trino://${host}:${port}/${database}", DbTypeEnum.SchemaStrategy.CATALOG_THEN_SCHEMA, DbTypeEnum.DriverFamily.TRINO),
                new Contract(DbTypeEnum.SPARK, "Apache Spark", "org.apache.hive.jdbc.HiveDriver", "jdbc:hive2://${host}:${port}/${database}", DbTypeEnum.SchemaStrategy.CATALOG_ONLY, DbTypeEnum.DriverFamily.HIVE)
        );

        for (Contract contract : contracts) {
            assertEquals(contract.displayName(), contract.dbType().getDisplayName(), contract.dbType().name());
            assertEquals(contract.driverClass(), contract.dbType().getDriverClass(), contract.dbType().name());
            assertEquals(contract.urlTemplate(), contract.dbType().getUrlTemplate(), contract.dbType().name());
            assertEquals(contract.strategy(), contract.dbType().getSchemaStrategy(), contract.dbType().name());
            assertEquals(contract.family(), contract.dbType().getDriverFamily(), contract.dbType().name());
        }
        assertEquals("jdbc:redshift://redshift-host:5439/analytics", DbTypeEnum.REDSHIFT.buildUrl("redshift-host", 5439, "analytics"));
        assertEquals("com.amazon.redshift:redshift-jdbc42:2.2.7", DbTypeEnum.DriverFamily.REDSHIFT.getMavenCoords());
        assertEquals("org.apache.iotdb:iotdb-jdbc:jar:jar-with-dependencies:2.0.3", DbTypeEnum.DriverFamily.IOTDB.getMavenCoords());
        assertEquals("com.kaiwudb:kaiwudb-jdbc:2.0.4", DbTypeEnum.DriverFamily.KWDB.getMavenCoords());
        assertEquals("io.trino:trino-jdbc:483", DbTypeEnum.DriverFamily.TRINO.getMavenCoords());
    }

    @Test
    void shouldBuildIoTdbAndTrinoDatabaseSpecificUrls() {
        assertEquals(
                "jdbc:iotdb://host:6667/",
                DbTypeEnum.IOTDB.buildUrl("host", 6667, "ignored", "{\"schema\":\"root.sg\"}")
        );
        assertEquals(
                "jdbc:trino://host:8080/hive/default",
                DbTypeEnum.TRINO.buildUrl("host", 8080, "hive", "{\"schema\":\"default\"}")
        );
        assertEquals(
                "jdbc:trino://host:8080/hive",
                DbTypeEnum.TRINO.buildUrl("host", 8080, "hive")
        );
    }

    @Test
    void shouldClassifyRuntimeTransportExplicitly() {
        List<DbTypeEnum> nativeTypes = List.of(
                DbTypeEnum.MONGODB,
                DbTypeEnum.MONGODB_NATIVE,
                DbTypeEnum.REDIS,
                DbTypeEnum.KAFKA,
                DbTypeEnum.ZOOKEEPER,
                DbTypeEnum.RABBITMQ,
                DbTypeEnum.ROCKETMQ,
                DbTypeEnum.PULSAR,
                DbTypeEnum.QDRANT,
                DbTypeEnum.MILVUS,
                DbTypeEnum.WEAVIATE,
                DbTypeEnum.CHROMA
        );

        for (DbTypeEnum dbType : DbTypeEnum.values()) {
            DbTypeEnum.RuntimeKind expected = nativeTypes.contains(dbType)
                    ? DbTypeEnum.RuntimeKind.NATIVE
                    : DbTypeEnum.RuntimeKind.JDBC;
            assertEquals(expected, dbType.getRuntimeKind(), dbType.name());
            assertEquals(dbType.isNative(), dbType.isNoSql(), dbType.name());
        }

        assertTrue(DbTypeEnum.MONGODB.isNative(), "historical MongoDB alias must stay on Native routing");
        assertEquals("", DbTypeEnum.MONGODB.getDriverClass());
        assertEquals("", DbTypeEnum.MONGODB.getUrlTemplate());
        assertTrue(DbTypeEnum.MONGODB_NATIVE.isNative());
        assertEquals("MongoDB", DbTypeEnum.MONGODB_NATIVE.getDisplayName());
        assertFalse(DbTypeEnum.NEO4J.isNative(), "Neo4j uses JDBC transport");
        assertFalse(DbTypeEnum.CASSANDRA.isNative(), "Cassandra uses JDBC transport");
        assertTrue(DbTypeEnum.REDIS.isNative());
        assertTrue(DbTypeEnum.KAFKA.isNative());
    }

    @Test
    void shouldCanonicalizeEveryMongoAliasToNative() {
        for (String alias : List.of("MONGODB", "mongodb", "MongoDB", "MONGODB_NATIVE", "MongoDB Native", "MongoDB-Native", "MongoDBNative")) {
            assertEquals(DbTypeEnum.MONGODB_NATIVE, DbTypeEnum.fromName(alias), alias);
        }
    }

    @Test
    void shouldBuildOnlyJdbcUrls() {
        assertEquals("", DbTypeEnum.MONGODB.buildUrl("host", 27017, "db"));
        assertEquals("", DbTypeEnum.MONGODB_NATIVE.buildUrl("host", 27017, "db"));
        assertEquals("", DbTypeEnum.REDIS.buildUrl("host", 6379, null));
        assertEquals("", DbTypeEnum.KAFKA.buildUrl("host", 9092, null));
        assertEquals("", DbTypeEnum.ZOOKEEPER.buildUrl("host", 2181, null));
        assertEquals("", DbTypeEnum.RABBITMQ.buildUrl("host", 5672, null));
        assertEquals("", DbTypeEnum.ROCKETMQ.buildUrl("host", 9876, null));
        assertEquals("", DbTypeEnum.PULSAR.buildUrl("host", 8080, null));
        assertEquals("", DbTypeEnum.QDRANT.buildUrl("host", 6333, null));
        assertEquals("", DbTypeEnum.MILVUS.buildUrl("host", 19530, null));
        assertEquals("", DbTypeEnum.WEAVIATE.buildUrl("host", 8080, null));
        assertEquals("", DbTypeEnum.CHROMA.buildUrl("host", 8000, null));
        assertEquals("jdbc:neo4j://host:7687/neo4j",
                DbTypeEnum.NEO4J.buildUrl("host", 7687, "neo4j"));
        assertEquals("jdbc:cassandra://host:9042/keyspace",
                DbTypeEnum.CASSANDRA.buildUrl("host", 9042, "keyspace"));
    }

    @Test
    void shouldAppendCassandraLocalDatacenterForCassandraFamily() {
        String properties = "{\"localDatacenter\":\"datacenter1\"}";

        assertEquals(
                "jdbc:cassandra://host:9042/keyspace?localdatacenter=datacenter1",
                DbTypeEnum.CASSANDRA.buildUrl("host", 9042, "keyspace", properties)
        );
        assertEquals(
                "jdbc:cassandra://host:19043/system?localdatacenter=datacenter1",
                DbTypeEnum.SCYLLADB.buildUrl("host", 19043, "system", properties)
        );
        assertEquals(
                "jdbc:cassandra://host:9042/keyspace",
                DbTypeEnum.CASSANDRA.buildUrl("host", 9042, "keyspace", "{\"schema\":\"ignored\"}")
        );
    }

    @Test
    void shouldExposeModernGraphJdbcContractsAndBuildUrls() {
        assertEquals("org.neo4j.jdbc.Neo4jDriver", DbTypeEnum.NEO4J.getDriverClass());
        assertEquals("jdbc:neo4j://host:7687/neo4j",
                DbTypeEnum.NEO4J.buildUrl("host", 7687, "neo4j"));
        assertEquals(DbTypeEnum.DriverFamily.NEO4J, DbTypeEnum.NEO4J.getDriverFamily());
        assertEquals("org.neo4j:neo4j-jdbc-full-bundle:6.14.0",
                DbTypeEnum.DriverFamily.NEO4J.getMavenCoords());

        assertEquals("com.orientechnologies.orient.jdbc.OrientJdbcDriver",
                DbTypeEnum.ORIENTDB.getDriverClass());
        assertEquals("jdbc:orient:remote:host:2424/demodb",
                DbTypeEnum.ORIENTDB.buildUrl("host", 2424, "demodb"));
        assertEquals(DbTypeEnum.DriverFamily.ORIENTDB, DbTypeEnum.ORIENTDB.getDriverFamily());
        assertEquals("com.orientechnologies:orientdb-jdbc:3.2.55",
                DbTypeEnum.DriverFamily.ORIENTDB.getMavenCoords());
    }

    @Test
    void getSupportedTypesExposesOnlyCanonicalMongoTransport() {
        List<DbTypeEnum> types = DbTypeEnum.getSupportedTypes();
        assertEquals(99, DbTypeEnum.values().length);
        assertEquals(98, types.size());
        assertFalse(types.contains(DbTypeEnum.MONGODB));
        assertTrue(types.contains(DbTypeEnum.MONGODB_NATIVE));
    }

    @Test
    void getSupportedTypesContainsExpectedEntries() {
        List<DbTypeEnum> types = DbTypeEnum.getSupportedTypes();
        assertTrue(types.contains(DbTypeEnum.MYSQL));
        assertTrue(types.contains(DbTypeEnum.POSTGRESQL));
        assertTrue(types.contains(DbTypeEnum.GREENPLUM));
        assertTrue(types.contains(DbTypeEnum.DUCKDB));
        assertTrue(types.contains(DbTypeEnum.CLICKHOUSE));
        assertFalse(types.contains(DbTypeEnum.MONGODB));
        assertTrue(types.contains(DbTypeEnum.MONGODB_NATIVE));
        assertTrue(types.contains(DbTypeEnum.NEO4J));
        assertTrue(types.contains(DbTypeEnum.ORIENTDB));
    }
}
