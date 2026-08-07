'use strict'

// 主窗口显示闸门：只有当"窗口内容已 ready-to-show"且"后端已就绪"两个条件
// 同时满足时才显示主窗口（并关闭启动页）。两个条件到达顺序不确定，故用状态机。
// onShow 保证只触发一次。
function createStartupGate(onShow) {
  const state = { windowReady: false, backendReady: false, shown: false }

  function tryShow() {
    if (state.windowReady && state.backendReady && !state.shown) {
      state.shown = true
      onShow()
    }
  }

  return {
    state,
    markWindowReady() {
      state.windowReady = true
      tryShow()
    },
    markBackendReady() {
      state.backendReady = true
      tryShow()
    },
  }
}

module.exports = { createStartupGate }
