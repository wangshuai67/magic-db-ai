package com.magicsqlai.kafka.dto;

import jakarta.validation.constraints.NotBlank;
import lombok.Data;

@Data
public class KafkaSendMessageRequest extends KafkaBaseRequest {
    @NotBlank(message = "topicName is required")
    private String topicName;
    private Integer partition;
    private String key;
    @NotBlank(message = "message is required")
    private String value;
}
