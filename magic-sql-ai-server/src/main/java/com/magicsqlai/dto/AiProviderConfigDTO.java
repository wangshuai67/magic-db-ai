package com.magicsqlai.dto;

import lombok.Data;

@Data
public class AiProviderConfigDTO {
    private Long id;
    private String providerKey;
    private String providerName;
    private String providerType;
    private String baseUrl;
    private String completionsPath;
    private String model;
    private String apiKey;
    private Double temperature;
    private Integer maxTokens;
    private Integer timeoutSeconds;
    private Boolean isDefault;
    private Boolean enabled;
    private String region;
    private Integer sortOrder;
}
