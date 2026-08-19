<template>
  <span class="db-icon" :style="styleObj" :data-icon-key="resolved.iconKey">
    <img
      v-if="iconSrc"
      class="db-icon__image"
      :src="iconSrc"
      :width="props.size"
      :height="props.size"
      alt=""
      aria-hidden="true"
      draggable="false"
      @error="handleImageError"
    />
  </span>
</template>

<script setup lang="ts">
import { computed, ref } from 'vue'
import {
  GENERIC_DATABASE_PRESENTATION,
  resolveDatabaseIconAsset,
  resolveDatabasePresentation,
} from '../catalog/databasePresentation'
import { useUiStore } from '../stores/ui'

const ui = useUiStore()

const props = withDefaults(defineProps<{
  dbType?: string
  iconKey?: string
  size?: number
}>(), { dbType: '', iconKey: '', size: 16 })

// @ts-ignore Vite augments import.meta with the asset glob API at build time.
const iconUrls = import.meta.glob('../assets/icons/{db,database}/*.{svg,png,webp}', {
  query: '?url',
  import: 'default',
  eager: true,
}) as Record<string, string>

const resolved = computed(() => resolveDatabasePresentation(props.dbType, props.iconKey))
const theme = computed(() => ui.theme === 'dark' ? 'dark' : 'light')
const desiredAsset = computed(() => resolveDatabaseIconAsset(resolved.value, theme.value))
const failedUrl = ref('')

function iconUrl(assetPath: string): string {
  return iconUrls[`../assets/icons/${assetPath}`] ?? ''
}

const genericIconUrl = iconUrl(resolveDatabaseIconAsset(GENERIC_DATABASE_PRESENTATION, 'light'))

const iconSrc = computed(() => {
  const desiredUrl = iconUrl(desiredAsset.value)
  if (desiredUrl && desiredUrl !== failedUrl.value) return desiredUrl
  return genericIconUrl
})

function handleImageError(): void {
  if (iconSrc.value && iconSrc.value !== genericIconUrl) {
    failedUrl.value = iconSrc.value
  }
}

const styleObj = computed(() => ({
  display: 'inline-flex',
  alignItems: 'center',
  justifyContent: 'center',
  width: `${props.size}px`,
  height: `${props.size}px`,
  lineHeight: 0,
  flexShrink: 0,
}))
</script>

<style scoped>
.db-icon {
  vertical-align: middle;
}
.db-icon__image {
  display: block;
  width: 100%;
  height: 100%;
  object-fit: contain;
}
</style>
