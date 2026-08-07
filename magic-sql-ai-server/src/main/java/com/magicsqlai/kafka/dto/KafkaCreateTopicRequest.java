package com.magicsqlai.kafka.dto;

import jakarta.validation.constraints.Min;
import jakarta.validation.constraints.NotBlank;
import lombok.Data;

@Data
public class KafkaCreateTopicRequest extends KafkaBaseRequest {
    @NotBlank(message = "topicName is required")
    private String topicName;

    @Min(value = 1, message = "partitions must be positive")
    private Integer partitions = 1;

    @Min(value = 1, message = "replicationFactor must be positive")
    private Short replicationFactor = 1;
}
