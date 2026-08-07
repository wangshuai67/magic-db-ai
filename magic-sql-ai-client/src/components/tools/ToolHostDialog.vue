<template>
  <el-dialog
    :model-value="modelValue"
    :width="width"
    :top="top"
    :fullscreen="fullscreen"
    destroy-on-close
    append-to-body
    class="tool-host-dialog tool-form-dialog"
    :class="[
      `tool-host-dialog--padding-${padding}`,
      `tool-host-dialog--layout-${layout}`,
      `tool-host-dialog--scroll-${scroll}`
    ]"
    @update:model-value="$emit('update:modelValue', $event)"
  >
    <template #header>
      <DialogFullscreenHeader v-model:fullscreen="fullscreen" :title="title" />
    </template>

    <div class="tool-host-dialog__body">
      <slot />
    </div>
  </el-dialog>
</template>

<script setup lang="ts">
import { ref, watch } from 'vue'
import DialogFullscreenHeader from './DialogFullscreenHeader.vue'

const props = withDefaults(defineProps<{
  modelValue: boolean
  title: string
  width?: string
  top?: string
  padding?: 'none' | 'compact' | 'standard'
  layout?: 'form' | 'table' | 'workspace'
  scroll?: 'host' | 'content' | 'none'
}>(), {
  width: '88vw',
  top: '5vh',
  padding: 'standard',
  layout: 'form',
  scroll: 'host'
})

defineEmits<{
  'update:modelValue': [val: boolean]
}>()

const fullscreen = ref(false)

watch(() => props.modelValue, (visible) => {
  if (!visible) fullscreen.value = false
})
</script>

<style>
.tool-host-dialog {
  max-width: 1280px;
}

.tool-host-dialog .el-dialog__body {
  box-sizing: border-box;
  height: min(760px, calc(86vh - 56px));
  padding: 0;
  overflow: hidden;
}

.tool-host-dialog.is-fullscreen {
  max-width: none;
}

.tool-host-dialog.is-fullscreen .el-dialog__body {
  height: calc(100vh - 56px);
}
</style>

<style scoped>
.tool-host-dialog__body {
  box-sizing: border-box;
  width: 100%;
  height: 100%;
  min-height: 0;
}

.tool-host-dialog--padding-standard .tool-host-dialog__body {
  padding: 12px;
}

.tool-host-dialog--padding-compact .tool-host-dialog__body {
  padding: 8px;
}

.tool-host-dialog--padding-none .tool-host-dialog__body {
  padding: 0;
}

.tool-host-dialog--scroll-host .tool-host-dialog__body {
  overflow: auto;
}

.tool-host-dialog--scroll-content .tool-host-dialog__body,
.tool-host-dialog--scroll-none .tool-host-dialog__body {
  overflow: hidden;
}

.tool-host-dialog--layout-table .tool-host-dialog__body,
.tool-host-dialog--layout-workspace .tool-host-dialog__body {
  display: flex;
  flex-direction: column;
}

.tool-host-dialog__body > :deep(*) {
  min-width: 0;
  min-height: 0;
}

.tool-host-dialog--scroll-content .tool-host-dialog__body > :deep(*) {
  flex: 1 1 auto;
  height: 100%;
  overflow: auto;
}

.tool-host-dialog--layout-workspace .tool-host-dialog__body > :deep(*) {
  flex: 1 1 auto;
  height: 100%;
}
</style>
