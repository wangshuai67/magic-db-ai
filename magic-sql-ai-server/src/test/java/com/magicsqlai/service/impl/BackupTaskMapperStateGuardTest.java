package com.magicsqlai.service.impl;

import com.magicsqlai.config.BackupTaskSchemaInitializer;
import com.magicsqlai.entity.BackupTask;
import com.magicsqlai.mapper.BackupTaskMapper;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.test.context.ActiveProfiles;

import java.time.LocalDateTime;
import java.util.UUID;

import static org.junit.jupiter.api.Assertions.assertEquals;

@SpringBootTest(properties = "spring.main.lazy-initialization=true")
@ActiveProfiles("test")
class BackupTaskMapperStateGuardTest {

    @Autowired
    private BackupTaskMapper taskMapper;

    @Autowired
    private BackupTaskSchemaInitializer schemaInitializer;

    @Autowired
    private JdbcTemplate jdbcTemplate;

    private String taskId;

    @BeforeEach
    void setUp() {
        schemaInitializer.initialize();
        taskId = "guard-" + UUID.randomUUID();
        taskMapper.insert(task(taskId));
    }

    @AfterEach
    void tearDown() {
        taskMapper.deleteById(taskId);
    }

    @Test
    void staleRunningProgressCannotOverwriteCancelingState() {
        BackupTask staleProgress = taskMapper.selectById(taskId);
        jdbcTemplate.update(
                "UPDATE backup_task SET status = 'CANCELING', cancelable = 0, current_step = 'stopping' WHERE task_id = ?",
                taskId);

        staleProgress.setStatus("RUNNING");
        staleProgress.setProgress(90);
        staleProgress.setCompletedUnits(90L);
        staleProgress.setCurrentStep("late progress");
        staleProgress.setUpdatedAt(LocalDateTime.now());

        assertEquals(0, taskMapper.updateById(staleProgress));
        BackupTask actual = taskMapper.selectById(taskId);
        assertEquals("CANCELING", actual.getStatus());
        assertEquals(0, actual.getCancelable());
        assertEquals("stopping", actual.getCurrentStep());
        assertEquals(10, actual.getProgress());
    }

    private static BackupTask task(String taskId) {
        BackupTask task = new BackupTask();
        LocalDateTime now = LocalDateTime.now();
        task.setTaskId(taskId);
        task.setTaskType("BACKUP");
        task.setTitle("guard test");
        task.setDataSourceId(1L);
        task.setDatabaseName("test");
        task.setStatus("RUNNING");
        task.setProgress(10);
        task.setCurrentStep("running");
        task.setCompletedUnits(10L);
        task.setTotalUnits(100L);
        task.setSuccessUnits(0L);
        task.setFailedUnits(0L);
        task.setCancelable(1);
        task.setCreatedAt(now);
        task.setStartedAt(now);
        task.setUpdatedAt(now);
        return task;
    }
}
