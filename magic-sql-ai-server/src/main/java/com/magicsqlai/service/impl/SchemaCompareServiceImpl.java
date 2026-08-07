package com.magicsqlai.service.impl;

import com.magicsqlai.common.StructureCompareEngine;
import com.magicsqlai.entity.DataSource;
import com.magicsqlai.mapper.DataSourceMapper;
import com.magicsqlai.service.MetadataService;
import com.magicsqlai.service.SchemaCompareService;
import com.magicsqlai.vo.SchemaCompareResultVO;
import com.magicsqlai.vo.SchemaCompareResultVO.*;
import com.magicsqlai.vo.SyncCompareResultVO;
import com.magicsqlai.vo.TableVO;
import lombok.RequiredArgsConstructor;
import org.springframework.stereotype.Service;

import java.sql.SQLException;
import java.util.*;
import java.util.stream.Collectors;

import static com.magicsqlai.common.SqlDialectHelper.*;

@Service
@RequiredArgsConstructor
public class SchemaCompareServiceImpl implements SchemaCompareService {

    private final MetadataService metadataService;
    private final DataSourceMapper dataSourceMapper;

    @Override
    public SchemaCompareResultVO compare(Long srcDsId, String srcDb,
                                         Long tgtDsId, String tgtDb) throws SQLException {
        List<String> srcTables = metadataService.getTables(srcDsId, srcDb, null);
        List<String> tgtTables = metadataService.getTables(tgtDsId, tgtDb, null);

        Set<String> srcSet = new LinkedHashSet<>(srcTables);
        Set<String> tgtSet = new LinkedHashSet<>(tgtTables);

        DataSource tgtDs = dataSourceMapper.selectById(tgtDsId);
        String dbType = tgtDs != null ? tgtDs.getDbType() : "MYSQL";

        List<TableDiff> diffs = new ArrayList<>();
        StringBuilder syncSql = new StringBuilder();

        for (String table : srcSet) {
            if (!tgtSet.contains(table)) {
                TableVO detail = metadataService.getTableDetail(srcDsId, srcDb, null, table);
                String createSql = generateCreateTableSql(detail, dbType);
                TableDiff diff = new TableDiff();
                diff.setTableName(table);
                diff.setType(DiffType.ADDED);
                diff.setColumnDiffs(detail.getColumns().stream().map(c -> {
                    ColumnDiff cd = new ColumnDiff();
                    cd.setColumnName(c.getColumnName());
                    cd.setType(DiffType.ADDED);
                    cd.setSourceType(StructureCompareEngine.colTypeStr(c));
                    return cd;
                }).collect(Collectors.toList()));
                diff.setIndexDiffs(Collections.emptyList());
                diff.setAlterSql(createSql);
                diffs.add(diff);
                syncSql.append(createSql).append("\n");
            }
        }

        for (String table : tgtSet) {
            if (!srcSet.contains(table)) {
                TableDiff diff = new TableDiff();
                diff.setTableName(table);
                diff.setType(DiffType.REMOVED);
                diff.setColumnDiffs(Collections.emptyList());
                diff.setIndexDiffs(Collections.emptyList());
                String dropSql = "DROP TABLE " + q(table, dbType) + ";";
                diff.setAlterSql(dropSql);
                diffs.add(diff);
                syncSql.append(dropSql).append("\n");
            }
        }

        for (String table : srcSet) {
            if (!tgtSet.contains(table)) continue;
            TableVO srcDetail = metadataService.getTableDetail(srcDsId, srcDb, null, table);
            TableVO tgtDetail = metadataService.getTableDetail(tgtDsId, tgtDb, null, table);
            TableDiff diff = compareTables(table, srcDetail, tgtDetail, dbType);
            diffs.add(diff);
            if (diff.getAlterSql() != null && !diff.getAlterSql().isBlank()) {
                syncSql.append(diff.getAlterSql()).append("\n");
            }
        }

        SchemaCompareResultVO result = new SchemaCompareResultVO();
        result.setTableDiffs(diffs);
        result.setSyncSql(syncSql.toString().trim());
        return result;
    }

    private TableDiff compareTables(String tableName, TableVO src, TableVO tgt, String dbType) {
        List<SyncCompareResultVO.ColumnDiff> engineColDiffs =
                StructureCompareEngine.diffColumns(src.getColumns(), tgt.getColumns());
        List<SyncCompareResultVO.IndexDiff> engineIdxDiffs =
                StructureCompareEngine.diffIndexes(src.getIndices(), tgt.getIndices());

        List<ColumnDiff> colDiffs = new ArrayList<>();
        List<String> alterStmts = new ArrayList<>();

        for (SyncCompareResultVO.ColumnDiff ec : engineColDiffs) {
            ColumnDiff cd = new ColumnDiff();
            cd.setColumnName(ec.getColumnName());
            cd.setSourceType(ec.getSourceType());
            cd.setTargetType(ec.getTargetType());
            switch (ec.getDiffType()) {
                case "ADD" -> {
                    cd.setType(DiffType.ADDED);
                    alterStmts.add("ALTER TABLE " + q(tableName, dbType) + " ADD COLUMN " +
                            q(ec.getColumnName(), dbType) + " " + ec.getSourceType() + ";");
                }
                case "DROP" -> {
                    cd.setType(DiffType.REMOVED);
                    alterStmts.add("ALTER TABLE " + q(tableName, dbType) + " DROP COLUMN " +
                            q(ec.getColumnName(), dbType) + ";");
                }
                case "MODIFY" -> {
                    cd.setType(DiffType.MODIFIED);
                    if (isMySQLFamily(dbType)) {
                        alterStmts.add("ALTER TABLE " + q(tableName, dbType) + " MODIFY COLUMN " +
                                q(ec.getColumnName(), dbType) + " " + ec.getSourceType() + ";");
                    } else if (isPGFamily(dbType)) {
                        alterStmts.add("ALTER TABLE " + q(tableName, dbType) + " ALTER COLUMN " +
                                q(ec.getColumnName(), dbType) + " TYPE " + ec.getSourceType() + ";");
                    } else {
                        alterStmts.add("ALTER TABLE " + q(tableName, dbType) + " ALTER COLUMN " +
                                q(ec.getColumnName(), dbType) + " " + ec.getSourceType() + ";");
                    }
                }
                default -> cd.setType(DiffType.UNCHANGED);
            }
            colDiffs.add(cd);
        }

        List<IndexDiff> idxDiffs = engineIdxDiffs.stream().map(ei -> {
            IndexDiff id = new IndexDiff();
            id.setIndexName(ei.getIndexName());
            id.setType(switch (ei.getDiffType()) {
                case "ADD" -> DiffType.ADDED;
                case "DROP" -> DiffType.REMOVED;
                case "MODIFY" -> DiffType.MODIFIED;
                default -> DiffType.UNCHANGED;
            });
            return id;
        }).collect(Collectors.toList());

        // 外键差异:旧实现只比列/索引,FK 不同的表会被误报 UNCHANGED、同步 SQL 漏掉 FK。
        // 这里按规范化签名比对 FK 集合,生成标准 ADD/DROP CONSTRAINT 语句。
        boolean fkChanged = appendForeignKeyDiffs(tableName, src, tgt, dbType, alterStmts);

        TableDiff diff = new TableDiff();
        diff.setTableName(tableName);
        diff.setType(colDiffs.isEmpty() && idxDiffs.isEmpty() && !fkChanged
                ? DiffType.UNCHANGED : DiffType.MODIFIED);
        diff.setColumnDiffs(colDiffs);
        diff.setIndexDiffs(idxDiffs);
        diff.setAlterSql(alterStmts.isEmpty() ? "" : String.join("\n", alterStmts));
        return diff;
    }

    /**
     * 比对源/目标外键集合,把目标缺少的加上、目标多余的删掉,alter 语句写入 alterStmts。
     * 返回是否存在外键差异(用于把表标记为 MODIFIED,不再误报 UNCHANGED)。
     */
    private boolean appendForeignKeyDiffs(String tableName, TableVO src, TableVO tgt,
                                          String dbType, List<String> alterStmts) {
        Map<String, TableVO.ForeignKeyVO> srcFks = indexForeignKeys(src.getForeignKeys());
        Map<String, TableVO.ForeignKeyVO> tgtFks = indexForeignKeys(tgt.getForeignKeys());
        if (srcFks.isEmpty() && tgtFks.isEmpty()) return false;

        boolean changed = false;
        // 源有、目标无 → ADD
        for (Map.Entry<String, TableVO.ForeignKeyVO> e : srcFks.entrySet()) {
            if (!tgtFks.containsKey(e.getKey())) {
                changed = true;
                TableVO.ForeignKeyVO fk = e.getValue();
                String constraint = (fk.getConstraintName() != null && !fk.getConstraintName().isBlank())
                        ? "CONSTRAINT " + q(fk.getConstraintName(), dbType) + " "
                        : "";
                alterStmts.add("ALTER TABLE " + q(tableName, dbType) + " ADD " + constraint
                        + "FOREIGN KEY (" + q(fk.getColumnName(), dbType) + ") REFERENCES "
                        + q(fk.getReferencedTableName(), dbType) + " ("
                        + q(fk.getReferencedColumnName(), dbType) + ");");
            }
        }
        // 目标有、源无 → DROP
        for (Map.Entry<String, TableVO.ForeignKeyVO> e : tgtFks.entrySet()) {
            if (!srcFks.containsKey(e.getKey())) {
                changed = true;
                TableVO.ForeignKeyVO fk = e.getValue();
                if (fk.getConstraintName() != null && !fk.getConstraintName().isBlank()) {
                    String kw = isMySQLFamily(dbType) ? "DROP FOREIGN KEY " : "DROP CONSTRAINT ";
                    alterStmts.add("ALTER TABLE " + q(tableName, dbType) + " " + kw
                            + q(fk.getConstraintName(), dbType) + ";");
                }
            }
        }
        return changed;
    }

    /** 按 列→引用表→引用列 规范化签名索引外键(忽略约束名差异,聚焦语义)。 */
    private Map<String, TableVO.ForeignKeyVO> indexForeignKeys(List<TableVO.ForeignKeyVO> fks) {
        Map<String, TableVO.ForeignKeyVO> map = new LinkedHashMap<>();
        if (fks == null) return map;
        for (TableVO.ForeignKeyVO fk : fks) {
            if (fk.getColumnName() == null || fk.getReferencedTableName() == null
                    || fk.getReferencedColumnName() == null) continue;
            String sig = (fk.getColumnName() + "->" + fk.getReferencedTableName()
                    + "." + fk.getReferencedColumnName()).toLowerCase(Locale.ROOT);
            map.put(sig, fk);
        }
        return map;
    }

    private String generateCreateTableSql(TableVO table, String dbType) {
        StringBuilder sb = new StringBuilder();
        sb.append("CREATE TABLE ").append(q(table.getTableName(), dbType)).append(" (\n");
        List<String> lines = new ArrayList<>();
        List<String> pkCols = new ArrayList<>();
        for (TableVO.ColumnVO col : table.getColumns()) {
            String line = "  " + q(col.getColumnName(), dbType) + " " + colTypeSql(col, dbType);
            String defaultExpr = col.getDefaultValue() != null && !col.getDefaultValue().isEmpty()
                    ? defaultValueSql(col.getDefaultValue(), dbType)
                    : null;
            line += nullabilityAndDefaultSql(dbType, !Boolean.TRUE.equals(col.getNullable()), defaultExpr);
            lines.add(line);
            if (Boolean.TRUE.equals(col.getPrimaryKey())) pkCols.add(q(col.getColumnName(), dbType));
        }
        if (!pkCols.isEmpty()) {
            lines.add("  PRIMARY KEY (" + String.join(", ", pkCols) + ")");
        }
        sb.append(String.join(",\n", lines));
        sb.append("\n);");
        return sb.toString();
    }
}
