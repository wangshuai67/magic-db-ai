package com.magicsqlai.controller;

import com.magicsqlai.entity.SavedQuery;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.autoconfigure.web.servlet.AutoConfigureMockMvc;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.http.MediaType;
import org.springframework.test.context.ActiveProfiles;
import org.springframework.test.web.servlet.MockMvc;

import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.*;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

@SpringBootTest
@AutoConfigureMockMvc
@ActiveProfiles("test")
class SavedQueryControllerTest {

    @Autowired
    private MockMvc mockMvc;

    @Test
    void shouldCrudSavedQuery() throws Exception {
        String createJson = """
                {
                  "name": "test-query",
                  "sqlContent": "SELECT 1",
                  "dataSourceId": 1,
                  "databaseName": "testdb"
                }
                """;

        String response = mockMvc.perform(post("/api/saved-queries")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(createJson))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.code").value(200))
                .andExpect(jsonPath("$.data.name").value("test-query"))
                .andReturn().getResponse().getContentAsString();

        Integer id = com.jayway.jsonpath.JsonPath.read(response, "$.data.id");

        mockMvc.perform(get("/api/saved-queries?dataSourceId=1"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data[0].name").value("test-query"));

        mockMvc.perform(put("/api/saved-queries/{id}", id)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(createJson.replace("test-query", "updated-query")))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.name").value("updated-query"));

        mockMvc.perform(delete("/api/saved-queries/{id}", id))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.code").value(200));

        mockMvc.perform(get("/api/saved-queries?dataSourceId=1"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.length()").value(0));
    }
}
