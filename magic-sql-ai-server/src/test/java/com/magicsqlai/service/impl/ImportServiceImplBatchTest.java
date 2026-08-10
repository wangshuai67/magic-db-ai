package com.magicsqlai.service.impl;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.magicsqlai.common.BusinessException;
import com.magicsqlai.dto.BatchImportDTO;
import com.magicsqlai.dto.DataSourceDTO;
import com.magicsqlai.service.DataSourceService;
import com.magicsqlai.vo.ImportResultVO;
import org.junit.jupiter.api.Test;
import org.mockito.ArgumentCaptor;

import java.util.List;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.doAnswer;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.times;
import static org.mockito.Mockito.verify;

class ImportServiceImplBatchTest {

    @Test
    void shouldContinueCreatingRemainingConnectionsWhenOneItemFails() {
        DataSourceService dataSourceService = mock(DataSourceService.class);
        doAnswer(invocation -> {
            DataSourceDTO dto = invocation.getArgument(0);
            if ("duplicate".equals(dto.getName())) {
                throw new BusinessException("连接名称已存在");
            }
            return null;
        }).when(dataSourceService).create(any(DataSourceDTO.class));
        ImportServiceImpl service = new ImportServiceImpl(dataSourceService, new ObjectMapper());

        BatchImportDTO request = new BatchImportDTO();
        request.setVersion(1);
        request.setSource("magic-sql-ai-client");
        request.setConnections(List.of(
                dataSource("dev-db", "dev"),
                dataSource("duplicate", "prod"),
                dataSource("uat-db", "uat")));

        ImportResultVO result = service.importBatch(request);

        assertEquals(2, result.getSuccess());
        assertEquals(1, result.getFailed());
        assertEquals(List.of("dev-db", "uat-db"), result.getNames());
        assertEquals(List.of("duplicate: 连接名称已存在"), result.getErrors());

        ArgumentCaptor<DataSourceDTO> captor = ArgumentCaptor.forClass(DataSourceDTO.class);
        verify(dataSourceService, times(3)).create(captor.capture());
        assertEquals(List.of("dev-db", "duplicate", "uat-db"),
                captor.getAllValues().stream().map(DataSourceDTO::getName).toList());
    }

    @Test
    void shouldCountNullConnectionAsFailureAndContinueWithRemainingConnections() {
        DataSourceService dataSourceService = mock(DataSourceService.class);
        ImportServiceImpl service = new ImportServiceImpl(dataSourceService, new ObjectMapper());

        BatchImportDTO request = new BatchImportDTO();
        request.setConnections(java.util.Arrays.asList(null, dataSource("prod-db", "prod")));

        ImportResultVO result = service.importBatch(request);

        assertEquals(1, result.getSuccess());
        assertEquals(1, result.getFailed());
        assertEquals(List.of("prod-db"), result.getNames());
        assertEquals(List.of("第 1 条连接: 连接配置不能为空"), result.getErrors());
        verify(dataSourceService, times(1)).create(request.getConnections().get(1));
    }

    private DataSourceDTO dataSource(String name, String environment) {
        DataSourceDTO dto = new DataSourceDTO();
        dto.setName(name);
        dto.setDbType("MYSQL");
        dto.setEnvironment(environment);
        return dto;
    }
}
