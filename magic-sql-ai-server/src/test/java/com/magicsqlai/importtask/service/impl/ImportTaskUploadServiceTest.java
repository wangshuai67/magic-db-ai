package com.magicsqlai.importtask.service.impl;

import com.baomidou.mybatisplus.core.conditions.query.QueryWrapper;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.magicsqlai.common.BusinessException;
import com.magicsqlai.entity.DataSource;
import com.magicsqlai.importtask.dto.ImportTaskUploadDTO;
import com.magicsqlai.importtask.entity.ImportTaskBatchEntity;
import com.magicsqlai.importtask.entity.ImportTaskEntity;
import com.magicsqlai.importtask.mapper.ImportTaskBatchMapper;
import com.magicsqlai.importtask.mapper.ImportTaskMapper;
import com.magicsqlai.importtask.schema.ImportTaskSchemaInitializer;
import com.magicsqlai.importtask.vo.ImportTaskVO;
import com.magicsqlai.mapper.DataSourceMapper;
import com.magicsqlai.service.SqlExecutorService;
import com.magicsqlai.vo.SqlResultVO;
import org.junit.jupiter.api.Test;
import org.mockito.ArgumentCaptor;
import org.springframework.mock.web.MockMultipartFile;

import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.time.LocalDateTime;
import java.util.ArrayList;
import java.util.List;
import java.util.concurrent.CopyOnWriteArrayList;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicReference;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyInt;
import static org.mockito.ArgumentMatchers.anyLong;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.Mockito.doAnswer;
import static org.mockito.Mockito.doThrow;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

class ImportTaskUploadServiceTest {

    @Test
    void csvParserStreamsQuotedRecordsIntoRequestedBatchSizeAndEscapesSql() throws Exception {
        DataSourceMapper dataSourceMapper = mock(DataSourceMapper.class);
        when(dataSourceMapper.selectById(7L)).thenReturn(dataSource());
        ImportTaskUploadParser parser = new ImportTaskUploadParser(new ObjectMapper(), dataSourceMapper);
        ImportTaskUploadDTO request = validUploadRequest();
        request.setBatchSize(1);
        Path file = Files.createTempFile("import-csv-parser-", ".csv");
        Files.writeString(file, "id,note\n1,\"a,b\"\n2,\"O'Reilly and \"\"quoted\"\"\"\n", StandardCharsets.UTF_8);
        List<com.magicsqlai.importtask.dto.ImportTaskBatchDTO> batches = new ArrayList<>();

        try {
            parser.streamBatches(file, request, () -> false, batches::add);

            assertEquals(2, batches.size());
            assertEquals(List.of(1, 1), batches.stream().map(batch -> batch.getRowCount()).toList());
            assertEquals(List.of(2, 3), batches.stream().map(batch -> batch.getSourceStartRow()).toList());
            assertTrue(batches.get(0).getSql().contains("('1', 'a,b')"));
            assertTrue(batches.get(1).getSql().contains("('2', 'O''Reilly and \"quoted\"')"));
        } finally {
            Files.deleteIfExists(file);
        }
    }

    @Test
    void jsonParserStreamsTopLevelArrayWithUnionHeadersAndTypedEscaping() throws Exception {
        DataSourceMapper dataSourceMapper = mock(DataSourceMapper.class);
        when(dataSourceMapper.selectById(7L)).thenReturn(dataSource());
        ImportTaskUploadParser parser = new ImportTaskUploadParser(new ObjectMapper(), dataSourceMapper);
        ImportTaskUploadDTO request = validUploadRequest();
        request.setImportType("JSON");
        request.setFileName("orders.json");
        request.setBatchSize(1);
        Path file = Files.createTempFile("import-json-parser-", ".json");
        Files.writeString(file,
                "[{\"id\":1,\"name\":\"O'Reilly\",\"meta\":{\"text\":\"a,b\"}},"
                        + "{\"id\":2,\"name\":\"Alice\"}]",
                StandardCharsets.UTF_8);
        List<com.magicsqlai.importtask.dto.ImportTaskBatchDTO> batches = new ArrayList<>();

        try {
            parser.streamBatches(file, request, () -> false, batches::add);

            assertEquals(2, batches.size());
            assertTrue(batches.get(0).getSql().contains("(1, 'O''Reilly', '{\"text\":\"a,b\"}')"));
            assertTrue(batches.get(1).getSql().contains("(2, 'Alice', NULL)"));
        } finally {
            Files.deleteIfExists(file);
        }
    }

    @Test
    @SuppressWarnings({"rawtypes", "unchecked"})
    void listTasksFiltersAndLimitsWithActiveStatusesFirstThenNewest() {
        ImportTaskMapper taskMapper = mock(ImportTaskMapper.class);
        ImportTaskBatchMapper batchMapper = mock(ImportTaskBatchMapper.class);
        ImportTaskServiceImpl service = new ImportTaskServiceImpl(
                taskMapper,
                batchMapper,
                mock(ImportTaskSchemaInitializer.class),
                mock(SqlExecutorService.class),
                mock(ImportTaskUploadParser.class));
        ImportTaskEntity running = task("running-1", 7L, "RUNNING", LocalDateTime.now());
        ImportTaskEntity completed = task("completed-1", 7L, "COMPLETED", LocalDateTime.now().minusMinutes(1));
        when(taskMapper.selectList(any())).thenReturn(List.of(running, completed));

        try {
            List<ImportTaskVO> tasks = service.listTasks(7L, 2);

            assertEquals(List.of("running-1", "completed-1"),
                    tasks.stream().map(ImportTaskVO::getTaskId).toList());
            ArgumentCaptor<QueryWrapper<ImportTaskEntity>> queryCaptor =
                    (ArgumentCaptor) ArgumentCaptor.forClass(QueryWrapper.class);
            verify(taskMapper).selectList(queryCaptor.capture());
            String sql = queryCaptor.getValue().getCustomSqlSegment().toUpperCase();
            assertTrue(sql.contains("DATA_SOURCE_ID"));
            assertTrue(sql.contains("CASE WHEN STATUS IN ('PENDING','RUNNING','CANCELING') THEN 0 ELSE 1 END"));
            assertTrue(sql.contains("CREATED_AT DESC"));
            assertTrue(sql.endsWith("LIMIT 2"));
        } finally {
            service.shutdown();
        }
    }

    @Test
    void listTasksRejectsInvalidFilterAndLimitBeforeQuerying() {
        ImportTaskMapper taskMapper = mock(ImportTaskMapper.class);
        ImportTaskServiceImpl service = new ImportTaskServiceImpl(
                taskMapper,
                mock(ImportTaskBatchMapper.class),
                mock(ImportTaskSchemaInitializer.class),
                mock(SqlExecutorService.class),
                mock(ImportTaskUploadParser.class));
        try {
            assertEquals(400, assertThrows(BusinessException.class,
                    () -> service.listTasks(0L, 20)).getCode());
            assertEquals(400, assertThrows(BusinessException.class,
                    () -> service.listTasks(7L, 0)).getCode());
            assertEquals(400, assertThrows(BusinessException.class,
                    () -> service.listTasks(7L, 101)).getCode());
            verify(taskMapper, never()).selectList(any());
        } finally {
            service.shutdown();
        }
    }

    @Test
    void stagedUploadExistsDuringExecutionAndIsDeletedAtTerminalState() throws Exception {
        ImportTaskMapper taskMapper = mock(ImportTaskMapper.class);
        ImportTaskBatchMapper batchMapper = mock(ImportTaskBatchMapper.class);
        SqlExecutorService sqlExecutorService = mock(SqlExecutorService.class);
        DataSourceMapper dataSourceMapper = mock(DataSourceMapper.class);
        when(dataSourceMapper.selectById(7L)).thenReturn(dataSource());
        ImportTaskUploadParser parser = new ImportTaskUploadParser(new ObjectMapper(), dataSourceMapper);
        ImportTaskServiceImpl service = new ImportTaskServiceImpl(
                taskMapper, batchMapper, mock(ImportTaskSchemaInitializer.class), sqlExecutorService, parser);
        AtomicReference<ImportTaskEntity> storedTask = new AtomicReference<>();
        List<ImportTaskBatchEntity> batches = new CopyOnWriteArrayList<>();
        CountDownLatch sqlStarted = new CountDownLatch(1);
        CountDownLatch releaseSql = new CountDownLatch(1);
        CountDownLatch finished = new CountDownLatch(1);
        when(taskMapper.insert(any(ImportTaskEntity.class))).thenAnswer(invocation -> {
            storedTask.set(invocation.getArgument(0));
            return 1;
        });
        when(taskMapper.selectById(anyString())).thenAnswer(invocation -> storedTask.get());
        when(taskMapper.isCancelRequested(anyString())).thenReturn(false);
        when(taskMapper.markParsed(anyString(), anyInt())).thenAnswer(invocation -> {
            storedTask.get().setTotalUnits(invocation.getArgument(1));
            storedTask.get().setCurrentStep("等待执行");
            return 1;
        });
        when(taskMapper.markRunning(anyString())).thenAnswer(invocation -> {
            storedTask.get().setStatus("RUNNING");
            return 1;
        });
        when(batchMapper.insert(any(ImportTaskBatchEntity.class))).thenAnswer(invocation -> {
            ImportTaskBatchEntity batch = invocation.getArgument(0);
            batch.setId((long) batches.size() + 1);
            batches.add(batch);
            return 1;
        });
        when(batchMapper.selectByTaskId(anyString())).thenAnswer(invocation -> List.copyOf(batches));
        when(batchMapper.markRunning(anyLong())).thenReturn(1);
        when(batchMapper.markCompleted(anyLong(), anyInt())).thenReturn(1);
        when(taskMapper.updateProgress(anyString(), anyInt(), anyString(), anyInt(), anyInt(), anyInt(), anyInt(), anyInt()))
                .thenReturn(1);
        when(taskMapper.finish(anyString(), anyString(), anyString(), anyInt(), anyString(),
                anyInt(), anyInt(), anyInt(), anyInt(), anyInt(), any())).thenAnswer(invocation -> {
            ImportTaskEntity task = storedTask.get();
            if (!invocation.<String>getArgument(1).equals(task.getStatus())) return 0;
            task.setStatus(invocation.getArgument(2));
            task.setProgress(invocation.getArgument(3));
            task.setCurrentStep(invocation.getArgument(4));
            task.setCompletedUnits(invocation.getArgument(5));
            task.setSuccessUnits(invocation.getArgument(6));
            task.setFailedUnits(invocation.getArgument(7));
            task.setSuccessRows(invocation.getArgument(8));
            task.setFailedRows(invocation.getArgument(9));
            task.setCancelable(false);
            finished.countDown();
            return 1;
        });
        SqlResultVO success = new SqlResultVO();
        success.setSuccess(true);
        success.setHasErrors(false);
        success.setUpdateCount(2);
        when(sqlExecutorService.executeImport(any())).thenAnswer(invocation -> {
            sqlStarted.countDown();
            assertTrue(releaseSql.await(3, TimeUnit.SECONDS));
            return success;
        });
        MockMultipartFile file = new MockMultipartFile("file", "orders.csv", "text/csv",
                "id,name\n1,Alice\n2,Bob\n".getBytes(StandardCharsets.UTF_8));

        try {
            ImportTaskVO created = service.uploadTask(file, validUploadRequest());
            Path stagedFile = ImportTaskServiceImpl.stagedUploadPath(created.getTaskId());

            assertTrue(sqlStarted.await(3, TimeUnit.SECONDS), () ->
                    "SQL did not start; taskStatus=" + storedTask.get().getStatus()
                            + ", currentStep=" + storedTask.get().getCurrentStep()
                            + ", parsedBatches=" + batches.size());
            assertTrue(Files.exists(stagedFile));
            releaseSql.countDown();
            assertTrue(finished.await(3, TimeUnit.SECONDS));
            long deadline = System.nanoTime() + TimeUnit.SECONDS.toNanos(3);
            while (Files.exists(stagedFile) && System.nanoTime() < deadline) Thread.sleep(10);
            assertFalse(Files.exists(stagedFile));
            assertEquals("COMPLETED", storedTask.get().getStatus());
            assertEquals(1, batches.size());
        } finally {
            releaseSql.countDown();
            service.shutdown();
        }
    }

    @Test
    void cancelDuringParsingDeletesPartialBatchesAndStagedUpload() throws Exception {
        ImportTaskMapper taskMapper = mock(ImportTaskMapper.class);
        ImportTaskBatchMapper batchMapper = mock(ImportTaskBatchMapper.class);
        ImportTaskUploadParser parser = mock(ImportTaskUploadParser.class);
        ImportTaskServiceImpl service = new ImportTaskServiceImpl(
                taskMapper, batchMapper, mock(ImportTaskSchemaInitializer.class),
                mock(SqlExecutorService.class), parser);
        AtomicReference<ImportTaskEntity> storedTask = new AtomicReference<>();
        CountDownLatch partialBatchPersisted = new CountDownLatch(1);
        CountDownLatch finished = new CountDownLatch(1);
        when(taskMapper.insert(any(ImportTaskEntity.class))).thenAnswer(invocation -> {
            storedTask.set(invocation.getArgument(0));
            return 1;
        });
        when(taskMapper.selectById(anyString())).thenAnswer(invocation -> storedTask.get());
        when(taskMapper.isCancelRequested(anyString())).thenAnswer(invocation ->
                Boolean.TRUE.equals(storedTask.get().getCancelRequested()));
        when(taskMapper.requestCancel(anyString())).thenAnswer(invocation -> {
            storedTask.get().setCancelRequested(true);
            storedTask.get().setStatus("CANCELING");
            return 1;
        });
        when(taskMapper.finish(anyString(), anyString(), anyString(), anyInt(), anyString(),
                anyInt(), anyInt(), anyInt(), anyInt(), anyInt(), any())).thenAnswer(invocation -> {
            storedTask.get().setStatus(invocation.getArgument(2));
            storedTask.get().setCurrentStep(invocation.getArgument(4));
            storedTask.get().setCancelable(false);
            finished.countDown();
            return 1;
        });
        doAnswer(invocation -> {
            @SuppressWarnings("unchecked")
            java.util.function.Consumer<com.magicsqlai.importtask.dto.ImportTaskBatchDTO> consumer =
                    invocation.getArgument(3);
            com.magicsqlai.importtask.dto.ImportTaskBatchDTO batch =
                    new com.magicsqlai.importtask.dto.ImportTaskBatchDTO();
            batch.setIndex(0);
            batch.setSourceStartRow(2);
            batch.setSourceEndRow(2);
            batch.setRowCount(1);
            batch.setSql("INSERT INTO t(id) VALUES (1)");
            consumer.accept(batch);
            partialBatchPersisted.countDown();
            java.util.function.BooleanSupplier canceled = invocation.getArgument(2);
            while (!canceled.getAsBoolean()) Thread.sleep(5);
            return null;
        }).when(parser).streamBatches(any(Path.class), any(), any(), any());
        MockMultipartFile file = new MockMultipartFile("file", "orders.csv", "text/csv",
                "id,name\n1,Alice\n2,Bob\n".getBytes(StandardCharsets.UTF_8));

        try {
            ImportTaskVO created = service.uploadTask(file, validUploadRequest());
            Path stagedFile = ImportTaskServiceImpl.stagedUploadPath(created.getTaskId());
            assertTrue(partialBatchPersisted.await(3, TimeUnit.SECONDS));
            assertTrue(Files.exists(stagedFile));

            service.cancelTask(created.getTaskId());

            assertTrue(finished.await(3, TimeUnit.SECONDS));
            long deadline = System.nanoTime() + TimeUnit.SECONDS.toNanos(3);
            while (Files.exists(stagedFile) && System.nanoTime() < deadline) Thread.sleep(10);
            assertFalse(Files.exists(stagedFile));
            assertEquals("CANCELED", storedTask.get().getStatus());
            verify(batchMapper).deleteByTaskId(created.getTaskId());
        } finally {
            service.shutdown();
        }
    }

    @Test
    void failedParsingDeletesStagedUploadAtFailedTerminalState() throws Exception {
        ImportTaskMapper taskMapper = mock(ImportTaskMapper.class);
        ImportTaskBatchMapper batchMapper = mock(ImportTaskBatchMapper.class);
        ImportTaskUploadParser parser = mock(ImportTaskUploadParser.class);
        ImportTaskServiceImpl service = new ImportTaskServiceImpl(
                taskMapper, batchMapper, mock(ImportTaskSchemaInitializer.class),
                mock(SqlExecutorService.class), parser);
        AtomicReference<ImportTaskEntity> storedTask = new AtomicReference<>();
        CountDownLatch finished = new CountDownLatch(1);
        when(taskMapper.insert(any(ImportTaskEntity.class))).thenAnswer(invocation -> {
            storedTask.set(invocation.getArgument(0));
            return 1;
        });
        when(taskMapper.selectById(anyString())).thenAnswer(invocation -> storedTask.get());
        when(taskMapper.isCancelRequested(anyString())).thenReturn(false);
        when(taskMapper.finish(anyString(), anyString(), anyString(), anyInt(), anyString(),
                anyInt(), anyInt(), anyInt(), anyInt(), anyInt(), any())).thenAnswer(invocation -> {
            storedTask.get().setStatus(invocation.getArgument(2));
            storedTask.get().setCurrentStep(invocation.getArgument(4));
            storedTask.get().setErrorMessage(invocation.getArgument(10));
            storedTask.get().setCancelable(false);
            finished.countDown();
            return 1;
        });
        doThrow(new BusinessException(400, "CSV 文件存在未闭合引号"))
                .when(parser).streamBatches(any(Path.class), any(), any(), any());
        MockMultipartFile file = new MockMultipartFile("file", "orders.csv", "text/csv",
                "id,name\n1,\"broken\n".getBytes(StandardCharsets.UTF_8));

        try {
            ImportTaskVO created = service.uploadTask(file, validUploadRequest());
            Path stagedFile = ImportTaskServiceImpl.stagedUploadPath(created.getTaskId());

            assertTrue(finished.await(3, TimeUnit.SECONDS));
            long deadline = System.nanoTime() + TimeUnit.SECONDS.toNanos(3);
            while (Files.exists(stagedFile) && System.nanoTime() < deadline) Thread.sleep(10);
            assertFalse(Files.exists(stagedFile));
            assertEquals("FAILED", storedTask.get().getStatus());
            assertEquals("解析上传文件失败", storedTask.get().getCurrentStep());
            assertEquals("CSV 文件存在未闭合引号", storedTask.get().getErrorMessage());
            verify(batchMapper).deleteByTaskId(created.getTaskId());
        } finally {
            service.shutdown();
        }
    }

    @Test
    void uploadRejectsEmptyFileBeforeCreatingTask() {
        ImportTaskMapper taskMapper = mock(ImportTaskMapper.class);
        ImportTaskServiceImpl service = new ImportTaskServiceImpl(
                taskMapper,
                mock(ImportTaskBatchMapper.class),
                mock(ImportTaskSchemaInitializer.class),
                mock(SqlExecutorService.class),
                mock(ImportTaskUploadParser.class));
        MockMultipartFile empty = new MockMultipartFile("file", "orders.csv", "text/csv", new byte[0]);

        try {
            BusinessException error = assertThrows(BusinessException.class,
                    () -> service.uploadTask(empty, validUploadRequest()));

            assertEquals(400, error.getCode());
            assertEquals("上传文件不能为空", error.getMessage());
            verify(taskMapper, never()).insert(any(ImportTaskEntity.class));
        } finally {
            service.shutdown();
        }
    }

    private static DataSource dataSource() {
        DataSource dataSource = new DataSource();
        dataSource.setId(7L);
        dataSource.setDbType("H2");
        return dataSource;
    }

    private static ImportTaskUploadDTO validUploadRequest() {
        ImportTaskUploadDTO request = new ImportTaskUploadDTO();
        request.setDataSourceId(7L);
        request.setDatabaseName("demo");
        request.setSchemaName("public");
        request.setTableName("orders");
        request.setFileName("orders.csv");
        request.setImportType("CSV");
        request.setTransactionMode("PER_BATCH_BEST_EFFORT");
        return request;
    }

    private static ImportTaskEntity task(String taskId, Long dataSourceId, String status, LocalDateTime createdAt) {
        ImportTaskEntity task = new ImportTaskEntity();
        task.setTaskId(taskId);
        task.setTaskType("IMPORT");
        task.setTitle("导入 orders.csv");
        task.setDataSourceId(dataSourceId);
        task.setFileName("orders.csv");
        task.setImportType("CSV");
        task.setTransactionMode("PER_BATCH_BEST_EFFORT");
        task.setStatus(status);
        task.setProgress("COMPLETED".equals(status) ? 100 : 25);
        task.setCurrentStep(status);
        task.setCompletedUnits("COMPLETED".equals(status) ? 1 : 0);
        task.setTotalUnits(1);
        task.setSuccessUnits("COMPLETED".equals(status) ? 1 : 0);
        task.setFailedUnits(0);
        task.setSuccessRows("COMPLETED".equals(status) ? 2 : 0);
        task.setFailedRows(0);
        task.setCancelable(!"COMPLETED".equals(status));
        task.setCreatedAt(createdAt);
        task.setUpdatedAt(createdAt);
        return task;
    }
}
