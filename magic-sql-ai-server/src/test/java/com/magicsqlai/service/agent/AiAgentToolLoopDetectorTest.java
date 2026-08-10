package com.magicsqlai.service.agent;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import org.junit.jupiter.api.Test;

import static org.assertj.core.api.Assertions.assertThat;

/**
 * 工具重复调用检测（开发指导 §9.5）：同名 + 语义等价参数达到阈值即判定死循环。
 */
class AiAgentToolLoopDetectorTest {

    private static final ObjectMapper MAPPER = new ObjectMapper();

    private static JsonNode json(String raw) {
        try {
            return MAPPER.readTree(raw);
        } catch (Exception e) {
            throw new IllegalStateException(e);
        }
    }

    @Test
    void repeatUnderThresholdIsAllowed() {
        AiAgentToolLoopDetector detector = new AiAgentToolLoopDetector(3);

        assertThat(detector.record("listTables", json("{\"limit\":10}"))).isFalse();
        assertThat(detector.record("listTables", json("{\"limit\":10}"))).isFalse();
        assertThat(detector.record("listTables", json("{\"limit\":10}"))).isTrue();
    }

    @Test
    void argumentKeyOrderDoesNotBypassDetection() {
        AiAgentToolLoopDetector detector = new AiAgentToolLoopDetector(2);

        assertThat(detector.record("listTables", json("{\"limit\":10,\"namePattern\":\"ord\"}"))).isFalse();
        // 模型换个 key 顺序重发同一请求，规范化 JSON 后哈希一致，不能绕过
        assertThat(detector.record("listTables", json("{\"namePattern\":\"ord\",\"limit\":10}"))).isTrue();
    }

    @Test
    void arrayOrderIsSemanticAndNotNormalizedAway() {
        AiAgentToolLoopDetector detector = new AiAgentToolLoopDetector(2);

        assertThat(detector.record("t", json("{\"cols\":[\"a\",\"b\"]}"))).isFalse();
        // 数组顺序有语义，[b,a] 与 [a,b] 是不同请求
        assertThat(detector.record("t", json("{\"cols\":[\"b\",\"a\"]}"))).isFalse();
        assertThat(detector.record("t", json("{\"cols\":[\"a\",\"b\"]}"))).isTrue();
    }

    @Test
    void differentToolNamesAreCountedSeparately() {
        AiAgentToolLoopDetector detector = new AiAgentToolLoopDetector(2);

        assertThat(detector.record("listTables", json("{}"))).isFalse();
        assertThat(detector.record("describeTable", json("{}"))).isFalse();
        assertThat(detector.record("listTables", json("{}"))).isTrue();
    }

    @Test
    void nullAndEmptyArgumentsAreStableKeys() {
        AiAgentToolLoopDetector detector = new AiAgentToolLoopDetector(2);

        assertThat(detector.record("listTables", null)).isFalse();
        assertThat(detector.record("listTables", MAPPER.nullNode())).isTrue();
    }

    @Test
    void nestedObjectKeyOrderIsAlsoNormalized() {
        AiAgentToolLoopDetector detector = new AiAgentToolLoopDetector(2);

        assertThat(detector.record("t", json("{\"f\":{\"x\":1,\"y\":2}}"))).isFalse();
        assertThat(detector.record("t", json("{\"f\":{\"y\":2,\"x\":1}}"))).isTrue();
    }

    @Test
    void stringAndNumberArgumentsAreNotConfused() {
        AiAgentToolLoopDetector detector = new AiAgentToolLoopDetector(2);

        assertThat(detector.record("t", json("{\"v\":1}"))).isFalse();
        // "1" 与 1 是不同参数，规范化时字符串带引号
        assertThat(detector.record("t", json("{\"v\":\"1\"}"))).isFalse();
    }

    @Test
    void historyIsBoundedSoLongRunsDoNotGrowUnbounded() {
        AiAgentToolLoopDetector detector = new AiAgentToolLoopDetector(2);

        assertThat(detector.record("t", json("{\"i\":0}"))).isFalse();
        // 灌入远超历史容量的不同调用，最早那条会被淘汰并归零计数
        for (int i = 1; i <= 200; i++) {
            assertThat(detector.record("t", json("{\"i\":" + i + "}"))).isFalse();
        }
        assertThat(detector.record("t", json("{\"i\":0}"))).isFalse();
    }

    @Test
    void thresholdBelowTwoIsClampedSoFirstCallNeverTrips() {
        AiAgentToolLoopDetector detector = new AiAgentToolLoopDetector(0);

        assertThat(detector.record("t", json("{}"))).isFalse();
    }

    @Test
    void canonicalJsonIsOrderIndependentForObjectsOnly() {
        assertThat(AiAgentToolLoopDetector.canonicalJson(json("{\"b\":1,\"a\":2}")))
                .isEqualTo(AiAgentToolLoopDetector.canonicalJson(json("{\"a\":2,\"b\":1}")));
        assertThat(AiAgentToolLoopDetector.canonicalJson(json("[1,2]")))
                .isNotEqualTo(AiAgentToolLoopDetector.canonicalJson(json("[2,1]")));
    }
}
