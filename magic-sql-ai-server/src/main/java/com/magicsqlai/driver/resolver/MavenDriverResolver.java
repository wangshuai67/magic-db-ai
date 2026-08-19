package com.magicsqlai.driver.resolver;

import com.magicsqlai.driver.registry.ArtifactSet;
import com.magicsqlai.driver.registry.ArtifactSourceType;
import com.magicsqlai.driver.registry.Gavec;
import com.magicsqlai.driver.registry.LockedArtifact;
import com.magicsqlai.dto.DriverDownloadTelemetry;
import com.magicsqlai.dto.NetworkProxyConfigDTO;
import com.magicsqlai.dto.SystemProxyInfo;
import com.magicsqlai.service.DriverDownloadConfigService;
import com.magicsqlai.service.DriverDownloadTaskProgressListener;
import com.magicsqlai.service.NetworkProxyConfigService;
import org.apache.maven.repository.internal.MavenRepositorySystemUtils;
import org.eclipse.aether.DefaultRepositorySystemSession;
import org.eclipse.aether.RepositorySystem;
import org.eclipse.aether.artifact.Artifact;
import org.eclipse.aether.collection.CollectRequest;
import org.eclipse.aether.graph.Dependency;
import org.eclipse.aether.impl.MetadataResolver;
import org.eclipse.aether.impl.RepositoryEventDispatcher;
import org.eclipse.aether.impl.VersionRangeResolver;
import org.eclipse.aether.impl.VersionResolver;
import org.eclipse.aether.repository.Authentication;
import org.eclipse.aether.repository.LocalRepository;
import org.eclipse.aether.repository.Proxy;
import org.eclipse.aether.repository.RemoteRepository;
import org.eclipse.aether.repository.RepositoryPolicy;
import org.eclipse.aether.resolution.ArtifactRequest;
import org.eclipse.aether.resolution.ArtifactResult;
import org.eclipse.aether.resolution.DependencyRequest;
import org.eclipse.aether.resolution.DependencyResult;
import org.eclipse.aether.resolution.VersionRangeResolutionException;
import org.eclipse.aether.resolution.VersionRangeResult;
import org.eclipse.aether.resolution.VersionResolutionException;
import org.eclipse.aether.resolution.VersionResult;
import org.eclipse.aether.spi.synccontext.SyncContextFactory;
import org.eclipse.aether.supplier.RepositorySystemSupplier;
import org.eclipse.aether.transfer.ArtifactNotFoundException;
import org.eclipse.aether.transfer.TransferCancelledException;
import org.eclipse.aether.transfer.TransferEvent;
import org.eclipse.aether.transfer.TransferListener;
import org.eclipse.aether.util.filter.DependencyFilterUtils;
import org.eclipse.aether.util.graph.selector.AndDependencySelector;
import org.eclipse.aether.util.graph.selector.ExclusionDependencySelector;
import org.eclipse.aether.util.graph.selector.OptionalDependencySelector;
import org.eclipse.aether.util.graph.selector.ScopeDependencySelector;
import org.eclipse.aether.util.repository.AuthenticationBuilder;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Component;

import java.io.IOException;
import java.io.InputStream;
import java.net.URI;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.StandardCopyOption;
import java.security.MessageDigest;
import java.time.Duration;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import java.util.concurrent.CancellationException;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.CopyOnWriteArrayList;
import java.util.concurrent.atomic.AtomicLong;
import java.util.regex.Pattern;

@Component
public class MavenDriverResolver {

    private static final Logger log = LoggerFactory.getLogger(MavenDriverResolver.class);
    private static final Pattern FORBIDDEN_VERSION = Pattern.compile(
            "(?i).*(SNAPSHOT|[\\[\\](){}+*]).*");

    private final NetworkProxyConfigService proxyConfigService;
    private final DriverDownloadConfigService downloadConfigService;
    private final RepositoryCircuitBreaker circuitBreaker;
    private final Settings settings;

    @Autowired
    public MavenDriverResolver(
            NetworkProxyConfigService proxyConfigService,
            DriverDownloadConfigService downloadConfigService,
            RepositoryCircuitBreaker circuitBreaker,
            @Value("${app.drivers.dir:./drivers}") String driversDir,
            @Value("${app.drivers.repositories.cnb-url:}") String cnbUrl,
            @Value("${app.drivers.repositories.aliyun-url:}") String aliyunUrl,
            @Value("${app.drivers.repositories.central-url:}") String centralUrl,
            @Value("${app.drivers.maven-repositories:https://repo1.maven.org/maven2,https://maven.aliyun.com/repository/public}") String legacyRepositories,
            @Value("${app.drivers.timeouts.connect:20s}") Duration connectTimeout,
            @Value("${app.drivers.timeouts.request:60s}") Duration requestTimeout) {
        this(proxyConfigService, downloadConfigService, circuitBreaker,
                Settings.fromConfiguration(Path.of(driversDir), cnbUrl, aliyunUrl, centralUrl,
                        legacyRepositories, connectTimeout, requestTimeout));
    }

    public MavenDriverResolver(NetworkProxyConfigService proxyConfigService,
                               RepositoryCircuitBreaker circuitBreaker,
                               Settings settings) {
        this(proxyConfigService, null, circuitBreaker, settings);
    }

    public MavenDriverResolver(NetworkProxyConfigService proxyConfigService,
                               DriverDownloadConfigService downloadConfigService,
                               RepositoryCircuitBreaker circuitBreaker,
                               Settings settings) {
        this.proxyConfigService = proxyConfigService;
        this.downloadConfigService = downloadConfigService;
        this.circuitBreaker = circuitBreaker;
        this.settings = settings;
    }

    public ResolutionResult resolve(ArtifactSet lockedSet, Path stagingDirectory,
                                    DriverDownloadTaskProgressListener taskListener) {
        if (lockedSet == null || lockedSet.artifacts() == null || lockedSet.artifacts().isEmpty()) {
            throw new DriverResolutionException("审核驱动依赖锁为空");
        }
        validateFixedVersions(lockedSet);
        Path staging = stagingDirectory.toAbsolutePath().normalize();
        Path driversDirectory = settings.driversDirectory().toAbsolutePath().normalize();
        Path primaryLocalRepository = driversDirectory.resolve("repository-v1");
        Path retryRoot = driversDirectory.resolve(".resolver-retry").resolve(UUID.randomUUID().toString());
        List<RepositorySpec> configuredRepositories = repositorySpecs(lockedSet);
        RepositorySystem system = new FixedVersionRepositorySystemSupplier().get();
        List<RepositoryAttempt> attempts = new CopyOnWriteArrayList<>();
        TelemetryTracker telemetry = new TelemetryTracker(lockedSet, taskListener, attempts);
        Set<String> integrityQuarantine = new LinkedHashSet<>();
        boolean localCacheRepairUsed = false;
        IntegrityFailure lastIntegrityFailure = null;
        int round = 0;
        try {
            Proxy proxy = currentProxy();
            while (round <= configuredRepositories.size() + 1) {
                checkCanceled(taskListener);
                deleteStaging(staging);
                Files.createDirectories(staging);
                Path roundLocalRepository = round == 0
                        ? primaryLocalRepository : retryRoot.resolve("round-" + round);
                SessionTelemetry sessionTelemetry = new SessionTelemetry(
                        taskListener, circuitBreaker, telemetry);
                DefaultRepositorySystemSession session = newSession(system, sessionTelemetry, roundLocalRepository);
                List<ProbeReservation> reservations = new ArrayList<>();
                try {
                    List<RemoteRepository> repositories = repositories(
                            proxy, integrityQuarantine, configuredRepositories, telemetry, reservations);
                    sessionTelemetry.register(reservations);
                    if (repositories.isEmpty()) {
                        if (lastIntegrityFailure != null) {
                            throw new DriverResolutionException(lastIntegrityFailure.getMessage(), lastIntegrityFailure);
                        }
                        throw new DriverResolutionException("没有可用的 Maven 仓库");
                    }

                    // The reviewed lock is the authoritative closure. Do not re-derive it from the
                    // root POM at install time: optional/scope interpretation differs across Maven
                    // implementations and can change after publication. Resolve every exact locked
                    // GAVEC directly, then verify size/SHA and root membership below.
                    List<ArtifactRequest> artifactRequests = lockedSet.artifacts().stream()
                            .map(lock -> new ArtifactRequest(lock.gavec().toArtifact(), repositories, null))
                            .toList();
                    List<ArtifactResult> artifactResults = system.resolveArtifacts(session, artifactRequests);
                    try {
                        ResolutionResult result = stageAndVerifyLock(lockedSet,
                                artifactResults, staging, attempts, telemetry.transferredBytes());
                        telemetry.resolved(result);
                        return result;
                    } catch (IntegrityFailure integrityFailure) {
                        lastIntegrityFailure = integrityFailure;
                        deleteStaging(staging);
                        checkCanceled(taskListener);
                        deleteBadLocalCache(roundLocalRepository, integrityFailure.lock().gavec(),
                                integrityFailure.downloaded());
                        String safeMessage = DriverTelemetrySanitizer.safeMessage(integrityFailure.getMessage());
                        if (integrityFailure.result().getRepository() instanceof RemoteRepository remote) {
                            if (!integrityQuarantine.add(remote.getId())) {
                                throw new DriverResolutionException(safeMessage, integrityFailure);
                            }
                            URI safeUri = validateRepositoryUri(
                                    new RepositorySpec(remote.getId(), remote.getUrl()));
                            sessionTelemetry.recordOutcome(remote.getId(), safeUri,
                                    RepositoryCircuitBreaker.FailureCategory.INTEGRITY, false);
                            telemetry.recordAttempt(new RepositoryAttempt(remote.getId(),
                                    DriverTelemetrySanitizer.safeOrigin(safeUri.toASCIIString()),
                                    "lock-integrity", 0, false, safeMessage));
                            log.warn("Driver lock-integrity mismatch: repository={}, artifact={}",
                                    remote.getId(), integrityFailure.lock().gavec().canonical());
                        } else {
                            if (localCacheRepairUsed) {
                                throw new DriverResolutionException(safeMessage, integrityFailure);
                            }
                            localCacheRepairUsed = true;
                            telemetry.recordAttempt(new RepositoryAttempt("repository-v1-cache", "repository-v1-cache",
                                    "cache-repair", 0, false, safeMessage));
                            log.warn("Driver lock-integrity cache repair: artifact={}",
                                    integrityFailure.lock().gavec().canonical());
                        }
                        round++;
                    }
                } finally {
                    sessionTelemetry.settle(reservations);
                }
            }
            throw new DriverResolutionException(lastIntegrityFailure == null
                    ? "Maven Resolver 完整性重试次数耗尽" : lastIntegrityFailure.getMessage(), lastIntegrityFailure);
        } catch (CancellationException e) {
            deleteStaging(staging);
            throw e;
        } catch (DriverResolutionException e) {
            deleteStaging(staging);
            throw e;
        } catch (Exception e) {
            deleteStaging(staging);
            if ((taskListener != null && taskListener.isCancellationRequested()) || hasCause(e, TransferCancelledException.class)) {
                throw new CancellationException("驱动下载已取消");
            }
            throw new DriverResolutionException("Maven Resolver 解析失败: "
                    + DriverTelemetrySanitizer.safeMessage(rootMessage(e)), e);
        } finally {
            deleteStaging(retryRoot);
            deleteIfEmpty(retryRoot.getParent());
            system.shutdown();
        }
    }

    public ResolutionResult resolveRelease(String rootCoordinates, Path stagingDirectory,
                                           DriverDownloadTaskProgressListener taskListener) {
        final Gavec root;
        try {
            root = Gavec.parse(rootCoordinates);
        } catch (RuntimeException e) {
            throw new DriverResolutionException("Maven 坐标格式无效", e);
        }
        validateFixedVersion(root);
        Path staging = stagingDirectory.toAbsolutePath().normalize();
        Path driversDirectory = settings.driversDirectory().toAbsolutePath().normalize();
        Path localRepository = driversDirectory.resolve("repository-v1");
        List<RepositorySpec> configuredRepositories = repositorySpecs();
        RepositorySystem system = new FixedVersionRepositorySystemSupplier().get();
        List<RepositoryAttempt> attempts = new CopyOnWriteArrayList<>();
        TelemetryTracker telemetry = new TelemetryTracker(null, taskListener, attempts);
        try {
            checkCanceled(taskListener);
            deleteStaging(staging);
            Files.createDirectories(staging);
            SessionTelemetry sessionTelemetry = new SessionTelemetry(taskListener, circuitBreaker, telemetry);
            DefaultRepositorySystemSession session = newSession(system, sessionTelemetry, localRepository);
            List<ProbeReservation> reservations = new ArrayList<>();
            try {
                List<RemoteRepository> repositories = repositories(
                        currentProxy(), Set.of(), configuredRepositories, telemetry, reservations);
                sessionTelemetry.register(reservations);
                if (repositories.isEmpty()) {
                    throw new DriverResolutionException("没有可用的 Maven 仓库");
                }
                CollectRequest collect = new CollectRequest(new Dependency(root.toArtifact(), "runtime"), repositories);
                DependencyRequest request = new DependencyRequest(collect,
                        DependencyFilterUtils.classpathFilter("runtime"));
                DependencyResult dependencyResult = system.resolveDependencies(session, request);
                checkCanceled(taskListener);
                ResolutionResult result = stageRelease(root, dependencyResult.getArtifactResults(),
                        staging, attempts, telemetry.transferredBytes());
                telemetry.resolved(result);
                return result;
            } finally {
                sessionTelemetry.settle(reservations);
            }
        } catch (CancellationException e) {
            deleteStaging(staging);
            throw e;
        } catch (DriverResolutionException e) {
            deleteStaging(staging);
            throw e;
        } catch (Exception e) {
            deleteStaging(staging);
            if ((taskListener != null && taskListener.isCancellationRequested())
                    || hasCause(e, TransferCancelledException.class)) {
                throw new CancellationException("驱动下载已取消");
            }
            throw new DriverResolutionException("Maven Resolver 解析失败: "
                    + DriverTelemetrySanitizer.safeMessage(rootMessage(e)), e);
        } finally {
            system.shutdown();
        }
    }

    private DefaultRepositorySystemSession newSession(RepositorySystem system, SessionTelemetry telemetry,
                                                       Path localRepository) {
        DefaultRepositorySystemSession session = MavenRepositorySystemUtils.newSession();
        try {
            Files.createDirectories(localRepository);
        } catch (IOException e) {
            throw new DriverResolutionException("无法创建私有 Maven 本地仓库", e);
        }
        session.setLocalRepositoryManager(system.newLocalRepositoryManager(session, new LocalRepository(localRepository.toFile())));
        session.setRepositoryListener(telemetry);
        session.setTransferListener(telemetry);
        // Match Maven's runtime dependency semantics: direct/indirect optional dependencies,
        // test/provided scopes, and declared exclusions must not leak into a driver closure.
        // Without these selectors jTDS pulled optional jcifs/servlet-api artifacts and no longer
        // matched the deterministic lock produced by Maven itself.
        session.setDependencySelector(new AndDependencySelector(
                new ScopeDependencySelector("test", "provided"),
                new OptionalDependencySelector(),
                new ExclusionDependencySelector()));
        session.setIgnoreArtifactDescriptorRepositories(true);
        session.setChecksumPolicy(RepositoryPolicy.CHECKSUM_POLICY_FAIL);
        session.setUpdatePolicy(RepositoryPolicy.UPDATE_POLICY_NEVER);
        session.setConfigProperty("aether.connector.connectTimeout", Math.toIntExact(settings.connectTimeout().toMillis()));
        session.setConfigProperty("aether.connector.requestTimeout", Math.toIntExact(settings.requestTimeout().toMillis()));
        return session;
    }

    private Proxy currentProxy() {
        NetworkProxyConfigDTO config = proxyConfigService.getProxyConfig();
        SystemProxyInfo effective = proxyConfigService.getEffectiveProxy();
        if (config == null || config.getMode() == null || config.getMode() == NetworkProxyConfigDTO.ProxyMode.DIRECT) {
            return null;
        }
        String type;
        String host;
        Integer port;
        Authentication authentication = null;
        if (config.getMode() == NetworkProxyConfigDTO.ProxyMode.MANUAL) {
            NetworkProxyConfigDTO.ManualProxyConfig manual = config.getManual();
            if (manual == null) {
                throw new DriverResolutionException("MANUAL 代理缺少配置");
            }
            type = manual.getType();
            host = manual.getHost();
            port = manual.getPort();
            if (manual.getUsername() != null && !manual.getUsername().isBlank()) {
                authentication = new AuthenticationBuilder().addUsername(manual.getUsername())
                        .addPassword(manual.getPassword() == null ? "" : manual.getPassword()).build();
            }
        } else {
            if (effective == null || !effective.isDetected()) {
                return null;
            }
            type = effective.getType();
            host = effective.getHost();
            port = effective.getPort();
        }
        if (type != null && type.toUpperCase(Locale.ROOT).startsWith("SOCKS")) {
            throw new DriverResolutionException("不支持 SOCKS 代理，已阻止静默直连");
        }
        if (host == null || host.isBlank() || port == null || port < 1) {
            throw new DriverResolutionException("代理主机或端口无效");
        }
        return new Proxy(Proxy.TYPE_HTTP, host, port, authentication);
    }

    List<RepositorySpec> repositorySpecs() {
        if (downloadConfigService != null) {
            return downloadConfigService.resolvedRepositories().stream()
                    .map(repository -> new RepositorySpec(repository.id(), repository.url()))
                    .toList();
        }
        List<RepositorySpec> specs = new ArrayList<>();
        if (settings.cnbUrl() != null && !settings.cnbUrl().isBlank()) {
            specs.add(new RepositorySpec("cnb-curated", settings.cnbUrl()));
        }
        specs.add(new RepositorySpec("aliyun-public", settings.aliyunUrl()));
        specs.add(new RepositorySpec("maven-central", settings.centralUrl()));
        return List.copyOf(specs);
    }

    private List<RepositorySpec> repositorySpecs(ArtifactSet lockedSet) {
        List<RepositorySpec> configured = repositorySpecs();
        boolean vendorDirect = lockedSet.artifacts().stream()
                .anyMatch(artifact -> artifact.effectiveSourceType() == ArtifactSourceType.VENDOR_DIRECT);
        if (!vendorDirect) {
            return configured;
        }
        List<RepositorySpec> cnbCurated = configured.stream()
                .filter(spec -> "cnb-curated".equals(spec.id()))
                .filter(spec -> spec.url() != null && !spec.url().isBlank())
                .toList();
        if (cnbCurated.isEmpty()) {
            throw new DriverResolutionException("VENDOR_DIRECT 驱动缺少 cnb-curated 仓库配置");
        }
        return cnbCurated;
    }

    private List<RemoteRepository> repositories(Proxy proxy, Set<String> integrityQuarantine,
                                                List<RepositorySpec> configuredRepositories,
                                                TelemetryTracker telemetry,
                                                List<ProbeReservation> probeReservations) {
        List<RemoteRepository> result = new ArrayList<>();
        RepositoryPolicy releases = new RepositoryPolicy(true, RepositoryPolicy.UPDATE_POLICY_NEVER,
                RepositoryPolicy.CHECKSUM_POLICY_FAIL);
        RepositoryPolicy snapshots = new RepositoryPolicy(false, RepositoryPolicy.UPDATE_POLICY_NEVER,
                RepositoryPolicy.CHECKSUM_POLICY_FAIL);
        for (RepositorySpec spec : configuredRepositories) {
            if (integrityQuarantine.contains(spec.id()) || spec.url() == null || spec.url().isBlank()) {
                continue;
            }
            URI uri = validateRepositoryUri(spec);
            RepositoryCircuitBreaker.Permit permit = circuitBreaker.acquire(spec.id(), uri);
            if (!permit.acquired()) {
                telemetry.recordAttempt(new RepositoryAttempt(spec.id(),
                        DriverTelemetrySanitizer.safeOrigin(uri.toASCIIString()), "circuit-open",
                        0, false, "Repository circuit is open"));
                continue;
            }
            probeReservations.add(new ProbeReservation(spec.id(), uri, permit));
            RemoteRepository.Builder builder = new RemoteRepository.Builder(
                    spec.id(), "default", uri.toASCIIString())
                    .setReleasePolicy(releases)
                    .setSnapshotPolicy(snapshots);
            if (proxy != null) {
                builder.setProxy(proxy);
            }
            result.add(builder.build());
        }
        return result;
    }

    private static URI validateRepositoryUri(RepositorySpec spec) {
        final URI uri;
        try {
            uri = URI.create(spec.url());
        } catch (IllegalArgumentException e) {
            throw new DriverResolutionException("Maven 仓库 URL 配置无效: " + spec.id());
        }
        String scheme = uri.getScheme() == null ? "" : uri.getScheme().toLowerCase(Locale.ROOT);
        if (!("https".equals(scheme) || "http".equals(scheme)) || uri.getHost() == null
                || uri.getHost().isBlank() || uri.getRawUserInfo() != null || uri.getRawQuery() != null
                || uri.getRawFragment() != null) {
            throw new DriverResolutionException("Maven 仓库 URL 配置无效: " + spec.id());
        }
        if ("http".equals(scheme) && !isLoopbackHost(uri.getHost())) {
            throw new DriverResolutionException("Maven 仓库必须使用 HTTPS: " + spec.id());
        }
        return uri;
    }

    private static boolean isLoopbackHost(String host) {
        String normalized = host.toLowerCase(Locale.ROOT);
        if (normalized.startsWith("[") && normalized.endsWith("]")) {
            normalized = normalized.substring(1, normalized.length() - 1);
        }
        return "localhost".equals(normalized) || "::1".equals(normalized) || normalized.startsWith("127.");
    }

    private ResolutionResult stageAndVerifyLock(ArtifactSet lockedSet, List<ArtifactResult> artifactResults,
                                                 Path staging, List<RepositoryAttempt> attempts,
                                                 long transferredBytes) throws Exception {
        Map<String, LockedArtifact> expected = new LinkedHashMap<>();
        lockedSet.artifacts().forEach(lock -> expected.put(lock.gavec().normalizedKey(), lock));
        Map<String, ArtifactResult> actual = new LinkedHashMap<>();
        for (ArtifactResult result : artifactResults) {
            if (!result.isResolved() || result.getArtifact() == null || result.getArtifact().getFile() == null) {
                throw new DriverResolutionException("必要依赖解析失败: " + result);
            }
            Gavec gavec = Gavec.from(result.getArtifact());
            actual.put(gavec.normalizedKey(), result);
        }
        if (!actual.keySet().equals(expected.keySet())) {
            List<String> extra = actual.keySet().stream().filter(key -> !expected.containsKey(key)).toList();
            List<String> missing = expected.keySet().stream().filter(key -> !actual.containsKey(key)).toList();
            throw new DriverResolutionException("驱动依赖锁不一致，extra=" + extra + ", missing=" + missing);
        }

        List<ResolvedArtifact> resolved = new ArrayList<>();
        Path rootPath = null;
        for (LockedArtifact lock : lockedSet.artifacts()) {
            ArtifactResult result = actual.get(lock.gavec().normalizedKey());
            Path downloaded = result.getArtifact().getFile().toPath();
            long size = Files.size(downloaded);
            String sha256 = sha256(downloaded);
            if (size != lock.size()) {
                throw new IntegrityFailure("驱动依赖 size 校验失败: " + lock.gavec().canonical(),
                        lock, result, downloaded);
            }
            if (!sha256.equals(lock.sha256())) {
                throw new IntegrityFailure("驱动依赖 SHA-256 校验失败: " + lock.gavec().canonical(),
                        lock, result, downloaded);
            }
            Path target = stagedPath(staging, lock.gavec());
            Files.createDirectories(target.getParent());
            Files.copy(downloaded, target, StandardCopyOption.REPLACE_EXISTING);
            String source = result.getRepository() instanceof RemoteRepository remote
                    ? DriverTelemetrySanitizer.safeOrigin(remote.getUrl())
                    : "repository-v1-cache";
            resolved.add(new ResolvedArtifact(lock.gavec(), target, size, sha256, source));
            if (lock.gavec().normalizedKey().equals(lockedSet.root().normalizedKey())) {
                rootPath = target;
            }
        }
        if (rootPath == null) {
            throw new DriverResolutionException("锁定 root artifact 未解析");
        }
        resolved.sort(Comparator.comparing(item -> item.gavec().canonical()));
        return new ResolutionResult(rootPath, List.copyOf(resolved), List.copyOf(attempts), transferredBytes);
    }

    private ResolutionResult stageRelease(Gavec root, List<ArtifactResult> artifactResults,
                                          Path staging, List<RepositoryAttempt> attempts,
                                          long transferredBytes) throws Exception {
        Map<String, ArtifactResult> unique = new LinkedHashMap<>();
        for (ArtifactResult result : artifactResults) {
            if (!result.isResolved() || result.getArtifact() == null || result.getArtifact().getFile() == null) {
                throw new DriverResolutionException("必要依赖解析失败: " + result);
            }
            Gavec gavec = Gavec.from(result.getArtifact());
            validateFixedVersion(gavec);
            ArtifactResult previous = unique.putIfAbsent(gavec.normalizedKey(), result);
            if (previous != null) {
                throw new DriverResolutionException("存在重复 Maven 依赖: " + gavec.canonical());
            }
        }
        ArtifactResult rootResult = unique.get(root.normalizedKey());
        if (rootResult == null) {
            throw new DriverResolutionException("Maven root artifact 未解析");
        }

        List<ResolvedArtifact> resolved = new ArrayList<>();
        Path rootPath = null;
        for (ArtifactResult result : unique.values()) {
            Gavec gavec = Gavec.from(result.getArtifact());
            Path downloaded = result.getArtifact().getFile().toPath();
            if (!Files.isRegularFile(downloaded) || Files.size(downloaded) == 0) {
                throw new DriverResolutionException("必要依赖为空或不存在: " + gavec.canonical());
            }
            Path target = stagedPath(staging, gavec);
            Files.createDirectories(target.getParent());
            Files.copy(downloaded, target, StandardCopyOption.REPLACE_EXISTING);
            String source = result.getRepository() instanceof RemoteRepository remote
                    ? DriverTelemetrySanitizer.safeOrigin(remote.getUrl())
                    : "repository-v1-cache";
            ResolvedArtifact artifact = new ResolvedArtifact(
                    gavec, target, Files.size(downloaded), sha256(downloaded), source);
            resolved.add(artifact);
            if (gavec.normalizedKey().equals(root.normalizedKey())) {
                rootPath = target;
            }
        }
        if (rootPath == null) {
            throw new DriverResolutionException("Maven root artifact 未暂存");
        }
        resolved.sort(Comparator.comparing(item -> item.gavec().canonical()));
        return new ResolutionResult(rootPath, List.copyOf(resolved), List.copyOf(attempts), transferredBytes);
    }

    private static void deleteBadLocalCache(Path localRepository, Gavec gavec, Path downloaded) {
        Path repository = localRepository.toAbsolutePath().normalize();
        Path versionDirectory = repository.resolve(gavec.groupId().replace('.', '/'))
                .resolve(gavec.artifactId()).resolve(gavec.version()).normalize();
        Path artifact = versionDirectory.resolve(artifactFileName(gavec));
        Path pom = versionDirectory.resolve(gavec.artifactId() + "-" + gavec.version() + ".pom");
        Path normalizedDownloaded = downloaded.toAbsolutePath().normalize();
        if (!versionDirectory.startsWith(repository) || !normalizedDownloaded.startsWith(versionDirectory)) {
            return;
        }
        for (Path candidate : List.of(
                normalizedDownloaded,
                artifact,
                Path.of(artifact + ".sha1"),
                Path.of(artifact + ".md5"),
                Path.of(artifact + ".lastUpdated"),
                pom,
                Path.of(pom + ".sha1"),
                Path.of(pom + ".md5"),
                Path.of(pom + ".lastUpdated"),
                versionDirectory.resolve("_remote.repositories"))) {
            try {
                Files.deleteIfExists(candidate);
            } catch (IOException ignored) {
            }
        }
    }

    private static Path stagedPath(Path staging, Gavec gavec) {
        return staging.resolve(gavec.groupId().replace('.', '/')).resolve(gavec.artifactId())
                .resolve(gavec.version()).resolve(artifactFileName(gavec));
    }

    private static String artifactFileName(Gavec gavec) {
        String suffix = gavec.classifier().isBlank() ? "" : "-" + gavec.classifier();
        return gavec.artifactId() + "-" + gavec.version() + suffix + "." + gavec.extension();
    }

    private static void validateFixedVersions(ArtifactSet set) {
        for (LockedArtifact artifact : set.artifacts()) {
            validateFixedVersion(artifact.gavec());
        }
    }

    private static void validateFixedVersion(Gavec gavec) {
        if (gavec == null || gavec.groupId() == null || gavec.groupId().isBlank()
                || gavec.artifactId() == null || gavec.artifactId().isBlank()
                || gavec.extension() == null || gavec.extension().isBlank()) {
            throw new DriverResolutionException("Maven 坐标字段不能为空");
        }
        String version = gavec.version();
        if (version == null || version.isBlank() || FORBIDDEN_VERSION.matcher(version).matches()
                || "LATEST".equalsIgnoreCase(version) || "RELEASE".equalsIgnoreCase(version)) {
            throw new DriverResolutionException("不允许动态 Maven 版本: " + version);
        }
    }

    private static void checkCanceled(DriverDownloadTaskProgressListener taskListener) {
        if ((taskListener != null && taskListener.isCancellationRequested()) || Thread.currentThread().isInterrupted()) {
            throw new CancellationException("驱动下载已取消");
        }
    }

    private static String sha256(Path file) throws Exception {
        MessageDigest digest = MessageDigest.getInstance("SHA-256");
        try (InputStream input = Files.newInputStream(file)) {
            byte[] buffer = new byte[8192];
            int read;
            while ((read = input.read(buffer)) >= 0) {
                if (read > 0) {
                    digest.update(buffer, 0, read);
                }
            }
        }
        return java.util.HexFormat.of().formatHex(digest.digest());
    }

    private static void deleteStaging(Path staging) {
        if (!Files.exists(staging)) {
            return;
        }
        try (var walk = Files.walk(staging)) {
            walk.sorted(Comparator.reverseOrder()).forEach(path -> {
                try {
                    Files.deleteIfExists(path);
                } catch (IOException ignored) {
                }
            });
        } catch (IOException ignored) {
        }
    }

    private static void deleteIfEmpty(Path directory) {
        if (directory == null || !Files.isDirectory(directory)) {
            return;
        }
        try (var entries = Files.list(directory)) {
            if (entries.findAny().isEmpty()) {
                Files.deleteIfExists(directory);
            }
        } catch (IOException ignored) {
        }
    }

    private static String rootMessage(Throwable throwable) {
        if (throwable == null) {
            return null;
        }
        Throwable current = throwable;
        while (current.getCause() != null && current.getCause() != current) {
            current = current.getCause();
        }
        return current.getMessage() == null ? throwable.getClass().getSimpleName() : current.getMessage();
    }

    private static boolean hasCause(Throwable throwable, Class<? extends Throwable> type) {
        Throwable current = throwable;
        while (current != null) {
            if (type.isInstance(current)) {
                return true;
            }
            current = current.getCause();
        }
        return false;
    }

    record RepositorySpec(String id, String url) {
    }

    private record ProbeReservation(String repositoryId, URI uri,
                                    RepositoryCircuitBreaker.Permit permit) {
    }

    public record Settings(Path driversDirectory, String cnbUrl, String aliyunUrl, String centralUrl,
                           Duration connectTimeout, Duration requestTimeout) {
        private static final String DEFAULT_ALIYUN = "https://maven.aliyun.com/repository/public";
        private static final String DEFAULT_CENTRAL = "https://repo.maven.apache.org/maven2";

        public static Settings fromConfiguration(Path driversDirectory, String cnbUrl,
                                                 String aliyunUrl, String centralUrl,
                                                 String legacyRepositories,
                                                 Duration connectTimeout, Duration requestTimeout) {
            String resolvedAliyun = firstNonBlank(aliyunUrl,
                    recognizedLegacyRepository(legacyRepositories, true), DEFAULT_ALIYUN);
            String resolvedCentral = firstNonBlank(centralUrl,
                    recognizedLegacyRepository(legacyRepositories, false), DEFAULT_CENTRAL);
            return new Settings(driversDirectory, cnbUrl, resolvedAliyun, resolvedCentral,
                    connectTimeout, requestTimeout);
        }

        private static String recognizedLegacyRepository(String repositories, boolean aliyun) {
            if (repositories == null || repositories.isBlank()) {
                return null;
            }
            for (String value : repositories.split(",")) {
                String candidate = value.trim();
                try {
                    URI uri = URI.create(candidate);
                    String host = uri.getHost() == null ? "" : uri.getHost().toLowerCase(Locale.ROOT);
                    if (aliyun && "maven.aliyun.com".equals(host)) {
                        return candidate;
                    }
                    if (!aliyun && "repo.maven.apache.org".equals(host)) {
                        return candidate;
                    }
                    if (!aliyun && "repo1.maven.org".equals(host)) {
                        return DEFAULT_CENTRAL;
                    }
                } catch (IllegalArgumentException ignored) {
                }
            }
            return null;
        }

        private static String firstNonBlank(String preferred, String compatible, String fallback) {
            if (preferred != null && !preferred.isBlank()) {
                return preferred;
            }
            return compatible == null || compatible.isBlank() ? fallback : compatible;
        }
    }

    public record ResolvedArtifact(Gavec gavec, Path path, long size, String sha256, String source) {
    }

    public record RepositoryAttempt(String repositoryId, String source, String category,
                                    long bytes, boolean success, String message) {
        public RepositoryAttempt(String repositoryId, String source, String category,
                                 long bytes, boolean success) {
            this(repositoryId, source, category, bytes, success, null);
        }
    }

    public record ResolutionResult(Path rootArtifact, List<ResolvedArtifact> artifacts,
                                   List<RepositoryAttempt> attempts, Long transferredBytes) {
        public ResolutionResult(Path rootArtifact, List<ResolvedArtifact> artifacts,
                                List<RepositoryAttempt> attempts) {
            this(rootArtifact, artifacts, attempts, null);
        }
    }

    public static class DriverResolutionException extends RuntimeException {
        public DriverResolutionException(String message) {
            super(message);
        }

        public DriverResolutionException(String message, Throwable cause) {
            super(message, cause);
        }
    }

    private static final class IntegrityFailure extends Exception {
        private final LockedArtifact lock;
        private final ArtifactResult result;
        private final Path downloaded;

        private IntegrityFailure(String message, LockedArtifact lock, ArtifactResult result, Path downloaded) {
            super(message);
            this.lock = lock;
            this.result = result;
            this.downloaded = downloaded;
        }

        private LockedArtifact lock() {
            return lock;
        }

        private ArtifactResult result() {
            return result;
        }

        private Path downloaded() {
            return downloaded;
        }
    }

    private static final class FixedVersionRepositorySystemSupplier extends RepositorySystemSupplier {
        @Override
        protected VersionResolver getVersionResolver(MetadataResolver metadataResolver,
                                                     SyncContextFactory syncContextFactory,
                                                     RepositoryEventDispatcher repositoryEventDispatcher) {
            VersionResolver delegate = super.getVersionResolver(
                    metadataResolver, syncContextFactory, repositoryEventDispatcher);
            return (session, request) -> {
                String version = request.getArtifact().getVersion();
                if (FORBIDDEN_VERSION.matcher(version).matches()
                        || "LATEST".equalsIgnoreCase(version) || "RELEASE".equalsIgnoreCase(version)) {
                    throw new VersionResolutionException(new VersionResult(request),
                            "不允许动态 Maven 版本: " + version);
                }
                return delegate.resolveVersion(session, request);
            };
        }

        @Override
        protected VersionRangeResolver getVersionRangeResolver(MetadataResolver metadataResolver,
                                                               SyncContextFactory syncContextFactory,
                                                               RepositoryEventDispatcher repositoryEventDispatcher) {
            VersionRangeResolver delegate = super.getVersionRangeResolver(
                    metadataResolver, syncContextFactory, repositoryEventDispatcher);
            return (session, request) -> {
                String version = request.getArtifact().getVersion();
                if (FORBIDDEN_VERSION.matcher(version).matches()
                        || "LATEST".equalsIgnoreCase(version) || "RELEASE".equalsIgnoreCase(version)) {
                    throw new VersionRangeResolutionException(new VersionRangeResult(request),
                            "不允许 Maven 版本范围: " + version);
                }
                return delegate.resolveVersionRange(session, request);
            };
        }
    }

    private static final class TelemetryTracker {
        private final DriverDownloadTaskProgressListener taskListener;
        private final Long expectedBytes;
        private final Map<String, String> expectedSha256;
        private final AtomicLong transferredBytes = new AtomicLong();
        private final List<RepositoryAttempt> attempts;
        private volatile String actualSource;
        private volatile Map<String, String> actualSha256;

        private TelemetryTracker(ArtifactSet lockedSet,
                                 DriverDownloadTaskProgressListener taskListener,
                                 List<RepositoryAttempt> attempts) {
            this.taskListener = taskListener;
            this.attempts = attempts;
            if (lockedSet == null) {
                this.expectedBytes = null;
                this.expectedSha256 = null;
            } else {
                long total = 0;
                Map<String, String> expected = new LinkedHashMap<>();
                for (LockedArtifact artifact : lockedSet.artifacts()) {
                    total = Math.addExact(total, artifact.size());
                    expected.put(artifact.gavec().canonical(), artifact.sha256());
                }
                this.expectedBytes = total;
                this.expectedSha256 = Map.copyOf(expected);
            }
            emit(null);
        }

        private long addTransferredBytes(long value) {
            return value > 0 ? transferredBytes.addAndGet(value) : transferredBytes.get();
        }

        private long transferredBytes() {
            return transferredBytes.get();
        }

        private void recordAttempt(RepositoryAttempt attempt) {
            attempts.add(attempt);
            emit(attempt.message());
        }

        private void resolved(ResolutionResult result) {
            ResolvedArtifact root = result.artifacts().stream()
                    .filter(artifact -> artifact.path().equals(result.rootArtifact()))
                    .findFirst()
                    .orElse(null);
            actualSource = root == null ? null : root.source();
            Map<String, String> hashes = new LinkedHashMap<>();
            result.artifacts().forEach(artifact -> hashes.put(artifact.gavec().canonical(), artifact.sha256()));
            actualSha256 = Map.copyOf(hashes);
            emit(null);
        }

        private void emit(String message) {
            if (taskListener == null) {
                return;
            }
            List<DriverDownloadTelemetry.RepositoryAttempt> history = attempts.stream()
                    .map(attempt -> new DriverDownloadTelemetry.RepositoryAttempt(
                            attempt.repositoryId(), attempt.source(), attempt.category(), attempt.bytes(),
                            attempt.success(), DriverTelemetrySanitizer.safeMessage(attempt.message())))
                    .toList();
            taskListener.onTelemetry(new DriverDownloadTelemetry(
                    expectedBytes, expectedSha256, transferredBytes.get(), history,
                    actualSource, actualSha256, null, DriverTelemetrySanitizer.safeMessage(message)));
        }
    }

    private static final class SessionTelemetry extends org.eclipse.aether.AbstractRepositoryListener
            implements TransferListener {
        private final DriverDownloadTaskProgressListener taskListener;
        private final RepositoryCircuitBreaker circuitBreaker;
        private final TelemetryTracker telemetry;
        private final Map<RepositoryCircuitBreaker.RepositoryIdentity, ReservationState> reservations
                = new ConcurrentHashMap<>();

        private SessionTelemetry(DriverDownloadTaskProgressListener taskListener,
                                 RepositoryCircuitBreaker circuitBreaker,
                                 TelemetryTracker telemetry) {
            this.taskListener = taskListener;
            this.circuitBreaker = circuitBreaker;
            this.telemetry = telemetry;
        }

        private void register(List<ProbeReservation> acquired) {
            for (ProbeReservation reservation : acquired) {
                reservations.put(RepositoryCircuitBreaker.identity(
                                reservation.repositoryId(), reservation.uri()),
                        new ReservationState(reservation));
            }
        }

        private void settle(List<ProbeReservation> acquired) {
            for (ProbeReservation reservation : acquired) {
                ReservationState state = reservations.get(RepositoryCircuitBreaker.identity(
                        reservation.repositoryId(), reservation.uri()));
                if (state == null || !state.settle(circuitBreaker)) {
                    circuitBreaker.release(reservation.repositoryId(),
                            reservation.uri(), reservation.permit());
                }
            }
        }

        @Override
        public void transferInitiated(TransferEvent event) throws TransferCancelledException {
            checkCanceled();
            notifyProgress(event.getResource().getResourceName());
        }

        @Override
        public void transferStarted(TransferEvent event) throws TransferCancelledException {
            checkCanceled();
        }

        @Override
        public void transferProgressed(TransferEvent event) throws TransferCancelledException {
            checkCanceled();
            telemetry.addTransferredBytes(event.getDataLength());
            notifyProgress(event.getResource().getResourceName());
        }

        @Override
        public void transferCorrupted(TransferEvent event) {
            URI uri = repositoryUri(event);
            recordOutcome(event.getResource().getRepositoryId(), uri,
                    RepositoryCircuitBreaker.FailureCategory.INTEGRITY, false);
            telemetry.recordAttempt(new RepositoryAttempt(event.getResource().getRepositoryId(),
                    DriverTelemetrySanitizer.safeOrigin(uri.toASCIIString()),
                    "integrity", event.getTransferredBytes(), false,
                    DriverTelemetrySanitizer.safeMessage(rootMessage(event.getException()))));
        }

        @Override
        public void transferSucceeded(TransferEvent event) {
            URI uri = repositoryUri(event);
            recordOutcome(event.getResource().getRepositoryId(), uri, null, true);
            telemetry.recordAttempt(new RepositoryAttempt(event.getResource().getRepositoryId(),
                    DriverTelemetrySanitizer.safeOrigin(uri.toASCIIString()),
                    "success", event.getTransferredBytes(), true, null));
        }

        @Override
        public void transferFailed(TransferEvent event) {
            URI uri = repositoryUri(event);
            RepositoryCircuitBreaker.FailureCategory category = event.getException() instanceof ArtifactNotFoundException
                    ? RepositoryCircuitBreaker.FailureCategory.MISS
                    : RepositoryCircuitBreaker.classify(httpStatus(event.getException()), event.getException());
            recordOutcome(event.getResource().getRepositoryId(), uri, category, false);
            telemetry.recordAttempt(new RepositoryAttempt(event.getResource().getRepositoryId(),
                    DriverTelemetrySanitizer.safeOrigin(uri.toASCIIString()),
                    category.name().toLowerCase(Locale.ROOT), event.getTransferredBytes(), false,
                    DriverTelemetrySanitizer.safeMessage(rootMessage(event.getException()))));
        }

        private void recordOutcome(String repositoryId, URI uri,
                                   RepositoryCircuitBreaker.FailureCategory category,
                                   boolean success) {
            ReservationState state = reservations.get(
                    RepositoryCircuitBreaker.identity(repositoryId, uri));
            if (state != null) {
                state.record(category, success);
            }
        }

        private void notifyProgress(String resource) {
            if (taskListener != null) {
                taskListener.onStage("DOWNLOADING", "正在下载 " + Path.of(resource).getFileName(), true,
                        telemetry.transferredBytes(), null);
            }
            telemetry.emit(null);
        }

        private void checkCanceled() throws TransferCancelledException {
            if ((taskListener != null && taskListener.isCancellationRequested())
                    || Thread.currentThread().isInterrupted()) {
                throw new TransferCancelledException("驱动下载已取消");
            }
        }

        private static URI repositoryUri(TransferEvent event) {
            return validateRepositoryUri(new RepositorySpec(
                    event.getResource().getRepositoryId(),
                    event.getResource().getRepositoryUrl()));
        }

        private static int httpStatus(Throwable throwable) {
            Throwable current = throwable;
            while (current != null) {
                try {
                    Object status = current.getClass().getMethod("getStatusCode").invoke(current);
                    if (status instanceof Integer value) {
                        return value;
                    }
                } catch (ReflectiveOperationException ignored) {
                }
                current = current.getCause();
            }
            return 0;
        }
    }

    private static final class ReservationState {
        private final ProbeReservation reservation;
        private RepositoryCircuitBreaker.FailureCategory category;
        private boolean success;
        private int priority;

        private ReservationState(ProbeReservation reservation) {
            this.reservation = reservation;
        }

        private synchronized void record(RepositoryCircuitBreaker.FailureCategory candidate,
                                         boolean candidateSuccess) {
            int candidatePriority = priority(candidate, candidateSuccess);
            if (candidatePriority > priority) {
                category = candidate;
                success = candidateSuccess;
                priority = candidatePriority;
            }
        }

        private synchronized boolean settle(RepositoryCircuitBreaker circuitBreaker) {
            if (priority == 0) {
                return false;
            }
            if (success) {
                circuitBreaker.recordSuccess(reservation.repositoryId(),
                        reservation.uri(), reservation.permit());
            } else {
                circuitBreaker.recordFailure(reservation.repositoryId(), reservation.uri(),
                        reservation.permit(), category);
            }
            return true;
        }

        private static int priority(RepositoryCircuitBreaker.FailureCategory category,
                                    boolean success) {
            if (category == RepositoryCircuitBreaker.FailureCategory.INTEGRITY) {
                return 6;
            }
            if (category == RepositoryCircuitBreaker.FailureCategory.CONFIGURATION) {
                return 5;
            }
            if (category == RepositoryCircuitBreaker.FailureCategory.TRANSIENT) {
                return 4;
            }
            if (success) {
                return 3;
            }
            if (category == RepositoryCircuitBreaker.FailureCategory.MISS) {
                return 2;
            }
            return 1;
        }
    }
}
