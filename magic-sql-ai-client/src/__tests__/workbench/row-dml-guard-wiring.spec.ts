import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'

const root = resolve(__dirname, '../../..')
const read = (path: string) => readFileSync(resolve(root, path), 'utf8')

describe('结果行 DML 防御接线', () => {
  it('DataTab 和 Workbench 克隆行共用大小写不敏感主键清理', () => {
    for (const path of [
      'src/components/workbench/tabs/DataTab.vue',
      'src/views/WorkbenchView.vue',
    ]) {
      const source = read(path)
      expect(source, path).toContain('clearPrimaryKeyValues(clone, pkCols)')
      expect(source, path).not.toMatch(/for \(const pk of pkCols\)[\s\S]{0,100}pk in clone/)
    }
  })

  it('删除、提交和复制 UPDATE 在主键解析失败时显示错误并停止', () => {
    const dataTab = read('src/components/workbench/tabs/DataTab.vue')
    const workbench = read('src/views/WorkbenchView.vue')

    for (const [source, functions] of [
      [dataTab, ['runCtxMenu', 'onDeleteRows', 'onCommitChanges']],
      [workbench, ['onDeleteResultRows', 'onCommitChanges', 'runCtx']],
    ] as const) {
      for (const functionName of functions) {
        const start = source.indexOf(`function ${functionName}`)
        expect(start, functionName).toBeGreaterThanOrEqual(0)
        expect(source.slice(start, start + 6500), functionName)
          .toContain("ElMessage.error(error instanceof Error ? error.message : '无法生成安全的行级 SQL')")
      }
    }
  })
})
