<template>
  <div class="td-ddl-wrap">
    <div v-if="showModeSwitch" class="td-ddl-toolbar">
      <el-button-group>
        <el-button
          size="small"
          :type="mode === 'changes' ? 'primary' : 'default'"
          @click="emit('update:mode', 'changes')"
        >
          变更 DDL
        </el-button>
        <el-button
          size="small"
          :type="mode === 'full' ? 'primary' : 'default'"
          @click="emit('update:mode', 'full')"
        >
          完整 DDL
        </el-button>
      </el-button-group>
      <span class="td-ddl-hint">
        {{ mode === 'changes'
          ? '保存时实际执行的结构变更 SQL'
          : '按当前设计结果生成，仅供查看和复制，保存时不会执行此 CREATE SQL' }}
      </span>
    </div>
    <pre class="td-ddl-code">{{ ddl }}</pre>
  </div>
</template>

<script setup lang="ts">
type DdlPreviewMode = 'changes' | 'full'

defineProps<{
  ddl: string
  mode: DdlPreviewMode
  showModeSwitch: boolean
}>()

const emit = defineEmits<{
  'update:mode': [value: DdlPreviewMode]
}>()
</script>

<style scoped>
.td-ddl-toolbar {
  display: flex;
  align-items: center;
  gap: 12px;
  padding-bottom: 8px;
  margin-bottom: 8px;
  border-bottom: 1px solid var(--el-border-color-lighter);
}

.td-ddl-hint {
  color: var(--el-text-color-secondary);
  font-size: 12px;
  line-height: 1.4;
}
</style>
