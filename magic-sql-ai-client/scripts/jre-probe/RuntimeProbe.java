// Runtime contract probe for the jlink-trimmed runtime.
// See the JDK21 / JRE trimming implementation doc under docs/, section 8.3.
//
// DO NOT run this by hand -- use `npm run jre:probe`, which compiles with the
// full JDK first and then runs the class on the target runtime.
//
//   WRONG:  <RUNTIME>/bin/java RuntimeProbe.java
//           -> java.lang.InternalError: Module jdk.compiler not in boot Layer
//           The single-file source launcher needs jdk.compiler, which a trimmed
//           runtime correctly does not ship. Precompiling is mandatory.
//
//   RIGHT:  <JDK21_HOME>/bin/javac -encoding UTF-8 -d out RuntimeProbe.java
//           <RUNTIME>/bin/java -cp out RuntimeProbe
//
// This file MUST stay pure ASCII (0 bytes > 0x7F). Three traps, all hit for real:
//   1. Pasting CJK literals: on a Chinese Windows box javac defaults to GBK and
//      the file fails to compile with "unmappable character".
//   2. Writing backslash-u escapes instead: editors and tooling in the chain tend
//      to normalize them back into real CJK characters, i.e. back to trap 1.
//   3. A backslash-u sequence inside a COMMENT is still parsed. The Java lexer
//      resolves unicode escapes before tokenizing and does not exempt comments,
//      so a malformed one in a comment is a compile error.
// Resolution: CJK expectations are built at runtime from code points via cp().
// Verify with: bytes above 0x7F must be zero.
//
// Exit 0 = all nine probes green. Exit 1 = at least one probe failed.

import java.nio.charset.Charset;
import java.time.LocalDate;
import java.time.Month;
import java.time.format.DateTimeFormatter;
import java.time.format.TextStyle;
import java.util.Locale;

public class RuntimeProbe {

    private static int failed = 0;

    public static void main(String[] args) {
        System.out.println("java.version   = " + System.getProperty("java.version"));
        System.out.println("java.vendor    = " + System.getProperty("java.vendor"));
        System.out.println("java.home      = " + System.getProperty("java.home"));
        System.out.println("os.arch        = " + System.getProperty("os.arch"));
        System.out.println("file.encoding  = " + System.getProperty("file.encoding"));
        System.out.println("default locale = " + Locale.getDefault());
        System.out.println("----------------------------------------");

        probeCharsets();
        probeEcdhe();
        probeUnsafe();
        probeChineseMonth();
        probeChineseDate();
        probeZipFs();
        probeAwt();
        probeJndi();

        System.out.println("----------------------------------------");
        if (failed == 0) {
            System.out.println("RESULT: ALL PROBES PASSED");
        } else {
            System.out.println("RESULT: " + failed + " PROBE(S) FAILED");
        }
        System.exit(failed == 0 ? 0 : 1);
    }

    // Probe 1: GBK / GB18030. Measured on 17: both true even under java.se,
    // so jdk.charsets is a conservative inclusion rather than a hard need.
    private static void probeCharsets() {
        check("charset GBK", Charset.isSupported("GBK"), "true");
        check("charset GB18030", Charset.isSupported("GB18030"), "true");
    }

    // Probe 2: ECDHE cipher suites. Guards jdk.crypto.ec.
    // Measured 0 under java.se on 17 -> TLS to every database breaks.
    // Assert > 0 only: the exact count differs between distributions/versions.
    private static void probeEcdhe() {
        try {
            javax.net.ssl.SSLContext ctx = javax.net.ssl.SSLContext.getDefault();
            String[] suites = ctx.getSupportedSSLParameters().getCipherSuites();
            int ecdhe = 0;
            for (String s : suites) {
                if (s.contains("ECDHE")) {
                    ecdhe++;
                }
            }
            check("ECDHE cipher suites (" + ecdhe + " of " + suites.length + " total)",
                    ecdhe > 0, "> 0");
        } catch (Exception e) {
            fail("ECDHE cipher suites", e.toString(), "> 0");
        }
    }

    // Probe 3: sun.misc.Unsafe. Guards jdk.unsupported.
    // Druid / Netty / Caffeine all depend on it.
    private static void probeUnsafe() {
        try {
            Class.forName("sun.misc.Unsafe");
            check("sun.misc.Unsafe loadable", true, "loadable");
        } catch (Throwable t) {
            fail("sun.misc.Unsafe loadable", t.getClass().getSimpleName(), "loadable");
        }
    }

    // Probe 4: Chinese month. Guards jdk.localedata.
    // Measured "Jan" under java.se on 17 instead of the Chinese form.
    private static void probeChineseMonth() {
        String actual = Month.JANUARY.getDisplayName(TextStyle.FULL, Locale.CHINA);
        // U+4E00 U+6708 == "yi yue" == January in Chinese.
        // Built from code points on purpose: keeps this file pure ASCII without
        // relying on unicode escapes surviving every editor/tool in the chain.
        String expected = cp(0x4E00, 0x6708);
        check("Chinese month JANUARY -> " + toEscaped(actual),
                expected.equals(actual), toEscaped(expected));
    }

    // Probe 5: Chinese date pattern renders CJK literals correctly.
    // NOT a jdk.localedata guard: the CJK characters come from the pattern string
    // itself, so this passes even on a runtime with no locale data (measured PASS
    // under java.se on 21, where probe 4 correctly failed). It guards the
    // charset/encoding path end to end. Probe 4 is the localedata detector.
    private static void probeChineseDate() {
        // Pattern: yyyy + U+5E74 (nian) + MM + U+6708 (yue) + dd + U+65E5 (ri)
        String pattern = "yyyy" + cp(0x5E74) + "MM" + cp(0x6708) + "dd" + cp(0x65E5);
        try {
            String actual = LocalDate.of(2026, 7, 27)
                    .format(DateTimeFormatter.ofPattern(pattern, Locale.CHINA));
            String expected = "2026" + cp(0x5E74) + "07" + cp(0x6708) + "27" + cp(0x65E5);
            check("Chinese date -> " + toEscaped(actual),
                    expected.equals(actual), toEscaped(expected));
        } catch (Exception e) {
            fail("Chinese date", e.toString(), "2026-nian-07-yue-27-ri");
        }
    }

    // Probe 6a: jdk.zipfs. Needed for xlsx/archive read-write.
    private static void probeZipFs() {
        boolean found = java.nio.file.spi.FileSystemProvider.installedProviders()
                .stream().anyMatch(p -> "jar".equals(p.getScheme()));
        check("jdk.zipfs (jar FileSystemProvider)", found, "present");
    }

    // Probe 6b: java.desktop. poi-ooxml needs it; Spring BeanWrapperImpl needs
    // java.beans.Introspector which also lives there.
    private static void probeAwt() {
        try {
            Class.forName("java.awt.Color");
            Class.forName("java.beans.Introspector");
            check("java.desktop (awt + beans.Introspector)", true, "present");
        } catch (Throwable t) {
            fail("java.desktop (awt + beans.Introspector)", t.getClass().getSimpleName(), "present");
        }
    }

    // Probe 6c: java.naming. JDBC drivers and mongodb+srv:// SRV lookup need JNDI.
    private static void probeJndi() {
        try {
            Class.forName("javax.naming.InitialContext");
            Class.forName("javax.naming.directory.InitialDirContext");
            check("java.naming (JNDI)", true, "present");
        } catch (Throwable t) {
            fail("java.naming (JNDI)", t.getClass().getSimpleName(), "present");
        }
    }

    // Build a string from code points, so that no non-ASCII byte ever appears
    // in this source file. See the trap notes in the header comment.
    private static String cp(int... codePoints) {
        return new String(codePoints, 0, codePoints.length);
    }

    private static void check(String name, boolean ok, String expected) {
        if (ok) {
            System.out.println("  [ OK ] " + name);
        } else {
            failed++;
            System.out.println("  [FAIL] " + name + "  (expected " + expected + ")");
        }
    }

    private static void fail(String name, String actual, String expected) {
        failed++;
        System.out.println("  [FAIL] " + name + " -> " + actual + "  (expected " + expected + ")");
    }

    // Render non-ASCII as escapes so the report stays readable on a GBK console.
    private static String toEscaped(String s) {
        StringBuilder sb = new StringBuilder();
        for (char c : s.toCharArray()) {
            if (c < 128) {
                sb.append(c);
            } else {
                sb.append(String.format("\\u%04x", (int) c));
            }
        }
        return sb.toString();
    }
}
