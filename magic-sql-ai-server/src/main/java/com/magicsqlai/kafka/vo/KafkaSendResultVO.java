package com.magicsqlai.kafka.vo;

import lombok.Data;

@Data
public class KafkaSendResultVO {
    private String topic;
    private Integer partition;
    private Long offset;
    private Long timestamp;
}
