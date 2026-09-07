package com.magicsqlai.service.impl;

import com.magicsqlai.common.BusinessException;
import com.magicsqlai.common.DbContextSwitcher;
import com.magicsqlai.config.DynamicDataSource;
import com.magicsqlai.dto.DataTransferDTO;
import com.magicsqlai.dto.TableTransferConfig;
import com.magicsqlai.entity.DataSource;
import com.magicsqlai.mapper.DataSourceMapper;
import com.magicsqlai.service.DataSourcePasswordCrypto;
import com.magicsqlai.service.MetadataService;
import com.magicsqlai.vo.DataMigrationPrecheckVO;
import com.magicsqlai.vo.DataTransferPreviewVO;
import com.magicsqlai.vo.DataTransferProgressVO;
import com.magicsqlai.vo.DataTransferResultVO;
import com.magicsqlai.vo.TableVO;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.mockito.MockedStatic;
import org.springframework.jdbc.core.JdbcTemplate;

import java.util.ArrayList;
import java.util.Arrays;
import java.util.List;
import java.util.Map;

import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.ArgumentMatchers.*;
import static org.mockito.Mockito.*;

/**
 * DataTransferServiceImpl 单元测试。
 * 覆盖迁移预检（阻断/告警/OK/字段状态汇总）、类型映射预览、传输编排与风险状态汇总。
 * 纯逻辑分支用 mock 元数据；executeTransfer 用 mockStatic 拦截连接获取。
 */
class DataTransferServiceImplTest {

    private MetadataService metadataService;
    private DataSourceMapper dataSourceMapper;
    private DataSourcePasswordCrypto passwordCrypto;
    private DataTransferServiceImpl service;

    @BeforeEach
    void setUp() {
        metadataService = mock(MetadataService.class);
        dataSourceMapper = mock(DataSourceMapper.class);
        passwordCrypto = mock(DataSourcePasswordCrypto.class);
        service = new DataTransferServiceImpl(metadataService, dataSourceMapper, passwordCrypto);
    }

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

    private TableVO.ColumnVO col(String name, String type) {
        TableVO.ColumnVO c = new TableVO.ColumnVO();
        c.setColumnName(name);
        c.setDataType(type);
        c.setNullable(true);
        return c;
    }

    private DataTransferDTO dtoWithTable(String tableName) {
        DataTransferDTO dto = new DataTransferDTO();
        dto.setSourceDataSourceId(1L);
        dto.setTargetDataSourceId(2L);
        dto.setSourceDatabaseName("srcdb");
        dto.setTargetDatabaseName("tgtdb");
        TableTransferConfig cfg = new TableTransferConfig();
        cfg.setSourceTableName(tableName);
        cfg.setTargetTableName(tableName);
        List<TableTransferConfig> tables = new ArrayList<>();
        tables.add(cfg);
        dto.setTables(tables);
        return dto;
    }

    // ── 迁移预检：阻断项 ────────────────────────────────────────────────────

    @Test
    void precheck_nonRelationalSource_blocked() throws Exception {
        stubDbTypes("MONGODB", "MYSQL");
        DataMigrationPrecheckVO vo = service.precheckMigration(dtoWithTable("t"));

        assertEquals("BLOCKED", vo.getStatus());
        assertTrue(vo.isBlocked());
        assertFalse(vo.isSupported());
        assertTrue(vo.getIssues().stream().anyMatch(i -> "UNSUPPORTED_SOURCE".equals(i.getCode())));
        // 阻断时应提前返回，不查询表元数据
        verify(metadataService, never()).getTableDetail(anyLong(), any(), any(), any());
    }

    @Test
    void precheck_nonRelationalTarget_blocked() {
        stubDbTypes("MYSQL", "REDIS");
        DataMigrationPrecheckVO vo = service.precheckMigration(dtoWithTable("t"));
        assertEquals("BLOCKED", vo.getStatus());
        assertTrue(vo.getIssues().stream().anyMatch(i -> "UNSUPPORTED_TARGET".equals(i.getCode())));
    }

    // ── 迁移预检：未知方言告警 + 字段映射 ─────────────────────────────────────

    @Test
    void precheck_unknownDialect_warnsButProceeds() throws Exception {
        stubDbTypes("FOODB", "MYSQL");
        when(metadataService.getTables(2L, "tgtdb", null)).thenReturn(List.of());
        TableVO meta = new TableVO();
        meta.setColumns(List.of(col("id", "INT")));
        when(metadataService.getTableDetail(1L, "srcdb", null, "t")).thenReturn(meta);

        DataMigrationPrecheckVO vo = service.precheckMigration(dtoWithTable("t"));

        assertTrue(vo.getIssues().stream().anyMatch(i -> "UNKNOWN_SOURCE_DIALECT".equals(i.getCode())));
        assertEquals(1, vo.getTotalTables());
        assertEquals(1, vo.getTotalColumns());
        assertFalse(vo.getTables().get(0).isExistsInTarget());
    }

    // ── 迁移预检：正常 OK + 复杂类型 MANUAL + 阻断类型 ────────────────────────

    @Test
    void precheck_normalMysqlToMysql_okStatus() throws Exception {
        stubDbTypes("MYSQL", "MYSQL");
        when(metadataService.getTables(2L, "tgtdb", null)).thenReturn(List.of("t"));
        TableVO meta = new TableVO();
        meta.setColumns(List.of(col("id", "INT"), col("name", "VARCHAR")));
        when(metadataService.getTableDetail(1L, "srcdb", null, "t")).thenReturn(meta);

        DataMigrationPrecheckVO vo = service.precheckMigration(dtoWithTable("t"));

        // 同族 MySQL、普通类型 → OK；SAME_FAMILY 为 INFO 级不改变总体状态
        assertEquals("OK", vo.getStatus());
        assertTrue(vo.isSupported());
        assertEquals(2, vo.getOkCount());
        assertTrue(vo.getTables().get(0).isExistsInTarget());
        assertTrue(vo.getIssues().stream().anyMatch(i -> "SAME_FAMILY".equals(i.getCode())));
    }

    @Test
    void precheck_complexJsonType_manualStatus() throws Exception {
        stubDbTypes("MYSQL", "ORACLE");
        when(metadataService.getTables(2L, "tgtdb", null)).thenReturn(List.of("t"));
        TableVO meta = new TableVO();
        meta.setColumns(List.of(col("id", "INT"), col("payload", "JSON")));
        when(metadataService.getTableDetail(1L, "srcdb", null, "t")).thenReturn(meta);

        DataMigrationPrecheckVO vo = service.precheckMigration(dtoWithTable("t"));

        assertEquals("MANUAL", vo.getStatus());
        assertTrue(vo.getManualCount() >= 1);
        DataMigrationPrecheckVO.ColumnMappingPrecheck jsonCol = vo.getTables().get(0).getColumnMappings()
                .stream().filter(c -> "payload".equals(c.getSourceColumn())).findFirst().orElseThrow();
        assertEquals("MANUAL", jsonCol.getStatus());
    }

    @Test
    void precheck_blockedColumnType_blockedStatus() throws Exception {
        stubDbTypes("MYSQL", "POSTGRESQL");
        when(metadataService.getTables(2L, "tgtdb", null)).thenReturn(List.of("t"));
        TableVO meta = new TableVO();
        meta.setColumns(List.of(col("geo", "GEOMETRY")));
        when(metadataService.getTableDetail(1L, "srcdb", null, "t")).thenReturn(meta);

        DataMigrationPrecheckVO vo = service.precheckMigration(dtoWithTable("t"));

        assertEquals("BLOCKED", vo.getStatus());
        assertTrue(vo.getBlockedCount() >= 1);
    }

    @Test
    void precheck_metadataFailure_throwsBusinessException() throws Exception {
        stubDbTypes("MYSQL", "MYSQL");
        when(metadataService.getTables(2L, "tgtdb", null))
                .thenThrow(new RuntimeException("connect timeout"));
        BusinessException ex = assertThrows(BusinessException.class,
                () -> service.precheckMigration(dtoWithTable("t")));
        assertTrue(ex.getMessage().contains("迁移预检失败"));
    }

    // ── 类型映射预览 ────────────────────────────────────────────────────────

    @Test
    void previewTransfer_mapsTypesAndDetectsExistingTable() throws Exception {
        stubDbTypes("MYSQL", "POSTGRESQL");
        when(metadataService.getTables(1L, "srcdb", null)).thenReturn(List.of("users"));
        when(metadataService.getTables(2L, "tgtdb", null)).thenReturn(List.of("users"));
        TableVO meta = new TableVO();
        meta.setColumns(List.of(col("id", "INT"), col("name", "VARCHAR")));
        when(metadataService.getTableDetail(1L, "srcdb", null, "users")).thenReturn(meta);

        DataTransferPreviewVO vo = service.previewTransfer(dtoWithTable("users"));

        assertEquals(1, vo.getTables().size());
        DataTransferPreviewVO.TableTransferPreview tp = vo.getTables().get(0);
        assertTrue(tp.isExistsInTarget());
        assertEquals(2, tp.getColumnMappings().size());
        // 每个映射都应有目标类型（真实 TypeMappingHelper 产出）
        assertTrue(tp.getColumnMappings().stream().allMatch(c -> c.getTargetType() != null));
    }

    @Test
    void previewTransfer_manualColumnOverride_respected() throws Exception {
        stubDbTypes("MYSQL", "POSTGRESQL");
        when(metadataService.getTables(1L, "srcdb", null)).thenReturn(List.of("users"));
        when(metadataService.getTables(2L, "tgtdb", null)).thenReturn(List.of());
        TableVO meta = new TableVO();
        meta.setColumns(List.of(col("id", "INT")));
        when(metadataService.getTableDetail(1L, "srcdb", null, "users")).thenReturn(meta);

        DataTransferDTO dto = dtoWithTable("users");
        TableTransferConfig.ColumnMappingDTO m = new TableTransferConfig.ColumnMappingDTO();
        m.setSourceColumn("id");
        m.setTargetColumn("id_renamed");
        m.setTargetType("BIGINT");
        dto.getTables().get(0).setColumnMappings(List.of(m));

        DataTransferPreviewVO vo = service.previewTransfer(dto);
        DataTransferPreviewVO.ColumnMappingPreview cm = vo.getTables().get(0).getColumnMappings().get(0);
        assertEquals("id_renamed", cm.getTargetColumn());
        assertEquals("BIGINT", cm.getTargetType());
        assertFalse(vo.getTables().get(0).isExistsInTarget());
    }

    @Test
    void previewTransfer_metadataFailure_throwsBusinessException() throws Exception {
        stubDbTypes("MYSQL", "MYSQL");
        when(metadataService.getTables(1L, "srcdb", null)).thenThrow(new RuntimeException("boom"));
        assertThrows(BusinessException.class, () -> service.previewTransfer(dtoWithTable("t")));
    }

    // ── 传输编排 & 风险状态汇总 ──────────────────────────────────────────────

    @Test
    void executeTransfer_bothFlagsOff_completesWithoutTransfer() throws Exception {
        stubDbTypes("MYSQL", "MYSQL");
        JdbcTemplate jdbc = mock(JdbcTemplate.class);
        try (MockedStatic<DynamicDataSource> dds = mockStatic(DynamicDataSource.class);
             MockedStatic<DbContextSwitcher> dcs = mockStatic(DbContextSwitcher.class)) {
            dds.when(() -> DynamicDataSource.getJdbcTemplate(any(), any())).thenReturn(jdbc);
            when(passwordCrypto.decryptIfPresent(any())).thenReturn("pw");

            DataTransferDTO dto = dtoWithTable("t");
            dto.getTables().add(configFor("t2"));
            dto.setTransferStructure(false);
            dto.setTransferData(false);

            DataTransferResultVO result = service.executeTransfer(dto);

            assertEquals(2, result.getTotalTables());
            assertEquals(2, result.getSuccessTables());
            assertEquals(0, result.getFailedTables());
            assertEquals(0, result.getTotalRowsTransferred());
            assertEquals(2, result.getTableResults().size());
        }
    }

    @Test
    void executeTransfer_stopOnErrorAfterStructureFailure_marksFailedAndStops() throws Exception {
        stubDbTypes("MYSQL", "MYSQL");
        JdbcTemplate jdbc = mock(JdbcTemplate.class);
        try (MockedStatic<DynamicDataSource> dds = mockStatic(DynamicDataSource.class);
             MockedStatic<DbContextSwitcher> dcs = mockStatic(DbContextSwitcher.class)) {
            dds.when(() -> DynamicDataSource.getJdbcTemplate(any(), any())).thenReturn(jdbc);
            when(passwordCrypto.decryptIfPresent(any())).thenReturn("pw");
            // 建表 SQL 生成阶段读取源表元数据失败 → 抛异常 → 该表失败
            when(metadataService.getTableDetail(eq(1L), any(), any(), anyString()))
                    .thenThrow(new RuntimeException("meta error"));

            DataTransferDTO dto = dtoWithTable("t");
            dto.getTables().add(configFor("t2"));
            dto.setTransferStructure(true);
            dto.setTransferData(false);
            dto.setStopOnError(true);
            dto.getTables().forEach(c -> c.setCreateTargetTable(true));

            DataTransferResultVO result = service.executeTransfer(dto);

            assertEquals(1, result.getFailedTables());
            assertEquals(0, result.getSuccessTables());
            // stopOnError 命中时:失败表明细(含 error)必须进入 tableResults,前端才能
            // 定位是哪张表因何失败;第二张表不再处理,故只有 1 条明细。
            assertEquals(1, result.getTableResults().size());
            DataTransferResultVO.TableTransferResult failed = result.getTableResults().get(0);
            assertFalse(failed.isSuccess());
            assertTrue(failed.getError() != null && failed.getError().contains("meta error"),
                    "失败明细应带 error 信息: " + failed.getError());
        }
    }

    @Test
    void getProgress_unknownTask_returnsFreshVo() {
        DataTransferProgressVO progress = service.getProgress("nonexistent");
        assertNotNull(progress);
        assertNull(progress.getTaskId());
    }

    /**
     * 异步传输时前端只能轮询 /progress，拿不到 executeTransfer 的返回对象。
     * 终态汇总（按表明细 / 成功失败表数 / 总行数）必须也挂到 progress 上，
     * 否则结果页的明细表永远为空，失败表数只能从 message 里正则抠。
     */
    @Test
    void executeTransfer_terminalSummaryAlsoLandsOnProgress() throws Exception {
        stubDbTypes("MYSQL", "MYSQL");
        JdbcTemplate jdbc = mock(JdbcTemplate.class);
        try (MockedStatic<DynamicDataSource> dds = mockStatic(DynamicDataSource.class);
             MockedStatic<DbContextSwitcher> dcs = mockStatic(DbContextSwitcher.class)) {
            dds.when(() -> DynamicDataSource.getJdbcTemplate(any(), any())).thenReturn(jdbc);
            when(passwordCrypto.decryptIfPresent(any())).thenReturn("pw");

            DataTransferDTO dto = dtoWithTable("t");
            dto.getTables().add(configFor("t2"));
            dto.setTransferStructure(false);
            dto.setTransferData(false);

            // 走前端真正用的异步入口：execute 只回 taskId，其余全靠轮询 progress
            String taskId = service.executeTransferAsync(dto);
            DataTransferProgressVO progress = null;
            for (int i = 0; i < 100; i++) {
                progress = service.getProgress(taskId);
                if ("COMPLETED".equals(progress.getStatus())
                        || "COMPLETED_WITH_ERRORS".equals(progress.getStatus())
                        || "FAILED".equals(progress.getStatus())) {
                    break;
                }
                Thread.sleep(20);
            }
            assertNotNull(progress);
            assertEquals("COMPLETED", progress.getStatus(), "两张表都应传输成功");
            assertNotNull(progress.getTableResults(), "progress 必须带按表明细，否则结果页明细表为空");
            assertEquals(2, progress.getTableResults().size());
            assertEquals(2, progress.getSuccessTables());
            assertEquals(0, progress.getFailedTables());
            assertNotNull(progress.getTotalRowsTransferred());
            assertNotNull(progress.getTotalDurationMs());
        }
    }

    // ── 建表 DDL:映射类型已带尺寸时不重复追加(NUMERIC(20)(20) 回归) ─────────────
    @Test
    void executeTransfer_createTable_doesNotDoubleAppendSizeOnMappedType() throws Exception {
        stubDbTypes("MYSQL", "POSTGRESQL");
        JdbcTemplate jdbc = mock(JdbcTemplate.class);
        // 源列 BIGINT UNSIGNED(带 size) → PG 映射为 NUMERIC(20)
        TableVO.ColumnVO c1 = col("cnt", "BIGINT UNSIGNED");
        c1.setColumnSize(20);
        // 源列 DOUBLE(带 size) → PG 映射为 DOUBLE PRECISION
        TableVO.ColumnVO c2 = col("ratio", "DOUBLE");
        c2.setColumnSize(22);
        TableVO meta = new TableVO();
        meta.setColumns(List.of(c1, c2));
        when(metadataService.getTableDetail(eq(1L), any(), any(), eq("t"))).thenReturn(meta);

        org.mockito.ArgumentCaptor<String> ddlCaptor = org.mockito.ArgumentCaptor.forClass(String.class);

        try (MockedStatic<DynamicDataSource> dds = mockStatic(DynamicDataSource.class);
             MockedStatic<DbContextSwitcher> dcs = mockStatic(DbContextSwitcher.class)) {
            dds.when(() -> DynamicDataSource.getJdbcTemplate(any(), any())).thenReturn(jdbc);
            when(passwordCrypto.decryptIfPresent(any())).thenReturn("pw");

            DataTransferDTO dto = dtoWithTable("t");
            dto.setTransferStructure(true);
            dto.setTransferData(false);
            dto.getTables().forEach(cfg -> cfg.setCreateTargetTable(true));

            DataTransferResultVO result = service.executeTransfer(dto);

            assertEquals(1, result.getSuccessTables());
            verify(jdbc).execute(ddlCaptor.capture());
            String ddl = ddlCaptor.getValue();
            // 不得出现重复尺寸
            assertFalse(ddl.contains("(20)(20)"), "NUMERIC 尺寸被重复追加: " + ddl);
            assertFalse(ddl.contains("DOUBLE PRECISION(22)"), "DOUBLE PRECISION 不应带尺寸: " + ddl);
            assertTrue(ddl.contains("NUMERIC(20)"), "应保留映射自带尺寸: " + ddl);
        }
    }

    // ── 数据传输:byte[] 原样绑定,不能被 Base64 编码成字符串(BLOB 损坏回归) ───────
    @Test
    void executeTransfer_binaryColumn_bindsRawBytesNotBase64() throws Exception {
        stubDbTypes("MYSQL", "MYSQL");
        JdbcTemplate jdbc = mock(JdbcTemplate.class);
        byte[] blob = new byte[]{0x01, 0x02, (byte) 0xFF, 0x00};

        // COUNT(*) 返回 1 行,然后一批数据,再一批空表示结束
        when(jdbc.queryForObject(startsWith("SELECT COUNT(*)"), eq(Long.class))).thenReturn(1L);
        java.util.LinkedHashMap<String, Object> row = new java.util.LinkedHashMap<>();
        row.put("id", 1);
        row.put("payload", blob);
        when(jdbc.queryForList(startsWith("SELECT * FROM")))
                .thenReturn(List.<Map<String, Object>>of(row), List.of());

        @SuppressWarnings("unchecked")
        org.mockito.ArgumentCaptor<List<Object[]>> argsCaptor =
                org.mockito.ArgumentCaptor.forClass(List.class);

        try (MockedStatic<DynamicDataSource> dds = mockStatic(DynamicDataSource.class);
             MockedStatic<DbContextSwitcher> dcs = mockStatic(DbContextSwitcher.class)) {
            dds.when(() -> DynamicDataSource.getJdbcTemplate(any(), any())).thenReturn(jdbc);
            when(passwordCrypto.decryptIfPresent(any())).thenReturn("pw");

            DataTransferDTO dto = dtoWithTable("t");
            dto.setTransferStructure(false);
            dto.setTransferData(true);

            DataTransferResultVO result = service.executeTransfer(dto);

            assertEquals(1, result.getSuccessTables());
            verify(jdbc).batchUpdate(anyString(), argsCaptor.capture());
            Object[] boundRow = argsCaptor.getValue().get(0);
            Object payloadParam = boundRow[1];
            assertTrue(payloadParam instanceof byte[],
                    "BLOB 参数应为原始 byte[],实际: " + (payloadParam == null ? "null" : payloadParam.getClass()));
            assertArrayEquals(blob, (byte[]) payloadParam);
        }
    }

    // ── 数据传输:INSERT 应按列映射用目标列名(重命名列回归) ─────────────────────
    @Test
    void executeTransfer_dataPhase_usesColumnMappingTargetNames() throws Exception {
        stubDbTypes("MYSQL", "MYSQL");
        JdbcTemplate jdbc = mock(JdbcTemplate.class);
        when(jdbc.queryForObject(startsWith("SELECT COUNT(*)"), eq(Long.class))).thenReturn(1L);
        java.util.LinkedHashMap<String, Object> row = new java.util.LinkedHashMap<>();
        row.put("id", 1);
        row.put("user_name", "alice");
        when(jdbc.queryForList(startsWith("SELECT * FROM")))
                .thenReturn(List.<Map<String, Object>>of(row), List.of());

        org.mockito.ArgumentCaptor<String> sqlCaptor = org.mockito.ArgumentCaptor.forClass(String.class);

        try (MockedStatic<DynamicDataSource> dds = mockStatic(DynamicDataSource.class);
             MockedStatic<DbContextSwitcher> dcs = mockStatic(DbContextSwitcher.class)) {
            dds.when(() -> DynamicDataSource.getJdbcTemplate(any(), any())).thenReturn(jdbc);
            when(passwordCrypto.decryptIfPresent(any())).thenReturn("pw");

            DataTransferDTO dto = dtoWithTable("t");
            dto.setTransferStructure(false);
            dto.setTransferData(true);
            // 源 user_name → 目标 username
            TableTransferConfig.ColumnMappingDTO m = new TableTransferConfig.ColumnMappingDTO();
            m.setSourceColumn("user_name");
            m.setTargetColumn("username");
            dto.getTables().get(0).setColumnMappings(List.of(m));

            DataTransferResultVO result = service.executeTransfer(dto);

            assertEquals(1, result.getSuccessTables());
            verify(jdbc).batchUpdate(sqlCaptor.capture(), anyList());
            String insertSql = sqlCaptor.getValue();
            // mock JdbcTemplate 无 DataSource，resolveDbTypeFromJdbc 兜底 UNKNOWN → SQL 标准双引号
            assertTrue(insertSql.contains("\"username\""), "INSERT 应使用目标列名 username: " + insertSql);
            assertFalse(insertSql.contains("\"user_name\""), "INSERT 不应残留源列名 user_name: " + insertSql);
        }
    }

    // ── batchSize 钳制:null/<=0 回落 1000,上限 100000 ────────────────────────
    @Test
    void normalizeBatchSize_clampsNullZeroNegativeAndUpperBound() {
        assertEquals(1000, DataTransferServiceImpl.normalizeBatchSize(null));
        assertEquals(1000, DataTransferServiceImpl.normalizeBatchSize(0));
        assertEquals(1000, DataTransferServiceImpl.normalizeBatchSize(-5));
        assertEquals(500, DataTransferServiceImpl.normalizeBatchSize(500));
        assertEquals(100000, DataTransferServiceImpl.normalizeBatchSize(999999));
    }

    // ── 分页带主键 ORDER BY(有 PK 时,防跨批重复/漏行) ─────────────────────────
    @Test
    void executeTransfer_dataPhase_ordersByPrimaryKey() throws Exception {
        stubDbTypes("MYSQL", "MYSQL");
        JdbcTemplate jdbc = mock(JdbcTemplate.class);
        when(jdbc.queryForObject(startsWith("SELECT COUNT(*)"), eq(Long.class))).thenReturn(1L);
        // resolvePrimaryKeyColumns 走 jdbc.execute(ConnectionCallback):这里直接桩返回 [id]
        when(jdbc.execute(any(org.springframework.jdbc.core.ConnectionCallback.class)))
                .thenReturn(List.of("id"));
        java.util.LinkedHashMap<String, Object> row = new java.util.LinkedHashMap<>();
        row.put("id", 1);
        row.put("name", "a");

        org.mockito.ArgumentCaptor<String> fetchCaptor = org.mockito.ArgumentCaptor.forClass(String.class);
        when(jdbc.queryForList(fetchCaptor.capture()))
                .thenReturn(List.<Map<String, Object>>of(row), List.of());

        try (MockedStatic<DynamicDataSource> dds = mockStatic(DynamicDataSource.class);
             MockedStatic<DbContextSwitcher> dcs = mockStatic(DbContextSwitcher.class)) {
            dds.when(() -> DynamicDataSource.getJdbcTemplate(any(), any())).thenReturn(jdbc);
            when(passwordCrypto.decryptIfPresent(any())).thenReturn("pw");

            DataTransferDTO dto = dtoWithTable("t");
            dto.setTransferStructure(false);
            dto.setTransferData(true);

            service.executeTransfer(dto);

            String fetchSql = fetchCaptor.getAllValues().get(0);
            // mock JdbcTemplate 无 DataSource，resolveDbTypeFromJdbc 兜底 UNKNOWN → SQL 标准双引号
            assertTrue(fetchSql.contains("ORDER BY \"id\""), "分页应按主键排序: " + fetchSql);
        }
    }

    // ── 迁移预检：H2/DB2/DM 目标无类型映射，从「已知」降级为明确 WARN ─────────────

    @Test
    void precheck_unmappedTargetDialect_emitsExplicitWarn() throws Exception {
        for (String target : List.of("H2", "DB2", "DM")) {
            stubDbTypes("MYSQL", target);
            when(metadataService.getTables(2L, "tgtdb", null)).thenReturn(List.of("t"));
            TableVO meta = new TableVO();
            meta.setColumns(List.of(col("id", "INT")));
            when(metadataService.getTableDetail(1L, "srcdb", null, "t")).thenReturn(meta);

            DataMigrationPrecheckVO vo = service.precheckMigration(dtoWithTable("t"));

            assertTrue(vo.getIssues().stream().anyMatch(i ->
                            "WARN".equals(i.getLevel()) && "UNKNOWN_TARGET_DIALECT".equals(i.getCode())),
                    target + " 目标应给出 UNKNOWN_TARGET_DIALECT WARN: " + vo.getIssues());
            assertEquals("WARN", vo.getStatus(), target + " 目标总体状态应为 WARN");
        }
    }

    @Test
    void precheck_clickhouseAndSqliteTarget_remainKnown_noUnknownDialectWarn() throws Exception {
        for (String target : List.of("CLICKHOUSE", "SQLITE")) {
            stubDbTypes("MYSQL", target);
            when(metadataService.getTables(2L, "tgtdb", null)).thenReturn(List.of("t"));
            TableVO meta = new TableVO();
            meta.setColumns(List.of(col("id", "INT")));
            when(metadataService.getTableDetail(1L, "srcdb", null, "t")).thenReturn(meta);

            DataMigrationPrecheckVO vo = service.precheckMigration(dtoWithTable("t"));

            assertTrue(vo.getIssues().stream().noneMatch(i -> "UNKNOWN_TARGET_DIALECT".equals(i.getCode())),
                    target + " 已有目标族映射，不应再报 UNKNOWN_TARGET_DIALECT: " + vo.getIssues());
        }
    }

    @Test
    void metadataLookups_useIndependentSourceAndTargetSchemas() throws Exception {
        stubDbTypes("POSTGRESQL", "POSTGRESQL");
        DataTransferDTO dto = dtoWithTable("users");
        dto.setSourceSchemaName("source_schema");
        dto.setTargetSchemaName("target_schema");
        when(metadataService.getTables(2L, "tgtdb", "target_schema")).thenReturn(List.of("users"));
        TableVO meta = new TableVO();
        meta.setColumns(List.of(col("id", "INT")));
        when(metadataService.getTableDetail(1L, "srcdb", "source_schema", "users")).thenReturn(meta);

        service.precheckMigration(dto);
        verify(metadataService).getTables(2L, "tgtdb", "target_schema");
        verify(metadataService).getTableDetail(1L, "srcdb", "source_schema", "users");

        reset(metadataService);
        when(metadataService.getTables(1L, "srcdb", "source_schema")).thenReturn(List.of("users"));
        when(metadataService.getTables(2L, "tgtdb", "target_schema")).thenReturn(List.of("users"));
        when(metadataService.getTableDetail(1L, "srcdb", "source_schema", "users")).thenReturn(meta);
        service.previewTransfer(dto);
        verify(metadataService).getTables(1L, "srcdb", "source_schema");
        verify(metadataService).getTables(2L, "tgtdb", "target_schema");
        verify(metadataService).getTableDetail(1L, "srcdb", "source_schema", "users");
    }

    @Test
    void qualifyTableName_postgresqlQualifiesButOtherDialectsRemainBare() throws Exception {
        assertEquals("\"target_schema\".\"users\"",
                callQualifyTableName("users", "target_schema", "POSTGRESQL"));
        assertEquals("\"target_schema\".\"users\"",
                callQualifyTableName("users", "target_schema", "OPENGAUSS"));
        assertEquals("`users`", callQualifyTableName("users", "target_schema", "MYSQL"));
        assertEquals("[users]", callQualifyTableName("users", "target_schema", "SQLSERVER"));
    }

    @Test
    void executeTransfer_postgresqlUsesSourceAndTargetQualifiedSql() throws Exception {
        stubDbTypes("POSTGRESQL", "POSTGRESQL");
        JdbcTemplate jdbc = mock(JdbcTemplate.class);
        javax.sql.DataSource dataSource = mock(javax.sql.DataSource.class);
        java.sql.Connection connection = mock(java.sql.Connection.class);
        java.sql.DatabaseMetaData databaseMetaData = mock(java.sql.DatabaseMetaData.class);
        when(jdbc.getDataSource()).thenReturn(dataSource);
        when(dataSource.getConnection()).thenReturn(connection);
        when(connection.getMetaData()).thenReturn(databaseMetaData);
        when(databaseMetaData.getURL()).thenReturn("jdbc:postgresql://localhost/db");
        when(jdbc.queryForObject("SELECT COUNT(*) FROM \"source_schema\".\"users\"", Long.class))
                .thenReturn(1L);
        java.util.LinkedHashMap<String, Object> row = new java.util.LinkedHashMap<>();
        row.put("id", 1);
        when(jdbc.queryForList("SELECT * FROM \"source_schema\".\"users\" LIMIT 1000 OFFSET 0"))
                .thenReturn(List.of(row));
        when(jdbc.queryForList("SELECT * FROM \"source_schema\".\"users\" LIMIT 1000 OFFSET 1000"))
                .thenReturn(List.of());
        TableVO meta = new TableVO();
        meta.setColumns(List.of(col("id", "INT")));
        when(metadataService.getTableDetail(1L, "srcdb", "source_schema", "users")).thenReturn(meta);
        org.mockito.ArgumentCaptor<String> ddlCaptor = org.mockito.ArgumentCaptor.forClass(String.class);
        org.mockito.ArgumentCaptor<String> insertCaptor = org.mockito.ArgumentCaptor.forClass(String.class);

        try (MockedStatic<DynamicDataSource> dds = mockStatic(DynamicDataSource.class);
             MockedStatic<DbContextSwitcher> dcs = mockStatic(DbContextSwitcher.class)) {
            dds.when(() -> DynamicDataSource.getJdbcTemplate(any(), any())).thenReturn(jdbc);
            when(passwordCrypto.decryptIfPresent(any())).thenReturn("pw");
            DataTransferDTO dto = dtoWithTable("users");
            dto.setSourceSchemaName("source_schema");
            dto.setTargetSchemaName("target_schema");
            dto.setTransferStructure(true);
            dto.setTransferData(true);
            dto.getTables().get(0).setCreateTargetTable(true);

            DataTransferResultVO result = service.executeTransfer(dto);

            assertEquals(1, result.getSuccessTables());
            verify(jdbc).execute(ddlCaptor.capture());
            verify(jdbc).batchUpdate(insertCaptor.capture(), anyList());
            assertTrue(ddlCaptor.getValue().contains("CREATE TABLE \"target_schema\".\"users\""));
            assertTrue(insertCaptor.getValue().startsWith("INSERT INTO \"target_schema\".\"users\""));
            verify(jdbc).queryForObject("SELECT COUNT(*) FROM \"source_schema\".\"users\"", Long.class);
            verify(jdbc).queryForList("SELECT * FROM \"source_schema\".\"users\" LIMIT 1000 OFFSET 0");
        }
    }

    private TableTransferConfig configFor(String name) {
        TableTransferConfig cfg = new TableTransferConfig();
        cfg.setSourceTableName(name);
        cfg.setTargetTableName(name);
        return cfg;
    }

    // ==== 私有方法反射调用工具 ====

    private boolean callNeedsSize(String type, String dbType) throws Exception {
        java.lang.reflect.Method m = DataTransferServiceImpl.class
                .getDeclaredMethod("needsSize", String.class, String.class);
        m.setAccessible(true);
        return (boolean) m.invoke(service, type, dbType);
    }

    private String callQualifyTableName(String table, String schema, String dbType) throws Exception {
        java.lang.reflect.Method m = DataTransferServiceImpl.class
                .getDeclaredMethod("qualifyTableName", String.class, String.class, String.class);
        m.setAccessible(true);
        return (String) m.invoke(service, table, schema, dbType);
    }

    private String callEffectiveSqlSchema(String schema, String database, String dbType) throws Exception {
        java.lang.reflect.Method m = DataTransferServiceImpl.class
                .getDeclaredMethod("effectiveSqlSchema", String.class, String.class, String.class);
        m.setAccessible(true);
        return (String) m.invoke(service, schema, database, dbType);
    }

    private String callBuildFetchSql(String dbType, String quotedTable, String orderBy, int offset, int limit)
            throws Exception {
        java.lang.reflect.Method m = DataTransferServiceImpl.class.getDeclaredMethod(
                "buildFetchSql", String.class, String.class, String.class, int.class, int.class);
        m.setAccessible(true);
        return (String) m.invoke(service, dbType, quotedTable, orderBy, offset, limit);
    }

    // ==== needsSize：PostgreSQL 具名数值类型不接受尺寸参数 ====

    /**
     * 回归：PG 的 int4 被加上 (10) 会导致建表报 bad SQL grammar，
     * 整个数据传输在 CREATE TABLE 阶段就失败。int8 早先因 ClickHouse 被顺带加进白名单，
     * 所以只有 int2/int4/float4/float8 列的表会踩到，缺陷范围窄才活了下来。
     */
    @Test
    void needsSize_postgresNamedNumericTypesTakeNoSize() throws Exception {
        for (String t : List.of("int2", "int4", "int8", "float4", "float8")) {
            assertFalse(callNeedsSize(t, "POSTGRESQL"),
                    "PG 具名数值类型不能带尺寸参数: " + t);
            assertFalse(callNeedsSize(t.toUpperCase(), "POSTGRESQL"),
                    "大小写不应影响判断: " + t);
        }
    }

    @Test
    void needsSize_stillTrueForSizedTypes() throws Exception {
        assertTrue(callNeedsSize("VARCHAR", "POSTGRESQL"), "VARCHAR 仍需要尺寸");
        assertTrue(callNeedsSize("DECIMAL", "MYSQL"), "DECIMAL 仍需要尺寸");
    }

    // ==== qualifyTableName：Oracle 必须 schema.table ====

    /**
     * 回归：Oracle 即使 DbContextSwitcher 切过 CURRENT_SCHEMA，
     * 用裸表名查询仍报 "table or view does not exist"，源端 SELECT COUNT(*) 直接失败。
     */
    @Test
    void qualifyTableName_oracleQualifiesWithSchema() throws Exception {
        assertEquals("\"MAGIC_TEST\".\"T_USER\"",
                callQualifyTableName("T_USER", "MAGIC_TEST", "ORACLE"),
                "Oracle 必须生成 schema.table，两段都带引号");
    }

    @Test
    void qualifyTableName_fallsBackToBareNameWhenSchemaAbsent() throws Exception {
        assertEquals("\"T_USER\"", callQualifyTableName("T_USER", null, "ORACLE"));
        assertEquals("\"T_USER\"", callQualifyTableName("T_USER", "   ", "ORACLE"));
    }

    @Test
    void qualifyTableName_otherDialectsKeepBareQuotedName() throws Exception {
        assertEquals("`t_user`", callQualifyTableName("t_user", "somedb", "MYSQL"),
                "MySQL 依赖 DbContextSwitcher 切库，不强制加前缀");
    }

    @Test
    void effectiveSqlSchema_preservesOracleDatabaseOwnerButNotPostgresqlCatalog() throws Exception {
        assertEquals("ORCL_OWNER", callEffectiveSqlSchema(null, "ORCL_OWNER", "ORACLE"));
        assertEquals("OWNER", callEffectiveSqlSchema("OWNER", "ORCL_OWNER", "ORACLE"));
        assertNull(callEffectiveSqlSchema(null, "app_db", "POSTGRESQL"));
    }

    // ==== 分页行号别名：不再污染 INSERT 列表，也不误删业务真列 ====

    /**
     * 回归：Oracle 分页包装多投影一个行号列，它会出现在 queryForList 的结果键里，
     * 被拼进 INSERT 列表后目标表没有这个列，报 invalid identifier。
     * 别名带 magic_dt_ 前缀，业务表不会撞名。
     */
    @Test
    void buildFetchSql_oracleUsesCollisionProofRowAlias() throws Exception {
        String sql = callBuildFetchSql("ORACLE", "\"S\".\"T\"", "", 10, 5);
        assertTrue(sql.contains(DataTransferServiceImpl.ORACLE_PAGE_ROW_ALIAS),
                "Oracle 分页应使用带前缀的行号别名: " + sql);
        assertFalse(sql.matches("(?s).*\\bROWNUM\\s+rn_\\b.*"),
                "不应再使用易撞名的裸 rn_ 别名: " + sql);
        assertTrue(DataTransferServiceImpl.ORACLE_PAGE_ROW_ALIAS.startsWith("magic_dt_"),
                "别名需带专用前缀以避免撞上业务列名");
    }

    @Test
    void buildFetchSql_nonOracleHasNoRowAlias() throws Exception {
        String sql = callBuildFetchSql("MYSQL", "`t`", "", 10, 5);
        assertFalse(sql.contains(DataTransferServiceImpl.ORACLE_PAGE_ROW_ALIAS),
                "非 Oracle 不需要行号包装: " + sql);
    }

    @Test
    void stripPaginationAlias_removesAliasCaseInsensitively() {
        // Oracle 把未加引号的标识符折成大写，结果键是 MAGIC_DT_RN_
        Map<String, Object> row = new java.util.LinkedHashMap<>();
        row.put("ID", 1);
        row.put("NAME", "a");
        row.put(DataTransferServiceImpl.ORACLE_PAGE_ROW_ALIAS.toUpperCase(), 1);
        List<Map<String, Object>> rows = new ArrayList<>(List.of(row));

        DataTransferServiceImpl.stripPaginationAlias(rows);

        assertEquals(List.of("ID", "NAME"), new ArrayList<>(rows.get(0).keySet()),
                "分页行号列必须剥掉，其余源列顺序不变");
    }

    /**
     * 关键回归：旧实现按名字黑名单过滤 RN_，源表真有 RN_ 列时会被静默丢掉——
     * 传输"成功"但目标少一列数据。现在只剥自己注入的专用别名，业务真列必须留下。
     */
    @Test
    void stripPaginationAlias_keepsGenuineBusinessColumnNamedRn() {
        Map<String, Object> row = new java.util.LinkedHashMap<>();
        row.put("ID", 1);
        row.put("RN_", "业务真列");
        row.put("ROWNUM", "也是业务真列");
        row.put(DataTransferServiceImpl.ORACLE_PAGE_ROW_ALIAS.toUpperCase(), 7);
        List<Map<String, Object>> rows = new ArrayList<>(List.of(row));

        DataTransferServiceImpl.stripPaginationAlias(rows);

        assertEquals(List.of("ID", "RN_", "ROWNUM"), new ArrayList<>(rows.get(0).keySet()),
                "名叫 RN_/ROWNUM 的业务真列不能被误删");
        assertEquals("业务真列", rows.get(0).get("RN_"));
    }

    @Test
    void stripPaginationAlias_toleratesNullAndEmptyInput() {
        assertDoesNotThrow(() -> DataTransferServiceImpl.stripPaginationAlias(null));
        assertDoesNotThrow(() -> DataTransferServiceImpl.stripPaginationAlias(new ArrayList<>()));
        List<Map<String, Object>> withNull = new ArrayList<>();
        withNull.add(null);
        assertDoesNotThrow(() -> DataTransferServiceImpl.stripPaginationAlias(withNull));
    }
}
