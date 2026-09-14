package com.magicsqlai.importtask.service.impl;

import com.baomidou.mybatisplus.core.conditions.query.QueryWrapper;
import com.magicsqlai.common.BusinessException;
import com.magicsqlai.dto.SqlExecuteDTO;
import com.magicsqlai.importtask.dto.ImportTaskBatchDTO;
import com.magicsqlai.importtask.dto.ImportTaskCreateDTO;
import com.magicsqlai.importtask.dto.ImportTaskUploadDTO;
import com.magicsqlai.importtask.entity.ImportTaskBatchEntity;
import com.magicsqlai.importtask.entity.ImportTaskEntity;
import com.magicsqlai.importtask.mapper.ImportTaskBatchMapper;
import com.magicsqlai.importtask.mapper.ImportTaskMapper;
import com.magicsqlai.importtask.schema.ImportTaskSchemaInitializer;
import com.magicsqlai.importtask.service.ImportTaskService;
import com.magicsqlai.importtask.vo.ImportTaskBatchVO;
import com.magicsqlai.importtask.vo.ImportTaskVO;
import com.magicsqlai.service.SqlExecutorService;
import com.magicsqlai.vo.SqlBatchItemVO;
import com.magicsqlai.vo.SqlResultVO;
import jakarta.annotation.PostConstruct;
import jakarta.annotation.PreDestroy;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.stereotype.Service;
import org.springframework.web.multipart.MultipartFile;

import java.io.IOException;
import java.io.InputStream;
import java.nio.file.DirectoryStream;
import java.nio.file.Files;
import java.nio.file.Path;
import java.time.LocalDateTime;
import java.util.List;
import java.util.Locale;
import java.util.UUID;
import java.util.concurrent.ArrayBlockingQueue;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.RejectedExecutionException;
import java.util.concurrent.ThreadFactory;
import java.util.concurrent.ThreadPoolExecutor;
import java.util.concurrent.TimeUnit;
import java.util.stream.Collectors;

@Slf4j
@Service
@RequiredArgsConstructor
public class ImportTaskServiceImpl implements ImportTaskService {
    private static final String TRANSACTION_MODE = "PER_BATCH_BEST_EFFORT";
    private static final int MAX_BATCHES = 20_000;
    private static final int MAX_ERROR_LENGTH = 2_000;
    private static final Path UPLOAD_TEMP_DIRECTORY = Path.of(
            System.getProperty("java.io.tmpdir"), "magicdb-import-upload");

    private final ImportTaskMapper taskMapper;
    private final ImportTaskBatchMapper batchMapper;
    private final ImportTaskSchemaInitializer schemaInitializer;
    private final SqlExecutorService sqlExecutorService;
    private final ImportTaskUploadParser uploadParser;

    private final ConcurrentHashMap<String, String> activeExecutionIds = new ConcurrentHashMap<>();
    private final ThreadPoolExecutor executor = new ThreadPoolExecutor(
            1,
            2,
            30L,
            TimeUnit.SECONDS,
            new ArrayBlockingQueue<>(24),
            new ImportTaskThreadFactory(),
            new ThreadPoolExecutor.AbortPolicy()
    );

    @PostConstruct
    public void initialize() {
        schemaInitializer.initialize();
        batchMapper.markInterruptedBatchesFailed();
        taskMapper.markInterruptedCancelingTasksCanceled();
        int interrupted = taskMapper.markInterruptedTasksFailed();
        cleanupOrphanedUploads();
        if (interrupted > 0) {
            log.warn("[import-task] marked {} interrupted tasks as failed", interrupted);
        }
    }

    @PreDestroy
    public void shutdown() {
        executor.shutdownNow();
    }

    @Override
    public ImportTaskVO createTask(ImportTaskCreateDTO request) {
        validateCreateRequest(request);
        return createAndSchedule(request, null);
    }

    @Override
    public ImportTaskVO uploadTask(MultipartFile file, ImportTaskUploadDTO request) {
        validateUploadRequest(file, request);
        String taskId = UUID.randomUUID().toString().replace("-", "");
        Path stagedFile = stageUpload(taskId, file);
        LocalDateTime now = LocalDateTime.now();
        ImportTaskEntity task = new ImportTaskEntity();
        task.setTaskId(taskId);
        task.setTaskType("IMPORT");
        task.setTitle("导入 " + request.getFileName().trim());
        task.setDataSourceId(request.getDataSourceId());
        task.setDatabaseName(blankToNull(request.getDatabaseName()));
        task.setSchemaName(blankToNull(request.getSchemaName()));
        task.setTableName(request.getTableName().trim());
        task.setFileName(request.getFileName().trim());
        task.setImportType(request.getImportType().trim().toUpperCase(Locale.ROOT));
        task.setTransactionMode(TRANSACTION_MODE);
        task.setPreludeSql(blankToNull(request.getPreludeSql()));
        task.setStatus("PENDING");
        task.setProgress(0);
        task.setCurrentStep("正在解析上传文件");
        task.setCompletedUnits(0);
        task.setTotalUnits(0);
        task.setSuccessUnits(0);
        task.setFailedUnits(0);
        task.setSuccessRows(0);
        task.setFailedRows(0);
        task.setCancelRequested(false);
        task.setCancelable(true);
        task.setCreatedAt(now);
        task.setUpdatedAt(now);

        try {
            taskMapper.insert(task);
        } catch (RuntimeException persistError) {
            deleteStagedUpload(stagedFile);
            throw persistError;
        }
        scheduleUploadedTask(taskId, stagedFile, request);
        return getTask(taskId);
    }

    @Override
    public List<ImportTaskVO> listTasks(Long dataSourceId, Integer limit) {
        int resolvedLimit = limit == null ? 20 : limit;
        if (dataSourceId != null && dataSourceId <= 0) {
            throw new BusinessException(400, "数据源 ID 必须大于 0");
        }
        if (resolvedLimit < 1 || resolvedLimit > 100) {
            throw new BusinessException(400, "任务列表 limit 必须在 1 到 100 之间");
        }
        QueryWrapper<ImportTaskEntity> query = new QueryWrapper<>();
        query.eq(dataSourceId != null, "data_source_id", dataSourceId)
                .last("ORDER BY CASE WHEN status IN ('PENDING','RUNNING','CANCELING') THEN 0 ELSE 1 END, "
                        + "created_at DESC LIMIT " + resolvedLimit);
        return taskMapper.selectList(query).stream().map(this::toVO).toList();
    }

    @Override
    public ImportTaskVO getTask(String taskId) {
        ImportTaskEntity task = requireTask(taskId);
        return toVO(task);
    }

    @Override
    public ImportTaskVO cancelTask(String taskId) {
        ImportTaskEntity task = requireTask(taskId);
        if (isTerminal(task.getStatus())) {
            return toVO(task);
        }
        taskMapper.requestCancel(taskId);
        String executionId = activeExecutionIds.get(taskId);
        if (executionId != null) {
            cancelExecutionIfSupported(taskId, executionId);
        }
        return toVO(requireTask(taskId));
    }

    @Override
    public ImportTaskVO retryFailedBatches(String taskId) {
        ImportTaskEntity original = requireTask(taskId);
        if (!isTerminal(original.getStatus())) {
            throw new BusinessException(409, "任务尚未结束，不能重试失败批次");
        }
        List<ImportTaskBatchEntity> failed = batchMapper.selectRetryableFailed(taskId);
        if (failed.isEmpty()) {
            throw new BusinessException(409, "没有可重试的失败批次");
        }
        ImportTaskCreateDTO retry = new ImportTaskCreateDTO();
        retry.setDataSourceId(original.getDataSourceId());
        retry.setDatabaseName(original.getDatabaseName());
        retry.setSchemaName(original.getSchemaName());
        retry.setTableName(original.getTableName());
        retry.setFileName(original.getFileName());
        retry.setImportType(original.getImportType());
        retry.setTransactionMode(TRANSACTION_MODE);
        retry.setBatches(failed.stream().map(this::toRetryDTO).toList());
        return createAndSchedule(retry, taskId);
    }

    private ImportTaskVO createAndSchedule(ImportTaskCreateDTO request, String retryOfTaskId) {
        String taskId = UUID.randomUUID().toString().replace("-", "");
        LocalDateTime now = LocalDateTime.now();
        ImportTaskEntity task = new ImportTaskEntity();
        task.setTaskId(taskId);
        task.setTaskType("IMPORT");
        task.setTitle((retryOfTaskId == null ? "导入 " : "重试导入 ") + request.getFileName());
        task.setDataSourceId(request.getDataSourceId());
        task.setDatabaseName(blankToNull(request.getDatabaseName()));
        task.setSchemaName(blankToNull(request.getSchemaName()));
        task.setTableName(blankToNull(request.getTableName()));
        task.setFileName(request.getFileName());
        task.setImportType(request.getImportType().toUpperCase());
        task.setTransactionMode(TRANSACTION_MODE);
        task.setPreludeSql(blankToNull(request.getPreludeSql()));
        task.setRetryOfTaskId(retryOfTaskId);
        task.setStatus("PENDING");
        task.setProgress(0);
        task.setCurrentStep("等待执行");
        task.setCompletedUnits(0);
        task.setTotalUnits(request.getBatches().size());
        task.setSuccessUnits(0);
        task.setFailedUnits(0);
        task.setSuccessRows(0);
        task.setFailedRows(0);
        task.setCancelRequested(false);
        task.setCancelable(true);
        task.setCreatedAt(now);
        task.setUpdatedAt(now);

        try {
            taskMapper.insert(task);
            for (ImportTaskBatchDTO batch : request.getBatches()) {
                persistBatch(taskId, batch);
            }
        } catch (RuntimeException persistError) {
            batchMapper.deleteByTaskId(taskId);
            taskMapper.deleteById(taskId);
            throw persistError;
        }

        int totalRows = request.getBatches().stream()
                .map(ImportTaskBatchDTO::getRowCount)
                .filter(rowCount -> rowCount != null && rowCount > 0)
                .mapToInt(Integer::intValue)
                .sum();
        scheduleTask(taskId, request.getBatches().size(), totalRows);
        return getTask(taskId);
    }

    private void persistBatch(String taskId, ImportTaskBatchDTO batch) {
        ImportTaskBatchEntity entity = new ImportTaskBatchEntity();
        entity.setTaskId(taskId);
        entity.setBatchIndex(batch.getIndex());
        entity.setSourceStartRow(batch.getSourceStartRow());
        entity.setSourceEndRow(batch.getSourceEndRow());
        entity.setRowCount(batch.getRowCount());
        entity.setSqlText(batch.getSql());
        entity.setStatus("PENDING");
        entity.setAffectedRows(0);
        batchMapper.insert(entity);
    }

    private void scheduleUploadedTask(String taskId, Path stagedFile, ImportTaskUploadDTO request) {
        try {
            executor.execute(() -> parseAndRunUploadedTask(taskId, stagedFile, request));
        } catch (RejectedExecutionException rejected) {
            deleteStagedUpload(stagedFile);
            finishTask(taskId, "FAILED", 0, "后台队列已满", 0, 0, 0, 0, 0,
                    "后台导入任务过多，请稍后重试");
        }
    }

    private void parseAndRunUploadedTask(String taskId, Path stagedFile, ImportTaskUploadDTO request) {
        int[] batchCount = {0};
        try {
            uploadParser.streamBatches(stagedFile, request, () -> isCancelRequested(taskId), batch -> {
                if (batchCount[0] >= MAX_BATCHES) {
                    throw new BusinessException(400, "导入批次数超过上限 " + MAX_BATCHES);
                }
                persistBatch(taskId, batch);
                batchCount[0]++;
            });
            if (isCancelRequested(taskId)) {
                batchMapper.deleteByTaskId(taskId);
                finishCanceled(taskId, 0, 0, 0, 0, 0);
                return;
            }
            if (batchCount[0] == 0) {
                throw new BusinessException(400, "上传文件没有可导入的数据行");
            }
            if (taskMapper.markParsed(taskId, batchCount[0]) == 0) {
                if (isCancelRequested(taskId)) {
                    batchMapper.deleteByTaskId(taskId);
                    finishCanceled(taskId, 0, 0, 0, 0, 0);
                    return;
                }
                throw new BusinessException("更新上传导入任务失败");
            }
            runTask(taskId);
        } catch (RuntimeException parseError) {
            batchMapper.deleteByTaskId(taskId);
            if (isCancelRequested(taskId)) {
                finishCanceled(taskId, 0, 0, 0, 0, 0);
            } else {
                log.error("[import-task] uploaded file parsing failed taskId={}", taskId, parseError);
                finishTask(taskId, "FAILED", 0, "解析上传文件失败", 0, 0, 0, 0, 0,
                        safeMessage(parseError));
            }
        } finally {
            deleteStagedUpload(stagedFile);
        }
    }

    private void scheduleTask(String taskId, int totalUnits, int totalRows) {
        try {
            executor.execute(() -> runTask(taskId));
        } catch (RejectedExecutionException rejected) {
            String message = "后台导入任务过多，请稍后重试";
            batchMapper.markPendingFailedByTaskId(taskId, message);
            finishTask(taskId, "FAILED", 0, "后台队列已满", 0, 0, totalUnits, 0, totalRows,
                    message);
        }
    }

    private void runTask(String taskId) {
        ImportTaskEntity task = requireTask(taskId);
        if (Boolean.TRUE.equals(task.getCancelRequested())) {
            finishCanceled(taskId, 0, 0, 0, 0, 0);
            return;
        }
        if (taskMapper.markRunning(taskId) == 0) {
            if (Boolean.TRUE.equals(taskMapper.isCancelRequested(taskId))) {
                finishCanceled(taskId, 0, 0, 0, 0, 0);
            }
            return;
        }

        int completed = 0;
        int successUnits = 0;
        int failedUnits = 0;
        int successRows = 0;
        int failedRows = 0;
        String firstError = null;
        try {
            String preludeSql = blankToNull(task.getPreludeSql());
            if (preludeSql != null) {
                if (isCancelRequested(taskId)) {
                    finishCanceled(taskId, completed, successUnits, failedUnits, successRows, failedRows);
                    return;
                }
                SqlResultVO preludeResult = executeSql(task, preludeSql, taskId + ":prelude");
                if (!isSuccessful(preludeResult)) {
                    String message = resultMessage(preludeResult, "覆盖导入的清理步骤失败");
                    finishTask(taskId, "FAILED", 0, "准备阶段失败", 0, 0, 0, 0, 0, message);
                    return;
                }
            }

            List<ImportTaskBatchEntity> batches = batchMapper.selectByTaskId(taskId);
            int total = batches.size();
            for (ImportTaskBatchEntity batch : batches) {
                if (isCancelRequested(taskId)) {
                    finishCanceled(taskId, completed, successUnits, failedUnits, successRows, failedRows);
                    return;
                }
                batchMapper.markRunning(batch.getId());
                String currentStep = "执行批次 " + (completed + 1) + "/" + total
                        + "（源行 " + batch.getSourceStartRow() + "-" + batch.getSourceEndRow() + "）";
                taskMapper.updateProgress(taskId, progress(completed, total), currentStep,
                        completed, successUnits, failedUnits, successRows, failedRows);

                String executionId = taskId + ":batch:" + batch.getBatchIndex();
                SqlResultVO result;
                try {
                    result = executeSql(task, batch.getSqlText(), executionId);
                } catch (RuntimeException sqlError) {
                    boolean canceled = isCancelRequested(taskId);
                    String message = canceled ? "批次执行已取消，可重试" : safeMessage(sqlError);
                    batchMapper.markFailed(batch.getId(), message);
                    failedUnits++;
                    failedRows += safeRowCount(batch);
                    completed++;
                    taskMapper.updateProgress(taskId, progress(completed, total), currentStep,
                            completed, successUnits, failedUnits, successRows, failedRows);
                    if (canceled) {
                        finishCanceled(taskId, completed, successUnits, failedUnits, successRows, failedRows);
                        return;
                    }
                    throw sqlError;
                }
                if (isCancelRequested(taskId)) {
                    batchMapper.markFailed(batch.getId(), "批次执行已取消，可重试");
                    failedUnits++;
                    failedRows += safeRowCount(batch);
                    completed++;
                    finishCanceled(taskId, completed, successUnits, failedUnits, successRows, failedRows);
                    return;
                }
                if (isSuccessful(result)) {
                    int affected = affectedRows(result);
                    batchMapper.markCompleted(batch.getId(), affected);
                    successUnits++;
                    successRows += affected;
                } else {
                    String message = resultMessage(result, "批次执行失败");
                    batchMapper.markFailed(batch.getId(), message);
                    failedUnits++;
                    failedRows += safeRowCount(batch);
                    if (firstError == null) firstError = message;
                }
                completed++;
                taskMapper.updateProgress(taskId, progress(completed, total), currentStep,
                        completed, successUnits, failedUnits, successRows, failedRows);
            }

            String status = failedUnits > 0 ? "COMPLETED_WITH_ERRORS" : "COMPLETED";
            String step = failedUnits > 0 ? "导入完成，部分批次失败" : "导入完成";
            finishTask(taskId, status, 100, step, completed, successUnits, failedUnits,
                    successRows, failedRows, firstError);
        } catch (RuntimeException error) {
            String message = safeMessage(error);
            log.error("[import-task] task failed taskId={}", taskId, error);
            finishTask(taskId, "FAILED", progress(completed, Math.max(1, task.getTotalUnits())),
                    "导入失败", completed, successUnits, failedUnits, successRows, failedRows, message);
        } finally {
            activeExecutionIds.remove(taskId);
        }
    }

    private SqlResultVO executeSql(ImportTaskEntity task, String sql, String executionId) {
        SqlExecuteDTO dto = new SqlExecuteDTO();
        dto.setDataSourceId(task.getDataSourceId());
        dto.setDatabaseName(task.getDatabaseName());
        dto.setSchemaName(task.getSchemaName());
        dto.setSql(sql);
        dto.setStopOnError(true);
        // 后台导入契约是逐批尽力执行：ClickHouse 等列存库能力清单不支持事务，
        // 这里若强制 transactional=true 会在 DML 门禁前直接拒绝整批（实测）。
        // 每个批次仍由任务状态记录成功/失败，失败批次可单独重试。
        dto.setTransactional(false);
        // SQL 执行模块尚未全部切换到可取消接口时，后台导入仍可独立构建；
        // 新接口存在时再附带执行标识，让取消请求能尽快中断当前批次。
        setExecutionIdIfSupported(dto, executionId);
        activeExecutionIds.put(task.getTaskId(), executionId);
        try {
            return sqlExecutorService.executeImport(dto);
        } finally {
            activeExecutionIds.remove(task.getTaskId(), executionId);
        }
    }

    private void cancelExecutionIfSupported(String taskId, String executionId) {
        try {
            sqlExecutorService.getClass().getMethod("cancelExecution", String.class)
                    .invoke(sqlExecutorService, executionId);
        } catch (NoSuchMethodException ignored) {
            // 旧执行器没有语句级取消能力时，在当前批次结束后按安全边界停止。
            log.debug("[import-task] SQL cancellation is unavailable taskId={}", taskId);
        } catch (ReflectiveOperationException cancelError) {
            log.warn("[import-task] cancel SQL failed taskId={} executionId={}", taskId, executionId, cancelError);
        }
    }

    private static void setExecutionIdIfSupported(SqlExecuteDTO dto, String executionId) {
        try {
            dto.getClass().getMethod("setExecutionId", String.class).invoke(dto, executionId);
        } catch (NoSuchMethodException ignored) {
            // 保持与尚未提供执行标识字段的稳定 SQL 请求模型兼容。
        } catch (ReflectiveOperationException reflectionError) {
            log.warn("[import-task] failed to attach SQL execution id={}", executionId, reflectionError);
        }
    }

    private void finishCanceled(String taskId, int completed, int successUnits, int failedUnits,
                                int successRows, int failedRows) {
        finishTask(taskId, "CANCELED", progress(completed, Math.max(1, requireTask(taskId).getTotalUnits())),
                "已在批次边界安全停止", completed, successUnits, failedUnits, successRows, failedRows, null);
    }

    private ImportTaskEntity finishTask(String taskId, String status, int progress, String currentStep,
                                        int completedUnits, int successUnits, int failedUnits,
                                        int successRows, int failedRows, String errorMessage) {
        ImportTaskEntity current = requireTask(taskId);
        if (isTerminal(current.getStatus())) {
            return current;
        }
        if (!"CANCELED".equals(status) && isCancellationState(current)) {
            return finishCanceledWithCas(taskId, progress, completedUnits, successUnits, failedUnits,
                    successRows, failedRows);
        }
        int updated = taskMapper.finish(taskId, current.getStatus(), status, progress, currentStep,
                completedUnits, successUnits, failedUnits, successRows, failedRows, errorMessage);
        if (updated > 0) {
            return requireTask(taskId);
        }

        ImportTaskEntity actual = requireTask(taskId);
        if (!"CANCELED".equals(status) && isCancellationState(actual)) {
            return finishCanceledWithCas(taskId, progress, completedUnits, successUnits, failedUnits,
                    successRows, failedRows);
        }
        return actual;
    }

    private ImportTaskEntity finishCanceledWithCas(String taskId, int progress, int completedUnits,
                                                    int successUnits, int failedUnits,
                                                    int successRows, int failedRows) {
        for (int attempt = 0; attempt < 3; attempt++) {
            ImportTaskEntity current = requireTask(taskId);
            if ("CANCELED".equals(current.getStatus()) || isTerminal(current.getStatus())) {
                return current;
            }
            if (!isActiveStatus(current.getStatus())) {
                return current;
            }
            int updated = taskMapper.finish(taskId, current.getStatus(), "CANCELED", progress,
                    "已在终态提交前取消", completedUnits, successUnits, failedUnits,
                    successRows, failedRows, null);
            if (updated > 0) {
                return requireTask(taskId);
            }
        }
        ImportTaskEntity actual = requireTask(taskId);
        if ("CANCELING".equals(actual.getStatus())) {
            log.warn("[import-task] cancel terminal CAS did not converge taskId={}", taskId);
        }
        return actual;
    }

    private boolean isCancelRequested(String taskId) {
        return Boolean.TRUE.equals(taskMapper.isCancelRequested(taskId));
    }

    private static boolean isCancellationState(ImportTaskEntity task) {
        return Boolean.TRUE.equals(task.getCancelRequested())
                || "CANCELING".equals(task.getStatus())
                || "CANCELED".equals(task.getStatus());
    }

    private static boolean isActiveStatus(String status) {
        return "PENDING".equals(status) || "RUNNING".equals(status) || "CANCELING".equals(status);
    }

    static Path stagedUploadPath(String taskId) {
        return UPLOAD_TEMP_DIRECTORY.resolve(taskId + ".upload");
    }

    private static Path stageUpload(String taskId, MultipartFile file) {
        Path stagedFile = stagedUploadPath(taskId);
        try {
            Files.createDirectories(UPLOAD_TEMP_DIRECTORY);
            try (InputStream input = file.getInputStream()) {
                Files.copy(input, stagedFile);
            }
            return stagedFile;
        } catch (IOException error) {
            deleteStagedUpload(stagedFile);
            throw new BusinessException("暂存上传导入文件失败", error);
        }
    }

    private static void cleanupOrphanedUploads() {
        if (!Files.isDirectory(UPLOAD_TEMP_DIRECTORY)) return;
        try (DirectoryStream<Path> files = Files.newDirectoryStream(UPLOAD_TEMP_DIRECTORY, "*.upload")) {
            for (Path file : files) deleteStagedUpload(file);
        } catch (IOException error) {
            log.warn("[import-task] failed to clean orphaned uploads directory={}", UPLOAD_TEMP_DIRECTORY, error);
        }
    }

    private static void deleteStagedUpload(Path stagedFile) {
        try {
            Files.deleteIfExists(stagedFile);
        } catch (IOException error) {
            log.warn("[import-task] failed to delete staged upload file={}", stagedFile, error);
        }
    }

    private void validateUploadRequest(MultipartFile file, ImportTaskUploadDTO request) {
        if (file == null || file.isEmpty()) {
            throw new BusinessException(400, "上传文件不能为空");
        }
        if (request == null || request.getDataSourceId() == null || request.getDataSourceId() <= 0) {
            throw new BusinessException(400, "数据源 ID 不能为空且必须大于 0");
        }
        if (request.getTableName() == null || request.getTableName().isBlank()) {
            throw new BusinessException(400, "目标表名不能为空");
        }
        if (request.getFileName() == null || request.getFileName().isBlank()) {
            throw new BusinessException(400, "文件名不能为空");
        }
        if (request.getImportType() == null
                || !("CSV".equalsIgnoreCase(request.getImportType())
                || "JSON".equalsIgnoreCase(request.getImportType()))) {
            throw new BusinessException(400, "直传导入仅支持 CSV 或 JSON 文件");
        }
        if (!TRANSACTION_MODE.equals(request.getTransactionMode())) {
            throw new BusinessException(400, "后台导入仅支持逐批事务尽力执行模式");
        }
        int batchSize = request.getBatchSize() == null
                ? ImportTaskUploadParser.DEFAULT_BATCH_SIZE : request.getBatchSize();
        if (batchSize < 1 || batchSize > 1_000) {
            throw new BusinessException(400, "上传导入批大小必须在 1 到 1000 之间");
        }
        request.setBatchSize(batchSize);
    }

    private void validateCreateRequest(ImportTaskCreateDTO request) {
        if (!TRANSACTION_MODE.equals(request.getTransactionMode())) {
            throw new BusinessException(400, "后台导入仅支持逐批事务尽力执行模式");
        }
        if (request.getBatches() == null || request.getBatches().isEmpty()) {
            throw new BusinessException(400, "没有可执行的导入批次");
        }
        if (request.getBatches().size() > MAX_BATCHES) {
            throw new BusinessException(400, "导入批次数过多，请调大批大小后重试");
        }
        long distinctIndexes = request.getBatches().stream().map(ImportTaskBatchDTO::getIndex).distinct().count();
        if (distinctIndexes != request.getBatches().size()) {
            throw new BusinessException(400, "导入批次索引重复");
        }
    }

    private ImportTaskEntity requireTask(String taskId) {
        ImportTaskEntity task = taskMapper.selectById(taskId);
        if (task == null) throw new BusinessException(404, "导入任务不存在");
        return task;
    }

    private ImportTaskVO toVO(ImportTaskEntity task) {
        List<ImportTaskBatchVO> failedBatches = List.of();
        if (isTerminal(task.getStatus()) && task.getFailedUnits() != null && task.getFailedUnits() > 0) {
            failedBatches = batchMapper.selectRetryableFailed(task.getTaskId()).stream()
                    .map(this::toBatchVO)
                    .collect(Collectors.toList());
        }
        return ImportTaskVO.builder()
                .taskId(task.getTaskId()).taskType(task.getTaskType()).title(task.getTitle())
                .dataSourceId(task.getDataSourceId()).databaseName(task.getDatabaseName())
                .schemaName(task.getSchemaName()).tableName(task.getTableName()).fileName(task.getFileName())
                .importType(task.getImportType()).transactionMode(task.getTransactionMode())
                .retryOfTaskId(task.getRetryOfTaskId()).status(task.getStatus()).progress(task.getProgress())
                .currentStep(task.getCurrentStep()).completedUnits(task.getCompletedUnits()).totalUnits(task.getTotalUnits())
                .successUnits(task.getSuccessUnits()).failedUnits(task.getFailedUnits())
                .successRows(task.getSuccessRows()).failedRows(task.getFailedRows())
                .errorMessage(task.getErrorMessage()).cancelable(task.getCancelable())
                .createdAt(task.getCreatedAt()).startedAt(task.getStartedAt()).finishedAt(task.getFinishedAt())
                .updatedAt(task.getUpdatedAt()).failedBatches(failedBatches).build();
    }

    private ImportTaskBatchVO toBatchVO(ImportTaskBatchEntity batch) {
        return ImportTaskBatchVO.builder().index(batch.getBatchIndex())
                .sourceStartRow(batch.getSourceStartRow()).sourceEndRow(batch.getSourceEndRow())
                .rowCount(batch.getRowCount()).status(batch.getStatus()).affectedRows(batch.getAffectedRows())
                .errorMessage(batch.getErrorMessage()).build();
    }

    private ImportTaskBatchDTO toRetryDTO(ImportTaskBatchEntity batch) {
        ImportTaskBatchDTO dto = new ImportTaskBatchDTO();
        dto.setIndex(batch.getBatchIndex());
        dto.setSourceStartRow(batch.getSourceStartRow());
        dto.setSourceEndRow(batch.getSourceEndRow());
        dto.setRowCount(batch.getRowCount());
        dto.setSql(batch.getSqlText());
        return dto;
    }

    private static boolean isTerminal(String status) {
        return "COMPLETED".equals(status) || "COMPLETED_WITH_ERRORS".equals(status)
                || "FAILED".equals(status) || "CANCELED".equals(status);
    }

    private static boolean isSuccessful(SqlResultVO result) {
        return result != null && Boolean.TRUE.equals(result.getSuccess())
                && !Boolean.TRUE.equals(result.getHasErrors());
    }

    private static int affectedRows(SqlResultVO result) {
        if (result.getUpdateCount() != null && result.getUpdateCount() >= 0) return result.getUpdateCount();
        if (result.getBatchItems() != null) {
            return result.getBatchItems().stream().filter(item -> Boolean.TRUE.equals(item.getSuccess()))
                    .map(SqlBatchItemVO::getUpdateCount).filter(count -> count != null && count > 0)
                    .mapToInt(Integer::intValue).sum();
        }
        return Math.max(0, result.getRowCount() == null ? 0 : result.getRowCount());
    }

    private static int progress(int completed, int total) {
        if (total <= 0) return 0;
        return Math.min(99, Math.max(0, (int) Math.floor(completed * 100.0 / total)));
    }

    private static int safeRowCount(ImportTaskBatchEntity batch) {
        return batch.getRowCount() == null ? 0 : Math.max(0, batch.getRowCount());
    }

    private static String resultMessage(SqlResultVO result, String fallback) {
        if (result == null) return fallback;
        if (result.getBatchItems() != null) {
            String detail = result.getBatchItems().stream().filter(item -> !Boolean.TRUE.equals(item.getSuccess()))
                    .map(SqlBatchItemVO::getMessage).filter(message -> message != null && !message.isBlank())
                    .findFirst().orElse(null);
            if (detail != null) return truncate(detail);
        }
        return result.getMessage() == null || result.getMessage().isBlank() ? fallback : truncate(result.getMessage());
    }

    private static String safeMessage(Throwable error) {
        Throwable cursor = error;
        while (cursor.getCause() != null && cursor.getCause() != cursor) cursor = cursor.getCause();
        String message = cursor.getMessage();
        return truncate(message == null || message.isBlank() ? error.getClass().getSimpleName() : message);
    }

    private static String truncate(String message) {
        return message.length() <= MAX_ERROR_LENGTH ? message : message.substring(0, MAX_ERROR_LENGTH) + "…";
    }

    private static String blankToNull(String value) {
        return value == null || value.isBlank() ? null : value;
    }

    private static final class ImportTaskThreadFactory implements ThreadFactory {
        private int sequence;

        @Override
        public synchronized Thread newThread(Runnable runnable) {
            Thread thread = new Thread(runnable, "import-task-" + (++sequence));
            thread.setDaemon(true);
            return thread;
        }
    }
}
