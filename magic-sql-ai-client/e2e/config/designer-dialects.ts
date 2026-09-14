export interface DesignerDialect {
  dbType: string
  quoteChar: string
  quoteEndChar?: string
  autoIncrement?: string
  defaultPkType: string
  defaultStringType: string
  supportsAlterAddColumn: boolean
  schemaOrCatalog: 'catalog' | 'schema' | 'database'
  /** 在 UI 数据库/Schema 下拉中应选择的名称；未设置时使用 db.databaseName */
  uiDatabaseName?: string
  /** 对于 catalog+schema 结构的数据库，对象树中表所在的 schema 名称 */
  uiSchemaName?: string
}

export const DESIGNER_DIALECTS: Record<string, DesignerDialect> = {
  MySQL: {
    dbType: 'MySQL',
    quoteChar: '`',
    autoIncrement: 'AUTO_INCREMENT',
    defaultPkType: 'BIGINT',
    defaultStringType: 'VARCHAR(80)',
    supportsAlterAddColumn: true,
    schemaOrCatalog: 'catalog',
  },
  MariaDB: {
    dbType: 'MariaDB',
    quoteChar: '`',
    autoIncrement: 'AUTO_INCREMENT',
    defaultPkType: 'BIGINT',
    defaultStringType: 'VARCHAR(80)',
    supportsAlterAddColumn: true,
    schemaOrCatalog: 'catalog',
  },
  PostgreSQL: {
    dbType: 'PostgreSQL',
    quoteChar: '"',
    autoIncrement: '',
    defaultPkType: 'BIGINT',
    defaultStringType: 'VARCHAR(80)',
    supportsAlterAddColumn: true,
    schemaOrCatalog: 'schema',
    uiSchemaName: 'public',
  },
  openGauss: {
    dbType: 'openGauss',
    quoteChar: '"',
    autoIncrement: '',
    defaultPkType: 'BIGINT',
    defaultStringType: 'VARCHAR(80)',
    supportsAlterAddColumn: true,
    schemaOrCatalog: 'schema',
    uiSchemaName: 'public',
  },
  SQLServer: {
    dbType: 'SQLServer',
    quoteChar: '[',
    quoteEndChar: ']',
    autoIncrement: 'IDENTITY(1,1)',
    defaultPkType: 'BIGINT',
    defaultStringType: 'VARCHAR(80)',
    supportsAlterAddColumn: true,
    schemaOrCatalog: 'schema',
    uiSchemaName: 'dbo',
  },
  Oracle: {
    dbType: 'Oracle',
    quoteChar: '"',
    autoIncrement: '',
    defaultPkType: 'NUMBER',
    defaultStringType: 'VARCHAR2',
    supportsAlterAddColumn: true,
    schemaOrCatalog: 'schema',
    uiDatabaseName: 'SYSTEM',
  },
  TiDB: {
    dbType: 'TiDB',
    quoteChar: '`',
    autoIncrement: 'AUTO_INCREMENT',
    defaultPkType: 'BIGINT',
    defaultStringType: 'VARCHAR(80)',
    supportsAlterAddColumn: true,
    schemaOrCatalog: 'catalog',
  },
  ClickHouse: {
    dbType: 'ClickHouse',
    quoteChar: '`',
    autoIncrement: '',
    defaultPkType: 'Int64',
    defaultStringType: 'VARCHAR',
    supportsAlterAddColumn: true,
    schemaOrCatalog: 'catalog',
  },
  DM: {
    // 达梦把 schema 当库暴露（/metadata/schemas 返回空）：连接 → 库 → 表，无第二层 schema
    dbType: 'DM',
    quoteChar: '"',
    autoIncrement: '',
    defaultPkType: 'BIGINT',
    defaultStringType: 'VARCHAR(80)',
    supportsAlterAddColumn: true,
    schemaOrCatalog: 'schema',
    uiDatabaseName: 'MAGIC_TEST',
  },
  KingbaseES: {
    // 人大金仓 PG 系：public schema
    dbType: 'KingbaseES',
    quoteChar: '"',
    autoIncrement: '',
    defaultPkType: 'BIGINT',
    defaultStringType: 'VARCHAR(80)',
    supportsAlterAddColumn: true,
    schemaOrCatalog: 'schema',
    uiSchemaName: 'public',
  },
  SQLite: {
    dbType: 'SQLite',
    quoteChar: '"',
    autoIncrement: 'AUTOINCREMENT',
    defaultPkType: 'INTEGER',
    defaultStringType: 'TEXT',
    supportsAlterAddColumn: true,
    schemaOrCatalog: 'database',
    uiDatabaseName: 'main',
  },
}

export function getDesignerDialect(dbType: string): DesignerDialect | undefined {
  return DESIGNER_DIALECTS[dbType]
}
