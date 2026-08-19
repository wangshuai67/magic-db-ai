package com.magicsqlai.rocketmq.dto;

import jakarta.validation.constraints.NotNull;
import lombok.Data;

@Data
public class RocketMqBaseRequest {
    @NotNull(message = "dataSourceId is required")
    private Long dataSourceId;
}
