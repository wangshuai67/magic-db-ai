package com.magicsqlai.controller;

import com.magicsqlai.common.Result;
import com.magicsqlai.dto.LocalAccountSetupDTO;
import com.magicsqlai.dto.LocalLoginDTO;
import com.magicsqlai.dto.LocalPasswordUpdateDTO;
import com.magicsqlai.entity.SysUser;
import com.magicsqlai.service.AuditLogService;
import com.magicsqlai.service.SysUserService;
import com.magicsqlai.vo.LocalAuthSessionVO;
import com.magicsqlai.vo.LocalAuthStatusVO;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.autoconfigure.web.servlet.AutoConfigureMockMvc;
import org.springframework.boot.test.autoconfigure.web.servlet.WebMvcTest;
import org.springframework.boot.test.mock.mockito.MockBean;
import org.springframework.http.MediaType;
import org.springframework.test.context.ActiveProfiles;
import org.springframework.test.web.servlet.MockMvc;

import java.util.List;

import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.when;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.*;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

@WebMvcTest(SysUserController.class)
@AutoConfigureMockMvc
@ActiveProfiles("test")
class SysUserControllerTest {

    @Autowired
    private MockMvc mockMvc;

    @MockBean
    private SysUserService sysUserService;

    @MockBean
    private AuditLogService auditLogService;

    @Test
    void bootstrap_shouldReturnAuthStatus() throws Exception {
        LocalAuthStatusVO status = new LocalAuthStatusVO();
        status.setInitialized(true);
        status.setHasPassword(true);
        when(sysUserService.getLocalAuthStatus()).thenReturn(status);

        mockMvc.perform(get("/api/users/bootstrap"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.code").value(200))
                .andExpect(jsonPath("$.data.initialized").value(true))
                .andExpect(jsonPath("$.data.hasPassword").value(true));
    }

    @Test
    void setup_shouldCreateAdmin() throws Exception {
        LocalAuthSessionVO session = new LocalAuthSessionVO();
        when(sysUserService.setupLocalAdmin(any(LocalAccountSetupDTO.class))).thenReturn(session);

        mockMvc.perform(post("/api/users/setup")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"username\":\"admin\",\"password\":\"admin123\",\"confirmPassword\":\"admin123\"}"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.code").value(200));
    }

    @Test
    void login_shouldReturnSession() throws Exception {
        LocalAuthSessionVO session = new LocalAuthSessionVO();
        when(sysUserService.loginLocal(any(LocalLoginDTO.class))).thenReturn(session);

        mockMvc.perform(post("/api/users/login")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"username\":\"admin\",\"password\":\"admin123\"}"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.code").value(200));
    }

    @Test
    void me_shouldReturnCurrentSession() throws Exception {
        LocalAuthSessionVO session = new LocalAuthSessionVO();
        when(sysUserService.getDefaultLocalSession()).thenReturn(session);

        mockMvc.perform(get("/api/users/me"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.code").value(200));
    }

    @Test
    void updatePassword_shouldReturnSession() throws Exception {
        LocalAuthSessionVO session = new LocalAuthSessionVO();
        when(sysUserService.updateLocalPassword(any(LocalPasswordUpdateDTO.class))).thenReturn(session);

        mockMvc.perform(post("/api/users/password")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"currentPassword\":\"old\",\"password\":\"new\"}"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.code").value(200));
    }

    @Test
    void list_shouldReturnUsers() throws Exception {
        SysUser user = new SysUser();
        user.setId(1L);
        user.setUsername("admin");
        when(sysUserService.list()).thenReturn(List.of(user));

        mockMvc.perform(get("/api/users/list"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.code").value(200))
                .andExpect(jsonPath("$.data[0].username").value("admin"));
    }

    @Test
    void getById_shouldReturnUser() throws Exception {
        SysUser user = new SysUser();
        user.setId(1L);
        user.setUsername("admin");
        when(sysUserService.getById(1L)).thenReturn(user);

        mockMvc.perform(get("/api/users/1"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.username").value("admin"));
    }

    @Test
    void delete_shouldSucceed() throws Exception {
        mockMvc.perform(delete("/api/users/1"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.code").value(200));
    }
}
