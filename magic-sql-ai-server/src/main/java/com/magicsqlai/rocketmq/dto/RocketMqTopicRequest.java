package com.magicsqlai.rocketmq.dto;

import jakarta.validation.constraints.NotBlank;
import lombok.Data;
import lombok.EqualsAndHashCode;

@Data
@EqualsAndHashCode(callSuper = true)
public class RocketMqTopicRequest extends RocketMqBaseRequest {
    @NotBlank(message = "topicName is required")
    private String topicName;
}
