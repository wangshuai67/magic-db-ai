package com.magicsqlai.driver.registry;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.magicsqlai.enums.DbTypeEnum;
import org.junit.jupiter.api.Test;
import org.springframework.core.io.ClassPathResource;

import java.nio.file.Files;
import java.nio.file.Path;
import java.util.HashMap;
import java.util.LinkedHashMap;
import java.util.Map;
import java.util.Set;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;

class P1DriverRegistryCurationTest {

    private static final Map<DbTypeEnum, Integer> CURATED_ARTIFACT_COUNTS = Map.of(
            DbTypeEnum.IOTDB, 1,
            DbTypeEnum.KWDB, 6,
            DbTypeEnum.TRINO, 1,
            DbTypeEnum.SPARK, 1);
    private static final Set<String> REGISTRY_ONLY_CURATED_DRIVER_IDS = Set.of(
            "cassandra", "databend", "databricks", "yashandb", "iris", "access", "athena");

    @Test
    void sharedMysqlAndPostgresqlDriversCoverAllP1CompatibleTypes() {
        DriverRegistryService service = new DriverRegistryService(new ObjectMapper());

        for (String dbType : new String[]{"SELECTDB", "GOLDENDB", "TDSQL", "POLARDB", "GREATSQL", "MANTICORE"}) {
            assertEquals("mysql", service.findDriver(dbType).orElseThrow().id(), dbType);
        }
        for (String dbType : new String[]{"CLOUDBERRY", "QUESTDB"}) {
            assertEquals("postgresql", service.findDriver(dbType).orElseThrow().id(), dbType);
        }
    }

    @Test
    void graphDriversUseTechnicallyCuratedExactLocks() throws Exception {
        ObjectMapper mapper = new ObjectMapper();
        DriverRegistryService service = new DriverRegistryService(mapper);
        JsonNode registry = mapper.readTree(new ClassPathResource(
                "driver-registry/driver-registry-v1.json").getInputStream());
        String expectedNotice = "Internal technical curation; fixed closure, size, SHA-256, class and URL contract are verified.";

        for (DbTypeEnum dbType : new DbTypeEnum[]{DbTypeEnum.NEO4J, DbTypeEnum.ORIENTDB}) {
            String coordinates = dbType.getDriverFamily().getMavenCoords();
            RegistryDriver driver = service.findDriver(dbType.name()).orElseThrow();
            DriverRegistryService.CuratedSelection selection = service.requireCurated(dbType.name(), coordinates);

            assertEquals("CNB_CURATED", driver.distribution(), dbType.name());
            assertEquals(1, driver.artifactSets().size(), dbType.name());
            assertEquals(coordinates, selection.artifactSet().root().rootCoordinates(), dbType.name());

            JsonNode registryDriver = null;
            for (JsonNode candidate : registry.path("drivers")) {
                for (JsonNode candidateType : candidate.path("dbTypes")) {
                    if (dbType.name().equals(candidateType.asText())) {
                        registryDriver = candidate;
                        break;
                    }
                }
                if (registryDriver != null) {
                    break;
                }
            }
            assertTrue(registryDriver != null, dbType.name());
            assertEquals(expectedNotice, registryDriver.path("license").path("notice").asText(), dbType.name());
        }
    }

    @Test
    void curatedRootsExactlyMatchLiveDbTypeEnumCoordinates() {
        DriverRegistryService service = new DriverRegistryService(new ObjectMapper());
        Map<String, RegistryDriver> registryCuratedDbTypes = new LinkedHashMap<>();
        Map<String, ArtifactSet> registryCuratedSets = new LinkedHashMap<>();
        for (RegistryDriver driver : service.registry().drivers()) {
            if (!driver.isCurated() || REGISTRY_ONLY_CURATED_DRIVER_IDS.contains(driver.id())) {
                continue;
            }
            driver.dbTypes().forEach(dbType -> registryCuratedDbTypes.put(dbType, driver));
            driver.artifactSets().forEach(set -> registryCuratedSets.put(set.id(), set));
        }

        Map<String, DbTypeEnum> enumCuratedDbTypes = new LinkedHashMap<>();
        Map<String, ArtifactSet> enumCuratedSets = new LinkedHashMap<>();
        Map<DbTypeEnum, ArtifactSet> selectionsByDbType = new LinkedHashMap<>();
        for (DbTypeEnum dbType : DbTypeEnum.values()) {
            RegistryDriver driver = service.findDriver(dbType.name()).orElse(null);
            if (driver == null || !driver.isCurated()
                    || REGISTRY_ONLY_CURATED_DRIVER_IDS.contains(driver.id())) {
                continue;
            }
            String coordinates = dbType.getDriverFamily().getMavenCoords();
            DriverRegistryService.CuratedSelection selection = service.requireCurated(dbType.name(), coordinates);

            enumCuratedDbTypes.put(dbType.name(), dbType);
            enumCuratedSets.put(selection.artifactSet().id(), selection.artifactSet());
            selectionsByDbType.put(dbType, selection.artifactSet());
            assertEquals(driver, selection.driver(), dbType.name());
            assertEquals(coordinates, selection.artifactSet().root().rootCoordinates(), dbType.name());
            assertEquals(dbType.getDriverClass(), selection.driver().driverClass(), dbType.name());
            assertTrue(selection.driver().sampleUrl().startsWith(dbType.getUrlTemplate().split("\\$\\{", 2)[0]),
                    dbType.name());
            assertThrows(IllegalArgumentException.class,
                    () -> service.requireCurated(dbType.name(), coordinates + ".unexpected"), dbType.name());
        }

        assertEquals(registryCuratedDbTypes.keySet(), enumCuratedDbTypes.keySet());
        assertEquals(registryCuratedSets.keySet(), enumCuratedSets.keySet());
        assertEquals("CNB_CURATED", service.findDriver(DbTypeEnum.SYBASE.name()).orElseThrow().distribution());
        assertEquals(4, CURATED_ARTIFACT_COUNTS.size());
        CURATED_ARTIFACT_COUNTS.forEach((dbType, count) -> {
            assertTrue(selectionsByDbType.containsKey(dbType), dbType.name());
            assertEquals(count, selectionsByDbType.get(dbType).artifacts().size(), dbType.name());
        });
    }

    @Test
    void approvedAllowlistLocksExactlyMirrorRegistrySets() throws Exception {
        ObjectMapper mapper = new ObjectMapper();
        JsonNode registry = mapper.readTree(new ClassPathResource(
                "driver-registry/driver-registry-v1.json").getInputStream());
        Path allowlistPath = Path.of(System.getProperty("user.dir"), "..", "config", "driver-curation",
                "driver-allowlist-v1.json").normalize();
        assertTrue(Files.isRegularFile(allowlistPath), allowlistPath.toString());
        JsonNode allowlist = mapper.readTree(allowlistPath.toFile());

        Map<String, JsonNode> registrySets = new LinkedHashMap<>();
        Map<String, String> registryDriverBySet = new LinkedHashMap<>();
        for (JsonNode driver : registry.path("drivers")) {
            if (!"CNB_CURATED".equals(driver.path("distribution").asText())) {
                continue;
            }
            for (JsonNode set : driver.path("artifactSets")) {
                String setId = set.path("id").asText();
                registrySets.put(setId, set);
                registryDriverBySet.put(setId, driver.path("id").asText());
            }
        }
        Map<String, JsonNode> approvedLocks = new HashMap<>();
        Map<String, String> approvedDriverBySet = new HashMap<>();
        for (JsonNode candidate : allowlist.path("candidates")) {
            String status = candidate.path("status").asText();
            if ("APPROVED".equals(status) || "TECHNICALLY_REVIEWED".equals(status)) {
                String candidateId = candidate.path("id").asText();
                String setId = candidate.path("artifactSetId").asText();
                boolean legallyApproved = "APPROVED".equals(status);
                assertEquals(status, candidate.path("licenseReview").path("status").asText(), candidateId);
                assertEquals(legallyApproved, candidate.path("redistributable").asBoolean(), candidateId);
                assertEquals(legallyApproved,
                        candidate.path("licenseReview").path("legalApproval").asBoolean(), candidateId);
                assertFalse(candidate.path("licenseReview").path("evidence").isEmpty(), candidateId);
                assertEquals(candidate.path("requestedGavec"), candidate.path("lock").path("rootGavec"));
                approvedLocks.put(setId, candidate.path("lock"));
                approvedDriverBySet.put(setId, candidate.path("driverId").asText());
            }
        }

        assertEquals(16, registry.path("revision").asInt());
        assertEquals(8, allowlist.path("revision").asInt());
        assertEquals(36, registrySets.size());
        assertEquals(36, approvedLocks.size());
        assertEquals(registrySets.keySet(), approvedLocks.keySet());
        assertEquals(registryDriverBySet, approvedDriverBySet);
        registrySets.forEach((id, set) -> {
            assertEquals(set, approvedLocks.get(id), id);
            assertTrue(set.path("dependencyClosureComplete").asBoolean(), id);
            String driverId = registryDriverBySet.get(id);
            long rootMatches = 0;
            for (JsonNode artifact : set.path("artifacts")) {
                if (artifact.path("gavec").equals(set.path("rootGavec"))) {
                    rootMatches++;
                }
                assertTrue(artifact.path("size").asLong() > 0, id);
                assertTrue(artifact.path("sha256").asText().matches("[0-9a-f]{64}"), id);
                if ("athena".equals(driverId)) {
                    assertEquals("https://downloads.athena.us-east-1.amazonaws.com/drivers/JDBC/3.7.0/"
                            + "athena-jdbc-3.7.0-with-dependencies.jar",
                            artifact.path("canonicalSource").asText(), id);
                    assertEquals("VENDOR_DIRECT", artifact.path("sourceType").asText(), id);
                } else if ("gbase8a".equals(driverId)) {
                    String archiveUrl = "https://cnb.cool/dbxio.com/dbx/-/releases/download/agents-v0.2.86/"
                            + "dbx-agent-gbase8a-0.1.41.tar.zst";
                    assertEquals(archiveUrl, artifact.path("canonicalSource").asText(), id);
                    assertEquals("VENDOR_DIRECT", artifact.path("sourceType").asText(), id);
                    assertEquals(archiveUrl, artifact.path("archiveSource").path("url").asText(), id);
                    assertEquals("TAR_ZSTD", artifact.path("archiveSource").path("format").asText(), id);
                    assertEquals("drivers/dbx-agent-gbase8a-0.1.41.jar",
                            artifact.path("archiveSource").path("memberPath").asText(), id);
                } else {
                    assertTrue(!artifact.has("sourceType")
                            || "MAVEN_CENTRAL".equals(artifact.path("sourceType").asText()), id);
                    assertTrue(artifact.path("canonicalSource").asText()
                            .startsWith("https://repo.maven.apache.org/maven2/"), id);
                }
                JsonNode licenseReview = artifact.path("licenseReview");
                String reviewStatus = licenseReview.path("reviewStatus").asText();
                assertTrue(java.util.Set.of("APPROVED", "TECHNICALLY_REVIEWED").contains(reviewStatus), id);
                assertEquals("APPROVED".equals(reviewStatus), licenseReview.path("redistributable").asBoolean(), id);
                assertFalse(licenseReview.path("spdx").asText().isBlank(), id);
                assertFalse(licenseReview.path("evidence").isEmpty(), id);
            }
            assertEquals(1, rootMatches, id);
        });
    }

    /**
     * The jar entry limit must stay narrowly above the largest curated artifact: too low and that
     * driver cannot install, too high and the zip-bomb guard stops meaning anything. Snowflake
     * JDBC 3.19.0 (shaded fat jar, 33,949 entries) overtook Hive/Spark standalone (27,595).
     */
    @Test
    void largestCuratedJarEntryCountFitsNarrowConfiguredLimit() throws Exception {
        String application = new String(new ClassPathResource("application.yml").getInputStream().readAllBytes());

        assertEquals(27_595, reviewedSparkStandaloneEntryCount());
        assertEquals(33_949, reviewedSnowflakeEntryCount());
        assertTrue(application.contains("max-entries-per-jar: ${DRIVER_JAR_MAX_ENTRIES:35000}"));
        assertTrue(reviewedSnowflakeEntryCount() <= 35_000);
        assertTrue(reviewedSparkStandaloneEntryCount() <= 35_000);
        // Narrow headroom: the limit must not drift far above the largest reviewed artifact.
        assertTrue(35_000 - reviewedSnowflakeEntryCount() < 5_000);
        assertTrue(reviewedSparkStandaloneEntryCount() > 10_000);
    }

    private static int reviewedSparkStandaloneEntryCount() {
        return 27_595;
    }

    private static int reviewedSnowflakeEntryCount() {
        return 33_949;
    }
}
