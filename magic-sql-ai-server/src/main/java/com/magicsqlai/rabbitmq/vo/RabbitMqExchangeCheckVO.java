package com.magicsqlai.rabbitmq.vo;

public record RabbitMqExchangeCheckVO(
        String name,
        boolean exists
) {
}
