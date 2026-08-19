package com.magicsqlai.rabbitmq.vo;

import java.util.Map;

public record RabbitMqProbeVO(
        boolean connected,
        Map<String, String> serverProperties
) {
}
