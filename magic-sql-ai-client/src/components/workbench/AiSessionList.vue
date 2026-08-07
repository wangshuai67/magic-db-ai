<template>
  <div class="ai-session-sidebar">
    <div class="session-sidebar-header">
      <span class="session-title">历史会话</span>
      <span class="session-count">{{ sessions.length }} 条</span>
    </div>

    <el-input
      v-model="searchQuery"
      placeholder="搜索会话…"
      size="small"
      clearable
      class="session-search"
      :prefix-icon="Search"
    />

    <el-scrollbar class="session-scroll">
      <div
        v-for="s in filteredSessions"
        :key="s.id"
        class="session-item"
        :class="{ active: s.id === currentSessionId }"
        @click="$emit('load-session', s.id)"
      >
        <div class="session-item-main">
          <div class="session-item-title">{{ s.title || '未命名会话' }}</div>
          <div class="session-item-meta">{{ formatSessionTime(s.updatedAt) }} · {{ s.messages.length }} 条</div>
        </div>
        <el-tooltip content="删除会话" placement="top">
          <button class="session-del-btn" @click.stop="$emit('delete-session', s.id)">
            <el-icon><Delete /></el-icon>
          </button>
        </el-tooltip>
      </div>

      <div v-if="filteredSessions.length === 0" class="session-empty">
        {{ searchQuery ? '没有匹配的会话' : '还没有会话，点击面板顶部「新建会话」开始' }}
      </div>
    </el-scrollbar>
  </div>
</template>

<script setup lang="ts">
import { ref, computed } from 'vue'
import { Search, Delete } from '@element-plus/icons-vue'
import type { AiSession } from '@/composables/useAiSession'

const props = defineProps<{
  sessions: AiSession[]
  currentSessionId: string | null
}>()

defineEmits<{
  'load-session': [id: string]
  'delete-session': [id: string]
}>()

const searchQuery = ref('')

const filteredSessions = computed(() => {
  const q = searchQuery.value.trim().toLowerCase()
  const sorted = [...props.sessions].sort((a, b) => b.updatedAt - a.updatedAt)
  if (!q) return sorted
  return sorted.filter(s => {
    if (s.title.toLowerCase().includes(q)) return true
    return s.messages.some(m =>
      (m.text || '').toLowerCase().includes(q) ||
      (m.sql || '').toLowerCase().includes(q)
    )
  })
})

function formatSessionTime(ts: number): string {
  const d = new Date(ts)
  const pad = (n: number) => String(n).padStart(2, '0')
  const now = new Date()
  if (d.toDateString() === now.toDateString()) {
    return `今天 ${pad(d.getHours())}:${pad(d.getMinutes())}`
  }
  const yesterday = new Date(now)
  yesterday.setDate(yesterday.getDate() - 1)
  if (d.toDateString() === yesterday.toDateString()) {
    return `昨天 ${pad(d.getHours())}:${pad(d.getMinutes())}`
  }
  return `${d.getMonth() + 1}/${d.getDate()} ${pad(d.getHours())}:${pad(d.getMinutes())}`
}
</script>

<style scoped>
.ai-session-sidebar {
  display: flex;
  flex-direction: column;
  background: var(--bg-panel, #ffffff);
  /* border removed - handled by parent gap */
  overflow: hidden;
  height: 100%;
  min-height: 0;
}

.session-sidebar-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 10px 12px;
  border-bottom: 1px solid var(--border-color, #e5e7eb);
  flex-shrink: 0;
  background: var(--bg-elevated, #f9fafb);
}

.session-title {
  font-size: 11px;
  font-weight: 700;
  text-transform: uppercase;
  letter-spacing: 0.05em;
  color: var(--text-muted, #6b7280);
}

.session-count {
  font-size: 11px;
  color: var(--text-muted, #6b7280);
}

.session-search {
  margin: 8px 12px;
  flex-shrink: 0;
}

.session-scroll {
  flex: 1;
  padding: 4px 8px;
  overflow: auto;
}

.session-item {
  display: flex;
  align-items: center;
  gap: 6px;
  padding: 8px 10px;
  border-radius: 6px;
  cursor: pointer;
  margin-bottom: 2px;
  transition: background 0.15s ease;
  background: transparent;
}

.session-item:hover {
  background: var(--bg-hover, #f3f4f6);
}

.session-item.active {
  background: color-mix(in srgb, var(--accent, #3b82f6) 15%, var(--bg-elevated, #f9fafb));
  border-left: 2px solid var(--accent, #3b82f6);
  padding-left: 8px;
}

.session-item-main {
  flex: 1;
  min-width: 0;
}

.session-item-title {
  font-size: 12px;
  font-weight: 500;
  color: var(--text-primary, #111827);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.session-item-meta {
  font-size: 10px;
  color: var(--text-muted, #6b7280);
  margin-top: 2px;
}

.session-del-btn {
  border: none;
  background: transparent;
  color: var(--text-muted, #6b7280);
  cursor: pointer;
  padding: 2px 4px;
  border-radius: 4px;
  display: none;
  transition: all 0.15s ease;
}

.session-item:hover .session-del-btn {
  display: inline-flex;
}

.session-del-btn:hover {
  color: var(--danger, #ef4444);
  background: color-mix(in srgb, var(--danger, #ef4444) 14%, transparent);
}

.session-empty {
  padding: 16px 8px;
  text-align: center;
  font-size: 11px;
  color: var(--text-muted, #6b7280);
}
</style>
