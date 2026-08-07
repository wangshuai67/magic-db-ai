package com.magicsqlai.kafka.vo;

import lombok.Data;

import java.util.List;

@Data
public class KafkaPartitionVO {
    private Integer partition;
    private KafkaClusterNodeVO leader;
    private List<KafkaClusterNodeVO> replicas;
    private List<KafkaClusterNodeVO> isr;
    private Long beginningOffset;
    private Long endOffset;
}
