import { flushPromises, shallowMount } from '@vue/test-utils'
import { defineComponent, h, nextTick } from 'vue'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const wizardMocks = vi.hoisted(() => ({
  uploadImportTask: vi.fn(),
  trackImportTask: vi.fn(() => vi.fn()),
  messageSuccess: vi.fn(),
  messageError: vi.fn(),
  messageWarning: vi.fn(),
  messageInfo: vi.fn(),
}))

vi.mock('../api/import-task', async importOriginal => {
  const actual = await importOriginal<typeof import('../api/import-task')>()
  return {
    ...actual,
    uploadImportTask: wizardMocks.uploadImportTask,
    trackImportTask: wizardMocks.trackImportTask,
  }
})
vi.mock('../api/sql', () => ({ executeSelect: vi.fn(), executeSql: vi.fn() }))
vi.mock('element-plus', async importOriginal => {
  const actual = await importOriginal<typeof import('element-plus')>()
  return {
    ...actual,
    ElMessage: {
      success: wizardMocks.messageSuccess,
      error: wizardMocks.messageError,
      warning: wizardMocks.messageWarning,
      info: wizardMocks.messageInfo,
    },
  }
})

import ImportWizard from '../components/workbench/ImportWizard.vue'
import {
  IMPORT_HEAD_PREVIEW_BYTES,
  IMPORT_HEAD_PREVIEW_MAX_ROWS,
  previewImportFileHead,
  previewImportHeadText,
} from '../utils/importUtils'

function makeCsvLines(rowCount: number): string {
  const lines = ['id,name,amount']
  for (let index = 1; index <= rowCount; index += 1) {
    lines.push(`${index},customer-${index},${(index * 1.5).toFixed(2)}`)
  }
  return lines.join('\n')
}

/** 构造一个"假 File"：slice 返回预设的头部 Blob，text() 用于探测是否有人整文件读取。 */
function fakeFile(name: string, size: number, headText: string) {
  const slice = vi.fn((start?: number, end?: number) => new Blob([headText.slice(start ?? 0, end)]))
  const text = vi.fn(() => Promise.resolve(headText))
  return {
    file: { name, size, slice, text } as unknown as File,
    slice,
    text,
  }
}

describe('import head-slice preview', () => {
  it('只通过 File.slice 读取头部小片，不整文件读取', async () => {
    const head = `${makeCsvLines(20)}\n`
    const { file, slice, text } = fakeFile('big.csv', 30 * 1024 * 1024, head)

    const preview = await previewImportFileHead(file)

    expect(slice).toHaveBeenCalledTimes(1)
    expect(slice).toHaveBeenCalledWith(0, IMPORT_HEAD_PREVIEW_BYTES)
    expect(text).not.toHaveBeenCalled()
    expect(preview.fileType).toBe('csv')
    expect(preview.truncated).toBe(true)
    expect(preview.headers).toEqual(['id', 'name', 'amount'])
    expect(preview.totalRows).toBe(20)
  })

  it('CSV 截断处的残缺末行被丢弃，不进入预览', () => {
    const headText = `${makeCsvLines(10)}\n11,customer-11,16.` // 最后一行被切断
    const preview = previewImportHeadText('big.csv', headText)
    expect(preview.totalRows).toBe(10)
    expect(preview.previewRows.at(-1)).toEqual(['10', 'customer-10', '15.00'])
  })

  it('CSV 只按引号外换行截断，保留完整多行字段并丢弃残缺记录', () => {
    const headText = 'id,note\n1,"complete\nmultiline"\n2,"partial\nrecord'
    const preview = previewImportHeadText('big.csv', headText)
    expect(preview.totalRows).toBe(1)
    expect(preview.previewRows).toEqual([['1', 'complete\nmultiline']])
  })

  it('CSV 预览行数上限为 50 行', () => {
    const preview = previewImportHeadText('big.csv', `${makeCsvLines(120)}\n`)
    expect(preview.totalRows).toBe(120)
    expect(preview.previewRows).toHaveLength(IMPORT_HEAD_PREVIEW_MAX_ROWS)
  })

  it('JSON 头部截取到最后一条完整记录后补齐数组解析', () => {
    const records = Array.from({ length: 5 }, (_, index) => `{"id":${index + 1},"name":"n${index + 1}"}`)
    const headText = `[\n${records.join(',\n')},\n{"id":6,"na` // 第 6 条记录被切断
    const preview = previewImportHeadText('big.json', headText)
    expect(preview.fileType).toBe('json')
    expect(preview.truncated).toBe(true)
    expect(preview.headers).toEqual(['id', 'name'])
    expect(preview.totalRows).toBe(5)
    expect(preview.previewRows.at(-1)).toEqual([5, 'n5'])
  })

  it('JSON 忽略字符串和残缺嵌套对象中的右花括号，只保留完整顶层记录', () => {
    const headText = '[{"id":1,"note":"brace } in string"},{"id":2,"meta":{"done":true}'
    const preview = previewImportHeadText('big.json', headText)
    expect(preview.totalRows).toBe(1)
    expect(preview.headers).toEqual(['id', 'note'])
    expect(preview.previewRows).toEqual([[1, 'brace } in string']])
  })

  it('JSON 头部没有任何完整记录时抛出可诊断错误', () => {
    expect(() => previewImportHeadText('big.json', '[{"id":1,"na')).toThrow('无法生成预览')
  })

  it('SQL 文件不支持头部切片预览', () => {
    expect(() => previewImportHeadText('big.sql', 'INSERT INTO t VALUES (1);')).toThrow('SQL')
  })
})

describe('ImportWizard large-file flow', () => {
  beforeEach(() => {
    wizardMocks.uploadImportTask.mockReset()
    wizardMocks.trackImportTask.mockReset().mockImplementation(() => vi.fn())
    wizardMocks.messageSuccess.mockReset()
    wizardMocks.messageError.mockReset()
    wizardMocks.messageWarning.mockReset()
    wizardMocks.messageInfo.mockReset()
  })

  it('从选择到执行只读取切片并上传原 File，且提交界面批大小', async () => {
    const task = {
      taskId: 'task-upload-flow', taskType: 'IMPORT', title: '导入 big.csv', dataSourceId: 7,
      fileName: 'big.csv', importType: 'CSV', transactionMode: 'PER_BATCH_BEST_EFFORT',
      status: 'PENDING', progress: 0, completedUnits: 0, totalUnits: 0,
      successUnits: 0, failedUnits: 0, successRows: 0, failedRows: 0,
      cancelable: true, failedBatches: [],
    }
    wizardMocks.uploadImportTask.mockResolvedValue(task)
    const headText = 'id,name\n1,Alice\n2,Bob\n'
    const { file, slice, text } = fakeFile('big.csv', 10 * 1024 * 1024, headText)
    const readAsText = vi.spyOn(FileReader.prototype, 'readAsText')

    const DialogStub = defineComponent({
      name: 'ElDialog',
      setup(_, { slots }) {
        return () => h('div', [slots.header?.(), slots.default?.(), slots.footer?.()])
      },
    })
    const UploadStub = defineComponent({
      name: 'ElUpload',
      props: { onChange: Function, onRemove: Function },
      setup() { return () => h('div', { class: 'upload-stub' }) },
    })
    const ButtonStub = defineComponent({
      name: 'ElButton',
      props: { disabled: Boolean, loading: Boolean },
      emits: ['click'],
      setup(props, { emit, slots }) {
        return () => h('button', {
          disabled: props.disabled,
          onClick: () => emit('click'),
        }, slots.default?.())
      },
    })
    const EmptyStub = defineComponent({ setup: () => () => h('div') })
    const wrapper = shallowMount(ImportWizard, {
      props: {
        visible: true,
        connectionId: 7,
        database: 'shop',
        schemaName: 'public',
        tableName: 'orders',
        tableColumns: ['id', 'name'],
        dbType: 'POSTGRESQL',
      },
      global: {
        renderStubDefaultSlot: true,
        stubs: {
          'el-dialog': DialogStub,
          'el-upload': UploadStub,
          'el-button': ButtonStub,
          'el-table': EmptyStub,
          'el-table-column': EmptyStub,
          'el-steps': EmptyStub,
          'el-step': EmptyStub,
          'el-icon': EmptyStub,
          'el-select': EmptyStub,
          'el-option': EmptyStub,
          'el-form': EmptyStub,
          'el-form-item': EmptyStub,
          'el-alert': EmptyStub,
          'el-progress': EmptyStub,
          'el-tag': EmptyStub,
          DIcon: true,
        },
      },
    })

    const onChange = wrapper.findComponent(UploadStub).props('onChange') as (file: unknown) => Promise<void>
    await onChange({ raw: file, name: file.name })
    await flushPromises()

    const clickButton = async (label: string) => {
      const button = wrapper.findAll('button').find(candidate => candidate.text().trim() === label)
      expect(button, `应存在按钮 ${label}`).toBeTruthy()
      await button!.trigger('click')
      await nextTick()
    }
    await clickButton('下一步')
    await clickButton('下一步')
    await clickButton('下一步')
    await clickButton('执行导入')
    await flushPromises()

    expect(slice).toHaveBeenCalledOnce()
    expect(slice).toHaveBeenCalledWith(0, IMPORT_HEAD_PREVIEW_BYTES)
    expect(text).not.toHaveBeenCalled()
    expect(readAsText).toHaveBeenCalled()
    expect(readAsText.mock.calls.every(([blob]) => blob !== file && blob.size <= IMPORT_HEAD_PREVIEW_BYTES)).toBe(true)
    expect(wizardMocks.uploadImportTask).toHaveBeenCalledWith(file, expect.objectContaining({
      dataSourceId: 7,
      tableName: 'orders',
      fileName: 'big.csv',
      importType: 'CSV',
      batchSize: 100,
    }))
    expect(wizardMocks.trackImportTask).toHaveBeenCalledTimes(1)

    readAsText.mockRestore()
    wrapper.unmount()
  })
})
