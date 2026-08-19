package com.magicsqlai.rocketmq.dto;

import jakarta.validation.constraints.Max;
import jakarta.validation.constraints.Min;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.NotNull;
import lombok.Data;
import lombok.EqualsAndHashCode;

@Data
@EqualsAndHashCode(callSuper = true)
public class RocketMqCreateTopicRequest extends RocketMqBaseRequest {
    @NotBlank(message = "topicName is required")
    private String topicName;

    @NotNull(message = "queueNums is required")
    @Min(value = 1, message = "queueNums must be at least 1")
    @Max(value = 1024, message = "queueNums must not exceed 1024")
    private Integer queueNums = 8;

    private String confirmation;
    private String productionConfirmation;
}
