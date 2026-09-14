package com.magicsqlai.importtask.service.impl;

import com.magicsqlai.common.BusinessException;
import com.magicsqlai.dto.SqlExecuteDTO;
import com.magicsqlai.importtask.dto.ImportTaskBatchDTO;
import com.magicsqlai.importtask.dto.ImportTaskCreateDTO;
import com.magicsqlai.importtask.entity.ImportTaskBatchEntity;
import com.magicsqlai.importtask.entity.ImportTaskEntity;
import com.magicsqlai.importtask.mapper.ImportTaskBatchMapper;
import com.magicsqlai.importtask.mapper.ImportTaskMapper;
import com.magicsqlai.importtask.schema.ImportTaskSchemaInitializer;
import com.magicsqlai.importtask.vo.ImportTaskVO;
import com.magicsqlai.service.SqlExecutorService;
import com.magicsqlai.vo.SqlResultVO;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.Test;

import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.CopyOnWriteArrayList;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.concurrent.atomic.AtomicLong;
import java.util.concurrent.atomic.AtomicReference;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyInt;
import static org.mockito.ArgumentMatchers.anyLong;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.ArgumentMatchers.argThat;
import static org.mockito.Mockito.doAnswer;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.times;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;
import static org.mockito.Mockito.withSettings;

public class ImportTaskServiceImplTest {
    private StatefulFixture fixture;

    @AfterEach
    void tearDown() {
        if (fixture != null) {
            fixture.service.shutdown();
        }
    }

    @Test
    void startupRecoveryKeepsCancelingTasksOutOfFailedTerminalState() {
        fixture = new StatefulFixture();

        fixture.service.initialize();

        verify(fixture.schemaInitializer).initialize();
        verify(fixture.batchMapper).markInterruptedBatchesFailed();
        verify(fixture.taskMapper).markInterruptedCancelingTasksCanceled();
        verify(fixture.taskMapper).markInterruptedTasksFailed();
    }

    @Test
    void rejectsAmbiguousTransactionModeInsteadOfPretendingToSupportIt() {
        fixture = new StatefulFixture();
        ImportTaskCreateDTO request = validRequest();
        request.setTransactionMode("ALL_OR_NOTHING");

        BusinessException error = assertThrows(BusinessException.class, () -> fixture.service.createTask(request));

        assertEquals(400, error.getCode());
        assertEquals("后台导入仅支持逐批事务尽力执行模式", error.getMessage());
    }

    @Test
    void marksRunningBatchFailedBeforeFailingTaskWhenSqlThrows() throws Exception {
        fixture = new StatefulFixture();
        when(fixture.sqlExecutorService.executeImport(any())).thenThrow(new IllegalStateException("database unavailable"));

        ImportTaskVO created = fixture.service.createTask(validRequest());

        assertTrue(fixture.finished.await(3, TimeUnit.SECONDS));
        verify(fixture.sqlExecutorService).executeImport(any());
        verify(fixture.sqlExecutorService, never()).execute(any());
        verify(fixture.sqlExecutorService).executeImport(argThat(dto -> !Boolean.TRUE.equals(dto.getTransactional())));
        assertEquals("FAILED", fixture.task.get().getStatus());
        assertEquals(1, fixture.task.get().getFailedUnits());
        assertEquals("FAILED", fixture.batch.get().getStatus());
        assertEquals("database unavailable", fixture.batch.get().getErrorMessage());
        assertEquals(1, fixture.batchMapper.selectRetryableFailed(created.getTaskId()).size());
        verify(fixture.batchMapper).markFailed(fixture.batch.get().getId(), "database unavailable");
    }

    @Test
    void marksCanceledRunningBatchFailedSoItCanBeRetried() throws Exception {
        fixture = new StatefulFixture(true);
        CountDownLatch sqlStarted = new CountDownLatch(1);
        CountDownLatch releaseSql = new CountDownLatch(1);
        when(fixture.sqlExecutorService.executeImport(any())).thenAnswer(invocation -> {
            sqlStarted.countDown();
            assertTrue(releaseSql.await(3, TimeUnit.SECONDS));
            throw new IllegalStateException("statement canceled");
        });
        doAnswer(invocation -> {
            assertTrue(invocation.<String>getArgument(0).contains(":batch:0"));
            releaseSql.countDown();
            return null;
        }).when((OptionalSqlCancellation) fixture.sqlExecutorService).cancelExecution(anyString());

        ImportTaskVO created = fixture.service.createTask(validRequest());
        assertTrue(sqlStarted.await(3, TimeUnit.SECONDS));

        fixture.service.cancelTask(created.getTaskId());

        assertTrue(fixture.finished.await(3, TimeUnit.SECONDS));
        assertEquals("CANCELED", fixture.task.get().getStatus());
        assertEquals(1, fixture.task.get().getFailedUnits());
        assertEquals("FAILED", fixture.batch.get().getStatus());
        assertEquals("批次执行已取消，可重试", fixture.batch.get().getErrorMessage());
        assertEquals(1, fixture.batchMapper.selectRetryableFailed(created.getTaskId()).size());
    }

    @Test
    void cancelFallsBackToBatchBoundaryWhenSqlCancellationIsUnavailable() throws Exception {
        fixture = new StatefulFixture();
        CountDownLatch sqlStarted = new CountDownLatch(1);
        CountDownLatch releaseSql = new CountDownLatch(1);
        SqlResultVO success = new SqlResultVO();
        success.setSuccess(true);
        success.setHasErrors(false);
        success.setUpdateCount(10);
        when(fixture.sqlExecutorService.executeImport(any())).thenAnswer(invocation -> {
            sqlStarted.countDown();
            assertTrue(releaseSql.await(3, TimeUnit.SECONDS));
            return success;
        });

        ImportTaskVO created = fixture.service.createTask(validRequest());
        assertTrue(sqlStarted.await(3, TimeUnit.SECONDS));

        fixture.service.cancelTask(created.getTaskId());
        releaseSql.countDown();

        assertTrue(fixture.finished.await(3, TimeUnit.SECONDS));
        assertEquals("CANCELED", fixture.task.get().getStatus());
        assertEquals("FAILED", fixture.batch.get().getStatus());
        assertEquals("批次执行已取消，可重试", fixture.batch.get().getErrorMessage());
    }

    @Test
    void executorRejectionFailsPendingBatchesAndKeepsThemRetryable() {
        fixture = new StatefulFixture();
        fixture.service.shutdown();

        ImportTaskVO task = fixture.service.createTask(validRequest());

        assertEquals("FAILED", task.getStatus());
        assertEquals("后台队列已满", task.getCurrentStep());
        assertEquals(1, task.getFailedUnits());
        assertEquals(10, task.getFailedRows());
        assertEquals("FAILED", fixture.batch.get().getStatus());
        assertEquals("后台导入任务过多，请稍后重试", fixture.batch.get().getErrorMessage());
        assertEquals(1, task.getFailedBatches().size());
        verify(fixture.batchMapper).markPendingFailedByTaskId(task.getTaskId(), "后台导入任务过多，请稍后重试");
    }

    @Test
    void cancellationWinsWhenCommittedBetweenTerminalCalculationAndCasUpdate() throws Exception {
        fixture = new StatefulFixture();
        SqlResultVO success = new SqlResultVO();
        success.setSuccess(true);
        success.setHasErrors(false);
        success.setUpdateCount(10);
        when(fixture.sqlExecutorService.executeImport(any())).thenReturn(success);

        CountDownLatch terminalUpdateEntered = new CountDownLatch(1);
        CountDownLatch allowTerminalUpdate = new CountDownLatch(1);
        fixture.pauseNextNonCanceledFinish(terminalUpdateEntered, allowTerminalUpdate);

        ImportTaskVO created = fixture.service.createTask(validRequest());
        assertTrue(terminalUpdateEntered.await(3, TimeUnit.SECONDS));

        fixture.service.cancelTask(created.getTaskId());
        allowTerminalUpdate.countDown();

        assertTrue(fixture.finished.await(3, TimeUnit.SECONDS));
        assertEquals("CANCELED", fixture.task.get().getStatus());
        assertEquals("已在终态提交前取消", fixture.task.get().getCurrentStep());
        assertTrue(fixture.terminalTransitions.contains("RUNNING->COMPLETED"));
        assertTrue(fixture.terminalTransitions.contains("CANCELING->CANCELED"));
    }

    @Test
    void cancelForwardsCurrentBatchExecutionIdAndStopsBeforeFollowingBatch() throws Exception {
        ImportTaskMapper taskMapper = mock(ImportTaskMapper.class);
        ImportTaskBatchMapper batchMapper = mock(ImportTaskBatchMapper.class);
        SqlExecutorService sqlExecutorService = mock(
                SqlExecutorService.class, withSettings().extraInterfaces(OptionalSqlCancellation.class));
        ImportTaskServiceImpl service = new ImportTaskServiceImpl(
                taskMapper, batchMapper, mock(ImportTaskSchemaInitializer.class),
                sqlExecutorService, mock(ImportTaskUploadParser.class));
        AtomicReference<ImportTaskEntity> task = new AtomicReference<>();
        List<ImportTaskBatchEntity> batches = new CopyOnWriteArrayList<>();
        AtomicBoolean cancelRequested = new AtomicBoolean();
        CountDownLatch sqlStarted = new CountDownLatch(1);
        CountDownLatch releaseSql = new CountDownLatch(1);
        CountDownLatch finished = new CountDownLatch(1);
        when(taskMapper.insert(any(ImportTaskEntity.class))).thenAnswer(invocation -> {
            task.set(invocation.getArgument(0));
            return 1;
        });
        when(taskMapper.selectById(anyString())).thenAnswer(invocation -> task.get());
        when(taskMapper.markRunning(anyString())).thenAnswer(invocation -> {
            task.get().setStatus("RUNNING");
            return 1;
        });
        when(taskMapper.isCancelRequested(anyString())).thenAnswer(invocation -> cancelRequested.get());
        when(taskMapper.requestCancel(anyString())).thenAnswer(invocation -> {
            cancelRequested.set(true);
            task.get().setCancelRequested(true);
            task.get().setStatus("CANCELING");
            return 1;
        });
        when(batchMapper.insert(any(ImportTaskBatchEntity.class))).thenAnswer(invocation -> {
            ImportTaskBatchEntity batch = invocation.getArgument(0);
            batch.setId((long) batches.size() + 1);
            batches.add(batch);
            return 1;
        });
        when(batchMapper.selectByTaskId(anyString())).thenAnswer(invocation -> List.copyOf(batches));
        when(batchMapper.markRunning(anyLong())).thenAnswer(invocation -> {
            batches.stream().filter(batch -> batch.getId().equals(invocation.getArgument(0)))
                    .findFirst().orElseThrow().setStatus("RUNNING");
            return 1;
        });
        when(batchMapper.markFailed(anyLong(), anyString())).thenAnswer(invocation -> {
            ImportTaskBatchEntity batch = batches.stream()
                    .filter(item -> item.getId().equals(invocation.getArgument(0)))
                    .findFirst().orElseThrow();
            batch.setStatus("FAILED");
            batch.setErrorMessage(invocation.getArgument(1));
            return 1;
        });
        when(batchMapper.selectRetryableFailed(anyString())).thenAnswer(invocation -> batches.stream()
                .filter(batch -> "FAILED".equals(batch.getStatus())).toList());
        when(taskMapper.updateProgress(anyString(), anyInt(), anyString(), anyInt(), anyInt(), anyInt(), anyInt(), anyInt()))
                .thenReturn(1);
        when(taskMapper.finish(anyString(), anyString(), anyString(), anyInt(), anyString(),
                anyInt(), anyInt(), anyInt(), anyInt(), anyInt(), any())).thenAnswer(invocation -> {
            ImportTaskEntity current = task.get();
            if (!invocation.<String>getArgument(1).equals(current.getStatus())) return 0;
            current.setStatus(invocation.getArgument(2));
            current.setProgress(invocation.getArgument(3));
            current.setCurrentStep(invocation.getArgument(4));
            current.setCompletedUnits(invocation.getArgument(5));
            current.setSuccessUnits(invocation.getArgument(6));
            current.setFailedUnits(invocation.getArgument(7));
            current.setSuccessRows(invocation.getArgument(8));
            current.setFailedRows(invocation.getArgument(9));
            current.setCancelable(false);
            finished.countDown();
            return 1;
        });
        when(sqlExecutorService.executeImport(any())).thenAnswer(invocation -> {
            sqlStarted.countDown();
            assertTrue(releaseSql.await(3, TimeUnit.SECONDS));
            throw new IllegalStateException("statement canceled");
        });
        doAnswer(invocation -> {
            assertEquals(task.get().getTaskId() + ":batch:0", invocation.getArgument(0));
            releaseSql.countDown();
            return null;
        }).when((OptionalSqlCancellation) sqlExecutorService).cancelExecution(anyString());
        ImportTaskCreateDTO request = validRequest();
        ImportTaskBatchDTO second = new ImportTaskBatchDTO();
        second.setIndex(1);
        second.setSourceStartRow(11);
        second.setSourceEndRow(20);
        second.setRowCount(10);
        second.setSql("INSERT INTO t(id) VALUES (2)");
        request.setBatches(List.of(request.getBatches().get(0), second));

        try {
            ImportTaskVO created = service.createTask(request);
            assertTrue(sqlStarted.await(3, TimeUnit.SECONDS));

            service.cancelTask(created.getTaskId());

            assertTrue(finished.await(3, TimeUnit.SECONDS));
            assertEquals("CANCELED", task.get().getStatus());
            assertEquals("FAILED", batches.get(0).getStatus());
            assertEquals("PENDING", batches.get(1).getStatus());
            verify(sqlExecutorService, times(1)).executeImport(any());
            verify((OptionalSqlCancellation) sqlExecutorService)
                    .cancelExecution(created.getTaskId() + ":batch:0");
        } finally {
            releaseSql.countDown();
            service.shutdown();
        }
    }

    @Test
    void retryFailedBatchesRejectsUnfinishedTask() {
        fixture = new StatefulFixture();
        ImportTaskEntity running = new ImportTaskEntity();
        running.setTaskId("unfinished-task");
        running.setStatus("RUNNING");
        fixture.tasks.put(running.getTaskId(), running);

        BusinessException error = assertThrows(BusinessException.class,
                () -> fixture.service.retryFailedBatches("unfinished-task"));

        assertEquals(409, error.getCode());
        assertEquals("任务尚未结束，不能重试失败批次", error.getMessage());
    }

    @Test
    void retryFailedBatchesRejectsTaskWithoutFailedBatches() {
        fixture = new StatefulFixture();
        ImportTaskEntity completed = new ImportTaskEntity();
        completed.setTaskId("clean-task");
        completed.setStatus("COMPLETED");
        fixture.tasks.put(completed.getTaskId(), completed);

        BusinessException error = assertThrows(BusinessException.class,
                () -> fixture.service.retryFailedBatches("clean-task"));

        assertEquals(409, error.getCode());
        assertEquals("没有可重试的失败批次", error.getMessage());
    }

    @Test
    void retryFailedBatchesSchedulesNewTaskWithFailedBatchesOnly() throws Exception {
        fixture = new StatefulFixture();
        AtomicBoolean failFirstAttempt = new AtomicBoolean(true);
        when(fixture.sqlExecutorService.executeImport(any())).thenAnswer(invocation -> {
            SqlExecuteDTO dto = invocation.getArgument(0);
            SqlResultVO result = new SqlResultVO();
            if (dto.getSql().contains("orders_b") && failFirstAttempt.getAndSet(false)) {
                result.setSuccess(false);
                result.setHasErrors(true);
                result.setMessage("唯一约束冲突");
            } else {
                result.setSuccess(true);
                result.setHasErrors(false);
                result.setUpdateCount(10);
            }
            return result;
        });
        ImportTaskCreateDTO originalRequest = twoBatchRequest();
        originalRequest.setDatabaseName("sales");
        originalRequest.setSchemaName("public");
        originalRequest.setTableName("orders");

        ImportTaskVO original = fixture.service.createTask(originalRequest);
        fixture.awaitFinished(original.getTaskId());
        assertEquals("COMPLETED_WITH_ERRORS", fixture.service.getTask(original.getTaskId()).getStatus());

        ImportTaskVO retry = fixture.service.retryFailedBatches(original.getTaskId());

        assertEquals(original.getTaskId(), retry.getRetryOfTaskId());
        assertEquals("重试导入 orders.csv", retry.getTitle());
        assertEquals(Long.valueOf(1L), retry.getDataSourceId());
        assertEquals("sales", retry.getDatabaseName());
        assertEquals("public", retry.getSchemaName());
        assertEquals("orders", retry.getTableName());
        assertEquals("orders.csv", retry.getFileName());
        assertEquals("CSV", retry.getImportType());
        assertEquals("PER_BATCH_BEST_EFFORT", retry.getTransactionMode());
        assertEquals(Integer.valueOf(1), retry.getTotalUnits());

        fixture.awaitFinished(retry.getTaskId());
        assertEquals("COMPLETED", fixture.service.getTask(retry.getTaskId()).getStatus());
        List<ImportTaskBatchEntity> retryBatches = fixture.batchesByTask.get(retry.getTaskId());
        assertEquals(1, retryBatches.size());
        assertEquals(Integer.valueOf(1), retryBatches.get(0).getBatchIndex());
        assertEquals(Integer.valueOf(20), retryBatches.get(0).getSourceStartRow());
        assertEquals(Integer.valueOf(30), retryBatches.get(0).getSourceEndRow());
        assertTrue(fixture.insertedBatchSql.get(retry.getTaskId()).get(0).contains("orders_b"));
    }

    @Test
    void partialBatchFailureCompletesWithErrorsAndKeepsFirstFailureMessage() throws Exception {
        fixture = new StatefulFixture();
        when(fixture.sqlExecutorService.executeImport(any())).thenAnswer(invocation -> {
            SqlExecuteDTO dto = invocation.getArgument(0);
            SqlResultVO result = new SqlResultVO();
            if (dto.getSql().contains("orders_b")) {
                result.setSuccess(false);
                result.setHasErrors(true);
                result.setMessage("唯一约束冲突");
            } else if (dto.getSql().contains("orders_c")) {
                result.setSuccess(false);
                result.setHasErrors(true);
                result.setMessage("字段长度超限");
            } else {
                result.setSuccess(true);
                result.setHasErrors(false);
                result.setUpdateCount(10);
            }
            return result;
        });

        ImportTaskVO created = fixture.service.createTask(threeBatchRequest());
        fixture.awaitFinished(created.getTaskId());

        ImportTaskVO finished = fixture.service.getTask(created.getTaskId());
        assertEquals("COMPLETED_WITH_ERRORS", finished.getStatus());
        assertEquals(Integer.valueOf(100), finished.getProgress());
        assertEquals("导入完成，部分批次失败", finished.getCurrentStep());
        assertEquals(Integer.valueOf(3), finished.getCompletedUnits());
        assertEquals(Integer.valueOf(1), finished.getSuccessUnits());
        assertEquals(Integer.valueOf(2), finished.getFailedUnits());
        assertEquals(Integer.valueOf(10), finished.getSuccessRows());
        assertEquals(Integer.valueOf(15), finished.getFailedRows());
        assertEquals("唯一约束冲突", finished.getErrorMessage());
        assertEquals(2, finished.getFailedBatches().size());
        assertEquals(Integer.valueOf(1), finished.getFailedBatches().get(0).getIndex());
        assertEquals("唯一约束冲突", finished.getFailedBatches().get(0).getErrorMessage());
        assertEquals(Integer.valueOf(2), finished.getFailedBatches().get(1).getIndex());
        assertEquals("字段长度超限", finished.getFailedBatches().get(1).getErrorMessage());
    }

    @Test
    void validateCreateRequestRejectsEmptyBatchList() {
        fixture = new StatefulFixture();
        ImportTaskCreateDTO request = validRequest();
        request.setBatches(List.of());

        BusinessException error = assertThrows(BusinessException.class, () -> fixture.service.createTask(request));

        assertEquals(400, error.getCode());
        assertEquals("没有可执行的导入批次", error.getMessage());
    }

    @Test
    void validateCreateRequestRejectsDuplicateBatchIndexes() {
        fixture = new StatefulFixture();
        ImportTaskCreateDTO request = twoBatchRequest();
        request.getBatches().get(1).setIndex(0);

        BusinessException error = assertThrows(BusinessException.class, () -> fixture.service.createTask(request));

        assertEquals(400, error.getCode());
        assertEquals("导入批次索引重复", error.getMessage());
    }

    @Test
    void validateCreateRequestRejectsTooManyBatches() {
        fixture = new StatefulFixture();
        List<ImportTaskBatchDTO> batches = new ArrayList<>();
        for (int i = 0; i < 20_001; i++) {
            ImportTaskBatchDTO batch = new ImportTaskBatchDTO();
            batch.setIndex(i);
            batch.setSourceStartRow(i * 10 + 1);
            batch.setSourceEndRow(i * 10 + 10);
            batch.setRowCount(10);
            batch.setSql("INSERT INTO t(id) VALUES (" + i + ")");
            batches.add(batch);
        }
        ImportTaskCreateDTO request = validRequest();
        request.setBatches(batches);

        BusinessException error = assertThrows(BusinessException.class, () -> fixture.service.createTask(request));

        assertEquals(400, error.getCode());
        assertEquals("导入批次数过多，请调大批大小后重试", error.getMessage());
    }

    @Test
    void preludeFailureFailsTaskBeforeAnyBatchRuns() throws Exception {
        fixture = new StatefulFixture();
        when(fixture.sqlExecutorService.executeImport(any())).thenAnswer(invocation -> {
            SqlExecuteDTO dto = invocation.getArgument(0);
            SqlResultVO result = new SqlResultVO();
            if (dto.getSql().contains("staging")) {
                result.setSuccess(false);
                result.setHasErrors(true);
                result.setMessage("staging 表不存在");
            } else {
                result.setSuccess(true);
                result.setHasErrors(false);
                result.setUpdateCount(10);
            }
            return result;
        });
        ImportTaskCreateDTO request = validRequest();
        request.setPreludeSql("DELETE FROM staging");

        ImportTaskVO created = fixture.service.createTask(request);
        fixture.awaitFinished(created.getTaskId());

        ImportTaskEntity task = fixture.tasks.get(created.getTaskId());
        assertEquals("FAILED", task.getStatus());
        assertEquals("准备阶段失败", task.getCurrentStep());
        assertEquals("staging 表不存在", task.getErrorMessage());
        assertEquals("PENDING", fixture.batch.get().getStatus());
        verify(fixture.batchMapper, never()).markRunning(anyLong());
    }

    private static ImportTaskCreateDTO validRequest() {
        ImportTaskBatchDTO batch = new ImportTaskBatchDTO();
        batch.setIndex(0);
        batch.setSourceStartRow(1);
        batch.setSourceEndRow(10);
        batch.setRowCount(10);
        batch.setSql("INSERT INTO t(id) VALUES (1)");

        ImportTaskCreateDTO request = new ImportTaskCreateDTO();
        request.setDataSourceId(1L);
        request.setFileName("orders.csv");
        request.setImportType("CSV");
        request.setTransactionMode("PER_BATCH_BEST_EFFORT");
        request.setBatches(List.of(batch));
        return request;
    }

    private static ImportTaskCreateDTO twoBatchRequest() {
        ImportTaskBatchDTO first = new ImportTaskBatchDTO();
        first.setIndex(0);
        first.setSourceStartRow(1);
        first.setSourceEndRow(10);
        first.setRowCount(10);
        first.setSql("INSERT INTO orders_a(id) VALUES (1)");

        ImportTaskBatchDTO second = new ImportTaskBatchDTO();
        second.setIndex(1);
        second.setSourceStartRow(20);
        second.setSourceEndRow(30);
        second.setRowCount(10);
        second.setSql("INSERT INTO orders_b(id) VALUES (2)");

        ImportTaskCreateDTO request = validRequest();
        request.setBatches(List.of(first, second));
        return request;
    }

    private static ImportTaskCreateDTO threeBatchRequest() {
        ImportTaskCreateDTO request = twoBatchRequest();
        ImportTaskBatchDTO third = new ImportTaskBatchDTO();
        third.setIndex(2);
        third.setSourceStartRow(31);
        third.setSourceEndRow(35);
        third.setRowCount(5);
        third.setSql("INSERT INTO orders_c(id) VALUES (3)");
        request.setBatches(List.of(request.getBatches().get(0), request.getBatches().get(1), third));
        return request;
    }

    /** 测试可选能力，确保导入任务不强依赖尚在演进中的 SQL 执行接口。 */
    public interface OptionalSqlCancellation {
        Object cancelExecution(String executionId);
    }

    private static final class StatefulFixture {
        private final ImportTaskMapper taskMapper = mock(ImportTaskMapper.class);
        private final ImportTaskBatchMapper batchMapper = mock(ImportTaskBatchMapper.class);
        private final ImportTaskSchemaInitializer schemaInitializer = mock(ImportTaskSchemaInitializer.class);
        private final SqlExecutorService sqlExecutorService;
        private final ImportTaskUploadParser uploadParser = mock(ImportTaskUploadParser.class);
        private final ImportTaskServiceImpl service;
        private final AtomicReference<ImportTaskEntity> task = new AtomicReference<>();
        private final AtomicReference<ImportTaskBatchEntity> batch = new AtomicReference<>();
        private final Map<String, ImportTaskEntity> tasks = new ConcurrentHashMap<>();
        private final Map<Long, ImportTaskBatchEntity> batchesById = new ConcurrentHashMap<>();
        private final Map<String, List<ImportTaskBatchEntity>> batchesByTask = new ConcurrentHashMap<>();
        private final Map<String, List<String>> insertedBatchSql = new ConcurrentHashMap<>();
        private final Map<String, CountDownLatch> taskFinished = new ConcurrentHashMap<>();
        private final AtomicLong batchIdSequence = new AtomicLong();
        private final AtomicBoolean cancelRequested = new AtomicBoolean();
        private final CountDownLatch finished = new CountDownLatch(1);
        private final List<String> terminalTransitions = new CopyOnWriteArrayList<>();
        private final AtomicBoolean pauseNonCanceledFinish = new AtomicBoolean();
        private volatile CountDownLatch terminalFinishEntered;
        private volatile CountDownLatch allowTerminalFinish;

        private StatefulFixture() {
            this(false);
        }

        private StatefulFixture(boolean supportsSqlCancellation) {
            sqlExecutorService = supportsSqlCancellation
                    ? mock(SqlExecutorService.class, withSettings().extraInterfaces(OptionalSqlCancellation.class))
                    : mock(SqlExecutorService.class);
            service = new ImportTaskServiceImpl(taskMapper, batchMapper, schemaInitializer, sqlExecutorService, uploadParser);
            when(taskMapper.insert(any(ImportTaskEntity.class))).thenAnswer(invocation -> {
                ImportTaskEntity inserted = invocation.getArgument(0);
                tasks.put(inserted.getTaskId(), inserted);
                task.compareAndSet(null, inserted);
                return 1;
            });
            when(batchMapper.insert(any(ImportTaskBatchEntity.class))).thenAnswer(invocation -> {
                ImportTaskBatchEntity inserted = invocation.getArgument(0);
                inserted.setId(batchIdSequence.incrementAndGet());
                batchesById.put(inserted.getId(), inserted);
                batchesByTask.computeIfAbsent(inserted.getTaskId(), key -> new CopyOnWriteArrayList<>()).add(inserted);
                insertedBatchSql.computeIfAbsent(inserted.getTaskId(), key -> new CopyOnWriteArrayList<>())
                        .add(inserted.getSqlText());
                batch.compareAndSet(null, inserted);
                return 1;
            });
            when(taskMapper.selectById(anyString())).thenAnswer(invocation -> tasks.get(invocation.getArgument(0)));
            when(taskMapper.markRunning(anyString())).thenAnswer(invocation -> {
                if (cancelRequested.get()) return 0;
                ImportTaskEntity current = tasks.get(invocation.getArgument(0));
                current.setStatus("RUNNING");
                current.setCurrentStep("准备执行");
                return 1;
            });
            when(taskMapper.isCancelRequested(anyString())).thenAnswer(invocation -> cancelRequested.get());
            when(taskMapper.requestCancel(anyString())).thenAnswer(invocation -> {
                cancelRequested.set(true);
                ImportTaskEntity current = tasks.get(invocation.getArgument(0));
                current.setCancelRequested(true);
                current.setStatus("CANCELING");
                current.setCurrentStep("正在安全停止");
                return 1;
            });
            when(batchMapper.selectByTaskId(anyString())).thenAnswer(invocation ->
                    List.copyOf(batchesByTask.getOrDefault(invocation.getArgument(0), List.of())));
            when(batchMapper.selectRetryableFailed(anyString())).thenAnswer(invocation ->
                    batchesByTask.getOrDefault(invocation.getArgument(0), List.of()).stream()
                            .filter(item -> "FAILED".equals(item.getStatus()))
                            .filter(item -> item.getSqlText() != null)
                            .toList());
            when(batchMapper.markRunning(anyLong())).thenAnswer(invocation -> {
                batchesById.get(invocation.getArgument(0)).setStatus("RUNNING");
                return 1;
            });
            when(batchMapper.markCompleted(anyLong(), anyInt())).thenAnswer(invocation -> {
                ImportTaskBatchEntity current = batchesById.get(invocation.getArgument(0));
                current.setStatus("COMPLETED");
                current.setAffectedRows(invocation.getArgument(1));
                current.setSqlText(null);
                return 1;
            });
            when(batchMapper.markFailed(anyLong(), anyString())).thenAnswer(invocation -> {
                ImportTaskBatchEntity current = batchesById.get(invocation.getArgument(0));
                current.setStatus("FAILED");
                current.setAffectedRows(0);
                current.setErrorMessage(invocation.getArgument(1));
                return 1;
            });
            when(batchMapper.markPendingFailedByTaskId(anyString(), anyString())).thenAnswer(invocation -> {
                int marked = 0;
                for (ImportTaskBatchEntity current
                        : batchesByTask.getOrDefault(invocation.getArgument(0), List.of())) {
                    if ("PENDING".equals(current.getStatus())) {
                        current.setStatus("FAILED");
                        current.setAffectedRows(0);
                        current.setErrorMessage(invocation.getArgument(1));
                        marked++;
                    }
                }
                return marked;
            });
            when(taskMapper.updateProgress(anyString(), anyInt(), anyString(), anyInt(), anyInt(), anyInt(), anyInt(), anyInt()))
                    .thenAnswer(invocation -> {
                        ImportTaskEntity current = tasks.get(invocation.getArgument(0));
                        current.setProgress(invocation.getArgument(1));
                        current.setCurrentStep(invocation.getArgument(2));
                        current.setCompletedUnits(invocation.getArgument(3));
                        current.setSuccessUnits(invocation.getArgument(4));
                        current.setFailedUnits(invocation.getArgument(5));
                        current.setSuccessRows(invocation.getArgument(6));
                        current.setFailedRows(invocation.getArgument(7));
                        return 1;
                    });
            when(taskMapper.finish(anyString(), anyString(), anyString(), anyInt(), anyString(),
                    anyInt(), anyInt(), anyInt(), anyInt(), anyInt(), any()))
                    .thenAnswer(invocation -> {
                        String taskId = invocation.getArgument(0);
                        String expectedStatus = invocation.getArgument(1);
                        String targetStatus = invocation.getArgument(2);
                        terminalTransitions.add(expectedStatus + "->" + targetStatus);
                        if (!"CANCELED".equals(targetStatus) && pauseNonCanceledFinish.compareAndSet(true, false)) {
                            terminalFinishEntered.countDown();
                            assertTrue(allowTerminalFinish.await(3, TimeUnit.SECONDS));
                        }
                        ImportTaskEntity current = tasks.get(taskId);
                        if (!expectedStatus.equals(current.getStatus())) {
                            return 0;
                        }
                        current.setStatus(targetStatus);
                        current.setProgress(invocation.getArgument(3));
                        current.setCurrentStep(invocation.getArgument(4));
                        current.setCompletedUnits(invocation.getArgument(5));
                        current.setSuccessUnits(invocation.getArgument(6));
                        current.setFailedUnits(invocation.getArgument(7));
                        current.setSuccessRows(invocation.getArgument(8));
                        current.setFailedRows(invocation.getArgument(9));
                        current.setErrorMessage(invocation.getArgument(10));
                        current.setCancelable(false);
                        finished.countDown();
                        taskFinished.computeIfAbsent(taskId, key -> new CountDownLatch(1)).countDown();
                        return 1;
                    });
        }

        private void pauseNextNonCanceledFinish(CountDownLatch entered, CountDownLatch release) {
            terminalFinishEntered = entered;
            allowTerminalFinish = release;
            pauseNonCanceledFinish.set(true);
        }

        private void awaitFinished(String taskId) throws InterruptedException {
            assertTrue(taskFinished.computeIfAbsent(taskId, key -> new CountDownLatch(1))
                    .await(3, TimeUnit.SECONDS), "任务未在预期时间内结束: " + taskId);
        }
    }
}
