<template>
  <div class="dialog-fs-header">
    <span class="dialog-fs-title">{{ title }}</span>
    <el-tooltip :content="fullscreen ? translateOr('toolMarket.fullscreenExit', '退出全屏') : translateOr('toolMarket.fullscreenEnter', '全屏')" placement="bottom">
      <el-button
        circle
        text
        class="dialog-fs-btn"
        :aria-label="fullscreen ? translateOr('toolMarket.fullscreenExit', '退出全屏') : translateOr('toolMarket.fullscreenEnter', '全屏')"
        @click="$emit('update:fullscreen', !fullscreen)"
      >
        <DIcon :name="fullscreen ? 'fullscreen_exit' : 'fullscreen'" :size="15" />
      </el-button>
    </el-tooltip>
  </div>
</template>

<script setup lang="ts">
import DIcon from '../DIcon.vue'
import { translateOr } from '../../utils/i18nText'

defineProps<{
  title: string
  fullscreen: boolean
}>()

defineEmits<{
  'update:fullscreen': [val: boolean]
}>()
</script>

<style scoped>
.dialog-fs-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  min-width: 0;
  padding-right: 34px;
}
.dialog-fs-title {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-size: 16px;
  font-weight: 600;
  color: var(--text-primary);
}
.dialog-fs-btn {
  flex: 0 0 auto;
}
</style>
