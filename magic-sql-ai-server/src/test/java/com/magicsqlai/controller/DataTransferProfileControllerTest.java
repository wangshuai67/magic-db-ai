package com.magicsqlai.controller;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.magicsqlai.entity.DataTransferProfile;
import com.magicsqlai.mapper.DataSyncProfileMapper;
import com.magicsqlai.mapper.DataTransferProfileMapper;
import org.junit.jupiter.api.Test;
import org.mockito.ArgumentCaptor;
import org.springframework.http.MediaType;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.setup.MockMvcBuilders;

import java.util.concurrent.atomic.AtomicReference;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

class DataTransferProfileControllerTest {

    @Test
    void saveTransferProfilePersistsAndReturnsIndependentSchemas() throws Exception {
        DataTransferProfileMapper transferMapper = mock(DataTransferProfileMapper.class);
        AtomicReference<DataTransferProfile> inserted = new AtomicReference<>();
        when(transferMapper.insert(any(DataTransferProfile.class))).thenAnswer(invocation -> {
            DataTransferProfile entity = invocation.getArgument(0);
            entity.setId(9L);
            inserted.set(entity);
            return 1;
        });
        when(transferMapper.selectById(9L)).thenAnswer(invocation -> inserted.get());

        ProfileController controller = new ProfileController(
                mock(DataSyncProfileMapper.class), transferMapper, new ObjectMapper());
        MockMvc mockMvc = MockMvcBuilders.standaloneSetup(controller).build();

        mockMvc.perform(post("/api/profile/transfer")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("""
                                {
                                  "name": "cross-schema",
                                  "sourceDatasourceId": 1,
                                  "sourceDatabase": "source_db",
                                  "sourceSchemaName": "source_schema",
                                  "targetDatasourceId": 2,
                                  "targetDatabase": "target_db",
                                  "targetSchemaName": "target_schema"
                                }
                                """))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.code").value(200))
                .andExpect(jsonPath("$.data.sourceSchemaName").value("source_schema"))
                .andExpect(jsonPath("$.data.targetSchemaName").value("target_schema"));

        ArgumentCaptor<DataTransferProfile> captor = ArgumentCaptor.forClass(DataTransferProfile.class);
        verify(transferMapper).insert(captor.capture());
        assertEquals("source_schema", captor.getValue().getSourceSchemaName());
        assertEquals("target_schema", captor.getValue().getTargetSchemaName());
    }
}
