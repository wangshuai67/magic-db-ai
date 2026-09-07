import { defineConfig } from 'vite'
import vue from '@vitejs/plugin-vue'
import { resolve } from 'path'

const isElectron = process.env.ELECTRON === 'true'
const apiProxyTarget = process.env.VITE_API_PROXY_TARGET || 'http://127.0.0.1:18080'

// https://vitejs.dev/config/
export default defineConfig({
  plugins: [vue()],
  base: isElectron ? './' : '/',
  resolve: {
    alias: {
      '@': resolve(__dirname, 'src')
    }
  },
  server: {
    port: 3000,
    watch: {
      // Playwright traces/screenshots can grow quickly and must not enter Vite's HMR watcher.
      // Watching these generated files starves the dev proxy during long real-database suites.
      // 用 test-results* 通配而非精确 test-results：并行跑的 E2E 会自定义 outputDir
      // （如 test-results-dbnode），漏掉的话 trace 落盘会被判成"非 HMR 文件变更"→
      // 向所有已连接页面广播整页 reload，正在跑的用例现场直接被刷掉。
      ignored: [
        '**/.audit/**',
        '**/test-results*/**',
        '**/playwright-report*/**',
        '**/e2e/temp',
        '**/e2e/temp/**',
        '**/e2e/report*',
        '**/e2e/report*/**',
        '**/coverage/**',
      ],
    },
    proxy: {
      '/api': {
        target: apiProxyTarget,
        changeOrigin: true
      }
    }
  }
})
