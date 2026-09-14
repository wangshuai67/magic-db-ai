import { expect, test, type APIRequestContext } from '../fixtures/authenticated.fixture'
import { apiCreateDataSource, apiDeleteDataSource, apiEvictMetadataCache, apiExecuteSql, apiGetDataSourceList, apiGetTableDetail, apiGetTables, apiGetViews } from '../helpers/api-helpers'
import { runCleanupActions, runCleanupAllowingMissingObject } from '../helpers/cleanup-helpers'
import { FOUR_DB_DIALECTS, fourDbTableName, requireFourDbConfigs, selectedFourDbEngines } from '../config/four-db-matrix'
import { getDatabaseByType } from '../config/databases'

const ENABLED = /^(1|true|yes|on)$/i.test(process.env.ENABLE_FOUR_DB_MATRIX?.trim() || '')
const API_BASE_URL = `${process.env.TEST_BASE_URL || 'http://localhost:18080'}/api`
const RUN_ID = `${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`
const TARGETS = selectedFourDbEngines()

test.skip(!ENABLED, '四库真实矩阵需显式设置 ENABLE_FOUR_DB_MATRIX=1')
test.describe.configure({ mode: 'serial' })
test('四库对象元数据配置门禁', () => expect(requireFourDbConfigs().map(x => x.engine)).toEqual(TARGETS))

for (const engine of TARGETS) {
  test(`[${engine}] 表/视图/列/主键/唯一索引/普通索引/外键/DDL/缓存`, async ({ request }) => {
    test.setTimeout(150_000)
    const config = getDatabaseByType(engine)
    if (!config) throw new Error(`${engine} metadata configuration unavailable`)
    const d = FOUR_DB_DIALECTS[engine]
    const databaseName = d.executionDatabaseName(config)
    const parent = fourDbTableName(engine, `mp_${RUN_ID}`)
    const child = fourDbTableName(engine, `mc_${RUN_ID}`)
    const view = fourDbTableName(engine, `mv_${RUN_ID}`)
    const index = fourDbTableName(engine, `mi_${RUN_ID}`)
    const unique = fourDbTableName(engine, `mu_${RUN_ID}`)
    const name = `E2E-FourDB-Metadata-${engine}-${RUN_ID}`
    let id: number | undefined
    const created: string[] = []
    let primaryError: unknown
    try {
      id = await apiCreateDataSource(request, { ...config, name })
      for (const [kind, sql] of metadataSql(engine, d, { parent, child, view, index, unique })) {
        const result = await apiExecuteSql(request, { dataSourceId: id, databaseName, schemaName: d.schemaName, sql })
        expect(result.success, `${kind}: ${result.message}`).toBe(true)
        created.push(kind)
      }
      await apiEvictMetadataCache(request, id)
      expect(normalize(await apiGetTables(request, id, databaseName, d.schemaName))).toEqual(expect.arrayContaining(normalize([parent, child])))
      expect(normalize(await apiGetViews(request, id, databaseName, d.schemaName))).toContain(view.toLowerCase())

      const detail = await apiGetTableDetail(request, id, child, databaseName, d.schemaName) as any
      const columns = detail.columns || []
      expect(columns.map((c: any) => String(c.columnName).toLowerCase())).toEqual(expect.arrayContaining(['id', 'parent_id', 'code']))
      expect(columns.find((c: any) => String(c.columnName).toLowerCase() === 'id')?.primaryKey).toBe(true)
      const indices = detail.indices || []
      expect(indices.some((x: any) => String(x.indexName).toLowerCase() === index.toLowerCase())).toBe(true)
      expect(indices.some((x: any) => String(x.indexName).toLowerCase() === unique.toLowerCase() && x.unique === true)).toBe(true)
      expect((detail.foreignKeys || []).some((fk: any) => String(fk.referencedTableName).toLowerCase() === parent.toLowerCase())).toBe(true)

      const ddl = await getTableDdl(request, id, databaseName, d.schemaName, child)
      expect(ddl.toUpperCase()).toContain('CREATE TABLE')
      expect(ddl.toLowerCase()).toContain(child.toLowerCase())
      expect(ddl.toUpperCase()).toContain('FOREIGN KEY')
      await apiEvictMetadataCache(request, id)
      expect(normalize(await apiGetTables(request, id, databaseName, d.schemaName))).toContain(child.toLowerCase())
    } catch (error) { primaryError = error; throw error } finally {
      const cleanup = []
      if (id) {
        const drops = metadataDrops(engine, d, { parent, child, view })
        for (const [kind, sql] of drops) if (created.includes(kind)) cleanup.push({ label: `${engine} drop ${kind}`, run: () => runCleanupAllowingMissingObject(`drop ${kind}`, () => apiExecuteSql(request, { dataSourceId: id!, databaseName, schemaName: d.schemaName, sql })) })
        cleanup.push({ label: `${engine} object residue`, run: async () => {
          await apiEvictMetadataCache(request, id!)
          const all = normalize([...(await apiGetTables(request, id!, databaseName, d.schemaName)), ...(await apiGetViews(request, id!, databaseName, d.schemaName))])
          const residue = [parent, child, view].filter(x => all.includes(x.toLowerCase()))
          if (residue.length) throw new Error(`${engine} object residue=${residue.join(',')}`)
        }})
        cleanup.push({ label: `${engine} delete metadata datasource`, run: () => apiDeleteDataSource(request, id!) })
      }
      cleanup.push({ label: `${engine} metadata datasource residue`, run: async () => { if ((await apiGetDataSourceList(request)).some(x => x.name === name)) throw new Error(`${engine} metadata datasource residue`) } })
      try { await runCleanupActions(cleanup, `${engine} metadata lifecycle`) } catch (e) { if (primaryError) throw new AggregateError([primaryError, e]); throw e }
    }
  })
}

function metadataSql(engine: string, d: typeof FOUR_DB_DIALECTS[keyof typeof FOUR_DB_DIALECTS], n: Record<string,string>): Array<[string,string]> {
  const q = d.quoteIdentifier, p = d.qualifyTable(n.parent), c = d.qualifyTable(n.child)
  const text = engine === 'Oracle' ? 'VARCHAR2(60)' : engine === 'SQLServer' ? 'NVARCHAR(60)' : 'VARCHAR(60)'
  const id = engine === 'Oracle' ? 'NUMBER(19)' : 'BIGINT'
  return [
    ['parent', `CREATE TABLE ${p} (${q('id')} ${id} PRIMARY KEY, ${q('label')} ${text} NOT NULL)`],
    ['child', `CREATE TABLE ${c} (${q('id')} ${id} PRIMARY KEY, ${q('parent_id')} ${id} NOT NULL, ${q('code')} ${text} NOT NULL, CONSTRAINT ${q(n.unique)} UNIQUE (${q('code')}), CONSTRAINT ${q(`fk_${n.child}`.slice(0,30))} FOREIGN KEY (${q('parent_id')}) REFERENCES ${p} (${q('id')}))`],
    ['index', `CREATE INDEX ${q(n.index)} ON ${c} (${q('parent_id')})`],
    ['view', `CREATE VIEW ${d.qualifyTable(n.view)} AS SELECT ${q('id')}, ${q('code')} FROM ${c}`],
  ]
}
function metadataDrops(engine: string, d: typeof FOUR_DB_DIALECTS[keyof typeof FOUR_DB_DIALECTS], n: Record<string,string>): Array<[string,string]> {
  const suffix = engine === 'Oracle' ? '' : ''
  return [['view', `DROP VIEW ${d.qualifyTable(n.view)}${suffix}`], ['child', d.dropTableSql(n.child)], ['parent', d.dropTableSql(n.parent)]]
}
async function getTableDdl(request: APIRequestContext, id: number, databaseName: string, schemaName: string|undefined, tableName: string): Promise<string> {
  const response = await request.get(`${API_BASE_URL}/metadata/ddl/table`, { params: { dataSourceId: id, databaseName, schemaName, tableName, includeIndexes: true, includeForeignKeys: true } })
  const body = await response.json() as any
  expect(body.code, body.message).toBe(200)
  return String(body.data || '')
}
function normalize(values: string[]): string[] { return values.map(x => x.toLowerCase()) }
