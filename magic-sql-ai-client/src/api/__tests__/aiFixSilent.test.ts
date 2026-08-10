import { beforeEach, describe, expect, it, vi } from "vitest";

// P0-02：AI 修复失败不得比主业务错误更抢眼。
// fixSql 作为"辅助能力"必须以 errorMode:'silent' 发起，
// 由调用方（工作台内联区 / 抽屉内联提示）承接失败，绝不弹右下角全局通知。

const mocks = vi.hoisted(() => ({
  post: vi.fn(),
}));

vi.mock("../../utils/request", () => ({
  default: {
    post: mocks.post,
    get: vi.fn(),
    put: vi.fn(),
    delete: vi.fn(),
  },
}));

import { fixSql } from "../ai";

describe("fixSql 静默错误策略（P0-02）", () => {
  beforeEach(() => {
    mocks.post.mockReset();
    mocks.post.mockResolvedValue({ originalSql: "", fixedSql: "", reason: "", rawResponse: "" });
  });

  it("以 errorMode:'silent' 调用 /ai/fix-sql", async () => {
    await fixSql({ sql: "SELECT 1", errorMessage: "boom" });
    expect(mocks.post).toHaveBeenCalledTimes(1);
    const [url, , config] = mocks.post.mock.calls[0];
    expect(url).toBe("/ai/fix-sql");
    expect(config).toMatchObject({ errorMode: "silent" });
  });

  it("透传 AbortSignal 且保持静默", async () => {
    const controller = new AbortController();
    await fixSql({ sql: "SELECT 1", errorMessage: "boom" }, controller.signal);
    const [, , config] = mocks.post.mock.calls[0];
    expect(config.errorMode).toBe("silent");
    expect(config.signal).toBe(controller.signal);
  });
});
