package com.magicsqlai.service.impl;

import com.magicsqlai.config.mongo.MongoConnectionManager;
import com.magicsqlai.config.redis.RedisConnectionManager;
import com.magicsqlai.kafka.config.KafkaConnectionManager;
import org.junit.jupiter.api.Test;

import static org.mockito.Mockito.doThrow;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.verify;

class DataSourceResourceCleanupServiceImplTest {

    @Test
    void cleanupIsIdempotentAndAttemptsEveryNoSqlResource() {
        MongoConnectionManager mongo = mock(MongoConnectionManager.class);
        RedisConnectionManager redis = mock(RedisConnectionManager.class);
        KafkaConnectionManager kafka = mock(KafkaConnectionManager.class);
        DataSourceResourceCleanupServiceImpl service =
                new DataSourceResourceCleanupServiceImpl(mongo, redis, kafka);

        service.cleanup(991L);
        service.cleanup(991L);

        verify(mongo, org.mockito.Mockito.times(2)).removeClient(991L);
        verify(redis, org.mockito.Mockito.times(2)).removeConnection(991L);
        verify(kafka, org.mockito.Mockito.times(2)).removeConnection(991L);
    }

    @Test
    void cleanupContinuesWhenOneResourceManagerFails() {
        MongoConnectionManager mongo = mock(MongoConnectionManager.class);
        RedisConnectionManager redis = mock(RedisConnectionManager.class);
        KafkaConnectionManager kafka = mock(KafkaConnectionManager.class);
        doThrow(new IllegalStateException("mongo close failed")).when(mongo).removeClient(992L);
        DataSourceResourceCleanupServiceImpl service =
                new DataSourceResourceCleanupServiceImpl(mongo, redis, kafka);

        service.cleanup(992L);

        verify(redis).removeConnection(992L);
        verify(kafka).removeConnection(992L);
    }
}
