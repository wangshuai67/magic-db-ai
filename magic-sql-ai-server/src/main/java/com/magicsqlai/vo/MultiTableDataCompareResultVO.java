package com.magicsqlai.vo;

import lombok.Data;

import java.util.List;

@Data
public class MultiTableDataCompareResultVO {
    private List<TableCompareResult> results;

    @Data
    public static class TableCompareResult {
        private String tableName;
        private DataCompareResultVO result;
        private String error;
    }
}
