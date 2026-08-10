package com.magicsqlai.service.impl;

import com.magicsqlai.common.BusinessException;
import com.magicsqlai.config.DynamicDataSource;
import com.magicsqlai.dto.CreateDatabaseDTO;
import com.magicsqlai.entity.DataSource;
import com.magicsqlai.mapper.DataSourceMapper;
import com.magicsqlai.service.DataSourcePasswordCrypto;
import com.magicsqlai.vo.CreateDatabaseResultVO;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;
import org.mockito.MockedStatic;
import org.springframework.jdbc.core.ConnectionCallback;
import org.springframework.jdbc.core.JdbcTemplate;

import java.nio.file.Files;
import java.nio.file.Path;
import java.sql.Connection;
import java.sql.SQLException;
import java.sql.Statement;
import java.util.ArrayList;
import java.util.List;

import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.*;

/**
 * MetadataServiceImpl.createDatabase 的方言分支单测。
 *
 * 为什么单开一个文件：已有的 MetadataServiceImplTest 是 @SpringBootTest + @Autowired，
 * 拿不到 JdbcTemplate 的缝，断不了"到底发出去哪条 DDL"。这里用纯 Mockito 直接 new
 * MetadataServiceImpl(dataSourceMapper, passwordCrypto)（该 2 参构造是刻意保留的），
 * 并 mockStatic(DynamicDataSource) 把连接换成假的，从而验证：
 *   1. dbType 落到哪个分支
 *   2. 每个分支生成的 CREATE DATABASE 语句文本（含标识符引用和转义）
 *   3. 拒绝路径（Oracle / 不支持类型 / PG 保留名 / 空名）不碰数据库
 */
class MetadataServiceCreateDatabaseTest {

    private DataSourceMapper dataSourceMapper;
    private DataSourcePasswordCrypto passwordCrypto;
    private MetadataServiceImpl service;
    private JdbcTemplate jt;
    private MockedStatic<DynamicDataSource> dynamicDataSourceMock;

    /** runDdlAutocommit 实际执行到的 DDL。 */
    private final List<String> executedDdl = new ArrayList<>();

    @BeforeEach
    void setUp() throws Exception {
        dataSourceMapper = mock(DataSourceMapper.class);
        passwordCrypto = mock(DataSourcePasswordCrypto.class);
        jt = mock(JdbcTemplate.class);
        service = new MetadataServiceImpl(dataSourceMapper, passwordCrypto);
        when(passwordCrypto.decryptIfPresent(any())).thenReturn("pw");

        dynamicDataSourceMock = mockStatic(DynamicDataSource.class);
        dynamicDataSourceMock.when(() -> DynamicDataSource.getJdbcTemplate(any())).thenReturn(jt);

        // 真跑 ConnectionCallback，才能捕到 st.executeUpdate(sql) 的实参
        Connection conn = mock(Connection.class);
        Statement stmt = mock(Statement.class);
        when(conn.getAutoCommit()).thenReturn(false);
        when(conn.createStatement()).thenReturn(stmt);
        when(stmt.executeUpdate(anyString())).thenAnswer(inv -> {
            executedDdl.add(inv.getArgument(0));
            return 0;
        });
        when(jt.execute(any(ConnectionCallback.class))).thenAnswer(inv -> {
            ConnectionCallback<?> cb = inv.getArgument(0);
            return cb.doInConnection(conn);
        });
    }

    @AfterEach
    void tearDown() {
        dynamicDataSourceMock.close();
    }

    private void stubDataSource(String dbType) {
        DataSource ds = new DataSource();
        ds.setId(1L);
        ds.setDbType(dbType);
        ds.setHost("127.0.0.1");
        ds.setPort(3306);
        ds.setPassword("enc");
        when(dataSourceMapper.selectById(1L)).thenReturn(ds);
    }

    private CreateDatabaseResultVO create(String name) {
        CreateDatabaseDTO dto = new CreateDatabaseDTO();
        dto.setDataSourceId(1L);
        dto.setDatabaseName(name);
        return service.createDatabase(dto);
    }

    private String onlyDdl() {
        assertEquals(1, executedDdl.size(), "应恰好执行一条 DDL，实际: " + executedDdl);
        return executedDdl.get(0);
    }

    // ── MySQL 家族 ──────────────────────────────────────────────────────────

    @Test
    void mysql_generatesBacktickQuotedDdlWithUtf8mb4() {
        stubDataSource("MYSQL");

        CreateDatabaseResultVO vo = create("shop_new");

        assertEquals(
                "CREATE DATABASE `shop_new` DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci",
                onlyDdl());
        assertEquals("已创建 MySQL 数据库: shop_new", vo.getMessage());
        assertNull(vo.getNewDataSource(), "远端建库不新增连接");
    }

    @Test
    void mysqlFamily_allAliasesTakeTheMysqlBranch() {
        for (String alias : List.of("MYSQL", "MARIADB", "OCEANBASE", "TIDB", "DORIS", "STARROCKS")) {
            executedDdl.clear();
            stubDataSource(alias);

            assertEquals("已创建 MySQL 数据库: d1", create("d1").getMessage(), alias);
            assertTrue(onlyDdl().startsWith("CREATE DATABASE `d1`"), alias + " → " + onlyDdl());
        }
    }

    @Test
    void dbType_isCaseInsensitive() {
        stubDataSource("mysql");
        assertEquals("已创建 MySQL 数据库: d1", create("d1").getMessage());
        assertTrue(onlyDdl().contains("`d1`"));
    }

    @Test
    void databaseName_isTrimmedBeforeQuoting() {
        stubDataSource("MYSQL");
        create("  padded  ");
        assertTrue(onlyDdl().startsWith("CREATE DATABASE `padded`"), onlyDdl());
    }

    // ── PostgreSQL 家族 ────────────────────────────────────────────────────

    @Test
    void postgres_generatesDoubleQuotedDdl() {
        stubDataSource("POSTGRESQL");

        CreateDatabaseResultVO vo = create("analytics");

        assertEquals("CREATE DATABASE \"analytics\"", onlyDdl());
        assertEquals("已创建 PostgreSQL 数据库: analytics", vo.getMessage());
    }

    @Test
    void postgres_doublesEmbeddedDoubleQuoteSoIdentifierStaysClosed() {
        stubDataSource("POSTGRESQL");

        create("we\"ird");

        // 纵深防御：CreateDatabaseDTO 的 @Pattern 已经在 Controller 层挡掉引号，
        // 这里锁的是"万一有人绕过 DTO 直调 service"时标识符仍然闭合，别把后半段变成裸 SQL。
        assertEquals("CREATE DATABASE \"we\"\"ird\"", onlyDdl());
    }

    @Test
    void postgresFamily_allAliasesTakeThePostgresBranch() {
        for (String alias : List.of("POSTGRESQL", "OPENGAUSS", "GAUSSDB", "KINGBASE",
                "KINGBASE_ES", "SUNDB", "COCKROACHDB", "REDSHIFT")) {
            executedDdl.clear();
            stubDataSource(alias);

            assertEquals("已创建 PostgreSQL 数据库: d1", create("d1").getMessage(), alias);
            assertEquals("CREATE DATABASE \"d1\"", onlyDdl(), alias);
        }
    }

    @Test
    void postgres_reservedSystemNamesAreRejectedBeforeAnyConnection() {
        for (String reserved : List.of("postgres", "template0", "template1", "TEMPLATE1", "Postgres")) {
            stubDataSource("POSTGRESQL");

            BusinessException ex = assertThrows(BusinessException.class, () -> create(reserved), reserved);

            assertEquals("该名称为 PostgreSQL 系统保留库名", ex.getMessage(), reserved);
            assertTrue(executedDdl.isEmpty(), reserved + " 不应发出 DDL");
            dynamicDataSourceMock.verify(() -> DynamicDataSource.getJdbcTemplate(any()), never());
        }
    }

    @Test
    void postgres_reservedNameCheckOnlyAppliesToPostgresBranch() {
        stubDataSource("MYSQL");

        // MySQL 里 "postgres" 是个普通库名，不该被 PG 的保留名规则拦下
        assertEquals("已创建 MySQL 数据库: postgres", create("postgres").getMessage());
        assertTrue(onlyDdl().contains("`postgres`"));
    }

    // ── SQL Server ─────────────────────────────────────────────────────────

    @Test
    void sqlServer_generatesBracketQuotedDdl() {
        stubDataSource("SQLSERVER");

        CreateDatabaseResultVO vo = create("Reporting");

        assertEquals("CREATE DATABASE [Reporting]", onlyDdl());
        assertEquals("已创建 SQL Server 数据库: Reporting", vo.getMessage());
    }

    @Test
    void sqlServer_doublesClosingBracket() {
        stubDataSource("SQLSERVER");

        create("we]ird");

        // 同上：DTO @Pattern 已挡，这里只锁 service 自身的转义不退化
        assertEquals("CREATE DATABASE [we]]ird]", onlyDdl());
    }

    // ── Oracle：明确不支持 ─────────────────────────────────────────────────

    @Test
    void oracle_isRejectedWithGuidanceAndNeverOpensConnection() {
        for (String alias : List.of("ORACLE", "OCEANBASE_ORACLE", "oracle")) {
            stubDataSource(alias);

            BusinessException ex = assertThrows(BusinessException.class, () -> create("newdb"), alias);

            assertEquals("Oracle 语法体系需在库端创建表空间/用户，当前版本不提供向导",
                    ex.getMessage(), alias);
            assertTrue(executedDdl.isEmpty(), alias);
        }
        dynamicDataSourceMock.verify(() -> DynamicDataSource.getJdbcTemplate(any()), never());
    }

    // ── 其他拒绝路径 ───────────────────────────────────────────────────────

    @Test
    void unsupportedDbType_reportsNormalizedTypeInMessage() {
        stubDataSource("clickhouse");

        BusinessException ex = assertThrows(BusinessException.class, () -> create("d1"));

        assertEquals("不支持的数据库类型: CLICKHOUSE", ex.getMessage());
        assertTrue(executedDdl.isEmpty());
    }

    @Test
    void nonRelationalDbType_isRejectedBeforeReachingDdl() {
        // MONGODB 走不到 switch 的关系型分支，会在 default 上被拦
        stubDataSource("MONGODB");

        assertThrows(BusinessException.class, () -> create("d1"));
        assertTrue(executedDdl.isEmpty());
    }

    @Test
    void missingDataSource_isRejectedBeforeNameValidation() {
        when(dataSourceMapper.selectById(1L)).thenReturn(null);

        BusinessException ex = assertThrows(BusinessException.class, () -> create("d1"));

        assertEquals("数据源不存在", ex.getMessage());
    }

    @Test
    void blankName_isRejected() {
        stubDataSource("MYSQL");

        BusinessException ex = assertThrows(BusinessException.class, () -> create("   "));

        assertEquals("库名无效", ex.getMessage());
        assertTrue(executedDdl.isEmpty());
    }

    @Test
    void nameThatIsOnlyDbSuffix_isRejectedAfterStrippingSuffix() {
        stubDataSource("MYSQL");

        // ".db" 被剥掉后剩空串，必须拒绝而不是生成 CREATE DATABASE ``
        BusinessException ex = assertThrows(BusinessException.class, () -> create(".db"));

        assertEquals("库名无效", ex.getMessage());
        assertTrue(executedDdl.isEmpty());
    }

    @Test
    void dbSuffixIsStrippedEvenForServerDialects() {
        stubDataSource("MYSQL");

        create("legacy.db");

        assertTrue(onlyDdl().startsWith("CREATE DATABASE `legacy`"), onlyDdl());
    }

    // ── SQLite / DuckDB：本地文件库 ─────────────────────────────────────────
    //
    // createFileDatabase 用真 DriverManager 和真文件系统，路径取自 user.home。
    // 这里把 user.home 顶到 @TempDir，既能真建出 SQLite 文件，又不污染开发机的
    // ~/.magic-sql-ai/files。DuckDB 驱动不在 classpath（走驱动中心下载），
    // 只能验到"路由到 .duckdb 后缀"这一步。

    @Test
    void sqlite_createsRealFileAndRegistersNewDataSource(@TempDir Path home) {
        String prevHome = System.getProperty("user.home");
        System.setProperty("user.home", home.toString());
        try {
            stubDataSource("SQLITE");
            when(dataSourceMapper.selectCount(any())).thenReturn(0L);
            when(dataSourceMapper.insert(any(DataSource.class))).thenAnswer(inv -> {
                inv.getArgument(0, DataSource.class).setId(99L);
                return 1;
            });
            when(dataSourceMapper.selectById(99L)).thenAnswer(inv -> {
                DataSource saved = new DataSource();
                saved.setId(99L);
                saved.setName("localnotes (SQLITE)");
                saved.setDbType("SQLITE");
                saved.setDriverClass("org.sqlite.JDBC");
                return saved;
            });

            CreateDatabaseResultVO vo = create("localnotes");

            Path expected = home.resolve(".magic-sql-ai").resolve("files").resolve("localnotes.db");
            assertTrue(Files.exists(expected), "应真的落出 SQLite 文件: " + expected);
            assertTrue(vo.getMessage().startsWith("已创建 SQLITE 文件并添加连接: "), vo.getMessage());
            // 文件库不发 CREATE DATABASE，靠建文件本身完成
            assertTrue(executedDdl.isEmpty(), "文件库不应发 DDL");

            // 新连接要回传给前端，否则用户建完看不到这个库
            assertNotNull(vo.getNewDataSource());
            assertEquals(99L, vo.getNewDataSource().getId());

            var saved = org.mockito.ArgumentCaptor.forClass(DataSource.class);
            verify(dataSourceMapper).insert(saved.capture());
            assertEquals("SQLITE", saved.getValue().getDbType());
            assertEquals("org.sqlite.JDBC", saved.getValue().getDriverClass());
            assertEquals("localnotes (SQLITE)", saved.getValue().getName());
            assertTrue(saved.getValue().getUrl().startsWith("jdbc:sqlite:"), saved.getValue().getUrl());
            // URL 里的路径分隔符统一成 /，避免 Windows 反斜杠被当转义
            assertFalse(saved.getValue().getUrl().contains("\\"), saved.getValue().getUrl());
        } finally {
            System.setProperty("user.home", prevHome);
        }
    }

    @Test
    void sqlite_dbSuffixInInputIsNotDoubled(@TempDir Path home) {
        String prevHome = System.getProperty("user.home");
        System.setProperty("user.home", home.toString());
        try {
            stubDataSource("SQLITE");
            when(dataSourceMapper.selectCount(any())).thenReturn(0L);
            when(dataSourceMapper.insert(any(DataSource.class))).thenReturn(1);

            create("notes.db");

            // 用户输入带后缀时不能变成 notes.db.db
            assertTrue(Files.exists(home.resolve(".magic-sql-ai").resolve("files").resolve("notes.db")));
            assertFalse(Files.exists(home.resolve(".magic-sql-ai").resolve("files").resolve("notes.db.db")));
        } finally {
            System.setProperty("user.home", prevHome);
        }
    }

    @Test
    void sqlite_existingFileIsRefusedInsteadOfOverwritten(@TempDir Path home) throws Exception {
        String prevHome = System.getProperty("user.home");
        System.setProperty("user.home", home.toString());
        try {
            Path dir = Files.createDirectories(home.resolve(".magic-sql-ai").resolve("files"));
            Path existing = Files.writeString(dir.resolve("taken.db"), "precious data");
            stubDataSource("SQLITE");

            BusinessException ex = assertThrows(BusinessException.class, () -> create("taken"));

            assertTrue(ex.getMessage().startsWith("该文件已存在: "), ex.getMessage());
            assertEquals("precious data", Files.readString(existing), "已存在的库不能被覆盖");
            verify(dataSourceMapper, never()).insert(any(DataSource.class));
        } finally {
            System.setProperty("user.home", prevHome);
        }
    }

    @Test
    void sqlite_duplicateDisplayNameGetsNumericSuffix(@TempDir Path home) {
        String prevHome = System.getProperty("user.home");
        System.setProperty("user.home", home.toString());
        try {
            stubDataSource("SQLITE");
            // 第一次查到同名，第二次不重名 → 应退让为 dup_1 (SQLITE)
            when(dataSourceMapper.selectCount(any())).thenReturn(1L, 0L);
            when(dataSourceMapper.insert(any(DataSource.class))).thenReturn(1);

            create("dup");

            var saved = org.mockito.ArgumentCaptor.forClass(DataSource.class);
            verify(dataSourceMapper).insert(saved.capture());
            assertEquals("dup_1 (SQLITE)", saved.getValue().getName());
        } finally {
            System.setProperty("user.home", prevHome);
        }
    }

    @Test
    void duckdb_routesToDuckdbSuffixAndDriver(@TempDir Path home) {
        String prevHome = System.getProperty("user.home");
        System.setProperty("user.home", home.toString());
        try {
            stubDataSource("DUCKDB");

            // DuckDB 驱动不在 classpath，getConnection 必然失败并被包成 BusinessException；
            // 但报错里的 URL 足以证明分支用的是 .duckdb 而不是 .db
            BusinessException ex = assertThrows(BusinessException.class, () -> create("warehouse"));

            assertTrue(ex.getMessage().startsWith("创建文件数据库失败: "), ex.getMessage());
            assertTrue(ex.getMessage().contains("jdbc:duckdb:"), ex.getMessage());
            assertTrue(ex.getMessage().contains("warehouse.duckdb"), ex.getMessage());
            verify(dataSourceMapper, never()).insert(any(DataSource.class));
        } finally {
            System.setProperty("user.home", prevHome);
        }
    }

    // ── DDL 失败包装 ───────────────────────────────────────────────────────

    @Test
    void ddlFailure_isWrappedWithUnderlyingMessage() throws Exception {
        stubDataSource("MYSQL");
        Connection conn = mock(Connection.class);
        Statement stmt = mock(Statement.class);
        when(conn.getAutoCommit()).thenReturn(false);
        when(conn.createStatement()).thenReturn(stmt);
        when(stmt.executeUpdate(anyString()))
                .thenThrow(new SQLException("database exists"));
        when(jt.execute(any(ConnectionCallback.class))).thenAnswer(inv -> {
            ConnectionCallback<?> cb = inv.getArgument(0);
            return cb.doInConnection(conn);
        });

        BusinessException ex = assertThrows(BusinessException.class, () -> create("dup"));

        assertTrue(ex.getMessage().startsWith("创建失败: "), ex.getMessage());
        assertTrue(ex.getMessage().contains("database exists"), ex.getMessage());
    }

    @Test
    void connectionFailure_isWrappedAsConnectionError() {
        stubDataSource("MYSQL");
        dynamicDataSourceMock.when(() -> DynamicDataSource.getJdbcTemplate(any()))
                .thenThrow(new SQLException("host unreachable"));

        BusinessException ex = assertThrows(BusinessException.class, () -> create("d1"));

        assertEquals("获取连接失败: host unreachable", ex.getMessage());
    }

    @Test
    void ddlRunsWithAutocommitOnAndRestoresPreviousSetting() throws Exception {
        stubDataSource("MYSQL");
        Connection conn = mock(Connection.class);
        Statement stmt = mock(Statement.class);
        when(conn.getAutoCommit()).thenReturn(false);
        when(conn.createStatement()).thenReturn(stmt);
        when(jt.execute(any(ConnectionCallback.class))).thenAnswer(inv -> {
            ConnectionCallback<?> cb = inv.getArgument(0);
            return cb.doInConnection(conn);
        });

        create("d1");

        // CREATE DATABASE 在多数方言里不能在事务里跑，必须先开 autocommit，跑完再还原
        var order = inOrder(conn, stmt);
        order.verify(conn).setAutoCommit(true);
        order.verify(stmt).executeUpdate(anyString());
        order.verify(conn).setAutoCommit(false);
    }

    @Test
    void password_isDecryptedBeforeOpeningConnection() {
        stubDataSource("MYSQL");

        create("d1");

        verify(passwordCrypto).decryptIfPresent("enc");
        dynamicDataSourceMock.verify(() -> DynamicDataSource.getJdbcTemplate(argThat(
                (DataSource cfg) -> "pw".equals(cfg.getPassword()))));
    }
}
