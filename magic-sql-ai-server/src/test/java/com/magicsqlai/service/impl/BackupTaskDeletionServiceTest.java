package com.magicsqlai.service.impl;

import com.magicsqlai.common.BusinessException;
import com.magicsqlai.entity.BackupTask;
import com.magicsqlai.mapper.BackupRecordMapper;
import com.magicsqlai.mapper.BackupTaskMapper;
import com.magicsqlai.mapper.DataSourceMapper;
import com.magicsqlai.service.DataSourcePasswordCrypto;
import com.magicsqlai.vo.BackupTaskVO;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;
import org.springframework.test.util.ReflectionTestUtils;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

class BackupTaskDeletionServiceTest {

    private BackupTaskMapper backupTaskMapper;
    private BackupServiceImpl service;

    @BeforeEach
    void setUp() {
        backupTaskMapper = mock(BackupTaskMapper.class);
        service = new BackupServiceImpl(
                mock(BackupRecordMapper.class),
                mock(DataSourceMapper.class),
                mock(DataSourcePasswordCrypto.class));
        ReflectionTestUtils.setField(service, "backupTaskMapper", backupTaskMapper);
    }

    @ParameterizedTest
    @ValueSource(strings = {"COMPLETED", "FAILED", "CANCELED"})
    void deleteTask_deletesEveryTerminalStatus(String status) {
        String taskId = "task-" + status.toLowerCase();
        when(backupTaskMapper.selectById(taskId)).thenReturn(task(taskId, status));

        service.deleteTask(taskId);

        verify(backupTaskMapper).deleteById(taskId);
    }

    @ParameterizedTest
    @ValueSource(strings = {"PENDING", "RUNNING", "CANCELING"})
    void deleteTask_rejectsEveryNonTerminalLifecycleStatus(String status) {
        String taskId = "task-" + status.toLowerCase();
        when(backupTaskMapper.selectById(taskId)).thenReturn(task(taskId, status));

        BusinessException error = assertThrows(BusinessException.class, () -> service.deleteTask(taskId));

        assertEquals(409, error.getCode());
        assertEquals("只能删除已完成、失败或已取消的备份任务", error.getMessage());
        verify(backupTaskMapper, never()).deleteById(taskId);
    }

    @Test
    void deleteTask_returns404WithoutDeletingWhenTaskDoesNotExist() {
        when(backupTaskMapper.selectById("missing-task")).thenReturn(null);

        BusinessException error = assertThrows(
                BusinessException.class,
                () -> service.deleteTask("missing-task"));

        assertEquals(404, error.getCode());
        assertEquals("备份任务不存在: missing-task", error.getMessage());
        verify(backupTaskMapper, never()).deleteById("missing-task");
    }

    @Test
    void getTask_returns404WhenTaskDoesNotExist() {
        when(backupTaskMapper.selectById("missing-task")).thenReturn(null);

        BusinessException error = assertThrows(
                BusinessException.class,
                () -> service.getTask("missing-task"));

        assertEquals(404, error.getCode());
        assertEquals("备份任务不存在: missing-task", error.getMessage());
    }

    @Test
    void getTask_returnsExistingTaskSnapshot() {
        when(backupTaskMapper.selectById("existing-task"))
                .thenReturn(task("existing-task", "COMPLETED"));

        BackupTaskVO result = service.getTask("existing-task");

        assertEquals("existing-task", result.getTaskId());
        assertEquals("COMPLETED", result.getStatus());
    }

    private static BackupTask task(String taskId, String status) {
        BackupTask task = new BackupTask();
        task.setTaskId(taskId);
        task.setStatus(status);
        return task;
    }
}
