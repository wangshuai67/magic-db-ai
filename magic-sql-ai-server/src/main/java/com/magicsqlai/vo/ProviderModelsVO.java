package com.magicsqlai.vo;

import lombok.Data;

import java.util.List;

/**
 * 供应商可用模型列表结果。
 */
@Data
public class ProviderModelsVO {

    /** 供应商标识 */
    private String providerKey;

    /** 模型名列表 */
    private List<String> models;

    /**
     * 数据来源：
     * remote —— 实时从供应商 models 接口拉取；
     * fallback —— 供应商接口不可用，回退到内置候选。
     */
    private String source;

    /** 面向用户的说明（回退原因等） */
    private String message;
}
