package com.magicsqlai.service.impl;

import com.magicsqlai.common.BusinessException;
import com.magicsqlai.config.DynamicDataSource;
import com.magicsqlai.dto.RenameObjectDTO;
import com.magicsqlai.entity.DataSource;
import com.magicsqlai.mapper.DataSourceMapper;
import com.magicsqlai.service.DataSourcePasswordCrypto;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.mockito.MockedStatic;
import org.springframework.jdbc.core.ConnectionCallback;
import org.springframework.jdbc.core.JdbcTemplate;

import java.sql.Connection;
import java.sql.Statement;
import java.util.ArrayList;
import java.util.List;

import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.Mockito.*;

/**
 * MetadataServiceImpl.renameObject / buildRenameSql 的方言分支单测（此前零覆盖）。
 *
 * 沿用 MetadataServiceCreateDatabaseTest 的缝：纯 Mockito new MetadataServiceImpl(2 参构造)，
 * mockStatic(DynamicDataSource) 换假连接，真跑 ConnectionCallback 捕获 st.executeUpdate(sql) 实参，
 * 从而锁定每个方言分支发出的重命名语句文本（语法、schema/库名限定、标识符引用与转义）。
 */
class MetadataServiceRenameSqlTest {

    private DataSourceMapper dataSourceMapper;
    private DataSourcePasswordCrypto passwordCrypto;
    private MetadataServiceImpl service;
    private JdbcTemplate jt;
    private MockedStatic<DynamicDataSource> dynamicDataSourceMock;

    /** renameObject 实际执行到的 SQL。 */
    private final List<String> executedSql = new ArrayList<>();

    @BeforeEach
    void setUp() throws Exception {
        dataSourceMapper = mock(DataSourceMapper.class);
        passwordCrypto = mock(DataSourcePasswordCrypto.class);
        jt = mock(JdbcTemplate.class);
        service = new MetadataServiceImpl(dataSourceMapper, passwordCrypto);
        when(passwordCrypto.decryptIfPresent(any())).thenReturn("pw");

        dynamicDataSourceMock = mockStatic(DynamicDataSource.class);
        dynamicDataSourceMock.when(() -> DynamicDataSource.getJdbcTemplate(any())).thenReturn(jt);

        Connection conn = mock(Connection.class);
        Statement stmt = mock(Statement.class);
        when(conn.getAutoCommit()).thenReturn(false);
        when(conn.createStatement()).thenReturn(stmt);
        when(stmt.executeUpdate(anyString())).thenAnswer(inv -> {
            executedSql.add(inv.getArgument(0));
            return 0;
        });
        when(jt.execute(any(ConnectionCallback.class))).thenAnswer(inv -> {
            ConnectionCallback<?> cb = inv.getArgument(0);
            return cb.doInConnection(conn);
        });
    }

    @AfterEach
    void tearDown() throws Exception {
        dynamicDataSourceMock.close();
    }

    private void stubDataSource(String dbType) {
        DataSource ds = new DataSource();
        ds.setId(1L);
        ds.setDbType(dbType);
        ds.setPassword("enc");
        when(dataSourceMapper.selectById(1L)).thenReturn(ds);
    }

    private void rename(String dbType, String databaseName, String schemaName,
                        String oldName, String newName, String objectType) throws Exception {
        stubDataSource(dbType);
        RenameObjectDTO dto = new RenameObjectDTO();
        dto.setDataSourceId(1L);
        dto.setDatabaseName(databaseName);
        dto.setSchemaName(schemaName);
        dto.setObjectType(objectType);
        dto.setOldName(oldName);
        dto.setNewName(newName);
        service.renameObject(dto);
    }

    private String onlySql() throws Exception {
        assertEquals(1, executedSql.size(), "应恰好执行一条 SQL，实际: " + executedSql);
        return executedSql.get(0);
    }

    // ── MySQL 家族：RENAME TABLE ─────────────────────────────────────────────

    @Test
    void mysql_generatesRenameTableWithDatabaseQualifier() throws Exception {
        rename("MYSQL", "shop", null, "orders", "orders_bak", "table");

        assertEquals("RENAME TABLE `shop`.`orders` TO `shop`.`orders_bak`", onlySql());
    }

    @Test
    void mysql_fallsBackToSchemaNameWhenDatabaseNameNull() throws Exception {
        rename("MYSQL", null, "s1", "t", "t2", "table");

        assertEquals("RENAME TABLE `s1`.`t` TO `s1`.`t2`", onlySql());
    }

    @Test
    void mysqlFamily_aliasesTakeTheMysqlBranch() throws Exception {
        for (String alias : List.of("MARIADB", "OCEANBASE", "TIDB", "DORIS", "STARROCKS")) {
            executedSql.clear();
            rename(alias, "db1", null, "a", "b", "table");
            assertEquals("RENAME TABLE `db1`.`a` TO `db1`.`b`", onlySql(), alias);
        }
    }

    @Test
    void mysql_doublesEmbeddedBacktick() throws Exception {
        // DTO @Pattern 已在 Controller 层挡掉反引号，这里锁 service 自身的纵深防御不退化
        rename("MYSQL", "shop", null, "a`b", "c`d", "table");

        assertEquals("RENAME TABLE `shop`.`a``b` TO `shop`.`c``d`", onlySql());
    }

    // ── PostgreSQL 家族：ALTER TABLE ... RENAME TO ───────────────────────────

    @Test
    void postgres_generatesAlterTableRenameToWithSchemaQualifier() throws Exception {
        rename("POSTGRESQL", null, "public", "orders", "orders_bak", "table");

        assertEquals("ALTER TABLE \"public\".\"orders\" RENAME TO \"orders_bak\"", onlySql());
    }

    @Test
    void postgres_view_generatesAlterViewRenameTo() throws Exception {
        rename("POSTGRESQL", null, "public", "v_orders", "v_orders_bak", "view");

        assertEquals("ALTER VIEW \"public\".\"v_orders\" RENAME TO \"v_orders_bak\"", onlySql());
    }

    @Test
    void postgres_objectTypeIsCaseInsensitive() throws Exception {
        rename("POSTGRESQL", null, "public", "v1", "v2", "VIEW");

        assertEquals("ALTER VIEW \"public\".\"v1\" RENAME TO \"v2\"", onlySql());
    }

    @Test
    void postgres_fallsBackToDatabaseNameWhenSchemaNameNull() throws Exception {
        rename("POSTGRESQL", "analytics", null, "t", "t2", "table");

        assertEquals("ALTER TABLE \"analytics\".\"t\" RENAME TO \"t2\"", onlySql());
    }

    @Test
    void postgresFamily_aliasesTakeThePostgresBranch() throws Exception {
        for (String alias : List.of("OPENGAUSS", "GAUSSDB", "KINGBASE", "H2")) {
            executedSql.clear();
            rename(alias, null, "public", "a", "b", "table");
            assertEquals("ALTER TABLE \"public\".\"a\" RENAME TO \"b\"", onlySql(), alias);
        }
    }

    @Test
    void postgres_doublesEmbeddedDoubleQuote() throws Exception {
        rename("POSTGRESQL", null, "public", "a\"b", "c\"d", "table");

        assertEquals("ALTER TABLE \"public\".\"a\"\"b\" RENAME TO \"c\"\"d\"", onlySql());
    }

    // ── SQL Server：sp_rename ────────────────────────────────────────────────

    @Test
    void sqlServer_generatesSpRenameWithDefaultDboSchema() throws Exception {
        rename("SQLSERVER", null, null, "orders", "orders_bak", "table");

        assertEquals("EXEC sp_rename '[dbo].orders', 'orders_bak'", onlySql());
    }

    @Test
    void sqlServer_usesGivenSchemaBracketQuoted() throws Exception {
        rename("SQLSERVER", null, "sales", "orders", "orders_bak", "table");

        assertEquals("EXEC sp_rename '[sales].orders', 'orders_bak'", onlySql());
    }

    @Test
    void sqlServer_doublesSingleQuotesInNames() throws Exception {
        // sp_rename 参数是字符串字面量而非标识符，旧/新名只按 ' → '' 转义
        rename("SQLSERVER", null, null, "o't", "n't", "table");

        assertEquals("EXEC sp_rename '[dbo].o''t', 'n''t'", onlySql());
    }

    // ── Oracle / DM：schema 缺省走裸 RENAME，带 schema 走 ALTER TABLE ────────

    @Test
    void oracle_generatesRenameTo() throws Exception {
        rename("ORACLE", null, null, "orders", "orders_bak", "table");

        assertEquals("RENAME \"orders\" TO \"orders_bak\"", onlySql());
    }

    @Test
    void oracle_usesSchemaQualifiedName() throws Exception {
        // Oracle 的 RENAME 语法不支持 schema 限定名（ORA-03001，2026-09-08 XE 实测）；
        // 带 schemaName 时必须生成 ALTER TABLE schema.old RENAME TO new 才能跨 schema 生效。
        rename("ORACLE", null, "hr", "orders", "orders_bak", "table");

        assertEquals("ALTER TABLE \"hr\".\"orders\" RENAME TO \"orders_bak\"", onlySql());
    }

    @Test
    void oracle_ignoresDatabaseNameAsSchema() throws Exception {
        // databaseName 是 service/SID（如 XE）不是用户名，不能拿它兜底当 schema，
        // 否则拼出 "XE"."t" 这类无效限定；缺 schemaName 时退回裸 RENAME。
        rename("ORACLE", "XE", null, "orders", "orders_bak", "table");

        assertEquals("RENAME \"orders\" TO \"orders_bak\"", onlySql());
    }

    @Test
    void oracle_viewRenameStaysBareRename() throws Exception {
        // 视图改名没有 ALTER 形式，带 schema 也只能裸 RENAME（作用登录用户默认 schema）
        rename("ORACLE", null, "hr", "orders", "orders_bak", "view");

        assertEquals("RENAME \"orders\" TO \"orders_bak\"", onlySql());
    }

    @Test
    void dm_takesTheOracleBranch() throws Exception {
        rename("DM", null, null, "t", "t2", "table");

        assertEquals("RENAME \"t\" TO \"t2\"", onlySql());
    }

    // ── SQLite ───────────────────────────────────────────────────────────────

    @Test
    void sqlite_generatesAlterTableRenameToWithoutSchema() throws Exception {
        rename("SQLITE", null, null, "orders", "orders_bak", "table");

        assertEquals("ALTER TABLE \"orders\" RENAME TO \"orders_bak\"", onlySql());
    }

    @Test
    void sqlite_viewRenameIsRejectedBeforeAnyConnection() throws Exception {
        stubDataSource("SQLITE");
        RenameObjectDTO dto = new RenameObjectDTO();
        dto.setDataSourceId(1L);
        dto.setObjectType("view");
        dto.setOldName("v1");
        dto.setNewName("v2");

        BusinessException ex = assertThrows(BusinessException.class, () -> service.renameObject(dto));

        assertEquals("SQLite 不支持重命名视图", ex.getMessage());
        assertTrue(executedSql.isEmpty(), "拒绝路径不应发出 SQL");
        dynamicDataSourceMock.verify(() -> DynamicDataSource.getJdbcTemplate(any()), never());
    }

    // ── 拒绝路径 ─────────────────────────────────────────────────────────────

    @Test
    void unsupportedDbType_throwsBusinessException() throws Exception {
        stubDataSource("CLICKHOUSE");
        RenameObjectDTO dto = new RenameObjectDTO();
        dto.setDataSourceId(1L);
        dto.setObjectType("table");
        dto.setOldName("t");
        dto.setNewName("t2");

        BusinessException ex = assertThrows(BusinessException.class, () -> service.renameObject(dto));

        assertEquals("不支持的数据库类型: CLICKHOUSE", ex.getMessage());
        assertTrue(executedSql.isEmpty());
    }

    @Test
    void nonExistentDataSource_throwsBusinessException() throws Exception {
        RenameObjectDTO dto = new RenameObjectDTO();
        dto.setDataSourceId(999999L);
        dto.setObjectType("table");
        dto.setOldName("t");
        dto.setNewName("t2");

        BusinessException ex = assertThrows(BusinessException.class, () -> service.renameObject(dto));

        assertEquals("数据源不存在", ex.getMessage());
        assertTrue(executedSql.isEmpty());
    }
}
