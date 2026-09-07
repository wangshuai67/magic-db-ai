package com.magicsqlai.controller;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.magicsqlai.entity.DataSyncProfile;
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
import static org.mockito.Mockito.*;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

class DataSyncProfileControllerTest {

    @Test
    void saveSyncProfilePersistsAndReturnsIndependentSchemas() throws Exception {
        DataSyncProfileMapper syncMapper = mock(DataSyncProfileMapper.class);
        AtomicReference<DataSyncProfile> inserted = new AtomicReference<>();
        when(syncMapper.insert(any(DataSyncProfile.class))).thenAnswer(invocation -> {
            DataSyncProfile entity = invocation.getArgument(0);
            entity.setId(11L);
            inserted.set(entity);
            return 1;
        });
        when(syncMapper.selectById(11L)).thenAnswer(invocation -> inserted.get());

        ProfileController controller = new ProfileController(
                syncMapper, mock(DataTransferProfileMapper.class), new ObjectMapper());
        MockMvc mockMvc = MockMvcBuilders.standaloneSetup(controller).build();

        mockMvc.perform(post("/api/profile/sync")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("""
                                {
                                  "name": "compare-cross-schema",
                                  "sourceDatasourceId": 1,
                                  "sourceDatabase": "source_db",
                                  "sourceSchemaName": "source_schema",
                                  "targetDatasourceId": 2,
                                  "targetDatabase": "target_db",
                                  "targetSchemaName": "target_schema",
                                  "tableNames": ["orders"]
                                }
                                """))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.sourceSchemaName").value("source_schema"))
                .andExpect(jsonPath("$.data.targetSchemaName").value("target_schema"));

        ArgumentCaptor<DataSyncProfile> captor = ArgumentCaptor.forClass(DataSyncProfile.class);
        verify(syncMapper).insert(captor.capture());
        assertEquals("source_schema", captor.getValue().getSourceSchemaName());
        assertEquals("target_schema", captor.getValue().getTargetSchemaName());
    }
}
