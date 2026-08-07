import type { Ref } from 'vue'
import { ref } from 'vue'
import { ElMessage, ElMessageBox } from 'element-plus'
import { executeSql } from '../../../api/sql'
import { explainSql } from '../../../api/ai'
import type { DesignerColumn } from '../../../utils/ddlGenerator'

interface TableDesignerContext {
  connectionId: number
  database: string
  schemaName?: string
  dbType: string
}

interface UseAiCommentDialogOptions {
  props: TableDesignerContext
  columns: DesignerColumn[]
  tableName: Ref<string>
  emitExecuted: () => void
}

export function useAiCommentDialog(options: UseAiCommentDialogOptions) {
  const aiDialogVisible = ref(false)
  const aiDialogTitle = ref('')
  const aiDialogContent = ref('')
  const aiDialogLoading = ref(false)
  const aiDialogError = ref('')
  const aiDialogShowExecute = ref(false)
  const aiDialogHint = ref('')
  const aiDialogIcon = ref('🤖')

  function openAiDialog(opts: {
    title: string
    content?: string
    loading?: boolean
    error?: string
    showExecute?: boolean
    hint?: string
    icon?: string
  }) {
    aiDialogTitle.value = opts.title
    aiDialogContent.value = opts.content || ''
    aiDialogLoading.value = opts.loading || false
    aiDialogError.value = opts.error || ''
    aiDialogShowExecute.value = opts.showExecute || false
    aiDialogHint.value = opts.hint || 'AI 建议仅供参考，执行前请确认'
    aiDialogIcon.value = opts.icon || '🤖'
    aiDialogVisible.value = true
  }

  function closeAiDialog() {
    aiDialogVisible.value = false
  }

  async function onAiDialogExecute(content: string) {
    if (!content.trim()) return
    try {
      await ElMessageBox.confirm(
        '确定要执行以上 DDL 吗？\n\n执行前请确认 SQL 内容正确，且已在安全环境中。',
        '执行确认',
        { confirmButtonText: '执行', cancelButtonText: '取消', type: 'warning' }
      )
      const result = await executeSql({
        dataSourceId: options.props.connectionId,
        databaseName: options.props.database || undefined,
        schemaName: options.props.schemaName || undefined,
        sql: content.trim()
      })
      if (!result?.success) {
        throw new Error(result?.message || 'DDL 执行失败')
      }
      ElMessage.success('已执行')
      closeAiDialog()
      options.emitExecuted()
    } catch (e: any) {
      if (e !== 'cancel') {
        ElMessage.error(e?.message || '执行失败')
      }
    }
  }

  async function runAiCommentGen() {
    if (!options.columns.length) return
    openAiDialog({ title: 'AI 生成注释', loading: true, icon: '📝' })
    try {
      const columnsInfo = options.columns.map(column => {
        const parts: string[] = []
        if (column.columnName) parts.push(`列名: ${column.columnName}`)
        if (column.dataType) parts.push(`类型: ${column.dataType}`)
        if (column.columnComment) parts.push(`现有注释: ${column.columnComment}`)
        return parts.join(' | ')
      }).join('\n')

      const prompt = `请根据字段名和数据类型，为以下数据库表生成中文注释。已有注释的字段请给出优化建议，无注释的字段请生成合适的业务注释：\n\n表名: ${options.tableName.value}\n数据库类型: ${options.props.dbType}\n\n字段信息:\n${columnsInfo}\n\n请严格按以下格式输出：\n1. 表注释建议\n2. 字段注释建议（列名 → 建议注释，已有注释的标注「原注释」并给出优化建议）\n3. 生成的 COMMENT DDL（${options.props.dbType} 方言），必须用 \`\`\`sql 代码块包裹，确保可以直接执行`

      const res = await explainSql(prompt, undefined)
      openAiDialog({
        title: 'AI 生成注释',
        content: res,
        showExecute: true,
        hint: '已有注释不会被覆盖，请先确认建议后再执行 DDL',
        icon: '📝'
      })
    } catch (e: any) {
      openAiDialog({ title: 'AI 生成注释', error: e?.message || 'AI 注释生成失败', icon: '📝' })
    }
  }

  return {
    aiDialogVisible,
    aiDialogTitle,
    aiDialogContent,
    aiDialogLoading,
    aiDialogError,
    aiDialogShowExecute,
    aiDialogHint,
    aiDialogIcon,
    closeAiDialog,
    onAiDialogExecute,
    runAiCommentGen,
  }
}
