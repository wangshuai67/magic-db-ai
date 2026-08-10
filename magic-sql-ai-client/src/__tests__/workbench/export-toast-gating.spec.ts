import { describe, it, expect } from 'vitest'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { dirname, resolve } from 'node:path'

// 源码级回归锁：针对 Codex 复核发现的两个导出提示反模式。
// 这两个组件内部的 saveBlob/downloadText/downloadBlob 是私有函数（未导出），
// 全量挂载巨型 SFC 只为复验"取消不提示成功/不双重提示"成本高且脆，
// 故用源码断言精确锁住修复点：修复前会失败，修复后通过。
const here = dirname(fileURLToPath(import.meta.url))
const root = resolve(here, '../../..')
const read = (rel: string) => readFileSync(resolve(root, rel), 'utf8')

// 去掉行注释与块注释，避免注释里出现的 onSaved/ElMessage.success 造成误判。
function stripComments(src: string): string {
  return src
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .split('\n')
    .map(line => line.replace(/\/\/.*$/, ''))
    .join('\n')
}

const FILES = [
  'src/components/workbench/OutputPanel.vue',
  'src/views/ConnectionsView.vue',
  'src/utils/resultExport.ts'
]

describe('导出提示回归锁（Codex P2）', () => {
  it('导出保存底层 helper 不再自带 onSaved 成功提示（防双重提示）', () => {
    for (const f of FILES) {
      const code = stripComments(read(f))
      expect(code, `${f} 仍存在 onSaved 成功提示`).not.toMatch(/onSaved\s*:/)
    }
  })

  it('await downloadText/downloadBlob 之后的成功提示必须被 if (saved) 门控（防取消误报）', () => {
    for (const f of FILES) {
      const code = stripComments(read(f))
      const lines = code.split('\n')
      lines.forEach((line, i) => {
        // 命中一条"未用 const saved = 承接返回值"的 await download... 调用
        const isBareAwaitDownload = /\bawait\s+download(Text|Blob)\s*\(/.test(line) && !/\bconst\s+saved\s*=/.test(line)
        if (!isBareAwaitDownload) return
        // 其后紧邻的非空行不得是无条件 ElMessage.success（应改为 if (saved) 承接后再提示）
        const next = lines.slice(i + 1).find(l => l.trim().length > 0) || ''
        expect(next.trim(), `${f} 第 ${i + 1} 行 await download 后紧跟无条件成功提示`).not.toMatch(/^ElMessage\.success/)
      })
    }
  })
})
