<template>
  <div class="startup-workbench" aria-live="polite" aria-label="MagicDB Studio 正在启动">
    <aside class="startup-sidebar">
      <div class="startup-brand">M</div>
      <div class="startup-nav is-active"></div>
      <div v-for="index in 4" :key="index" class="startup-nav"></div>
      <div class="startup-spacer"></div>
      <div class="startup-nav"></div>
    </aside>

    <section class="startup-main">
      <header class="startup-topbar">
        <span class="startup-tab is-active"></span>
        <span v-for="index in 3" :key="index" class="startup-tab"></span>
        <span class="startup-top-spacer"></span>
        <span class="startup-avatar"></span>
      </header>

      <div class="startup-content">
        <aside class="startup-tree">
          <div class="startup-tree-title"></div>
          <div v-for="index in 10" :key="index" class="startup-tree-row" :class="`row-${index}`"></div>
        </aside>

        <main class="startup-editor">
          <div class="startup-editor-tab"></div>
          <section class="startup-code">
            <div v-for="index in 5" :key="index" class="startup-code-line" :class="`line-${index}`"></div>
            <div class="startup-progress-card">
              <span class="startup-spinner"></span>
              <span>
                <strong>工作台已打开</strong>
                <small>正在连接本地数据服务，请稍候…</small>
              </span>
            </div>
          </section>
          <section class="startup-result">
            <div class="startup-result-actions"><i></i><i></i></div>
            <div v-for="index in 5" :key="index" class="startup-result-row"></div>
          </section>
        </main>
      </div>

      <footer class="startup-status"><span></span>本地工作区初始化中</footer>
    </section>
  </div>
</template>

<style scoped>
.startup-workbench {
  position: relative;
  z-index: 1;
  display: grid;
  grid-template-columns: 66px 1fr;
  width: 100%;
  height: 100%;
  overflow: hidden;
  background: var(--bg-app);
  color: var(--text-primary);
}

.startup-sidebar {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 10px;
  padding: 12px 9px;
  border-right: 1px solid var(--border-color);
  background: var(--bg-panel);
}

.startup-brand {
  display: grid;
  place-items: center;
  width: 40px;
  height: 40px;
  margin-bottom: 8px;
  border-radius: 10px;
  background: var(--accent-gradient);
  color: #fff;
  font-weight: 800;
  box-shadow: var(--shadow-accent);
}

.startup-nav {
  width: 38px;
  height: 34px;
  border: 1px solid transparent;
  border-radius: 8px;
  background: var(--bg-elevated);
}

.startup-nav.is-active {
  border-color: color-mix(in srgb, var(--accent) 50%, var(--border-color));
  background: color-mix(in srgb, var(--accent) 16%, var(--bg-elevated));
  box-shadow: inset 2px 0 var(--accent);
}

.startup-spacer { flex: 1; }

.startup-main {
  display: grid;
  grid-template-rows: 48px 1fr 28px;
  min-width: 0;
  min-height: 0;
}

.startup-topbar {
  display: flex;
  align-items: center;
  gap: 7px;
  padding: 0 12px;
  border-bottom: 1px solid var(--border-color);
  background: var(--bg-panel);
}

.startup-tab {
  width: 76px;
  height: 25px;
  border-radius: 6px;
  background: var(--bg-elevated);
}

.startup-tab.is-active { background: color-mix(in srgb, var(--accent) 16%, var(--bg-elevated)); }
.startup-top-spacer { flex: 1; }
.startup-avatar { width: 28px; height: 28px; border-radius: 50%; background: var(--bg-elevated); }

.startup-content {
  display: grid;
  grid-template-columns: 236px 1fr;
  min-height: 0;
}

.startup-tree {
  padding: 15px 13px;
  border-right: 1px solid var(--border-color);
  background: var(--bg-panel);
}

.startup-tree-title,
.startup-tree-row,
.startup-code-line,
.startup-result-row,
.startup-result-actions i,
.startup-editor-tab {
  border-radius: 4px;
  background: var(--bg-elevated);
}

.startup-tree-title { width: 108px; height: 12px; margin: 2px 0 18px; }
.startup-tree-row { width: 88%; height: 10px; margin: 13px 0; }
.startup-tree-row:nth-child(3n) { width: 72%; margin-left: 18px; }
.startup-tree-row:nth-child(4n) { width: 58%; margin-left: 34px; }

.startup-editor {
  display: grid;
  grid-template-rows: 38px minmax(220px, 48%) 1fr;
  min-width: 0;
  min-height: 0;
  background: var(--bg-app);
}

.startup-editor-tab { width: 140px; height: 29px; margin: 8px 0 0 10px; }

.startup-code {
  position: relative;
  padding: 30px 36px;
  border-top: 1px solid var(--border-color);
  border-bottom: 1px solid var(--border-color);
}

.startup-code-line { width: 74%; height: 10px; margin-bottom: 14px; }
.startup-code-line:nth-child(2) { width: 62%; margin-left: 24px; }
.startup-code-line:nth-child(3) { width: 48%; margin-left: 24px; background: color-mix(in srgb, var(--accent) 20%, var(--bg-elevated)); }
.startup-code-line:nth-child(4) { width: 58%; }
.startup-code-line:nth-child(5) { width: 36%; }

.startup-progress-card {
  position: absolute;
  right: 24px;
  bottom: 22px;
  display: flex;
  align-items: center;
  gap: 12px;
  padding: 12px 16px;
  border: 1px solid color-mix(in srgb, var(--accent) 42%, var(--border-color));
  border-radius: 10px;
  background: var(--bg-elevated);
  box-shadow: var(--shadow-lg);
}

.startup-progress-card strong,
.startup-progress-card small { display: block; }
.startup-progress-card strong { font-size: 13px; }
.startup-progress-card small { margin-top: 3px; color: var(--text-muted); font-size: 11px; }

.startup-spinner {
  width: 18px;
  height: 18px;
  border: 2px solid color-mix(in srgb, var(--accent) 22%, transparent);
  border-top-color: var(--accent);
  border-radius: 50%;
  animation: startup-spin 0.85s linear infinite;
}

.startup-result { padding: 18px 22px; background: var(--bg-panel); }
.startup-result-actions { display: flex; gap: 8px; margin-bottom: 15px; }
.startup-result-actions i { width: 68px; height: 22px; }
.startup-result-row { height: 31px; margin-bottom: 1px; }

.startup-status {
  display: flex;
  align-items: center;
  padding: 0 12px;
  border-top: 1px solid var(--border-color);
  background: var(--bg-panel);
  color: var(--text-muted);
  font-size: 10px;
}

.startup-status span {
  width: 6px;
  height: 6px;
  margin-right: 7px;
  border-radius: 50%;
  background: var(--accent);
  box-shadow: 0 0 9px var(--accent);
}

@keyframes startup-spin { to { transform: rotate(360deg); } }

@media (max-width: 900px) {
  .startup-content { grid-template-columns: 190px 1fr; }
  .startup-progress-card { right: 14px; bottom: 14px; }
}
</style>
