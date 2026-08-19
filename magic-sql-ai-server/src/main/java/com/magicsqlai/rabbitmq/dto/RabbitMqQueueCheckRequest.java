package com.magicsqlai.rabbitmq.dto;

import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.Size;
import lombok.Data;
import lombok.EqualsAndHashCode;

@Data
@EqualsAndHashCode(callSuper = true)
public class RabbitMqQueueCheckRequest extends RabbitMqBaseRequest {

    @NotBlank(message = "RabbitMQ queue 不能为空")
    @Size(max = 255, message = "RabbitMQ queue 长度不能超过 255")
    private String queue;
}
