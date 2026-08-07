package com.magicsqlai.dto.backup;

import lombok.Data;

/**
 * 备份内层 payload 中的 SSH 配置记录：全部字段 + 解密后的凭据。
 */
@Data
public class BackupSshProfileRecord {

    private Long sourceId;

    private String name;

    private String host;

    private Integer port;

    private String username;

    private String authType;

    /** 解密后的明文 SSH 密码 */
    private String password;

    /** 解密后的明文私钥内容 */
    private String privateKey;

    /** 解密后的明文私钥口令 */
    private String passphrase;

    private Integer timeout;
}
