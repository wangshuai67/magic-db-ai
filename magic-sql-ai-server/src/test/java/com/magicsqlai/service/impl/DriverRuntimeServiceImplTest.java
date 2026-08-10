package com.magicsqlai.service.impl;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.magicsqlai.entity.DriverDescriptor;
import com.magicsqlai.entity.DriverLibrary;
import com.magicsqlai.mapper.DriverDescriptorMapper;
import com.magicsqlai.mapper.DriverLibraryMapper;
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

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertNotNull;
import static org.junit.jupiter.api.Assertions.assertTrue;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.verify;

class DriverRuntimeServiceImplTest {

    @TempDir
    Path driversDir;

    @Test
    void installLibraryPrefersMavenCoordsOverJarType() throws Exception {
        HttpServer server = mavenServer();
        server.start();
        try {
            DriverLibraryMapper libraryMapper = mock(DriverLibraryMapper.class);
            DriverRuntimeServiceImpl service = new DriverRuntimeServiceImpl(
                    mock(DriverDescriptorMapper.class),
                    libraryMapper,
                    new ObjectMapper());
            ReflectionTestUtils.setField(service, "driversDir", driversDir.toString());
            ReflectionTestUtils.setField(service, "mavenRepositories", "http://127.0.0.1:" + server.getAddress().getPort() + "/maven");

            DriverDescriptor descriptor = new DriverDescriptor();
            descriptor.setId(7L);
            descriptor.setDriverKey("custom-driver");

            DriverLibrary library = new DriverLibrary();
            library.setId(11L);
            library.setDriverId(7L);
            library.setName("example-driver");
            library.setType("jar");
            library.setStatus("missing");
            library.setMavenCoords("com.example:example-driver:1.0.0");

            DriverLibrary installed = service.installLibrary(descriptor, library);

            assertEquals("maven", installed.getType());
            assertEquals("installed", installed.getStatus());
            assertNotNull(installed.getPath());
            assertTrue(installed.getPath().endsWith("example-driver-1.0.0.jar"));
            assertTrue(Files.isRegularFile(Path.of(installed.getPath())));
            verify(libraryMapper).updateById(library);
        } finally {
            server.stop(0);
        }
    }

    @Test
    void installLibrarySupportsClassifierJarAndUsesPlainPomPath() throws Exception {
        HttpServer server = mavenClassifierServer();
        server.start();
        try {
            DriverLibraryMapper libraryMapper = mock(DriverLibraryMapper.class);
            DriverRuntimeServiceImpl service = new DriverRuntimeServiceImpl(
                    mock(DriverDescriptorMapper.class),
                    libraryMapper,
                    new ObjectMapper());
            ReflectionTestUtils.setField(service, "driversDir", driversDir.toString());
            ReflectionTestUtils.setField(service, "mavenRepositories",
                    "http://127.0.0.1:" + server.getAddress().getPort() + "/maven");

            DriverDescriptor descriptor = new DriverDescriptor();
            descriptor.setId(8L);
            descriptor.setDriverKey("classifier-driver");

            DriverLibrary library = new DriverLibrary();
            library.setId(12L);
            library.setDriverId(8L);
            library.setName("classifier-driver");
            library.setType("maven");
            library.setStatus("missing");
            library.setMavenCoords("com.example:classifier-driver:jar:standalone:2.0.0");

            DriverLibrary installed = service.installLibrary(descriptor, library);

            assertEquals("installed", installed.getStatus());
            assertNotNull(installed.getPath());
            assertTrue(installed.getPath().endsWith("classifier-driver-2.0.0-standalone.jar"));
            assertTrue(Files.isRegularFile(Path.of(installed.getPath())));
            assertTrue(Files.isRegularFile(Path.of(installed.getPath()).resolveSibling("classifier-driver-2.0.0.pom")));
            verify(libraryMapper).updateById(library);
        } finally {
            server.stop(0);
        }
    }

    private HttpServer mavenClassifierServer() throws IOException {
        HttpServer server = HttpServer.create(new InetSocketAddress(InetAddress.getLoopbackAddress(), 0), 0);
        String base = "/maven/com/example/classifier-driver/2.0.0";
        server.createContext(base + "/classifier-driver-2.0.0-standalone.jar",
                exchange -> respond(exchange, new byte[] {4, 5, 6}));
        server.createContext(base + "/classifier-driver-2.0.0.pom", exchange -> respond(exchange, """
                <project>
                  <modelVersion>4.0.0</modelVersion>
                  <groupId>com.example</groupId>
                  <artifactId>classifier-driver</artifactId>
                  <version>2.0.0</version>
                </project>
                """.getBytes(StandardCharsets.UTF_8)));
        return server;
    }

    private HttpServer mavenServer() throws IOException {
        HttpServer server = HttpServer.create(new InetSocketAddress(InetAddress.getLoopbackAddress(), 0), 0);
        String base = "/maven/com/example/example-driver/1.0.0";
        server.createContext(base + "/example-driver-1.0.0.jar", exchange -> respond(exchange, new byte[] {1, 2, 3}));
        server.createContext(base + "/example-driver-1.0.0.pom", exchange -> respond(exchange, """
                <project>
                  <modelVersion>4.0.0</modelVersion>
                  <groupId>com.example</groupId>
                  <artifactId>example-driver</artifactId>
                  <version>1.0.0</version>
                </project>
                """.getBytes(StandardCharsets.UTF_8)));
        return server;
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
