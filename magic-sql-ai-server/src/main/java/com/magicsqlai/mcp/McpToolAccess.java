package com.magicsqlai.mcp;

/**
 * 工具访问级别。
 *
 * <p>必须在工具注册处显式声明，不允许根据工具名前缀推断
 * （{@code sql.execute_update} 是写，{@code sql.execute_select} 是读，
 * 靠前缀猜会把两者归成一类）。</p>
 */
public enum McpToolAccess {

    /** 只读：不修改目标库的任何数据或结构。 */
    READ,

    /** 写入：可能修改目标库的数据或结构，受 {@code app.mcp.write-enabled} 总开关约束。 */
    WRITE
}
