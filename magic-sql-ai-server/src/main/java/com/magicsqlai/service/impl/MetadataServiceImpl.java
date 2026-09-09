package com.magicsqlai.service.impl;

import com.baomidou.mybatisplus.core.conditions.query.LambdaQueryWrapper;
import com.magicsqlai.common.BusinessException;
import com.magicsqlai.config.DynamicDataSource;
import com.magicsqlai.dto.CreateDatabaseDTO;
import com.magicsqlai.dto.RenameObjectDTO;
import com.magicsqlai.entity.DataSource;
import com.magicsqlai.enums.DbTypeEnum;
import com.magicsqlai.mapper.DataSourceMapper;
import com.magicsqlai.service.DataSourcePasswordCrypto;
import com.magicsqlai.service.MetadataService;
import com.magicsqlai.service.analyzer.DruidSqlAnalyzer;
import com.magicsqlai.support.InformationSchemaMetadataSupport;
import com.magicsqlai.support.IoTDBMetadataSupport;
import com.magicsqlai.support.ManticoreMetadataSupport;
import com.magicsqlai.support.QuestDbMetadataSupport;
import com.magicsqlai.support.SparkMetadataSupport;
import com.magicsqlai.utils.SqlIdentifierUtils;
import com.magicsqlai.vo.CreateDatabaseResultVO;
import com.magicsqlai.vo.DataSourceVO;
import com.magicsqlai.vo.SchemaHintVO;
import com.magicsqlai.vo.TableVO;
import lombok.RequiredArgsConstructor;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.BeanUtils;
import org.springframework.cache.annotation.CacheEvict;
import org.springframework.cache.annotation.Cacheable;
import org.springframework.jdbc.core.ConnectionCallback;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Propagation;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.util.StringUtils;

import java.nio.file.Files;
import java.nio.file.Path;
import java.sql.*;
import java.util.*;
import java.util.stream.Collectors;

@Service
@RequiredArgsConstructor
public class MetadataServiceImpl implements MetadataService {

    private static final Logger log = LoggerFactory.getLogger(MetadataServiceImpl.class);
    private static final Set<String> PG_RESERVED_DB_NAMES = Set.of("postgres", "template0", "template1");
    private static final Set<String> ORACLE_SYSTEM_SCHEMAS = Set.of(
            "ANONYMOUS", "APPQOSSYS", "AUDSYS", "DBSFWUSER", "DBSNMP", "DIP",
            "GGSYS", "GSMADMIN_INTERNAL", "GSMCATUSER", "GSMUSER", "ORACLE_OCM",
            "OUTLN", "REMOTE_SCHEDULER_AGENT", "SYS", "SYS$UMF", "SYSBACKUP",
            "SYSDG", "SYSKM", "SYSRAC", "SYSTEM", "XDB", "XS$NULL"
    );
    private static final Set<String> PG_SYSTEM_SCHEMAS = Set.of(
            "pg_catalog", "information_schema", "pg_toast", "pg_temp_1", "pg_toast_temp_1"
    );
    private static final Set<String> NON_RELATIONAL_METADATA_TYPES = Set.of(
            "MONGODB", "MONGODBNATIVE", "MONGODB_NATIVE", "REDIS", "KAFKA", "ELASTICSEARCH"
    );
    static final String INFORMIX_DATABASES_SQL =
            "SELECT CAST(name AS LVARCHAR) AS name FROM sysmaster:sysdatabases ORDER BY name";
    static final String INFORMIX_TABLES_SQL =
            "SELECT CAST(tabname AS LVARCHAR) AS name FROM systables "
                    + "WHERE tabtype = 'T' AND tabid >= 100 ORDER BY tabname";
    static final String INFORMIX_VIEWS_SQL =
            "SELECT CAST(tabname AS LVARCHAR) AS name FROM systables "
                    + "WHERE tabtype = 'V' AND tabid >= 100 ORDER BY tabname";

    private final DataSourceMapper dataSourceMapper;
    private final DataSourcePasswordCrypto passwordCrypto;

    // 无状态解析器，直接初始化：不进 @RequiredArgsConstructor，保持既有 2 参构造不变（测试直接 new）。
    // Metadata 只用其 parse/extractTables 抽表能力，不依赖 SqlSafetyGuardService。
    private final DruidSqlAnalyzer druidSqlAnalyzer = new DruidSqlAnalyzer();

    @Override
    public String getMetadataStrategy(Long dataSourceId) {
        DataSource config = dataSourceMapper.selectById(dataSourceId);
        if (config == null) {
            throw new BusinessException("数据源不存在");
        }
        return DbTypeEnum.fromName(config.getDbType()).getSchemaStrategy().name();
    }

    @Override
    public Map<String, String> getDatabaseProduct(Long dataSourceId) throws SQLException {
        DataSource config = dataSourceMapper.selectById(dataSourceId);
        if (config == null) {
            throw new BusinessException("数据源不存在");
        }
        return jdbcTemplateOf(config).execute((ConnectionCallback<Map<String, String>>) connection -> {
            DatabaseMetaData metaData = connection.getMetaData();
            return Map.of(
                    "productName", Objects.toString(metaData.getDatabaseProductName(), ""),
                    "productVersion", Objects.toString(metaData.getDatabaseProductVersion(), "")
            );
        });
    }

    @Override
    public String getDatabaseVersion(Long dataSourceId) throws SQLException {
        DataSource config = dataSourceMapper.selectById(dataSourceId);
        if (config == null) {
            throw new BusinessException("数据源不存在");
        }

        JdbcTemplate jdbc = jdbcTemplateOf(config);
        String dbType = config.getDbType().toUpperCase(Locale.ROOT).replaceAll("[\\s_-]+", "");

        return jdbc.execute((ConnectionCallback<String>) connection -> {
            DatabaseMetaData metaData = connection.getMetaData();
            String productName = metaData.getDatabaseProductName();
            String productVersion = metaData.getDatabaseProductVersion();

            // PostgreSQL: 提取主版本号（如 "PostgreSQL 14.5" 中的 "14.5"）
            if ("POSTGRESQL".equals(dbType) || "OPENGAUSS".equals(dbType)) {
                // productVersion 示例: "PostgreSQL 14.5 (Ubuntu 14.5-0ubuntu0.22.04.1) on x86_64..."
                // 或 "14.5"
                if (productVersion.matches("\\d+\\.\\d+.*")) {
                    return productVersion.split("\\s+")[0]; // 取第一个空格前的部分
                }
                // 尝试从完整字符串提取版本号
                java.util.regex.Pattern pattern = java.util.regex.Pattern.compile("(\\d+\\.\\d+(?:\\.\\d+)?)");
                java.util.regex.Matcher matcher = pattern.matcher(productVersion);
                if (matcher.find()) {
                    return matcher.group(1);
                }
                return productVersion; // 回退到原始字符串
            }

            // MySQL: 直接使用 productVersion（如 "8.0.32"）
            if ("MYSQL".equals(dbType) || "MARIADB".equals(dbType) || "TIDB".equals(dbType)) {
                return productVersion;
            }

            // SQL Server: 使用 SERVERPROPERTY 获取（更准确）
            if ("SQLSERVER".equals(dbType)) {
                try (Statement stmt = connection.createStatement();
                     ResultSet rs = stmt.executeQuery("SELECT CAST(SERVERPROPERTY('ProductVersion') AS NVARCHAR(128))")) {
                    if (rs.next()) {
                        return rs.getString(1);
                    }
                } catch (SQLException e) {
                    // 回退到 metaData
                }
                return productVersion;
            }

            // Oracle: 回退到 productVersion（如 "Oracle Database 19c Enterprise Edition Release 19.0.0.0.0"）
            if ("ORACLE".equals(dbType) || "DM".equals(dbType)) {
                return productVersion;
            }

            // 其他数据库：返回 productName + productVersion
            return productName + " " + productVersion;
        });
    }

    /**
     * 解析 SCHEMA_ONLY 方言下真正要查的 schema。
     *
     * SCHEMA_ONLY（Oracle/DM/Informix 等）没有"库"这一层，getDatabases() 返回的是 schema 列表，
     * 所以调用方传下来的 databaseName 通常就是 schema。但 databaseName 和 schemaName 可能同时为空：
     * 工作台在 selectedConn 就绪、selectedWorkbenchDb 还没填充的那一拍就会发出
     * GET /api/metadata/schema-hint?dataSourceId=X（不带库名）。
     *
     * 此时若把 null 直接交给 DatabaseMetaData，Oracle 会退化成"扫描整个实例的所有 schema"：
     * 实测 XE 上一次 getTables(null, null, "%", TABLE) 要 100~307 秒，把 Druid 连接池
     * （max-active=10）占满，连带把备份等后台任务一起拖死；而且返回的是各 schema 混在一起的表名，
     * 还会被 @Cacheable 以 "id:null:" 为 key 缓存下来，后续请求继续读到这份脏数据。
     *
     * 因此这里回落到登录用户对应的 schema —— 这也是用户不指定 schema 时唯一合理的语义。
     */
    String resolveEffectiveSchema(Long dataSourceId, DbTypeEnum.SchemaStrategy strategy,
                                  String databaseName, String schemaName) {
        if (schemaName != null && !schemaName.isEmpty()) return schemaName;
        if (strategy != DbTypeEnum.SchemaStrategy.SCHEMA_ONLY) return schemaName;
        if (databaseName != null && !databaseName.isEmpty()) return databaseName;
        DataSource config = dataSourceMapper.selectById(dataSourceId);
        String username = config != null ? config.getUsername() : null;
        if (username == null || username.isEmpty()) return null;
        return username.toUpperCase(Locale.ROOT);
    }

    private boolean isCassandraFamily(DbTypeEnum dbType) {
        return dbType == DbTypeEnum.CASSANDRA || dbType == DbTypeEnum.SCYLLADB;
    }

    private MetadataScope resolveMetadataScope(Long dataSourceId, DbTypeEnum dbType,
                                               String databaseName, String schemaName) {
        if (isCassandraFamily(dbType)) {
            return new MetadataScope(null, databaseName);
        }
        DbTypeEnum.SchemaStrategy strategy = dbType.getSchemaStrategy();
        String effectiveSchema = resolveEffectiveSchema(dataSourceId, strategy, databaseName, schemaName);
        return switch (strategy) {
            case CATALOG_ONLY -> new MetadataScope(databaseName, null);
            case CATALOG_THEN_SCHEMA -> new MetadataScope(databaseName, effectiveSchema);
            case SCHEMA_ONLY -> new MetadataScope(null, effectiveSchema);
            case FLAT -> new MetadataScope(null, null);
        };
    }

    private record MetadataScope(String catalog, String schema) {
    }

    @Override
    @Cacheable(value = "meta-databases", key = "#dataSourceId")
    public List<String> getDatabases(Long dataSourceId) throws SQLException {
        DataSource config = dataSourceMapper.selectById(dataSourceId);
        if (config == null) {
            throw new BusinessException("数据源不存在");
        }
        DbTypeEnum dbType = DbTypeEnum.fromName(config.getDbType());
        DbTypeEnum.SchemaStrategy strategy = dbType.getSchemaStrategy();
        String loginSchema = config.getUsername() != null
                ? config.getUsername().toUpperCase(Locale.ROOT)
                : "";
        javax.sql.DataSource dataSource = getDataSource(dataSourceId);
        java.sql.Connection conn = null;
        ResultSet rs = null;
        List<String> result = new ArrayList<>();

        try {
            conn = dataSource.getConnection();
            if (isInformixFamily(dbType)) {
                return readInformixMetadataNames(conn, INFORMIX_DATABASES_SQL);
            }
            if (dbType == DbTypeEnum.IOTDB) {
                return IoTDBMetadataSupport.listDatabases(conn);
            }
            if (dbType == DbTypeEnum.SPARK) {
                return SparkMetadataSupport.listDatabases(conn);
            }
            if (dbType == DbTypeEnum.QUESTDB) {
                return QuestDbMetadataSupport.listDatabases(conn);
            }
            if (dbType == DbTypeEnum.NEO4J) {
                String catalog = conn.getCatalog();
                if (!StringUtils.hasText(catalog)) {
                    catalog = config.getDatabaseName();
                }
                if (StringUtils.hasText(catalog)) {
                    result.add(catalog);
                }
                return result;
            }
            DatabaseMetaData metaData = conn.getMetaData();

            if (isCassandraFamily(dbType)) {
                rs = metaData.getSchemas();
                while (rs.next()) {
                    String keyspace = rs.getString("TABLE_SCHEM");
                    if (StringUtils.hasText(keyspace)) {
                        result.add(keyspace);
                    }
                }
            } else {
                switch (strategy) {
                    case CATALOG_ONLY, CATALOG_THEN_SCHEMA -> {
                        rs = metaData.getCatalogs();
                        while (rs.next()) {
                            result.add(rs.getString("TABLE_CAT"));
                        }
                    }
                    case SCHEMA_ONLY -> {
                        rs = metaData.getSchemas();
                        while (rs.next()) {
                            String schema = rs.getString("TABLE_SCHEM");
                            if (!isOracleSystemSchema(schema) || schema.equalsIgnoreCase(loginSchema)) {
                                result.add(schema);
                            }
                        }
                    }
                    case FLAT -> {
                        // SQLite / DuckDB: 无层级概念
                        result.add("main");
                    }
                }
            }
        } finally {
            closeQuietly(rs);
            closeQuietly(conn);
        }

        return result;
    }

    @Override
    @Cacheable(value = "meta-schemas", key = "#dataSourceId + ':' + #databaseName")
    public List<String> getSchemas(Long dataSourceId, String databaseName) throws SQLException {
        DbTypeEnum.SchemaStrategy strategy = resolveStrategy(dataSourceId);
        if (strategy != DbTypeEnum.SchemaStrategy.CATALOG_THEN_SCHEMA) {
            return new ArrayList<>();
        }
        javax.sql.DataSource dataSource = getDataSource(dataSourceId);
        java.sql.Connection conn = null;
        ResultSet rs = null;
        List<String> schemas = new ArrayList<>();

        try {
            conn = dataSource.getConnection();
            DatabaseMetaData metaData = conn.getMetaData();
            rs = metaData.getSchemas(databaseName, null);
            while (rs.next()) {
                String schema = rs.getString("TABLE_SCHEM");
                if (!isPgSystemSchema(schema)) {
                    schemas.add(schema);
                }
            }
        } finally {
            closeQuietly(rs);
            closeQuietly(conn);
        }

        return schemas;
    }

    @Override
    @Cacheable(value = "meta-tables", key = "#dataSourceId + ':' + #databaseName + ':' + (#schemaName ?: '')")
    public List<String> getTables(Long dataSourceId, String databaseName, String schemaName) throws SQLException {
        DbTypeEnum dbType = DbTypeEnum.fromName(resolveDbType(dataSourceId));
        MetadataScope scope = resolveMetadataScope(dataSourceId, dbType, databaseName, schemaName);
        javax.sql.DataSource dataSource = getDataSource(dataSourceId);
        java.sql.Connection conn = null;
        ResultSet rs = null;
        List<String> tables = new ArrayList<>();

        try {
            conn = dataSource.getConnection();
            if (isInformixFamily(dbType)) {
                return readInformixMetadataNames(conn, INFORMIX_TABLES_SQL);
            }
            if (dbType == DbTypeEnum.IOTDB) {
                return IoTDBMetadataSupport.listTables(conn, databaseName);
            }
            if (dbType == DbTypeEnum.MANTICORE) {
                return ManticoreMetadataSupport.listTables(conn);
            }
            if (dbType == DbTypeEnum.SPARK) {
                return SparkMetadataSupport.listTables(conn, databaseName);
            }
            if (dbType == DbTypeEnum.QUESTDB) {
                return QuestDbMetadataSupport.listTables(conn, databaseName, schemaName);
            }
            if (dbType == DbTypeEnum.MATRIXONE || dbType == DbTypeEnum.GREPTIMEDB) {
                return InformationSchemaMetadataSupport.listTables(conn, databaseName);
            }
            DatabaseMetaData metaData = conn.getMetaData();
            String[] tableTypes = dbType == DbTypeEnum.DUCKDB
                    ? new String[]{"BASE TABLE"}
                    : new String[]{"TABLE"};

            rs = metaData.getTables(scope.catalog(), scope.schema(), "%", tableTypes);
            
            while (rs.next()) {
                tables.add(rs.getString("TABLE_NAME"));
            }
        } finally {
            closeQuietly(rs);
            closeQuietly(conn);
        }

        return tables;
    }

    @Override
    @Cacheable(value = "meta-views", key = "#dataSourceId + ':' + #databaseName + ':' + (#schemaName ?: '')")
    public List<String> getViews(Long dataSourceId, String databaseName, String schemaName) throws SQLException {
        DbTypeEnum dbType = DbTypeEnum.fromName(resolveDbType(dataSourceId));
        if (dbType == DbTypeEnum.IOTDB) {
            return Collections.emptyList();
        }
        MetadataScope scope = resolveMetadataScope(dataSourceId, dbType, databaseName, schemaName);
        javax.sql.DataSource dataSource = getDataSource(dataSourceId);
        java.sql.Connection conn = null;
        ResultSet rs = null;
        List<String> views = new ArrayList<>();

        try {
            conn = dataSource.getConnection();
            if (isInformixFamily(dbType)) {
                return readInformixMetadataNames(conn, INFORMIX_VIEWS_SQL);
            }
            if (dbType == DbTypeEnum.POSTGRESQL) {
                return readPostgresViewNames(conn, scope.schema());
            }
            DatabaseMetaData metaData = conn.getMetaData();
            rs = metaData.getTables(scope.catalog(), scope.schema(), "%", new String[]{"VIEW"});

            while (rs.next()) {
                views.add(rs.getString("TABLE_NAME"));
            }
        } finally {
            closeQuietly(rs);
            closeQuietly(conn);
        }

        return views;
    }

    List<String> readPostgresViewNames(Connection conn, String schemaName) throws SQLException {
        String effectiveSchema = StringUtils.hasText(schemaName) ? schemaName : "public";
        String sql = "SELECT viewname AS name FROM pg_catalog.pg_views WHERE schemaname = ? "
                + "UNION SELECT matviewname AS name FROM pg_catalog.pg_matviews WHERE schemaname = ? "
                + "ORDER BY name";
        List<String> views = new ArrayList<>();
        try (PreparedStatement ps = conn.prepareStatement(sql)) {
            ps.setString(1, effectiveSchema);
            ps.setString(2, effectiveSchema);
            try (ResultSet resultSet = ps.executeQuery()) {
                while (resultSet.next()) {
                    views.add(resultSet.getString("name"));
                }
            }
        }
        return views;
    }

    @Override
    @Cacheable(value = "meta-functions", key = "#dataSourceId + ':' + #databaseName + ':' + (#schemaName ?: '')")
    public List<String> getFunctions(Long dataSourceId, String databaseName, String schemaName) throws SQLException {
        String dbType = resolveDbType(dataSourceId);
        javax.sql.DataSource dataSource = getDataSource(dataSourceId);
        java.sql.Connection conn = null;
        List<String> functions = new ArrayList<>();

        try {
            conn = dataSource.getConnection();
            String dbProduct = conn.getMetaData().getDatabaseProductName().toUpperCase(Locale.ROOT);

            if (dbProduct.contains("MYSQL") || dbProduct.contains("MARIADB")) {
                String sql = "SELECT ROUTINE_NAME FROM INFORMATION_SCHEMA.ROUTINES WHERE ROUTINE_SCHEMA = ? AND ROUTINE_TYPE = 'FUNCTION' ORDER BY ROUTINE_NAME";
                try (PreparedStatement ps = conn.prepareStatement(sql)) {
                    ps.setString(1, resolveRoutineOwner(conn, databaseName, false));
                    try (ResultSet rs = ps.executeQuery()) {
                        while (rs.next()) functions.add(rs.getString(1));
                    }
                }
            } else if (dbProduct.contains("POSTGRE") || dbProduct.contains("OPENGAUSS") || dbProduct.contains("GAUSS")
                    || dbProduct.contains("KINGBASE") || dbProduct.contains("COCKROACH")) {
                String effectiveSchema = schemaName != null ? schemaName : "public";
                String sql = "SELECT p.proname FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace WHERE n.nspname = ? AND p.prokind = 'f' ORDER BY p.proname";
                try (PreparedStatement ps = conn.prepareStatement(sql)) {
                    ps.setString(1, effectiveSchema);
                    try (ResultSet rs = ps.executeQuery()) {
                        while (rs.next()) functions.add(rs.getString(1));
                    }
                }
            } else if (dbProduct.contains("SQL SERVER")) {
                String catalog = sqlServerCatalogPrefix(databaseName);
                String sql = "SELECT o.name FROM " + catalog + "sys.objects o "
                        + "JOIN " + catalog + "sys.schemas s ON o.schema_id = s.schema_id "
                        + "WHERE o.type IN ('FN','IF','TF') AND s.name = ? ORDER BY o.name";
                try (PreparedStatement ps = conn.prepareStatement(sql)) {
                    ps.setString(1, effectiveSqlServerSchema(schemaName));
                    try (ResultSet rs = ps.executeQuery()) {
                        while (rs.next()) functions.add(rs.getString(1));
                    }
                }
            } else if (dbProduct.contains("ORACLE")) {
                String sql = "SELECT OBJECT_NAME FROM ALL_OBJECTS WHERE OWNER = ? AND OBJECT_TYPE = 'FUNCTION' ORDER BY OBJECT_NAME";
                try (PreparedStatement ps = conn.prepareStatement(sql)) {
                    ps.setString(1, resolveRoutineOwner(conn, databaseName, true));
                    try (ResultSet rs = ps.executeQuery()) {
                        while (rs.next()) functions.add(rs.getString(1));
                    }
                }
            }
        } finally {
            closeQuietly(conn);
        }

        return functions;
    }

    @Override
    @Cacheable(value = "meta-procedures", key = "#dataSourceId + ':' + #databaseName + ':' + (#schemaName ?: '')")
    public List<String> getProcedures(Long dataSourceId, String databaseName, String schemaName) throws SQLException {
        javax.sql.DataSource dataSource = getDataSource(dataSourceId);
        java.sql.Connection conn = null;
        List<String> procedures = new ArrayList<>();

        try {
            conn = dataSource.getConnection();
            String dbProduct = conn.getMetaData().getDatabaseProductName().toUpperCase(Locale.ROOT);

            if (dbProduct.contains("MYSQL") || dbProduct.contains("MARIADB")) {
                String sql = "SELECT ROUTINE_NAME FROM INFORMATION_SCHEMA.ROUTINES WHERE ROUTINE_SCHEMA = ? AND ROUTINE_TYPE = 'PROCEDURE' ORDER BY ROUTINE_NAME";
                try (PreparedStatement ps = conn.prepareStatement(sql)) {
                    ps.setString(1, resolveRoutineOwner(conn, databaseName, false));
                    try (ResultSet rs = ps.executeQuery()) {
                        while (rs.next()) procedures.add(rs.getString(1));
                    }
                }
            } else if (dbProduct.contains("POSTGRE") || dbProduct.contains("OPENGAUSS") || dbProduct.contains("GAUSS")
                    || dbProduct.contains("KINGBASE") || dbProduct.contains("COCKROACH")) {
                String effectiveSchema = schemaName != null ? schemaName : "public";
                String sql = "SELECT p.proname FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace WHERE n.nspname = ? AND p.prokind = 'p' ORDER BY p.proname";
                try (PreparedStatement ps = conn.prepareStatement(sql)) {
                    ps.setString(1, effectiveSchema);
                    try (ResultSet rs = ps.executeQuery()) {
                        while (rs.next()) procedures.add(rs.getString(1));
                    }
                }
            } else if (dbProduct.contains("SQL SERVER")) {
                String catalog = sqlServerCatalogPrefix(databaseName);
                String sql = "SELECT o.name FROM " + catalog + "sys.objects o "
                        + "JOIN " + catalog + "sys.schemas s ON o.schema_id = s.schema_id "
                        + "WHERE o.type = 'P' AND s.name = ? ORDER BY o.name";
                try (PreparedStatement ps = conn.prepareStatement(sql)) {
                    ps.setString(1, effectiveSqlServerSchema(schemaName));
                    try (ResultSet rs = ps.executeQuery()) {
                        while (rs.next()) procedures.add(rs.getString(1));
                    }
                }
            } else if (dbProduct.contains("ORACLE")) {
                String sql = "SELECT OBJECT_NAME FROM ALL_OBJECTS WHERE OWNER = ? AND OBJECT_TYPE = 'PROCEDURE' ORDER BY OBJECT_NAME";
                try (PreparedStatement ps = conn.prepareStatement(sql)) {
                    ps.setString(1, resolveRoutineOwner(conn, databaseName, true));
                    try (ResultSet rs = ps.executeQuery()) {
                        while (rs.next()) procedures.add(rs.getString(1));
                    }
                }
            }
        } finally {
            closeQuietly(conn);
        }

        return procedures;
    }

    @Override
    @Cacheable(value = "meta-triggers", key = "#dataSourceId + ':' + #databaseName + ':' + (#schemaName ?: '')")
    public List<String> getTriggers(Long dataSourceId, String databaseName, String schemaName) throws SQLException {
        javax.sql.DataSource dataSource = getDataSource(dataSourceId);
        java.sql.Connection conn = null;
        List<String> triggers = new ArrayList<>();

        try {
            conn = dataSource.getConnection();
            String dbProduct = conn.getMetaData().getDatabaseProductName().toUpperCase(Locale.ROOT);

            if (dbProduct.contains("MYSQL") || dbProduct.contains("MARIADB")) {
                String sql = "SELECT TRIGGER_NAME FROM INFORMATION_SCHEMA.TRIGGERS WHERE EVENT_OBJECT_SCHEMA = ? ORDER BY TRIGGER_NAME";
                try (PreparedStatement ps = conn.prepareStatement(sql)) {
                    ps.setString(1, resolveRoutineOwner(conn, databaseName, false));
                    try (ResultSet rs = ps.executeQuery()) {
                        while (rs.next()) triggers.add(rs.getString(1));
                    }
                }
            } else if (dbProduct.contains("POSTGRE") || dbProduct.contains("OPENGAUSS") || dbProduct.contains("GAUSS")
                    || dbProduct.contains("KINGBASE") || dbProduct.contains("COCKROACH")) {
                String effectiveSchema = schemaName != null ? schemaName : "public";
                String sql = "SELECT DISTINCT t.tgname FROM pg_trigger t JOIN pg_class c ON t.tgrelid = c.oid JOIN pg_namespace n ON c.relnamespace = n.oid WHERE NOT t.tgisinternal AND n.nspname = ? ORDER BY t.tgname";
                try (PreparedStatement ps = conn.prepareStatement(sql)) {
                    ps.setString(1, effectiveSchema);
                    try (ResultSet rs = ps.executeQuery()) {
                        while (rs.next()) triggers.add(rs.getString(1));
                    }
                }
            } else if (dbProduct.contains("SQL SERVER")) {
                String catalog = sqlServerCatalogPrefix(databaseName);
                String sql = "SELECT t.name FROM " + catalog + "sys.triggers t "
                        + "JOIN " + catalog + "sys.objects o ON t.parent_id = o.object_id "
                        + "JOIN " + catalog + "sys.schemas s ON o.schema_id = s.schema_id "
                        + "WHERE t.parent_id > 0 AND s.name = ? ORDER BY t.name";
                try (PreparedStatement ps = conn.prepareStatement(sql)) {
                    ps.setString(1, effectiveSqlServerSchema(schemaName));
                    try (ResultSet rs = ps.executeQuery()) {
                        while (rs.next()) triggers.add(rs.getString(1));
                    }
                }
            } else if (dbProduct.contains("ORACLE")) {
                String sql = "SELECT TRIGGER_NAME FROM ALL_TRIGGERS WHERE OWNER = ? ORDER BY TRIGGER_NAME";
                try (PreparedStatement ps = conn.prepareStatement(sql)) {
                    ps.setString(1, resolveRoutineOwner(conn, databaseName, true));
                    try (ResultSet rs = ps.executeQuery()) {
                        while (rs.next()) triggers.add(rs.getString(1));
                    }
                }
            } else if (dbProduct.contains("SQLITE")) {
                String sql = "SELECT name FROM sqlite_master WHERE type = 'trigger' ORDER BY name";
                try (PreparedStatement ps = conn.prepareStatement(sql);
                     ResultSet rs = ps.executeQuery()) {
                    while (rs.next()) triggers.add(rs.getString(1));
                }
            }
        } finally {
            closeQuietly(conn);
        }

        return triggers;
    }

    @Override
    @Cacheable(value = "meta-triggers", key = "'tbl:' + #dataSourceId + ':' + #databaseName + ':' + (#schemaName ?: '') + ':' + #triggerName")
    public String getTriggerTable(Long dataSourceId, String databaseName, String schemaName, String triggerName) throws SQLException {
        if (triggerName == null || triggerName.isBlank()) {
            return null;
        }
        javax.sql.DataSource dataSource = getDataSource(dataSourceId);
        java.sql.Connection conn = null;
        try {
            conn = dataSource.getConnection();
            String dbProduct = conn.getMetaData().getDatabaseProductName().toUpperCase(Locale.ROOT);

            String sql;
            String[] params;
            if (dbProduct.contains("MYSQL") || dbProduct.contains("MARIADB")) {
                sql = "SELECT EVENT_OBJECT_TABLE FROM INFORMATION_SCHEMA.TRIGGERS "
                        + "WHERE EVENT_OBJECT_SCHEMA = ? AND TRIGGER_NAME = ?";
                params = new String[]{databaseName, triggerName};
            } else if (dbProduct.contains("POSTGRE") || dbProduct.contains("OPENGAUSS") || dbProduct.contains("GAUSS")
                    || dbProduct.contains("KINGBASE") || dbProduct.contains("COCKROACH")) {
                sql = "SELECT c.relname FROM pg_trigger t JOIN pg_class c ON t.tgrelid = c.oid "
                        + "JOIN pg_namespace n ON c.relnamespace = n.oid "
                        + "WHERE NOT t.tgisinternal AND n.nspname = ? AND t.tgname = ?";
                params = new String[]{schemaName != null ? schemaName : "public", triggerName};
            } else if (dbProduct.contains("SQL SERVER")) {
                String catalog = sqlServerCatalogPrefix(databaseName);
                sql = "SELECT o.name FROM " + catalog + "sys.triggers t "
                        + "JOIN " + catalog + "sys.objects o ON t.parent_id = o.object_id "
                        + "JOIN " + catalog + "sys.schemas s ON o.schema_id = s.schema_id "
                        + "WHERE t.parent_id > 0 AND s.name = ? AND t.name = ?";
                params = new String[]{effectiveSqlServerSchema(schemaName), triggerName};
            } else if (dbProduct.contains("ORACLE")) {
                sql = "SELECT TABLE_NAME FROM ALL_TRIGGERS WHERE OWNER = ? AND TRIGGER_NAME = ?";
                params = new String[]{databaseName, triggerName};
            } else if (dbProduct.contains("SQLITE")) {
                sql = "SELECT tbl_name FROM sqlite_master WHERE type = 'trigger' AND name = ?";
                params = new String[]{triggerName};
            } else {
                return null;
            }

            try (PreparedStatement ps = conn.prepareStatement(sql)) {
                for (int i = 0; i < params.length; i++) {
                    ps.setString(i + 1, params[i]);
                }
                try (ResultSet rs = ps.executeQuery()) {
                    if (rs.next()) {
                        String table = rs.getString(1);
                        return table != null && !table.isBlank() ? table : null;
                    }
                }
            }
        } finally {
            closeQuietly(conn);
        }
        return null;
    }

    private String sqlServerCatalogPrefix(String databaseName) {
        if (databaseName == null || databaseName.isBlank()) {
            return "";
        }
        return SqlIdentifierUtils.quoteId(databaseName, "SQLSERVER") + ".";
    }

    private String effectiveSqlServerSchema(String schemaName) {
        return schemaName != null && !schemaName.isBlank() ? schemaName : "dbo";
    }

    /**
     * 例程类元数据（函数 / 存储过程 / 触发器）的库名回退。
     *
     * <p>getTables / getViews 走 JDBC DatabaseMetaData，databaseName 传 null 表示「不限 catalog」，
     * 驱动会自然落到当前库；而这几个接口是把 databaseName 直接绑进 SQL 的 WHERE 条件，
     * null 就等于匹配不到任何行 —— 调用方少传一个参数，看起来却像「这个库真的没有存储过程」。
     * 这里统一回落到连接自身的 catalog / schema，让两类接口语义一致。
     *
     * @return 可用于 WHERE 绑定的库名/owner；确实取不到时返回原值
     */
    private String resolveRoutineOwner(java.sql.Connection conn, String databaseName, boolean schemaBased) {
        if (databaseName != null && !databaseName.isBlank()) {
            return databaseName;
        }
        try {
            String resolved = schemaBased ? conn.getSchema() : conn.getCatalog();
            if (resolved != null && !resolved.isBlank()) {
                return schemaBased ? resolved.toUpperCase(Locale.ROOT) : resolved;
            }
        } catch (SQLException | AbstractMethodError ignored) {
            // 部分驱动不实现 getSchema()，继续往下走
        }
        return databaseName;
    }

    private String resolveDbType(Long dataSourceId) {
        DataSource config = dataSourceMapper.selectById(dataSourceId);
        if (config == null) throw new BusinessException("数据源不存在");
        return config.getDbType().toUpperCase(Locale.ROOT);
    }

    @Override
    @Cacheable(value = "meta-table-detail", key = "#dataSourceId + ':' + #databaseName + ':' + (#schemaName ?: '') + ':' + #tableName")
    public TableVO getTableDetail(Long dataSourceId, String databaseName, String schemaName, String tableName) throws SQLException {
        DbTypeEnum dbType = DbTypeEnum.fromName(resolveDbType(dataSourceId));
        DbTypeEnum.SchemaStrategy strategy = dbType.getSchemaStrategy();
        javax.sql.DataSource dataSource = getDataSource(dataSourceId);
        java.sql.Connection conn = null;
        ResultSet rs = null;
        TableVO table = new TableVO();
        table.setTableName(tableName);

        String effectiveSchema = resolveEffectiveSchema(dataSourceId, strategy, databaseName, schemaName);
        MetadataScope scope = resolveMetadataScope(dataSourceId, dbType, databaseName, schemaName);

        try {
            conn = dataSource.getConnection();
            if (dbType == DbTypeEnum.IOTDB) {
                return IoTDBMetadataSupport.describeTable(conn, databaseName, tableName);
            }
            if (dbType == DbTypeEnum.MANTICORE) {
                return ManticoreMetadataSupport.describeTable(conn, tableName);
            }
            if (dbType == DbTypeEnum.SPARK) {
                return SparkMetadataSupport.describeTable(conn, databaseName, tableName);
            }
            if (dbType == DbTypeEnum.QUESTDB) {
                return QuestDbMetadataSupport.describeTable(conn, databaseName, schemaName, tableName);
            }
            DatabaseMetaData metaData = conn.getMetaData();

            String catalog = scope.catalog();
            String schema = scope.schema();

            // 获取表注释
            // JDBC metadata lookups commonly match identifiers using the database's unquoted case rules.
            // Try the requested name first, then the driver-declared normalized form, and reuse the actual
            // name returned by the driver for all subsequent metadata and dialect-specific queries.
            String metadataTableName = tableName;
            String[] tableTypes = dbType == DbTypeEnum.DUCKDB
                    ? new String[]{"BASE TABLE"}
                    : new String[]{"TABLE"};
            LinkedHashSet<String> tableNameCandidates = new LinkedHashSet<>();
            tableNameCandidates.add(tableName);
            if (tableName != null) {
                if (metaData.storesLowerCaseIdentifiers()) {
                    tableNameCandidates.add(tableName.toLowerCase(Locale.ROOT));
                }
                if (metaData.storesUpperCaseIdentifiers()) {
                    tableNameCandidates.add(tableName.toUpperCase(Locale.ROOT));
                }
            }
            for (String candidate : tableNameCandidates) {
                rs = metaData.getTables(catalog, schema, candidate, tableTypes);
                if (rs.next()) {
                    String actualTableName = rs.getString("TABLE_NAME");
                    if (StringUtils.hasText(actualTableName)) {
                        metadataTableName = actualTableName;
                    }
                    table.setTableComment(rs.getString("REMARKS"));
                    closeQuietly(rs);
                    rs = null;
                    break;
                }
                closeQuietly(rs);
                rs = null;
            }

            // 获取主键
            List<String> primaryKeys = new ArrayList<>();
            Set<String> primaryKeyNames = new LinkedHashSet<>();
            rs = metaData.getPrimaryKeys(catalog, schema, metadataTableName);
            while (rs.next()) {
                primaryKeys.add(rs.getString("COLUMN_NAME"));
                String primaryKeyName = rs.getString("PK_NAME");
                if (StringUtils.hasText(primaryKeyName)) {
                    primaryKeyNames.add(primaryKeyName);
                }
            }
            closeQuietly(rs);

            // 获取字段信息
            List<TableVO.ColumnVO> columns = new ArrayList<>();
            rs = metaData.getColumns(catalog, schema, metadataTableName, "%");
            int autoIncrementColumn = findColumnIgnoreCase(rs, "IS_AUTOINCREMENT");
            while (rs.next()) {
                TableVO.ColumnVO column = new TableVO.ColumnVO();
                column.setColumnName(rs.getString("COLUMN_NAME"));
                column.setDataType(rs.getString("TYPE_NAME"));
                column.setColumnSize(rs.getInt("COLUMN_SIZE"));
                int decDigits = rs.getInt("DECIMAL_DIGITS");
                column.setDecimalDigits(rs.wasNull() ? null : decDigits);
                column.setNullable(rs.getInt("NULLABLE") == DatabaseMetaData.columnNullable);
                column.setDefaultValue(rs.getString("COLUMN_DEF"));
                column.setColumnComment(rs.getString("REMARKS"));
                column.setPrimaryKey(primaryKeys.contains(column.getColumnName()));
                
                // JDBC drivers are inconsistent here: Hive exposes the JDBC-standard field as
                // `is_auto_increment` and performs case-sensitive label lookup. Treat the optional
                // metadata column as absent instead of failing the entire table detail/DDL flow.
                String autoIncrement = autoIncrementColumn > 0 ? rs.getString(autoIncrementColumn) : null;
                column.setAutoIncrement("YES".equalsIgnoreCase(autoIncrement));
                
                columns.add(column);
            }
            table.setColumns(columns);
            closeQuietly(rs);

            String dbProduct = metaData.getDatabaseProductName().toUpperCase(Locale.ROOT);
            if (isMySqlProduct(dbProduct)) {
                applyMysqlColumnComments(conn, catalog, metadataTableName, columns);
            } else if (isOracleProduct(dbProduct)) {
                applyOracleComments(conn, effectiveSchema, databaseName, metadataTableName, table, columns);
            } else if (isSqlServerProduct(dbProduct)) {
                applySqlServerComments(conn, catalog, effectiveSchema, metadataTableName, table, columns);
            }

            // 获取索引信息。非 PostgreSQL 方言继续使用原 JDBC 路径；PostgreSQL 再用 catalog
            // 补全 expression/predicate/raw definition，避免 JDBC 丢失表达式索引和 partial index。
            List<TableVO.IndexVO> indices = new ArrayList<>();
            try {
                rs = metaData.getIndexInfo(catalog, schema, metadataTableName, false, false);

                String currentIndexName = null;
                TableVO.IndexVO currentIndex = null;

                while (rs.next()) {
                    String indexName = rs.getString("INDEX_NAME");
                    if (indexName == null) continue;

                    if (!indexName.equals(currentIndexName)) {
                        currentIndex = new TableVO.IndexVO();
                        currentIndex.setIndexName(indexName);
                        currentIndex.setUnique(!rs.getBoolean("NON_UNIQUE"));
                        currentIndex.setPrimaryKey(isPrimaryKeyIndex(indexName, primaryKeyNames));
                        currentIndex.setColumnNames(new ArrayList<>());
                        indices.add(currentIndex);
                        currentIndexName = indexName;
                    }

                    String columnName = rs.getString("COLUMN_NAME");
                    if (columnName != null) {
                        currentIndex.getColumnNames().add(columnName);
                    }
                }
            } catch (Exception e) {
                // ClickHouse and some DBs don't support getIndexInfo. PostgreSQL catalog enrichment below
                // remains authoritative and can also recover when its JDBC metadata path is incomplete.
            } finally {
                closeQuietly(rs);
            }
            if (dbType == DbTypeEnum.POSTGRESQL) {
                try {
                    enrichPostgresIndexes(conn, effectiveSchema, metadataTableName, indices, primaryKeyNames);
                } catch (Exception e) {
                    logMetadataWarning("PostgreSQL index catalog", dataSourceId,
                            effectiveSchema, metadataTableName, e);
                }
            }
            table.setIndices(indices);

            // 获取外键信息
            List<TableVO.ForeignKeyVO> foreignKeys = new ArrayList<>();
            try {
                rs = metaData.getImportedKeys(catalog, schema, metadataTableName);
                int referencedSchemaColumn = findColumnIgnoreCase(rs, "PKTABLE_SCHEM");
                while (rs.next()) {
                    TableVO.ForeignKeyVO fk = new TableVO.ForeignKeyVO();
                    fk.setConstraintName(rs.getString("FK_NAME"));
                    fk.setColumnName(rs.getString("FKCOLUMN_NAME"));
                    fk.setReferencedSchemaName(referencedSchemaColumn > 0
                            ? rs.getString(referencedSchemaColumn) : null);
                    fk.setReferencedTableName(rs.getString("PKTABLE_NAME"));
                    fk.setReferencedColumnName(rs.getString("PKCOLUMN_NAME"));
                    fk.setUpdateRule(rs.getInt("UPDATE_RULE"));
                    fk.setDeleteRule(rs.getInt("DELETE_RULE"));
                    foreignKeys.add(fk);
                }
            } catch (Exception e) {
                // ClickHouse and some DBs don't support getImportedKeys
            } finally {
                closeQuietly(rs);
            }
            table.setForeignKeys(foreignKeys);

            // 对于方言查询，schema 参数需按策略处理
            String dialectSchema = databaseName;
            if (strategy == DbTypeEnum.SchemaStrategy.CATALOG_THEN_SCHEMA) {
                dialectSchema = effectiveSchema;
            } else if (strategy == DbTypeEnum.SchemaStrategy.SCHEMA_ONLY) {
                dialectSchema = effectiveSchema;
            }

            // Get CHECK constraints
            try {
                List<TableVO.CheckConstraintVO> checkConstraints = fetchCheckConstraints(conn, dialectSchema, metadataTableName, dbProduct);
                table.setCheckConstraints(checkConstraints);
            } catch (Exception e) {
                logMetadataWarning("CHECK constraint metadata", dataSourceId,
                        dialectSchema, metadataTableName, e);
                table.setCheckConstraints(new ArrayList<>());
            }

            // Get triggers
            try {
                List<TableVO.TriggerVO> triggers = fetchTriggers(conn, dialectSchema, metadataTableName, dbProduct, jdbcTemplateOf(dataSourceMapper.selectById(dataSourceId)));
                table.setTriggers(triggers);
            } catch (Exception e) {
                table.setTriggers(new ArrayList<>());
            }

            // Get table options
            try {
                TableVO.TableOptionsVO opts = fetchTableOptions(conn, dialectSchema, metadataTableName, dbProduct);
                table.setTableOptions(opts);
            } catch (Exception e) {
                // Non-critical
            }

        } finally {
            closeQuietly(rs);
            closeQuietly(conn);
        }

        return table;
    }

    @Override
    public SchemaHintVO getSchemaHint(Long dataSourceId, String databaseName, String schemaName) throws SQLException {
        return getSchemaHint(dataSourceId, databaseName, schemaName, true);
    }

    @Override
    public SchemaHintVO getSchemaHint(Long dataSourceId, String databaseName, String schemaName, boolean includeColumns) throws SQLException {
        SchemaHintVO hint = new SchemaHintVO();
        List<String> tables = getTables(dataSourceId, databaseName, schemaName);
        if (tables == null || tables.isEmpty()) {
            hint.setTables(java.util.Collections.emptyList());
            hint.setColumns(java.util.Collections.emptyMap());
            return hint;
        }

        // tables 始终返回全量名称供 Monaco 补全；列信息只给前 200 张表，控制大库开销。
        List<String> columnBudgetTables = tables.size() > 200 ? tables.subList(0, 200) : tables;

        // 补全场景 includeColumns=false：全量返回表名，列由前端按需 getTableDetail 懒加载。
        if (!includeColumns) {
            java.util.Map<String, List<String>> emptyColumns = new java.util.LinkedHashMap<>();
            for (String tableName : tables) {
                emptyColumns.put(tableName, java.util.Collections.emptyList());
            }
            hint.setTables(tables);
            hint.setColumns(emptyColumns);
            return hint;
        }

        DbTypeEnum dbType = DbTypeEnum.fromName(resolveDbType(dataSourceId));
        if (isDedicatedMetadataType(dbType)) {
            SchemaHintVO budgetHint = buildSchemaHintForTables(
                    dataSourceId, databaseName, schemaName, columnBudgetTables);
            java.util.Map<String, List<String>> orderedColumns = new java.util.LinkedHashMap<>();
            java.util.Map<String, List<String>> orderedColumnDetails = new java.util.LinkedHashMap<>();
            for (String tableName : tables) {
                orderedColumns.put(tableName, budgetHint.getColumns()
                        .getOrDefault(tableName, java.util.Collections.emptyList()));
                orderedColumnDetails.put(tableName, budgetHint.getColumnDetails()
                        .getOrDefault(tableName, java.util.Collections.emptyList()));
            }
            budgetHint.setTables(tables);
            budgetHint.setColumns(orderedColumns);
            budgetHint.setColumnDetails(orderedColumnDetails);
            return budgetHint;
        }

        java.util.Set<String> tableSet = new java.util.HashSet<>(columnBudgetTables);
        java.util.Map<String, List<String>> columnMap = new java.util.LinkedHashMap<>();

        // 一次 JDBC 批量调用读取列，响应中只保留预算内表的列，避免逐表 N+1。
        MetadataScope scope = resolveMetadataScope(dataSourceId, dbType, databaseName, schemaName);
        javax.sql.DataSource dataSource = getDataSource(dataSourceId);
        java.sql.Connection conn = null;
        ResultSet rs = null;
        try {
            conn = dataSource.getConnection();
            DatabaseMetaData metaData = conn.getMetaData();
            rs = metaData.getColumns(scope.catalog(), scope.schema(), "%", "%");
            while (rs.next()) {
                String tableName = rs.getString("TABLE_NAME");
                if (!tableSet.contains(tableName)) continue;
                String columnName = rs.getString("COLUMN_NAME");
                columnMap.computeIfAbsent(tableName, k -> new java.util.ArrayList<>()).add(columnName);
            }
        } finally {
            closeQuietly(rs);
            closeQuietly(conn);
        }

        // columns 与全量 tables 同序；预算外表显式返回空列表。
        java.util.Map<String, List<String>> orderedMap = new java.util.LinkedHashMap<>();
        for (String tableName : tables) {
            orderedMap.put(tableName, columnMap.getOrDefault(tableName, java.util.Collections.emptyList()));
        }
        hint.setTables(tables);
        hint.setColumns(orderedMap);
        return hint;
    }

    @Override
    public SchemaHintVO getSmartSchemaContext(Long dataSourceId, String databaseName, String schemaName, String userQuery) throws SQLException {
        List<String> allTables = getTables(dataSourceId, databaseName, schemaName);
        if (allTables == null || allTables.isEmpty()) {
            SchemaHintVO empty = new SchemaHintVO();
            empty.setTables(java.util.Collections.emptyList());
            empty.setColumns(java.util.Collections.emptyMap());
            return empty;
        }

        // 小库直接返回全部
        if (allTables.size() <= 100) {
            return buildSchemaHintForTables(dataSourceId, databaseName, schemaName, allTables);
        }

        // 大库场景：基于用户查询做关键词匹配筛选
        String normalizedQuery = (userQuery == null ? "" : userQuery).toLowerCase(Locale.ROOT);
        Set<String> keywords = Arrays.stream(normalizedQuery.split("[^a-z0-9_]+"))
                .filter(s -> s.length() >= 2)
                .collect(Collectors.toSet());

        // 表名匹配度打分
        List<TableScore> scored = new ArrayList<>();
        for (String table : allTables) {
            String lowerTable = table.toLowerCase(Locale.ROOT);
            int score = 0;
            for (String kw : keywords) {
                if (lowerTable.contains(kw)) {
                    score += kw.length() >= 4 ? 3 : 2;
                    if (lowerTable.equals(kw)) score += 5; // 完全匹配加分
                }
            }
            scored.add(new TableScore(table, score));
        }

        // 按匹配度排序，取前 100
        scored.sort((a, b) -> Integer.compare(b.score, a.score));
        List<String> selected = scored.stream()
                .limit(100)
                .map(ts -> ts.table)
                .collect(Collectors.toList());

        return buildSchemaHintForTables(dataSourceId, databaseName, schemaName, selected);
    }

    @Override
    public SchemaHintVO getSchemaContextForSql(Long dataSourceId, String databaseName, String schemaName, String sql) throws SQLException {
        // SQL 为空：无表可抽，回退到关键词召回（等价于空查询，返回全库/截断）
        if (sql == null || sql.isBlank()) {
            return getSmartSchemaContext(dataSourceId, databaseName, schemaName, sql);
        }

        // 用 Druid AST 精准抽物理表（小写、去重）
        String dbType = null;
        DataSource config = dataSourceMapper.selectById(dataSourceId);
        if (config != null) {
            dbType = config.getDbType();
        }
        DruidSqlAnalyzer.ParseResult parseResult = druidSqlAnalyzer.parse(sql, dbType);
        Set<String> referenced = parseResult.isSuccess()
                ? druidSqlAnalyzer.extractTables(parseResult.getStatements())
                : java.util.Collections.emptySet();

        // 解析失败或未抽到任何表：回退到关键词召回，保证 AI 仍有上下文
        if (referenced.isEmpty()) {
            return getSmartSchemaContext(dataSourceId, databaseName, schemaName, sql);
        }

        // 抽到的表名是小写，需与实际库表名（可能大写/混合大小写）做大小写不敏感匹配，
        // 用实际表名喂 buildSchemaHintForTables（元数据查询按实际 TABLE_NAME 命中）。
        List<String> allTables = getTables(dataSourceId, databaseName, schemaName);
        Map<String, String> lowerToActual = new LinkedHashMap<>();
        boolean ioTdb = config != null && DbTypeEnum.fromName(config.getDbType()) == DbTypeEnum.IOTDB;
        if (allTables != null) {
            for (String t : allTables) {
                if (t != null) {
                    lowerToActual.putIfAbsent(t.toLowerCase(Locale.ROOT), t);
                    if (ioTdb) {
                        String relative = IoTDBMetadataSupport.relativeTableName(databaseName, t);
                        lowerToActual.putIfAbsent(relative.toLowerCase(Locale.ROOT), t);
                        lowerToActual.putIfAbsent(bareTableName(relative).toLowerCase(Locale.ROOT), t);
                    }
                }
            }
        }

        // Druid 对 schema 限定名（schema.table）和跨库名（db.schema.table）会返回完整限定串，
        // 而库中 TABLE_NAME 只有裸表名。匹配时先按完整名命中，未命中再剥掉限定前缀取最后一段（裸表名）再匹配，
        // 否则 schema-qualified / db.schema.table 引用永远匹配失败，喂给 AI 的列会是空的。
        List<String> matched = new ArrayList<>();
        boolean anyInDb = false;
        for (String ref : referenced) {
            String actual = resolveReferencedTable(ref, lowerToActual);
            if (actual != null) {
                anyInDb = true;
                matched.add(actual);
            } else {
                // 未在库中命中的引用（视图/CTE 残留/真正的跨库表）保留裸表名，
                // 元数据查询查不到会返回空列，业务层容错。
                matched.add(bareTableName(ref));
            }
        }

        // 全部引用都不在库中（例如纯 CTE 或跨库）→ 回退关键词召回，避免喂空 schema
        if (!anyInDb) {
            return getSmartSchemaContext(dataSourceId, databaseName, schemaName, sql);
        }

        return buildSchemaHintForTables(dataSourceId, databaseName, schemaName, matched);
    }

    /**
     * 把 Druid 抽出的引用名（可能是 {@code table} / {@code schema.table} / {@code db.schema.table}）
     * 解析为库中实际 TABLE_NAME。
     * <p>
     * 匹配顺序：① 完整引用名（大小写不敏感）② 剥掉限定前缀后的裸表名。命中返回实际名，否则返回 null。
     *
     * @param ref           Druid 抽出的引用名（已小写）
     * @param lowerToActual  小写表名 → 实际 TABLE_NAME 映射
     * @return 命中的实际表名，或 null（不在库中）
     */
    static String resolveReferencedTable(String ref, Map<String, String> lowerToActual) {
        if (ref == null || ref.isBlank() || lowerToActual == null) {
            return null;
        }
        String lower = ref.toLowerCase(Locale.ROOT);
        // ① 完整引用名直接命中（库表名本身就带点的极少见场景也覆盖）
        String actual = lowerToActual.get(lower);
        if (actual != null) {
            return actual;
        }
        // ② 剥掉 schema/db 限定前缀，取最后一段裸表名再匹配
        String bare = bareTableName(lower);
        if (!bare.equals(lower)) {
            return lowerToActual.get(bare);
        }
        return null;
    }

    /**
     * 取限定名的最后一段裸表名：{@code db.schema.table} → {@code table}，{@code schema.table} → {@code table}。
     * 无点则原样返回。
     */
    static String bareTableName(String ref) {
        if (ref == null) {
            return null;
        }
        int dot = ref.lastIndexOf('.');
        return dot >= 0 && dot < ref.length() - 1 ? ref.substring(dot + 1) : ref;
    }

    private record TableScore(String table, int score) {}

    private SchemaHintVO buildSchemaHintForTables(Long dataSourceId, String databaseName, String schemaName, List<String> tables) throws SQLException {
        SchemaHintVO hint = new SchemaHintVO();
        if (tables == null || tables.isEmpty()) {
            hint.setTables(java.util.Collections.emptyList());
            hint.setColumns(java.util.Collections.emptyMap());
            hint.setColumnDetails(java.util.Collections.emptyMap());
            return hint;
        }

        Set<String> tableSet = new HashSet<>(tables);
        Map<String, List<String>> columnMap = new LinkedHashMap<>();
        Map<String, List<String>> columnDetailMap = new LinkedHashMap<>();

        DbTypeEnum dbType = DbTypeEnum.fromName(resolveDbType(dataSourceId));
        if (isDedicatedMetadataType(dbType)) {
            for (String tableName : tables) {
                TableVO table = getTableDetail(dataSourceId, databaseName, schemaName, tableName);
                List<String> columns = new ArrayList<>();
                List<String> columnDetails = new ArrayList<>();
                if (table != null && table.getColumns() != null) {
                    for (TableVO.ColumnVO column : table.getColumns()) {
                        String columnName = column.getColumnName();
                        if (columnName == null) {
                            continue;
                        }
                        columns.add(columnName);
                        StringBuilder detail = new StringBuilder(columnName);
                        if (StringUtils.hasText(column.getDataType())) {
                            detail.append(": ").append(column.getDataType());
                            if (column.getColumnSize() != null && column.getColumnSize() > 0) {
                                detail.append("(").append(column.getColumnSize());
                                if (column.getDecimalDigits() != null && column.getDecimalDigits() > 0) {
                                    detail.append(",").append(column.getDecimalDigits());
                                }
                                detail.append(")");
                            }
                        }
                        if (Boolean.TRUE.equals(column.getPrimaryKey())) {
                            detail.append(" PK");
                        }
                        if (Boolean.FALSE.equals(column.getNullable())) {
                            detail.append(" NOT NULL");
                        }
                        if (StringUtils.hasText(column.getDefaultValue())) {
                            detail.append(" DEFAULT ").append(column.getDefaultValue());
                        }
                        if (StringUtils.hasText(column.getColumnComment())) {
                            detail.append(" COMMENT '").append(column.getColumnComment()).append("'");
                        }
                        columnDetails.add(detail.toString());
                    }
                }
                columnMap.put(tableName, columns);
                columnDetailMap.put(tableName, columnDetails);
            }
            hint.setTables(tables);
            hint.setColumns(columnMap);
            hint.setColumnDetails(columnDetailMap);
            return hint;
        }

        MetadataScope scope = resolveMetadataScope(dataSourceId, dbType, databaseName, schemaName);
        javax.sql.DataSource dataSource = getDataSource(dataSourceId);
        Connection conn = null;
        ResultSet rs = null;
        try {
            conn = dataSource.getConnection();
            DatabaseMetaData metaData = conn.getMetaData();
            rs = metaData.getColumns(scope.catalog(), scope.schema(), "%", "%");
            while (rs.next()) {
                String tableName = rs.getString("TABLE_NAME");
                if (!tableSet.contains(tableName)) continue;
                String columnName = rs.getString("COLUMN_NAME");
                columnMap.computeIfAbsent(tableName, k -> new ArrayList<>()).add(columnName);

                // 构建详细的列信息（用于 AI 上下文）
                String typeName = rs.getString("TYPE_NAME");
                int columnSize = rs.getInt("COLUMN_SIZE");
                int decimalDigits = rs.getInt("DECIMAL_DIGITS");
                String isNullable = rs.getString("IS_NULLABLE");
                String columnDef = rs.getString("COLUMN_DEF");
                String remarks = rs.getString("REMARKS");

                StringBuilder detail = new StringBuilder();
                detail.append(columnName);
                if (typeName != null && !typeName.isEmpty()) {
                    detail.append(": ").append(typeName);
                    if (columnSize > 0) {
                        detail.append("(").append(columnSize);
                        if (decimalDigits > 0) {
                            detail.append(",").append(decimalDigits);
                        }
                        detail.append(")");
                    }
                }
                if ("NO".equalsIgnoreCase(isNullable)) {
                    detail.append(" NOT NULL");
                }
                if (columnDef != null && !columnDef.isEmpty()) {
                    detail.append(" DEFAULT ").append(columnDef);
                }
                if (remarks != null && !remarks.isEmpty()) {
                    detail.append(" COMMENT '").append(remarks).append("'");
                }
                columnDetailMap.computeIfAbsent(tableName, k -> new ArrayList<>()).add(detail.toString());
            }
        } finally {
            closeQuietly(rs);
            closeQuietly(conn);
        }

        Map<String, List<String>> orderedMap = new LinkedHashMap<>();
        Map<String, List<String>> orderedDetailMap = new LinkedHashMap<>();
        for (String tableName : tables) {
            orderedMap.put(tableName, columnMap.getOrDefault(tableName, java.util.Collections.emptyList()));
            orderedDetailMap.put(tableName, columnDetailMap.getOrDefault(tableName, java.util.Collections.emptyList()));
        }
        hint.setTables(tables);
        hint.setColumns(orderedMap);
        hint.setColumnDetails(orderedDetailMap);
        return hint;
    }

    @Override
    public List<Map<String, Object>> getSequences(Long dataSourceId, String schemaName) throws SQLException {
        DataSource config = dataSourceMapper.selectById(dataSourceId);
        if (config == null) throw new BusinessException("数据源不存在");
        String dbType = config.getDbType().toUpperCase(Locale.ROOT);
        if (!isPgFamily(dbType)) {
            return java.util.Collections.emptyList();
        }
        JdbcTemplate jdbc = jdbcTemplateOf(config);
        String schema = StringUtils.hasText(schemaName) ? schemaName : "public";
        String sql = "SELECT sequencename, start_value, min_value, max_value, increment_by, cycle, last_value " +
                "FROM pg_sequences WHERE schemaname = ? ORDER BY sequencename";
        return jdbc.queryForList(sql, schema);
    }

    @Override
    public List<Map<String, Object>> getExtensions(Long dataSourceId) throws SQLException {
        DataSource config = dataSourceMapper.selectById(dataSourceId);
        if (config == null) throw new BusinessException("数据源不存在");
        String dbType = config.getDbType().toUpperCase(Locale.ROOT);
        if (!isPgFamily(dbType)) {
            return java.util.Collections.emptyList();
        }
        JdbcTemplate jdbc = jdbcTemplateOf(config);
        String sql = "SELECT extname AS name, extversion AS version FROM pg_extension ORDER BY extname";
        return jdbc.queryForList(sql);
    }

    @Override
    public List<Map<String, Object>> getTablespaces(Long dataSourceId) throws SQLException {
        DataSource config = dataSourceMapper.selectById(dataSourceId);
        if (config == null) throw new BusinessException("数据源不存在");
        String dbType = config.getDbType().toUpperCase(Locale.ROOT);
        if (!isPgFamily(dbType) && !dbType.contains("ORACLE")) {
            return java.util.Collections.emptyList();
        }
        JdbcTemplate jdbc = jdbcTemplateOf(config);
        String sql = "SELECT spcname AS name, pg_size_pretty(pg_tablespace_size(oid)) AS size FROM pg_tablespace ORDER BY spcname";
        return jdbc.queryForList(sql);
    }

    private boolean isPgFamily(String dbType) {
        return dbType.contains("POSTGRESQL") || dbType.contains("OPENGAUSS") || dbType.contains("GAUSSDB")
                || dbType.contains("KINGBASE") || dbType.contains("COCKROACH");
    }

    @Override
    @CacheEvict(value = {"meta-tables", "meta-views", "meta-table-detail"}, allEntries = true)
    public void renameObject(RenameObjectDTO dto) throws SQLException {
        DataSource config = dataSourceMapper.selectById(dto.getDataSourceId());
        if (config == null) {
            throw new BusinessException("数据源不存在");
        }
        String dbType = config.getDbType().toUpperCase(Locale.ROOT);
        boolean isView = "view".equalsIgnoreCase(dto.getObjectType());

        String sql = buildRenameSql(dbType, dto.getDatabaseName(), dto.getSchemaName(),
                dto.getOldName(), dto.getNewName(), isView);

        JdbcTemplate jdbcTemplate = jdbcTemplateOf(config);
        try {
            jdbcTemplate.execute((ConnectionCallback<Void>) con -> {
                boolean prev = con.getAutoCommit();
                try {
                    con.setAutoCommit(true);
                    try (Statement st = con.createStatement()) {
                        st.executeUpdate(sql);
                    }
                } finally {
                    try {
                        con.setAutoCommit(prev);
                    } catch (SQLException ignored) {
                        // ignore
                    }
                }
                return null;
            });
        } catch (Exception e) {
            throw new BusinessException("重命名失败: " + e.getMessage());
        }
    }

    private String buildRenameSql(String dbType, String databaseName, String schemaName,
                                  String oldName, String newName, boolean isView) {
        String old = quoteName(oldName, dbType);
        String neu = quoteName(newName, dbType);

        // MySQL family (including OceanBase, TiDB, Doris, StarRocks, GBase8a)
        if (dbType.contains("MYSQL") || dbType.contains("MARIADB")
                || dbType.contains("OCEANBASE") || dbType.contains("TIDB")
                || dbType.contains("DORIS") || dbType.contains("STARROCKS")
                || dbType.contains("PERCONA") || dbType.contains("MATRIXONE")
                || dbType.contains("GREPTIMEDB")
                || dbType.contains("GBASE8A")) {
            String db = quoteName(databaseName != null ? databaseName : schemaName, dbType);
            return "RENAME TABLE " + db + "." + old + " TO " + db + "." + neu;
        }

        // PostgreSQL family
        if (dbType.contains("POSTGRESQL") || dbType.contains("OPENGAUSS")
                || dbType.contains("GAUSSDB") || dbType.contains("KINGBASE")
                || dbType.contains("SUNDB") || dbType.contains("COCKROACHDB")
                || dbType.contains("TIMESCALEDB") || dbType.equals("EDB")
                || dbType.contains("NEON") || dbType.contains("SUPABASE")
                || dbType.contains("RISINGWAVE") || dbType.contains("MATERIALIZE")
                || dbType.contains("CRATEDB")
                || dbType.contains("REDSHIFT") || dbType.contains("H2")
                || dbType.contains("DB2")) {
            String schema = quoteName(schemaName != null ? schemaName : databaseName, dbType);
            String qOld = quoteName(oldName, dbType);
            String qNeu = quoteName(newName, dbType);
            if (isView) {
                return "ALTER VIEW " + schema + "." + qOld + " RENAME TO " + qNeu;
            }
            return "ALTER TABLE " + schema + "." + qOld + " RENAME TO " + qNeu;
        }

        // SQL Server
        if (dbType.contains("SQLSERVER") || dbType.contains("AZURE_SQL")
                || dbType.contains("AZURE_SYNAPSE") || dbType.contains("BABELFISH")) {
            String schema = quoteName(schemaName != null ? schemaName : "dbo", dbType);
            return "EXEC sp_rename '" + schema + "." + oldName.replace("'", "''") + "', '" + newName.replace("'", "''") + "'";
        }

        // Oracle, DM：RENAME 语句不支持 schema 限定名（ORA-03001 未实施的功能，
        // 2026-09-08 XE 实测），跨 schema 重命名必须走 ALTER TABLE schema.old RENAME TO new。
        // schema 只认 schemaName —— Oracle 的 databaseName 是 service/SID 不是用户，
        // 拿它兜底会拼出 "XE"."t" 这类无效限定；schemaName 缺省时退回裸 RENAME
        // （作用于登录用户的默认 schema）。DM 兼容该语法；
        // GBase8s / Informix 维持原 RENAME 形式（各自的 rename 语义未实库验证）。
        if (dbType.contains("ORACLE") || dbType.contains("DM")) {
            String qOld = quoteName(oldName, dbType);
            String qNeu = quoteName(newName, dbType);
            if (schemaName != null && !schemaName.isEmpty()) {
                String schema = quoteName(schemaName, dbType);
                if (isView) {
                    // 视图改名没有 ALTER 形式，只能 RENAME 裸名：作用对象是连接默认
                    // schema，跨 schema 的视图重命名是 Oracle 本身的语法限制。
                    return "RENAME " + qOld + " TO " + qNeu;
                }
                return "ALTER TABLE " + schema + "." + qOld + " RENAME TO " + qNeu;
            }
            return "RENAME " + qOld + " TO " + qNeu;
        }
        if (dbType.contains("GBASE8S") || dbType.contains("INFORMIX")) {
            String qOld = quoteName(oldName, dbType);
            String qNeu = quoteName(newName, dbType);
            return "RENAME " + qOld + " TO " + qNeu;
        }

        // SQLite
        if (dbType.contains("SQLITE")) {
            if (isView) {
                throw new BusinessException("SQLite 不支持重命名视图");
            }
            String qOld = quoteName(oldName, dbType);
            String qNeu = quoteName(newName, dbType);
            return "ALTER TABLE " + qOld + " RENAME TO " + qNeu;
        }

        throw new BusinessException("不支持的数据库类型: " + dbType);
    }

    private String quoteName(String name, String dbType) {
        if (name == null || name.isEmpty()) {
            return "";
        }
        // Escape quote characters within the name
        if (dbType.contains("MYSQL") || dbType.contains("MARIADB")
                || dbType.contains("OCEANBASE") || dbType.contains("TIDB")
                || dbType.contains("DORIS") || dbType.contains("STARROCKS")
                || dbType.contains("PERCONA") || dbType.contains("MATRIXONE")
                || dbType.contains("GREPTIMEDB")
                || dbType.contains("GBASE8A")) {
            return "`" + name.replace("`", "``") + "`";
        }
        // SQL Server uses brackets by default, but double quotes are also supported
        if (dbType.contains("SQLSERVER") || dbType.contains("AZURE_SQL")
                || dbType.contains("AZURE_SYNAPSE") || dbType.contains("BABELFISH")) {
            return "[" + name.replace("]", "]]") + "]";
        }
        // PostgreSQL, Oracle, SQLite, etc. use double quotes
        return "\"" + name.replace("\"", "\"\"") + "\"";
    }

    @Override
    @Transactional(propagation = Propagation.NOT_SUPPORTED)
    public CreateDatabaseResultVO createDatabase(CreateDatabaseDTO dto) {
        DataSource config = dataSourceMapper.selectById(dto.getDataSourceId());
        if (config == null) {
            throw new BusinessException("数据源不存在");
        }
        String raw = dto.getDatabaseName().trim();
        // ".db" 是 3 个字符：原先按 4 剥会多吞一个字符（legacy.db → legac），
        // 且 raw 恰为 ".db" 时 substring(0, -1) 直接抛 StringIndexOutOfBoundsException。
        String name = raw.endsWith(".db") ? raw.substring(0, raw.length() - 3) : raw;
        if (name.isEmpty()) {
            throw new BusinessException("库名无效");
        }
        String type = config.getDbType().toUpperCase(Locale.ROOT);
        return switch (type) {
            case "MYSQL", "MARIADB", "OCEANBASE", "TIDB", "DORIS", "STARROCKS" -> createMysqlDatabase(config, name);
            case "POSTGRESQL", "OPENGAUSS", "GAUSSDB", "KINGBASE", "KINGBASE_ES", "SUNDB", "COCKROACHDB", "REDSHIFT" ->
                    createPostgresDatabase(config, name);
            case "SQLSERVER" -> createSqlServerDatabase(config, name);
            case "SQLITE" -> createFileDatabase(name, "SQLITE", ".db", "org.sqlite.JDBC");
            case "DUCKDB" -> createFileDatabase(name, "DUCKDB", ".duckdb", "org.duckdb.DuckDBDriver");
            case "ORACLE", "OCEANBASE_ORACLE" -> throw new BusinessException("Oracle 语法体系需在库端创建表空间/用户，当前版本不提供向导");
            default -> throw new BusinessException("不支持的数据库类型: " + type);
        };
    }

    private CreateDatabaseResultVO createMysqlDatabase(DataSource config, String name) {
        JdbcTemplate jdbcTemplate = jdbcTemplateOf(config);
        String sql = "CREATE DATABASE `" + name + "` DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci";
        runDdlAutocommit(jdbcTemplate, sql);
        CreateDatabaseResultVO vo = new CreateDatabaseResultVO();
        vo.setMessage("已创建 MySQL 数据库: " + name);
        return vo;
    }

    private CreateDatabaseResultVO createPostgresDatabase(DataSource config, String name) {
        if (PG_RESERVED_DB_NAMES.contains(name.toLowerCase(Locale.ROOT))) {
            throw new BusinessException("该名称为 PostgreSQL 系统保留库名");
        }
        JdbcTemplate jdbcTemplate = jdbcTemplateOf(config);
        String sql = "CREATE DATABASE \"" + name.replace("\"", "\"\"") + "\"";
        runDdlAutocommit(jdbcTemplate, sql);
        CreateDatabaseResultVO vo = new CreateDatabaseResultVO();
        vo.setMessage("已创建 PostgreSQL 数据库: " + name);
        return vo;
    }

    private CreateDatabaseResultVO createSqlServerDatabase(DataSource config, String name) {
        JdbcTemplate jdbcTemplate = jdbcTemplateOf(config);
        String sql = "CREATE DATABASE [" + name.replace("]", "]]") + "]";
        runDdlAutocommit(jdbcTemplate, sql);
        CreateDatabaseResultVO vo = new CreateDatabaseResultVO();
        vo.setMessage("已创建 SQL Server 数据库: " + name);
        return vo;
    }

    private CreateDatabaseResultVO createFileDatabase(String stem, String dbType, String suffix, String driverClass) {
        try {
            Path dir = Path.of(System.getProperty("user.home"), ".magic-sql-ai", "files");
            Files.createDirectories(dir);
            Path file = dir.resolve(stem + suffix);
            if (Files.exists(file)) {
                throw new BusinessException("该文件已存在: " + file);
            }
            String normalizedFile = file.toAbsolutePath().normalize().toString().replace('\\', '/');
            String url = "SQLITE".equals(dbType)
                    ? "jdbc:sqlite:" + normalizedFile
                    : "jdbc:duckdb:" + normalizedFile;
            try (Connection ignored = DriverManager.getConnection(url)) {
                // 创建有效 SQLite 文件
            }

            String displayName = stem + " (" + dbType + ")";
            int n = 1;
            while (dataSourceMapper.selectCount(new LambdaQueryWrapper<DataSource>().eq(DataSource::getName, displayName)) > 0) {
                displayName = stem + "_" + n + " (" + dbType + ")";
                n++;
            }

            DataSource entity = new DataSource();
            entity.setName(displayName);
            entity.setDbType(dbType);
            entity.setUrl(url);
            entity.setDriverClass(driverClass);
            dataSourceMapper.insert(entity);

            CreateDatabaseResultVO vo = new CreateDatabaseResultVO();
            vo.setMessage("已创建 " + dbType + " 文件并添加连接: " + file);
            vo.setNewDataSource(toDataSourceVo(dataSourceMapper.selectById(entity.getId())));
            return vo;
        } catch (BusinessException e) {
            throw e;
        } catch (Exception e) {
            throw new BusinessException("创建文件数据库失败: " + e.getMessage());
        }
    }

    private JdbcTemplate jdbcTemplateOf(DataSource config) {
        assertRelationalMetadataSupported(config);
        try {
            return DynamicDataSource.getJdbcTemplate(withDecryptedPassword(config));
        } catch (SQLException e) {
            throw new BusinessException("获取连接失败: " + e.getMessage());
        }
    }

    private void runDdlAutocommit(JdbcTemplate jdbcTemplate, String sql) {
        try {
            jdbcTemplate.execute((ConnectionCallback<Void>) con -> {
                boolean prev = con.getAutoCommit();
                try {
                    con.setAutoCommit(true);
                    try (Statement st = con.createStatement()) {
                        st.executeUpdate(sql);
                    }
                } finally {
                    try {
                        con.setAutoCommit(prev);
                    } catch (SQLException ignored) {
                        // ignore
                    }
                }
                return null;
            });
        } catch (Exception e) {
            throw new BusinessException("创建失败: " + ddlFailureDetail(e));
        }
    }

    /**
     * 提取建库失败的真实原因。
     * Spring 把 ConnectionCallback 里抛出的 SQLException 包成 BadSqlGrammarException，
     * 而 ConnectionCallback 没有携带 SQL 文本，e.getMessage() 只会得到
     * "ConnectionCallback; bad SQL grammar []" —— 对用户毫无价值，甚至误导：
     * MySQL 的「Access denied」是以 SQLSyntaxErrorException 抛出的，会被显示成「语法错误」。
     * 这里下钻到最内层 SQLException，带上 SQLState/errorCode 一并返回。
     */
    private String ddlFailureDetail(Exception e) {
        Throwable cur = e;
        SQLException sqlEx = null;
        while (cur != null) {
            if (cur instanceof SQLException se) {
                sqlEx = se;
            }
            cur = cur.getCause() == cur ? null : cur.getCause();
        }
        if (sqlEx == null) {
            String msg = e.getMessage();
            return (msg == null || msg.isBlank()) ? e.getClass().getSimpleName() : msg.trim();
        }
        StringBuilder sb = new StringBuilder();
        String raw = sqlEx.getMessage();
        sb.append(raw == null || raw.isBlank() ? sqlEx.getClass().getSimpleName() : raw.trim());
        String sqlState = sqlEx.getSQLState();
        int errorCode = sqlEx.getErrorCode();
        if ((sqlState != null && !sqlState.isBlank()) || errorCode != 0) {
            sb.append(" [");
            if (sqlState != null && !sqlState.isBlank()) {
                sb.append("SQLState=").append(sqlState);
                if (errorCode != 0) sb.append(", ");
            }
            if (errorCode != 0) {
                sb.append("errorCode=").append(errorCode);
            }
            sb.append(']');
        }
        return sb.toString();
    }

    private static DataSourceVO toDataSourceVo(DataSource e) {
        if (e == null) {
            return null;
        }
        DataSourceVO vo = new DataSourceVO();
        vo.setId(e.getId());
        vo.setName(e.getName());
        vo.setDbType(e.getDbType());
        vo.setHost(e.getHost());
        vo.setPort(e.getPort());
        vo.setDatabaseName(e.getDatabaseName());
        vo.setUsername(e.getUsername());
        vo.setUrl(e.getUrl());
        vo.setDriverClass(e.getDriverClass());
        vo.setCreateTime(e.getCreateTime());
        vo.setUpdateTime(e.getUpdateTime());
        return vo;
    }

    private javax.sql.DataSource getDataSource(Long dataSourceId) throws SQLException {
        DataSource config = dataSourceMapper.selectById(dataSourceId);
        if (config == null) {
            throw new BusinessException("数据源不存在");
        }
        assertRelationalMetadataSupported(config);
        return DynamicDataSource.getDataSource(withDecryptedPassword(config));
    }

    private void assertRelationalMetadataSupported(DataSource config) {
        String dbType = normalizeDbTypeName(config.getDbType());
        if (NON_RELATIONAL_METADATA_TYPES.contains(dbType) ||
                NON_RELATIONAL_METADATA_TYPES.contains(dbType.replace("_", ""))) {
            throw new BusinessException(config.getDbType() + " 不支持关系型元数据工具，请使用对应的 NoSQL/Kafka 专用能力");
        }
    }

    private String normalizeDbTypeName(String dbType) {
        return dbType == null ? "" : dbType.trim().toUpperCase(Locale.ROOT).replace("-", "_").replace(" ", "_");
    }

    private DataSource withDecryptedPassword(DataSource entity) {
        DataSource copy = new DataSource();
        BeanUtils.copyProperties(entity, copy);
        copy.setPassword(passwordCrypto.decryptIfPresent(entity.getPassword()));
        return copy;
    }

    private static boolean isDedicatedMetadataType(DbTypeEnum dbType) {
        return dbType == DbTypeEnum.IOTDB
                || dbType == DbTypeEnum.MANTICORE
                || dbType == DbTypeEnum.SPARK
                || dbType == DbTypeEnum.QUESTDB;
    }

    static boolean isInformixFamily(DbTypeEnum dbType) {
        return dbType == DbTypeEnum.GBASE8S || dbType == DbTypeEnum.INFORMIX;
    }

    static List<String> readInformixMetadataNames(Connection connection, String sql) throws SQLException {
        List<String> names = new ArrayList<>();
        try (Statement statement = connection.createStatement();
             ResultSet resultSet = statement.executeQuery(sql)) {
            while (resultSet.next()) {
                String name = resultSet.getString("name");
                if (name != null && !name.isBlank()) {
                    names.add(name.trim());
                }
            }
        }
        return names;
    }

    static int findColumnIgnoreCase(ResultSet resultSet, String expectedLabel) throws SQLException {
        if (resultSet == null || expectedLabel == null) {
            return 0;
        }
        ResultSetMetaData metadata = resultSet.getMetaData();
        if (metadata == null) {
            return 0;
        }
        int count = metadata.getColumnCount();
        String normalizedExpected = expectedLabel.replace("_", "");
        for (int index = 1; index <= count; index++) {
            String label = metadata.getColumnLabel(index);
            String name = metadata.getColumnName(index);
            if ((label != null && normalizedExpected.equalsIgnoreCase(label.replace("_", "")))
                    || (name != null && normalizedExpected.equalsIgnoreCase(name.replace("_", "")))) {
                return index;
            }
        }
        return 0;
    }

    private void closeQuietly(AutoCloseable closeable) {
        if (closeable != null) {
            try {
                closeable.close();
            } catch (Exception e) {
                // ignore
            }
        }
    }

    private DbTypeEnum.SchemaStrategy resolveStrategy(Long dataSourceId) {
        DataSource config = dataSourceMapper.selectById(dataSourceId);
        if (config == null) {
            throw new BusinessException("数据源不存在");
        }
        return DbTypeEnum.fromName(config.getDbType()).getSchemaStrategy();
    }

    private boolean isOracleSystemSchema(String schema) {
        return schema != null && ORACLE_SYSTEM_SCHEMAS.contains(schema.toUpperCase());
    }

    private boolean isPgSystemSchema(String schema) {
        return schema != null && PG_SYSTEM_SCHEMAS.contains(schema.toLowerCase());
    }

    List<TableVO.CheckConstraintVO> fetchCheckConstraints(java.sql.Connection conn, String schema,
                                                           String tableName, String dbProduct) throws SQLException {
        List<TableVO.CheckConstraintVO> result = new ArrayList<>();
        if (dbProduct.contains("MYSQL") || dbProduct.contains("MARIADB")) {
            // MySQL 8.0+: INFORMATION_SCHEMA.CHECK_CONSTRAINTS
            String sql = "SELECT cc.CONSTRAINT_NAME, cc.CHECK_CLAUSE FROM INFORMATION_SCHEMA.CHECK_CONSTRAINTS cc "
                    + "JOIN INFORMATION_SCHEMA.TABLE_CONSTRAINTS tc ON cc.CONSTRAINT_SCHEMA = tc.CONSTRAINT_SCHEMA "
                    + "AND cc.CONSTRAINT_NAME = tc.CONSTRAINT_NAME "
                    + "WHERE tc.CONSTRAINT_SCHEMA = ? AND tc.TABLE_NAME = ? AND tc.CONSTRAINT_TYPE = 'CHECK'";
            try (PreparedStatement ps = conn.prepareStatement(sql)) {
                ps.setString(1, schema);
                ps.setString(2, tableName);
                try (ResultSet rs = ps.executeQuery()) {
                    while (rs.next()) {
                        TableVO.CheckConstraintVO vo = new TableVO.CheckConstraintVO();
                        vo.setConstraintName(rs.getString("CONSTRAINT_NAME"));
                        vo.setCheckClause(rs.getString("CHECK_CLAUSE"));
                        vo.setEnforced(true);
                        result.add(vo);
                    }
                }
            }
        } else if (dbProduct.contains("POSTGRE") || dbProduct.contains("OPENGAUSS") || dbProduct.contains("GAUSS")
                || dbProduct.contains("KINGBASE") || dbProduct.contains("COCKROACH")) {
            String sql = "SELECT con.conname, "
                    + "pg_catalog.pg_get_expr(con.conbin, con.conrelid, false) AS expression "
                    + "FROM pg_catalog.pg_constraint con "
                    + "JOIN pg_catalog.pg_class cls ON cls.oid = con.conrelid "
                    + "JOIN pg_catalog.pg_namespace ns ON ns.oid = cls.relnamespace "
                    + "WHERE ns.nspname = ? AND cls.relname = ? AND con.contype = 'c' "
                    + "ORDER BY con.conname";
            try (PreparedStatement ps = conn.prepareStatement(sql)) {
                ps.setString(1, schema);
                ps.setString(2, tableName);
                try (ResultSet rs = ps.executeQuery()) {
                    while (rs.next()) {
                        TableVO.CheckConstraintVO vo = new TableVO.CheckConstraintVO();
                        vo.setConstraintName(rs.getString("conname"));
                        vo.setCheckClause(rs.getString("expression"));
                        vo.setEnforced(true);
                        result.add(vo);
                    }
                }
            }
        } else if (dbProduct.contains("SQL SERVER")) {
            String sql = "SELECT cc.name, cc.definition FROM sys.check_constraints cc "
                    + "JOIN sys.tables t ON cc.parent_object_id = t.object_id "
                    + "WHERE t.name = ?";
            try (PreparedStatement ps = conn.prepareStatement(sql)) {
                ps.setString(1, tableName);
                try (ResultSet rs = ps.executeQuery()) {
                    while (rs.next()) {
                        TableVO.CheckConstraintVO vo = new TableVO.CheckConstraintVO();
                        vo.setConstraintName(rs.getString("name"));
                        vo.setCheckClause(rs.getString("definition"));
                        vo.setEnforced(true);
                        result.add(vo);
                    }
                }
            }
        }
        return result;
    }

    void enrichPostgresIndexes(Connection conn, String schema, String tableName,
                               List<TableVO.IndexVO> indices, Set<String> primaryKeyNames) throws SQLException {
        String sql = "SELECT idx.relname AS index_name, ix.indisunique AS is_unique, "
                + "ix.indisprimary AS is_primary, "
                + "pg_catalog.pg_get_indexdef(ix.indexrelid, 0, false) AS raw_definition, "
                + "pg_catalog.pg_get_expr(ix.indexprs, ix.indrelid, false) AS expression, "
                + "pg_catalog.pg_get_expr(ix.indpred, ix.indrelid, false) AS predicate "
                + "FROM pg_catalog.pg_index ix "
                + "JOIN pg_catalog.pg_class tbl ON tbl.oid = ix.indrelid "
                + "JOIN pg_catalog.pg_namespace ns ON ns.oid = tbl.relnamespace "
                + "JOIN pg_catalog.pg_class idx ON idx.oid = ix.indexrelid "
                + "WHERE ns.nspname = ? AND tbl.relname = ? ORDER BY idx.relname";
        Map<String, TableVO.IndexVO> byName = new LinkedHashMap<>();
        for (TableVO.IndexVO index : indices) {
            if (index.getIndexName() != null) {
                byName.put(index.getIndexName(), index);
            }
        }
        try (PreparedStatement ps = conn.prepareStatement(sql)) {
            ps.setString(1, schema);
            ps.setString(2, tableName);
            try (ResultSet rs = ps.executeQuery()) {
                while (rs.next()) {
                    String indexName = rs.getString("index_name");
                    if (indexName == null) continue;
                    TableVO.IndexVO index = byName.get(indexName);
                    if (index == null) {
                        index = new TableVO.IndexVO();
                        index.setIndexName(indexName);
                        index.setColumnNames(new ArrayList<>());
                        indices.add(index);
                        byName.put(indexName, index);
                    }
                    index.setUnique(rs.getBoolean("is_unique"));
                    index.setPrimaryKey(rs.getBoolean("is_primary")
                            || isPrimaryKeyIndex(indexName, primaryKeyNames));
                    index.setRawDefinition(rs.getString("raw_definition"));
                    index.setExpression(rs.getString("expression"));
                    index.setPredicate(rs.getString("predicate"));
                }
            }
        }
    }

    void logMetadataWarning(String metadataKind, Long dataSourceId, String schema,
                            String tableName, Exception error) {
        String sqlState = error instanceof SQLException sqlException ? sqlException.getSQLState() : null;
        log.warn("[metadata] {} unavailable dataSourceId={} schema={} table={} errorType={} sqlState={}",
                metadataKind, dataSourceId, safeLogIdentifier(schema), safeLogIdentifier(tableName),
                error.getClass().getSimpleName(), sqlState);
    }

    private String safeLogIdentifier(String value) {
        if (value == null) return null;
        String normalized = value.replace('\r', ' ').replace('\n', ' ').replace('\t', ' ');
        return normalized.length() <= 128 ? normalized : normalized.substring(0, 128);
    }

    static boolean isPrimaryKeyIndex(String indexName, Set<String> primaryKeyNames) {
        if (!StringUtils.hasText(indexName) || primaryKeyNames == null || primaryKeyNames.isEmpty()) {
            return false;
        }
        return primaryKeyNames.stream()
                .filter(StringUtils::hasText)
                .anyMatch(primaryKeyName -> primaryKeyName.equalsIgnoreCase(indexName));
    }

    /**
     * 转义 MySQL LIKE 模式中的通配符,使模式精确匹配字面表名。
     * 不转义会让表名里的 `_`/`%` 被当通配符(如 user_log 会连 userxlog 一起命中),
     * 导致触发器/表状态取到别的表的数据。
     */
    String escapeMysqlLike(String s) { // package-private for unit test
        if (s == null) return "";
        return s.replace("\\", "\\\\").replace("_", "\\_").replace("%", "\\%");
    }

    List<TableVO.TriggerVO> fetchTriggers(java.sql.Connection conn, String schema, String tableName, String dbProduct, JdbcTemplate jdbcTemplate) throws SQLException {
        List<TableVO.TriggerVO> result = new ArrayList<>();
        if (dbProduct.contains("MYSQL") || dbProduct.contains("MARIADB")) {
            try (Statement st = conn.createStatement()) {
                try (ResultSet rs = st.executeQuery("SHOW TRIGGERS FROM `" + schema + "` LIKE '" + escapeMysqlLike(tableName) + "'")) {
                    while (rs.next()) {
                        TableVO.TriggerVO vo = new TableVO.TriggerVO();
                        vo.setTriggerName(rs.getString("Trigger"));
                        vo.setEvent(rs.getString("Event"));
                        vo.setTiming(rs.getString("Timing"));
                        vo.setBody(rs.getString("Statement"));
                        vo.setStatus("ENABLED");
                        result.add(vo);
                    }
                }
            }
        } else if (dbProduct.contains("POSTGRE") || dbProduct.contains("OPENGAUSS") || dbProduct.contains("GAUSS")
                || dbProduct.contains("KINGBASE") || dbProduct.contains("COCKROACH")) {
            String effectiveSchema = StringUtils.hasText(schema) ? schema : "public";
            String sql = "SELECT t.tgname, pg_catalog.pg_get_triggerdef(t.oid) AS def, "
                    + "(t.tgenabled = 'D') AS disabled "
                    + "FROM pg_catalog.pg_trigger t "
                    + "JOIN pg_catalog.pg_class c ON t.tgrelid = c.oid "
                    + "JOIN pg_catalog.pg_namespace n ON c.relnamespace = n.oid "
                    + "WHERE n.nspname = ? AND c.relname = ? AND NOT t.tgisinternal "
                    + "ORDER BY t.tgname";
            try (PreparedStatement ps = conn.prepareStatement(sql)) {
                ps.setString(1, effectiveSchema);
                ps.setString(2, tableName);
                try (ResultSet rs = ps.executeQuery()) {
                    while (rs.next()) {
                        TableVO.TriggerVO vo = new TableVO.TriggerVO();
                        vo.setTriggerName(rs.getString("tgname"));
                        String def = rs.getString("def");
                        vo.setBody(def);
                        // Parse timing and event from trigger definition
                        // Format: CREATE TRIGGER name {BEFORE|AFTER|INSTEAD OF} {INSERT|UPDATE|DELETE} ... ON table
                        if (def != null) {
                            String upper = def.toUpperCase();
                            if (upper.contains(" BEFORE ")) vo.setTiming("BEFORE");
                            else if (upper.contains(" AFTER ")) vo.setTiming("AFTER");
                            else if (upper.contains(" INSTEAD OF ")) vo.setTiming("INSTEAD OF");
                            else vo.setTiming("");

                            if (upper.contains(" INSERT ")) vo.setEvent("INSERT");
                            else if (upper.contains(" UPDATE ")) vo.setEvent("UPDATE");
                            else if (upper.contains(" DELETE ")) vo.setEvent("DELETE");
                            else vo.setEvent("");
                        }
                        boolean disabled = rs.getBoolean("disabled");
                        vo.setStatus(disabled ? "DISABLED" : "ENABLED");
                        result.add(vo);
                    }
                }
            }
        } else if (dbProduct.contains("SQLITE")) {
            String sql = "SELECT name, sql FROM sqlite_master WHERE type = 'trigger' AND tbl_name = ? ORDER BY name";
            try (PreparedStatement ps = conn.prepareStatement(sql)) {
                ps.setString(1, tableName);
                try (ResultSet rs = ps.executeQuery()) {
                    while (rs.next()) {
                        TableVO.TriggerVO vo = new TableVO.TriggerVO();
                        vo.setTriggerName(rs.getString("name"));
                        String def = rs.getString("sql");
                        vo.setBody(def);
                        if (def != null) {
                            String normalized = " " + def.toUpperCase(Locale.ROOT).replaceAll("\\s+", " ") + " ";
                            if (normalized.contains(" BEFORE ")) vo.setTiming("BEFORE");
                            else if (normalized.contains(" AFTER ")) vo.setTiming("AFTER");
                            else if (normalized.contains(" INSTEAD OF ")) vo.setTiming("INSTEAD OF");
                            else vo.setTiming("");

                            if (normalized.contains(" INSERT ")) vo.setEvent("INSERT");
                            else if (normalized.contains(" UPDATE ")) vo.setEvent("UPDATE");
                            else if (normalized.contains(" DELETE ")) vo.setEvent("DELETE");
                            else vo.setEvent("");
                        }
                        vo.setStatus("ENABLED");
                        result.add(vo);
                    }
                }
            }
        }
        return result;
    }

    private TableVO.TableOptionsVO fetchTableOptions(java.sql.Connection conn, String schema, String tableName, String dbProduct) throws SQLException {
        TableVO.TableOptionsVO opts = new TableVO.TableOptionsVO();
        if (dbProduct.contains("MYSQL") || dbProduct.contains("MARIADB")) {
            try (Statement st = conn.createStatement()) {
                try (ResultSet rs = st.executeQuery("SHOW TABLE STATUS FROM `" + schema + "` LIKE '" + escapeMysqlLike(tableName) + "'")) {
                    if (rs.next()) {
                        opts.setEngine(rs.getString("Engine"));
                        String collation = rs.getString("Collation");
                        opts.setCollation(collation);
                        opts.setCharset(extractMysqlCharset(collation));
                    }
                }
            }
        } else if (dbProduct.contains("POSTGRE") || dbProduct.contains("OPENGAUSS") || dbProduct.contains("GAUSS")
                || dbProduct.contains("KINGBASE") || dbProduct.contains("COCKROACH")) {
            try (PreparedStatement ps = conn.prepareStatement(
                    "SELECT ts.spcname, array_to_string(c.reloptions, ',') "
                            + "FROM pg_class c LEFT JOIN pg_tablespace ts ON c.reltablespace = ts.oid "
                            + "WHERE c.relname = ?")) {
                ps.setString(1, tableName);
                try (ResultSet rs = ps.executeQuery()) {
                    if (rs.next()) {
                        opts.setTablespace(rs.getString("spcname"));
                        String relopts = rs.getString(2);
                        if (relopts != null) {
                            for (String opt : relopts.split(",")) {
                                if (opt.startsWith("fillfactor=")) {
                                    opts.setFillfactor(opt.substring("fillfactor=".length()));
                                }
                            }
                        }
                    }
                }
            }
        }
        return opts;
    }

    private String extractMysqlCharset(String collation) {
        if (collation == null || collation.isBlank()) {
            return null;
        }
        int first = collation.indexOf('_');
        return first > 0 ? collation.substring(0, first) : collation;
    }

    private boolean isMySqlProduct(String dbProduct) {
        return dbProduct != null && (dbProduct.contains("MYSQL") || dbProduct.contains("MARIADB")
                || dbProduct.contains("OCEANBASE"));
    }

    private boolean isOracleProduct(String dbProduct) {
        return dbProduct != null && dbProduct.contains("ORACLE");
    }

    private void applyMysqlColumnComments(
            Connection conn,
            String catalog,
            String tableName,
            List<TableVO.ColumnVO> columns
    ) throws SQLException {
        if (catalog == null || catalog.isBlank() || tableName == null || tableName.isBlank()
                || columns == null || columns.isEmpty()) {
            return;
        }
        String sql = """
                SELECT COLUMN_NAME, COLUMN_COMMENT
                FROM information_schema.COLUMNS
                WHERE TABLE_SCHEMA = ? AND TABLE_NAME = ?
                """;
        try (PreparedStatement ps = conn.prepareStatement(sql)) {
            ps.setString(1, catalog);
            ps.setString(2, tableName);
            try (ResultSet rs = ps.executeQuery()) {
                while (rs.next()) {
                    String columnName = rs.getString("COLUMN_NAME");
                    String comment = rs.getString("COLUMN_COMMENT");
                    for (TableVO.ColumnVO column : columns) {
                        if (columnName.equals(column.getColumnName())) {
                            column.setColumnComment(comment);
                            break;
                        }
                    }
                }
            }
        }
    }

    private boolean isSqlServerProduct(String dbProduct) {
        return dbProduct != null && dbProduct.contains("SQL SERVER");
    }

    /**
     * SQL Server 的表/列注释存在 MS_Description 扩展属性里，JDBC 的 REMARKS 一律返回 null
     * （mssql-jdbc 不读 sys.extended_properties），所以数据字典、表详情在 SQL Server 上
     * 原本完全看不到注释。这里显式查询扩展属性补上。
     * minor_id = 0 是表级注释，>0 时对应 syscolumns 的列序号。
     */
    // 包级可见：MetadataSqlServerCommentsTest 直接驱动它，不用起真库
    void applySqlServerComments(
            Connection conn,
            String catalog,
            String schemaName,
            String tableName,
            TableVO table,
            List<TableVO.ColumnVO> columns
    ) throws SQLException {
        if (tableName == null || tableName.isBlank()) {
            return;
        }
        // 扩展属性是库内目录视图，必须限定到目标库上查，否则只会查到当前连接库（通常是 master）。
        String prefix = sqlServerCatalogPrefix(catalog);
        String sql = """
                SELECT p.minor_id AS MINOR_ID,
                       c.name      AS COLUMN_NAME,
                       CAST(p.value AS NVARCHAR(MAX)) AS COMMENTS
                FROM %1$ssys.extended_properties p
                JOIN %1$ssys.tables t ON t.object_id = p.major_id
                JOIN %1$ssys.schemas s ON s.schema_id = t.schema_id
                LEFT JOIN %1$ssys.columns c ON c.object_id = p.major_id AND c.column_id = p.minor_id
                WHERE p.class = 1 AND p.name = 'MS_Description'
                  AND t.name = ?
                  AND s.name = ?
                """.formatted(prefix);

        try (PreparedStatement ps = conn.prepareStatement(sql)) {
            ps.setString(1, tableName);
            ps.setString(2, effectiveSqlServerSchema(schemaName));
            try (ResultSet rs = ps.executeQuery()) {
                while (rs.next()) {
                    String comment = rs.getString("COMMENTS");
                    if (rs.getInt("MINOR_ID") == 0) {
                        table.setTableComment(comment);
                        continue;
                    }
                    String columnName = rs.getString("COLUMN_NAME");
                    if (columnName == null || columns == null) {
                        continue;
                    }
                    for (TableVO.ColumnVO column : columns) {
                        if (columnName.equals(column.getColumnName())) {
                            column.setColumnComment(comment);
                            break;
                        }
                    }
                }
            }
        } catch (SQLException ignored) {
            // 权限不足读不到 sys.extended_properties 时不该让整个表详情失败，注释缺失是可降级的。
        }
    }

    private void applyOracleComments(
            Connection conn,
            String schemaName,
            String databaseName,
            String tableName,
            TableVO table,
            List<TableVO.ColumnVO> columns
    ) throws SQLException {
        if (tableName == null || tableName.isBlank()) {
            return;
        }
        String owner = resolveOracleOwner(conn, schemaName, databaseName);
        String upperTableName = tableName.toUpperCase(Locale.ROOT);

        try (PreparedStatement ps = conn.prepareStatement("""
                SELECT COMMENTS
                FROM ALL_TAB_COMMENTS
                WHERE OWNER = ? AND TABLE_NAME = ?
                """)) {
            ps.setString(1, owner);
            ps.setString(2, upperTableName);
            try (ResultSet rs = ps.executeQuery()) {
                if (rs.next()) {
                    table.setTableComment(rs.getString("COMMENTS"));
                }
            }
        }

        if (columns == null || columns.isEmpty()) {
            return;
        }
        try (PreparedStatement ps = conn.prepareStatement("""
                SELECT COLUMN_NAME, COMMENTS
                FROM ALL_COL_COMMENTS
                WHERE OWNER = ? AND TABLE_NAME = ?
                """)) {
            ps.setString(1, owner);
            ps.setString(2, upperTableName);
            try (ResultSet rs = ps.executeQuery()) {
                while (rs.next()) {
                    String columnName = rs.getString("COLUMN_NAME");
                    String comment = rs.getString("COMMENTS");
                    for (TableVO.ColumnVO column : columns) {
                        if (columnName.equalsIgnoreCase(column.getColumnName())) {
                            column.setColumnComment(comment);
                            break;
                        }
                    }
                }
            }
        }
    }

    private String resolveOracleOwner(Connection conn, String schemaName, String databaseName) throws SQLException {
        String owner = schemaName;
        if (owner == null || owner.isBlank()) {
            owner = databaseName;
        }
        if (owner == null || owner.isBlank()) {
            try (Statement st = conn.createStatement();
                 ResultSet rs = st.executeQuery("SELECT USER FROM DUAL")) {
                if (rs.next()) {
                    owner = rs.getString(1);
                }
            }
        }
        return owner == null ? "" : owner.toUpperCase(Locale.ROOT);
    }
}
