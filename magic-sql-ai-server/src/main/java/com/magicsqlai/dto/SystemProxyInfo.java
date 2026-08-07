package com.magicsqlai.dto;

import lombok.AllArgsConstructor;
import lombok.Data;
import lombok.NoArgsConstructor;

/**
 * 系统代理信息
 */
@Data
@NoArgsConstructor
@AllArgsConstructor
public class SystemProxyInfo {
    /**
     * 是否检测到系统代理
     */
    private boolean detected;

    /**
     * 代理主机
     */
    private String host;

    /**
     * 代理端口
     */
    private Integer port;

    /**
     * 代理类型：HTTP / SOCKS4 / SOCKS5
     */
    private String type;

    /**
     * 检测来源：windows_registry / env_variable / not_detected
     */
    private String source;

    /**
     * 原始配置字符串（用于调试）
     */
    private String raw;

    /**
     * 该代理是否配置了认证凭据（仅表示"配了用户名"，不回传密码本身）
     */
    private boolean authenticated;

    /**
     * 生效告警：代理配置能保存但实际不会按预期生效时的说明。
     * 典型场景是 SOCKS5——{@code java.net.http.HttpClient} 会静默忽略
     * {@code Proxy.Type.SOCKS} 并直连出网，配置看着生效其实没生效，必须显式告知用户。
     */
    private String warning;

    /**
     * 6 参构造：保留历史签名。
     * 项目里有 19 处 {@code new SystemProxyInfo(detected, host, port, type, source, raw)}，
     * 新字段只能追加并保留这个构造器，否则全部编译失败。
     */
    public SystemProxyInfo(boolean detected, String host, Integer port, String type, String source, String raw) {
        this(detected, host, port, type, source, raw, false, null);
    }
}
