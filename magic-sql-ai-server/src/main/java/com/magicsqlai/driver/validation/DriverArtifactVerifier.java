package com.magicsqlai.driver.validation;

import com.magicsqlai.driver.registry.ArtifactSet;
import com.magicsqlai.driver.registry.Gavec;
import com.magicsqlai.driver.registry.LockedArtifact;
import com.magicsqlai.driver.resolver.MavenDriverResolver;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Component;

import java.io.BufferedWriter;
import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.lang.management.ManagementFactory;
import java.nio.ByteBuffer;
import java.nio.channels.SeekableByteChannel;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.StandardOpenOption;
import java.security.MessageDigest;
import java.util.ArrayList;
import java.util.Base64;
import java.util.Comparator;
import java.util.HashMap;
import java.util.HashSet;
import java.util.HexFormat;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import java.util.concurrent.TimeUnit;
import java.util.jar.JarEntry;
import java.util.jar.JarFile;

@Component
public class DriverArtifactVerifier {

    private static final String DRIVER_SERVICE = "META-INF/services/java.sql.Driver";
    private static final int DEFAULT_FORK_TIMEOUT_SECONDS = 120;
    private static final int MAX_OUTPUT_TAIL_BYTES = 8192;
    private static final long OUTPUT_COLLECTOR_JOIN_MILLIS = 1000;
    private static final long PROCESS_DESCENDANT_POLL_MILLIS = 10;
    private static final long PROCESS_TREE_TERMINATION_MILLIS = 3000;
    private static final List<String> FORK_DRIVER_PROPERTY_PREFIXES = List.of(
            "clickhouse.", "com.clickhouse.", "com.facebook.presto.", "com.ibm.db2.",
            "com.kingbase.", "com.microsoft.sqlserver.", "com.mysql.", "com.oracle.",
            "com.taosdata.", "dm.jdbc.", "gbase.", "io.trino.", "kingbase.",
            "oracle.jdbc.", "org.mariadb.", "org.postgresql.", "org.sqlite.",
            "oscar.", "presto.", "trino.");
    private static final List<String> FORBIDDEN_PROPERTY_NAME_PARTS = List.of(
            "password", "passwd", "secret", "token", "credential", "apikey", "api.key",
            "accesskey", "access.key", "privatekey", "private.key", "agent", "debug",
            "classpath", "class.path");

    private final int maxEntriesPerJar;
    private final long maxUncompressedBytesPerJar;
    private final int forkTimeoutSeconds;

    @Autowired
    public DriverArtifactVerifier(
            @Value("${app.drivers.validation.max-entries-per-jar:10000}") int maxEntriesPerJar,
            @Value("${app.drivers.validation.max-uncompressed-bytes-per-jar:536870912}") long maxUncompressedBytesPerJar,
            @Value("${app.drivers.validation.fork-timeout-seconds:120}") int forkTimeoutSeconds) {
        if (maxEntriesPerJar < 1 || maxUncompressedBytesPerJar < 1 || forkTimeoutSeconds < 1) {
            throw new IllegalArgumentException("非法驱动 JAR 校验限制");
        }
        this.maxEntriesPerJar = maxEntriesPerJar;
        this.maxUncompressedBytesPerJar = maxUncompressedBytesPerJar;
        this.forkTimeoutSeconds = forkTimeoutSeconds;
    }

    public DriverArtifactVerifier(int maxEntriesPerJar, long maxUncompressedBytesPerJar) {
        this(maxEntriesPerJar, maxUncompressedBytesPerJar, DEFAULT_FORK_TIMEOUT_SECONDS);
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

    private void verifyDriverClass(List<Path> jars, String driverClass, String sampleUrl) {
        // 类加载校验在短命的 fork JVM 中执行：Trino/GBase 等驱动的静态初始化会通过
        // JarURLConnection 全局缓存（useCaches 默认开启、按 URL 全局共享）永久持有
        // jar 文件句柄，宿主 JVM 内即使 loader.close() 也无法释放，Windows 上后续
        // Files.move(ATOMIC_MOVE) 必然失败；子进程退出即由操作系统彻底回收句柄。
        Path workDir = null;
        Process process = null;
        Thread outputCollector = null;
        boolean outputCollectorHandled = false;
        Map<Long, ProcessHandle> knownDescendants = new HashMap<>();
        try {
            workDir = Files.createTempDirectory("driver-verify-");
            stageForkedVerifier(workDir);
            Path requestFile = workDir.resolve("request.txt");
            Path outputFile = workDir.resolve("output.log");
            Path completionMarker = workDir.resolve("completion-" + UUID.randomUUID() + ".marker");
            String nonce = UUID.randomUUID() + "-" + UUID.randomUUID();
            writeForkRequest(requestFile, driverClass, sampleUrl, completionMarker, nonce, jars);

            List<String> command = new ArrayList<>();
            command.add(javaExecutable());
            command.addAll(forkJvmArguments());
            command.add("-cp");
            command.add(workDir.resolve("classes").toString());
            command.add(ForkedDriverVerifier.class.getName());
            command.add(requestFile.toString());
            process = new ProcessBuilder(command)
                    .redirectErrorStream(true)
                    .start();
            outputCollector = startBoundedOutputCollector(process, outputFile);
            if (!waitForFork(process, knownDescendants)) {
                throw new DriverVerificationException("驱动类加载校验超时: " + driverClass);
            }
            terminateProcessTree(process, knownDescendants);
            finishOutputCollector(process, outputCollector);
            outputCollectorHandled = true;
            int exitCode = process.exitValue();
            String outputTail = readOutputTail(outputFile);
            if (exitCode == 0) {
                if (completionMarkerMatches(completionMarker, nonce)) {
                    return;
                }
                throw new DriverVerificationException(
                        "fork 校验未写入匹配完成标记: " + driverClass + outputSuffix(outputTail));
            }
            throw switch (exitCode) {
                case ForkedDriverVerifier.EXIT_NOT_DRIVER -> new DriverVerificationException(
                        "registry driverClass 未实现 java.sql.Driver: " + driverClass);
                case ForkedDriverVerifier.EXIT_REJECTS_URL -> new DriverVerificationException(
                        "驱动不接受 registry sample URL: " + driverClass);
                case ForkedDriverVerifier.EXIT_CLASS_MISSING -> new DriverVerificationException(
                        "驱动类或必要依赖缺失: " + driverClass + outputSuffix(outputTail));
                default -> new DriverVerificationException(
                        "驱动类无法加载或实例化: " + driverClass + outputSuffix(outputTail));
            };
        } catch (DriverVerificationException e) {
            throw e;
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
            throw new DriverVerificationException("驱动类加载校验被中断: " + driverClass, e);
        } catch (Exception e) {
            throw new DriverVerificationException("驱动类无法加载或实例化: " + driverClass, e);
        } finally {
            terminateProcessTree(process, knownDescendants);
            if (!outputCollectorHandled) {
                finishOutputCollectorUninterruptibly(process, outputCollector);
            }
            deleteRecursively(workDir);
        }
    }

    private boolean waitForFork(Process process, Map<Long, ProcessHandle> knownDescendants)
            throws InterruptedException {
        long deadline = System.nanoTime() + TimeUnit.SECONDS.toNanos(forkTimeoutSeconds);
        while (true) {
            recordDescendants(process.toHandle(), knownDescendants);
            if (!process.isAlive()) {
                return true;
            }
            long remainingNanos = deadline - System.nanoTime();
            if (remainingNanos <= 0) {
                return false;
            }
            long waitMillis = Math.max(1, Math.min(PROCESS_DESCENDANT_POLL_MILLIS,
                    TimeUnit.NANOSECONDS.toMillis(remainingNanos)));
            if (process.waitFor(waitMillis, TimeUnit.MILLISECONDS)) {
                return true;
            }
        }
    }

    private static void stageForkedVerifier(Path workDir) throws IOException {
        Path classFile = workDir.resolve("classes")
                .resolve(ForkedDriverVerifier.class.getName().replace('.', '/') + ".class");
        Files.createDirectories(classFile.getParent());
        try (InputStream input = ForkedDriverVerifier.class.getResourceAsStream("ForkedDriverVerifier.class")) {
            if (input == null) {
                throw new DriverVerificationException("无法定位 fork 校验入口类: "
                        + ForkedDriverVerifier.class.getName());
            }
            Files.copy(input, classFile);
        }
    }

    private static void writeForkRequest(Path requestFile, String driverClass, String sampleUrl,
                                         Path completionMarker, String nonce, List<Path> jars) throws IOException {
        Base64.Encoder encoder = Base64.getEncoder();
        try (BufferedWriter writer = Files.newBufferedWriter(requestFile, StandardCharsets.UTF_8)) {
            writeRequestValue(writer, encoder, driverClass);
            writeRequestValue(writer, encoder, sampleUrl);
            writeRequestValue(writer, encoder, completionMarker.toAbsolutePath().normalize().toString());
            writeRequestValue(writer, encoder, nonce);
            for (Path jar : jars) {
                writeRequestValue(writer, encoder, jar.toAbsolutePath().normalize().toString());
            }
        }
    }

    private static void writeRequestValue(BufferedWriter writer, Base64.Encoder encoder,
                                          String value) throws IOException {
        writer.write(encoder.encodeToString(value.getBytes(StandardCharsets.UTF_8)));
        writer.newLine();
    }

    private static List<String> forkJvmArguments() {
        List<String> arguments = new ArrayList<>();
        addSystemProperty(arguments, "java.library.path");
        addSystemProperty(arguments, "java.io.tmpdir");
        List<String> hostArguments = ManagementFactory.getRuntimeMXBean().getInputArguments();
        for (int i = 0; i < hostArguments.size(); i++) {
            String argument = hostArguments.get(i);
            if (isAllowedForkOptionWithInlineValue(argument)) {
                arguments.add(argument);
            } else if (isAllowedForkOptionWithSeparateValue(argument)
                    && i + 1 < hostArguments.size()) {
                arguments.add(argument);
                arguments.add(hostArguments.get(++i));
            } else if (isAllowedDriverSystemProperty(argument)) {
                arguments.add(argument);
            }
        }
        // 兼容性白名单仅传递驱动反射、模块、本地访问与非敏感驱动属性；
        // agent、debug、boot/application classpath 等参数均不得进入 fork。
        return arguments;
    }

    private static void addSystemProperty(List<String> arguments, String name) {
        String value = System.getProperty(name);
        if (value != null && !value.isBlank()) {
            arguments.add("-D" + name + "=" + value);
        }
    }

    private static boolean isAllowedForkOptionWithInlineValue(String argument) {
        return argument.startsWith("--add-opens=")
                || argument.startsWith("--add-exports=")
                || argument.startsWith("--add-modules=")
                || argument.startsWith("--enable-native-access=");
    }

    private static boolean isAllowedForkOptionWithSeparateValue(String argument) {
        return "--add-opens".equals(argument)
                || "--add-exports".equals(argument)
                || "--add-modules".equals(argument)
                || "--enable-native-access".equals(argument);
    }

    private static boolean isAllowedDriverSystemProperty(String argument) {
        if (!argument.startsWith("-D") || argument.length() <= 2) {
            return false;
        }
        int separator = argument.indexOf('=', 2);
        String name = (separator < 0 ? argument.substring(2) : argument.substring(2, separator))
                .toLowerCase(Locale.ROOT);
        if (FORBIDDEN_PROPERTY_NAME_PARTS.stream().anyMatch(name::contains)) {
            return false;
        }
        return FORK_DRIVER_PROPERTY_PREFIXES.stream().anyMatch(name::startsWith);
    }

    private static boolean completionMarkerMatches(Path completionMarker, String nonce) {
        try {
            return Files.isRegularFile(completionMarker)
                    && nonce.equals(Files.readString(completionMarker, StandardCharsets.UTF_8));
        } catch (IOException e) {
            return false;
        }
    }

    private static Thread startBoundedOutputCollector(Process process, Path outputFile) {
        Thread collector = new Thread(() -> collectOutputTail(process, outputFile),
                "driver-verifier-output");
        collector.setDaemon(true);
        collector.start();
        return collector;
    }

    private static void collectOutputTail(Process process, Path outputFile) {
        byte[] tail = new byte[MAX_OUTPUT_TAIL_BYTES];
        byte[] buffer = new byte[4096];
        long total = 0;
        int next = 0;
        try (InputStream input = process.getInputStream()) {
            int read;
            while ((read = input.read(buffer)) >= 0) {
                for (int i = 0; i < read; i++) {
                    tail[next] = buffer[i];
                    next = (next + 1) % tail.length;
                    total++;
                }
            }
        } catch (IOException ignored) {
            // 进程强制退出或父线程关闭管道时，保留已收集的输出尾部
        }
        int length = (int) Math.min(total, tail.length);
        byte[] ordered = new byte[length];
        int start = total > tail.length ? next : 0;
        int first = Math.min(length, tail.length - start);
        System.arraycopy(tail, start, ordered, 0, first);
        if (first < length) {
            System.arraycopy(tail, 0, ordered, first, length - first);
        }
        try {
            Files.write(outputFile, ordered);
        } catch (IOException ignored) {
            // 输出仅用于补充诊断，不影响主校验结果
        }
    }

    private static void finishOutputCollector(Process process, Thread collector) throws InterruptedException {
        if (collector == null) {
            return;
        }
        collector.join(OUTPUT_COLLECTOR_JOIN_MILLIS);
        if (collector.isAlive()) {
            closeProcessOutput(process);
            collector.join(OUTPUT_COLLECTOR_JOIN_MILLIS);
        }
    }

    private static void finishOutputCollectorUninterruptibly(Process process, Thread collector) {
        if (collector == null) {
            return;
        }
        boolean interrupted = Thread.interrupted();
        try {
            try {
                collector.join(OUTPUT_COLLECTOR_JOIN_MILLIS);
            } catch (InterruptedException e) {
                interrupted = true;
            }
            if (collector.isAlive()) {
                closeProcessOutput(process);
                try {
                    collector.join(OUTPUT_COLLECTOR_JOIN_MILLIS);
                } catch (InterruptedException e) {
                    interrupted = true;
                }
            }
        } finally {
            if (interrupted) {
                Thread.currentThread().interrupt();
            }
        }
    }

    private static void closeProcessOutput(Process process) {
        if (process == null) {
            return;
        }
        try {
            process.getInputStream().close();
        } catch (IOException ignored) {
            // collector 已结束或进程管道已关闭
        }
    }

    private static void recordDescendants(ProcessHandle root,
                                          Map<Long, ProcessHandle> knownDescendants) {
        if (root.isAlive()) {
            root.descendants().forEach(handle -> knownDescendants.putIfAbsent(handle.pid(), handle));
        }
    }

    private static void terminateProcessTree(Process process,
                                             Map<Long, ProcessHandle> knownDescendants) {
        if (process == null) {
            return;
        }
        ProcessHandle root = process.toHandle();
        long deadline = System.nanoTime()
                + TimeUnit.MILLISECONDS.toNanos(PROCESS_TREE_TERMINATION_MILLIS);
        boolean interrupted = Thread.interrupted();
        try {
            while (System.nanoTime() < deadline) {
                recordDescendants(root, knownDescendants);
                for (ProcessHandle descendant : knownDescendants.values()) {
                    if (descendant.isAlive()) {
                        descendant.destroyForcibly();
                    }
                }
                // 每轮都先向全部已记录后代发出终止，再终止 fork 父进程。
                if (root.isAlive()) {
                    root.destroyForcibly();
                }
                boolean descendantAlive = knownDescendants.values().stream()
                        .anyMatch(ProcessHandle::isAlive);
                if (!root.isAlive() && !descendantAlive) {
                    return;
                }
                try {
                    Thread.sleep(PROCESS_DESCENDANT_POLL_MILLIS);
                } catch (InterruptedException e) {
                    interrupted = true;
                }
            }
            for (ProcessHandle descendant : knownDescendants.values()) {
                if (descendant.isAlive()) {
                    descendant.destroyForcibly();
                }
            }
            if (root.isAlive()) {
                root.destroyForcibly();
            }
        } finally {
            if (interrupted) {
                Thread.currentThread().interrupt();
            }
        }
    }

    private static String javaExecutable() {
        String binary = System.getProperty("os.name", "").toLowerCase(Locale.ROOT).contains("win")
                ? "java.exe" : "java";
        Path candidate = Path.of(System.getProperty("java.home", ""), "bin", binary);
        return Files.isRegularFile(candidate) ? candidate.toString() : binary;
    }

    private static String readOutputTail(Path outputFile) {
        try (SeekableByteChannel channel = Files.newByteChannel(outputFile, StandardOpenOption.READ)) {
            long size = channel.size();
            int length = (int) Math.min(size, MAX_OUTPUT_TAIL_BYTES);
            channel.position(size - length);
            ByteBuffer buffer = ByteBuffer.allocate(length);
            while (buffer.hasRemaining() && channel.read(buffer) >= 0) {
                // bounded tail read
            }
            return new String(buffer.array(), 0, buffer.position(), StandardCharsets.UTF_8).trim();
        } catch (IOException e) {
            return "";
        }
    }

    private static String outputSuffix(String outputTail) {
        if (outputTail == null || outputTail.isBlank()) {
            return "";
        }
        String tail = outputTail.length() > 500
                ? outputTail.substring(outputTail.length() - 500) : outputTail;
        return "（fork 校验输出: " + tail + "）";
    }

    private static void deleteRecursively(Path dir) {
        if (dir == null) {
            return;
        }
        try (var walk = Files.walk(dir)) {
            walk.sorted(Comparator.reverseOrder()).forEach(path -> {
                try {
                    Files.deleteIfExists(path);
                } catch (IOException ignored) {
                    // 临时目录清理失败不影响校验结果
                }
            });
        } catch (IOException ignored) {
            // 临时目录清理失败不影响校验结果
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
