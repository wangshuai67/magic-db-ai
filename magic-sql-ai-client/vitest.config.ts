import { defineConfig } from 'vitest/config'
import vue from '@vitejs/plugin-vue'
import { resolve } from 'path'

export default defineConfig({
  plugins: [vue()],
  resolve: {
    // 顺序敏感：'monaco-editor' 是前缀匹配，会把子路径一起改写到 mock 文件上
    // （mock 是单文件，拼上 /esm/... 必然解析失败）。子路径规则必须排在它之前。
    // basic-languages/sql/sql.js 只导出 conf / language 两个纯数据对象，不 import
    // monaco 本体，测试里直接用真文件比自己造一份关键字表更可信。
    alias: [
      {
        find: /^monaco-editor\/esm\/vs\/basic-languages\//,
        replacement: resolve(__dirname, 'node_modules/monaco-editor/esm/vs/basic-languages') + '/'
      },
      { find: /^monaco-editor$/, replacement: resolve(__dirname, 'src/__tests__/__mocks__/monaco-editor.ts') },
      { find: /^@\//, replacement: resolve(__dirname, 'src') + '/' }
    ]
  },
  test: {
    globals: true,
    environment: 'happy-dom',
    include: ['src/**/*.{test,spec}.{ts,tsx}', 'tests/unit/**/*.{test,spec}.{ts,tsx}'],
    // sql-syntax/ 下每个 spec 都要加载 dt-sql-parser 的 ANTLR grammar（mysql + postgresql）
    // 外加一份 Monarch 分词器。默认每文件一个 fork 并行跑时，5 个 spec 同时驻留会把
    // 内存顶爆——表现是 "Worker exited unexpectedly"，且崩几个是随机的（实测 4 个 / 2 个）。
    // 崩掉的 worker 里的用例既不算通过也不算失败，属于必须消掉的假绿风险。
    // 限制为单 worker：全量串行 58s vs 并行 27s，换一个稳定可信的结果值得。
    maxWorkers: 1,
    // 默认 5000ms 对本套件不够：sql-syntax/ 下 65 个 `记录 CASE` 用例都要调
    // dt-sql-parser 做真实 ANTLR 解析，含错语句的错误恢复是超线性的（实测单次
    // validate 含错 ~9s vs 同长度合法 38ms）。默认值下这些用例在机器繁忙时会
    // 随机超时——翻车反映的是宿主机负载，不是回归，属于必须消掉的假红。
    // 放到 30s：足够覆盖 ANTLR 解析，又仍能抓住真正挂死的用例。
    // 个别已知更慢的用例（如探针预算那条）在 it() 上单独给更长超时。
    testTimeout: 30_000,
    coverage: {
      provider: 'v8',
      reporter: ['text', 'json', 'html'],
      include: [
        'src/api/**/*.{ts,tsx}',
        'src/components/**/*.{ts,tsx,vue}',
        'src/composables/**/*.{ts,tsx}',
        'src/modules/**/*.{ts,tsx,vue}',
        'src/services/**/*.{ts,tsx}',
        'src/stores/**/*.{ts,tsx}',
        'src/tool-center/**/*.{ts,tsx}',
        'src/utils/**/*.{ts,tsx}'
      ],
      exclude: [
        'src/**/__tests__/**',
        'src/**/__mocks__/**',
        'src/**/*.{test,spec}.{ts,tsx}',
        'src/**/*.d.ts',
        'src/**/types.ts',
        'src/**/index.ts',
        'src/main.ts',
        'src/App.vue'
      ]
    }
  }
})
