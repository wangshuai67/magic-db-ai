import { createApp } from 'vue'
import { createPinia } from 'pinia'
import ElementPlus from 'element-plus'
import 'element-plus/dist/index.css'
import * as ElementPlusIconsVue from '@element-plus/icons-vue'
import './assets/font/iconfont-ui.css'
import './styles/theme.css'
import './styles/ai.css'
// suggest 候选项 icon 修正（片段字形 + 类别配色），仅作用于 .magic-sql-editor
import './styles/monaco-suggest.css'

// Monaco Editor Web Worker 配置
import editorWorker from 'monaco-editor/esm/vs/editor/editor.worker?worker'
import jsonWorker from 'monaco-editor/esm/vs/language/json/json.worker?worker'
import cssWorker from 'monaco-editor/esm/vs/language/css/css.worker?worker'
import htmlWorker from 'monaco-editor/esm/vs/language/html/html.worker?worker'
import tsWorker from 'monaco-editor/esm/vs/language/typescript/ts.worker?worker'

self.MonacoEnvironment = {
  getWorker(_: string, label: string) {
    if (label === 'json') return new jsonWorker()
    if (label === 'css' || label === 'scss' || label === 'less') return new cssWorker()
    if (label === 'html' || label === 'handlebars' || label === 'razor') return new htmlWorker()
    if (label === 'typescript' || label === 'javascript') return new tsWorker()
    return new editorWorker()
  }
}

import App from './App.vue'
import router from './router'
import { i18n } from './i18n'
import { useDatabaseCapabilitiesStore } from './stores/databaseCapabilities'
import { useUiStore } from './stores/ui'
import { useShortcutStore } from './stores/shortcuts'
import { installGlobalErrorReporting, installVueErrorReporting } from './utils/diagnosticReporter'

function reportRendererLifecycle(stage: string, detail: Record<string, unknown> = {}): void {
  try {
    ;(window as unknown as { electronAPI?: { reportLifecycle?: (stage: string, detail?: Record<string, unknown>) => void } })
      .electronAPI?.reportLifecycle?.(stage, {
        ...detail,
        href: window.location.href,
        readyState: document.readyState,
      })
  } catch {
    // Diagnostics must never block renderer startup.
  }
}

reportRendererLifecycle('renderer-main-entry')

// 尽早安装：越早注册，越能覆盖启动阶段（store init / 路由首次解析）的报错。
// 生产版无 devTools，不落盘就等于没有。
installGlobalErrorReporting()

const app = createApp(App)
installVueErrorReporting(app)

// 注册所有图标
for (const [key, component] of Object.entries(ElementPlusIconsVue)) {
  app.component(key, component)
}

const pinia = createPinia()
app.use(pinia)
app.use(router)
app.use(i18n)
app.use(ElementPlus)

const uiStore = useUiStore(pinia)
uiStore.init()

const shortcutStore = useShortcutStore(pinia)
shortcutStore.init()

// 非阻塞加载服务端能力清单；首包失败时 store 按未知类型 fail-closed，
// 静态能力矩阵继续作为旧版后端和离线启动的兼容回退。
void useDatabaseCapabilitiesStore(pinia).load()

app.mount('#app')
reportRendererLifecycle('vue-mounted', { route: router.currentRoute.value.fullPath })
router.isReady()
  .then(() => reportRendererLifecycle('router-ready', { route: router.currentRoute.value.fullPath }))
  .catch((error) => {
    reportRendererLifecycle('router-ready-failed', { error: error instanceof Error ? error.message : String(error) })
  })
