package com.magicsqlai.rocketmq.service;

import com.magicsqlai.dto.DataSourceDTO;
import com.magicsqlai.rocketmq.dto.RocketMqBaseRequest;
import com.magicsqlai.rocketmq.dto.RocketMqCreateTopicRequest;
import com.magicsqlai.rocketmq.dto.RocketMqDeleteTopicRequest;
import com.magicsqlai.rocketmq.dto.RocketMqSendMessageRequest;
import com.magicsqlai.rocketmq.dto.RocketMqTopicListRequest;
import com.magicsqlai.rocketmq.dto.RocketMqTopicRequest;
import com.magicsqlai.rocketmq.dto.RocketMqViewMessageRequest;
import com.magicsqlai.rocketmq.vo.RocketMqConsumerGroupPageVO;
import com.magicsqlai.rocketmq.vo.RocketMqMessageVO;
import com.magicsqlai.rocketmq.vo.RocketMqSendResultVO;
import com.magicsqlai.rocketmq.vo.RocketMqTopicDetailVO;
import com.magicsqlai.rocketmq.vo.RocketMqTopicPageVO;

public interface RocketMqService {
    boolean testConnection(Long dataSourceId);
    boolean testConnection(DataSourceDTO request);
    RocketMqTopicPageVO topics(RocketMqTopicListRequest request);
    RocketMqTopicDetailVO topicDetail(RocketMqTopicRequest request);
    void createTopic(RocketMqCreateTopicRequest request);
    void deleteTopic(RocketMqDeleteTopicRequest request);
    RocketMqSendResultVO sendMessage(RocketMqSendMessageRequest request);
    RocketMqMessageVO viewMessage(RocketMqViewMessageRequest request);
    RocketMqConsumerGroupPageVO consumerGroups(RocketMqBaseRequest request);
}
