<template>
  <div class="designer-tab">
    <div v-if="loading" class="designer-tab-status">
      <el-icon class="is-loading" :size="20"><Loading /></el-icon>
      <span>{{ translateOr('workbenchOutput.designerTabLoadingStructure', '正在加载表结构…') }}</span>
    </div>
    <template v-else>
      <TableDesigner
        :mode="designerInfo?.designerMode ?? 'create'"
        :connection-id="connectionId ?? 0"
        :database="designerInfo?.dbName ?? ''"
        :schema-name="designerInfo?.schemaName"
        :db-type="dbType"
        :existing-table="existingTable"
        @close="closeTab"
        @executed="onExecuted"
      />
    </template>
  </div>
</template>

<script setup lang="ts">
import { ref, computed, inject, onMounted } from 'vue'
import { Loading } from '@element-plus/icons-vue'
import { translateOr } from '../../../utils/i18nText'
import TableDesigner from '../TableDesigner.vue'
import { useTabStore } from '../../../stores/tabs'
import { useDataSourceStore } from '../../../stores/datasource'
import { getTableDetail } from '../../../api/metadata'
import type { TableDetail } from '../../../api/metadata'

type RefreshTreeFn = (targetNode?: { connId: number; dbName?: string; schemaName?: string; nodeKind?: string }) => Promise<void>

const props = defineProps<{ tabId: string }>()

const tabStore = useTabStore()
const dsStore = useDataSourceStore()
const refreshTree = inject<RefreshTreeFn | null>('workbench:refreshTree', null)

const loading = ref(false)
const existingTable = ref<TableDetail | undefined>(undefined)

const tab = computed(() => tabStore.tabs.find(t => t.id === props.tabId))
const designerInfo = computed(() => tab.value?.designerInfo)
const connectionId = computed(() => tab.value?.connectionId ?? null)

const connObj = computed(() =>
  connectionId.value ? dsStore.dataSources.find(c => c.id === connectionId.value) : null
)
const dbType = computed(() => connObj.value?.dbType || 'MYSQL')

async function loadExistingTable() {
  const info = designerInfo.value
  if (!info || info.designerMode !== 'alter' || !info.tableName) return
  const dsId = connectionId.value
  if (!dsId) return

  loading.value = true
  try {
    const detail = await getTableDetail(dsId, info.tableName, info.dbName, info.schemaName)
    existingTable.value = detail
  } catch {
    existingTable.value = undefined
  } finally {
    loading.value = false
  }
}

function closeTab() {
  tabStore.removeTab(props.tabId)
}

async function onExecuted() {
  const info = designerInfo.value
  if (refreshTree) {
    await refreshTree({
      connId: connectionId.value ?? 0,
      dbName: info?.dbName,
      schemaName: info?.schemaName,
      nodeKind: 'table',
    })
  }
  // 重新加载表结构，让设计器停留在已保存的最新状态（仅 alter 模式生效；
  // create 模式下 TableDesigner 会另发 close 关闭标签页）
  await loadExistingTable()
}

onMounted(() => { loadExistingTable() })
</script>

<style scoped>
.designer-tab {
  display: flex;
  flex-direction: column;
  height: 100%;
  min-height: 0;
  overflow: hidden;
}
.designer-tab-status {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 8px;
  flex: 1;
  color: var(--text-secondary);
  font-size: 13px;
}
</style>
