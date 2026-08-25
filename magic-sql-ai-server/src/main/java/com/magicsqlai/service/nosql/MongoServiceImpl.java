package com.magicsqlai.service.nosql;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.magicsqlai.config.mongo.MongoConnectionManager;
import com.magicsqlai.dto.DataSourceDTO;
import com.magicsqlai.dto.mongo.MongoCollectionDetailRequest;
import com.magicsqlai.dto.mongo.MongoExecuteRequest;
import com.magicsqlai.entity.DataSource;
import com.magicsqlai.enums.DbTypeEnum;
import com.magicsqlai.service.DataSourcePasswordCrypto;
import com.magicsqlai.service.NativeDataSourceResolver;
import com.magicsqlai.vo.NoSqlResultVO;
import com.magicsqlai.vo.mongo.CollectionIndexVO;
import com.magicsqlai.vo.mongo.CollectionInfoVO;
import com.magicsqlai.vo.mongo.SampleFieldVO;
import com.mongodb.MongoClientSettings;
import com.mongodb.client.MongoClient;
import com.mongodb.client.MongoCollection;
import com.mongodb.client.MongoDatabase;
import com.mongodb.client.MongoIterable;
import com.mongodb.client.model.Sorts;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.bson.BsonDocument;
import org.bson.BsonValue;
import org.bson.Document;
import org.bson.conversions.Bson;
import org.springframework.stereotype.Service;

import java.util.*;
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import java.util.stream.Collectors;
import java.util.stream.StreamSupport;

/**
 * MongoDB 服务实现
 */
@Slf4j
@Service
@RequiredArgsConstructor
public class MongoServiceImpl implements MongoService {

    private final MongoConnectionManager connectionManager;
    private final NativeDataSourceResolver dataSourceResolver;
    private final DataSourcePasswordCrypto passwordCrypto;
    private final ObjectMapper objectMapper = new ObjectMapper();

    private static final Pattern SHELL_PATTERN = Pattern.compile(
            "^\\s*db\\.(\\w+)\\.(\\w+)\\((.*)\\)\\s*;?\\s*$", Pattern.DOTALL);

    /**
     * 将 MongoDB Shell 表达式（ObjectId("...")、ISODate("...") 等）
     * 转换为 MongoDB Extended JSON，以便 Document.parse() 正确解析。
     */
    public static String preprocessMongoScript(String input) {
        if (input == null || input.isBlank()) return input;
        return quoteUnquotedFieldNames(replaceShellMacros(input));
    }

    /**
     * 轻量扫描 Mongo Shell 宏，只处理字符串和注释之外的独立调用表达式。
     */
    private static String replaceShellMacros(String input) {
        StringBuilder out = new StringBuilder(input.length() + 16);
        char quote = 0;
        boolean escaped = false;
        boolean lineComment = false;
        boolean blockComment = false;

        for (int i = 0; i < input.length(); i++) {
            char current = input.charAt(i);
            char next = i + 1 < input.length() ? input.charAt(i + 1) : '\0';

            if (lineComment) {
                out.append(current);
                if (current == '\r' || current == '\n') {
                    lineComment = false;
                }
                continue;
            }
            if (blockComment) {
                out.append(current);
                if (current == '*' && next == '/') {
                    out.append(next);
                    i++;
                    blockComment = false;
                }
                continue;
            }
            if (quote != 0) {
                out.append(current);
                if (escaped) {
                    escaped = false;
                } else if (current == '\\') {
                    escaped = true;
                } else if (current == quote) {
                    quote = 0;
                }
                continue;
            }

            if (current == '/' && next == '/') {
                out.append("//");
                i++;
                lineComment = true;
                continue;
            }
            if (current == '/' && next == '*') {
                out.append("/*");
                i++;
                blockComment = true;
                continue;
            }
            if (current == '\'' || current == '"') {
                out.append(current);
                quote = current;
                continue;
            }

            int macroEnd = appendShellMacro(input, i, out);
            if (macroEnd > i) {
                i = macroEnd - 1;
            } else {
                out.append(current);
            }
        }
        return out.toString();
    }

    /** 返回宏结束位置；当前位置不是受支持的独立宏表达式时返回 offset。 */
    private static int appendShellMacro(String input, int offset, StringBuilder out) {
        if (offset > 0) {
            char previous = input.charAt(offset - 1);
            if (isMongoFieldPart(previous) || previous == '.') {
                return offset;
            }
        }

        String jsonKey;
        int cursor;
        if (matchesMongoToken(input, offset, "ObjectId")) {
            jsonKey = "$oid";
            cursor = offset + "ObjectId".length();
        } else if (matchesMongoToken(input, offset, "ISODate")) {
            jsonKey = "$date";
            cursor = offset + "ISODate".length();
        } else if (matchesMongoToken(input, offset, "NumberLong")) {
            jsonKey = "$numberLong";
            cursor = offset + "NumberLong".length();
        } else if (matchesMongoToken(input, offset, "NumberInt")) {
            jsonKey = "$numberInt";
            cursor = offset + "NumberInt".length();
        } else if (matchesMongoToken(input, offset, "NumberDecimal")) {
            jsonKey = "$numberDecimal";
            cursor = offset + "NumberDecimal".length();
        } else if (matchesMongoToken(input, offset, "new")) {
            cursor = offset + "new".length();
            int beforeWhitespace = cursor;
            cursor = skipMongoWhitespace(input, cursor);
            if (cursor == beforeWhitespace || !matchesMongoToken(input, cursor, "Date")) {
                return offset;
            }
            jsonKey = "$date";
            cursor += "Date".length();
        } else {
            return offset;
        }

        cursor = skipMongoWhitespace(input, cursor);
        if (cursor >= input.length() || input.charAt(cursor) != '(') {
            return offset;
        }
        cursor = skipMongoWhitespace(input, cursor + 1);
        if (cursor >= input.length() || input.charAt(cursor) != '"') {
            return offset;
        }

        int argumentStart = cursor;
        boolean escaped = false;
        cursor++;
        while (cursor < input.length()) {
            char current = input.charAt(cursor);
            if (escaped) {
                escaped = false;
            } else if (current == '\\') {
                escaped = true;
            } else if (current == '"') {
                break;
            }
            cursor++;
        }
        if (cursor >= input.length()) {
            return offset;
        }

        int argumentEnd = cursor + 1;
        cursor = skipMongoWhitespace(input, argumentEnd);
        if (cursor >= input.length() || input.charAt(cursor) != ')') {
            return offset;
        }

        out.append("{\"").append(jsonKey).append("\":")
                .append(input, argumentStart, argumentEnd).append('}');
        return cursor + 1;
    }

    private static boolean matchesMongoToken(String input, int offset, String token) {
        if (!input.regionMatches(offset, token, 0, token.length())) {
            return false;
        }
        int end = offset + token.length();
        return end >= input.length() || !isMongoFieldPart(input.charAt(end));
    }

    private static int skipMongoWhitespace(String input, int offset) {
        int cursor = offset;
        while (cursor < input.length() && Character.isWhitespace(input.charAt(cursor))) {
            cursor++;
        }
        return cursor;
    }

    private static String quoteUnquotedFieldNames(String input) {
        StringBuilder out = new StringBuilder(input.length() + 16);
        boolean inString = false;
        boolean escaped = false;
        boolean lineComment = false;
        boolean blockComment = false;
        char stringQuote = 0;

        for (int i = 0; i < input.length(); i++) {
            char c = input.charAt(i);
            char next = i + 1 < input.length() ? input.charAt(i + 1) : '\0';
            if (lineComment) {
                out.append(c);
                if (c == '\r' || c == '\n') {
                    lineComment = false;
                }
                continue;
            }
            if (blockComment) {
                out.append(c);
                if (c == '*' && next == '/') {
                    out.append(next);
                    i++;
                    blockComment = false;
                }
                continue;
            }
            if (inString) {
                out.append(c);
                if (escaped) {
                    escaped = false;
                } else if (c == '\\') {
                    escaped = true;
                } else if (c == stringQuote) {
                    inString = false;
                }
                continue;
            }

            if (c == '/' && next == '/') {
                out.append("//");
                i++;
                lineComment = true;
                continue;
            }
            if (c == '/' && next == '*') {
                out.append("/*");
                i++;
                blockComment = true;
                continue;
            }
            if (c == '"' || c == '\'') {
                inString = true;
                stringQuote = c;
                out.append(c);
                continue;
            }

            if (c == '{' || c == ',' || c == '[') {
                out.append(c);
                int j = i + 1;
                while (j < input.length() && Character.isWhitespace(input.charAt(j))) {
                    out.append(input.charAt(j));
                    j++;
                }
                if (j < input.length() && isMongoFieldStart(input.charAt(j))) {
                    int start = j;
                    j++;
                    while (j < input.length() && isMongoFieldPart(input.charAt(j))) {
                        j++;
                    }
                    int k = j;
                    while (k < input.length() && Character.isWhitespace(input.charAt(k))) {
                        k++;
                    }
                    if (k < input.length() && input.charAt(k) == ':') {
                        out.append('"').append(input, start, j).append('"');
                        i = j - 1;
                        continue;
                    }
                }
                i = j - 1;
                continue;
            }

            out.append(c);
        }
        return out.toString();
    }

    private static boolean isMongoFieldStart(char c) {
        return c == '$' || c == '_' || Character.isLetter(c);
    }

    private static boolean isMongoFieldPart(char c) {
        return c == '$' || c == '_' || Character.isLetterOrDigit(c);
    }

    @Override
    public List<String> getDatabases(Long dataSourceId) {
        DataSource config = getConfig(dataSourceId);
        MongoClient client = connectionManager.getClient(config);
        return StreamSupport.stream(client.listDatabaseNames().spliterator(), false)
                .sorted()
                .collect(Collectors.toList());
    }

    @Override
    public List<String> getCollections(Long dataSourceId, String database) {
        DataSource config = getConfig(dataSourceId);
        MongoClient client = connectionManager.getClient(config);
        MongoDatabase db = client.getDatabase(database);
        return StreamSupport.stream(db.listCollectionNames().spliterator(), false)
                .sorted()
                .collect(Collectors.toList());
    }

    @Override
    public CollectionInfoVO getCollectionInfo(MongoCollectionDetailRequest request) {
        DataSource config = getConfig(request.getDataSourceId());
        MongoClient client = connectionManager.getClient(config);
        MongoDatabase db = client.getDatabase(request.getDatabase());
        MongoCollection<Document> collection = db.getCollection(request.getCollection());

        CollectionInfoVO info = new CollectionInfoVO();
        info.setCollectionName(request.getCollection());

        // 索引
        List<CollectionIndexVO> indexes = new ArrayList<>();
        for (Document idxDoc : collection.listIndexes()) {
            CollectionIndexVO idx = new CollectionIndexVO();
            idx.setName(idxDoc.getString("name"));
            Document keyDoc = (Document) idxDoc.get("key");
            if (keyDoc != null) {
                Map<String, String> keys = new LinkedHashMap<>();
                keyDoc.forEach((k, v) -> keys.put(k, String.valueOf(v)));
                idx.setKeys(keys);
            }
            idx.setUnique(Boolean.TRUE.equals(idxDoc.getBoolean("unique")));
            indexes.add(idx);
        }
        info.setIndexes(indexes);

        // 示例字段（从第一个文档推断）
        List<SampleFieldVO> fields = new ArrayList<>();
        Document sample = collection.find().first();
        if (sample != null) {
            sample.forEach((k, v) -> {
                SampleFieldVO f = new SampleFieldVO();
                f.setName(k);
                f.setType(v == null ? "null" : v.getClass().getSimpleName());
                fields.add(f);
            });
        }
        info.setSampleFields(fields);

        return info;
    }

    @Override
    public NoSqlResultVO execute(MongoExecuteRequest request) {
        long start = System.currentTimeMillis();
        DataSource config = getConfig(request.getDataSourceId());
        MongoClient client = connectionManager.getClient(config);
        String script = request.getScript().trim();

        try {
            // 解析 db.collection.operation(args)
            Matcher matcher = SHELL_PATTERN.matcher(script);
            if (!matcher.matches()) {
                // 尝试 db.runCommand({...})
                if (script.startsWith("db.runCommand(")) {
                    String args = script.substring("db.runCommand(".length(), script.lastIndexOf(')'));
                    Document command = Document.parse(preprocessMongoScript(args));

                    // runCommand 写操作安全检查
                    boolean allowWrite = false;
                    try {
                        if (config.getProperties() != null && !config.getProperties().isBlank()) {
                            com.fasterxml.jackson.databind.JsonNode props = objectMapper.readTree(config.getProperties());
                            allowWrite = props.has("allowWrite") && props.get("allowWrite").asBoolean(false);
                        }
                    } catch (Exception ignored) {}
                    String cmdName = command.getString("insert") != null ? "insert"
                            : command.getString("update") != null ? "update"
                            : command.getString("delete") != null ? "delete"
                            : command.getString("drop") != null ? "drop"
                            : command.getString("dropDatabase") != null ? "dropDatabase"
                            : command.getString("create") != null ? "create"
                            : command.getString("createIndexes") != null ? "createIndexes"
                            : command.getString("dropIndexes") != null ? "dropIndexes"
                            : command.getString("renameCollection") != null ? "renameCollection"
                            : null;
                    if (!allowWrite && cmdName != null) {
                        return NoSqlResultVO.error("runCommand 写操作 '" + cmdName + "' 已被禁用。可在连接属性的 properties JSON 中设置 allowWrite=true 开启。");
                    }

                    Document result = client.getDatabase(request.getDatabase()).runCommand(command);
                    List<Map<String, Object>> data = List.of(documentToMap(result));
                    return NoSqlResultVO.success(
                            new ArrayList<>(data.get(0).keySet()),
                            data,
                            System.currentTimeMillis() - start
                    );
                }
                return NoSqlResultVO.error("不支持的脚本格式。支持: db.collection.find(...), db.collection.aggregate(...), db.collection.countDocuments(...), db.runCommand(...)");
            }

            String collectionName = matcher.group(1);
            String operation = matcher.group(2);
            String argsStr = matcher.group(3).trim();

            MongoDatabase db = client.getDatabase(request.getDatabase());
            MongoCollection<Document> collection = db.getCollection(collectionName);

            List<Map<String, Object>> data = new ArrayList<>();

            // 预处理 MongoDB Shell 扩展语法
            String preprocessed = preprocessMongoScript(argsStr);

            // 写操作安全检查（默认禁用，需在连接 properties 中设置 allowWrite=true）
            boolean allowWrite = false;
            try {
                if (config.getProperties() != null && !config.getProperties().isBlank()) {
                    com.fasterxml.jackson.databind.JsonNode props = objectMapper.readTree(config.getProperties());
                    allowWrite = props.has("allowWrite") && props.get("allowWrite").asBoolean(false);
                }
            } catch (Exception ignored) {}
            if (!allowWrite && Set.of("insertOne", "insertMany", "updateOne", "updateMany", "deleteOne", "deleteMany").contains(operation)) {
                return NoSqlResultVO.error("写操作 '" + operation + "' 已被禁用。可在连接属性的 properties JSON 中设置 allowWrite=true 开启。");
            }

            switch (operation) {
                case "find" -> {
                    Document filter = preprocessed.isBlank() ? new Document() : Document.parse(preprocessed);
                    for (Document doc : collection.find(filter)) {
                        data.add(documentToMap(doc));
                    }
                }
                case "findOne" -> {
                    Document filter = preprocessed.isBlank() ? new Document() : Document.parse(preprocessed);
                    Document doc = collection.find(filter).first();
                    if (doc != null) data.add(documentToMap(doc));
                }
                case "aggregate" -> {
                    List<? extends Bson> pipeline = parsePipeline(preprocessed);
                    // $out / $merge 是写操作(整表替换/合并),须受 allowWrite 约束,
                    // 否则只读连接也能通过 aggregate 改数据。
                    if (!allowWrite && pipelineHasWriteStage(pipeline)) {
                        return NoSqlResultVO.error("aggregate 含 $out/$merge 写阶段,已被禁用。可在连接属性的 properties JSON 中设置 allowWrite=true 开启。");
                    }
                    for (Document doc : collection.aggregate(pipeline)) {
                        data.add(documentToMap(doc));
                    }
                }
                case "countDocuments" -> {
                    Document filter = preprocessed.isBlank() ? new Document() : Document.parse(preprocessed);
                    long count = collection.countDocuments(filter);
                    Map<String, Object> row = new LinkedHashMap<>();
                    row.put("count", count);
                    data.add(row);
                }
                case "insertOne" -> {
                    Document doc = Document.parse(preprocessed);
                    var result = collection.insertOne(doc);
                    Map<String, Object> row = new LinkedHashMap<>();
                    row.put("acknowledged", result.wasAcknowledged());
                    // _id 可能是自定义类型(字符串/数字),不能假定是 ObjectId,否则
                    // asObjectId() 抛异常,把一次已成功的写操作误报为"执行失败"。
                    row.put("insertedId", bsonValueToPlain(result.getInsertedId()));
                    data.add(row);
                }
                case "insertMany" -> {
                    String json = preprocessed.trim();
                    if (!json.startsWith("[")) json = "[" + json + "]";
                    com.fasterxml.jackson.databind.JsonNode array = objectMapper.readTree(json);
                    List<Document> docs = new ArrayList<>();
                    for (com.fasterxml.jackson.databind.JsonNode node : array) {
                        docs.add(Document.parse(node.toString()));
                    }
                    var result = collection.insertMany(docs);
                    Map<String, Object> row = new LinkedHashMap<>();
                    row.put("acknowledged", result.wasAcknowledged());
                    row.put("insertedCount", result.getInsertedIds().size());
                    data.add(row);
                }
                case "updateOne" -> {
                    String[] parts = splitMongoArgs(preprocessed);
                    Document filter = Document.parse(parts[0]);
                    Document update = Document.parse(parts[1]);
                    var result = collection.updateOne(filter, update);
                    Map<String, Object> row = new LinkedHashMap<>();
                    row.put("acknowledged", result.wasAcknowledged());
                    row.put("matchedCount", result.getMatchedCount());
                    row.put("modifiedCount", result.getModifiedCount());
                    data.add(row);
                }
                case "updateMany" -> {
                    String[] parts = splitMongoArgs(preprocessed);
                    Document filter = Document.parse(parts[0]);
                    Document update = Document.parse(parts[1]);
                    var result = collection.updateMany(filter, update);
                    Map<String, Object> row = new LinkedHashMap<>();
                    row.put("acknowledged", result.wasAcknowledged());
                    row.put("matchedCount", result.getMatchedCount());
                    row.put("modifiedCount", result.getModifiedCount());
                    data.add(row);
                }
                case "deleteOne" -> {
                    Document filter = Document.parse(preprocessed);
                    var result = collection.deleteOne(filter);
                    Map<String, Object> row = new LinkedHashMap<>();
                    row.put("acknowledged", result.wasAcknowledged());
                    row.put("deletedCount", result.getDeletedCount());
                    data.add(row);
                }
                case "deleteMany" -> {
                    Document filter = Document.parse(preprocessed);
                    var result = collection.deleteMany(filter);
                    Map<String, Object> row = new LinkedHashMap<>();
                    row.put("acknowledged", result.wasAcknowledged());
                    row.put("deletedCount", result.getDeletedCount());
                    data.add(row);
                }
                default -> {
                    return NoSqlResultVO.error("不支持的操作: " + operation + "，支持: find, findOne, aggregate, countDocuments, insertOne, insertMany, updateOne, updateMany, deleteOne, deleteMany");
                }
            }

            if (data.isEmpty()) {
                return NoSqlResultVO.success(List.of(), List.of(), System.currentTimeMillis() - start);
            }
            List<String> columns = new ArrayList<>(data.get(0).keySet());
            return NoSqlResultVO.success(columns, data, System.currentTimeMillis() - start);

        } catch (Exception e) {
            log.warn("MongoDB execute error: {}", e.getMessage(), e);
            return NoSqlResultVO.error("执行失败: " + e.getMessage());
        }
    }

    @Override
    public boolean testConnection(Long dataSourceId) {
        DataSource config = getConfig(dataSourceId);
        return connectionManager.testConnection(config);
    }

    @Override
    public boolean testConnection(DataSourceDTO dto) {
        DataSource config = new DataSource();
        config.setHost(dto.getHost());
        config.setPort(dto.getPort());
        config.setDatabaseName(dto.getDatabaseName());
        config.setUsername(dto.getUsername());
        config.setPassword(passwordCrypto.decryptIfPresent(dto.getPassword()));
        config.setProperties(dto.getProperties());
        return connectionManager.testConnection(config);
    }

    private DataSource getConfig(Long dataSourceId) {
        return dataSourceResolver.resolveSaved(dataSourceId, DbTypeEnum.MONGODB_NATIVE);
    }

    private Map<String, Object> documentToMap(Document doc) {
        Map<String, Object> map = new LinkedHashMap<>();
        doc.forEach((k, v) -> map.put(k, bsonValueToJsonFriendly(v)));
        return map;
    }

    private Object bsonValueToJsonFriendly(Object v) {
        if (v == null) return null;
        if (v instanceof Document sub) {
            return documentToMap(sub);
        }
        if (v instanceof List<?> list) {
            return list.stream().map(this::bsonValueToJsonFriendly).toList();
        }
        if (v instanceof org.bson.types.ObjectId oid) {
            return oid.toString();
        }
        if (v instanceof java.util.Date date) {
            return java.time.format.DateTimeFormatter.ISO_INSTANT.format(date.toInstant());
        }
        if (v instanceof org.bson.types.Decimal128 dec) {
            return dec.bigDecimalValue().toPlainString();
        }
        if (v instanceof org.bson.types.Binary bin) {
            return java.util.Base64.getEncoder().encodeToString(bin.getData());
        }
        if (v instanceof org.bson.BsonTimestamp ts) {
            return ts.getTime(); // seconds since epoch
        }
        if (v instanceof java.util.regex.Pattern pat) {
            return pat.pattern();
        }
        return v;
    }

    private boolean pipelineHasWriteStage(List<? extends Bson> pipeline) {
        if (pipeline == null || pipeline.isEmpty()) {
            return false;
        }
        return pipeline.stream().anyMatch(stage -> {
            BsonDocument document = stage.toBsonDocument(
                    Document.class,
                    MongoClientSettings.getDefaultCodecRegistry()
            );
            return document.containsKey("$out") || document.containsKey("$merge");
        });
    }

    private Object bsonValueToPlain(BsonValue value) {
        if (value == null || value.isNull()) {
            return null;
        }
        return switch (value.getBsonType()) {
            case OBJECT_ID -> value.asObjectId().getValue().toHexString();
            case STRING -> value.asString().getValue();
            case INT32 -> value.asInt32().getValue();
            case INT64 -> value.asInt64().getValue();
            case DOUBLE -> value.asDouble().getValue();
            case DECIMAL128 -> value.asDecimal128().getValue().bigDecimalValue().toPlainString();
            case BOOLEAN -> value.asBoolean().getValue();
            case DATE_TIME -> java.time.Instant.ofEpochMilli(value.asDateTime().getValue()).toString();
            case TIMESTAMP -> value.asTimestamp().getTime();
            case BINARY -> Base64.getEncoder().encodeToString(value.asBinary().getData());
            case DOCUMENT -> {
                Map<String, Object> map = new LinkedHashMap<>();
                value.asDocument().forEach((key, child) -> map.put(key, bsonValueToPlain(child)));
                yield map;
            }
            case ARRAY -> value.asArray().stream().map(this::bsonValueToPlain).toList();
            default -> value.toString();
        };
    }

    private List<? extends Bson> parsePipeline(String argsStr) throws Exception {
        if (argsStr.isBlank()) {
            return List.of();
        }
        String json = argsStr.trim();
        if (!json.startsWith("[")) {
            json = "[" + json + "]";
        }
        List<Document> pipeline = new ArrayList<>();
        com.fasterxml.jackson.databind.JsonNode array = objectMapper.readTree(json);
        for (com.fasterxml.jackson.databind.JsonNode node : array) {
            pipeline.add(Document.parse(preprocessMongoScript(node.toString())));
        }
        return pipeline;
    }

    /**
     * 分割 MongoDB 双参数，如 updateOne({filter}, {$set: {...}})
     * 按顶层逗号分割，支持嵌套大括号
     */
    private String[] splitMongoArgs(String argsStr) {
        if (argsStr == null || argsStr.isBlank()) {
            return new String[]{"{}", "{}"};
        }
        String s = argsStr.trim();
        int depth = 0;
        int splitPos = -1;
        for (int i = 0; i < s.length(); i++) {
            char c = s.charAt(i);
            if (c == '{' || c == '[' || c == '(') depth++;
            else if (c == '}' || c == ']' || c == ')') depth--;
            else if (c == ',' && depth == 0) {
                splitPos = i;
                break;
            }
        }
        if (splitPos == -1) {
            return new String[]{s, "{}"};
        }
        return new String[]{s.substring(0, splitPos).trim(), s.substring(splitPos + 1).trim()};
    }
}
