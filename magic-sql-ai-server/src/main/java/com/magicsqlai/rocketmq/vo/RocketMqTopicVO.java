package com.magicsqlai.rocketmq.vo;

import lombok.Data;

@Data
public class RocketMqTopicVO {
    private String name;
    private Integer readQueueNums;
    private Integer writeQueueNums;
}
