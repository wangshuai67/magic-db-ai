import { describe, expect, it, vi } from 'vitest'
import {
  estimateDataGridTextWidth,
  measureDataGridColumnWidths,
} from '../../components/datagrid/filter/autoWidth'

describe('bounded data grid auto width sampling', () => {
  it('samples only the configured row window even when rowCount is one million', () => {
    const getRowAt = vi.fn((index: number) => ({ id: index, name: index === 24 ? 'long-visible-value' : 'x' }))

    const result = measureDataGridColumnWidths({
      columns: [
        { key: 'id', title: 'ID', minWidth: 40, maxWidth: 120 },
        { key: 'name', title: 'Name', minWidth: 60, maxWidth: 300 },
      ],
      rowCount: 1_000_000,
      getRowAt,
      sampleLimit: 25,
    })

    expect(result.sampledRows).toBe(25)
    expect(getRowAt).toHaveBeenCalledTimes(25)
    expect(getRowAt).toHaveBeenLastCalledWith(24)
    expect(result.widths.name).toBe(154)
  })

  it('reports only rows that were actually available inside a sparse sample window', () => {
    const getRowAt = vi.fn((index: number) => index === 1 || index === 4 ? undefined : { name: `row-${index}` })

    const result = measureDataGridColumnWidths({
      columns: [{ key: 'name', title: 'Name' }],
      rowCount: 5,
      getRowAt,
      sampleLimit: 5,
    })

    expect(getRowAt).toHaveBeenCalledTimes(5)
    expect(result.sampledRows).toBe(3)
  })

  it('includes header width and clamps measured values to column bounds', () => {
    const result = measureDataGridColumnWidths({
      columns: [
        { key: 'tiny', title: 'Very long header', minWidth: 50, maxWidth: 80 },
        { key: 'empty', title: '', minWidth: 70, maxWidth: 100 },
      ],
      rowCount: 1,
      getRowAt: () => ({ tiny: 'short', empty: '' }),
      sampleLimit: 1,
      horizontalPadding: 20,
    })

    expect(result.widths).toEqual({ tiny: 80, empty: 70 })
  })

  it('uses wider estimates for CJK text and validates sample limits', () => {
    expect(estimateDataGridTextWidth('数据库')).toBe(42)
    expect(estimateDataGridTextWidth('abc')).toBe(21)
    expect(() => measureDataGridColumnWidths({
      columns: [],
      rowCount: 0,
      getRowAt: () => undefined,
      sampleLimit: 1001,
    })).toThrow('between 0 and 1000')
  })
})
