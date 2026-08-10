import { beforeEach, describe, expect, it, vi } from "vitest";

// P0-03 / P0-04：后台轮询类请求失败默认不弹全局通知。
// 验证轮询专用 API 在 silent=true 时下发 errorMode:'silent'，
// 不传或手动调用时不下发（保留手动可见反馈）。

const mocks = vi.hoisted(() => ({ get: vi.fn() }));

vi.mock("../../utils/request", () => ({
  default: {
    get: mocks.get,
    post: vi.fn(),
    put: vi.fn(),
    delete: vi.fn(),
  },
}));

import {
  getServerStatus,
  getProcessList,
  getSlowQueries,
  getVariables,
} from "../monitoring";
import { getDataExportTask, listDataExportTasks } from "../data-export";
import { getTransferProgress } from "../data-transfer";

function lastConfig() {
  return mocks.get.mock.calls.at(-1)?.[2] ?? mocks.get.mock.calls.at(-1)?.[1];
}

describe("轮询类请求的 silent 透传（P0-03/P0-04）", () => {
  beforeEach(() => {
    mocks.get.mockReset();
    mocks.get.mockResolvedValue({});
  });

  describe("监控 API（P0-04）", () => {
    it("silent:true 时下发 errorMode:'silent'", async () => {
      await getServerStatus(1, "db", { silent: true });
      expect(lastConfig()).toMatchObject({ errorMode: "silent" });
    });

    it("默认（手动刷新）不下发 errorMode", async () => {
      await getServerStatus(1, "db");
      expect(lastConfig()?.errorMode).toBeUndefined();
    });

    it("进程/慢查询/变量 silent 均生效", async () => {
      await getProcessList(1, { silent: true });
      expect(lastConfig()).toMatchObject({ errorMode: "silent" });
      await getSlowQueries(1, "db", 20, { silent: true });
      expect(lastConfig()).toMatchObject({ errorMode: "silent" });
      await getVariables(1, undefined, { silent: true });
      expect(lastConfig()).toMatchObject({ errorMode: "silent" });
    });
  });

  describe("导出任务 API（P0-03/P0-04）", () => {
    it("任务列表 API 支持 silent 透传", async () => {
      await listDataExportTasks({ page: 1 }, { silent: true });
      expect(lastConfig()).toMatchObject({ errorMode: "silent" });
    });

    it("进度轮询 getDataExportTask silent 生效", async () => {
      await getDataExportTask("t1", { silent: true });
      expect(lastConfig()).toMatchObject({ errorMode: "silent" });
    });
  });

  describe("数据传输进度 API（P0-03）", () => {
    it("getTransferProgress silent 生效", async () => {
      await getTransferProgress("t1", { silent: true });
      expect(lastConfig()).toMatchObject({ errorMode: "silent" });
    });

    it("getTransferProgress 默认不下发 errorMode", async () => {
      await getTransferProgress("t1");
      expect(lastConfig()?.errorMode).toBeUndefined();
    });
  });
});
