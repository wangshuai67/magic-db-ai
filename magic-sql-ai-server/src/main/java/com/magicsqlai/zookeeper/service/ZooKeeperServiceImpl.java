package com.magicsqlai.zookeeper.service;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.magicsqlai.common.BusinessException;
import com.magicsqlai.dto.DataSourceDTO;
import com.magicsqlai.entity.DataSource;
import com.magicsqlai.enums.DbTypeEnum;
import com.magicsqlai.service.NativeDataSourceResolver;
import com.magicsqlai.zookeeper.config.ZooKeeperConnectionManager;
import com.magicsqlai.zookeeper.dto.ZooKeeperChildrenRequest;
import com.magicsqlai.zookeeper.dto.ZooKeeperCreateNodeRequest;
import com.magicsqlai.zookeeper.dto.ZooKeeperDeleteNodeRequest;
import com.magicsqlai.zookeeper.dto.ZooKeeperNodeRequest;
import com.magicsqlai.zookeeper.dto.ZooKeeperUpdateNodeRequest;
import com.magicsqlai.zookeeper.exception.ZooKeeperVersionConflictException;
import com.magicsqlai.zookeeper.vo.ZooKeeperChildVO;
import com.magicsqlai.zookeeper.vo.ZooKeeperChildrenPageVO;
import com.magicsqlai.zookeeper.vo.ZooKeeperNodeVO;
import com.magicsqlai.zookeeper.vo.ZooKeeperStatVO;
import com.magicsqlai.zookeeper.vo.ZooKeeperUpdateResultVO;
import lombok.RequiredArgsConstructor;
import org.apache.curator.framework.CuratorFramework;
import org.apache.curator.framework.api.transaction.CuratorOp;
import org.apache.zookeeper.CreateMode;
import org.apache.zookeeper.KeeperException;
import org.apache.zookeeper.common.PathUtils;
import org.apache.zookeeper.data.Stat;
import org.springframework.stereotype.Service;

import java.nio.ByteBuffer;
import java.nio.CharBuffer;
import java.nio.charset.CharacterCodingException;
import java.nio.charset.CodingErrorAction;
import java.nio.charset.StandardCharsets;
import java.util.ArrayDeque;
import java.util.ArrayList;
import java.util.Base64;
import java.util.Collections;
import java.util.Comparator;
import java.util.Deque;
import java.util.List;
import java.util.Locale;

@Service
@RequiredArgsConstructor
public class ZooKeeperServiceImpl implements ZooKeeperService {

    static final int DEFAULT_CHILD_LIMIT = 200;
    static final int MAX_CHILD_LIMIT = 1000;
    static final int MAX_RECURSIVE_DELETE_NODES = 512;
    static final long MAX_RECURSIVE_DELETE_REQUEST_BYTES = 512L * 1024L;
    static final String UTF8_ENCODING = "UTF8";
    static final String BASE64_ENCODING = "BASE64";
    static final String PROD_CONFIRMATION = "UPDATE PROD";

    private static final int ESTIMATED_DELETE_OPERATION_OVERHEAD_BYTES = 64;
    private static final int ESTIMATED_MULTI_TERMINATOR_BYTES = 64;
    private static final String ROOT_PATH = "/";

    private final ZooKeeperConnectionManager connectionManager;
    private final NativeDataSourceResolver dataSourceResolver;
    private final ObjectMapper objectMapper;

    @Override
    public boolean testConnection(Long dataSourceId) {
        return connectionManager.testConnection(resolveSaved(dataSourceId));
    }

    @Override
    public boolean testConnection(DataSourceDTO dataSource) {
        return connectionManager.testConnection(resolve(dataSource));
    }

    @Override
    public ZooKeeperChildrenPageVO children(ZooKeeperChildrenRequest request) {
        String path = normalizePath(request.getPath());
        int limit = normalizeLimit(request.getLimit());
        String lastSeenChild = decodeContinuation(request.getContinuationToken(), request.getDataSourceId(), path);
        DataSource config = resolveSaved(request.getDataSourceId());
        try {
            List<String> allChildren = new ArrayList<>(connectionManager.getConnection(config)
                    .getChildren().forPath(path));
            Collections.sort(allChildren);

            int start = firstAfter(allChildren, lastSeenChild);
            int end = Math.min(start + limit, allChildren.size());
            List<ZooKeeperChildVO> page = allChildren.subList(start, end).stream()
                    .map(name -> new ZooKeeperChildVO(name, childPath(path, name)))
                    .toList();

            ZooKeeperChildrenPageVO result = new ZooKeeperChildrenPageVO();
            result.setPath(path);
            result.setChildren(page);
            result.setHasMore(end < allChildren.size());
            if (result.isHasMore() && !page.isEmpty()) {
                result.setNextContinuationToken(encodeContinuation(
                        request.getDataSourceId(), path, page.get(page.size() - 1).getName()));
            }
            return result;
        } catch (KeeperException.NoNodeException e) {
            throw new BusinessException(404, "ZooKeeper node not found: " + path);
        } catch (KeeperException e) {
            throw zookeeperFailure("list children", path, e);
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
            throw new BusinessException("Interrupted while listing ZooKeeper children", e);
        } catch (Exception e) {
            throw operationFailure("list children", path, e);
        }
    }

    @Override
    public ZooKeeperNodeVO readNode(ZooKeeperNodeRequest request) {
        String path = normalizePath(request.getPath());
        DataSource config = resolveSaved(request.getDataSourceId());
        Stat stat = new Stat();
        try {
            byte[] data = connectionManager.getConnection(config).getData().storingStatIn(stat).forPath(path);
            EncodedPayload payload = encodeForRead(data);
            ZooKeeperNodeVO result = new ZooKeeperNodeVO();
            result.setPath(path);
            result.setEncoding(payload.encoding());
            result.setPayload(payload.payload());
            result.setStat(ZooKeeperStatVO.from(stat));
            return result;
        } catch (KeeperException.NoNodeException e) {
            throw new BusinessException(404, "ZooKeeper node not found: " + path);
        } catch (KeeperException e) {
            throw zookeeperFailure("read node", path, e);
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
            throw new BusinessException("Interrupted while reading ZooKeeper node", e);
        } catch (Exception e) {
            throw operationFailure("read node", path, e);
        }
    }

    @Override
    public void createNode(ZooKeeperCreateNodeRequest request) {
        String path = normalizePath(request.getPath());
        byte[] payload = decodePayload(request.getPayload(), request.getEncoding());
        DataSource config = resolveSaved(request.getDataSourceId());
        enforceWriteGates(config, request.getProductionConfirmation(), path);
        try {
            CuratorFramework client = connectionManager.getConnection(config);
            if (request.isCreateParents()) {
                client.create()
                        .creatingParentsIfNeeded()
                        .withMode(CreateMode.PERSISTENT)
                        .forPath(path, payload);
            } else {
                client.create()
                        .withMode(CreateMode.PERSISTENT)
                        .forPath(path, payload);
            }
        } catch (KeeperException.NodeExistsException e) {
            throw new BusinessException(409, "ZooKeeper node already exists: " + path);
        } catch (KeeperException.NoNodeException e) {
            throw new BusinessException(404, "ZooKeeper parent node not found for: " + path);
        } catch (KeeperException e) {
            throw zookeeperFailure("create node", path, e);
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
            throw new BusinessException("Interrupted while creating ZooKeeper node", e);
        } catch (Exception e) {
            throw operationFailure("create node", path, e);
        }
    }

    @Override
    public ZooKeeperUpdateResultVO updateNode(ZooKeeperUpdateNodeRequest request) {
        String path = normalizePath(request.getPath());
        int expectedVersion = normalizeExpectedVersion(request.getExpectedVersion());
        byte[] payload = decodePayload(request.getPayload(), request.getEncoding());
        DataSource config = resolveSaved(request.getDataSourceId());
        enforceWriteGates(config, request.getProductionConfirmation(), path);
        try {
            CuratorFramework client = connectionManager.getConnection(config);
            Stat stat = client.setData()
                    .withVersion(expectedVersion)
                    .forPath(path, payload);
            ZooKeeperUpdateResultVO result = new ZooKeeperUpdateResultVO();
            result.setPath(path);
            result.setStat(ZooKeeperStatVO.from(stat));
            return result;
        } catch (KeeperException.BadVersionException e) {
            throw versionConflict(config, path, expectedVersion);
        } catch (KeeperException.NoNodeException e) {
            throw new BusinessException(404, "ZooKeeper node not found: " + path);
        } catch (KeeperException e) {
            throw zookeeperFailure("update node", path, e);
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
            throw new BusinessException("Interrupted while updating ZooKeeper node", e);
        } catch (Exception e) {
            throw operationFailure("update node", path, e);
        }
    }

    @Override
    public void deleteNode(ZooKeeperDeleteNodeRequest request) {
        String path = normalizePath(request.getPath());
        int expectedVersion = normalizeExpectedVersion(request.getExpectedVersion());
        if (ROOT_PATH.equals(path)) {
            throw new BusinessException(400, "ZooKeeper root node cannot be deleted");
        }
        DataSource config = resolveSaved(request.getDataSourceId());
        enforceWriteGates(config, request.getProductionConfirmation(), path);
        List<VersionedPath> snapshot = List.of();
        try {
            CuratorFramework client = connectionManager.getConnection(config);
            if (request.isRecursive()) {
                snapshot = collectSubtree(client, path);
                deleteSubtreeTransaction(client, path, expectedVersion, snapshot);
            } else {
                client.delete()
                        .withVersion(expectedVersion)
                        .forPath(path);
            }
        } catch (KeeperException.BadVersionException e) {
            throw recursiveVersionConflict(config, path, expectedVersion, snapshot, e);
        } catch (KeeperException.NoNodeException e) {
            String failedPath = e.getPath() == null ? path : e.getPath();
            if (request.isRecursive()) {
                throw new BusinessException(404,
                        "ZooKeeper subtree changed or node no longer exists during recursive delete: " + failedPath);
            }
            throw new BusinessException(404, "ZooKeeper node not found: " + failedPath);
        } catch (KeeperException.NotEmptyException e) {
            String failedPath = e.getPath() == null ? path : e.getPath();
            if (request.isRecursive()) {
                throw new BusinessException(409,
                        "ZooKeeper subtree changed during recursive delete; node is not empty: " + failedPath);
            }
            throw new BusinessException(409,
                    "ZooKeeper node has children; set recursive=true to delete recursively: " + failedPath);
        } catch (KeeperException e) {
            throw zookeeperFailure("delete node", path, e);
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
            throw new BusinessException("Interrupted while deleting ZooKeeper node", e);
        } catch (BusinessException e) {
            throw e;
        } catch (Exception e) {
            throw operationFailure("delete node", path, e);
        }
    }

    static String normalizePath(String rawPath) {
        if (rawPath == null || rawPath.isBlank()) {
            throw new BusinessException(400, "ZooKeeper path is required");
        }
        try {
            PathUtils.validatePath(rawPath);
            return rawPath;
        } catch (IllegalArgumentException e) {
            throw new BusinessException(400, "Invalid ZooKeeper path: " + e.getMessage());
        }
    }

    static int normalizeLimit(Integer limit) {
        if (limit == null) {
            return DEFAULT_CHILD_LIMIT;
        }
        if (limit < 1 || limit > MAX_CHILD_LIMIT) {
            throw new BusinessException(400,
                    "ZooKeeper child limit must be between 1 and " + MAX_CHILD_LIMIT);
        }
        return limit;
    }

    static int normalizeExpectedVersion(Integer expectedVersion) {
        if (expectedVersion == null || expectedVersion < 0) {
            throw new BusinessException(400, "ZooKeeper expectedVersion must be non-negative");
        }
        return expectedVersion;
    }

    static EncodedPayload encodeForRead(byte[] data) {
        byte[] safe = data == null ? new byte[0] : data;
        try {
            CharBuffer decoded = StandardCharsets.UTF_8.newDecoder()
                    .onMalformedInput(CodingErrorAction.REPORT)
                    .onUnmappableCharacter(CodingErrorAction.REPORT)
                    .decode(ByteBuffer.wrap(safe));
            return new EncodedPayload(UTF8_ENCODING, decoded.toString());
        } catch (CharacterCodingException e) {
            return new EncodedPayload(BASE64_ENCODING, Base64.getEncoder().encodeToString(safe));
        }
    }

    static byte[] decodePayload(String payload, String encoding) {
        if (payload == null) {
            throw new BusinessException(400, "ZooKeeper payload is required");
        }
        String normalized = encoding == null ? "" : encoding.trim().toUpperCase(Locale.ROOT)
                .replace("-", "").replace("_", "");
        return switch (normalized) {
            case "UTF8" -> encodeUtf8(payload);
            case "BASE64" -> decodeBase64(payload);
            default -> throw new BusinessException(400,
                    "ZooKeeper payload encoding must be UTF8 or BASE64");
        };
    }

    private static byte[] encodeUtf8(String value) {
        try {
            ByteBuffer encoded = StandardCharsets.UTF_8.newEncoder()
                    .onMalformedInput(CodingErrorAction.REPORT)
                    .onUnmappableCharacter(CodingErrorAction.REPORT)
                    .encode(CharBuffer.wrap(value));
            byte[] bytes = new byte[encoded.remaining()];
            encoded.get(bytes);
            return bytes;
        } catch (CharacterCodingException e) {
            throw new BusinessException(400, "ZooKeeper UTF8 payload is invalid");
        }
    }

    private static byte[] decodeBase64(String value) {
        try {
            return Base64.getDecoder().decode(value);
        } catch (IllegalArgumentException e) {
            throw new BusinessException(400, "ZooKeeper BASE64 payload is invalid");
        }
    }

    static long estimateDeleteOperationBytes(String path) {
        return ESTIMATED_DELETE_OPERATION_OVERHEAD_BYTES
                + path.getBytes(StandardCharsets.UTF_8).length;
    }

    static void enforceRecursiveDeleteLimits(int nodeCount, long estimatedRequestBytes) {
        if (nodeCount > MAX_RECURSIVE_DELETE_NODES) {
            throw new BusinessException(413,
                    "ZooKeeper recursive delete exceeds atomic transaction node limit: "
                            + nodeCount + " > " + MAX_RECURSIVE_DELETE_NODES);
        }
        if (estimatedRequestBytes > MAX_RECURSIVE_DELETE_REQUEST_BYTES) {
            throw new BusinessException(413,
                    "ZooKeeper recursive delete exceeds estimated atomic transaction request limit: "
                            + estimatedRequestBytes + " bytes > "
                            + MAX_RECURSIVE_DELETE_REQUEST_BYTES + " bytes");
        }
    }

    List<VersionedPath> collectSubtree(CuratorFramework client, String rootPath) throws Exception {
        List<VersionedPath> snapshot = new ArrayList<>();
        Deque<PathDepth> pending = new ArrayDeque<>();
        int discoveredNodes = 1;
        long estimatedRequestBytes = ESTIMATED_MULTI_TERMINATOR_BYTES
                + estimateDeleteOperationBytes(rootPath);
        enforceRecursiveDeleteLimits(discoveredNodes, estimatedRequestBytes);
        pending.push(new PathDepth(rootPath, 0));
        while (!pending.isEmpty()) {
            PathDepth current = pending.pop();
            Stat stat = new Stat();
            List<String> children = client.getChildren()
                    .storingStatIn(stat)
                    .forPath(current.path());
            snapshot.add(new VersionedPath(current.path(), stat.getVersion(), current.depth()));
            for (String child : children) {
                String path = childPath(current.path(), child);
                discoveredNodes++;
                estimatedRequestBytes += estimateDeleteOperationBytes(path);
                enforceRecursiveDeleteLimits(discoveredNodes, estimatedRequestBytes);
                pending.push(new PathDepth(path, current.depth() + 1));
            }
        }
        snapshot.sort(Comparator.comparingInt(VersionedPath::depth).reversed());
        return snapshot;
    }

    private void deleteSubtreeTransaction(CuratorFramework client,
                                          String rootPath,
                                          int rootExpectedVersion,
                                          List<VersionedPath> snapshot) throws Exception {
        long estimatedRequestBytes = ESTIMATED_MULTI_TERMINATOR_BYTES;
        for (VersionedPath node : snapshot) {
            estimatedRequestBytes += estimateDeleteOperationBytes(node.path());
        }
        enforceRecursiveDeleteLimits(snapshot.size(), estimatedRequestBytes);

        List<CuratorOp> operations = new ArrayList<>(snapshot.size());
        for (VersionedPath node : snapshot) {
            int expectedVersion = rootPath.equals(node.path()) ? rootExpectedVersion : node.version();
            operations.add(client.transactionOp()
                    .delete()
                    .withVersion(expectedVersion)
                    .forPath(node.path()));
        }
        client.transaction().forOperations(operations);
    }

    private void enforceWriteGates(DataSource config, String productionConfirmation, String path) {
        JsonNode properties = properties(config);
        if (!properties.path("allowWrite").asBoolean(false)) {
            throw new BusinessException(403,
                    "ZooKeeper writes are disabled; set allowWrite=true in connection properties");
        }
        if (ROOT_PATH.equals(path) && !properties.path("allowRootWrite").asBoolean(false)) {
            throw new BusinessException(403,
                    "ZooKeeper root writes are disabled; set allowRootWrite=true in connection properties");
        }
        if (isProduction(config) && !PROD_CONFIRMATION.equals(productionConfirmation)) {
            throw new BusinessException(400,
                    "ZooKeeper PROD write confirmation must equal '" + PROD_CONFIRMATION + "'");
        }
    }

    private BusinessException recursiveVersionConflict(DataSource config,
                                                        String rootPath,
                                                        int rootExpectedVersion,
                                                        List<VersionedPath> snapshot,
                                                        KeeperException.BadVersionException cause) {
        if (snapshot.isEmpty()) {
            return versionConflict(config, rootPath, rootExpectedVersion);
        }
        String failedPath = cause.getPath();
        if (failedPath == null) {
            return new BusinessException(409,
                    "ZooKeeper subtree version changed during recursive delete: " + rootPath);
        }
        int failedExpectedVersion = snapshot.stream()
                .filter(node -> failedPath.equals(node.path()))
                .mapToInt(node -> rootPath.equals(node.path()) ? rootExpectedVersion : node.version())
                .findFirst()
                .orElse(rootExpectedVersion);
        return versionConflict(config, failedPath, failedExpectedVersion);
    }

    private ZooKeeperVersionConflictException versionConflict(DataSource config, String path, int expectedVersion) {
        Integer actualVersion = null;
        try {
            Stat current = connectionManager.getConnection(config).checkExists().forPath(path);
            if (current != null) {
                actualVersion = current.getVersion();
            }
        } catch (Exception ignored) {
            // The dedicated conflict remains useful even if the follow-up stat cannot be fetched.
        }
        return new ZooKeeperVersionConflictException(path, expectedVersion, actualVersion);
    }

    private JsonNode properties(DataSource config) {
        if (config.getProperties() == null || config.getProperties().isBlank()) {
            return objectMapper.createObjectNode();
        }
        try {
            JsonNode value = objectMapper.readTree(config.getProperties());
            if (!value.isObject()) {
                throw new BusinessException("ZooKeeper properties must be a JSON object");
            }
            return value;
        } catch (BusinessException e) {
            throw e;
        } catch (Exception e) {
            throw new BusinessException("ZooKeeper properties must be valid JSON", e);
        }
    }

    private boolean isProduction(DataSource config) {
        return config.getEnvironment() != null && "PROD".equalsIgnoreCase(config.getEnvironment().trim());
    }

    private DataSource resolveSaved(Long dataSourceId) {
        return dataSourceResolver.resolveSaved(dataSourceId, zooKeeperType());
    }

    private DataSource resolve(DataSourceDTO dataSource) {
        return dataSourceResolver.resolve(dataSource, zooKeeperType());
    }

    private DbTypeEnum zooKeeperType() {
        try {
            return DbTypeEnum.valueOf("ZOOKEEPER");
        } catch (IllegalArgumentException e) {
            throw new IllegalStateException("DbTypeEnum.ZOOKEEPER integration is required", e);
        }
    }

    private int firstAfter(List<String> children, String lastSeenChild) {
        if (lastSeenChild == null) {
            return 0;
        }
        int index = Collections.binarySearch(children, lastSeenChild);
        return index >= 0 ? index + 1 : -index - 1;
    }

    private String encodeContinuation(Long dataSourceId, String path, String lastSeenChild) {
        try {
            ContinuationToken token = new ContinuationToken(1, dataSourceId, path, lastSeenChild);
            byte[] json = objectMapper.writeValueAsBytes(token);
            return Base64.getUrlEncoder().withoutPadding().encodeToString(json);
        } catch (Exception e) {
            throw new IllegalStateException("Cannot encode ZooKeeper continuation token", e);
        }
    }

    private String decodeContinuation(String encoded, Long dataSourceId, String path) {
        if (encoded == null || encoded.isBlank()) {
            return null;
        }
        try {
            byte[] json = Base64.getUrlDecoder().decode(encoded);
            ContinuationToken token = objectMapper.readValue(json, ContinuationToken.class);
            if (token.version() != 1 || token.dataSourceId() == null || token.lastSeenChild() == null
                    || !token.dataSourceId().equals(dataSourceId) || !path.equals(token.path())
                    || token.lastSeenChild().isEmpty() || token.lastSeenChild().contains("/")) {
                throw new IllegalArgumentException("token context mismatch");
            }
            return token.lastSeenChild();
        } catch (Exception e) {
            throw new BusinessException(400, "Invalid ZooKeeper continuation token");
        }
    }

    private String childPath(String parent, String child) {
        return ROOT_PATH.equals(parent) ? ROOT_PATH + child : parent + ROOT_PATH + child;
    }

    private BusinessException zookeeperFailure(String operation, String path, KeeperException cause) {
        return new BusinessException("Failed to " + operation + " at " + path + ": " + cause.getMessage(), cause);
    }

    private BusinessException operationFailure(String operation, String path, Exception cause) {
        return new BusinessException("Failed to " + operation + " at " + path + ": " + cause.getMessage(), cause);
    }

    record EncodedPayload(String encoding, String payload) {
    }

    record VersionedPath(String path, int version, int depth) {
    }

    private record PathDepth(String path, int depth) {
    }

    record ContinuationToken(int version, Long dataSourceId, String path, String lastSeenChild) {
    }
}
