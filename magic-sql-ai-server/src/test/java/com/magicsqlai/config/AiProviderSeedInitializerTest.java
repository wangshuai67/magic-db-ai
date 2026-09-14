package com.magicsqlai.config;

import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.DriverManagerDataSource;

import javax.sql.DataSource;
import java.nio.file.Path;
import java.util.List;

import static org.assertj.core.api.Assertions.assertThat;

class AiProviderSeedInitializerTest {

    @Test
    void seedsAllCatalogPresetsOnBlankDatabase(@TempDir Path dataDir) {
        JdbcTemplate jdbc = freshSchema(dataDir.resolve("blank"));

        new AiProviderSeedInitializer(jdbc).initialize();

        assertThat(count(jdbc, "SELECT COUNT(*) FROM ai_provider_config"))
                .isEqualTo(AiProviderCatalog.all().size());
        assertThat(jdbc.queryForObject(
                "SELECT model FROM ai_provider_config WHERE provider_key = 'deepseek'", String.class))
                .isEqualTo("deepseek-v4-flash");
        assertThat(jdbc.queryForObject(
                "SELECT base_url FROM ai_provider_config WHERE provider_key = 'kimi'", String.class))
                .isEqualTo("https://api.kimi.com/coding");
        assertThat(jdbc.queryForObject(
                "SELECT model FROM ai_provider_config WHERE provider_key = 'kimi'", String.class))
                .isEqualTo("kimi-for-coding");
        assertThat(jdbc.queryForObject(
                "SELECT temperature FROM ai_provider_config WHERE provider_key = 'kimi'", Double.class))
                .isEqualTo(1.0d);
    }

    @Test
    void seedsProvidersInDomesticFirstDisplayOrder(@TempDir Path dataDir) {
        JdbcTemplate jdbc = freshSchema(dataDir.resolve("ordered"));

        new AiProviderSeedInitializer(jdbc).initialize();

        assertThat(jdbc.queryForList(
                "SELECT provider_key FROM ai_provider_config WHERE is_builtin = 1 ORDER BY sort_order, id",
                String.class)).containsExactly(
                "deepseek", "qwen", "kimi", "glm", "baichuan", "minimax", "spark", "yi",
                "ollama", "openai", "claude", "gemini", "azure");
        assertThat(jdbc.queryForList(
                "SELECT sort_order FROM ai_provider_config WHERE is_builtin = 1 ORDER BY sort_order, id",
                Integer.class)).containsExactly(1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13);
    }

    @Test
    void startupRepairsBuiltinOrderWithoutChangingCustomProviderOrder(@TempDir Path dataDir) {
        JdbcTemplate jdbc = freshSchema(dataDir.resolve("repair-order"));
        AiProviderSeedInitializer seeder = new AiProviderSeedInitializer(jdbc);
        seeder.initialize();

        jdbc.update("UPDATE ai_provider_config SET sort_order = 99 - id WHERE is_builtin = 1");
        jdbc.update("""
                INSERT INTO ai_provider_config
                    (provider_key, provider_name, provider_type, base_url, completions_path, model,
                     temperature, max_tokens, timeout_seconds, is_default, is_builtin, enabled, region, sort_order)
                VALUES ('custom-cn', '???????', 'openai_compatible', 'http://localhost:9000',
                        '/v1/chat/completions', 'custom-model', 0.2, 8000, 60, 0, 0, 1, 'domestic', 77)
                """);

        seeder.initialize();

        assertThat(jdbc.queryForList(
                "SELECT provider_key FROM ai_provider_config WHERE is_builtin = 1 ORDER BY sort_order, id",
                String.class)).containsExactly(
                "deepseek", "qwen", "kimi", "glm", "baichuan", "minimax", "spark", "yi",
                "ollama", "openai", "claude", "gemini", "azure");
        assertThat(jdbc.queryForObject(
                "SELECT sort_order FROM ai_provider_config WHERE provider_key = 'custom-cn'", Integer.class))
                .isEqualTo(77);
    }

    @Test
    void restartDoesNotOverwriteUserEditedModelDefaultOrEnabled(@TempDir Path dataDir) {
        JdbcTemplate jdbc = freshSchema(dataDir.resolve("user-edited"));
        AiProviderSeedInitializer seeder = new AiProviderSeedInitializer(jdbc);
        seeder.initialize();

        // 用户把 openai 改成自己的代理和模型、设为默认，并禁用 kimi
        jdbc.update("""
                UPDATE ai_provider_config
                SET model = 'my-custom-model', base_url = 'https://proxy.internal', is_default = 1
                WHERE provider_key = 'openai'
                """);
        jdbc.update("UPDATE ai_provider_config SET is_default = 0 WHERE provider_key = 'deepseek'");
        jdbc.update("UPDATE ai_provider_config SET enabled = 0 WHERE provider_key = 'kimi'");

        // 模拟重启
        seeder.initialize();
        seeder.initialize();

        assertThat(jdbc.queryForObject(
                "SELECT model FROM ai_provider_config WHERE provider_key = 'openai'", String.class))
                .isEqualTo("my-custom-model");
        assertThat(jdbc.queryForObject(
                "SELECT base_url FROM ai_provider_config WHERE provider_key = 'openai'", String.class))
                .isEqualTo("https://proxy.internal");
        assertThat(count(jdbc, "SELECT is_default FROM ai_provider_config WHERE provider_key = 'openai'"))
                .isEqualTo(1);
        assertThat(count(jdbc, "SELECT enabled FROM ai_provider_config WHERE provider_key = 'kimi'"))
                .isZero();
        assertThat(count(jdbc, "SELECT COUNT(*) FROM ai_provider_config"))
                .isEqualTo(AiProviderCatalog.all().size());
    }

    @Test
    void correctsLegacyBrokenSeedValues(@TempDir Path dataDir) {
        JdbcTemplate jdbc = freshSchema(dataDir.resolve("legacy"));
        insertLegacyRow(jdbc, "gemini", "Google (Gemini)", "openai_compatible",
                "https://generativelanguage.googleapis.com", "/v1beta/chat/completions", "gemini-1.5-pro");
        insertLegacyRow(jdbc, "claude", "Anthropic (Claude)", "openai_compatible",
                "https://api.anthropic.com", "/v1/chat/completions", "claude-3-5-sonnet");
        insertLegacyRow(jdbc, "deepseek", "DeepSeek", "openai_compatible",
                "https://api.deepseek.com", "/v1/chat/completions", "deepseek-chat");

        new AiProviderSeedInitializer(jdbc).initialize();

        assertThat(jdbc.queryForObject(
                "SELECT completions_path FROM ai_provider_config WHERE provider_key = 'gemini'", String.class))
                .isEqualTo("/v1beta/openai/chat/completions");
        assertThat(jdbc.queryForObject(
                "SELECT model FROM ai_provider_config WHERE provider_key = 'gemini'", String.class))
                .isEqualTo("gemini-2.5-flash");
        assertThat(jdbc.queryForObject(
                "SELECT model FROM ai_provider_config WHERE provider_key = 'claude'", String.class))
                .isEqualTo("claude-sonnet-5");
        assertThat(jdbc.queryForObject(
                "SELECT provider_type FROM ai_provider_config WHERE provider_key = 'claude'", String.class))
                .isEqualTo("anthropic");
        assertThat(jdbc.queryForObject(
                "SELECT model FROM ai_provider_config WHERE provider_key = 'deepseek'", String.class))
                .isEqualTo("deepseek-v4-flash");
        assertThat(jdbc.queryForObject(
                "SELECT provider_name FROM ai_provider_config WHERE provider_key = 'gemini'", String.class))
                .isEqualTo("Google Gemini");
    }

    @Test
    void correctsLegacyKimiCodingSeedValues(@TempDir Path dataDir) {
        JdbcTemplate jdbc = freshSchema(dataDir.resolve("legacy-kimi"));
        insertLegacyRow(jdbc, "kimi", "月之暗面 Kimi", "openai_compatible",
                "https://api.moonshot.cn", "/v1/chat/completions", "kimi-latest");

        new AiProviderSeedInitializer(jdbc).initialize();

        assertThat(jdbc.queryForObject(
                "SELECT base_url FROM ai_provider_config WHERE provider_key = 'kimi'", String.class))
                .isEqualTo("https://api.kimi.com/coding");
        assertThat(jdbc.queryForObject(
                "SELECT model FROM ai_provider_config WHERE provider_key = 'kimi'", String.class))
                .isEqualTo("kimi-for-coding");
        assertThat(jdbc.queryForObject(
                "SELECT temperature FROM ai_provider_config WHERE provider_key = 'kimi'", Double.class))
                .isEqualTo(1.0d);
    }

    @Test
    void correctionsSkipRowsTheUserAlreadyChanged(@TempDir Path dataDir) {
        JdbcTemplate jdbc = freshSchema(dataDir.resolve("user-model"));
        // 用户自己指定过模型和显示名，纠正逻辑不应该动它
        insertLegacyRow(jdbc, "gemini", "我的 Gemini 代理", "openai_compatible",
                "https://proxy.internal", "/v1beta/openai/chat/completions", "gemini-2.0-flash");
        insertLegacyRow(jdbc, "deepseek", "Custom DeepSeek", "openai_compatible",
                "https://proxy.internal", "/v1/chat/completions", "my-deepseek-model");

        new AiProviderSeedInitializer(jdbc).initialize();

        assertThat(jdbc.queryForObject(
                "SELECT model FROM ai_provider_config WHERE provider_key = 'gemini'", String.class))
                .isEqualTo("gemini-2.0-flash");
        assertThat(jdbc.queryForObject(
                "SELECT provider_name FROM ai_provider_config WHERE provider_key = 'gemini'", String.class))
                .isEqualTo("我的 Gemini 代理");
        assertThat(jdbc.queryForObject(
                "SELECT model FROM ai_provider_config WHERE provider_key = 'deepseek'", String.class))
                .isEqualTo("my-deepseek-model");
    }

    @Test
    void ensuresExactlyOneEnabledDefault(@TempDir Path dataDir) {
        JdbcTemplate jdbc = freshSchema(dataDir.resolve("defaults"));
        AiProviderSeedInitializer seeder = new AiProviderSeedInitializer(jdbc);
        seeder.initialize();

        // 多个默认
        jdbc.update("UPDATE ai_provider_config SET is_default = 1 WHERE provider_key IN ('openai', 'qwen')");
        seeder.initialize();
        assertThat(count(jdbc, "SELECT COUNT(*) FROM ai_provider_config WHERE is_default = 1 AND enabled = 1"))
                .isEqualTo(1);

        // 一个都没有
        jdbc.update("UPDATE ai_provider_config SET is_default = 0");
        seeder.initialize();
        assertThat(count(jdbc, "SELECT COUNT(*) FROM ai_provider_config WHERE is_default = 1 AND enabled = 1"))
                .isEqualTo(1);
        assertThat(jdbc.queryForObject(
                "SELECT provider_key FROM ai_provider_config WHERE is_default = 1", String.class))
                .isEqualTo("deepseek");
    }

    @Test
    void defaultFallsBackToFirstEnabledWhenPreferredIsDisabled(@TempDir Path dataDir) {
        JdbcTemplate jdbc = freshSchema(dataDir.resolve("disabled-default"));
        AiProviderSeedInitializer seeder = new AiProviderSeedInitializer(jdbc);
        seeder.initialize();

        jdbc.update("UPDATE ai_provider_config SET is_default = 0");
        jdbc.update("UPDATE ai_provider_config SET enabled = 0 WHERE provider_key = 'deepseek'");
        seeder.initialize();

        assertThat(count(jdbc, "SELECT COUNT(*) FROM ai_provider_config WHERE is_default = 1 AND enabled = 1"))
                .isEqualTo(1);
        assertThat(jdbc.queryForObject(
                "SELECT provider_key FROM ai_provider_config WHERE is_default = 1", String.class))
                .isNotEqualTo("deepseek");
    }

    private void insertLegacyRow(JdbcTemplate jdbc, String key, String name, String type,
                                 String baseUrl, String path, String model) {
        jdbc.update("""
                INSERT INTO ai_provider_config
                    (provider_key, provider_name, provider_type, base_url, completions_path, model,
                     temperature, max_tokens, timeout_seconds, is_default, is_builtin, enabled, region, sort_order)
                VALUES (?, ?, ?, ?, ?, ?, 0.2, 8000, 60, 0, 1, 1, 'global', 1)
                """, key, name, type, baseUrl, path, model);
    }

    private int count(JdbcTemplate jdbc, String sql) {
        Integer value = jdbc.queryForObject(sql, Integer.class);
        return value == null ? 0 : value;
    }

    private JdbcTemplate freshSchema(Path databasePath) {
        DriverManagerDataSource dataSource = new DriverManagerDataSource();
        dataSource.setDriverClassName("org.h2.Driver");
        dataSource.setUrl("jdbc:h2:file:" + databasePath.toAbsolutePath()
                + ";MODE=MYSQL;DB_CLOSE_DELAY=-1;DB_CLOSE_ON_EXIT=FALSE");
        dataSource.setUsername("sa");
        dataSource.setPassword("");
        DataSource ds = dataSource;
        new CoreMetadataSchemaInitializer(ds).initialize();
        return new JdbcTemplate(ds);
    }
}
