package com.magicsqlai.vector.service.impl;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.magicsqlai.common.BusinessException;
import com.magicsqlai.dto.DataSourceDTO;
import com.magicsqlai.entity.DataSource;
import com.magicsqlai.enums.DbTypeEnum;
import com.magicsqlai.service.NativeDataSourceResolver;
import com.magicsqlai.vector.config.QdrantConnectionManager;
import com.magicsqlai.vector.dto.VectorCollectionRequest;
import com.magicsqlai.vector.dto.VectorQueryRequest;
import com.magicsqlai.vector.service.VectorService;
import com.magicsqlai.vector.vo.VectorCollectionVO;
import com.magicsqlai.vo.NoSqlResultVO;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.stereotype.Service;

import java.net.URLEncoder;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.Iterator;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/**
 * Qdrant 接入实现（向量库第一期），走 RuntimeKind.NATIVE 旁路，裸 REST。
 * REST 语句协议与上游项目的 vector_driver 实现对齐：第一行 "METHOD /path"，下接可选 JSON body；
 * 仅输入 collection 名时自动生成默认 scroll 模板。
 */
@Slf4j
@Service
@RequiredArgsConstructor
public class QdrantVectorServiceImpl implements VectorService {

    private static final Pattern METHOD_LINE =
            Pattern.compile("^(GET|POST|PUT|DELETE|PATCH)\\s+(/\\S*)\\s*$", Pattern.CASE_INSENSITIVE);
    /** 仅 collection 名时的默认浏览模板：不取向量列（刻意取舍，见接入方案文档） */
    static final String DEFAULT_SCROLL_BODY = "{\"limit\":50,\"with_payload\":true,\"with_vector\":false}";
    private static final int MAX_ERROR_BODY_LENGTH = 500;

    private final QdrantConnectionManager connectionManager;
    private final NativeDataSourceResolver dataSourceResolver;
    private final ObjectMapper objectMapper;

    @Override
    public boolean testConnection(Long dataSourceId) {
        try {
            executeHttp(resolveSaved(dataSourceId), "GET", "/collections", null);
            return true;
        } catch (Exception e) {
            log.warn("[vector] testConnection id={} failed: {}", dataSourceId, e.getMessage());
            return false;
        }
    }

    @Override
    public boolean testConnection(DataSourceDTO dto) {
        try {
            executeHttp(dataSourceResolver.resolve(dto, DbTypeEnum.QDRANT), "GET", "/collections", null);
            return true;
        } catch (Exception e) {
            log.warn("[vector] testConnection host={} failed: {}", dto != null ? dto.getHost() : null, e.getMessage());
            return false;
        }
    }

    @Override
    public List<VectorCollectionVO> collections(Long dataSourceId) {
        String response = executeHttp(resolveSaved(dataSourceId), "GET", "/collections", null);
        try {
            JsonNode collections = objectMapper.readTree(response).path("result").path("collections");
            List<VectorCollectionVO> result = new ArrayList<>();
            if (collections.isArray()) {
                for (JsonNode item : collections) {
                    // 列表接口不含维度信息，dimension 留 null，由 collection-detail 按需补齐
                    result.add(new VectorCollectionVO(item.path("name").asText(""), null));
                }
            }
            return result;
        } catch (BusinessException e) {
            throw e;
        } catch (Exception e) {
            throw new BusinessException("解析 Qdrant collections 响应失败", e);
        }
    }

    @Override
    public VectorCollectionVO collectionDetail(VectorCollectionRequest request) {
        String collection = request.getCollection();
        String response = executeHttp(resolveSaved(request.getDataSourceId()),
                "GET", "/collections/" + encodePathSegment(collection), null);
        try {
            Integer dimension = extractDimension(objectMapper.readTree(response));
            return new VectorCollectionVO(collection, dimension);
        } catch (Exception e) {
            throw new BusinessException("解析 Qdrant collection 详情响应失败", e);
        }
    }

    @Override
    public NoSqlResultVO query(VectorQueryRequest request) {
        long start = System.currentTimeMillis();
        DataSource config = resolveSaved(request.getDataSourceId());
        final RestStatement statement;
        try {
            statement = parseRestQuery(request.getQuery());
        } catch (BusinessException e) {
            return NoSqlResultVO.error(e.getMessage());
        }
        final String response;
        try {
            response = executeHttp(config, statement.method(), statement.path(), statement.body());
        } catch (Exception e) {
            // 与 Redis/Mongo 执行接口同约定：执行失败返回 error VO 而非抛异常，前端结果面板直接展示
            return NoSqlResultVO.error("执行失败: " + e.getMessage());
        }
        long elapsed = System.currentTimeMillis() - start;
        try {
            return normalizeResponse(response, elapsed);
        } catch (Exception e) {
            return NoSqlResultVO.error("解析响应失败: " + e.getMessage());
        }
    }

    /**
     * 解析 REST 语句。第一行非空文本若是 "METHOD /path"（METHOD ∈ GET/POST/PUT/DELETE/PATCH），
     * 剩余部分作为可选 JSON body；否则整个输入视为 collection 名，生成默认 scroll 模板。
     */
    static RestStatement parseRestQuery(String raw) {
        if (raw == null || raw.isBlank()) {
            throw new BusinessException("查询语句不能为空");
        }
        String trimmed = raw.trim();
        String firstLine = trimmed;
        String remainder = "";
        int lineBreak = trimmed.indexOf('\n');
        if (lineBreak >= 0) {
            firstLine = trimmed.substring(0, lineBreak).trim();
            remainder = trimmed.substring(lineBreak + 1).trim();
        }
        Matcher matcher = METHOD_LINE.matcher(firstLine);
        if (matcher.matches()) {
            String method = matcher.group(1).toUpperCase(java.util.Locale.ROOT);
            String path = matcher.group(2);
            String body = remainder.isEmpty() ? null : remainder;
            return new RestStatement(method, path, body);
        }
        // 无方法行：整个输入按 collection 名处理
        // （含空白、或明显是裸 JSON 的输入拒绝，避免把请求体误当名字）
        if (trimmed.chars().anyMatch(Character::isWhitespace)
                || trimmed.startsWith("{") || trimmed.startsWith("[")) {
            throw new BusinessException("无法识别的 REST 语句：首行应为 \"METHOD /path\"，或仅填写 collection 名");
        }
        return new RestStatement("POST",
                "/collections/" + encodePathSegment(trimmed) + "/points/scroll", DEFAULT_SCROLL_BODY);
    }

    /**
     * collection 名拼进路径前 percent-encode（空格/斜杠/中文等）。
     * URLEncoder 是 form 语义，空格会编成 '+'，路径段需要 '%20'，故替换。
     */
    static String encodePathSegment(String segment) {
        return URLEncoder.encode(segment, StandardCharsets.UTF_8).replace("+", "%20");
    }

    /**
     * 维度提取：GET /collections/{c} → result.config.params.vectors.size。
     * vectors 可以是单向量配置对象（{"size":128,...}），也可以是命名向量 map
     * （{"default":{"size":128,...}}，取第一个值的 size）。任何一步取不到都返回 null，静默降级不报错。
     */
    static Integer extractDimension(JsonNode detailRoot) {
        if (detailRoot == null) {
            return null;
        }
        JsonNode vectors = detailRoot.path("result").path("config").path("params").path("vectors");
        if (!vectors.isObject()) {
            return null;
        }
        JsonNode size = vectors.path("size");
        if (size.isInt() || size.isLong()) {
            return size.asInt();
        }
        Iterator<JsonNode> values = vectors.elements();
        while (values.hasNext()) {
            JsonNode namedSize = values.next().path("size");
            if (namedSize.isInt() || namedSize.isLong()) {
                return namedSize.asInt();
            }
        }
        return null;
    }

    /**
     * 响应归一化为 columns + rows，直接喂给现有结果表格：
     * - result.points[]（search/scroll）→ 每行 {id, score?, ...payload 拍平}
     * - result.collections[] → name 单列
     * - 其他 JSON：result 对象拍平成单行，数组逐元素拍平成多行
     * 嵌套对象按点号路径拍平成独立列；数组元素整体 JSON 字符串化
     * （向量/数组列没有表格展示价值，字符串化比逐下标炸列简单且可控）。
     */
    static NoSqlResultVO normalizeResponse(String responseBody, long executionTime) {
        final JsonNode root;
        try {
            root = new ObjectMapper().readTree(responseBody);
        } catch (Exception e) {
            throw new BusinessException("Qdrant 响应不是合法 JSON", e);
        }
        JsonNode result = root.has("result") ? root.get("result") : root;

        List<Map<String, Object>> rows = new ArrayList<>();
        if (result.isObject() && result.path("points").isArray()) {
            for (JsonNode point : result.get("points")) {
                rows.add(pointToRow(point));
            }
        } else if (result.isObject() && result.path("collections").isArray()) {
            for (JsonNode item : result.get("collections")) {
                Map<String, Object> row = new LinkedHashMap<>();
                row.put("name", item.path("name").asText(""));
                rows.add(row);
            }
        } else if (result.isArray()) {
            for (JsonNode item : result) {
                rows.add(item.isObject() ? flattenToRow(item, "") : singleValueRow("value", item));
            }
        } else if (result.isObject()) {
            rows.add(flattenToRow(result, ""));
        } else {
            rows.add(singleValueRow("result", result));
        }

        // 列取所有行的有序并集，缺列的行补 null，保证表格列对齐
        Set<String> columns = new LinkedHashSet<>();
        rows.forEach(row -> columns.addAll(row.keySet()));
        for (Map<String, Object> row : rows) {
            for (String column : columns) {
                row.putIfAbsent(column, null);
            }
        }
        return NoSqlResultVO.success(List.copyOf(columns), rows, executionTime);
    }

    private static Map<String, Object> pointToRow(JsonNode point) {
        Map<String, Object> row = new LinkedHashMap<>();
        if (point.has("id")) {
            row.put("id", leafValue(point.get("id")));
        }
        if (point.has("score")) {
            row.put("score", leafValue(point.get("score")));
        }
        JsonNode payload = point.get("payload");
        if (payload != null && payload.isObject()) {
            flattenInto(row, payload, "");
        }
        // vector/version/shard_key 等其余字段原样带出（数组 JSON 字符串化）
        Iterator<Map.Entry<String, JsonNode>> fields = point.fields();
        while (fields.hasNext()) {
            Map.Entry<String, JsonNode> field = fields.next();
            String key = field.getKey();
            if ("id".equals(key) || "score".equals(key) || "payload".equals(key) || row.containsKey(key)) {
                continue;
            }
            row.put(key, leafValue(field.getValue()));
        }
        return row;
    }

    private static Map<String, Object> flattenToRow(JsonNode object, String prefix) {
        Map<String, Object> row = new LinkedHashMap<>();
        flattenInto(row, object, prefix);
        return row;
    }

    private static void flattenInto(Map<String, Object> row, JsonNode object, String prefix) {
        Iterator<Map.Entry<String, JsonNode>> fields = object.fields();
        while (fields.hasNext()) {
            Map.Entry<String, JsonNode> field = fields.next();
            String key = prefix.isEmpty() ? field.getKey() : prefix + "." + field.getKey();
            JsonNode value = field.getValue();
            if (value != null && value.isObject()) {
                flattenInto(row, value, key);
            } else {
                row.put(key, leafValue(value));
            }
        }
    }

    private static Map<String, Object> singleValueRow(String key, JsonNode value) {
        Map<String, Object> row = new LinkedHashMap<>();
        row.put(key, leafValue(value));
        return row;
    }

    /**
     * 叶子值转 Java 原生类型；数组/对象 JSON 字符串化。
     */
    private static Object leafValue(JsonNode node) {
        if (node == null || node.isNull()) {
            return null;
        }
        if (node.isTextual()) {
            return node.asText();
        }
        if (node.isBoolean()) {
            return node.asBoolean();
        }
        if (node.isNumber()) {
            return node.numberValue();
        }
        return node.toString();
    }

    private String executeHttp(DataSource config, String method, String path, String body) {
        try {
            HttpClient client = connectionManager.client(config);
            HttpRequest httpRequest = connectionManager.request(config, method, path, body);
            HttpResponse<String> response = client.send(httpRequest, HttpResponse.BodyHandlers.ofString());
            if (response.statusCode() >= 400) {
                String responseBody = response.body();
                String snippet = responseBody == null ? ""
                        : responseBody.substring(0, Math.min(responseBody.length(), MAX_ERROR_BODY_LENGTH));
                throw new BusinessException(response.statusCode(),
                        "Qdrant " + method + " " + path + " 失败(" + response.statusCode() + "): " + snippet);
            }
            return response.body();
        } catch (BusinessException e) {
            throw e;
        } catch (Exception e) {
            throw new BusinessException("Qdrant " + method + " 请求失败: " + e.getMessage(), e);
        }
    }

    private DataSource resolveSaved(Long dataSourceId) {
        return dataSourceResolver.resolveSaved(dataSourceId, DbTypeEnum.QDRANT);
    }

    /**
     * 一条解析后的 REST 语句
     */
    record RestStatement(String method, String path, String body) { }
}
