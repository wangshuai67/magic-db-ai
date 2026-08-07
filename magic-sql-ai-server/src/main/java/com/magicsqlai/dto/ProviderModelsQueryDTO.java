package com.magicsqlai.dto;

import lombok.Data;

/**
 * 拉取供应商模型列表的请求。
 *
 * <p>支持两种用法：</p>
 * <ul>
 *   <li>传 {@code id}：使用已保存的配置（Key 从库里解密，无需前端回传）；
 *       同时传入的其它字段会覆盖已保存值，便于"改了 Base URL 先试试再保存"。</li>
 *   <li>不传 {@code id}：使用请求里的字段直接探测，供"新建自定义供应商"时使用。</li>
 * </ul>
 */
@Data
public class ProviderModelsQueryDTO {

    private Long id;
    private String providerKey;
    private String providerType;
    private String baseUrl;
    private String completionsPath;

    /** 明文 API Key；为空时回退到已保存的 Key */
    private String apiKey;
}
