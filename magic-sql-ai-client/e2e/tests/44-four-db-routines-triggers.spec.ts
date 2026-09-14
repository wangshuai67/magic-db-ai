import { expect, test } from '../fixtures/authenticated.fixture'
import { apiCreateDataSource, apiDeleteDataSource, apiEvictMetadataCache, apiExecuteSelect, apiExecuteSql, apiGetDataSourceList, apiGetFunctions, apiGetProcedures, apiGetTriggers } from '../helpers/api-helpers'
import { runCleanupActions, runCleanupAllowingMissingObject } from '../helpers/cleanup-helpers'
import { FOUR_DB_DIALECTS, fourDbTableName, requireFourDbConfigs, selectedFourDbEngines } from '../config/four-db-matrix'
import { getDatabaseByType } from '../config/databases'

const ENABLED = /^(1|true|yes|on)$/i.test(process.env.ENABLE_FOUR_DB_MATRIX?.trim() || '')
const RUN_ID = `${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`
const TARGETS = selectedFourDbEngines()

test.skip(!ENABLED, '四库真实矩阵需显式设置 ENABLE_FOUR_DB_MATRIX=1')
test('四库 routine/trigger 配置门禁', () => expect(requireFourDbConfigs().map(x => x.engine)).toEqual(TARGETS))

for (const engine of TARGETS) {
  test(`[${engine}] 函数 + 过程 + 触发器创建、枚举、执行和清理`, async ({ request }) => {
    test.setTimeout(150_000)
    const config = getDatabaseByType(engine)
    if (!config) throw new Error(`${engine} routine configuration unavailable`)
    const d = FOUR_DB_DIALECTS[engine]
    const databaseName = d.executionDatabaseName(config)
    const table = fourDbTableName(engine, `rt_${RUN_ID}`)
    const fn = fourDbTableName(engine, `fn_${RUN_ID}`)
    const proc = fourDbTableName(engine, `pr_${RUN_ID}`)
    const trigger = fourDbTableName(engine, `tr_${RUN_ID}`)
    const triggerFn = fourDbTableName(engine, `tf_${RUN_ID}`)
    const name = `E2E-FourDB-Routine-${engine}-${RUN_ID}`
    let id: number | undefined
    const created = new Set<string>()
    const blockers: Error[] = []
    let primaryError: unknown
    try {
      id = await apiCreateDataSource(request, { ...config, name })
      for (const [kind, sql] of createSql(engine, d, { table, fn, proc, trigger, triggerFn })) {
        const result = await apiExecuteSql(request, { dataSourceId: id, databaseName, schemaName: d.schemaName, sql })
        if (!result.success && engine === 'MySQL' && (kind === 'function' || kind === 'trigger') && /SUPER privilege|log_bin_trust_function_creators|errorCode=1419/i.test(result.message)) {
          const blocker = new Error(`BLOCKED: MySQL ${kind} creation requires SUPER or log_bin_trust_function_creators=ON: ${result.message}`)
          blockers.push(blocker)
          test.info().annotations.push({ type: 'environment-blocked', description: blocker.message })
          continue
        }
        expect(result.success, `${engine} create ${kind}: ${result.message}`).toBe(true)
        created.add(kind)
      }
      await apiEvictMetadataCache(request, id)
      if (created.has('function')) expect(lower(await apiGetFunctions(request, id, databaseName, d.schemaName))).toContain(fn.toLowerCase())
      expect(lower(await apiGetProcedures(request, id, databaseName, d.schemaName))).toContain(proc.toLowerCase())
      if (created.has('trigger')) expect(lower(await apiGetTriggers(request, id, databaseName, d.schemaName))).toContain(trigger.toLowerCase())

      if (created.has('function')) {
        const functionResult = await apiExecuteSelect(request, { dataSourceId: id, databaseName, schemaName: d.schemaName, sql: callFunction(engine, d, fn), maxRows: 1 })
        expect(functionResult.success, functionResult.message).toBe(true)
        expect(Number(Object.values(functionResult.data[0] || {})[0])).toBe(42)
      }

      const called = await apiExecuteSql(request, { dataSourceId: id, databaseName, schemaName: d.schemaName, sql: callProcedure(engine, d, proc) })
      expect(called.success, called.message).toBe(true)
      const inserted = await apiExecuteSql(request, { dataSourceId: id, databaseName, schemaName: d.schemaName, sql: `INSERT INTO ${d.qualifyTable(table)} (${d.quoteIdentifier('id')}, ${d.quoteIdentifier('touched')}) VALUES (20, 0)` })
      expect(inserted.success, inserted.message).toBe(true)
      const verified = await apiExecuteSelect(request, { dataSourceId: id, databaseName, schemaName: d.schemaName, sql: `SELECT ${d.quoteIdentifier('id')}, ${d.quoteIdentifier('touched')} FROM ${d.qualifyTable(table)} ORDER BY ${d.quoteIdentifier('id')}`, maxRows: 10 })
      expect(verified.success, verified.message).toBe(true)
      expect(verified.data.map(row => Number(value(row, 'id')))).toEqual([10, 20])
      expect(verified.data.map(row => Number(value(row, 'touched')))).toEqual(created.has('trigger') ? [1, 1] : [0, 0])
      if (blockers.length) throw new AggregateError(blockers, blockers.map(error => error.message).join('; '))
    } catch (error) { primaryError = error; throw error } finally {
      const cleanup = []
      if (id) {
        for (const [kind, sql] of dropSql(engine, d, { table, fn, proc, trigger, triggerFn })) if (created.has(kind)) cleanup.push({ label: `${engine} drop ${kind}`, run: () => runCleanupAllowingMissingObject(`drop ${kind}`, () => apiExecuteSql(request, { dataSourceId: id!, databaseName, schemaName: d.schemaName, sql })) })
        cleanup.push({ label: `${engine} routine residue`, run: async () => {
          await apiEvictMetadataCache(request, id!)
          const all = lower([...(await apiGetFunctions(request, id!, databaseName, d.schemaName)), ...(await apiGetProcedures(request, id!, databaseName, d.schemaName)), ...(await apiGetTriggers(request, id!, databaseName, d.schemaName))])
          const residue = [fn, proc, trigger, triggerFn].filter(x => all.includes(x.toLowerCase()))
          if (residue.length) throw new Error(`${engine} routine residue=${residue.join(',')}`)
        }})
        cleanup.push({ label: `${engine} delete routine datasource`, run: () => apiDeleteDataSource(request, id!) })
      }
      cleanup.push({ label: `${engine} routine datasource residue`, run: async () => { if ((await apiGetDataSourceList(request)).some(x => x.name === name)) throw new Error(`${engine} routine datasource residue`) } })
      try { await runCleanupActions(cleanup, `${engine} routine lifecycle`) } catch (e) { if (primaryError) throw new AggregateError([primaryError, e]); throw e }
    }
  })
}

type D = typeof FOUR_DB_DIALECTS[keyof typeof FOUR_DB_DIALECTS]
function createSql(engine: string, d: D, n: Record<string,string>): Array<[string,string]> {
  const t=d.qualifyTable(n.table), q=d.quoteIdentifier
  if(engine==='MySQL') return [
    ['table',`CREATE TABLE ${t} (${q('id')} BIGINT PRIMARY KEY, ${q('touched')} INT NOT NULL)`],
    ['function',`CREATE FUNCTION ${q(n.fn)}(p INT) RETURNS INT DETERMINISTIC NO SQL RETURN p + 1`],
    ['procedure',`CREATE PROCEDURE ${q(n.proc)}() INSERT INTO ${t} (${q('id')},${q('touched')}) VALUES (10,0)`],
    ['trigger',`CREATE TRIGGER ${q(n.trigger)} BEFORE INSERT ON ${t} FOR EACH ROW SET NEW.${q('touched')} = 1`],
  ]
  if(engine==='PostgreSQL') return [
    ['table',`CREATE TABLE ${t} (${q('id')} BIGINT PRIMARY KEY, ${q('touched')} INTEGER NOT NULL)`],
    ['function',`CREATE FUNCTION ${q(n.fn)}(p INTEGER) RETURNS INTEGER LANGUAGE SQL IMMUTABLE AS $$ SELECT p + 1 $$`],
    ['procedure',`CREATE PROCEDURE ${q(n.proc)}() LANGUAGE SQL AS $$ INSERT INTO ${t} (${q('id')},${q('touched')}) VALUES (10,0) $$`],
    ['triggerFunction',`CREATE FUNCTION ${q(n.triggerFn)}() RETURNS TRIGGER LANGUAGE plpgsql AS $$ BEGIN NEW.${q('touched')} := 1; RETURN NEW; END $$`],
    ['trigger',`CREATE TRIGGER ${q(n.trigger)} BEFORE INSERT ON ${t} FOR EACH ROW EXECUTE FUNCTION ${q(n.triggerFn)}()`],
  ]
  if(engine==='SQLServer') return [
    ['table',`CREATE TABLE ${t} (${q('id')} BIGINT PRIMARY KEY, ${q('touched')} INT NOT NULL)`],
    ['function',`CREATE FUNCTION [dbo].${q(n.fn)}(@p INT) RETURNS INT AS BEGIN RETURN @p + 1 END`],
    ['procedure',`CREATE PROCEDURE [dbo].${q(n.proc)} AS INSERT INTO ${t} (${q('id')},${q('touched')}) VALUES (10,0)`],
    ['trigger',`CREATE TRIGGER [dbo].${q(n.trigger)} ON ${t} AFTER INSERT AS UPDATE target SET ${q('touched')}=1 FROM ${t} target JOIN inserted i ON target.${q('id')}=i.${q('id')}`],
  ]
  return [
    ['table',`CREATE TABLE ${t} (${q('id')} NUMBER(19) PRIMARY KEY, ${q('touched')} NUMBER(1) NOT NULL)`],
    ['function',`CREATE OR REPLACE FUNCTION ${q(n.fn)}(p NUMBER) RETURN NUMBER IS BEGIN RETURN p + 1; END;`],
    ['procedure',`CREATE OR REPLACE PROCEDURE ${q(n.proc)} IS BEGIN INSERT INTO ${t} (${q('id')},${q('touched')}) VALUES (10,0); END;`],
    ['trigger',`CREATE OR REPLACE TRIGGER ${q(n.trigger)} BEFORE INSERT ON ${t} FOR EACH ROW BEGIN :NEW.${q('touched')} := 1; END;`],
  ]
}
function dropSql(engine:string,d:D,n:Record<string,string>):Array<[string,string]>{const q=d.quoteIdentifier;if(engine==='PostgreSQL')return [['trigger',`DROP TRIGGER ${q(n.trigger)} ON ${d.qualifyTable(n.table)}`],['triggerFunction',`DROP FUNCTION ${q(n.triggerFn)}()`],['procedure',`DROP PROCEDURE ${q(n.proc)}()`],['function',`DROP FUNCTION ${q(n.fn)}(INTEGER)`],['table',d.dropTableSql(n.table)]];if(engine==='SQLServer')return [['trigger',`DROP TRIGGER [dbo].${q(n.trigger)}`],['procedure',`DROP PROCEDURE [dbo].${q(n.proc)}`],['function',`DROP FUNCTION [dbo].${q(n.fn)}`],['table',d.dropTableSql(n.table)]];return [['trigger',`DROP TRIGGER ${q(n.trigger)}`],['procedure',`DROP PROCEDURE ${q(n.proc)}`],['function',`DROP FUNCTION ${q(n.fn)}`],['table',d.dropTableSql(n.table)]]}
function callFunction(engine:string,d:D,name:string){const call=engine==='SQLServer'?`[dbo].${d.quoteIdentifier(name)}(41)`:engine==='Oracle'?`${d.quoteIdentifier(name)}(41)`:engine==='PostgreSQL'?`${d.quoteIdentifier(name)}(41)`:`${d.quoteIdentifier(name)}(41)`;return `SELECT ${call} AS result_value${engine==='Oracle'?' FROM dual':''}`}
function callProcedure(engine:string,d:D,name:string){if(engine==='SQLServer')return `EXEC [dbo].${d.quoteIdentifier(name)}`;if(engine==='Oracle')return `BEGIN ${d.quoteIdentifier(name)}; END;`;return `CALL ${d.quoteIdentifier(name)}()`}
function lower(x:string[]){return x.map(v=>v.toLowerCase())}
function value(row:Record<string,unknown>,key:string){return Object.entries(row).find(([k])=>k.toLowerCase()===key)?.[1]}
