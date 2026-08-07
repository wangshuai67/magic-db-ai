package com.magicsqlai.dto;

import lombok.Data;

@Data
public class BackupTaskCreateDTO {

    private String taskType = "BACKUP";

    private Long dataSourceId;

    private String databaseName;

    private Long backupId;

    private String name;

    private String backupType = "full";

    private Boolean includeData = true;

    private Boolean includeStructure = true;

    private Boolean compressed = false;
}