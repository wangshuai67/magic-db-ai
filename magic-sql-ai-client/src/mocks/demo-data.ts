export type DemoEnvironment = 'TEST' | 'SIT' | 'DEV' | 'UAT' | 'STAGING' | 'PROD'

export interface DemoConnection {
  id: number
  name: string
  dbType: string
  host: string
  port: number
  databaseName: string
  username: string
  status: 'online' | 'warning' | 'offline'
  environment?: DemoEnvironment
}

export const demoConnections: DemoConnection[] = [
  { id: 1, name: '生产主库-MySQL', dbType: 'MySQL', host: '192.0.2.10', port: 3306, databaseName: 'order_center', username: 'readonly', status: 'online', environment: 'PROD' },
  { id: 2, name: '数据仓库-ClickHouse', dbType: 'ClickHouse', host: '198.51.100.20', port: 8123, databaseName: 'analytics', username: 'bi_user', status: 'online', environment: 'STAGING' },
  { id: 3, name: '信创-国产化沙箱', dbType: 'GaussDB', host: '203.0.113.30', port: 8000, databaseName: 'domestic_demo', username: 'admin', status: 'warning', environment: 'UAT' },
  { id: 4, name: '本地沙箱', dbType: 'SQLite', host: 'local', port: 0, databaseName: 'demo.db', username: 'n/a', status: 'online', environment: 'DEV' }
]

export const demoSchemaTree = [
  {
    name: 'order_center',
    children: [
      { name: 'orders', children: ['columns', 'indexes', 'foreign keys'] },
      { name: 'order_items', children: ['columns', 'indexes', 'foreign keys'] },
      { name: 'customers', children: ['columns', 'indexes', 'foreign keys'] },
      { name: 'inventory_snapshots', children: ['columns', 'indexes'] }
    ]
  },
  {
    name: 'analytics',
    children: [
      { name: 'dashboard_metrics', children: ['columns', 'partitions'] },
      { name: 'sales_daily', children: ['columns', 'partitions'] },
      { name: 'events_stream', children: ['columns', 'partitions'] }
    ]
  }
]

export const demoTableRows = Array.from({ length: 18 }).map((_, i) => ({
  tableName: `order_fact_${i + 1}`,
  rows: Math.round(Math.random() * 200000),
  engine: i % 2 === 0 ? 'InnoDB' : 'MergeTree',
  collation: 'utf8mb4_general_ci',
  dataLength: `${(10 + i) * 128} KB`,
  createdAt: `2026-03-${String((i % 25) + 1).padStart(2, '0')} 10:${String(i % 60).padStart(2, '0')}:00`
}))

export const demoSqlResult = Array.from({ length: 14 }).map((_, i) => ({
  order_id: 12000 + i,
  customer_name: ['张三', '李四', '王五', '赵六'][i % 4],
  amount: (100 + i * 7.5).toFixed(2),
  region: ['华东', '华北', '华南'][i % 3],
  created_at: `2026-04-${String((i % 28) + 1).padStart(2, '0')}`
}))

/** 工作台点击表节点时，中间区域预览用的列与行（本地生成） */
export interface TablePreviewColumn {
  prop: string
  label: string
  width?: number
  minWidth?: number
  /** 列数据类型，用于单元格编辑器选择 */
  dataType?: string
}

export function getTablePreview(tableKey: string): { columns: TablePreviewColumn[]; data: Record<string, string | number>[] } {
  const n = 12
  const pick = <T>(arr: T[], i: number) => arr[i % arr.length]

  const schemas: Record<string, () => { columns: TablePreviewColumn[]; data: Record<string, string | number>[] }> = {
    orders: () => ({
      columns: [
        { prop: 'order_id', label: 'order_id', width: 100 },
        { prop: 'customer_name', label: 'customer_name', minWidth: 120 },
        { prop: 'amount', label: 'amount', width: 100 },
        { prop: 'region', label: 'region', width: 90 },
        { prop: 'created_at', label: 'created_at', width: 120 }
      ],
      data: Array.from({ length: n }, (_, i) => ({
        order_id: 12000 + i,
        customer_name: pick(['张三', '李四', '王五', '赵六'], i),
        amount: (100 + i * 7.5).toFixed(2),
        region: pick(['华东', '华北', '华南'], i),
        created_at: `2026-04-${String((i % 28) + 1).padStart(2, '0')}`
      }))
    }),
    order_items: () => ({
      columns: [
        { prop: 'item_id', label: 'item_id', width: 100 },
        { prop: 'order_id', label: 'order_id', width: 100 },
        { prop: 'product_id', label: 'product_id', width: 110 },
        { prop: 'quantity', label: 'quantity', width: 90 },
        { prop: 'item_price', label: 'item_price', width: 110 }
      ],
      data: Array.from({ length: n }, (_, i) => ({
        item_id: 88001 + i,
        order_id: 12000 + (i % 5),
        product_id: 3000 + (i % 7),
        quantity: (i % 4) + 1,
        item_price: (19.9 + i * 3.1).toFixed(2)
      }))
    }),
    customers: () => ({
      columns: [
        { prop: 'customer_id', label: 'customer_id', width: 110 },
        { prop: 'name', label: 'name', minWidth: 120 },
        { prop: 'email', label: 'email', minWidth: 180 },
        { prop: 'tier', label: 'tier', width: 90 }
      ],
      data: Array.from({ length: n }, (_, i) => ({
        customer_id: 5000 + i,
        name: pick(['Acme 零售', '星河科技', '远航物流', '晨光书店'], i),
        email: `user${i}@example.com`,
        tier: pick(['金卡', '银卡', '普通'], i)
      }))
    }),
    inventory_snapshots: () => ({
      columns: [
        { prop: 'sku', label: 'sku', width: 120 },
        { prop: 'qty', label: 'qty', width: 80 },
        { prop: 'snapshot_at', label: 'snapshot_at', minWidth: 140 }
      ],
      data: Array.from({ length: n }, (_, i) => ({
        sku: `SKU-${1000 + i}`,
        qty: (i * 13) % 500,
        snapshot_at: `2026-04-16 08:${String(i % 60).padStart(2, '0')}:00`
      }))
    }),
    dashboard_metrics: () => ({
      columns: [
        { prop: 'metric', label: 'metric', minWidth: 160 },
        { prop: 'value', label: 'value', width: 100 },
        { prop: 'day', label: 'day', width: 110 }
      ],
      data: Array.from({ length: n }, (_, i) => ({
        metric: pick(['dau', 'revenue', 'latency_p99', 'error_rate'], i),
        value: (1000 + i * 17).toFixed(1),
        day: `2026-04-${String((i % 20) + 1).padStart(2, '0')}`
      }))
    }),
    sales_daily: () => ({
      columns: [
        { prop: 'day', label: 'day', width: 110 },
        { prop: 'region', label: 'region', width: 90 },
        { prop: 'gmv', label: 'gmv', width: 110 }
      ],
      data: Array.from({ length: n }, (_, i) => ({
        day: `2026-04-${String((i % 25) + 1).padStart(2, '0')}`,
        region: pick(['华东', '华北', '华南', '西南'], i),
        gmv: (50000 + i * 1200).toFixed(0)
      }))
    }),
    events_stream: () => ({
      columns: [
        { prop: 'event_id', label: 'event_id', width: 110 },
        { prop: 'event_type', label: 'event_type', minWidth: 120 },
        { prop: 'payload_kb', label: 'payload_kb', width: 100 }
      ],
      data: Array.from({ length: n }, (_, i) => ({
        event_id: `evt_${900000 + i}`,
        event_type: pick(['page_view', 'purchase', 'refund', 'signup'], i),
        payload_kb: (0.5 + i * 0.12).toFixed(2)
      }))
    })
  }

  const fn = schemas[tableKey] || schemas.orders
  return fn()
}

/** Monaco / 编辑器 SQL 补全：库名、表名、列名（由演示 schema 推导） */
export interface SqlHintTable {
  name: string
  columns: string[]
}

export interface SqlHintSchema {
  databases: string[]
  tables: SqlHintTable[]
}

export function getWorkbenchSqlHintSchema(): SqlHintSchema {
  const databases = demoSchemaTree.map(d => d.name)
  const tables: SqlHintTable[] = []
  for (const db of demoSchemaTree) {
    for (const t of db.children) {
      const { columns } = getTablePreview(t.name)
      tables.push({ name: t.name, columns: columns.map(c => c.prop) })
    }
  }
  return { databases, tables }
}

/** 工作台下方结果区：表格或 DDL/代码 */
export type WorkbenchResultKind = 'grid' | 'code'

export type WorkbenchResultViewType = 'data' | 'meta' | 'dbObject'
export type WorkbenchTableMetaKey = 'columns' | 'indexes' | 'foreign keys' | 'partitions'

export interface WorkbenchBrowserResult {
  breadcrumb: string
  subtitle?: string
  truncated?: boolean
  maxRows?: number
  kind: WorkbenchResultKind
  viewType?: WorkbenchResultViewType
  dbName?: string
  tableKey?: string
  metaKey?: WorkbenchTableMetaKey
  objectKind?: 'view' | 'function' | 'procedure' | 'trigger' | 'query'
  objectName?: string
  columns: TablePreviewColumn[]
  rows: Record<string, unknown>[]
  code?: string
  /** 服务端分页：总行数（含未加载的行） */
  totalRows?: number
  /** 是否为服务端分页模式 */
  serverPaginated?: boolean
  /** 服务端分页：当前使用的SQL（翻页时重新执行） */
  paginationSql?: string
  /** 当前结果集来源的表名（用于DML生成） */
  tableName?: string
  /** 主键列名列表（用于DML生成WHERE子句） */
  primaryKeyColumns?: string[]
  /** 列元数据（nullable、maxLength 等，用于提交前校验） */
  columnMeta?: Record<string, { nullable?: boolean; maxLength?: number; dataType?: string; comment?: string }>
  /** 结果集只读（SHOW/DESC/EXPLAIN 等非表数据不可编辑） */
  readOnly?: boolean
}

function grid(
  breadcrumb: string,
  subtitle: string | undefined,
  columns: TablePreviewColumn[],
  rows: Record<string, unknown>[],
  extra?: Partial<Pick<WorkbenchBrowserResult, 'viewType' | 'dbName' | 'tableKey' | 'metaKey'>>
): WorkbenchBrowserResult {
  return { breadcrumb, subtitle, kind: 'grid', columns, rows, ...(extra || {}) }
}

function codeView(
  breadcrumb: string,
  subtitle: string | undefined,
  text: string,
  extra?: Partial<Pick<WorkbenchBrowserResult, 'viewType' | 'dbName' | 'tableKey' | 'metaKey' | 'objectKind' | 'objectName'>>
): WorkbenchBrowserResult {
  return { breadcrumb, subtitle, kind: 'code', columns: [], rows: [], code: text, ...(extra || {}) }
}

/** 列定义（点击「列」节点） */
export function getTableColumnMeta(tableKey: string, dbName: string): WorkbenchBrowserResult {
  const { columns: cols } = getTablePreview(tableKey)
  const types = ['bigint', 'varchar(128)', 'decimal(12,2)', 'datetime', 'text', 'int', 'json']
  const rows = cols.map((c, i) => ({
    column_name: c.prop,
    ordinal: i + 1,
    data_type: types[i % types.length],
    nullable: i === 0 ? 'NO' : 'YES',
    column_key: i === 0 ? 'PRI' : i === 3 ? 'UNI' : '',
    extra: i === 0 ? 'auto_increment' : '',
    comment: i === 0 ? '主键' : i === 2 ? '金额' : ''
  }))
  return grid(
    `${dbName} · ${tableKey} · 列`,
    '字段定义（示例）',
    [
      { prop: 'column_name', label: '列名', minWidth: 130 },
      { prop: 'ordinal', label: '#', width: 50 },
      { prop: 'data_type', label: '类型', width: 120 },
      { prop: 'nullable', label: '可空', width: 70 },
      { prop: 'column_key', label: '键', width: 70 },
      { prop: 'extra', label: '额外', width: 110 },
      { prop: 'comment', label: '注释', minWidth: 100 }
    ],
    rows,
    { viewType: 'meta', dbName, tableKey, metaKey: 'columns' }
  )
}

/** 索引（点击「索引」） */
export function getTableIndexMeta(tableKey: string, dbName: string): WorkbenchBrowserResult {
  const pkCol = getTablePreview(tableKey).columns[0]?.prop ?? 'id'
  const rows = [
    { index_name: 'PRIMARY', index_type: 'BTREE', columns: pkCol, non_unique: '否', cardinality: '882k' },
    {
      index_name: `idx_${tableKey}_time`,
      index_type: 'BTREE',
      columns: 'created_at, region',
      non_unique: '是',
      cardinality: '120k'
    },
    { index_name: `idx_${tableKey}_cover`, index_type: 'BTREE', columns: 'status, amount', non_unique: '是', cardinality: '45k' }
  ]
  return grid(
    `${dbName} · ${tableKey} · 索引`,
    '索引清单（示例）',
    [
      { prop: 'index_name', label: '索引名', minWidth: 140 },
      { prop: 'index_type', label: '类型', width: 90 },
      { prop: 'columns', label: '列', minWidth: 160 },
      { prop: 'non_unique', label: '非唯一', width: 80 },
      { prop: 'cardinality', label: '基数', width: 90 }
    ],
    rows,
    { viewType: 'meta', dbName, tableKey, metaKey: 'indexes' }
  )
}

/** 外键（点击「外键」） */
export function getTableForeignKeyMeta(tableKey: string, dbName: string): WorkbenchBrowserResult {
  const rows = [
    {
      constraint_name: `fk_${tableKey}_cust`,
      column_name: 'customer_id',
      referenced_table: 'customers',
      referenced_column: 'customer_id',
      on_update: 'CASCADE',
      on_delete: 'RESTRICT'
    },
    {
      constraint_name: `fk_${tableKey}_ord`,
      column_name: 'order_id',
      referenced_table: 'orders',
      referenced_column: 'order_id',
      on_update: 'NO ACTION',
      on_delete: 'SET NULL'
    }
  ]
  return grid(
    `${dbName} · ${tableKey} · 外键`,
    '引用完整性（示例）',
    [
      { prop: 'constraint_name', label: '约束名', minWidth: 150 },
      { prop: 'column_name', label: '本表列', width: 120 },
      { prop: 'referenced_table', label: '引用表', width: 120 },
      { prop: 'referenced_column', label: '引用列', width: 110 },
      { prop: 'on_update', label: 'ON UPDATE', width: 110 },
      { prop: 'on_delete', label: 'ON DELETE', width: 110 }
    ],
    rows,
    { viewType: 'meta', dbName, tableKey, metaKey: 'foreign keys' }
  )
}

/** 分区（ClickHouse 等） */
export function getTablePartitionMeta(tableKey: string, dbName: string): WorkbenchBrowserResult {
  const rows = [
    { partition: 'p202604', expression: 'toYYYYMM(day)', rows_est: '1.2M', size_mb: '420' },
    { partition: 'p202603', expression: 'toYYYYMM(day)', rows_est: '980k', size_mb: '390' },
    { partition: 'p202602', expression: 'toYYYYMM(day)', rows_est: '760k', size_mb: '305' }
  ]
  return grid(
    `${dbName} · ${tableKey} · 分区`,
    '分区元数据（示例）',
    [
      { prop: 'partition', label: '分区', width: 110 },
      { prop: 'expression', label: '表达式', minWidth: 140 },
      { prop: 'rows_est', label: '估算行数', width: 100 },
      { prop: 'size_mb', label: '大小(MB)', width: 100 }
    ],
    rows,
    { viewType: 'meta', dbName, tableKey, metaKey: 'partitions' }
  )
}

export type DbArtifactKind = 'view' | 'function' | 'procedure' | 'trigger' | 'query'

export function getDbArtifactResult(kind: DbArtifactKind, name: string, dbName: string): WorkbenchBrowserResult {
  const b = `${dbName} · ${name}`
  if (kind === 'view') {
    return codeView(
      `${b} · 视图`,
      'DDL（示例）',
      `CREATE OR REPLACE VIEW \`${name}\` AS\nSELECT DATE(created_at) AS d,\n       region,\n       COUNT(*) AS cnt,\n       SUM(amount) AS gmv\nFROM orders\nWHERE created_at >= CURRENT_DATE - INTERVAL 90 DAY\nGROUP BY 1, 2;`,
      { viewType: 'dbObject', dbName, objectKind: kind, objectName: name }
    )
  }
  if (kind === 'function') {
    return codeView(
      `${b} · 函数`,
      '定义（示例）',
      `DELIMITER $$\nCREATE FUNCTION \`${name}\`(p_region VARCHAR(16))\nRETURNS DECIMAL(14,2)\nDETERMINISTIC\nBEGIN\n  RETURN (SELECT SUM(amount) FROM orders WHERE region = p_region LIMIT 1);\nEND$$\nDELIMITER ;`,
      { viewType: 'dbObject', dbName, objectKind: kind, objectName: name }
    )
  }
  if (kind === 'procedure') {
    return codeView(
      `${b} · 存储过程`,
      '定义（示例）',
      `DELIMITER $$\nCREATE PROCEDURE \`${name}\`(IN p_days INT)\nBEGIN\n  DELETE FROM tmp_metrics;\n  INSERT INTO tmp_metrics\n  SELECT * FROM dashboard_metrics WHERE day >= CURRENT_DATE - INTERVAL p_days DAY;\nEND$$\nDELIMITER ;`,
      { viewType: 'dbObject', dbName, objectKind: kind, objectName: name }
    )
  }
  if (kind === 'trigger') {
    return codeView(
      `${b} · 触发器`,
      '定义（示例）',
      `DELIMITER $$\nCREATE TRIGGER \`${name}\`\nBEFORE UPDATE ON orders\nFOR EACH ROW\nBEGIN\n  IF NEW.amount < 0 THEN\n    SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'invalid amount';\n  END IF;\nEND$$\nDELIMITER ;`,
      { viewType: 'dbObject', dbName, objectKind: kind, objectName: name }
    )
  }
  /* saved query */
  return codeView(
    `${b} · 已保存查询`,
    'SQL 片段（示例）',
    `-- ${name}\nSELECT o.order_id, c.name AS customer_name, o.amount\nFROM orders o\nJOIN customers c ON c.customer_id = o.customer_id\nWHERE o.created_at >= CURRENT_DATE - INTERVAL 7 DAY\nORDER BY o.amount DESC\nLIMIT 500;`,
    { viewType: 'dbObject', dbName, objectKind: kind, objectName: name }
  )
}

export const demoViewNames = ['v_order_daily', 'v_customer_tier', 'v_region_gmv']
export const demoFunctionNames = ['fn_calc_tax', 'fn_region_label']
export const demoProcedureNames = ['sp_refresh_dashboard', 'sp_archive_orders']
export const demoTriggerNames = ['tr_orders_bi', 'tr_orders_au']
export const demoSavedQueryNames = ['近7天华东订单', '库存快照核对', '慢查询 Top20']

export const productFeatureCatalog = [
  { module: '连接中心', feature: '连接模板市场', phase: 'P1', status: 'planned' },
  { module: '连接中心', feature: 'SSH/HTTP/Proxy全链路', phase: 'P1', status: 'planned' },
  { module: '工作台', feature: '多窗口布局与拖拽停靠', phase: 'P1', status: 'designed' },
  { module: '工作台', feature: '结果集百万行虚拟滚动', phase: 'P2', status: 'planned' },
  { module: 'AI 助手', feature: '多 Agent 协同诊断', phase: 'P2', status: 'planned' },
  { module: 'AI 助手', feature: '语义记忆与会话档案', phase: 'P2', status: 'designed' },
  { module: '治理与运维', feature: 'SQL 审批流', phase: 'P2', status: 'planned' },
  { module: '治理与运维', feature: '慢 SQL 根因分析', phase: 'P3', status: 'planned' },
  { module: '团队协作', feature: '共享查询与注释', phase: 'P3', status: 'planned' },
  { module: '扩展生态', feature: '插件市场', phase: 'P3', status: 'planned' }
]
