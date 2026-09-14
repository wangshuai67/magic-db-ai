package com.magicsqlai.service.impl;

import com.magicsqlai.common.BusinessException;
import com.magicsqlai.common.DbContextSwitcher;
import com.magicsqlai.config.DynamicDataSource;
import com.magicsqlai.dto.DataCompareDTO;
import com.magicsqlai.dto.DataCompareRowsDTO;
import com.magicsqlai.dto.DataCompareScriptDTO;
import com.magicsqlai.entity.DataSource;
import com.magicsqlai.mapper.DataSourceMapper;
import com.magicsqlai.service.DataSourcePasswordCrypto;
import com.magicsqlai.service.MetadataService;
import com.magicsqlai.vo.DataCompareResultVO;
import com.magicsqlai.vo.MultiTableDataCompareResultVO;
import com.magicsqlai.vo.SyncScriptResultVO;
import com.magicsqlai.vo.TableVO;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.mockito.MockedStatic;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.SingleConnectionDataSource;

import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.ArgumentMatchers.*;
import static org.mockito.Mockito.*;

/**
 * DataCompareServiceImpl 单元测试。
 * 覆盖:选中行比对参数校验、无主键警告路径、空表归并、增/删/改差异归并、
 * 分页/异常状态、以及数据同步脚本(INSERT/DELETE/UPDATE + null 处理)生成、多表批量委托。
 * 归并类用例使用真实 H2 内存库(通过 mockStatic 让 getJdbcTemplate 返回真实模板),
 * 纯逻辑与校验类用例使用 Mockito 打桩,均不依赖外部真实数据库。
 */
class DataCompareServiceImplTest {

    private MetadataService metadataService;
    private DataSourceMapper dataSourceMapper;
    private DataSourcePasswordCrypto passwordCrypto;
    private DataCompareServiceImpl service;

    private final List<SingleConnectionDataSource> openDataSources = new ArrayList<>();

    @BeforeEach
    void setUp() {
        metadataService = mock(MetadataService.class);
        dataSourceMapper = mock(DataSourceMapper.class);
        passwordCrypto = mock(DataSourcePasswordCrypto.class);
        service = new DataCompareServiceImpl(metadataService, dataSourceMapper, passwordCrypto);
        when(passwordCrypto.decryptIfPresent(any())).thenReturn("pw");
    }

    @AfterEach
    void tearDown() {
        openDataSources.forEach(SingleConnectionDataSource::destroy);
        openDataSources.clear();
    }

    // ── helpers ─────────────────────────────────────────────────────────────

    private void stubDbTypes(String sourceType, String targetType) {
        DataSource src = new DataSource();
        src.setId(1L);
        src.setDbType(sourceType);
        DataSource tgt = new DataSource();
        tgt.setId(2L);
        tgt.setDbType(targetType);
        when(dataSourceMapper.selectById(1L)).thenReturn(src);
        when(dataSourceMapper.selectById(2L)).thenReturn(tgt);
    }

    private TableVO.ColumnVO col(String name, String type, boolean pk) {
        TableVO.ColumnVO c = new TableVO.ColumnVO();
        c.setColumnName(name);
        c.setDataType(type);
        c.setNullable(true);
        c.setPrimaryKey(pk);
        return c;
    }

    /** 创建一个持久的 H2 内存库(SingleConnection 保证连接关闭前不被回收),建 t(id,name) 表。 */
    private JdbcTemplate h2(String name, List<Object[]> rows) {
        SingleConnectionDataSource ds = new SingleConnectionDataSource(
                "jdbc:h2:mem:" + name + "_" + System.nanoTime() + ";DB_CLOSE_DELAY=-1;MODE=MYSQL", "sa", "", true);
        openDataSources.add(ds);
        JdbcTemplate jt = new JdbcTemplate(ds);
        jt.execute("CREATE TABLE \"t\" (\"id\" INT PRIMARY KEY, \"name\" VARCHAR(50))");
        for (Object[] r : rows) {
            jt.update("INSERT INTO \"t\" (\"id\", \"name\") VALUES (?, ?)", r);
        }
        return jt;
    }

    private DataCompareDTO compareDto(String table) {
        DataCompareDTO dto = new DataCompareDTO();
        dto.setSourceDataSourceId(1L);
        dto.setTargetDataSourceId(2L);
        dto.setSourceDatabaseName("srcdb");
        dto.setTargetDatabaseName("tgtdb");
        dto.setTableName(table);
        return dto;
    }

    /** H2 表元数据:id 为主键,name 普通列。 */
    private void stubMetaWithPk() throws Exception {
        TableVO meta = new TableVO();
        meta.setColumns(List.of(col("id", "INT", true), col("name", "VARCHAR", false)));
        when(metadataService.getTableDetail(eq(1L), any(), any(), eq("t"))).thenReturn(meta);
        when(metadataService.getTableDetail(eq(2L), any(), any(), eq("t"))).thenReturn(meta);
    }

    @Test
    void compareData_sourceMetadataPermissionFailure_reportsReadableError() throws Exception {
        when(dataSourceMapper.selectById(1L)).thenReturn(dsOf(1L, "POSTGRESQL"));
        when(dataSourceMapper.selectById(2L)).thenReturn(dsOf(2L, "POSTGRESQL"));
        when(metadataService.getTableDetail(eq(1L), any(), any(), eq("t")))
                .thenThrow(new RuntimeException("permission denied for relation t"));

        BusinessException ex = assertThrows(BusinessException.class,
                () -> service.compareData(compareDto("t")));

        assertTrue(ex.getMessage().contains("读取源端表 t 失败"), ex.getMessage());
        assertTrue(ex.getMessage().contains("可能缺少数据库读取权限"), ex.getMessage());
        assertTrue(ex.getMessage().contains("permission denied"), ex.getMessage());
    }


    @Test
    void compareRows_emptyKeys_throwsBusinessException() {
        DataCompareRowsDTO dto = new DataCompareRowsDTO();
        dto.setKeys(List.of());
        BusinessException ex = assertThrows(BusinessException.class, () -> service.compareRows(dto));
        assertTrue(ex.getMessage().contains("请选择要比对的记录"));
    }

    @Test
    void compareRows_nullKeys_throwsBusinessException() {
        DataCompareRowsDTO dto = new DataCompareRowsDTO();
        dto.setKeys(null);
        assertThrows(BusinessException.class, () -> service.compareRows(dto));
    }

    @Test
    void compareRows_tooManyKeys_throwsBusinessException() {
        DataCompareRowsDTO dto = new DataCompareRowsDTO();
        List<Map<String, Object>> keys = new ArrayList<>();
        for (int i = 0; i < 501; i++) keys.add(Map.of("id", i));
        dto.setKeys(keys);
        BusinessException ex = assertThrows(BusinessException.class, () -> service.compareRows(dto));
        assertTrue(ex.getMessage().contains("最多支持比对"));
    }

    // ── generateDataSyncScripts(纯逻辑,含 null 处理) ─────────────────────────

    @Test
    void generateScripts_insertDeleteUpdate_buildsCorrectSql() throws Exception {
        when(dataSourceMapper.selectById(2L)).thenReturn(dsOf(2L, "MYSQL"));
        TableVO meta = new TableVO();
        meta.setColumns(List.of(col("id", "INT", true), col("name", "VARCHAR", false)));
        when(metadataService.getTableDetail(eq(2L), any(), any(), eq("t"))).thenReturn(meta);

        DataCompareScriptDTO dto = new DataCompareScriptDTO();
        dto.setTargetDataSourceId(2L);
        dto.setTargetDatabaseName("tgtdb");
        dto.setTableName("t");

        DataCompareScriptDTO.SelectedDiff added = new DataCompareScriptDTO.SelectedDiff();
        added.setDiffType("ADDED");
        added.setPkValues(mapOf("id", 1));
        added.setSourceValues(mapOf("id", 1, "name", "Alice"));

        DataCompareScriptDTO.SelectedDiff deleted = new DataCompareScriptDTO.SelectedDiff();
        deleted.setDiffType("DELETED");
        deleted.setPkValues(mapOf("id", 2));

        DataCompareScriptDTO.SelectedDiff modified = new DataCompareScriptDTO.SelectedDiff();
        modified.setDiffType("MODIFIED");
        modified.setPkValues(mapOf("id", 3));
        modified.setSourceValues(mapOf("id", 3, "name", "Carol"));

        dto.setSelectedDiffs(List.of(added, deleted, modified));

        SyncScriptResultVO result = service.generateDataSyncScripts(dto);

        assertEquals(3, result.getScripts().size());
        SyncScriptResultVO.ScriptItem ins = findByType(result, "DATA_INSERT");
        assertTrue(ins.getSql().startsWith("INSERT INTO `t`"), ins.getSql());
        assertTrue(ins.getSql().contains("'Alice'"));
        SyncScriptResultVO.ScriptItem del = findByType(result, "DATA_DELETE");
        assertEquals("DELETE FROM `t` WHERE `id` = 2", del.getSql());
        SyncScriptResultVO.ScriptItem upd = findByType(result, "DATA_UPDATE");
        assertTrue(upd.getSql().startsWith("UPDATE `t` SET `name` = 'Carol' WHERE `id` = 3"), upd.getSql());
        // fullScript 应聚合三条并带分号
        assertTrue(result.getFullScript().contains("INSERT INTO `t`"));
        assertTrue(result.getFullScript().contains(";"));
    }

    @Test
    void generateScripts_nullValue_rendersSqlNull() throws Exception {
        when(dataSourceMapper.selectById(2L)).thenReturn(dsOf(2L, "MYSQL"));
        TableVO meta = new TableVO();
        meta.setColumns(List.of(col("id", "INT", true), col("name", "VARCHAR", false)));
        when(metadataService.getTableDetail(eq(2L), any(), any(), eq("t"))).thenReturn(meta);

        DataCompareScriptDTO dto = new DataCompareScriptDTO();
        dto.setTargetDataSourceId(2L);
        dto.setTableName("t");
        DataCompareScriptDTO.SelectedDiff modified = new DataCompareScriptDTO.SelectedDiff();
        modified.setDiffType("MODIFIED");
        modified.setPkValues(mapOf("id", 5));
        modified.setSourceValues(mapOf("id", 5, "name", null));
        dto.setSelectedDiffs(List.of(modified));

        SyncScriptResultVO result = service.generateDataSyncScripts(dto);
        SyncScriptResultVO.ScriptItem upd = findByType(result, "DATA_UPDATE");
        assertEquals("UPDATE `t` SET `name` = NULL WHERE `id` = 5", upd.getSql());
    }

    @Test
    void generateScripts_emptyDiffs_returnsEmptyScripts() throws Exception {
        when(dataSourceMapper.selectById(2L)).thenReturn(dsOf(2L, "MYSQL"));
        when(metadataService.getTableDetail(eq(2L), any(), any(), eq("t"))).thenReturn(new TableVO());
        DataCompareScriptDTO dto = new DataCompareScriptDTO();
        dto.setTargetDataSourceId(2L);
        dto.setTableName("t");
        dto.setSelectedDiffs(List.of());

        SyncScriptResultVO result = service.generateDataSyncScripts(dto);
        assertTrue(result.getScripts().isEmpty());
        assertEquals("", result.getFullScript());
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

    // ── compareData:无主键警告路径(纯 mock) ────────────────────────────────

    @Test
    void compareData_noPrimaryKeyAndNoAllColsKey_returnsWarning() throws Exception {
        stubDbTypes("MYSQL", "MYSQL");
        TableVO meta = new TableVO();
        meta.setColumns(List.of(col("id", "INT", false), col("name", "VARCHAR", false)));
        when(metadataService.getTableDetail(eq(1L), any(), any(), eq("t"))).thenReturn(meta);

        JdbcTemplate jdbc = mock(JdbcTemplate.class);
        when(jdbc.queryForObject(startsWith("SELECT COUNT(*)"), eq(Long.class))).thenReturn(10L);
        try (MockedStatic<DynamicDataSource> dds = mockStatic(DynamicDataSource.class);
             MockedStatic<DbContextSwitcher> dcs = mockStatic(DbContextSwitcher.class)) {
            dds.when(() -> DynamicDataSource.getJdbcTemplate(any(), any())).thenReturn(jdbc);

            DataCompareResultVO r = service.compareData(compareDto("t"));

            assertFalse(r.isHasPrimaryKey());
            assertTrue(r.getPrimaryKeyColumns().isEmpty());
            assertEquals(10L, r.getSourceRowCount());
            assertEquals(10L, r.getTargetRowCount());
            assertTrue(r.getDiffs().isEmpty());
        }
    }

    // ── compareData:H2 真实归并 ─────────────────────────────────────────────

    @Test
    void compareData_bothEmpty_allZero() throws Exception {
        stubDbTypes("H2", "H2");
        stubMetaWithPk();
        JdbcTemplate src = h2("cmp_empty_s", List.of());
        JdbcTemplate tgt = h2("cmp_empty_t", List.of());
        try (MockedStatic<DynamicDataSource> dds = mockStatic(DynamicDataSource.class);
             MockedStatic<DbContextSwitcher> dcs = mockStatic(DbContextSwitcher.class)) {
            dds.when(() -> DynamicDataSource.getJdbcTemplate(any(), eq("srcdb"))).thenReturn(src);
            dds.when(() -> DynamicDataSource.getJdbcTemplate(any(), eq("tgtdb"))).thenReturn(tgt);

            DataCompareResultVO r = service.compareData(compareDto("t"));

            assertTrue(r.isHasPrimaryKey());
            assertEquals(List.of("id"), r.getPrimaryKeyColumns());
            assertEquals(0, r.getSummary().getAddedRows());
            assertEquals(0, r.getSummary().getDeletedRows());
            assertEquals(0, r.getSummary().getModifiedRows());
            assertTrue(r.getDiffs().isEmpty());
            assertEquals(0L, r.getSourceRowCount());
        }
    }

    @Test
    void compareData_sourceOnlyRows_reportedAsAdded() throws Exception {
        stubDbTypes("H2", "H2");
        stubMetaWithPk();
        JdbcTemplate src = h2("cmp_add_s", List.of(new Object[]{1, "Alice"}, new Object[]{2, "Bob"}));
        JdbcTemplate tgt = h2("cmp_add_t", List.of());
        try (MockedStatic<DynamicDataSource> dds = mockStatic(DynamicDataSource.class);
             MockedStatic<DbContextSwitcher> dcs = mockStatic(DbContextSwitcher.class)) {
            dds.when(() -> DynamicDataSource.getJdbcTemplate(any(), eq("srcdb"))).thenReturn(src);
            dds.when(() -> DynamicDataSource.getJdbcTemplate(any(), eq("tgtdb"))).thenReturn(tgt);

            DataCompareResultVO r = service.compareData(compareDto("t"));

            assertEquals(2, r.getSummary().getAddedRows());
            assertEquals(0, r.getSummary().getDeletedRows());
            assertEquals(2, r.getSourceRowCount());
            assertEquals(0, r.getTargetRowCount());
            assertEquals(2, r.getDiffs().size());
            assertTrue(r.getDiffs().stream().allMatch(d -> "ADDED".equals(d.getDiffType())));
            // ADDED 应带完整行数据
            assertEquals("Alice", r.getDiffs().get(0).getSourceValues().get("name"));
        }
    }

    @Test
    void compareData_targetOnlyRows_reportedAsDeleted() throws Exception {
        stubDbTypes("H2", "H2");
        stubMetaWithPk();
        JdbcTemplate src = h2("cmp_del_s", List.of());
        JdbcTemplate tgt = h2("cmp_del_t", List.<Object[]>of(new Object[]{9, "Ghost"}));
        try (MockedStatic<DynamicDataSource> dds = mockStatic(DynamicDataSource.class);
             MockedStatic<DbContextSwitcher> dcs = mockStatic(DbContextSwitcher.class)) {
            dds.when(() -> DynamicDataSource.getJdbcTemplate(any(), eq("srcdb"))).thenReturn(src);
            dds.when(() -> DynamicDataSource.getJdbcTemplate(any(), eq("tgtdb"))).thenReturn(tgt);

            DataCompareResultVO r = service.compareData(compareDto("t"));

            assertEquals(1, r.getSummary().getDeletedRows());
            assertEquals(0, r.getSummary().getAddedRows());
            DataCompareResultVO.RowDiff diff = r.getDiffs().stream()
                    .filter(d -> "DELETED".equals(d.getDiffType())).findFirst().orElseThrow();
            assertEquals("Ghost", diff.getTargetValues().get("name"));
        }
    }

    @Test
    void compareData_sameKeyDifferentValue_reportedAsModified() throws Exception {
        stubDbTypes("H2", "H2");
        stubMetaWithPk();
        JdbcTemplate src = h2("cmp_mod_s", List.<Object[]>of(new Object[]{1, "x"}));
        JdbcTemplate tgt = h2("cmp_mod_t", List.<Object[]>of(new Object[]{1, "y"}));
        try (MockedStatic<DynamicDataSource> dds = mockStatic(DynamicDataSource.class);
             MockedStatic<DbContextSwitcher> dcs = mockStatic(DbContextSwitcher.class)) {
            dds.when(() -> DynamicDataSource.getJdbcTemplate(any(), eq("srcdb"))).thenReturn(src);
            dds.when(() -> DynamicDataSource.getJdbcTemplate(any(), eq("tgtdb"))).thenReturn(tgt);

            DataCompareResultVO r = service.compareData(compareDto("t"));

            assertEquals(1, r.getSummary().getModifiedRows());
            assertEquals(0, r.getSummary().getAddedRows());
            assertEquals(0, r.getSummary().getDeletedRows());
            DataCompareResultVO.RowDiff diff = r.getDiffs().stream()
                    .filter(d -> "MODIFIED".equals(d.getDiffType())).findFirst().orElseThrow();
            assertTrue(diff.getDiffColumns().contains("name"));
            assertEquals("x", diff.getSourceValues().get("name"));
            assertEquals("y", diff.getTargetValues().get("name"));
        }
    }

    @Test
    void compareData_identicalRows_reportedAsUnchanged() throws Exception {
        stubDbTypes("H2", "H2");
        stubMetaWithPk();
        JdbcTemplate src = h2("cmp_same_s", List.<Object[]>of(new Object[]{1, "same"}));
        JdbcTemplate tgt = h2("cmp_same_t", List.<Object[]>of(new Object[]{1, "same"}));
        try (MockedStatic<DynamicDataSource> dds = mockStatic(DynamicDataSource.class);
             MockedStatic<DbContextSwitcher> dcs = mockStatic(DbContextSwitcher.class)) {
            dds.when(() -> DynamicDataSource.getJdbcTemplate(any(), eq("srcdb"))).thenReturn(src);
            dds.when(() -> DynamicDataSource.getJdbcTemplate(any(), eq("tgtdb"))).thenReturn(tgt);

            DataCompareResultVO r = service.compareData(compareDto("t"));

            assertEquals(1, r.getSummary().getUnchangedRows());
            assertEquals(0, r.getSummary().getAddedRows());
            assertEquals(0, r.getSummary().getModifiedRows());
            assertTrue(r.getDiffs().isEmpty());
        }
    }

    // ── compareData:异常状态 ────────────────────────────────────────────────

    @Test
    void compareData_batchQueryFails_throwsBusinessException() throws Exception {
        stubDbTypes("H2", "H2");
        stubMetaWithPk();
        JdbcTemplate src = mock(JdbcTemplate.class);
        JdbcTemplate tgt = mock(JdbcTemplate.class);
        // countRows 成功,但取批次数据抛异常 → fetchChecksumBatch 包装成 BusinessException
        when(src.queryForObject(startsWith("SELECT COUNT(*)"), eq(Long.class))).thenReturn(1L);
        when(tgt.queryForObject(startsWith("SELECT COUNT(*)"), eq(Long.class))).thenReturn(1L);
        when(src.queryForList(anyString(), any(Object[].class)))
                .thenThrow(new RuntimeException("read timeout"));
        try (MockedStatic<DynamicDataSource> dds = mockStatic(DynamicDataSource.class);
             MockedStatic<DbContextSwitcher> dcs = mockStatic(DbContextSwitcher.class)) {
            dds.when(() -> DynamicDataSource.getJdbcTemplate(any(), eq("srcdb"))).thenReturn(src);
            dds.when(() -> DynamicDataSource.getJdbcTemplate(any(), eq("tgtdb"))).thenReturn(tgt);

            BusinessException ex = assertThrows(BusinessException.class,
                    () -> service.compareData(compareDto("t")));
            assertTrue(ex.getMessage().contains("查询数据失败"));
        }
    }

    @Test
    void compareData_targetCountPermissionFailure_reportsReadableError() throws Exception {
        stubDbTypes("POSTGRESQL", "POSTGRESQL");
        stubMetaWithPk();
        JdbcTemplate src = mock(JdbcTemplate.class);
        JdbcTemplate tgt = mock(JdbcTemplate.class);
        when(src.queryForObject(startsWith("SELECT COUNT(*)"), eq(Long.class))).thenReturn(1L);
        when(tgt.queryForObject(startsWith("SELECT COUNT(*)"), eq(Long.class)))
                .thenThrow(new org.springframework.jdbc.UncategorizedSQLException("count", "SELECT COUNT(*)",
                        new java.sql.SQLException("permission denied for relation t", "42501", 0)));
        try (MockedStatic<DynamicDataSource> dds = mockStatic(DynamicDataSource.class);
             MockedStatic<DbContextSwitcher> dcs = mockStatic(DbContextSwitcher.class)) {
            dds.when(() -> DynamicDataSource.getJdbcTemplate(any(), eq("srcdb"))).thenReturn(src);
            dds.when(() -> DynamicDataSource.getJdbcTemplate(any(), eq("tgtdb"))).thenReturn(tgt);

            BusinessException ex = assertThrows(BusinessException.class,
                    () -> service.compareData(compareDto("t")));
            assertTrue(ex.getMessage().contains("读取表行数失败"), ex.getMessage());
            assertTrue(ex.getMessage().contains("可能缺少数据库读取权限"), ex.getMessage());
        }
    }

    @Test
    void compareData_postgresUsesSourceAndTargetSchemasForCountChecksumAndFullRows() throws Exception {
        stubDbTypes("POSTGRESQL", "POSTGRESQL");
        stubMetaWithPk();
        JdbcTemplate src = mock(JdbcTemplate.class);
        JdbcTemplate tgt = mock(JdbcTemplate.class);
        when(src.queryForObject("SELECT COUNT(*) FROM \"source_schema\".\"t\"", Long.class)).thenReturn(1L);
        when(tgt.queryForObject("SELECT COUNT(*) FROM \"target_schema\".\"t\"", Long.class)).thenReturn(1L);
        when(src.queryForList(anyString(), any(Object[].class))).thenAnswer(invocation -> {
            Object[] args = invocation.getArguments();
            if (args.length == 3 && ((Number) args[2]).longValue() == 0L) {
                return List.of(mapOf("id", 1, "_chk", "source-checksum"));
            }
            if (args.length == 2) return List.of(mapOf("id", 1, "name", "source"));
            return List.of();
        });
        when(tgt.queryForList(anyString(), any(Object[].class))).thenAnswer(invocation -> {
            Object[] args = invocation.getArguments();
            if (args.length == 3 && ((Number) args[2]).longValue() == 0L) {
                return List.of(mapOf("id", 1, "_chk", "target-checksum"));
            }
            if (args.length == 2) return List.of(mapOf("id", 1, "name", "target"));
            return List.of();
        });

        try (MockedStatic<DynamicDataSource> dds = mockStatic(DynamicDataSource.class);
             MockedStatic<DbContextSwitcher> dcs = mockStatic(DbContextSwitcher.class)) {
            dds.when(() -> DynamicDataSource.getJdbcTemplate(any(), eq("srcdb"))).thenReturn(src);
            dds.when(() -> DynamicDataSource.getJdbcTemplate(any(), eq("tgtdb"))).thenReturn(tgt);
            DataCompareDTO dto = compareDto("t");
            dto.setSourceSchemaName("source_schema");
            dto.setTargetSchemaName("target_schema");

            DataCompareResultVO result = service.compareData(dto);

            assertEquals(1, result.getSummary().getModifiedRows());
            verify(src).queryForObject("SELECT COUNT(*) FROM \"source_schema\".\"t\"", Long.class);
            verify(tgt).queryForObject("SELECT COUNT(*) FROM \"target_schema\".\"t\"", Long.class);
            verify(src, atLeastOnce()).queryForList(argThat(sql -> sql.contains(
                    "FROM \"source_schema\".\"t\" ORDER BY \"id\"")), any(Object[].class));
            verify(tgt, atLeastOnce()).queryForList(argThat(sql -> sql.contains(
                    "FROM \"target_schema\".\"t\" ORDER BY \"id\"")), any(Object[].class));
            verify(src).queryForList(eq("SELECT * FROM \"source_schema\".\"t\" WHERE \"id\" = ?"), any(Object[].class));
            verify(tgt).queryForList(eq("SELECT * FROM \"target_schema\".\"t\" WHERE \"id\" = ?"), any(Object[].class));
        }
    }

    @Test
    void compareRows_postgresUsesSourceAndTargetSchemasForSelectedRows() throws Exception {
        stubDbTypes("POSTGRESQL", "POSTGRESQL");
        stubMetaWithPk();
        JdbcTemplate src = mock(JdbcTemplate.class);
        JdbcTemplate tgt = mock(JdbcTemplate.class);
        when(src.queryForList(anyString(), any(Object[].class))).thenReturn(List.of(mapOf("id", 1, "name", "source")));
        when(tgt.queryForList(anyString(), any(Object[].class))).thenReturn(List.of(mapOf("id", 1, "name", "target")));

        try (MockedStatic<DynamicDataSource> dds = mockStatic(DynamicDataSource.class);
             MockedStatic<DbContextSwitcher> dcs = mockStatic(DbContextSwitcher.class)) {
            dds.when(() -> DynamicDataSource.getJdbcTemplate(any(), eq("srcdb"))).thenReturn(src);
            dds.when(() -> DynamicDataSource.getJdbcTemplate(any(), eq("tgtdb"))).thenReturn(tgt);
            DataCompareRowsDTO dto = new DataCompareRowsDTO();
            dto.setSourceDataSourceId(1L);
            dto.setSourceDatabaseName("srcdb");
            dto.setSourceSchemaName("source_schema");
            dto.setTargetDataSourceId(2L);
            dto.setTargetDatabaseName("tgtdb");
            dto.setTargetSchemaName("target_schema");
            dto.setTableName("t");
            dto.setKeyColumns(List.of("id"));
            dto.setCompareColumns(List.of("name"));
            dto.setKeys(List.of(mapOf("id", 1)));

            DataCompareResultVO result = service.compareRows(dto);

            assertEquals(1, result.getSummary().getModifiedRows());
            verify(src).queryForList(eq("SELECT \"id\", \"name\" FROM \"source_schema\".\"t\" WHERE \"id\" = ?"), any(Object[].class));
            verify(tgt).queryForList(eq("SELECT \"id\", \"name\" FROM \"target_schema\".\"t\" WHERE \"id\" = ?"), any(Object[].class));
        }
    }

    // ── compareMultipleTables:委托 + 逐表异常隔离 ───────────────────────────

    @Test
    void compareMultipleTables_perTableErrorIsolated() throws Exception {
        stubDbTypes("MYSQL", "MYSQL");
        // good 表:无主键警告路径(不进 jdbc 归并);bad 表:元数据抛异常
        TableVO good = new TableVO();
        good.setColumns(List.of(col("id", "INT", false)));
        when(metadataService.getTableDetail(eq(1L), any(), any(), eq("good"))).thenReturn(good);
        when(metadataService.getTableDetail(eq(1L), any(), any(), eq("bad")))
                .thenThrow(new RuntimeException("bad table missing"));

        JdbcTemplate jdbc = mock(JdbcTemplate.class);
        when(jdbc.queryForObject(startsWith("SELECT COUNT(*)"), eq(Long.class))).thenReturn(3L);
        try (MockedStatic<DynamicDataSource> dds = mockStatic(DynamicDataSource.class);
             MockedStatic<DbContextSwitcher> dcs = mockStatic(DbContextSwitcher.class)) {
            dds.when(() -> DynamicDataSource.getJdbcTemplate(any(), any())).thenReturn(jdbc);

            DataCompareDTO dto = compareDto(null);
            dto.setTableNames(List.of("good", "bad"));

            MultiTableDataCompareResultVO r = service.compareMultipleTables(dto);

            assertEquals(2, r.getResults().size());
            var goodResult = r.getResults().stream()
                    .filter(x -> "good".equals(x.getTableName())).findFirst().orElseThrow();
            assertNull(goodResult.getError());
            assertNotNull(goodResult.getResult());
            var badResult = r.getResults().stream()
                    .filter(x -> "bad".equals(x.getTableName())).findFirst().orElseThrow();
            assertNotNull(badResult.getError());
        }
    }

    @Test
    void getProgress_unknownTask_returnsFreshVo() {
        assertNotNull(service.getProgress("nope"));
    }
}
