package com.magicsqlai.kafka.service;

import com.magicsqlai.dto.DataSourceDTO;
import com.magicsqlai.kafka.dto.*;
import com.magicsqlai.kafka.vo.*;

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
}
