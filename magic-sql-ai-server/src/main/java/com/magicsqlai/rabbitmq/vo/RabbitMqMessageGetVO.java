package com.magicsqlai.rabbitmq.vo;

import java.util.Map;

public record RabbitMqMessageGetVO(
        String payload,
        String encoding,
        long deliveryTag,
        boolean redelivered,
        String exchange,
        String routingKey,
        Map<String, Object> headers
) {
}
