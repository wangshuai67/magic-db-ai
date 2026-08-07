package com.magicsqlai.vo;

import lombok.Data;

/**
 * 独立总数统计结果。
 *
 * <p>总数统计从主查询里拆出来单独走一个请求：大表上 {@code COUNT(*)} 往往比取第一页慢
 * 一到两个数量级，把它留在主查询里就等于让首屏为统计买单。拆开以后第一页立即可见，
 * 统计在后台跑，失败或被取消都只影响"总数"这一个字段。
 */
@Data
public class SqlCountResultVO {

    /** 是否统计成功。失败时前端只更新总数状态，不动已经显示的结果集。 */
    private Boolean success;

    /** 统计失败原因（成功时为空）。 */
    private String message;

    /**
     * 本次统计的执行标识，回显客户端传入的值。
     *
     * <p>前端用它丢弃过期响应：切换 SQL / 连接 / 数据库后，旧统计的迟到结果不能覆盖新结果的总数。
     */
    private String executionId;

    /** 总行数。统计失败或被取消时为空。 */
    private Long totalRows;

    /**
     * 总数状态：{@code exact} / {@code estimated} / {@code unknown}。
     *
     * <p>COUNT 包装失败回退到"数行数带上限"时会被上限截断，此时是 {@code estimated}。
     */
    private String totalState;

    /** 执行终态：{@code success} / {@code error} / {@code cancelled} / {@code timed_out}。 */
    private String status;

    /** 统计耗时(ms)。 */
    private Long executionTime;
}
