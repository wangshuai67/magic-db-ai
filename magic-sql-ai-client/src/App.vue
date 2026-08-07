<template>
  <el-config-provider :locale="elementLocale">
    <div class="app-root" @contextmenu.prevent="onGlobalContextMenu">
      <ParticleBackground />
      <LocalAuthGate v-if="session.needsAuth || session.authFailed" />
      <StartupWorkbenchShell v-else-if="!session.authReady" />
      <router-view v-else />
    </div>
  </el-config-provider>
</template>

<script setup lang="ts">
import { computed, onMounted } from 'vue'
import ParticleBackground from './components/ParticleBackground.vue'
import LocalAuthGate from './components/auth/LocalAuthGate.vue'
import StartupWorkbenchShell from './components/StartupWorkbenchShell.vue'
import { getElementPlusLocale } from './i18n'
import { useSessionStore } from './stores/session'
import { useUiStore } from './stores/ui'
import { recoverActiveImportTasks } from './api/import-task'
import { recoverActiveDriverDownloadTasks } from './api/driver'

const ui = useUiStore()
const session = useSessionStore()
const elementLocale = computed(() => getElementPlusLocale(ui.locale))

onMounted(() => {
  session.initializeAuth()
  // renderer 启动时各恢复器只调用一次；内部静默失败，且不等待网络请求完成。
  void recoverActiveImportTasks()
  void recoverActiveDriverDownloadTasks()
})

function onGlobalContextMenu(e: MouseEvent) {
  // Allow Monaco editor's own context menu — Monaco uses a shadow-like overlay
  // and handles contextmenu internally. The monaco-editor element or its
  // children should not be blocked.
  const target = e.target as HTMLElement
  if (target?.closest('.monaco-editor')) return
}
</script>

<style>
* {
  margin: 0;
  padding: 0;
  box-sizing: border-box;
}

html, body, #app {
  height: 100%;
  font-family: var(--font-sans);
  background: var(--bg-app);
  color: var(--text-primary);
}

button, input, optgroup, select, textarea {
  font-family: inherit;
}

.app-root {
  height: 100%;
}

</style>
