package com.magicsqlai.dto.backup;

import lombok.Data;

/**
 * 备份内层 payload 中的数据源记录：全部连接字段 + 解密后的凭据。
 * sourceId 为导出时数据源在原库中的 id，仅供恢复时参考，不保证目标库可用。
 */
@Data
public class BackupDataSourceRecord {

    private Long sourceId;

    private String name;

    private String dbType;

    private String host;

    private Integer port;

    private String databaseName;

    private String environment;

    private String username;

    /** 解密后的明文密码 */
    private String password;

    private String url;

    private String driverClass;

    private String driverKey;

    private String properties;

    private Integer sshEnabled;

    private String sshHost;

    private Integer sshPort;

    private String sshUsername;

    /** 解密后的明文 SSH 密码 */
    private String sshPassword;

    /** 解密后的明文 SSH 私钥 */
    private String sshPrivateKey;

    /** 解密后的明文私钥口令 */
    private String sshPassphrase;

    private Long sshProfileId;

    private String folderPath;
}
