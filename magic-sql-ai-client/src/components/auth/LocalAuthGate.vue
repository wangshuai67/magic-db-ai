<template>
  <div class="auth-shell">
    <section class="auth-panel">
      <div class="auth-brand">
        <img src="../../assets/image/logo.png" alt="MagicDB Studio" class="auth-logo" />
        <div>
          <h1>{{ title }}</h1>
          <p>{{ workspaceName }}</p>
          <p class="auth-version">{{ APP_VERSION_LABEL }}</p>
        </div>
      </div>

      <div v-if="isError" class="auth-error-state">
        <el-alert
          :title="session.authError || translateOr('common.authInitFailed', '认证初始化失败')"
          type="error"
          :closable="false"
          show-icon
        />
        <el-button type="primary" size="large" class="submit-btn" :loading="submitting" @click="retry">
          {{ translateOr('common.retryConnection', '重试连接') }}
        </el-button>
      </div>

      <el-form
        v-else
        ref="formRef"
        :model="form"
        :rules="rules"
        label-position="top"
        class="auth-form"
        @submit.prevent="submit"
      >
        <div class="login-user">
          <span class="login-avatar">{{ session.userInitials }}</span>
          <div>
            <strong>{{ displayName }}</strong>
            <small>{{ translateOrWith('common.accountLabel', '账号：{username}', { username: form.username }) }}</small>
          </div>
        </div>

        <template v-if="isSetup">
          <section class="setup-section">
            <div class="section-head">
              <span>访问保护</span>
              <el-switch
                v-model="protectWithPassword"
                active-text="设置密码"
                inactive-text="跳过"
                @change="onProtectionChange"
              />
            </div>

            <template v-if="protectWithPassword">
              <el-form-item label="密码" prop="password">
                <el-input
                  v-model="form.password"
                  type="password"
                  autocomplete="new-password"
                  size="large"
                  show-password
                  @keyup.enter="submit"
                />
              </el-form-item>

              <el-form-item label="确认密码" prop="confirmPassword">
                <el-input
                  v-model="form.confirmPassword"
                  type="password"
                  autocomplete="new-password"
                  size="large"
                  show-password
                  @keyup.enter="submit"
                />
              </el-form-item>
            </template>
          </section>

          <section class="setup-section">
            <div class="section-head">
              <span>外观</span>
            </div>

            <div class="theme-choice-row">
              <button
                v-for="option in themeOptions"
                :key="option.value"
                type="button"
                class="theme-choice"
                :class="{ active: ui.themeMode === option.value }"
                @click="ui.applyTheme(option.value)"
              >
                <el-icon><component :is="option.icon" /></el-icon>
                <span>{{ option.label }}</span>
              </button>
            </div>

            <div class="accent-row">
              <button
                v-for="color in accentOptions"
                :key="color.value"
                type="button"
                class="accent-swatch"
                :class="{ active: ui.accentColor === color.value }"
                :data-accent="color.value"
                :aria-label="color.label"
                :title="color.label"
                @click="ui.applyAccent(color.value)"
              >
                <el-icon v-if="ui.accentColor === color.value"><Check /></el-icon>
              </button>
            </div>
          </section>

          <div class="setup-actions">
            <el-button
              v-if="protectWithPassword"
              size="large"
              class="secondary-btn"
              :loading="submitting"
              @click="completeSetup(false)"
            >
              暂不设置，直接进入
            </el-button>
            <el-button type="primary" size="large" class="submit-btn" :loading="submitting" @click="submit">
              {{ protectWithPassword ? '设置密码并进入' : '直接进入' }}
            </el-button>
          </div>
        </template>

        <template v-else>
          <el-form-item label="密码" prop="password">
            <el-input
              v-model="form.password"
              type="password"
              autocomplete="current-password"
              size="large"
              show-password
              @keyup.enter="submit"
            />
          </el-form-item>

          <el-button type="primary" size="large" class="submit-btn" :loading="submitting" @click="submit">
            解锁
          </el-button>
        </template>
      </el-form>
    </section>
  </div>
</template>

<script setup lang="ts">
import { Check, Monitor, Moon, Sunny } from '@element-plus/icons-vue'
import { computed, reactive, ref, watch } from 'vue'
import { translateOr, translateOrWith } from '../../utils/i18nText'
import { ElMessage, type FormInstance, type FormRules } from 'element-plus'
import { useSessionStore } from '../../stores/session'
import { useUiStore, type AccentColor, type UiThemeMode } from '../../stores/ui'
import { APP_VERSION_LABEL } from '../../constants/appMeta'

const session = useSessionStore()
const ui = useUiStore()
const formRef = ref<FormInstance>()
const submitting = ref(false)
const protectWithPassword = ref(false)

const form = reactive({
  username: 'admin',
  displayName: '本地管理员',
  workspaceName: '本地工作区',
  password: '',
  confirmPassword: ''
})

const themeOptions: { value: UiThemeMode; label: string; icon: typeof Monitor }[] = [
  { value: 'auto', label: '跟随系统', icon: Monitor },
  { value: 'dark', label: '深色', icon: Moon },
  { value: 'light', label: '浅色', icon: Sunny }
]

const accentOptions: { value: AccentColor; label: string }[] = [
  { value: 'blue', label: '蓝色' },
  { value: 'cyan', label: '青色' },
  { value: 'green', label: '绿色' },
  { value: 'amber', label: '琥珀' },
  { value: 'purple', label: '紫色' },
  { value: 'pink', label: '粉色' },
  { value: 'red', label: '红色' }
]

const isSetup = computed(() => session.authMode === 'setup')
const isError = computed(() => session.authMode === 'error')
const title = computed(() => {
  if (isError.value) return '连接本地服务失败'
  return isSetup.value ? '首次使用向导' : '解锁 MagicDB Studio'
})
const workspaceName = computed(() => isSetup.value ? form.workspaceName : session.currentWorkspace.name || '本地工作区')
const displayName = computed(() => isSetup.value ? form.displayName : session.user.name)

const rules = computed<FormRules>(() => ({
  password: [
    {
      validator: (_rule, value, callback) => {
        if (isSetup.value && !protectWithPassword.value) {
          callback()
          return
        }
        if (!value) {
          callback(new Error('请输入密码'))
          return
        }
        if (isSetup.value && value.length < 4) {
          callback(new Error('密码至少 4 位'))
          return
        }
        callback()
      },
      trigger: 'blur'
    }
  ],
  confirmPassword: [
    {
      validator: (_rule, value, callback) => {
        if (!isSetup.value || !protectWithPassword.value) {
          callback()
          return
        }
        if (!value) {
          callback(new Error('请再次输入密码'))
          return
        }
        if (value !== form.password) callback(new Error('两次输入的密码不一致'))
        else callback()
      },
      trigger: 'blur'
    }
  ]
}))

watch(
  () => session.authStatus,
  (status) => {
    if (!status) return
    form.username = status.username || 'admin'
    form.displayName = isSetup.value ? '本地管理员' : status.displayName || '本地管理员'
    form.workspaceName = isSetup.value ? '本地工作区' : status.workspace?.name || '本地工作区'
  },
  { immediate: true }
)

function onProtectionChange(value: string | number | boolean) {
  if (!value) {
    form.password = ''
    form.confirmPassword = ''
    formRef.value?.clearValidate()
  }
}

async function submit() {
  if (submitting.value) return
  if (isSetup.value) {
    await completeSetup(protectWithPassword.value)
    return
  }

  await formRef.value?.validate()
  submitting.value = true
  try {
    await session.loginLocal({
      username: form.username,
      password: form.password
    })
    ElMessage.success('已解锁')
    form.password = ''
    form.confirmPassword = ''
  } finally {
    submitting.value = false
  }
}

async function completeSetup(withPassword: boolean) {
  if (submitting.value) return
  if (withPassword) {
    await formRef.value?.validate()
  } else {
    formRef.value?.clearValidate()
  }
  submitting.value = true
  try {
    await session.setupLocal({
      username: form.username,
      displayName: form.displayName,
      workspaceName: form.workspaceName,
      password: withPassword ? form.password : undefined
    })
    ElMessage.success(withPassword ? '本地管理员已创建' : '已进入本地工作区')
    form.password = ''
    form.confirmPassword = ''
  } finally {
    submitting.value = false
  }
}

async function retry() {
  if (submitting.value) return
  submitting.value = true
  try {
    await session.initializeAuth()
  } finally {
    submitting.value = false
  }
}
</script>

<style scoped>
.auth-shell {
  min-height: 100%;
  display: grid;
  place-items: center;
  padding: 24px;
  background:
    linear-gradient(135deg, color-mix(in srgb, var(--bg-app) 94%, #0f766e), transparent 42%),
    linear-gradient(315deg, color-mix(in srgb, var(--bg-elevated) 88%, #7c3aed), transparent 46%),
    var(--bg-app);
}

.auth-panel {
  width: min(460px, 100%);
  padding: 28px;
  border: 1px solid var(--border-color);
  border-radius: 8px;
  background: color-mix(in srgb, var(--bg-panel) 94%, transparent);
  box-shadow: 0 18px 48px color-mix(in srgb, #000 20%, transparent);
}

.auth-brand {
  display: flex;
  align-items: center;
  gap: 14px;
  margin-bottom: 24px;
}

.auth-logo {
  width: 44px;
  height: 44px;
  border-radius: 8px;
}

.auth-brand h1 {
  margin: 0;
  font-size: 20px;
  font-weight: 700;
  color: var(--text-primary);
}

.auth-brand p {
  margin: 5px 0 0;
  font-size: 13px;
  color: var(--text-secondary);
}

.auth-brand .auth-version {
  margin: 2px 0 0;
  font-size: 12px;
  color: var(--text-muted, var(--text-secondary));
  opacity: 0.8;
}

.auth-form {
  display: grid;
  gap: 12px;
}

.auth-error-state {
  display: grid;
  gap: 16px;
}

.login-user {
  display: flex;
  align-items: center;
  gap: 12px;
  padding: 10px 12px;
  border: 1px solid color-mix(in srgb, var(--border-color) 70%, transparent);
  border-radius: 8px;
  background: var(--bg-elevated);
}

.login-avatar {
  width: 34px;
  height: 34px;
  border-radius: 50%;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  background: var(--accent-gradient);
  color: #fff;
  font-size: 12px;
  font-weight: 700;
}

.login-user strong,
.login-user small {
  display: block;
}

.login-user strong {
  color: var(--text-primary);
  font-size: 14px;
}

.login-user small {
  margin-top: 2px;
  color: var(--text-muted);
  font-size: 12px;
}

.setup-section {
  display: grid;
  gap: 12px;
  padding: 12px;
  border: 1px solid color-mix(in srgb, var(--border-color) 72%, transparent);
  border-radius: 8px;
  background: color-mix(in srgb, var(--bg-elevated) 76%, transparent);
}

.section-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  color: var(--text-primary);
  font-size: 13px;
  font-weight: 700;
}

.theme-choice-row {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 8px;
}

.theme-choice {
  height: 34px;
  border: 1px solid var(--border-color);
  border-radius: 6px;
  background: var(--bg-panel);
  color: var(--text-secondary);
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
  cursor: pointer;
}

.theme-choice:hover,
.theme-choice.active {
  color: var(--text-primary);
  border-color: color-mix(in srgb, var(--accent) 56%, var(--border-color));
  background: color-mix(in srgb, var(--accent) 12%, var(--bg-panel));
}

.accent-row {
  display: grid;
  grid-template-columns: repeat(7, 1fr);
  gap: 8px;
}

.accent-swatch {
  height: 28px;
  border: 1px solid color-mix(in srgb, #fff 40%, transparent);
  border-radius: 6px;
  cursor: pointer;
  color: #fff;
  display: inline-flex;
  align-items: center;
  justify-content: center;
}

.accent-swatch.active {
  outline: 2px solid color-mix(in srgb, var(--accent) 70%, #fff);
  outline-offset: 2px;
}

.accent-swatch[data-accent='blue'] { background: #3b82f6; }
.accent-swatch[data-accent='cyan'] { background: #06b6d4; }
.accent-swatch[data-accent='green'] { background: #10b981; }
.accent-swatch[data-accent='amber'] { background: #f59e0b; }
.accent-swatch[data-accent='purple'] { background: #8b5cf6; }
.accent-swatch[data-accent='pink'] { background: #ec4899; }
.accent-swatch[data-accent='red'] { background: #ef4444; }

.setup-actions {
  display: grid;
  gap: 8px;
}

.submit-btn,
.secondary-btn {
  width: 100%;
  margin-top: 4px;
}
</style>
