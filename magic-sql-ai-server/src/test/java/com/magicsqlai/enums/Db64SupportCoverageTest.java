package com.magicsqlai.enums;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.magicsqlai.capability.DatabaseCapabilityDto;
import com.magicsqlai.capability.DatabaseCapabilityManifest;
import com.magicsqlai.driver.DriverKeyPolicy;
import com.magicsqlai.driver.registry.DriverRegistryService;
import org.junit.jupiter.api.Test;
import org.springframework.core.io.ClassPathResource;

import java.util.EnumSet;
import java.util.LinkedHashSet;
import java.util.Locale;
import java.util.Set;
import java.util.TreeSet;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertNotNull;
import static org.junit.jupiter.api.Assertions.assertTrue;

/**
 * Guards the three-way agreement between DbTypeEnum, the capability manifest, and the driver
 * registry. A type added to only one of them previously shipped a backend that failed at class
 * initialization, so every registry is asserted here rather than trusting the startup check.
 */
class Db64SupportCoverageTest {

    /** H2 is application-classpath only; MONGODB is a hidden compatibility alias. */
    private static final Set<DbTypeEnum> DRIVER_REGISTRY_EXEMPT = EnumSet.of(
            DbTypeEnum.H2, DbTypeEnum.MONGODB);

    /**
     * The registry is a curation layer, not a full catalog: it only carries drivers the app
     * bundles or mirrors with locked hashes. Every other type still reaches Driver Center through
     * its DriverFamily Maven coordinates, so full registry coverage is deliberately not required.
     */
    private static final Set<DbTypeEnum> REGISTRY_MANAGED = EnumSet.of(
            DbTypeEnum.MYSQL, DbTypeEnum.DORIS, DbTypeEnum.STARROCKS, DbTypeEnum.OCEANBASE,
            DbTypeEnum.TIDB, DbTypeEnum.SELECTDB, DbTypeEnum.GOLDENDB, DbTypeEnum.TDSQL,
            DbTypeEnum.POLARDB, DbTypeEnum.GREATSQL, DbTypeEnum.MANTICORE, DbTypeEnum.SINGLESTORE,
            DbTypeEnum.POSTGRESQL, DbTypeEnum.GREENPLUM, DbTypeEnum.OPENGAUSS, DbTypeEnum.GAUSSDB,
            DbTypeEnum.SUNDB, DbTypeEnum.COCKROACHDB, DbTypeEnum.CLOUDBERRY, DbTypeEnum.QUESTDB,
            DbTypeEnum.YUGABYTEDB, DbTypeEnum.ALLOYDB,
            DbTypeEnum.SQLSERVER, DbTypeEnum.ORACLE, DbTypeEnum.OCEANBASE_ORACLE,
            DbTypeEnum.MARIADB, DbTypeEnum.SQLITE, DbTypeEnum.CLICKHOUSE, DbTypeEnum.TDENGINE,
            DbTypeEnum.MONGODB_NATIVE, DbTypeEnum.REDIS, DbTypeEnum.KAFKA,
            DbTypeEnum.IOTDB, DbTypeEnum.KWDB, DbTypeEnum.TRINO, DbTypeEnum.SPARK,
            DbTypeEnum.SNOWFLAKE, DbTypeEnum.FIREBIRD, DbTypeEnum.SYBASE, DbTypeEnum.SAP_HANA,
            DbTypeEnum.VERTICA, DbTypeEnum.TERADATA, DbTypeEnum.EXASOL,
            DbTypeEnum.HIGHGO, DbTypeEnum.VASTBASE,
            DbTypeEnum.NEO4J, DbTypeEnum.ORIENTDB,
            DbTypeEnum.CASSANDRA, DbTypeEnum.DATABEND, DbTypeEnum.DATABRICKS, DbTypeEnum.YASHANDB,
            DbTypeEnum.IRIS, DbTypeEnum.ACCESS, DbTypeEnum.ATHENA,
            DbTypeEnum.DUCKDB, DbTypeEnum.DB2, DbTypeEnum.INFORMIX,
            DbTypeEnum.PRESTO, DbTypeEnum.APACHE_KYLIN, DbTypeEnum.REDSHIFT, DbTypeEnum.DM,
            DbTypeEnum.KINGBASE, DbTypeEnum.KINGBASE_ES, DbTypeEnum.GBASE8S, DbTypeEnum.XUGUDB,
            DbTypeEnum.BIGQUERY, DbTypeEnum.ELASTICSEARCH, DbTypeEnum.GBASE8A,
            DbTypeEnum.ZOOKEEPER, DbTypeEnum.RABBITMQ, DbTypeEnum.ROCKETMQ, DbTypeEnum.PULSAR,
            DbTypeEnum.QDRANT, DbTypeEnum.MILVUS, DbTypeEnum.WEAVIATE, DbTypeEnum.CHROMA);

    @Test
    void capabilityManifestCoversEveryDbType() {
        Set<String> manifestTypes = new TreeSet<>();
        for (DatabaseCapabilityDto capability : DatabaseCapabilityManifest.all()) {
            manifestTypes.add(capability.databaseType());
        }

        Set<String> supportedTypes = new TreeSet<>();
        for (DbTypeEnum dbType : DbTypeEnum.getSupportedTypes()) {
            supportedTypes.add(dbType.name());
        }

        assertEquals(supportedTypes, manifestTypes);
    }

    @Test
    void driverRegistryResolvesEveryDbTypeExceptDocumentedExemptions() {
        DriverRegistryService service = new DriverRegistryService(new ObjectMapper());

        Set<String> unresolved = new LinkedHashSet<>();
        for (DbTypeEnum dbType : REGISTRY_MANAGED) {
            if (DRIVER_REGISTRY_EXEMPT.contains(dbType)) {
                continue;
            }
            if (service.findDriver(dbType.name()).isEmpty()) {
                unresolved.add(dbType.name());
            }
        }

        assertEquals(Set.of(), unresolved, "every registry-managed DbTypeEnum needs a driver contract");
    }

    /**
     * A type left out of REGISTRY_MANAGED must still be installable through its DriverFamily
     * coordinates, otherwise Driver Center shows it with no way to obtain a jar. The exceptions
     * are vendors that publish no public Maven artifact at all — those legitimately require a
     * local JAR upload, and Driver Center renders their library with status "missing".
     */
    @Test
    void typesOutsideTheRegistryStillCarryMavenCoordinates() {
        Set<DbTypeEnum> manualUploadOnly = EnumSet.noneOf(DbTypeEnum.class);

        for (DbTypeEnum dbType : DbTypeEnum.values()) {
            if (REGISTRY_MANAGED.contains(dbType) || DRIVER_REGISTRY_EXEMPT.contains(dbType)) {
                continue;
            }
            boolean hasCoordinates = !dbType.getDriverFamily().getMavenCoords().isBlank();
            if (manualUploadOnly.contains(dbType)) {
                assertTrue(!hasCoordinates,
                        dbType.name() + " now publishes Maven coordinates; drop it from manualUploadOnly");
                continue;
            }
            assertTrue(hasCoordinates,
                    dbType.name() + " is neither registry-managed nor resolvable from Maven coordinates");
        }
    }

    @Test
    void registryDriverClassMatchesEnumForDedicatedDrivers() {
        DriverRegistryService service = new DriverRegistryService(new ObjectMapper());

        for (DbTypeEnum dbType : DbTypeEnum.values()) {
            if (DRIVER_REGISTRY_EXEMPT.contains(dbType)) {
                continue;
            }
            service.findDriver(dbType.name()).ifPresent(driver -> {
                if (!"JDBC".equals(driver.runtimeKind())) {
                    return;
                }
                assertEquals(dbType.getDriverClass(), driver.driverClass(),
                        dbType.name() + " driver class must match the registry contract");
            });
        }
    }

    @Test
    void everyJdbcTypeDeclaresADriverClassAndUrlTemplate() {
        for (DbTypeEnum dbType : DbTypeEnum.values()) {
            if (dbType.isNoSql()) {
                continue;
            }
            assertTrue(dbType.getDriverClass() != null && !dbType.getDriverClass().isBlank(),
                    dbType.name() + " needs a driver class");
            assertTrue(dbType.getUrlTemplate().startsWith("jdbc:"),
                    dbType.name() + " needs a jdbc: URL template");
        }
    }

    @Test
    void driverCenterCatalogKeysStayResolvable() {
        for (DbTypeEnum dbType : DbTypeEnum.values()) {
            String key = dbType.name().toLowerCase(Locale.ROOT).replace('_', '-');
            assertTrue(key.matches("^[a-z0-9][a-z0-9-]*$"),
                    dbType.name() + " produces an invalid Driver Center key: " + key);
        }
        // H2 is served from the application classpath and is deliberately absent from the catalog.
        assertTrue(DriverKeyPolicy.isApplicationClasspathOnly("h2"));
    }

    @Test
    void curatedAndBundledFamiliesCoverEveryRegisteredDbType() throws Exception {
        JsonNode registry = new ObjectMapper().readTree(new ClassPathResource(
                "driver-registry/driver-registry-v1.json").getInputStream());

        Set<String> registryDbTypes = new TreeSet<>();
        for (JsonNode driver : registry.path("drivers")) {
            for (JsonNode dbType : driver.path("dbTypes")) {
                registryDbTypes.add(dbType.asText());
            }
        }

        for (DbTypeEnum dbType : REGISTRY_MANAGED) {
            if (DRIVER_REGISTRY_EXEMPT.contains(dbType)) {
                continue;
            }
            assertTrue(registryDbTypes.contains(dbType.name()),
                    dbType.name() + " is missing from driver-registry-v1.json dbTypes");
        }

        // Guard the reverse direction too: a registry dbType with no enum entry is dead config.
        Set<String> enumNames = new TreeSet<>();
        for (DbTypeEnum dbType : DbTypeEnum.values()) {
            enumNames.add(dbType.name());
        }
        for (String registryDbType : registryDbTypes) {
            assertTrue(enumNames.contains(registryDbType),
                    registryDbType + " appears in the registry but has no DbTypeEnum entry");
        }
    }

    /**
     * With no database selected, buildUrl must not leave an empty parameter behind. Teradata used
     * to emit "DATABASE=,DBS_PORT=1025" and Snowflake / SAP HANA a dangling "?db=", all of which
     * the drivers reject.
     */
    @Test
    void urlsWithoutADatabaseLeaveNoEmptyParameters() {
        for (DbTypeEnum dbType : DbTypeEnum.values()) {
            if (dbType.isNoSql() || dbType == DbTypeEnum.ATHENA) {
                // Athena's fixed URL intentionally keeps its terminal parameter separator.
                continue;
            }
            String url = dbType.buildUrl("db.example.com", 1234, null);
            assertTrue(!url.matches(".*[=,;?&]$"),
                    dbType.name() + " leaves a trailing separator: " + url);
            assertTrue(!url.contains("=,"),
                    dbType.name() + " leaves an empty comma parameter: " + url);
            assertTrue(!url.contains("=;"),
                    dbType.name() + " leaves an empty semicolon parameter: " + url);
            assertTrue(!url.contains("?&") && !url.contains("&&"),
                    dbType.name() + " leaves an empty query segment: " + url);
        }
    }

    @Test
    void urlsWithADatabaseKeepItAddressable() {
        for (DbTypeEnum dbType : DbTypeEnum.values()) {
            if (dbType.isNoSql()) {
                continue;
            }
            String url = dbType.buildUrl("db.example.com", 1234, "mydb");
            // Oracle/ClickHouse/SQLServer build through dedicated helpers that honour properties;
            // every database-addressed template must carry the name. Athena uses a direct URL.
            assertTrue(url.contains("mydb") || dbType == DbTypeEnum.ELASTICSEARCH
                            || dbType == DbTypeEnum.IOTDB || dbType == DbTypeEnum.ATHENA,
                    dbType.name() + " dropped the database name: " + url);
        }
    }

    @Test
    void driverFamilyCoordinatesAreWellFormed() {
        for (DbTypeEnum dbType : DbTypeEnum.values()) {
            String coords = dbType.getDriverFamily().getMavenCoords();
            assertNotNull(coords, dbType.name());
            if (coords.isBlank()) {
                continue;
            }
            assertTrue(coords.split(":").length >= 3,
                    dbType.name() + " has malformed Maven coordinates: " + coords);
        }
    }
}
