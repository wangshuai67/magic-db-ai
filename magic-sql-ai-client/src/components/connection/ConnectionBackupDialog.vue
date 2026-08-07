<template>
  <el-dialog
    :model-value="visible"
    title="连接备份"
    width="640px"
    class="tool-form-dialog connection-backup-dialog"
    append-to-body
    destroy-on-close
    @update:model-value="$emit('update:visible', $event)"
  >
    <el-tabs v-model="activeTab" class="backup-tabs">
      <el-tab-pane label="导出备份" name="export">
        <el-form label-width="90px" size="default">
          <el-form-item label="备份口令" required>
            <el-input
              v-model="exportPassphrase"
              type="password"
              show-password
              placeholder="用于加密备份文件，恢复时需输入同一口令"
              data-testid="export-passphrase"
            />
          </el-form-item>
          <el-form-item label="确认口令" required>
            <el-input
              v-model="exportPassphraseConfirm"
              type="password"
              show-password
              placeholder="再次输入备份口令"
              data-testid="export-passphrase-confirm"
            />
          </el-form-item>
        </el-form>
        <el-alert
          v-if="exportMismatch"
          type="warning"
          :closable="false"
          title="两次输入的口令不一致"
          class="backup-alert"
          data-testid="export-mismatch-alert"
        />
        <el-alert
          type="info"
          :closable="false"
          title="备份文件包含全部连接（含密码，已用口令加密）以及本地收藏、分组与标签。口令遗忘将无法恢复，请妥善保管。"
          class="backup-alert"
        />
        <div class="backup-actions">
          <el-button
            type="primary"
            class="dlg-btn"
            :loading="exporting"
            :disabled="!canExport"
            data-testid="export-submit"
            @click="onExport"
          >导出备份</el-button>
        </div>
      </el-tab-pane>

      <el-tab-pane label="恢复备份" name="restore">
        <el-form label-width="90px" size="default">
          <el-form-item label="备份文件" required>
            <input
              type="file"
              accept=".magicdb-backup"
              class="backup-file-input"
              data-testid="restore-file-input"
              @change="onFileChange"
            />
          </el-form-item>
          <el-form-item label="备份口令" required>
            <el-input
              v-model="restorePassphrase"
              type="password"
              show-password
              placeholder="导出时设置的口令"
              data-testid="restore-passphrase"
            />
          </el-form-item>
        </el-form>

        <div class="backup-actions">
          <el-button
            class="dlg-btn"
            :loading="inspecting"
            :disabled="!canInspect"
            data-testid="inspect-submit"
            @click="onInspect"
          >预览内容</el-button>
        </div>

        <div v-if="inspectResult" class="backup-preview" data-testid="inspect-preview">
          <div class="backup-preview-summary">
            共 {{ inspectResult.connectionCount }} 个连接
            <template v-if="inspectResult.exportedAt">，导出于 {{ inspectResult.exportedAt }}</template>
          </div>
          <ul class="backup-preview-list">
            <li v-for="(conn, i) in inspectResult.connections" :key="i">
              {{ conn.name }}<span v-if="conn.dbType" class="backup-preview-dbtype">（{{ conn.dbType }}）</span>
            </li>
          </ul>
          <el-form label-width="90px" size="default" class="backup-strategy-form">
            <el-form-item label="冲突策略">
              <el-radio-group v-model="conflictStrategy" data-testid="conflict-strategy">
                <el-radio value="SKIP">跳过同名连接</el-radio>
                <el-radio value="RENAME">重命名后导入</el-radio>
                <el-radio value="OVERWRITE">覆盖同名连接</el-radio>
              </el-radio-group>
            </el-form-item>
          </el-form>
          <div class="backup-actions">
            <el-button
              type="primary"
              class="dlg-btn"
              :loading="restoring"
              :disabled="restoring"
              data-testid="restore-submit"
              @click="onRestore"
            >开始恢复</el-button>
          </div>
        </div>

        <div v-if="restoreResult" class="backup-result" data-testid="restore-result">
          <div class="backup-result-summary" data-testid="restore-result-summary">
            恢复完成：新增 {{ restoreResult.created ?? 0 }}，跳过 {{ restoreResult.skipped ?? 0 }}，
            重命名 {{ restoreResult.renamed ?? 0 }}，覆盖 {{ restoreResult.overwritten ?? 0 }}，
            失败 {{ restoreResult.failed ?? 0 }}
          </div>
          <ul v-if="restoreResult.errors?.length" class="backup-result-errors" data-testid="restore-result-errors">
            <li v-for="(err, i) in restoreResult.errors" :key="i">{{ err }}</li>
          </ul>
        </div>
      </el-tab-pane>
    </el-tabs>
  </el-dialog>
</template>

<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { ElMessage } from 'element-plus'
import {
  exportEncryptedBackup,
  inspectEncryptedBackup,
  restoreEncryptedBackup
} from '../../api/datasource-backup'
import type { BackupInspectResult, BackupRestoreResult } from '../../api/datasource-backup'
import type { BackupConflictStrategy } from '../../api/datasource-backup'
import {
  applyRestoredConnectionMetadata,
  collectConnectionBackupMetadata
} from '../../utils/connectionBackupMetadata'
import { saveBlob } from '../../utils/fileDownload'

// 契约：v-model:visible 控制显隐；恢复成功后 @restored(result) 通知调用方刷新连接列表。
const props = defineProps<{
  visible: boolean
}>()

const emit = defineEmits<{
  'update:visible': [val: boolean]
  restored: [result: BackupRestoreResult]
}>()

const activeTab = ref<'export' | 'restore'>('export')

const exportPassphrase = ref('')
const exportPassphraseConfirm = ref('')
const exporting = ref(false)

const restoreFile = ref<File | null>(null)
const restorePassphrase = ref('')
const inspecting = ref(false)
const inspectResult = ref<BackupInspectResult | null>(null)
const conflictStrategy = ref<BackupConflictStrategy>('SKIP')
const restoring = ref(false)
const restoreResult = ref<BackupRestoreResult | null>(null)

const exportMismatch = computed(
  () =>
    exportPassphraseConfirm.value.length > 0 &&
    exportPassphrase.value !== exportPassphraseConfirm.value
)
const canExport = computed(
  () =>
    !exporting.value &&
    exportPassphrase.value.length > 0 &&
    exportPassphrase.value === exportPassphraseConfirm.value
)
const canInspect = computed(
  () => !inspecting.value && restoreFile.value !== null && restorePassphrase.value.length > 0
)

watch(
  () => props.visible,
  (v) => {
    if (v) resetState()
  }
)

function resetState() {
  activeTab.value = 'export'
  exportPassphrase.value = ''
  exportPassphraseConfirm.value = ''
  exporting.value = false
  restoreFile.value = null
  restorePassphrase.value = ''
  inspecting.value = false
  inspectResult.value = null
  conflictStrategy.value = 'SKIP'
  restoring.value = false
  restoreResult.value = null
}

function buildBackupFilename(): string {
  const pad = (n: number) => String(n).padStart(2, '0')
  const now = new Date()
  const stamp = `${now.getFullYear()}${pad(now.getMonth() + 1)}${pad(now.getDate())}-${pad(now.getHours())}${pad(now.getMinutes())}`
  return `magic-connections-backup-${stamp}.magicdb-backup`
}

async function onExport() {
  if (!canExport.value) return
  exporting.value = true
  try {
    const clientMetadata = collectConnectionBackupMetadata()
    const blob = await exportEncryptedBackup(exportPassphrase.value, clientMetadata)
    const saved = await saveBlob(buildBackupFilename(), blob)
    if (saved) ElMessage.success('备份文件已保存')
  } catch (error) {
    // export 走裸 axios（无全局通知），此处本地提示；口令与文件内容不进消息
    ElMessage.error(error instanceof Error ? error.message : '备份导出失败')
  } finally {
    exporting.value = false
  }
}

function onFileChange(event: Event) {
  restoreFile.value = (event.target as HTMLInputElement).files?.[0] ?? null
  // 换文件后旧的预览与结果不再可信，强制重新预览
  inspectResult.value = null
  restoreResult.value = null
}

async function onInspect() {
  if (!canInspect.value || !restoreFile.value) return
  inspecting.value = true
  try {
    inspectResult.value = await inspectEncryptedBackup(restoreFile.value, restorePassphrase.value)
    restoreResult.value = null
  } catch {
    // 错误（含口令错误）已由全局通知提示，保留输入供修正后重试
    inspectResult.value = null
  } finally {
    inspecting.value = false
  }
}

async function onRestore() {
  if (restoring.value || !restoreFile.value || !inspectResult.value) return
  restoring.value = true
  try {
    const result = await restoreEncryptedBackup(
      restoreFile.value,
      restorePassphrase.value,
      conflictStrategy.value
    )
    restoreResult.value = result
    // 备份内的本地元数据按 id 映射表重映射后原子合并；失败不阻断恢复结果展示
    if (result.dataSourceIdMap && inspectResult.value.clientMetadata) {
      try {
        applyRestoredConnectionMetadata(inspectResult.value.clientMetadata, result.dataSourceIdMap)
      } catch (metaError) {
        console.warn('[backup] 本地元数据应用失败:', metaError)
      }
    }
    ElMessage.success('连接备份已恢复')
    emit('restored', result)
  } catch {
    // 错误已由全局通知提示，保留预览供调整策略后重试
  } finally {
    restoring.value = false
  }
}
</script>

<style scoped>
.backup-alert {
  margin-bottom: 12px;
}

.backup-actions {
  display: flex;
  justify-content: flex-end;
  gap: 8px;
  margin-top: 8px;
}

.backup-file-input {
  width: 100%;
}

.backup-preview {
  margin-top: 12px;
}

.backup-preview-summary {
  font-weight: 600;
  margin-bottom: 8px;
}

.backup-preview-list {
  max-height: 180px;
  overflow: auto;
  margin: 0 0 12px 0;
  padding-left: 20px;
}

.backup-preview-dbtype {
  color: var(--el-text-color-secondary);
}

.backup-result {
  margin-top: 12px;
}

.backup-result-summary {
  font-weight: 600;
}

.backup-result-errors {
  color: var(--el-color-danger);
  max-height: 120px;
  overflow: auto;
  padding-left: 20px;
}
</style>
