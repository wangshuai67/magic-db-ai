package com.magicsqlai.kafka.vo;

import lombok.Data;

import java.util.Map;

@Data
public class KafkaMessageVO {
    private String topic;
    private Integer partition;
    private Long offset;
    private Long timestamp;
    private String timestampType;
    private String key;
    private String value;
    private Integer serializedKeySize;
    private Integer serializedValueSize;
    private Map<String, String> headers;
}
