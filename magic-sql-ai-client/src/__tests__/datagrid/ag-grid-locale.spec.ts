import { readFileSync } from 'node:fs'
import { afterEach, describe, expect, it } from 'vitest'
import { DEFAULT_LOCALE, setI18nLocale } from '../../i18n'
import { getDataGridLocaleText } from '../../components/datagrid/agGridLocale'

const translate = (key: string, defaultValue = `AG Grid default: ${key}`) =>
  getDataGridLocaleText({ key, defaultValue })

afterEach(() => {
  setI18nLocale(DEFAULT_LOCALE)
})

describe('AG Grid 筛选文案国际化', () => {
  it('中文环境下翻译文本筛选条件', () => {
    setI18nLocale('zh-CN')

    expect({
      contains: translate('contains'),
      notContains: translate('notContains'),
      equals: translate('equals'),
      notEqual: translate('notEqual'),
      startsWith: translate('startsWith'),
      endsWith: translate('endsWith'),
      blank: translate('blank'),
      notBlank: translate('notBlank')
    }).toEqual({
      contains: '包含',
      notContains: '不包含',
      equals: '等于',
      notEqual: '不等于',
      startsWith: '开头为',
      endsWith: '结尾为',
      blank: '为空',
      notBlank: '不为空'
    })
  })

  it('英文环境下保留 AG Grid 原有文本筛选语义', () => {
    setI18nLocale('en-US')

    expect({
      contains: translate('contains'),
      notContains: translate('notContains'),
      equals: translate('equals'),
      notEqual: translate('notEqual'),
      startsWith: translate('startsWith'),
      endsWith: translate('endsWith'),
      blank: translate('blank'),
      notBlank: translate('notBlank')
    }).toEqual({
      contains: 'Contains',
      notContains: 'Does not contain',
      equals: 'Equals',
      notEqual: 'Does not equal',
      startsWith: 'Begins with',
      endsWith: 'Ends with',
      blank: 'Blank',
      notBlank: 'Not blank'
    })
  })

  it('同一个回调在运行时切换语言后返回新语言', () => {
    setI18nLocale('zh-CN')
    expect(translate('contains')).toBe('包含')
    expect(translate('applyFilter')).toBe('应用')

    setI18nLocale('en-US')
    expect(translate('contains')).toBe('Contains')
    expect(translate('applyFilter')).toBe('Apply')
  })

  it('覆盖数字、日期、组合条件和选择列文案', () => {
    setI18nLocale('zh-CN')

    expect({
      lessThan: translate('lessThan'),
      greaterThanOrEqual: translate('greaterThanOrEqual'),
      inRange: translate('inRange'),
      before: translate('before'),
      after: translate('after'),
      andCondition: translate('andCondition'),
      orCondition: translate('orCondition'),
      ariaHeaderSelection: translate('ariaHeaderSelection'),
      ariaRowToggleSelection: translate('ariaRowToggleSelection')
    }).toEqual({
      lessThan: '小于',
      greaterThanOrEqual: '大于或等于',
      inRange: '介于',
      before: '早于',
      after: '晚于',
      andCondition: '且',
      orCondition: '或',
      ariaHeaderSelection: '选择列',
      ariaRowToggleSelection: '选择行'
    })
  })

  it('未覆盖的 AG Grid key 回退到其默认文案', () => {
    expect(translate('futureAgGridKey', 'Future AG Grid label')).toBe('Future AG Grid label')
  })

  it('DataGrid 通过 getLocaleText 接入动态翻译回调', () => {
    const source = readFileSync('src/components/datagrid/DataGrid.vue', 'utf8')

    expect(source).toContain("import { getDataGridLocaleText } from './agGridLocale'")
    expect(source).toContain('getLocaleText: getDataGridLocaleText')
    expect(source).not.toContain("ariaHeaderSelection: '选择列'")
  })
})
