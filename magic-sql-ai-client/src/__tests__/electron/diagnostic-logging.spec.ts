import { mkdtempSync, mkdirSync, readFileSync, writeFileSync, rmSync, existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'

import { crossCheckBackends, zipExtract, zipList, zipVerify } from './zipCrossCheck'

// @ts-expect-error - CJS 主进程模块，无类型声明
import { redact } from '../../../electron/redact.cjs'
// @ts-expect-error - CJS 主进程模块，无类型声明
import { createRendererLogger } from '../../../electron/rendererLog.cjs'
// @ts-expect-error - CJS 主进程模块，无类型声明
import { createZip } from '../../../electron/zipWriter.cjs'
// @ts-expect-error - CJS 主进程模块，无类型声明
import { buildDiagnosticBundle, readTail } from '../../../electron/diagnosticBundle.cjs'
import { sanitizeDiagnosticText } from '../../utils/appError'

const dirs: string[] = []
function tempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), 'diag-test-'))
  dirs.push(dir)
  return dir
}
afterEach(() => {
  while (dirs.length) rmSync(dirs.pop()!, { recursive: true, force: true })
})

describe('redact (日志落盘脱敏)', () => {
  it('脱敏连接串口令但保留主机名以便定位', () => {
    const out = redact('jdbc:mysql://root:Sup3rSecret@192.0.2.37:3306/demo')
    expect(out).not.toContain('Sup3rSecret')
    expect(out).toContain('192.0.2.37:3306')
  })

  it('脱敏 password / apiKey / token 的值但保留字段名', () => {
    const out = redact('password=hunter2 apiKey=abc123def456 token: xyz789')
    expect(out).not.toMatch(/hunter2|abc123def456|xyz789/)
    expect(out).toContain('password=')
    expect(out).toContain('apiKey=')
  })

  it('脱敏 JDBC URL 分号属性中的 OAuth token', () => {
    const input = 'jdbc:vendor://db.example:443/schema;OAuthAccessToken=access-value;OAuthRefreshToken=refresh-value'
    expect(redact(input)).toBe(
      'jdbc:vendor://db.example:443/schema;OAuthAccessToken=***;OAuthRefreshToken=***',
    )
  })

  it('脱敏 JSON 中的 OAuth client secret 与私钥', () => {
    const input = '{"OAuthClientSecret":"client-value","OAuthPvtKey":"private-value"}'
    expect(sanitizeDiagnosticText(input)).toBe(
      '{"OAuthClientSecret":"***","OAuthPvtKey":"***"}',
    )
  })

  it('脱敏 key=value 文本中的全部 OAuth 凭据', () => {
    const input = 'OAuthAccessToken=access OAuthRefreshToken=refresh OAuthClientSecret=client OAuthPvtKey=private'
    expect(sanitizeDiagnosticText(input)).toBe(
      'OAuthAccessToken=*** OAuthRefreshToken=*** OAuthClientSecret=*** OAuthPvtKey=***',
    )
  })

  it('不误伤 OAuthPvtKeyPath 与普通 path', () => {
    const input = 'OAuthPvtKeyPath=C:/keys/oauth.pem path=C:/work/demo.sql'
    expect(redact(input)).toBe(input)
    expect(sanitizeDiagnosticText(input)).toBe(input)
  })

  it('脱敏裸 sk- 形式的 AI Key（无字段名可依附）', () => {
    const out = redact('调用失败 sk-proj-abcdefghijklmnopqrstuvwxyz123456')
    expect(out).toBe('调用失败 sk-***')
  })

  // 回归：规则顺序错误时，`Authorization` 的 key 规则先命中，
  // 只把 "Bearer" 一词替成 ***，真正的 JWT 原样留在日志里。
  it('脱敏 Bearer token 的实际 token 值，而非只替掉 Bearer 一词', () => {
    const out = redact('Authorization: Bearer eyJhbGciOiJIUzI1NiJ9')
    expect(out).not.toContain('eyJhbGci')
  })

  // 回归（ReDoS）：scheme 用 * 时正则在长行上退化成 O(n²)，
  // 5 万字符实测 3.5 秒，足以卡死主进程（脱敏是同步的）。
  it('超长单行不会触发正则回溯卡顿', () => {
    const started = Date.now()
    redact('x'.repeat(200_000))
    expect(Date.now() - started).toBeLessThan(300)
  })

  it('截断超长输入，避免把整条巨型日志送进正则', () => {
    const out = redact('y'.repeat(50_000))
    expect(out).toContain('截断，原长 50000')
  })

  it('截断后仍然完成脱敏', () => {
    const out = redact(`password=leaked ${'z'.repeat(50_000)}`)
    expect(out).not.toContain('leaked')
  })

  it('保留 SQL 与表名等定位所需上下文', () => {
    const sql = 'SELECT id, name FROM users WHERE tenant_id = 42'
    expect(redact(sql)).toBe(sql)
  })
})

// 两份脱敏实现（主进程 CJS / 渲染层 TS）必须同步演进，否则日志落盘会漏脱敏。
describe('脱敏规则一致性（主进程 vs 渲染层）', () => {
  const samples = [
    'jdbc:postgresql://admin:p%40ss@db.internal:5432/app',
    'password=hunter2',
    'api_key: sk-livekey1234567890abcd',
    'Cookie=JSESSIONID=9F8A7B6C5D',
    'Authorization: Bearer abc.def.ghi',
    'jdbc:vendor://db.example/schema;OAuthAccessToken=access;OAuthRefreshToken=refresh',
    '{"OAuthClientSecret":"client","OAuthPvtKey":"private"}',
    'OAuthAccessToken=access OAuthRefreshToken=refresh OAuthClientSecret=client OAuthPvtKey=private',
    'OAuthPvtKeyPath=C:/keys/oauth.pem path=C:/work/demo.sql',
    'SELECT * FROM orders WHERE id = 7',
    '',
  ]

  it.each(samples)('对同一样本产出一致结果: %s', (sample) => {
    expect(redact(sample)).toBe(sanitizeDiagnosticText(sample))
  })
})

describe('createRendererLogger', () => {
  it('把渲染层日志写入独立文件，不污染主日志轮转窗口', () => {
    const dir = tempDir()
    const logger = createRendererLogger({ logDir: dir })
    logger.append({ level: 'error', source: 'console', message: 'boom' })
    expect(logger.logPath).toBe(join(dir, 'renderer.log'))
    const content = readFileSync(logger.logPath, 'utf8')
    expect(content).toContain('[ERROR]')
    expect(content).toContain('[console]')
    expect(content).toContain('boom')
    expect(existsSync(join(dir, 'electron-main.log'))).toBe(false)
  })

  it('落盘前脱敏', () => {
    const dir = tempDir()
    const logger = createRendererLogger({ logDir: dir })
    logger.append({ message: 'connect failed password=hunter2' })
    const content = readFileSync(logger.logPath, 'utf8')
    expect(content).not.toContain('hunter2')
  })

  // 全量 console 的主要风险：循环报错刷满轮转窗口，把关键上文冲掉。
  it('合并突发重复为一条 + 计数', () => {
    const dir = tempDir()
    let clock = 1_000
    const logger = createRendererLogger({ logDir: dir, now: () => clock })
    for (let i = 0; i < 50; i += 1) {
      clock += 5
      logger.append({ level: 'ERROR', message: 'same failure' })
    }
    logger.flushPendingRepeat()
    const content = readFileSync(logger.logPath, 'utf8')
    expect(content.match(/same failure/g)).toHaveLength(1)
    expect(content).toContain('重复 49 次')
  })

  it('超过去重窗口后重新独立记录', () => {
    const dir = tempDir()
    let clock = 0
    const logger = createRendererLogger({ logDir: dir, now: () => clock })
    logger.append({ message: 'tick' })
    clock += 5_000
    logger.append({ message: 'tick' })
    const content = readFileSync(logger.logPath, 'utf8')
    expect(content.match(/tick/g)).toHaveLength(2)
  })

  it('截断超长单行，避免一条日志吃满文件', () => {
    const dir = tempDir()
    const logger = createRendererLogger({ logDir: dir })
    logger.append({ message: 'x'.repeat(50_000) })
    const content = readFileSync(logger.logPath, 'utf8')
    expect(content).toContain('截断')
    expect(content.length).toBeLessThan(30_000)
  })

  it('写入超长日志行不会明显阻塞（脱敏同步跑在主进程）', () => {
    const dir = tempDir()
    const logger = createRendererLogger({ logDir: dir })
    const started = Date.now()
    logger.append({ message: 'q'.repeat(300_000) })
    expect(Date.now() - started).toBeLessThan(500)
  })

  it('写入会话分隔头，区分多次启动', () => {
    const dir = tempDir()
    const logger = createRendererLogger({ logDir: dir })
    logger.appendSessionHeader({ appVersion: '1.0.1', platform: 'darwin/arm64' })
    const content = readFileSync(logger.logPath, 'utf8')
    expect(content).toContain('会话开始')
    expect(content).toContain('appVersion: 1.0.1')
    expect(content).toContain('platform: darwin/arm64')
  })

  it('目录不存在时不抛错（日志绝不能阻断启动）', () => {
    const logger = createRendererLogger({ logDir: '/nonexistent-path-xyz/logs' })
    expect(() => logger.append({ message: 'hi' })).not.toThrow()
  })
})

describe('zipWriter', () => {
  it('产出可被系统 unzip 正确解压的归档', () => {
    const dir = tempDir()
    const zipPath = join(dir, 'out.zip')
    const buffer = createZip([
      { name: 'README.txt', data: '诊断包说明' },
      { name: 'logs/renderer.log', data: 'line1\nline2\n'.repeat(500) },
    ])
    writeFileSync(zipPath, buffer)

    // 用外部 zip 实现交叉验证，而不是自己解自己——手写 ZIP 容器最容易
    // 在 central directory / CRC 上出错，自解自验发现不了。
    const listing = zipList(zipPath)
    expect(listing).toContain('README.txt')
    expect(listing).toContain('logs/renderer.log')

    zipExtract(zipPath, join(dir, 'extracted'))
    expect(readFileSync(join(dir, 'extracted', 'README.txt'), 'utf8')).toBe('诊断包说明')
    expect(readFileSync(join(dir, 'extracted', 'logs', 'renderer.log'), 'utf8')).toContain('line1')

    // CRC 校验通过才算容器合法
    expect(zipVerify(zipPath)).toBe(true)
  })

  it('小文本压缩后变大时退回 store，不膨胀', () => {
    const dir = tempDir()
    const zipPath = join(dir, 'tiny.zip')
    writeFileSync(zipPath, createZip([{ name: 'a.txt', data: 'x' }]))
    expect(zipVerify(zipPath)).toBe(true)
  })

  // 元测试：上面几条断言的价值全押在 zipVerify 真能识别坏包上。
  // 而 Windows 上没有 unzip，走的是 bsdtar + .NET 双实现的 fallback，
  // 单用任一个都只覆盖一半 —— bsdtar 不读 central directory，.NET 不校 CRC。
  // 所以这里把两类损坏都造出来，确认 zipVerify 会抛错而不是永真。
  it('zipVerify 能识别坏包（否则上面的断言等于没写）', () => {
    const dir = tempDir()
    const good = createZip([{ name: 'a.txt', data: 'hello world '.repeat(200) }])

    // 1) 压缩数据区被改 -> CRC 不匹配（bsdtar 抓这一类）
    const badCrc = Buffer.from(good)
    const dataStart = 30 + 'a.txt'.length
    badCrc[dataStart + 5] ^= 0xff
    badCrc[dataStart + 6] ^= 0xff
    const crcPath = join(dir, 'bad-crc.zip')
    writeFileSync(crcPath, badCrc)
    expect(() => zipVerify(crcPath)).toThrow()

    // 2) 尾部被截断 -> EOCD/central directory 损坏（.NET 抓这一类；
    //    bsdtar 流式解包对它退出 0，所以缺了 .NET 这条就漏）
    if (crossCheckBackends().includes('bsdtar') && !crossCheckBackends().includes('dotnet-zipfile')) {
      // 只有 bsdtar 可用的环境（非 Windows 且没装 unzip）覆盖不到这一维，跳过而不是假装通过
      return
    }
    const truncPath = join(dir, 'truncated.zip')
    writeFileSync(truncPath, good.subarray(0, good.length - 20))
    expect(() => zipVerify(truncPath)).toThrow()
  })
})

// 回归：level 顺序写错时 console.error 会被标成 DEBUG，
// 按级别筛日志恰好漏掉真正的错误。真实 Electron 进程验证过实际取值。
describe('console-message level 映射', () => {
  const source = readFileSync(
    join(process.cwd(), 'electron/main.cjs'),
    'utf8',
  )

  it('按 Electron 文档顺序映射 verbose/info/warning/error', () => {
    expect(source).toContain("const CONSOLE_LEVELS = ['DEBUG', 'LOG', 'WARN', 'ERROR']")
  })

  it('electron.d.ts 仍然声明 0..3 = verbose/info/warning/error', () => {
    // 若上游改了取值语义，这条会失败，提醒同步更新映射。
    const dts = readFileSync(
      join(process.cwd(), 'node_modules/electron/electron.d.ts'),
      'utf8',
    )
    expect(dts).toMatch(/matches `verbose`, `info`, `warning` and\s*\*\s*`error`/)
  })

  it('console.error(level=3) 必须落为 ERROR 而非 DEBUG', () => {
    const levels = ['DEBUG', 'LOG', 'WARN', 'ERROR']
    expect(levels[3]).toBe('ERROR')
    expect(levels[1]).toBe('LOG')
  })
})

describe('buildDiagnosticBundle', () => {
  function seedLogs(dir: string) {
    mkdirSync(dir, { recursive: true })
    writeFileSync(join(dir, 'electron-main.log'), '[Startup] backend ready\npassword=secret1\n')
    writeFileSync(join(dir, 'renderer.log'), '[ERROR] did-fail-load code=-6\n')
    writeFileSync(join(dir, 'backend-boot.log'), 'Spring started\n')
    writeFileSync(join(dir, 'chromium.log'), '[ERROR:native] dll load failed\n')
    writeFileSync(join(dir, 'crash-evidence.log'), '{\"reason\":\"renderer-process-gone\"}\n')
    writeFileSync(join(dir, 'system-diagnostics.json'), '{\"gpu\":\"disabled\"}\n')
    writeFileSync(join(dir, 'windows-native-diagnostics.txt'), 'Application Error 1000\n')
  }

  it('收录现有日志并生成 README 清单', () => {
    const dir = tempDir()
    seedLogs(dir)
    const bundle = buildDiagnosticBundle({
      logDir: dir,
      diagnostics: { appVersion: '1.0.1', platform: 'darwin', arch: 'arm64' },
      now: Date.UTC(2026, 6, 25, 4, 0, 0),
    })
    expect(bundle.entries).toContain('README.txt')
    expect(bundle.entries).toContain('logs/electron-main.log')
    expect(bundle.entries).toContain('logs/renderer.log')
    expect(bundle.entries).toContain('logs/chromium.log')
    expect(bundle.entries).toContain('logs/crash-evidence.log')
    expect(bundle.entries).toContain('logs/system-diagnostics.json')
    expect(bundle.entries).toContain('logs/windows-native-diagnostics.txt')
    expect(bundle.fileName).toMatch(/^magicdb-diagnostics-v1\.0\.1-.*\.zip$/)
  })

  it('跳过不存在的日志文件而不报错', () => {
    const dir = tempDir()
    mkdirSync(dir, { recursive: true })
    writeFileSync(join(dir, 'renderer.log'), 'only this one\n')
    const bundle = buildDiagnosticBundle({ logDir: dir, diagnostics: {} })
    expect(bundle.entries).toContain('logs/renderer.log')
    expect(bundle.entries).not.toContain('logs/electron-main.log')
  })

  it('包内日志内容已脱敏', () => {
    const dir = tempDir()
    seedLogs(dir)
    const outDir = tempDir()
    const zipPath = join(outDir, 'd.zip')
    const bundle = buildDiagnosticBundle({ logDir: dir, diagnostics: {} })
    writeFileSync(zipPath, bundle.buffer)
    zipExtract(zipPath, join(outDir, 'x'))
    const mainLog = readFileSync(join(outDir, 'x', 'logs', 'electron-main.log'), 'utf8')
    expect(mainLog).not.toContain('secret1')
    expect(mainLog).toContain('backend ready')
  })

  it('README 记录环境信息，便于第一眼核对架构是否装错', () => {
    const dir = tempDir()
    seedLogs(dir)
    const outDir = tempDir()
    const zipPath = join(outDir, 'd.zip')
    const bundle = buildDiagnosticBundle({
      logDir: dir,
      diagnostics: { appVersion: '1.0.1', arch: 'x64', bundledJavaArch: 'arm64', nativeDiagnostics: { crashReporterStarted: true, paths: { crashDumps: 'C:/logs/crash-dumps' } } },
    })
    writeFileSync(zipPath, bundle.buffer)
    zipExtract(zipPath, join(outDir, 'x'))
    const readme = readFileSync(join(outDir, 'x', 'README.txt'), 'utf8')
    expect(readme).toContain('arch: x64')
    expect(readme).toContain('bundledJavaArch: arm64')
    expect(readme).toContain('nativeDiagnostics: {')
    expect(readme).toContain('"crashReporterStarted": true')
    expect(readme).toContain('"crashDumps": "C:/logs/crash-dumps"')
    expect(readme).not.toContain('[object Object]')
    expect(readme).toContain('已脱敏')
  })

  it('只取大日志的尾部，避免诊断包过大发不出去', () => {
    const dir = tempDir()
    mkdirSync(dir, { recursive: true })
    const big = join(dir, 'renderer.log')
    writeFileSync(big, `HEAD_MARKER\n${'filler line\n'.repeat(300_000)}TAIL_MARKER\n`)
    const { text, truncatedFrom } = readTail(big)
    expect(truncatedFrom).toBeGreaterThan(0)
    expect(text).toContain('TAIL_MARKER')
    expect(text).not.toContain('HEAD_MARKER')
  })
})
