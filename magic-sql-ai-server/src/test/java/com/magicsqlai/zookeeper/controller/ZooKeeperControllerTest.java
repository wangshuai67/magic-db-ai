package com.magicsqlai.zookeeper.controller;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.magicsqlai.common.GlobalExceptionHandler;
import com.magicsqlai.dto.DataSourceDTO;
import com.magicsqlai.zookeeper.dto.ZooKeeperChildrenRequest;
import com.magicsqlai.zookeeper.dto.ZooKeeperCreateNodeRequest;
import com.magicsqlai.zookeeper.dto.ZooKeeperDeleteNodeRequest;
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
    void createAndDeleteEndpointsApplyDefaultsAndDelegate() throws Exception {
        mvc.perform(post("/api/zookeeper/node/create")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"dataSourceId\":9,\"path\":\"/new\",\"payload\":\"\","
                                + "\"productionConfirmation\":\"UPDATE PROD\"}"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.code").value(200));

        mvc.perform(post("/api/zookeeper/node/delete")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"dataSourceId\":9,\"path\":\"/new\",\"expectedVersion\":4,"
                                + "\"productionConfirmation\":\"UPDATE PROD\"}"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.code").value(200));

        verify(service).createNode(argThat((ZooKeeperCreateNodeRequest request) ->
                request.getDataSourceId() == 9L
                        && "/new".equals(request.getPath())
                        && "UTF8".equals(request.getEncoding())
                        && "".equals(request.getPayload())
                        && !request.isCreateParents()
                        && "UPDATE PROD".equals(request.getProductionConfirmation())));
        verify(service).deleteNode(argThat((ZooKeeperDeleteNodeRequest request) ->
                request.getDataSourceId() == 9L
                        && "/new".equals(request.getPath())
                        && request.getExpectedVersion() == 4
                        && !request.isRecursive()
                        && "UPDATE PROD".equals(request.getProductionConfirmation())));
    }

    @Test
    void deleteEndpointRequiresExpectedVersion() throws Exception {
        mvc.perform(post("/api/zookeeper/node/delete")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"dataSourceId\":9,\"path\":\"/config\"}"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.code").value(400));

        verifyNoInteractions(service);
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

    @Test
    void invalidPathEncodingAndBase64BusinessErrorsRemainBadRequests() throws Exception {
        doThrow(new com.magicsqlai.common.BusinessException(400, "Invalid ZooKeeper path: control character"))
                .when(service).readNode(any(ZooKeeperNodeRequest.class));
        doThrow(new com.magicsqlai.common.BusinessException(400,
                "ZooKeeper payload encoding must be UTF8 or BASE64"))
                .when(service).createNode(any(ZooKeeperCreateNodeRequest.class));
        doThrow(new com.magicsqlai.common.BusinessException(400, "ZooKeeper BASE64 payload is invalid"))
                .when(service).updateNode(any(ZooKeeperUpdateNodeRequest.class));

        mvc.perform(post("/api/zookeeper/node")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"dataSourceId\":9,\"path\":\"/bad\\u0001path\"}"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.code").value(400))
                .andExpect(jsonPath("$.message").value("Invalid ZooKeeper path: control character"));
        mvc.perform(post("/api/zookeeper/node/create")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"dataSourceId\":9,\"path\":\"/new\",\"encoding\":\"HEX\",\"payload\":\"00\"}"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.code").value(400))
                .andExpect(jsonPath("$.message", org.hamcrest.Matchers.containsString("UTF8 or BASE64")));
        mvc.perform(post("/api/zookeeper/node/update")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"dataSourceId\":9,\"path\":\"/new\",\"expectedVersion\":0,"
                                + "\"encoding\":\"BASE64\",\"payload\":\"not base64!\"}"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.code").value(400))
                .andExpect(jsonPath("$.message").value("ZooKeeper BASE64 payload is invalid"));
    }

    @Test
    void testConnectionFailureReturnsReadableErrorMessage() throws Exception {
        DataSourceDTO request = dataSource(null);
        when(service.testConnection(any(DataSourceDTO.class)))
                .thenThrow(new com.magicsqlai.common.BusinessException(
                        "ZooKeeper connection test failed: Connection refused"));

        mvc.perform(post("/api/zookeeper/test-connection")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(objectMapper.writeValueAsBytes(request)))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.code").value(500))
                .andExpect(jsonPath("$.message",
                        org.hamcrest.Matchers.containsString("Connection refused")));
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
