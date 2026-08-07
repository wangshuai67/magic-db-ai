package com.magicsqlai.vo;

import lombok.Data;

import java.time.LocalDateTime;

/**
 * SSH 隧道配置 VO（不返回任何密钥明文/密文，仅返回是否已配置）
 */
@Data
public class SshProfileVO {

    private Long id;
    private String name;
    private String host;
    private Integer port;
    private String username;
    private String authType;
    private Integer timeout;

    /**
     * 是否已配置 SSH 密码
     */
    private Boolean hasPassword;

    /**
     * 是否已配置 SSH 私钥
     */
    private Boolean hasPrivateKey;

    /**
     * 是否已配置私钥口令
     */
    private Boolean hasPassphrase;

    /**
     * 被数据源引用的次数
     */
    private Long usageCount;

    private LocalDateTime createTime;
    private LocalDateTime updateTime;
}
