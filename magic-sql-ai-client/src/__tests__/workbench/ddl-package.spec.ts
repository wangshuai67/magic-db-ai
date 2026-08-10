import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

const ddlTab = readFileSync('src/components/workbench/tabs/DdlTab.vue', 'utf-8')
const workbench = readFileSync('src/views/WorkbenchView.vue', 'utf-8')
const tabs = readFileSync('src/stores/tabs.ts', 'utf-8')

describe('DdlTab 支持 Oracle 程序包', () => {
  it('包规范 / 包体有独立标签', () => {
    expect(ddlTab).toContain("package: '包规范'")
    expect(ddlTab).toContain("package_body: '包体'")
  })

  it('包规范 / 包体有图标、tag 与颜色类', () => {
    expect(ddlTab).toContain("case 'package':")
    expect(ddlTab).toContain("case 'package_body': return 'warning'")
    expect(ddlTab).toContain('.ddl-kind-icon.is-package_body')
  })

  it('程序对象使用专用源码读取、预览、保存与重读验证链路', () => {
    expect(ddlTab).toContain('getRoutineSource(')
    expect(ddlTab).toContain('previewRoutineSource(payload)')
    expect(ddlTab).toContain('saveRoutineSource(payload)')
    expect(ddlTab).toContain("if (!result.verified) throw new Error('服务端未确认重新读取结果')")
  })

  it('保存失败保留编辑草稿，并明确展示只读原因', () => {
    expect(ddlTab).toContain('saveError.value = e?.message || \'保存源码失败\'')
    expect(ddlTab).toContain('routineSource.readOnlyReason')
    expect(ddlTab).toContain(':read-only="!editing"')
  })
})

describe('ObjectInfo 契约容纳程序包', () => {
  it('tabs store 的 objectKind 包含 package / package_body', () => {
    expect(tabs).toContain("'package' | 'package_body'")
  })
})

describe('工作台程序包节点接线', () => {
  it('程序包目录只对 Oracle 系出现，并按 package / package_body 分别取数', () => {
    expect(workbench).toContain("packages: '程序包'")
    expect(workbench).toContain("'procedures', 'packages', 'triggers'")
    expect(workbench).toContain("loadObjectsForDatabase(data.connId, dbName, schemaName, 'package')")
    expect(workbench).toContain("loadObjectsForDatabase(data.connId, dbName, schemaName, 'package_body')")
    expect(workbench).toContain('buildPackageNodes([...spec, ...body], routineCtx)')
  })

  it('函数 / 存储过程目录改用强类型对象接口', () => {
    expect(workbench).toContain("buildRoutineNodes(objects, 'function', routineCtx)")
    expect(workbench).toContain("buildRoutineNodes(objects, 'procedure', routineCtx)")
  })

  it('DDL 标题使用真实对象名，而不是「包规范」这种显示名', () => {
    expect(workbench).toContain('const objectName = data.objectInfo?.name || data.name')
    expect(workbench).toContain('const objectName = node.objectInfo?.name || node.name')
  })

  it('程序包分组节点不提供对象级操作', () => {
    expect(workbench).toContain("case 'packageGroup':")
    expect(workbench).toContain("{ label: '复制程序包名', action: 'copy-name', icon: CopyDocument }")
  })

  it('展开程序包时才加载成员，并保留规范 / 包体子节点', () => {
    expect(workbench).toContain("data.nodeKind === 'packageGroup' && data.packageName")
    expect(workbench).toContain('await loadPackageMemberNodes(data as RoutineNavNode, getPackageMembers)')
  })
})
