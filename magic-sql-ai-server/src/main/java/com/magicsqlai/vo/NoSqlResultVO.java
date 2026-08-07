package com.magicsqlai.vo;

import lombok.Data;

import java.util.List;
import java.util.Map;

/**
 * NoSQL 执行结果（MongoDB / Redis 共用）
 * 字段结构与 SqlResultVO 兼容，前端可无缝复用结果展示组件
 */
@Data
public class NoSqlResultVO {

    /**
     * 是否成功
     */
    private Boolean success;

    /**
     * 执行消息
     */
    private String message;

    /**
     * 列名列表
     */
    private List<String> columns;

    /**
     * 数据列表
     */
    private List<Map<String, Object>> data;

    /**
     * 执行耗时(ms)
     */
    private Long executionTime;

    /**
     * 返回行数
     */
    private Integer rowCount;

    public static NoSqlResultVO success(List<String> columns, List<Map<String, Object>> data, long executionTime) {
        NoSqlResultVO vo = new NoSqlResultVO();
        vo.setSuccess(true);
        vo.setMessage("success");
        vo.setColumns(columns);
        vo.setData(data);
        vo.setExecutionTime(executionTime);
        vo.setRowCount(data != null ? data.size() : 0);
        return vo;
    }

    public static NoSqlResultVO error(String message) {
        NoSqlResultVO vo = new NoSqlResultVO();
        vo.setSuccess(false);
        vo.setMessage(message);
        vo.setColumns(List.of());
        vo.setData(List.of());
        vo.setExecutionTime(0L);
        vo.setRowCount(0);
        return vo;
    }
}
