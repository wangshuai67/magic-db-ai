package com.magicsqlai.controller;

import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.autoconfigure.web.servlet.AutoConfigureMockMvc;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.test.context.ActiveProfiles;
import org.springframework.test.web.servlet.MockMvc;

import static org.hamcrest.Matchers.contains;
import static org.hamcrest.Matchers.hasItem;
import static org.hamcrest.Matchers.hasSize;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

@SpringBootTest
@AutoConfigureMockMvc
@ActiveProfiles("test")
class DatabaseTypeControllerTest {

    @Autowired
    private MockMvc mockMvc;

    @Test
    void shouldReturnSupportedDbTypeList() throws Exception {
        mockMvc.perform(get("/api/db-types"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.code").value(200))
                .andExpect(jsonPath("$.data", hasSize(98)))
                .andExpect(jsonPath("$.data[*].name", hasItem("MYSQL")))
                .andExpect(jsonPath("$.data[*].name", hasItem("POSTGRESQL")))
                .andExpect(jsonPath("$.data[*].name", hasItem("ORACLE")))
                .andExpect(jsonPath("$.data[*].name", hasItem("SQLSERVER")))
                .andExpect(jsonPath("$.data[*].name", hasItem("SQLITE")))
                .andExpect(jsonPath("$.data[*].name", hasItem("H2")))
                .andExpect(jsonPath("$.data[*].name", hasItem("IOTDB")))
                .andExpect(jsonPath("$.data[*].name", hasItem("CLOUDBERRY")))
                .andExpect(jsonPath("$.data[*].name", hasItem("SELECTDB")))
                .andExpect(jsonPath("$.data[*].name", hasItem("KWDB")))
                .andExpect(jsonPath("$.data[*].name", hasItem("GOLDENDB")))
                .andExpect(jsonPath("$.data[*].name", hasItem("TDSQL")))
                .andExpect(jsonPath("$.data[*].name", hasItem("POLARDB")))
                .andExpect(jsonPath("$.data[*].name", hasItem("GREATSQL")))
                .andExpect(jsonPath("$.data[*].name", hasItem("QUESTDB")))
                .andExpect(jsonPath("$.data[*].name", hasItem("MANTICORE")))
                .andExpect(jsonPath("$.data[*].name", hasItem("TRINO")))
                .andExpect(jsonPath("$.data[*].name", hasItem("SPARK")))
                .andExpect(jsonPath("$.data[*].name", org.hamcrest.Matchers.not(hasItem("MONGODB"))))
                .andExpect(jsonPath("$.data[?(@.name == 'MONGODB_NATIVE')].displayName", contains("MongoDB")))
                .andExpect(jsonPath("$.data[?(@.name == 'MONGODB_NATIVE')].driverClass", contains("")));
    }
}
