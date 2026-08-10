package com.magicsqlai.service.impl;

import com.magicsqlai.dto.SystemProxyInfo;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;

import static org.junit.jupiter.api.Assertions.*;

/**
 * SystemProxyServiceImpl 单元测试
 * 主要测试 URL 解析逻辑，不依赖实际的系统配置
 */
class SystemProxyServiceImplTest {

    private final SystemProxyServiceImpl service = new SystemProxyServiceImpl();

    @Test
    @DisplayName("解析简单 host:port 格式")
    void parseSimpleHostPort() throws Exception {
        var method = SystemProxyServiceImpl.class.getDeclaredMethod("parseProxyUrl", String.class);
        method.setAccessible(true);

        SystemProxyInfo result = (SystemProxyInfo) method.invoke(service, "127.0.0.1:7890");

        assertTrue(result.isDetected());
        assertEquals("127.0.0.1", result.getHost());
        assertEquals(7890, result.getPort());
        assertEquals("HTTP", result.getType()); // 默认类型
    }

    @Test
    @DisplayName("解析 http://host:port 格式")
    void parseHttpUrl() throws Exception {
        var method = SystemProxyServiceImpl.class.getDeclaredMethod("parseProxyUrl", String.class);
        method.setAccessible(true);

        SystemProxyInfo result = (SystemProxyInfo) method.invoke(service, "http://proxy.example.com:8080");

        assertTrue(result.isDetected());
        assertEquals("proxy.example.com", result.getHost());
        assertEquals(8080, result.getPort());
        assertEquals("HTTP", result.getType());
    }

    @Test
    @DisplayName("解析 socks5://host:port 格式")
    void parseSocks5Url() throws Exception {
        var method = SystemProxyServiceImpl.class.getDeclaredMethod("parseProxyUrl", String.class);
        method.setAccessible(true);

        SystemProxyInfo result = (SystemProxyInfo) method.invoke(service, "socks5://127.0.0.1:1080");

        assertTrue(result.isDetected());
        assertEquals("127.0.0.1", result.getHost());
        assertEquals(1080, result.getPort());
        assertEquals("SOCKS5", result.getType());
    }

    @Test
    @DisplayName("解析 socks4://host:port 格式")
    void parseSocks4Url() throws Exception {
        var method = SystemProxyServiceImpl.class.getDeclaredMethod("parseProxyUrl", String.class);
        method.setAccessible(true);

        SystemProxyInfo result = (SystemProxyInfo) method.invoke(service, "socks4://proxy:1080");

        assertTrue(result.isDetected());
        assertEquals("proxy", result.getHost());
        assertEquals(1080, result.getPort());
        assertEquals("SOCKS4", result.getType());
    }

    @Test
    @DisplayName("解析 socks://host:port 默认为 SOCKS5")
    void parseSocksDefaultsToSocks5() throws Exception {
        var method = SystemProxyServiceImpl.class.getDeclaredMethod("parseProxyUrl", String.class);
        method.setAccessible(true);

        SystemProxyInfo result = (SystemProxyInfo) method.invoke(service, "socks://localhost:1080");

        assertTrue(result.isDetected());
        assertEquals("SOCKS5", result.getType());
    }

    @Test
    @DisplayName("解析带认证的 URL 忽略用户名密码")
    void parseUrlWithAuth() throws Exception {
        var method = SystemProxyServiceImpl.class.getDeclaredMethod("parseProxyUrl", String.class);
        method.setAccessible(true);

        SystemProxyInfo result = (SystemProxyInfo) method.invoke(service, "http://user:pass@proxy.com:8080");

        assertTrue(result.isDetected());
        assertEquals("proxy.com", result.getHost());
        assertEquals(8080, result.getPort());
    }

    @Test
    @DisplayName("空字符串返回未检测")
    void emptyStringNotDetected() throws Exception {
        var method = SystemProxyServiceImpl.class.getDeclaredMethod("parseProxyUrl", String.class);
        method.setAccessible(true);

        SystemProxyInfo result = (SystemProxyInfo) method.invoke(service, "");

        assertFalse(result.isDetected());
    }

    @Test
    @DisplayName("null 返回未检测")
    void nullNotDetected() throws Exception {
        var method = SystemProxyServiceImpl.class.getDeclaredMethod("parseProxyUrl", String.class);
        method.setAccessible(true);

        SystemProxyInfo result = (SystemProxyInfo) method.invoke(service, (String) null);

        assertFalse(result.isDetected());
    }

    @Test
    @DisplayName("无效格式返回未检测")
    void invalidFormatNotDetected() throws Exception {
        var method = SystemProxyServiceImpl.class.getDeclaredMethod("parseProxyUrl", String.class);
        method.setAccessible(true);

        SystemProxyInfo result = (SystemProxyInfo) method.invoke(service, "not-a-valid-proxy");

        assertFalse(result.isDetected());
    }

    @Test
    @DisplayName("detectSystemProxy 不应抛出异常")
    void detectSystemProxyShouldNotThrow() {
        // 即使系统没有配置代理，也应该返回 detected=false，而不是抛异常
        assertDoesNotThrow(() -> {
            SystemProxyInfo result = service.detectSystemProxy();
            assertNotNull(result);
            assertNotNull(result.getSource());
        });
    }
}
