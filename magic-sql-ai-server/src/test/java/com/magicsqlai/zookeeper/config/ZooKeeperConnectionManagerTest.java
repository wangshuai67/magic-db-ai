package com.magicsqlai.zookeeper.config;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.magicsqlai.common.BusinessException;
import com.magicsqlai.entity.DataSource;
import org.apache.curator.framework.CuratorFramework;
import org.apache.curator.framework.imps.CuratorFrameworkState;
import org.junit.jupiter.api.Test;

import java.util.ArrayDeque;
import java.util.Deque;

import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.ArgumentMatchers.anyInt;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.*;

class ZooKeeperConnectionManagerTest {

    @Test
    void settingsUsePhaseOneDefaultsAndDigestAuthentication() {
        ZooKeeperConnectionManager manager = new ZooKeeperConnectionManager(new ObjectMapper());
        DataSource config = config(1L, " zk-a ", 22181, "{}");
        config.setUsername("reader");
        config.setPassword("secret");

        ZooKeeperConnectionManager.ClientSettings settings = manager.settings(config);

        assertEquals("zk-a:22181", settings.connectString());
        assertEquals(30_000, settings.sessionTimeoutMs());
        assertEquals(10_000, settings.connectionTimeoutMs());
        assertEquals(1_000, settings.retryBaseSleepMs());
        assertEquals(3, settings.retryCount());
        assertEquals("reader:secret", settings.digestAuthorization());
    }

    @Test
    void connectStringAndTimeoutPropertiesOverrideHostDefaults() {
        ZooKeeperConnectionManager manager = new ZooKeeperConnectionManager(new ObjectMapper());
        DataSource config = config(1L, null, null,
                "{\"connectString\":\"zk-a:2181,zk-b:2181/app\","
                        + "\"sessionTimeoutMs\":40000,\"connectionTimeoutMs\":5000,"
                        + "\"retryBaseSleepMs\":1500,\"retryCount\":5}");

        ZooKeeperConnectionManager.ClientSettings settings = manager.settings(config);

        assertEquals("zk-a:2181,zk-b:2181/app", settings.connectString());
        assertEquals(40_000, settings.sessionTimeoutMs());
        assertEquals(5_000, settings.connectionTimeoutMs());
        assertEquals(1_500, settings.retryBaseSleepMs());
        assertEquals(5, settings.retryCount());
    }

    @Test
    void tlsPropertiesAreRejectedButExplicitFalseIsAllowed() {
        ZooKeeperConnectionManager manager = new ZooKeeperConnectionManager(new ObjectMapper());

        assertDoesNotThrow(() -> manager.settings(config(1L, "zk", 2181, "{\"sslEnabled\":false}")));
        BusinessException error = assertThrows(BusinessException.class,
                () -> manager.settings(config(1L, "zk", 2181, "{\"secureClient\":true}")));
        assertTrue(error.getMessage().contains("does not support TLS"));
    }

    @Test
    void invalidPropertiesAndPartialDigestCredentialsAreRejected() {
        ZooKeeperConnectionManager manager = new ZooKeeperConnectionManager(new ObjectMapper());
        assertThrows(BusinessException.class,
                () -> manager.settings(config(1L, "zk", 2181, "[]")));
        assertThrows(BusinessException.class,
                () -> manager.settings(config(1L, "zk", 2181, "{\"connectionTimeoutMs\":1}")));

        DataSource usernameOnly = config(1L, "zk", 2181, "{}");
        usernameOnly.setUsername("reader");
        assertThrows(BusinessException.class, () -> manager.settings(usernameOnly));
    }

    @Test
    void probeUsesShortLivedClientAndClosesIt() throws Exception {
        CuratorFramework probe = startedClient();
        when(probe.checkExists().forPath("/")).thenReturn(new org.apache.zookeeper.data.Stat());
        StubManager manager = new StubManager(probe);
        DataSource config = config(null, "zk-a", 2181, "{}");

        assertTrue(manager.testConnection(config));

        verify(probe).close();
        assertEquals(0, manager.cachedConnectionCount());
    }

    @Test
    void invalidProbeConfigIsRejectedBeforeReturningFalse() {
        StubManager manager = new StubManager();
        DataSource config = config(null, "zk-a", 2181, "{\"sslEnabled\":true}");

        assertThrows(BusinessException.class, () -> manager.testConnection(config));
        assertEquals(0, manager.createdCount);
    }

    @Test
    void unreachableProbeFailsWithReadableTimeoutMessage() throws Exception {
        CuratorFramework probe = startedClient();
        when(probe.blockUntilConnected(anyInt(), eq(java.util.concurrent.TimeUnit.MILLISECONDS)))
                .thenReturn(false);
        StubManager manager = new StubManager(probe);

        BusinessException error = assertThrows(BusinessException.class,
                () -> manager.testConnection(config(null, "zk-a", 2181, "{}")));

        assertTrue(error.getMessage().contains("timed out"));
        assertTrue(error.getMessage().contains("10000"));
        // startClient 超时分支先 closeQuietly 再抛异常，catch(RuntimeException) 会再关一次，允许重复关闭
        verify(probe, atLeastOnce()).close();
    }

    @Test
    void probeFailureCarriesRootCauseMessage() throws Exception {
        CuratorFramework probe = startedClient();
        when(probe.checkExists().forPath("/"))
                .thenThrow(new RuntimeException("probe failed", new java.net.ConnectException("Connection refused")));
        StubManager manager = new StubManager(probe);

        BusinessException error = assertThrows(BusinessException.class,
                () -> manager.testConnection(config(null, "zk-a", 2181, "{}")));

        assertTrue(error.getMessage().contains("Connection refused"));
        verify(probe).close();
    }

    @Test
    void savedClientsReuseFingerprintReplaceChangedConfigAndInvalidate() throws Exception {
        CuratorFramework first = startedClient();
        CuratorFramework second = startedClient();
        StubManager manager = new StubManager(first, second);
        DataSource config = config(7L, "zk-a", 2181, "{}");

        assertSame(first, manager.getConnection(config));
        assertSame(first, manager.getConnection(config));
        assertEquals(1, manager.createdCount);
        assertEquals(1, manager.cachedConnectionCount());

        config.setHost("zk-b");
        assertSame(second, manager.getConnection(config));
        assertEquals(2, manager.createdCount);
        verify(first).close();

        manager.removeConnection(7L);
        verify(second).close();
        assertEquals(0, manager.cachedConnectionCount());
    }

    @Test
    void disconnectedCachedClientIsReplacedEvenWhenFingerprintMatches() throws Exception {
        CuratorFramework disconnected = startedClient();
        CuratorFramework replacement = startedClient();
        when(disconnected.getZookeeperClient().isConnected()).thenReturn(false);
        StubManager manager = new StubManager(disconnected, replacement);
        DataSource config = config(7L, "zk-a", 2181, "{}");

        assertSame(disconnected, manager.getConnection(config));
        assertSame(replacement, manager.getConnection(config));

        verify(disconnected).close();
        assertEquals(2, manager.createdCount);
    }

    @Test
    void closeClosesEveryCachedClient() throws Exception {
        CuratorFramework first = startedClient();
        CuratorFramework second = startedClient();
        StubManager manager = new StubManager(first, second);
        manager.getConnection(config(1L, "zk-a", 2181, "{}"));
        manager.getConnection(config(2L, "zk-b", 2181, "{}"));

        manager.close();

        verify(first).close();
        verify(second).close();
        assertEquals(0, manager.cachedConnectionCount());
    }

    private static CuratorFramework startedClient() throws Exception {
        CuratorFramework client = mock(CuratorFramework.class, RETURNS_DEEP_STUBS);
        when(client.getState()).thenReturn(CuratorFrameworkState.STARTED);
        when(client.getZookeeperClient().isConnected()).thenReturn(true);
        when(client.blockUntilConnected(anyInt(), eq(java.util.concurrent.TimeUnit.MILLISECONDS))).thenReturn(true);
        return client;
    }

    private static DataSource config(Long id, String host, Integer port, String properties) {
        DataSource value = new DataSource();
        value.setId(id);
        value.setHost(host);
        value.setPort(port);
        value.setProperties(properties);
        return value;
    }

    private static final class StubManager extends ZooKeeperConnectionManager {
        private final Deque<CuratorFramework> clients = new ArrayDeque<>();
        private int createdCount;

        private StubManager(CuratorFramework... clients) {
            super(new ObjectMapper());
            this.clients.addAll(java.util.List.of(clients));
        }

        @Override
        protected CuratorFramework newClient(ClientSettings settings) {
            createdCount++;
            if (clients.isEmpty()) {
                throw new AssertionError("unexpected client creation");
            }
            return clients.removeFirst();
        }
    }
}
