package com.magicsqlai.service.impl;

import com.baomidou.mybatisplus.core.MybatisConfiguration;
import com.baomidou.mybatisplus.core.conditions.query.LambdaQueryWrapper;
import com.baomidou.mybatisplus.core.metadata.TableInfoHelper;
import com.magicsqlai.common.BusinessException;
import com.magicsqlai.config.DriverDownloadTaskSchemaInitializer;
import com.magicsqlai.entity.DriverDescriptor;
import com.magicsqlai.entity.DriverDownloadTask;
import com.magicsqlai.entity.DriverLibrary;
import com.magicsqlai.mapper.DriverDescriptorMapper;
import com.magicsqlai.mapper.DriverDownloadTaskMapper;
import com.magicsqlai.mapper.DriverLibraryMapper;
import com.magicsqlai.service.DriverDownloadTaskProgressListener;
import com.magicsqlai.service.DriverRuntimeService;
import com.magicsqlai.vo.DriverDownloadTaskVO;
import org.apache.ibatis.builder.MapperBuilderAssistant;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.Test;
import org.mockito.ArgumentCaptor;
import org.springframework.test.util.ReflectionTestUtils;

import java.lang.reflect.Method;
import java.time.LocalDateTime;
import java.util.List;
import java.util.concurrent.CancellationException;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.ThreadPoolExecutor;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.concurrent.atomic.AtomicReference;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertNotNull;
import static org.junit.jupiter.api.Assertions.assertNull;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.argThat;
import static org.mockito.Mockito.doAnswer;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.times;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

class DriverDownloadTaskServiceImplTest {

    private DriverDownloadTaskServiceImpl service;

    @AfterEach
    void shutdownExecutor() {
        if (service != null) {
            service.shutdown();
        }
    }

    @Test
    void duplicateRequestsReuseActiveTaskAndCancellationCompletes() throws Exception {
        DriverDownloadTaskMapper taskMapper = mock(DriverDownloadTaskMapper.class);
        DriverDescriptorMapper descriptorMapper = mock(DriverDescriptorMapper.class);
        DriverLibraryMapper libraryMapper = mock(DriverLibraryMapper.class);
        DriverRuntimeService runtimeService = mock(DriverRuntimeService.class);
        AtomicReference<DriverDownloadTask> storedTask = new AtomicReference<>();
        CountDownLatch runtimeStarted = new CountDownLatch(1);

        DriverDescriptor descriptor = descriptor();
        DriverLibrary library = library();
        when(descriptorMapper.selectOne(any())).thenReturn(descriptor);
        when(libraryMapper.selectList(any())).thenReturn(List.of(library));
        stubTaskStore(taskMapper, storedTask);
        doAnswer(invocation -> {
            DriverDownloadTaskProgressListener listener = invocation.getArgument(2);
            runtimeStarted.countDown();
            while (!listener.isCancellationRequested()) {
                try {
                    Thread.sleep(10);
                } catch (InterruptedException e) {
                    Thread.currentThread().interrupt();
                    throw new CancellationException("test cancellation");
                }
            }
            throw new CancellationException("test cancellation");
        }).when(runtimeService).installLibraryForTask(any(), any(), any());

        service = service(taskMapper, descriptorMapper, libraryMapper, runtimeService);

        DriverDownloadTaskVO first = service.createTask("test-driver", 0);
        assertTrue(runtimeStarted.await(2, TimeUnit.SECONDS));
        DriverDownloadTaskVO duplicate = service.createTask("test-driver", 0);

        assertEquals(first.getTaskId(), duplicate.getTaskId());
        assertEquals(first.getTaskId(), taskMapper.selectById(first.getTaskId()).getTaskId());

        DriverDownloadTaskVO canceling = service.cancelTask(first.getTaskId());
        assertTrue(List.of("CANCELING", "CANCELED").contains(canceling.getStatus()));
        awaitStatus(storedTask, "CANCELED");
        assertEquals("CANCELED", storedTask.get().getStatus());
        assertEquals(0, storedTask.get().getCancelable());
        assertNotNull(storedTask.get().getFinishTime());
    }

    @Test
    void completedTaskCannotBeOverwrittenByStaleCancelRequest() throws Exception {
        DriverDownloadTaskMapper taskMapper = mock(DriverDownloadTaskMapper.class);
        DriverDescriptorMapper descriptorMapper = mock(DriverDescriptorMapper.class);
        DriverLibraryMapper libraryMapper = mock(DriverLibraryMapper.class);
        DriverRuntimeService runtimeService = mock(DriverRuntimeService.class);
        AtomicReference<DriverDownloadTask> storedTask = new AtomicReference<>();
        AtomicBoolean captureStaleCancelRead = new AtomicBoolean(false);
        CountDownLatch runtimeStarted = new CountDownLatch(1);
        CountDownLatch cancelReadRunning = new CountDownLatch(1);
        CountDownLatch completionWritten = new CountDownLatch(1);
        CountDownLatch cancelUpdateAttempted = new CountDownLatch(1);

        when(descriptorMapper.selectOne(any())).thenReturn(descriptor());
        when(libraryMapper.selectList(any())).thenReturn(List.of(library()));
        doAnswer(invocation -> {
            DriverDownloadTask inserted = invocation.getArgument(0);
            storedTask.set(copyTask(inserted));
            return 1;
        }).when(taskMapper).insert(any(DriverDownloadTask.class));
        when(taskMapper.selectById(any(String.class))).thenAnswer(invocation -> {
            DriverDownloadTask snapshot = copyTask(storedTask.get());
            if (captureStaleCancelRead.compareAndSet(true, false)) {
                assertEquals("RUNNING", snapshot.getStatus());
                cancelReadRunning.countDown();
            }
            return snapshot;
        });
        doAnswer(invocation -> {
            DriverDownloadTask update = invocation.getArgument(0);
            if ("CANCELING".equals(update.getStatus())) {
                cancelUpdateAttempted.countDown();
                assertTrue(completionWritten.await(2, TimeUnit.SECONDS));
            }
            int rows = applyConditionalUpdate(storedTask, update);
            if (rows == 1 && List.of("COMPLETED", "COMPLETED_WITH_ERRORS").contains(update.getStatus())) {
                completionWritten.countDown();
            }
            return rows;
        }).when(taskMapper).update(any(DriverDownloadTask.class), any());
        doAnswer(invocation -> {
            runtimeStarted.countDown();
            assertTrue(cancelReadRunning.await(2, TimeUnit.SECONDS));
            DriverLibrary installed = library();
            installed.setId(11L);
            return installed;
        }).when(runtimeService).installLibraryForTask(any(), any(), any());

        service = service(taskMapper, descriptorMapper, libraryMapper, runtimeService);
        DriverDownloadTaskVO created = service.createTask("test-driver", 0);
        assertTrue(runtimeStarted.await(2, TimeUnit.SECONDS));

        captureStaleCancelRead.set(true);
        CompletableFuture<DriverDownloadTaskVO> cancelResult = CompletableFuture.supplyAsync(
                () -> service.cancelTask(created.getTaskId()));

        assertTrue(cancelUpdateAttempted.await(2, TimeUnit.SECONDS));
        DriverDownloadTaskVO result = cancelResult.get(3, TimeUnit.SECONDS);

        assertEquals("COMPLETED", result.getStatus());
        assertEquals("COMPLETED", storedTask.get().getStatus());
        assertEquals(0, storedTask.get().getCancelRequested());
        assertNotNull(storedTask.get().getFinishTime());
    }

    @Test
    void cancelDuringRegisteringStageIsRejectedWithoutTouchingStatus() {
        DriverDownloadTaskMapper taskMapper = mock(DriverDownloadTaskMapper.class);
        AtomicReference<DriverDownloadTask> storedTask = new AtomicReference<>();
        DriverDownloadTask registering = new DriverDownloadTask();
        registering.setTaskId("task-registering");
        registering.setDriverKey("test-driver");
        registering.setStatus("RUNNING");
        registering.setCurrentStep("REGISTERING");
        registering.setCancelable(0);
        registering.setCancelRequested(0);
        storedTask.set(registering);
        when(taskMapper.selectById(any(String.class))).thenAnswer(invocation -> copyTask(storedTask.get()));

        service = service(taskMapper, mock(DriverDescriptorMapper.class),
                mock(DriverLibraryMapper.class), mock(DriverRuntimeService.class));

        BusinessException error = assertThrows(BusinessException.class,
                () -> service.cancelTask("task-registering"));

        assertTrue(error.getMessage().contains("当前阶段不可取消"), error.getMessage());
        assertEquals("RUNNING", storedTask.get().getStatus());
        assertEquals("REGISTERING", storedTask.get().getCurrentStep());
        verify(taskMapper, never()).update(any(DriverDownloadTask.class), any());
    }

    @Test
    void repeatedCancelOfCancelingTaskReturnsSameSnapshotWithoutUpdate() {
        DriverDownloadTaskMapper taskMapper = mock(DriverDownloadTaskMapper.class);
        DriverDownloadTask canceling = new DriverDownloadTask();
        canceling.setTaskId("task-canceling");
        canceling.setDriverKey("test-driver");
        canceling.setDriverName("Test Driver");
        canceling.setLibraryIndex(0);
        canceling.setStatus("CANCELING");
        canceling.setCurrentStep("DOWNLOADING");
        canceling.setMessage("正在取消下载并清理临时文件");
        canceling.setCancelable(0);
        canceling.setCancelRequested(1);
        when(taskMapper.selectById("task-canceling")).thenAnswer(invocation -> copyTask(canceling));
        service = service(taskMapper, mock(DriverDescriptorMapper.class),
                mock(DriverLibraryMapper.class), mock(DriverRuntimeService.class));

        DriverDownloadTaskVO first = service.cancelTask("task-canceling");
        DriverDownloadTaskVO repeated = service.cancelTask("task-canceling");

        assertEquals(first, repeated);
        assertEquals("task-canceling", repeated.getTaskId());
        assertEquals("CANCELING", repeated.getStatus());
        assertEquals("DOWNLOADING", repeated.getCurrentStep());
        assertEquals("正在取消下载并清理临时文件", repeated.getMessage());
        assertEquals(false, repeated.getCancelable());
        verify(taskMapper, never()).update(any(DriverDownloadTask.class), any());
    }

    @Test
    void pendingTaskCancelsImmediatelyAndRepeatedCancelStaysCanceled() throws Exception {
        DriverDownloadTaskMapper taskMapper = mock(DriverDownloadTaskMapper.class);
        DriverDescriptorMapper descriptorMapper = mock(DriverDescriptorMapper.class);
        DriverLibraryMapper libraryMapper = mock(DriverLibraryMapper.class);
        DriverRuntimeService runtimeService = mock(DriverRuntimeService.class);
        AtomicReference<DriverDownloadTask> storedTask = new AtomicReference<>();
        when(descriptorMapper.selectOne(any())).thenReturn(descriptor());
        when(libraryMapper.selectList(any())).thenReturn(List.of(library()));
        stubTaskStore(taskMapper, storedTask);

        service = service(taskMapper, descriptorMapper, libraryMapper, runtimeService);

        ThreadPoolExecutor executor = (ThreadPoolExecutor) ReflectionTestUtils.getField(service, "executor");
        CountDownLatch blockingTaskStarted = new CountDownLatch(1);
        CountDownLatch releaseBlockingTask = new CountDownLatch(1);
        executor.submit(() -> {
            blockingTaskStarted.countDown();
            try {
                releaseBlockingTask.await();
            } catch (InterruptedException e) {
                Thread.currentThread().interrupt();
            }
        });
        assertTrue(blockingTaskStarted.await(2, TimeUnit.SECONDS));

        try {
            DriverDownloadTaskVO created = service.createTask("test-driver", 0);
            assertEquals("PENDING", created.getStatus());
            assertNull(created.getProgress());
            assertNull(created.getTotalUnits());
            assertEquals("PENDING", storedTask.get().getStatus());

            DriverDownloadTaskVO canceled = service.cancelTask(created.getTaskId());

            assertEquals("CANCELED", canceled.getStatus());
            assertEquals("CANCELED", storedTask.get().getStatus());
            assertEquals(0, storedTask.get().getCancelable());
            assertNotNull(storedTask.get().getFinishTime());

            DriverDownloadTaskVO repeated = service.cancelTask(created.getTaskId());
            assertEquals("CANCELED", repeated.getStatus());
            assertEquals("CANCELED", storedTask.get().getStatus());
        } finally {
            releaseBlockingTask.countDown();
        }
    }

    @Test
    void warningsDuringInstallCompleteTaskWithErrorsAndExposeWarningMessage() throws Exception {
        DriverDownloadTaskMapper taskMapper = mock(DriverDownloadTaskMapper.class);
        DriverDescriptorMapper descriptorMapper = mock(DriverDescriptorMapper.class);
        DriverLibraryMapper libraryMapper = mock(DriverLibraryMapper.class);
        DriverRuntimeService runtimeService = mock(DriverRuntimeService.class);
        AtomicReference<DriverDownloadTask> storedTask = new AtomicReference<>();
        when(descriptorMapper.selectOne(any())).thenReturn(descriptor());
        when(libraryMapper.selectList(any())).thenReturn(List.of(library()));
        stubTaskStore(taskMapper, storedTask);
        doAnswer(invocation -> {
            DriverDownloadTaskProgressListener listener = invocation.getArgument(2);
            listener.onWarning("可选依赖 optional.jar 下载失败");
            DriverLibrary installed = library();
            installed.setId(11L);
            return installed;
        }).when(runtimeService).installLibraryForTask(any(), any(), any());

        service = service(taskMapper, descriptorMapper, libraryMapper, runtimeService);
        service.createTask("test-driver", 0);
        awaitStatus(storedTask, "COMPLETED_WITH_ERRORS");

        assertEquals("COMPLETED_WITH_ERRORS", storedTask.get().getStatus());
        assertEquals(Integer.valueOf(100), storedTask.get().getProgress());
        assertTrue(storedTask.get().getErrorMessage().contains("可选依赖 optional.jar 下载失败"),
                storedTask.get().getErrorMessage());
        assertTrue(storedTask.get().getMessage().contains("部分可选依赖未能下载"),
                storedTask.get().getMessage());
        assertEquals("test-driver:11", storedTask.get().getResultReference());
        assertEquals(0, storedTask.get().getCancelable());
        assertNotNull(storedTask.get().getFinishTime());
    }

    @Test
    void calculateProgressReturnsNullInsteadOfFakePercentageWhenTotalIsUnknown() throws Exception {
        service = service(mock(DriverDownloadTaskMapper.class), mock(DriverDescriptorMapper.class),
                mock(DriverLibraryMapper.class), mock(DriverRuntimeService.class));
        Method calculateProgress = DriverDownloadTaskServiceImpl.class
                .getDeclaredMethod("calculateProgress", Long.class, Long.class);
        calculateProgress.setAccessible(true);

        assertNull(calculateProgress.invoke(service, new Object[]{null, 100L}));
        assertNull(calculateProgress.invoke(service, 5L, null));
        assertNull(calculateProgress.invoke(service, 5L, 0L));
        assertEquals(0, calculateProgress.invoke(service, 0L, 10L));
        assertEquals(50, calculateProgress.invoke(service, 5L, 10L));
        assertEquals(99, calculateProgress.invoke(service, 200L, 100L));
    }

    @Test
    void initializeMarksInterruptedActiveTasksFailed() {
        DriverDownloadTaskSchemaInitializer schemaInitializer = mock(DriverDownloadTaskSchemaInitializer.class);
        DriverDownloadTaskMapper taskMapper = mock(DriverDownloadTaskMapper.class);
        service = new DriverDownloadTaskServiceImpl(
                schemaInitializer,
                taskMapper,
                mock(DriverDescriptorMapper.class),
                mock(DriverLibraryMapper.class),
                mock(DriverRuntimeService.class));

        service.initialize();

        verify(schemaInitializer).initialize();
        verify(taskMapper).update(argThat((DriverDownloadTask task) ->
                "FAILED".equals(task.getStatus())
                        && "INTERRUPTED".equals(task.getCurrentStep())
                        && Integer.valueOf(0).equals(task.getCancelable())
                        && task.getErrorMessage() != null
                        && task.getErrorMessage().contains("中断")
                        && task.getFinishTime() != null), any());
    }

    @Test
    @SuppressWarnings({"unchecked", "rawtypes"})
    void listTasksSortsActiveFirstThenCreateTimeDescAndAppliesLimitAndDriverKeyFilter() {
        DriverDownloadTaskMapper taskMapper = mock(DriverDownloadTaskMapper.class);
        LocalDateTime base = LocalDateTime.of(2026, 7, 30, 10, 0, 0);
        DriverDownloadTask completedNewest = task("t1", "COMPLETED", base.plusMinutes(5));
        DriverDownloadTask runningOldest = task("t2", "RUNNING", base);
        DriverDownloadTask failedMiddle = task("t3", "FAILED", base.plusMinutes(3));
        DriverDownloadTask cancelingMid = task("t4", "CANCELING", base.plusMinutes(1));
        DriverDownloadTask pendingMid = task("t5", "PENDING", base.plusMinutes(2));
        List<DriverDownloadTask> ordered =
                List.of(pendingMid, cancelingMid, runningOldest, completedNewest, failedMiddle);
        when(taskMapper.selectList(any())).thenReturn(
                ordered, ordered.subList(0, 2), ordered.subList(0, 1), ordered);

        service = service(taskMapper, mock(DriverDescriptorMapper.class),
                mock(DriverLibraryMapper.class), mock(DriverRuntimeService.class));

        List<DriverDownloadTaskVO> all = service.listTasks("test-driver", 20);
        assertEquals(List.of("t5", "t4", "t2", "t1", "t3"),
                all.stream().map(DriverDownloadTaskVO::getTaskId).toList());

        List<DriverDownloadTaskVO> limited = service.listTasks(null, 2);
        assertEquals(List.of("t5", "t4"), limited.stream().map(DriverDownloadTaskVO::getTaskId).toList());

        List<DriverDownloadTaskVO> clampedLow = service.listTasks(null, 0);
        assertEquals(1, clampedLow.size());
        assertEquals("t5", clampedLow.get(0).getTaskId());

        assertEquals(5, service.listTasks(null, 500).size());

        ArgumentCaptor<LambdaQueryWrapper> captor = ArgumentCaptor.forClass(LambdaQueryWrapper.class);
        verify(taskMapper, times(4)).selectList(captor.capture());
        TableInfoHelper.initTableInfo(
                new MapperBuilderAssistant(new MybatisConfiguration(), ""), DriverDownloadTask.class);
        List<String> sqlSegments = captor.getAllValues().stream()
                .map(wrapper -> wrapper.getCustomSqlSegment().toUpperCase())
                .toList();
        assertTrue(sqlSegments.get(0).contains("DRIVER_KEY"));
        assertTrue(sqlSegments.get(0).contains(
                "CASE WHEN STATUS IN ('PENDING','RUNNING','CANCELING') THEN 0 ELSE 1 END"));
        assertTrue(sqlSegments.get(0).contains("CREATE_TIME DESC"));
        assertTrue(sqlSegments.get(0).endsWith("LIMIT 20"));
        assertTrue(sqlSegments.get(1).endsWith("LIMIT 2"));
        assertTrue(sqlSegments.get(2).endsWith("LIMIT 1"));
        assertTrue(sqlSegments.get(3).endsWith("LIMIT 100"));
    }

    private DriverDownloadTaskServiceImpl service(DriverDownloadTaskMapper taskMapper,
                                                   DriverDescriptorMapper descriptorMapper,
                                                   DriverLibraryMapper libraryMapper,
                                                   DriverRuntimeService runtimeService) {
        return new DriverDownloadTaskServiceImpl(
                mock(DriverDownloadTaskSchemaInitializer.class),
                taskMapper,
                descriptorMapper,
                libraryMapper,
                runtimeService);
    }

    private void stubTaskStore(DriverDownloadTaskMapper taskMapper,
                               AtomicReference<DriverDownloadTask> storedTask) {
        doAnswer(invocation -> {
            DriverDownloadTask inserted = invocation.getArgument(0);
            storedTask.set(copyTask(inserted));
            return 1;
        }).when(taskMapper).insert(any(DriverDownloadTask.class));
        when(taskMapper.selectById(any(String.class))).thenAnswer(invocation -> copyTask(storedTask.get()));
        doAnswer(invocation -> applyConditionalUpdate(storedTask, invocation.getArgument(0)))
                .when(taskMapper).update(any(DriverDownloadTask.class), any());
    }

    private int applyConditionalUpdate(AtomicReference<DriverDownloadTask> storedTask,
                                       DriverDownloadTask update) {
        synchronized (storedTask) {
            DriverDownloadTask current = storedTask.get();
            if (current == null || !transitionAllowed(current, update)) {
                return 0;
            }
            applyUpdate(current, update);
            return 1;
        }
    }

    private boolean transitionAllowed(DriverDownloadTask current, DriverDownloadTask update) {
        String next = update.getStatus();
        boolean notCanceled = !Integer.valueOf(1).equals(current.getCancelRequested());
        return switch (next) {
            case "RUNNING" -> List.of("PENDING", "RUNNING").contains(current.getStatus()) && notCanceled;
            case "CANCELING" -> List.of("PENDING", "RUNNING").contains(current.getStatus())
                    && Integer.valueOf(1).equals(current.getCancelable()) && notCanceled;
            case "COMPLETED", "COMPLETED_WITH_ERRORS" -> "RUNNING".equals(current.getStatus()) && notCanceled;
            case "CANCELED" -> List.of("PENDING", "RUNNING", "CANCELING").contains(current.getStatus());
            case "FAILED" -> List.of("PENDING", "RUNNING").contains(current.getStatus()) && notCanceled;
            default -> false;
        };
    }

    private void applyUpdate(DriverDownloadTask current, DriverDownloadTask update) {
        if (update.getStatus() != null) current.setStatus(update.getStatus());
        if (update.getCurrentStep() != null) current.setCurrentStep(update.getCurrentStep());
        if (update.getProgress() != null) current.setProgress(update.getProgress());
        if (update.getCompletedUnits() != null) current.setCompletedUnits(update.getCompletedUnits());
        if (update.getTotalUnits() != null) current.setTotalUnits(update.getTotalUnits());
        if (update.getMessage() != null) current.setMessage(update.getMessage());
        if (update.getErrorMessage() != null) current.setErrorMessage(update.getErrorMessage());
        if (update.getResultReference() != null) current.setResultReference(update.getResultReference());
        if (update.getCancelable() != null) current.setCancelable(update.getCancelable());
        if (update.getCancelRequested() != null) current.setCancelRequested(update.getCancelRequested());
        if (update.getStartTime() != null) current.setStartTime(update.getStartTime());
        if (update.getFinishTime() != null) current.setFinishTime(update.getFinishTime());
        if (update.getUpdateTime() != null) current.setUpdateTime(update.getUpdateTime());
    }

    private DriverDescriptor descriptor() {
        DriverDescriptor descriptor = new DriverDescriptor();
        descriptor.setId(7L);
        descriptor.setDriverKey("test-driver");
        descriptor.setName("Test Driver");
        return descriptor;
    }

    private DriverLibrary library() {
        DriverLibrary library = new DriverLibrary();
        library.setId(11L);
        library.setDriverId(7L);
        library.setName("test-driver.jar");
        library.setStatus("missing");
        library.setMavenCoords("com.example:test-driver:1.0.0");
        return library;
    }

    private DriverDownloadTask task(String taskId, String status, LocalDateTime createTime) {
        DriverDownloadTask task = new DriverDownloadTask();
        task.setTaskId(taskId);
        task.setDriverKey("test-driver");
        task.setDriverName("Test Driver");
        task.setLibraryIndex(0);
        task.setLibraryName("test-driver.jar");
        task.setStatus(status);
        task.setCancelable(0);
        task.setCancelRequested(0);
        task.setCreateTime(createTime);
        task.setUpdateTime(createTime);
        return task;
    }

    private DriverDownloadTask copyTask(DriverDownloadTask source) {
        if (source == null) {
            return null;
        }
        DriverDownloadTask copy = new DriverDownloadTask();
        copy.setTaskId(source.getTaskId());
        copy.setDriverKey(source.getDriverKey());
        copy.setDriverName(source.getDriverName());
        copy.setLibraryId(source.getLibraryId());
        copy.setLibraryIndex(source.getLibraryIndex());
        copy.setLibraryName(source.getLibraryName());
        copy.setStatus(source.getStatus());
        copy.setCurrentStep(source.getCurrentStep());
        copy.setProgress(source.getProgress());
        copy.setCompletedUnits(source.getCompletedUnits());
        copy.setTotalUnits(source.getTotalUnits());
        copy.setMessage(source.getMessage());
        copy.setErrorMessage(source.getErrorMessage());
        copy.setResultReference(source.getResultReference());
        copy.setCancelable(source.getCancelable());
        copy.setCancelRequested(source.getCancelRequested());
        copy.setCreateTime(source.getCreateTime());
        copy.setStartTime(source.getStartTime());
        copy.setFinishTime(source.getFinishTime());
        copy.setUpdateTime(source.getUpdateTime());
        return copy;
    }

    private void awaitStatus(AtomicReference<DriverDownloadTask> task, String status) throws InterruptedException {
        long deadline = System.nanoTime() + TimeUnit.SECONDS.toNanos(3);
        while (System.nanoTime() < deadline) {
            if (task.get() != null && status.equals(task.get().getStatus())) {
                return;
            }
            Thread.sleep(10);
        }
        assertEquals(status, task.get() == null ? null : task.get().getStatus());
    }
}
