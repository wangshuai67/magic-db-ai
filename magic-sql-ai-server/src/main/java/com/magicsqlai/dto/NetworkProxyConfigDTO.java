package com.magicsqlai.dto;

import lombok.AllArgsConstructor;
import lombok.Data;
import lombok.NoArgsConstructor;

/**
 * 网络代理配置 DTO（用户设置）
 */
@Data
@NoArgsConstructor
@AllArgsConstructor
public class NetworkProxyConfigDTO {
    /**
     * 代理模式：SYSTEM / MANUAL / DIRECT
     */
    private ProxyMode mode;

    /**
     * 手动配置的代理信息（mode=MANUAL 时生效）
     */
    private ManualProxyConfig manual;

    @Data
    @NoArgsConstructor
    @AllArgsConstructor
    public static class ManualProxyConfig {
        /**
         * 协议类型：HTTP / SOCKS5
         */
        private String type;

        /**
         * 代理主机
         */
        private String host;

        /**
         * 代理端口
         */
        private Integer port;

        /**
         * 用户名（可选，用于代理认证）
         */
        private String username;

        /**
         * 密码（可选，用于代理认证）
         */
        private String password;
    }

    public enum ProxyMode {
        /**
         * 使用系统代理（自动检测）
         */
        SYSTEM,

        /**
         * 手动配置代理
         */
        MANUAL,

        /**
         * 直连（不使用代理）
         */
        DIRECT
    }
}
