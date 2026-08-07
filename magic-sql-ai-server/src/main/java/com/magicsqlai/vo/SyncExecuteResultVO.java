package com.magicsqlai.vo;

import lombok.Data;

import java.util.List;

@Data
public class SyncExecuteResultVO {
    private int total;
    private int success;
    private int failed;
    private List<ScriptResult> results;

    @Data
    public static class ScriptResult {
        private int index;
        private String sql;
        private boolean success;
        private String error;
        private long executionTimeMs;
    }
}
