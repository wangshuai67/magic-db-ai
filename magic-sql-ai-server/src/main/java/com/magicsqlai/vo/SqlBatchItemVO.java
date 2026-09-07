package com.magicsqlai.vo;

import lombok.Data;

import java.util.List;
import java.util.Map;

/**
 * 批量 SQL 执行单条明细
 */
@Data
public class SqlBatchItemVO {

    /**
     * 第几条语句（从 1 开始）
     */
    private Integer index;

    /**
     * 语句内容（已截断，用于展示）
     */
    private String sql;

    /**
     * SQL 类型: INSERT, UPDATE, DELETE, DDL, OTHER
     */
    private String sqlType;

    /**
     * 影响行数（DML）
     */
    private Integer updateCount;

    /**
     * 是否成功
     */
    private Boolean success;

    /**
     * 结果消息
     */
    private String message;

    /**
     * 列名列表（查询结果）
     */
    private List<String> columns;

    /**
     * JDBC 列类型元数据，key 与 columns/data 的最终列键一致。
     */
    private Map<String, com.magicsqlai.dto.ColumnTypeDTO> columnTypes;

    /**
     * 数据列表（查询结果）
     */
    private List<Map<String, Object>> data;

    /**
     * 返回行数（查询结果）
     */
    private Integer rowCount;

    /**
     * 查询结果是否被截断
     */
    private Boolean truncated;

    /**
     * 查询最大返回行数
     */
    private Integer maxRows;
}
