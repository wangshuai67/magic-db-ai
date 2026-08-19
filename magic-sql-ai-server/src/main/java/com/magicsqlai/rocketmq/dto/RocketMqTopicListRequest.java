package com.magicsqlai.rocketmq.dto;

import jakarta.validation.constraints.Max;
import jakarta.validation.constraints.Min;
import lombok.Data;
import lombok.EqualsAndHashCode;

@Data
@EqualsAndHashCode(callSuper = true)
public class RocketMqTopicListRequest extends RocketMqBaseRequest {
    private String search;

    @Min(value = 1, message = "limit must be at least 1")
    @Max(value = 1000, message = "limit must not exceed 1000")
    private Integer limit = 200;
}
