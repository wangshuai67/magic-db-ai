package com.magicsqlai.driver.resolver;

import com.magicsqlai.driver.registry.ArtifactSet;
import com.magicsqlai.driver.registry.ArtifactSourceType;
import com.magicsqlai.driver.registry.CuratedLicenseReview;
import com.magicsqlai.driver.registry.Gavec;
import com.magicsqlai.driver.registry.LockedArtifact;
import com.magicsqlai.dto.DriverDownloadTelemetry;
import com.magicsqlai.dto.NetworkProxyConfigDTO;
import com.magicsqlai.service.DriverDownloadConfigService;
import com.magicsqlai.service.DriverDownloadTaskProgressListener;
import com.magicsqlai.service.NetworkProxyConfigService;
import com.sun.net.httpserver.HttpExchange;
import com.sun.net.httpserver.HttpServer;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;

import java.io.IOException;
import java.net.InetAddress;
import java.net.InetSocketAddress;
import java.net.ServerSocket;
import java.net.URI;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.security.MessageDigest;
import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.time.ZoneId;
import java.util.Base64;
import java.util.HashMap;
import java.util.HexFormat;
import java.util.List;
import java.util.Map;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.CopyOnWriteArrayList;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.concurrent.atomic.AtomicInteger;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;

class MavenDriverResolverTest {

    private static final String ATHENA_SET_ID = "athena-jdbc-with-dependencies-3.7.0";
    private static final Gavec ATHENA_SYNTHETIC_GAVEC = new Gavec(
            "com.magicsqlai.curated.vendor.amazon.athena", "athena-jdbc-with-dependencies",
            "3.7.0", "jar", "");
    private static final String ATHENA_VENDOR_URL =
            "https://downloads.athena.us-east-1.amazonaws.com/drivers/JDBC/3.7.0/"
                    + "athena-jdbc-3.7.0-with-dependencies.jar";

    @TempDir
    Path tempDir;

    @Test
    void vendorDirectCnbSuccessUsesOnlySyntheticMavenPathAndHidesVendorUrl() throws Exception {
        byte[] jar = "fake-athena-cnb-artifact".getBytes(StandardCharsets.UTF_8);
        Map<String, byte[]> artifacts = repository(Map.of(athenaPath("jar"), jar));
        List<DriverDownloadTelemetry> snapshots = new CopyOnWriteArrayList<>();
        DriverDownloadTaskProgressListener listener = telemetryListener(snapshots);
        try (RouteServer route = new RouteServer(
                RouteBehavior.success(artifacts), RouteBehavior.success(artifacts),
                RouteBehavior.success(artifacts))) {
            route.start();

            MavenDriverResolver.ResolutionResult result = resolver(
                    route.urls(), directProxy(), "vendor-cnb-success")
                    .resolve(vendorSet(jar), tempDir.resolve("vendor-cnb-success-staging"), listener);

            assertTrue(Files.isRegularFile(result.rootArtifact()));
            assertEquals(1, route.artifactRequests("cnb", athenaPath("jar")));
            assertEquals(0, route.artifactRequests("cnb", athenaPath("pom")));
            assertEquals(0, route.aliyunRequests.get());
            assertEquals(0, route.centralRequests.get());
            assertTrue(result.attempts().stream()
                    .allMatch(attempt -> "cnb-curated".equals(attempt.repositoryId())));
            String diagnostics = result + " " + snapshots;
            assertFalse(diagnostics.contains(ATHENA_VENDOR_URL));
            assertFalse(diagnostics.contains("downloads.athena.us-east-1.amazonaws.com"));
        }
    }

    @Test
    void vendorDirectMissingCnbFailsBeforeFallbackOrNetwork() throws Exception {
        byte[] jar = "fake-athena-missing-cnb".getBytes(StandardCharsets.UTF_8);
        Map<String, byte[]> artifacts = repository(Map.of(athenaPath("jar"), jar));
        try (RouteServer route = new RouteServer(
                RouteBehavior.success(artifacts), RouteBehavior.success(artifacts),
                RouteBehavior.success(artifacts))) {
            route.start();
            RepositoryUrls urls = new RepositoryUrls("", route.urls().aliyun(), route.urls().central());

            MavenDriverResolver.DriverResolutionException error = assertThrows(
                    MavenDriverResolver.DriverResolutionException.class,
                    () -> resolver(urls, directProxy(), "vendor-cnb-missing")
                            .resolve(vendorSet(jar), tempDir.resolve("vendor-cnb-missing-staging"), null));

            assertEquals("VENDOR_DIRECT 驱动缺少 cnb-curated 仓库配置", error.getMessage());
            assertEquals(0, route.totalRequests());
            assertFalse(error.toString().contains(ATHENA_VENDOR_URL));
        }
    }

    @Test
    void vendorDirectCnbNotFoundDoesNotFallback() throws Exception {
        byte[] jar = "fake-athena-cnb-404".getBytes(StandardCharsets.UTF_8);
        Map<String, byte[]> artifacts = repository(Map.of(athenaPath("jar"), jar));
        try (RouteServer route = new RouteServer(
                RouteBehavior.failure(404), RouteBehavior.success(artifacts),
                RouteBehavior.success(artifacts))) {
            route.start();

            MavenDriverResolver.DriverResolutionException error = assertThrows(
                    MavenDriverResolver.DriverResolutionException.class,
                    () -> resolver(route.urls(), directProxy(), "vendor-cnb-404")
                            .resolve(vendorSet(jar), tempDir.resolve("vendor-cnb-404-staging"), null));

            assertEquals(1, route.artifactRequests("cnb", athenaPath("jar")));
            assertEquals(0, route.aliyunRequests.get());
            assertEquals(0, route.centralRequests.get());
            assertFalse(error.toString().contains(ATHENA_VENDOR_URL));
            assertFalse(error.toString().contains("downloads.athena.us-east-1.amazonaws.com"));
        }
    }

    @Test
    void vendorDirectUsesSyntheticLocalCacheWithoutNetwork() throws Exception {
        byte[] jar = "fake-athena-local-cache".getBytes(StandardCharsets.UTF_8);
        Path drivers = tempDir.resolve("vendor-cache-drivers");
        Path cached = drivers.resolve("repository-v1").resolve(athenaPath("jar"));
        Files.createDirectories(cached.getParent());
        Files.write(cached, jar);
        try (RouteServer route = new RouteServer(
                RouteBehavior.failure(404), RouteBehavior.failure(404), RouteBehavior.failure(404))) {
            route.start();

            MavenDriverResolver.ResolutionResult result = resolver(
                    route.urls(), directProxy(), "vendor-cache-drivers")
                    .resolve(vendorSet(jar), tempDir.resolve("vendor-cache-staging"), null);

            assertTrue(Files.isRegularFile(result.rootArtifact()));
            assertEquals("repository-v1-cache", result.artifacts().get(0).source());
            assertEquals(0, route.totalRequests());
            assertFalse(result.toString().contains(ATHENA_VENDOR_URL));
        }
    }

    @Test
    void cnbSuccessDoesNotRequestFallbackRepositories() throws Exception {
        RepositoryFixture fixture = repositoryFixture("demo");
        try (RouteServer route = new RouteServer(
                RouteBehavior.success(fixture.artifacts()),
                RouteBehavior.success(fixture.artifacts()),
                RouteBehavior.success(fixture.artifacts()))) {
            route.start();
            MavenDriverResolver.ResolutionResult result = resolver(route.urls(), directProxy(), "cnb-success")
                    .resolve(set(fixture.lock()), tempDir.resolve("cnb-success-staging"), null);

            assertTrue(Files.isRegularFile(result.rootArtifact()));
            assertTrue(route.cnbRequests.get() > 0);
            assertEquals(0, route.aliyunRequests.get());
            assertEquals(0, route.centralRequests.get());
            assertTrue(result.attempts().stream().allMatch(attempt -> !attempt.source().contains("?")
                    && !attempt.source().contains("@")));
            assertTrue(Files.isDirectory(tempDir.resolve("cnb-success/repository-v1")));
        }
    }

    @Test
    void cnbNotFoundFallsBackToAliyunWithoutCentralRequest() throws Exception {
        RepositoryFixture fixture = repositoryFixture("demo");
        try (RouteServer route = new RouteServer(
                RouteBehavior.failure(404),
                RouteBehavior.success(fixture.artifacts()),
                RouteBehavior.success(fixture.artifacts()))) {
            route.start();
            MavenDriverResolver.ResolutionResult result = resolver(route.urls(), directProxy(), "cnb-miss")
                    .resolve(set(fixture.lock()), tempDir.resolve("cnb-miss-staging"), null);

            assertTrue(Files.isRegularFile(result.rootArtifact()));
            assertTrue(route.cnbRequests.get() > 0);
            assertTrue(route.aliyunRequests.get() > 0);
            assertEquals(0, route.centralRequests.get());
        }
    }

    @Test
    void cnbConnectionFailureAndAliyunMissFallBackToCentral() throws Exception {
        RepositoryFixture fixture = repositoryFixture("demo");
        try (RouteServer route = new RouteServer(
                RouteBehavior.failure(404),
                RouteBehavior.failure(404),
                RouteBehavior.success(fixture.artifacts()))) {
            route.start();
            int unreachablePort = unusedLoopbackPort();
            RepositoryUrls urls = new RepositoryUrls(
                    "http://127.0.0.1:" + unreachablePort + "/cnb",
                    route.urls().aliyun(), route.urls().central());
            MavenDriverResolver.ResolutionResult result = resolver(urls, directProxy(), "central-fallback")
                    .resolve(set(fixture.lock()), tempDir.resolve("central-fallback-staging"), null);

            assertTrue(Files.isRegularFile(result.rootArtifact()));
            assertTrue(result.attempts().stream().anyMatch(attempt -> "cnb-curated".equals(attempt.repositoryId())
                    && "transient".equals(attempt.category())));
            assertTrue(route.aliyunRequests.get() > 0);
            assertTrue(route.centralRequests.get() > 0);
        }
    }

    @Test
    void cnbMissAndAliyunTimeoutFallBackToCentral() throws Exception {
        RepositoryFixture fixture = repositoryFixture("aliyun-timeout");
        try (RouteServer route = new RouteServer(
                RouteBehavior.failure(404),
                RouteBehavior.failure(404),
                RouteBehavior.success(fixture.artifacts()));
             SlowServer aliyun = new SlowServer(
                     Duration.ofMillis(500), fixture.artifacts())) {
            route.start();
            aliyun.start();
            RepositoryUrls urls = new RepositoryUrls(
                    route.urls().cnb(), aliyun.url(), route.urls().central());
            RepositoryCircuitBreaker breaker = new RepositoryCircuitBreaker(
                    3, Duration.ofSeconds(60), Clock.systemUTC());
            MavenDriverResolver.Settings settings = new MavenDriverResolver.Settings(
                    tempDir.resolve("aliyun-timeout-drivers"), urls.cnb(), urls.aliyun(), urls.central(),
                    Duration.ofMillis(200), Duration.ofMillis(150));

            MavenDriverResolver.ResolutionResult result = new MavenDriverResolver(
                    directProxy(), breaker, settings).resolve(
                    set(fixture.lock()), tempDir.resolve("aliyun-timeout-staging"), null);

            assertTrue(Files.isRegularFile(result.rootArtifact()));
            assertTrue(route.cnbRequests.get() > 0);
            assertTrue(aliyun.requests.get() > 0);
            assertTrue(route.centralRequests.get() > 0);
            assertTrue(result.attempts().stream().anyMatch(attempt ->
                    "aliyun-public".equals(attempt.repositoryId())
                            && "transient".equals(attempt.category())));
        }
    }

    @Test
    void realHttpConfigurationFailuresOpenCircuitAndSkipCnbOnNextTask() throws Exception {
        for (int status : List.of(401, 403)) {
            RepositoryFixture fixture = repositoryFixture("configuration-" + status);
            RepositoryCircuitBreaker breaker = new RepositoryCircuitBreaker(
                    3, Duration.ofSeconds(60), Clock.systemUTC());
            try (RouteServer route = new RouteServer(
                    RouteBehavior.failure(status),
                    RouteBehavior.success(fixture.artifacts()),
                    RouteBehavior.success(fixture.artifacts()))) {
                route.start();
                resolver(route.urls(), directProxy(), breaker, "configuration-" + status + "-first")
                        .resolve(set(fixture.lock()), tempDir.resolve("configuration-" + status + "-first-staging"), null);

                RepositoryCircuitBreaker.Snapshot snapshot = breaker.snapshot(
                        "cnb-curated", URI.create(route.urls().cnb()));
                assertEquals(RepositoryCircuitBreaker.State.OPEN, snapshot.state(), "HTTP " + status);
                assertEquals(RepositoryCircuitBreaker.FailureCategory.CONFIGURATION,
                        snapshot.lastFailureCategory(), "HTTP " + status);
                int cnbRequests = route.cnbRequests.get();

                MavenDriverResolver.ResolutionResult next = resolver(
                        route.urls(), directProxy(), breaker, "configuration-" + status + "-next")
                        .resolve(set(fixture.lock()), tempDir.resolve("configuration-" + status + "-next-staging"), null);

                assertTrue(Files.isRegularFile(next.rootArtifact()));
                assertEquals(cnbRequests, route.cnbRequests.get(), "HTTP " + status);
                assertTrue(next.attempts().stream().anyMatch(attempt ->
                        "cnb-curated".equals(attempt.repositoryId())
                                && "circuit-open".equals(attempt.category())), "HTTP " + status);
                assertEquals(0, route.centralRequests.get(), "HTTP " + status);
            }
        }
    }

    @Test
    void realHttpTransientFailuresOpenCircuitAndSkipCnbOnNextTask() throws Exception {
        for (int status : List.of(429, 503)) {
            RepositoryFixture fixture = repositoryFixture("transient-" + status);
            RepositoryCircuitBreaker breaker = new RepositoryCircuitBreaker(
                    3, Duration.ofSeconds(60), Clock.systemUTC());
            try (RouteServer route = new RouteServer(
                    RouteBehavior.failure(404),
                    RouteBehavior.success(fixture.artifacts()),
                    RouteBehavior.success(fixture.artifacts()));
                 StatusServer cnb = new StatusServer(status)) {
                route.start();
                cnb.start();
                RepositoryUrls urls = new RepositoryUrls(
                        cnb.url(), route.urls().aliyun(), route.urls().central());
                for (int attempt = 1; attempt <= 3; attempt++) {
                    resolver(urls, directProxy(), breaker,
                            "transient-" + status + "-" + attempt)
                            .resolve(set(fixture.lock()), tempDir.resolve(
                                    "transient-" + status + "-" + attempt + "-staging"), null);
                    RepositoryCircuitBreaker.Snapshot current = breaker.snapshot(
                            "cnb-curated", URI.create(cnb.url()));
                    assertEquals(attempt == 3
                                    ? RepositoryCircuitBreaker.State.OPEN
                                    : RepositoryCircuitBreaker.State.CLOSED,
                            current.state(), "HTTP " + status + " attempt " + attempt);
                    assertEquals(attempt, current.consecutiveFailures(),
                            "HTTP " + status + " attempt " + attempt);
                }

                RepositoryCircuitBreaker.Snapshot snapshot = breaker.snapshot(
                        "cnb-curated", URI.create(cnb.url()));
                assertEquals(RepositoryCircuitBreaker.State.OPEN, snapshot.state(), "HTTP " + status);
                assertEquals(RepositoryCircuitBreaker.FailureCategory.TRANSIENT,
                        snapshot.lastFailureCategory(), "HTTP " + status);
                assertTrue(snapshot.consecutiveFailures() >= 1, "HTTP " + status);
                int cnbRequests = cnb.requests.get();

                MavenDriverResolver.ResolutionResult next = resolver(
                        urls, directProxy(), breaker, "transient-" + status + "-next")
                        .resolve(set(fixture.lock()), tempDir.resolve("transient-" + status + "-next-staging"), null);

                assertTrue(Files.isRegularFile(next.rootArtifact()));
                assertEquals(cnbRequests, cnb.requests.get(), "HTTP " + status);
                assertTrue(next.attempts().stream().anyMatch(attempt ->
                        "cnb-curated".equals(attempt.repositoryId())
                                && "circuit-open".equals(attempt.category())), "HTTP " + status);
                assertEquals(0, route.centralRequests.get(), "HTTP " + status);
            }
        }
    }

    @Test
    void unusedHalfOpenFallbackRemainsAvailableToTheNextTask() throws Exception {
        RepositoryFixture fixture = repositoryFixture("half-open-fallback");
        MutableClock clock = new MutableClock(Instant.parse("2026-08-16T00:00:00Z"));
        RepositoryCircuitBreaker breaker = new RepositoryCircuitBreaker(
                1, Duration.ofSeconds(10), clock);
        try (RouteServer route = new RouteServer(
                RouteBehavior.failure(404),
                RouteBehavior.failure(503),
                RouteBehavior.success(fixture.artifacts()))) {
            route.start();

            resolver(route.urls(), directProxy(), breaker, "half-open-fallback-a")
                    .resolve(set(fixture.lock()), tempDir.resolve("half-open-fallback-a"), null);
            assertEquals(List.of("cnb-curated", "aliyun-public", "maven-central"),
                    route.requestTrace().stream().distinct().toList());
            assertEquals(RepositoryCircuitBreaker.State.OPEN,
                    breaker.snapshot("aliyun-public", URI.create(route.urls().aliyun())).state());

            clock.advance(Duration.ofSeconds(10));
            route.setBehaviors(
                    RouteBehavior.success(fixture.artifacts()),
                    RouteBehavior.success(fixture.artifacts()),
                    RouteBehavior.success(fixture.artifacts()));
            resolver(route.urls(), directProxy(), breaker, "half-open-fallback-b")
                    .resolve(set(fixture.lock()), tempDir.resolve("half-open-fallback-b"), null);
            assertFalse(breaker.snapshot(
                    "aliyun-public", URI.create(route.urls().aliyun())).halfOpenProbeInFlight());

            int aliyunBeforeTaskC = route.aliyunRequests.get();
            int centralBeforeTaskC = route.centralRequests.get();
            route.setBehaviors(
                    RouteBehavior.failure(404),
                    RouteBehavior.success(fixture.artifacts()),
                    RouteBehavior.success(fixture.artifacts()));
            MavenDriverResolver.ResolutionResult result = resolver(
                    route.urls(), directProxy(), breaker, "half-open-fallback-c")
                    .resolve(set(fixture.lock()), tempDir.resolve("half-open-fallback-c"), null);

            assertTrue(Files.isRegularFile(result.rootArtifact()));
            assertTrue(route.aliyunRequests.get() > aliyunBeforeTaskC);
            assertEquals(centralBeforeTaskC, route.centralRequests.get());
        }
    }

    @Test
    void cnbLockIntegrityMismatchQuarantinesItAndRetriesAliyunWithIsolatedPom() throws Exception {
        RepositoryFixture fixture = repositoryFixture("demo");
        byte[] badJar = new byte[]{9, 9, 9, 9, 9};
        byte[] badPom = pom("demo", "<!-- bad but repository-checksummed descriptor -->")
                .getBytes(StandardCharsets.UTF_8);
        Map<String, byte[]> badCnb = repository(Map.of(
                path("demo", "jar"), badJar,
                path("demo", "pom"), badPom));
        RepositoryCircuitBreaker breaker = new RepositoryCircuitBreaker(
                3, Duration.ofSeconds(60), Clock.systemUTC());
        try (RouteServer route = new RouteServer(
                RouteBehavior.success(badCnb),
                RouteBehavior.success(fixture.artifacts()),
                RouteBehavior.success(fixture.artifacts()))) {
            route.start();
            MavenDriverResolver.ResolutionResult result = resolver(
                    route.urls(), directProxy(), breaker, "integrity-fallback")
                    .resolve(set(fixture.lock()), tempDir.resolve("integrity-fallback-staging"), null);

            assertTrue(Files.isRegularFile(result.rootArtifact()));
            assertEquals(sha256(new byte[]{1, 2, 3, 4, 5}), sha256(Files.readAllBytes(result.rootArtifact())));
            assertTrue(route.cnbRequests.get() > 0);
            assertTrue(route.aliyunRequests.get() > 0);
            assertEquals(0, route.centralRequests.get());
            assertTrue(result.attempts().stream().anyMatch(attempt ->
                    "cnb-curated".equals(attempt.repositoryId()) && "lock-integrity".equals(attempt.category())));
            assertEquals(RepositoryCircuitBreaker.State.OPEN,
                    breaker.snapshot("cnb-curated", URI.create(route.urls().cnb())).state());
            assertFalse(Files.exists(tempDir.resolve("integrity-fallback/.resolver-retry")));
            assertFalse(Files.exists(tempDir.resolve("integrity-fallback/repository-v1").resolve(path("demo", "jar"))));
            assertFalse(Files.exists(tempDir.resolve("integrity-fallback/repository-v1").resolve(path("demo", "pom"))));

            int cnbRequestsAfterFirstTask = route.cnbRequests.get();
            MavenDriverResolver.ResolutionResult next = resolver(
                    route.urls(), directProxy(), breaker, "integrity-next-task")
                    .resolve(set(fixture.lock()), tempDir.resolve("integrity-next-staging"), null);
            assertTrue(Files.isRegularFile(next.rootArtifact()));
            assertTrue(next.attempts().stream().anyMatch(attempt ->
                    "cnb-curated".equals(attempt.repositoryId())
                            && "circuit-open".equals(attempt.category())));
            assertEquals(cnbRequestsAfterFirstTask, route.cnbRequests.get());
            assertEquals(0, route.centralRequests.get());
        }
    }

    @Test
    void corruptLocalCacheIsRepairedOnceWithoutQuarantiningRemoteRepository() throws Exception {
        RepositoryFixture fixture = repositoryFixture("cache-repair");
        Path localVersion = tempDir.resolve("cache-repair-drivers/repository-v1/com/example/cache-repair/1.0.0");
        Files.createDirectories(localVersion);
        Files.write(localVersion.resolve("cache-repair-1.0.0.jar"), new byte[]{9, 9, 9});
        Files.writeString(localVersion.resolve("cache-repair-1.0.0.pom"), pom("cache-repair", ""));
        RepositoryCircuitBreaker breaker = new RepositoryCircuitBreaker(
                3, Duration.ofSeconds(60), Clock.systemUTC());
        try (RouteServer route = RouteServer.cnbOnly(fixture.artifacts())) {
            route.start();
            MavenDriverResolver.ResolutionResult result = resolver(
                    route.urls(), directProxy(), breaker, "cache-repair-drivers")
                    .resolve(set(fixture.lock()), tempDir.resolve("cache-repair-staging"), null);

            assertTrue(Files.isRegularFile(result.rootArtifact()));
            assertEquals(1, result.attempts().stream()
                    .filter(attempt -> "cache-repair".equals(attempt.category())).count());
            assertTrue(result.attempts().stream().noneMatch(attempt -> "lock-integrity".equals(attempt.category())));
            assertEquals(RepositoryCircuitBreaker.State.CLOSED,
                    breaker.snapshot("cnb-curated", URI.create(route.urls().cnb())).state());
            assertEquals(1, route.artifactRequests("cnb", path("cache-repair", "jar")));
        }
    }

    @Test
    void allIntegritySourcesFailOnceAndCleanRetryAndStagingDirectories() throws Exception {
        RepositoryFixture fixture = repositoryFixture("all-bad");
        Map<String, byte[]> cnb = repository(Map.of(
                path("all-bad", "jar"), new byte[]{9, 1, 1, 1, 1},
                path("all-bad", "pom"), pom("all-bad", "<!-- cnb -->").getBytes(StandardCharsets.UTF_8)));
        Map<String, byte[]> aliyun = repository(Map.of(
                path("all-bad", "jar"), new byte[]{9, 2, 2, 2, 2},
                path("all-bad", "pom"), pom("all-bad", "<!-- aliyun -->").getBytes(StandardCharsets.UTF_8)));
        Map<String, byte[]> central = repository(Map.of(
                path("all-bad", "jar"), new byte[]{9, 3, 3, 3, 3},
                path("all-bad", "pom"), pom("all-bad", "<!-- central -->").getBytes(StandardCharsets.UTF_8)));
        RepositoryCircuitBreaker breaker = new RepositoryCircuitBreaker(
                3, Duration.ofSeconds(60), Clock.systemUTC());
        try (RouteServer route = new RouteServer(
                RouteBehavior.success(cnb), RouteBehavior.success(aliyun), RouteBehavior.success(central))) {
            route.start();
            Path staging = tempDir.resolve("all-bad-staging");
            MavenDriverResolver.DriverResolutionException error = assertThrows(
                    MavenDriverResolver.DriverResolutionException.class,
                    () -> resolver(route.urls(), directProxy(), breaker, "all-bad-drivers")
                            .resolve(set(fixture.lock()), staging, null));

            assertTrue(error.getMessage().contains("SHA-256"));
            assertEquals(1, route.artifactRequests("cnb", path("all-bad", "jar")));
            assertEquals(1, route.artifactRequests("aliyun", path("all-bad", "jar")));
            assertEquals(1, route.artifactRequests("central", path("all-bad", "jar")));
            assertFalse(Files.exists(staging));
            assertFalse(Files.exists(tempDir.resolve("all-bad-drivers/.resolver-retry")));
            assertEquals(RepositoryCircuitBreaker.FailureCategory.INTEGRITY,
                    breaker.snapshot("cnb-curated", URI.create(route.urls().cnb())).lastFailureCategory());
            assertEquals(RepositoryCircuitBreaker.FailureCategory.INTEGRITY,
                    breaker.snapshot("aliyun-public", URI.create(route.urls().aliyun())).lastFailureCategory());
            assertEquals(RepositoryCircuitBreaker.FailureCategory.INTEGRITY,
                    breaker.snapshot("maven-central", URI.create(route.urls().central())).lastFailureCategory());
        }
    }

    @Test
    void resolvesAuthoritativeLockClosureWithoutPomExpansionOrValidation() throws Exception {
        byte[] rootJar = new byte[]{1, 2, 3};
        byte[] depJar = new byte[]{4, 5, 6};
        byte[] rootWithDependency = pom("root", """
                <dependencies><dependency>
                  <groupId>com.example</groupId><artifactId>dep</artifactId><version>1.0.0</version>
                  <scope>runtime</scope>
                </dependency></dependencies>
                """).getBytes(StandardCharsets.UTF_8);
        byte[] rootWithoutDependency = pom("root", "").getBytes(StandardCharsets.UTF_8);
        byte[] depPom = pom("dep", "").getBytes(StandardCharsets.UTF_8);

        Map<String, byte[]> withDependency = repository(Map.of(
                path("root", "jar"), rootJar,
                path("root", "pom"), rootWithDependency,
                path("dep", "jar"), depJar,
                path("dep", "pom"), depPom));
        try (RouteServer route = RouteServer.cnbOnly(withDependency)) {
            route.start();
            MavenDriverResolver.ResolutionResult result = resolver(
                    route.urls(), directProxy(), "extra-drivers")
                    .resolve(set(lock("root", rootJar)), tempDir.resolve("extra-staging"), null);

            assertEquals(1, result.artifacts().size());
            assertEquals("root-1.0.0.jar", result.rootArtifact().getFileName().toString());
            assertEquals(1, route.artifactRequests("cnb", path("root", "jar")));
            assertEquals(0, route.artifactRequests("cnb", path("root", "pom")));
            assertEquals(0, route.artifactRequests("cnb", path("dep", "jar")));
            assertEquals(0, route.artifactRequests("cnb", path("dep", "pom")));
            assertEquals(0, route.aliyunRequests.get());
            assertEquals(0, route.centralRequests.get());
        }

        Map<String, byte[]> withoutDependency = repository(Map.of(
                path("root", "jar"), rootJar,
                path("root", "pom"), rootWithoutDependency,
                path("dep", "jar"), depJar,
                path("dep", "pom"), depPom));
        try (RouteServer route = RouteServer.cnbOnly(withoutDependency)) {
            route.start();
            LockedArtifact rootLock = lock("root", rootJar);
            ArtifactSet lockedClosure = new ArtifactSet("locked", true, rootLock.gavec(), List.of(
                    rootLock, lock("dep", depJar)));
            MavenDriverResolver.ResolutionResult result = resolver(
                    route.urls(), directProxy(), "missing-drivers")
                    .resolve(lockedClosure, tempDir.resolve("missing-staging"), null);

            assertEquals(2, result.artifacts().size());
            assertEquals(List.of("dep", "root"), result.artifacts().stream()
                    .map(artifact -> artifact.gavec().artifactId()).toList());
            assertEquals(1, route.artifactRequests("cnb", path("root", "jar")));
            assertEquals(1, route.artifactRequests("cnb", path("dep", "jar")));
            assertEquals(0, route.artifactRequests("cnb", path("root", "pom")));
            assertEquals(0, route.artifactRequests("cnb", path("dep", "pom")));
            assertEquals(0, route.aliyunRequests.get());
            assertEquals(0, route.centralRequests.get());
        }
    }

    @Test
    void resolvesExplicitRootWhenItIsNotFirstInLockedArtifacts() throws Exception {
        byte[] rootJar = new byte[]{1, 2, 3};
        byte[] depJar = new byte[]{4, 5, 6};
        Map<String, byte[]> artifacts = repository(Map.of(
                path("root", "jar"), rootJar,
                path("root", "pom"), pom("root", """
                        <dependencies><dependency>
                          <groupId>com.example</groupId><artifactId>dep</artifactId><version>1.0.0</version>
                          <scope>runtime</scope>
                        </dependency></dependencies>
                        """).getBytes(StandardCharsets.UTF_8),
                path("dep", "jar"), depJar,
                path("dep", "pom"), pom("dep", "").getBytes(StandardCharsets.UTF_8)));
        LockedArtifact root = lock("root", rootJar);
        ArtifactSet set = new ArtifactSet("root-not-first", true, root.gavec(),
                List.of(lock("dep", depJar), root));
        try (RouteServer route = RouteServer.cnbOnly(artifacts)) {
            route.start();
            MavenDriverResolver.ResolutionResult result = resolver(route.urls(), directProxy(), "root-not-first")
                    .resolve(set, tempDir.resolve("root-not-first-staging"), null);

            assertEquals("root-1.0.0.jar", result.rootArtifact().getFileName().toString());
            assertEquals(2, result.artifacts().size());
        }
    }

    @Test
    void manualHttpProxyReceivesAuthenticatedRequestWithoutDirectConnection() throws Exception {
        RepositoryFixture fixture = repositoryFixture("proxy-demo");
        String username = "proxy-user";
        String password = "proxy-test-fixture";
        try (ProxyServer proxyServer = new ProxyServer(fixture.artifacts(), username, password)) {
            proxyServer.start();
            int unreachablePort = unusedLoopbackPort();
            String unreachable = "http://127.0.0.1:" + unreachablePort;
            RepositoryUrls urls = new RepositoryUrls(
                    unreachable + "/cnb", unreachable + "/aliyun", unreachable + "/central");
            NetworkProxyConfigService proxy = manualProxy(proxyServer.port(), username, password);

            MavenDriverResolver.ResolutionResult result = resolver(urls, proxy, "manual-proxy")
                    .resolve(set(fixture.lock()), tempDir.resolve("manual-proxy-staging"), null);

            assertTrue(Files.isRegularFile(result.rootArtifact()));
            assertTrue(proxyServer.requests.get() > 0);
            assertTrue(proxyServer.sawAuthentication.get());
            assertTrue(result.attempts().stream().noneMatch(attempt -> attempt.source().contains(password)));

            LockedArtifact wrongHash = new LockedArtifact(fixture.lock().gavec(), fixture.lock().size(),
                    "0".repeat(64), fixture.lock().canonicalSource(), fixture.lock().licenseReview());
            MavenDriverResolver.DriverResolutionException error = assertThrows(
                    MavenDriverResolver.DriverResolutionException.class,
                    () -> resolver(urls, proxy, "manual-proxy-error")
                            .resolve(set(wrongHash), tempDir.resolve("manual-proxy-error-staging"), null));
            assertFalse(error.getMessage().contains(password));
            assertFalse(error.getMessage().contains(username));
        }
    }

    @Test
    void rejectsCredentialBearingRepositoryUrlsBeforeAnyRequestWithoutEchoingSecrets() throws Exception {
        RepositoryFixture fixture = repositoryFixture("invalid-url");
        try (RouteServer route = RouteServer.cnbOnly(fixture.artifacts())) {
            route.start();
            String base = route.urls().cnb();
            List<String> invalidUrls = List.of(
                    base.replace("http://", "http://user:test-fixture-credential@"),
                    base + "?token=test-fixture-credential",
                    base + "#test-fixture-credential");

            for (int i = 0; i < invalidUrls.size(); i++) {
                int index = i;
                RepositoryUrls urls = new RepositoryUrls(
                        invalidUrls.get(index), route.urls().aliyun(), route.urls().central());
                MavenDriverResolver.DriverResolutionException error = assertThrows(
                        MavenDriverResolver.DriverResolutionException.class,
                        () -> resolver(urls, directProxy(), "invalid-url-" + index)
                                .resolve(set(fixture.lock()), tempDir.resolve("invalid-url-staging-" + index), null));
                assertFalse(error.getMessage().contains("test-fixture-credential"));
                assertFalse(error.getMessage().contains("token="));
            }
            assertEquals(0, route.totalRequests());
        }
    }

    @Test
    void rejectsPublicHttpRepositoryBeforeAnyRequest() throws Exception {
        RepositoryFixture fixture = repositoryFixture("public-http");
        try (RouteServer route = RouteServer.cnbOnly(fixture.artifacts())) {
            route.start();
            RepositoryUrls urls = new RepositoryUrls(
                    "http://repo.example.invalid/maven", route.urls().aliyun(), route.urls().central());
            MavenDriverResolver.DriverResolutionException error = assertThrows(
                    MavenDriverResolver.DriverResolutionException.class,
                    () -> resolver(urls, directProxy(), "public-http")
                            .resolve(set(fixture.lock()), tempDir.resolve("public-http-staging"), null));

            assertTrue(error.getMessage().contains("HTTPS"));
            assertFalse(error.getMessage().contains("repo.example.invalid"));
            assertEquals(0, route.totalRequests());
        }
    }

    @Test
    void rejectsSocksProxyBeforeAnyHttpRequest() throws Exception {
        RepositoryFixture fixture = repositoryFixture("socks");
        try (RouteServer route = RouteServer.cnbOnly(fixture.artifacts())) {
            route.start();
            NetworkProxyConfigService proxy = mock(NetworkProxyConfigService.class);
            NetworkProxyConfigDTO.ManualProxyConfig manual = new NetworkProxyConfigDTO.ManualProxyConfig(
                    "SOCKS5", "127.0.0.1", 1080, "user", "secret");
            when(proxy.getProxyConfig()).thenReturn(new NetworkProxyConfigDTO(
                    NetworkProxyConfigDTO.ProxyMode.MANUAL, manual));
            when(proxy.getEffectiveProxy()).thenReturn(null);

            MavenDriverResolver.DriverResolutionException error = assertThrows(
                    MavenDriverResolver.DriverResolutionException.class,
                    () -> resolver(route.urls(), proxy, "socks-drivers")
                            .resolve(set(fixture.lock()), tempDir.resolve("socks-staging"), null));

            assertTrue(error.getMessage().contains("SOCKS"));
            assertFalse(error.getMessage().contains("secret"));
            assertEquals(0, route.totalRequests());
        }
    }

    @Test
    void resolveReadsDynamicRepositoryOrderForEveryTask() throws Exception {
        RepositoryFixture fixture = repositoryFixture("dynamic-order");
        try (RouteServer route = new RouteServer(
                RouteBehavior.success(fixture.artifacts()),
                RouteBehavior.success(fixture.artifacts()),
                RouteBehavior.success(fixture.artifacts()))) {
            route.start();
            DriverDownloadConfigService config = mock(DriverDownloadConfigService.class);
            when(config.resolvedRepositories()).thenReturn(List.of(
                    new DriverDownloadConfigService.Repository("maven-central", route.urls().central()),
                    new DriverDownloadConfigService.Repository("cnb-curated", route.urls().cnb()),
                    new DriverDownloadConfigService.Repository("aliyun-public", route.urls().aliyun())));
            MavenDriverResolver.Settings settings = new MavenDriverResolver.Settings(
                    tempDir.resolve("dynamic-order-drivers"), route.urls().cnb(), route.urls().aliyun(),
                    route.urls().central(), Duration.ofSeconds(2), Duration.ofSeconds(3));
            MavenDriverResolver resolver = new MavenDriverResolver(directProxy(), config,
                    new RepositoryCircuitBreaker(3, Duration.ofSeconds(60), Clock.systemUTC()), settings);

            resolver.resolve(set(fixture.lock()), tempDir.resolve("dynamic-order-staging"), null);

            assertTrue(route.centralRequests.get() > 0);
            assertEquals(0, route.cnbRequests.get());
            assertEquals(0, route.aliyunRequests.get());
        }
    }

    @Test
    void streamsRealLockTransferAttemptAndResolvedTelemetry() throws Exception {
        RepositoryFixture fixture = repositoryFixture("telemetry");
        List<DriverDownloadTelemetry> snapshots = new CopyOnWriteArrayList<>();
        DriverDownloadTaskProgressListener listener = new DriverDownloadTaskProgressListener() {
            @Override
            public void onStage(String stage, String message, boolean cancelable,
                                Long completedUnits, Long totalUnits) {
            }

            @Override
            public boolean isCancellationRequested() {
                return false;
            }

            @Override
            public void onTelemetry(DriverDownloadTelemetry telemetry) {
                snapshots.add(telemetry);
            }
        };
        try (RouteServer route = new RouteServer(
                RouteBehavior.failure(404),
                RouteBehavior.success(fixture.artifacts()),
                RouteBehavior.success(fixture.artifacts()))) {
            route.start();

            MavenDriverResolver.ResolutionResult result = resolver(route.urls(), directProxy(), "telemetry-drivers")
                    .resolve(set(fixture.lock()), tempDir.resolve("telemetry-staging"), listener);

            DriverDownloadTelemetry first = snapshots.get(0);
            DriverDownloadTelemetry last = snapshots.get(snapshots.size() - 1);
            String canonical = fixture.lock().gavec().canonical();
            String aliyunOrigin = DriverTelemetrySanitizer.safeOrigin(route.urls().aliyun());
            assertEquals(fixture.lock().size(), first.expectedBytes());
            assertEquals(Map.of(canonical, fixture.lock().sha256()), first.expectedSha256());
            assertEquals(fixture.lock().size(), result.transferredBytes());
            assertEquals(fixture.lock().size(), last.transferredBytes());
            assertEquals(List.of("cnb-curated", "aliyun-public"), last.repositoryAttempts().stream()
                    .map(DriverDownloadTelemetry.RepositoryAttempt::repositoryId).toList());
            assertEquals(List.of("miss", "success"), last.repositoryAttempts().stream()
                    .map(DriverDownloadTelemetry.RepositoryAttempt::category).toList());
            assertEquals(List.of(false, true), last.repositoryAttempts().stream()
                    .map(DriverDownloadTelemetry.RepositoryAttempt::success).toList());
            assertEquals(aliyunOrigin, last.actualSource());
            assertEquals(Map.of(canonical, fixture.lock().sha256()), last.actualSha256());
            assertEquals(fixture.lock().sha256(), result.artifacts().get(0).sha256());
            assertEquals(aliyunOrigin, result.artifacts().get(0).source());
            assertEquals(1, route.artifactRequests("cnb", path("telemetry", "jar")));
            assertEquals(1, route.artifactRequests("aliyun", path("telemetry", "jar")));
            assertEquals(0, route.artifactRequests("central", path("telemetry", "jar")));
            assertEquals(0, route.artifactRequests("cnb", path("telemetry", "pom")));
            assertEquals(0, route.artifactRequests("aliyun", path("telemetry", "pom")));
            assertEquals(0, route.artifactRequests("central", path("telemetry", "pom")));
            assertEquals(0, route.centralRequests.get());
            assertTrue(last.repositoryAttempts().stream().allMatch(attempt ->
                    !attempt.origin().contains("/cnb") && !attempt.origin().contains("/aliyun")
                            && !attempt.origin().contains("?") && !attempt.origin().contains("@")));
        }
    }

    @Test
    void resolvesExactUncuratedRuntimeClosureWithoutClaimingExpectedHashes() throws Exception {
        byte[] rootJar = new byte[]{1, 2, 3};
        byte[] depJar = new byte[]{4, 5, 6};
        Map<String, byte[]> artifacts = repository(Map.of(
                path("legacy-root", "jar"), rootJar,
                path("legacy-root", "pom"), pom("legacy-root", """
                        <dependencies><dependency>
                          <groupId>com.example</groupId><artifactId>legacy-dep</artifactId><version>1.0.0</version>
                          <scope>runtime</scope>
                        </dependency></dependencies>
                        """).getBytes(StandardCharsets.UTF_8),
                path("legacy-dep", "jar"), depJar,
                path("legacy-dep", "pom"), pom("legacy-dep", "").getBytes(StandardCharsets.UTF_8)));
        List<DriverDownloadTelemetry> snapshots = new CopyOnWriteArrayList<>();
        DriverDownloadTaskProgressListener listener = new DriverDownloadTaskProgressListener() {
            @Override
            public void onStage(String stage, String message, boolean cancelable,
                                Long completedUnits, Long totalUnits) {
            }

            @Override
            public boolean isCancellationRequested() {
                return false;
            }

            @Override
            public void onTelemetry(DriverDownloadTelemetry telemetry) {
                snapshots.add(telemetry);
            }
        };
        try (RouteServer route = RouteServer.cnbOnly(artifacts)) {
            route.start();
            MavenDriverResolver.ResolutionResult result = resolver(route.urls(), directProxy(), "legacy-exact")
                    .resolveRelease("com.example:legacy-root:1.0.0",
                            tempDir.resolve("legacy-exact-staging"), listener);

            assertEquals("legacy-root-1.0.0.jar", result.rootArtifact().getFileName().toString());
            assertEquals(2, result.artifacts().size());
            assertTrue(result.artifacts().stream().allMatch(artifact -> artifact.sha256() != null));
            assertFalse(snapshots.isEmpty());
            assertEquals(null, snapshots.get(0).expectedBytes());
            assertEquals(null, snapshots.get(0).expectedSha256());
            DriverDownloadTelemetry last = snapshots.get(snapshots.size() - 1);
            assertEquals(2, last.actualSha256().size());
            assertTrue(last.transferredBytes() > 0);
        }
    }

    @Test
    void rejectsDynamicUncuratedVersionBeforeAnyNetworkRequest() throws Exception {
        RepositoryFixture fixture = repositoryFixture("dynamic-legacy");
        try (RouteServer route = RouteServer.cnbOnly(fixture.artifacts())) {
            route.start();
            MavenDriverResolver resolver = resolver(route.urls(), directProxy(), "dynamic-legacy");
            for (String coordinates : List.of(
                    "com.example:dynamic-legacy:LATEST",
                    "com.example:dynamic-legacy:1.0-SNAPSHOT",
                    "com.example:dynamic-legacy:[1.0,2.0)")) {
                assertThrows(MavenDriverResolver.DriverResolutionException.class,
                        () -> resolver.resolveRelease(coordinates,
                                tempDir.resolve("dynamic-legacy-staging"), null));
            }
            assertEquals(0, route.totalRequests());
        }
    }

    @Test
    void uncuratedResolutionHonorsCancellationBeforeNetworkRequest() throws Exception {
        RepositoryFixture fixture = repositoryFixture("cancel-legacy");
        DriverDownloadTaskProgressListener listener = new DriverDownloadTaskProgressListener() {
            @Override
            public void onStage(String stage, String message, boolean cancelable,
                                Long completedUnits, Long totalUnits) {
            }

            @Override
            public boolean isCancellationRequested() {
                return true;
            }
        };
        try (RouteServer route = RouteServer.cnbOnly(fixture.artifacts())) {
            route.start();
            assertThrows(java.util.concurrent.CancellationException.class,
                    () -> resolver(route.urls(), directProxy(), "cancel-legacy")
                            .resolveRelease("com.example:cancel-legacy:1.0.0",
                                    tempDir.resolve("cancel-legacy-staging"), listener));
            assertEquals(0, route.totalRequests());
            assertFalse(Files.exists(tempDir.resolve("cancel-legacy-staging")));
        }
    }

    @Test
    void postInitiationAbortWithoutTerminalCallbackReleasesHalfOpenReservation() throws Exception {
        RepositoryFixture fixture = repositoryFixture("cancel-half-open");
        MutableClock clock = new MutableClock(Instant.parse("2026-08-16T00:00:00Z"));
        RepositoryCircuitBreaker breaker = new RepositoryCircuitBreaker(
                1, Duration.ofSeconds(10), clock);
        try (RouteServer route = RouteServer.cnbOnly(fixture.artifacts())) {
            route.start();
            URI cnb = URI.create(route.urls().cnb());
            RepositoryCircuitBreaker.Permit initial = breaker.acquire("cnb-curated", cnb);
            assertTrue(initial.acquired());
            breaker.recordFailure("cnb-curated", cnb, initial,
                    RepositoryCircuitBreaker.FailureCategory.TRANSIENT);
            clock.advance(Duration.ofSeconds(10));
            DriverDownloadTaskProgressListener listener = new DriverDownloadTaskProgressListener() {
                @Override
                public void onStage(String stage, String message, boolean cancelable,
                                    Long completedUnits, Long totalUnits) {
                    throw new ProbeAbortedAfterInitiation();
                }

                @Override
                public boolean isCancellationRequested() {
                    return false;
                }
            };

            assertThrows(ProbeAbortedAfterInitiation.class,
                    () -> resolver(route.urls(), directProxy(), breaker, "cancel-half-open")
                            .resolveRelease("com.example:cancel-half-open:1.0.0",
                                    tempDir.resolve("cancel-half-open-staging"), listener));

            RepositoryCircuitBreaker.Snapshot snapshot = breaker.snapshot("cnb-curated", cnb);
            assertEquals(RepositoryCircuitBreaker.State.HALF_OPEN, snapshot.state());
            assertFalse(snapshot.halfOpenProbeInFlight());
            assertTrue(breaker.acquire("cnb-curated", cnb).acquired());
        }
    }

    @Test
    void blankCnbUrlOmitsCnbAndKeepsAliyunCentralFallbacks() {
        MavenDriverResolver.Settings settings = MavenDriverResolver.Settings.fromConfiguration(
                tempDir.resolve("blank-cnb"), "", "", "", "",
                Duration.ofSeconds(2), Duration.ofSeconds(3));
        MavenDriverResolver resolver = new MavenDriverResolver(directProxy(),
                new RepositoryCircuitBreaker(3, Duration.ofSeconds(60), Clock.systemUTC()), settings);

        assertEquals(List.of("aliyun-public", "maven-central"),
                resolver.repositorySpecs().stream().map(MavenDriverResolver.RepositorySpec::id).toList());
        assertEquals("https://maven.aliyun.com/repository/public", resolver.repositorySpecs().get(0).url());
        assertEquals("https://repo.maven.apache.org/maven2", resolver.repositorySpecs().get(1).url());
    }

    @Test
    void legacyRepositoriesMapOnlyAliyunAndCentralAfterCnbWhileStructuredValuesWin() {
        MavenDriverResolver.Settings legacy = MavenDriverResolver.Settings.fromConfiguration(
                tempDir.resolve("legacy-order"), "https://cnb.example.invalid/maven", "", "",
                "https://evil.example.invalid/maven,https://repo1.maven.org/maven2,"
                        + "https://maven.aliyun.com/repository/legacy",
                Duration.ofSeconds(2), Duration.ofSeconds(3));
        MavenDriverResolver resolver = new MavenDriverResolver(directProxy(),
                new RepositoryCircuitBreaker(3, Duration.ofSeconds(60), Clock.systemUTC()), legacy);

        assertEquals("https://maven.aliyun.com/repository/legacy", legacy.aliyunUrl());
        assertEquals("https://repo.maven.apache.org/maven2", legacy.centralUrl());
        assertEquals(List.of("cnb-curated", "aliyun-public", "maven-central"),
                resolver.repositorySpecs().stream().map(MavenDriverResolver.RepositorySpec::id).toList());
        assertTrue(resolver.repositorySpecs().stream()
                .noneMatch(spec -> spec.url().contains("evil.example.invalid")));

        MavenDriverResolver.Settings structured = MavenDriverResolver.Settings.fromConfiguration(
                tempDir.resolve("structured-order"), "", "https://structured.aliyun.invalid/maven",
                "https://structured.central.invalid/maven",
                "https://repo1.maven.org/maven2,https://maven.aliyun.com/repository/public",
                Duration.ofSeconds(2), Duration.ofSeconds(3));
        assertEquals("https://structured.aliyun.invalid/maven", structured.aliyunUrl());
        assertEquals("https://structured.central.invalid/maven", structured.centralUrl());
    }

    private MavenDriverResolver resolver(RepositoryUrls urls, NetworkProxyConfigService proxy, String drivers) {
        RepositoryCircuitBreaker breaker = new RepositoryCircuitBreaker(3, Duration.ofSeconds(60), Clock.systemUTC());
        return resolver(urls, proxy, breaker, drivers);
    }

    private MavenDriverResolver resolver(RepositoryUrls urls, NetworkProxyConfigService proxy,
                                         RepositoryCircuitBreaker breaker, String drivers) {
        MavenDriverResolver.Settings settings = new MavenDriverResolver.Settings(tempDir.resolve(drivers),
                urls.cnb(), urls.aliyun(), urls.central(), Duration.ofSeconds(2), Duration.ofSeconds(3));
        return new MavenDriverResolver(proxy, breaker, settings);
    }

    private NetworkProxyConfigService directProxy() {
        NetworkProxyConfigService proxy = mock(NetworkProxyConfigService.class);
        when(proxy.getProxyConfig()).thenReturn(new NetworkProxyConfigDTO(NetworkProxyConfigDTO.ProxyMode.DIRECT, null));
        when(proxy.getEffectiveProxy()).thenReturn(null);
        return proxy;
    }

    private NetworkProxyConfigService manualProxy(int port, String username, String password) {
        NetworkProxyConfigService proxy = mock(NetworkProxyConfigService.class);
        NetworkProxyConfigDTO.ManualProxyConfig manual = new NetworkProxyConfigDTO.ManualProxyConfig(
                "HTTP", "127.0.0.1", port, username, password);
        when(proxy.getProxyConfig()).thenReturn(new NetworkProxyConfigDTO(
                NetworkProxyConfigDTO.ProxyMode.MANUAL, manual));
        when(proxy.getEffectiveProxy()).thenReturn(null);
        return proxy;
    }

    private static ArtifactSet set(LockedArtifact root) {
        return new ArtifactSet("locked", true, root.gavec(), List.of(root));
    }

    private static ArtifactSet vendorSet(byte[] content) throws Exception {
        // Routing tests use a small fake HTTP body; the registry model separately enforces the
        // immutable official size/SHA tuple before a VENDOR_DIRECT lock reaches the resolver.
        LockedArtifact artifact = mock(LockedArtifact.class);
        when(artifact.gavec()).thenReturn(ATHENA_SYNTHETIC_GAVEC);
        when(artifact.size()).thenReturn((long) content.length);
        when(artifact.sha256()).thenReturn(sha256(content));
        when(artifact.canonicalSource()).thenReturn(ATHENA_VENDOR_URL);
        when(artifact.sourceType()).thenReturn(ArtifactSourceType.VENDOR_DIRECT);
        when(artifact.effectiveSourceType()).thenReturn(ArtifactSourceType.VENDOR_DIRECT);
        return new ArtifactSet(ATHENA_SET_ID, true, ATHENA_SYNTHETIC_GAVEC, List.of(artifact));
    }

    private static DriverDownloadTaskProgressListener telemetryListener(
            List<DriverDownloadTelemetry> snapshots) {
        return new DriverDownloadTaskProgressListener() {
            @Override
            public void onStage(String stage, String message, boolean cancelable,
                                Long completedUnits, Long totalUnits) {
            }

            @Override
            public boolean isCancellationRequested() {
                return false;
            }

            @Override
            public void onTelemetry(DriverDownloadTelemetry telemetry) {
                snapshots.add(telemetry);
            }
        };
    }

    private static LockedArtifact lock(String artifact, byte[] content) throws Exception {
        Gavec gavec = new Gavec("com.example", artifact, "1.0.0", "jar", "");
        CuratedLicenseReview review = new CuratedLicenseReview("MIT", "APPROVED", true,
                List.of("https://licenses.example.invalid/" + artifact));
        return new LockedArtifact(gavec, content.length, sha256(content),
                "https://repo.maven.apache.org/maven2/com/example/" + artifact + "/1.0.0/"
                        + artifact + "-1.0.0.jar",
                review);
    }

    private static RepositoryFixture repositoryFixture(String artifact) throws Exception {
        byte[] jar = new byte[]{1, 2, 3, 4, 5};
        Map<String, byte[]> artifacts = repository(Map.of(
                path(artifact, "jar"), jar,
                path(artifact, "pom"), pom(artifact, "").getBytes(StandardCharsets.UTF_8)));
        return new RepositoryFixture(artifacts, lock(artifact, jar));
    }

    private static String pom(String artifact, String body) {
        return """
                <project>
                  <modelVersion>4.0.0</modelVersion>
                  <groupId>com.example</groupId><artifactId>%s</artifactId><version>1.0.0</version>
                  %s
                </project>
                """.formatted(artifact, body);
    }

    private static String path(String artifact, String extension) {
        return "com/example/" + artifact + "/1.0.0/" + artifact + "-1.0.0." + extension;
    }

    private static String athenaPath(String extension) {
        return "com/magicsqlai/curated/vendor/amazon/athena/athena-jdbc-with-dependencies/3.7.0/"
                + "athena-jdbc-with-dependencies-3.7.0." + extension;
    }

    private static Map<String, byte[]> repository(Map<String, byte[]> source) throws Exception {
        Map<String, byte[]> result = new HashMap<>(source);
        for (Map.Entry<String, byte[]> entry : source.entrySet()) {
            result.put(entry.getKey() + ".sha1", sha1(entry.getValue()).getBytes(StandardCharsets.US_ASCII));
        }
        return result;
    }

    private static String sha256(byte[] bytes) throws Exception {
        return HexFormat.of().formatHex(MessageDigest.getInstance("SHA-256").digest(bytes));
    }

    private static String sha1(byte[] bytes) throws Exception {
        return HexFormat.of().formatHex(MessageDigest.getInstance("SHA-1").digest(bytes));
    }

    private static int unusedLoopbackPort() throws IOException {
        try (ServerSocket socket = new ServerSocket(0, 1, InetAddress.getLoopbackAddress())) {
            return socket.getLocalPort();
        }
    }

    private record RepositoryFixture(Map<String, byte[]> artifacts, LockedArtifact lock) {
    }

    private record RepositoryUrls(String cnb, String aliyun, String central) {
    }

    private record RouteBehavior(int status, Map<String, byte[]> artifacts) {
        static RouteBehavior success(Map<String, byte[]> artifacts) {
            return new RouteBehavior(200, artifacts);
        }

        static RouteBehavior failure(int status) {
            return new RouteBehavior(status, Map.of());
        }
    }

    private static final class RouteServer implements AutoCloseable {
        private volatile RouteBehavior cnb;
        private volatile RouteBehavior aliyun;
        private volatile RouteBehavior central;
        private final HttpServer server;
        private final AtomicInteger cnbRequests = new AtomicInteger();
        private final AtomicInteger aliyunRequests = new AtomicInteger();
        private final AtomicInteger centralRequests = new AtomicInteger();
        private final Map<String, AtomicInteger> artifactRequests = new ConcurrentHashMap<>();
        private final List<String> requestTrace = new CopyOnWriteArrayList<>();

        private RouteServer(RouteBehavior cnb, RouteBehavior aliyun, RouteBehavior central) throws IOException {
            this.cnb = cnb;
            this.aliyun = aliyun;
            this.central = central;
            server = HttpServer.create(new InetSocketAddress(InetAddress.getLoopbackAddress(), 0), 0);
            server.createContext("/", this::handle);
        }

        static RouteServer cnbOnly(Map<String, byte[]> artifacts) throws IOException {
            return new RouteServer(RouteBehavior.success(artifacts),
                    RouteBehavior.failure(404), RouteBehavior.failure(404));
        }

        void start() {
            server.start();
        }

        RepositoryUrls urls() {
            String base = "http://127.0.0.1:" + server.getAddress().getPort();
            return new RepositoryUrls(base + "/cnb", base + "/aliyun", base + "/central");
        }

        int totalRequests() {
            return cnbRequests.get() + aliyunRequests.get() + centralRequests.get();
        }

        void setBehaviors(RouteBehavior cnb, RouteBehavior aliyun,
                          RouteBehavior central) {
            this.cnb = cnb;
            this.aliyun = aliyun;
            this.central = central;
        }

        List<String> requestTrace() {
            return List.copyOf(requestTrace);
        }

        int artifactRequests(String repository, String artifactPath) {
            AtomicInteger count = artifactRequests.get(repository + "/" + artifactPath);
            return count == null ? 0 : count.get();
        }

        private void handle(HttpExchange exchange) throws IOException {
            String path = exchange.getRequestURI().getPath();
            if (path.startsWith("/cnb/")) {
                cnbRequests.incrementAndGet();
                requestTrace.add("cnb-curated");
                respondAndCount(exchange, "cnb", cnb, path.substring("/cnb/".length()));
            } else if (path.startsWith("/aliyun/")) {
                aliyunRequests.incrementAndGet();
                requestTrace.add("aliyun-public");
                respondAndCount(exchange, "aliyun", aliyun, path.substring("/aliyun/".length()));
            } else if (path.startsWith("/central/")) {
                centralRequests.incrementAndGet();
                requestTrace.add("maven-central");
                respondAndCount(exchange, "central", central, path.substring("/central/".length()));
            } else {
                send(exchange, 404, new byte[0]);
            }
        }

        private void respondAndCount(HttpExchange exchange, String repository,
                                     RouteBehavior behavior, String key) throws IOException {
            artifactRequests.computeIfAbsent(repository + "/" + key, ignored -> new AtomicInteger())
                    .incrementAndGet();
            respond(exchange, behavior, key);
        }

        private static void respond(HttpExchange exchange, RouteBehavior behavior, String key) throws IOException {
            if (behavior.status() != 200) {
                if (behavior.status() == 429 || behavior.status() >= 500) {
                    exchange.getResponseHeaders().add("Retry-After", "0");
                }
                send(exchange, behavior.status(), new byte[0]);
                return;
            }
            byte[] body = behavior.artifacts().get(key);
            send(exchange, body == null ? 404 : 200, body == null ? new byte[0] : body);
        }

        @Override
        public void close() {
            server.stop(0);
        }
    }

    private static final class StatusServer implements AutoCloseable {
        private final int status;
        private final HttpServer server;
        private final AtomicInteger requests = new AtomicInteger();

        private StatusServer(int status) throws IOException {
            this.status = status;
            server = HttpServer.create(new InetSocketAddress(InetAddress.getLoopbackAddress(), 0), 0);
            server.createContext("/", this::handle);
        }

        void start() {
            server.start();
        }

        String url() {
            return "http://127.0.0.1:" + server.getAddress().getPort() + "/cnb";
        }

        private void handle(HttpExchange exchange) throws IOException {
            requests.incrementAndGet();
            exchange.getResponseHeaders().add("Retry-After", "0");
            send(exchange, status, new byte[0]);
        }

        @Override
        public void close() {
            server.stop(0);
        }
    }

    private static final class SlowServer implements AutoCloseable {
        private final Duration delay;
        private final Map<String, byte[]> artifacts;
        private final HttpServer server;
        private final AtomicInteger requests = new AtomicInteger();

        private SlowServer(Duration delay, Map<String, byte[]> artifacts) throws IOException {
            this.delay = delay;
            this.artifacts = artifacts;
            server = HttpServer.create(new InetSocketAddress(InetAddress.getLoopbackAddress(), 0), 0);
            server.createContext("/", this::handle);
        }

        void start() {
            server.start();
        }

        String url() {
            return "http://127.0.0.1:" + server.getAddress().getPort() + "/aliyun";
        }

        private void handle(HttpExchange exchange) throws IOException {
            requests.incrementAndGet();
            try {
                Thread.sleep(delay.toMillis());
            } catch (InterruptedException e) {
                Thread.currentThread().interrupt();
            }
            String path = exchange.getRequestURI().getPath();
            String key = path.startsWith("/aliyun/")
                    ? path.substring("/aliyun/".length()) : "";
            byte[] body = artifacts.get(key);
            send(exchange, body == null ? 404 : 200,
                    body == null ? new byte[0] : body);
        }

        @Override
        public void close() {
            server.stop(0);
        }
    }

    private static final class MutableClock extends Clock {
        private Instant instant;

        private MutableClock(Instant instant) {
            this.instant = instant;
        }

        void advance(Duration duration) {
            instant = instant.plus(duration);
        }

        @Override
        public ZoneId getZone() {
            return ZoneId.of("UTC");
        }

        @Override
        public Clock withZone(ZoneId zone) {
            return this;
        }

        @Override
        public Instant instant() {
            return instant;
        }
    }

    private static final class ProbeAbortedAfterInitiation extends Error {
    }

    private static final class ProxyServer implements AutoCloseable {
        private final Map<String, byte[]> artifacts;
        private final String expectedAuthorization;
        private final HttpServer server;
        private final AtomicInteger requests = new AtomicInteger();
        private final AtomicBoolean sawAuthentication = new AtomicBoolean();

        private ProxyServer(Map<String, byte[]> artifacts, String username, String password) throws IOException {
            this.artifacts = artifacts;
            this.expectedAuthorization = "Basic " + Base64.getEncoder().encodeToString(
                    (username + ":" + password).getBytes(StandardCharsets.UTF_8));
            server = HttpServer.create(new InetSocketAddress(InetAddress.getLoopbackAddress(), 0), 0);
            server.createContext("/", this::handle);
        }

        void start() {
            server.start();
        }

        int port() {
            return server.getAddress().getPort();
        }

        private void handle(HttpExchange exchange) throws IOException {
            requests.incrementAndGet();
            String authorization = exchange.getRequestHeaders().getFirst("Proxy-Authorization");
            if (!expectedAuthorization.equals(authorization)) {
                exchange.getResponseHeaders().add("Proxy-Authenticate", "Basic realm=\"resolver-test\"");
                send(exchange, 407, new byte[0]);
                return;
            }
            sawAuthentication.set(true);
            String path = exchange.getRequestURI().getPath();
            String key = path.startsWith("/cnb/") ? path.substring("/cnb/".length()) : "";
            byte[] body = artifacts.get(key);
            send(exchange, body == null ? 404 : 200, body == null ? new byte[0] : body);
        }

        @Override
        public void close() {
            server.stop(0);
        }
    }

    private static void send(HttpExchange exchange, int status, byte[] body) throws IOException {
        exchange.sendResponseHeaders(status, body.length);
        try (var output = exchange.getResponseBody()) {
            output.write(body);
        } finally {
            exchange.close();
        }
    }
}
