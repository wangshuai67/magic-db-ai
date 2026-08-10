package com.magicsqlai.controller;

import com.magicsqlai.common.GlobalExceptionHandler;
import com.magicsqlai.dto.NetworkProxyConfigDTO;
import com.magicsqlai.dto.SystemProxyInfo;
import com.magicsqlai.service.NetworkProxyConfigService;
import org.hamcrest.Matchers;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.mockito.ArgumentCaptor;
import org.springframework.http.MediaType;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.setup.MockMvcBuilders;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.verifyNoInteractions;
import static org.mockito.Mockito.when;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.put;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

@DisplayName("网络代理控制器")
class NetworkProxyControllerTest {

    private NetworkProxyConfigService networkProxyConfigService;
    private MockMvc mockMvc;

    @BeforeEach
    void setUp() {
        networkProxyConfigService = mock(NetworkProxyConfigService.class);
        mockMvc = MockMvcBuilders.standaloneSetup(new NetworkProxyController(networkProxyConfigService))
                .setControllerAdvice(new GlobalExceptionHandler())
                .build();
    }

    @Test
    @DisplayName("GET /config 返回模式与手动代理，密码为掩码")
    void getConfigReturnsMaskedPassword() throws Exception {
        NetworkProxyConfigDTO.ManualProxyConfig manual = new NetworkProxyConfigDTO.ManualProxyConfig(
                "SOCKS5", "proxy.corp", 1080, "alice", NetworkProxyConfigService.PASSWORD_MASK);
        when(networkProxyConfigService.getProxyConfigForApi()).thenReturn(new NetworkProxyConfigDTO(
                NetworkProxyConfigDTO.ProxyMode.MANUAL, manual));

        mockMvc.perform(get("/api/network-proxy/config"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.code").value(200))
                .andExpect(jsonPath("$.message").value("success"))
                .andExpect(jsonPath("$.success").value(true))
                .andExpect(jsonPath("$.data.mode").value("MANUAL"))
                .andExpect(jsonPath("$.data.manual.type").value("SOCKS5"))
                .andExpect(jsonPath("$.data.manual.host").value("proxy.corp"))
                .andExpect(jsonPath("$.data.manual.port").value(1080))
                .andExpect(jsonPath("$.data.manual.username").value("alice"))
                .andExpect(jsonPath("$.data.manual.password").value(NetworkProxyConfigService.PASSWORD_MASK));

        // 必须走 API 视图，不能直接回明文配置
        verify(networkProxyConfigService).getProxyConfigForApi();
        verify(networkProxyConfigService, never()).getProxyConfig();
    }

    @Test
    @DisplayName("PUT /config 精确反序列化并仅调用一次保存服务")
    void saveConfigPassesExactPayloadToService() throws Exception {
        mockMvc.perform(put("/api/network-proxy/config")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"mode\":\"MANUAL\",\"manual\":{"
                                + "\"type\":\"HTTP\",\"host\":\"192.0.2.8\",\"port\":8080,"
                                + "\"username\":\"bob\",\"password\":\"p@ss\"}}"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.code").value(200))
                .andExpect(jsonPath("$.message").value("success"))
                .andExpect(jsonPath("$.data").doesNotExist());

        ArgumentCaptor<NetworkProxyConfigDTO> captor = ArgumentCaptor.forClass(NetworkProxyConfigDTO.class);
        verify(networkProxyConfigService).saveProxyConfig(captor.capture());
        NetworkProxyConfigDTO saved = captor.getValue();
        assertThat(saved.getMode()).isEqualTo(NetworkProxyConfigDTO.ProxyMode.MANUAL);
        assertThat(saved.getManual().getType()).isEqualTo("HTTP");
        assertThat(saved.getManual().getHost()).isEqualTo("192.0.2.8");
        assertThat(saved.getManual().getPort()).isEqualTo(8080);
        assertThat(saved.getManual().getUsername()).isEqualTo("bob");
        assertThat(saved.getManual().getPassword()).isEqualTo("p@ss");
    }

    @Test
    @DisplayName("DIRECT 保存允许 manual 缺省")
    void saveDirectConfigAllowsMissingManualBlock() throws Exception {
        mockMvc.perform(put("/api/network-proxy/config")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"mode\":\"DIRECT\"}"))
                .andExpect(jsonPath("$.code").value(200));

        ArgumentCaptor<NetworkProxyConfigDTO> captor = ArgumentCaptor.forClass(NetworkProxyConfigDTO.class);
        verify(networkProxyConfigService).saveProxyConfig(captor.capture());
        assertThat(captor.getValue().getMode()).isEqualTo(NetworkProxyConfigDTO.ProxyMode.DIRECT);
        assertThat(captor.getValue().getManual()).isNull();
    }

    @Test
    @DisplayName("未知 mode 返回请求体错误且不调用服务")
    void invalidModeIsRejectedBeforeService() throws Exception {
        mockMvc.perform(put("/api/network-proxy/config")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"mode\":\"PAC\"}"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.code").value(400))
                .andExpect(jsonPath("$.message").value("请求体格式错误，请检查 JSON 格式"));

        verifyNoInteractions(networkProxyConfigService);
    }

    @Test
    @DisplayName("畸形 JSON 返回 400 且不调用服务")
    void malformedJsonIsRejectedBeforeService() throws Exception {
        mockMvc.perform(put("/api/network-proxy/config")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"mode\":"))
                .andExpect(jsonPath("$.code").value(400))
                .andExpect(jsonPath("$.success").value(false));

        verifyNoInteractions(networkProxyConfigService);
    }

    @Test
    @DisplayName("缺失 Content-Type 返回 400 且不调用服务")
    void missingJsonContentTypeIsRejected() throws Exception {
        mockMvc.perform(put("/api/network-proxy/config").content("{\"mode\":\"DIRECT\"}"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.code").value(400))
                .andExpect(jsonPath("$.message").value("请求 Content-Type 不正确，请使用 application/json"));

        verifyNoInteractions(networkProxyConfigService);
    }

    @Test
    @DisplayName("JSON null 被 Spring 判为缺失请求体且不调用服务")
    void nullJsonIsRejectedAsMissingBody() throws Exception {
        mockMvc.perform(put("/api/network-proxy/config")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("null"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.code").value(400))
                .andExpect(jsonPath("$.success").value(false))
                .andExpect(jsonPath("$.message").value("请求体格式错误，请检查 JSON 格式"));

        verifyNoInteractions(networkProxyConfigService);
    }

    @Test
    @DisplayName("GET /effective 返回实际生效代理全部字段")
    void getEffectiveReturnsCompleteProxyInfo() throws Exception {
        when(networkProxyConfigService.getEffectiveProxy()).thenReturn(new SystemProxyInfo(
                true, "127.0.0.1", 7890, "HTTP", "manual", "HTTP://127.0.0.1:7890"));

        mockMvc.perform(get("/api/network-proxy/effective"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.code").value(200))
                .andExpect(jsonPath("$.data.detected").value(true))
                .andExpect(jsonPath("$.data.host").value("127.0.0.1"))
                .andExpect(jsonPath("$.data.port").value(7890))
                .andExpect(jsonPath("$.data.type").value("HTTP"))
                .andExpect(jsonPath("$.data.source").value("manual"))
                .andExpect(jsonPath("$.data.raw").value("HTTP://127.0.0.1:7890"));

        verify(networkProxyConfigService).getEffectiveProxy();
    }

    @Test
    @DisplayName("GET /effective 回传 authenticated 与 SOCKS 生效告警，但不回传密码")
    void getEffectiveReportsAuthAndWarningWithoutSecret() throws Exception {
        when(networkProxyConfigService.getEffectiveProxy()).thenReturn(new SystemProxyInfo(
                true, "proxy.corp", 1080, "SOCKS5", "manual", "SOCKS5://proxy.corp:1080",
                true, "后端出网不支持 SOCKS5"));

        mockMvc.perform(get("/api/network-proxy/effective"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.authenticated").value(true))
                .andExpect(jsonPath("$.data.warning").value("后端出网不支持 SOCKS5"))
                .andExpect(jsonPath("$.data.password").doesNotExist())
                .andExpect(jsonPath("$.data.username").doesNotExist());
    }

    @Test
    @DisplayName("无告警时 warning 为 null，UI 不显示提示")
    void getEffectiveOmitsWarningWhenHealthy() throws Exception {
        when(networkProxyConfigService.getEffectiveProxy()).thenReturn(new SystemProxyInfo(
                true, "proxy.corp", 8080, "HTTP", "manual", "HTTP://proxy.corp:8080",
                false, null));

        mockMvc.perform(get("/api/network-proxy/effective"))
                .andExpect(jsonPath("$.data.authenticated").value(false))
                .andExpect(jsonPath("$.data.warning").value(Matchers.nullValue()));
    }

    @Test
    @DisplayName("有效代理服务异常返回失败业务体")
    void effectiveServiceFailureReturnsErrorResult() throws Exception {
        when(networkProxyConfigService.getEffectiveProxy())
                .thenThrow(new IllegalStateException("system proxy detection failed"));

        mockMvc.perform(get("/api/network-proxy/effective"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.code").value(500))
                .andExpect(jsonPath("$.success").value(false))
                .andExpect(jsonPath("$.message")
                        .value("IllegalStateException: system proxy detection failed"))
                .andExpect(jsonPath("$.data").doesNotExist());
    }

    @Test
    @DisplayName("POST /config 返回 405 且不调用服务")
    void unsupportedPostMethodReturnsBusiness405() throws Exception {
        mockMvc.perform(post("/api/network-proxy/config")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"mode\":\"DIRECT\"}"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.code").value(405))
                .andExpect(jsonPath("$.message").value("不支持的请求方法: POST"));

        verifyNoInteractions(networkProxyConfigService);
    }
}
