package com.magicsqlai.driver.resolver;

import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Component;

import java.net.URI;
import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.util.Locale;
import java.util.Map;
import java.util.concurrent.ConcurrentHashMap;

@Component
public class RepositoryCircuitBreaker {

    public enum FailureCategory {
        MISS,
        TRANSIENT,
        CONFIGURATION,
        INTEGRITY,
        OTHER
    }

    public enum State {
        CLOSED,
        OPEN,
        HALF_OPEN
    }

    private final int failureThreshold;
    private final Duration openDuration;
    private final Clock clock;
    private final Map<RepositoryIdentity, Entry> entries = new ConcurrentHashMap<>();

    @Autowired
    public RepositoryCircuitBreaker(
            @Value("${app.drivers.breaker.failure-threshold:3}") int failureThreshold,
            @Value("${app.drivers.breaker.open-duration:60s}") Duration openDuration) {
        this(failureThreshold, openDuration, Clock.systemUTC());
    }

    public RepositoryCircuitBreaker(int failureThreshold, Duration openDuration, Clock clock) {
        if (failureThreshold < 1 || openDuration == null || openDuration.isNegative() || openDuration.isZero()) {
            throw new IllegalArgumentException("非法 repository circuit breaker 配置");
        }
        this.failureThreshold = failureThreshold;
        this.openDuration = openDuration;
        this.clock = clock;
    }

    public Permit acquire(String repositoryId, URI repositoryUri) {
        Entry entry = entries.computeIfAbsent(identity(repositoryId, repositoryUri), ignored -> new Entry());
        synchronized (entry) {
            if (entry.state == State.CLOSED) {
                return new Permit(true, false, ++entry.nextPermitToken, entry.epoch);
            }
            Instant now = clock.instant();
            if (entry.state == State.OPEN && now.isBefore(entry.openUntil)) {
                return Permit.REJECTED;
            }
            if (entry.state == State.OPEN) {
                entry.state = State.HALF_OPEN;
                entry.halfOpenProbeToken = 0;
            }
            if (entry.halfOpenProbeToken != 0) {
                return Permit.REJECTED;
            }
            entry.halfOpenProbeToken = ++entry.nextPermitToken;
            return new Permit(true, true, entry.halfOpenProbeToken, entry.epoch);
        }
    }

    public void release(String repositoryId, URI repositoryUri, Permit permit) {
        if (permit == null || !permit.halfOpenProbe()) {
            return;
        }
        Entry entry = entries.get(identity(repositoryId, repositoryUri));
        if (entry == null) {
            return;
        }
        synchronized (entry) {
            if (ownsHalfOpenProbe(entry, permit)) {
                entry.halfOpenProbeToken = 0;
            }
        }
    }

    public void recordSuccess(String repositoryId, URI repositoryUri, Permit permit) {
        Entry entry = entries.get(identity(repositoryId, repositoryUri));
        if (entry == null || permit == null) {
            return;
        }
        synchronized (entry) {
            if (!ownsCurrentEpoch(entry, permit)
                    || (entry.state == State.HALF_OPEN && !ownsHalfOpenProbe(entry, permit))) {
                return;
            }
            boolean wasHalfOpen = entry.state == State.HALF_OPEN;
            entry.state = State.CLOSED;
            entry.consecutiveFailures = 0;
            entry.openUntil = null;
            entry.halfOpenProbeToken = 0;
            entry.lastFailureCategory = null;
            if (wasHalfOpen) {
                entry.epoch++;
            }
        }
    }

    public void recordFailure(String repositoryId, URI repositoryUri, Permit permit,
                              FailureCategory category) {
        Entry entry = entries.get(identity(repositoryId, repositoryUri));
        if (entry == null || permit == null) {
            return;
        }
        synchronized (entry) {
            if (!ownsCurrentEpoch(entry, permit)
                    || (entry.state == State.HALF_OPEN && !ownsHalfOpenProbe(entry, permit))) {
                return;
            }
            if (category == FailureCategory.INTEGRITY || category == FailureCategory.CONFIGURATION) {
                open(entry, category);
                return;
            }
            if (category == FailureCategory.MISS) {
                entry.lastFailureCategory = category;
                entry.consecutiveFailures = 0;
                if (entry.state == State.HALF_OPEN) {
                    entry.state = State.CLOSED;
                    entry.openUntil = null;
                    entry.halfOpenProbeToken = 0;
                    entry.epoch++;
                }
                return;
            }
            if (category == FailureCategory.OTHER) {
                if (entry.state == State.HALF_OPEN) {
                    entry.halfOpenProbeToken = 0;
                }
                return;
            }
            entry.lastFailureCategory = category;
            entry.consecutiveFailures++;
            if (entry.state == State.HALF_OPEN || entry.consecutiveFailures >= failureThreshold) {
                open(entry, category);
            }
        }
    }

    public Snapshot snapshot(String repositoryId, URI repositoryUri) {
        Entry entry = entries.get(identity(repositoryId, repositoryUri));
        if (entry == null) {
            return new Snapshot(State.CLOSED, 0, null, null, false);
        }
        synchronized (entry) {
            return new Snapshot(entry.state, entry.consecutiveFailures, entry.openUntil,
                    entry.lastFailureCategory, entry.halfOpenProbeToken != 0);
        }
    }

    public static FailureCategory classify(int statusCode, Throwable error) {
        if (statusCode == 404) {
            return FailureCategory.MISS;
        }
        if (statusCode == 401 || statusCode == 403) {
            return FailureCategory.CONFIGURATION;
        }
        if (statusCode == 429 || statusCode >= 500) {
            return FailureCategory.TRANSIENT;
        }
        if (error != null) {
            String name = error.getClass().getName().toLowerCase(Locale.ROOT);
            String message = String.valueOf(error.getMessage()).toLowerCase(Locale.ROOT);
            if (name.contains("timeout") || name.contains("unknownhost") || name.contains("connect")
                    || name.contains("ssl") || message.contains("timed out") || message.contains("connection")
                    || message.contains("handshake")) {
                return FailureCategory.TRANSIENT;
            }
        }
        return FailureCategory.OTHER;
    }

    static RepositoryIdentity identity(String repositoryId, URI repositoryUri) {
        URI normalized = repositoryUri == null ? URI.create("") : repositoryUri.normalize();
        String scheme = lower(normalized.getScheme());
        String host = lower(normalized.getHost());
        int port = normalized.getPort();
        if (port < 0) {
            port = "https".equals(scheme) ? 443 : "http".equals(scheme) ? 80 : -1;
        }
        String path = normalized.getRawPath();
        if (path == null || path.isBlank()) {
            path = "/";
        }
        while (path.length() > 1 && path.endsWith("/")) {
            path = path.substring(0, path.length() - 1);
        }
        return new RepositoryIdentity(lower(repositoryId == null ? "" : repositoryId.trim()),
                scheme, host, port, path);
    }

    private static String lower(String value) {
        return value == null ? "" : value.toLowerCase(Locale.ROOT);
    }

    private void open(Entry entry, FailureCategory category) {
        entry.lastFailureCategory = category;
        entry.state = State.OPEN;
        entry.openUntil = clock.instant().plus(openDuration);
        entry.halfOpenProbeToken = 0;
        entry.epoch++;
    }

    private static boolean ownsCurrentEpoch(Entry entry, Permit permit) {
        return entry != null && permit != null && permit.acquired() && permit.epoch() == entry.epoch;
    }

    private static boolean ownsHalfOpenProbe(Entry entry, Permit permit) {
        return entry.state == State.HALF_OPEN && permit.halfOpenProbe()
                && entry.halfOpenProbeToken != 0 && entry.halfOpenProbeToken == permit.token()
                && entry.epoch == permit.epoch();
    }

    public record Permit(boolean acquired, boolean halfOpenProbe, long token, long epoch) {
        private static final Permit REJECTED = new Permit(false, false, 0, -1);
    }

    public record Snapshot(State state, int consecutiveFailures, Instant openUntil,
                           FailureCategory lastFailureCategory, boolean halfOpenProbeInFlight) {
    }

    record RepositoryIdentity(String repositoryId, String scheme, String host, int port, String path) {
    }

    private static final class Entry {
        private State state = State.CLOSED;
        private int consecutiveFailures;
        private Instant openUntil;
        private FailureCategory lastFailureCategory;
        private long nextPermitToken;
        private long halfOpenProbeToken;
        private long epoch = 1;
    }
}
