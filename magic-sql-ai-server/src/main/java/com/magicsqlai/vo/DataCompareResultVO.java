package com.magicsqlai.vo;

import lombok.Data;

import java.util.List;
import java.util.Map;

@Data
public class DataCompareResultVO {

    private String sourceDbType;
    private String targetDbType;
    private String tableName;

    /** 表是否有主键 */
    private boolean hasPrimaryKey;
    /** 主键列名列表 */
    private List<String> primaryKeyColumns;
    /** 源端列名列表 */
    private List<String> sourceColumns;
    /** 目标端列名列表 */
    private List<String> targetColumns;
    /** 源端行数 */
    private long sourceRowCount;
    /** 目标端行数 */
    private long targetRowCount;

    private RowDiffSummary summary;
    /** 差异行列表（上限 1000 条预览） */
    private List<RowDiff> diffs;
    /** 是否有更多差异未展示 */
    private boolean truncated;

    @Data
    public static class RowDiffSummary {
        private int addedRows;
        private int deletedRows;
        private int modifiedRows;
        private int unchangedRows;
    }

    @Data
    public static class RowDiff {
        /** ADDED / DELETED / MODIFIED */
        private String diffType;
        /** 主键列值 */
        private Map<String, Object> pkValues;
        /** ADDED 时为源端行数据，DELETED 时为目标端行数据 */
        private Map<String, Object> rowData;
        /** MODIFIED 时的源端行数据 */
        private Map<String, Object> sourceValues;
        /** MODIFIED 时的目标端行数据 */
        private Map<String, Object> targetValues;
        /** MODIFIED 时值不同的列名 */
        private List<String> diffColumns;
    }
}