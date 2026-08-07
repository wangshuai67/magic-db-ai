<template>
  <span class="d-icon" :style="styleObj" v-html="svgHtml" />
</template>

<script setup lang="ts">
import { computed } from 'vue'

const props = withDefaults(defineProps<{
  name: string
  size?: number
}>(), { size: 16 })

// @ts-ignore vite glob import
const icons: Record<string, string> = import.meta.glob('../assets/icons/*.svg', { as: 'raw', eager: true })

const svgHtml = computed(() => {
  const key = `../assets/icons/${props.name}.svg`
  let raw = icons[key] as string | undefined
  if (!raw) return ''
  raw = raw.replace(/width="\d+"/, `width="${props.size}"`)
  raw = raw.replace(/height="\d+"/, `height="${props.size}"`)
  return raw
})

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
