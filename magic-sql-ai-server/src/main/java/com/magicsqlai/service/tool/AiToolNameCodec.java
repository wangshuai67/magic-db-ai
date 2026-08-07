package com.magicsqlai.service.tool;

/**
 * 工具名在「内部名」与「OpenAI 线上名」之间的双向编解码。
 *
 * <p>背景：内部工具名用点号分组（{@code metadata.tables}、{@code sql.execute_select}），
 * 可读性好、也是 SSE 事件与前端标签依赖的稳定标识。但 OpenAI 兼容网关对
 * {@code tools[].function.name} 强制 {@code ^[a-zA-Z0-9_-]+$}，点号会被直接拒绝：
 *
 * <pre>
 * 400 Invalid 'tools[0].function.name': string does not match pattern.
 *     Expected a string that matches the pattern '^[a-zA-Z0-9_-]+$'.
 * </pre>
 *
 * <p>因此只在**网关出入口**做转换，内部一律沿用点号名：注册表查找、工具循环检测、
 * SSE 的 {@code toolName}、前端中文标签都不受影响。
 *
 * <p>编码规则：{@code .} ⇄ {@code __}（双下划线）。选双下划线而不是单下划线，
 * 是因为工具名内部已经用了单下划线（{@code execute_select}、{@code table_detail}），
 * 单下划线会让 {@code sql.execute_select} 与假想的 {@code sql_execute.select} 撞名，
 * 双下划线可保证可逆。
 */
public final class AiToolNameCodec {

    /** OpenAI 兼容网关允许的函数名字符集 */
    private static final String WIRE_SEPARATOR = "__";
    private static final String INTERNAL_SEPARATOR = ".";

    private AiToolNameCodec() {
    }

    /**
     * 内部名 → 线上名。用于构造发给模型的 tools 定义和历史 tool_call。
     *
     * @param internalName 内部工具名，可为 null
     * @return 线上安全名；入参为 null 时返回 null
     */
    public static String toWire(String internalName) {
        if (internalName == null || internalName.isEmpty()) {
            return internalName;
        }
        return internalName.replace(INTERNAL_SEPARATOR, WIRE_SEPARATOR);
    }

    /**
     * 线上名 → 内部名。用于解析模型返回的 tool_call，交给注册表查找。
     *
     * <p>对已经是内部名（含点号）的输入是幂等的：某些网关会原样回显我们发出去的名字，
     * 也有网关（如自建代理）可能不做校验、直接透传点号名，两种都要能落回同一个内部名。
     *
     * @param wireName 线上工具名，可为 null
     * @return 内部工具名；入参为 null 时返回 null
     */
    public static String toInternal(String wireName) {
        if (wireName == null || wireName.isEmpty()) {
            return wireName;
        }
        return wireName.replace(WIRE_SEPARATOR, INTERNAL_SEPARATOR);
    }

    /**
     * 线上名是否满足 OpenAI 的函数名约束。仅用于测试与启动期自检。
     */
    public static boolean isValidWireName(String wireName) {
        if (wireName == null || wireName.isEmpty()) {
            return false;
        }
        for (int i = 0; i < wireName.length(); i++) {
            char c = wireName.charAt(i);
            boolean allowed = (c >= 'a' && c <= 'z')
                    || (c >= 'A' && c <= 'Z')
                    || (c >= '0' && c <= '9')
                    || c == '_' || c == '-';
            if (!allowed) {
                return false;
            }
        }
        return true;
    }
}
