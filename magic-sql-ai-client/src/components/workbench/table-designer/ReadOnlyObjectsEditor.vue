<template>
  <template v-if="kind === 'triggers'">
    <el-table :data="triggers" border size="small" class="td-trigger-table">
      <el-table-column prop="triggerName" label="名称" min-width="140" :sortable="false" />
      <el-table-column prop="timing" label="时机" width="100" :sortable="false" />
      <el-table-column prop="event" label="事件" width="100" :sortable="false" />
      <el-table-column prop="status" label="状态" width="80" :sortable="false">
        <template #default="{ row }">
          <el-tag :type="row.status === 'ENABLED' ? 'success' : 'info'" size="small">{{ row.status }}</el-tag>
        </template>
      </el-table-column>
      <el-table-column label="操作" width="80">
        <template #default="{ row }">
          <el-button size="small" type="danger" text @click="emit('drop-trigger', row)">删除</el-button>
        </template>
      </el-table-column>
    </el-table>
    <el-empty v-if="triggers.length === 0" description="无触发器" :image-size="60" />
  </template>

  <template v-else>
    <el-table :data="sequences" border size="small" class="td-seq-table">
      <el-table-column prop="sequenceName" label="名称" min-width="160" :sortable="false" />
      <el-table-column prop="startValue" label="起始值" width="100" :sortable="false" />
      <el-table-column prop="increment" label="增量" width="80" :sortable="false" />
      <el-table-column prop="minValue" label="最小值" width="100" :sortable="false" />
      <el-table-column prop="maxValue" label="最大值" width="100" />
      <el-table-column prop="cycle" label="循环" width="60">
        <template #default="{ row }">
          <el-tag :type="row.cycle ? 'warning' : 'info'" size="small">{{ row.cycle ? '是' : '否' }}</el-tag>
        </template>
      </el-table-column>
    </el-table>
    <el-empty v-if="sequences.length === 0" description="无序列" :image-size="60" />
  </template>
</template>

<script setup lang="ts">
import type { SequenceVO, TriggerVO } from '../../../api/metadata'

defineProps<{
  kind: 'triggers' | 'sequences'
  triggers: TriggerVO[]
  sequences: SequenceVO[]
}>()

const emit = defineEmits<{
  'drop-trigger': [trigger: TriggerVO]
}>()
</script>
