package com.magicsqlai.service.impl;

import com.magicsqlai.common.BusinessException;
import com.magicsqlai.entity.DataSource;
import com.magicsqlai.mapper.DataSourceMapper;
import com.magicsqlai.service.MetadataService;
import com.magicsqlai.vo.TableVO;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;

import java.sql.SQLException;
import java.util.List;

import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyLong;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

class DataDictionaryServiceExecutionTest {

    private MetadataService metadataService;
    private DataSourceMapper dataSourceMapper;
    private DataDictionaryServiceImpl service;

    @BeforeEach
    void setUp() {
        metadataService = mock(MetadataService.class);
        dataSourceMapper = mock(DataSourceMapper.class);
        service = new DataDictionaryServiceImpl(metadataService, dataSourceMapper);

        DataSource dataSource = new DataSource();
        dataSource.setId(7L);
        dataSource.setName("真实数据源 * 主");
        when(dataSourceMapper.selectById(7L)).thenReturn(dataSource);
    }

    @Test
    void markdownEscapesAllMetadataSectionsAndKeepsRequestedTableScope() throws Exception {
        TableVO detail = tableDetail("order|detail", "订单 * 注释\n第二行");
        when(metadataService.getTableDetail(7L, "sales", "public|v1", "order|detail")).thenReturn(detail);

        String markdown = service.generateDictionary(
                7L, "sales", "public|v1", List.of("order|detail", "order|detail", ""), "markdown");

        assertTrue(markdown.contains("真实数据源 \\* 主 / sales / public\\|v1"));
        assertTrue(markdown.contains("## order\\|detail — 订单 \\* 注释 第二行"));
        assertTrue(markdown.contains("amount\\|gross | DECIMAL\\(12,2\\)"));
        assertTrue(markdown.contains("0\\|1"));
        assertTrue(markdown.contains("金额 \\[元\\] 说明"));
        assertTrue(markdown.contains("idx\\|amount"));
        assertTrue(markdown.contains("fk\\|customer"));
        assertTrue(markdown.contains("customer\\|base"));
        assertTrue(markdown.contains("ck\\|positive"));
        assertFalse(markdown.contains("another_table"));
        verify(metadataService, never()).getTables(7L, "sales", "public|v1");
        verify(metadataService).getTableDetail(7L, "sales", "public|v1", "order|detail");
    }

    @Test
    void htmlEscapesSpecialCharactersAndDeclaresUtf8() throws Exception {
        TableVO detail = tableDetail("orders<2026>", "<&\"'>");
        when(metadataService.getTableDetail(7L, "sales", null, "orders<2026>")).thenReturn(detail);

        String html = service.generateDictionary(7L, "sales", null, List.of("orders<2026>"), "html");

        assertTrue(html.startsWith("<!DOCTYPE html>"));
        assertTrue(html.contains("<meta charset=\"UTF-8\">"));
        assertTrue(html.contains("orders&lt;2026&gt;"));
        assertTrue(html.contains("&lt;&amp;&quot;&#39;&gt;"));
        assertFalse(html.contains("<h2>orders<2026>"));
    }

    @Test
    void metadataFailureAbortsInsteadOfReturningPartialDictionary() throws Exception {
        when(metadataService.getTableDetail(7L, "sales", null, "broken_table"))
                .thenThrow(new SQLException("metadata boom"));

        BusinessException error = assertThrows(BusinessException.class,
                () -> service.generateDictionary(7L, "sales", null, List.of("broken_table"), "html"));

        assertTrue(error.getMessage().contains("broken_table"));
        assertTrue(error.getMessage().contains("metadata boom"));
    }

    @Test
    void unknownFormatFailsExplicitly() {
        BusinessException error = assertThrows(BusinessException.class,
                () -> service.generateDictionary(7L, "sales", null, List.of("orders"), "pdf"));
        assertTrue(error.getMessage().contains("pdf"));
    }

    /**
     * 数据库节点右键的「数据字典」不传表名，走 getTables 兜底拉全库表清单。
     * 这条路径此前只有 never() 的反向断言，正向没覆盖过：一旦兜底把 schemaName
     * 丢掉或漏查，用户点出来的就是一份空字典，而且不报错。
     */
    @Test
    void emptyTableListFallsBackToFullDatabaseScopeAndKeepsSchema() throws Exception {
        when(metadataService.getTables(7L, "sales", "public"))
                .thenReturn(List.of("orders", "customers"));
        when(metadataService.getTableDetail(7L, "sales", "public", "orders"))
                .thenReturn(tableDetail("orders", "订单表"));
        when(metadataService.getTableDetail(7L, "sales", "public", "customers"))
                .thenReturn(tableDetail("customers", "客户表"));

        String markdown = service.generateDictionary(7L, "sales", "public", List.of(), "markdown");

        assertTrue(markdown.contains("## orders"), markdown);
        assertTrue(markdown.contains("## customers"), markdown);
        // schemaName 必须原样透传给 getTables，否则库级作用域会退化成默认 schema
        verify(metadataService).getTables(7L, "sales", "public");
        verify(metadataService).getTableDetail(7L, "sales", "public", "orders");
        verify(metadataService).getTableDetail(7L, "sales", "public", "customers");
    }

    /** null 表名列表与空列表同义，同样兜底到全库。 */
    @Test
    void nullTableListAlsoFallsBackToFullDatabaseScope() throws Exception {
        when(metadataService.getTables(7L, "sales", null)).thenReturn(List.of("orders"));
        when(metadataService.getTableDetail(7L, "sales", null, "orders"))
                .thenReturn(tableDetail("orders", "订单表"));

        String html = service.generateDictionary(7L, "sales", null, null, "html");

        assertTrue(html.contains("orders"), html);
        verify(metadataService).getTables(7L, "sales", null);
    }

    /**
     * 兜底拿到空表清单时不能静默产出一份"看起来正常"的空字典 —— 至少要保留
     * 库名表头，让用户看得出是这个库真的没表，而不是导出坏了。
     */
    @Test
    void emptyDatabaseStillRendersHeaderInsteadOfBlankFile() throws Exception {
        when(metadataService.getTables(7L, "empty_db", null)).thenReturn(List.of());

        String markdown = service.generateDictionary(7L, "empty_db", null, List.of(), "markdown");

        // markdown 口径下下划线会被 escMd 转义成 `empty\_db`
        assertTrue(markdown.contains("empty\\_db"), markdown);
        assertFalse(markdown.isBlank());
        verify(metadataService, never()).getTableDetail(anyLong(), any(), any(), any());
    }

    private TableVO tableDetail(String tableName, String tableComment) {
        TableVO.ColumnVO column = new TableVO.ColumnVO();
        column.setColumnName("amount|gross");
        column.setDataType("DECIMAL");
        column.setColumnSize(12);
        column.setDecimalDigits(2);
        column.setNullable(false);
        column.setDefaultValue("0|1");
        column.setColumnComment("金额 [元]\n说明");
        column.setPrimaryKey(true);

        TableVO.IndexVO index = new TableVO.IndexVO();
        index.setIndexName("idx|amount");
        index.setUnique(true);
        index.setColumnNames(List.of("amount|gross"));

        TableVO.ForeignKeyVO foreignKey = new TableVO.ForeignKeyVO();
        foreignKey.setConstraintName("fk|customer");
        foreignKey.setColumnName("amount|gross");
        foreignKey.setReferencedTableName("customer|base");
        foreignKey.setReferencedColumnName("id|pk");

        TableVO.CheckConstraintVO check = new TableVO.CheckConstraintVO();
        check.setConstraintName("ck|positive");
        check.setCheckClause("amount|gross > 0");

        TableVO table = new TableVO();
        table.setTableName(tableName);
        table.setTableComment(tableComment);
        table.setColumns(List.of(column));
        table.setIndices(List.of(index));
        table.setForeignKeys(List.of(foreignKey));
        table.setCheckConstraints(List.of(check));
        return table;
    }
}
