package com.magicsqlai.service.impl;

import com.magicsqlai.dto.SyncScriptDTO;
import com.magicsqlai.entity.DataSource;
import com.magicsqlai.mapper.DataSourceMapper;
import com.magicsqlai.service.DataSourcePasswordCrypto;
import com.magicsqlai.service.MetadataService;
import com.magicsqlai.vo.SyncScriptResultVO;
import com.magicsqlai.vo.TableVO;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;

import java.util.List;

import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.Mockito.*;

class SyncServiceImplTest {

    private MetadataService metadataService;
    private DataSourceMapper dataSourceMapper;
    private SyncServiceImpl service;

    @BeforeEach
    void setUp() {
        metadataService = mock(MetadataService.class);
        dataSourceMapper = mock(DataSourceMapper.class);
        service = new SyncServiceImpl(metadataService, dataSourceMapper, mock(DataSourcePasswordCrypto.class));
    }

    @Test
    void postgresCreateIndexAndForeignKeyScriptsUseOnlyTargetSchemaAndEscapeIdentifiers() throws Exception {
        stubTargetType("POSTGRESQL");
        SyncScriptDTO dto = dto("Source Schema", "Target \"Schema", List.of("Child \"Table", "Parent Table"));
        when(metadataService.getTables(1L, "source_db", "Source Schema"))
                .thenReturn(List.of("Child \"Table", "Parent Table"));
        when(metadataService.getTables(2L, "target_db", "Target \"Schema"))
                .thenReturn(List.of());

        TableVO child = table(
                List.of(column("id", "INTEGER", true, false, null),
                        column("parent id", "INTEGER", false, true, null)),
                List.of(index("idx \"child", false, "parent id")),
                List.of(foreignKey("fk \"parent", "parent id", "Parent Table", "id")));
        TableVO parent = table(List.of(column("id", "INTEGER", true, false, null)), List.of(), List.of());
        when(metadataService.getTableDetail(1L, "source_db", "Source Schema", "Child \"Table"))
                .thenReturn(child);
        when(metadataService.getTableDetail(1L, "source_db", "Source Schema", "Parent Table"))
                .thenReturn(parent);

        SyncScriptResultVO result = service.generateSyncScripts(dto);
        String fullSql = result.getScripts().stream().map(SyncScriptResultVO.ScriptItem::getSql)
                .reduce("", String::concat);

        assertTrue(fullSql.contains("CREATE TABLE \"Target \"\"Schema\".\"Child \"\"Table\""));
        assertTrue(fullSql.contains("CREATE INDEX \"idx \"\"child\" ON \"Target \"\"Schema\".\"Child \"\"Table\" (\"parent id\");"));
        assertTrue(fullSql.contains("ALTER TABLE \"Target \"\"Schema\".\"Child \"\"Table\" ADD CONSTRAINT \"fk \"\"parent\" FOREIGN KEY (\"parent id\") REFERENCES \"Target \"\"Schema\".\"Parent Table\" (\"id\")"));
        assertFalse(fullSql.contains("\"Source Schema\"."));
        assertFalse(fullSql.contains("\"public\"."));

        int parentCreate = fullSql.indexOf("CREATE TABLE \"Target \"\"Schema\".\"Parent Table\"");
        int foreignKeyAlter = fullSql.indexOf("ADD CONSTRAINT \"fk \"\"parent\"");
        assertTrue(parentCreate >= 0 && foreignKeyAlter > parentCreate,
                "FK 必须在所有目标表 CREATE 后生成，保证脚本可在独立 session 顺序执行");
        verify(metadataService).getTables(1L, "source_db", "Source Schema");
        verify(metadataService).getTables(2L, "target_db", "Target \"Schema");
    }

    @Test
    void compareStructure_reportsSourceDetailPermissionWarningInsteadOfSilentlyDroppingIt() throws Exception {
        stubTargetType("POSTGRESQL");
        DataSource source = new DataSource();
        source.setId(1L);
        source.setDbType("POSTGRESQL");
        when(dataSourceMapper.selectById(1L)).thenReturn(source);
        when(metadataService.getTables(1L, "source_db", "source_schema")).thenReturn(List.of("source_only"));
        when(metadataService.getTables(2L, "target_db", "target_schema")).thenReturn(List.of());
        when(metadataService.getTableDetail(1L, "source_db", "source_schema", "source_only"))
                .thenThrow(new RuntimeException("permission denied for relation source_only"));

        com.magicsqlai.dto.SyncCompareDTO dto = new com.magicsqlai.dto.SyncCompareDTO();
        dto.setSourceDataSourceId(1L);
        dto.setSourceDatabaseName("source_db");
        dto.setSourceSchemaName("source_schema");
        dto.setTargetDataSourceId(2L);
        dto.setTargetDatabaseName("target_db");
        dto.setTargetSchemaName("target_schema");

        var result = service.compareStructure(dto);

        assertTrue(result.isPartial());
        assertEquals(1, result.getWarnings().size());
        assertTrue(result.getWarnings().get(0).contains("源端"));
        assertTrue(result.getWarnings().get(0).contains("source_only"));
        assertTrue(result.getWarnings().get(0).contains("permission denied"));
        assertEquals("ADD", result.getTableDiffs().get(0).getDiffType());
    }

    @Test
    void compareStructure_reportsTargetDetailPermissionWarningInsteadOfSilentlyDroppingIt() throws Exception {
        stubTargetType("MYSQL");
        DataSource source = new DataSource();
        source.setId(1L);
        source.setDbType("MYSQL");
        when(dataSourceMapper.selectById(1L)).thenReturn(source);
        when(metadataService.getTables(1L, "source_db", null)).thenReturn(List.of());
        when(metadataService.getTables(2L, "target_db", null)).thenReturn(List.of("target_only"));
        when(metadataService.getTableDetail(2L, "target_db", null, "target_only"))
                .thenThrow(new RuntimeException("SELECT command denied"));

        com.magicsqlai.dto.SyncCompareDTO dto = new com.magicsqlai.dto.SyncCompareDTO();
        dto.setSourceDataSourceId(1L);
        dto.setSourceDatabaseName("source_db");
        dto.setTargetDataSourceId(2L);
        dto.setTargetDatabaseName("target_db");

        var result = service.compareStructure(dto);

        assertTrue(result.isPartial());
        assertTrue(result.getWarnings().get(0).contains("目标端"));
        assertTrue(result.getWarnings().get(0).contains("target_only"));
        assertTrue(result.getWarnings().get(0).contains("SELECT command denied"));
        assertEquals("DROP", result.getTableDiffs().get(0).getDiffType());
    }

    @Test
    void postgresDropTableScriptTargetsSelectedSchemaNotSourceOrPublicTwin() throws Exception {
        stubTargetType("POSTGRESQL");
        SyncScriptDTO dto = dto("source_twin", "target_twin", List.of("Same \"Table"));
        when(metadataService.getTables(1L, "source_db", "source_twin")).thenReturn(List.of());
        when(metadataService.getTables(2L, "target_db", "target_twin")).thenReturn(List.of("Same \"Table"));

        SyncScriptResultVO result = service.generateSyncScripts(dto);

        assertEquals(List.of("DROP TABLE \"target_twin\".\"Same \"\"Table\";\n"),
                result.getScripts().stream().map(SyncScriptResultVO.ScriptItem::getSql).toList());
        assertFalse(result.getFullScript().contains("\"source_twin\"."));
        assertFalse(result.getFullScript().contains("\"public\"."));
    }

    @Test
    void postgresAlterDropIndexAndForeignKeyDiffScriptsAreTargetQualified() throws Exception {
        stubTargetType("POSTGRESQL");
        SyncScriptDTO dto = dto("source_twin", "target_twin", List.of("Same Table"));
        when(metadataService.getTables(1L, "source_db", "source_twin")).thenReturn(List.of("Same Table"));
        when(metadataService.getTables(2L, "target_db", "target_twin")).thenReturn(List.of("Same Table"));

        TableVO source = table(
                List.of(column("id", "BIGINT", true, false, "7"),
                        column("new \"column", "TEXT", false, true, null)),
                List.of(index("idx \"new", true, "new \"column")),
                List.of(foreignKey("fk \"new", "id", "Parent Table", "id")));
        TableVO target = table(
                List.of(column("id", "INTEGER", true, true, "1"),
                        column("old column", "TEXT", false, true, null)),
                List.of(index("idx old", false, "old column")),
                List.of(foreignKey("fk old", "id", "Legacy Parent", "id")));
        when(metadataService.getTableDetail(1L, "source_db", "source_twin", "Same Table")).thenReturn(source);
        when(metadataService.getTableDetail(2L, "target_db", "target_twin", "Same Table")).thenReturn(target);

        SyncScriptResultVO result = service.generateSyncScripts(dto);
        String fullSql = result.getScripts().stream().map(SyncScriptResultVO.ScriptItem::getSql)
                .reduce("", String::concat);

        assertTrue(fullSql.contains("ALTER TABLE \"target_twin\".\"Same Table\" DROP CONSTRAINT \"fk old\";"));
        assertTrue(fullSql.contains("ALTER TABLE \"target_twin\".\"Same Table\" ADD COLUMN \"new \"\"column\" TEXT;"));
        assertTrue(fullSql.contains("ALTER TABLE \"target_twin\".\"Same Table\" DROP COLUMN \"old column\";"));
        assertTrue(fullSql.contains("ALTER TABLE \"target_twin\".\"Same Table\" ALTER COLUMN \"id\" TYPE BIGINT;"));
        assertTrue(fullSql.contains("DROP INDEX \"target_twin\".\"idx old\";"));
        assertTrue(fullSql.contains("CREATE UNIQUE INDEX \"idx \"\"new\" ON \"target_twin\".\"Same Table\" (\"new \"\"column\");"));
        assertTrue(fullSql.contains("ALTER TABLE \"target_twin\".\"Same Table\" ADD CONSTRAINT \"fk \"\"new\" FOREIGN KEY (\"id\") REFERENCES \"target_twin\".\"Parent Table\" (\"id\")"));
        assertFalse(fullSql.contains("\"source_twin\"."));
        assertFalse(fullSql.contains("\"public\"."));
        assertTrue(fullSql.indexOf("DROP CONSTRAINT \"fk old\"") < fullSql.indexOf("DROP COLUMN \"old column\""));
        assertTrue(fullSql.indexOf("ADD CONSTRAINT \"fk \"\"new\"") > fullSql.indexOf("CREATE UNIQUE INDEX"));
    }

    @Test
    void postgresRejectsScriptGenerationWithoutTargetSchema() throws Exception {
        stubTargetType("POSTGRESQL");
        SyncScriptDTO dto = dto("source_schema", null, List.of("same_table"));

        com.magicsqlai.common.BusinessException error = assertThrows(
                com.magicsqlai.common.BusinessException.class,
                () -> service.generateSyncScripts(dto));

        assertTrue(error.getMessage().contains("必须指定目标 schema"));
        verify(metadataService, never()).getTables(anyLong(), any(), any());
    }

    @Test
    void mysqlKeepsExistingUnqualifiedObjectBehavior() throws Exception {
        stubTargetType("MYSQL");
        SyncScriptDTO dto = dto("source_schema", "target_schema", List.of("same_table"));
        when(metadataService.getTables(1L, "source_db", "source_schema")).thenReturn(List.of("same_table"));
        when(metadataService.getTables(2L, "target_db", "target_schema")).thenReturn(List.of());
        when(metadataService.getTableDetail(1L, "source_db", "source_schema", "same_table"))
                .thenReturn(table(List.of(column("id", "INT", true, false, null)),
                        List.of(index("idx_id", false, "id")), List.of()));

        String fullSql = service.generateSyncScripts(dto).getFullScript();

        assertTrue(fullSql.contains("CREATE TABLE `same_table`"));
        assertTrue(fullSql.contains("CREATE INDEX `idx_id` ON `same_table` (`id`)"));
        assertFalse(fullSql.contains("`target_schema`."));
    }

    private void stubTargetType(String dbType) {
        DataSource target = new DataSource();
        target.setId(2L);
        target.setDbType(dbType);
        when(dataSourceMapper.selectById(2L)).thenReturn(target);
    }

    private SyncScriptDTO dto(String sourceSchema, String targetSchema, List<String> tables) {
        SyncScriptDTO dto = new SyncScriptDTO();
        dto.setSourceDataSourceId(1L);
        dto.setSourceDatabaseName("source_db");
        dto.setSourceSchemaName(sourceSchema);
        dto.setTargetDataSourceId(2L);
        dto.setTargetDatabaseName("target_db");
        dto.setTargetSchemaName(targetSchema);
        dto.setTableNames(tables);
        return dto;
    }

    private TableVO table(List<TableVO.ColumnVO> columns, List<TableVO.IndexVO> indexes,
                          List<TableVO.ForeignKeyVO> foreignKeys) {
        TableVO table = new TableVO();
        table.setColumns(columns);
        table.setIndices(indexes);
        table.setForeignKeys(foreignKeys);
        return table;
    }

    private TableVO.ColumnVO column(String name, String type, boolean primaryKey, boolean nullable,
                                    String defaultValue) {
        TableVO.ColumnVO column = new TableVO.ColumnVO();
        column.setColumnName(name);
        column.setDataType(type);
        column.setPrimaryKey(primaryKey);
        column.setNullable(nullable);
        column.setDefaultValue(defaultValue);
        return column;
    }

    private TableVO.IndexVO index(String name, boolean unique, String... columns) {
        TableVO.IndexVO index = new TableVO.IndexVO();
        index.setIndexName(name);
        index.setUnique(unique);
        index.setPrimaryKey(false);
        index.setColumnNames(List.of(columns));
        return index;
    }

    private TableVO.ForeignKeyVO foreignKey(String name, String column, String referencedTable,
                                            String referencedColumn) {
        TableVO.ForeignKeyVO foreignKey = new TableVO.ForeignKeyVO();
        foreignKey.setConstraintName(name);
        foreignKey.setColumnName(column);
        foreignKey.setReferencedTableName(referencedTable);
        foreignKey.setReferencedColumnName(referencedColumn);
        foreignKey.setUpdateRule(3);
        foreignKey.setDeleteRule(0);
        return foreignKey;
    }
}
