package com.magicsqlai.controller;

import com.magicsqlai.common.BusinessException;
import com.magicsqlai.dto.DataExportRequest;
import com.magicsqlai.service.AuditLogService;
import com.magicsqlai.service.DataExportService;
import com.magicsqlai.vo.DataExportEstimateVO;
import com.magicsqlai.vo.DataExportTaskVO;
import com.magicsqlai.vo.PageResult;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.autoconfigure.web.servlet.AutoConfigureMockMvc;
import org.springframework.boot.test.autoconfigure.web.servlet.WebMvcTest;
import org.springframework.boot.test.mock.mockito.MockBean;
import org.springframework.http.HttpHeaders;
import org.springframework.http.MediaType;
import org.springframework.test.context.ActiveProfiles;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.MvcResult;

import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.Collections;

import static org.junit.jupiter.api.Assertions.assertArrayEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertNotNull;
import static org.junit.jupiter.api.Assertions.assertTrue;
import static org.mockito.ArgumentMatchers.*;
import static org.mockito.Mockito.doNothing;
import static org.mockito.Mockito.when;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.*;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.content;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.header;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

@WebMvcTest(DataExportController.class)
@AutoConfigureMockMvc
@ActiveProfiles("test")
class DataExportControllerTest {

    @Autowired
    private MockMvc mockMvc;

    @MockBean
    private DataExportService dataExportService;

    @MockBean
    private AuditLogService auditLogService;

    @TempDir
    Path tempDir;

    @Test
    void estimate_shouldReturnEstimate() throws Exception {
        DataExportEstimateVO estimate = DataExportEstimateVO.builder()
                .estimatedRows(100L)
                .build();
        when(dataExportService.estimate(any(DataExportRequest.class))).thenReturn(estimate);

        mockMvc.perform(post("/api/data-export/estimate")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"dataSourceId\":1,\"sourceType\":\"table\",\"format\":\"xlsx\"}"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.estimatedRows").value(100));
    }

    @Test
    void createTask_shouldReturnTask() throws Exception {
        DataExportTaskVO task = DataExportTaskVO.builder()
                .taskId("T-1")
                .build();
        when(dataExportService.createTask(any(DataExportRequest.class))).thenReturn(task);

        mockMvc.perform(post("/api/data-export/tasks")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"dataSourceId\":1,\"sourceType\":\"table\",\"format\":\"xlsx\"}"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.taskId").value("T-1"));
    }

    @Test
    void listTasks_shouldReturnPage() throws Exception {
        PageResult<DataExportTaskVO> page = new PageResult<>();
        page.setRecords(Collections.emptyList());
        page.setTotal(0L);
        when(dataExportService.listTasks(any(), any(), any(), anyInt(), anyInt())).thenReturn(page);

        mockMvc.perform(get("/api/data-export/tasks"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.total").value(0));
    }

    @Test
    void getTask_shouldReturnTask() throws Exception {
        DataExportTaskVO task = DataExportTaskVO.builder()
                .taskId("T-1")
                .build();
        when(dataExportService.getTask("T-1")).thenReturn(task);

        mockMvc.perform(get("/api/data-export/tasks/T-1"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.taskId").value("T-1"));
    }

    @Test
    void deleteTask_shouldSucceed() throws Exception {
        doNothing().when(dataExportService).deleteTask("T-1");

        mockMvc.perform(delete("/api/data-export/tasks/T-1"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.code").value(200));
    }

    /**
     * 下载不存在的任务必须回真实 404 + JSON 错误体。
     *
     * <p>此前异常交给 GlobalExceptionHandler，按项目约定回 HTTP 200 + body code≠200；
     * 下载类客户端（Electron downloadFileToUserPath 只在非 2xx 时解析错误体）会把这段
     * JSON 当成导出内容存成 .xlsx / .csv 文件。
     */
    @Test
    void download_returnsHttp404WithJsonBodyWhenTaskMissing() throws Exception {
        when(dataExportService.getTask("missing"))
                .thenThrow(new BusinessException(404, "导出任务不存在: missing"));

        mockMvc.perform(get("/api/data-export/download/missing"))
                .andExpect(status().isNotFound())
                .andExpect(content().contentTypeCompatibleWith(MediaType.APPLICATION_JSON))
                .andExpect(jsonPath("$.code").value(404))
                .andExpect(jsonPath("$.message").value("导出任务不存在: missing"))
                .andExpect(jsonPath("$.data").doesNotExist())
                // 错误响应不能带附件头，否则客户端仍会把它当文件保存
                .andExpect(header().doesNotExist(HttpHeaders.CONTENT_DISPOSITION));
    }

    /** 任务存在但文件还没生成完，同样是 404——对调用方都是「拿不到文件」。 */
    @Test
    void download_returnsHttp404WhenFileNotReady() throws Exception {
        when(dataExportService.getTask("T-2")).thenReturn(DataExportTaskVO.builder()
                .taskId("T-2")
                .fileName("orders.xlsx")
                .build());
        when(dataExportService.getTaskFile("T-2"))
                .thenThrow(new BusinessException(404, "导出文件尚未生成完成"));

        mockMvc.perform(get("/api/data-export/download/T-2"))
                .andExpect(status().isNotFound())
                .andExpect(content().contentTypeCompatibleWith(MediaType.APPLICATION_JSON))
                .andExpect(jsonPath("$.code").value(404))
                .andExpect(jsonPath("$.message").value("导出文件尚未生成完成"))
                .andExpect(header().doesNotExist(HttpHeaders.CONTENT_DISPOSITION));
    }

    /** 非 4xx 的业务码（默认 500）不能被当成客户端错误透传出去。 */
    @Test
    void download_mapsNonClientErrorCodeToHttp500() throws Exception {
        when(dataExportService.getTask("T-3"))
                .thenThrow(new BusinessException("内部导出组件故障"));

        mockMvc.perform(get("/api/data-export/download/T-3"))
                .andExpect(status().isInternalServerError())
                .andExpect(content().contentTypeCompatibleWith(MediaType.APPLICATION_JSON))
                .andExpect(jsonPath("$.code").value(500))
                .andExpect(header().doesNotExist(HttpHeaders.CONTENT_DISPOSITION));
    }

    /** 成功路径：octet-stream + RFC 5987 附件名 + 精确 Content-Length + 原样字节。 */
    @Test
    void download_streamsFileOnSuccess() throws Exception {
        Path file = tempDir.resolve("export.csv");
        String content = "id,name\n1,张三\n";
        Files.writeString(file, content, StandardCharsets.UTF_8);
        when(dataExportService.getTask("T-4")).thenReturn(DataExportTaskVO.builder()
                .taskId("T-4")
                .fileName("订单 导出.csv")
                .build());
        when(dataExportService.getTaskFile("T-4")).thenReturn(file);

        MvcResult result = mockMvc.perform(get("/api/data-export/download/T-4"))
                .andExpect(status().isOk())
                // 用 compatibleWith：容器会补 ;charset=UTF-8，精确匹配会假红
                .andExpect(content().contentTypeCompatibleWith(MediaType.APPLICATION_OCTET_STREAM))
                .andExpect(header().longValue(HttpHeaders.CONTENT_LENGTH, Files.size(file)))
                .andReturn();

        String disposition = result.getResponse().getHeader(HttpHeaders.CONTENT_DISPOSITION);
        assertNotNull(disposition);
        assertTrue(disposition.startsWith("attachment"), disposition);
        // 中文名与空格都要按 RFC 5987 编码，且空格是 %20 而非 +
        assertTrue(disposition.contains("filename*=UTF-8''"), disposition);
        assertTrue(disposition.contains("%20"), disposition);
        assertFalse(disposition.contains("+"), disposition);
        assertArrayEquals(content.getBytes(StandardCharsets.UTF_8),
                result.getResponse().getContentAsByteArray());
    }

    /**
     * 任务没有 fileName 时回退到磁盘文件名，而不是 NPE。
     *
     * <p>原实现直接 {@code URLEncoder.encode(task.getFileName(), ...)}，
     * fileName 为 null 会抛 NPE 变成 HTTP 500，且错误体照样会被落盘。
     */
    @Test
    void download_fallsBackToDiskFileNameWhenTaskFileNameNull() throws Exception {
        Path file = tempDir.resolve("fallback.csv");
        Files.writeString(file, "x\n", StandardCharsets.UTF_8);
        when(dataExportService.getTask("T-5")).thenReturn(DataExportTaskVO.builder()
                .taskId("T-5")
                .build());
        when(dataExportService.getTaskFile("T-5")).thenReturn(file);

        MvcResult result = mockMvc.perform(get("/api/data-export/download/T-5"))
                .andExpect(status().isOk())
                .andReturn();

        String disposition = result.getResponse().getHeader(HttpHeaders.CONTENT_DISPOSITION);
        assertNotNull(disposition);
        assertTrue(disposition.contains("fallback.csv"), disposition);
    }
}
