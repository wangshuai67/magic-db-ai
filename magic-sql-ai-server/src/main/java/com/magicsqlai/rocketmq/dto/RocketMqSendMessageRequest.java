package com.magicsqlai.rocketmq.dto;

import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.NotNull;
import lombok.Data;
import lombok.EqualsAndHashCode;

import java.util.Map;

@Data
@EqualsAndHashCode(callSuper = true)
public class RocketMqSendMessageRequest extends RocketMqBaseRequest {
    @NotBlank(message = "topicName is required")
    private String topicName;

    @NotNull(message = "payload is required")
    private String payload;

    private String key;
    private String tags;
    private Map<String, String> properties;
}
