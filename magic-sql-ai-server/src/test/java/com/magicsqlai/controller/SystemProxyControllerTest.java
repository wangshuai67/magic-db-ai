package com.magicsqlai.controller;

import com.magicsqlai.common.GlobalExceptionHandler;
import com.magicsqlai.dto.SystemProxyInfo;
import com.magicsqlai.service.SystemProxyService;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.setup.MockMvcBuilders;

import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.verifyNoInteractions;
import static org.mockito.Mockito.when;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

/**
 * SystemProxyController HTTP 层测试。
 *
 * <p>刻意走 MockMvc 而非直调控制器方法：本功能上线时踩的两个缺陷都在 HTTP 层，
 * 直调方法一个都拦不住——
 * <ul>
 *   <li>前端 baseURL 已含 {@code /api}，模块里又写了一遍前缀，实际打出
 *       {@code /api/api/system-proxy/detect} 得到 404；</li>
 *   <li>路径存在但请求方法没有映射时返回 405，而非 404。</li>
 * </ul>
 * 用 {@code standaloneSetup} 而非 {@code @WebMvcTest}：后者要加载整个 Web 上下文，
 * 本项目里会因无关 Bean 装配失败，且对这几条断言没有额外价值。
 */
class SystemProxyControllerTest {

    private SystemProxyService systemProxyService;
    private MockMvc mockMvc;

    @BeforeEach
    void setUp() {
        systemProxyService = mock(SystemProxyService.class);
        mockMvc = MockMvcBuilders.standaloneSetup(new SystemProxyController(systemProxyService))
                .setControllerAdvice(new GlobalExceptionHandler())
                .build();
    }

    @Test
    @DisplayName("GET /api/system-proxy/detect 检测到代理时返回完整字段")
    void detectReturnsFullPayloadWhenProxyPresent() throws Exception {
        when(systemProxyService.detectSystemProxy()).thenReturn(new SystemProxyInfo(
                true, "127.0.0.1", 7890, "SOCKS5",
                "env_variable:HTTPS_PROXY", "socks5://127.0.0.1:7890"));

        mockMvc.perform(get("/api/system-proxy/detect"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.code").value(200))
                .andExpect(jsonPath("$.success").value(true))
                .andExpect(jsonPath("$.data.detected").value(true))
                .andExpect(jsonPath("$.data.host").value("127.0.0.1"))
                .andExpect(jsonPath("$.data.port").value(7890))
                .andExpect(jsonPath("$.data.type").value("SOCKS5"))
                .andExpect(jsonPath("$.data.source").value("env_variable:HTTPS_PROXY"));

        verify(systemProxyService).detectSystemProxy();
    }

    @Test
    @DisplayName("未检测到代理时 detected=false，host/port 为 null 而非 0")
    void detectReturnsNullHostPortWhenAbsent() throws Exception {
        when(systemProxyService.detectSystemProxy()).thenReturn(new SystemProxyInfo(
                false, null, null, null, "not_detected", null));

        mockMvc.perform(get("/api/system-proxy/detect"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.code").value(200))
                .andExpect(jsonPath("$.data.detected").value(false))
                .andExpect(jsonPath("$.data.source").value("not_detected"))
                // 前端 importSystemProxy 靠 host/port 判空决定是否提示"未检测到"，
                // 这里若被序列化成 0 会让它误填 0 端口
                .andExpect(jsonPath("$.data.host").doesNotExist())
                .andExpect(jsonPath("$.data.port").doesNotExist());
    }

    @Test
    @DisplayName("Windows 注册表来源的 HTTP 代理原样透出")
    void detectReturnsRegistrySourcedHttpProxy() throws Exception {
        when(systemProxyService.detectSystemProxy()).thenReturn(new SystemProxyInfo(
                true, "proxy.corp.com", 8080, "HTTP",
                "windows_registry", "proxy.corp.com:8080"));

        mockMvc.perform(get("/api/system-proxy/detect"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.host").value("proxy.corp.com"))
                .andExpect(jsonPath("$.data.port").value(8080))
                .andExpect(jsonPath("$.data.type").value("HTTP"))
                .andExpect(jsonPath("$.data.source").value("windows_registry"));
    }

    /**
     * 锁死前端实际要打的路径。api/system-proxy.ts 里若写成 '/api/system-proxy/detect'，
     * 叠上 request 的 baseURL 就成了 /api/api/...，线上表现是导入按钮静默 404。
     */
    // 「未映射路径应得 code=404」不在这里断言：standaloneSetup 没有真实 dispatcher 的
    // 资源处理链，未匹配路径不会抛 NoResourceFoundException，而是落到
    // GlobalExceptionHandler 的兜底分支变成 code=500。真实服务端实测是 code=404。
    // 在此断言 500 等于锁死脚手架行为而非应用契约，故双 /api 前缀与裸基路径两条
    // 放到 tests/20_system_proxy/ 里打真实服务端。

    /**
     * 与 SSH 共享配置那条缺陷同源：路径存在但方法没映射时，
     * GlobalExceptionHandler 应转成 code=405 的 Result。
     * 这条在 standalone 下是可信的——路径匹配到了控制器，
     * HttpRequestMethodNotSupportedException 与真实 dispatcher 一致。
     */
    @Test
    @DisplayName("POST /detect 返回 405 而非 500")
    void postToDetectYields405() throws Exception {
        mockMvc.perform(post("/api/system-proxy/detect"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.code").value(405))
                .andExpect(jsonPath("$.message").value("不支持的请求方法: POST"))
                .andExpect(jsonPath("$.success").value(false));

        verifyNoInteractions(systemProxyService);
    }

    /**
     * 检测逻辑依赖注册表/环境变量，失败是常态而非异常路径。
     * 服务层抛异常时必须落到 500 的 Result 契约上，前端 catch 才能给出明确提示。
     */
    @Test
    @DisplayName("服务层抛异常时返回失败 Result 而非裸栈")
    void serviceFailureYieldsErrorResult() throws Exception {
        when(systemProxyService.detectSystemProxy())
                .thenThrow(new RuntimeException("reg query 超时"));

        mockMvc.perform(get("/api/system-proxy/detect"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.success").value(false))
                .andExpect(jsonPath("$.data").doesNotExist());
    }
}
