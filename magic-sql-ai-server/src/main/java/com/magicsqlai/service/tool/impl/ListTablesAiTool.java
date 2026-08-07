package com.magicsqlai.service.tool.impl;

import com.fasterxml.jackson.databind.JsonNode;
import com.magicsqlai.dto.agent.AiToolDefinition;
import com.magicsqlai.service.MetadataService;
import com.magicsqlai.service.tool.AiTool;
import com.magicsqlai.service.tool.AiToolArguments;
import com.magicsqlai.service.tool.AiToolContext;
import com.magicsqlai.service.tool.AiToolResult;
import lombok.RequiredArgsConstructor;
import org.springframework.stereotype.Component;

import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;

/**
 * 只读工具：列出当前数据源/库下的表名。
 *
 * <p>连接信息只来自 {@link AiToolContext} 快照，模型传入的 dataSourceId 一律忽略。
 */
@Component
@RequiredArgsConstructor
public class ListTablesAiTool implements AiTool {

    /** 工具名。 */
    public static final String NAME = "metadata.tables";
    /** 默认返回表数上限。 */
    private static final int DEFAULT_LIMIT = 200;
    /** 硬上限。 */
    private static final int MAX_LIMIT = 500;

    private final MetadataService metadataService;

    @Override
    public AiToolDefinition definition() {
        Map<String, Object> properties = new LinkedHashMap<>();
        properties.put("namePattern", Map.of(
                "type", "string",
                "description", "表名过滤片段，大小写不敏感的包含匹配；留空返回全部"));
        properties.put("limit", Map.of(
                "type", "integer",
                "description", "最多返回多少个表名，默认 " + DEFAULT_LIMIT + "，上限 " + MAX_LIMIT,
                "minimum", 1,
                "maximum", MAX_LIMIT));
        Map<String, Object> schema = new LinkedHashMap<>();
        schema.put("type", "object");
        schema.put("properties", properties);
        schema.put("required", List.of());
        return AiToolDefinition.readOnly(NAME,
                "列出当前数据源与数据库下的表名，可按名称片段过滤。不需要也不接受 dataSourceId 参数。",
                schema, true);
    }

    @Override
    public AiToolResult execute(AiToolContext context, JsonNode arguments) throws Exception {
        Long dataSourceId = AiToolContexts.requireDataSourceId(context);
        String namePattern = AiToolArguments.optionalString(arguments, "namePattern", null);
        int limit = AiToolArguments.optionalInt(arguments, "limit", DEFAULT_LIMIT, 1, MAX_LIMIT);
        AiToolContexts.rejectConnectionOverride(arguments);

        List<String> tables = metadataService.getTables(dataSourceId,
                context.databaseName(), context.schemaName());
        if (tables == null) {
            tables = List.of();
        }
        List<String> matched = new ArrayList<>();
        String needle = namePattern == null ? null : namePattern.toLowerCase(Locale.ROOT);
        for (String table : tables) {
            if (table == null) {
                continue;
            }
            if (needle == null || table.toLowerCase(Locale.ROOT).contains(needle)) {
                matched.add(table);
            }
        }
        int total = matched.size();
        boolean truncated = total > limit;
        List<String> returned = truncated ? matched.subList(0, limit) : matched;

        Map<String, Object> data = new LinkedHashMap<>();
        data.put("tables", List.copyOf(returned));
        data.put("count", returned.size());
        data.put("matchedTotal", total);
        data.put("truncated", truncated);
        if (context.databaseName() != null) {
            data.put("databaseName", context.databaseName());
        }
        if (context.schemaName() != null) {
            data.put("schemaName", context.schemaName());
        }
        String summary = truncated
                ? "匹配 " + total + " 个表，已返回前 " + returned.size() + " 个"
                : "匹配 " + total + " 个表";
        return AiToolResult.ok(data, summary).withTruncation(truncated, 0, 0);
    }
}
