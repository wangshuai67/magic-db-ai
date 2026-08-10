package com.magicsqlai.controller;

import com.magicsqlai.common.BusinessException;
import com.magicsqlai.common.Result;
import com.magicsqlai.entity.BackupRecord;
import com.magicsqlai.entity.ToolUsageRecord;
import com.magicsqlai.service.BackupService;
import com.magicsqlai.service.ToolUsageRecordService;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;
import org.mockito.ArgumentCaptor;
import org.springframework.core.io.Resource;
import org.springframework.http.HttpHeaders;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;

import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertInstanceOf;
import static org.junit.jupiter.api.Assertions.assertNotNull;
import static org.junit.jupiter.api.Assertions.assertTrue;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

class BackupControllerTest {

    @TempDir
    Path tempDir;

    private BackupService backupService;
    private ToolUsageRecordService usageRecordService;
    private BackupController controller;

    @BeforeEach
    void setUp() {
        backupService = mock(BackupService.class);
        usageRecordService = mock(ToolUsageRecordService.class);
        controller = new BackupController(backupService, usageRecordService);
    }

    @Test
    void createBackup_returnsHttp500AndRecordsFailureWhenServiceReturnsFailedRecord() throws Exception {
        BackupRecord failed = new BackupRecord();
        failed.setId(42L);
        failed.setStatus("failed");
        failed.setErrorMsg("metadata query failed");
        when(backupService.createBackup(eq(7L), eq("app"), eq("nightly"), eq("schema"),
                eq(false), eq(true), eq(false))).thenReturn(failed);

        ResponseEntity<Result<BackupRecord>> response = controller.createBackup(
                7L, "app", "nightly", "schema", false, true, false);

        assertEquals(500, response.getStatusCode().value());
        assertNotNull(response.getBody());
        assertEquals(500, response.getBody().getCode());
        assertEquals("metadata query failed", response.getBody().getMessage());

        ArgumentCaptor<ToolUsageRecord> captor = ArgumentCaptor.forClass(ToolUsageRecord.class);
        verify(usageRecordService).saveRecord(captor.capture());
        assertEquals("failed", captor.getValue().getStatus());
        assertEquals("metadata query failed", captor.getValue().getErrorMessage());
    }

    @Test
    void createBackup_returnsHttp200AndRecordsSuccessOnlyForCompletedRecord() throws Exception {
        BackupRecord completed = new BackupRecord();
        completed.setId(43L);
        completed.setStatus("completed");
        completed.setTableCount(3);
        completed.setRowCount(11L);
        when(backupService.createBackup(any(), any(), any(), any(), eq(true), eq(true), eq(false)))
                .thenReturn(completed);

        ResponseEntity<Result<BackupRecord>> response = controller.createBackup(
                7L, "app", "nightly", "full", true, true, false);

        assertEquals(200, response.getStatusCode().value());
        assertNotNull(response.getBody());
        assertEquals(200, response.getBody().getCode());
        assertEquals(completed, response.getBody().getData());

        ArgumentCaptor<ToolUsageRecord> captor = ArgumentCaptor.forClass(ToolUsageRecord.class);
        verify(usageRecordService).saveRecord(captor.capture());
        assertEquals("success", captor.getValue().getStatus());
        assertEquals("{\"tableCount\":3,\"rowCount\":11}", captor.getValue().getResultSummary());
    }

    /**
     * 下载不存在的备份必须回真实 404 + JSON 错误体。
     *
     * <p>此前异常交给 GlobalExceptionHandler，按项目约定回 HTTP 200 + body code≠200；
     * 下载类客户端（Electron downloadFileToUserPath 只在非 2xx 时解析错误体）会把这段
     * JSON 当成备份内容存成 .sql 文件。
     */
    @Test
    void downloadBackup_returnsHttp404WithJsonBodyWhenRecordMissing() {
        when(backupService.downloadBackup(404L)).thenThrow(new BusinessException(404, "备份记录不存在"));

        ResponseEntity<?> response = controller.downloadBackup(404L);

        assertEquals(404, response.getStatusCode().value());
        assertEquals(MediaType.APPLICATION_JSON, response.getHeaders().getContentType());
        Result<?> body = assertInstanceOf(Result.class, response.getBody());
        assertEquals(404, body.getCode());
        assertEquals("备份记录不存在", body.getMessage());
        // 错误响应不能带 data，也不能带附件头，否则客户端仍会把它当文件保存
        assertEquals(null, body.getData());
        assertEquals(null, response.getHeaders().getFirst(HttpHeaders.CONTENT_DISPOSITION));
    }

    /** 备份文件被外部删掉时同样是 404，不是 500——记录在但文件没了，对调用方都是「拿不到」。 */
    @Test
    void downloadBackup_returnsHttp404WhenFileVanished() {
        when(backupService.downloadBackup(9L)).thenThrow(new BusinessException(404, "备份文件已不存在，请重新备份"));

        ResponseEntity<?> response = controller.downloadBackup(9L);

        assertEquals(404, response.getStatusCode().value());
        Result<?> body = assertInstanceOf(Result.class, response.getBody());
        assertEquals(404, body.getCode());
        assertEquals("备份文件已不存在，请重新备份", body.getMessage());
    }

    /** 非 4xx 的业务码（默认 500）不能被当成客户端错误透传出去。 */
    @Test
    void downloadBackup_mapsNonClientErrorCodeToHttp500() {
        when(backupService.downloadBackup(11L)).thenThrow(new BusinessException("读取备份文件失败: disk I/O"));

        ResponseEntity<?> response = controller.downloadBackup(11L);

        assertEquals(500, response.getStatusCode().value());
        Result<?> body = assertInstanceOf(Result.class, response.getBody());
        assertEquals(500, body.getCode());
    }

    /** 成功路径不受影响：仍是 octet-stream + attachment + 精确 Content-Length。 */
    @Test
    void downloadBackup_stillStreamsFileOnSuccess() throws Exception {
        Path file = tempDir.resolve("backup_success.sql");
        Files.writeString(file, "-- dump\nselect 1;\n", StandardCharsets.UTF_8);
        when(backupService.downloadBackup(5L)).thenReturn(file);

        ResponseEntity<?> response = controller.downloadBackup(5L);

        assertEquals(200, response.getStatusCode().value());
        assertEquals(MediaType.APPLICATION_OCTET_STREAM, response.getHeaders().getContentType());
        assertEquals(Files.size(file), response.getHeaders().getContentLength());
        String disposition = response.getHeaders().getFirst(HttpHeaders.CONTENT_DISPOSITION);
        assertNotNull(disposition);
        assertTrue(disposition.contains("attachment"), disposition);
        assertTrue(disposition.contains("backup_success.sql"), disposition);
        Resource resource = assertInstanceOf(Resource.class, response.getBody());
        assertEquals("-- dump\nselect 1;\n",
                new String(resource.getInputStream().readAllBytes(), StandardCharsets.UTF_8));
    }
}
