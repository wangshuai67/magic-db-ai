package com.magicsqlai.kafka.vo;

import lombok.Data;

import java.util.List;

@Data
public class KafkaConsumerGroupVO {
    private String groupId;
    private String state;
    private String coordinator;
    private Integer memberCount;
    private Boolean simpleConsumerGroup;
    private String partitionAssignor;
    private List<KafkaConsumerMemberVO> members;
}
