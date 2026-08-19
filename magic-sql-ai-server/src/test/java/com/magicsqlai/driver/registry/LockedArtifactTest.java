package com.magicsqlai.driver.registry;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;

import java.io.InputStream;
import java.util.List;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertNotNull;
import static org.junit.jupiter.api.Assertions.assertNull;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;

class LockedArtifactTest {

    private static final Gavec ATHENA_GAVEC = new Gavec(
            "com.magicsqlai.curated.vendor.amazon.athena", "athena-jdbc-with-dependencies",
            "3.7.0", "jar", "");
    private static final String ATHENA_SOURCE =
            "https://downloads.athena.us-east-1.amazonaws.com/drivers/JDBC/3.7.0/athena-jdbc-3.7.0-with-dependencies.jar";
    private static final long ATHENA_SIZE = 33_048_720L;
    private static final String ATHENA_SHA256 =
            "e1f950986dd0265321d14ffd89af8fe5276e9e4bde7b396e0f77dce788f3550a";
    private static final String GBASE_ARCHIVE =
            "https://packages.example.invalid/agents/agents-v0.2.99/sample-agent-gbase8a-0.1.41.tar.zst";
    private static final CuratedLicenseReview REVIEW = new CuratedLicenseReview(
            "Apache-2.0", "APPROVED", true, List.of("https://licenses.example.invalid/athena"));

    @Test
    void legacyFiveArgumentConstructorAndJsonWithoutSourceTypeUseMavenCentral() throws Exception {
        Gavec gavec = new Gavec("com.example", "demo", "1.0.0", "jar", "");
        String source = "https://repo.maven.apache.org/maven2/com/example/demo/1.0.0/demo-1.0.0.jar";

        LockedArtifact legacy = new LockedArtifact(gavec, 1, "0".repeat(64), source, REVIEW);
        LockedArtifact fromOldJson = new ObjectMapper().readValue("""
                {
                  "gavec":{"groupId":"com.example","artifactId":"demo","version":"1.0.0","extension":"jar","classifier":""},
                  "size":1,
                  "sha256":"0000000000000000000000000000000000000000000000000000000000000000",
                  "canonicalSource":"https://repo.maven.apache.org/maven2/com/example/demo/1.0.0/demo-1.0.0.jar",
                  "licenseReview":{"spdx":"Apache-2.0","reviewStatus":"APPROVED","redistributable":true,"evidence":["https://licenses.example.invalid/athena"]}
                }
                """, LockedArtifact.class);

        assertNull(legacy.sourceType());
        assertNull(fromOldJson.sourceType());
        assertEquals(ArtifactSourceType.MAVEN_CENTRAL, legacy.effectiveSourceType());
        assertEquals(ArtifactSourceType.MAVEN_CENTRAL, fromOldJson.effectiveSourceType());
    }

    @Test
    void explicitMavenCentralKeepsExistingCanonicalSourceRules() {
        Gavec gavec = new Gavec("com.example", "demo", "1.0.0", "jar", "");
        String source = "HTTPS://REPO.MAVEN.APACHE.ORG:8443/maven2/com/example/demo/1.0.0/demo-1.0.0.jar";

        LockedArtifact artifact = new LockedArtifact(
                gavec, 1, "0".repeat(64), source, REVIEW, ArtifactSourceType.MAVEN_CENTRAL);

        assertEquals(source, artifact.canonicalSource());
        assertEquals(ArtifactSourceType.MAVEN_CENTRAL, artifact.effectiveSourceType());
    }

    @Test
    void acceptsSyntheticHttpsVendorDirectArtifact() {
        LockedArtifact artifact = vendorArtifact(ATHENA_GAVEC, ATHENA_SIZE, ATHENA_SHA256, ATHENA_SOURCE);

        assertEquals(ArtifactSourceType.VENDOR_DIRECT, artifact.sourceType());
        assertEquals(ArtifactSourceType.VENDOR_DIRECT, artifact.effectiveSourceType());
        assertEquals(ATHENA_GAVEC, artifact.gavec());
        assertEquals(ATHENA_SIZE, artifact.size());
        assertEquals(ATHENA_SHA256, artifact.sha256());
        assertEquals(ATHENA_SOURCE, artifact.canonicalSource());
    }

    @Test
    void acceptsLockedVendorArchiveMetadataAndPreservesFinalJarIntegrity() {
        Gavec gavec = new Gavec("com.magicsqlai.curated.vendor.sample.gbase8a",
                "gbase-connector-java", "9.5.0.10-build1", "jar", "");
        ArchiveSource source = new ArchiveSource(GBASE_ARCHIVE, 1_234_567L, "a".repeat(64),
                ArchiveFormat.TAR_ZSTD, "drivers/sample-agent-gbase8a-0.1.41.jar");

        LockedArtifact artifact = new LockedArtifact(gavec, 846_594L,
                "ac3d899f717c9fc6ae53277dd1d619884d619358ddfa9026db5add80e1d62ba8",
                GBASE_ARCHIVE, REVIEW, ArtifactSourceType.VENDOR_DIRECT, source);

        assertEquals(source, artifact.archiveSource());
        assertEquals(846_594L, artifact.size());
        assertEquals("ac3d899f717c9fc6ae53277dd1d619884d619358ddfa9026db5add80e1d62ba8",
                artifact.sha256());
    }

    @ParameterizedTest
    @ValueSource(strings = {
            "http://downloads.athena.us-east-1.amazonaws.com/drivers/JDBC/3.7.0/athena.jar",
            "https://user:password@downloads.athena.us-east-1.amazonaws.com/drivers/JDBC/3.7.0/athena.jar",
            "https://downloads.athena.us-east-1.amazonaws.com/drivers/JDBC/3.7.0/athena.jar?token=placeholder",
            "https://downloads.athena.us-east-1.amazonaws.com/drivers/JDBC/3.7.0/athena.jar#fragment"
    })
    void rejectsUnsafeVendorDirectUrl(String source) {
        assertThrows(IllegalArgumentException.class,
                () -> vendorArtifact(ATHENA_GAVEC, ATHENA_SIZE, ATHENA_SHA256, source));
    }

    @Test
    void rejectsNonSyntheticVendorDirectGavecAndMalformedIntegrity() {
        Gavec external = new Gavec("com.vendor", "driver", "1.0.0", "jar", "");
        assertThrows(IllegalArgumentException.class,
                () -> vendorArtifact(external, ATHENA_SIZE, ATHENA_SHA256, "https://example.com/driver.jar"));
        assertThrows(IllegalArgumentException.class,
                () -> vendorArtifact(ATHENA_GAVEC, 0, ATHENA_SHA256, ATHENA_SOURCE));
        assertThrows(IllegalArgumentException.class,
                () -> vendorArtifact(ATHENA_GAVEC, ATHENA_SIZE, "bad", ATHENA_SOURCE));
    }

    @Test
    void rejectsUnsafeOrInconsistentArchiveMetadata() {
        assertThrows(IllegalArgumentException.class, () -> new ArchiveSource(
                "http://cnb.cool/archive.tar.zst", 1, "0".repeat(64), ArchiveFormat.TAR_ZSTD,
                "drivers/driver.jar"));
        assertThrows(IllegalArgumentException.class, () -> new ArchiveSource(
                GBASE_ARCHIVE, 0, "0".repeat(64), ArchiveFormat.TAR_ZSTD, "drivers/driver.jar"));
        assertThrows(IllegalArgumentException.class, () -> new ArchiveSource(
                GBASE_ARCHIVE, 1, "bad", ArchiveFormat.TAR_ZSTD, "drivers/driver.jar"));
        for (String member : List.of("/driver.jar", "drivers/../driver.jar", "drivers\\driver.jar", "drivers/", "drivers//driver.jar")) {
            assertThrows(IllegalArgumentException.class, () -> new ArchiveSource(
                    GBASE_ARCHIVE, 1, "0".repeat(64), ArchiveFormat.TAR_ZSTD, member));
        }

        ArchiveSource source = new ArchiveSource(GBASE_ARCHIVE, 1, "0".repeat(64),
                ArchiveFormat.TAR_ZSTD, "drivers/driver.jar");
        Gavec vendor = new Gavec("com.magicsqlai.curated.vendor.test", "driver", "1.0.0", "jar", "");
        assertThrows(IllegalArgumentException.class, () -> new LockedArtifact(
                vendor, 1, "0".repeat(64), "https://example.com/other.tar.zst", REVIEW,
                ArtifactSourceType.VENDOR_DIRECT, source));
        Gavec central = new Gavec("com.example", "driver", "1.0.0", "jar", "");
        assertThrows(IllegalArgumentException.class, () -> new LockedArtifact(
                central, 1, "0".repeat(64),
                "https://repo.maven.apache.org/maven2/com/example/driver/1.0.0/driver-1.0.0.jar",
                REVIEW, ArtifactSourceType.MAVEN_CENTRAL, source));
    }

    @Test
    void schemaKeepsSourceTypeOptionalAndRequiresSyntheticVendorGroup() throws Exception {
        ObjectMapper mapper = new ObjectMapper();
        try (InputStream input = LockedArtifactTest.class.getResourceAsStream(
                "/driver-registry/driver-registry-v1.schema.json")) {
            assertNotNull(input);
            JsonNode schema = mapper.readTree(input);
            JsonNode lockedArtifact = schema.path("$defs").path("lockedArtifact");
            JsonNode required = lockedArtifact.path("required");
            JsonNode sourceTypes = lockedArtifact.path("properties").path("sourceType").path("enum");
            JsonNode archiveSource = schema.path("$defs").path("archiveSource");
            JsonNode conditional = lockedArtifact.path("allOf").path(0);
            JsonNode vendorTuple = conditional.path("then").path("properties");

            for (JsonNode field : required) {
                assertFalse("sourceType".equals(field.asText()));
            }
            assertEquals(2, sourceTypes.size());
            assertEquals("MAVEN_CENTRAL", sourceTypes.path(0).asText());
            assertEquals("VENDOR_DIRECT", sourceTypes.path(1).asText());
            assertEquals("sourceType", conditional.path("if").path("required").path(0).asText());
            assertEquals("VENDOR_DIRECT",
                    conditional.path("if").path("properties").path("sourceType").path("const").asText());
            assertEquals("^com\\.magicsqlai\\.curated\\.vendor\\.[A-Za-z0-9_.-]+$",
                    vendorTuple.path("gavec").path("properties").path("groupId").path("pattern").asText());
            assertTrue(vendorTuple.path("size").isMissingNode());
            assertTrue(vendorTuple.path("sha256").isMissingNode());
            assertTrue(vendorTuple.path("canonicalSource").isMissingNode());
            assertEquals("#/$defs/archiveSource",
                    lockedArtifact.path("properties").path("archiveSource").path("$ref").asText());
            assertEquals(5, archiveSource.path("required").size());
            assertEquals("TAR_ZSTD", archiveSource.path("properties").path("format").path("const").asText());
            assertEquals("^[0-9a-f]{64}$",
                    archiveSource.path("properties").path("sha256").path("pattern").asText());
        }
    }

    private static LockedArtifact vendorArtifact(Gavec gavec, long size, String sha256, String source) {
        return new LockedArtifact(gavec, size, sha256, source, REVIEW, ArtifactSourceType.VENDOR_DIRECT);
    }
}
