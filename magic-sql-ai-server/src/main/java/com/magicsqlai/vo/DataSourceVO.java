package com.magicsqlai.vo;

import lombok.Data;

import java.time.LocalDateTime;

/**
 * 数据源配置 VO
 */
@Data
public class DataSourceVO {

    private Long id;
    private String name;
    private String dbType;
    private String host;
    private Integer port;
    private String databaseName;
    private String environment;
    private String username;
    private String url;
    private String driverClass;
    private String driverKey;
    private String properties;
    private Integer sshEnabled;
    private String sshHost;
    private Integer sshPort;
    private String sshUsername;
    private Long sshProfileId;

    // 代理密码不出网：与 password / sshPassword 一致，VO 不暴露
    private Integer httpProxyEnabled;
    private String httpProxyHost;
    private Integer httpProxyPort;
    private String httpProxyUsername;
    private String httpProxyType;

    private String folderPath;
    private LocalDateTime createTime;
    private LocalDateTime updateTime;
}
