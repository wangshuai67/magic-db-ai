package com.magicsqlai.rocketmq.config;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.magicsqlai.common.BusinessException;
import com.magicsqlai.entity.DataSource;
import org.apache.rocketmq.remoting.protocol.body.ClusterInfo;
import org.apache.rocketmq.tools.admin.DefaultMQAdminExt;
import org.junit.jupiter.api.Test;

import java.util.ArrayDeque;
import java.util.Deque;

import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.Mockito.*;

class RocketMqConnectionManagerTest {

    @Test
    void settingsUseHostPortDefaultsAndAclCredentials() {
        RocketMqConnectionManager manager = new RocketMqConnectionManager(new ObjectMapper());
        DataSource config = config(1L, " mq-a ", 19876, "{\"tls\":true,\"requestTimeoutMs\":12000}");
        config.setUsername("access-key");
        config.setPassword("secret-key");

        RocketMqConnectionManager.ClientSettings settings = manager.settings(config);

        assertEquals("mq-a:19876", settings.nameServers());
        assertTrue(settings.tls());
        assertEquals(12_000, settings.requestTimeoutMs());
        assertEquals("access-key", settings.accessKey());
        assertEquals("secret-key", settings.secretKey());
    }

    @Test
    void nameserverPropertiesOverrideHostPortAndRequirePairedAclCredentials() {
        RocketMqConnectionManager manager = new RocketMqConnectionManager(new ObjectMapper());
        DataSource config = config(1L, "ignored", 9876,
                "{\"nameServers\":\"ns-a:9876;ns-b:9876\",\"tls\":false}");

        RocketMqConnectionManager.ClientSettings settings = manager.settings(config);

        assertEquals("ns-a:9876;ns-b:9876", settings.nameServers());
        assertFalse(settings.tls());

        config.setUsername("only-access-key");
        BusinessException error = assertThrows(BusinessException.class, () -> manager.settings(config));
        assertTrue(error.getMessage().contains("both username and password"));
    }

    @Test
    void invalidPropertiesAndMissingNameserverAreRejected() {
        RocketMqConnectionManager manager = new RocketMqConnectionManager(new ObjectMapper());

        assertThrows(BusinessException.class, () -> manager.settings(config(1L, "mq", 9876, "[]")));
        assertThrows(BusinessException.class, () -> manager.settings(config(1L, null, null, "{}")));
        assertThrows(BusinessException.class,
                () -> manager.settings(config(1L, "mq", 9876, "{\"requestTimeoutMs\":0}")));
    }

    @Test
    void savedAdminsReuseFingerprintReplaceChangedConfigInvalidateAndClose() throws Exception {
        DefaultMQAdminExt first = mock(DefaultMQAdminExt.class);
        DefaultMQAdminExt second = mock(DefaultMQAdminExt.class);
        StubManager manager = new StubManager(first, second);
        DataSource config = config(7L, "mq-a", 9876, "{}");

        assertSame(first, manager.getAdmin(config));
        assertSame(first, manager.getAdmin(config));
        assertEquals(1, manager.createdCount);
        assertEquals(1, manager.cachedConnectionCount());

        config.setHost("mq-b");
        assertSame(second, manager.getAdmin(config));
        verify(first).shutdown();
        assertEquals(2, manager.createdCount);

        manager.removeConnection(7L);
        verify(second).shutdown();
        assertEquals(0, manager.cachedConnectionCount());
    }

    @Test
    void probeUsesShortLivedAdminAndShutsItDown() throws Exception {
        DefaultMQAdminExt probe = mock(DefaultMQAdminExt.class);
        when(probe.examineBrokerClusterInfo()).thenReturn(new ClusterInfo());
        StubManager manager = new StubManager(probe);
        DataSource config = config(null, "mq-a", 9876, "{}");

        assertTrue(manager.testConnection(config));

        verify(probe).shutdown();
        assertEquals(0, manager.cachedConnectionCount());
    }

    @Test
    void closeShutsDownEveryCachedAdmin() throws Exception {
        DefaultMQAdminExt first = mock(DefaultMQAdminExt.class);
        DefaultMQAdminExt second = mock(DefaultMQAdminExt.class);
        StubManager manager = new StubManager(first, second);

        manager.getAdmin(config(1L, "mq-a", 9876, "{}"));
        manager.getAdmin(config(2L, "mq-b", 9876, "{}"));
        manager.close();

        verify(first).shutdown();
        verify(second).shutdown();
        assertEquals(0, manager.cachedConnectionCount());
    }

    private static DataSource config(Long id, String host, Integer port, String properties) {
        DataSource value = new DataSource();
        value.setId(id);
        value.setHost(host);
        value.setPort(port);
        value.setProperties(properties);
        return value;
    }

    private static final class StubManager extends RocketMqConnectionManager {
        private final Deque<DefaultMQAdminExt> admins = new ArrayDeque<>();
        private int createdCount;

        private StubManager(DefaultMQAdminExt... admins) {
            super(new ObjectMapper());
            this.admins.addAll(java.util.List.of(admins));
        }

        @Override
        protected DefaultMQAdminExt newAdmin(ClientSettings settings) {
            createdCount++;
            if (admins.isEmpty()) {
                throw new AssertionError("unexpected admin creation");
            }
            return admins.removeFirst();
        }
    }
}
