import { expect, type Download, type Locator, type Page } from '@playwright/test'
import * as path from 'node:path'
import * as fs from 'node:fs/promises'

export type ObjectTreeNodeType =
  | 'connection'
  | 'conn'
  | 'database'
  | 'schema'
  | 'folder'
  | 'table'
  | 'view'
  | 'column'
  | 'meta'
  | 'dbObject'
  | 'loadMore'
  | 'key'
  | 'packageGroup'
export type ObjectTreeNodeName = string | RegExp

export interface ObjectTreeNodeTarget {
  type: ObjectTreeNodeType
  name: ObjectTreeNodeName
  parentNames?: ObjectTreeNodeName[]
  parentTypes?: ObjectTreeNodeType[]
  objectKind?: string
  folderKind?: string
}

const TREE_LABEL_SELECTOR = '.tree-label, .el-tree-node__label'
const TREE_NODE_XPATH = 'xpath=ancestor::div[contains(concat(" ", normalize-space(@class), " "), " el-tree-node ")][1]'

function exactNameMatcher(name: ObjectTreeNodeName): string | RegExp {
  if (name instanceof RegExp) return name
  return new RegExp(`^${name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`)
}

function childScope(node: Locator): Locator {
  return node.locator(':scope > .el-tree-node__children')
}

function attributeValue(value: string): string {
  return value.replace(/\\/g, '\\\\').replace(/"/g, '\\"')
}

export function objectTreeNodeSelector(
  target: Pick<ObjectTreeNodeTarget, 'type' | 'objectKind' | 'folderKind'>,
): string {
  const aliases: Partial<Record<ObjectTreeNodeType, { nodeKind: string; objectKind?: string }>> = {
    connection: { nodeKind: 'conn' },
    conn: { nodeKind: 'conn' },
    view: { nodeKind: 'dbObject', objectKind: 'view' },
    column: { nodeKind: 'meta' },
  }
  const resolved = aliases[target.type] ?? { nodeKind: target.type }
  const objectKind = target.objectKind ?? resolved.objectKind
  return [
    '.tree-row',
    `[data-node-kind="${attributeValue(resolved.nodeKind)}"]`,
    objectKind ? `[data-object-kind="${attributeValue(objectKind)}"]` : '',
    target.folderKind ? `[data-folder-kind="${attributeValue(target.folderKind)}"]` : '',
  ].join('')
}

function nodeInScope(
  page: Page,
  scope: Locator,
  name: ObjectTreeNodeName,
  type?: ObjectTreeNodeType,
  directChild = false,
  objectKind?: string,
  folderKind?: string,
): Locator {
  const rowSelector = type
    ? objectTreeNodeSelector({ type, objectKind, folderKind })
    : '.tree-row'
  const selector = directChild
    ? `:scope > .el-tree-node > .el-tree-node__content > ${rowSelector}`
    : `.el-tree-node__content > ${rowSelector}`
  const exactLabel = page.locator(TREE_LABEL_SELECTOR).filter({ hasText: exactNameMatcher(name) })
  return scope.locator(selector).filter({ has: exactLabel }).first().locator(TREE_NODE_XPATH)
}

export function treeNode(page: Page, target: ObjectTreeNodeTarget): Locator {
  let scope = page.locator('.left-panel').first()
  let directChild = false
  for (const [index, parentName] of (target.parentNames ?? []).entries()) {
    const parentNode = nodeInScope(
      page,
      scope,
      parentName,
      target.parentTypes?.[index],
      directChild,
    )
    scope = childScope(parentNode)
    directChild = true
  }
  return nodeInScope(
    page,
    scope,
    target.name,
    target.type,
    directChild,
    target.objectKind,
    target.folderKind,
  )
}

export async function clickTreeNodeAndAssert(
  page: Page,
  target: ObjectTreeNodeTarget,
  assertAfterClick?: (node: Locator) => Promise<void> | void,
  timeout = 20_000,
): Promise<Locator> {
  const node = treeNode(page, target)
  await expect(node, `对象树节点不可见: ${String(target.name)}`).toBeVisible({ timeout })
  const row = node.locator(`:scope > .el-tree-node__content > ${objectTreeNodeSelector(target)}`).first()
  await expect(row).toBeVisible({ timeout })
  await row.scrollIntoViewIfNeeded()
  await row.click({ button: 'left', timeout })
  await expect(page.locator('.wb-context-menu:visible')).toHaveCount(0, { timeout })
  await assertAfterClick?.(node)
  return node
}

export async function expectTreeContextMenuInvariant(
  page: Page,
  menu: Locator,
  expectedLabels: string[] = [],
  timeout = 20_000,
): Promise<void> {
  await expect(menu).toBeVisible({ timeout })
  await expect(page.locator('.wb-context-menu:visible')).toHaveCount(1, { timeout })
  await expect.poll(() => menu.locator('.ctx-item').count(), {
    message: '右键菜单必须至少包含一个菜单项',
    timeout,
  }).toBeGreaterThan(0)
  for (const label of expectedLabels) {
    await expect(menu.locator('.ctx-item-label').filter({ hasText: exactNameMatcher(label) }).first()).toBeVisible({ timeout })
  }
  const layout = await menu.evaluate(element => {
    const rect = element.getBoundingClientRect()
    return {
      insideViewport: rect.left >= 0
        && rect.top >= 0
        && rect.right <= window.innerWidth + 1
        && rect.bottom <= window.innerHeight + 1,
      noHorizontalOverflow: element.scrollWidth <= element.clientWidth + 1,
    }
  })
  expect(layout.insideViewport, '右键菜单不得溢出浏览器 viewport').toBe(true)
  expect(layout.noHorizontalOverflow, '右键菜单不得出现横向内容溢出').toBe(true)
}

export async function expandTreeNode(page: Page, target: ObjectTreeNodeTarget, timeout = 20_000): Promise<Locator> {
  const node = treeNode(page, target)
  await expect(node, `对象树节点不可见: ${String(target.name)}`).toBeVisible({ timeout })
  // 点击箭头存在落空竞争（Oracle XE 偶发首次点击不生效；2026-09-08 SQLServer 实测
  // 折叠节点同样预置 children 容器，「容器是否存在」不能判定点击是否生效）。
  // 因此保留原版单次点击语义：每轮重试 = 重新执行「读状态 → 必要时点一次 → 验证」，
  // 点击前用 is-expanded class 快照判断，class 翻转后绝不再点，避免二次点击折叠。
  await expect(async () => {
    const expandedBefore = await node.evaluate(element => element.classList.contains('is-expanded')).catch(() => false)
    if (!expandedBefore) {
      const switcher = node.locator(':scope > .el-tree-node__content .el-tree-node__expand-icon').first()
      await expect(switcher).toBeVisible({ timeout: 5_000 })
      await switcher.click({ timeout: 5_000 })
    }
    await expect(node).toHaveClass(/is-expanded/, { timeout: 5_000 })
  }, `对象树节点不可展开: ${String(target.name)}`).toPass({ timeout })
  await expect(node.locator(':scope > .el-tree-node__content .el-tree-node__loading-icon')).toHaveCount(0, { timeout })
  return node
}

export async function openTreeContextMenu(page: Page, target: ObjectTreeNodeTarget, timeout = 20_000): Promise<Locator> {
  const node = treeNode(page, target)
  await expect(node, `对象树节点不可见: ${String(target.name)}`).toBeVisible({ timeout })
  const row = node.locator(':scope > .el-tree-node__content > .tree-row').first()
  await expect(row).toBeVisible({ timeout })
  await row.scrollIntoViewIfNeeded()
  await expect(page.locator('.wb-context-menu:visible')).toHaveCount(0, { timeout })
  await row.click({ button: 'right', timeout })
  const menu = page.locator('.wb-context-menu:visible').first()
  await expect(menu, `右键菜单未打开: ${String(target.name)}`).toBeVisible({ timeout })
  return menu
}

export async function clickContextMenuPath(page: Page, labels: string[], timeout = 10_000): Promise<void> {
  if (!labels.length) throw new Error('右键菜单路径不能为空')
  let scope = page.locator('.wb-context-menu:visible').first()
  await expect(scope).toBeVisible({ timeout })
  for (let index = 0; index < labels.length; index += 1) {
    const label = labels[index]
    const labelNode = scope.locator('.ctx-item-label').filter({ hasText: exactNameMatcher(label) }).first()
    await expect(labelNode, `右键菜单项不可见: ${labels.slice(0, index + 1).join(' > ')}`).toBeVisible({ timeout })
    const item = labelNode.locator('..')
    if (index < labels.length - 1) {
      await item.hover()
      scope = item.locator(':scope > .ctx-submenu')
      await expect(scope).toBeVisible({ timeout })
    } else {
      await expect(item).toBeVisible({ timeout })
      await item.dispatchEvent('click', { bubbles: true, cancelable: true })
      await expect(page.locator('.wb-context-menu:visible')).toHaveCount(0, { timeout })
    }
  }
}

export async function waitForTaskStatus(page: Page, status: 'SUCCESS' | 'FAILED' | 'CANCELLED', timeout = 60_000): Promise<void> {
  await expect(page.getByText(new RegExp(`(^|\\s)${status}($|\\s)`, 'i')).last()).toBeVisible({ timeout })
}

/**
 * 触发一次下载并落盘。
 *
 * 默认等 90s 而不是 30s：库级导出（数据字典 / Schema DDL / 备份）是逐表拉
 * table-detail，SQLServer 那种几百张表的库在缓存冷的时候单次就要 30s 以上，
 * 30s 上限会把「慢但正常」误判成失败。没有任何调用方是在断言"不该下载"，
 * 所以放宽上限只会让慢路径通过，不会掩盖缺陷。
 */
export async function captureDownload(page: Page, trigger: () => Promise<void>, outputDir: string, timeout = 90_000): Promise<{ download: Download; filePath: string }> {
  await fs.mkdir(outputDir, { recursive: true })
  const [download] = await Promise.all([page.waitForEvent('download', { timeout }), trigger()])
  const failure = await download.failure()
  if (failure) throw new Error(`浏览器下载失败: ${failure}`)
  const suggested = download.suggestedFilename() || `download-${Date.now()}`
  const filePath = path.join(outputDir, suggested)
  await download.saveAs(filePath)
  const stat = await fs.stat(filePath)
  if (stat.size === 0) throw new Error(`下载文件为空: ${filePath}`)
  return { download, filePath }
}
