package com.magicsqlai.kafka.dto;

import jakarta.validation.constraints.Min;
import jakarta.validation.constraints.NotBlank;
import lombok.Data;

@Data
public class KafkaUpdateOffsetRequest extends KafkaBaseRequest {
    @NotBlank(message = "groupId is required")
    private String groupId;
    @NotBlank(message = "topicName is required")
    private String topicName;
    @Min(value = 0, message = "partition must be non-negative")
    private Integer partition;
    @Min(value = 0, message = "offset must be non-negative")
    private Long offset;
}
