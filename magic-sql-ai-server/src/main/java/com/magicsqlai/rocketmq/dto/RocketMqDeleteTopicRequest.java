package com.magicsqlai.rocketmq.dto;

import lombok.Data;
import lombok.EqualsAndHashCode;

@Data
@EqualsAndHashCode(callSuper = true)
public class RocketMqDeleteTopicRequest extends RocketMqTopicRequest {
    private String confirmation;
    private String productionConfirmation;
}
