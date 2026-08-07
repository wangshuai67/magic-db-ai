package com.magicsqlai.service.nosql;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.magicsqlai.common.BusinessException;
import com.magicsqlai.config.redis.RedisConnectionManager;
import com.magicsqlai.dto.DataSourceDTO;
import com.magicsqlai.dto.redis.RedisExecuteRequest;
import com.magicsqlai.dto.redis.RedisKeyDetailRequest;
import com.magicsqlai.dto.redis.RedisKeyScanRequest;
import com.magicsqlai.dto.redis.RedisKeyUpdateRequest;
import com.magicsqlai.entity.DataSource;
import com.magicsqlai.service.DataSourcePasswordCrypto;
import com.magicsqlai.service.DataSourceService;
import com.magicsqlai.vo.NoSqlResultVO;
import com.magicsqlai.vo.redis.RedisDbInfoVO;
import com.magicsqlai.vo.redis.RedisKeyDetailVO;
import com.magicsqlai.vo.redis.RedisKeyInfoVO;
import com.magicsqlai.vo.redis.RedisKeyScanResultVO;
import io.lettuce.core.ScanCursor;
import io.lettuce.core.ScanArgs;
import io.lettuce.core.ScoredValue;
import io.lettuce.core.api.sync.RedisCommands;
import io.lettuce.core.models.stream.PendingMessage;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.stereotype.Service;

import java.util.*;
import java.util.stream.Collectors;

/**
 * Redis 服务实现
 */
@Slf4j
@Service
@RequiredArgsConstructor
public class RedisServiceImpl implements RedisService {

    private final RedisConnectionManager connectionManager;
    private final DataSourceService dataSourceService;
    private final DataSourcePasswordCrypto passwordCrypto;
    private final ObjectMapper objectMapper = new ObjectMapper();

    // 默认禁止的写命令（大小写不敏感）
    private static final Set<String> WRITE_COMMANDS = Set.of(
            "SET", "SETEX", "SETNX", "PSETEX", "MSET", "MSETNX",
            "DEL", "UNLINK", "EXPIRE", "PEXPIRE", "EXPIREAT", "PEXPIREAT", "PERSIST",
            "RENAME", "RENAMENX",
            "LPUSH", "RPUSH", "LPOP", "RPOP", "LREM", "LTRIM", "LSET", "RPOPLPUSH",
            "SADD", "SREM", "SPOP", "SMOVE", "SUNIONSTORE", "SINTERSTORE", "SDIFFSTORE",
            "ZADD", "ZREM", "ZINCRBY", "ZREMRANGEBYRANK", "ZREMRANGEBYSCORE", "ZREMRANGEBYLEX",
            "ZUNIONSTORE", "ZINTERSTORE",
            "HSET", "HMSET", "HSETNX", "HDEL", "HINCRBY", "HINCRBYFLOAT",
            "XADD", "XDEL", "XTRIM", "XGROUP", "XACK", "XCLAIM", "XPENDING",
            "FLUSHDB", "FLUSHALL", "CONFIG", "DEBUG", "SHUTDOWN", "SAVE", "BGSAVE", "BGREWRITEAOF",
            "ACL", "CLIENT", "CLUSTER", "MIGRATE", "MOVE", "RESTORE", "SORT", "SORT_RO"
    );

    // 高危命令（无论 allowWrite 如何，默认都禁止，需额外设置 allowDangerous=true）
    private static final Set<String> DANGEROUS_COMMANDS = Set.of(
            "KEYS", "FLUSHDB", "FLUSHALL", "CONFIG", "DEBUG", "SHUTDOWN",
            "SAVE", "BGSAVE", "BGREWRITEAOF", "ACL", "CLIENT", "CLUSTER",
            "MIGRATE", "MOVE", "RESTORE"
    );

    @Override
    public List<RedisDbInfoVO> getDatabases(Long dataSourceId) {
        DataSource config = getConfig(dataSourceId);
        // Cluster 模式只支持 DB 0
        String mode = "standalone";
        try {
            if (config.getProperties() != null && !config.getProperties().isBlank()) {
                JsonNode props = objectMapper.readTree(config.getProperties());
                if (props.has("mode")) {
                    mode = props.get("mode").asText("standalone").toLowerCase();
                }
            }
        } catch (Exception ignored) {}
        if ("cluster".equals(mode)) {
            RedisDbInfoVO db = new RedisDbInfoVO();
            db.setIndex(0);
            db.setName("DB 0 (Cluster)");
            return List.of(db);
        }

        int maxDb = 16;
        try {
            if (config.getProperties() != null && !config.getProperties().isBlank()) {
                JsonNode props = objectMapper.readTree(config.getProperties());
                if (props.has("maxDatabases")) {
                    maxDb = props.get("maxDatabases").asInt(16);
                }
            }
        } catch (Exception ignored) {}

        List<RedisDbInfoVO> list = new ArrayList<>();
        for (int i = 0; i < maxDb; i++) {
            RedisDbInfoVO db = new RedisDbInfoVO();
            db.setIndex(i);
            db.setName("DB " + i);
            list.add(db);
        }
        return list;
    }

    @Override
    public RedisKeyScanResultVO scanKeys(RedisKeyScanRequest request) {
        DataSource config = getConfig(request.getDataSourceId());
        RedisCommands<String, String> commands = connectionManager.getCommands(config, request.getDb());

        ScanArgs scanArgs = ScanArgs.Builder.limit(request.getCount());
        if (request.getPattern() != null && !request.getPattern().isBlank()) {
            scanArgs.match(request.getPattern());
        }

        ScanCursor cursor = ScanCursor.of(String.valueOf(request.getCursor()));
        io.lettuce.core.KeyScanCursor<String> result = commands.scan(cursor, scanArgs);

        List<RedisKeyInfoVO> keys = new ArrayList<>();
        for (String key : result.getKeys()) {
            RedisKeyInfoVO info = new RedisKeyInfoVO();
            info.setKey(key);
            info.setType(commands.type(key));
            info.setTtl(commands.ttl(key));
            keys.add(info);
        }

        RedisKeyScanResultVO vo = new RedisKeyScanResultVO();
        vo.setKeys(keys);
        long nextCursor = result.getCursor() == null ? 0 : Long.parseLong(result.getCursor());
        vo.setCursor(nextCursor);
        vo.setFinished(nextCursor == 0);
        return vo;
    }

    @Override
    public RedisKeyDetailVO getKeyDetail(RedisKeyDetailRequest request) {
        DataSource config = getConfig(request.getDataSourceId());
        RedisCommands<String, String> commands = connectionManager.getCommands(config, request.getDb());
        String key = request.getKey();

        RedisKeyDetailVO detail = new RedisKeyDetailVO();
        detail.setKey(key);
        detail.setType(commands.type(key));
        detail.setTtl(commands.ttl(key));

        switch (detail.getType()) {
            case "string" -> detail.setValue(commands.get(key));
            case "hash" -> detail.setValue(commands.hgetall(key));
            case "list" -> detail.setValue(commands.lrange(key, 0, -1));
            case "set" -> detail.setValue(new ArrayList<>(commands.smembers(key)));
            case "zset" -> {
                List<Map<String, Object>> members = new ArrayList<>();
                commands.zrangeWithScores(key, 0, -1).forEach(sv -> {
                    Map<String, Object> m = new LinkedHashMap<>();
                    m.put("member", sv.getValue());
                    m.put("score", sv.getScore());
                    members.add(m);
                });
                detail.setValue(members);
            }
            case "stream" -> {
                List<Map<String, Object>> entries = new ArrayList<>();
                commands.xrange(key, io.lettuce.core.Range.unbounded()).forEach(entry -> {
                    Map<String, Object> m = new LinkedHashMap<>();
                    m.put("id", entry.getId());
                    m.put("body", entry.getBody());
                    entries.add(m);
                });
                detail.setValue(entries);
            }
            default -> detail.setValue(null);
        }
        return detail;
    }

    @Override
    public NoSqlResultVO execute(RedisExecuteRequest request) {
        long start = System.currentTimeMillis();
        DataSource config = getConfig(request.getDataSourceId());

        // 检查是否允许写操作
        boolean allowWrite = isWriteAllowed(config);

        String command = request.getCommand().trim();
        if (command.isBlank()) {
            return NoSqlResultVO.error("命令不能为空");
        }

        // 解析命令
        List<String> tokens = parseCommand(command);
        if (tokens.isEmpty()) {
            return NoSqlResultVO.error("无法解析命令");
        }
        String cmd = tokens.get(0).toUpperCase();

        // 高危命令安全检查（无论 allowWrite 如何，默认都禁止）
        boolean allowDangerous = false;
        try {
            if (config.getProperties() != null && !config.getProperties().isBlank()) {
                JsonNode props = objectMapper.readTree(config.getProperties());
                allowDangerous = props.has("allowDangerous") && props.get("allowDangerous").asBoolean(false);
            }
        } catch (Exception ignored) {}
        if (!allowDangerous && DANGEROUS_COMMANDS.contains(cmd)) {
            return NoSqlResultVO.error("高危命令 '" + cmd + "' 已被禁用。可在连接属性的 properties JSON 中设置 allowDangerous=true 开启（仅限测试环境）。");
        }

        // 写命令安全检查
        if (!allowWrite && WRITE_COMMANDS.contains(cmd)) {
            return NoSqlResultVO.error("写命令 '" + cmd + "' 已被禁用。可在连接属性的 properties JSON 中设置 allowWrite=true 开启。");
        }

        try {
            RedisCommands<String, String> commands = connectionManager.getCommands(config, request.getDb());
            Object result = executeRedisCommand(commands, tokens);

            List<Map<String, Object>> data = new ArrayList<>();
            Map<String, Object> row = new LinkedHashMap<>();
            row.put("result", result);
            data.add(row);

            return NoSqlResultVO.success(List.of("result"), data, System.currentTimeMillis() - start);
        } catch (Exception e) {
            log.warn("Redis execute error: {}", e.getMessage(), e);
            return NoSqlResultVO.error("执行失败: " + e.getMessage());
        }
    }

    @Override
    public RedisKeyDetailVO updateKey(RedisKeyUpdateRequest request) {
        DataSource config = getConfig(request.getDataSourceId());
        if (!isWriteAllowed(config)) {
            throw new BusinessException(403, "Redis 写操作已禁用。可在连接属性的 properties JSON 中设置 allowWrite=true 开启。");
        }

        RedisCommands<String, String> commands = connectionManager.getCommands(config, request.getDb());
        String key = request.getKey();
        String requestedType = normalizeRedisType(request.getType());
        String currentType = commands.type(key);
        if ("none".equals(currentType)) {
            throw new BusinessException("Key 不存在或已过期，请刷新后重试");
        }
        if (!requestedType.equals(currentType)) {
            throw new BusinessException("Key 类型已变化（当前为 " + currentType + "），请刷新后重试");
        }
        if ("stream".equals(requestedType)) {
            throw new BusinessException("Stream 暂不支持原地编辑，请使用 XADD/XDEL 命令操作");
        }

        Long nextTtl = request.getTtl();
        long ttlToRestore = nextTtl == null ? commands.ttl(key) : nextTtl;
        replaceRedisValue(commands, key, requestedType, request.getValue());
        applyTtl(commands, key, ttlToRestore);

        RedisKeyDetailRequest detailRequest = new RedisKeyDetailRequest();
        detailRequest.setDataSourceId(request.getDataSourceId());
        detailRequest.setDb(request.getDb());
        detailRequest.setKey(key);
        return getKeyDetail(detailRequest);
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
        config.setPassword(passwordCrypto.decryptIfPresent(dto.getPassword()));
        config.setProperties(dto.getProperties());
        return connectionManager.testConnection(config);
    }

    private DataSource getConfig(Long dataSourceId) {
        DataSource config = dataSourceService.getById(dataSourceId);
        if (config == null) {
            throw new BusinessException("数据源不存在");
        }
        config.setPassword(passwordCrypto.decryptIfPresent(config.getPassword()));
        return config;
    }

    private boolean isWriteAllowed(DataSource config) {
        try {
            if (config.getProperties() != null && !config.getProperties().isBlank()) {
                JsonNode props = objectMapper.readTree(config.getProperties());
                return props.has("allowWrite") && props.get("allowWrite").asBoolean(false);
            }
        } catch (Exception ignored) {}
        return false;
    }

    private String normalizeRedisType(String type) {
        String t = type == null ? "" : type.trim().toLowerCase(Locale.ROOT);
        return switch (t) {
            case "string", "hash", "list", "set", "zset", "stream" -> t;
            default -> throw new BusinessException("不支持的 Redis 类型: " + type);
        };
    }

    private void replaceRedisValue(RedisCommands<String, String> commands, String key, String type, Object value) {
        if ("string".equals(type)) {
            commands.set(key, value == null ? "" : String.valueOf(value));
            return;
        }

        commands.del(key);
        switch (type) {
            case "hash" -> {
                Map<String, String> map = toStringMap(value);
                if (map.isEmpty()) throw new BusinessException("Redis 不支持空 Hash，请至少保留一个字段");
                if (!map.isEmpty()) commands.hset(key, map);
            }
            case "list" -> {
                List<String> list = toStringList(value);
                if (list.isEmpty()) throw new BusinessException("Redis 不支持空 List，请至少保留一个元素");
                if (!list.isEmpty()) commands.rpush(key, list.toArray(String[]::new));
            }
            case "set" -> {
                List<String> members = toStringList(value);
                if (members.isEmpty()) throw new BusinessException("Redis 不支持空 Set，请至少保留一个 member");
                if (!members.isEmpty()) commands.sadd(key, members.toArray(String[]::new));
            }
            case "zset" -> {
                List<ScoredValue<String>> values = toScoredValues(value);
                if (values.isEmpty()) throw new BusinessException("Redis 不支持空 ZSet，请至少保留一个 member");
                if (!values.isEmpty()) commands.zadd(key, values.toArray(ScoredValue[]::new));
            }
            default -> throw new BusinessException("不支持的 Redis 类型: " + type);
        }
    }

    private void applyTtl(RedisCommands<String, String> commands, String key, long ttl) {
        if ("none".equals(commands.type(key))) return;
        if (ttl > 0) {
            commands.expire(key, ttl);
        } else if (ttl == -1) {
            commands.persist(key);
        }
    }

    @SuppressWarnings("unchecked")
    private Map<String, String> toStringMap(Object value) {
        Map<String, String> result = new LinkedHashMap<>();
        if (value == null) return result;
        if (!(value instanceof Map<?, ?> map)) {
            throw new BusinessException("Hash 值必须是对象");
        }
        for (Map.Entry<?, ?> entry : map.entrySet()) {
            if (entry.getKey() == null) continue;
            result.put(String.valueOf(entry.getKey()), entry.getValue() == null ? "" : String.valueOf(entry.getValue()));
        }
        return result;
    }

    private List<String> toStringList(Object value) {
        List<String> result = new ArrayList<>();
        if (value == null) return result;
        if (!(value instanceof List<?> list)) {
            throw new BusinessException("值必须是数组");
        }
        for (Object item : list) {
            result.add(item == null ? "" : String.valueOf(item));
        }
        return result;
    }

    private List<ScoredValue<String>> toScoredValues(Object value) {
        if (value == null) return List.of();
        if (!(value instanceof List<?> list)) {
            throw new BusinessException("ZSet 值必须是数组");
        }
        List<ScoredValue<String>> values = new ArrayList<>();
        for (Object item : list) {
            if (!(item instanceof Map<?, ?> map)) {
                throw new BusinessException("ZSet 成员必须包含 member 和 score");
            }
            Object member = map.get("member");
            Object score = map.get("score");
            if (member == null) {
                throw new BusinessException("ZSet member 不能为空");
            }
            try {
                values.add(ScoredValue.just(Double.parseDouble(String.valueOf(score)), String.valueOf(member)));
            } catch (Exception e) {
                throw new BusinessException("ZSet score 必须是数字");
            }
        }
        return values;
    }

    private List<String> parseCommand(String command) {
        List<String> tokens = new ArrayList<>();
        StringBuilder current = new StringBuilder();
        boolean inQuotes = false;
        char quoteChar = 0;

        for (char c : command.toCharArray()) {
            if (inQuotes) {
                if (c == quoteChar) {
                    inQuotes = false;
                    tokens.add(current.toString());
                    current = new StringBuilder();
                } else {
                    current.append(c);
                }
            } else {
                if (c == ' ' || c == '\t') {
                    if (!current.isEmpty()) {
                        tokens.add(current.toString());
                        current = new StringBuilder();
                    }
                } else if (c == '"' || c == '\'') {
                    inQuotes = true;
                    quoteChar = c;
                    if (!current.isEmpty()) {
                        tokens.add(current.toString());
                        current = new StringBuilder();
                    }
                } else {
                    current.append(c);
                }
            }
        }
        if (!current.isEmpty()) {
            tokens.add(current.toString());
        }
        return tokens;
    }

    private Object executeRedisCommand(RedisCommands<String, String> commands, List<String> tokens) {
        String cmd = tokens.get(0).toUpperCase();
        String[] args = tokens.subList(1, tokens.size()).toArray(new String[0]);

        return switch (cmd) {
            case "GET" -> commands.get(args[0]);
            case "MGET" -> commands.mget(args);
            case "HGET" -> commands.hget(args[0], args[1]);
            case "HGETALL" -> commands.hgetall(args[0]);
            case "HLEN" -> commands.hlen(args[0]);
            case "HKEYS" -> new ArrayList<>(commands.hkeys(args[0]));
            case "HVALS" -> commands.hvals(args[0]);
            case "HMGET" -> commands.hmget(args[0], Arrays.copyOfRange(args, 1, args.length));
            case "LLEN" -> commands.llen(args[0]);
            case "LRANGE" -> commands.lrange(args[0], Long.parseLong(args[1]), Long.parseLong(args[2]));
            case "LINDEX" -> commands.lindex(args[0], Long.parseLong(args[1]));
            case "SCARD" -> commands.scard(args[0]);
            case "SMEMBERS" -> new ArrayList<>(commands.smembers(args[0]));
            case "SISMEMBER" -> commands.sismember(args[0], args[1]);
            case "ZCARD" -> commands.zcard(args[0]);
            case "ZRANGE" -> {
                if (args.length >= 4 && "WITHSCORES".equalsIgnoreCase(args[args.length - 1])) {
                    yield commands.zrangeWithScores(args[0], Long.parseLong(args[1]), Long.parseLong(args[2]));
                }
                yield commands.zrange(args[0], Long.parseLong(args[1]), Long.parseLong(args[2]));
            }
            case "ZSCORE" -> commands.zscore(args[0], args[1]);
            case "ZREVRANGE" -> commands.zrevrange(args[0], Long.parseLong(args[1]), Long.parseLong(args[2]));
            case "TTL" -> commands.ttl(args[0]);
            case "PTTL" -> commands.pttl(args[0]);
            case "TYPE" -> commands.type(args[0]);
            case "EXISTS" -> commands.exists(args);
            case "DBSIZE" -> commands.dbsize();
            case "INFO" -> args.length > 0 ? commands.info(args[0]) : commands.info();
            case "TIME" -> commands.time();
            case "PING" -> commands.ping();
            case "ECHO" -> commands.echo(args[0]);
            case "SLOWLOG" -> commands.slowlogGet(args.length > 0 ? Integer.parseInt(args[0]) : 10);
            case "CLIENT" -> {
                if (args.length > 0 && "LIST".equalsIgnoreCase(args[0])) {
                    yield commands.clientList();
                }
                throw new UnsupportedOperationException("Unsupported CLIENT subcommand");
            }
            case "CONFIG" -> {
                if (args.length > 0 && "GET".equalsIgnoreCase(args[0]) && args.length > 1) {
                    yield commands.configGet(args[1]);
                }
                throw new UnsupportedOperationException("Unsupported CONFIG subcommand");
            }
            case "SCAN" -> {
                long cursor = args.length > 0 ? Long.parseLong(args[0]) : 0;
                ScanArgs scanArgs = ScanArgs.Builder.limit(100);
                if (args.length > 2 && "MATCH".equalsIgnoreCase(args[1])) {
                    scanArgs.match(args[2]);
                }
                if (args.length > 4 && "COUNT".equalsIgnoreCase(args[3])) {
                    scanArgs.limit(Long.parseLong(args[4]));
                }
                yield commands.scan(ScanCursor.of(String.valueOf(cursor)), scanArgs);
            }
            case "KEYS" -> new ArrayList<>(commands.keys(args[0]));
            // String write commands
            case "SET" -> {
                if (args.length == 2) yield commands.set(args[0], args[1]);
                if (args.length >= 4 && "EX".equalsIgnoreCase(args[2])) yield commands.setex(args[0], Long.parseLong(args[3]), args[1]);
                yield commands.set(args[0], args[1]);
            }
            case "SETEX" -> commands.setex(args[0], Long.parseLong(args[1]), args[2]);
            case "SETNX" -> commands.setnx(args[0], args[1]);
            case "MSET" -> commands.mset(java.util.stream.IntStream.range(0, args.length / 2).boxed().collect(java.util.LinkedHashMap::new, (m, i) -> m.put(args[i * 2], args[i * 2 + 1]), java.util.LinkedHashMap::putAll));
            case "DEL" -> commands.del(args);
            case "UNLINK" -> commands.unlink(args);
            // String read commands
            case "STRLEN" -> commands.strlen(args[0]);
            case "APPEND" -> commands.append(args[0], args[1]);
            case "GETRANGE" -> commands.getrange(args[0], Long.parseLong(args[1]), Long.parseLong(args[2]));
            case "INCR" -> commands.incr(args[0]);
            case "DECR" -> commands.decr(args[0]);
            case "INCRBY" -> commands.incrby(args[0], Long.parseLong(args[1]));
            case "DECRBY" -> commands.decrby(args[0], Long.parseLong(args[1]));
            // List write commands
            case "LPUSH" -> commands.lpush(args[0], Arrays.copyOfRange(args, 1, args.length));
            case "RPUSH" -> commands.rpush(args[0], Arrays.copyOfRange(args, 1, args.length));
            case "LPOP" -> commands.lpop(args[0]);
            case "RPOP" -> commands.rpop(args[0]);
            case "LREM" -> commands.lrem(args[0], Long.parseLong(args[1]), args[2]);
            case "LTRIM" -> commands.ltrim(args[0], Long.parseLong(args[1]), Long.parseLong(args[2]));
            case "LSET" -> commands.lset(args[0], Long.parseLong(args[1]), args[2]);
            case "RPOPLPUSH" -> commands.rpoplpush(args[0], args[1]);
            // Set write commands
            case "SADD" -> commands.sadd(args[0], Arrays.copyOfRange(args, 1, args.length));
            case "SREM" -> commands.srem(args[0], Arrays.copyOfRange(args, 1, args.length));
            case "SPOP" -> commands.spop(args[0]);
            case "SMOVE" -> commands.smove(args[0], args[1], args[2]);
            case "SRANDMEMBER" -> commands.srandmember(args[0], args.length > 1 ? Long.parseLong(args[1]) : 1);
            // Hash write commands
            case "HSET" -> {
                if (args.length == 3) {
                    yield commands.hset(args[0], args[1], args[2]);
                }
                java.util.Map<String, String> map = new java.util.LinkedHashMap<>();
                for (int i = 1; i < args.length; i += 2) {
                    if (i + 1 < args.length) map.put(args[i], args[i + 1]);
                }
                yield commands.hset(args[0], map);
            }
            case "HMSET" -> {
                java.util.Map<String, String> map = new java.util.LinkedHashMap<>();
                for (int i = 1; i < args.length; i += 2) {
                    if (i + 1 < args.length) map.put(args[i], args[i + 1]);
                }
                yield commands.hmset(args[0], map);
            }
            case "HSETNX" -> commands.hsetnx(args[0], args[1], args[2]);
            case "HDEL" -> commands.hdel(args[0], Arrays.copyOfRange(args, 1, args.length));
            case "HINCRBY" -> commands.hincrby(args[0], args[1], Long.parseLong(args[2]));
            case "HINCRBYFLOAT" -> commands.hincrbyfloat(args[0], args[1], Double.parseDouble(args[2]));
            // Hash read commands
            case "HEXISTS" -> commands.hexists(args[0], args[1]);
            case "HSCAN" -> {
                long cursor = args.length > 0 ? Long.parseLong(args[0]) : 0;
                ScanArgs scanArgs = ScanArgs.Builder.limit(100);
                if (args.length > 2 && "MATCH".equalsIgnoreCase(args[1])) scanArgs.match(args[2]);
                yield commands.hscan(args[0], ScanCursor.of(String.valueOf(cursor)), scanArgs);
            }
            // ZSet write commands
            case "ZADD" -> {
                List<ScoredValue<String>> values = new ArrayList<>();
                for (int i = 1; i < args.length; i += 2) {
                    if (i + 1 < args.length) values.add(ScoredValue.just(Double.parseDouble(args[i]), args[i + 1]));
                }
                yield commands.zadd(args[0], values.toArray(ScoredValue[]::new));
            }
            case "ZREM" -> commands.zrem(args[0], Arrays.copyOfRange(args, 1, args.length));
            case "ZINCRBY" -> commands.zincrby(args[0], Double.parseDouble(args[1]), args[2]);
            case "ZREMRANGEBYRANK" -> commands.zremrangebyrank(args[0], Long.parseLong(args[1]), Long.parseLong(args[2]));
            case "ZREMRANGEBYSCORE" -> commands.zremrangebyscore(args[0], io.lettuce.core.Range.create(Double.parseDouble(args[1]), Double.parseDouble(args[2])));
            // ZSet read commands
            case "ZCOUNT" -> commands.zcount(args[0], io.lettuce.core.Range.unbounded());
            case "ZRANGEBYSCORE" -> {
                if (args.length >= 4 && "WITHSCORES".equalsIgnoreCase(args[args.length - 1])) {
                    yield commands.zrangebyscoreWithScores(args[0], io.lettuce.core.Range.create(Double.parseDouble(args[1]), Double.parseDouble(args[2])));
                }
                yield commands.zrangebyscore(args[0], io.lettuce.core.Range.create(Double.parseDouble(args[1]), Double.parseDouble(args[2])));
            }
            case "ZREVRANGEBYSCORE" -> commands.zrevrangebyscore(args[0], io.lettuce.core.Range.create(Double.parseDouble(args[1]), Double.parseDouble(args[2])));
            case "ZRANK" -> commands.zrank(args[0], args[1]);
            case "ZREVRANK" -> commands.zrevrank(args[0], args[1]);
            // Expiration
            case "EXPIRE" -> commands.expire(args[0], Long.parseLong(args[1]));
            case "PEXPIRE" -> commands.pexpire(args[0], Long.parseLong(args[1]));
            case "EXPIREAT" -> commands.expireat(args[0], Long.parseLong(args[1]));
            case "PERSIST" -> commands.persist(args[0]);
            default -> throw new UnsupportedOperationException("Unsupported command: " + cmd);
        };
    }
}
