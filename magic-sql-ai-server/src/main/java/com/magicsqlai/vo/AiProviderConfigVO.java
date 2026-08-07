package com.magicsqlai.vo;

import lombok.Data;

@Data
public class AiProviderConfigVO {
    private Long id;
    private String providerKey;
    private String providerName;
    private String providerType;
    private String baseUrl;
    private String completionsPath;
    private String model;
    private Boolean hasApiKey;
    private Double temperature;
    private Integer maxTokens;
    private Integer timeoutSeconds;
    private Boolean isDefault;
    private Boolean isBuiltin;
    private Boolean enabled;
    private String region;
    private Integer sortOrder;
}
