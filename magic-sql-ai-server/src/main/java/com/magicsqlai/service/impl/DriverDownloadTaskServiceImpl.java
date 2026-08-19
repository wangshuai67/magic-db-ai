package com.magicsqlai.service.impl;

import com.baomidou.mybatisplus.core.conditions.query.LambdaQueryWrapper;
import com.baomidou.mybatisplus.core.conditions.update.LambdaUpdateWrapper;
import com.fasterxml.jackson.core.JsonProcessingException;
import com.fasterxml.jackson.core.type.TypeReference;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.magicsqlai.common.BusinessException;
import com.magicsqlai.config.DriverDownloadTaskSchemaInitializer;
import com.magicsqlai.driver.DriverKeyPolicy;
import com.magicsqlai.driver.registry.ArtifactSet;
import com.magicsqlai.driver.registry.DriverRegistryChangedException;
import com.magicsqlai.driver.registry.DriverRegistryService;
import com.magicsqlai.driver.registry.RegistryDriver;
import com.magicsqlai.driver.resolver.DriverTelemetrySanitizer;
import com.magicsqlai.dto.DriverDownloadTelemetry;
import com.magicsqlai.driver.registry.LockedArtifact;
import com.magicsqlai.entity.DriverDescriptor;
import com.magicsqlai.entity.DriverDownloadTask;
import com.magicsqlai.entity.DriverLibrary;
import com.magicsqlai.mapper.DriverDescriptorMapper;
import com.magicsqlai.mapper.DriverDownloadTaskMapper;
import com.magicsqlai.mapper.DriverLibraryMapper;
import com.magicsqlai.service.DriverDownloadTaskProgressListener;
import com.magicsqlai.service.DriverDownloadTaskService;
import com.magicsqlai.service.DriverRuntimeService;
import com.magicsqlai.vo.DriverDownloadTaskVO;
import jakarta.annotation.PostConstruct;
import jakarta.annotation.PreDestroy;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.context.annotation.Lazy;
import org.springframework.dao.DataIntegrityViolationException;
import org.springframework.stereotype.Service;

import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.time.Duration;
import java.time.LocalDateTime;
import java.util.Comparator;
import java.util.HexFormat;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.TreeMap;
import java.util.UUID;
import java.util.concurrent.ArrayBlockingQueue;
import java.util.concurrent.CancellationException;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.Future;
import java.util.concurrent.ThreadFactory;
import java.util.concurrent.ThreadPoolExecutor;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.concurrent.atomic.AtomicInteger;

@Slf4j
@Lazy(false)
@Service
@RequiredArgsConstructor
public class DriverDownloadTaskServiceImpl implements DriverDownloadTaskService {

    private static final List<String> ACTIVE_STATUSES = List.of("PENDING", "RUNNING", "CANCELING");
    private static final List<String> CANCELABLE_STATUSES = List.of("PENDING", "RUNNING");
    private static final List<String> TERMINAL_STATUSES = List.of(
            "COMPLETED", "COMPLETED_WITH_ERRORS", "FAILED", "CANCELED");
    private static final int MAX_LIST_LIMIT = 100;

    private final DriverDownloadTaskSchemaInitializer schemaInitializer;
    private final DriverDownloadTaskMapper taskMapper;
    private final DriverDescriptorMapper descriptorMapper;
    private final DriverLibraryMapper libraryMapper;
    private final DriverRuntimeService driverRuntimeService;
    private final DriverRegistryService driverRegistryService;
    private final ObjectMapper objectMapper;

    private final Map<String, RunningTask> runningTasks = new ConcurrentHashMap<>();
    private final Map<String, String> activeTaskIds = new ConcurrentHashMap<>();
    private final ThreadPoolExecutor executor = new ThreadPoolExecutor(
            1,
            2,
            30,
            TimeUnit.SECONDS,
            new ArrayBlockingQueue<>(32),
            new DriverDownloadThreadFactory(),
            new ThreadPoolExecutor.AbortPolicy());

    @PostConstruct
    public void initialize() {
        schemaInitializer.initialize();
        LocalDateTime now = LocalDateTime.now();
        DriverDownloadTask interrupted = new DriverDownloadTask();
        interrupted.setStatus("FAILED");
        interrupted.setCurrentStep("INTERRUPTED");
        interrupted.setMessage("服务重启，驱动下载任务已中断，可重新发起下载");
        interrupted.setErrorMessage("服务重启导致任务中断");
        interrupted.setVerificationStatus("NOT_COMPLETED");
        interrupted.setFailureCode("INTERRUPTED");
        interrupted.setRecoverable(1);
        interrupted.setCancelable(0);
        interrupted.setFinishTime(now);
        interrupted.setUpdateTime(now);
        taskMapper.update(interrupted, new LambdaUpdateWrapper<DriverDownloadTask>()
                .in(DriverDownloadTask::getStatus, ACTIVE_STATUSES)
                .set(DriverDownloadTask::getActiveInstallKey, null));
    }

    @PreDestroy
    public void shutdown() {
        executor.shutdownNow();
    }

    @Override
    public DriverDownloadTaskVO createTask(String driverKey, int libraryIndex) {
        DriverDescriptor descriptor = requiredDriver(driverKey);
        requireCuratedDownload(descriptor);
        DriverLibrary library = requiredLibrary(descriptor.getId(), libraryIndex);
        return createTask(descriptor, library, libraryIndex, stableMetadata(descriptor, library), null);
    }

    private void requireCuratedDownload(DriverDescriptor descriptor) {
        RegistryDriver registryDriver = driverRegistryService.findDriver(descriptor.getDriverKey()).orElse(null);
        if (registryDriver != null && "MANUAL_ONLY".equals(registryDriver.distribution())) {
            throw new BusinessException(400,
                    descriptor.getName() + " 暂无可用的一键下载包，请上传本地 JAR");
        }
        if (registryDriver == null || !registryDriver.isCurated()) {
            throw new BusinessException(400,
                    descriptor.getName() + " 驱动没有可审核的一键下载包，请手动上传 JAR");
        }
    }

    private DriverDownloadTaskVO createTask(DriverDescriptor descriptor, DriverLibrary library, int libraryIndex,
                                            StableMetadata metadata, String retryOfTaskId) {
        synchronized (activeTaskIds) {
            DriverDownloadTaskVO existing = activeTask(metadata.installKey());
            if (existing != null) {
                return existing;
            }

            LocalDateTime now = LocalDateTime.now();
            DriverDownloadTask record = new DriverDownloadTask();
            record.setTaskId(UUID.randomUUID().toString().replace("-", ""));
            record.setDriverKey(descriptor.getDriverKey());
            record.setDriverName(descriptor.getName());
            record.setLibraryId(library.getId());
            record.setLibraryIndex(libraryIndex);
            record.setLibraryName(library.getName());
            record.setStatus("PENDING");
            record.setCurrentStep("PENDING");
            record.setProgress(null);
            record.setCompletedUnits(0L);
            record.setTotalUnits(null);
            record.setMessage("任务已创建，等待下载线程");
            record.setRegistryRevision(metadata.registryRevision());
            record.setRootCoordinates(metadata.rootCoordinates());
            record.setArtifactSetId(metadata.artifactSetId());
            record.setInstallKey(metadata.installKey());
            record.setArtifactFingerprint(metadata.artifactFingerprint());
            record.setActiveInstallKey(metadata.installKey());
            record.setExpectedSha256(metadata.expectedSha256());
            record.setVerificationStatus("PENDING");
            record.setRecoverable(0);
            record.setRetryOfTaskId(retryOfTaskId);
            record.setCancelable(1);
            record.setCancelRequested(0);
            record.setCreateTime(now);
            record.setUpdateTime(now);
            try {
                taskMapper.insert(record);
            } catch (DataIntegrityViolationException e) {
                DriverDownloadTaskVO concurrent = activeTask(metadata.installKey());
                if (concurrent != null) {
                    return concurrent;
                }
                throw e;
            }

            RunningTask running = new RunningTask(record, descriptor, library, metadata.installKey());
            runningTasks.put(record.getTaskId(), running);
            activeTaskIds.put(metadata.installKey(), record.getTaskId());
            try {
                Future<?> future = executor.submit(() -> runTask(running));
                running.future = future;
            } catch (RuntimeException e) {
                runningTasks.remove(record.getTaskId());
                activeTaskIds.remove(metadata.installKey(), record.getTaskId());
                fail(record, "PENDING", "驱动下载队列已满，请稍后重试", e);
            }
            return toVO(record);
        }
    }

    @Override
    public DriverDownloadTaskVO getTask(String taskId) {
        return toVO(requiredManageableTask(taskId));
    }

    @Override
    public List<DriverDownloadTaskVO> listTasks(String driverKey, int limit) {
        int safeLimit = Math.max(1, Math.min(limit, MAX_LIST_LIMIT));
        LambdaQueryWrapper<DriverDownloadTask> wrapper = new LambdaQueryWrapper<>();
        wrapper.apply("LOWER(TRIM(driver_key)) <> 'h2'");
        if (driverKey != null && !driverKey.isBlank()) {
            wrapper.eq(DriverDownloadTask::getDriverKey, driverKey);
        }
        wrapper.last("ORDER BY CASE WHEN status IN ('PENDING','RUNNING','CANCELING') THEN 0 ELSE 1 END, "
                + "create_time DESC LIMIT " + safeLimit);
        return taskMapper.selectList(wrapper).stream().map(this::toVO).toList();
    }

    @Override
    public DriverDownloadTaskVO retryTask(String taskId) {
        DriverDownloadTask previous = requiredTask(taskId);
        if (DriverKeyPolicy.isApplicationClasspathOnly(previous.getDriverKey())) {
            throw new BusinessException(400,
                    "H2 由应用 classpath 提供，不能重试驱动下载任务");
        }
        if (!TERMINAL_STATUSES.contains(previous.getStatus())) {
            throw new BusinessException("仅终态驱动下载任务可以重试");
        }
        if (!truthy(previous.getRecoverable())) {
            throw new BusinessException("该驱动下载任务不可重试");
        }
        DriverDescriptor descriptor = requiredDriver(previous.getDriverKey());
        requireCuratedDownload(descriptor);
        int libraryIndex = previous.getLibraryIndex() == null ? -1 : previous.getLibraryIndex();
        DriverLibrary library = requiredRetryLibrary(descriptor.getId(), previous, libraryIndex);
        StableMetadata current;
        try {
            current = stableMetadata(descriptor, library);
        } catch (BusinessException e) {
            throw new DriverRegistryChangedException();
        }
        StableMetadata previousMetadata = metadataFrom(previous);
        if (previousMetadata == null || !previousMetadata.equals(current)) {
            throw new DriverRegistryChangedException();
        }
        return createTask(descriptor, library, libraryIndex, current, previous.getTaskId());
    }

    @Override
    public DriverDownloadTaskVO cancelTask(String taskId) {
        DriverDownloadTask record = requiredManageableTask(taskId);
        if (TERMINAL_STATUSES.contains(record.getStatus())) {
            return toVO(record);
        }

        RunningTask running = runningTasks.get(taskId);
        if ("CANCELING".equals(record.getStatus())) {
            if (running != null) {
                requestCancellation(running);
            }
            return toVO(record);
        }
        if (!truthy(record.getCancelable())) {
            throw new BusinessException("驱动正在注册，当前阶段不可取消，请等待片刻");
        }
        if (running == null) {
            DriverDownloadTask current = requiredTask(taskId);
            if (TERMINAL_STATUSES.contains(current.getStatus()) || "CANCELING".equals(current.getStatus())) {
                return toVO(current);
            }
            throw new BusinessException("任务已不在运行队列中，请刷新状态后重试");
        }

        LocalDateTime now = LocalDateTime.now();
        DriverDownloadTask canceling = new DriverDownloadTask();
        canceling.setCancelRequested(1);
        canceling.setStatus("CANCELING");
        canceling.setCancelable(0);
        canceling.setMessage("正在取消下载并清理临时文件");
        canceling.setUpdateTime(now);
        int updated = taskMapper.update(canceling, new LambdaUpdateWrapper<DriverDownloadTask>()
                .eq(DriverDownloadTask::getTaskId, taskId)
                .in(DriverDownloadTask::getStatus, CANCELABLE_STATUSES)
                .eq(DriverDownloadTask::getCancelable, 1)
                .eq(DriverDownloadTask::getCancelRequested, 0));
        if (updated == 0) {
            DriverDownloadTask current = requiredTask(taskId);
            if (TERMINAL_STATUSES.contains(current.getStatus())) {
                return toVO(current);
            }
            if ("CANCELING".equals(current.getStatus())) {
                requestCancellation(running);
                return toVO(current);
            }
            if (!truthy(current.getCancelable())) {
                throw new BusinessException("驱动正在注册，当前阶段不可取消，请等待片刻");
            }
            throw new BusinessException("任务状态已变化，请刷新后重试");
        }

        record.setCancelRequested(1);
        record.setStatus("CANCELING");
        record.setCancelable(0);
        record.setMessage(canceling.getMessage());
        record.setUpdateTime(now);
        requestCancellation(running);
        if ("PENDING".equals(running.startedStatus)) {
            cancel(record, "任务在开始下载前已取消");
            cleanup(running);
        }
        return toVO(record);
    }

    private void runTask(RunningTask running) {
        DriverDownloadTask record = running.record;
        running.startedStatus = "RUNNING";
        try {
            updateStage(record, "RUNNING", "RESOLVING", "正在解析驱动和依赖信息", true, 0L, null);
            DriverDownloadTaskProgressListener listener = new DriverDownloadTaskProgressListener() {
                @Override
                public void onStage(String stage, String message, boolean cancelable,
                                    Long completedUnits, Long totalUnits) {
                    if (running.cancelRequested.get() && cancelable) {
                        throw new CancellationException("用户取消驱动下载");
                    }
                    updateStage(record, "RUNNING", stage, message, cancelable, completedUnits, totalUnits);
                }

                @Override
                public boolean isCancellationRequested() {
                    return running.cancelRequested.get() || Thread.currentThread().isInterrupted();
                }

                @Override
                public void onWarning(String message) {
                    if (message != null && !message.isBlank()) {
                        running.warnings.add(safeMessage(message));
                    }
                }

                @Override
                public void onTelemetry(DriverDownloadTelemetry telemetry) {
                    if (telemetry != null) {
                        updateTelemetry(record, telemetry);
                    }
                }
            };

            DriverLibrary installed = driverRuntimeService.installLibraryForTask(
                    running.descriptor, running.library, listener);
            if (running.cancelRequested.get() && truthy(record.getCancelable())) {
                throw new CancellationException("用户取消驱动下载");
            }

            complete(record, installed, running.warnings);
        } catch (CancellationException e) {
            cancel(record, "驱动下载已取消，临时文件已清理");
        } catch (Throwable e) {
            fail(record, record.getCurrentStep(), failureMessage(record.getCurrentStep(), e), e);
        } finally {
            cleanup(running);
        }
    }

    private void updateStage(DriverDownloadTask record, String status, String step, String message,
                             boolean cancelable, Long completedUnits, Long totalUnits) {
        long nextCompletedUnits = completedUnits == null
                ? (record.getCompletedUnits() == null ? 0L : record.getCompletedUnits())
                : Math.max(record.getCompletedUnits() == null ? 0L : record.getCompletedUnits(), completedUnits);
        LocalDateTime now = LocalDateTime.now();
        LocalDateTime startTime = record.getStartTime() == null ? now : record.getStartTime();
        long elapsedMillis = Math.max(1L, Duration.between(startTime, now).toMillis());
        Long speedBytesPerSecond = nextCompletedUnits > 0
                ? Math.max(0L, (nextCompletedUnits * 1000L) / elapsedMillis)
                : null;
        String safeStageMessage = safeMessage(message);
        DriverDownloadTask update = new DriverDownloadTask();
        update.setStatus(status);
        update.setCurrentStep(step);
        update.setMessage(safeStageMessage);
        update.setCancelable(cancelable ? 1 : 0);
        update.setCompletedUnits(nextCompletedUnits);
        update.setTotalUnits(totalUnits);
        update.setProgress(calculateProgress(nextCompletedUnits, totalUnits));
        update.setSpeedBytesPerSecond(speedBytesPerSecond);
        update.setStartTime(startTime);
        update.setUpdateTime(now);
        int updated = taskMapper.update(update, new LambdaUpdateWrapper<DriverDownloadTask>()
                .eq(DriverDownloadTask::getTaskId, record.getTaskId())
                .in(DriverDownloadTask::getStatus, CANCELABLE_STATUSES)
                .eq(DriverDownloadTask::getCancelRequested, 0));
        if (updated == 0) {
            DriverDownloadTask current = requiredTask(record.getTaskId());
            if (isCancellationState(current) || TERMINAL_STATUSES.contains(current.getStatus())) {
                throw new CancellationException("驱动下载任务已结束或正在取消");
            }
            throw new IllegalStateException("驱动下载任务状态已变化: " + current.getStatus());
        }

        record.setStatus(status);
        record.setCurrentStep(step);
        record.setMessage(safeStageMessage);
        record.setCancelable(cancelable ? 1 : 0);
        record.setCompletedUnits(nextCompletedUnits);
        record.setTotalUnits(totalUnits);
        record.setProgress(update.getProgress());
        record.setSpeedBytesPerSecond(speedBytesPerSecond);
        record.setStartTime(startTime);
        record.setUpdateTime(now);
    }

    private void updateTelemetry(DriverDownloadTask record, DriverDownloadTelemetry telemetry) {
        List<DriverDownloadTelemetry.RepositoryAttempt> safeAttempts = telemetry.repositoryAttempts().stream()
                .map(attempt -> new DriverDownloadTelemetry.RepositoryAttempt(
                        safeMessage(attempt.repositoryId()),
                        DriverTelemetrySanitizer.safeOrigin(attempt.origin()),
                        safeMessage(attempt.category()),
                        attempt.transferredBytes(),
                        attempt.success(),
                        DriverTelemetrySanitizer.safeMessage(attempt.message())))
                .toList();
        Long completedUnits = telemetry.transferredBytes() == null
                ? record.getCompletedUnits()
                : Math.max(record.getCompletedUnits() == null ? 0L : record.getCompletedUnits(),
                        telemetry.transferredBytes());
        Long totalUnits = telemetry.expectedBytes() == null ? record.getTotalUnits() : telemetry.expectedBytes();
        LocalDateTime now = LocalDateTime.now();
        LocalDateTime startTime = record.getStartTime() == null ? now : record.getStartTime();
        long elapsedMillis = Math.max(1L, Duration.between(startTime, now).toMillis());
        // Do NOT collapse this into a ternary: mixing a primitive long branch with a Long branch
        // makes the conditional's type long, so the Long branch gets unboxed and a null recorded
        // speed throws NPE. That killed every curated download at the first RESOLVING update,
        // before any speed had been recorded.
        Long speed = record.getSpeedBytesPerSecond();
        if (telemetry.transferredBytes() != null && completedUnits != null && completedUnits > 0) {
            speed = Math.max(0L, (completedUnits * 1000L) / elapsedMillis);
        }
        String expectedSha256 = telemetry.expectedSha256() == null
                ? null : writeExpectedSha256(telemetry.expectedSha256());
        String actualSha256 = telemetry.actualSha256() == null
                ? null : writeJson(telemetry.actualSha256());
        String history = safeAttempts.isEmpty() ? null : writeJson(safeAttempts);
        String actualSource = DriverTelemetrySanitizer.safeOrigin(telemetry.actualSource());
        String verification = telemetry.verification() == null ? null : telemetry.verification().name();
        String telemetryMessage = DriverTelemetrySanitizer.safeMessage(telemetry.message());

        DriverDownloadTask update = new DriverDownloadTask();
        update.setCompletedUnits(completedUnits);
        update.setTotalUnits(totalUnits);
        update.setProgress(calculateProgress(completedUnits, totalUnits));
        update.setSpeedBytesPerSecond(speed);
        update.setSourceAttemptHistory(history);
        update.setActualSource(actualSource);
        update.setExpectedSha256(expectedSha256);
        update.setActualSha256(actualSha256);
        update.setVerificationStatus(verification);
        if (telemetryMessage != null && !telemetryMessage.isBlank()) {
            update.setMessage(telemetryMessage);
        }
        update.setUpdateTime(now);
        int updated = taskMapper.update(update, new LambdaUpdateWrapper<DriverDownloadTask>()
                .eq(DriverDownloadTask::getTaskId, record.getTaskId())
                .in(DriverDownloadTask::getStatus, CANCELABLE_STATUSES)
                .eq(DriverDownloadTask::getCancelRequested, 0));
        if (updated == 0) {
            return;
        }

        record.setCompletedUnits(completedUnits);
        record.setTotalUnits(totalUnits);
        record.setProgress(update.getProgress());
        record.setSpeedBytesPerSecond(speed);
        if (history != null) record.setSourceAttemptHistory(history);
        if (actualSource != null) record.setActualSource(actualSource);
        if (expectedSha256 != null) record.setExpectedSha256(expectedSha256);
        if (actualSha256 != null) record.setActualSha256(actualSha256);
        if (verification != null) record.setVerificationStatus(verification);
        if (update.getMessage() != null) record.setMessage(update.getMessage());
        record.setUpdateTime(now);
    }

    private void complete(DriverDownloadTask record, DriverLibrary installed, List<String> warnings) {
        LocalDateTime now = LocalDateTime.now();
        boolean hasWarnings = !warnings.isEmpty();
        String completedStatus = hasWarnings ? "COMPLETED_WITH_ERRORS" : "COMPLETED";
        String completedMessage = hasWarnings
                ? "驱动已安装，但部分可选依赖未能下载：" + String.join("；", warnings)
                : "驱动下载并安装完成";
        String errorMessage = hasWarnings ? String.join("；", warnings) : null;
        String resultReference = record.getDriverKey() + ":" + installed.getId();

        DriverDownloadTask completed = new DriverDownloadTask();
        completed.setStatus(completedStatus);
        completed.setCurrentStep("COMPLETED");
        completed.setProgress(100);
        completed.setMessage(completedMessage);
        completed.setErrorMessage(errorMessage);
        completed.setResultReference(resultReference);
        completed.setVerificationStatus("PASSED");
        completed.setRecoverable(0);
        completed.setCancelable(0);
        completed.setFinishTime(now);
        completed.setUpdateTime(now);
        int updated = taskMapper.update(completed, new LambdaUpdateWrapper<DriverDownloadTask>()
                .eq(DriverDownloadTask::getTaskId, record.getTaskId())
                .eq(DriverDownloadTask::getStatus, "RUNNING")
                .eq(DriverDownloadTask::getCancelRequested, 0)
                .set(DriverDownloadTask::getActiveInstallKey, null));
        if (updated == 0) {
            DriverDownloadTask current = requiredTask(record.getTaskId());
            if (isCancellationState(current)) {
                throw new CancellationException("用户取消驱动下载");
            }
            if (TERMINAL_STATUSES.contains(current.getStatus())) {
                return;
            }
            throw new IllegalStateException("驱动下载任务无法写入完成状态: " + current.getStatus());
        }

        record.setStatus(completedStatus);
        record.setCurrentStep("COMPLETED");
        record.setProgress(100);
        record.setMessage(completedMessage);
        record.setErrorMessage(errorMessage);
        record.setResultReference(resultReference);
        record.setVerificationStatus("PASSED");
        record.setRecoverable(0);
        record.setActiveInstallKey(null);
        record.setCancelable(0);
        record.setFinishTime(now);
        record.setUpdateTime(now);
    }

    private Integer calculateProgress(Long completed, Long total) {
        if (completed == null || total == null || total <= 0) {
            return null;
        }
        return (int) Math.min(99, Math.max(0, (completed * 100) / total));
    }

    private void cancel(DriverDownloadTask record, String message) {
        LocalDateTime now = LocalDateTime.now();
        DriverDownloadTask canceled = new DriverDownloadTask();
        canceled.setStatus("CANCELED");
        canceled.setCurrentStep("CANCELED");
        canceled.setMessage(message);
        canceled.setVerificationStatus("NOT_COMPLETED");
        canceled.setFailureCode("USER_CANCELED");
        canceled.setRecoverable(1);
        canceled.setCancelable(0);
        canceled.setCancelRequested(1);
        canceled.setFinishTime(now);
        canceled.setUpdateTime(now);
        int updated = taskMapper.update(canceled, new LambdaUpdateWrapper<DriverDownloadTask>()
                .eq(DriverDownloadTask::getTaskId, record.getTaskId())
                .in(DriverDownloadTask::getStatus, ACTIVE_STATUSES)
                .set(DriverDownloadTask::getActiveInstallKey, null));
        if (updated == 0) {
            return;
        }

        record.setStatus("CANCELED");
        record.setCurrentStep("CANCELED");
        record.setMessage(message);
        record.setVerificationStatus("NOT_COMPLETED");
        record.setFailureCode("USER_CANCELED");
        record.setRecoverable(1);
        record.setActiveInstallKey(null);
        record.setCancelable(0);
        record.setCancelRequested(1);
        record.setFinishTime(now);
        record.setUpdateTime(now);
    }

    private void fail(DriverDownloadTask record, String failedStep, String message, Throwable error) {
        LocalDateTime now = LocalDateTime.now();
        String normalizedStep = failedStep == null || failedStep.isBlank() ? "FAILED" : failedStep;
        String errorMessage = safeMessage(rootMessage(error));
        FailureDetails details = classifyFailure(normalizedStep);
        DriverDownloadTask failed = new DriverDownloadTask();
        failed.setStatus("FAILED");
        failed.setCurrentStep(normalizedStep);
        failed.setMessage(message);
        failed.setErrorMessage(errorMessage);
        failed.setVerificationStatus(details.verificationStatus());
        failed.setFailureCode(details.code());
        failed.setRecoverable(details.recoverable() ? 1 : 0);
        failed.setCancelable(0);
        failed.setFinishTime(now);
        failed.setUpdateTime(now);
        int updated = taskMapper.update(failed, new LambdaUpdateWrapper<DriverDownloadTask>()
                .eq(DriverDownloadTask::getTaskId, record.getTaskId())
                .in(DriverDownloadTask::getStatus, CANCELABLE_STATUSES)
                .eq(DriverDownloadTask::getCancelRequested, 0)
                .set(DriverDownloadTask::getActiveInstallKey, null));
        if (updated == 0) {
            DriverDownloadTask current = taskMapper.selectById(record.getTaskId());
            if (current != null && isCancellationState(current)) {
                cancel(record, "驱动下载已取消，临时文件已清理");
            }
            return;
        }

        record.setStatus("FAILED");
        record.setCurrentStep(normalizedStep);
        record.setMessage(message);
        record.setErrorMessage(errorMessage);
        record.setVerificationStatus(details.verificationStatus());
        record.setFailureCode(details.code());
        record.setRecoverable(details.recoverable() ? 1 : 0);
        record.setActiveInstallKey(null);
        record.setCancelable(0);
        record.setFinishTime(now);
        record.setUpdateTime(now);
        log.warn("[driver-download-task] task={} failed at {}: {}",
                record.getTaskId(), record.getCurrentStep(), record.getErrorMessage());
    }

    private void requestCancellation(RunningTask running) {
        running.cancelRequested.set(true);
        Future<?> future = running.future;
        if (future != null) {
            future.cancel(true);
        }
    }

    private boolean isCancellationState(DriverDownloadTask task) {
        return task != null && ("CANCELING".equals(task.getStatus())
                || "CANCELED".equals(task.getStatus())
                || truthy(task.getCancelRequested()));
    }

    private String failureMessage(String step, Throwable error) {
        String detail = safeMessage(rootMessage(error));
        return switch (step == null ? "" : step) {
            case "RESOLVING" -> "解析驱动依赖失败：" + detail;
            case "DOWNLOADING" -> "下载驱动文件失败，请检查网络或 Maven 仓库：" + detail;
            case "VERIFYING" -> "驱动文件校验失败，损坏的临时文件已删除：" + detail;
            case "REGISTERING" -> "驱动文件已下载，但注册失败：" + detail;
            default -> "驱动下载任务失败：" + detail;
        };
    }

    private FailureDetails classifyFailure(String step) {
        return switch (step) {
            case "PENDING" -> new FailureDetails("QUEUE_REJECTED", true, "NOT_COMPLETED");
            case "RESOLVING" -> new FailureDetails("DEPENDENCY_RESOLUTION_FAILED", true, "NOT_COMPLETED");
            case "DOWNLOADING" -> new FailureDetails("DOWNLOAD_FAILED", true, "NOT_COMPLETED");
            case "VERIFYING" -> new FailureDetails("VERIFICATION_FAILED", true, "FAILED");
            case "REGISTERING" -> new FailureDetails("REGISTRATION_FAILED", false, "PASSED");
            default -> new FailureDetails("TASK_EXECUTION_FAILED", true, "NOT_COMPLETED");
        };
    }

    private StableMetadata stableMetadata(DriverDescriptor descriptor, DriverLibrary library) {
        String coordinates = library.getMavenCoords();
        if (coordinates == null || coordinates.isBlank()) {
            throw new BusinessException("驱动库缺少可锁定的 Maven 坐标");
        }
        DriverRegistryService.CuratedSelection selection = driverRegistryService
                .findCurated(descriptor.getDriverKey(), coordinates.trim())
                .orElseThrow(() -> new BusinessException("驱动库不在审核 registry 中，无法创建持久化下载任务"));
        ArtifactSet artifactSet = selection.artifactSet();
        List<LockedArtifact> artifacts = artifactSet.artifacts().stream()
                .sorted(Comparator.comparing(artifact -> artifact.gavec().normalizedKey()))
                .toList();
        StringBuilder lock = new StringBuilder();
        Map<String, String> expectedSha256 = new LinkedHashMap<>();
        for (LockedArtifact artifact : artifacts) {
            String canonicalKey = artifact.gavec().canonical();
            lock.append(canonicalKey).append('\u001f')
                    .append(artifact.size()).append('\u001f')
                    .append(artifact.sha256()).append('\u001f')
                    .append(artifact.canonicalSource()).append('\n');
            expectedSha256.put(canonicalKey, artifact.sha256());
        }
        int revision = driverRegistryService.registry().revision();
        String fingerprint = sha256(lock.toString());
        String installKey = sha256(selection.driver().id() + "\n"
                + artifactSet.id() + "\n" + fingerprint);
        return new StableMetadata(revision, artifactSet.root().normalizedKey(), artifactSet.id(), installKey, fingerprint,
                writeExpectedSha256(expectedSha256));
    }

    private StableMetadata metadataFrom(DriverDownloadTask task) {
        if (task.getRegistryRevision() == null || task.getRootCoordinates() == null
                || task.getArtifactSetId() == null || task.getInstallKey() == null
                || task.getArtifactFingerprint() == null || task.getExpectedSha256() == null) {
            return null;
        }
        return new StableMetadata(task.getRegistryRevision(), task.getRootCoordinates(), task.getArtifactSetId(),
                task.getInstallKey(), task.getArtifactFingerprint(), task.getExpectedSha256());
    }

    private String sha256(String value) {
        try {
            return HexFormat.of().formatHex(MessageDigest.getInstance("SHA-256")
                    .digest(value.getBytes(StandardCharsets.UTF_8)));
        } catch (NoSuchAlgorithmException e) {
            throw new IllegalStateException("JVM 缺少 SHA-256", e);
        }
    }

    private String writeExpectedSha256(Map<String, String> expectedSha256) {
        return writeJson(new TreeMap<>(expectedSha256));
    }

    private String writeJson(Object value) {
        try {
            return objectMapper.writeValueAsString(value);
        } catch (JsonProcessingException e) {
            throw new IllegalStateException("驱动下载任务元数据序列化失败", e);
        }
    }

    private DriverDownloadTaskVO activeTask(String installKey) {
        String taskId = activeTaskIds.get(installKey);
        if (taskId != null) {
            DriverDownloadTask task = taskMapper.selectById(taskId);
            if (task != null && ACTIVE_STATUSES.contains(task.getStatus())) {
                return toVO(task);
            }
            activeTaskIds.remove(installKey, taskId);
            runningTasks.remove(taskId);
        }
        DriverDownloadTask persisted = taskMapper.selectOne(new LambdaQueryWrapper<DriverDownloadTask>()
                .eq(DriverDownloadTask::getActiveInstallKey, installKey)
                .in(DriverDownloadTask::getStatus, ACTIVE_STATUSES)
                .last("LIMIT 1"));
        if (persisted == null) {
            return null;
        }
        activeTaskIds.putIfAbsent(installKey, persisted.getTaskId());
        return toVO(persisted);
    }

    private void cleanup(RunningTask running) {
        runningTasks.remove(running.record.getTaskId(), running);
        activeTaskIds.remove(running.targetKey, running.record.getTaskId());
    }

    private DriverDescriptor requiredDriver(String driverKey) {
        if (DriverKeyPolicy.isApplicationClasspathOnly(driverKey)) {
            throw new BusinessException(400, "H2 由应用 classpath 提供，不能创建驱动下载任务");
        }
        DriverDescriptor descriptor = descriptorMapper.selectOne(new LambdaQueryWrapper<DriverDescriptor>()
                .eq(DriverDescriptor::getDriverKey, driverKey)
                .last("LIMIT 1"));
        if (descriptor == null || Integer.valueOf(1).equals(descriptor.getDisabled())) {
            throw new BusinessException("驱动不存在或已停用: " + driverKey);
        }
        return descriptor;
    }

    private DriverLibrary requiredRetryLibrary(Long driverId, DriverDownloadTask previous, int libraryIndex) {
        if (previous.getLibraryId() == null) {
            return requiredLibrary(driverId, libraryIndex);
        }
        return libraryMapper.selectList(new LambdaQueryWrapper<DriverLibrary>()
                        .eq(DriverLibrary::getDriverId, driverId)
                        .orderByAsc(DriverLibrary::getSortOrder)
                        .orderByAsc(DriverLibrary::getId)).stream()
                .filter(library -> previous.getLibraryId().equals(library.getId()))
                .findFirst()
                .orElseThrow(() -> new BusinessException("原驱动库已不存在，无法重试: " + previous.getLibraryId()));
    }

    private DriverLibrary requiredLibrary(Long driverId, int libraryIndex) {
        List<DriverLibrary> libraries = libraryMapper.selectList(new LambdaQueryWrapper<DriverLibrary>()
                .eq(DriverLibrary::getDriverId, driverId)
                .orderByAsc(DriverLibrary::getSortOrder)
                .orderByAsc(DriverLibrary::getId));
        if (libraryIndex < 0 || libraryIndex >= libraries.size()) {
            throw new BusinessException("驱动库索引不存在: " + libraryIndex);
        }
        return libraries.get(libraryIndex);
    }

    private DriverDownloadTask requiredTask(String taskId) {
        DriverDownloadTask task = taskMapper.selectById(taskId);
        if (task == null) {
            throw new BusinessException("驱动下载任务不存在: " + taskId);
        }
        return task;
    }

    private DriverDownloadTask requiredManageableTask(String taskId) {
        DriverDownloadTask task = requiredTask(taskId);
        if (DriverKeyPolicy.isApplicationClasspathOnly(task.getDriverKey())) {
            throw new BusinessException(404, "驱动下载任务不存在: " + taskId);
        }
        return task;
    }

    private DriverDownloadTaskVO toVO(DriverDownloadTask task) {
        return DriverDownloadTaskVO.builder()
                .taskId(task.getTaskId())
                .taskType("DRIVER_DOWNLOAD")
                .title("下载驱动 " + (task.getLibraryName() == null ? "" : task.getLibraryName()))
                .driverKey(task.getDriverKey())
                .driverName(task.getDriverName())
                .libraryId(task.getLibraryId())
                .libraryIndex(task.getLibraryIndex())
                .libraryName(task.getLibraryName())
                .status(task.getStatus())
                .currentStep(task.getCurrentStep())
                .progress(task.getProgress())
                .completedUnits(task.getCompletedUnits())
                .totalUnits(task.getTotalUnits())
                .message(task.getMessage())
                .errorMessage(task.getErrorMessage())
                .resultReference(task.getResultReference())
                .registryRevision(task.getRegistryRevision())
                .artifactSetId(task.getArtifactSetId())
                .installKey(task.getInstallKey())
                .artifactFingerprint(task.getArtifactFingerprint())
                .activeInstallKey(task.getActiveInstallKey())
                .sourceAttemptHistory(readHistory(task.getSourceAttemptHistory()))
                .actualSource(task.getActualSource())
                .verificationStatus(task.getVerificationStatus())
                .expectedSha256(readStringMap(task.getExpectedSha256()))
                .actualSha256(readStringMap(task.getActualSha256()))
                .failureCode(task.getFailureCode())
                .speedBytesPerSecond(task.getSpeedBytesPerSecond())
                .recoverable(truthy(task.getRecoverable()))
                .retryOfTaskId(task.getRetryOfTaskId())
                .cancelable(truthy(task.getCancelable()))
                .createTime(task.getCreateTime())
                .startTime(task.getStartTime())
                .finishTime(task.getFinishTime())
                .updateTime(task.getUpdateTime())
                .build();
    }

    private Map<String, String> readStringMap(String json) {
        if (json == null || json.isBlank()) {
            return null;
        }
        try {
            return objectMapper.readValue(json, new TypeReference<Map<String, String>>() { });
        } catch (JsonProcessingException e) {
            log.warn("[driver-download-task] invalid sha256 metadata JSON");
            return null;
        }
    }

    private List<Map<String, Object>> readHistory(String json) {
        if (json == null || json.isBlank()) {
            return null;
        }
        try {
            return objectMapper.readValue(json, new TypeReference<List<Map<String, Object>>>() { });
        } catch (JsonProcessingException e) {
            log.warn("[driver-download-task] invalid source attempt history JSON");
            return null;
        }
    }

    private boolean truthy(Integer value) {
        return value != null && value != 0;
    }

    private String rootMessage(Throwable error) {
        Throwable cursor = error;
        while (cursor != null && cursor.getCause() != null && cursor.getCause() != cursor) {
            cursor = cursor.getCause();
        }
        String message = cursor == null ? null : cursor.getMessage();
        return message == null || message.isBlank() ? error.getClass().getSimpleName() : message;
    }

    private String safeMessage(String message) {
        if (message == null) {
            return null;
        }
        return DriverTelemetrySanitizer.safeMessage(message)
                .replaceAll("(?i)(secret)=([^&\\s]+)", "$1=***");
    }

    private record StableMetadata(int registryRevision, String rootCoordinates, String artifactSetId,
                                  String installKey, String artifactFingerprint, String expectedSha256) {
    }

    private record FailureDetails(String code, boolean recoverable, String verificationStatus) {
    }

    private static final class RunningTask {
        private final DriverDownloadTask record;
        private final DriverDescriptor descriptor;
        private final DriverLibrary library;
        private final String targetKey;
        private final AtomicBoolean cancelRequested = new AtomicBoolean(false);
        private final List<String> warnings = new java.util.concurrent.CopyOnWriteArrayList<>();
        private volatile Future<?> future;
        private volatile String startedStatus = "PENDING";

        private RunningTask(DriverDownloadTask record, DriverDescriptor descriptor,
                            DriverLibrary library, String targetKey) {
            this.record = record;
            this.descriptor = descriptor;
            this.library = library;
            this.targetKey = targetKey;
        }
    }

    private static final class DriverDownloadThreadFactory implements ThreadFactory {
        private final AtomicInteger sequence = new AtomicInteger();

        @Override
        public Thread newThread(Runnable runnable) {
            Thread thread = new Thread(runnable, "driver-download-" + sequence.incrementAndGet());
            thread.setDaemon(true);
            return thread;
        }
    }
}