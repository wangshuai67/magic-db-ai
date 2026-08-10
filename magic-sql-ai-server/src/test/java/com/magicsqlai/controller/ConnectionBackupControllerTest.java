package com.magicsqlai.controller;

import com.magicsqlai.common.GlobalExceptionHandler;
import com.magicsqlai.dto.backup.ConnectionBackupInspectResponse;
import com.magicsqlai.dto.backup.ConnectionBackupRestoreResult;
import com.magicsqlai.service.ConnectionBackupRestoreService;
import com.magicsqlai.service.ConnectionBackupService;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.ObjectProvider;
import org.springframework.http.MediaType;
import org.springframework.mock.web.MockMultipartFile;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.setup.MockMvcBuilders;

import java.nio.charset.StandardCharsets;
import java.util.List;

import static org.junit.jupiter.api.Assertions.assertArrayEquals;
import static org.mockito.AdditionalMatchers.aryEq;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.argThat;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.multipart;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.header;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

class ConnectionBackupControllerTest {

    private ConnectionBackupService backupService;
    private ConnectionBackupRestoreService restoreService;
    private ObjectProvider<ConnectionBackupRestoreService> restoreProvider;
    private MockMvc mockMvc;

    @BeforeEach
    @SuppressWarnings("unchecked")
    void setUp() {
        backupService = mock(ConnectionBackupService.class);
        restoreService = mock(ConnectionBackupRestoreService.class);
        restoreProvider = mock(ObjectProvider.class);
        ConnectionBackupController controller = new ConnectionBackupController(backupService, restoreProvider);
        mockMvc = MockMvcBuilders.standaloneSetup(controller)
                .setControllerAdvice(new GlobalExceptionHandler())
                .build();
    }

    @Test
    void exportReturnsEncryptedEnvelopeAsAttachment() throws Exception {
        byte[] envelope = "{\"format\":\"magicdb-backup\"}".getBytes(StandardCharsets.UTF_8);
        when(backupService.exportBackup(any())).thenReturn(envelope);

        byte[] body = mockMvc.perform(post("/api/datasource/backup/export")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"passphrase\":\"pw\",\"clientMetadata\":{\"favorites\":[1]}}"))
                .andExpect(status().isOk())
                .andExpect(header().string("Content-Type", MediaType.APPLICATION_OCTET_STREAM_VALUE))
                .andExpect(header().string("Content-Disposition",
                        org.hamcrest.Matchers.containsString("magicdb-backup-")))
                .andReturn().getResponse().getContentAsByteArray();

        assertArrayEquals(envelope, body);
        verify(backupService).exportBackup(argThat(request ->
                "pw".equals(request.getPassphrase()) && request.getClientMetadata() != null));
    }

    @Test
    void inspectPassesFileBytesAndPassphraseToService() throws Exception {
        ConnectionBackupInspectResponse preview = new ConnectionBackupInspectResponse();
        preview.setDataSourceCount(2);
        preview.setSshProfileCount(1);
        preview.setFingerprint("abc123");
        preview.setConflicts(List.of());
        when(backupService.inspectBackup(any(byte[].class), any(char[].class))).thenReturn(preview);

        MockMultipartFile file = new MockMultipartFile(
                "file", "backup.json", MediaType.APPLICATION_OCTET_STREAM_VALUE, "envelope-bytes".getBytes());

        mockMvc.perform(multipart("/api/datasource/backup/inspect")
                        .file(file)
                        .param("passphrase", "secret-passphrase"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.code").value(200))
                .andExpect(jsonPath("$.data.dataSourceCount").value(2))
                .andExpect(jsonPath("$.data.sshProfileCount").value(1))
                .andExpect(jsonPath("$.data.fingerprint").value("abc123"));

        verify(backupService).inspectBackup(
                aryEq("envelope-bytes".getBytes()),
                argThat(chars -> "secret-passphrase".equals(new String(chars))));
    }

    @Test
    void restoreDelegatesToRestoreServiceWhenAvailable() throws Exception {
        when(restoreProvider.getIfAvailable()).thenReturn(restoreService);
        ConnectionBackupRestoreResult result = new ConnectionBackupRestoreResult();
        result.setDataSourcesCreated(3);
        result.setDataSourcesUpdated(1);
        result.setMessages(List.of("ok"));
        when(restoreService.restore(any(byte[].class), any(char[].class))).thenReturn(result);

        MockMultipartFile file = new MockMultipartFile(
                "file", "backup.json", MediaType.APPLICATION_OCTET_STREAM_VALUE, "envelope-bytes".getBytes());

        mockMvc.perform(multipart("/api/datasource/backup/restore")
                        .file(file)
                        .param("passphrase", "pw"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.code").value(200))
                .andExpect(jsonPath("$.data.dataSourcesCreated").value(3))
                .andExpect(jsonPath("$.data.dataSourcesUpdated").value(1));

        verify(restoreService).restore(
                aryEq("envelope-bytes".getBytes()),
                argThat(chars -> "pw".equals(new String(chars))));
    }

    @Test
    void restoreReportsNotReadyWhenRestoreServiceMissing() throws Exception {
        when(restoreProvider.getIfAvailable()).thenReturn(null);

        MockMultipartFile file = new MockMultipartFile(
                "file", "backup.json", MediaType.APPLICATION_OCTET_STREAM_VALUE, "envelope-bytes".getBytes());

        mockMvc.perform(multipart("/api/datasource/backup/restore")
                        .file(file)
                        .param("passphrase", "pw"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.code").value(500))
                .andExpect(jsonPath("$.message").value("连接备份恢复功能尚未就绪"));
    }

    @Test
    void exportRejectsMissingPassphraseWithValidationError() throws Exception {
        mockMvc.perform(post("/api/datasource/backup/export")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{}"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.code").value(400))
                .andExpect(jsonPath("$.message").value("备份口令不能为空"));
    }
}
