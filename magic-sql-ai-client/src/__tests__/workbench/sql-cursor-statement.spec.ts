import { describe, expect, it, vi } from 'vitest'
import type * as monaco from 'monaco-editor'
import {
  disposeMonacoEditor,
  extractStatementAtCursor,
  registerMonacoShortcuts
} from '../../utils/workbench/queryTab'

/**
 * 行列 → 偏移的真实换算。extractStatementAtCursor 是拿 model.getOffsetAt(pos)
 * 去和分号切出来的区间比的，所以这里不能把 `|` 的下标直接回填当答案 ——
 * 那样跨行语句的定位就成了测试自己喂进去的结论，等于没测。
 */
function offsetOf(text: string, pos: { lineNumber: number; column: number }): number {
  const lines = text.split('\n')
  let offset = 0
  for (let i = 0; i < pos.lineNumber - 1; i++) offset += lines[i].length + 1
  return offset + (pos.column - 1)
}

/** 用 `|` 标出光标位置，构造最小 Monaco 替身。 */
function editorAt(textWithCursor: string): monaco.editor.IStandaloneCodeEditor {
  const cursorIndex = textWithCursor.indexOf('|')
  if (cursorIndex < 0) throw new Error('测试文本里必须用 | 标出光标位置')
  const text = textWithCursor.slice(0, cursorIndex) + textWithCursor.slice(cursorIndex + 1)
  const before = text.slice(0, cursorIndex).split('\n')
  const position = {
    lineNumber: before.length,
    column: before[before.length - 1].length + 1
  }
  return {
    getModel: () => ({
      getValue: () => text,
      getOffsetAt: (p: { lineNumber: number; column: number }) => offsetOf(text, p)
    }),
    getPosition: () => position
  } as unknown as monaco.editor.IStandaloneCodeEditor
}

const at = (textWithCursor: string) => extractStatementAtCursor(editorAt(textWithCursor))

describe('光标所在语句提取（单条运行）', () => {
  it('单条语句：光标在任意位置都取整条', () => {
    expect(at('|SELECT * FROM users;')).toBe('SELECT * FROM users;')
    expect(at('SELECT * FROM |users;')).toBe('SELECT * FROM users;')
    expect(at('SELECT * FROM users;|')).toBe('SELECT * FROM users;')
  })

  it('多条同行：按光标落点区分', () => {
    const script = 'SELECT 1; SELECT 2; SELECT 3;'
    expect(at('SELECT |1; SELECT 2; SELECT 3;')).toBe('SELECT 1;')
    expect(at('SELECT 1; SELECT |2; SELECT 3;')).toBe('SELECT 2;')
    expect(at('SELECT 1; SELECT 2; SELECT |3;')).toBe('SELECT 3;')
    expect(script).toContain('SELECT 3;')
  })

  it('多条分行：取光标所在那一条，且不带相邻语句', () => {
    const result = at(`SELECT * FROM users;
INSERT INTO logs(msg) VALUES |('hi');
DELETE FROM tmp;`)
    expect(result).toBe("INSERT INTO logs(msg) VALUES ('hi');")
    expect(result).not.toContain('SELECT')
    expect(result).not.toContain('DELETE')
  })

  it('跨行语句：光标在中间一行也取完整语句', () => {
    expect(at(`SELECT id,
       na|me
FROM t;`)).toBe(`SELECT id,
       name
FROM t;`)
  })

  it('语句间有空行时，切出的片段已 trim 掉前导换行', () => {
    expect(at(`SELECT 1;

SELECT |2;`)).toBe('SELECT 2;')
  })

  it('末条没有分号也能取到', () => {
    expect(at('SELECT 1;\nSELECT * FROM us|ers')).toBe('SELECT * FROM users')
  })

  it('分号紧后面的位置归属前一条（边界落在上一条的闭区间）', () => {
    // offset 命中两条语句的公共端点时 find 取第一条。用户把光标点在 `;` 右边
    // 紧邻处按"刚写完这条"理解，归前一条是符合直觉的一侧。
    expect(at('SELECT 1;|SELECT 2;')).toBe('SELECT 1;')
  })

  it('光标停在尾部空白处时返回空串，而不是 null', () => {
    // 调用方普遍写 `(getCurrentStatement() || '').trim()`，空串和 null 等价；
    // 但直接比 `=== null` 的调用方会漏判，这里把实际形态钉住。
    expect(at('SELECT 1;\n   |')).toBe('')
  })

  it('空编辑器返回 null（与尾部空白的空串不是同一种）', () => {
    // 空文本切不出任何候选区间，find 直接 undefined → null；
    // 而「SELECT 1; + 尾部空白」切得出区间，只是 trim 后为空 → ''。
    // 两者都靠 `|| ''` 兜住，但形态不同，别把上一条的 '' 当成通用返回值。
    expect(at('|')).toBeNull()
  })

  it('model 或 position 缺失时返回 null 而不抛', () => {
    const noModel = {
      getModel: () => null,
      getPosition: () => ({ lineNumber: 1, column: 1 })
    } as unknown as monaco.editor.IStandaloneCodeEditor
    expect(extractStatementAtCursor(noModel)).toBeNull()

    const noPosition = {
      getModel: () => ({ getValue: () => 'SELECT 1;', getOffsetAt: () => 0 }),
      getPosition: () => null
    } as unknown as monaco.editor.IStandaloneCodeEditor
    expect(extractStatementAtCursor(noPosition)).toBeNull()
  })
})

describe('光标所在语句提取：裸分号切分的已知边界', () => {
  // 下面几条是特性刻画（characterization），不是期望行为。函数 docstring 已声明
  // 「不处理字符串/注释里的分号」。之所以要显式钉住：单条运行走的是这条裸切分，
  // 而批量执行走的是方言感知的 splitStatements（见 batch-results.spec.ts）——
  // 两条路径对同一段脚本可以给出不同答案，这个差异必须是可见的、有意的。

  it('字符串字面量里的分号会被误当作语句分隔符', () => {
    expect(at("SELECT 'a|;b' FROM t;")).toBe("SELECT 'a;")
  })

  it('行注释里的分号同样会切断语句', () => {
    expect(at(`SELECT id -- 取主键;
FROM |t;`)).toBe('FROM t;')
  })

  it('Oracle PL/SQL 块会被块内分号切碎', () => {
    // 用户在 Oracle 里写匿名块并按「运行当前」，拿到的只是块的尾片段，
    // 执行必然报错。真要跑整块得用「全部运行」。
    expect(at(`BEGIN
  UPDATE t SET a = 1;
  COMMIT;
END;|`)).toBe('END;')
  })

  it('MySQL DELIMITER 定义的存储过程同样被切碎', () => {
    expect(at(`DELIMITER $$
CREATE PROCEDURE p()
BEGIN
  SELECT 1;
END$$|
DELIMITER ;`)).toBe(`END$$
DELIMITER ;`)
  })
})

describe('Monaco 快捷键注册与释放', () => {
  function fakeEditor() {
    const registered: number[] = []
    const editor = {
      addCommand: vi.fn((key: number) => {
        registered.push(key)
        return { dispose: vi.fn() }
      }),
      dispose: vi.fn(),
      trigger: vi.fn()
    }
    return { editor, registered }
  }

  it('按 id 归档 disposable，便于单独重绑', () => {
    const { editor } = fakeEditor()
    const map = registerMonacoShortcuts(editor as never, [
      { id: 'run-current', binding: { ctrlKey: true, key: 'Enter' }, handler: () => {} },
      { id: 'save', binding: { ctrlKey: true, key: 's' }, handler: () => {} }
    ])
    expect([...map.keys()]).toEqual(['run-current', 'save'])
    expect(editor.addCommand).toHaveBeenCalledTimes(2)
  })

  it('键位表查不到且没有修饰键时跳过注册', () => {
    const { editor } = fakeEditor()
    const map = registerMonacoShortcuts(editor as never, [
      { id: 'bogus', binding: { key: 'F13' }, handler: () => {} }
    ])
    expect(map.size).toBe(0)
    expect(editor.addCommand).not.toHaveBeenCalled()
  })

  it('未知键 + 修饰键仍会注册成"只有修饰键"的绑定（特性刻画）', () => {
    // monacoKey 是按位或出来的，Ctrl 的 2048 让整体非 0，于是通过了 `if (monacoKey)`
    // 这道门。结果是把 handler 挂在裸 Ctrl 上。属于既有行为，此处只做记录：
    // 要改得先定「未知键该报错还是静默丢弃」，是产品决定不是测试决定。
    const { editor, registered } = fakeEditor()
    const map = registerMonacoShortcuts(editor as never, [
      { id: 'ctrl-unknown', binding: { ctrlKey: true, key: 'F13' }, handler: () => {} }
    ])
    expect(map.size).toBe(1)
    expect(registered[0]).toBe(2048)
  })

  it('addCommand 返回 null 时不写入 map', () => {
    const editor = { addCommand: vi.fn(() => null) }
    const map = registerMonacoShortcuts(editor as never, [
      { id: 'run-current', binding: { ctrlKey: true, key: 'Enter' }, handler: () => {} }
    ])
    expect(map.size).toBe(0)
  })

  it('释放时先清 disposable 再销毁 editor，且容忍 null / 非 disposable 项', () => {
    const { editor } = fakeEditor()
    const d1 = { dispose: vi.fn() }
    const d2 = { dispose: vi.fn() }
    disposeMonacoEditor(editor as never, [d1, null as never, {} as never, d2])
    expect(d1.dispose).toHaveBeenCalledOnce()
    expect(d2.dispose).toHaveBeenCalledOnce()
    expect(editor.dispose).toHaveBeenCalledOnce()

    expect(() => disposeMonacoEditor(null, [d1])).not.toThrow()
  })
})
