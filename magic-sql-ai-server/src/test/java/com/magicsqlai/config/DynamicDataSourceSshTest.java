package com.magicsqlai.config;

import com.magicsqlai.common.BusinessException;
import com.magicsqlai.entity.DataSource;
import com.magicsqlai.enums.DbTypeEnum;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;

import java.sql.SQLException;
import java.util.concurrent.atomic.AtomicInteger;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertSame;
import static org.junit.jupiter.api.Assertions.assertThrows;

/**
 * SSH 隧道与 JDBC URL 决策：自定义 URL + sshEnabled=1 也必须走隧道，
 * 且 URL 被重写到本地转发端口。通过替换包级 sshTunnelOpener 避免真实 SSH 连接。
 */
class DynamicDataSourceSshTest {

    private static final int LOCAL_PORT = 33306;

    private AtomicInteger tunnelOpens;

    @BeforeEach
    void setUp() {
        tunnelOpens = new AtomicInteger();
        DynamicDataSource.sshTunnelOpener = config -> {
            tunnelOpens.incrementAndGet();
            return LOCAL_PORT;
        };
    }

    @AfterEach
    void tearDown() {
        DynamicDataSource.sshTunnelOpener = SshTunnel::open;
    }

    private DataSource mysqlConfig() {
        DataSource config = new DataSource();
        config.setId(1L);
        config.setDbType("MYSQL");
        config.setHost("db.internal");
        config.setPort(3306);
        config.setDatabaseName("demo");
        config.setSshEnabled(1);
        return config;
    }

    @Test
    void customUrlWithSshGoesThroughTunnelAndRewritesConfiguredHostPort() throws SQLException {
        DataSource config = mysqlConfig();
        config.setUrl("jdbc:mysql://db.internal:3306/demo?useSSL=false");

        String url = DynamicDataSource.resolveJdbcUrl(config, DbTypeEnum.MYSQL);

        assertEquals("jdbc:mysql://127.0.0.1:" + LOCAL_PORT + "/demo?useSSL=false", url);
        assertEquals(1, tunnelOpens.get());
    }

    @Test
    void customUrlWithSshRewritesAuthorityWhenConfiguredHostNotInUrl() throws SQLException {
        DataSource config = mysqlConfig();
        config.setUrl("jdbc:postgresql://192.0.2.5:5432/demo");

        String url = DynamicDataSource.resolveJdbcUrl(config, DbTypeEnum.POSTGRESQL);

        assertEquals("jdbc:postgresql://127.0.0.1:" + LOCAL_PORT + "/demo", url);
        assertEquals(1, tunnelOpens.get());
    }

    @Test
    void customOracleThinUrlWithSshRewritesAtHostPortForm() throws SQLException {
        DataSource config = mysqlConfig();
        config.setDbType("ORACLE");
        config.setHost("oradb.internal");
        config.setPort(1521);
        config.setUrl("jdbc:oracle:thin:@oradb.internal:1521:ORCL");

        String url = DynamicDataSource.resolveJdbcUrl(config, DbTypeEnum.ORACLE);

        assertEquals("jdbc:oracle:thin:@127.0.0.1:" + LOCAL_PORT + ":ORCL", url);
        assertEquals(1, tunnelOpens.get());
    }

    @Test
    void customUrlWithoutLocatableHostPortFailsFastInsteadOfBypassingTunnel() {
        DataSource config = mysqlConfig();
        config.setDbType("H2");
        config.setHost(null);
        config.setPort(null);
        config.setUrl("jdbc:h2:mem:test");

        BusinessException e = assertThrows(BusinessException.class,
                () -> DynamicDataSource.resolveJdbcUrl(config, DbTypeEnum.H2));
        assertEquals("SSH 隧道已建立，但无法在自定义 JDBC URL 中定位目标 host:port 进行重写，"
                + "请改用主机/端口方式配置连接", e.getMessage());
        // 隧道已经建立（rewrite 失败是 fail-fast，不静默直连）
        assertEquals(1, tunnelOpens.get());
    }

    @Test
    void templateUrlWithSshBuildsFromLocalTunnelPort() throws SQLException {
        DataSource config = mysqlConfig();
        config.setUrl(null);

        String url = DynamicDataSource.resolveJdbcUrl(config, DbTypeEnum.MYSQL);

        assertEquals("jdbc:mysql://127.0.0.1:" + LOCAL_PORT
                + "/demo?useSSL=false&serverTimezone=UTC&allowPublicKeyRetrieval=true", url);
        assertEquals(1, tunnelOpens.get());
    }

    @Test
    void customUrlWithoutSshStaysUntouchedAndOpensNoTunnel() throws SQLException {
        DataSource config = mysqlConfig();
        config.setSshEnabled(0);
        config.setUrl("jdbc:mysql://db.internal:3306/demo?useSSL=false");

        String url = DynamicDataSource.resolveJdbcUrl(config, DbTypeEnum.MYSQL);

        assertEquals("jdbc:mysql://db.internal:3306/demo?useSSL=false", url);
        assertEquals(0, tunnelOpens.get());
    }

    @Test
    void businessExceptionFromTunnelResolutionPropagatesUnwrapped() {
        BusinessException profileMissing = new BusinessException("数据源引用的 SSH 配置不存在或已被删除（sshProfileId=7）");
        DynamicDataSource.sshTunnelOpener = config -> {
            throw profileMissing;
        };

        DataSource config = mysqlConfig();
        config.setSshProfileId(7L);

        BusinessException e = assertThrows(BusinessException.class,
                () -> DynamicDataSource.resolveJdbcUrl(config, DbTypeEnum.MYSQL));
        assertSame(profileMissing, e);
    }
}
