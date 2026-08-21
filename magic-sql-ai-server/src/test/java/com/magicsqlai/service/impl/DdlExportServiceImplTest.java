package com.magicsqlai.service.impl;

import com.magicsqlai.common.BusinessException;
import com.magicsqlai.vo.TableVO;
import org.junit.jupiter.api.Test;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.core.RowMapper;

import java.lang.reflect.InvocationTargetException;
import java.lang.reflect.Method;
import java.util.List;
import java.util.Map;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertInstanceOf;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.argThat;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;

class DdlExportServiceImplTest {

    private final DdlExportServiceImpl service = new DdlExportServiceImpl(null, null, null);

    @Test
    void mysqlTableDdlUsesShowCreateAndPreservesPartitionClause() throws Exception {
        JdbcTemplate jdbc = mock(JdbcTemplate.class);
        String nativeDdl = "CREATE TABLE `orders` (\n"
                + "  `created_at` date NOT NULL\n"
                + ") ENGINE=InnoDB PARTITION BY RANGE COLUMNS (`created_at`) ("
                + "PARTITION p2026 VALUES LESS THAN ('2027-01-01'))";
        when(jdbc.query(eq("SHOW CREATE TABLE `sales`.`orders`"), any(RowMapper.class)))
                .thenReturn(List.of(nativeDdl));

        String ddl = invokeShowCreateTableDdl(jdbc, "sales", null, "orders", "MYSQL");

        assertEquals(nativeDdl + ";\n", ddl);
        assertTrue(ddl.contains("PARTITION BY RANGE COLUMNS"));
    }

    @Test
    void mysqlTableDdlEscapesQualifiedIdentifiers() throws Exception {
        JdbcTemplate jdbc = mock(JdbcTemplate.class);
        when(jdbc.query(eq("SHOW CREATE TABLE `sales``db`.`order``items`"), any(RowMapper.class)))
                .thenReturn(List.of("CREATE TABLE `order``items` (`id` bigint)"));

        String ddl = invokeShowCreateTableDdl(jdbc, "sales`db", null, "order`items", "MYSQL");

        assertEquals("CREATE TABLE `order``items` (`id` bigint);\n", ddl);
    }

    @Test
    void sqlServerObjectDdlReturnsModuleDefinitionWithBatchSeparator() throws Exception {
        JdbcTemplate jdbc = mock(JdbcTemplate.class);
        when(jdbc.queryForObject(
                argThat(sql -> sql.contains("[Sales DB].sys.sql_modules")
                        && sql.contains("o.type IN ('P', 'PC')")),
                eq(String.class),
                eq("dbo"),
                eq("usp_sync")))
                .thenReturn("CREATE PROCEDURE [dbo].[usp_sync]\nAS\nSELECT 1");

        String ddl = invokeSqlServerGetObjectDdl(jdbc, "Sales DB", null, "procedure", "usp_sync");

        assertEquals("CREATE PROCEDURE [dbo].[usp_sync]\nAS\nSELECT 1\nGO\n", ddl);
    }

    @Test
    void sqlServerObjectDdlUsesQualifiedObjectSchema() throws Exception {
        JdbcTemplate jdbc = mock(JdbcTemplate.class);
        when(jdbc.queryForObject(
                argThat(sql -> sql.contains("sys.sql_modules")
                        && sql.contains("o.type IN ('FN', 'IF', 'TF', 'FS', 'FT')")),
                eq(String.class),
                eq("sales"),
                eq("fn_total")))
                .thenReturn("CREATE FUNCTION [sales].[fn_total]() RETURNS INT AS BEGIN RETURN 1 END");

        String ddl = invokeSqlServerGetObjectDdl(jdbc, null, "dbo", "function", "[sales].[fn_total]");

        assertEquals("CREATE FUNCTION [sales].[fn_total]() RETURNS INT AS BEGIN RETURN 1 END\nGO\n", ddl);
    }

    @Test
    void sqlServerObjectDdlRejectsUnsupportedObjectKind() throws Exception {
        InvocationTargetException ex = assertThrows(InvocationTargetException.class,
                () -> invokeSqlServerGetObjectDdl(mock(JdbcTemplate.class), null, null, "sequence", "seq_order"));

        assertInstanceOf(BusinessException.class, ex.getCause());
        assertTrue(ex.getCause().getMessage().contains("Unsupported SQL Server object type"));
    }

    @Test
    void informationSchemaViewDefinitionIsWrappedAsCreateView() throws Exception {
        JdbcTemplate jdbc = mock(JdbcTemplate.class);
        when(jdbc.queryForObject(
                eq("SELECT VIEW_DEFINITION FROM INFORMATION_SCHEMA.VIEWS WHERE TABLE_CATALOG = ? AND TABLE_SCHEMA = ? AND TABLE_NAME = ?"),
                eq(String.class),
                eq("CATALOG1"),
                eq("APP"),
                eq("v_sales")))
                .thenReturn("SELECT id, amount FROM sales");

        String ddl = invokeInformationSchemaGetObjectDdl(jdbc, "CATALOG1", "APP", "view", "v_sales", "H2");

        assertEquals("CREATE VIEW \"APP\".\"v_sales\" AS\nSELECT id, amount FROM sales;\n", ddl);
    }

    @Test
    void db2CatalogReturnsRoutineDefinition() throws Exception {
        JdbcTemplate jdbc = mock(JdbcTemplate.class);
        when(jdbc.queryForObject(
                eq("SELECT TEXT FROM SYSCAT.ROUTINES WHERE ROUTINESCHEMA = ? AND ROUTINENAME = ? AND ROUTINETYPE = 'P'"),
                eq(String.class),
                eq("APP"),
                eq("P_SYNC")))
                .thenReturn("CREATE PROCEDURE APP.P_SYNC() LANGUAGE SQL BEGIN END");

        String ddl = invokeDb2CatalogGetObjectDdl(jdbc, null, "app", "procedure", "p_sync", "DB2");

        assertEquals("CREATE PROCEDURE APP.P_SYNC() LANGUAGE SQL BEGIN END;\n", ddl);
    }

    @Test
    void noSqlObjectDdlReturnsNotApplicableComment() throws Exception {
        String ddl = invokeGenerateObjectDdl(null, null, null, "view", "topic_orders", "KAFKA");

        assertEquals("-- KAFKA does not expose SQL object DDL export\n", ddl);
    }

    @Test
    void postgresTableDdlSkipsPrimaryKeyBackingIndexButKeepsExplicitUniqueIndex() throws Exception {
        TableVO table = new TableVO();
        table.setTableName("events");

        TableVO.ColumnVO id = new TableVO.ColumnVO();
        id.setColumnName("id");
        id.setDataType("int8");
        id.setNullable(false);
        id.setPrimaryKey(true);
        table.setColumns(List.of(id));

        TableVO.IndexVO primaryIndex = new TableVO.IndexVO();
        primaryIndex.setIndexName("events_pkey");
        primaryIndex.setUnique(true);
        primaryIndex.setPrimaryKey(true);
        primaryIndex.setColumnNames(List.of("id"));

        TableVO.IndexVO explicitUniqueIndex = new TableVO.IndexVO();
        explicitUniqueIndex.setIndexName("uq_events_id_copy");
        explicitUniqueIndex.setUnique(true);
        explicitUniqueIndex.setPrimaryKey(false);
        explicitUniqueIndex.setColumnNames(List.of("id"));
        table.setIndices(List.of(primaryIndex, explicitUniqueIndex));
        table.setForeignKeys(List.of());

        String ddl = invokeGenerateTableDdl(table, "POSTGRESQL", true, true);

        assertTrue(ddl.contains("PRIMARY KEY (\"id\")"));
        assertTrue(!ddl.contains("CREATE UNIQUE INDEX \"events_pkey\""));
        assertTrue(ddl.contains("CREATE UNIQUE INDEX \"uq_events_id_copy\" ON \"events\" (\"id\")"));
    }

    @Test
    void mysqlDatabaseTriggerExportListsAndEmitsExecutableDdl() {
        JdbcTemplate jdbc = mock(JdbcTemplate.class);
        when(jdbc.queryForList(
                eq("SELECT TRIGGER_NAME FROM INFORMATION_SCHEMA.TRIGGERS WHERE TRIGGER_SCHEMA = ? ORDER BY TRIGGER_NAME"),
                eq(String.class),
                eq("sales")))
                .thenReturn(List.of("trg_orders_audit"));
        when(jdbc.queryForObject(
                eq("SHOW CREATE TRIGGER `sales`.`trg_orders_audit`"),
                any(RowMapper.class)))
                .thenReturn("CREATE TRIGGER `trg_orders_audit` AFTER INSERT ON `orders` FOR EACH ROW SET @seen = 1");

        StringBuilder ddl = new StringBuilder();
        service.appendMysqlTriggersDdl(jdbc, "sales", ddl);

        assertEquals("-- Trigger: trg_orders_audit\n" +
                "CREATE TRIGGER `trg_orders_audit` AFTER INSERT ON `orders` FOR EACH ROW SET @seen = 1;\n\n",
                ddl.toString());
    }

    @Test
    void postgresDatabaseTriggerExportEmitsFunctionsBeforeTriggersAndDeduplicatesFunctions() {
        JdbcTemplate jdbc = mock(JdbcTemplate.class);
        String functionDdl = "CREATE OR REPLACE FUNCTION audit_fn() RETURNS trigger LANGUAGE plpgsql " +
                "AS $$ BEGIN RETURN NEW; END $$;";
        when(jdbc.queryForList(
                argThat(sql -> sql.contains("pg_get_functiondef(p.oid)")
                        && sql.contains("pg_get_triggerdef(t.oid, true)")
                        && sql.contains("n.nspname = ?")
                        && sql.contains("ORDER BY c.relname, t.tgname")),
                eq("audit")))
                .thenReturn(List.of(
                        Map.of(
                                "trigger_name", "trg_accounts_audit",
                                "table_name", "accounts",
                                "function_name", "audit_fn",
                                "function_ddl", functionDdl,
                                "trigger_ddl", "CREATE TRIGGER trg_accounts_audit AFTER INSERT ON audit.accounts FOR EACH ROW EXECUTE FUNCTION audit_fn()"),
                        Map.of(
                                "trigger_name", "trg_orders_audit",
                                "table_name", "orders",
                                "function_name", "audit_fn",
                                "function_ddl", functionDdl,
                                "trigger_ddl", "CREATE TRIGGER trg_orders_audit AFTER UPDATE ON audit.orders FOR EACH ROW EXECUTE FUNCTION audit_fn()")));

        StringBuilder ddl = new StringBuilder();
        service.appendPostgresTriggersDdl(jdbc, "audit", ddl);
        String result = ddl.toString();

        assertEquals(1, countOccurrences(result, "CREATE OR REPLACE FUNCTION audit_fn"));
        assertTrue(result.indexOf("CREATE OR REPLACE FUNCTION audit_fn") < result.indexOf("CREATE TRIGGER trg_accounts_audit"));
        assertTrue(result.contains("CREATE TRIGGER trg_accounts_audit AFTER INSERT ON audit.accounts FOR EACH ROW EXECUTE FUNCTION audit_fn();"));
        assertTrue(result.contains("CREATE TRIGGER trg_orders_audit AFTER UPDATE ON audit.orders FOR EACH ROW EXECUTE FUNCTION audit_fn();"));
    }

    @Test
    void postgresDatabaseTriggerExportUsesCurrentSchemaWhenSchemaIsBlank() {
        JdbcTemplate jdbc = mock(JdbcTemplate.class);
        when(jdbc.queryForList(argThat(sql -> sql.contains("n.nspname = current_schema()"))))
                .thenReturn(List.of());

        service.appendPostgresTriggersDdl(jdbc, " ", new StringBuilder());
    }

    private int countOccurrences(String text, String needle) {
        int count = 0;
        int offset = 0;
        while ((offset = text.indexOf(needle, offset)) >= 0) {
            count++;
            offset += needle.length();
        }
        return count;
    }

    private String invokeGenerateTableDdl(TableVO table, String dbType,
                                          boolean includeIndexes, boolean includeForeignKeys) throws Exception {
        Method method = DdlExportServiceImpl.class.getDeclaredMethod("generateTableDdl",
                TableVO.class, String.class, StringBuilder.class, boolean.class, boolean.class);
        method.setAccessible(true);
        StringBuilder ddl = new StringBuilder();
        method.invoke(service, table, dbType, ddl, includeIndexes, includeForeignKeys);
        return ddl.toString();
    }

    private String invokeShowCreateTableDdl(JdbcTemplate jdbc, String databaseName, String schemaName,
                                             String tableName, String dbType) throws Exception {
        Method method = DdlExportServiceImpl.class.getDeclaredMethod("showCreateTableDdl",
                JdbcTemplate.class, String.class, String.class, String.class, String.class);
        method.setAccessible(true);
        return (String) method.invoke(service, jdbc, databaseName, schemaName, tableName, dbType);
    }

    private String invokeSqlServerGetObjectDdl(JdbcTemplate jdbc, String databaseName, String schemaName,
                                              String objectKind, String objectName) throws Exception {
        Method method = DdlExportServiceImpl.class.getDeclaredMethod("sqlServerGetObjectDdl",
                JdbcTemplate.class, String.class, String.class, String.class, String.class);
        method.setAccessible(true);
        return (String) method.invoke(service, jdbc, databaseName, schemaName, objectKind, objectName);
    }

    private String invokeInformationSchemaGetObjectDdl(JdbcTemplate jdbc, String databaseName, String schemaName,
                                                       String objectKind, String objectName, String dbType) throws Exception {
        Method method = DdlExportServiceImpl.class.getDeclaredMethod("informationSchemaGetObjectDdl",
                JdbcTemplate.class, String.class, String.class, String.class, String.class, String.class);
        method.setAccessible(true);
        return (String) method.invoke(service, jdbc, databaseName, schemaName, objectKind, objectName, dbType);
    }

    private String invokeDb2CatalogGetObjectDdl(JdbcTemplate jdbc, String databaseName, String schemaName,
                                                String objectKind, String objectName, String dbType) throws Exception {
        Method method = DdlExportServiceImpl.class.getDeclaredMethod("db2CatalogGetObjectDdl",
                JdbcTemplate.class, String.class, String.class, String.class, String.class, String.class);
        method.setAccessible(true);
        return (String) method.invoke(service, jdbc, databaseName, schemaName, objectKind, objectName, dbType);
    }

    private String invokeGenerateObjectDdl(Long dataSourceId, String databaseName, String schemaName,
                                           String objectKind, String objectName, String dbType) throws Exception {
        Method method = DdlExportServiceImpl.class.getDeclaredMethod("generateObjectDdl",
                Long.class, String.class, String.class, String.class, String.class, String.class);
        method.setAccessible(true);
        return (String) method.invoke(service, dataSourceId, databaseName, schemaName, objectKind, objectName, dbType);
    }

    // rule 0=CASCADE, 1=RESTRICT, 2=SET NULL, 默认 NO ACTION

    @Test
    void appendFkActions_mysql_emitsBothClauses() {
        StringBuilder sb = new StringBuilder();
        service.appendFkActions(sb, "MYSQL", 0, 2); // CASCADE / SET NULL
        assertEquals(" ON UPDATE CASCADE ON DELETE SET NULL", sb.toString());
    }

    @Test
    void appendFkActions_oracle_omitsOnUpdate_andSkipsNoActionDelete() {
        StringBuilder sb = new StringBuilder();
        // Oracle 不支持 ON UPDATE;ON DELETE NO ACTION 是隐式默认,应整体省略
        service.appendFkActions(sb, "ORACLE", 0, 3);
        assertEquals("", sb.toString());
    }

    @Test
    void appendFkActions_oracle_emitsOnlySupportedDeleteActions() {
        StringBuilder cascade = new StringBuilder();
        service.appendFkActions(cascade, "ORACLE", 0, 0); // ON DELETE CASCADE
        assertEquals(" ON DELETE CASCADE", cascade.toString());

        StringBuilder setNull = new StringBuilder();
        service.appendFkActions(setNull, "ORACLE", 2, 2); // ON DELETE SET NULL
        assertEquals(" ON DELETE SET NULL", setNull.toString());

        StringBuilder restrict = new StringBuilder();
        service.appendFkActions(restrict, "ORACLE", 0, 1); // RESTRICT → 省略
        assertEquals("", restrict.toString());
    }

    @Test
    void appendFkActions_db2_omitsOnUpdate() {
        StringBuilder sb = new StringBuilder();
        service.appendFkActions(sb, "DB2", 0, 0);
        assertEquals(" ON DELETE CASCADE", sb.toString());
    }

    @Test
    void pgSchemaExpr_usesGivenSchema_elseCurrentSchema() {
        assertEquals("current_schema()", service.pgSchemaExpr(null));
        assertEquals("current_schema()", service.pgSchemaExpr("  "));
        assertEquals("'sales'", service.pgSchemaExpr("sales"));
        // 单引号转义,防注入/语法错误
        assertEquals("'a''b'", service.pgSchemaExpr("a'b"));
    }
}
