package com.magicsqlai.service.impl;

import com.magicsqlai.dto.DataCompareScriptDTO;
import com.magicsqlai.entity.DataSource;
import com.magicsqlai.mapper.DataSourceMapper;
import com.magicsqlai.service.DataSourcePasswordCrypto;
import com.magicsqlai.service.MetadataService;
import com.magicsqlai.vo.SyncScriptResultVO;
import com.magicsqlai.vo.TableVO;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;

import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.ArgumentMatchers.*;
import static org.mockito.Mockito.*;

/**
 * DataCompareServiceImpl.generateDataSyncScripts 的方言级单测。
 * 既有 DataCompareServiceImplTest 只覆盖了 MySQL 模式，这里锁定
 * Oracle（双引号引用、布尔 1/0、日期字面量）、SQLServer（方括号引用）、
 * PostgreSQL（双引号引用、布尔 TRUE/FALSE）三种目标方言的
 * INSERT / UPDATE / DELETE 完整 SQL 文本，以及各方言的标识符转义差异。
 */
class DataCompareSyncScriptDialectTest {

    private MetadataService metadataService;
    private DataSourceMapper dataSourceMapper;
    private DataCompareServiceImpl service;

    @BeforeEach
    void setUp() {
        metadataService = mock(MetadataService.class);
        dataSourceMapper = mock(DataSourceMapper.class);
        DataSourcePasswordCrypto passwordCrypto = mock(DataSourcePasswordCrypto.class);
        service = new DataCompareServiceImpl(metadataService, dataSourceMapper, passwordCrypto);
    }

    // ── helpers ─────────────────────────────────────────────────────────────

    private TableVO.ColumnVO col(String name, String type, boolean pk) {
        TableVO.ColumnVO c = new TableVO.ColumnVO();
        c.setColumnName(name);
        c.setDataType(type);
        c.setNullable(true);
        c.setPrimaryKey(pk);
        return c;
    }

    private DataSource dsOf(Long id, String dbType) {
        DataSource ds = new DataSource();
        ds.setId(id);
        ds.setDbType(dbType);
        return ds;
    }

    private Map<String, Object> mapOf(Object... kv) {
        Map<String, Object> m = new LinkedHashMap<>();
        for (int i = 0; i < kv.length; i += 2) m.put((String) kv[i], kv[i + 1]);
        return m;
    }

    private SyncScriptResultVO.ScriptItem findByType(SyncScriptResultVO r, String type) {
        return r.getScripts().stream().filter(s -> type.equals(s.getType())).findFirst().orElseThrow();
    }

    /** 按目标方言生成 ADDED/DELETED/MODIFIED 三条脚本。 */
    private SyncScriptResultVO generate(String dbType, List<TableVO.ColumnVO> columns,
                                        Map<String, Object> insertValues,
                                        Map<String, Object> deletePk,
                                        Map<String, Object> updateValues) throws Exception {
        when(dataSourceMapper.selectById(2L)).thenReturn(dsOf(2L, dbType));
        TableVO meta = new TableVO();
        meta.setColumns(columns);
        when(metadataService.getTableDetail(eq(2L), any(), any(), eq("t"))).thenReturn(meta);

        DataCompareScriptDTO dto = new DataCompareScriptDTO();
        dto.setTargetDataSourceId(2L);
        dto.setTargetSchemaName("target_schema");
        dto.setTableName("t");

        DataCompareScriptDTO.SelectedDiff added = new DataCompareScriptDTO.SelectedDiff();
        added.setDiffType("ADDED");
        added.setPkValues(deletePk);
        added.setSourceValues(insertValues);

        DataCompareScriptDTO.SelectedDiff deleted = new DataCompareScriptDTO.SelectedDiff();
        deleted.setDiffType("DELETED");
        deleted.setPkValues(deletePk);

        DataCompareScriptDTO.SelectedDiff modified = new DataCompareScriptDTO.SelectedDiff();
        modified.setDiffType("MODIFIED");
        modified.setPkValues(deletePk);
        modified.setSourceValues(updateValues);

        dto.setSelectedDiffs(List.of(added, deleted, modified));
        return service.generateDataSyncScripts(dto);
    }

    // ── Oracle：双引号引用，布尔 1/0，日期 'yyyy-MM-dd' 字面量 ────────────────

    @Test
    void oracle_insertDeleteUpdate_doubleQuotedWithNumericBoolean() throws Exception {
        List<TableVO.ColumnVO> columns = List.of(
                col("id", "NUMBER", true), col("name", "VARCHAR2", false),
                col("active", "NUMBER", false), col("created", "DATE", false));

        SyncScriptResultVO r = generate("ORACLE", columns,
                mapOf("id", 1, "name", "Alice", "active", true,
                        "created", java.sql.Date.valueOf("2024-01-15")),
                mapOf("id", 2),
                mapOf("id", 2, "name", "Carol"));

        // q() 走 SqlIdentifierUtils.quoteId(name, dbType, false)：保持元数据原大小写，不转大写
        assertEquals("INSERT INTO \"t\" (\"id\", \"name\", \"active\", \"created\") "
                        + "VALUES (1, 'Alice', 1, '2024-01-15')",
                findByType(r, "DATA_INSERT").getSql());
        assertEquals("DELETE FROM \"t\" WHERE \"id\" = 2", findByType(r, "DATA_DELETE").getSql());
        assertEquals("UPDATE \"t\" SET \"name\" = 'Carol' WHERE \"id\" = 2",
                findByType(r, "DATA_UPDATE").getSql());
    }

    @Test
    void oracle_booleanFalse_rendersZero() throws Exception {
        List<TableVO.ColumnVO> columns = List.of(
                col("id", "NUMBER", true), col("active", "NUMBER", false));

        SyncScriptResultVO r = generate("ORACLE", columns,
                mapOf("id", 1, "active", false),
                mapOf("id", 1),
                mapOf("id", 1, "active", false));

        assertEquals("INSERT INTO \"t\" (\"id\", \"active\") VALUES (1, 0)",
                findByType(r, "DATA_INSERT").getSql());
        assertEquals("UPDATE \"t\" SET \"active\" = 0 WHERE \"id\" = 1",
                findByType(r, "DATA_UPDATE").getSql());
    }

    // ── SQL Server：方括号引用，布尔 1/0 ──────────────────────────────────────

    @Test
    void sqlServer_insertDeleteUpdate_bracketQuoted() throws Exception {
        List<TableVO.ColumnVO> columns = List.of(
                col("id", "INT", true), col("name", "NVARCHAR", false), col("active", "BIT", false));

        SyncScriptResultVO r = generate("SQLSERVER", columns,
                mapOf("id", 1, "name", "Alice", "active", true),
                mapOf("id", 2),
                mapOf("id", 2, "name", "Carol"));

        assertEquals("INSERT INTO [t] ([id], [name], [active]) VALUES (1, 'Alice', 1)",
                findByType(r, "DATA_INSERT").getSql());
        assertEquals("DELETE FROM [t] WHERE [id] = 2", findByType(r, "DATA_DELETE").getSql());
        assertEquals("UPDATE [t] SET [name] = 'Carol' WHERE [id] = 2",
                findByType(r, "DATA_UPDATE").getSql());
    }

    // ── PostgreSQL：双引号引用，布尔 TRUE/FALSE ──────────────────────────────

    @Test
    void postgres_insertDeleteUpdate_doubleQuotedWithTrueFalse() throws Exception {
        List<TableVO.ColumnVO> columns = List.of(
                col("id", "INT", true), col("name", "VARCHAR", false), col("active", "BOOLEAN", false));

        SyncScriptResultVO r = generate("POSTGRESQL", columns,
                mapOf("id", 1, "name", "Alice", "active", true),
                mapOf("id", 2),
                mapOf("id", 2, "active", false));

        assertEquals("INSERT INTO \"target_schema\".\"t\" (\"id\", \"name\", \"active\") VALUES (1, 'Alice', TRUE)",
                findByType(r, "DATA_INSERT").getSql());
        assertEquals("DELETE FROM \"target_schema\".\"t\" WHERE \"id\" = 2", findByType(r, "DATA_DELETE").getSql());
        assertEquals("UPDATE \"target_schema\".\"t\" SET \"active\" = FALSE WHERE \"id\" = 2",
                findByType(r, "DATA_UPDATE").getSql());
    }

    // ── 跨方言通用字面量规则 ─────────────────────────────────────────────────

    @Test
    void stringValue_singleQuoteDoubledAcrossDialects() throws Exception {
        for (String dbType : List.of("ORACLE", "SQLSERVER", "POSTGRESQL")) {
            List<TableVO.ColumnVO> columns = List.of(
                    col("id", "INT", true), col("name", "VARCHAR", false));

            SyncScriptResultVO r = generate(dbType, columns,
                    mapOf("id", 1, "name", "O'Brien"),
                    mapOf("id", 1),
                    mapOf("id", 1, "name", "O'Brien"));

            assertTrue(findByType(r, "DATA_INSERT").getSql().contains("'O''Brien'"),
                    dbType + " → " + findByType(r, "DATA_INSERT").getSql());
        }
    }

    @Test
    void byteArrayValue_rendersNullAcrossDialects() throws Exception {
        // BLOB 列在同步脚本中跳过为 NULL（formatSqlValue 的既定行为）
        for (String dbType : List.of("ORACLE", "SQLSERVER", "POSTGRESQL")) {
            List<TableVO.ColumnVO> columns = List.of(
                    col("id", "INT", true), col("payload", "BLOB", false));

            SyncScriptResultVO r = generate(dbType, columns,
                    mapOf("id", 1, "payload", new byte[]{1, 2, 3}),
                    mapOf("id", 1),
                    mapOf("id", 1, "payload", new byte[]{1}));

            assertTrue(findByType(r, "DATA_INSERT").getSql().endsWith("VALUES (1, NULL)"),
                    dbType + " → " + findByType(r, "DATA_INSERT").getSql());
        }
    }

    // ── 标识符转义的方言差异 ─────────────────────────────────────────────────

    @Test
    void postgres_embeddedDoubleQuoteInIdentifierIsDoubled() throws Exception {
        List<TableVO.ColumnVO> columns = List.of(
                col("id", "INT", true), col("we\"ird", "VARCHAR", false));

        SyncScriptResultVO r = generate("POSTGRESQL", columns,
                mapOf("id", 1, "we\"ird", "x"),
                mapOf("id", 1),
                mapOf("id", 1, "we\"ird", "x"));

        assertEquals("INSERT INTO \"target_schema\".\"t\" (\"id\", \"we\"\"ird\") VALUES (1, 'x')",
                findByType(r, "DATA_INSERT").getSql());
    }

    @Test
    void sqlServer_embeddedClosingBracketInIdentifierIsDoubled() throws Exception {
        List<TableVO.ColumnVO> columns = List.of(
                col("id", "INT", true), col("we]ird", "VARCHAR", false));

        SyncScriptResultVO r = generate("SQLSERVER", columns,
                mapOf("id", 1, "we]ird", "x"),
                mapOf("id", 1),
                mapOf("id", 1, "we]ird", "x"));

        assertEquals("INSERT INTO [t] ([id], [we]]ird]) VALUES (1, 'x')",
                findByType(r, "DATA_INSERT").getSql());
    }

    @Test
    void mysql_embeddedBacktickInIdentifierIsDoubled() throws Exception {
        // 对照组：MySQL 分支的转义风格与上述两者并存不退化
        List<TableVO.ColumnVO> columns = List.of(
                col("id", "INT", true), col("a`b", "VARCHAR", false));

        SyncScriptResultVO r = generate("MYSQL", columns,
                mapOf("id", 1, "a`b", "x"),
                mapOf("id", 1),
                mapOf("id", 1, "a`b", "x"));

        assertEquals("INSERT INTO `t` (`id`, `a``b`) VALUES (1, 'x')",
                findByType(r, "DATA_INSERT").getSql());
    }
}
