package com.magicsqlai.config;

import com.magicsqlai.mapper.DataSourceMapper;
import com.magicsqlai.service.impl.DriverCenterServiceImpl;
import jakarta.annotation.PostConstruct;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.context.annotation.DependsOn;
import org.springframework.context.annotation.Lazy;
import org.springframework.stereotype.Component;

/** Reconciles built-in drivers and known legacy datasource defaults after metadata schema startup. */
@Slf4j
@Lazy(false)
@Component
@RequiredArgsConstructor
@DependsOn("coreMetadataSchemaInitializer")
public class DriverCatalogReconciler {

    private final DriverCenterServiceImpl driverCenterService;
    private final DataSourceMapper dataSourceMapper;

    @PostConstruct
    public void initialize() {
        long startedAt = System.nanoTime();
        driverCenterService.reconcileCatalog();
        dataSourceMapper.migrateLegacyMongoDbNativeDataSources();
        dataSourceMapper.migrateLegacyGbase8sDriverClass();
        dataSourceMapper.migrateLegacyBigQueryDriverClass();
        dataSourceMapper.migrateLegacyBigQueryUrl();
        long elapsedMs = (System.nanoTime() - startedAt) / 1_000_000L;
        log.info("[driver-catalog] catalog reconciled and legacy datasources migrated in {} ms", elapsedMs);
    }
}
