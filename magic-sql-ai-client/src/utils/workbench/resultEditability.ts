export interface ResultEditCapabilityInput {
  viewType?: 'data' | 'meta' | 'dbObject'
  dataKind: 'relational' | 'mongo' | 'redis' | 'nosql'
  readOnly: boolean
  tableName?: string
  primaryKeyColumns?: string[]
  resultColumns: string[]
}

export interface ResultEditCapability {
  editable: boolean
  reason: string
}

export function resolveResultEditCapability(input: ResultEditCapabilityInput): ResultEditCapability {
  if (input.viewType !== 'data') return { editable: false, reason: '当前结果不是数据网格' }
  if (input.dataKind !== 'relational') return { editable: false, reason: 'NoSQL 结果暂不支持表格编辑' }
  if (input.readOnly) return { editable: false, reason: '当前数据库结果仅支持只读浏览' }
  if (!input.tableName) return { editable: false, reason: '仅支持简单单表 SELECT 的结果编辑' }
  if (!input.primaryKeyColumns?.length) return { editable: false, reason: '当前结果缺少主键或虚拟键，无法唯一定位行' }

  const resultColumns = new Set(input.resultColumns.map(column => column.toLowerCase()))
  const missingKeyColumn = input.primaryKeyColumns.some(column => !resultColumns.has(column.toLowerCase()))
  if (missingKeyColumn) return { editable: false, reason: '当前结果未包含完整主键或虚拟键，无法唯一定位行' }

  return { editable: true, reason: '' }
}
