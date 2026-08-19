package com.magicsqlai.rabbitmq.config;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.magicsqlai.common.BusinessException;
import com.magicsqlai.entity.DataSource;
import com.rabbitmq.client.Channel;
import com.rabbitmq.client.Connection;
import org.junit.jupiter.api.Test;

import java.util.ArrayDeque;
import java.util.Deque;
import java.util.Map;

import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.*;

class RabbitMqConnectionManagerTest {

    @Test
    void settingsNormalizeAddressesAndApplyHeartbeatRecoveryAndTlsFlags() {
        RabbitMqConnectionManager manager = new RabbitMqConnectionManager(new ObjectMapper());
        DataSource config = config(7L, " Rabbit-A , rabbit-b:5678 ", 5672,
                "{\"virtualHost\":\"/team\",\"requestedHeartbeat\":45,\"connectionTimeoutMs\":7000,"
                        + "\"handshakeTimeoutMs\":8000,\"automaticRecovery\":false,\"topologyRecovery\":true,"
                        + "\"tlsEnabled\":true,\"tlsSkipVerify\":true}");
        config.setUsername("reader");
        config.setPassword("secret");

        RabbitMqConnectionManager.ConnectionSettings settings = manager.settings(config);

        assertEquals("rabbit-a:5672,rabbit-b:5678", settings.normalizedAddresses());
        assertEquals("/team", settings.virtualHost());
        assertEquals(45, settings.requestedHeartbeat());
        assertEquals(7_000, settings.connectionTimeoutMs());
        assertEquals(8_000, settings.handshakeTimeoutMs());
        assertFalse(settings.automaticRecovery());
        assertTrue(settings.topologyRecovery());
        assertTrue(settings.tlsEnabled());
        assertTrue(settings.tlsSkipVerify());
        assertEquals("reader", settings.username());
    }

    @Test
    void settingsRejectInvalidPropertiesAndPartialCredentials() {
        RabbitMqConnectionManager manager = new RabbitMqConnectionManager(new ObjectMapper());
        assertThrows(BusinessException.class, () -> manager.settings(config(1L, "rabbit", 5672, "[]")));
        assertThrows(BusinessException.class, () -> manager.settings(config(1L, "rabbit", 5672,
                "{\"connectionTimeoutMs\":99}")));

        DataSource usernameOnly = config(1L, "rabbit", 5672, "{}");
        usernameOnly.setUsername("reader");
        assertThrows(BusinessException.class, () -> manager.settings(usernameOnly));
    }

    @Test
    void probeUsesShortLivedConnectionAndReturnsSanitizedFailure() throws Exception {
        Connection connection = connection(true, Map.of("product", "RabbitMQ", "version", "3.13"));
        StubManager success = new StubManager(connection);

        RabbitMqConnectionManager.ProbeResult probe = success.probe(config(null, "rabbit", 5672, "{}"));

        assertTrue(probe.connected());
        assertEquals("RabbitMQ", probe.serverProperties().get("product"));
        verify(connection).close();
        assertEquals(0, success.cachedConnectionCount());

        StubManager failure = new StubManager();
        RabbitMqConnectionManager.ProbeResult rejected = failure.probe(config(null, "rabbit", 5672, "{}"));
        assertFalse(rejected.connected());
        assertEquals("RabbitMQ connection failed", rejected.message());
        assertFalse(rejected.message().contains("rabbit"));
    }

    @Test
    void savedConnectionsReuseNormalizedFingerprintReplaceChangedSettingsAndCleanup() throws Exception {
        Connection first = connection(true, Map.of());
        Connection replacement = connection(true, Map.of());
        StubManager manager = new StubManager(first, replacement);
        DataSource config = config(9L, "Rabbit-A", 5672, "{\"requestedHeartbeat\":30}");

        assertSame(first, manager.getConnection(config));
        config.setHost("rabbit-a");
        assertSame(first, manager.getConnection(config));
        assertEquals(1, manager.createdCount);

        config.setProperties("{\"requestedHeartbeat\":31}");
        assertSame(replacement, manager.getConnection(config));
        verify(first).close();

        manager.removeConnection(9L);
        verify(replacement).close();
        assertEquals(0, manager.cachedConnectionCount());
    }

    @Test
    void closedCachedConnectionIsReplacedAndPreDestroyClosesRemainingConnections() throws Exception {
        Connection closed = connection(false, Map.of());
        Connection replacement = connection(true, Map.of());
        Connection second = connection(true, Map.of());
        StubManager manager = new StubManager(closed, replacement, second);

        assertSame(closed, manager.getConnection(config(1L, "rabbit-a", 5672, "{}")));
        assertSame(replacement, manager.getConnection(config(1L, "rabbit-a", 5672, "{}")));
        manager.getConnection(config(2L, "rabbit-b", 5672, "{}"));
        manager.close();

        verify(closed).close();
        verify(replacement).close();
        verify(second).close();
        assertEquals(0, manager.cachedConnectionCount());
    }

    private static Connection connection(boolean open, Map<String, Object> serverProperties) throws Exception {
        Connection connection = mock(Connection.class);
        when(connection.isOpen()).thenReturn(open);
        when(connection.getServerProperties()).thenReturn(serverProperties);
        return connection;
    }

    private static DataSource config(Long id, String host, Integer port, String properties) {
        DataSource value = new DataSource();
        value.setId(id);
        value.setHost(host);
        value.setPort(port);
        value.setProperties(properties);
        return value;
    }

    private static final class StubManager extends RabbitMqConnectionManager {
        private final Deque<Connection> connections = new ArrayDeque<>();
        private int createdCount;

        private StubManager(Connection... connections) {
            super(new ObjectMapper());
            this.connections.addAll(java.util.List.of(connections));
        }

        @Override
        protected Connection newConnection(ConnectionSettings settings) {
            createdCount++;
            if (connections.isEmpty()) {
                throw new IllegalStateException("broker.example.internal:5672 credentials invalid");
            }
            return connections.removeFirst();
        }
    }
}
