export type DataGridSortOrder = 'ascending' | 'descending' | null

export interface DataGridColumn<Row = Record<string, unknown>> {
  key: string
  title: string
  width?: number
  minWidth?: number
  align?: 'left' | 'center' | 'right'
  sortable?: boolean
  formatter?: (row: Row) => unknown
  editable?: boolean
  cellType?: 'checkbox'
  /** 列数据类型，用于选择单元格编辑器（如 number / date） */
  dataType?: string
  /** 列注释，用于切换表头显示 */
  comment?: string
}

export interface DataGridSortState {
  key: string
  order: DataGridSortOrder
}

export interface DataGridPersistenceState {
  hiddenKeys: string[]
  columnState?: unknown
}
