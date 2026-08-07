package com.magicsqlai.vo;

import lombok.Data;

import java.util.List;
import java.util.Map;

/**
 * SQL 编辑器自动补全用的 Schema Hint
 */
@Data
public class SchemaHintVO {

    /**
     * 表名列表
     */
    private List<String> tables;

    /**
     * 表 → 列名列表（用于 Monaco 自动补全，保持简单）
     */
    private Map<String, List<String>> columns;

    /**
     * 表 → 列详细信息（用于 AI 上下文，包含类型、可空、主键等）
     * 格式：表名 → ["columnName: dataType [PK] [NOT NULL] [DEFAULT xxx] [COMMENT xxx]", ...]
     */
    private Map<String, List<String>> columnDetails;
}
