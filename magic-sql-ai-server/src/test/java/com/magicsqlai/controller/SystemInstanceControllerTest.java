package com.magicsqlai.controller;

import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.autoconfigure.web.servlet.AutoConfigureMockMvc;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.test.context.ActiveProfiles;
import org.springframework.test.web.servlet.MockMvc;

import static org.hamcrest.Matchers.nullValue;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

@SpringBootTest
@AutoConfigureMockMvc
@ActiveProfiles("test")
class SystemInstanceControllerTest {

    private static final String TOKEN_PROPERTY = "magic.startup.token";

    @Autowired
    private MockMvc mockMvc;

    @AfterEach
    void cleanup() {
        System.clearProperty(TOKEN_PROPERTY);
    }

    @Test
    void shouldReturnNullTokenWhenNotConfigured() throws Exception {
        System.clearProperty(TOKEN_PROPERTY);
        mockMvc.perform(get("/api/system/instance"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.code").value(200))
                .andExpect(jsonPath("$.data.startupToken").value(nullValue()))
                .andExpect(jsonPath("$.data.pid").isNumber());
    }

    @Test
    void shouldReturnConfiguredToken() throws Exception {
        System.setProperty(TOKEN_PROPERTY, "test-token-abc123");
        mockMvc.perform(get("/api/system/instance"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.code").value(200))
                .andExpect(jsonPath("$.data.startupToken").value("test-token-abc123"))
                .andExpect(jsonPath("$.data.pid").isNumber());
    }

    @Test
    void shouldRejectShutdownWithoutStartupToken() throws Exception {
        System.setProperty(TOKEN_PROPERTY, "expected-token");
        mockMvc.perform(post("/api/system/shutdown"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.code").value(403))
                .andExpect(jsonPath("$.message").value("Invalid startup token"));
    }

    @Test
    void shouldRejectShutdownWithWrongStartupToken() throws Exception {
        System.setProperty(TOKEN_PROPERTY, "expected-token");
        mockMvc.perform(post("/api/system/shutdown")
                        .header("X-Magic-Startup-Token", "wrong-token"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.code").value(403))
                .andExpect(jsonPath("$.message").value("Invalid startup token"));
    }

}
