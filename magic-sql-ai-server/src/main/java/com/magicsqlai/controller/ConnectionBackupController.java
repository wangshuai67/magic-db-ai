package com.magicsqlai.controller;

import com.magicsqlai.common.BusinessException;
import com.magicsqlai.common.Result;
import com.magicsqlai.dto.backup.ConnectionBackupExportRequest;
import com.magicsqlai.dto.backup.ConnectionBackupInspectResponse;
import com.magicsqlai.dto.backup.ConnectionBackupRestoreResult;
import com.magicsqlai.service.ConnectionBackupRestoreService;
import com.magicsqlai.service.ConnectionBackupService;
import jakarta.validation.Valid;
import lombok.extern.slf4j.Slf4j;
import org.springframework.beans.factory.ObjectProvider;
import org.springframework.http.HttpHeaders;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RequestPart;
import org.springframework.web.bind.annotation.RestController;
import org.springframework.web.multipart.MultipartFile;

import java.io.IOException;
import java.time.LocalDateTime;
import java.time.format.DateTimeFormatter;

/**
 * 连接备份：加密导出 / 预览 / 恢复。
 */
@Slf4j
@RestController
@RequestMapping("/api/datasource/backup")
public class ConnectionBackupController {

    private final ConnectionBackupService connectionBackupService;
    private final ObjectProvider<ConnectionBackupRestoreService> restoreServiceProvider;

    public ConnectionBackupController(ConnectionBackupService connectionBackupService,
                                      ObjectProvider<ConnectionBackupRestoreService> restoreServiceProvider) {
        this.connectionBackupService = connectionBackupService;
        this.restoreServiceProvider = restoreServiceProvider;
    }

    @PostMapping("/export")
    public ResponseEntity<byte[]> export(@Valid @RequestBody ConnectionBackupExportRequest request) {
        log.info("[datasource-backup] export");
        byte[] envelope = connectionBackupService.exportBackup(request);
        String filename = "magicdb-backup-"
                + LocalDateTime.now().format(DateTimeFormatter.ofPattern("yyyyMMdd-HHmmss")) + ".json";
        log.info("[datasource-backup] export success bytes={}", envelope.length);
        return ResponseEntity.ok()
                .contentType(MediaType.APPLICATION_OCTET_STREAM)
                .header(HttpHeaders.CONTENT_DISPOSITION, "attachment; filename=\"" + filename + "\"")
                .body(envelope);
    }

    @PostMapping(value = "/inspect", consumes = MediaType.MULTIPART_FORM_DATA_VALUE)
    public Result<ConnectionBackupInspectResponse> inspect(@RequestPart("file") MultipartFile file,
                                                           @RequestParam("passphrase") String passphrase)
            throws IOException {
        log.info("[datasource-backup] inspect fileName={} size={}", file.getOriginalFilename(), file.getSize());
        ConnectionBackupInspectResponse result =
                connectionBackupService.inspectBackup(file.getBytes(), passphrase.toCharArray());
        log.info("[datasource-backup] inspect success dataSources={} sshProfiles={}",
                result.getDataSourceCount(), result.getSshProfileCount());
        return Result.success(result);
    }

    @PostMapping(value = "/restore", consumes = MediaType.MULTIPART_FORM_DATA_VALUE)
    public Result<ConnectionBackupRestoreResult> restore(@RequestPart("file") MultipartFile file,
                                                         @RequestParam("passphrase") String passphrase)
            throws IOException {
        log.info("[datasource-backup] restore fileName={} size={}", file.getOriginalFilename(), file.getSize());
        ConnectionBackupRestoreService restoreService = restoreServiceProvider.getIfAvailable();
        if (restoreService == null) {
            throw new BusinessException("连接备份恢复功能尚未就绪");
        }
        ConnectionBackupRestoreResult result = restoreService.restore(file.getBytes(), passphrase.toCharArray());
        log.info("[datasource-backup] restore success");
        return Result.success(result);
    }
}
