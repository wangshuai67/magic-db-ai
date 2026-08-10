import { describe, it, expect } from 'vitest'
import { parseLayout, stringifyLayout, type DashboardWidget } from '../api/bi-dashboard'

describe('bi-dashboard widget serialization', () => {
  const sampleWidget: DashboardWidget = {
    i: 'widget-1',
    x: 0,
    y: 0,
    w: 6,
    h: 4,
    title: '测试图表',
    sql: 'SELECT * FROM users',
    dataSourceId: 1,
    databaseName: 'testdb',
    schemaName: 'public',
    chartMode: 'bar',
    showLabel: true,
    thousandsColumns: ['amount']
  }

  describe('stringifyLayout', () => {
    it('should serialize single widget', () => {
      const json = stringifyLayout([sampleWidget])
      expect(json).toContain('"i":"widget-1"')
      expect(json).toContain('"chartMode":"bar"')
      expect(json).toContain('"sql":"SELECT * FROM users"')
    })

    it('should serialize empty array', () => {
      const json = stringifyLayout([])
      expect(json).toBe('[]')
    })

    it('should serialize multiple widgets', () => {
      const widgets: DashboardWidget[] = [
        { ...sampleWidget, i: 'widget-1', x: 0, y: 0 },
        { ...sampleWidget, i: 'widget-2', x: 6, y: 0 },
        { ...sampleWidget, i: 'widget-3', x: 0, y: 4 }
      ]
      const json = stringifyLayout(widgets)
      const parsed = JSON.parse(json)
      expect(parsed).toHaveLength(3)
      expect(parsed[0].i).toBe('widget-1')
      expect(parsed[1].i).toBe('widget-2')
      expect(parsed[2].i).toBe('widget-3')
    })

    it('should preserve all widget properties', () => {
      const json = stringifyLayout([sampleWidget])
      const parsed = JSON.parse(json)[0]
      expect(parsed.i).toBe('widget-1')
      expect(parsed.x).toBe(0)
      expect(parsed.y).toBe(0)
      expect(parsed.w).toBe(6)
      expect(parsed.h).toBe(4)
      expect(parsed.title).toBe('测试图表')
      expect(parsed.sql).toBe('SELECT * FROM users')
      expect(parsed.dataSourceId).toBe(1)
      expect(parsed.databaseName).toBe('testdb')
      expect(parsed.schemaName).toBe('public')
      expect(parsed.chartMode).toBe('bar')
      expect(parsed.showLabel).toBe(true)
      expect(parsed.thousandsColumns).toEqual(['amount'])
    })
  })

  describe('parseLayout', () => {
    it('should parse valid JSON', () => {
      const json = stringifyLayout([sampleWidget])
      const widgets = parseLayout(json)
      expect(widgets).toHaveLength(1)
      expect(widgets[0].i).toBe('widget-1')
      expect(widgets[0].sql).toBe('SELECT * FROM users')
    })

    it('should parse empty array', () => {
      const widgets = parseLayout('[]')
      expect(widgets).toEqual([])
    })

    it('should return empty array for invalid JSON', () => {
      const widgets = parseLayout('{invalid json')
      expect(widgets).toEqual([])
    })

    it('should return empty array for non-array JSON', () => {
      const widgets = parseLayout('{"i": "widget-1"}')
      expect(widgets).toEqual([])
    })

    it('should return empty array for null', () => {
      const widgets = parseLayout('null')
      expect(widgets).toEqual([])
    })

    it('should return empty array for empty string', () => {
      const widgets = parseLayout('')
      expect(widgets).toEqual([])
    })

    it('should filter out widgets with missing required fields', () => {
      const dirtyJson = '[{"i":"widget-1","x":0,"y":0,"w":6,"h":4}]'
      const widgets = parseLayout(dirtyJson)
      // Missing sql and dataSourceId, should be filtered out
      expect(widgets).toHaveLength(0)
    })

    it('should tolerate partial data and fill defaults', () => {
      const partialJson = '[{"i":"w1","sql":"SELECT 1","dataSourceId":1}]'
      const widgets = parseLayout(partialJson)
      expect(widgets).toHaveLength(1)
      expect(widgets[0].i).toBe('w1')
      expect(widgets[0].sql).toBe('SELECT 1')
      expect(widgets[0].dataSourceId).toBe(1)
      // Defaults filled
      expect(widgets[0].x).toBe(0)
      expect(widgets[0].y).toBe(0)
      expect(widgets[0].w).toBe(6)
      expect(widgets[0].h).toBe(4)
      expect(widgets[0].title).toBe('未命名部件')
      expect(widgets[0].chartMode).toBe('bar')
      expect(widgets[0].showLabel).toBe(true)
    })

    it('should preserve widget order', () => {
      const widgets: DashboardWidget[] = [
        { ...sampleWidget, i: 'widget-3', title: 'Third' },
        { ...sampleWidget, i: 'widget-1', title: 'First' },
        { ...sampleWidget, i: 'widget-2', title: 'Second' }
      ]
      const json = stringifyLayout(widgets)
      const parsed = parseLayout(json)
      expect(parsed[0].title).toBe('Third')
      expect(parsed[1].title).toBe('First')
      expect(parsed[2].title).toBe('Second')
    })
  })

  describe('layout size limits', () => {
    it('should handle 64KB boundary', () => {
      // Generate enough widgets to approach 64KB
      const widgets: DashboardWidget[] = []
      for (let i = 0; i < 80; i++) {
        widgets.push({
          i: `widget-${i}`,
          x: (i % 2) * 6,
          y: Math.floor(i / 2) * 4,
          w: 6,
          h: 4,
          title: `图表 ${i}`.repeat(10), // ~80 chars
          sql: 'SELECT * FROM users WHERE id = ?'.repeat(5), // ~180 chars
          dataSourceId: 1,
          databaseName: 'testdb',
          schemaName: 'public',
          chartMode: 'bar',
          showLabel: true,
          thousandsColumns: []
        })
      }
      const json = stringifyLayout(widgets)
      const sizeKB = new Blob([json]).size / 1024
      // Should be under 64KB for 80 widgets with moderate content
      expect(sizeKB).toBeLessThan(64)
      // Parse should succeed
      const parsed = parseLayout(json)
      expect(parsed).toHaveLength(80)
    })

    it('should serialize and parse minimal widget', () => {
      const minimal: DashboardWidget = {
        i: 'w1',
        x: 0,
        y: 0,
        w: 6,
        h: 4,
        title: 'Test Widget',
        sql: 'SELECT 1',
        dataSourceId: 1,
        chartMode: 'bar'
      }
      const json = stringifyLayout([minimal])
      const parsed = parseLayout(json)
      expect(parsed).toHaveLength(1)
      expect(parsed[0].i).toBe('w1')
      expect(parsed[0].sql).toBe('SELECT 1')
    })
  })

  describe('chartMode validation', () => {
    it('should accept all valid chart modes', () => {
      const modes: Array<'bar' | 'column' | 'line' | 'pie' | 'table'> = ['bar', 'column', 'line', 'pie', 'table']
      modes.forEach(mode => {
        const widget: DashboardWidget = { ...sampleWidget, chartMode: mode }
        const json = stringifyLayout([widget])
        const parsed = parseLayout(json)
        expect(parsed[0].chartMode).toBe(mode)
      })
    })
  })

  describe('coordinate and size validation', () => {
    it('should preserve grid coordinates', () => {
      const widgets: DashboardWidget[] = [
        { ...sampleWidget, i: 'w1', x: 0, y: 0, w: 6, h: 4 },
        { ...sampleWidget, i: 'w2', x: 6, y: 0, w: 6, h: 4 },
        { ...sampleWidget, i: 'w3', x: 0, y: 4, w: 12, h: 6 }
      ]
      const json = stringifyLayout(widgets)
      const parsed = parseLayout(json)
      expect(parsed[0]).toMatchObject({ x: 0, y: 0, w: 6, h: 4 })
      expect(parsed[1]).toMatchObject({ x: 6, y: 0, w: 6, h: 4 })
      expect(parsed[2]).toMatchObject({ x: 0, y: 4, w: 12, h: 6 })
    })

    it('should allow full-width widget', () => {
      const widget: DashboardWidget = { ...sampleWidget, w: 12 }
      const json = stringifyLayout([widget])
      const parsed = parseLayout(json)
      expect(parsed[0].w).toBe(12)
    })

    it('should allow tall widgets', () => {
      const widget: DashboardWidget = { ...sampleWidget, h: 8 }
      const json = stringifyLayout([widget])
      const parsed = parseLayout(json)
      expect(parsed[0].h).toBe(8)
    })
  })
})
