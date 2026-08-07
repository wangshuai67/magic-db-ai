package com.magicsqlai.vo;

import lombok.Data;

/**
 * AI 内联补全响应。
 *
 * <p>只保留补全文本本身（不含解释、不含 markdown 代码块）。
 * 前端拿到后直接作为 Monaco ghost text 显示，Tab 接受即落到编辑器。
 */
@Data
public class AiInlineCompleteResultVO {

    /**
     * 补全文本。允许为 null/空字符串，表示当前位置不建议补全
     * （此时前端 Monaco provider 返回 empty items，不影响输入）。
     */
    private String completion;

    /**
     * 模型提供商（用于前端展示/调试），实际由后端选择。
     */
    private String modelProvider;
}
