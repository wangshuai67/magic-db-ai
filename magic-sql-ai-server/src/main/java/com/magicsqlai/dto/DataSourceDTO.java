package com.magicsqlai.dto;

import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.NotNull;
import lombok.Data;

/**
 * 数据源配置 DTO
 */
@Data
public class DataSourceDTO {

    private Long id;

    @NotBlank(message = "连接名称不能为空")
    private String name;

    @NotBlank(message = "数据库类型不能为空")
    private String dbType;

    private String host;

    private Integer port;

    private String databaseName;

    private String environment;

    private String username;

    private String password;

    private String url;

    private String driverClass;

    private String driverKey;

    private String properties;

    private Integer sshEnabled;
    private String sshHost;
    private Integer sshPort;
    private String sshUsername;
    private String sshPassword;
    private String sshPrivateKey;
    private String sshPassphrase;
    private Long sshProfileId;

    private Integer httpProxyEnabled;
    private String httpProxyHost;
    private Integer httpProxyPort;
    private String httpProxyUsername;
    private String httpProxyPassword;
    /** HTTP / SOCKS4 / SOCKS5 */
    private String httpProxyType;

    private String folderPath;
}
