/**
 * E2E 测试：AI 面板 Ask/Agent 组合菜单（mode + action 两级菜单）
 *
 * 覆盖：悬浮 Dock → 入口弹窗「AI SQL 助手」→ .ai-composer-chip 组合菜单的
 * 结构（Ask/Agent 双 tab、分隔线、动作列表、active/check）、模式切换重置、
 * 动作选择后的触发器/placeholder/焦点行为，以及多 viewport / 主题截图。
 *
 * selector 约定：全部使用组件自带的稳定 class
 * （.ai-floating-dock / .ai-dock-modal-mask / .ai-composer-chip /
 *  .ai-mode-popover / .ai-mode-tab / .ai-mode-divider / .ai-action-item /
 *  .ai-action-check / .ai-composer-input），不依赖 Element Plus 动态层级。
 */

import { test, expect, Page } from '../fixtures/authenticated.fixture'
import { ensureAuthenticated } from '../helpers/ui-helpers'
import * as fs from 'fs/promises'
import * as path from 'path'
import { fileURLToPath } from 'url'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const MODE_MENU_SHOT_DIR = path.resolve(__dirname, '../screenshots/ai-mode-menu')

// 与 src/lib/ai/aiChatComposer.ts 的 AI_CHAT_MODE_STORAGE_KEY 保持一致；
// 每个用例前置清空，保证「默认 Ask · 通用问答」断言不受上次会话记忆影响
const AI_CHAT_MODE_STORAGE_KEY = 'magic.ai.chat.mode'

const ASK_ACTION_LABELS = ['通用问答', '生成 SQL', '解释 SQL', '优化 SQL', '修复错误', '转换方言', '生成样例']
const AGENT_ACTION_LABELS = ['通用问答', '查询数据', '查看表结构', '执行并解释', '生成但不执行']

type ThemeMode = 'light' | 'dark'

/**
 * 进入 /workspace 并做好确定性前置：
 * - 主题切换沿用项目既有方式（emulateMedia + localStorage ui.themeMode，
 *   与 e2e/tests/05-tool-visual-layout.spec.ts 的 mockLocalWorkspace 一致）；
 * - 清空 AI 聊天模式记忆，保证默认落在 Ask。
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
    await dock.click()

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

test.describe('AI 组合菜单 - 结构与 Ask 默认态', () => {
  test('弹层含 Ask/Agent 双 tab 与分隔线，Ask 7 个动作顺序正确，默认态唯一 active 与 check', async ({ page }) => {
    await prepareWorkspace(page)
    const chip = await openAiComposer(page)

    // 触发器默认文案
    await expect(chip).toContainText('Ask · 通用问答')

    const popover = await openModeMenu(page)

    // Ask / Agent 两个 tab，Ask 默认 active
    const tabs = popover.locator('.ai-mode-tab')
    await expect(tabs).toHaveCount(2)
    await expect(tabs.nth(0)).toContainText('Ask')
    await expect(tabs.nth(1)).toContainText('Agent')
    await expect(tabs.nth(0)).toHaveClass(/active/)
    await expect(tabs.nth(1)).not.toHaveClass(/active/)

    // tab 下方分隔线
    await expect(popover.locator('.ai-mode-divider')).toBeVisible()

    // Ask 7 个动作，文案与顺序固定
    const items = popover.locator('.ai-action-item')
    await expect(items).toHaveCount(7)
    const labels = (await items.allTextContents()).map((t) => t.trim())
    expect(labels).toEqual(ASK_ACTION_LABELS)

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
  test('切到 Agent tab：5 个动作、默认项通用问答、菜单保持打开、触发器变为 Agent · 通用问答', async ({ page }) => {
    await prepareWorkspace(page)
    const chip = await openAiComposer(page)
    const popover = await openModeMenu(page)

    await popover.locator('.ai-mode-tab').filter({ hasText: 'Agent' }).click()

    // 切换模式后菜单保持打开
    await expect(popover).toBeVisible()
    await expect(popover.locator('.ai-mode-tab').filter({ hasText: 'Agent' })).toHaveClass(/active/)

    // Agent 5 个动作，文案与顺序固定
    const items = popover.locator('.ai-action-item')
    await expect(items).toHaveCount(5)
    const labels = (await items.allTextContents()).map((t) => t.trim())
    expect(labels).toEqual(AGENT_ACTION_LABELS)

    // 切换模式回到该模式默认动作「通用问答」
    const activeItems = popover.locator('.ai-action-item.active')
    await expect(activeItems).toHaveCount(1)
    await expect(activeItems.first()).toContainText('通用问答')
    await expect(popover.locator('.ai-action-check')).toHaveCount(1)

    // 触发器同步更新
    await expect(chip).toContainText('Agent · 通用问答')
  })

  test('选择「生成但不执行」：菜单关闭、触发器与 placeholder 更新、焦点回输入框', async ({ page }) => {
    await prepareWorkspace(page)
    const chip = await openAiComposer(page)
    const popover = await openModeMenu(page)

    await popover.locator('.ai-mode-tab').filter({ hasText: 'Agent' }).click()
    await popover.locator('.ai-action-item').filter({ hasText: '生成但不执行' }).click()

    // 选择动作后菜单关闭
    await expect(popover).toBeHidden({ timeout: 10000 })

    // 触发器与输入框 placeholder 同步更新
    await expect(chip).toContainText('Agent · 生成但不执行')
    const input = page.locator('.ai-composer-input')
    await expect(input).toHaveAttribute('placeholder', '描述要生成的 SQL，Agent 不会执行它')

    // 焦点回到输入框
    await expect(input).toBeFocused()
  })

  test('关闭再打开菜单：保持 Agent 与已选动作，切 tab 后 Agent 动作重置为通用问答', async ({ page }) => {
    await prepareWorkspace(page)
    const chip = await openAiComposer(page)
    let popover = await openModeMenu(page)

    await popover.locator('.ai-mode-tab').filter({ hasText: 'Agent' }).click()
    await popover.locator('.ai-action-item').filter({ hasText: '生成但不执行' }).click()
    await expect(popover).toBeHidden({ timeout: 10000 })

    // 约定核对：selectedActions 是组件内记忆，单纯关闭再打开不重置已选动作
    // （见 AiChatComposer.vue pickAction / selectedActions）；重置只发生在切换模式 tab 时
    popover = await openModeMenu(page)
    await expect(popover.locator('.ai-mode-tab').filter({ hasText: 'Agent' })).toHaveClass(/active/)
    const activeAfterReopen = popover.locator('.ai-action-item.active')
    await expect(activeAfterReopen).toHaveCount(1)
    await expect(activeAfterReopen.first()).toContainText('生成但不执行')

    // 切 Ask 再切回 Agent：动作重置为该模式默认「通用问答」，菜单保持打开
    await popover.locator('.ai-mode-tab').filter({ hasText: 'Ask' }).click()
    await popover.locator('.ai-mode-tab').filter({ hasText: 'Agent' }).click()
    await expect(popover).toBeVisible()
    const activeAfterReswitch = popover.locator('.ai-action-item.active')
    await expect(activeAfterReswitch).toHaveCount(1)
    await expect(activeAfterReswitch.first()).toContainText('通用问答')
    await expect(popover.locator('.ai-action-check')).toHaveCount(1)
    await expect(chip).toContainText('Agent · 通用问答')
  })
})

test.describe('AI 组合菜单 - 截图', () => {
  const viewports = [
    { width: 1440, height: 900 },
    { width: 1280, height: 720 },
  ] as const
  // 浅色/深色双主题：沿用 emulateMedia + ui.themeMode 的既有切换方式；
  // 若某主题在目标环境表现脆弱，可缩减为单主题截图（届时需在此注释说明原因）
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
