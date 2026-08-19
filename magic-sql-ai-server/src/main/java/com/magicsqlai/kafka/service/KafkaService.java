package com.magicsqlai.kafka.service;

import com.magicsqlai.dto.DataSourceDTO;
import com.magicsqlai.kafka.dto.*;
import com.magicsqlai.kafka.vo.*;
import org.springframework.web.servlet.mvc.method.annotation.SseEmitter;

import java.util.List;

public interface KafkaService {
    boolean testConnection(Long dataSourceId);
    boolean testConnection(DataSourceDTO dto);
    List<KafkaClusterNodeVO> cluster(KafkaBaseRequest request);
    List<KafkaTopicVO> topics(KafkaTopicListRequest request);
    KafkaTopicVO topicDetail(KafkaTopicRequest request);
    void createTopic(KafkaCreateTopicRequest request);
    void deleteTopic(KafkaTopicRequest request);
    void increasePartitions(KafkaIncreasePartitionsRequest request);
    List<KafkaMessageVO> messages(KafkaMessagesRequest request);
    KafkaSendResultVO sendMessage(KafkaSendMessageRequest request);
    List<KafkaConsumerGroupVO> consumerGroups(KafkaBaseRequest request);
    List<KafkaConsumerGroupOffsetVO> consumerGroupOffsets(KafkaConsumerGroupRequest request);
    void updateOffset(KafkaUpdateOffsetRequest request);

    /**
     * 实时消费 SSE 端点。返回 SseEmitter，每条 Kafka 消息以 name="message" 事件推送。
     *
     * @param dataSourceId 数据源 ID
     * @param topicName    主题名
     * @param from         起始位置：latest / earliest / timestamp:&lt;ms&gt;
     * @param partition    指定分区（null 则订阅全部分区）
     * @param limit        最大消息数（上限 5000）
     */
    SseEmitter streamConsume(Long dataSourceId, String topicName, String from, Integer partition, Integer limit);
}
