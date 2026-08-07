package com.magicsqlai.vo;

import lombok.Data;

/**
 * 供应商列表项 VO（用于下拉选择）
 */
@Data
public class ProviderListVO {
    private Long id;
    private String providerKey;
    private String providerName;
    private String region;
}
