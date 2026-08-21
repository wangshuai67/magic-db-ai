package com.magicsqlai.service.impl;

import com.magicsqlai.config.mongo.MongoConnectionManager;
import com.magicsqlai.config.redis.RedisConnectionManager;
import com.magicsqlai.kafka.config.KafkaConnectionManager;
import com.magicsqlai.pulsar.config.PulsarConnectionManager;
import com.magicsqlai.rabbitmq.config.RabbitMqConnectionManager;
import com.magicsqlai.rocketmq.config.RocketMqConnectionManager;
import com.magicsqlai.vector.config.VectorConnectionManager;
import com.magicsqlai.zookeeper.config.ZooKeeperConnectionManager;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.Test;
import org.springframework.transaction.support.TransactionSynchronization;
import org.springframework.transaction.support.TransactionSynchronizationManager;

import static org.mockito.Mockito.doThrow;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.verify;

class DataSourceResourceCleanupServiceImplTest {

    @AfterEach
    void clearSynchronization() {
        if (TransactionSynchronizationManager.isSynchronizationActive()) {
            TransactionSynchronizationManager.clearSynchronization();
        }
    }

    @Test
    void cleanupIsIdempotentAndAttemptsEveryNoSqlResource() {
        MongoConnectionManager mongo = mock(MongoConnectionManager.class);
        RedisConnectionManager redis = mock(RedisConnectionManager.class);
        KafkaConnectionManager kafka = mock(KafkaConnectionManager.class);
        ZooKeeperConnectionManager zookeeper = mock(ZooKeeperConnectionManager.class);
        RabbitMqConnectionManager rabbitmq = mock(RabbitMqConnectionManager.class);
        RocketMqConnectionManager rocketmq = mock(RocketMqConnectionManager.class);
        PulsarConnectionManager pulsar = mock(PulsarConnectionManager.class);
        VectorConnectionManager vector = mock(VectorConnectionManager.class);
        DataSourceResourceCleanupServiceImpl service =
                new DataSourceResourceCleanupServiceImpl(mongo, redis, kafka, zookeeper, rabbitmq, rocketmq, pulsar, vector);

        service.cleanup(991L);
        service.cleanup(991L);

        verify(mongo, org.mockito.Mockito.times(2)).removeClient(991L);
        verify(redis, org.mockito.Mockito.times(2)).removeConnection(991L);
        verify(kafka, org.mockito.Mockito.times(2)).removeConnection(991L);
        verify(zookeeper, org.mockito.Mockito.times(2)).removeConnection(991L);
        verify(rabbitmq, org.mockito.Mockito.times(2)).removeConnection(991L);
        verify(rocketmq, org.mockito.Mockito.times(2)).removeConnection(991L);
        verify(pulsar, org.mockito.Mockito.times(2)).removeConnection(991L);
        verify(vector, org.mockito.Mockito.times(2)).removeConnection(991L);
    }

    @Test
    void cleanupAfterCommitDefersUntilCommitAndSkipsRollback() {
        MongoConnectionManager mongo = mock(MongoConnectionManager.class);
        RedisConnectionManager redis = mock(RedisConnectionManager.class);
        KafkaConnectionManager kafka = mock(KafkaConnectionManager.class);
        ZooKeeperConnectionManager zookeeper = mock(ZooKeeperConnectionManager.class);
        RabbitMqConnectionManager rabbitmq = mock(RabbitMqConnectionManager.class);
        RocketMqConnectionManager rocketmq = mock(RocketMqConnectionManager.class);
        PulsarConnectionManager pulsar = mock(PulsarConnectionManager.class);
        VectorConnectionManager vector = mock(VectorConnectionManager.class);
        DataSourceResourceCleanupServiceImpl service =
                new DataSourceResourceCleanupServiceImpl(mongo, redis, kafka, zookeeper, rabbitmq, rocketmq, pulsar, vector);

        TransactionSynchronizationManager.initSynchronization();
        service.cleanupAfterCommit(993L);
        verify(mongo, org.mockito.Mockito.never()).removeClient(993L);
        for (TransactionSynchronization synchronization : TransactionSynchronizationManager.getSynchronizations()) {
            synchronization.afterCompletion(TransactionSynchronization.STATUS_ROLLED_BACK);
        }
        verify(mongo, org.mockito.Mockito.never()).removeClient(993L);
        TransactionSynchronizationManager.clearSynchronization();

        TransactionSynchronizationManager.initSynchronization();
        service.cleanupAfterCommit(993L);
        for (TransactionSynchronization synchronization : TransactionSynchronizationManager.getSynchronizations()) {
            synchronization.afterCommit();
            synchronization.afterCompletion(TransactionSynchronization.STATUS_COMMITTED);
        }
        verify(mongo).removeClient(993L);
        verify(redis).removeConnection(993L);
        verify(kafka).removeConnection(993L);
        verify(zookeeper).removeConnection(993L);
        verify(rabbitmq).removeConnection(993L);
        verify(rocketmq).removeConnection(993L);
        verify(pulsar).removeConnection(993L);
        verify(vector).removeConnection(993L);
    }

    @Test
    void cleanupContinuesWhenOneResourceManagerFails() {
        MongoConnectionManager mongo = mock(MongoConnectionManager.class);
        RedisConnectionManager redis = mock(RedisConnectionManager.class);
        KafkaConnectionManager kafka = mock(KafkaConnectionManager.class);
        ZooKeeperConnectionManager zookeeper = mock(ZooKeeperConnectionManager.class);
        RabbitMqConnectionManager rabbitmq = mock(RabbitMqConnectionManager.class);
        RocketMqConnectionManager rocketmq = mock(RocketMqConnectionManager.class);
        PulsarConnectionManager pulsar = mock(PulsarConnectionManager.class);
        VectorConnectionManager vector = mock(VectorConnectionManager.class);
        doThrow(new IllegalStateException("mongo close failed")).when(mongo).removeClient(992L);
        DataSourceResourceCleanupServiceImpl service =
                new DataSourceResourceCleanupServiceImpl(mongo, redis, kafka, zookeeper, rabbitmq, rocketmq, pulsar, vector);

        service.cleanup(992L);

        verify(redis).removeConnection(992L);
        verify(kafka).removeConnection(992L);
        verify(zookeeper).removeConnection(992L);
        verify(rabbitmq).removeConnection(992L);
        verify(rocketmq).removeConnection(992L);
        verify(pulsar).removeConnection(992L);
        verify(vector).removeConnection(992L);
    }
}
