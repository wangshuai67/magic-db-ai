package com.magicsqlai.vector.service.impl;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.magicsqlai.common.BusinessException;
import com.magicsqlai.dto.DataSourceDTO;
import com.magicsqlai.entity.DataSource;
import com.magicsqlai.enums.DbTypeEnum;
import com.magicsqlai.mapper.DataSourceMapper;
import com.magicsqlai.service.NativeDataSourceResolver;
import com.magicsqlai.vector.config.VectorConnectionManager;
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
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/** 四种向量数据库的 NATIVE REST facade。 */
@Slf4j
@Service
@RequiredArgsConstructor
public class VectorServiceImpl implements VectorService {

    private static final Pattern METHOD_LINE =
            Pattern.compile("^(GET|POST|PUT|DELETE|PATCH)\\s+(/\\S*)\\s*$", Pattern.CASE_INSENSITIVE);
    private static final String MILVUS_DEFAULT_DB = "default";
    private static final String CHROMA_COLLECTIONS =
            "/api/v2/tenants/default_tenant/databases/default_database/collections";
    private static final int MAX_ERROR_BODY_LENGTH = 500;

    private final VectorConnectionManager connectionManager;
    private final NativeDataSourceResolver dataSourceResolver;
    private final DataSourceMapper dataSourceMapper;
    private final ObjectMapper objectMapper;

    @Override
    public boolean testConnection(Long dataSourceId) {
        try {
            DataSource config = resolveSaved(dataSourceId);
            executeProbe(config, vectorType(config.getDbType()));
            return true;
        } catch (Exception e) {
            log.warn("[vector] testConnection id={} failed: {}", dataSourceId, e.getMessage());
            return false;
        }
    }

    @Override
    public boolean testConnection(DataSourceDTO dto) {
        try {
            DbTypeEnum dbType = vectorType(dto == null ? null : dto.getDbType());
            executeProbe(dataSourceResolver.resolve(dto, dbType), dbType);
            return true;
        } catch (Exception e) {
            log.warn("[vector] testConnection host={} failed: {}", dto != null ? dto.getHost() : null, e.getMessage());
            return false;
        }
    }

    @Override
    public List<VectorCollectionVO> collections(Long dataSourceId) {
        DataSource config = resolveSaved(dataSourceId);
        DbTypeEnum dbType = vectorType(config.getDbType());
        String response = switch (dbType) {
            case QDRANT -> executeHttp(config, dbType, "GET", "/collections", null);
            case MILVUS -> executeHttp(config, dbType, "POST", "/v2/vectordb/collections/list",
                    "{\"dbName\":\"default\"}");
            case WEAVIATE -> executeHttp(config, dbType, "GET", "/v1/schema", null);
            case CHROMA -> executeHttp(config, dbType, "GET", CHROMA_COLLECTIONS, null);
            default -> throw unsupported(dbType);
        };
        try {
            return parseCollections(objectMapper.readTree(response), dbType);
        } catch (BusinessException e) {
            throw e;
        } catch (Exception e) {
            throw new BusinessException("解析 " + dbType.getDisplayName() + " collections 响应失败", e);
        }
    }

    @Override
    public VectorCollectionVO collectionDetail(VectorCollectionRequest request) {
        DataSource config = resolveSaved(request.getDataSourceId());
        DbTypeEnum dbType = vectorType(config.getDbType());
        String collection = request.getCollection();
        try {
            String response = switch (dbType) {
                case QDRANT -> executeHttp(config, dbType, "GET",
                        "/collections/" + encodePathSegment(collection), null);
                case MILVUS -> executeHttp(config, dbType, "POST", "/v2/vectordb/collections/describe",
                        objectMapper.writeValueAsString(Map.of(
                                "dbName", MILVUS_DEFAULT_DB, "collectionName", collection)));
                case WEAVIATE -> executeHttp(config, dbType, "POST", "/v1/graphql",
                        objectMapper.writeValueAsString(Map.of("query", weaviateDimensionQuery(collection))));
                case CHROMA -> executeHttp(config, dbType, "GET",
                        CHROMA_COLLECTIONS + "/" + encodePathSegment(collection), null);
                default -> throw unsupported(dbType);
            };
            JsonNode root = objectMapper.readTree(response);
            ensureBusinessSuccess(root, dbType);
            return new VectorCollectionVO(collection, extractDimension(root, dbType, collection));
        } catch (Exception e) {
            if (dbType == DbTypeEnum.WEAVIATE) {
                log.debug("[vector] Weaviate collection={} dimension probe unavailable: {}", collection, e.getMessage());
                return new VectorCollectionVO(collection, null);
            }
            if (e instanceof BusinessException businessException) throw businessException;
            throw new BusinessException("解析 " + dbType.getDisplayName() + " collection 详情响应失败", e);
        }
    }

    @Override
    public NoSqlResultVO query(VectorQueryRequest request) {
        long start = System.currentTimeMillis();
        DataSource config = resolveSaved(request.getDataSourceId());
        DbTypeEnum dbType = vectorType(config.getDbType());
        final RestStatement statement;
        try {
            statement = parseRestQuery(request.getQuery(), dbType);
        } catch (BusinessException e) {
            return NoSqlResultVO.error(e.getMessage());
        }
        try {
            String response = executeHttp(config, dbType,
                    statement.method(), statement.path(), statement.body());
            JsonNode root = objectMapper.readTree(response);
            ensureBusinessSuccess(root, dbType);
            return normalizeResponse(root, dbType, System.currentTimeMillis() - start);
        } catch (Exception e) {
            return NoSqlResultVO.error("执行失败: " + e.getMessage());
        }
    }

    private void executeProbe(DataSource config, DbTypeEnum dbType) {
        switch (dbType) {
            case QDRANT -> executeHttp(config, dbType, "GET", "/collections", null);
            case MILVUS -> executeHttp(config, dbType, "POST", "/v2/vectordb/collections/list",
                    "{\"dbName\":\"default\"}");
            case WEAVIATE -> executeHttp(config, dbType, "GET", "/v1/meta", null);
            case CHROMA -> executeHttp(config, dbType, "GET", "/api/v2/heartbeat", null);
            default -> throw unsupported(dbType);
        }
    }

    static RestStatement parseRestQuery(String raw, DbTypeEnum dbType) {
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
            return new RestStatement(matcher.group(1).toUpperCase(Locale.ROOT), matcher.group(2),
                    remainder.isEmpty() ? null : remainder);
        }
        if (trimmed.chars().anyMatch(Character::isWhitespace)
                || trimmed.startsWith("{") || trimmed.startsWith("[")) {
            throw new BusinessException("无法识别的 REST 语句：首行应为 \"METHOD /path\"，或仅填写 collection 名");
        }
        return defaultCollectionQuery(trimmed, dbType);
    }

    static RestStatement defaultCollectionQuery(String collection, DbTypeEnum dbType) {
        String encoded = encodePathSegment(collection);
        return switch (dbType) {
            case QDRANT -> new RestStatement("POST", "/collections/" + encoded + "/points/scroll",
                    "{\"limit\":50,\"with_payload\":true,\"with_vector\":false}");
            case MILVUS -> new RestStatement("POST", "/v2/vectordb/entities/query",
                    "{\"dbName\":\"default\",\"collectionName\":\"" + jsonEscape(collection)
                            + "\",\"filter\":\"\",\"limit\":50,\"offset\":0,\"outputFields\":[\"*\"]}");
            case WEAVIATE -> new RestStatement("GET",
                    "/v1/objects?class=" + encoded + "&limit=50&offset=0", null);
            case CHROMA -> new RestStatement("POST", CHROMA_COLLECTIONS + "/" + encoded + "/get",
                    "{\"limit\":50,\"offset\":0,\"include\":[\"documents\",\"metadatas\"]}");
            default -> throw unsupported(dbType);
        };
    }

    static String encodePathSegment(String segment) {
        return URLEncoder.encode(segment, StandardCharsets.UTF_8).replace("+", "%20");
    }

    static List<VectorCollectionVO> parseCollections(JsonNode root, DbTypeEnum dbType) {
        ensureBusinessSuccess(root, dbType);
        JsonNode values = switch (dbType) {
            case QDRANT -> root.path("result").path("collections");
            case MILVUS -> root.path("data");
            case WEAVIATE -> root.path("classes");
            case CHROMA -> root;
            default -> throw unsupported(dbType);
        };
        List<VectorCollectionVO> result = new ArrayList<>();
        if (!values.isArray()) return result;
        for (JsonNode item : values) {
            String name = switch (dbType) {
                case QDRANT, CHROMA -> item.path("name").asText("");
                case MILVUS -> item.isTextual() ? item.asText()
                        : item.path("collectionName").asText(item.path("name").asText(""));
                case WEAVIATE -> item.path("class").asText("");
                default -> "";
            };
            if (!name.isBlank()) {
                Integer dimension = dbType == DbTypeEnum.CHROMA && item.path("dimension").canConvertToInt()
                        ? item.path("dimension").asInt() : null;
                result.add(new VectorCollectionVO(name, dimension));
            }
        }
        return result;
    }

    static Integer extractDimension(JsonNode root, DbTypeEnum dbType, String collection) {
        if (root == null) return null;
        return switch (dbType) {
            case QDRANT -> qdrantDimension(root);
            case MILVUS -> milvusDimension(root);
            case WEAVIATE -> {
                JsonNode vector = root.path("data").path("Get").path(collection)
                        .path(0).path("_additional").path("vector");
                yield vector.isArray() && !vector.isEmpty() ? vector.size() : null;
            }
            case CHROMA -> root.path("dimension").canConvertToInt() ? root.path("dimension").asInt() : null;
            default -> null;
        };
    }

    static NoSqlResultVO normalizeResponse(JsonNode root, DbTypeEnum dbType, long executionTime) {
        List<Map<String, Object>> rows;
        if (dbType == DbTypeEnum.CHROMA && root.path("ids").isArray()) {
            rows = chromaRows(root);
        } else if (dbType == DbTypeEnum.WEAVIATE && root.path("data").path("Get").isObject()) {
            JsonNode items = root.path("data").path("Get").elements().hasNext()
                    ? root.path("data").path("Get").elements().next() : objectArray();
            rows = rowsFrom(items, true);
        } else {
            JsonNode result = root.has("result") ? root.get("result") : root;
            JsonNode items = result.isObject() && result.path("points").isArray() ? result.path("points")
                    : result.isObject() && result.path("collections").isArray() ? result.path("collections")
                    : root.path("data").isArray() ? root.path("data")
                    : root.path("objects").isArray() ? root.path("objects") : result;
            rows = rowsFrom(items, true);
        }
        return toResult(rows, executionTime);
    }

    static void ensureBusinessSuccess(JsonNode root, DbTypeEnum dbType) {
        if (dbType != DbTypeEnum.MILVUS || root == null || !root.has("code")) return;
        JsonNode code = root.get("code");
        boolean success = (code.isNumber() && code.asInt() == 0)
                || (code.isTextual() && ("0".equals(code.asText()) || "Success".equalsIgnoreCase(code.asText())));
        if (!success) {
            throw new BusinessException("Milvus 业务错误: " + root.path("message").asText(code.asText()));
        }
    }

    private static Integer qdrantDimension(JsonNode root) {
        JsonNode vectors = root.path("result").path("config").path("params").path("vectors");
        if (!vectors.isObject()) return null;
        if (vectors.path("size").canConvertToInt()) return vectors.path("size").asInt();
        Iterator<JsonNode> values = vectors.elements();
        while (values.hasNext()) {
            JsonNode size = values.next().path("size");
            if (size.canConvertToInt()) return size.asInt();
        }
        return null;
    }

    private static Integer milvusDimension(JsonNode root) {
        JsonNode fields = root.path("data").path("fields");
        if (!fields.isArray()) return null;
        for (JsonNode field : fields) {
            JsonNode type = field.path("type");
            boolean vector = "FloatVector".equals(type.asText()) || "BinaryVector".equals(type.asText())
                    || (type.isNumber() && (type.asInt() == 101 || type.asInt() == 102));
            if (!vector) continue;
            JsonNode direct = field.path("params").path("dim");
            Integer parsed = integerValue(direct);
            if (parsed != null) return parsed;
            JsonNode params = field.path("params");
            if (params.isArray()) {
                for (JsonNode param : params) {
                    if ("dim".equals(param.path("key").asText())) {
                        parsed = integerValue(param.path("value"));
                        if (parsed != null) return parsed;
                    }
                }
            }
        }
        return null;
    }

    private static Integer integerValue(JsonNode value) {
        if (value == null || value.isMissingNode() || value.isNull()) return null;
        if (value.canConvertToInt()) return value.asInt();
        if (value.isTextual()) {
            try { return Integer.parseInt(value.asText()); } catch (NumberFormatException ignored) { return null; }
        }
        return null;
    }

    private static List<Map<String, Object>> chromaRows(JsonNode root) {
        List<JsonNode> ids = flattenColumn(root.path("ids"));
        List<JsonNode> documents = flattenColumn(root.path("documents"));
        List<JsonNode> metadatas = flattenColumn(root.path("metadatas"));
        List<JsonNode> distances = flattenColumn(root.path("distances"));
        List<Map<String, Object>> rows = new ArrayList<>();
        for (int i = 0; i < ids.size(); i++) {
            Map<String, Object> row = new LinkedHashMap<>();
            row.put("id", leafValue(ids.get(i)));
            if (i < documents.size()) row.put("document", leafValue(documents.get(i)));
            if (i < metadatas.size() && metadatas.get(i).isObject()) flattenInto(row, metadatas.get(i), "");
            if (i < distances.size()) row.put("distance", leafValue(distances.get(i)));
            rows.add(row);
        }
        return rows;
    }

    private static List<JsonNode> flattenColumn(JsonNode column) {
        List<JsonNode> values = new ArrayList<>();
        if (!column.isArray()) return values;
        for (JsonNode value : column) {
            if (value.isArray()) value.forEach(values::add); else values.add(value);
        }
        return values;
    }

    private static List<Map<String, Object>> rowsFrom(JsonNode value, boolean flattenSpecial) {
        List<Map<String, Object>> rows = new ArrayList<>();
        if (value.isArray()) {
            for (JsonNode item : value) rows.add(rowFrom(item, flattenSpecial));
        } else if (value.isObject()) {
            rows.add(rowFrom(value, flattenSpecial));
        } else {
            Map<String, Object> row = new LinkedHashMap<>();
            row.put("result", leafValue(value));
            rows.add(row);
        }
        return rows;
    }

    private static Map<String, Object> rowFrom(JsonNode item, boolean flattenSpecial) {
        if (!item.isObject()) {
            Map<String, Object> row = new LinkedHashMap<>();
            row.put("value", leafValue(item));
            return row;
        }
        Map<String, Object> row = new LinkedHashMap<>();
        Iterator<Map.Entry<String, JsonNode>> fields = item.fields();
        while (fields.hasNext()) {
            Map.Entry<String, JsonNode> field = fields.next();
            if (flattenSpecial && Set.of("payload", "properties", "_additional").contains(field.getKey())
                    && field.getValue().isObject()) {
                flattenInto(row, field.getValue(), "");
            } else if (field.getValue().isObject()) {
                flattenInto(row, field.getValue(), field.getKey());
            } else {
                row.put(field.getKey(), leafValue(field.getValue()));
            }
        }
        return row;
    }

    private static NoSqlResultVO toResult(List<Map<String, Object>> rows, long executionTime) {
        Set<String> columns = new LinkedHashSet<>();
        rows.forEach(row -> columns.addAll(row.keySet()));
        rows.forEach(row -> columns.forEach(column -> row.putIfAbsent(column, null)));
        return NoSqlResultVO.success(List.copyOf(columns), rows, executionTime);
    }

    private static void flattenInto(Map<String, Object> row, JsonNode object, String prefix) {
        Iterator<Map.Entry<String, JsonNode>> fields = object.fields();
        while (fields.hasNext()) {
            Map.Entry<String, JsonNode> field = fields.next();
            String key = prefix.isEmpty() ? field.getKey() : prefix + "." + field.getKey();
            if (field.getValue().isObject()) flattenInto(row, field.getValue(), key);
            else row.put(key, leafValue(field.getValue()));
        }
    }

    private static Object leafValue(JsonNode node) {
        if (node == null || node.isNull()) return null;
        if (node.isTextual()) return node.asText();
        if (node.isBoolean()) return node.asBoolean();
        if (node.isNumber()) return node.numberValue();
        return node.toString();
    }

    private String executeHttp(DataSource config, DbTypeEnum dbType, String method, String path, String body) {
        try {
            HttpClient client = connectionManager.client(config);
            HttpRequest request = connectionManager.request(config, dbType, method, path, body);
            HttpResponse<String> response = client.send(request, HttpResponse.BodyHandlers.ofString());
            if (response.statusCode() < 200 || response.statusCode() >= 300) {
                String responseBody = response.body();
                String snippet = responseBody == null ? ""
                        : responseBody.substring(0, Math.min(responseBody.length(), MAX_ERROR_BODY_LENGTH));
                throw new BusinessException(response.statusCode(), dbType.getDisplayName() + " " + method + " "
                        + path + " 失败(" + response.statusCode() + "): " + snippet);
            }
            String responseBody = response.body();
            if (dbType == DbTypeEnum.MILVUS && responseBody != null && !responseBody.isBlank()) {
                ensureBusinessSuccess(objectMapper.readTree(responseBody), dbType);
            }
            return responseBody;
        } catch (BusinessException e) {
            throw e;
        } catch (Exception e) {
            throw new BusinessException(dbType.getDisplayName() + " " + method + " 请求失败: " + e.getMessage(), e);
        }
    }

    private DataSource resolveSaved(Long dataSourceId) {
        if (dataSourceId == null) {
            throw new BusinessException("数据源 ID 不能为空");
        }
        DataSource stored = dataSourceMapper.selectById(dataSourceId);
        if (stored == null || Integer.valueOf(1).equals(stored.getDeleted())) {
            throw new BusinessException("数据源不存在");
        }
        DbTypeEnum dbType = vectorType(stored.getDbType());
        return dataSourceResolver.resolveSaved(dataSourceId, dbType);
    }

    static DbTypeEnum vectorType(String raw) {
        final DbTypeEnum dbType;
        try {
            dbType = DbTypeEnum.fromName(raw);
        } catch (RuntimeException e) {
            throw new BusinessException("不支持的向量数据库类型: " + raw);
        }
        if (!Set.of(DbTypeEnum.QDRANT, DbTypeEnum.MILVUS, DbTypeEnum.WEAVIATE, DbTypeEnum.CHROMA).contains(dbType)) {
            throw unsupported(dbType);
        }
        return dbType;
    }

    private static String weaviateDimensionQuery(String collection) {
        if (!collection.matches("[_A-Za-z][_0-9A-Za-z]*")) {
            throw new BusinessException("Weaviate collection 名称不符合 GraphQL 标识符规则");
        }
        return "{ Get { " + collection + "(limit: 1) { _additional { vector } } } }";
    }

    private static String jsonEscape(String text) {
        return text.replace("\\", "\\\\").replace("\"", "\\\"");
    }

    private static JsonNode objectArray() {
        return new ObjectMapper().createArrayNode();
    }

    private static BusinessException unsupported(DbTypeEnum dbType) {
        return new BusinessException("不支持的向量数据库类型: " + dbType);
    }

    record RestStatement(String method, String path, String body) { }
}
