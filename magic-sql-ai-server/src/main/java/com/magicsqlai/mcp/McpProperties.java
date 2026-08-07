package com.magicsqlai.mcp;

import lombok.Data;
import org.springframework.boot.context.properties.ConfigurationProperties;
import org.springframework.stereotype.Component;

import java.util.ArrayList;
import java.util.List;

@Data
@Component
@ConfigurationProperties(prefix = "app.mcp")
public class McpProperties {

    /**
     * Enables the HTTP MCP endpoint.
     */
    private boolean enabled = true;

    private String path = "/api/mcp";

    /**
     * Optional bearer token. When set, clients must send either
     * Authorization: Bearer <token> or X-MCP-Token: <token>.
     */
    private String authToken;

    private String serverName = "magic-sql-ai-mcp";

    private String serverVersion = "1.0.0";

    /**
     * 写入类工具总开关。关闭后 sql.execute_update 等写工具
     * 既不出现在 tools/list，也在执行前被拦截。
     */
    private boolean writeEnabled = true;

    /**
     * 是否校验 Origin 头。默认开启，但策略宽松（见 McpOriginPolicy）：
     * 缺失 Origin、Origin: null、以及本机回环 host 都放行，
     * 只挡 http://localhost.evil.com 这类伪装。
     */
    private boolean originCheckEnabled = true;

    /**
     * 是否放行 {@code Origin: null}。Electron 打包后渲染进程走
     * file:// 协议，浏览器会发字面量 null，关掉会打死桌面端自身。
     */
    private boolean allowNullOrigin = true;

    /**
     * 是否放行任意端口的本机回环 Origin。Vite dev 端口会变
     * （3000/5173/自动让位），逐个写死端口维护不起来。
     */
    private boolean allowLocalhostOrigins = true;

    /**
     * 额外放行的 Origin，精确匹配（含协议与端口）。
     */
    private List<String> allowedOrigins = new ArrayList<>(List.of(
            "http://localhost:3000",
            "http://127.0.0.1:3000",
            "http://localhost:5173",
            "http://127.0.0.1:5173"
    ));
}
