package com.magicsqlai.kafka.service;

import com.magicsqlai.common.BusinessException;
import com.magicsqlai.dto.DataSourceDTO;
import com.magicsqlai.entity.DataSource;
import com.magicsqlai.kafka.config.KafkaConnectionManager;
import com.magicsqlai.kafka.dto.*;
import com.magicsqlai.kafka.vo.*;
import com.magicsqlai.service.DataSourcePasswordCrypto;
import com.magicsqlai.service.DataSourceService;
import lombok.RequiredArgsConstructor;
import org.apache.kafka.clients.admin.*;
import org.apache.kafka.clients.consumer.ConsumerRecord;
import org.apache.kafka.clients.consumer.KafkaConsumer;
import org.apache.kafka.clients.consumer.OffsetAndMetadata;
import org.apache.kafka.clients.producer.KafkaProducer;
import org.apache.kafka.clients.producer.ProducerRecord;
import org.apache.kafka.clients.producer.RecordMetadata;
import org.apache.kafka.common.Node;
import org.apache.kafka.common.TopicPartition;
import org.apache.kafka.common.TopicPartitionInfo;
import org.apache.kafka.common.errors.WakeupException;
import org.springframework.stereotype.Service;
import org.springframework.web.servlet.mvc.method.annotation.SseEmitter;

import java.time.Duration;
import java.util.*;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.concurrent.atomic.AtomicReference;
import java.util.stream.Collectors;

@Service
@RequiredArgsConstructor
public class KafkaServiceImpl implements KafkaService {

    private static final int MAX_MESSAGE_LIMIT = 1000;
    private static final int MAX_CONSUME_LIMIT = 5000;
    private static final int DEFAULT_CONSUME_LIMIT = 500;

    private final KafkaConnectionManager connectionManager;
    private final DataSourceService dataSourceService;
    private final DataSourcePasswordCrypto passwordCrypto;

    @Override
    public boolean testConnection(Long dataSourceId) {
        return connectionManager.testConnection(getConfig(dataSourceId));
    }

    @Override
    public boolean testConnection(DataSourceDTO dto) {
        return connectionManager.testConnection(fromDto(dto));
    }

    @Override
    public List<KafkaClusterNodeVO> cluster(KafkaBaseRequest request) {
        try (AdminClient client = connectionManager.createAdminClient(getConfig(request.getDataSourceId()))) {
            DescribeClusterResult cluster = client.describeCluster();
            String controllerId = cluster.controller().get().idString();
            List<KafkaClusterNodeVO> nodes = new ArrayList<>();
            for (Node node : cluster.nodes().get()) {
                KafkaClusterNodeVO vo = nodeToVo(node);
                vo.setController(Objects.equals(vo.getId(), controllerId));
                nodes.add(vo);
            }
            return nodes;
        } catch (Exception e) {
            throw new BusinessException("Kafka cluster query failed: " + e.getMessage());
        }
    }

    @Override
    public List<KafkaTopicVO> topics(KafkaTopicListRequest request) {
        DataSource config = getConfig(request.getDataSourceId());
        try (AdminClient client = connectionManager.createAdminClient(config)) {
            ListTopicsOptions options = new ListTopicsOptions()
                    .listInternal(Boolean.TRUE.equals(request.getIncludeInternal()));
            Collection<TopicListing> listings = client.listTopics(options).listings().get();
            if (listings.isEmpty()) {
                return List.of();
            }
            Set<String> names = listings.stream().map(TopicListing::name).collect(Collectors.toCollection(TreeSet::new));
            Map<String, TopicDescription> descriptions = client.describeTopics(names).allTopicNames().get();
            Map<String, Boolean> internalMap = listings.stream()
                    .collect(Collectors.toMap(TopicListing::name, TopicListing::isInternal));
            return names.stream()
                    .map(name -> topicToVo(name, internalMap.getOrDefault(name, false), descriptions.get(name), null))
                    .toList();
        } catch (Exception e) {
            throw new BusinessException("Kafka topic query failed: " + e.getMessage());
        }
    }

    @Override
    public KafkaTopicVO topicDetail(KafkaTopicRequest request) {
        DataSource config = getConfig(request.getDataSourceId());
        try (AdminClient client = connectionManager.createAdminClient(config);
             KafkaConsumer<String, String> consumer = connectionManager.createReadOnlyConsumer(config)) {
            TopicDescription description = client.describeTopics(List.of(request.getTopicName()))
                    .allTopicNames().get().get(request.getTopicName());
            List<TopicPartition> topicPartitions = description.partitions().stream()
                    .map(p -> new TopicPartition(request.getTopicName(), p.partition()))
                    .toList();
            Map<TopicPartition, Long> beginningOffsets = consumer.beginningOffsets(topicPartitions);
            Map<TopicPartition, Long> endOffsets = consumer.endOffsets(topicPartitions);
            return topicToVo(request.getTopicName(), false, description, offsets(beginningOffsets, endOffsets));
        } catch (Exception e) {
            throw new BusinessException("Kafka topic detail query failed: " + e.getMessage());
        }
    }

    @Override
    public void createTopic(KafkaCreateTopicRequest request) {
        DataSource config = getConfig(request.getDataSourceId());
        try (AdminClient client = connectionManager.createAdminClient(config)) {
            int brokerCount = client.describeCluster().nodes().get().size();
            if (request.getReplicationFactor() > brokerCount) {
                throw new BusinessException("副本数不能超过 broker 数量（当前 " + brokerCount + " 个）");
            }
            NewTopic topic = new NewTopic(request.getTopicName(), request.getPartitions(), request.getReplicationFactor());
            client.createTopics(List.of(topic)).all().get();
        } catch (BusinessException e) {
            throw e;
        } catch (Exception e) {
            throw new BusinessException("Kafka topic create failed: " + e.getMessage());
        }
    }

    @Override
    public void deleteTopic(KafkaTopicRequest request) {
        try (AdminClient client = connectionManager.createAdminClient(getConfig(request.getDataSourceId()))) {
            client.deleteTopics(List.of(request.getTopicName())).all().get();
        } catch (Exception e) {
            throw new BusinessException("Kafka topic delete failed: " + e.getMessage());
        }
    }

    @Override
    public void increasePartitions(KafkaIncreasePartitionsRequest request) {
        try (AdminClient client = connectionManager.createAdminClient(getConfig(request.getDataSourceId()))) {
            client.createPartitions(Map.of(request.getTopicName(), NewPartitions.increaseTo(request.getPartitions()))).all().get();
        } catch (Exception e) {
            throw new BusinessException("Kafka partition increase failed: " + e.getMessage());
        }
    }

    @Override
    public List<KafkaMessageVO> messages(KafkaMessagesRequest request) {
        int limit = Math.max(1, Math.min(request.getLimit() == null ? 100 : request.getLimit(), MAX_MESSAGE_LIMIT));
        DataSource config = getConfig(request.getDataSourceId());
        try (KafkaConsumer<String, String> consumer = connectionManager.createReadOnlyConsumer(config)) {
            List<TopicPartition> partitions = resolvePartitions(consumer, request);
            if (partitions.isEmpty()) {
                return List.of();
            }
            consumer.assign(partitions);
            seekForRead(consumer, partitions, request, limit);

            // 若指定 endTimestamp，使用 offsetsForTimes 求各分区终止 offset（近似值，还需逐条过滤）
            Map<TopicPartition, Long> endOffsetByPartition = Collections.emptyMap();
            if (request.getEndTimestamp() != null) {
                Map<TopicPartition, Long> tsQuery = partitions.stream()
                        .collect(Collectors.toMap(p -> p, p -> nextTimestampExclusive(request.getEndTimestamp())));
                var tsOffsets = consumer.offsetsForTimes(tsQuery);
                endOffsetByPartition = new HashMap<>();
                for (Map.Entry<TopicPartition, org.apache.kafka.clients.consumer.OffsetAndTimestamp> entry : tsOffsets.entrySet()) {
                    if (entry.getValue() != null) {
                        endOffsetByPartition.put(entry.getKey(), entry.getValue().offset());
                    }
                }
            }

            List<KafkaMessageVO> result = new ArrayList<>();
            long deadline = System.currentTimeMillis() + 5000;
            Duration pollTimeout = connectionManager.pollTimeout(config);
            Set<TopicPartition> exhausted = new HashSet<>();

            while (result.size() < limit && System.currentTimeMillis() < deadline
                    && (endOffsetByPartition.isEmpty() || exhausted.size() < partitions.size())) {
                var records = consumer.poll(pollTimeout);
                if (records.isEmpty()) {
                    break;
                }
                for (ConsumerRecord<String, String> record : records) {
                    TopicPartition tp = new TopicPartition(record.topic(), record.partition());
                    if (exhausted.contains(tp)) continue;

                    Long endOffset = endOffsetByPartition.get(tp);
                    if (endOffset != null && record.offset() >= endOffset) {
                        exhausted.add(tp);
                        continue;
                    }
                    if (!isInTimeRange(record.timestamp(), request.getEndTimestamp())) {
                        continue;
                    }
                    result.add(recordToVo(record));
                    if (result.size() >= limit) {
                        break;
                    }
                }
            }
            result.sort(Comparator.comparing(KafkaMessageVO::getTimestamp, Comparator.nullsLast(Long::compareTo)).reversed());
            return result;
        } catch (Exception e) {
            throw new BusinessException("Kafka message query failed: " + e.getMessage());
        }
    }

    @Override
    public SseEmitter streamConsume(Long dataSourceId, String topicName, String from, Integer partition, Integer limit) {
        int effectiveLimit = clampConsumeLimit(limit);
        DataSource config = getConfig(dataSourceId);
        String groupId = "magicdb-debug-" + UUID.randomUUID();
        String autoOffsetReset = parseAutoOffsetReset(from);

        SseEmitter emitter = new SseEmitter(0L);
        AtomicBoolean running = new AtomicBoolean(true);
        AtomicReference<KafkaConsumer<String, String>> consumerRef = new AtomicReference<>();

        Runnable stopConsumer = () -> {
            running.set(false);
            KafkaConsumer<String, String> c = consumerRef.get();
            if (c != null) {
                try {
                    c.wakeup();
                } catch (Exception ignored) {
                }
            }
        };
        emitter.onCompletion(stopConsumer);
        emitter.onTimeout(stopConsumer);
        emitter.onError(e -> stopConsumer.run());

        Thread consumeThread = new Thread(() -> {
            KafkaConsumer<String, String> consumer = null;
            try {
                consumer = connectionManager.createConsumer(config, groupId, autoOffsetReset);
                consumerRef.set(consumer);

                if (partition != null) {
                    TopicPartition tp = new TopicPartition(topicName, partition);
                    consumer.assign(List.of(tp));
                    seekForConsume(consumer, tp, from);
                } else {
                    consumer.subscribe(List.of(topicName));
                }

                // 立即提交 SSE 响应，避免客户端在首条 Kafka 消息前一直等不到响应头。
                // 前端忽略 ping；集成测试可在收到 ready 后再生产消息，消除 latest 模式竞态。
                emitter.send(SseEmitter.event().name("ping").data("ready"));

                int sent = 0;
                int emptyPolls = 0;
                long pollTimeoutMs = connectionManager.pollTimeout(config).toMillis();

                while (running.get()) {
                    var records = consumer.poll(connectionManager.pollTimeout(config));
                    if (records.isEmpty()) {
                        emptyPolls++;
                        if (emptyPolls * pollTimeoutMs >= 15000) {
                            emitter.send(SseEmitter.event().name("ping").data(""));
                            emptyPolls = 0;
                        }
                    } else {
                        emptyPolls = 0;
                        for (ConsumerRecord<String, String> record : records) {
                            if (!running.get()) break;
                            emitter.send(SseEmitter.event().name("message").data(recordToVo(record)));
                            sent++;
                            if (sent >= effectiveLimit) {
                                emitter.complete();
                                return;
                            }
                        }
                    }
                }
            } catch (WakeupException e) {
                // 客户端断开时由 onCompletion/onTimeout/onError 触发 wakeup()，属正常退出
            } catch (Exception e) {
                try {
                    emitter.completeWithError(e);
                } catch (Exception ignored) {
                }
            } finally {
                consumerRef.set(null);
                if (consumer != null) {
                    try {
                        consumer.close();
                    } catch (Exception ignored) {
                    }
                }
            }
        }, "kafka-consume-" + dataSourceId + "-" + topicName);

        consumeThread.setDaemon(true);
        consumeThread.start();
        return emitter;
    }

    @Override
    public KafkaSendResultVO sendMessage(KafkaSendMessageRequest request) {
        DataSource config = getConfig(request.getDataSourceId());
        try (KafkaProducer<String, String> producer = connectionManager.createProducer(config)) {
            ProducerRecord<String, String> record = request.getPartition() == null
                    ? new ProducerRecord<>(request.getTopicName(), request.getKey(), request.getValue())
                    : new ProducerRecord<>(request.getTopicName(), request.getPartition(), request.getKey(), request.getValue());
            RecordMetadata metadata = producer.send(record).get();
            KafkaSendResultVO vo = new KafkaSendResultVO();
            vo.setTopic(metadata.topic());
            vo.setPartition(metadata.partition());
            vo.setOffset(metadata.offset());
            vo.setTimestamp(metadata.timestamp());
            return vo;
        } catch (Exception e) {
            throw new BusinessException("Kafka message send failed: " + e.getMessage());
        }
    }

    @Override
    public List<KafkaConsumerGroupVO> consumerGroups(KafkaBaseRequest request) {
        try (AdminClient client = connectionManager.createAdminClient(getConfig(request.getDataSourceId()))) {
            Collection<ConsumerGroupListing> listings = client.listConsumerGroups().all().get();
            if (listings.isEmpty()) {
                return List.of();
            }
            List<String> groupIds = listings.stream().map(ConsumerGroupListing::groupId).toList();
            Map<String, ConsumerGroupDescription> descriptions = client.describeConsumerGroups(groupIds).all().get();
            return groupIds.stream()
                    .map(groupId -> groupToVo(listings, descriptions.get(groupId)))
                    .filter(Objects::nonNull)
                    .toList();
        } catch (Exception e) {
            throw new BusinessException("Kafka consumer group query failed: " + e.getMessage());
        }
    }

    @Override
    public List<KafkaConsumerGroupOffsetVO> consumerGroupOffsets(KafkaConsumerGroupRequest request) {
        DataSource config = getConfig(request.getDataSourceId());
        try (AdminClient client = connectionManager.createAdminClient(config);
             KafkaConsumer<String, String> consumer = connectionManager.createReadOnlyConsumer(config)) {
            Map<TopicPartition, OffsetAndMetadata> offsets = client
                    .listConsumerGroupOffsets(request.getGroupId())
                    .partitionsToOffsetAndMetadata()
                    .get();
            if (offsets.isEmpty()) {
                return List.of();
            }
            Map<TopicPartition, Long> endOffsets = consumer.endOffsets(offsets.keySet());
            return offsets.entrySet().stream()
                    .map(entry -> offsetToVo(request.getGroupId(), entry, endOffsets.get(entry.getKey())))
                    .toList();
        } catch (Exception e) {
            throw new BusinessException("Kafka consumer group offsets query failed: " + e.getMessage());
        }
    }

    @Override
    public void updateOffset(KafkaUpdateOffsetRequest request) {
        TopicPartition partition = new TopicPartition(request.getTopicName(), request.getPartition());
        try (AdminClient client = connectionManager.createAdminClient(getConfig(request.getDataSourceId()))) {
            client.alterConsumerGroupOffsets(
                    request.getGroupId(),
                    Map.of(partition, new OffsetAndMetadata(request.getOffset(), "updated by Magic Kafka tool"))
            ).all().get();
        } catch (Exception e) {
            throw new BusinessException("Kafka consumer group offset update failed: " + e.getMessage());
        }
    }

    // ─── 辅助方法（部分包级可见，便于单测） ───────────────────────────────────────

    /**
     * 将 from 参数转换为 AUTO_OFFSET_RESET 策略。
     * <ul>
     *   <li>latest → "latest"</li>
     *   <li>earliest → "earliest"</li>
     *   <li>timestamp:&lt;ms&gt; → "earliest"（subscribe 模式无法 seek，用 earliest 尽量不遗漏）</li>
     * </ul>
     * 包级可见，便于单测。
     */
    static String parseAutoOffsetReset(String from) {
        if (from == null || from.isBlank()) return "latest";
        String lower = from.trim().toLowerCase();
        if ("latest".equals(lower)) return "latest";
        if ("earliest".equals(lower)) return "earliest";
        if (lower.startsWith("timestamp:")) return "earliest";
        throw new BusinessException("Invalid 'from' parameter: " + from
                + ". Expected 'latest', 'earliest', or 'timestamp:<ms>'");
    }

    /**
     * 解析 timestamp:&lt;ms&gt; 格式中的毫秒值。包级可见，便于单测。
     */
    static long parseTimestampValue(String from) {
        if (from == null || !from.toLowerCase().startsWith("timestamp:")) {
            throw new BusinessException("Expected 'timestamp:<ms>' format: " + from);
        }
        String tsStr = from.substring("timestamp:".length()).trim();
        try {
            return Long.parseLong(tsStr);
        } catch (NumberFormatException e) {
            throw new BusinessException("Invalid timestamp in 'from' parameter: " + from);
        }
    }

    /**
     * 截断 limit 至合法范围 [1, MAX_CONSUME_LIMIT]，null 时返回默认值。包级可见，便于单测。
     */
    static int clampConsumeLimit(Integer limit) {
        if (limit == null) return DEFAULT_CONSUME_LIMIT;
        return Math.min(Math.max(1, limit), MAX_CONSUME_LIMIT);
    }

    /**
     * 判断消息时间戳是否在允许范围内（endTimestamp 为 null 时始终允许）。包级可见，便于单测。
     */
    static boolean isInTimeRange(long recordTimestamp, Long endTimestamp) {
        return endTimestamp == null || recordTimestamp <= endTimestamp;
    }

    /** offsetsForTimes 的终止查询使用开区间时间，避免排除恰好位于 endTimestamp 的消息。 */
    static long nextTimestampExclusive(long endTimestamp) {
        return endTimestamp == Long.MAX_VALUE ? Long.MAX_VALUE : endTimestamp + 1;
    }

    /**
     * 在 assign 模式下按 from 参数 seek 到起始位置。
     */
    private void seekForConsume(KafkaConsumer<String, String> consumer, TopicPartition tp, String from) {
        if (from == null || from.isBlank()) return;
        String lower = from.trim().toLowerCase();
        if ("earliest".equals(lower)) {
            consumer.seekToBeginning(List.of(tp));
        } else if ("latest".equals(lower)) {
            consumer.seekToEnd(List.of(tp));
        } else if (lower.startsWith("timestamp:")) {
            long ts = parseTimestampValue(from);
            var result = consumer.offsetsForTimes(Map.of(tp, ts));
            var oat = result.get(tp);
            if (oat != null) {
                consumer.seek(tp, oat.offset());
            } else {
                consumer.seekToEnd(List.of(tp));
            }
        }
    }

    private DataSource getConfig(Long dataSourceId) {
        DataSource config = dataSourceService.getById(dataSourceId);
        if (config == null) {
            throw new BusinessException("Data source not found");
        }
        config.setPassword(passwordCrypto.decryptIfPresent(config.getPassword()));
        return config;
    }

    private DataSource fromDto(DataSourceDTO dto) {
        DataSource config = new DataSource();
        config.setId(dto.getId());
        config.setHost(dto.getHost());
        config.setPort(dto.getPort());
        config.setDatabaseName(dto.getDatabaseName());
        config.setUsername(dto.getUsername());
        config.setPassword(passwordCrypto.decryptIfPresent(dto.getPassword()));
        config.setProperties(dto.getProperties());
        return config;
    }

    private List<TopicPartition> resolvePartitions(KafkaConsumer<String, String> consumer, KafkaMessagesRequest request) {
        if (request.getPartition() != null) {
            return List.of(new TopicPartition(request.getTopicName(), request.getPartition()));
        }
        var infos = consumer.partitionsFor(request.getTopicName());
        if (infos == null) {
            return List.of();
        }
        return infos.stream()
                .map(info -> new TopicPartition(info.topic(), info.partition()))
                .toList();
    }

    private void seekForRead(KafkaConsumer<String, String> consumer, List<TopicPartition> partitions,
                             KafkaMessagesRequest request, int limit) {
        if (request.getTimestamp() != null) {
            Map<TopicPartition, Long> timestamps = partitions.stream()
                    .collect(Collectors.toMap(p -> p, p -> request.getTimestamp()));
            Map<TopicPartition, org.apache.kafka.clients.consumer.OffsetAndTimestamp> offsets = consumer.offsetsForTimes(timestamps);
            for (TopicPartition partition : partitions) {
                var offsetAndTimestamp = offsets.get(partition);
                if (offsetAndTimestamp != null) {
                    consumer.seek(partition, offsetAndTimestamp.offset());
                }
            }
            return;
        }
        if (request.getOffset() != null) {
            for (TopicPartition partition : partitions) {
                consumer.seek(partition, request.getOffset());
            }
            return;
        }
        Map<TopicPartition, Long> beginningOffsets = consumer.beginningOffsets(partitions);
        Map<TopicPartition, Long> endOffsets = consumer.endOffsets(partitions);
        long perPartition = Math.max(1, (long) Math.ceil((double) limit / partitions.size()));
        for (TopicPartition partition : partitions) {
            long beginning = beginningOffsets.getOrDefault(partition, 0L);
            long end = endOffsets.getOrDefault(partition, 0L);
            consumer.seek(partition, Math.max(beginning, end - perPartition));
        }
    }

    private KafkaTopicVO topicToVo(String name, boolean internal, TopicDescription description,
                                   Map<TopicPartition, long[]> offsets) {
        KafkaTopicVO vo = new KafkaTopicVO();
        vo.setName(name);
        vo.setInternal(internal);
        if (description == null) {
            vo.setPartitionCount(0);
            vo.setReplicationFactor((short) 0);
            vo.setPartitions(List.of());
            return vo;
        }
        List<KafkaPartitionVO> partitions = description.partitions().stream()
                .map(info -> partitionToVo(name, info, offsets))
                .toList();
        vo.setPartitions(partitions);
        vo.setPartitionCount(partitions.size());
        vo.setReplicationFactor(partitions.isEmpty() ? 0 : (short) partitions.get(0).getReplicas().size());
        return vo;
    }

    private KafkaPartitionVO partitionToVo(String topic, TopicPartitionInfo info, Map<TopicPartition, long[]> offsets) {
        KafkaPartitionVO vo = new KafkaPartitionVO();
        vo.setPartition(info.partition());
        vo.setLeader(nodeToVo(info.leader()));
        vo.setReplicas(info.replicas().stream().map(this::nodeToVo).toList());
        vo.setIsr(info.isr().stream().map(this::nodeToVo).toList());
        if (offsets != null) {
            long[] pair = offsets.get(new TopicPartition(topic, info.partition()));
            if (pair != null) {
                vo.setBeginningOffset(pair[0]);
                vo.setEndOffset(pair[1]);
            }
        }
        return vo;
    }

    private Map<TopicPartition, long[]> offsets(Map<TopicPartition, Long> beginning, Map<TopicPartition, Long> end) {
        Map<TopicPartition, long[]> result = new HashMap<>();
        for (TopicPartition partition : end.keySet()) {
            result.put(partition, new long[]{
                    beginning.getOrDefault(partition, 0L),
                    end.getOrDefault(partition, 0L)
            });
        }
        return result;
    }

    private KafkaClusterNodeVO nodeToVo(Node node) {
        if (node == null) {
            return null;
        }
        KafkaClusterNodeVO vo = new KafkaClusterNodeVO();
        vo.setId(node.idString());
        vo.setHost(node.host());
        vo.setPort(node.port());
        vo.setRack(node.rack());
        vo.setController(false);
        return vo;
    }

    private KafkaMessageVO recordToVo(ConsumerRecord<String, String> record) {
        KafkaMessageVO vo = new KafkaMessageVO();
        vo.setTopic(record.topic());
        vo.setPartition(record.partition());
        vo.setOffset(record.offset());
        vo.setTimestamp(record.timestamp());
        vo.setTimestampType(String.valueOf(record.timestampType()));
        vo.setKey(record.key());
        vo.setValue(record.value());
        vo.setSerializedKeySize(record.serializedKeySize());
        vo.setSerializedValueSize(record.serializedValueSize());
        Map<String, String> headers = new LinkedHashMap<>();
        record.headers().forEach(header -> headers.put(
                header.key(),
                header.value() == null ? "" : Base64.getEncoder().encodeToString(header.value())
        ));
        vo.setHeaders(headers);
        return vo;
    }

    private KafkaConsumerGroupVO groupToVo(Collection<ConsumerGroupListing> listings, ConsumerGroupDescription description) {
        if (description == null) {
            return null;
        }
        KafkaConsumerGroupVO vo = new KafkaConsumerGroupVO();
        vo.setGroupId(description.groupId());
        vo.setState(String.valueOf(description.state()));
        vo.setCoordinator(description.coordinator() == null ? "" : description.coordinator().host() + ":" + description.coordinator().port());
        vo.setMemberCount(description.members().size());
        vo.setSimpleConsumerGroup(listings.stream()
                .filter(item -> item.groupId().equals(description.groupId()))
                .findFirst()
                .map(ConsumerGroupListing::isSimpleConsumerGroup)
                .orElse(false));
        vo.setPartitionAssignor(description.partitionAssignor());
        vo.setMembers(description.members().stream()
                .map(this::memberToVo)
                .toList());
        return vo;
    }

    private KafkaConsumerMemberVO memberToVo(MemberDescription member) {
        KafkaConsumerMemberVO vo = new KafkaConsumerMemberVO();
        vo.setMemberId(member.consumerId());
        vo.setGroupInstanceId(member.groupInstanceId().orElse(null));
        vo.setClientId(member.clientId());
        vo.setHost(member.host());
        vo.setAssignments(member.assignment().topicPartitions().stream()
                .sorted(Comparator.comparing(TopicPartition::topic).thenComparing(TopicPartition::partition))
                .map(this::assignmentToVo)
                .toList());
        return vo;
    }

    private KafkaConsumerMemberAssignmentVO assignmentToVo(TopicPartition topicPartition) {
        KafkaConsumerMemberAssignmentVO vo = new KafkaConsumerMemberAssignmentVO();
        vo.setTopic(topicPartition.topic());
        vo.setPartition(topicPartition.partition());
        return vo;
    }

    private KafkaConsumerGroupOffsetVO offsetToVo(String groupId, Map.Entry<TopicPartition, OffsetAndMetadata> entry, Long endOffset) {
        TopicPartition partition = entry.getKey();
        OffsetAndMetadata metadata = entry.getValue();
        long committed = metadata.offset();
        long end = endOffset == null ? committed : endOffset;
        KafkaConsumerGroupOffsetVO vo = new KafkaConsumerGroupOffsetVO();
        vo.setGroupId(groupId);
        vo.setTopic(partition.topic());
        vo.setPartition(partition.partition());
        vo.setCommittedOffset(committed);
        vo.setLogEndOffset(end);
        vo.setLag(Math.max(0, end - committed));
        vo.setMetadata(metadata.metadata());
        return vo;
    }
}
