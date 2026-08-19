/**
 * P1-01：统一前端错误模型 AppError 与错误码目录。
 *
 * 目标（文档 §4.1 / §9 P1-01）：
 * - 所有 API 错误先规范化为稳定错误码，再决定如何展示；
 * - 错误码稳定、不用中文文案做业务判断；
 * - 技术信息与用户信息分离，未识别错误统一降级为安全文案；
 * - 复制诊断信息必须脱敏（密码/token/连接串口令）。
 */

export type Severity = "info" | "warning" | "error" | "fatal";

/** 稳定错误码。新增码只能追加，不可复用/改语义。 */
export type ErrorCode =
  | "NETWORK_UNAVAILABLE"
  | "SERVICE_UNAVAILABLE"
  | "DATABASE_CONNECTION_FAILED"
  | "SQL_EXECUTION_FAILED"
  | "SQL_SAFETY_BLOCKED"
  | "AI_PROVIDER_NOT_CONFIGURED"
  | "AI_REQUEST_FAILED"
  | "OPERATION_TIMEOUT"
  | "PERMISSION_DENIED"
  | "VALIDATION_FAILED"
  | "FEATURE_NOT_SUPPORTED"
  | "REQUEST_CANCELED"
  | "UNKNOWN_ERROR";

export interface AppError {
  errorCode: ErrorCode;
  /** 允许直接展示给用户 */
  userMessage: string;
  severity: Severity;
  retryable: boolean;
  suggestedAction?: string;
  /** 仅日志 / 复制诊断使用，已脱敏 */
  technicalMessage?: string;
  traceId?: string;
  httpStatus?: number;
  requestPath?: string;
  /** 短时间去重指纹（不含 traceId） */
  fingerprint: string;
}

interface CatalogEntry {
  userMessage: string;
  severity: Severity;
  retryable: boolean;
  suggestedAction?: string;
}

/** 错误码 → 用户文案目录。文案可调整，不影响业务判断。 */
export const ERROR_CATALOG: Record<ErrorCode, CatalogEntry> = {
  NETWORK_UNAVAILABLE: {
    userMessage: "后端服务不可用，请确认服务已启动或检查网络。",
    severity: "fatal",
    retryable: true,
    suggestedAction: "检查后端服务与网络后重试。",
  },
  SERVICE_UNAVAILABLE: {
    userMessage: "服务暂时不可用，请稍后重试。",
    severity: "error",
    retryable: true,
    suggestedAction: "稍后重试；若持续失败请复制诊断信息反馈。",
  },
  DATABASE_CONNECTION_FAILED: {
    userMessage: "无法连接到数据库，请检查连接配置和网络。",
    severity: "error",
    retryable: true,
    suggestedAction: "检查数据源连接配置与网络。",
  },
  SQL_EXECUTION_FAILED: {
    userMessage: "SQL 执行失败，请检查语句或对象是否存在。",
    severity: "error",
    retryable: false,
    suggestedAction: "检查 SQL 语法、表名与当前数据库后重试。",
  },
  SQL_SAFETY_BLOCKED: {
    userMessage: "SQL 安全守卫已拦截此操作。",
    severity: "warning",
    retryable: false,
    suggestedAction: "确认风险后在设置中调整安全策略。",
  },
  AI_PROVIDER_NOT_CONFIGURED: {
    userMessage: "AI 能力暂不可用，尚未配置模型。",
    severity: "warning",
    retryable: false,
    suggestedAction: "在「AI 设置」中配置模型后重试。",
  },
  AI_REQUEST_FAILED: {
    userMessage: "AI 请求失败，请稍后重试。",
    severity: "warning",
    retryable: true,
    suggestedAction: "稍后重试；主业务不受影响。",
  },
  OPERATION_TIMEOUT: {
    userMessage: "操作超时，请缩小数据范围或稍后重试。",
    severity: "error",
    retryable: true,
    suggestedAction: "缩小数据范围或稍后重试。",
  },
  PERMISSION_DENIED: {
    userMessage: "没有权限执行该操作。",
    severity: "error",
    retryable: false,
    suggestedAction: "确认账号权限或联系管理员。",
  },
  VALIDATION_FAILED: {
    userMessage: "请求参数有误，请检查后重试。",
    severity: "warning",
    retryable: false,
  },
  FEATURE_NOT_SUPPORTED: {
    userMessage: "当前数据库或环境暂不支持该能力。",
    severity: "warning",
    retryable: false,
  },
  REQUEST_CANCELED: {
    userMessage: "操作已取消。",
    severity: "info",
    retryable: false,
  },
  UNKNOWN_ERROR: {
    userMessage: "操作未能完成，请稍后重试。",
    severity: "error",
    retryable: true,
    suggestedAction: "稍后重试；若持续失败请复制诊断信息反馈。",
  },
};

export function getUserErrorMessage(code: ErrorCode): string {
  return (ERROR_CATALOG[code] ?? ERROR_CATALOG.UNKNOWN_ERROR).userMessage;
}

/**
 * 诊断文本脱敏（P0-06 review / 文档 §13.2）：
 * 复制诊断信息不得出现密码、token、API Key、连接串口令、Cookie。
 * 只脱敏敏感"值"，保留字段名与非敏感上下文（如主机名）以便定位。
 */
/** 单次脱敏输入上限，防止超长文本上的正则回溯卡住 UI 线程。 */
const MAX_REDACT_CHARS = 20000;
const MAX_SANITIZE_DEPTH = 12;
const MAX_SANITIZE_ITEMS = 200;
const REDACTED_VALUE = "***";

/**
 * 对象字段名采用归一化后的子串匹配，覆盖 camelCase、snake_case 与 kebab-case。
 * `tlsSkipVerify` 等非凭据开关不含这些片段，因此会原样保留用于诊断。
 */
const SENSITIVE_NORMALIZED_KEY_PARTS = [
  "password",
  "passwd",
  "pwd",
  "token",
  "secret",
  "credential",
  "apikey",
  "privatekey",
  "passphrase",
  "cookie",
  "authorization",
  "accesskey",
  "secretkey",
] as const;

const SENSITIVE_TEXT_KEY_FRAGMENT =
  "password|passwd|pwd|token|secret|credential|api[_-]?key|private[_-]?key|passphrase|cookie|authorization|access[_-]?key|secret[_-]?key";
const SENSITIVE_TEXT_KEY =
  `(?:[A-Za-z0-9_.-]*(?:${SENSITIVE_TEXT_KEY_FRAGMENT})[A-Za-z0-9_.-]*|auth|set-cookie|session[_-]?id|oauthpvtkey)`;

export function isSensitiveDiagnosticKey(key: PropertyKey): boolean {
  const normalized = String(key).replace(/[^a-z0-9]/gi, "").toLowerCase();
  return normalized === "oauthpvtkey" ||
    SENSITIVE_NORMALIZED_KEY_PARTS.some((part) => normalized.includes(part));
}

/**
 * 递归复制并脱敏诊断值。不会修改原对象，也不会读取敏感字段的 getter。
 * 循环引用、访问器、FormData 与二进制内容只记录安全占位符。
 */
export function sanitizeDiagnosticValue(value: unknown): unknown {
  const seen = new WeakSet<object>();

  const visit = (current: unknown, key: PropertyKey | undefined, depth: number): unknown => {
    if (key !== undefined && isSensitiveDiagnosticKey(key)) return REDACTED_VALUE;
    if (current === null || typeof current === "number" || typeof current === "boolean") {
      return current;
    }
    if (typeof current === "string") return sanitizeDiagnosticText(current);
    if (typeof current === "bigint") return current.toString();
    if (typeof current === "undefined") return "[undefined]";
    if (typeof current === "symbol") return `[Symbol ${current.description || ""}]`;
    if (typeof current === "function") return `[Function ${current.name || "anonymous"}]`;
    if (typeof current !== "object") return String(current);
    if (depth >= MAX_SANITIZE_DEPTH) return "[MaxDepth]";

    try {
      if (typeof FormData !== "undefined" && current instanceof FormData) {
        return "[FormData]";
      }
      if (typeof Blob !== "undefined" && current instanceof Blob) {
        const fileName = typeof File !== "undefined" && current instanceof File
          ? ` name=${JSON.stringify(current.name)}`
          : "";
        return `[${typeof File !== "undefined" && current instanceof File ? "File" : "Blob"}${fileName} type=${current.type || "unknown"} size=${current.size}]`;
      }
      if (typeof ArrayBuffer !== "undefined" && current instanceof ArrayBuffer) {
        return `[ArrayBuffer ${current.byteLength} bytes]`;
      }
      if (typeof ArrayBuffer !== "undefined" && ArrayBuffer.isView(current)) {
        return `[${current.constructor?.name || "TypedArray"} ${current.byteLength} bytes]`;
      }
      if (current instanceof Date) {
        return Number.isNaN(current.getTime()) ? "Invalid Date" : current.toISOString();
      }
      if (typeof URLSearchParams !== "undefined" && current instanceof URLSearchParams) {
        const result: Record<string, unknown> = {};
        let count = 0;
        for (const [entryKey, entryValue] of current.entries()) {
          if (count++ >= MAX_SANITIZE_ITEMS) {
            result["…"] = "[Truncated]";
            break;
          }
          const safeValue = visit(entryValue, entryKey, depth + 1);
          const existing = result[entryKey];
          result[entryKey] = existing === undefined
            ? safeValue
            : Array.isArray(existing)
              ? [...existing, safeValue]
              : [existing, safeValue];
        }
        return result;
      }

      if (seen.has(current)) return "[Circular]";
      seen.add(current);

      if (current instanceof Error) {
        return {
          name: current.name,
          message: sanitizeDiagnosticText(current.message),
          stack: current.stack ? sanitizeDiagnosticText(current.stack) : undefined,
        };
      }
      if (current instanceof Map) {
        const entries: unknown[] = [];
        let count = 0;
        for (const [entryKey, entryValue] of current.entries()) {
          if (count++ >= MAX_SANITIZE_ITEMS) {
            entries.push("[Truncated]");
            break;
          }
          const keyText = typeof entryKey === "string" ? entryKey : undefined;
          entries.push([
            visit(entryKey, undefined, depth + 1),
            visit(entryValue, keyText, depth + 1),
          ]);
        }
        return { "[Map]": entries };
      }
      if (current instanceof Set) {
        const entries: unknown[] = [];
        let count = 0;
        for (const entryValue of current.values()) {
          if (count++ >= MAX_SANITIZE_ITEMS) {
            entries.push("[Truncated]");
            break;
          }
          entries.push(visit(entryValue, undefined, depth + 1));
        }
        return { "[Set]": entries };
      }
      if (Array.isArray(current)) {
        const result: unknown[] = [];
        const length = Math.min(current.length, MAX_SANITIZE_ITEMS);
        for (let index = 0; index < length; index += 1) {
          const descriptor = Object.getOwnPropertyDescriptor(current, String(index));
          result.push(
            descriptor && "value" in descriptor
              ? visit(descriptor.value, String(index), depth + 1)
              : "[Accessor]",
          );
        }
        if (current.length > length) result.push("[Truncated]");
        return result;
      }

      const result: Record<string, unknown> = {};
      const keys = Object.keys(current).slice(0, MAX_SANITIZE_ITEMS);
      for (const entryKey of keys) {
        if (isSensitiveDiagnosticKey(entryKey)) {
          result[entryKey] = REDACTED_VALUE;
          continue;
        }
        try {
          const descriptor = Object.getOwnPropertyDescriptor(current, entryKey);
          result[entryKey] = descriptor && "value" in descriptor
            ? visit(descriptor.value, entryKey, depth + 1)
            : "[Accessor]";
        } catch {
          result[entryKey] = "[Unreadable]";
        }
      }
      if (Object.keys(current).length > keys.length) result["…"] = "[Truncated]";
      return result;
    } catch {
      return "[Unserializable]";
    }
  };

  try {
    return visit(value, undefined, 0);
  } catch {
    return "[Unserializable]";
  }
}

/** 安全序列化供请求日志与复制诊断共用；任何输入都不会向调用方抛错。 */
export function stringifyDiagnosticValue(value: unknown): string {
  try {
    const serialized = JSON.stringify(sanitizeDiagnosticValue(value));
    return serialized === undefined ? "" : serialized;
  } catch {
    return JSON.stringify("[Unserializable]");
  }
}

export function sanitizeDiagnosticText(text: string): string {
  if (!text) return text;
  let out = String(text);
  if (out.length > MAX_REDACT_CHARS) {
    out = `${out.slice(0, MAX_REDACT_CHARS)}…(截断，原长 ${out.length})`;
  }

  // 顺序有讲究：Bearer / Basic 必须在 key=value 之前，否则
  // `Authorization: Bearer <jwt>` 会先被 key 规则命中，只替掉 "Bearer" 一词，
  // 真正的 token 原样泄漏。
  // 1) Bearer / Basic token
  out = out.replace(/\b(Bearer|Basic)\s+[A-Za-z0-9._\-+/=]+/gi, "$1 ***");

  // 2) 连接串口令：scheme://user:PASSWORD@host → scheme://user:***@host
  //    scheme 必须有长度上界：用 * 时正则会从每个位置贪婪扫到串尾再回退，
  //    在长文本上退化成 O(n²)（5 万字符实测 3.5 秒）。
  out = out.replace(
    /\b([a-z][a-z0-9+.-]{0,15}:\/\/[^\s:/@]+:)([^\s@]+)(@)/gi,
    "$1***$3",
  );

  // 3) 先处理完整的 JSON 引号值，避免带空格的密钥值只脱敏一部分。
  out = out.replace(
    new RegExp(`("${SENSITIVE_TEXT_KEY}"\\s*[:=]\\s*)"(?:\\\\.|[^"\\\\])*"`, "gi"),
    '$1"***"',
  );
  out = out.replace(
    new RegExp(`('${SENSITIVE_TEXT_KEY}'\\s*[:=]\\s*)'(?:\\\\.|[^'\\\\])*'`, "gi"),
    "$1'***'",
  );

  // 4) key=value / key:value（值可能是 a=b 链，如 Cookie=JSESSIONID=x）。
  out = out.replace(
    new RegExp(`\\b(${SENSITIVE_TEXT_KEY})\\b("?\\s*[:=]\\s*)("?)([^\\s",;}]+(?:=[^\\s",;}]+)*)`, "gi"),
    (_m, key, sep, quote) => `${key}${sep}${quote}${REDACTED_VALUE}`,
  );

  // 5) 裸 AI Key（sk-...），无字段名可依附时规则 4 抓不到
  out = out.replace(/\bsk-[A-Za-z0-9_-]{16,}/g, "sk-***");

  return out;
}

interface RawErrorInput {
  status?: number;
  bizCode?: number;
  message?: string;
  traceId?: string;
  requestPath?: string;
  isNetwork?: boolean;
  isCanceled?: boolean;
}

/** 依据原始信息推断稳定错误码（仅归类，不把中文文案当业务判断依据）。 */
export function classifyError(input: RawErrorInput): ErrorCode {
  if (input.isCanceled) return "REQUEST_CANCELED";
  if (input.isNetwork) return "NETWORK_UNAVAILABLE";
  const raw = input.message || "";
  const msg = raw.toLowerCase();
  if (/\[安全守卫\]|安全守卫|检测到高危关键词|只读模式|写入语句默认禁止/.test(raw)) {
    return "SQL_SAFETY_BLOCKED";
  }
  if (/未配置\s*ai|api key|apikey|provider.*not.*config|未配置.*模型|未配置 ai 提供商/i.test(raw)) {
    return "AI_PROVIDER_NOT_CONFIGURED";
  }
  if (/communications link failure|connection refused|connect timed out|无法连接到数据库/i.test(msg)) {
    return "DATABASE_CONNECTION_FAILED";
  }
  if (/timeout|timed out|超时/i.test(msg)) return "OPERATION_TIMEOUT";
  if (input.status === 401 || input.status === 403 || /permission|forbidden|无权限|没有.*权限/i.test(msg)) {
    return "PERMISSION_DENIED";
  }
  if (input.status === 400 || input.bizCode === 400) return "VALIDATION_FAILED";
  if (input.status === 500 || (input.bizCode != null && input.bizCode >= 500)) return "SERVICE_UNAVAILABLE";
  return "UNKNOWN_ERROR";
}

/**
 * 规范化原始错误为 AppError。指纹不含 traceId（同一故障每次请求 traceId 不同）。
 */
export function normalizeApiError(input: RawErrorInput): AppError {
  const errorCode = classifyError(input);
  const meta = ERROR_CATALOG[errorCode];
  const technicalMessage = input.message ? sanitizeDiagnosticText(input.message) : undefined;
  const fingerprint = errorCode === "NETWORK_UNAVAILABLE"
    ? "network-down"
    : [errorCode, input.bizCode ?? input.status ?? "", input.requestPath ?? ""]
        .join("|")
        .toLowerCase();
  return {
    errorCode,
    userMessage: meta.userMessage,
    severity: meta.severity,
    retryable: meta.retryable,
    suggestedAction: meta.suggestedAction,
    technicalMessage,
    traceId: input.traceId,
    httpStatus: input.status,
    requestPath: input.requestPath,
    fingerprint,
  };
}

/** 构建可复制的诊断信息（已脱敏，含完整 traceId 供研发定位）。 */
export function buildDiagnosticInfo(err: AppError): string {
  const parts = [
    `错误码: ${err.errorCode}`,
    err.technicalMessage ? `技术信息: ${sanitizeDiagnosticText(err.technicalMessage)}` : null,
    err.requestPath ? `请求: ${sanitizeDiagnosticText(err.requestPath)}` : null,
    err.httpStatus ? `状态: ${err.httpStatus}` : null,
    err.traceId ? `问题编号(TraceId): ${sanitizeDiagnosticText(err.traceId)}` : null,
    `时间: ${new Date().toLocaleString()}`,
    typeof navigator !== "undefined" ? `用户代理: ${navigator.userAgent}` : null,
  ].filter(Boolean);
  return parts.join("\n");
}
