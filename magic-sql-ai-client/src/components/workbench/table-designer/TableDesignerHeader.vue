<template>
  <div class="td-header">
    <span class="td-title">{{ isAlter ? '设计表' : '新建表' }}</span>
    <span v-if="isAlter" class="td-sub">{{ tableName }}</span>
    <span class="td-spacer" />
    <el-checkbox
      v-if="isAlter"
      class="td-close-after"
      :model-value="closeAfterExecute"
      @change="onCloseAfterChange"
    >
      保存后关闭
    </el-checkbox>
    <el-button v-if="isAlter" size="small" type="warning" :disabled="columnsCount === 0" @click="emit('ai-comments')">
      <DIcon name="ai_assistant" :size="12" />
      <span style="margin-left:4px">AI 生成注释</span>
    </el-button>
    <el-button size="small" :disabled="!canCopyDdl" @click="emit('copy-ddl')">复制 DDL</el-button>
    <el-button size="small" type="primary" :disabled="!canExecuteDdl" :loading="executing" @click="emit('execute')">
      {{ isAlter ? '保存' : '执行 CREATE' }}
    </el-button>
    <el-button size="small" @click="emit('close')">关闭</el-button>
  </div>
</template>

<script setup lang="ts">
defineProps<{
  isAlter: boolean
  tableName: string
  columnsCount: number
  canExecuteDdl: boolean
  canCopyDdl: boolean
  executing: boolean
  closeAfterExecute: boolean
}>()

const emit = defineEmits<{
  'update:closeAfterExecute': [value: boolean]
  'ai-comments': []
  'copy-ddl': []
  execute: []
  close: []
}>()

function onCloseAfterChange(value: string | number | boolean) {
  emit('update:closeAfterExecute', Boolean(value))
}
</script>
