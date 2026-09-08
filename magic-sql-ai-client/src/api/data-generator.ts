import request from "../utils/request";

export interface ColumnRule {
  columnName: string;
  ruleType:
    | "RANDOM_NAME"
    | "RANDOM_EMAIL"
    | "RANDOM_PHONE"
    | "RANDOM_INT"
    | "RANDOM_DECIMAL"
    | "RANDOM_DATE"
    | "RANDOM_DATETIME"
    | "DICTIONARY"
    | "UUID"
    | "SEQUENCE"
    | "FIXED"
    | "SKIP"
    | "BOOLEAN";
  params?: Record<string, string>;
  nullable?: boolean | null;
}

export interface DataGeneratorDTO {
  dataSourceId: number;
  databaseName?: string;
  schemaName?: string;
  tableName: string;
  rowCount: number;
  nullPct: number;
  batchSize?: number;
  rules: ColumnRule[];
  errorStrategy?: "STOP_ON_ERROR" | "CONTINUE_ON_ERROR";
  maxErrorRows?: number;
}

export type DataGeneratorTaskStatus =
  | "PENDING"
  | "RUNNING"
  | "SUCCESS"
  | "PARTIAL_SUCCESS"
  | "FAILED"
  | "CANCELLED";

export interface DataGeneratorTask {
  taskId: string;
  status: DataGeneratorTaskStatus;
  tableName?: string;
  totalRows: number;
  insertedRows: number;
  failedRows?: number;
  skippedRows?: number;
  progress: number;
  message?: string;
  errorMessage?: string;
  errorSamples?: string[];
  createTime?: string;
  startTime?: string;
  finishTime?: string;
}

const DATA_GENERATOR_EXECUTE_TIMEOUT_MS = 30 * 60 * 1000;

export function inferRules(
  dataSourceId: number,
  tableName: string,
  databaseName?: string,
  schemaName?: string,
) {
  return request.get<ColumnRule[]>("/data-generator/infer-rules", {
    params: { dataSourceId, tableName, databaseName, schemaName },
  });
}

export function previewData(dto: DataGeneratorDTO) {
  return request.post<Record<string, unknown>[]>(
    "/data-generator/preview",
    dto,
  );
}

export function executeGenerate(dto: DataGeneratorDTO) {
  return request.post<number>("/data-generator/execute", dto, {
    timeout: DATA_GENERATOR_EXECUTE_TIMEOUT_MS,
  });
}

export function createGenerateTask(dto: DataGeneratorDTO) {
  return request.post<DataGeneratorTask>("/data-generator/tasks", dto);
}

export function listGenerateTasks() {
  return request.get<DataGeneratorTask[]>("/data-generator/tasks", {
    silentErrorNotification: true,
  });
}

export function getGenerateTask(taskId: string) {
  return request.get<DataGeneratorTask>(`/data-generator/tasks/${taskId}`);
}

export function cancelGenerateTask(taskId: string) {
  return request.post<DataGeneratorTask>(
    `/data-generator/tasks/${taskId}/cancel`,
  );
}

export function deleteGenerateTask(taskId: string) {
  return request.delete<void>(`/data-generator/tasks/${taskId}`);
}
