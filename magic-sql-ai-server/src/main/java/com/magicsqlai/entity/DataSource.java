package com.magicsqlai.entity;

import com.baomidou.mybatisplus.annotation.*;
import lombok.Data;

import java.time.LocalDateTime;

/**
 * 数据源配置实体
 */
@Data
@TableName("data_source")
public class DataSource {

    @TableId(type = IdType.AUTO)
    private Long id;

    /**
     * 连接名称
     */
    private String name;

    /**
     * 数据库类型: MYSQL/POSTGRESQL/ORACLE/SQLSERVER/SQLITE
     */
    private String dbType;

    /**
     * 主机地址
     */
    private String host;

    /**
     * 端口
     */
    private Integer port;

    /**
     * 数据库名
     */
    private String databaseName;

    /**
     * 环境标识: DEV/TEST/SIT/UAT/STAGING/PROD
     */
    private String environment;

    /**
     * 用户名
     */
    private String username;

    /**
     * 密码(加密存储)
     */
    private String password;

    /**
     * JDBC URL
     */
    private String url;

    /**
     * 驱动类名
     */
    private String driverClass;

    /**
     * 驱动中心绑定的驱动标识
     */
    private String driverKey;

    /**
     * 扩展属性(JSON)
     */
    private String properties;

    private Integer sshEnabled;
    private String sshHost;
    private Integer sshPort;
    private String sshUsername;
    private String sshPassword;
    private String sshPrivateKey;
    private String sshPassphrase;

    /**
     * 引用的 SSH 配置(ssh_profile.id)，优先于内联 SSH 字段。
     * updateStrategy=IGNORED：updateById 时也写入 null，
     * 前端 profile→inline 回退传 sshProfileId=null 即可清除引用。
     */
    @TableField(updateStrategy = FieldStrategy.IGNORED)
    private Long sshProfileId;

    /**
     * HTTP 代理配置
     */
    private Integer httpProxyEnabled;
    private String httpProxyHost;
    private Integer httpProxyPort;
    private String httpProxyUsername;
    private String httpProxyPassword;
    private String httpProxyType; // HTTP, SOCKS4, SOCKS5

    /**
     * 文件夹路径，如 生产/MySQL/Primary
     */
    private String folderPath;

    @TableLogic
    private Integer deleted;

    /**
     * 创建时间
     */
    @TableField(fill = FieldFill.INSERT)
    private LocalDateTime createTime;

    /**
     * 更新时间
     */
    @TableField(fill = FieldFill.INSERT_UPDATE)
    private LocalDateTime updateTime;
}
