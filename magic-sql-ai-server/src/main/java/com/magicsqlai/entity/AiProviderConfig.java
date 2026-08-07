package com.magicsqlai.entity;

import com.baomidou.mybatisplus.annotation.IdType;
import com.baomidou.mybatisplus.annotation.TableId;
import com.baomidou.mybatisplus.annotation.TableName;
import lombok.Data;

import java.time.LocalDateTime;

/**
 * AI 供应商配置实体
 */
@Data
@TableName("ai_provider_config")
public class AiProviderConfig {

    @TableId(type = IdType.AUTO)
    private Long id;

    /**
     * 供应商标识，如 openai/qwen/deepseek
     */
    private String providerKey;

    /**
     * 显示名称
     */
    private String providerName;

    /**
     * 类型: openai_compatible/anthropic/etc
     */
    private String providerType;

    /**
     * API Base URL
     */
    private String baseUrl;

    /**
     * completions 路径
     */
    private String completionsPath;

    /**
     * 默认模型名称
     */
    private String model;

    /**
     * API Key
     */
    private String apiKey;

    /**
     * 采样温度
     */
    private Double temperature;

    /**
     * 最大输出Token
     */
    private Integer maxTokens;

    /**
     * 超时秒数
     */
    private Integer timeoutSeconds;

    /**
     * 是否为默认供应商
     */
    private Integer isDefault;

    /**
     * 是否内置预设
     */
    private Integer isBuiltin;

    /**
     * 是否启用
     */
    private Integer enabled;

    /**
     * 区域: global/domestic
     */
    private String region;

    /**
     * 排序
     */
    private Integer sortOrder;

    private LocalDateTime createTime;
    private LocalDateTime updateTime;
}
