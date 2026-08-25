package com.magicsqlai.service.impl;

import com.baomidou.mybatisplus.core.conditions.query.LambdaQueryWrapper;
import com.baomidou.mybatisplus.core.conditions.update.UpdateWrapper;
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
import com.magicsqlai.service.DataSourceBatchService;
import com.magicsqlai.service.DataSourcePasswordCrypto;
import com.magicsqlai.service.DataSourceResourceCleanupService;
import com.magicsqlai.service.DataSourceService;
import com.magicsqlai.vo.DataSourceBatchItemVO;
import com.magicsqlai.vo.DataSourceBatchResultVO;
import com.magicsqlai.vo.DataSourceVO;
import com.magicsqlai.vector.service.VectorService;
import com.magicsqlai.zookeeper.service.ZooKeeperService;
import lombok.RequiredArgsConstructor;
import org.springframework.beans.BeanUtils;
import org.springframework.stereotype.Service;

import java.util.ArrayList;
import java.util.HashSet;
import java.util.List;
import java.util.Set;
import java.util.concurrent.Callable;
import java.util.concurrent.ExecutionException;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import java.util.concurrent.ThreadFactory;
import java.util.concurrent.atomic.AtomicInteger;

@Service
@RequiredArgsConstructor
public class DataSourceBatchServiceImpl implements DataSourceBatchService {

    static final int MAX_BATCH_SIZE = 50;
    static final int MAX_TEST_CONCURRENCY = 4;
    private static final int MAX_NAME_LENGTH = 100;

    private final DataSourceMapper dataSourceMapper;
    private final DataSourceService dataSourceService;
    private final DataSourcePasswordCrypto passwordCrypto;
    private final DataSourceResourceCleanupService resourceCleanupService;
    private final MongoConnectionManager mongoConnectionManager;
    private final RedisConnectionManager redisConnectionManager;
    private final KafkaConnectionManager kafkaConnectionManager;
    private final VectorService vectorService;
    private final RabbitMqService rabbitMqService;
    private final RocketMqService rocketMqService;
    private final PulsarService pulsarService;
    private final ZooKeeperService zooKeeperService;

    @Override
    public DataSourceVO duplicate(Long id) {
        DataSource source = dataSourceMapper.selectById(id);
        if (source == null) {
            throw new BusinessException("数据源不存在");
        }

        DataSourceDTO duplicate = new DataSourceDTO();
        BeanUtils.copyProperties(source, duplicate);
        duplicate.setId(null);
        duplicate.setName(nextCopyName(source.getName()));
        duplicate.setPassword(passwordCrypto.decryptIfPresent(source.getPassword()));
        duplicate.setSshPassword(passwordCrypto.decryptIfPresent(source.getSshPassword()));
        duplicate.setSshPassphrase(passwordCrypto.decryptIfPresent(source.getSshPassphrase()));
        return dataSourceService.create(duplicate);
    }

    @Override
    public DataSourceBatchResultVO testConnections(DataSourceBatchIdsDTO dto) {
        List<Long> ids = requireIds(dto == null ? null : dto.getIds());
        Set<Long> seen = new HashSet<>();
        List<Callable<DataSourceBatchItemVO>> tasks = new ArrayList<>(ids.size());
        for (Long id : ids) {
            if (id == null) {
                tasks.add(() -> failed(null, null, "数据源 ID 不能为空"));
            } else if (!seen.add(id)) {
                tasks.add(() -> failed(id, null, "重复的数据源 ID"));
            } else {
                tasks.add(() -> testOne(id));
            }
        }

        int concurrency = Math.min(MAX_TEST_CONCURRENCY, tasks.size());
        ExecutorService executor = Executors.newFixedThreadPool(concurrency, batchTestThreadFactory());
        try {
            List<Future<DataSourceBatchItemVO>> futures = executor.invokeAll(tasks);
            List<DataSourceBatchItemVO> items = new ArrayList<>(futures.size());
            for (Future<DataSourceBatchItemVO> future : futures) {
                items.add(future.get());
            }
            return DataSourceBatchResultVO.of(items);
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
            throw new BusinessException("批量连接测试已中断", e);
        } catch (ExecutionException e) {
            throw new BusinessException("批量连接测试失败: " + errorMessage(e.getCause()), e);
        } finally {
            executor.shutdownNow();
        }
    }

    @Override
    public DataSourceBatchResultVO updateFolder(DataSourceBatchFolderDTO dto) {
        List<Long> ids = requireIds(dto == null ? null : dto.getIds());
        String folderPath = normalizeFolderPath(dto.getFolderPath());
        Set<Long> seen = new HashSet<>();
        List<DataSourceBatchItemVO> items = new ArrayList<>(ids.size());
        for (Long id : ids) {
            if (id == null) {
                items.add(failed(null, null, "数据源 ID 不能为空"));
                continue;
            }
            if (!seen.add(id)) {
                items.add(failed(id, null, "重复的数据源 ID"));
                continue;
            }
            DataSource entity = dataSourceMapper.selectById(id);
            if (entity == null) {
                items.add(failed(id, null, "数据源不存在"));
                continue;
            }
            UpdateWrapper<DataSource> update = new UpdateWrapper<>();
            update.eq("id", id).set("folder_path", folderPath);
            int affected = dataSourceMapper.update(null, update);
            items.add(affected > 0
                    ? succeeded(id, entity.getName(), "文件夹已更新")
                    : failed(id, entity.getName(), "文件夹更新失败"));
        }
        return DataSourceBatchResultVO.of(items);
    }

    @Override
    public DataSourceBatchResultVO delete(DataSourceBatchIdsDTO dto) {
        List<Long> ids = requireIds(dto == null ? null : dto.getIds());
        Set<Long> seen = new HashSet<>();
        List<DataSourceBatchItemVO> items = new ArrayList<>(ids.size());
        for (Long id : ids) {
            if (id == null) {
                items.add(failed(null, null, "数据源 ID 不能为空"));
                continue;
            }
            if (!seen.add(id)) {
                items.add(failed(id, null, "重复的数据源 ID"));
                continue;
            }
            DataSource entity = dataSourceMapper.selectById(id);
            if (entity == null) {
                items.add(failed(id, null, "数据源不存在"));
                continue;
            }
            int affected = dataSourceMapper.deleteById(id);
            if (affected <= 0) {
                items.add(failed(id, entity.getName(), "数据源删除失败"));
                continue;
            }
            resourceCleanupService.cleanup(id);
            items.add(succeeded(id, entity.getName(), "数据源已删除"));
        }
        return DataSourceBatchResultVO.of(items);
    }

    private DataSourceBatchItemVO testOne(Long id) {
        DataSource entity = dataSourceMapper.selectById(id);
        if (entity == null) {
            return failed(id, null, "数据源不存在");
        }
        try {
            boolean connected = switch (resolveDbType(entity.getDbType())) {
                case MONGODB_NATIVE -> mongoConnectionManager.testConnection(withDecryptedSecrets(entity));
                case REDIS -> redisConnectionManager.testConnection(withDecryptedSecrets(entity));
                case KAFKA -> kafkaConnectionManager.testConnection(withDecryptedSecrets(entity));
                case RABBITMQ -> rabbitMqService.testConnection(id);
                case ROCKETMQ -> rocketMqService.testConnection(id);
                case PULSAR -> pulsarService.testConnection(id);
                case ZOOKEEPER -> zooKeeperService.testConnection(id);
                case QDRANT, MILVUS, WEAVIATE, CHROMA -> vectorService.testConnection(id);
                default -> dataSourceService.testConnection(id);
            };
            return connected
                    ? succeeded(id, entity.getName(), "连接成功")
                    : failed(id, entity.getName(), "连接失败");
        } catch (RuntimeException e) {
            return failed(id, entity.getName(), errorMessage(e));
        }
    }

    private DataSource withDecryptedSecrets(DataSource source) {
        DataSource copy = new DataSource();
        BeanUtils.copyProperties(source, copy);
        copy.setPassword(passwordCrypto.decryptIfPresent(source.getPassword()));
        copy.setSshPassword(passwordCrypto.decryptIfPresent(source.getSshPassword()));
        copy.setSshPassphrase(passwordCrypto.decryptIfPresent(source.getSshPassphrase()));
        return copy;
    }

    private DbTypeEnum resolveDbType(String dbType) {
        try {
            return DbTypeEnum.fromName(dbType);
        } catch (IllegalArgumentException e) {
            throw new BusinessException("不支持的数据库类型: " + dbType, e);
        }
    }

    private String nextCopyName(String sourceName) {
        String base = sourceName + " 副本";
        String candidate = truncateName(base, 0);
        int sequence = 2;
        while (dataSourceMapper.selectCount(new LambdaQueryWrapper<DataSource>()
                .eq(DataSource::getName, candidate)) > 0) {
            candidate = truncateName(base, sequence++);
        }
        return candidate;
    }

    private String truncateName(String base, int sequence) {
        String suffix = sequence > 0 ? " (" + sequence + ")" : "";
        int maxBaseLength = MAX_NAME_LENGTH - suffix.length();
        String safeBase = base.length() > maxBaseLength ? base.substring(0, maxBaseLength) : base;
        return safeBase + suffix;
    }

    private List<Long> requireIds(List<Long> ids) {
        if (ids == null || ids.isEmpty()) {
            throw new BusinessException("数据源 ID 列表不能为空");
        }
        if (ids.size() > MAX_BATCH_SIZE) {
            throw new BusinessException("单次最多处理 " + MAX_BATCH_SIZE + " 个数据源");
        }
        return ids;
    }

    private String normalizeFolderPath(String folderPath) {
        if (folderPath == null || folderPath.isBlank()) {
            return null;
        }
        String normalized = folderPath.trim();
        if (normalized.length() > 500) {
            throw new BusinessException("文件夹路径不能超过 500 个字符");
        }
        return normalized;
    }

    private ThreadFactory batchTestThreadFactory() {
        AtomicInteger sequence = new AtomicInteger();
        return task -> {
            Thread thread = new Thread(task, "datasource-batch-test-" + sequence.incrementAndGet());
            thread.setDaemon(true);
            return thread;
        };
    }

    private DataSourceBatchItemVO succeeded(Long id, String name, String message) {
        return new DataSourceBatchItemVO(id, name, true, message);
    }

    private DataSourceBatchItemVO failed(Long id, String name, String message) {
        return new DataSourceBatchItemVO(id, name, false, message);
    }

    private String errorMessage(Throwable error) {
        Throwable current = error;
        while (current != null && current.getCause() != null && current.getCause() != current) {
            current = current.getCause();
        }
        String message = current == null ? null : current.getMessage();
        return message == null || message.isBlank() ? "连接测试失败" : message;
    }
}
