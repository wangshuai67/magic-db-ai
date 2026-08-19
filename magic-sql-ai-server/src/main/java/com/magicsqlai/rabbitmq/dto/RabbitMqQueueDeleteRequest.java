package com.magicsqlai.rabbitmq.dto;

import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.Size;
import lombok.Data;
import lombok.EqualsAndHashCode;

@Data
@EqualsAndHashCode(callSuper = true)
public class RabbitMqQueueDeleteRequest extends RabbitMqBaseRequest {

    @NotBlank(message = "RabbitMQ queue 不能为空")
    @Size(max = 255, message = "RabbitMQ queue 长度不能超过 255")
    private String queue;

    @NotBlank(message = "RabbitMQ delete confirmation 不能为空")
    @Size(max = 300, message = "RabbitMQ delete confirmation 长度不能超过 300")
    private String confirmation;

    /** Required for PROD data sources; exact value: DELETE PROD. */
    private String productionConfirmation;
}
