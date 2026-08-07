package com.magicsqlai.dto;

import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.NotNull;
import lombok.Data;

/**
 * SQL执行请求
 */
@Data
public class SqlExecuteDTO {

    @NotNull(message = "数据源ID不能为空")
    private Long dataSourceId;

    private String databaseName;

    private String schemaName;

    @NotBlank(message = "SQL不能为空")
    private String sql;

    private Integer maxRows;

    /** 分页：偏移量（从0开始），与limit配合实现服务端分页 */
    private Integer offset;

    /** 分页：每页行数，与offset配合实现服务端分页 */
    private Integer limit;

    /** 是否仅查询总行数（用于分页时先获取总数） */
    private Boolean countOnly;

    /**
     * 是否在分页查询内同步统计总数。
     *
     * <p>默认 {@code false}：第一页不等 COUNT，总数交给 {@code /sql/count} 单独统计。
     * 需要"一次请求拿到总数"的非交互调用（如导出预检）可以显式传 {@code true}，
     * 代价是首屏要等 COUNT 跑完。
     */
    private Boolean includeTotal;

    /** 批量执行时遇到错误是否停止后续语句 */
    private Boolean stopOnError;

    /** 批量执行时是否使用事务包裹 */
    private Boolean transactional;

    /**
     * 客户端生成的执行标识，用于取消这次执行。
     *
     * <p>取消是「按 id 找到那条正在跑的 Statement 再 cancel」，所以 id 必须在请求发出前
     * 就由客户端确定 —— 等服务端返回再给 id 的话，长查询期间根本拿不到可取消的句柄。
     * 为空时服务端补一个，此时这次执行无法被取消（如 MCP 等非交互调用）。
     */
    private String executionId;

    /**
     * 查询超时秒数，映射到 {@code Statement.setQueryTimeout}。
     *
     * <p>null 或 <=0 表示不限制。服务端会按上限收敛。
     */
    private Integer timeoutSecs;

    /**
     * JDBC fetchSize 提示，控制单次网络往返取回的行数。
     *
     * <p>null 表示用驱动默认值。服务端会按上限收敛。
     */
    private Integer fetchSize;
}
