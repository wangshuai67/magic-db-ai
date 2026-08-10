package com.magicsqlai.config;

import com.magicsqlai.entity.DataSource;
import org.junit.jupiter.api.Test;

import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertTrue;

/**
 * 覆盖 urlTargetsDatabase：判断配置的 JDBC URL 是否已经指向目标库。
 *
 * 回归背景：数据源存的 URL 形如 jdbc:mysql://host:33065?useSSL=false（没有 /db 路径段），
 * 而 databaseName 与请求库相同，旧逻辑因此跳过 URL 重建，连接落到"未选择库"，
 * SELECT DATABASE() 返回 null，SHOW TABLES 报 No database selected。
 */
class DynamicDataSourceUrlDatabaseTest {

    @Test
    void detectsMissingDatabasePathWithQueryParams() {
        DataSource ds = dataSource("MySQL", "shop", "jdbc:mysql://116.196.84.21:33065?useSSL=false&serverTimezone=UTC");

        assertFalse(DynamicDataSource.urlTargetsDatabase(ds, "shop"));
    }

    @Test
    void detectsMissingDatabasePathWithoutQueryParams() {
        DataSource ds = dataSource("MySQL", "shop", "jdbc:mysql://localhost:3306");

        assertFalse(DynamicDataSource.urlTargetsDatabase(ds, "shop"));
    }

    @Test
    void detectsTrailingSlashWithoutDatabase() {
        DataSource ds = dataSource("MySQL", "shop", "jdbc:mysql://localhost:3306/");

        assertFalse(DynamicDataSource.urlTargetsDatabase(ds, "shop"));
    }

    @Test
    void acceptsMatchingDatabasePath() {
        DataSource ds = dataSource("MySQL", "shop", "jdbc:mysql://localhost:3306/shop?useSSL=false");

        assertTrue(DynamicDataSource.urlTargetsDatabase(ds, "shop"));
    }

    @Test
    void matchesDatabasePathCaseInsensitively() {
        DataSource ds = dataSource("MySQL", "Shop", "jdbc:mysql://localhost:3306/Shop");

        assertTrue(DynamicDataSource.urlTargetsDatabase(ds, "shop"));
    }

    @Test
    void detectsDifferentDatabaseInPath() {
        DataSource ds = dataSource("MySQL", "shop", "jdbc:mysql://localhost:3306/other");

        assertFalse(DynamicDataSource.urlTargetsDatabase(ds, "shop"));
    }

    @Test
    void treatsBlankUrlAsAlreadyTargeted() {
        // URL 为空时由 buildUrl 现拼，天然带上 databaseName
        assertTrue(DynamicDataSource.urlTargetsDatabase(dataSource("MySQL", "shop", null), "shop"));
        assertTrue(DynamicDataSource.urlTargetsDatabase(dataSource("MySQL", "shop", "   "), "shop"));
    }

    @Test
    void keepsLegacyBehaviorForSqlServerSemicolonForm() {
        // SQLServer 的库放在 ;databaseName= 上，无法用路径段判断，保守视为已指向
        DataSource ds = dataSource("SQLServer", "testdb", "jdbc:sqlserver://localhost:1433;databaseName=testdb;encrypt=false");

        assertTrue(DynamicDataSource.urlTargetsDatabase(ds, "testdb"));
    }

    @Test
    void keepsLegacyBehaviorForOracleThinForm() {
        // Oracle thin URL 没有 // 之后的路径段语义，保守视为已指向
        DataSource ds = dataSource("Oracle", "ORCL", "jdbc:oracle:thin:@//localhost:1521/ORCL");

        assertTrue(DynamicDataSource.urlTargetsDatabase(ds, "ORCL"));
    }

    @Test
    void keepsLegacyBehaviorForUrlWithoutAuthority() {
        DataSource ds = dataSource("SQLite", null, "jdbc:sqlite:./tests/data/test.db");

        assertTrue(DynamicDataSource.urlTargetsDatabase(ds, "main"));
    }

    private static DataSource dataSource(String dbType, String databaseName, String url) {
        DataSource ds = new DataSource();
        ds.setDbType(dbType);
        ds.setDatabaseName(databaseName);
        ds.setUrl(url);
        return ds;
    }
}
