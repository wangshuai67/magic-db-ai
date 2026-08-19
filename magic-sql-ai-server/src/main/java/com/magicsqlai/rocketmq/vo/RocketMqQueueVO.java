package com.magicsqlai.rocketmq.vo;

import lombok.Data;

@Data
public class RocketMqQueueVO {
    private String brokerName;
    private Integer readQueueNums;
    private Integer writeQueueNums;
    private Integer permission;
}
