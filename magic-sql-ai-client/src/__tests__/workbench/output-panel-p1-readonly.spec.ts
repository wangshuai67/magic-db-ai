import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'

const root = resolve(__dirname, '../../..')
const outputPanel = readFileSync(resolve(root, 'src/components/workbench/OutputPanel.vue'), 'utf8')
const workbench = readFileSync(resolve(root, 'src/views/WorkbenchView.vue'), 'utf8')

describe('P1 方言结果网格只读防线', () => {
  it('OutputPanel 用服务端清单和静态回退统一裁剪编辑能力，新增按钮不再直接 emit', () => {
    expect(outputPanel).toContain("import { useDatabaseCapabilitiesStore } from '../../stores/databaseCapabilities'")
    expect(outputPanel).toContain('const isReadOnlyResultContext = computed(() => Boolean(')
    expect(outputPanel).toContain("tableDataEditSupported: databaseCapabilities.supports(props.dbType, 'tableDataEdit')")
    expect(outputPanel).toContain('if (isReadOnlyResultContext.value) return { editable: false')
    expect(outputPanel).toContain('@click="onInsertRow"')
    expect(outputPanel).not.toContain('@click="emit(\'insert-row\')"')
  })

  it('导入、提交、删除和程序化新增入口均有 editCapability 防御式校验', () => {
    for (const functionName of ['onInsertRow', 'confirmImport', 'onImportFileChange', 'commitChanges', 'onDeleteSelected']) {
      expect(outputPanel, functionName).toMatch(
        new RegExp(`function ${functionName}\\([^)]*\\)[^{]*\\{[\\s\\S]{0,260}if \\(!editCapability\\.value\\.editable\\)`)
      )
    }
  })

  it('结构网格、对象 DDL 和所有直接保存 handler 都受只读闭环保护', () => {
    expect(outputPanel.match(/:editable="!isReadonlyStructure"/g)).toHaveLength(3)
    expect(outputPanel).toContain('<MonacoSqlEditor v-model="dbObjectText" :read-only="isReadonlyDbObject"')
    expect(outputPanel).toContain(':disabled="isReadonlyDbObject || !dbObjectDirty"')

    for (const functionName of [
      'addIndex', 'deleteIndexes', 'onIndexCellValueChanged', 'saveIndexes',
      'addForeignKey', 'deleteForeignKeys', 'onFkCellValueChanged', 'saveForeignKeys',
      'addStructField', 'insertStructField', 'deleteStructFields', 'togglePrimaryKey',
      'moveStructRow', 'onStructCellValueChanged', 'saveStruct',
    ]) {
      const start = outputPanel.indexOf(`function ${functionName}`)
      expect(start, functionName).toBeGreaterThanOrEqual(0)
      expect(outputPanel.slice(start, start + 320), functionName).toContain('ensureStructureWritable()')
    }

    const ddlStart = outputPanel.indexOf('function saveDbObjectDdl')
    expect(ddlStart).toBeGreaterThanOrEqual(0)
    expect(outputPanel.slice(ddlStart, ddlStart + 260)).toContain('ensureDbObjectWritable()')
  })

  it('受限结果阻止 INSERT SQL 导出，但保留 CSV、JSON 等非 SQL 导出', () => {
    expect(outputPanel).toContain('const canExportInsertSql = computed(() => !isNoSqlDataResult.value && !isReadOnlyResultContext.value)')
    expect(outputPanel.match(/v-if="canExportInsertSql" command="insert_/g)).toHaveLength(3)
    for (const functionName of ['exportInsertSql', 'onExport']) {
      const start = outputPanel.indexOf(`function ${functionName}(`)
      expect(start, functionName).toBeGreaterThanOrEqual(0)
      expect(outputPanel.slice(start, start + 300), functionName).toContain('!canExportInsertSql.value')
    }
    for (const command of ['csv_loaded', 'json_loaded', 'xlsx_loaded', 'tsv_loaded', 'markdown_loaded', 'pdf_loaded']) {
      expect(outputPanel, command).toContain(`command="${command}"`)
    }
  })

  it('主工作台读取冻结结果上下文，所有父级写 handler 再做一次保护', () => {
    expect(workbench).toContain(':read-only="isCurrentResultReadOnly"')
    expect(workbench).toContain('const currentResultContext = computed(() => getWorkbenchResultContext(resultState.value')
    expect(workbench).toContain('currentResultContext.value.readOnly || isResultDbTypeReadOnly(currentResultContext.value.dbType)')
    expect(workbench).toContain("tableDataEditSupported: databaseCapabilities.supports(dbType, 'tableDataEdit')")
    for (const functionName of [
      'onDeleteResultRows', 'onInsertResultRow', 'onCommitChanges', 'onDuplicateResultRows',
      'onImportResult', 'onSaveTableStructure', 'onApplyDbObjectDdl',
    ]) {
      const start = workbench.indexOf(`function ${functionName}`)
      expect(start, functionName).toBeGreaterThanOrEqual(0)
      expect(workbench.slice(start, start + 340), functionName).toContain('ensureCurrentResultWritable()')
    }
    expect(workbench.match(/ensureCurrentResultWritable\(\)/g)?.length).toBeGreaterThanOrEqual(8)
  })
})
