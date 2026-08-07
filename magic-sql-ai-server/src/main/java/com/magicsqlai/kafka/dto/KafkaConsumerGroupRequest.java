package com.magicsqlai.kafka.dto;

import jakarta.validation.constraints.NotBlank;
import lombok.Data;

@Data
public class KafkaConsumerGroupRequest extends KafkaBaseRequest {
    @NotBlank(message = "groupId is required")
    private String groupId;
}
