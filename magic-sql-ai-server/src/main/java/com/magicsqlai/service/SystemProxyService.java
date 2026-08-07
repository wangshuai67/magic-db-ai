package com.magicsqlai.service;

import com.magicsqlai.dto.SystemProxyInfo;

/**
 * 系统代理检测服务
 */
public interface SystemProxyService {
    /**
     * 检测系统代理配置
     * <p>
     * Windows: 读取注册表 HKCU\Software\Microsoft\Windows\CurrentVersion\Internet Settings
     * Linux/macOS: 读取环境变量 HTTP_PROXY / HTTPS_PROXY / http_proxy / https_proxy
     *
     * @return 系统代理信息，未检测到时 detected=false
     */
    SystemProxyInfo detectSystemProxy();
}
