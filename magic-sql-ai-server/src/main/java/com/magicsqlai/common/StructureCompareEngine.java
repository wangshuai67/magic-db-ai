package com.magicsqlai.common;

import com.magicsqlai.vo.SyncCompareResultVO;
import com.magicsqlai.vo.TableVO;

import java.util.*;
import java.util.stream.Collectors;

import static com.magicsqlai.common.SqlDialectHelper.needsSize;

/**
 * 结构对比引擎 — SchemaCompareService 和 SyncService 共享核心。
 */
public final class StructureCompareEngine {

    private StructureCompareEngine() {}

    public static List<SyncCompareResultVO.ColumnDiff> diffColumns(
            List<TableVO.ColumnVO> source, List<TableVO.ColumnVO> target) {
        List<SyncCompareResultVO.ColumnDiff> diffs = new ArrayList<>();
        Map<String, TableVO.ColumnVO> srcMap = byName(source);
        Map<String, TableVO.ColumnVO> tgtMap = byName(target);

        for (String name : srcMap.keySet()) {
            if (!tgtMap.containsKey(name)) {
                SyncCompareResultVO.ColumnDiff d = new SyncCompareResultVO.ColumnDiff();
                d.setDiffType("ADD");
                d.setColumnName(name);
                d.setSourceType(colTypeStr(srcMap.get(name)));
                diffs.add(d);
            }
        }
        for (String name : tgtMap.keySet()) {
            if (!srcMap.containsKey(name)) {
                SyncCompareResultVO.ColumnDiff d = new SyncCompareResultVO.ColumnDiff();
                d.setDiffType("DROP");
                d.setColumnName(name);
                d.setTargetType(colTypeStr(tgtMap.get(name)));
                diffs.add(d);
            }
        }
        for (String name : srcMap.keySet()) {
            if (!tgtMap.containsKey(name)) continue;
            TableVO.ColumnVO s = srcMap.get(name);
            TableVO.ColumnVO t = tgtMap.get(name);
            boolean typeDiff = !Objects.equals(colTypeStr(s), colTypeStr(t));
            boolean nullDiff = !Objects.equals(s.getNullable(), t.getNullable());
            boolean defDiff = !Objects.equals(norm(s.getDefaultValue()), norm(t.getDefaultValue()));
            if (typeDiff || nullDiff || defDiff) {
                SyncCompareResultVO.ColumnDiff d = new SyncCompareResultVO.ColumnDiff();
                d.setDiffType("MODIFY");
                d.setColumnName(name);
                d.setSourceType(colTypeStr(s));
                d.setTargetType(colTypeStr(t));
                d.setSourceNullable(s.getNullable());
                d.setTargetNullable(t.getNullable());
                d.setSourceDefault(s.getDefaultValue());
                d.setTargetDefault(t.getDefaultValue());
                diffs.add(d);
            }
        }
        diffs.sort(Comparator.comparing(SyncCompareResultVO.ColumnDiff::getColumnName));
        return diffs;
    }

    public static List<SyncCompareResultVO.IndexDiff> diffIndexes(
            List<TableVO.IndexVO> source, List<TableVO.IndexVO> target) {
        List<SyncCompareResultVO.IndexDiff> diffs = new ArrayList<>();
        Map<String, TableVO.IndexVO> srcMap = indexMap(source);
        Map<String, TableVO.IndexVO> tgtMap = indexMap(target);

        for (String name : srcMap.keySet()) {
            if (!tgtMap.containsKey(name)) {
                TableVO.IndexVO idx = srcMap.get(name);
                SyncCompareResultVO.IndexDiff d = new SyncCompareResultVO.IndexDiff();
                d.setDiffType("ADD");
                d.setIndexName(name);
                d.setSourceUnique(idx.getUnique());
                d.setSourceColumns(idx.getColumnNames());
                diffs.add(d);
            }
        }
        for (String name : tgtMap.keySet()) {
            if (!srcMap.containsKey(name)) {
                TableVO.IndexVO idx = tgtMap.get(name);
                SyncCompareResultVO.IndexDiff d = new SyncCompareResultVO.IndexDiff();
                d.setDiffType("DROP");
                d.setIndexName(name);
                d.setTargetUnique(idx.getUnique());
                d.setTargetColumns(idx.getColumnNames());
                diffs.add(d);
            }
        }
        for (String name : srcMap.keySet()) {
            if (!tgtMap.containsKey(name)) continue;
            TableVO.IndexVO s = srcMap.get(name);
            TableVO.IndexVO t = tgtMap.get(name);
            if (!Objects.equals(s.getUnique(), t.getUnique())
                    || !Objects.equals(s.getColumnNames(), t.getColumnNames())) {
                SyncCompareResultVO.IndexDiff d = new SyncCompareResultVO.IndexDiff();
                d.setDiffType("MODIFY");
                d.setIndexName(name);
                d.setSourceUnique(s.getUnique());
                d.setTargetUnique(t.getUnique());
                d.setSourceColumns(s.getColumnNames());
                d.setTargetColumns(t.getColumnNames());
                diffs.add(d);
            }
        }
        return diffs;
    }

    // ---- helpers ----

    public static String colTypeStr(TableVO.ColumnVO col) {
        String base = col.getDataType() != null ? col.getDataType().toUpperCase() : "VARCHAR";
        if (needsSize(base) && col.getColumnSize() != null && col.getColumnSize() > 0) {
            if (col.getDecimalDigits() != null && col.getDecimalDigits() > 0) {
                return base + "(" + col.getColumnSize() + "," + col.getDecimalDigits() + ")";
            }
            return base + "(" + col.getColumnSize() + ")";
        }
        return base;
    }

    public static String norm(String defaultValue) {
        if (defaultValue == null) return null;
        String v = defaultValue.trim();
        return v.isEmpty() ? null : v;
    }

    private static Map<String, TableVO.ColumnVO> byName(List<TableVO.ColumnVO> cols) {
        if (cols == null) return Map.of();
        return cols.stream().collect(Collectors.toMap(
                TableVO.ColumnVO::getColumnName, c -> c, (a, b) -> a, LinkedHashMap::new));
    }

    private static Map<String, TableVO.IndexVO> indexMap(List<TableVO.IndexVO> indexes) {
        if (indexes == null) return Map.of();
        return indexes.stream()
                .filter(i -> i.getIndexName() != null
                        && !i.getIndexName().equalsIgnoreCase("PRIMARY"))
                .collect(Collectors.toMap(
                        TableVO.IndexVO::getIndexName, i -> i, (a, b) -> a));
    }
}
