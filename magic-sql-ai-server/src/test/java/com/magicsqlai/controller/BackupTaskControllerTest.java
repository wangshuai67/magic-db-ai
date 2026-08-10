package com.magicsqlai.controller;

import com.magicsqlai.dto.BackupTaskCreateDTO;
import com.magicsqlai.service.BackupService;
import com.magicsqlai.service.ToolUsageRecordService;
import com.magicsqlai.vo.BackupTaskVO;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;

import java.util.List;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

class BackupTaskControllerTest {

    private BackupService backupService;
    private BackupController controller;

    @BeforeEach
    void setUp() {
        backupService = mock(BackupService.class);
        controller = new BackupController(backupService, mock(ToolUsageRecordService.class));
    }

    @Test
    void taskEndpointsDelegateToBackupServiceAndReturnRealTaskSnapshots() {
        BackupTaskCreateDTO request = new BackupTaskCreateDTO();
        request.setDataSourceId(7L);
        request.setDatabaseName("app");
        BackupTaskVO pending = BackupTaskVO.builder()
                .taskId("backup-task-1")
                .taskType("BACKUP")
                .status("PENDING")
                .progress(0)
                .cancelable(true)
                .build();
        BackupTaskVO canceling = BackupTaskVO.builder()
                .taskId("backup-task-1")
                .taskType("BACKUP")
                .status("CANCELING")
                .progress(40)
                .cancelable(false)
                .build();

        when(backupService.createTask(request)).thenReturn(pending);
        when(backupService.getTask("backup-task-1")).thenReturn(pending);
        when(backupService.listTasks(7L, 8)).thenReturn(List.of(pending));
        when(backupService.cancelTask("backup-task-1")).thenReturn(canceling);

        assertEquals("backup-task-1", controller.createTask(request).getData().getTaskId());
        assertEquals("PENDING", controller.getTask("backup-task-1").getData().getStatus());
        assertEquals(List.of(pending), controller.listTasks(7L, 8).getData());
        assertEquals("CANCELING", controller.cancelTask("backup-task-1").getData().getStatus());

        verify(backupService).createTask(request);
        verify(backupService).getTask("backup-task-1");
        verify(backupService).listTasks(7L, 8);
        verify(backupService).cancelTask("backup-task-1");
    }
}