package com.magicsqlai.driver.offline;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.magicsqlai.common.BusinessException;
import com.magicsqlai.driver.registry.ArtifactSet;
import com.magicsqlai.driver.registry.CuratedLicenseReview;
import com.magicsqlai.driver.registry.DriverRegistry;
import com.magicsqlai.driver.registry.DriverRegistryService;
import com.magicsqlai.driver.registry.Gavec;
import com.magicsqlai.driver.registry.LockedArtifact;
import com.magicsqlai.driver.registry.RegistryDriver;
import com.magicsqlai.driver.registry.RegistryRepository;
import com.magicsqlai.driver.resolver.MavenDriverResolver;
import com.magicsqlai.driver.validation.DriverArtifactVerifier;
import com.magicsqlai.entity.DriverDescriptor;
import com.magicsqlai.entity.DriverLibrary;
import com.magicsqlai.mapper.DriverDescriptorMapper;
import com.magicsqlai.mapper.DriverLibraryMapper;
import com.magicsqlai.service.DriverRuntimeService;
import com.magicsqlai.service.SqlExecutionRegistry;
import com.magicsqlai.service.impl.DriverClassLoaderRegistry;
import com.magicsqlai.service.impl.DriverLifecycleCoordinator;
import com.magicsqlai.service.impl.DriverRuntimeServiceImpl;
import com.magicsqlai.vo.DriverLibraryVO;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;
import org.mockito.ArgumentCaptor;
import org.springframework.mock.web.MockMultipartFile;
import org.springframework.transaction.support.TransactionSynchronization;
import org.springframework.transaction.support.TransactionSynchronizationManager;

import java.io.ByteArrayInputStream;
import java.io.ByteArrayOutputStream;
import java.nio.charset.StandardCharsets;
import java.nio.file.AccessDeniedException;
import java.nio.file.AtomicMoveNotSupportedException;
import java.nio.file.FileAlreadyExistsException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.StandardCopyOption;
import java.security.MessageDigest;
import java.util.ArrayList;
import java.util.HexFormat;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.concurrent.atomic.AtomicReference;
import java.util.function.Supplier;
import java.util.zip.ZipEntry;
import java.util.zip.ZipOutputStream;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.doAnswer;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

class DriverOfflinePackageServiceTest {

    private static final Gavec GAVEC = new Gavec("com.example", "demo-driver", "1.0.0", "jar", "");
    private static final String ARTIFACT_PATH =
            "repository/com/example/demo-driver/1.0.0/demo-driver-1.0.0.jar";
    private static final String LICENSE_PATH = "LICENSES/demo-driver-LICENSE.txt";
    private static final byte[] ARTIFACT = "valid-test-jar-payload".getBytes(StandardCharsets.UTF_8);
    private static final byte[] LICENSE = "Apache License 2.0\n".getBytes(StandardCharsets.UTF_8);

    @TempDir
    Path tempDir;

    private ObjectMapper objectMapper;
    private DriverDescriptorMapper descriptorMapper;
    private DriverLibraryMapper libraryMapper;
    private DriverArtifactVerifier verifier;
    private DriverLifecycleCoordinator coordinator;
    private DriverRuntimeService runtimeService;
    private DriverRegistry baselineRegistry;
    private DriverRegistryService currentRegistry;
    private DriverDescriptor descriptor;
    private DriverLibrary library;

    @BeforeEach
    void setUp() throws Exception {
        objectMapper = new ObjectMapper();
        descriptorMapper = mock(DriverDescriptorMapper.class);
        libraryMapper = mock(DriverLibraryMapper.class);
        verifier = mock(DriverArtifactVerifier.class);
        coordinator = mock(DriverLifecycleCoordinator.class);
        runtimeService = mock(DriverRuntimeService.class);
        baselineRegistry = registry(3, ARTIFACT.length, sha256(ARTIFACT), "https://licenses.example.invalid/demo");
        currentRegistry = loadRegistry(baselineRegistry);

        descriptor = new DriverDescriptor();
        descriptor.setId(7L);
        descriptor.setDriverKey("demo");
        library = new DriverLibrary();
        library.setId(11L);
        library.setDriverId(7L);
        library.setName("demo-driver");
        library.setVersion("1.0.0");
        library.setType("maven");
        library.setStatus("missing");
        library.setMavenCoords(GAVEC.rootCoordinates());
        library.setSortOrder(0);

        when(descriptorMapper.selectOne(any())).thenReturn(descriptor);
        when(libraryMapper.selectList(any())).thenReturn(List.of(library));
        when(libraryMapper.updateById(any())).thenReturn(1);
        doAnswer(invocation -> ((Supplier<?>) invocation.getArgument(1)).get())
                .when(coordinator).execute(eq("demo"), any(Supplier.class));
        doAnswer(invocation -> {
            DriverLibrary retired = invocation.getArgument(0);
            if (!TransactionSynchronizationManager.isSynchronizationActive()) {
                deleteRetiredFiles(retired);
                return null;
            }
            TransactionSynchronizationManager.registerSynchronization(
                    new TransactionSynchronization() {
                @Override
                public void afterCommit() {
                    deleteRetiredFiles(retired);
                }
            });
            return null;
        }).when(runtimeService).deleteLibraryFilesAfterCommit(any(DriverLibrary.class));
    }

    @Test
    void rejectsReservedH2BeforeReadingDescriptorOrArchive() {
        DriverOfflinePackageService service = service(DriverOfflinePackageService.DEFAULT_LIMITS);

        BusinessException error = assertThrows(BusinessException.class,
                () -> service.importPackage(" H2 ", 0,
                        new MockMultipartFile("file", "h2.zip", "application/zip", new byte[]{1})));

        assertEquals(400, error.getCode());
        assertTrue(error.getMessage().contains("H2"));
        verify(descriptorMapper, never()).selectOne(any());
        verify(libraryMapper, never()).selectList(any());
        verify(verifier, never()).verify(any(), any(), any(), any(), any());
    }

    @Test
    void importsValidPackageUpdatesExistingLibraryInsideCoordinatorAndNeverDependsOnResolver() throws Exception {
        DriverOfflinePackageService service = service(DriverOfflinePackageService.DEFAULT_LIMITS);

        DriverLibraryVO result = service.importPackage("demo", 0, upload(validEntries(baselineRegistry, ARTIFACT, LICENSE)));

        assertEquals("installed", result.getStatus());
        assertEquals("maven", result.getType());
        assertEquals(ARTIFACT.length + " B", result.getSize());
        String artifactSha256 = sha256(ARTIFACT);
        assertEquals(5, result.getFiles().size());
        assertTrue(result.getFiles().stream().anyMatch(item ->
                Path.of(item.getPath()).endsWith(Path.of(ARTIFACT_PATH))
                        && artifactSha256.equals(item.getSha256())));
        assertTrue(result.getFiles().stream().anyMatch(item -> "manifest.json".equals(item.getName())));
        assertTrue(result.getFiles().stream().anyMatch(item ->
                DriverOfflinePackageService.REGISTRY_PATH.equals(item.getName())));
        assertTrue(result.getFiles().stream().anyMatch(item -> "SHA256SUMS".equals(item.getName())));
        assertTrue(result.getFiles().stream().anyMatch(item -> LICENSE_PATH.endsWith(item.getName())));
        assertTrue(Path.of(result.getPath()).startsWith(tempDir.resolve("demo/offline").toAbsolutePath()));
        assertTrue(Files.isRegularFile(Path.of(result.getPath())));
        verify(coordinator).execute(eq("demo"), any(Supplier.class));
        verify(libraryMapper).updateById(library);
        verify(verifier).verify(any(ArtifactSet.class), any(), any(Path.class),
                eq("com.example.DemoDriver"), eq("jdbc:demo://127.0.0.1/test"));
        assertFalse(List.of(DriverOfflinePackageService.class.getDeclaredFields()).stream()
                .anyMatch(field -> field.getType().equals(MavenDriverResolver.class)),
                "offline importer must not inject or invoke MavenDriverResolver");
        assertNoFiles(tempDir.resolve("demo/.staging"));
    }

    @Test
    void atomicAndOrdinaryMoveFailuresFallBackToVerifiedCopy() throws Exception {
        AtomicInteger moveAttempts = new AtomicInteger();
        DriverOfflinePackageService.DirectoryMover mover = (source, target, options) -> {
            moveAttempts.incrementAndGet();
            if (options.length == 1 && options[0] == StandardCopyOption.ATOMIC_MOVE) {
                throw new AtomicMoveNotSupportedException(source.toString(), target.toString(), "test fallback");
            }
            throw new AccessDeniedException(source.toString(), target.toString(), "test locked staging");
        };
        DriverOfflinePackageService service = service(DriverOfflinePackageService.DEFAULT_LIMITS, mover);

        DriverLibraryVO result = service.importPackage("demo", 0,
                upload(validEntries(baselineRegistry, ARTIFACT, LICENSE)));

        Path installed = Path.of(result.getPath());
        assertEquals(2, moveAttempts.get());
        assertTrue(Files.isRegularFile(installed));
        assertEquals(new String(ARTIFACT, StandardCharsets.UTF_8), Files.readString(installed));
        assertNoFiles(tempDir.resolve("demo/.staging"));
    }

    @Test
    void copyFailureCleansTargetAndSuppressesMoveFailure() throws Exception {
        AtomicReference<Path> attemptedTarget = new AtomicReference<>();
        AccessDeniedException moveFailure = new AccessDeniedException(
                "staging", "terminal", "test locked staging");
        DriverOfflinePackageService.DirectoryMover mover = (source, target, options) -> {
            attemptedTarget.set(target);
            Files.createDirectories(target);
            Files.writeString(target.resolve("partial-copy"), "partial");
            throw moveFailure;
        };

        BusinessException error = assertThrows(BusinessException.class,
                () -> service(DriverOfflinePackageService.DEFAULT_LIMITS, mover).importPackage(
                        "demo", 0, upload(validEntries(baselineRegistry, ARTIFACT, LICENSE))));

        assertTrue(error.getCause() instanceof FileAlreadyExistsException);
        assertEquals(1, error.getCause().getSuppressed().length);
        assertEquals(moveFailure, error.getCause().getSuppressed()[0]);
        assertFalse(Files.exists(attemptedTarget.get()));
        assertNoFiles(tempDir.resolve("demo/.staging"));
    }

    @ParameterizedTest
    @ValueSource(strings = {"../escape", "/absolute", "C:/temp/absolute", "dir\\evil", "a/./evil", "a//evil"})
    void rejectsZipSlipAbsoluteBackslashAndNonCanonicalEntries(String entryName) throws Exception {
        DriverOfflinePackageService service = service(DriverOfflinePackageService.DEFAULT_LIMITS);
        Map<String, byte[]> entries = new LinkedHashMap<>();
        entries.put(entryName, "payload".getBytes(StandardCharsets.UTF_8));

        BusinessException error = assertThrows(BusinessException.class,
                () -> service.importPackage("demo", 0, upload(entries)));

        assertEquals(400, error.getCode());
        verify(libraryMapper, never()).updateById(any());
        assertNoFiles(tempDir.resolve("demo/.staging"));
        assertFalse(Files.exists(tempDir.resolve("escape")));
    }

    @Test
    void rejectsDuplicateEntriesIncludingCaseInsensitiveFilesystemCollisions() throws Exception {
        DriverOfflinePackageService service = service(DriverOfflinePackageService.DEFAULT_LIMITS);
        Map<String, byte[]> entries = new LinkedHashMap<>();
        entries.put("manifest.json", "one".getBytes(StandardCharsets.UTF_8));
        entries.put("MANIFEST.JSON", "two".getBytes(StandardCharsets.UTF_8));

        BusinessException error = assertThrows(BusinessException.class,
                () -> service.importPackage("demo", 0, upload(entries)));

        assertTrue(error.getMessage().contains("重复 entry"));
        verify(libraryMapper, never()).updateById(any());
        assertNoFiles(tempDir.resolve("demo/.staging"));
    }

    @Test
    void rejectsDirectoryEntriesThatTheDeterministicGeneratorNeverEmits() throws Exception {
        DriverOfflinePackageService service = service(DriverOfflinePackageService.DEFAULT_LIMITS);

        BusinessException error = assertThrows(BusinessException.class,
                () -> service.importPackage("demo", 0,
                        uploadWithDirectory(validEntries(baselineRegistry, ARTIFACT, LICENSE), "EXTRA/")));

        assertTrue(error.getMessage().contains("目录 entry"));
        verify(libraryMapper, never()).updateById(any());
        assertNoFiles(tempDir.resolve("demo/.staging"));
    }

    @Test
    void verifierAndPersistedRuntimeUseTheSameRootFirstArtifactOrder() throws Exception {
        Gavec root = new Gavec("com.example", "z-driver", "1.0.0", "jar", "");
        Gavec dependency = new Gavec("com.example", "a-dependency", "1.0.0", "jar", "");
        byte[] rootBytes = "root-jar".getBytes(StandardCharsets.UTF_8);
        byte[] dependencyBytes = "dependency-jar".getBytes(StandardCharsets.UTF_8);
        String rootPath = repositoryPath(root);
        String dependencyPath = repositoryPath(dependency);
        String rootLicensePath = "LICENSES/z-driver-LICENSE.txt";
        String dependencyLicensePath = "LICENSES/a-dependency-LICENSE.txt";
        DriverRegistry registry = registryWithArtifacts(root, List.of(
                locked(root, rootBytes),
                locked(dependency, dependencyBytes)));
        currentRegistry = loadRegistry(registry);
        library.setMavenCoords(root.rootCoordinates());
        Map<String, String> licenses = new LinkedHashMap<>();
        licenses.put(root.canonical(), rootLicensePath);
        licenses.put(dependency.canonical(), dependencyLicensePath);
        Map<String, byte[]> entries = packageEntries(registry, root, Map.of(
                rootPath, rootBytes,
                dependencyPath, dependencyBytes), Map.of(
                rootLicensePath, LICENSE,
                dependencyLicensePath, LICENSE), licenses);

        DriverLibraryVO result = service(DriverOfflinePackageService.DEFAULT_LIMITS)
                .importPackage("demo", 0, upload(entries));

        @SuppressWarnings("unchecked")
        ArgumentCaptor<List<MavenDriverResolver.ResolvedArtifact>> resolvedCaptor =
                ArgumentCaptor.forClass(List.class);
        verify(verifier).verify(any(ArtifactSet.class), resolvedCaptor.capture(), any(Path.class),
                eq("com.example.DemoDriver"), eq("jdbc:demo://127.0.0.1/test"));
        List<String> verified = resolvedCaptor.getValue().stream()
                .map(item -> item.path().getFileName().toString())
                .toList();
        List<String> runtime = new ArrayList<>();
        runtime.add(Path.of(result.getPath()).getFileName().toString());
        result.getFiles().stream()
                .filter(item -> "jar".equalsIgnoreCase(item.getType()))
                .map(item -> Path.of(item.getPath()).getFileName().toString())
                .filter(item -> !runtime.contains(item))
                .forEach(runtime::add);

        List<String> expected = List.of("z-driver-1.0.0.jar", "a-dependency-1.0.0.jar");
        assertEquals(expected, verified);
        assertEquals(expected, runtime);
    }

    @Test
    void rejectsOneLicenseFileSharedByMultipleArtifacts() throws Exception {
        Gavec dependency = new Gavec("com.example", "demo-dependency", "1.0.0", "jar", "");
        byte[] dependencyBytes = "dependency-jar".getBytes(StandardCharsets.UTF_8);
        DriverRegistry registry = registryWithArtifacts(GAVEC, List.of(
                locked(GAVEC, ARTIFACT),
                locked(dependency, dependencyBytes)));
        currentRegistry = loadRegistry(registry);
        Map<String, String> licenses = new LinkedHashMap<>();
        licenses.put(GAVEC.canonical(), LICENSE_PATH);
        licenses.put(dependency.canonical(), LICENSE_PATH);
        Map<String, byte[]> entries = packageEntries(registry, GAVEC, Map.of(
                ARTIFACT_PATH, ARTIFACT,
                repositoryPath(dependency), dependencyBytes), Map.of(
                LICENSE_PATH, LICENSE), licenses);

        BusinessException error = assertThrows(BusinessException.class,
                () -> service(DriverOfflinePackageService.DEFAULT_LIMITS)
                        .importPackage("demo", 0, upload(entries)));

        assertTrue(error.getMessage().contains("LICENSE"));
        verify(libraryMapper, never()).updateById(any());
    }

    @Test
    void rejectsArtifactSetMovedToAnotherDriverInPackageRegistry() throws Exception {
        ArtifactSet currentSet = artifactSet(baselineRegistry, "demo", "demo-set");
        Gavec replacement = new Gavec("com.example", "replacement-driver", "1.0.0", "jar", "");
        ArtifactSet replacementSet = new ArtifactSet("replacement-set", true, replacement,
                List.of(locked(replacement, "replacement".getBytes(StandardCharsets.UTF_8))));
        RegistryDriver currentDemo = registryDriver(baselineRegistry, "demo");
        RegistryDriver packageDemo = withArtifactSets(currentDemo, List.of(replacementSet));
        RegistryDriver otherOwner = new RegistryDriver("other-owner", "Other Owner", "CNB_CURATED", "JDBC",
                "jdbc:other-owner://127.0.0.1/test", List.of("com.example.OtherDriver"),
                "com.example.OtherDriver", List.of("OTHER_OWNER"), List.of(), List.of(), List.of(currentSet));
        List<RegistryDriver> drivers = new ArrayList<>(baselineRegistry.drivers());
        drivers.removeIf(item -> item.id().equals("demo"));
        drivers.add(packageDemo);
        drivers.add(otherOwner);
        DriverRegistry moved = withDrivers(baselineRegistry, drivers);

        BusinessException error = assertThrows(BusinessException.class,
                () -> service(DriverOfflinePackageService.DEFAULT_LIMITS)
                        .importPackage("demo", 0, upload(validEntries(moved, ARTIFACT, LICENSE))));

        assertTrue(error.getMessage().contains("驱动定义") || error.getMessage().contains("artifact set"));
        verify(libraryMapper, never()).updateById(any());
    }

    @Test
    void rejectsExtraArtifactSetBoundToTargetDriverInPackageRegistry() throws Exception {
        ArtifactSet currentSet = artifactSet(baselineRegistry, "demo", "demo-set");
        Gavec extra = new Gavec("com.example", "extra-driver", "1.0.0", "jar", "");
        ArtifactSet extraSet = new ArtifactSet("extra-set", true, extra,
                List.of(locked(extra, "extra".getBytes(StandardCharsets.UTF_8))));
        RegistryDriver currentDemo = registryDriver(baselineRegistry, "demo");
        List<RegistryDriver> drivers = new ArrayList<>(baselineRegistry.drivers());
        drivers.removeIf(item -> item.id().equals("demo"));
        drivers.add(withArtifactSets(currentDemo, List.of(currentSet, extraSet)));
        DriverRegistry expanded = withDrivers(baselineRegistry, drivers);

        BusinessException error = assertThrows(BusinessException.class,
                () -> service(DriverOfflinePackageService.DEFAULT_LIMITS)
                        .importPackage("demo", 0, upload(validEntries(expanded, ARTIFACT, LICENSE))));

        assertTrue(error.getMessage().contains("驱动定义") || error.getMessage().contains("artifact set"));
        verify(libraryMapper, never()).updateById(any());
    }

    @Test
    void rejectsEntryCountLimit() throws Exception {
        DriverOfflinePackageService.Limits limits = new DriverOfflinePackageService.Limits(
                3, 1024 * 1024, 1024 * 1024, 1024 * 1024, 1024 * 1024, 1024 * 1024);

        BusinessException error = assertThrows(BusinessException.class,
                () -> service(limits).importPackage("demo", 0,
                        upload(validEntries(baselineRegistry, ARTIFACT, LICENSE))));

        assertTrue(error.getMessage().contains("entry 数量"));
        verify(libraryMapper, never()).updateById(any());
        assertNoFiles(tempDir.resolve("demo/.staging"));
    }

    @Test
    void rejectsPerEntryAndTotalExpandedByteLimits() throws Exception {
        DriverOfflinePackageService.Limits perEntry = new DriverOfflinePackageService.Limits(
                512, 8, 1024 * 1024, 1024 * 1024, 1024 * 1024, 1024 * 1024);
        BusinessException first = assertThrows(BusinessException.class,
                () -> service(perEntry).importPackage("demo", 0,
                        upload(validEntries(baselineRegistry, ARTIFACT, LICENSE))));
        assertTrue(first.getMessage().contains("entry 展开大小"));

        DriverOfflinePackageService.Limits total = new DriverOfflinePackageService.Limits(
                512, 1024 * 1024, 32, 1024 * 1024, 1024 * 1024, 1024 * 1024);
        BusinessException second = assertThrows(BusinessException.class,
                () -> service(total).importPackage("demo", 0,
                        upload(validEntries(baselineRegistry, ARTIFACT, LICENSE))));
        assertTrue(second.getMessage().contains("总展开大小"));
        verify(libraryMapper, never()).updateById(any());
        assertNoFiles(tempDir.resolve("demo/.staging"));
    }

    @Test
    void rejectsCorruptedZip() throws Exception {
        DriverOfflinePackageService service = service(DriverOfflinePackageService.DEFAULT_LIMITS);
        byte[] corrupt = {0x50, 0x4b, 0x03, 0x04, 0x14, 0, 0, 0, 8, 0, 1, 2, 3};
        MockMultipartFile upload = new MockMultipartFile("file", "bad.zip", "application/zip", corrupt);

        BusinessException error = assertThrows(BusinessException.class,
                () -> service.importPackage("demo", 0, upload));

        assertTrue(error.getMessage().contains("ZIP"));
        verify(libraryMapper, never()).updateById(any());
        assertNoFiles(tempDir.resolve("demo/.staging"));
    }

    @Test
    void rejectsUploadsOverExisting128MbLimitBeforeReadingContent() throws Exception {
        org.springframework.web.multipart.MultipartFile upload =
                mock(org.springframework.web.multipart.MultipartFile.class);
        when(upload.isEmpty()).thenReturn(false);
        when(upload.getSize()).thenReturn(DriverOfflinePackageService.MAX_UPLOAD_BYTES + 1);

        BusinessException error = assertThrows(BusinessException.class,
                () -> service(DriverOfflinePackageService.DEFAULT_LIMITS).importPackage("demo", 0, upload));

        assertEquals(413, error.getCode());
        verify(upload, never()).getInputStream();
        verify(descriptorMapper, never()).selectOne(any());
    }

    @Test
    void rejectsRegistryHashAndRevisionMismatch() throws Exception {
        Map<String, byte[]> hashMismatch = validEntries(baselineRegistry, ARTIFACT, LICENSE);
        Map<String, Object> manifest = manifest(baselineRegistry, ARTIFACT, LICENSE);
        manifest.put("registrySha256", "0".repeat(64));
        hashMismatch.put("manifest.json", objectMapper.writeValueAsBytes(manifest));
        BusinessException hashError = assertThrows(BusinessException.class,
                () -> service(DriverOfflinePackageService.DEFAULT_LIMITS)
                        .importPackage("demo", 0, upload(hashMismatch)));
        assertTrue(hashError.getMessage().contains("registry SHA-256"));

        Map<String, byte[]> revisionMismatch = validEntries(baselineRegistry, ARTIFACT, LICENSE);
        manifest = manifest(baselineRegistry, ARTIFACT, LICENSE);
        manifest.put("registryRevision", 4);
        revisionMismatch.put("manifest.json", objectMapper.writeValueAsBytes(manifest));
        BusinessException revisionError = assertThrows(BusinessException.class,
                () -> service(DriverOfflinePackageService.DEFAULT_LIMITS)
                        .importPackage("demo", 0, upload(revisionMismatch)));
        assertTrue(revisionError.getMessage().contains("revision"));

        verify(libraryMapper, never()).updateById(any());
        assertNoFiles(tempDir.resolve("demo/.staging"));
    }

    @Test
    void rejectsCurrentRegistryLockAndFingerprintMismatch() throws Exception {
        DriverRegistry altered = registry(3, ARTIFACT.length, sha256(ARTIFACT),
                "https://licenses.example.invalid/changed-evidence");

        BusinessException error = assertThrows(BusinessException.class,
                () -> service(DriverOfflinePackageService.DEFAULT_LIMITS)
                        .importPackage("demo", 0, upload(validEntries(altered, ARTIFACT, LICENSE))));

        assertTrue(error.getMessage().contains("当前 registry"));
        verify(libraryMapper, never()).updateById(any());
        assertNoFiles(tempDir.resolve("demo/.staging"));
    }

    @Test
    void rejectsChecksumsMissingExtraDuplicateAndMalformedLines() throws Exception {
        for (String checksums : List.of(
                sha256(objectMapper.writeValueAsBytes(baselineRegistry)) + "  driver-registry-v1.json\n",
                validChecksums(baselineRegistry, ARTIFACT, LICENSE) + sha256(LICENSE) + "  EXTRA\n",
                validChecksums(baselineRegistry, ARTIFACT, LICENSE) + sha256(LICENSE) + "  " + LICENSE_PATH + "\n",
                sha256(LICENSE) + " *" + LICENSE_PATH + "\n")) {
            Map<String, byte[]> entries = validEntries(baselineRegistry, ARTIFACT, LICENSE);
            entries.put("SHA256SUMS", checksums.getBytes(StandardCharsets.UTF_8));
            assertThrows(BusinessException.class,
                    () -> service(DriverOfflinePackageService.DEFAULT_LIMITS)
                            .importPackage("demo", 0, upload(entries)));
        }
        verify(libraryMapper, never()).updateById(any());
        assertNoFiles(tempDir.resolve("demo/.staging"));
    }

    @Test
    void rejectsArtifactSizeShaAndLicenseFailures() throws Exception {
        byte[] larger = "valid-test-jar-payload-extra".getBytes(StandardCharsets.UTF_8);
        BusinessException sizeError = assertThrows(BusinessException.class,
                () -> service(DriverOfflinePackageService.DEFAULT_LIMITS).importPackage(
                        "demo", 0, upload(validEntries(baselineRegistry, larger, LICENSE))));
        assertTrue(sizeError.getMessage().contains("artifact size"));

        byte[] sameSizeWrongHash = ARTIFACT.clone();
        sameSizeWrongHash[0] ^= 1;
        BusinessException shaError = assertThrows(BusinessException.class,
                () -> service(DriverOfflinePackageService.DEFAULT_LIMITS).importPackage(
                        "demo", 0, upload(validEntries(baselineRegistry, sameSizeWrongHash, LICENSE))));
        assertTrue(shaError.getMessage().contains("artifact SHA-256"));

        Map<String, byte[]> emptyLicense = validEntries(baselineRegistry, ARTIFACT, new byte[0]);
        BusinessException licenseError = assertThrows(BusinessException.class,
                () -> service(DriverOfflinePackageService.DEFAULT_LIMITS)
                        .importPackage("demo", 0, upload(emptyLicense)));
        assertTrue(licenseError.getMessage().contains("LICENSE"));

        Map<String, byte[]> missingBinding = validEntries(baselineRegistry, ARTIFACT, LICENSE);
        Map<String, Object> manifest = manifest(baselineRegistry, ARTIFACT, LICENSE);
        manifest.put("licenses", Map.of());
        missingBinding.put("manifest.json", objectMapper.writeValueAsBytes(manifest));
        assertThrows(BusinessException.class,
                () -> service(DriverOfflinePackageService.DEFAULT_LIMITS)
                        .importPackage("demo", 0, upload(missingBinding)));

        verify(libraryMapper, never()).updateById(any());
        assertNoFiles(tempDir.resolve("demo/.staging"));
    }

    @Test
    void outerTransactionRollbackRemovesPublishedOfflineTerminalAndRestoresLibrary() throws Exception {
        DriverOfflinePackageService service = service(DriverOfflinePackageService.DEFAULT_LIMITS);
        Path existingRoot = tempDir.resolve("demo/offline/previous/root.jar");
        Path existingDependency = tempDir.resolve("demo/offline/previous/dependency.jar");
        Files.createDirectories(existingRoot.getParent());
        Files.write(existingRoot, new byte[]{1, 2, 3});
        Files.write(existingDependency, new byte[]{4, 5, 6});
        library.setPath(existingRoot.toString());
        library.setFiles(objectMapper.writeValueAsString(List.of(
                Map.of("path", existingDependency.toString()))));
        String beforePath = library.getPath();
        String beforeFiles = library.getFiles();
        String beforeStatus = library.getStatus();

        TransactionSynchronizationManager.initSynchronization();
        try {
            DriverLibraryVO result = service.importPackage("demo", 0,
                    upload(validEntries(baselineRegistry, ARTIFACT, LICENSE)));
            Path installed = Path.of(result.getPath());
            assertTrue(Files.isRegularFile(installed));

            TransactionSynchronizationManager.getSynchronizations()
                    .forEach(sync -> sync.afterCompletion(TransactionSynchronization.STATUS_ROLLED_BACK));

            assertFalse(Files.exists(installed));
            assertTrue(Files.isRegularFile(existingRoot));
            assertTrue(Files.isRegularFile(existingDependency));
            assertEquals(beforePath, library.getPath());
            assertEquals(beforeFiles, library.getFiles());
            assertEquals(beforeStatus, library.getStatus());
        } finally {
            TransactionSynchronizationManager.clearSynchronization();
        }
    }

    @Test
    void unknownTransactionCompletionKeepsPreviousAndPossiblyCommittedOfflineGenerations() throws Exception {
        DriverOfflinePackageService service = service(DriverOfflinePackageService.DEFAULT_LIMITS);
        Path existingRoot = tempDir.resolve("demo/offline/previous/root.jar");
        Path existingDependency = tempDir.resolve("demo/offline/previous/dependency.jar");
        Files.createDirectories(existingRoot.getParent());
        Files.write(existingRoot, new byte[]{1, 2, 3});
        Files.write(existingDependency, new byte[]{4, 5, 6});
        library.setPath(existingRoot.toString());
        library.setFiles(objectMapper.writeValueAsString(List.of(
                Map.of("path", existingDependency.toString()))));

        TransactionSynchronizationManager.initSynchronization();
        try {
            DriverLibraryVO result = service.importPackage("demo", 0,
                    upload(validEntries(baselineRegistry, ARTIFACT, LICENSE)));
            Path installed = Path.of(result.getPath());
            assertTrue(Files.isRegularFile(installed));

            TransactionSynchronizationManager.getSynchronizations()
                    .forEach(sync -> sync.afterCompletion(TransactionSynchronization.STATUS_UNKNOWN));

            assertTrue(Files.isRegularFile(installed));
            assertTrue(Files.isRegularFile(existingRoot));
            assertTrue(Files.isRegularFile(existingDependency));
            assertEquals(installed.toString(), library.getPath());
            assertEquals("installed", library.getStatus());
        } finally {
            TransactionSynchronizationManager.clearSynchronization();
        }
    }

    @Test
    void committedOfflineReplacementRetiresPreviousGenerationAfterCommit() throws Exception {
        DriverOfflinePackageService service = service(DriverOfflinePackageService.DEFAULT_LIMITS);
        Path existingRoot = tempDir.resolve("demo/offline/previous/root.jar");
        Path existingDependency = tempDir.resolve("demo/offline/previous/dependency.jar");
        Files.createDirectories(existingRoot.getParent());
        Files.write(existingRoot, new byte[]{1, 2, 3});
        Files.write(existingDependency, new byte[]{4, 5, 6});
        library.setPath(existingRoot.toString());
        library.setFiles(objectMapper.writeValueAsString(List.of(
                Map.of("path", existingDependency.toString()))));

        TransactionSynchronizationManager.initSynchronization();
        try {
            DriverLibraryVO result = service.importPackage("demo", 0,
                    upload(validEntries(baselineRegistry, ARTIFACT, LICENSE)));
            assertTrue(Files.isRegularFile(Path.of(result.getPath())));
            assertTrue(Files.isRegularFile(existingRoot));
            assertTrue(Files.isRegularFile(existingDependency));

            TransactionSynchronizationManager.getSynchronizations()
                    .forEach(TransactionSynchronization::afterCommit);

            assertFalse(Files.exists(existingRoot));
            assertFalse(Files.exists(existingDependency));
        } finally {
            TransactionSynchronizationManager.clearSynchronization();
        }
    }

    @Test
    void verifierDriverClassFailureCleansStagingAndTerminalAndNeverUpdatesMapper() throws Exception {
        when(verifier.verify(any(), any(), any(), any(), any()))
                .thenThrow(new DriverArtifactVerifier.DriverVerificationException("驱动类缺失"));

        BusinessException error = assertThrows(BusinessException.class,
                () -> service(DriverOfflinePackageService.DEFAULT_LIMITS).importPackage(
                        "demo", 0, upload(validEntries(baselineRegistry, ARTIFACT, LICENSE))));

        assertTrue(error.getMessage().contains("驱动类缺失"));
        verify(coordinator, never()).execute(any(), any(Supplier.class));
        verify(libraryMapper, never()).updateById(any());
        assertNoFiles(tempDir.resolve("demo/.staging"));
        assertNoFiles(tempDir.resolve("demo/offline"));
    }

    @Test
    void verifierSampleUrlFailureCleansAllOutput() throws Exception {
        when(verifier.verify(any(), any(), any(), any(), any()))
                .thenThrow(new DriverArtifactVerifier.DriverVerificationException("驱动不接受 registry sample URL"));

        BusinessException error = assertThrows(BusinessException.class,
                () -> service(DriverOfflinePackageService.DEFAULT_LIMITS).importPackage(
                        "demo", 0, upload(validEntries(baselineRegistry, ARTIFACT, LICENSE))));

        assertTrue(error.getMessage().contains("sample URL"));
        verify(libraryMapper, never()).updateById(any());
        assertNoFiles(tempDir.resolve("demo/.staging"));
        assertNoFiles(tempDir.resolve("demo/offline"));
    }

    @Test
    void mapperFailureWithoutTransactionRestoresStateAndCleansTerminal() throws Exception {
        when(libraryMapper.updateById(any())).thenReturn(0);
        String beforeType = library.getType();
        String beforeStatus = library.getStatus();
        String beforePath = library.getPath();
        String beforeFiles = library.getFiles();
        String beforeSize = library.getSize();

        BusinessException error = assertThrows(BusinessException.class,
                () -> service(DriverOfflinePackageService.DEFAULT_LIMITS).importPackage(
                        "demo", 0, upload(validEntries(baselineRegistry, ARTIFACT, LICENSE))));

        assertTrue(error.getMessage().contains("驱动库更新失败"));
        verify(libraryMapper).updateById(library);
        verify(libraryMapper, never()).insert(any());
        assertEquals(beforeType, library.getType());
        assertEquals(beforeStatus, library.getStatus());
        assertEquals(beforePath, library.getPath());
        assertEquals(beforeFiles, library.getFiles());
        assertEquals(beforeSize, library.getSize());
        assertNoFiles(tempDir.resolve("demo/.staging"));
        assertNoFiles(tempDir.resolve("demo/offline"));
    }

    @Test
    void mapperFailureDefersCleanupUntilKnownRollback() throws Exception {
        when(libraryMapper.updateById(any())).thenReturn(0);
        String beforeStatus = library.getStatus();
        String beforePath = library.getPath();

        TransactionSynchronizationManager.initSynchronization();
        try {
            assertThrows(BusinessException.class,
                    () -> service(DriverOfflinePackageService.DEFAULT_LIMITS).importPackage(
                            "demo", 0, upload(validEntries(baselineRegistry, ARTIFACT, LICENSE))));

            Path terminal = Path.of(library.getPath()).getParent().getParent().getParent().getParent().getParent();
            assertTrue(Files.isDirectory(terminal));
            assertEquals("installed", library.getStatus());

            TransactionSynchronizationManager.getSynchronizations()
                    .forEach(sync -> sync.afterCompletion(TransactionSynchronization.STATUS_ROLLED_BACK));

            assertFalse(Files.exists(terminal));
            assertEquals(beforeStatus, library.getStatus());
            assertEquals(beforePath, library.getPath());
        } finally {
            TransactionSynchronizationManager.clearSynchronization();
        }
    }

    @Test
    void mapperFailureWithUnknownCompletionRetainsPossiblyCommittedGeneration() throws Exception {
        when(libraryMapper.updateById(any())).thenReturn(0);

        TransactionSynchronizationManager.initSynchronization();
        try {
            assertThrows(BusinessException.class,
                    () -> service(DriverOfflinePackageService.DEFAULT_LIMITS).importPackage(
                            "demo", 0, upload(validEntries(baselineRegistry, ARTIFACT, LICENSE))));

            Path installed = Path.of(library.getPath());
            assertTrue(Files.isRegularFile(installed));
            assertEquals("installed", library.getStatus());

            TransactionSynchronizationManager.getSynchronizations()
                    .forEach(sync -> sync.afterCompletion(TransactionSynchronization.STATUS_UNKNOWN));

            assertTrue(Files.isRegularFile(installed));
            assertEquals("installed", library.getStatus());
            assertEquals(installed.toString(), library.getPath());
        } finally {
            TransactionSynchronizationManager.clearSynchronization();
        }
    }

    private DriverOfflinePackageService service(DriverOfflinePackageService.Limits limits) {
        return new DriverOfflinePackageService(descriptorMapper, libraryMapper, objectMapper,
                currentRegistry, verifier, coordinator, runtimeService, tempDir, limits);
    }

    private DriverOfflinePackageService service(DriverOfflinePackageService.Limits limits,
                                                DriverOfflinePackageService.DirectoryMover mover) {
        return new DriverOfflinePackageService(descriptorMapper, libraryMapper, objectMapper,
                currentRegistry, verifier, coordinator, runtimeService, tempDir, limits, mover);
    }

    private void deleteRetiredFiles(DriverLibrary retired) {
        try {
            if (retired.getPath() != null && !retired.getPath().isBlank()) {
                Files.deleteIfExists(Path.of(retired.getPath()));
            }
            if (retired.getFiles() != null && !retired.getFiles().isBlank()) {
                for (Map<?, ?> file : objectMapper.readValue(retired.getFiles(),
                        new com.fasterxml.jackson.core.type.TypeReference<List<Map<?, ?>>>() {})) {
                    Object path = file.get("path");
                    if (path != null) {
                        Files.deleteIfExists(Path.of(path.toString()));
                    }
                }
            }
        } catch (Exception e) {
            throw new AssertionError(e);
        }
    }

    private DriverRegistryService loadRegistry(DriverRegistry registry) throws Exception {
        return DriverRegistryService.load(objectMapper,
                new ByteArrayInputStream(objectMapper.writeValueAsBytes(registry)));
    }

    private MockMultipartFile upload(Map<String, byte[]> entries) throws Exception {
        return uploadWithDirectory(entries, null);
    }

    private MockMultipartFile uploadWithDirectory(Map<String, byte[]> entries, String directory) throws Exception {
        ByteArrayOutputStream output = new ByteArrayOutputStream();
        try (ZipOutputStream zip = new ZipOutputStream(output, StandardCharsets.UTF_8)) {
            for (Map.Entry<String, byte[]> entry : entries.entrySet()) {
                zip.putNextEntry(new ZipEntry(entry.getKey()));
                zip.write(entry.getValue());
                zip.closeEntry();
            }
            if (directory != null) {
                zip.putNextEntry(new ZipEntry(directory));
                zip.closeEntry();
            }
        }
        return new MockMultipartFile("file", "offline.zip", "application/zip", output.toByteArray());
    }

    private Map<String, byte[]> packageEntries(DriverRegistry registry,
                                               Gavec root,
                                               Map<String, byte[]> artifacts,
                                               Map<String, byte[]> licenseFiles,
                                               Map<String, String> licenses) throws Exception {
        byte[] registryBytes = objectMapper.writeValueAsBytes(registry);
        Map<String, Object> manifest = new LinkedHashMap<>();
        manifest.put("schemaVersion", DriverOfflinePackageService.SCHEMA_VERSION);
        manifest.put("driverKey", "demo");
        manifest.put("registryRevision", registry.revision());
        manifest.put("artifactSetId", "demo-set");
        manifest.put("registryPath", "driver-registry-v1.json");
        manifest.put("registrySha256", sha256(registryBytes));
        manifest.put("checksumsPath", "SHA256SUMS");
        manifest.put("licenses", licenses);

        Map<String, byte[]> entries = new LinkedHashMap<>();
        entries.put("manifest.json", objectMapper.writeValueAsBytes(manifest));
        entries.put("driver-registry-v1.json", registryBytes);
        entries.putAll(artifacts);
        entries.putAll(licenseFiles);
        StringBuilder checksums = new StringBuilder();
        checksums.append(sha256(registryBytes)).append("  driver-registry-v1.json\n");
        artifacts.entrySet().stream().sorted(Map.Entry.comparingByKey()).forEach(item -> {
            try {
                checksums.append(sha256(item.getValue())).append("  ").append(item.getKey()).append('\n');
            } catch (Exception e) {
                throw new IllegalStateException(e);
            }
        });
        licenseFiles.entrySet().stream().sorted(Map.Entry.comparingByKey()).forEach(item -> {
            try {
                checksums.append(sha256(item.getValue())).append("  ").append(item.getKey()).append('\n');
            } catch (Exception e) {
                throw new IllegalStateException(e);
            }
        });
        entries.put("SHA256SUMS", checksums.toString().getBytes(StandardCharsets.UTF_8));
        return entries;
    }

    private Map<String, byte[]> validEntries(DriverRegistry registry, byte[] artifact, byte[] license) throws Exception {
        byte[] registryBytes = objectMapper.writeValueAsBytes(registry);
        Map<String, byte[]> entries = new LinkedHashMap<>();
        entries.put("manifest.json", objectMapper.writeValueAsBytes(manifest(registry, artifact, license)));
        entries.put("driver-registry-v1.json", registryBytes);
        entries.put(ARTIFACT_PATH, artifact);
        entries.put(LICENSE_PATH, license);
        entries.put("SHA256SUMS", validChecksums(registry, artifact, license).getBytes(StandardCharsets.UTF_8));
        return entries;
    }

    private Map<String, Object> manifest(DriverRegistry registry, byte[] artifact, byte[] license) throws Exception {
        Map<String, Object> manifest = new LinkedHashMap<>();
        manifest.put("schemaVersion", DriverOfflinePackageService.SCHEMA_VERSION);
        manifest.put("driverKey", "demo");
        manifest.put("registryRevision", registry.revision());
        manifest.put("artifactSetId", "demo-set");
        manifest.put("registryPath", "driver-registry-v1.json");
        manifest.put("registrySha256", sha256(objectMapper.writeValueAsBytes(registry)));
        manifest.put("checksumsPath", "SHA256SUMS");
        manifest.put("licenses", Map.of(GAVEC.canonical(), LICENSE_PATH));
        return manifest;
    }

    private String validChecksums(DriverRegistry registry, byte[] artifact, byte[] license) throws Exception {
        return sha256(objectMapper.writeValueAsBytes(registry)) + "  driver-registry-v1.json\n"
                + sha256(artifact) + "  " + ARTIFACT_PATH + "\n"
                + sha256(license) + "  " + LICENSE_PATH + "\n";
    }

    private static DriverRegistry registry(int revision, long artifactSize, String artifactSha,
                                           String evidence) {
        CuratedLicenseReview review = new CuratedLicenseReview("Apache-2.0", "APPROVED", true,
                List.of(evidence));
        LockedArtifact lock = new LockedArtifact(GAVEC, artifactSize, artifactSha,
                "https://repo.maven.apache.org/maven2/com/example/demo-driver/1.0.0/demo-driver-1.0.0.jar",
                review);
        return registry(revision, GAVEC, List.of(lock));
    }

    private static DriverRegistry registryWithArtifacts(Gavec root, List<LockedArtifact> artifacts) {
        return registry(3, root, artifacts);
    }

    private static DriverRegistry registry(int revision, Gavec root, List<LockedArtifact> artifacts) {
        ArtifactSet set = new ArtifactSet("demo-set", true, root, artifacts);
        List<RegistryDriver> drivers = new ArrayList<>(bundledDrivers());
        drivers.add(new RegistryDriver("demo", "Demo", "CNB_CURATED", "JDBC",
                "jdbc:demo://127.0.0.1/test", List.of("com.example.DemoDriver"),
                "com.example.DemoDriver", List.of("DEMO"), List.of("demo-driver"), List.of(), List.of(set)));
        return new DriverRegistry("driver-registry-v1", revision, "2026.8.1201",
                List.of(
                        new RegistryRepository("cnb-curated", 1, null, "CNB_MAVEN_REPO_URL", true,
                                "CI_ENV_ONLY"),
                        new RegistryRepository("aliyun-public", 2,
                                "https://maven.aliyun.com/repository/public", null, true),
                        new RegistryRepository("maven-central", 3,
                                "https://repo.maven.apache.org/maven2", null, true)),
                drivers);
    }

    private static LockedArtifact locked(Gavec gavec, byte[] bytes) {
        try {
            CuratedLicenseReview review = new CuratedLicenseReview("Apache-2.0", "APPROVED", true,
                    List.of("https://licenses.example.invalid/" + gavec.artifactId()));
            return new LockedArtifact(gavec, bytes.length, sha256(bytes),
                    "https://repo.maven.apache.org/maven2/" + repositoryPath(gavec).substring("repository/".length()),
                    review);
        } catch (Exception e) {
            throw new IllegalStateException(e);
        }
    }

    private static ArtifactSet artifactSet(DriverRegistry registry, String driverId, String setId) {
        return registryDriver(registry, driverId).artifactSets().stream()
                .filter(item -> item.id().equals(setId))
                .findFirst()
                .orElseThrow();
    }

    private static RegistryDriver registryDriver(DriverRegistry registry, String driverId) {
        return registry.drivers().stream()
                .filter(item -> item.id().equals(driverId))
                .findFirst()
                .orElseThrow();
    }

    private static RegistryDriver withArtifactSets(RegistryDriver driver, List<ArtifactSet> artifactSets) {
        return new RegistryDriver(driver.id(), driver.displayName(), driver.distribution(), driver.runtimeKind(),
                driver.sampleUrl(), driver.expectedClasses(), driver.driverClass(), driver.dbTypes(),
                driver.aliases(), driver.bundledCoordinates(), artifactSets);
    }

    private static DriverRegistry withDrivers(DriverRegistry registry, List<RegistryDriver> drivers) {
        return new DriverRegistry(registry.schemaVersion(), registry.revision(), registry.minimumAppVersion(),
                registry.repositories(), drivers);
    }

    private static String repositoryPath(Gavec gavec) {
        String classifier = gavec.classifier().isBlank() ? "" : "-" + gavec.classifier();
        return "repository/" + gavec.groupId().replace('.', '/') + "/" + gavec.artifactId() + "/"
                + gavec.version() + "/" + gavec.artifactId() + "-" + gavec.version()
                + classifier + "." + gavec.extension();
    }

    private static List<RegistryDriver> bundledDrivers() {
        return List.of(
                bundled("mysql", "JDBC", "MYSQL", "com.mysql.cj.jdbc.Driver"),
                bundled("postgresql", "JDBC", "POSTGRESQL", "org.postgresql.Driver"),
                bundled("sqlserver", "JDBC", "SQLSERVER", "com.microsoft.sqlserver.jdbc.SQLServerDriver"),
                bundled("oracle", "JDBC", "ORACLE", "oracle.jdbc.OracleDriver"),
                bundled("mariadb", "JDBC", "MARIADB", "org.mariadb.jdbc.Driver"),
                bundled("sqlite", "JDBC", "SQLITE", "org.sqlite.JDBC"),
                bundled("clickhouse", "JDBC", "CLICKHOUSE", "com.clickhouse.jdbc.ClickHouseDriver"),
                bundled("tdengine", "JDBC", "TDENGINE", "com.taosdata.jdbc.rs.RestfulDriver"),
                bundled("redis", "NATIVE", "REDIS", ""),
                bundled("kafka", "NATIVE", "KAFKA", ""),
                bundled("mongodb-native", "NATIVE", "MONGODB_NATIVE", ""),
                bundled("zookeeper", "NATIVE", "ZOOKEEPER", ""),
                bundled("rabbitmq", "NATIVE", "RABBITMQ", ""),
                bundled("rocketmq", "NATIVE", "ROCKETMQ", ""),
                bundled("pulsar", "NATIVE", "PULSAR", ""),
                bundled("qdrant", "NATIVE", "QDRANT", ""),
                bundled("milvus", "NATIVE", "MILVUS", ""),
                bundled("weaviate", "NATIVE", "WEAVIATE", ""),
                bundled("chroma", "NATIVE", "CHROMA", ""));
    }

    private static RegistryDriver bundled(String id, String runtimeKind, String dbType, String driverClass) {
        String sampleUrl = "JDBC".equals(runtimeKind) ? "jdbc:" + id + "://127.0.0.1/test" : "";
        return new RegistryDriver(id, id, "BUNDLED", runtimeKind, sampleUrl, List.of(), driverClass,
                List.of(dbType), List.of(), List.of("example:" + id), null);
    }

    private static String sha256(byte[] value) throws Exception {
        return HexFormat.of().formatHex(MessageDigest.getInstance("SHA-256").digest(value));
    }

    private static void assertNoFiles(Path directory) throws Exception {
        if (!Files.exists(directory)) {
            return;
        }
        try (var walk = Files.walk(directory)) {
            assertTrue(walk.noneMatch(Files::isRegularFile), "unexpected file remains under " + directory);
        }
    }
}
