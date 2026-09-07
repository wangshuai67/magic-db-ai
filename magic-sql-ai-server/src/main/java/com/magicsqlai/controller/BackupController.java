package com.magicsqlai.controller;

import com.magicsqlai.common.Result;
import com.magicsqlai.common.BusinessException;
import com.magicsqlai.common.DownloadErrorResponse;
import com.magicsqlai.dto.BackupTaskCreateDTO;
import com.magicsqlai.entity.BackupRecord;
import com.magicsqlai.entity.ToolUsageRecord;
import com.magicsqlai.service.BackupService;
import com.magicsqlai.service.ToolUsageRecordService;
import com.magicsqlai.vo.BackupTaskVO;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.core.io.FileSystemResource;
import org.springframework.core.io.Resource;
import org.springframework.http.ContentDisposition;
import org.springframework.http.HttpHeaders;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.*;

import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.List;

@Slf4j
@RestController
@RequestMapping("/api/backup")
@RequiredArgsConstructor
public class BackupController {

    private final BackupService backupService;
    private final ToolUsageRecordService toolUsageRecordService;

    @GetMapping("/list")
    public Result<List<BackupRecord>> listBackups(@RequestParam(required = false) Long dataSourceId) {
        log.info("[backup] listBackups dataSourceId={}", dataSourceId);
        List<BackupRecord> result = backupService.listBackups(dataSourceId);
        log.info("[backup] listBackups resultCount={}", result != null ? result.size() : 0);
        return Result.success(result);
    }

    @PostMapping("/create")
    public ResponseEntity<Result<BackupRecord>> createBackup(@RequestParam Long dataSourceId,
                                              @RequestParam String databaseName,
                                              @RequestParam(required = false) String name,
                                              @RequestParam(required = false, defaultValue = "full") String backupType,
                                              @RequestParam(required = false, defaultValue = "true") boolean includeData,
                                              @RequestParam(required = false, defaultValue = "true") boolean includeStructure,
                                              @RequestParam(required = false, defaultValue = "false") boolean compressed) {
        log.info("[backup] createBackup dataSourceId={} databaseName={} backupType={}", dataSourceId, databaseName, backupType);
        long start = System.currentTimeMillis();
        ToolUsageRecord record = new ToolUsageRecord();
        record.setToolType("BACKUP");
        record.setDataSourceId(dataSourceId);
        record.setDatabaseName(databaseName);
        record.setParameters("{\"backupType\":\"" + backupType + "\",\"includeData\":" + includeData
                + ",\"includeStructure\":" + includeStructure + ",\"compressed\":" + compressed + "}");
        try {
            BackupRecord result = backupService.createBackup(dataSourceId, databaseName, name, backupType, includeData, includeStructure, compressed);
            record.setResultSummary("{\"tableCount\":" + (result.getTableCount() != null ? result.getTableCount() : 0)
                    + ",\"rowCount\":" + (result.getRowCount() != null ? result.getRowCount() : 0) + "}");
            if ("failed".equalsIgnoreCase(result.getStatus())) {
                String errorMessage = result.getErrorMsg() != null && !result.getErrorMsg().isBlank()
                        ? result.getErrorMsg()
                        : "Backup failed";
                record.setStatus("failed");
                record.setErrorMessage(errorMessage);
                log.warn("[backup] createBackup failed recordId={} error={}", result.getId(), errorMessage);
                return ResponseEntity.internalServerError().body(Result.error(500, errorMessage));
            }

            record.setStatus("success");
            log.info("[backup] createBackup success tableCount={} rowCount={}", result.getTableCount(), result.getRowCount());
            return ResponseEntity.ok(Result.success(result));
        } catch (Exception e) {
            record.setStatus("failed");
            record.setErrorMessage(e.getMessage());
            log.error("[backup] createBackup failed", e);
            return ResponseEntity.internalServerError()
                    .body(Result.error(500, e.getMessage() != null ? e.getMessage() : "Backup failed"));
        } finally {
            record.setDuration(System.currentTimeMillis() - start);
            try { toolUsageRecordService.saveRecord(record); } catch (Exception ignored) {}
        }
    }

    @PostMapping("/tasks")
    public Result<BackupTaskVO> createTask(@RequestBody BackupTaskCreateDTO request) {
        return Result.success(backupService.createTask(request));
    }

    @GetMapping("/tasks/{taskId}")
    public Result<BackupTaskVO> getTask(@PathVariable String taskId) {
        return Result.success(backupService.getTask(taskId));
    }

    @GetMapping("/tasks")
    public Result<List<BackupTaskVO>> listTasks(@RequestParam(required = false) Long dataSourceId,
                                                @RequestParam(required = false, defaultValue = "20") int limit) {
        return Result.success(backupService.listTasks(dataSourceId, limit));
    }

    @PostMapping("/tasks/{taskId}/cancel")
    public Result<BackupTaskVO> cancelTask(@PathVariable String taskId) {
        return Result.success(backupService.cancelTask(taskId));
    }

    @DeleteMapping("/tasks/{taskId}")
    public Result<Void> deleteTask(@PathVariable String taskId) {
        backupService.deleteTask(taskId);
        return Result.success();
    }

    /**
     * 下载备份文件。
     *
     * <p>返回类型是 {@code ResponseEntity<?>} 而不是 {@code ResponseEntity<Resource>}：
     * 出错时必须回 JSON 错误体 + 真实 4xx/5xx 状态码。若把异常交给
     * {@link com.magicsqlai.common.GlobalExceptionHandler}，它按项目约定回 HTTP 200 +
     * body 里的 code，对普通 {@code Result<T>} 接口没问题，但下载接口的客户端
     * （Electron {@code downloadFileToUserPath} 只在非 2xx 时才解析错误体）会把这段
     * JSON 直接落盘成 .sql 备份文件。所以这里自行捕获并映射状态码。
     */
    @GetMapping("/download/{id}")
    public ResponseEntity<?> downloadBackup(@PathVariable Long id) {
        log.info("[backup] downloadBackup id={}", id);
        Path file;
        try {
            file = backupService.downloadBackup(id);
        } catch (BusinessException e) {
            log.warn("[backup] downloadBackup rejected id={} code={} msg={}", id, e.getCode(), e.getMessage());
            return DownloadErrorResponse.of(e);
        }
        long size;
        try {
            size = Files.size(file);
        } catch (IOException e) {
            log.error("[backup] downloadBackup read failed id={} path={}", id, file, e);
            return DownloadErrorResponse.of(500, "读取备份文件失败: " + e.getMessage());
        }
        Resource resource = new FileSystemResource(file);
        String filename = file.getFileName() != null ? file.getFileName().toString() : "backup_" + id + ".sql";
        log.info("[backup] downloadBackup success path={} size={}", file, size);
        return ResponseEntity.ok()
                .header(HttpHeaders.CONTENT_DISPOSITION, ContentDisposition.attachment()
                        .filename(filename, StandardCharsets.UTF_8)
                        .build()
                        .toString())
                .contentType(MediaType.APPLICATION_OCTET_STREAM)
                .contentLength(size)
                .body(resource);
    }

    @DeleteMapping("/{id}")
    public Result<Void> deleteBackup(@PathVariable Long id) {
        log.info("[backup] deleteBackup id={}", id);
        backupService.deleteBackup(id);
        log.info("[backup] deleteBackup success");
        return Result.success();
    }
}
