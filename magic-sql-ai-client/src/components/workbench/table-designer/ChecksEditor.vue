<template>
  <div class="td-editor">
    <div class="td-toolbar">
      <el-button size="small" type="primary" @click="emit('add')">
        {{ translateOr('workbenchOutput.checksAddConstraint', '添加约束') }}
      </el-button>
      <el-button size="small" :disabled="!hasDeleteTarget" @click="emit('remove')">
        {{ selectedCheckIds.length > 1
          ? translateOrWith('workbenchOutput.checksDeleteSelected', '删除选中约束 ({count})', { count: selectedCheckIds.length })
          : translateOr('workbenchOutput.checksDeleteConstraint', '删除约束') }}
      </el-button>
      <span v-if="selectedCheckIds.length" class="td-selection-summary">
        {{ translateOrWith('workbenchOutput.columnsSelectionSummary', '已选 {count} 行', { count: selectedCheckIds.length }) }}
      </span>
    </div>
    <el-table
      :data="checks"
      border
      size="small"
      highlight-current-row
      row-key="id"
      :row-class-name="rowClassName"
      class="td-chk-table"
      @current-change="onCurrentChange"
      @selection-change="onSelectionChange"
    >
      <el-table-column type="selection" width="36" />
      <el-table-column label="约束名" min-width="160" :sortable="false">
        <template #default="{ row }">
          <el-input v-model="row.constraintName" size="small" placeholder="自动生成" @change="markModified(row)" />
        </template>
      </el-table-column>
      <el-table-column label="检查表达式" min-width="400" :sortable="false">
        <template #default="{ row }">
          <el-input v-model="row.checkClause" size="small" placeholder="price > 0" @change="markModified(row)" />
        </template>
      </el-table-column>
    </el-table>
  </div>
</template>

<script setup lang="ts">
import { computed } from 'vue'
import { translateOr, translateOrWith } from '../../../utils/i18nText'
import type { DesignerCheckConstraint } from '../../../utils/ddlGenerator'

const props = defineProps<{
  checks: DesignerCheckConstraint[]
  selectedCheckId: string | null
  selectedCheckIds: string[]
  rowClassName: (scope: { row: DesignerCheckConstraint }) => string
  markModified: (check: DesignerCheckConstraint) => void
}>()

const emit = defineEmits<{
  'update:selectedCheckId': [value: string | null]
  'update:selectedCheckIds': [value: string[]]
  add: []
  remove: []
}>()

const hasDeleteTarget = computed(() => props.selectedCheckIds.length > 0 || Boolean(props.selectedCheckId))

function onCurrentChange(row: DesignerCheckConstraint | null) {
  emit('update:selectedCheckId', row?.id ?? null)
}

function onSelectionChange(rows: DesignerCheckConstraint[]) {
  emit('update:selectedCheckIds', rows.map(row => row.id))
}
</script>
