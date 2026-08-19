package com.magicsqlai.rocketmq.dto;

import jakarta.validation.constraints.NotBlank;
import lombok.Data;
import lombok.EqualsAndHashCode;

@Data
@EqualsAndHashCode(callSuper = true)
public class RocketMqViewMessageRequest extends RocketMqTopicRequest {
    @NotBlank(message = "msgId is required")
    private String msgId;
}
