import { ref } from 'vue'
import {
  createSshProfile,
  deleteSshProfile,
  getSshProfileList,
  updateSshProfile,
  type SshProfile,
  type SshProfilePayload
} from '../api/ssh-profile'

/**
 * SSH 配置列表状态管理：加载、新建、编辑、删除。
 * 删除冲突（409 有引用）原样抛出，由调用方提取 message 展示。
 */
export function useSshProfiles() {
  const profiles = ref<SshProfile[]>([])
  const loading = ref(false)
  const saving = ref(false)

  async function fetchProfiles() {
    loading.value = true
    try {
      const list = await getSshProfileList()
      profiles.value = Array.isArray(list) ? list : []
    } finally {
      loading.value = false
    }
  }

  async function createProfile(payload: SshProfilePayload) {
    saving.value = true
    try {
      const created = await createSshProfile(payload)
      await fetchProfiles()
      return created
    } finally {
      saving.value = false
    }
  }

  async function updateProfile(id: number, payload: SshProfilePayload) {
    saving.value = true
    try {
      const updated = await updateSshProfile(id, payload)
      await fetchProfiles()
      return updated
    } finally {
      saving.value = false
    }
  }

  /** 删除成功后刷新列表；409 冲突等错误原样抛给调用方 */
  async function removeProfile(id: number) {
    await deleteSshProfile(id)
    await fetchProfiles()
  }

  return {
    profiles,
    loading,
    saving,
    fetchProfiles,
    createProfile,
    updateProfile,
    removeProfile
  }
}
