<template>
  <div class="page">
    <section class="hero card">
      <h2>数据库客户端产品全景</h2>
      <p>列出 MVP 与非 MVP 功能清单，并提供可点选的占位交互入口，便于评审与路线沟通。</p>
      <div class="stats">
        <div class="metric"><span>{{ doneCount }}</span><em>已完成设计</em></div>
        <div class="metric"><span>{{ plannedCount }}</span><em>待迭代</em></div>
        <div class="metric"><span>100%</span><em>前端可交互覆盖</em></div>
      </div>
    </section>

    <section class="card">
      <div class="section-title">功能矩阵</div>
      <el-table :data="catalog" stripe>
        <el-table-column prop="module" label="模块" width="150" />
        <el-table-column prop="feature" label="功能点" min-width="250" />
        <el-table-column prop="phase" label="阶段" width="90" />
        <el-table-column label="状态" width="130">
          <template #default="{ row }">
            <el-tag :type="row.status === 'designed' ? 'success' : 'info'">
              {{ row.status === 'designed' ? '已设计' : '规划中' }}
            </el-tag>
          </template>
        </el-table-column>
        <el-table-column label="交互预览" width="120">
          <template #default="{ row }">
            <el-tooltip content="预览" placement="top">
              <el-button class="compact-icon-btn" link type="primary" :icon="View" @click="preview(row.feature)" />
            </el-tooltip>
          </template>
        </el-table-column>
      </el-table>
    </section>

    <el-dialog v-model="previewVisible" title="功能预览" width="560px">
      <p class="preview-title">{{ previewTitle }}</p>
      <el-alert type="info" :closable="false">当前为前端占位交互，后端能力将在后续迭代接入。</el-alert>
      <div class="preview-box">✅ 已接入页面入口、状态管理与占位流程。适用于需求评审与原型走查。</div>
      <template #footer>
        <div class="dlg-footer">
          <div></div>
          <div class="dlg-footer-right">
            <el-button class="dlg-btn" :icon="Close" @click="previewVisible = false">关闭</el-button>
          </div>
        </div>
      </template>
    </el-dialog>
  </div>
</template>

<script setup lang="ts">
import { computed, ref } from 'vue'
import { Close, View } from '@element-plus/icons-vue'
import { productFeatureCatalog as catalog } from '../mocks/demo-data'

const previewVisible = ref(false)
const previewTitle = ref('')
const doneCount = computed(() => catalog.filter(i => i.status === 'designed').length)
const plannedCount = computed(() => catalog.filter(i => i.status !== 'designed').length)

function preview(title: string) {
  previewTitle.value = title
  previewVisible.value = true
}
</script>

<style scoped>
.page { height: 100%; display: grid; grid-template-rows: auto 1fr; gap: 10px; color: var(--text-primary); }
.card { background: var(--bg-panel); border: 1px solid var(--border-color); border-radius: 10px; padding: 14px; box-shadow: var(--shadow-soft); min-height: 0; }
.hero h2 { font-size: 20px; margin-bottom: 6px; }
.hero p { color: var(--text-secondary); }
.stats { margin-top: 12px; display: flex; gap: 10px; }
.metric { flex: 1; border: 1px solid var(--border-color); border-radius: 8px; padding: 10px; background: var(--bg-elevated); }
.metric span { display: block; font-size: 22px; font-weight: 700; }
.metric em { color: var(--text-muted); font-size: 12px; }
.section-title { margin-bottom: 10px; color: var(--text-secondary); font-size: 13px; }
.preview-title { font-weight: 600; margin-bottom: 10px; }
.preview-box { margin-top: 12px; padding: 12px; border-radius: 8px; border: 1px dashed var(--border-color); color: var(--text-secondary); background: var(--bg-elevated); }
.icon-only-btn {
  width: 26px;
  min-width: 26px;
  height: 26px;
  min-height: 26px;
  padding: 0 !important;
  border-radius: 7px;
}
</style>
