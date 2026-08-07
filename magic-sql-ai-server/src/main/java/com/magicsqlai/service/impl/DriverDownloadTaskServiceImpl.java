package com.magicsqlai.service.impl;

import com.baomidou.mybatisplus.core.conditions.query.LambdaQueryWrapper;
import com.baomidou.mybatisplus.core.conditions.update.LambdaUpdateWrapper;
import com.magicsqlai.common.BusinessException;
import com.magicsqlai.config.DriverDownloadTaskSchemaInitializer;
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
import org.springframework.stereotype.Service;

import java.time.LocalDateTime;
import java.util.List;
import java.util.Map;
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
        interrupted.setCancelable(0);
        interrupted.setFinishTime(now);
        interrupted.setUpdateTime(now);
        taskMapper.update(interrupted, new LambdaUpdateWrapper<DriverDownloadTask>()
                .in(DriverDownloadTask::getStatus, ACTIVE_STATUSES));
    }

    @PreDestroy
    public void shutdown() {
        executor.shutdownNow();
    }

    @Override
    public DriverDownloadTaskVO createTask(String driverKey, int libraryIndex) {
        DriverDescriptor descriptor = requiredDriver(driverKey);
        DriverLibrary library = requiredLibrary(descriptor.getId(), libraryIndex);
        String targetKey = targetKey(descriptor, library, libraryIndex);

        synchronized (activeTaskIds) {
            DriverDownloadTaskVO existing = activeTask(targetKey);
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
            record.setCancelable(1);
            record.setCancelRequested(0);
            record.setCreateTime(now);
            record.setUpdateTime(now);
            taskMapper.insert(record);

            RunningTask running = new RunningTask(record, descriptor, library, targetKey);
            runningTasks.put(record.getTaskId(), running);
            activeTaskIds.put(targetKey, record.getTaskId());
            try {
                Future<?> future = executor.submit(() -> runTask(running));
                running.future = future;
            } catch (RuntimeException e) {
                runningTasks.remove(record.getTaskId());
                activeTaskIds.remove(targetKey, record.getTaskId());
                fail(record, "PENDING", "驱动下载队列已满，请稍后重试", e);
            }
            return toVO(record);
        }
    }

    @Override
    public DriverDownloadTaskVO getTask(String taskId) {
        return toVO(requiredTask(taskId));
    }

    @Override
    public List<DriverDownloadTaskVO> listTasks(String driverKey, int limit) {
        int safeLimit = Math.max(1, Math.min(limit, MAX_LIST_LIMIT));
        LambdaQueryWrapper<DriverDownloadTask> wrapper = new LambdaQueryWrapper<>();
        if (driverKey != null && !driverKey.isBlank()) {
            wrapper.eq(DriverDownloadTask::getDriverKey, driverKey);
        }
        wrapper.last("ORDER BY CASE WHEN status IN ('PENDING','RUNNING','CANCELING') THEN 0 ELSE 1 END, "
                + "create_time DESC LIMIT " + safeLimit);
        return taskMapper.selectList(wrapper).stream().map(this::toVO).toList();
    }

    @Override
    public DriverDownloadTaskVO cancelTask(String taskId) {
        DriverDownloadTask record = requiredTask(taskId);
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
        DriverDownloadTask update = new DriverDownloadTask();
        update.setStatus(status);
        update.setCurrentStep(step);
        update.setMessage(message);
        update.setCancelable(cancelable ? 1 : 0);
        update.setCompletedUnits(nextCompletedUnits);
        update.setTotalUnits(totalUnits);
        update.setProgress(calculateProgress(nextCompletedUnits, totalUnits));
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
        record.setMessage(message);
        record.setCancelable(cancelable ? 1 : 0);
        record.setCompletedUnits(nextCompletedUnits);
        record.setTotalUnits(totalUnits);
        record.setProgress(update.getProgress());
        record.setStartTime(startTime);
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
        completed.setCancelable(0);
        completed.setFinishTime(now);
        completed.setUpdateTime(now);
        int updated = taskMapper.update(completed, new LambdaUpdateWrapper<DriverDownloadTask>()
                .eq(DriverDownloadTask::getTaskId, record.getTaskId())
                .eq(DriverDownloadTask::getStatus, "RUNNING")
                .eq(DriverDownloadTask::getCancelRequested, 0));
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
        canceled.setCancelable(0);
        canceled.setCancelRequested(1);
        canceled.setFinishTime(now);
        canceled.setUpdateTime(now);
        int updated = taskMapper.update(canceled, new LambdaUpdateWrapper<DriverDownloadTask>()
                .eq(DriverDownloadTask::getTaskId, record.getTaskId())
                .in(DriverDownloadTask::getStatus, ACTIVE_STATUSES));
        if (updated == 0) {
            return;
        }

        record.setStatus("CANCELED");
        record.setCurrentStep("CANCELED");
        record.setMessage(message);
        record.setCancelable(0);
        record.setCancelRequested(1);
        record.setFinishTime(now);
        record.setUpdateTime(now);
    }

    private void fail(DriverDownloadTask record, String failedStep, String message, Throwable error) {
        LocalDateTime now = LocalDateTime.now();
        String normalizedStep = failedStep == null || failedStep.isBlank() ? "FAILED" : failedStep;
        String errorMessage = safeMessage(rootMessage(error));
        DriverDownloadTask failed = new DriverDownloadTask();
        failed.setStatus("FAILED");
        failed.setCurrentStep(normalizedStep);
        failed.setMessage(message);
        failed.setErrorMessage(errorMessage);
        failed.setCancelable(0);
        failed.setFinishTime(now);
        failed.setUpdateTime(now);
        int updated = taskMapper.update(failed, new LambdaUpdateWrapper<DriverDownloadTask>()
                .eq(DriverDownloadTask::getTaskId, record.getTaskId())
                .in(DriverDownloadTask::getStatus, CANCELABLE_STATUSES)
                .eq(DriverDownloadTask::getCancelRequested, 0));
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

    private DriverDownloadTaskVO activeTask(String targetKey) {
        String taskId = activeTaskIds.get(targetKey);
        if (taskId == null) {
            return null;
        }
        DriverDownloadTask task = taskMapper.selectById(taskId);
        if (task != null && ACTIVE_STATUSES.contains(task.getStatus())) {
            return toVO(task);
        }
        activeTaskIds.remove(targetKey, taskId);
        runningTasks.remove(taskId);
        return null;
    }

    private void cleanup(RunningTask running) {
        runningTasks.remove(running.record.getTaskId(), running);
        activeTaskIds.remove(running.targetKey, running.record.getTaskId());
    }

    private DriverDescriptor requiredDriver(String driverKey) {
        DriverDescriptor descriptor = descriptorMapper.selectOne(new LambdaQueryWrapper<DriverDescriptor>()
                .eq(DriverDescriptor::getDriverKey, driverKey)
                .last("LIMIT 1"));
        if (descriptor == null || Integer.valueOf(1).equals(descriptor.getDisabled())) {
            throw new BusinessException("驱动不存在或已停用: " + driverKey);
        }
        return descriptor;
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

    private String targetKey(DriverDescriptor descriptor, DriverLibrary library, int libraryIndex) {
        return descriptor.getDriverKey() + ":" + (library.getId() == null ? "index-" + libraryIndex : library.getId());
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
                .cancelable(truthy(task.getCancelable()))
                .createTime(task.getCreateTime())
                .startTime(task.getStartTime())
                .finishTime(task.getFinishTime())
                .updateTime(task.getUpdateTime())
                .build();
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
        return message
                .replaceAll("(?i)(password|passwd|token|secret|api[-_]?key)=([^&\\s]+)", "$1=***")
                .replaceAll("(?i)://([^/@\\s:]+):([^/@\\s]+)@", "://***:***@");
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