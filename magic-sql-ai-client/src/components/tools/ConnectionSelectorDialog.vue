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
        >
          <el-option v-for="s in schemaOptions" :key="s" :label="s" :value="s" />
        </el-select>
      </el-form-item>
    </el-form>
    <template #footer>
      <div class="dlg-footer">
        <div></div>
        <div class="dlg-footer-right">
          <el-button class="dlg-btn" @click="$emit('update:visible', false)">取消</el-button>
          <el-button type="primary" class="dlg-btn" :disabled="!selectedDsId || !selectedDb" @click="onConfirm">确定</el-button>
        </div>
      </div>
    </template>
  </el-dialog>
</template>

<script setup lang="ts">
import { ref, computed, watch } from 'vue'
import { ElMessage } from 'element-plus'
import { useDataSourceStore } from '../../stores/datasource'
import { getDatabases, getSchemas, getMetadataStrategy } from '../../api/metadata'
import { isRelationalToolUnsupportedDbType, relationalToolUnsupportedMessage } from '../../utils/dbTypeGuards'

const props = defineProps<{
  visible: boolean
  title: string
}>()

const emit = defineEmits<{
  'update:visible': [val: boolean]
  confirm: [payload: { connectionId: number; database: string; dbType: string; schemaName?: string }]
}>()

const dsStore = useDataSourceStore()
const dataSources = computed(() => dsStore.dataSourceList)

const selectedDsId = ref<number | null>(null)
const selectedDb = ref('')
const selectedSchema = ref('')
const dbOptions = ref<string[]>([])
const schemaOptions = ref<string[]>([])
const dbLoading = ref(false)
const schemaLoading = ref(false)
const strategy = ref<string>('')

const PG_FAMILY = ['PostgreSQL', 'openGauss', 'GaussDB', 'CockroachDB']
const showSchema = computed(() => {
  if (!selectedDsId.value) return false
  const ds = dataSources.value.find(d => d.id === selectedDsId.value)
  return ds ? PG_FAMILY.includes(ds.dbType) : false
})

watch(() => props.visible, (v) => {
  if (v) {
    selectedDsId.value = null
    selectedDb.value = ''
    selectedSchema.value = ''
    dbOptions.value = []
    schemaOptions.value = []
    dsStore.fetchDataSources()
  }
})

async function onDsChange(id: number) {
  selectedDb.value = ''
  selectedSchema.value = ''
  dbOptions.value = []
  schemaOptions.value = []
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
      strategy.value = (s as any)?.strategy || ''
    } catch { /* ignore */ }
  } catch { /* ignore */ }
  dbLoading.value = false
}

async function onDbChange() {
  selectedSchema.value = ''
  schemaOptions.value = []
  if (!showSchema.value || !selectedDsId.value || !selectedDb.value) return
  schemaLoading.value = true
  try {
    const list = await getSchemas(selectedDsId.value, selectedDb.value)
    schemaOptions.value = Array.isArray(list) ? list.filter(Boolean) as string[] : []
  } catch { /* ignore */ }
  schemaLoading.value = false
}

function onConfirm() {
  if (!selectedDsId.value || !selectedDb.value) return
  const ds = dataSources.value.find(d => d.id === selectedDsId.value)
  if (isRelationalToolUnsupportedDbType(ds?.dbType)) {
    ElMessage.warning(relationalToolUnsupportedMessage(ds?.dbType))
    return
  }
  emit('confirm', {
    connectionId: selectedDsId.value,
    database: selectedDb.value,
    dbType: ds?.dbType || '',
    schemaName: selectedSchema.value || undefined
  })
  emit('update:visible', false)
}
</script>
