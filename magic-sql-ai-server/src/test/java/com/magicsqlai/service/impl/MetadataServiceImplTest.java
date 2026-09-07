package com.magicsqlai.service.impl;

import com.magicsqlai.common.BusinessException;
import com.magicsqlai.config.DynamicDataSource;
import com.magicsqlai.dto.CreateDatabaseDTO;
import com.magicsqlai.entity.DataSource;
import com.magicsqlai.mapper.DataSourceMapper;
import com.magicsqlai.service.MetadataService;
import com.magicsqlai.vo.SchemaHintVO;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.test.context.ActiveProfiles;

import java.nio.file.Path;
import java.sql.Connection;
import java.sql.DriverManager;
import java.sql.ResultSet;
import java.sql.ResultSetMetaData;
import java.sql.SQLException;
import java.sql.Statement;
import java.util.List;
import java.util.Set;

import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;

@SpringBootTest
@ActiveProfiles("test")
class MetadataServiceImplTest {

    @Autowired
    private MetadataService metadataService;

    @Autowired
    private DataSourceMapper dataSourceMapper;

    @Test
    void getDatabases_nonExistentDataSource_throwsBusinessException() {
        assertThrows(BusinessException.class, () -> metadataService.getDatabases(999999L));
    }

    @Test
    void getTables_nonExistentDataSource_throwsBusinessException() {
        assertThrows(BusinessException.class, () -> metadataService.getTables(999999L, "test", null));
    }

    @Test
    void getTableDetail_nonExistentDataSource_throwsBusinessException() {
        assertThrows(BusinessException.class, () -> metadataService.getTableDetail(999999L, "test", null, "t"));
    }

    @Test
    void createDatabase_nonExistentDataSource_throwsBusinessException() {
        CreateDatabaseDTO dto = new CreateDatabaseDTO();
        dto.setDataSourceId(999999L);
        dto.setDatabaseName("test_db");
        assertThrows(BusinessException.class, () -> metadataService.createDatabase(dto));
    }

    @Test
    void createDatabase_emptyName_throwsBusinessException() {
        CreateDatabaseDTO dto = new CreateDatabaseDTO();
        dto.setDataSourceId(1L);
        dto.setDatabaseName("   ");
        assertThrows(BusinessException.class, () -> metadataService.createDatabase(dto));
    }

    @Test
    void getDatabaseProduct_returnsJdbcRuntimeIdentity() throws SQLException {
        var product = metadataService.getDatabaseProduct(1L);
        assertEquals("SQLite", product.get("productName"));
        assertFalse(product.get("productVersion").isBlank());
    }

    @Test
    void getDatabases_existingDataSource_returnsList() throws SQLException {
        List<String> dbs = metadataService.getDatabases(1L);
        assertNotNull(dbs);
    }

    @Test
    void getTables_existingDataSource_returnsList() throws SQLException {
        List<String> tables = metadataService.getTables(1L, null, null);
        assertNotNull(tables);
        assertFalse(tables.isEmpty());
    }

    @Test
    void getTableDetail_existingTable_returnsColumns() throws SQLException {
        List<String> tables = metadataService.getTables(1L, null, null);
        assertFalse(tables.isEmpty());

        var detail = metadataService.getTableDetail(1L, null, null, tables.get(0));
        assertNotNull(detail);
        assertEquals(tables.get(0), detail.getTableName());
        assertNotNull(detail.getColumns());
        assertFalse(detail.getColumns().isEmpty());
    }

    @Test
    void getSchemaHint_defaultOverload_includesColumns() throws SQLException {
        var hint = metadataService.getSchemaHint(1L, null, null);
        assertNotNull(hint);
        assertNotNull(hint.getTables());
        assertFalse(hint.getTables().isEmpty());
        assertNotNull(hint.getColumns());
        // 默认契约（向后兼容）：至少有一张表带有非空列列表
        boolean anyColumns = hint.getColumns().values().stream().anyMatch(cols -> cols != null && !cols.isEmpty());
        assertTrue(anyColumns, "默认 getSchemaHint 应包含列信息");
    }

    @Test
    void getSchemaHint_includeColumnsFalse_returnsTablesWithEmptyColumns() throws SQLException {
        var hint = metadataService.getSchemaHint(1L, null, null, false);
        assertNotNull(hint);
        assertNotNull(hint.getTables());
        assertFalse(hint.getTables().isEmpty(), "includeColumns=false 仍应返回表名");
        assertNotNull(hint.getColumns());
        // 补全场景：每张表都在 map 中，但列列表为空（列由前端 getTableDetail 懒加载）
        assertEquals(hint.getTables().size(), hint.getColumns().size());
        for (String table : hint.getTables()) {
            assertTrue(hint.getColumns().containsKey(table), "表 " + table + " 应存在于 columns map");
            assertTrue(hint.getColumns().get(table).isEmpty(), "includeColumns=false 时列列表应为空");
        }
    }

    @Test
    void getTableDetail_postgresqlStrategy_resolvesUnquotedLowercaseMetadataName() throws Exception {
        String databaseId = "metadata_pg_case_" + System.nanoTime();
        String url = "jdbc:h2:mem:" + databaseId
                + ";MODE=PostgreSQL;DATABASE_TO_LOWER=TRUE;DB_CLOSE_DELAY=-1";
        String catalog;
        String schema;
        try (Connection conn = DriverManager.getConnection(url, "sa", "");
             Statement st = conn.createStatement()) {
            st.execute("CREATE TABLE E2E_CASE_TABLE (ID BIGINT PRIMARY KEY, NAME VARCHAR(64) NOT NULL)");
            catalog = conn.getCatalog();
            schema = conn.getSchema();
        }

        DataSource dataSource = new DataSource();
        dataSource.setName("postgresql-metadata-case-test");
        dataSource.setDbType("PostgreSQL");
        dataSource.setDatabaseName(catalog);
        dataSource.setUrl(url);
        dataSource.setUsername("sa");
        dataSource.setPassword("");
        dataSource.setDriverClass("org.h2.Driver");
        dataSource.setDeleted(0);
        dataSourceMapper.insert(dataSource);

        try {
            var detail = metadataService.getTableDetail(
                    dataSource.getId(), catalog, schema, "E2E_CASE_TABLE");

            assertNotNull(detail);
            assertNotNull(detail.getColumns());
            assertEquals(2, detail.getColumns().size());
            assertTrue(detail.getColumns().stream()
                    .anyMatch(column -> "id".equalsIgnoreCase(column.getColumnName())
                            && Boolean.TRUE.equals(column.getPrimaryKey())));
            assertTrue(detail.getColumns().stream()
                    .anyMatch(column -> "name".equalsIgnoreCase(column.getColumnName())
                            && !Boolean.TRUE.equals(column.getNullable())));
        } finally {
            DynamicDataSource.removeDataSource(dataSource.getId());
            try (Connection conn = DriverManager.getConnection(url, "sa", "");
                 Statement st = conn.createStatement()) {
                st.execute("DROP ALL OBJECTS");
            }
            dataSourceMapper.deleteById(dataSource.getId());
        }
    }

    @Test
    void getTriggers_sqlite_returnsTriggerNamesAndTableDetails(@TempDir Path tempDir) throws Exception {
        Path dbFile = tempDir.resolve("metadata-trigger.db");
        String url = "jdbc:sqlite:" + dbFile.toAbsolutePath();

        try (Connection conn = DriverManager.getConnection(url);
             Statement st = conn.createStatement()) {
            st.execute("CREATE TABLE users (id INTEGER PRIMARY KEY, name TEXT)");
            st.execute("CREATE TABLE user_audit (user_id INTEGER)");
            st.execute("""
                    CREATE TRIGGER trg_users_after_insert
                    AFTER INSERT ON users
                    BEGIN
                        INSERT INTO user_audit(user_id) VALUES (NEW.id);
                    END
                    """);
        }

        DataSource dataSource = new DataSource();
        dataSource.setName("sqlite-trigger-test");
        dataSource.setDbType("SQLITE");
        dataSource.setDatabaseName(dbFile.toAbsolutePath().toString());
        dataSource.setUrl(url);
        dataSource.setDriverClass("org.sqlite.JDBC");
        dataSource.setDeleted(0);
        dataSourceMapper.insert(dataSource);

        try {
            List<String> triggers = metadataService.getTriggers(dataSource.getId(), null, null);
            assertTrue(triggers.contains("trg_users_after_insert"));

            var detail = metadataService.getTableDetail(dataSource.getId(), null, null, "users");
            assertNotNull(detail.getTriggers());
            assertTrue(detail.getTriggers().stream()
                    .anyMatch(trigger -> "trg_users_after_insert".equals(trigger.getTriggerName())
                            && "AFTER".equals(trigger.getTiming())
                            && "INSERT".equals(trigger.getEvent())
                            && "ENABLED".equals(trigger.getStatus())));
        } finally {
            DynamicDataSource.removeDataSource(dataSource.getId());
            dataSourceMapper.deleteById(dataSource.getId());
        }
    }

    @Test
    void getSchemaContextForSql_extractsOnlyReferencedTables(@TempDir Path tempDir) throws Exception {
        Path dbFile = tempDir.resolve("schema-ctx-sql.db");
        String url = "jdbc:sqlite:" + dbFile.toAbsolutePath();

        try (Connection conn = DriverManager.getConnection(url);
             Statement st = conn.createStatement()) {
            st.execute("CREATE TABLE orders (id INTEGER PRIMARY KEY, user_id INTEGER, amount REAL)");
            st.execute("CREATE TABLE users (id INTEGER PRIMARY KEY, name TEXT)");
            st.execute("CREATE TABLE products (id INTEGER PRIMARY KEY, title TEXT)");
        }

        DataSource dataSource = new DataSource();
        dataSource.setName("sqlite-sql-ctx-test");
        dataSource.setDbType("SQLITE");
        dataSource.setDatabaseName(dbFile.toAbsolutePath().toString());
        dataSource.setUrl(url);
        dataSource.setDriverClass("org.sqlite.JDBC");
        dataSource.setDeleted(0);
        dataSourceMapper.insert(dataSource);

        try {
            // SQL 只引用 orders + users → schema 上下文只应含这两张表，不含 products
            String sql = "SELECT o.id, u.name FROM orders o JOIN users u ON o.user_id = u.id";
            SchemaHintVO hint = metadataService.getSchemaContextForSql(
                    dataSource.getId(), null, null, sql);

            assertNotNull(hint);
            assertNotNull(hint.getTables());
            assertTrue(hint.getTables().stream().anyMatch("orders"::equalsIgnoreCase),
                    "应包含被引用的 orders 表");
            assertTrue(hint.getTables().stream().anyMatch("users"::equalsIgnoreCase),
                    "应包含被引用的 users 表");
            assertTrue(hint.getTables().stream().noneMatch("products"::equalsIgnoreCase),
                    "不应包含未被引用的 products 表");
        } finally {
            DynamicDataSource.removeDataSource(dataSource.getId());
            dataSourceMapper.deleteById(dataSource.getId());
        }
    }

    @Test
    void getSchemaContextForSql_unparseableSql_fallsBackToKeywordRecall(@TempDir Path tempDir) throws Exception {
        Path dbFile = tempDir.resolve("schema-ctx-fallback.db");
        String url = "jdbc:sqlite:" + dbFile.toAbsolutePath();

        try (Connection conn = DriverManager.getConnection(url);
             Statement st = conn.createStatement()) {
            st.execute("CREATE TABLE users (id INTEGER PRIMARY KEY, name TEXT)");
        }

        DataSource dataSource = new DataSource();
        dataSource.setName("sqlite-sql-ctx-fallback");
        dataSource.setDbType("SQLITE");
        dataSource.setDatabaseName(dbFile.toAbsolutePath().toString());
        dataSource.setUrl(url);
        dataSource.setDriverClass("org.sqlite.JDBC");
        dataSource.setDeleted(0);
        dataSourceMapper.insert(dataSource);

        try {
            // 抽不到任何库中物理表（乱码 SQL）→ 回退关键词召回，仍返回全部小库表，不抛错
            SchemaHintVO hint = metadataService.getSchemaContextForSql(
                    dataSource.getId(), null, null, ")))not a valid sql(((");

            assertNotNull(hint);
            assertNotNull(hint.getTables());
            assertTrue(hint.getTables().stream().anyMatch("users"::equalsIgnoreCase),
                    "回退召回应返回小库全部表");
        } finally {
            DynamicDataSource.removeDataSource(dataSource.getId());
            dataSourceMapper.deleteById(dataSource.getId());
        }
    }

    @Test
    void getSchemaContextForSql_blankSql_fallsBackToSmartContext() throws SQLException {
        // 空 SQL → 等价关键词召回（空查询），行为与 getSmartSchemaContext 一致，不抛错
        SchemaHintVO hint = metadataService.getSchemaContextForSql(1L, null, null, "  ");
        assertNotNull(hint);
        assertNotNull(hint.getTables());
    }

    @Test
    void getSchemaContextForSql_postgresSchemaQualified_matchesBareTableName() throws Exception {
        // PostgreSQL 场景：SQL 用 schema.table 引用（public.orders），Druid 抽出 "public.orders"，
        // 需剥掉 schema 前缀匹配库中裸表名 orders，否则 schema 上下文为空（本次修复的核心 bug）。
        String databaseId = "schema_ctx_pg_" + System.nanoTime();
        String url = "jdbc:h2:mem:" + databaseId
                + ";MODE=PostgreSQL;DATABASE_TO_LOWER=TRUE;DB_CLOSE_DELAY=-1";
        String catalog;
        String schema;
        try (Connection conn = DriverManager.getConnection(url, "sa", "");
             Statement st = conn.createStatement()) {
            st.execute("CREATE TABLE orders (id BIGINT PRIMARY KEY, user_id BIGINT, amount NUMERIC)");
            st.execute("CREATE TABLE users (id BIGINT PRIMARY KEY, name VARCHAR(64))");
            catalog = conn.getCatalog();
            schema = conn.getSchema();
        }

        DataSource dataSource = new DataSource();
        dataSource.setName("pg-schema-ctx-qualified");
        dataSource.setDbType("PostgreSQL");
        dataSource.setDatabaseName(catalog);
        dataSource.setUrl(url);
        dataSource.setUsername("sa");
        dataSource.setPassword("");
        dataSource.setDriverClass("org.h2.Driver");
        dataSource.setDeleted(0);
        dataSourceMapper.insert(dataSource);

        try {
            String sql = "SELECT o.id, o.amount FROM public.orders o WHERE o.user_id = 1";
            SchemaHintVO hint = metadataService.getSchemaContextForSql(
                    dataSource.getId(), catalog, schema, sql);

            assertNotNull(hint);
            assertNotNull(hint.getTables());
            assertTrue(hint.getTables().stream().anyMatch("orders"::equalsIgnoreCase),
                    "schema 限定名 public.orders 应能匹配到裸表名 orders");
            assertTrue(hint.getTables().stream().noneMatch("users"::equalsIgnoreCase),
                    "未被引用的 users 表不应出现");
            // 命中的表必须带列（证明 buildSchemaHintForTables 的 TABLE_NAME 匹配成功，而非空 schema）
            assertNotNull(hint.getColumns());
            assertTrue(hint.getColumns().values().stream().anyMatch(cols -> cols != null && !cols.isEmpty()),
                    "schema 限定匹配后应有非空列，否则说明前缀剥离失败");
        } finally {
            DynamicDataSource.removeDataSource(dataSource.getId());
            try (Connection conn = DriverManager.getConnection(url, "sa", "");
                 Statement st = conn.createStatement()) {
                st.execute("DROP ALL OBJECTS");
            }
            dataSourceMapper.deleteById(dataSource.getId());
        }
    }

    @Test
    void getSchemaContextForSql_partialCrossDb_keepsInDbTablesAndDoesNotFallBack(@TempDir Path tempDir) throws Exception {
        // 部分跨库：一个引用命中库内表（orders），另一个是限定的"跨库"表（otherdb.ext_table）。
        // 只要有任一引用命中库内表，就不回退关键词召回；命中的 orders 必须带列。
        Path dbFile = tempDir.resolve("schema-ctx-partial-cross.db");
        String url = "jdbc:sqlite:" + dbFile.toAbsolutePath();
        try (Connection conn = DriverManager.getConnection(url);
             Statement st = conn.createStatement()) {
            st.execute("CREATE TABLE orders (id INTEGER PRIMARY KEY, amount REAL)");
            st.execute("CREATE TABLE products (id INTEGER PRIMARY KEY, title TEXT)");
        }

        DataSource dataSource = new DataSource();
        dataSource.setName("sqlite-partial-cross-db");
        dataSource.setDbType("SQLITE");
        dataSource.setDatabaseName(dbFile.getFileName().toString());
        dataSource.setUrl(url);
        dataSource.setDriverClass("org.sqlite.JDBC");
        dataSource.setDeleted(0);
        dataSourceMapper.insert(dataSource);

        try {
            String sql = "SELECT o.id FROM orders o JOIN otherdb.ext_table e ON o.id = e.oid";
            SchemaHintVO hint = metadataService.getSchemaContextForSql(
                    dataSource.getId(), null, null, sql);

            assertNotNull(hint);
            assertNotNull(hint.getTables());
            assertTrue(hint.getTables().stream().anyMatch("orders"::equalsIgnoreCase),
                    "库内表 orders 应被喂给 AI");
            // orders 必须有列（证明未走空 schema 回退）
            assertTrue(hint.getColumns().getOrDefault(
                            hint.getTables().stream().filter("orders"::equalsIgnoreCase).findFirst().orElse("orders"),
                            java.util.Collections.emptyList())
                    .size() > 0, "命中的 orders 应带列");
            assertTrue(hint.getTables().stream().noneMatch("products"::equalsIgnoreCase),
                    "未被引用的 products 表不应出现（证明未回退到全库召回）");
        } finally {
            DynamicDataSource.removeDataSource(dataSource.getId());
            dataSourceMapper.deleteById(dataSource.getId());
        }
    }

    @Test
    void getSchemaContextForSql_cteReferencingPhysicalTable_extractsPhysicalTable(@TempDir Path tempDir) throws Exception {
        // CTE 引用物理表：WITH t AS (SELECT ... FROM orders) SELECT ... FROM t
        // 物理表 orders 应被抽出并喂 schema；CTE 名 t 不是物理表，查不到列可容错。
        Path dbFile = tempDir.resolve("schema-ctx-cte.db");
        String url = "jdbc:sqlite:" + dbFile.toAbsolutePath();
        try (Connection conn = DriverManager.getConnection(url);
             Statement st = conn.createStatement()) {
            st.execute("CREATE TABLE orders (id INTEGER PRIMARY KEY, amount REAL)");
            st.execute("CREATE TABLE products (id INTEGER PRIMARY KEY, title TEXT)");
        }

        DataSource dataSource = new DataSource();
        dataSource.setName("sqlite-cte-ctx");
        dataSource.setDbType("SQLITE");
        dataSource.setDatabaseName(dbFile.toAbsolutePath().toString());
        dataSource.setUrl(url);
        dataSource.setDriverClass("org.sqlite.JDBC");
        dataSource.setDeleted(0);
        dataSourceMapper.insert(dataSource);

        try {
            String sql = "WITH big AS (SELECT id, amount FROM orders WHERE amount > 100) "
                    + "SELECT * FROM big";
            SchemaHintVO hint = metadataService.getSchemaContextForSql(
                    dataSource.getId(), null, null, sql);

            assertNotNull(hint);
            assertNotNull(hint.getTables());
            assertTrue(hint.getTables().stream().anyMatch("orders"::equalsIgnoreCase),
                    "CTE 内引用的物理表 orders 应被抽出");
            assertTrue(hint.getTables().stream().noneMatch("products"::equalsIgnoreCase),
                    "未被引用的 products 表不应出现");
        } finally {
            DynamicDataSource.removeDataSource(dataSource.getId());
            dataSourceMapper.deleteById(dataSource.getId());
        }
    }

    @Test
    void getSchemaContextForSql_insertSelect_extractsBothTables(@TempDir Path tempDir) throws Exception {
        // INSERT ... SELECT：目标表 orders_archive 和来源表 orders 都应被抽出。
        Path dbFile = tempDir.resolve("schema-ctx-insert-select.db");
        String url = "jdbc:sqlite:" + dbFile.toAbsolutePath();
        try (Connection conn = DriverManager.getConnection(url);
             Statement st = conn.createStatement()) {
            st.execute("CREATE TABLE orders (id INTEGER PRIMARY KEY, amount REAL)");
            st.execute("CREATE TABLE orders_archive (id INTEGER PRIMARY KEY, amount REAL)");
            st.execute("CREATE TABLE products (id INTEGER PRIMARY KEY, title TEXT)");
        }

        DataSource dataSource = new DataSource();
        dataSource.setName("sqlite-insert-select-ctx");
        dataSource.setDbType("SQLITE");
        dataSource.setDatabaseName(dbFile.getFileName().toString());
        dataSource.setUrl(url);
        dataSource.setDriverClass("org.sqlite.JDBC");
        dataSource.setDeleted(0);
        dataSourceMapper.insert(dataSource);

        try {
            String sql = "INSERT INTO orders_archive (id, amount) SELECT id, amount FROM orders WHERE amount > 100";
            SchemaHintVO hint = metadataService.getSchemaContextForSql(
                    dataSource.getId(), null, null, sql);

            assertNotNull(hint);
            assertNotNull(hint.getTables());
            assertTrue(hint.getTables().stream().anyMatch("orders"::equalsIgnoreCase),
                    "来源表 orders 应被抽出");
            assertTrue(hint.getTables().stream().anyMatch("orders_archive"::equalsIgnoreCase),
                    "目标表 orders_archive 应被抽出");
            assertTrue(hint.getTables().stream().noneMatch("products"::equalsIgnoreCase),
                    "未被引用的 products 表不应出现");
        } finally {
            DynamicDataSource.removeDataSource(dataSource.getId());
            dataSourceMapper.deleteById(dataSource.getId());
        }
    }

    @Test
    void resolveReferencedTable_stripsSchemaAndDbPrefixes() {
        java.util.Map<String, String> lowerToActual = new java.util.LinkedHashMap<>();
        lowerToActual.put("orders", "ORDERS");
        lowerToActual.put("users", "Users");

        // 裸名直接命中
        assertEquals("ORDERS", MetadataServiceImpl.resolveReferencedTable("orders", lowerToActual));
        // schema.table → 剥前缀命中
        assertEquals("ORDERS", MetadataServiceImpl.resolveReferencedTable("public.orders", lowerToActual));
        // db.schema.table → 取最后一段命中
        assertEquals("Users", MetadataServiceImpl.resolveReferencedTable("mydb.public.users", lowerToActual));
        // 不在库中 → null
        assertNull(MetadataServiceImpl.resolveReferencedTable("otherdb.ext_table", lowerToActual));
        assertNull(MetadataServiceImpl.resolveReferencedTable(null, lowerToActual));
        assertNull(MetadataServiceImpl.resolveReferencedTable("orders", null));
    }

    @Test
    void bareTableName_returnsLastSegment() {
        assertEquals("orders", MetadataServiceImpl.bareTableName("orders"));
        assertEquals("orders", MetadataServiceImpl.bareTableName("public.orders"));
        assertEquals("users", MetadataServiceImpl.bareTableName("mydb.public.users"));
        // 尾随点：无有效段则原样返回
        assertEquals("schema.", MetadataServiceImpl.bareTableName("schema."));
        assertNull(MetadataServiceImpl.bareTableName(null));
    }

    @Test
    void isPrimaryKeyIndex_matchesConstraintNameCaseInsensitively() {
        assertTrue(MetadataServiceImpl.isPrimaryKeyIndex("events_pkey", Set.of("EVENTS_PKEY")));
        assertFalse(MetadataServiceImpl.isPrimaryKeyIndex("uq_events_id", Set.of("events_pkey")));
        assertFalse(MetadataServiceImpl.isPrimaryKeyIndex(null, Set.of("events_pkey")));
        assertFalse(MetadataServiceImpl.isPrimaryKeyIndex("events_pkey", Set.of()));
    }

    @Test
    void findColumnIgnoreCase_acceptsHiveLowercaseAutoIncrementMetadata() throws SQLException {
        ResultSet resultSet = mock(ResultSet.class);
        ResultSetMetaData metadata = mock(ResultSetMetaData.class);
        when(resultSet.getMetaData()).thenReturn(metadata);
        when(metadata.getColumnCount()).thenReturn(2);
        when(metadata.getColumnLabel(1)).thenReturn("column_name");
        when(metadata.getColumnName(1)).thenReturn("column_name");
        when(metadata.getColumnLabel(2)).thenReturn("is_auto_increment");
        when(metadata.getColumnName(2)).thenReturn("is_auto_increment");

        assertEquals(2, MetadataServiceImpl.findColumnIgnoreCase(resultSet, "IS_AUTOINCREMENT"));
        assertEquals(0, MetadataServiceImpl.findColumnIgnoreCase(resultSet, "MISSING_OPTIONAL_COLUMN"));
    }

    @Test
    void escapeMysqlLike_escapesWildcards_soLikeMatchesLiteralName() {
        // 该 helper 不依赖任何字段,直接构造 impl 验证
        MetadataServiceImpl impl = new MetadataServiceImpl(null, null);
        // 下划线/百分号必须被转义,否则 SHOW TRIGGERS/TABLE STATUS LIKE 会误匹配别的表
        assertEquals("user\\_log", impl.escapeMysqlLike("user_log"));
        assertEquals("a\\%b", impl.escapeMysqlLike("a%b"));
        // 反斜杠先转义,避免二次转义错乱
        assertEquals("a\\\\b", impl.escapeMysqlLike("a\\b"));
        // 普通名保持不变
        assertEquals("orders", impl.escapeMysqlLike("orders"));
        assertEquals("", impl.escapeMysqlLike(null));
    }
}
