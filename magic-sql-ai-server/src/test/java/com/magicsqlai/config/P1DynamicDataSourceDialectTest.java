package com.magicsqlai.config;

import com.magicsqlai.common.BusinessException;
import com.magicsqlai.entity.DataSource;
import com.magicsqlai.enums.DbTypeEnum;
import org.junit.jupiter.api.Test;

import java.util.List;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;

class P1DynamicDataSourceDialectTest {

    @Test
    void appliesVendorSslSyntaxAndRejectsUnsupportedQuestDbSsl() {
        record Case(DbTypeEnum type, String url, String expected) {}
        String ssl = "{\"ssl\":true,\"sslSkipVerify\":true}";
        List<Case> cases = List.of(
                new Case(DbTypeEnum.IOTDB, "jdbc:iotdb://h:6667/root.sg", "jdbc:iotdb://h:6667/root.sg?useSSL=true"),
                new Case(DbTypeEnum.CLOUDBERRY, "jdbc:postgresql://h:5432/postgres?ssl=false", "jdbc:postgresql://h:5432/postgres?ssl=true&sslfactory=org.postgresql.ssl.NonValidatingFactory"),
                new Case(DbTypeEnum.SELECTDB, "jdbc:mysql://h:9030/default?useSSL=false", "jdbc:mysql://h:9030/default?useSSL=true&verifyServerCertificate=false"),
                new Case(DbTypeEnum.KWDB, "jdbc:kaiwudb://h:26257/defaultdb", "jdbc:kaiwudb://h:26257/defaultdb?ssl=true"),
                new Case(DbTypeEnum.GOLDENDB, "jdbc:mysql://h:3306/mysql", "jdbc:mysql://h:3306/mysql?useSSL=true&verifyServerCertificate=false"),
                new Case(DbTypeEnum.TDSQL, "jdbc:mysql://h:3306/mysql", "jdbc:mysql://h:3306/mysql?useSSL=true&verifyServerCertificate=false"),
                new Case(DbTypeEnum.POLARDB, "jdbc:mysql://h:3306/mysql", "jdbc:mysql://h:3306/mysql?useSSL=true&verifyServerCertificate=false"),
                new Case(DbTypeEnum.GREATSQL, "jdbc:mysql://h:3306/mysql", "jdbc:mysql://h:3306/mysql?useSSL=true&verifyServerCertificate=false"),
                new Case(DbTypeEnum.MANTICORE, "jdbc:mysql://h:9306?characterEncoding=utf8", "jdbc:mysql://h:9306?characterEncoding=utf8&useSSL=true&verifyServerCertificate=false"),
                new Case(DbTypeEnum.TRINO, "jdbc:trino://h:8080/hive/default", "jdbc:trino://h:8080/hive/default?SSL=true&SSLVerification=NONE"),
                new Case(DbTypeEnum.SPARK, "jdbc:hive2://h:10000/default;ssl=false?transportMode=http", "jdbc:hive2://h:10000/default;ssl=true?transportMode=http"),
                new Case(DbTypeEnum.HIVE, "jdbc:hive2://h:10000/default?transportMode=http", "jdbc:hive2://h:10000/default;ssl=true?transportMode=http"),
                new Case(DbTypeEnum.NEO4J, "jdbc:neo4j://h:7687/neo4j", "jdbc:neo4j://h:7687/neo4j?sslMode=require")
        );

        for (Case item : cases) {
            assertEquals(item.expected(), DynamicDataSource.appendSslParams(item.url(), item.type(), ssl), item.type().name());
        }
        assertEquals("RETURN 1", DynamicDataSource.getValidationQuery(DbTypeEnum.NEO4J));
        assertEquals("SELECT 1", DynamicDataSource.getValidationQuery(DbTypeEnum.ORIENTDB));

        BusinessException error = assertThrows(BusinessException.class, () ->
                DynamicDataSource.appendSslParams("jdbc:postgresql://h:8812/qdb", DbTypeEnum.QUESTDB, ssl));
        assertTrue(error.getMessage().contains("QuestDB"));
    }

    @Test
    void legacyTemplateSslRemainsAppliedWhileCustomLegacyUrlStaysUntouched() throws Exception {
        DataSource config = config(
                DbTypeEnum.POSTGRESQL, "demo", "{\"ssl\":true,\"sslSkipVerify\":true}");
        config.setHost("postgres.example");
        config.setPort(5432);

        assertEquals("jdbc:postgresql://postgres.example:5432/demo?ssl=true"
                        + "&sslfactory=org.postgresql.ssl.NonValidatingFactory",
                DynamicDataSource.resolveJdbcUrl(config, DbTypeEnum.POSTGRESQL));

        config.setUrl("jdbc:postgresql://custom.example:5432/demo?sslmode=require");
        assertEquals("jdbc:postgresql://custom.example:5432/demo?sslmode=require",
                DynamicDataSource.resolveJdbcUrl(config, DbTypeEnum.POSTGRESQL));
    }

    @Test
    void customTrinoUrlPersistsCatalogAndSchemaBeforeApplyingSsl() throws Exception {
        DataSource config = config(DbTypeEnum.TRINO, "hive", "{\"schema\":\"default\",\"ssl\":true}");
        config.setUrl("jdbc:trino://trino.example:8080/hive");

        assertEquals("jdbc:trino://trino.example:8080/hive/default?SSL=true",
                DynamicDataSource.resolveJdbcUrl(config, DbTypeEnum.TRINO));
    }

    @Test
    void rebuiltTrinoUrlKeepsConfiguredSchemaAndCatalogComparisonUsesFirstPathSegment() throws Exception {
        DataSource config = config(DbTypeEnum.TRINO, "hive", "{\"schema\":\"default\"}");
        config.setHost("trino.example");
        config.setPort(8080);

        assertEquals("jdbc:trino://trino.example:8080/hive/default",
                DynamicDataSource.resolveJdbcUrl(config, DbTypeEnum.TRINO));

        config.setUrl("jdbc:trino://trino.example:8080/hive/default");
        assertTrue(DynamicDataSource.urlTargetsDatabase(config, "hive"));
        assertFalse(DynamicDataSource.urlTargetsDatabase(config, "iceberg"));
    }

    @Test
    void cloudberryPersistsSavedSchemaThroughPgJdbcCurrentSchema() {
        assertEquals("jdbc:postgresql://h:5432/postgres?currentSchema=analytics",
                DynamicDataSource.appendSslParams(
                        "jdbc:postgresql://h:5432/postgres",
                        DbTypeEnum.CLOUDBERRY,
                        "{\"schema\":\"analytics\",\"ssl\":false}"));
    }

    @Test
    void onlySparkUsesConnectionInitWhileIotdbAndTrinoStayUrlBound() {
        DataSource iotdb = config(DbTypeEnum.IOTDB, "root.factory", null);
        DataSource trino = config(DbTypeEnum.TRINO, "hive", "{\"schema\":\"default\"}");
        DataSource spark = config(DbTypeEnum.SPARK, "default", null);
        DataSource cloudberry = config(DbTypeEnum.CLOUDBERRY, "postgres", "{\"schema\":\"analytics\"}");

        assertTrue(DynamicDataSource.normalizeTargetDatabase(iotdb, "root.other") == null);
        assertTrue(DynamicDataSource.buildConnectionInitSqls(iotdb, DbTypeEnum.IOTDB).isEmpty());
        assertTrue(DynamicDataSource.buildConnectionInitSqls(trino, DbTypeEnum.TRINO).isEmpty());
        assertTrue(DynamicDataSource.buildConnectionInitSqls(cloudberry, DbTypeEnum.CLOUDBERRY).isEmpty());
        assertEquals(List.of("USE `default`"), DynamicDataSource.buildConnectionInitSqls(spark, DbTypeEnum.SPARK));
    }

    private static DataSource config(DbTypeEnum type, String database, String properties) {
        DataSource config = new DataSource();
        config.setDbType(type.name());
        config.setDatabaseName(database);
        config.setProperties(properties);
        return config;
    }
}
