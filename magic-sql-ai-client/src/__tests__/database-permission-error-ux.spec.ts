import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'

const dataSync = readFileSync(resolve(__dirname, '../components/workbench/DataSyncDialog.vue'), 'utf8')
const dataCompare = readFileSync(resolve(__dirname, '../components/workbench/DataCompareDialog.vue'), 'utf8')
const schemaCompare = readFileSync(resolve(__dirname, '../views/SchemaCompare.vue'), 'utf8')

describe('database permission error UX contracts', () => {
  it('DataSync surfaces partial metadata warnings and blocks script generation', () => {
    expect(dataSync).toContain('compareResult?.partial && compareResult.warnings?.length')
    expect(dataSync).toContain("dataSync.partialCompareWarning")
    expect(dataSync).toContain("dataSync.partialCompareBlocked")
    expect(dataSync).toContain("if (compareResult.value?.partial)")
    expect(dataSync).toContain('!postCompareResult.value.partial')
  })

  it('DataCompare does not silently clear permission failures', () => {
    expect(dataCompare).toContain('加载源表失败，可能缺少数据库读取权限')
    expect(dataCompare).toContain('加载目标数据库失败，可能缺少数据库读取权限')
    expect(dataCompare).toContain('加载目标 Schema 失败，可能缺少数据库读取权限')
    expect(dataCompare).not.toContain('catch { sourceTables.value = [] }')
    expect(dataCompare).not.toContain('catch {\n    if (generation === targetDatabaseLoadGeneration) targetDbOptions.value = []')
  })

  it('SchemaCompare identifies source and target permission failures', () => {
    expect(schemaCompare).toContain('加载源数据库失败，可能缺少数据库读取权限')
    expect(schemaCompare).toContain('加载源 Schema 失败，可能缺少数据库读取权限')
    expect(schemaCompare).toContain('加载目标数据库失败，可能缺少数据库读取权限')
    expect(schemaCompare).toContain('加载目标 Schema 失败，可能缺少数据库读取权限')
    expect(schemaCompare).not.toContain('catch { /* ignore */ }')
  })
})
