package com.magicsqlai.service.impl;

import com.baomidou.mybatisplus.core.MybatisConfiguration;
import com.baomidou.mybatisplus.core.conditions.query.LambdaQueryWrapper;
import com.baomidou.mybatisplus.core.conditions.update.LambdaUpdateWrapper;
import com.baomidou.mybatisplus.core.metadata.TableInfoHelper;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.magicsqlai.common.BusinessException;
import com.magicsqlai.config.DriverDownloadTaskSchemaInitializer;
import com.magicsqlai.driver.registry.ArtifactSet;
import com.magicsqlai.driver.registry.DriverRegistry;
import com.magicsqlai.driver.registry.DriverRegistryService;
import com.magicsqlai.driver.registry.RegistryDriver;
import com.magicsqlai.driver.registry.LockedArtifact;
import com.magicsqlai.dto.DriverDownloadTelemetry;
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
import org.springframework.dao.DuplicateKeyException;
import org.springframework.test.util.ReflectionTestUtils;

import java.io.InputStream;
import java.lang.reflect.Method;
import java.time.LocalDateTime;
import java.util.List;
import java.util.Map;
import java.util.concurrent.CancellationException;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.ThreadPoolExecutor;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.concurrent.atomic.AtomicInteger;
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
    void reservedH2CannotCreateOrRetryDownloadTasks() {
        DriverDownloadTaskMapper taskMapper = mock(DriverDownloadTaskMapper.class);
        DriverDescriptorMapper descriptorMapper = mock(DriverDescriptorMapper.class);
        DriverLibraryMapper libraryMapper = mock(DriverLibraryMapper.class);
        DriverDescriptor h2 = descriptor();
        h2.setDriverKey("h2");
        when(descriptorMapper.selectOne(any())).thenReturn(h2);
        service = service(taskMapper, descriptorMapper, libraryMapper,
                mock(DriverRuntimeService.class));

        BusinessException createError = assertThrows(BusinessException.class,
                () -> service.createTask("H2", 0));
        assertEquals(400, createError.getCode());
        assertTrue(createError.getMessage().contains("H2"));
        verify(libraryMapper, never()).selectList(any());

        DriverDownloadTask previous = task("legacy-h2-task", "FAILED", LocalDateTime.now());
        previous.setDriverKey("h2");
        previous.setRecoverable(1);
        when(taskMapper.selectById(previous.getTaskId())).thenReturn(previous);

        BusinessException retryError = assertThrows(BusinessException.class,
                () -> service.retryTask(previous.getTaskId()));
        assertEquals(400, retryError.getCode());
        assertTrue(retryError.getMessage().contains("H2"));
        verify(libraryMapper, never()).selectList(any());

        DriverDownloadTask nonTerminal = task("legacy-h2-running", "RUNNING", LocalDateTime.now());
        nonTerminal.setDriverKey("h2");
        nonTerminal.setRecoverable(0);
        when(taskMapper.selectById(nonTerminal.getTaskId())).thenReturn(nonTerminal);

        BusinessException nonTerminalError = assertThrows(BusinessException.class,
                () -> service.retryTask(nonTerminal.getTaskId()));
        assertEquals(400, nonTerminalError.getCode());
        assertTrue(nonTerminalError.getMessage().contains("H2"));
    }

    @Test
    void unmanagedCustomDriverReturnsUploadGuidanceBeforeCreatingATask() {
        DriverDownloadTaskMapper taskMapper = mock(DriverDownloadTaskMapper.class);
        DriverDescriptorMapper descriptorMapper = mock(DriverDescriptorMapper.class);
        DriverLibraryMapper libraryMapper = mock(DriverLibraryMapper.class);
        DriverDescriptor manual = descriptor();
        manual.setDriverKey("custom-unmanaged");
        manual.setName("Custom Unmanaged Driver");
        when(descriptorMapper.selectOne(any())).thenReturn(manual);
        service = service(taskMapper, descriptorMapper, libraryMapper,
                mock(DriverRuntimeService.class));

        BusinessException error = assertThrows(BusinessException.class,
                () -> service.createTask("custom-unmanaged", 0));

        assertEquals(400, error.getCode());
        assertTrue(error.getMessage().contains("没有可审核的一键下载包"));
        verify(libraryMapper, never()).selectList(any());
        verify(taskMapper, never()).insert(any(DriverDownloadTask.class));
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
        assertEquals("iotdb:11", storedTask.get().getResultReference());
        assertEquals(0, storedTask.get().getCancelable());
        assertNotNull(storedTask.get().getFinishTime());
    }

    @Test
    void telemetryPersistsRealBytesSourcesHashesVerificationAndSanitizesSecrets() throws Exception {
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
            listener.onTelemetry(new DriverDownloadTelemetry(
                    1_000L,
                    Map.of("org.example:driver:jar:1.0", "expected-hash"),
                    500L,
                    List.of(new DriverDownloadTelemetry.RepositoryAttempt(
                            "custom", "https://user:password@repo.example.com/path?token=secret",
                            "transient", 500L, false,
                            "token=secret from C:\\test-fixture\\alice\\driver.jar")),
                    "https://repo.example.com/private/root.jar?token=secret",
                    Map.of("org.example:driver:jar:1.0", "actual-hash"),
                    DriverDownloadTelemetry.VerificationStatus.PASSED,
                    "Bearer secret-token verified at C:\\test-fixture\\alice\\driver.jar"));
            DriverLibrary installed = library();
            installed.setId(11L);
            return installed;
        }).when(runtimeService).installLibraryForTask(any(), any(), any());

        service = service(taskMapper, descriptorMapper, libraryMapper, runtimeService);
        DriverDownloadTaskVO created = service.createTask("test-driver", 0);
        awaitStatus(storedTask, "COMPLETED");
        DriverDownloadTaskVO completed = service.getTask(created.getTaskId());

        assertEquals(500L, completed.getCompletedUnits());
        assertEquals(1_000L, completed.getTotalUnits());
        assertEquals("https://repo.example.com", completed.getActualSource());
        assertEquals("expected-hash", completed.getExpectedSha256().get("org.example:driver:jar:1.0"));
        assertEquals("actual-hash", completed.getActualSha256().get("org.example:driver:jar:1.0"));
        assertEquals("PASSED", completed.getVerificationStatus());
        assertNotNull(completed.getSpeedBytesPerSecond());
        assertEquals("https://repo.example.com", completed.getSourceAttemptHistory().get(0).get("origin"));
        assertTrue(completed.getSourceAttemptHistory().get(0).get("message").toString().contains("***"));
        assertTrue(!storedTask.get().getSourceAttemptHistory().contains("secret"));
        assertTrue(!storedTask.get().getSourceAttemptHistory().contains("alice"));
    }

    @Test
    void stableMetadataProducesSameInstallKeyAcrossRepeatedTasks() throws Exception {
        DriverDownloadTaskMapper taskMapper = mock(DriverDownloadTaskMapper.class);
        DriverDescriptorMapper descriptorMapper = mock(DriverDescriptorMapper.class);
        DriverLibraryMapper libraryMapper = mock(DriverLibraryMapper.class);
        DriverRuntimeService runtimeService = mock(DriverRuntimeService.class);
        AtomicReference<DriverDownloadTask> storedTask = new AtomicReference<>();
        when(descriptorMapper.selectOne(any())).thenReturn(descriptor());
        when(libraryMapper.selectList(any())).thenReturn(List.of(library()));
        stubTaskStore(taskMapper, storedTask);
        when(runtimeService.installLibraryForTask(any(), any(), any())).thenAnswer(invocation -> library());
        service = service(taskMapper, descriptorMapper, libraryMapper, runtimeService);

        DriverDownloadTaskVO first = service.createTask("test-driver", 0);
        awaitStatus(storedTask, "COMPLETED");
        DriverDownloadTaskVO second = service.createTask("test-driver", 0);

        assertTrue(!first.getTaskId().equals(second.getTaskId()));
        assertEquals(first.getInstallKey(), second.getInstallKey());
        assertEquals(first.getArtifactFingerprint(), second.getArtifactFingerprint());
        assertEquals(64, first.getInstallKey().length());
        assertEquals(64, first.getArtifactFingerprint().length());
        // Derived from the registry: a literal here breaks on every curated-driver addition.
        assertEquals(new DriverRegistryService(new ObjectMapper()).registry().revision(),
                first.getRegistryRevision());
        assertEquals("iotdb-jdbc-2.0.3-jar-with-dependencies", first.getArtifactSetId());
        assertEquals("org.apache.iotdb:iotdb-jdbc:jar:jar-with-dependencies:2.0.3",
                storedTask.get().getRootCoordinates());
        assertNotNull(first.getExpectedSha256());
        assertTrue(!first.getExpectedSha256().isEmpty());
    }

    @Test
    void persistedActiveInstallKeyIsReusedAcrossServiceInstances() throws Exception {
        DriverDownloadTaskMapper taskMapper = mock(DriverDownloadTaskMapper.class);
        DriverDescriptorMapper descriptorMapper = mock(DriverDescriptorMapper.class);
        DriverLibraryMapper libraryMapper = mock(DriverLibraryMapper.class);
        DriverRuntimeService runtimeService = mock(DriverRuntimeService.class);
        AtomicReference<DriverDownloadTask> storedTask = new AtomicReference<>();
        CountDownLatch runtimeStarted = new CountDownLatch(1);
        when(descriptorMapper.selectOne(any())).thenReturn(descriptor());
        when(libraryMapper.selectList(any())).thenReturn(List.of(library()));
        stubTaskStore(taskMapper, storedTask);
        when(taskMapper.selectOne(any())).thenAnswer(invocation -> {
            DriverDownloadTask current = storedTask.get();
            return current != null && List.of("PENDING", "RUNNING", "CANCELING").contains(current.getStatus())
                    ? copyTask(current) : null;
        });
        doAnswer(invocation -> {
            DriverDownloadTaskProgressListener listener = invocation.getArgument(2);
            runtimeStarted.countDown();
            while (!listener.isCancellationRequested()) {
                Thread.sleep(10);
            }
            throw new CancellationException("test cancellation");
        }).when(runtimeService).installLibraryForTask(any(), any(), any());
        service = service(taskMapper, descriptorMapper, libraryMapper, runtimeService);
        DriverDownloadTaskServiceImpl secondService = service(
                taskMapper, descriptorMapper, libraryMapper, runtimeService);

        try {
            DriverDownloadTaskVO first = service.createTask("test-driver", 0);
            assertTrue(runtimeStarted.await(2, TimeUnit.SECONDS));
            DriverDownloadTaskVO concurrent = secondService.createTask("test-driver", 0);

            assertEquals(first.getTaskId(), concurrent.getTaskId());
            assertEquals(first.getInstallKey(), concurrent.getInstallKey());
            verify(taskMapper, times(1)).insert(any(DriverDownloadTask.class));
            service.cancelTask(first.getTaskId());
            awaitStatus(storedTask, "CANCELED");
        } finally {
            secondService.shutdown();
        }
    }

    @Test
    void uniqueInstallKeyConflictReturnsWinningActiveTask() {
        DriverDownloadTaskMapper taskMapper = mock(DriverDownloadTaskMapper.class);
        DriverDescriptorMapper descriptorMapper = mock(DriverDescriptorMapper.class);
        DriverLibraryMapper libraryMapper = mock(DriverLibraryMapper.class);
        DriverDownloadTask winner = task("winner-task", "PENDING", LocalDateTime.now());
        winner.setInstallKey("winning-install-key");
        winner.setActiveInstallKey("winning-install-key");
        when(descriptorMapper.selectOne(any())).thenReturn(descriptor());
        when(libraryMapper.selectList(any())).thenReturn(List.of(library()));
        when(taskMapper.selectOne(any())).thenReturn(null, winner);
        when(taskMapper.insert(any(DriverDownloadTask.class)))
                .thenThrow(new DuplicateKeyException("concurrent active install"));
        service = service(taskMapper, descriptorMapper, libraryMapper, mock(DriverRuntimeService.class));

        DriverDownloadTaskVO result = service.createTask("test-driver", 0);

        assertEquals("winner-task", result.getTaskId());
        assertEquals("winning-install-key", result.getActiveInstallKey());
        verify(taskMapper, times(1)).insert(any(DriverDownloadTask.class));
    }

    @Test
    void recoverableFailureCanRetryWithSameInstallKeyAndLineage() throws Exception {
        DriverDownloadTaskMapper taskMapper = mock(DriverDownloadTaskMapper.class);
        DriverDescriptorMapper descriptorMapper = mock(DriverDescriptorMapper.class);
        DriverLibraryMapper libraryMapper = mock(DriverLibraryMapper.class);
        DriverRuntimeService runtimeService = mock(DriverRuntimeService.class);
        AtomicReference<DriverDownloadTask> storedTask = new AtomicReference<>();
        AtomicInteger attempts = new AtomicInteger();
        when(descriptorMapper.selectOne(any())).thenReturn(descriptor());
        when(libraryMapper.selectList(any())).thenReturn(List.of(library()));
        stubTaskStore(taskMapper, storedTask);
        when(runtimeService.installLibraryForTask(any(), any(), any())).thenAnswer(invocation -> {
            if (attempts.incrementAndGet() == 1) {
                throw new IllegalStateException("resolver unavailable");
            }
            return library();
        });
        service = service(taskMapper, descriptorMapper, libraryMapper, runtimeService);

        DriverDownloadTaskVO failed = service.createTask("test-driver", 0);
        awaitStatus(storedTask, "FAILED");
        DriverDownloadTask failedRecord = copyTask(storedTask.get());
        assertEquals("DEPENDENCY_RESOLUTION_FAILED", failedRecord.getFailureCode());
        assertEquals(1, failedRecord.getRecoverable());

        DriverDownloadTaskVO retried = service.retryTask(failed.getTaskId());
        assertTrue(!failed.getTaskId().equals(retried.getTaskId()));
        assertEquals(failed.getTaskId(), retried.getRetryOfTaskId());
        assertEquals(failed.getInstallKey(), retried.getInstallKey());
        awaitStatus(storedTask, "COMPLETED");
        assertEquals(2, attempts.get());
    }

    @Test
    void unchangedMultiArtifactRetryIgnoresTelemetryMapOrder() throws Exception {
        DriverDownloadTaskMapper taskMapper = mock(DriverDownloadTaskMapper.class);
        DriverDescriptorMapper descriptorMapper = mock(DriverDescriptorMapper.class);
        DriverLibraryMapper libraryMapper = mock(DriverLibraryMapper.class);
        DriverRuntimeService runtimeService = mock(DriverRuntimeService.class);
        AtomicReference<DriverDownloadTask> storedTask = new AtomicReference<>();
        CountDownLatch retryInstallStarted = new CountDownLatch(1);
        DriverRegistryService registry = new DriverRegistryService(new ObjectMapper());
        DriverRegistryService.CuratedSelection selection = registry
                .findCurated("kwdb", "com.kaiwudb:kaiwudb-jdbc:jar::2.0.4")
                .orElseThrow();
        DriverDescriptor descriptor = descriptor();
        descriptor.setDriverKey("kwdb");
        descriptor.setName("KWDB");
        DriverLibrary library = library();
        library.setName("kaiwudb-jdbc");
        library.setMavenCoords("com.kaiwudb:kaiwudb-jdbc:2.0.4");
        DriverDownloadTask previous = retryableTask("kwdb", library, registry);
        previous.setTaskId("kwdb-retry-source");
        previous.setStatus("RUNNING");
        previous.setCurrentStep("RESOLVING");
        previous.setRecoverable(0);
        previous.setCancelable(1);
        previous.setSpeedBytesPerSecond(0L);
        storedTask.set(copyTask(previous));
        Map<String, String> reverseOrderedExpected = new java.util.LinkedHashMap<>();
        selection.artifactSet().artifacts().stream()
                .sorted(java.util.Comparator.comparing(
                        (LockedArtifact artifact) -> artifact.gavec().normalizedKey()).reversed())
                .forEach(artifact -> reverseOrderedExpected.put(
                        artifact.gavec().canonical(), artifact.sha256()));
        assertEquals(6, reverseOrderedExpected.size());

        when(descriptorMapper.selectOne(any())).thenReturn(descriptor);
        when(libraryMapper.selectList(any())).thenReturn(List.of(library));
        stubTaskStore(taskMapper, storedTask);
        when(runtimeService.installLibraryForTask(any(), any(), any())).thenAnswer(invocation -> {
            retryInstallStarted.countDown();
            return library;
        });
        service = service(taskMapper, descriptorMapper, libraryMapper, runtimeService, registry);
        DriverDownloadTelemetry telemetry = mock(DriverDownloadTelemetry.class);
        when(telemetry.repositoryAttempts()).thenReturn(List.of());
        when(telemetry.expectedSha256()).thenReturn(reverseOrderedExpected);
        Method updateTelemetry = DriverDownloadTaskServiceImpl.class
                .getDeclaredMethod("updateTelemetry", DriverDownloadTask.class, DriverDownloadTelemetry.class);
        updateTelemetry.setAccessible(true);

        updateTelemetry.invoke(service, storedTask.get(), telemetry);
        assertEquals(
                new ObjectMapper().readTree(previous.getExpectedSha256()),
                new ObjectMapper().readTree(storedTask.get().getExpectedSha256()));
        storedTask.get().setStatus("FAILED");
        storedTask.get().setRecoverable(1);
        storedTask.get().setCancelable(0);
        String installKey = previous.getInstallKey();

        DriverDownloadTaskVO retried = service.retryTask(previous.getTaskId());

        assertEquals(previous.getTaskId(), retried.getRetryOfTaskId());
        assertEquals(installKey, retried.getInstallKey());
        assertTrue(retryInstallStarted.await(3, TimeUnit.SECONDS));
        verify(taskMapper, times(1)).insert(any(DriverDownloadTask.class));
        verify(runtimeService, times(1)).installLibraryForTask(any(), any(), any());
    }

    @Test
    void registryRevisionBumpKeepsInstallIdentityButRetryStillRejectsAuditMismatch() throws Exception {
        DriverDownloadTask previous = retryableTask();
        DriverRegistryService bumpedRegistry = registryWithIotdb(
                new DriverRegistryService(new ObjectMapper()), 4, null, null);
        DriverDownloadTask bumped = retryableTask("iotdb", library(), bumpedRegistry);

        assertEquals(previous.getInstallKey(), bumped.getInstallKey());
        assertEquals(previous.getArtifactFingerprint(), bumped.getArtifactFingerprint());
        assertTrue(previous.getRegistryRevision() != bumped.getRegistryRevision());
        assertRegistryChangeRejectsRetry(bumpedRegistry);
    }

    @Test
    void retryRejectsWhenArtifactSetChangedWithoutCreatingTask() throws Exception {
        assertRegistryChangeRejectsRetry(registryWithIotdb(
                new DriverRegistryService(new ObjectMapper()), null, "iotdb-jdbc-replacement", null));
    }

    @Test
    void retryRejectsWhenArtifactFingerprintChangedWithoutCreatingTask() throws Exception {
        DriverRegistryService base = new DriverRegistryService(new ObjectMapper());
        LockedArtifact current = base.findCurated("iotdb", library().getMavenCoords())
                .orElseThrow().artifactSet().artifacts().get(0);
        LockedArtifact changed = new LockedArtifact(current.gavec(), current.size() + 1,
                current.sha256(), current.canonicalSource(), current.licenseReview());
        assertRegistryChangeRejectsRetry(registryWithIotdb(base, null, null, changed));
    }

    @Test
    void retryRejectsWhenRootCoordinatesNoLongerResolveWithoutCreatingTask() throws Exception {
        DriverDownloadTask previous = retryableTask();
        DriverDownloadTaskMapper taskMapper = mock(DriverDownloadTaskMapper.class);
        DriverDescriptorMapper descriptorMapper = mock(DriverDescriptorMapper.class);
        DriverLibraryMapper libraryMapper = mock(DriverLibraryMapper.class);
        DriverRuntimeService runtimeService = mock(DriverRuntimeService.class);
        DriverLibrary changedLibrary = library();
        changedLibrary.setMavenCoords("org.apache.iotdb:iotdb-jdbc:2.0.4");
        when(taskMapper.selectById(previous.getTaskId())).thenReturn(previous);
        when(descriptorMapper.selectOne(any())).thenReturn(descriptor());
        when(libraryMapper.selectList(any())).thenReturn(List.of(changedLibrary));
        service = service(taskMapper, descriptorMapper, libraryMapper, runtimeService);

        BusinessException error = assertThrows(BusinessException.class,
                () -> service.retryTask(previous.getTaskId()));

        assertEquals(409, error.getCode());
        assertEquals("REGISTRY_CHANGED", error.getMessage());
        verify(taskMapper, never()).insert(any(DriverDownloadTask.class));
        verify(runtimeService, never()).installLibraryForTask(any(), any(), any());
    }

    @Test
    void retryRejectsIncompletePersistedMetadataWithoutCreatingTask() throws Exception {
        DriverDownloadTask previous = retryableTask();
        previous.setArtifactFingerprint(null);

        DriverDownloadTaskMapper taskMapper = mock(DriverDownloadTaskMapper.class);
        DriverDescriptorMapper descriptorMapper = mock(DriverDescriptorMapper.class);
        DriverLibraryMapper libraryMapper = mock(DriverLibraryMapper.class);
        DriverRuntimeService runtimeService = mock(DriverRuntimeService.class);
        when(taskMapper.selectById(previous.getTaskId())).thenReturn(previous);
        when(descriptorMapper.selectOne(any())).thenReturn(descriptor());
        when(libraryMapper.selectList(any())).thenReturn(List.of(library()));
        service = service(taskMapper, descriptorMapper, libraryMapper, runtimeService);

        BusinessException error = assertThrows(BusinessException.class,
                () -> service.retryTask(previous.getTaskId()));

        assertEquals(409, error.getCode());
        assertEquals("REGISTRY_CHANGED", error.getMessage());
        verify(taskMapper, never()).insert(any(DriverDownloadTask.class));
        verify(runtimeService, never()).installLibraryForTask(any(), any(), any());
    }

    @Test
    void retryRejectsNonTerminalOrNonRecoverableTask() {
        DriverDownloadTaskMapper taskMapper = mock(DriverDownloadTaskMapper.class);
        DriverDownloadTask task = task("not-retryable", "COMPLETED", LocalDateTime.now());
        task.setRecoverable(0);
        when(taskMapper.selectById("not-retryable")).thenReturn(task);
        service = service(taskMapper, mock(DriverDescriptorMapper.class),
                mock(DriverLibraryMapper.class), mock(DriverRuntimeService.class));

        BusinessException completedError = assertThrows(BusinessException.class,
                () -> service.retryTask("not-retryable"));
        assertTrue(completedError.getMessage().contains("不可重试"));

        task.setStatus("RUNNING");
        task.setRecoverable(1);
        BusinessException runningError = assertThrows(BusinessException.class,
                () -> service.retryTask("not-retryable"));
        assertTrue(runningError.getMessage().contains("仅终态"));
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
                mock(DriverRuntimeService.class),
                new DriverRegistryService(new ObjectMapper()),
                new ObjectMapper());

        service.initialize();

        verify(schemaInitializer).initialize();
        ArgumentCaptor<LambdaUpdateWrapper<DriverDownloadTask>> wrapperCaptor =
                ArgumentCaptor.forClass(LambdaUpdateWrapper.class);
        verify(taskMapper).update(argThat((DriverDownloadTask task) ->
                "FAILED".equals(task.getStatus())
                        && "INTERRUPTED".equals(task.getCurrentStep())
                        && "INTERRUPTED".equals(task.getFailureCode())
                        && Integer.valueOf(1).equals(task.getRecoverable())
                        && Integer.valueOf(0).equals(task.getCancelable())
                        && task.getErrorMessage() != null
                        && task.getErrorMessage().contains("中断")
                        && task.getFinishTime() != null), wrapperCaptor.capture());
        TableInfoHelper.initTableInfo(
                new MapperBuilderAssistant(new MybatisConfiguration(), ""), DriverDownloadTask.class);
        assertTrue(wrapperCaptor.getValue().getSqlSet().toUpperCase().contains("ACTIVE_INSTALL_KEY"));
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
        return service(taskMapper, descriptorMapper, libraryMapper, runtimeService,
                new DriverRegistryService(new ObjectMapper()));
    }

    private DriverDownloadTaskServiceImpl service(DriverDownloadTaskMapper taskMapper,
                                                   DriverDescriptorMapper descriptorMapper,
                                                   DriverLibraryMapper libraryMapper,
                                                   DriverRuntimeService runtimeService,
                                                   DriverRegistryService registryService) {
        return new DriverDownloadTaskServiceImpl(
                mock(DriverDownloadTaskSchemaInitializer.class),
                taskMapper,
                descriptorMapper,
                libraryMapper,
                runtimeService,
                registryService,
                new ObjectMapper());
    }

    private void assertRegistryChangeRejectsRetry(DriverRegistryService registry) throws Exception {
        DriverDownloadTask previous = retryableTask();
        DriverDownloadTaskMapper taskMapper = mock(DriverDownloadTaskMapper.class);
        DriverDescriptorMapper descriptorMapper = mock(DriverDescriptorMapper.class);
        DriverLibraryMapper libraryMapper = mock(DriverLibraryMapper.class);
        DriverRuntimeService runtimeService = mock(DriverRuntimeService.class);
        when(taskMapper.selectById(previous.getTaskId())).thenReturn(previous);
        when(descriptorMapper.selectOne(any())).thenReturn(descriptor());
        when(libraryMapper.selectList(any())).thenReturn(List.of(library()));
        service = service(taskMapper, descriptorMapper, libraryMapper, runtimeService, registry);

        BusinessException error = assertThrows(BusinessException.class,
                () -> service.retryTask(previous.getTaskId()));

        assertEquals(409, error.getCode());
        assertEquals("REGISTRY_CHANGED", error.getMessage());
        verify(taskMapper, never()).insert(any(DriverDownloadTask.class));
        verify(runtimeService, never()).installLibraryForTask(any(), any(), any());
    }

    private DriverDownloadTask retryableTask() throws Exception {
        DriverRegistryService registry = new DriverRegistryService(new ObjectMapper());
        return retryableTask("iotdb", library(), registry);
    }

    private DriverDownloadTask retryableTask(String driverKey,
                                             DriverLibrary library,
                                             DriverRegistryService registry) throws Exception {
        DriverDownloadTask task = task("retry-source", "FAILED", LocalDateTime.now());
        task.setDriverKey(driverKey);
        task.setLibraryId(library.getId());
        task.setLibraryIndex(0);
        task.setRecoverable(1);
        DriverRegistryService.CuratedSelection selection = registry
                .findCurated(driverKey, library.getMavenCoords()).orElseThrow();
        ArtifactSet set = selection.artifactSet();
        List<LockedArtifact> artifacts = set.artifacts().stream()
                .sorted(java.util.Comparator.comparing(artifact -> artifact.gavec().normalizedKey()))
                .toList();
        StringBuilder lock = new StringBuilder();
        Map<String, String> expected = new java.util.LinkedHashMap<>();
        for (LockedArtifact artifact : artifacts) {
            String key = artifact.gavec().canonical();
            lock.append(key).append('').append(artifact.size()).append('')
                    .append(artifact.sha256()).append('')
                    .append(artifact.canonicalSource()).append('\n');
            expected.put(key, artifact.sha256());
        }
        String fingerprint = sha256(lock.toString());
        task.setRegistryRevision(registry.registry().revision());
        task.setRootCoordinates(set.root().normalizedKey());
        task.setArtifactSetId(set.id());
        task.setArtifactFingerprint(fingerprint);
        task.setInstallKey(sha256(selection.driver().id() + "\n"
                + set.id() + "\n" + fingerprint));
        task.setExpectedSha256(new ObjectMapper().writeValueAsString(expected));
        return task;
    }

    private String sha256(String value) throws Exception {
        return java.util.HexFormat.of().formatHex(java.security.MessageDigest.getInstance("SHA-256")
                .digest(value.getBytes(java.nio.charset.StandardCharsets.UTF_8)));
    }

    private DriverRegistryService registryWithIotdb(DriverRegistryService base,
                                                     Integer revision,
                                                     String artifactSetId,
                                                     LockedArtifact replacementArtifact) {
        DriverRegistryService registry = mock(DriverRegistryService.class);
        RegistryDriver driver = base.findDriver("iotdb").orElseThrow();
        ArtifactSet current = driver.artifactSets().get(0);
        List<LockedArtifact> artifacts = replacementArtifact == null
                ? current.artifacts()
                : List.of(replacementArtifact);
        ArtifactSet artifactSet = new ArtifactSet(
                artifactSetId == null ? current.id() : artifactSetId,
                current.dependencyClosureComplete(),
                current.root(),
                artifacts);
        RegistryDriver changedDriver = new RegistryDriver(
                driver.id(), driver.displayName(), driver.distribution(), driver.runtimeKind(),
                driver.sampleUrl(), driver.expectedClasses(), driver.driverClass(), driver.dbTypes(),
                driver.aliases(), driver.bundledCoordinates(), List.of(artifactSet));
        DriverRegistry changedRegistry = new DriverRegistry(
                base.registry().schemaVersion(),
                revision == null ? base.registry().revision() : revision,
                base.registry().minimumAppVersion(),
                base.registry().repositories(),
                base.registry().drivers());
        when(registry.registry()).thenReturn(changedRegistry);
        when(registry.findDriver(any())).thenAnswer(invocation ->
                "iotdb".equals(invocation.<String>getArgument(0))
                        ? java.util.Optional.of(changedDriver)
                        : base.findDriver(invocation.getArgument(0)));
        when(registry.findCurated(any(), any())).thenAnswer(invocation -> {
            String key = invocation.getArgument(0);
            String coordinates = invocation.getArgument(1);
            if (!"iotdb".equals(key)) {
                return base.findCurated(key, coordinates);
            }
            try {
                return artifactSet.root().normalizedKey().equals(
                        com.magicsqlai.driver.registry.Gavec.parse(coordinates).normalizedKey())
                        ? java.util.Optional.of(new DriverRegistryService.CuratedSelection(changedDriver, artifactSet))
                        : java.util.Optional.empty();
            } catch (RuntimeException ignored) {
                return java.util.Optional.empty();
            }
        });
        return registry;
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
        if (next == null) {
            return List.of("PENDING", "RUNNING").contains(current.getStatus()) && notCanceled;
        }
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
        if (update.getSourceAttemptHistory() != null) current.setSourceAttemptHistory(update.getSourceAttemptHistory());
        if (update.getActualSource() != null) current.setActualSource(update.getActualSource());
        if (update.getExpectedSha256() != null) current.setExpectedSha256(update.getExpectedSha256());
        if (update.getActualSha256() != null) current.setActualSha256(update.getActualSha256());
        if (update.getVerificationStatus() != null) current.setVerificationStatus(update.getVerificationStatus());
        if (update.getFailureCode() != null) current.setFailureCode(update.getFailureCode());
        if (update.getSpeedBytesPerSecond() != null) current.setSpeedBytesPerSecond(update.getSpeedBytesPerSecond());
        if (update.getRecoverable() != null) current.setRecoverable(update.getRecoverable());
        if (update.getCancelable() != null) current.setCancelable(update.getCancelable());
        if (update.getCancelRequested() != null) current.setCancelRequested(update.getCancelRequested());
        if (update.getStartTime() != null) current.setStartTime(update.getStartTime());
        if (update.getFinishTime() != null) current.setFinishTime(update.getFinishTime());
        if (update.getUpdateTime() != null) current.setUpdateTime(update.getUpdateTime());
    }

    private DriverDescriptor descriptor() {
        DriverDescriptor descriptor = new DriverDescriptor();
        descriptor.setId(7L);
        descriptor.setDriverKey("iotdb");
        descriptor.setName("Apache IoTDB");
        return descriptor;
    }

    private DriverLibrary library() {
        DriverLibrary library = new DriverLibrary();
        library.setId(11L);
        library.setDriverId(7L);
        library.setName("iotdb-jdbc");
        library.setStatus("missing");
        library.setMavenCoords("org.apache.iotdb:iotdb-jdbc:jar:jar-with-dependencies:2.0.3");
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
        copy.setRegistryRevision(source.getRegistryRevision());
        copy.setRootCoordinates(source.getRootCoordinates());
        copy.setArtifactSetId(source.getArtifactSetId());
        copy.setInstallKey(source.getInstallKey());
        copy.setArtifactFingerprint(source.getArtifactFingerprint());
        copy.setActiveInstallKey(source.getActiveInstallKey());
        copy.setSourceAttemptHistory(source.getSourceAttemptHistory());
        copy.setActualSource(source.getActualSource());
        copy.setVerificationStatus(source.getVerificationStatus());
        copy.setExpectedSha256(source.getExpectedSha256());
        copy.setActualSha256(source.getActualSha256());
        copy.setFailureCode(source.getFailureCode());
        copy.setSpeedBytesPerSecond(source.getSpeedBytesPerSecond());
        copy.setRecoverable(source.getRecoverable());
        copy.setRetryOfTaskId(source.getRetryOfTaskId());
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
