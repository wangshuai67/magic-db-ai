#!/usr/bin/env node
'use strict'

// 打包前置步骤：从 Maven target 发现唯一 boot jar，复制到稳定暂存路径
//   magic-sql-ai-client/build/backend/app.jar
// 这样 electron-builder 的 extraResources 只引用稳定文件，不再拼死版本号。
//
// 版本升级（后端 Maven 版本变化）后无需改任何路径；产物缺失或多候选时明确报错。

const fs = require('fs')
const path = require('path')
const { findBootJar } = require('./jarLocator.cjs')

const clientRoot = path.join(__dirname, '..')
const targetDir = path.join(clientRoot, '..', 'magic-sql-ai-server', 'target')
const stageDir = path.join(clientRoot, 'build', 'backend')
const stagedJar = path.join(stageDir, 'app.jar')

function main() {
  const jarPath = findBootJar(targetDir) // 0/多候选时抛错
  fs.mkdirSync(stageDir, { recursive: true })
  fs.copyFileSync(jarPath, stagedJar)
  const size = fs.statSync(stagedJar).size
  console.log(`[stage-backend-jar] ${path.basename(jarPath)} -> build/backend/app.jar (${(size / 1024 / 1024).toFixed(1)} MB)`)
}

try {
  main()
} catch (e) {
  console.error(`[stage-backend-jar] 失败: ${e.message}`)
  process.exit(1)
}
