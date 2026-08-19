package com.magicsqlai.kafka.config;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.magicsqlai.entity.DataSource;
import org.apache.kafka.clients.CommonClientConfigs;
import org.apache.kafka.clients.admin.AdminClient;
import org.apache.kafka.clients.consumer.ConsumerConfig;
import org.apache.kafka.clients.consumer.KafkaConsumer;
import org.apache.kafka.clients.producer.KafkaProducer;
import org.apache.kafka.clients.producer.ProducerConfig;
import org.apache.kafka.common.config.SaslConfigs;
import org.apache.kafka.common.config.SslConfigs;
import org.apache.kafka.common.serialization.StringDeserializer;
import org.apache.kafka.common.serialization.StringSerializer;
import org.springframework.stereotype.Component;

import java.time.Duration;
import java.util.Properties;
import java.util.UUID;

@Component
public class KafkaConnectionManager {

    private final ObjectMapper objectMapper = new ObjectMapper();

    public AdminClient createAdminClient(DataSource config) {
        return AdminClient.create(baseProperties(config));
    }

    public KafkaProducer<String, String> createProducer(DataSource config) {
        Properties props = baseProperties(config);
        props.put(ProducerConfig.KEY_SERIALIZER_CLASS_CONFIG, StringSerializer.class.getName());
        props.put(ProducerConfig.VALUE_SERIALIZER_CLASS_CONFIG, StringSerializer.class.getName());
        props.put(ProducerConfig.ACKS_CONFIG, stringProp(config, "acks", "all"));
        return new KafkaProducer<>(props);
    }

    public KafkaConsumer<String, String> createReadOnlyConsumer(DataSource config) {
        return createConsumer(config, "magic-kafka-browser-" + UUID.randomUUID(), "latest");
    }

    /**
     * 创建带指定 groupId 和 auto.offset.reset 策略的 Consumer。
     * 供 messages/topicDetail/consumerGroupOffsets 以及实时消费 SSE 端点使用。
     */
    public KafkaConsumer<String, String> createConsumer(DataSource config, String groupId, String autoOffsetReset) {
        Properties props = baseProperties(config);
        props.put(ConsumerConfig.KEY_DESERIALIZER_CLASS_CONFIG, StringDeserializer.class.getName());
        props.put(ConsumerConfig.VALUE_DESERIALIZER_CLASS_CONFIG, StringDeserializer.class.getName());
        props.put(ConsumerConfig.GROUP_ID_CONFIG, groupId);
        props.put(ConsumerConfig.ENABLE_AUTO_COMMIT_CONFIG, "false");
        props.put(ConsumerConfig.AUTO_OFFSET_RESET_CONFIG, autoOffsetReset);
        return new KafkaConsumer<>(props);
    }

    /**
     * Kafka 客户端均由调用方按请求创建并通过 try-with-resources 关闭，当前没有共享缓存。
     * 保留统一的幂等清理入口，避免数据源生命周期代码依赖这一实现细节。
     */
    public void removeConnection(Long dataSourceId) {
        // no-op by design
    }

    public boolean testConnection(DataSource config) {
        try (AdminClient client = createAdminClient(config)) {
            client.describeCluster().nodes().get();
            return true;
        } catch (Exception e) {
            return false;
        }
    }

    private Properties baseProperties(DataSource config) {
        Properties props = new Properties();
        props.put(CommonClientConfigs.BOOTSTRAP_SERVERS_CONFIG, bootstrapServers(config));
        props.put(CommonClientConfigs.REQUEST_TIMEOUT_MS_CONFIG, intProp(config, "requestTimeoutMs", 10000));
        props.put(CommonClientConfigs.DEFAULT_API_TIMEOUT_MS_CONFIG, intProp(config, "apiTimeoutMs", 15000));

        String securityProtocol = stringProp(config, "securityProtocol", "");
        if (!securityProtocol.isBlank()) {
            props.put(CommonClientConfigs.SECURITY_PROTOCOL_CONFIG, securityProtocol);
        }

        String saslMechanism = stringProp(config, "saslMechanism", "");
        if (!saslMechanism.isBlank()) {
            props.put(SaslConfigs.SASL_MECHANISM, saslMechanism);
            String username = config.getUsername();
            String password = config.getPassword();
            if (username != null && !username.isBlank() && password != null && !password.isBlank()) {
                props.put(SaslConfigs.SASL_JAAS_CONFIG, jaasConfig(saslMechanism, username, password));
            }
        }

        copyIfPresent(config, props, "sslTruststoreLocation", SslConfigs.SSL_TRUSTSTORE_LOCATION_CONFIG);
        copyIfPresent(config, props, "sslTruststorePassword", SslConfigs.SSL_TRUSTSTORE_PASSWORD_CONFIG);
        copyIfPresent(config, props, "sslKeystoreLocation", SslConfigs.SSL_KEYSTORE_LOCATION_CONFIG);
        copyIfPresent(config, props, "sslKeystorePassword", SslConfigs.SSL_KEYSTORE_PASSWORD_CONFIG);
        copyIfPresent(config, props, "sslKeyPassword", SslConfigs.SSL_KEY_PASSWORD_CONFIG);

        JsonNode extra = jsonProps(config).path("clientProperties");
        if (extra.isObject()) {
            extra.fields().forEachRemaining(entry -> props.put(entry.getKey(), entry.getValue().asText("")));
        }
        return props;
    }

    private String bootstrapServers(DataSource config) {
        String fromProps = stringProp(config, "bootstrapServers", "");
        if (!fromProps.isBlank()) {
            return fromProps;
        }
        String host = config.getHost() == null || config.getHost().isBlank() ? "localhost" : config.getHost();
        Integer port = config.getPort() == null || config.getPort() <= 0 ? 9092 : config.getPort();
        return host + ":" + port;
    }

    private String jaasConfig(String mechanism, String username, String password) {
        String loginModule = "PLAIN".equalsIgnoreCase(mechanism)
                ? "org.apache.kafka.common.security.plain.PlainLoginModule"
                : "org.apache.kafka.common.security.scram.ScramLoginModule";
        return loginModule + " required username=\"" + escapeJaas(username) + "\" password=\"" + escapeJaas(password) + "\";";
    }

    private String escapeJaas(String value) {
        return value == null ? "" : value.replace("\\", "\\\\").replace("\"", "\\\"");
    }

    private void copyIfPresent(DataSource config, Properties props, String propertyName, String kafkaName) {
        String value = stringProp(config, propertyName, "");
        if (!value.isBlank()) {
            props.put(kafkaName, value);
        }
    }

    private String stringProp(DataSource config, String name, String fallback) {
        JsonNode value = jsonProps(config).path(name);
        return value.isMissingNode() || value.isNull() ? fallback : value.asText(fallback);
    }

    private int intProp(DataSource config, String name, int fallback) {
        JsonNode value = jsonProps(config).path(name);
        return value.isMissingNode() || value.isNull() ? fallback : value.asInt(fallback);
    }

    private JsonNode jsonProps(DataSource config) {
        String raw = config.getProperties();
        if (raw == null || raw.isBlank()) {
            return objectMapper.createObjectNode();
        }
        try {
            return objectMapper.readTree(raw);
        } catch (Exception ignored) {
            return objectMapper.createObjectNode();
        }
    }

    public Duration pollTimeout(DataSource config) {
        return Duration.ofMillis(intProp(config, "pollTimeoutMs", 800));
    }
}
