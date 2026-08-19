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
import com.magicsqlai.dto.DriverDownloadTelemetry;
import com.magicsqlai.entity.DriverDescriptor;
import com.magicsqlai.entity.DriverLibrary;
import com.magicsqlai.mapper.DataSourceMapper;
import com.magicsqlai.mapper.DriverDescriptorMapper;
import com.magicsqlai.mapper.DriverLibraryMapper;
import com.magicsqlai.service.DriverDownloadTaskProgressListener;
import com.magicsqlai.service.SqlExecutionRegistry;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;
import org.springframework.jdbc.datasource.DataSourceTransactionManager;
import org.springframework.jdbc.datasource.DriverManagerDataSource;
import org.springframework.test.util.ReflectionTestUtils;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.support.TransactionSynchronizationManager;

import java.io.InputStream;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.List;
import java.util.concurrent.CopyOnWriteArrayList;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.function.Supplier;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.doThrow;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.spy;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.verifyNoInteractions;
import static org.mockito.Mockito.when;

class DriverRuntimeDownloadTaskTest {

    @TempDir
    Path driversDir;

    @Test
    void requiredDependencyFailureNeverMarksLibraryInstalled() {
        DriverRegistryService registry = mock(DriverRegistryService.class);
        MavenDriverResolver resolver = mock(MavenDriverResolver.class);
        DriverArtifactVerifier verifier = mock(DriverArtifactVerifier.class);
        DriverLibraryMapper libraryMapper = mock(DriverLibraryMapper.class);
        Fixture fixture = fixture();
        when(registry.findCurated("task-driver", fixture.root().rootCoordinates()))
                .thenReturn(java.util.Optional.of(fixture.selection()));
        doThrow(new MavenDriverResolver.DriverResolutionException("必要依赖解析失败"))
                .when(resolver).resolve(any(), any(), any());
        DriverRuntimeServiceImpl service = service(libraryMapper, registry, resolver, verifier);
        DriverLibrary library = library(fixture.root().rootCoordinates());
        List<String> stages = new CopyOnWriteArrayList<>();

        assertThrows(BusinessException.class,
                () -> service.installLibraryForTask(descriptor(), library, listener(stages, false)));

        assertEquals("missing", library.getStatus());
        assertTrue(stages.contains("RESOLVING"));
        verifyNoInteractions(verifier, libraryMapper);
    }

    @Test
    void uncuratedTaskUsesReleaseResolverAndDoesNotClaimLockedExpectations() throws Exception {
        DriverRegistryService registry = mock(DriverRegistryService.class);
        MavenDriverResolver resolver = mock(MavenDriverResolver.class);
        DriverArtifactVerifier verifier = mock(DriverArtifactVerifier.class);
        DriverLibraryMapper libraryMapper = mock(DriverLibraryMapper.class);
        when(registry.findCurated("task-driver", "com.example:legacy:1.0.0"))
                .thenReturn(java.util.Optional.empty());
        when(resolver.resolveRelease(eq("com.example:legacy:1.0.0"), any(), any())).thenAnswer(invocation -> {
            Path staging = invocation.getArgument(1);
            Path jar = staging.resolve("legacy.jar");
            Files.createDirectories(staging);
            Files.write(jar, new byte[]{1, 2, 3});
            Gavec root = new Gavec("com.example", "legacy", "1.0.0", "jar", "");
            MavenDriverResolver.ResolvedArtifact artifact = new MavenDriverResolver.ResolvedArtifact(
                    root, jar, 3, "a".repeat(64), "https://repo.example.invalid");
            return new MavenDriverResolver.ResolutionResult(jar, List.of(artifact), List.of(), 3L);
        });
        DriverRuntimeServiceImpl service = service(libraryMapper, registry, resolver, verifier);
        List<DriverDownloadTelemetry> telemetry = new CopyOnWriteArrayList<>();
        DriverLibrary library = library("com.example:legacy:1.0.0");

        service.installLibraryForTask(descriptor(), library, telemetryListener(telemetry));

        assertEquals(List.of(
                        DriverDownloadTelemetry.VerificationStatus.IN_PROGRESS,
                        DriverDownloadTelemetry.VerificationStatus.PASSED),
                telemetry.stream().map(DriverDownloadTelemetry::verification).toList());
        assertTrue(telemetry.stream().allMatch(snapshot -> snapshot.expectedBytes() == null));
        assertTrue(telemetry.stream().allMatch(snapshot -> snapshot.expectedSha256() == null));
        verify(resolver).resolveRelease(eq("com.example:legacy:1.0.0"), any(), any());
        verify(verifier).verifyRelease(any(), any(), eq("fixture.Driver"), eq("jdbc:fixture:test"));
        verify(libraryMapper).updateById(library);
    }

    @Test
    void cancellationBeforeResolutionPreservesMissingState() {
        DriverRegistryService registry = mock(DriverRegistryService.class);
        MavenDriverResolver resolver = mock(MavenDriverResolver.class);
        DriverArtifactVerifier verifier = mock(DriverArtifactVerifier.class);
        DriverLibraryMapper libraryMapper = mock(DriverLibraryMapper.class);
        DriverRuntimeServiceImpl service = service(libraryMapper, registry, resolver, verifier);
        DriverLibrary library = library("com.example:curated:1.0.0");

        assertThrows(java.util.concurrent.CancellationException.class,
                () -> service.installLibraryForTask(descriptor(), library, listener(new CopyOnWriteArrayList<>(), true)));

        assertEquals("missing", library.getStatus());
        verifyNoInteractions(registry, resolver, verifier, libraryMapper);
    }

    @Test
    void curatedVerificationFailureEmitsSanitizedRealTelemetry() throws Exception {
        DriverRegistryService registry = mock(DriverRegistryService.class);
        MavenDriverResolver resolver = mock(MavenDriverResolver.class);
        DriverArtifactVerifier verifier = mock(DriverArtifactVerifier.class);
        DriverLibraryMapper libraryMapper = mock(DriverLibraryMapper.class);
        Fixture fixture = fixture();
        when(registry.findCurated("task-driver", fixture.root().rootCoordinates()))
                .thenReturn(java.util.Optional.of(fixture.selection()));
        when(resolver.resolve(any(), any(), any())).thenAnswer(invocation -> {
            Path staging = invocation.getArgument(1);
            Path jar = staging.resolve("curated.jar");
            Files.createDirectories(staging);
            Files.write(jar, new byte[]{1, 2, 3});
            MavenDriverResolver.ResolvedArtifact artifact = new MavenDriverResolver.ResolvedArtifact(
                    fixture.root(), jar, 3, "a".repeat(64),
                    "https://user:test-fixture-source@repo.example.invalid/maven?token=test-fixture-source");
            MavenDriverResolver.RepositoryAttempt attempt = new MavenDriverResolver.RepositoryAttempt(
                    "cnb-curated", "https://user:test-fixture-attempt@repo.example.invalid/path?token=test-fixture-attempt",
                    "transient", 17, false,
                    "token=test-fixture-attempt C:\\test-fixture\\driver.jar");
            return new MavenDriverResolver.ResolutionResult(jar, List.of(artifact), List.of(attempt), 23L);
        });
        doThrow(new IllegalStateException(
                "password=test-fixture-verify C:\\test-fixture\\driver.jar "
                        + "https://user:test-fixture-verify@repo.example.invalid/path?token=test-fixture-verify"))
                .when(verifier).verify(any(), any(), any(), any(), any());
        DriverRuntimeServiceImpl service = service(libraryMapper, registry, resolver, verifier);
        List<DriverDownloadTelemetry> telemetry = new CopyOnWriteArrayList<>();
        DriverLibrary library = library(fixture.root().rootCoordinates());

        assertThrows(BusinessException.class, () -> service.installLibraryForTask(
                descriptor(), library, telemetryListener(telemetry)));

        assertEquals(List.of(
                        DriverDownloadTelemetry.VerificationStatus.IN_PROGRESS,
                        DriverDownloadTelemetry.VerificationStatus.FAILED),
                telemetry.stream().map(DriverDownloadTelemetry::verification).toList());
        DriverDownloadTelemetry failed = telemetry.get(telemetry.size() - 1);
        assertEquals(3L, failed.expectedBytes());
        assertEquals(23L, failed.transferredBytes());
        assertEquals("0".repeat(64), failed.expectedSha256().get(fixture.root().canonical()));
        assertEquals("a".repeat(64), failed.actualSha256().get(fixture.root().canonical()));
        assertEquals("https://repo.example.invalid", failed.actualSource());
        assertEquals("https://repo.example.invalid", failed.repositoryAttempts().get(0).origin());
        assertFalse(failed.message().contains("test-fixture-verify"));
        assertFalse(failed.message().contains("C:\\test-fixture"));
        assertFalse(failed.repositoryAttempts().get(0).message().contains("test-fixture-attempt"));
        assertEquals("missing", library.getStatus());
        verifyNoInteractions(libraryMapper);
    }

    @Test
    void curatedVerificationSuccessEmitsPassedBeforeRegistration() throws Exception {
        DriverRegistryService registry = mock(DriverRegistryService.class);
        MavenDriverResolver resolver = mock(MavenDriverResolver.class);
        DriverArtifactVerifier verifier = mock(DriverArtifactVerifier.class);
        DriverLibraryMapper libraryMapper = mock(DriverLibraryMapper.class);
        Fixture fixture = fixture();
        when(registry.findCurated("task-driver", fixture.root().rootCoordinates()))
                .thenReturn(java.util.Optional.of(fixture.selection()));
        when(resolver.resolve(any(), any(), any())).thenAnswer(invocation -> {
            Path staging = invocation.getArgument(1);
            Path jar = staging.resolve("curated.jar");
            Files.createDirectories(staging);
            Files.write(jar, new byte[]{1, 2, 3});
            MavenDriverResolver.ResolvedArtifact artifact = new MavenDriverResolver.ResolvedArtifact(
                    fixture.root(), jar, 3, "a".repeat(64), "https://repo.example.invalid");
            return new MavenDriverResolver.ResolutionResult(jar, List.of(artifact), List.of(), 3L);
        });
        DriverRuntimeServiceImpl service = service(libraryMapper, registry, resolver, verifier);
        List<DriverDownloadTelemetry> telemetry = new CopyOnWriteArrayList<>();
        DriverLibrary library = library(fixture.root().rootCoordinates());

        service.installLibraryForTask(descriptor(), library, telemetryListener(telemetry));

        assertEquals(List.of(
                        DriverDownloadTelemetry.VerificationStatus.IN_PROGRESS,
                        DriverDownloadTelemetry.VerificationStatus.PASSED),
                telemetry.stream().map(DriverDownloadTelemetry::verification).toList());
        assertEquals("installed", library.getStatus());
        verify(libraryMapper).updateById(library);
    }

    @Test
    void asyncTaskPersistsInstalledLibraryInsideRealTransaction() throws Exception {
        DriverRegistryService registry = mock(DriverRegistryService.class);
        DriverLibraryMapper libraryMapper = mock(DriverLibraryMapper.class);
        AtomicBoolean updateObservedTransaction = new AtomicBoolean();
        when(libraryMapper.updateById(any())).thenAnswer(invocation -> {
            updateObservedTransaction.set(TransactionSynchronizationManager.isActualTransactionActive());
            return 1;
        });
        DriverRuntimeServiceImpl service = service(
                libraryMapper, registry, mock(MavenDriverResolver.class), mock(DriverArtifactVerifier.class));
        when(libraryMapper.updateById(any())).thenAnswer(invocation -> {
            updateObservedTransaction.set(TransactionSynchronizationManager.isActualTransactionActive());
            return 1;
        });
        Path jar = driversDir.resolve("transaction-driver.jar");
        Files.write(jar, new byte[]{1, 2, 3});
        DriverLibrary library = library("");
        library.setType("jar");
        library.setPath(jar.toString());

        service.installLibraryForTask(
                descriptor(), library, listener(new CopyOnWriteArrayList<>(), false));

        assertTrue(updateObservedTransaction.get(), "library update must run inside a real transaction");
    }

    @Test
    @SuppressWarnings("unchecked")
    void mavenTerminalIsNotPublishedBeforeLifecycleInUseCheck() throws Exception {
        DriverRegistryService registry = mock(DriverRegistryService.class);
        MavenDriverResolver resolver = mock(MavenDriverResolver.class);
        DriverArtifactVerifier verifier = mock(DriverArtifactVerifier.class);
        DriverLibraryMapper libraryMapper = mock(DriverLibraryMapper.class);
        when(libraryMapper.updateById(any())).thenReturn(1);
        when(registry.findCurated(eq("task-driver"), any())).thenReturn(java.util.Optional.empty());
        when(resolver.resolveRelease(eq("com.example:legacy:1.0.0"), any(), any())).thenAnswer(invocation -> {
            Path staging = invocation.getArgument(1);
            Path jar = staging.resolve("legacy.jar");
            Files.createDirectories(staging);
            Files.write(jar, new byte[]{1, 2, 3});
            Gavec root = new Gavec("com.example", "legacy", "1.0.0", "jar", "");
            MavenDriverResolver.ResolvedArtifact artifact = new MavenDriverResolver.ResolvedArtifact(
                    root, jar, 3, "a".repeat(64), "https://repo.example.invalid");
            return new MavenDriverResolver.ResolutionResult(jar, List.of(artifact), List.of(), 3L);
        });
        DriverLifecycleCoordinator coordinator = mock(DriverLifecycleCoordinator.class);
        AtomicBoolean terminalVisibleBeforeLifecycleCheck = new AtomicBoolean();
        when(coordinator.execute(eq("task-driver"), any(Supplier.class))).thenAnswer(invocation -> {
            Path mavenDir = driversDir.resolve("task-driver/maven");
            if (Files.isDirectory(mavenDir)) {
                try (var entries = Files.list(mavenDir)) {
                    terminalVisibleBeforeLifecycleCheck.set(entries.findAny().isPresent());
                }
            }
            Supplier<DriverLibrary> mutation = invocation.getArgument(1);
            return mutation.get();
        });
        DriverClassLoaderRegistry classLoaders = new DriverClassLoaderRegistry();
        DriverRuntimeServiceImpl service = new DriverRuntimeServiceImpl(
                mock(DriverDescriptorMapper.class), libraryMapper, new ObjectMapper(), registry,
                resolver, verifier, coordinator, classLoaders, transactionManager());
        ReflectionTestUtils.setField(service, "driversDir", driversDir.toString());
        DriverLibrary library = library("com.example:legacy:1.0.0");

        service.installLibraryForTask(
                descriptor(), library, listener(new CopyOnWriteArrayList<>(), false));

        assertFalse(terminalVisibleBeforeLifecycleCheck.get(),
                "terminal generation must publish only after lifecycle in-use validation");
    }

    @Test
    void publishesMavenLibraryWhenAResolvedJarHandleRemainsOpen() throws Exception {
        DriverRegistryService registry = mock(DriverRegistryService.class);
        MavenDriverResolver resolver = mock(MavenDriverResolver.class);
        DriverArtifactVerifier verifier = mock(DriverArtifactVerifier.class);
        DriverLibraryMapper libraryMapper = mock(DriverLibraryMapper.class);
        when(libraryMapper.updateById(any())).thenReturn(1);
        when(registry.findCurated(eq("task-driver"), any())).thenReturn(java.util.Optional.empty());

        InputStream[] heldHandle = new InputStream[1];
        when(resolver.resolveRelease(eq("com.example:legacy:1.0.0"), any(), any())).thenAnswer(invocation -> {
            Path staging = invocation.getArgument(1);
            Path jar = staging.resolve("deep/nested/legacy.jar");
            Files.createDirectories(jar.getParent());
            Files.write(jar, new byte[]{1, 2, 3});
            heldHandle[0] = Files.newInputStream(jar);
            Gavec root = new Gavec("com.example", "legacy", "1.0.0", "jar", "");
            MavenDriverResolver.ResolvedArtifact artifact = new MavenDriverResolver.ResolvedArtifact(
                    root, jar, 3, "a".repeat(64), "https://repo.example.invalid");
            return new MavenDriverResolver.ResolutionResult(jar, List.of(artifact), List.of(), 3L);
        });
        DriverRuntimeServiceImpl service = service(libraryMapper, registry, resolver, verifier);
        DriverLibrary library = library("com.example:legacy:1.0.0");

        try {
            DriverLibrary installed = service.installLibraryForTask(
                    descriptor(), library, listener(new CopyOnWriteArrayList<>(), false));

            assertEquals("installed", installed.getStatus());
            assertTrue(Files.isRegularFile(Path.of(installed.getPath())));
            assertFalse(installed.getPath().contains(".staging"));
        } finally {
            if (heldHandle[0] != null) {
                heldHandle[0].close();
            }
        }
    }

    @Test
    @SuppressWarnings("unchecked")
    void successfulAsyncTaskRegistrationUsesLifecycleCoordinator() throws Exception {
        DriverRegistryService registry = mock(DriverRegistryService.class);
        DataSourceMapper dataSourceMapper = mock(DataSourceMapper.class);
        when(dataSourceMapper.selectByDriverKey("task-driver")).thenReturn(List.of());
        DriverClassLoaderRegistry classLoaders = new DriverClassLoaderRegistry();
        DriverLifecycleCoordinator coordinator = spy(new DriverLifecycleCoordinator(
                dataSourceMapper, registry, classLoaders, new SqlExecutionRegistry()));
        DriverLibraryMapper libraryMapper = mock(DriverLibraryMapper.class);
        when(libraryMapper.updateById(any())).thenReturn(1);
        DriverRuntimeServiceImpl service = new DriverRuntimeServiceImpl(
                mock(DriverDescriptorMapper.class), libraryMapper, new ObjectMapper(), registry,
                mock(MavenDriverResolver.class), mock(DriverArtifactVerifier.class),
                coordinator, classLoaders, transactionManager());
        ReflectionTestUtils.setField(service, "driversDir", driversDir.toString());
        Path jar = driversDir.resolve("task-driver.jar");
        Files.write(jar, new byte[]{1, 2, 3});
        DriverLibrary library = library("");
        library.setType("jar");
        library.setPath(jar.toString());

        DriverLibrary installed = service.installLibraryForTask(
                descriptor(), library, listener(new CopyOnWriteArrayList<>(), false));

        assertEquals("installed", installed.getStatus());
        verify(coordinator).execute(eq("task-driver"), any(Supplier.class));
        verify(libraryMapper).updateById(library);
    }

    private PlatformTransactionManager transactionManager() {
        return new DataSourceTransactionManager(new DriverManagerDataSource(
                "jdbc:h2:mem:driver-runtime-task;DB_CLOSE_DELAY=-1", "sa", ""));
    }

    private DriverRuntimeServiceImpl service(DriverLibraryMapper libraryMapper,
                                             DriverRegistryService registry,
                                             MavenDriverResolver resolver,
                                             DriverArtifactVerifier verifier) {
        when(libraryMapper.updateById(any())).thenReturn(1);
        DriverClassLoaderRegistry classLoaders = new DriverClassLoaderRegistry();
        DriverLifecycleCoordinator coordinator = new DriverLifecycleCoordinator(
                mock(DataSourceMapper.class), registry, classLoaders, new SqlExecutionRegistry());
        DriverRuntimeServiceImpl service = new DriverRuntimeServiceImpl(
                mock(DriverDescriptorMapper.class), libraryMapper, new ObjectMapper(),
                registry, resolver, verifier, coordinator, classLoaders, transactionManager());
        ReflectionTestUtils.setField(service, "driversDir", driversDir.toString());
        return service;
    }

    private DriverDescriptor descriptor() {
        DriverDescriptor descriptor = new DriverDescriptor();
        descriptor.setId(7L);
        descriptor.setDriverKey("task-driver");
        descriptor.setDriverClass("fixture.Driver");
        descriptor.setSampleUrl("jdbc:fixture:test");
        return descriptor;
    }

    private DriverLibrary library(String coordinates) {
        DriverLibrary library = new DriverLibrary();
        library.setId(11L);
        library.setDriverId(7L);
        library.setName("task-driver");
        library.setType("maven");
        library.setStatus("missing");
        library.setMavenCoords(coordinates);
        return library;
    }

    private DriverDownloadTaskProgressListener listener(List<String> stages, boolean canceled) {
        AtomicBoolean state = new AtomicBoolean(canceled);
        return new DriverDownloadTaskProgressListener() {
            @Override
            public void onStage(String stage, String message, boolean cancelable, Long completedUnits, Long totalUnits) {
                stages.add(stage);
            }

            @Override
            public boolean isCancellationRequested() {
                return state.get();
            }
        };
    }

    private DriverDownloadTaskProgressListener telemetryListener(List<DriverDownloadTelemetry> telemetry) {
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
            public void onTelemetry(DriverDownloadTelemetry snapshot) {
                telemetry.add(snapshot);
            }
        };
    }

    private Fixture fixture() {
        Gavec root = new Gavec("com.example", "curated", "1.0.0", "jar", "");
        CuratedLicenseReview review = new CuratedLicenseReview("MIT", "APPROVED", true,
                List.of("https://licenses.example.invalid/curated"));
        LockedArtifact lock = new LockedArtifact(root, 3, "0".repeat(64),
                "https://repo.maven.apache.org/maven2/com/example/curated/1.0.0/curated-1.0.0.jar", review);
        ArtifactSet set = new ArtifactSet("curated-set", true, root, List.of(lock));
        RegistryDriver driver = new RegistryDriver("task-driver", "Task", "CNB_CURATED", "JDBC",
                "jdbc:task:hermetic", List.of("fixture.Driver"), "fixture.Driver",
                List.of("TASK_DRIVER"), List.of(), List.of(), List.of(set));
        return new Fixture(root, new DriverRegistryService.CuratedSelection(driver, set));
    }

    private record Fixture(Gavec root, DriverRegistryService.CuratedSelection selection) {
    }
}
