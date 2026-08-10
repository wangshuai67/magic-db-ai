package com.magicsqlai.config;

import ch.qos.logback.classic.Level;
import ch.qos.logback.classic.Logger;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.springframework.boot.SpringApplication;
import org.springframework.boot.context.event.ApplicationReadyEvent;
import org.springframework.boot.test.system.CapturedOutput;
import org.springframework.boot.test.system.OutputCaptureExtension;
import org.springframework.context.annotation.AnnotationConfigApplicationContext;
import org.springframework.mock.env.MockEnvironment;
import org.slf4j.LoggerFactory;

import java.time.Duration;
import java.util.concurrent.atomic.AtomicReference;

import static org.assertj.core.api.Assertions.assertThat;

@ExtendWith(OutputCaptureExtension.class)
class StartupDiagnosticsLoggerTest {

    private final Logger diagnosticsLogger =
            (Logger) LoggerFactory.getLogger(StartupDiagnosticsLogger.class);
    private Level originalLogLevel;

    @BeforeEach
    void enableDiagnosticsInfoLogging() {
        originalLogLevel = diagnosticsLogger.getLevel();
        diagnosticsLogger.setLevel(Level.INFO);
    }

    @AfterEach
    void restoreDiagnosticsLogLevel() {
        diagnosticsLogger.setLevel(originalLogLevel);
    }

    @Test
    void logsStartupDurationLoadMemoryAndEnvironment(CapturedOutput output) {
        MockEnvironment environment = new MockEnvironment();
        environment.setActiveProfiles("electron", "diagnostic-test");
        StartupDiagnosticsLogger listener = new StartupDiagnosticsLogger(environment) {
            @Override
            void executeAsync(Runnable task) {
                task.run();
            }
        };

        try (AnnotationConfigApplicationContext context = new AnnotationConfigApplicationContext()) {
            ApplicationReadyEvent event = new ApplicationReadyEvent(
                    new SpringApplication(Object.class),
                    new String[0],
                    context,
                    Duration.ofMillis(1_234));

            listener.onApplicationEvent(event);
        }

        assertThat(output)
                .contains("[startup-diagnostics] application ready: springStartupMs=1234")
                .contains("diagnosticsCollectionMicros=")
                .contains("[startup-diagnostics] process: pid=")
                .contains("systemCpuLoad=")
                .contains("processCpuLoad=")
                .contains("[startup-diagnostics] memoryMiB: physicalTotal=")
                .contains("heapMax=")
                .contains("[startup-diagnostics] environment: profiles=electron,diagnostic-test")
                .contains("timezone=")
                .contains("charset=")
                .contains("workingDirectory='");
    }

    @Test
    void readyEventDispatchesDiagnosticsWithoutRunningCollectionInline(CapturedOutput output) {
        AtomicReference<Runnable> scheduledTask = new AtomicReference<>();
        StartupDiagnosticsLogger listener = new StartupDiagnosticsLogger(new MockEnvironment()) {
            @Override
            void executeAsync(Runnable task) {
                scheduledTask.set(task);
            }
        };

        try (AnnotationConfigApplicationContext context = new AnnotationConfigApplicationContext()) {
            listener.onApplicationEvent(new ApplicationReadyEvent(
                    new SpringApplication(Object.class),
                    new String[0],
                    context,
                    Duration.ofMillis(50)));
        }

        assertThat(scheduledTask.get()).isNotNull();
        assertThat(output).doesNotContain("[startup-diagnostics] application ready");

        scheduledTask.get().run();
        assertThat(output).contains("[startup-diagnostics] application ready: springStartupMs=50");
    }

    @Test
    void snapshotUsesDefaultProfileAndContainsUsableRuntimeValues() {
        StartupDiagnosticsLogger.StartupSnapshot snapshot = StartupDiagnosticsLogger.collectSnapshot(
                new MockEnvironment(), Duration.ofMillis(25));

        assertThat(snapshot.springStartupMs()).isEqualTo(25);
        assertThat(snapshot.jvmUptimeMs()).isNotNegative();
        assertThat(snapshot.pid()).isPositive();
        assertThat(snapshot.availableProcessors()).isPositive();
        assertThat(snapshot.heapUsedBytes()).isNotNegative();
        assertThat(snapshot.heapCommittedBytes()).isPositive();
        assertThat(snapshot.profiles()).startsWith("default(");
        assertThat(snapshot.javaVersion()).isNotBlank();
        assertThat(snapshot.workingDirectory()).isNotBlank();
    }

    @Test
    void unavailableMetricsAreRenderedExplicitly() {
        assertThat(StartupDiagnosticsLogger.formatPercentage(-1d)).isEqualTo("n/a");
        assertThat(StartupDiagnosticsLogger.formatLoadAverage(Double.NaN)).isEqualTo("n/a");
        assertThat(StartupDiagnosticsLogger.formatMebibytes(-1L)).isEqualTo("n/a");
        assertThat(StartupDiagnosticsLogger.formatPercentage(0.125d)).isEqualTo("12.5%");
        assertThat(StartupDiagnosticsLogger.formatMebibytes(10L * 1024L * 1024L)).isEqualTo("10.0");
    }
}
