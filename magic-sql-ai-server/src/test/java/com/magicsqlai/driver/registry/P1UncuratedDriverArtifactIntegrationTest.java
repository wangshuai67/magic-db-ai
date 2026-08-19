package com.magicsqlai.driver.registry;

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

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertNotNull;
import static org.junit.jupiter.api.Assertions.assertTrue;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;

@EnabledIfEnvironmentVariable(named = "MAGIC_DB_UNCURATED_DRIVER_IT", matches = "true")
class P1UncuratedDriverArtifactIntegrationTest {

    @Test
    void resolvesAndLoadsExactPublicReleaseWithoutCuratedLockClaims() {
        NetworkProxyConfigService proxy = mock(NetworkProxyConfigService.class);
        when(proxy.getProxyConfig()).thenReturn(
                new NetworkProxyConfigDTO(NetworkProxyConfigDTO.ProxyMode.DIRECT, null));
        when(proxy.getEffectiveProxy()).thenReturn(null);
        Path root = Path.of(System.getProperty("user.dir"), "target", "uncurated-driver-it");
        MavenDriverResolver.Settings settings = new MavenDriverResolver.Settings(
                root.resolve("repository"), "", "", "https://repo.maven.apache.org/maven2",
                Duration.ofSeconds(20), Duration.ofSeconds(90));
        MavenDriverResolver resolver = new MavenDriverResolver(
                proxy,
                new RepositoryCircuitBreaker(3, Duration.ofSeconds(60), Clock.systemUTC()),
                settings);

        MavenDriverResolver.ResolutionResult resolution = resolver.resolveRelease(
                "com.h2database:h2:2.2.224", root.resolve("staging"), null);
        DriverArtifactVerifier.VerificationResult verified =
                new DriverArtifactVerifier(10_000, 536_870_912L).verifyRelease(
                        resolution.artifacts(),
                        resolution.rootArtifact(),
                        "org.h2.Driver",
                        "jdbc:h2:mem:uncurated-resolver-proof");

        assertEquals(1, verified.files().size());
        assertEquals("com.h2database:h2:jar::2.2.224",
                verified.files().get(0).gavec().canonical());
        assertTrue(verified.files().get(0).size() > 0);
        assertNotNull(verified.files().get(0).sha256());
        assertEquals(64, verified.files().get(0).sha256().length());
        assertFalse(resolution.artifacts().get(0).source().isBlank());
        assertTrue(resolution.attempts().stream()
                .anyMatch(attempt -> "maven-central".equals(attempt.repositoryId())
                        && attempt.success()));
    }
}
