import { expect, type Download, type Locator, type Page } from '@playwright/test'
import * as path from 'node:path'
import * as fs from 'node:fs/promises'

export type ObjectTreeNodeType = 'connection' | 'database' | 'schema' | 'folder' | 'table' | 'view' | 'column'
export type ObjectTreeNodeName = string | RegExp

export interface ObjectTreeNodeTarget {
  type: ObjectTreeNodeType
  name: ObjectTreeNodeName
  parentNames?: ObjectTreeNodeName[]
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

export function treeNode(page: Page, target: ObjectTreeNodeTarget): Locator {
  let scope = page.locator('.left-panel').first()
  for (const parentName of target.parentNames ?? []) {
    const parentLabel = scope.locator(TREE_LABEL_SELECTOR).filter({ hasText: exactNameMatcher(parentName) }).first()
    const parentNode = parentLabel.locator(TREE_NODE_XPATH)
    scope = childScope(parentNode)
  }
  const label = scope.locator(TREE_LABEL_SELECTOR).filter({ hasText: exactNameMatcher(target.name) }).first()
  return label.locator(TREE_NODE_XPATH)
}

export async function expandTreeNode(page: Page, target: ObjectTreeNodeTarget, timeout = 20_000): Promise<Locator> {
  const node = treeNode(page, target)
  await expect(node, `对象树节点不可见: ${String(target.name)}`).toBeVisible({ timeout })
  const expanded = await node.evaluate(element => element.classList.contains('is-expanded')).catch(() => false)
  if (!expanded) {
    const switcher = node.locator(':scope > .el-tree-node__content .el-tree-node__expand-icon').first()
    await expect(switcher, `对象树节点不可展开: ${String(target.name)}`).toBeVisible({ timeout })
    await switcher.click()
  }
  await expect(node).toHaveClass(/is-expanded/, { timeout })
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
