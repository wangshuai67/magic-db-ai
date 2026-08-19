package com.magicsqlai.service.impl;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.magicsqlai.common.BusinessException;
import com.magicsqlai.driver.registry.DriverRegistry;
import com.magicsqlai.driver.registry.DriverRegistryService;
import com.magicsqlai.dto.DriverDTO;
import com.magicsqlai.entity.DriverDescriptor;
import com.magicsqlai.entity.DriverLibrary;
import com.magicsqlai.mapper.DriverDescriptorMapper;
import com.magicsqlai.mapper.DriverLibraryMapper;
import com.magicsqlai.service.DriverRuntimeService;
import com.magicsqlai.vo.DriverLibraryVO;
import org.junit.jupiter.api.Test;
import org.mockito.ArgumentCaptor;

import java.lang.reflect.Method;
import java.util.List;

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
import static org.mockito.Mockito.verifyNoInteractions;
import static org.mockito.Mockito.when;

class DriverCenterLibraryRemovalTest {

    @Test
    void defaultCatalogUsesRuntimeKindRatherThanDataModelToChooseLibraries() throws Exception {
        DriverCenterServiceImpl service = new DriverCenterServiceImpl(null, null, null, null, null, null);
        Method method = DriverCenterServiceImpl.class.getDeclaredMethod("defaultDriver", String.class);
        method.setAccessible(true);

        DriverDTO neo4j = (DriverDTO) method.invoke(service, "neo4j");
        DriverDTO cassandra = (DriverDTO) method.invoke(service, "cassandra");
        DriverDTO redis = (DriverDTO) method.invoke(service, "redis");

        assertEquals("Neo4j 官方 JDBC 图数据库驱动", neo4j.getDescription());
        assertFalse(neo4j.getLibraries().isEmpty());
        assertTrue(neo4j.getSampleUrl().startsWith("jdbc:"));

        assertEquals("Cassandra JDBC 驱动", cassandra.getDescription());
        assertFalse(cassandra.getLibraries().isEmpty());
        assertTrue(cassandra.getSampleUrl().startsWith("jdbc:"));

        assertEquals("Redis Native 客户端", redis.getDescription());
        assertEquals(List.of(), redis.getLibraries());
        assertEquals("", redis.getSampleUrl());
    }

    @Test
    void duplicateStableIdFailsBeforeLibraryMutation() {
        Fixture fixture = fixture(List.of(library(11L, 7L)));
        DriverLibraryVO first = definition(11L);
        DriverLibraryVO duplicate = definition(11L);

        assertThrows(BusinessException.class,
                () -> fixture.service().update("custom-driver",
                        updateDto(List.of(first, duplicate))));

        verify(fixture.libraryMapper(), never()).updateById(any());
        verify(fixture.libraryMapper(), never()).deleteById(any(java.io.Serializable.class));
        verifyNoInteractions(fixture.runtimeService());
    }

    @Test
    void foreignStableIdFailsBeforeLibraryMutation() {
        Fixture fixture = fixture(List.of(library(11L, 7L)));

        assertThrows(BusinessException.class,
                () -> fixture.service().update("custom-driver",
                        updateDto(List.of(definition(99L)))));

        verify(fixture.libraryMapper(), never()).updateById(any());
        verify(fixture.libraryMapper(), never()).deleteById(any(java.io.Serializable.class));
        verifyNoInteractions(fixture.runtimeService());
    }

    @Test
    void newLibraryClearsClientOwnedRuntimeStateBeforeInsert() {
        Fixture fixture = fixture(List.of());
        DriverLibraryVO requested = definition(null);
        requested.setSize("client-size");
        requested.setStatus("installed");
        requested.setPath("drivers/client-owned.jar");
        requested.setFiles(List.of());
        when(fixture.libraryMapper().insert(any())).thenReturn(1);

        fixture.service().update("custom-driver", updateDto(List.of(requested)));

        ArgumentCaptor<DriverLibrary> inserted = ArgumentCaptor.forClass(DriverLibrary.class);
        verify(fixture.libraryMapper()).insert(inserted.capture());
        assertEquals("", inserted.getValue().getSize());
        assertEquals("missing", inserted.getValue().getStatus());
        assertEquals("", inserted.getValue().getPath());
        assertEquals("[]", inserted.getValue().getFiles());
    }

    @Test
    void insertCountMismatchKeepsLibraryFiles() {
        Fixture fixture = fixture(List.of());
        when(fixture.libraryMapper().insert(any())).thenReturn(0);

        assertThrows(BusinessException.class,
                () -> fixture.service().update("custom-driver",
                        updateDto(List.of(definition(null)))));

        verify(fixture.libraryMapper(), never()).deleteById(any(java.io.Serializable.class));
        verifyNoInteractions(fixture.runtimeService());
    }

    @Test
    void updateCountMismatchKeepsLibraryFiles() {
        Fixture fixture = fixture(List.of(library(11L, 7L)));
        when(fixture.libraryMapper().updateById(any())).thenReturn(0);

        assertThrows(BusinessException.class,
                () -> fixture.service().update("custom-driver",
                        updateDto(List.of(definition(11L)))));

        verify(fixture.libraryMapper(), never()).deleteById(any(java.io.Serializable.class));
        verifyNoInteractions(fixture.runtimeService());
    }

    @Test
    void deleteCountMismatchKeepsLibraryFiles() {
        DriverDescriptorMapper descriptorMapper = mock(DriverDescriptorMapper.class);
        DriverLibraryMapper libraryMapper = mock(DriverLibraryMapper.class);
        DriverRuntimeService runtimeService = mock(DriverRuntimeService.class);
        DriverLifecycleCoordinator coordinator = mock(DriverLifecycleCoordinator.class);
        DriverRegistryService registry = mock(DriverRegistryService.class);

        DriverDescriptor descriptor = new DriverDescriptor();
        descriptor.setId(7L);
        descriptor.setDriverKey("custom-driver");
        DriverLibrary library = new DriverLibrary();
        library.setId(11L);
        library.setDriverId(7L);

        when(descriptorMapper.selectOne(any())).thenReturn(descriptor);
        when(libraryMapper.selectList(any())).thenReturn(List.of(library));
        when(libraryMapper.deleteById(11L)).thenReturn(0);
        doAnswer(invocation -> {
            invocation.<Runnable>getArgument(1).run();
            return null;
        }).when(coordinator).execute(eq("custom-driver"), any(Runnable.class));

        DriverCenterServiceImpl service = new DriverCenterServiceImpl(
                descriptorMapper,
                libraryMapper,
                new ObjectMapper(),
                runtimeService,
                coordinator,
                registry);

        assertThrows(BusinessException.class,
                () -> service.removeLibrary("custom-driver", 0));

        verifyNoInteractions(runtimeService);
    }

    private Fixture fixture(List<DriverLibrary> libraries) {
        DriverDescriptorMapper descriptorMapper = mock(DriverDescriptorMapper.class);
        DriverLibraryMapper libraryMapper = mock(DriverLibraryMapper.class);
        DriverRuntimeService runtimeService = mock(DriverRuntimeService.class);
        DriverLifecycleCoordinator coordinator = mock(DriverLifecycleCoordinator.class);
        DriverRegistryService registry = mock(DriverRegistryService.class);
        DriverDescriptor descriptor = new DriverDescriptor();
        descriptor.setId(7L);
        descriptor.setDriverKey("custom-driver");
        descriptor.setName("Custom Driver");
        descriptor.setCustom(1);
        descriptor.setDisabled(0);

        when(descriptorMapper.selectCount(any())).thenReturn(Long.MAX_VALUE);
        when(descriptorMapper.selectOne(any())).thenReturn(descriptor);
        when(descriptorMapper.updateById(any())).thenReturn(1);
        when(libraryMapper.selectList(any())).thenReturn(libraries);
        when(registry.registry()).thenReturn(new DriverRegistry(
                "driver-registry-v1", 3, "1.0.0", List.of(), List.of()));
        doAnswer(invocation -> invocation.<java.util.function.Supplier<?>>getArgument(1).get())
                .when(coordinator).execute(eq("custom-driver"), any(java.util.function.Supplier.class));

        DriverCenterServiceImpl service = new DriverCenterServiceImpl(
                descriptorMapper,
                libraryMapper,
                new ObjectMapper(),
                runtimeService,
                coordinator,
                registry);
        return new Fixture(service, libraryMapper, runtimeService);
    }

    private DriverDTO updateDto(List<DriverLibraryVO> libraries) {
        DriverDTO dto = new DriverDTO();
        dto.setName("Custom Driver");
        dto.setLibraries(libraries);
        return dto;
    }

    private DriverLibraryVO definition(Long id) {
        DriverLibraryVO library = new DriverLibraryVO();
        library.setId(id);
        library.setName("driver.jar");
        library.setType("jar");
        return library;
    }

    private DriverLibrary library(Long id, Long driverId) {
        DriverLibrary library = new DriverLibrary();
        library.setId(id);
        library.setDriverId(driverId);
        library.setName("driver.jar");
        library.setType("jar");
        library.setSize("1 KB");
        library.setStatus("installed");
        library.setPath("drivers/custom-driver/driver.jar");
        library.setFiles("[]");
        library.setSortOrder(0);
        return library;
    }

    private record Fixture(
            DriverCenterServiceImpl service,
            DriverLibraryMapper libraryMapper,
            DriverRuntimeService runtimeService) {
    }
}
