package com.magicsqlai.driver.offline;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.magicsqlai.driver.registry.ArtifactSet;
import com.magicsqlai.driver.registry.DriverRegistryService;
import com.magicsqlai.driver.validation.DriverArtifactVerifier;
import com.magicsqlai.entity.DriverDescriptor;
import com.magicsqlai.entity.DriverLibrary;
import com.magicsqlai.mapper.DriverDescriptorMapper;
import com.magicsqlai.mapper.DriverLibraryMapper;
import com.magicsqlai.service.DriverRuntimeService;
import com.magicsqlai.service.impl.DriverLifecycleCoordinator;
import com.magicsqlai.vo.DriverLibraryVO;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;
import org.springframework.mock.web.MockMultipartFile;

import java.io.InputStream;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.List;
import java.util.function.Supplier;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertTrue;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.doAnswer;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

class DriverOfflinePackageGeneratedBridgeIT {

    @TempDir
    Path driversRoot;

    @Test
    void importsPackageProducedByNodeGenerator() throws Exception {
        Path packagePath = requiredPath("MAGICDB_BRIDGE_PACKAGE");
        Path registryPath = requiredPath("MAGICDB_BRIDGE_REGISTRY");
        ObjectMapper objectMapper = new ObjectMapper();
        DriverRegistryService registry;
        try (InputStream input = Files.newInputStream(registryPath)) {
            registry = DriverRegistryService.load(objectMapper, input);
        }

        DriverDescriptor descriptor = new DriverDescriptor();
        descriptor.setId(7L);
        descriptor.setDriverKey("demo");
        DriverLibrary library = new DriverLibrary();
        library.setId(11L);
        library.setDriverId(7L);
        library.setName("demo-driver");
        library.setVersion("1.0.0");
        library.setType("maven");
        library.setStatus("missing");
        library.setMavenCoords("com.example:demo-driver:1.0.0");
        library.setSortOrder(0);

        DriverDescriptorMapper descriptorMapper = mock(DriverDescriptorMapper.class);
        DriverLibraryMapper libraryMapper = mock(DriverLibraryMapper.class);
        DriverArtifactVerifier verifier = new DriverArtifactVerifier(100, 1024 * 1024);
        DriverLifecycleCoordinator coordinator = mock(DriverLifecycleCoordinator.class);
        DriverRuntimeService runtimeService = mock(DriverRuntimeService.class);
        when(descriptorMapper.selectOne(any())).thenReturn(descriptor);
        when(libraryMapper.selectList(any())).thenReturn(List.of(library));
        when(libraryMapper.updateById(any())).thenReturn(1);
        doAnswer(invocation -> ((Supplier<?>) invocation.getArgument(1)).get())
                .when(coordinator).execute(eq("demo"), any(Supplier.class));

        DriverOfflinePackageService service = new DriverOfflinePackageService(
                descriptorMapper, libraryMapper, objectMapper, registry, verifier,
                coordinator, runtimeService, driversRoot, DriverOfflinePackageService.DEFAULT_LIMITS);
        byte[] packageBytes = Files.readAllBytes(packagePath);
        DriverLibraryVO result = service.importPackage("demo", 0,
                new MockMultipartFile("file", "demo-offline.zip", "application/zip", packageBytes));

        assertEquals("installed", result.getStatus());
        assertTrue(Files.isRegularFile(Path.of(result.getPath())));
        assertTrue(Files.size(Path.of(result.getPath())) > 0);
        verify(libraryMapper).updateById(library);
    }

    private static Path requiredPath(String environmentVariable) {
        String value = System.getenv(environmentVariable);
        assertTrue(value != null && !value.isBlank(), environmentVariable + " must be set by the bridge runner");
        Path path = Path.of(value).toAbsolutePath().normalize();
        assertTrue(Files.isRegularFile(path), environmentVariable + " must point to a regular file");
        return path;
    }
}
