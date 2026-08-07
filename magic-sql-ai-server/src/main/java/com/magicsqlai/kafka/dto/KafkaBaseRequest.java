package com.magicsqlai.kafka.dto;

import jakarta.validation.constraints.NotNull;
import lombok.Data;

@Data
public class KafkaBaseRequest {
    @NotNull(message = "dataSourceId is required")
    private Long dataSourceId;
}
