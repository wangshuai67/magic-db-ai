package com.magicsqlai.kafka.vo;

import lombok.Data;

@Data
public class KafkaConsumerGroupOffsetVO {
    private String groupId;
    private String topic;
    private Integer partition;
    private Long committedOffset;
    private Long logEndOffset;
    private Long lag;
    private String metadata;
}
