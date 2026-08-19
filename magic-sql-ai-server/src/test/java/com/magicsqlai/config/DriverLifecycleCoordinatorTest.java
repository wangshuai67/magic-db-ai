package com.magicsqlai.config;

import com.alibaba.druid.pool.DruidDataSource;
import com.magicsqlai.common.BusinessException;
import com.magicsqlai.common.DriverInUseException;
import com.magicsqlai.driver.registry.DriverRegistryService;
import com.magicsqlai.driver.registry.RegistryDriver;
import com.magicsqlai.entity.DataSource;
import com.magicsqlai.mapper.DataSourceMapper;
import com.magicsqlai.service.SqlExecutionRegistry;
import com.magicsqlai.service.impl.DriverClassLoaderRegistry;
import com.magicsqlai.service.impl.DriverLifecycleCoordinator;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;
import org.springframework.jdbc.datasource.DataSourceTransactionManager;
import org.springframework.jdbc.datasource.DriverManagerDataSource;
import org.springframework.transaction.support.TransactionSynchronization;
import org.springframework.transaction.support.TransactionSynchronizationManager;
import org.springframework.transaction.support.TransactionTemplate;

import java.net.URLClassLoader;
import java.nio.file.Files;
import java.nio.file.Path;
import java.sql.SQLException;
import java.util.ArrayList;
import java.util.List;
import java.util.Optional;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.jar.JarEntry;
import java.util.jar.JarOutputStream;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.verifyNoInteractions;
import static org.mockito.Mockito.when;

class DriverLifecycleCoordinatorTest {

    @TempDir
    Path tempDir;

    @AfterEach
    void cleanup() {
        DynamicDataSource.resetDriverLifecycleForTest();
    }

    @Test
    void activeConnectionRejectsWithoutClosingPoolLoaderOrMutation() throws Exception {
        List<String> events = new ArrayList<>();
        RecordingPool pool = new RecordingPool(1);
        DynamicDataSource.registerPoolForTest("1:demo", "custom-driver", pool);
        DynamicDataSource.poolCloseObserver = ignored -> events.add("pool");
        DataSourceMapper mapper = mapperWith(source(1L, "生产库"));
        DriverRegistryService registry = manualRegistry();
        RecordingLoaderRegistry loaders = new RecordingLoaderRegistry(events);
        URLClassLoader oldLoader = loaders.getOrCreate("custom-driver",
                () -> new URLClassLoader(new java.net.URL[0], getClass().getClassLoader()));
        AtomicBoolean mutated = new AtomicBoolean();
        DriverLifecycleCoordinator coordinator = coordinator(mapper, registry, loaders, new SqlExecutionRegistry());

        DriverInUseException error = org.junit.jupiter.api.Assertions.assertThrows(
                DriverInUseException.class,
                () -> coordinator.execute("custom-driver", () -> mutated.set(true)));

        assertThat(error.getErrorCode()).isEqualTo("DRIVER_IN_USE");
        assertThat(error.getDetails()).singleElement().satisfies(detail -> {
            assertThat(detail.dataSourceId()).isEqualTo(1L);
            assertThat(detail.name()).isEqualTo("生产库");
            assertThat(detail.activeConnections()).isEqualTo(1);
            assertThat(detail.activeExecutions()).isZero();
        });
        assertThat(events).isEmpty();
        assertThat(pool.closed).isFalse();
        assertThat(mutated).isFalse();
        assertThat(loaders.getOrCreate("custom-driver", () -> null)).isSameAs(oldLoader);
    }

    @Test
    void legacyBlankDriverKeyPoolUsesDbTypeGateAndBlocksMutationWhenActive() throws Exception {
        RecordingPool pool = new RecordingPool(1);
        DynamicDataSource.registerPoolForTest("7:demo", "custom-driver", pool);
        DataSource legacy = source(7L, "旧连接");
        legacy.setDriverKey(null);
        legacy.setDbType("CUSTOM_DRIVER");
        DataSourceMapper mapper = mock(DataSourceMapper.class);
        when(mapper.backfillLegacyDriverKey("custom-driver", "CUSTOM_DRIVER")).thenReturn(1);
        when(mapper.selectByDriverKey("custom-driver")).thenReturn(List.of(legacy));
        DriverLifecycleCoordinator coordinator = coordinator(
                mapper, manualRegistry(), new DriverClassLoaderRegistry(), new SqlExecutionRegistry());

        DriverInUseException error = org.junit.jupiter.api.Assertions.assertThrows(
                DriverInUseException.class,
                () -> coordinator.execute("custom-driver", () -> { }));

        assertThat(error.getDetails()).singleElement().satisfies(detail -> {
            assertThat(detail.dataSourceId()).isEqualTo(7L);
            assertThat(detail.activeConnections()).isEqualTo(1);
        });
        assertThat(pool.closed).isFalse();
        verify(mapper).backfillLegacyDriverKey("custom-driver", "CUSTOM_DRIVER");
    }

    @Test
    void legacyBlankDriverKeyConfigUsesEffectiveDbTypeGate() throws Exception {
        try (DynamicDataSource.DriverDrain ignored = DynamicDataSource.beginDriverDrain("h2")) {
            DataSource legacy = source(8L, "旧 H2");
            legacy.setDriverKey(" ");
            legacy.setDbType("H2");
            legacy.setDriverClass("org.h2.Driver");
            legacy.setUrl("jdbc:h2:mem:legacy-drain");

            assertThatThrownBy(() -> DynamicDataSource.getDataSource(legacy))
                    .isInstanceOf(SQLException.class)
                    .hasMessageContaining("正在切换");
        }
    }

    @Test
    void legacyBlankDriverKeyActiveSqlUsesBackfilledBindingAndBlocksMutation() {
        DataSource legacy = source(9L, "旧执行连接");
        legacy.setDriverKey(" ");
        legacy.setDbType("CUSTOM_DRIVER");
        DataSourceMapper mapper = mock(DataSourceMapper.class);
        when(mapper.backfillLegacyDriverKey("custom-driver", "CUSTOM_DRIVER")).thenReturn(1);
        when(mapper.selectByDriverKey("custom-driver")).thenReturn(List.of(legacy));
        SqlExecutionRegistry executions = new SqlExecutionRegistry();
        SqlExecutionRegistry.Registration registration = executions.register(
                "legacy-active-execution", 9L, "demo");
        DriverLifecycleCoordinator coordinator = coordinator(
                mapper, manualRegistry(), new DriverClassLoaderRegistry(), executions);

        try {
            DriverInUseException error = org.junit.jupiter.api.Assertions.assertThrows(
                    DriverInUseException.class,
                    () -> coordinator.execute("custom-driver", () -> { }));

            assertThat(error.getDetails()).singleElement().satisfies(detail -> {
                assertThat(detail.dataSourceId()).isEqualTo(9L);
                assertThat(detail.activeConnections()).isZero();
                assertThat(detail.activeExecutions()).isEqualTo(1);
            });
            verify(mapper).backfillLegacyDriverKey("custom-driver", "CUSTOM_DRIVER");
        } finally {
            registration.close();
        }
    }

    @Test
    void descriptorKeyDoesNotDrainDifferentDbTypeFallback() throws Exception {
        RecordingPool pool = new RecordingPool(1);
        DynamicDataSource.registerPoolForTest("10:demo", "kwdb", pool);
        DataSource source = source(10L, "错配连接");
        source.setDriverKey("custom-driver");
        source.setDbType("KWDB");
        DataSourceMapper mapper = mock(DataSourceMapper.class);
        when(mapper.selectByDriverKey("custom-driver")).thenReturn(List.of(source));
        AtomicBoolean mutated = new AtomicBoolean();
        DriverLifecycleCoordinator coordinator = coordinator(
                mapper, manualRegistry(), new DriverClassLoaderRegistry(), new SqlExecutionRegistry());

        coordinator.execute("custom-driver", () -> mutated.set(true));

        assertThat(mutated).isTrue();
        assertThat(pool.closed).isFalse();
        try (DynamicDataSource.DriverDrain drain = DynamicDataSource.beginDriverDrain("kwdb")) {
            assertThat(drain.activeConnections(10L)).isEqualTo(1);
        }
    }

    @Test
    void activeSqlRejectsWithoutExposingExecutionOrSqlText() {
        List<String> events = new ArrayList<>();
        RecordingPool pool = new RecordingPool(0);
        DynamicDataSource.registerPoolForTest("2:demo", "custom-driver", pool);
        DynamicDataSource.poolCloseObserver = ignored -> events.add("pool");
        SqlExecutionRegistry executions = new SqlExecutionRegistry();
        SqlExecutionRegistry.Registration registration = executions.register("secret-execution", 2L, "demo");
        DriverLifecycleCoordinator coordinator = coordinator(
                mapperWith(source(2L, "分析库")), manualRegistry(),
                new RecordingLoaderRegistry(events), executions);

        try {
            DriverInUseException error = org.junit.jupiter.api.Assertions.assertThrows(
                    DriverInUseException.class,
                    () -> coordinator.execute("custom-driver", () -> { }));
            assertThat(error.getDetails()).singleElement().satisfies(detail -> {
                assertThat(detail.activeConnections()).isZero();
                assertThat(detail.activeExecutions()).isEqualTo(1);
            });
            assertThat(error.toString()).doesNotContain("secret-execution").doesNotContain("SELECT");
            assertThat(events).isEmpty();
            assertThat(pool.closed).isFalse();
        } finally {
            registration.close();
        }
    }

    @Test
    void closesPoolBeforeLoaderThenMutatesAndReleasesJarForMoveDelete() throws Exception {
        List<String> events = new ArrayList<>();
        RecordingPool target = new RecordingPool(0);
        RecordingPool other = new RecordingPool(0);
        DynamicDataSource.registerPoolForTest("3:demo", "custom-driver", target);
        DynamicDataSource.registerPoolForTest("4:demo", "other-driver", other);
        DynamicDataSource.poolCloseObserver = pool -> events.add(pool == target ? "pool" : "other-pool");

        Path jar = createJar(tempDir.resolve("old-driver.jar"));
        RecordingLoaderRegistry loaders = new RecordingLoaderRegistry(events);
        URLClassLoader loader = loaders.getOrCreate("custom-driver",
                () -> new URLClassLoader(new java.net.URL[]{toUrl(jar)}, getClass().getClassLoader()));
        assertThat(loader.getResource("marker.txt")).isNotNull();
        DriverLifecycleCoordinator coordinator = coordinator(
                mapperWith(source(3L, "目标库")), manualRegistry(), loaders, new SqlExecutionRegistry());

        coordinator.execute("custom-driver", () -> events.add("mutation"));

        assertThat(events).containsExactly("pool", "loader", "mutation");
        assertThat(target.closed).isTrue();
        assertThat(other.closed).isFalse();
        Path moved = tempDir.resolve("moved-driver.jar");
        Files.move(jar, moved);
        assertThat(Files.deleteIfExists(moved)).isTrue();
    }

    @Test
    void drainRejectsNewGetDataSourceAndOnlyTargetDriverIsRemoved() throws Exception {
        RecordingPool target = new RecordingPool(0);
        RecordingPool other = new RecordingPool(0);
        DynamicDataSource.registerPoolForTest("5:demo", "custom-driver", target);
        DynamicDataSource.registerPoolForTest("6:demo", "other-driver", other);

        try (DynamicDataSource.DriverDrain drain = DynamicDataSource.beginDriverDrain("custom-driver")) {
            DataSource config = source(50L, "new pool");
            config.setDriverKey("custom-driver");
            config.setDbType("H2");
            config.setDriverClass("org.h2.Driver");
            config.setUrl("jdbc:h2:mem:draining");
            assertThatThrownBy(() -> DynamicDataSource.getDataSource(config))
                    .isInstanceOf(SQLException.class)
                    .hasMessageContaining("正在切换");
            drain.closePoolsAndEvictCaches(List.of(5L));
        }

        assertThat(target.closed).isTrue();
        assertThat(other.closed).isFalse();
        try (DynamicDataSource.DriverDrain otherDrain = DynamicDataSource.beginDriverDrain("other-driver")) {
            assertThat(otherDrain.activeConnections(6L)).isZero();
        }
    }

    @Test
    void mutationFailureRestoresLoaderAndAlwaysReleasesGate() {
        List<String> events = new ArrayList<>();
        RecordingLoaderRegistry loaders = new RecordingLoaderRegistry(events);
        loaders.getOrCreate("custom-driver",
                () -> new URLClassLoader(new java.net.URL[0], getClass().getClassLoader()));
        DriverLifecycleCoordinator coordinator = coordinator(
                mapperWith(), manualRegistry(), loaders, new SqlExecutionRegistry());

        assertThatThrownBy(() -> coordinator.execute("custom-driver", () -> {
            throw new IllegalStateException("mutation failed");
        })).isInstanceOf(IllegalStateException.class).hasMessage("mutation failed");

        AtomicBoolean factoryCalled = new AtomicBoolean();
        assertThat(loaders.getOrCreate("custom-driver", () -> {
            factoryCalled.set(true);
            return new URLClassLoader(new java.net.URL[0], getClass().getClassLoader());
        })).isNotNull();
        assertThat(factoryCalled).isFalse();
        coordinator.execute("custom-driver", () -> events.add("retry"));
        assertThat(events).contains("retry");
    }

    @Test
    void transactionalMutationFailureDefersLoaderDecisionAndDrainReleaseUntilCompletion() {
        List<String> events = new ArrayList<>();
        RecordingLoaderRegistry loaders = new RecordingLoaderRegistry(events);
        loaders.getOrCreate("custom-driver",
                () -> new URLClassLoader(new java.net.URL[0], getClass().getClassLoader()));
        DriverLifecycleCoordinator coordinator = coordinator(
                mapperWith(), manualRegistry(), loaders, new SqlExecutionRegistry());

        TransactionSynchronizationManager.setActualTransactionActive(true);
        TransactionSynchronizationManager.initSynchronization();
        try {
            assertThatThrownBy(() -> coordinator.execute("custom-driver", () -> {
                throw new IllegalStateException("mutation failed");
            })).isInstanceOf(IllegalStateException.class).hasMessage("mutation failed");

            assertThat(loaders.restored).isFalse();
            assertThatThrownBy(() -> DynamicDataSource.beginDriverDrain("custom-driver"))
                    .isInstanceOf(RuntimeException.class);
            assertThat(TransactionSynchronizationManager.getSynchronizations()).hasSize(1);

            TransactionSynchronizationManager.getSynchronizations()
                    .forEach(sync -> sync.afterCompletion(TransactionSynchronization.STATUS_UNKNOWN));

            assertThat(loaders.restored).isFalse();
            try (DynamicDataSource.DriverDrain ignored = DynamicDataSource.beginDriverDrain("custom-driver")) {
                assertThat(ignored).isNotNull();
            }
        } finally {
            TransactionSynchronizationManager.clearSynchronization();
            TransactionSynchronizationManager.setActualTransactionActive(false);
            loaders.close("custom-driver");
        }
    }

    @Test
    void drainRemainsHeldUntilRealTransactionCompletion() throws Exception {
        DriverLifecycleCoordinator coordinator = coordinator(
                mapperWith(), manualRegistry(), new DriverClassLoaderRegistry(), new SqlExecutionRegistry());
        DriverManagerDataSource transactionDataSource = new DriverManagerDataSource(
                "jdbc:h2:mem:lifecycle-tx;DB_CLOSE_DELAY=-1", "sa", "");
        TransactionTemplate transaction = new TransactionTemplate(
                new DataSourceTransactionManager(transactionDataSource));
        ExecutorService executor = Executors.newSingleThreadExecutor();
        try {
            Boolean acquiredBeforeCompletion = transaction.execute(status -> {
                coordinator.execute("custom-driver", () -> { });
                Future<Boolean> attempt = executor.submit(() -> {
                    try (DynamicDataSource.DriverDrain ignored =
                                 DynamicDataSource.beginDriverDrain("custom-driver")) {
                        return true;
                    } catch (RuntimeException error) {
                        return false;
                    }
                });
                try {
                    return attempt.get(1, TimeUnit.SECONDS);
                } catch (Exception error) {
                    throw new AssertionError(error);
                }
            });

            assertThat(acquiredBeforeCompletion).isFalse();
            try (DynamicDataSource.DriverDrain ignored =
                         DynamicDataSource.beginDriverDrain("custom-driver")) {
                assertThat(ignored).isNotNull();
            }
        } finally {
            executor.shutdownNow();
        }
    }

    @Test
    void realTransactionRollbackRestoresClosedLoaderAndReleasesDrain() throws Exception {
        Path jar = createJar(tempDir.resolve("rollback-driver.jar"));
        DriverClassLoaderRegistry loaders = new DriverClassLoaderRegistry();
        URLClassLoader oldLoader = loaders.getOrCreate("custom-driver",
                () -> new URLClassLoader(new java.net.URL[]{toUrl(jar)}, getClass().getClassLoader()));
        assertThat(oldLoader.getResource("marker.txt")).isNotNull();
        DriverLifecycleCoordinator coordinator = coordinator(
                mapperWith(), manualRegistry(), loaders, new SqlExecutionRegistry());
        DriverManagerDataSource transactionDataSource = new DriverManagerDataSource(
                "jdbc:h2:mem:lifecycle-rollback;DB_CLOSE_DELAY=-1", "sa", "");
        TransactionTemplate transaction = new TransactionTemplate(
                new DataSourceTransactionManager(transactionDataSource));

        transaction.executeWithoutResult(status -> {
            coordinator.execute("custom-driver", () -> { });
            status.setRollbackOnly();
        });

        AtomicBoolean factoryCalled = new AtomicBoolean();
        URLClassLoader restored = loaders.getOrCreate("custom-driver", () -> {
            factoryCalled.set(true);
            return new URLClassLoader(new java.net.URL[0], getClass().getClassLoader());
        });
        try {
            assertThat(factoryCalled).isFalse();
            assertThat(restored).isNotSameAs(oldLoader);
            assertThat(restored.getResource("marker.txt")).isNotNull();
            try (DynamicDataSource.DriverDrain ignored = DynamicDataSource.beginDriverDrain("custom-driver")) {
                assertThat(ignored).isNotNull();
            }
        } finally {
            loaders.close("custom-driver");
        }
    }

    @Test
    void unknownTransactionCompletionLeavesLoaderInvalidatedForLazyRebuild() {
        DriverClassLoaderRegistry loaders = new DriverClassLoaderRegistry();
        URLClassLoader oldLoader = loaders.getOrCreate("custom-driver",
                () -> new URLClassLoader(new java.net.URL[0], getClass().getClassLoader()));
        DriverLifecycleCoordinator coordinator = coordinator(
                mapperWith(), manualRegistry(), loaders, new SqlExecutionRegistry());

        TransactionSynchronizationManager.setActualTransactionActive(true);
        TransactionSynchronizationManager.initSynchronization();
        try {
            coordinator.execute("custom-driver", () -> { });
            TransactionSynchronizationManager.getSynchronizations()
                    .forEach(sync -> sync.afterCompletion(TransactionSynchronization.STATUS_UNKNOWN));

            AtomicBoolean factoryCalled = new AtomicBoolean();
            URLClassLoader rebuilt = loaders.getOrCreate("custom-driver", () -> {
                factoryCalled.set(true);
                return new URLClassLoader(new java.net.URL[0], getClass().getClassLoader());
            });
            try {
                assertThat(factoryCalled).isTrue();
                assertThat(rebuilt).isNotSameAs(oldLoader);
            } finally {
                loaders.close("custom-driver");
            }
        } finally {
            TransactionSynchronizationManager.clearSynchronization();
            TransactionSynchronizationManager.setActualTransactionActive(false);
        }
    }

    @Test
    void callerRollbackCleanupRunsBeforeDrainIsReleased() {
        DriverLifecycleCoordinator coordinator = coordinator(
                mapperWith(), manualRegistry(), new DriverClassLoaderRegistry(), new SqlExecutionRegistry());
        DriverManagerDataSource transactionDataSource = new DriverManagerDataSource(
                "jdbc:h2:mem:lifecycle-order;DB_CLOSE_DELAY=-1", "sa", "");
        TransactionTemplate transaction = new TransactionTemplate(
                new DataSourceTransactionManager(transactionDataSource));
        AtomicBoolean cleanupObservedDrain = new AtomicBoolean();

        transaction.executeWithoutResult(status -> {
            coordinator.execute("custom-driver", () -> { });
            TransactionSynchronizationManager.registerSynchronization(new TransactionSynchronization() {
                @Override
                public int getOrder() {
                    return LOWEST_PRECEDENCE - 100;
                }

                @Override
                public void afterCompletion(int completionStatus) {
                    if (completionStatus == STATUS_ROLLED_BACK) {
                        try (DynamicDataSource.DriverDrain ignored =
                                     DynamicDataSource.beginDriverDrain("custom-driver")) {
                            cleanupObservedDrain.set(false);
                        } catch (RuntimeException expected) {
                            cleanupObservedDrain.set(true);
                        }
                    }
                }
            });
            status.setRollbackOnly();
        });

        assertThat(cleanupObservedDrain).as("caller cleanup must run while lifecycle drain is held").isTrue();
        try (DynamicDataSource.DriverDrain ignored = DynamicDataSource.beginDriverDrain("custom-driver")) {
            assertThat(ignored).isNotNull();
        }
    }

    @Test
    void bundledDriverCannotEnterHotUpdateLifecycle() {
        DriverRegistryService registry = mock(DriverRegistryService.class);
        RegistryDriver mysql = new RegistryDriver("mysql", "MySQL", "BUNDLED", "JDBC",
                "jdbc:mysql://localhost/test", List.of("com.mysql.cj.jdbc.Driver"),
                "com.mysql.cj.jdbc.Driver", List.of("MYSQL"), List.of(), List.of(), List.of());
        when(registry.findDriver("mysql")).thenReturn(Optional.of(mysql));
        DataSourceMapper mapper = mock(DataSourceMapper.class);
        DriverLifecycleCoordinator coordinator = coordinator(
                mapper, registry, new DriverClassLoaderRegistry(), new SqlExecutionRegistry());

        assertThatThrownBy(() -> coordinator.execute("mysql", () -> { }))
                .isInstanceOf(BusinessException.class)
                .hasMessageContaining("bundled 驱动不支持热更新");
        verifyNoInteractions(mapper);
    }

    private DriverLifecycleCoordinator coordinator(DataSourceMapper mapper,
                                                   DriverRegistryService registry,
                                                   DriverClassLoaderRegistry loaders,
                                                   SqlExecutionRegistry executions) {
        return new DriverLifecycleCoordinator(mapper, registry, loaders, executions);
    }

    private DriverRegistryService manualRegistry() {
        DriverRegistryService registry = mock(DriverRegistryService.class);
        when(registry.findDriver(anyString())).thenReturn(Optional.empty());
        return registry;
    }

    private DataSourceMapper mapperWith(DataSource... sources) {
        DataSourceMapper mapper = mock(DataSourceMapper.class);
        when(mapper.selectByDriverKey(anyString())).thenReturn(List.of(sources));
        return mapper;
    }

    private DataSource source(Long id, String name) {
        DataSource source = new DataSource();
        source.setId(id);
        source.setName(name);
        source.setDriverKey("custom-driver");
        return source;
    }

    private Path createJar(Path path) throws Exception {
        try (JarOutputStream output = new JarOutputStream(Files.newOutputStream(path))) {
            output.putNextEntry(new JarEntry("marker.txt"));
            output.write("marker".getBytes(java.nio.charset.StandardCharsets.UTF_8));
            output.closeEntry();
        }
        return path;
    }

    private java.net.URL toUrl(Path path) {
        try {
            return path.toUri().toURL();
        } catch (Exception e) {
            throw new AssertionError(e);
        }
    }

    private static final class RecordingPool extends DruidDataSource {
        private final int active;
        private boolean closed;

        private RecordingPool(int active) {
            this.active = active;
        }

        @Override
        public int getActiveCount() {
            return active;
        }

        @Override
        public void close() {
            closed = true;
            super.close();
        }
    }

    private static final class RecordingLoaderRegistry extends DriverClassLoaderRegistry {
        private final List<String> events;
        private boolean restored;

        private RecordingLoaderRegistry(List<String> events) {
            this.events = events;
        }

        @Override
        public ClosedLoader close(String driverKey) {
            events.add("loader");
            return super.close(driverKey);
        }

        @Override
        public void restore(ClosedLoader closed) {
            restored = true;
            super.restore(closed);
        }
    }
}
