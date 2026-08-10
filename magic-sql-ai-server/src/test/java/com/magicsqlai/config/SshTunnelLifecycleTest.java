package com.magicsqlai.config;

import com.jcraft.jsch.Session;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.Test;

import static org.junit.jupiter.api.Assertions.assertDoesNotThrow;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertTrue;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

/**
 * 每数据源独立的隧道生命周期：session 按数据源 id 隔离，不共享；
 * close 只断开指定 id，其余数据源的隧道不受影响。
 */
class SshTunnelLifecycleTest {

    @AfterEach
    void tearDown() {
        SshTunnel.sessions.clear();
    }

    private Session connectedSession() {
        Session session = mock(Session.class);
        when(session.isConnected()).thenReturn(true);
        return session;
    }

    @Test
    void closeDisconnectsOnlyTheGivenDataSourceSession() {
        Session s1 = connectedSession();
        Session s2 = connectedSession();
        SshTunnel.sessions.put(1L, s1);
        SshTunnel.sessions.put(2L, s2);

        SshTunnel.close(1L);

        verify(s1).disconnect();
        verify(s2, never()).disconnect();
        assertFalse(SshTunnel.isOpen(1L));
        assertTrue(SshTunnel.isOpen(2L));
    }

    @Test
    void closeWithoutSessionIsNoOp() {
        assertDoesNotThrow(() -> SshTunnel.close(999L));
    }

    @Test
    void closeDoesNotDisconnectAlreadyDisconnectedSessionButRemovesIt() {
        Session session = mock(Session.class);
        when(session.isConnected()).thenReturn(false);
        SshTunnel.sessions.put(3L, session);

        SshTunnel.close(3L);

        verify(session, never()).disconnect();
        assertFalse(SshTunnel.isOpen(3L));
        assertFalse(SshTunnel.sessions.containsKey(3L));
    }

    @Test
    void isOpenReflectsSessionConnectionState() {
        Session session = connectedSession();
        SshTunnel.sessions.put(4L, session);
        assertTrue(SshTunnel.isOpen(4L));

        when(session.isConnected()).thenReturn(false);
        assertFalse(SshTunnel.isOpen(4L));
    }
}
