<template>
  <el-dialog
    v-model="visible"
    :title="translateOr('kafka.createTopicTitle', '新建 Kafka Topic')"
    width="440px"
    :close-on-click-modal="false"
    destroy-on-close
  >
    <el-form ref="formRef" :model="form" :rules="rules" label-width="130px" label-position="left">
      <el-form-item :label="translateOr('kafka.topicName', 'Topic 名称')" prop="topicName">
        <el-input v-model="form.topicName" :placeholder="translateOr('kafka.topicNamePlaceholder', '例如 orders')" />
      </el-form-item>
      <el-form-item :label="translateOr('kafka.partitions', '分区数')" prop="partitions">
        <el-input-number v-model="form.partitions" :min="1" :max="1000" controls-position="right" style="width: 160px" />
      </el-form-item>
      <el-form-item :label="translateOr('kafka.replicationFactor', '副本数')" prop="replicationFactor">
        <el-input-number v-model="form.replicationFactor" :min="1" :max="brokerCount || undefined" controls-position="right" style="width: 160px" />
        <span v-if="brokerCount > 0" class="broker-count-hint">
          {{ translateOr('kafka.brokerCount', 'Broker 数量') }}: {{ brokerCount }}
        </span>
        <span v-if="brokerCountLoading" class="broker-count-hint">
          {{ translateOr('kafka.brokerCountLoading', '正在读取 Broker 数量…') }}
        </span>
        <span v-if="brokerCountError" class="replication-error">
          {{ translateOr('kafka.brokerCountFailed', '无法读取 Broker 数量，请重试后再创建 Topic。') }}
        </span>
        <span v-else-if="replicationExceedsBroker && brokerCount > 0" class="replication-error">
          {{ translateOr('kafka.replicationExceeds', '副本数不得超过 Broker 数量') }} {{ brokerCount }}
        </span>
      </el-form-item>
    </el-form>
    <template #footer>
      <el-button @click="visible = false">{{ translateOr('kafka.cancel', '取消') }}</el-button>
      <el-button type="primary" :loading="submitting" :disabled="brokerCountLoading || brokerCountError || replicationExceedsBroker" @click="handleSubmit">
        {{ translateOr('kafka.create', '创建') }}
      </el-button>
    </template>
  </el-dialog>
</template>

<script lang="ts">
/** Topic 名称合法字符集：字母、数字、点、下划线、短横线 */
export const TOPIC_NAME_RE = /^[a-zA-Z0-9._-]+$/

export function validateTopicName(name: string): boolean {
  return !!name && TOPIC_NAME_RE.test(name)
}

/** broker 数量必须已知且副本数不得超过 broker 数量。 */
export function validateReplicationFactor(factor: number, brokerCount: number): boolean {
  return factor >= 1 && brokerCount >= 1 && factor <= brokerCount
}
</script>

<script setup lang="ts">
import { computed, reactive, ref, watch } from 'vue'
import { ElMessage, type FormInstance, type FormRules } from 'element-plus'
import { kafkaCluster, kafkaCreateTopic } from '../../modules/kafka/api'
import { translateOr } from '../../utils/i18nText'

const props = defineProps<{
  dataSourceId: number
}>()

const emit = defineEmits<{
  (e: 'success'): void
}>()

const visible = defineModel<boolean>('modelValue', { default: false })

const formRef = ref<FormInstance>()
const submitting = ref(false)
const brokerCount = ref(0)
const brokerCountLoading = ref(false)
const brokerCountError = ref(false)

const form = reactive({
  topicName: '',
  partitions: 1,
  replicationFactor: 1
})

const rules = computed<FormRules>(() => ({
  topicName: [
    { required: true, message: translateOr('kafka.topicNameRequired', '请输入 Topic 名称'), trigger: 'blur' },
    {
      validator: (_rule, value: string, callback) => {
        if (!value) {
          callback(new Error(translateOr('kafka.topicNameRequired', '请输入 Topic 名称')))
        } else if (!validateTopicName(value)) {
          callback(new Error(translateOr('kafka.topicNameInvalid', '仅允许字母、数字、点、下划线和短横线')))
        } else {
          callback()
        }
      },
      trigger: 'blur'
    }
  ],
  partitions: [
    { required: true, message: translateOr('kafka.partitionsRequired', '请输入分区数'), trigger: 'blur' }
  ],
  replicationFactor: [
    { required: true, message: translateOr('kafka.replicationRequired', '请输入副本数'), trigger: 'blur' }
  ]
}))

const replicationExceedsBroker = computed(() => !validateReplicationFactor(form.replicationFactor, brokerCount.value))

async function fetchBrokerCount() {
  brokerCountLoading.value = true
  brokerCountError.value = false
  try {
    const nodes = await kafkaCluster(props.dataSourceId)
    brokerCount.value = nodes.length
    brokerCountError.value = nodes.length === 0
  } catch {
    brokerCount.value = 0
    brokerCountError.value = true
  } finally {
    brokerCountLoading.value = false
  }
}

watch(visible, (val) => {
  if (val) {
    form.topicName = ''
    form.partitions = 1
    form.replicationFactor = 1
    void fetchBrokerCount()
  }
})

async function handleSubmit() {
  if (!formRef.value) return
  const valid = await formRef.value.validate().catch(() => false)
  if (!valid) return
  if (brokerCountLoading.value || brokerCountError.value || replicationExceedsBroker.value) {
    ElMessage.warning(
      brokerCountError.value
        ? translateOr('kafka.brokerCountFailed', '无法读取 Broker 数量，请重试后再创建 Topic。')
        : translateOr('kafka.replicationExceeds', '副本数不得超过 Broker 数量') + ` (${brokerCount.value})`
    )
    return
  }
  submitting.value = true
  try {
    await kafkaCreateTopic({
      dataSourceId: props.dataSourceId,
      topicName: form.topicName.trim(),
      partitions: form.partitions,
      replicationFactor: form.replicationFactor
    })
    ElMessage.success(translateOr('kafka.topicCreated', 'Topic 创建成功'))
    visible.value = false
    emit('success')
  } catch (e: any) {
    ElMessage.error(e?.message || translateOr('kafka.createTopicFailed', 'Topic 创建失败'))
  } finally {
    submitting.value = false
  }
}
</script>

<style scoped>
.broker-count-hint {
  margin-left: 10px;
  font-size: 12px;
  color: var(--text-muted);
}

.replication-error {
  display: block;
  margin-top: 4px;
  font-size: 12px;
  color: var(--danger);
}
</style>
