package com.magicsqlai.dto;

import jakarta.validation.constraints.NotBlank;
import lombok.Data;

/**
 * SSH 隧道配置 DTO
 */
@Data
public class SshProfileDTO {

    private Long id;

    @NotBlank(message = "配置名称不能为空")
    private String name;

    @NotBlank(message = "SSH 主机不能为空")
    private String host;

    private Integer port;

    @NotBlank(message = "SSH 用户名不能为空")
    private String username;

    /**
     * 认证方式: PASSWORD/PRIVATE_KEY，缺省 PASSWORD
     */
    private String authType;

    /**
     * SSH 密码（留空表示更新时保留旧值）
     */
    private String password;

    /**
     * SSH 私钥内容（留空表示更新时保留旧值）
     */
    private String privateKey;

    /**
     * 私钥口令（留空表示更新时保留旧值）
     */
    private String passphrase;

    /**
     * 连接超时(秒)
     */
    private Integer timeout;
}
