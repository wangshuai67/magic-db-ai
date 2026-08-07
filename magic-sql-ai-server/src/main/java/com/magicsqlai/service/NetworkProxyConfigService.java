package com.magicsqlai.service;

import com.magicsqlai.dto.NetworkProxyConfigDTO;
import com.magicsqlai.dto.SystemProxyInfo;

import java.net.Authenticator;
import java.net.ProxySelector;

/**
 * 网络代理配置服务
 */
public interface NetworkProxyConfigService {

    /**
     * 获取当前的代理配置（内部视图，密码为明文，供出网组件使用）
     */
    NetworkProxyConfigDTO getProxyConfig();

    /**
     * 获取面向 API 的代理配置：密码以掩码 {@link #PASSWORD_MASK} 替代，不出机。
     * <p>配套 {@code saveProxyConfig} 的"保留原密码"语义：前端把掩码原样回传即表示不修改密码。
     */
    NetworkProxyConfigDTO getProxyConfigForApi();

    /**
     * 密码掩码。GET 返回它、PUT 收到它都表示"沿用已存密码"。
     */
    String PASSWORD_MASK = "********";

    /**
     * 保存代理配置
     */
    void saveProxyConfig(NetworkProxyConfigDTO config);

    /**
     * 根据当前配置构建 ProxySelector（一次性快照）
     * @return ProxySelector，如果是 DIRECT 模式则返回 NO_PROXY
     */
    ProxySelector buildProxySelector();

    /**
     * 返回一个始终反映当前配置的 ProxySelector。
     * <p>HttpClient 是单例且构建时即固化 ProxySelector，因此必须注入这个动态视图，
     * 否则用户在设置页修改代理后需要重启进程才会生效。
     * <p>内部缓存已解析的 selector，仅在配置保存后失效，避免每次请求都读取 H2
     * 或（SYSTEM 模式下）派生 {@code reg query} 子进程。
     */
    ProxySelector dynamicProxySelector();

    /**
     * 返回一个始终反映当前配置的代理认证器。
     * <p>仅在满足全部条件时给出凭据，其余情况一律返回 {@code null}：
     * <ul>
     *   <li>{@code getRequestorType() == PROXY}——绝不把代理凭据发给目标服务器；</li>
     *   <li>MANUAL 模式且配了用户名——SYSTEM 模式下注册表里没有凭据；</li>
     *   <li>请求方 host:port 与当前配置的代理一致——避免凭据被发往别的代理。</li>
     * </ul>
     * <p>不要把它挂到承载供应商 Bearer 的 JDK 17/21 HttpClient 上：JDK-8326949 会移除
     * 用户设置的 {@code Authorization} 请求头。该认证器保留给能够隔离目标认证与代理认证的客户端。
     */
    Authenticator proxyAuthenticator();

    /**
     * 获取实际生效的代理信息（用于 UI 展示）
     * - SYSTEM 模式：返回检测到的系统代理
     * - MANUAL 模式：返回手动配置的代理
     * - DIRECT 模式：返回 null
     */
    SystemProxyInfo getEffectiveProxy();
}
