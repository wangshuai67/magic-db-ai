import { expect, test, type APIRequestContext } from '../fixtures/authenticated.fixture'
import { apiCreateDataSource, apiDeleteDataSource, apiExecuteSelect, apiExecuteSql, apiGetDataSourceList } from '../helpers/api-helpers'
import { runCleanupActions, runCleanupAllowingMissingObject } from '../helpers/cleanup-helpers'
import { FOUR_DB_DIALECTS, fourDbTableName, requireFourDbConfigs, selectedFourDbEngines } from '../config/four-db-matrix'
import { getDatabaseByType } from '../config/databases'

const ENABLED = /^(1|true|yes|on)$/i.test(process.env.ENABLE_FOUR_DB_MATRIX?.trim() || '')
const API = `${process.env.TEST_BASE_URL || 'http://localhost:18080'}/api`
const RUN = `${Date.now().toString(36)}_${Math.random().toString(36).slice(2,7)}`
const TARGETS = selectedFourDbEngines()

test.skip(!ENABLED, '四库真实矩阵需显式设置 ENABLE_FOUR_DB_MATRIX=1')
test('四库慢查询配置门禁', () => expect(requireFourDbConfigs().map(x => x.engine)).toEqual(TARGETS))
for (const engine of TARGETS) test(`[${engine}] 慢查询采集返回本轮唯一对象`, async ({ request }) => {
  test.setTimeout(120_000)
  const config=getDatabaseByType(engine); if(!config) throw new Error(`${engine} unavailable`)
  const d=FOUR_DB_DIALECTS[engine], databaseName=d.executionDatabaseName(config)
  const table=fourDbTableName(engine,`slow_${RUN}`), name=`E2E-FourDB-Slow-${engine}-${RUN}`
  let id:number|undefined, created=false, primary:unknown
  try {
    id=await apiCreateDataSource(request,{...config,name})
    expect((await apiExecuteSql(request,{dataSourceId:id,databaseName,schemaName:d.schemaName,sql:d.createTableSql(table)})).success).toBe(true);created=true
    for(const sql of d.insertRowsSql(table))expect((await apiExecuteSql(request,{dataSourceId:id,databaseName,schemaName:d.schemaName,sql})).success).toBe(true)
    for(let i=0;i<3;i++){
      const result=await apiExecuteSelect(request,{dataSourceId:id,databaseName,schemaName:d.schemaName,sql:monitoredQuery(engine,d,table),maxRows:1})
      expect(result.success,result.message).toBe(true)
    }
    let rows:any[]=[]
    await expect.poll(async()=>{rows=await slowQueries(request,id!,databaseName);return rows.some(row=>String(row.sqlText||'').toLowerCase().includes(table.toLowerCase()))},{timeout:20_000,message:`${engine} slow-query collector did not return ${table}; collector may be disabled or permission blocked`}).toBe(true)
    const owned=rows.filter(row=>String(row.sqlText||'').toLowerCase().includes(table.toLowerCase()))
    expect(owned.length).toBeGreaterThan(0)
    expect(owned.every(row=>Number(row.executionTimeMs)>=0)).toBe(true)
  }catch(e){primary=e;throw e}finally{
    const cleanup=[]
    if(id&&created){cleanup.push({label:`${engine} drop slow table`,run:()=>runCleanupAllowingMissingObject(`drop ${table}`,()=>apiExecuteSql(request,{dataSourceId:id!,databaseName,schemaName:d.schemaName,sql:d.dropTableSql(table)}))});cleanup.push({label:`${engine} slow table residue`,run:async()=>{const r=await apiExecuteSql(request,{dataSourceId:id!,databaseName,schemaName:d.schemaName,sql:d.residueSql(table)});const n=Number(Object.values(r.data?.[0]||{})[0]);if(!r.success||n!==0)throw new Error(`${engine} slow table residue=${n}`)}})}
    if(id)cleanup.push({label:`${engine} delete slow datasource`,run:()=>apiDeleteDataSource(request,id!)})
    cleanup.push({label:`${engine} slow datasource residue`,run:async()=>{if((await apiGetDataSourceList(request)).some(x=>x.name===name))throw new Error(`${engine} slow datasource residue`)}})
    try{await runCleanupActions(cleanup,`${engine} slow query`)}catch(e){if(primary)throw new AggregateError([primary,e]);throw e}
  }
})
async function slowQueries(request:APIRequestContext,id:number,databaseName:string){const r=await request.get(`${API}/monitoring/slow-queries`,{params:{dataSourceId:id,databaseName,limit:200}});const j=await r.json() as any;expect(j.code,j.message).toBe(200);return Array.isArray(j.data)?j.data:[]}
function monitoredQuery(engine:string,d:typeof FOUR_DB_DIALECTS[keyof typeof FOUR_DB_DIALECTS],table:string):string{
  const owned=d.qualifyTable(table)
  if(engine==='MySQL')return `SELECT COUNT(*) FROM ${owned}, (SELECT SLEEP(0.2)) delay_probe`
  if(engine==='PostgreSQL')return `SELECT COUNT(*) FROM ${owned}, LATERAL (SELECT pg_sleep(0.2)) delay_probe`
  if(engine==='SQLServer')return `SELECT COUNT_BIG(*) FROM ${owned} owned, sys.all_objects a, sys.all_objects b`
  return `SELECT COUNT(*) FROM ${owned} owned, (SELECT object_id FROM all_objects WHERE ROWNUM <= 1000) a, (SELECT object_id FROM all_objects WHERE ROWNUM <= 100) b`
}
