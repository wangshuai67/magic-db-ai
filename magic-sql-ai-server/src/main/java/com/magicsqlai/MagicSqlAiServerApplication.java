package com.magicsqlai;

import com.magicsqlai.config.StartupProfilingReporter;
import org.springframework.boot.SpringApplication;
import org.springframework.boot.autoconfigure.SpringBootApplication;
import org.springframework.boot.autoconfigure.data.mongo.MongoDataAutoConfiguration;
import org.springframework.boot.autoconfigure.data.redis.RedisAutoConfiguration;
import org.springframework.boot.autoconfigure.mongo.MongoAutoConfiguration;
import org.springframework.boot.context.metrics.buffering.BufferingApplicationStartup;

import java.util.function.UnaryOperator;

@SpringBootApplication(exclude = {
        MongoAutoConfiguration.class,
        MongoDataAutoConfiguration.class,
        RedisAutoConfiguration.class
})
public class MagicSqlAiServerApplication {

    static final String PROFILING_ENABLED_PROPERTY = "magic.sql.ai.startup-profiling";
    static final String PROFILING_ENABLED_ENV = "MAGIC_SQL_AI_STARTUP_PROFILING";
    static final String PROFILING_CAPACITY_PROPERTY = "magic.sql.ai.startup-profiling.capacity";
    static final String PROFILING_CAPACITY_ENV = "MAGIC_SQL_AI_STARTUP_PROFILING_CAPACITY";

    static final int DEFAULT_PROFILING_CAPACITY = 16_384;
    static final int MIN_PROFILING_CAPACITY = 256;
    static final int MAX_PROFILING_CAPACITY = 262_144;

    public static void main(String[] args) {
        SpringApplication application = new SpringApplication(MagicSqlAiServerApplication.class);
        StartupProfilingSettings profiling = resolveProfilingSettings(System::getProperty, System::getenv);
        BufferingApplicationStartup recorder = applyProfiling(application, profiling);

        application.run(args);

        if (recorder != null) {
            new StartupProfilingReporter(recorder, profiling.capacity()).reportAsync();
        }
    }

    /**
     * Installs the buffering startup recorder only when profiling was explicitly requested.
     * Without it the application keeps Spring's default no-op {@code ApplicationStartup}, so the
     * regular desktop startup path is unchanged.
     *
     * @return the installed recorder, or {@code null} when profiling is disabled
     */
    static BufferingApplicationStartup applyProfiling(SpringApplication application,
                                                      StartupProfilingSettings profiling) {
        if (!profiling.enabled()) {
            return null;
        }
        BufferingApplicationStartup recorder = new BufferingApplicationStartup(profiling.capacity());
        application.setApplicationStartup(recorder);
        return recorder;
    }

    /**
     * Resolves the opt-in profiling switch. A system property wins over the environment variable
     * when it carries a value; only a literal {@code true} (case-insensitive) enables profiling,
     * so a stray {@code 1} or typo cannot silently turn it on in production.
     */
    static StartupProfilingSettings resolveProfilingSettings(UnaryOperator<String> systemProperties,
                                                            UnaryOperator<String> environmentVariables) {
        boolean enabled = isExplicitlyTrue(firstPresent(
                systemProperties.apply(PROFILING_ENABLED_PROPERTY),
                environmentVariables.apply(PROFILING_ENABLED_ENV)));
        int capacity = parseCapacity(firstPresent(
                systemProperties.apply(PROFILING_CAPACITY_PROPERTY),
                environmentVariables.apply(PROFILING_CAPACITY_ENV)));
        return new StartupProfilingSettings(enabled, capacity);
    }

    static int parseCapacity(String raw) {
        if (raw == null || raw.isBlank()) {
            return DEFAULT_PROFILING_CAPACITY;
        }
        try {
            int parsed = Integer.parseInt(raw.trim());
            return Math.min(MAX_PROFILING_CAPACITY, Math.max(MIN_PROFILING_CAPACITY, parsed));
        } catch (NumberFormatException e) {
            return DEFAULT_PROFILING_CAPACITY;
        }
    }

    private static String firstPresent(String preferred, String fallback) {
        return preferred != null && !preferred.isBlank() ? preferred : fallback;
    }

    private static boolean isExplicitlyTrue(String raw) {
        return raw != null && "true".equalsIgnoreCase(raw.trim());
    }

    record StartupProfilingSettings(boolean enabled, int capacity) {
    }
}
