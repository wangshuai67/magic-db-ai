package com.magicsqlai.rocketmq.vo;

import lombok.Data;

import java.util.List;

@Data
public class RocketMqConsumerGroupPageVO {
    private List<RocketMqConsumerGroupVO> groups;
    private Integer total;
    private Integer limit;
}
