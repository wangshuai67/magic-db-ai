import request from "../utils/request";
import type { AiContextSnapshot } from "../types/ai-context";
import { SseFrameDecoder, parseEnvelope } from "../lib/ai/aiEvents";
import type {
  AiAgentCancelResult,
  AiAgentEventEnvelope,
  AiAgentRunRequest,
} from "../lib/ai/aiAgentTypes";

function getApiBaseUrl(): string {
  const envBase = (import.meta as any).env?.VITE_API_BASE_URL;
  if (envBase) return String(envBase).replace(/\/$/, "");

  if (typeof window !== "undefined") {
    const params = new URLSearchParams(window.location.search);
    const port = params.get("backendPort");
    if (port) return `http://localhost:${port}/api`;
    if (window.location.protocol === "file:") return "http://localhost:18080/api";
  }

  return "/api";
}

function getApiUrl(path: string): string {
  const normalizedPath = path.startsWith("/") ? path : `/${path}`;
  return `${getApiBaseUrl()}${normalizedPath}`;
}

export interface AiSqlGenerateParams {
  dataSourceId: number;
  databaseName?: string;
  description: string;
  schemaContext?: string;
  modelProvider?: string;
  temperature?: number;
  dbType?: string;
}

export interface SqlSafetyCheck {
  safe: boolean;
  riskLevel: "LOW" | "MEDIUM" | "HIGH";
  reason: string;
  readOnly: boolean;
}

export interface AiSqlResult {
  sql: string;
  explanation: string;
  rawResponse: string;
  safetyCheck?: SqlSafetyCheck;
  tokenUsage?: TokenUsage;
}

export interface TokenUsage {
  promptTokens?: number;
  completionTokens?: number;
  totalTokens?: number;
}

export function generateSql(params: AiSqlGenerateParams, signal?: AbortSignal) {
  return request.post<AiSqlResult>("/ai/generate-sql", params, { signal } as any);
}

export function explainSql(sql: string, modelProvider?: string, signal?: AbortSignal, schemaContext?: string) {
  return request.post<string>("/ai/explain-sql", { sql, modelProvider, schemaContext }, { signal } as any);
}

export interface AiFixParams {
  sql: string;
  errorMessage: string;
  dbType?: string;
  modelProvider?: string;
  /** 表结构上下文（schema + 元数据），帮助 AI 精确修复 SQL */
  schemaContext?: string;
}

export interface AiFixResult {
  originalSql: string;
  fixedSql: string;
  reason: string;
  rawResponse: string;
}

// AI 修复始终是"辅助能力"，失败不应比主业务错误更抢眼：统一 errorMode:'silent'，
// 由调用方（工作台内联区 / 抽屉内联提示）承接失败反馈，不弹右下角全局通知。
export function fixSql(params: AiFixParams, signal?: AbortSignal) {
  return request.post<AiFixResult>("/ai/fix-sql", params, {
    signal,
    errorMode: "silent",
  } as any);
}

export interface ColumnStats {
  name: string;
  dataType?: string;
  min?: unknown;
  max?: unknown;
  avg?: number;
  nullCount?: number;
  distinctCount?: number;
  topValues?: Record<string, unknown>[];
}

export interface AnalyzeResultParams {
  sql: string;
  dbType?: string;
  rowCount: number;
  columns: ColumnStats[];
}

export interface AnalyzeResult {
  overview: string;
  findings: string;
  anomalies: string;
  visualizationSuggestions: string;
  rawResponse: string;
}

export function analyzeResult(params: AnalyzeResultParams, signal?: AbortSignal) {
  return request.post<AnalyzeResult>("/ai/analyze-result", params, { signal } as any);
}

export interface AskDataResult {
  answer: string;
  rawResponse: string;
  usedTables: string[];
  usedColumns: string[];
  rowCount: number;
  sampleRowCount: number;
  sampleRange: string;
  elapsedMs: number;
  confidence: string;
  followUps: string[];
  chartSuggestion: string;
}

export function askDataWithSnapshot(snapshot: AiContextSnapshot, signal?: AbortSignal) {
  return request.post<AskDataResult>("/ai/ask-data", snapshot, { signal } as any);
}

export interface OptimizeSqlParams {
  sql: string;
  dbType?: string;
  explainPlan?: string;
  modelProvider?: string;
  /** 表结构上下文（schema + 元数据），帮助 AI 精确优化 SQL */
  schemaContext?: string;
}

export interface OptimizeSqlResult {
  originalSql: string;
  optimizedSql: string;
  indexSuggestions: string;
  explanation: string;
  rawResponse: string;
}

export function optimizeSql(params: OptimizeSqlParams, signal?: AbortSignal) {
  return request.post<OptimizeSqlResult>("/ai/optimize-sql", params, { signal } as any);
}

export interface DesignTableParams {
  description: string;
  dbType?: string;
  modelProvider?: string;
}

export interface DesignTableColumn {
  name: string;
  type: string;
  nullable: boolean;
  primaryKey: boolean;
  defaultValue: string;
  comment: string;
}

export interface DesignTableEntry {
  tableName: string;
  ddl: string;
  columns: DesignTableColumn[];
}

export interface DesignTableResult {
  ddl: string;
  tableName: string;
  explanation: string;
  /** 后端从 DDL 解析的结构化列定义（首表），供前端数据字典表格直接消费。 */
  columns?: DesignTableColumn[];
  /** 后端解析出的所有表（支持一次设计多张表）。 */
  tables?: DesignTableEntry[];
  rawResponse: string;
}

export function designTable(params: DesignTableParams, signal?: AbortSignal) {
  return request.post<DesignTableResult>("/ai/design-table", params, { signal } as any);
}

export interface ColumnInfo {
  name: string;
  dataType?: string;
  comment?: string;
  nullable?: boolean;
}

export interface InferGeneratorRulesParams {
  tableName: string;
  dbType?: string;
  columns: ColumnInfo[];
}

export interface GeneratorRule {
  columnName: string;
  ruleType: string;
  params: string;
  reason: string;
}

export interface InferGeneratorRulesResult {
  rules: GeneratorRule[];
  rawResponse: string;
}

export function inferGeneratorRules(params: InferGeneratorRulesParams) {
  return request.post<InferGeneratorRulesResult>(
    "/ai/infer-generator-rules",
    params,
  );
}

/* ========= Rewrite SQL ========= */

export type RewriteType =
  | "JOIN_TO_SUBQUERY"
  | "SUBQUERY_TO_JOIN"
  | "ADD_PAGINATION"
  | "ADD_WHERE"
  | "FORMAT"
  | "SIMPLIFY"
  | "CUSTOM";

export interface RewriteSqlParams {
  sql: string;
  rewriteType: RewriteType;
  customPrompt?: string;
  dbType?: string;
  modelProvider?: string;
  /** 表结构上下文（schema + 元数据），帮助 AI 精确改写 SQL */
  schemaContext?: string;
}

export interface RewriteSqlResult {
  originalSql: string;
  rewrittenSql: string;
  explanation: string;
  rewriteType: string;
  rawResponse: string;
}

export function rewriteSql(params: RewriteSqlParams, signal?: AbortSignal) {
  return request.post<RewriteSqlResult>("/ai/rewrite-sql", params, { signal } as any);
}

/* ========= 内联补全 (Monaco) ========= */

export interface InlineCompleteParams {
  sqlPrefix: string;
  sqlSuffix?: string;
  dbType?: string;
  dataSourceId?: number;
  databaseName?: string;
  schemaContext?: string;
  modelProvider?: string;
}

export interface InlineCompleteResult {
  /** 补全文本（可能为空字符串，表示无建议）。 */
  completion: string;
  modelProvider?: string;
}

/**
 * 请求 Monaco 内联补全。
 *
 * 调用方应自带 AbortController（短超时由 useAiInlineCompletion 控制），
 * 这里只暴露底层 axios 请求 + signal 透传。
 */
export function inlineComplete(params: InlineCompleteParams, signal?: AbortSignal) {
  return request.post<InlineCompleteResult>("/ai/inline-complete", params, {
    signal,
    silentErrorNotification: true
  } as any);
}

/* ========= 022 生成下一步 SQL ========= */

export interface GenerateNextQueryParams {
  executedSql: string;
  intent: string;
  dbType?: string;
  columns?: Record<string, unknown>[];
  rowCount?: number;
  modelProvider?: string;
}

export interface GenerateNextQueryCandidate {
  sql: string;
  explanation: string;
}

export interface GenerateNextQueryResult {
  candidates: GenerateNextQueryCandidate[];
  rawResponse: string;
}

export function generateNextQuery(params: GenerateNextQueryParams) {
  return request.post<GenerateNextQueryResult>("/ai/generate-next-query", params);
}

/* ========= 040 风险解释 ========= */

export interface RiskCheckSqlParams {
  sql: string;
  dbType?: string;
  modelProvider?: string;
  safetyRiskLevel?: string;
  schemaContext?: string;
}

export interface RiskCheckSqlResult {
  riskLevel?: string;
  reasons?: string[];
  preview?: string;
  recommendations?: string[];
  rawResponse: string;
}

export function riskCheckSql(params: RiskCheckSqlParams, signal?: AbortSignal) {
  return request.post<RiskCheckSqlResult>("/ai/risk-check-sql", params, { signal } as any);
}

/* ========= 041 执行计划 AI 解读 ========= */

export interface ExplainPlanParams {
  sql: string;
  explainPlan: string;
  dbType?: string;
  schemaContext?: string;
  modelProvider?: string;
}

export interface ExplainPlanResult {
  bottlenecks?: string[];
  joinCost?: string;
  indexSuggestions?: string[];
  rewriteSuggestions?: string[];
  rawResponse: string;
}

export function explainPlanAi(params: ExplainPlanParams) {
  return request.post<ExplainPlanResult>("/ai/explain-plan", params);
}

/* ========= 042 索引建议 ========= */

export interface GenerateIndexParams {
  sql: string;
  explainPlan?: string;
  dbType?: string;
  schemaContext?: string;
  modelProvider?: string;
}

export interface IndexSuggestion {
  ddl: string;
  applicableSql: string;
  expectedBenefit: string;
  writeCost: string;
}

export interface GenerateIndexResult {
  suggestions?: IndexSuggestion[];
  rawResponse: string;
}

export function generateIndex(params: GenerateIndexParams) {
  return request.post<GenerateIndexResult>("/ai/generate-index", params);
}

/* ========= 旧版供应商列表（兼容） ========= */

export interface AiProviderConfig {
  defaultProvider: string;
  providers: string[];
}

export function getProviders() {
  return request.get<AiProviderConfig>("/ai/providers");
}

/* ========= AI 供应商配置管理 ========= */

export interface AiProviderConfigItem {
  id: number;
  providerKey: string;
  providerName: string;
  providerType: string;
  baseUrl: string;
  completionsPath?: string;
  model: string;
  hasApiKey: boolean;
  temperature?: number;
  maxTokens?: number;
  timeoutSeconds?: number;
  isDefault: boolean;
  isBuiltin: boolean;
  enabled: boolean;
  region?: string;
  sortOrder?: number;
}

export interface AiProviderConfigSaveDTO {
  id?: number;
  providerKey: string;
  providerName: string;
  providerType: string;
  baseUrl: string;
  completionsPath?: string;
  model: string;
  apiKey?: string;
  temperature?: number;
  maxTokens?: number;
  timeoutSeconds?: number;
  isDefault?: boolean;
  enabled?: boolean;
  region?: string;
  sortOrder?: number;
}

export function listAiProviders() {
  return request.get<AiProviderConfigItem[]>("/ai/provider-configs/all");
}

export function saveAiProvider(dto: AiProviderConfigSaveDTO) {
  return request.post<void>("/ai/provider-configs", dto);
}

export function deleteAiProvider(id: number) {
  return request.delete<void>(`/ai/provider-configs/${id}`);
}

export function setDefaultAiProvider(id: number) {
  return request.post<void>(`/ai/provider-configs/${id}/default`);
}

export function testAiProvider(id: number) {
  return request.post<string>(`/ai/provider-configs/${id}/test`);
}

export interface ProviderTemplate {
  id: number;
  providerKey: string;
  providerName: string;
  region: string;
}

export function getProviderTemplates() {
  return request.get<ProviderTemplate[]>("/ai/provider-configs/templates");
}

/* ========= 供应商模型列表与预设目录 ========= */

/** 拉取模型列表的入参。传 id 用已保存配置（Key 服务端解密），不传 id 则用请求里的字段直接探测 */
export interface ProviderModelsQuery {
  id?: number;
  providerKey?: string;
  providerType?: string;
  baseUrl?: string;
  completionsPath?: string;
  apiKey?: string;
}

export interface ProviderModelsResult {
  providerKey: string;
  models: string[];
  /** remote = 供应商实时返回；fallback = 内置候选 */
  source: "remote" | "fallback";
  message?: string;
}

/** 内置供应商预设，用于新建表单预填与模型候选兜底 */
export interface AiProviderPreset {
  providerKey: string;
  providerName: string;
  providerType: string;
  baseUrl: string;
  completionsPath: string;
  defaultModel: string;
  fallbackModels: string[];
  supportsModelListing: boolean;
  apiKeyRequired: boolean;
  region?: string;
  sortOrder?: number;
}

export function fetchProviderModels(query: ProviderModelsQuery) {
  return request.post<ProviderModelsResult>("/ai/provider-configs/models", query);
}

export function getProviderPresets() {
  return request.get<AiProviderPreset[]>("/ai/provider-configs/presets");
}

/* ========= AI Metrics ========= */

export interface AiCallRecord {
  function: string;
  provider: string;
  dbType: string;
  startTime: number;
  elapsedMs: number;
  success: boolean;
  errorType: string;
  errorMessage: string;
}

export interface AiCallMetrics {
  totalCalls: number;
  successCalls: number;
  failedCalls: number;
  avgLatencyMs: number;
  p95LatencyMs: number;
  p99LatencyMs: number;
  errorTypeDistribution: Record<string, number>;
  functionDistribution: Record<string, number>;
  providerDistribution: Record<string, number>;
  recentRecords: AiCallRecord[];
}

export function getAiMetrics() {
  return request.get<AiCallMetrics>("/ai/metrics");
}

export function resetAiMetrics() {
  return request.post<void>("/ai/metrics/reset");
}

/* ========= SSE Streaming ========= */

export interface StreamCallbacks<TComplete = AiSqlResult> {
  onToken: (token: string) => void;
  onComplete?: (result: TComplete) => void;
  onDone?: () => void;
  onError: (error: string) => void;
}

function parseSSEStream(
  response: Response,
  callbacks: StreamCallbacks<any>,
  ctrl: AbortController,
): void {
  const reader = response.body!.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  let currentEvent = "";
  let aborted = false;
  let finished = false;
  let lastActivityTime = Date.now();

  // 添加超时检测（30秒无数据则认为连接异常）
  const timeoutChecker = setInterval(() => {
    if (!finished && !aborted && Date.now() - lastActivityTime > 30000) {
      console.warn('[SSE] Stream timeout - no data for 30s');
      clearInterval(timeoutChecker);
      releaseReader();
      if (!finished) {
        callbacks.onError('AI 响应超时，请重试');
      }
    }
  }, 5000);

  function releaseReader() {
    if (!aborted) {
      aborted = true;
      clearInterval(timeoutChecker);
      try {
        reader.cancel().catch(() => {});
      } catch {
        /* ignore */
      }
    }
  }

  ctrl.signal.addEventListener("abort", () => {
    releaseReader();
  });

  function processLines() {
    reader
      .read()
      .then(({ done, value }) => {
        lastActivityTime = Date.now(); // 更新活动时间

        if (done || aborted) {
          console.log('[SSE] Stream done, buffer tail:', buffer.substring(0, 100));
          clearInterval(timeoutChecker);
          const tail = buffer.trim();
          let tailHandled = false;
          if (tail) {
            try {
              const payload = JSON.parse(tail);
              if (payload && payload.code !== undefined && payload.code !== 200) {
                callbacks.onError(payload.message || payload.error || "AI 请求失败");
                tailHandled = true;
              } else if (payload?.sql || payload?.rawResponse) {
                callbacks.onComplete?.(payload);
                tailHandled = true;
              }
            } catch {
              console.warn('[SSE] Failed to parse tail as JSON:', tail.substring(0, 100));
              /* ignore non-JSON tail */
            }
          }
          if (!aborted && !finished && !tailHandled) {
            console.log('[SSE] Calling onDone');
            callbacks.onDone?.();
          }
          releaseReader();
          return;
        }
        buffer += decoder.decode(value, { stream: true });
        const lines = buffer.split("\n");
        buffer = lines.pop()!;

        for (const line of lines) {
          if (aborted) break;
          if (line === "" || line === "\r") {
            // SSE 规范：空行是事件分隔符，事件结束后才重置 currentEvent。
            // 不能按网络 chunk 重置——chunk 可能切在 event: 与 data: 两行之间，
            // 那样 data 行到达时 currentEvent 已丢，token 被吞（实时丢字符的根因）。
            currentEvent = "";
            continue;
          }
          if (line.startsWith("event:")) {
            currentEvent = line.slice(6).trim();
          } else if (line.startsWith("data:")) {
            // SSE 规范：去掉 "data:" 前缀及其后的单个可选协议空格。
            // token 事件的内容由后端 JSON 编码（单行字符串字面量），
            // 这里 JSON.parse 精确还原换行与空格，不再做任何启发式猜测。
            let data = line.slice(5);
            if (data.startsWith(" ")) data = data.slice(1);

            if (currentEvent === "token") {
              let tokenText: string;
              try {
                // 后端发送的是 JSON 编码的字符串（如 "\",\\n  `email`\""）
                tokenText = JSON.parse(data);
              } catch {
                // 兼容旧后端：未编码时直接使用原始数据
                tokenText = data;
              }
              if (tokenText) callbacks.onToken(tokenText);
            } else if (!data) {
              continue;
            } else if (currentEvent === "complete") {
              try {
                console.log('[SSE] Complete event, data:', data.substring(0, 200));
                callbacks.onComplete?.(JSON.parse(data));
              } catch (e) {
                console.error('[SSE] Failed to parse complete event:', e);
                callbacks.onDone?.();
              }
              finished = true;
              clearInterval(timeoutChecker);
            } else if (currentEvent === "done") {
              console.log('[SSE] Done event');
              callbacks.onDone?.();
              finished = true;
              clearInterval(timeoutChecker);
            } else if (currentEvent === "error") {
              console.error('[SSE] Error event:', data);
              callbacks.onError(data);
              finished = true;
              clearInterval(timeoutChecker);
              releaseReader();
              return;
            }
          }
        }
        if (!aborted) {
          processLines();
        }
      })
      .catch((e) => {
        clearInterval(timeoutChecker);
        console.error('[SSE] Read error:', e);
        if (!aborted && !finished) {
          callbacks.onError(e.message || "Stream read error");
        }
      });
  }
  processLines();
}

export function generateSqlStream(
  params: AiSqlGenerateParams,
  callbacks: StreamCallbacks,
): AbortController {
  const ctrl = new AbortController();
  fetch(getApiUrl("/ai/generate-sql/stream"), {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(params),
    signal: ctrl.signal,
  })
    .then(async (res) => {
      if (!res.ok) {
        const text = await res.text().catch(() => "");
        let msg = text || `HTTP ${res.status}`;
        try {
          const json = JSON.parse(text);
          if (json.message) msg = json.message;
          else if (json.error) msg = json.error;
        } catch {}
        callbacks.onError(msg);
        return;
      }
      parseSSEStream(res, callbacks, ctrl);
    })
    .catch((e) => {
      if (e.name !== "AbortError") callbacks.onError(e.message || "请求失败");
    });
  return ctrl;
}

export function explainSqlStream(
  sql: string,
  modelProvider: string | undefined,
  callbacks: StreamCallbacks,
  schemaContext?: string,
): AbortController {
  const ctrl = new AbortController();
  fetch(getApiUrl("/ai/explain-sql/stream"), {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ sql, modelProvider, schemaContext }),
    signal: ctrl.signal,
  })
    .then(async (res) => {
      if (!res.ok) {
        const text = await res.text().catch(() => "");
        let msg = text || `HTTP ${res.status}`;
        try {
          const json = JSON.parse(text);
          if (json.message) msg = json.message;
          else if (json.error) msg = json.error;
        } catch {}
        callbacks.onError(msg);
        return;
      }
      parseSSEStream(res, callbacks, ctrl);
    })
    .catch((e) => {
      if (e.name !== "AbortError") callbacks.onError(e.message || "请求失败");
    });
  return ctrl;
}

export function designTableStream(
  params: DesignTableParams,
  callbacks: StreamCallbacks<DesignTableResult>,
): AbortController {
  const ctrl = new AbortController();
  fetch(getApiUrl("/ai/design-table/stream"), {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(params),
    signal: ctrl.signal,
  })
    .then(async (res) => {
      if (!res.ok) {
        const text = await res.text().catch(() => "");
        let msg = text || `HTTP ${res.status}`;
        try {
          const json = JSON.parse(text);
          if (json.message) msg = json.message;
          else if (json.error) msg = json.error;
        } catch {}
        callbacks.onError(msg);
        return;
      }
      parseSSEStream(res, callbacks, ctrl);
    })
    .catch((e) => {
      if (e.name !== "AbortError") callbacks.onError(e.message || "请求失败");
    });
  return ctrl;
}

/* ========= 统一上下文快照接口 ========= */

/**
 * 基于统一的 AI 上下文快照执行 AI 任务。
 * 后端根据快照中的字段自动路由到对应的 AI 任务。
 */
export function executeWithSnapshot(snapshot: AiContextSnapshot, signal?: AbortSignal) {
  return request.post<unknown>("/ai/execute", snapshot, { signal } as any);
}

/* ========= Agent Runtime（阶段 D） ========= */

export interface AgentRunStreamCallbacks {
  /** 每个已解析的事件信封。解析失败的脏帧不会回调。 */
  onEvent: (envelope: AiAgentEventEnvelope) => void;
  /** JSON 损坏但 SSE id 合法时回调，让 reducer 越过该 eventId。 */
  onInvalidEvent?: (eventId: number) => void;
  /** 网络层 / HTTP 层错误。业务错误走 run.failed 事件，不走这里。 */
  onError: (message: string) => void;
  /** 流关闭（正常或异常）。用于兜底判断"流断了但没有终止事件"。 */
  onClose?: () => void;
}

/**
 * 发起一次 Agent run，返回 AbortController。
 *
 * 注意：abort() 只断开本地 HTTP 连接，不会让后端停止推理。真正的停止必须调
 * `cancelAgentRun(runId)`，否则后端会继续跑完并占用 provider 配额。
 */
export function agentRunStream(
  req: AiAgentRunRequest,
  callbacks: AgentRunStreamCallbacks,
): AbortController {
  const ctrl = new AbortController();
  fetch(getApiUrl("/ai/agent/runs"), {
    method: "POST",
    headers: { "Content-Type": "application/json", Accept: "text/event-stream" },
    body: JSON.stringify(req),
    signal: ctrl.signal,
  })
    .then(async (res) => {
      if (!res.ok || !res.body) {
        const text = await res.text().catch(() => "");
        let msg = text || `HTTP ${res.status}`;
        try {
          const json = JSON.parse(text);
          if (json.message) msg = json.message;
          else if (json.error) msg = json.error;
        } catch {}
        callbacks.onError(msg);
        callbacks.onClose?.();
        return;
      }
      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      const frames = new SseFrameDecoder();
      let closed = false;

      const close = () => {
        if (closed) return;
        closed = true;
        try {
          reader.cancel().catch(() => {});
        } catch {
          /* ignore */
        }
        callbacks.onClose?.();
      };

      ctrl.signal.addEventListener("abort", close);
      // fetch 可能在 abort 后才 resolve；此时 addEventListener 不会补发已发生的 abort。
      if (ctrl.signal.aborted) {
        close();
        return;
      }

      const emit = (chunk: string, final = false) => {
        const list = final ? frames.flush() : frames.push(chunk);
        for (const frame of list) {
          const envelope = parseEnvelope(frame);
          if (envelope) callbacks.onEvent(envelope);
          else if (frame.id !== undefined) callbacks.onInvalidEvent?.(frame.id);
        }
      };

      const pump = (): void => {
        reader
          .read()
          .then(({ done, value }) => {
            if (closed) return;
            if (done) {
              emit(decoder.decode(), true);
              close();
              return;
            }
            emit(decoder.decode(value, { stream: true }));
            pump();
          })
          .catch((e: Error) => {
            if (closed) return;
            if (e.name !== "AbortError") callbacks.onError(e.message || "连接中断");
            close();
          });
      };
      pump();
    })
    .catch((e) => {
      if (e.name !== "AbortError") callbacks.onError(e.message || "请求失败");
      callbacks.onClose?.();
    });
  return ctrl;
}

/**
 * 请求后端取消 run。契约固定为 DELETE /api/ai/agent/runs/{runId}；
 * status = CANCELLING 表示已受理，NOT_RUNNING 表示已结束。
 */
export function cancelAgentRun(runId: string) {
  return request.delete<AiAgentCancelResult>(`/ai/agent/runs/${encodeURIComponent(runId)}`);
}

export interface AiAgentCapabilities {
  maxTurns?: number;
  minTurns?: number;
  tools?: Array<{ name: string; description?: string; readOnly?: boolean }>;
  events?: string[];
  errorCodes?: string[];
}

export function getAgentCapabilities() {
  return request.get<AiAgentCapabilities>("/ai/agent/capabilities");
}
