package com.magicsqlai.kafka.service;

import com.magicsqlai.common.BusinessException;
import com.magicsqlai.entity.DataSource;
import com.magicsqlai.kafka.config.KafkaConnectionManager;
import com.magicsqlai.kafka.dto.KafkaCreateTopicRequest;
import com.magicsqlai.service.DataSourcePasswordCrypto;
import com.magicsqlai.service.DataSourceService;
import org.apache.kafka.clients.admin.AdminClient;
import org.apache.kafka.clients.admin.DescribeClusterResult;
import org.apache.kafka.common.KafkaFuture;
import org.apache.kafka.common.Node;
import org.junit.jupiter.api.Test;

import java.util.List;

import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.*;

/**
 * 针对 KafkaServiceImpl 中可独立测试的纯逻辑辅助方法的单元测试。
 * 不依赖真实 Kafka 连接。
 */
class KafkaServiceImplUnitTest {

    // ─── parseAutoOffsetReset ────────────────────────────────────────────────

    @Test
    void parseAutoOffsetReset_null_returnsLatest() {
        assertEquals("latest", KafkaServiceImpl.parseAutoOffsetReset(null));
    }

    @Test
    void parseAutoOffsetReset_blank_returnsLatest() {
        assertEquals("latest", KafkaServiceImpl.parseAutoOffsetReset(""));
        assertEquals("latest", KafkaServiceImpl.parseAutoOffsetReset("   "));
    }

    @Test
    void parseAutoOffsetReset_latest_caseInsensitive() {
        assertEquals("latest", KafkaServiceImpl.parseAutoOffsetReset("latest"));
        assertEquals("latest", KafkaServiceImpl.parseAutoOffsetReset("LATEST"));
        assertEquals("latest", KafkaServiceImpl.parseAutoOffsetReset("Latest"));
    }

    @Test
    void parseAutoOffsetReset_earliest_caseInsensitive() {
        assertEquals("earliest", KafkaServiceImpl.parseAutoOffsetReset("earliest"));
        assertEquals("earliest", KafkaServiceImpl.parseAutoOffsetReset("EARLIEST"));
    }

    @Test
    void parseAutoOffsetReset_timestamp_returnsEarliest() {
        // subscribe 模式无法 seek，timestamp 退化为 earliest
        assertEquals("earliest", KafkaServiceImpl.parseAutoOffsetReset("timestamp:1620000000000"));
        assertEquals("earliest", KafkaServiceImpl.parseAutoOffsetReset("TIMESTAMP:1620000000000"));
    }

    @Test
    void parseAutoOffsetReset_invalid_throwsBusinessException() {
        assertThrows(BusinessException.class, () -> KafkaServiceImpl.parseAutoOffsetReset("invalid"));
        assertThrows(BusinessException.class, () -> KafkaServiceImpl.parseAutoOffsetReset("middle"));
    }

    // ─── parseTimestampValue ─────────────────────────────────────────────────

    @Test
    void parseTimestampValue_valid() {
        assertEquals(1620000000000L, KafkaServiceImpl.parseTimestampValue("timestamp:1620000000000"));
        assertEquals(0L, KafkaServiceImpl.parseTimestampValue("timestamp:0"));
    }

    @Test
    void parseTimestampValue_withWhitespace() {
        assertEquals(1620000000000L, KafkaServiceImpl.parseTimestampValue("timestamp: 1620000000000 "));
    }

    @Test
    void parseTimestampValue_null_throwsBusinessException() {
        assertThrows(BusinessException.class, () -> KafkaServiceImpl.parseTimestampValue(null));
    }

    @Test
    void parseTimestampValue_wrongPrefix_throwsBusinessException() {
        assertThrows(BusinessException.class, () -> KafkaServiceImpl.parseTimestampValue("latest"));
        assertThrows(BusinessException.class, () -> KafkaServiceImpl.parseTimestampValue("earliest"));
    }

    @Test
    void parseTimestampValue_nonNumeric_throwsBusinessException() {
        assertThrows(BusinessException.class, () -> KafkaServiceImpl.parseTimestampValue("timestamp:abc"));
    }

    // ─── clampConsumeLimit ───────────────────────────────────────────────────

    @Test
    void clampConsumeLimit_null_returnsDefault500() {
        assertEquals(500, KafkaServiceImpl.clampConsumeLimit(null));
    }

    @Test
    void clampConsumeLimit_normalValue() {
        assertEquals(100, KafkaServiceImpl.clampConsumeLimit(100));
        assertEquals(1, KafkaServiceImpl.clampConsumeLimit(1));
        assertEquals(5000, KafkaServiceImpl.clampConsumeLimit(5000));
    }

    @Test
    void clampConsumeLimit_exceedsMax_clampedTo5000() {
        assertEquals(5000, KafkaServiceImpl.clampConsumeLimit(5001));
        assertEquals(5000, KafkaServiceImpl.clampConsumeLimit(99999));
    }

    @Test
    void clampConsumeLimit_zeroOrNegative_clampedTo1() {
        assertEquals(1, KafkaServiceImpl.clampConsumeLimit(0));
        assertEquals(1, KafkaServiceImpl.clampConsumeLimit(-5));
    }

    // ─── isInTimeRange ───────────────────────────────────────────────────────

    @Test
    void isInTimeRange_nullEndTimestamp_alwaysTrue() {
        assertTrue(KafkaServiceImpl.isInTimeRange(0L, null));
        assertTrue(KafkaServiceImpl.isInTimeRange(Long.MAX_VALUE, null));
    }

    @Test
    void isInTimeRange_withinRange_true() {
        assertTrue(KafkaServiceImpl.isInTimeRange(1000L, 2000L));
        assertTrue(KafkaServiceImpl.isInTimeRange(2000L, 2000L)); // 等于边界时包含
    }

    @Test
    void isInTimeRange_beyondRange_false() {
        assertFalse(KafkaServiceImpl.isInTimeRange(2001L, 2000L));
        assertFalse(KafkaServiceImpl.isInTimeRange(Long.MAX_VALUE, 0L));
    }

    @Test
    void nextTimestampExclusive_preservesInclusiveEndBoundary() {
        assertEquals(2001L, KafkaServiceImpl.nextTimestampExclusive(2000L));
        assertEquals(Long.MAX_VALUE, KafkaServiceImpl.nextTimestampExclusive(Long.MAX_VALUE));
    }

    @Test
    void createTopic_rejectsReplicationFactorAboveBrokerCountBeforeCreate() throws Exception {
        KafkaConnectionManager connectionManager = mock(KafkaConnectionManager.class);
        DataSourceService dataSourceService = mock(DataSourceService.class);
        DataSourcePasswordCrypto passwordCrypto = mock(DataSourcePasswordCrypto.class);
        AdminClient admin = mock(AdminClient.class);
        DescribeClusterResult cluster = mock(DescribeClusterResult.class);
        DataSource config = new DataSource();
        config.setId(9L);
        when(dataSourceService.getById(9L)).thenReturn(config);
        when(connectionManager.createAdminClient(config)).thenReturn(admin);
        when(admin.describeCluster()).thenReturn(cluster);
        when(cluster.nodes()).thenReturn(KafkaFuture.completedFuture(List.of(
                new Node(1, "broker-a", 9092),
                new Node(2, "broker-b", 9092)
        )));
        KafkaServiceImpl service = new KafkaServiceImpl(connectionManager, dataSourceService, passwordCrypto);
        KafkaCreateTopicRequest request = new KafkaCreateTopicRequest();
        request.setDataSourceId(9L);
        request.setTopicName("orders");
        request.setPartitions(3);
        request.setReplicationFactor((short) 3);

        BusinessException error = assertThrows(BusinessException.class, () -> service.createTopic(request));

        assertEquals("副本数不能超过 broker 数量（当前 2 个）", error.getMessage());
        verify(admin, never()).createTopics(any());
        verify(admin).close();
    }
}
