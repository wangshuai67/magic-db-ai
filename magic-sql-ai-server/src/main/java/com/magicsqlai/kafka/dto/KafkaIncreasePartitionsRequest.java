package com.magicsqlai.kafka.dto;

import jakarta.validation.constraints.Min;
import jakarta.validation.constraints.NotBlank;
import lombok.Data;

@Data
public class KafkaIncreasePartitionsRequest extends KafkaBaseRequest {
    @NotBlank(message = "topicName is required")
    private String topicName;

    @Min(value = 1, message = "partitions must be positive")
    private Integer partitions;
}
