package com.magicsqlai.config;

import java.util.Collection;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

/**
 * AI 供应商预设目录 —— 供应商「平台事实」的唯一来源。
 *
 * <p>这里只描述平台层面的稳定信息（Base URL、completions 路径、models 列表路径、认证方式），
 * 以及一份<b>兜底</b>模型候选。模型名换代非常快，因此运行时优先调用供应商的 models 接口
 * （见 {@code AiProviderConfigService#listModels}），只有在接口不可用（无 Key / 不支持 /
 * 网络失败）时才回退到这里的 {@code fallbackModels}。</p>
 *
 * <p><b>不要</b>把这里的候选当成权威列表，它只是一份快照。新增模型无需改这里，
 * 用户在界面上可以直接手输任意模型名。</p>
 */
public final class AiProviderCatalog {

    /** models 列表接口的认证方式（仅用于拉取模型列表，chat 调用统一用 Bearer）。 */
    public enum ModelsAuth {
        /** Authorization: Bearer {key} */
        BEARER,
        /** x-api-key: {key} + anthropic-version */
        X_API_KEY,
        /** 无需认证（本地部署） */
        NONE
    }

    /**
     * 供应商预设。
     *
     * @param modelsPath     models 列表路径；{@code null} 表示该供应商没有标准 models 接口，只能用兜底候选
     * @param fallbackModels 兜底候选，仅在无法在线拉取时使用
     */
    public record Preset(
            String providerKey,
            String providerName,
            String providerType,
            String baseUrl,
            String completionsPath,
            String defaultModel,
            String modelsPath,
            ModelsAuth modelsAuth,
            List<String> fallbackModels,
            String region,
            int sortOrder,
            boolean apiKeyRequired
    ) {}

    private static final Map<String, Preset> PRESETS = new LinkedHashMap<>();

    private AiProviderCatalog() {
    }

    private static void put(Preset preset) {
        PRESETS.put(preset.providerKey(), preset);
    }

    static {
        // ===== 国内 =====
        put(new Preset("deepseek", "深度求索 DeepSeek", "openai_compatible",
                "https://api.deepseek.com", "/v1/chat/completions", "deepseek-v4-flash",
                "/v1/models", ModelsAuth.BEARER,
                List.of("deepseek-v4-flash", "deepseek-v4-pro"),
                "domestic", 1, true));

        put(new Preset("qwen", "阿里云通义千问", "openai_compatible",
                "https://dashscope.aliyuncs.com/compatible-mode", "/v1/chat/completions", "qwen-plus",
                "/v1/models", ModelsAuth.BEARER,
                List.of("qwen-max", "qwen-plus", "qwen-turbo", "qwen-long"),
                "domestic", 2, true));

        put(new Preset("kimi", "月之暗面 Kimi", "openai_compatible",
                "https://api.kimi.com/coding", "/v1/chat/completions", "kimi-for-coding",
                "/v1/models", ModelsAuth.BEARER,
                List.of("kimi-for-coding", "kimi-for-coding-highspeed", "k3", "k3-256k"),
                "domestic", 3, true));

        put(new Preset("glm", "智谱 AI GLM", "openai_compatible",
                "https://open.bigmodel.cn/api/paas", "/v4/chat/completions", "glm-4-plus",
                null, ModelsAuth.BEARER,
                List.of("glm-4.5", "glm-4-plus", "glm-4-air", "glm-4-flash"),
                "domestic", 4, true));

        put(new Preset("baichuan", "百川智能", "openai_compatible",
                "https://api.baichuan-ai.com", "/v1/chat/completions", "Baichuan4-Turbo",
                null, ModelsAuth.BEARER,
                List.of("Baichuan4-Turbo", "Baichuan4", "Baichuan3-Turbo"),
                "domestic", 5, true));

        put(new Preset("minimax", "MiniMax", "openai_compatible",
                "https://api.minimax.chat", "/v1/text/chatcompletion_v2", "MiniMax-Text-01",
                null, ModelsAuth.BEARER,
                List.of("MiniMax-Text-01", "abab6.5s-chat"),
                "domestic", 6, true));

        put(new Preset("spark", "讯飞星火", "openai_compatible",
                "https://spark-api-open.xf-yun.com", "/v1/chat/completions", "4.0Ultra",
                null, ModelsAuth.BEARER,
                List.of("4.0Ultra", "generalv3.5", "generalv3"),
                "domestic", 7, true));

        put(new Preset("yi", "零一万物 Yi", "openai_compatible",
                "https://api.lingyiwanwu.com", "/v1/chat/completions", "yi-large",
                "/v1/models", ModelsAuth.BEARER,
                List.of("yi-large", "yi-medium", "yi-lightning"),
                "domestic", 8, true));

        // ===== 本地 =====
        put(new Preset("ollama", "Ollama (本地)", "openai_compatible",
                "http://localhost:11434", "/v1/chat/completions", "llama3.1",
                "/v1/models", ModelsAuth.NONE,
                List.of("llama3.1", "qwen2.5", "deepseek-r1", "mistral"),
                "global", 9, false));
        // ===== 国外 =====
        put(new Preset("openai", "OpenAI", "openai_compatible",
                "https://api.openai.com", "/v1/chat/completions", "gpt-4o-mini",
                "/v1/models", ModelsAuth.BEARER,
                List.of("gpt-4.1", "gpt-4.1-mini", "gpt-4o", "gpt-4o-mini", "o4-mini"),
                "global", 10, true));

        // Anthropic 提供 OpenAI 兼容层（base https://api.anthropic.com/v1/），chat 走 Bearer；
        // 但 models 列表只有原生 /v1/models，需要 x-api-key + anthropic-version。
        put(new Preset("claude", "Anthropic Claude", "anthropic",
                "https://api.anthropic.com", "/v1/chat/completions", "claude-sonnet-5",
                "/v1/models", ModelsAuth.X_API_KEY,
                List.of("claude-opus-5", "claude-sonnet-5", "claude-haiku-4-5-20251001"),
                "global", 11, true));

        // Gemini 的 OpenAI 兼容层 base 是 /v1beta/openai/，缺少 openai 段会 404。
        put(new Preset("gemini", "Google Gemini", "openai_compatible",
                "https://generativelanguage.googleapis.com", "/v1beta/openai/chat/completions", "gemini-2.5-flash",
                "/v1beta/openai/models", ModelsAuth.BEARER,
                List.of("gemini-2.5-pro", "gemini-2.5-flash", "gemini-2.0-flash"),
                "global", 12, true));

        // Azure 是部署名（deployment）而非模型名，没有通用 models 接口，故不提供候选。
        put(new Preset("azure", "Azure OpenAI", "openai_compatible",
                "https://your-resource.openai.azure.com",
                "/openai/deployments/your-deployment/chat/completions?api-version=2024-10-21",
                "your-deployment",
                null, ModelsAuth.BEARER,
                List.of(),
                "global", 13, true));

    }

    /** 全部预设，按插入顺序（国内在前）。 */
    public static Collection<Preset> all() {
        return PRESETS.values();
    }

    /** 按 providerKey 查预设，未命中返回 {@code null}（自定义供应商）。 */
    public static Preset find(String providerKey) {
        if (providerKey == null) {
            return null;
        }
        return PRESETS.get(providerKey.trim().toLowerCase());
    }

    /** 兜底模型候选；未知供应商返回空列表。 */
    public static List<String> fallbackModels(String providerKey) {
        Preset preset = find(providerKey);
        return preset == null ? List.of() : preset.fallbackModels();
    }
}
