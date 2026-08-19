package com.magicsqlai.zookeeper.service;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.magicsqlai.entity.DataSource;
import com.magicsqlai.enums.DbTypeEnum;
import com.magicsqlai.service.NativeDataSourceResolver;
import com.magicsqlai.zookeeper.config.ZooKeeperConnectionManager;
import com.magicsqlai.zookeeper.dto.ZooKeeperChildrenRequest;
import com.magicsqlai.zookeeper.dto.ZooKeeperNodeRequest;
import com.magicsqlai.zookeeper.dto.ZooKeeperUpdateNodeRequest;
import org.apache.curator.framework.CuratorFramework;
import org.apache.curator.test.TestingServer;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;

import java.nio.charset.StandardCharsets;

import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;

class ZooKeeperServiceImplIntegrationTest {

    private TestingServer server;
    private ZooKeeperConnectionManager connectionManager;
    private ZooKeeperServiceImpl service;
    private DataSource config;

    @BeforeEach
    void setUp() throws Exception {
        server = new TestingServer(true);
        connectionManager = new ZooKeeperConnectionManager(new ObjectMapper());
        NativeDataSourceResolver resolver = mock(NativeDataSourceResolver.class);
        config = new DataSource();
        config.setId(55L);
        config.setDbType("ZOOKEEPER");
        config.setProperties("{\"connectString\":\"" + server.getConnectString()
                + "\",\"allowWrite\":true}");
        config.setEnvironment("DEV");
        when(resolver.resolveSaved(eq(55L), any(DbTypeEnum.class))).thenReturn(config);
        service = new ZooKeeperServiceImpl(connectionManager, resolver, new ObjectMapper());
    }

    @AfterEach
    void tearDown() throws Exception {
        connectionManager.close();
        server.close();
    }

    @Test
    void realCuratorRoundTripCoversChildrenReadAndVersionedUpdate() throws Exception {
        CuratorFramework client = connectionManager.getConnection(config);
        client.create().creatingParentsIfNeeded().forPath("/app/alpha", "one".getBytes(StandardCharsets.UTF_8));
        client.create().forPath("/app/beta", new byte[]{(byte) 0xff, 0});

        ZooKeeperChildrenRequest childrenRequest = new ZooKeeperChildrenRequest();
        childrenRequest.setDataSourceId(55L);
        childrenRequest.setPath("/app");
        childrenRequest.setLimit(1);
        var firstPage = service.children(childrenRequest);
        assertEquals("alpha", firstPage.getChildren().get(0).getName());
        assertTrue(firstPage.isHasMore());

        childrenRequest.setContinuationToken(firstPage.getNextContinuationToken());
        var secondPage = service.children(childrenRequest);
        assertEquals("beta", secondPage.getChildren().get(0).getName());
        assertFalse(secondPage.isHasMore());

        ZooKeeperNodeRequest readRequest = new ZooKeeperNodeRequest();
        readRequest.setDataSourceId(55L);
        readRequest.setPath("/app/beta");
        var binary = service.readNode(readRequest);
        assertEquals("BASE64", binary.getEncoding());
        assertEquals(0, binary.getStat().getVersion());

        ZooKeeperUpdateNodeRequest update = new ZooKeeperUpdateNodeRequest();
        update.setDataSourceId(55L);
        update.setPath("/app/alpha");
        update.setExpectedVersion(0);
        update.setEncoding("UTF8");
        update.setPayload("two");
        var updated = service.updateNode(update);
        assertEquals(1, updated.getStat().getVersion());

        readRequest.setPath("/app/alpha");
        assertEquals("two", service.readNode(readRequest).getPayload());
    }
}
