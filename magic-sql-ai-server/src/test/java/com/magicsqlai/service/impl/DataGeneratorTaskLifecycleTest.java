package com.magicsqlai.service.impl;

import com.magicsqlai.common.BusinessException;
import com.magicsqlai.dto.DataGeneratorDTO;
import com.magicsqlai.mapper.DataSourceMapper;
import com.magicsqlai.service.DataSourcePasswordCrypto;
import com.magicsqlai.service.MetadataService;
import com.magicsqlai.vo.DataGeneratorTaskVO;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.test.util.ReflectionTestUtils;

import java.time.LocalDateTime;
import java.util.ArrayList;
import java.util.List;
import java.util.Set;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import java.util.concurrent.TimeUnit;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;
import static org.mockito.ArgumentMatchers.anyLong;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;

class DataGeneratorTaskLifecycleTest {

    private DataSourceMapper dataSourceMapper;
    private DataGeneratorServiceImpl service;

    @BeforeEach
    void setUp() {
        dataSourceMapper = mock(DataSourceMapper.class);
        service = new DataGeneratorServiceImpl(
            mock(MetadataService.class),
            dataSourceMapper,
            mock(DataSourcePasswordCrypto.class)
        );
    }

    @AfterEach
    void tearDown() {
        service.shutdown();
    }

    @Test
    void terminalTasksCanBeDeleted() throws Exception {
        when(dataSourceMapper.selectById(anyLong())).thenReturn(null);

        for (String status : Set.of("SUCCESS", "PARTIAL_SUCCESS", "FAILED", "CANCELLED")) {
            DataGeneratorTaskVO task = createAndAwait("FAILED");
            task.setStatus(status);

            service.deleteTask(task.getTaskId());

            BusinessException missing = assertThrows(
                BusinessException.class,
                () -> service.deleteTask(task.getTaskId())
            );
            assertEquals(404, missing.getCode());
        }
    }

    @Test
    void activeTaskDeletionReturns409() throws Exception {
        CountDownLatch started = new CountDownLatch(1);
        CountDownLatch release = blockTaskExecution(started);
        DataGeneratorTaskVO task = service.createTask(request());
        assertTrue(started.await(2, TimeUnit.SECONDS));
        awaitStatus(task.getTaskId(), Set.of("RUNNING"));

        try {
            BusinessException conflict = assertThrows(
                BusinessException.class,
                () -> service.deleteTask(task.getTaskId())
            );
            assertEquals(409, conflict.getCode());
        } finally {
            release.countDown();
        }
    }

    @Test
    void missingTaskDeletionReturns404() {
        BusinessException missing = assertThrows(
            BusinessException.class,
            () -> service.deleteTask("missing")
        );

        assertEquals(404, missing.getCode());
    }

    @Test
    void missingTaskLookupReturns404() {
        BusinessException missing = assertThrows(
            BusinessException.class,
            () -> service.getTask("missing")
        );

        assertEquals(404, missing.getCode());
    }

    @Test
    void cancelledPendingTaskCanBeDeleted() throws Exception {
        CountDownLatch started = new CountDownLatch(2);
        CountDownLatch release = blockTaskExecution(started);
        service.createTask(request());
        service.createTask(request());
        assertTrue(started.await(2, TimeUnit.SECONDS));
        DataGeneratorTaskVO pending = service.createTask(request());
        assertEquals("PENDING", pending.getStatus());

        try {
            DataGeneratorTaskVO cancelled = service.cancelTask(pending.getTaskId());
            assertEquals("CANCELLED", cancelled.getStatus());
            service.deleteTask(pending.getTaskId());
            assertFalse(service.listTasks().stream().anyMatch(task -> task.getTaskId().equals(pending.getTaskId())));
        } finally {
            release.countDown();
        }
    }

    @Test
    void listPrunesTerminalTasksOlderThanTtl() throws Exception {
        when(dataSourceMapper.selectById(anyLong())).thenReturn(null);
        ReflectionTestUtils.setField(service, "taskRetentionHours", 1L);
        DataGeneratorTaskVO expired = createAndAwait("FAILED");
        expired.setFinishTime(LocalDateTime.now().minusHours(2));

        List<DataGeneratorTaskVO> tasks = service.listTasks();

        assertFalse(tasks.stream().anyMatch(task -> task.getTaskId().equals(expired.getTaskId())));
    }

    @Test
    void capEvictsOldestTerminalTaskBeforeCreating() throws Exception {
        when(dataSourceMapper.selectById(anyLong())).thenReturn(null);
        ReflectionTestUtils.setField(service, "maxTasks", 2);
        DataGeneratorTaskVO oldest = createAndAwait("FAILED");
        oldest.setFinishTime(LocalDateTime.now().minusMinutes(2));
        DataGeneratorTaskVO newest = createAndAwait("FAILED");
        newest.setFinishTime(LocalDateTime.now().minusMinutes(1));

        DataGeneratorTaskVO created = service.createTask(request());
        List<DataGeneratorTaskVO> tasks = service.listTasks();

        assertEquals(2, tasks.size());
        assertFalse(tasks.stream().anyMatch(task -> task.getTaskId().equals(oldest.getTaskId())));
        assertTrue(tasks.stream().anyMatch(task -> task.getTaskId().equals(newest.getTaskId())));
        assertTrue(tasks.stream().anyMatch(task -> task.getTaskId().equals(created.getTaskId())));
    }

    @Test
    void capRejectsCreationWhenAllTasksAreActive() throws Exception {
        ReflectionTestUtils.setField(service, "maxTasks", 2);
        CountDownLatch started = new CountDownLatch(2);
        CountDownLatch release = blockTaskExecution(started);
        service.createTask(request());
        service.createTask(request());
        assertTrue(started.await(2, TimeUnit.SECONDS));

        try {
            BusinessException conflict = assertThrows(BusinessException.class, () -> service.createTask(request()));
            assertEquals(409, conflict.getCode());
            assertEquals(2, service.listTasks().size());
        } finally {
            release.countDown();
        }
    }

    @Test
    void concurrentCreationNeverExceedsConfiguredCap() throws Exception {
        int cap = 10;
        int attempts = 40;
        ReflectionTestUtils.setField(service, "maxTasks", cap);
        CountDownLatch workersStarted = new CountDownLatch(2);
        CountDownLatch releaseWorkers = blockTaskExecution(workersStarted);
        ExecutorService callers = Executors.newFixedThreadPool(attempts);
        CountDownLatch startCallers = new CountDownLatch(1);
        List<Future<Integer>> results = new ArrayList<>();
        for (int i = 0; i < attempts; i++) {
            results.add(callers.submit(() -> {
                startCallers.await();
                try {
                    service.createTask(request());
                    return 1;
                } catch (BusinessException e) {
                    assertEquals(409, e.getCode());
                    return 0;
                }
            }));
        }

        startCallers.countDown();
        int created = 0;
        try {
            for (Future<Integer> result : results) {
                created += result.get(5, TimeUnit.SECONDS);
            }
            assertEquals(cap, created);
            assertEquals(cap, service.listTasks().size());
            assertTrue(workersStarted.await(2, TimeUnit.SECONDS));
        } finally {
            releaseWorkers.countDown();
            callers.shutdownNow();
        }
    }

    private CountDownLatch blockTaskExecution(CountDownLatch started) {
        CountDownLatch release = new CountDownLatch(1);
        when(dataSourceMapper.selectById(anyLong())).thenAnswer(invocation -> {
            started.countDown();
            release.await(5, TimeUnit.SECONDS);
            return null;
        });
        return release;
    }

    private DataGeneratorTaskVO createAndAwait(String status) throws Exception {
        DataGeneratorTaskVO task = service.createTask(request());
        return awaitStatus(task.getTaskId(), Set.of(status));
    }

    private DataGeneratorTaskVO awaitStatus(String taskId, Set<String> statuses) throws Exception {
        long deadline = System.nanoTime() + TimeUnit.SECONDS.toNanos(3);
        while (System.nanoTime() < deadline) {
            DataGeneratorTaskVO task = service.listTasks()
                .stream()
                .filter(item -> item.getTaskId().equals(taskId))
                .findFirst()
                .orElseThrow();
            if (statuses.contains(task.getStatus())) {
                return task;
            }
            Thread.sleep(10);
        }
        throw new AssertionError("Task did not reach status " + statuses + ": " + taskId);
    }

    private DataGeneratorDTO request() {
        DataGeneratorDTO dto = new DataGeneratorDTO();
        dto.setDataSourceId(1L);
        dto.setTableName("generator_target");
        dto.setRowCount(1);
        dto.setNullPct(0);
        dto.setRules(List.of());
        return dto;
    }
}
