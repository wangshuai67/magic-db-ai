#!/usr/bin/env node
/**
 * 按「年.月.日×100+序号」生成当天日期版本号并写回 package.json。
 *
 * 用法：
 *   npm run version:bump        —— 当天首个发行序号为 01，同日重复执行自动递增
 *   npm run version:bump -- 3   —— 强制序号为 3（合法范围 1..99）
 *
 * 版本号只改 "version" 一行，不重排 package.json 其他内容。
 */
import { readFileSync, writeFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const scriptDir = dirname(fileURLToPath(import.meta.url))
const pkgPath = resolve(scriptDir, '../package.json')
const lockPath = resolve(scriptDir, '../package-lock.json')

export function nextDateVersion(currentVersion, now = new Date(), requestedSerial) {
  const year = now.getFullYear()
  const month = now.getMonth() + 1
  const day = now.getDate()
  const patchBase = day * 100

  let serial = Number(requestedSerial)
  if (!Number.isInteger(serial) || serial < 1 || serial > 99) {
    serial = 1
    const cur = /^(\d+)\.(\d+)\.(\d+)$/.exec(currentVersion)
    if (cur && Number(cur[1]) === year && Number(cur[2]) === month) {
      const curPatch = Number(cur[3])
      if (curPatch >= patchBase && curPatch < patchBase + 99) {
        serial = curPatch - patchBase + 1
      }
    }
  }

  return { version: `${year}.${month}.${patchBase + serial}`, year, month, day, serial }
}

function replaceTopLevelVersion(raw, version, fileName) {
  const pattern = /^(  )"version":[ \t]*"[^"]*"[ \t]*(,?)/m
  if (!pattern.test(raw)) throw new Error(`${fileName} 中未找到顶层 version 字段`)
  return raw.replace(pattern, (_match, indent, existingSeparator) => {
    const separator = fileName === 'package-lock.json' ? ',' : existingSeparator
    return `${indent}"version": "${version}"${separator}`
  })
}

export function updateLockfileVersions(raw, version) {
  let updated = replaceTopLevelVersion(raw, version, 'package-lock.json')
  const rootPackagePattern = /("packages":\s*\{\s*"":\s*\{\s*"name":\s*"[^"]*",\s*)"version":\s*"[^"]*"/
  if (!rootPackagePattern.test(updated)) {
    throw new Error('package-lock.json 中未找到 packages[""] 的 version 字段')
  }
  updated = updated.replace(rootPackagePattern, `$1"version": "${version}"`)
  return updated
}

export function bumpVersion({
  now = new Date(),
  requestedSerial,
  packagePath = pkgPath,
  lockfilePath = lockPath,
} = {}) {
  const packageRaw = readFileSync(packagePath, 'utf-8')
  const packageJson = JSON.parse(packageRaw)
  const result = nextDateVersion(packageJson.version, now, requestedSerial)
  const lockRaw = readFileSync(lockfilePath, 'utf-8')

  writeFileSync(packagePath, replaceTopLevelVersion(packageRaw, result.version, 'package.json'))
  writeFileSync(lockfilePath, updateLockfileVersions(lockRaw, result.version))
  return result
}

if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) {
  try {
    const result = bumpVersion({ requestedSerial: process.argv[2] })
    const date = `${result.year}-${String(result.month).padStart(2, '0')}-${String(result.day).padStart(2, '0')}`
    console.log(`version: ${result.version}（${date} 第 ${String(result.serial).padStart(2, '0')} 个发行）`)
  } catch (error) {
    console.error(`Error: ${error instanceof Error ? error.message : String(error)}`)
    process.exit(1)
  }
}
