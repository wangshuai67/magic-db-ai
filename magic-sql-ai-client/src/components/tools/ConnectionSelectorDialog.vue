<template>
  <el-dialog
    :model-value="visible"
    :title="title"
    width="480px"
    class="tool-form-dialog"
    append-to-body
    @update:model-value="$emit('update:visible', $event)"
  >
    <el-form label-width="80px" size="default">
      <el-form-item label="数据源">
        <el-select
          v-model="selectedDsId"
          placeholder="选择数据源"
          filterable
          style="width: 100%"
          @change="onDsChange"
        >
          <el-option
            v-for="ds in dataSources"
            :key="ds.id"
            :label="`${ds.name} (${ds.dbType})`"
            :value="ds.id!"
          />
        </el-select>
      </el-form-item>
      <el-form-item label="数据库">
        <el-select
          v-model="selectedDb"
          placeholder="选择数据库"
          filterable
          :loading="dbLoading"
          :disabled="!selectedDsId"
          style="width: 100%"
          @change="onDbChange"
        >
          <el-option v-for="db in dbOptions" :key="db" :label="db" :value="db" />
        </el-select>
      </el-form-item>
      <el-form-item v-if="showSchema" label="Schema">
        <el-select
          v-model="selectedSchema"
          placeholder="选择 Schema"
          filterable
          :loading="schemaLoading"
          :disabled="!selectedDb"
          style="width: 100%"
          @change="onSchemaChange"
        >
          <el-option v-for="s in schemaOptions" :key="s" :label="s" :value="s" />
        </el-select>
      </el-form-item>
      <!-- 目标表（可选）：不选 = 沿用「自动取第一张」旧行为。ImportWizard 等
           依赖目标表的工具此前完全无法控制表选择（上下文自动取字母序第一张），
           用户想导入指定表只能靠表名排序运气（2026-09-09 30 号 spec 实测登记）。 -->
      <el-form-item v-if="showTable" label="表">
        <el-select
          v-model="selectedTable"
          :placeholder="requireTable ? '选择目标表' : '自动（默认第一张）'"
          filterable
          clearable
          :loading="tableLoading"
          :disabled="!selectedDb || (showSchema && !selectedSchema)"
          style="width: 100%"
        >
          <el-option v-for="t in tableOptions" :key="t" :label="t" :value="t" />
        </el-select>
      </el-form-item>
    </el-form>
    <template #footer>
      <div class="dlg-footer">
        <div></div>
        <div class="dlg-footer-right">
          <el-button class="dlg-btn" @click="$emit('update:visible', false)">取消</el-button>
          <el-button type="primary" class="dlg-btn" :disabled="!selectedDsId || !selectedDb || (requireTable && !selectedTable)" @click="onConfirm">确定</el-button>
        </div>
      </div>
    </template>
  </el-dialog>
</template>

<script setup lang="ts">
import { ref, computed, watch } from 'vue'
import { ElMessage } from 'element-plus'
import { useDataSourceStore } from '../../stores/datasource'
import { getDatabases, getSchemas, getTables, getMetadataStrategy } from '../../api/metadata'
import { isRelationalToolUnsupportedDbType, relationalToolUnsupportedMessage } from '../../utils/dbTypeGuards'

const props = defineProps<{
  visible: boolean
  title: string
  /** 是否展示目标表下拉（依赖表上下文的工具用） */
  showTable?: boolean
  /** 是否必须显式选择目标表；数据导入禁止自动写入第一张表。 */
  requireTable?: boolean
}>()

const emit = defineEmits<{
  'update:visible': [val: boolean]
  confirm: [payload: { connectionId: number; database: string; dbType: string; schemaName?: string; tableName?: string }]
}>()

const dsStore = useDataSourceStore()
const dataSources = computed(() => dsStore.dataSourceList)

const selectedDsId = ref<number | null>(null)
const selectedDb = ref('')
const selectedSchema = ref('')
const selectedTable = ref('')
const dbOptions = ref<string[]>([])
const schemaOptions = ref<string[]>([])
const tableOptions = ref<string[]>([])
const dbLoading = ref(false)
const schemaLoading = ref(false)
const tableLoading = ref(false)
const strategy = ref<string>('')

const PG_FAMILY = ['PostgreSQL', 'openGauss', 'GaussDB', 'CockroachDB']
const showSchema = computed(() => {
  if (!selectedDsId.value) return false
  if (strategy.value === 'CATALOG_THEN_SCHEMA') return true
  const ds = dataSources.value.find(d => d.id === selectedDsId.value)
  return ds ? PG_FAMILY.includes(ds.dbType) : false
})

watch(() => props.visible, (v) => {
  if (v) {
    selectedDsId.value = null
    selectedDb.value = ''
    selectedSchema.value = ''
    selectedTable.value = ''
    dbOptions.value = []
    schemaOptions.value = []
    tableOptions.value = []
    dsStore.fetchDataSources()
  }
})

async function onDsChange(id: number) {
  selectedDb.value = ''
  selectedSchema.value = ''
  selectedTable.value = ''
  dbOptions.value = []
  schemaOptions.value = []
  tableOptions.value = []
  if (!id) return
  const ds = dataSources.value.find(d => d.id === id)
  if (isRelationalToolUnsupportedDbType(ds?.dbType)) {
    ElMessage.warning(relationalToolUnsupportedMessage(ds?.dbType))
    return
  }
  dbLoading.value = true
  try {
    const list = await getDatabases(id)
    dbOptions.value = Array.isArray(list) ? list.filter(Boolean) as string[] : []
    try {
      const s = await getMetadataStrategy(id)
      strategy.value = typeof s === 'string' ? s : (s as any)?.strategy || ''
    } catch { /* ignore */ }
  } catch { /* ignore */ }
  dbLoading.value = false
}

async function onDbChange() {
  selectedSchema.value = ''
  selectedTable.value = ''
  schemaOptions.value = []
  tableOptions.value = []
  // Schema 方言：表清单要等 schema 选定后按 schema 拉；非 schema 方言可直接拉
  if (!selectedDsId.value || !selectedDb.value) return
  if (showSchema.value) {
    schemaLoading.value = true
    try {
      const list = await getSchemas(selectedDsId.value, selectedDb.value)
      schemaOptions.value = Array.isArray(list) ? list.filter(Boolean) as string[] : []
    } catch { /* ignore */ }
    schemaLoading.value = false
    return
  }
  await loadTableOptions()
}

async function onSchemaChange() {
  selectedTable.value = ''
  await loadTableOptions()
}

async function loadTableOptions() {
  if (!props.showTable || !selectedDsId.value || !selectedDb.value) return
  tableLoading.value = true
  try {
    const list = await getTables(selectedDsId.value, selectedDb.value, selectedSchema.value || undefined)
    tableOptions.value = Array.isArray(list) ? list.filter(Boolean).map(String) : []
  } catch { /* ignore */ }
  tableLoading.value = false
}

function onConfirm() {
  if (!selectedDsId.value || !selectedDb.value || (props.requireTable && !selectedTable.value)) return
  const ds = dataSources.value.find(d => d.id === selectedDsId.value)
  if (isRelationalToolUnsupportedDbType(ds?.dbType)) {
    ElMessage.warning(relationalToolUnsupportedMessage(ds?.dbType))
    return
  }
  emit('confirm', {
    connectionId: selectedDsId.value,
    database: selectedDb.value,
    dbType: ds?.dbType || '',
    schemaName: selectedSchema.value || undefined,
    tableName: selectedTable.value || undefined
  })
  emit('update:visible', false)
}
</script>
