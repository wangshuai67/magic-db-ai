package com.magicsqlai.controller;

import com.magicsqlai.dto.DataSourceBatchFolderDTO;
import com.magicsqlai.dto.DataSourceBatchIdsDTO;
import com.magicsqlai.service.DataSourceBatchService;
import com.magicsqlai.service.DataSourceService;
import com.magicsqlai.service.ImportService;
import com.magicsqlai.vo.DataSourceBatchItemVO;
import com.magicsqlai.vo.DataSourceBatchResultVO;
import com.magicsqlai.vo.DataSourceVO;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.http.MediaType;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.setup.MockMvcBuilders;

import java.util.List;

import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.delete;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.put;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

class DataSourceControllerBatchOperationsTest {

    private DataSourceBatchService batchService;
    private MockMvc mockMvc;

    @BeforeEach
    void setUp() {
        batchService = mock(DataSourceBatchService.class);
        DataSourceController controller = new DataSourceController(
                mock(DataSourceService.class), batchService, mock(ImportService.class));
        mockMvc = MockMvcBuilders.standaloneSetup(controller).build();
    }

    @Test
    void exposesDuplicateContract() throws Exception {
        DataSourceVO duplicate = new DataSourceVO();
        duplicate.setId(12L);
        duplicate.setName("orders 副本");
        when(batchService.duplicate(7L)).thenReturn(duplicate);

        mockMvc.perform(post("/api/datasource/7/duplicate"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.code").value(200))
                .andExpect(jsonPath("$.data.id").value(12))
                .andExpect(jsonPath("$.data.name").value("orders 副本"));

        verify(batchService).duplicate(7L);
    }

    @Test
    void exposesBatchTestWithPerItemResults() throws Exception {
        when(batchService.testConnections(any(DataSourceBatchIdsDTO.class)))
                .thenReturn(result(new DataSourceBatchItemVO(1L, "one", true, "连接成功"),
                        new DataSourceBatchItemVO(2L, null, false, "数据源不存在")));

        mockMvc.perform(post("/api/datasource/batch/test")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"ids\":[1,2]}"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.total").value(2))
                .andExpect(jsonPath("$.data.success").value(1))
                .andExpect(jsonPath("$.data.failed").value(1))
                .andExpect(jsonPath("$.data.items[0].message").value("连接成功"))
                .andExpect(jsonPath("$.data.items[1].message").value("数据源不存在"));
    }

    @Test
    void exposesDedicatedBatchFolderContract() throws Exception {
        when(batchService.updateFolder(any(DataSourceBatchFolderDTO.class)))
                .thenReturn(result(new DataSourceBatchItemVO(1L, "one", true, "文件夹已更新")));

        mockMvc.perform(put("/api/datasource/batch/folder")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"ids\":[1],\"folderPath\":\"生产/MySQL\"}"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.items[0].message").value("文件夹已更新"));

        verify(batchService).updateFolder(any(DataSourceBatchFolderDTO.class));
    }

    @Test
    void exposesBatchDeleteContractWithRequestBody() throws Exception {
        when(batchService.delete(any(DataSourceBatchIdsDTO.class)))
                .thenReturn(result(new DataSourceBatchItemVO(1L, "one", true, "数据源已删除")));

        mockMvc.perform(delete("/api/datasource/batch")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"ids\":[1]}"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.success").value(1))
                .andExpect(jsonPath("$.data.items[0].message").value("数据源已删除"));

        verify(batchService).delete(any(DataSourceBatchIdsDTO.class));
    }

    private DataSourceBatchResultVO result(DataSourceBatchItemVO... items) {
        return DataSourceBatchResultVO.of(List.of(items));
    }
}
