package com.magicsqlai.service.impl;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.magicsqlai.entity.DriverDescriptor;
import com.magicsqlai.entity.DriverLibrary;
import com.magicsqlai.mapper.DriverDescriptorMapper;
import com.magicsqlai.mapper.DriverLibraryMapper;
import com.magicsqlai.service.DriverDownloadTaskProgressListener;
import com.sun.net.httpserver.HttpExchange;
import com.sun.net.httpserver.HttpServer;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;
import org.springframework.test.util.ReflectionTestUtils;

import java.io.IOException;
import java.net.InetAddress;
import java.net.InetSocketAddress;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.List;
import java.util.concurrent.CancellationException;
import java.util.concurrent.CopyOnWriteArrayList;
import java.util.concurrent.atomic.AtomicBoolean;

import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.verify;

class DriverRuntimeDownloadTaskTest {

    @TempDir
    Path driversDir;

    @Test
    void downloadsThroughRealStagesAndAtomicallyInstallsFile() throws Exception {
        HttpServer server = mavenServer();
        server.start();
        try {
            DriverLibraryMapper libraryMapper = mock(DriverLibraryMapper.class);
            DriverRuntimeServiceImpl service = service(libraryMapper, server);
            DriverDescriptor descriptor = descriptor();
            DriverLibrary library = library();
            List<String> stages = new CopyOnWriteArrayList<>();

            DriverLibrary installed = service.installLibraryForTask(descriptor, library,
                    listener(stages, new AtomicBoolean(false)));

            Path jar = Path.of(installed.getPath());
            assertTrue(Files.isRegularFile(jar));
            assertTrue(Files.size(jar) > 0);
            assertFalse(Files.exists(jar.resolveSibling(jar.getFileName() + ".part")));
            assertTrue(stages.containsAll(List.of("RESOLVING", "DOWNLOADING", "VERIFYING", "REGISTERING")));
            verify(libraryMapper).updateById(library);
        } finally {
            server.stop(0);
        }
    }

    @Test
    void cancellationDeletesPartFileWithoutPublishingTarget() throws Exception {
        HttpServer server = mavenServer();
        server.start();
        try {
            DriverRuntimeServiceImpl service = service(mock(DriverLibraryMapper.class), server);
            DriverDescriptor descriptor = descriptor();
            DriverLibrary library = library();
            AtomicBoolean canceled = new AtomicBoolean(false);
            List<String> stages = new CopyOnWriteArrayList<>();
            DriverDownloadTaskProgressListener listener = new DriverDownloadTaskProgressListener() {
                @Override
                public void onStage(String stage, String message, boolean cancelable,
                                    Long completedUnits, Long totalUnits) {
                    stages.add(stage);
                    if ("DOWNLOADING".equals(stage)) {
                        canceled.set(true);
                    }
                }

                @Override
                public boolean isCancellationRequested() {
                    return canceled.get();
                }
            };

            assertThrows(CancellationException.class,
                    () -> service.installLibraryForTask(descriptor, library, listener));

            Path jar = expectedJar();
            assertFalse(Files.exists(jar));
            assertFalse(Files.exists(jar.resolveSibling(jar.getFileName() + ".part")));
            assertTrue(stages.contains("DOWNLOADING"));
        } finally {
            server.stop(0);
        }
    }

    private DriverRuntimeServiceImpl service(DriverLibraryMapper libraryMapper, HttpServer server) {
        DriverRuntimeServiceImpl service = new DriverRuntimeServiceImpl(
                mock(DriverDescriptorMapper.class),
                libraryMapper,
                new ObjectMapper());
        ReflectionTestUtils.setField(service, "driversDir", driversDir.toString());
        ReflectionTestUtils.setField(service, "mavenRepositories",
                "http://127.0.0.1:" + server.getAddress().getPort() + "/maven");
        return service;
    }

    private DriverDescriptor descriptor() {
        DriverDescriptor descriptor = new DriverDescriptor();
        descriptor.setId(7L);
        descriptor.setDriverKey("task-driver");
        descriptor.setName("Task Driver");
        return descriptor;
    }

    private DriverLibrary library() {
        DriverLibrary library = new DriverLibrary();
        library.setId(11L);
        library.setDriverId(7L);
        library.setName("task-driver");
        library.setType("maven");
        library.setStatus("missing");
        library.setMavenCoords("com.example:task-driver:1.0.0");
        return library;
    }

    private DriverDownloadTaskProgressListener listener(List<String> stages, AtomicBoolean canceled) {
        return new DriverDownloadTaskProgressListener() {
            @Override
            public void onStage(String stage, String message, boolean cancelable,
                                Long completedUnits, Long totalUnits) {
                stages.add(stage);
            }

            @Override
            public boolean isCancellationRequested() {
                return canceled.get();
            }
        };
    }

    private HttpServer mavenServer() throws IOException {
        HttpServer server = HttpServer.create(new InetSocketAddress(InetAddress.getLoopbackAddress(), 0), 0);
        String base = "/maven/com/example/task-driver/1.0.0";
        server.createContext(base + "/task-driver-1.0.0.jar",
                exchange -> respond(exchange, new byte[] {1, 2, 3, 4}));
        server.createContext(base + "/task-driver-1.0.0.pom", exchange -> respond(exchange, """
                <project>
                  <modelVersion>4.0.0</modelVersion>
                  <groupId>com.example</groupId>
                  <artifactId>task-driver</artifactId>
                  <version>1.0.0</version>
                </project>
                """.getBytes(StandardCharsets.UTF_8)));
        return server;
    }

    private Path expectedJar() {
        return driversDir.resolve("task-driver/maven/com/example/task-driver/1.0.0/task-driver-1.0.0.jar")
                .toAbsolutePath().normalize();
    }

    private void respond(HttpExchange exchange, byte[] body) throws IOException {
        exchange.sendResponseHeaders(200, body.length);
        try (var out = exchange.getResponseBody()) {
            out.write(body);
        } finally {
            exchange.close();
        }
    }
}