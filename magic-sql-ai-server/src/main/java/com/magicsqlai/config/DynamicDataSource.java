package com.magicsqlai.config;

import com.alibaba.druid.pool.DruidDataSource;
import com.alibaba.druid.pool.ValidConnectionChecker;
import com.alibaba.druid.pool.vendor.NullExceptionSorter;
import com.magicsqlai.common.BusinessException;
import com.magicsqlai.entity.DataSource;
import com.magicsqlai.enums.DbTypeEnum;
import com.magicsqlai.service.DriverRuntimeService;
import com.magicsqlai.service.SshConfigResolver;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.cache.Cache;
import org.springframework.cache.CacheManager;
import org.springframework.jdbc.core.JdbcTemplate;

import java.sql.Connection;
import java.sql.SQLException;
import java.sql.SQLFeatureNotSupportedException;
import java.sql.Statement;
import java.util.ArrayList;
import java.util.Collection;
import java.util.HashSet;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Properties;
import java.util.Set;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.concurrent.locks.ReentrantReadWriteLock;
import java.util.regex.Pattern;

/**
 * 动态数据源管理器
 */
@Slf4j
public class DynamicDataSource {

    private static final Map<String, javax.sql.DataSource> dataSourceMap = new ConcurrentHashMap<>();
    private static final Map<String, JdbcTemplate> jdbcTemplateMap = new ConcurrentHashMap<>();
    /** poolKey -> effective driverKey; legacy rows fall back to normalized dbType. */
    private static final Map<String, String> poolDriverKeyMap = new ConcurrentHashMap<>();
    private static final Map<String, DriverDrainGate> driverDrainGates = new ConcurrentHashMap<>();
    private static CacheManager cacheManager;
    private static DruidPoolConfig poolConfig = new DruidPoolConfig();
    private static DriverRuntimeService driverRuntimeService;
    private static final Pattern MYSQL_ALLOW_PUBLIC_KEY_RETRIEVAL_PARAM = Pattern.compile(
            "(?i)(?:[?&;])allowPublicKeyRetrieval(?:=|[&;]|$)"
    );
    /** JDBC URL 中 "//authority" 形态（mysql/pg/sqlserver/h2 tcp 等），authority 到 / ? ; 为止 */
    private static final Pattern JDBC_URL_AUTHORITY = Pattern.compile("(//)([^/?;\\s]+)");
    /** Oracle thin 的 "@host:port" 形态（无 // 的 SID 写法） */
    private static final Pattern ORACLE_THIN_HOST_PORT = Pattern.compile("@([\\w.\\-]+):(\\d+)");
    private static final ValidConnectionChecker GENERIC_VALID_CONNECTION_CHECKER = new ValidConnectionChecker() {
        @Override
        public boolean isValidConnection(Connection connection, String validationQuery, int validationQueryTimeout) throws Exception {
            return isConnectionValid(connection, validationQuery, validationQueryTimeout);
        }

        @Override
        public void configFromProperties(Properties properties) {
            // No vendor-specific configuration required.
        }
    };

    private static String dsKey(DataSource config) {
        return dsKey(config, null);
    }

    private static String dsKey(DataSource config, String targetDatabase) {
        String resolved = normalizeTargetDatabase(config, targetDatabase);
        String dbName = (resolved != null && !resolved.isEmpty())
                ? resolved
                : config.getDatabaseName();
        return config.getId() + ":" + (dbName != null && !dbName.isEmpty() ? dbName : "");
    }

    /**
     * 把调用方传来的 targetDatabase 归一成"可以拿去重建 URL 的真实库名"，不能重建的返回 null。
     *
     * 四类不能重建：
     * 1. FLAT（SQLite/DuckDB）：数据库即文件本身，无法通过 URL 切换；元数据层返回伪库名 "main"，
     *    当作真实库名重建 URL 会指向不存在的文件。
     * 2. H2：把当前库名作为 JDBC catalog 暴露出来，但它不是可切换的服务端库；
     *    用这个 catalog 重建会丢掉原始的 file/mem URL，拼出无效的 tcp://host:0。
     * 3. IoTDB Tree model：数据库名是 root 开头的路径过滤条件，不是可切换 catalog；
     *    按路径重建 URL 或连接池会改变已保存端点，并为同一物理库制造无意义的多套连接池。
     * 4. SCHEMA_ONLY（Oracle/DM/Informix/xuguDB 等）：这些方言没有"库"这一层，
     *    getDatabases() 返回的是 schema 列表（见 MetadataServiceImpl#getDatabases 的 SCHEMA_ONLY 分支），
     *    而 URL 模板里的 ${database} 是 SID / 服务名 / 实例名。把 schema 填进去会拼出
     *    jdbc:oracle:thin:@host:1521:MAGIC_TEST 这种指向不存在实例的 URL，连接直接失败
     *    （备份、DDL 导出、数据生成等凡是把库名透传给 getJdbcTemplate 的工具都会中招）。
     *    schema 的切换靠 SQL 里的限定名，不靠换连接，所以这里返回 null，沿用配置里的 URL。
     */
    static String normalizeTargetDatabase(DataSource config, String targetDatabase) {
        if (targetDatabase == null || targetDatabase.isEmpty()) return null;
        try {
            DbTypeEnum dbType = DbTypeEnum.fromName(config.getDbType());
            DbTypeEnum.SchemaStrategy strategy = dbType.getSchemaStrategy();
            if (dbType == DbTypeEnum.H2 || dbType == DbTypeEnum.IOTDB
                    || strategy == DbTypeEnum.SchemaStrategy.FLAT
                    || strategy == DbTypeEnum.SchemaStrategy.SCHEMA_ONLY) {
                return null;
            }
        } catch (IllegalArgumentException ignored) {
            // Unknown database types (for example NoSQL) keep the default behavior.
        }
        return targetDatabase;
    }

    private static final String[] CACHE_NAMES = {"meta-databases", "meta-schemas", "meta-tables", "meta-table-detail", "meta-views", "meta-functions", "meta-procedures", "meta-triggers", "meta-objects", "meta-routine-parameters", "meta-package-members"};

    public static void setCacheManager(CacheManager cm) {
        cacheManager = cm;
    }

    public static void setPoolConfig(DruidPoolConfig config) {
        poolConfig = config;
    }

    public static void setDriverRuntimeService(DriverRuntimeService service) {
        driverRuntimeService = service;
    }

    /** SSH 隧道开启入口；包级可见、可替换仅供测试，生产固定为 SshTunnel::open */
    @FunctionalInterface
    interface SshTunnelOpener {
        int open(DataSource config) throws Exception;
    }

    static SshTunnelOpener sshTunnelOpener = SshTunnel::open;

    @FunctionalInterface
    interface PoolCloseObserver {
        void beforeClose(DruidDataSource pool);
    }

    static PoolCloseObserver poolCloseObserver = pool -> { };

    /**
     * 创建或获取数据源
     */
    public static javax.sql.DataSource getDataSource(DataSource config) throws SQLException {
        return getDataSource(config, null);
    }

    public static javax.sql.DataSource getDataSource(DataSource config, String targetDatabase) throws SQLException {
        DriverDrainGate gate = gateFor(effectiveDriverKey(config));
        if (gate == null) {
            return getOrCreateDataSource(config, targetDatabase, null);
        }
        return gate.withRead(() -> getOrCreateDataSource(config, targetDatabase, gate));
    }

    private static javax.sql.DataSource getOrCreateDataSource(DataSource config, String targetDatabase,
                                                               DriverDrainGate gate) throws SQLException {
        String resolved = normalizeTargetDatabase(config, targetDatabase);
        String key = dsKey(config, resolved);
        javax.sql.DataSource ds = dataSourceMap.get(key);

        if (ds == null) {
            synchronized (DynamicDataSource.class) {
                key = dsKey(config, resolved);
                ds = dataSourceMap.get(key);
                if (ds == null) {
                    DataSource effective = config;
                    if (resolved != null && !resolved.isEmpty()
                            && (!resolved.equals(config.getDatabaseName())
                                || !urlTargetsDatabase(config, resolved))) {
                        // 第二个条件修的是：配置里的 URL 本身没带库路径（如
                        // jdbc:mysql://host:3306?useSSL=false），此时 resolved 等于
                        // config.getDatabaseName()，旧逻辑直接跳过重建，连接落到"未选择库"，
                        // SHOW TABLES 报 No database selected。
                        effective = copyWithDatabase(config, resolved);
                    }
                    ds = createDataSource(effective, gate);
                    dataSourceMap.put(key, ds);
                    jdbcTemplateMap.put(key, new JdbcTemplate(ds));
                    String driverKey = effectiveDriverKey(config);
                    if (!driverKey.isBlank()) {
                        poolDriverKeyMap.put(key, driverKey);
                    }
                }
            }
        }

        return ds;
    }

    /**
     * 获取 JdbcTemplate
     */
    public static JdbcTemplate getJdbcTemplate(DataSource config) throws SQLException {
        return getJdbcTemplate(config, null);
    }

    public static JdbcTemplate getJdbcTemplate(DataSource config, String targetDatabase) throws SQLException {
        String key = dsKey(config, targetDatabase);
        getDataSource(config, targetDatabase);
        return jdbcTemplateMap.get(key);
    }

    /**
     * 移除数据源（清理该ID下所有数据库的连接池）
     */
    public static void removeDataSource(Long id) {
        SshTunnel.close(id);
        evictCacheForDataSource(id);

        String prefix = id + ":";
        List<DruidDataSource> poolsToClose = new ArrayList<>();
        dataSourceMap.forEach((key, ds) -> {
            if (key.startsWith(prefix) && dataSourceMap.remove(key, ds)) {
                jdbcTemplateMap.remove(key);
                poolDriverKeyMap.remove(key);
                if (ds instanceof DruidDataSource druid) {
                    poolsToClose.add(druid);
                }
            }
        });
        poolsToClose.forEach(DynamicDataSource::closeQuietly);
        log.info("Removed data source: {} (all databases)", id);
    }

    /**
     * Marks one dynamic driver as draining and waits for all in-flight pool lookups/borrows to finish.
     * The returned session owns the write lock until {@link DriverDrain#close()}.
     */
    public static DriverDrain beginDriverDrain(String driverKey) {
        String normalized = normalizeDriverKey(driverKey);
        if (normalized.isBlank()) {
            throw new BusinessException("驱动标识不能为空");
        }
        DriverDrainGate gate = driverDrainGates.computeIfAbsent(normalized, ignored -> new DriverDrainGate(normalized));
        gate.beginDrain();
        return new DriverDrain(normalized, gate);
    }

    public static final class DriverDrain implements AutoCloseable {
        private final String driverKey;
        private final DriverDrainGate gate;
        private boolean closed;

        private DriverDrain(String driverKey, DriverDrainGate gate) {
            this.driverKey = driverKey;
            this.gate = gate;
        }

        public int activeConnections(Long dataSourceId) {
            if (dataSourceId == null) return 0;
            String prefix = dataSourceId + ":";
            int total = 0;
            for (Map.Entry<String, javax.sql.DataSource> entry : dataSourceMap.entrySet()) {
                if (entry.getKey().startsWith(prefix)
                        && driverKey.equals(poolDriverKeyMap.get(entry.getKey()))
                        && entry.getValue() instanceof DruidDataSource druid) {
                    total += druid.getActiveCount();
                }
            }
            return total;
        }

        /** Removes map visibility before closing pools. SSH tunnels are deliberately untouched. */
        public void closePoolsAndEvictCaches(Collection<Long> boundDataSourceIds) {
            Set<Long> cacheIds = new HashSet<>();
            if (boundDataSourceIds != null) {
                boundDataSourceIds.stream().filter(java.util.Objects::nonNull).forEach(cacheIds::add);
            }
            List<DruidDataSource> poolsToClose = new ArrayList<>();
            poolDriverKeyMap.forEach((poolKey, indexedDriverKey) -> {
                if (!driverKey.equals(indexedDriverKey)) return;
                javax.sql.DataSource pool = dataSourceMap.remove(poolKey);
                jdbcTemplateMap.remove(poolKey);
                poolDriverKeyMap.remove(poolKey, indexedDriverKey);
                Long id = dataSourceIdFromPoolKey(poolKey);
                if (id != null) cacheIds.add(id);
                if (pool instanceof DruidDataSource druid) {
                    poolsToClose.add(druid);
                }
            });
            poolsToClose.forEach(DynamicDataSource::closeQuietly);
            cacheIds.forEach(DynamicDataSource::evictCacheForDataSource);
            log.info("Drained {} JDBC pools for driverKey={}", poolsToClose.size(), driverKey);
        }

        @Override
        public void close() {
            if (closed) return;
            closed = true;
            gate.endDrain();
        }
    }

    private static DriverDrainGate gateFor(String driverKey) {
        String normalized = normalizeDriverKey(driverKey);
        return normalized.isBlank()
                ? null
                : driverDrainGates.computeIfAbsent(normalized, ignored -> new DriverDrainGate(normalized));
    }

    private static String normalizeDriverKey(String value) {
        return value == null ? "" : value.trim().toLowerCase(Locale.ROOT).replace('_', '-');
    }

    private static String effectiveDriverKey(DataSource config) {
        if (config == null) {
            return "";
        }
        String explicit = normalizeDriverKey(config.getDriverKey());
        return explicit.isBlank() ? normalizeDriverKey(config.getDbType()) : explicit;
    }

    private static Long dataSourceIdFromPoolKey(String poolKey) {
        if (poolKey == null) return null;
        int separator = poolKey.indexOf(':');
        if (separator <= 0) return null;
        try {
            return Long.valueOf(poolKey.substring(0, separator));
        } catch (NumberFormatException ignored) {
            return null;
        }
    }

    private static final class DriverDrainGate {
        private final String driverKey;
        private final AtomicBoolean draining = new AtomicBoolean();
        private final ReentrantReadWriteLock lock = new ReentrantReadWriteLock(true);

        private DriverDrainGate(String driverKey) {
            this.driverKey = driverKey;
        }

        private <T> T withRead(SqlSupplier<T> action) throws SQLException {
            if (draining.get()) {
                throw drainingException();
            }
            lock.readLock().lock();
            try {
                if (draining.get()) {
                    throw drainingException();
                }
                return action.get();
            } finally {
                lock.readLock().unlock();
            }
        }

        private void beginDrain() {
            if (!draining.compareAndSet(false, true)) {
                throw new BusinessException("驱动正在进行运行时切换: " + driverKey);
            }
            boolean locked = false;
            try {
                lock.writeLock().lock();
                locked = true;
            } finally {
                if (!locked) draining.set(false);
            }
        }

        private void endDrain() {
            draining.set(false);
            lock.writeLock().unlock();
        }

        private SQLException drainingException() {
            return new SQLException("驱动正在切换，暂时不能创建或借用连接: " + driverKey);
        }
    }

    @FunctionalInterface
    private interface SqlSupplier<T> {
        T get() throws SQLException;
    }

    private static final class DriverAwareDruidDataSource extends DruidDataSource {
        private final DriverDrainGate gate;

        private DriverAwareDruidDataSource(DriverDrainGate gate) {
            this.gate = gate;
        }

        @Override
        public com.alibaba.druid.pool.DruidPooledConnection getConnection() throws SQLException {
            return gate.withRead(super::getConnection);
        }

        @Override
        public Connection getConnection(String username, String password) throws SQLException {
            return gate.withRead(() -> super.getConnection(username, password));
        }
    }

    static void registerPoolForTest(String poolKey, String driverKey, DruidDataSource pool) {
        dataSourceMap.put(poolKey, pool);
        jdbcTemplateMap.put(poolKey, new JdbcTemplate(pool));
        poolDriverKeyMap.put(poolKey, normalizeDriverKey(driverKey));
    }

    static void resetDriverLifecycleForTest() {
        dataSourceMap.values().stream()
                .filter(DruidDataSource.class::isInstance)
                .map(DruidDataSource.class::cast)
                .forEach(DynamicDataSource::closeQuietly);
        dataSourceMap.clear();
        jdbcTemplateMap.clear();
        poolDriverKeyMap.clear();
        driverDrainGates.clear();
        poolCloseObserver = pool -> { };
    }

    /**
     * 清除指定数据源的元数据缓存
     */
    public static void evictCacheForDataSource(Long dataSourceId) {
        if (cacheManager == null) return;
        String prefix = dataSourceId + ":";
        String tableTriggerPrefix = "tbl:" + prefix;
        for (String cacheName : CACHE_NAMES) {
            Cache cache = cacheManager.getCache(cacheName);
            if (cache == null) continue;
            // meta-databases 的 @Cacheable key 保留 Long 类型，不是 ID 字符串。
            if ("meta-databases".equals(cacheName)) {
                cache.evict(dataSourceId);
            }
            Object nativeCache = cache.getNativeCache();
            if (nativeCache instanceof com.github.benmanes.caffeine.cache.Cache<?, ?> caffeine) {
                caffeine.asMap().keySet().removeIf(key -> {
                    if (key == null) return false;
                    String keyText = key.toString();
                    return key.equals(dataSourceId)
                            || keyText.startsWith(prefix)
                            || keyText.startsWith(tableTriggerPrefix);
                });
            }
        }
        log.debug("Evicted metadata cache for data source: {}", dataSourceId);
    }

    /**
     * 测试连接
     */
    public static boolean testConnection(DataSource config) {
        DruidDataSource testDs = null;
        try {
            testDs = createDataSource(config);
            try (java.sql.Connection conn = testDs.getConnection()) {
                return isConnectionValid(conn, getValidationQuery(DbTypeEnum.fromName(config.getDbType())), 5);
            }
        } catch (Throwable e) {
            log.error("Connection test failed", e);
            Throwable root = e;
            while (root.getCause() != null && root.getCause() != root) {
                root = root.getCause();
            }
            String detail = root.getMessage() != null ? root.getMessage() : e.getMessage();
            throw new BusinessException("连接测试失败: " + detail, e);
        } finally {
            closeQuietly(testDs);
        }
    }

    private static void closeQuietly(DruidDataSource ds) {
        if (ds == null) return;
        try {
            poolCloseObserver.beforeClose(ds);
            ds.close();
        } catch (Throwable e) {
            log.warn("Failed to close data source cleanly: {}", e.getMessage());
        }
    }

    /**
     * 创建 Druid 数据源
     */
    private static DruidDataSource createDataSource(DataSource config) throws SQLException {
        return createDataSource(config, gateFor(effectiveDriverKey(config)));
    }

    private static DruidDataSource createDataSource(DataSource config, DriverDrainGate gate) throws SQLException {
        DruidDataSource ds = gate == null ? new DruidDataSource() : new DriverAwareDruidDataSource(gate);

        DbTypeEnum dbType = DbTypeEnum.fromName(config.getDbType());
        if (dbType.isNative()) {
            throw new BusinessException(dbType.getDisplayName() + " 不支持 JDBC 连接，请使用对应的 NoSQL/Kafka 专用能力");
        }

        String driverClassName = config.getDriverClass() != null ?
                config.getDriverClass() : dbType.getDriverClass();
        if (driverClassName == null || driverClassName.isBlank()) {
            throw new BusinessException(dbType.getDisplayName() + " 未配置 JDBC 驱动，无法使用关系型数据库工具");
        }
        ClassLoader driverClassLoader = driverRuntimeService == null
                ? null
                : driverRuntimeService.getDriverClassLoader(effectiveDriverKey(config), config.getDbType(), driverClassName);
        if (driverClassLoader != null) {
            ds.setDriverClassLoader(driverClassLoader);
            log.info("Using driver-center ClassLoader for {} ({})", config.getName(), driverClassName);
        }
        ds.setDriverClassName(driverClassName);

        String url = resolveJdbcUrl(config, dbType);
        if (url == null || url.isBlank()) {
            throw new BusinessException(dbType.getDisplayName() + " 未配置 JDBC URL，无法使用关系型数据库工具");
        }
        url = normalizeJdbcUrl(url, dbType);
        ds.setUrl(url);
        
        ds.setUsername(config.getUsername());
        ds.setPassword(config.getPassword());

        // 代理：连接级驱动属性，不改 JVM 全局代理（见 applyProxyProperties 注释）
        applyProxyProperties(ds, config, dbType);

        // 连接池配置
        ds.setInitialSize(poolConfig.getInitialSize());
        ds.setMinIdle(poolConfig.getMinIdle());
        ds.setMaxActive(poolConfig.getMaxActive());
        ds.setMaxWait(poolConfig.getMaxWait());
        ds.setValidationQuery(getValidationQuery(dbType));
        ds.setValidationQueryTimeout(poolConfig.getValidationQueryTimeout());
        ds.setTestWhileIdle(true);
        ds.setTestOnBorrow(true);
        ds.setTestOnReturn(false);
        ds.setExceptionSorter(NullExceptionSorter.getInstance());
        ds.setValidConnectionChecker(GENERIC_VALID_CONNECTION_CHECKER);

        // 连接失败策略：限制重试次数，避免对不可达数据源疯狂重连
        ds.setConnectionErrorRetryAttempts(poolConfig.getConnectionErrorRetryAttempts());
        ds.setBreakAfterAcquireFailure(true);
        ds.setTimeBetweenConnectErrorMillis(poolConfig.getTimeBetweenConnectErrorMillis());
        ds.setFailFast(true);

        List<String> connectionInitSqls = buildConnectionInitSqls(config, dbType);
        if (!connectionInitSqls.isEmpty()) {
            ds.setConnectionInitSqls(connectionInitSqls);
        }

        ds.init();
        log.info("Created data source: {} ({}, {})", config.getName(), dbType.getDisplayName(), url);
        
        return ds;
    }

    /**
     * Spark 的 USE 必须在每条新建物理连接上执行。IoTDB Tree model 不支持 USE；
     * Cloudberry 用 JDBC currentSchema，Trino 用 /catalog/schema，二者都由 URL 固化上下文。
     */
    static List<String> buildConnectionInitSqls(DataSource config, DbTypeEnum dbType) {
        if (dbType != DbTypeEnum.SPARK) return List.of();
        String sql = com.magicsqlai.common.DbContextSwitcher.buildContextSwitchSql(
                config.getDbType(), config.getDatabaseName(), null);
        return sql == null ? List.of() : List.of(sql);
    }

    /**
     * 决定最终 JDBC URL。sshEnabled=1 时先建隧道（经 SshConfigResolver 解析有效 SSH 配置）：
     * - 无自定义 URL：照旧把 host/port 替换为本地转发端口后用模板拼接，再附加 SSL 参数；
     * - 有自定义 URL：不再绕过隧道，把 URL 里的目标 host:port 重写为 127.0.0.1:本地端口。
     * 新接入的 P1/Hive 数据库会保存完整 URL，因此这些方言也必须对自定义 URL 应用 SSL；
     * 其他方言的自定义 URL 保持原样，避免改变既有配置语义。
     */
    static String resolveJdbcUrl(DataSource config, DbTypeEnum dbType) throws SQLException {
        String url = config.getUrl();
        boolean customUrl = url != null && !url.isEmpty();
        boolean sshEnabled = SshConfigResolver.isSshEnabled(config);
        if (!customUrl) {
            String host = config.getHost();
            int port = config.getPort() != null ? config.getPort() : 0;
            if (sshEnabled) {
                // SSH 隧道：将连接目标替换为本地转发端口
                int localPort = openTunnel(config);
                host = "127.0.0.1";
                port = localPort;
            }
            url = dbType.buildUrl(host, port, config.getDatabaseName(), config.getProperties());
        } else if (sshEnabled) {
            int localPort = openTunnel(config);
            url = rewriteUrlToTunnel(url, config, localPort);
        }
        url = completeDialectUrl(url, config, dbType);
        return !customUrl || isP1Database(dbType) || dbType == DbTypeEnum.HIVE
                ? appendSslParams(url, dbType, config.getProperties())
                : url;
    }

    /** Trino 的连接上下文必须固化在 /catalog/schema，不能依赖跨连接的 USE。 */
    static String completeDialectUrl(String url, DataSource config, DbTypeEnum dbType) {
        if (dbType != DbTypeEnum.TRINO) return url;
        String catalog = config.getDatabaseName();
        String schema = propertyText(config.getProperties(), "schema");
        if (schema == null || schema.isBlank() || catalog == null || catalog.isBlank()) return url;

        int query = url.indexOf('?');
        String base = query >= 0 ? url.substring(0, query) : url;
        String suffix = query >= 0 ? url.substring(query) : "";
        int authority = base.indexOf("//");
        int pathStart = authority >= 0 ? base.indexOf('/', authority + 2) : -1;
        String expectedPath = catalog.trim() + "/" + schema.trim();
        if (pathStart < 0 || pathStart == base.length() - 1) {
            return base + (base.endsWith("/") ? "" : "/") + expectedPath + suffix;
        }
        String path = base.substring(pathStart + 1);
        if (path.equals(catalog.trim())) {
            return base + "/" + schema.trim() + suffix;
        }
        return url;
    }

    private static String propertyText(String propertiesJson, String key) {
        if (propertiesJson == null || propertiesJson.isBlank()) return null;
        try {
            com.fasterxml.jackson.databind.JsonNode node =
                    new com.fasterxml.jackson.databind.ObjectMapper().readTree(propertiesJson).path(key);
            return node.isMissingNode() || node.isNull() ? null : node.asText(null);
        } catch (Exception ignored) {
            return null;
        }
    }

    private static boolean isP1Database(DbTypeEnum dbType) {
        return switch (dbType) {
            case IOTDB, CLOUDBERRY, SELECTDB, KWDB, GOLDENDB, TDSQL, POLARDB,
                    GREATSQL, QUESTDB, MANTICORE, TRINO, SPARK,
                    YUGABYTEDB, ALLOYDB, SINGLESTORE, SNOWFLAKE, FIREBIRD, SYBASE, SAP_HANA,
                    VERTICA, TERADATA, EXASOL, HIGHGO, VASTBASE, NEO4J, ORIENTDB -> true;
            default -> false;
        };
    }

    private static int openTunnel(DataSource config) throws SQLException {
        try {
            return sshTunnelOpener.open(config);
        } catch (BusinessException e) {
            // SSH 配置缺失/被删除等明确业务错误原样抛出，不包成晦涩的 SQLException
            throw e;
        } catch (Exception e) {
            throw new SQLException("SSH tunnel failed: " + e.getMessage(), e);
        }
    }

    /**
     * 把自定义 JDBC URL 的连接目标重写为 SSH 隧道本地端口。
     * 依次尝试：URL 中直接出现的配置 host:port → "//authority" 形态 → Oracle thin "@host:port" 形态；
     * 都定位不到时抛 BusinessException，绝不静默直连绕过隧道。
     */
    static String rewriteUrlToTunnel(String url, DataSource config, int localPort) {
        String target = "127.0.0.1:" + localPort;
        String host = config.getHost();
        Integer port = config.getPort();
        if (host != null && !host.isBlank() && port != null && port > 0) {
            String needle = host + ":" + port;
            int idx = url.indexOf(needle);
            if (idx >= 0) {
                return url.substring(0, idx) + target + url.substring(idx + needle.length());
            }
        }
        java.util.regex.Matcher matcher = JDBC_URL_AUTHORITY.matcher(url);
        if (matcher.find()) {
            return matcher.replaceFirst(java.util.regex.Matcher.quoteReplacement(
                    matcher.group(1) + target));
        }
        matcher = ORACLE_THIN_HOST_PORT.matcher(url);
        if (matcher.find()) {
            return matcher.replaceFirst(java.util.regex.Matcher.quoteReplacement("@" + target));
        }
        throw new BusinessException("SSH 隧道已建立，但无法在自定义 JDBC URL 中定位目标 host:port 进行重写，"
                + "请改用主机/端口方式配置连接");
    }

    /**
     * MySQL Connector/J may require public-key retrieval for caching_sha2_password when TLS is disabled.
     * Generated URLs already contain this parameter; complete manually entered, imported, and legacy URLs at runtime.
     * Preserve either explicit true or explicit false values supplied by the user.
     */
    static String normalizeJdbcUrl(String url, DbTypeEnum dbType) {
        if (url == null || url.isBlank()
                || dbType.getDriverFamily() != DbTypeEnum.DriverFamily.MYSQL
                || !url.regionMatches(true, 0, "jdbc:mysql:", 0, "jdbc:mysql:".length())
                || MYSQL_ALLOW_PUBLIC_KEY_RETRIEVAL_PARAM.matcher(url).find()) {
            return url;
        }

        String separator = url.endsWith("?") || url.endsWith("&")
                ? ""
                : (url.contains("?") ? "&" : "?");
        return url + separator + "allowPublicKeyRetrieval=true";
    }

    static boolean isConnectionValid(Connection connection, String validationQuery,
                                     int validationQueryTimeout) throws Exception {
        if (connection == null) {
            return false;
        }
        try {
            return connection.isValid(validationQueryTimeout);
        } catch (AbstractMethodError | SQLFeatureNotSupportedException unsupported) {
            if (validationQuery == null || validationQuery.isBlank()) {
                return !connection.isClosed();
            }
            try (Statement statement = connection.createStatement()) {
                if (validationQueryTimeout > 0) {
                    statement.setQueryTimeout(validationQueryTimeout);
                }
                statement.execute(validationQuery);
                return true;
            }
        }
    }

    static String getValidationQuery(DbTypeEnum dbType) {
        return switch (dbType) {
            case ORACLE -> "SELECT 1 FROM DUAL";
            case GBASE8S, INFORMIX -> "SELECT FIRST 1 1 FROM systables";
            // Firebird and SAP HANA both reject a bare SELECT 1 and require their dummy table.
            case FIREBIRD -> "SELECT 1 FROM RDB$DATABASE";
            case SAP_HANA -> "SELECT 1 FROM DUMMY";
            case NEO4J -> "RETURN 1";
            default -> "SELECT 1";
        };
    }

    private static DataSource copyWithDatabase(DataSource ds, String targetDatabase) {
        DataSource copy = new DataSource();
        org.springframework.beans.BeanUtils.copyProperties(ds, copy);
        copy.setDatabaseName(targetDatabase);
        // Clear URL so it gets rebuilt with the new database name
        copy.setUrl(null);
        return copy;
    }

    /**
     * 判断配置的 JDBC URL 是否已经指向 targetDatabase。
     *
     * 只识别 "//host:port/db" 这种把库放在路径段上的 URL（MySQL / PG 系）。
     * URL 为空（走 buildUrl 现拼）视为已指向；无法判断的形态（SQLServer 的
     * ;databaseName=、Oracle 的 :SID 等）保守返回 true，保持原行为不变。
     * 注意：Oracle thin 的 "//host:port/SERVICE" 也会走路径段分支，但 SCHEMA_ONLY 方言
     * 在 normalizeTargetDatabase 里已经被归一成 null，根本不会走到这里。
     */
    static boolean urlTargetsDatabase(DataSource config, String targetDatabase) {
        String url = config.getUrl();
        if (url == null || url.isBlank()) return true;
        int schemeEnd = url.indexOf("//");
        if (schemeEnd < 0) return true;
        String rest = url.substring(schemeEnd + 2);
        int q = rest.indexOf('?');
        if (q >= 0) rest = rest.substring(0, q);
        int semi = rest.indexOf(';');
        int slash = rest.indexOf('/');
        // 分号形态（SQLServer 的 ;databaseName=）库名不在路径段上，无法判断 → 保守视为已指向
        if (semi >= 0 && (slash < 0 || semi < slash)) return true;
        // 没有路径段 → URL 没带库名，必须重建
        if (slash < 0) return false;
        String path = rest.substring(slash + 1);
        int tail = path.indexOf(';');
        if (tail >= 0) path = path.substring(0, tail);
        if (path.isEmpty()) return false;
        try {
            DbTypeEnum type = DbTypeEnum.fromName(config.getDbType());
            if (type == DbTypeEnum.TRINO || type == DbTypeEnum.PRESTO) {
                // Trino/Presto URL path is /catalog/schema; databaseName represents
                // the catalog, so preserve the schema suffix when the catalog matches.
                int schemaSeparator = path.indexOf('/');
                if (schemaSeparator >= 0) path = path.substring(0, schemaSeparator);
            }
        } catch (IllegalArgumentException ignored) {
            // Unknown type keeps the generic whole-path comparison.
        }
        return path.equalsIgnoreCase(targetDatabase);
    }

    static String appendSslParams(String url, DbTypeEnum dbType, String propertiesJson) {
        if (propertiesJson == null || propertiesJson.isBlank()) return url;
        try {
            com.fasterxml.jackson.databind.JsonNode node =
                    new com.fasterxml.jackson.databind.ObjectMapper().readTree(propertiesJson);
            String adjustedUrl = url;
            if (dbType == DbTypeEnum.CLOUDBERRY) {
                String schema = node.path("schema").asText(null);
                if (schema != null && !schema.isBlank()) {
                    // PG JDBC applies currentSchema while opening every physical connection;
                    // a separate SET search_path through JdbcTemplate could hit another pool lease.
                    adjustedUrl = setQueryParameter(adjustedUrl, "currentSchema", schema.trim());
                }
            }

            boolean ssl = node.path("ssl").asBoolean(false);
            boolean skipVerify = node.path("sslSkipVerify").asBoolean(false);
            if (dbType == DbTypeEnum.QUESTDB && ssl) {
                throw new BusinessException("QuestDB JDBC/PGWire 连接不支持当前 SSL 配置，请关闭 SSL");
            }
            if (!ssl) return adjustedUrl;

            if (dbType == DbTypeEnum.SELECTDB || dbType == DbTypeEnum.GOLDENDB
                    || dbType == DbTypeEnum.TDSQL || dbType == DbTypeEnum.POLARDB
                    || dbType == DbTypeEnum.GREATSQL || dbType == DbTypeEnum.MANTICORE
                    || dbType == DbTypeEnum.SINGLESTORE) {
                String secured = setQueryParameter(adjustedUrl, "useSSL", "true");
                return skipVerify
                        ? setQueryParameter(secured, "verifyServerCertificate", "false")
                        : secured;
            }
            if (dbType == DbTypeEnum.CLOUDBERRY) {
                String secured = setQueryParameter(adjustedUrl, "ssl", "true");
                return skipVerify
                        ? setQueryParameter(secured, "sslfactory", "org.postgresql.ssl.NonValidatingFactory")
                        : secured;
            }
            if (dbType == DbTypeEnum.KWDB) {
                return setQueryParameter(adjustedUrl, "ssl", "true");
            }
            if (dbType == DbTypeEnum.IOTDB) {
                return setQueryParameter(adjustedUrl, "useSSL", "true");
            }
            if (dbType == DbTypeEnum.TRINO) {
                String secured = setQueryParameter(adjustedUrl, "SSL", "true");
                return skipVerify ? setQueryParameter(secured, "SSLVerification", "NONE") : secured;
            }
            if (dbType == DbTypeEnum.SPARK || dbType == DbTypeEnum.HIVE) {
                // Hive JDBC URL grammar puts session variables before '?' as ';key=value'.
                return setSessionParameter(adjustedUrl, "ssl", "true");
            }
            // HighGo and Vastbase are PostgreSQL forks and keep the pgjdbc ssl parameters.
            if (dbType == DbTypeEnum.YUGABYTEDB || dbType == DbTypeEnum.ALLOYDB
                    || dbType == DbTypeEnum.HIGHGO || dbType == DbTypeEnum.VASTBASE) {
                String secured = setQueryParameter(adjustedUrl, "ssl", "true");
                return skipVerify
                        ? setQueryParameter(secured, "sslfactory", "org.postgresql.ssl.NonValidatingFactory")
                        : secured;
            }
            if (dbType == DbTypeEnum.NEO4J) {
                return setQueryParameter(adjustedUrl, "sslMode", skipVerify ? "require" : "verify-full");
            }
            // Snowflake is TLS-only; the driver rejects an explicit ssl=false and needs no flag.
            if (dbType == DbTypeEnum.SNOWFLAKE) {
                return adjustedUrl;
            }
            // SAP HANA's ngdbc driver spells the switch 'encrypt' and validates by default.
            if (dbType == DbTypeEnum.SAP_HANA) {
                String secured = setQueryParameter(adjustedUrl, "encrypt", "true");
                return skipVerify
                        ? setQueryParameter(secured, "validateCertificate", "false")
                        : secured;
            }
            // Jaybird carries TLS through the wire-crypt setting rather than a URL ssl flag.
            if (dbType == DbTypeEnum.FIREBIRD) {
                return setQueryParameter(adjustedUrl, "wireCrypt", "REQUIRED");
            }
            // jTDS uses ';ssl=require' session syntax, not query parameters.
            if (dbType == DbTypeEnum.SYBASE) {
                return setSessionParameter(adjustedUrl, "ssl", skipVerify ? "require" : "authenticate");
            }
            if (dbType == DbTypeEnum.VERTICA) {
                return setQueryParameter(adjustedUrl, "TLSmode",
                        skipVerify ? "require" : "verify-ca");
            }
            // Teradata and Exasol both use ';key=value' session syntax rather than a query string.
            if (dbType == DbTypeEnum.TERADATA) {
                return setSessionParameter(adjustedUrl, "SSLMODE", skipVerify ? "REQUIRE" : "VERIFY-CA");
            }
            if (dbType == DbTypeEnum.EXASOL) {
                return skipVerify
                        ? setSessionParameter(adjustedUrl, "validateservercertificate", "0")
                        : adjustedUrl;
            }

            String sep = adjustedUrl.contains("?") ? "&" : "?";
            return switch (dbType) {
                case MYSQL, MARIADB -> adjustedUrl + sep + "useSSL=true" + (skipVerify ? "&verifyServerCertificate=false" : "");
                case POSTGRESQL, OPENGAUSS, GAUSSDB, COCKROACHDB -> adjustedUrl + sep + "ssl=true" +
                        (skipVerify ? "&sslfactory=org.postgresql.ssl.NonValidatingFactory" : "");
                case SQLSERVER -> adjustedUrl + (adjustedUrl.contains(";encrypt=") ? "" : ";encrypt=true") +
                        (skipVerify ? ";trustServerCertificate=true" : "");
                default -> adjustedUrl;
            };
        } catch (BusinessException e) {
            throw e;
        } catch (Exception e) {
            log.warn("Failed to parse SSL properties: {}", e.getMessage());
            return url;
        }
    }

    private static String setQueryParameter(String url, String key, String value) {
        Pattern parameter = Pattern.compile("(?i)([?&])" + Pattern.quote(key) + "=[^&;]*");
        java.util.regex.Matcher matcher = parameter.matcher(url);
        if (matcher.find()) {
            return matcher.replaceFirst(java.util.regex.Matcher.quoteReplacement(
                    matcher.group(1) + key + "=" + value));
        }
        String separator = url.endsWith("?") || url.endsWith("&")
                ? ""
                : (url.contains("?") ? "&" : "?");
        return url + separator + key + "=" + value;
    }

    private static String setSessionParameter(String url, String key, String value) {
        Pattern parameter = Pattern.compile("(?i)(;)" + Pattern.quote(key) + "=[^;?&#]*");
        java.util.regex.Matcher matcher = parameter.matcher(url);
        if (matcher.find()) {
            return matcher.replaceFirst(java.util.regex.Matcher.quoteReplacement(
                    matcher.group(1) + key + "=" + value));
        }
        int query = url.indexOf('?');
        int fragment = url.indexOf('#');
        int suffixAt = query < 0 ? fragment : (fragment < 0 ? query : Math.min(query, fragment));
        String base = suffixAt < 0 ? url : url.substring(0, suffixAt);
        String suffix = suffixAt < 0 ? "" : url.substring(suffixAt);
        return base + (base.endsWith(";") ? "" : ";") + key + "=" + value + suffix;
    }

    /**
     * 把代理配置作为 <b>连接级</b> 驱动属性写入 Druid，不碰 JVM 全局代理。
     *
     * 为什么不用 System.setProperty("http.proxyHost"/"socksProxyHost")：
     * 1. 那是进程级的，一个数据源开代理会连带影响所有其他数据源，以及本应用自己的出网请求
     *    （AI 网关 OpenAiCompatibleGatewayServiceImpl、驱动中心下载、插件服务），
     *    等于一开代理就打挂 AI 功能；而且没有清理时机。
     * 2. http.proxyHost 只被 HttpURLConnection 一类 HTTP 客户端读取。MySQL/PG/Oracle/MSSQL
     *    走的是裸 TCP，设了完全无效——用户以为在走代理，其实是直连。
     *
     * 因此这里只支持"驱动自己认账"的组合，其余显式报错，不静默忽略：
     * - MySQL 系（MySQL/TiDB/Doris/StarRocks/OceanBase，mysql-connector-j 8.3）：
     *   仅 socksProxyHost / socksProxyPort，且驱动无代理认证参数。
     * - ClickHouse（clickhouse-jdbc 0.6.5）：proxy_type / proxy_host / proxy_port，
     *   proxy_type ∈ {DIRECT, HTTP, SOCKS, IGNORE}，同样无认证参数。
     * MariaDB 驱动只有 socketFactory、没有 socks 参数，故不在支持列表内。
     */
    static void applyProxyProperties(DruidDataSource ds, DataSource config, DbTypeEnum dbType) {
        if (config.getHttpProxyEnabled() == null || config.getHttpProxyEnabled() != 1) return;

        String host = config.getHttpProxyHost();
        Integer port = config.getHttpProxyPort();
        String rawType = config.getHttpProxyType() == null ? "" : config.getHttpProxyType().trim().toUpperCase();
        String type = rawType.isEmpty() ? "HTTP" : rawType;

        if (host == null || host.isBlank()) {
            throw new BusinessException("已启用代理但未填写代理主机");
        }
        if (port == null || port <= 0 || port > 65535) {
            throw new BusinessException("代理端口无效: " + port);
        }
        if (!type.equals("HTTP") && !type.equals("SOCKS4") && !type.equals("SOCKS5")) {
            throw new BusinessException("不支持的代理类型: " + type);
        }

        boolean hasAuth = config.getHttpProxyUsername() != null && !config.getHttpProxyUsername().isBlank();
        DbTypeEnum.DriverFamily family = dbType.getDriverFamily();

        if (family == DbTypeEnum.DriverFamily.MYSQL) {
            if (type.equals("HTTP")) {
                throw new BusinessException(dbType.getDisplayName()
                        + " 走原生 TCP 协议，JDBC 驱动不支持 HTTP 代理，请改用 SOCKS4/SOCKS5");
            }
            ds.addConnectionProperty("socksProxyHost", host);
            ds.addConnectionProperty("socksProxyPort", String.valueOf(port));
            if (hasAuth) {
                // 驱动没有 socksProxyUser/Password，写了也不会被读；宁可报错也不让用户以为认证生效
                throw new BusinessException(dbType.getDisplayName()
                        + " 的 JDBC 驱动不支持带认证的 SOCKS 代理，请使用免认证代理或改用 SSH 隧道");
            }
        } else if (dbType == DbTypeEnum.CLICKHOUSE) {
            ds.addConnectionProperty("proxy_type", type.startsWith("SOCKS") ? "SOCKS" : "HTTP");
            ds.addConnectionProperty("proxy_host", host);
            ds.addConnectionProperty("proxy_port", String.valueOf(port));
            if (hasAuth) {
                throw new BusinessException("ClickHouse 驱动不支持带认证的代理，请使用免认证代理");
            }
        } else {
            throw new BusinessException(dbType.getDisplayName()
                    + " 的 JDBC 驱动不支持连接级代理。可改用 SSH 隧道（连接配置 → SSH）达到同样效果");
        }

        log.info("Applied {} proxy {}:{} to data source {} (connection-level)",
                type, host, port, config.getName());
    }
}
