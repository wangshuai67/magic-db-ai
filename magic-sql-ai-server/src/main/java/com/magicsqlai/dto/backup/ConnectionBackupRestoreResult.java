package com.magicsqlai.dto.backup;

import lombok.Data;

import java.util.List;

/**
 * 连接备份恢复结果。
 */
@Data
public class ConnectionBackupRestoreResult {

    private Integer dataSourcesCreated;

    private Integer dataSourcesUpdated;

    private Integer dataSourcesSkipped;

    private Integer sshProfilesCreated;

    private Integer sshProfilesUpdated;

    private Integer sshProfilesSkipped;

    private List<String> messages;
}
