package com.magicsqlai.config;

import com.jcraft.jsch.JSch;
import com.jcraft.jsch.Session;
import com.magicsqlai.entity.DataSource;
import com.magicsqlai.service.SshConfigResolver;
import lombok.extern.slf4j.Slf4j;

import java.util.Map;
import java.util.concurrent.ConcurrentHashMap;

@Slf4j
public class SshTunnel {

    /** 默认连接超时（毫秒），profile 未配置 timeout 时使用 */
    static final int DEFAULT_CONNECT_TIMEOUT_MILLIS = 10000;

    /** 每数据源独立的 SSH session（key 为数据源 id，不共享）；包级可见仅供测试 */
    static final Map<Long, Session> sessions = new ConcurrentHashMap<>();

    /**
     * 建立 SSH 隧道，返回本地转发端口。
     * SSH 参数经 SshConfigResolver 解析：sshProfileId 指向的配置优先，否则用内联字段。
     */
    public static int open(DataSource config) throws Exception {
        SshConfigResolver.EffectiveSshConfig ssh = SshConfigResolver.resolve(config);
        if (ssh == null) {
            throw new IllegalStateException("数据源未启用 SSH（sshEnabled != 1），无法建立隧道");
        }
        return open(config, ssh);
    }

    /** 建立 SSH 隧道（使用已解析、已解密的有效配置），返回本地转发端口 */
    public static int open(DataSource config, SshConfigResolver.EffectiveSshConfig ssh) throws Exception {
        JSch jsch = new JSch();

        if (ssh.privateKey() != null && !ssh.privateKey().isBlank()) {
            byte[] key = ssh.privateKey().getBytes();
            byte[] passphrase = ssh.passphrase() != null
                    ? ssh.passphrase().getBytes() : null;
            jsch.addIdentity("key", key, null, passphrase);
        }

        Session session = jsch.getSession(
                ssh.username(),
                ssh.host(),
                ssh.port() != null ? ssh.port() : 22);

        if (ssh.password() != null && !ssh.password().isBlank()) {
            session.setPassword(ssh.password());
        }

        session.setConfig("StrictHostKeyChecking", "no");
        int connectTimeout = ssh.timeout() != null && ssh.timeout() > 0
                ? ssh.timeout() * 1000
                : DEFAULT_CONNECT_TIMEOUT_MILLIS;
        session.connect(connectTimeout);

        // 本地随机端口转发到目标数据库
        int localPort = session.setPortForwardingL(0, config.getHost(), config.getPort());
        // 同数据源重建隧道时替换旧 session 并及时断开，避免旧转发端口泄漏
        Session previous = sessions.put(config.getId(), session);
        if (previous != null && previous != session && previous.isConnected()) {
            previous.disconnect();
        }
        log.info("SSH tunnel opened: localhost:{} -> {}:{}", localPort, config.getHost(), config.getPort());
        return localPort;
    }

    public static void close(Long id) {
        Session session = sessions.remove(id);
        if (session != null && session.isConnected()) {
            session.disconnect();
            log.info("SSH tunnel closed for datasource: {}", id);
        }
    }

    public static boolean isOpen(Long id) {
        Session s = sessions.get(id);
        return s != null && s.isConnected();
    }
}
