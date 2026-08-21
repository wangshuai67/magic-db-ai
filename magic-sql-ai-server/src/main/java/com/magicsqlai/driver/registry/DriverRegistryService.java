package com.magicsqlai.driver.registry;

import com.fasterxml.jackson.databind.ObjectMapper;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.context.annotation.Lazy;
import org.springframework.core.io.ClassPathResource;
import org.springframework.stereotype.Service;

import java.io.IOException;
import java.io.InputStream;
import java.net.URI;
import java.util.HashMap;
import java.util.HashSet;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Optional;
import java.util.Set;
import java.util.regex.Pattern;

@Service
@Lazy(false)
public class DriverRegistryService {

    private static final Pattern PORTABLE_MAVEN_VERSION = Pattern.compile(
            "[A-Za-z0-9_.-]+");
    private static final Pattern FORBIDDEN_VERSION = Pattern.compile(
            "(?i).*(SNAPSHOT|[\\[\\](){}+*]).*");
    private static final Map<String, String> REQUIRED_BUNDLED = Map.ofEntries(
            Map.entry("mysql", "JDBC"),
            Map.entry("postgresql", "JDBC"),
            Map.entry("sqlserver", "JDBC"),
            Map.entry("oracle", "JDBC"),
            Map.entry("mariadb", "JDBC"),
            Map.entry("sqlite", "JDBC"),
            Map.entry("clickhouse", "JDBC"),
            Map.entry("tdengine", "JDBC"),
            Map.entry("redis", "NATIVE"),
            Map.entry("kafka", "NATIVE"),
            Map.entry("mongodb-native", "NATIVE"),
            Map.entry("zookeeper", "NATIVE"),
            Map.entry("rabbitmq", "NATIVE"),
            Map.entry("rocketmq", "NATIVE"),
            Map.entry("pulsar", "NATIVE"),
            Map.entry("qdrant", "NATIVE"),
            Map.entry("milvus", "NATIVE"),
            Map.entry("weaviate", "NATIVE"),
            Map.entry("chroma", "NATIVE"));

    private final DriverRegistry registry;
    private final Map<String, RegistryDriver> driversByLookup;
    private final Map<String, ArtifactSet> artifactSetsById;

    @Autowired
    public DriverRegistryService(ObjectMapper objectMapper) {
        this(loadClasspath(objectMapper));
    }

    DriverRegistryService(DriverRegistry registry) {
        this.registry = validate(registry);
        this.driversByLookup = indexDrivers(registry.drivers());
        this.artifactSetsById = indexArtifactSets(registry.drivers());
    }

    public static DriverRegistryService load(ObjectMapper objectMapper, InputStream input) {
        try (input) {
            return new DriverRegistryService(objectMapper.readValue(input, DriverRegistry.class));
        } catch (IOException e) {
            throw new IllegalStateException("驱动 registry 加载失败", e);
        }
    }

    public DriverRegistry registry() {
        return registry;
    }

    public Optional<RegistryDriver> findDriver(String driverIdOrDbTypeOrAlias) {
        if (driverIdOrDbTypeOrAlias == null || driverIdOrDbTypeOrAlias.isBlank()) {
            return Optional.empty();
        }
        return Optional.ofNullable(driversByLookup.get(normalize(driverIdOrDbTypeOrAlias)));
    }

    public Optional<ArtifactSet> findArtifactSet(String artifactSetId) {
        return Optional.ofNullable(artifactSetsById.get(normalize(artifactSetId)));
    }

    public Optional<CuratedSelection> findCurated(String driverIdOrDbTypeOrAlias, String rootCoordinates) {
        RegistryDriver driver = findDriver(driverIdOrDbTypeOrAlias).orElse(null);
        if (driver == null || !driver.isCurated()) {
            return Optional.empty();
        }
        Gavec requested;
        try {
            requested = Gavec.parse(rootCoordinates);
        } catch (RuntimeException e) {
            return Optional.empty();
        }
        return safe(driver.artifactSets()).stream()
                .filter(set -> set.root().normalizedKey().equals(requested.normalizedKey()))
                .findFirst()
                .map(set -> new CuratedSelection(driver, set));
    }

    public CuratedSelection requireCurated(String driverIdOrDbTypeOrAlias, String rootCoordinates) {
        return findCurated(driverIdOrDbTypeOrAlias, rootCoordinates)
                .orElseThrow(() -> new IllegalArgumentException("仅支持审核驱动，其他请使用本地 JAR"));
    }

    public record CuratedSelection(RegistryDriver driver, ArtifactSet artifactSet) {
    }

    private static DriverRegistry loadClasspath(ObjectMapper mapper) {
        ClassPathResource resource = new ClassPathResource("driver-registry/driver-registry-v1.json");
        try (InputStream input = resource.getInputStream()) {
            return mapper.readValue(input, DriverRegistry.class);
        } catch (IOException e) {
            throw new IllegalStateException("驱动 registry 加载失败: " + resource.getPath(), e);
        }
    }

    private static DriverRegistry validate(DriverRegistry value) {
        require(value != null, "registry 不能为空");
        require("driver-registry-v1".equals(value.schemaVersion()), "不支持的 registry schemaVersion");
        require(value.revision() > 0, "registry revision 必须大于 0");
        require(notBlank(value.minimumAppVersion()), "registry minimumAppVersion 不能为空");
        require(value.repositories() != null && !value.repositories().isEmpty(), "registry repositories 不能为空");
        require(value.drivers() != null, "registry drivers 不能为空");

        Set<String> repositoryIds = new HashSet<>();
        Set<Integer> repositoryOrders = new HashSet<>();
        for (RegistryRepository repository : value.repositories()) {
            require(repository != null && notBlank(repository.id()), "repository id 不能为空");
            require(repositoryIds.add(normalize(repository.id())), "重复 repository: " + repository.id());
            require(repository.order() > 0 && repositoryOrders.add(repository.order()),
                    "重复或非法 repository order: " + repository.order());
            require(repository.anonymousReadOnly(), "repository 必须匿名只读: " + repository.id());
            require(notBlank(repository.url()) || notBlank(repository.urlEnvironmentVariable()),
                    "repository 缺少 URL 配置: " + repository.id());
            validateRepository(repository);
        }

        Set<String> driverIds = new HashSet<>();
        Map<String, String> lookupOwners = new HashMap<>();
        Set<String> artifactSetIds = new HashSet<>();
        Map<String, LockedArtifact> artifactsByGavec = new HashMap<>();
        Map<String, RegistryDriver> bundled = new HashMap<>();
        for (RegistryDriver driver : value.drivers()) {
            validateDriver(driver, driverIds, lookupOwners, artifactSetIds, artifactsByGavec);
            if (driver.isBundled()) {
                bundled.put(normalize(driver.id()), driver);
            }
        }
        require(bundled.keySet().equals(REQUIRED_BUNDLED.keySet()),
                "bundled 驱动集合必须与应用实际打包的 JDBC/Native 运行时一致");
        REQUIRED_BUNDLED.forEach((id, kind) -> require(kind.equals(bundled.get(id).runtimeKind()),
                "bundled 驱动分型错误: " + id));
        return value;
    }

    private static void validateRepository(RegistryRepository repository) {
        String id = normalize(repository.id());
        if ("cnb-curated".equals(id)) {
            require("CNB_MAVEN_REPO_URL".equals(repository.urlEnvironmentVariable()),
                    "CNB repository 只能从 CNB_MAVEN_REPO_URL 注入地址");
            require("CI_ENV_ONLY".equals(repository.publishCredentials()),
                    "CNB 发布凭据必须限制为 CI_ENV_ONLY");
        } else {
            require(!notBlank(repository.publishCredentials()),
                    "客户端下载源不得声明发布凭据: " + repository.id());
        }
        if (!notBlank(repository.url())) {
            return;
        }
        try {
            URI uri = URI.create(repository.url());
            require("https".equalsIgnoreCase(uri.getScheme()) && notBlank(uri.getHost())
                            && uri.getRawUserInfo() == null && uri.getRawQuery() == null
                            && uri.getRawFragment() == null,
                    "repository 必须使用无凭据 HTTPS URL: " + repository.id());
        } catch (IllegalArgumentException e) {
            throw new IllegalStateException("repository URL 无效: " + repository.id());
        }
    }

    private static void validateDriver(RegistryDriver driver, Set<String> driverIds, Map<String, String> lookupOwners,
                                       Set<String> artifactSetIds,
                                       Map<String, LockedArtifact> artifactsByGavec) {
        require(driver != null && notBlank(driver.id()), "driver id 不能为空");
        require(driverIds.add(normalize(driver.id())), "重复 driver: " + driver.id());
        registerLookup(lookupOwners, driver.id(), driver.id());
        require(List.of("BUNDLED", "CNB_CURATED", "MANUAL_ONLY", "LEGACY").contains(driver.distribution()),
                "非法 driver distribution: " + driver.id());
        require(List.of("JDBC", "NATIVE").contains(driver.runtimeKind()), "非法 runtimeKind: " + driver.id());
        require(driver.dbTypes() != null && !driver.dbTypes().isEmpty(), "driver dbTypes 不能为空: " + driver.id());
        driver.dbTypes().forEach(key -> registerLookup(lookupOwners, key, driver.id()));
        safe(driver.aliases()).forEach(key -> registerLookup(lookupOwners, key, driver.id()));
        if ("JDBC".equals(driver.runtimeKind())) {
            require(notBlank(driver.driverClass()), "JDBC driverClass 不能为空: " + driver.id());
        } else {
            require(driver.driverClass() == null || driver.driverClass().isBlank(),
                    "NATIVE driverClass 必须为空: " + driver.id());
        }
        if (driver.isCurated()) {
            require(driver.artifactSets() != null && !driver.artifactSets().isEmpty(),
                    "CNB_CURATED 缺少 artifactSets: " + driver.id());
        }
        for (ArtifactSet set : safe(driver.artifactSets())) {
            require(set != null && notBlank(set.id()), "artifactSet id 不能为空: " + driver.id());
            require(artifactSetIds.add(normalize(set.id())), "重复 artifactSet: " + set.id());
            require(set.dependencyClosureComplete(), "artifactSet closure 未锁定: " + set.id());
            require(set.artifacts() != null && !set.artifacts().isEmpty(), "artifactSet 不能为空: " + set.id());
            Set<String> setGavecs = new HashSet<>();
            for (LockedArtifact artifact : set.artifacts()) {
                require(artifact != null && artifact.gavec() != null, "lockedArtifact GAVEC 不能为空: " + set.id());
                validateGavec(artifact.gavec());
                String gavecKey = artifact.gavec().normalizedKey();
                require(setGavecs.add(gavecKey),
                        "artifactSet 内重复 GAVEC: " + artifact.gavec().canonical() + " (" + set.id() + ")");
                require(artifact.size() > 0, "lockedArtifact size 非法: " + artifact.gavec().canonical());
                require(artifact.sha256() != null && artifact.sha256().matches("[0-9a-f]{64}"),
                        "lockedArtifact sha256 非法: " + artifact.gavec().canonical());
                if (artifact.effectiveSourceType() == ArtifactSourceType.VENDOR_DIRECT) {
                    require(set.root().normalizedKey().equals(gavecKey),
                            "VENDOR_DIRECT lockedArtifact 必须是 artifactSet root: " + set.id());
                    require(set.artifacts().size() == 1,
                            "VENDOR_DIRECT artifactSet 必须只含一个 artifact: " + set.id());
                }
                LockedArtifact existing = artifactsByGavec.putIfAbsent(gavecKey, artifact);
                if (existing != null) {
                    require(existing.size() == artifact.size(),
                            "跨 artifactSet GAVEC size 冲突: " + artifact.gavec().canonical());
                    require(existing.sha256().equals(artifact.sha256()),
                            "跨 artifactSet GAVEC sha256 冲突: " + artifact.gavec().canonical());
                    require(existing.effectiveSourceType() == artifact.effectiveSourceType(),
                            "跨 artifactSet GAVEC sourceType 冲突: " + artifact.gavec().canonical());
                    require(existing.canonicalSource().equals(artifact.canonicalSource()),
                            "跨 artifactSet GAVEC canonicalSource 冲突: " + artifact.gavec().canonical());
                    require(java.util.Objects.equals(existing.archiveSource(), artifact.archiveSource()),
                            "跨 artifactSet GAVEC archiveSource 冲突: " + artifact.gavec().canonical());
                }
            }
        }
    }

    private static void validateGavec(Gavec gavec) {
        require(notBlank(gavec.groupId()) && notBlank(gavec.artifactId()) && notBlank(gavec.version())
                        && notBlank(gavec.extension()), "GAVEC 字段不能为空");
        require(PORTABLE_MAVEN_VERSION.matcher(gavec.version()).matches()
                        && !".".equals(gavec.version())
                        && !"..".equals(gavec.version()),
                "Maven 版本必须是便携单段: " + gavec.version());
        require(!FORBIDDEN_VERSION.matcher(gavec.version()).matches()
                        && !"LATEST".equalsIgnoreCase(gavec.version())
                        && !"RELEASE".equalsIgnoreCase(gavec.version()),
                "不允许动态 Maven 版本: " + gavec.version());
    }

    private static Map<String, RegistryDriver> indexDrivers(List<RegistryDriver> drivers) {
        Map<String, RegistryDriver> result = new HashMap<>();
        for (RegistryDriver driver : drivers) {
            result.put(normalize(driver.id()), driver);
            driver.dbTypes().forEach(key -> result.put(normalize(key), driver));
            safe(driver.aliases()).forEach(key -> result.put(normalize(key), driver));
        }
        return Map.copyOf(result);
    }

    private static Map<String, ArtifactSet> indexArtifactSets(List<RegistryDriver> drivers) {
        Map<String, ArtifactSet> result = new HashMap<>();
        for (RegistryDriver driver : drivers) {
            safe(driver.artifactSets()).forEach(set -> result.put(normalize(set.id()), set));
        }
        return Map.copyOf(result);
    }

    private static void registerLookup(Map<String, String> owners, String value, String driverId) {
        require(notBlank(value), "driver lookup key 不能为空: " + driverId);
        String previous = owners.putIfAbsent(normalize(value), normalize(driverId));
        require(previous == null || previous.equals(normalize(driverId)), "重复 driver/dbType/alias: " + value);
    }

    private static <T> List<T> safe(List<T> value) {
        return value == null ? List.of() : value;
    }

    private static String normalize(String value) {
        return value == null ? "" : value.trim().toLowerCase(Locale.ROOT).replace('_', '-');
    }

    private static boolean notBlank(String value) {
        return value != null && !value.isBlank();
    }

    private static void require(boolean condition, String message) {
        if (!condition) {
            throw new IllegalStateException("驱动 registry 校验失败: " + message);
        }
    }
}
