package com.magicsqlai.dto.backup;

import lombok.Data;

import java.util.List;

/**
 * 备份内层 payload（gzip + AES-GCM 加密前的明文 JSON）。
 */
@Data
public class ConnectionBackupPayload {

    public static final String FORMAT = "magicdb-backup-payload";

    private String format = FORMAT;

    private Integer version = 1;

    private String exportedAt;

    private String appVersion;

    private List<BackupDataSourceRecord> dataSources;

    private List<BackupSshProfileRecord> sshProfiles;

    private BackupClientMetadata clientMetadata;
}
