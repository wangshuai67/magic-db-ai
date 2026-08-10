package com.magicsqlai.service.impl;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.magicsqlai.dto.NetworkProxyConfigDTO;
import com.magicsqlai.dto.NetworkProxyConfigDTO.ManualProxyConfig;
import com.magicsqlai.dto.NetworkProxyConfigDTO.ProxyMode;
import com.magicsqlai.dto.SystemProxyInfo;
import com.magicsqlai.service.DataSourcePasswordCrypto;
import com.magicsqlai.service.NetworkProxyConfigService;
import com.magicsqlai.service.SystemProxyService;
import com.magicsqlai.service.UserSettingService;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.mockito.ArgumentCaptor;
import org.mockito.Mock;
import org.mockito.junit.jupiter.MockitoExtension;
import org.springframework.test.util.ReflectionTestUtils;

import java.net.Authenticator;
import java.net.InetSocketAddress;
import java.net.PasswordAuthentication;
import java.net.Proxy;
import java.net.ProxySelector;
import java.net.URI;
import java.util.List;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertNotEquals;
import static org.junit.jupiter.api.Assertions.assertNotNull;
import static org.junit.jupiter.api.Assertions.assertNull;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.doThrow;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.times;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

/**
 * NetworkProxyConfigServiceImpl 单元测试
 */
@ExtendWith(MockitoExtension.class)
@DisplayName("网络代理配置服务")
class NetworkProxyConfigServiceImplTest {

    private static final String SETTING_KEY = "network.proxy";

    @Mock
    private UserSettingService userSettingService;

    @Mock
    private SystemProxyService systemProxyService;

    private ObjectMapper objectMapper;
    private DataSourcePasswordCrypto passwordCrypto;
    private NetworkProxyConfigServiceImpl service;

    @BeforeEach
    void setUp() {
        objectMapper = new ObjectMapper();
        // 用真实加密器而非 mock：要断言的是"落库确实是密文、回读确实还原"，mock 会把这一点掩盖掉
        passwordCrypto = new DataSourcePasswordCrypto("unit-test-secret");
        ReflectionTestUtils.invokeMethod(passwordCrypto, "init");
        service = new NetworkProxyConfigServiceImpl(
                userSettingService, systemProxyService, objectMapper, passwordCrypto);
    }

    private static SystemProxyInfo detected() {
        return new SystemProxyInfo(true, "127.0.0.1", 7890, "HTTP", "windows_registry", "127.0.0.1:7890");
    }

    private static SystemProxyInfo notDetected() {
        return new SystemProxyInfo(false, null, null, null, "not_detected", null);
    }

    private static Proxy soleProxy(ProxySelector selector) {
        List<Proxy> list = selector.select(URI.create("https://api.openai.com/v1/chat/completions"));
        assertEquals(1, list.size(), "应只返回一个代理");
        return list.get(0);
    }

    // ========== getProxyConfig ==========

    @Test
    @DisplayName("无存储配置时默认 SYSTEM 模式")
    void getProxyConfig_returnsSystemWhenNothingStored() {
        when(userSettingService.get(SETTING_KEY)).thenReturn(null);

        NetworkProxyConfigDTO config = service.getProxyConfig();

        assertEquals(ProxyMode.SYSTEM, config.getMode());
        assertNull(config.getManual());
    }

    @Test
    @DisplayName("存储值为空白时默认 SYSTEM 模式")
    void getProxyConfig_returnsSystemWhenBlank() {
        when(userSettingService.get(SETTING_KEY)).thenReturn("   ");

        assertEquals(ProxyMode.SYSTEM, service.getProxyConfig().getMode());
    }

    @Test
    @DisplayName("能反序列化已存储的 MANUAL 配置")
    void getProxyConfig_deserializesManual() {
        when(userSettingService.get(SETTING_KEY)).thenReturn(
                "{\"mode\":\"MANUAL\",\"manual\":{\"type\":\"SOCKS5\",\"host\":\"192.0.2.9\",\"port\":1080,"
                        + "\"username\":\"u\",\"password\":\"p\"}}");

        NetworkProxyConfigDTO config = service.getProxyConfig();

        assertEquals(ProxyMode.MANUAL, config.getMode());
        assertNotNull(config.getManual());
        assertEquals("SOCKS5", config.getManual().getType());
        assertEquals("192.0.2.9", config.getManual().getHost());
        assertEquals(1080, config.getManual().getPort());
    }

    @Test
    @DisplayName("JSON 损坏时降级为 SYSTEM 而非抛异常")
    void getProxyConfig_fallsBackOnCorruptJson() {
        when(userSettingService.get(SETTING_KEY)).thenReturn("{not-json");

        assertEquals(ProxyMode.SYSTEM, service.getProxyConfig().getMode());
    }

    // ========== saveProxyConfig ==========

    @Test
    @DisplayName("保存时写入序列化后的 JSON")
    void saveProxyConfig_persistsJson() throws Exception {
        NetworkProxyConfigDTO config = new NetworkProxyConfigDTO(
                ProxyMode.MANUAL, new ManualProxyConfig("HTTP", "proxy.corp", 8080, null, null));

        service.saveProxyConfig(config);

        ArgumentCaptor<String> json = ArgumentCaptor.forClass(String.class);
        verify(userSettingService).save(eq(SETTING_KEY), json.capture());

        NetworkProxyConfigDTO roundTrip = objectMapper.readValue(json.getValue(), NetworkProxyConfigDTO.class);
        assertEquals(ProxyMode.MANUAL, roundTrip.getMode());
        assertEquals("proxy.corp", roundTrip.getManual().getHost());
        assertEquals(8080, roundTrip.getManual().getPort());
    }

    @Test
    @DisplayName("持久化失败时抛出异常")
    void saveProxyConfig_throwsWhenPersistFails() {
        doThrow(new RuntimeException("H2 down")).when(userSettingService).save(anyString(), anyString());

        RuntimeException ex = assertThrows(RuntimeException.class,
                () -> service.saveProxyConfig(new NetworkProxyConfigDTO(ProxyMode.DIRECT, null)));
        assertTrue(ex.getMessage().contains("保存代理配置失败"));
    }

    // ========== buildProxySelector ==========

    @Test
    @DisplayName("DIRECT 模式不走代理，且不探测系统代理")
    void buildProxySelector_directBypassesDetection() {
        when(userSettingService.get(SETTING_KEY)).thenReturn("{\"mode\":\"DIRECT\"}");

        ProxySelector selector = service.buildProxySelector();

        assertEquals(Proxy.NO_PROXY, soleProxy(selector));
        verify(systemProxyService, never()).detectSystemProxy();
    }

    @Test
    @DisplayName("MANUAL + HTTP 构造 HTTP 代理")
    void buildProxySelector_manualHttp() {
        when(userSettingService.get(SETTING_KEY)).thenReturn(
                "{\"mode\":\"MANUAL\",\"manual\":{\"type\":\"HTTP\",\"host\":\"proxy.corp\",\"port\":8080}}");

        Proxy proxy = soleProxy(service.buildProxySelector());

        assertEquals(Proxy.Type.HTTP, proxy.type());
        InetSocketAddress addr = (InetSocketAddress) proxy.address();
        assertEquals("proxy.corp", addr.getHostString());
        assertEquals(8080, addr.getPort());
        verify(systemProxyService, never()).detectSystemProxy();
    }

    @Test
    @DisplayName("MANUAL + SOCKS5 构造 SOCKS 代理")
    void buildProxySelector_manualSocks5() {
        when(userSettingService.get(SETTING_KEY)).thenReturn(
                "{\"mode\":\"MANUAL\",\"manual\":{\"type\":\"SOCKS5\",\"host\":\"192.0.2.9\",\"port\":1080}}");

        assertEquals(Proxy.Type.SOCKS, soleProxy(service.buildProxySelector()).type());
    }

    @Test
    @DisplayName("MANUAL 缺少 host/port 时降级为直连")
    void buildProxySelector_manualIncompleteFallsBackToDirect() {
        when(userSettingService.get(SETTING_KEY)).thenReturn(
                "{\"mode\":\"MANUAL\",\"manual\":{\"type\":\"HTTP\",\"port\":8080}}");

        assertEquals(Proxy.NO_PROXY, soleProxy(service.buildProxySelector()));
    }

    @Test
    @DisplayName("SYSTEM 模式检测到代理时使用它")
    void buildProxySelector_systemUsesDetectedProxy() {
        when(userSettingService.get(SETTING_KEY)).thenReturn("{\"mode\":\"SYSTEM\"}");
        when(systemProxyService.detectSystemProxy()).thenReturn(detected());

        assertEquals(Proxy.Type.HTTP, soleProxy(service.buildProxySelector()).type());
    }

    @Test
    @DisplayName("SYSTEM 模式未检测到代理时直连")
    void buildProxySelector_systemFallsBackToDirect() {
        when(userSettingService.get(SETTING_KEY)).thenReturn("{\"mode\":\"SYSTEM\"}");
        when(systemProxyService.detectSystemProxy()).thenReturn(notDetected());

        assertEquals(Proxy.NO_PROXY, soleProxy(service.buildProxySelector()));
    }

    @Test
    @DisplayName("mode 为 null 时降级为 SYSTEM，不抛 NPE")
    void buildProxySelector_nullModeFallsBackToSystem() {
        when(userSettingService.get(SETTING_KEY)).thenReturn("{\"mode\":null,\"manual\":null}");
        when(systemProxyService.detectSystemProxy()).thenReturn(notDetected());

        assertEquals(Proxy.NO_PROXY, soleProxy(service.buildProxySelector()));
        verify(systemProxyService).detectSystemProxy();
    }

    // ========== dynamicProxySelector（改配置即时生效） ==========

    @Test
    @DisplayName("保存配置后动态 selector 立即反映新代理，无需重启")
    void dynamicProxySelector_reflectsConfigChangeWithoutRestart() {
        when(userSettingService.get(SETTING_KEY)).thenReturn("{\"mode\":\"DIRECT\"}");

        ProxySelector selector = service.dynamicProxySelector();
        assertEquals(Proxy.NO_PROXY, soleProxy(selector), "初始应为直连");

        // 用户在设置页改为 MANUAL 代理
        service.saveProxyConfig(new NetworkProxyConfigDTO(
                ProxyMode.MANUAL, new ManualProxyConfig("HTTP", "proxy.corp", 8080, null, null)));
        when(userSettingService.get(SETTING_KEY)).thenReturn(
                "{\"mode\":\"MANUAL\",\"manual\":{\"type\":\"HTTP\",\"host\":\"proxy.corp\",\"port\":8080}}");

        // 同一个 selector 实例（已注入 HttpClient）现在应走新代理
        Proxy proxy = soleProxy(selector);
        assertEquals(Proxy.Type.HTTP, proxy.type(), "改配置后应走 HTTP 代理");
        assertEquals("proxy.corp", ((InetSocketAddress) proxy.address()).getHostString());
    }

    @Test
    @DisplayName("动态 selector 缓存解析结果，不重复读配置或派生子进程")
    void dynamicProxySelector_cachesUntilInvalidated() {
        when(userSettingService.get(SETTING_KEY)).thenReturn("{\"mode\":\"SYSTEM\"}");
        when(systemProxyService.detectSystemProxy()).thenReturn(detected());

        ProxySelector selector = service.dynamicProxySelector();
        for (int i = 0; i < 5; i++) {
            soleProxy(selector);
        }

        // 5 次请求只解析一次：不重复读 H2、不重复派生 reg query
        verify(userSettingService, times(1)).get(SETTING_KEY);
        verify(systemProxyService, times(1)).detectSystemProxy();
    }

    // ========== getEffectiveProxy ==========

    @Test
    @DisplayName("DIRECT 模式 source=direct")
    void getEffectiveProxy_direct() {
        when(userSettingService.get(SETTING_KEY)).thenReturn("{\"mode\":\"DIRECT\"}");

        SystemProxyInfo info = service.getEffectiveProxy();

        assertEquals("direct", info.getSource());
        assertFalse(info.isDetected());
    }

    @Test
    @DisplayName("MANUAL 模式 source=manual 并回显主机端口")
    void getEffectiveProxy_manual() {
        when(userSettingService.get(SETTING_KEY)).thenReturn(
                "{\"mode\":\"MANUAL\",\"manual\":{\"type\":\"HTTP\",\"host\":\"proxy.corp\",\"port\":8080}}");

        SystemProxyInfo info = service.getEffectiveProxy();

        assertTrue(info.isDetected());
        assertEquals("manual", info.getSource());
        assertEquals("proxy.corp", info.getHost());
        assertEquals(8080, info.getPort());
        assertEquals("HTTP://proxy.corp:8080", info.getRaw());
    }

    @Test
    @DisplayName("MANUAL 配置不完整时 source=manual_incomplete")
    void getEffectiveProxy_manualIncomplete() {
        when(userSettingService.get(SETTING_KEY)).thenReturn(
                "{\"mode\":\"MANUAL\",\"manual\":{\"type\":\"HTTP\"}}");

        SystemProxyInfo info = service.getEffectiveProxy();

        assertEquals("manual_incomplete", info.getSource());
        assertFalse(info.isDetected());
    }

    @Test
    @DisplayName("SYSTEM 模式透传探测结果的主机端口来源")
    void getEffectiveProxy_systemDelegates() {
        SystemProxyInfo expected = detected();
        when(userSettingService.get(SETTING_KEY)).thenReturn("{\"mode\":\"SYSTEM\"}");
        when(systemProxyService.detectSystemProxy()).thenReturn(expected);

        SystemProxyInfo info = service.getEffectiveProxy();

        // 现在返回副本（探测结果可能被其它调用方共享），因此按字段比对而非同一实例
        assertTrue(info.isDetected());
        assertEquals(expected.getHost(), info.getHost());
        assertEquals(expected.getPort(), info.getPort());
        assertEquals(expected.getType(), info.getType());
        assertEquals(expected.getSource(), info.getSource());
        assertEquals(expected.getRaw(), info.getRaw());
    }

    @Test
    @DisplayName("mode 为 null 时 getEffectiveProxy 降级为 SYSTEM，不抛 NPE")
    void getEffectiveProxy_nullModeFallsBackToSystem() {
        when(userSettingService.get(SETTING_KEY)).thenReturn("{\"mode\":null,\"manual\":null}");
        when(systemProxyService.detectSystemProxy()).thenReturn(notDetected());

        SystemProxyInfo info = service.getEffectiveProxy();

        assertFalse(info.isDetected());
        assertEquals("not_detected", info.getSource());
    }

    // ========== 深层持久化、敏感字段与异常边界 ==========

    @Test
    @DisplayName("读取持久层异常时降级为 SYSTEM")
    void getProxyConfig_fallsBackWhenPersistenceReadFails() {
        when(userSettingService.get(SETTING_KEY)).thenThrow(new RuntimeException("H2 locked"));

        NetworkProxyConfigDTO config = service.getProxyConfig();

        assertEquals(ProxyMode.SYSTEM, config.getMode());
        assertNull(config.getManual());
    }

    @Test
    @DisplayName("存储 JSON null 时降级为 SYSTEM")
    void getProxyConfig_jsonNullFallsBackToSystem() {
        when(userSettingService.get(SETTING_KEY)).thenReturn("null");

        NetworkProxyConfigDTO config = service.getProxyConfig();

        assertEquals(ProxyMode.SYSTEM, config.getMode());
        assertNull(config.getManual());
    }

    @Test
    @DisplayName("存储配置 mode 为 null 时降级为 SYSTEM")
    void getProxyConfig_nullModeFallsBackToSystem() {
        when(userSettingService.get(SETTING_KEY)).thenReturn("{\"mode\":null,\"manual\":null}");

        NetworkProxyConfigDTO config = service.getProxyConfig();

        assertEquals(ProxyMode.SYSTEM, config.getMode());
        assertNull(config.getManual());
    }

    @Test
    @DisplayName("代理密码落库为密文，用户名仍是明文")
    void saveProxyConfig_encryptsPassword() throws Exception {
        NetworkProxyConfigDTO config = new NetworkProxyConfigDTO(
                ProxyMode.MANUAL,
                new ManualProxyConfig("HTTP", "secure.proxy", 8443, "alice", "secret-value"));

        service.saveProxyConfig(config);

        NetworkProxyConfigDTO stored = capturedStored();
        assertEquals("alice", stored.getManual().getUsername());
        assertNotEquals("secret-value", stored.getManual().getPassword(), "密码不能明文落库");
        assertTrue(passwordCrypto.isEncrypted(stored.getManual().getPassword()), "密码应带 enc: 前缀");
        assertEquals("secret-value", passwordCrypto.decryptIfPresent(stored.getManual().getPassword()));
    }

    @Test
    @DisplayName("保存不改动入参：调用方手上的 DTO 不会被写入密文")
    void saveProxyConfig_doesNotMutateCaller() {
        ManualProxyConfig manual = new ManualProxyConfig("HTTP", "secure.proxy", 8443, "alice", "secret-value");

        service.saveProxyConfig(new NetworkProxyConfigDTO(ProxyMode.MANUAL, manual));

        assertEquals("secret-value", manual.getPassword(), "入参应保持原样，避免控制器回传密文");
    }

    @Test
    @DisplayName("回读时密码自动解密为明文，供出网组件直接使用")
    void getProxyConfig_decryptsPassword() {
        String encrypted = passwordCrypto.encryptIfPresent("secret-value");
        when(userSettingService.get(SETTING_KEY)).thenReturn(
                "{\"mode\":\"MANUAL\",\"manual\":{\"type\":\"HTTP\",\"host\":\"p\",\"port\":1,"
                        + "\"username\":\"alice\",\"password\":\"" + encrypted + "\"}}");

        assertEquals("secret-value", service.getProxyConfig().getManual().getPassword());
    }

    @Test
    @DisplayName("存量明文密码可直接回读，不需要迁移脚本")
    void getProxyConfig_passesThroughLegacyPlaintext() {
        when(userSettingService.get(SETTING_KEY)).thenReturn(
                "{\"mode\":\"MANUAL\",\"manual\":{\"type\":\"HTTP\",\"host\":\"p\",\"port\":1,"
                        + "\"password\":\"legacy-plain\"}}");

        assertEquals("legacy-plain", service.getProxyConfig().getManual().getPassword());
    }

    // ========== getProxyConfigForApi（密码不出机） ==========

    @Test
    @DisplayName("API 视图把密码替换为掩码")
    void getProxyConfigForApi_masksPassword() {
        String encrypted = passwordCrypto.encryptIfPresent("secret-value");
        when(userSettingService.get(SETTING_KEY)).thenReturn(
                "{\"mode\":\"MANUAL\",\"manual\":{\"type\":\"HTTP\",\"host\":\"p\",\"port\":1,"
                        + "\"username\":\"alice\",\"password\":\"" + encrypted + "\"}}");

        NetworkProxyConfigDTO api = service.getProxyConfigForApi();

        assertEquals(NetworkProxyConfigService.PASSWORD_MASK, api.getManual().getPassword());
        assertEquals("alice", api.getManual().getUsername(), "用户名仍需回显供 UI 展示");
    }

    @Test
    @DisplayName("没有密码时 API 视图不伪造掩码")
    void getProxyConfigForApi_leavesEmptyPasswordAlone() {
        when(userSettingService.get(SETTING_KEY)).thenReturn(
                "{\"mode\":\"MANUAL\",\"manual\":{\"type\":\"HTTP\",\"host\":\"p\",\"port\":1}}");

        assertNull(service.getProxyConfigForApi().getManual().getPassword());
    }

    @Test
    @DisplayName("回传掩码表示沿用已存密码：只改端口不会把密码抹掉")
    void saveProxyConfig_maskPreservesStoredPassword() throws Exception {
        String encrypted = passwordCrypto.encryptIfPresent("secret-value");
        when(userSettingService.get(SETTING_KEY)).thenReturn(
                "{\"mode\":\"MANUAL\",\"manual\":{\"type\":\"HTTP\",\"host\":\"p\",\"port\":8080,"
                        + "\"username\":\"alice\",\"password\":\"" + encrypted + "\"}}");

        // 用户只改了端口，密码框里是 GET 回来的掩码
        service.saveProxyConfig(new NetworkProxyConfigDTO(ProxyMode.MANUAL,
                new ManualProxyConfig("HTTP", "p", 9090, "alice", NetworkProxyConfigService.PASSWORD_MASK)));

        NetworkProxyConfigDTO stored = capturedStored();
        assertEquals(9090, stored.getManual().getPort(), "端口应已更新");
        assertEquals("secret-value", passwordCrypto.decryptIfPresent(stored.getManual().getPassword()),
                "密码应沿用已存值");
    }

    @Test
    @DisplayName("回传空串表示主动清空密码，且不去读已存值")
    void saveProxyConfig_emptyPasswordClearsIt() throws Exception {
        service.saveProxyConfig(new NetworkProxyConfigDTO(ProxyMode.MANUAL,
                new ManualProxyConfig("HTTP", "p", 8080, null, "")));

        assertEquals("", capturedStored().getManual().getPassword());
        verify(userSettingService, never()).get(SETTING_KEY);
    }

    @Test
    @DisplayName("非掩码保存不额外读一次配置")
    void saveProxyConfig_skipsLookupWhenPasswordProvided() {
        service.saveProxyConfig(new NetworkProxyConfigDTO(ProxyMode.MANUAL,
                new ManualProxyConfig("HTTP", "p", 8080, "alice", "brand-new")));

        verify(userSettingService, never()).get(SETTING_KEY);
    }

    // ========== proxyAuthenticator（认证代理转发） ==========

    @Test
    @DisplayName("MANUAL 代理挑战时返回配置的凭据")
    void proxyAuthenticator_answersMatchingProxyChallenge() {
        when(userSettingService.get(SETTING_KEY)).thenReturn(
                "{\"mode\":\"MANUAL\",\"manual\":{\"type\":\"HTTP\",\"host\":\"proxy.corp\",\"port\":8080,"
                        + "\"username\":\"alice\",\"password\":\"secret-value\"}}");

        PasswordAuthentication auth = requestAuth(service.proxyAuthenticator(),
                Authenticator.RequestorType.PROXY, "proxy.corp", 8080);

        assertNotNull(auth, "应给出代理凭据");
        assertEquals("alice", auth.getUserName());
        assertEquals("secret-value", new String(auth.getPassword()));
    }

    @Test
    @DisplayName("目标服务器的 401 不会拿到代理凭据")
    void proxyAuthenticator_withholdsFromServerChallenge() {
        PasswordAuthentication auth = requestAuth(service.proxyAuthenticator(),
                Authenticator.RequestorType.SERVER, "api.openai.com", 443);

        assertNull(auth, "SERVER 类型挑战必须返回 null");
        verify(userSettingService, never()).get(SETTING_KEY);
    }

    @Test
    @DisplayName("挑战方与配置的代理不一致时不发凭据")
    void proxyAuthenticator_withholdsFromForeignProxy() {
        when(userSettingService.get(SETTING_KEY)).thenReturn(
                "{\"mode\":\"MANUAL\",\"manual\":{\"type\":\"HTTP\",\"host\":\"proxy.corp\",\"port\":8080,"
                        + "\"username\":\"alice\",\"password\":\"secret-value\"}}");

        assertNull(requestAuth(service.proxyAuthenticator(),
                Authenticator.RequestorType.PROXY, "evil.proxy", 8080), "主机不符不应发凭据");
        assertNull(requestAuth(service.proxyAuthenticator(),
                Authenticator.RequestorType.PROXY, "proxy.corp", 3128), "端口不符不应发凭据");
    }

    @Test
    @DisplayName("SYSTEM 模式没有可用凭据")
    void proxyAuthenticator_systemModeHasNoCredentials() {
        when(userSettingService.get(SETTING_KEY)).thenReturn("{\"mode\":\"SYSTEM\"}");

        assertNull(requestAuth(service.proxyAuthenticator(),
                Authenticator.RequestorType.PROXY, "127.0.0.1", 7890));
    }

    @Test
    @DisplayName("MANUAL 未配用户名时不发凭据")
    void proxyAuthenticator_noUsernameMeansNoCredentials() {
        when(userSettingService.get(SETTING_KEY)).thenReturn(
                "{\"mode\":\"MANUAL\",\"manual\":{\"type\":\"HTTP\",\"host\":\"proxy.corp\",\"port\":8080}}");

        assertNull(requestAuth(service.proxyAuthenticator(),
                Authenticator.RequestorType.PROXY, "proxy.corp", 8080));
    }

    @Test
    @DisplayName("认证器发出的是解密后的明文密码")
    void proxyAuthenticator_sendsDecryptedPassword() {
        String encrypted = passwordCrypto.encryptIfPresent("secret-value");
        when(userSettingService.get(SETTING_KEY)).thenReturn(
                "{\"mode\":\"MANUAL\",\"manual\":{\"type\":\"HTTP\",\"host\":\"proxy.corp\",\"port\":8080,"
                        + "\"username\":\"alice\",\"password\":\"" + encrypted + "\"}}");

        PasswordAuthentication auth = requestAuth(service.proxyAuthenticator(),
                Authenticator.RequestorType.PROXY, "proxy.corp", 8080);

        assertNotNull(auth);
        assertEquals("secret-value", new String(auth.getPassword()), "发给代理的必须是明文，不能是密文");
    }

    @Test
    @DisplayName("改配置后同一认证器实例立即用新凭据")
    void proxyAuthenticator_reflectsConfigChangeWithoutRestart() {
        when(userSettingService.get(SETTING_KEY)).thenReturn(
                "{\"mode\":\"MANUAL\",\"manual\":{\"type\":\"HTTP\",\"host\":\"proxy.corp\",\"port\":8080,"
                        + "\"username\":\"alice\",\"password\":\"old\"}}");
        Authenticator authenticator = service.proxyAuthenticator();
        assertEquals("old", new String(requestAuth(authenticator,
                Authenticator.RequestorType.PROXY, "proxy.corp", 8080).getPassword()));

        when(userSettingService.get(SETTING_KEY)).thenReturn(
                "{\"mode\":\"MANUAL\",\"manual\":{\"type\":\"HTTP\",\"host\":\"proxy.corp\",\"port\":8080,"
                        + "\"username\":\"bob\",\"password\":\"new\"}}");

        PasswordAuthentication after = requestAuth(authenticator,
                Authenticator.RequestorType.PROXY, "proxy.corp", 8080);
        assertEquals("bob", after.getUserName());
        assertEquals("new", new String(after.getPassword()));
    }

    // ========== SOCKS5 生效告警 ==========

    @Test
    @DisplayName("MANUAL SOCKS5 带生效告警，HTTP 不带")
    void getEffectiveProxy_warnsAboutSocks() {
        when(userSettingService.get(SETTING_KEY))
                .thenReturn("{\"mode\":\"MANUAL\",\"manual\":{\"type\":\"SOCKS5\",\"host\":\"h\",\"port\":1080}}")
                .thenReturn("{\"mode\":\"MANUAL\",\"manual\":{\"type\":\"HTTP\",\"host\":\"h\",\"port\":8080}}");

        assertNotNull(service.getEffectiveProxy().getWarning(), "SOCKS5 会被 HttpClient 忽略，必须告警");
        assertNull(service.getEffectiveProxy().getWarning(), "HTTP 代理不应有告警");
    }

    @Test
    @DisplayName("SYSTEM 探测到 SOCKS 代理同样告警")
    void getEffectiveProxy_warnsAboutSystemSocks() {
        when(userSettingService.get(SETTING_KEY)).thenReturn("{\"mode\":\"SYSTEM\"}");
        when(systemProxyService.detectSystemProxy()).thenReturn(new SystemProxyInfo(
                true, "127.0.0.1", 1080, "SOCKS5", "env", "socks5://127.0.0.1:1080"));

        assertNotNull(service.getEffectiveProxy().getWarning());
    }

    @Test
    @DisplayName("authenticated 只反映是否配了用户名，且不回传密码")
    void getEffectiveProxy_reportsAuthenticatedFlag() {
        when(userSettingService.get(SETTING_KEY))
                .thenReturn("{\"mode\":\"MANUAL\",\"manual\":{\"type\":\"HTTP\",\"host\":\"h\",\"port\":8080,"
                        + "\"username\":\"alice\",\"password\":\"p\"}}")
                .thenReturn("{\"mode\":\"MANUAL\",\"manual\":{\"type\":\"HTTP\",\"host\":\"h\",\"port\":8080}}");

        assertTrue(service.getEffectiveProxy().isAuthenticated());
        assertFalse(service.getEffectiveProxy().isAuthenticated());
    }

    @Test
    @DisplayName("SYSTEM 模式 authenticated 恒为 false：注册表里没有凭据")
    void getEffectiveProxy_systemNeverAuthenticated() {
        when(userSettingService.get(SETTING_KEY)).thenReturn("{\"mode\":\"SYSTEM\"}");
        when(systemProxyService.detectSystemProxy()).thenReturn(detected());

        assertFalse(service.getEffectiveProxy().isAuthenticated());
    }

    private NetworkProxyConfigDTO capturedStored() throws Exception {
        ArgumentCaptor<String> json = ArgumentCaptor.forClass(String.class);
        verify(userSettingService).save(eq(SETTING_KEY), json.capture());
        return objectMapper.readValue(json.getValue(), NetworkProxyConfigDTO.class);
    }

    /**
     * 触发一次认证挑战。用实例方法 {@code requestPasswordAuthenticationInstance}——
     * 静态的 {@code Authenticator.requestPasswordAuthentication} 走的是全局默认认证器，
     * 测不到我们这个实例。
     */
    private static PasswordAuthentication requestAuth(
            Authenticator authenticator, Authenticator.RequestorType type, String host, int port) {
        return authenticator.requestPasswordAuthenticationInstance(
                host, null, port, "https", "probe", "Basic", null, type);
    }

    @Test
    @DisplayName("null 配置在持久化前被拒绝")
    void saveProxyConfig_nullRejectedBeforePersistence() {
        IllegalArgumentException failure = assertThrows(
                IllegalArgumentException.class, () -> service.saveProxyConfig(null));

        assertEquals("代理配置不能为空", failure.getMessage());
        verify(userSettingService, never()).save(anyString(), anyString());
    }

    @Test
    @DisplayName("MANUAL 未知协议类型按 HTTP 代理处理")
    void buildProxySelector_unknownManualTypeDefaultsToHttp() {
        when(userSettingService.get(SETTING_KEY)).thenReturn(
                "{\"mode\":\"MANUAL\",\"manual\":{\"type\":\"HTTPS\","
                        + "\"host\":\"proxy.corp\",\"port\":8443}}");

        Proxy proxy = soleProxy(service.buildProxySelector());

        assertEquals(Proxy.Type.HTTP, proxy.type());
        assertEquals(8443, ((InetSocketAddress) proxy.address()).getPort());
    }

    @Test
    @DisplayName("SYSTEM 检测 SOCKS5 时保留 SOCKS 类型与地址")
    void buildProxySelector_systemSocksUsesDetectedAddress() {
        when(userSettingService.get(SETTING_KEY)).thenReturn("{\"mode\":\"SYSTEM\"}");
        when(systemProxyService.detectSystemProxy()).thenReturn(new SystemProxyInfo(
                true, "127.0.0.1", 1080, "SOCKS5", "env", "socks5://127.0.0.1:1080"));

        Proxy proxy = soleProxy(service.buildProxySelector());

        assertEquals(Proxy.Type.SOCKS, proxy.type());
        assertEquals("127.0.0.1", ((InetSocketAddress) proxy.address()).getHostString());
        assertEquals(1080, ((InetSocketAddress) proxy.address()).getPort());
    }

    @Test
    @DisplayName("持久化失败不会错误失效当前动态 selector 缓存")
    void dynamicProxySelector_failedSaveKeepsLastWorkingSelector() {
        when(userSettingService.get(SETTING_KEY)).thenReturn("{\"mode\":\"DIRECT\"}");
        ProxySelector selector = service.dynamicProxySelector();
        assertEquals(Proxy.NO_PROXY, soleProxy(selector));
        doThrow(new RuntimeException("disk full"))
                .when(userSettingService).save(anyString(), anyString());

        assertThrows(RuntimeException.class, () -> service.saveProxyConfig(new NetworkProxyConfigDTO(
                ProxyMode.MANUAL, new ManualProxyConfig("HTTP", "new.proxy", 8080, null, null))));

        assertEquals(Proxy.NO_PROXY, soleProxy(selector));
        verify(userSettingService, times(1)).get(SETTING_KEY);
    }

    @Test
    @DisplayName("MANUAL 仅缺 host 或 port 都返回 manual_incomplete")
    void getEffectiveProxy_manualRequiresBothHostAndPort() {
        when(userSettingService.get(SETTING_KEY))
                .thenReturn("{\"mode\":\"MANUAL\",\"manual\":{\"type\":\"HTTP\",\"port\":8080}}")
                .thenReturn("{\"mode\":\"MANUAL\",\"manual\":{\"type\":\"HTTP\",\"host\":\"proxy\"}}");

        SystemProxyInfo missingHost = service.getEffectiveProxy();
        SystemProxyInfo missingPort = service.getEffectiveProxy();

        assertFalse(missingHost.isDetected());
        assertEquals("manual_incomplete", missingHost.getSource());
        assertFalse(missingPort.isDetected());
        assertEquals("manual_incomplete", missingPort.getSource());
        verify(systemProxyService, never()).detectSystemProxy();
    }

    @Test
    @DisplayName("系统代理探测返回 null 时 selector 降级为直连")
    void buildProxySelector_nullSystemDetectionFallsBackToDirect() {
        when(userSettingService.get(SETTING_KEY)).thenReturn("{\"mode\":\"SYSTEM\"}");
        when(systemProxyService.detectSystemProxy()).thenReturn(null);

        assertEquals(Proxy.NO_PROXY, soleProxy(service.buildProxySelector()));
    }

    @Test
    @DisplayName("系统代理探测返回 null 时返回明确未检测信息")
    void getEffectiveProxy_nullSystemDetectionReturnsNotDetected() {
        when(userSettingService.get(SETTING_KEY)).thenReturn("{\"mode\":\"SYSTEM\"}");
        when(systemProxyService.detectSystemProxy()).thenReturn(null);

        SystemProxyInfo info = service.getEffectiveProxy();

        assertNotNull(info);
        assertFalse(info.isDetected());
        assertEquals("not_detected", info.getSource());
        assertNull(info.getHost());
        assertNull(info.getPort());
    }
}
