package com.magicsqlai.rocketmq.vo;

import lombok.Data;

import java.util.Map;

@Data
public class RocketMqMessageVO {
    private String topic;
    private String msgId;
    private String key;
    private String tags;
    private String payload;
    private String payloadEncoding;
    private Map<String, String> properties;
    private Long bornTimestamp;
    private Long storeTimestamp;
    private String brokerName;
    private Integer queueId;
    private Long queueOffset;
}
