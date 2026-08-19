package com.magicsqlai.driver.validation;

import com.magicsqlai.driver.registry.ArtifactSet;
import com.magicsqlai.driver.registry.Gavec;
import com.magicsqlai.driver.registry.LockedArtifact;
import com.magicsqlai.driver.resolver.MavenDriverResolver;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Component;

import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.net.URL;
import java.net.URLClassLoader;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.security.MessageDigest;
import java.sql.Driver;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.HashSet;
import java.util.HexFormat;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import java.util.jar.JarEntry;
import java.util.jar.JarFile;

@Component
public class DriverArtifactVerifier {

    private static final String DRIVER_SERVICE = "META-INF/services/java.sql.Driver";

    private final int maxEntriesPerJar;
    private final long maxUncompressedBytesPerJar;

    @Autowired
    public DriverArtifactVerifier(
            @Value("${app.drivers.validation.max-entries-per-jar:10000}") int maxEntriesPerJar,
            @Value("${app.drivers.validation.max-uncompressed-bytes-per-jar:536870912}") long maxUncompressedBytesPerJar) {
        if (maxEntriesPerJar < 1 || maxUncompressedBytesPerJar < 1) {
            throw new IllegalArgumentException("非法驱动 JAR 校验限制");
        }
        this.maxEntriesPerJar = maxEntriesPerJar;
        this.maxUncompressedBytesPerJar = maxUncompressedBytesPerJar;
    }

    public VerificationResult verify(ArtifactSet lockedSet,
                                     List<MavenDriverResolver.ResolvedArtifact> resolvedArtifacts,
                                     Path rootArtifact,
                                     String driverClass,
                                     String sampleUrl) {
        validateDriverInputs(driverClass, sampleUrl);
        Map<String, LockedArtifact> expected = new HashMap<>();
        lockedSet.artifacts().forEach(lock -> expected.put(lock.gavec().normalizedKey(), lock));
        if (resolvedArtifacts == null || resolvedArtifacts.size() != expected.size()) {
            throw new DriverVerificationException("驱动文件 closure 数量与锁不一致");
        }

        List<VerifiedFile> files = new ArrayList<>();
        List<Path> jars = new ArrayList<>();
        Set<String> actual = new HashSet<>();
        Set<String> rootServiceProviders = new HashSet<>();
        Path normalizedRoot = rootArtifact.toAbsolutePath().normalize();
        for (MavenDriverResolver.ResolvedArtifact resolved : resolvedArtifacts) {
            LockedArtifact lock = expected.get(resolved.gavec().normalizedKey());
            if (lock == null || !actual.add(resolved.gavec().normalizedKey())) {
                throw new DriverVerificationException("存在未锁定或重复驱动文件: " + resolved.gavec().canonical());
            }
            Path file = resolved.path().toAbsolutePath().normalize();
            verifyHashAndSize(file, lock);
            if ("jar".equalsIgnoreCase(resolved.gavec().extension())) {
                Set<String> services = traverseJar(file);
                jars.add(file);
                if (file.equals(normalizedRoot)) {
                    rootServiceProviders.addAll(services);
                }
            }
            files.add(new VerifiedFile(resolved.gavec(), file, lock.size(), lock.sha256()));
        }
        if (!actual.equals(expected.keySet())) {
            throw new DriverVerificationException("驱动文件 closure 与锁不一致");
        }
        if (!rootServiceProviders.isEmpty() && !rootServiceProviders.contains(driverClass)) {
            throw new DriverVerificationException("java.sql.Driver service entry 与 registry driverClass 不一致");
        }
        verifyDriverClass(jars, driverClass, sampleUrl);
        return new VerificationResult(driverClass, sampleUrl, List.copyOf(files));
    }

    public void verifyUploadedJar(Path jar, String driverClass, String sampleUrl) {
        validateDriverInputs(driverClass, sampleUrl);
        Path normalizedJar = normalizeRoot(jar);
        verifyRegularFile(normalizedJar);
        Set<String> serviceProviders = traverseJar(normalizedJar);
        if (!serviceProviders.isEmpty() && !serviceProviders.contains(driverClass)) {
            throw new DriverVerificationException(
                    "java.sql.Driver service entry 与配置 driverClass 不一致");
        }
        verifyDriverClass(List.of(normalizedJar), driverClass, sampleUrl);
    }

    public VerificationResult verifyRelease(
            List<MavenDriverResolver.ResolvedArtifact> resolvedArtifacts,
            Path rootArtifact,
            String driverClass,
            String sampleUrl) {
        validateDriverInputs(driverClass, sampleUrl);
        if (resolvedArtifacts == null || resolvedArtifacts.isEmpty()) {
            throw new DriverVerificationException("驱动文件 closure 不能为空");
        }
        Path normalizedRoot = normalizeRoot(rootArtifact);
        List<VerifiedFile> files = new ArrayList<>();
        List<Path> jars = new ArrayList<>();
        Set<String> actual = new HashSet<>();
        Set<String> rootServiceProviders = new HashSet<>();
        boolean rootFound = false;
        for (MavenDriverResolver.ResolvedArtifact resolved : resolvedArtifacts) {
            if (resolved == null || resolved.gavec() == null
                    || !actual.add(resolved.gavec().normalizedKey())) {
                throw new DriverVerificationException("存在无效或重复驱动文件");
            }
            Path file = resolved.path().toAbsolutePath().normalize();
            verifyRegularFile(file);
            long size = fileSize(file);
            String digest = fileSha256(file);
            if (resolved.size() > 0 && resolved.size() != size) {
                throw new DriverVerificationException("驱动文件 size 与解析结果不一致: "
                        + resolved.gavec().canonical());
            }
            if (resolved.sha256() != null && !resolved.sha256().isBlank()
                    && !digest.equalsIgnoreCase(resolved.sha256())) {
                throw new DriverVerificationException("驱动文件 SHA-256 与解析结果不一致: "
                        + resolved.gavec().canonical());
            }
            if (file.equals(normalizedRoot)) {
                rootFound = true;
            }
            if ("jar".equalsIgnoreCase(resolved.gavec().extension())) {
                Set<String> services = traverseJar(file);
                jars.add(file);
                if (file.equals(normalizedRoot)) {
                    rootServiceProviders.addAll(services);
                }
            }
            files.add(new VerifiedFile(resolved.gavec(), file, size, digest));
        }
        if (!rootFound) {
            throw new DriverVerificationException("驱动 root artifact 不在解析结果中");
        }
        if (!rootServiceProviders.isEmpty() && !rootServiceProviders.contains(driverClass)) {
            throw new DriverVerificationException("java.sql.Driver service entry 与配置 driverClass 不一致");
        }
        verifyDriverClass(jars, driverClass, sampleUrl);
        return new VerificationResult(driverClass, sampleUrl, List.copyOf(files));
    }

    private static void validateDriverInputs(String driverClass, String sampleUrl) {
        if (driverClass == null || driverClass.isBlank()) {
            throw new DriverVerificationException("driverClass 不能为空");
        }
        if (sampleUrl == null || sampleUrl.isBlank()) {
            throw new DriverVerificationException("驱动校验 sample URL 不能为空");
        }
    }

    private static Path normalizeRoot(Path rootArtifact) {
        if (rootArtifact == null) {
            throw new DriverVerificationException("驱动 root artifact 不能为空");
        }
        return rootArtifact.toAbsolutePath().normalize();
    }

    private static void verifyRegularFile(Path file) {
        try {
            if (!Files.isRegularFile(file) || Files.size(file) == 0) {
                throw new DriverVerificationException("驱动文件为空或不存在: " + file.getFileName());
            }
        } catch (IOException e) {
            throw new DriverVerificationException("无法读取驱动文件: " + file.getFileName(), e);
        }
    }

    private static long fileSize(Path file) {
        try {
            return Files.size(file);
        } catch (IOException e) {
            throw new DriverVerificationException("无法读取驱动文件 size: " + file.getFileName(), e);
        }
    }

    private static String fileSha256(Path file) {
        try {
            return sha256(file);
        } catch (IOException e) {
            throw new DriverVerificationException("无法计算驱动文件 SHA-256: " + file.getFileName(), e);
        }
    }

    private void verifyHashAndSize(Path file, LockedArtifact lock) {
        try {
            if (!Files.isRegularFile(file) || Files.size(file) == 0) {
                throw new DriverVerificationException("驱动文件为空或不存在: " + file.getFileName());
            }
            long size = Files.size(file);
            if (size != lock.size()) {
                throw new DriverVerificationException("驱动文件 size 校验失败: " + lock.gavec().canonical());
            }
            String digest = sha256(file);
            if (!digest.equals(lock.sha256())) {
                throw new DriverVerificationException("驱动文件 SHA-256 校验失败: " + lock.gavec().canonical());
            }
        } catch (IOException e) {
            throw new DriverVerificationException("无法读取驱动文件: " + file.getFileName(), e);
        }
    }

    private Set<String> traverseJar(Path jar) {
        Set<String> serviceProviders = new HashSet<>();
        int entries = 0;
        long totalBytes = 0;
        try (JarFile jarFile = new JarFile(jar.toFile(), true)) {
            var enumeration = jarFile.entries();
            while (enumeration.hasMoreElements()) {
                JarEntry entry = enumeration.nextElement();
                entries++;
                if (entries > maxEntriesPerJar) {
                    throw new DriverVerificationException("JAR entry 数量超过限制: " + jar.getFileName());
                }
                validateEntryName(entry.getName(), jar);
                if (entry.isDirectory()) {
                    continue;
                }
                ByteArrayOutputStream serviceContent = DRIVER_SERVICE.equals(entry.getName())
                        ? new ByteArrayOutputStream() : null;
                try (InputStream input = jarFile.getInputStream(entry)) {
                    byte[] buffer = new byte[8192];
                    int read;
                    while ((read = input.read(buffer)) >= 0) {
                        if (read == 0) {
                            continue;
                        }
                        totalBytes += read;
                        if (totalBytes > maxUncompressedBytesPerJar) {
                            throw new DriverVerificationException("JAR 总解压大小超过限制: " + jar.getFileName());
                        }
                        if (serviceContent != null) {
                            serviceContent.write(buffer, 0, read);
                        }
                    }
                }
                if (serviceContent != null) {
                    parseServiceProviders(serviceContent.toString(StandardCharsets.UTF_8), serviceProviders);
                }
            }
            if (entries == 0) {
                throw new DriverVerificationException("JAR 为空: " + jar.getFileName());
            }
        } catch (DriverVerificationException e) {
            throw e;
        } catch (Exception e) {
            throw new DriverVerificationException("JAR 损坏或无法完整遍历: " + jar.getFileName(), e);
        }
        return serviceProviders;
    }

    private static void validateEntryName(String name, Path jar) {
        String normalized = name.replace('\\', '/');
        if (normalized.startsWith("/") || normalized.matches("^[A-Za-z]:/.*")) {
            throw new DriverVerificationException("JAR 包含绝对路径 entry: " + jar.getFileName());
        }
        for (String segment : normalized.split("/")) {
            if ("..".equals(segment)) {
                throw new DriverVerificationException("JAR 包含路径穿越 entry: " + jar.getFileName());
            }
        }
    }

    private static void parseServiceProviders(String text, Set<String> providers) {
        for (String line : text.split("\\R")) {
            String value = line.split("#", 2)[0].trim();
            if (!value.isBlank()) {
                providers.add(value);
            }
        }
    }

    private static void verifyDriverClass(List<Path> jars, String driverClass, String sampleUrl) {
        try {
            URL[] urls = jars.stream().map(DriverArtifactVerifier::toUrl).toArray(URL[]::new);
            try (URLClassLoader loader = new URLClassLoader(urls, ClassLoader.getPlatformClassLoader())) {
                Class<?> type = Class.forName(driverClass, true, loader);
                if (!Driver.class.isAssignableFrom(type)) {
                    throw new DriverVerificationException("registry driverClass 未实现 java.sql.Driver: " + driverClass);
                }
                Driver driver = (Driver) type.getDeclaredConstructor().newInstance();
                if (!driver.acceptsURL(sampleUrl)) {
                    throw new DriverVerificationException("驱动不接受 registry sample URL: " + driverClass);
                }
            }
        } catch (DriverVerificationException e) {
            throw e;
        } catch (ClassNotFoundException | NoClassDefFoundError e) {
            throw new DriverVerificationException("驱动类或必要依赖缺失: " + driverClass, e);
        } catch (Throwable e) {
            throw new DriverVerificationException("驱动类无法加载或实例化: " + driverClass, e);
        }
    }

    private static URL toUrl(Path path) {
        try {
            return path.toUri().toURL();
        } catch (Exception e) {
            throw new DriverVerificationException("驱动文件 URL 无效: " + path.getFileName(), e);
        }
    }

    private static String sha256(Path file) throws IOException {
        try {
            MessageDigest digest = MessageDigest.getInstance("SHA-256");
            try (InputStream input = Files.newInputStream(file)) {
                byte[] buffer = new byte[8192];
                int read;
                while ((read = input.read(buffer)) >= 0) {
                    if (read > 0) {
                        digest.update(buffer, 0, read);
                    }
                }
            }
            return HexFormat.of().formatHex(digest.digest());
        } catch (java.security.GeneralSecurityException e) {
            throw new IllegalStateException("SHA-256 unavailable", e);
        }
    }

    public record VerifiedFile(Gavec gavec, Path path, long size, String sha256) {
    }

    public record VerificationResult(String driverClass, String sampleUrl, List<VerifiedFile> files) {
    }

    public static class DriverVerificationException extends RuntimeException {
        public DriverVerificationException(String message) {
            super(message);
        }

        public DriverVerificationException(String message, Throwable cause) {
            super(message, cause);
        }
    }
}
