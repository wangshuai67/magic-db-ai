package com.magicsqlai.kafka.dto;

import jakarta.validation.constraints.NotBlank;
import lombok.Data;

@Data
public class KafkaMessagesRequest extends KafkaBaseRequest {
    @NotBlank(message = "topicName is required")
    private String topicName;
    private Integer partition;
    private Long offset;
    private Long timestamp;
    private Integer limit = 100;
}
