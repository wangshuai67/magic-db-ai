<template>
  <div class="settings-section card">
    <h3 class="section-title">{{ t('settings.sections.safety') }}</h3>
    <div class="setting-row">
      <div class="setting-label">
        <div class="setting-name">{{ t('settings.safety.serverGuard') }}</div>
        <div class="setting-desc">{{ t('settings.safety.serverGuardDesc') }}</div>
      </div>
      <el-switch v-model="serverGuardEnabled" :loading="serverSafetyLoading" @change="onServerGuardChange" />
    </div>
    <div class="setting-row">
      <div class="setting-label">
        <div class="setting-name">{{ t('settings.safety.readOnly') }}</div>
        <div class="setting-desc">{{ t('settings.safety.readOnlyDesc') }}</div>
      </div>
      <el-switch v-model="serverReadOnlyDefault" :loading="serverSafetyLoading" @change="onServerReadOnlyChange" />
    </div>
    <el-divider />
    <div class="setting-row">
      <div class="setting-label">
        <div class="setting-name">{{ t('settings.safety.prodProtection') }}</div>
        <div class="setting-desc">
          {{ t('settings.safety.prodProtectionDescPrefix') }} <span class="env-chip" data-env="PROD">PROD</span> {{ t('settings.safety.prodProtectionDescSuffix') }}
        </div>
      </div>
      <el-switch v-model="ui.prodProtection" />
    </div>
    <div class="setting-row">
      <div class="setting-label">
        <div class="setting-name">{{ t('settings.safety.dangerousConfirm') }}</div>
        <div class="setting-desc">{{ t('settings.safety.dangerousConfirmDesc') }}</div>
      </div>
      <el-radio-group v-model="ui.dangerousSqlConfirm">
        <el-radio-button label="always">{{ t('settings.safety.always') }}</el-radio-button>
        <el-radio-button label="prod-only">{{ t('settings.safety.prodOnly') }}</el-radio-button>
        <el-radio-button label="never">{{ t('settings.safety.never') }}</el-radio-button>
      </el-radio-group>
    </div>
    <el-alert
      type="warning"
      :closable="false"
      show-icon
      :title="t('settings.safety.warningTitle')"
      :description="t('settings.safety.warningDesc')"
    />
  </div>
</template>

<script setup lang="ts">
import { ref } from 'vue'
import { ElMessage } from 'element-plus'
import { useI18n } from 'vue-i18n'
import { getSqlSafetySettings, updateSqlSafetySettings } from '../../api/settings'
import { useUiStore } from '../../stores/ui'

const { t } = useI18n()
const ui = useUiStore()

const serverGuardEnabled = ref(false)
const serverReadOnlyDefault = ref(false)
const serverSafetyLoading = ref(false)

async function loadServerSafety() {
  try {
    const res = await getSqlSafetySettings()
    const data = (res as any)?.data ?? res
    serverGuardEnabled.value = data.guardEnabled ?? false
    serverReadOnlyDefault.value = data.readOnlyDefault ?? false
  } catch { /* ignore */ }
}

async function onServerGuardChange(val: boolean | string | number) {
  serverSafetyLoading.value = true
  try {
    await updateSqlSafetySettings({ guardEnabled: val as boolean })
    ElMessage.success(t(val ? 'settings.messages.safetyGuardEnabled' : 'settings.messages.safetyGuardDisabled'))
  } catch { ElMessage.error(t('settings.messages.setFailed')) }
  serverSafetyLoading.value = false
}

async function onServerReadOnlyChange(val: boolean | string | number) {
  serverSafetyLoading.value = true
  try {
    await updateSqlSafetySettings({ readOnlyDefault: val as boolean })
    ElMessage.success(t(val ? 'settings.messages.readOnlyEnabled' : 'settings.messages.readOnlyDisabled'))
  } catch { ElMessage.error(t('settings.messages.setFailed')) }
  serverSafetyLoading.value = false
}

loadServerSafety()
</script>

<style scoped>
.card {
  background: var(--bg-panel);
  border: 1px solid var(--border-color);
  border-radius: 10px;
  box-shadow: var(--shadow-soft);
}
.settings-section {
  padding: 18px 20px;
  max-width: 900px;
}
.section-title {
  margin: 0 0 16px;
  font-size: 16px;
  font-weight: 600;
  color: var(--text-primary);
}
.setting-row {
  display: grid;
  grid-template-columns: 1fr auto auto;
  align-items: center;
  gap: 16px;
  padding: 14px 0;
  border-bottom: 1px dashed color-mix(in srgb, var(--border-color) 60%, transparent);
}
.setting-row:last-child {
  border-bottom: none;
}
.setting-label {
  min-width: 0;
}
.setting-name {
  font-size: 13px;
  font-weight: 600;
  color: var(--text-primary);
}
.setting-desc {
  font-size: 11px;
  color: var(--text-muted);
  margin-top: 4px;
  line-height: 1.5;
}
.env-chip {
  display: inline-flex;
  padding: 1px 6px;
  border-radius: 3px;
  font-size: 10px;
  font-weight: 700;
  letter-spacing: 0.06em;
  font-family: ui-monospace, Consolas, monospace;
  background: color-mix(in srgb, var(--danger) 18%, transparent);
  color: color-mix(in srgb, var(--danger) 82%, var(--text-primary));
}
</style>
