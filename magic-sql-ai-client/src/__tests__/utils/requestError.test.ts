import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// ── mocks ────────────────────────────────────────────────────────────────
// element-plus：拦截通知/消息调用，断言展示次数与内容
const mocks = vi.hoisted(() => ({
  notification: vi.fn(),
  msgSuccess: vi.fn(),
  msgWarning: vi.fn(),
  msgError: vi.fn(),
}));

vi.mock("element-plus", () => ({
  // ElNotification 以函数形式调用
  ElNotification: (opts: any) => mocks.notification(opts),
  ElMessage: {
    success: mocks.msgSuccess,
    warning: mocks.msgWarning,
    error: mocks.msgError,
  },
  // showErrorNotification 里用到 ElButton 作为 h() 的组件占位
  ElButton: "el-button",
}));

// 启动闸门：测试环境直接放行
vi.mock("../../utils/backendReady", () => ({
  ensureBackendReady: vi.fn(async () => {}),
}));

import request, {
  formatRequestBodyForLog,
  shouldSuppressRequestBody,
} from "../../utils/request";
import {
  buildDiagnosticInfo,
  sanitizeDiagnosticValue,
  sanitizeDiagnosticText,
  stringifyDiagnosticValue,
} from "../../utils/appError";

// 自定义 adapter：模拟后端返回，避免真实网络与新增依赖。
// resolve 分支走响应拦截器；reject 分支走错误拦截器。
function bizErrorAdapter(payload: {
  code: number;
  message: string;
  traceId?: string;
}) {
  return (config: any) =>
    Promise.resolve({
      data: { code: payload.code, message: payload.message, traceId: payload.traceId },
      status: 200,
      statusText: "OK",
      headers: {},
      config,
    });
}

function httpErrorAdapter(payload: {
  status: number;
  data?: any;
  code?: string;
}) {
  return (config: any) => {
    const err: any = new Error(
      typeof payload.data === "string" ? payload.data : payload.data?.message || "err",
    );
    err.config = config;
    err.code = payload.code;
    err.response = {
      status: payload.status,
      data: payload.data,
      headers: {},
      config,
    };
    return Promise.reject(err);
  };
}

// 提取"复制诊断信息"按钮 onClick 里写入剪贴板的内容
let clipboardText = "";

beforeEach(() => {
  mocks.notification.mockClear();
  mocks.msgSuccess.mockClear();
  mocks.msgWarning.mockClear();
  mocks.msgError.mockClear();
  clipboardText = "";
  // happy-dom 下 navigator.clipboard 只有 getter，需用 defineProperty 覆盖
  Object.defineProperty(navigator, "clipboard", {
    configurable: true,
    value: {
      writeText: vi.fn(async (t: string) => {
        clipboardText = t;
      }),
    },
  });
  // 等待去重窗口过期，隔离用例间的指纹缓存
  vi.useRealTimers();
});

afterEach(() => {
  vi.useRealTimers();
});

describe("request.ts 请求日志脱敏（C0）", () => {
  it("递归脱敏所有凭据键并保留 tlsSkipVerify", () => {
    const body = {
      tlsSkipVerify: true,
      password: "db-test-fixture",
      nested: {
        refreshToken: "refresh-test-fixture",
        clientCredential: "client-credential",
        api_key: "api-key",
        privateKeyPem: "private-key",
        backupPassphrase: "backup-passphrase",
        sessionCookie: "session-cookie",
        proxyAuthorization: "Basic abc123",
        cloudAccessKeyId: "access-key",
        cloudSecretKeyValue: "secret-key",
        ordinary: "visible",
      },
    };

    const serialized = stringifyDiagnosticValue(body);
    expect(serialized).not.toMatch(
      /db-test-fixture|refresh-test-fixture|client-credential|api-key|private-key|backup-passphrase|session-cookie|abc123|access-key|secret-key/,
    );
    expect(JSON.parse(serialized)).toMatchObject({
      tlsSkipVerify: true,
      password: "***",
      nested: {
        refreshToken: "***",
        clientCredential: "***",
        api_key: "***",
        privateKeyPem: "***",
        backupPassphrase: "***",
        sessionCookie: "***",
        proxyAuthorization: "***",
        cloudAccessKeyId: "***",
        cloudSecretKeyValue: "***",
        ordinary: "visible",
      },
    });
  });

  it("支持循环对象、getter、FormData 与二进制且从不抛出", () => {
    const circular: Record<string, unknown> = { visible: "ok" };
    circular.self = circular;
    Object.defineProperty(circular, "explosive", {
      enumerable: true,
      get() {
        throw new Error("getter must not run");
      },
    });
    const form = new FormData();
    form.append("password", "must-not-be-read");
    circular.form = form;
    circular.bytes = new Uint8Array([115, 101, 99, 114, 101, 116]);

    expect(() => sanitizeDiagnosticValue(circular)).not.toThrow();
    const serialized = stringifyDiagnosticValue(circular);
    expect(serialized).toContain('"self":"[Circular]"');
    expect(serialized).toContain('"explosive":"[Accessor]"');
    expect(serialized).toContain('"form":"[FormData]"');
    expect(serialized).toContain("Uint8Array 6 bytes");
    expect(serialized).not.toContain("must-not-be-read");
  });

  it.each([
    ["POST", "/datasource", true],
    ["PUT", "/datasource/42", true],
    ["PATCH", "http://localhost:18080/api/datasource/42?draft=true", true],
    ["POST", "/datasource/test", true],
    ["POST", "/datasource/42/test", true],
    ["POST", "/datasource/batch/test", true],
    ["POST", "/mongo/test-connection", true],
    ["POST", "/redis/test-connection", true],
    ["POST", "/kafka/test-connection", true],
    ["POST", "/legacy/testConnection", true],
    ["POST", "/legacy/test_connection", true],
    ["POST", "/connection-test", true],
    ["GET", "/datasource/42", false],
    ["POST", "/datasource/42/duplicate", false],
    ["POST", "/ai/provider-configs/42/test", false],
  ])("%s %s 请求体抑制=%s", (method, url, expected) => {
    expect(shouldSuppressRequestBody(method, url)).toBe(expected);
  });

  it("数据源写入与测试连接路由完全抑制请求体", () => {
    const secret = "test-fixture-log-body";
    const payload = { password: secret, host: "db.example" };
    for (const [method, url] of [
      ["POST", "/datasource"],
      ["PUT", "/datasource/1"],
      ["POST", "/datasource/test"],
      ["POST", "/mongo/test-connection"],
    ] as const) {
      const result = formatRequestBodyForLog(method, url, payload);
      expect(result).toBe('{"body":"***REDACTED***"}');
      expect(result).not.toContain(secret);
      expect(result).not.toContain("db.example");
    }
  });

  it("普通路由保留可诊断字段并递归脱敏", () => {
    const result = formatRequestBodyForLog("POST", "/query/run", {
      sql: "SELECT 1",
      nested: { password: "test-fixture-hidden", tlsSkipVerify: false },
    });
    expect(result).toContain("SELECT 1");
    expect(result).toContain('"password":"***"');
    expect(result).toContain('"tlsSkipVerify":false');
    expect(result).not.toContain("hidden");
  });

  it("文本与诊断复制使用同一扩展敏感键规则", () => {
    const technicalMessage = [
      "dbPassword=db-pass",
      "nestedToken=nested-token",
      "clientCredential=credential-value",
      "apiKey=api-value",
      "privateKey=private-value",
      "passphrase=phrase-value",
      "cookie=session-value",
      "authorization=auth-value",
      "accessKey=access-value",
      "secretKey=secret-value",
      "tlsSkipVerify=true",
    ].join(" ");
    const sanitized = sanitizeDiagnosticText(technicalMessage);
    const copied = buildDiagnosticInfo({
      errorCode: "UNKNOWN_ERROR",
      userMessage: "failed",
      severity: "error",
      retryable: true,
      technicalMessage,
      requestPath: "/failed?accessToken=query-secret",
      traceId: "trace-1",
      fingerprint: "failed",
    });

    for (const secret of [
      "db-pass",
      "nested-token",
      "credential-value",
      "api-value",
      "private-value",
      "phrase-value",
      "session-value",
      "auth-value",
      "access-value",
      "secret-value",
      "query-secret",
    ]) {
      expect(sanitized).not.toContain(secret);
      expect(copied).not.toContain(secret);
    }
    expect(sanitized).toContain("tlsSkipVerify=true");
    expect(copied).toContain("tlsSkipVerify=true");
  });

  it("实际请求遇到抛错 console 仍正常到达 adapter", async () => {
    const form = new FormData();
    form.append("password", "hidden");
    const originalLog = console.log;
    console.log = vi.fn(() => {
      throw new Error("console unavailable");
    }) as typeof console.log;
    try {
      const result = await request.post("/query/multipart", form, {
        adapter: (config: any) => Promise.resolve({
          data: { code: 200, data: "ok" },
          status: 200,
          statusText: "OK",
          headers: {},
          config,
        }),
      } as any);
      expect(result).toBe("ok");
    } finally {
      console.log = originalLog;
    }
  });
});

describe("request.ts 错误展示策略（P0-01）", () => {
  it("errorMode:'silent' 不弹任何全局通知", async () => {
    await request
      .get("/silent-a", {
        adapter: bizErrorAdapter({ code: 500, message: "boom", traceId: "t1" }),
        errorMode: "silent",
      } as any)
      .catch(() => {});
    expect(mocks.notification).not.toHaveBeenCalled();
  });

  it("兼容层 silentErrorNotification:true 仍然静默", async () => {
    await request
      .get("/silent-b", {
        adapter: bizErrorAdapter({ code: 500, message: "boom", traceId: "t2" }),
        silentErrorNotification: true,
      } as any)
      .catch(() => {});
    expect(mocks.notification).not.toHaveBeenCalled();
  });

  it("默认（notification）业务错误弹一次全局通知", async () => {
    await request
      .get("/biz-1", {
        adapter: bizErrorAdapter({ code: 500, message: "业务失败", traceId: "abc123" }),
      } as any)
      .catch(() => {});
    expect(mocks.notification).toHaveBeenCalledTimes(1);
  });

  it("通知主文案不包含完整 traceId", async () => {
    await request
      .get("/biz-2", {
        adapter: bizErrorAdapter({
          code: 500,
          message: "查询失败",
          traceId: "801980ce0a2c4687a1458664611688c9",
        }),
      } as any)
      .catch(() => {});
    const opts = mocks.notification.mock.calls.at(-1)?.[0];
    // 主文案（message vnode 树）不应出现 traceId 明文，也不应出现 "TraceId:" 前缀
    const serialized = JSON.stringify(opts?.message);
    expect(serialized).not.toContain("801980ce0a2c4687a1458664611688c9");
    expect(serialized).not.toMatch(/TraceId:/i);
  });

  it("复制诊断信息包含完整 traceId", async () => {
    await request
      .get("/biz-3", {
        adapter: bizErrorAdapter({
          code: 500,
          message: "查询失败",
          traceId: "801980ce0a2c4687a1458664611688c9",
        }),
      } as any)
      .catch(() => {});
    const opts = mocks.notification.mock.calls.at(-1)?.[0];
    // 遍历 vnode 树找到按钮的 onClick 并触发
    const btn = findButton(opts?.message);
    expect(btn).toBeTruthy();
    btn.props.onClick();
    await Promise.resolve();
    expect(clipboardText).toContain("801980ce0a2c4687a1458664611688c9");
  });

  it("5 秒内相同错误只展示一次（去重）", async () => {
    const adapter = bizErrorAdapter({ code: 500, message: "重复错误", traceId: "x1" });
    await request.get("/dup", { adapter } as any).catch(() => {});
    // 第二次相同 code+url+message，traceId 不同也应被去重
    const adapter2 = bizErrorAdapter({ code: 500, message: "重复错误", traceId: "x2-different" });
    await request.get("/dup", { adapter: adapter2 } as any).catch(() => {});
    expect(mocks.notification).toHaveBeenCalledTimes(1);
  });

  it("不同错误仍分别展示", async () => {
    await request
      .get("/diff-a", { adapter: bizErrorAdapter({ code: 500, message: "错误甲", traceId: "a" }) } as any)
      .catch(() => {});
    await request
      .get("/diff-b", { adapter: bizErrorAdapter({ code: 500, message: "错误乙", traceId: "b" }) } as any)
      .catch(() => {});
    expect(mocks.notification).toHaveBeenCalledTimes(2);
  });

  it("SQL 安全提示文案不回归（仍走友好文案，标题为 SQL 安全提示）", async () => {
    await request
      .post("/sql/execute/select", null, {
        adapter: bizErrorAdapter({
          code: 500,
          message: "[安全守卫] 检测到高危关键词 DROP",
          traceId: "safe1",
        }),
      } as any)
      .catch(() => {});
    const opts = mocks.notification.mock.calls.at(-1)?.[0];
    expect(opts?.title).toBe("SQL 安全提示");
    expect(opts?.type).toBe("error");
  });

  it("网络错误只保留一个全局通知", async () => {
    const netAdapter = httpErrorAdapter({ status: 0, code: "ERR_NETWORK", data: undefined });
    await request.get("/net-1", { adapter: netAdapter } as any).catch(() => {});
    await request.get("/net-2", { adapter: netAdapter } as any).catch(() => {});
    await request.get("/net-3", { adapter: netAdapter } as any).catch(() => {});
    expect(mocks.notification).toHaveBeenCalledTimes(1);
    const opts = mocks.notification.mock.calls.at(-1)?.[0];
    expect(opts?.title).toBe("服务连接失败");
  });

  it("HTTP 业务错误可被规范化并展示", async () => {
    await request
      .get("/http-500", {
        adapter: httpErrorAdapter({
          status: 500,
          data: { message: "内部处理失败", traceId: "h500" },
        }),
      } as any)
      .catch(() => {});
    expect(mocks.notification).toHaveBeenCalledTimes(1);
  });
});

// 递归在 h() vnode 树里找带 onClick 的按钮节点
function findButton(node: any): any {
  if (!node) return null;
  if (Array.isArray(node)) {
    for (const c of node) {
      const found = findButton(c);
      if (found) return found;
    }
    return null;
  }
  if (node.props?.onClick) return node;
  // vnode 的 children 可能在 children 字段
  const children = node.children;
  if (children) return findButton(children);
  return null;
}
