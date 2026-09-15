package com.magicsqlai.controller;

import com.magicsqlai.common.GlobalExceptionHandler;
import com.magicsqlai.dto.AiChatHistoryQueryDTO;
import com.magicsqlai.entity.AiChatHistory;
import com.magicsqlai.service.AiChatHistoryService;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.mockito.ArgumentCaptor;
import org.springframework.http.MediaType;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.setup.MockMvcBuilders;

import java.util.List;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

/**
 * AI 会话历史 HTTP 入口的协议层契约测试：query 组装 list+total、delete 透传 id 列表，
 * 服务层全部用替身，不起 Spring 上下文。
 */
@DisplayName("AI 会话历史控制器 HTTP 契约")
class AiChatHistoryControllerTest {

    private AiChatHistoryService service;
    private MockMvc mockMvc;

    @BeforeEach
    void setUp() {
        service = mock(AiChatHistoryService.class);
        mockMvc = MockMvcBuilders.standaloneSetup(new AiChatHistoryController(service))
                .setControllerAdvice(new GlobalExceptionHandler())
                .build();
    }

    @Test
    @DisplayName("query 返回 list 与 total 组装结构并透传筛选条件")
    void queryReturnsListAndTotal() throws Exception {
        AiChatHistory row = new AiChatHistory();
        row.setId(11L);
        row.setScene("workbench");
        row.setQuestion("查订单");
        row.setAnswer("SELECT * FROM orders");
        when(service.query(any(AiChatHistoryQueryDTO.class))).thenReturn(List.of(row));
        when(service.count(any(AiChatHistoryQueryDTO.class))).thenReturn(1L);

        mockMvc.perform(post("/api/ai-chat-history/query")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"scene\":\"workbench\",\"keyword\":\"订单\",\"pageNum\":2,\"pageSize\":10}"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.code").value(200))
                .andExpect(jsonPath("$.data.total").value(1))
                .andExpect(jsonPath("$.data.list.length()").value(1))
                .andExpect(jsonPath("$.data.list[0].id").value(11))
                .andExpect(jsonPath("$.data.list[0].scene").value("workbench"))
                .andExpect(jsonPath("$.data.list[0].question").value("查订单"))
                .andExpect(jsonPath("$.data.list[0].answer").value("SELECT * FROM orders"));

        ArgumentCaptor<AiChatHistoryQueryDTO> captor = ArgumentCaptor.forClass(AiChatHistoryQueryDTO.class);
        verify(service).query(captor.capture());
        assertThat(captor.getValue().getScene()).isEqualTo("workbench");
        assertThat(captor.getValue().getKeyword()).isEqualTo("订单");
        assertThat(captor.getValue().getPageNum()).isEqualTo(2);
        assertThat(captor.getValue().getPageSize()).isEqualTo(10);
    }

    @Test
    @DisplayName("query 空结果返回空列表与 0，不返回 null")
    void queryEmptyResult() throws Exception {
        when(service.query(any(AiChatHistoryQueryDTO.class))).thenReturn(List.of());
        when(service.count(any(AiChatHistoryQueryDTO.class))).thenReturn(0L);

        mockMvc.perform(post("/api/ai-chat-history/query")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{}"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.total").value(0))
                .andExpect(jsonPath("$.data.list.length()").value(0));
    }

    @Test
    @DisplayName("delete 透传 id 列表并返回成功")
    void deletePassesIds() throws Exception {
        mockMvc.perform(post("/api/ai-chat-history/delete")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("[1,2,3]"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.code").value(200));

        @SuppressWarnings("unchecked")
        ArgumentCaptor<List<Long>> captor = ArgumentCaptor.forClass(List.class);
        verify(service).batchDelete(captor.capture());
        assertThat(captor.getValue()).containsExactly(1L, 2L, 3L);
    }
}
