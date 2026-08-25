package com.magicsqlai.driver.offline;

import com.baomidou.mybatisplus.core.conditions.query.LambdaQueryWrapper;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.magicsqlai.common.BusinessException;
import com.magicsqlai.driver.DriverKeyPolicy;
import com.magicsqlai.driver.registry.ArtifactSet;
import com.magicsqlai.driver.registry.DriverRegistryService;
import com.magicsqlai.driver.registry.Gavec;
import com.magicsqlai.driver.registry.LockedArtifact;
import com.magicsqlai.driver.registry.RegistryDriver;
import com.magicsqlai.driver.resolver.MavenDriverResolver;
import com.magicsqlai.driver.validation.DriverArtifactVerifier;
import com.magicsqlai.entity.DriverDescriptor;
import com.magicsqlai.entity.DriverLibrary;
import com.magicsqlai.mapper.DriverDescriptorMapper;
import com.magicsqlai.mapper.DriverLibraryMapper;
import com.magicsqlai.service.DriverRuntimeService;
import com.magicsqlai.service.impl.DriverLifecycleCoordinator;
import com.magicsqlai.vo.DriverFileInfoVO;
import com.magicsqlai.vo.DriverLibraryVO;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.transaction.support.TransactionSynchronization;
import org.springframework.transaction.support.TransactionSynchronizationManager;
import org.springframework.web.multipart.MultipartFile;

import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.nio.ByteBuffer;
import java.nio.charset.CharacterCodingException;
import java.nio.charset.CodingErrorAction;
import java.nio.charset.StandardCharsets;
import java.nio.file.AtomicMoveNotSupportedException;
import java.nio.file.CopyOption;
import java.nio.file.FileAlreadyExistsException;
import java.nio.file.Files;
import java.nio.file.LinkOption;
import java.nio.file.OpenOption;
import java.nio.file.Path;
import java.nio.file.StandardCopyOption;
import java.nio.file.StandardOpenOption;
import java.security.MessageDigest;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.HashSet;
import java.util.HexFormat;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import java.util.zip.ZipEntry;
import java.util.zip.ZipException;
import java.util.zip.ZipInputStream;

@Service
public class DriverOfflinePackageService {

    static final String SCHEMA_VERSION = "magicdb-driver-offline-package-v1";
    static final String REGISTRY_PATH = "driver-registry-v1.json";
    static final String CHECKSUMS_PATH = "SHA256SUMS";
    static final long MAX_UPLOAD_BYTES = 128L * 1024 * 1024;
    static final Limits DEFAULT_LIMITS = new Limits(512, 256L * 1024 * 1024,
            256L * 1024 * 1024, 256L * 1024, 4L * 1024 * 1024, 1024L * 1024);

    private static final Pattern SAFE_DRIVER_KEY = Pattern.compile("[a-z0-9][a-z0-9._-]*");
    private static final Pattern DRIVE_PATH = Pattern.compile("^[A-Za-z]:.*");
    private static final Pattern SHA256 = Pattern.compile("[0-9a-f]{64}");
    private static final Pattern CHECKSUM_LINE = Pattern.compile("^([0-9a-f]{64})  ([^\\r\\n]+)$");
    private static final DirectoryMover NIO_DIRECTORY_MOVER =
            (source, target, options) -> Files.move(source, target, options);

    private final DriverDescriptorMapper descriptorMapper;
    private final DriverLibraryMapper libraryMapper;
    private final ObjectMapper objectMapper;
    private final DriverRegistryService currentRegistry;
    private final DriverArtifactVerifier artifactVerifier;
    private final DriverLifecycleCoordinator lifecycleCoordinator;
    private final DriverRuntimeService driverRuntimeService;
    private final Path driversRoot;
    private final Limits limits;
    private final DirectoryMover directoryMover;

    @Autowired
    public DriverOfflinePackageService(DriverDescriptorMapper descriptorMapper,
                                       DriverLibraryMapper libraryMapper,
                                       ObjectMapper objectMapper,
                                       DriverRegistryService currentRegistry,
                                       DriverArtifactVerifier artifactVerifier,
                                       DriverLifecycleCoordinator lifecycleCoordinator,
                                       DriverRuntimeService driverRuntimeService,
                                       @Value("${app.drivers.dir:./drivers}") String driversDir) {
        this(descriptorMapper, libraryMapper, objectMapper, currentRegistry, artifactVerifier,
                lifecycleCoordinator, driverRuntimeService, Path.of(driversDir), DEFAULT_LIMITS);
    }

    DriverOfflinePackageService(DriverDescriptorMapper descriptorMapper,
                                DriverLibraryMapper libraryMapper,
                                ObjectMapper objectMapper,
                                DriverRegistryService currentRegistry,
                                DriverArtifactVerifier artifactVerifier,
                                DriverLifecycleCoordinator lifecycleCoordinator,
                                DriverRuntimeService driverRuntimeService,
                                Path driversRoot,
                                Limits limits) {
        this(descriptorMapper, libraryMapper, objectMapper, currentRegistry, artifactVerifier,
                lifecycleCoordinator, driverRuntimeService, driversRoot, limits, NIO_DIRECTORY_MOVER);
    }

    DriverOfflinePackageService(DriverDescriptorMapper descriptorMapper,
                                DriverLibraryMapper libraryMapper,
                                ObjectMapper objectMapper,
                                DriverRegistryService currentRegistry,
                                DriverArtifactVerifier artifactVerifier,
                                DriverLifecycleCoordinator lifecycleCoordinator,
                                DriverRuntimeService driverRuntimeService,
                                Path driversRoot,
                                Limits limits,
                                DirectoryMover directoryMover) {
        this.descriptorMapper = descriptorMapper;
        this.libraryMapper = libraryMapper;
        this.objectMapper = objectMapper;
        this.currentRegistry = currentRegistry;
        this.artifactVerifier = artifactVerifier;
        this.lifecycleCoordinator = lifecycleCoordinator;
        this.driverRuntimeService = driverRuntimeService;
        this.driversRoot = driversRoot.toAbsolutePath().normalize();
        this.limits = limits;
        this.directoryMover = directoryMover;
    }

    @Transactional
    public DriverLibraryVO importPackage(String driverKey, int libraryIndex, MultipartFile file) {
        String normalizedKey = normalizeDriverKey(driverKey);
        if (DriverKeyPolicy.isApplicationClasspathOnly(normalizedKey)) {
            throw new BusinessException(400, "H2 由应用 classpath 提供，不能导入离线驱动包");
        }
        validateUpload(file);
        DriverDescriptor descriptor = requireDescriptor(driverKey, normalizedKey);
        DriverLibrary library = requireLibrary(descriptor.getId(), libraryIndex);
        DriverRegistryService.CuratedSelection currentSelection = requireBoundSelection(normalizedKey, library);

        Path staging = stagingPath(normalizedKey, currentSelection.artifactSet().id());
        Path terminal = terminalPath(normalizedKey, currentSelection.artifactSet().id());
        LibraryState before = LibraryState.capture(library);
        java.util.concurrent.atomic.AtomicBoolean published = new java.util.concurrent.atomic.AtomicBoolean();
        java.util.concurrent.atomic.AtomicBoolean completionAware = new java.util.concurrent.atomic.AtomicBoolean();
        boolean completed = false;
        try {
            createSecureDirectory(staging);
            Extraction extraction;
            try (InputStream input = file.getInputStream()) {
                extraction = extract(input, staging);
            }
            ValidatedPackage validated = validatePackage(normalizedKey, currentSelection, staging, extraction.files());
            artifactVerifier.verify(validated.artifactSet(), validated.artifacts(), validated.rootArtifact(),
                    validated.driver().driverClass(), validated.driver().sampleUrl());

            DriverLibrary installed = lifecycleCoordinator.execute(normalizedKey, () -> {
                atomicMove(staging, terminal);
                published.set(true);
                completionAware.set(registerRollbackCleanup(terminal, before, library));
                applyInstalledLibrary(library, staging, terminal, validated);
                if (libraryMapper.updateById(library) != 1) {
                    throw new BusinessException("驱动库更新失败");
                }
                return library;
            });
            DriverLibraryVO result = toVO(installed);
            completed = true;
            if (before.hasFiles()) {
                driverRuntimeService.deleteLibraryFilesAfterCommit(before.retiredLibrary());
            }
            return result;
        } catch (BusinessException e) {
            throw e;
        } catch (Exception e) {
            throw new BusinessException(400, "离线驱动包导入失败: " + rootMessage(e));
        } finally {
            deleteDirectory(staging);
            if (published.get() && !completed && !completionAware.get()) {
                deleteDirectory(terminal);
                before.restore(library);
            }
        }
    }

    private boolean registerRollbackCleanup(Path terminal, LibraryState before, DriverLibrary library) {
        if (!TransactionSynchronizationManager.isSynchronizationActive()) {
            return false;
        }
        TransactionSynchronizationManager.registerSynchronization(new TransactionSynchronization() {
            @Override
            public int getOrder() {
                return LOWEST_PRECEDENCE - 100;
            }

            @Override
            public void afterCompletion(int status) {
                if (status == STATUS_ROLLED_BACK) {
                    deleteDirectory(terminal);
                    before.restore(library);
                }
            }
        });
        return true;
    }

    private void validateUpload(MultipartFile file) {
        if (file == null || file.isEmpty()) {
            throw new BusinessException(400, "离线驱动 ZIP 不能为空");
        }
        if (file.getSize() > MAX_UPLOAD_BYTES) {
            throw new BusinessException(413, "Upload file exceeds the 64MB limit");
        }
    }

    private DriverDescriptor requireDescriptor(String requestedKey, String normalizedKey) {
        DriverDescriptor descriptor = descriptorMapper.selectOne(new LambdaQueryWrapper<DriverDescriptor>()
                .eq(DriverDescriptor::getDriverKey, requestedKey)
                .last("LIMIT 1"));
        if (descriptor == null && !normalizedKey.equals(requestedKey)) {
            descriptor = descriptorMapper.selectOne(new LambdaQueryWrapper<DriverDescriptor>()
                    .eq(DriverDescriptor::getDriverKey, normalizedKey)
                    .last("LIMIT 1"));
        }
        if (descriptor == null) {
            throw new BusinessException(404, "驱动不存在: " + requestedKey);
        }
        if (!normalizedKey.equals(normalizeDriverKey(descriptor.getDriverKey()))) {
            throw new BusinessException(400, "驱动标识不一致");
        }
        return descriptor;
    }

    private DriverLibrary requireLibrary(Long driverId, int libraryIndex) {
        List<DriverLibrary> libraries = libraryMapper.selectList(new LambdaQueryWrapper<DriverLibrary>()
                .eq(DriverLibrary::getDriverId, driverId)
                .orderByAsc(DriverLibrary::getSortOrder)
                .orderByAsc(DriverLibrary::getId));
        if (libraries == null || libraryIndex < 0 || libraryIndex >= libraries.size()) {
            throw new BusinessException(404, "驱动库不存在");
        }
        return libraries.get(libraryIndex);
    }

    private DriverRegistryService.CuratedSelection requireBoundSelection(String driverKey, DriverLibrary library) {
        if (library.getMavenCoords() == null || library.getMavenCoords().isBlank()) {
            throw new BusinessException(400, "目标驱动库未绑定 Maven 坐标");
        }
        try {
            return currentRegistry.requireCurated(driverKey, library.getMavenCoords().trim());
        } catch (IllegalArgumentException e) {
            throw new BusinessException(400, "目标驱动库未绑定当前 registry artifact set");
        }
    }

    private Extraction extract(InputStream input, Path staging) {
        Map<String, Path> files = new LinkedHashMap<>();
        Set<String> entryNames = new HashSet<>();
        int entryCount = 0;
        long totalBytes = 0;
        try (ZipInputStream zip = new ZipInputStream(input, StandardCharsets.UTF_8)) {
            ZipEntry entry;
            while ((entry = zip.getNextEntry()) != null) {
                entryCount++;
                if (entryCount > limits.maxEntries()) {
                    throw invalid("ZIP entry 数量超过限制");
                }
                String entryName = validateEntryName(entry.getName(), entry.isDirectory());
                String collisionKey = stripTrailingSlash(entryName).toLowerCase(Locale.ROOT);
                if (!entryNames.add(collisionKey)) {
                    throw invalid("ZIP 包含重复 entry: " + entryName);
                }
                if (entry.isDirectory()) {
                    throw invalid("离线驱动 ZIP 不允许目录 entry: " + entryName);
                }
                long entryLimit = entryLimit(entryName);
                if (entry.getSize() > entryLimit) {
                    throw invalid("ZIP entry 展开大小超过限制: " + entryName);
                }
                Path target = staging.resolve(entryName).normalize();
                if (!target.startsWith(staging)) {
                    throw invalid("ZIP entry 路径越界: " + entryName);
                }
                createSecureParents(staging, target.getParent());
                long entryBytes = 0;
                OpenOption[] options = {StandardOpenOption.CREATE_NEW, StandardOpenOption.WRITE,
                        LinkOption.NOFOLLOW_LINKS};
                try (OutputStream output = Files.newOutputStream(target, options)) {
                    byte[] buffer = new byte[8192];
                    int read;
                    while ((read = zip.read(buffer)) >= 0) {
                        if (read == 0) {
                            continue;
                        }
                        entryBytes += read;
                        totalBytes += read;
                        if (entryBytes > entryLimit) {
                            throw invalid("ZIP entry 展开大小超过限制: " + entryName);
                        }
                        if (totalBytes > limits.maxExpandedBytes()) {
                            throw invalid("ZIP 总展开大小超过限制");
                        }
                        output.write(buffer, 0, read);
                    }
                }
                if (!Files.isRegularFile(target, LinkOption.NOFOLLOW_LINKS) || Files.isSymbolicLink(target)) {
                    throw invalid("ZIP entry 不是普通文件: " + entryName);
                }
                files.put(entryName, target);
                zip.closeEntry();
            }
        } catch (BusinessException e) {
            throw e;
        } catch (ZipException e) {
            throw invalid("ZIP 文件损坏: " + rootMessage(e));
        } catch (IOException | RuntimeException e) {
            throw invalid("ZIP 解压失败: " + rootMessage(e));
        }
        if (entryCount == 0 || files.isEmpty()) {
            throw invalid("ZIP 文件为空或损坏");
        }
        return new Extraction(Map.copyOf(files));
    }

    private ValidatedPackage validatePackage(String driverKey,
                                             DriverRegistryService.CuratedSelection currentSelection,
                                             Path staging,
                                             Map<String, Path> extractedFiles) throws IOException {
        Path manifestFile = requireExtracted(extractedFiles, "manifest.json");
        OfflineManifest manifest = readJson(manifestFile, limits.maxManifestBytes(), OfflineManifest.class,
                "manifest.json");
        validateManifest(manifest, driverKey);

        Path registryFile = requireExtracted(extractedFiles, REGISTRY_PATH);
        String registryHash = sha256(registryFile);
        require(registryHash.equals(manifest.registrySha256()), "registry SHA-256 与 manifest 不一致");
        DriverRegistryService packageRegistry;
        try {
            packageRegistry = DriverRegistryService.load(objectMapper, Files.newInputStream(registryFile));
        } catch (RuntimeException e) {
            throw invalid("包内 registry 校验失败: " + rootMessage(e));
        }
        require(packageRegistry.registry().revision() == manifest.registryRevision(),
                "包内 registry revision 与 manifest 不一致");
        require(currentRegistry.registry().revision() == manifest.registryRevision(),
                "离线包 registry revision 与当前应用不一致");

        RegistryDriver packageDriver = packageRegistry.findDriver(manifest.driverKey()).orElse(null);
        RegistryDriver currentDriver = currentRegistry.findDriver(driverKey).orElse(null);
        require(packageDriver != null && currentDriver != null, "registry 不包含目标驱动");
        require(packageDriver.id().equals(manifest.driverKey()) && currentDriver.id().equals(driverKey),
                "manifest driverKey 与 registry 驱动不一致");
        require(packageDriver.id().equals(currentDriver.id())
                        && java.util.Objects.equals(packageDriver.displayName(), currentDriver.displayName())
                        && java.util.Objects.equals(packageDriver.distribution(), currentDriver.distribution())
                        && java.util.Objects.equals(packageDriver.runtimeKind(), currentDriver.runtimeKind())
                        && java.util.Objects.equals(packageDriver.sampleUrl(), currentDriver.sampleUrl())
                        && java.util.Objects.equals(packageDriver.expectedClasses(), currentDriver.expectedClasses())
                        && java.util.Objects.equals(packageDriver.driverClass(), currentDriver.driverClass())
                        && java.util.Objects.equals(packageDriver.dbTypes(), currentDriver.dbTypes())
                        && java.util.Objects.equals(packageDriver.aliases(), currentDriver.aliases())
                        && java.util.Objects.equals(packageDriver.bundledCoordinates(), currentDriver.bundledCoordinates())
                        && java.util.Objects.equals(packageDriver.artifactSets(), currentDriver.artifactSets()),
                "包内驱动定义与当前 registry 不一致");

        ArtifactSet packageSet = packageDriver.artifactSets() == null ? null
                : packageDriver.artifactSets().stream()
                        .filter(item -> manifest.artifactSetId().equals(item.id()))
                        .findFirst()
                        .orElse(null);
        ArtifactSet currentSet = currentSelection.artifactSet();
        require(packageSet != null, "目标驱动不包含 artifact set");
        require(currentSet.id().equals(manifest.artifactSetId()), "目标 library 与 artifact set 不匹配");
        compareLocks(packageSet, currentSet);

        Map<String, LockedArtifact> artifactsByCanonical = new LinkedHashMap<>();
        Map<String, LockedArtifact> artifactsByPath = new LinkedHashMap<>();
        for (LockedArtifact artifact : packageSet.artifacts()) {
            artifactsByCanonical.put(artifact.gavec().canonical(), artifact);
            artifactsByPath.put(repositoryPath(artifact.gavec()), artifact);
        }
        validateLicenses(manifest.licenses(), artifactsByCanonical.keySet(), extractedFiles);

        Set<String> expectedFiles = new LinkedHashSet<>();
        expectedFiles.add("manifest.json");
        expectedFiles.add(REGISTRY_PATH);
        expectedFiles.add(CHECKSUMS_PATH);
        expectedFiles.addAll(artifactsByPath.keySet());
        expectedFiles.addAll(new LinkedHashSet<>(manifest.licenses().values()));
        require(extractedFiles.keySet().equals(expectedFiles), describeSetMismatch(
                "ZIP 文件集合不匹配", expectedFiles, extractedFiles.keySet()));

        Map<String, String> checksums = parseChecksums(requireExtracted(extractedFiles, CHECKSUMS_PATH));
        Set<String> checksumFiles = new LinkedHashSet<>(expectedFiles);
        checksumFiles.remove("manifest.json");
        checksumFiles.remove(CHECKSUMS_PATH);
        require(checksums.keySet().equals(checksumFiles), describeSetMismatch(
                "SHA256SUMS 文件集合不匹配", checksumFiles, checksums.keySet()));
        require(registryHash.equals(checksums.get(REGISTRY_PATH)), "registry SHA-256 与 SHA256SUMS 不一致");

        for (String licensePath : new LinkedHashSet<>(manifest.licenses().values())) {
            Path license = requireExtracted(extractedFiles, licensePath);
            require(Files.size(license) > 0, "LICENSE 文件不能为空: " + licensePath);
            require(sha256(license).equals(checksums.get(licensePath)),
                    "LICENSE SHA-256 校验失败: " + licensePath);
        }

        List<MavenDriverResolver.ResolvedArtifact> resolved = new ArrayList<>();
        Path rootArtifact = null;
        for (Map.Entry<String, LockedArtifact> item : artifactsByPath.entrySet()) {
            String artifactPath = item.getKey();
            LockedArtifact lock = item.getValue();
            Path artifact = requireExtracted(extractedFiles, artifactPath);
            long actualSize = Files.size(artifact);
            String actualHash = sha256(artifact);
            require(actualSize == lock.size(), "artifact size 校验失败: " + lock.gavec().canonical());
            require(actualHash.equals(lock.sha256()), "artifact SHA-256 校验失败: " + lock.gavec().canonical());
            require(actualHash.equals(checksums.get(artifactPath)),
                    "artifact SHA256SUMS 校验失败: " + lock.gavec().canonical());
            MavenDriverResolver.ResolvedArtifact resolvedArtifact = new MavenDriverResolver.ResolvedArtifact(
                    lock.gavec(), artifact, actualSize, actualHash, "offline-package");
            resolved.add(resolvedArtifact);
            if (lock.gavec().normalizedKey().equals(packageSet.root().normalizedKey())) {
                rootArtifact = artifact;
            }
        }
        require(rootArtifact != null, "artifact set root 文件缺失");
        resolved.sort(Comparator
                .comparing((MavenDriverResolver.ResolvedArtifact item) ->
                        !item.gavec().normalizedKey().equals(packageSet.root().normalizedKey()))
                .thenComparing(item -> item.gavec().canonical()));
        return new ValidatedPackage(packageDriver, packageSet, List.copyOf(resolved),
                rootArtifact, Map.copyOf(extractedFiles));
    }

    private void validateManifest(OfflineManifest manifest, String driverKey) {
        require(manifest != null, "manifest 不能为空");
        require(SCHEMA_VERSION.equals(manifest.schemaVersion()), "不支持的离线包 schemaVersion");
        require(driverKey.equals(manifest.driverKey()), "manifest driverKey 与请求不一致");
        require(manifest.registryRevision() > 0, "manifest registryRevision 非法");
        require(manifest.artifactSetId() != null && !manifest.artifactSetId().isBlank(),
                "manifest artifactSetId 不能为空");
        require(REGISTRY_PATH.equals(manifest.registryPath()), "manifest registryPath 非法");
        require(CHECKSUMS_PATH.equals(manifest.checksumsPath()), "manifest checksumsPath 非法");
        require(manifest.registrySha256() != null && SHA256.matcher(manifest.registrySha256()).matches(),
                "manifest registrySha256 非法");
        require(manifest.licenses() != null, "manifest licenses 不能为空");
    }

    private void compareLocks(ArtifactSet packaged, ArtifactSet current) {
        require(packaged.id().equals(current.id()), "artifact set id 与当前 registry 不一致");
        require(packaged.dependencyClosureComplete() == current.dependencyClosureComplete(),
                "artifact set closure 标志与当前 registry 不一致");
        require(packaged.root().normalizedKey().equals(current.root().normalizedKey()),
                "artifact set root 与当前 registry 不一致");
        Map<String, LockedArtifact> packagedByKey = byGavec(packaged.artifacts());
        Map<String, LockedArtifact> currentByKey = byGavec(current.artifacts());
        require(packagedByKey.keySet().equals(currentByKey.keySet()), "artifact GAVEC 集合与当前 registry 不一致");
        for (String key : currentByKey.keySet()) {
            LockedArtifact left = packagedByKey.get(key);
            LockedArtifact right = currentByKey.get(key);
            require(left.gavec().canonical().equals(right.gavec().canonical()),
                    "artifact GAVEC 与当前 registry 不一致: " + right.gavec().canonical());
            require(left.size() == right.size(),
                    "artifact size 与当前 registry 不一致: " + right.gavec().canonical());
            require(left.sha256().equals(right.sha256()),
                    "artifact SHA-256 与当前 registry 不一致: " + right.gavec().canonical());
            require(lockFingerprint(left).equals(lockFingerprint(right)),
                    "artifact fingerprint 与当前 registry 不一致: " + right.gavec().canonical());
        }
    }

    private Map<String, LockedArtifact> byGavec(List<LockedArtifact> artifacts) {
        Map<String, LockedArtifact> result = new LinkedHashMap<>();
        artifacts.stream().sorted(Comparator.comparing(item -> item.gavec().canonical()))
                .forEach(item -> result.put(item.gavec().normalizedKey(), item));
        return result;
    }

    private String lockFingerprint(LockedArtifact artifact) {
        try {
            return sha256(objectMapper.writeValueAsBytes(artifact));
        } catch (IOException e) {
            throw invalid("artifact fingerprint 计算失败");
        }
    }

    private void validateLicenses(Map<String, String> licenses,
                                  Set<String> artifactCanonicals,
                                  Map<String, Path> files) throws IOException {
        require(licenses.keySet().equals(artifactCanonicals), describeSetMismatch(
                "manifest licenses 绑定不完整", artifactCanonicals, licenses.keySet()));
        require(new HashSet<>(licenses.values()).size() == licenses.size(),
                "每个 artifact 必须绑定独立的 LICENSE 文件");
        for (Map.Entry<String, String> item : licenses.entrySet()) {
            String path = item.getValue();
            require(path != null && path.startsWith("LICENSES/") && !path.endsWith("/"),
                    "LICENSE 路径非法: " + item.getKey());
            String validated = validateEntryName(path, false);
            require(path.equals(validated), "LICENSE 路径必须为规范路径: " + path);
            Path license = files.get(path);
            require(license != null && Files.size(license) > 0, "LICENSE 文件缺失或为空: " + path);
        }
    }

    private Map<String, String> parseChecksums(Path checksumsFile) throws IOException {
        String text = readUtf8(checksumsFile, limits.maxChecksumsBytes(), CHECKSUMS_PATH);
        Map<String, String> result = new LinkedHashMap<>();
        String[] lines = text.split("\\r?\\n", -1);
        int effectiveLines = lines.length;
        if (effectiveLines > 0 && lines[effectiveLines - 1].isEmpty()) {
            effectiveLines--;
        }
        require(effectiveLines > 0, "SHA256SUMS 不能为空");
        for (int i = 0; i < effectiveLines; i++) {
            Matcher matcher = CHECKSUM_LINE.matcher(lines[i]);
            require(matcher.matches(), "SHA256SUMS 格式非法: line " + (i + 1));
            String path = matcher.group(2);
            require(path.equals(validateEntryName(path, false)), "SHA256SUMS 路径非法: " + path);
            require(result.putIfAbsent(path, matcher.group(1)) == null, "SHA256SUMS 包含重复路径: " + path);
        }
        return result;
    }

    private <T> T readJson(Path file, long maxBytes, Class<T> type, String label) throws IOException {
        String text = readUtf8(file, maxBytes, label);
        try {
            return objectMapper.readValue(text, type);
        } catch (IOException | RuntimeException e) {
            throw invalid(label + " JSON 非法: " + rootMessage(e));
        }
    }

    private String readUtf8(Path file, long maxBytes, String label) throws IOException {
        long size = Files.size(file);
        require(size > 0 && size <= maxBytes, label + " 大小非法或超过限制");
        byte[] bytes = Files.readAllBytes(file);
        try {
            return StandardCharsets.UTF_8.newDecoder()
                    .onMalformedInput(CodingErrorAction.REPORT)
                    .onUnmappableCharacter(CodingErrorAction.REPORT)
                    .decode(ByteBuffer.wrap(bytes)).toString();
        } catch (CharacterCodingException e) {
            throw invalid(label + " 必须为 UTF-8");
        }
    }

    private void applyInstalledLibrary(DriverLibrary library, Path staging, Path terminal,
                                       ValidatedPackage validated) {
        Path installedRoot = terminal.resolve(staging.relativize(validated.rootArtifact())).normalize();
        Set<Path> artifactPaths = new HashSet<>();
        List<DriverFileInfoVO> installedFiles = new ArrayList<>();
        for (MavenDriverResolver.ResolvedArtifact artifact : validated.artifacts()) {
            Path normalized = artifact.path().toAbsolutePath().normalize();
            artifactPaths.add(normalized);
            Path installed = terminal.resolve(staging.relativize(normalized)).normalize();
            installedFiles.add(fileInfo(installed, artifact));
        }
        validated.files().entrySet().stream()
                .filter(item -> !artifactPaths.contains(item.getValue().toAbsolutePath().normalize()))
                .sorted(Map.Entry.comparingByKey())
                .map(item -> terminal.resolve(staging.relativize(
                        item.getValue().toAbsolutePath().normalize())).normalize())
                .map(this::fileInfo)
                .forEach(installedFiles::add);
        long total = validated.artifacts().stream().mapToLong(MavenDriverResolver.ResolvedArtifact::size).sum();
        library.setPath(installedRoot.toAbsolutePath().toString());
        library.setFiles(writeJson(installedFiles));
        library.setSize(formatSize(total));
        library.setType("maven");
        library.setStatus("installed");
    }

    private DriverFileInfoVO fileInfo(Path file) {
        DriverFileInfoVO info = new DriverFileInfoVO();
        info.setName(file.getFileName().toString());
        info.setPath(file.toAbsolutePath().toString());
        try {
            info.setSize(formatSize(Files.size(file)));
            info.setSha256(sha256(file));
        } catch (IOException e) {
            throw new BusinessException("离线驱动文件信息读取失败: " + rootMessage(e), e);
        }
        info.setType(file.getFileName().toString().toLowerCase(Locale.ROOT).endsWith(".jar")
                ? "jar" : "other");
        return info;
    }

    private DriverFileInfoVO fileInfo(Path file, MavenDriverResolver.ResolvedArtifact artifact) {
        DriverFileInfoVO info = new DriverFileInfoVO();
        info.setName(file.getFileName().toString());
        info.setPath(file.toAbsolutePath().toString());
        info.setSize(formatSize(artifact.size()));
        info.setSha256(artifact.sha256());
        info.setType("jar".equalsIgnoreCase(artifact.gavec().extension()) ? "jar" : "other");
        return info;
    }

    private DriverLibraryVO toVO(DriverLibrary library) {
        DriverLibraryVO vo = new DriverLibraryVO();
        vo.setId(library.getId());
        vo.setName(library.getName());
        vo.setType(library.getType());
        vo.setVersion(library.getVersion());
        vo.setSize(library.getSize());
        vo.setStatus(library.getStatus());
        vo.setPath(library.getPath());
        vo.setMavenCoords(library.getMavenCoords());
        try {
            DriverFileInfoVO[] files = objectMapper.readValue(library.getFiles(), DriverFileInfoVO[].class);
            vo.setFiles(List.of(files));
        } catch (IOException e) {
            throw new BusinessException("驱动文件信息反序列化失败", e);
        }
        return vo;
    }

    private String writeJson(Object value) {
        try {
            return objectMapper.writeValueAsString(value);
        } catch (IOException e) {
            throw new BusinessException("驱动文件信息序列化失败", e);
        }
    }

    private Path stagingPath(String driverKey, String artifactSetId) {
        return driverDirectory(driverKey).resolve(".staging")
                .resolve(artifactSetId + "-" + UUID.randomUUID()).normalize();
    }

    private Path terminalPath(String driverKey, String artifactSetId) {
        return driverDirectory(driverKey).resolve("offline")
                .resolve(artifactSetId + "-" + UUID.randomUUID()).normalize();
    }

    private Path driverDirectory(String driverKey) {
        Path directory = driversRoot.resolve(driverKey).normalize();
        if (!directory.startsWith(driversRoot)) {
            throw invalid("驱动目录越界");
        }
        return directory;
    }

    private void createSecureDirectory(Path directory) throws IOException {
        Files.createDirectories(driversRoot);
        require(!Files.isSymbolicLink(driversRoot), "驱动根目录不能是符号链接");
        createSecureParents(driversRoot, directory);
    }

    private void createSecureParents(Path base, Path directory) throws IOException {
        if (directory == null || !directory.normalize().startsWith(base.normalize())) {
            throw invalid("ZIP 目标目录越界");
        }
        Path current = base;
        Path relative = base.relativize(directory);
        for (Path segment : relative) {
            current = current.resolve(segment);
            if (Files.exists(current, LinkOption.NOFOLLOW_LINKS)) {
                require(Files.isDirectory(current, LinkOption.NOFOLLOW_LINKS) && !Files.isSymbolicLink(current),
                        "ZIP 目标路径不是安全目录: " + current.getFileName());
            } else {
                Files.createDirectory(current);
            }
        }
    }

    private void atomicMove(Path source, Path target) {
        try {
            createSecureParents(driversRoot, target.getParent());
        } catch (IOException e) {
            throw new BusinessException("离线驱动包无法原子安装: " + rootMessage(e), e);
        }

        try {
            try {
                directoryMover.move(source, target, StandardCopyOption.ATOMIC_MOVE);
            } catch (AtomicMoveNotSupportedException e) {
                directoryMover.move(source, target);
            }
        } catch (IOException moveError) {
            try {
                copyDirectory(source, target);
                // Best effort: verifier-held Windows handles may delay staging cleanup.
                deleteDirectory(source);
            } catch (IOException | RuntimeException copyError) {
                deleteDirectory(target);
                copyError.addSuppressed(moveError);
                throw new BusinessException("离线驱动包无法原子安装: " + rootMessage(copyError), copyError);
            }
        }
    }

    private void copyDirectory(Path source, Path target) throws IOException {
        if (Files.exists(target, LinkOption.NOFOLLOW_LINKS)) {
            throw new FileAlreadyExistsException(target.toString());
        }
        try (var walk = Files.walk(source)) {
            for (Path current : walk.toList()) {
                Path destination = target.resolve(source.relativize(current));
                if (Files.isDirectory(current, LinkOption.NOFOLLOW_LINKS)) {
                    Files.createDirectories(destination);
                } else {
                    Files.createDirectories(destination.getParent());
                    Files.copy(current, destination, StandardCopyOption.REPLACE_EXISTING,
                            StandardCopyOption.COPY_ATTRIBUTES);
                }
            }
        }
    }

    private String validateEntryName(String raw, boolean directory) {
        require(raw != null && !raw.isEmpty(), "ZIP entry 名称不能为空");
        require(raw.indexOf('\0') < 0, "ZIP entry 名称包含 NUL");
        require(raw.indexOf('\\') < 0, "ZIP entry 不允许反斜杠: " + raw);
        require(!raw.startsWith("/") && !DRIVE_PATH.matcher(raw).matches(), "ZIP entry 不允许绝对路径: " + raw);
        String value = directory ? stripTrailingSlash(raw) : raw;
        require(!value.isEmpty(), "ZIP entry 名称不能为空");
        String[] segments = value.split("/", -1);
        for (String segment : segments) {
            require(!segment.isEmpty() && !".".equals(segment) && !"..".equals(segment),
                    "ZIP entry 路径非法: " + raw);
        }
        return directory ? value + "/" : value;
    }

    private long entryLimit(String entryName) {
        if ("manifest.json".equals(entryName)) {
            return limits.maxManifestBytes();
        }
        if (REGISTRY_PATH.equals(entryName)) {
            return limits.maxRegistryBytes();
        }
        if (CHECKSUMS_PATH.equals(entryName)) {
            return limits.maxChecksumsBytes();
        }
        if (entryName.startsWith("LICENSES/")) {
            return Math.min(limits.maxEntryBytes(), limits.maxRegistryBytes());
        }
        return limits.maxEntryBytes();
    }

    private String normalizeDriverKey(String value) {
        String normalized = value == null ? "" : value.trim().toLowerCase(Locale.ROOT).replace('_', '-');
        if (!SAFE_DRIVER_KEY.matcher(normalized).matches()) {
            throw new BusinessException(400, "驱动标识非法");
        }
        return normalized;
    }

    private static String repositoryPath(Gavec gavec) {
        String classifier = gavec.classifier().isBlank() ? "" : "-" + gavec.classifier();
        String filename = gavec.artifactId() + "-" + gavec.version() + classifier + "." + gavec.extension();
        return "repository/" + gavec.groupId().replace('.', '/') + "/" + gavec.artifactId() + "/"
                + gavec.version() + "/" + filename;
    }

    private static Path requireExtracted(Map<String, Path> files, String path) {
        Path file = files.get(path);
        if (file == null) {
            throw invalid("离线包缺少文件: " + path);
        }
        return file;
    }

    private static String stripTrailingSlash(String value) {
        return value.endsWith("/") ? value.substring(0, value.length() - 1) : value;
    }

    private static String describeSetMismatch(String label, Set<String> expected, Set<String> actual) {
        List<String> missing = expected.stream().filter(item -> !actual.contains(item)).sorted().toList();
        List<String> extra = actual.stream().filter(item -> !expected.contains(item)).sorted().toList();
        return label + ", missing=" + missing + ", extra=" + extra;
    }

    private static String formatSize(long bytes) {
        if (bytes <= 0) {
            return "";
        }
        if (bytes < 1024) {
            return bytes + " B";
        }
        double kb = bytes / 1024.0;
        if (kb < 1024) {
            return String.format(Locale.ROOT, "%.1f KB", kb);
        }
        return String.format(Locale.ROOT, "%.1f MB", kb / 1024.0);
    }

    private static String sha256(Path file) throws IOException {
        try (InputStream input = Files.newInputStream(file)) {
            MessageDigest digest = sha256Digest();
            byte[] buffer = new byte[8192];
            int read;
            while ((read = input.read(buffer)) >= 0) {
                if (read > 0) {
                    digest.update(buffer, 0, read);
                }
            }
            return HexFormat.of().formatHex(digest.digest());
        }
    }

    private static String sha256(byte[] bytes) {
        MessageDigest digest = sha256Digest();
        return HexFormat.of().formatHex(digest.digest(bytes));
    }

    private record LibraryState(String type, String size, String status, String path, String files) {
        private static LibraryState capture(DriverLibrary library) {
            return new LibraryState(library.getType(), library.getSize(), library.getStatus(),
                    library.getPath(), library.getFiles());
        }

        private void restore(DriverLibrary library) {
            library.setType(type);
            library.setSize(size);
            library.setStatus(status);
            library.setPath(path);
            library.setFiles(files);
        }

        private boolean hasFiles() {
            return (path != null && !path.isBlank())
                    || (files != null && !files.isBlank() && !"[]".equals(files));
        }

        private DriverLibrary retiredLibrary() {
            DriverLibrary library = new DriverLibrary();
            library.setType(type);
            library.setSize(size);
            library.setStatus(status);
            library.setPath(path);
            library.setFiles(files);
            return library;
        }
    }

    private static MessageDigest sha256Digest() {
        try {
            return MessageDigest.getInstance("SHA-256");
        } catch (Exception e) {
            throw new IllegalStateException("SHA-256 unavailable", e);
        }
    }

    private static void deleteDirectory(Path directory) {
        if (directory == null || !Files.exists(directory, LinkOption.NOFOLLOW_LINKS)) {
            return;
        }
        try (var walk = Files.walk(directory)) {
            walk.sorted(Comparator.reverseOrder()).forEach(path -> {
                try {
                    Files.deleteIfExists(path);
                } catch (IOException ignored) {
                }
            });
        } catch (IOException ignored) {
        }
    }

    private static String rootMessage(Throwable throwable) {
        Throwable current = throwable;
        while (current.getCause() != null && current.getCause() != current) {
            current = current.getCause();
        }
        return current.getMessage() == null ? throwable.getClass().getSimpleName() : current.getMessage();
    }

    private static void require(boolean condition, String message) {
        if (!condition) {
            throw invalid(message);
        }
    }

    private static BusinessException invalid(String message) {
        return new BusinessException(400, message);
    }

    @FunctionalInterface
    interface DirectoryMover {
        void move(Path source, Path target, CopyOption... options) throws IOException;
    }

    record Limits(int maxEntries, long maxEntryBytes, long maxExpandedBytes,
                  long maxManifestBytes, long maxRegistryBytes, long maxChecksumsBytes) {
        Limits {
            if (maxEntries < 1 || maxEntryBytes < 1 || maxExpandedBytes < 1
                    || maxManifestBytes < 1 || maxRegistryBytes < 1 || maxChecksumsBytes < 1) {
                throw new IllegalArgumentException("非法离线包限制");
            }
        }
    }

    record OfflineManifest(String schemaVersion, String driverKey, int registryRevision,
                           String artifactSetId, String registryPath, String registrySha256,
                           String checksumsPath, Map<String, String> licenses) {
    }

    private record Extraction(Map<String, Path> files) {
    }

    private record ValidatedPackage(RegistryDriver driver, ArtifactSet artifactSet,
                                    List<MavenDriverResolver.ResolvedArtifact> artifacts,
                                    Path rootArtifact, Map<String, Path> files) {
    }
}
