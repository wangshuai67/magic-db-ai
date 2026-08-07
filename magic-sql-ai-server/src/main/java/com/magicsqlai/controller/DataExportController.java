package com.magicsqlai.controller;

import com.magicsqlai.common.BusinessException;
import com.magicsqlai.common.DownloadErrorResponse;
import com.magicsqlai.common.Result;
import com.magicsqlai.dto.DataExportRequest;
import com.magicsqlai.service.DataExportService;
import com.magicsqlai.vo.DataExportEstimateVO;
import com.magicsqlai.vo.DataExportTaskVO;
import com.magicsqlai.vo.PageResult;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.core.io.FileSystemResource;
import org.springframework.core.io.Resource;
import org.springframework.http.HttpHeaders;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.DeleteMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

import java.io.IOException;
import java.net.URLEncoder;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;

@Slf4j
@RestController
@RequestMapping("/api/data-export")
@RequiredArgsConstructor
public class DataExportController {

    private final DataExportService dataExportService;

    @PostMapping("/estimate")
    public Result<DataExportEstimateVO> estimate(@RequestBody DataExportRequest request) {
        log.info("[data-export] estimate dataSourceId={} sourceType={} format={}",
                request.getDataSourceId(), request.getSourceType(), request.getFormat());
        return Result.success(dataExportService.estimate(request));
    }

    @PostMapping("/tasks")
    public Result<DataExportTaskVO> createTask(@RequestBody DataExportRequest request) {
        log.info("[data-export] createTask dataSourceId={} sourceType={} channel={} format={}",
                request.getDataSourceId(), request.getSourceType(), request.getChannel(), request.getFormat());
        return Result.success(dataExportService.createTask(request));
    }

    @GetMapping("/tasks")
    public Result<PageResult<DataExportTaskVO>> listTasks(@RequestParam(required = false) String status,
                                                          @RequestParam(required = false) Long dataSourceId,
                                                          @RequestParam(required = false) String keyword,
                                                          @RequestParam(defaultValue = "1") int page,
                                                          @RequestParam(defaultValue = "20") int pageSize) {
        return Result.success(dataExportService.listTasks(status, dataSourceId, keyword, page, pageSize));
    }

    @GetMapping("/tasks/{taskId}")
    public Result<DataExportTaskVO> getTask(@PathVariable String taskId) {
        return Result.success(dataExportService.getTask(taskId));
    }

    @DeleteMapping("/tasks/{taskId}")
    public Result<Void> deleteTask(@PathVariable String taskId) {
        dataExportService.deleteTask(taskId);
        return Result.success();
    }

    /**
     * 下载导出文件。
     *
     * <p>返回类型是 {@code ResponseEntity<?>} 而不是 {@code ResponseEntity<Resource>}：
     * 出错时必须回 JSON 错误体 + 真实 4xx/5xx 状态码，否则
     * {@link com.magicsqlai.common.GlobalExceptionHandler} 会按项目约定回 HTTP 200，
     * 而 Electron 的 {@code downloadFileToUserPath} 只在非 2xx 时才解析错误体，
     * 于是「导出任务不存在」会被当成导出内容存成 .xlsx / .csv。
     * 详见 {@link DownloadErrorResponse}。
     */
    @GetMapping("/download/{taskId}")
    public ResponseEntity<?> download(@PathVariable String taskId) {
        log.info("[data-export] download taskId={}", taskId);
        DataExportTaskVO task;
        Path file;
        try {
            task = dataExportService.getTask(taskId);
            file = dataExportService.getTaskFile(taskId);
        } catch (BusinessException e) {
            log.warn("[data-export] download rejected taskId={} code={} msg={}", taskId, e.getCode(), e.getMessage());
            return DownloadErrorResponse.of(e);
        }
        long size;
        try {
            size = Files.size(file);
        } catch (IOException e) {
            log.error("[data-export] download read failed taskId={} path={}", taskId, file, e);
            return DownloadErrorResponse.of(500, "读取导出文件失败: " + e.getMessage());
        }
        Resource resource = new FileSystemResource(file);
        String rawName = task.getFileName() != null && !task.getFileName().isBlank()
                ? task.getFileName()
                : file.getFileName().toString();
        String encoded = URLEncoder.encode(rawName, StandardCharsets.UTF_8).replace("+", "%20");
        log.info("[data-export] download success taskId={} path={} size={}", taskId, file, size);
        return ResponseEntity.ok()
                .contentType(MediaType.APPLICATION_OCTET_STREAM)
                .header(HttpHeaders.CONTENT_DISPOSITION, "attachment; filename*=UTF-8''" + encoded)
                .contentLength(size)
                .body(resource);
    }
}
