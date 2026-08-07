import type { ErModelRelation, ErModelTable } from './erModelStorage'
import type { ErThemePalette } from './erTheme'

export interface ErSvgNodePosition { x: number; y: number }
export interface ErSvgExportOptions {
  title: string
  tables: ErModelTable[]
  relations: ErModelRelation[]
  nodePositions: Record<string, ErSvgNodePosition>
  palette: ErThemePalette
}

const NODE_WIDTH = 300
const HEADER_HEIGHT = 38
const ROW_HEIGHT = 25
const NODE_PADDING_BOTTOM = 10
const CANVAS_PADDING = 44
const TITLE_HEIGHT = 48

function xmlText(value: unknown): string {
  return String(value ?? '').replace(/[&<>]/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' })[char]!)
}

function xmlAttr(value: unknown): string {
  return xmlText(value).replace(/["']/g, char => char === '"' ? '&quot;' : '&apos;')
}

function safeId(value: string): string {
  return value.replace(/[^A-Za-z0-9_.:-]+/g, '_')
}

function tableHeight(table: ErModelTable): number {
  return HEADER_HEIGHT + Math.max(table.columns.length, 1) * ROW_HEIGHT + NODE_PADDING_BOTTOM
}

function fallbackPosition(index: number): ErSvgNodePosition {
  const columns = 4
  return { x: (index % columns) * 380, y: Math.floor(index / columns) * 300 }
}

function relationMappings(relation: ErModelRelation) {
  return relation.columnMappings?.length
    ? relation.columnMappings
    : [{ sourceColumn: relation.sourceColumn, targetColumn: relation.targetColumn }]
}

export function buildErModelSvg(options: ErSvgExportOptions): string {
  if (!options.tables.length) throw new Error('ER 模型中没有可导出的表')
  const tableById = new Map(options.tables.map(table => [table.id, table]))
  const rawPositions = new Map(options.tables.map((table, index) => [table.id, options.nodePositions[table.id] || fallbackPosition(index)]))
  const minX = Math.min(...[...rawPositions.values()].map(position => position.x))
  const minY = Math.min(...[...rawPositions.values()].map(position => position.y))
  const normalizedPositions = new Map<string, ErSvgNodePosition>()
  for (const [tableId, position] of rawPositions) {
    normalizedPositions.set(tableId, {
      x: position.x - minX + CANVAS_PADDING,
      y: position.y - minY + CANVAS_PADDING + TITLE_HEIGHT,
    })
  }
  const width = Math.max(640, ...options.tables.map(table => normalizedPositions.get(table.id)!.x + NODE_WIDTH + CANVAS_PADDING))
  const height = Math.max(420, ...options.tables.map(table => normalizedPositions.get(table.id)!.y + tableHeight(table) + CANVAS_PADDING))
  const fkColumns = new Set<string>()
  for (const relation of options.relations) {
    for (const mapping of relationMappings(relation)) fkColumns.add(`${relation.targetTable}::${mapping.targetColumn}`)
  }

  const edges = options.relations.map((relation, index) => {
    const parent = tableById.get(relation.sourceTable)
    const child = tableById.get(relation.targetTable)
    const parentPosition = normalizedPositions.get(relation.sourceTable)
    const childPosition = normalizedPositions.get(relation.targetTable)
    if (!parent || !child || !parentPosition || !childPosition) return ''
    const childOnRight = childPosition.x >= parentPosition.x
    const startX = childOnRight ? parentPosition.x + NODE_WIDTH : parentPosition.x
    const endX = childOnRight ? childPosition.x : childPosition.x + NODE_WIDTH
    const startY = parentPosition.y + tableHeight(parent) / 2
    const endY = childPosition.y + tableHeight(child) / 2
    const bend = Math.max(70, Math.abs(endX - startX) * 0.45)
    const control1 = childOnRight ? startX + bend : startX - bend
    const control2 = childOnRight ? endX - bend : endX + bend
    const label = relationMappings(relation).map(mapping => `${mapping.sourceColumn} → ${mapping.targetColumn}`).join(', ')
    const labelX = (startX + endX) / 2
    const labelY = (startY + endY) / 2 - 8
    return `<g class="er-relation" data-relation-id="${xmlAttr(relation.id)}"><path id="edge-${safeId(relation.id || String(index))}" d="M ${startX} ${startY} C ${control1} ${startY}, ${control2} ${endY}, ${endX} ${endY}" fill="none" stroke="${xmlAttr(options.palette.edge)}" stroke-width="2.2" marker-end="url(#er-arrow)"/><rect x="${labelX - 64}" y="${labelY - 13}" width="128" height="20" rx="5" fill="${xmlAttr(options.palette.edgeLabelBackground)}" opacity="0.96"/><text x="${labelX}" y="${labelY + 2}" text-anchor="middle" class="edge-label">${xmlText(label)}</text></g>`
  }).filter(Boolean).join('\n')

  const nodes = options.tables.map(table => {
    const position = normalizedPositions.get(table.id)!
    const heightForTable = tableHeight(table)
    const rows = table.columns.length ? table.columns.map((column, index) => {
      const y = HEADER_HEIGHT + index * ROW_HEIGHT
      const foreignKey = column.foreignKey || fkColumns.has(`${table.id}::${column.name}`)
      const badge = column.primaryKey && foreignKey ? 'PK/FK' : column.primaryKey ? 'PK' : foreignKey ? 'FK' : ''
      const defaultText = column.defaultValue ? ` = ${column.defaultValue}` : ''
      const nullableText = column.nullable ? '' : ' NOT NULL'
      return `<g class="er-column" data-column-name="${xmlAttr(column.name)}"><rect x="1" y="${y}" width="${NODE_WIDTH - 2}" height="${ROW_HEIGHT}" fill="${index % 2 ? '#f8fafc' : '#ffffff'}"/><text x="12" y="${y + 17}" class="badge">${xmlText(badge)}</text><text x="65" y="${y + 17}" class="column-name">${xmlText(column.name)}</text><text x="${NODE_WIDTH - 12}" y="${y + 17}" text-anchor="end" class="column-type">${xmlText(column.dataType + nullableText + defaultText)}</text></g>`
    }).join('\n') : `<text x="${NODE_WIDTH / 2}" y="${HEADER_HEIGHT + 20}" text-anchor="middle" class="empty">暂无字段</text>`
    return `<g class="er-table" data-table-id="${xmlAttr(table.id)}" data-table-name="${xmlAttr(table.name)}" transform="translate(${position.x} ${position.y})"><rect width="${NODE_WIDTH}" height="${heightForTable}" rx="8" fill="#ffffff" stroke="#64748b" stroke-width="1.5"/><path d="M 8 0 H ${NODE_WIDTH - 8} Q ${NODE_WIDTH} 0 ${NODE_WIDTH} 8 V ${HEADER_HEIGHT} H 0 V 8 Q 0 0 8 0 Z" fill="#e0e7ff"/><text x="14" y="25" class="table-title">${xmlText(table.name)}</text>${rows}</g>`
  }).join('\n')

  return `<?xml version="1.0" encoding="UTF-8"?>\n<svg xmlns="http://www.w3.org/2000/svg" width="${Math.ceil(width)}" height="${Math.ceil(height)}" viewBox="0 0 ${Math.ceil(width)} ${Math.ceil(height)}" role="img" aria-label="${xmlAttr(options.title)}"><defs><marker id="er-arrow" markerWidth="12" markerHeight="9" refX="10" refY="4.5" orient="auto" markerUnits="strokeWidth"><path d="M 0 0 L 12 4.5 L 0 9 Z" fill="${xmlAttr(options.palette.edge)}"/></marker></defs><style>text{font-family:"Microsoft YaHei","PingFang SC","Noto Sans CJK SC",Arial,sans-serif}.diagram-title{font-size:22px;font-weight:700;fill:#e2e8f0}.table-title{font-size:15px;font-weight:700;fill:#1e1b4b}.column-name{font-size:12px;font-weight:600;fill:#0f172a}.column-type{font-size:10px;fill:#475569}.badge{font-size:9px;font-weight:700;fill:#b45309}.edge-label{font-size:9px;fill:${xmlAttr(options.palette.edgeLabel)}}.empty{font-size:11px;fill:#94a3b8}</style><rect width="100%" height="100%" fill="${xmlAttr(options.palette.canvasBackground)}"/><text x="${CANVAS_PADDING}" y="34" class="diagram-title">${xmlText(options.title)}</text><g class="er-relations">${edges}</g><g class="er-tables">${nodes}</g></svg>`
}
