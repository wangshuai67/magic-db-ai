package com.magicsqlai.rabbitmq.service;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.magicsqlai.common.BusinessException;
import com.magicsqlai.dto.DataSourceDTO;
import com.magicsqlai.entity.DataSource;
import com.magicsqlai.enums.DbTypeEnum;
import com.magicsqlai.rabbitmq.config.RabbitMqConnectionManager;
import com.magicsqlai.rabbitmq.dto.*;
import com.magicsqlai.rabbitmq.vo.*;
import com.magicsqlai.service.NativeDataSourceResolver;
import com.rabbitmq.client.*;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.mockito.ArgumentCaptor;

import java.nio.charset.StandardCharsets;
import java.util.Date;
import java.util.Map;

import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.ArgumentMatchers.*;
import static org.mockito.Mockito.*;

class RabbitMqServiceImplTest {

    private RabbitMqConnectionManager connectionManager;
    private NativeDataSourceResolver resolver;
    private Connection connection;
    private Channel channel;
    private RabbitMqServiceImpl service;
    private DataSource config;

    @BeforeEach
    void setUp() throws Exception {
        connectionManager = mock(RabbitMqConnectionManager.class);
        resolver = mock(NativeDataSourceResolver.class);
        connection = mock(Connection.class);
        channel = mock(Channel.class);
        service = new RabbitMqServiceImpl(connectionManager, resolver, new ObjectMapper());
        config = new DataSource();
        config.setId(9L);
        config.setDbType("RABBITMQ");
        config.setEnvironment("DEV");
        config.setProperties("{}");
        when(resolver.resolveSaved(eq(9L), eq(DbTypeEnum.RABBITMQ))).thenReturn(config);
        when(connectionManager.getConnection(config)).thenReturn(connection);
        when(connection.createChannel()).thenReturn(channel);
    }

    @Test
    void savedAndTransientTestsUseResolverAndReturnProbeServerProperties() {
        RabbitMqConnectionManager.ProbeResult saved = new RabbitMqConnectionManager.ProbeResult(
                true, Map.of("product", "RabbitMQ", "version", "3.13"), "success");
        when(connectionManager.probe(config)).thenReturn(saved);

        RabbitMqProbeVO result = service.probe(9L);

        assertTrue(result.connected());
        assertEquals("RabbitMQ", result.serverProperties().get("product"));
        verify(resolver).resolveSaved(9L, DbTypeEnum.RABBITMQ);

        DataSourceDTO dto = new DataSourceDTO();
        dto.setDbType("RABBITMQ");
        DataSource transientConfig = new DataSource();
        transientConfig.setDbType("RABBITMQ");
        when(resolver.resolve(dto, DbTypeEnum.RABBITMQ)).thenReturn(transientConfig);
        when(connectionManager.probe(transientConfig)).thenReturn(new RabbitMqConnectionManager.ProbeResult(
                false, Map.of(), "RabbitMQ connection failed"));

        boolean connected = service.testConnection(dto);
        assertFalse(connected);
    }

    @Test
    void exchangeAndQueueChecksUsePassiveDeclarationsAndQueueReturnsCounts() throws Exception {
        when(channel.exchangeDeclarePassive("events")).thenReturn(mock(AMQP.Exchange.DeclareOk.class));
        AMQP.Queue.DeclareOk queue = mock(AMQP.Queue.DeclareOk.class);
        when(queue.getQueue()).thenReturn("jobs");
        when(queue.getMessageCount()).thenReturn(12);
        when(queue.getConsumerCount()).thenReturn(3);
        when(channel.queueDeclarePassive("jobs")).thenReturn(queue);

        RabbitMqExchangeCheckVO exchange = service.checkExchange(exchangeRequest(" events "));
        RabbitMqQueueCheckVO queueResult = service.checkQueue(queueRequest(" jobs "));

        assertEquals("events", exchange.name());
        assertTrue(exchange.exists());
        assertEquals("jobs", queueResult.name());
        assertEquals(12, queueResult.messageCount());
        assertEquals(3, queueResult.consumerCount());
        verify(channel).exchangeDeclarePassive("events");
        verify(channel).queueDeclarePassive("jobs");
        verify(channel, never()).exchangeDeclare(anyString(), anyString());
        verify(channel, never()).queueDeclare(anyString(), anyBoolean(), anyBoolean(), anyBoolean(), anyMap());
        verify(channel, times(2)).close();
    }

    @Test
    void writeGateBlocksPurgeDeleteAndSendBeforeCreatingChannel() throws Exception {
        BusinessException purge = assertThrows(BusinessException.class,
                () -> service.purgeQueue(purgeRequest("jobs", "PURGE jobs")));
        BusinessException delete = assertThrows(BusinessException.class,
                () -> service.deleteQueue(deleteRequest("jobs", "DELETE jobs")));
        BusinessException send = assertThrows(BusinessException.class,
                () -> service.sendMessage(sendRequest("events", "created", "UTF8", "hello", "SEND events created")));

        assertEquals(403, purge.getCode());
        assertEquals(403, delete.getCode());
        assertEquals(403, send.getCode());
        verify(connection, never()).createChannel();
    }

    @Test
    void purgeRequiresExactQueueSpecificConfirmation() throws Exception {
        config.setProperties("{\"allowWrite\":true}");
        RabbitMqQueuePurgeRequest request = purgeRequest("jobs", "purge jobs");

        BusinessException error = assertThrows(BusinessException.class, () -> service.purgeQueue(request));

        assertEquals(403, error.getCode());
        assertTrue(error.getMessage().contains("PURGE jobs"));
        verify(connection, never()).createChannel();
    }

    @Test
    void purgeRequiresAllowWriteAndExactConfirmation() throws Exception {
        config.setProperties("{\"allowWrite\":true}");
        AMQP.Queue.PurgeOk purged = mock(AMQP.Queue.PurgeOk.class);
        when(purged.getMessageCount()).thenReturn(7);
        when(channel.queuePurge("jobs")).thenReturn(purged);

        service.purgeQueue(purgeRequest("jobs", "PURGE jobs"));

        verify(channel).queuePurge("jobs");
        verify(channel).close();
    }

    @Test
    void deleteRequiresAllowWriteExactConfirmationAndProdConfirmation() throws Exception {
        config.setProperties("{\"allowWrite\":true}");
        config.setEnvironment("PROD");
        RabbitMqQueueDeleteRequest request = deleteRequest("jobs", "DELETE jobs");

        BusinessException error = assertThrows(BusinessException.class, () -> service.deleteQueue(request));

        assertEquals(403, error.getCode());
        assertTrue(error.getMessage().contains("PROD"));
        verify(connection, never()).createChannel();

        request.setProductionConfirmation("PROD");
        AMQP.Queue.DeleteOk deleted = mock(AMQP.Queue.DeleteOk.class);
        when(deleted.getMessageCount()).thenReturn(4);
        when(channel.queueDelete("jobs")).thenReturn(deleted);

        service.deleteQueue(request);

        verify(channel).queueDelete("jobs");
    }

    @Test
    void sendDecodesPayloadAndPublishesMessage() throws Exception {
        config.setProperties("{\"allowWrite\":true}");
        RabbitMqMessageSendRequest request = sendRequest("events", "created", "UTF8", "hello world",
                "SEND MESSAGE");
        request.setContentType("application/json");
        request.setPersistent(true);

        service.sendMessage(request);

        ArgumentCaptor<AMQP.BasicProperties> props = ArgumentCaptor.forClass(AMQP.BasicProperties.class);
        ArgumentCaptor<byte[]> body = ArgumentCaptor.forClass(byte[].class);
        verify(channel).basicPublish(eq("events"), eq("created"), props.capture(), body.capture());
        assertArrayEquals("hello world".getBytes(StandardCharsets.UTF_8), body.getValue());
        assertEquals("application/json", props.getValue().getContentType());
        assertEquals(2, props.getValue().getDeliveryMode());
    }

    @Test
    void getReturnsUtf8OrBase64Payload() throws Exception {
        Envelope envelope = new Envelope(11L, true, "events", "created");
        AMQP.BasicProperties props = new AMQP.BasicProperties.Builder()
                .contentType("text/plain")
                .messageId("m-1")
                .timestamp(new Date(1234L))
                .headers(Map.of("trace", "abc"))
                .build();
        when(channel.basicGet("jobs", false)).thenReturn(
                new GetResponse(envelope, props, "hello".getBytes(StandardCharsets.UTF_8), 2),
                new GetResponse(envelope, props, new byte[]{(byte) 0xC3, 0x28}, 1));

        RabbitMqMessageGetVO utf8 = service.getMessage(getRequest("jobs"));
        RabbitMqMessageGetVO binary = service.getMessage(getRequest("jobs"));

        assertEquals("UTF8", utf8.encoding());
        assertEquals("hello", utf8.payload());
        assertEquals("BASE64", binary.encoding());
        assertTrue(binary.payload().startsWith("wy"));
        assertEquals("abc", utf8.headers().get("trace"));
        assertEquals(11L, utf8.deliveryTag());
        verify(channel, times(2)).basicGet("jobs", false);
    }

    @Test
    void emptyQueueThrows404AndBrokerErrorsAreSanitized() throws Exception {
        when(channel.basicGet("empty", false)).thenReturn(null);

        BusinessException emptyError = assertThrows(BusinessException.class,
                () -> service.getMessage(getRequest("empty")));
        assertEquals(404, emptyError.getCode());

        when(channel.exchangeDeclarePassive("missing"))
                .thenThrow(new java.io.IOException("NOT_FOUND host=10.0.0.7 password=secret")); // public-snapshot: allow-rfc1918-fixture
        BusinessException error = assertThrows(BusinessException.class,
                () -> service.checkExchange(exchangeRequest("missing")));
        assertTrue(error.getMessage().contains("Failed to check exchange"));
        assertFalse(error.getMessage().contains("secret"));
    }

    private RabbitMqExchangeCheckRequest exchangeRequest(String name) {
        RabbitMqExchangeCheckRequest value = new RabbitMqExchangeCheckRequest();
        value.setDataSourceId(9L);
        value.setExchange(name);
        return value;
    }

    private RabbitMqQueueCheckRequest queueRequest(String name) {
        RabbitMqQueueCheckRequest value = new RabbitMqQueueCheckRequest();
        value.setDataSourceId(9L);
        value.setQueue(name);
        return value;
    }

    private RabbitMqQueuePurgeRequest purgeRequest(String queue, String confirmation) {
        RabbitMqQueuePurgeRequest value = new RabbitMqQueuePurgeRequest();
        value.setDataSourceId(9L);
        value.setQueue(queue);
        value.setConfirmation(confirmation);
        return value;
    }

    private RabbitMqQueueDeleteRequest deleteRequest(String queue, String confirmation) {
        RabbitMqQueueDeleteRequest value = new RabbitMqQueueDeleteRequest();
        value.setDataSourceId(9L);
        value.setQueue(queue);
        value.setConfirmation(confirmation);
        return value;
    }

    private RabbitMqMessageSendRequest sendRequest(String exchange, String routingKey, String encoding,
                                                    String payload, String confirmation) {
        RabbitMqMessageSendRequest value = new RabbitMqMessageSendRequest();
        value.setDataSourceId(9L);
        value.setExchange(exchange);
        value.setRoutingKey(routingKey);
        value.setEncoding(encoding);
        value.setPayload(payload);
        value.setConfirmation(confirmation);
        return value;
    }

    private RabbitMqMessageGetRequest getRequest(String queue) {
        RabbitMqMessageGetRequest value = new RabbitMqMessageGetRequest();
        value.setDataSourceId(9L);
        value.setQueue(queue);
        return value;
    }
}
