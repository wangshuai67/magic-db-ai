package com.magicsqlai.kafka.dto;

import jakarta.validation.constraints.NotBlank;
import lombok.Data;

@Data
public class KafkaTopicRequest extends KafkaBaseRequest {
    @NotBlank(message = "topicName is required")
    private String topicName;
}
