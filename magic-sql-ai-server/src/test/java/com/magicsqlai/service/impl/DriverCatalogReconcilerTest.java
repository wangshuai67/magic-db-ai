package com.magicsqlai.service.impl;

import com.baomidou.mybatisplus.core.MybatisConfiguration;
import com.baomidou.mybatisplus.core.conditions.update.LambdaUpdateWrapper;
import com.baomidou.mybatisplus.core.metadata.TableInfoHelper;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.magicsqlai.driver.registry.DriverRegistryService;
import com.magicsqlai.dto.DriverDTO;
import com.magicsqlai.entity.DriverDescriptor;
import com.magicsqlai.entity.DriverLibrary;
import com.magicsqlai.mapper.DriverDescriptorMapper;
import com.magicsqlai.mapper.DriverLibraryMapper;
import com.magicsqlai.service.DriverRuntimeService;
import com.magicsqlai.vo.DriverLibraryVO;
import org.apache.ibatis.builder.MapperBuilderAssistant;
import org.junit.jupiter.api.Test;
import org.mockito.ArgumentCaptor;

import java.util.ArrayList;
import java.util.List;
import java.util.concurrent.atomic.AtomicLong;
import java.util.concurrent.atomic.AtomicReference;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.isNull;
import static org.mockito.Mockito.doAnswer;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.times;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

class DriverCatalogReconcilerTest {

    @Test
    void reconciliationBackfillsLegacyQdrantPortAndCategory() {
        DriverDescriptor builtin = descriptor(7L, "qdrant", false, false);
        builtin.setCategory("sql");
        Fixture fixture = fixture(builtin, List.of());

        fixture.service().reconcileBuiltinDriver(qdrantDefaults());
        fixture.service().reconcileBuiltinDriver(qdrantDefaults());

        assertEquals(6333, builtin.getDefaultPort());
        assertEquals("vector", builtin.getCategory());
        verify(fixture.descriptorMapper(), times(1)).update(isNull(), any());
        verify(fixture.descriptorMapper(), never()).updateById(any());
    }

    @Test
    void reconciliationPreservesCustomDescriptorAndFailsOnCatalogKeyConflict() {
        DriverDescriptor custom = descriptor(7L, "redshift", true, false);
        custom.setDriverClass("com.amazon.redshift.jdbc.Driver");
        Fixture fixture = fixture(custom, List.of());

        IllegalStateException error = assertThrows(IllegalStateException.class,
                () -> fixture.service().reconcileBuiltinDriver(redshiftDefaults()));

        assertTrue(error.getMessage().contains("redshift"));
        assertTrue(error.getMessage().contains("自定义驱动冲突"));
        assertEquals("com.amazon.redshift.jdbc.Driver", custom.getDriverClass());
        verify(fixture.descriptorMapper(), never()).update(isNull(), any());
        verify(fixture.descriptorMapper(), never()).updateById(any());
        verify(fixture.libraryMapper(), never()).insert(any());
        verify(fixture.libraryMapper(), never()).updateById(any());
        verify(fixture.libraryMapper(), never()).deleteById(any(java.io.Serializable.class));
    }

    @Test
    void reconciliationMigratesHistoricalRedshiftClassOnceWithoutChangingRuntimeState() {
        DriverDescriptor builtin = descriptor(7L, "redshift", false, true);
        builtin.setDriverClass("com.amazon.redshift.jdbc.Driver");
        DriverLibrary installed = library(11L, 7L, "custom:installed:1.0", "installed",
                "drivers/redshift/custom.jar", "[{\"name\":\"custom.jar\"}]");
        Fixture fixture = fixture(builtin, List.of(installed));

        fixture.service().reconcileBuiltinDriver(redshiftDefaults());
        fixture.service().reconcileBuiltinDriver(redshiftDefaults());

        assertEquals("com.amazon.redshift.Driver", builtin.getDriverClass());
        assertEquals(0, builtin.getCustom());
        assertEquals(1, builtin.getDisabled());
        assertEquals(1, fixture.libraries().size());
        DriverLibrary preserved = fixture.libraries().get(0);
        assertEquals("installed", preserved.getStatus());
        assertEquals("drivers/redshift/custom.jar", preserved.getPath());
        assertEquals("[{\"name\":\"custom.jar\"}]", preserved.getFiles());
        verify(fixture.descriptorMapper(), times(1)).update(isNull(), any());
        verify(fixture.descriptorMapper(), never()).updateById(any());
        verify(fixture.libraryMapper(), never()).insert(any());
        verify(fixture.libraryMapper(), never()).updateById(any());
        verify(fixture.libraryMapper(), never()).deleteById(any(java.io.Serializable.class));
    }

    @Test
    void reconciliationDoesNotMigrateUnknownRedshiftDriverClass() {
        DriverDescriptor builtin = descriptor(7L, "redshift", false, true);
        builtin.setDriverClass("com.example.CustomRedshiftDriver");
        DriverLibrary installed = library(11L, 7L, "custom:installed:1.0", "installed",
                "drivers/redshift/custom.jar", "[{\"name\":\"custom.jar\"}]");
        Fixture fixture = fixture(builtin, List.of(installed));

        fixture.service().reconcileBuiltinDriver(redshiftDefaults());

        assertEquals("com.example.CustomRedshiftDriver", builtin.getDriverClass());
        assertEquals(1, builtin.getDisabled());
        verify(fixture.descriptorMapper(), never()).update(isNull(), any());
        verify(fixture.descriptorMapper(), never()).updateById(any());
        verify(fixture.libraryMapper(), never()).insert(any());
        verify(fixture.libraryMapper(), never()).updateById(any());
        verify(fixture.libraryMapper(), never()).deleteById(any(java.io.Serializable.class));
    }

    @Test
    void reconciliationMigratesExactHistoricalGBase8sClassOnceWithStrictCas() {
        DriverDescriptor builtin = descriptor(7L, "gbase8s", false, true);
        builtin.setDriverClass("com.gbasedbt.jdbc.IfxDriver");
        Fixture fixture = fixture(builtin, List.of());

        fixture.service().reconcileBuiltinDriver(gbase8sDefaults());
        fixture.service().reconcileBuiltinDriver(gbase8sDefaults());

        assertEquals("com.gbasedbt.jdbc.Driver", builtin.getDriverClass());
        assertEquals(1, builtin.getDisabled());
        ArgumentCaptor<LambdaUpdateWrapper<DriverDescriptor>> updates = lambdaUpdateCaptor();
        verify(fixture.descriptorMapper(), times(1)).update(isNull(), updates.capture());
        assertDescriptorCas(updates.getValue(), "driver_class", 7L, "gbase8s",
                "com.gbasedbt.jdbc.IfxDriver", "com.gbasedbt.jdbc.Driver");
        verify(fixture.descriptorMapper(), never()).updateById(any());
    }

    @Test
    void reconciliationMigratesExactHistoricalBigQueryFieldsOnceWithIndependentCas() {
        DriverDescriptor builtin = descriptor(7L, "bigquery", false, true);
        builtin.setDriverClass("com.simba.googlebigquery.jdbc.Driver");
        builtin.setSampleUrl("jdbc:bigquery://https://www.googleapis.com/bigquery/v2:443;ProjectId=${database}");
        Fixture fixture = fixture(builtin, List.of());

        fixture.service().reconcileBuiltinDriver(bigQueryDefaults());
        fixture.service().reconcileBuiltinDriver(bigQueryDefaults());

        assertEquals("com.google.cloud.bigquery.jdbc.BigQueryDriver", builtin.getDriverClass());
        assertEquals("jdbc:bigquery://https://bigquery.googleapis.com:443;ProjectId=${database};OAuthType=3",
                builtin.getSampleUrl());
        assertEquals(1, builtin.getDisabled());
        ArgumentCaptor<LambdaUpdateWrapper<DriverDescriptor>> updates = lambdaUpdateCaptor();
        verify(fixture.descriptorMapper(), times(2)).update(isNull(), updates.capture());
        LambdaUpdateWrapper<DriverDescriptor> classUpdate = updates.getAllValues().stream()
                .filter(update -> sqlSet(update, DriverDescriptor.class).contains("driver_class"))
                .findFirst().orElseThrow();
        LambdaUpdateWrapper<DriverDescriptor> urlUpdate = updates.getAllValues().stream()
                .filter(update -> sqlSet(update, DriverDescriptor.class).contains("sample_url"))
                .findFirst().orElseThrow();
        assertDescriptorCas(classUpdate, "driver_class", 7L, "bigquery",
                "com.simba.googlebigquery.jdbc.Driver", "com.google.cloud.bigquery.jdbc.BigQueryDriver");
        assertDescriptorCas(urlUpdate, "sample_url", 7L, "bigquery",
                "jdbc:bigquery://https://www.googleapis.com/bigquery/v2:443;ProjectId=${database}",
                "jdbc:bigquery://https://bigquery.googleapis.com:443;ProjectId=${database};OAuthType=3");
        verify(fixture.descriptorMapper(), never()).updateById(any());
    }

    @Test
    void reconciliationDoesNotMigrateCustomizedGBase8sOrBigQueryValues() {
        DriverDescriptor gbase8s = descriptor(7L, "gbase8s", false, true);
        gbase8s.setDriverClass("com.example.CustomGBase8sDriver");
        Fixture gbaseFixture = fixture(gbase8s, List.of());

        DriverDescriptor bigQuery = descriptor(8L, "bigquery", false, true);
        bigQuery.setDriverClass("com.example.CustomBigQueryDriver");
        bigQuery.setSampleUrl(
                "jdbc:bigquery://https://www.googleapis.com/bigquery/v2:443;ProjectId=${database};Custom=true");
        Fixture bigQueryFixture = fixture(bigQuery, List.of());

        gbaseFixture.service().reconcileBuiltinDriver(gbase8sDefaults());
        bigQueryFixture.service().reconcileBuiltinDriver(bigQueryDefaults());

        assertEquals("com.example.CustomGBase8sDriver", gbase8s.getDriverClass());
        assertEquals("com.example.CustomBigQueryDriver", bigQuery.getDriverClass());
        assertEquals("jdbc:bigquery://https://www.googleapis.com/bigquery/v2:443;ProjectId=${database};Custom=true",
                bigQuery.getSampleUrl());
        verify(gbaseFixture.descriptorMapper(), never()).update(isNull(), any());
        verify(bigQueryFixture.descriptorMapper(), never()).update(isNull(), any());
    }

    @Test
    void reconciliationMigratesPlaceholderDefinitionWithoutOverwritingRuntimeFields() {
        DriverDescriptor builtin = descriptor(7L, "iotdb", false, true);
        DriverLibrary placeholder = library(11L, 7L, "", "missing", "", "[]");
        placeholder.setName("manual-placeholder.jar");
        placeholder.setType("jar");
        placeholder.setVersion("legacy");
        placeholder.setSize("retained-size");
        Fixture fixture = fixture(builtin, List.of(placeholder));

        fixture.service().reconcileBuiltinDriver(iotdbDefaults());
        fixture.service().reconcileBuiltinDriver(iotdbDefaults());

        assertEquals(1, fixture.libraries().size());
        assertEquals("iotdb-jdbc", placeholder.getName());
        assertEquals("maven", placeholder.getType());
        assertEquals("2.0.3", placeholder.getVersion());
        assertEquals("org.apache.iotdb:iotdb-jdbc:jar:jar-with-dependencies:2.0.3",
                placeholder.getMavenCoords());
        assertEquals("retained-size", placeholder.getSize());
        assertEquals("missing", placeholder.getStatus());
        assertEquals("", placeholder.getPath());
        assertEquals("[]", placeholder.getFiles());
        ArgumentCaptor<LambdaUpdateWrapper<DriverLibrary>> updates = lambdaUpdateCaptor();
        verify(fixture.libraryMapper(), times(1)).update(isNull(), updates.capture());
        String setClause = sqlSet(updates.getValue(), DriverLibrary.class);
        assertTrue(setClause.contains("name"));
        assertTrue(setClause.contains("type"));
        assertTrue(setClause.contains("version"));
        assertTrue(setClause.contains("maven_coords"));
        assertTrue(setClause.contains("sort_order"));
        assertFalse(setClause.contains("size"));
        assertFalse(setClause.contains("status"));
        assertFalse(setClause.contains("path"));
        assertFalse(setClause.contains("files"));
        String cas = sqlWhere(updates.getValue(), DriverLibrary.class);
        assertTrue(cas.contains("id"));
        assertTrue(cas.contains("driver_id"));
        assertTrue(cas.contains("status"));
        assertTrue(cas.contains("path"));
        assertTrue(cas.contains("files"));
        verify(fixture.libraryMapper(), never()).updateById(any());
        verify(fixture.libraryMapper(), never()).insert(any());
    }

    @Test
    void reconciliationPreservesInstalledLibraryWithoutChangingDescriptorOrRuntimeState() {
        DriverDescriptor builtin = descriptor(7L, "iotdb", false, true);
        DriverLibrary installed = library(11L, 7L, "custom:installed:1.0", "installed",
                "drivers/iotdb/custom.jar", "[{\"name\":\"custom.jar\"}]");
        Fixture fixture = fixture(builtin, List.of(installed));

        fixture.service().reconcileBuiltinDriver(iotdbDefaults());
        fixture.service().reconcileBuiltinDriver(iotdbDefaults());

        assertEquals(1, fixture.libraries().size());
        DriverLibrary preserved = fixture.libraries().stream()
                .filter(item -> Long.valueOf(11L).equals(item.getId()))
                .findFirst().orElseThrow();
        assertEquals("installed", preserved.getStatus());
        assertEquals("drivers/iotdb/custom.jar", preserved.getPath());
        assertEquals("[{\"name\":\"custom.jar\"}]", preserved.getFiles());
        assertEquals(1, builtin.getDisabled());
        verify(fixture.descriptorMapper(), never()).updateById(any());
        verify(fixture.libraryMapper(), never()).insert(any());
        verify(fixture.libraryMapper(), never()).update(isNull(), any());
        verify(fixture.libraryMapper(), never()).updateById(any());
    }

    @Test
    void reconciliationCasFailureDoesNotPolluteSnapshotsOrInsertDuplicates() {
        DriverDescriptor builtin = descriptor(7L, "gbase8s", false, true);
        builtin.setDriverClass("com.gbasedbt.jdbc.IfxDriver");
        DriverLibrary placeholder = library(11L, 7L, "", "missing", "", "[]");
        placeholder.setName("manual-placeholder.jar");
        placeholder.setType("jar");
        placeholder.setVersion("legacy");
        placeholder.setSize("retained-size");
        Fixture fixture = fixture(builtin, List.of(placeholder));
        fixture.descriptorCasResult().set(0);
        fixture.libraryCasResult().set(0);

        fixture.service().reconcileBuiltinDriver(gbase8sDefaultsWithLibrary());
        fixture.service().reconcileBuiltinDriver(gbase8sDefaultsWithLibrary());

        assertEquals("com.gbasedbt.jdbc.IfxDriver", builtin.getDriverClass());
        assertEquals("manual-placeholder.jar", placeholder.getName());
        assertEquals("jar", placeholder.getType());
        assertEquals("legacy", placeholder.getVersion());
        assertEquals("", placeholder.getMavenCoords());
        assertEquals("retained-size", placeholder.getSize());
        assertEquals("missing", placeholder.getStatus());
        assertEquals("", placeholder.getPath());
        assertEquals("[]", placeholder.getFiles());
        assertEquals(1, fixture.libraries().size());
        verify(fixture.descriptorMapper(), times(2)).update(isNull(), any());
        verify(fixture.libraryMapper(), times(2)).update(isNull(), any());
        verify(fixture.libraryMapper(), never()).insert(any());
        verify(fixture.libraryMapper(), never()).updateById(any());
    }

    @Test
    void reconciliationRepairsLegacyQdrantDefaultsWithoutOverwritingConcurrentEdits() {
        DriverDescriptor builtin = descriptor(7L, "qdrant", false, false);
        builtin.setCategory("sql");
        builtin.setDefaultPort(null);
        DriverDTO defaults = qdrantDefaults();
        Fixture fixture = fixture(builtin, List.of());
        AtomicReference<Boolean> concurrentEdit = new AtomicReference<>(false);
        doAnswer(invocation -> {
            LambdaUpdateWrapper<DriverDescriptor> update = invocation.getArgument(1);
            String setClause = sqlSet(update, DriverDescriptor.class);
            if (setClause.contains("default_port") && setClause.contains("category")) {
                builtin.setCategory("custom-category");
                builtin.setDefaultPort(7443);
                concurrentEdit.set(true);
                return 0;
            }
            return 1;
        }).when(fixture.descriptorMapper()).update(isNull(), any());

        fixture.service().reconcileBuiltinDriver(defaults);

        assertTrue(concurrentEdit.get());
        assertEquals("custom-category", builtin.getCategory());
        assertEquals(7443, builtin.getDefaultPort());
        verify(fixture.descriptorMapper(), times(1)).update(isNull(), any());
        verify(fixture.descriptorMapper(), never()).updateById(any());
    }

    @Test
    void reconciliationInsertsMissingDescriptorAndLibraryOnce() {
        Fixture fixture = fixture(null, List.of());

        fixture.service().reconcileBuiltinDriver(iotdbDefaults());
        fixture.service().reconcileBuiltinDriver(iotdbDefaults());

        DriverDescriptor descriptor = fixture.descriptor().get();
        assertEquals("iotdb", descriptor.getDriverKey());
        assertEquals(0, descriptor.getCustom());
        assertEquals(0, descriptor.getDisabled());
        assertEquals(1, fixture.libraries().size());
        DriverLibrary library = fixture.libraries().get(0);
        assertEquals(descriptor.getId(), library.getDriverId());
        assertEquals("missing", library.getStatus());
        assertEquals("", library.getPath());
        assertEquals("[]", library.getFiles());
    }

    private DriverDTO qdrantDefaults() {
        DriverDTO dto = new DriverDTO();
        dto.setId("qdrant");
        dto.setName("Qdrant");
        dto.setCategory("vector");
        dto.setDefaultPort(6333);
        dto.setCustom(false);
        dto.setDisabled(false);
        dto.setLibraries(List.of());
        return dto;
    }

    private DriverDTO redshiftDefaults() {
        DriverDTO dto = new DriverDTO();
        dto.setId("redshift");
        dto.setName("Amazon Redshift");
        dto.setDescription("Amazon Redshift JDBC 驱动");
        dto.setCategory("analytic");
        dto.setDriverClass("com.amazon.redshift.Driver");
        dto.setSampleUrl("jdbc:redshift://${host}:${port}/${database}");
        dto.setCustom(false);
        dto.setDisabled(false);
        DriverLibraryVO library = new DriverLibraryVO();
        library.setName("redshift-jdbc42");
        library.setType("maven");
        library.setVersion("2.2.7");
        library.setMavenCoords("com.amazon.redshift:redshift-jdbc42:2.2.7");
        dto.setLibraries(List.of(library));
        return dto;
    }

    private DriverDTO gbase8sDefaults() {
        DriverDTO dto = new DriverDTO();
        dto.setId("gbase8s");
        dto.setName("GBase8s");
        dto.setDriverClass("com.gbasedbt.jdbc.Driver");
        dto.setSampleUrl("jdbc:gbasedbt-sqli://${host}:${port}/${database}:INFORMIXSERVER=myserver");
        dto.setCustom(false);
        dto.setDisabled(false);
        dto.setLibraries(List.of());
        return dto;
    }

    private DriverDTO gbase8sDefaultsWithLibrary() {
        DriverDTO dto = gbase8sDefaults();
        DriverLibraryVO library = new DriverLibraryVO();
        library.setName("jdbc");
        library.setType("maven");
        library.setVersion("3.6.3.2");
        library.setMavenCoords("com.gbasedbt:jdbc:3.6.3.2");
        dto.setLibraries(List.of(library));
        return dto;
    }

    private DriverDTO bigQueryDefaults() {
        DriverDTO dto = new DriverDTO();
        dto.setId("bigquery");
        dto.setName("BigQuery");
        dto.setDriverClass("com.google.cloud.bigquery.jdbc.BigQueryDriver");
        dto.setSampleUrl("jdbc:bigquery://https://bigquery.googleapis.com:443;ProjectId=${database};OAuthType=3");
        dto.setCustom(false);
        dto.setDisabled(false);
        dto.setLibraries(List.of());
        return dto;
    }

    private DriverDTO iotdbDefaults() {
        DriverDTO dto = new DriverDTO();
        dto.setId("iotdb");
        dto.setName("Apache IoTDB");
        dto.setDescription("Apache IoTDB JDBC 驱动");
        dto.setCategory("timeseries");
        dto.setDriverClass("org.apache.iotdb.jdbc.IoTDBDriver");
        dto.setSampleUrl("jdbc:iotdb://${host}:${port}/");
        dto.setCustom(false);
        dto.setDisabled(false);
        DriverLibraryVO library = new DriverLibraryVO();
        library.setName("iotdb-jdbc");
        library.setType("maven");
        library.setVersion("2.0.3");
        library.setMavenCoords("org.apache.iotdb:iotdb-jdbc:jar:jar-with-dependencies:2.0.3");
        dto.setLibraries(List.of(library));
        return dto;
    }

    private Fixture fixture(DriverDescriptor initialDescriptor, List<DriverLibrary> initialLibraries) {
        initializeTableInfo(DriverDescriptor.class);
        initializeTableInfo(DriverLibrary.class);
        DriverDescriptorMapper descriptorMapper = mock(DriverDescriptorMapper.class);
        DriverLibraryMapper libraryMapper = mock(DriverLibraryMapper.class);
        DriverRegistryService registry = registryForIotdbOnly(new DriverRegistryService(new ObjectMapper()));
        AtomicReference<DriverDescriptor> descriptor = new AtomicReference<>(initialDescriptor);
        List<DriverLibrary> libraries = new ArrayList<>(initialLibraries);
        AtomicLong descriptorIds = new AtomicLong(100);
        AtomicLong libraryIds = new AtomicLong(200);
        AtomicReference<Integer> descriptorCasResult = new AtomicReference<>(1);
        AtomicReference<Integer> libraryCasResult = new AtomicReference<>(1);

        when(descriptorMapper.selectOne(any())).thenAnswer(invocation -> descriptor.get());
        doAnswer(invocation -> {
            DriverDescriptor inserted = invocation.getArgument(0);
            inserted.setId(descriptorIds.incrementAndGet());
            descriptor.set(inserted);
            return 1;
        }).when(descriptorMapper).insert(any());
        when(descriptorMapper.update(isNull(), any())).thenAnswer(invocation -> descriptorCasResult.get());
        when(libraryMapper.selectList(any())).thenAnswer(invocation -> {
            DriverDescriptor current = descriptor.get();
            if (current == null) {
                return List.of();
            }
            return libraries.stream()
                    .filter(item -> current.getId().equals(item.getDriverId()))
                    .toList();
        });
        when(libraryMapper.update(isNull(), any())).thenAnswer(invocation -> libraryCasResult.get());
        doAnswer(invocation -> {
            DriverLibrary inserted = invocation.getArgument(0);
            inserted.setId(libraryIds.incrementAndGet());
            libraries.add(inserted);
            return 1;
        }).when(libraryMapper).insert(any());

        DriverCenterServiceImpl service = new DriverCenterServiceImpl(
                descriptorMapper,
                libraryMapper,
                new ObjectMapper(),
                mock(DriverRuntimeService.class),
                mock(DriverLifecycleCoordinator.class),
                registry,
                null);
        return new Fixture(service, descriptorMapper, libraryMapper, descriptor, libraries,
                descriptorCasResult, libraryCasResult);
    }

    private DriverRegistryService registryForIotdbOnly(DriverRegistryService registry) {
        DriverRegistryService filtered = mock(DriverRegistryService.class);
        when(filtered.registry()).thenReturn(registry.registry());
        when(filtered.findDriver(any())).thenAnswer(invocation -> {
            String key = invocation.getArgument(0);
            return "iotdb".equals(key) ? registry.findDriver(key) : java.util.Optional.empty();
        });
        when(filtered.findCurated(any(), any())).thenAnswer(invocation ->
                registry.findCurated(invocation.getArgument(0), invocation.getArgument(1)));
        return filtered;
    }

    private DriverDescriptor descriptor(long id, String key, boolean custom, boolean disabled) {
        DriverDescriptor descriptor = new DriverDescriptor();
        descriptor.setId(id);
        descriptor.setDriverKey(key);
        descriptor.setName(key);
        descriptor.setCustom(custom ? 1 : 0);
        descriptor.setDisabled(disabled ? 1 : 0);
        return descriptor;
    }

    private DriverLibrary library(long id, long driverId, String coords, String status, String path, String files) {
        DriverLibrary library = new DriverLibrary();
        library.setId(id);
        library.setDriverId(driverId);
        library.setName("custom.jar");
        library.setType("maven");
        library.setMavenCoords(coords);
        library.setStatus(status);
        library.setPath(path);
        library.setFiles(files);
        library.setSortOrder(0);
        return library;
    }

    @SuppressWarnings({"unchecked", "rawtypes"})
    private <T> ArgumentCaptor<LambdaUpdateWrapper<T>> lambdaUpdateCaptor() {
        return (ArgumentCaptor) ArgumentCaptor.forClass(LambdaUpdateWrapper.class);
    }

    private <T> String sqlSet(LambdaUpdateWrapper<T> update, Class<T> entityType) {
        initializeTableInfo(entityType);
        return update.getSqlSet().toLowerCase(java.util.Locale.ROOT);
    }

    private <T> String sqlWhere(LambdaUpdateWrapper<T> update, Class<T> entityType) {
        initializeTableInfo(entityType);
        return update.getSqlSegment().toLowerCase(java.util.Locale.ROOT);
    }

    private <T> void initializeTableInfo(Class<T> entityType) {
        TableInfoHelper.initTableInfo(new MapperBuilderAssistant(new MybatisConfiguration(), ""), entityType);
    }

    private void assertDescriptorCas(LambdaUpdateWrapper<DriverDescriptor> update,
                                     String field,
                                     long id,
                                     String driverKey,
                                     String oldValue,
                                     String newValue) {
        String setClause = sqlSet(update, DriverDescriptor.class);
        assertTrue(setClause.contains(field));
        assertFalse(setClause.contains(","));
        String cas = sqlWhere(update, DriverDescriptor.class);
        assertTrue(cas.contains("id"));
        assertTrue(cas.contains("driver_key"));
        assertTrue(cas.contains("custom"));
        assertTrue(cas.contains(field));
        assertTrue(update.getParamNameValuePairs().containsValue(id));
        assertTrue(update.getParamNameValuePairs().containsValue(driverKey));
        assertTrue(update.getParamNameValuePairs().containsValue(0));
        assertTrue(update.getParamNameValuePairs().containsValue(oldValue));
        assertTrue(update.getParamNameValuePairs().containsValue(newValue));
    }

    private record Fixture(DriverCenterServiceImpl service,
                           DriverDescriptorMapper descriptorMapper,
                           DriverLibraryMapper libraryMapper,
                           AtomicReference<DriverDescriptor> descriptor,
                           List<DriverLibrary> libraries,
                           AtomicReference<Integer> descriptorCasResult,
                           AtomicReference<Integer> libraryCasResult) {
    }
}
