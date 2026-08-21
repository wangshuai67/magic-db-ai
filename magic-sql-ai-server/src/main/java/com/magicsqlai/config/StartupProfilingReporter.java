package com.magicsqlai.config;

import lombok.extern.slf4j.Slf4j;
import org.springframework.boot.context.metrics.buffering.BufferingApplicationStartup;
import org.springframework.boot.context.metrics.buffering.StartupTimeline;
import org.springframework.core.metrics.ApplicationStartup;
import org.springframework.core.metrics.StartupStep;

import java.time.Duration;
import java.time.Instant;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;

/**
 * Logs an opt-in Spring startup timeline once {@code SpringApplication.run(...)} has returned.
 *
 * <p>This reporter is only constructed when startup profiling is explicitly enabled, so the
 * default production startup keeps Spring's no-op {@link ApplicationStartup#DEFAULT} recorder
 * and pays nothing. Reporting runs on a daemon thread and never blocks readiness: by the time
 * it executes, the web server already answers the desktop client's readiness polls.</p>
 *
 * <p>Durations are wall-clock and <em>inclusive</em> of nested steps, so a parent container step
 * legitimately overlaps its children. Use the ranking for attribution, not as exclusive self
 * time. Time spent before {@code main()} (JVM launch, classloading of the launcher) is outside
 * the timeline; cross-check it against the {@code jvmUptimeMs} vs {@code springStartupMs} pair
 * logged by {@link StartupDiagnosticsLogger}.</p>
 */
@Slf4j
public class StartupProfilingReporter {

    static final String STEP_BEAN_INSTANTIATE = "spring.beans.instantiate";

    private static final int MAX_LISTED_STEPS = 25;
    private static final int MAX_LISTED_AGGREGATES = 15;
    private static final int MAX_TAG_VALUE_LENGTH = 80;

    /**
     * Tag keys Spring attaches to its own startup steps. Only these are rendered, so an
     * unexpected third-party tag can never leak arbitrary values into the log file.
     */
    private static final Set<String> ALLOWED_TAG_KEYS = Set.of(
            "beanName", "beanType", "postProcessor", "annotationProcessor",
            "classCount", "packages", "mainApplicationClass");

    private final ApplicationStartup applicationStartup;
    private final int capacity;

    public StartupProfilingReporter(ApplicationStartup applicationStartup, int capacity) {
        this.applicationStartup = applicationStartup;
        this.capacity = capacity;
    }

    /** Dispatches {@link #report()} onto a daemon thread; dispatch failures never propagate. */
    public void reportAsync() {
        try {
            executeAsync(this::report);
        } catch (Throwable t) {
            log.warn("[startup-profiling] failed to dispatch timeline report: {}", t.toString());
        }
    }

    void executeAsync(Runnable task) {
        Thread reporterThread = new Thread(task, "startup-profiling");
        reporterThread.setDaemon(true);
        reporterThread.start();
    }

    void report() {
        long startedAtNanos = System.nanoTime();
        try {
            if (!(this.applicationStartup instanceof BufferingApplicationStartup recorder)) {
                log.debug("[startup-profiling] no buffering recorder installed ({}), nothing to report",
                        this.applicationStartup.getClass().getName());
                return;
            }

            // Draining rather than reading releases the buffered steps, so a profiling run does not
            // retain the whole timeline for the remaining lifetime of the process.
            StartupTimeline timeline = recorder.drainBufferedTimeline();
            List<StartupTimeline.TimelineEvent> events = new ArrayList<>(timeline.getEvents());

            if (events.isEmpty()) {
                log.warn("[startup-profiling] timeline captured no events (capacity={}): the recorder was "
                        + "installed after startup or every step was filtered out", this.capacity);
                return;
            }

            Duration recordingWindow = recordingWindow(timeline, events);
            events.sort(Comparator
                    .comparingLong((StartupTimeline.TimelineEvent event) -> event.getDuration().toNanos())
                    .reversed()
                    .thenComparingLong(event -> event.getStartupStep().getId()));

            // BufferingApplicationStartup counts one buffer slot per recorded step, so a full buffer is
            // exactly events.size() == capacity. Reported as "possibly" because a run that produced
            // precisely capacity steps is complete yet indistinguishable from one that lost steps.
            log.info("[startup-profiling] timeline captured: events={}/{}, possiblyTruncated={}, "
                            + "recordingWindow={}, prepare={}",
                    events.size(), this.capacity, events.size() >= this.capacity,
                    formatMillis(recordingWindow),
                    formatMillis(Duration.ofNanos(System.nanoTime() - startedAtNanos)));
            log.info("[startup-profiling] note: durations are wall-clock and include nested steps, so a parent "
                    + "step overlaps its children; rank for attribution, not as exclusive self time");

            logSlowestSteps(events);
            logSlowestBeanInstantiations(events);
            logAggregatesByStepName(events);
        } catch (Exception e) {
            log.warn("[startup-profiling] report failed after {}: {}",
                    formatMillis(Duration.ofNanos(System.nanoTime() - startedAtNanos)), e.toString());
        }
    }

    private void logSlowestSteps(List<StartupTimeline.TimelineEvent> sortedEvents) {
        int listed = Math.min(MAX_LISTED_STEPS, sortedEvents.size());
        log.info("[startup-profiling] slowest steps (top {} of {}):", listed, sortedEvents.size());
        for (int i = 0; i < listed; i++) {
            StartupTimeline.TimelineEvent event = sortedEvents.get(i);
            log.info("[startup-profiling]   #{} {}", i + 1, describe(event.getDuration(), event.getStartupStep()));
        }
    }

    private void logSlowestBeanInstantiations(List<StartupTimeline.TimelineEvent> sortedEvents) {
        List<StartupTimeline.TimelineEvent> beanEvents = new ArrayList<>();
        for (StartupTimeline.TimelineEvent event : sortedEvents) {
            if (STEP_BEAN_INSTANTIATE.equals(event.getStartupStep().getName())) {
                beanEvents.add(event);
            }
        }
        if (beanEvents.isEmpty()) {
            log.info("[startup-profiling] no '{}' steps were captured", STEP_BEAN_INSTANTIATE);
            return;
        }
        int listed = Math.min(MAX_LISTED_STEPS, beanEvents.size());
        log.info("[startup-profiling] slowest bean instantiations (top {} of {}):", listed, beanEvents.size());
        for (int i = 0; i < listed; i++) {
            StartupTimeline.TimelineEvent event = beanEvents.get(i);
            log.info("[startup-profiling]   #{} {}", i + 1, describe(event.getDuration(), event.getStartupStep()));
        }
    }

    private void logAggregatesByStepName(List<StartupTimeline.TimelineEvent> sortedEvents) {
        // value slots: [0] occurrences, [1] summed nanos, [2] slowest single occurrence in nanos
        Map<String, long[]> totals = new LinkedHashMap<>();
        for (StartupTimeline.TimelineEvent event : sortedEvents) {
            long nanos = event.getDuration().toNanos();
            long[] slot = totals.computeIfAbsent(event.getStartupStep().getName(), key -> new long[3]);
            slot[0]++;
            slot[1] += nanos;
            slot[2] = Math.max(slot[2], nanos);
        }

        List<Map.Entry<String, long[]>> ranked = new ArrayList<>(totals.entrySet());
        ranked.sort(Comparator
                .comparingLong((Map.Entry<String, long[]> entry) -> entry.getValue()[1])
                .reversed()
                .thenComparing(Map.Entry::getKey));

        int listed = Math.min(MAX_LISTED_AGGREGATES, ranked.size());
        log.info("[startup-profiling] aggregate by step name (top {} of {}, totals double-count nesting):",
                listed, ranked.size());
        for (int i = 0; i < listed; i++) {
            Map.Entry<String, long[]> entry = ranked.get(i);
            log.info("[startup-profiling]   #{} name={} count={} total={} max={}",
                    i + 1, entry.getKey(), entry.getValue()[0],
                    formatMillis(Duration.ofNanos(entry.getValue()[1])),
                    formatMillis(Duration.ofNanos(entry.getValue()[2])));
        }
    }

    private static Duration recordingWindow(StartupTimeline timeline,
                                            List<StartupTimeline.TimelineEvent> events) {
        Instant start = timeline.getStartTime();
        Instant lastEnd = start;
        for (StartupTimeline.TimelineEvent event : events) {
            if (event.getEndTime().isAfter(lastEnd)) {
                lastEnd = event.getEndTime();
            }
        }
        return Duration.between(start, lastEnd);
    }

    static String describe(Duration duration, StartupStep step) {
        Long parentId = step.getParentId();
        StringBuilder line = new StringBuilder()
                .append(formatMillis(duration))
                .append(" name=").append(step.getName())
                .append(" id=").append(step.getId())
                .append(" parent=").append(parentId == null ? "-" : parentId);
        String tags = formatTags(step);
        if (!tags.isEmpty()) {
            line.append(' ').append(tags);
        }
        return line.toString();
    }

    static String formatTags(StartupStep step) {
        StringBuilder rendered = new StringBuilder();
        for (StartupStep.Tag tag : step.getTags()) {
            if (!ALLOWED_TAG_KEYS.contains(tag.getKey())) {
                continue;
            }
            if (rendered.length() > 0) {
                rendered.append(' ');
            }
            rendered.append(tag.getKey()).append('=').append(truncate(tag.getValue()));
        }
        return rendered.toString();
    }

    static String truncate(String value) {
        if (value == null) {
            return "-";
        }
        String singleLine = value.replaceAll("\\s+", " ").trim();
        if (singleLine.length() <= MAX_TAG_VALUE_LENGTH) {
            return singleLine;
        }
        return singleLine.substring(0, MAX_TAG_VALUE_LENGTH) + "...";
    }

    static String formatMillis(Duration duration) {
        return String.format(Locale.ROOT, "%.1fms", duration.toNanos() / 1_000_000d);
    }
}
