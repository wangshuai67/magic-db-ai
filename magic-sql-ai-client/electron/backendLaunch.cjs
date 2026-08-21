'use strict'

// 后端启动方式决策（纯逻辑 + 只读 fs 探测，便于单测）。
//
// 为什么存在这个模块（实测依据，2026-08-20）：
//   用 `-jar app.jar` 启动 Spring Boot fat jar 时，LaunchedURLClassLoader 要从
//   `jar:nested:` 嵌套 jar 里逐个查类，这部分开销在本机实测约 2.4s：
//     -jar 启动            Spring startup 中位数 5718ms / 5788ms（两组基线）
//     摊平 classpath 启动  Spring startup 中位数 3310ms
//   两组样本无重叠（基线最小 5506ms > 摊平最大 4067ms），远超 ~1.1s 的运行间抖动。
//   pre-Spring 时间几乎不变，说明省下的是 context refresh 期间的嵌套 jar 类加载，
//   不是 JVM 自身启动。
//
// 因此安装版把后端**解包**进 resources/backend/runtime/，用摊平 classpath 启动。
//
// 稳定性铁律：
//   1. classpath 顺序必须照抄 `BOOT-INF/classpath.idx`（Spring Boot launcher 自己的顺序），
//      不能用 `lib\*` 通配符。通配符展开顺序由 JVM 决定、未文档化，一旦出现重复类
//      （本仓历史上就有 `NoClassDefFoundError: hc.core5` 的重复类冲突）就会随机选错。
//      实测顺序化与通配符性能一致（3310 vs 3323ms），所以"安全顺序"不花钱。
//   2. classpath 共 237 项、约 22000 字符，超出 Windows 命令行安全长度，必须走
//      JDK 9+ 的 @argfile。argfile 内**反斜杠是转义符**，写入时必须双写，否则路径被吃掉。
//   3. 解包目录不完整（缺 jar）时绝不"带着残缺 classpath 启动"——那会退化成难查的
//      NoClassDefFoundError。改为回退 -jar；两者都不可用时明确报错。

const fs = require('fs')
const path = require('path')

const MAIN_CLASS = 'com.magicsqlai.MagicSqlAiServerApplication'
const CLASSES_RELATIVE = 'BOOT-INF/classes'
const CLASSPATH_INDEX_RELATIVE = 'BOOT-INF/classpath.idx'

// 解析 BOOT-INF/classpath.idx（Spring Boot 写的 YAML 风格列表）：
//   - "BOOT-INF/lib/spring-core-6.1.6.jar"
// 返回保持原顺序的相对路径数组；空行与无法识别的行忽略。
function parseClasspathIndex(text) {
  if (typeof text !== 'string' || text.length === 0) return []
  const entries = []
  for (const rawLine of text.split(/\r?\n/)) {
    const line = rawLine.trim()
    if (!line) continue
    // 形如 `- "BOOT-INF/lib/x.jar"`，也容忍没有引号的写法。
    const match = /^-\s*"?([^"]+?)"?$/.exec(line)
    if (!match) continue
    const entry = match[1].trim()
    if (entry) entries.push(entry)
  }
  return entries
}

// 拼出摊平 classpath：BOOT-INF/classes 在最前（应用类与 application.yml、mapper XML
// 都在这里），随后是 classpath.idx 原序的各个 jar。
function buildExplodedClasspath(runtimeDir, indexEntries) {
  const toAbsolute = (relative) => path.join(runtimeDir, relative.split('/').join(path.sep))
  const ordered = [toAbsolute(CLASSES_RELATIVE)]
  for (const entry of Array.isArray(indexEntries) ? indexEntries : []) {
    ordered.push(toAbsolute(entry))
  }
  return ordered
}

// 生成 @argfile 内容。反斜杠双写见文件头铁律 2。
function formatArgfileContent(classpathEntries) {
  const joined = (Array.isArray(classpathEntries) ? classpathEntries : []).join(path.delimiter)
  return `-cp "${joined.replace(/\\/g, '\\\\')}"`
}

// 探测解包目录是否可用。任何一项缺失都返回 usable:false + 原因，
// 绝不返回残缺 classpath（见文件头铁律 3）。
function inspectExplodedRuntime(runtimeDir) {
  if (!runtimeDir) return { usable: false, reason: 'runtime 目录未配置' }
  const indexPath = path.join(runtimeDir, CLASSPATH_INDEX_RELATIVE.split('/').join(path.sep))
  const classesDir = path.join(runtimeDir, CLASSES_RELATIVE.split('/').join(path.sep))

  if (!fs.existsSync(classesDir)) {
    return { usable: false, reason: `缺少 ${CLASSES_RELATIVE}` }
  }
  let indexText
  try {
    indexText = fs.readFileSync(indexPath, 'utf8')
  } catch (e) {
    return { usable: false, reason: `无法读取 ${CLASSPATH_INDEX_RELATIVE}: ${e.message}` }
  }

  const entries = parseClasspathIndex(indexText)
  if (entries.length === 0) {
    return { usable: false, reason: `${CLASSPATH_INDEX_RELATIVE} 为空或无法解析` }
  }

  const classpath = buildExplodedClasspath(runtimeDir, entries)
  // classpath[0] 是 classes 目录，已在上面校验过，这里只校验各 jar。
  const missing = classpath.slice(1).filter((entry) => !fs.existsSync(entry))
  if (missing.length > 0) {
    const sample = missing.slice(0, 3).map((p) => path.basename(p)).join(', ')
    return {
      usable: false,
      reason: `解包目录缺少 ${missing.length}/${entries.length} 个依赖 jar（如 ${sample}）`,
      missingCount: missing.length,
    }
  }

  return { usable: true, classpath, libCount: entries.length }
}

// 决定本次后端进程怎么启动。
//   优先 exploded（快 ~2.4s）；解包目录不可用时回退 -jar（等于优化前的行为，
//   坏构建降级成"慢但能用"，而不是起不来）；两者都不可用才抛错。
//
// 返回：
//   { mode, args, argfile, classpathEntries, fallbackReason }
//   args 是"classpath/主类"这一段，调用方拼在 JVM 参数之后、Spring 参数之前。
//   argfile 非空时调用方必须先把 content 写到 path 再 spawn。
function resolveBackendLaunch({ runtimeDir, jarPath, argfilePath, preferExploded = true } = {}) {
  const jarUsable = Boolean(jarPath) && fs.existsSync(jarPath)
  let fallbackReason = null

  if (preferExploded && runtimeDir) {
    const exploded = inspectExplodedRuntime(runtimeDir)
    if (exploded.usable) {
      if (!argfilePath) throw new Error('exploded 启动需要 argfilePath 以写入 @argfile')
      return {
        mode: 'exploded',
        args: [`@${argfilePath}`, MAIN_CLASS],
        argfile: { path: argfilePath, content: formatArgfileContent(exploded.classpath) },
        classpathEntries: exploded.classpath,
        libCount: exploded.libCount,
        fallbackReason: null,
      }
    }
    fallbackReason = exploded.reason
  }

  if (jarUsable) {
    return {
      mode: 'jar',
      args: ['-jar', jarPath],
      argfile: null,
      classpathEntries: [jarPath],
      fallbackReason,
    }
  }

  const detail = fallbackReason ? `解包目录不可用（${fallbackReason}）` : '未配置解包目录'
  throw new Error(
    `后端启动产物缺失：${detail}，且 boot jar ${jarPath ? `不存在（${jarPath}）` : '未配置'}。请重新构建安装包。`
  )
}

module.exports = {
  MAIN_CLASS,
  CLASSES_RELATIVE,
  CLASSPATH_INDEX_RELATIVE,
  parseClasspathIndex,
  buildExplodedClasspath,
  formatArgfileContent,
  inspectExplodedRuntime,
  resolveBackendLaunch,
}
