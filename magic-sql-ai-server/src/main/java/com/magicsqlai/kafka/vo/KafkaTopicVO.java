package com.magicsqlai.kafka.vo;

import lombok.Data;

import java.util.List;

@Data
public class KafkaTopicVO {
    private String name;
    private Boolean internal;
    private Integer partitionCount;
    private Short replicationFactor;
    private List<KafkaPartitionVO> partitions;
}
