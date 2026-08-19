package com.magicsqlai.driver.registry;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.magicsqlai.dto.NetworkProxyConfigDTO;
import com.magicsqlai.driver.resolver.MavenDriverResolver;
import com.magicsqlai.driver.resolver.RepositoryCircuitBreaker;
import com.magicsqlai.driver.validation.DriverArtifactVerifier;
import com.magicsqlai.service.NetworkProxyConfigService;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.condition.EnabledIfEnvironmentVariable;

import java.nio.file.Path;
import java.time.Clock;
import java.time.Duration;
import java.util.Comparator;
import java.util.List;

import static org.junit.jupiter.api.Assertions.assertDoesNotThrow;
import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertTrue;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;

@EnabledIfEnvironmentVariable(named = "MAGIC_DB_CURATED_DRIVER_IT", matches = "true")
class P1CuratedDriverArtifactIntegrationTest {

    @Test
    void resolvesLockedClosuresAndLoadsEveryCuratedDriver() {
        DriverRegistryService registry = new DriverRegistryService(new ObjectMapper());
        assertTrue(registry.registry().revision() >= 14);
        List<DriverRegistryService.CuratedSelection> curatedSets = registry.registry().drivers().stream()
                .filter(RegistryDriver::isCurated)
                .flatMap(driver -> driver.artifactSets().stream()
                        .map(set -> new DriverRegistryService.CuratedSelection(driver, set)))
                .sorted(Comparator
                        .comparing((DriverRegistryService.CuratedSelection selection) -> selection.driver().id())
                        .thenComparing(selection -> selection.artifactSet().id()))
                .toList();
        assertTrue(!curatedSets.isEmpty(), "at least one curated artifact set is required");

        NetworkProxyConfigService proxy = mock(NetworkProxyConfigService.class);
        when(proxy.getProxyConfig()).thenReturn(
                new NetworkProxyConfigDTO(NetworkProxyConfigDTO.ProxyMode.DIRECT, null));
        when(proxy.getEffectiveProxy()).thenReturn(null);
        // Snowflake JDBC 3.19.0 contains 33,949 entries. Match the production
        // ceiling while keeping zip-bomb traversal bounded.
        DriverArtifactVerifier verifier = new DriverArtifactVerifier(35_000, 536_870_912L);

        int executed = 0;
        for (DriverRegistryService.CuratedSelection selection : curatedSets) {
            String contract = selection.driver().id() + "/" + selection.artifactSet().id();
            assertDoesNotThrow(() -> {
                List<MavenDriverResolver.ResolvedArtifact> artifacts;
                Path rootArtifact;
                boolean vendorDirect = selection.artifactSet().artifacts().stream()
                        .anyMatch(artifact -> artifact.effectiveSourceType() == ArtifactSourceType.VENDOR_DIRECT);
                if (vendorDirect) {
                    assertEquals(1, selection.artifactSet().artifacts().size(), contract);
                    LockedArtifact locked = selection.artifactSet().artifacts().get(0);
                    String envName = "gbase8a".equals(selection.driver().id())
                            ? "MAGIC_DB_GBASE8A_DRIVER_JAR" : "MAGIC_DB_ATHENA_DRIVER_JAR";
                    String configuredJar = System.getenv(envName);
                    if (configuredJar == null || configuredJar.isBlank()) {
                        throw new IllegalStateException(envName + " must point to the stage-cnb synthetic JAR");
                    }
                    rootArtifact = Path.of(configuredJar).toAbsolutePath().normalize();
                    artifacts = List.of(new MavenDriverResolver.ResolvedArtifact(
                            locked.gavec(), rootArtifact, locked.size(), locked.sha256(), "stage-cnb"));
                } else {
                    MavenDriverResolver resolver = resolver(proxy, selection.artifactSet().id());
                    Path staging = Path.of(System.getProperty("user.dir"), "target", "curated-driver-it-staging",
                            selection.artifactSet().id());
                    MavenDriverResolver.ResolutionResult resolution = resolver.resolve(
                            selection.artifactSet(), staging, null);
                    artifacts = resolution.artifacts();
                    rootArtifact = resolution.rootArtifact();
                }

                DriverArtifactVerifier.VerificationResult verified = verifier.verify(
                        selection.artifactSet(), artifacts, rootArtifact,
                        selection.driver().driverClass(), selection.driver().sampleUrl());

                assertEquals(selection.driver().driverClass(), verified.driverClass(), contract);
                assertEquals(selection.driver().sampleUrl(), verified.sampleUrl(), contract);
                assertEquals(selection.artifactSet().artifacts().size(), verified.files().size(), contract);
                assertTrue(verified.files().stream().allMatch(file -> file.size() > 0), contract);
            }, contract);
            executed++;
        }
        assertEquals(curatedSets.size(), executed, "every curated artifact set must execute");
    }

    private MavenDriverResolver resolver(NetworkProxyConfigService proxy, String id) {
        Path repository = Path.of(System.getProperty("user.dir"), "target", "curated-driver-it-repository", id);
        MavenDriverResolver.Settings settings = new MavenDriverResolver.Settings(
                repository, "", "", "https://repo.maven.apache.org/maven2",
                Duration.ofSeconds(20), Duration.ofSeconds(90));
        RepositoryCircuitBreaker breaker = new RepositoryCircuitBreaker(
                3, Duration.ofSeconds(60), Clock.systemUTC());
        return new MavenDriverResolver(proxy, breaker, settings);
    }
}
