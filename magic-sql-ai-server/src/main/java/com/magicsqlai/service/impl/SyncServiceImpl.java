package com.magicsqlai.service.impl;

import com.magicsqlai.common.BusinessException;
import com.magicsqlai.common.DbContextSwitcher;
import com.magicsqlai.common.SqlDialectHelper;
import com.magicsqlai.common.StructureCompareEngine;
import com.magicsqlai.config.DynamicDataSource;
import com.magicsqlai.dto.SyncCompareDTO;
import com.magicsqlai.dto.SyncExecuteDTO;
import com.magicsqlai.dto.SyncScriptDTO;
import com.magicsqlai.entity.DataSource;
import com.magicsqlai.mapper.DataSourceMapper;
import com.magicsqlai.service.DataSourcePasswordCrypto;
import com.magicsqlai.service.MetadataService;
import com.magicsqlai.service.SyncService;
import com.magicsqlai.vo.*;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.beans.BeanUtils;
import org.springframework.jdbc.core.ConnectionCallback;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;

import java.sql.Connection;
import java.sql.ResultSet;
import java.sql.SQLException;
import java.sql.Statement;
import java.util.*;
import java.util.stream.Collectors;

import static com.magicsqlai.common.SqlDialectHelper.*;

@Slf4j
@Service
@RequiredArgsConstructor
public class SyncServiceImpl implements SyncService {

    private final MetadataService metadataService;
    private final DataSourceMapper dataSourceMapper;
    private final DataSourcePasswordCrypto passwordCrypto;

    private static final String SQLITE_REBUILD_MARKER = "-- MAGIC_SYNC_SQLITE_REBUILD";
    private static final String SQLITE_STATEMENT_SEPARATOR = "\n-- MAGIC_SYNC_STATEMENT --\n";

    @Override
    public SyncCompareResultVO compareStructure(SyncCompareDTO dto) throws SQLException {
        String sourceDbType = resolveDbType(dto.getSourceDataSourceId());
        String targetDbType = resolveDbType(dto.getTargetDataSourceId());

        List<String> sourceTables;
        try {
            sourceTables = metadataService.getTables(dto.getSourceDataSourceId(), dto.getSourceDatabaseName(), dto.getSourceSchemaName());
        } catch (Exception e) {
            throw new BusinessException("读取源端表列表失败，可能缺少数据库读取权限：" + rootMessage(e), e);
        }
        List<String> targetTables;
        try {
            targetTables = metadataService.getTables(dto.getTargetDataSourceId(), dto.getTargetDatabaseName(), dto.getTargetSchemaName());
        } catch (Exception e) {
            throw new BusinessException("读取目标端表列表失败，可能缺少数据库读取权限：" + rootMessage(e), e);
        }

        Set<String> sourceSet = new LinkedHashSet<>(sourceTables);
        Set<String> targetSet = new LinkedHashSet<>(targetTables);

        // Optional filter
        if (dto.getTableNames() != null && !dto.getTableNames().isEmpty()) {
            sourceSet.retainAll(dto.getTableNames());
            targetSet.retainAll(dto.getTableNames());
        }

        List<SyncCompareResultVO.TableDiff> diffs = new ArrayList<>();
        List<String> warnings = new ArrayList<>();

        // Tables only in source → ADD
        for (String t : sourceSet) {
            if (!targetSet.contains(t)) {
                SyncCompareResultVO.TableDiff diff = new SyncCompareResultVO.TableDiff();
                diff.setDiffType("ADD");
                diff.setTableName(t);
                try {
                    TableVO src = metadataService.getTableDetail(dto.getSourceDataSourceId(), dto.getSourceDatabaseName(), dto.getSourceSchemaName(), t);
                    if (src != null) diff.setSourceComment(src.getTableComment());
                } catch (Exception e) {
                    warnings.add(compareWarning("源端", t, e));
                }
                diffs.add(diff);
            }
        }

        // Tables only in target → DROP
        for (String t : targetSet) {
            if (!sourceSet.contains(t)) {
                SyncCompareResultVO.TableDiff diff = new SyncCompareResultVO.TableDiff();
                diff.setDiffType("DROP");
                diff.setTableName(t);
                try {
                    TableVO tgt = metadataService.getTableDetail(dto.getTargetDataSourceId(), dto.getTargetDatabaseName(), dto.getTargetSchemaName(), t);
                    if (tgt != null) diff.setTargetComment(tgt.getTableComment());
                } catch (Exception e) {
                    warnings.add(compareWarning("目标端", t, e));
                }
                diffs.add(diff);
            }
        }

        // Tables in both → MODIFY check
        int totalColChanges = 0;
        int totalIdxChanges = 0;
        for (String t : sourceSet) {
            if (!targetSet.contains(t)) continue;
            try {
                TableVO src = metadataService.getTableDetail(dto.getSourceDataSourceId(), dto.getSourceDatabaseName(), dto.getSourceSchemaName(), t);
                TableVO tgt = metadataService.getTableDetail(dto.getTargetDataSourceId(), dto.getTargetDatabaseName(), dto.getTargetSchemaName(), t);

                List<SyncCompareResultVO.ColumnDiff> colDiffs = diffColumns(src.getColumns(), tgt.getColumns());
                List<SyncCompareResultVO.IndexDiff> idxDiffs = diffIndexes(src.getIndices(), tgt.getIndices());

                if (!colDiffs.isEmpty() || !idxDiffs.isEmpty()
                        || !Objects.equals(src.getTableComment(), tgt.getTableComment())) {
                    SyncCompareResultVO.TableDiff diff = new SyncCompareResultVO.TableDiff();
                    diff.setDiffType("MODIFY");
                    diff.setTableName(t);
                    diff.setSourceComment(src.getTableComment());
                    diff.setTargetComment(tgt.getTableComment());
                    diff.setColumnDiffs(colDiffs);
                    diff.setIndexDiffs(idxDiffs);
                    diffs.add(diff);
                    totalColChanges += colDiffs.size();
                    totalIdxChanges += idxDiffs.size();
                }
            } catch (Exception e) {
                warnings.add(compareWarning("源端或目标端", t, e));
            }
        }

        // Sort: ADD first, then MODIFY, then DROP
        Map<String, Integer> order = Map.of("ADD", 0, "MODIFY", 1, "DROP", 2);
        diffs.sort(Comparator.<SyncCompareResultVO.TableDiff, Integer>comparing(d -> order.getOrDefault(d.getDiffType(), 3))
                .thenComparing(SyncCompareResultVO.TableDiff::getTableName));

        long addCount = diffs.stream().filter(d -> "ADD".equals(d.getDiffType())).count();
        long dropCount = diffs.stream().filter(d -> "DROP".equals(d.getDiffType())).count();
        long modifyCount = diffs.stream().filter(d -> "MODIFY".equals(d.getDiffType())).count();

        SyncCompareResultVO.SyncSummary summary = new SyncCompareResultVO.SyncSummary();
        summary.setTablesToAdd((int) addCount);
        summary.setTablesToDrop((int) dropCount);
        summary.setTablesToModify((int) modifyCount);
        summary.setTotalColumnChanges(totalColChanges);
        summary.setTotalIndexChanges(totalIdxChanges);

        SyncCompareResultVO result = new SyncCompareResultVO();
        result.setSourceDbType(sourceDbType);
        result.setTargetDbType(targetDbType);
        result.setTableDiffs(diffs);
        result.setSummary(summary);
        result.setWarnings(warnings);
        result.setPartial(!warnings.isEmpty());
        return result;
    }

    private String rootMessage(Throwable error) {
        Throwable root = error;
        while (root.getCause() != null) root = root.getCause();
        return root.getMessage() == null ? root.getClass().getSimpleName() : root.getMessage();
    }

    private String compareWarning(String side, String table, Exception error) {
        String detail = error.getMessage();
        if (detail == null || detail.isBlank()) detail = error.getClass().getSimpleName();
        return "读取" + side + "表 " + table + " 失败，可能缺少数据库读取权限：" + detail;
    }

    @Override
    public SyncScriptResultVO generateSyncScripts(SyncScriptDTO dto) throws SQLException {
        String targetDbType = resolveDbType(dto.getTargetDataSourceId());
        String targetSchemaName = dto.getTargetSchemaName();
        if (isPGFamily(targetDbType) && (targetSchemaName == null || targetSchemaName.isBlank())) {
            throw new BusinessException("PostgreSQL 数据同步生成脚本必须指定目标 schema");
        }
        List<SyncScriptResultVO.ScriptItem> scripts = new ArrayList<>();

        // Get source and target table lists
        List<String> sourceTables = metadataService.getTables(dto.getSourceDataSourceId(), dto.getSourceDatabaseName(), dto.getSourceSchemaName());
        List<String> targetTables = metadataService.getTables(dto.getTargetDataSourceId(), dto.getTargetDatabaseName(), targetSchemaName);
        Set<String> targetSet = new HashSet<>(targetTables);
        Map<String, TableVO> addedTables = new LinkedHashMap<>();

        for (String tableName : dto.getTableNames()) {
            if (!targetSet.contains(tableName) && sourceTables.contains(tableName)) {
                // ADD — generate CREATE TABLE and indexes first; defer FKs until all selected tables exist.
                addedTables.put(tableName,
                        generateCreateTableScript(dto, targetDbType, targetSchemaName, tableName, scripts));
            } else if (targetSet.contains(tableName) && !sourceTables.contains(tableName)) {
                // DROP
                SyncScriptResultVO.ScriptItem item = new SyncScriptResultVO.ScriptItem();
                item.setType("DROP_TABLE");
                item.setLabel("删除表: " + tableName);
                item.setSql("DROP TABLE " + qualifiedTargetObject(tableName, targetSchemaName, targetDbType) + ";\n");
                scripts.add(item);
            } else if (targetSet.contains(tableName) && sourceTables.contains(tableName)) {
                // MODIFY — generate ALTER statements
                generateAlterScripts(dto, targetDbType, targetSchemaName, tableName, scripts);
            }
        }
        addedTables.forEach((tableName, table) ->
                appendPostgresForeignKeyScripts(table, targetSchemaName, tableName, targetDbType, scripts));

        SyncScriptResultVO result = new SyncScriptResultVO();
        result.setScripts(scripts);
        StringBuilder full = new StringBuilder();
        full.append("-- Sync script generated by MagicDB Studio\n");
        full.append("-- Target: ").append(targetDbType).append("\n\n");
        for (SyncScriptResultVO.ScriptItem item : scripts) {
            full.append("-- ").append(item.getLabel()).append("\n");
            full.append(item.getSql()).append("\n");
        }
        result.setFullScript(full.toString());
        return result;
    }

    @Override
    public SyncExecuteResultVO executeSyncScripts(SyncExecuteDTO dto) {
        JdbcTemplate jdbc = getJdbcTemplate(dto.getTargetDataSourceId(), dto.getTargetDatabaseName(), dto.getTargetSchemaName());

        SyncExecuteResultVO result = new SyncExecuteResultVO();
        result.setTotal(dto.getScripts().size());
        List<SyncExecuteResultVO.ScriptResult> results = new ArrayList<>();
        int successCount = 0;

        for (int i = 0; i < dto.getScripts().size(); i++) {
            String sql = dto.getScripts().get(i);
            SyncExecuteResultVO.ScriptResult sr = new SyncExecuteResultVO.ScriptResult();
            sr.setIndex(i);
            sr.setSql(sql);
            long startedAt = System.nanoTime();
            try {
                if (isSQLite(resolveDbType(dto.getTargetDataSourceId())) && isSqliteRebuildScript(sql)) {
                    executeSqliteRebuild(jdbc, sql);
                } else {
                    jdbc.execute(sql);
                }
                sr.setSuccess(true);
                successCount++;
            } catch (Exception e) {
                sr.setSuccess(false);
                sr.setError(e.getMessage());
            } finally {
                sr.setExecutionTimeMs(Math.max(0L, (System.nanoTime() - startedAt) / 1_000_000L));
            }
            results.add(sr);
        }

        result.setSuccess(successCount);
        result.setFailed(result.getTotal() - successCount);
        result.setResults(results);
        return result;
    }

    // ==================== Private: Column / Index Diff (delegated) ====================

    private List<SyncCompareResultVO.ColumnDiff> diffColumns(List<TableVO.ColumnVO> source, List<TableVO.ColumnVO> target) {
        return StructureCompareEngine.diffColumns(source, target);
    }

    private List<SyncCompareResultVO.IndexDiff> diffIndexes(List<TableVO.IndexVO> source, List<TableVO.IndexVO> target) {
        return StructureCompareEngine.diffIndexes(source, target);
    }

    // ==================== Private: Script Generation ====================

    private TableVO generateCreateTableScript(SyncScriptDTO dto, String dbType, String targetSchemaName,
                                              String tableName, List<SyncScriptResultVO.ScriptItem> scripts) throws SQLException {
        TableVO table = metadataService.getTableDetail(
                dto.getSourceDataSourceId(), dto.getSourceDatabaseName(), dto.getSourceSchemaName(), tableName);
        SyncScriptResultVO.ScriptItem item = new SyncScriptResultVO.ScriptItem();
        item.setType("CREATE_TABLE");
        item.setLabel("创建表: " + tableName);
        item.setSql(buildCreateTableSql(table, targetSchemaName, tableName, dbType, false));
        scripts.add(item);
        appendNamedIndexScripts(table, targetSchemaName, tableName, dbType, scripts);
        return table;
    }

    private void generateAlterScripts(SyncScriptDTO dto, String dbType, String targetSchemaName,
                                      String tableName, List<SyncScriptResultVO.ScriptItem> scripts) throws SQLException {
        TableVO src = metadataService.getTableDetail(dto.getSourceDataSourceId(), dto.getSourceDatabaseName(), dto.getSourceSchemaName(), tableName);
        TableVO tgt = metadataService.getTableDetail(dto.getTargetDataSourceId(), dto.getTargetDatabaseName(), targetSchemaName, tableName);

        // Use engine to get structured diffs, then generate scripts from them
        List<SyncCompareResultVO.ColumnDiff> colDiffs = StructureCompareEngine.diffColumns(src.getColumns(), tgt.getColumns());
        boolean isMySQL = isMySQLFamily(dbType);
        boolean isPG = isPGFamily(dbType);
        String targetTable = qualifiedTargetObject(tableName, targetSchemaName, dbType);

        if (isSQLite(dbType) && !colDiffs.isEmpty()) {
            generateSqliteRebuildScript(src, tgt, tableName, dbType, scripts);
            return;
        }

        appendPostgresForeignKeyDiffScripts(src, tgt, targetSchemaName, tableName, dbType, scripts, true);

        // Build column maps for script generation (need full ColumnVO for type details)
        Map<String, TableVO.ColumnVO> srcCols = src.getColumns() == null ? Map.of() :
                src.getColumns().stream().collect(Collectors.toMap(TableVO.ColumnVO::getColumnName, c -> c, (a, b) -> a));

        for (SyncCompareResultVO.ColumnDiff cd : colDiffs) {
            String name = cd.getColumnName();
            switch (cd.getDiffType()) {
                case "ADD" -> {
                    TableVO.ColumnVO col = srcCols.get(name);
                    if (col == null) continue;
                    StringBuilder sb = new StringBuilder();
                    sb.append("ALTER TABLE ").append(targetTable).append(" ADD COLUMN ");
                    sb.append(q(name, dbType)).append(" ").append(SqlDialectHelper.colTypeSql(col, dbType));
                    sb.append(SqlDialectHelper.nullabilityAndDefaultSql(
                            dbType,
                            !Boolean.TRUE.equals(col.getNullable()),
                            col.getDefaultValue() != null && !col.getDefaultValue().isEmpty()
                                    ? syncDefaultValueSql(col.getDefaultValue(), dbType)
                                    : null));
                    sb.append(";\n");
                    SyncScriptResultVO.ScriptItem item = new SyncScriptResultVO.ScriptItem();
                    item.setType("ALTER_ADD_COLUMN");
                    item.setLabel(tableName + " → 添加列: " + name);
                    item.setSql(sb.toString());
                    scripts.add(item);
                }
                case "DROP" -> {
                    String sql = "ALTER TABLE " + targetTable + " DROP COLUMN " + q(name, dbType) + ";\n";
                    SyncScriptResultVO.ScriptItem item = new SyncScriptResultVO.ScriptItem();
                    item.setType("ALTER_DROP_COLUMN");
                    item.setLabel(tableName + " → 删除列: " + name);
                    item.setSql(sql);
                    scripts.add(item);
                }
                case "MODIFY" -> {
                    TableVO.ColumnVO s = srcCols.get(name);
                    if (s == null) continue;
                    StringBuilder sb = new StringBuilder();
                    if (isMySQL) {
                        sb.append("ALTER TABLE ").append(targetTable).append(" MODIFY COLUMN ");
                        sb.append(q(name, dbType)).append(" ").append(SqlDialectHelper.colTypeSql(s, dbType));
                        if (!Boolean.TRUE.equals(s.getNullable())) sb.append(" NOT NULL");
                        if (s.getDefaultValue() != null && !s.getDefaultValue().isEmpty()) {
                            sb.append(" DEFAULT ").append(syncDefaultValueSql(s.getDefaultValue(), dbType));
                        }
                        sb.append(";\n");
                    } else if (isPG) {
                        boolean typeDiff = !Objects.equals(cd.getSourceType(), cd.getTargetType());
                        boolean nullDiff = !Objects.equals(cd.getSourceNullable(), cd.getTargetNullable());
                        boolean defaultDiff = !Objects.equals(
                                StructureCompareEngine.norm(cd.getSourceDefault()),
                                StructureCompareEngine.norm(cd.getTargetDefault()));
                        if (typeDiff) {
                            sb.append("ALTER TABLE ").append(targetTable)
                                    .append(" ALTER COLUMN ").append(q(name, dbType))
                                    .append(" TYPE ").append(SqlDialectHelper.colTypeSql(s, dbType)).append(";\n");
                        }
                        if (nullDiff) {
                            if (Boolean.TRUE.equals(s.getNullable())) {
                                sb.append("ALTER TABLE ").append(targetTable)
                                        .append(" ALTER COLUMN ").append(q(name, dbType))
                                        .append(" DROP NOT NULL;\n");
                            } else {
                                sb.append("ALTER TABLE ").append(targetTable)
                                        .append(" ALTER COLUMN ").append(q(name, dbType))
                                        .append(" SET NOT NULL;\n");
                            }
                        }
                        if (defaultDiff) {
                            if (s.getDefaultValue() != null && !s.getDefaultValue().isEmpty()) {
                                sb.append("ALTER TABLE ").append(targetTable)
                                        .append(" ALTER COLUMN ").append(q(name, dbType))
                                        .append(" SET DEFAULT ").append(syncDefaultValueSql(s.getDefaultValue(), dbType)).append(";\n");
                            } else {
                                sb.append("ALTER TABLE ").append(targetTable)
                                        .append(" ALTER COLUMN ").append(q(name, dbType))
                                        .append(" DROP DEFAULT;\n");
                            }
                        }
                    } else {
                        sb.append("ALTER TABLE ").append(targetTable).append(" ALTER COLUMN ");
                        sb.append(q(name, dbType)).append(" ").append(SqlDialectHelper.colTypeSql(s, dbType));
                        if (!Boolean.TRUE.equals(s.getNullable())) sb.append(" NOT NULL");
                        sb.append(";\n");
                    }
                    SyncScriptResultVO.ScriptItem item = new SyncScriptResultVO.ScriptItem();
                    item.setType("ALTER_MODIFY_COLUMN");
                    item.setLabel(tableName + " → 修改列: " + name);
                    item.setSql(sb.toString());
                    scripts.add(item);
                }
            }
        }

        // Index changes
        Map<String, TableVO.IndexVO> srcIdx = src.getIndices() == null ? Map.of() :
                src.getIndices().stream().filter(i -> i.getIndexName() != null && !i.getIndexName().equalsIgnoreCase("PRIMARY"))
                        .collect(Collectors.toMap(TableVO.IndexVO::getIndexName, i -> i, (a, b) -> a));
        Map<String, TableVO.IndexVO> tgtIdx = tgt.getIndices() == null ? Map.of() :
                tgt.getIndices().stream().filter(i -> i.getIndexName() != null && !i.getIndexName().equalsIgnoreCase("PRIMARY"))
                        .collect(Collectors.toMap(TableVO.IndexVO::getIndexName, i -> i, (a, b) -> a));

        // Drop indexes that exist in target but not in source
        for (String idxName : tgtIdx.keySet()) {
            if (!srcIdx.containsKey(idxName)) {
                String sql;
                if (isMySQL) {
                    sql = "DROP INDEX " + q(idxName, dbType) + " ON " + targetTable + ";\n";
                } else {
                    sql = "DROP INDEX " + qualifiedTargetObject(idxName, targetSchemaName, dbType) + ";\n";
                }
                SyncScriptResultVO.ScriptItem item = new SyncScriptResultVO.ScriptItem();
                item.setType("DROP_INDEX");
                item.setLabel(tableName + " → 删除索引: " + idxName);
                item.setSql(sql);
                scripts.add(item);
            }
        }

        // Add or modify indexes
        for (String idxName : srcIdx.keySet()) {
            TableVO.IndexVO sIdx = srcIdx.get(idxName);
            String uniqueStr = Boolean.TRUE.equals(sIdx.getUnique()) ? "UNIQUE " : "";
            String colList = String.join(", ", sIdx.getColumnNames().stream().map(c -> q(c, dbType)).toList());
            String sql = "CREATE " + uniqueStr + "INDEX " + q(idxName, dbType)
                    + " ON " + targetTable + " (" + colList + ");\n";

            // For modified indexes, drop old first then create new
            if (tgtIdx.containsKey(idxName)) {
                TableVO.IndexVO tIdx = tgtIdx.get(idxName);
                if (Objects.equals(sIdx.getUnique(), tIdx.getUnique()) && Objects.equals(sIdx.getColumnNames(), tIdx.getColumnNames())) {
                    continue; // identical, skip
                }
                // Drop old
                String dropSql = isMySQL
                        ? "DROP INDEX " + q(idxName, dbType) + " ON " + targetTable + ";\n"
                        : "DROP INDEX " + qualifiedTargetObject(idxName, targetSchemaName, dbType) + ";\n";
                SyncScriptResultVO.ScriptItem dropItem = new SyncScriptResultVO.ScriptItem();
                dropItem.setType("DROP_INDEX");
                dropItem.setLabel(tableName + " → 删除旧索引: " + idxName);
                dropItem.setSql(dropSql);
                scripts.add(dropItem);
            }

            SyncScriptResultVO.ScriptItem item = new SyncScriptResultVO.ScriptItem();
            item.setType("CREATE_INDEX");
            item.setLabel(tableName + " → 创建索引: " + idxName);
            item.setSql(sql);
            scripts.add(item);
        }

        appendPostgresForeignKeyDiffScripts(src, tgt, targetSchemaName, tableName, dbType, scripts, false);
    }

    // ==================== Private: Helpers ====================

    private boolean isSQLite(String dbType) {
        return "SQLITE".equalsIgnoreCase(dbType);
    }

    private String buildCreateTableSql(TableVO table, String targetSchemaName, String tableName,
                                       String dbType, boolean includeSqliteConstraints) {
        List<TableVO.ColumnVO> columns = table.getColumns() == null ? List.of() : table.getColumns();
        if (columns.isEmpty()) {
            throw new BusinessException("Cannot build table without columns: " + tableName);
        }

        List<String> primaryKeyColumns = columns.stream()
                .filter(column -> Boolean.TRUE.equals(column.getPrimaryKey()))
                .map(TableVO.ColumnVO::getColumnName)
                .toList();
        boolean sqliteInlinePrimaryKey = includeSqliteConstraints && isSQLite(dbType)
                && primaryKeyColumns.size() == 1;
        List<String> definitions = new ArrayList<>();

        for (TableVO.ColumnVO column : columns) {
            StringBuilder definition = new StringBuilder();
            definition.append(q(column.getColumnName(), dbType)).append(" ")
                    .append(SqlDialectHelper.colTypeSql(column, dbType));
            boolean inlinePrimaryKey = sqliteInlinePrimaryKey
                    && primaryKeyColumns.get(0).equals(column.getColumnName());
            if (inlinePrimaryKey) {
                definition.append(" PRIMARY KEY");
                if (Boolean.TRUE.equals(column.getAutoIncrement())) definition.append(" AUTOINCREMENT");
            } else if (isMySQLFamily(dbType) && Boolean.TRUE.equals(column.getAutoIncrement())) {
                definition.append(" AUTO_INCREMENT");
            }
            boolean hasDefault = column.getDefaultValue() != null && !column.getDefaultValue().isEmpty()
                    && !Boolean.TRUE.equals(column.getAutoIncrement());
            definition.append(SqlDialectHelper.nullabilityAndDefaultSql(
                    dbType,
                    !Boolean.TRUE.equals(column.getNullable()),
                    hasDefault ? syncDefaultValueSql(column.getDefaultValue(), dbType) : null));
            definitions.add(definition.toString());
        }

        if (!primaryKeyColumns.isEmpty() && !sqliteInlinePrimaryKey) {
            definitions.add("PRIMARY KEY (" + primaryKeyColumns.stream()
                    .map(column -> q(column, dbType)).collect(Collectors.joining(", ")) + ")");
        }

        if (includeSqliteConstraints && isSQLite(dbType)) {
            appendSqliteUniqueConstraints(table, dbType, definitions);
            appendSqliteForeignKeys(table, dbType, definitions);
            appendSqliteCheckConstraints(table, dbType, definitions);
        }

        return "CREATE TABLE " + qualifiedTargetObject(tableName, targetSchemaName, dbType) + " (\n  "
                + String.join(",\n  ", definitions) + "\n);\n";
    }

    private void appendSqliteUniqueConstraints(TableVO table, String dbType, List<String> definitions) {
        if (table.getIndices() == null) return;
        for (TableVO.IndexVO index : table.getIndices()) {
            if (!Boolean.TRUE.equals(index.getUnique()) || index.getColumnNames() == null
                    || index.getColumnNames().isEmpty() || !isSqliteAutoIndex(index)) continue;
            definitions.add("UNIQUE (" + index.getColumnNames().stream()
                    .map(column -> q(column, dbType)).collect(Collectors.joining(", ")) + ")");
        }
    }

    private void appendSqliteForeignKeys(TableVO table, String dbType, List<String> definitions) {
        if (table.getForeignKeys() == null) return;
        Map<String, List<TableVO.ForeignKeyVO>> groups = new LinkedHashMap<>();
        int unnamed = 0;
        for (TableVO.ForeignKeyVO foreignKey : table.getForeignKeys()) {
            String constraintName = foreignKey.getConstraintName();
            String key = constraintName == null || constraintName.isBlank()
                    ? "__unnamed_" + (++unnamed) : constraintName;
            groups.computeIfAbsent(key, ignored -> new ArrayList<>()).add(foreignKey);
        }
        for (Map.Entry<String, List<TableVO.ForeignKeyVO>> entry : groups.entrySet()) {
            List<TableVO.ForeignKeyVO> rows = entry.getValue();
            TableVO.ForeignKeyVO first = rows.get(0);
            StringBuilder definition = new StringBuilder();
            if (!entry.getKey().startsWith("__unnamed_")) {
                definition.append("CONSTRAINT ").append(q(entry.getKey(), dbType)).append(" ");
            }
            definition.append("FOREIGN KEY (")
                    .append(rows.stream().map(row -> q(row.getColumnName(), dbType)).collect(Collectors.joining(", ")))
                    .append(") REFERENCES ").append(q(first.getReferencedTableName(), dbType)).append(" (")
                    .append(rows.stream().map(row -> q(row.getReferencedColumnName(), dbType)).collect(Collectors.joining(", ")))
                    .append(")");
            if (first.getUpdateRule() != null) definition.append(" ON UPDATE ").append(fkRuleName(first.getUpdateRule()));
            if (first.getDeleteRule() != null) definition.append(" ON DELETE ").append(fkRuleName(first.getDeleteRule()));
            definitions.add(definition.toString());
        }
    }

    private void appendSqliteCheckConstraints(TableVO table, String dbType, List<String> definitions) {
        if (table.getCheckConstraints() == null) return;
        for (TableVO.CheckConstraintVO check : table.getCheckConstraints()) {
            if (check.getCheckClause() == null || check.getCheckClause().isBlank()) continue;
            StringBuilder definition = new StringBuilder();
            if (check.getConstraintName() != null && !check.getConstraintName().isBlank()) {
                definition.append("CONSTRAINT ").append(q(check.getConstraintName(), dbType)).append(" ");
            }
            String clause = check.getCheckClause().trim();
            definition.append(clause.regionMatches(true, 0, "CHECK", 0, 5)
                    ? clause : "CHECK (" + clause + ")");
            definitions.add(definition.toString());
        }
    }

    private void generateSqliteRebuildScript(TableVO source, TableVO target, String tableName, String dbType,
                                             List<SyncScriptResultVO.ScriptItem> scripts) {
        String suffix = UUID.randomUUID().toString().replace("-", "").substring(0, 10);
        String safeTableName = tableName.replaceAll("[^A-Za-z0-9_]", "_");
        String temporaryTable = "__magic_sync_" + safeTableName + "_" + suffix;

        Map<String, String> targetColumns = new LinkedHashMap<>();
        if (target.getColumns() != null) {
            for (TableVO.ColumnVO column : target.getColumns()) {
                targetColumns.put(column.getColumnName().toLowerCase(Locale.ROOT), column.getColumnName());
            }
        }
        List<String> sourceColumnNames = source.getColumns() == null ? List.of() : source.getColumns().stream()
                .map(TableVO.ColumnVO::getColumnName).toList();
        List<String> commonSourceColumns = new ArrayList<>();
        List<String> commonTargetColumns = new ArrayList<>();
        for (String sourceColumn : sourceColumnNames) {
            String targetColumn = targetColumns.get(sourceColumn.toLowerCase(Locale.ROOT));
            if (targetColumn != null) {
                commonSourceColumns.add(sourceColumn);
                commonTargetColumns.add(targetColumn);
            }
        }
        if (commonSourceColumns.isEmpty() && target.getColumns() != null && !target.getColumns().isEmpty()) {
            throw new BusinessException("SQLite table rebuild cannot preserve data because there are no common columns: " + tableName);
        }

        List<String> statements = new ArrayList<>();
        statements.add(buildCreateTableSql(source, null, temporaryTable, dbType, true));
        if (!commonSourceColumns.isEmpty()) {
            statements.add("INSERT INTO " + q(temporaryTable, dbType) + " ("
                    + commonSourceColumns.stream().map(column -> q(column, dbType)).collect(Collectors.joining(", "))
                    + ") SELECT "
                    + commonTargetColumns.stream().map(column -> q(column, dbType)).collect(Collectors.joining(", "))
                    + " FROM " + q(tableName, dbType) + ";\n");
        }
        statements.add("DROP TABLE " + q(tableName, dbType) + ";\n");
        statements.add("ALTER TABLE " + q(temporaryTable, dbType) + " RENAME TO " + q(tableName, dbType) + ";\n");
        appendNamedIndexSql(source, null, tableName, dbType, statements);

        SyncScriptResultVO.ScriptItem item = new SyncScriptResultVO.ScriptItem();
        item.setType("SQLITE_REBUILD_TABLE");
        item.setLabel(tableName + " -> SQLite rebuild table");
        item.setSql(SQLITE_REBUILD_MARKER + "\n" + String.join(SQLITE_STATEMENT_SEPARATOR, statements));
        scripts.add(item);
    }

    private void appendNamedIndexScripts(TableVO table, String targetSchemaName, String tableName, String dbType,
                                         List<SyncScriptResultVO.ScriptItem> scripts) {
        List<String> indexSql = new ArrayList<>();
        appendNamedIndexSql(table, targetSchemaName, tableName, dbType, indexSql);
        for (String sql : indexSql) {
            SyncScriptResultVO.ScriptItem item = new SyncScriptResultVO.ScriptItem();
            item.setType("CREATE_INDEX");
            item.setLabel(tableName + " -> create index");
            item.setSql(sql);
            scripts.add(item);
        }
    }

    private void appendNamedIndexSql(TableVO table, String targetSchemaName, String tableName,
                                     String dbType, List<String> statements) {
        if (table.getIndices() == null) return;
        for (TableVO.IndexVO index : table.getIndices()) {
            if (isPrimaryIndex(index) || isSqliteAutoIndex(index) || index.getColumnNames() == null
                    || index.getColumnNames().isEmpty()) continue;
            String unique = Boolean.TRUE.equals(index.getUnique()) ? "UNIQUE " : "";
            statements.add("CREATE " + unique + "INDEX " + q(index.getIndexName(), dbType)
                    + " ON " + qualifiedTargetObject(tableName, targetSchemaName, dbType) + " ("
                    + index.getColumnNames().stream().map(column -> q(column, dbType)).collect(Collectors.joining(", "))
                    + ");\n");
        }
    }

    private void appendPostgresForeignKeyScripts(TableVO table, String targetSchemaName, String tableName,
                                                 String dbType, List<SyncScriptResultVO.ScriptItem> scripts) {
        if (!isPGFamily(dbType)) return;
        for (List<TableVO.ForeignKeyVO> rows : groupForeignKeys(table.getForeignKeys()).values()) {
            addForeignKeyScript(rows, targetSchemaName, tableName, dbType, scripts);
        }
    }

    private void appendPostgresForeignKeyDiffScripts(TableVO source, TableVO target, String targetSchemaName,
                                                     String tableName, String dbType,
                                                     List<SyncScriptResultVO.ScriptItem> scripts,
                                                     boolean dropsOnly) {
        if (!isPGFamily(dbType)) return;
        Map<String, List<TableVO.ForeignKeyVO>> sourceGroups = groupForeignKeys(source.getForeignKeys());
        Map<String, List<TableVO.ForeignKeyVO>> targetGroups = groupForeignKeys(target.getForeignKeys());

        if (dropsOnly) {
            for (Map.Entry<String, List<TableVO.ForeignKeyVO>> entry : targetGroups.entrySet()) {
                List<TableVO.ForeignKeyVO> sourceRows = sourceGroups.get(entry.getKey());
                if (sourceRows != null && foreignKeySignature(sourceRows).equals(foreignKeySignature(entry.getValue()))) {
                    continue;
                }
                String constraintName = entry.getValue().get(0).getConstraintName();
                if (constraintName == null || constraintName.isBlank()) continue;
                SyncScriptResultVO.ScriptItem item = new SyncScriptResultVO.ScriptItem();
                item.setType("DROP_FOREIGN_KEY");
                item.setLabel(tableName + " → 删除外键: " + constraintName);
                item.setSql("ALTER TABLE " + qualifiedTargetObject(tableName, targetSchemaName, dbType)
                        + " DROP CONSTRAINT " + q(constraintName, dbType) + ";\n");
                scripts.add(item);
            }
            return;
        }

        for (Map.Entry<String, List<TableVO.ForeignKeyVO>> entry : sourceGroups.entrySet()) {
            List<TableVO.ForeignKeyVO> targetRows = targetGroups.get(entry.getKey());
            if (targetRows != null && foreignKeySignature(targetRows).equals(foreignKeySignature(entry.getValue()))) {
                continue;
            }
            addForeignKeyScript(entry.getValue(), targetSchemaName, tableName, dbType, scripts);
        }
    }

    private void addForeignKeyScript(List<TableVO.ForeignKeyVO> rows, String targetSchemaName, String tableName,
                                     String dbType, List<SyncScriptResultVO.ScriptItem> scripts) {
        if (rows.isEmpty()) return;
        TableVO.ForeignKeyVO first = rows.get(0);
        StringBuilder sql = new StringBuilder("ALTER TABLE ")
                .append(qualifiedTargetObject(tableName, targetSchemaName, dbType)).append(" ADD ");
        if (first.getConstraintName() != null && !first.getConstraintName().isBlank()) {
            sql.append("CONSTRAINT ").append(q(first.getConstraintName(), dbType)).append(" ");
        }
        sql.append("FOREIGN KEY (")
                .append(rows.stream().map(row -> q(row.getColumnName(), dbType)).collect(Collectors.joining(", ")))
                .append(") REFERENCES ")
                .append(qualifiedTargetObject(first.getReferencedTableName(), targetSchemaName, dbType))
                .append(" (")
                .append(rows.stream().map(row -> q(row.getReferencedColumnName(), dbType)).collect(Collectors.joining(", ")))
                .append(")");
        if (first.getUpdateRule() != null) sql.append(" ON UPDATE ").append(fkRuleName(first.getUpdateRule()));
        if (first.getDeleteRule() != null) sql.append(" ON DELETE ").append(fkRuleName(first.getDeleteRule()));
        sql.append(";\n");

        SyncScriptResultVO.ScriptItem item = new SyncScriptResultVO.ScriptItem();
        item.setType("ADD_FOREIGN_KEY");
        item.setLabel(tableName + " → 创建外键: " + Objects.toString(first.getConstraintName(), ""));
        item.setSql(sql.toString());
        scripts.add(item);
    }

    private Map<String, List<TableVO.ForeignKeyVO>> groupForeignKeys(List<TableVO.ForeignKeyVO> foreignKeys) {
        Map<String, List<TableVO.ForeignKeyVO>> groups = new LinkedHashMap<>();
        if (foreignKeys == null) return groups;
        for (TableVO.ForeignKeyVO foreignKey : foreignKeys) {
            String constraintName = foreignKey.getConstraintName();
            String key = constraintName == null || constraintName.isBlank()
                    ? "__unnamed__" + foreignKeySignature(List.of(foreignKey))
                    : constraintName.toLowerCase(Locale.ROOT);
            groups.computeIfAbsent(key, ignored -> new ArrayList<>()).add(foreignKey);
        }
        return groups;
    }

    private String foreignKeySignature(List<TableVO.ForeignKeyVO> rows) {
        return rows.stream().map(foreignKey -> String.join("|",
                        Objects.toString(foreignKey.getColumnName(), "").toLowerCase(Locale.ROOT),
                        Objects.toString(foreignKey.getReferencedTableName(), "").toLowerCase(Locale.ROOT),
                        Objects.toString(foreignKey.getReferencedColumnName(), "").toLowerCase(Locale.ROOT),
                        Objects.toString(foreignKey.getUpdateRule(), ""),
                        Objects.toString(foreignKey.getDeleteRule(), "")))
                .collect(Collectors.joining(";"));
    }

    private String qualifiedTargetObject(String objectName, String targetSchemaName, String dbType) {
        if (isPGFamily(dbType) && targetSchemaName != null && !targetSchemaName.isBlank()) {
            return q(targetSchemaName, dbType) + "." + q(objectName, dbType);
        }
        return q(objectName, dbType);
    }

    private boolean isPrimaryIndex(TableVO.IndexVO index) {
        return Boolean.TRUE.equals(index.getPrimaryKey())
                || index.getIndexName() == null || "PRIMARY".equalsIgnoreCase(index.getIndexName());
    }

    private boolean isSqliteAutoIndex(TableVO.IndexVO index) {
        return index.getIndexName() != null
                && index.getIndexName().toLowerCase(Locale.ROOT).startsWith("sqlite_autoindex_");
    }

    private boolean isSqliteRebuildScript(String sql) {
        return sql != null && sql.stripLeading().startsWith(SQLITE_REBUILD_MARKER);
    }

    private void executeSqliteRebuild(JdbcTemplate jdbc, String script) {
        jdbc.execute((ConnectionCallback<Void>) connection -> {
            boolean originalAutoCommit = connection.getAutoCommit();
            boolean foreignKeysEnabled = sqliteForeignKeysEnabled(connection);
            try {
                if (!originalAutoCommit) connection.commit();
                setSqliteForeignKeys(connection, false);
                connection.setAutoCommit(false);
                try (Statement statement = connection.createStatement()) {
                    String body = script.stripLeading().substring(SQLITE_REBUILD_MARKER.length()).stripLeading();
                    for (String sql : body.split(java.util.regex.Pattern.quote(SQLITE_STATEMENT_SEPARATOR))) {
                        String statementSql = sql.trim();
                        if (!statementSql.isEmpty()) statement.execute(statementSql);
                    }
                }
                connection.commit();
                return null;
            } catch (Exception error) {
                try {
                    connection.rollback();
                } catch (SQLException rollbackError) {
                    error.addSuppressed(rollbackError);
                }
                if (error instanceof SQLException sqlError) throw sqlError;
                throw new SQLException("SQLite rebuild failed: " + error.getMessage(), error);
            } finally {
                try {
                    connection.setAutoCommit(true);
                    setSqliteForeignKeys(connection, foreignKeysEnabled);
                    connection.setAutoCommit(originalAutoCommit);
                } catch (SQLException restoreError) {
                    log.warn("Failed to restore SQLite connection state: {}", restoreError.getMessage());
                }
            }
        });
    }

    private boolean sqliteForeignKeysEnabled(Connection connection) throws SQLException {
        try (Statement statement = connection.createStatement(); ResultSet result = statement.executeQuery("PRAGMA foreign_keys")) {
            return result.next() && result.getInt(1) == 1;
        }
    }

    private void setSqliteForeignKeys(Connection connection, boolean enabled) throws SQLException {
        try (Statement statement = connection.createStatement()) {
            statement.execute("PRAGMA foreign_keys = " + (enabled ? "ON" : "OFF"));
        }
    }

    /**
     * JDBC metadata usually returns defaults as executable SQL literals or expressions.
     * Keep already quoted literals (including PostgreSQL casts such as 'ACTIVE'::varchar)
     * intact; only normalize raw values through the shared dialect helper.
     */
    private String syncDefaultValueSql(String value, String dbType) {
        if (value == null) return "NULL";
        String trimmed = value.trim();
        if (trimmed.startsWith("'")) return trimmed;
        return SqlDialectHelper.defaultValueSql(trimmed, dbType);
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
