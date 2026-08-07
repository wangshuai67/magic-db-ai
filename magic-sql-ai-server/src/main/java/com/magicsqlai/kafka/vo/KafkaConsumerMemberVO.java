package com.magicsqlai.kafka.vo;

import lombok.Data;

import java.util.List;

@Data
public class KafkaConsumerMemberVO {
    private String memberId;
    private String groupInstanceId;
    private String clientId;
    private String host;
    private List<KafkaConsumerMemberAssignmentVO> assignments;
}
