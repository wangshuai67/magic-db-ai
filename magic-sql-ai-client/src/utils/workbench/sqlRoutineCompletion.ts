import type { DbObjectInfo } from '../../types/databaseObject'
import type { SqlHintRoutine, SqlHintRoutineScope } from '../../types/workbench'

/**
 * 程序对象补全的懒加载契约。
 * 顶层对象按当前 schema 读取一次；Package 成员只在输入 `PACKAGE.` 时读取。
 */
export interface SqlRoutineResolver {
  getScope(): Promise<SqlHintRoutineScope>
  getPackageMembers(packageName: string): Promise<SqlHintRoutine[]>
}

export interface SqlRoutineResolverContext {
  loadObjects(objectKind: 'function' | 'procedure' | 'package'): Promise<DbObjectInfo[]>
  loadPackageMembers(packageName: string): Promise<DbObjectInfo[]>
}

function toRoutine(info: DbObjectInfo): SqlHintRoutine | null {
  if (info.objectType !== 'function' && info.objectType !== 'procedure') return null
  return {
    name: info.name,
    schemaName: info.schemaName || undefined,
    kind: info.objectType,
    signature: info.signature || undefined,
    packageName: info.packageName || undefined,
  }
}

/**
 * 当前连接/schema 生命周期内去重请求；失败不固化，下一次补全仍可重试。
 */
export function createSqlRoutineResolver(ctx: SqlRoutineResolverContext): SqlRoutineResolver {
  let scope: SqlHintRoutineScope | undefined
  let scopePending: Promise<SqlHintRoutineScope> | undefined
  const packageCache = new Map<string, SqlHintRoutine[]>()
  const packagePending = new Map<string, Promise<SqlHintRoutine[]>>()

  return {
    getScope() {
      if (scope) return Promise.resolve(scope)
      if (scopePending) return scopePending
      scopePending = Promise.all([
        ctx.loadObjects('function'),
        ctx.loadObjects('procedure'),
        ctx.loadObjects('package'),
      ]).then(([functions, procedures, packages]) => {
        scope = {
          routines: [...functions, ...procedures]
            .map(toRoutine)
            .filter((routine): routine is SqlHintRoutine => Boolean(routine && !routine.packageName)),
          packages: Array.from(new Set(packages.map(info => info.name).filter(Boolean))),
        }
        return scope
      }).finally(() => {
        scopePending = undefined
      })
      return scopePending
    },

    getPackageMembers(packageName: string) {
      const key = packageName.toLowerCase()
      const cached = packageCache.get(key)
      if (cached) return Promise.resolve(cached)
      const pending = packagePending.get(key)
      if (pending) return pending
      const request = ctx.loadPackageMembers(packageName)
        .then(items => items.map(toRoutine).filter((routine): routine is SqlHintRoutine => Boolean(routine)))
        .then(items => {
          packageCache.set(key, items)
          return items
        })
        .finally(() => {
          packagePending.delete(key)
        })
      packagePending.set(key, request)
      return request
    },
  }
}
