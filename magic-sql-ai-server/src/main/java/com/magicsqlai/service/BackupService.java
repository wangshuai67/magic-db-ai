package com.magicsqlai.service;

import com.magicsqlai.dto.BackupTaskCreateDTO;
import com.magicsqlai.entity.BackupRecord;
import com.magicsqlai.vo.BackupTaskVO;

import java.nio.file.Path;
import java.sql.SQLException;
import java.util.List;

public interface BackupService {

    List<BackupRecord> listBackups(Long dataSourceId);

    BackupRecord createBackup(Long dataSourceId, String databaseName, String name,
                               String backupType, boolean includeData, boolean includeStructure,
                               boolean compressed) throws SQLException;

    BackupTaskVO createTask(BackupTaskCreateDTO request);

    BackupTaskVO getTask(String taskId);

    List<BackupTaskVO> listTasks(Long dataSourceId, int limit);

    BackupTaskVO cancelTask(String taskId);

    void deleteTask(String taskId);

    Path downloadBackup(Long backupId);

    void deleteBackup(Long backupId);
}