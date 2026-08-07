package com.magicsqlai.service.tool;

import com.fasterxml.jackson.core.JsonProcessingException;
import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.node.ArrayNode;
import com.fasterxml.jackson.databind.node.ObjectNode;
import com.magicsqlai.common.BusinessException;
import com.magicsqlai.dto.agent.AiToolDefinition;
import lombok.extern.slf4j.Slf4j;
import org.springframework.stereotype.Component;

import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Optional;

/**
 * Agent 工具注册表（协议无关）。
 *
 * <p>职责边界：
 * <ul>
 *   <li>启动时校验工具名唯一，重复即快速失败；</li>
 *   <li>对外暴露给 Gateway 的 {@link AiToolDefinition} 列表；</li>
 *   <li>统一处理未注册工具、取消前置检查、参数异常与底层异常脱敏；</li>
 *   <li>统一做结果序列化与裁剪，工具实现不用各自处理上限。</li>
 * </ul>
 *
 * <p>不负责：并发调度、循环检测、轮数控制——那些属于 Runtime（阶段 C）。
 */
@Slf4j
@Component
public class AiToolRegistry {

    private final Map<String, AiTool> tools = new LinkedHashMap<>();
    private final ObjectMapper objectMapper = new ObjectMapper();

    public AiToolRegistry(List<AiTool> toolBeans) {
        if (toolBeans != null) {
            for (AiTool tool : toolBeans) {
                AiToolDefinition definition = tool.definition();
                if (definition == null || definition.name() == null || definition.name().isBlank()) {
                    throw new IllegalStateException("AI 工具缺少名称: " + tool.getClass().getName());
                }
                AiTool existing = tools.putIfAbsent(definition.name(), tool);
                if (existing != null) {
                    throw new IllegalStateException("AI 工具名称重复: " + definition.name()
                            + "（" + existing.getClass().getName() + " / " + tool.getClass().getName() + "）");
                }
            }
        }
        log.info("AI Agent 工具注册完成，共 {} 个: {}", tools.size(), tools.keySet());
    }

    /**
     * 所有工具定义（顺序稳定，便于 prompt 缓存）。
     */
    public List<AiToolDefinition> definitions() {
        List<AiToolDefinition> list = new ArrayList<>(tools.size());
        for (AiTool tool : tools.values()) {
            list.add(tool.definition());
        }
        return List.copyOf(list);
    }

    /**
     * 按名称查找定义。
     */
    public Optional<AiToolDefinition> definition(String name) {
        AiTool tool = name == null ? null : tools.get(name);
        return Optional.ofNullable(tool).map(AiTool::definition);
    }

    /**
     * 工具是否已注册。
     */
    public boolean contains(String name) {
        return name != null && tools.containsKey(name);
    }

    /**
     * 已注册工具数量。
     */
    public int size() {
        return tools.size();
    }

    /**
     * 执行工具。永不抛业务异常，所有失败都以 {@link AiToolResult#error} 返回，便于回传模型。
     */
    public AiToolResult invoke(String name, AiToolContext context, JsonNode arguments) {
        AiTool tool = name == null ? null : tools.get(name);
        if (tool == null) {
            return AiToolResult.error(AiToolErrorCode.TOOL_NOT_FOUND, "工具不存在: " + name);
        }
        // 取消前置检查：已取消的 run 不启动新工具
        if (context != null && context.cancelled()) {
            return AiToolResult.error(AiToolErrorCode.RUN_CANCELLED, "run 已取消，未启动工具 " + name);
        }
        AiToolDefinition definition = tool.definition();
        try {
            AiToolResult result = tool.execute(context, arguments);
            if (result == null) {
                return AiToolResult.error(AiToolErrorCode.TOOL_EXECUTION_FAILED, "工具未返回结果: " + name);
            }
            return trim(result, definition.maxResultChars());
        } catch (AiToolArgumentException e) {
            return AiToolResult.error(AiToolErrorCode.TOOL_ARGUMENT_INVALID, e.getMessage());
        } catch (BusinessException e) {
            log.warn("AI 工具业务失败: tool={} reason={}", name, AiToolSanitizer.sanitize(e.getMessage()));
            return AiToolResult.error(AiToolErrorCode.TOOL_EXECUTION_FAILED,
                    AiToolSanitizer.sanitize(e.getMessage()));
        } catch (Exception e) {
            // 只记录类型和脱敏消息，不打完整堆栈里的连接串
            log.warn("AI 工具执行异常: tool={} type={} reason={}", name, e.getClass().getSimpleName(),
                    AiToolSanitizer.sanitize(e.getMessage()));
            return AiToolResult.error(AiToolErrorCode.TOOL_EXECUTION_FAILED,
                    AiToolSanitizer.sanitize(e.getMessage()));
        }
    }

    /**
     * 把结果投影成模型可读文本。原始 data 不变；这里只做递归脱敏与合法 JSON 结构裁剪。
     */
    public String renderForModel(AiToolResult result) {
        return renderForModel(result, AiToolDefinition.DEFAULT_MAX_RESULT_CHARS);
    }

    public String renderForModel(AiToolResult result, int maxChars) {
        if (result == null) {
            return "{\"ok\":false,\"errorCode\":\"" + AiToolErrorCode.TOOL_EXECUTION_FAILED + "\"}";
        }
        int limit = Math.max(500, maxChars);
        if (!result.ok()) {
            ObjectNode failed = objectMapper.createObjectNode();
            failed.put("ok", false);
            failed.put("errorCode", result.errorCode());
            failed.put("errorMessage", AiToolSanitizer.sanitize(result.errorMessage()));
            return writeJson(failed);
        }

        JsonNode sanitizedData = sanitizeNode(objectMapper.valueToTree(
                result.data() == null ? Map.of() : result.data()), null, 0);
        String summary = AiToolSanitizer.sanitizeText(result.summary(), 500);
        ObjectNode payload = modelPayload(result, sanitizedData, summary, result.truncated());
        String json = writeJson(payload);
        if (json.length() <= limit) {
            return json;
        }

        int collectionLimit = 64;
        int stringLimit = 512;
        int depthLimit = 8;
        while (collectionLimit >= 1) {
            JsonNode projected = projectNode(sanitizedData, collectionLimit, stringLimit, depthLimit);
            payload = modelPayload(result, projected, summary, true);
            json = writeJson(payload);
            if (json.length() <= limit) {
                return json;
            }
            collectionLimit /= 2;
            stringLimit = Math.max(64, stringLimit / 2);
            depthLimit = Math.max(3, depthLimit - 1);
        }

        ObjectNode minimal = objectMapper.createObjectNode();
        minimal.put("ok", true);
        minimal.set("data", objectMapper.createObjectNode().put("truncated", true));
        minimal.put("truncated", true);
        minimal.put("truncationNotice", "结果过大已做结构化裁剪，请缩小查询范围");
        return writeJson(minimal);
    }

    private ObjectNode modelPayload(AiToolResult result, JsonNode data, String summary, boolean truncated) {
        ObjectNode payload = objectMapper.createObjectNode();
        payload.put("ok", true);
        payload.set("data", data);
        if (summary != null) {
            payload.put("summary", summary);
        }
        payload.put("truncated", truncated);
        if (truncated) {
            payload.put("originalChars", result.originalChars());
            payload.put("returnedChars", result.returnedChars());
            payload.put("truncationNotice", "结果过大已做结构化裁剪，请基于已返回部分作答或缩小查询范围");
        }
        return payload;
    }

    private JsonNode sanitizeNode(JsonNode node, String fieldName, int depth) {
        if (node == null || node.isNull()) {
            return objectMapper.getNodeFactory().nullNode();
        }
        if (fieldName != null && AiToolSanitizer.isSensitiveName(fieldName)) {
            return objectMapper.getNodeFactory().textNode("***");
        }
        if (node.isTextual()) {
            return objectMapper.getNodeFactory().textNode(AiToolSanitizer.sanitizeText(node.asText(), 20_000));
        }
        if (depth >= 16) {
            return objectMapper.getNodeFactory().textNode("[层级过深，已裁剪]");
        }
        if (node.isObject()) {
            ObjectNode copy = objectMapper.createObjectNode();
            node.fields().forEachRemaining(entry ->
                    copy.set(entry.getKey(), sanitizeNode(entry.getValue(), entry.getKey(), depth + 1)));
            return copy;
        }
        if (node.isArray()) {
            ArrayNode copy = objectMapper.createArrayNode();
            node.forEach(item -> copy.add(sanitizeNode(item, fieldName, depth + 1)));
            return copy;
        }
        return node.deepCopy();
    }

    private JsonNode projectNode(JsonNode node, int collectionLimit, int stringLimit, int depthLeft) {
        if (node == null || node.isNull()) {
            return objectMapper.getNodeFactory().nullNode();
        }
        if (node.isTextual()) {
            String value = node.asText();
            return objectMapper.getNodeFactory().textNode(
                    value.length() > stringLimit ? value.substring(0, stringLimit) + "..." : value);
        }
        if (depthLeft <= 0) {
            return objectMapper.getNodeFactory().textNode("[层级已裁剪]");
        }
        if (node.isArray()) {
            ArrayNode projected = objectMapper.createArrayNode();
            int count = 0;
            for (JsonNode item : node) {
                if (count++ >= collectionLimit) {
                    break;
                }
                projected.add(projectNode(item, collectionLimit, stringLimit, depthLeft - 1));
            }
            return projected;
        }
        if (node.isObject()) {
            ObjectNode projected = objectMapper.createObjectNode();
            int[] count = {0};
            node.fields().forEachRemaining(entry -> {
                if (count[0]++ < collectionLimit) {
                    projected.set(entry.getKey(),
                            projectNode(entry.getValue(), collectionLimit, stringLimit, depthLeft - 1));
                }
            });
            return projected;
        }
        return node.deepCopy();
    }

    /**
     * 仅统计原始序列化长度；结构化 data 保持原样，模型投影与 artifact 各自独立限量。
     */
    private AiToolResult trim(AiToolResult result, int maxResultChars) {
        if (!result.ok()) {
            return result;
        }
        String json = writeJson(result.data() == null ? Map.of() : result.data());
        int original = json.length();
        return result.withTruncation(result.truncated(), original, original);
    }

    private String writeJson(Object value) {
        try {
            return objectMapper.writeValueAsString(value);
        } catch (JsonProcessingException e) {
            log.warn("AI 工具结果序列化失败: {}", e.getMessage());
            return "{\"ok\":false,\"errorCode\":\"" + AiToolErrorCode.TOOL_EXECUTION_FAILED
                    + "\",\"errorMessage\":\"结果序列化失败\"}";
        }
    }
}
