'use strict'

// 打包前置步骤：把 Spring Boot fat jar 解包成摊平 classpath 需要的最小集合。
// 动机与性能实测见 backendLaunch.cjs 文件头（-jar 比摊平 classpath 慢约 2.4s）。
//
// 只解三部分：
//   BOOT-INF/classes/**      应用类 + application*.yml + mapper XML（classpath 首项）
//   BOOT-INF/lib/*.jar       236 个依赖 jar，保持原样不再解压
//   BOOT-INF/classpath.idx   启动器原始顺序，运行时据此拼 classpath
// 刻意不解 org/springframework/boot/loader/**：摊平启动绕过 launcher，不需要它。
//
// 稳定性铁律：输出目录必须先清空。残留上一个版本的 jar 会让摊平 classpath 里同时
// 存在新旧两份同名类，表现为难查的 NoClassDefFoundError / 行为回退到旧代码。

const fs = require('fs')
const path = require('path')

const CLASSES_PREFIX = 'BOOT-INF/classes/'
const LIB_PREFIX = 'BOOT-INF/lib/'
const CLASSPATH_INDEX = 'BOOT-INF/classpath.idx'

// 纯判定：该 zip 条目是否属于摊平 classpath 所需集合。
function shouldExtractEntry(entryName) {
  if (typeof entryName !== 'string' || !entryName) return false
  if (entryName === CLASSPATH_INDEX) return true
  if (entryName.startsWith(CLASSES_PREFIX) && !entryName.endsWith('/')) return true
  // lib 下只要直接子级的 jar，不递归（fat jar 里本来也没有嵌套目录）。
  if (entryName.startsWith(LIB_PREFIX) && entryName.endsWith('.jar')) {
    return entryName.slice(LIB_PREFIX.length).indexOf('/') === -1
  }
  return false
}

// 纯判定：把 zip 条目名解析成输出目录下的绝对路径，并阻断 zip-slip（`..` 逃逸）。
// 越界返回 null，由调用方当作错误处理，绝不静默写到目录外。
function resolveEntryTarget(outDir, entryName) {
  const normalizedOut = path.resolve(outDir)
  const target = path.resolve(normalizedOut, entryName.split('/').join(path.sep))
  const withSep = normalizedOut.endsWith(path.sep) ? normalizedOut : normalizedOut + path.sep
  if (target !== normalizedOut && !target.startsWith(withSep)) return null
  return target
}

async function explodeBootJar({ jarPath, outDir, JSZip }) {
  const zipLib = JSZip || require('jszip')
  if (!fs.existsSync(jarPath)) throw new Error(`boot jar 不存在: ${jarPath}`)

  // 铁律：先清空，避免旧版本 jar 残留造成重复类。
  fs.rmSync(outDir, { recursive: true, force: true })
  fs.mkdirSync(outDir, { recursive: true })

  const archive = await zipLib.loadAsync(fs.readFileSync(jarPath))
  const names = Object.keys(archive.files).filter(shouldExtractEntry)
  if (names.length === 0) throw new Error(`${jarPath} 里没有 BOOT-INF 内容，不是 Spring Boot fat jar？`)

  let libCount = 0
  let classEntryCount = 0
  for (const name of names) {
    const target = resolveEntryTarget(outDir, name)
    if (!target) throw new Error(`jar 条目路径越界，已中止: ${name}`)
    fs.mkdirSync(path.dirname(target), { recursive: true })
    fs.writeFileSync(target, await archive.files[name].async('nodebuffer'))
    if (name.startsWith(LIB_PREFIX)) libCount++
    else if (name.startsWith(CLASSES_PREFIX)) classEntryCount++
  }

  // classpath.idx 是运行时拼 classpath 的唯一顺序来源，缺了就只能退回 -jar，
  // 等于本次优化白做，因此在构建期就判死。
  if (!fs.existsSync(path.join(outDir, CLASSPATH_INDEX.split('/').join(path.sep)))) {
    throw new Error(`解包后缺少 ${CLASSPATH_INDEX}，无法按启动器顺序构造 classpath`)
  }

  return { libCount, classEntryCount, entryCount: names.length }
}

module.exports = {
  CLASSES_PREFIX,
  LIB_PREFIX,
  CLASSPATH_INDEX,
  shouldExtractEntry,
  resolveEntryTarget,
  explodeBootJar,
}
