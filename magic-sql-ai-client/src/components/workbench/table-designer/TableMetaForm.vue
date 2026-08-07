<template>
  <div class="td-meta">
    <el-form :inline="true" class="td-top-form" @submit.prevent>
      <el-form-item label="表名">
        <el-input
          :model-value="tableName"
          :disabled="isAlter"
          placeholder="table_name"
          style="width: 200px"
          @update:model-value="onTableNameUpdate"
        />
      </el-form-item>
      <el-form-item label="注释">
        <el-input
          :model-value="tableComment"
          placeholder="表注释（可选）"
          style="width: 320px"
          @update:model-value="onTableCommentUpdate"
        />
      </el-form-item>
    </el-form>

    <el-collapse class="td-opts-collapse">
      <el-collapse-item title="高级选项" name="opts">
        <el-form :inline="true" size="small" @submit.prevent>
          <template v-if="mysqlFamily">
            <el-form-item label="Engine">
              <el-select v-model="tableOptions.engine" clearable placeholder="默认" style="width:130px">
                <el-option v-for="e in engineOptions" :key="e" :label="e" :value="e" />
              </el-select>
            </el-form-item>
            <el-form-item label="Charset">
              <el-select v-model="tableOptions.charset" clearable placeholder="默认" style="width:130px">
                <el-option v-for="c in charsetOptions" :key="c" :label="c" :value="c" />
              </el-select>
            </el-form-item>
            <el-form-item label="Collation">
              <el-select v-model="tableOptions.collation" clearable filterable placeholder="默认" style="width:200px">
                <el-option v-for="co in collationOptions" :key="co" :label="co" :value="co" />
              </el-select>
            </el-form-item>
          </template>
          <template v-if="pgFamily">
            <el-form-item label="Tablespace">
              <el-input v-model="tableOptions.tablespace" placeholder="默认" style="width:150px" />
            </el-form-item>
            <el-form-item label="Fillfactor">
              <el-input-number v-model="tableOptions.fillfactor" :min="10" :max="100" placeholder="默认" style="width:130px" />
            </el-form-item>
          </template>
          <template v-if="isOracleLike">
            <el-form-item label="Tablespace">
              <el-input v-model="tableOptions.tablespace" placeholder="默认" style="width:150px" />
            </el-form-item>
          </template>
        </el-form>
      </el-collapse-item>
    </el-collapse>
  </div>
</template>

<script setup lang="ts">
import { computed } from 'vue'
import type { DesignerTableOptions } from '../../../utils/ddlGenerator'
import { isOracleFamily } from '../../../utils/dbTypeNormalizer'

const props = defineProps<{
  isAlter: boolean
  mysqlFamily: boolean
  pgFamily: boolean
  dbType: string
  tableName: string
  tableComment: string
  tableOptions: DesignerTableOptions
  collationOptions: string[]
}>()

const emit = defineEmits<{
  'update:tableName': [value: string]
  'update:tableComment': [value: string]
}>()

const engineOptions = ['InnoDB', 'MyISAM', 'MEMORY', 'ARCHIVE', 'CSV']
const charsetOptions = ['utf8mb4', 'utf8', 'latin1', 'ascii', 'binary']
const isOracleLike = computed(() => isOracleFamily(props.dbType))

function onTableNameUpdate(value: unknown) {
  emit('update:tableName', String(value ?? ''))
}

function onTableCommentUpdate(value: unknown) {
  emit('update:tableComment', String(value ?? ''))
}
</script>
