package com.magicsqlai.mcp;

import java.util.List;

/**
 * MCP 协议版本表。
 *
 * <p>只声明本服务端真实实现并验证过的版本，不做「回声式」协商
 * （旧实现把客户端传来的任意字符串原样回显，会让客户端以为服务端
 * 支持一个它根本没实现的版本）。</p>
 *
 * <p>协商规则（Streamable HTTP）：</p>
 * <ul>
 *   <li>客户端 initialize 传来的版本在 {@link #SUPPORTED} 中 → 回显该版本；</li>
 *   <li>不在其中 → 回显 {@link #LATEST}，由客户端决定是否继续；</li>
 *   <li>后续请求缺失 {@code MCP-Protocol-Version} 头 → 按规范视为
 *       {@link #LEGACY_DEFAULT}，不能拒绝。</li>
 * </ul>
 */
public final class McpProtocolVersions {

    /** 本服务端支持的协议版本，按新到旧排列。 */
    public static final List<String> SUPPORTED = List.of(
            "2025-11-25",
            "2025-06-18",
            "2025-03-26"
    );

    /** 最新支持版本，用于无法协商时的兜底回显。 */
    public static final String LATEST = SUPPORTED.get(0);

    /**
     * 请求未携带 {@code MCP-Protocol-Version} 头时假定的版本。
     * 规范要求服务端对缺失该头的请求保持向后兼容。
     */
    public static final String LEGACY_DEFAULT = "2025-03-26";

    private McpProtocolVersions() {
    }

    public static boolean isSupported(String version) {
        return version != null && SUPPORTED.contains(version);
    }

    /**
     * 协商 initialize 中的协议版本。
     *
     * @param requested 客户端请求的版本，可为 null / 空
     * @return 支持则原样返回，否则返回 {@link #LATEST}
     */
    public static String negotiate(String requested) {
        if (requested == null || requested.isBlank()) {
            return LATEST;
        }
        return isSupported(requested) ? requested : LATEST;
    }

    /** 供错误信息展示的支持版本列表，如 {@code 2025-11-25, 2025-06-18, 2025-03-26}。 */
    public static String supportedForDisplay() {
        return String.join(", ", SUPPORTED);
    }
}
