package com.magicsqlai.config;

import com.magicsqlai.entity.DataSource;
import org.junit.jupiter.api.Test;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertNull;

class DynamicDataSourceTargetDatabaseTest {

    @Test
    void ignoresH2CatalogForFileConnection() {
        DataSource dataSource = dataSource("H2", "test-h2", "jdbc:h2:file:./tests/data/test-h2");

        assertNull(DynamicDataSource.normalizeTargetDatabase(dataSource, "TEST-H2"));
    }

    @Test
    void ignoresH2CatalogForMemoryConnection() {
        DataSource dataSource = dataSource("H2", "test-h2", "jdbc:h2:mem:test-h2");

        assertNull(DynamicDataSource.normalizeTargetDatabase(dataSource, "TEST-H2"));
    }

    @Test
    void ignoresH2CatalogForTcpConnection() {
        DataSource dataSource = dataSource("H2", "test-h2", "jdbc:h2:tcp://localhost:9092/./test-h2");

        assertNull(DynamicDataSource.normalizeTargetDatabase(dataSource, "TEST-H2"));
    }

    @Test
    void preservesTargetDatabaseForServerDatabases() {
        DataSource dataSource = dataSource("MySQL", "app", "jdbc:mysql://localhost:3306/app");

        assertEquals("analytics", DynamicDataSource.normalizeTargetDatabase(dataSource, "analytics"));
    }

    @Test
    void ignoresPseudoDatabaseForFlatFileDatabases() {
        DataSource dataSource = dataSource("SQLite", null, "jdbc:sqlite:./tests/data/test.db");

        assertNull(DynamicDataSource.normalizeTargetDatabase(dataSource, "main"));
    }

    /**
     * Oracle 的 databaseName 是 SID/服务名，而库节点传下来的 targetDatabase 是 schema
     * （SCHEMA_ONLY 方言的 getDatabases() 返回 schema 列表）。拿 schema 重建 URL 会拼出
     * jdbc:oracle:thin:@host:1521:MAGIC_TEST 指向不存在的实例，备份任务就是这么挂的。
     */
    @Test
    void ignoresSchemaAsDatabaseForOracle() {
        DataSource dataSource = dataSource("Oracle", "XE", "jdbc:oracle:thin:@//localhost:1521/XE");

        assertNull(DynamicDataSource.normalizeTargetDatabase(dataSource, "MAGIC_TEST"));
    }

    @Test
    void ignoresSchemaAsDatabaseForOracleWhenUrlIsBuiltFromTemplate() {
        DataSource dataSource = dataSource("Oracle", "XE", null);

        assertNull(DynamicDataSource.normalizeTargetDatabase(dataSource, "MAGIC_TEST"));
    }

    /** 同为 SCHEMA_ONLY 的国产/其他方言走同一分支，避免只修 Oracle 一家。 */
    @Test
    void ignoresSchemaAsDatabaseForOtherSchemaOnlyDialects() {
        assertNull(DynamicDataSource.normalizeTargetDatabase(
                dataSource("DM", "DAMENG", "jdbc:dm://localhost:5236/DAMENG"), "SYSDBA"));
        assertNull(DynamicDataSource.normalizeTargetDatabase(
                dataSource("Informix", "sysmaster", null), "MAGIC_TEST"));
    }

    /**
     * CATALOG_THEN_SCHEMA（PG/SQLServer）确实有库这一层，库名必须继续透传，
     * 否则数据同步 / 对比这些跨库工具会全部连到默认库。
     */
    @Test
    void preservesTargetDatabaseForCatalogThenSchemaDialects() {
        assertEquals("reporting", DynamicDataSource.normalizeTargetDatabase(
                dataSource("PostgreSQL", "postgres", "jdbc:postgresql://localhost:5432/postgres"), "reporting"));
        assertEquals("testdb", DynamicDataSource.normalizeTargetDatabase(
                dataSource("SQLServer", "master", null), "testdb"));
    }

    private static DataSource dataSource(String dbType, String databaseName, String url) {
        DataSource dataSource = new DataSource();
        dataSource.setDbType(dbType);
        dataSource.setDatabaseName(databaseName);
        dataSource.setUrl(url);
        return dataSource;
    }
}
