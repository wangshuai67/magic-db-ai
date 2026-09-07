package com.magicsqlai.service.impl;

import com.magicsqlai.common.BusinessException;
import com.magicsqlai.vo.TableVO;
import org.junit.jupiter.api.Test;
import org.springframework.jdbc.core.JdbcTemplate;

import java.lang.reflect.InvocationTargetException;
import java.lang.reflect.Method;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.argThat;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

class PostgresDdlExportServiceTest {

    private final DdlExportServiceImpl service = new DdlExportServiceImpl(null, null, null);

    @Test
    void tableDdlPreservesPostgresDefaultsChecksIndexesCommentsAndCrossSchemaForeignKeys() {
        TableVO table = new TableVO();
        table.setTableName("Order \"Items");
        table.setTableComment("O'Reilly orders");

        TableVO.ColumnVO id = column("id", "bigint", false,
                "nextval('order_id_seq'::regclass)", "identity");
        id.setPrimaryKey(true);
        TableVO.ColumnVO status = column("status", "text", false,
                "'pending'::text", "workflow's state");
        TableVO.ColumnVO createdAt = column("created_at", "timestamptz", true,
                "clock_timestamp()", null);
        TableVO.ColumnVO parentId = column("parent_id", "bigint", true, null, null);
        table.setColumns(List.of(id, status, createdAt, parentId));

        TableVO.CheckConstraintVO check = new TableVO.CheckConstraintVO();
        check.setConstraintName("ck status");
        check.setCheckClause("(status = ANY (ARRAY['pending'::text, 'paid'::text]))");
        table.setCheckConstraints(List.of(check));

        TableVO.IndexVO index = new TableVO.IndexVO();
        index.setIndexName("ix status");
        index.setUnique(false);
        index.setPrimaryKey(false);
        index.setRawDefinition("CREATE INDEX \"ix status\" ON \"Odd Schema\".\"Order \"\"Items\" " +
                "USING btree (lower(status)) INCLUDE (created_at) WHERE (status <> 'deleted'::text)");
        index.setExpression("lower(status)");
        index.setPredicate("(status <> 'deleted'::text)");
        index.setColumnNames(List.of());
        table.setIndices(List.of(index));

        TableVO.ForeignKeyVO foreignKey = new TableVO.ForeignKeyVO();
        foreignKey.setConstraintName("fk parent");
        foreignKey.setColumnName("parent_id");
        foreignKey.setReferencedSchemaName("Reference Schema");
        foreignKey.setReferencedTableName("Parent \"Rows");
        foreignKey.setReferencedColumnName("id");
        foreignKey.setUpdateRule(3);
        foreignKey.setDeleteRule(0);
        table.setForeignKeys(List.of(foreignKey));

        StringBuilder ddl = new StringBuilder();
        service.generateTableDdl(table, "Odd Schema", "POSTGRESQL", ddl, true, true);
        String result = ddl.toString();

        assertThat(result)
                .contains("CREATE TABLE \"Odd Schema\".\"Order \"\"Items\" (")
                .contains("\"id\" bigint NOT NULL DEFAULT nextval('order_id_seq'::regclass)")
                .contains("\"status\" text NOT NULL DEFAULT 'pending'::text")
                .contains("\"created_at\" timestamptz DEFAULT clock_timestamp()")
                .contains("CONSTRAINT \"ck status\" CHECK ((status = ANY (ARRAY['pending'::text, 'paid'::text])))")
                .contains("COMMENT ON TABLE \"Odd Schema\".\"Order \"\"Items\" IS 'O''Reilly orders';")
                .contains("COMMENT ON COLUMN \"Odd Schema\".\"Order \"\"Items\".\"status\" IS 'workflow''s state';")
                .contains("CREATE INDEX \"ix status\" ON \"Odd Schema\".\"Order \"\"Items\" " +
                        "USING btree (lower(status)) INCLUDE (created_at) WHERE (status <> 'deleted'::text);")
                .doesNotContain("CREATE INDEX \"Odd Schema\".\"ix status\"")
                .contains("ALTER TABLE \"Odd Schema\".\"Order \"\"Items\" ADD CONSTRAINT \"fk parent\" " +
                        "FOREIGN KEY (\"parent_id\") REFERENCES \"Reference Schema\".\"Parent \"\"Rows\" (\"id\") " +
                        "ON UPDATE NO ACTION ON DELETE CASCADE;")
                .doesNotContain("DEFAULT ''pending''::text")
                .doesNotContain("DEFAULT 'clock_timestamp()'")
                .doesNotContain("DEFAULT 'nextval(");
    }

    @Test
    void expressionIndexFallbackRetainsPredicateWhenRawDefinitionIsUnavailable() {
        TableVO.IndexVO index = new TableVO.IndexVO();
        index.setIndexName("ix lower");
        index.setUnique(true);
        index.setExpression("lower((status)::text)");
        index.setPredicate("(active = true)");

        assertThat(service.postgresIndexDdl(index, "audit", "orders", "POSTGRESQL"))
                .isEqualTo("CREATE UNIQUE INDEX \"ix lower\" ON \"audit\".\"orders\" " +
                        "(lower((status)::text)) WHERE (active = true);\n");
    }

    @Test
    void viewDdlUsesCatalogSchemaParameterizedLookupAndQualifiedDependencies() throws Exception {
        JdbcTemplate jdbc = mock(JdbcTemplate.class);
        when(jdbc.queryForObject("SELECT current_schema()", String.class)).thenReturn("Odd Schema");
        Map<String, Object> row = new LinkedHashMap<>();
        row.put("schema_name", "Odd Schema");
        row.put("definition", " SELECT base.id, base.status\nFROM \"Dependency Schema\".base");
        when(jdbc.queryForMap(
                argThat(sql -> sql.contains("pg_catalog.pg_get_viewdef")
                        && sql.contains("pg_catalog.set_config('search_path', '', true)")
                        && sql.contains("c.relname = ?")
                        && sql.contains("n.nspname = ?")
                        && sql.contains("c.relkind = 'v'")),
                eq("View \"Name"), eq("Odd Schema")))
                .thenReturn(row);

        String ddl = invokePgGetObjectDdl(jdbc, null, "view", "View \"Name");

        assertThat(ddl).isEqualTo("CREATE OR REPLACE VIEW \"Odd Schema\".\"View \"\"Name\" AS\n" +
                "SELECT base.id, base.status\nFROM \"Dependency Schema\".base;\n");
        verify(jdbc).queryForObject("SELECT current_schema()", String.class);
    }

    @Test
    void databaseDdlBatchWrapsEveryPostgresViewWithExecutableCreateStatement() throws Exception {
        com.magicsqlai.service.MetadataService metadataService =
                mock(com.magicsqlai.service.MetadataService.class);
        com.magicsqlai.mapper.DataSourceMapper dataSourceMapper =
                mock(com.magicsqlai.mapper.DataSourceMapper.class);
        com.magicsqlai.service.DataSourcePasswordCrypto passwordCrypto =
                mock(com.magicsqlai.service.DataSourcePasswordCrypto.class);
        com.magicsqlai.entity.DataSource config = new com.magicsqlai.entity.DataSource();
        config.setDbType("POSTGRESQL");
        when(dataSourceMapper.selectById(41L)).thenReturn(config);
        when(metadataService.getTables(41L, "application", "Odd Schema")).thenReturn(List.of());

        JdbcTemplate jdbc = mock(JdbcTemplate.class);
        when(jdbc.queryForList(
                "SELECT viewname FROM pg_views WHERE schemaname = ?",
                String.class, "Odd Schema"))
                .thenReturn(List.of("v_orders", "v_totals"));
        when(jdbc.queryForMap(
                argThat(sql -> sql != null && sql.contains("pg_catalog.set_config('search_path', '', true)")),
                eq("v_orders"), eq("Odd Schema")))
                .thenReturn(Map.of("schema_name", "Odd Schema", "definition", "SELECT 1 AS id"));
        when(jdbc.queryForMap(
                argThat(sql -> sql != null && sql.contains("pg_catalog.set_config('search_path', '', true)")),
                eq("v_totals"), eq("Odd Schema")))
                .thenReturn(Map.of("schema_name", "Odd Schema", "definition", "SELECT count(*) AS total FROM public.orders"));

        try (org.mockito.MockedStatic<com.magicsqlai.config.DynamicDataSource> dynamicDataSource =
                     org.mockito.Mockito.mockStatic(com.magicsqlai.config.DynamicDataSource.class)) {
            dynamicDataSource.when(() -> com.magicsqlai.config.DynamicDataSource.getJdbcTemplate(
                            org.mockito.ArgumentMatchers.any(com.magicsqlai.entity.DataSource.class)))
                    .thenReturn(jdbc);
            DdlExportServiceImpl batchService = new DdlExportServiceImpl(
                    metadataService, dataSourceMapper, passwordCrypto);

            String ddl = batchService.exportDatabaseDdl(
                    41L, "application", "Odd Schema", true, true, true, false);

            assertThat(ddl)
                    .contains("-- View: v_orders\nCREATE OR REPLACE VIEW \"Odd Schema\".\"v_orders\" AS\nSELECT 1 AS id;\n")
                    .contains("-- View: v_totals\nCREATE OR REPLACE VIEW \"Odd Schema\".\"v_totals\" AS\n" +
                            "SELECT count(*) AS total FROM public.orders;\n");
        }
    }

    @Test
    void fullPostgresDatabaseDdlIncludesSchemaFunctionsWithProceduresOption() throws Exception {
        com.magicsqlai.service.MetadataService metadataService =
                mock(com.magicsqlai.service.MetadataService.class);
        com.magicsqlai.mapper.DataSourceMapper dataSourceMapper =
                mock(com.magicsqlai.mapper.DataSourceMapper.class);
        com.magicsqlai.service.DataSourcePasswordCrypto passwordCrypto =
                mock(com.magicsqlai.service.DataSourcePasswordCrypto.class);
        com.magicsqlai.entity.DataSource config = new com.magicsqlai.entity.DataSource();
        config.setDbType("POSTGRESQL");
        when(dataSourceMapper.selectById(42L)).thenReturn(config);
        when(metadataService.getTables(42L, "postgres", "audit")).thenReturn(List.of());
        when(metadataService.getFunctions(42L, "postgres", "audit")).thenReturn(List.of("schema_order_total"));

        JdbcTemplate jdbc = mock(JdbcTemplate.class);
        when(jdbc.queryForList(
                argThat(sql -> sql.contains("p.prokind = 'p'")),
                eq(String.class), eq("audit")))
                .thenReturn(List.of());
        when(jdbc.queryForObject(
                argThat(sql -> sql.contains("SELECT pg_get_functiondef(p.oid)")
                        && sql.contains("p.proname = 'schema_order_total'")
                        && sql.contains("n.nspname = 'audit'")),
                eq(String.class)))
                .thenReturn("CREATE OR REPLACE FUNCTION audit.schema_order_total() RETURNS numeric LANGUAGE sql AS $$ SELECT 1 $$");

        try (org.mockito.MockedStatic<com.magicsqlai.config.DynamicDataSource> dynamicDataSource =
                     org.mockito.Mockito.mockStatic(com.magicsqlai.config.DynamicDataSource.class)) {
            dynamicDataSource.when(() -> com.magicsqlai.config.DynamicDataSource.getJdbcTemplate(
                            org.mockito.ArgumentMatchers.any(com.magicsqlai.entity.DataSource.class)))
                    .thenReturn(jdbc);
            DdlExportServiceImpl batchService = new DdlExportServiceImpl(
                    metadataService, dataSourceMapper, passwordCrypto);

            String ddl = batchService.exportDatabaseDdl(
                    42L, "postgres", "audit", true, true, false, true);

            assertThat(ddl)
                    .contains("-- Function: schema_order_total\n")
                    .contains("CREATE OR REPLACE FUNCTION audit.schema_order_total()")
                    .doesNotContain("-- Failed to export procedures:");
            verify(metadataService).getFunctions(42L, "postgres", "audit");
        }
    }

    @Test
    void postgresRoutineLookupRemainsOnExistingPgGetFunctionDefPath() throws Exception {
        JdbcTemplate jdbc = mock(JdbcTemplate.class);
        when(jdbc.queryForObject(
                argThat(sql -> sql.contains("SELECT pg_get_functiondef(p.oid)")
                        && sql.contains("p.proname = 'f_total'")
                        && sql.contains("n.nspname = 'audit'")),
                eq(String.class)))
                .thenReturn("CREATE FUNCTION audit.f_total() RETURNS integer LANGUAGE sql AS $$ SELECT 1 $$");

        String ddl = invokePgGetObjectDdl(jdbc, "audit", "function", "f_total");

        assertThat(ddl).startsWith("CREATE FUNCTION audit.f_total()").endsWith(";\n");
    }

    @Test
    void singleTriggerDdlUsesSchemaNameAndParentTableBindingsAndBatchFormatting() throws Exception {
        JdbcTemplate jdbc = mock(JdbcTemplate.class);
        String functionDdl = "CREATE OR REPLACE FUNCTION \"Odd Schema\".audit_fn() RETURNS trigger " +
                "LANGUAGE plpgsql AS $$ BEGIN RETURN NEW; END $$;";
        String triggerDdl = "CREATE TRIGGER \"Trigger Name\" AFTER INSERT ON \"Odd Schema\".\"Order Table\" " +
                "FOR EACH ROW EXECUTE FUNCTION \"Odd Schema\".audit_fn()";
        Map<String, Object> row = Map.of(
                "trigger_name", "Trigger Name",
                "table_name", "Order Table",
                "function_name", "audit_fn",
                "function_ddl", functionDdl,
                "trigger_ddl", triggerDdl);
        when(jdbc.queryForList(
                argThat(sql -> sql.contains("FROM pg_catalog.pg_trigger t")
                        && sql.contains("NOT t.tgisinternal")
                        && sql.contains("n.nspname = ?")
                        && sql.contains("t.tgname = ?")
                        && sql.contains("c.relname = ?")),
                eq("Odd Schema"), eq("Trigger Name"), eq("Order Table")))
                .thenReturn(List.of(row));

        String ddl = invokePgGetObjectDdl(
                jdbc, "Odd Schema", "trigger", "Trigger Name", "Order Table");
        StringBuilder batch = new StringBuilder();
        when(jdbc.queryForList(
                argThat(sql -> sql.contains("n.nspname = ?") && !sql.contains("t.tgname = ?")),
                eq("Odd Schema")))
                .thenReturn(List.of(row));
        service.appendPostgresTriggersDdl(jdbc, "Odd Schema", batch);

        assertThat(ddl).isEqualTo("-- Trigger function: audit_fn\n" + functionDdl + "\n\n" +
                "-- Trigger: Trigger Name on Order Table\n" + triggerDdl + ";\n\n");
        assertThat(ddl).isEqualTo(batch.toString());
    }

    @Test
    void publicSingleTriggerDdlReturnsNotFoundWithoutGenericFallback() throws Exception {
        com.magicsqlai.mapper.DataSourceMapper dataSourceMapper =
                mock(com.magicsqlai.mapper.DataSourceMapper.class);
        com.magicsqlai.entity.DataSource config = new com.magicsqlai.entity.DataSource();
        config.setDbType("POSTGRESQL");
        when(dataSourceMapper.selectById(42L)).thenReturn(config);
        JdbcTemplate jdbc = mock(JdbcTemplate.class);
        when(jdbc.queryForList(
                argThat(sql -> sql.contains("t.tgname = ?") && sql.contains("c.relname = ?")),
                eq("audit"), eq("trg_missing"), eq("orders")))
                .thenReturn(List.of());

        try (org.mockito.MockedStatic<com.magicsqlai.config.DynamicDataSource> dynamicDataSource =
                     org.mockito.Mockito.mockStatic(com.magicsqlai.config.DynamicDataSource.class)) {
            dynamicDataSource.when(() -> com.magicsqlai.config.DynamicDataSource.getJdbcTemplate(
                            org.mockito.ArgumentMatchers.any(com.magicsqlai.entity.DataSource.class)))
                    .thenReturn(jdbc);
            DdlExportServiceImpl publicService = new DdlExportServiceImpl(
                    mock(com.magicsqlai.service.MetadataService.class), dataSourceMapper,
                    mock(com.magicsqlai.service.DataSourcePasswordCrypto.class));

            assertThat(publicService.exportObjectDdl(
                    42L, "application", "audit", "trigger", "trg_missing", "orders"))
                    .isEqualTo("-- DDL not found\n");
        }
    }

    @Test
    void singleTriggerDdlRejectsAmbiguousNameWithoutParentTable() {
        JdbcTemplate jdbc = mock(JdbcTemplate.class);
        when(jdbc.queryForList(
                argThat(sql -> sql.contains("t.tgname = ?") && !sql.contains("c.relname = ?")),
                eq("audit"), eq("trg_changed")))
                .thenReturn(List.of(
                        Map.of("table_name", "accounts"),
                        Map.of("table_name", "orders")));

        InvocationTargetException ex = org.junit.jupiter.api.Assertions.assertThrows(
                InvocationTargetException.class,
                () -> invokePgGetObjectDdl(jdbc, "audit", "trigger", "trg_changed", null));

        assertThat(ex.getCause())
                .isInstanceOf(BusinessException.class)
                .hasMessageContaining("存在歧义")
                .hasMessageContaining("parentTableName")
                .hasMessageContaining("accounts, orders");
    }

    private TableVO.ColumnVO column(String name, String type, boolean nullable,
                                    String defaultValue, String comment) {
        TableVO.ColumnVO column = new TableVO.ColumnVO();
        column.setColumnName(name);
        column.setDataType(type);
        column.setNullable(nullable);
        column.setDefaultValue(defaultValue);
        column.setColumnComment(comment);
        column.setPrimaryKey(false);
        column.setAutoIncrement(false);
        return column;
    }

    private String invokePgGetObjectDdl(JdbcTemplate jdbc, String schemaName,
                                        String objectKind, String objectName) throws Exception {
        Method method = DdlExportServiceImpl.class.getDeclaredMethod("pgGetObjectDdl",
                JdbcTemplate.class, String.class, String.class, String.class, String.class);
        method.setAccessible(true);
        return (String) method.invoke(service, jdbc, null, schemaName, objectKind, objectName);
    }

    private String invokePgGetObjectDdl(JdbcTemplate jdbc, String schemaName,
                                        String objectKind, String objectName, String parentTableName) throws Exception {
        Method method = DdlExportServiceImpl.class.getDeclaredMethod("pgGetObjectDdl",
                JdbcTemplate.class, String.class, String.class, String.class, String.class, String.class);
        method.setAccessible(true);
        return (String) method.invoke(service, jdbc, null, schemaName, objectKind, objectName, parentTableName);
    }
}
