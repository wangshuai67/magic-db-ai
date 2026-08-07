<template>
  <div class="td-editor">
    <div class="td-toolbar">
      <el-button size="small" type="primary" @click="emit('add')">添加列</el-button>
      <el-button size="small" :disabled="!hasDeleteTarget" @click="emit('remove')">
        {{ selectedColumnIds.length > 1 ? `删除选中列 (${selectedColumnIds.length})` : '删除列' }}
      </el-button>
      <el-button size="small" :disabled="!canMoveSingleColumn" @click="emit('move-up')">上移</el-button>
      <el-button size="small" :disabled="!canMoveSingleColumn" @click="emit('move-down')">下移</el-button>
      <span v-if="selectedColumnIds.length" class="td-selection-summary">已选 {{ selectedColumnIds.length }} 行</span>
    </div>
    <el-table
      :data="columns"
      border
      size="small"
      highlight-current-row
      row-key="id"
      :row-class-name="rowClassName"
      class="td-col-table"
      @current-change="onCurrentChange"
      @selection-change="onSelectionChange"
    >
      <el-table-column type="selection" width="36" />
      <el-table-column type="index" width="40" />
      <el-table-column label="列名" min-width="150" :sortable="false">
        <template #default="{ row }">
          <el-input v-model="row.columnName" size="small" placeholder="如 user_id" @change="markModified(row)" />
        </template>
      </el-table-column>
      <el-table-column label="类型" min-width="140" :sortable="false">
        <template #default="{ row }">
          <el-select v-model="row.dataType" size="small" filterable @change="onTypeChange(row)">
            <el-option v-for="t in typeOptions" :key="t" :label="t" :value="t" />
          </el-select>
        </template>
      </el-table-column>
      <el-table-column label="长度" width="80" :sortable="false">
        <template #default="{ row }">
          <el-input-number
            v-if="cat.hasSize(row.dataType)"
            v-model="row.columnSize"
            size="small"
            :min="1"
            controls-position="right"
            @change="markModified(row)"
          />
          <span v-else class="td-muted">—</span>
        </template>
      </el-table-column>
      <el-table-column label="精度" width="80" :sortable="false">
        <template #default="{ row }">
          <el-input-number
            v-if="cat.hasPrecision(row.dataType)"
            v-model="row.decimalDigits"
            size="small"
            :min="0"
            controls-position="right"
            @change="markModified(row)"
          />
          <span v-else class="td-muted">—</span>
        </template>
      </el-table-column>
      <el-table-column label="必填" width="55" align="center" :sortable="false">
        <template #default="{ row }">
          <el-checkbox v-model="row._required" @change="onRequiredChange(row)" />
        </template>
      </el-table-column>
      <el-table-column label="主键" width="55" align="center" :sortable="false">
        <template #default="{ row }">
          <el-checkbox v-model="row.primaryKey" @change="markModified(row)" />
        </template>
      </el-table-column>
      <el-table-column label="自增" width="55" align="center" :sortable="false">
        <template #default="{ row }">
          <el-checkbox v-model="row.autoIncrement" :disabled="!row.primaryKey" @change="markModified(row)" />
        </template>
      </el-table-column>
      <el-table-column label="默认值" min-width="100" :sortable="false">
        <template #default="{ row }">
          <el-input v-model="row.defaultValue" size="small" placeholder="NULL" @change="markModified(row)" />
        </template>
      </el-table-column>
      <el-table-column label="注释" min-width="120" :sortable="false">
        <template #default="{ row }">
          <el-input v-model="row.columnComment" size="small" @change="markModified(row)" />
        </template>
      </el-table-column>
    </el-table>
  </div>
</template>

<script setup lang="ts">
import { computed } from 'vue'
import type { DesignerColumn } from '../../../utils/ddlGenerator'

const props = defineProps<{
  columns: DesignerColumn[]
  selectedColumnId: string | null
  selectedColumnIds: string[]
  typeOptions: string[]
  cat: {
    hasSize: (dataType: string) => boolean
    hasPrecision: (dataType: string) => boolean
  }
  rowClassName: (scope: { row: DesignerColumn }) => string
  markModified: (column: DesignerColumn) => void
  onRequiredChange: (column: DesignerColumn) => void
  onTypeChange: (column: DesignerColumn) => void
}>()

const emit = defineEmits<{
  'update:selectedColumnId': [value: string | null]
  'update:selectedColumnIds': [value: string[]]
  add: []
  remove: []
  'move-up': []
  'move-down': []
}>()

const hasDeleteTarget = computed(() => props.selectedColumnIds.length > 0 || Boolean(props.selectedColumnId))
const canMoveSingleColumn = computed(() => props.selectedColumnIds.length <= 1 && Boolean(props.selectedColumnId))

function onCurrentChange(row: DesignerColumn | null) {
  emit('update:selectedColumnId', row?.id ?? null)
}

function onSelectionChange(rows: DesignerColumn[]) {
  emit('update:selectedColumnIds', rows.map(row => row.id))
}
</script>
