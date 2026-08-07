package com.magicsqlai.vo;

import lombok.Data;

import java.util.List;

/**
 * 内置供应商预设（用于新建/编辑表单预填与模型候选兜底）。
 */
@Data
public class AiProviderPresetVO {

    private String providerKey;
    private String providerName;
    private String providerType;
    private String baseUrl;
    private String completionsPath;
    private String defaultModel;

    /** 兜底模型候选（非权威，仅在无法在线拉取时使用） */
    private List<String> fallbackModels;

    /** 该供应商是否支持在线拉取模型列表 */
    private Boolean supportsModelListing;

    /** 是否必须配置 API Key（本地部署如 Ollama 为 false） */
    private Boolean apiKeyRequired;

    private String region;
    private Integer sortOrder;
}
