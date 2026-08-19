import axios from "axios";
import { ElMessage, ElNotification } from "element-plus";
import { ElButton } from "element-plus";
import { h } from "vue";
import type { AxiosInstance, AxiosRequestConfig } from "axios";
import { ensureBackendReady } from "./backendReady";
import {
  sanitizeDiagnosticText,
  stringifyDiagnosticValue,
} from "./appError";

// 请求级错误展示策略。P0 仅落地两态：
//   - silent：拦截器只规范化并记录日志，不弹任何全局提示（由调用方/组件本地承接）
//   - notification：右下角全局通知（默认行为）
// toast/inline 留待 P1 再补。silentErrorNotification 保留为兼容层，等价于 errorMode:'silent'。
type ErrorMode = "silent" | "notification";

interface MagicAxiosRequestConfig extends AxiosRequestConfig {
  errorMode?: ErrorMode;
  /** @deprecated 使用 errorMode:'silent' 代替，迁移完成后再废弃 */
  silentErrorNotification?: boolean;
}

/**
 * Resolve the API base URL at call time (not module-init time), so tests can
 * mock window.location per case.  Logic is identical to the original getBaseUrl:
 * 1. ?backendPort=<n>  →  http://localhost:<n>/api
 * 2. file: protocol (Electron)  →  http://localhost:18080/api
 * 3. browser / dev server  →  /api
 */
export function resolveApiBaseUrl(): string {
  if (typeof window !== "undefined") {
    const params = new URLSearchParams(window.location.search);
    const port = params.get("backendPort");
    if (port) return `http://localhost:${port}/api`;
    if (window.location.protocol === "file:") {
      return "http://localhost:18080/api";
    }
  }
  return "/api";
}

const defaultBaseUrl = resolveApiBaseUrl();
const instance: AxiosInstance = axios.create({
  baseURL: (import.meta as any).env?.VITE_API_BASE_URL || defaultBaseUrl,
  timeout: 60000,
});

function isCanceledRequest(error: any): boolean {
  const message = String(
    error?.message || error?.response?.data?.message || error || "",
  ).toLowerCase();
  return (
    axios.isCancel(error) ||
    error?.name === "CanceledError" ||
    error?.name === "AbortError" ||
    error?.code === "ERR_CANCELED" ||
    error?.__CANCEL__ ||
    message === "canceled" ||
    message === "cancelled" ||
    message === "aborterror: the operation was aborted."
  );
}

function isSqlSafetyGuardMessage(text: string): boolean {
  return /\[安全守卫\]|SQL\s*安全守卫|检测到高危关键词/i.test(text);
}

function getSqlSafetyFriendlyMessage(text: string): string {
  if (/DROP|TRUNCATE|GRANT|REVOKE/i.test(text)) {
    return "SQL 安全守卫已拦截此操作：当前语句包含删除、清空、授权或撤权等高风险操作。请确认 SQL 是否符合预期；如确需执行，请先在设置中调整安全策略或联系管理员。";
  }
  if (/只读模式|写入语句默认禁止/i.test(text)) {
    return "SQL 安全守卫已拦截此操作：当前处于只读保护模式，暂不允许执行写入或结构变更语句。请确认 SQL 后再调整安全策略。";
  }
  return "SQL 安全守卫已拦截此操作。请检查 SQL 内容，确认风险后再调整安全策略。";
}

function shouldSuppressErrorNotification(config?: AxiosRequestConfig): boolean {
  const cfg = config as MagicAxiosRequestConfig | undefined;
  // 兼容层：silentErrorNotification 与 errorMode:'silent' 等价
  return cfg?.errorMode === "silent" || Boolean(cfg?.silentErrorNotification);
}

// 5 秒同类错误去重：短时间内相同指纹只展示一次全局通知。
// 指纹为内部字段，不渲染到通知正文（正文不含 traceId / HTTP 路径）。
const DEDUPE_WINDOW_MS = 5000;
const recentNotifications = new Map<string, number>();

function shouldShowByDedupe(fingerprint: string): boolean {
  const now = Date.now();
  // 顺带清理过期项，避免 Map 无限增长
  for (const [key, ts] of recentNotifications) {
    if (now - ts > DEDUPE_WINDOW_MS) recentNotifications.delete(key);
  }
  const last = recentNotifications.get(fingerprint);
  if (last !== undefined && now - last <= DEDUPE_WINDOW_MS) {
    return false;
  }
  recentNotifications.set(fingerprint, now);
  return true;
}

function normalizeForFingerprint(text: string): string {
  return String(text || "").toLowerCase().replace(/\s+/g, " ").trim();
}

const REDACTED_REQUEST_BODY = '{"body":"***REDACTED***"}';

type ConsoleMethod = "log" | "warn" | "error";

function safeConsole(method: ConsoleMethod, ...args: unknown[]): void {
  try {
    if (typeof console !== "undefined" && typeof console[method] === "function") {
      console[method](...args);
    }
  } catch {
    // Diagnostics are best-effort and must never alter API behavior.
  }
}

function normalizeRequestPath(url: string): string {
  try {
    const parsed = new URL(url, "http://request-log.local");
    return parsed.pathname.replace(/^\/api(?=\/|$)/, "") || "/";
  } catch {
    return String(url || "").split(/[?#]/, 1)[0].replace(/^\/api(?=\/|$)/, "") || "/";
  }
}

/**
 * These routes either contain a full connection credential bundle or are
 * deliberately opaque for diagnostics. Their bodies must never enter console.
 */
export function shouldSuppressRequestBody(method: string, url: string): boolean {
  const normalizedMethod = String(method || "").toUpperCase();
  const path = normalizeRequestPath(url).replace(/\/+$/, "") || "/";
  const isWrite = ["POST", "PUT", "PATCH"].includes(normalizedMethod);
  if (!isWrite) return false;

  if (path.startsWith("/datasource/backup/")) return true;
  if (path === "/metadata/routine-source") return true;

  const segments = path.toLowerCase().split("/").filter(Boolean);
  const hasTestConnectionSegment = segments.some((segment) => {
    const normalized = segment.replace(/[^a-z]/g, "");
    return normalized === "testconnection" || normalized === "connectiontest";
  });
  const datasourceTestRoute =
    segments[0] === "datasource" &&
    (segments.at(-1) === "test" || (segments[1] === "batch" && segments[2] === "test"));
  if (hasTestConnectionSegment || datasourceTestRoute) return true;

  // Data-source create/update only: exclude list, backup, import, duplicate, etc.
  return path === "/datasource" || /^\/datasource\/[^/]+$/i.test(path);
}

export function formatRequestBodyForLog(method: string, url: string, data: unknown): string {
  try {
    if (data === undefined || data === null) return "";
    if (shouldSuppressRequestBody(method, url)) return REDACTED_REQUEST_BODY;
    return stringifyDiagnosticValue(data);
  } catch {
    return JSON.stringify("[Unserializable]");
  }
}

function safeRequestLog(config: AxiosRequestConfig): void {
  try {
    const method = String(config.method || "").toUpperCase();
    const url = String(config.url || "");
    const safeUrl = sanitizeDiagnosticText(url);
    const traceId = sanitizeDiagnosticText(String(
      config.headers?.["X-Trace-Id"] || config.headers?.["x-trace-id"] || "",
    ));
    const prefix = `[API] >>> ${method} ${safeUrl}${traceId ? ` | traceId=${traceId}` : ""}`;
    if (typeof FormData !== "undefined" && config.data instanceof FormData) {
      safeConsole("log", `${prefix} | type=multipart`);
      return;
    }
    const payload = formatRequestBodyForLog(method, url, config.data);
    const truncated = payload.length > 1000 ? `${payload.slice(0, 1000)}…` : payload;
    safeConsole("log", `${prefix}${truncated ? ` | body=${truncated}` : ""}`);
  } catch {
    safeConsole("log", "[API] >>> request log unavailable");
  }
}

// 请求拦截器
instance.interceptors.request.use(
  async (config) => {
    // 并行启动闸门：Electron 模式下首屏请求需先等后端就绪（非 Electron 立即放行）。
    await ensureBackendReady();
    if (
      config.data &&
      !(config.data instanceof FormData) &&
      !config.headers?.["Content-Type"]
    ) {
      config.headers = config.headers || {};
      config.headers["Content-Type"] = "application/json";
    }
    // 前端 API 请求日志（用于测试调试）：始终通过共享脱敏器，且日志失败不影响请求。
    safeRequestLog(config);
    return config;
  },
  (error) => {
    safeConsole("error", "[API] request error:", stringifyDiagnosticValue(error));
    return Promise.reject(error);
  },
);

function showErrorNotification(
  title: string,
  prefix: string,
  msg: string,
  traceId?: string,
  dedupeKey?: string,
  rawMessage?: string,
) {
  // 去重：5 秒内相同指纹只展示一次
  const fingerprint = dedupeKey || normalizeForFingerprint(`${title}|${msg}`);
  if (!shouldShowByDedupe(fingerprint)) {
    return;
  }

  const original = rawMessage && rawMessage !== msg ? rawMessage : null;
  // 诊断信息（仅复制时可见）：保留完整 traceId、HTTP 路径前缀、原始信息，供研发定位。
  // 原始文本经 sanitizeDiagnosticText 脱敏：密码/token/API Key/连接串口令/Cookie 不进复制内容。
  const detailParts = [
    `错误信息: ${sanitizeDiagnosticText(`${prefix}${msg}`)}`,
    original ? `原始信息: ${sanitizeDiagnosticText(original)}` : null,
    traceId ? `问题编号(TraceId): ${sanitizeDiagnosticText(traceId)}` : null,
    `时间: ${new Date().toLocaleString()}`,
    `用户代理: ${sanitizeDiagnosticText(navigator.userAgent)}`,
  ].filter(Boolean);
  const detail = detailParts.join("\n");

  ElNotification({
    title,
    // 主正文只说"发生了什么"，不再直出 traceId / HTTP 路径 / 原始技术异常
    message: h("div", { style: "word-break: break-all;" }, [
      h(
        "p",
        { style: "margin: 0 0 10px 0; line-height: 1.5;" },
        `${msg}`,
      ),
      h("div", { style: "text-align: right;" }, [
        h(
          ElButton,
          {
            size: "small",
            type: "primary",
            style: "color: #fff !important;",
            onClick: () => {
              navigator.clipboard
                .writeText(detail)
                .then(() => {
                  ElMessage.success("诊断信息已复制");
                })
                .catch(() => {
                  ElMessage.warning("复制失败，请手动截图");
                });
            },
          },
          () => "📋 复制诊断信息",
        ),
      ]),
    ]),
    type: "error",
    duration: 8000,
    showClose: true,
    position: "bottom-right",
  });
}

// 响应拦截器
instance.interceptors.response.use(
  (response) => {
    const res = response.data;
    const method = String(response.config?.method || "").toUpperCase();
    const url = String(response.config?.url || "");
    const traceId = res.traceId || response.headers?.["x-trace-id"];
    if (res.code !== 200) {
      safeConsole(
        "warn",
        sanitizeDiagnosticText(
          `[API] <<< ${method} ${url} | code=${res.code}${traceId ? ` | traceId=${traceId}` : ""} | msg=${res.message || "请求失败"}`,
        ),
      );
      if (isCanceledRequest(res)) {
        return Promise.reject(new axios.CanceledError(res.message || "canceled"));
      }
      const rawMessage = res.message || "请求失败";
      const isSafetyGuard = isSqlSafetyGuardMessage(rawMessage);
      if (!shouldSuppressErrorNotification(response.config)) {
        const friendly = isSafetyGuard ? getSqlSafetyFriendlyMessage(rawMessage) : rawMessage;
        showErrorNotification(
          isSafetyGuard ? "SQL 安全提示" : "请求失败",
          "",
          friendly,
          traceId,
          // 去重指纹不含 traceId：同一故障每次请求的 traceId 都不同，含它会导致每次都被当新错误
          normalizeForFingerprint(`biz|${res.code}|${url}|${friendly}`),
          isSafetyGuard ? rawMessage : undefined,
        );
      }
      return Promise.reject(new Error(res.message));
    }
    // 前端 API 响应日志（用于测试调试）
    const dataType = typeof res.data;
    let summary = "";
    if (res.data === null || res.data === undefined) {
      summary = "null";
    } else if (Array.isArray(res.data)) {
      summary = `array[${res.data.length}]`;
    } else if (dataType === "object") {
      summary = `object(${Object.keys(res.data).length} keys)`;
    } else if (dataType === "string") {
      summary = `string(${res.data.length})`;
    } else {
      summary = dataType;
    }
    safeConsole(
      "log",
      sanitizeDiagnosticText(
        `[API] <<< ${method} ${url} | code=200${traceId ? ` | traceId=${traceId}` : ""} | data=${summary}`,
      ),
    );
    return res.data;
  },
  (error) => {
    // 过滤主动取消的请求，不弹错误通知
    if (isCanceledRequest(error)) {
      safeConsole(
        "log",
        "[API] request canceled:",
        sanitizeDiagnosticText(String(error?.config?.url || "")),
      );
      return Promise.reject(error);
    }

    const data = error?.response?.data;
    const traceId = data?.traceId || error?.response?.headers?.["x-trace-id"];
    const raw =
      (typeof data === "object" && data && (data.message || data.error)) ||
      (typeof data === "string" && data) ||
      error?.message ||
      "网络错误";
    const text = String(raw || "");
    const status = error?.response?.status;
    const method = String(error?.config?.method || "").toUpperCase();
    const url = String(error?.config?.url || "");

    const isNetworkError =
      /ECONNREFUSED|connect\s+ECONNREFUSED|proxy error|http[- ]proxy/i.test(
        text,
      ) ||
      error.code === "ERR_NETWORK" ||
      /network error/i.test(text);

    const isSafetyGuard = isSqlSafetyGuardMessage(text);
    const msg = isSafetyGuard
      ? getSqlSafetyFriendlyMessage(text)
      : isNetworkError
      ? "后端服务不可用，请确认 magic-sql-ai-server 已启动（默认端口 18080）"
      : error.code === "ERR_NETWORK" || /network error/i.test(text)
        ? "网络连接失败，请检查网络或后端服务是否运行"
        : status === 500 && /Internal Server Error/i.test(text)
          ? "后端/代理内部错误，请先查看后端启动日志或确认代理端口是否正确"
          : text.length > 280
            ? `${text.slice(0, 280)}…`
            : text;

    const prefix = status ? `${method} ${url} ${status}: ` : "";
    safeConsole(
      "error",
      sanitizeDiagnosticText(
        `[API] <<< ${method} ${url} | error=${status || "NETWORK"}${traceId ? ` | traceId=${traceId}` : ""} | msg=${msg}`,
      ),
    );
    if (!shouldSuppressErrorNotification(error?.config)) {
      // 网络断开类错误全局只保留一个：指纹固定，不含 url/traceId，避免多个并发请求各弹一条
      const dedupeKey = isNetworkError
        ? "network-down"
        : normalizeForFingerprint(`http|${status}|${url}|${msg}`);
      showErrorNotification(
        isSafetyGuard ? "SQL 安全提示" : isNetworkError ? "服务连接失败" : "请求失败",
        isSafetyGuard ? "" : prefix,
        msg || "网络错误",
        traceId,
        dedupeKey,
        isSafetyGuard ? text : undefined,
      );
    }
    return Promise.reject(error);
  },
);

const request = {
  get<T = any>(url: string, config?: MagicAxiosRequestConfig) {
    return instance.get<any, T>(url, config);
  },
  post<T = any>(url: string, data?: any, config?: MagicAxiosRequestConfig) {
    return instance.post<any, T>(url, data, config);
  },
  put<T = any>(url: string, data?: any, config?: MagicAxiosRequestConfig) {
    return instance.put<any, T>(url, data, config);
  },
  delete<T = any>(url: string, config?: MagicAxiosRequestConfig) {
    return instance.delete<any, T>(url, config);
  },
};

export default request;
