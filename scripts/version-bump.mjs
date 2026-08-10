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
import { fileURLToPath } from 'node:url'

const pkgPath = resolve(
  dirname(fileURLToPath(import.meta.url)),
  '../magic-sql-ai-client/package.json'
)
const raw = readFileSync(pkgPath, 'utf-8')
const versionMatch = /"version":\s*"([^"]*)"/.exec(raw)
if (!versionMatch) {
  console.error('Error: package.json 中未找到 version 字段')
  process.exit(1)
}

const now = new Date()
const year = now.getFullYear()
const month = now.getMonth() + 1
const day = now.getDate()
const patchBase = day * 100

let serial = Number(process.argv[2])
if (!Number.isInteger(serial) || serial < 1 || serial > 99) {
  serial = 1
  const cur = /^(\d+)\.(\d+)\.(\d+)$/.exec(versionMatch[1])
  if (cur && Number(cur[1]) === year && Number(cur[2]) === month) {
    const curPatch = Number(cur[3])
    if (curPatch >= patchBase && curPatch < patchBase + 99) {
      serial = curPatch - patchBase + 1
    }
  }
}

const version = `${year}.${month}.${patchBase + serial}`
writeFileSync(pkgPath, raw.replace(versionMatch[0], `"version": "${version}"`))

const date = `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`
console.log(`version: ${version}（${date} 第 ${String(serial).padStart(2, '0')} 个发行）`)
