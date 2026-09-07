package com.magicsqlai.service.impl;

import com.magicsqlai.entity.DataSource;
import com.magicsqlai.mapper.DataSourceMapper;
import com.magicsqlai.service.MetadataService;
import com.magicsqlai.vo.SchemaCompareResultVO;
import com.magicsqlai.vo.TableVO;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;

import java.util.List;

import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;
import static org.mockito.Mockito.*;

class SchemaComparePostgresSchemaTest {

    private MetadataService metadataService;
    private DataSourceMapper dataSourceMapper;
    private SchemaCompareServiceImpl service;

    @BeforeEach
    void setUp() {
        metadataService = mock(MetadataService.class);
        dataSourceMapper = mock(DataSourceMapper.class);
        service = new SchemaCompareServiceImpl(metadataService, dataSourceMapper);
    }

    @Test
    void postgresCompareRoutesMetadataAndQualifiesEveryTargetObject() throws Exception {
        stubDbTypes("POSTGRESQL", "POSTGRESQL");
        String sourceSchema = "Source \"Schema\"";
        String targetSchema = "Target \"Schema\"";
        String commonTable = "Order \"Detail\"";
        String sourceOnly = "Source \"Only\"";
        String targetOnly = "Target \"Only\"";

        when(metadataService.getTables(1L, "source_db", sourceSchema))
                .thenReturn(List.of(commonTable, sourceOnly));
        when(metadataService.getTables(2L, "target_db", targetSchema))
                .thenReturn(List.of(commonTable, targetOnly));

        TableVO sourceCommon = table(commonTable,
                List.of(column("id", "INT"), column("New \"Column\"", "BIGINT")),
                List.of(index("IX \"Added\"", false, "New \"Column\""),
                        index("IX \"Changed\"", true, "New \"Column\"")),
                List.of(foreignKey("FK \"Customer\"", "id", "Customer \"Master\"", "id")));
        TableVO targetCommon = table(commonTable,
                List.of(column("id", "INT")),
                List.of(index("IX \"Changed\"", false, "id"),
                        index("IX \"Dropped\"", false, "id")),
                List.of(foreignKey("FK \"Legacy\"", "id", "Legacy \"Master\"", "id")));
        TableVO sourceOnlyDetail = table(sourceOnly,
                List.of(column("id", "INT")),
                List.of(index("IX Source Only", false, "id")),
                List.of(foreignKey("FK Source Only", "id", "Customer \"Master\"", "id")));

        when(metadataService.getTableDetail(1L, "source_db", sourceSchema, sourceOnly))
                .thenReturn(sourceOnlyDetail);
        when(metadataService.getTableDetail(1L, "source_db", sourceSchema, commonTable))
                .thenReturn(sourceCommon);
        when(metadataService.getTableDetail(2L, "target_db", targetSchema, commonTable))
                .thenReturn(targetCommon);

        SchemaCompareResultVO result = service.compare(
                1L, "source_db", sourceSchema,
                2L, "target_db", targetSchema);

        verify(metadataService).getTables(1L, "source_db", sourceSchema);
        verify(metadataService).getTables(2L, "target_db", targetSchema);
        verify(metadataService).getTableDetail(1L, "source_db", sourceSchema, sourceOnly);
        verify(metadataService).getTableDetail(1L, "source_db", sourceSchema, commonTable);
        verify(metadataService).getTableDetail(2L, "target_db", targetSchema, commonTable);

        String sql = result.getSyncSql();
        String targetCommonName = "\"Target \"\"Schema\"\"\".\"Order \"\"Detail\"\"\"";
        assertTrue(sql.contains("CREATE TABLE \"Target \"\"Schema\"\"\".\"Source \"\"Only\"\"\""), sql);
        assertTrue(sql.contains("DROP TABLE \"Target \"\"Schema\"\"\".\"Target \"\"Only\"\"\";"), sql);
        assertTrue(sql.contains("ALTER TABLE " + targetCommonName
                + " ADD COLUMN \"New \"\"Column\"\"\" BIGINT;"), sql);
        assertTrue(sql.contains("CREATE INDEX \"IX \"\"Added\"\"\" ON " + targetCommonName), sql);
        assertTrue(sql.contains("DROP INDEX \"Target \"\"Schema\"\"\".\"IX \"\"Dropped\"\"\";"), sql);
        assertTrue(sql.contains("CREATE UNIQUE INDEX \"IX \"\"Changed\"\"\" ON " + targetCommonName), sql);
        assertTrue(sql.contains("ALTER TABLE " + targetCommonName
                + " ADD CONSTRAINT \"FK \"\"Customer\"\"\""), sql);
        assertTrue(sql.contains("REFERENCES \"Target \"\"Schema\"\"\".\"Customer \"\"Master\"\"\" (\"id\")"), sql);
        assertTrue(sql.contains("ALTER TABLE " + targetCommonName
                + " DROP CONSTRAINT \"FK \"\"Legacy\"\"\";"), sql);
        assertTrue(sql.contains("CREATE INDEX \"IX Source Only\" ON \"Target \"\"Schema\"\"\".\"Source \"\"Only\"\"\""), sql);
        assertFalse(sql.contains("\"Source \"\"Schema\"\"\"."), sql);
        assertFalse(sql.contains("\"public\"."), sql);
        assertFalse(sql.contains("ALTER TABLE \"Order \"\"Detail\"\"\""), sql);
    }

    @Test
    void postgresCompareRejectsMissingSchemaInsteadOfUsingSearchPath() {
        stubDbTypes("POSTGRESQL", "POSTGRESQL");

        assertThrows(IllegalArgumentException.class, () -> service.compare(
                1L, "source_db", null,
                2L, "target_db", "target_schema"));
        verifyNoInteractions(metadataService);
    }

    @Test
    void mysqlCompareKeepsExistingUnqualifiedDdl() throws Exception {
        stubDbTypes("MYSQL", "MYSQL");
        when(metadataService.getTables(1L, "source_db", null)).thenReturn(List.of("orders"));
        when(metadataService.getTables(2L, "target_db", null)).thenReturn(List.of("orders"));
        TableVO source = table("orders", List.of(column("id", "INT"), column("note", "VARCHAR")),
                List.of(), List.of());
        TableVO target = table("orders", List.of(column("id", "INT")), List.of(), List.of());
        when(metadataService.getTableDetail(1L, "source_db", null, "orders")).thenReturn(source);
        when(metadataService.getTableDetail(2L, "target_db", null, "orders")).thenReturn(target);

        String sql = service.compare(1L, "source_db", null, 2L, "target_db", null).getSyncSql();

        assertTrue(sql.contains("ALTER TABLE `orders` ADD COLUMN `note` VARCHAR;"), sql);
        assertFalse(sql.contains("target_db"), sql);
    }

    private void stubDbTypes(String sourceType, String targetType) {
        DataSource source = new DataSource();
        source.setId(1L);
        source.setDbType(sourceType);
        DataSource target = new DataSource();
        target.setId(2L);
        target.setDbType(targetType);
        when(dataSourceMapper.selectById(1L)).thenReturn(source);
        when(dataSourceMapper.selectById(2L)).thenReturn(target);
    }

    private TableVO table(String name, List<TableVO.ColumnVO> columns,
                          List<TableVO.IndexVO> indexes, List<TableVO.ForeignKeyVO> foreignKeys) {
        TableVO table = new TableVO();
        table.setTableName(name);
        table.setColumns(columns);
        table.setIndices(indexes);
        table.setForeignKeys(foreignKeys);
        return table;
    }

    private TableVO.ColumnVO column(String name, String type) {
        TableVO.ColumnVO column = new TableVO.ColumnVO();
        column.setColumnName(name);
        column.setDataType(type);
        column.setNullable(true);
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

    private TableVO.ForeignKeyVO foreignKey(String name, String column,
                                            String referencedTable, String referencedColumn) {
        TableVO.ForeignKeyVO foreignKey = new TableVO.ForeignKeyVO();
        foreignKey.setConstraintName(name);
        foreignKey.setColumnName(column);
        foreignKey.setReferencedTableName(referencedTable);
        foreignKey.setReferencedColumnName(referencedColumn);
        return foreignKey;
    }
}
