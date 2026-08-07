import { computed, onBeforeUnmount, ref, watch, type Ref } from 'vue'

export function useStreamingText(source: Ref<string>, interval = 16) {
  const displayText = ref('')
  let timer: ReturnType<typeof setInterval> | null = null

  function stop() {
    if (timer) {
      clearInterval(timer)
      timer = null
    }
  }

  function flush() {
    stop()
    displayText.value = source.value
  }

  watch(
    source,
    value => {
      stop()
      if (displayText.value.length > value.length || !value.startsWith(displayText.value)) {
        displayText.value = ''
      }
      timer = setInterval(() => {
        if (displayText.value.length >= value.length) {
          stop()
          return
        }
        displayText.value = value.slice(0, displayText.value.length + 1)
      }, interval)
    },
    { immediate: true }
  )

  onBeforeUnmount(stop)

  return { displayText, flush, stop }
}

export function usePulseAnimation(element: Ref<HTMLElement | undefined>) {
  function pulse(duration = 900) {
    const el = element.value
    if (!el) return
    el.classList.add('ai-pulse-once')
    window.setTimeout(() => el.classList.remove('ai-pulse-once'), duration)
  }

  return { pulse }
}

export function useSkeletonLoader(loading: Ref<boolean>) {
  const skeletonClass = computed(() => ({
    'ai-skeleton-active': loading.value
  }))

  return { skeletonClass }
}
