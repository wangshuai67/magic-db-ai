package com.magicsqlai.service.impl;

import com.magicsqlai.config.DynamicDataSource;
import com.magicsqlai.dto.MigrationExecuteDTO;
import com.magicsqlai.entity.DataSource;
import com.magicsqlai.enums.DbTypeEnum;
import com.magicsqlai.service.DataSourcePasswordCrypto;
import com.magicsqlai.service.DataSourceService;
import com.magicsqlai.vo.MigrationExecuteResultVO;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.mockito.InOrder;
import org.mockito.MockedStatic;
import org.springframework.dao.DataIntegrityViolationException;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.core.RowCallbackHandler;

import java.sql.ResultSet;
import java.sql.ResultSetMetaData;
import java.sql.SQLException;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.concurrent.atomic.AtomicReference;

import static org.junit.jupiter.api.Assertions.assertAll;
import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertNotSame;
import static org.junit.jupiter.api.Assertions.assertSame;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.inOrder;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.mockStatic;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.times;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

/**
 * 迁移执行的连接参数、JDBC 副作用、进度结果、失败状态和断点续传契约。
 */
class MigrationExecuteServiceImplTest {

    private DataSourceService dataSourceService;
    private DataSourcePasswordCrypto passwordCrypto;
    private MigrationExecuteServiceImpl service;

    @BeforeEach
    void setUp() {
        dataSourceService = mock(DataSourceService.class);
        passwordCrypto = mock(DataSourcePasswordCrypto.class);
        service = new MigrationExecuteServiceImpl(dataSourceService, passwordCrypto);
    }

    @Test
    void missingSourceDataSourceIsRejectedBeforePasswordDecryption() {
        when(dataSourceService.getById(1L)).thenReturn(null);
        when(dataSourceService.getById(2L)).thenReturn(dataSource(2L, "H2", "enc:target"));

        IllegalArgumentException error = assertThrows(IllegalArgumentException.class,
                () -> service.execute(dataOnlyDto()));

        assertEquals("源数据源不存在: 1", error.getMessage());
        verify(dataSourceService).getById(1L);
        verify(dataSourceService).getById(2L);
        verify(passwordCrypto, never()).decryptIfPresent(any());
    }

    @Test
    void missingTargetDataSourceIsRejectedBeforePasswordDecryption() {
        when(dataSourceService.getById(1L)).thenReturn(dataSource(1L, "H2", "enc:source"));
        when(dataSourceService.getById(2L)).thenReturn(null);

        IllegalArgumentException error = assertThrows(IllegalArgumentException.class,
                () -> service.execute(dataOnlyDto()));

        assertEquals("目标数据源不存在: 2", error.getMessage());
        verify(dataSourceService).getById(1L);
        verify(dataSourceService).getById(2L);
        verify(passwordCrypto, never()).decryptIfPresent(any());
    }

    @Test
    void dataMigrationDecryptsCopiesUsesRequestedDatabasesAndPersistsEveryRow() throws Exception {
        DataSource source = dataSource(1L, "MYSQL", "enc:source");
        DataSource target = dataSource(2L, "POSTGRESQL", "enc:target");
        stubDataSources(source, target);
        when(passwordCrypto.decryptIfPresent("enc:source")).thenReturn("source-secret");
        when(passwordCrypto.decryptIfPresent("enc:target")).thenReturn("target-secret");

        JdbcTemplate sourceJdbc = mock(JdbcTemplate.class);
        JdbcTemplate targetJdbc = mock(JdbcTemplate.class);
        configureColumns(sourceJdbc, "SELECT * FROM `users` LIMIT 1", "id", "name");
        Map<String, Object> alice = row(1, "Alice");
        Map<String, Object> obrien = row(2, "O'Brien");
        when(sourceJdbc.queryForList("SELECT `id`, `name` FROM `users` LIMIT 2 OFFSET 0"))
                .thenReturn(List.of(alice, obrien), List.of());
        when(targetJdbc.update(anyString())).thenReturn(1);

        AtomicReference<DataSource> sourceCopy = new AtomicReference<>();
        AtomicReference<DataSource> targetCopy = new AtomicReference<>();
        try (MockedStatic<DynamicDataSource> dynamic = mockStatic(DynamicDataSource.class)) {
            dynamic.when(() -> DynamicDataSource.getJdbcTemplate(any(DataSource.class), eq("source_db")))
                    .thenAnswer(invocation -> {
                        sourceCopy.set(invocation.getArgument(0));
                        return sourceJdbc;
                    });
            dynamic.when(() -> DynamicDataSource.getJdbcTemplate(any(DataSource.class), eq("target_db")))
                    .thenAnswer(invocation -> {
                        targetCopy.set(invocation.getArgument(0));
                        return targetJdbc;
                    });

            MigrationExecuteResultVO result = service.execute(dataOnlyDto());

            assertAll(
                    () -> assertEquals("COMPLETED", result.getPhase()),
                    () -> assertEquals(1, result.getTotalTables()),
                    () -> assertEquals(1, result.getCompletedTables()),
                    () -> assertEquals("users", result.getCurrentTable()),
                    () -> assertEquals(2L, result.getCurrentTableTotalRows()),
                    () -> assertEquals(2L, result.getCurrentTableMigratedRows()),
                    () -> assertEquals(100, result.getOverallProgress()),
                    () -> assertEquals(List.of("users"), result.getSuccessTables()),
                    () -> assertTrue(result.getFailedTables().isEmpty()),
                    () -> assertTrue(result.getLogs().contains("✓ 表 users 数据迁移成功: 2 行")),
                    () -> assertEquals("enc:source", source.getPassword()),
                    () -> assertEquals("enc:target", target.getPassword()),
                    () -> assertNotSame(source, sourceCopy.get()),
                    () -> assertNotSame(target, targetCopy.get()),
                    () -> assertEquals("source-secret", sourceCopy.get().getPassword()),
                    () -> assertEquals("target-secret", targetCopy.get().getPassword())
            );

            dynamic.verify(() -> DynamicDataSource.getJdbcTemplate(any(DataSource.class), eq("source_db")), times(1));
            dynamic.verify(() -> DynamicDataSource.getJdbcTemplate(any(DataSource.class), eq("target_db")), times(1));
        }

        verify(passwordCrypto).decryptIfPresent("enc:source");
        verify(passwordCrypto).decryptIfPresent("enc:target");
        verify(sourceJdbc).queryForList("SELECT `id`, `name` FROM `users` LIMIT 2 OFFSET 0");
        verify(sourceJdbc).queryForList("SELECT `id`, `name` FROM `users` LIMIT 2 OFFSET 2");
        verify(targetJdbc).update("INSERT INTO \"public\".\"users\" (\"id\", \"name\") VALUES (1, 'Alice')");
        verify(targetJdbc).update("INSERT INTO \"public\".\"users\" (\"id\", \"name\") VALUES (2, 'O''Brien')");
    }

    @Test
    void mysqlToPerconaUsesCanonicalMysqlDialectAndPassesThroughNativeDdl() throws Exception {
        DataSource source = dataSource(1L, "MYSQL", "enc:source");
        DataSource target = dataSource(2L, "Percona Server for MySQL", "enc:target");
        stubDataSources(source, target);
        stubPasswords();
        JdbcTemplate sourceJdbc = mock(JdbcTemplate.class);
        JdbcTemplate targetJdbc = mock(JdbcTemplate.class);
        String ddl = "CREATE TABLE `users` (`id` BIGINT PRIMARY KEY, `name` VARCHAR(20)) "
                + "ENGINE=InnoDB DEFAULT CHARSET=utf8mb4";
        when(sourceJdbc.queryForMap("SHOW CREATE TABLE `users`"))
                .thenReturn(Map.of("Create Table", ddl));
        configureColumns(sourceJdbc, "SELECT * FROM `users` LIMIT 1", "id", "name");
        when(sourceJdbc.queryForList("SELECT `id`, `name` FROM `users` LIMIT 2 OFFSET 0"))
                .thenReturn(List.of(row(1, "Alice")));
        when(targetJdbc.update(anyString())).thenReturn(1);

        try (MockedStatic<DynamicDataSource> dynamic = mockStatic(DynamicDataSource.class)) {
            mockJdbcTemplates(dynamic, sourceJdbc, targetJdbc);
            MigrationExecuteDTO dto = dataOnlyDto();
            dto.setMigrateStructure(true);

            MigrationExecuteResultVO result = service.execute(dto);

            assertAll(
                    () -> assertEquals(DbTypeEnum.PERCONA, DbTypeEnum.fromName(target.getDbType())),
                    () -> assertEquals(DbTypeEnum.DriverFamily.MYSQL,
                            DbTypeEnum.fromName(target.getDbType()).getDriverFamily()),
                    () -> assertEquals("COMPLETED", result.getPhase()),
                    () -> assertEquals(List.of("users"), result.getSuccessTables()),
                    () -> assertTrue(result.getFailedTables().isEmpty())
            );
        }

        InOrder migrationOrder = inOrder(targetJdbc);
        migrationOrder.verify(targetJdbc).execute("DROP TABLE IF EXISTS `users`");
        migrationOrder.verify(targetJdbc).execute(ddl);
        migrationOrder.verify(targetJdbc).update("INSERT INTO `users` (`id`, `name`) VALUES (1, 'Alice')");
    }

    @Test
    void mysqlToPostgresStillRewritesHeterogeneousDdl() throws Exception {
        DataSource source = dataSource(1L, "MYSQL", "enc:source");
        DataSource target = dataSource(2L, "POSTGRESQL", "enc:target");
        stubDataSources(source, target);
        stubPasswords();
        JdbcTemplate sourceJdbc = mock(JdbcTemplate.class);
        JdbcTemplate targetJdbc = mock(JdbcTemplate.class);
        String ddl = "CREATE TABLE `users` (`id` INT AUTO_INCREMENT PRIMARY KEY) "
                + "ENGINE=InnoDB DEFAULT CHARSET=utf8mb4";
        when(sourceJdbc.queryForMap("SHOW CREATE TABLE `users`"))
                .thenReturn(Map.of("Create Table", ddl));

        try (MockedStatic<DynamicDataSource> dynamic = mockStatic(DynamicDataSource.class)) {
            mockJdbcTemplates(dynamic, sourceJdbc, targetJdbc);
            MigrationExecuteDTO dto = dataOnlyDto();
            dto.setMigrateStructure(true);
            dto.setMigrateData(false);

            MigrationExecuteResultVO result = service.execute(dto);

            assertAll(
                    () -> assertEquals("COMPLETED", result.getPhase()),
                    () -> assertEquals(List.of("users"), result.getSuccessTables()),
                    () -> assertTrue(result.getFailedTables().isEmpty())
            );
        }

        InOrder ddlOrder = inOrder(targetJdbc);
        ddlOrder.verify(targetJdbc).execute("DROP TABLE IF EXISTS \"public\".\"users\"");
        ddlOrder.verify(targetJdbc).execute(
                "CREATE TABLE \"public\".\"users\" (\"id\" INT GENERATED BY DEFAULT AS IDENTITY PRIMARY KEY)");
        verify(targetJdbc, never()).update(anyString());
    }

    @Test
    void structureMigrationDropsExistingTableBeforeExecutingRewrittenDdl() throws Exception {
        DataSource source = dataSource(1L, "MYSQL", "enc:source");
        DataSource target = dataSource(2L, "MYSQL", "enc:target");
        stubDataSources(source, target);
        stubPasswords();
        JdbcTemplate sourceJdbc = mock(JdbcTemplate.class);
        JdbcTemplate targetJdbc = mock(JdbcTemplate.class);
        String ddl = "CREATE TABLE `users` (`id` BIGINT NOT NULL)";
        when(sourceJdbc.queryForMap("SHOW CREATE TABLE `users`"))
                .thenReturn(Map.of("Create Table", ddl));

        try (MockedStatic<DynamicDataSource> dynamic = mockStatic(DynamicDataSource.class)) {
            mockJdbcTemplates(dynamic, sourceJdbc, targetJdbc);
            MigrationExecuteDTO dto = dataOnlyDto();
            dto.setMigrateStructure(true);
            dto.setMigrateData(false);

            MigrationExecuteResultVO result = service.execute(dto);

            assertAll(
                    () -> assertEquals("COMPLETED", result.getPhase()),
                    () -> assertEquals("users", result.getCurrentTable()),
                    () -> assertEquals(1, result.getCompletedTables()),
                    () -> assertEquals(100, result.getOverallProgress()),
                    () -> assertEquals(List.of("users"), result.getSuccessTables()),
                    () -> assertTrue(result.getFailedTables().isEmpty()),
                    () -> assertTrue(result.getLogs().contains("✓ 表 users 结构迁移成功"))
            );
        }

        InOrder ddlOrder = inOrder(targetJdbc);
        ddlOrder.verify(targetJdbc).execute("DROP TABLE IF EXISTS `users`");
        ddlOrder.verify(targetJdbc).execute(ddl);
        verify(targetJdbc, never()).update(anyString());
    }

    @Test
    void structureOnlyFailureIsNotCountedAsSuccessfulTable() throws Exception {
        DataSource source = dataSource(1L, "MYSQL", "enc:source");
        DataSource target = dataSource(2L, "MYSQL", "enc:target");
        stubDataSources(source, target);
        stubPasswords();
        JdbcTemplate sourceJdbc = mock(JdbcTemplate.class);
        JdbcTemplate targetJdbc = mock(JdbcTemplate.class);
        when(sourceJdbc.queryForMap("SHOW CREATE TABLE `users`"))
                .thenThrow(new RuntimeException("metadata unavailable"));

        try (MockedStatic<DynamicDataSource> dynamic = mockStatic(DynamicDataSource.class)) {
            mockJdbcTemplates(dynamic, sourceJdbc, targetJdbc);
            MigrationExecuteDTO dto = dataOnlyDto();
            dto.setMigrateStructure(true);
            dto.setMigrateData(false);

            MigrationExecuteResultVO result = service.execute(dto);

            assertAll(
                    () -> assertEquals("COMPLETED", result.getPhase()),
                    () -> assertEquals(0, result.getCompletedTables()),
                    () -> assertEquals(100, result.getOverallProgress()),
                    () -> assertTrue(result.getSuccessTables().isEmpty()),
                    () -> assertEquals(1, result.getFailedTables().size()),
                    () -> assertEquals("users", result.getFailedTables().get(0).getTableName()),
                    () -> assertEquals("STRUCTURE", result.getFailedTables().get(0).getPhase()),
                    () -> assertTrue(result.getLogs().stream()
                            .anyMatch(log -> log.contains("✗ 表 users 结构迁移失败")))
            );
        }

        verify(targetJdbc, never()).execute(anyString());
        verify(targetJdbc, never()).update(anyString());
    }

    @Test
    void structureAndDataMigrationCountsTableOnlyOnce() throws Exception {
        DataSource source = dataSource(1L, "MYSQL", "enc:source");
        DataSource target = dataSource(2L, "MYSQL", "enc:target");
        stubDataSources(source, target);
        stubPasswords();
        JdbcTemplate sourceJdbc = mock(JdbcTemplate.class);
        JdbcTemplate targetJdbc = mock(JdbcTemplate.class);
        when(sourceJdbc.queryForMap("SHOW CREATE TABLE `users`"))
                .thenReturn(Map.of("Create Table", "CREATE TABLE `users` (`id` BIGINT, `name` VARCHAR(20))"));
        configureColumns(sourceJdbc, "SELECT * FROM `users` LIMIT 1", "id", "name");
        when(sourceJdbc.queryForList("SELECT `id`, `name` FROM `users` LIMIT 2 OFFSET 0"))
                .thenReturn(List.of(row(1, "Alice")));
        when(targetJdbc.update(anyString())).thenReturn(1);

        try (MockedStatic<DynamicDataSource> dynamic = mockStatic(DynamicDataSource.class)) {
            mockJdbcTemplates(dynamic, sourceJdbc, targetJdbc);
            MigrationExecuteDTO dto = dataOnlyDto();
            dto.setMigrateStructure(true);

            MigrationExecuteResultVO result = service.execute(dto);

            assertAll(
                    () -> assertEquals("COMPLETED", result.getPhase()),
                    () -> assertEquals(1, result.getCompletedTables()),
                    () -> assertEquals(List.of("users"), result.getSuccessTables()),
                    () -> assertEquals(1L, result.getCurrentTableMigratedRows()),
                    () -> assertTrue(result.getFailedTables().isEmpty())
            );
        }
    }

    @Test
    void failConflictReturnsFailedProgressAndResumePointAfterInsertFailure() throws Exception {
        DataSource source = dataSource(1L, "MYSQL", "enc:source");
        DataSource target = dataSource(2L, "POSTGRESQL", "enc:target");
        stubDataSources(source, target);
        stubPasswords();
        JdbcTemplate sourceJdbc = mock(JdbcTemplate.class);
        JdbcTemplate targetJdbc = mock(JdbcTemplate.class);
        configureColumns(sourceJdbc, "SELECT * FROM `users` LIMIT 1", "id", "name");
        when(sourceJdbc.queryForList("SELECT `id`, `name` FROM `users` LIMIT 2 OFFSET 0"))
                .thenReturn(List.of(row(1, "duplicate")));
        when(targetJdbc.update(anyString())).thenThrow(new DataIntegrityViolationException("duplicate key"));

        try (MockedStatic<DynamicDataSource> dynamic = mockStatic(DynamicDataSource.class)) {
            mockJdbcTemplates(dynamic, sourceJdbc, targetJdbc);
            MigrationExecuteDTO dto = dataOnlyDto();
            dto.setConflictStrategy("FAIL");

            MigrationExecuteResultVO result = service.execute(dto);

            assertAll(
                    () -> assertEquals("FAILED", result.getPhase()),
                    () -> assertEquals(1, result.getTotalTables()),
                    () -> assertEquals(0, result.getCompletedTables()),
                    () -> assertEquals("users", result.getCurrentTable()),
                    () -> assertEquals(0L, result.getCurrentTableMigratedRows()),
                    () -> assertEquals(0, result.getOverallProgress()),
                    () -> assertTrue(result.getSuccessTables().isEmpty()),
                    () -> assertEquals(1, result.getFailedTables().size()),
                    () -> assertEquals("users", result.getFailedTables().get(0).getTableName()),
                    () -> assertEquals("DATA", result.getFailedTables().get(0).getPhase()),
                    () -> assertEquals("插入失败: duplicate key", result.getFailedTables().get(0).getReason()),
                    () -> assertEquals("users", result.getResumeTable()),
                    () -> assertEquals(0L, result.getResumeOffset()),
                    () -> assertTrue(result.getLogs().stream()
                            .anyMatch(log -> log.contains("!!! 迁移执行失败: 数据迁移失败，停止执行")))
            );
        }

        verify(targetJdbc, times(1)).update(anyString());
    }

    @Test
    void skipConflictDoesNotCountInsertReportingZeroAffectedRows() throws Exception {
        DataSource source = dataSource(1L, "MYSQL", "enc:source");
        DataSource target = dataSource(2L, "POSTGRESQL", "enc:target");
        stubDataSources(source, target);
        stubPasswords();
        JdbcTemplate sourceJdbc = mock(JdbcTemplate.class);
        JdbcTemplate targetJdbc = mock(JdbcTemplate.class);
        configureColumns(sourceJdbc, "SELECT * FROM `users` LIMIT 1", "id", "name");
        when(sourceJdbc.queryForList("SELECT `id`, `name` FROM `users` LIMIT 2 OFFSET 0"))
                .thenReturn(List.of(row(1, "duplicate")));
        when(targetJdbc.update(anyString())).thenReturn(0);

        try (MockedStatic<DynamicDataSource> dynamic = mockStatic(DynamicDataSource.class)) {
            mockJdbcTemplates(dynamic, sourceJdbc, targetJdbc);
            MigrationExecuteDTO dto = dataOnlyDto();
            dto.setConflictStrategy("SKIP");

            MigrationExecuteResultVO result = service.execute(dto);

            assertAll(
                    () -> assertEquals("COMPLETED", result.getPhase()),
                    () -> assertEquals(1, result.getCompletedTables()),
                    () -> assertEquals(0L, result.getCurrentTableTotalRows()),
                    () -> assertEquals(0L, result.getCurrentTableMigratedRows()),
                    () -> assertEquals(List.of("users"), result.getSuccessTables()),
                    () -> assertTrue(result.getFailedTables().isEmpty()),
                    () -> assertTrue(result.getLogs().contains("✓ 表 users 数据迁移成功: 0 行"))
            );
        }
    }

    @Test
    void skipAllConflictingRowsReportsZeroInProgressAndCompletionLog() throws Exception {
        DataSource source = dataSource(1L, "MYSQL", "enc:source");
        DataSource target = dataSource(2L, "POSTGRESQL", "enc:target");
        stubDataSources(source, target);
        stubPasswords();
        JdbcTemplate sourceJdbc = mock(JdbcTemplate.class);
        JdbcTemplate targetJdbc = mock(JdbcTemplate.class);
        configureColumns(sourceJdbc, "SELECT * FROM `users` LIMIT 1", "id", "name");
        when(sourceJdbc.queryForList("SELECT `id`, `name` FROM `users` LIMIT 2 OFFSET 0"))
                .thenReturn(List.of(row(1, "duplicate-1"), row(2, "duplicate-2")));
        when(sourceJdbc.queryForList("SELECT `id`, `name` FROM `users` LIMIT 2 OFFSET 2"))
                .thenReturn(List.of());
        when(targetJdbc.update(anyString()))
                .thenThrow(new DataIntegrityViolationException("duplicate key"));

        try (MockedStatic<DynamicDataSource> dynamic = mockStatic(DynamicDataSource.class)) {
            mockJdbcTemplates(dynamic, sourceJdbc, targetJdbc);
            MigrationExecuteDTO dto = dataOnlyDto();
            dto.setConflictStrategy("SKIP");

            MigrationExecuteResultVO result = service.execute(dto);

            assertAll(
                    () -> assertEquals("COMPLETED", result.getPhase()),
                    () -> assertEquals(1, result.getCompletedTables()),
                    () -> assertEquals(0L, result.getCurrentTableTotalRows()),
                    () -> assertEquals(0L, result.getCurrentTableMigratedRows()),
                    () -> assertEquals(List.of("users"), result.getSuccessTables()),
                    () -> assertTrue(result.getFailedTables().isEmpty()),
                    () -> assertTrue(result.getLogs().contains("✓ 表 users 数据迁移成功: 0 行"))
            );
        }

        verify(targetJdbc, times(2)).update(anyString());
    }

    @Test
    void postgresMigrationQualifiesEverySourceAndTargetObjectWithIndependentSpecialSchemas() throws Exception {
        String sourceSchema = "Source \"Odd\"";
        String targetSchema = "Target \"Odd\"";
        String tableName = "Same \"Table\"";
        String sourceTable = "\"Source \"\"Odd\"\"\".\"Same \"\"Table\"\"\"";
        String targetTable = "\"Target \"\"Odd\"\"\".\"Same \"\"Table\"\"\"";
        DataSource source = dataSource(1L, "POSTGRESQL", "enc:source");
        DataSource target = dataSource(2L, "POSTGRESQL", "enc:target");
        stubDataSources(source, target);
        stubPasswords();
        JdbcTemplate sourceJdbc = mock(JdbcTemplate.class);
        JdbcTemplate targetJdbc = mock(JdbcTemplate.class);

        String columnCatalogSql = "SELECT column_name, data_type, character_maximum_length, "
                + "numeric_precision, numeric_scale, is_nullable FROM information_schema.columns "
                + "WHERE table_schema = ? AND table_name = ? ORDER BY ordinal_position";
        Map<String, Object> idColumn = new LinkedHashMap<>();
        idColumn.put("column_name", "id");
        idColumn.put("data_type", "integer");
        idColumn.put("is_nullable", "NO");
        Map<String, Object> parentColumn = new LinkedHashMap<>();
        parentColumn.put("column_name", "Parent \"Id\"");
        parentColumn.put("data_type", "bigint");
        parentColumn.put("is_nullable", "YES");
        when(sourceJdbc.queryForList(columnCatalogSql, sourceSchema, tableName))
                .thenReturn(List.of(idColumn, parentColumn));

        configureColumns(sourceJdbc, "SELECT * FROM " + sourceTable + " LIMIT 1",
                "id", "Parent \"Id\"");
        Map<String, Object> row = new LinkedHashMap<>();
        row.put("id", 7);
        row.put("Parent \"Id\"", 3);
        String pageSql = "SELECT \"id\", \"Parent \"\"Id\"\"\" FROM " + sourceTable
                + " LIMIT 2 OFFSET 0";
        when(sourceJdbc.queryForList(pageSql)).thenReturn(List.of(row));

        String foreignKeyCatalogSql = "SELECT tc.constraint_name, kcu.column_name, "
                + "ccu.table_name AS referenced_table_name, ccu.column_name AS referenced_column_name "
                + "FROM information_schema.table_constraints tc "
                + "JOIN information_schema.key_column_usage kcu "
                + "  ON tc.constraint_name = kcu.constraint_name "
                + " AND tc.constraint_schema = kcu.constraint_schema "
                + "JOIN information_schema.constraint_column_usage ccu "
                + "  ON tc.constraint_name = ccu.constraint_name "
                + " AND tc.constraint_schema = ccu.constraint_schema "
                + "WHERE tc.constraint_type = 'FOREIGN KEY' "
                + "  AND tc.table_name = ? "
                + "  AND tc.table_schema = ?";
        Map<String, Object> foreignKey = new LinkedHashMap<>();
        foreignKey.put("constraint_name", "fk \"same\"");
        foreignKey.put("column_name", "Parent \"Id\"");
        foreignKey.put("referenced_table_name", "Parent \"Table\"");
        foreignKey.put("referenced_column_name", "id");
        when(sourceJdbc.queryForList(foreignKeyCatalogSql, tableName, sourceSchema))
                .thenReturn(List.of(foreignKey));
        when(targetJdbc.update(anyString())).thenReturn(1);

        try (MockedStatic<DynamicDataSource> dynamic = mockStatic(DynamicDataSource.class)) {
            mockJdbcTemplates(dynamic, sourceJdbc, targetJdbc);
            MigrationExecuteDTO dto = dataOnlyDto();
            dto.setSourceSchema(sourceSchema);
            dto.setTargetSchema(targetSchema);
            dto.setTables(List.of(tableName));
            dto.setMigrateStructure(true);
            dto.setMigrateForeignKeys(true);

            MigrationExecuteResultVO result = service.execute(dto);

            assertAll(
                    () -> assertEquals("COMPLETED", result.getPhase()),
                    () -> assertEquals(List.of(tableName), result.getSuccessTables()),
                    () -> assertTrue(result.getFailedTables().isEmpty())
            );
        }

        InOrder targetOrder = inOrder(targetJdbc);
        targetOrder.verify(targetJdbc).execute("DROP TABLE IF EXISTS " + targetTable);
        targetOrder.verify(targetJdbc).execute("CREATE TABLE " + targetTable + " (\n"
                + "  \"id\" INTEGER NOT NULL,\n"
                + "  \"Parent \"\"Id\"\"\" BIGINT\n"
                + ")");
        targetOrder.verify(targetJdbc).update("INSERT INTO " + targetTable
                + " (\"id\", \"Parent \"\"Id\"\"\") VALUES (7, 3)");
        targetOrder.verify(targetJdbc).execute("ALTER TABLE " + targetTable
                + " ADD CONSTRAINT \"fk \"\"same\"\"\" FOREIGN KEY (\"Parent \"\"Id\"\"\") "
                + "REFERENCES \"Target \"\"Odd\"\"\".\"Parent \"\"Table\"\"\"(\"id\")");
        verify(sourceJdbc).queryForList(columnCatalogSql, sourceSchema, tableName);
        verify(sourceJdbc).queryForList(pageSql);
        verify(sourceJdbc).queryForList(foreignKeyCatalogSql, tableName, sourceSchema);
        verify(sourceJdbc, never()).queryForList("SELECT \"id\", \"Parent \"\"Id\"\"\" FROM "
                + "\"public\".\"Same \"\"Table\"\"\" LIMIT 2 OFFSET 0");
        verify(targetJdbc, never()).execute("DROP TABLE IF EXISTS \"public\".\"Same \"\"Table\"\"\"");
        verify(targetJdbc, never()).update("INSERT INTO \"public\".\"Same \"\"Table\"\"\" "
                + "(\"id\", \"Parent \"\"Id\"\"\") VALUES (7, 3)");
        verify(targetJdbc, never()).execute("ALTER TABLE \"public\".\"Same \"\"Table\"\"\" "
                + "ADD CONSTRAINT \"fk \"\"same\"\"\" FOREIGN KEY (\"Parent \"\"Id\"\"\") "
                + "REFERENCES \"public\".\"Parent \"\"Table\"\"\"(\"id\")");
    }

    @Test
    void nonLimitDialectsUseAdvancingOffsetFetchPagination() throws Exception {
        assertOffsetFetchPagination(
                "SQLSERVER",
                "SELECT TOP 1 * FROM \"users\"",
                "SELECT \"id\", \"name\" FROM \"users\" ORDER BY (SELECT NULL) OFFSET 0 ROWS FETCH NEXT 2 ROWS ONLY",
                "SELECT \"id\", \"name\" FROM \"users\" ORDER BY (SELECT NULL) OFFSET 2 ROWS FETCH NEXT 2 ROWS ONLY");
        assertOffsetFetchPagination(
                "ORACLE",
                "SELECT * FROM \"users\" FETCH FIRST 1 ROWS ONLY",
                "SELECT \"id\", \"name\" FROM \"users\" OFFSET 0 ROWS FETCH NEXT 2 ROWS ONLY",
                "SELECT \"id\", \"name\" FROM \"users\" OFFSET 2 ROWS FETCH NEXT 2 ROWS ONLY");
        assertOffsetFetchPagination(
                "CUSTOMDB",
                "SELECT * FROM \"users\" FETCH FIRST 1 ROWS ONLY",
                "SELECT \"id\", \"name\" FROM \"users\" OFFSET 0 ROWS FETCH NEXT 2 ROWS ONLY",
                "SELECT \"id\", \"name\" FROM \"users\" OFFSET 2 ROWS FETCH NEXT 2 ROWS ONLY");
    }

    @Test
    void resumeStartsAtRequestedTableAndOffsetWithoutReadingEarlierTables() throws Exception {
        DataSource source = dataSource(1L, "MYSQL", "enc:source");
        DataSource target = dataSource(2L, "POSTGRESQL", "enc:target");
        stubDataSources(source, target);
        stubPasswords();
        JdbcTemplate sourceJdbc = mock(JdbcTemplate.class);
        JdbcTemplate targetJdbc = mock(JdbcTemplate.class);
        configureColumns(sourceJdbc, "SELECT * FROM `users` LIMIT 1", "id", "name");
        when(sourceJdbc.queryForList("SELECT `id`, `name` FROM `users` LIMIT 10 OFFSET 5"))
                .thenReturn(List.of(row(6, "resumed")));
        when(targetJdbc.update(anyString())).thenReturn(1);

        try (MockedStatic<DynamicDataSource> dynamic = mockStatic(DynamicDataSource.class)) {
            mockJdbcTemplates(dynamic, sourceJdbc, targetJdbc);
            MigrationExecuteDTO dto = dataOnlyDto();
            dto.setTables(List.of("archive", "users"));
            dto.setBatchSize(10);
            dto.setResumeFromTable("users");
            dto.setResumeFromOffset(5L);

            MigrationExecuteResultVO result = service.execute(dto);

            assertAll(
                    () -> assertEquals("COMPLETED", result.getPhase()),
                    () -> assertEquals(2, result.getTotalTables()),
                    () -> assertEquals(1, result.getCompletedTables()),
                    () -> assertEquals("users", result.getCurrentTable()),
                    () -> assertEquals(1L, result.getCurrentTableMigratedRows()),
                    () -> assertEquals(List.of("users"), result.getSuccessTables()),
                    () -> assertEquals("从表 users 继续执行（索引 1）", result.getLogs().get(0))
            );
        }

        verify(sourceJdbc, never()).query(eq("SELECT * FROM `archive` LIMIT 1"), any(RowCallbackHandler.class));
        verify(sourceJdbc).queryForList("SELECT `id`, `name` FROM `users` LIMIT 10 OFFSET 5");
        verify(targetJdbc).update("INSERT INTO \"public\".\"users\" (\"id\", \"name\") VALUES (6, 'resumed')");
    }

    @Test
    void jdbcConnectionFailureIsWrappedAndTargetConnectionIsNotRequested() throws Exception {
        DataSource source = dataSource(1L, "MYSQL", "enc:source");
        DataSource target = dataSource(2L, "POSTGRESQL", "enc:target");
        stubDataSources(source, target);
        stubPasswords();

        try (MockedStatic<DynamicDataSource> dynamic = mockStatic(DynamicDataSource.class)) {
            dynamic.when(() -> DynamicDataSource.getJdbcTemplate(any(DataSource.class), eq("source_db")))
                    .thenThrow(new SQLException("source offline"));

            RuntimeException error = assertThrows(RuntimeException.class,
                    () -> service.execute(dataOnlyDto()));

            assertEquals("迁移执行失败: source offline", error.getMessage());
            assertTrue(error.getCause() instanceof SQLException);
            assertEquals("source offline", error.getCause().getMessage());
            dynamic.verify(() -> DynamicDataSource.getJdbcTemplate(any(DataSource.class), eq("target_db")), never());
        }

        verify(passwordCrypto).decryptIfPresent("enc:source");
        verify(passwordCrypto).decryptIfPresent("enc:target");
    }

    private void assertOffsetFetchPagination(String sourceDbType, String metadataSql,
                                             String firstPageSql, String secondPageSql) throws Exception {
        DataSource source = dataSource(1L, sourceDbType, "enc:source");
        DataSource target = dataSource(2L, "POSTGRESQL", "enc:target");
        stubDataSources(source, target);
        stubPasswords();
        JdbcTemplate sourceJdbc = mock(JdbcTemplate.class);
        JdbcTemplate targetJdbc = mock(JdbcTemplate.class);
        configureColumns(sourceJdbc, metadataSql, "id", "name");
        when(sourceJdbc.queryForList(firstPageSql))
                .thenReturn(List.of(row(1, "Alice"), row(2, "Bob")));
        when(sourceJdbc.queryForList(secondPageSql)).thenReturn(List.of());
        when(targetJdbc.update(anyString())).thenReturn(1);

        try (MockedStatic<DynamicDataSource> dynamic = mockStatic(DynamicDataSource.class)) {
            mockJdbcTemplates(dynamic, sourceJdbc, targetJdbc);

            MigrationExecuteResultVO result = service.execute(dataOnlyDto());

            assertAll(
                    () -> assertEquals("COMPLETED", result.getPhase()),
                    () -> assertEquals(1, result.getCompletedTables()),
                    () -> assertEquals(2L, result.getCurrentTableMigratedRows()),
                    () -> assertEquals(List.of("users"), result.getSuccessTables())
            );
        }

        verify(sourceJdbc).queryForList(firstPageSql);
        verify(sourceJdbc).queryForList(secondPageSql);
        verify(targetJdbc, times(2)).update(anyString());
    }

    private void stubDataSources(DataSource source, DataSource target) {
        when(dataSourceService.getById(1L)).thenReturn(source);
        when(dataSourceService.getById(2L)).thenReturn(target);
    }

    private void stubPasswords() {
        when(passwordCrypto.decryptIfPresent("enc:source")).thenReturn("source-secret");
        when(passwordCrypto.decryptIfPresent("enc:target")).thenReturn("target-secret");
    }

    private void mockJdbcTemplates(MockedStatic<DynamicDataSource> dynamic,
                                   JdbcTemplate sourceJdbc, JdbcTemplate targetJdbc) {
        dynamic.when(() -> DynamicDataSource.getJdbcTemplate(any(DataSource.class), eq("source_db")))
                .thenReturn(sourceJdbc);
        dynamic.when(() -> DynamicDataSource.getJdbcTemplate(any(DataSource.class), eq("target_db")))
                .thenReturn(targetJdbc);
    }

    private void configureColumns(JdbcTemplate jdbc, String metadataSql, String... columns) throws Exception {
        ResultSet resultSet = mock(ResultSet.class);
        ResultSetMetaData metadata = mock(ResultSetMetaData.class);
        when(resultSet.getMetaData()).thenReturn(metadata);
        when(metadata.getColumnCount()).thenReturn(columns.length);
        for (int i = 0; i < columns.length; i++) {
            when(metadata.getColumnName(i + 1)).thenReturn(columns[i]);
        }
        org.mockito.Mockito.doAnswer(invocation -> {
            RowCallbackHandler callback = invocation.getArgument(1);
            callback.processRow(resultSet);
            return null;
        }).when(jdbc).query(eq(metadataSql), any(RowCallbackHandler.class));
    }

    private MigrationExecuteDTO dataOnlyDto() {
        MigrationExecuteDTO dto = new MigrationExecuteDTO();
        dto.setSourceConnectionId(1L);
        dto.setSourceDatabase("source_db");
        dto.setTargetConnectionId(2L);
        dto.setTargetDatabase("target_db");
        dto.setTables(List.of("users"));
        dto.setMigrateStructure(false);
        dto.setMigrateData(true);
        dto.setBatchSize(2);
        dto.setConflictStrategy("SKIP");
        return dto;
    }

    private DataSource dataSource(long id, String dbType, String password) {
        DataSource dataSource = new DataSource();
        dataSource.setId(id);
        dataSource.setName("ds-" + id);
        dataSource.setDbType(dbType);
        dataSource.setHost("db-" + id + ".example");
        dataSource.setPort(3306);
        dataSource.setDatabaseName("configured_db");
        dataSource.setUsername("user-" + id);
        dataSource.setPassword(password);
        return dataSource;
    }

    private Map<String, Object> row(int id, String name) {
        Map<String, Object> row = new LinkedHashMap<>();
        row.put("id", id);
        row.put("name", name);
        return row;
    }
}
