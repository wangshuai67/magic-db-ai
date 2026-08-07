'use strict'

// Java 可执行文件解析决策（纯函数，便于单测）。
//
// 稳定性铁律：
//   - 开发模式（isDev）允许使用系统 PATH 上的 java，方便本机调试。
//   - 打包模式（packaged）**只允许内嵌 JRE**。找不到内嵌 java 时**绝不静默回退系统 java**——
//     系统 java 版本可能不兼容，回退会用错误运行时"看似启动成功实则埋雷"，
//     反而掩盖了打包缺失这一真正缺陷。此时必须明确失败，交由上层展示可恢复错误页。
//
// 本模块只做"决策"，不触碰进程/对话框，也不直接读文件系统——文件是否存在由调用方
// 通过 `bundledJavaPath`（已解析到的内嵌 java 绝对路径，或 null）传入，保证纯函数可测。

// 决策结果类型：
//   { source: 'system', javaPath: 'java' }                    // 开发模式，走系统 PATH
//   { source: 'bundled', javaPath: '<abs path>' }             // 打包模式，命中内嵌 JRE
//   { source: 'missing', javaPath: null, error: {...} }        // 打包模式，内嵌 JRE 缺失 → 拒绝启动
//   { source: 'arch-mismatch', javaPath: null, error: {...} }  // 内嵌 JRE 架构与本机不符 → 拒绝启动
//
// 架构校验的意义：架构错配的 java 无法 exec，spawn 会抛 errno -86 (EBADARCH)，
// Node 把它报成 "Unknown system error -86"，用户与支持人员都无从判断原因。
// 在预检阶段拿架构对比一次，就能把它变成一条能读懂、能自助修复的错误。
function resolveJavaDecision({
  isDev,
  bundledJavaPath,
  expectedBundledJavaPath,
  bundledJreDir,
  bundledJavaArch,
  processArch,
}) {
  if (isDev) {
    return { source: 'system', javaPath: 'java' }
  }

  if (!bundledJavaPath) {
    return {
      source: 'missing',
      javaPath: null,
      error: {
        code: 'BUNDLED_JAVA_MISSING',
        jreDir: bundledJreDir || null,
        expectedJavaPath: expectedBundledJavaPath || null,
      },
    }
  }

  // 只有在两侧架构都已知且明确不同时才拒绝。架构探测失败（null）不阻断启动：
  // 运行时不该因为嗅探能力不足而拒绝一个可能完全正常的 JRE——构建期的
  // stage-jre 已经把"架构未知"挡在门外了，这里保持宽松，避免误杀。
  if (bundledJavaArch && processArch && bundledJavaArch !== processArch) {
    return {
      source: 'arch-mismatch',
      javaPath: null,
      error: {
        code: 'BUNDLED_JAVA_ARCH_MISMATCH',
        jreDir: bundledJreDir || null,
        expectedJavaPath: expectedBundledJavaPath || null,
        bundledJavaArch,
        processArch,
      },
    }
  }

  return { source: 'bundled', javaPath: bundledJavaPath, javaArch: bundledJavaArch || null }
}

module.exports = { resolveJavaDecision }
