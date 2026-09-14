package com.magicsqlai.config;

import jakarta.annotation.PostConstruct;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.context.annotation.DependsOn;
import org.springframework.context.annotation.Lazy;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Component;

import java.util.List;

/**
 * 幂等地把 {@link AiProviderCatalog} 的内置供应商写入 ai_provider_config。
 *
 * <p><b>为什么不放在 data.sql：</b>原先 data.sql 用
 * {@code MERGE INTO ai_provider_config ... KEY(id)} 且列里包含 model / enabled / is_default，
 * 而 Electron 档位是 {@code spring.sql.init.mode=always}，导致每次启动都把用户改过的模型名、
 * 设过的默认供应商、禁用状态全部覆盖回种子值。</p>
 *
 * <p>这里的策略是：<b>缺失才插入，已存在绝不覆盖模型、Key、启用状态等用户配置</b>。
 * 内置供应商的展示顺序由目录统一维护，启动时会同步 {@code sort_order}；自定义供应商不受影响。
 * 只有针对“发布时就是错的”历史种子值做精确匹配的一次性纠正（见 {@link #applyCorrections()}）。</p>
 */
@Slf4j
@Lazy(false)
@Component
@RequiredArgsConstructor
@DependsOn("coreMetadataSchemaInitializer") // 保证 ai_provider_config 表已建好
public class AiProviderSeedInitializer {

    /** 库里没有任何默认供应商时兜底选它 */
    private static final String FALLBACK_DEFAULT_KEY = "deepseek";

    private final JdbcTemplate jdbcTemplate;

    @PostConstruct
    public void initialize() {
        try {
            int inserted = seedMissing();
            int reordered = syncBuiltinSortOrders();
            int corrected = applyCorrections();
            ensureSingleDefault();
            log.info("[ai-provider] seed done: inserted={} reordered={} corrected={}",
                    inserted, reordered, corrected);
        } catch (Exception e) {
            // 供应商种子失败不应阻断启动，用户仍可在设置里手工添加
            log.warn("[ai-provider] seed skipped: {}", e.getMessage());
        }
    }

    /** 插入目录里存在但库里缺失的供应商。 */
    int seedMissing() {
        int inserted = 0;
        for (AiProviderCatalog.Preset preset : AiProviderCatalog.all()) {
            Integer exists = jdbcTemplate.queryForObject(
                    "SELECT COUNT(1) FROM ai_provider_config WHERE provider_key = ?",
                    Integer.class, preset.providerKey());
            if (exists != null && exists > 0) {
                continue;
            }
            jdbcTemplate.update("""
                    INSERT INTO ai_provider_config
                        (provider_key, provider_name, provider_type, base_url, completions_path, model,
                         temperature, max_tokens, timeout_seconds, is_default, is_builtin, enabled, region, sort_order)
                    VALUES (?, ?, ?, ?, ?, ?, ?, 8000, 60, 0, 1, 1, ?, ?)
                    """,
                    preset.providerKey(), preset.providerName(), preset.providerType(),
                    preset.baseUrl(), preset.completionsPath(), preset.defaultModel(),
                    defaultTemperatureOf(preset),
                    preset.region(), preset.sortOrder());
            inserted++;
        }
        return inserted;
    }

    /** Synchronize catalog-managed display order for built-in providers only. */
    int syncBuiltinSortOrders() {
        int updated = 0;
        for (AiProviderCatalog.Preset preset : AiProviderCatalog.all()) {
            updated += jdbcTemplate.update("""
                    UPDATE ai_provider_config SET sort_order = ?
                    WHERE provider_key = ? AND is_builtin = 1
                      AND (sort_order IS NULL OR sort_order <> ?)
                    """, preset.sortOrder(), preset.providerKey(), preset.sortOrder());
        }
        return updated;
    }

    /**
     * 一次性纠正历史种子里发布即错误的值。
     *
     * <p>每条都用「当前值 == 那个错误的旧种子值」做条件，所以只会命中从未被用户改过的行。</p>
     */
    int applyCorrections() {
        int n = 0;

        // Gemini 的 OpenAI 兼容层 base 是 /v1beta/openai/，旧种子少了 openai 段，必然 404
        n += jdbcTemplate.update("""
                UPDATE ai_provider_config SET completions_path = '/v1beta/openai/chat/completions'
                WHERE provider_key = 'gemini' AND completions_path = '/v1beta/chat/completions'
                """);

        // deepseek-chat is no longer accepted by the current models endpoint; only migrate the historical seed.
        n += jdbcTemplate.update("""
                UPDATE ai_provider_config SET model = ?
                WHERE provider_key = 'deepseek' AND model = 'deepseek-chat'
                """, defaultModelOf("deepseek"));

        // Kimi Coding replaced the Moonshot API host and requires temperature=1.
        // Match only the untouched historical seed so a user-edited provider remains intact.
        n += jdbcTemplate.update("""
                UPDATE ai_provider_config
                SET base_url = ?, model = ?, temperature = 1
                WHERE provider_key = 'kimi'
                  AND base_url = 'https://api.moonshot.cn'
                  AND model = 'kimi-latest'
                  AND temperature = 0.2
                """, defaultBaseUrlOf("kimi"), defaultModelOf("kimi"));

        n += jdbcTemplate.update("""
                UPDATE ai_provider_config SET model = ?
                WHERE provider_key = 'claude' AND model = 'claude-3-5-sonnet'
                """, defaultModelOf("claude"));

        // gemini-1.5-pro 已下线
        n += jdbcTemplate.update("""
                UPDATE ai_provider_config SET model = ?
                WHERE provider_key = 'gemini' AND model = 'gemini-1.5-pro'
                """, defaultModelOf("gemini"));

        // providerType 现在参与 models 接口的认证方式选择，Anthropic 需要 x-api-key
        n += jdbcTemplate.update("""
                UPDATE ai_provider_config SET provider_type = 'anthropic'
                WHERE provider_key = 'claude' AND provider_type = 'openai_compatible'
                """);

        // 旧显示名把模型写进了供应商名，模型一换代名字就过期
        n += renameIfUntouched("openai", "OpenAI (GPT-4o)", "OpenAI");
        n += renameIfUntouched("claude", "Anthropic (Claude)", "Anthropic Claude");
        n += renameIfUntouched("gemini", "Google (Gemini)", "Google Gemini");
        n += renameIfUntouched("ollama", "Ollama (本地开源)", "Ollama (本地)");

        return n;
    }

    private int renameIfUntouched(String providerKey, String legacyName, String newName) {
        return jdbcTemplate.update(
                "UPDATE ai_provider_config SET provider_name = ? WHERE provider_key = ? AND provider_name = ?",
                newName, providerKey, legacyName);
    }

    private String defaultModelOf(String providerKey) {
        AiProviderCatalog.Preset preset = AiProviderCatalog.find(providerKey);
        return preset == null ? null : preset.defaultModel();
    }

    private String defaultBaseUrlOf(String providerKey) {
        AiProviderCatalog.Preset preset = AiProviderCatalog.find(providerKey);
        return preset == null ? null : preset.baseUrl();
    }

    private double defaultTemperatureOf(AiProviderCatalog.Preset preset) {
        return "kimi".equals(preset.providerKey()) ? 1.0 : 0.2;
    }

    void ensureSingleDefault() {
        List<Long> defaults = jdbcTemplate.queryForList(
                "SELECT id FROM ai_provider_config WHERE is_default = 1 AND enabled = 1 ORDER BY id",
                Long.class);

        if (defaults.size() == 1) {
            return;
        }

        if (defaults.size() > 1) {
            // 多个默认：保留最小 id，其余清除
            Long keep = defaults.get(0);
            jdbcTemplate.update("UPDATE ai_provider_config SET is_default = 0 WHERE id <> ?", keep);
            log.info("[ai-provider] multiple defaults found, kept id={}", keep);
            return;
        }

        // 一个都没有：优先兜底 key，否则取第一个启用的
        jdbcTemplate.update("UPDATE ai_provider_config SET is_default = 0 WHERE is_default = 1");
        Integer updated = jdbcTemplate.update(
                "UPDATE ai_provider_config SET is_default = 1 WHERE provider_key = ? AND enabled = 1",
                FALLBACK_DEFAULT_KEY);
        if (updated == null || updated == 0) {
            List<Long> candidates = jdbcTemplate.queryForList(
                    "SELECT id FROM ai_provider_config WHERE enabled = 1 ORDER BY sort_order, id",
                    Long.class);
            if (!candidates.isEmpty()) {
                jdbcTemplate.update("UPDATE ai_provider_config SET is_default = 1 WHERE id = ?", candidates.get(0));
            }
        }
    }
}
