import { DOMParser } from '@xmldom/xmldom'
import { describe, expect, it } from 'vitest'
import { buildErModelSvg } from './erSvgExport'
import type { ErModelRelation, ErModelTable } from './erModelStorage'

const tables: ErModelTable[] = [
  {
    id: 'parent', name: "父表<&\\\"'", fromDb: false,
    columns: [
      { id: 'p1', name: '编号<&', dataType: 'INTEGER', nullable: false, defaultValue: '', comment: '', primaryKey: true, autoIncrement: false, foreignKey: false },
      { id: 'p2', name: '名称', dataType: 'VARCHAR(120)', nullable: false, defaultValue: '中文', comment: '', primaryKey: false, autoIncrement: false, foreignKey: false },
    ],
    indices: [],
  },
  {
    id: 'child', name: '子表', fromDb: false,
    columns: [
      { id: 'c1', name: 'id', dataType: 'INTEGER', nullable: false, defaultValue: '', comment: '', primaryKey: true, autoIncrement: false, foreignKey: false },
      { id: 'c2', name: 'parent_id', dataType: 'INTEGER', nullable: false, defaultValue: '', comment: '', primaryKey: false, autoIncrement: false, foreignKey: true },
    ],
    indices: [],
  },
]
const relations: ErModelRelation[] = [{
  id: 'relation<&', sourceTable: 'parent', sourceColumn: '编号<&', targetTable: 'child', targetColumn: 'parent_id',
  columnMappings: [{ sourceColumn: '编号<&', targetColumn: 'parent_id' }],
}]
const palette = { edge: '#64748b', edgeLabel: '#334155', edgeLabelBackground: '#f8fafc', canvasBackground: '#ffffff' }

describe('buildErModelSvg', () => {
  it('builds standalone parseable SVG with complete tables, fields, badges and relation path', () => {
    const svg = buildErModelSvg({
      title: "订单模型<&\\\"'", tables, relations,
      nodePositions: { parent: { x: -240, y: -120 }, child: { x: 260, y: 180 } },
      palette,
    })
    const errors: string[] = []
    const document = new DOMParser({
      errorHandler: {
        warning: message => errors.push(message),
        error: message => errors.push(message),
        fatalError: message => errors.push(message),
      },
    }).parseFromString(svg, 'image/svg+xml')
    expect(errors).toEqual([])
    expect(document.documentElement.tagName).toBe('svg')
    expect(Number(document.documentElement.getAttribute('width'))).toBeGreaterThan(0)
    expect(Number(document.documentElement.getAttribute('height'))).toBeGreaterThan(0)
    expect(document.documentElement.getAttribute('viewBox')).toMatch(/^0 0 \d+ \d+$/)
    expect(document.getElementsByTagName('path').length).toBeGreaterThanOrEqual(2)
    const relationPath = Array.from(document.getElementsByTagName('path'))
      .find(path => path.getAttribute('marker-end') === 'url(#er-arrow)')
    expect(relationPath).toBeDefined()
    const text = document.documentElement.textContent || ''
    expect(text).toContain("订单模型<&\\\"'")
    expect(text).toContain("父表<&\\\"'")
    expect(text).toContain('编号<&')
    expect(text).toContain('PK')
    expect(text).toContain('FK')
    expect(text).toContain('编号<& → parent_id')
    expect(svg).not.toContain('undefined')
    expect(svg).not.toContain('cloneNode')
  })

  it('lays out missing positions and rejects an empty model clearly', () => {
    const svg = buildErModelSvg({ title: '自动布局', tables, relations, nodePositions: {}, palette })
    expect(svg).toContain('transform="translate(')
    expect(() => buildErModelSvg({ title: '空模型', tables: [], relations: [], nodePositions: {}, palette }))
      .toThrow('没有可导出的表')
  })
})
