<template>
  <div class="sn-page">
    <div class="sn-layout">
      <!-- Sidebar -->
      <div class="sn-sidebar">
        <el-input v-model="searchText" placeholder="搜索片段…" size="small" clearable style="margin-bottom:8px" @input="loadSnippets" />
        <div v-for="cat in categories" :key="cat" class="sn-cat">
          <div class="sn-cat-title" :class="{ active: selectedCategory === cat }" @click="selectedCategory = cat; loadSnippets()">{{ cat }}</div>
        </div>
        <div class="sn-cat-title" :class="{ active: !selectedCategory }" @click="selectedCategory = ''; loadSnippets()">全部</div>
      </div>

      <!-- Main -->
      <div class="sn-main">
        <div class="sn-toolbar">
          <el-button type="primary" size="small" @click="openEditor(null)">新建片段</el-button>
        </div>

        <div v-if="loading" style="text-align:center;color:var(--text-muted);padding:20px">加载中…</div>

        <div v-else-if="snippets.length" class="sn-list">
          <div v-for="item in snippets" :key="item.id" class="sn-item" :class="{ active: selectedItem?.id === item.id }" @click="selectedItem = item">
            <div class="sn-item-header">
              <span class="sn-item-name">{{ item.title }}</span>
              <el-tag size="small">{{ item.category }}</el-tag>
            </div>
            <pre class="sn-item-preview">{{ (item.content || '').substring(0, 120) }}{{ (item.content || '').length > 120 ? '…' : '' }}</pre>
            <div class="sn-item-actions">
              <el-button link type="primary" size="small" @click.stop="copyContent(item)">复制</el-button>
              <el-button link size="small" @click.stop="openEditor(item)">编辑</el-button>
              <el-popconfirm title="确认删除？" @confirm="doDelete(item.id!)">
                <template #reference>
                  <el-button link type="danger" size="small" @click.stop>删除</el-button>
                </template>
              </el-popconfirm>
            </div>
          </div>
        </div>

        <div v-else class="sn-empty">暂无代码片段，点击「新建片段」开始</div>

        <!-- Detail panel -->
        <div v-if="selectedItem" class="sn-detail">
          <div class="sn-detail-header">
            <span class="sn-detail-title">{{ selectedItem.title }}</span>
            <el-tag size="small">{{ selectedItem.category }}</el-tag>
          </div>
          <pre class="sn-code"><code>{{ selectedItem.content }}</code></pre>
        </div>
      </div>
    </div>

    <!-- Editor dialog -->
    <el-dialog v-model="editorVisible" :title="editingItem ? '编辑片段' : '新建片段'" width="600px" append-to-body :fullscreen="editorFullscreen" class="tool-form-dialog">
      <template #header>
        <DialogFullscreenHeader v-model:fullscreen="editorFullscreen" :title="editingItem ? '编辑片段' : '新建片段'" />
      </template>
      <el-form label-width="70px" size="default">
        <el-form-item label="标题">
          <el-input v-model="editForm.title" placeholder="片段标题" />
        </el-form-item>
        <el-form-item label="分类">
          <el-select v-model="editForm.category" filterable allow-create placeholder="选择或输入分类" style="width:100%">
            <el-option v-for="cat in categories" :key="cat" :label="cat" :value="cat" />
          </el-select>
        </el-form-item>
        <el-form-item label="标签">
          <el-input v-model="editForm.tags" placeholder="逗号分隔，如: 性能,慢查询" />
        </el-form-item>
        <el-form-item label="SQL">
          <el-input v-model="editForm.content" type="textarea" :rows="10" placeholder="SQL 代码内容" />
        </el-form-item>
      </el-form>
      <template #footer>
        <div class="dlg-footer">
          <div></div>
          <div class="dlg-footer-right">
            <el-button class="dlg-btn" @click="editorVisible = false">取消</el-button>
            <el-button type="primary" class="dlg-btn" @click="saveSnippet">保存</el-button>
          </div>
        </div>
      </template>
    </el-dialog>
  </div>
</template>

<script setup lang="ts">
import { ref, onMounted } from 'vue'
import { ElMessage } from 'element-plus'
import { getSnippets, getSnippetCategories, createSnippet, updateSnippet, deleteSnippet, type SqlSnippet } from '../../api/snippets'
import DialogFullscreenHeader from './DialogFullscreenHeader.vue'

const searchText = ref('')
const selectedCategory = ref('')
const categories = ref<string[]>([])
const snippets = ref<SqlSnippet[]>([])
const selectedItem = ref<SqlSnippet | null>(null)
const loading = ref(false)

const editorVisible = ref(false)
const editorFullscreen = ref(false)
const editingItem = ref<SqlSnippet | null>(null)
const editForm = ref({ title: '', content: '', category: '', tags: '' })

async function loadCategories() {
  try {
    const res = await getSnippetCategories()
    categories.value = ((res as any)?.data ?? res as any) || []
  } catch { categories.value = [] }
}

async function loadSnippets() {
  loading.value = true
  try {
    const res = await getSnippets(selectedCategory.value || undefined, searchText.value || undefined)
    snippets.value = ((res as any)?.data ?? res as any) || []
  } catch { snippets.value = [] }
  loading.value = false
}

function openEditor(item: SqlSnippet | null) {
  editingItem.value = item
  if (item) {
    editForm.value = { title: item.title, content: item.content, category: item.category, tags: item.tags || '' }
  } else {
    editForm.value = { title: '', content: '', category: selectedCategory.value || '常用查询', tags: '' }
  }
  editorVisible.value = true
}

async function saveSnippet() {
  if (!editForm.value.title || !editForm.value.content) {
    ElMessage.warning('标题和 SQL 内容不能为空')
    return
  }
  try {
    if (editingItem.value?.id) {
      await updateSnippet(editingItem.value.id, { ...editingItem.value, ...editForm.value })
      ElMessage.success('已更新')
    } else {
      await createSnippet(editForm.value)
      ElMessage.success('已创建')
    }
    editorVisible.value = false
    await Promise.all([loadSnippets(), loadCategories()])
  } catch (e: any) {
    ElMessage.error(e?.message || '保存失败')
  }
}

async function doDelete(id: number) {
  try {
    await deleteSnippet(id)
    ElMessage.success('已删除')
    if (selectedItem.value?.id === id) selectedItem.value = null
    await loadSnippets()
  } catch (e: any) {
    ElMessage.error(e?.message || '删除失败')
  }
}

function copyContent(item: SqlSnippet) {
  navigator.clipboard.writeText(item.content).then(() => ElMessage.success('已复制到剪贴板'))
}

onMounted(() => {
  loadCategories()
  loadSnippets()
})
</script>

<style scoped>
.sn-page {
  height: 100%;
  min-height: 0;
}
.sn-layout {
  display: grid;
  grid-template-columns: minmax(160px, 200px) minmax(0, 1fr);
  gap: 10px;
  height: 100%;
  min-height: 0;
}
.sn-sidebar,
.sn-main {
  min-height: 0;
  border: 1px solid color-mix(in srgb, var(--border-color) 82%, transparent);
  border-radius: 8px;
  background: color-mix(in srgb, var(--bg-elevated) 34%, var(--bg-panel));
}
.sn-sidebar {
  padding: 10px;
  overflow: auto;
}
.sn-cat { margin-bottom: 2px; }
.sn-cat-title { font-size: 12px; color: var(--text-secondary); font-weight: 600; padding: 6px 8px; border-radius: 6px; cursor: pointer; }
.sn-cat-title:hover { background: var(--bg-hover); }
.sn-cat-title.active { background: color-mix(in srgb, var(--accent) 12%, var(--bg-elevated)); color: var(--accent); }
.sn-main {
  padding: 12px;
  display: flex;
  flex-direction: column;
  gap: 10px;
  overflow: hidden;
}
.sn-toolbar { display: flex; align-items: center; gap: 8px; flex-shrink: 0; }
.sn-list {
  display: flex;
  flex-direction: column;
  gap: 6px;
  min-height: 0;
  overflow: auto;
}
.sn-item { padding: 10px; border: 1px solid var(--border-color); border-radius: 8px; cursor: pointer; transition: all 0.15s; background: color-mix(in srgb, var(--bg-panel) 64%, transparent); }
.sn-item:hover { border-color: color-mix(in srgb, var(--accent) 40%, var(--border-color)); }
.sn-item.active { border-color: var(--accent); background: color-mix(in srgb, var(--accent) 6%, var(--bg-elevated)); }
.sn-item-header { display: flex; align-items: center; gap: 6px; margin-bottom: 4px; min-width: 0; }
.sn-item-name { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-size: 13px; font-weight: 600; }
.sn-item-preview { font-size: 11px; color: var(--text-secondary); white-space: pre-wrap; overflow: hidden; text-overflow: ellipsis; max-height: 42px; margin: 0 0 4px; }
.sn-item-actions { display: flex; gap: 4px; flex-wrap: wrap; }
.sn-detail { flex-shrink: 0; border-top: 1px solid var(--border-color); padding-top: 10px; }
.sn-detail-header { display: flex; align-items: center; gap: 8px; margin-bottom: 8px; min-width: 0; }
.sn-detail-title { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-size: 15px; font-weight: 700; }
.sn-code { background: var(--bg-elevated); border: 1px solid var(--border-color); border-radius: 8px; padding: 12px; font-size: 12px; line-height: 1.65; white-space: pre-wrap; overflow: auto; color: var(--text-primary); max-height: 220px; }
.sn-empty { display: flex; align-items: center; justify-content: center; min-height: 120px; color: var(--text-muted); text-align: center; }

@media (max-width: 760px) {
  .sn-layout {
    grid-template-columns: 1fr;
    overflow: auto;
  }
  .sn-sidebar {
    max-height: 180px;
  }
  .sn-main {
    min-height: 360px;
  }
}
</style>
