package com.magicsqlai.driver.validation;

import com.magicsqlai.driver.registry.ArtifactSet;
import com.magicsqlai.driver.registry.CuratedLicenseReview;
import com.magicsqlai.driver.registry.Gavec;
import com.magicsqlai.driver.registry.LockedArtifact;
import com.magicsqlai.driver.resolver.MavenDriverResolver;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;

import javax.tools.ToolProvider;
import java.io.InputStream;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.security.MessageDigest;
import java.util.HexFormat;
import java.util.List;
import java.util.Map;
import java.util.jar.JarEntry;
import java.util.jar.JarOutputStream;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;

class DriverArtifactVerifierTest {

    @TempDir
    Path tempDir;

    @Test
    void verifiesLockedDriverAndReturnsFileManifest() throws Exception {
        Path jar = compileJar("fixture.GoodDriver", driverSource("GoodDriver", ""),
                Map.of("META-INF/services/java.sql.Driver", "fixture.GoodDriver\n"));
        Fixture fixture = fixture(jar);

        DriverArtifactVerifier.VerificationResult result = new DriverArtifactVerifier(100, 1024 * 1024)
                .verify(fixture.set(), fixture.resolved(), jar, "fixture.GoodDriver", "jdbc:fixture:test");

        assertEquals("fixture.GoodDriver", result.driverClass());
        assertEquals(1, result.files().size());
        assertEquals(sha256(jar), result.files().get(0).sha256());
    }

    @Test
    void verifiesUncuratedClosureStructurallyAndComputesActualManifest() throws Exception {
        Path jar = compileJar("fixture.LegacyDriver", driverSource("LegacyDriver", ""),
                Map.of("META-INF/services/java.sql.Driver", "fixture.LegacyDriver\n"));
        Gavec gavec = new Gavec("fixture", "legacy-driver", "1.0.0", "jar", "");
        MavenDriverResolver.ResolvedArtifact resolved = new MavenDriverResolver.ResolvedArtifact(
                gavec, jar, Files.size(jar), sha256(jar), "fixture");

        DriverArtifactVerifier.VerificationResult result = new DriverArtifactVerifier(100, 1024 * 1024)
                .verifyRelease(List.of(resolved), jar, "fixture.LegacyDriver", "jdbc:fixture:test");

        assertEquals("fixture.LegacyDriver", result.driverClass());
        assertEquals(1, result.files().size());
        assertEquals(Files.size(jar), result.files().get(0).size());
        assertEquals(sha256(jar), result.files().get(0).sha256());
    }

    @Test
    void rejectsUncuratedRootServiceMismatchAndDuplicateArtifacts() throws Exception {
        Path mismatch = compileJar("fixture.LegacyDriver", driverSource("LegacyDriver", ""),
                Map.of("META-INF/services/java.sql.Driver", "fixture.OtherDriver\n"));
        Gavec gavec = new Gavec("fixture", "legacy-driver", "1.0.0", "jar", "");
        MavenDriverResolver.ResolvedArtifact resolved = new MavenDriverResolver.ResolvedArtifact(
                gavec, mismatch, Files.size(mismatch), sha256(mismatch), "fixture");
        DriverArtifactVerifier verifier = new DriverArtifactVerifier(100, 1024 * 1024);

        assertThrows(DriverArtifactVerifier.DriverVerificationException.class,
                () -> verifier.verifyRelease(List.of(resolved), mismatch,
                        "fixture.LegacyDriver", "jdbc:fixture:test"));
        assertThrows(DriverArtifactVerifier.DriverVerificationException.class,
                () -> verifier.verifyRelease(List.of(resolved, resolved), mismatch,
                        "fixture.LegacyDriver", "jdbc:fixture:test"));
    }

    @Test
    void rejectsHashMismatchCorruptionWrongClassAndNonDriver() throws Exception {
        DriverArtifactVerifier verifier = new DriverArtifactVerifier(100, 1024 * 1024);
        Path good = compileJar("fixture.GoodDriver", driverSource("GoodDriver", ""), Map.of());
        Fixture fixture = fixture(good);
        LockedArtifact wrongHash = new LockedArtifact(fixture.lock().gavec(), fixture.lock().size(),
                "0".repeat(64), fixture.lock().canonicalSource(), fixture.lock().licenseReview());
        assertThrows(DriverArtifactVerifier.DriverVerificationException.class,
                () -> verifier.verify(new ArtifactSet("bad-hash", true, wrongHash.gavec(), List.of(wrongHash)), fixture.resolved(),
                        good, "fixture.GoodDriver", "jdbc:fixture:test"));

        Path corrupt = tempDir.resolve("corrupt.jar");
        Files.write(corrupt, new byte[]{1, 2, 3, 4});
        Fixture corruptFixture = fixture(corrupt);
        assertThrows(DriverArtifactVerifier.DriverVerificationException.class,
                () -> verifier.verify(corruptFixture.set(), corruptFixture.resolved(), corrupt,
                        "fixture.GoodDriver", "jdbc:fixture:test"));

        assertThrows(DriverArtifactVerifier.DriverVerificationException.class,
                () -> verifier.verify(fixture.set(), fixture.resolved(), good,
                        "fixture.AbsentDriver", "jdbc:fixture:test"));

        Path nonDriver = compileJar("fixture.NotDriver", "package fixture; public class NotDriver {}", Map.of());
        Fixture nonDriverFixture = fixture(nonDriver);
        assertThrows(DriverArtifactVerifier.DriverVerificationException.class,
                () -> verifier.verify(nonDriverFixture.set(), nonDriverFixture.resolved(), nonDriver,
                        "fixture.NotDriver", "jdbc:fixture:test"));
    }

    @Test
    void rejectsMissingDependencyServiceMismatchAndZipLimits() throws Exception {
        DriverArtifactVerifier verifier = new DriverArtifactVerifier(100, 1024 * 1024);
        String missingSource = driverSource("MissingDriver", "new MissingDependency();");
        Path missing = compileJarOmitting("fixture.MissingDriver", missingSource,
                "package fixture; public class MissingDependency {}", "fixture/MissingDependency.class");
        Fixture missingFixture = fixture(missing);
        assertThrows(DriverArtifactVerifier.DriverVerificationException.class,
                () -> verifier.verify(missingFixture.set(), missingFixture.resolved(), missing,
                        "fixture.MissingDriver", "jdbc:fixture:test"));

        Path mismatch = compileJar("fixture.ServiceDriver", driverSource("ServiceDriver", ""),
                Map.of("META-INF/services/java.sql.Driver", "fixture.OtherDriver\n"));
        Fixture mismatchFixture = fixture(mismatch);
        assertThrows(DriverArtifactVerifier.DriverVerificationException.class,
                () -> verifier.verify(mismatchFixture.set(), mismatchFixture.resolved(), mismatch,
                        "fixture.ServiceDriver", "jdbc:fixture:test"));

        Path manyEntries = compileJar("fixture.ManyDriver", driverSource("ManyDriver", ""),
                Map.of("one.txt", "1", "two.txt", "2"));
        Fixture manyFixture = fixture(manyEntries);
        assertThrows(DriverArtifactVerifier.DriverVerificationException.class,
                () -> new DriverArtifactVerifier(1, 1024 * 1024).verify(
                        manyFixture.set(), manyFixture.resolved(), manyEntries,
                        "fixture.ManyDriver", "jdbc:fixture:test"));

        Path traversal = compileJar("fixture.TraversalDriver", driverSource("TraversalDriver", ""),
                Map.of("../escape.txt", "bad"));
        Fixture traversalFixture = fixture(traversal);
        assertThrows(DriverArtifactVerifier.DriverVerificationException.class,
                () -> verifier.verify(traversalFixture.set(), traversalFixture.resolved(), traversal,
                        "fixture.TraversalDriver", "jdbc:fixture:test"));

        Path absolute = compileJar("fixture.AbsoluteDriver", driverSource("AbsoluteDriver", ""),
                Map.of("/absolute.txt", "bad"));
        Fixture absoluteFixture = fixture(absolute);
        DriverArtifactVerifier.DriverVerificationException absoluteError = assertThrows(
                DriverArtifactVerifier.DriverVerificationException.class,
                () -> verifier.verify(absoluteFixture.set(), absoluteFixture.resolved(), absolute,
                        "fixture.AbsoluteDriver", "jdbc:fixture:test"));
        assertTrue(absoluteError.getMessage().contains("绝对路径"));

        Path oversized = compileJar("fixture.OversizedDriver", driverSource("OversizedDriver", ""),
                Map.of("large.txt", "x".repeat(4096)));
        Fixture oversizedFixture = fixture(oversized);
        DriverArtifactVerifier.DriverVerificationException oversizedError = assertThrows(
                DriverArtifactVerifier.DriverVerificationException.class,
                () -> new DriverArtifactVerifier(100, 128).verify(
                        oversizedFixture.set(), oversizedFixture.resolved(), oversized,
                        "fixture.OversizedDriver", "jdbc:fixture:test"));
        assertTrue(oversizedError.getMessage().contains("总解压大小"));
    }

    private Fixture fixture(Path jar) throws Exception {
        Gavec gavec = new Gavec("fixture", "driver", "1.0.0", "jar", "");
        CuratedLicenseReview review = new CuratedLicenseReview("MIT", "APPROVED", true,
                List.of("https://licenses.example.invalid/fixture"));
        LockedArtifact lock = new LockedArtifact(gavec, Files.size(jar), sha256(jar),
                "https://repo.maven.apache.org/maven2/fixture/driver/1.0.0/driver-1.0.0.jar", review);
        ArtifactSet set = new ArtifactSet("fixture", true, gavec, List.of(lock));
        MavenDriverResolver.ResolvedArtifact resolved = new MavenDriverResolver.ResolvedArtifact(
                gavec, jar, lock.size(), lock.sha256(), "fixture");
        return new Fixture(lock, set, List.of(resolved));
    }

    private Path compileJar(String className, String source, Map<String, String> extras) throws Exception {
        return compileJar(className, List.of(source), extras, null);
    }

    private Path compileJarOmitting(String className, String source, String dependencySource,
                                    String omittedClass) throws Exception {
        return compileJar(className, List.of(source, dependencySource), Map.of(), omittedClass);
    }

    private Path compileJar(String className, List<String> sources, Map<String, String> extras,
                            String omittedClass) throws Exception {
        Path sourceDir = Files.createTempDirectory(tempDir, "src");
        Path classesDir = Files.createTempDirectory(tempDir, "classes");
        java.util.ArrayList<String> args = new java.util.ArrayList<>();
        args.add("-d");
        args.add(classesDir.toString());
        for (String source : sources) {
            String simpleName = source.substring(source.indexOf("class ") + 6).split("[ {]", 2)[0];
            Path file = sourceDir.resolve(simpleName + ".java");
            Files.writeString(file, source, StandardCharsets.UTF_8);
            args.add(file.toString());
        }
        int result = ToolProvider.getSystemJavaCompiler().run(null, null, null, args.toArray(String[]::new));
        if (result != 0) {
            throw new IllegalStateException("fixture javac failed: " + result);
        }
        Path jar = Files.createTempFile(tempDir, className.substring(className.lastIndexOf('.') + 1), ".jar");
        try (JarOutputStream output = new JarOutputStream(Files.newOutputStream(jar))) {
            try (var walk = Files.walk(classesDir)) {
                for (Path file : walk.filter(Files::isRegularFile).toList()) {
                    String name = classesDir.relativize(file).toString().replace('\\', '/');
                    if (name.equals(omittedClass)) {
                        continue;
                    }
                    output.putNextEntry(new JarEntry(name));
                    Files.copy(file, output);
                    output.closeEntry();
                }
            }
            for (Map.Entry<String, String> extra : extras.entrySet()) {
                output.putNextEntry(new JarEntry(extra.getKey()));
                output.write(extra.getValue().getBytes(StandardCharsets.UTF_8));
                output.closeEntry();
            }
        }
        return jar;
    }

    private static String driverSource(String simpleName, String constructorBody) {
        return """
                package fixture;
                public class %s implements java.sql.Driver {
                  public %s(){ %s }
                  public boolean acceptsURL(String url){ return url != null && url.startsWith("jdbc:fixture:"); }
                  public java.sql.Connection connect(String u, java.util.Properties p){ return null; }
                  public java.sql.DriverPropertyInfo[] getPropertyInfo(String u, java.util.Properties p){ return new java.sql.DriverPropertyInfo[0]; }
                  public int getMajorVersion(){ return 1; }
                  public int getMinorVersion(){ return 0; }
                  public boolean jdbcCompliant(){ return false; }
                  public java.util.logging.Logger getParentLogger(){ return java.util.logging.Logger.getGlobal(); }
                }
                """.formatted(simpleName, simpleName, constructorBody);
    }

    private static String sha256(Path file) throws Exception {
        MessageDigest digest = MessageDigest.getInstance("SHA-256");
        try (InputStream input = Files.newInputStream(file)) {
            input.transferTo(new java.security.DigestOutputStream(java.io.OutputStream.nullOutputStream(), digest));
        }
        return HexFormat.of().formatHex(digest.digest());
    }

    private record Fixture(LockedArtifact lock, ArtifactSet set,
                           List<MavenDriverResolver.ResolvedArtifact> resolved) {
    }
}
