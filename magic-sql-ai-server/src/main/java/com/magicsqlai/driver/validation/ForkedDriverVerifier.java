package com.magicsqlai.driver.validation;

import java.io.BufferedReader;
import java.net.URL;
import java.net.URLClassLoader;
import java.nio.charset.StandardCharsets;
import java.nio.file.AtomicMoveNotSupportedException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.StandardCopyOption;
import java.nio.file.StandardOpenOption;
import java.sql.Driver;
import java.util.ArrayList;
import java.util.Base64;
import java.util.List;
import java.util.UUID;
import java.util.concurrent.TimeUnit;

/**
 * 驱动类加载校验的独立入口，在短命的 fork JVM 中执行。
 *
 * Trino/GBase 等驱动的静态初始化会通过 JarURLConnection 全局缓存
 * （useCaches 默认开启、按 URL 全局共享）永久持有 jar 文件句柄，
 * 宿主 JVM 内即使 loader.close() 也无法释放，Windows 上后续
 * Files.move(ATOMIC_MOVE) 必然失败；子进程退出即由操作系统彻底回收。
 *
 * artifact 的 hash、allowlist 与 JAR 完整遍历已由父进程完成；这里的 fork
 * 只提供驱动兼容性隔离，并非恶意代码沙箱。同进程内执行的恶意驱动理论上
 * 可以伪造 completion marker，因此该 marker 与 fork 都不构成安全边界。
 *
 * 该类必须保持零外部依赖（仅 JDK 类型），且不能增加内部类：其唯一
 * class 文件会被单独复制到临时目录，作为 fork JVM 的全部 classpath。
 */
public final class ForkedDriverVerifier {

    static final int EXIT_USAGE = 2;
    static final int EXIT_NOT_DRIVER = 3;
    static final int EXIT_REJECTS_URL = 4;
    static final int EXIT_CLASS_MISSING = 5;
    static final int EXIT_LOAD_FAILED = 6;
    private static final long DESCENDANT_TERMINATION_MILLIS = 2000;

    private ForkedDriverVerifier() {
    }

    public static void main(String[] args) {
        int exitCode;
        try {
            if (args.length != 1) {
                System.err.println("usage: ForkedDriverVerifier <request-file>");
                exitCode = EXIT_USAGE;
            } else {
                try {
                    exitCode = verify(readRequest(Path.of(args[0])));
                } catch (Throwable e) {
                    e.printStackTrace();
                    exitCode = EXIT_LOAD_FAILED;
                }
            }
        } finally {
            terminateDescendants();
        }
        // 驱动静态初始化可能注册非 daemon 线程；得到最终结果后必须主动退出。
        System.exit(exitCode);
    }

    private static List<String> readRequest(Path requestFile) throws Exception {
        Base64.Decoder decoder = Base64.getDecoder();
        List<String> values = new ArrayList<>();
        try (BufferedReader reader = Files.newBufferedReader(requestFile, StandardCharsets.UTF_8)) {
            String line;
            while ((line = reader.readLine()) != null) {
                values.add(new String(decoder.decode(line), StandardCharsets.UTF_8));
            }
        }
        if (values.size() < 4) {
            throw new IllegalArgumentException(
                    "fork request requires driverClass, sampleUrl, completion marker and nonce");
        }
        return values;
    }

    private static int verify(List<String> request) {
        String driverClass = request.get(0);
        String sampleUrl = request.get(1);
        Path completionMarker = Path.of(request.get(2));
        String nonce = request.get(3);
        URL[] urls = new URL[request.size() - 4];
        try {
            if (nonce.isBlank()) {
                throw new IllegalArgumentException("fork completion nonce is blank");
            }
            for (int i = 4; i < request.size(); i++) {
                urls[i - 4] = Path.of(request.get(i)).toUri().toURL();
            }
            Thread thread = Thread.currentThread();
            ClassLoader previousTccl = thread.getContextClassLoader();
            try (URLClassLoader loader = new URLClassLoader(urls, ClassLoader.getPlatformClassLoader())) {
                try {
                    thread.setContextClassLoader(loader);
                    Class<?> type = Class.forName(driverClass, true, loader);
                    if (!Driver.class.isAssignableFrom(type)) {
                        System.err.println("NOT_DRIVER " + driverClass);
                        return EXIT_NOT_DRIVER;
                    }
                    Driver driver = (Driver) type.getDeclaredConstructor().newInstance();
                    if (!driver.acceptsURL(sampleUrl)) {
                        System.err.println("REJECTS_URL " + driverClass);
                        return EXIT_REJECTS_URL;
                    }
                    writeCompletionMarker(completionMarker, nonce);
                    return 0;
                } finally {
                    thread.setContextClassLoader(previousTccl);
                }
            }
        } catch (ClassNotFoundException | NoClassDefFoundError e) {
            System.err.println("CLASS_MISSING " + e.getMessage());
            return EXIT_CLASS_MISSING;
        } catch (Throwable e) {
            e.printStackTrace();
            return EXIT_LOAD_FAILED;
        }
    }

    private static void writeCompletionMarker(Path completionMarker, String nonce) throws Exception {
        Path parent = completionMarker.getParent();
        if (parent == null || !Files.isDirectory(parent)) {
            throw new IllegalArgumentException("invalid fork completion marker path");
        }
        Path temporary = parent.resolve(completionMarker.getFileName()
                + ".tmp-" + UUID.randomUUID());
        try {
            Files.writeString(temporary, nonce, StandardCharsets.UTF_8,
                    StandardOpenOption.CREATE_NEW, StandardOpenOption.WRITE);
            try {
                Files.move(temporary, completionMarker,
                        StandardCopyOption.ATOMIC_MOVE, StandardCopyOption.REPLACE_EXISTING);
            } catch (AtomicMoveNotSupportedException e) {
                Files.move(temporary, completionMarker, StandardCopyOption.REPLACE_EXISTING);
            }
        } finally {
            Files.deleteIfExists(temporary);
        }
    }

    private static void terminateDescendants() {
        ProcessHandle current = ProcessHandle.current();
        long deadline = System.nanoTime()
                + TimeUnit.MILLISECONDS.toNanos(DESCENDANT_TERMINATION_MILLIS);
        boolean interrupted = Thread.interrupted();
        try {
            while (System.nanoTime() < deadline) {
                List<ProcessHandle> descendants = current.descendants()
                        .filter(ProcessHandle::isAlive)
                        .toList();
                if (descendants.isEmpty()) {
                    return;
                }
                descendants.forEach(ProcessHandle::destroyForcibly);
                try {
                    Thread.sleep(10);
                } catch (InterruptedException e) {
                    interrupted = true;
                }
            }
            current.descendants()
                    .filter(ProcessHandle::isAlive)
                    .forEach(ProcessHandle::destroyForcibly);
        } finally {
            if (interrupted) {
                Thread.currentThread().interrupt();
            }
        }
    }
}
