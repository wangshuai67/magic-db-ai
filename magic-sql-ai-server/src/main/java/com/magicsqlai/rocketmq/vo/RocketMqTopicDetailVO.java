package com.magicsqlai.rocketmq.vo;

import lombok.Data;

import java.util.List;

@Data
public class RocketMqTopicDetailVO {
    private String name;
    private Integer readQueueNums;
    private Integer writeQueueNums;
    private List<RocketMqQueueVO> queues;
}
