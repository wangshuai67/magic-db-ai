/**
 * 应用级元信息：产品名与版本标识。
 * 版本号与 package.json 保持一致，展示文案统一走这里，避免各处硬编码不一致。
 *
 * 版本号约定（日期版本，仿 IntelliJ IDEA）：
 *   package.json version = 年.月.(日×100+序号)，例如 2026.7.2601
 *   对外展示 = 2026.07.26-01
 * 纯数字三段保证 npm / electron-builder / macOS bundle 均视为合法 semver；
 * 由 `npm run version:bump` 自动生成。
 */
import { version } from '../../package.json'

export const APP_NAME = 'MagicDB Studio'

/** 版本序列号，与 package.json 一致，例如 2026.7.2601 */
export const APP_VERSION: string = version

/** 把 年.月.(日×100+序号) 格式化为 年.月月.日日-序号；无法识别时原样返回 */
export function formatDateVersion(v: string): string {
  const m = /^(\d{4,})\.(\d{1,2})\.(\d+)$/.exec(v)
  if (!m) return v
  const patch = Number(m[3])
  if (patch < 100) return v
  const day = Math.floor(patch / 100)
  const serial = patch % 100
  if (day < 1 || day > 31) return v
  const mm = m[2].padStart(2, '0')
  const dd = String(day).padStart(2, '0')
  const ss = String(serial).padStart(2, '0')
  return `${m[1]}.${mm}.${dd}-${ss}`
}

/** 日期形式版本号，例如 2026.07.26-01 */
export const APP_VERSION_DATE = formatDateVersion(APP_VERSION)

/** 对外展示的版本标识，例如「内测版 v2026.07.26-01」 */
export const APP_VERSION_LABEL = `内测版 v${APP_VERSION_DATE}`

/** 官网（Cloudflare Pages 项目 magic-db-official-site） */
export const OFFICIAL_SITE_URL = 'https://magic-db-official-site.pages.dev'

/** 使用手册 */
export const OFFICIAL_DOCS_URL = `${OFFICIAL_SITE_URL}/docs.html`

/** 反馈入口（关于页含 Bug 反馈邮箱） */
export const OFFICIAL_FEEDBACK_URL = `${OFFICIAL_SITE_URL}/about.html`
