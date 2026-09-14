package com.magicsqlai.service.impl;

import com.magicsqlai.common.BusinessException;
import com.magicsqlai.entity.DataSource;
import com.magicsqlai.mapper.DataSourceMapper;
import com.magicsqlai.service.MetadataService;
import com.magicsqlai.vo.SchemaCompareResultVO;
import com.magicsqlai.vo.TableVO;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;

import java.lang.reflect.Method;
import java.util.List;

import static org.junit.jupiter.api.Assertions.*;

/**
 * SchemaCompareServiceImpl 单元测试。
 * 重点验证 compareTables 现在也比对外键:FK 不同的表不再被误报 UNCHANGED,
 * 且生成标准 ADD/DROP 外键的同步 SQL。
 */
class SchemaCompareServiceImplTest {

    private MetadataService metadataService;
    private DataSourceMapper dataSourceMapper;
    private SchemaCompareServiceImpl service;

    @BeforeEach
    void setUp() {
        metadataService = org.mockito.Mockito.mock(MetadataService.class);
        dataSourceMapper = org.mockito.Mockito.mock(DataSourceMapper.class);
        service = new SchemaCompareServiceImpl(metadataService, dataSourceMapper);
    }

    private TableVO.ColumnVO col(String name, String type) {
        TableVO.ColumnVO c = new TableVO.ColumnVO();
        c.setColumnName(name);
        c.setDataType(type);
        return c;
    }

    private TableVO.ForeignKeyVO fk(String constraint, String col, String refTable, String refCol) {
        TableVO.ForeignKeyVO f = new TableVO.ForeignKeyVO();
        f.setConstraintName(constraint);
        f.setColumnName(col);
        f.setReferencedTableName(refTable);
        f.setReferencedColumnName(refCol);
        return f;
    }

    private TableVO table(List<TableVO.ForeignKeyVO> fks) {
        TableVO t = new TableVO();
        t.setColumns(List.of(col("id", "INT"), col("dept_id", "INT")));
        t.setIndices(List.of());
        t.setForeignKeys(fks);
        return t;
    }

    @SuppressWarnings("unchecked")
    private SchemaCompareResultVO.TableDiff invokeCompareTables(TableVO src, TableVO tgt) throws Exception {
        Method m = SchemaCompareServiceImpl.class.getDeclaredMethod(
                "compareTables", String.class, TableVO.class, TableVO.class, String.class);
        m.setAccessible(true);
        return (SchemaCompareResultVO.TableDiff) m.invoke(service, "emp", src, tgt, "MYSQL");
    }

    @Test
    void compare_sourceTableListPermissionFailure_reportsActionableError() throws Exception {
        stubTypes("POSTGRESQL", "POSTGRESQL");
        org.mockito.Mockito.when(metadataService.getTables(1L, "src", "public"))
                .thenThrow(new RuntimeException("permission denied for schema public"));

        BusinessException ex = assertThrows(BusinessException.class,
                () -> service.compare(1L, "src", "public", 2L, "tgt", "public"));

        assertTrue(ex.getMessage().contains("读取源端表列表失败"), ex.getMessage());
        assertTrue(ex.getMessage().contains("可能缺少数据库读取权限"), ex.getMessage());
    }

    @Test
    void compare_targetTableListPermissionFailure_reportsActionableError() throws Exception {
        stubTypes("POSTGRESQL", "POSTGRESQL");
        org.mockito.Mockito.when(metadataService.getTables(1L, "src", "public"))
                .thenReturn(List.of());
        org.mockito.Mockito.when(metadataService.getTables(2L, "tgt", "public"))
                .thenThrow(new RuntimeException("permission denied for schema public"));

        BusinessException ex = assertThrows(BusinessException.class,
                () -> service.compare(1L, "src", "public", 2L, "tgt", "public"));

        assertTrue(ex.getMessage().contains("读取目标端表列表失败"), ex.getMessage());
        assertTrue(ex.getMessage().contains("可能缺少数据库读取权限"), ex.getMessage());
    }

    private void stubTypes(String sourceType, String targetType) {
        DataSource source = new DataSource();
        source.setId(1L);
        source.setDbType(sourceType);
        DataSource target = new DataSource();
        target.setId(2L);
        target.setDbType(targetType);
        org.mockito.Mockito.when(dataSourceMapper.selectById(1L)).thenReturn(source);
        org.mockito.Mockito.when(dataSourceMapper.selectById(2L)).thenReturn(target);
    }

    @Test
    void compareTables_fkOnlyDifference_isNotReportedUnchanged() throws Exception {
        // 源有 FK,目标无 → 不能报 UNCHANGED,且同步 SQL 应含 ADD FOREIGN KEY
        TableVO src = table(List.of(fk("fk_dept", "dept_id", "dept", "id")));
        TableVO tgt = table(List.of());

        SchemaCompareResultVO.TableDiff diff = invokeCompareTables(src, tgt);

        assertEquals(SchemaCompareResultVO.DiffType.MODIFIED, diff.getType());
        assertTrue(diff.getAlterSql().contains("ADD CONSTRAINT `fk_dept`"), diff.getAlterSql());
        assertTrue(diff.getAlterSql().contains("FOREIGN KEY (`dept_id`)"), diff.getAlterSql());
    }

    @Test
    void compareTables_targetHasExtraFk_generatesDrop() throws Exception {
        TableVO src = table(List.of());
        TableVO tgt = table(List.of(fk("fk_dept", "dept_id", "dept", "id")));

        SchemaCompareResultVO.TableDiff diff = invokeCompareTables(src, tgt);

        assertEquals(SchemaCompareResultVO.DiffType.MODIFIED, diff.getType());
        assertTrue(diff.getAlterSql().contains("DROP FOREIGN KEY `fk_dept`"), diff.getAlterSql());
    }

    @Test
    void compareTables_identicalFks_reportedUnchanged() throws Exception {
        TableVO src = table(List.of(fk("fk_dept", "dept_id", "dept", "id")));
        // 约束名不同但语义相同(列→引用表.列),应视为无差异
        TableVO tgt = table(List.of(fk("other_name", "dept_id", "dept", "id")));

        SchemaCompareResultVO.TableDiff diff = invokeCompareTables(src, tgt);

        assertEquals(SchemaCompareResultVO.DiffType.UNCHANGED, diff.getType());
        assertEquals("", diff.getAlterSql());
    }
}
