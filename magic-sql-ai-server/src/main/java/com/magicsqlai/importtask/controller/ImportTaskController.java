package com.magicsqlai.importtask.controller;

import com.fasterxml.jackson.core.JsonProcessingException;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.magicsqlai.common.BusinessException;
import com.magicsqlai.common.Result;
import com.magicsqlai.importtask.dto.ImportTaskCreateDTO;
import com.magicsqlai.importtask.dto.ImportTaskUploadDTO;
import com.magicsqlai.importtask.service.ImportTaskService;
import com.magicsqlai.importtask.vo.ImportTaskVO;
import jakarta.validation.Valid;
import lombok.RequiredArgsConstructor;
import org.springframework.http.MediaType;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RequestPart;
import org.springframework.web.bind.annotation.RestController;
import org.springframework.web.multipart.MultipartFile;

import java.util.List;

@RestController
@RequestMapping("/api/import/tasks")
@RequiredArgsConstructor
public class ImportTaskController {
    private final ImportTaskService importTaskService;
    private final ObjectMapper objectMapper;

    @PostMapping
    public Result<ImportTaskVO> createTask(@Valid @RequestBody ImportTaskCreateDTO request) {
        return Result.success(importTaskService.createTask(request));
    }

    @PostMapping(path = "/upload", consumes = MediaType.MULTIPART_FORM_DATA_VALUE)
    public Result<ImportTaskVO> uploadTask(@RequestPart("file") MultipartFile file,
                                           @RequestPart("request") String requestJson) {
        try {
            ImportTaskUploadDTO request = objectMapper.readValue(requestJson, ImportTaskUploadDTO.class);
            return Result.success(importTaskService.uploadTask(file, request));
        } catch (JsonProcessingException error) {
            throw new BusinessException(400, "上传导入请求 JSON 格式错误");
        }
    }

    @GetMapping
    public Result<List<ImportTaskVO>> listTasks(
            @RequestParam(required = false) Long dataSourceId,
            @RequestParam(required = false, defaultValue = "20") Integer limit) {
        return Result.success(importTaskService.listTasks(dataSourceId, limit));
    }

    @GetMapping("/{taskId}")
    public Result<ImportTaskVO> getTask(@PathVariable String taskId) {
        return Result.success(importTaskService.getTask(taskId));
    }

    @PostMapping("/{taskId}/cancel")
    public Result<ImportTaskVO> cancelTask(@PathVariable String taskId) {
        return Result.success(importTaskService.cancelTask(taskId));
    }

    @PostMapping("/{taskId}/retry-failed")
    public Result<ImportTaskVO> retryFailedBatches(@PathVariable String taskId) {
        return Result.success(importTaskService.retryFailedBatches(taskId));
    }
}
