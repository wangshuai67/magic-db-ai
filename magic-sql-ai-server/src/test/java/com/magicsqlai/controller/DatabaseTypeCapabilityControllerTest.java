package com.magicsqlai.controller;

import com.magicsqlai.enums.DbTypeEnum;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.setup.MockMvcBuilders;

import java.util.Arrays;

import static org.hamcrest.Matchers.containsInAnyOrder;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

class DatabaseTypeCapabilityControllerTest {

    private MockMvc mockMvc;

    @BeforeEach
    void setUp() {
        mockMvc = MockMvcBuilders.standaloneSetup(new DatabaseTypeController()).build();
    }

    @Test
    void returnsCapabilityEntryForEverySupportedType() throws Exception {
        String[] expectedTypes = DbTypeEnum.getSupportedTypes().stream()
                .map(Enum::name)
                .toArray(String[]::new);

        mockMvc.perform(get("/api/db-types/capabilities"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.code").value(200))
                .andExpect(jsonPath("$.data.length()").value(expectedTypes.length))
                .andExpect(jsonPath("$.data[*].databaseType", containsInAnyOrder(expectedTypes)));
    }

    @Test
    void returnsOneKnownCapabilityWithReasons() throws Exception {
        mockMvc.perform(get("/api/db-types/capabilities/SQLITE"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.databaseType").value("SQLITE"))
                .andExpect(jsonPath("$.data.knownType").value(true))
                .andExpect(jsonPath("$.data.schemaStrategy").value("FLAT"))
                .andExpect(jsonPath("$.data.features.tableDataEdit.supported").value(true))
                .andExpect(jsonPath("$.data.features.routineExecution.supported").value(false))
                .andExpect(jsonPath("$.data.features.routineExecution.reason").isNotEmpty());
    }

    @Test
    void returnsFailClosedDtoForUnknownType() throws Exception {
        mockMvc.perform(get("/api/db-types/capabilities/FutureDB"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.databaseType").value("FUTUREDB"))
                .andExpect(jsonPath("$.data.knownType").value(false))
                .andExpect(jsonPath("$.data.schemaStrategy").value("FLAT"))
                .andExpect(jsonPath("$.data.features.tableDataEdit.supported").value(false))
                .andExpect(jsonPath("$.data.features.ddl.supported").value(false))
                .andExpect(jsonPath("$.data.features.exportData.supported").value(false))
                .andExpect(jsonPath("$.data.features.cancelQuery.reason").value(org.hamcrest.Matchers.containsString("FutureDB")));
    }
}
