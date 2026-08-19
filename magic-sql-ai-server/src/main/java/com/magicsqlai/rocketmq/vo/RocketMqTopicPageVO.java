package com.magicsqlai.rocketmq.vo;

import lombok.Data;

import java.util.List;

@Data
public class RocketMqTopicPageVO {
    private List<RocketMqTopicVO> topics;
    private Integer total;
    private Integer limit;
}
