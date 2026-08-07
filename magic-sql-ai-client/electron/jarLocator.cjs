'use strict'

const fs = require('fs')
const path = require('path')

// 后端 boot jar 定位（避免拼死版本号 -1.0.0）。
//
// 稳定性铁律：版本升级后按固定 `-1.0.0` 拼路径会"找不到文件"直接失败。
// 改为按模式发现唯一的 `magic-sql-ai-server-*-boot.jar`：
//   - 恰好 1 个 → 使用它
//   - 0 个或多个 → **明确报错，绝不静默选错**（多候选时选错版本会埋雷）
//
// 纯选择逻辑（selectBootJar）与文件系统扫描（findBootJar）分离，便于单测。

const BOOT_JAR_PATTERN = /^magic-sql-ai-server-.*-boot\.jar$/

// 从候选文件名数组中选出唯一 boot jar；0 个或多个均抛错。
// 返回选中的文件名（不含目录）。
function selectBootJar(fileNames, contextDir) {
  const matches = (Array.isArray(fileNames) ? fileNames : []).filter((name) =>
    BOOT_JAR_PATTERN.test(name)
  )
  const where = contextDir ? ` in ${contextDir}` : ''
  if (matches.length === 0) {
    throw new Error(
      `未找到后端 boot jar（magic-sql-ai-server-*-boot.jar）${where}。请先执行 mvn package 构建后端。`
    )
  }
  if (matches.length > 1) {
    throw new Error(
      `发现多个后端 boot jar${where}: ${matches.join(', ')}。请清理 target 目录后重新构建，避免误用旧版本。`
    )
  }
  return matches[0]
}

// 扫描目录，返回唯一 boot jar 的绝对路径；0 个或多个均抛错。
function findBootJar(targetDir) {
  let entries = []
  try {
    entries = fs.readdirSync(targetDir)
  } catch (e) {
    throw new Error(`无法读取后端构建目录 ${targetDir}: ${e.message}`)
  }
  const jarName = selectBootJar(entries, targetDir)
  return path.join(targetDir, jarName)
}

module.exports = { selectBootJar, findBootJar, BOOT_JAR_PATTERN }
