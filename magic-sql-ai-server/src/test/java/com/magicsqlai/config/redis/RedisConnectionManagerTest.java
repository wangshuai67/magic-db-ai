package com.magicsqlai.config.redis;

import com.magicsqlai.entity.DataSource;
import io.lettuce.core.RedisClient;
import io.lettuce.core.RedisURI;
import io.lettuce.core.api.StatefulRedisConnection;
import io.lettuce.core.api.sync.RedisCommands;
import io.lettuce.core.resource.ClientResources;
import org.junit.jupiter.api.Test;
import org.mockito.MockedStatic;

import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.*;

/**
 * RedisConnectionManager 单元测试。
 * 重点验证「每个 (数据源, db) 独立连接 + 建连时 select 一次」这一修复：
 * 旧实现用每数据源共享连接、db!=0 才 select，会导致 db=0 打在上一次 select 的库上、并发串库。
 * 用 mockStatic 拦截 RedisClient.create，避免依赖真实 Redis。
 */
class RedisConnectionManagerTest {

    private DataSource standaloneConfig(long id) {
        DataSource ds = new DataSource();
        ds.setId(id);
        ds.setHost("localhost");
        ds.setPort(6379);
        // properties 为空 → getMode 返回 standalone
        return ds;
    }

    @Test
    void getCommands_selectsTargetDbOnceAtConnect_andReusesPerDbConnection() {
        RedisConnectionManager mgr = new RedisConnectionManager();
        DataSource cfg = standaloneConfig(1L);

        RedisClient client = mock(RedisClient.class);
        // 每次 connect() 返回一条新的 mock 连接
        RedisCommands<String, String> cmdDb3a = mock(RedisCommands.class);
        StatefulRedisConnection<String, String> connDb3 = mock(StatefulRedisConnection.class);
        when(connDb3.isOpen()).thenReturn(true);
        when(connDb3.sync()).thenReturn(cmdDb3a);
        when(client.connect()).thenReturn(connDb3);

        try (MockedStatic<RedisClient> stat = mockStatic(RedisClient.class)) {
            stat.when(() -> RedisClient.create(any(ClientResources.class), any(RedisURI.class)))
                    .thenReturn(client);

            // 首次取 db=3：应 connect 一次并 select(3) 一次
            RedisCommands<String, String> c1 = mgr.getCommands(cfg, 3);
            assertSame(cmdDb3a, c1);
            verify(cmdDb3a, times(1)).select(3);

            // 再次取 db=3：复用同一连接，不应再 connect、不应再 select
            RedisCommands<String, String> c2 = mgr.getCommands(cfg, 3);
            assertSame(cmdDb3a, c2);
            verify(client, times(1)).connect();
            verify(cmdDb3a, times(1)).select(3);
        }
    }

    @Test
    void getCommands_db0_neverSelects_andIsIsolatedFromOtherDb() {
        RedisConnectionManager mgr = new RedisConnectionManager();
        DataSource cfg = standaloneConfig(2L);

        RedisClient client = mock(RedisClient.class);

        RedisCommands<String, String> cmdDb3 = mock(RedisCommands.class);
        StatefulRedisConnection<String, String> connDb3 = mock(StatefulRedisConnection.class);
        when(connDb3.isOpen()).thenReturn(true);
        when(connDb3.sync()).thenReturn(cmdDb3);

        RedisCommands<String, String> cmdDb0 = mock(RedisCommands.class);
        StatefulRedisConnection<String, String> connDb0 = mock(StatefulRedisConnection.class);
        when(connDb0.isOpen()).thenReturn(true);
        when(connDb0.sync()).thenReturn(cmdDb0);

        // 第一次 connect → db3 连接，第二次 connect → db0 连接
        when(client.connect()).thenReturn(connDb3, connDb0);

        try (MockedStatic<RedisClient> stat = mockStatic(RedisClient.class)) {
            stat.when(() -> RedisClient.create(any(ClientResources.class), any(RedisURI.class)))
                    .thenReturn(client);

            // 先用 db=3
            mgr.getCommands(cfg, 3);
            verify(cmdDb3, times(1)).select(3);

            // 再用 db=0：必须是另一条独立连接，且从不 select（旧 bug 会打在 db3 上）
            RedisCommands<String, String> c0 = mgr.getCommands(cfg, 0);
            assertSame(cmdDb0, c0);
            verify(cmdDb0, never()).select(anyInt());
            // 两条连接互相独立：db0 的调用不会落到 db3 的连接上
            verify(client, times(2)).connect();
        }
    }
}
