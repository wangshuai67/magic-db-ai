package com.magicsqlai.service.impl;

import com.magicsqlai.common.BusinessException;
import com.magicsqlai.config.DynamicDataSource;
import com.magicsqlai.entity.BackupRecord;
import com.magicsqlai.entity.DataSource;
import com.magicsqlai.mapper.BackupRecordMapper;
import com.magicsqlai.mapper.DataSourceMapper;
import com.magicsqlai.service.DataSourcePasswordCrypto;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;
import org.mockito.MockedStatic;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.DriverManagerDataSource;
import org.springframework.test.util.ReflectionTestUtils;

import java.io.StringWriter;
import java.io.Writer;
import java.lang.reflect.InvocationTargetException;
import java.lang.reflect.Method;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.zip.GZIPInputStream;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertNull;
import static org.junit.jupiter.api.Assertions.assertTrue;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.argThat;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.ArgumentMatchers.isNull;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.mockStatic;
import static org.mockito.Mockito.when;

class BackupServiceImplTest {

    private BackupRecordMapper backupRecordMapper;
    private BackupServiceImpl service;

    @TempDir
    Path tempDir;

    @BeforeEach
    void setUp() {
        backupRecordMapper = mock(BackupRecordMapper.class);
        DataSourceMapper dataSourceMapper = mock(DataSourceMapper.class);
        DataSourcePasswordCrypto passwordCrypto = mock(DataSourcePasswordCrypto.class);
        service = new BackupServiceImpl(backupRecordMapper, dataSourceMapper, passwordCrypto);
        ReflectionTestUtils.setField(service, "backupDir", tempDir.toString());
    }

    @Test
    void getJdbcTemplate_h2KeepsConfiguredUrlInsteadOfTreatingCatalogAsFilePath() throws Exception {
        DataSource ds = new DataSource();
        ds.setId(15L);
        ds.setDbType("H2");
        ds.setDatabaseName("test-h2");
        ds.setUrl("jdbc:h2:file:./tests/data/test-h2");
        JdbcTemplate expected = mock(JdbcTemplate.class);

        try (MockedStatic<DynamicDataSource> dynamicDataSource = mockStatic(DynamicDataSource.class)) {
            dynamicDataSource.when(() -> DynamicDataSource.getJdbcTemplate(any(DataSource.class), isNull()))
                    .thenReturn(expected);

            JdbcTemplate actual = (JdbcTemplate) invoke("getJdbcTemplate",
                    new Class<?>[]{DataSource.class, String.class}, ds, "TEST-H2");

            assertEquals(expected, actual);
            dynamicDataSource.verify(() -> DynamicDataSource.getJdbcTemplate(
                    argThat(copy -> "jdbc:h2:file:./tests/data/test-h2".equals(copy.getUrl())
                            && "test-h2".equals(copy.getDatabaseName())),
                    isNull()));
        }
    }

    @Test
    void getJdbcTemplate_serverDatabaseStillPinsPoolToRequestedDatabase() throws Exception {
        DataSource ds = new DataSource();
        ds.setId(7L);
        ds.setDbType("MYSQL");
        ds.setDatabaseName("default_db");
        ds.setUrl("jdbc:mysql://localhost:3306/default_db");
        JdbcTemplate expected = mock(JdbcTemplate.class);

        try (MockedStatic<DynamicDataSource> dynamicDataSource = mockStatic(DynamicDataSource.class)) {
            dynamicDataSource.when(() -> DynamicDataSource.getJdbcTemplate(any(DataSource.class), eq("tenant_db")))
                    .thenReturn(expected);

            JdbcTemplate actual = (JdbcTemplate) invoke("getJdbcTemplate",
                    new Class<?>[]{DataSource.class, String.class}, ds, "tenant_db");

            assertEquals(expected, actual);
            dynamicDataSource.verify(() -> DynamicDataSource.getJdbcTemplate(
                    argThat(copy -> "jdbc:mysql://localhost:3306/default_db".equals(copy.getUrl())
                            && "default_db".equals(copy.getDatabaseName())),
                    eq("tenant_db")));
        }
    }

    @Test
    void validateBackupTarget_rejectsCatalogLeftUnchangedAfterFailedSwitch() {
        JdbcTemplate jdbc = mock(JdbcTemplate.class);
        when(jdbc.queryForObject("SELECT DATABASE()", String.class)).thenReturn("actual_db");

        BusinessException error = assertThrows(BusinessException.class, () -> invoke(
                "validateBackupTarget",
                new Class<?>[]{JdbcTemplate.class, String.class, String.class},
                jdbc, "MYSQL", "missing_db"));

        assertTrue(error.getMessage().contains("requested missing_db"), error.getMessage());
        assertTrue(error.getMessage().contains("current actual_db"), error.getMessage());
    }

    @Test
    void validateBackupTarget_rejectsMissingActiveCatalog() {
        JdbcTemplate jdbc = mock(JdbcTemplate.class);
        when(jdbc.queryForObject("SELECT DATABASE()", String.class)).thenReturn(null);

        BusinessException error = assertThrows(BusinessException.class, () -> invoke(
                "validateBackupTarget",
                new Class<?>[]{JdbcTemplate.class, String.class, String.class},
                jdbc, "MYSQL", "missing_db"));

        assertTrue(error.getMessage().contains("not active: missing_db"), error.getMessage());
    }

    @Test
    void validateBackupTarget_acceptsSelectedSqliteAttachment() throws Exception {
        JdbcTemplate jdbc = sqliteJdbc(tempDir.resolve("sqlite-target.db"));

        invoke("validateBackupTarget",
                new Class<?>[]{JdbcTemplate.class, String.class, String.class},
                jdbc, "SQLITE", "main");
    }

    @Test
    void getTables_mysqlEscapesDatabaseNameAndOrdersTables() throws Exception {
        JdbcTemplate jdbc = mock(JdbcTemplate.class);
        when(jdbc.queryForList(
                argThat(sql -> sql.contains("TABLE_SCHEMA = 'app''db'")
                        && sql.contains("TABLE_TYPE = 'BASE TABLE'")
                        && sql.contains("ORDER BY TABLE_NAME")),
                eq(String.class)))
                .thenReturn(List.of("orders", "users"));

        @SuppressWarnings("unchecked")
        List<String> tables = (List<String>) invoke("getTables",
                new Class<?>[]{JdbcTemplate.class, String.class, String.class},
                jdbc, "MYSQL", "app'db");

        assertEquals(List.of("orders", "users"), tables);
    }

    @Test
    void getTables_sqliteReadsUserTablesFromSqliteMaster() throws Exception {
        JdbcTemplate jdbc = sqliteJdbc(tempDir.resolve("sqlite-tables.db"));
        jdbc.execute("CREATE TABLE users (id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL)");
        jdbc.execute("CREATE TABLE orders (id INTEGER PRIMARY KEY, user_id INTEGER)");

        @SuppressWarnings("unchecked")
        List<String> tables = (List<String>) invoke("getTables",
                new Class<?>[]{JdbcTemplate.class, String.class, String.class},
                jdbc, "SQLITE", "main");

        assertEquals(List.of("orders", "users"), tables);
    }

    @Test
    void getTableDdl_sqliteReadsCreateSqlFromSqliteMaster() throws Exception {
        JdbcTemplate jdbc = sqliteJdbc(tempDir.resolve("sqlite-ddl.db"));
        jdbc.execute("CREATE TABLE users (id INTEGER PRIMARY KEY, name TEXT NOT NULL)");

        String ddl = (String) invoke("getTableDdl",
                new Class<?>[]{JdbcTemplate.class, String.class, String.class, String.class},
                jdbc, "SQLITE", "main", "users");

        assertEquals("CREATE TABLE users (id INTEGER PRIMARY KEY, name TEXT NOT NULL)", ddl);
    }

    @Test
    void createBackup_sqliteProducesRestorableSqlFile() throws Exception {
        long dataSourceId = 991001L;
        Path sourceFile = tempDir.resolve("sqlite-source.db");
        JdbcTemplate source = sqliteJdbc(sourceFile);
        source.execute("CREATE TABLE users (id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL, payload BLOB)");
        source.update("INSERT INTO users(name, payload) VALUES (?, ?)", "Alice", new byte[]{0x01, 0x02});
        source.update("INSERT INTO users(name, payload) VALUES (?, ?)", "O'Reilly", new byte[]{0x00, (byte) 0xab, (byte) 0xff});

        BackupRecordMapper recordMapper = mock(BackupRecordMapper.class);
        DataSourceMapper sourceMapper = mock(DataSourceMapper.class);
        DataSourcePasswordCrypto crypto = mock(DataSourcePasswordCrypto.class);
        BackupServiceImpl sqliteService = new BackupServiceImpl(recordMapper, sourceMapper, crypto);
        ReflectionTestUtils.setField(sqliteService, "backupDir", tempDir.resolve("backups").toString());

        DataSource dataSource = new DataSource();
        dataSource.setId(dataSourceId);
        dataSource.setName("SQLite test");
        dataSource.setDbType("SQLITE");
        dataSource.setUrl("jdbc:sqlite:" + sourceFile.toAbsolutePath());
        dataSource.setDriverClass("org.sqlite.JDBC");
        when(sourceMapper.selectById(dataSourceId)).thenReturn(dataSource);
        when(crypto.decryptIfPresent(null)).thenReturn(null);
        when(recordMapper.insert(any(BackupRecord.class))).thenAnswer(invocation -> {
            BackupRecord record = invocation.getArgument(0);
            record.setId(77L);
            return 1;
        });

        try {
            BackupRecord result = sqliteService.createBackup(
                    dataSourceId, "main", "sqlite-e2e", "full", true, true, false);

            assertEquals("completed", result.getStatus());
            assertEquals(1, result.getTableCount());
            assertEquals(2L, result.getRowCount());
            assertTrue(result.getFileSize() > 0);

            Path backupFile = Path.of(result.getFilePath());
            assertTrue(Files.isRegularFile(backupFile));
            String sql = Files.readString(backupFile, StandardCharsets.UTF_8);
            assertTrue(sql.contains("CREATE TABLE users (id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL, payload BLOB);"));
            assertTrue(sql.contains("INSERT INTO `users` (`id`, `name`, `payload`) VALUES (2, 'O''Reilly', X'00ABFF');"));

            JdbcTemplate restored = sqliteJdbc(tempDir.resolve("sqlite-restored.db"));
            for (String statement : sql.split(";")) {
                String executable = statement.lines()
                        .filter(line -> !line.stripLeading().startsWith("--"))
                        .reduce("", (left, right) -> left + right + "\n")
                        .trim();
                if (!executable.isEmpty()) {
                    restored.execute(executable);
                }
            }
            assertEquals(2L, restored.queryForObject("SELECT COUNT(*) FROM users", Long.class));
            assertEquals("O'Reilly", restored.queryForObject("SELECT name FROM users WHERE id = 2", String.class));
            assertEquals("00ABFF", restored.queryForObject("SELECT hex(payload) FROM users WHERE id = 2", String.class));
        } finally {
            DynamicDataSource.removeDataSource(dataSourceId);
        }
    }

    @Test
    void getTableDdl_h2FallsBackToMetadataAndGeneratesCreateTable() throws Exception {
        JdbcTemplate jdbc = h2Jdbc();
        jdbc.execute("CREATE TABLE users (id INT NOT NULL, name VARCHAR(50))");

        String ddl = (String) invoke("getTableDdl",
                new Class<?>[]{JdbcTemplate.class, String.class, String.class, String.class},
                jdbc, "H2", "PUBLIC", "users");

        assertTrue(ddl.startsWith("CREATE TABLE"), ddl);
        assertTrue(ddl.contains("NOT NULL"), ddl);
        assertTrue(ddl.contains("NAME"), ddl);
    }

    @Test
    void generateCreateTable_postgresqlUsesJdbcMetadataWithoutDialectSpecificCommentColumn() throws Exception {
        JdbcTemplate jdbc = h2Jdbc();
        jdbc.execute("CREATE TABLE users (id INT PRIMARY KEY, name VARCHAR(50) NOT NULL, amount DECIMAL(12,2) DEFAULT 0)");

        String ddl = (String) invoke("generateCreateTable",
                new Class<?>[]{JdbcTemplate.class, String.class, String.class},
                jdbc, "POSTGRESQL", "users");

        assertTrue(ddl.contains("\"id\" INTEGER NOT NULL"), ddl);
        assertTrue(ddl.contains("\"name\" CHARACTER VARYING(50) NOT NULL"), ddl);
        assertTrue(ddl.contains("\"amount\" DECIMAL(12,2) DEFAULT 0"), ddl);
        assertTrue(ddl.contains("PRIMARY KEY (\"id\")"), ddl);
    }

    @Test
    void generateCreateTable_sqlserverUsesJdbcMetadataWithoutDialectSpecificCommentColumn() throws Exception {
        JdbcTemplate jdbc = h2Jdbc();
        jdbc.execute("CREATE TABLE users (id INT PRIMARY KEY, name VARCHAR(50), payload VARBINARY(16))");

        String ddl = (String) invoke("generateCreateTable",
                new Class<?>[]{JdbcTemplate.class, String.class, String.class},
                jdbc, "SQLSERVER", "users");

        assertTrue(ddl.contains("[id] INTEGER NOT NULL"), ddl);
        assertTrue(ddl.contains("[name] CHARACTER VARYING(50)"), ddl);
        assertTrue(ddl.contains("[payload] BINARY VARYING(16)"), ddl);
        assertTrue(ddl.contains("PRIMARY KEY ([id])"), ddl);
    }

    @Test
    void generateCreateTable_oracleStyleAlsoUsesJdbcMetadata() throws Exception {
        JdbcTemplate jdbc = h2Jdbc();
        jdbc.execute("CREATE TABLE users (id INT PRIMARY KEY, name VARCHAR(50) NOT NULL)");

        String ddl = (String) invoke("generateCreateTable",
                new Class<?>[]{JdbcTemplate.class, String.class, String.class},
                jdbc, "ORACLE", "users");

        assertTrue(ddl.contains("\"ID\" INTEGER NOT NULL"), ddl);
        assertTrue(ddl.contains("\"NAME\" CHARACTER VARYING(50) NOT NULL"), ddl);
        assertTrue(ddl.contains("PRIMARY KEY (\"ID\")"), ddl);
    }

    @Test
    void getTableDdl_usesShowCreateTableForMysqlFamily() throws Exception {
        JdbcTemplate jdbc = mock(JdbcTemplate.class);
        Map<String, Object> row = new LinkedHashMap<>();
        row.put("Table", "users");
        row.put("Create Table", "CREATE TABLE `users` (`id` int)");
        when(jdbc.queryForMap("SHOW CREATE TABLE `users`")).thenReturn(row);

        String ddl = (String) invoke("getTableDdl",
                new Class<?>[]{JdbcTemplate.class, String.class, String.class, String.class},
                jdbc, "MYSQL", "app", "users");

        assertEquals("CREATE TABLE `users` (`id` int)", ddl);
    }

    @Test
    void exportTableData_streamsCompleteInsertSqlWithTypedLiterals() throws Exception {
        JdbcTemplate jdbc = h2Jdbc();
        jdbc.execute("CREATE TABLE users (id INT, name VARCHAR(100), payload VARBINARY(3))");
        jdbc.update("INSERT INTO users(id, name, payload) VALUES (?, ?, ?)", 1, "O'Reilly", new byte[]{0, (byte) 0xab, (byte) 0xff});
        jdbc.update("INSERT INTO users(id, name, payload) VALUES (?, ?, ?)", 2, null, null);

        StringWriter writer = new StringWriter();
        invoke("exportTableData",
                new Class<?>[]{Writer.class, JdbcTemplate.class, String.class, String.class},
                writer, jdbc, "users", "MYSQL");

        String sql = writer.toString();
        assertTrue(sql.contains("INSERT INTO `users` (`id`, `name`, `payload`) VALUES (1, 'O''Reilly', 0x00ABFF);"), sql);
        assertTrue(sql.contains("INSERT INTO `users` (`id`, `name`, `payload`) VALUES (2, NULL, NULL);"), sql);
    }

    @Test
    void exportTableData_doesNotSilentlyTruncateAfter10000Rows() throws Exception {
        JdbcTemplate jdbc = h2Jdbc();
        jdbc.execute("CREATE TABLE big_table AS SELECT X AS id FROM SYSTEM_RANGE(1, 10005)");

        StringWriter writer = new StringWriter();
        invoke("exportTableData",
                new Class<?>[]{Writer.class, JdbcTemplate.class, String.class, String.class},
                writer, jdbc, "big_table", "MYSQL");

        long insertCount = writer.toString().lines().filter(line -> line.startsWith("INSERT INTO ")).count();
        assertEquals(10005L, insertCount);
        assertTrue(writer.toString().contains("VALUES (10005);"));
    }

    @Test
    void exportTableData_propagatesQueryFailuresInsteadOfMarkingPartialBackupComplete() {
        JdbcTemplate jdbc = h2Jdbc();
        StringWriter writer = new StringWriter();

        BusinessException error = assertThrows(BusinessException.class, () -> invoke("exportTableData",
                new Class<?>[]{Writer.class, JdbcTemplate.class, String.class, String.class},
                writer, jdbc, "missing_table", "MYSQL"));

        assertTrue(error.getMessage().contains("missing_table"), error.getMessage());
    }

    @Test
    void writeSqlLiteral_usesDialectAwareBinarySyntax() throws Exception {
        byte[] bytes = new byte[]{0, (byte) 0xab, (byte) 0xff};

        assertEquals("X'00ABFF'", writeLiteral(bytes, "SQLITE"));
        assertEquals("0x00ABFF", writeLiteral(bytes, "SQLSERVER"));
        assertEquals("decode('00ABFF','hex')", writeLiteral(bytes, "POSTGRESQL"));
        assertEquals("HEXTORAW('00ABFF')", writeLiteral(bytes, "ORACLE"));
    }

    @Test
    void compressedBackupWriter_writesTempFileThenMovesToFinalPath() throws Exception {
        Path[] paths = (Path[]) invoke("prepareBackupPaths",
                new Class<?>[]{Long.class, boolean.class}, 42L, true);
        try (Writer writer = (Writer) invoke("openBackupWriter",
                new Class<?>[]{Path.class, boolean.class}, paths[1], true)) {
            writer.write("backup-content");
        }

        invoke("moveTempFile", new Class<?>[]{Path.class, Path.class}, paths[1], paths[0]);

        assertTrue(Files.exists(paths[0]));
        assertFalse(Files.exists(paths[1]));
        try (GZIPInputStream gzip = new GZIPInputStream(Files.newInputStream(paths[0]))) {
            assertEquals("backup-content", new String(gzip.readAllBytes(), StandardCharsets.UTF_8));
        }
    }

    @Test
    void downloadBackup_returnsValidatedPathWithoutReadingBytes() throws Exception {
        Path file = tempDir.resolve("backup.sql");
        Files.writeString(file, "select 1", StandardCharsets.UTF_8);
        BackupRecord record = new BackupRecord();
        record.setId(7L);
        record.setFilePath(file.toString());
        when(backupRecordMapper.selectById(7L)).thenReturn(record);

        assertEquals(file, service.downloadBackup(7L));
    }

    /**
     * 三种「拿不到文件」都必须带 404 业务码。
     *
     * <p>BackupController 靠 {@code BusinessException.code} 决定 HTTP 状态；
     * 这里若退回默认 500，下载接口就会回 HTTP 500 而不是 404，
     * 更早的版本（不带 code）甚至会走 GlobalExceptionHandler 变成 HTTP 200 + JSON 错误体。
     */
    @Test
    void downloadBackup_marksEveryMissingCaseAs404() throws Exception {
        when(backupRecordMapper.selectById(1L)).thenReturn(null);
        BusinessException missingRecord = assertThrows(BusinessException.class, () -> service.downloadBackup(1L));
        assertEquals(404, missingRecord.getCode());
        assertEquals("备份记录不存在", missingRecord.getMessage());

        BackupRecord noPath = new BackupRecord();
        noPath.setId(2L);
        when(backupRecordMapper.selectById(2L)).thenReturn(noPath);
        BusinessException unavailable = assertThrows(BusinessException.class, () -> service.downloadBackup(2L));
        assertEquals(404, unavailable.getCode());

        BackupRecord vanished = new BackupRecord();
        vanished.setId(3L);
        vanished.setFilePath(tempDir.resolve("never-written.sql").toString());
        when(backupRecordMapper.selectById(3L)).thenReturn(vanished);
        BusinessException gone = assertThrows(BusinessException.class, () -> service.downloadBackup(3L));
        assertEquals(404, gone.getCode());
        assertEquals("备份文件已不存在，请重新备份", gone.getMessage());
    }

    /**
     * 库节点（database node）备份只有 databaseName 一个作用域入参，schemaName 恒为空。
     * 旧实现把 PG 的 schema 写死成 'public'，库级并集里非 public 的表会被整体漏掉。
     */
    @Test
    void getBackupTables_postgresqlCoversEveryUserSchemaNotJustPublic() throws Exception {
        JdbcTemplate jdbc = h2Jdbc();
        jdbc.execute("CREATE TABLE pg_tables (schemaname VARCHAR(64), tablename VARCHAR(64))");
        jdbc.update("INSERT INTO pg_tables VALUES ('public', 'orders')");
        jdbc.update("INSERT INTO pg_tables VALUES ('reporting', 'daily_sales')");
        jdbc.update("INSERT INTO pg_tables VALUES ('pg_catalog', 'pg_class')");
        jdbc.update("INSERT INTO pg_tables VALUES ('information_schema', 'tables')");
        jdbc.update("INSERT INTO pg_tables VALUES ('pg_toast', 'pg_toast_1234')");

        List<BackupServiceImpl.BackupTable> tables = backupTables(jdbc, "POSTGRESQL", "postgres");

        assertEquals(
                List.of("public.orders", "reporting.daily_sales"),
                tables.stream().map(t -> t.schema() + "." + t.name()).toList());
    }

    /**
     * Oracle 是 SCHEMA_ONLY：库节点本身就是 schema。旧实现查 USER_TABLES —— 那是连接用户（如 SYSTEM）
     * 自己的表，和请求的 schema 无关，会把整个 SYSTEM 的内部表当成目标库导出。
     */
    @Test
    void getBackupTables_oracleScopesToRequestedOwnerInsteadOfConnectedUser() throws Exception {
        JdbcTemplate jdbc = h2Jdbc();
        jdbc.execute("CREATE TABLE ALL_TABLES (OWNER VARCHAR(64), TABLE_NAME VARCHAR(64),"
                + " NESTED VARCHAR(3), SECONDARY VARCHAR(1))");
        jdbc.update("INSERT INTO ALL_TABLES VALUES ('MAGIC_TEST', 'T_CALL_LOG', 'NO', 'N')");
        jdbc.update("INSERT INTO ALL_TABLES VALUES ('MAGIC_TEST', 'PA_ONLY_PABSF', 'NO', 'N')");
        jdbc.update("INSERT INTO ALL_TABLES VALUES ('SYSTEM', 'AQ$_QUEUES', 'NO', 'N')");
        jdbc.update("INSERT INTO ALL_TABLES VALUES ('MAGIC_TEST', 'BIN$RECYCLED', 'NO', 'N')");
        jdbc.update("INSERT INTO ALL_TABLES VALUES ('MAGIC_TEST', 'NESTED_TAB', 'YES', 'N')");

        List<BackupServiceImpl.BackupTable> tables = backupTables(jdbc, "ORACLE", "magic_test");

        assertEquals(List.of("PA_ONLY_PABSF", "T_CALL_LOG"), tables.stream().map(BackupServiceImpl.BackupTable::name).toList());
        assertTrue(tables.stream().allMatch(t -> "MAGIC_TEST".equals(t.schema())), tables.toString());
    }

    @Test
    void getBackupTables_oracleFallsBackToConnectedUserWhenNoSchemaRequested() throws Exception {
        JdbcTemplate jdbc = h2Jdbc();
        jdbc.execute("CREATE TABLE USER_TABLES (TABLE_NAME VARCHAR(64))");
        jdbc.update("INSERT INTO USER_TABLES VALUES ('OWN_TABLE')");

        List<BackupServiceImpl.BackupTable> tables = backupTables(jdbc, "ORACLE", "  ");

        assertEquals(List.of("OWN_TABLE"), tables.stream().map(BackupServiceImpl.BackupTable::name).toList());
        assertEquals(1, tables.size());
        assertNull(tables.get(0).schema());
    }

    @Test
    void getBackupTables_sqlserverStyleKeepsEachTableSchema() throws Exception {
        JdbcTemplate jdbc = h2Jdbc();
        jdbc.execute("CREATE SCHEMA sales_alt");
        jdbc.execute("CREATE TABLE orders (id INT)");
        jdbc.execute("CREATE TABLE sales_alt.audit_log (id INT)");

        List<BackupServiceImpl.BackupTable> tables = backupTables(jdbc, "SQLSERVER", "testdb");

        assertTrue(tables.stream().anyMatch(t -> "orders".equals(t.name()) && "PUBLIC".equalsIgnoreCase(t.schema())),
                tables.toString());
        assertTrue(tables.stream().anyMatch(t -> "audit_log".equals(t.name()) && "sales_alt".equalsIgnoreCase(t.schema())),
                tables.toString());
    }

    @Test
    void getBackupTables_mysqlHasNoSchemaLayer() throws Exception {
        JdbcTemplate jdbc = mock(JdbcTemplate.class);
        when(jdbc.queryForList(
                argThat(sql -> sql.contains("TABLE_SCHEMA = 'app''db'")),
                eq(String.class)))
                .thenReturn(List.of("orders", "users"));

        List<BackupServiceImpl.BackupTable> tables = backupTables(jdbc, "MYSQL", "app'db");

        assertEquals(List.of("orders", "users"), tables.stream().map(BackupServiceImpl.BackupTable::name).toList());
        assertTrue(tables.stream().allMatch(t -> t.schema() == null), tables.toString());
    }

    /**
     * 库级备份时会话上下文指不到具体 schema（PG 的 search_path 会被设成库名），所以数据导出必须用限定名。
     * 这里把连接的默认 schema（PUBLIC）和目标表所在 schema 故意做成不同，且两边同名同结构不同数据。
     */
    @Test
    void exportTableData_usesEnumeratedSchemaInsteadOfConnectionDefault() throws Exception {
        JdbcTemplate jdbc = h2Jdbc();
        jdbc.execute("CREATE SCHEMA reporting");
        jdbc.execute("CREATE TABLE orders (id INT, tag VARCHAR(20))");
        jdbc.update("INSERT INTO orders VALUES (1, 'public-row')");
        jdbc.execute("CREATE TABLE reporting.orders (id INT, tag VARCHAR(20))");
        jdbc.update("INSERT INTO reporting.orders VALUES (2, 'reporting-row')");
        jdbc.update("INSERT INTO reporting.orders VALUES (3, 'reporting-row-2')");

        StringWriter writer = new StringWriter();
        long rows = (long) invoke("exportTableData",
                new Class<?>[]{Writer.class, JdbcTemplate.class, BackupServiceImpl.BackupTable.class, String.class},
                writer, jdbc, new BackupServiceImpl.BackupTable("reporting", "orders"), "POSTGRESQL");

        assertEquals(2L, rows);
        String sql = writer.toString();
        assertTrue(sql.contains("INSERT INTO \"reporting\".\"orders\""), sql);
        assertTrue(sql.contains("'reporting-row'"), sql);
        assertFalse(sql.contains("'public-row'"), sql);
    }

    @Test
    void generateCreateTable_readsColumnsFromEnumeratedSchema() throws Exception {
        JdbcTemplate jdbc = h2Jdbc();
        jdbc.execute("CREATE SCHEMA reporting");
        jdbc.execute("CREATE TABLE orders (id INT)");
        jdbc.execute("CREATE TABLE reporting.orders (order_no VARCHAR(30) NOT NULL, amount DECIMAL(12,2))");

        String ddl = (String) invoke("generateCreateTable",
                new Class<?>[]{JdbcTemplate.class, String.class, BackupServiceImpl.BackupTable.class},
                jdbc, "POSTGRESQL", new BackupServiceImpl.BackupTable("reporting", "orders"));

        assertTrue(ddl.startsWith("CREATE TABLE \"reporting\".\"orders\""), ddl);
        assertTrue(ddl.contains("\"order_no\""), ddl);
        assertTrue(ddl.contains("\"amount\""), ddl);
        assertFalse(ddl.contains("\"id\""), ddl);
    }

    @SuppressWarnings("unchecked")
    private List<BackupServiceImpl.BackupTable> backupTables(JdbcTemplate jdbc, String dbType, String databaseName)
            throws Exception {
        return (List<BackupServiceImpl.BackupTable>) invoke("getBackupTables",
                new Class<?>[]{JdbcTemplate.class, String.class, String.class}, jdbc, dbType, databaseName);
    }

    private String writeLiteral(Object value, String dbType) throws Exception {
        StringWriter writer = new StringWriter();
        invoke("writeSqlLiteral", new Class<?>[]{Writer.class, Object.class, String.class}, writer, value, dbType);
        return writer.toString();
    }

    private JdbcTemplate sqliteJdbc(Path file) {
        DriverManagerDataSource ds = new DriverManagerDataSource();
        ds.setDriverClassName("org.sqlite.JDBC");
        ds.setUrl("jdbc:sqlite:" + file.toAbsolutePath());
        return new JdbcTemplate(ds);
    }

    private JdbcTemplate h2Jdbc() {
        DriverManagerDataSource ds = new DriverManagerDataSource();
        ds.setDriverClassName("org.h2.Driver");
        ds.setUrl("jdbc:h2:mem:backup_" + UUID.randomUUID() + ";MODE=MySQL;DATABASE_TO_UPPER=false;DB_CLOSE_DELAY=-1");
        ds.setUsername("sa");
        ds.setPassword("");
        return new JdbcTemplate(ds);
    }

    private Object invoke(String name, Class<?>[] parameterTypes, Object... args) throws Exception {
        Method method = BackupServiceImpl.class.getDeclaredMethod(name, parameterTypes);
        method.setAccessible(true);
        try {
            return method.invoke(service, args);
        } catch (InvocationTargetException e) {
            Throwable cause = e.getCause();
            if (cause instanceof Exception exception) throw exception;
            throw e;
        }
    }
}
