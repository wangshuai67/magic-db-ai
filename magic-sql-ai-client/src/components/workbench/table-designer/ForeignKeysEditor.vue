<template>
  <div class="td-editor">
    <div class="td-toolbar">
      <el-button size="small" type="primary" @click="emit('add')">添加外键</el-button>
      <el-button size="small" :disabled="!hasDeleteTarget" @click="emit('remove')">
        {{ selectedForeignKeyIds.length > 1 ? `删除选中外键 (${selectedForeignKeyIds.length})` : '删除外键' }}
      </el-button>
      <span v-if="selectedForeignKeyIds.length" class="td-selection-summary">已选 {{ selectedForeignKeyIds.length }} 行</span>
    </div>
    <el-table
      :data="foreignKeys"
      border
      size="small"
      highlight-current-row
      row-key="id"
      :row-class-name="rowClassName"
      class="td-fk-table"
      @current-change="onCurrentChange"
      @selection-change="onSelectionChange"
    >
      <el-table-column type="selection" width="36" />
      <el-table-column label="约束名" min-width="130" :sortable="false">
        <template #default="{ row }">
          <el-input v-model="row.constraintName" size="small" placeholder="自动生成" @change="markModified(row)" />
        </template>
      </el-table-column>
      <el-table-column label="列" min-width="120" :sortable="false">
        <template #default="{ row }">
          <el-select v-model="row.columnName" size="small" filterable placeholder="选择列" @change="markModified(row)">
            <el-option v-for="columnName in allColumnNames" :key="columnName" :label="columnName" :value="columnName" />
          </el-select>
        </template>
      </el-table-column>
      <el-table-column label="引用表" min-width="130" :sortable="false">
        <template #default="{ row }">
          <el-select v-model="row.referencedTableName" size="small" filterable placeholder="选择表" @change="onRefTableChange(row)">
            <el-option v-for="table in refTableList" :key="table" :label="table" :value="table" />
          </el-select>
        </template>
      </el-table-column>
      <el-table-column label="引用列" min-width="120" :sortable="false">
        <template #default="{ row }">
          <el-select v-model="row.referencedColumnName" size="small" filterable placeholder="选择列" @change="markModified(row)">
            <el-option v-for="columnName in (refTableColumns[row.referencedTableName] || [])" :key="columnName" :label="columnName" :value="columnName" />
          </el-select>
        </template>
      </el-table-column>
      <el-table-column label="ON DELETE" width="120" :sortable="false">
        <template #default="{ row }">
          <el-select v-model="row.onDelete" size="small" @change="markModified(row)">
            <el-option v-for="rule in ruleOptions" :key="rule" :label="rule" :value="rule" />
          </el-select>
        </template>
      </el-table-column>
      <el-table-column label="ON UPDATE" width="120" :sortable="false">
        <template #default="{ row }">
          <el-select v-model="row.onUpdate" size="small" @change="markModified(row)">
            <el-option v-for="rule in ruleOptions" :key="rule" :label="rule" :value="rule" />
          </el-select>
        </template>
      </el-table-column>
    </el-table>
  </div>
</template>

<script setup lang="ts">
import { computed } from 'vue'
import type { DesignerForeignKey } from '../../../utils/ddlGenerator'

const props = defineProps<{
  foreignKeys: DesignerForeignKey[]
  selectedForeignKeyId: string | null
  selectedForeignKeyIds: string[]
  allColumnNames: string[]
  refTableList: string[]
  refTableColumns: Record<string, string[]>
  ruleOptions: string[]
  rowClassName: (scope: { row: DesignerForeignKey }) => string
  markModified: (foreignKey: DesignerForeignKey) => void
  onRefTableChange: (foreignKey: DesignerForeignKey) => void
}>()

const emit = defineEmits<{
  'update:selectedForeignKeyId': [value: string | null]
  'update:selectedForeignKeyIds': [value: string[]]
  add: []
  remove: []
}>()

const hasDeleteTarget = computed(() => props.selectedForeignKeyIds.length > 0 || Boolean(props.selectedForeignKeyId))

function onCurrentChange(row: DesignerForeignKey | null) {
  emit('update:selectedForeignKeyId', row?.id ?? null)
}

function onSelectionChange(rows: DesignerForeignKey[]) {
  emit('update:selectedForeignKeyIds', rows.map(row => row.id))
}
</script>
