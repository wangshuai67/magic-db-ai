<template>
  <div class="td-editor">
    <div class="td-toolbar">
      <el-button size="small" type="primary" @click="emit('add')">添加索引</el-button>
      <el-button size="small" :disabled="!hasDeleteTarget" @click="emit('remove')">
        {{ selectedIndexIds.length > 1 ? `删除选中索引 (${selectedIndexIds.length})` : '删除索引' }}
      </el-button>
      <span v-if="selectedIndexIds.length" class="td-selection-summary">已选 {{ selectedIndexIds.length }} 行</span>
    </div>
    <el-table
      :data="indices"
      border
      size="small"
      highlight-current-row
      row-key="id"
      :row-class-name="rowClassName"
      class="td-idx-table"
      @current-change="onCurrentChange"
      @selection-change="onSelectionChange"
    >
      <el-table-column type="selection" width="36" />
      <el-table-column label="索引名" min-width="160" :sortable="false">
        <template #default="{ row }">
          <el-input v-model="row.indexName" size="small" placeholder="idx_name" @change="markModified(row)" />
        </template>
      </el-table-column>
      <el-table-column label="唯一" width="60" align="center" :sortable="false">
        <template #default="{ row }">
          <el-checkbox v-model="row.unique" @change="markModified(row)" />
        </template>
      </el-table-column>
      <el-table-column label="列" min-width="260" :sortable="false">
        <template #default="{ row }">
          <div class="td-idx-cols">
            <div v-for="(_, columnIndex) in row.columnNames" :key="columnIndex" class="td-idx-col-row">
              <el-select
                v-model="row.columnNames[columnIndex]"
                size="small"
                filterable
                clearable
                class="td-idx-col-select"
                @change="markModified(row)"
              >
                <el-option v-for="columnName in allColumnNames" :key="columnName" :label="columnName" :value="columnName" />
              </el-select>
              <el-button
                size="small"
                circle
                :icon="Minus"
                :disabled="row.columnNames.length <= 1"
                @click="row.columnNames.splice(columnIndex, 1); markModified(row)"
              />
            </div>
            <el-button size="small" circle :icon="Plus" @click="row.columnNames.push(''); markModified(row)" />
          </div>
        </template>
      </el-table-column>
    </el-table>
  </div>
</template>

<script setup lang="ts">
import { computed } from 'vue'
import { Minus, Plus } from '@element-plus/icons-vue'
import type { DesignerIndex } from '../../../utils/ddlGenerator'

const props = defineProps<{
  indices: DesignerIndex[]
  selectedIndexId: string | null
  selectedIndexIds: string[]
  allColumnNames: string[]
  rowClassName: (scope: { row: DesignerIndex }) => string
  markModified: (index: DesignerIndex) => void
}>()

const emit = defineEmits<{
  'update:selectedIndexId': [value: string | null]
  'update:selectedIndexIds': [value: string[]]
  add: []
  remove: []
}>()

const hasDeleteTarget = computed(() => props.selectedIndexIds.length > 0 || Boolean(props.selectedIndexId))

function onCurrentChange(row: DesignerIndex | null) {
  emit('update:selectedIndexId', row?.id ?? null)
}

function onSelectionChange(rows: DesignerIndex[]) {
  emit('update:selectedIndexIds', rows.map(row => row.id))
}
</script>
