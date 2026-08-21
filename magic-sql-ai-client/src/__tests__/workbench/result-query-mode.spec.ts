import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'

const root = resolve(__dirname, '../../..')
const read = (relativePath: string) => readFileSync(resolve(root, relativePath), 'utf8')
const outputPanel = read('src/components/workbench/OutputPanel.vue')
const workbench = read('src/views/WorkbenchView.vue')

describe('结果筛选与排序双模式', () => {
  it('服务端分页使用紧凑下拉选择当前页搜索或数据库筛选', () => {
    expect(outputPanel).toContain('data-testid="result-query-mode-trigger"')
    expect(outputPanel).toContain('data-testid="result-query-mode-current-page"')
    expect(outputPanel).toContain('data-testid="result-query-mode-database"')
    expect(outputPanel).toContain('<el-icon class="result-query-mode-icon"><Search /></el-icon>')
    expect(outputPanel).toMatch(/class="wb-icon-btn result-query-mode"[\s\S]*?data-testid="result-query-mode-trigger"[\s\S]*?<\/el-button>/)
    expect(outputPanel).not.toMatch(/class="wb-icon-btn result-query-mode"[\s\S]*?data-testid="result-query-mode-trigger"[\s\S]*?dropdown-arrow[\s\S]*?<\/el-button>/)
    expect(outputPanel).toContain('<span>当前页搜索</span>')
    expect(outputPanel).toContain('<span>数据库筛选</span>')
    expect(outputPanel).toContain('@command="onResultQueryModeCommand"')
    expect(outputPanel).toContain("emit('update:queryMode', mode)")
    expect(outputPanel).toContain('v-if="queryMode === \'current-page\'"')
    expect(outputPanel).toContain('placeholder="搜索当前页已加载数据"')
  })

  it('数据库模式使用结构化规则，不从 AG Grid 筛选模型拼 SQL', () => {
    expect(outputPanel).toContain(':data-testid="`result-database-operator-${item.value}`"')
    expect(outputPanel).toContain("emit('apply-database-query', { filters, sorts:")
    expect(workbench).toContain('filters: filters.map(({ id: _id, ...rule }) => rule)')
    expect(workbench).toContain('sorts,')
    expect(workbench).toContain('await queryResultPage(request, token.abortController.signal)')
    expect(workbench).not.toMatch(/queryResultPage\([\s\S]{0,300}(getFilterModel|activeColumnFilters)/)
  })

  it('进入数据库模式时清掉隐藏的本地筛选和排序', () => {
    expect(outputPanel).toContain("watch(queryMode, (mode, previousMode) => {")
    expect(outputPanel).toContain("if (mode !== 'database' || previousMode === 'database') return")
    expect(outputPanel).toContain('gridRef.value?.clearFilters?.()')
    expect(outputPanel).toContain("emit('sort-change', { prop: null, order: null })")
  })

  it('应用数据库规则重置到第 1 页并丢弃旧总数', () => {
    expect(workbench).toMatch(/async function applyDatabaseResultQuery[\s\S]*?resultPage\.value = 1[\s\S]*?fetchDatabaseResultPage/)
    expect(workbench).toContain('totalRows: previousTotalKeepable ? resultState.value.totalRows : pageTotal.totalRows')
    expect(workbench).toContain('if (!previousTotalKeepable) discardCountTotal()')
  })

  it('数据库规则在翻页时继续生效，已知精确总数不重复统计', () => {
    expect(workbench).toContain("if (!opts.clearDatabase && resultQueryMode.value === 'database')")
    expect(workbench).toContain('resultDatabaseFilters.value,')
    expect(workbench).toContain('resultDatabaseSorts.value,')
    expect(workbench).toContain("prevState === 'exact' || prevState === 'estimated' || prevState === 'calculating'")
  })

  it('清空数据库规则重新执行 baseSql 并恢复当前页上下文', () => {
    expect(workbench).toContain('fetchResultPage(1, resultPageSize.value, { clearDatabase: true })')
    expect(workbench).toMatch(/mode: 'current-page',\s+baseSql,/)
    expect(workbench).toMatch(/filters: \[\],\s+sorts: \[\],/)
    expect(workbench).toContain('paginationSql: baseSql')
  })

  it('SQL 预览明确标注占位符且不由前端插入值', () => {
    expect(outputPanel).toContain('SQL 预览（? 为绑定参数）')
    expect(outputPanel).toContain('<pre>{{ queryPreviewSql }}</pre>')
    expect(workbench).toContain('previewSql: response.previewSql')
    expect(workbench).not.toMatch(/previewSql\s*:\s*[^\n]*(rule\.value|rawValue)/)
  })

  it('不支持的复杂 SQL 显式降级，不静默改成本地筛选', () => {
    expect(workbench).toContain('if (!response.supported)')
    expect(workbench).toContain('supported: false')
    expect(workbench).toContain('reason: response.reason')
    expect(outputPanel).toContain('v-if="queryCapabilityReason"')
  })

  it('数据库总数可手动触发、替换旧请求并独立取消', () => {
    expect(workbench).toContain("startDatabaseResultCount(request, resultDatabaseFilters.value, resultDatabaseSorts.value, { manual: true })")
    expect(workbench).toContain('if (!opts.manual && !ui.autoCalculateTotalRows) return')
    expect(workbench).toContain('if (databaseCountToken) {')
    expect(workbench).toContain('previousToken.abortController.abort()')
    expect(workbench).toContain('void cancelSqlExecution(token.executionId)')
  })
})
