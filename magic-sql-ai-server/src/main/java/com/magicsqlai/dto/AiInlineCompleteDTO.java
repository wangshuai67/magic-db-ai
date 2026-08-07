package com.magicsqlai.dto;

import lombok.Data;

/**
 * AI 内联补全请求（Monaco inline completion）。
 *
 * <p>输入只有前缀/后缀 SQL + 上下文，不需要选中区或自然语言描述。
 * 后端会在 prompt 层裁剪上下文与限制输出长度，保证补全 RTT 较短。
 */
@Data
public class AiInlineCompleteDTO {

    /** 光标前的 SQL 文本（必填）。 */
    private String sqlPrefix;

    /** 光标后的 SQL 文本（可选，用于 fill-in-the-middle）。 */
    private String sqlSuffix;

    /** 当前数据库类型，如 MySQL / PostgreSQL（可选，影响方言）。 */
    private String dbType;

    /** 当前数据源 ID（可选，仅用于日志/计量）。 */
    private Long dataSourceId;

    /** 当前数据库名（可选，附在 schemaContext 里）。 */
    private String databaseName;

    /** 表结构上下文（可选，由前端裁剪后传入；prompt 会再做一次硬截断）。 */
    private String schemaContext;

    /** 模型提供商（可选）。 */
    private String modelProvider;
}
