package com.magicsqlai.kafka.vo;

import lombok.Data;

@Data
public class KafkaClusterNodeVO {
    private String id;
    private String host;
    private Integer port;
    private String rack;
    private Boolean controller;
}
