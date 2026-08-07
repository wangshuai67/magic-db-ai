'use strict'

// 后端 JVM 启动参数构建（纯函数，便于单测）。
// 桌面端后端是"短生命周期 + 中小堆"进程，默认参数向"快启动"倾斜。
//
// 参数说明：
//   -XX:TieredStopAtLevel=1  仅使用 C1 编译器，跳过 C2 热点编译预热，显著缩短启动时间。
//                            代价是长时间高负载下的峰值吞吐略降，桌面交互场景可接受。
//   -XX:+UseSerialGC         中小堆用串行 GC，省去并行/G1 GC 的初始化与后台线程开销。
//                            仅在"显式设置了 -Xmx 且 <= SERIAL_GC_HEAP_CEILING_MB"时启用；
//                            未显式设置 -Xmx 时保留默认 G1，避免大堆串行 GC 的停顿风险。
//   -Dspring.jmx.enabled=false  桌面端无需 JMX，关闭省去注册开销。
//   -Djava.awt.headless=true    无 GUI，headless 模式省去 AWT 初始化。

// 仅当"显式设置了 -Xmx 且不超过该保守上限"时才强制 SerialGC。
// 未显式设置 -Xmx 时 JVM 默认最大堆可达物理内存的 1/4（本机实测约 8GB），
// 对大堆强制 SerialGC 会带来长 STW 风险；且 A/B 表明启动收益几乎全来自
// TieredStopAtLevel=1，SerialGC 单独收益有限，故默认不启用、保留 JVM 默认 G1。
const SERIAL_GC_HEAP_CEILING_MB = 1024

function buildBackendJvmArgs(projectDir, runtimeSettings = {}) {
  const maxHeapMb = runtimeSettings && runtimeSettings.backendMaxHeapMb
  const args = []

  if (maxHeapMb) {
    args.push(`-Xmx${maxHeapMb}m`)
  }

  args.push(`-Duser.dir=${projectDir}`)

  // 后端 cwd 在 %USERPROFILE%\.magic-sql-ai\backend 下，用户名含中文时路径带非 ASCII 字符。
  // 中文 Windows 上 JDK 17 默认 file.encoding=GBK，读写文件可能乱码，统一强制 UTF-8。
  args.push('-Dfile.encoding=UTF-8')

  // 启动加速参数（启动收益主要来源）
  args.push('-XX:TieredStopAtLevel=1')
  args.push('-Dspring.jmx.enabled=false')
  args.push('-Djava.awt.headless=true')

  // 仅在"用户明确配置了较小堆"时才用串行 GC；未配置或大堆一律保留默认 G1。
  if (maxHeapMb && maxHeapMb <= SERIAL_GC_HEAP_CEILING_MB) {
    args.push('-XX:+UseSerialGC')
  }

  return args
}

module.exports = { buildBackendJvmArgs, SERIAL_GC_HEAP_CEILING_MB }
