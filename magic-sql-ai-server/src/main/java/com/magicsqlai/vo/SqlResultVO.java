package com.magicsqlai.vo;

import lombok.Data;

import java.util.List;
import java.util.Map;

/**
 * SQL执行结果
 */
@Data
public class SqlResultVO {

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
     * JDBC 列类型元数据，key 与 columns/data 的最终列键一致。
     */
    private Map<String, com.magicsqlai.dto.ColumnTypeDTO> columnTypes;

    /**
     * 数据列表
     */
    private List<Map<String, Object>> data;

    /**
     * 影响行数（DML）
     */
    private Integer updateCount;

    /**
     * 返回行数（DQL）
     */
    private Integer rowCount;

    /**
     * 执行耗时(ms)
     */
    private Long executionTime;

    /**
     * 查询结果是否被截断
     */
    private Boolean truncated;

    /**
     * 查询最大返回行数
     */
    private Integer maxRows;

    /**
     * SQL类型: SELECT, INSERT, UPDATE, DELETE, DDL, OTHER
     */
    private String sqlType;

    /**
     * 服务端分页：总行数（仅当请求含分页参数时返回）。
     *
     * <p>允许为空：第一页不再等 COUNT 跑完，总数未知时这里就是 null。
     * 判断"是否已知总数"要看 {@link #totalState}，不要用 {@code totalRows == 0} 代表未知
     * —— 空表的总数就是 0，两者必须区分。
     */
    private Long totalRows;

    /**
     * 总数状态：{@code unknown} / {@code calculating} / {@code exact} / {@code estimated}。
     *
     * <p>把"总数是多少"和"总数可不可信"拆开：分页 SQL 返回的行数不足一页时可以直接推导出
     * 精确总数（{@code exact}）；行数刚好占满一页则说明后面还有数据，总数只能等 COUNT
     * （{@code unknown}）。
     */
    private String totalState;

    /**
     * 后台统计总数时使用的执行标识，供前端单独取消 COUNT。
     *
     * <p>和主查询的 {@link #executionId} 分开：COUNT 常常比取数据页慢得多，用户要能只掐掉
     * 统计而保留已经显示出来的第一页。
     */
    private String countExecutionId;

    /**
     * 当前页偏移量（仅当请求含分页参数时返回）
     */
    private Integer offset;

    /**
     * 当前页行数限制（仅当请求含分页参数时返回）
     */
    private Integer limit;

    /**
     * 批量执行明细（多条 SQL 时返回）
     */
    private List<SqlBatchItemVO> batchItems;

    /**
     * 是否存在执行错误（部分失败时返回）
     */
    private Boolean hasErrors;

    /**
     * 本次执行的标识，回显客户端传入的 executionId（未传则为服务端补的值）。
     *
     * <p>前端用它丢弃过期响应：上一次执行的迟到结果不能覆盖当前 Tab 的新结果。
     */
    private String executionId;

    /**
     * 执行终态：{@code success} / {@code error} / {@code cancelled} / {@code timed_out}。
     *
     * <p>取消和超时不靠匹配驱动的错误文案来判断 —— 那些文案随数据库和语言环境变化，
     * 匹配一定会漏。这里由服务端根据取消注册表状态和 {@code SQLTimeoutException} 明确给出。
     */
    private String status;
}
