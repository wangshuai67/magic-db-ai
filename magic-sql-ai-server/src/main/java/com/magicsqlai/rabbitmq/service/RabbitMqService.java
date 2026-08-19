package com.magicsqlai.rabbitmq.service;

import com.magicsqlai.dto.DataSourceDTO;
import com.magicsqlai.rabbitmq.dto.*;
import com.magicsqlai.rabbitmq.vo.*;

public interface RabbitMqService {

    boolean testConnection(Long dataSourceId);

    boolean testConnection(DataSourceDTO dataSource);

    RabbitMqProbeVO probe(Long dataSourceId);

    RabbitMqExchangeCheckVO checkExchange(RabbitMqExchangeCheckRequest request);

    RabbitMqQueueCheckVO checkQueue(RabbitMqQueueCheckRequest request);

    void purgeQueue(RabbitMqQueuePurgeRequest request);

    void deleteQueue(RabbitMqQueueDeleteRequest request);

    void sendMessage(RabbitMqMessageSendRequest request);

    RabbitMqMessageGetVO getMessage(RabbitMqMessageGetRequest request);
}
