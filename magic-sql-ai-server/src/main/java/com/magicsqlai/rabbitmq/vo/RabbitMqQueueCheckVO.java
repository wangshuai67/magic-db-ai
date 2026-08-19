package com.magicsqlai.rabbitmq.vo;

public record RabbitMqQueueCheckVO(
        String name,
        boolean exists,
        int messageCount,
        int consumerCount
) {
}
