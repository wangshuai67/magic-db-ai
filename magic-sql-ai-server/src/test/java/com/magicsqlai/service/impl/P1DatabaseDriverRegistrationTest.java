package com.magicsqlai.service.impl;

import com.magicsqlai.dto.DriverDTO;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.Arguments;
import org.junit.jupiter.params.provider.MethodSource;

import java.lang.reflect.Method;
import java.util.stream.Stream;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;

class P1DatabaseDriverRegistrationTest {

    @ParameterizedTest(name = "{0} exposes approved built-in driver defaults")
    @MethodSource("driverContracts")
    void shouldExposeApprovedBuiltinDriverDefaults(
            String key,
            String displayName,
            String driverClass,
            String sampleUrl,
            int defaultPort,
            String defaultDatabase,
            String defaultUser,
            String category,
            String providerId,
            String mavenCoords
    ) throws Exception {
        DriverDTO driver = defaultDriver(key);

        assertEquals(key, driver.getId());
        assertEquals(displayName, driver.getName());
        assertEquals(driverClass, driver.getDriverClass());
        assertEquals(sampleUrl, driver.getSampleUrl());
        assertEquals(defaultPort, driver.getDefaultPort());
        assertEquals(defaultDatabase, driver.getDefaultDatabase());
        assertEquals(defaultUser, driver.getDefaultUser());
        assertEquals(category, driver.getCategory());
        assertEquals(providerId, driver.getProviderId());
        assertFalse(driver.getCustom());
        assertFalse(driver.getDisabled());
        assertEquals(1, driver.getLibraries().size());
        assertEquals("maven", driver.getLibraries().get(0).getType());
        assertEquals(mavenCoords, driver.getLibraries().get(0).getMavenCoords());
    }

    @Test
    void graphDriversExposeDescriptionsAndOfficialDocumentation() throws Exception {
        DriverDTO neo4j = defaultDriver("neo4j");
        assertEquals("Neo4j 官方 JDBC 图数据库驱动", neo4j.getDescription());
        assertEquals("https://neo4j.com/docs/jdbc-manual/current/", neo4j.getWebUrl());

        DriverDTO orientdb = defaultDriver("orientdb");
        assertEquals("OrientDB JDBC 多模型图数据库驱动", orientdb.getDescription());
        assertEquals("https://orientdb.dev/docs/3.2.x/jdbc-driver/", orientdb.getWebUrl());
    }

    private DriverDTO defaultDriver(String key) throws Exception {
        DriverCenterServiceImpl service = new DriverCenterServiceImpl(null, null, null, null, null, null);
        Method method = DriverCenterServiceImpl.class.getDeclaredMethod("defaultDriver", String.class);
        method.setAccessible(true);
        return (DriverDTO) method.invoke(service, key);
    }

    private static Stream<Arguments> driverContracts() {
        return Stream.of(
                Arguments.of("iotdb", "Apache IoTDB", "org.apache.iotdb.jdbc.IoTDBDriver", "jdbc:iotdb://${host}:${port}/", 6667, "", "root", "timeseries", "generic", "org.apache.iotdb:iotdb-jdbc:jar:jar-with-dependencies:2.0.3"),
                Arguments.of("cloudberry", "Apache Cloudberry", "org.postgresql.Driver", "jdbc:postgresql://${host}:${port}/${database}", 5432, "postgres", "gpadmin", "analytic", "postgresql", "org.postgresql:postgresql:42.6.2"),
                Arguments.of("selectdb", "SelectDB", "com.mysql.cj.jdbc.Driver", "jdbc:mysql://${host}:${port}/${database}?useSSL=false&serverTimezone=UTC&allowPublicKeyRetrieval=true", 9030, "default", "admin", "analytic", "mysql", "com.mysql:mysql-connector-j:8.3.0"),
                Arguments.of("kwdb", "KWDB", "com.kaiwudb.Driver", "jdbc:kaiwudb://${host}:${port}/${database}", 26257, "defaultdb", "root", "timeseries", "generic", "com.kaiwudb:kaiwudb-jdbc:2.0.4"),
                Arguments.of("goldendb", "GoldenDB", "com.mysql.cj.jdbc.Driver", "jdbc:mysql://${host}:${port}/${database}?useSSL=false&serverTimezone=UTC&allowPublicKeyRetrieval=true", 3306, "mysql", "root", "sql", "mysql", "com.mysql:mysql-connector-j:8.3.0"),
                Arguments.of("tdsql", "TDSQL", "com.mysql.cj.jdbc.Driver", "jdbc:mysql://${host}:${port}/${database}?useSSL=false&serverTimezone=UTC&allowPublicKeyRetrieval=true", 3306, "mysql", "root", "sql", "mysql", "com.mysql:mysql-connector-j:8.3.0"),
                Arguments.of("polardb", "PolarDB", "com.mysql.cj.jdbc.Driver", "jdbc:mysql://${host}:${port}/${database}?useSSL=false&serverTimezone=UTC&allowPublicKeyRetrieval=true", 3306, "mysql", "root", "sql", "mysql", "com.mysql:mysql-connector-j:8.3.0"),
                Arguments.of("greatsql", "GreatSQL", "com.mysql.cj.jdbc.Driver", "jdbc:mysql://${host}:${port}/${database}?useSSL=false&serverTimezone=UTC&allowPublicKeyRetrieval=true", 3306, "mysql", "root", "sql", "mysql", "com.mysql:mysql-connector-j:8.3.0"),
                Arguments.of("questdb", "QuestDB", "org.postgresql.Driver", "jdbc:postgresql://${host}:${port}/${database}", 8812, "qdb", "admin", "timeseries", "postgresql", "org.postgresql:postgresql:42.6.2"),
                Arguments.of("manticore", "Manticore Search", "com.mysql.cj.jdbc.Driver", "jdbc:mysql://${host}:${port}/${database}?characterEncoding=utf8&maxAllowedPacket=512000&serverTimezone=UTC", 9306, "", "", "nosql", "mysql", "com.mysql:mysql-connector-j:8.3.0"),
                Arguments.of("trino", "Trino", "io.trino.jdbc.TrinoDriver", "jdbc:trino://${host}:${port}/${database}", 8080, "hive", "trino", "analytic", "generic", "io.trino:trino-jdbc:483"),
                Arguments.of("spark", "Apache Spark", "org.apache.hive.jdbc.HiveDriver", "jdbc:hive2://${host}:${port}/${database}", 10000, "default", "hive", "analytic", "generic", "org.apache.hive:hive-jdbc:jar:standalone:4.1.0"),
                Arguments.of("neo4j", "Neo4j", "org.neo4j.jdbc.Neo4jDriver", "jdbc:neo4j://${host}:${port}/${database}", 7687, "neo4j", "neo4j", "graph", "generic", "org.neo4j:neo4j-jdbc-full-bundle:6.14.0"),
                Arguments.of("orientdb", "OrientDB", "com.orientechnologies.orient.jdbc.OrientJdbcDriver", "jdbc:orient:remote:${host}:${port}/${database}", 2424, "demodb", "admin", "graph", "generic", "com.orientechnologies:orientdb-jdbc:3.2.55")
        );
    }
}
