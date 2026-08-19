package com.magicsqlai.service.impl;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.magicsqlai.common.BusinessException;
import com.magicsqlai.driver.registry.ArtifactSet;
import com.magicsqlai.driver.registry.CuratedLicenseReview;
import com.magicsqlai.driver.registry.DriverRegistryService;
import com.magicsqlai.driver.registry.Gavec;
import com.magicsqlai.driver.registry.LockedArtifact;
import com.magicsqlai.driver.registry.RegistryDriver;
import com.magicsqlai.driver.resolver.MavenDriverResolver;
import com.magicsqlai.driver.validation.DriverArtifactVerifier;
import com.magicsqlai.entity.DriverDescriptor;
import com.magicsqlai.entity.DriverLibrary;
import com.magicsqlai.mapper.DataSourceMapper;
import com.magicsqlai.mapper.DriverDescriptorMapper;
import com.magicsqlai.mapper.DriverLibraryMapper;
import com.magicsqlai.service.SqlExecutionRegistry;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;
import org.springframework.jdbc.datasource.DataSourceTransactionManager;
import org.springframework.jdbc.datasource.DriverManagerDataSource;
import org.springframework.mock.web.MockMultipartFile;
import org.springframework.test.util.ReflectionTestUtils;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.support.SimpleTransactionStatus;
import org.springframework.transaction.support.TransactionSynchronization;
import org.springframework.transaction.support.TransactionSynchronizationManager;
import org.springframework.transaction.support.TransactionTemplate;

import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.List;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.jar.JarEntry;
import java.util.jar.JarOutputStream;
import javax.tools.ToolProvider;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertNotNull;
import static org.junit.jupiter.api.Assertions.assertNull;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.doAnswer;
import static org.mockito.Mockito.doThrow;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.verifyNoInteractions;
import static org.mockito.Mockito.when;

class DriverRuntimeServiceImplTest {

    @TempDir
    Path driversDir;

    @Test
    void reservedH2IgnoresHistoricalDriverFilesWhileNonH2CustomLoaderStillWorks() throws Exception {
        Path jar = compileDriverJar("org.h2.Driver");
        DriverDescriptor custom = new DriverDescriptor();
        custom.setId(3L);
        custom.setDriverKey("h2-custom");
        custom.setDriverClass("org.h2.Driver");
        custom.setDisabled(0);
        DriverLibrary historical = new DriverLibrary();
        historical.setId(21L);
        historical.setDriverId(2L);
        historical.setStatus("installed");
        historical.setPath(jar.toString());
        DriverLibrary customLibrary = new DriverLibrary();
        customLibrary.setId(22L);
        customLibrary.setDriverId(3L);
        customLibrary.setStatus("installed");
        customLibrary.setPath(jar.toString());
        DriverDescriptorMapper descriptorMapper = mock(DriverDescriptorMapper.class);
        DriverLibraryMapper libraryMapper = mock(DriverLibraryMapper.class);
        when(descriptorMapper.selectOne(any())).thenReturn(custom);
        when(libraryMapper.selectList(any())).thenReturn(List.of(customLibrary));
        DriverClassLoaderRegistry classLoaders = new DriverClassLoaderRegistry();
        DriverLifecycleCoordinator coordinator = new DriverLifecycleCoordinator(
                mock(DataSourceMapper.class), mock(DriverRegistryService.class),
                classLoaders, new SqlExecutionRegistry());
        DriverRuntimeServiceImpl service = new DriverRuntimeServiceImpl(
                descriptorMapper, libraryMapper, new ObjectMapper(),
                mock(DriverRegistryService.class), mock(MavenDriverResolver.class),
                mock(DriverArtifactVerifier.class), coordinator, classLoaders,
                transactionManager());
        ReflectionTestUtils.setField(service, "driversDir", driversDir.toString());

        assertNull(service.getDriverClassLoader("h2", "H2", "org.h2.Driver"));
        assertFalse(classLoaders.contains("h2"));
        try {
            assertNotNull(service.getDriverClassLoader(
                    "h2-custom", "H2", "org.h2.Driver"));
            assertTrue(classLoaders.contains("h2-custom"));
        } finally {
            classLoaders.close("h2-custom");
        }
    }

    @Test
    void defaultH2NeverFallsBackToCustomDescriptorWithSameDriverClass() throws Exception {
        Path jar = driversDir.resolve("custom-h2-compatible.jar");
        Files.write(jar, new byte[]{1, 2, 3});
        DriverDescriptor custom = new DriverDescriptor();
        custom.setId(3L);
        custom.setDriverKey("h2-custom");
        custom.setDriverClass("org.h2.Driver");
        custom.setDisabled(0);
        DriverLibrary customLibrary = new DriverLibrary();
        customLibrary.setId(22L);
        customLibrary.setDriverId(3L);
        customLibrary.setStatus("installed");
        customLibrary.setPath(jar.toString());
        DriverDescriptorMapper descriptorMapper = mock(DriverDescriptorMapper.class);
        DriverLibraryMapper libraryMapper = mock(DriverLibraryMapper.class);
        when(descriptorMapper.selectOne(any())).thenReturn(null, custom);
        when(libraryMapper.selectList(any())).thenReturn(List.of(customLibrary));
        DriverClassLoaderRegistry classLoaders = new DriverClassLoaderRegistry();
        DriverLifecycleCoordinator coordinator = new DriverLifecycleCoordinator(
                mock(DataSourceMapper.class), mock(DriverRegistryService.class),
                classLoaders, new SqlExecutionRegistry());
        DriverRuntimeServiceImpl service = new DriverRuntimeServiceImpl(
                descriptorMapper, libraryMapper, new ObjectMapper(),
                mock(DriverRegistryService.class), mock(MavenDriverResolver.class),
                mock(DriverArtifactVerifier.class), coordinator, classLoaders,
                transactionManager());
        ReflectionTestUtils.setField(service, "driversDir", driversDir.toString());

        assertNull(service.getDriverClassLoader(null, "H2", "org.h2.Driver"));
        assertFalse(classLoaders.contains("h2-custom"));
    }

    @Test
    void dynamicDriverClassShadowsApplicationBundledClass() throws Exception {
        Path jar = compileDriverJar("org.h2.Driver");
        DriverDescriptor descriptor = new DriverDescriptor();
        descriptor.setId(4L);
        descriptor.setDriverKey("h2-custom");
        descriptor.setDriverClass("org.h2.Driver");
        descriptor.setDisabled(0);
        DriverLibrary library = new DriverLibrary();
        library.setId(23L);
        library.setDriverId(4L);
        library.setStatus("installed");
        library.setPath(jar.toString());
        DriverDescriptorMapper descriptorMapper = mock(DriverDescriptorMapper.class);
        DriverLibraryMapper libraryMapper = mock(DriverLibraryMapper.class);
        when(descriptorMapper.selectOne(any())).thenReturn(descriptor);
        when(libraryMapper.selectList(any())).thenReturn(List.of(library));
        DriverClassLoaderRegistry classLoaders = new DriverClassLoaderRegistry();
        DriverLifecycleCoordinator coordinator = new DriverLifecycleCoordinator(
                mock(DataSourceMapper.class), mock(DriverRegistryService.class),
                classLoaders, new SqlExecutionRegistry());
        DriverRuntimeServiceImpl service = new DriverRuntimeServiceImpl(
                descriptorMapper, libraryMapper, new ObjectMapper(),
                mock(DriverRegistryService.class), mock(MavenDriverResolver.class),
                mock(DriverArtifactVerifier.class), coordinator, classLoaders,
                transactionManager());
        ReflectionTestUtils.setField(service, "driversDir", driversDir.toString());

        ClassLoader loader = service.getDriverClassLoader(
                "h2-custom", "H2_CUSTOM", "org.h2.Driver");

        assertNotNull(loader);
        assertEquals(loader, Class.forName("org.h2.Driver", true, loader).getClassLoader());
        assertFalse(loader.getParent() == DriverRuntimeServiceImpl.class.getClassLoader());
        classLoaders.close("h2-custom");
    }

    @Test
    void installsExactUncuratedCoordinatesThroughReleaseResolver() throws Exception {
        DriverRegistryService registry = mock(DriverRegistryService.class);
        MavenDriverResolver resolver = mock(MavenDriverResolver.class);
        DriverArtifactVerifier verifier = mock(DriverArtifactVerifier.class);
        DriverLibraryMapper libraryMapper = mock(DriverLibraryMapper.class);
        when(registry.findCurated("custom-driver", "com.example:unreviewed:1.0.0"))
                .thenReturn(java.util.Optional.empty());
        when(resolver.resolveRelease(eq("com.example:unreviewed:1.0.0"), any(), any()))
                .thenAnswer(invocation -> {
                    Path staging = invocation.getArgument(1);
                    Path jar = staging.resolve("com/example/unreviewed/1.0.0/unreviewed-1.0.0.jar");
                    Files.createDirectories(jar.getParent());
                    Files.write(jar, new byte[]{1, 2, 3});
                    Gavec root = new Gavec("com.example", "unreviewed", "1.0.0", "jar", "");
                    MavenDriverResolver.ResolvedArtifact artifact = new MavenDriverResolver.ResolvedArtifact(
                            root, jar, 3, "a".repeat(64), "fixture");
                    return new MavenDriverResolver.ResolutionResult(jar, List.of(artifact), List.of(), 3L);
                });
        DriverRuntimeServiceImpl service = service(libraryMapper, registry, resolver, verifier);
        DriverLibrary library = library("com.example:unreviewed:1.0.0");

        DriverLibrary installed = service.installLibrary(descriptor(), library);

        assertEquals("installed", installed.getStatus());
        assertTrue(Files.isRegularFile(Path.of(installed.getPath())));
        assertTrue(installed.getPath().contains("release-"));
        verify(resolver).resolveRelease(eq("com.example:unreviewed:1.0.0"), any(), any());
        verify(verifier).verifyRelease(any(), any(), eq("fixture.Driver"), eq("jdbc:fixture:test"));
        verify(libraryMapper).updateById(library);
    }

    @Test
    void curatedCoordinatesStillUseLockedResolverAndVerifier() throws Exception {
        DriverRegistryService registry = mock(DriverRegistryService.class);
        MavenDriverResolver resolver = mock(MavenDriverResolver.class);
        DriverArtifactVerifier verifier = mock(DriverArtifactVerifier.class);
        DriverLibraryMapper libraryMapper = mock(DriverLibraryMapper.class);
        SelectionFixture fixture = selection();
        when(registry.findCurated("custom-driver", fixture.root().rootCoordinates()))
                .thenReturn(java.util.Optional.of(fixture.selection()));
        doAnswer(invocation -> {
            Path staging = invocation.getArgument(1);
            Path jar = staging.resolve("com/example/curated/1.0.0/curated-1.0.0.jar");
            Files.createDirectories(jar.getParent());
            Files.write(jar, new byte[]{1, 2, 3});
            MavenDriverResolver.ResolvedArtifact artifact = new MavenDriverResolver.ResolvedArtifact(
                    fixture.root(), jar, 3, fixture.lock().sha256(), "fixture");
            return new MavenDriverResolver.ResolutionResult(jar, List.of(artifact), List.of());
        }).when(resolver).resolve(any(), any(), any());
        DriverRuntimeServiceImpl service = service(libraryMapper, registry, resolver, verifier);

        service.installLibrary(descriptor(), library(fixture.root().rootCoordinates()));

        verify(resolver).resolve(any(), any(), any());
        verify(verifier).verify(any(), any(), any(), any(), any());
    }

    @Test
    void mavenInstallRollbackDeletesOnlyCreatedFilesAndRestoresLibraryState() throws Exception {
        DriverRegistryService registry = mock(DriverRegistryService.class);
        MavenDriverResolver resolver = mock(MavenDriverResolver.class);
        DriverArtifactVerifier verifier = mock(DriverArtifactVerifier.class);
        DriverLibraryMapper libraryMapper = mock(DriverLibraryMapper.class);
        when(registry.findCurated("custom-driver", "com.example:unreviewed:1.0.0"))
                .thenReturn(java.util.Optional.empty());
        stubReleaseResolution(resolver);
        PlatformTransactionManager transactionManager = transactionManager();
        DriverRuntimeServiceImpl service = service(
                libraryMapper, registry, resolver, verifier,
                new ObjectMapper(), transactionManager);
        Path existingRoot = driversDir.resolve("custom-driver/existing/root.jar");
        Path existingDependency = driversDir.resolve("custom-driver/existing/dependency.jar");
        Files.createDirectories(existingRoot.getParent());
        Files.write(existingRoot, new byte[]{4, 5, 6});
        Files.write(existingDependency, new byte[]{7, 8, 9});
        DriverLibrary library = library("com.example:unreviewed:1.0.0");
        library.setPath(existingRoot.toString());
        library.setFiles(new ObjectMapper().writeValueAsString(List.of(
                java.util.Map.of("path", existingDependency.toString()))));
        String existingFiles = library.getFiles();

        Path[] createdRoot = new Path[1];
        TransactionTemplate transaction = new TransactionTemplate(transactionManager);
        transaction.executeWithoutResult(status -> {
            DriverLibrary installed = service.installLibrary(descriptor(), library);
            createdRoot[0] = Path.of(installed.getPath());
            assertTrue(Files.isRegularFile(createdRoot[0]));
            assertTrue(Files.isRegularFile(existingRoot));
            assertTrue(Files.isRegularFile(existingDependency));
            status.setRollbackOnly();
        });

        assertFalse(Files.exists(createdRoot[0]));
        assertTrue(Files.isRegularFile(existingRoot));
        assertTrue(Files.isRegularFile(existingDependency));
        assertEquals("missing", library.getStatus());
        assertEquals(existingRoot.toString(), library.getPath());
        assertEquals(existingFiles, library.getFiles());
    }

    @Test
    void mavenInstallUnknownCompletionKeepsPreviousAndPossiblyCommittedGenerations() throws Exception {
        DriverRegistryService registry = mock(DriverRegistryService.class);
        MavenDriverResolver resolver = mock(MavenDriverResolver.class);
        DriverArtifactVerifier verifier = mock(DriverArtifactVerifier.class);
        DriverLibraryMapper libraryMapper = mock(DriverLibraryMapper.class);
        when(registry.findCurated("custom-driver", "com.example:unreviewed:1.0.0"))
                .thenReturn(java.util.Optional.empty());
        stubReleaseResolution(resolver);
        PlatformTransactionManager transactionManager = mock(PlatformTransactionManager.class);
        when(transactionManager.getTransaction(any())).thenReturn(new SimpleTransactionStatus());
        doAnswer(invocation -> {
            TransactionSynchronizationManager.getSynchronizations()
                    .forEach(sync -> sync.afterCompletion(TransactionSynchronization.STATUS_UNKNOWN));
            return null;
        }).when(transactionManager).commit(any());
        DriverRuntimeServiceImpl service = service(
                libraryMapper, registry, resolver, verifier,
                new ObjectMapper(), transactionManager);
        Path existingRoot = driversDir.resolve("custom-driver/existing/root.jar");
        Path existingDependency = driversDir.resolve("custom-driver/existing/dependency.jar");
        Files.createDirectories(existingRoot.getParent());
        Files.write(existingRoot, new byte[]{4, 5, 6});
        Files.write(existingDependency, new byte[]{7, 8, 9});
        DriverLibrary library = library("com.example:unreviewed:1.0.0");
        library.setPath(existingRoot.toString());
        library.setFiles(new ObjectMapper().writeValueAsString(List.of(
                java.util.Map.of("path", existingDependency.toString()))));

        TransactionSynchronizationManager.initSynchronization();
        try {
            DriverLibrary installed = service.installLibrary(descriptor(), library);

            assertTrue(Files.isRegularFile(Path.of(installed.getPath())));
            assertTrue(Files.isRegularFile(existingRoot));
            assertTrue(Files.isRegularFile(existingDependency));
        } finally {
            TransactionSynchronizationManager.clearSynchronization();
        }
    }

    @Test
    void mavenInstallCommitKeepsCreatedFilesAndInstalledState() throws Exception {
        DriverRegistryService registry = mock(DriverRegistryService.class);
        MavenDriverResolver resolver = mock(MavenDriverResolver.class);
        DriverArtifactVerifier verifier = mock(DriverArtifactVerifier.class);
        DriverLibraryMapper libraryMapper = mock(DriverLibraryMapper.class);
        when(registry.findCurated("custom-driver", "com.example:unreviewed:1.0.0"))
                .thenReturn(java.util.Optional.empty());
        stubReleaseResolution(resolver);
        DriverRuntimeServiceImpl service = service(libraryMapper, registry, resolver, verifier);
        DriverLibrary library = library("com.example:unreviewed:1.0.0");

        TransactionSynchronizationManager.initSynchronization();
        try {
            DriverLibrary installed = service.installLibrary(descriptor(), library);
            Path createdRoot = Path.of(installed.getPath());

            TransactionSynchronizationManager.getSynchronizations()
                    .forEach(sync -> sync.afterCompletion(TransactionSynchronization.STATUS_COMMITTED));

            assertTrue(Files.isRegularFile(createdRoot));
            assertEquals("installed", library.getStatus());
        } finally {
            TransactionSynchronizationManager.clearSynchronization();
        }
    }

    @Test
    void mavenReplacementRetiresPreviousGenerationOnlyAfterCommit() throws Exception {
        DriverRegistryService registry = mock(DriverRegistryService.class);
        MavenDriverResolver resolver = mock(MavenDriverResolver.class);
        DriverArtifactVerifier verifier = mock(DriverArtifactVerifier.class);
        DriverLibraryMapper libraryMapper = mock(DriverLibraryMapper.class);
        when(registry.findCurated("custom-driver", "com.example:unreviewed:1.0.0"))
                .thenReturn(java.util.Optional.empty());
        stubReleaseResolution(resolver);
        PlatformTransactionManager transactionManager = transactionManager();
        DriverRuntimeServiceImpl service = service(
                libraryMapper, registry, resolver, verifier,
                new ObjectMapper(), transactionManager);
        Path existingRoot = driversDir.resolve("custom-driver/existing/root.jar");
        Path existingDependency = driversDir.resolve("custom-driver/existing/dependency.jar");
        Files.createDirectories(existingRoot.getParent());
        Files.write(existingRoot, new byte[]{4, 5, 6});
        Files.write(existingDependency, new byte[]{7, 8, 9});
        DriverLibrary library = library("com.example:unreviewed:1.0.0");
        library.setPath(existingRoot.toString());
        library.setFiles(new ObjectMapper().writeValueAsString(List.of(
                java.util.Map.of("path", existingDependency.toString()))));

        Path[] createdRoot = new Path[1];
        new TransactionTemplate(transactionManager).executeWithoutResult(status -> {
            DriverLibrary installed = service.installLibrary(descriptor(), library);
            createdRoot[0] = Path.of(installed.getPath());
            assertTrue(Files.isRegularFile(createdRoot[0]));
            assertTrue(Files.isRegularFile(existingRoot));
            assertTrue(Files.isRegularFile(existingDependency));
        });

        assertTrue(Files.isRegularFile(createdRoot[0]));
        assertFalse(Files.exists(existingRoot));
        assertFalse(Files.exists(existingDependency));
    }

    @Test
    @SuppressWarnings("unchecked")
    void uploadedJarFinalIsNotPublishedBeforeLifecycleInUseCheck() throws Exception {
        DriverLibraryMapper libraryMapper = mock(DriverLibraryMapper.class);
        when(libraryMapper.insert(any())).thenReturn(1);
        DriverLifecycleCoordinator coordinator = mock(DriverLifecycleCoordinator.class);
        AtomicBoolean finalVisibleBeforeLifecycleCheck = new AtomicBoolean();
        when(coordinator.execute(eq("custom-driver"), any(java.util.function.Supplier.class)))
                .thenAnswer(invocation -> {
                    Path uploads = driversDir.resolve("custom-driver/uploads");
                    if (Files.isDirectory(uploads)) {
                        try (var entries = Files.list(uploads)) {
                            finalVisibleBeforeLifecycleCheck.set(entries.findAny().isPresent());
                        }
                    }
                    java.util.function.Supplier<DriverLibrary> mutation = invocation.getArgument(1);
                    return mutation.get();
                });
        DriverRuntimeServiceImpl service = new DriverRuntimeServiceImpl(
                mock(DriverDescriptorMapper.class), libraryMapper, new ObjectMapper(),
                mock(DriverRegistryService.class), mock(MavenDriverResolver.class),
                mock(DriverArtifactVerifier.class), coordinator,
                new DriverClassLoaderRegistry(), transactionManager());
        ReflectionTestUtils.setField(service, "driversDir", driversDir.toString());
        MockMultipartFile upload = new MockMultipartFile(
                "file", "legacy.jar", "application/java-archive", new byte[]{1, 2, 3});

        DriverLibrary stored = service.storeUploadedJar(descriptor(), upload, 0);

        assertFalse(finalVisibleBeforeLifecycleCheck.get(),
                "uploaded final generation must publish only after lifecycle in-use validation");
        assertTrue(Files.isRegularFile(Path.of(stored.getPath())));
    }

    @Test
    void invalidUploadedJarIsRejectedBeforeDatabaseInsert() {
        DriverLibraryMapper libraryMapper = mock(DriverLibraryMapper.class);
        when(libraryMapper.insert(any())).thenReturn(1);
        DriverRuntimeServiceImpl service = service(libraryMapper, mock(DriverRegistryService.class),
                mock(MavenDriverResolver.class), new DriverArtifactVerifier(100, 1024 * 1024));
        MockMultipartFile upload = new MockMultipartFile(
                "file", "not-a-driver.jar", "application/java-archive", new byte[]{1, 2, 3});

        assertThrows(BusinessException.class,
                () -> service.storeUploadedJar(descriptor(), upload, 0));

        verifyNoInteractions(libraryMapper);
        Path uploads = driversDir.resolve("custom-driver/uploads");
        if (Files.exists(uploads)) {
            try (var files = Files.list(uploads)) {
                assertTrue(files.findAny().isEmpty());
            } catch (Exception e) {
                throw new AssertionError(e);
            }
        }
    }

    @Test
    void uploadedJarInsertCountMismatchDeletesPublishedGeneration() {
        DriverLibraryMapper libraryMapper = mock(DriverLibraryMapper.class);
        DriverRuntimeServiceImpl service = service(libraryMapper, mock(DriverRegistryService.class),
                mock(MavenDriverResolver.class), mock(DriverArtifactVerifier.class));
        when(libraryMapper.insert(any())).thenReturn(0);
        MockMultipartFile upload = new MockMultipartFile(
                "file", "legacy.jar", "application/java-archive", new byte[]{1, 2, 3});

        assertThrows(BusinessException.class,
                () -> service.storeUploadedJar(descriptor(), upload, 0));

        Path uploads = driversDir.resolve("custom-driver/uploads");
        if (Files.exists(uploads)) {
            try (var files = Files.list(uploads)) {
                assertTrue(files.findAny().isEmpty());
            } catch (Exception e) {
                throw new AssertionError(e);
            }
        }
    }

    @Test
    void uploadedJarRollbackDeletesCreatedFile() {
        DriverLibraryMapper libraryMapper = mock(DriverLibraryMapper.class);
        when(libraryMapper.insert(any())).thenReturn(1);
        DriverRuntimeServiceImpl service = service(libraryMapper, mock(DriverRegistryService.class),
                mock(MavenDriverResolver.class), mock(DriverArtifactVerifier.class));
        MockMultipartFile upload = new MockMultipartFile(
                "file", "legacy.jar", "application/java-archive", new byte[]{1, 2, 3});

        TransactionSynchronizationManager.initSynchronization();
        try {
            DriverLibrary stored = service.storeUploadedJar(descriptor(), upload, 0);
            Path created = Path.of(stored.getPath());
            assertTrue(Files.isRegularFile(created));

            TransactionSynchronizationManager.getSynchronizations()
                    .forEach(sync -> sync.afterCompletion(TransactionSynchronization.STATUS_ROLLED_BACK));

            assertFalse(Files.exists(created));
        } finally {
            TransactionSynchronizationManager.clearSynchronization();
        }
    }

    @Test
    void uploadedJarUnknownCompletionKeepsPossiblyCommittedFile() {
        DriverLibraryMapper libraryMapper = mock(DriverLibraryMapper.class);
        when(libraryMapper.insert(any())).thenReturn(1);
        DriverRuntimeServiceImpl service = service(libraryMapper, mock(DriverRegistryService.class),
                mock(MavenDriverResolver.class), mock(DriverArtifactVerifier.class));
        MockMultipartFile upload = new MockMultipartFile(
                "file", "legacy.jar", "application/java-archive", new byte[]{1, 2, 3});

        TransactionSynchronizationManager.initSynchronization();
        try {
            DriverLibrary stored = service.storeUploadedJar(descriptor(), upload, 0);
            Path created = Path.of(stored.getPath());
            assertTrue(Files.isRegularFile(created));

            TransactionSynchronizationManager.getSynchronizations()
                    .forEach(sync -> sync.afterCompletion(TransactionSynchronization.STATUS_UNKNOWN));

            assertTrue(Files.isRegularFile(created));
        } finally {
            TransactionSynchronizationManager.clearSynchronization();
        }
    }

    @Test
    void uploadedJarCommitKeepsCreatedFile() {
        DriverLibraryMapper libraryMapper = mock(DriverLibraryMapper.class);
        when(libraryMapper.insert(any())).thenReturn(1);
        DriverRuntimeServiceImpl service = service(libraryMapper, mock(DriverRegistryService.class),
                mock(MavenDriverResolver.class), mock(DriverArtifactVerifier.class));
        MockMultipartFile upload = new MockMultipartFile(
                "file", "legacy.jar", "application/java-archive", new byte[]{1, 2, 3});

        TransactionSynchronizationManager.initSynchronization();
        try {
            DriverLibrary stored = service.storeUploadedJar(descriptor(), upload, 0);
            Path created = Path.of(stored.getPath());

            TransactionSynchronizationManager.getSynchronizations()
                    .forEach(sync -> sync.afterCompletion(TransactionSynchronization.STATUS_COMMITTED));

            assertTrue(Files.isRegularFile(created));
        } finally {
            TransactionSynchronizationManager.clearSynchronization();
        }
    }

    @Test
    void uploadedJarInsertFailureWithUnknownCompletionKeepsPossiblyCommittedFile() {
        DriverLibraryMapper libraryMapper = mock(DriverLibraryMapper.class);
        Path[] published = new Path[1];
        when(libraryMapper.insert(any())).thenAnswer(invocation -> {
            DriverLibrary library = invocation.getArgument(0);
            published[0] = Path.of(library.getPath());
            assertTrue(Files.isRegularFile(published[0]));
            assertFalse(TransactionSynchronizationManager.getSynchronizations().isEmpty());
            TransactionSynchronizationManager.getSynchronizations()
                    .forEach(sync -> sync.afterCompletion(TransactionSynchronization.STATUS_UNKNOWN));
            throw new IllegalStateException("database outcome unknown");
        });
        DriverRuntimeServiceImpl service = service(libraryMapper, mock(DriverRegistryService.class),
                mock(MavenDriverResolver.class), mock(DriverArtifactVerifier.class));
        MockMultipartFile upload = new MockMultipartFile(
                "file", "legacy.jar", "application/java-archive", new byte[]{1, 2, 3});

        TransactionSynchronizationManager.initSynchronization();
        try {
            assertThrows(BusinessException.class,
                    () -> service.storeUploadedJar(descriptor(), upload, 0));

            assertNotNull(published[0]);
            assertTrue(Files.isRegularFile(published[0]));
        } finally {
            TransactionSynchronizationManager.clearSynchronization();
        }
    }

    @Test
    void uploadedJarInsertFailureDeletesPublishedFile() {
        DriverRegistryService registry = mock(DriverRegistryService.class);
        MavenDriverResolver resolver = mock(MavenDriverResolver.class);
        DriverArtifactVerifier verifier = mock(DriverArtifactVerifier.class);
        DriverLibraryMapper libraryMapper = mock(DriverLibraryMapper.class);
        when(libraryMapper.insert(any())).thenThrow(new IllegalStateException("database failed"));
        DriverRuntimeServiceImpl service = service(libraryMapper, registry, resolver, verifier);
        MockMultipartFile upload = new MockMultipartFile(
                "file", "legacy.jar", "application/java-archive", new byte[]{1, 2, 3});

        assertThrows(BusinessException.class,
                () -> service.storeUploadedJar(descriptor(), upload, 0));

        Path uploads = driversDir.resolve("custom-driver/uploads");
        if (Files.exists(uploads)) {
            try (var files = Files.list(uploads)) {
                assertTrue(files.findAny().isEmpty());
            } catch (Exception e) {
                throw new AssertionError(e);
            }
        }
    }

    @Test
    void libraryFileDeletionDoesNotDeleteWhenTransactionRollsBackAfterScheduling() throws Exception {
        DriverRuntimeServiceImpl service = service(mock(DriverLibraryMapper.class),
                mock(DriverRegistryService.class), mock(MavenDriverResolver.class),
                mock(DriverArtifactVerifier.class));
        Path jar = driversDir.resolve("custom-driver/remove-conflict.jar");
        Files.createDirectories(jar.getParent());
        Files.write(jar, new byte[]{1, 2, 3});
        DriverLibrary library = library("");
        library.setPath(jar.toString());

        TransactionSynchronizationManager.initSynchronization();
        try {
            service.deleteLibraryFilesAfterCommit(library);
            TransactionSynchronizationManager.getSynchronizations()
                    .forEach(sync -> sync.afterCompletion(TransactionSynchronization.STATUS_ROLLED_BACK));
            assertTrue(Files.isRegularFile(jar));
        } finally {
            TransactionSynchronizationManager.clearSynchronization();
        }
    }

    @Test
    void libraryFileDeletionKeepsPathReferencedByAnotherLibrary() throws Exception {
        DriverLibraryMapper libraryMapper = mock(DriverLibraryMapper.class);
        DriverRuntimeServiceImpl service = service(libraryMapper,
                mock(DriverRegistryService.class), mock(MavenDriverResolver.class),
                mock(DriverArtifactVerifier.class));
        Path jar = driversDir.resolve("shared/shared-driver.jar");
        Files.createDirectories(jar.getParent());
        Files.write(jar, new byte[]{1, 2, 3});
        DriverLibrary removed = library("");
        removed.setId(11L);
        removed.setPath(jar.toString());
        DriverLibrary remaining = library("");
        remaining.setId(12L);
        remaining.setPath(jar.toString());
        when(libraryMapper.selectList(any())).thenReturn(List.of(remaining));

        service.deleteLibraryFiles(removed);

        assertTrue(Files.isRegularFile(jar));
    }

    @Test
    void libraryFileDeletionKeepsPathReferencedInAnotherLibraryFileManifest() throws Exception {
        DriverLibraryMapper libraryMapper = mock(DriverLibraryMapper.class);
        DriverRuntimeServiceImpl service = service(libraryMapper,
                mock(DriverRegistryService.class), mock(MavenDriverResolver.class),
                mock(DriverArtifactVerifier.class));
        Path jar = driversDir.resolve("shared/manifest-driver.jar");
        Files.createDirectories(jar.getParent());
        Files.write(jar, new byte[]{1, 2, 3});
        DriverLibrary removed = library("");
        removed.setId(11L);
        removed.setPath(jar.toString());
        DriverLibrary remaining = library("");
        remaining.setId(12L);
        remaining.setPath(null);
        remaining.setFiles(new ObjectMapper().writeValueAsString(List.of(
                java.util.Map.of("path", jar.toString()))));
        when(libraryMapper.selectList(any())).thenReturn(List.of(remaining));

        service.deleteLibraryFiles(removed);

        assertTrue(Files.isRegularFile(jar));
    }

    @Test
    void libraryFileDeletionRunsOnlyAfterTransactionCommit() throws Exception {
        DriverRuntimeServiceImpl service = service(mock(DriverLibraryMapper.class),
                mock(DriverRegistryService.class), mock(MavenDriverResolver.class),
                mock(DriverArtifactVerifier.class));
        Path jar = driversDir.resolve("custom-driver/remove-after-commit.jar");
        Files.createDirectories(jar.getParent());
        Files.write(jar, new byte[]{1, 2, 3});
        DriverLibrary library = library("");
        library.setPath(jar.toString());

        TransactionSynchronizationManager.initSynchronization();
        try {
            service.deleteLibraryFilesAfterCommit(library);
            assertTrue(Files.isRegularFile(jar));
            List<TransactionSynchronization> synchronizations =
                    TransactionSynchronizationManager.getSynchronizations();
            assertEquals(1, synchronizations.size());
            synchronizations.forEach(TransactionSynchronization::afterCommit);
            assertFalse(Files.exists(jar));
        } finally {
            TransactionSynchronizationManager.clearSynchronization();
        }
    }

    @Test
    void libraryFileRetirementFailureAfterCommitIsBestEffort() throws Exception {
        DriverLibraryMapper libraryMapper = mock(DriverLibraryMapper.class);
        DriverRuntimeServiceImpl service = service(libraryMapper,
                mock(DriverRegistryService.class), mock(MavenDriverResolver.class),
                mock(DriverArtifactVerifier.class));
        Path jar = driversDir.resolve("custom-driver/retirement-query-failure.jar");
        Files.createDirectories(jar.getParent());
        Files.write(jar, new byte[]{1, 2, 3});
        DriverLibrary library = library("");
        library.setPath(jar.toString());
        when(libraryMapper.selectList(any())).thenThrow(new IllegalStateException("metadata unavailable"));

        TransactionSynchronizationManager.initSynchronization();
        try {
            service.deleteLibraryFilesAfterCommit(library);
            List<TransactionSynchronization> synchronizations =
                    TransactionSynchronizationManager.getSynchronizations();
            assertEquals(1, synchronizations.size());

            synchronizations.forEach(TransactionSynchronization::afterCommit);

            assertTrue(Files.isRegularFile(jar));
        } finally {
            TransactionSynchronizationManager.clearSynchronization();
        }
    }

    @Test
    void libraryFileDeletionDoesNothingWhenTransactionRollsBack() throws Exception {
        DriverRuntimeServiceImpl service = service(mock(DriverLibraryMapper.class),
                mock(DriverRegistryService.class), mock(MavenDriverResolver.class),
                mock(DriverArtifactVerifier.class));
        Path jar = driversDir.resolve("custom-driver/keep-on-rollback.jar");
        Files.createDirectories(jar.getParent());
        Files.write(jar, new byte[]{1, 2, 3});
        DriverLibrary library = library("");
        library.setPath(jar.toString());

        TransactionSynchronizationManager.initSynchronization();
        try {
            service.deleteLibraryFilesAfterCommit(library);
            TransactionSynchronizationManager.getSynchronizations()
                    .forEach(sync -> sync.afterCompletion(TransactionSynchronization.STATUS_ROLLED_BACK));
            assertTrue(Files.isRegularFile(jar));
        } finally {
            TransactionSynchronizationManager.clearSynchronization();
        }
    }

    @Test
    void databaseUpdateFailureAfterMavenPublishDeletesTerminalAndRestoresLibraryState() throws Exception {
        DriverRegistryService registry = mock(DriverRegistryService.class);
        MavenDriverResolver resolver = mock(MavenDriverResolver.class);
        DriverArtifactVerifier verifier = mock(DriverArtifactVerifier.class);
        DriverLibraryMapper libraryMapper = mock(DriverLibraryMapper.class);
        when(registry.findCurated("custom-driver", "com.example:unreviewed:1.0.0"))
                .thenReturn(java.util.Optional.empty());
        when(resolver.resolveRelease(eq("com.example:unreviewed:1.0.0"), any(), any()))
                .thenAnswer(invocation -> {
                    Path staging = invocation.getArgument(1);
                    Path jar = staging.resolve("unreviewed.jar");
                    Files.createDirectories(staging);
                    Files.write(jar, new byte[]{1, 2, 3});
                    Gavec root = new Gavec("com.example", "unreviewed", "1.0.0", "jar", "");
                    MavenDriverResolver.ResolvedArtifact artifact = new MavenDriverResolver.ResolvedArtifact(
                            root, jar, 3, "a".repeat(64), "fixture");
                    return new MavenDriverResolver.ResolutionResult(jar, List.of(artifact), List.of());
                });
        DriverRuntimeServiceImpl service = service(libraryMapper, registry, resolver, verifier);
        when(libraryMapper.updateById(any())).thenThrow(new IllegalStateException("database failed"));
        DriverLibrary library = library("com.example:unreviewed:1.0.0");

        assertThrows(IllegalStateException.class,
                () -> service.installLibrary(descriptor(), library));

        assertEquals("missing", library.getStatus());
        assertNull(library.getPath());
        assertNull(library.getFiles());
        Path maven = driversDir.resolve("custom-driver/maven");
        if (Files.exists(maven)) {
            try (var entries = Files.list(maven)) {
                assertTrue(entries.findAny().isEmpty());
            }
        }
    }

    @Test
    void mapperFailureWithUnknownCompletionKeepsPreviousAndPossiblyCommittedGenerations() throws Exception {
        DriverRegistryService registry = mock(DriverRegistryService.class);
        MavenDriverResolver resolver = mock(MavenDriverResolver.class);
        DriverArtifactVerifier verifier = mock(DriverArtifactVerifier.class);
        DriverLibraryMapper libraryMapper = mock(DriverLibraryMapper.class);
        when(registry.findCurated("custom-driver", "com.example:unreviewed:1.0.0"))
                .thenReturn(java.util.Optional.empty());
        stubReleaseResolution(resolver);
        PlatformTransactionManager transactionManager = mock(PlatformTransactionManager.class);
        when(transactionManager.getTransaction(any())).thenReturn(new SimpleTransactionStatus());
        doAnswer(invocation -> {
            TransactionSynchronizationManager.getSynchronizations()
                    .forEach(sync -> sync.afterCompletion(TransactionSynchronization.STATUS_UNKNOWN));
            return null;
        }).when(transactionManager).rollback(any());
        DriverRuntimeServiceImpl service = service(
                libraryMapper, registry, resolver, verifier,
                new ObjectMapper(), transactionManager);
        when(libraryMapper.updateById(any()))
                .thenThrow(new IllegalStateException("database outcome unknown"));
        Path existingRoot = driversDir.resolve("custom-driver/existing/root.jar");
        Path existingDependency = driversDir.resolve("custom-driver/existing/dependency.jar");
        Files.createDirectories(existingRoot.getParent());
        Files.write(existingRoot, new byte[]{4, 5, 6});
        Files.write(existingDependency, new byte[]{7, 8, 9});
        DriverLibrary library = library("com.example:unreviewed:1.0.0");
        library.setPath(existingRoot.toString());
        library.setFiles(new ObjectMapper().writeValueAsString(List.of(
                java.util.Map.of("path", existingDependency.toString()))));

        TransactionSynchronizationManager.initSynchronization();
        try {
            assertThrows(IllegalStateException.class,
                    () -> service.installLibrary(descriptor(), library));

            assertEquals("installed", library.getStatus());
            assertTrue(Files.isRegularFile(Path.of(library.getPath())));
            assertTrue(Files.isRegularFile(existingRoot));
            assertTrue(Files.isRegularFile(existingDependency));
        } finally {
            TransactionSynchronizationManager.clearSynchronization();
        }
    }

    @Test
    void resolverIntegrityExhaustionLeavesRuntimeUninstalledAndUnpublished() {
        DriverRegistryService registry = mock(DriverRegistryService.class);
        MavenDriverResolver resolver = mock(MavenDriverResolver.class);
        DriverArtifactVerifier verifier = mock(DriverArtifactVerifier.class);
        DriverLibraryMapper libraryMapper = mock(DriverLibraryMapper.class);
        SelectionFixture fixture = selection();
        when(registry.findCurated("custom-driver", fixture.root().rootCoordinates()))
                .thenReturn(java.util.Optional.of(fixture.selection()));
        when(resolver.resolve(any(), any(), any())).thenThrow(
                new MavenDriverResolver.DriverResolutionException("所有仓库 lock-integrity 校验失败"));
        DriverRuntimeServiceImpl service = service(libraryMapper, registry, resolver, verifier);
        DriverLibrary library = library(fixture.root().rootCoordinates());

        assertThrows(BusinessException.class, () -> service.installLibrary(descriptor(), library));

        assertEquals("missing", library.getStatus());
        assertNull(library.getPath());
        assertNull(library.getFiles());
        assertFalse(Files.exists(driversDir.resolve("custom-driver/maven")));
        verifyNoInteractions(verifier, libraryMapper);
    }

    @Test
    void verifierFailurePreservesLibraryStateAndSkipsDatabaseUpdate() throws Exception {
        DriverRegistryService registry = mock(DriverRegistryService.class);
        MavenDriverResolver resolver = mock(MavenDriverResolver.class);
        DriverArtifactVerifier verifier = mock(DriverArtifactVerifier.class);
        DriverLibraryMapper libraryMapper = mock(DriverLibraryMapper.class);
        SelectionFixture fixture = selection();
        when(registry.findCurated("custom-driver", fixture.root().rootCoordinates()))
                .thenReturn(java.util.Optional.of(fixture.selection()));
        doAnswer(invocation -> {
            Path staging = invocation.getArgument(1);
            Path jar = staging.resolve("com/example/curated/1.0.0/curated-1.0.0.jar");
            Files.createDirectories(jar.getParent());
            Files.write(jar, new byte[]{1, 2, 3});
            MavenDriverResolver.ResolvedArtifact artifact = new MavenDriverResolver.ResolvedArtifact(
                    fixture.root(), jar, 3, fixture.lock().sha256(), "fixture");
            return new MavenDriverResolver.ResolutionResult(jar, List.of(artifact), List.of());
        }).when(resolver).resolve(any(), any(), any());
        doThrow(new DriverArtifactVerifier.DriverVerificationException("校验失败"))
                .when(verifier).verify(any(), any(), any(), any(), any());
        DriverRuntimeServiceImpl service = service(libraryMapper, registry, resolver, verifier);
        DriverLibrary library = library(fixture.root().rootCoordinates());

        assertThrows(BusinessException.class, () -> service.installLibrary(descriptor(), library));

        assertEquals("missing", library.getStatus());
        assertEquals("maven", library.getType());
        assertNull(library.getPath());
        assertNull(library.getFiles());
        assertFalse(Files.exists(driversDir.resolve("custom-driver/maven")));
        verifyNoInteractions(libraryMapper);
    }

    @Test
    void serializationFailureAfterPublishDeletesTerminalAndSkipsDatabaseUpdate() throws Exception {
        DriverRegistryService registry = mock(DriverRegistryService.class);
        MavenDriverResolver resolver = mock(MavenDriverResolver.class);
        DriverArtifactVerifier verifier = mock(DriverArtifactVerifier.class);
        DriverLibraryMapper libraryMapper = mock(DriverLibraryMapper.class);
        SelectionFixture fixture = selection();
        when(registry.findCurated("custom-driver", fixture.root().rootCoordinates()))
                .thenReturn(java.util.Optional.of(fixture.selection()));
        doAnswer(invocation -> {
            Path staging = invocation.getArgument(1);
            Path jar = staging.resolve("com/example/curated/1.0.0/curated-1.0.0.jar");
            Files.createDirectories(jar.getParent());
            Files.write(jar, new byte[]{1, 2, 3});
            MavenDriverResolver.ResolvedArtifact artifact = new MavenDriverResolver.ResolvedArtifact(
                    fixture.root(), jar, 3, fixture.lock().sha256(), "fixture");
            return new MavenDriverResolver.ResolutionResult(jar, List.of(artifact), List.of());
        }).when(resolver).resolve(any(), any(), any());
        ObjectMapper failingMapper = mock(ObjectMapper.class);
        AtomicBoolean observedPublishedFile = new AtomicBoolean();
        doAnswer(invocation -> {
            Path mavenDirectory = driversDir.resolve("custom-driver/maven");
            try (var walk = Files.walk(mavenDirectory)) {
                observedPublishedFile.set(walk.anyMatch(Files::isRegularFile));
            }
            throw new RuntimeException("serialization failed");
        }).when(failingMapper).writeValueAsString(any());
        DriverRuntimeServiceImpl service = service(
                libraryMapper, registry, resolver, verifier, failingMapper);
        DriverLibrary library = library(fixture.root().rootCoordinates());

        assertThrows(BusinessException.class, () -> service.installLibrary(descriptor(), library));

        assertTrue(observedPublishedFile.get());
        assertEquals("missing", library.getStatus());
        Path mavenDirectory = driversDir.resolve("custom-driver/maven");
        if (Files.exists(mavenDirectory)) {
            try (var entries = Files.list(mavenDirectory)) {
                assertTrue(entries.findAny().isEmpty());
            }
        }
        verifyNoInteractions(libraryMapper);
    }

    @Test
    void publishesFilesAndAssignsTerminalStateOnlyAfterResolverAndVerifierSucceed() throws Exception {
        DriverRegistryService registry = mock(DriverRegistryService.class);
        MavenDriverResolver resolver = mock(MavenDriverResolver.class);
        DriverArtifactVerifier verifier = mock(DriverArtifactVerifier.class);
        DriverLibraryMapper libraryMapper = mock(DriverLibraryMapper.class);
        SelectionFixture fixture = selection();
        when(registry.findCurated("custom-driver", fixture.root().rootCoordinates()))
                .thenReturn(java.util.Optional.of(fixture.selection()));
        doAnswer(invocation -> {
            Path staging = invocation.getArgument(1);
            Path jar = staging.resolve("com/example/curated/1.0.0/curated-1.0.0.jar");
            Files.createDirectories(jar.getParent());
            Files.write(jar, new byte[]{1, 2, 3});
            MavenDriverResolver.ResolvedArtifact artifact = new MavenDriverResolver.ResolvedArtifact(
                    fixture.root(), jar, 3, fixture.lock().sha256(), "fixture");
            return new MavenDriverResolver.ResolutionResult(jar, List.of(artifact), List.of());
        }).when(resolver).resolve(any(), any(), any());
        DriverRuntimeServiceImpl service = service(libraryMapper, registry, resolver, verifier);
        DriverLibrary library = library(fixture.root().rootCoordinates());

        DriverLibrary installed = service.installLibrary(descriptor(), library);

        assertEquals("installed", installed.getStatus());
        assertEquals("maven", installed.getType());
        assertTrue(Files.isRegularFile(Path.of(installed.getPath())));
        assertTrue(installed.getPath().contains("curated-set-"));
        verify(verifier).verify(any(), any(), any(), any(), eq("jdbc:registry:hermetic"));
        verify(libraryMapper).updateById(library);
    }

    private void stubReleaseResolution(MavenDriverResolver resolver) throws Exception {
        when(resolver.resolveRelease(eq("com.example:unreviewed:1.0.0"), any(), any()))
                .thenAnswer(invocation -> {
                    Path staging = invocation.getArgument(1);
                    Path jar = staging.resolve("com/example/unreviewed/1.0.0/unreviewed-1.0.0.jar");
                    Files.createDirectories(jar.getParent());
                    Files.write(jar, new byte[]{1, 2, 3});
                    Gavec root = new Gavec("com.example", "unreviewed", "1.0.0", "jar", "");
                    MavenDriverResolver.ResolvedArtifact artifact = new MavenDriverResolver.ResolvedArtifact(
                            root, jar, 3, "a".repeat(64), "fixture");
                    return new MavenDriverResolver.ResolutionResult(jar, List.of(artifact), List.of(), 3L);
                });
    }

    private DriverRuntimeServiceImpl service(DriverLibraryMapper libraryMapper,
                                             DriverRegistryService registry,
                                             MavenDriverResolver resolver,
                                             DriverArtifactVerifier verifier) {
        return service(libraryMapper, registry, resolver, verifier, new ObjectMapper());
    }

    private DriverRuntimeServiceImpl service(DriverLibraryMapper libraryMapper,
                                             DriverRegistryService registry,
                                             MavenDriverResolver resolver,
                                             DriverArtifactVerifier verifier,
                                             ObjectMapper objectMapper) {
        return service(libraryMapper, registry, resolver, verifier, objectMapper,
                transactionManager());
    }

    private DriverRuntimeServiceImpl service(DriverLibraryMapper libraryMapper,
                                             DriverRegistryService registry,
                                             MavenDriverResolver resolver,
                                             DriverArtifactVerifier verifier,
                                             ObjectMapper objectMapper,
                                             PlatformTransactionManager transactionManager) {
        when(libraryMapper.updateById(any())).thenReturn(1);
        DriverClassLoaderRegistry classLoaders = new DriverClassLoaderRegistry();
        DriverLifecycleCoordinator coordinator = new DriverLifecycleCoordinator(
                mock(DataSourceMapper.class), registry, classLoaders, new SqlExecutionRegistry());
        DriverRuntimeServiceImpl service = new DriverRuntimeServiceImpl(
                mock(DriverDescriptorMapper.class), libraryMapper, objectMapper,
                registry, resolver, verifier, coordinator, classLoaders,
                transactionManager);
        ReflectionTestUtils.setField(service, "driversDir", driversDir.toString());
        return service;
    }

    private PlatformTransactionManager transactionManager() {
        return new DataSourceTransactionManager(new DriverManagerDataSource(
                "jdbc:h2:mem:driver-runtime-service;DB_CLOSE_DELAY=-1", "sa", ""));
    }

    private DriverDescriptor descriptor() {
        DriverDescriptor descriptor = new DriverDescriptor();
        descriptor.setId(7L);
        descriptor.setDriverKey("custom-driver");
        descriptor.setDriverClass("fixture.Driver");
        descriptor.setSampleUrl("jdbc:fixture:test");
        return descriptor;
    }

    private DriverLibrary library(String coordinates) {
        DriverLibrary library = new DriverLibrary();
        library.setId(11L);
        library.setDriverId(7L);
        library.setName("curated");
        library.setType("maven");
        library.setStatus("missing");
        library.setMavenCoords(coordinates);
        return library;
    }

    private Path compileDriverJar(String className) throws Exception {
        int separator = className.lastIndexOf('.');
        String packageName = className.substring(0, separator);
        String simpleName = className.substring(separator + 1);
        Path sourceDir = driversDir.resolve("fixture-source");
        Path classesDir = driversDir.resolve("fixture-classes");
        Path source = sourceDir.resolve(packageName.replace('.', '/')).resolve(simpleName + ".java");
        Files.createDirectories(source.getParent());
        Files.createDirectories(classesDir);
        Files.writeString(source, """
                package %s;
                public class %s implements java.sql.Driver {
                    public java.sql.Connection connect(String url, java.util.Properties info) { return null; }
                    public boolean acceptsURL(String url) { return false; }
                    public java.sql.DriverPropertyInfo[] getPropertyInfo(String url, java.util.Properties info) {
                        return new java.sql.DriverPropertyInfo[0];
                    }
                    public int getMajorVersion() { return 1; }
                    public int getMinorVersion() { return 0; }
                    public boolean jdbcCompliant() { return false; }
                    public java.util.logging.Logger getParentLogger() {
                        return java.util.logging.Logger.getGlobal();
                    }
                }
                """.formatted(packageName, simpleName), StandardCharsets.UTF_8);
        int result = ToolProvider.getSystemJavaCompiler().run(
                null, null, null, "-d", classesDir.toString(), source.toString());
        if (result != 0) {
            throw new IllegalStateException("fixture javac failed: " + result);
        }
        Path jar = driversDir.resolve("shadow-driver.jar");
        try (JarOutputStream output = new JarOutputStream(Files.newOutputStream(jar));
             var files = Files.walk(classesDir)) {
            for (Path file : files.filter(Files::isRegularFile).toList()) {
                output.putNextEntry(new JarEntry(
                        classesDir.relativize(file).toString().replace('\\', '/')));
                Files.copy(file, output);
                output.closeEntry();
            }
        }
        return jar;
    }

    private SelectionFixture selection() {
        Gavec root = new Gavec("com.example", "curated", "1.0.0", "jar", "");
        CuratedLicenseReview review = new CuratedLicenseReview("MIT", "APPROVED", true,
                List.of("https://licenses.example.invalid/curated"));
        LockedArtifact lock = new LockedArtifact(root, 3, "0".repeat(64),
                "https://repo.maven.apache.org/maven2/com/example/curated/1.0.0/curated-1.0.0.jar", review);
        ArtifactSet set = new ArtifactSet("curated-set", true, root, List.of(lock));
        RegistryDriver driver = new RegistryDriver("custom-driver", "Custom", "CNB_CURATED", "JDBC",
                "jdbc:registry:hermetic", List.of("fixture.Driver"), "fixture.Driver",
                List.of("CUSTOM_DRIVER"), List.of(), List.of(), List.of(set));
        return new SelectionFixture(root, lock, new DriverRegistryService.CuratedSelection(driver, set));
    }

    private record SelectionFixture(Gavec root, LockedArtifact lock,
                                    DriverRegistryService.CuratedSelection selection) {
    }
}
