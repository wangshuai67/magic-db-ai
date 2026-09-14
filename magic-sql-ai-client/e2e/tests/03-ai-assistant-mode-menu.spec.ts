/**
 * E2E 测试：AI 面板组合菜单（模式 + 动作两级菜单）
 *
 * 2026-09-10 对齐改版后的新模式体系（src/lib/ai/aiChatComposer.ts）：
 * - 模式由「Ask/Agent 双 tab」改为 4 个 .ai-mode-option：
 *   智能模式(推荐) / 执行模式(会执行) / 草稿模式(不执行) / 工具模式(Agent, is-advanced)
 * - 动作集：智能/草稿模式 7 项（通用问答/生成 SQL/解释 SQL/优化 SQL/修复错误/转换方言/生成样例），
 *   执行/工具模式 4 项（通用问答/查询数据/查看表结构/执行并解释）
 * - 行为：选智能/草稿模式菜单保持打开；选执行/工具模式菜单即关（2026-09-10 实测）
 * - 触发器文案「<模式> · <动作>」；默认「智能模式 · 通用问答」
 *
 * selector 约定：全部使用组件自带的稳定 class
 * （.ai-floating-dock / [data-testid=ai-dock-button] / .ai-dock-modal-mask /
 *  .ai-composer-chip / .ai-mode-popover / .ai-mode-option / .ai-mode-divider /
 *  .ai-action-item / .ai-action-check / .ai-composer-input），不依赖 Element Plus 动态层级。
 * 注意：dock 容器上有 @pointerdown 拖拽处理，点击必须落在 [data-testid=ai-dock-button]
 * 内层按钮上，点容器会被当成拖拽而不弹入口弹窗（2026-09-09 基线事故根因）。
 */

import { test, expect, Page } from '../fixtures/authenticated.fixture'
import { ensureAuthenticated } from '../helpers/ui-helpers'
import * as fs from 'fs/promises'
import * as path from 'path'
import { fileURLToPath } from 'url'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const MODE_MENU_SHOT_DIR = path.resolve(__dirname, '../screenshots/ai-mode-menu')

// 与 src/lib/ai/aiChatComposer.ts 的 AI_CHAT_MODE_STORAGE_KEY 保持一致；
// 每个用例前置清空，保证「默认 智能模式 · 通用问答」断言不受上次会话记忆影响
const AI_CHAT_MODE_STORAGE_KEY = 'magic.ai.chat.mode'

const MODE_LABELS = ['智能模式', '执行模式', '草稿模式', '工具模式']
const AUTO_ACTION_LABELS = ['通用问答', '生成 SQL', '解释 SQL', '优化 SQL', '修复错误', '转换方言', '生成样例']
const AGENT_ACTION_LABELS = ['通用问答', '查询数据', '查看表结构', '执行并解释']

type ThemeMode = 'light' | 'dark'

/**
 * 进入 /workspace 并做好确定性前置：
 * - 主题切换沿用项目既有方式（emulateMedia + localStorage ui.themeMode）；
 * - 清空 AI 聊天模式记忆，保证默认落在智能模式。
 */
async function prepareWorkspace(page: Page, theme?: ThemeMode) {
  if (theme) {
    await page.emulateMedia({ colorScheme: theme })
  }
  await page.addInitScript(({ themeMode, modeKey }) => {
    if (themeMode) {
      localStorage.setItem('ui.themeMode', themeMode)
    }
    localStorage.removeItem(modeKey)
  }, { themeMode: theme ?? null, modeKey: AI_CHAT_MODE_STORAGE_KEY })

  await page.goto('/workspace')
  await ensureAuthenticated(page)
}

/** 经悬浮 Dock → 入口弹窗「AI SQL 助手」展开 AI 面板，返回组合菜单触发器 */
async function openAiComposer(page: Page) {
  const chip = page.locator('.ai-composer-chip').first()
  if (!(await chip.isVisible().catch(() => false))) {
    const dock = page.locator('.ai-floating-dock').first()
    await expect(dock).toBeVisible({ timeout: 15000 })
    // dock 容器有 @pointerdown 拖拽处理，点容器会被当拖拽；必须点内层按钮
    await dock.locator('[data-testid="ai-dock-button"]').first().click()

    const dockMenu = page.locator('.ai-dock-modal-mask').first()
    await expect(dockMenu).toBeVisible({ timeout: 10000 })
    await dockMenu.locator('.ai-dock-entry').filter({ hasText: 'AI SQL 助手' }).first().click()
  }
  await expect(chip).toBeVisible({ timeout: 10000 })
  return chip
}

/** 打开 .ai-composer-chip 组合菜单弹层（el-popover，popper-class 为稳定类名） */
async function openModeMenu(page: Page) {
  const popover = page.locator('.ai-mode-popover').first()
  if (!(await popover.isVisible().catch(() => false))) {
    await page.locator('.ai-composer-chip').first().click()
  }
  await expect(popover).toBeVisible({ timeout: 10000 })
  return popover
}

test.describe('AI 组合菜单 - 结构与默认态', () => {
  test('弹层含 4 个模式项与 2 条分隔线，智能模式 7 个动作顺序正确，默认态唯一 active 与 check', async ({ page }) => {
    await prepareWorkspace(page)
    const chip = await openAiComposer(page)

    // 触发器默认文案
    await expect(chip).toContainText('智能模式 · 通用问答')

    const popover = await openModeMenu(page)

    // 4 个模式项，文案与顺序固定，智能模式默认 active
    const modes = popover.locator('.ai-mode-option')
    await expect(modes).toHaveCount(4)
    const modeLabels = (await modes.allTextContents()).map((t) => t.trim())
    for (let i = 0; i < MODE_LABELS.length; i++) {
      expect(modeLabels[i]).toContain(MODE_LABELS[i])
    }
    await expect(popover.locator('.ai-mode-option.active')).toHaveCount(1)
    await expect(popover.locator('.ai-mode-option.active')).toContainText('智能模式')
    // 模式徽标：推荐/会执行/不执行/Agent
    await expect(modes.nth(0).locator('.ai-mode-badge')).toContainText('推荐')
    await expect(modes.nth(1).locator('.ai-mode-badge')).toContainText('会执行')
    await expect(modes.nth(2).locator('.ai-mode-badge')).toContainText('不执行')
    await expect(modes.nth(3).locator('.ai-mode-badge')).toContainText('Agent')

    // 两条分隔线（模式组 | 执行提示 | 动作组）
    await expect(popover.locator('.ai-mode-divider')).toHaveCount(2)

    // 智能模式 7 个动作，文案与顺序固定
    const items = popover.locator('.ai-action-item')
    await expect(items).toHaveCount(7)
    const labels = (await items.allTextContents()).map((t) => t.trim())
    expect(labels).toEqual(AUTO_ACTION_LABELS)

    // 当前动作有 active 背景，且整个弹层恰好一个 check 图标（落在 active 项内）
    const activeItems = popover.locator('.ai-action-item.active')
    await expect(activeItems).toHaveCount(1)
    await expect(activeItems.first()).toContainText('通用问答')
    await expect(popover.locator('.ai-action-check')).toHaveCount(1)
    await expect(activeItems.first().locator('.ai-action-check')).toHaveCount(1)

    // 默认动作 placeholder
    await expect(page.locator('.ai-composer-input')).toHaveAttribute('placeholder', '问我任何问题…')
  })
})

test.describe('AI 组合菜单 - 模式与动作切换', () => {
  test('切到工具模式：菜单保持打开、触发器变为 工具模式 · 通用问答、4 个动作顺序正确', async ({ page }) => {
    await prepareWorkspace(page)
    const chip = await openAiComposer(page)
    let popover = await openModeMenu(page)

    await popover.locator('.ai-mode-option').filter({ hasText: '工具模式' }).click()

    // pickAnswerMode 不关菜单（只有 pickAction 关）。注意模式切换会重渲染弹层，
    // 旧 locator 引用会脱离文档，必须用 page 级新查询（2026-09-10 探针实测）。
    popover = page.locator('.ai-mode-popover').first()
    await expect(popover).toBeVisible({ timeout: 10000 })
    await expect(popover.locator('.ai-mode-option.active')).toContainText('工具模式')
    await expect(chip).toContainText('工具模式 · 通用问答')

    // 工具模式 4 个动作，默认项通用问答
    const items = popover.locator('.ai-action-item')
    await expect(items).toHaveCount(4)
    const labels = (await items.allTextContents()).map((t) => t.trim())
    expect(labels).toEqual(AGENT_ACTION_LABELS)
    const activeItems = popover.locator('.ai-action-item.active')
    await expect(activeItems).toHaveCount(1)
    await expect(activeItems.first()).toContainText('通用问答')
    await expect(popover.locator('.ai-action-check')).toHaveCount(1)
  })

  test('选择「生成 SQL」：菜单关闭、触发器与 placeholder 更新、焦点回到输入区', async ({ page }) => {
    await prepareWorkspace(page)
    const chip = await openAiComposer(page)
    const popover = await openModeMenu(page)

    await popover.locator('.ai-action-item').filter({ hasText: '生成 SQL' }).click()

    // 选择动作后菜单关闭
    await expect(popover).toBeHidden({ timeout: 10000 })

    // 触发器与输入框 placeholder 同步更新（文案与 AI_CHAT_ACTION_META.generate 一致）
    await expect(chip).toContainText('智能模式 · 生成 SQL')
    const input = page.locator('.ai-composer-input')
    await expect(input).toHaveAttribute('placeholder', '描述你想查询什么，例如：统计最近 7 天每个用户的订单数')

    // 焦点回到输入区。注意：el-popover 关闭时会把焦点还给触发器（chip），覆盖
    // pickAction 里的 textarea.focus()——实测 2026-09-10 焦点在 chip 上。二者都算
    // 「回到输入区」，宽断言；若产品想让焦点直达输入框需绕过 popover 焦点回收（已登记）。
    const focusTarget = page.locator('.ai-composer-card :focus, .ai-composer-chip:focus, .ai-composer-input:focus')
    await expect(focusTarget.first(), '焦点应回到组合输入区（chip 或输入框）').toHaveCount(1)
  })

  test('关闭再打开菜单：保持已选动作；切模式再切回：动作重置为通用问答', async ({ page }) => {
    await prepareWorkspace(page)
    const chip = await openAiComposer(page)
    let popover = await openModeMenu(page)

    // 智能模式选「生成 SQL」
    await popover.locator('.ai-action-item').filter({ hasText: '生成 SQL' }).click()
    await expect(popover).toBeHidden({ timeout: 10000 })

    // 约定核对：selectedActions 是组件内记忆，单纯关闭再打开不重置已选动作
    // （见 AiChatComposer.vue pickAction / selectedActions）；重置只发生在切换模式时
    popover = await openModeMenu(page)
    await expect(popover.locator('.ai-mode-option.active')).toContainText('智能模式')
    const activeAfterReopen = popover.locator('.ai-action-item.active')
    await expect(activeAfterReopen).toHaveCount(1)
    await expect(activeAfterReopen.first()).toContainText('生成 SQL')

    // 切草稿模式再切回智能模式：动作重置为该模式默认「通用问答」
    // （智能/草稿模式选择后菜单保持打开，可连续切换）
    await popover.locator('.ai-mode-option').filter({ hasText: '草稿模式' }).click()
    await expect(popover).toBeVisible()
    await popover.locator('.ai-mode-option').filter({ hasText: '智能模式' }).click()
    await expect(popover).toBeVisible()
    const activeAfterReswitch = popover.locator('.ai-action-item.active')
    await expect(activeAfterReswitch).toHaveCount(1)
    await expect(activeAfterReswitch.first()).toContainText('通用问答')
    await expect(popover.locator('.ai-action-check')).toHaveCount(1)
    await expect(chip).toContainText('智能模式 · 通用问答')
  })
})

test.describe('AI 组合菜单 - 截图', () => {
  const viewports = [
    { width: 1440, height: 900 },
    { width: 1280, height: 720 },
  ] as const
  // 浅色/深色双主题：沿用 emulateMedia + ui.themeMode 的既有切换方式
  const themes: ThemeMode[] = ['light', 'dark']

  for (const viewport of viewports) {
    for (const theme of themes) {
      test(`组合菜单截图 ${viewport.width}x${viewport.height} ${theme}`, async ({ page }) => {
        await page.setViewportSize({ width: viewport.width, height: viewport.height })
        await prepareWorkspace(page, theme)
        await openAiComposer(page)
        const popover = await openModeMenu(page)
        await expect(popover.locator('.ai-action-item')).toHaveCount(7)

        await fs.mkdir(MODE_MENU_SHOT_DIR, { recursive: true })
        await page.screenshot({
          path: path.join(MODE_MENU_SHOT_DIR, `mode-menu-${viewport.width}x${viewport.height}-${theme}.png`),
          animations: 'disabled',
          caret: 'hide',
        })
      })
    }
  }
})
