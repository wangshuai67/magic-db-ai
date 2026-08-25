package com.magicsqlai.zookeeper.service;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.magicsqlai.common.BusinessException;
import com.magicsqlai.entity.DataSource;
import com.magicsqlai.enums.DbTypeEnum;
import com.magicsqlai.service.NativeDataSourceResolver;
import com.magicsqlai.zookeeper.config.ZooKeeperConnectionManager;
import com.magicsqlai.zookeeper.dto.ZooKeeperChildrenRequest;
import com.magicsqlai.zookeeper.dto.ZooKeeperCreateNodeRequest;
import com.magicsqlai.zookeeper.dto.ZooKeeperDeleteNodeRequest;
import com.magicsqlai.zookeeper.dto.ZooKeeperNodeRequest;
import com.magicsqlai.zookeeper.dto.ZooKeeperUpdateNodeRequest;
import org.apache.curator.framework.CuratorFramework;
import org.apache.curator.framework.CuratorFrameworkFactory;
import org.apache.curator.framework.api.transaction.CuratorOp;
import org.apache.curator.retry.RetryOneTime;
import org.apache.curator.test.TestingServer;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;

import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.List;

import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.doAnswer;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.spy;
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

    @Test
    void realCuratorCreateDeleteRequiresExplicitParentsVersionsAndAtomicRecursion() throws Exception {
        CuratorFramework client = connectionManager.getConnection(config);

        BusinessException missingParent = assertThrows(BusinessException.class,
                () -> service.createNode(createRequest("/managed/parent", false, "value")));
        assertEquals(404, missingParent.getCode());
        assertTrue(missingParent.getMessage().contains("parent node not found"));

        service.createNode(createRequest("/managed/parent", true, "value"));
        assertEquals(0L, client.checkExists().forPath("/managed/parent").getEphemeralOwner());
        assertEquals("value", new String(client.getData().forPath("/managed/parent"), StandardCharsets.UTF_8));

        BusinessException duplicate = assertThrows(BusinessException.class,
                () -> service.createNode(createRequest("/managed/parent", false, "again")));
        assertEquals(409, duplicate.getCode());
        assertTrue(duplicate.getMessage().contains("already exists"));

        service.createNode(createRequest("/managed/parent/child", false, "child"));
        service.createNode(createRequest("/managed/parent/child/grandchild", false, "deep"));
        service.createNode(createRequest("/managed/parent/sibling", false, "sibling"));
        BusinessException notEmpty = assertThrows(BusinessException.class,
                () -> service.deleteNode(deleteRequest("/managed/parent", 0, false)));
        assertEquals(409, notEmpty.getCode());
        assertTrue(notEmpty.getMessage().contains("recursive=true"));

        service.createNode(createRequest("/versioned", false, "versioned"));
        BusinessException badVersion = assertThrows(BusinessException.class,
                () -> service.deleteNode(deleteRequest("/versioned", 1, false)));
        assertEquals(409, badVersion.getCode());
        assertTrue(badVersion.getMessage().contains("expected 1, actual 0"));
        assertNotNull(client.checkExists().forPath("/versioned"));

        service.deleteNode(deleteRequest("/managed/parent", 0, true));
        assertNull(client.checkExists().forPath("/managed/parent"));
        assertNull(client.checkExists().forPath("/managed/parent/child"));
        assertNull(client.checkExists().forPath("/managed/parent/child/grandchild"));
        assertNull(client.checkExists().forPath("/managed/parent/sibling"));

        BusinessException missing = assertThrows(BusinessException.class,
                () -> service.deleteNode(deleteRequest("/missing", 0, false)));
        assertEquals(404, missing.getCode());

        BusinessException root = assertThrows(BusinessException.class,
                () -> service.deleteNode(deleteRequest("/", 0, true)));
        assertEquals(400, root.getCode());
    }

    @Test
    void recursiveDeleteRootVersionConflictLeavesEntireSubtreeUntouched() throws Exception {
        CuratorFramework client = connectionManager.getConnection(config);
        client.create().creatingParentsIfNeeded().forPath("/root-conflict/a/leaf", new byte[0]);
        client.create().forPath("/root-conflict/b", new byte[0]);
        client.setData().withVersion(0).forPath("/root-conflict", "changed".getBytes(StandardCharsets.UTF_8));

        BusinessException conflict = assertThrows(BusinessException.class,
                () -> service.deleteNode(deleteRequest("/root-conflict", 0, true)));

        assertEquals(409, conflict.getCode());
        assertNotNull(client.checkExists().forPath("/root-conflict"));
        assertNotNull(client.checkExists().forPath("/root-conflict/a"));
        assertNotNull(client.checkExists().forPath("/root-conflict/a/leaf"));
        assertNotNull(client.checkExists().forPath("/root-conflict/b"));
    }

    @Test
    void descendantVersionChangeAfterSnapshotFailsMultiWithoutPartialDeletion() throws Exception {
        CuratorFramework client = connectionManager.getConnection(config);
        client.create().creatingParentsIfNeeded().forPath("/concurrent/a/leaf", new byte[0]);
        client.create().forPath("/concurrent/b", new byte[0]);

        try (CuratorFramework mutator = CuratorFrameworkFactory.newClient(
                server.getConnectString(), new RetryOneTime(100))) {
            mutator.start();
            mutator.blockUntilConnected();
            ZooKeeperServiceImpl concurrentService = spy(service);
            doAnswer(invocation -> {
                @SuppressWarnings("unchecked")
                var snapshot = (java.util.List<ZooKeeperServiceImpl.VersionedPath>) invocation.callRealMethod();
                mutator.setData().withVersion(0)
                        .forPath("/concurrent/a", "changed".getBytes(StandardCharsets.UTF_8));
                return snapshot;
            }).when(concurrentService).collectSubtree(client, "/concurrent");

            BusinessException conflict = assertThrows(BusinessException.class,
                    () -> concurrentService.deleteNode(deleteRequest("/concurrent", 0, true)));

            assertEquals(409, conflict.getCode());
            assertTrue(conflict.getMessage().contains("version"), conflict.getMessage());
        }

        assertNotNull(client.checkExists().forPath("/concurrent"));
        assertNotNull(client.checkExists().forPath("/concurrent/a"));
        assertNotNull(client.checkExists().forPath("/concurrent/a/leaf"));
        assertNotNull(client.checkExists().forPath("/concurrent/b"));
        assertEquals("changed",
                new String(client.getData().forPath("/concurrent/a"), StandardCharsets.UTF_8));
    }

    @Test
    void childAddedAfterSnapshotMapsNotEmptyAndRollsBackEveryTransactionDelete() throws Exception {
        CuratorFramework client = connectionManager.getConnection(config);
        client.create().creatingParentsIfNeeded().forPath("/growth/existing/leaf", new byte[0]);

        try (CuratorFramework mutator = CuratorFrameworkFactory.newClient(
                server.getConnectString(), new RetryOneTime(100))) {
            mutator.start();
            mutator.blockUntilConnected();
            ZooKeeperServiceImpl concurrentService = spy(service);
            doAnswer(invocation -> {
                @SuppressWarnings("unchecked")
                var snapshot = (java.util.List<ZooKeeperServiceImpl.VersionedPath>) invocation.callRealMethod();
                mutator.create().forPath("/growth/new", new byte[0]);
                return snapshot;
            }).when(concurrentService).collectSubtree(client, "/growth");

            BusinessException conflict = assertThrows(BusinessException.class,
                    () -> concurrentService.deleteNode(deleteRequest("/growth", 0, true)));

            assertEquals(409, conflict.getCode());
            assertTrue(conflict.getMessage().contains("not empty"), conflict.getMessage());
        }

        assertNotNull(client.checkExists().forPath("/growth"));
        assertNotNull(client.checkExists().forPath("/growth/existing"));
        assertNotNull(client.checkExists().forPath("/growth/existing/leaf"));
        assertNotNull(client.checkExists().forPath("/growth/new"));
    }

    @Test
    void recursiveDeleteRejectsOversizedAtomicMultiBeforeDeletingAnyNode() throws Exception {
        CuratorFramework client = connectionManager.getConnection(config);
        String root = "/oversized-delete";
        client.create().forPath(root, new byte[0]);
        List<CuratorOp> creates = new ArrayList<>(ZooKeeperServiceImpl.MAX_RECURSIVE_DELETE_NODES);
        for (int index = 0; index < ZooKeeperServiceImpl.MAX_RECURSIVE_DELETE_NODES; index++) {
            creates.add(client.transactionOp().create()
                    .forPath(root + "/node-" + index, new byte[0]));
        }
        client.transaction().forOperations(creates);

        BusinessException error = assertThrows(BusinessException.class,
                () -> service.deleteNode(deleteRequest(root, 0, true)));

        assertEquals(413, error.getCode());
        assertTrue(error.getMessage().contains("node limit"), error.getMessage());
        assertTrue(error.getMessage().contains("513 > 512"), error.getMessage());
        assertNotNull(client.checkExists().forPath(root));
        assertEquals(ZooKeeperServiceImpl.MAX_RECURSIVE_DELETE_NODES,
                client.getChildren().forPath(root).size());
        assertNotNull(client.checkExists().forPath(root + "/node-0"));
        assertNotNull(client.checkExists().forPath(root + "/node-511"));
    }

    private ZooKeeperCreateNodeRequest createRequest(String path, boolean createParents, String payload) {
        ZooKeeperCreateNodeRequest request = new ZooKeeperCreateNodeRequest();
        request.setDataSourceId(55L);
        request.setPath(path);
        request.setEncoding("UTF8");
        request.setPayload(payload);
        request.setCreateParents(createParents);
        return request;
    }

    private ZooKeeperDeleteNodeRequest deleteRequest(String path, int expectedVersion, boolean recursive) {
        ZooKeeperDeleteNodeRequest request = new ZooKeeperDeleteNodeRequest();
        request.setDataSourceId(55L);
        request.setPath(path);
        request.setExpectedVersion(expectedVersion);
        request.setRecursive(recursive);
        return request;
    }
}
