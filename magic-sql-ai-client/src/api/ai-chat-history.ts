import request from "../utils/request";

export interface AiChatHistoryQuery {
  scene?: string;
  keyword?: string;
  startTime?: string;
  endTime?: string;
  pageNum?: number;
  pageSize?: number;
}

export interface AiChatHistory {
  id: number;
  userId: number;
  sessionId: string;
  scene: string;
  question: string;
  answer: string;
  contextSnapshot: string;
  modelProvider: string;
  tokenUsage: string;
  status: string;
  errorMsg: string;
  durationMs: number;
  clientIp: string;
  createTime: string;
}

export function queryAiChatHistory(params: AiChatHistoryQuery) {
  return request.post<{ list: AiChatHistory[]; total: number }>("/ai-chat-history/query", params);
}

export function countAiChatHistory(params: AiChatHistoryQuery) {
  return request.post<number>("/ai-chat-history/count", params);
}

export function deleteAiChatHistory(ids: number[]) {
  return request.post<void>("/ai-chat-history/delete", ids);
}
