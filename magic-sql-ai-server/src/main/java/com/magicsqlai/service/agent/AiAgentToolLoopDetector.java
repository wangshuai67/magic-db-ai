package com.magicsqlai.service.agent;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.node.ArrayNode;
import com.fasterxml.jackson.databind.node.ObjectNode;

import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.TreeMap;

/**
 * 工具调用死循环检测（开发指导 §7.3）。
 *
 * <p>签名 = sha256(toolName + canonicalJson(arguments))。参数做 key 排序规范化，
 * 因此模型换一下 JSON 字段顺序绕不过检测。
 *
 * <p>历史是有界的：只保留最近 {@code historyLimit} 个签名，避免长 run 内存无界增长。
 */
public class AiAgentToolLoopDetector {

    private static final int DEFAULT_HISTORY_LIMIT = 64;

    private final int threshold;
    private final int historyLimit;
    private final List<String> history = new ArrayList<>();
    private final Map<String, Integer> counts = new HashMap<>();

    public AiAgentToolLoopDetector(int threshold) {
        this(threshold, DEFAULT_HISTORY_LIMIT);
    }

    public AiAgentToolLoopDetector(int threshold, int historyLimit) {
        this.threshold = Math.max(2, threshold);
        this.historyLimit = Math.max(this.threshold, historyLimit);
    }

    /**
     * 记录一次工具调用。
     *
     * @return true 表示该调用已达到重复阈值，应判定为死循环
     */
    public boolean record(String toolName, JsonNode arguments) {
        String signature = signature(toolName, arguments);
        history.add(signature);
        int count = counts.merge(signature, 1, Integer::sum);
        if (history.size() > historyLimit) {
            String evicted = history.remove(0);
            counts.compute(evicted, (k, v) -> (v == null || v <= 1) ? null : v - 1);
        }
        return count >= threshold;
    }

    public int countOf(String toolName, JsonNode arguments) {
        return counts.getOrDefault(signature(toolName, arguments), 0);
    }

    public String signature(String toolName, JsonNode arguments) {
        String canonical = (toolName == null ? "" : toolName) + ":" + canonicalJson(arguments);
        return sha256(canonical);
    }

    /**
     * 规范化 JSON：对象 key 升序，数组保持顺序，其余按文本形式输出。
     */
    static String canonicalJson(JsonNode node) {
        if (node == null || node.isNull() || node.isMissingNode()) {
            return "null";
        }
        if (node instanceof ObjectNode objectNode) {
            Map<String, JsonNode> sorted = new TreeMap<>();
            objectNode.fields().forEachRemaining(entry -> sorted.put(entry.getKey(), entry.getValue()));
            StringBuilder sb = new StringBuilder("{");
            boolean first = true;
            for (Map.Entry<String, JsonNode> entry : sorted.entrySet()) {
                if (!first) {
                    sb.append(',');
                }
                first = false;
                sb.append('"').append(entry.getKey()).append("\":").append(canonicalJson(entry.getValue()));
            }
            return sb.append('}').toString();
        }
        if (node instanceof ArrayNode arrayNode) {
            StringBuilder sb = new StringBuilder("[");
            for (int i = 0; i < arrayNode.size(); i++) {
                if (i > 0) {
                    sb.append(',');
                }
                sb.append(canonicalJson(arrayNode.get(i)));
            }
            return sb.append(']').toString();
        }
        return node.isTextual() ? "\"" + node.asText() + "\"" : node.asText();
    }

    private static String sha256(String raw) {
        try {
            MessageDigest digest = MessageDigest.getInstance("SHA-256");
            byte[] bytes = digest.digest(raw.getBytes(StandardCharsets.UTF_8));
            StringBuilder sb = new StringBuilder(bytes.length * 2);
            for (byte b : bytes) {
                sb.append(Character.forDigit((b >> 4) & 0xF, 16));
                sb.append(Character.forDigit(b & 0xF, 16));
            }
            return sb.toString();
        } catch (NoSuchAlgorithmException e) {
            // SHA-256 是 JDK 必备算法，走不到这里；退化成原文哈希只影响检测精度不影响正确性
            return Integer.toHexString(raw.hashCode());
        }
    }
}
