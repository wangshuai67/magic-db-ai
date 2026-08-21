package com.magicsqlai;

import com.magicsqlai.MagicSqlAiServerApplication.StartupProfilingSettings;
import org.junit.jupiter.api.Test;
import org.springframework.boot.SpringApplication;
import org.springframework.boot.context.metrics.buffering.BufferingApplicationStartup;
import org.springframework.core.metrics.ApplicationStartup;

import java.util.Map;
import java.util.function.UnaryOperator;

import static org.assertj.core.api.Assertions.assertThat;

/**
 * Guards the opt-in nature of startup profiling: unless it is explicitly switched on, the
 * application must keep Spring's default no-op recorder so normal desktop startup is unaffected.
 */
class MagicSqlAiServerApplicationTest {

    private static final UnaryOperator<String> NOTHING_SET = key -> null;

    private static UnaryOperator<String> lookup(Map<String, String> values) {
        return values::get;
    }

    private static StartupProfilingSettings resolve(Map<String, String> systemProperties,
                                                   Map<String, String> environmentVariables) {
        return MagicSqlAiServerApplication.resolveProfilingSettings(
                lookup(systemProperties), lookup(environmentVariables));
    }

    @Test
    void profilingIsDisabledWhenNeitherPropertyNorEnvironmentVariableIsSet() {
        StartupProfilingSettings settings =
                MagicSqlAiServerApplication.resolveProfilingSettings(NOTHING_SET, NOTHING_SET);

        assertThat(settings.enabled()).isFalse();
        assertThat(settings.capacity()).isEqualTo(MagicSqlAiServerApplication.DEFAULT_PROFILING_CAPACITY);
    }

    @Test
    void systemPropertyEnablesProfiling() {
        StartupProfilingSettings settings = resolve(
                Map.of(MagicSqlAiServerApplication.PROFILING_ENABLED_PROPERTY, "true"), Map.of());

        assertThat(settings.enabled()).isTrue();
    }

    @Test
    void environmentVariableEnablesProfilingAndIsCaseInsensitiveAndTrimmed() {
        StartupProfilingSettings settings = resolve(
                Map.of(), Map.of(MagicSqlAiServerApplication.PROFILING_ENABLED_ENV, "  TRUE  "));

        assertThat(settings.enabled()).isTrue();
    }

    @Test
    void systemPropertyWinsOverEnvironmentVariable() {
        StartupProfilingSettings disabledByProperty = resolve(
                Map.of(MagicSqlAiServerApplication.PROFILING_ENABLED_PROPERTY, "false"),
                Map.of(MagicSqlAiServerApplication.PROFILING_ENABLED_ENV, "true"));
        StartupProfilingSettings enabledByProperty = resolve(
                Map.of(MagicSqlAiServerApplication.PROFILING_ENABLED_PROPERTY, "true"),
                Map.of(MagicSqlAiServerApplication.PROFILING_ENABLED_ENV, "false"));

        assertThat(disabledByProperty.enabled()).isFalse();
        assertThat(enabledByProperty.enabled()).isTrue();
    }

    @Test
    void blankSystemPropertyFallsBackToEnvironmentVariable() {
        StartupProfilingSettings settings = resolve(
                Map.of(MagicSqlAiServerApplication.PROFILING_ENABLED_PROPERTY, "   "),
                Map.of(MagicSqlAiServerApplication.PROFILING_ENABLED_ENV, "true"));

        assertThat(settings.enabled()).isTrue();
    }

    @Test
    void onlyLiteralTrueEnablesProfiling() {
        for (String raw : new String[] {"false", "1", "yes", "on", "enabled", "", "   ", "truthy", "TRUE!"}) {
            StartupProfilingSettings settings = resolve(
                    Map.of(MagicSqlAiServerApplication.PROFILING_ENABLED_PROPERTY, raw), Map.of());

            assertThat(settings.enabled())
                    .as("value '%s' must not enable startup profiling", raw)
                    .isFalse();
        }
    }

    @Test
    void capacityIsParsedClampedAndFallsBackOnGarbage() {
        assertThat(MagicSqlAiServerApplication.parseCapacity("4096")).isEqualTo(4096);
        assertThat(MagicSqlAiServerApplication.parseCapacity("  4096  ")).isEqualTo(4096);
        assertThat(MagicSqlAiServerApplication.parseCapacity("1"))
                .isEqualTo(MagicSqlAiServerApplication.MIN_PROFILING_CAPACITY);
        assertThat(MagicSqlAiServerApplication.parseCapacity("-5"))
                .isEqualTo(MagicSqlAiServerApplication.MIN_PROFILING_CAPACITY);
        assertThat(MagicSqlAiServerApplication.parseCapacity("99999999"))
                .isEqualTo(MagicSqlAiServerApplication.MAX_PROFILING_CAPACITY);
        assertThat(MagicSqlAiServerApplication.parseCapacity("not-a-number"))
                .isEqualTo(MagicSqlAiServerApplication.DEFAULT_PROFILING_CAPACITY);
        assertThat(MagicSqlAiServerApplication.parseCapacity(null))
                .isEqualTo(MagicSqlAiServerApplication.DEFAULT_PROFILING_CAPACITY);
    }

    @Test
    void capacityCanBeOverriddenByEnvironmentVariable() {
        StartupProfilingSettings settings = resolve(
                Map.of(),
                Map.of(MagicSqlAiServerApplication.PROFILING_ENABLED_ENV, "true",
                        MagicSqlAiServerApplication.PROFILING_CAPACITY_ENV, "2048"));

        assertThat(settings.enabled()).isTrue();
        assertThat(settings.capacity()).isEqualTo(2048);
    }

    @Test
    void disabledProfilingLeavesSpringDefaultRecorderInPlace() {
        SpringApplication application = new SpringApplication(Object.class);

        BufferingApplicationStartup recorder = MagicSqlAiServerApplication.applyProfiling(
                application, new StartupProfilingSettings(false, 4096));

        assertThat(recorder).isNull();
        assertThat(application.getApplicationStartup()).isSameAs(ApplicationStartup.DEFAULT);
    }

    @Test
    void enabledProfilingInstallsBufferingRecorderOnTheApplication() {
        SpringApplication application = new SpringApplication(Object.class);

        BufferingApplicationStartup recorder = MagicSqlAiServerApplication.applyProfiling(
                application, new StartupProfilingSettings(true, 4096));

        assertThat(recorder).isNotNull();
        assertThat(application.getApplicationStartup()).isSameAs(recorder);
    }
}
