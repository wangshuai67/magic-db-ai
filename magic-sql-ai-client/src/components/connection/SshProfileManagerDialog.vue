<template>
  <el-dialog
    :model-value="visible"
    title="SSH 配置管理"
    width="880px"
    class="tool-form-dialog ssh-profile-manager-dialog"
    append-to-body
    destroy-on-close
    @update:model-value="$emit('update:visible', $event)"
  >
    <div class="ssh-profile-toolbar">
      <el-button type="primary" class="dlg-btn" @click="openCreateForm">新建配置</el-button>
      <el-button class="dlg-btn" :loading="loading" @click="fetchProfiles">刷新</el-button>
    </div>

    <el-table v-loading="loading" :data="profiles" class="ssh-profile-table" size="default">
      <el-table-column prop="name" label="名称" min-width="140" show-overflow-tooltip />
      <el-table-column label="主机" min-width="180" show-overflow-tooltip>
        <template #default="{ row }">
          <span class="ssh-profile-host">{{ row.host }}:{{ row.port }}</span>
        </template>
      </el-table-column>
      <el-table-column prop="username" label="用户名" min-width="100" show-overflow-tooltip />
      <el-table-column label="认证方式" width="90" align="center">
        <template #default="{ row }">
          <el-tag size="small" effect="plain">{{ authTypeLabel(row.authType) }}</el-tag>
        </template>
      </el-table-column>
      <el-table-column label="超时(秒)" width="90" align="center">
        <template #default="{ row }">{{ row.timeout ?? '-' }}</template>
      </el-table-column>
      <el-table-column label="使用次数" width="90" align="center">
        <template #default="{ row }">
          <el-tag
            size="small"
            class="ssh-profile-usage"
            :type="row.usageCount > 0 ? 'warning' : 'info'"
            effect="plain"
          >{{ row.usageCount ?? 0 }}</el-tag>
        </template>
      </el-table-column>
      <el-table-column label="操作" width="210" fixed="right">
        <template #default="{ row }">
          <el-button size="small" type="primary" link @click="onSelect(row)">选择</el-button>
          <el-button size="small" type="primary" link @click="openEditForm(row)">编辑</el-button>
          <el-button size="small" type="danger" link @click="onDelete(row)">删除</el-button>
        </template>
      </el-table-column>
      <template #empty>
        <el-empty description="暂无 SSH 配置，点击「新建配置」创建" :image-size="80" />
      </template>
    </el-table>
  </el-dialog>

  <el-dialog
    :model-value="formVisible"
    :title="editingId === null ? '新建 SSH 配置' : '编辑 SSH 配置'"
    width="560px"
    class="tool-form-dialog ssh-profile-form-dialog"
    append-to-body
    destroy-on-close
    @update:model-value="formVisible = $event"
  >
    <el-form label-width="90px" size="default">
      <el-form-item label="名称" required>
        <el-input v-model="form.name" placeholder="例如：生产跳板机" />
      </el-form-item>
      <el-form-item label="SSH 主机" required>
        <el-input v-model="form.host" placeholder="SSH 服务器地址" />
      </el-form-item>
      <el-form-item label="SSH 端口" required>
        <el-input-number v-model="form.port" :min="1" :max="65535" style="width: 140px" />
      </el-form-item>
      <el-form-item label="用户名" required>
        <el-input v-model="form.username" placeholder="登录用户名" />
      </el-form-item>
      <el-form-item label="认证方式">
        <el-radio-group v-model="form.authType">
          <el-radio value="password">密码</el-radio>
          <el-radio value="key">私钥</el-radio>
        </el-radio-group>
      </el-form-item>
      <el-form-item v-if="form.authType === 'password'" label="SSH 密码">
        <el-input
          v-model="form.password"
          type="password"
          show-password
          :placeholder="editingHasPassword ? '已保存，留空则保持不变' : '请输入 SSH 密码'"
        />
      </el-form-item>
      <template v-else>
        <el-form-item label="私钥">
          <el-input
            v-model="form.privateKey"
            type="textarea"
            :rows="5"
            :placeholder="editingHasPrivateKey ? '已保存，留空则保持不变' : '粘贴 PEM 格式私钥'"
          />
        </el-form-item>
        <el-form-item label="私钥口令">
          <el-input
            v-model="form.passphrase"
            type="password"
            show-password
            :placeholder="editingHasPassphrase ? '已保存，留空则保持不变' : '无口令留空'"
          />
        </el-form-item>
      </template>
      <el-form-item label="超时(秒)">
        <el-input-number v-model="form.timeout" :min="1" :max="600" style="width: 140px" />
      </el-form-item>
    </el-form>
    <template #footer>
      <div class="dlg-footer">
        <div class="ssh-profile-form-hint">编辑时密钥字段留空表示保留已保存的值</div>
        <div class="dlg-footer-right">
          <el-button class="dlg-btn" @click="formVisible = false">取消</el-button>
          <el-button
            type="primary"
            class="dlg-btn"
            :loading="saving"
            :disabled="saveDisabled"
            @click="onSave"
          >保存</el-button>
        </div>
      </div>
    </template>
  </el-dialog>
</template>

<script setup lang="ts">
import { computed, reactive, ref, watch } from 'vue'
import { ElMessage, ElMessageBox } from 'element-plus'
import { useSshProfiles } from '../../composables/useSshProfiles'
import type { SshAuthType, SshProfile, SshProfilePayload } from '../../api/ssh-profile'

// 契约：v-model:visible 控制显隐；@select(profile) 把选中的配置回传给调用方
// （供连接表单按 sshProfileId 引用共享配置时使用）。
const props = defineProps<{
  visible: boolean
}>()

const emit = defineEmits<{
  'update:visible': [val: boolean]
  select: [profile: SshProfile]
}>()

const { profiles, loading, saving, fetchProfiles, createProfile, updateProfile, removeProfile } =
  useSshProfiles()

watch(
  () => props.visible,
  (v) => {
    if (v) fetchProfiles()
  },
  { immediate: true }
)

const formVisible = ref(false)
const editingId = ref<number | null>(null)
const editingHasPassword = ref(false)
const editingHasPrivateKey = ref(false)
const editingHasPassphrase = ref(false)

const form = reactive({
  name: '',
  host: '',
  port: 22,
  username: '',
  authType: 'password' as SshAuthType,
  password: '',
  privateKey: '',
  passphrase: '',
  timeout: 10
})

const saveDisabled = computed(
  () => !form.name.trim() || !form.host.trim() || !form.username.trim()
)

function authTypeLabel(authType: SshAuthType) {
  return authType === 'key' ? '私钥' : '密码'
}

function resetForm() {
  form.name = ''
  form.host = ''
  form.port = 22
  form.username = ''
  form.authType = 'password'
  form.password = ''
  form.privateKey = ''
  form.passphrase = ''
  form.timeout = 10
}

function openCreateForm() {
  editingId.value = null
  editingHasPassword.value = false
  editingHasPrivateKey.value = false
  editingHasPassphrase.value = false
  resetForm()
  formVisible.value = true
}

function openEditForm(profile: SshProfile) {
  editingId.value = profile.id
  editingHasPassword.value = Boolean(profile.hasPassword)
  editingHasPrivateKey.value = Boolean(profile.hasPrivateKey)
  editingHasPassphrase.value = Boolean(profile.hasPassphrase)
  form.name = profile.name
  form.host = profile.host
  form.port = profile.port || 22
  form.username = profile.username
  form.authType = profile.authType === 'key' ? 'key' : 'password'
  // 明文 secret 不回显：留空提交即保留已保存值
  form.password = ''
  form.privateKey = ''
  form.passphrase = ''
  form.timeout = profile.timeout || 10
  formVisible.value = true
}

function buildPayload(): SshProfilePayload {
  const payload: SshProfilePayload = {
    name: form.name.trim(),
    host: form.host.trim(),
    port: form.port,
    username: form.username.trim(),
    authType: form.authType,
    timeout: form.timeout
  }
  if (form.authType === 'password') {
    payload.password = form.password
  } else {
    payload.privateKey = form.privateKey
    payload.passphrase = form.passphrase
  }
  return payload
}

async function onSave() {
  if (saveDisabled.value) return
  const payload = buildPayload()
  try {
    if (editingId.value === null) {
      await createProfile(payload)
      ElMessage.success('SSH 配置已创建')
    } else {
      await updateProfile(editingId.value, payload)
      ElMessage.success('SSH 配置已更新')
    }
    formVisible.value = false
  } catch {
    // 错误已由全局通知提示，保留表单供用户修正后重试
  }
}

function extractErrorMessage(err: unknown, fallback: string): string {
  const anyErr = err as any
  return anyErr?.response?.data?.message || anyErr?.message || fallback
}

async function onDelete(profile: SshProfile) {
  try {
    await ElMessageBox.confirm(
      `确定删除 SSH 配置「${profile.name}」吗？`,
      '删除确认',
      { type: 'warning', confirmButtonText: '删除', cancelButtonText: '取消' }
    )
  } catch {
    return // 用户取消
  }
  try {
    await removeProfile(profile.id)
    ElMessage.success('SSH 配置已删除')
  } catch (err) {
    // 409：仍被数据源引用，直接展示后端返回的说明
    ElMessage.error(extractErrorMessage(err, '删除失败'))
  }
}

function onSelect(profile: SshProfile) {
  emit('select', profile)
  emit('update:visible', false)
}
</script>

<style scoped>
.ssh-profile-toolbar {
  display: flex;
  gap: 8px;
  margin-bottom: 12px;
}

.ssh-profile-table {
  width: 100%;
}

.ssh-profile-host {
  font-family: monospace;
}

.dlg-footer {
  display: flex;
  align-items: center;
  justify-content: space-between;
}

.dlg-footer-right {
  display: flex;
  gap: 8px;
}

.ssh-profile-form-hint {
  font-size: 12px;
  color: var(--el-text-color-secondary);
}
</style>
