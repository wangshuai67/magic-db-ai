package com.magicsqlai.service.impl;

import com.magicsqlai.common.BusinessException;
import com.magicsqlai.common.DriverInUseException;
import com.magicsqlai.config.DynamicDataSource;
import com.magicsqlai.driver.registry.DriverRegistryService;
import com.magicsqlai.driver.registry.RegistryDriver;
import com.magicsqlai.entity.DataSource;
import com.magicsqlai.mapper.DataSourceMapper;
import com.magicsqlai.service.SqlExecutionRegistries;
import com.magicsqlai.service.SqlExecutionRegistry;
import com.magicsqlai.vo.DriverUsageDetailVO;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.stereotype.Service;
import org.springframework.transaction.support.TransactionSynchronization;
import org.springframework.transaction.support.TransactionSynchronizationManager;

import java.util.List;
import java.util.Locale;
import java.util.function.Supplier;

/** Coordinates dynamic JDBC pool and ClassLoader generations for one driver key. */
@Service
public class DriverLifecycleCoordinator {

    private final DataSourceMapper dataSourceMapper;
    private final DriverRegistryService driverRegistryService;
    private final DriverClassLoaderRegistry classLoaderRegistry;
    private final SqlExecutionRegistry sqlExecutionRegistry;

    @Autowired
    public DriverLifecycleCoordinator(DataSourceMapper dataSourceMapper,
                                      DriverRegistryService driverRegistryService,
                                      DriverClassLoaderRegistry classLoaderRegistry) {
        this(dataSourceMapper, driverRegistryService, classLoaderRegistry, SqlExecutionRegistries.shared());
    }

    public DriverLifecycleCoordinator(DataSourceMapper dataSourceMapper,
                                      DriverRegistryService driverRegistryService,
                                      DriverClassLoaderRegistry classLoaderRegistry,
                                      SqlExecutionRegistry sqlExecutionRegistry) {
        this.dataSourceMapper = dataSourceMapper;
        this.driverRegistryService = driverRegistryService;
        this.classLoaderRegistry = classLoaderRegistry;
        this.sqlExecutionRegistry = sqlExecutionRegistry;
    }

    public void execute(String driverKey, Runnable mutation) {
        execute(driverKey, () -> {
            mutation.run();
            return null;
        });
    }

    public <T> T execute(String driverKey, Supplier<T> mutation) {
        String normalized = normalize(driverKey);
        assertDynamicJdbc(normalized);
        DynamicDataSource.DriverDrain drain = DynamicDataSource.beginDriverDrain(normalized);
        boolean releaseImmediately = true;
        try {
            dataSourceMapper.backfillLegacyDriverKey(normalized, toDbType(normalized));
            List<DataSource> bound = safeList(dataSourceMapper.selectByDriverKey(normalized));
            List<Long> ids = bound.stream().map(DataSource::getId).filter(java.util.Objects::nonNull).toList();
            SqlExecutionRegistry.ActiveExecutionSummary executions =
                    sqlExecutionRegistry.summarizeByDataSourceIds(ids);
            List<DriverUsageDetailVO> inUse = bound.stream()
                    .map(source -> new DriverUsageDetailVO(
                            source.getId(), source.getName(), drain.activeConnections(source.getId()),
                            executions.countFor(source.getId())))
                    .filter(detail -> detail.activeConnections() > 0 || detail.activeExecutions() > 0)
                    .toList();
            if (!inUse.isEmpty()) {
                throw new DriverInUseException(inUse);
            }

            drain.closePoolsAndEvictCaches(ids);
            DriverClassLoaderRegistry.ClosedLoader closedLoader = classLoaderRegistry.close(normalized);
            try {
                if (TransactionSynchronizationManager.isActualTransactionActive()
                        && TransactionSynchronizationManager.isSynchronizationActive()) {
                    registerTransactionCompletion(drain, closedLoader);
                    releaseImmediately = false;
                }
                return mutation.get();
            } catch (RuntimeException | Error error) {
                if (releaseImmediately) {
                    restoreLoader(closedLoader, error);
                }
                throw error;
            }
        } finally {
            if (releaseImmediately) {
                drain.close();
            }
        }
    }

    private void registerTransactionCompletion(DynamicDataSource.DriverDrain drain,
                                               DriverClassLoaderRegistry.ClosedLoader closedLoader) {
        TransactionSynchronizationManager.registerSynchronization(new TransactionSynchronization() {
            @Override
            public int getOrder() {
                return LOWEST_PRECEDENCE;
            }

            @Override
            public void afterCompletion(int status) {
                try {
                    if (status == STATUS_ROLLED_BACK) {
                        classLoaderRegistry.restore(closedLoader);
                    }
                } finally {
                    drain.close();
                }
            }
        });
    }

    private void restoreLoader(DriverClassLoaderRegistry.ClosedLoader closedLoader,
                               Throwable error) {
        try {
            classLoaderRegistry.restore(closedLoader);
        } catch (RuntimeException restoreError) {
            error.addSuppressed(restoreError);
        }
    }

    private void assertDynamicJdbc(String driverKey) {
        if (driverKey.isBlank()) {
            throw new BusinessException("驱动标识不能为空");
        }
        RegistryDriver registryDriver = driverRegistryService.findDriver(driverKey).orElse(null);
        if (registryDriver == null) {
            // User-created descriptors are manual JDBC drivers and are not present in the curated registry.
            return;
        }
        if (registryDriver.isBundled()) {
            throw new BusinessException("bundled 驱动不支持热更新，请随应用版本升级: " + driverKey);
        }
        if (!"JDBC".equals(registryDriver.runtimeKind())
                || !(registryDriver.isCurated() || "MANUAL_ONLY".equals(registryDriver.distribution()))) {
            throw new BusinessException("该驱动不支持动态 JDBC 运行时切换: " + driverKey);
        }
    }

    private List<DataSource> safeList(List<DataSource> sources) {
        return sources == null ? List.of() : sources;
    }

    private String normalize(String value) {
        return value == null ? "" : value.trim().toLowerCase(Locale.ROOT).replace('_', '-');
    }

    private String toDbType(String driverKey) {
        return driverKey.toUpperCase(Locale.ROOT).replace('-', '_');
    }
}
