package com.magicsqlai.config;

import com.magicsqlai.mapper.DataSourceMapper;
import com.magicsqlai.service.impl.DriverCenterServiceImpl;
import org.junit.jupiter.api.Test;
import org.mockito.InOrder;

import static org.mockito.Mockito.inOrder;
import static org.mockito.Mockito.mock;

class DriverCatalogReconcilerInitializationTest {

    @Test
    void migratesLegacyDataSourcesAfterCatalogReconciliationInDeterministicOrder() {
        DriverCenterServiceImpl driverCenterService = mock(DriverCenterServiceImpl.class);
        DataSourceMapper dataSourceMapper = mock(DataSourceMapper.class);
        DriverCatalogReconciler reconciler = new DriverCatalogReconciler(
                driverCenterService, dataSourceMapper);

        reconciler.initialize();

        InOrder order = inOrder(driverCenterService, dataSourceMapper);
        order.verify(driverCenterService).reconcileCatalog();
        order.verify(dataSourceMapper).migrateLegacyMongoDbNativeDataSources();
        order.verify(dataSourceMapper).migrateLegacyGbase8sDriverClass();
        order.verify(dataSourceMapper).migrateLegacyBigQueryDriverClass();
        order.verify(dataSourceMapper).migrateLegacyBigQueryUrl();
        order.verifyNoMoreInteractions();
    }
}
