package com.magicsqlai.rocketmq.service;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.magicsqlai.common.BusinessException;
import com.magicsqlai.dto.DataSourceDTO;
import com.magicsqlai.entity.DataSource;
import com.magicsqlai.enums.DbTypeEnum;
import com.magicsqlai.rocketmq.config.RocketMqConnectionManager;
import com.magicsqlai.rocketmq.dto.RocketMqCreateTopicRequest;
import com.magicsqlai.rocketmq.dto.RocketMqDeleteTopicRequest;
import com.magicsqlai.rocketmq.dto.RocketMqSendMessageRequest;
import com.magicsqlai.rocketmq.dto.RocketMqTopicListRequest;
import com.magicsqlai.rocketmq.dto.RocketMqTopicRequest;
import com.magicsqlai.rocketmq.dto.RocketMqViewMessageRequest;
import com.magicsqlai.rocketmq.vo.RocketMqMessageVO;
import com.magicsqlai.rocketmq.vo.RocketMqTopicPageVO;
import com.magicsqlai.service.NativeDataSourceResolver;
import org.apache.rocketmq.client.producer.DefaultMQProducer;
import org.apache.rocketmq.client.producer.SendResult;
import org.apache.rocketmq.client.producer.SendStatus;
import org.apache.rocketmq.common.message.Message;
import org.apache.rocketmq.common.message.MessageExt;
import org.apache.rocketmq.common.message.MessageQueue;
import org.apache.rocketmq.remoting.protocol.body.ClusterInfo;
import org.apache.rocketmq.remoting.protocol.body.TopicList;
import org.apache.rocketmq.remoting.protocol.route.BrokerData;
import org.apache.rocketmq.tools.admin.DefaultMQAdminExt;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.mockito.ArgumentCaptor;

import java.nio.charset.StandardCharsets;
import java.util.HashMap;
import java.util.HashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;

import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.ArgumentMatchers.*;
import static org.mockito.Mockito.*;

class RocketMqServiceImplTest {

    private final RocketMqConnectionManager connectionManager = mock(RocketMqConnectionManager.class);
    private final NativeDataSourceResolver dataSourceResolver = mock(NativeDataSourceResolver.class);
    private final ObjectMapper objectMapper = new ObjectMapper();
    private final DefaultMQAdminExt admin = mock(DefaultMQAdminExt.class);
    private final DataSource config = new DataSource();
    private RocketMqServiceImpl service;

    @BeforeEach
    void setUp() {
        config.setId(7L);
        config.setDbType("ROCKETMQ");
        config.setHost("mq");
        config.setPort(9876);
        config.setEnvironment("DEV");
        config.setProperties("{}");
        service = new RocketMqServiceImpl(connectionManager, dataSourceResolver, objectMapper);
        when(dataSourceResolver.resolveSaved(eq(7L), any())).thenReturn(config);
        when(connectionManager.getAdmin(config)).thenReturn(admin);

        RocketMqConnectionManager.ClientSettings settings =
            new RocketMqConnectionManager.ClientSettings("mq:9876", false, 3000, "", "");
        when(connectionManager.settings(config)).thenReturn(settings);
    }

    @Test
    void testConnectionUsesSavedOrTransientResolverWithoutExposingCredentials() {
        DataSourceDTO transientConfig = new DataSourceDTO();
        transientConfig.setDbType("ROCKETMQ");
        DataSource resolvedTransient = new DataSource();
        resolvedTransient.setDbType("ROCKETMQ");
        when(dataSourceResolver.resolve(eq(transientConfig), eq(DbTypeEnum.ROCKETMQ))).thenReturn(resolvedTransient);
        when(connectionManager.testConnection(config)).thenReturn(true);
        when(connectionManager.testConnection(resolvedTransient)).thenReturn(false);

        assertTrue(service.testConnection(7L));
        assertFalse(service.testConnection(transientConfig));

        verify(dataSourceResolver).resolveSaved(eq(7L), eq(DbTypeEnum.ROCKETMQ));
        verify(dataSourceResolver).resolve(eq(transientConfig), eq(DbTypeEnum.ROCKETMQ));
    }

    @Test
    void topicsSortFilterAndLimitWithoutEnrichingBeyondVisiblePage() throws Exception {
        TopicList list = new TopicList();
        list.setTopicList(new HashSet<>(List.of("Zebra", "orders", "Archive", "audit")));
        when(admin.fetchAllTopicList()).thenReturn(list);
        RocketMqTopicListRequest request = new RocketMqTopicListRequest();
        request.setDataSourceId(7L);
        request.setSearch("a");
        request.setLimit(2);

        RocketMqTopicPageVO page = service.topics(request);

        assertEquals(3, page.getTotal());
        assertEquals(List.of("Archive", "audit"), page.getTopics().stream().map(item -> item.getName()).toList());
        verify(admin, never()).examineTopicRouteInfo(anyString());
    }

    @Test
    void topicDetailMapsRouteQueuesAndOffsets() throws Exception {
        org.apache.rocketmq.remoting.protocol.route.QueueData queue =
                new org.apache.rocketmq.remoting.protocol.route.QueueData();
        queue.setBrokerName("broker-a");
        queue.setReadQueueNums(4);
        queue.setWriteQueueNums(4);
        org.apache.rocketmq.remoting.protocol.route.TopicRouteData route =
                new org.apache.rocketmq.remoting.protocol.route.TopicRouteData();
        route.setQueueDatas(List.of(queue));
        when(admin.examineTopicRouteInfo("orders")).thenReturn(route);

        RocketMqTopicRequest request = new RocketMqTopicRequest();
        request.setDataSourceId(7L);
        request.setTopicName("orders");

        var detail = service.topicDetail(request);

        assertEquals("orders", detail.getName());
        assertEquals(4, detail.getReadQueueNums());
        assertEquals(4, detail.getWriteQueueNums());
        assertEquals(1, detail.getQueues().size());
        assertEquals("broker-a", detail.getQueues().get(0).getBrokerName());
    }

    @Test
    void createTopicRequiresWriteGateAndExactConfirmationBeforeAdminCall() throws Exception {
        RocketMqCreateTopicRequest request = createRequest("orders");

        BusinessException disabled = assertThrows(BusinessException.class, () -> service.createTopic(request));
        assertEquals(403, disabled.getCode());
        verifyNoInteractions(admin);

        config.setProperties("{\"allowWrite\":true}");
        request.setConfirmation("CREATE TOPIC orders");
        service.createTopic(request);

        verify(admin).createTopic("TBW102", "orders", 8, Map.of());
    }

    @Test
    void prodCreateRequiresExactProdConfirmation() {
        config.setEnvironment("PROD");
        config.setProperties("{\"allowWrite\":true}");
        RocketMqCreateTopicRequest request = createRequest("orders");
        request.setConfirmation("CREATE TOPIC orders");

        BusinessException error = assertThrows(BusinessException.class, () -> service.createTopic(request));

        assertEquals(400, error.getCode());
        assertTrue(error.getMessage().contains("PROD"));
        verifyNoInteractions(admin);
    }

    @Test
    void deleteRequiresOperationConfirmationAndProdGate() throws Exception {
        config.setProperties("{\"allowWrite\":true}");
        RocketMqDeleteTopicRequest request = new RocketMqDeleteTopicRequest();
        request.setDataSourceId(7L);
        request.setTopicName("orders");
        request.setConfirmation("CREATE TOPIC orders");

        BusinessException error = assertThrows(BusinessException.class, () -> service.deleteTopic(request));
        assertEquals(400, error.getCode());
        verifyNoInteractions(admin);

        request.setConfirmation("DELETE TOPIC orders");

        ClusterInfo clusterInfo = new ClusterInfo();
        BrokerData brokerData = new BrokerData();
        brokerData.setBrokerAddrs(new HashMap<>(Map.of(0L, "broker-a:10911")));
        clusterInfo.setBrokerAddrTable(new HashMap<>(Map.of("broker-a", brokerData)));
        when(admin.examineBrokerClusterInfo()).thenReturn(clusterInfo);

        service.deleteTopic(request);
        verify(admin).deleteTopicInBroker(eq(Set.of("broker-a:10911")), eq("orders"));
        verify(admin).deleteTopicInNameServer(eq(new HashSet<>(List.of("mq:9876"))), eq("orders"));
    }

    @Test
    void sendUsesShortLivedProducerAndPreservesKeyTagsAndSafeProperties() throws Exception {
        config.setProperties("{\"allowWrite\":true}");
        DefaultMQProducer producer = mock(DefaultMQProducer.class);
        SendResult result = new SendResult();
        result.setSendStatus(SendStatus.SEND_OK);
        result.setMsgId("msg-1");
        result.setOffsetMsgId("offset-1");
        result.setMessageQueue(new MessageQueue("orders", "broker-a", 2));
        result.setQueueOffset(42L);
        when(connectionManager.createProducer(config)).thenReturn(producer);
        when(producer.send(any(Message.class))).thenReturn(result);
        RocketMqSendMessageRequest request = new RocketMqSendMessageRequest();
        request.setDataSourceId(7L);
        request.setTopicName("orders");
        request.setPayload("你好");
        request.setKey("order-1");
        request.setTags("created");
        request.setProperties(Map.of("region", "cn", "TAGS", "ignored"));

        var sent = service.sendMessage(request);

        ArgumentCaptor<Message> message = ArgumentCaptor.forClass(Message.class);
        verify(producer).send(message.capture());
        verify(producer).start();
        verify(producer).shutdown();
        assertArrayEquals("你好".getBytes(StandardCharsets.UTF_8), message.getValue().getBody());
        assertEquals("order-1", message.getValue().getKeys());
        assertEquals("created", message.getValue().getTags());
        assertEquals("cn", message.getValue().getUserProperty("region"));
        assertEquals("created", message.getValue().getUserProperty("TAGS"));
        assertEquals("msg-1", sent.getMsgId());
        assertEquals(2, sent.getQueueId());
        assertEquals(42L, sent.getQueueOffset());
    }

    private static RocketMqCreateTopicRequest createRequest(String topicName) {
        RocketMqCreateTopicRequest request = new RocketMqCreateTopicRequest();
        request.setDataSourceId(7L);
        request.setTopicName(topicName);
        request.setQueueNums(8);
        return request;
    }

    @Test
    void viewMessageMapsPayloadAndDoesNotExposeConnectionSecrets() throws Exception {
        MessageExt message = new MessageExt();
        message.setTopic("orders");
        message.setMsgId("msg-1");
        message.setKeys("order-1");
        message.setTags("created");
        message.setBody("payload".getBytes(StandardCharsets.UTF_8));
        message.setBornTimestamp(10L);
        message.setStoreTimestamp(20L);
        message.setQueueId(1);
        message.setQueueOffset(5L);
        message.putUserProperty("region", "cn");
        when(admin.viewMessage("orders", "msg-1")).thenReturn(message);
        RocketMqViewMessageRequest request = new RocketMqViewMessageRequest();
        request.setDataSourceId(7L);
        request.setTopicName("orders");
        request.setMsgId("msg-1");

        RocketMqMessageVO found = service.viewMessage(request);

        assertEquals("payload", found.getPayload());
        assertEquals("UTF8", found.getPayloadEncoding());
        assertEquals("cn", found.getProperties().get("region"));
        assertFalse(found.toString().contains("password"));
    }
}
