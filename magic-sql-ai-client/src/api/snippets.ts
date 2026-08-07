import request from '../utils/request'

export interface SqlSnippet {
  id?: number
  title: string
  content: string
  category: string
  tags?: string
  dataSourceId?: number
  sortOrder?: number
  createTime?: string
  updateTime?: string
}

export function getSnippets(category?: string, keyword?: string) {
  return request.get<SqlSnippet[]>('/snippets', { params: { category, keyword } })
}

export function getSnippetCategories() {
  return request.get<string[]>('/snippets/categories')
}

export function createSnippet(snippet: SqlSnippet) {
  return request.post<SqlSnippet>('/snippets', snippet)
}

export function updateSnippet(id: number, snippet: SqlSnippet) {
  return request.put<SqlSnippet>(`/snippets/${id}`, snippet)
}

export function deleteSnippet(id: number) {
  return request.delete(`/snippets/${id}`)
}
