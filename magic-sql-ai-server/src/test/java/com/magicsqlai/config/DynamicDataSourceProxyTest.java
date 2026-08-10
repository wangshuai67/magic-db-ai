package com.magicsqlai.config;

import com.alibaba.druid.pool.DruidDataSource;
import com.magicsqlai.common.BusinessException;
import com.magicsqlai.entity.DataSource;
import com.magicsqlai.enums.DbTypeEnum;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;

import static org.junit.jupiter.api.Assertions.*;

/**
 * 连接级代理属性的行为约束。
 *
 * 重点不是"能设上代理"，而是：不支持的组合必须显式报错，
 * 不能静默忽略让用户以为在走代理、实际直连。
 */
class DynamicDataSourceProxyTest {

    private DataSource proxyConfig(String type, String host, Integer port) {
        DataSource ds = new DataSource();
        ds.setId(1L);
        ds.setName("test-conn");
        ds.setHttpProxyEnabled(1);
        ds.setHttpProxyType(type);
        ds.setHttpProxyHost(host);
        ds.setHttpProxyPort(port);
        return ds;
    }

    @Test
    @DisplayName("未启用代理时不写入任何驱动属性")
    void disabledProxyAddsNothing() {
        DruidDataSource ds = new DruidDataSource();
        DataSource config = new DataSource();
        config.setHttpProxyEnabled(0);
        // 即使残留了主机端口，enabled=0 也不应生效
        config.setHttpProxyHost("127.0.0.1");
        config.setHttpProxyPort(1080);

        DynamicDataSource.applyProxyProperties(ds, config, DbTypeEnum.MYSQL);

        assertTrue(ds.getConnectProperties().isEmpty(), "关闭代理时不应写入连接属性");
    }

    @Test
    @DisplayName("httpProxyEnabled 为 null（旧数据）时按关闭处理")
    void nullEnabledTreatedAsDisabled() {
        DruidDataSource ds = new DruidDataSource();
        DataSource config = new DataSource();
        config.setHttpProxyEnabled(null);

        assertDoesNotThrow(() -> DynamicDataSource.applyProxyProperties(ds, config, DbTypeEnum.MYSQL));
        assertTrue(ds.getConnectProperties().isEmpty());
    }

    @Test
    @DisplayName("MySQL 系 SOCKS5 写入 socksProxyHost/Port 连接属性")
    void mysqlSocksUsesConnectionProperties() {
        DruidDataSource ds = new DruidDataSource();
        DynamicDataSource.applyProxyProperties(ds, proxyConfig("SOCKS5", "192.0.2.9", 1080), DbTypeEnum.MYSQL);

        assertEquals("192.0.2.9", ds.getConnectProperties().getProperty("socksProxyHost"));
        assertEquals("1080", ds.getConnectProperties().getProperty("socksProxyPort"));
    }

    @Test
    @DisplayName("TiDB 等 MySQL 驱动家族共享同一套 SOCKS 属性")
    void mysqlFamilySharesSocksSupport() {
        for (DbTypeEnum t : new DbTypeEnum[]{DbTypeEnum.TIDB, DbTypeEnum.DORIS, DbTypeEnum.STARROCKS}) {
            DruidDataSource ds = new DruidDataSource();
            DynamicDataSource.applyProxyProperties(ds, proxyConfig("SOCKS5", "h", 1080), t);
            assertEquals("h", ds.getConnectProperties().getProperty("socksProxyHost"), t + " 应支持 SOCKS");
        }
    }

    @Test
    @DisplayName("MySQL 上选 HTTP 代理必须报错——裸 TCP 协议下 HTTP 代理无效")
    void mysqlRejectsHttpProxy() {
        DruidDataSource ds = new DruidDataSource();
        BusinessException ex = assertThrows(BusinessException.class,
                () -> DynamicDataSource.applyProxyProperties(ds, proxyConfig("HTTP", "p", 8080), DbTypeEnum.MYSQL));
        assertTrue(ex.getMessage().contains("SOCKS"), "应提示改用 SOCKS，实际: " + ex.getMessage());
    }

    @Test
    @DisplayName("ClickHouse 使用 proxy_type/proxy_host/proxy_port")
    void clickHouseUsesOwnProxyOptions() {
        DruidDataSource ds = new DruidDataSource();
        DynamicDataSource.applyProxyProperties(ds, proxyConfig("HTTP", "proxy.corp", 3128), DbTypeEnum.CLICKHOUSE);

        assertEquals("HTTP", ds.getConnectProperties().getProperty("proxy_type"));
        assertEquals("proxy.corp", ds.getConnectProperties().getProperty("proxy_host"));
        assertEquals("3128", ds.getConnectProperties().getProperty("proxy_port"));
    }

    @Test
    @DisplayName("ClickHouse 的 SOCKS4/5 都归一为驱动认识的 SOCKS")
    void clickHouseNormalizesSocksVariants() {
        for (String t : new String[]{"SOCKS4", "SOCKS5"}) {
            DruidDataSource ds = new DruidDataSource();
            DynamicDataSource.applyProxyProperties(ds, proxyConfig(t, "h", 1080), DbTypeEnum.CLICKHOUSE);
            assertEquals("SOCKS", ds.getConnectProperties().getProperty("proxy_type"));
        }
    }

    @Test
    @DisplayName("PostgreSQL/Oracle/MariaDB 驱动无连接级代理，必须报错并指向 SSH 隧道")
    void unsupportedDriversRejectProxy() {
        for (DbTypeEnum t : new DbTypeEnum[]{DbTypeEnum.POSTGRESQL, DbTypeEnum.ORACLE,
                DbTypeEnum.SQLSERVER, DbTypeEnum.MARIADB}) {
            DruidDataSource ds = new DruidDataSource();
            BusinessException ex = assertThrows(BusinessException.class,
                    () -> DynamicDataSource.applyProxyProperties(ds, proxyConfig("SOCKS5", "h", 1080), t),
                    t + " 不支持连接级代理，应显式报错");
            assertTrue(ex.getMessage().contains("SSH"), t + " 应给出 SSH 隧道替代方案");
        }
    }

    @Test
    @DisplayName("带认证的代理必须报错——驱动没有认证参数，静默忽略会让用户误判")
    void authenticatedProxyRejected() {
        DataSource config = proxyConfig("SOCKS5", "h", 1080);
        config.setHttpProxyUsername("user");
        config.setHttpProxyPassword("secret");

        BusinessException ex = assertThrows(BusinessException.class,
                () -> DynamicDataSource.applyProxyProperties(new DruidDataSource(), config, DbTypeEnum.MYSQL));
        assertFalse(ex.getMessage().contains("secret"), "报错信息不得泄露代理密码");
    }

    @Test
    @DisplayName("启用代理但主机为空/端口非法时报错")
    void invalidProxyTargetRejected() {
        assertThrows(BusinessException.class, () -> DynamicDataSource.applyProxyProperties(
                new DruidDataSource(), proxyConfig("SOCKS5", "  ", 1080), DbTypeEnum.MYSQL));
        assertThrows(BusinessException.class, () -> DynamicDataSource.applyProxyProperties(
                new DruidDataSource(), proxyConfig("SOCKS5", "h", 0), DbTypeEnum.MYSQL));
        assertThrows(BusinessException.class, () -> DynamicDataSource.applyProxyProperties(
                new DruidDataSource(), proxyConfig("SOCKS5", "h", 70000), DbTypeEnum.MYSQL));
        assertThrows(BusinessException.class, () -> DynamicDataSource.applyProxyProperties(
                new DruidDataSource(), proxyConfig("SOCKS5", "h", null), DbTypeEnum.MYSQL));
    }

    @Test
    @DisplayName("未知代理类型报错")
    void unknownProxyTypeRejected() {
        assertThrows(BusinessException.class, () -> DynamicDataSource.applyProxyProperties(
                new DruidDataSource(), proxyConfig("FTP", "h", 1080), DbTypeEnum.MYSQL));
    }

    @Test
    @DisplayName("不污染 JVM 全局代理属性——否则会打挂 AI 网关等自身出网请求")
    void doesNotTouchGlobalJvmProxy() {
        String[] keys = {"http.proxyHost", "https.proxyHost", "socksProxyHost", "socksProxyPort"};
        java.util.Map<String, String> before = new java.util.HashMap<>();
        for (String k : keys) before.put(k, System.getProperty(k));

        DynamicDataSource.applyProxyProperties(new DruidDataSource(),
                proxyConfig("SOCKS5", "192.0.2.9", 1080), DbTypeEnum.MYSQL);

        for (String k : keys) {
            assertEquals(before.get(k), System.getProperty(k),
                    "代理配置不应修改 JVM 全局属性 " + k);
        }
    }
}
