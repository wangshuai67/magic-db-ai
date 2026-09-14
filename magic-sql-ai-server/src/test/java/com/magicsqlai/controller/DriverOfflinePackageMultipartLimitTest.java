package com.magicsqlai.controller;

import com.magicsqlai.driver.offline.DriverOfflinePackageService;
import com.magicsqlai.vo.DriverLibraryVO;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.autoconfigure.EnableAutoConfiguration;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.test.web.server.LocalServerPort;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.context.annotation.Import;
import org.springframework.test.context.ActiveProfiles;

import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.nio.ByteBuffer;
import java.nio.channels.SeekableByteChannel;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.StandardOpenOption;
import java.time.Duration;
import java.util.concurrent.atomic.AtomicLong;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.reset;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

@ActiveProfiles("test")
@SpringBootTest(
        classes = DriverOfflinePackageMultipartLimitTest.TestApplication.class,
        webEnvironment = SpringBootTest.WebEnvironment.RANDOM_PORT)
class DriverOfflinePackageMultipartLimitTest {

    private static final long MAX_FILE_BYTES = 128L * 1024 * 1024;

    @LocalServerPort
    int port;

    @Autowired
    DriverOfflinePackageService service;

    private final AtomicLong receivedFileSize = new AtomicLong(-1);

    @BeforeEach
    void setUp() {
        reset(service);
        receivedFileSize.set(-1);
        DriverLibraryVO library = new DriverLibraryVO();
        library.setId(42L);
        library.setType("maven");
        library.setStatus("installed");
        when(service.importPackage(eq("demo"), eq(0), any())).thenAnswer(invocation -> {
            receivedFileSize.set(invocation.getArgument(2,
                    org.springframework.web.multipart.MultipartFile.class).getSize());
            return library;
        });
    }

    @Test
    void acceptsMaximumOfflineZipIncludingMultipartEnvelope() throws Exception {
        Path upload = Files.createTempFile("offline-package-limit-", ".zip");
        try {
            try (SeekableByteChannel channel = Files.newByteChannel(upload,
                    StandardOpenOption.WRITE)) {
                channel.position(MAX_FILE_BYTES - 1);
                channel.write(ByteBuffer.wrap(new byte[]{0}));
            }
            String boundary = "MagicDbOfflineBoundary";
            byte[] prefix = ("--" + boundary + "\r\n"
                    + "Content-Disposition: form-data; name=\"file\"; filename=\"offline.zip\"\r\n"
                    + "Content-Type: application/zip\r\n\r\n").getBytes(StandardCharsets.US_ASCII);
            byte[] suffix = ("\r\n--" + boundary + "--\r\n")
                    .getBytes(StandardCharsets.US_ASCII);
            HttpRequest request = HttpRequest.newBuilder()
                    .uri(URI.create("http://127.0.0.1:" + port
                            + "/api/drivers/demo/libraries/0/offline-package"))
                    .timeout(Duration.ofMinutes(2))
                    .header("Content-Type", "multipart/form-data; boundary=" + boundary)
                    .POST(HttpRequest.BodyPublishers.concat(
                            HttpRequest.BodyPublishers.ofByteArray(prefix),
                            HttpRequest.BodyPublishers.ofFile(upload),
                            HttpRequest.BodyPublishers.ofByteArray(suffix)))
                    .build();

            HttpResponse<String> response = HttpClient.newBuilder()
                    .connectTimeout(Duration.ofSeconds(10))
                    .build()
                    .send(request, HttpResponse.BodyHandlers.ofString());

            assertEquals(200, response.statusCode(), response.body());
            verify(service).importPackage(eq("demo"), eq(0), any());
            assertEquals(MAX_FILE_BYTES, receivedFileSize.get());
        } finally {
            upload.toFile().deleteOnExit();
        }
    }

    @Configuration(proxyBeanMethods = false)
    @EnableAutoConfiguration
    @Import(DriverOfflinePackageController.class)
    static class TestApplication {
        @Bean
        DriverOfflinePackageService driverOfflinePackageService() {
            return mock(DriverOfflinePackageService.class);
        }
    }
}
