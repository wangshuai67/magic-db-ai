'use strict'

// 应用菜单模板。
// 注意：不要加入"只发 IPC 给渲染器"的菜单项——渲染端没有对应监听就是死菜单
// （原"新建连接"CmdOrCtrl+N 发送 menu:new-connection，渲染端无人接收，已移除）。
//
// 平台差异（重要）：macOS 的窗口级快捷键（Cmd+W 关窗、Cmd+M 最小化）由
// 应用菜单提供，菜单里没有对应 role 就**完全无响应**——用户按下去毫无反馈，
// 极易误判成程序卡死。Windows 由 Chromium 内部处理，所以没有这个问题。
// 同理 macOS 会把模板第一项当作"应用菜单"（显示为 App 名），因此 darwin 下
// 必须显式给出 appMenu，否则"关于/服务/隐藏/退出"这些系统约定项全部缺失。
function buildAppMenuTemplate({ onRefresh, onOpenLogs, onOpenHome, onShowBackendStatus, onExportDiagnostics }, platform = process.platform) {
  const isMac = platform === 'darwin'

  const template = []

  if (isMac) {
    // macOS 应用菜单：交给 role 生成，自动带上系统本地化的标准项与快捷键。
    template.push({ role: 'appMenu' })
  } else {
    template.push({
      label: '文件',
      submenu: [
        { role: 'quit', label: '退出' },
      ],
    })
  }

  template.push({
    label: '编辑',
    submenu: [
      { role: 'undo', label: '撤销' },
      { role: 'redo', label: '重做' },
      { type: 'separator' },
      { role: 'cut', label: '剪切' },
      { role: 'copy', label: '复制' },
      { role: 'paste', label: '粘贴' },
      { role: 'selectAll', label: '全选' },
    ],
  })

  template.push({
    label: '视图',
    submenu: [
      { label: '刷新', accelerator: 'CmdOrCtrl+R', click: () => onRefresh() },
      { type: 'separator' },
      { role: 'resetZoom', label: '重置缩放' },
      { role: 'zoomIn', label: '放大' },
      { role: 'zoomOut', label: '缩小' },
      { type: 'separator' },
      { role: 'togglefullscreen', label: '全屏' },
    ],
  })

  // 窗口菜单：Cmd+W / Cmd+M 的唯一来源（见上方平台差异说明）。
  // Windows 下 Chromium 已内建这些行为，保留菜单项只为一致性。
  template.push({
    label: '窗口',
    submenu: isMac
      ? [
          { role: 'minimize', label: '最小化' },
          { role: 'zoom', label: '缩放' },
          { role: 'close', label: '关闭窗口' },
          { type: 'separator' },
          { role: 'front', label: '前置全部窗口' },
        ]
      : [
          { role: 'minimize', label: '最小化' },
          { role: 'close', label: '关闭窗口' },
        ],
  })

  // 「导出诊断包」必须留在原生菜单里：渲染层白屏时设置页根本点不开，
  // 而那恰恰是最需要拿到诊断包的场景。
  template.push({
    label: '帮助',
    submenu: [
      { label: '导出诊断包…', click: () => onExportDiagnostics && onExportDiagnostics() },
      { label: '打开日志目录', click: () => onOpenLogs() },
      { type: 'separator' },
      { label: '项目主页', click: () => onOpenHome() },
      { label: '后端状态', click: () => onShowBackendStatus() },
    ],
  })

  return template
}

module.exports = { buildAppMenuTemplate }
