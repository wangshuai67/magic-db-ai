<template>
  <el-dialog
    :model-value="visible"
    title="保存为代码片段"
    width="640px"
    append-to-body
    destroy-on-close
    :close-on-click-modal="false"
    class="snippet-create-dialog"
    @update:model-value="emit('update:visible', $event)"
  >
    <el-form label-width="70px" size="default">
      <el-form-item label="标题">
        <el-input
          v-model="form.title"
          data-testid="snippet-title"
          placeholder="片段标题"
          maxlength="200"
          show-word-limit
        />
      </el-form-item>
      <el-form-item label="分类">
        <el-select
          v-model="form.category"
          data-testid="snippet-category"
          filterable
          allow-create
          placeholder="选择或输入分类"
          style="width: 100%"
        >
          <el-option v-for="category in categories" :key="category" :label="category" :value="category" />
        </el-select>
      </el-form-item>
      <el-form-item label="标签">
        <el-input
          v-model="form.tags"
          data-testid="snippet-tags"
          placeholder="逗号分隔，如：性能,慢查询"
        />
      </el-form-item>
      <el-form-item label="SQL">
        <el-input
          v-model="form.content"
          data-testid="snippet-content"
          type="textarea"
          :rows="12"
          placeholder="SQL 代码内容"
        />
      </el-form-item>
    </el-form>
    <template #footer>
      <el-button @click="close">取消</el-button>
      <el-button type="primary" :loading="saving" data-testid="snippet-save" @click="save">保存</el-button>
    </template>
  </el-dialog>
</template>

<script setup lang="ts">
import { reactive, ref, watch } from 'vue'
import { ElMessage } from 'element-plus'
import { createSnippet, getSnippetCategories } from '../../api/snippets'

const props = withDefaults(defineProps<{
  visible: boolean
  initialContent?: string
  defaultCategory?: string
  dataSourceId?: number
}>(), {
  initialContent: '',
  defaultCategory: '常用查询'
})

const emit = defineEmits<{
  (event: 'update:visible', value: boolean): void
  (event: 'saved'): void
}>()

const categories = ref<string[]>([])
const saving = ref(false)
const form = reactive({
  title: '',
  category: props.defaultCategory,
  tags: '',
  content: ''
})

async function loadCategories() {
  try {
    const response = await getSnippetCategories()
    categories.value = ((response as any)?.data ?? response as any) || []
  } catch {
    categories.value = []
  }
}

function resetForm() {
  form.title = ''
  form.category = props.defaultCategory
  form.tags = ''
  form.content = props.initialContent
}

function close() {
  if (!saving.value) emit('update:visible', false)
}

async function save() {
  if (!form.title.trim() || !form.content.trim()) {
    ElMessage.warning('标题和 SQL 内容不能为空')
    return
  }

  saving.value = true
  try {
    await createSnippet({
      title: form.title.trim(),
      content: form.content,
      category: form.category.trim() || props.defaultCategory,
      tags: form.tags.trim() || undefined,
      dataSourceId: props.dataSourceId && props.dataSourceId > 0 ? props.dataSourceId : undefined
    })
    ElMessage.success('代码片段已保存')
    emit('saved')
    emit('update:visible', false)
  } catch (error: any) {
    ElMessage.error(error?.message || '保存失败')
  } finally {
    saving.value = false
  }
}

watch(() => props.visible, visible => {
  if (!visible) return
  resetForm()
  void loadCategories()
})
</script>
