package com.magicsqlai.vo;

import lombok.Data;

/**
 * SQL 取消请求的结果。
 *
 * <p>前端需要区分「真的取消了」和「其实已经跑完了」：后者应该接受原始结果，
 * 而不是显示误导性的"已手动中断执行"。
 */
@Data
public class SqlCancelResultVO {

    /** 被请求取消的执行标识。 */
    private String executionId;

    /**
     * 取消结果：
     * {@code cancelled} 已对数据库发出取消 /
     * {@code pending} 语句尚未创建，取消意图已登记 /
     * {@code already_finished} 执行已自然结束 /
     * {@code not_found} 未知执行标识 /
     * {@code unsupported} 驱动不支持取消 /
     * {@code failed} 取消调用失败
     */
    private String status;

    /** 是否找到了对应的执行（运行中或最近刚结束）。 */
    private Boolean found;

    /** 是否已登记取消意图（含 pending）。 */
    private Boolean cancelRequested;

    /** 面向用户的说明文案。 */
    private String message;
}
