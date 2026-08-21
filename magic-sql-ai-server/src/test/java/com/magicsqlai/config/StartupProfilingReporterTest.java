package com.magicsqlai.config;

import ch.qos.logback.classic.Level;
import ch.qos.logback.classic.Logger;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.slf4j.LoggerFactory;
import org.springframework.boot.context.metrics.buffering.BufferingApplicationStartup;
import org.springframework.boot.context.metrics.buffering.StartupTimeline;
import org.springframework.boot.test.system.CapturedOutput;
import org.springframework.boot.test.system.OutputCaptureExtension;
import org.springframework.core.metrics.ApplicationStartup;
import org.springframework.core.metrics.StartupStep;

import java.time.Duration;
import java.util.ArrayList;
import java.util.List;
import java.util.concurrent.atomic.AtomicReference;
import java.util.function.Supplier;

import static org.assertj.core.api.Assertions.assertThat;

@ExtendWith(OutputCaptureExtension.class)
class StartupProfilingReporterTest {

    private final Logger reporterLogger = (Logger) LoggerFactory.getLogger(StartupProfilingReporter.class);
    private Level originalLogLevel;

    @BeforeEach
    void enableReporterInfoLogging() {
        originalLogLevel = reporterLogger.getLevel();
        reporterLogger.setLevel(Level.INFO);
    }

    @AfterEach
    void restoreReporterLogLevel() {
        reporterLogger.setLevel(originalLogLevel);
    }

    @Test
    void describeRendersDurationNameIdentityAndAllowedTagsOnly() {
        FakeStep step = new FakeStep("spring.beans.instantiate", 42L, 7L);
        step.tag("beanName", "driverRegistryService");
        step.tag("beanType", "com.magicsqlai.driver.registry.DriverRegistryService");
        step.tag("unexpectedTag", "should-not-be-logged");

        String rendered = StartupProfilingReporter.describe(Duration.ofMillis(1_234), step);

        assertThat(rendered)
                .contains("1234.0ms")
                .contains("name=spring.beans.instantiate")
                .contains("id=42")
                .contains("parent=7")
                .contains("beanName=driverRegistryService")
                .contains("beanType=com.magicsqlai.driver.registry.DriverRegistryService")
                .doesNotContain("unexpectedTag")
                .doesNotContain("should-not-be-logged");
    }

    @Test
    void describeRendersMissingParentExplicitlyAndOmitsEmptyTags() {
        String rendered = StartupProfilingReporter.describe(
                Duration.ofNanos(1_500_000), new FakeStep("spring.context.refresh", 1L, null));

        assertThat(rendered).isEqualTo("1.5ms name=spring.context.refresh id=1 parent=-");
    }

    @Test
    void tagValuesAreCollapsedToOneLineAndTruncated() {
        assertThat(StartupProfilingReporter.truncate(null)).isEqualTo("-");
        assertThat(StartupProfilingReporter.truncate("  a\n\tb  ")).isEqualTo("a b");
        assertThat(StartupProfilingReporter.truncate("x".repeat(200)))
                .hasSize(83)
                .endsWith("...");
    }

    @Test
    void nonBufferingRecorderProducesNoTimelineReport(CapturedOutput output) {
        new StartupProfilingReporter(ApplicationStartup.DEFAULT, 4096).report();

        assertThat(output).doesNotContain("[startup-profiling] timeline captured");
    }

    @Test
    void emptyTimelineIsReportedAsAProfilingProblemRatherThanSilence(CapturedOutput output) {
        new StartupProfilingReporter(new BufferingApplicationStartup(4096), 4096).report();

        assertThat(output).contains("[startup-profiling] timeline captured no events (capacity=4096)");
    }

    @Test
    void reportFailureIsDegradedToAWarningAndNeverPropagates(CapturedOutput output) {
        BufferingApplicationStartup failing = new BufferingApplicationStartup(4096) {
            @Override
            public StartupTimeline drainBufferedTimeline() {
                throw new IllegalStateException("timeline unavailable");
            }
        };

        new StartupProfilingReporter(failing, 4096).report();

        assertThat(output)
                .contains("[startup-profiling] report failed after")
                .contains("timeline unavailable");
    }

    @Test
    void reportAsyncDispatchesWithoutRunningTheReportInline(CapturedOutput output) {
        BufferingApplicationStartup recorder = new BufferingApplicationStartup(4096);
        recordStep(recorder, "spring.context.refresh", 0L);
        AtomicReference<Runnable> scheduledTask = new AtomicReference<>();
        StartupProfilingReporter reporter = new StartupProfilingReporter(recorder, 4096) {
            @Override
            void executeAsync(Runnable task) {
                scheduledTask.set(task);
            }
        };

        reporter.reportAsync();

        assertThat(scheduledTask.get()).isNotNull();
        assertThat(output).doesNotContain("[startup-profiling] timeline captured");

        scheduledTask.get().run();
        assertThat(output).contains("[startup-profiling] timeline captured: events=");
    }

    @Test
    void slowestStepsBeanInstantiationsAndAggregatesAreRankedByDuration(CapturedOutput output) {
        BufferingApplicationStartup recorder = new BufferingApplicationStartup(4096);
        recordStep(recorder, "spring.context.refresh", 0L);
        recordStep(recorder, StartupProfilingReporter.STEP_BEAN_INSTANTIATE, 0L, "beanName", "fastBean");
        recordStep(recorder, StartupProfilingReporter.STEP_BEAN_INSTANTIATE, 40L, "beanName", "slowBean");

        new StartupProfilingReporter(recorder, 4096).report();

        assertThat(output)
                .contains("[startup-profiling] timeline captured: events=3/4096, possiblyTruncated=false")
                .contains("recordingWindow=")
                .contains("prepare=")
                .contains("[startup-profiling] slowest steps (top 3 of 3):")
                .contains("[startup-profiling] slowest bean instantiations (top 2 of 2):")
                .contains("beanName=slowBean")
                .contains("beanName=fastBean")
                .contains("[startup-profiling] aggregate by step name (top 2 of 2")
                .contains("name=" + StartupProfilingReporter.STEP_BEAN_INSTANTIATE + " count=2");

        String captured = output.toString();
        assertThat(captured.indexOf("beanName=slowBean"))
                .as("the deliberately slow bean must outrank the instant one")
                .isLessThan(captured.indexOf("beanName=fastBean"));
    }

    @Test
    void exhaustedBufferIsFlaggedInsteadOfBeingPresentedAsACompleteTimeline(CapturedOutput output) {
        BufferingApplicationStartup recorder = new BufferingApplicationStartup(1);
        recordStep(recorder, StartupProfilingReporter.STEP_BEAN_INSTANTIATE, 0L, "beanName", "recordedBean");
        recordStep(recorder, StartupProfilingReporter.STEP_BEAN_INSTANTIATE, 0L, "beanName", "droppedBean");

        new StartupProfilingReporter(recorder, 1).report();

        assertThat(output)
                .contains("[startup-profiling] timeline captured: events=1/1, possiblyTruncated=true")
                .contains("beanName=recordedBean")
                .doesNotContain("beanName=droppedBean");
    }

    /**
     * Pins the assumption the truncation flag rests on: the buffer capacity is a count of recorded
     * steps, not of steps plus tags. If a future Spring Boot upgrade changes that accounting, this
     * fails and the {@code possiblyTruncated} rule has to be revisited.
     */
    @Test
    void bufferCapacityCountsRecordedStepsRegardlessOfTagCount() {
        BufferingApplicationStartup recorder = new BufferingApplicationStartup(2);
        recordStep(recorder, StartupProfilingReporter.STEP_BEAN_INSTANTIATE, 0L,
                "beanName", "taggedBean", "beanType", "com.magicsqlai.Example");
        recordStep(recorder, "spring.context.refresh", 0L);
        recordStep(recorder, "spring.context.beans.post-process", 0L);

        List<StartupTimeline.TimelineEvent> events = recorder.getBufferedTimeline().getEvents();

        assertThat(events).hasSize(2);
        assertThat(events.get(0).getStartupStep().getName())
                .isEqualTo(StartupProfilingReporter.STEP_BEAN_INSTANTIATE);
        assertThat(events.get(1).getStartupStep().getName()).isEqualTo("spring.context.refresh");
    }

    private static void recordStep(BufferingApplicationStartup recorder, String name,
                                   long sleepMillis, String... tagPairs) {
        StartupStep step = recorder.start(name);
        for (int i = 0; i + 1 < tagPairs.length; i += 2) {
            step.tag(tagPairs[i], tagPairs[i + 1]);
        }
        if (sleepMillis > 0) {
            try {
                Thread.sleep(sleepMillis);
            } catch (InterruptedException e) {
                Thread.currentThread().interrupt();
            }
        }
        step.end();
    }

    private static final class FakeStep implements StartupStep {

        private final String name;
        private final long id;
        private final Long parentId;
        private final List<Tag> tags = new ArrayList<>();

        private FakeStep(String name, long id, Long parentId) {
            this.name = name;
            this.id = id;
            this.parentId = parentId;
        }

        @Override
        public String getName() {
            return name;
        }

        @Override
        public long getId() {
            return id;
        }

        @Override
        public Long getParentId() {
            return parentId;
        }

        @Override
        public StartupStep tag(String key, String value) {
            tags.add(new FakeTag(key, value));
            return this;
        }

        @Override
        public StartupStep tag(String key, Supplier<String> value) {
            return tag(key, value.get());
        }

        @Override
        public Tags getTags() {
            return tags::iterator;
        }

        @Override
        public void end() {
            // no-op: these fakes only exercise rendering, never the recorder
        }
    }

    private record FakeTag(String key, String value) implements StartupStep.Tag {

        @Override
        public String getKey() {
            return key;
        }

        @Override
        public String getValue() {
            return value;
        }
    }
}
