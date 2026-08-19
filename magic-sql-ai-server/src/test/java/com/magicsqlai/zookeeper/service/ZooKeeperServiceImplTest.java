package com.magicsqlai.zookeeper.service;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.magicsqlai.common.BusinessException;
import com.magicsqlai.entity.DataSource;
import com.magicsqlai.enums.DbTypeEnum;
import com.magicsqlai.service.NativeDataSourceResolver;
import com.magicsqlai.zookeeper.config.ZooKeeperConnectionManager;
import com.magicsqlai.zookeeper.dto.ZooKeeperChildrenRequest;
import com.magicsqlai.zookeeper.dto.ZooKeeperNodeRequest;
import com.magicsqlai.zookeeper.dto.ZooKeeperUpdateNodeRequest;
import com.magicsqlai.zookeeper.exception.ZooKeeperVersionConflictException;
import com.magicsqlai.zookeeper.vo.ZooKeeperChildrenPageVO;
import com.magicsqlai.zookeeper.vo.ZooKeeperNodeVO;
import org.apache.curator.framework.CuratorFramework;
import org.apache.curator.framework.api.BackgroundPathAndBytesable;
import org.apache.curator.framework.api.ExistsBuilder;
import org.apache.curator.framework.api.GetChildrenBuilder;
import org.apache.curator.framework.api.GetDataBuilder;
import org.apache.curator.framework.api.SetDataBuilder;
import org.apache.curator.framework.api.WatchPathable;
import org.apache.zookeeper.KeeperException;
import org.apache.zookeeper.data.Stat;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.mockito.ArgumentCaptor;

import java.nio.charset.StandardCharsets;
import java.util.List;

import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.ArgumentMatchers.*;
import static org.mockito.Mockito.*;

class ZooKeeperServiceImplTest {

    private ZooKeeperConnectionManager connectionManager;
    private NativeDataSourceResolver resolver;
    private CuratorFramework client;
    private ZooKeeperServiceImpl service;
    private DataSource config;

    @BeforeEach
    void setUp() {
        connectionManager = mock(ZooKeeperConnectionManager.class);
        resolver = mock(NativeDataSourceResolver.class);
        client = mock(CuratorFramework.class);
        service = new ZooKeeperServiceImpl(connectionManager, resolver, new ObjectMapper());
        config = new DataSource();
        config.setId(9L);
        config.setDbType("ZOOKEEPER");
        config.setEnvironment("DEV");
        config.setProperties("{}");
        when(resolver.resolveSaved(eq(9L), any(DbTypeEnum.class))).thenReturn(config);
        when(connectionManager.getConnection(config)).thenReturn(client);
    }

    @Test
    void childrenAreSortedPagedAndContinuationIsBoundToConnectionAndPath() throws Exception {
        GetChildrenBuilder builder = mock(GetChildrenBuilder.class);
        when(client.getChildren()).thenReturn(builder);
        when(builder.forPath("/services")).thenReturn(List.of("delta", "alpha", "charlie", "bravo"));
        ZooKeeperChildrenRequest firstRequest = childrenRequest("/services", 2, null);

        ZooKeeperChildrenPageVO first = service.children(firstRequest);

        assertEquals(List.of("alpha", "bravo"), first.getChildren().stream().map(v -> v.getName()).toList());
        assertEquals(List.of("/services/alpha", "/services/bravo"),
                first.getChildren().stream().map(v -> v.getPath()).toList());
        assertTrue(first.isHasMore());
        assertNotNull(first.getNextContinuationToken());

        ZooKeeperChildrenPageVO second = service.children(
                childrenRequest("/services", 2, first.getNextContinuationToken()));
        assertEquals(List.of("charlie", "delta"), second.getChildren().stream().map(v -> v.getName()).toList());
        assertFalse(second.isHasMore());
        assertNull(second.getNextContinuationToken());

        ZooKeeperChildrenRequest wrongPath = childrenRequest("/other", 2, first.getNextContinuationToken());
        BusinessException invalid = assertThrows(BusinessException.class, () -> service.children(wrongPath));
        assertEquals(400, invalid.getCode());
    }

    @Test
    void childrenContinuationSurvivesDeletionOfBoundaryChild() throws Exception {
        GetChildrenBuilder builder = mock(GetChildrenBuilder.class);
        when(client.getChildren()).thenReturn(builder);
        when(builder.forPath("/")).thenReturn(List.of("a", "b", "c"), List.of("a", "c", "d"));

        ZooKeeperChildrenPageVO first = service.children(childrenRequest("/", 2, null));
        ZooKeeperChildrenPageVO second = service.children(
                childrenRequest("/", 2, first.getNextContinuationToken()));

        assertEquals(List.of("c", "d"), second.getChildren().stream().map(v -> v.getName()).toList());
    }

    @Test
    void nodeReadReturnsPayloadAndCompleteStat() throws Exception {
        GetDataBuilder builder = mock(GetDataBuilder.class);
        @SuppressWarnings("unchecked")
        WatchPathable<byte[]> statBuilder = mock(WatchPathable.class);
        when(client.getData()).thenReturn(builder);
        ArgumentCaptor<Stat> statCaptor = ArgumentCaptor.forClass(Stat.class);
        when(builder.storingStatIn(statCaptor.capture())).thenReturn(statBuilder);
        when(statBuilder.forPath("/config")).thenAnswer(invocation -> {
            Stat stat = statCaptor.getValue();
            populateStat(stat, 7);
            return "hello".getBytes(StandardCharsets.UTF_8);
        });

        ZooKeeperNodeVO result = service.readNode(nodeRequest("/config"));

        assertEquals("UTF8", result.getEncoding());
        assertEquals("hello", result.getPayload());
        assertEquals(7, result.getStat().getVersion());
        assertEquals(101L, result.getStat().getCzxid());
        assertEquals(102L, result.getStat().getMzxid());
        assertEquals(103L, result.getStat().getCtime());
        assertEquals(104L, result.getStat().getMtime());
        assertEquals(8, result.getStat().getCversion());
        assertEquals(9, result.getStat().getAversion());
        assertEquals(105L, result.getStat().getEphemeralOwner());
        assertEquals(5, result.getStat().getDataLength());
        assertEquals(2, result.getStat().getNumChildren());
        assertEquals(106L, result.getStat().getPzxid());
    }

    @Test
    void updateRequiresAllowWriteBeforeCallingCurator() {
        ZooKeeperUpdateNodeRequest request = updateRequest("/config", "UTF8", "new", 3);

        BusinessException error = assertThrows(BusinessException.class, () -> service.updateNode(request));

        assertEquals(403, error.getCode());
        assertTrue(error.getMessage().contains("allowWrite=true"));
        verifyNoInteractions(client);
    }

    @Test
    void rootUpdateRequiresIndependentRootGate() {
        config.setProperties("{\"allowWrite\":true}");
        ZooKeeperUpdateNodeRequest request = updateRequest("/", "UTF8", "new", 3);

        BusinessException error = assertThrows(BusinessException.class, () -> service.updateNode(request));

        assertEquals(403, error.getCode());
        assertTrue(error.getMessage().contains("allowRootWrite=true"));
        verifyNoInteractions(client);
    }

    @Test
    void prodUpdateRequiresExactProductionConfirmation() {
        config.setEnvironment("PROD");
        config.setProperties("{\"allowWrite\":true}");
        ZooKeeperUpdateNodeRequest request = updateRequest("/config", "UTF8", "new", 3);

        BusinessException error = assertThrows(BusinessException.class, () -> service.updateNode(request));

        assertEquals(400, error.getCode());
        assertTrue(error.getMessage().contains("UPDATE PROD"));
        verifyNoInteractions(client);
    }

    @Test
    void versionedUpdatePassesExpectedVersionAndBinaryPayload() throws Exception {
        config.setProperties("{\"allowWrite\":true}");
        SetDataBuilder setData = mock(SetDataBuilder.class);
        @SuppressWarnings("unchecked")
        BackgroundPathAndBytesable<Stat> versioned = mock(BackgroundPathAndBytesable.class);
        Stat updated = new Stat();
        populateStat(updated, 4);
        when(client.setData()).thenReturn(setData);
        when(setData.withVersion(3)).thenReturn(versioned);
        when(versioned.forPath(eq("/config"), any(byte[].class))).thenReturn(updated);
        ZooKeeperUpdateNodeRequest request = updateRequest("/config", "BASE64", "AP8=", 3);

        var result = service.updateNode(request);

        ArgumentCaptor<byte[]> bytes = ArgumentCaptor.forClass(byte[].class);
        verify(versioned).forPath(eq("/config"), bytes.capture());
        assertArrayEquals(new byte[]{0, (byte) 0xff}, bytes.getValue());
        assertEquals(4, result.getStat().getVersion());
    }

    @Test
    void badVersionRaisesDedicatedConflictWithObservedActualVersion() throws Exception {
        config.setProperties("{\"allowWrite\":true}");
        SetDataBuilder setData = mock(SetDataBuilder.class);
        @SuppressWarnings("unchecked")
        BackgroundPathAndBytesable<Stat> versioned = mock(BackgroundPathAndBytesable.class);
        when(client.setData()).thenReturn(setData);
        when(setData.withVersion(3)).thenReturn(versioned);
        when(versioned.forPath("/config", "new".getBytes(StandardCharsets.UTF_8)))
                .thenThrow(new KeeperException.BadVersionException("/config"));
        ExistsBuilder exists = mock(ExistsBuilder.class);
        when(client.checkExists()).thenReturn(exists);
        Stat current = new Stat();
        current.setVersion(8);
        when(exists.forPath("/config")).thenReturn(current);

        ZooKeeperVersionConflictException error = assertThrows(ZooKeeperVersionConflictException.class,
                () -> service.updateNode(updateRequest("/config", "UTF8", "new", 3)));

        assertEquals(409, error.getCode());
        assertEquals("/config", error.getPath());
        assertEquals(3, error.getExpectedVersion());
        assertEquals(8, error.getActualVersion());
    }

    @Test
    void missingNodeMapsToNotFound() throws Exception {
        GetDataBuilder builder = mock(GetDataBuilder.class);
        @SuppressWarnings("unchecked")
        WatchPathable<byte[]> statBuilder = mock(WatchPathable.class);
        when(client.getData()).thenReturn(builder);
        when(builder.storingStatIn(any(Stat.class))).thenReturn(statBuilder);
        when(statBuilder.forPath("/gone")).thenThrow(new KeeperException.NoNodeException("/gone"));

        BusinessException error = assertThrows(BusinessException.class,
                () -> service.readNode(nodeRequest("/gone")));

        assertEquals(404, error.getCode());
    }

    private ZooKeeperChildrenRequest childrenRequest(String path, int limit, String token) {
        ZooKeeperChildrenRequest request = new ZooKeeperChildrenRequest();
        request.setDataSourceId(9L);
        request.setPath(path);
        request.setLimit(limit);
        request.setContinuationToken(token);
        return request;
    }

    private ZooKeeperNodeRequest nodeRequest(String path) {
        ZooKeeperNodeRequest request = new ZooKeeperNodeRequest();
        request.setDataSourceId(9L);
        request.setPath(path);
        return request;
    }

    private ZooKeeperUpdateNodeRequest updateRequest(String path, String encoding, String payload, int version) {
        ZooKeeperUpdateNodeRequest request = new ZooKeeperUpdateNodeRequest();
        request.setDataSourceId(9L);
        request.setPath(path);
        request.setEncoding(encoding);
        request.setPayload(payload);
        request.setExpectedVersion(version);
        return request;
    }

    private static void populateStat(Stat stat, int version) {
        stat.setCzxid(101L);
        stat.setMzxid(102L);
        stat.setCtime(103L);
        stat.setMtime(104L);
        stat.setVersion(version);
        stat.setCversion(8);
        stat.setAversion(9);
        stat.setEphemeralOwner(105L);
        stat.setDataLength(5);
        stat.setNumChildren(2);
        stat.setPzxid(106L);
    }
}
