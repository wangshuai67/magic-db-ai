package com.magicsqlai.vo;

import lombok.Data;

import java.util.List;

@Data
public class SyncScriptResultVO {
    private List<ScriptItem> scripts;
    private String fullScript;

    @Data
    public static class ScriptItem {
        private String label;
        private String sql;
        private String type; // CREATE_TABLE, ALTER_ADD_COLUMN, ALTER_MODIFY_COLUMN, ALTER_DROP_COLUMN, CREATE_INDEX, DROP_INDEX, DROP_TABLE
    }
}
