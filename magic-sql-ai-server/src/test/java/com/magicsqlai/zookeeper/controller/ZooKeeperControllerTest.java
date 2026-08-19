package com.magicsqlai.zookeeper.controller;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.magicsqlai.common.GlobalExceptionHandler;
import com.magicsqlai.dto.DataSourceDTO;
import com.magicsqlai.zookeeper.dto.ZooKeeperChildrenRequest;
import com.magicsqlai.zookeeper.dto.ZooKeeperNodeRequest;
import com.magicsqlai.zookeeper.dto.ZooKeeperUpdateNodeRequest;
import com.magicsqlai.zookeeper.service.ZooKeeperService;
import com.magicsqlai.zookeeper.vo.ZooKeeperChildrenPageVO;
import com.magicsqlai.zookeeper.vo.ZooKeeperNodeVO;
import com.magicsqlai.zookeeper.vo.ZooKeeperUpdateResultVO;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.http.MediaType;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.setup.MockMvcBuilders;

import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.*;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

class ZooKeeperControllerTest {

    private ZooKeeperService service;
    private MockMvc mvc;
    private ObjectMapper objectMapper;

    @BeforeEach
    void setUp() {
        service = mock(ZooKeeperService.class);
        mvc = MockMvcBuilders.standaloneSetup(new ZooKeeperController(service))
                .setControllerAdvice(new GlobalExceptionHandler())
                .build();
        objectMapper = new ObjectMapper();
    }

    @Test
    void savedTestConnectionDelegatesByIdAndWrapsResult() throws Exception {
        DataSourceDTO request = dataSource(17L);
        when(service.testConnection(17L)).thenReturn(true);

        mvc.perform(post("/api/zookeeper/test-connection")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(objectMapper.writeValueAsBytes(request)))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.code").value(200))
                .andExpect(jsonPath("$.data").value(true));

        verify(service).testConnection(17L);
        verify(service, never()).testConnection(any(DataSourceDTO.class));
    }

    @Test
    void unsavedTestConnectionDelegatesFullDto() throws Exception {
        DataSourceDTO request = dataSource(null);
        when(service.testConnection(any(DataSourceDTO.class))).thenReturn(false);

        mvc.perform(post("/api/zookeeper/test-connection")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(objectMapper.writeValueAsBytes(request)))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.code").value(200))
                .andExpect(jsonPath("$.data").value(false));

        verify(service).testConnection(any(DataSourceDTO.class));
        verify(service, never()).testConnection(anyLong());
    }

    @Test
    void childrenEndpointValidatesAndDelegates() throws Exception {
        ZooKeeperChildrenPageVO response = new ZooKeeperChildrenPageVO();
        response.setPath("/");
        response.setHasMore(false);
        response.setChildren(java.util.List.of());
        when(service.children(any(ZooKeeperChildrenRequest.class))).thenReturn(response);

        mvc.perform(post("/api/zookeeper/children")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"dataSourceId\":9,\"path\":\"/\",\"limit\":50}"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.path").value("/"))
                .andExpect(jsonPath("$.data.hasMore").value(false));

        verify(service).children(argThat(request -> request.getDataSourceId() == 9L
                && request.getLimit() == 50 && "/".equals(request.getPath())));
    }

    @Test
    void childrenEndpointRejectsLimitAboveContract() throws Exception {
        mvc.perform(post("/api/zookeeper/children")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"dataSourceId\":9,\"path\":\"/\",\"limit\":1001}"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.code").value(400));

        verifyNoInteractions(service);
    }

    @Test
    void nodeAndUpdateEndpointsDelegateValidatedRequests() throws Exception {
        ZooKeeperNodeVO node = new ZooKeeperNodeVO();
        node.setPath("/config");
        node.setEncoding("UTF8");
        node.setPayload("old");
        when(service.readNode(any(ZooKeeperNodeRequest.class))).thenReturn(node);
        ZooKeeperUpdateResultVO updated = new ZooKeeperUpdateResultVO();
        updated.setPath("/config");
        when(service.updateNode(any(ZooKeeperUpdateNodeRequest.class))).thenReturn(updated);

        mvc.perform(post("/api/zookeeper/node")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"dataSourceId\":9,\"path\":\"/config\"}"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.payload").value("old"));

        mvc.perform(post("/api/zookeeper/node/update")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"dataSourceId\":9,\"path\":\"/config\","
                                + "\"expectedVersion\":2,\"encoding\":\"UTF8\","
                                + "\"payload\":\"new\"}"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.path").value("/config"));

        verify(service).readNode(any(ZooKeeperNodeRequest.class));
        verify(service).updateNode(argThat(request -> request.getExpectedVersion() == 2
                && "new".equals(request.getPayload())));
    }

    @Test
    void updateEndpointRequiresPayloadAndVersion() throws Exception {
        mvc.perform(post("/api/zookeeper/node/update")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"dataSourceId\":9,\"path\":\"/config\",\"encoding\":\"UTF8\"}"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.code").value(400));

        verifyNoInteractions(service);
    }

    private DataSourceDTO dataSource(Long id) {
        DataSourceDTO value = new DataSourceDTO();
        value.setId(id);
        value.setName("zk");
        value.setDbType("ZOOKEEPER");
        value.setHost("127.0.0.1");
        value.setPort(2181);
        return value;
    }
}
