package com.magicsqlai.rabbitmq.service;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.magicsqlai.common.BusinessException;
import com.magicsqlai.dto.DataSourceDTO;
import com.magicsqlai.entity.DataSource;
import com.magicsqlai.enums.DbTypeEnum;
import com.magicsqlai.rabbitmq.config.RabbitMqConnectionManager;
import com.magicsqlai.rabbitmq.dto.*;
import com.magicsqlai.rabbitmq.vo.*;
import com.magicsqlai.service.NativeDataSourceResolver;
import com.rabbitmq.client.AMQP;
import com.rabbitmq.client.Channel;
import com.rabbitmq.client.Connection;
import com.rabbitmq.client.GetResponse;
import lombok.RequiredArgsConstructor;
import org.springframework.stereotype.Service;

import java.io.IOException;
import java.nio.ByteBuffer;
import java.nio.CharBuffer;
import java.nio.charset.CharacterCodingException;
import java.nio.charset.CodingErrorAction;
import java.nio.charset.StandardCharsets;
import java.util.Base64;
import java.util.HashMap;
import java.util.Map;

@Service
@RequiredArgsConstructor
public class RabbitMqServiceImpl implements RabbitMqService {

    private static final String UTF8_ENCODING = "UTF8";
    private static final String BASE64_ENCODING = "BASE64";
    private static final String PURGE_CONFIRMATION_PREFIX = "PURGE ";
    private static final String DELETE_CONFIRMATION_PREFIX = "DELETE ";
    private static final String SEND_CONFIRMATION = "SEND MESSAGE";
    private static final String PROD_CONFIRMATION = "PROD";

    private final RabbitMqConnectionManager connectionManager;
    private final NativeDataSourceResolver dataSourceResolver;
    private final ObjectMapper objectMapper;

    @Override
    public boolean testConnection(Long dataSourceId) {
        return connectionManager.testConnection(resolveSaved(dataSourceId));
    }

    @Override
    public boolean testConnection(DataSourceDTO dataSource) {
        return connectionManager.testConnection(resolve(dataSource));
    }

    @Override
    public RabbitMqProbeVO probe(Long dataSourceId) {
        DataSource config = resolveSaved(dataSourceId);
        RabbitMqConnectionManager.ProbeResult result = connectionManager.probe(config);
        return new RabbitMqProbeVO(
                result.connected(),
                result.serverProperties()
        );
    }

    @Override
    public RabbitMqExchangeCheckVO checkExchange(RabbitMqExchangeCheckRequest request) {
        DataSource config = resolveSaved(request.getDataSourceId());
        String exchangeName = validateNotBlank(request.getExchange(), "exchange");

        try (Channel channel = connectionManager.getConnection(config).createChannel()) {
            channel.exchangeDeclarePassive(exchangeName);
            return new RabbitMqExchangeCheckVO(exchangeName, true);
        } catch (IOException | java.util.concurrent.TimeoutException e) {
            if (e.getMessage() != null && e.getMessage().contains("404")) {
                return new RabbitMqExchangeCheckVO(exchangeName, false);
            }
            throw new BusinessException("Failed to check exchange: " + sanitize(e.getMessage()));
        }
    }

    @Override
    public RabbitMqQueueCheckVO checkQueue(RabbitMqQueueCheckRequest request) {
        DataSource config = resolveSaved(request.getDataSourceId());
        String queueName = validateNotBlank(request.getQueue(), "queue");

        try (Channel channel = connectionManager.getConnection(config).createChannel()) {
            AMQP.Queue.DeclareOk ok = channel.queueDeclarePassive(queueName);
            return new RabbitMqQueueCheckVO(
                    queueName,
                    true,
                    ok.getMessageCount(),
                    ok.getConsumerCount()
            );
        } catch (IOException | java.util.concurrent.TimeoutException e) {
            if (e.getMessage() != null && e.getMessage().contains("404")) {
                return new RabbitMqQueueCheckVO(queueName, false, 0, 0);
            }
            throw new BusinessException("Failed to check queue: " + sanitize(e.getMessage()));
        }
    }

    @Override
    public void purgeQueue(RabbitMqQueuePurgeRequest request) {
        DataSource config = resolveSaved(request.getDataSourceId());
        String queueName = validateNotBlank(request.getQueue(), "queue");

        validateAllowWrite(config);
        validateConfirmation(request.getConfirmation(), PURGE_CONFIRMATION_PREFIX + queueName,
                "Purge requires exact confirmation: PURGE " + queueName);

        try (Channel channel = connectionManager.getConnection(config).createChannel()) {
            channel.queuePurge(queueName);
        } catch (IOException | java.util.concurrent.TimeoutException e) {
            throw new BusinessException("Failed to purge queue: " + sanitize(e.getMessage()));
        }
    }

    @Override
    public void deleteQueue(RabbitMqQueueDeleteRequest request) {
        DataSource config = resolveSaved(request.getDataSourceId());
        String queueName = validateNotBlank(request.getQueue(), "queue");

        validateAllowWrite(config);
        validateConfirmation(request.getConfirmation(), DELETE_CONFIRMATION_PREFIX + queueName,
                "Delete requires exact confirmation: DELETE " + queueName);
        validateProdConfirmation(config, request.getProductionConfirmation());

        try (Channel channel = connectionManager.getConnection(config).createChannel()) {
            channel.queueDelete(queueName);
        } catch (IOException | java.util.concurrent.TimeoutException e) {
            throw new BusinessException("Failed to delete queue: " + sanitize(e.getMessage()));
        }
    }

    @Override
    public void sendMessage(RabbitMqMessageSendRequest request) {
        DataSource config = resolveSaved(request.getDataSourceId());
        String exchange = request.getExchange() != null ? request.getExchange() : "";
        String routingKey = validateNotBlank(request.getRoutingKey(), "routingKey");

        validateAllowWrite(config);
        validateConfirmation(request.getConfirmation(), SEND_CONFIRMATION,
                "Send message requires exact confirmation: " + SEND_CONFIRMATION);

        try (Channel channel = connectionManager.getConnection(config).createChannel()) {
            AMQP.BasicProperties props = buildProperties(request.getContentType(), request.getPersistent());
            byte[] body = request.getPayload().getBytes(StandardCharsets.UTF_8);
            channel.basicPublish(exchange, routingKey, props, body);
        } catch (IOException | java.util.concurrent.TimeoutException e) {
            throw new BusinessException("Failed to send message: " + sanitize(e.getMessage()));
        }
    }

    @Override
    public RabbitMqMessageGetVO getMessage(RabbitMqMessageGetRequest request) {
        DataSource config = resolveSaved(request.getDataSourceId());
        String queueName = validateNotBlank(request.getQueue(), "queue");
        boolean autoAck = false;

        try (Channel channel = connectionManager.getConnection(config).createChannel()) {
            GetResponse response = channel.basicGet(queueName, autoAck);
            if (response == null) {
                throw new BusinessException(404, "No message available in queue: " + queueName);
            }

            PayloadResult payload = decodePayload(response.getBody());
            Map<String, Object> headers = response.getProps().getHeaders();

            return new RabbitMqMessageGetVO(
                    payload.content(),
                    payload.encoding(),
                    response.getEnvelope().getDeliveryTag(),
                    response.getEnvelope().isRedeliver(),
                    response.getEnvelope().getExchange(),
                    response.getEnvelope().getRoutingKey(),
                    headers != null ? headers : Map.of()
            );
        } catch (IOException | java.util.concurrent.TimeoutException e) {
            throw new BusinessException("Failed to get message: " + sanitize(e.getMessage()));
        }
    }

    private DataSource resolveSaved(Long dataSourceId) {
        return dataSourceResolver.resolveSaved(dataSourceId, DbTypeEnum.RABBITMQ);
    }

    private DataSource resolve(DataSourceDTO dto) {
        return dataSourceResolver.resolve(dto, DbTypeEnum.RABBITMQ);
    }

    private String validateNotBlank(String value, String fieldName) {
        if (value == null || value.isBlank()) {
            throw new BusinessException(fieldName + " is required");
        }
        return value.trim();
    }

    private void validateAllowWrite(DataSource config) {
        JsonNode properties = parseProperties(config.getProperties());
        boolean allowWrite = properties != null && properties.has("allowWrite")
                && properties.get("allowWrite").asBoolean(false);
        if (!allowWrite) {
            throw new BusinessException(403, "Write operations forbidden: allowWrite not enabled");
        }
    }

    private void validateConfirmation(String actual, String expected, String message) {
        if (actual == null || !actual.equals(expected)) {
            throw new BusinessException(403, message);
        }
    }

    private void validateProdConfirmation(DataSource config, String prodConfirmation) {
        boolean isProd = "PROD".equalsIgnoreCase(config.getEnvironment());
        if (isProd) {
            if (prodConfirmation == null || !PROD_CONFIRMATION.equals(prodConfirmation)) {
                throw new BusinessException(403, "PROD operations require exact confirmation: " + PROD_CONFIRMATION);
            }
        }
    }

    private AMQP.BasicProperties buildProperties(String contentType, Boolean persistent) {
        AMQP.BasicProperties.Builder builder = new AMQP.BasicProperties.Builder();
        if (contentType != null && !contentType.isBlank()) {
            builder.contentType(contentType);
        }
        if (Boolean.TRUE.equals(persistent)) {
            builder.deliveryMode(2);
        }
        return builder.build();
    }

    private PayloadResult decodePayload(byte[] data) {
        if (data == null || data.length == 0) {
            return new PayloadResult("", UTF8_ENCODING);
        }

        try {
            CharBuffer decoded = StandardCharsets.UTF_8.newDecoder()
                    .onMalformedInput(CodingErrorAction.REPORT)
                    .onUnmappableCharacter(CodingErrorAction.REPORT)
                    .decode(ByteBuffer.wrap(data));
            return new PayloadResult(decoded.toString(), UTF8_ENCODING);
        } catch (CharacterCodingException e) {
            String base64 = Base64.getEncoder().encodeToString(data);
            return new PayloadResult(base64, BASE64_ENCODING);
        }
    }

    private JsonNode parseProperties(String json) {
        if (json == null || json.isBlank()) {
            return objectMapper.createObjectNode();
        }
        try {
            return objectMapper.readTree(json);
        } catch (Exception e) {
            return objectMapper.createObjectNode();
        }
    }

    private String sanitize(String message) {
        if (message == null) {
            return "Unknown error";
        }
        return message.replaceAll("password[=:]\\S+", "password=***");
    }

    private record PayloadResult(String content, String encoding) {}
}
