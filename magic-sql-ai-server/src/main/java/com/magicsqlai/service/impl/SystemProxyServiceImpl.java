package com.magicsqlai.service.impl;

import com.magicsqlai.dto.SystemProxyInfo;
import com.magicsqlai.service.SystemProxyService;
import lombok.extern.slf4j.Slf4j;
import org.springframework.stereotype.Service;

import java.io.BufferedReader;
import java.io.InputStreamReader;
import java.net.URI;
import java.nio.charset.StandardCharsets;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/**
 * 系统代理检测服务实现
 */
@Slf4j
@Service
public class SystemProxyServiceImpl implements SystemProxyService {

    private static final Pattern PROXY_PATTERN = Pattern.compile("^(?:([a-z]+)://)?(?:[^@]+@)?([^:]+):(\\d+)$", Pattern.CASE_INSENSITIVE);

    @Override
    public SystemProxyInfo detectSystemProxy() {
        // 优先检测环境变量（跨平台，Linux/macOS/Windows 都可能设置）
        SystemProxyInfo fromEnv = detectFromEnvironment();
        if (fromEnv.isDetected()) {
            return fromEnv;
        }

        // Windows 平台尝试读取注册表
        if (isWindows()) {
            SystemProxyInfo fromRegistry = detectFromWindowsRegistry();
            if (fromRegistry.isDetected()) {
                return fromRegistry;
            }
        }

        // 未检测到
        return new SystemProxyInfo(false, null, null, null, "not_detected", null);
    }

    private SystemProxyInfo detectFromEnvironment() {
        // 按优先级检测：HTTPS_PROXY > HTTP_PROXY > https_proxy > http_proxy
        String[] keys = {"HTTPS_PROXY", "HTTP_PROXY", "https_proxy", "http_proxy"};
        for (String key : keys) {
            String value = System.getenv(key);
            if (value != null && !value.isBlank()) {
                SystemProxyInfo parsed = parseProxyUrl(value);
                if (parsed.isDetected()) {
                    parsed.setSource("env_variable:" + key);
                    return parsed;
                }
            }
        }

        // SOCKS 代理
        String socksProxy = System.getenv("ALL_PROXY");
        if (socksProxy == null) socksProxy = System.getenv("all_proxy");
        if (socksProxy != null && !socksProxy.isBlank() && socksProxy.toLowerCase().startsWith("socks")) {
            SystemProxyInfo parsed = parseProxyUrl(socksProxy);
            if (parsed.isDetected()) {
                parsed.setSource("env_variable:ALL_PROXY");
                return parsed;
            }
        }

        return new SystemProxyInfo(false, null, null, null, null, null);
    }

    private SystemProxyInfo detectFromWindowsRegistry() {
        try {
            // 读取 ProxyEnable
            String enableCmd = "reg query \"HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Internet Settings\" /v ProxyEnable";
            Process enableProc = Runtime.getRuntime().exec(enableCmd);
            String enableOutput = readProcessOutput(enableProc);

            // 检查是否启用（REG_DWORD 0x1）
            if (!enableOutput.contains("0x1")) {
                log.debug("Windows proxy not enabled (ProxyEnable != 1)");
                return new SystemProxyInfo(false, null, null, null, null, null);
            }

            // 读取 ProxyServer
            String serverCmd = "reg query \"HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Internet Settings\" /v ProxyServer";
            Process serverProc = Runtime.getRuntime().exec(serverCmd);
            String serverOutput = readProcessOutput(serverProc);

            // 解析输出：ProxyServer    REG_SZ    127.0.0.1:7890 或 http=127.0.0.1:8080;https=127.0.0.1:8080
            Pattern pattern = Pattern.compile("ProxyServer\\s+REG_SZ\\s+(.+)", Pattern.CASE_INSENSITIVE);
            Matcher matcher = pattern.matcher(serverOutput);
            if (matcher.find()) {
                String proxyServer = matcher.group(1).trim();

                // 处理多协议格式：http=host:port;https=host:port
                if (proxyServer.contains("=")) {
                    String[] parts = proxyServer.split(";");
                    for (String part : parts) {
                        if (part.toLowerCase().startsWith("http=") || part.toLowerCase().startsWith("https=")) {
                            String value = part.substring(part.indexOf('=') + 1);
                            SystemProxyInfo parsed = parseProxyUrl(value);
                            if (parsed.isDetected()) {
                                parsed.setSource("windows_registry");
                                parsed.setRaw(proxyServer);
                                return parsed;
                            }
                        }
                    }
                } else {
                    // 单一格式：host:port
                    SystemProxyInfo parsed = parseProxyUrl(proxyServer);
                    if (parsed.isDetected()) {
                        parsed.setSource("windows_registry");
                        parsed.setRaw(proxyServer);
                        return parsed;
                    }
                }
            }
        } catch (Exception e) {
            log.warn("Failed to read Windows registry proxy settings: {}", e.getMessage());
        }

        return new SystemProxyInfo(false, null, null, null, null, null);
    }

    /**
     * 解析代理 URL：http://host:port 或 socks5://host:port 或 host:port
     */
    private SystemProxyInfo parseProxyUrl(String url) {
        if (url == null || url.isBlank()) {
            return new SystemProxyInfo(false, null, null, null, null, null);
        }

        url = url.trim();

        try {
            // 尝试用 URI 解析（处理 protocol://host:port）
            if (url.contains("://")) {
                URI uri = new URI(url);
                String scheme = uri.getScheme();
                String host = uri.getHost();
                int port = uri.getPort();

                if (host != null && port > 0) {
                    String type = inferProxyType(scheme);
                    return new SystemProxyInfo(true, host, port, type, null, url);
                }
            }

            // 简单格式：host:port
            Matcher m = PROXY_PATTERN.matcher(url);
            if (m.matches()) {
                String scheme = m.group(1); // 可能为 null
                String host = m.group(2);
                int port = Integer.parseInt(m.group(3));

                String type = inferProxyType(scheme);
                return new SystemProxyInfo(true, host, port, type, null, url);
            }
        } catch (Exception e) {
            log.debug("Failed to parse proxy URL: {}", url, e);
        }

        return new SystemProxyInfo(false, null, null, null, null, url);
    }

    private String inferProxyType(String scheme) {
        if (scheme == null) return "HTTP"; // 默认 HTTP
        String lower = scheme.toLowerCase();
        if (lower.startsWith("socks5")) return "SOCKS5";
        if (lower.startsWith("socks4")) return "SOCKS4";
        if (lower.equals("socks")) return "SOCKS5"; // 默认 SOCKS5
        return "HTTP"; // http / https 都归为 HTTP
    }

    private String readProcessOutput(Process process) throws Exception {
        StringBuilder sb = new StringBuilder();
        try (BufferedReader reader = new BufferedReader(new InputStreamReader(process.getInputStream(), StandardCharsets.UTF_8))) {
            String line;
            while ((line = reader.readLine()) != null) {
                sb.append(line).append("\n");
            }
        }
        process.waitFor();
        return sb.toString();
    }

    private boolean isWindows() {
        String os = System.getProperty("os.name", "").toLowerCase();
        return os.contains("win");
    }
}
