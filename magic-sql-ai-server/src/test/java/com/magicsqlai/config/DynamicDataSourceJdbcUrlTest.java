package com.magicsqlai.config;

import com.magicsqlai.enums.DbTypeEnum;
import org.junit.jupiter.api.Test;

import static org.junit.jupiter.api.Assertions.assertEquals;

class DynamicDataSourceJdbcUrlTest {

    @Test
    void addsAllowPublicKeyRetrievalToPlainMysqlUrl() {
        assertEquals(
                "jdbc:mysql://127.0.0.1:3306/demo?allowPublicKeyRetrieval=true",
                DynamicDataSource.normalizeJdbcUrl(
                        "jdbc:mysql://127.0.0.1:3306/demo",
                        DbTypeEnum.MYSQL
                )
        );
    }

    @Test
    void appendsAllowPublicKeyRetrievalToExistingMysqlQuery() {
        assertEquals(
                "jdbc:mysql://127.0.0.1:3306/demo?useSSL=false&allowPublicKeyRetrieval=true",
                DynamicDataSource.normalizeJdbcUrl(
                        "jdbc:mysql://127.0.0.1:3306/demo?useSSL=false",
                        DbTypeEnum.MYSQL
                )
        );
    }

    @Test
    void preservesExplicitMysqlSettingCaseInsensitively() {
        assertEquals(
                "jdbc:mysql://127.0.0.1:3306/demo?ALLOWPUBLICKEYRETRIEVAL=false",
                DynamicDataSource.normalizeJdbcUrl(
                        "jdbc:mysql://127.0.0.1:3306/demo?ALLOWPUBLICKEYRETRIEVAL=false",
                        DbTypeEnum.MYSQL
                )
        );
    }

    @Test
    void supportsMysqlCompatibleDatabaseUsingMysqlConnector() {
        assertEquals(
                "jdbc:mysql://127.0.0.1:9030/demo?allowPublicKeyRetrieval=true",
                DynamicDataSource.normalizeJdbcUrl(
                        "jdbc:mysql://127.0.0.1:9030/demo",
                        DbTypeEnum.DORIS
                )
        );
    }

    @Test
    void leavesNonMysqlConnectorUrlsUnchanged() {
        assertEquals(
                "jdbc:mariadb://127.0.0.1:3306/demo",
                DynamicDataSource.normalizeJdbcUrl(
                        "jdbc:mariadb://127.0.0.1:3306/demo",
                        DbTypeEnum.MARIADB
                )
        );
        assertEquals(
                "jdbc:postgresql://127.0.0.1:5432/demo",
                DynamicDataSource.normalizeJdbcUrl(
                        "jdbc:postgresql://127.0.0.1:5432/demo",
                        DbTypeEnum.POSTGRESQL
                )
        );
    }
}
