package com.magicsqlai.service.impl;

import com.magicsqlai.common.BusinessException;
import com.magicsqlai.common.DbContextSwitcher;
import com.magicsqlai.common.SqlDialectHelper;
import com.magicsqlai.config.DynamicDataSource;
import com.magicsqlai.dto.DataCompareDTO;
import com.magicsqlai.dto.DataCompareRowsDTO;
import com.magicsqlai.dto.DataCompareScriptDTO;
import com.magicsqlai.entity.DataSource;
import com.magicsqlai.mapper.DataSourceMapper;
import com.magicsqlai.service.DataCompareService;
import com.magicsqlai.service.DataSourcePasswordCrypto;
import com.magicsqlai.service.MetadataService;
import com.magicsqlai.vo.DataCompareResultVO;
import com.magicsqlai.vo.DataCompareResultVO.RowDiff;
import com.magicsqlai.vo.DataCompareResultVO.RowDiffSummary;
import com.magicsqlai.vo.SyncScriptResultVO;
import com.magicsqlai.vo.TableVO;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.beans.BeanUtils;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;

import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.sql.SQLException;
import java.util.*;
import java.util.stream.Collectors;

import static com.magicsqlai.common.SqlDialectHelper.*;

@Slf4j
@Service
@RequiredArgsConstructor
public class DataCompareServiceImpl implements DataCompareService {

    private static final int DEFAULT_BATCH_SIZE = 5000;
    private static final int MAX_DIFF_PREVIEW = 1000;
    private static final int MAX_SELECTED_ROW_COMPARE = 500;

    private final MetadataService metadataService;
    private final DataSourceMapper dataSourceMapper;
    private final DataSourcePasswordCrypto passwordCrypto;

    private final java.util.concurrent.ConcurrentHashMap<String, com.magicsqlai.vo.CompareProgressVO> progressMap = new java.util.concurrent.ConcurrentHashMap<>();

    @Override
    public com.magicsqlai.vo.MultiTableDataCompareResultVO compareMultipleTables(DataCompareDTO dto) throws SQLException {
        List<String> tables = dto.getTableNames();
        if (tables == null || tables.isEmpty()) {
            // Fall back to single table
            tables = dto.getTableName() != null ? List.of(dto.getTableName()) : List.of();
        }

        com.magicsqlai.vo.MultiTableDataCompareResultVO multiResult = new com.magicsqlai.vo.MultiTableDataCompareResultVO();
        List<com.magicsqlai.vo.MultiTableDataCompareResultVO.TableCompareResult> results = new ArrayList<>();

        for (String tableName : tables) {
            com.magicsqlai.vo.MultiTableDataCompareResultVO.TableCompareResult tcr = new com.magicsqlai.vo.MultiTableDataCompareResultVO.TableCompareResult();
            tcr.setTableName(tableName);
            try {
                DataCompareDTO singleDto = new DataCompareDTO();
                singleDto.setSourceDataSourceId(dto.getSourceDataSourceId());
                singleDto.setSourceDatabaseName(dto.getSourceDatabaseName());
                singleDto.setSourceSchemaName(dto.getSourceSchemaName());
                singleDto.setTargetDataSourceId(dto.getTargetDataSourceId());
                singleDto.setTargetDatabaseName(dto.getTargetDatabaseName());
                singleDto.setTargetSchemaName(dto.getTargetSchemaName());
                singleDto.setTableName(tableName);
                singleDto.setBatchSize(dto.getBatchSize());
                singleDto.setMaxRows(dto.getMaxRows());
                singleDto.setUseAllColumnsAsKey(dto.getUseAllColumnsAsKey());
                tcr.setResult(compareData(singleDto));
            } catch (Exception e) {
                tcr.setError(e.getMessage());
            }
            results.add(tcr);
        }

        multiResult.setResults(results);
        return multiResult;
    }

    @Override
    public com.magicsqlai.vo.CompareProgressVO getProgress(String taskId) {
        return progressMap.getOrDefault(taskId, new com.magicsqlai.vo.CompareProgressVO());
    }

    @Override
    public DataCompareResultVO compareRows(DataCompareRowsDTO dto) throws SQLException {
        if (dto.getKeys() == null || dto.getKeys().isEmpty()) {
            throw new BusinessException("请选择要比对的记录");
        }
        if (dto.getKeys().size() > MAX_SELECTED_ROW_COMPARE) {
            throw new BusinessException("单次最多支持比对 " + MAX_SELECTED_ROW_COMPARE + " 条记录");
        }

        String sourceDbType = resolveDbType(dto.getSourceDataSourceId());
        String targetDbType = resolveDbType(dto.getTargetDataSourceId());

        TableVO sourceMeta = metadataService.getTableDetail(
                dto.getSourceDataSourceId(), dto.getSourceDatabaseName(), dto.getSourceSchemaName(), dto.getTableName());
        if (sourceMeta == null || sourceMeta.getColumns() == null || sourceMeta.getColumns().isEmpty()) {
            throw new BusinessException("源表不存在或无列信息: " + dto.getTableName());
        }

        List<String> sourceColumns = sourceMeta.getColumns().stream()
                .map(TableVO.ColumnVO::getColumnName)
                .collect(Collectors.toList());
        List<String> comparableColumns = sourceMeta.getColumns().stream()
                .filter(c -> !isBlobType(c.getDataType()))
                .map(TableVO.ColumnVO::getColumnName)
                .collect(Collectors.toList());
        List<String> keyColumns = resolveRequestedColumns(dto.getKeyColumns(), sourceColumns, "定位字段");
        List<String> compareColumns = dto.getCompareColumns() == null || dto.getCompareColumns().isEmpty()
                ? comparableColumns
                : resolveRequestedColumns(dto.getCompareColumns(), comparableColumns, "比对字段");
        List<String> selectColumns = new ArrayList<>();
        for (String col : keyColumns) {
            if (!selectColumns.contains(col)) selectColumns.add(col);
        }
        for (String col : compareColumns) {
            if (!selectColumns.contains(col)) selectColumns.add(col);
        }

        JdbcTemplate sourceJdbc = getJdbcTemplate(dto.getSourceDataSourceId(), dto.getSourceDatabaseName(), dto.getSourceSchemaName());
        JdbcTemplate targetJdbc = getJdbcTemplate(dto.getTargetDataSourceId(), dto.getTargetDatabaseName(), dto.getTargetSchemaName());
        Map<String, Map<String, Object>> sourceRows = fetchRowsByKeys(sourceJdbc, sourceDbType,
                dto.getSourceSchemaName(), dto.getTableName(), selectColumns, keyColumns, dto.getKeys());
        Map<String, Map<String, Object>> targetRows = fetchRowsByKeys(targetJdbc, targetDbType,
                dto.getTargetSchemaName(), dto.getTableName(), selectColumns, keyColumns, dto.getKeys());

        List<RowDiff> diffs = new ArrayList<>();
        RowDiffSummary summary = new RowDiffSummary();

        for (Map<String, Object> requestedKey : dto.getKeys()) {
            Map<String, Object> pkValues = projectKeyValues(keyColumns, requestedKey);
            String pkKey = buildPkKeyFromValues(keyColumns, pkValues);
            Map<String, Object> sourceRow = sourceRows.get(pkKey);
            Map<String, Object> targetRow = targetRows.get(pkKey);

            if (sourceRow == null && targetRow == null) {
                continue;
            }
            if (sourceRow != null && targetRow == null) {
                RowDiff diff = new RowDiff();
                diff.setDiffType("ADDED");
                diff.setPkValues(pkValues);
                diff.setRowData(projectRow(sourceRow, selectColumns));
                diff.setSourceValues(projectRow(sourceRow, selectColumns));
                diffs.add(diff);
                summary.setAddedRows(summary.getAddedRows() + 1);
                continue;
            }
            if (sourceRow == null) {
                RowDiff diff = new RowDiff();
                diff.setDiffType("DELETED");
                diff.setPkValues(pkValues);
                diff.setRowData(projectRow(targetRow, selectColumns));
                diff.setTargetValues(projectRow(targetRow, selectColumns));
                diffs.add(diff);
                summary.setDeletedRows(summary.getDeletedRows() + 1);
                continue;
            }

            List<String> diffColumns = new ArrayList<>();
            for (String col : compareColumns) {
                Object sv = getColumnValue(sourceRow, col);
                Object tv = getColumnValue(targetRow, col);
                if (!Objects.equals(normalizeValue(sv), normalizeValue(tv))) {
                    diffColumns.add(col);
                }
            }
            if (diffColumns.isEmpty()) {
                summary.setUnchangedRows(summary.getUnchangedRows() + 1);
            } else {
                RowDiff diff = new RowDiff();
                diff.setDiffType("MODIFIED");
                diff.setPkValues(pkValues);
                diff.setSourceValues(projectRow(sourceRow, selectColumns));
                diff.setTargetValues(projectRow(targetRow, selectColumns));
                diff.setDiffColumns(diffColumns);
                diffs.add(diff);
                summary.setModifiedRows(summary.getModifiedRows() + 1);
            }
        }

        DataCompareResultVO result = new DataCompareResultVO();
        result.setSourceDbType(sourceDbType);
        result.setTargetDbType(targetDbType);
        result.setTableName(dto.getTableName());
        result.setHasPrimaryKey(true);
        result.setPrimaryKeyColumns(keyColumns);
        result.setSourceColumns(compareColumns);
        result.setTargetColumns(compareColumns);
        result.setSourceRowCount(sourceRows.size());
        result.setTargetRowCount(targetRows.size());
        result.setSummary(summary);
        result.setDiffs(diffs);
        result.setTruncated(false);
        return result;
    }

    @Override
    public DataCompareResultVO compareData(DataCompareDTO dto) throws SQLException {
        String sourceDbType = resolveDbType(dto.getSourceDataSourceId());
        String targetDbType = resolveDbType(dto.getTargetDataSourceId());

        TableVO sourceMeta;
        try {
            sourceMeta = metadataService.getTableDetail(
                    dto.getSourceDataSourceId(), dto.getSourceDatabaseName(), dto.getSourceSchemaName(), dto.getTableName());
        } catch (Exception e) {
            throw new BusinessException("读取源端表 " + dto.getTableName() + " 失败，可能缺少数据库读取权限：" + rootMessage(e), e);
        }
        if (sourceMeta == null || sourceMeta.getColumns() == null || sourceMeta.getColumns().isEmpty()) {
            throw new BusinessException("源表不存在或无列信息: " + dto.getTableName());
        }

        // 确定主键列
        List<String> pkColumns = sourceMeta.getColumns().stream()
                .filter(c -> Boolean.TRUE.equals(c.getPrimaryKey()))
                .map(TableVO.ColumnVO::getColumnName)
                .collect(Collectors.toList());

        boolean hasPrimaryKey = !pkColumns.isEmpty();
        boolean useAllColsAsKey = Boolean.TRUE.equals(dto.getUseAllColumnsAsKey());

        if (!hasPrimaryKey && !useAllColsAsKey) {
            // 无主键且未选择全列作键，返回警告
            DataCompareResultVO result = new DataCompareResultVO();
            result.setSourceDbType(sourceDbType);
            result.setTargetDbType(targetDbType);
            result.setTableName(dto.getTableName());
            result.setHasPrimaryKey(false);
            result.setPrimaryKeyColumns(Collections.emptyList());
            result.setSourceColumns(sourceMeta.getColumns().stream().map(TableVO.ColumnVO::getColumnName).collect(Collectors.toList()));
            result.setSourceRowCount(countRows(dto.getSourceDataSourceId(), dto.getSourceDatabaseName(), dto.getSourceSchemaName(), dto.getTableName(), sourceDbType));
            result.setTargetRowCount(countRows(dto.getTargetDataSourceId(), dto.getTargetDatabaseName(), dto.getTargetSchemaName(), dto.getTableName(), targetDbType));
            result.setSummary(new RowDiffSummary());
            result.setDiffs(Collections.emptyList());
            return result;
        }

        // 确定用作行标识的列
        List<String> keyColumns = hasPrimaryKey ? pkColumns :
                sourceMeta.getColumns().stream().map(TableVO.ColumnVO::getColumnName).collect(Collectors.toList());

        // 获取全部数据列（排除 BLOB 类型）
        List<String> allColumns = sourceMeta.getColumns().stream()
                .filter(c -> !isBlobType(c.getDataType()))
                .map(TableVO.ColumnVO::getColumnName)
                .collect(Collectors.toList());

        JdbcTemplate sourceJdbc = getJdbcTemplate(dto.getSourceDataSourceId(), dto.getSourceDatabaseName(), dto.getSourceSchemaName());
        JdbcTemplate targetJdbc = getJdbcTemplate(dto.getTargetDataSourceId(), dto.getTargetDatabaseName(), dto.getTargetSchemaName());

        long sourceRowCount = countRows(dto.getSourceDataSourceId(), dto.getSourceDatabaseName(), dto.getSourceSchemaName(), dto.getTableName(), sourceDbType);
        long targetRowCount = countRows(dto.getTargetDataSourceId(), dto.getTargetDatabaseName(), dto.getTargetSchemaName(), dto.getTableName(), targetDbType);

        int batchSize = dto.getBatchSize() != null && dto.getBatchSize() > 0 ? dto.getBatchSize() : DEFAULT_BATCH_SIZE;
        int maxRows = dto.getMaxRows() != null && dto.getMaxRows() > 0 ? dto.getMaxRows() : 0;

        // 分批排序归并对比
        List<RowDiff> diffs = new ArrayList<>();
        RowDiffSummary summary = new RowDiffSummary();
        boolean truncated = false;

        // 构建校验和 SQL
        String sourceChecksumSql = buildChecksumSql(sourceDbType, dto.getSourceSchemaName(), dto.getTableName(), keyColumns, allColumns);
        String targetChecksumSql = buildChecksumSql(targetDbType, dto.getTargetSchemaName(), dto.getTableName(), keyColumns, allColumns);

        long sourceOffset = 0;
        long targetOffset = 0;
        long processedRows = 0;

        // 取第一批
        List<Map<String, Object>> sourceBatch = fetchChecksumBatch(sourceJdbc, sourceChecksumSql, sourceDbType, 0, batchSize, allColumns);
        List<Map<String, Object>> targetBatch = fetchChecksumBatch(targetJdbc, targetChecksumSql, targetDbType, 0, batchSize, allColumns);

        int sourceIdx = 0;
        int targetIdx = 0;

        while (sourceIdx < sourceBatch.size() || targetIdx < targetBatch.size()) {
            if (maxRows > 0 && processedRows >= maxRows) break;

            String sourcePk = sourceIdx < sourceBatch.size() ? buildPkKey(keyColumns, sourceBatch.get(sourceIdx)) : null;
            String targetPk = targetIdx < targetBatch.size() ? buildPkKey(keyColumns, targetBatch.get(targetIdx)) : null;

            if (sourcePk != null && (targetPk == null || sourcePk.compareTo(targetPk) < 0)) {
                // 源端独有 → ADDED
                if (diffs.size() < MAX_DIFF_PREVIEW) {
                    diffs.add(buildAddedDiff(keyColumns, sourceBatch.get(sourceIdx), allColumns, sourceDbType, dto, sourceJdbc));
                }
                summary.setAddedRows(summary.getAddedRows() + 1);
                sourceIdx++;
            } else if (targetPk != null && (sourcePk == null || targetPk.compareTo(sourcePk) < 0)) {
                // 目标端独有 → DELETED
                if (diffs.size() < MAX_DIFF_PREVIEW) {
                    diffs.add(buildDeletedDiff(keyColumns, targetBatch.get(targetIdx), allColumns, targetDbType, dto, targetJdbc));
                }
                summary.setDeletedRows(summary.getDeletedRows() + 1);
                targetIdx++;
            } else {
                // PK 匹配，比较校验和
                String sourceChk = String.valueOf(sourceBatch.get(sourceIdx).getOrDefault("_chk", ""));
                String targetChk = String.valueOf(targetBatch.get(targetIdx).getOrDefault("_chk", ""));
                if (!sourceChk.equals(targetChk)) {
                    if (diffs.size() < MAX_DIFF_PREVIEW) {
                        diffs.add(buildModifiedDiff(keyColumns, sourceBatch.get(sourceIdx), allColumns,
                                sourceDbType, targetDbType, dto, sourceJdbc, targetJdbc));
                    }
                    summary.setModifiedRows(summary.getModifiedRows() + 1);
                } else {
                    summary.setUnchangedRows(summary.getUnchangedRows() + 1);
                }
                sourceIdx++;
                targetIdx++;
            }
            processedRows++;

            // 源端批次用完，取下一批（取到空批直接留空，由 while 的 size 守卫自然终止；
            // 不再用「空 map 哨兵」占位，否则两端同时到末尾会被当成一条 unchanged 多计数，
            // 且一端为空表时另一端哨兵会触发 batch.get(idx) 越界。）
            if (sourceIdx >= sourceBatch.size() && sourcePk != null) {
                sourceOffset += batchSize;
                sourceBatch = fetchChecksumBatch(sourceJdbc, sourceChecksumSql, sourceDbType, sourceOffset, batchSize, allColumns);
                sourceIdx = 0;
            }
            // 目标端批次用完，取下一批
            if (targetIdx >= targetBatch.size() && targetPk != null) {
                targetOffset += batchSize;
                targetBatch = fetchChecksumBatch(targetJdbc, targetChecksumSql, targetDbType, targetOffset, batchSize, allColumns);
                targetIdx = 0;
            }
        }

        // 检查是否超过预览上限
        truncated = (summary.getAddedRows() + summary.getDeletedRows() + summary.getModifiedRows()) > MAX_DIFF_PREVIEW;

        DataCompareResultVO result = new DataCompareResultVO();
        result.setSourceDbType(sourceDbType);
        result.setTargetDbType(targetDbType);
        result.setTableName(dto.getTableName());
        result.setHasPrimaryKey(hasPrimaryKey);
        result.setPrimaryKeyColumns(keyColumns);
        result.setSourceColumns(allColumns);
        result.setTargetColumns(allColumns);
        result.setSourceRowCount(sourceRowCount);
        result.setTargetRowCount(targetRowCount);
        result.setSummary(summary);
        result.setDiffs(diffs);
        result.setTruncated(truncated);
        return result;
    }

    @Override
    public SyncScriptResultVO generateDataSyncScripts(DataCompareScriptDTO dto) throws SQLException {
        String targetDbType = resolveDbType(dto.getTargetDataSourceId());

        // 获取目标表元数据用于列信息
        TableVO targetMeta = metadataService.getTableDetail(
                dto.getTargetDataSourceId(), dto.getTargetDatabaseName(), dto.getTargetSchemaName(), dto.getTableName());
        List<String> columns = targetMeta != null && targetMeta.getColumns() != null
                ? targetMeta.getColumns().stream().map(TableVO.ColumnVO::getColumnName).collect(Collectors.toList())
                : Collections.emptyList();

        List<SyncScriptResultVO.ScriptItem> scripts = new ArrayList<>();

        for (DataCompareScriptDTO.SelectedDiff diff : dto.getSelectedDiffs()) {
            switch (diff.getDiffType()) {
                case "ADDED" -> {
                    if (diff.getSourceValues() != null) {
                        SyncScriptResultVO.ScriptItem item = new SyncScriptResultVO.ScriptItem();
                        item.setType("DATA_INSERT");
                        item.setLabel("INSERT " + dto.getTableName() + " " + formatPkValues(diff.getPkValues()));
                        item.setSql(buildInsertSql(targetDbType, dto.getTargetSchemaName(), dto.getTableName(), columns, diff.getSourceValues()));
                        scripts.add(item);
                    }
                }
                case "DELETED" -> {
                    if (diff.getPkValues() != null) {
                        SyncScriptResultVO.ScriptItem item = new SyncScriptResultVO.ScriptItem();
                        item.setType("DATA_DELETE");
                        item.setLabel("DELETE " + dto.getTableName() + " " + formatPkValues(diff.getPkValues()));
                        item.setSql(buildDeleteSql(targetDbType, dto.getTargetSchemaName(), dto.getTableName(), diff.getPkValues()));
                        scripts.add(item);
                    }
                }
                case "MODIFIED" -> {
                    if (diff.getSourceValues() != null && diff.getPkValues() != null) {
                        // 找出差异列：sourceValues 中与 targetValues 不同的列
                        Map<String, Object> srcVals = diff.getSourceValues();
                        // SET 子句包含所有非PK列的源端值（简化处理）
                        List<String> pkCols = srcVals.keySet().stream()
                                .filter(k -> diff.getPkValues().containsKey(k))
                                .collect(Collectors.toList());
                        Map<String, Object> setVals = new LinkedHashMap<>(srcVals);
                        pkCols.forEach(setVals::remove);

                        if (!setVals.isEmpty()) {
                            SyncScriptResultVO.ScriptItem item = new SyncScriptResultVO.ScriptItem();
                            item.setType("DATA_UPDATE");
                            item.setLabel("UPDATE " + dto.getTableName() + " " + formatPkValues(diff.getPkValues()));
                            item.setSql(buildUpdateSql(targetDbType, dto.getTargetSchemaName(), dto.getTableName(), setVals, diff.getPkValues()));
                            scripts.add(item);
                        }
                    }
                }
            }
        }

        SyncScriptResultVO result = new SyncScriptResultVO();
        result.setScripts(scripts);
        String fullScript = scripts.stream()
                .map(s -> "-- " + s.getLabel() + "\n" + s.getSql() + ";")
                .collect(Collectors.joining("\n\n"));
        result.setFullScript(fullScript);
        return result;
    }

    // ==================== Checksum SQL 构建 ====================

    private String buildChecksumSql(String dbType, String schemaName, String tableName, List<String> keyColumns, List<String> allColumns) {
        String qTable = qualifiedTable(dbType, schemaName, tableName);

        // 构建 MD5 表达式
        String md5Expr = buildMd5Expression(dbType, allColumns);

        // SELECT pk1, pk2, md5_expr AS _chk FROM table ORDER BY pk1, pk2
        String selectCols = keyColumns.stream().map(c -> q(c, dbType)).collect(Collectors.joining(", "));
        String orderBy = keyColumns.stream().map(c -> q(c, dbType)).collect(Collectors.joining(", "));

        if (isMySQLFamily(dbType)) {
            return "SELECT " + selectCols + ", " + md5Expr + " AS _chk FROM " + qTable +
                    " ORDER BY " + orderBy + " LIMIT ? OFFSET ?";
        } else if (isPGFamily(dbType)) {
            return "SELECT " + selectCols + ", " + md5Expr + " AS _chk FROM " + qTable +
                    " ORDER BY " + orderBy + " LIMIT ? OFFSET ?";
        } else if ("SQLSERVER".equalsIgnoreCase(dbType)) {
            return "SELECT " + selectCols + ", " + md5Expr + " AS _chk FROM " + qTable +
                    " ORDER BY " + orderBy + " OFFSET ? ROWS FETCH NEXT ? ROWS ONLY";
        } else if (isOracleFamily(dbType)) {
            // Oracle/DM/OceanBase Oracle: 查全部列，Java 端计算。
            // 11g 无 OFFSET/FETCH（12c+ 才有），用 ROWNUM 双层包装；
            // 绑定顺序为 (offset + batchSize, offset)，与 fetchChecksumBatch 的 oracle 分支对应。
            String allCols = allColumns.stream().map(c -> q(c, dbType)).collect(Collectors.joining(", "));
            return "SELECT * FROM (SELECT chk_inner_.*, ROWNUM chk_rn_ FROM (SELECT " + allCols + " FROM " + qTable +
                    " ORDER BY " + orderBy + ") chk_inner_ WHERE ROWNUM <= ?) WHERE chk_rn_ > ?";
        } else if ("DB2".equalsIgnoreCase(dbType)) {
            // DB2: 查全部列，Java 端计算
            String allCols = allColumns.stream().map(c -> q(c, dbType)).collect(Collectors.joining(", "));
            return "SELECT " + allCols + " FROM " + qTable +
                    " ORDER BY " + orderBy + " OFFSET ? ROWS FETCH FIRST ? ROWS ONLY";
        } else {
            // 通用: 查全部列，Java 端计算
            String allCols = allColumns.stream().map(c -> q(c, dbType)).collect(Collectors.joining(", "));
            return "SELECT " + allCols + " FROM " + qTable +
                    " ORDER BY " + orderBy + " LIMIT ? OFFSET ?";
        }
    }

    private String buildMd5Expression(String dbType, List<String> columns) {
        if (isMySQLFamily(dbType)) {
            // MySQL: MD5(CONCAT_WS('|', COALESCE(`col1`, ''), COALESCE(`col2`, ''), ...))
            String args = columns.stream()
                    .map(c -> "COALESCE(" + q(c, dbType) + ", '')")
                    .collect(Collectors.joining(", "));
            return "MD5(CONCAT_WS('|', " + args + "))";
        } else if (isPGFamily(dbType)) {
            // PostgreSQL: MD5(CONCAT_WS('|', COALESCE(col1::text,''), ...))
            String args = columns.stream()
                    .map(c -> "COALESCE(\"" + c.replace("\"", "\"\"") + "\"::text, '')")
                    .collect(Collectors.joining(", "));
            return "MD5(CONCAT_WS('|', " + args + "))";
        } else if ("SQLSERVER".equalsIgnoreCase(dbType)) {
            // SQL Server: CONVERT(VARCHAR(32), HASHBYTES('MD5', CONCAT(...)), 2)
            String args = columns.stream()
                    .map(c -> "COALESCE(CAST([" + c.replace("]", "]]") + "] AS NVARCHAR(MAX)), '')")
                    .collect(Collectors.joining(", N'|', "));
            return "CONVERT(VARCHAR(32), HASHBYTES('MD5', CONCAT(" + args + ")), 2)";
        }
        // 通用: 不生成 MD5，由 Java 端计算
        return null;
    }

    /**
     * 分页子句里第一个 `?` 是不是偏移量。
     *
     * 与 buildChecksumSql 的分支一一对应：SQLServer 和 DB2 写的都是
     * `OFFSET ? ROWS FETCH ... ? ROWS ONLY`（偏移在前），其余方言是
     * `LIMIT ? OFFSET ?`（行数在前）。Oracle 走 ROWNUM 双层包装，不适用本判定。
     *
     * 抽成一个方法是因为绑定顺序反了不会抛语法错，只会静默取错行区间：
     * DB2 原先落到 else 分支按 (batchSize, offset) 绑定，offset=0 的第一批
     * 就变成 `OFFSET 500 ROWS FETCH FIRST 0 ROWS`，整批数据被跳过，
     * 对比结果把两边的行全判成「缺失」。
     */
    private boolean isOffsetBoundFirst(String dbType) {
        return "SQLSERVER".equalsIgnoreCase(dbType) || "DB2".equalsIgnoreCase(dbType);
    }

    private List<Map<String, Object>> fetchChecksumBatch(JdbcTemplate jdbc, String sql, String dbType, long offset, int batchSize, List<String> allColumns) {
        try {
            List<Map<String, Object>> rows;
            if (isOracleFamily(dbType)) {
                // ROWNUM 双层包装的两个绑定依次为：ROWNUM <= offset + batchSize、chk_rn_ > offset
                rows = SqlExecutorServiceImpl.sanitizeRows(jdbc.queryForList(sql, (int) (offset + batchSize), (int) offset));
            } else if (isOffsetBoundFirst(dbType)) {
                rows = SqlExecutorServiceImpl.sanitizeRows(jdbc.queryForList(sql, (int) offset, batchSize));
            } else {
                rows = SqlExecutorServiceImpl.sanitizeRows(jdbc.queryForList(sql, batchSize, offset));
            }
            // 通用数据库（无内置 MD5）：Java 端计算 checksum
            if (buildMd5Expression(dbType, allColumns) == null && rows != null) {
                for (Map<String, Object> row : rows) {
                    String checksum = computeRowChecksum(row, allColumns);
                    row.put("_chk", checksum);
                }
            }
            return rows;
        } catch (Exception e) {
            throw new BusinessException("查询数据失败: " + e.getMessage());
        }
    }

    private String computeRowChecksum(Map<String, Object> row, List<String> columns) {
        try {
            MessageDigest md = MessageDigest.getInstance("MD5");
            for (String col : columns) {
                Object val = row.get(col);
                if (val != null) {
                    md.update(String.valueOf(val).getBytes(StandardCharsets.UTF_8));
                }
                md.update((byte) '|');
            }
            byte[] digest = md.digest();
            StringBuilder sb = new StringBuilder();
            for (byte b : digest) {
                sb.append(String.format("%02x", b));
            }
            return sb.toString();
        } catch (Exception e) {
            return "";
        }
    }

    // ==================== PK 和行数据辅助方法 ====================

    private String buildPkKey(List<String> pkColumns, Map<String, Object> row) {
        if (row == null || row.isEmpty()) return null;
        return pkColumns.stream()
                .map(c -> String.valueOf(row.getOrDefault(c, "")))
                .collect(Collectors.joining("|"));
    }

    private RowDiff buildAddedDiff(List<String> pkColumns, Map<String, Object> checksumRow,
                                   List<String> allColumns, String sourceDbType,
                                   DataCompareDTO dto, JdbcTemplate sourceJdbc) {
        Map<String, Object> pkValues = extractPkValues(pkColumns, checksumRow);
        Map<String, Object> rowData = fetchFullRow(sourceJdbc, sourceDbType, dto.getSourceSchemaName(), dto.getTableName(), allColumns, pkColumns, pkValues);

        RowDiff diff = new RowDiff();
        diff.setDiffType("ADDED");
        diff.setPkValues(pkValues);
        diff.setRowData(rowData);
        diff.setSourceValues(rowData);
        return diff;
    }

    private RowDiff buildDeletedDiff(List<String> pkColumns, Map<String, Object> checksumRow,
                                     List<String> allColumns, String targetDbType,
                                     DataCompareDTO dto, JdbcTemplate targetJdbc) {
        Map<String, Object> pkValues = extractPkValues(pkColumns, checksumRow);
        Map<String, Object> rowData = fetchFullRow(targetJdbc, targetDbType, dto.getTargetSchemaName(), dto.getTableName(), allColumns, pkColumns, pkValues);

        RowDiff diff = new RowDiff();
        diff.setDiffType("DELETED");
        diff.setPkValues(pkValues);
        diff.setRowData(rowData);
        diff.setTargetValues(rowData);
        return diff;
    }

    private String rootMessage(Throwable error) {
        Throwable root = error;
        while (root.getCause() != null) root = root.getCause();
        return root.getMessage() == null ? root.getClass().getSimpleName() : root.getMessage();
    }

    private RowDiff buildModifiedDiff(List<String> pkColumns, Map<String, Object> checksumRow,
                                      List<String> allColumns, String sourceDbType, String targetDbType,
                                      DataCompareDTO dto, JdbcTemplate sourceJdbc, JdbcTemplate targetJdbc) {
        Map<String, Object> pkValues = extractPkValues(pkColumns, checksumRow);
        Map<String, Object> sourceValues = fetchFullRow(sourceJdbc, sourceDbType, dto.getSourceSchemaName(), dto.getTableName(), allColumns, pkColumns, pkValues);
        Map<String, Object> targetValues = fetchFullRow(targetJdbc, targetDbType, dto.getTargetSchemaName(), dto.getTableName(), allColumns, pkColumns, pkValues);

        // 找出差异列
        List<String> diffColumns = new ArrayList<>();
        for (String col : allColumns) {
            Object sv = sourceValues.get(col);
            Object tv = targetValues.get(col);
            if (!Objects.equals(normalizeValue(sv), normalizeValue(tv))) {
                diffColumns.add(col);
            }
        }

        RowDiff diff = new RowDiff();
        diff.setDiffType("MODIFIED");
        diff.setPkValues(pkValues);
        diff.setSourceValues(sourceValues);
        diff.setTargetValues(targetValues);
        diff.setDiffColumns(diffColumns);
        return diff;
    }

    private Map<String, Object> extractPkValues(List<String> pkColumns, Map<String, Object> row) {
        Map<String, Object> pkValues = new LinkedHashMap<>();
        for (String col : pkColumns) {
            pkValues.put(col, row.get(col));
        }
        return pkValues;
    }

    private Map<String, Object> fetchFullRow(JdbcTemplate jdbc, String dbType, String schemaName, String tableName,
                                             List<String> columns, List<String> pkColumns, Map<String, Object> pkValues) {
        String qTable = qualifiedTable(dbType, schemaName, tableName);
        String whereClause = pkColumns.stream()
                .map(c -> q(c, dbType) + " = ?")
                .collect(Collectors.joining(" AND "));
        String sql = "SELECT * FROM " + qTable + " WHERE " + whereClause;

        Object[] params = pkColumns.stream().map(pkValues::get).toArray();
        try {
            List<Map<String, Object>> rows = SqlExecutorServiceImpl.sanitizeRows(jdbc.queryForList(sql, params));
            return rows.isEmpty() ? Collections.emptyMap() : rows.get(0);
        } catch (Exception e) {
            throw new BusinessException("查询行数据失败: " + e.getMessage());
        }
    }

    // ==================== 行数统计 ====================

    private List<String> resolveRequestedColumns(List<String> requested, List<String> available, String label) {
        if (requested == null || requested.isEmpty()) {
            throw new BusinessException("请指定" + label);
        }
        Map<String, String> columnMap = available.stream()
                .filter(Objects::nonNull)
                .collect(Collectors.toMap(c -> c.toLowerCase(Locale.ROOT), c -> c, (a, b) -> a, LinkedHashMap::new));
        List<String> resolved = new ArrayList<>();
        for (String raw : requested) {
            String key = raw == null ? "" : raw.trim();
            if (key.isEmpty()) continue;
            String actual = columnMap.get(key.toLowerCase(Locale.ROOT));
            if (actual == null) {
                throw new BusinessException(label + "不存在: " + raw);
            }
            if (!resolved.contains(actual)) resolved.add(actual);
        }
        if (resolved.isEmpty()) {
            throw new BusinessException("请指定" + label);
        }
        return resolved;
    }

    private Map<String, Map<String, Object>> fetchRowsByKeys(JdbcTemplate jdbc, String dbType, String schemaName, String tableName,
                                                             List<String> selectColumns, List<String> keyColumns,
                                                             List<Map<String, Object>> keys) {
        String qTable = qualifiedTable(dbType, schemaName, tableName);
        String selectCols = selectColumns.stream().map(c -> q(c, dbType)).collect(Collectors.joining(", "));
        String whereClause = keyColumns.stream()
                .map(c -> q(c, dbType) + " = ?")
                .collect(Collectors.joining(" AND "));
        String sql = "SELECT " + selectCols + " FROM " + qTable + " WHERE " + whereClause;
        Map<String, Map<String, Object>> rowsByKey = new LinkedHashMap<>();
        for (Map<String, Object> key : keys) {
            Map<String, Object> pkValues = projectKeyValues(keyColumns, key);
            Object[] params = keyColumns.stream().map(pkValues::get).toArray();
            try {
                List<Map<String, Object>> rows = SqlExecutorServiceImpl.sanitizeRows(jdbc.queryForList(sql, params));
                if (!rows.isEmpty()) {
                    rowsByKey.put(buildPkKeyFromValues(keyColumns, pkValues), rows.get(0));
                }
            } catch (Exception e) {
                throw new BusinessException("查询指定记录失败: " + e.getMessage());
            }
        }
        return rowsByKey;
    }

    private Map<String, Object> projectKeyValues(List<String> keyColumns, Map<String, Object> values) {
        Map<String, Object> pkValues = new LinkedHashMap<>();
        for (String col : keyColumns) {
            pkValues.put(col, getColumnValue(values, col));
        }
        return pkValues;
    }

    private Map<String, Object> projectRow(Map<String, Object> row, List<String> columns) {
        Map<String, Object> projected = new LinkedHashMap<>();
        for (String col : columns) {
            projected.put(col, getColumnValue(row, col));
        }
        return projected;
    }

    private String buildPkKeyFromValues(List<String> pkColumns, Map<String, Object> values) {
        return pkColumns.stream()
                .map(c -> String.valueOf(getColumnValue(values, c)))
                .collect(Collectors.joining("|"));
    }

    private Object getColumnValue(Map<String, Object> row, String column) {
        if (row == null || column == null) return null;
        if (row.containsKey(column)) return unwrapCellValue(row.get(column));
        for (Map.Entry<String, Object> entry : row.entrySet()) {
            if (entry.getKey() != null && entry.getKey().equalsIgnoreCase(column)) {
                return unwrapCellValue(entry.getValue());
            }
        }
        return null;
    }

    private Object unwrapCellValue(Object value) {
        if (value instanceof Map<?, ?> map && map.containsKey("value") && map.containsKey("type")) {
            return map.get("value");
        }
        return value;
    }

    private long countRows(Long dataSourceId, String databaseName, String schemaName, String tableName, String dbType) {
        JdbcTemplate jdbc = getJdbcTemplate(dataSourceId, databaseName, schemaName);
        String qTable = qualifiedTable(dbType, schemaName, tableName);
        try {
            return Objects.requireNonNullElse(jdbc.queryForObject("SELECT COUNT(*) FROM " + qTable, Long.class), 0L);
        } catch (Exception e) {
            if (isPermissionDenied(e)) {
                throw new BusinessException("读取表行数失败，可能缺少数据库读取权限：" + rootMessage(e), e);
            }
            return -1; // 表可能不存在
        }
    }

    private boolean isPermissionDenied(Throwable error) {
        for (Throwable current = error; current != null; current = current.getCause()) {
            if (current instanceof SQLException sqlException && "42501".equals(sqlException.getSQLState())) {
                return true;
            }
            String message = current.getMessage();
            if (message == null) continue;
            String normalized = message.toLowerCase(Locale.ROOT);
            if (normalized.contains("permission denied") || normalized.contains("access denied")
                    || normalized.contains("command denied")) {
                return true;
            }
        }
        return false;
    }

    // ==================== DML SQL 生成 ====================

    private String buildInsertSql(String dbType, String schemaName, String tableName, List<String> columns, Map<String, Object> values) {
        String qTable = qualifiedTable(dbType, schemaName, tableName);
        // 只插入有值的列
        List<String> insertCols = new ArrayList<>();
        List<String> insertVals = new ArrayList<>();
        for (String col : columns) {
            if (values.containsKey(col)) {
                insertCols.add(q(col, dbType));
                insertVals.add(formatSqlValue(values.get(col), dbType));
            }
        }
        return "INSERT INTO " + qTable + " (" + String.join(", ", insertCols) + ") VALUES (" +
                String.join(", ", insertVals) + ")";
    }

    private String buildDeleteSql(String dbType, String schemaName, String tableName, Map<String, Object> pkValues) {
        String qTable = qualifiedTable(dbType, schemaName, tableName);
        String where = pkValues.entrySet().stream()
                .map(e -> q(e.getKey(), dbType) + " = " + formatSqlValue(e.getValue(), dbType))
                .collect(Collectors.joining(" AND "));
        return "DELETE FROM " + qTable + " WHERE " + where;
    }

    private String buildUpdateSql(String dbType, String schemaName, String tableName, Map<String, Object> setValues, Map<String, Object> pkValues) {
        String qTable = qualifiedTable(dbType, schemaName, tableName);
        String setClause = setValues.entrySet().stream()
                .map(e -> q(e.getKey(), dbType) + " = " + formatSqlValue(e.getValue(), dbType))
                .collect(Collectors.joining(", "));
        String where = pkValues.entrySet().stream()
                .map(e -> q(e.getKey(), dbType) + " = " + formatSqlValue(e.getValue(), dbType))
                .collect(Collectors.joining(" AND "));
        return "UPDATE " + qTable + " SET " + setClause + " WHERE " + where;
    }

    // ==================== 值格式化 ====================

    private String formatSqlValue(Object value, String dbType) {
        if (value == null) return "NULL";
        if (value instanceof Number) return value.toString();
        if (value instanceof Boolean b) return isPGFamily(dbType) ? (b ? "TRUE" : "FALSE") : (b ? "1" : "0");
        if (value instanceof java.sql.Date || value instanceof java.sql.Timestamp || value instanceof java.util.Date) {
            return "'" + value + "'";
        }
        if (value instanceof byte[]) return "NULL"; // BLOB 跳过
        String str = value.toString();
        return "'" + str.replace("'", "''") + "'";
    }

    private String formatPkValues(Map<String, Object> pkValues) {
        if (pkValues == null) return "";
        return pkValues.entrySet().stream()
                .map(e -> e.getKey() + "=" + e.getValue())
                .collect(Collectors.joining(", "));
    }

    private Object normalizeValue(Object val) {
        if (val == null) return null;
        if (val instanceof Number) return val;
        return String.valueOf(val).trim();
    }

    // ==================== 辅助方法 ====================

    private String qualifiedTable(String dbType, String schemaName, String tableName) {
        if (isPGFamily(dbType) && schemaName != null && !schemaName.isBlank()) {
            return q(schemaName, dbType) + "." + q(tableName, dbType);
        }
        return q(tableName, dbType);
    }

    private boolean isBlobType(String dataType) {
        if (dataType == null) return false;
        String upper = dataType.toUpperCase();
        return upper.contains("BLOB") || upper.contains("LONGBLOB") || upper.contains("TINYBLOB")
                || upper.contains("MEDIUMBLOB") || upper.contains("BYTEA") || upper.contains("VARBINARY")
                || upper.contains("IMAGE") || upper.contains("BINARY_LARGE");
    }

    private String resolveDbType(Long dataSourceId) {
        DataSource config = dataSourceMapper.selectById(dataSourceId);
        if (config == null) throw new BusinessException("数据源不存在");
        return config.getDbType().toUpperCase();
    }

    private JdbcTemplate getJdbcTemplate(Long dataSourceId, String databaseName, String schemaName) {
        DataSource config = dataSourceMapper.selectById(dataSourceId);
        if (config == null) throw new BusinessException("数据源不存在");
        DataSource copy = new DataSource();
        BeanUtils.copyProperties(config, copy);
        copy.setPassword(passwordCrypto.decryptIfPresent(config.getPassword()));
        try {
            JdbcTemplate jdbc = DynamicDataSource.getJdbcTemplate(copy, databaseName);
            DbContextSwitcher.switchContext(jdbc, config.getDbType(), databaseName, schemaName);
            return jdbc;
        } catch (SQLException e) {
            throw new BusinessException("获取连接失败: " + e.getMessage());
        }
    }


}
