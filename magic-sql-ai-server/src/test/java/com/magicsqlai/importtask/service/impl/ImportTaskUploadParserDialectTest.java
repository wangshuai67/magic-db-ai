package com.magicsqlai.importtask.service.impl;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.magicsqlai.entity.DataSource;
import com.magicsqlai.importtask.dto.ImportTaskUploadDTO;
import com.magicsqlai.mapper.DataSourceMapper;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;

import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.ArrayList;
import java.util.List;

import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.Mockito.*;

/**
 * ImportTaskUploadParser 直传导入 INSERT 生成的方言级单测。
 * 方言差异集中在标识符引用（SqlIdentifierUtils.quoteId，upperCaseIds=true 默认）：
 * MySQL 反引号、PostgreSQL 双引号、SQLServer 方括号、Oracle 双引号且标识符转大写。
 * 值字面量（sqlValue）本身方言无关：布尔一律 1/0、字符串单引号翻倍 —— 见文末
 * postgres_jsonBoolean 用例锁定的现状。
 */
class ImportTaskUploadParserDialectTest {

    @TempDir
    Path tempDir;

    private DataSourceMapper dataSourceMapper;
    private ImportTaskUploadParser parser;

    @BeforeEach
    void setUp() {
        dataSourceMapper = mock(DataSourceMapper.class);
        parser = new ImportTaskUploadParser(new ObjectMapper(), dataSourceMapper);
    }

    private void stubDataSource(String dbType) {
        DataSource ds = new DataSource();
        ds.setId(1L);
        ds.setDbType(dbType);
        when(dataSourceMapper.selectById(1L)).thenReturn(ds);
    }

    /** 上传一个文件，收集所有批次的 SQL（本测试文件都很小，单批次）。 */
    private List<String> parse(String dbType, String schemaName, String importType, String content) throws Exception {
        stubDataSource(dbType);
        Path file = tempDir.resolve("upload-" + System.nanoTime() + ("JSON".equals(importType) ? ".json" : ".csv"));
        Files.writeString(file, content, StandardCharsets.UTF_8);

        ImportTaskUploadDTO request = new ImportTaskUploadDTO();
        request.setDataSourceId(1L);
        request.setTableName("users");
        request.setSchemaName(schemaName);
        request.setImportType(importType);

        List<String> sqls = new ArrayList<>();
        parser.streamBatches(file, request, () -> false, batch -> sqls.add(batch.getSql()));
        return sqls;
    }

    private String onlySql(List<String> sqls) {
        assertEquals(1, sqls.size(), "应恰好一个批次，实际: " + sqls.size());
        return sqls.get(0);
    }

    private static final String CSV = "id,name\n1,Alice\n2,O'Brien\n";

    // ── 四方言标识符引用差异 ─────────────────────────────────────────────────

    @Test
    void mysql_csv_backtickQuotedIdentifiers() throws Exception {
        assertEquals("INSERT INTO `users` (`id`, `name`) VALUES\n('1', 'Alice'),\n('2', 'O''Brien');",
                onlySql(parse("MYSQL", null, "CSV", CSV)));
    }

    @Test
    void postgres_csv_doubleQuotedWithSchemaQualifier() throws Exception {
        assertEquals("INSERT INTO \"public\".\"users\" (\"id\", \"name\") VALUES\n('1', 'Alice'),\n('2', 'O''Brien');",
                onlySql(parse("POSTGRESQL", "public", "CSV", CSV)));
    }

    @Test
    void sqlServer_csv_bracketQuotedWithSchemaQualifier() throws Exception {
        assertEquals("INSERT INTO [dbo].[users] ([id], [name]) VALUES\n('1', 'Alice'),\n('2', 'O''Brien');",
                onlySql(parse("SQLSERVER", "dbo", "CSV", CSV)));
    }

    @Test
    void oracle_csv_doubleQuotedAndUpperCasedIdentifiers() throws Exception {
        // quoteId 默认 upperCaseIds=true：Oracle 未引号标识符按大写存储，这里与元数据对齐
        assertEquals("INSERT INTO \"HR\".\"USERS\" (\"ID\", \"NAME\") VALUES\n('1', 'Alice'),\n('2', 'O''Brien');",
                onlySql(parse("ORACLE", "hr", "CSV", CSV)));
    }

    // ── JSON 路径：类型化值的字面量渲染（方言无关，锁定现状） ────────────────

    @Test
    void postgres_jsonBoolean_rendersTrueFalseLiteral() throws Exception {
        // PG 系 boolean 列不接受整数 1/0 字面量，必须写 TRUE/FALSE
        // （口径与 DataCompareServiceImpl.formatValue 一致）
        String json = "[{\"id\":1,\"active\":true},{\"id\":2,\"active\":false}]";
        assertEquals("INSERT INTO \"users\" (\"id\", \"active\") VALUES\n(1, TRUE),\n(2, FALSE);",
                onlySql(parse("POSTGRESQL", null, "JSON", json)));
    }

    @Test
    void mysql_jsonBoolean_rendersOneZeroLiteral() throws Exception {
        // 非 PG 系仍用 1/0：MySQL 的 TINYINT(1) 布尔列只认整数字面量
        String json = "[{\"id\":1,\"active\":true},{\"id\":2,\"active\":false}]";
        assertEquals("INSERT INTO `users` (`id`, `active`) VALUES\n(1, 1),\n(2, 0);",
                onlySql(parse("MYSQL", null, "JSON", json)));
    }

    @Test
    void mysql_jsonNumericAndNullLiterals() throws Exception {
        String json = "[{\"id\":1,\"price\":9.5,\"note\":null}]";
        assertEquals("INSERT INTO `users` (`id`, `price`, `note`) VALUES\n(1, 9.5, NULL);",
                onlySql(parse("MYSQL", null, "JSON", json)));
    }
}
