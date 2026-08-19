package com.magicsqlai.rabbitmq.dto;

import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.Size;
import lombok.Data;
import lombok.EqualsAndHashCode;

@Data
@EqualsAndHashCode(callSuper = true)
public class RabbitMqMessageSendRequest extends RabbitMqBaseRequest {

    @NotBlank(message = "RabbitMQ exchange 不能为空")
    @Size(max = 255, message = "RabbitMQ exchange 长度不能超过 255")
    private String exchange;

    @NotBlank(message = "RabbitMQ routingKey 不能为空")
    @Size(max = 255, message = "RabbitMQ routingKey 长度不能超过 255")
    private String routingKey;

    @NotBlank(message = "RabbitMQ payload 不能为空")
    @Size(max = 1_048_576, message = "RabbitMQ payload 不能超过 1 MiB")
    private String payload;

    @NotBlank(message = "RabbitMQ payload encoding 不能为空")
    private String encoding;

    @NotBlank(message = "RabbitMQ send confirmation 不能为空")
    @Size(max = 600, message = "RabbitMQ send confirmation 长度不能超过 600")
    private String confirmation;

    @Size(max = 255, message = "RabbitMQ contentType 长度不能超过 255")
    private String contentType;

    private Boolean persistent;
}
