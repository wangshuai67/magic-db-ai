import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { resolveResultEditCapability } from '../../utils/workbench/resultEditability'

const editableResult = {
  viewType: 'data' as const,
  dataKind: 'relational' as const,
  readOnly: false,
  tableName: 'users',
  resultColumns: ['id', 'name']
}

describe('结果集编辑资格', () => {
  it('无主键或显式虚拟键时禁用编辑', () => {
    expect(resolveResultEditCapability({
      ...editableResult,
      primaryKeyColumns: []
    })).toEqual({
      editable: false,
      reason: '当前结果缺少主键或虚拟键，无法唯一定位行'
    })
  })

  it('结果包含完整主键时保持可编辑', () => {
    expect(resolveResultEditCapability({
      ...editableResult,
      primaryKeyColumns: ['ID']
    })).toEqual({ editable: true, reason: '' })
  })

  it('查询结果未返回全部标识列时禁用编辑', () => {
    expect(resolveResultEditCapability({
      ...editableResult,
      primaryKeyColumns: ['id', 'tenant_id']
    })).toEqual({
      editable: false,
      reason: '当前结果未包含完整主键或虚拟键，无法唯一定位行'
    })
  })

  it('OutputPanel、DataTab 与 Workbench 共用资格规则，并在发布结果前解析标识列', () => {
    const root = resolve(__dirname, '../../..')
    const outputPanel = readFileSync(resolve(root, 'src/components/workbench/OutputPanel.vue'), 'utf8')
    const dataTab = readFileSync(resolve(root, 'src/components/workbench/tabs/DataTab.vue'), 'utf8')
    const workbench = readFileSync(resolve(root, 'src/views/WorkbenchView.vue'), 'utf8')

    expect(outputPanel).toContain("import { resolveResultEditCapability } from '../../utils/workbench/resultEditability'")
    expect(outputPanel).toContain('primaryKeyColumns: props.resultState.primaryKeyColumns')
    expect(outputPanel).toContain('resultColumns: props.resultState.columns.map(column => column.prop)')
    expect(outputPanel).toMatch(/:class="\{ 'is-active': editMode && editCapability\.editable \}"[\s\S]{0,240}:disabled="!editCapability\.editable"/)
    expect(dataTab.match(/editable: canEditResultRows\.value/g)).toHaveLength(2)
    expect(dataTab).toContain('if (!row || !colProp || !canEditResultRows.value)')

    const workbenchEditCapability = workbench.slice(
      workbench.indexOf('function currentResultEditCapability()'),
      workbench.indexOf('function onDeleteResultRows')
    )
    expect(workbenchEditCapability).toContain('return resolveResultEditCapability({')
    expect(workbenchEditCapability).toContain('primaryKeyColumns: resultState.value.primaryKeyColumns')
    expect(workbench).toMatch(/function canEditCurrentResultCell\(\) \{\r?\n  return currentResultEditCapability\(\)\.editable/)

    const identityLoader = workbench.slice(
      workbench.indexOf('async function loadResultIdentityInfo('),
      workbench.indexOf('/** 获取当前结果集的表名和主键')
    )
    expect(identityLoader).toContain('autoIncrement: column.autoIncrement')
    expect(identityLoader).toContain('primaryKeyColumns = virtualKey.columns')

    const queryResultBranch = workbench.slice(
      workbench.indexOf("if (String(res.sqlType || '').toUpperCase() === 'QUERY')"),
      workbench.indexOf("applyBrowserResult(tabId, {\n      breadcrumb: '执行完成'")
    )
    expect(queryResultBranch).toContain('await loadResultIdentityInfo(dataSourceId, databaseName, schemaName, tableName, cols)')
    expect(queryResultBranch).toContain('primaryKeyColumns: resultIdentity?.primaryKeyColumns')
    expect(queryResultBranch).toContain('columnMeta: resultIdentity?.columnMeta')
  })
})
