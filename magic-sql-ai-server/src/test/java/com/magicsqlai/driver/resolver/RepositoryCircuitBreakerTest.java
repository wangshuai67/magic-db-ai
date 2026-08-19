package com.magicsqlai.driver.resolver;

import org.junit.jupiter.api.Test;

import java.net.ConnectException;
import java.net.URI;
import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.time.ZoneId;
import java.util.List;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertTrue;

class RepositoryCircuitBreakerTest {

    private static final URI REPOSITORY = URI.create("https://repo.example.invalid/maven?token=secret");

    @Test
    void opensAfterThreeTransientFailuresAndAllowsOneHalfOpenProbe() {
        MutableClock clock = new MutableClock(Instant.parse("2026-08-14T00:00:00Z"));
        RepositoryCircuitBreaker breaker = new RepositoryCircuitBreaker(3, Duration.ofSeconds(60), clock);

        for (int i = 0; i < 3; i++) {
            RepositoryCircuitBreaker.Permit permit = breaker.acquire("repo", REPOSITORY);
            assertTrue(permit.acquired());
            breaker.recordFailure("repo", REPOSITORY, permit,
                    RepositoryCircuitBreaker.FailureCategory.TRANSIENT);
        }
        assertEquals(RepositoryCircuitBreaker.State.OPEN, breaker.snapshot("repo", REPOSITORY).state());
        assertFalse(breaker.acquire("repo", REPOSITORY).acquired());

        clock.advance(Duration.ofSeconds(60));
        RepositoryCircuitBreaker.Permit probe = breaker.acquire("repo", REPOSITORY);
        assertTrue(probe.acquired());
        assertFalse(breaker.acquire("repo", REPOSITORY).acquired());
        breaker.recordSuccess("repo", REPOSITORY, probe);
        assertEquals(RepositoryCircuitBreaker.State.CLOSED, breaker.snapshot("repo", REPOSITORY).state());
    }

    @Test
    void integrityAndConfigurationOpenImmediatelyForExactDuration() {
        Instant now = Instant.parse("2026-08-14T00:00:00Z");
        for (RepositoryCircuitBreaker.FailureCategory category : new RepositoryCircuitBreaker.FailureCategory[]{
                RepositoryCircuitBreaker.FailureCategory.INTEGRITY,
                RepositoryCircuitBreaker.FailureCategory.CONFIGURATION,
        }) {
            MutableClock clock = new MutableClock(now);
            RepositoryCircuitBreaker breaker = new RepositoryCircuitBreaker(3, Duration.ofSeconds(60), clock);

            RepositoryCircuitBreaker.Permit permit = breaker.acquire(category.name(), REPOSITORY);
            assertTrue(permit.acquired());
            breaker.recordFailure(category.name(), REPOSITORY, permit, category);

            RepositoryCircuitBreaker.Snapshot snapshot = breaker.snapshot(category.name(), REPOSITORY);
            assertEquals(RepositoryCircuitBreaker.State.OPEN, snapshot.state());
            assertEquals(now.plusSeconds(60), snapshot.openUntil());
            assertEquals(0, snapshot.consecutiveFailures());
            assertEquals(category, snapshot.lastFailureCategory());
            assertFalse(snapshot.halfOpenProbeInFlight());
            assertFalse(breaker.acquire(category.name(), REPOSITORY).acquired());
        }
    }

    @Test
    void missNeverIncrementsAndRecoversHalfOpenWhileOtherOnlyReleasesProbe() {
        MutableClock missClock = new MutableClock(Instant.parse("2026-08-14T00:00:00Z"));
        RepositoryCircuitBreaker missBreaker = new RepositoryCircuitBreaker(2, Duration.ofSeconds(10), missClock);
        for (int i = 0; i < 2; i++) {
            RepositoryCircuitBreaker.Permit permit = missBreaker.acquire("miss", REPOSITORY);
            assertTrue(permit.acquired());
            missBreaker.recordFailure("miss", REPOSITORY, permit,
                    RepositoryCircuitBreaker.FailureCategory.TRANSIENT);
        }
        missClock.advance(Duration.ofSeconds(10));
        RepositoryCircuitBreaker.Permit missProbe = missBreaker.acquire("miss", REPOSITORY);
        assertTrue(missProbe.acquired());
        missBreaker.recordFailure("miss", REPOSITORY, missProbe,
                RepositoryCircuitBreaker.FailureCategory.MISS);
        RepositoryCircuitBreaker.Snapshot recovered = missBreaker.snapshot("miss", REPOSITORY);
        assertEquals(RepositoryCircuitBreaker.State.CLOSED, recovered.state());
        assertEquals(0, recovered.consecutiveFailures());
        assertFalse(recovered.halfOpenProbeInFlight());
        org.junit.jupiter.api.Assertions.assertNull(recovered.openUntil());

        MutableClock otherClock = new MutableClock(Instant.parse("2026-08-14T00:00:00Z"));
        RepositoryCircuitBreaker otherBreaker = new RepositoryCircuitBreaker(2, Duration.ofSeconds(10), otherClock);
        for (int i = 0; i < 2; i++) {
            RepositoryCircuitBreaker.Permit permit = otherBreaker.acquire("other", REPOSITORY);
            assertTrue(permit.acquired());
            otherBreaker.recordFailure("other", REPOSITORY, permit,
                    RepositoryCircuitBreaker.FailureCategory.TRANSIENT);
        }
        otherClock.advance(Duration.ofSeconds(10));
        RepositoryCircuitBreaker.Permit otherProbe = otherBreaker.acquire("other", REPOSITORY);
        assertTrue(otherProbe.acquired());
        otherBreaker.recordFailure("other", REPOSITORY, otherProbe,
                RepositoryCircuitBreaker.FailureCategory.OTHER);
        RepositoryCircuitBreaker.Snapshot released = otherBreaker.snapshot("other", REPOSITORY);
        assertEquals(RepositoryCircuitBreaker.State.HALF_OPEN, released.state());
        assertEquals(2, released.consecutiveFailures());
        assertFalse(released.halfOpenProbeInFlight());
        assertEquals(RepositoryCircuitBreaker.FailureCategory.TRANSIENT, released.lastFailureCategory());
        assertTrue(otherBreaker.acquire("other", REPOSITORY).acquired());
    }

    @Test
    void staleClosedPermitCannotReleaseAnotherTasksHalfOpenProbe() {
        MutableClock clock = new MutableClock(Instant.parse("2026-08-14T00:00:00Z"));
        RepositoryCircuitBreaker breaker = new RepositoryCircuitBreaker(1, Duration.ofSeconds(10), clock);
        RepositoryCircuitBreaker.Permit staleClosed = breaker.acquire("repo", REPOSITORY);
        assertTrue(staleClosed.acquired());

        breaker.recordFailure("repo", REPOSITORY, staleClosed,
                RepositoryCircuitBreaker.FailureCategory.TRANSIENT);
        clock.advance(Duration.ofSeconds(10));
        RepositoryCircuitBreaker.Permit halfOpenOwner = breaker.acquire("repo", REPOSITORY);
        assertTrue(halfOpenOwner.acquired());
        assertTrue(halfOpenOwner.halfOpenProbe());

        breaker.release("repo", REPOSITORY, staleClosed);

        assertFalse(breaker.acquire("repo", REPOSITORY).acquired());
        breaker.release("repo", REPOSITORY, halfOpenOwner);
        assertTrue(breaker.acquire("repo", REPOSITORY).acquired());
    }

    @Test
    void staleClosedOutcomesCannotCompleteAnotherTasksHalfOpenProbe() {
        for (RepositoryCircuitBreaker.FailureCategory outcome : List.of(
                RepositoryCircuitBreaker.FailureCategory.MISS,
                RepositoryCircuitBreaker.FailureCategory.OTHER)) {
            MutableClock clock = new MutableClock(Instant.parse("2026-08-14T00:00:00Z"));
            RepositoryCircuitBreaker breaker = new RepositoryCircuitBreaker(
                    1, Duration.ofSeconds(10), clock);
            RepositoryCircuitBreaker.Permit staleClosed = breaker.acquire("repo", REPOSITORY);
            assertTrue(staleClosed.acquired());

            breaker.recordFailure("repo", REPOSITORY, staleClosed,
                    RepositoryCircuitBreaker.FailureCategory.TRANSIENT);
            clock.advance(Duration.ofSeconds(10));
            RepositoryCircuitBreaker.Permit halfOpenOwner = breaker.acquire("repo", REPOSITORY);
            assertTrue(halfOpenOwner.halfOpenProbe());

            breaker.recordFailure("repo", REPOSITORY, staleClosed, outcome);

            assertFalse(breaker.acquire("repo", REPOSITORY).acquired(), outcome.name());
        }

        MutableClock clock = new MutableClock(Instant.parse("2026-08-14T00:00:00Z"));
        RepositoryCircuitBreaker breaker = new RepositoryCircuitBreaker(
                1, Duration.ofSeconds(10), clock);
        RepositoryCircuitBreaker.Permit staleClosed = breaker.acquire("repo", REPOSITORY);
        assertTrue(staleClosed.acquired());
        breaker.recordFailure("repo", REPOSITORY, staleClosed,
                RepositoryCircuitBreaker.FailureCategory.TRANSIENT);
        clock.advance(Duration.ofSeconds(10));
        assertTrue(breaker.acquire("repo", REPOSITORY).halfOpenProbe());

        breaker.recordSuccess("repo", REPOSITORY, staleClosed);

        assertFalse(breaker.acquire("repo", REPOSITORY).acquired());
    }

    @Test
    void staleSuccessCannotUndoIntegrityFailureFromSameClosedEpoch() {
        RepositoryCircuitBreaker breaker = new RepositoryCircuitBreaker(
                3, Duration.ofSeconds(60),
                new MutableClock(Instant.parse("2026-08-14T00:00:00Z")));
        RepositoryCircuitBreaker.Permit failureOwner = breaker.acquire("repo", REPOSITORY);
        RepositoryCircuitBreaker.Permit staleSuccess = breaker.acquire("repo", REPOSITORY);
        assertTrue(failureOwner.acquired());
        assertTrue(staleSuccess.acquired());

        breaker.recordFailure("repo", REPOSITORY, failureOwner,
                RepositoryCircuitBreaker.FailureCategory.INTEGRITY);
        breaker.recordSuccess("repo", REPOSITORY, staleSuccess);

        assertEquals(RepositoryCircuitBreaker.State.OPEN,
                breaker.snapshot("repo", REPOSITORY).state());
    }

    @Test
    void repositoryIdentitySeparatesPathAndEffectivePort() {
        URI privatePath = URI.create("https://repo.example.invalid/private");
        for (URI independent : List.of(
                URI.create("https://repo.example.invalid/public"),
                URI.create("https://repo.example.invalid:8443/private"))) {
            RepositoryCircuitBreaker breaker = new RepositoryCircuitBreaker(
                    3, Duration.ofSeconds(60),
                    new MutableClock(Instant.parse("2026-08-14T00:00:00Z")));
            RepositoryCircuitBreaker.Permit permit = breaker.acquire("custom", privatePath);
            assertTrue(permit.acquired());
            breaker.recordFailure("custom", privatePath, permit,
                    RepositoryCircuitBreaker.FailureCategory.CONFIGURATION);

            assertTrue(breaker.acquire("custom", independent).acquired(), independent.toString());
        }
    }

    @Test
    void missBreaksClosedTransientFailureSequence() {
        RepositoryCircuitBreaker breaker = new RepositoryCircuitBreaker(
                3, Duration.ofSeconds(60), new MutableClock(Instant.parse("2026-08-14T00:00:00Z")));

        RepositoryCircuitBreaker.Permit firstFailure = breaker.acquire("repo", REPOSITORY);
        assertTrue(firstFailure.acquired());
        breaker.recordFailure("repo", REPOSITORY, firstFailure,
                RepositoryCircuitBreaker.FailureCategory.TRANSIENT);
        assertEquals(1, breaker.snapshot("repo", REPOSITORY).consecutiveFailures());

        RepositoryCircuitBreaker.Permit miss = breaker.acquire("repo", REPOSITORY);
        assertTrue(miss.acquired());
        breaker.recordFailure("repo", REPOSITORY, miss,
                RepositoryCircuitBreaker.FailureCategory.MISS);
        RepositoryCircuitBreaker.Snapshot afterMiss = breaker.snapshot("repo", REPOSITORY);
        assertEquals(RepositoryCircuitBreaker.State.CLOSED, afterMiss.state());
        assertEquals(0, afterMiss.consecutiveFailures());
        assertEquals(RepositoryCircuitBreaker.FailureCategory.MISS, afterMiss.lastFailureCategory());

        for (int i = 1; i <= 2; i++) {
            RepositoryCircuitBreaker.Permit permit = breaker.acquire("repo", REPOSITORY);
            assertTrue(permit.acquired());
            breaker.recordFailure("repo", REPOSITORY, permit,
                    RepositoryCircuitBreaker.FailureCategory.TRANSIENT);
            RepositoryCircuitBreaker.Snapshot snapshot = breaker.snapshot("repo", REPOSITORY);
            assertEquals(RepositoryCircuitBreaker.State.CLOSED, snapshot.state());
            assertEquals(i, snapshot.consecutiveFailures());
        }

        RepositoryCircuitBreaker.Permit thirdFailure = breaker.acquire("repo", REPOSITORY);
        assertTrue(thirdFailure.acquired());
        breaker.recordFailure("repo", REPOSITORY, thirdFailure,
                RepositoryCircuitBreaker.FailureCategory.TRANSIENT);
        RepositoryCircuitBreaker.Snapshot opened = breaker.snapshot("repo", REPOSITORY);
        assertEquals(RepositoryCircuitBreaker.State.OPEN, opened.state());
        assertEquals(3, opened.consecutiveFailures());
    }

    @Test
    void classifiesHttpAndNetworkFailures() {
        assertEquals(RepositoryCircuitBreaker.FailureCategory.MISS,
                RepositoryCircuitBreaker.classify(404, null));
        assertEquals(RepositoryCircuitBreaker.FailureCategory.CONFIGURATION,
                RepositoryCircuitBreaker.classify(401, null));
        assertEquals(RepositoryCircuitBreaker.FailureCategory.CONFIGURATION,
                RepositoryCircuitBreaker.classify(403, null));
        assertEquals(RepositoryCircuitBreaker.FailureCategory.TRANSIENT,
                RepositoryCircuitBreaker.classify(429, null));
        assertEquals(RepositoryCircuitBreaker.FailureCategory.TRANSIENT,
                RepositoryCircuitBreaker.classify(503, null));
        assertEquals(RepositoryCircuitBreaker.FailureCategory.TRANSIENT,
                RepositoryCircuitBreaker.classify(0, new ConnectException("refused")));
    }

    private static final class MutableClock extends Clock {
        private Instant instant;

        private MutableClock(Instant instant) {
            this.instant = instant;
        }

        void advance(Duration duration) {
            instant = instant.plus(duration);
        }

        @Override
        public ZoneId getZone() {
            return ZoneId.of("UTC");
        }

        @Override
        public Clock withZone(ZoneId zone) {
            return this;
        }

        @Override
        public Instant instant() {
            return instant;
        }
    }
}
