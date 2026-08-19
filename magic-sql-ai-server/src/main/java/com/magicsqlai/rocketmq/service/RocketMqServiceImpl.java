package com.magicsqlai.rocketmq.service;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.magicsqlai.common.BusinessException;
import com.magicsqlai.dto.DataSourceDTO;
import com.magicsqlai.entity.DataSource;
import com.magicsqlai.enums.DbTypeEnum;
import com.magicsqlai.rocketmq.config.RocketMqConnectionManager;
import com.magicsqlai.rocketmq.dto.RocketMqBaseRequest;
import com.magicsqlai.rocketmq.dto.RocketMqCreateTopicRequest;
import com.magicsqlai.rocketmq.dto.RocketMqDeleteTopicRequest;
import com.magicsqlai.rocketmq.dto.RocketMqSendMessageRequest;
import com.magicsqlai.rocketmq.dto.RocketMqTopicListRequest;
import com.magicsqlai.rocketmq.dto.RocketMqTopicRequest;
import com.magicsqlai.rocketmq.dto.RocketMqViewMessageRequest;
import com.magicsqlai.rocketmq.vo.RocketMqConsumerGroupPageVO;
import com.magicsqlai.rocketmq.vo.RocketMqConsumerGroupVO;
import com.magicsqlai.rocketmq.vo.RocketMqMessageVO;
import com.magicsqlai.rocketmq.vo.RocketMqQueueVO;
import com.magicsqlai.rocketmq.vo.RocketMqSendResultVO;
import com.magicsqlai.rocketmq.vo.RocketMqTopicDetailVO;
import com.magicsqlai.rocketmq.vo.RocketMqTopicPageVO;
import com.magicsqlai.rocketmq.vo.RocketMqTopicVO;
import com.magicsqlai.service.NativeDataSourceResolver;
import lombok.RequiredArgsConstructor;
import org.apache.rocketmq.common.message.Message;
import org.apache.rocketmq.common.message.MessageConst;
import org.apache.rocketmq.common.message.MessageExt;
import org.apache.rocketmq.remoting.protocol.body.ClusterInfo;
import org.apache.rocketmq.remoting.protocol.body.SubscriptionGroupWrapper;
import org.apache.rocketmq.remoting.protocol.route.BrokerData;
import org.apache.rocketmq.remoting.protocol.route.QueueData;
import org.apache.rocketmq.remoting.protocol.route.TopicRouteData;
import org.apache.rocketmq.tools.admin.DefaultMQAdminExt;
import org.springframework.stereotype.Service;

import java.nio.ByteBuffer;
import java.nio.CharBuffer;
import java.nio.charset.CharacterCodingException;
import java.nio.charset.CodingErrorAction;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.Base64;
import java.util.Collections;
import java.util.Comparator;
import java.util.HashMap;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;

@Service
@RequiredArgsConstructor
public class RocketMqServiceImpl implements RocketMqService {

    static final String AUTO_CREATE_TOPIC_KEY = "TBW102";
    static final String PROD_CONFIRMATION = "ROCKETMQ PROD";
    private static final Set<String> RESERVED_PROPERTIES;

    static {
        Set<String> reserved = new HashSet<>();
        reserved.add(MessageConst.PROPERTY_KEYS);
        reserved.add(MessageConst.PROPERTY_TAGS);
        reserved.add(MessageConst.PROPERTY_WAIT_STORE_MSG_OK);
        reserved.add(MessageConst.PROPERTY_DELAY_TIME_LEVEL);
        reserved.add(MessageConst.PROPERTY_TRANSACTION_PREPARED);
        reserved.add(MessageConst.PROPERTY_PRODUCER_GROUP);
        reserved.add(MessageConst.PROPERTY_UNIQ_CLIENT_MESSAGE_ID_KEYIDX);
        // Also block common uppercase variations
        reserved.add("KEYS");
        reserved.add("TAGS");
        RESERVED_PROPERTIES = Collections.unmodifiableSet(reserved);
    }

    private final RocketMqConnectionManager connectionManager;
    private final NativeDataSourceResolver dataSourceResolver;
    private final ObjectMapper objectMapper;

    @Override
    public boolean testConnection(Long dataSourceId) {
        return connectionManager.testConnection(resolveSaved(dataSourceId));
    }

    @Override
    public boolean testConnection(DataSourceDTO request) {
        return connectionManager.testConnection(resolve(request));
    }

    @Override
    public RocketMqTopicPageVO topics(RocketMqTopicListRequest request) {
        DataSource config = resolveSaved(request.getDataSourceId());
        try {
            Set<String> topicNames = connectionManager.getAdmin(config).fetchAllTopicList().getTopicList();
            String search = request.getSearch() == null ? "" : request.getSearch().trim().toLowerCase(Locale.ROOT);
            int limit = request.getLimit() == null ? 200 : request.getLimit();
            List<RocketMqTopicVO> topics = (topicNames == null ? Set.<String>of() : topicNames).stream()
                    .filter(name -> search.isBlank() || name.toLowerCase(Locale.ROOT).contains(search))
                    .sorted(String.CASE_INSENSITIVE_ORDER)
                    .map(this::topicToVo)
                    .limit(limit)
                    .toList();
            int total = (int) (topicNames == null ? 0 : topicNames.stream()
                    .filter(name -> search.isBlank() || name.toLowerCase(Locale.ROOT).contains(search)).count());
            RocketMqTopicPageVO result = new RocketMqTopicPageVO();
            result.setTopics(topics);
            result.setTotal(total);
            result.setLimit(limit);
            return result;
        } catch (Exception e) {
            throw operationFailure("list topics", e);
        }
    }

    @Override
    public RocketMqTopicDetailVO topicDetail(RocketMqTopicRequest request) {
        DataSource config = resolveSaved(request.getDataSourceId());
        try {
            TopicRouteData route = connectionManager.getAdmin(config).examineTopicRouteInfo(request.getTopicName());
            List<RocketMqQueueVO> queues = (route.getQueueDatas() == null ? List.<QueueData>of() : route.getQueueDatas())
                    .stream().map(this::queueToVo).sorted(Comparator.comparing(RocketMqQueueVO::getBrokerName)).toList();
            RocketMqTopicDetailVO result = new RocketMqTopicDetailVO();
            result.setName(request.getTopicName());
            result.setQueues(queues);
            result.setReadQueueNums(queues.stream().mapToInt(RocketMqQueueVO::getReadQueueNums).sum());
            result.setWriteQueueNums(queues.stream().mapToInt(RocketMqQueueVO::getWriteQueueNums).sum());
            return result;
        } catch (Exception e) {
            throw operationFailure("get topic detail", e);
        }
    }

    @Override
    public void createTopic(RocketMqCreateTopicRequest request) {
        DataSource config = resolveSaved(request.getDataSourceId());
        enforceWriteGates(config, "CREATE TOPIC " + request.getTopicName(), request.getConfirmation(),
                request.getProductionConfirmation());
        try {
            connectionManager.getAdmin(config).createTopic(AUTO_CREATE_TOPIC_KEY, request.getTopicName(),
                    request.getQueueNums(), Map.of());
        } catch (Exception e) {
            throw operationFailure("create topic", e);
        }
    }

    @Override
    public void deleteTopic(RocketMqDeleteTopicRequest request) {
        DataSource config = resolveSaved(request.getDataSourceId());
        enforceWriteGates(config, "DELETE TOPIC " + request.getTopicName(), request.getConfirmation(),
                request.getProductionConfirmation());
        try {
            DefaultMQAdminExt admin = connectionManager.getAdmin(config);
            Set<String> brokerAddresses = masterBrokerAddresses(admin);
            if (!brokerAddresses.isEmpty()) {
                admin.deleteTopicInBroker(brokerAddresses, request.getTopicName());
            }
            admin.deleteTopicInNameServer(nameServerAddresses(config), request.getTopicName());
        } catch (Exception e) {
            throw operationFailure("delete topic", e);
        }
    }

    @Override
    public RocketMqSendResultVO sendMessage(RocketMqSendMessageRequest request) {
        DataSource config = resolveSaved(request.getDataSourceId());
        enforceAllowWrite(config);
        org.apache.rocketmq.client.producer.DefaultMQProducer producer = connectionManager.createProducer(config);
        try {
            producer.start();
            Message message = new Message(request.getTopicName(), request.getPayload().getBytes(StandardCharsets.UTF_8));
            if (hasText(request.getKey())) {
                message.setKeys(request.getKey());
            }
            if (hasText(request.getTags())) {
                message.setTags(request.getTags());
            }
            applyUserProperties(message, request.getProperties());
            org.apache.rocketmq.client.producer.SendResult sent = producer.send(message);
            RocketMqSendResultVO result = new RocketMqSendResultVO();
            result.setSendStatus(String.valueOf(sent.getSendStatus()));
            result.setMsgId(sent.getMsgId());
            result.setOffsetMsgId(sent.getOffsetMsgId());
            if (sent.getMessageQueue() != null) {
                result.setTopic(sent.getMessageQueue().getTopic());
                result.setBrokerName(sent.getMessageQueue().getBrokerName());
                result.setQueueId(sent.getMessageQueue().getQueueId());
            }
            result.setQueueOffset(sent.getQueueOffset());
            return result;
        } catch (Exception e) {
            throw operationFailure("send message", e);
        } finally {
            try {
                producer.shutdown();
            } catch (RuntimeException ignored) {
                // best-effort short-lived producer cleanup
            }
        }
    }

    @Override
    public RocketMqMessageVO viewMessage(RocketMqViewMessageRequest request) {
        DataSource config = resolveSaved(request.getDataSourceId());
        try {
            MessageExt message = connectionManager.getAdmin(config).viewMessage(request.getTopicName(), request.getMsgId());
            return messageToVo(message);
        } catch (Exception e) {
            throw operationFailure("view message", e);
        }
    }

    @Override
    public RocketMqConsumerGroupPageVO consumerGroups(RocketMqBaseRequest request) {
        DataSource config = resolveSaved(request.getDataSourceId());
        try {
            DefaultMQAdminExt admin = connectionManager.getAdmin(config);
            List<String> brokerAddresses = new ArrayList<>(masterBrokerAddresses(admin));
            Set<String> groupIds = new HashSet<>();
            for (String brokerAddress : brokerAddresses) {
                SubscriptionGroupWrapper wrapper = admin.getAllSubscriptionGroup(brokerAddress, 10_000L);
                if (wrapper != null && wrapper.getSubscriptionGroupTable() != null) {
                    groupIds.addAll(wrapper.getSubscriptionGroupTable().keySet());
                }
            }
            List<RocketMqConsumerGroupVO> groups = groupIds.stream().sorted(String.CASE_INSENSITIVE_ORDER)
                    .map(groupId -> {
                        RocketMqConsumerGroupVO value = new RocketMqConsumerGroupVO();
                        value.setGroupId(groupId);
                        return value;
                    }).toList();
            RocketMqConsumerGroupPageVO result = new RocketMqConsumerGroupPageVO();
            result.setGroups(groups);
            result.setTotal(groups.size());
            result.setLimit(groups.size());
            return result;
        } catch (Exception e) {
            throw operationFailure("list consumer groups", e);
        }
    }

    private DataSource resolveSaved(Long dataSourceId) {
        return dataSourceResolver.resolveSaved(dataSourceId, DbTypeEnum.ROCKETMQ);
    }

    private DataSource resolve(DataSourceDTO request) {
        return dataSourceResolver.resolve(request, DbTypeEnum.ROCKETMQ);
    }

    private RocketMqTopicVO topicToVo(String name) {
        RocketMqTopicVO result = new RocketMqTopicVO();
        result.setName(name);
        return result;
    }

    private RocketMqQueueVO queueToVo(QueueData queue) {
        RocketMqQueueVO result = new RocketMqQueueVO();
        result.setBrokerName(queue.getBrokerName());
        result.setReadQueueNums(queue.getReadQueueNums());
        result.setWriteQueueNums(queue.getWriteQueueNums());
        result.setPermission(queue.getPerm());
        return result;
    }

    private RocketMqMessageVO messageToVo(MessageExt message) {
        RocketMqMessageVO result = new RocketMqMessageVO();
        result.setTopic(message.getTopic());
        result.setMsgId(message.getMsgId());
        result.setKey(message.getKeys());
        result.setTags(message.getTags());
        EncodedPayload payload = encodePayload(message.getBody());
        result.setPayload(payload.payload());
        result.setPayloadEncoding(payload.encoding());
        result.setProperties(copyVisibleProperties(message.getProperties()));
        result.setBornTimestamp(message.getBornTimestamp());
        result.setStoreTimestamp(message.getStoreTimestamp());
        result.setBrokerName(message.getBrokerName());
        result.setQueueId(message.getQueueId());
        result.setQueueOffset(message.getQueueOffset());
        return result;
    }

    private void enforceWriteGates(DataSource config, String expectedConfirmation, String confirmation,
                                   String productionConfirmation) {
        enforceAllowWrite(config);
        if (!expectedConfirmation.equals(confirmation)) {
            throw new BusinessException(400, "RocketMQ confirmation must equal '" + expectedConfirmation + "'");
        }
        if (isProduction(config) && !PROD_CONFIRMATION.equals(productionConfirmation)) {
            throw new BusinessException(400, "RocketMQ PROD confirmation must equal '" + PROD_CONFIRMATION + "'");
        }
    }

    private void enforceAllowWrite(DataSource config) {
        if (!properties(config).path("allowWrite").asBoolean(false)) {
            throw new BusinessException(403,
                    "RocketMQ writes are disabled; set allowWrite=true in connection properties");
        }
    }

    private JsonNode properties(DataSource config) {
        if (config.getProperties() == null || config.getProperties().isBlank()) {
            return objectMapper.createObjectNode();
        }
        try {
            JsonNode parsed = objectMapper.readTree(config.getProperties());
            if (!parsed.isObject()) {
                throw new BusinessException("RocketMQ properties must be a JSON object");
            }
            return parsed;
        } catch (BusinessException e) {
            throw e;
        } catch (Exception e) {
            throw new BusinessException("RocketMQ properties must be valid JSON", e);
        }
    }

    private Set<String> masterBrokerAddresses(DefaultMQAdminExt admin) throws Exception {
        ClusterInfo cluster = admin.examineBrokerClusterInfo();
        Set<String> addresses = new HashSet<>();
        if (cluster != null && cluster.getBrokerAddrTable() != null) {
            for (BrokerData broker : cluster.getBrokerAddrTable().values()) {
                if (broker.getBrokerAddrs() != null && broker.getBrokerAddrs().get(0L) != null) {
                    addresses.add(broker.getBrokerAddrs().get(0L));
                }
            }
        }
        return addresses;
    }

    private Set<String> nameServerAddresses(DataSource config) {
        RocketMqConnectionManager.ClientSettings settings = connectionManager.settings(config);
        Set<String> values = new HashSet<>();
        for (String address : settings.nameServers().split("[;,]")) {
            if (!address.isBlank()) {
                values.add(address.trim());
            }
        }
        return values;
    }

    private void applyUserProperties(Message message, Map<String, String> properties) {
        if (properties == null) {
            return;
        }
        properties.forEach((key, value) -> {
            String upperKey = key.toUpperCase(Locale.ROOT);
            if (hasText(key) && value != null && !RESERVED_PROPERTIES.contains(key) && !RESERVED_PROPERTIES.contains(upperKey)) {
                message.putUserProperty(key, value);
            }
        });
    }

    private Map<String, String> copyVisibleProperties(Map<String, String> properties) {
        if (properties == null || properties.isEmpty()) {
            return Map.of();
        }
        Map<String, String> result = new LinkedHashMap<>();
        properties.forEach((key, value) -> {
            if (!isSecretKey(key)) {
                result.put(key, value);
            }
        });
        return result;
    }

    private boolean isSecretKey(String key) {
        String normalized = key == null ? "" : key.replaceAll("[^A-Za-z0-9]", "").toLowerCase(Locale.ROOT);
        return normalized.contains("password") || normalized.contains("secret") || normalized.contains("token")
                || normalized.contains("credential") || normalized.contains("authorization") || normalized.contains("accesskey");
    }

    private EncodedPayload encodePayload(byte[] body) {
        byte[] safe = body == null ? new byte[0] : body;
        try {
            CharBuffer decoded = StandardCharsets.UTF_8.newDecoder()
                    .onMalformedInput(CodingErrorAction.REPORT)
                    .onUnmappableCharacter(CodingErrorAction.REPORT)
                    .decode(ByteBuffer.wrap(safe));
            return new EncodedPayload("UTF8", decoded.toString());
        } catch (CharacterCodingException e) {
            return new EncodedPayload("BASE64", Base64.getEncoder().encodeToString(safe));
        }
    }

    private boolean isProduction(DataSource config) {
        return config.getEnvironment() != null && "PROD".equalsIgnoreCase(config.getEnvironment().trim());
    }

    private boolean hasText(String value) {
        return value != null && !value.isBlank();
    }

    private BusinessException operationFailure(String action, Exception cause) {
        return new BusinessException("RocketMQ failed to " + action + ": " + cause.getClass().getSimpleName(), cause);
    }

    private record EncodedPayload(String encoding, String payload) {
    }
}
