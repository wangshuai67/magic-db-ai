/**
 * ZIP 交叉验证工具 —— 供 diagnostic-logging.spec.ts 验证 electron/zipWriter.cjs 的产物。
 *
 * 为什么不自解自验：手写 ZIP 容器最容易在 central directory / CRC 上出错，
 * 用自己的读取器读自己写的包，这两类错误恰好发现不了。必须用外部独立实现。
 *
 * 为什么不能只用一个工具（实测三者能力，2026-07-27 Windows x64）：
 *
 * | 工具            | CRC 校验 | central directory |
 * |-----------------|---------|-------------------|
 * | `unzip -t`      | ✅       | ✅                 |
 * | bsdtar          | ✅       | ❌ 流式读 local header，完全不读 |
 * | .NET ZipFile    | ❌       | ✅                 |
 *
 * 实测反例：
 * - 翻转压缩数据区两个字节 → bsdtar 报 `ZIP bad CRC` 退出 1；.NET 照样返回 2400 字节
 *   «内容已损坏却不报错»。
 * - 截掉尾部 20 字节（毁 EOCD）→ .NET 抛 `InvalidDataException`；bsdtar 退出 0，
 *   还能正常解出完整内容。
 *
 * 所以：有 `unzip` 就用它；没有（Windows 默认没有）就 bsdtar + .NET 两者并用，
 * 二者合起来才等价于 `unzip -t`。只用其中一个会让断言变成半永真。
 */
import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

type Tool = { kind: 'unzip' } | { kind: 'bsdtar'; bin: string; powershell: string | null }

function probe(bin: string, args: string[]): boolean {
  try {
    execFileSync(bin, args, { stdio: 'ignore' })
    return true
  } catch {
    return false
  }
}

function resolveTool(): Tool {
  if (probe('unzip', ['-v'])) return { kind: 'unzip' }

  const tarCandidates =
    process.platform === 'win32'
      ? [join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'tar.exe')]
      : ['/usr/bin/tar', 'tar']
  const bin = tarCandidates.find((c) => probe(c, ['--version']))
  if (!bin) {
    throw new Error(
      '找不到可用的外部 ZIP 实现（unzip 或 bsdtar），无法做交叉验证。' +
        '请安装 unzip，或在 Windows 10 1803+ 上确认 %SystemRoot%\\System32\\tar.exe 存在。',
    )
  }

  const psCandidates = process.platform === 'win32' ? ['powershell.exe', 'pwsh.exe'] : ['pwsh']
  const powershell = psCandidates.find((c) => probe(c, ['-NoProfile', '-Command', 'exit 0'])) ?? null
  return { kind: 'bsdtar', bin, powershell }
}

const tool: Tool = resolveTool()

/** 当前用于交叉验证的实现，便于在测试里断言覆盖强度。 */
export function crossCheckBackends(): string[] {
  if (tool.kind === 'unzip') return ['unzip']
  return tool.powershell ? ['bsdtar', 'dotnet-zipfile'] : ['bsdtar']
}

/** 列出归档内条目名，换行拼接，供 toContain 断言。 */
export function zipList(zipPath: string): string {
  if (tool.kind === 'unzip') {
    return execFileSync('unzip', ['-l', zipPath], { encoding: 'utf8' })
  }
  return execFileSync(tool.bin, ['-tf', zipPath], { encoding: 'utf8' })
}

/** 解包到 destDir（会创建）。损坏的 CRC 会让底层工具非零退出并抛错。 */
export function zipExtract(zipPath: string, destDir: string): void {
  mkdirSync(destDir, { recursive: true })
  // stdio: 'pipe' —— 反向用例故意造坏包，别让工具的报错刷到测试输出里，
  // 否则真失败的信息会被噪声埋掉。退出码仍然会让 execFileSync 抛。
  if (tool.kind === 'unzip') {
    execFileSync('unzip', ['-q', zipPath, '-d', destDir], { stdio: 'pipe' })
    return
  }
  execFileSync(tool.bin, ['-xf', zipPath, '-C', destDir], { stdio: 'pipe' })
}

/**
 * 用 .NET System.IO.Compression 打开归档并读完每个条目。
 * 这一步的价值是校验 central directory / EOCD —— bsdtar 不读那部分。
 * 用 -EncodedCommand 传脚本，绕开跨层引号转义。
 */
function verifyCentralDirectory(zipPath: string, powershell: string): void {
  const script = `
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.IO.Compression.FileSystem
$zip = [System.IO.Compression.ZipFile]::OpenRead(${JSON.stringify(zipPath)})
try {
  if ($zip.Entries.Count -lt 1) { throw 'central directory 里没有任何条目' }
  foreach ($e in $zip.Entries) {
    $s = $e.Open()
    try {
      $ms = New-Object System.IO.MemoryStream
      $s.CopyTo($ms)
      $ms.Dispose()
    } finally { $s.Dispose() }
  }
} finally { $zip.Dispose() }
`
  const encoded = Buffer.from(script, 'utf16le').toString('base64')
  execFileSync(powershell, ['-NoProfile', '-NonInteractive', '-EncodedCommand', encoded], {
    stdio: 'pipe',
  })
}

/**
 * 校验容器合法性。合法返回 true，损坏则抛错（execFileSync 非零退出即抛）。
 *
 * bsdtar 没有 `unzip -t` 那样的只测模式，所以用「完整解到临时目录」代替 ——
 * 它同样逐条目校 CRC，坏包非零退出。再叠加 .NET 检查 central directory。
 */
export function zipVerify(zipPath: string): boolean {
  if (tool.kind === 'unzip') {
    return execFileSync('unzip', ['-t', zipPath], { encoding: 'utf8' }).includes('No errors')
  }
  const scratch = mkdtempSync(join(tmpdir(), 'zipverify-'))
  try {
    zipExtract(zipPath, join(scratch, 'x')) // CRC
  } finally {
    rmSync(scratch, { recursive: true, force: true })
  }
  if (tool.powershell) verifyCentralDirectory(zipPath, tool.powershell) // central directory
  return true
}
