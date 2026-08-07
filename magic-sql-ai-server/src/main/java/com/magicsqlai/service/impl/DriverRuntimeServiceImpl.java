package com.magicsqlai.service.impl;

import com.baomidou.mybatisplus.core.conditions.query.LambdaQueryWrapper;
import com.fasterxml.jackson.core.type.TypeReference;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.magicsqlai.common.BusinessException;
import com.magicsqlai.entity.DriverDescriptor;
import com.magicsqlai.entity.DriverLibrary;
import com.magicsqlai.mapper.DriverDescriptorMapper;
import com.magicsqlai.mapper.DriverLibraryMapper;
import com.magicsqlai.service.DriverDownloadTaskProgressListener;
import com.magicsqlai.service.DriverRuntimeService;
import com.magicsqlai.vo.DriverFileInfoVO;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Service;
import org.springframework.web.multipart.MultipartFile;
import org.w3c.dom.Document;
import org.w3c.dom.Element;
import org.w3c.dom.Node;
import org.w3c.dom.NodeList;

import javax.xml.parsers.DocumentBuilderFactory;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.URI;
import java.net.URL;
import java.net.URLClassLoader;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.nio.file.AtomicMoveNotSupportedException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.StandardCopyOption;
import java.nio.file.StandardOpenOption;
import java.security.MessageDigest;
import java.sql.Driver;
import java.time.Duration;
import java.util.ArrayList;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.ServiceLoader;
import java.util.Set;
import java.util.concurrent.CancellationException;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicLong;
import java.util.concurrent.locks.ReentrantLock;
import java.util.jar.JarEntry;
import java.util.jar.JarFile;
import java.util.regex.Pattern;

@Slf4j
@Service
@RequiredArgsConstructor
public class DriverRuntimeServiceImpl implements DriverRuntimeService {

    private static final TypeReference<List<DriverFileInfoVO>> FILE_LIST = new TypeReference<>() {};
    private static final Pattern SAFE_FILE = Pattern.compile("[^a-zA-Z0-9._-]+");
    private static final int MAX_DEPENDENCY_DEPTH = 2;

    private final DriverDescriptorMapper descriptorMapper;
    private final DriverLibraryMapper libraryMapper;
    private final ObjectMapper objectMapper;
    private final HttpClient httpClient = HttpClient.newBuilder()
            .connectTimeout(Duration.ofSeconds(20))
            .followRedirects(HttpClient.Redirect.NORMAL)
            .build();
    private final Map<String, URLClassLoader> loaderCache = new ConcurrentHashMap<>();
    private final Map<Path, ReentrantLock> downloadLocks = new ConcurrentHashMap<>();

    @Value("${app.drivers.dir:./drivers}")
    private String driversDir;

    @Value("${app.drivers.maven-repositories:https://repo1.maven.org/maven2,https://maven.aliyun.com/repository/public}")
    private String mavenRepositories;

    @Override
    public DriverLibrary installLibrary(DriverDescriptor descriptor, DriverLibrary library) {
        if (library == null) {
            throw new BusinessException("驱动库不存在");
        }
        if ("installed".equals(library.getStatus()) && hasUsablePath(library)) {
            return library;
        }
        if (hasMavenCoords(library)) {
            installMavenLibrary(descriptor, library);
            library.setType("maven");
        } else if ("jar".equalsIgnoreCase(library.getType())) {
            installJarLibrary(descriptor, library);
        } else {
            installMavenLibrary(descriptor, library);
        }
        library.setStatus("installed");
        libraryMapper.updateById(library);
        invalidate(descriptor.getDriverKey());
        return library;
    }

    @Override
    public DriverLibrary installLibraryForTask(DriverDescriptor descriptor, DriverLibrary library,
                                               DriverDownloadTaskProgressListener listener) {
        if (library == null) {
            throw new BusinessException("驱动库不存在");
        }
        if (listener == null) {
            throw new IllegalArgumentException("Driver download task listener is required");
        }

        AtomicLong downloadedBytes = new AtomicLong();
        listener.onStage("RESOLVING", "正在解析驱动和 Maven 依赖", true, 0L, null);
        checkTaskCanceled(listener);

        if ("installed".equals(library.getStatus()) && hasUsablePath(library)) {
            listener.onStage("VERIFYING", "驱动文件已存在，正在校验可用性", true, 0L, null);
        } else if (hasMavenCoords(library)) {
            installMavenLibraryForTask(descriptor, library, listener, downloadedBytes);
            library.setType("maven");
        } else if ("jar".equalsIgnoreCase(library.getType())) {
            listener.onStage("VERIFYING", "正在校验本地 JAR 文件", true, 0L, null);
            installJarLibrary(descriptor, library);
        } else {
            installMavenLibraryForTask(descriptor, library, listener, downloadedBytes);
            library.setType("maven");
        }

        checkTaskCanceled(listener);
        listener.onStage("REGISTERING", "正在注册驱动并刷新运行时", false,
                downloadedBytes.get(), null);
        library.setStatus("installed");
        libraryMapper.updateById(library);
        invalidate(descriptor.getDriverKey());
        return library;
    }
    @Override
    public DriverLibrary storeUploadedJar(DriverDescriptor descriptor, MultipartFile file, int sortOrder) {
        if (file == null || file.isEmpty()) {
            throw new BusinessException("上传文件为空");
        }
        String original = file.getOriginalFilename() == null ? "driver.jar" : file.getOriginalFilename();
        if (!original.toLowerCase(Locale.ROOT).endsWith(".jar")) {
            throw new BusinessException("只支持上传 .jar 文件");
        }
        try {
            Path targetDir = driverDir(descriptor.getDriverKey()).resolve("uploads");
            Files.createDirectories(targetDir);
            String filename = System.currentTimeMillis() + "-" + safeFilename(original);
            Path target = targetDir.resolve(filename);
            try (InputStream in = file.getInputStream()) {
                Files.copy(in, target, StandardCopyOption.REPLACE_EXISTING);
            }
            DriverFileInfoVO info = fileInfo(target);
            DriverLibrary library = new DriverLibrary();
            library.setDriverId(descriptor.getId());
            library.setName(original);
            library.setType("jar");
            library.setVersion("");
            library.setSize(info.getSize());
            library.setStatus("installed");
            library.setPath(target.toAbsolutePath().toString());
            library.setMavenCoords("");
            library.setFiles(writeFiles(List.of(info)));
            library.setSortOrder(sortOrder);
            libraryMapper.insert(library);
            invalidate(descriptor.getDriverKey());
            return library;
        } catch (Exception e) {
            throw new BusinessException("上传 JAR 失败: " + rootMessage(e), e);
        }
    }

    @Override
    public List<String> findDriverClasses(DriverDescriptor descriptor, List<DriverLibrary> libraries) {
        LinkedHashMap<String, Boolean> classes = new LinkedHashMap<>();
        String driverClass = descriptor.getDriverClass();
        if (driverClass != null && !driverClass.isBlank()) {
            classes.put(driverClass, Boolean.TRUE);
        }
        if (classAvailable(driverClass, Thread.currentThread().getContextClassLoader())) {
            return new ArrayList<>(classes.keySet());
        }
        ClassLoader loader = buildClassLoader(descriptor.getDriverKey(), libraries);
        if (loader != null) {
            classes.putAll(scanDriverClasses(loader, libraries));
            if (classAvailable(driverClass, loader)) {
                classes.put(driverClass, Boolean.TRUE);
            }
        }
        fallbackClasses(driverClass).forEach(c -> classes.put(c, Boolean.TRUE));
        return classes.keySet().stream().filter(s -> s != null && !s.isBlank()).toList();
    }

    @Override
    public ClassLoader getDriverClassLoader(String dbType, String driverClass) {
        return getDriverClassLoader(null, dbType, driverClass);
    }

    @Override
    public ClassLoader getDriverClassLoader(String driverKey, String dbType, String driverClass) {
        DriverDescriptor descriptor = null;
        String requestedKey = normalizeKey(driverKey);
        if (!requestedKey.isBlank()) {
            descriptor = descriptorMapper.selectOne(new LambdaQueryWrapper<DriverDescriptor>()
                    .eq(DriverDescriptor::getDriverKey, requestedKey)
                    .eq(DriverDescriptor::getDisabled, 0)
                    .last("LIMIT 1"));
        }

        String key = normalizeKey(dbType);
        if (descriptor == null && key.isBlank()) {
            return null;
        }

        if (descriptor == null) {
            descriptor = descriptorMapper.selectOne(new LambdaQueryWrapper<DriverDescriptor>()
                    .eq(DriverDescriptor::getDriverKey, key)
                    .eq(DriverDescriptor::getDisabled, 0)
                    .last("LIMIT 1"));
        }
        if (descriptor == null && driverClass != null && !driverClass.isBlank()) {
            descriptor = descriptorMapper.selectOne(new LambdaQueryWrapper<DriverDescriptor>()
                    .eq(DriverDescriptor::getDriverClass, driverClass)
                    .eq(DriverDescriptor::getDisabled, 0)
                    .last("LIMIT 1"));
        }
        if (descriptor == null) {
            return null;
        }
        List<DriverLibrary> libraries = libraries(descriptor.getId());
        String resolvedDriverKey = descriptor.getDriverKey();
        ClassLoader loader = loaderCache.computeIfAbsent(resolvedDriverKey, ignored -> buildClassLoader(resolvedDriverKey, libraries));
        if (loader != null && classAvailable(driverClass, loader)) {
            return loader;
        }
        return null;
    }

    @Override
    public void deleteLibraryFiles(DriverLibrary library) {
        List<DriverFileInfoVO> files = readFiles(library);
        Path root = rootDir().toAbsolutePath().normalize();
        for (DriverFileInfoVO file : files) {
            deleteIfUnderRoot(root, file.getPath());
        }
        deleteIfUnderRoot(root, library.getPath());
    }

    @Override
    public void invalidate(String driverKey) {
        URLClassLoader old = loaderCache.remove(driverKey);
        if (old != null) {
            try {
                old.close();
            } catch (Exception ignored) {
            }
        }
    }

    @Override
    public List<DriverFileInfoVO> readFiles(DriverLibrary library) {
        if (library == null || library.getFiles() == null || library.getFiles().isBlank()) {
            return List.of();
        }
        try {
            return objectMapper.readValue(library.getFiles(), FILE_LIST);
        } catch (Exception e) {
            return List.of();
        }
    }

    private void installMavenLibraryForTask(DriverDescriptor descriptor, DriverLibrary library,
                                            DriverDownloadTaskProgressListener listener,
                                            AtomicLong downloadedBytes) {
        String coords = library.getMavenCoords();
        if (coords == null || coords.isBlank()) {
            throw new BusinessException("Maven 坐标不能为空");
        }
        try {
            List<Path> jars = new ArrayList<>();
            downloadArtifactForTask(coords.trim(), driverDir(descriptor.getDriverKey()).resolve("maven"),
                    jars, new HashSet<>(), 0, listener, downloadedBytes);
            if (jars.isEmpty()) {
                throw new BusinessException("未下载到 JAR 文件");
            }
            checkTaskCanceled(listener);
            listener.onStage("VERIFYING", "正在校验驱动文件完整性", true,
                    downloadedBytes.get(), null);
            List<DriverFileInfoVO> files = jars.stream().map(this::fileInfo).toList();
            library.setPath(jars.get(0).toAbsolutePath().toString());
            library.setSize(formatSize(jars.stream().mapToLong(this::fileSize).sum()));
            library.setFiles(writeFiles(files));
        } catch (CancellationException e) {
            throw e;
        } catch (BusinessException e) {
            throw e;
        } catch (Exception e) {
            throw new BusinessException("下载 Maven 驱动失败: " + rootMessage(e), e);
        }
    }

    private void downloadArtifactForTask(String coords, Path baseDir, List<Path> jars, Set<String> seen,
                                         int depth, DriverDownloadTaskProgressListener listener,
                                         AtomicLong downloadedBytes) throws Exception {
        checkTaskCanceled(listener);
        if (depth > MAX_DEPENDENCY_DEPTH || !seen.add(coords)) {
            return;
        }
        MavenCoord coord = MavenCoord.parse(coords);
        Path artifactDir = baseDir.resolve(coord.groupId.replace('.', '/')).resolve(coord.artifactId).resolve(coord.version);
        Files.createDirectories(artifactDir);
        Path jar = artifactDir.resolve(coord.fileName("jar"));
        downloadIfMissingForTask(coord.path("jar"), jar, listener, downloadedBytes);
        jars.add(jar);

        Path pom = artifactDir.resolve(coord.artifactId + "-" + coord.version + ".pom");
        try {
            downloadIfMissingForTask(coord.path("pom"), pom, listener, downloadedBytes);
            for (String dependency : parseDependencies(pom, coord, baseDir)) {
                downloadArtifactForTask(dependency, baseDir, jars, seen, depth + 1, listener, downloadedBytes);
            }
        } catch (CancellationException e) {
            throw e;
        } catch (Exception e) {
            String warning = "可选依赖解析失败 " + coords + ": " + rootMessage(e);
            listener.onWarning(warning);
            log.warn("{}", warning);
        }
    }

    private void downloadIfMissingForTask(String artifactPath, Path target,
                                          DriverDownloadTaskProgressListener listener,
                                          AtomicLong downloadedBytes) throws Exception {
        Path normalizedTarget = target.toAbsolutePath().normalize();
        ReentrantLock lock = downloadLocks.computeIfAbsent(normalizedTarget, ignored -> new ReentrantLock());
        try {
            lock.lockInterruptibly();
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
            throw new CancellationException("驱动下载已取消");
        }
        try {
            checkTaskCanceled(listener);
            if (Files.isRegularFile(normalizedTarget) && Files.size(normalizedTarget) > 0) {
                return;
            }
            Files.createDirectories(normalizedTarget.getParent());
            Path part = normalizedTarget.resolveSibling(normalizedTarget.getFileName() + ".part");
            Files.deleteIfExists(part);
            Exception last = null;
            for (String repo : repositories()) {
                checkTaskCanceled(listener);
                URI uri = URI.create(repo.replaceAll("/+$", "") + "/" + artifactPath);
                listener.onStage("DOWNLOADING", "正在下载 " + normalizedTarget.getFileName(), true,
                        downloadedBytes.get(), null);
                try {
                    HttpRequest request = HttpRequest.newBuilder(uri)
                            .timeout(Duration.ofSeconds(60))
                            .GET()
                            .build();
                    HttpResponse<InputStream> response = httpClient.send(request, HttpResponse.BodyHandlers.ofInputStream());
                    if (response.statusCode() < 200 || response.statusCode() >= 300) {
                        response.body().close();
                        last = new IllegalStateException("HTTP " + response.statusCode() + " " + redactedUri(uri));
                        Files.deleteIfExists(part);
                        continue;
                    }

                    long lastReportedBytes = downloadedBytes.get();
                    long lastReportedAt = System.nanoTime();
                    try (InputStream input = response.body();
                         OutputStream output = Files.newOutputStream(part,
                                 StandardOpenOption.CREATE, StandardOpenOption.TRUNCATE_EXISTING, StandardOpenOption.WRITE)) {
                        byte[] buffer = new byte[64 * 1024];
                        int read;
                        while ((read = input.read(buffer)) >= 0) {
                            checkTaskCanceled(listener);
                            if (read == 0) {
                                continue;
                            }
                            output.write(buffer, 0, read);
                            long currentBytes = downloadedBytes.addAndGet(read);
                            long now = System.nanoTime();
                            if (currentBytes - lastReportedBytes >= 1024 * 1024
                                    || now - lastReportedAt >= TimeUnit.SECONDS.toNanos(1)) {
                                listener.onStage("DOWNLOADING", "正在下载 " + normalizedTarget.getFileName(), true,
                                        currentBytes, null);
                                lastReportedBytes = currentBytes;
                                lastReportedAt = now;
                            }
                        }
                    }
                    checkTaskCanceled(listener);
                    if (!Files.isRegularFile(part) || Files.size(part) <= 0) {
                        throw new IllegalStateException("下载结果为空: " + normalizedTarget.getFileName());
                    }
                    moveAtomically(part, normalizedTarget);
                    return;
                } catch (CancellationException e) {
                    Files.deleteIfExists(part);
                    throw e;
                } catch (InterruptedException e) {
                    Thread.currentThread().interrupt();
                    Files.deleteIfExists(part);
                    throw new CancellationException("驱动下载已取消");
                } catch (Exception e) {
                    last = e;
                    Files.deleteIfExists(part);
                }
            }
            throw last == null ? new IllegalStateException("下载失败: " + artifactPath) : last;
        } finally {
            lock.unlock();
        }
    }

    private void moveAtomically(Path part, Path target) throws Exception {
        try {
            Files.move(part, target, StandardCopyOption.ATOMIC_MOVE, StandardCopyOption.REPLACE_EXISTING);
        } catch (AtomicMoveNotSupportedException e) {
            Files.move(part, target, StandardCopyOption.REPLACE_EXISTING);
        }
    }

    private void checkTaskCanceled(DriverDownloadTaskProgressListener listener) {
        if (listener.isCancellationRequested() || Thread.currentThread().isInterrupted()) {
            throw new CancellationException("驱动下载已取消");
        }
    }

    private String redactedUri(URI uri) {
        if (uri.getHost() == null) {
            return uri.getScheme() + "://***" + (uri.getPath() == null ? "" : uri.getPath());
        }
        int port = uri.getPort();
        return uri.getScheme() + "://" + uri.getHost() + (port > 0 ? ":" + port : "")
                + (uri.getPath() == null ? "" : uri.getPath());
    }
    private void installJarLibrary(DriverDescriptor descriptor, DriverLibrary library) {
        if (library.getPath() == null || library.getPath().isBlank()) {
            throw new BusinessException("JAR 库需要先上传文件");
        }
        Path jar = Path.of(library.getPath());
        if (!Files.isRegularFile(jar)) {
            throw new BusinessException("JAR 文件不存在: " + library.getPath());
        }
        DriverFileInfoVO info = fileInfo(jar);
        library.setSize(info.getSize());
        library.setFiles(writeFiles(List.of(info)));
    }

    private void installMavenLibrary(DriverDescriptor descriptor, DriverLibrary library) {
        String coords = library.getMavenCoords();
        if (coords == null || coords.isBlank()) {
            throw new BusinessException("Maven 坐标不能为空");
        }
        try {
            List<Path> jars = new ArrayList<>();
            downloadArtifact(coords.trim(), driverDir(descriptor.getDriverKey()).resolve("maven"), jars, new HashSet<>(), 0);
            if (jars.isEmpty()) {
                throw new BusinessException("未下载到 JAR 文件");
            }
            List<DriverFileInfoVO> files = jars.stream().map(this::fileInfo).toList();
            library.setPath(jars.get(0).toAbsolutePath().toString());
            library.setSize(formatSize(jars.stream().mapToLong(this::fileSize).sum()));
            library.setFiles(writeFiles(files));
        } catch (BusinessException e) {
            throw e;
        } catch (Exception e) {
            throw new BusinessException("下载 Maven 驱动失败: " + rootMessage(e), e);
        }
    }

    private void downloadArtifact(String coords, Path baseDir, List<Path> jars, Set<String> seen, int depth) throws Exception {
        if (depth > MAX_DEPENDENCY_DEPTH || !seen.add(coords)) {
            return;
        }
        MavenCoord coord = MavenCoord.parse(coords);
        Path artifactDir = baseDir.resolve(coord.groupId.replace('.', '/')).resolve(coord.artifactId).resolve(coord.version);
        Files.createDirectories(artifactDir);
        Path jar = artifactDir.resolve(coord.fileName("jar"));
        downloadIfMissing(coord.path("jar"), jar);
        jars.add(jar);

        Path pom = artifactDir.resolve(coord.artifactId + "-" + coord.version + ".pom");
        try {
            downloadIfMissing(coord.path("pom"), pom);
            for (String dependency : parseDependencies(pom, coord, baseDir)) {
                downloadArtifact(dependency, baseDir, jars, seen, depth + 1);
            }
        } catch (Exception e) {
            log.warn("Failed to resolve Maven dependencies for {}: {}", coords, e.getMessage());
        }
    }

    private void downloadIfMissing(String artifactPath, Path target) throws Exception {
        if (Files.isRegularFile(target) && Files.size(target) > 0) {
            return;
        }
        Files.createDirectories(target.getParent());
        Exception last = null;
        for (String repo : repositories()) {
            URI uri = URI.create(repo.replaceAll("/+$", "") + "/" + artifactPath);
            try {
                HttpRequest request = HttpRequest.newBuilder(uri)
                        .timeout(Duration.ofSeconds(60))
                        .GET()
                        .build();
                HttpResponse<Path> response = httpClient.send(request, HttpResponse.BodyHandlers.ofFile(target));
                if (response.statusCode() >= 200 && response.statusCode() < 300 && Files.size(target) > 0) {
                    return;
                }
                last = new IllegalStateException("HTTP " + response.statusCode() + " " + uri);
                Files.deleteIfExists(target);
            } catch (Exception e) {
                last = e;
                Files.deleteIfExists(target);
            }
        }
        throw last == null ? new IllegalStateException("下载失败: " + artifactPath) : last;
    }

    private List<String> parseDependencies(Path pom, MavenCoord owner, Path baseDir) throws Exception {
        MavenModel model = parseMavenModel(pom, owner, baseDir);
        DocumentBuilderFactory factory = DocumentBuilderFactory.newInstance();
        factory.setFeature("http://apache.org/xml/features/disallow-doctype-decl", true);
        Document document = factory.newDocumentBuilder().parse(pom.toFile());
        NodeList nodes = document.getElementsByTagName("dependency");
        List<String> dependencies = new ArrayList<>();
        for (int i = 0; i < nodes.getLength(); i++) {
            Node node = nodes.item(i);
            if (!(node instanceof Element element)) continue;
            String scope = childText(element, "scope");
            String optional = childText(element, "optional");
            if ("test".equals(scope) || "provided".equals(scope) || "system".equals(scope) || "true".equals(optional)) {
                continue;
            }
            String groupId = resolveProperty(childText(element, "groupId"), owner, model.properties);
            String artifactId = resolveProperty(childText(element, "artifactId"), owner, model.properties);
            String version = resolveProperty(childText(element, "version"), owner, model.properties);
            if (version.isBlank() || version.contains("$")) {
                version = model.dependencyManagement.getOrDefault(groupId + ":" + artifactId, "");
            }
            if (!groupId.isBlank() && !artifactId.isBlank() && !version.isBlank() && !version.contains("$")) {
                dependencies.add(groupId + ":" + artifactId + ":" + version);
            }
        }
        return dependencies;
    }

    private Map<String, Boolean> scanDriverClasses(ClassLoader loader, List<DriverLibrary> libraries) {
        LinkedHashMap<String, Boolean> classes = new LinkedHashMap<>();
        try {
            ServiceLoader.load(Driver.class, loader).forEach(driver -> classes.put(driver.getClass().getName(), Boolean.TRUE));
        } catch (Throwable e) {
            log.debug("ServiceLoader driver scan failed: {}", e.getMessage());
        }
        for (Path jar : jarPaths(libraries)) {
            scanServiceFile(jar, classes);
        }
        return classes;
    }

    private void scanServiceFile(Path jar, Map<String, Boolean> classes) {
        try (JarFile jarFile = new JarFile(jar.toFile())) {
            JarEntry entry = jarFile.getJarEntry("META-INF/services/java.sql.Driver");
            if (entry == null) {
                return;
            }
            try (InputStream in = jarFile.getInputStream(entry)) {
                String text = new String(in.readAllBytes());
                for (String line : text.split("\\R")) {
                    String value = line.split("#", 2)[0].trim();
                    if (!value.isBlank()) {
                        classes.put(value, Boolean.TRUE);
                    }
                }
            }
        } catch (Exception e) {
            log.debug("Failed to scan driver service file {}: {}", jar, e.getMessage());
        }
    }

    private URLClassLoader buildClassLoader(String driverKey, List<DriverLibrary> libraries) {
        try {
            List<URL> urls = new ArrayList<>();
            for (Path path : jarPaths(libraries)) {
                urls.add(path.toUri().toURL());
            }
            if (urls.isEmpty()) {
                return null;
            }
            return new URLClassLoader(urls.toArray(URL[]::new), DriverRuntimeServiceImpl.class.getClassLoader());
        } catch (Exception e) {
            log.warn("Failed to build driver ClassLoader for {}: {}", driverKey, e.getMessage());
            return null;
        }
    }

    private List<Path> jarPaths(List<DriverLibrary> libraries) {
        List<Path> paths = new ArrayList<>();
        for (DriverLibrary library : libraries) {
            if (!"installed".equals(library.getStatus())) {
                continue;
            }
            addJarPath(paths, library.getPath());
            for (DriverFileInfoVO file : readFiles(library)) {
                if ("jar".equalsIgnoreCase(file.getType())) {
                    addJarPath(paths, file.getPath());
                }
            }
        }
        return paths.stream().distinct().toList();
    }

    private void addJarPath(List<Path> paths, String value) {
        if (value == null || value.isBlank() || value.startsWith("classpath:")) {
            return;
        }
        Path path = Path.of(value);
        if (Files.isRegularFile(path) && path.getFileName().toString().toLowerCase(Locale.ROOT).endsWith(".jar")) {
            paths.add(path.toAbsolutePath().normalize());
        }
    }

    private List<DriverLibrary> libraries(Long driverId) {
        return libraryMapper.selectList(new LambdaQueryWrapper<DriverLibrary>()
                .eq(DriverLibrary::getDriverId, driverId)
                .orderByAsc(DriverLibrary::getSortOrder)
                .orderByAsc(DriverLibrary::getId));
    }

    private boolean hasUsablePath(DriverLibrary library) {
        return !jarPaths(List.of(library)).isEmpty() || (library.getPath() != null && library.getPath().startsWith("classpath:"));
    }

    private boolean hasMavenCoords(DriverLibrary library) {
        return library != null && library.getMavenCoords() != null && !library.getMavenCoords().isBlank();
    }

    private boolean classAvailable(String className, ClassLoader loader) {
        if (className == null || className.isBlank()) {
            return false;
        }
        try {
            Class.forName(className, true, loader == null ? DriverRuntimeServiceImpl.class.getClassLoader() : loader);
            return true;
        } catch (Throwable ignored) {
            return false;
        }
    }

    private List<String> fallbackClasses(String driverClass) {
        return switch (driverClass == null ? "" : driverClass) {
            case "com.mysql.cj.jdbc.Driver" -> List.of("com.mysql.jdbc.Driver");
            case "oracle.jdbc.OracleDriver" -> List.of("oracle.jdbc.driver.OracleDriver");
            case "com.clickhouse.jdbc.ClickHouseDriver" -> List.of("ru.yandex.clickhouse.ClickHouseDriver");
            default -> List.of();
        };
    }

    private DriverFileInfoVO fileInfo(Path file) {
        DriverFileInfoVO info = new DriverFileInfoVO();
        info.setName(file.getFileName().toString());
        info.setPath(file.toAbsolutePath().normalize().toString());
        info.setSize(formatSize(fileSize(file)));
        info.setSha256(sha256(file));
        info.setType(file.getFileName().toString().toLowerCase(Locale.ROOT).endsWith(".jar") ? "jar" : "other");
        return info;
    }

    private long fileSize(Path file) {
        try {
            return Files.size(file);
        } catch (Exception e) {
            return 0;
        }
    }

    private String sha256(Path file) {
        try (InputStream in = Files.newInputStream(file)) {
            MessageDigest digest = MessageDigest.getInstance("SHA-256");
            byte[] buf = new byte[8192];
            int len;
            while ((len = in.read(buf)) >= 0) {
                digest.update(buf, 0, len);
            }
            StringBuilder sb = new StringBuilder();
            for (byte b : digest.digest()) {
                sb.append(String.format("%02x", b));
            }
            return sb.toString();
        } catch (Exception e) {
            return "";
        }
    }

    private String writeFiles(List<DriverFileInfoVO> files) {
        try {
            return objectMapper.writeValueAsString(files);
        } catch (Exception e) {
            throw new BusinessException("驱动文件信息序列化失败: " + e.getMessage());
        }
    }

    private Path rootDir() {
        return Path.of(driversDir).toAbsolutePath().normalize();
    }

    private Path driverDir(String driverKey) {
        return rootDir().resolve(normalizeKey(driverKey));
    }

    private String safeFilename(String name) {
        return SAFE_FILE.matcher(Path.of(name).getFileName().toString()).replaceAll("-");
    }

    private List<String> repositories() {
        return List.of(mavenRepositories.split(",")).stream()
                .map(String::trim)
                .filter(s -> !s.isBlank())
                .toList();
    }

    private String normalizeKey(String value) {
        return value == null ? "" : value.trim().toLowerCase(Locale.ROOT).replace('_', '-');
    }

    private void deleteIfUnderRoot(Path root, String value) {
        if (value == null || value.isBlank() || value.startsWith("classpath:")) {
            return;
        }
        try {
            Path path = Path.of(value).toAbsolutePath().normalize();
            if (path.startsWith(root) && Files.isRegularFile(path)) {
                Files.deleteIfExists(path);
            }
        } catch (Exception e) {
            log.warn("Failed to delete driver file {}: {}", value, e.getMessage());
        }
    }

    private String formatSize(long bytes) {
        if (bytes <= 0) return "";
        if (bytes < 1024) return bytes + " B";
        double kb = bytes / 1024.0;
        if (kb < 1024) return String.format(Locale.ROOT, "%.1f KB", kb);
        double mb = kb / 1024.0;
        return String.format(Locale.ROOT, "%.1f MB", mb);
    }

    private String rootMessage(Throwable e) {
        Throwable root = e;
        while (root.getCause() != null && root.getCause() != root) {
            root = root.getCause();
        }
        return root.getMessage() == null ? e.getMessage() : root.getMessage();
    }

    private String childText(Element element, String name) {
        NodeList nodes = element.getElementsByTagName(name);
        if (nodes.getLength() == 0) return "";
        String text = nodes.item(0).getTextContent();
        return text == null ? "" : text.trim();
    }

    private MavenModel parseMavenModel(Path pom, MavenCoord owner, Path baseDir) throws Exception {
        Map<String, String> ownProperties = new LinkedHashMap<>();
        Map<String, String> ownDependencyManagement = new LinkedHashMap<>();

        DocumentBuilderFactory factory = DocumentBuilderFactory.newInstance();
        factory.setFeature("http://apache.org/xml/features/disallow-doctype-decl", true);
        Document document = factory.newDocumentBuilder().parse(pom.toFile());

        NodeList propNodes = document.getElementsByTagName("properties");
        for (int i = 0; i < propNodes.getLength(); i++) {
            Node node = propNodes.item(i);
            if (!(node instanceof Element element)) continue;
            NodeList children = element.getChildNodes();
            for (int j = 0; j < children.getLength(); j++) {
                Node child = children.item(j);
                if (child instanceof Element childElement) {
                    String name = childElement.getTagName();
                    String value = childElement.getTextContent();
                    if (name != null && value != null) {
                        ownProperties.put(name.trim(), value.trim());
                    }
                }
            }
        }
        ownProperties.put("project.version", owner.version);
        ownProperties.put("pom.version", owner.version);

        NodeList dmNodes = document.getElementsByTagName("dependencyManagement");
        for (int i = 0; i < dmNodes.getLength(); i++) {
            Node node = dmNodes.item(i);
            if (!(node instanceof Element element)) continue;
            NodeList deps = element.getElementsByTagName("dependency");
            for (int j = 0; j < deps.getLength(); j++) {
                Node depNode = deps.item(j);
                if (!(depNode instanceof Element depElement)) continue;
                String gid = resolveProperty(childText(depElement, "groupId"), owner, ownProperties);
                String aid = resolveProperty(childText(depElement, "artifactId"), owner, ownProperties);
                String ver = resolveProperty(childText(depElement, "version"), owner, ownProperties);
                if (!gid.isBlank() && !aid.isBlank() && !ver.isBlank() && !ver.contains("$")) {
                    ownDependencyManagement.put(gid + ":" + aid, ver);
                }
            }
        }

        Map<String, String> mergedProperties = new LinkedHashMap<>(ownProperties);
        Map<String, String> mergedDependencyManagement = new LinkedHashMap<>(ownDependencyManagement);
        NodeList parentNodes = document.getElementsByTagName("parent");
        if (parentNodes.getLength() > 0) {
            Element parentElement = (Element) parentNodes.item(0);
            String parentGid = resolveProperty(childText(parentElement, "groupId"), owner, ownProperties);
            String parentAid = resolveProperty(childText(parentElement, "artifactId"), owner, ownProperties);
            String parentVer = resolveProperty(childText(parentElement, "version"), owner, ownProperties);
            if (!parentGid.isBlank() && !parentAid.isBlank() && !parentVer.isBlank()) {
                MavenCoord parentCoord = new MavenCoord(parentGid, parentAid, parentVer);
                Path parentPom = baseDir.resolve(parentCoord.path("pom"));
                try {
                    downloadIfMissing(parentCoord.path("pom"), parentPom);
                    if (Files.isRegularFile(parentPom) && Files.size(parentPom) > 0) {
                        MavenModel parentModel = parseMavenModel(parentPom, parentCoord, baseDir);
                        mergedProperties = new LinkedHashMap<>(parentModel.properties);
                        mergedProperties.putAll(ownProperties);
                        mergedDependencyManagement = new LinkedHashMap<>(parentModel.dependencyManagement);
                        mergedDependencyManagement.putAll(ownDependencyManagement);
                    }
                } catch (Exception e) {
                    log.warn("Failed to resolve parent pom {}: {}", parentCoord, e.getMessage());
                }
            }
        }

        return new MavenModel(mergedProperties, mergedDependencyManagement);
    }

    private record MavenModel(Map<String, String> properties, Map<String, String> dependencyManagement) {}

    private String resolveProperty(String value, MavenCoord owner, Map<String, String> properties) {
        if (value == null) return "";
        String result = value;
        for (Map.Entry<String, String> entry : properties.entrySet()) {
            result = result.replace("${" + entry.getKey() + "}", entry.getValue());
        }
        return result.trim();
    }

    private record MavenCoord(String groupId, String artifactId, String packaging,
                              String classifier, String version) {
        MavenCoord(String groupId, String artifactId, String version) {
            this(groupId, artifactId, "jar", "", version);
        }

        static MavenCoord parse(String coords) {
            String[] parts = coords.split(":", -1);
            if (parts.length == 3 && nonBlank(parts[0], parts[1], parts[2])) {
                return new MavenCoord(parts[0].trim(), parts[1].trim(), parts[2].trim());
            }
            if (parts.length == 5 && nonBlank(parts[0], parts[1], parts[2], parts[3], parts[4])) {
                return new MavenCoord(parts[0].trim(), parts[1].trim(), parts[2].trim(),
                        parts[3].trim(), parts[4].trim());
            }
            throw new BusinessException("Maven 坐标格式应为 groupId:artifactId:version 或 "
                    + "groupId:artifactId:packaging:classifier:version");
        }

        private static boolean nonBlank(String... values) {
            for (String value : values) {
                if (value == null || value.isBlank()) {
                    return false;
                }
            }
            return true;
        }

        String fileName(String ext) {
            String suffix = "pom".equals(ext) || classifier.isBlank() ? "" : "-" + classifier;
            return artifactId + "-" + version + suffix + "." + ext;
        }

        String path(String ext) {
            return groupId.replace('.', '/') + "/" + artifactId + "/" + version + "/" + fileName(ext);
        }
    }
}
