package com.magicsqlai.service.impl;

import com.baomidou.mybatisplus.core.conditions.Wrapper;
import com.magicsqlai.entity.BackupTask;
import com.magicsqlai.mapper.BackupRecordMapper;
import com.magicsqlai.mapper.BackupTaskMapper;
import com.magicsqlai.mapper.DataSourceMapper;
import com.magicsqlai.service.DataSourcePasswordCrypto;
import com.magicsqlai.vo.BackupTaskVO;
import org.junit.jupiter.api.Test;
import org.springframework.test.util.ReflectionTestUtils;

import java.time.LocalDateTime;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import java.util.concurrent.TimeUnit;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertTrue;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

class BackupTaskCancellationRaceTest {

    @Test
    void completedTaskWinsWhenCompletionCommitsAfterCancelReadButBeforeCancelCas() throws Exception {
        BackupTaskMapper taskMapper = mock(BackupTaskMapper.class);
        BackupServiceImpl service = new BackupServiceImpl(
                mock(BackupRecordMapper.class),
                mock(DataSourceMapper.class),
                mock(DataSourcePasswordCrypto.class));
        ReflectionTestUtils.setField(service, "backupTaskMapper", taskMapper);

        BackupTask staleRunning = task("race-completed", "RUNNING", 95);
        BackupTask committedCompletion = task("race-completed", "COMPLETED", 100);
        committedCompletion.setCancelable(0);
        committedCompletion.setFinishedAt(LocalDateTime.now());

        CountDownLatch cancelReachedCas = new CountDownLatch(1);
        CountDownLatch completionCommitted = new CountDownLatch(1);
        when(taskMapper.selectById("race-completed"))
                .thenReturn(staleRunning)
                .thenReturn(committedCompletion);
        when(taskMapper.update(any(BackupTask.class), org.mockito.ArgumentMatchers.<Wrapper<BackupTask>>any()))
                .thenAnswer(invocation -> {
                    cancelReachedCas.countDown();
                    assertTrue(completionCommitted.await(5, TimeUnit.SECONDS));
                    return 0;
                });

        ExecutorService executor = Executors.newSingleThreadExecutor();
        try {
            Future<BackupTaskVO> cancellation = executor.submit(() -> service.cancelTask("race-completed"));
            assertTrue(cancelReachedCas.await(5, TimeUnit.SECONDS));
            completionCommitted.countDown();

            BackupTaskVO result = cancellation.get(5, TimeUnit.SECONDS);
            assertEquals("COMPLETED", result.getStatus());
            assertEquals(100, result.getProgress());
            verify(taskMapper, never()).updateById(any(BackupTask.class));
        } finally {
            executor.shutdownNow();
        }
    }

    private static BackupTask task(String taskId, String status, int progress) {
        BackupTask task = new BackupTask();
        task.setTaskId(taskId);
        task.setTaskType("BACKUP");
        task.setTitle("race test");
        task.setDataSourceId(1L);
        task.setDatabaseName("test");
        task.setStatus(status);
        task.setProgress(progress);
        task.setCurrentStep(status);
        task.setCompletedUnits((long) progress);
        task.setTotalUnits(100L);
        task.setSuccessUnits(0L);
        task.setFailedUnits(0L);
        task.setCancelable(1);
        task.setCreatedAt(LocalDateTime.now());
        task.setUpdatedAt(LocalDateTime.now());
        return task;
    }
}
