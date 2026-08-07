package com.magicsqlai.config;

import lombok.extern.slf4j.Slf4j;
import org.springframework.boot.context.event.ApplicationReadyEvent;
import org.springframework.context.ApplicationListener;
import org.springframework.core.Ordered;
import org.springframework.core.annotation.Order;
import org.springframework.core.env.Environment;
import org.springframework.stereotype.Component;

import java.lang.management.ManagementFactory;
import java.lang.management.MemoryUsage;
import java.nio.charset.Charset;
import java.nio.file.Path;
import java.time.Duration;
import java.time.ZoneId;
import java.util.Locale;

/**
 * Logs a lightweight runtime snapshot once Spring Boot has completed startup.
 *
 * <p>The collector only reads in-process JVM/MXBean values. It deliberately avoids
 * shell commands, WMI queries, network access, and filesystem capacity probes so
 * startup diagnostics remain fast and deterministic.</p>
 */
@Slf4j
@Component
@Order(Ordered.LOWEST_PRECEDENCE)
public class StartupDiagnosticsLogger implements ApplicationListener<ApplicationReadyEvent> {

    private static final double BYTES_PER_MIB = 1024d * 1024d;

    private final Environment environment;

    public StartupDiagnosticsLogger(Environment environment) {
        this.environment = environment;
    }

    @Override
    public void onApplicationEvent(ApplicationReadyEvent event) {
        Duration springStartupTime = event.getTimeTaken();
        executeAsync(() -> logDiagnostics(springStartupTime));
    }

    void executeAsync(Runnable task) {
        Thread diagnosticsThread = new Thread(task, "startup-diagnostics");
        diagnosticsThread.setDaemon(true);
        diagnosticsThread.start();
    }

    void logDiagnostics(Duration springStartupTime) {
        long collectionStartedNanos = System.nanoTime();
        try {
            StartupSnapshot snapshot = collectSnapshot(environment, springStartupTime);
            long collectionMicros = (System.nanoTime() - collectionStartedNanos) / 1_000L;

            log.info("[startup-diagnostics] application ready: springStartupMs={}, jvmUptimeMs={}, "
                            + "diagnosticsCollectionMicros={}",
                    snapshot.springStartupMs(), snapshot.jvmUptimeMs(), collectionMicros);
            log.info("[startup-diagnostics] process: pid={}, processors={}, systemLoadAverage={}, "
                            + "systemCpuLoad={}, processCpuLoad={}",
                    snapshot.pid(), snapshot.availableProcessors(), formatLoadAverage(snapshot.systemLoadAverage()),
                    formatPercentage(snapshot.systemCpuLoad()), formatPercentage(snapshot.processCpuLoad()));
            log.info("[startup-diagnostics] memoryMiB: physicalTotal={}, physicalFree={}, heapUsed={}, "
                            + "heapCommitted={}, heapMax={}",
                    formatMebibytes(snapshot.physicalMemoryTotalBytes()),
                    formatMebibytes(snapshot.physicalMemoryFreeBytes()),
                    formatMebibytes(snapshot.heapUsedBytes()),
                    formatMebibytes(snapshot.heapCommittedBytes()),
                    formatMebibytes(snapshot.heapMaxBytes()));
            log.info("[startup-diagnostics] environment: profiles={}, os='{} {} {}', java='{} {}', "
                            + "locale={}, timezone={}, charset={}, workingDirectory='{}'",
                    snapshot.profiles(), snapshot.osName(), snapshot.osVersion(), snapshot.osArch(),
                    snapshot.javaVendor(), snapshot.javaVersion(), snapshot.locale(), snapshot.timezone(),
                    snapshot.charset(), snapshot.workingDirectory());
        } catch (Exception e) {
            long collectionMicros = (System.nanoTime() - collectionStartedNanos) / 1_000L;
            log.warn("[startup-diagnostics] collection failed after {} microseconds: {}",
                    collectionMicros, e.getMessage());
        }
    }

    static StartupSnapshot collectSnapshot(Environment environment, Duration springStartupTime) {
        java.lang.management.OperatingSystemMXBean baseOsBean = ManagementFactory.getOperatingSystemMXBean();
        MemoryUsage heap = ManagementFactory.getMemoryMXBean().getHeapMemoryUsage();

        double systemCpuLoad = -1d;
        double processCpuLoad = -1d;
        long physicalMemoryTotalBytes = -1L;
        long physicalMemoryFreeBytes = -1L;
        if (baseOsBean instanceof com.sun.management.OperatingSystemMXBean osBean) {
            systemCpuLoad = osBean.getCpuLoad();
            processCpuLoad = osBean.getProcessCpuLoad();
            physicalMemoryTotalBytes = osBean.getTotalMemorySize();
            physicalMemoryFreeBytes = osBean.getFreeMemorySize();
        }

        return new StartupSnapshot(
                springStartupTime == null ? -1L : springStartupTime.toMillis(),
                ManagementFactory.getRuntimeMXBean().getUptime(),
                ProcessHandle.current().pid(),
                Runtime.getRuntime().availableProcessors(),
                baseOsBean.getSystemLoadAverage(),
                systemCpuLoad,
                processCpuLoad,
                physicalMemoryTotalBytes,
                physicalMemoryFreeBytes,
                heap.getUsed(),
                heap.getCommitted(),
                heap.getMax(),
                activeProfiles(environment),
                systemProperty("os.name"),
                systemProperty("os.version"),
                systemProperty("os.arch"),
                systemProperty("java.vendor"),
                systemProperty("java.version"),
                Locale.getDefault().toLanguageTag(),
                ZoneId.systemDefault().getId(),
                Charset.defaultCharset().name(),
                Path.of("").toAbsolutePath().normalize().toString()
        );
    }

    private static String activeProfiles(Environment environment) {
        String[] activeProfiles = environment.getActiveProfiles();
        if (activeProfiles.length > 0) {
            return String.join(",", activeProfiles);
        }
        return "default(" + String.join(",", environment.getDefaultProfiles()) + ")";
    }

    private static String systemProperty(String key) {
        return System.getProperty(key, "unknown");
    }

    static String formatPercentage(double ratio) {
        return ratio < 0d || Double.isNaN(ratio) ? "n/a" : String.format(Locale.ROOT, "%.1f%%", ratio * 100d);
    }

    static String formatLoadAverage(double loadAverage) {
        return loadAverage < 0d || Double.isNaN(loadAverage)
                ? "n/a"
                : String.format(Locale.ROOT, "%.2f", loadAverage);
    }

    static String formatMebibytes(long bytes) {
        return bytes < 0L ? "n/a" : String.format(Locale.ROOT, "%.1f", bytes / BYTES_PER_MIB);
    }

    record StartupSnapshot(
            long springStartupMs,
            long jvmUptimeMs,
            long pid,
            int availableProcessors,
            double systemLoadAverage,
            double systemCpuLoad,
            double processCpuLoad,
            long physicalMemoryTotalBytes,
            long physicalMemoryFreeBytes,
            long heapUsedBytes,
            long heapCommittedBytes,
            long heapMaxBytes,
            String profiles,
            String osName,
            String osVersion,
            String osArch,
            String javaVendor,
            String javaVersion,
            String locale,
            String timezone,
            String charset,
            String workingDirectory
    ) {
    }
}
