package com.magicsqlai.rabbitmq.dto;

import jakarta.validation.constraints.NotNull;
import lombok.Data;

@Data
public class RabbitMqBaseRequest {

    @NotNull(message = "数据源 ID 不能为空")
    private Long dataSourceId;
}
