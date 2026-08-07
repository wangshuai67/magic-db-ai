<template>
  <div ref="host" class="msql-root" />
</template>

<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref, watch } from 'vue'
import * as monaco from 'monaco-editor'
import { useUiStore } from '../../stores/ui'
import { applySqlHighlighting } from '../../utils/workbench/sqlTokenizer'
import {
  EDITOR_FONT_FAMILY,
  registerSqlEditorThemes,
  sqlThemeName
} from '../../utils/workbench/sqlEditorTheme'

const props = withDefaults(
  defineProps<{
    modelValue: string
    language?: string
    readOnly?: boolean
    tabSize?: number
    fontSize?: number
  }>(),
  {
    language: 'sql',
    readOnly: false,
    tabSize: 2,
    fontSize: 13
  }
)

const emit = defineEmits<{
  (e: 'update:modelValue', v: string): void
  (e: 'ready'): void
}>()

const ui = useUiStore()
const host = ref<HTMLElement>()
let editor: monaco.editor.IStandaloneCodeEditor | null = null
let ignoreNextModelSync = false

// setTheme 是全局的（Monaco 只有一个当前主题），所以这里不按 language 区分：
// 自定义主题 inherit: true，其它语言仍走原版规则，只是底色跟 App 统一了。
function themeName(): string {
  registerSqlEditorThemes()
  return sqlThemeName(ui.theme === 'light' ? 'light' : 'dark')
}

function ensureEditor() {
  if (!host.value || editor) return
  // 自带 Monarch 缺 SHOW 等方言关键字，这里补上。幂等，见 sqlTokenizer.ts
  if (props.language === 'sql') void applySqlHighlighting()
  editor = monaco.editor.create(host.value, {
    value: props.modelValue || '',
    language: props.language,
    theme: themeName(),
    // suggest 候选项 icon 覆盖样式的作用域。只有 sql 才加：language 可传别的，
    // 那时把 Module 画成数据库圆柱就是错的。见 styles/monaco-suggest.css
    extraEditorClassName: props.language === 'sql' ? 'magic-sql-editor' : '',
    readOnly: props.readOnly,
    automaticLayout: true,
    minimap: { enabled: false },
    fontSize: props.fontSize,
    // theme.css 的 --font-mono 字栈。不传时 Monaco 用自己的默认字栈，和 App 其余
    // 等宽文本（结果网格、日志）不一致
    fontFamily: EDITOR_FONT_FAMILY,
    fontLigatures: true,
    lineNumbers: 'on',
    scrollBeyondLastLine: false,
    wordWrap: 'on',
    tabSize: props.tabSize,
    padding: { top: 6, bottom: 6 },
    renderLineHighlight: 'line',
    // 括号按层级配色 + 缩进参考线：嵌套子查询的可读性主要靠这两个
    bracketPairColorization: { enabled: true },
    guides: { indentation: true, bracketPairs: false },
    cursorBlinking: 'smooth',
    scrollbar: { verticalScrollbarSize: 8, horizontalScrollbarSize: 8 }
  })

  editor.onDidChangeModelContent(() => {
    if (!editor) return
    ignoreNextModelSync = true
    emit('update:modelValue', editor.getValue())
  })
  emit('ready')
}

function disposeEditor() {
  editor?.dispose()
  editor = null
}

function setValueFromProps(v: string) {
  if (!editor) return
  const next = v ?? ''
  const cur = editor.getValue()
  if (cur === next) return
  editor.setValue(next)
}

function focus() {
  editor?.focus()
}

function layout() {
  editor?.layout()
}

defineExpose({ focus, layout })

onMounted(() => ensureEditor())
onBeforeUnmount(() => disposeEditor())

// accentColor 也要监听：主题里的光标 / 选区 / 当前行号取的是 --accent，
// 换强调色要重新 defineTheme 再 setTheme 才生效。
watch(
  () => [ui.theme, ui.accentColor],
  () => {
    // 放到微任务之后再读 --accent：data-theme / data-accent 由 ui store 侧写入
    // documentElement，深浅两套的 --accent 取值不同，早读会拿到切换前的颜色
    void Promise.resolve().then(() => {
      registerSqlEditorThemes(undefined)
      monaco.editor.setTheme(themeName())
    })
  }
)

watch(
  () => props.readOnly,
  v => {
    editor?.updateOptions({ readOnly: v })
  }
)

watch(
  () => props.tabSize,
  v => {
    editor?.updateOptions({ tabSize: v })
  }
)

watch(
  () => props.fontSize,
  v => {
    editor?.updateOptions({ fontSize: v })
  }
)

watch(
  () => props.language,
  v => {
    if (!editor) return
    const model = editor.getModel()
    if (model) monaco.editor.setModelLanguage(model, v || 'sql')
  }
)

watch(
  () => props.modelValue,
  v => {
    if (ignoreNextModelSync) {
      ignoreNextModelSync = false
      return
    }
    setValueFromProps(String(v ?? ''))
  }
)
</script>

<style scoped>
.msql-root {
  width: 100%;
  height: 100%;
}
</style>

