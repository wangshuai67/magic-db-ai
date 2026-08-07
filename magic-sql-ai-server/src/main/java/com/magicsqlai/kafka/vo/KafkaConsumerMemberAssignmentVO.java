package com.magicsqlai.kafka.vo;

import lombok.Data;

@Data
public class KafkaConsumerMemberAssignmentVO {
    private String topic;
    private Integer partition;
}
