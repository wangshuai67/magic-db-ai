package com.magicsqlai.service.impl;

import com.baomidou.mybatisplus.core.conditions.Wrapper;
import com.magicsqlai.common.BusinessException;
import com.magicsqlai.config.mongo.MongoConnectionManager;
import com.magicsqlai.config.redis.RedisConnectionManager;
import com.magicsqlai.dto.DataSourceBatchFolderDTO;
import com.magicsqlai.dto.DataSourceBatchIdsDTO;
import com.magicsqlai.dto.DataSourceDTO;
import com.magicsqlai.entity.DataSource;
import com.magicsqlai.enums.DbTypeEnum;
import com.magicsqlai.kafka.config.KafkaConnectionManager;
import com.magicsqlai.mapper.DataSourceMapper;
import com.magicsqlai.pulsar.service.PulsarService;
import com.magicsqlai.rabbitmq.service.RabbitMqService;
import com.magicsqlai.rocketmq.service.RocketMqService;
import com.magicsqlai.service.DataSourcePasswordCrypto;
import com.magicsqlai.service.DataSourceResourceCleanupService;
import com.magicsqlai.service.DataSourceService;
import com.magicsqlai.vo.DataSourceBatchResultVO;
import com.magicsqlai.vo.DataSourceVO;
import com.magicsqlai.vector.service.VectorService;
import com.magicsqlai.zookeeper.service.ZooKeeperService;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.EnumSource;
import org.mockito.ArgumentCaptor;
import org.mockito.InOrder;

import java.util.ArrayList;
import java.util.List;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertNull;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.ArgumentMatchers.isNull;
import static org.mockito.Mockito.inOrder;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

class DataSourceBatchServiceImplTest {

    private DataSourceMapper mapper;
    private DataSourceService dataSourceService;
    private DataSourcePasswordCrypto passwordCrypto;
    private DataSourceResourceCleanupService cleanupService;
    private MongoConnectionManager mongoConnectionManager;
    private RedisConnectionManager redisConnectionManager;
    private KafkaConnectionManager kafkaConnectionManager;
    private VectorService vectorService;
    private RabbitMqService rabbitMqService;
    private RocketMqService rocketMqService;
    private PulsarService pulsarService;
    private ZooKeeperService zooKeeperService;
    private DataSourceBatchServiceImpl service;

    @BeforeEach
    void setUp() {
        mapper = mock(DataSourceMapper.class);
        dataSourceService = mock(DataSourceService.class);
        passwordCrypto = mock(DataSourcePasswordCrypto.class);
        cleanupService = mock(DataSourceResourceCleanupService.class);
        mongoConnectionManager = mock(MongoConnectionManager.class);
        redisConnectionManager = mock(RedisConnectionManager.class);
        kafkaConnectionManager = mock(KafkaConnectionManager.class);
        vectorService = mock(VectorService.class);
        rabbitMqService = mock(RabbitMqService.class);
        rocketMqService = mock(RocketMqService.class);
        pulsarService = mock(PulsarService.class);
        zooKeeperService = mock(ZooKeeperService.class);
        service = new DataSourceBatchServiceImpl(
                mapper,
                dataSourceService,
                passwordCrypto,
                cleanupService,
                mongoConnectionManager,
                redisConnectionManager,
                kafkaConnectionManager,
                vectorService,
                rabbitMqService,
                rocketMqService,
                pulsarService,
                zooKeeperService);
    }

    @Test
    void duplicateCopiesCompleteEntitySecretsAndGeneratesAvailableNameThroughCreate() {
        DataSource source = dataSource(7L, "production", "MYSQL");
        source.setHost("db.internal");
        source.setPort(3306);
        source.setDatabaseName("orders");
        source.setEnvironment("PROD");
        source.setUsername("app");
        source.setPassword("enc-password");
        source.setUrl("jdbc:mysql://db.internal:3306/orders?useSSL=true");
        source.setDriverClass("com.mysql.cj.jdbc.Driver");
        source.setDriverKey("mysql-custom");
        source.setProperties("{\"useSSL\":true}");
        source.setSshEnabled(1);
        source.setSshHost("bastion");
        source.setSshPort(22);
        source.setSshUsername("ops");
        source.setSshPassword("enc-ssh-password");
        source.setSshPrivateKey("private-key");
        source.setSshPassphrase("enc-passphrase");
        source.setFolderPath("生产/核心");
        when(mapper.selectById(7L)).thenReturn(source);
        when(mapper.selectCount(any())).thenReturn(1L, 0L);
        when(passwordCrypto.decryptIfPresent("enc-password")).thenReturn("db-secret");
        when(passwordCrypto.decryptIfPresent("enc-ssh-password")).thenReturn("ssh-secret");
        when(passwordCrypto.decryptIfPresent("enc-passphrase")).thenReturn("key-secret");
        DataSourceVO created = new DataSourceVO();
        created.setId(8L);
        created.setName("production 副本 (2)");
        when(dataSourceService.create(any(DataSourceDTO.class))).thenReturn(created);

        DataSourceVO result = service.duplicate(7L);

        assertEquals(8L, result.getId());
        ArgumentCaptor<DataSourceDTO> captor = ArgumentCaptor.forClass(DataSourceDTO.class);
        verify(dataSourceService).create(captor.capture());
        DataSourceDTO dto = captor.getValue();
        assertNull(dto.getId());
        assertEquals("production 副本 (2)", dto.getName());
        assertEquals("db.internal", dto.getHost());
        assertEquals(3306, dto.getPort());
        assertEquals("orders", dto.getDatabaseName());
        assertEquals("PROD", dto.getEnvironment());
        assertEquals("jdbc:mysql://db.internal:3306/orders?useSSL=true", dto.getUrl());
        assertEquals("mysql-custom", dto.getDriverKey());
        assertEquals("{\"useSSL\":true}", dto.getProperties());
        assertEquals("db-secret", dto.getPassword());
        assertEquals("ssh-secret", dto.getSshPassword());
        assertEquals("private-key", dto.getSshPrivateKey());
        assertEquals("key-secret", dto.getSshPassphrase());
        assertEquals("生产/核心", dto.getFolderPath());
    }

    @Test
    void batchTestReturnsOneOrderedResultPerInputIncludingDuplicateAndMissingIds() {
        when(mapper.selectById(1L)).thenReturn(dataSource(1L, "one", "MYSQL"));
        when(mapper.selectById(2L)).thenReturn(null);
        when(dataSourceService.testConnection(1L)).thenReturn(true);
        DataSourceBatchIdsDTO dto = ids(1L, 1L, 2L, null);

        DataSourceBatchResultVO result = service.testConnections(dto);

        assertEquals(4, result.getTotal());
        assertEquals(1, result.getSuccess());
        assertEquals(3, result.getFailed());
        assertEquals(java.util.Arrays.asList(1L, 1L, 2L, null),
                result.getItems().stream().map(item -> item.getId()).toList());
        assertEquals(List.of("连接成功", "重复的数据源 ID", "数据源不存在", "数据源 ID 不能为空"),
                result.getItems().stream().map(item -> item.getMessage()).toList());
        verify(dataSourceService).testConnection(1L);
    }

    @Test
    void batchTestRoutesJdbcTypesThroughDataSourceService() {
        when(mapper.selectById(10L)).thenReturn(dataSource(10L, "mysql", "MYSQL"));
        when(dataSourceService.testConnection(10L)).thenReturn(true);

        DataSourceBatchResultVO result = service.testConnections(ids(10L));

        assertEquals(1, result.getSuccess());
        verify(dataSourceService).testConnection(10L);
        verify(mongoConnectionManager, never()).testConnection(any(DataSource.class));
        verify(redisConnectionManager, never()).testConnection(any(DataSource.class));
        verify(kafkaConnectionManager, never()).testConnection(any(DataSource.class));
        verify(vectorService, never()).testConnection(10L);
        verify(rabbitMqService, never()).testConnection(10L);
        verify(rocketMqService, never()).testConnection(10L);
        verify(pulsarService, never()).testConnection(10L);
        verify(zooKeeperService, never()).testConnection(10L);
    }

    @ParameterizedTest
    @EnumSource(value = DbTypeEnum.class, names = {"MONGODB_NATIVE", "REDIS", "KAFKA"})
    void batchTestKeepsExistingManagerRoutes(DbTypeEnum dbType) {
        when(mapper.selectById(11L)).thenReturn(dataSource(11L, dbType.name(), dbType.name()));
        switch (dbType) {
            case MONGODB_NATIVE -> when(mongoConnectionManager.testConnection(any(DataSource.class))).thenReturn(true);
            case REDIS -> when(redisConnectionManager.testConnection(any(DataSource.class))).thenReturn(true);
            case KAFKA -> when(kafkaConnectionManager.testConnection(any(DataSource.class))).thenReturn(true);
            default -> throw new IllegalArgumentException("Unexpected database type: " + dbType);
        }

        DataSourceBatchResultVO result = service.testConnections(ids(11L));

        assertEquals(1, result.getSuccess());
        switch (dbType) {
            case MONGODB_NATIVE -> verify(mongoConnectionManager).testConnection(any(DataSource.class));
            case REDIS -> verify(redisConnectionManager).testConnection(any(DataSource.class));
            case KAFKA -> verify(kafkaConnectionManager).testConnection(any(DataSource.class));
            default -> throw new IllegalArgumentException("Unexpected database type: " + dbType);
        }
        verify(dataSourceService, never()).testConnection(11L);
    }

    @Test
    void batchTestRoutesLegacyMongoAliasThroughNativeManager() {
        when(mapper.selectById(14L)).thenReturn(dataSource(14L, "legacy-mongo", "MongoDB"));
        when(mongoConnectionManager.testConnection(any(DataSource.class))).thenReturn(true);

        DataSourceBatchResultVO result = service.testConnections(ids(14L));

        assertEquals(1, result.getSuccess());
        verify(mongoConnectionManager).testConnection(any(DataSource.class));
        verify(dataSourceService, never()).testConnection(14L);
    }

    @ParameterizedTest
    @EnumSource(value = DbTypeEnum.class, names = {"QDRANT", "MILVUS", "WEAVIATE", "CHROMA"})
    void batchTestKeepsExistingVectorRoutes(DbTypeEnum dbType) {
        when(mapper.selectById(12L)).thenReturn(dataSource(12L, dbType.name(), dbType.name()));
        when(vectorService.testConnection(12L)).thenReturn(true);

        DataSourceBatchResultVO result = service.testConnections(ids(12L));

        assertEquals(1, result.getSuccess());
        verify(vectorService).testConnection(12L);
        verify(dataSourceService, never()).testConnection(12L);
    }

    @ParameterizedTest
    @EnumSource(value = DbTypeEnum.class, names = {"RABBITMQ", "ROCKETMQ", "PULSAR", "ZOOKEEPER"})
    void batchTestRoutesNativeBrokerAndCoordinationTypesThroughDedicatedServices(DbTypeEnum dbType) {
        when(mapper.selectById(13L)).thenReturn(dataSource(13L, dbType.name(), dbType.name()));
        switch (dbType) {
            case RABBITMQ -> when(rabbitMqService.testConnection(13L)).thenReturn(true);
            case ROCKETMQ -> when(rocketMqService.testConnection(13L)).thenReturn(true);
            case PULSAR -> when(pulsarService.testConnection(13L)).thenReturn(true);
            case ZOOKEEPER -> when(zooKeeperService.testConnection(13L)).thenReturn(true);
            default -> throw new IllegalArgumentException("Unexpected database type: " + dbType);
        }

        DataSourceBatchResultVO result = service.testConnections(ids(13L));

        assertEquals(1, result.getSuccess());
        switch (dbType) {
            case RABBITMQ -> verify(rabbitMqService).testConnection(13L);
            case ROCKETMQ -> verify(rocketMqService).testConnection(13L);
            case PULSAR -> verify(pulsarService).testConnection(13L);
            case ZOOKEEPER -> verify(zooKeeperService).testConnection(13L);
            default -> throw new IllegalArgumentException("Unexpected database type: " + dbType);
        }
        verify(dataSourceService, never()).testConnection(13L);
    }

    @Test
    void batchTestUsesAtMostFourConcurrentWorkers() {
        when(mapper.selectById(any())).thenAnswer(invocation -> {
            Long id = invocation.getArgument(0);
            return dataSource(id, "ds-" + id, "MYSQL");
        });
        java.util.concurrent.atomic.AtomicInteger active = new java.util.concurrent.atomic.AtomicInteger();
        java.util.concurrent.atomic.AtomicInteger maxActive = new java.util.concurrent.atomic.AtomicInteger();
        when(dataSourceService.testConnection(any(Long.class))).thenAnswer(invocation -> {
            int current = active.incrementAndGet();
            maxActive.accumulateAndGet(current, Math::max);
            try {
                Thread.sleep(50);
                return true;
            } finally {
                active.decrementAndGet();
            }
        });
        DataSourceBatchIdsDTO dto = ids(1L, 2L, 3L, 4L, 5L, 6L, 7L, 8L);

        DataSourceBatchResultVO result = service.testConnections(dto);

        assertEquals(8, result.getSuccess());
        assertEquals(DataSourceBatchServiceImpl.MAX_TEST_CONCURRENCY, maxActive.get());
    }

    @Test
    void batchTestRejectsMoreThanConfiguredMaximum() {
        List<Long> ids = new ArrayList<>();
        for (long id = 1; id <= DataSourceBatchServiceImpl.MAX_BATCH_SIZE + 1L; id++) {
            ids.add(id);
        }
        DataSourceBatchIdsDTO dto = new DataSourceBatchIdsDTO();
        dto.setIds(ids);

        BusinessException error = assertThrows(BusinessException.class, () -> service.testConnections(dto));

        assertEquals("单次最多处理 50 个数据源", error.getMessage());
        verify(mapper, never()).selectById(any());
    }

    @Test
    void batchFolderUsesFieldOnlyMapperUpdateAndDoesNotCleanConnections() {
        when(mapper.selectById(3L)).thenReturn(dataSource(3L, "three", "MYSQL"));
        when(mapper.selectById(9L)).thenReturn(null);
        when(mapper.update(isNull(), any(Wrapper.class))).thenReturn(1);
        DataSourceBatchFolderDTO dto = new DataSourceBatchFolderDTO();
        dto.setIds(List.of(3L, 3L, 9L));
        dto.setFolderPath("  生产/MySQL  ");

        DataSourceBatchResultVO result = service.updateFolder(dto);

        assertEquals(1, result.getSuccess());
        assertEquals(2, result.getFailed());
        assertEquals(List.of("文件夹已更新", "重复的数据源 ID", "数据源不存在"),
                result.getItems().stream().map(item -> item.getMessage()).toList());
        verify(mapper).update(isNull(), any(Wrapper.class));
        verify(dataSourceService, never()).update(any(Long.class), any(DataSourceDTO.class));
        verify(cleanupService, never()).cleanup(any());
    }

    @Test
    void batchDeleteLogicallyDeletesThenCleansOnlySuccessfulUniqueItems() {
        when(mapper.selectById(4L)).thenReturn(dataSource(4L, "four", "MYSQL"));
        when(mapper.selectById(8L)).thenReturn(null);
        when(mapper.deleteById(4L)).thenReturn(1);
        DataSourceBatchIdsDTO dto = ids(4L, 4L, 8L);

        DataSourceBatchResultVO result = service.delete(dto);

        assertEquals(1, result.getSuccess());
        assertEquals(2, result.getFailed());
        assertEquals(List.of("数据源已删除", "重复的数据源 ID", "数据源不存在"),
                result.getItems().stream().map(item -> item.getMessage()).toList());
        InOrder order = inOrder(mapper, cleanupService);
        order.verify(mapper).deleteById(4L);
        order.verify(cleanupService).cleanup(4L);
        verify(cleanupService).cleanup(4L);
        verify(cleanupService, never()).cleanup(eq(8L));
    }

    private DataSource dataSource(Long id, String name, String dbType) {
        DataSource entity = new DataSource();
        entity.setId(id);
        entity.setName(name);
        entity.setDbType(dbType);
        return entity;
    }

    private DataSourceBatchIdsDTO ids(Long... ids) {
        DataSourceBatchIdsDTO dto = new DataSourceBatchIdsDTO();
        dto.setIds(java.util.Arrays.asList(ids));
        return dto;
    }
}
