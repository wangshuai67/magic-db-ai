package com.magicsqlai.driver.staging;

import org.apache.commons.compress.archivers.tar.TarArchiveEntry;
import org.apache.commons.compress.archivers.tar.TarArchiveInputStream;

import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.lang.reflect.InvocationTargetException;
import java.nio.file.Files;
import java.nio.file.InvalidPathException;
import java.nio.file.Path;
import java.nio.file.StandardOpenOption;

public final class TarZstdMemberExtractor {

    private static final int BUFFER_SIZE = 64 * 1024;
    private static final int MAX_ENTRIES = 4_096;
    private static final String ALLOWED_METADATA_MEMBER = "agent-registry.json";

    private TarZstdMemberExtractor() {
    }

    public static void main(String[] args) throws Exception {
        if (args.length != 5) {
            throw new IllegalArgumentException(
                    "Usage: TarZstdMemberExtractor <archive> <output> <member> <expected-size> <max-total-size>");
        }
        extract(Path.of(args[0]), Path.of(args[1]), args[2], Long.parseLong(args[3]), Long.parseLong(args[4]));
    }

    public static void extract(Path archive, Path output, String memberPath,
                               long expectedSize, long maxTotalSize) throws IOException {
        require(expectedSize > 0, "expected size must be positive");
        require(maxTotalSize >= expectedSize, "total size limit must cover the expected member");
        validateMemberPath(memberPath);
        Path normalizedOutput = output.toAbsolutePath().normalize();
        Path parent = normalizedOutput.getParent();
        require(parent != null && Files.isDirectory(parent), "output parent must already exist");
        require(!Files.isSymbolicLink(output), "output must not be a symbolic link");
        require(!Files.exists(output), "output must not already exist");

        boolean found = false;
        long declaredTotal = 0;
        int entries = 0;
        try (InputStream source = Files.newInputStream(archive);
             InputStream zstd = newZstdInputStream(source);
             TarArchiveInputStream tar = new TarArchiveInputStream(zstd)) {
            TarArchiveEntry entry;
            while ((entry = tar.getNextEntry()) != null) {
                entries += 1;
                require(entries <= MAX_ENTRIES, "archive contains too many entries");
                String name = entry.getName();
                require(!entry.isDirectory(), "archive contains a directory entry: " + name);
                validateMemberPath(name);
                require(!entry.isSymbolicLink() && !entry.isLink() && !entry.isSparse()
                                && !entry.isCharacterDevice() && !entry.isBlockDevice() && !entry.isFIFO(),
                        "archive contains a non-file entry: " + name);
                require(entry.isFile(), "archive contains an unsupported entry: " + name);
                require(entry.getSize() >= 0 && entry.getRealSize() == entry.getSize(),
                        "archive entry has an unsupported or unknown size: " + name);
                declaredTotal = Math.addExact(declaredTotal, entry.getSize());
                require(declaredTotal <= maxTotalSize, "archive exceeds the uncompressed size limit");
                if (!name.equals(memberPath)) {
                    require(ALLOWED_METADATA_MEMBER.equals(name), "archive contains an unexpected file: " + name);
                    drainEntry(tar, entry.getSize());
                    continue;
                }
                require(!found, "archive contains the requested member more than once");
                require(entry.getSize() == expectedSize, "archive member size does not match the lock");
                copyExact(tar, output, expectedSize);
                found = true;
            }
        } catch (ArithmeticException e) {
            throw new IOException("archive declared size overflow", e);
        } catch (IOException | RuntimeException e) {
            Files.deleteIfExists(output);
            throw e;
        }
        if (!found) {
            Files.deleteIfExists(output);
            throw new IOException("archive does not contain the requested member: " + memberPath);
        }
    }

    private static InputStream newZstdInputStream(InputStream source) throws IOException {
        try {
            Class<?> type = Class.forName("com.github.luben.zstd.ZstdInputStream");
            return (InputStream) type.getConstructor(InputStream.class).newInstance(source);
        } catch (ClassNotFoundException e) {
            throw new IOException("zstd-jni is not available on the archive helper classpath", e);
        } catch (NoSuchMethodException | InstantiationException | IllegalAccessException e) {
            throw new IOException("zstd-jni could not be initialized", e);
        } catch (InvocationTargetException e) {
            Throwable cause = e.getCause();
            if (cause instanceof IOException ioException) {
                throw ioException;
            }
            throw new IOException("zstd-jni failed to initialize", cause);
        }
    }

    private static void drainEntry(InputStream input, long expectedSize) throws IOException {
        long read = 0;
        byte[] buffer = new byte[BUFFER_SIZE];
        int count;
        while ((count = input.read(buffer)) != -1) {
            read += count;
            require(read <= expectedSize, "archive entry exceeds its declared size");
        }
        require(read == expectedSize, "archive entry ended before its declared size");
    }

    private static void copyExact(InputStream input, Path output, long expectedSize) throws IOException {
        long written = 0;
        byte[] buffer = new byte[BUFFER_SIZE];
        try (OutputStream target = Files.newOutputStream(output, StandardOpenOption.CREATE_NEW, StandardOpenOption.WRITE)) {
            int count;
            while ((count = input.read(buffer)) != -1) {
                written += count;
                require(written <= expectedSize, "archive member exceeds the locked size");
                target.write(buffer, 0, count);
            }
        }
        require(written == expectedSize, "archive member ended before the locked size");
    }

    private static void validateMemberPath(String value) throws IOException {
        require(value != null && !value.isBlank(), "archive member path is empty");
        require(!value.startsWith("/") && !value.startsWith("\\") && !value.contains("\\")
                        && !value.endsWith("/") && !value.contains("//"),
                "archive member path is not a safe relative file path: " + value);
        try {
            Path path = Path.of(value);
            require(!path.isAbsolute() && path.getNameCount() > 0
                            && path.normalize().toString().replace('\\', '/').equals(value),
                    "archive member path is not normalized: " + value);
            for (Path segment : path) {
                require(!".".equals(segment.toString()) && !"..".equals(segment.toString()),
                        "archive member path contains traversal: " + value);
            }
        } catch (InvalidPathException e) {
            throw new IOException("archive member path is invalid: " + value, e);
        }
    }

    private static void require(boolean condition, String message) throws IOException {
        if (!condition) {
            throw new IOException(message);
        }
    }
}
