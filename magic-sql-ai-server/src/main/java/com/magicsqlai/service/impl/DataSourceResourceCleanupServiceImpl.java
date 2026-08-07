package com.magicsqlai.service.impl;

import com.magicsqlai.config.DynamicDataSource;
import com.magicsqlai.config.mongo.MongoConnectionManager;
import com.magicsqlai.config.redis.RedisConnectionManager;
import com.magicsqlai.kafka.config.KafkaConnectionManager;
import com.magicsqlai.service.DataSourceResourceCleanupService;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.stereotype.Service;

@Slf4j
@Service
@RequiredArgsConstructor
public class DataSourceResourceCleanupServiceImpl implements DataSourceResourceCleanupService {

    private final MongoConnectionManager mongoConnectionManager;
    private final RedisConnectionManager redisConnectionManager;
    private final KafkaConnectionManager kafkaConnectionManager;

    @Override
    public void cleanup(Long dataSourceId) {
        cleanupQuietly(dataSourceId, "JDBC/SSH/metadata", () -> DynamicDataSource.removeDataSource(dataSourceId));
        cleanupQuietly(dataSourceId, "MongoDB", () -> mongoConnectionManager.removeClient(dataSourceId));
        cleanupQuietly(dataSourceId, "Redis", () -> redisConnectionManager.removeConnection(dataSourceId));
        cleanupQuietly(dataSourceId, "Kafka", () -> kafkaConnectionManager.removeConnection(dataSourceId));
    }

    private void cleanupQuietly(Long dataSourceId, String resource, Runnable action) {
        try {
            action.run();
        } catch (RuntimeException e) {
            log.warn("Failed to clean {} resources for dataSourceId={}: {}",
                    resource, dataSourceId, e.getMessage(), e);
        }
    }
}
