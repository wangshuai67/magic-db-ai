/**
 * 渲染进程全局错误上报。
 *
 * 为什么需要：生产版 devTools 已关闭，此前渲染层的未捕获异常、Promise
 * rejection 与 Vue 组件错误**没有任何去处**——用户看到白屏或功能失效，
 * 但没有任何记录能说明原因。这里把它们送到主进程写入 renderer.log，
 * 随「导出诊断包」一起回传。
 *
 * 上报失败必须静默：诊断通道自身不能成为新的错误源，更不能在错误处理
 * 路径上抛出二次异常掩盖原始错误。
 */
import type { App } from "vue";

interface ReportPayload {
  level?: "ERROR" | "WARN";
  source?: string;
  message: string;
  stack?: string;
  location?: string;
}

// 仓库现有约定是就地 cast window.electronAPI（见 utils/backendReady.ts），
// 没有集中的全局声明，这里保持一致。
interface DiagnosticApi {
  reportError?: (payload: ReportPayload) => void;
  exportDiagnosticBundle?: () => Promise<{
    success: boolean;
    canceled?: boolean;
    filePath?: string;
    entryCount?: number;
    bytes?: number;
    error?: string;
  }>;
}

function getApi(): DiagnosticApi | undefined {
  return (window as unknown as { electronAPI?: DiagnosticApi }).electronAPI;
}

function send(payload: ReportPayload): void {
  try {
    getApi()?.reportError?.(payload);
  } catch {
    // 诊断通道不可用（如浏览器环境）时静默降级
  }
}

/** 导出诊断包；非 Electron 环境返回 undefined 由调用方提示。 */
export function exportDiagnosticBundle() {
  return getApi()?.exportDiagnosticBundle?.();
}

function describe(value: unknown): { message: string; stack?: string } {
  if (value instanceof Error) {
    return { message: `${value.name}: ${value.message}`, stack: value.stack };
  }
  if (typeof value === "string") return { message: value };
  try {
    return { message: JSON.stringify(value) };
  } catch {
    return { message: String(value) };
  }
}

/** 安装 window 级错误钩子（未捕获异常 + 未处理的 Promise rejection）。 */
export function installGlobalErrorReporting(): void {
  window.addEventListener("error", (event) => {
    // 资源加载失败（img/script/link）没有 error 对象，但对定位白屏很关键：
    // 打包后 asset 路径错误就是这个形态。
    const target = event.target as HTMLElement | null;
    if (target && target !== (window as unknown as HTMLElement) && "src" in (target as never)) {
      const src = (target as unknown as { src?: string }).src;
      send({
        level: "ERROR",
        source: "resource",
        message: `资源加载失败: <${target.tagName?.toLowerCase()}> ${src ?? ""}`,
      });
      return;
    }

    const { message, stack } = describe(event.error ?? event.message);
    send({
      level: "ERROR",
      source: "uncaught",
      message,
      stack,
      location: event.filename ? `${event.filename}:${event.lineno}:${event.colno}` : undefined,
    });
  }, true);

  window.addEventListener("unhandledrejection", (event) => {
    const { message, stack } = describe(event.reason);
    send({ level: "ERROR", source: "unhandledrejection", message, stack });
  });
}

/** 安装 Vue 错误 / 警告处理器，保留组件栈——console-message 拿不到它。 */
export function installVueErrorReporting(app: App): void {
  const previousErrorHandler = app.config.errorHandler;
  app.config.errorHandler = (err, instance, info) => {
    const { message, stack } = describe(err);
    send({
      level: "ERROR",
      source: "vue",
      message: `${message} [${info}]`,
      stack,
      location: instance?.$options?.name ? `<${instance.$options.name}>` : undefined,
    });
    // 保留原有行为（如已有的上报/提示），不吞掉错误。
    if (previousErrorHandler) previousErrorHandler(err, instance, info);
    else console.error("[Vue error]", err, info);
  };

  const previousWarnHandler = app.config.warnHandler;
  app.config.warnHandler = (msg, instance, trace) => {
    send({ level: "WARN", source: "vue", message: msg, stack: trace });
    if (previousWarnHandler) previousWarnHandler(msg, instance, trace);
  };
}
