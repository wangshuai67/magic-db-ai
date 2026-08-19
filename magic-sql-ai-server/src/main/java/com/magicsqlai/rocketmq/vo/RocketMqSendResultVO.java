package com.magicsqlai.rocketmq.vo;

import lombok.Data;

@Data
public class RocketMqSendResultVO {
    private String sendStatus;
    private String msgId;
    private String offsetMsgId;
    private String topic;
    private String brokerName;
    private Integer queueId;
    private Long queueOffset;
}
