package com.magicsqlai.driver.validation;

import com.magicsqlai.driver.registry.ArtifactSet;
import com.magicsqlai.driver.registry.CuratedLicenseReview;
import com.magicsqlai.driver.registry.Gavec;
import com.magicsqlai.driver.registry.LockedArtifact;
import com.magicsqlai.driver.resolver.MavenDriverResolver;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.condition.EnabledOnOs;
import org.junit.jupiter.api.condition.OS;
import org.junit.jupiter.api.io.TempDir;

import javax.tools.ToolProvider;
import java.io.InputStream;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.StandardCopyOption;
import java.security.MessageDigest;
import java.sql.DriverManager;
import java.time.Duration;
import java.util.Base64;
import java.util.HexFormat;
import java.util.List;
import java.util.Map;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.concurrent.atomic.AtomicReference;
import java.util.jar.JarEntry;
import java.util.jar.JarOutputStream;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertSame;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTimeoutPreemptively;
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

    @Test
    @EnabledOnOs(OS.WINDOWS)
    void forkedVerificationLeavesJarImmediatelyMovableAndDeletableOnWindows() throws Exception {
        // 模拟 Trino/GBase 行为：静态初始化阶段读取 jar 内资源，宿主 JVM 内加载会
        // 通过 JarURLConnection 全局缓存永久持有 jar 文件句柄；仅 Windows 以
        // rename/delete 是否成功断言句柄已由 fork JVM 退出彻底释放。
        String source = """
                package fixture;
                public class CachingDriver implements java.sql.Driver {
                  private static final String PAYLOAD;
                  static {
                    String value = "";
                    try (java.io.InputStream in = CachingDriver.class.getResourceAsStream("/fixture-payload.txt")) {
                      if (in != null) {
                        value = new String(in.readAllBytes(), java.nio.charset.StandardCharsets.UTF_8);
                      }
                    } catch (java.io.IOException ignored) {
                    }
                    if (value.isEmpty()) {
                      throw new ExceptionInInitializerError("fixture payload missing");
                    }
                    PAYLOAD = value;
                  }
                  public CachingDriver(){}
                  public boolean acceptsURL(String url){ return url != null && url.startsWith("jdbc:fixture:"); }
                  public java.sql.Connection connect(String u, java.util.Properties p){ return null; }
                  public java.sql.DriverPropertyInfo[] getPropertyInfo(String u, java.util.Properties p){ return new java.sql.DriverPropertyInfo[0]; }
                  public int getMajorVersion(){ return 1; }
                  public int getMinorVersion(){ return 0; }
                  public boolean jdbcCompliant(){ return false; }
                  public java.util.logging.Logger getParentLogger(){ return java.util.logging.Logger.getGlobal(); }
                }
                """;
        Path jar = compileJar("fixture.CachingDriver", source, Map.of("fixture-payload.txt", "payload"));

        new DriverArtifactVerifier(100, 1024 * 1024)
                .verifyUploadedJar(jar, "fixture.CachingDriver", "jdbc:fixture:test");

        Path moved = tempDir.resolve("verified-driver.jar");
        Files.move(jar, moved, StandardCopyOption.ATOMIC_MOVE);
        assertTrue(Files.isRegularFile(moved));
        Files.delete(moved);
        assertTrue(Files.notExists(moved));
    }

    @Test
    void forkedVerificationUsesDriverTcclForResourcesWithoutChangingParentTccl() throws Exception {
        String source = """
                package fixture;
                public class TcclResourceDriver implements java.sql.Driver {
                  public TcclResourceDriver(){
                    try (java.io.InputStream in = Thread.currentThread().getContextClassLoader()
                            .getResourceAsStream("tccl-resource.txt")) {
                      if (in == null || !"中文 resource".equals(new String(in.readAllBytes(), java.nio.charset.StandardCharsets.UTF_8))) {
                        throw new IllegalStateException("TCCL resource missing");
                      }
                    } catch (java.io.IOException e) {
                      throw new RuntimeException(e);
                    }
                  }
                  public boolean acceptsURL(String url){ return url != null && url.startsWith("jdbc:fixture:"); }
                  public java.sql.Connection connect(String u, java.util.Properties p){ return null; }
                  public java.sql.DriverPropertyInfo[] getPropertyInfo(String u, java.util.Properties p){ return new java.sql.DriverPropertyInfo[0]; }
                  public int getMajorVersion(){ return 1; }
                  public int getMinorVersion(){ return 0; }
                  public boolean jdbcCompliant(){ return false; }
                  public java.util.logging.Logger getParentLogger(){ return java.util.logging.Logger.getGlobal(); }
                }
                """;
        Path jar = compileJar("fixture.TcclResourceDriver", source,
                Map.of("tccl-resource.txt", "中文 resource"));
        ClassLoader parentTccl = Thread.currentThread().getContextClassLoader();

        new DriverArtifactVerifier(100, 1024 * 1024)
                .verifyUploadedJar(jar, "fixture.TcclResourceDriver", "jdbc:fixture:test");

        assertSame(parentTccl, Thread.currentThread().getContextClassLoader());
    }

    @Test
    void matchingCompletionMarkerDoesNotPolluteParentDriverManagerOrTccl() throws Exception {
        String source = """
                package fixture;
                public class RegisteredDriver implements java.sql.Driver {
                  static {
                    try {
                      java.sql.DriverManager.registerDriver(new RegisteredDriver());
                    } catch (java.sql.SQLException e) {
                      throw new ExceptionInInitializerError(e);
                    }
                    Thread blocker = new Thread(() -> {
                      try { Thread.sleep(Long.MAX_VALUE); } catch (InterruptedException ignored) { }
                    }, "fixture-driver-blocker");
                    blocker.setDaemon(false);
                    blocker.start();
                  }
                  public RegisteredDriver(){}
                  public boolean acceptsURL(String url){ return url != null && url.startsWith("jdbc:fixture:"); }
                  public java.sql.Connection connect(String u, java.util.Properties p){ return null; }
                  public java.sql.DriverPropertyInfo[] getPropertyInfo(String u, java.util.Properties p){ return new java.sql.DriverPropertyInfo[0]; }
                  public int getMajorVersion(){ return 1; }
                  public int getMinorVersion(){ return 0; }
                  public boolean jdbcCompliant(){ return false; }
                  public java.util.logging.Logger getParentLogger(){ return java.util.logging.Logger.getGlobal(); }
                }
                """;
        Path jar = compileJar("fixture.RegisteredDriver", source, Map.of());
        ClassLoader parentTccl = Thread.currentThread().getContextClassLoader();

        // 成功返回同时证明父进程观察到了 exit=0 与匹配完成标记。
        new DriverArtifactVerifier(100, 1024 * 1024, 5)
                .verifyUploadedJar(jar, "fixture.RegisteredDriver", "jdbc:fixture:test");

        assertSame(parentTccl, Thread.currentThread().getContextClassLoader());
        assertFalse(DriverManager.drivers()
                .anyMatch(driver -> driver.getClass().getName().equals("fixture.RegisteredDriver")));
    }

    @Test
    void forkRequestSupportsUnicodeSpacePathAndCommandLineSizedSampleUrl() throws Exception {
        Path original = compileJar("fixture.LongArgumentDriver", driverSource("LongArgumentDriver", ""), Map.of());
        Path unicodeDir = Files.createDirectories(tempDir.resolve("中文 空格路径"));
        Path jar = unicodeDir.resolve("驱动 文件.jar");
        Files.move(original, jar);
        String longSampleUrl = "jdbc:fixture:" + "中文 参数 ".repeat(8_000);

        new DriverArtifactVerifier(100, 1024 * 1024, 10)
                .verifyUploadedJar(jar, "fixture.LongArgumentDriver", longSampleUrl);

        assertTrue(Files.isRegularFile(jar));
    }

    @Test
    void forkClasspathExcludesParentApplicationClasses() throws Exception {
        String body = "try { Class.forName(\"com.magicsqlai.driver.validation.DriverArtifactVerifier\"); "
                + "throw new IllegalStateException(\"parent classpath leaked\"); "
                + "} catch (ClassNotFoundException expected) { throw new RuntimeException(expected); }";
        Path jar = compileJar("fixture.IsolatedDriver", driverSource("IsolatedDriver", body), Map.of());

        DriverArtifactVerifier.DriverVerificationException error = assertThrows(
                DriverArtifactVerifier.DriverVerificationException.class,
                () -> new DriverArtifactVerifier(100, 1024 * 1024)
                        .verifyUploadedJar(jar, "fixture.IsolatedDriver", "jdbc:fixture:test"));

        assertTrue(error.getMessage().contains("DriverArtifactVerifier"));
    }

    @Test
    void exitZeroDuringStaticInitializationConstructionOrAcceptsUrlIsRejected() throws Exception {
        Path staticExit = compileJar("fixture.StaticExitDriver",
                exitingDriverSource("StaticExitDriver", "System.exit(0);", "", "return true;"), Map.of());
        Path constructorExit = compileJar("fixture.ConstructorExitDriver",
                exitingDriverSource("ConstructorExitDriver", "", "System.exit(0);", "return true;"), Map.of());
        Path acceptsExit = compileJar("fixture.AcceptsExitDriver",
                exitingDriverSource("AcceptsExitDriver", "", "", "System.exit(0); return true;"), Map.of());

        assertExitZeroRejected(staticExit, "fixture.StaticExitDriver");
        assertExitZeroRejected(constructorExit, "fixture.ConstructorExitDriver");
        assertExitZeroRejected(acceptsExit, "fixture.AcceptsExitDriver");
    }

    @Test
    void forkJvmReceivesHostJavaLibraryPathAndTempDirectory() throws Exception {
        String expectedLibraryPath = tempDir.resolve("native 中文 path").toString();
        String expectedTempDirectory = Files.createDirectories(tempDir.resolve("fork 中文 tmp")).toString();
        String encodedLibraryPath = Base64.getEncoder().encodeToString(
                expectedLibraryPath.getBytes(StandardCharsets.UTF_8));
        String encodedTempDirectory = Base64.getEncoder().encodeToString(
                expectedTempDirectory.getBytes(StandardCharsets.UTF_8));
        String constructorBody = "String expectedLibraryPath = new String(java.util.Base64.getDecoder().decode(\""
                + encodedLibraryPath + "\"), java.nio.charset.StandardCharsets.UTF_8); "
                + "String expectedTempDirectory = new String(java.util.Base64.getDecoder().decode(\""
                + encodedTempDirectory + "\"), java.nio.charset.StandardCharsets.UTF_8); "
                + "if (!expectedLibraryPath.equals(System.getProperty(\"java.library.path\"))) "
                + "throw new IllegalStateException(\"java.library.path not inherited\"); "
                + "if (!expectedTempDirectory.equals(System.getProperty(\"java.io.tmpdir\"))) "
                + "throw new IllegalStateException(\"java.io.tmpdir not inherited\");";
        Path jar = compileJar("fixture.NativePathDriver",
                driverSource("NativePathDriver", constructorBody), Map.of());
        String previousLibraryPath = System.getProperty("java.library.path");
        String previousTempDirectory = System.getProperty("java.io.tmpdir");

        try {
            System.setProperty("java.library.path", expectedLibraryPath);
            System.setProperty("java.io.tmpdir", expectedTempDirectory);
            new DriverArtifactVerifier(100, 1024 * 1024)
                    .verifyUploadedJar(jar, "fixture.NativePathDriver", "jdbc:fixture:test");
        } finally {
            if (previousLibraryPath == null) {
                System.clearProperty("java.library.path");
            } else {
                System.setProperty("java.library.path", previousLibraryPath);
            }
            if (previousTempDirectory == null) {
                System.clearProperty("java.io.tmpdir");
            } else {
                System.setProperty("java.io.tmpdir", previousTempDirectory);
            }
        }
    }

    @Test
    void forkOutputDiagnosticsRemainBoundedAndKeepTail() throws Exception {
        String body = "System.out.print(\"x\".repeat(200000)); "
                + "throw new IllegalStateException(\"TAIL_MARKER\");";
        Path jar = compileJar("fixture.NoisyDriver", driverSource("NoisyDriver", body), Map.of());

        DriverArtifactVerifier.DriverVerificationException error = assertThrows(
                DriverArtifactVerifier.DriverVerificationException.class,
                () -> new DriverArtifactVerifier(100, 1024 * 1024)
                        .verifyUploadedJar(jar, "fixture.NoisyDriver", "jdbc:fixture:test"));

        assertTrue(error.getMessage().length() < 1000);
        assertTrue(error.getMessage().contains("TAIL_MARKER"));
    }

    @Test
    void timeoutForciblyDestroysForkedJvm() throws Exception {
        Path pidFile = tempDir.resolve("timeout-child.pid");
        Path jar = compileJar("fixture.TimeoutDriver", hangingDriverSource("TimeoutDriver"),
                Map.of("pid-file.txt", pidFile.toString()));

        DriverArtifactVerifier.DriverVerificationException error = assertThrows(
                DriverArtifactVerifier.DriverVerificationException.class,
                () -> new DriverArtifactVerifier(100, 1024 * 1024, 2)
                        .verifyUploadedJar(jar, "fixture.TimeoutDriver", "jdbc:fixture:test"));

        assertTrue(error.getMessage().contains("超时"));
        waitForFile(pidFile, 2_000);
        assertProcessStopped(Long.parseLong(Files.readString(pidFile).trim()));
    }

    @Test
    void timeoutReturnsBoundedlyAndKillsDescendantHoldingStdout() throws Exception {
        Path descendantPidFile = tempDir.resolve("stdout-descendant.pid");
        Path jar = compileJar("fixture.DescendantHoldingDriver",
                List.of(descendantHoldingDriverSource("Thread.sleep(60000);"), stdoutHolderSource()),
                Map.of("descendant-pid-file.txt", descendantPidFile.toString()), null);

        DriverArtifactVerifier.DriverVerificationException error = assertTimeoutPreemptively(
                Duration.ofSeconds(10),
                () -> assertThrows(DriverArtifactVerifier.DriverVerificationException.class,
                        () -> new DriverArtifactVerifier(100, 1024 * 1024, 2)
                                .verifyUploadedJar(jar, "fixture.DescendantHoldingDriver",
                                        "jdbc:fixture:test")));

        assertTrue(error.getMessage().contains("超时"));
        waitForFile(descendantPidFile, 2_000);
        assertProcessStopped(Long.parseLong(Files.readString(descendantPidFile).trim()));
    }

    @Test
    void normalHelperExitKillsDescendantHoldingStdoutBeforeReturning() throws Exception {
        Path descendantPidFile = tempDir.resolve("normal-stdout-descendant.pid");
        Path jar = compileJar("fixture.DescendantHoldingDriver",
                List.of(descendantHoldingDriverSource(""), stdoutHolderSource()),
                Map.of("descendant-pid-file.txt", descendantPidFile.toString()), null);

        assertTimeoutPreemptively(Duration.ofSeconds(10),
                () -> new DriverArtifactVerifier(100, 1024 * 1024, 5)
                        .verifyUploadedJar(jar, "fixture.DescendantHoldingDriver",
                                "jdbc:fixture:test"));

        waitForFile(descendantPidFile, 2_000);
        assertProcessStopped(Long.parseLong(Files.readString(descendantPidFile).trim()));
    }

    @Test
    void exitZeroDriverKillsRecordedDescendantHoldingStdoutAndReturnsBoundedly() throws Exception {
        Path descendantPidFile = tempDir.resolve("exit-zero-stdout-descendant.pid");
        Path jar = compileJar("fixture.DescendantHoldingDriver",
                List.of(descendantHoldingDriverSource("Thread.sleep(100); System.exit(0);"),
                        stdoutHolderSource()),
                Map.of("descendant-pid-file.txt", descendantPidFile.toString()), null);

        DriverArtifactVerifier.DriverVerificationException error = assertTimeoutPreemptively(
                Duration.ofSeconds(10),
                () -> assertThrows(DriverArtifactVerifier.DriverVerificationException.class,
                        () -> new DriverArtifactVerifier(100, 1024 * 1024, 5)
                                .verifyUploadedJar(jar, "fixture.DescendantHoldingDriver",
                                        "jdbc:fixture:test")));

        assertTrue(error.getMessage().contains("完成标记"));
        waitForFile(descendantPidFile, 2_000);
        assertProcessStopped(Long.parseLong(Files.readString(descendantPidFile).trim()));
    }

    @Test
    void interruptionForciblyDestroysForkedJvmAndRestoresInterruptFlag() throws Exception {
        Path pidFile = tempDir.resolve("interrupted-child.pid");
        Path jar = compileJar("fixture.InterruptedDriver", hangingDriverSource("InterruptedDriver"),
                Map.of("pid-file.txt", pidFile.toString()));
        AtomicReference<Throwable> failure = new AtomicReference<>();
        AtomicBoolean interrupted = new AtomicBoolean();
        Thread verificationThread = new Thread(() -> {
            try {
                new DriverArtifactVerifier(100, 1024 * 1024, 30)
                        .verifyUploadedJar(jar, "fixture.InterruptedDriver", "jdbc:fixture:test");
            } catch (Throwable e) {
                failure.set(e);
                interrupted.set(Thread.currentThread().isInterrupted());
            }
        }, "driver-verification-test");
        verificationThread.setDaemon(true);
        verificationThread.start();

        try {
            waitForFile(pidFile, 10_000);
            long pid = Long.parseLong(Files.readString(pidFile).trim());
            verificationThread.interrupt();
            verificationThread.join(10_000);

            assertFalse(verificationThread.isAlive());
            assertTrue(failure.get() instanceof DriverArtifactVerifier.DriverVerificationException);
            assertTrue(failure.get().getMessage().contains("中断"));
            assertTrue(interrupted.get());
            assertProcessStopped(pid);
        } finally {
            if (verificationThread.isAlive()) {
                verificationThread.interrupt();
                verificationThread.join(5_000);
            }
        }
    }

    private void assertExitZeroRejected(Path jar, String driverClass) {
        DriverArtifactVerifier.DriverVerificationException error = assertThrows(
                DriverArtifactVerifier.DriverVerificationException.class,
                () -> new DriverArtifactVerifier(100, 1024 * 1024, 5)
                        .verifyUploadedJar(jar, driverClass, "jdbc:fixture:test"));
        assertTrue(error.getMessage().contains("完成标记"));
    }

    private static String exitingDriverSource(String simpleName, String staticBody,
                                              String constructorBody, String acceptsBody) {
        return """
                package fixture;
                public class %s implements java.sql.Driver {
                  static { %s }
                  public %s(){ %s }
                  public boolean acceptsURL(String url){ %s }
                  public java.sql.Connection connect(String u, java.util.Properties p){ return null; }
                  public java.sql.DriverPropertyInfo[] getPropertyInfo(String u, java.util.Properties p){ return new java.sql.DriverPropertyInfo[0]; }
                  public int getMajorVersion(){ return 1; }
                  public int getMinorVersion(){ return 0; }
                  public boolean jdbcCompliant(){ return false; }
                  public java.util.logging.Logger getParentLogger(){ return java.util.logging.Logger.getGlobal(); }
                }
                """.formatted(simpleName, staticBody, simpleName, constructorBody, acceptsBody);
    }

    private static String descendantHoldingDriverSource(String terminalBody) {
        return """
                package fixture;
                public class DescendantHoldingDriver implements java.sql.Driver {
                  static {
                    try (java.io.InputStream in = DescendantHoldingDriver.class
                            .getResourceAsStream("/descendant-pid-file.txt")) {
                      String pidPath = new String(in.readAllBytes(), java.nio.charset.StandardCharsets.UTF_8);
                      String binary = System.getProperty("os.name", "")
                              .toLowerCase(java.util.Locale.ROOT).contains("win") ? "java.exe" : "java";
                      String javaExecutable = java.nio.file.Path.of(
                              System.getProperty("java.home"), "bin", binary).toString();
                      String ownJar = java.nio.file.Path.of(DescendantHoldingDriver.class.getProtectionDomain()
                              .getCodeSource().getLocation().toURI()).toString();
                      new ProcessBuilder(javaExecutable, "-cp", ownJar, "fixture.StdoutHolder", pidPath)
                              .inheritIO().start();
                      java.nio.file.Path pidFile = java.nio.file.Path.of(pidPath);
                      long deadline = System.nanoTime() + 5_000_000_000L;
                      while (!java.nio.file.Files.isRegularFile(pidFile) && System.nanoTime() < deadline) {
                        Thread.sleep(10);
                      }
                      if (!java.nio.file.Files.isRegularFile(pidFile)) {
                        throw new IllegalStateException("stdout descendant did not start");
                      }
                      %s
                    } catch (Exception e) {
                      throw new ExceptionInInitializerError(e);
                    }
                  }
                  public DescendantHoldingDriver(){}
                  public boolean acceptsURL(String url){ return true; }
                  public java.sql.Connection connect(String u, java.util.Properties p){ return null; }
                  public java.sql.DriverPropertyInfo[] getPropertyInfo(String u, java.util.Properties p){ return new java.sql.DriverPropertyInfo[0]; }
                  public int getMajorVersion(){ return 1; }
                  public int getMinorVersion(){ return 0; }
                  public boolean jdbcCompliant(){ return false; }
                  public java.util.logging.Logger getParentLogger(){ return java.util.logging.Logger.getGlobal(); }
                }
                """.formatted(terminalBody);
    }

    private static String stdoutHolderSource() {
        return """
                package fixture;
                public class StdoutHolder {
                  public static void main(String[] args) throws Exception {
                    java.nio.file.Files.writeString(java.nio.file.Path.of(args[0]),
                            Long.toString(ProcessHandle.current().pid()));
                    System.out.println("DESCENDANT_HOLDING_STDOUT");
                    System.out.flush();
                    Thread.sleep(60000);
                  }
                }
                """;
    }

    private static String hangingDriverSource(String simpleName) {
        return """
                package fixture;
                public class %s implements java.sql.Driver {
                  static {
                    try (java.io.InputStream in = %s.class.getResourceAsStream("/pid-file.txt")) {
                      String path = new String(in.readAllBytes(), java.nio.charset.StandardCharsets.UTF_8);
                      java.nio.file.Files.writeString(java.nio.file.Path.of(path),
                              Long.toString(ProcessHandle.current().pid()));
                      Thread.sleep(60000);
                    } catch (Exception e) {
                      throw new ExceptionInInitializerError(e);
                    }
                  }
                  public %s(){}
                  public boolean acceptsURL(String url){ return url != null && url.startsWith("jdbc:fixture:"); }
                  public java.sql.Connection connect(String u, java.util.Properties p){ return null; }
                  public java.sql.DriverPropertyInfo[] getPropertyInfo(String u, java.util.Properties p){ return new java.sql.DriverPropertyInfo[0]; }
                  public int getMajorVersion(){ return 1; }
                  public int getMinorVersion(){ return 0; }
                  public boolean jdbcCompliant(){ return false; }
                  public java.util.logging.Logger getParentLogger(){ return java.util.logging.Logger.getGlobal(); }
                }
                """.formatted(simpleName, simpleName, simpleName);
    }

    private static void waitForFile(Path file, long timeoutMillis) throws Exception {
        long deadline = System.nanoTime() + timeoutMillis * 1_000_000;
        while (!Files.isRegularFile(file) && System.nanoTime() < deadline) {
            Thread.sleep(20);
        }
        assertTrue(Files.isRegularFile(file), "child PID file was not created: " + file);
    }

    private static void assertProcessStopped(long pid) throws Exception {
        long deadline = System.nanoTime() + 5_000_000_000L;
        while (ProcessHandle.of(pid).map(ProcessHandle::isAlive).orElse(false)
                && System.nanoTime() < deadline) {
            Thread.sleep(20);
        }
        assertFalse(ProcessHandle.of(pid).map(ProcessHandle::isAlive).orElse(false),
                "forked verifier process is still alive: " + pid);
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
