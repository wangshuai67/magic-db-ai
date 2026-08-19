package com.magicsqlai.service.impl;

import com.baomidou.mybatisplus.core.conditions.query.LambdaQueryWrapper;
import com.fasterxml.jackson.core.type.TypeReference;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.magicsqlai.common.BusinessException;
import com.magicsqlai.driver.DriverKeyPolicy;
import com.magicsqlai.driver.registry.ArtifactSet;
import com.magicsqlai.driver.registry.DriverRegistryService;
import com.magicsqlai.driver.resolver.DriverTelemetrySanitizer;
import com.magicsqlai.driver.resolver.MavenDriverResolver;
import com.magicsqlai.driver.validation.DriverArtifactVerifier;
import com.magicsqlai.dto.DriverDownloadTelemetry;
import com.magicsqlai.entity.DriverDescriptor;
import com.magicsqlai.entity.DriverLibrary;
import com.magicsqlai.mapper.DriverDescriptorMapper;
import com.magicsqlai.mapper.DriverLibraryMapper;
import com.magicsqlai.service.DriverDownloadTaskProgressListener;
import com.magicsqlai.service.DriverRuntimeService;
import com.magicsqlai.vo.DriverFileInfoVO;
import lombok.extern.slf4j.Slf4j;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Service;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.support.TransactionSynchronization;
import org.springframework.transaction.support.TransactionSynchronizationManager;
import org.springframework.transaction.support.TransactionTemplate;
import org.springframework.web.multipart.MultipartFile;

import java.io.InputStream;
import java.net.URL;
import java.net.URLClassLoader;
import java.nio.file.AtomicMoveNotSupportedException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.StandardCopyOption;
import java.security.MessageDigest;
import java.sql.Driver;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.ServiceLoader;
import java.util.concurrent.CancellationException;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.concurrent.atomic.AtomicLong;
import java.util.jar.JarEntry;
import java.util.jar.JarFile;
import java.util.regex.Pattern;

@Slf4j
@Service
public class DriverRuntimeServiceImpl implements DriverRuntimeService {

    private static final TypeReference<List<DriverFileInfoVO>> FILE_LIST = new TypeReference<>() {};
    private static final Pattern SAFE_FILE = Pattern.compile("[^a-zA-Z0-9._-]+");

    private final DriverDescriptorMapper descriptorMapper;
    private final DriverLibraryMapper libraryMapper;
    private final ObjectMapper objectMapper;
    private final DriverRegistryService driverRegistryService;
    private final MavenDriverResolver mavenDriverResolver;
    private final DriverArtifactVerifier driverArtifactVerifier;
    private final DriverLifecycleCoordinator lifecycleCoordinator;
    private final DriverClassLoaderRegistry classLoaderRegistry;
    private final TransactionTemplate transactionTemplate;

    public DriverRuntimeServiceImpl(
            DriverDescriptorMapper descriptorMapper,
            DriverLibraryMapper libraryMapper,
            ObjectMapper objectMapper,
            DriverRegistryService driverRegistryService,
            MavenDriverResolver mavenDriverResolver,
            DriverArtifactVerifier driverArtifactVerifier,
            DriverLifecycleCoordinator lifecycleCoordinator,
            DriverClassLoaderRegistry classLoaderRegistry,
            PlatformTransactionManager transactionManager) {
        this.descriptorMapper = descriptorMapper;
        this.libraryMapper = libraryMapper;
        this.objectMapper = objectMapper;
        this.driverRegistryService = driverRegistryService;
        this.mavenDriverResolver = mavenDriverResolver;
        this.driverArtifactVerifier = driverArtifactVerifier;
        this.lifecycleCoordinator = lifecycleCoordinator;
        this.classLoaderRegistry = classLoaderRegistry;
        this.transactionTemplate = new TransactionTemplate(transactionManager);
    }

    @Value("${app.drivers.dir:./drivers}")
    private String driversDir;

    @Override
    public DriverLibrary installLibrary(DriverDescriptor descriptor, DriverLibrary library) {
        if (library == null) {
            throw new BusinessException("驱动库不存在");
        }
        if ("installed".equals(library.getStatus()) && hasUsablePath(library)) {
            return library;
        }
        LibraryState before = LibraryState.capture(library);
        List<Path> existingPaths = libraryPaths(library);
        AtomicBoolean completionAware = new AtomicBoolean();
        PreparedMavenLibrary prepared = null;
        try {
            if (hasMavenCoords(library) || !"jar".equalsIgnoreCase(library.getType())) {
                prepared = prepareMavenLibrary(descriptor, library, null, new AtomicLong());
            }
            return commitInstall(descriptor, library, prepared, before, existingPaths, completionAware);
        } catch (RuntimeException | Error error) {
            if (completionAware.get()) {
                cleanupStaging(prepared);
            } else {
                cleanupPrepared(prepared);
                cleanupNewLibraryFiles(existingPaths, library);
                before.restore(library);
            }
            throw error;
        }
    }

    @Override
    public DriverLibrary installLibraryForTask(DriverDescriptor descriptor, DriverLibrary library,
                                               DriverDownloadTaskProgressListener listener) {
        if (library == null) {
            throw new BusinessException("驱动库不存在");
        }
        if (listener == null) {
            throw new IllegalArgumentException("Driver download task listener is required");
        }

        LibraryState before = LibraryState.capture(library);
        List<Path> existingPaths = libraryPaths(library);
        AtomicBoolean completionAware = new AtomicBoolean();
        PreparedMavenLibrary prepared = null;
        try {
            AtomicLong downloadedBytes = new AtomicLong();
            listener.onStage("RESOLVING", "正在解析驱动和 Maven 依赖", true, 0L, null);
            checkTaskCanceled(listener);

            if ("installed".equals(library.getStatus()) && hasUsablePath(library)) {
                listener.onStage("VERIFYING", "驱动文件已存在，正在校验可用性", true, 0L, null);
            } else if (hasMavenCoords(library) || !"jar".equalsIgnoreCase(library.getType())) {
                prepared = prepareMavenLibrary(descriptor, library, listener, downloadedBytes);
            } else {
                listener.onStage("VERIFYING", "正在校验本地 JAR 文件", true, 0L, null);
            }

            checkTaskCanceled(listener);
            listener.onStage("REGISTERING", "正在注册驱动并刷新运行时", false,
                    downloadedBytes.get(), null);
            return commitInstall(descriptor, library, prepared, before, existingPaths, completionAware);
        } catch (RuntimeException | Error error) {
            if (completionAware.get()) {
                cleanupStaging(prepared);
            } else {
                cleanupPrepared(prepared);
                cleanupNewLibraryFiles(existingPaths, library);
                before.restore(library);
            }
            throw error;
        }
    }

    private DriverLibrary commitInstall(
            DriverDescriptor descriptor,
            DriverLibrary library,
            PreparedMavenLibrary prepared,
            LibraryState before,
            List<Path> existingPaths,
            AtomicBoolean completionAware) {
        return transactionTemplate.execute(status -> {
            DriverLibrary installed = lifecycleCoordinator.execute(descriptor.getDriverKey(), () -> {
                if (prepared != null) {
                    publishMavenLibrary(library, prepared);
                    library.setType("maven");
                } else if ("jar".equalsIgnoreCase(library.getType())) {
                    installJarLibrary(descriptor, library);
                }
                library.setStatus("installed");
                completionAware.set(registerInstallRollbackCleanup(
                        before, existingPaths, library));
                if (libraryMapper.updateById(library) != 1) {
                    throw new BusinessException("驱动库状态已变化，请刷新后重试");
                }
                return library;
            });
            if (!existingPaths.isEmpty()) {
                deleteLibraryFilesAfterCommit(before.retiredLibrary());
            }
            return installed;
        });
    }

    @Override
    public DriverLibrary storeUploadedJar(DriverDescriptor descriptor, MultipartFile file, int sortOrder) {
        if (file == null || file.isEmpty()) {
            throw new BusinessException("上传文件为空");
        }
        String original = file.getOriginalFilename() == null ? "driver.jar" : file.getOriginalFilename();
        if (!original.toLowerCase(Locale.ROOT).endsWith(".jar")) {
            throw new BusinessException("只支持上传 .jar 文件");
        }
        Path staging = null;
        Path target = null;
        AtomicBoolean completionAware = new AtomicBoolean();
        try {
            String filename = java.util.UUID.randomUUID() + "-" + safeFilename(original);
            Path stagingDir = driverDir(descriptor.getDriverKey()).resolve(".staging").resolve("uploads");
            Path targetDir = driverDir(descriptor.getDriverKey()).resolve("uploads");
            Files.createDirectories(stagingDir);
            staging = stagingDir.resolve(filename);
            target = targetDir.resolve(filename);
            try (InputStream in = file.getInputStream()) {
                Files.copy(in, staging, StandardCopyOption.REPLACE_EXISTING);
            }
            Path stagedPath = staging;
            Path targetPath = target;
            DriverFileInfoVO stagedInfo = fileInfo(stagedPath);
            driverArtifactVerifier.verifyUploadedJar(
                    stagedPath, descriptor.getDriverClass(), descriptor.getSampleUrl());
            DriverLibrary library = new DriverLibrary();
            library.setDriverId(descriptor.getId());
            library.setName(original);
            library.setType("jar");
            library.setVersion("");
            library.setSize(stagedInfo.getSize());
            library.setStatus("installed");
            library.setPath(target.toAbsolutePath().toString());
            library.setMavenCoords("");
            library.setFiles(writeFiles(List.of(stagedInfo)));
            library.setSortOrder(sortOrder);
            DriverLibrary stored = lifecycleCoordinator.execute(descriptor.getDriverKey(), () -> {
                try {
                    Files.createDirectories(targetPath.getParent());
                } catch (Exception e) {
                    throw new BusinessException("创建上传驱动目录失败: " + rootMessage(e), e);
                }
                moveFile(stagedPath, targetPath);
                completionAware.set(registerCreatedFilesRollbackCleanup(List.of(targetPath)));
                DriverFileInfoVO installedInfo = fileInfo(targetPath);
                library.setSize(installedInfo.getSize());
                library.setFiles(writeFiles(List.of(installedInfo)));
                if (libraryMapper.insert(library) != 1) {
                    throw new BusinessException("驱动库保存失败，请刷新后重试");
                }
                return library;
            });
            return stored;
        } catch (BusinessException e) {
            deleteFileQuietly(staging);
            if (!completionAware.get()) {
                deleteFileQuietly(target);
            }
            throw e;
        } catch (Exception e) {
            deleteFileQuietly(staging);
            if (!completionAware.get()) {
                deleteFileQuietly(target);
            }
            throw new BusinessException("上传 JAR 失败: " + rootMessage(e), e);
        }
    }

    @Override
    public List<String> findDriverClasses(DriverDescriptor descriptor, List<DriverLibrary> libraries) {
        LinkedHashMap<String, Boolean> classes = new LinkedHashMap<>();
        String driverClass = descriptor.getDriverClass();
        if (driverClass != null && !driverClass.isBlank()) {
            classes.put(driverClass, Boolean.TRUE);
        }
        if (classAvailable(driverClass, Thread.currentThread().getContextClassLoader())) {
            return new ArrayList<>(classes.keySet());
        }
        URLClassLoader loader = buildClassLoader(descriptor.getDriverKey(), libraries);
        if (loader != null) {
            try (loader) {
                classes.putAll(scanDriverClasses(loader, libraries));
                if (classAvailable(driverClass, loader)) {
                    classes.put(driverClass, Boolean.TRUE);
                }
            } catch (Exception e) {
                log.debug("Failed to close temporary driver scanner for {}: {}",
                        descriptor.getDriverKey(), e.getMessage());
            }
        }
        fallbackClasses(driverClass).forEach(c -> classes.put(c, Boolean.TRUE));
        return classes.keySet().stream().filter(s -> s != null && !s.isBlank()).toList();
    }

    @Override
    public ClassLoader getDriverClassLoader(String dbType, String driverClass) {
        return getDriverClassLoader(null, dbType, driverClass);
    }

    @Override
    public ClassLoader getDriverClassLoader(String driverKey, String dbType, String driverClass) {
        if (DriverKeyPolicy.isApplicationClasspathOnly(driverKey)
                || ((driverKey == null || driverKey.isBlank())
                && DriverKeyPolicy.isApplicationClasspathOnly(dbType))) {
            return null;
        }
        DriverDescriptor descriptor = null;
        String requestedKey = normalizeKey(driverKey);
        if (!requestedKey.isBlank()) {
            descriptor = descriptorMapper.selectOne(new LambdaQueryWrapper<DriverDescriptor>()
                    .eq(DriverDescriptor::getDriverKey, requestedKey)
                    .eq(DriverDescriptor::getDisabled, 0)
                    .last("LIMIT 1"));
        }

        String key = normalizeKey(dbType);
        if (descriptor == null && key.isBlank()) {
            return null;
        }

        if (descriptor == null) {
            descriptor = descriptorMapper.selectOne(new LambdaQueryWrapper<DriverDescriptor>()
                    .eq(DriverDescriptor::getDriverKey, key)
                    .eq(DriverDescriptor::getDisabled, 0)
                    .last("LIMIT 1"));
        }
        if (descriptor == null && driverClass != null && !driverClass.isBlank()) {
            descriptor = descriptorMapper.selectOne(new LambdaQueryWrapper<DriverDescriptor>()
                    .eq(DriverDescriptor::getDriverClass, driverClass)
                    .eq(DriverDescriptor::getDisabled, 0)
                    .last("LIMIT 1"));
        }
        if (descriptor == null) {
            return null;
        }
        List<DriverLibrary> libraries = libraries(descriptor.getId());
        String resolvedDriverKey = descriptor.getDriverKey();
        ClassLoader loader = classLoaderRegistry.getOrCreate(resolvedDriverKey,
                () -> buildClassLoader(resolvedDriverKey, libraries));
        if (loader != null && classAvailable(driverClass, loader)) {
            return loader;
        }
        return null;
    }

    @Override
    public void deleteLibraryFiles(DriverLibrary library) {
        java.util.Set<Path> referenced = remainingLibraryPaths(library);
        for (Path path : libraryPaths(library)) {
            if (!referenced.contains(path)) {
                deleteFileQuietly(path);
                deleteEmptyParents(path.getParent(), rootDir());
            }
        }
    }

    @Override
    public void deleteLibraryFilesAfterCommit(DriverLibrary library) {
        if (!TransactionSynchronizationManager.isSynchronizationActive()) {
            deleteLibraryFiles(library);
            return;
        }
        TransactionSynchronizationManager.registerSynchronization(new TransactionSynchronization() {
            @Override
            public void afterCommit() {
                try {
                    deleteLibraryFiles(library);
                } catch (RuntimeException error) {
                    log.warn("Failed to retire committed driver generation: {}", error.getMessage());
                }
            }
        });
    }

    @Override
    public void invalidate(String driverKey) {
        lifecycleCoordinator.execute(driverKey, () -> {
            // Pool/cache and ClassLoader invalidation are owned by the coordinator.
        });
    }

    @Override
    public List<DriverFileInfoVO> readFiles(DriverLibrary library) {
        if (library == null || library.getFiles() == null || library.getFiles().isBlank()) {
            return List.of();
        }
        try {
            return objectMapper.readValue(library.getFiles(), FILE_LIST);
        } catch (Exception e) {
            return List.of();
        }
    }

    private void checkTaskCanceled(DriverDownloadTaskProgressListener listener) {
        if (listener.isCancellationRequested() || Thread.currentThread().isInterrupted()) {
            throw new CancellationException("驱动下载已取消");
        }
    }

    private void installJarLibrary(DriverDescriptor descriptor, DriverLibrary library) {
        if (library.getPath() == null || library.getPath().isBlank()) {
            throw new BusinessException("JAR 库需要先上传文件");
        }
        Path jar = Path.of(library.getPath());
        if (!Files.isRegularFile(jar)) {
            throw new BusinessException("JAR 文件不存在: " + library.getPath());
        }
        DriverFileInfoVO info = fileInfo(jar);
        library.setSize(info.getSize());
        library.setFiles(writeFiles(List.of(info)));
    }

    private PreparedMavenLibrary prepareMavenLibrary(
            DriverDescriptor descriptor,
            DriverLibrary library,
            DriverDownloadTaskProgressListener listener,
            AtomicLong downloadedBytes) {
        String coords = requireMavenCoordinates(library);
        var curated = driverRegistryService.findCurated(descriptor.getDriverKey(), coords);
        if (curated.isPresent()) {
            return prepareCuratedMavenLibrary(descriptor, curated.get(), listener, downloadedBytes);
        }
        return prepareReleaseMavenLibrary(descriptor, coords, listener, downloadedBytes);
    }

    private String requireMavenCoordinates(DriverLibrary library) {
        String coords = library.getMavenCoords();
        if (coords == null || coords.isBlank()) {
            throw new BusinessException("Maven 坐标不能为空");
        }
        return coords.trim();
    }

    private PreparedMavenLibrary prepareCuratedMavenLibrary(
            DriverDescriptor descriptor,
            DriverRegistryService.CuratedSelection selection,
            DriverDownloadTaskProgressListener listener,
            AtomicLong downloadedBytes) {
        Path staging = driverDir(descriptor.getDriverKey()).resolve(".staging")
                .resolve(selection.artifactSet().id() + "-" + java.util.UUID.randomUUID());
        Path terminal = driverDir(descriptor.getDriverKey()).resolve("maven")
                .resolve(selection.artifactSet().id() + "-" + java.util.UUID.randomUUID());
        try {
            MavenDriverResolver.ResolutionResult resolved = mavenDriverResolver.resolve(
                    selection.artifactSet(), staging, listener);
            if (resolved.transferredBytes() != null) {
                downloadedBytes.set(resolved.transferredBytes());
            }
            if (listener != null) {
                checkTaskCanceled(listener);
                listener.onStage("VERIFYING", "正在校验驱动文件完整性", true,
                        downloadedBytes.get(), null);
                listener.onTelemetry(verificationTelemetry(selection.artifactSet(), resolved,
                        DriverDownloadTelemetry.VerificationStatus.IN_PROGRESS, "正在校验驱动文件完整性"));
            }
            try {
                driverArtifactVerifier.verify(selection.artifactSet(), resolved.artifacts(), resolved.rootArtifact(),
                        selection.driver().driverClass(), selection.driver().sampleUrl());
            } catch (Exception verificationError) {
                if (listener != null) {
                    listener.onTelemetry(verificationTelemetry(selection.artifactSet(), resolved,
                            DriverDownloadTelemetry.VerificationStatus.FAILED,
                            DriverTelemetrySanitizer.safeMessage(rootMessage(verificationError))));
                }
                throw verificationError;
            }
            if (listener != null) {
                listener.onTelemetry(verificationTelemetry(selection.artifactSet(), resolved,
                        DriverDownloadTelemetry.VerificationStatus.PASSED, "驱动文件校验通过"));
                checkTaskCanceled(listener);
            }
            return new PreparedMavenLibrary(staging, terminal, resolved);
        } catch (CancellationException e) {
            deleteDirectory(staging);
            throw e;
        } catch (BusinessException e) {
            deleteDirectory(staging);
            throw e;
        } catch (Exception e) {
            deleteDirectory(staging);
            throw new BusinessException("下载 Maven 驱动失败: "
                    + DriverTelemetrySanitizer.safeMessage(rootMessage(e)), e);
        }
    }

    private PreparedMavenLibrary prepareReleaseMavenLibrary(
            DriverDescriptor descriptor,
            String coordinates,
            DriverDownloadTaskProgressListener listener,
            AtomicLong downloadedBytes) {
        Path staging = driverDir(descriptor.getDriverKey()).resolve(".staging")
                .resolve("release-" + java.util.UUID.randomUUID());
        Path terminal = driverDir(descriptor.getDriverKey()).resolve("maven")
                .resolve("release-" + java.util.UUID.randomUUID());
        try {
            MavenDriverResolver.ResolutionResult resolved = mavenDriverResolver.resolveRelease(
                    coordinates, staging, listener);
            if (resolved.transferredBytes() != null) {
                downloadedBytes.set(resolved.transferredBytes());
            }
            if (listener != null) {
                checkTaskCanceled(listener);
                listener.onStage("VERIFYING", "正在校验驱动文件和依赖", true,
                        downloadedBytes.get(), null);
                listener.onTelemetry(releaseVerificationTelemetry(resolved,
                        DriverDownloadTelemetry.VerificationStatus.IN_PROGRESS,
                        "正在校验驱动文件和依赖"));
            }
            try {
                driverArtifactVerifier.verifyRelease(resolved.artifacts(), resolved.rootArtifact(),
                        descriptor.getDriverClass(), descriptor.getSampleUrl());
            } catch (Exception verificationError) {
                if (listener != null) {
                    listener.onTelemetry(releaseVerificationTelemetry(resolved,
                            DriverDownloadTelemetry.VerificationStatus.FAILED,
                            DriverTelemetrySanitizer.safeMessage(rootMessage(verificationError))));
                }
                throw verificationError;
            }
            if (listener != null) {
                listener.onTelemetry(releaseVerificationTelemetry(resolved,
                        DriverDownloadTelemetry.VerificationStatus.PASSED,
                        "驱动文件校验通过"));
                checkTaskCanceled(listener);
            }
            return new PreparedMavenLibrary(staging, terminal, resolved);
        } catch (CancellationException e) {
            deleteDirectory(staging);
            throw e;
        } catch (BusinessException e) {
            deleteDirectory(staging);
            throw e;
        } catch (Exception e) {
            deleteDirectory(staging);
            throw new BusinessException("下载 Maven 驱动失败: "
                    + DriverTelemetrySanitizer.safeMessage(rootMessage(e)), e);
        }
    }

    private void publishMavenLibrary(DriverLibrary library, PreparedMavenLibrary prepared) {
        try {
            Files.createDirectories(prepared.terminal().getParent());
            publishDirectory(prepared.staging(), prepared.terminal());
            assignInstalledFiles(library, prepared.staging(), prepared.terminal(), prepared.resolved());
        } catch (Exception e) {
            cleanupPrepared(prepared);
            throw new BusinessException("发布 Maven 驱动失败: "
                    + DriverTelemetrySanitizer.safeMessage(rootMessage(e)), e);
        }
    }

    /**
     * Publish the verified staging tree without making Windows file-handle timing part of the
     * install contract. The fast path remains one atomic directory move. Some JDBC drivers keep a
     * jar handle alive briefly after verification (observed with Trino and Snowflake); Windows then
     * rejects moving the directory even though the same file is readable. Copying the immutable,
     * hash-verified tree to a unique terminal generation is safe and lets registration complete.
     */
    private void publishDirectory(Path source, Path target) throws Exception {
        try {
            moveDirectory(source, target);
            return;
        } catch (Exception moveError) {
            log.warn("Atomic driver directory publish failed; falling back to verified copy: {}",
                    DriverTelemetrySanitizer.safeMessage(rootMessage(moveError)));
            try {
                copyDirectory(source, target);
                // Best effort: a verifier-held Windows handle may delay removal. Staging is never
                // exposed as an installed path and the next cleanup pass can remove any residue.
                deleteDirectory(source);
            } catch (Exception copyError) {
                deleteDirectory(target);
                copyError.addSuppressed(moveError);
                throw copyError;
            }
        }
    }

    private void copyDirectory(Path source, Path target) throws Exception {
        if (Files.exists(target)) {
            throw new java.nio.file.FileAlreadyExistsException(target.toString());
        }
        try (var walk = Files.walk(source)) {
            for (Path current : walk.toList()) {
                Path destination = target.resolve(source.relativize(current));
                if (Files.isDirectory(current)) {
                    Files.createDirectories(destination);
                } else {
                    Files.createDirectories(destination.getParent());
                    Files.copy(current, destination, StandardCopyOption.REPLACE_EXISTING,
                            StandardCopyOption.COPY_ATTRIBUTES);
                }
            }
        }
    }

    private void cleanupPrepared(PreparedMavenLibrary prepared) {
        if (prepared == null) {
            return;
        }
        cleanupStaging(prepared);
        deleteDirectory(prepared.terminal());
    }

    private void cleanupStaging(PreparedMavenLibrary prepared) {
        if (prepared != null) {
            deleteDirectory(prepared.staging());
        }
    }

    private void assignInstalledFiles(DriverLibrary library, Path staging, Path terminal,
                                      MavenDriverResolver.ResolutionResult resolved) {
        Path root = terminal.resolve(staging.relativize(resolved.rootArtifact()));
        List<Path> installedFiles = resolved.artifacts().stream()
                .map(item -> terminal.resolve(staging.relativize(item.path())))
                .toList();
        List<DriverFileInfoVO> files = installedFiles.stream().map(this::fileInfo).toList();
        library.setPath(root.toAbsolutePath().normalize().toString());
        library.setSize(formatSize(installedFiles.stream().mapToLong(this::fileSize).sum()));
        library.setFiles(writeFiles(files));
    }

    private DriverDownloadTelemetry releaseVerificationTelemetry(
            MavenDriverResolver.ResolutionResult resolved,
            DriverDownloadTelemetry.VerificationStatus status,
            String message) {
        return new DriverDownloadTelemetry(null, null, resolved.transferredBytes(),
                repositoryAttempts(resolved), actualSource(resolved), actualSha256(resolved),
                status, DriverTelemetrySanitizer.safeMessage(message));
    }

    private DriverDownloadTelemetry verificationTelemetry(
            ArtifactSet lockedSet,
            MavenDriverResolver.ResolutionResult resolved,
            DriverDownloadTelemetry.VerificationStatus status,
            String message) {
        long expectedBytes = 0;
        Map<String, String> expectedSha256 = new LinkedHashMap<>();
        for (var artifact : lockedSet.artifacts()) {
            expectedBytes = Math.addExact(expectedBytes, artifact.size());
            expectedSha256.put(artifact.gavec().canonical(), artifact.sha256());
        }
        return new DriverDownloadTelemetry(expectedBytes, expectedSha256, resolved.transferredBytes(),
                repositoryAttempts(resolved), actualSource(resolved), actualSha256(resolved),
                status, DriverTelemetrySanitizer.safeMessage(message));
    }

    private Map<String, String> actualSha256(MavenDriverResolver.ResolutionResult resolved) {
        Map<String, String> hashes = new LinkedHashMap<>();
        resolved.artifacts().forEach(artifact ->
                hashes.put(artifact.gavec().canonical(), artifact.sha256()));
        return hashes;
    }

    private String actualSource(MavenDriverResolver.ResolutionResult resolved) {
        return resolved.artifacts().stream()
                .filter(artifact -> artifact.path().equals(resolved.rootArtifact()))
                .map(MavenDriverResolver.ResolvedArtifact::source)
                .map(this::safeTelemetrySource)
                .findFirst()
                .orElse(null);
    }

    private List<DriverDownloadTelemetry.RepositoryAttempt> repositoryAttempts(
            MavenDriverResolver.ResolutionResult resolved) {
        return resolved.attempts().stream()
                .map(attempt -> new DriverDownloadTelemetry.RepositoryAttempt(
                        attempt.repositoryId(), safeTelemetrySource(attempt.source()), attempt.category(), attempt.bytes(),
                        attempt.success(), DriverTelemetrySanitizer.safeMessage(attempt.message())))
                .toList();
    }

    private String safeTelemetrySource(String source) {
        if (source == null || source.isBlank()) {
            return source;
        }
        if (source.startsWith("https://") || source.startsWith("http://") || source.startsWith("file:")) {
            return DriverTelemetrySanitizer.safeOrigin(source);
        }
        try {
            if (Path.of(source).isAbsolute()) {
                return "local-cache";
            }
        } catch (RuntimeException ignored) {
            return "unknown";
        }
        return source.contains("/") || source.contains("\\") ? "unknown" : source;
    }

    private boolean registerInstallRollbackCleanup(LibraryState before,
                                                   List<Path> existingPaths,
                                                   DriverLibrary current) {
        if (!TransactionSynchronizationManager.isSynchronizationActive()) {
            return false;
        }
        List<Path> createdPaths = newLibraryPaths(existingPaths, current);
        if (createdPaths.isEmpty()) {
            return false;
        }
        TransactionSynchronizationManager.registerSynchronization(new TransactionSynchronization() {
            @Override
            public int getOrder() {
                return LOWEST_PRECEDENCE - 100;
            }

            @Override
            public void afterCompletion(int status) {
                if (status == TransactionSynchronization.STATUS_ROLLED_BACK) {
                    deleteCreatedFiles(createdPaths);
                    before.restore(current);
                }
            }
        });
        return true;
    }

    private boolean registerCreatedFilesRollbackCleanup(List<Path> createdPaths) {
        if (!TransactionSynchronizationManager.isSynchronizationActive()) {
            return false;
        }
        List<Path> safeCreatedPaths = createdPaths.stream()
                .map(path -> normalizedFilePath(path == null ? null : path.toString()))
                .filter(java.util.Objects::nonNull)
                .distinct()
                .toList();
        if (safeCreatedPaths.isEmpty()) {
            return false;
        }
        TransactionSynchronizationManager.registerSynchronization(new TransactionSynchronization() {
            @Override
            public int getOrder() {
                return LOWEST_PRECEDENCE - 100;
            }

            @Override
            public void afterCompletion(int status) {
                if (status == TransactionSynchronization.STATUS_ROLLED_BACK) {
                    deleteCreatedFiles(safeCreatedPaths);
                }
            }
        });
        return true;
    }

    private void cleanupNewLibraryFiles(List<Path> existingPaths, DriverLibrary current) {
        deleteCreatedFiles(newLibraryPaths(existingPaths, current));
    }

    private List<Path> newLibraryPaths(List<Path> existingPaths, DriverLibrary current) {
        java.util.Set<Path> preserved = existingPaths == null
                ? java.util.Set.of()
                : java.util.Set.copyOf(existingPaths);
        return libraryPaths(current).stream()
                .filter(candidate -> !preserved.contains(candidate))
                .toList();
    }

    private void deleteCreatedFiles(List<Path> paths) {
        for (Path candidate : paths) {
            deleteFileQuietly(candidate);
            deleteEmptyParents(candidate.getParent(), rootDir());
        }
    }

    private List<Path> libraryPaths(DriverLibrary library) {
        LinkedHashMap<Path, Boolean> paths = new LinkedHashMap<>();
        Path primary = normalizedFilePath(library == null ? null : library.getPath());
        if (primary != null) {
            paths.put(primary, Boolean.TRUE);
        }
        for (DriverFileInfoVO file : readFiles(library)) {
            Path path = normalizedFilePath(file.getPath());
            if (path != null) {
                paths.put(path, Boolean.TRUE);
            }
        }
        return List.copyOf(paths.keySet());
    }

    private java.util.Set<Path> remainingLibraryPaths(DriverLibrary removed) {
        java.util.Set<Path> referenced = new java.util.HashSet<>();
        List<DriverLibrary> libraries = libraryMapper.selectList(
                new LambdaQueryWrapper<DriverLibrary>());
        if (libraries == null) {
            return referenced;
        }
        for (DriverLibrary library : libraries) {
            if (sameLibrary(removed, library)) {
                continue;
            }
            referenced.addAll(libraryPaths(library));
        }
        return referenced;
    }

    private boolean sameLibrary(DriverLibrary left, DriverLibrary right) {
        return left != null && right != null && left.getId() != null
                && left.getId().equals(right.getId());
    }

    private Path normalizedFilePath(String value) {
        if (value == null || value.isBlank() || value.startsWith("classpath:")) {
            return null;
        }
        try {
            Path path = Path.of(value).toAbsolutePath().normalize();
            return path.startsWith(rootDir()) ? path : null;
        } catch (RuntimeException ignored) {
            return null;
        }
    }

    private void deleteFileQuietly(Path file) {
        if (file == null) {
            return;
        }
        try {
            Path normalized = file.toAbsolutePath().normalize();
            if (normalized.startsWith(rootDir()) && Files.isRegularFile(normalized)) {
                Files.deleteIfExists(normalized);
            }
        } catch (Exception e) {
            log.warn("Failed to compensate driver file {}: {}", file, e.getMessage());
        }
    }

    private void deleteEmptyParents(Path directory, Path stopExclusive) {
        Path stop = stopExclusive == null ? rootDir() : stopExclusive.toAbsolutePath().normalize();
        Path current = directory;
        while (current != null && current.startsWith(rootDir()) && !current.equals(stop)) {
            try (var entries = Files.list(current)) {
                if (entries.findAny().isPresent()) {
                    return;
                }
            } catch (Exception ignored) {
                return;
            }
            try {
                Files.deleteIfExists(current);
            } catch (Exception ignored) {
                return;
            }
            current = current.getParent();
        }
    }

    private void moveDirectory(Path source, Path target) throws Exception {
        try {
            Files.move(source, target, StandardCopyOption.ATOMIC_MOVE);
        } catch (AtomicMoveNotSupportedException e) {
            Files.move(source, target);
        }
    }

    private void moveFile(Path source, Path target) {
        try {
            Files.move(source, target, StandardCopyOption.ATOMIC_MOVE);
        } catch (AtomicMoveNotSupportedException e) {
            try {
                Files.move(source, target);
            } catch (Exception moveError) {
                throw new BusinessException("发布上传驱动失败: " + rootMessage(moveError), moveError);
            }
        } catch (Exception e) {
            throw new BusinessException("发布上传驱动失败: " + rootMessage(e), e);
        }
    }

    private void deleteDirectory(Path directory) {
        if (!Files.exists(directory)) {
            return;
        }
        try (var walk = Files.walk(directory)) {
            walk.sorted(java.util.Comparator.reverseOrder()).forEach(path -> {
                try {
                    Files.deleteIfExists(path);
                } catch (Exception ignored) {
                }
            });
        } catch (Exception ignored) {
        }
    }

    private Map<String, Boolean> scanDriverClasses(ClassLoader loader, List<DriverLibrary> libraries) {
        LinkedHashMap<String, Boolean> classes = new LinkedHashMap<>();
        try {
            ServiceLoader.load(Driver.class, loader).forEach(driver -> classes.put(driver.getClass().getName(), Boolean.TRUE));
        } catch (Throwable e) {
            log.debug("ServiceLoader driver scan failed: {}", e.getMessage());
        }
        for (Path jar : jarPaths(libraries)) {
            scanServiceFile(jar, classes);
        }
        return classes;
    }

    private void scanServiceFile(Path jar, Map<String, Boolean> classes) {
        try (JarFile jarFile = new JarFile(jar.toFile())) {
            JarEntry entry = jarFile.getJarEntry("META-INF/services/java.sql.Driver");
            if (entry == null) {
                return;
            }
            try (InputStream in = jarFile.getInputStream(entry)) {
                String text = new String(in.readAllBytes());
                for (String line : text.split("\\R")) {
                    String value = line.split("#", 2)[0].trim();
                    if (!value.isBlank()) {
                        classes.put(value, Boolean.TRUE);
                    }
                }
            }
        } catch (Exception e) {
            log.debug("Failed to scan driver service file {}: {}", jar, e.getMessage());
        }
    }

    private URLClassLoader buildClassLoader(String driverKey, List<DriverLibrary> libraries) {
        if (DriverKeyPolicy.isApplicationClasspathOnly(driverKey)) {
            return null;
        }
        try {
            List<URL> urls = new ArrayList<>();
            for (Path path : jarPaths(libraries)) {
                urls.add(path.toUri().toURL());
            }
            if (urls.isEmpty()) {
                return null;
            }
            return new URLClassLoader(urls.toArray(URL[]::new), ClassLoader.getPlatformClassLoader());
        } catch (Exception e) {
            log.warn("Failed to build driver ClassLoader for {}: {}", driverKey, e.getMessage());
            return null;
        }
    }

    private List<Path> jarPaths(List<DriverLibrary> libraries) {
        List<Path> paths = new ArrayList<>();
        for (DriverLibrary library : libraries) {
            if (!"installed".equals(library.getStatus())) {
                continue;
            }
            addJarPath(paths, library.getPath());
            for (DriverFileInfoVO file : readFiles(library)) {
                if ("jar".equalsIgnoreCase(file.getType())) {
                    addJarPath(paths, file.getPath());
                }
            }
        }
        return paths.stream().distinct().toList();
    }

    private void addJarPath(List<Path> paths, String value) {
        if (value == null || value.isBlank() || value.startsWith("classpath:")) {
            return;
        }
        Path path = Path.of(value);
        if (Files.isRegularFile(path) && path.getFileName().toString().toLowerCase(Locale.ROOT).endsWith(".jar")) {
            paths.add(path.toAbsolutePath().normalize());
        }
    }

    private List<DriverLibrary> libraries(Long driverId) {
        return libraryMapper.selectList(new LambdaQueryWrapper<DriverLibrary>()
                .eq(DriverLibrary::getDriverId, driverId)
                .orderByAsc(DriverLibrary::getSortOrder)
                .orderByAsc(DriverLibrary::getId));
    }

    private boolean hasUsablePath(DriverLibrary library) {
        return !jarPaths(List.of(library)).isEmpty() || (library.getPath() != null && library.getPath().startsWith("classpath:"));
    }

    private boolean hasMavenCoords(DriverLibrary library) {
        return library != null && library.getMavenCoords() != null && !library.getMavenCoords().isBlank();
    }

    private boolean classAvailable(String className, ClassLoader loader) {
        if (className == null || className.isBlank()) {
            return false;
        }
        try {
            Class.forName(className, true, loader == null ? DriverRuntimeServiceImpl.class.getClassLoader() : loader);
            return true;
        } catch (Throwable ignored) {
            return false;
        }
    }

    private List<String> fallbackClasses(String driverClass) {
        return switch (driverClass == null ? "" : driverClass) {
            case "com.mysql.cj.jdbc.Driver" -> List.of("com.mysql.jdbc.Driver");
            case "oracle.jdbc.OracleDriver" -> List.of("oracle.jdbc.driver.OracleDriver");
            case "com.clickhouse.jdbc.ClickHouseDriver" -> List.of("ru.yandex.clickhouse.ClickHouseDriver");
            default -> List.of();
        };
    }

    private DriverFileInfoVO fileInfo(Path file) {
        DriverFileInfoVO info = new DriverFileInfoVO();
        info.setName(file.getFileName().toString());
        info.setPath(file.toAbsolutePath().normalize().toString());
        info.setSize(formatSize(fileSize(file)));
        info.setSha256(sha256(file));
        info.setType(file.getFileName().toString().toLowerCase(Locale.ROOT).endsWith(".jar") ? "jar" : "other");
        return info;
    }

    private long fileSize(Path file) {
        try {
            return Files.size(file);
        } catch (Exception e) {
            return 0;
        }
    }

    private String sha256(Path file) {
        try (InputStream in = Files.newInputStream(file)) {
            MessageDigest digest = MessageDigest.getInstance("SHA-256");
            byte[] buf = new byte[8192];
            int len;
            while ((len = in.read(buf)) >= 0) {
                digest.update(buf, 0, len);
            }
            StringBuilder sb = new StringBuilder();
            for (byte b : digest.digest()) {
                sb.append(String.format("%02x", b));
            }
            return sb.toString();
        } catch (Exception e) {
            return "";
        }
    }

    private String writeFiles(List<DriverFileInfoVO> files) {
        try {
            return objectMapper.writeValueAsString(files);
        } catch (Exception e) {
            throw new BusinessException("驱动文件信息序列化失败: " + e.getMessage());
        }
    }

    private Path rootDir() {
        return Path.of(driversDir).toAbsolutePath().normalize();
    }

    private Path driverDir(String driverKey) {
        return rootDir().resolve(normalizeKey(driverKey));
    }

    private String safeFilename(String name) {
        return SAFE_FILE.matcher(Path.of(name).getFileName().toString()).replaceAll("-");
    }

    private String normalizeKey(String value) {
        return value == null ? "" : value.trim().toLowerCase(Locale.ROOT).replace('_', '-');
    }

    private void deleteIfUnderRoot(Path root, String value) {
        if (value == null || value.isBlank() || value.startsWith("classpath:")) {
            return;
        }
        try {
            Path path = Path.of(value).toAbsolutePath().normalize();
            if (path.startsWith(root) && Files.isRegularFile(path)) {
                Files.deleteIfExists(path);
            }
        } catch (Exception e) {
            log.warn("Failed to delete driver file {}: {}", value, e.getMessage());
        }
    }

    private String formatSize(long bytes) {
        if (bytes <= 0) return "";
        if (bytes < 1024) return bytes + " B";
        double kb = bytes / 1024.0;
        if (kb < 1024) return String.format(Locale.ROOT, "%.1f KB", kb);
        double mb = kb / 1024.0;
        return String.format(Locale.ROOT, "%.1f MB", mb);
    }

    private record PreparedMavenLibrary(
            Path staging,
            Path terminal,
            MavenDriverResolver.ResolutionResult resolved) {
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

    private String rootMessage(Throwable e) {
        Throwable root = e;
        while (root.getCause() != null && root.getCause() != root) {
            root = root.getCause();
        }
        return root.getMessage() == null ? e.getMessage() : root.getMessage();
    }

}
