package com.magicsqlai.driver.staging;

import com.github.luben.zstd.ZstdOutputStream;
import org.apache.commons.compress.archivers.tar.TarArchiveEntry;
import org.apache.commons.compress.archivers.tar.TarArchiveOutputStream;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;

import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.nio.file.Files;
import java.nio.file.Path;

import static org.junit.jupiter.api.Assertions.assertArrayEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertThrows;

class TarZstdMemberExtractorTest {

    @TempDir
    Path tempDir;

    @Test
    void extractsOnlyTheExactLockedMemberAndIgnoresSafeMetadataFile() throws Exception {
        byte[] jar = "locked-driver-jar".getBytes();
        Path archive = writeArchive(
                file("agent-registry.json", "{}\n".getBytes()),
                file("drivers/sample-agent-gbase8a-0.1.41.jar", jar));
        Path output = tempDir.resolve("driver.jar");

        TarZstdMemberExtractor.extract(archive, output,
                "drivers/sample-agent-gbase8a-0.1.41.jar", jar.length, 1_024);

        assertArrayEquals(jar, Files.readAllBytes(output));
    }

    @Test
    void rejectsTraversalAndNonFileEntriesWithoutLeavingOutput() throws Exception {
        byte[] jar = "jar".getBytes();
        for (EntrySpec unsafe : new EntrySpec[]{
                file("../escape.jar", jar),
                symlink("drivers/link.jar", "../escape.jar"),
                directory("drivers/subdir/"),
        }) {
            Path archive = writeArchive(unsafe, file("drivers/driver.jar", jar));
            Path output = tempDir.resolve("out-" + Math.abs(unsafe.name().hashCode()) + ".jar");
            assertThrows(IOException.class, () -> TarZstdMemberExtractor.extract(
                    archive, output, "drivers/driver.jar", jar.length, 1_024));
            assertFalse(Files.exists(output));
        }
    }

    @Test
    void rejectsUnexpectedExtraRegularFiles() throws Exception {
        byte[] jar = "jar".getBytes();
        Path archive = writeArchive(
                file("agent-registry.json", "{}".getBytes()),
                file("drivers/other.jar", jar),
                file("drivers/driver.jar", jar));
        Path output = tempDir.resolve("unexpected.jar");
        assertThrows(IOException.class, () -> TarZstdMemberExtractor.extract(
                archive, output, "drivers/driver.jar", jar.length, 1_024));
        assertFalse(Files.exists(output));
    }

    @Test
    void rejectsDuplicateTargetMissingTargetAndDeclaredSizeBombs() throws Exception {
        byte[] jar = "jar".getBytes();
        Path duplicate = writeArchive(file("drivers/driver.jar", jar), file("drivers/driver.jar", jar));
        Path duplicateOutput = tempDir.resolve("duplicate.jar");
        assertThrows(IOException.class, () -> TarZstdMemberExtractor.extract(
                duplicate, duplicateOutput, "drivers/driver.jar", jar.length, 1_024));
        assertFalse(Files.exists(duplicateOutput));

        Path missing = writeArchive(file("agent-registry.json", "{}".getBytes()));
        Path missingOutput = tempDir.resolve("missing.jar");
        assertThrows(IOException.class, () -> TarZstdMemberExtractor.extract(
                missing, missingOutput, "drivers/driver.jar", jar.length, 1_024));
        assertFalse(Files.exists(missingOutput));

        Path bomb = writeArchive(file("agent-registry.json", new byte[128]), file("drivers/driver.jar", jar));
        Path bombOutput = tempDir.resolve("bomb.jar");
        assertThrows(IOException.class, () -> TarZstdMemberExtractor.extract(
                bomb, bombOutput, "drivers/driver.jar", jar.length, jar.length));
        assertFalse(Files.exists(bombOutput));
    }

    @Test
    void rejectsMemberSizeMismatchAndTruncatedArchive() throws Exception {
        byte[] jar = "jar".getBytes();
        Path archive = writeArchive(file("drivers/driver.jar", jar));
        Path mismatchOutput = tempDir.resolve("mismatch.jar");
        assertThrows(IOException.class, () -> TarZstdMemberExtractor.extract(
                archive, mismatchOutput, "drivers/driver.jar", jar.length + 1L, 1_024));
        assertFalse(Files.exists(mismatchOutput));

        byte[] bytes = Files.readAllBytes(archive);
        Path truncated = tempDir.resolve("truncated.tar.zst");
        Files.write(truncated, java.util.Arrays.copyOf(bytes, bytes.length / 2));
        Path truncatedOutput = tempDir.resolve("truncated.jar");
        assertThrows(IOException.class, () -> TarZstdMemberExtractor.extract(
                truncated, truncatedOutput, "drivers/driver.jar", jar.length, 1_024));
        assertFalse(Files.exists(truncatedOutput));
    }

    private Path writeArchive(EntrySpec... entries) throws IOException {
        ByteArrayOutputStream compressed = new ByteArrayOutputStream();
        try (ZstdOutputStream zstd = new ZstdOutputStream(compressed);
             TarArchiveOutputStream tar = new TarArchiveOutputStream(zstd)) {
            tar.setLongFileMode(TarArchiveOutputStream.LONGFILE_POSIX);
            for (EntrySpec spec : entries) {
                TarArchiveEntry entry = new TarArchiveEntry(spec.name(), spec.linkFlag());
                entry.setSize(spec.content().length);
                if (spec.linkTarget() != null) {
                    entry.setLinkName(spec.linkTarget());
                }
                tar.putArchiveEntry(entry);
                if (spec.content().length > 0) {
                    tar.write(spec.content());
                }
                tar.closeArchiveEntry();
            }
        }
        Path archive = tempDir.resolve("archive-" + System.nanoTime() + ".tar.zst");
        Files.write(archive, compressed.toByteArray());
        return archive;
    }

    private static EntrySpec file(String name, byte[] content) {
        return new EntrySpec(name, content, TarArchiveEntry.LF_NORMAL, null);
    }

    private static EntrySpec symlink(String name, String target) {
        return new EntrySpec(name, new byte[0], TarArchiveEntry.LF_SYMLINK, target);
    }

    private static EntrySpec directory(String name) {
        return new EntrySpec(name, new byte[0], TarArchiveEntry.LF_DIR, null);
    }

    private record EntrySpec(String name, byte[] content, byte linkFlag, String linkTarget) {
    }
}
