import { expect, type Locator, type Page } from '@playwright/test'
import * as path from 'node:path'
import {
  clickContextMenuPath,
  expandTreeNode,
  openTreeContextMenu,
  treeNode,
  type ObjectTreeNodeTarget,
} from './object-tree-helpers'

export const TABLE_FOLDER_NAME = /^\u8868(?:\s*\(\d[\d,]*\))?$/

export function tableTreeTarget(
  connectionName: string,
  databaseName: string,
  tableName: string,
): ObjectTreeNodeTarget {
  return {
    type: 'table',
    name: tableName,
    parentNames: [connectionName, databaseName, TABLE_FOLDER_NAME],
  }
}

export async function openImportWizard(
  page: Page,
  connectionName: string,
  databaseName: string,
  tableName: string,
): Promise<Locator> {
  const connectionTarget: ObjectTreeNodeTarget = { type: 'connection', name: connectionName }
  const databaseTarget: ObjectTreeNodeTarget = {
    type: 'database',
    name: databaseName,
    parentNames: [connectionName],
  }
  const tableFolderTarget: ObjectTreeNodeTarget = {
    type: 'folder',
    name: TABLE_FOLDER_NAME,
    parentNames: [connectionName, databaseName],
  }
  const target = tableTreeTarget(connectionName, databaseName, tableName)

  await expandTreeNode(page, connectionTarget)
  await expandTreeNode(page, databaseTarget)
  await expandTreeNode(page, tableFolderTarget)

  // 树内搜索 UX 已改为独立结果面板（treeSearch 非空时整棵树 v-show 隐藏），
  // 旧「填搜索框 → 树内过滤定位」链路会让节点永远 hidden；
  // 定位由上方展开链与调用方（如 53 的 prepareTableTarget）的分页加载保证。
  await expect(treeNode(page, target), `对象树表节点不可见：${tableName}`).toBeVisible({ timeout: 20_000 })
  await openTreeContextMenu(page, target)
  await clickContextMenuPath(page, ['\u5bfc\u5165\u6570\u636e\u2026'])

  const dialog = page.locator('.import-wizard-dialog').last()
  await expect(dialog).toBeVisible({ timeout: 15_000 })
  await expect(dialog).toContainText(`\u76ee\u6807\u8868\uff1a${tableName}`)
  return dialog
}

export async function closeImportWizard(dialog: Locator): Promise<void> {
  const closeButton = dialog.locator('.el-dialog__headerbtn').first()
  if (await closeButton.isVisible().catch(() => false)) await closeButton.click()
  await expect(dialog).toBeHidden({ timeout: 10_000 })
}

export async function uploadAndReachOptions(
  dialog: Locator,
  filePath: string,
  expectedRows: number,
  expectedColumns?: number,
): Promise<void> {
  await dialog.locator('input[type="file"]').setInputFiles(filePath)
  await expect(dialog).toContainText(path.basename(filePath), { timeout: 10_000 })

  const nextButton = dialog.getByRole('button', { name: '\u4e0b\u4e00\u6b65', exact: true })
  await expect(nextButton).toBeEnabled({ timeout: 10_000 })
  await nextButton.click()

  await expect(dialog.locator('.iw-info-bar')).toContainText(`\u5171 ${expectedRows} \u884c`, { timeout: 10_000 })
  await expect(dialog.locator('.iw-preview-table')).toBeVisible()
  await nextButton.click()

  await expect(dialog.locator('.iw-map-table')).toBeVisible()
  if (expectedColumns !== undefined) {
    await expect(dialog.locator('.iw-map-table .el-select')).toHaveCount(expectedColumns)
  }
  await nextButton.click()

  await expect(dialog.locator('.iw-options-form')).toBeVisible()
  await expect(dialog.locator('.iw-sql-code')).not.toBeEmpty()
}

export async function executeImport(dialog: Locator): Promise<void> {
  const executeButton = dialog.getByRole('button', { name: '\u6267\u884c\u5bfc\u5165', exact: true })
  await expect(executeButton).toBeEnabled()
  await executeButton.click()
  await expect(dialog.locator('.iw-result')).toBeVisible({ timeout: 30_000 })
  await expect(executeButton).toBeHidden({ timeout: 10_000 })
}
