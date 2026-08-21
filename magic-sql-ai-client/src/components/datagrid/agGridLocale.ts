import type { GetLocaleTextParams } from 'ag-grid-community'
import { translateOr } from '../../utils/i18nText'

interface AgGridLocaleEntry {
  key: string
  fallback: string
}

const AG_GRID_LOCALE_ENTRIES: Record<string, AgGridLocaleEntry> = {
  applyFilter: { key: 'workbenchOutput.agGrid.applyFilter', fallback: '应用' },
  clearFilter: { key: 'workbenchOutput.agGrid.clearFilter', fallback: '清除' },
  resetFilter: { key: 'workbenchOutput.agGrid.resetFilter', fallback: '重置' },
  cancelFilter: { key: 'workbenchOutput.agGrid.cancelFilter', fallback: '取消' },
  textFilter: { key: 'workbenchOutput.agGrid.textFilter', fallback: '文本筛选' },
  numberFilter: { key: 'workbenchOutput.agGrid.numberFilter', fallback: '数字筛选' },
  dateFilter: { key: 'workbenchOutput.agGrid.dateFilter', fallback: '日期筛选' },
  setFilter: { key: 'workbenchOutput.agGrid.setFilter', fallback: '集合筛选' },
  filterOoo: { key: 'workbenchOutput.agGrid.filterOoo', fallback: '筛选...' },
  empty: { key: 'workbenchOutput.agGrid.empty', fallback: '请选择' },
  equals: { key: 'workbenchOutput.agGrid.equals', fallback: '等于' },
  notEqual: { key: 'workbenchOutput.agGrid.notEqual', fallback: '不等于' },
  lessThan: { key: 'workbenchOutput.agGrid.lessThan', fallback: '小于' },
  greaterThan: { key: 'workbenchOutput.agGrid.greaterThan', fallback: '大于' },
  inRange: { key: 'workbenchOutput.agGrid.inRange', fallback: '介于' },
  inRangeStart: { key: 'workbenchOutput.agGrid.inRangeStart', fallback: '从' },
  inRangeEnd: { key: 'workbenchOutput.agGrid.inRangeEnd', fallback: '到' },
  lessThanOrEqual: { key: 'workbenchOutput.agGrid.lessThanOrEqual', fallback: '小于或等于' },
  greaterThanOrEqual: { key: 'workbenchOutput.agGrid.greaterThanOrEqual', fallback: '大于或等于' },
  contains: { key: 'workbenchOutput.agGrid.contains', fallback: '包含' },
  notContains: { key: 'workbenchOutput.agGrid.notContains', fallback: '不包含' },
  startsWith: { key: 'workbenchOutput.agGrid.startsWith', fallback: '开头为' },
  endsWith: { key: 'workbenchOutput.agGrid.endsWith', fallback: '结尾为' },
  blank: { key: 'workbenchOutput.agGrid.blank', fallback: '为空' },
  notBlank: { key: 'workbenchOutput.agGrid.notBlank', fallback: '不为空' },
  before: { key: 'workbenchOutput.agGrid.before', fallback: '早于' },
  after: { key: 'workbenchOutput.agGrid.after', fallback: '晚于' },
  andCondition: { key: 'workbenchOutput.agGrid.andCondition', fallback: '且' },
  orCondition: { key: 'workbenchOutput.agGrid.orCondition', fallback: '或' },
  dateFormatOoo: { key: 'workbenchOutput.agGrid.dateFormatOoo', fallback: 'yyyy-mm-dd' },
  ariaHeaderSelection: { key: 'workbenchOutput.agGrid.ariaHeaderSelection', fallback: '选择列' },
  ariaRowSelectAll: { key: 'workbenchOutput.agGrid.ariaRowSelectAll', fallback: '切换全选' },
  ariaRowToggleSelection: { key: 'workbenchOutput.agGrid.ariaRowToggleSelection', fallback: '选择行' },
  ariaChecked: { key: 'workbenchOutput.agGrid.ariaChecked', fallback: '已选中' },
  ariaUnchecked: { key: 'workbenchOutput.agGrid.ariaUnchecked', fallback: '未选中' },
  ariaIndeterminate: { key: 'workbenchOutput.agGrid.ariaIndeterminate', fallback: '部分选中' }
}

type DataGridLocaleTextParams = Pick<GetLocaleTextParams, 'key' | 'defaultValue'>

export const getDataGridLocaleText = ({ key, defaultValue }: DataGridLocaleTextParams): string => {
  const entry = AG_GRID_LOCALE_ENTRIES[key]
  return entry ? translateOr(entry.key, entry.fallback) : defaultValue
}
