<template>
  <div class="page">
    <section class="body" :class="{ 'ai-expanded': !aiPanelCollapsed || sqlFilesPanelVisible }" :style="bodyStyle">
      <aside class="left-panel card">
        <div class="nav-head">
          <span class="nav-title">{{ translateOr('workbench.navTitle', '我的连接') }}</span>
          <div class="nav-head-actions">
            <el-tooltip :content="translateOr('workbench.navNewConnection', '新建连接')" placement="top">
              <el-button class="nav-connection-action nav-create-connection" circle size="small" :aria-label="translateOr('workbench.navNewConnection', '新建连接')" @click="openNewConnection"><el-icon><Plus /></el-icon></el-button>
            </el-tooltip>
            <!-- 注意：el-tooltip 不能包在 el-dropdown 的默认插槽里，
                 ElDropdown 取第一个插槽子节点的元素 ref 绑定触发事件，中间套 tooltip 会导致点击无响应。
                 这里用原生 title 提示，菜单项与连接中心「更多」下拉保持一致。 -->
            <el-dropdown trigger="click" placement="bottom-start" @command="openImportConnection">
              <el-button class="nav-connection-action nav-import-connection" circle size="small" :title="translateOr('workbench.navImportConnection', '导入连接')" :aria-label="translateOr('workbench.navImportConnection', '导入连接')"><el-icon><Connection /></el-icon></el-button>
              <template #dropdown>
                <el-dropdown-menu>
                  <el-dropdown-item command="import-url">
                    <DIcon name="import" :size="14" class="nav-import-icon" />{{ translateOr('workbench.importFromUrl', '从 JDBC URL 导入') }}
                  </el-dropdown-item>
                  <el-dropdown-item command="import-navicat">
                    <DIcon name="folder_add" :size="14" class="nav-import-icon" />{{ translateOr('workbench.importNavicat', '导入 Navicat 连接（.ncx）') }}
                  </el-dropdown-item>
                  <el-dropdown-item command="import-dbeaver">
                    <DIcon name="driver_manager" :size="14" class="nav-import-icon" />{{ translateOr('workbench.importDBeaver', '导入 DBeaver 连接（.dbp）') }}
                  </el-dropdown-item>
                  <el-dropdown-item command="import-datagrip">
                    <DIcon name="sql_console" :size="14" class="nav-import-icon" />{{ translateOr('workbench.importDataGrip', '导入 DataGrip 连接（复制文本）') }}
                  </el-dropdown-item>
                  <el-dropdown-item command="import-json">
                    <DIcon name="import" :size="14" class="nav-import-icon" />{{ translateOr('workbench.importJson', '导入连接配置（JSON）') }}
                  </el-dropdown-item>
                </el-dropdown-menu>
              </template>
            </el-dropdown>
            <el-tooltip :content="translateOr('workbench.navRefreshConnection', '刷新连接')" placement="top">
              <el-button class="nav-connection-action nav-refresh-connection" circle size="small" :aria-label="translateOr('workbench.navRefreshConnection', '刷新连接')" @click="refreshTree"><i class="iconfont-ui icon-shuaxin" style="font-size:14px" /></el-button>
            </el-tooltip>
          </div>
        </div>
        <el-input
          v-model="treeSearch"
          :placeholder="translateOr('workbench.navSearchPlaceholder', '搜索对象…')"
          size="small"
          clearable
          class="tree-search wb-input"
          :prefix-icon="Search"
        />
        <div v-if="treeSearch.trim()" class="metadata-search-results" role="status">
          <el-skeleton v-if="metadataSearchLoading" :rows="3" animated />
          <el-alert v-else-if="metadataSearchError" type="error" :closable="false" :title="metadataSearchError">
            <el-button size="small" @click="refreshMetadataSearch">重试</el-button>
          </el-alert>
          <template v-else>
            <p v-if="!metadataSearchScope">请选择数据库和 Schema 后搜索</p>
            <p v-if="metadataSearchResults.length >= 100">显示前 100 项，请缩小搜索范围</p>
            <button type="button" v-for="item in metadataSearchResults" :key="`${item.kind}:${item.name}`" class="metadata-search-result" @click="openMetadataSearchResult(item)">
              <span>{{ item.name }}</span><small>{{ metadataKindLabel(item.kind) }} · {{ item.database }}<template v-if="item.schema"> / {{ item.schema }}</template></small>
            </button>
            <el-empty v-if="metadataSearchScope && !metadataSearchResults.length" :description="'当前库/Schema 无匹配对象'" :image-size="48" />
          </template>
        </div>
        <el-scrollbar class="tree-scroll" v-show="!treeSearch.trim()">
          <el-tree
            ref="treeRef"
            class="resource-tree"
            node-key="id"
            :data="navTreeData"
            lazy
            :load="loadTreeNode"
            :props="{ label: 'name', children: 'children', isLeaf: isTreeLeaf }"
            highlight-current
            :default-expanded-keys="defaultExpandedKeys"
            :expand-on-click-node="false"
            :filter-node-method="filterTreeNode"
            @node-click="onTreeNodeClick"
            @node-expand="onTreeNodeExpand"
            @keydown="onTreeKeydown"
          >
            <template #default="{ data }">
              <span
                class="tree-row"
                :class="{ 'is-load-more': data.nodeKind === 'loadMore', 'is-sql-context': isSqlContextNode(data) }"
                :data-node-kind="data.nodeKind"
                :data-object-kind="data.objectKind"
                :data-folder-kind="data.folderKind"
                @click.stop="onTreeRowClick($event, data)"
                @contextmenu.prevent="onTreeContextMenu($event, data)"
              >
                <span v-if="data.nodeKind === 'conn'" class="conn-dot" :class="`is-${getConnStatus(data.connId)}`" />
                <DbIcon
                  v-if="data.nodeKind === 'conn'"
                  class="tree-db-icon"
                  :db-type="data.dbType || connections.find(c => c.id === data.connId)?.dbType || ''"
                  :icon-key="resolveDatabaseIconKey(data.dbType || connections.find(c => c.id === data.connId)?.dbType)"
                  :size="16"
                />
                <el-icon v-else class="tree-ico" :class="treeIconClass(data)">
                  <component :is="treeIcon(data)" />
                </el-icon>
                <span class="tree-label" :title="treeNodeTooltip(data)">{{ data.name }}</span>
                <template v-if="data.nodeKind === 'folder' && data.folderKind === 'tables' && tableFolderError(data)">
                  <span class="tree-error" role="alert">加载失败</span>
                  <button class="tree-retry" type="button" :disabled="tableFolderLoading(data)" @click.stop="retryTableFolder(data)">{{ tableFolderLoading(data) ? '加载中…' : '重试' }}</button>
                </template>
                <span v-if="isSqlContextNode(data)" class="tree-sql-badge">SQL</span>
                <span v-if="formatDimensionBadge(data.vectorDimension)" class="tree-sql-badge">{{ formatDimensionBadge(data.vectorDimension) }}</span>
              </span>
            </template>
          </el-tree>
        </el-scrollbar>
      </aside>

      <Teleport to="body">
        <div
          v-if="ctxMenu.visible"
          class="wb-context-menu"
          :style="{ top: `${ctxMenu.y}px`, left: `${ctxMenu.x}px` }"
          @click.stop
        >
          <template v-for="(item, idx) in ctxMenuItems" :key="idx">
            <div v-if="item.divider" class="ctx-divider" />
            <div
              v-else
              class="ctx-item"
              :class="{ 'is-danger': item.danger, 'is-disabled': item.disabled }"
              @click="item.children?.length || item.disabled ? undefined : runCtx(item)"
            >
              <el-icon v-if="item.icon" :size="14" class="ctx-item-icon"><component :is="item.icon" /></el-icon>
              <span class="ctx-item-label">{{ item.label }}</span>
              <span v-if="item.shortcut" class="ctx-item-shortcut">{{ item.shortcut }}</span>
              <span v-else-if="item.children?.length" class="ctx-item-arrow">›</span>
              <div v-if="item.children?.length" class="ctx-submenu">
                <div
                  v-for="child in item.children"
                  :key="child.action + ':' + child.toolId + ':' + child.label"
                  class="ctx-item"
                  :class="{ 'is-danger': child.danger, 'is-disabled': child.disabled }"
                  :title="child.description"
                  @click.stop="child.disabled ? undefined : runCtx(child)"
                >
                  <el-icon v-if="child.icon" :size="14" class="ctx-item-icon"><component :is="child.icon" /></el-icon>
                  <span class="ctx-item-label">{{ child.label }}</span>
                  <span v-if="child.shortcut" class="ctx-item-shortcut">{{ child.shortcut }}</span>
                </div>
              </div>
            </div>
          </template>
        </div>
      </Teleport>
      <CellValueViewer
        v-model="cellViewer.visible"
        :value="cellViewer.value"
        :column-label="cellViewer.columnLabel"
        :column-prop="cellViewer.columnProp"
        :row-index="cellViewer.rowIndex"
        :initial-mode="cellViewer.initialMode"
        :title="cellViewer.title"
        :editable="cellViewer.editable"
        @save="saveCellViewerEdit"
      />
      <div class="pane-resizer pane-resizer-left" @mousedown="startResize('left', $event)" />

      <main class="main-panel workbench-main">
        <div ref="sqlStackEl" class="sql-stack" :class="{ 'output-collapsed': outputPanelEffectiveCollapsed }" :style="sqlStackStyle">
          <!-- Tab 栏 — 所有 mode 共享，提到最外层 -->
          <div class="wb-tab-bar">
            <el-tabs
              class="wb-tabs-strip"
              :model-value="tabStore.activeTabId"
              type="card"
              closable
              addable
              @tab-add="handleEditorTabAdd"
              @tab-remove="handleEditorTabRemove"
              @tab-change="handleEditorTabChange"
            >
              <el-tab-pane v-for="tab in tabStore.tabs" :key="tab.id" :name="tab.id">
                <template #label>
                  <span
                    class="editor-tab-label"
                    :class="[{ 'is-dirty': isTabDirty(tab), [`tab-mode-${tabDisplayMode(tab)}`]: true }]"
                    :title="tabTooltip(tab)"
                    @contextmenu.prevent="showTabContextMenu($event, tab.id)"
                  >
                    <span v-if="isTabDirty(tab)" class="tab-dirty-dot">●</span>
                    <DIcon v-if="tabModeIcon(tab)" :name="tabModeIcon(tab)" class="tab-mode-icon" :size="12" />
                    <span class="tab-mode-label">{{ tabModeLabel(tab) }}</span>
                    <span class="tab-title-text">{{ tab.title }}</span>
                  </span>
                </template>
              </el-tab-pane>
            </el-tabs>
            <TabSwitcherPopover
              :tabs="tabStore.tabs"
              :recent-tab-ids="tabStore.recentTabIds"
              :active-tab-id="tabStore.activeTabId"
              :connection-names="tabSwitcherConnectionNames"
              @select="handleEditorTabChange"
              @close="handleEditorTabRemove"
            />
            <!-- Tab 右键菜单 -->
            <Teleport to="body">
              <div v-if="tabCtxMenu.visible" class="tab-context-menu" :style="{ left: tabCtxMenu.x + 'px', top: tabCtxMenu.y + 'px' }" @pointerdown.stop @mousedown.stop @click="hideTabContextMenu">
                <div class="tab-ctx-item" @pointerdown.stop @mousedown.stop @click.stop="renameEditorTab(tabCtxMenu.tabId)">{{ translateOr('workbench.tabCtxRename', '重命名') }}</div>
                <div class="tab-ctx-divider"></div>
                <div class="tab-ctx-item" @click="handleEditorTabRemove(tabCtxMenu.tabId)">{{ translateOr('workbench.tabCtxClose', '关闭') }}</div>
                <div class="tab-ctx-item" @click="closeOtherTabs(tabCtxMenu.tabId)">{{ translateOr('workbench.tabCtxCloseOthers', '关闭其他') }}</div>
                <div class="tab-ctx-item" @click="closeRightTabs(tabCtxMenu.tabId)">{{ translateOr('workbench.tabCtxCloseRight', '关闭右侧') }}</div>
                <div class="tab-ctx-divider"></div>
                <div class="tab-ctx-item tab-ctx-danger" @click="closeAllTabs()">{{ translateOr('workbench.tabCtxCloseAll', '关闭全部') }}</div>
              </div>
            </Teleport>
          </div>

          <div class="wb-workspace-row">
          <!-- Tab 内容区 — 根据 mode 条件渲染 -->
          <div
            class="wb-tab-content"
            :class="{
              'is-editor-mode': activeEditorTabMode === 'query' || activeEditorTabMode === 'script',
              'is-redis-mode': activeEditorTabMode === 'redis'
            }"
          >
            <!-- query / script 模式：保留全局编辑器 + OutputPanel（用 v-show 而非 v-if，避免 Monaco 实例被销毁） -->
            <div v-show="activeEditorTabMode === 'query' || activeEditorTabMode === 'script'" class="editor card glow-edge">
                <div class="sql-editor-body">
              <div v-if="activeEditorTabMode === 'query'" class="editor-actions sql-toolbar">
                <div class="sql-tool-group sql-tool-conn" aria-label="连接、库与 Schema">
                  <el-select
                    v-model="selectedConn"
                    size="small"
                    class="sql-mini-select sql-conn-select"
                    popper-class="wb-theme-dropdown"
                    filterable
                    :placeholder="translateOr('workbench.selectConnection', '选择连接')"
                    @change="nextTick(() => sqlEditor?.focus())"
                  >
                    <el-option v-for="c in connections" :key="c.id" :value="c.id" :label="c.name">
                      <span style="display:inline-flex;align-items:center;gap:6px">
                        <DbIcon :db-type="c.dbType" :icon-key="resolveDatabaseIconKey(c.dbType)" :size="14" />
                        {{ c.name }}
                      </span>
                    </el-option>
                  </el-select>
                  <el-select
                    v-model="selectedWorkbenchDb"
                    size="small"
                    class="sql-mini-select sql-db-select"
                    popper-class="wb-theme-dropdown"
                    filterable
                    :placeholder="editorToolbarText.dbPlaceholder"
                    :disabled="!selectedConn"
                    @change="nextTick(() => sqlEditor?.focus())"
                  >
                    <el-option v-for="db in backendDbOptions" :key="db" :value="db" :label="db" />
                  </el-select>
                  <el-select
                    v-if="showSchemaSelector"
                    v-model="selectedWorkbenchSchema"
                    size="small"
                    class="sql-mini-select sql-schema-select"
                    popper-class="wb-theme-dropdown"
                    filterable
                    clearable
                    :placeholder="translateOr('workbench.selectSchema', '选择 Schema')"
                    :disabled="!selectedConn"
                    @change="nextTick(() => sqlEditor?.focus())"
                  >
                    <el-option v-for="s in backendSchemaOptions" :key="s" :value="s" :label="s" />
                  </el-select>
                </div>

                <div class="sql-tool-group sql-tool-exec" aria-label="执行">
                  <el-tooltip placement="top">
                    <template #content>
                      <div class="wb-tt-title">{{ editorToolbarText.runCurrentTitle }}</div>
                      <div class="wb-tt-kbd">{{ shortcutStore.bindingLabel(shortcutStore.getBinding('sql.runCurrent')) }}</div>
                    </template>
                    <el-button class="sql-action-btn sql-ico-run" :disabled="wb.running" @click="runFromEditor('current')"><DIcon name="sql_exec" :size="14" /><span>{{ editorToolbarText.runText }}</span></el-button>
                  </el-tooltip>
                  <el-tooltip placement="top">
                    <template #content>
                      <div class="wb-tt-title">{{ editorToolbarText.runAllTitle }}</div>
                      <div class="wb-tt-kbd">{{ shortcutStore.bindingLabel(shortcutStore.getBinding('sql.runAllF5')) }} · {{ shortcutStore.bindingLabel(shortcutStore.getBinding('sql.runAll')) }}</div>
                    </template>
                    <el-button class="sql-action-btn sql-ico-run-all" :disabled="wb.running" @click="runFromEditor('all')"><DIcon name="run" :size="14" /><span>{{ editorToolbarText.runAllText }}</span></el-button>
                  </el-tooltip>
                  <el-tooltip placement="top">
                    <template #content>
                      <div class="wb-tt-title">{{ cancelling ? translateOr('workbench.stoppingTitle', '正在取消') : wb.running ? translateOr('workbench.stopExecutionTitle', '中断执行') : translateOr('workbench.stopDisabledTitle', '停止') }}</div>
                      <div class="wb-tt-sub">{{ cancelling ? translateOr('workbench.stoppingSub', '已向数据库发出取消请求') : wb.running ? translateOr('workbench.stopExecutionSub', '终止当前任务') : translateOr('workbench.stopDisabledSub', '无运行中的任务') }}</div>
                    </template>
                    <el-button class="sql-action-btn sql-action-stop sql-ico-stop" :disabled="!wb.running || cancelling" :loading="cancelling" @click="stopExecution"><DIcon v-if="!cancelling" name="sql_cancel" :size="14" /><span>{{ cancelling ? translateOr('workbench.stopping', '正在取消') : translateOr('workbench.stopExecution', '停止') }}</span></el-button>
                  </el-tooltip>
                </div>

                <div class="sql-tool-group sql-tool-edit" aria-label="编辑">
                  <el-tooltip placement="top">
                    <template #content>
                      <div class="wb-tt-title">{{ translateOr('workbench.save', '保存') }}</div>
                      <div class="wb-tt-kbd">{{ shortcutStore.bindingLabel(shortcutStore.getBinding('sql.save')) }}</div>
                    </template>
                    <el-button link native-type="button" class="sql-ico-btn sql-ico-save" @click="saveScript"><DIcon name="save" :size="15" /></el-button>
                  </el-tooltip>
                  <el-tooltip v-if="!isNoSqlEditorContext" placement="top">
                    <template #content>
                      <div class="wb-tt-title">{{ translateOr('workbench.formatSql', '格式化 SQL') }}</div>
                      <div class="wb-tt-kbd">{{ shortcutStore.bindingLabel(shortcutStore.getBinding('sql.format')) }}</div>
                    </template>
                    <el-button link native-type="button" class="sql-ico-btn sql-ico-format" @click="formatCurrentSql"><DIcon name="tools" :size="15" /></el-button>
                  </el-tooltip>
                  <el-tooltip v-if="!isNoSqlEditorContext" :content="translateOr('workbench.insertSnippet', '插入代码段')" placement="top">
                    <el-button link native-type="button" class="sql-ico-btn sql-ico-snippet" @click="snippetInsertVisible = true"><DIcon name="sql" :size="15" /></el-button>
                  </el-tooltip>
                  <el-tooltip v-if="!isNoSqlEditorContext" :content="translateOr('workbench.batchExecute', '批量执行 .sql 文件')" placement="top">
                    <el-button link native-type="button" class="sql-ico-btn sql-ico-batch" :disabled="wb.running" @click="openBatchExec"><DIcon name="sql_console" :size="15" /></el-button>
                  </el-tooltip>
                </div>
                <div class="sql-tool-group sql-tool-ai" aria-label="AI">
                  <el-tooltip placement="top">
                    <template #content>
                      <div class="wb-tt-title">{{ editorToolbarText.aiTitle }}</div>
                      <div class="wb-tt-sub">{{ editorToolbarText.aiSub }}</div>
                    </template>
                    <el-button class="ai-btn-secondary sql-action-ai sql-ico-ai-generate" @click="openAiPromptBar">
                      <DIcon name="ai_assistant" :size="14" /><span>{{ editorToolbarText.aiButton }}</span>
                    </el-button>
                  </el-tooltip>
                  <el-tooltip v-if="!isNoSqlEditorContext" placement="top">
                    <template #content>
                      <div class="wb-tt-title">{{ translateOr('workbench.aiDesignTableTitle', 'AI 设计表') }}</div>
                      <div class="wb-tt-sub">{{ translateOr('workbench.aiDesignTableSub', '用自然语言描述，AI生成CREATE TABLE') }}</div>
                    </template>
                    <el-button class="ai-btn-ghost sql-action-ai-design sql-ico-ai-design" @click="openAiDesignPromptBar">
                      <DIcon name="ai_robot" :size="14" /><span>{{ translateOr('workbench.aiDesignTableBtn', 'AI 设计表') }}</span>
                    </el-button>
                  </el-tooltip>
                  <el-dropdown trigger="click" @command="onAiMoreCommand">
                    <button class="ai-btn-ghost sql-ai-more sql-ico-ai-more" type="button">
                      <span>{{ translateOr('workbench.aiMore', 'AI 更多') }}</span><el-icon :size="12"><ArrowDown /></el-icon>
                    </button>
                    <template #dropdown>
                      <el-dropdown-menu>
                        <el-dropdown-item command="explain">{{ editorToolbarText.explainLabel }}</el-dropdown-item>
                        <el-dropdown-item command="optimize">{{ editorToolbarText.optimizeLabel }}</el-dropdown-item>
                        <el-dropdown-item command="rewrite">{{ editorToolbarText.rewriteLabel }}</el-dropdown-item>
                        <el-dropdown-item command="risk">{{ translateOr('workbench.aiRiskCheck', 'AI 风险检查') }}</el-dropdown-item>
                        <el-dropdown-item divided command="toggle-selection-toolbar">
                          {{ aiSelectionToolbarEnabled ? translateOr('workbench.aiToggleSelectionToolbarOn', '关闭选中 SQL 悬浮工具栏') : translateOr('workbench.aiToggleSelectionToolbarOff', '开启选中 SQL 悬浮工具栏') }}
                        </el-dropdown-item>
                        <el-dropdown-item command="toggle-inline">
                          {{ aiInlineEnabled ? translateOr('workbench.aiToggleInlineOn', '关闭内联补全') : translateOr('workbench.aiToggleInlineOff', '开启内联补全') }}
                        </el-dropdown-item>
                      </el-dropdown-menu>
                    </template>
                  </el-dropdown>
                </div>
              </div>
              <div v-else-if="activeEditorTabMode === 'script'" class="editor-actions sql-toolbar sql-toolbar-script">
                <div class="sql-tool-group sql-tool-edit">
                  <el-tooltip placement="top">
                    <template #content>
                      <div class="wb-tt-title">{{ translateOr('workbench.saveScript', '保存脚本') }}</div>
                      <div class="wb-tt-kbd">{{ shortcutStore.bindingLabel(shortcutStore.getBinding('sql.save')) }}</div>
                    </template>
                    <el-button link native-type="button" class="sql-ico-btn sql-ico-save" @click="saveScript"><DIcon name="save" :size="15" /></el-button>
                  </el-tooltip>
                  <el-tooltip v-if="!isNoSqlEditorContext" placement="top">
                    <template #content>
                      <div class="wb-tt-title">{{ translateOr('workbench.format', '格式化') }}</div>
                      <div class="wb-tt-kbd">{{ shortcutStore.bindingLabel(shortcutStore.getBinding('sql.format')) }}</div>
                    </template>
                    <el-button link native-type="button" class="sql-ico-btn sql-ico-format" @click="formatCurrentSql"><DIcon name="tools" :size="15" /></el-button>
                  </el-tooltip>
                  <el-tooltip v-if="!isNoSqlEditorContext" :content="translateOr('workbench.insertSnippet', '插入代码段')" placement="top">
                    <el-button link native-type="button" class="sql-ico-btn sql-ico-snippet" @click="snippetInsertVisible = true"><DIcon name="sql" :size="15" /></el-button>
                  </el-tooltip>
                </div>
                <div class="sql-tool-group sql-tool-ai" aria-label="AI">
                  <el-tooltip placement="top">
                    <template #content>
                      <div class="wb-tt-title">{{ editorToolbarText.aiTitle }}</div>
                      <div class="wb-tt-sub">{{ editorToolbarText.aiSub }}</div>
                    </template>
                    <el-button class="ai-btn-secondary sql-action-ai sql-ico-ai-generate" @click="openAiPromptBar">
                      <DIcon name="ai_assistant" :size="14" /><span>{{ editorToolbarText.aiButton }}</span>
                    </el-button>
                  </el-tooltip>
                  <el-tooltip v-if="!isNoSqlEditorContext" placement="top">
                    <template #content>
                      <div class="wb-tt-title">{{ translateOr('workbench.aiDesignTableTitle', 'AI 设计表') }}</div>
                      <div class="wb-tt-sub">{{ translateOr('workbench.aiDesignTableSub', '用自然语言描述，AI生成CREATE TABLE') }}</div>
                    </template>
                    <el-button class="ai-btn-ghost sql-action-ai-design sql-ico-ai-design" @click="openAiDesignPromptBar">
                      <DIcon name="ai_robot" :size="14" /><span>{{ translateOr('workbench.aiDesignTableBtn', 'AI 设计表') }}</span>
                    </el-button>
                  </el-tooltip>
                  <el-dropdown trigger="click" @command="onAiMoreCommand">
                    <button class="ai-btn-ghost sql-ai-more sql-ico-ai-more" type="button">
                      <span>{{ translateOr('workbench.aiMore', 'AI 更多') }}</span><el-icon :size="12"><ArrowDown /></el-icon>
                    </button>
                    <template #dropdown>
                      <el-dropdown-menu>
                        <el-dropdown-item command="explain">{{ editorToolbarText.explainLabel }}</el-dropdown-item>
                        <el-dropdown-item command="optimize">{{ editorToolbarText.optimizeLabel }}</el-dropdown-item>
                        <el-dropdown-item command="rewrite">{{ editorToolbarText.rewriteLabel }}</el-dropdown-item>
                        <el-dropdown-item command="risk">{{ translateOr('workbench.aiRiskCheck', 'AI 风险检查') }}</el-dropdown-item>
                        <el-dropdown-item divided command="toggle-selection-toolbar">
                          {{ aiSelectionToolbarEnabled ? translateOr('workbench.aiToggleSelectionToolbarOn', '关闭选中 SQL 悬浮工具栏') : translateOr('workbench.aiToggleSelectionToolbarOff', '开启选中 SQL 悬浮工具栏') }}
                        </el-dropdown-item>
                        <el-dropdown-item command="toggle-inline">
                          {{ aiInlineEnabled ? translateOr('workbench.aiToggleInlineOn', '关闭内联补全') : translateOr('workbench.aiToggleInlineOff', '开启内联补全') }}
                        </el-dropdown-item>
                      </el-dropdown-menu>
                    </template>
                  </el-dropdown>
                </div>
                <div class="sql-tool-spacer" />
                <div class="sql-tool-group sql-tool-exec">
                  <el-tooltip placement="top">
                    <template #content>
                      <div class="wb-tt-title">{{ editorToolbarText.scriptRunTitle }}</div>
                      <div class="wb-tt-kbd">{{ shortcutStore.bindingLabel(shortcutStore.getBinding('sql.runAllF5')) }}</div>
                    </template>
                    <el-button link native-type="button" class="sql-ico-btn sql-ico-run" @click="runFromEditor('all')"><DIcon name="run" :size="15" /></el-button>
                  </el-tooltip>
                  <el-tooltip :content="cancelling ? translateOr('workbench.stopping', '正在取消') : translateOr('workbench.stopExecution', '停止')" placement="top">
                    <el-button link native-type="button" class="sql-ico-btn sql-ico-stop" :class="{ 'is-idle': !wb.running }" :disabled="cancelling" @click="stopExecution"><DIcon name="sql_cancel" :size="15" /></el-button>
                  </el-tooltip>
                </div>
              </div>
              <AiPromptBar
                :visible="activeAiPromptMode !== null"
                :mode="activeAiPromptMode || 'generate-sql'"
                :context="promptBarContext"
                @close="closeAiPromptBars"
                @insert="handleAiPromptInsert"
                @append="handleAiPromptAppend"
                @new-tab="handleAiPromptNewTab"
                @replace="handleAiPromptReplace"
              />
              <AiQuickResponseCard
                :visible="aiQuickResponseVisible"
                :action-type="aiQuickActionType"
                :content="aiQuickResponseContent"
                :loading="aiQuickResponseLoading"
                @close="closeAiQuickResponse"
                @replace="handleAiQuickReplace"
                @append="handleAiQuickAppend"
                @new-tab="handleAiQuickNewTab"
              />
              <div class="sql-monaco-shell">
                <div ref="sqlEditorHost" class="sql-monaco-host" />
                <div
                  v-show="sqlEditorIsEmpty && activeAiPromptMode === null"
                  class="sql-editor-empty-hint"
                  aria-hidden="true"
                >
                  <span>按</span>
                  <kbd class="sql-editor-empty-hint-key">/</kbd>
                  <span>或</span>
                  <kbd class="sql-editor-empty-hint-key">{{ shortcutStore.bindingLabel(shortcutStore.getBinding('ai.inlineGenerate')) }}</kbd>
                  <span>使用 AI</span>
                </div>
              </div>
            </div>
            </div>
            <div
              v-show="isEditorQueryLikeMode && hasOutputPanelContent"
              class="pane-resizer-row"
              :class="{ 'is-collapsed': outputPanelEffectiveCollapsed }"
            >
              <div
                class="pane-resizer pane-resizer-horizontal"
                @mousedown.stop="startResize('editor', $event)"
                @click.stop
              >
                <span class="resizer-grip" />
              </div>
              <button
                type="button"
                class="pane-resizer-toggle"
                :aria-label="outputPanelEffectiveCollapsed ? 'Expand output panel' : 'Collapse output panel'"
                @mousedown.stop
                @click.stop="toggleOutputPanel"
              >
                <el-icon :size="12"><component :is="outputPanelEffectiveCollapsed ? ArrowUp : ArrowDown" /></el-icon>
              </button>
            </div>

            <OutputPanel
              ref="outputPanelRef"
              v-if="outputPanelVisible"
              v-model="activeResultTab"
              :running="wb.running"
              :last-execution="wb.lastExecution"
              :running-log="wb.currentRunningLog"
              :result-state="resultState"
              :result-sets="resultSets"
              :active-result-set-index="activeResultSetIndex"
              :result-runs="resultRuns"
              :active-result-run-id="activeResultRunId"
              :show-data-tab="showDataTab"
              :show-table-list-tab="showTableListTab"
              :search="resultSearch"
              :query-mode="resultQueryMode"
              :database-filters="resultDatabaseFilters"
              :database-sorts="resultDatabaseSorts"
              :query-preview-sql="resultState.queryContext?.previewSql"
              :query-capability-reason="resultState.queryContext?.reason"
              :displayed-row-total="displayedRowTotal"
              :raw-row-total="rawRowTotal"
              :total-label-state="totalLabelState"
              :can-count-total="canCountTotal"
              :counting-total="countingTotal"
              :paged-rows="pagedResultRows"
              :grid-columns="resultGridColumns"
              :sort="resultSort ? { key: resultSort.prop, order: resultSort.order } : undefined"
              :persistence-key="`workbench-result:${selectedConn}:${tabStore.activeTabId}`"
              :filtered-total="filteredResultRows.length"
              :page="resultPage"
              :page-size="resultPageSize"
              :table-rows="filteredTableMeta"

              :fetching-page="fetchingPage"
              :db-type="currentResultContext.dbType || activeConnObj?.dbType || 'MYSQL'"
              :read-only="isCurrentResultReadOnly"
              :data-source-id="selectedConn"
              :database-name="currentResultContext.database ?? selectedWorkbenchDb ?? undefined"
              :schema-name="currentResultContext.schema ?? wb.activeSchema ?? undefined"
              :data-view-mode="dataViewMode"
              @update:search="(v: string) => (resultSearch = v)"
              @update:queryMode="onResultQueryModeChange"
              @apply-database-query="applyDatabaseResultQuery"
              @clear-database-query="clearDatabaseResultQuery"
              @update:page="onResultPageChange"
              @update:pageSize="onResultPageSizeChange"
              @count-total="startVisibleResultCount"
              @cancel-count="cancelCountTotal"
              @update:dataViewMode="(v: 'grid' | 'tree' | 'json' | 'form') => (dataViewMode = v)"
              @update:activeResultSetIndex="onActiveResultSetChange"
              @update:activeResultRunId="onActiveResultRunChange"
              @close-result-run="onCloseResultRun"
              @close-other-result-runs="onCloseOtherResultRuns"
              @close-right-result-runs="onCloseRightResultRuns"
              @toggle-pin-result-run="onToggleResultRunPinned"
              @delete-rows="onDeleteResultRows"
              @refresh="onResultRefresh"
              @insert-row="onInsertResultRow"
              @duplicate-rows="onDuplicateResultRows"
              @commit-changes="onCommitChanges"
              @revert-inserts="onRevertInserts"
              @import-result="onImportResult"
              @save-table-structure="onSaveTableStructure"
              @apply-dbobject-ddl="onApplyDbObjectDdl"
              @refresh-dbobject-ddl="onRefreshDbObjectDdl"
              @open-sql="openResultAiSql"
              @run-sql="(sql: string) => runFromLog(sql)"
              :ai-fix-loading="aiFixLoading"
              :ai-fix-result="aiFixResult"
              :result-ai-question-handler="handleAiQuestionFromOutput"
              :result-ai-next-query-handler="handleGenerateNextQueryFromOutput"
              @ai-fix="handleAiFixFromOutput"
              @apply-ai-fix="applyAiFixInline"
              @ai-question="handleAiQuestionFromOutput"
              @cell-contextmenu="onResultCellContextMenu"
              @cell-dblclick="onResultCellDblClick"
              @header-contextmenu="onResultHeaderContextMenu"
              @sort-change="onResultSortChange"
            />

            <!-- data / meta / ddl / designer: 每个 tab 独立实例，v-show 切换可见性 -->
            <template v-for="tab in tabStore.tabs" :key="tab.id">
              <DataTab v-if="tab.mode === 'data'" v-show="activeEditorTabMode === 'data' && tabStore.activeTabId === tab.id" :tab-id="tab.id" />
              <MetaTab v-if="tab.mode === 'meta'" v-show="activeEditorTabMode === 'meta' && tabStore.activeTabId === tab.id" :tab-id="tab.id" @execute-ddl="onMetaTabExecuteDdl" />
              <DdlTab v-if="tab.mode === 'ddl'" v-show="activeEditorTabMode === 'ddl' && tabStore.activeTabId === tab.id" :tab-id="tab.id" />
              <DesignerTab v-if="tab.mode === 'designer'" v-show="activeEditorTabMode === 'designer' && tabStore.activeTabId === tab.id" :tab-id="tab.id" />
              <RedisKeyTab v-if="tab.mode === 'redis'" v-show="activeEditorTabMode === 'redis' && tabStore.activeTabId === tab.id" :tab-id="tab.id" />
              <RedisToolTab v-if="tab.mode === 'redisTool'" v-show="activeEditorTabMode === 'redisTool' && tabStore.activeTabId === tab.id" :tab-id="tab.id" />
              <KafkaClusterTab v-if="tab.mode === 'kafka' && tab.kafkaInfo?.kind === 'cluster'" v-show="activeEditorTabMode === 'kafka' && tabStore.activeTabId === tab.id" :tab-id="tab.id" />
              <KafkaTopicTab v-if="tab.mode === 'kafka' && tab.kafkaInfo?.kind === 'topic'" v-show="activeEditorTabMode === 'kafka' && tabStore.activeTabId === tab.id" :tab-id="tab.id" />
              <KafkaConsumerGroupTab v-if="tab.mode === 'kafka' && tab.kafkaInfo?.kind === 'consumerGroup'" v-show="activeEditorTabMode === 'kafka' && tabStore.activeTabId === tab.id" :tab-id="tab.id" />
              <VectorBrowserTab v-if="tab.mode === 'vector'" v-show="activeEditorTabMode === 'vector' && tabStore.activeTabId === tab.id" :tab-id="tab.id" />
            </template>
          </div>
          </div>
        </div>
      </main>

      <SavedQueriesPanel
        class="workbench-right-panel"
        :visible="sqlFilesPanelVisible"
        :width="sqlFilesPanelWidth"
        :queries="savedQueriesCache"
        :connections="connections"
        :local-roots="localSqlRoots"
        @resize="startResize('sqlFiles', $event)"
        @close="toggleSqlFilesPanel"
        @new-query="handleEditorTabAdd"
        @add-local-root="addLocalSqlRoot"
        @refresh-all="refreshAllSqlFiles"
        @refresh-local-root="refreshLocalSqlRoot"
        @remove-local-root="removeLocalSqlRoot"
        @preview-saved-query="previewSavedQuery"
        @open-saved-query="openSavedQueryFromPanel"
        @preview-local-file="previewLocalSqlFile"
        @open-local-file="openLocalSqlFile"
        @rename-saved-query="renameSavedQueryFromPanel"
        @delete-saved-query="deleteSavedQueryFromPanel"
      />

      <AiUnifiedPanel
        class="workbench-right-panel"
        :collapsed="aiPanelCollapsed"
        :width="aiPanelWidth"
        :sessions="aiSessions"
        :current-session-id="currentAiSessionId"
        :messages="aiMessages"
        :context-summary="aiContextSummary"
        :prompt="aiPrompt"
        :generating="aiGenerating"
        :show-usage="ui.aiShowCost"
        :sql-files-active="sqlFilesPanelVisible"
        :context-panel-collapsed="contextPanelCollapsed"
        :connection="activeConnObj || undefined"
        :database="selectedWorkbenchDb"
        :current-sql="currentSqlForAi"
        :result-summary="resultSummaryForAi"
        :agent-status="agentRun.status.value"
        :agent-turn="agentRun.turn.value"
        :agent-max-turns="agentRun.maxTurns.value"
        :agent-stats="agentRun.stats.value"
        :agent-error="agentRun.error.value"
        @cancel-run="cancelAgentRunFromPanel"
        @resize="startResize('ai', $event)"
        @toggle="toggleAiPanel"
        @toggle-sql-files="toggleSqlFilesPanel"
        @close="toggleAiPanel"
        @new-session="handleNewAiSession"
        @load-session="handleLoadAiSession"
        @delete-session="handleDeleteAiSession"
        @update:prompt="aiPrompt = $event"
        @send="aiSend"
        @response-action="handleAiResponseAction"
        @stop="stopAiGeneration"
        @copy-sql="aiCopySql"
        @insert-sql="aiInsertToEditor"
        @replace-sql="aiReplaceEditor"
        @open-in-new-tab="aiOpenInNewTab"
        @export-session="handleExportCurrentSession"
        @quick-action="handleAiQuickAction"
        @update:context-panel-collapsed="contextPanelCollapsed = $event"
        @import-sql="aiImportCurrentSql"
        @import-result="aiImportResultContext"
      />
    </section>
    <SqlFilePreviewDialog
      v-model:visible="sqlFilePreview.visible"
      :title="sqlFilePreview.title"
      :content="sqlFilePreview.content"
      :source="sqlFilePreview.source"
      :size="sqlFilePreview.size"
      :mtime-ms="sqlFilePreview.mtimeMs"
      :truncated="sqlFilePreview.truncated"
      :loading="sqlFilePreview.loading"
      :error="sqlFilePreview.error"
      @open-in-editor="openPreviewInEditor"
    />
    <ImportWizard
      v-model:visible="importWizardVisible"
      :connection-id="importConnectionId"
      :database="importDatabaseName"
      :schema-name="importTableSchemaName"
      :table-name="importTableName"
      :table-columns="importTableColumns"
      :table-column-types="importTableColumnTypes"
      :db-type="importDbType"
      @imported="onImportExecuted"
    />
    <ErDiagram
      v-model:visible="erDiagramVisible"
      :connection-id="erDiagramConnectionId"
      :database="erDiagramDbName ?? selectedWorkbenchDb"
      :schema-name="erDiagramSchemaName"
      :tables="erDiagramTables"
    />
    <DataSyncDialog
      v-model:visible="dataSyncVisible"
      :connection-id="toolContextNode?.connId || selectedConn"
      :database="dataSyncNode?.dbName ?? selectedWorkbenchDb"
      :schema-name="dataSyncNode?.schemaName"
      :db-type="toolContextDbType"
      @executed="refreshTree"
    />
    <DataCompareDialog
      v-model:visible="dataCompareVisible"
      :connection-id="toolContextNode?.connId || selectedConn"
      :database="dataCompareNode?.dbName ?? selectedWorkbenchDb"
      :schema-name="dataCompareNode?.schemaName"
      :initial-table-name="dataCompareNode?.nodeKind === 'table' ? dataCompareNode.name : undefined"
      :db-type="toolContextDbType"
      @executed="refreshTree"
    />
    <DataTransferDialog
      v-model:visible="dataTransferVisible"
      :connection-id="toolContextNode?.connId || selectedConn"
      :database="toolContextDatabase"
      :schema-name="toolContextSchemaName"
      :db-type="toolContextDbType"
    />
    <SnippetInsertDialog
      v-model:visible="snippetInsertVisible"
      @insert="onSnippetInsert"
    />
    <SnippetCreateDialog
      v-model:visible="snippetCreateVisible"
      :initial-content="snippetCreateInitialSql"
      :data-source-id="Number(selectedConn || 0) || undefined"
    />
    <RoutineExecutionDialog
      v-model="routineExecVisible"
      :data-source-id="routineExecCtx.dataSourceId"
      :db-type="routineExecCtx.dbType"
      :database-name="routineExecCtx.databaseName"
      :schema-name="routineExecCtx.schemaName"
      :routine-name="routineExecCtx.routineName"
      :package-name="routineExecCtx.packageName"
      :subprogram-id="routineExecCtx.subprogramId"
      :overload="routineExecCtx.overload"
      :arg-signature="routineExecCtx.argSignature"
      :object-kind="routineExecCtx.objectKind"
      @execute="onRoutineExecute"
      @open-in-editor="onRoutineOpenInEditor"
    />

    <!-- 工具中心弹窗（右键菜单直接打开） -->
    <el-dialog v-model="toolServerMonitorVisible" width="900px" top="5vh" destroy-on-close :fullscreen="toolFullscreen.serverMonitor" class="tool-form-dialog">
      <template #header><DialogFullscreenHeader v-model:fullscreen="toolFullscreen.serverMonitor" title="服务器监控" /></template>
      <ServerMonitor
        :initial-data-source-id="wb.browserContext?.connectionId"
        :initial-action="serverMonitorInitialAction"
      />
    </el-dialog>
    <el-dialog v-model="toolBackupRestoreVisible" width="900px" top="5vh" destroy-on-close :fullscreen="toolFullscreen.backupRestore" class="tool-form-dialog">
      <template #header><DialogFullscreenHeader v-model:fullscreen="toolFullscreen.backupRestore" title="数据备份与恢复" /></template>
      <BackupRestore
        :initial-data-source-id="wb.browserContext?.connectionId"
        :initial-database="wb.browserContext?.database"
      />
    </el-dialog>
    <el-dialog v-model="toolDataDictionaryVisible" width="960px" top="5vh" destroy-on-close :fullscreen="toolFullscreen.dataDictionary" class="tool-form-dialog">
      <template #header><DialogFullscreenHeader v-model:fullscreen="toolFullscreen.dataDictionary" title="数据字典" /></template>
      <DataDictionary
        :initial-data-source-id="wb.browserContext?.connectionId"
        :initial-database="wb.browserContext?.database"
        :initial-schema-name="wb.browserContext?.schemaName"
        :initial-table="wb.browserContext?.objectKind === 'table' ? wb.browserContext.objectName : undefined"
        :initial-action="dataDictionaryInitialAction"
      />
    </el-dialog>
    <ErModeling
      v-model:visible="toolErModelingVisible"
      :connection-id="toolContextNode?.connId || selectedConn"
      :database="toolContextDatabase"
      :schema-name="toolContextSchemaName"
      :db-type="toolContextDbType"
      :tables="erModelingTables"
      @send-sql="handleErForwardSqlToEditor"
    />
    <el-dialog v-model="toolDataGeneratorVisible" width="900px" top="5vh" destroy-on-close :fullscreen="toolFullscreen.dataGenerator" class="tool-form-dialog">
      <template #header><DialogFullscreenHeader v-model:fullscreen="toolFullscreen.dataGenerator" :title="translateOr('dataToolsShared.hostTitles.dataGenerator', '数据生成器')" /></template>
      <DataGenerator
        :initial-data-source-id="wb.browserContext?.connectionId"
        :initial-database="wb.browserContext?.database"
        :initial-schema-name="wb.browserContext?.schemaName"
        :initial-table="wb.browserContext?.objectKind === 'table' ? wb.browserContext.objectName : undefined"
        :initial-action="dataGeneratorInitialAction"
      />
    </el-dialog>
    <el-dialog v-model="ddlExportVisible" title="导出 Schema DDL" width="420px" class="tool-form-dialog">      <el-form label-width="120px" size="default">
        <el-form-item label="数据库">
          <span>{{ ddlExportNode?.name }}</span>
        </el-form-item>
        <el-form-item label="包含索引">
          <el-switch v-model="ddlExportOptions.includeIndexes" />
        </el-form-item>
        <el-form-item label="包含外键">
          <el-switch v-model="ddlExportOptions.includeForeignKeys" />
        </el-form-item>
        <el-form-item label="包含视图">
          <el-switch v-model="ddlExportOptions.includeViews" />
        </el-form-item>
        <el-form-item label="包含存储过程/触发器">
          <el-switch v-model="ddlExportOptions.includeProcedures" />
        </el-form-item>
      </el-form>
      <template #footer>
        <el-button @click="ddlExportVisible = false">取消</el-button>
        <el-button type="primary" :loading="ddlExportLoading" @click="executeDdlExport">导出 SQL 文件</el-button>
      </template>
    </el-dialog>
    <el-dialog v-model="batchExecVisible" title="批量执行 SQL 文件" width="680px" :close-on-click-modal="!batchExecRunning" class="tool-form-dialog">
      <div style="margin-bottom:12px;display:flex;align-items:center;gap:16px">
        <span>共 {{ batchExecStatements.length }} 条语句</span>
        <el-checkbox v-model="batchExecStopOnError" :disabled="batchExecRunning">遇错停止</el-checkbox>
        <el-progress v-if="batchExecRunning || batchExecResults.length" style="flex:1"
          :percentage="Math.round(batchExecIndex / batchExecStatements.length * 100)"
          :status="batchExecResults.some(r=>!r.ok) ? 'exception' : batchExecRunning ? undefined : 'success'" />
      </div>
      <el-scrollbar max-height="360px">
        <div v-for="(r, i) in batchExecResults" :key="i" style="padding:4px 0;border-bottom:1px solid var(--border-color);font-size:12px">
          <el-tag :type="r.ok ? 'success' : 'danger'" size="small" style="margin-right:6px">{{ r.ok ? '成功' : '失败' }}</el-tag>
          <span style="color:var(--text-muted)">{{ r.time }}ms</span>
          <span v-if="!r.ok" style="color:var(--danger);margin-left:8px">{{ r.msg }}</span>
          <pre style="margin:2px 0 0;white-space:pre-wrap;word-break:break-all;color:var(--text-secondary)">{{ r.sql.length > 120 ? r.sql.slice(0,120)+'…' : r.sql }}</pre>
        </div>
        <div v-if="!batchExecResults.length && !batchExecRunning" style="color:var(--text-muted);padding:8px 0">点击「开始执行」运行所有语句</div>
      </el-scrollbar>
      <template #footer>
        <span style="margin-right:auto;font-size:12px;color:var(--text-muted)">
          {{ batchExecResults.filter(r=>r.ok).length }} 成功 / {{ batchExecResults.filter(r=>!r.ok).length }} 失败
        </span>
        <el-button v-if="batchExecRunning" type="danger" @click="onBatchExecAbort">中断</el-button>
        <el-button v-else type="primary" :disabled="!batchExecStatements.length" @click="runBatchExec">开始执行</el-button>
        <el-button @click="batchExecVisible=false" :disabled="batchExecRunning">关闭</el-button>
      </template>
    </el-dialog>

    <!-- AI SQL 修复抽屉 -->
    <el-drawer
      v-model="aiFixDialogVisible"
      title="AI SQL 修复"
      direction="rtl"
      size="760px"
      append-to-body
      destroy-on-close
      :close-on-click-modal="true"
      class="ai-fix-dialog"
    >
      <el-alert
        v-if="aiFixErrorMessage"
        :title="aiFixErrorMessage"
        type="error"
        :closable="false"
        show-icon
        class="ai-fix-reason"
      />
      <div v-if="aiFixResult" class="ai-fix-body">
        <el-alert
          v-if="aiFixResult.reason"
          :title="aiFixResult.reason"
          type="info"
          :closable="false"
          show-icon
          class="ai-fix-reason"
        />
        <div class="ai-fix-diff">
          <div class="ai-fix-section">
            <div class="ai-fix-label">原始 SQL（执行报错）</div>
            <div class="ai-fix-editor">
              <pre class="ai-fix-code">{{ aiFixResult.originalSql || '未获取到原始 SQL' }}</pre>
            </div>
          </div>
          <div class="ai-fix-arrow">➜</div>
          <div class="ai-fix-section">
            <div class="ai-fix-label">AI 修复后</div>
            <div class="ai-fix-editor">
              <pre class="ai-fix-code">{{ aiFixResult.fixedSql || 'AI 未返回可用的修复 SQL' }}</pre>
            </div>
          </div>
        </div>
      </div>
      <div v-else-if="aiFixLoading" class="ai-fix-loading">
        <el-icon class="is-loading" :size="32"><Loading /></el-icon>
        <span>AI 正在分析错误并修复 SQL...</span>
      </div>
      <el-alert
        v-else-if="aiFixRequestError"
        :title="aiFixRequestError"
        type="warning"
        :closable="false"
        show-icon
        class="ai-fix-reason"
      />
      <template #footer>
        <div class="ai-fix-footer">
          <el-button @click="aiFixDialogVisible = false">关闭</el-button>
          <el-button type="primary" :disabled="!aiFixResult?.fixedSql" @click="applyAiFix">
            <el-icon><DocumentChecked /></el-icon>
            应用修复到编辑器
          </el-button>
        </div>
      </template>
    </el-drawer>

    <!-- AI SQL 优化对话框 -->
    <el-dialog
      v-model="aiOptimizeDialogVisible"
      title="⚡ AI SQL 优化"
      width="760px"
      top="8vh"
      destroy-on-close
      :close-on-click-modal="false"
      class="ai-optimize-dialog"
    >
      <div v-if="aiOptimizeResult" class="ai-optimize-body">
        <div v-if="aiOptimizeResult.explanation" class="ai-optimize-reason">
          <div class="ai-optimize-label">优化说明</div>
          <div class="ai-optimize-reason-content" v-html="aiOptimizeExplanationHtml" />
        </div>
        <div class="ai-optimize-diff">
          <div class="ai-optimize-section">
            <div class="ai-optimize-label ai-optimize-label-with-actions">
              <span>原始 SQL</span>
              <el-button text size="small" :disabled="!aiOptimizeResult.originalSql" @click="copyOptimizeSql(aiOptimizeResult.originalSql, '原始 SQL')">
                <el-icon><CopyDocument /></el-icon>
                复制
              </el-button>
            </div>
            <div class="ai-optimize-editor">
              <MonacoSqlEditor
                v-if="aiOptimizeResult.originalSql"
                :model-value="aiOptimizeResult.originalSql"
                :read-only="true"
                :font-size="ui.fontSize"
                :tab-size="ui.editorTabSize"
              />
              <div v-else class="ai-empty-hint">未获取到原始 SQL</div>
            </div>
          </div>
          <div class="ai-optimize-arrow">➜</div>
          <div class="ai-optimize-section">
            <div class="ai-optimize-label ai-optimize-label-with-actions">
              <span>AI 优化后</span>
              <el-button text size="small" :disabled="!aiOptimizeResult.optimizedSql" @click="copyOptimizeSql(aiOptimizeResult.optimizedSql, '优化后 SQL')">
                <el-icon><CopyDocument /></el-icon>
                复制
              </el-button>
            </div>
            <div class="ai-optimize-editor">
              <MonacoSqlEditor
                v-if="aiOptimizeResult.optimizedSql"
                :model-value="aiOptimizeResult.optimizedSql"
                :read-only="true"
                :font-size="ui.fontSize"
                :tab-size="ui.editorTabSize"
              />
              <div v-else class="ai-empty-hint">AI 未能给出优化建议</div>
            </div>
          </div>
        </div>
        <div v-if="aiOptimizeResult.indexSuggestions" class="ai-optimize-index">
          <div class="ai-optimize-label">💡 索引建议</div>
          <pre class="ai-optimize-index-code">{{ aiOptimizeResult.indexSuggestions }}</pre>
        </div>
      </div>
      <div v-else-if="aiOptimizeLoading" class="ai-optimize-loading">
        <el-icon class="is-loading" :size="32"><Loading /></el-icon>
        <span>AI 正在分析执行计划并优化 SQL...</span>
      </div>
      <template #footer>
        <div class="ai-optimize-footer">
          <el-button @click="aiOptimizeDialogVisible = false">关闭</el-button>
          <el-button :disabled="!aiOptimizeResult?.optimizedSql" @click="openOptimizedSqlInNewWindow">
            <el-icon><Plus /></el-icon>
            在新 SQL 窗口打开
          </el-button>
          <el-button type="primary" :disabled="!aiOptimizeResult?.optimizedSql" @click="applyOptimize">
            <el-icon><DocumentChecked /></el-icon>
            应用优化到当前 SQL 窗口
          </el-button>
        </div>
      </template>
    </el-dialog>

    <!-- AI 设计表对话框 -->
    <el-dialog
      v-model="aiDesignDialogVisible"
      title="AI 设计表"
      width="680px"
      top="8vh"
      destroy-on-close
      :close-on-click-modal="false"
      class="ai-design-dialog"
    >
      <div class="ai-design-body">
        <div v-if="!aiDesignResult && !aiDesignLoading" class="ai-design-input">
          <el-input
            v-model="aiDesignPrompt"
            type="textarea"
            :rows="4"
            placeholder="描述你的表结构需求，例如：设计一个电商订单表，包含订单编号、用户ID、商品信息、金额、状态、创建时间，要考虑索引"
          />
          <div class="ai-design-actions">
            <el-button type="primary" :disabled="!aiDesignPrompt.trim()" @click="handleDesignTable">
              <DIcon name="ai_robot" :size="14" />
              <span style="margin-left:4px">AI 生成表结构</span>
            </el-button>
          </div>
        </div>
        <div v-else-if="aiDesignLoading" class="ai-design-loading">
          <el-icon class="is-loading" :size="32"><Loading /></el-icon>
          <span>AI 正在设计表结构...</span>
        </div>
        <div v-else-if="aiDesignResult" class="ai-design-result">
          <div v-if="aiDesignResult.explanation" class="ai-design-explanation">
            <div class="ai-design-explanation-title">AI 说明</div>
            <div class="ai-design-explanation-text">{{ aiDesignResult.explanation }}</div>
          </div>
          <div class="ai-design-ddl">
            <div class="ai-design-label">生成的 DDL</div>
            <pre class="ai-design-code">{{ aiDesignResult.ddl }}</pre>
          </div>
        </div>
      </div>
      <template #footer>
        <div class="ai-design-footer">
          <el-button @click="aiDesignDialogVisible = false">关闭</el-button>
          <el-button v-if="aiDesignResult" @click="aiDesignResult = null">重新设计</el-button>
          <el-button v-if="aiDesignResult" type="primary" :disabled="!aiDesignResult?.ddl" @click="applyDesign">
            <el-icon><DocumentChecked /></el-icon>
            插入到编辑器
          </el-button>
        </div>
      </template>
    </el-dialog>

    <!-- Kafka Create Topic Dialog -->
    <KafkaCreateTopicDialog
      v-model="kafkaCreateTopicDialogVisible"
      :data-source-id="kafkaCreateTopicConnId"
      @success="refreshKafkaTopicsAfterCreate"
    />
  </div>
</template>

<script setup lang="ts">
import { translateOr } from '../utils/i18nText'
import { computed, createVNode, nextTick, onBeforeUnmount, onMounted, provide, ref, render, watch, h } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { renderSafeMarkdown } from '../utils/safeMarkdown'
import * as monaco from 'monaco-editor'
import { format as formatSqlText, type FormatOptionsWithLanguage } from 'sql-formatter'
import {
  ArrowDown,
  ArrowUp,
  CircleCloseFilled,
  Clock,
  Collection,
  Connection,
  CopyDocument,
  Delete,
  Document,
  DocumentChecked,
  Edit,
  EditPen,
  Grid,
  Plus,
  Refresh,
  Search,
  SetUp,
  View,
  WarningFilled
} from '@element-plus/icons-vue'
import DIcon from '../components/DIcon.vue'
import DbIcon from '../components/DbIcon.vue'
import { resolveDatabaseIconKey } from '../catalog/databasePresentation'
import { ElMessage, ElMessageBox, ElCheckbox } from 'element-plus'
import type { ElTree } from 'element-plus'
import type {
  ResultDatabaseFilter,
  ResultDatabaseSort,
  ResultQueryMode,
  SqlHintSchema,
  WorkbenchBrowserResult
} from '../types/workbench'
import { smartFormatSql } from '../utils/sqlFormatter'
import { useAiSession, type ChatMessage } from '../composables/useAiSession'
import { useAiAgentRun } from '../composables/useAiAgentRun'
import { errorCodeText } from '../lib/ai/aiToolPresentation'
import type { AiAgentArtifactSnapshot } from '../lib/ai/aiAgentTypes'
import type { AgentRunState } from '../lib/ai/aiEvents'
import type { AiAnswerMode, AiChatAction, AiChatSubmitIntent } from '../lib/ai/aiChatComposer'
import { resolveActionRouteInput } from '../lib/ai/aiChatComposer'
import { routeAiIntent, type AiIntentRoute } from '../lib/ai/aiIntentRouter'
import {
  AI_RESPONSE_VERSION,
  extractSqlFencesFromNarrative,
  type AiObjectListItem,
  type AiResponseBlock,
  type AiResponseDocument,
  type AiResponseScope,
  type AiSqlBlock
} from '../lib/ai/aiResponse'
import AiUnifiedPanel from '../components/workbench/AiUnifiedPanel.vue'
import SavedQueriesPanel from '../components/workbench/SavedQueriesPanel.vue'
import SqlFilePreviewDialog from '../components/workbench/SqlFilePreviewDialog.vue'
import TabSwitcherPopover from '../components/workbench/TabSwitcherPopover.vue'
import OutputPanel from '../components/workbench/OutputPanel.vue'
import CellValueViewer from '../components/workbench/CellValueViewer.vue'
import ImportWizard from '../components/workbench/ImportWizard.vue'
import DataSyncDialog from '../components/workbench/DataSyncDialog.vue'
import DataCompareDialog from '../components/workbench/DataCompareDialog.vue'
import DataTransferDialog from '../components/workbench/DataTransferDialog.vue'
import ErDiagram from '../components/workbench/ErDiagram.vue'
import SnippetInsertDialog from '../components/workbench/SnippetInsertDialog.vue'
import SnippetCreateDialog from '../components/workbench/SnippetCreateDialog.vue'
import RoutineExecutionDialog from '../components/workbench/RoutineExecutionDialog.vue'
import {
  cancelSqlExecution,
  countResultRows,
  executeSelect,
  executeSql,
  queryResultPage,
  type ResultQueryParams,
  type SqlResult
} from '../api/sql'
import { executeSelectWithFallback } from '../utils/workbench/readOnlyFallback'
import {
  cancelRunToken, createRunToken, isAbortError, isStaleResult, isTimedOutResult,
  type SqlRunToken
} from '../utils/workbench/sqlExecution'
import { formatTotalLabel, isTotalKnown, resolvePageTotal, type TotalLabelState } from '../utils/workbench/resultTotal'
import { resolveResultEditCapability } from '../utils/workbench/resultEditability'
import {
  buildBatchResultSets as buildBatchSets,
  canUseServerPagedQuery,
  findFirstFailedBatchItem,
  normalizeSqlRows
} from '../utils/workbench/batchResults'
import {
  extractEditableSelectSchemaName as extractEditableSchemaName,
  extractEditableSelectTableName as extractEditableTableName,
  isEditableSelect as isEditableSelectSql
} from '../utils/workbench/editableSelect'
import { useResultTotalCount } from '../composables/useResultTotalCount'
import { useGlobalShortcut } from '../composables/useGlobalShortcut'
import { getViews, getTriggers, getDbObjects, getTableDetail, getTables, exportDatabaseDdl, getSchemaHint, createDatabase, renameObject, evictMetadataCache, getSchemaContextForSql, getPackageMembers, getTriggerTable, getDatabaseVersion } from '../api/metadata'
import { getMySqlPartitions } from '../api/mysqlPartitions'
import {
  mongoExecute, redisExecute,
  type NoSqlResult
} from '../api/nosql'
import {
  isMongoDbType, isNoSqlDbType, isRedisDbType, loadMongoConnectionNode, loadMongoDatabaseNode, loadMongoChildNode,
  loadRedisConnectionNode, loadRedisDatabaseNode, loadRedisChildNode,
  REDIS_TYPE_FOLDERS, REDIS_SCAN_BATCH
} from '../composables/useWorkbenchNoSqlTree'
import { redisScanKeys } from '../api/nosql'
import type { SchemaHint } from '../api/metadata'
import { useDataSourceStore } from '../stores/datasource'
import { useUiStore } from '../stores/ui'
import { useWorkbenchStore } from '../stores/workbench'
import { useSessionStore } from '../stores/session'
import { useTabStore, type FinishResultRunPatch, type RedisToolKind } from '../stores/tabs'
import { useConnectionsStore } from '../stores/connections'
import { useDatabaseCapabilitiesStore } from '../stores/databaseCapabilities'
import { useShortcutStore, type KeyBinding } from '../stores/shortcuts'
import { getOrCreateModel, disposeModel, disposeAllModels } from '../utils/sqlModelManager'
import { quoteId, generateUpdateSqlsFromChanges, generateInsertSql, generateDeleteSql, clearPrimaryKeyValues, injectVirtualPk } from '../utils/dmlGenerator'
import type { CellChange, RowData } from '../utils/dmlGenerator'
import { generateDropTableSql } from '../utils/ddlGenerator'
import { qualifiedNameParts, needsSchemaSelector, getSchemaStrategy } from '../utils/dbSchemaStrategy'
import { scopeNodeToExecutionContext } from '../utils/aiContextScope'
import { generateSql, generateSqlStream, explainSqlStream, fixSql, optimizeSql, designTable, executeWithSnapshot, rewriteSql, riskCheckSql, generateNextQuery } from '../api/ai'
import type { AiFixResult, OptimizeSqlResult, DesignTableResult } from '../api/ai'
import { listSavedQueries, createSavedQuery, updateSavedQuery, deleteSavedQuery } from '../api/saved-queries'
import {
  persistLocalSqlRoots,
  readLocalSqlForOpen,
  readLocalSqlPreview,
  restoreLocalSqlRoots,
  scanLocalSqlRoot,
  selectLocalSqlDirectory,
  writeLocalSqlFile,
  type LocalSqlEntry,
  type LocalSqlRoot,
} from '../utils/localSqlFiles'
import {
  formatDdlFileSize,
  formatSqlLiteral,
  isMockInsertRequest,
  normalizeSavedQueryName,
  mapApiToLocal,
  parseSchemaHintColumn,
  sampleSqlValue,
  normalizeAiSqlText,
  extractSqlFromAiText,
  extractExplanationFromAiText,
  buildIoTdbPath,
  buildSelect,
  freezeWorkbenchResultContext,
  getWorkbenchResultContext,
  quoteIdentifier,
  qualifyObjectName,
  filterSavedQueries,
  isIoTdbType,
  isWorkbenchResultReadOnlyDbType,
  normalizeWorkbenchDbType,
} from '../utils/workbenchHelpers'
import type { SavedQuery } from '../utils/workbenchHelpers'
// 对象树纯函数（无响应式依赖，判定只看传入节点）已抽到 composables/useWorkbenchTree.ts
import {
  isTreeLeaf,
  filterTreeNode,
  treeIcon,
  treeIconClass,
} from '../composables/useWorkbenchTree'
import { useWorkbenchExecution } from '../composables/useWorkbenchExecution'
import { useTableFolderRetry } from '../composables/useTableFolderRetry'
import { useMetadataSearch, type MetadataSearchSource } from '../composables/useMetadataSearch'
import { useWorkbenchContextMenu } from '../composables/useWorkbenchContextMenu'
import type { CtxCellPayload } from '../composables/useWorkbenchContextMenu'
import { useResultExport } from '../utils/resultExport'
import { formatResultGridClipboard, formatResultGridHeaders } from '../features/export/resultGridAdapter'
import { listInstalledPluginTools } from '../api/plugins'
import { normalizePluginTool } from '../composables/useToolLauncher'
import { TOOL_CATALOG } from '../tool-center/catalog'
import { requestToolLaunch } from '../tool-center/events'
import { requestConnectionCenter, type ConnectionCenterMode } from '../utils/connectionCenterEvents'
import { toolsForWorkbenchNode } from '../tool-center/workbench-context'
import type { ToolItem } from '../tool-center/types'
import DataTab from '../components/workbench/tabs/DataTab.vue'
import MetaTab from '../components/workbench/tabs/MetaTab.vue'
import DdlTab from '../components/workbench/tabs/DdlTab.vue'
import DesignerTab from '../components/workbench/tabs/DesignerTab.vue'
import RedisKeyTab from '../components/workbench/tabs/RedisKeyTab.vue'
import RedisToolTab from '../components/workbench/tabs/RedisToolTab.vue'
import KafkaClusterTab from '../modules/kafka/KafkaClusterTab.vue'
import KafkaTopicTab from '../modules/kafka/KafkaTopicTab.vue'
import KafkaConsumerGroupTab from '../modules/kafka/KafkaConsumerGroupTab.vue'
import VectorBrowserTab from '../modules/vector/VectorBrowserTab.vue'
import { isVectorDbType, loadVectorConnectionNode } from '../composables/useWorkbenchVectorTree'
import { formatDimensionBadge } from '../modules/vector/requestTemplates'
import { buildMySqlPartitionSelectSql } from '../utils/workbench/mysqlPartitionQuery'
import type { MySqlPartition } from '../types/mysqlPartition'
import {
  isKafkaDbType,
  loadKafkaChildNode,
  loadKafkaConnectionNode
} from '../modules/kafka/useKafkaTree'
import { kafkaDeleteTopic, kafkaSendMessage } from '../modules/kafka/api'
import KafkaCreateTopicDialog from '../components/workbench/KafkaCreateTopicDialog.vue'
import MonacoSqlEditor from '../components/editor/MonacoSqlEditor.vue'
import { analyzeBatch, confirmDangerousSql } from '../utils/sqlAnalysis'
import { isReadOnlySql } from '../composables/useAiQueryPipeline'
import { splitSqlScriptTexts } from '../utils/workbench/sqlScriptSplitter'
import {
  currentSqlStatementCacheForText,
  resolveCurrentSqlStatement,
  type CurrentSqlStatementCache,
} from '../utils/workbench/currentSqlStatement'
import { resolveSqlForRun } from '../utils/workbench/queryTab'
import { registerSqlCompletion as registerSqlCompletionProvider } from '../utils/workbench/sqlCompletion'
import { applySqlHighlighting } from '../utils/workbench/sqlTokenizer'
import {
  EDITOR_FONT_FAMILY,
  registerSqlEditorThemes,
  sqlThemeName
} from '../utils/workbench/sqlEditorTheme'
import { createColumnResolver, clearColumnCache, type SqlColumnResolver } from '../utils/workbench/sqlColumnCache'
import { createSqlRoutineResolver, type SqlRoutineResolver } from '../utils/workbench/sqlRoutineCompletion'
import { validateSql, toMonacoMarkers, dialectForDbType, SQL_SYNTAX_MARKER_OWNER } from '../utils/workbench/sqlValidator'
import { didExecutionChangeMetadata } from '../utils/metadataRefresh'
import ServerMonitor from '../components/tools/ServerMonitor.vue'
import BackupRestore from '../components/tools/BackupRestore.vue'
import DataDictionary from '../components/tools/DataDictionary.vue'
import ErModeling from '../components/tools/ErModeling.vue'
import DataGenerator from '../components/tools/DataGenerator.vue'
import DialogFullscreenHeader from '../components/tools/DialogFullscreenHeader.vue'
import AiPromptBar from '../components/ai/AiPromptBar.vue'
import AiQuickResponseCard from '../components/ai/AiQuickResponseCard.vue'
import AiMiniToolbar from '../components/ai/AiMiniToolbar.vue'
import type { BatchRisk } from '../utils/sqlAnalysis'
import { sqlLanguageForDbType } from '../utils/sqlLanguageHelper'
import { getVirtualKey, saveVirtualKey } from '../composables/useVirtualKeySettings'
import { inlineCompletionEnabled, registerAiInlineCompletionProvider, setInlineCompletionEnabled } from '../composables/useAiInlineCompletion'
import { buildAiContextSnapshot, type AiContextSnapshot } from '../types/ai-context'
import { resultAiResponseText } from '../utils/resultAiRequest'
import {
  folderToObjectKind,
  isDbObjectActionSupported,
  isDbObjectFolderSupported,
  normalizeDbTypeName,
  supportsMySqlPartitions,
  type DbObjectFolderKind,
  type DbObjectKind,
} from '../utils/dbObjectCapabilities'
import type { DbObjectInfo } from '../types/databaseObject'
import { resolveEnvironment } from '../utils/environmentInference'
import {
  buildPackageNodes,
  buildRoutineNodes,
  loadPackageMemberNodes,
  type RoutineNavNode,
} from '../utils/workbench/routineObjectTree'

type NodeKind = 'conn' | 'database' | 'schema' | 'folder' | 'table' | 'meta' | 'dbObject' | 'loadMore' | 'key' | 'packageGroup'

type SchemaMetaKey = 'columns' | 'indexes' | 'foreign keys' | 'partitions'
type ObjectKind = DbObjectKind | 'key' | 'kafkaCluster' | 'kafkaTopic' | 'kafkaConsumerGroup' | 'vectorCollection'
type FolderKind = DbObjectFolderKind | 'kafka'

export interface NavNode {
  id: string
  name: string
  nodeKind: NodeKind
  connId: number
  dbType?: string
  tableKey?: string
  dbName?: string
  schemaName?: string
  metaKey?: SchemaMetaKey
  parentTableKey?: string
  parentDbName?: string
  /** MySQL 分区树节点：子分区查询时仍使用所属父分区名 */
  partitionName?: string
  subpartitionName?: string
  parentPartitionName?: string
  objectKind?: ObjectKind
  /** 强类型对象元数据（程序过程 / 函数 / 程序包节点携带） */
  objectInfo?: DbObjectInfo
  /** 所属 Package 名（包规范 / 包体 / 分组节点） */
  packageName?: string
  /** Oracle Package 成员重载身份 */
  subprogramId?: number
  overload?: string
  folderKind?: FolderKind
  kafkaKind?: 'cluster' | 'topics' | 'consumerGroups'
  queryId?: string
  querySql?: string
  queryUpdatedAt?: number
  children?: NavNode[]
  isLeaf?: boolean
  // Batched table loading
  allTables?: string[]
  tableBatchSize?: number
  // Redis cursor for pagination
  redisCursor?: number
  redisLoadedKeys?: string[]
  // 向量 collection 节点的维度（null = 未知，不显示徽标）
  vectorDimension?: number | null
}

type WorkbenchConn = {
  id: number
  name: string
  dbType: string
  host: string
  status?: 'online' | 'warning' | 'offline' | 'unknown'
  environment?: 'TEST' | 'SIT' | 'DEV' | 'UAT' | 'STAGING' | 'PROD'
}

const savedQueriesCache = ref<SavedQuery[]>([])
const localSqlRoots = ref<LocalSqlRoot[]>([])
const sqlFilePreview = ref<{
  visible: boolean
  title: string
  content: string
  source?: string
  size?: number
  mtimeMs?: number
  truncated?: boolean
  loading: boolean
  error?: string
  target?: { kind: 'saved'; query: SavedQuery } | { kind: 'local'; root: LocalSqlRoot; entry: LocalSqlEntry }
}>({ visible: false, title: '', content: '', loading: false })

async function restoreLocalSqlDirectories() {
  localSqlRoots.value = await restoreLocalSqlRoots()
}

async function addLocalSqlRoot() {
  const selected = await selectLocalSqlDirectory()
  if (!selected.success) {
    ElMessage.warning(selected.error || translateOr('workbench.sqlFilesUnsupported', '本地目录仅在桌面版中可用'))
    return
  }
  if (selected.canceled || !selected.rootPath) return
  const existing = localSqlRoots.value.find(root => root.rootPath === selected.rootPath)
  if (existing) {
    await refreshLocalSqlRoot(existing)
    return
  }
  const root: LocalSqlRoot = {
    rootPath: selected.rootPath,
    name: selected.name || selected.rootPath,
    entries: [],
  }
  localSqlRoots.value.push(root)
  persistLocalSqlRoots(localSqlRoots.value)
  await refreshLocalSqlRoot(root)
}

async function refreshLocalSqlRoot(root: LocalSqlRoot) {
  const index = localSqlRoots.value.findIndex(item => item.rootPath === root.rootPath)
  if (index < 0) return
  localSqlRoots.value[index] = { ...localSqlRoots.value[index], loading: true, error: undefined }
  const scanned = await scanLocalSqlRoot(root.rootPath, root.name)
  localSqlRoots.value[index] = { ...scanned, loading: false }
  persistLocalSqlRoots(localSqlRoots.value)
}

async function refreshAllSqlFiles() {
  await Promise.all([
    fetchSavedQueries(),
    ...localSqlRoots.value.map(root => refreshLocalSqlRoot(root)),
  ])
}

function removeLocalSqlRoot(root: LocalSqlRoot) {
  localSqlRoots.value = localSqlRoots.value.filter(item => item.rootPath !== root.rootPath)
  persistLocalSqlRoots(localSqlRoots.value)
}

function previewSavedQuery(query: SavedQuery) {
  const connectionName = connections.value.find(connection => connection.id === query.connectionId)?.name
  sqlFilePreview.value = {
    visible: true,
    title: query.name,
    content: query.sql,
    source: [connectionName, query.database, query.schemaName].filter(Boolean).join(' / '),
    loading: false,
    target: { kind: 'saved', query },
  }
}

async function previewLocalSqlFile(root: LocalSqlRoot, entry: LocalSqlEntry) {
  sqlFilePreview.value = {
    visible: true,
    title: entry.name,
    content: '',
    source: localSqlFullPath(root.rootPath, entry.relativePath),
    size: entry.size,
    mtimeMs: entry.mtimeMs,
    loading: true,
    target: { kind: 'local', root, entry },
  }
  const result = await readLocalSqlPreview(root.rootPath, entry.relativePath)
  if (!sqlFilePreview.value.visible || sqlFilePreview.value.target?.kind !== 'local' ||
      sqlFilePreview.value.target.root.rootPath !== root.rootPath ||
      sqlFilePreview.value.target.entry.relativePath !== entry.relativePath) return
  sqlFilePreview.value = {
    ...sqlFilePreview.value,
    content: result.content || '',
    size: result.size ?? entry.size,
    mtimeMs: result.mtimeMs ?? entry.mtimeMs,
    truncated: result.truncated,
    loading: false,
    error: result.success ? undefined : (result.error || 'Failed to read SQL file'),
  }
}

function openPreviewInEditor() {
  const target = sqlFilePreview.value.target
  if (!target) return
  sqlFilePreview.value.visible = false
  if (target.kind === 'saved') openSavedQueryFromPanel(target.query)
  else void openLocalSqlFile(target.root, target.entry)
}

async function openLocalSqlFile(root: LocalSqlRoot, entry: LocalSqlEntry) {
  if (entry.kind !== 'file') return
  const existingTab = tabStore.tabs.find(tab =>
    tab.localSqlRootPath === root.rootPath && tab.localSqlRelativePath === entry.relativePath
  )
  if (existingTab) {
    tabStore.switchTab(existingTab.id)
    syncEditorToActiveTab()
    return
  }

  const result = await readLocalSqlForOpen(root.rootPath, entry.relativePath)
  if (!result.success) {
    ElMessage.error(`${translateOr('workbench.sqlFilesOpenFailed', '打开本地 SQL 文件失败')}：${result.error || ''}`)
    return
  }
  if (result.truncated) {
    ElMessage.error(translateOr('workbench.sqlFilesTooLarge', '文件超过 64 MiB，无法在 SQL 窗口中完整打开'))
    return
  }
  const current = tabStore.activeTab
  const tab = tabStore.createTab({
    mode: 'query',
    title: localSqlTabTitle(entry),
    sql: result.content || '',
    connectionId: current?.connectionId ?? null,
    database: current?.database || '',
    schemaName: current?.schemaName,
    localSqlRootPath: root.rootPath,
    localSqlRelativePath: entry.relativePath,
  })
  tabStore.markTabSaved(tab.id)
  syncEditorToActiveTab()
}

function localSqlTabTitle(entry: LocalSqlEntry): string {
  let duplicateCount = 0
  const count = (entries: LocalSqlEntry[]) => {
    for (const item of entries) {
      if (item.kind === 'file' && item.name === entry.name) duplicateCount += 1
      if (item.kind === 'directory') count(item.children || [])
    }
  }
  localSqlRoots.value.forEach(root => count(root.entries))
  if (duplicateCount < 2) return entry.name
  const segments = entry.relativePath.split('/')
  return segments.length > 1 ? `${segments[segments.length - 2]}/${entry.name}` : entry.name
}

function localSqlFullPath(rootPath: string, relativePath: string): string {
  const separator = rootPath.includes('\\') ? '\\' : '/'
  return `${rootPath.replace(/[\\/]+$/, '')}${separator}${relativePath.replace(/[\\/]+/g, separator)}`
}

async function fetchSavedQueries() {
  try {
    const res = await listSavedQueries()
    const items = (res as any)?.data || res
    if (Array.isArray(items)) {
      savedQueriesCache.value = items.map(mapApiToLocal)
    }
  } catch { /* 静默 */ }
}

function savedQueriesFor(connectionId: number, database: string, schemaName?: string): SavedQuery[] {
  return filterSavedQueries(savedQueriesCache.value, connectionId, database, schemaName)
}

function buildSavedQueryNodes(connId: number, dbName: string, schemaName?: string, dbType?: string): NavNode[] {
  const idPrefix = schemaName ? `${connId}-${dbName}-${schemaName}` : `${connId}-${dbName}`
  return savedQueriesFor(connId, dbName, schemaName).map(q => ({
    id: `query-${idPrefix}-${q.id}`,
    name: q.name,
    nodeKind: 'dbObject' as const,
    connId,
    dbType,
    objectKind: 'query' as const,
    dbName,
    schemaName,
    queryId: String(q.id),
    querySql: q.sql,
    queryUpdatedAt: q.updatedAt,
    isLeaf: true,
  }))
}

const META_LABEL: Record<string, string> = {
  columns: '列',
  indexes: '索引',
  'foreign keys': '外键',
  partitions: '分区'
}

const route = useRoute()
const router = useRouter()
const connStore = useConnectionsStore()
const ui = useUiStore()
const wb = useWorkbenchStore()
// @ts-ignore - session may be used in template
const session = useSessionStore()
const tabStore = useTabStore()
const databaseCapabilities = useDatabaseCapabilitiesStore()
const shortcutStore = useShortcutStore()
const sqlEditorHost = ref<HTMLElement>()
let sqlEditor: monaco.editor.IStandaloneCodeEditor | null = null
const editorSqlForAi = ref('')
let sqlCompletionDisposable: monaco.IDisposable | null = null
let aiInlineCompletionDisposable: monaco.IDisposable | null = null
// Below this table count, eagerly load full columns so AI schema context stays
// complete. Above it, columns are lazy-loaded per table for completion only
// (avoids整库列拉取 on first entry to large libraries).
const AI_EAGER_COLUMN_TABLE_LIMIT = 30
const sqlEditorIsEmpty = ref(false)
let sqlEditorSlashHintModelDisposable: monaco.IDisposable | null = null
let aiMiniToolbarWidget: monaco.editor.IContentWidget | null = null
let aiMiniToolbarNode: HTMLElement | null = null
let aiMiniToolbarSelection: monaco.Selection | null = null
const monacoDisposables = new Map<string, monaco.IDisposable>()
// monacoDisposables 里由 registerMonacoShortcuts() 拥有的那部分 key。
// 改键时只回收这些，避免连带 dispose 'ai.slashSuggest' / 'ai.miniToolbarSelection'。
const shortcutActionDisposableIds = new Set<string>()
// monaco.editor.registerCommand 是全局注册（不属于某个 editor 实例），单独存放
const aiCommandDisposables: monaco.IDisposable[] = []

// 自定义主题名。注册失败时 sqlThemeName 会退回 'vs' / 'vs-dark'，
// 详见 utils/workbench/sqlEditorTheme.ts
function monacoTheme(): string {
  registerSqlEditorThemes()
  return sqlThemeName(ui.theme === 'light' ? 'light' : 'dark')
}

function refreshSqlEditorSlashHint() {
  if (!sqlEditor) {
    sqlEditorIsEmpty.value = false
    return
  }
  const model = sqlEditor.getModel()
  sqlEditorIsEmpty.value = !model || model.getValue().trim().length === 0
}

// ============ SQL 语法检测（MySQL 系 / PostgreSQL 系，dt-sql-parser 懒加载）============
let sqlSyntaxCheckTimer: ReturnType<typeof setTimeout> | null = null

/** Clears our syntax markers from a model (leaves markers from other owners). */
function clearSqlSyntaxMarkers(model: monaco.editor.ITextModel | null) {
  if (model) monaco.editor.setModelMarkers(model, SQL_SYNTAX_MARKER_OWNER, [])
}

/**
 * Validates the active editor's SQL and paints markers. No-ops (and clears) when
 * the feature is off or the dialect is unsupported, so no parser is loaded for
 * Oracle/SQL Server/NoSQL etc. Async + stale-guarded by model identity + version
 * so debounced runs never paint markers onto a since-changed or swapped model.
 */
async function runSqlSyntaxCheck() {
  if (!sqlEditor) return
  const model = sqlEditor.getModel()
  if (!model) return
  const dbType = activeConnObj.value?.dbType
  if (!ui.sqlSyntaxCheck || !dialectForDbType(dbType)) {
    clearSqlSyntaxMarkers(model)
    return
  }
  const versionAtStart = model.getVersionId()
  const sql = model.getValue()
  try {
    const errors = await validateSql(sql, dbType)
    // Discard if the model was swapped (tab switch) or edited during parse load.
    if (sqlEditor?.getModel() !== model || model.getVersionId() !== versionAtStart) return
    monaco.editor.setModelMarkers(model, SQL_SYNTAX_MARKER_OWNER, toMonacoMarkers(errors))
  } catch {
    // Parser load/parse failure must never break the editor — just clear.
    if (sqlEditor?.getModel() === model) clearSqlSyntaxMarkers(model)
  }
}

/** Debounced entry point used by the content-change listener. */
function scheduleSqlSyntaxCheck() {
  if (sqlSyntaxCheckTimer) clearTimeout(sqlSyntaxCheckTimer)
  sqlSyntaxCheckTimer = setTimeout(() => { void runSqlSyntaxCheck() }, 300)
}

function disposeSqlEditor() {
  for (const d of monacoDisposables.values()) { if (d && typeof d.dispose === 'function') d.dispose() }
  monacoDisposables.clear()
  shortcutActionDisposableIds.clear()
  for (const d of aiCommandDisposables) d.dispose()
  aiCommandDisposables.length = 0
  sqlCompletionDisposable?.dispose()
  sqlCompletionDisposable = null
  aiInlineCompletionDisposable?.dispose()
  aiInlineCompletionDisposable = null
  sqlEditorSlashHintModelDisposable?.dispose()
  sqlEditorSlashHintModelDisposable = null
  sqlEditorIsEmpty.value = false
  if (sqlEditor && aiMiniToolbarWidget) sqlEditor.removeContentWidget(aiMiniToolbarWidget)
  if (aiMiniToolbarNode) render(null, aiMiniToolbarNode)
  aiMiniToolbarWidget = null
  aiMiniToolbarNode = null
  aiMiniToolbarSelection = null
  if (sqlSyntaxCheckTimer) { clearTimeout(sqlSyntaxCheckTimer); sqlSyntaxCheckTimer = null }
  clearSqlSyntaxMarkers(sqlEditor?.getModel() ?? null)
  sqlEditor?.dispose()
  sqlEditor = null
}

function buildInlineAiSchemaContext(): string | undefined {
  const hint = schemaHintData.value
  if (!hint) return undefined
  return JSON.stringify({
    tables: hint.tables || [],
    columns: hint.columnDetails || hint.columns || {}
  })
}

// SQL 输入的精准 schema 上下文：后端用 Druid AST 抽出 SQL 引用的物理表，只喂相关表结构（省 token、更准）。
// 面向 SQL 类 AI 操作（修复 / 优化 / 解释）；失败或抽不到表时回退到本地整库 dump，保证不影响原功能。
async function buildSqlAiSchemaContext(sql: string): Promise<string | undefined> {
  const dsId = Number(wb.activeConnection?.id || selectedConn.value || 0)
  const trimmed = (sql || '').trim()
  if (!dsId || !trimmed) return buildInlineAiSchemaContext()
  try {
    const hint = await getSchemaContextForSql(
      dsId,
      trimmed,
      selectedWorkbenchDb.value || wb.activeDatabase || undefined,
      wb.activeSchema || undefined
    )
    if (hint && hint.tables && hint.tables.length > 0) {
      return JSON.stringify({
        tables: hint.tables,
        columns: hint.columnDetails || hint.columns || {}
      })
    }
  } catch {
    // 网络/解析失败静默降级到本地 dump
  }
  return buildInlineAiSchemaContext()
}

function defaultAiRequestOptions() {
  return {
    modelProvider: ui.aiDefaultProvider || undefined,
    temperature: ui.aiTemperature
  }
}

// 查询超时解析与客户端兜底超时已抽到 composables/useWorkbenchExecution.ts。
// 传 getter 而不是传值：ui.queryTimeoutSec 是响应式的，用户改设置后下一次执行要读到新值。
const {
  resolveQueryTimeoutSecs,
  createSqlRunTimeout,
  clearSqlRunTimeout
} = useWorkbenchExecution(() => ui.queryTimeoutSec)

function buildDeterministicMockInsertSql(prompt: string): string | null {
  const hint = schemaHintData.value
  if (!hint?.tables?.length) return null
  const dbType = activeConnObj.value?.dbType || 'SQLITE'
  const rowMatch = prompt.match(/(\d+)\s*(条|行|rows?)/i)
  const rowCount = Math.min(20, Math.max(1, rowMatch ? Number(rowMatch[1]) : 5))
  const columnMap = hint.columnDetails || hint.columns || {}
  const requestedTables = hint.tables.filter(table => prompt.includes(table))
  const tables = (requestedTables.length ? requestedTables : hint.tables).slice(0, requestedTables.length ? requestedTables.length : 8)
  const statements: string[] = []
  for (const table of tables) {
    const rawColumns = columnMap[table] || []
    const columns = rawColumns
      .map(parseSchemaHintColumn)
      .filter(col => col.name && !col.autoIncrement)
      .filter(col => !(col.name.toLowerCase() === 'id' && /(int|bigint|integer)/.test(col.dataType)))
      .slice(0, 24)
    if (!columns.length) continue
    const colSql = columns.map(col => quoteId(col.name, dbType)).join(', ')
    const rows = Array.from({ length: rowCount }, (_, rowIndex) => {
      const values = columns.map(col => formatSqlLiteral(sampleSqlValue(table, col.name, col.dataType, rowIndex)))
      return `  (${values.join(', ')})`
    })
    // 按方言限定：PG/SQLServer/Oracle 下不带 schema 的 INSERT 会落到默认 schema
    const tableRef = needsSchemaSelector(dbType)
      ? qualifyObjectName(table, dbType, selectedWorkbenchDb.value, selectedWorkbenchSchema.value)
      : quoteId(table, dbType)
    statements.push(`INSERT INTO ${tableRef} (${colSql})\nVALUES\n${rows.join(',\n')};`)
  }
  return statements.length ? statements.join('\n\n') : null
}

function buildWorkbenchAiContextSnapshot(): AiContextSnapshot {
  const model = sqlEditor?.getModel()
  const selection = sqlEditor?.getSelection()
  const selectedSql = model && selection && !selection.isEmpty()
    ? model.getValueInRange(selection)
    : undefined

  return buildAiContextSnapshot(
    {
      dataSourceId: Number(selectedConn.value || 0) || undefined,
      databaseName: selectedWorkbenchDb.value || undefined,
      schemaName: wb.activeSchema || undefined,
      dbType: activeConnObj.value?.dbType || undefined
    },
    {
      editorSql: sqlEditor?.getValue() || tabStore.activeTab?.sql || '',
      selectedSql,
      schemaContext: buildInlineAiSchemaContext()
    },
    {},
    {},
    { contextMode: 'STRUCTURE_ONLY' }
  )
}

function registerAiSlashCompletion() {
  monaco.languages.registerCompletionItemProvider('sql', {
    triggerCharacters: ['/'],
    provideCompletionItems(model, position) {
      const line = model.getLineContent(position.lineNumber)
      const beforeCursor = line.slice(0, position.column - 1).trimStart()
      if (beforeCursor !== '/') return { suggestions: [] }
      const range: monaco.IRange = {
        startLineNumber: position.lineNumber,
        endLineNumber: position.lineNumber,
        startColumn: position.column,
        endColumn: position.column
      }
      return {
        suggestions: [
          {
            label: '🤖 AI: 生成 SQL',
            kind: monaco.languages.CompletionItemKind.Snippet,
            insertText: '',
            range,
            command: { id: 'ai.inlineGenerate', title: 'AI Generate' },
            documentation: { value: '用自然语言描述需求，AI 生成 SQL 并插入到编辑器' },
            sortText: '0'
          },
          {
            label: '🤖 AI: 解释 SQL',
            kind: monaco.languages.CompletionItemKind.Snippet,
            insertText: '',
            range,
            command: { id: 'ai.explainFromEditor', title: 'AI Explain' },
            documentation: { value: '解释当前编辑器中的 SQL' },
            sortText: '1'
          },
          {
            label: '🤖 AI: 优化 SQL',
            kind: monaco.languages.CompletionItemKind.Snippet,
            insertText: '',
            range,
            command: { id: 'ai.optimizeFromEditor', title: 'AI Optimize' },
            documentation: { value: '优化当前编辑器中的 SQL' },
            sortText: '2'
          }
        ]
      }
    }
  })
}

/**
 * 单一注册入口：关键字 / 函数 / 数据类型 / 片段的方言全部由当前连接的 dbType 决定，
 * 所以切连接或切开关时必须重新注册（见下方 watch）。
 */
function registerSqlCompletion(
  schema: SqlHintSchema,
  columnResolver?: SqlColumnResolver,
  routineResolver?: SqlRoutineResolver,
) {
  sqlCompletionDisposable?.dispose()
  lastCompletionSchema = schema
  lastCompletionResolver = columnResolver
  lastRoutineResolver = routineResolver
  sqlCompletionDisposable = registerSqlCompletionProvider(schema, columnResolver, {
    dbType: activeConnObj.value?.dbType,
    snippetsEnabled: ui.sqlSnippetSuggestions,
    routineResolver,
  })
}

/** 保留最近一次 schema/resolver，供 dbType 或开关变化时原样重注册。 */
let lastCompletionSchema: SqlHintSchema = { databases: [], tables: [] }
let lastCompletionResolver: SqlColumnResolver | undefined
let lastRoutineResolver: SqlRoutineResolver | undefined
function reRegisterSqlCompletion() {
  if (!sqlEditor) return
  registerSqlCompletion(lastCompletionSchema, lastCompletionResolver, lastRoutineResolver)
}

function hideAiMiniToolbar() {
  if (!sqlEditor || !aiMiniToolbarWidget) return
  aiMiniToolbarSelection = null
  sqlEditor.layoutContentWidget(aiMiniToolbarWidget)
}

function selectedSqlForMiniToolbar(): string {
  if (!sqlEditor) return ''
  const model = sqlEditor.getModel()
  const selection = aiMiniToolbarSelection || sqlEditor.getSelection()
  if (!model || !selection || selection.isEmpty()) return ''
  return model.getValueInRange(selection)
}

function restoreAiMiniToolbarSelection() {
  if (!sqlEditor || !aiMiniToolbarSelection) return
  sqlEditor.setSelection(aiMiniToolbarSelection)
  sqlEditor.focus()
}

function runMiniToolbarAiAction(action: 'explain' | 'optimize' | 'rewrite' | 'risk') {
  const selectedSql = selectedSqlForMiniToolbar()
  restoreAiMiniToolbarSelection()
  switch (action) {
    case 'explain':
      openAiActionWithQuickResponse('explain', '/explain 请详细解释这段 SQL 的执行逻辑')
      break
    case 'optimize':
      handleOptimizeSql(selectedSql)
      break
    case 'rewrite':
      openAiActionWithQuickResponse('rewrite', '/rewrite 请改写这段 SQL，使其更规范')
      break
    case 'risk':
      openAiActionWithQuickResponse('risk', '/risk 请详细分析这段 SQL 的风险等级（LOW/MEDIUM/HIGH/CRITICAL），包括风险原因和优化建议')
      break
  }
}

function registerAiMiniToolbar() {
  if (!sqlEditor || aiMiniToolbarWidget) return
  aiMiniToolbarNode = document.createElement('div')
  aiMiniToolbarNode.className = 'ai-mini-toolbar-host'
  const vnode = createVNode(AiMiniToolbar, {
    onExplain: () => runMiniToolbarAiAction('explain'),
    onOptimize: () => runMiniToolbarAiAction('optimize'),
    onRewrite: () => runMiniToolbarAiAction('rewrite'),
    onRisk: () => runMiniToolbarAiAction('risk')
  })
  render(vnode, aiMiniToolbarNode)

  aiMiniToolbarWidget = {
    getId: () => 'ai.miniToolbar',
    getDomNode: () => aiMiniToolbarNode!,
    getPosition: () => {
      if (!aiMiniToolbarSelection) return null
      return {
        position: {
          lineNumber: aiMiniToolbarSelection.startLineNumber,
          column: aiMiniToolbarSelection.startColumn
        },
        preference: [
          monaco.editor.ContentWidgetPositionPreference.BELOW,
          monaco.editor.ContentWidgetPositionPreference.ABOVE
        ]
      }
    }
  }
  sqlEditor.addContentWidget(aiMiniToolbarWidget)

  const disposable = sqlEditor.onDidChangeCursorSelection(e => {
    const selection = e.selection
    const selectedText = selection && !selection.isEmpty()
      ? sqlEditor?.getModel()?.getValueInRange(selection) || ''
      : ''
    if (aiSelectionToolbarEnabled.value && selectedText.trim().length > 10) {
      aiMiniToolbarSelection = selection
      sqlEditor?.layoutContentWidget(aiMiniToolbarWidget!)
    } else {
      hideAiMiniToolbar()
    }
  })
  monacoDisposables.set('ai.miniToolbarSelection', disposable)
}

function initSqlEditor() {
  if (!sqlEditorHost.value || sqlEditor) return
  // Real mode: completion will be set up by the schema-hint watcher
  registerSqlCompletion({ databases: [], tables: [] })
  registerAiSlashCompletion()
  // 补齐自带 Monarch 缺的方言关键字（SHOW 等）。幂等，只有第一次真的注册
  void applySqlHighlighting()

  sqlEditor = monaco.editor.create(sqlEditorHost.value, {
    value: '',
    language: 'sql',
    theme: monacoTheme(),
    // suggest 候选项 icon 覆盖样式的作用域，见 styles/monaco-suggest.css
    extraEditorClassName: 'magic-sql-editor',
    automaticLayout: true,
    minimap: { enabled: false },
    fontSize: ui.fontSize,
    // theme.css 的 --font-mono 字栈，见 sqlEditorTheme.ts 里为什么写成 TS 常量
    fontFamily: EDITOR_FONT_FAMILY,
    fontLigatures: true,
    lineNumbers: 'on',
    scrollBeyondLastLine: false,
    wordWrap: 'on',
    tabSize: ui.editorTabSize,
    padding: { top: 8, bottom: 8 },
    // 括号按层级配色 + 缩进参考线：嵌套子查询主要靠这两个提可读性。
    // bracketPairs 参考线默认关：SQL 里括号多且短，画出来更像噪声
    bracketPairColorization: { enabled: true },
    guides: { indentation: true, bracketPairs: false },
    cursorBlinking: 'smooth',
    suggest: {
      showKeywords: true,
      // 片段候选（SELECT/SHOW 模板、`/` AI 命令）都是 kind=Snippet，
      // 关掉这项 Monaco 会在渲染前把它们全部丢掉。
      showSnippets: true,
      localityBonus: true
    },
    // 保持默认 'inline'：片段的先后完全由 provider 的 sortText 决定（语句起始
    // 位置片段排 0_ 最前，SELECT 列位置排 3_ 让位给真实列名）。
    // 用 'top' 会把片段无条件顶到列名之前，那在列位置是帮倒忙。
    snippetSuggestions: 'inline',
    quickSuggestions: { other: true, comments: false, strings: true },
    suggestOnTriggerCharacters: true,
    acceptSuggestionOnEnter: 'smart',
    tabCompletion: 'on',
    inlineSuggest: { enabled: true },
    folding: true,
    renderLineHighlight: 'line',
    scrollbar: { verticalScrollbarSize: 8, horizontalScrollbarSize: 8 }
  })
  sqlEditorSlashHintModelDisposable?.dispose()
  sqlEditorSlashHintModelDisposable = sqlEditor.onDidChangeModel(() => refreshSqlEditorSlashHint())

  aiInlineCompletionDisposable?.dispose()
  aiInlineCompletionDisposable = registerAiInlineCompletionProvider(monaco, () => ({
    connectionId: Number(selectedConn.value || 0),
    database: selectedWorkbenchDb.value || '',
    context: buildWorkbenchAiContextSnapshot()
  }))

  // Set the model from TabStore
  const tab = tabStore.activeTab
  if (tab) {
    const model = getOrCreateModel(tab.modelUri, tab.sql)
    sqlEditor.setModel(model)
    if (tab.viewStateJson) {
      try { sqlEditor.restoreViewState(JSON.parse(tab.viewStateJson)) } catch {}
    }
  }

  const syncEditorSqlForAi = () => {
    editorSqlForAi.value = sqlEditor?.getValue() || tabStore.activeTab?.sql || ''
  }

  sqlEditor.onDidChangeModelContent(() => {
    const tab = tabStore.activeTab
    if (tab) tabStore.updateTabSql(tab.id, sqlEditor!.getValue())
    syncEditorSqlForAi()
    refreshSqlEditorSlashHint()
    scheduleSqlSyntaxCheck()
  })
  // 切换 Tab 会 setModel 换 model（不触发 content 事件），这里统一同步 AI 上下文并重新校验
  sqlEditor.onDidChangeModel(() => {
    syncEditorSqlForAi()
    void runSqlSyntaxCheck()
  })
  syncEditorSqlForAi()
  refreshSqlEditorSlashHint()
  void runSqlSyntaxCheck()

  // ============ 快捷键 ============
  registerMonacoShortcuts()

  const editorForSlash = sqlEditor
  const slashSuggestDisposable = (editorForSlash as typeof editorForSlash & { onDidType?: (listener: (text: string) => void) => monaco.IDisposable }).onDidType?.((text: string) => {
    if (!text.includes('/')) return
    const model = editorForSlash.getModel()
    const pos = editorForSlash.getPosition()
    if (!model || !pos) return
    const line = model.getLineContent(pos.lineNumber)
    const beforeCursor = line.slice(0, pos.column - 1)
    if (/^\s*\/$/.test(beforeCursor) || /;\s*\/$/.test(beforeCursor)) {
      const slashColumn = beforeCursor.lastIndexOf('/') + 1
      editorForSlash.executeEdits('ai.slash', [{
        range: new monaco.Range(pos.lineNumber, slashColumn, pos.lineNumber, slashColumn + 1),
        text: ''
      }])
      window.setTimeout(() => openAiPromptBar(), 0)
    }
  })
  if (slashSuggestDisposable) monacoDisposables.set('ai.slashSuggest', slashSuggestDisposable)

  // ============ Inline AI commands (triggered from / completion) ============
  // `/` 补全菜单里的条目通过 completionItem.command.id 回调，所以这些 id 必须是
  // 真正注册过的 command。此前用的是 editor.addCommand(key, handler, 'ai.xxx') ——
  // 第三个参数是 when 子句而不是 command id，于是这三个 id 从未存在，
  // 菜单里的「🤖 AI: 解释 SQL / 优化 SQL」点了没反应。
  const aiEditorCommands: Record<string, () => void> = {
    'ai.inlineGenerate': () => openAiPromptBar(),
    'ai.explainFromEditor': () => openAiPanelWithCommand('/explain'),
    'ai.optimizeFromEditor': () => openAiPanelWithCommand('/optimize'),
  }
  // registerCommand 是全局注册，重建编辑器时先回收上一批，避免重复堆积
  for (const d of aiCommandDisposables) d.dispose()
  aiCommandDisposables.length = 0
  for (const [id, handler] of Object.entries(aiEditorCommands)) {
    const d = monaco.editor.registerCommand?.(id, () => handler())
    if (d) aiCommandDisposables.push(d)
  }

  // ============ AI actions (context menu) ============
  sqlEditor.addAction({
    id: 'ai.explainSql',
    label: '💬 解释 SQL (Ctrl+Shift+E)',
    keybindings: [monaco.KeyMod.CtrlCmd | monaco.KeyMod.Shift | monaco.KeyCode.KeyE],
    contextMenuGroupId: 'ai',
    contextMenuOrder: 1,
    run: () => openAiPanelWithCommand('/explain')
  })
  sqlEditor.addAction({
    id: 'ai.optimizeSql',
    label: '⚡ 优化 SQL (Ctrl+Shift+O)',
    keybindings: [monaco.KeyMod.CtrlCmd | monaco.KeyMod.Shift | monaco.KeyCode.KeyO],
    contextMenuGroupId: 'ai',
    contextMenuOrder: 2,
    run: () => handleOptimizeSql(currentSqlForAiAction())
  })
  sqlEditor.addAction({
    id: 'ai.rewriteSql',
    label: '🔄 改写 SQL (Ctrl+Shift+R)',
    keybindings: [monaco.KeyMod.CtrlCmd | monaco.KeyMod.Shift | monaco.KeyCode.KeyR],
    contextMenuGroupId: 'ai',
    contextMenuOrder: 3,
    run: () => openAiPanelWithCommand('/rewrite')
  })
  sqlEditor.addAction({
    id: 'ai.riskCheck',
    label: '🔍 风险检查 (Ctrl+Shift+K)',
    keybindings: [monaco.KeyMod.CtrlCmd | monaco.KeyMod.Shift | monaco.KeyCode.KeyK],
    contextMenuGroupId: 'ai',
    contextMenuOrder: 4,
    run: () => openAiActionWithQuickResponse('risk', '/risk 请详细分析这段 SQL 的风险等级（LOW/MEDIUM/HIGH/CRITICAL），包括风险原因和优化建议')
  })
  // 不在这里绑 Ctrl+K：键位由 registerMonacoShortcuts() 从 shortcutStore 读取
  // （'ai.inlineGenerate'），否则这里后注册会覆盖用户在设置里改过的键。
  // 这个 action 只负责右键菜单入口，标签里的键位提示随 store 变化。
  sqlEditor.addAction({
    id: 'ai.generateSql',
    label: `✨ 生成 SQL... (${shortcutStore.bindingLabel(shortcutStore.getBinding('ai.inlineGenerate'))})`,
    contextMenuGroupId: 'ai',
    contextMenuOrder: 6,
    run: () => openAiPromptBar()
  })
  sqlEditor.addAction({
    id: 'snippet.saveSelection',
    label: '保存为代码片段...',
    precondition: 'editorHasSelection',
    contextMenuGroupId: 'snippets',
    contextMenuOrder: 1,
    run: () => openSnippetCreateFromSelection()
  })
  registerAiMiniToolbar()
}

function bindingToMonacoKey(b: KeyBinding): number {
  let key = 0
  if (b.ctrlKey) key |= monaco.KeyMod.CtrlCmd
  if (b.shiftKey) key |= monaco.KeyMod.Shift
  if (b.altKey) key |= monaco.KeyMod.Alt
  const map: Record<string, number> = {
    'ENTER': monaco.KeyCode.Enter,
    'S': monaco.KeyCode.KeyS,
    'F': monaco.KeyCode.KeyF,
    'D': monaco.KeyCode.KeyD,
    'K': monaco.KeyCode.KeyK,
    'F5': monaco.KeyCode.F5,
    'F8': monaco.KeyCode.F8,
    '/': monaco.KeyCode.Slash,
    ' ': monaco.KeyCode.Space,
  }
  // KeyboardEvent.key 给的是字面量：不按 Shift 时 'K' 记录下来是 'k'，
  // 直接查表会落到 ?? 0 → 只剩修饰键的废绑定（Settings 里显示却仍是 "Ctrl+K"，
  // 因为 bindingLabel 会大写）。这里统一大写后再查，兼容历史已持久化的小写覆盖值。
  key |= map[b.key.toUpperCase()] ?? 0
  return key
}

/**
 * Ctrl+K 等可改键的快捷键注册。
 *
 * 用 addAction 而不是 addCommand：
 * - addCommand 返回的是 commandId 字符串（不是 IDisposable），改键时无法回收，
 *   旧绑定会一直累积；
 * - addCommand 的动态 keybinding 没有 when 子句，是全局的 —— 应用里还有
 *   MonacoSqlEditor.vue 这第二个 Monaco 实例，会导致在那里敲 Ctrl+S / Ctrl+Enter
 *   误触发本工作台的保存/执行；
 * - addAction 返回真正的 IDisposable，且 when 收敛到 editorId==本实例。
 * 不传 contextMenuGroupId，所以不会污染右键菜单。
 */
function registerMonacoShortcuts() {
  // 只回收本函数自己注册的那几个 key。早先这里清空整个 monacoDisposables，
  // 会把 'ai.slashSuggest'（`/` 唤起 AI）和 'ai.miniToolbarSelection' 一并 dispose
  // 且不重建 —— 任何一次改键或 shortcutStore.init() 落地都会静默废掉这两个功能。
  for (const id of shortcutActionDisposableIds) {
    const d = monacoDisposables.get(id)
    if (d && typeof d.dispose === 'function') d.dispose()
    monacoDisposables.delete(id)
  }
  shortcutActionDisposableIds.clear()
  if (!sqlEditor) return

  // Monaco 自带 Ctrl+Enter=插入下一行。直接在当前 editor 的 keydown 阶段拦截
  // 默认“运行当前语句”绑定，避免内置命令在某些重建顺序下覆盖 addAction。
  const runCurrentBinding = shortcutStore.getBinding('sql.runCurrent')
  if (
    typeof sqlEditor.onKeyDown === 'function' &&
    runCurrentBinding.ctrlKey && !runCurrentBinding.shiftKey && !runCurrentBinding.altKey &&
    runCurrentBinding.key.toUpperCase() === 'ENTER'
  ) {
    const disposableId = 'shortcut:sql.runCurrent:keydown'
    const disposable = sqlEditor.onKeyDown(event => {
      if (event.keyCode !== monaco.KeyCode.Enter || !event.ctrlKey || event.shiftKey || event.altKey) return
      event.preventDefault()
      event.stopPropagation()
      void runFromEditor('current')
    })
    monacoDisposables.set(disposableId, disposable)
    shortcutActionDisposableIds.add(disposableId)
  }

  const actions: Record<string, () => void> = {
    'sql.runCurrent': () => runFromEditor('current'),
    'sql.runAll': () => runFromEditor('all'),
    'sql.runAllF5': () => runFromEditor('all'),
    'sql.runInNewResultTab': () => runFromEditorInNewResultTab('all'),
    'sql.save': () => saveScript(),
    'sql.format': () => formatCurrentSql(),
    'sql.duplicateLine': () => duplicateCurrentLine(),
    'ai.inlineGenerate': () => openAiPromptBar(),
  }

  for (const [id, handler] of Object.entries(actions)) {
    const binding = shortcutStore.getBinding(id)
    const monacoKey = bindingToMonacoKey(binding)
    if (!monacoKey) continue
    const disposableId = `shortcut:${id}`
    const disposable = sqlEditor.addAction({
      id: disposableId,
      label: shortcutStore.definitions.find(d => d.id === id)?.label || id,
      keybindings: [monacoKey],
      run: handler
    })
    if (disposable) {
      monacoDisposables.set(disposableId, disposable)
      shortcutActionDisposableIds.add(disposableId)
    }
  }
}

function duplicateCurrentLine() {
  sqlEditor?.trigger('shortcut', 'editor.action.copyLinesDownAction', null)
}

watch(() => shortcutStore.effectiveBindings, () => {
  registerMonacoShortcuts()
}, { deep: true })

/**
 * 根据光标所在位置，按当前数据库方言提取一条 SQL。
 * 复用脚本切分器以正确处理 dollar quote、DELIMITER、GO 等过程体语法。
 */
let currentStatementCache: CurrentSqlStatementCache | null = null
function extractStatementAtCursor(): string | null {
  if (!sqlEditor) return null
  const model = sqlEditor.getModel()
  const pos = sqlEditor.getPosition()
  if (!model || !pos) return null
  const fullText = model.getValue()
  currentStatementCache = currentSqlStatementCacheForText(
    currentStatementCache,
    fullText,
    activeConnObj.value?.dbType,
  )
  return resolveCurrentSqlStatement(
    currentStatementCache,
    model.getOffsetAt(pos),
  )?.sql ?? null
}

function layoutSqlEditor() {
  nextTick(() => sqlEditor?.layout())
}

function readAiPanelCollapsed(): boolean {
  const v = localStorage.getItem('workbench.aiPanelCollapsed')
  if (v === null) return true
  return v === 'true'
}
const aiPanelCollapsed = ref(readAiPanelCollapsed())
const sqlFilesPanelVisible = ref(false)
watch(aiPanelCollapsed, v => localStorage.setItem('workbench.aiPanelCollapsed', String(v)))

function readOutputPanelCollapsed(): boolean {
  const v = localStorage.getItem('workbench.outputPanelCollapsed')
  if (v === null) return true
  return v === 'true'
}
const outputPanelCollapsed = ref(readOutputPanelCollapsed())
watch(outputPanelCollapsed, v => localStorage.setItem('workbench.outputPanelCollapsed', String(v)))

const sqlStackEl = ref<HTMLElement | null>(null)

function readStoredNumber(key: string, fallback: number, min: number, max: number): number {
  const raw = localStorage.getItem(key)
  const n = raw === null ? NaN : Number(raw)
  if (!Number.isFinite(n)) return fallback
  return Math.min(max, Math.max(min, n))
}

const leftPaneWidth = ref(readStoredNumber('workbench.leftPaneWidth', 208, 170, 340))
const editorPaneHeight = ref(readStoredNumber('workbench.editorPaneHeight', 210, 130, 2000))
const aiPanelWidth = ref(readStoredNumber('workbench.aiPanelWidth', 520, 320, 720))
const sqlFilesPanelWidth = ref(readStoredNumber('workbench.sqlFilesPanelWidth', 360, 280, 560))

watch(leftPaneWidth, v => localStorage.setItem('workbench.leftPaneWidth', String(v)))
watch(editorPaneHeight, v => localStorage.setItem('workbench.editorPaneHeight', String(v)))
watch(aiPanelWidth, v => localStorage.setItem('workbench.aiPanelWidth', String(v)))
watch(sqlFilesPanelWidth, v => localStorage.setItem('workbench.sqlFilesPanelWidth', String(v)))
const bodyStyle = computed(() => ({
  '--left-pane-width': `${leftPaneWidth.value}px`,
  '--ai-shell-width': sqlFilesPanelVisible.value
    ? `${sqlFilesPanelWidth.value}px`
    : !aiPanelCollapsed.value
      ? `${aiPanelWidth.value}px`
      : '0px'
}))
function getEditorMaxHeight(): number {
  const host = sqlStackEl.value
  if (!host) return 900
  const h = host.getBoundingClientRect().height
  const minOutput = 180
  const resizer = 6
  const max = h - minOutput - resizer
  return Math.max(160, max)
}
const sqlStackStyle = computed(() => ({
  '--editor-pane-height': `${Math.min(getEditorMaxHeight(), Math.max(130, editorPaneHeight.value))}px`
}))

type ResizeKind = 'left' | 'editor' | 'ai' | 'sqlFiles'
let stopResizing: (() => void) | null = null

function startResize(kind: ResizeKind, event: MouseEvent) {
  event.preventDefault()
  if (kind === 'editor' && outputPanelEffectiveCollapsed.value) return
  const startX = event.clientX
  const startY = event.clientY
  const baseLeft = leftPaneWidth.value
  const baseEditor = editorPaneHeight.value
  const baseAi = aiPanelWidth.value
  const baseSqlFiles = sqlFilesPanelWidth.value

  const onMove = (e: MouseEvent) => {
    if (kind === 'left') {
      leftPaneWidth.value = Math.min(340, Math.max(170, baseLeft + (e.clientX - startX)))
    } else if (kind === 'editor') {
      editorPaneHeight.value = Math.min(getEditorMaxHeight(), Math.max(130, baseEditor + (e.clientY - startY)))
    } else if (kind === 'ai') {
      aiPanelWidth.value = Math.min(720, Math.max(320, baseAi - (e.clientX - startX)))
    } else if (kind === 'sqlFiles') {
      sqlFilesPanelWidth.value = Math.min(560, Math.max(280, baseSqlFiles - (e.clientX - startX)))
    }
    layoutSqlEditor()
  }

  const onUp = () => {
    window.removeEventListener('mousemove', onMove)
    window.removeEventListener('mouseup', onUp)
    stopResizing = null
  }

  stopResizing?.()
  stopResizing = onUp
  window.addEventListener('mousemove', onMove)
  window.addEventListener('mouseup', onUp)
}

function toggleAiPanel() {
  if (!aiPanelCollapsed.value) {
    aiPanelCollapsed.value = true
    return
  }
  sqlFilesPanelVisible.value = false
  aiPanelCollapsed.value = false
}

function toggleSqlFilesPanel() {
  if (sqlFilesPanelVisible.value) {
    sqlFilesPanelVisible.value = false
    return
  }
  aiPanelCollapsed.value = true
  sqlFilesPanelVisible.value = true
}

function toggleOutputPanel() {
  if (!hasOutputPanelContent.value) return
  outputPanelCollapsed.value = !outputPanelCollapsed.value
  layoutSqlEditor()
}

function revealOutputPanel() {
  if (outputPanelCollapsed.value) {
    outputPanelCollapsed.value = false
    nextTick(layoutSqlEditor)
  }
}

const dsStore = useDataSourceStore()
const connections = computed(() => {
  if (!dsStore.dataSourceList.length) return []
  // 注意不要在这里读取 getConnectionState().status：状态是响应式的，任何连接的
  // 状态流转（点击展开触发 lazy load 的 loading→online 等）都会让本 computed
  // 重算 → navTreeData 生成新数组 → el-tree 的 :data 引用变化触发整树重建，
  // 用户已展开的其他连接全部被折叠（2026-09-08 用户实测报告）。
  // 连接状态点的 class 由模板直接调 getConnStatus() 自行建立响应式依赖，
  // 不经过树数据。当前也没有任何消费方读取 connections.value[].status。
  return dsStore.dataSourceList
    .filter(x => typeof x.id === 'number')
    .map(x => ({
      id: Number(x.id),
      name: x.name,
      dbType: String(x.dbType || ''),
      host: x.host || '',
      port: x.port || 0,
      databaseName: x.databaseName || '',
      username: x.username || '',
      environment: x.environment
    }))
})
const tabSwitcherConnectionNames = computed(() => Object.fromEntries(
  connections.value.map(connection => [String(connection.id), connection.name])
))
const selectedConn = computed({
  get: () => tabStore.activeTab?.connectionId ?? 1,
  set: (v: number) => {
    // 切换连接时重置数据库：不同连接的数据库列表不同，避免显示旧连接的数据库名
    setExecutionContext(v, '', '')
  }
})
const activeConnObj = computed(() => connections.value.find(c => c.id === selectedConn.value) || null)

// Table designer state


// Import wizard state. Keep the right-click target stable while the active editor tab
// or its asynchronously loaded database context changes behind the modal.
const importWizardVisible = ref(false)
const importConnectionId = ref(0)
const importDatabaseName = ref('')
const importDbType = ref('MYSQL')

// DDL 导出
const ddlExportVisible = ref(false)
const ddlExportNode = ref<NavNode | null>(null)
const ddlExportLoading = ref(false)
const nodeDataExportLoading = ref(false)
const ddlExportOptions = ref({ includeIndexes: true, includeForeignKeys: true, includeViews: false, includeProcedures: false })

const dataSyncVisible = ref(false)
const dataSyncNode = ref<NavNode | null>(null)

const dataCompareVisible = ref(false)
const dataTransferVisible = ref(false)
const dataCompareNode = ref<NavNode | null>(null)

// Kafka Create Topic Dialog state
const kafkaCreateTopicDialogVisible = ref(false)
const kafkaCreateTopicConnId = ref(0)

function refreshKafkaTopicsAfterCreate() {
  const tree = treeRef.value as any
  const topicsNode = tree?.store?.nodesMap?.[`kafka-topics-${kafkaCreateTopicConnId.value}`]
  if (topicsNode) {
    reloadTreeNodeKeepingExpanded(topicsNode)
    ElMessage.success(translateOr('kafka.tree.topicsRefreshed', 'Topics 已刷新'))
    return
  }
  void refreshTree({
    id: `kafka-topics-${kafkaCreateTopicConnId.value}`,
    name: 'Topics',
    nodeKind: 'folder',
    folderKind: 'kafka',
    kafkaKind: 'topics',
    connId: kafkaCreateTopicConnId.value,
    dbType: 'KAFKA',
    isLeaf: false
  } as NavNode)
}
const toolContextNode = ref<NavNode | null>(null)
/** 节点自己钉住的库；为空说明这次右键没带库信息，才退回工作台当前库。 */
const toolContextNodeDatabase = computed(() => toolContextNode.value?.dbName ?? toolContextNode.value?.parentDbName)
const toolContextDatabase = computed(() => toolContextNodeDatabase.value ?? selectedWorkbenchDb.value)
/**
 * schema 的兜底必须和 database 的兜底同源：只有当库本身也是从工作台当前上下文兜来的，
 * 才能配 `wb.activeSchema`。否则节点钉住了 A 库、schema 却挂上 activeSchema 里 B 库
 * 残留的值，传输 / ER 建模的作用域就串味了 —— database 节点的 schemaName 恒为
 * undefined（库级作用域 = 全部 schema 的并集），最容易踩到。
 */
const toolContextSchemaName = computed(() => {
  const nodeSchema = toolContextNode.value?.schemaName
  if (nodeSchema) return nodeSchema
  if (toolContextNodeDatabase.value) return undefined
  return wb.activeSchema || undefined
})
const toolContextDbType = computed(() => {
  const node = toolContextNode.value
  const conn = node?.connId ? connections.value.find(c => c.id === node.connId) : activeConnObj.value
  return conn?.dbType || node?.dbType || activeConnObj.value?.dbType || 'MYSQL'
})

// 批量 SQL 执行
const batchExecVisible = ref(false)
const batchExecStatements = ref<string[]>([])
const batchExecIndex = ref(0)
const batchExecRunning = ref(false)
// 初值取设置页的「遇错停止」，避免同一个概念在设置页和对话框里各说一套；
// 对话框里改动只影响本次批量执行，不回写设置。
const batchExecStopOnError = ref(ui.sqlStopOnError)
const snippetInsertVisible = ref(false)
const snippetCreateVisible = ref(false)
const snippetCreateInitialSql = ref('')
/** 过程 / 函数参数化调用对话框（P0-C）。上下文只由 openRoutineExecutionDialog 一处写入。 */
const routineExecVisible = ref(false)
const routineExecNode = ref<NavNode | null>(null)
const routineExecCtx = ref<{
  dataSourceId: number | null
  dbType: string
  databaseName: string
  schemaName: string
  routineName: string
  packageName: string
  subprogramId?: number
  overload?: string
  argSignature?: string
  objectKind: 'procedure' | 'function'
}>({
  dataSourceId: null, dbType: 'MYSQL', databaseName: '', schemaName: '',
  routineName: '', packageName: '', subprogramId: undefined, overload: undefined,
  argSignature: undefined, objectKind: 'procedure'
})
const batchExecResults = ref<{ sql: string; ok: boolean; msg: string; time: number }[]>([])
/** 批量执行对话框当前那条语句的运行句柄，中断时用来向服务端发 cancel。 */
let batchRunToken: RunToken | null = null
const erDiagramVisible = ref(false)
const erDiagramTables = ref<string[]>([])
const erDiagramDbName = ref<string>('')
const erDiagramSchemaName = ref<string | undefined>(undefined)
const erDiagramConnectionId = ref<number>(0)
const importTableName = ref('')
const importTableSchemaName = ref<string | undefined>(undefined)
const importTableColumns = ref<string[]>([])
const importTableColumnTypes = ref<Record<string, string>>({})

// 工具中心弹窗（右键菜单直接打开）
const toolServerMonitorVisible = ref(false)
const serverMonitorInitialAction = ref<'open' | 'status' | 'process' | 'slow' | 'variables'>('open')
const toolBackupRestoreVisible = ref(false)
const toolDataDictionaryVisible = ref(false)
const dataDictionaryInitialAction = ref<'open' | 'export-html' | 'export-markdown' | 'copy'>('open')
const toolErModelingVisible = ref(false)
const toolDataGeneratorVisible = ref(false)
const dataGeneratorInitialAction = ref<'open' | 'quick-10' | 'quick-100' | 'last-rules' | 'tasks'>('open')
const erModelingTables = ref<string[]>([])
const toolFullscreen = ref<Record<string, boolean>>({
  serverMonitor: false,
  backupRestore: false,
  dataDictionary: false,
  dataGenerator: false
})
const schemaHintData = ref<SchemaHint | null>(null)

const backendDbOptions = computed(() => {
  const connId = selectedConn.value
  if (!connId) return []
  return dsStore.getConnectionState(connId).databases
})
const selectedWorkbenchDb = computed({
  get: () => tabStore.activeTab?.database ?? '',
  set: (v: string) => {
    // 切库时 schema 必须清空重选：PG/SQLServer 不同库的 schema 列表不同，
    // 沿用旧 schema 会拼出 "旧schema"."新库的表" 这种必错的引用
    setExecutionContext(tabStore.activeTab?.connectionId, v, '')
  }
})

/** 当前连接是否需要 schema 选择器（PG / SQLServer / Oracle 系）——Navicat 的第三级下拉 */
const showSchemaSelector = computed(() => {
  const state = selectedConn.value ? dsStore.getConnectionState(selectedConn.value) : null
  const strategy = state?.strategy || getSchemaStrategy(activeConnObj.value?.dbType)
  return strategy === 'CATALOG_THEN_SCHEMA' || strategy === 'SCHEMA_ONLY'
})

/** schema 下拉候选：CATALOG_THEN_SCHEMA 用后端 schema 列表；SCHEMA_ONLY 的"库"层本身就是 schema */
const backendSchemaOptions = computed(() => {
  const connId = selectedConn.value
  if (!connId) return []
  const state = dsStore.getConnectionState(connId)
  const strategy = state.strategy || getSchemaStrategy(activeConnObj.value?.dbType)
  if (strategy === 'SCHEMA_ONLY') return state.databases
  const db = selectedWorkbenchDb.value
  return db ? (state.schemasMap[db] || []) : []
})

const selectedWorkbenchSchema = computed({
  get: () => tabStore.activeTab?.schemaName ?? '',
  set: (v: string) => {
    setExecutionContext(tabStore.activeTab?.connectionId, selectedWorkbenchDb.value, v)
  }
})

const treeSearch = ref('')
const metadataSearchScope = computed(() => selectedConn.value && selectedWorkbenchDb.value
  ? { connId: selectedConn.value, database: selectedWorkbenchDb.value, schema: selectedWorkbenchSchema.value || undefined }
  : null)
const metadataSearch = useMetadataSearch(treeSearch, metadataSearchScope, async scope => {
  const dbType = connections.value.find(c => c.id === scope.connId)?.dbType
  const supports = (kind: DbObjectFolderKind) => isDbObjectFolderSupported(dbType, kind)
  const [tables, views, functions, procedures, packages, triggers] = await Promise.all([
    supports('tables') ? getTables(scope.connId, scope.database, scope.schema) : [],
    supports('views') ? getViews(scope.connId, scope.database, scope.schema) : [],
    supports('functions') ? getDbObjects(scope.connId, scope.database, scope.schema, 'function') : [],
    supports('procedures') ? getDbObjects(scope.connId, scope.database, scope.schema, 'procedure') : [],
    supports('packages') ? getDbObjects(scope.connId, scope.database, scope.schema, 'package') : [],
    supports('triggers') ? getTriggers(scope.connId, scope.database, scope.schema) : [],
  ])
  return { tables, views, functions, procedures, packages, triggers } satisfies MetadataSearchSource
})
const metadataSearchResults = metadataSearch.results
const metadataSearchLoading = metadataSearch.loading
const metadataSearchError = metadataSearch.error
const refreshMetadataSearch = metadataSearch.refresh
function metadataKindLabel(kind: string) { return ({ table: '表', view: '视图', function: '函数', procedure: '存储过程', package: '程序包', trigger: '触发器' } as Record<string, string>)[kind] || kind }
function tableFolderError(node: NavNode) {
  const key = node.schemaName ? `${node.dbName}/${node.schemaName}` : node.dbName || ''
  return Boolean(key && dsStore.getConnectionState(node.connId).tablesErrors?.[key])
}
function tableFolderLoading(node: NavNode) {
  const key = node.schemaName ? `${node.dbName}/${node.schemaName}` : node.dbName || ''
  return Boolean(key && dsStore.getConnectionState(node.connId).tablesLoading?.[key])
}
const tableRetry = useTableFolderRetry<NavNode, string[]>(
  node => dsStore.loadTablesForDatabase(node.connId, node.dbName || '', node.schemaName),
  node => treeRef.value?.getNode(node.id)?.data === node && !tableFolderError(node),
  (node, tables) => {
    const folder = buildDbChildren(node.connId, node.dbName || '', tables, node.schemaName, node.dbType).find(item => item.folderKind === 'tables')
    if (folder) {
      Object.assign(node, folder, { id: node.id })
      treeRef.value?.updateKeyChildren(node.id, folder.children || [])
    }
  }
)
async function retryTableFolder(node: NavNode) {
  if (tableFolderLoading(node)) return
  await tableRetry.retry(node)
}
function openMetadataSearchResult(item: any) {
  const node: NavNode = { id: `search-${item.kind}-${item.name}`, name: item.name, nodeKind: item.kind === 'table' ? 'table' : 'dbObject', objectKind: item.kind as any, tableKey: item.kind === 'table' ? item.name : undefined, dbType: connections.value.find(c => c.id === item.connId)?.dbType, connId: item.connId, dbName: item.database, schemaName: item.schema, isLeaf: true }
  void onTreeNodeClick(node)
}
const treeRef = ref<InstanceType<typeof ElTree>>()
const outputPanelRef = ref<{
  clearEditState?: () => void
  closeChangesDrawer?: () => void
  setCellValue?: (row: Record<string, unknown>, colKey: string, newValue: unknown) => boolean
  startCellEdit?: (rowIndex: number, colKey: string) => boolean
} | null>(null)

watch(
  connections,
  list => {
    if (!list.length) return
    if (!list.some(c => c.id === selectedConn.value)) selectedConn.value = list[0].id
    // 连接列表加载完成后，立即把当前 tab 的 connectionId/database 同步到执行上下文，
    // 避免 activeConnection 停留在 null 导致状态栏显示“未连接数据源”。
    syncActiveConnection()
  },
  { immediate: true }
)

// Ensure active connection's data is loaded in the store
let metadataWatchToken = 0
watch(
  [selectedConn, selectedWorkbenchDb, selectedWorkbenchSchema, () => activeConnObj.value?.dbType],
  async () => {
    const token = ++metadataWatchToken
    const connId = selectedConn.value
    const dbType = activeConnObj.value?.dbType
    if (!connId || !dbType) return
    await dsStore.loadDatabasesForConnection(connId)
    if (token !== metadataWatchToken || selectedConn.value !== connId) return
    if (isNoSqlDbType(dbType) || isKafkaDbType(dbType) || isVectorDbType(dbType)) return
    const db = selectedWorkbenchDb.value
    const schema = selectedWorkbenchSchema.value || undefined
    if (!db) return
    // 需要 schema 的方言先取 schema 列表（供工具栏第三级下拉），并按 schema 取表，
    // 否则表列表会落在 dbName 这个错误的缓存键上，且拿到的是默认 schema 的表
    if (needsSchemaSelector(dbType)) {
      const strategy = await dsStore.loadStrategyForConnection(connId)
      if (token !== metadataWatchToken || selectedConn.value !== connId || selectedWorkbenchDb.value !== db) return
      if (strategy === 'CATALOG_THEN_SCHEMA') await dsStore.loadSchemasForDatabase(connId, db)
    }
    if (
      token !== metadataWatchToken ||
      selectedConn.value !== connId ||
      selectedWorkbenchDb.value !== db ||
      (selectedWorkbenchSchema.value || undefined) !== schema
    ) return
    await dsStore.loadTablesForDatabase(connId, db, schema)
  },
  { immediate: true }
)

// Refresh schema hint for Monaco SQL completion
let schemaHintWatchToken = 0
watch(
  [selectedConn, selectedWorkbenchDb, () => wb.activeSchema, () => activeConnObj.value?.dbType],
  async () => {
    const token = ++schemaHintWatchToken
    const isCurrent = () => token === schemaHintWatchToken
    const connId = selectedConn.value
    if (!connId) {
      if (!isCurrent()) return
      schemaHintData.value = null
      registerSqlCompletion({ databases: [], tables: [] })
      return
    }
    const dbType = activeConnObj.value?.dbType
    if (!dbType || isNoSqlDbType(dbType) || isKafkaDbType(dbType) || isVectorDbType(dbType)) {
      if (!isCurrent()) return
      schemaHintData.value = null
      registerSqlCompletion({ databases: backendDbOptions.value, tables: [] })
      return
    }
    const db = selectedWorkbenchDb.value || undefined
    const schema = wb.activeSchema || undefined
    // Context changed — drop cached columns for this connection before reloading.
    clearColumnCache(connId)
    // 这个 watch 在 selectedConn 就绪、selectedWorkbenchDb 还没填充的那一拍就会触发一次。
    // 不带库名去问 schema-hint 等于让后端在整个实例范围内找表：Oracle 上实测要上百秒、
    // 占满连接池，而且拿到的表名跨 schema 混杂，对补全毫无用处。等库名到位再请求。
    if (!db) {
      if (!isCurrent()) return
      schemaHintData.value = null
      registerSqlCompletion({ databases: backendDbOptions.value, tables: [] })
      return
    }
    try {
      // Phase 1a: fetch table names only (cheap even for large libraries). Columns
      // are lazy-loaded per table on demand via the resolver when a table enters
      // SQL scope or `alias.` is typed.
      const hint = await getSchemaHint(connId, db, schema, false)
      if (!isCurrent() || selectedConn.value !== connId || (selectedWorkbenchDb.value || undefined) !== db || (wb.activeSchema || undefined) !== schema) return
      schemaHintData.value = hint
      const tables: SqlHintSchema['tables'] = (hint.tables || []).map(name => ({
        name,
        columns: (hint.columns && hint.columns[name]) || []
      }))
      const resolver = createColumnResolver({ dataSourceId: connId, database: db, schema })
      const routineResolver = createSqlRoutineResolver({
        loadObjects: kind => dsStore.loadObjectsForDatabase(connId, db || '', schema, kind),
        loadPackageMembers: packageName => getPackageMembers(connId, packageName, db, schema),
      })
      registerSqlCompletion(
        { databases: backendDbOptions.value, tables },
        resolver,
        routineResolver,
      )

      // Small libraries: eagerly load full columns so AI schema context stays
      // complete (the AI prompt builder reads schemaHintData synchronously in a
      // computed). Large libraries stay table-only here — full-schema column
      // context for AI is reworked in Phase 4 (DruidSqlAnalyzer.extractTables).
      if ((hint.tables?.length || 0) > 0 && (hint.tables?.length || 0) <= AI_EAGER_COLUMN_TABLE_LIMIT) {
        try {
          const full = await getSchemaHint(connId, db, schema, true)
          // Guard against a context switch during the await.
          if (isCurrent() && selectedConn.value === connId && (selectedWorkbenchDb.value || undefined) === db && (wb.activeSchema || undefined) === schema) {
            schemaHintData.value = full
          }
        } catch { /* non-critical: completion still works via lazy resolver */ }
      }
    } catch {
      if (!isCurrent() || selectedConn.value !== connId || (selectedWorkbenchDb.value || undefined) !== db || (wb.activeSchema || undefined) !== schema) return
      schemaHintData.value = null
      registerSqlCompletion({ databases: backendDbOptions.value, tables: [] })
    }
  },
  { immediate: true }
)

// Bridges from TabStore for template compatibility
// const sql = computed(() => tabStore.activeTab?.sql ?? '')
const activeEditorTabMode = computed(() => tabStore.activeTab?.mode ?? 'query')
const isEditorQueryLikeMode = computed(() => activeEditorTabMode.value === 'query' || activeEditorTabMode.value === 'script')
const editorDataKind = computed<'sql' | 'mongo' | 'redis'>(() => {
  if (!isEditorQueryLikeMode.value) return 'sql'
  const dbType = activeConnObj.value?.dbType
  if (isRedisDbType(dbType)) return 'redis'
  if (isMongoDbType(dbType)) return 'mongo'
  return 'sql'
})
const isRedisEditorContext = computed(() => editorDataKind.value === 'redis')
const isMongoEditorContext = computed(() => editorDataKind.value === 'mongo')
const isNoSqlEditorContext = computed(() => isRedisEditorContext.value || isMongoEditorContext.value)
const editorToolbarText = computed(() => {
  if (isRedisEditorContext.value) {
    return {
      dbPlaceholder: '选择 DB',
      runCurrentTitle: '执行当前命令',
      runText: '执行',
      runAllTitle: '执行全部命令',
      runAllText: '全部执行',
      aiTitle: '自然语言生成 Redis 命令（Ctrl+K）',
      aiSub: '描述要查询或维护的 Key，AI 生成可执行命令',
      aiButton: 'AI 生成命令',
      explainLabel: 'AI 解释命令',
      optimizeLabel: 'AI 优化命令',
      rewriteLabel: 'AI 改写命令',
      scriptRunTitle: '执行 Redis 命令',
      appendLabel: 'Redis 命令',
      newTabLabel: 'AI 生成 Redis 命令',
      newTabSuccess: '已打开新的 Redis 命令窗口',
      emptyWarning: '请先输入或选中 Redis 命令'
    }
  }
  if (isMongoEditorContext.value) {
    return {
      dbPlaceholder: '选择数据库',
      runCurrentTitle: '执行当前脚本',
      runText: '执行',
      runAllTitle: '执行全部脚本',
      runAllText: '全部执行',
      aiTitle: '自然语言生成 MongoDB 脚本（Ctrl+K）',
      aiSub: '描述集合查询或聚合需求，AI 生成可执行脚本',
      aiButton: 'AI 生成脚本',
      explainLabel: 'AI 解释脚本',
      optimizeLabel: 'AI 优化脚本',
      rewriteLabel: 'AI 改写脚本',
      scriptRunTitle: '执行 MongoDB 脚本',
      appendLabel: 'MongoDB 脚本',
      newTabLabel: 'AI 生成 MongoDB 脚本',
      newTabSuccess: '已打开新的 MongoDB 脚本窗口',
      emptyWarning: '请先输入或选中 MongoDB 脚本'
    }
  }
  return {
    dbPlaceholder: '选择数据库',
    runCurrentTitle: translateOr('workbench.runCurrentTitle', '执行当前语句'),
    runText: translateOr('workbench.runCurrentBtn', '运行'),
    runAllTitle: translateOr('workbench.runAllTitle', '执行全部语句'),
    runAllText: translateOr('workbench.runAllBtn', '运行全部'),
    aiTitle: '自然语言生成 SQL（Ctrl+K）',
    aiSub: '在光标处插入 AI 注释，描述需求后运行',
    aiButton: translateOr('workbench.aiGenerateTitle', 'AI 生成 SQL'),
    explainLabel: translateOr('workbench.aiExplainSql', 'AI 解释 SQL'),
    optimizeLabel: translateOr('workbench.aiOptimizeSql', 'AI 优化 SQL'),
    rewriteLabel: translateOr('workbench.aiRewriteSql', 'AI 改写 SQL'),
    scriptRunTitle: '运行脚本',
    appendLabel: 'SQL',
    newTabLabel: 'AI 生成 SQL',
    newTabSuccess: '已打开新的 SQL 窗口',
    emptyWarning: '请先输入或选中 SQL'
  }
})
const emptyResult = (): WorkbenchBrowserResult => ({ breadcrumb: '', kind: 'grid', columns: [], rows: [] })
const resultState = computed(() => tabStore.activeTab?.resultState ?? emptyResult())
function isResultDbTypeReadOnly(dbType?: string): boolean {
  return isWorkbenchResultReadOnlyDbType(dbType, {
    hasSnapshot: databaseCapabilities.hasSnapshot,
    tableDataEditSupported: databaseCapabilities.supports(dbType, 'tableDataEdit'),
  })
}
const currentResultContext = computed(() => getWorkbenchResultContext(resultState.value, {
  dbType: activeConnObj.value?.dbType,
  database: tabStore.activeTab?.database,
  schema: tabStore.activeTab?.schemaName,
  readOnly: isResultDbTypeReadOnly(activeConnObj.value?.dbType)
}))
const isCurrentResultReadOnly = computed(() => (
  currentResultContext.value.readOnly || isResultDbTypeReadOnly(currentResultContext.value.dbType)
))
const resultSets = computed(() => tabStore.activeTab?.resultSets ?? [])
const activeResultSetIndex = computed(() => tabStore.activeTab?.activeResultSetIndex ?? 0)
const resultRuns = computed(() => tabStore.activeTab?.resultRuns ?? [])
const activeResultRunId = computed(() => tabStore.activeTab?.activeResultRunId)
const activeResultTab = computed({
  get: () => {
    const tab = tabStore.activeTab?.activeResultTab ?? 'data'
    return tab === 'messages' || tab === 'history' ? 'console' : tab
  },
  set: (v: string) => {
    const next = v === 'messages' || v === 'history' ? 'console' : v
    if (tabStore.activeTab) tabStore.updateTabResultUi(tabStore.activeTab.id, { activeResultTab: next })
  }
})
const dataViewMode = computed({
  get: () => tabStore.activeTab?.dataViewMode ?? 'grid',
  set: (v: 'grid' | 'tree' | 'json' | 'form') => { if (tabStore.activeTab) tabStore.updateTabResultUi(tabStore.activeTab.id, { dataViewMode: v }) }
})
const resultSearch = computed({
  get: () => tabStore.activeTab?.resultSearch ?? '',
  set: (v: string) => { if (tabStore.activeTab) tabStore.updateTabResultUi(tabStore.activeTab.id, { resultSearch: v }) }
})
const resultPage = computed({
  get: () => tabStore.activeTab?.resultPage ?? 1,
  set: (v: number) => { if (tabStore.activeTab) tabStore.updateTabResultUi(tabStore.activeTab.id, { resultPage: v }) }
})
const resultPageSize = computed({
  get: () => tabStore.activeTab?.resultPageSize ?? 100,
  set: (v: number) => { if (tabStore.activeTab) tabStore.updateTabResultUi(tabStore.activeTab.id, { resultPageSize: v }) }
})
const resultSort = computed({
  get: () => tabStore.activeTab?.resultSort ?? null,
  set: (v) => { if (tabStore.activeTab) tabStore.updateTabResultUi(tabStore.activeTab.id, { resultSort: v }) }
})
const showDataTab = computed(() => tabStore.activeTab?.showDataTab ?? false)
const showTableListTab = computed(() => tabStore.activeTab?.showTableListTab ?? false)

function resultHasContent(result: Partial<WorkbenchBrowserResult> | null | undefined): boolean {
  if (!result) return false
  return Boolean(
    result.breadcrumb ||
    result.subtitle ||
    result.code ||
    result.truncated ||
    result.maxRows != null ||
    result.totalRows != null ||
    result.hasErrors ||
    result.batchItems?.length ||
    result.columns?.length ||
    result.rows?.length
  )
}

const hasOutputPanelContent = computed(() => {
  const tab = tabStore.activeTab
  return Boolean(
    wb.running ||
    wb.currentRunningLog ||
    wb.lastExecution ||
    tab?.running ||
    tab?.lastExecution ||
    tab?.executionMessages?.length ||
    resultSets.value.length ||
    resultHasContent(resultState.value)
  )
})
const outputPanelEffectiveCollapsed = computed(() => !hasOutputPanelContent.value || outputPanelCollapsed.value)
const outputPanelVisible = computed(() => isEditorQueryLikeMode.value && hasOutputPanelContent.value && !outputPanelCollapsed.value)
const hasDirtyTabs = computed(() => tabStore.hasDirtyTabs)
function isTabDirty(tab: any) { return tabStore.isTabDirty(tab.id) }

function onActiveResultSetChange(index: number) {
  const tab = tabStore.activeTab
  if (!tab || !tab.resultSets?.[index]) return
  // 多语句的「结果 1/2/3」属于同一个结果运行内部，切换不新建运行
  tabStore.setActiveResultSetIndex(tab.id, index)
}

function onActiveResultRunChange(runId: string) {
  const tab = tabStore.activeTab
  if (!tab) return
  tabStore.setActiveResultRun(tab.id, runId)
}

function onCloseResultRun(runId: string) {
  const tab = tabStore.activeTab
  if (!tab) return
  if (!tabStore.removeResultRun(tab.id, runId)) {
    ElMessage.warning('执行中的结果标签不能关闭，请先停止执行')
  }
}

function onCloseOtherResultRuns(runId: string) {
  const tab = tabStore.activeTab
  if (!tab) return
  tabStore.removeOtherResultRuns(tab.id, runId)
}

function onCloseRightResultRuns(runId: string) {
  const tab = tabStore.activeTab
  if (!tab) return
  tabStore.removeRightResultRuns(tab.id, runId)
}

function onToggleResultRunPinned(runId: string) {
  const tab = tabStore.activeTab
  if (!tab) return
  tabStore.toggleResultRunPinned(tab.id, runId)
}

const TAB_MODE_ICONS: Record<string, string> = {
  query: 'sql', script: 'sql_console',
  data: 'page_data_grid', meta: 'details',
  ddl: 'sql', designer: 'tools', redis: 'database', redisTool: 'database', kafka: 'database', vector: 'database'
}
function isRedisCommandTab(tab: any): boolean {
  if (!tab || (tab.mode !== 'query' && tab.mode !== 'script') || !tab.connectionId) return false
  const conn = dsStore.dataSources.find((c: any) => Number(c.id) === Number(tab.connectionId))
  return isRedisDbType(conn?.dbType)
}
function tabDisplayMode(tab: any): string {
  if (tab?.mode === 'redisTool') return 'redis'
  return isRedisCommandTab(tab) ? 'redis' : tab.mode
}
function tabModeIcon(tab: any): string { return TAB_MODE_ICONS[tabDisplayMode(tab)] || '' }

/** Tab 短描述（图标后、标题前的 2-4 字标签），让用户一眼区分 tab 类型 */
const TAB_MODE_LABELS: Record<string, string> = {
  query: 'SQL', script: '脚本', data: '表数据',
  meta: '结构', ddl: 'DDL', designer: '表设计', redis: 'Redis', redisTool: 'Redis', vector: 'Vector'
}
function tabModeLabel(tab: any): string {
  const mode = tabDisplayMode(tab)
  if (mode === 'kafka') return 'Kafka'
  return TAB_MODE_LABELS[mode] || ''
}

const MODE_LABELS: Record<string, string> = {
  query: 'SQL 查询', script: 'SQL 脚本', data: '表数据',
  meta: '结构信息', ddl: 'DDL', designer: '表设计器', redis: 'Redis', redisTool: 'Redis', vector: '向量浏览'
}
function tabTooltip(tab: any): string {
  if (tab.localSqlRootPath && tab.localSqlRelativePath) {
    return localSqlFullPath(tab.localSqlRootPath, tab.localSqlRelativePath)
  }
  const mode = tabDisplayMode(tab)
  const parts = [mode === 'kafka' ? 'Kafka' : (MODE_LABELS[mode] || mode)]
  if (tab.connectionId) {
    const conn = dsStore.dataSources.find((c: any) => c.id === tab.connectionId)
    if (conn) parts.push(`${conn.dbType}@${conn.name}`)
  }
  if (tab.database) parts.push(tab.database)
  if (tab.schemaName) parts.push(`Schema ${tab.schemaName}`)
  if (tab.metaInfo) parts.push(`${tab.metaInfo.tableKey}.${tab.metaInfo.metaKey}`)
  if (tab.objectInfo) {
    const kindMap: Record<string, string> = { view: '视图', function: '函数', procedure: '存储过程', trigger: '触发器' }
    parts.push(`${kindMap[tab.objectInfo.objectKind] || tab.objectInfo.objectKind} ${tab.objectInfo.objectName}`)
  }
  if (tab.designerInfo?.tableName) parts.push(tab.designerInfo.tableName)
  if (tab.kafkaInfo) parts.push(tab.kafkaInfo.title)
  if (tab.vectorInfo) parts.push(tab.vectorInfo.title)
  return parts.join(' · ')
}

/** Helper to update resultState on the active tab via TabStore */
function setResultState(r: WorkbenchBrowserResult) {
  const tab = tabStore.activeTab
  if (tab) tabStore.updateTabResult(tab.id, r)
}

const resultGridColumns = computed(() =>
  resultState.value.columns.map(c => {
    const meta = resultState.value.columnMeta?.[c.prop]
    return {
      key: c.prop,
      title: c.label,
      width: c.width,
      minWidth: c.minWidth,
      sortable: true,
      dataType: c.dataType,
      comment: meta?.comment || undefined
    }
  })
)

const rawRowTotal = computed(() => {
  // 服务端分页时用 totalRows，客户端分页时用 rows.length
  if (resultState.value.serverPaginated && resultState.value.totalRows != null) {
    return resultState.value.totalRows
  }
  return (resultState.value.rows as unknown as Record<string, unknown>[]).length
})

/**
 * 结果栏总数文案与分页器 total 的共同输入。
 *
 * `loadedRows` 要算上前面几页：服务端分页时 rows 只有当前页，只报当前页行数的话
 * 翻到第 3 页反而显示"已加载 100 行"，分页器也会把总数算小。更进一步用高水位
 * （历次翻页的最大值）兜底：从第 13 页跳回第 1 页时页码不应回缩。
 */
const totalLabelState = computed<TotalLabelState>(() => {
  const pageRows = (resultState.value.rows as unknown as Record<string, unknown>[]).length
  // 总数未知时分页器 total 用「已加载高水位 + 1」（见 paginationTotal），
  // 高水位是历次翻页的最大 offset+行数 —— 翻回前面的页页码不会回缩。
  const loadedRows = resultState.value.serverPaginated
    ? Math.max(resultState.value.loadedHighWater ?? 0, (resultPage.value - 1) * resultPageSize.value + pageRows)
    : pageRows
  return {
    totalRows: resultState.value.totalRows,
    totalState: resultState.value.totalState ?? 'exact',
    loadedRows,
    countFailed: resultState.value.countFailed
  }
})

/** 总数未知或统计失败时，结果栏给出手动统计入口。 */
const canCountTotal = computed(() =>
  Boolean(resultState.value.serverPaginated && resultState.value.paginationSql)
  && (resultState.value.totalState === 'unknown' || resultState.value.countFailed === true)
)

/** 统计进行中，结果栏显示「正在统计总数…」并允许取消。 */
const countingTotal = computed(() => resultState.value.totalState === 'calculating')
const resultQueryMode = computed<ResultQueryMode>(() => resultState.value.queryContext?.mode || 'current-page')
const resultDatabaseFilters = computed(() => resultState.value.queryContext?.filters || [])
const resultDatabaseSorts = computed(() => resultState.value.queryContext?.sorts || [])

/** 发起统计时所在的 Tab；切走或关掉之后统计结果就不再写 UI 了。 */
let countTabId: string | null = null

const totalCount = useResultTotalCount({
  buildRequest: () => {
    const tab = tabStore.activeTab
    if (!tab || !resultState.value.serverPaginated || !resultState.value.paginationSql) return null
    const dataSourceId = Number(tab.connectionId || 0)
    if (!dataSourceId) return null
    countTabId = tab.id
    return {
      dataSourceId,
      databaseName: tab.database || undefined,
      schemaName: wb.activeSchema || undefined,
      sql: resultState.value.paginationSql,
      timeoutSecs: resolveQueryTimeoutSecs()
    }
  },
  currentTotalState: () => resultState.value.totalState ?? 'exact',
  applyTotal: patch => setResultState({ ...resultState.value, ...patch }),
  isStillCurrent: () => countTabId != null && countTabId === tabStore.activeTabId,
  autoEnabled: () => Boolean(ui.autoCalculateTotalRows)
})

/** 丢弃当前飞行中的统计：只断开响应处理，不改结果状态。 */
function discardCountTotal() {
  totalCount.discard()
  countTabId = null
}

function startCountTotal(opts: { manual?: boolean } = {}) {
  return totalCount.start(opts)
}

function startVisibleResultCount() {
  if (resultQueryMode.value === 'database') {
    const request = buildDatabaseResultRequest(resultDatabaseFilters.value, resultDatabaseSorts.value)
    if (request) return startDatabaseResultCount(request, resultDatabaseFilters.value, resultDatabaseSorts.value, { manual: true })
  }
  return startCountTotal({ manual: true })
}

function cancelCountTotal() {
  if (resultQueryMode.value === 'database' && databaseCountToken) {
    const token = databaseCountToken
    databaseCountToken = null
    void cancelSqlExecution(token.executionId).catch(() => undefined)
    token.abortController.abort()
    setResultState({ ...resultState.value, totalRows: undefined, totalState: 'unknown', countFailed: false, countExecutionId: undefined })
    return
  }
  return totalCount.cancel()
}


const filteredResultRows = computed(() => {
  const allRows = resultState.value.rows as unknown as Record<string, unknown>[]
  const q = resultSearch.value.trim().toLowerCase()
  const rows = q
    ? allRows.filter(r =>
        resultState.value.columns.some(c => {
          const v = r[c.prop]
          return v !== null && v !== undefined && String(v).toLowerCase().includes(q)
        })
      )
    : allRows
  if (!resultSort.value) return rows
  const { prop, order } = resultSort.value
  const factor = order === 'ascending' ? 1 : -1
  return [...rows].sort((a, b) => {
    const av = a[prop]
    const bv = b[prop]
    if (av === bv) return 0
    if (av === null || av === undefined) return 1
    if (bv === null || bv === undefined) return -1
    const an = Number(av)
    const bn = Number(bv)
    if (!Number.isNaN(an) && !Number.isNaN(bn)) return (an - bn) * factor
    return String(av).localeCompare(String(bv), 'zh-CN') * factor
  })
})

const displayedRowTotal = computed(() => {
  if (resultState.value.serverPaginated && resultState.value.totalRows != null) {
    return resultState.value.totalRows
  }
  return filteredResultRows.value.length
})

const pagedResultRows = computed(() => {
  // 服务端分页时行数据已经是当前页，直接返回
  if (resultState.value.serverPaginated) {
    return filteredResultRows.value
  }
  const start = (resultPage.value - 1) * resultPageSize.value
  return filteredResultRows.value.slice(start, start + resultPageSize.value)
})

function onResultSortChange(arg: { prop: string | null; order: 'ascending' | 'descending' | null }) {
  if (resultQueryMode.value === 'database') return
  if (!arg.prop || !arg.order) {
    resultSort.value = null
  } else {
    resultSort.value = { prop: arg.prop, order: arg.order }
  }
  resultPage.value = 1
}

function onResultQueryModeChange(mode: ResultQueryMode) {
  const context = resultState.value.queryContext
  if (!context || context.mode === mode) return
  resultSearch.value = ''
  resultSort.value = null
  setResultState({ ...resultState.value, queryContext: { ...context, mode } })
}

function buildSqlResultColumns(columns: string[] = [], columnTypes?: SqlResult['columnTypes']) {
  return columns.map(column => {
    const key = String(column)
    const type = columnTypes?.[key]
    return {
      prop: key,
      label: key,
      minWidth: 120,
      dataType: type?.typeName,
      jdbcType: type?.jdbcType,
      typeName: type?.typeName
    }
  })
}

function buildDatabaseResultRequest(
  filters = resultDatabaseFilters.value,
  sorts = resultDatabaseSorts.value,
  offset = 0,
  limit = resultPageSize.value,
  executionId?: string
): ResultQueryParams | null {
  const tab = tabStore.activeTab
  const context = resultState.value.queryContext
  const dataSourceId = Number(tab?.connectionId || 0)
  if (!tab || !context?.baseSql || !dataSourceId) return null
  const columnTypes = Object.fromEntries(resultState.value.columns.flatMap(column => {
    const typeName = column.typeName || column.dataType
    return column.jdbcType != null || typeName
      ? [[column.prop, { jdbcType: column.jdbcType, typeName }]]
      : []
  }))
  return {
    dataSourceId,
    databaseName: tab.database || undefined,
    schemaName: wb.activeSchema || undefined,
    baseSql: context.baseSql,
    columns: resultState.value.columns.map(column => column.prop),
    columnTypes,
    filters: filters.map(({ id: _id, ...rule }) => rule),
    sorts,
    offset,
    limit,
    executionId,
    timeoutSecs: resolveQueryTimeoutSecs()
  }
}

async function applyDatabaseResultQuery(payload: {
  filters: ResultDatabaseFilter[]
  sorts: ResultDatabaseSort[]
}) {
  const request = buildDatabaseResultRequest(payload.filters, payload.sorts, 0, resultPageSize.value)
  if (!request) return
  resultPage.value = 1
  resultSearch.value = ''
  resultSort.value = null
  await fetchDatabaseResultPage(request, payload.filters, payload.sorts)
}

async function clearDatabaseResultQuery() {
  const context = resultState.value.queryContext
  if (!context) return
  resultPage.value = 1
  resultSearch.value = ''
  resultSort.value = null
  if (!resultState.value.serverPaginated) {
    setResultState({ ...resultState.value, queryContext: { ...context, filters: [], sorts: [], previewSql: undefined, reason: undefined } })
    return
  }
  await fetchResultPage(1, resultPageSize.value, { clearDatabase: true })
}

/** 服务端分页：翻页时从服务端获取新数据 */
let fetchingPage = ref(false)
/** 当前正在飞行的翻页请求；用来丢弃被后续翻页取代的迟到响应。 */
let pageRunToken: RunToken | null = null
async function fetchResultPage(page: number, pageSize: number, opts: { clearDatabase?: boolean } = {}) {
  const tab = tabStore.activeTab
  if (!tab || !resultState.value.serverPaginated || !resultState.value.paginationSql) return
  if (!opts.clearDatabase && resultQueryMode.value === 'database') {
    const request = buildDatabaseResultRequest(
      resultDatabaseFilters.value,
      resultDatabaseSorts.value,
      (page - 1) * pageSize,
      pageSize
    )
    if (request) {
      await fetchDatabaseResultPage(request, resultDatabaseFilters.value, resultDatabaseSorts.value)
    }
    return
  }

  const dataSourceId = Number(tab.connectionId || 0)
  if (!dataSourceId) return

  const offset = (page - 1) * pageSize
  fetchingPage.value = true
  const token: RunToken = createRunToken('page')
  pageRunToken = token
  const runTimeout = createSqlRunTimeout(token)
  try {
    const res = await executeSelect({
      dataSourceId,
      databaseName: tab.database || undefined,
      schemaName: wb.activeSchema || undefined,
      sql: resultState.value.paginationSql,
      offset,
      limit: pageSize,
      executionId: token.executionId,
      timeoutSecs: resolveQueryTimeoutSecs()
    }, token.abortController.signal)
    // 连续翻页时慢的那一页可能后到：只认最后一次发起的翻页请求的响应。
    if (pageRunToken !== token || isStaleResult(token, res)) return
    if (res.success && String(res.sqlType || '').toUpperCase() === 'QUERY') {
      const cols = buildSqlResultColumns(res.columns || [], res.columnTypes)
      const data = (res.data || []) as any[]
      // 翻页前已拿到精确总数或正在统计（同一查询，翻页不改变总数）就沿用，
      // 不要因为这一页没带总数而退回"未知"、更不要把在飞的 COUNT 冲掉。
      const prevState = resultState.value.totalState
      const prevKeepable = prevState === 'exact' || prevState === 'estimated' || prevState === 'calculating'
      const page = resolvePageTotal(res, data.length)
      // 清除数据库筛选相当于换了查询条件，旧总数属于旧条件，不能沿用。
      const keepPrev = !opts.clearDatabase && prevKeepable && page.totalState === 'unknown'
      if (data) injectVirtualPk(data as any)
      const baseSql = resultState.value.queryContext?.baseSql || resultState.value.paginationSql
      setResultState({
        ...resultState.value,
        columns: cols,
        rows: data,
        totalRows: keepPrev ? resultState.value.totalRows : page.totalRows,
        totalState: keepPrev ? prevState : page.totalState,
        countFailed: keepPrev ? resultState.value.countFailed : false,
        countExecutionId: keepPrev ? resultState.value.countExecutionId : undefined,
        loadedHighWater: opts.clearDatabase
          ? offset + data.length
          : Math.max(resultState.value.loadedHighWater ?? 0, offset + data.length),
        serverPaginated: true,
        paginationSql: baseSql,
        queryContext: opts.clearDatabase ? {
          mode: 'current-page',
          baseSql,
          filters: [],
          sorts: [],
          supported: true
        } : resultState.value.queryContext
      })
      // 同一查询翻页不改变总数：在飞的统计让它跑完，不丢弃不重启；
      // 只有总数确实未知且没有在飞的统计时才补一次 COUNT（换 SQL/清筛选由各自入口丢弃旧统计）。
      if (!keepPrev || opts.clearDatabase) discardCountTotal()
      if (resultState.value.totalState === 'unknown' && !totalCount.isRunning()) {
        void startCountTotal()
      }
    }
  } catch (e: any) {
    if (pageRunToken !== token) return
    if (isAbortError(e) && !token.timedOut) return
    ElMessage.error(token.timedOut ? `查询超时（${Number(ui.queryTimeoutSec || 0)} 秒）` : '翻页查询失败: ' + (e?.message || '未知错误'))
  } finally {
    clearSqlRunTimeout(runTimeout)
    if (pageRunToken === token) {
      pageRunToken = null
      fetchingPage.value = false
    }
  }
}

async function fetchDatabaseResultPage(
  request: ResultQueryParams,
  filters: ResultDatabaseFilter[],
  sorts: ResultDatabaseSort[]
) {
  fetchingPage.value = true
  const token: RunToken = createRunToken('database-page')
  pageRunToken = token
  request.executionId = token.executionId
  const runTimeout = createSqlRunTimeout(token)
  try {
    const response = await queryResultPage(request, token.abortController.signal)
    if (pageRunToken !== token) return
    if (!response.supported) {
      setResultState({
        ...resultState.value,
        queryContext: {
          mode: 'database',
          baseSql: request.baseSql,
          filters,
          sorts,
          supported: false,
          reason: response.reason
        }
      })
      ElMessage.warning(response.reason || '当前 SQL 暂不支持数据库筛选/排序')
      return
    }
    const res = response.result
    if (!res || isStaleResult(token, res)) return
    if (!res.success || String(res.sqlType || '').toUpperCase() !== 'QUERY') {
      throw new Error(res.message || '数据库筛选查询失败')
    }
    const columns = buildSqlResultColumns(res.columns || [], res.columnTypes)
    const rows = normalizeSqlRows((res.data || []) as Record<string, unknown>[])
    injectVirtualPk(rows as any)
    const pageTotal = resolvePageTotal(res, rows.length)
    const sameDatabaseRules = resultQueryMode.value === 'database'
      && JSON.stringify(resultDatabaseFilters.value) === JSON.stringify(filters)
      && JSON.stringify(resultDatabaseSorts.value) === JSON.stringify(sorts)
    // 同一组筛选条件下翻页不改变总数：已精确或正在统计都沿用，
    // 不因这一页没带总数而退回"未知"、不把在飞的 COUNT 冲掉。
    const prevState = resultState.value.totalState
    const previousTotalKeepable = sameDatabaseRules
      && (prevState === 'exact' || prevState === 'estimated' || prevState === 'calculating')
    setResultState({
      ...resultState.value,
      columns,
      rows,
      totalRows: previousTotalKeepable ? resultState.value.totalRows : pageTotal.totalRows,
      totalState: previousTotalKeepable ? prevState : pageTotal.totalState,
      countFailed: previousTotalKeepable ? resultState.value.countFailed : false,
      countExecutionId: previousTotalKeepable ? resultState.value.countExecutionId : undefined,
      loadedHighWater: sameDatabaseRules
        ? Math.max(resultState.value.loadedHighWater ?? 0, (request.offset || 0) + rows.length)
        : (request.offset || 0) + rows.length,
      serverPaginated: true,
      paginationSql: request.baseSql,
      queryContext: {
        mode: 'database',
        baseSql: response.baseSql || request.baseSql,
        filters,
        sorts,
        filteredSql: response.filteredSql,
        sortedSql: response.sortedSql,
        pageSql: response.pageSql,
        previewSql: response.previewSql,
        supported: true
      }
    })
    resultPage.value = Math.floor((request.offset || 0) / Math.max(request.limit || 1, 1)) + 1
    if (!previousTotalKeepable) discardCountTotal()
    // 总数仍未知才补统计；在飞的同条件 COUNT（calculating 被沿用）不重启，
    // 条件变了走这里时 startDatabaseResultCount 自己会取消旧统计再发新的。
    if (resultState.value.totalState === 'unknown') {
      void startDatabaseResultCount(request, filters, sorts)
    }
  } catch (error: any) {
    if (pageRunToken !== token) return
    if (isAbortError(error) && !token.timedOut) return
    ElMessage.error(token.timedOut ? `查询超时（${Number(ui.queryTimeoutSec || 0)} 秒）` : error?.message || '数据库筛选查询失败')
  } finally {
    clearSqlRunTimeout(runTimeout)
    if (pageRunToken === token) {
      pageRunToken = null
      fetchingPage.value = false
    }
  }
}

let databaseCountToken: RunToken | null = null
async function startDatabaseResultCount(
  pageRequest: ResultQueryParams,
  filters: ResultDatabaseFilter[],
  sorts: ResultDatabaseSort[],
  opts: { manual?: boolean } = {}
) {
  if (!opts.manual && !ui.autoCalculateTotalRows) return
  if (databaseCountToken) {
    const previousToken = databaseCountToken
    databaseCountToken = null
    void cancelSqlExecution(previousToken.executionId).catch(() => undefined)
    previousToken.abortController.abort()
  }
  const token = createRunToken('database-count')
  databaseCountToken = token
  setResultState({ ...resultState.value, totalState: 'calculating', countFailed: false, countExecutionId: token.executionId })
  try {
    const response = await countResultRows({ ...pageRequest, offset: undefined, limit: undefined, executionId: token.executionId }, token.abortController.signal)
    if (databaseCountToken !== token || resultQueryMode.value !== 'database') return
    if (!response.supported || !response.result?.success) {
      setResultState({ ...resultState.value, totalRows: undefined, totalState: 'unknown', countFailed: Boolean(response.supported), countExecutionId: undefined })
      return
    }
    setResultState({
      ...resultState.value,
      totalRows: response.result.totalRows,
      totalState: response.result.totalState || 'exact',
      countFailed: false,
      countExecutionId: undefined,
      queryContext: { ...resultState.value.queryContext!, filters, sorts }
    })
  } catch (error) {
    if (databaseCountToken !== token || resultQueryMode.value !== 'database') return
    setResultState({ ...resultState.value, totalRows: undefined, totalState: 'unknown', countFailed: !isAbortError(error), countExecutionId: undefined })
  } finally {
    if (databaseCountToken === token) databaseCountToken = null
  }
}

function onResultPageChange(v: number) {
  resultPage.value = v
  if (resultState.value.serverPaginated) {
    fetchResultPage(v, resultPageSize.value)
  }
}

function onResultPageSizeChange(v: number) {
  resultPageSize.value = v
  resultPage.value = 1
  if (resultState.value.serverPaginated) {
    fetchResultPage(1, v)
  }
}

/**
 * 精确总数到位（统计完成，或点到幻影页后由不满页推导出总数）时，
 * 当前页可能已超出真实页数 —— 自动回收跳到最后一页并补取数，
 * 不让用户停在「页码越界的空页」上。
 */
watch(() => [resultState.value.totalState, resultState.value.totalRows] as const, () => {
  const total = resultState.value.totalRows
  if (!resultState.value.serverPaginated || !isTotalKnown(resultState.value.totalState) || total == null) return
  const maxPage = Math.max(1, Math.ceil(total / Math.max(resultPageSize.value, 1)))
  if (resultPage.value > maxPage) onResultPageChange(maxPage)
})

async function loadResultIdentityInfo(
  dataSourceId: number,
  databaseName: string | undefined,
  schemaName: string | undefined,
  tableName: string,
  columns: WorkbenchBrowserResult['columns']
): Promise<Pick<WorkbenchBrowserResult, 'columns' | 'primaryKeyColumns' | 'columnMeta'>> {
  let primaryKeyColumns: string[] = []
  let columnMeta: WorkbenchBrowserResult['columnMeta']
  let enrichedColumns = columns

  try {
    const detail = await getTableDetail(dataSourceId, tableName, databaseName, schemaName)
    primaryKeyColumns = (detail.columns || []).filter(column => column.primaryKey).map(column => column.columnName)
    columnMeta = {}
    const columnTypes = new Map<string, string>()
    for (const column of detail.columns || []) {
      columnMeta[column.columnName] = {
        nullable: column.nullable,
        dataType: column.dataType,
        comment: column.columnComment,
        autoIncrement: column.autoIncrement,
        ...(column.columnSize > 0 ? { maxLength: column.columnSize } : {})
      }
      columnTypes.set(column.columnName, column.dataType)
    }
    enrichedColumns = columns.map(column => ({
      ...column,
      dataType: columnTypes.get(column.prop) || column.dataType
    }))
  } catch { /* 未取得元数据时保持无可用行标识，结果必须只读 */ }

  if (primaryKeyColumns.length === 0) {
    try {
      const virtualKey = await getVirtualKey(dataSourceId, databaseName || '', tableName)
      if (virtualKey && !virtualKey.useAllColumns && virtualKey.columns?.length) {
        primaryKeyColumns = virtualKey.columns
      }
    } catch { /* 未取得显式虚拟键时保持无可用行标识 */ }
  }

  return { columns: enrichedColumns, primaryKeyColumns, columnMeta }
}

/** 获取当前结果集的表名和主键，若缺少主键则尝试从后端获取 */
async function ensurePrimaryKeyInfo(): Promise<{ tableName: string; pkCols: string[]; columnMeta?: Record<string, { nullable?: boolean; maxLength?: number; dataType?: string; comment?: string; autoIncrement?: boolean }> } | null> {
  const tableName = resultState.value.tableName
  if (!tableName) return null
  let pkCols = resultState.value.primaryKeyColumns || []
  let columnMeta = resultState.value.columnMeta as Record<string, { nullable?: boolean; maxLength?: number; dataType?: string; comment?: string; autoIncrement?: boolean }> | undefined
  if (pkCols.length === 0 || !columnMeta) {
    const dsId = Number(tabStore.activeTab?.connectionId || 0)
    const db = tabStore.activeTab?.database || ''
    if (dsId) {
      try {
        const detail = await getTableDetail(dsId, tableName, db || undefined, wb.activeSchema || undefined)
        pkCols = (detail.columns || []).filter(c => c.primaryKey).map(c => c.columnName)
        // 构建列元数据（类型、可空、长度）
        columnMeta = {}
        const colTypeMap = new Map<string, string>()
        for (const col of detail.columns || []) {
          const meta: { nullable?: boolean; maxLength?: number; dataType?: string; comment?: string; autoIncrement?: boolean } = {
            nullable: col.nullable,
            dataType: col.dataType,
            comment: col.columnComment,
            autoIncrement: col.autoIncrement
          }
          if (col.columnSize && col.columnSize > 0) meta.maxLength = col.columnSize
          columnMeta[col.columnName] = meta
          colTypeMap.set(col.columnName, col.dataType)
        }
        const enrichedColumns = resultState.value.columns.map(c => ({
          ...c,
          dataType: colTypeMap.get(c.prop) || c.dataType
        }))
        setResultState({ ...resultState.value, primaryKeyColumns: pkCols, columns: enrichedColumns, columnMeta })
      } catch { /* ignore */ }
    }
  }
  // 无主键时，检查用户是否保存过虚拟键配置
  if (pkCols.length === 0) {
    const dsId = Number(tabStore.activeTab?.connectionId || 0)
    const db = tabStore.activeTab?.database || ''
    if (dsId && tableName) {
      try {
        const vk = await getVirtualKey(dsId, db, tableName)
        if (vk && !vk.useAllColumns && vk.columns && vk.columns.length > 0) {
          pkCols = vk.columns
          setResultState({ ...resultState.value, primaryKeyColumns: pkCols })
        }
      } catch { /* ignore */ }
    }
  }
  return { tableName, pkCols, columnMeta }
}

/** 将常见数据库错误信息翻译为中文 */
function localizeDbError(msg: string): string {
  if (!msg) return '未知错误'
  const m = msg.toLowerCase()
  if (m.includes('duplicate entry')) return msg.replace(/Duplicate entry '(.*?)' for key '(.*?)'/i, "重复值 '$1' 违反了唯一约束 '$2'")
  if (m.includes('foreign key constraint fails')) return '外键约束失败：引用的记录不存在'
  if (m.includes('cannot be null')) return '必填字段不能为空'
  if (m.includes('incorrect integer value')) return msg.replace(/Incorrect integer value: '(.*?)' for column '(.*?)'/i, "列 '$2' 的值 '$1' 不是有效的整数")
  if (m.includes('incorrect datetime value')) return msg.replace(/Incorrect datetime value: '(.*?)' for column '(.*?)'/i, "列 '$2' 的值 '$1' 不是有效的日期时间")
  if (m.includes('data too long')) return msg.replace(/Data too long for column '(.*?)'/i, "列 '$1' 的数据长度超过限制")
  if (m.includes('out of range value')) return msg.replace(/Out of range value for column '(.*?)'/i, "列 '$1' 的值超出范围")
  if (m.includes('check constraint violation')) return 'CHECK 约束失败：值不满足条件'
  if (m.includes('cannot delete or update a parent row')) return '无法删除或更新父行：存在关联的子记录'
  if (m.includes('cannot add or update a child row')) return '无法新增或更新子行：引用的父记录不存在'
  return msg
}

/** 生成并执行 DML 的通用方法 */
async function executeDml(sql: string, action: string, schemaName?: string): Promise<boolean> {
  const dataSourceId = Number(tabStore.activeTab?.connectionId || 0)
  if (!dataSourceId) {
    ElMessage.warning('未选择连接')
    return false
  }
  const token: RunToken = createRunToken('dml')
  const runTimeout = createSqlRunTimeout(token)
  try {
    const res = await executeSql({
      dataSourceId,
      databaseName: tabStore.activeTab?.database || undefined,
      schemaName,
      sql,
      transactional: !ui.autoCommit,
      executionId: token.executionId,
      timeoutSecs: resolveQueryTimeoutSecs()
    }, token.abortController.signal)
    if (res.success) {
      ElMessage.success(`${action}成功`)
      return true
    } else {
      ElMessage.error(`${action}失败: ${localizeDbError(res.message)}`)
      return false
    }
  } catch (e: any) {
    ElMessage.error(token.timedOut ? `查询超时（${Number(ui.queryTimeoutSec || 0)} 秒）` : `${action}失败: ${localizeDbError(e?.message || '未知错误')}`)
    return false
  } finally {
    clearSqlRunTimeout(runTimeout)
  }
}

function ensureCurrentResultWritable(): boolean {
  if (!isCurrentResultReadOnly.value) return true
  ElMessage.info('当前数据库结果仅支持只读浏览')
  return false
}

function currentResultEditCapability() {
  return resolveResultEditCapability({
    viewType: resultState.value.viewType,
    dataKind: resultState.value.dataKind || (isNoSqlDbType(activeConnObj.value?.dbType) ? 'nosql' : 'relational'),
    readOnly: isCurrentResultReadOnly.value || Boolean(resultState.value.readOnly),
    tableName: resultState.value.tableName,
    primaryKeyColumns: resultState.value.primaryKeyColumns,
    resultColumns: resultState.value.columns.map(column => column.prop)
  })
}

function ensureCurrentResultRowsEditable(): boolean {
  const capability = currentResultEditCapability()
  if (capability.editable) return true
  ElMessage.info(capability.reason || '当前结果不可编辑')
  return false
}

function onDeleteResultRows(rows: Record<string, unknown>[]) {
  if (!ensureCurrentResultRowsEditable()) return
  const tableName = resultState.value.tableName
  const pkCols = resultState.value.primaryKeyColumns || []
  const resultSchema = currentResultContext.value.schema || undefined

  if (tableName) {
    // 生成 DELETE 语句并执行
    let fullSql: string
    try {
      fullSql = rows
        .map(row => generateDeleteSql(tableName, row as RowData, pkCols, activeConnObj.value?.dbType || 'MYSQL', resultSchema))
        .join('\n')
    } catch (error: unknown) {
      ElMessage.error(error instanceof Error ? error.message : '无法生成安全的行级 SQL')
      return
    }
    ElMessageBox({
      title: '确认删除',
      message: h('div', { class: 'commit-confirm-dialog' }, [
        h('div', { class: 'commit-summary' }, [
          h('div', { class: 'summary-item item-delete' }, [
            h('span', { class: 'summary-icon' }, '🗑️'),
            h('span', {}, `将删除 ${rows.length} 行数据`)
          ])
        ]),
        h('div', { class: 'commit-sql-label' }, '将执行以下 SQL：'),
        h('pre', { class: 'commit-sql-code' }, fullSql)
      ]),
      confirmButtonText: '执行删除',
      cancelButtonText: '取消',
      type: 'warning',
      customClass: 'commit-confirm-box',
      dangerouslyUseHTMLString: false
    }).then(async () => {
      const ok = await executeDml(fullSql, '删除', resultSchema)
      if (ok) {
        // 从本地结果中移除
        const set = new Set(rows as any[])
        setResultState({
          ...resultState.value,
          rows: (resultState.value.rows || []).filter((r: any) => !set.has(r))
        })
        resultPage.value = 1
      }
    }).catch(() => { /* 取消 */ })
  } else {
    // 无表名时仅本地删除
    const set = new Set(rows as any[])
    setResultState({
      ...resultState.value,
      rows: (resultState.value.rows || []).filter((r: any) => !set.has(r))
    })
    resultPage.value = 1
    ElMessage.success('已从结果中移除（本地）')
  }
}

function onInsertResultRow() {
  if (!ensureCurrentResultRowsEditable()) return
  const cols = (resultState.value.columns || []).map(c => c.prop)
  const next: Record<string, unknown> = { __rowStatus: 'inserted' as any }
  for (const k of cols) next[k] = null
  injectVirtualPk([next] as any)
  setResultState({
    ...resultState.value,
    rows: [next, ...(resultState.value.rows || [])]
  })
  if (tabStore.activeTab) tabStore.updateTabResultUi(tabStore.activeTab.id, { showDataTab: true })
  if (activeResultTab.value !== 'data') activeResultTab.value = 'data'
  resultPage.value = 1
}

/** 提交编辑变更（单元格修改 → UPDATE，新增行 → INSERT） */
async function onCommitChanges(payload: { updates: CellChange[]; inserts: Record<string, unknown>[]; deletes: Record<string, unknown>[] }) {
  if (!ensureCurrentResultRowsEditable()) return
  const { updates, inserts, deletes } = payload
  if (!updates.length && !inserts.length && !deletes.length) return

  const info = await ensurePrimaryKeyInfo()
  if (!info) {
    ElMessage.info('当前结果无表名信息，无法生成 DML')
    return
  }

  const { tableName, pkCols, columnMeta } = info
  const dbType = activeConnObj.value?.dbType || 'MYSQL'
  const resultSchema = currentResultContext.value.schema || undefined

  // ========== 无主键表编辑确认 ==========
  if (pkCols.length === 0 && (updates.length > 0 || deletes.length > 0)) {
    const dsId = Number(tabStore.activeTab?.connectionId || 0)
    const db = tabStore.activeTab?.database || ''
    // 检查是否已有虚拟键配置
    let vkConfig = null
    if (dsId && tableName) {
      try { vkConfig = await getVirtualKey(dsId, db, tableName) } catch { /* ignore */ }
    }
    // 没有配置时才弹窗
    if (!vkConfig) {
      const needsWhere = updates.length + deletes.length
      const rememberRef = ref(false)
      try {
        await ElMessageBox({
          title: '无主键表编辑警告',
          message: h('div', {}, [
            h('p', {}, `表 ${tableName} 没有主键，${needsWhere > 1 ? '这些' : '这条'} UPDATE/DELETE 将使用所有列的当前值作为 WHERE 条件来定位行，可能无法精确匹配到唯一一行。`),
            h('p', { style: 'margin-top:8px;color:#999;font-size:12px' }, '建议：为表添加主键，或在结构面板中定义虚拟主键。'),
            h('div', { style: 'margin-top:16px' }, [
              h(ElCheckbox, {
                modelValue: rememberRef.value,
                'onUpdate:modelValue': (v: any) => { rememberRef.value = Boolean(v) }
              }, () => '记住我的选择（使用所有列作为条件，后续不再询问）')
            ])
          ]),
          confirmButtonText: '使用所有列继续',
          cancelButtonText: '取消',
          type: 'warning'
        })
        // 用户确认且勾选了记住
        if (rememberRef.value && dsId && tableName) {
          try {
            await saveVirtualKey(dsId, db, tableName, { useAllColumns: true })
          } catch (e) { console.warn('保存虚拟键配置失败', e) }
        }
      } catch {
        return // 用户取消
      }
    }
  }

  // ========== 提交前数据校验 ==========
  const errors: string[] = []
  for (const row of inserts) {
    for (const [colName, value] of Object.entries(row)) {
      if (colName.startsWith('__')) continue
      const meta = columnMeta?.[colName]
      if (!meta) continue

      // 1. 必填列校验（NOT NULL 且值为 null/undefined/''）
      if (!meta.autoIncrement && meta.nullable === false && (value === null || value === undefined || value === '')) {
        errors.push(`列 "${colName}" 不能为空`)
      }

      // 2. JSON 格式校验
      const dt = (meta.dataType || '').toUpperCase()
      if (dt.includes('JSON') && value !== null && value !== undefined && value !== '') {
        try { JSON.parse(String(value)) } catch {
          errors.push(`列 "${colName}" 的 JSON 格式不合法`)
        }
      }

      // 3. 字符串长度校验
      if (meta.maxLength && typeof value === 'string' && value.length > meta.maxLength) {
        errors.push(`列 "${colName}" 长度超过限制（最大 ${meta.maxLength} 字符）`)
      }
    }
  }

  if (errors.length) {
    ElMessageBox.alert(errors.slice(0, 10).join('\n'), '数据校验失败', { type: 'warning', confirmButtonText: '知道了' })
    return
  }

  const sqls: string[] = []
  try {
    // INSERTs
    for (const row of inserts) {
      const insertRow = Object.fromEntries(
        Object.entries(row).filter(([colName, value]) => {
          const meta = columnMeta?.[colName]
          return !(meta?.autoIncrement && (value === null || value === undefined || value === ''))
        })
      )
      const sql = generateInsertSql(tableName, insertRow as RowData, dbType, resultSchema)
      if (sql) sqls.push(sql)
    }

    // UPDATEs
    if (updates.length) {
      sqls.push(...generateUpdateSqlsFromChanges(tableName, updates, pkCols, dbType, resultSchema))
    }

    // DELETEs
    for (const row of deletes) {
      const sql = generateDeleteSql(tableName, row as RowData, pkCols, dbType, resultSchema)
      if (sql) sqls.push(sql)
    }
  } catch (error: unknown) {
    ElMessage.error(error instanceof Error ? error.message : '无法生成安全的行级 SQL')
    return
  }

  const fullSql = sqls.join('\n')
  if (!fullSql.trim()) {
    ElMessage.warning('没有可提交的变更（新增行未填写任何值）')
    return
  }
  try {
    await ElMessageBox({
      title: '确认提交修改',
      message: h('div', { class: 'commit-confirm-dialog' }, [
        h('div', { class: 'commit-summary' }, [
          inserts.length > 0 && h('div', { class: 'summary-item item-insert' }, [
            h('span', { class: 'summary-icon' }, '➕'),
            h('span', {}, `${inserts.length} 行新增`)
          ]),
          updates.length > 0 && h('div', { class: 'summary-item item-update' }, [
            h('span', { class: 'summary-icon' }, '✏️'),
            h('span', {}, `${updates.length} 处修改`)
          ]),
          deletes.length > 0 && h('div', { class: 'summary-item item-delete' }, [
            h('span', { class: 'summary-icon' }, '🗑️'),
            h('span', {}, `${deletes.length} 行删除`)
          ])
        ].filter(Boolean)),
        h('div', { class: 'commit-sql-label' }, '将执行以下 SQL：'),
        h('pre', { class: 'commit-sql-code' }, fullSql)
      ]),
      confirmButtonText: '执行',
      cancelButtonText: '取消',
      type: 'warning',
      customClass: 'commit-confirm-box',
      dangerouslyUseHTMLString: false
    })
  } catch {
    return // 取消
  }

  const ok = await executeDml(fullSql, '提交', resultSchema)
  if (ok) {
    // 清除 OutputPanel 的编辑状态并关闭预览抽屉
    outputPanelRef.value?.clearEditState?.()
    outputPanelRef.value?.closeChangesDrawer?.()
    // 清除行状态标记并移除已删除行
    const rows = resultState.value.rows || []
    for (const row of rows) {
      if ((row as any).__rowStatus) delete (row as any).__rowStatus
    }
    setResultState({
      ...resultState.value,
      rows: rows.filter((r: any) => !deletes.includes(r))
    })
    // 刷新数据
    if (resultState.value.paginationSql) {
      await fetchResultPage(resultPage.value, resultPageSize.value)
    } else {
      runFromEditor('all')
    }
  }
}

function onDuplicateResultRows(rows: Record<string, unknown>[]) {
  if (!ensureCurrentResultRowsEditable() || !rows.length) return
  const pkCols = resultState.value.primaryKeyColumns || []
  const clones = rows.map(r => {
    const clone: Record<string, unknown> = { ...(r as any), __rowStatus: 'inserted' }
    clearPrimaryKeyValues(clone, pkCols)
    delete clone.__vpk // 清除虚拟主键，让新行获得独立标识
    return clone
  })
  setResultState({
    ...resultState.value,
    rows: [...clones, ...(resultState.value.rows || [])]
  })
  resultPage.value = 1
  ElMessage.success(`已克隆 ${rows.length} 行，请编辑后提交`)
}

function onRevertInserts() {
  setResultState({
    ...resultState.value,
    rows: (resultState.value.rows || []).filter((r: any) => r.__rowStatus !== 'inserted')
  })
}

function onImportResult(payload: { columns: Array<{ prop: string; label: string; width?: number; minWidth?: number }>; rows: Record<string, unknown>[] }) {
  if (!ensureCurrentResultRowsEditable()) return
  const markedRows = payload.rows.map(r => ({ ...r, __rowStatus: 'inserted' }))
  injectVirtualPk(markedRows as any)
  setResultState({
    ...resultState.value,
    kind: 'grid',
    columns: payload.columns,
    rows: markedRows as any
  })
  if (tabStore.activeTab) tabStore.updateTabResultUi(tabStore.activeTab.id, { showDataTab: true })
  if (activeResultTab.value !== 'data') activeResultTab.value = 'data'
  resultSearch.value = ''
  resultSort.value = null
  resultPage.value = 1
  ElMessage.success(`已导入 ${payload.rows.length} 行，请点击「提交修改」写入数据库`)
}

async function onSaveTableStructure(payload: { dbName?: string; tableKey?: string; rows: Record<string, unknown>[]; sql?: string }) {
  if (!ensureCurrentResultWritable()) return
  setResultState({
    ...resultState.value,
    rows: payload.rows as any
  })
  const sql = payload.sql
  if (!sql) return
  try {
    await ElMessageBox.confirm(
      `将执行以下 DDL：\n\n${sql}`,
      '确认执行结构变更',
      { confirmButtonText: '执行', cancelButtonText: '取消', type: 'warning' }
    )
  } catch { return }
  const ok = await executeDml(sql, '结构变更', wb.activeSchema || undefined)
  if (ok) {
    const dsId = Number(tabStore.activeTab?.connectionId || 0)
    const db = payload.dbName || tabStore.activeTab?.database || ''
    if (dsId && payload.tableKey) {
      try {
        const detail = await getTableDetail(dsId, payload.tableKey, db || undefined, wb.activeSchema || undefined)
        const rows = (detail.columns || []).map((c, i) => {
          let dt = c.dataType
          if (c.columnSize) {
            dt = c.decimalDigits != null ? `${c.dataType}(${c.columnSize},${c.decimalDigits})` : `${c.dataType}(${c.columnSize})`
          }
          return {
            column_name: c.columnName,
            ordinal: i + 1,
            data_type: dt,
            nullable: c.nullable ? 'YES' : 'NO',
            column_key: c.primaryKey ? 'PRI' : '',
            extra: c.autoIncrement ? 'auto_increment' : '',
            def: c.defaultValue ?? '',
            comment: c.columnComment || ''
          }
        })
        setResultState({
          ...resultState.value,
          rows: rows as any
        })
      } catch { /* ignore refresh failure */ }
    }
  }
}

function showCreateSql(kind: string | undefined, name: string | undefined): string | null {
  const n = String(name || '').trim()
  if (!n) return null
  const dbType = activeConnObj.value?.dbType || 'MYSQL'
  const upper = dbType.toUpperCase().replace(/[\s_-]/g, '')
  const q = quoteIdentifier(n, dbType)
  const isMysql = ['MYSQL', 'MARIADB', 'TIDB', 'OCEANBASE', 'DORIS', 'STARROCKS'].includes(upper)
  if (isMysql) {
    if (kind === 'view') return `SHOW CREATE VIEW ${q};`
    if (kind === 'function') return `SHOW CREATE FUNCTION ${q};`
    if (kind === 'procedure') return `SHOW CREATE PROCEDURE ${q};`
    if (kind === 'trigger') return `SHOW CREATE TRIGGER ${q};`
  }
  // PostgreSQL / openGauss / CockroachDB 等使用 pg_get_viewdef / pg_get_functiondef
  const isPg = ['POSTGRESQL', 'POSTGRES', 'PGSQL', 'GREENPLUM', 'OPENGAUSS', 'COCKROACHDB', 'GAUSSDB', 'KINGBASE', 'KINGBASEES'].includes(upper)
  if (isPg) {
    if (kind === 'view') return `SELECT pg_get_viewdef(${q}::regclass, true) AS ddl;`
    if (kind === 'function' || kind === 'procedure') return `SELECT pg_get_functiondef(${q}::regproc) AS ddl;`
    const escapedN = n.replace(/'/g, "''")
    if (kind === 'trigger') return `SELECT pg_get_triggerdef(oid) AS ddl FROM pg_trigger WHERE tgname = '${escapedN}';`
  }
  // Oracle / DM 使用 DBMS_METADATA
  if (upper === 'ORACLE' || upper === 'DM' || upper === 'DAMENG') {
    const oraKind = kind === 'view' ? 'VIEW' : kind === 'function' ? 'FUNCTION' : kind === 'procedure' ? 'PROCEDURE' : kind === 'trigger' ? 'TRIGGER' : null
    const escapedN = n.replace(/'/g, "''")
    if (oraKind) return `SELECT DBMS_METADATA.GET_DDL('${oraKind}', '${escapedN.toUpperCase()}') AS ddl FROM DUAL;`
  }
  // SQL Server 使用 sp_helptext
  if (upper === 'SQLSERVER' || upper === 'MSSQL') {
    if (kind === 'view' || kind === 'function' || kind === 'procedure' || kind === 'trigger') {
      const escapedN = n.replace(/'/g, "''")
      return `EXEC sp_helptext '${escapedN}';`
    }
  }
  return null
}

function pickCreateText(rows: Array<Record<string, any>>): string {
  const r0 = rows?.[0]
  if (!r0) return ''
  const keys = Object.keys(r0)
  const k =
    keys.find(x => /^Create /i.test(x)) ||
    keys.find(x => x.toLowerCase().includes('create')) ||
    keys.find(x => x.toLowerCase().includes('ddl')) ||
    ''
  if (!k) return ''
  return String((r0 as any)[k] ?? '').trim()
}

async function onRefreshDbObjectDdl(payload: { dbName?: string; objectKind?: string; objectName?: string }) {
  const sql = showCreateSql(payload.objectKind, payload.objectName)
  if (!sql) {
    ElMessage.warning('该对象不支持刷新 DDL')
    return
  }
  const dataSourceId = Number(wb.activeConnection?.id || selectedConn.value || 0)
  if (!dataSourceId) {
    ElMessage.warning('未选择连接')
    return
  }
  const tabId = tabStore.activeTabId!
  tabStore.setTabRunning(tabId, true)
  wb.syncFromTabStore()
  wb.clearExecution()
  const startedAt = Date.now()
  wb.setRunningLog({
    sql,
    sqlPreview: sql.slice(0, 240),
    startedAt,
    connectionName: wb.activeConnection?.name,
    database: payload.dbName || wb.activeDatabase
  })
  try {
    const res = await executeSql({ dataSourceId, databaseName: payload.dbName, schemaName: wb.activeSchema || undefined, sql })
    const finishedAt = Date.now()
    const elapsedMs = Number(res.executionTime || 0) || finishedAt - startedAt
    if (!res.success) {
      tabStore.setTabRunning(tabId, false)
      tabStore.setTabLastExecution(tabId, { elapsedMs, rowCount: 0, success: false, finishedAt, error: res.message || '刷新失败', sqlPreview: sql.slice(0, 200) })
      wb.syncFromTabStore()
      wb.recordExecution({ elapsedMs, rowCount: 0, success: false, finishedAt, error: res.message || '刷新失败', sqlPreview: sql.slice(0, 200) })
      wb.setRunningLog(null)
      ElMessage.error(res.message || '刷新失败')
      return
    }
    const ddl = pickCreateText(res.data || [])
    setResultState({
      ...resultState.value,
      kind: 'code',
      viewType: 'dbObject',
      dbName: payload.dbName,
      objectKind: payload.objectKind as any,
      objectName: payload.objectName,
      code: ddl || `-- SHOW CREATE 返回为空\n${sql}`
    })
    tabStore.setTabRunning(tabId, false)
    tabStore.setTabLastExecution(tabId, { elapsedMs, rowCount: Number(res.rowCount || 0) || 1, success: true, finishedAt, sqlPreview: sql.slice(0, 200) })
    wb.syncFromTabStore()
    wb.recordExecution({ elapsedMs, rowCount: Number(res.rowCount || 0) || 1, success: true, finishedAt, sqlPreview: sql.slice(0, 200) })
    wb.setRunningLog(null)
    ElMessage.success('已刷新')
  } catch (e: any) {
    const finishedAt = Date.now()
    const elapsedMs = finishedAt - startedAt
    const msg = e?.message || '刷新失败'
    tabStore.setTabRunning(tabId, false)
    tabStore.setTabLastExecution(tabId, { elapsedMs, rowCount: 0, success: false, finishedAt, error: msg, sqlPreview: sql.slice(0, 200) })
    wb.syncFromTabStore()
    wb.recordExecution({ elapsedMs, rowCount: 0, success: false, finishedAt, error: msg, sqlPreview: sql.slice(0, 200) })
    wb.setRunningLog(null)
    ElMessage.error(msg)
  }
}

async function onApplyDbObjectDdl(payload: { dbName?: string; objectKind?: string; objectName?: string; ddl: string }) {
  if (!ensureCurrentResultWritable()) return
  const ddl = String(payload.ddl || '').trim()
  if (!ddl) {
    ElMessage.warning('DDL 为空')
    return
  }
  const dataSourceId = Number(wb.activeConnection?.id || selectedConn.value || 0)
  if (!dataSourceId) {
    ElMessage.warning('未选择连接')
    return
  }
  const tabId = tabStore.activeTabId!
  tabStore.setTabRunning(tabId, true)
  wb.syncFromTabStore()
  wb.clearExecution()
  const startedAt = Date.now()
  wb.setRunningLog({
    sql: ddl,
    sqlPreview: ddl.slice(0, 240),
    startedAt,
    connectionName: wb.activeConnection?.name,
    database: payload.dbName || wb.activeDatabase
  })
  try {
    const res = await executeSql({ dataSourceId, databaseName: payload.dbName, schemaName: wb.activeSchema || undefined, sql: ddl })
    const finishedAt = Date.now()
    const elapsedMs = Number(res.executionTime || 0) || finishedAt - startedAt
    if (!res.success) {
      tabStore.setTabRunning(tabId, false)
      tabStore.setTabLastExecution(tabId, { elapsedMs, rowCount: 0, success: false, finishedAt, error: res.message || '保存失败', sqlPreview: ddl.slice(0, 200) })
      wb.syncFromTabStore()
      wb.recordExecution({ elapsedMs, rowCount: 0, success: false, finishedAt, error: res.message || '保存失败', sqlPreview: ddl.slice(0, 200) })
      wb.setRunningLog(null)
      ElMessage.error(res.message || '保存失败')
      return
    }
    setResultState({
      ...resultState.value,
      kind: 'code',
      viewType: 'dbObject',
      dbName: payload.dbName,
      objectKind: payload.objectKind as any,
      objectName: payload.objectName,
      code: ddl
    })
    tabStore.setTabRunning(tabId, false)
    tabStore.setTabLastExecution(tabId, { elapsedMs, rowCount: Number(res.updateCount || 0) || 0, success: true, finishedAt, sqlPreview: ddl.slice(0, 200) })
    wb.syncFromTabStore()
    wb.recordExecution({ elapsedMs, rowCount: Number(res.updateCount || 0) || 0, success: true, finishedAt, sqlPreview: ddl.slice(0, 200) })
    wb.setRunningLog(null)
    ElMessage.success('已保存')
  } catch (e: any) {
    const finishedAt = Date.now()
    const elapsedMs = finishedAt - startedAt
    const msg = e?.message || '保存失败'
    tabStore.setTabRunning(tabId, false)
    tabStore.setTabLastExecution(tabId, { elapsedMs, rowCount: 0, success: false, finishedAt, error: msg, sqlPreview: ddl.slice(0, 200) })
    wb.syncFromTabStore()
    wb.recordExecution({ elapsedMs, rowCount: 0, success: false, finishedAt, error: msg, sqlPreview: ddl.slice(0, 200) })
    wb.setRunningLog(null)
    ElMessage.error(msg)
  }
}

function openSqlInNewTab(
  sqlText: string,
  title = 'AI SQL',
  context?: { connectionId?: number | null; database?: string; schemaName?: string }
) {
  const tab = tabStore.createTab({
    mode: 'query',
    sql: sqlText,
    connectionId: context?.connectionId ?? selectedConn.value,
    database: context?.database ?? selectedWorkbenchDb.value,
    schemaName: context?.schemaName ?? selectedWorkbenchSchema.value ?? undefined,
    title
  })
  // Create Monaco model for the new tab
  const model = getOrCreateModel(tab.modelUri, tab.sql)
  if (sqlEditor) sqlEditor.setModel(model)
  layoutSqlEditor()
  nextTick(() => highlightInsertedSql(1, sqlText))
  return tab
}

/**
 * 打开过程 / 函数参数化调用对话框（P0-C）。
 * 这里只收集上下文，参数元数据加载与 SQL 生成都在 RoutineExecutionDialog 内部完成，
 * 避免继续在 WorkbenchView 里堆积调用逻辑。
 */
function openRoutineExecutionDialog(node: NavNode, kind: 'function' | 'procedure', dbType: string) {
  routineExecNode.value = node
  routineExecCtx.value = {
    dataSourceId: node.connId ?? selectedConn.value ?? null,
    dbType,
    databaseName: node.dbName ?? node.parentDbName ?? selectedWorkbenchDb.value ?? '',
    schemaName: node.schemaName ?? '',
    packageName: node.packageName ?? '',
    // Package 成员的展示名含 FUNCTION/PROCEDURE 与签名，参数 API 必须用真实对象名。
    routineName: node.objectInfo?.name ?? node.name ?? '',
    subprogramId: node.subprogramId,
    overload: node.overload,
    argSignature: node.objectInfo?.signature || undefined,
    objectKind: kind
  }
  routineExecVisible.value = true
}

/** 对话框「执行」：先落到新 Tab 再执行，保证执行历史与结果区行为和手写 SQL 一致 */
async function onRoutineExecute(sql: string) {
  const node = routineExecNode.value
  if (!node) return
  openRoutineInvokeTab(sql, node)
  await nextTick()
  await runSql(sql, 'all')
}

function onRoutineOpenInEditor(sql: string) {
  const node = routineExecNode.value
  if (!node) return
  openRoutineInvokeTab(sql, node)
  ElMessage.info('已插入调用 SQL，确认参数后可执行')
}

function openRoutineInvokeTab(sqlText: string, node: NavNode) {
  const titlePrefix = node.objectKind === 'procedure' ? '执行' : '调用'
  const tab = tabStore.createTab({
    mode: 'query',
    sql: sqlText,
    connectionId: node.connId || selectedConn.value,
    database: node.dbName ?? node.parentDbName ?? selectedWorkbenchDb.value,
    schemaName: node.schemaName,
    title: `${titlePrefix} ${node.name}`
  })
  const model = getOrCreateModel(tab.modelUri, tab.sql)
  if (sqlEditor) sqlEditor.setModel(model)
  layoutSqlEditor()
}

function runFromLog(sql: string) {
  if (!sqlEditor) return
  sqlEditor.setValue(sql)
  const tab = tabStore.activeTab
  if (tab) tabStore.updateTabSql(tab.id, sql)
  runFromEditor('all')
}

watch(resultSearch, () => {
  resultPage.value = 1
})
watch(activeResultTab, v => localStorage.setItem('workbench.activeResultTab', v))
watch(
  () => tabStore.activeTab?.resultState,
  () => {
    if (tabStore.activeTab) {
      tabStore.updateTabResultUi(tabStore.activeTab.id, {
        resultSearch: '',
        resultPage: 1,
        resultSort: null
      })
    }
  }
)
const aiPrompt = ref('')
const aiGenerating = ref(false)
const aiAttachEditor = ref(true)
const aiChatListEl = ref<HTMLElement>()
const inlineAiGenerating = ref(false)
const aiFixDialogVisible = ref(false)
const aiFixLoading = ref(false)
const aiFixResult = ref<AiFixResult | null>(null)
const aiFixErrorMessage = ref('')
const aiFixRequestError = ref('')
const aiOptimizeDialogVisible = ref(false)
const aiOptimizeLoading = ref(false)
const aiOptimizeResult = ref<OptimizeSqlResult | null>(null)
const aiOptimizeExplanationHtml = computed(() => renderSafeMarkdown(aiOptimizeResult.value?.explanation || ''))
const aiDesignDialogVisible = ref(false)
const aiDesignLoading = ref(false)
const aiDesignResult = ref<DesignTableResult | null>(null)
const aiDesignPrompt = ref('')
const aiInlineEnabled = inlineCompletionEnabled
const AI_SELECTION_TOOLBAR_STORAGE_KEY = 'workbench.aiSelectionToolbarEnabled'
const aiSelectionToolbarEnabled = ref(localStorage.getItem(AI_SELECTION_TOOLBAR_STORAGE_KEY) === 'true')
const activeAiPromptMode = ref<'generate-sql' | 'design-table' | null>(null)

// AI Quick Response Card state
const aiQuickResponseVisible = ref(false)
const aiQuickActionType = ref<'explain' | 'optimize' | 'rewrite' | 'risk'>('explain')
const aiQuickResponseContent = ref('')
const aiQuickResponseLoading = ref(false)
const aiQuickPendingSql = ref('')

const promptBarContext = computed(() => ({
  dataSourceId: Number(selectedConn.value || 0) || undefined,
  dataSourceName: activeConnObj.value?.name || undefined,
  databaseName: selectedWorkbenchDb.value || undefined,
  schemaName: wb.activeSchema || undefined,
  dbType: activeConnObj.value?.dbType || undefined,
  currentSql: sqlEditor?.getValue() || tabStore.activeTab?.sql || '',
  schemaContext: buildInlineAiSchemaContext()
}))
let currentAiStreamCtrl: AbortController | null = null
let aiGenerationToken = 0
let aiResponseRunSequence = 0
let aiWorkbenchMounted = true

interface AiResponseRunContext {
  connectionId: number
  database: string
  /** 空字符串表示发送时明确未选 Schema，不能被之后的活动 Schema 补上。 */
  schemaName: string
  dbType?: string
  tabId: string
  currentSql: string
  resultSummary: string
  errorSummary: string
  selectedObject: string
}

const aiResponseRunContexts = new Map<string, Readonly<AiResponseRunContext>>()

function stringifyAiContextValue(value: unknown): string {
  try {
    return JSON.stringify(value, (_key, item) => typeof item === 'bigint' ? item.toString() : item)
  } catch {
    return String(value ?? '')
  }
}

function freezeAiResultSummary(): string {
  const columns = resultGridColumns.value.map((column: any) => String(column.key || column.title || '')).filter(Boolean)
  if (!columns.length && !resultState.value.rows?.length) return ''
  return stringifyAiContextValue({
    rowCount: resultState.value.totalRows ?? displayedRowTotal.value ?? resultState.value.rows?.length ?? 0,
    columns,
    rows: (resultState.value.rows || []).slice(0, 10)
  })
}

function freezeAiErrorSummary(): string {
  if (resultState.value.code) return String(resultState.value.code)
  const failedMessage = [...(tabStore.activeTab?.executionMessages || [])].reverse().find(item => !item.success)
  if (failedMessage?.message) return String(failedMessage.message)
  return tabStore.activeTab?.lastExecution?.error ? String(tabStore.activeTab.lastExecution.error) : ''
}

function freezeAiSelectedObject(database: string, schemaName: string): string {
  const scopedNode = scopeNodeToExecutionContext(toolContextNode.value, selectedConn.value, database)
  const objectName = resultState.value.tableName
    || resultState.value.objectName
    || scopedNode?.tableKey
    || scopedNode?.name
    || ''
  return objectName ? [database, schemaName, objectName].filter(Boolean).join('.') : ''
}

function freezeAiResponseRunContext(): Readonly<AiResponseRunContext> {
  const tab = tabStore.activeTab
  const connectionId = Number(tab?.connectionId ?? selectedConn.value ?? 0)
  const connection = connections.value.find(item => item.id === connectionId)
  const database = tab ? (tab.database ?? '') : (selectedWorkbenchDb.value ?? '')
  const schemaName = tab ? (tab.schemaName ?? '') : (selectedWorkbenchSchema.value ?? '')
  return Object.freeze({
    connectionId,
    database,
    schemaName,
    dbType: connection?.dbType,
    tabId: tab?.id || '',
    currentSql: sqlEditor?.getValue() ?? tab?.sql ?? '',
    resultSummary: freezeAiResultSummary(),
    errorSummary: freezeAiErrorSummary(),
    selectedObject: freezeAiSelectedObject(database, schemaName)
  })
}

function responseScope(context: Readonly<AiResponseRunContext>): AiResponseScope {
  return {
    connectionId: context.connectionId,
    database: context.database,
    schemaName: context.schemaName,
    dbType: context.dbType,
    workbenchTabId: context.tabId
  }
}

function nextAiResponseRunId(): string {
  aiResponseRunSequence += 1
  return `workbench-ai-${Date.now()}-${aiResponseRunSequence}`
}

function rememberAiResponseRunContext(runId: string | undefined, context: Readonly<AiResponseRunContext> | null) {
  if (!runId || !context) return
  aiResponseRunContexts.set(runId, context)
  if (aiResponseRunContexts.size > 200) {
    const oldest = aiResponseRunContexts.keys().next().value
    if (oldest) aiResponseRunContexts.delete(oldest)
  }
}

function responseRunContext(message: AiChatMessage): Readonly<AiResponseRunContext> | null {
  const runId = message.runId || message.response?.runId
  const inMemory = runId ? aiResponseRunContexts.get(runId) : undefined
  if (inMemory) return inMemory
  const scope = message.response?.scope
  if (!scope) return null
  return Object.freeze({
    connectionId: Number(scope.connectionId || 0),
    database: scope.database ?? '',
    schemaName: scope.schemaName ?? '',
    dbType: scope.dbType,
    tabId: scope.workbenchTabId ?? '',
    currentSql: '',
    resultSummary: '',
    errorSummary: '',
    selectedObject: ''
  })
}

function isCurrentAiGeneration(token: number): boolean {
  return aiWorkbenchMounted && token === aiGenerationToken
}

const aiContextSummary = computed(() => {
  const dbType = activeConnObj.value?.dbType || 'SQL'
  const database = selectedWorkbenchDb.value || wb.activeDatabase || '未选择数据库'
  const scopedNode = scopeNodeToExecutionContext(toolContextNode.value, selectedConn.value, selectedWorkbenchDb.value || wb.activeDatabase)
  const table = resultState.value.tableName || scopedNode?.tableKey || scopedNode?.name || ''
  const rows = resultState.value.totalRows ?? wb.lastExecution?.rowCount ?? pagedResultRows.value.length
  const primary = [dbType, database, table].filter(Boolean).join(' / ')
  const secondaryParts = [
    wb.activeSchema ? `Schema ${wb.activeSchema}` : '',
    Number.isFinite(Number(rows)) ? `${Number(rows).toLocaleString('zh-CN')} 行` : '',
    currentEditorSnippet() ? '已附加当前 SQL' : '无编辑器上下文'
  ].filter(Boolean)
  return {
    primary,
    secondary: secondaryParts.join(' · ') || '等待上下文'
  }
})

/**
 * 本地曾复制过一份 ChatMessage 结构，字段一旦漂移就会出现"面板能显示、落盘丢字段"
 * 这种难查的问题。这里直接指向 composable 里的唯一定义。
 */
type AiChatMessage = ChatMessage

// 使用会话管理 Hook
const {
  sessions: aiSessions,
  currentSessionId: currentAiSessionId,
  messages: aiMessages,
  ensureCurrentSession: aiEnsureCurrentSession,
  newSession: aiNewSession,
  loadSession: aiLoadSession,
  deleteSession: aiDeleteSession,
  syncCurrentSession: aiSyncCurrentSession,
  exportSession: aiExportSession
} = useAiSession('ai.sessions.workbench.v1')

const contextPanelCollapsed = ref(true)

const currentSqlForAi = computed(() => editorSqlForAi.value)

const resultSummaryForAi = computed(() => {
  if (!resultGridColumns.value || resultGridColumns.value.length === 0) {
    return undefined
  }
  return {
    rows: displayedRowTotal.value || 0,
    cols: resultGridColumns.value.length,
    columns: resultGridColumns.value.map((c: any) => c.key || c.title || '')
  }
})

// 滚动容器在 AiChatMain 内部（.ai-chat-list），这里的 aiChatListEl 从来没绑上过任何节点，
// 跟随滚动已由 AiChatMain 自己 watch 消息流实现。保留空实现只为不动散落各处的调用点。
function scrollAiChatToEnd() {
  const el = aiChatListEl.value
  if (!el) return
  nextTick(() => {
    el.scrollTop = el.scrollHeight
  })
}

function clearAiChat() {
  aiMessages.value = []
}

function aiCopySql(s: string) {
  copyText(s)
}

function activeAiEditorTab(expectedTabId?: string) {
  const tab = tabStore.activeTab
  const modelUri = sqlEditor?.getModel()?.uri?.toString()
  if (!sqlEditor || !tab || (tab.mode !== 'query' && tab.mode !== 'script')) return null
  if (expectedTabId && tab.id !== expectedTabId) return null
  return modelUri === tab.modelUri ? tab : null
}

function aiInsertToEditor(s: string, expectedTabId?: string) {
  if (!activeAiEditorTab(expectedTabId) || insertToEditor(`\n${s}\n`, false) == null) {
    ElMessage.warning('当前查询编辑器不可用，未插入 SQL')
    return false
  }
  ElMessage.success('已插入到编辑器')
  return true
}
function aiAppendToEditor(s: string, expectedTabId?: string) {
  const tab = activeAiEditorTab(expectedTabId)
  if (!tab || !sqlEditor) {
    ElMessage.warning('当前查询编辑器不可用，未追加 SQL')
    return false
  }
  const current = sqlEditor.getValue()
  const next = `${current}${current.trim() ? '\n\n' : ''}${s}`
  sqlEditor.setValue(next)
  tabStore.updateTabSql(tab.id, next)
  ElMessage.success('已追加到编辑器末尾')
  return true
}
function aiReplaceEditor(s: string, expectedTabId?: string) {
  if (!activeAiEditorTab(expectedTabId) || insertToEditor(s, true) == null) {
    ElMessage.warning('当前查询编辑器不可用，未替换 SQL')
    return false
  }
  ElMessage.success('已替换编辑器内容')
  return true
}

type AiWorkbenchResponseActionId =
  | 'copy-sql'
  | 'insert-sql'
  | 'append-sql'
  | 'replace-sql'
  | 'open-sql-tab'
  | 'execute-sql'
  | 'confirm-write'
  | 'cancel-write'
  | 'open-object'
  | 'retry'
  | 'submit-clarification'
  | 'refresh-objects'
  | 'open-object-structure'
  | 'generate-select'
  | 'copy-qualified-name'
  | 'review-sql'

interface AiWorkbenchResponseAction {
  id: AiWorkbenchResponseActionId
  messageIndex: number
  runId?: string
  blockId?: string
  targetBlockId?: string
  value?: string
  sql?: string
  item?: AiObjectListItem
  qualifiedName?: string
}

const AI_RESPONSE_OBJECT_KINDS: readonly DbObjectKind[] = [
  'table', 'view', 'function', 'procedure', 'package', 'package_body', 'trigger', 'query'
]

function responseActionMessage(action: AiWorkbenchResponseAction): AiChatMessage | null {
  const message = aiMessages.value[action.messageIndex]
  if (!message || message.role !== 'ai' || !message.response) return null
  if (action.runId && action.runId !== (message.runId || message.response.runId)) return null
  return message
}

function responseActionSql(action: AiWorkbenchResponseAction): string | null {
  const message = responseActionMessage(action)
  if (!message?.response) return null
  const referencedBlockId = action.targetBlockId || action.blockId
  const block = referencedBlockId
    ? message.response.blocks.find(item => item.id === referencedBlockId)
    : message.response.blocks.find(item => item.type === 'sql' && item.sql === action.sql)
  return block?.type === 'sql' && block.sql.trim() ? block.sql : null
}

function responseObjectNode(item: AiObjectListItem, context: Readonly<AiResponseRunContext>): NavNode | null {
  const objectKind = AI_RESPONSE_OBJECT_KINDS.find(kind => kind === item.objectType.toLowerCase())
  const connectionId = context.connectionId
  const database = item.database ?? context.database
  const schemaName = item.schema ?? context.schemaName
  const dbType = context.dbType
  if (!objectKind || !connectionId || !database) return null
  if (objectKind === 'table') {
    return {
      id: `ai-table-${connectionId}-${database}-${schemaName || ''}-${item.name}`,
      name: item.name,
      nodeKind: 'table',
      connId: connectionId,
      dbType,
      tableKey: item.name,
      dbName: database,
      schemaName,
      isLeaf: true
    }
  }
  return {
    id: `ai-object-${connectionId}-${database}-${schemaName || ''}-${objectKind}-${item.name}`,
    name: item.name,
    nodeKind: 'dbObject',
    connId: connectionId,
    dbType,
    dbName: database,
    schemaName,
    objectKind,
    isLeaf: true
  }
}

function responseContextNode(context: Readonly<AiResponseRunContext>): NavNode | null {
  if (!context.connectionId || !context.database) return null
  return {
    id: `ai-context-${context.connectionId}-${context.database}-${context.schemaName || ''}`,
    name: context.schemaName || context.database,
    nodeKind: context.schemaName ? 'schema' : 'database',
    connId: context.connectionId,
    dbType: context.dbType,
    dbName: context.database,
    schemaName: context.schemaName,
    isLeaf: false
  }
}

async function runAiSqlInNewTab(sql: string, context: Readonly<AiResponseRunContext>) {
  const tab = openSqlInNewTab(sql, 'AI 查询', {
    connectionId: context.connectionId,
    database: context.database,
    schemaName: context.schemaName
  })
  await nextTick()
  await runSql(sql, 'all', { targetTabId: tab.id })
}

let pendingAiClarificationReplay: { kind: 'connection' | 'database'; prompt: string } | null = null

function openWorkbenchAiSelector(kind: 'connection' | 'database') {
  const selector = document.querySelector(kind === 'connection' ? '.sql-conn-select' : '.sql-db-select') as HTMLElement | null
  const trigger = selector?.querySelector('.el-select__wrapper') as HTMLElement | null
  ;(trigger || selector)?.focus()
  ;(trigger || selector)?.click()
}

function clarificationOriginalPrompt(message: AiChatMessage, action: AiWorkbenchResponseAction): string {
  const block = message.response?.blocks.find(item =>
    item.type === 'clarification' && (!action.blockId || item.id === action.blockId)
  )
  if (block?.type === 'clarification' && block.originalPrompt?.trim()) return block.originalPrompt.trim()
  return aiMessages.value.slice(0, action.messageIndex).reverse().find(item => item.role === 'user')?.text.trim() || ''
}

async function reloadAiMetadataMessage(
  message: AiChatMessage,
  messageIndex: number,
  context: Readonly<AiResponseRunContext>
) {
  if (aiGenerating.value) return
  const originalPrompt = aiMessages.value.slice(0, messageIndex).reverse().find(item => item.role === 'user')?.text.trim()
    || '列出当前数据库的所有表'
  const generationToken = ++aiGenerationToken
  rememberAiResponseRunContext(message.runId || message.response?.runId, context)
  message.pending = true
  message.text = '正在重新加载表列表…'
  aiGenerating.value = true
  await loadAiTableList(message, context, generationToken, originalPrompt)
  scrollAiChatToEnd()
}

async function handleAiResponseAction(action: AiWorkbenchResponseAction) {
  const message = responseActionMessage(action)
  if (!message) return

  if (action.id === 'copy-qualified-name') {
    if (action.qualifiedName?.trim()) copyText(action.qualifiedName)
    return
  }
  if (action.id === 'copy-sql') {
    const sql = responseActionSql(action)
    if (sql) aiCopySql(sql)
    return
  }
  if (action.id === 'submit-clarification') {
    const value = action.value?.trim()
    if (!value) return
    const originalPrompt = clarificationOriginalPrompt(message, action)
    if (value.startsWith('connection:')) {
      const connectionId = Number(value.slice('connection:'.length))
      if (Number.isFinite(connectionId)) selectedConn.value = connectionId
      aiPrompt.value = originalPrompt
      await aiSend({ answerMode: 'auto', action: 'general' })
      return
    }
    if (value.startsWith('database:')) {
      selectedWorkbenchDb.value = value.slice('database:'.length)
      aiPrompt.value = originalPrompt
      await aiSend({ answerMode: 'auto', action: 'general' })
      return
    }
    if (value === 'open-selector:connection' || value === 'open-selector:database') {
      const kind = value.endsWith('connection') ? 'connection' : 'database'
      pendingAiClarificationReplay = { kind, prompt: originalPrompt }
      await nextTick()
      openWorkbenchAiSelector(kind)
      return
    }
    aiPrompt.value = originalPrompt ? `${originalPrompt}\n补充信息：${value}` : value
    await aiSend({ answerMode: 'auto', action: 'general' })
    return
  }
  if (action.id === 'cancel-write') {
    ElMessage.info('已取消写入 SQL 操作')
    return
  }

  const context = responseRunContext(message)
  if (!context) {
    ElMessage.warning('AI 响应缺少创建时的工作台上下文，操作已取消')
    return
  }

  if (action.id === 'retry') {
    const diagnosis = message.response?.blocks.find(item => item.type === 'diagnosis' && (!action.blockId || item.id === action.blockId))
    if (diagnosis?.id === 'metadata-diagnosis') {
      await reloadAiMetadataMessage(message, action.messageIndex, context)
      return
    }
    const previousUserMessage = aiMessages.value.slice(0, action.messageIndex).reverse().find(item => item.role === 'user')
    if (!previousUserMessage?.text.trim()) return
    aiPrompt.value = previousUserMessage.text
    await aiSend({ answerMode: 'auto', action: 'general' })
    return
  }

  let actionItem = action.item
  if (!actionItem && action.id === 'open-object' && action.value?.trim()) {
    const parts = action.value.trim().split('.').filter(Boolean)
    const name = parts.pop() || ''
    actionItem = {
      name,
      objectType: 'table',
      database: context.database,
      schema: parts.pop() ?? context.schemaName
    }
  }
  if (actionItem) {
    const node = responseObjectNode(actionItem, context)
    if (!node) {
      ElMessage.warning('对象缺少创建响应时的连接或数据库上下文')
      return
    }
    if (action.id === 'open-object') {
      await onTreeNodeClick(node)
      return
    }
    if (action.id === 'open-object-structure') {
      if (node.nodeKind === 'table') showDdlInResult(node)
      else showObjectDdlInResult(node)
      return
    }
    if (action.id === 'generate-select') {
      const sql = buildSelect(node.tableKey || node.name, node.dbType, node.dbName, node.schemaName)
      openSqlInNewTab(sql, `查询 ${node.name}`, {
        connectionId: context.connectionId,
        database: context.database,
        schemaName: context.schemaName
      })
      return
    }
  }

  if (action.id === 'refresh-objects') {
    const block = message.response?.blocks.find(item => item.id === action.blockId)
    if (block?.type === 'object-list' && block.id === 'metadata-tables') {
      await reloadAiMetadataMessage(message, action.messageIndex, context)
      return
    }
    const firstItem = block?.type === 'object-list' ? block.items[0] : undefined
    const target = firstItem ? responseObjectNode(firstItem, context) : responseContextNode(context)
    if (!target) {
      ElMessage.warning('对象列表缺少创建响应时的连接或数据库上下文')
      return
    }
    await refreshTree(target)
    return
  }

  const sql = responseActionSql(action)
  if (!sql) return
  switch (action.id) {
    case 'insert-sql':
      aiInsertToEditor(sql, context.tabId)
      break
    case 'append-sql':
      aiAppendToEditor(sql, context.tabId)
      break
    case 'replace-sql':
      aiReplaceEditor(sql, context.tabId)
      break
    case 'open-sql-tab':
      openSqlInNewTab(sql, 'AI 生成', context)
      ElMessage.success('已在新查询页打开')
      break
    case 'review-sql':
    case 'confirm-write':
      openSqlInNewTab(sql, 'AI SQL 审查', context)
      ElMessage.warning('写入 SQL 已打开供人工审查，未自动执行')
      break
    case 'execute-sql':
      if (!context.connectionId || !context.database || !context.tabId || !isReadOnlyAiSql(sql, context.dbType)) {
        ElMessage.warning('AI 只允许在完整冻结上下文中直接执行单条严格只读 SQL')
        return
      }
      await runAiSqlInNewTab(sql, context)
      break
  }
}

watch([selectedConn, selectedWorkbenchDb], async () => {
  const pending = pendingAiClarificationReplay
  if (!pending) return
  if (pending.kind === 'connection' && !selectedConn.value) return
  if (pending.kind === 'database' && !selectedWorkbenchDb.value) return
  pendingAiClarificationReplay = null
  aiPrompt.value = pending.prompt
  await nextTick()
  await aiSend({ answerMode: 'auto', action: 'general' })
})

// ========== 会话管理方法 ==========
function blockAiSessionMutationWhileGenerating(): boolean {
  if (!aiGenerating.value) return false
  ElMessage.warning('AI 正在运行，结束或停止后才能切换会话')
  return true
}

function handleNewAiSession() {
  if (blockAiSessionMutationWhileGenerating()) return
  const context = {
    connectionId: selectedConn.value,
    connectionName: activeConnObj.value?.name,
    database: selectedWorkbenchDb.value,
    dbType: activeConnObj.value?.dbType
  }
  aiNewSession(context)
  ElMessage.success('已新建会话')
}

function handleLoadAiSession(id: string) {
  if (blockAiSessionMutationWhileGenerating()) return
  aiLoadSession(id)
}

async function handleDeleteAiSession(id: string) {
  if (blockAiSessionMutationWhileGenerating()) return
  try {
    const s = aiSessions.value.find(x => x.id === id)
    await ElMessageBox.confirm(
      `确认删除会话「${s?.title || '未命名会话'}」吗？`,
      '删除会话',
      {
        confirmButtonText: '删除',
        cancelButtonText: '取消',
        type: 'warning'
      }
    )
    if (blockAiSessionMutationWhileGenerating()) return
    aiDeleteSession(id)
    ElMessage.success('已删除会话')
  } catch {
    // 用户取消
  }
}

function handleExportCurrentSession() {
  if (!currentAiSessionId.value) {
    ElMessage.warning('当前无会话')
    return
  }
  const json = aiExportSession(currentAiSessionId.value)
  const blob = new Blob([json], { type: 'application/json' })
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = `ai-session-${currentAiSessionId.value}.json`
  a.click()
  URL.revokeObjectURL(url)
  ElMessage.success('已导出会话')
}

function aiOpenInNewTab(sql: string) {
  openSqlInNewTab(sql, 'AI 生成')
  ElMessage.success('已在新查询页打开')
}

function aiImportCurrentSql() {
  const sql = sqlEditor?.getValue() || ''
  if (!sql.trim()) {
    ElMessage.warning('编辑器为空')
    return
  }
  aiMessages.value.push({
    role: 'user',
    text: '我选中了这段 SQL，请帮我分析',
    sql: sql,
    ts: Date.now()
  })
  aiSyncCurrentSession()
  scrollAiChatToEnd()
}

function aiImportResultContext() {
  const cols = resultGridColumns.value.map((c: any) => c.key || c.title || '').join(', ')
  const text = `当前查询返回 ${displayedRowTotal.value} 行 × ${resultGridColumns.value.length} 列\n列名: ${cols}`
  aiMessages.value.push({
    role: 'user',
    text: text,
    ts: Date.now()
  })
  aiSyncCurrentSession()
  scrollAiChatToEnd()
}

/* ========= Inline AI: editor-integrated generation ========= */

function openAiPromptBar() {
  activeAiPromptMode.value = 'generate-sql'
  nextTick(() => sqlEditor?.focus())
}

function openAiDesignPromptBar() {
  activeAiPromptMode.value = 'design-table'
  nextTick(() => sqlEditor?.focus())
}

function closeAiPromptBars() {
  activeAiPromptMode.value = null
}

function handleAiPromptInsert(sql: string) {
  handleAiPromptNewTab(sql)
}

function handleAiPromptAppend(sql: string) {
  const label = activeAiPromptMode.value === 'design-table' ? 'DDL' : editorToolbarText.value.appendLabel
  appendSqlToEditorEnd(normalizeAiSqlText(sql), label)
}

function handleAiPromptReplace(sql: string) {
  const text = normalizeAiSqlText(sql)
  if (activeAiPromptMode.value === 'design-table') insertAiDesignedDdl(text)
  else replaceWithAiGeneratedSql(text)
}

function handleAiPromptNewTab(sql: string) {
  const label = activeAiPromptMode.value === 'design-table' ? 'AI 设计表' : editorToolbarText.value.newTabLabel
  openSqlInNewTab(normalizeAiSqlText(sql), label)
  activeAiPromptMode.value = null
  ElMessage.success(editorToolbarText.value.newTabSuccess)
}

function appendSqlToEditorEnd(sql: string, label = 'SQL') {
  if (!sqlEditor) return
  const text = sql.trim()
  if (!text) return
  const current = sqlEditor.getValue()
  const prefix = current.trimEnd().length ? '\n\n' : ''
  const startLine = current.split(/\r?\n/).length + (prefix ? 2 : 0)
  sqlEditor.setValue(`${current.trimEnd()}${prefix}${text}\n`)
  const tab = tabStore.activeTab
  if (tab) tabStore.updateTabSql(tab.id, sqlEditor.getValue())
  sqlEditor.focus()
  highlightInsertedSql(startLine, text)
  activeAiPromptMode.value = null
  ElMessage.success(`已追加${label}到当前窗口末尾`)
}

function replaceWithAiGeneratedSql(sql: string) {
  insertToEditor(sql.trim(), true)
  highlightInsertedSql(1, sql)
  activeAiPromptMode.value = null
  ElMessage.success('已替换编辑器内容')
}

function insertAiDesignedDdl(ddl: string) {
  replaceWithAiGeneratedSql(ddl)
}

async function convertAiCommentToSql(prompt: string, _mode: RunMode = 'current') {
  if (!sqlEditor || inlineAiGenerating.value) return
  const dsId = Number(selectedConn.value || 0)
  if (!dsId) {
    ElMessage.warning('请先选择数据源')
    return
  }
  inlineAiGenerating.value = true
  ElMessage.info('AI 生成中...')
  try {
    const res = await generateSql({
      dataSourceId: dsId,
      databaseName: selectedWorkbenchDb.value || undefined,
      description: prompt,
      dbType: activeConnObj.value?.dbType || undefined,
      ...defaultAiRequestOptions()
    })
    const generated = res.sql
    if (!generated) {
      ElMessage.warning('AI 未返回有效 SQL')
      return
    }
    // Replace the -- AI: line with generated SQL
    const model = sqlEditor.getModel()
    const pos = sqlEditor.getPosition()
    if (model && pos) {
      const line = pos.lineNumber
      const range = new monaco.Range(line, 1, line, model.getLineMaxColumn(line))
      sqlEditor.executeEdits('inline-ai-replace', [{
        range,
        text: generated.trim(),
        forceMoveMarkers: true
      }])
    }
    ElMessage.success('AI 生成完成')
  } catch (e: any) {
    ElMessage.error(e?.message || 'AI 生成失败')
  } finally {
    inlineAiGenerating.value = false
  }
}

async function onMetaTabExecuteDdl(ddl: string) {
  if (!ddl.trim()) return
  // Create a new query tab and execute the DDL
  tabStore.createTab({ mode: 'query' })
  await nextTick()
  // Set the SQL in the editor and run it
  if (sqlEditor) {
    sqlEditor.setValue(ddl.trim())
    await nextTick()
    runFromEditor('current')
  }
}

async function openAiPanelWithCommand(command: string, autoSend = false) {
  // Expand AI panel
  sqlFilesPanelVisible.value = false
  aiPanelCollapsed.value = false

  // Auto-attach current SQL to context
  const sql = currentSqlForAiAction().trim()
  if (sql) {
    aiMessages.value.push({
      role: 'user',
      text: `当前 SQL：\n\`\`\`sql\n${sql}\n\`\`\``,
      sql: sql,
      ts: Date.now()
    })
    aiSyncCurrentSession()
  }

  // Set prompt with command
  aiPrompt.value = command
  aiAttachEditor.value = true

  nextTick(() => {
    scrollAiChatToEnd()
    // Focus AI input (find the textarea in AI panel)
    const aiInput = document.querySelector('.ai-prompt textarea') as HTMLTextAreaElement
    if (aiInput) aiInput.focus()
  })

  // Auto send if requested
  if (autoSend && aiPrompt.value.trim()) {
    await nextTick()
    aiSend()
  }
}

function handleAiQuickAction(action: 'generate' | 'explain' | 'optimize' | 'data') {
  const commandMap = {
    generate: '请根据当前连接、数据库和上下文生成 SQL：',
    explain: '/explain',
    optimize: '/optimize',
    data: '/data'
  } as const
  openAiPanelWithCommand(commandMap[action])
}

function currentSqlForAiAction(): string {
  if (!sqlEditor) return ''
  const model = sqlEditor.getModel()
  const selection = sqlEditor.getSelection()
  if (model && selection && !selection.isEmpty()) {
    return model.getValueInRange(selection)
  }
  return sqlEditor.getValue()
}

async function handleRewriteSqlQuick(sql: string) {
  if (!sql.trim()) return
  try {
    const result = await rewriteSql({
      sql: sql.trim(),
      rewriteType: 'FORMAT',
      dbType: activeConnObj.value?.dbType || undefined,
      modelProvider: ui.aiDefaultProvider || undefined,
      schemaContext: await buildSqlAiSchemaContext(sql)
    })
    const rewritten = result.rewrittenSql?.trim() || extractSqlFromAiText(result.rawResponse)
    aiQuickResponseContent.value = rewritten || result.explanation || result.rawResponse || 'AI 未返回改写结果'
  } catch (error: any) {
    aiQuickResponseContent.value = `请求失败：${error?.message || 'AI 改写请求失败'}`
  } finally {
    aiQuickResponseLoading.value = false
  }
}

async function handleRiskCheckSqlQuick(sql: string) {
  if (!sql.trim()) return
  try {
    const result = await riskCheckSql({
      sql: sql.trim(),
      dbType: activeConnObj.value?.dbType || undefined,
      modelProvider: ui.aiDefaultProvider || undefined,
      schemaContext: await buildSqlAiSchemaContext(sql)
    })
    const sections = [
      result.riskLevel ? `风险等级：${result.riskLevel}` : '',
      result.reasons?.length ? `风险原因：\n${result.reasons.join('\n')}` : '',
      result.preview ? `预览：\n${result.preview}` : '',
      result.recommendations?.length ? `建议：\n${result.recommendations.join('\n')}` : '',
      result.rawResponse || ''
    ].filter(Boolean)
    aiQuickResponseContent.value = sections.join('\n\n') || 'AI 未返回风险分析结果'
  } catch (error: any) {
    aiQuickResponseContent.value = `请求失败：${error?.message || 'AI 风险检查请求失败'}`
  } finally {
    aiQuickResponseLoading.value = false
  }
}

async function openAiActionWithQuickResponse(
  actionType: 'explain' | 'optimize' | 'rewrite' | 'risk',
  command: string
) {
  const sql = currentSqlForAiAction().trim()
  if (!sql) {
    ElMessage.warning(editorToolbarText.value.emptyWarning)
    return
  }
  if (blockAiSessionMutationWhileGenerating()) return

  // Create new AI session for this action
  const context = {
    connectionId: selectedConn.value,
    connectionName: activeConnObj.value?.name,
    database: selectedWorkbenchDb.value,
    dbType: activeConnObj.value?.dbType
  }
  aiNewSession(context)

  // Show quick response card
  aiQuickActionType.value = actionType
  aiQuickResponseContent.value = ''
  aiQuickResponseLoading.value = true
  aiQuickResponseVisible.value = true
  aiQuickPendingSql.value = sql

  // Open AI panel and auto send
  await openAiPanelWithCommand(command, true)
}

function closeAiQuickResponse() {
  aiQuickResponseVisible.value = false
  aiQuickResponseContent.value = ''
  aiQuickPendingSql.value = ''
}

function handleAiQuickReplace(sql: string) {
  if (!sql) return

  console.log('[handleAiQuickReplace] 替换 SQL:', sql.substring(0, 100))

  // 替换当前编辑器内容
  if (sqlEditor) {
    const selection = sqlEditor.getSelection()
    if (selection && !selection.isEmpty()) {
      // 如果有选中文本，替换选中部分
      console.log('[handleAiQuickReplace] 替换选中部分')
      sqlEditor.executeEdits('ai-quick-replace', [{
        range: selection,
        text: sql
      }])
    } else {
      // 否则替换全部内容
      console.log('[handleAiQuickReplace] 替换全部内容')
      sqlEditor.setValue(sql)
    }
    sqlEditor.focus()
  } else {
    console.error('[handleAiQuickReplace] sqlEditor 未初始化')
  }

  closeAiQuickResponse()
}

function handleAiQuickAppend(sql: string) {
  if (!sql) return

  console.log('[handleAiQuickAppend] 追加 SQL:', sql.substring(0, 100))

  // 追加到编辑器末尾
  if (sqlEditor) {
    const model = sqlEditor.getModel()
    if (model) {
      const lastLine = model.getLineCount()
      const lastColumn = model.getLineMaxColumn(lastLine)

      // 在末尾添加两个换行 + SQL
      const appendText = '\n\n' + sql
      console.log('[handleAiQuickAppend] 追加到行', lastLine, '列', lastColumn)
      sqlEditor.executeEdits('ai-quick-append', [{
        range: {
          startLineNumber: lastLine,
          startColumn: lastColumn,
          endLineNumber: lastLine,
          endColumn: lastColumn
        },
        text: appendText
      }])

      // 滚动到末尾
      sqlEditor.revealLine(model.getLineCount())
      sqlEditor.focus()
    }
  } else {
    console.error('[handleAiQuickAppend] sqlEditor 未初始化')
  }

  closeAiQuickResponse()
}

function handleAiQuickNewTab(sql: string) {
  if (!sql) return

  console.log('[handleAiQuickNewTab] 新 Tab 打开 SQL:', sql.substring(0, 100))

  // 在新 Tab 打开
  openSqlInNewTab(sql, 'AI 优化的 SQL')

  closeAiQuickResponse()
}

async function onAiMoreCommand(command: string) {
  const kind = editorDataKind.value
  switch (command) {
    case 'explain':
      await openAiActionWithQuickResponse('explain', kind === 'redis'
        ? '/explain 请详细解释这段 Redis 命令的执行逻辑'
        : kind === 'mongo'
          ? '/explain 请详细解释这段 MongoDB 脚本的执行逻辑'
          : '/explain 请详细解释这段 SQL 的执行逻辑')
      break
    case 'optimize':
      if (kind === 'sql') {
        await handleOptimizeSql(currentSqlForAiAction())
      } else {
        await openAiActionWithQuickResponse('optimize', kind === 'redis'
          ? '/optimize 请分析并优化这段 Redis 命令'
          : '/optimize 请分析并优化这段 MongoDB 脚本')
      }
      break
    case 'rewrite':
      if (kind === 'sql') {
        const sql = currentSqlForAiAction().trim()
        if (!sql) {
          ElMessage.warning(editorToolbarText.value.emptyWarning)
          return
        }
        if (blockAiSessionMutationWhileGenerating()) return
        aiQuickActionType.value = 'rewrite'
        aiQuickResponseContent.value = ''
        aiQuickResponseLoading.value = true
        aiQuickResponseVisible.value = true
        aiQuickPendingSql.value = sql
        void handleRewriteSqlQuick(sql)
      } else {
        await openAiActionWithQuickResponse('rewrite', kind === 'redis'
          ? '/rewrite 请改写这段 Redis 命令，使其更规范'
          : '/rewrite 请改写这段 MongoDB 脚本，使其更规范')
      }
      break
    case 'risk':
      if (kind === 'sql') {
        const sql = currentSqlForAiAction().trim()
        if (!sql) {
          ElMessage.warning(editorToolbarText.value.emptyWarning)
          return
        }
        if (blockAiSessionMutationWhileGenerating()) return
        aiQuickActionType.value = 'risk'
        aiQuickResponseContent.value = ''
        aiQuickResponseLoading.value = true
        aiQuickResponseVisible.value = true
        aiQuickPendingSql.value = sql
        void handleRiskCheckSqlQuick(sql)
      } else {
        await openAiActionWithQuickResponse('risk', kind === 'redis'
          ? '/risk 请详细分析这段 Redis 命令的风险等级（LOW/MEDIUM/HIGH/CRITICAL），包括风险原因和优化建议'
          : '/risk 请详细分析这段 MongoDB 脚本的风险等级（LOW/MEDIUM/HIGH/CRITICAL），包括风险原因和优化建议')
      }
      break
    case 'toggle-selection-toolbar':
      aiSelectionToolbarEnabled.value = !aiSelectionToolbarEnabled.value
      localStorage.setItem(AI_SELECTION_TOOLBAR_STORAGE_KEY, String(aiSelectionToolbarEnabled.value))
      if (!aiSelectionToolbarEnabled.value) hideAiMiniToolbar()
      ElMessage.success(aiSelectionToolbarEnabled.value ? '已开启选中 SQL 悬浮工具栏' : '已关闭选中 SQL 悬浮工具栏')
      break
    case 'toggle-inline':
      setInlineCompletionEnabled(!aiInlineEnabled.value)
      ElMessage.success(aiInlineEnabled.value ? '已开启 AI 内联补全' : '已关闭 AI 内联补全')
      break
  }
}

async function handleAiFixFromOutput() {
  const lastSql = wb.currentRunningLog?.sql || sqlEditor?.getValue() || ''
  const lastError = resultState.value.code || ''
  if (!lastSql || !lastError) {
    ElMessage.warning('无法获取执行的 SQL 或错误信息')
    return
  }
  // 用户主动点击：打开抽屉展示进度/结果
  triggerAiAutoFix(lastSql, lastError, { auto: false })
}

// auto=true：SQL 执行失败后系统自动触发。此时主反馈是结果区的 SQL 原始错误，
//   AI 修复只作为结果区内联建议（OutputPanel 的 aiFixResult/aiFixLoading 面板），
//   不弹抽屉、不弹全局通知；失败则静默降级，仅保留一键修复按钮供用户主动重试。
// auto=false：用户在结果区主动点「AI 一键修复」。打开抽屉展示进度/结果；
//   失败在抽屉内联提示，同样不弹全局通知（fixSql 已 errorMode:'silent'）。
async function triggerAiAutoFix(sql: string, errorMessage: string, opts?: { auto?: boolean }) {
  const isAuto = opts?.auto === true
  const originalSql = sql.trim()
  aiFixLoading.value = true
  aiFixResult.value = null
  aiFixErrorMessage.value = errorMessage
  aiFixRequestError.value = ''
  // 仅主动触发才打开抽屉；自动触发交给结果区内联面板承接
  aiFixDialogVisible.value = !isAuto
  try {
    const res = await fixSql({
      sql: originalSql,
      errorMessage,
      dbType: activeConnObj.value?.dbType || undefined,
      schemaContext: await buildSqlAiSchemaContext(originalSql)
    })
    aiFixResult.value = normalizeAiFixResult(res, originalSql)
  } catch (e: any) {
    if (isAuto) {
      // 自动修复失败静默降级：不打开抽屉、不覆盖 SQL 原始错误，
      // 结果区回落到「AI 一键修复」按钮，用户可主动重试。
      aiFixResult.value = null
      aiFixErrorMessage.value = ''
    } else {
      // 主动触发失败：抽屉内联提示，指引用户配置模型
      aiFixRequestError.value = e?.message
        ? `AI 修复暂不可用：${e.message}。SQL 原始错误不受影响，可在「AI 设置」中配置模型后重试。`
        : 'AI 修复暂不可用，SQL 原始错误不受影响。可在「AI 设置」中配置模型后重试。'
    }
  } finally {
    aiFixLoading.value = false
  }
}

function normalizeAiFixResult(res: Partial<AiFixResult> & Record<string, any>, fallbackSql: string): AiFixResult {
  const rawResponse = String(res?.rawResponse ?? res?.raw_response ?? '')
  const fixedSql = String(
    res?.fixedSql ??
    res?.fixed_sql ??
    res?.sql ??
    extractSqlFromAiText(rawResponse) ??
    ''
  ).trim()
  return {
    originalSql: String(res?.originalSql ?? res?.original_sql ?? fallbackSql ?? ''),
    fixedSql,
    reason: String(res?.reason ?? res?.explanation ?? extractExplanationFromAiText(rawResponse) ?? ''),
    rawResponse
  }
}

function applyAiFixInline(fixedSql: string) {
  if (!fixedSql) return
  insertToEditor(fixedSql, true)
  aiFixResult.value = null
  aiFixErrorMessage.value = ''
  aiFixRequestError.value = ''
  ElMessage.success('已应用修复到编辑器')
}

function applyAiFix() {
  if (!aiFixResult.value?.fixedSql) return
  insertToEditor(aiFixResult.value.fixedSql, true)
  aiFixDialogVisible.value = false
  aiFixErrorMessage.value = ''
  aiFixRequestError.value = ''
  ElMessage.success('已应用修复到编辑器')
}

async function handleOptimizeSql(sql: string) {
  if (!sql.trim()) {
    ElMessage.warning('请先选中要优化的 SQL')
    return
  }
  aiOptimizeDialogVisible.value = true
  aiOptimizeLoading.value = true
  aiOptimizeResult.value = null
  try {
    const res = await optimizeSql({
      sql: sql.trim(),
      dbType: activeConnObj.value?.dbType || undefined,
      schemaContext: await buildSqlAiSchemaContext(sql),
      // 与 AI 面板 optimize fast path 同口径：尊重用户选择的默认 Provider，
      // 否则请求落到后端全局默认（可能是慢模型），60s 超时直接失败
      modelProvider: ui.aiDefaultProvider || undefined
    })

    // 后端或模型可能省略 originalSql；弹窗必须始终展示本次提交的原始 SQL。
    const originalSql = res.originalSql?.trim() || sql.trim()
    const optimizedSql = res.optimizedSql?.trim() || extractSqlFromAiText(res.rawResponse)
    aiOptimizeResult.value = {
      ...res,
      originalSql: smartFormatSql(originalSql),
      optimizedSql: optimizedSql ? smartFormatSql(optimizedSql) : ''
    }
    if (!aiOptimizeResult.value?.optimizedSql) {
      ElMessage.warning('AI 未能给出优化建议')
    }
  } catch (e: any) {
    ElMessage.error(e?.message || 'AI 优化请求失败')
  } finally {
    aiOptimizeLoading.value = false
  }
}

function copyOptimizeSql(sql: string, label: string) {
  if (!sql.trim()) {
    ElMessage.warning(`${label}为空，无法复制`)
    return
  }
  navigator.clipboard?.writeText(sql).then(
    () => ElMessage.success(`${label}已复制`),
    () => ElMessage.error(`${label}复制失败，请手动选择复制`)
  )
}

function applyOptimize() {
  const optimizedSql = aiOptimizeResult.value?.optimizedSql?.trim()
  if (!optimizedSql) {
    ElMessage.warning('暂无可应用的优化后 SQL')
    return
  }
  if (insertToEditor(optimizedSql, true) == null) {
    ElMessage.error('当前 SQL 窗口不可用，请在新 SQL 窗口打开')
    return
  }
  aiOptimizeDialogVisible.value = false
  ElMessage.success('已应用优化到当前 SQL 窗口')
}

function openOptimizedSqlInNewWindow() {
  const optimizedSql = aiOptimizeResult.value?.optimizedSql?.trim()
  if (!optimizedSql) {
    ElMessage.warning('暂无可打开的优化后 SQL')
    return
  }
  const tab = tabStore.createTab({
    mode: 'query',
    title: 'AI 优化 SQL',
    sql: optimizedSql,
    connectionId: selectedConn.value,
    database: selectedWorkbenchDb.value || '',
    schemaName: tabStore.activeTab?.schemaName
  })
  getOrCreateModel(tab.modelUri, tab.sql)
  // createTab 只切 activeTabId，不会换 Monaco model；不显式 setModel 的话
  // 新 tab 激活了，编辑器却还停在旧 tab 的内容（与「新建视图」同类问题）
  syncEditorToActiveTab()
  aiOptimizeDialogVisible.value = false
  ElMessage.success('优化后 SQL 已在新 SQL 窗口打开')
}

async function handleDesignTable() {
  if (!aiDesignPrompt.value.trim()) {
    ElMessage.warning('请输入表结构需求描述')
    return
  }
  aiDesignLoading.value = true
  aiDesignResult.value = null
  try {
    const res = await designTable({
      description: aiDesignPrompt.value.trim(),
      dbType: activeConnObj.value?.dbType || undefined
    })
    const raw = { ...res }
    // 如果后端未能提取 ddl，尝试从 rawResponse 中提取 ```sql 代码块
    if (!raw.ddl && raw.rawResponse) {
      const m = raw.rawResponse.match(/```sql\s*([\s\S]*?)```/i)
        || raw.rawResponse.match(/```\s*([\s\S]*?)```/)
      if (m) raw.ddl = m[1].trim()
    }
    // 仍然为空时，如果 rawResponse 包含 CREATE TABLE，直接用 rawResponse
    if (!raw.ddl && raw.rawResponse && /CREATE\s+TABLE/i.test(raw.rawResponse)) {
      raw.ddl = raw.rawResponse.trim()
      raw.explanation = ''
    }
    aiDesignResult.value = raw
    if (!aiDesignResult.value?.ddl) {
      ElMessage.warning('AI 未能生成表结构')
    }
  } catch (e: any) {
    ElMessage.error(e?.message || 'AI 设计表请求失败')
  } finally {
    aiDesignLoading.value = false
  }
}

function applyDesign() {
  if (!aiDesignResult.value?.ddl) return
  insertToEditor(aiDesignResult.value.ddl + '\n', false)
  aiDesignDialogVisible.value = false
  aiDesignPrompt.value = ''
  ElMessage.success('已插入到编辑器')
}

async function handleAiQuestionFromOutput(payload: { question: string; context: Readonly<AiContextSnapshot> }) {
  try {
    const response = await executeWithSnapshot({
      ...payload.context,
      question: payload.question
    })
    return resultAiResponseText(response)
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : String(error || 'AI 问数失败')
    ElMessage.error(message)
    throw error
  }
}

/** 结果集抽屉「下一步 SQL」：基于已执行 SQL + 结果统计 + 用户意图生成候选。 */
async function handleGenerateNextQueryFromOutput(payload: { intent: string; context: Readonly<AiContextSnapshot> }) {
  const context = payload.context
  const result = await generateNextQuery({
    executedSql: context.executedSql || '',
    intent: payload.intent,
    dbType: context.dbType || undefined,
    columns: (context.columns || []).map(column => ({ name: column.name, dataType: column.dataType })),
    rowCount: context.rowCount,
    modelProvider: ui.aiDefaultProvider || undefined
  })
  return result.candidates || []
}

function openResultAiSql(sql: string, context?: Readonly<AiContextSnapshot>) {
  if (!context) {
    openSqlInNewTab(sql)
    return
  }
  if (!context.dataSourceId) {
    ElMessage.warning('AI SQL 缺少提交时的数据源上下文，已停止打开')
    return
  }
  openSqlInNewTab(sql, 'AI SQL', {
    connectionId: context.dataSourceId,
    database: context.databaseName || '',
    schemaName: context.schemaName || ''
  })
}

function sqlLineCount(sql: string): number {
  return Math.max(1, sql.split(/\r?\n/).length)
}

function currentEditorSnippet(): string {
  const editorSql = editorSqlForAi.value
  if (!sqlEditor) return editorSql.trim()
  const sel = sqlEditor.getSelection()
  const valInSel = sel ? sqlEditor.getModel()?.getValueInRange(sel) ?? '' : ''
  if (valInSel.trim()) return valInSel.trim()
  const stmt = extractStatementAtCursor()
  if (stmt) return stmt
  return editorSql.trim()
}

function stopAiGeneration() {
  if (!aiGenerating.value) return
  aiGenerationToken += 1
  const lastMsg = [...aiMessages.value].reverse().find(m => m.role === 'ai' && m.pending)
  if (lastMsg?.response) lastMsg.response = { ...lastMsg.response, partial: false }
  aiSyncCurrentSession()
  // Agent run 的停止必须走后端 cancel：只 abort 本地连接后端会继续跑完
  if (agentRun.isRunning.value) {
    void agentRun.cancelRun()
    return
  }
  currentAiStreamCtrl?.abort()
  currentAiStreamCtrl = null
  aiGenerating.value = false
  if (lastMsg) {
    lastMsg.pending = false
    if (!lastMsg.text.trim()) lastMsg.text = '已停止生成'
  }
  aiSyncCurrentSession()
}

/* ===== Agent Runtime：步骤保留 legacy 展示，artifact 同步转换为统一响应 blocks。 ===== */
const agentMsgRef = ref<AiChatMessage | null>(null)
let agentResponseContext: Readonly<AiResponseRunContext> | null = null
let agentResponseIntent: AiResponseDocument['intent'] = 'answer'

function agentArtifactBlock(snapshot: AiAgentArtifactSnapshot): AiResponseBlock | null {
  const artifact = snapshot.artifact as Record<string, any>
  const id = `artifact-${snapshot.key}`
  switch (snapshot.artifactType || artifact.type) {
    case 'table_list': {
      const database = typeof artifact.databaseName === 'string' ? artifact.databaseName : undefined
      const schema = typeof artifact.schemaName === 'string' ? artifact.schemaName : undefined
      return {
        id,
        type: 'object-list',
        title: '数据库表',
        items: (Array.isArray(artifact.tables) ? artifact.tables : []).map((name: unknown) => ({
          name: String(name),
          objectType: 'table',
          database,
          schema
        })),
        total: Number(artifact.matchedTotal ?? artifact.count ?? 0),
        truncated: Boolean(snapshot.truncated || artifact.truncated)
      }
    }
    case 'table_detail': {
      const columns = Array.isArray(artifact.columns) ? artifact.columns : []
      const primaryKeys = Array.isArray(artifact.primaryKeys) ? artifact.primaryKeys.map(String) : []
      const indexes = (Array.isArray(artifact.indexes) ? artifact.indexes : []).map((index: Record<string, unknown>) => {
        const name = String(index.indexName || '未命名索引')
        const fields = Array.isArray(index.columns) ? index.columns.map(String).join(', ') : ''
        return `${name}${index.unique ? '（唯一）' : ''}${fields ? `: ${fields}` : ''}`
      })
      const foreignKeys = (Array.isArray(artifact.foreignKeys) ? artifact.foreignKeys : []).map((key: Record<string, unknown>) =>
        `${String(key.column || '?')} → ${String(key.referencedTable || '?')}.${String(key.referencedColumn || '?')}`
      )
      const summary = [
        [artifact.tableName, artifact.tableComment].filter(Boolean).join(' · '),
        primaryKeys.length ? `主键: ${primaryKeys.join(', ')}` : '',
        indexes.length ? `索引: ${indexes.join('；')}` : '',
        foreignKeys.length ? `外键: ${foreignKeys.join('；')}` : ''
      ].filter(Boolean).join('\n')
      return {
        id,
        type: 'result',
        columns: [
          { key: 'name', label: '字段' },
          { key: 'type', label: '类型' },
          { key: 'nullable', label: '可空' },
          { key: 'default', label: '默认值' },
          { key: 'primaryKey', label: '主键' },
          { key: 'autoIncrement', label: '自增' },
          { key: 'comment', label: '备注' }
        ],
        rows: columns.map((column: Record<string, unknown>) => ({
          name: column.name,
          type: column.type,
          nullable: column.nullable,
          default: column.default,
          primaryKey: column.primaryKey,
          autoIncrement: column.autoIncrement,
          comment: column.comment
        })),
        rowCount: Number(artifact.columnCount ?? columns.length),
        summary,
        truncated: Boolean(snapshot.truncated || artifact.truncated)
      }
    }
    case 'query_result': {
      const columnNames = Array.isArray(artifact.columns) ? artifact.columns.map(String) : []
      const rows = Array.isArray(artifact.rows) ? artifact.rows : []
      return {
        id,
        type: 'result',
        columns: columnNames.map((key: string) => ({ key, label: key })),
        rows,
        rowCount: Number(artifact.totalRows ?? artifact.rowCount ?? rows.length),
        elapsedMs: artifact.executionTimeMs == null ? undefined : Number(artifact.executionTimeMs),
        truncated: Boolean(snapshot.truncated || artifact.truncated)
      }
    }
    case 'explain_plan': {
      const nodes = Array.isArray(artifact.nodes) ? artifact.nodes : []
      const keys = ['depth', 'operation', 'table', 'accessType', 'rows', 'cost', 'extra', 'warn']
      return {
        id,
        type: 'result',
        columns: keys.map(key => ({ key, label: key })),
        rows: nodes,
        rowCount: Number(artifact.nodeCount ?? nodes.length),
        summary: typeof artifact.rawText === 'string' ? artifact.rawText : undefined,
        truncated: Boolean(snapshot.truncated || artifact.truncated)
      }
    }
    default:
      return null
  }
}

function aiSqlStatementType(sql: string, readOnly: boolean): AiSqlBlock['statementType'] {
  if (readOnly) return 'query'
  if (/^\s*(?:create|alter|drop|truncate|rename|comment)\b/i.test(sql)) return 'ddl'
  if (/^\s*(?:begin|commit|rollback|savepoint|release)\b/i.test(sql)) return 'transaction'
  if (/^\s*(?:insert|update|delete|merge|upsert|replace)\b/i.test(sql)) return 'dml'
  return 'unknown'
}

function aiWriteOperation(sql: string): 'insert' | 'update' | 'delete' | 'ddl' | 'other' {
  if (/^\s*insert\b/i.test(sql)) return 'insert'
  if (/^\s*update\b/i.test(sql)) return 'update'
  if (/^\s*delete\b/i.test(sql)) return 'delete'
  if (/^\s*(?:create|alter|drop|truncate|rename|comment)\b/i.test(sql)) return 'ddl'
  return 'other'
}

function agentResponseDocument(state: AgentRunState, partial: boolean, fallbackText = ''): AiResponseDocument {
  const blocks = state.artifacts.map(agentArtifactBlock).filter((block): block is AiResponseBlock => Boolean(block))
  const extracted = extractSqlFencesFromNarrative(state.assistantText || fallbackText)
  if (extracted.narrative) {
    blocks.push({ id: `agent-narrative-${state.runId || 'pending'}`, type: 'narrative', markdown: extracted.narrative })
  }
  let containsWriteSql = false
  extracted.sqlBlocks.forEach((item, index) => {
    const readOnly = isReadOnlyAiSql(item.sql, agentResponseContext?.dbType)
    containsWriteSql ||= !readOnly
    const sqlBlock: AiSqlBlock = {
      id: `agent-sql-${state.runId || 'pending'}-${index}`,
      type: 'sql',
      sql: item.sql,
      dialect: item.dialect,
      statementType: aiSqlStatementType(item.sql, readOnly),
      readOnly
    }
    blocks.push(sqlBlock)
    if (!readOnly) {
      blocks.push({
        id: `agent-write-review-${state.runId || 'pending'}-${index}`,
        type: 'write-review',
        operation: aiWriteOperation(item.sql),
        risk: 'high',
        summary: '这是写入或结构变更 SQL，仅生成草稿，必须人工审查后再执行。',
        sqlBlockId: sqlBlock.id,
        warnings: ['AI 不会自动执行此 SQL', '请确认目标库、Schema、WHERE 条件与事务策略']
      })
    }
  })
  return {
    version: AI_RESPONSE_VERSION,
    role: 'ai',
    intent: agentResponseIntent,
    executionPolicy: containsWriteSql
      ? { mode: 'confirm-write', confirmationRequired: true }
      : { mode: 'read-only' },
    blocks,
    ...(state.runId ? { runId: state.runId } : {}),
    ...(agentResponseContext ? { scope: responseScope(agentResponseContext) } : {}),
    partial
  }
}

const agentRun = useAiAgentRun({
  onUpdate(state) {
    if (!aiWorkbenchMounted) return
    const msg = agentMsgRef.value
    if (!msg) return
    rememberAiResponseRunContext(state.runId, agentResponseContext)
    // 直接引用同一数组会让 Vue 漏更新（引用没变），这里浅拷贝一份
    msg.steps = [...state.steps]
    msg.runId = state.runId
    msg.status = state.status
    if (state.assistantText) msg.text = state.assistantText
    msg.response = agentResponseDocument(state, true)
    scrollAiChatToEnd()
  },
  onFinish(state) {
    if (!aiWorkbenchMounted) return
    const msg = agentMsgRef.value
    rememberAiResponseRunContext(state.runId, agentResponseContext)
    aiGenerating.value = false
    if (msg) {
      msg.pending = false
      msg.runId = state.runId
      msg.status = state.status
      msg.steps = [...state.steps]
      if (state.assistantText) {
        msg.text = state.partial ? `${state.assistantText}\n\n（已停止）` : state.assistantText
      } else if (state.status === 'cancelled') {
        msg.text = '已停止'
      } else if (state.status === 'failed') {
        msg.text = state.errorMessage || errorCodeText(state.errorCode)
      }
      msg.response = agentResponseDocument(state, false, msg.text)
      if (state.stats.totalTokens != null) {
        msg.usage = {
          promptTokens: state.stats.promptTokens,
          completionTokens: state.stats.completionTokens,
          totalTokens: state.stats.totalTokens
        }
      }
    }
    agentMsgRef.value = null
    agentResponseContext = null
    agentResponseIntent = 'answer'
    scrollAiChatToEnd()
    aiSyncCurrentSession()
  }
})

function aiSendAgent(prompt: string, route: AiIntentRoute) {
  const session = aiEnsureCurrentSession()
  const context = freezeAiResponseRunContext()
  aiGenerationToken += 1
  const userMsg: AiChatMessage = { role: 'user', text: prompt, ts: Date.now() }
  aiMessages.value.push(userMsg)
  aiPrompt.value = ''

  const aiMsg: AiChatMessage = { role: 'ai', text: '', ts: Date.now(), pending: true, steps: [] }
  aiMessages.value.push(aiMsg)
  agentMsgRef.value = aiMsg
  agentResponseContext = context
  agentResponseIntent = aiResponseIntent(route)
  aiGenerating.value = true
  scrollAiChatToEnd()

  agentRun.startRun({
    conversationId: session.id,
    prompt,
    context: {
      dataSourceId: context.connectionId || null,
      databaseName: context.database || null,
      schemaName: context.schemaName,
      workbenchTabId: context.tabId || null,
      currentSql: context.currentSql || null,
      resultSummary: context.resultSummary || null,
      errorSummary: context.errorSummary || null,
      selectedObject: context.selectedObject || null
    },
    provider: ui.aiDefaultProvider || undefined
  })
}

function cancelAgentRunFromPanel() {
  void agentRun.cancelRun()
}

type AiCommandKind = 'agent' | 'clear' | 'noctx' | 'explain' | 'optimize' | 'where' | 'index' | 'data' | null

function resolveAiCommand(raw: string): { prompt: string; attachEditor: boolean; handled: boolean; command: AiCommandKind } {
  const text = raw.trim()
  if (!text.startsWith('/')) return { prompt: text, attachEditor: aiAttachEditor.value, handled: false, command: null }
  const [command, ...restParts] = text.split(/\s+/)
  const rest = restParts.join(' ').trim()
  switch (command.toLowerCase()) {
    case '/agent':
      // slash 只强制回答方式，不绕过统一意图策略；写入请求仍必须收敛为 confirm_write。
      return { prompt: rest, attachEditor: false, handled: false, command: 'agent' }
    case '/clear':
      clearAiChat()
      aiPrompt.value = ''
      return { prompt: '', attachEditor: false, handled: true, command: 'clear' }
    case '/noctx':
      return { prompt: rest || '不附加编辑器 SQL，根据我的描述回答。', attachEditor: false, handled: false, command: 'noctx' }
    case '/explain':
      return { prompt: rest || '解释当前 SQL 的作用、执行逻辑和潜在风险。', attachEditor: true, handled: false, command: 'explain' }
    case '/optimize':
      return { prompt: rest || '基于当前 SQL 给出优化建议，并在需要时返回改写后的 SQL。', attachEditor: true, handled: false, command: 'optimize' }
    case '/where':
      return { prompt: rest || '为当前 SQL 补充合理的 WHERE 过滤条件，避免误操作和全表处理。', attachEditor: true, handled: false, command: 'where' }
    case '/index':
      return { prompt: rest || '基于当前 SQL 和表结构给出索引建议，并说明原因和风险。', attachEditor: true, handled: false, command: 'index' }
    case '/data':
      return { prompt: rest || '结合当前查询结果回答我的数据问题，并指出可继续分析的方向。', attachEditor: true, handled: false, command: 'data' }
    default:
      return { prompt: text, attachEditor: aiAttachEditor.value, handled: false, command: null }
  }
}

function aiActionPrompt(action: AiChatAction, raw: string): string {
  const text = raw.trim()
  if (text.startsWith('/')) return text
  switch (action) {
    case 'explain': return `/explain ${text}`.trim()
    case 'optimize': return `/optimize ${text}`.trim()
    case 'fix': return text || '修复当前 SQL 的错误并返回可执行的修复版本。'
    case 'convert': return text || '将当前 SQL 转换为我描述的目标数据库方言。'
    case 'sampleData': return text || '基于当前表结构生成合理的样例数据 SQL。'
    case 'query': return text || '查询当前数据库并基于真实结果回答。'
    case 'exploreSchema': return text || '查看当前数据库的表结构并总结关键字段和关系。'
    case 'executeAndExplain': return text || '执行当前只读 SQL，并解释真实结果。'
    case 'generate':
    case 'generateNoExec': return text || '根据当前上下文生成 SQL，但不要执行。'
    default: return text
  }
}

function resolveWorkbenchAiRoute(prompt: string, answerMode: AiAnswerMode, action: AiChatAction): AiIntentRoute {
  return routeAiIntent(resolveActionRouteInput(prompt, answerMode, action))
}

function isReadOnlyAiSql(sql: string, dbType?: string): boolean {
  const statements = splitSqlScriptTexts(dbType, sql).filter(statement => statement.trim())
  return statements.length === 1 && isReadOnlySql(statements[0])
}

function aiResponseIntent(route: AiIntentRoute): AiResponseDocument['intent'] {
  switch (route.intent) {
    case 'metadata':
    case 'object_detail': return 'inspect-objects'
    case 'sql_generate':
    case 'sql_transform': return 'compose-sql'
    case 'data_question':
    case 'execution_analyze': return 'analyze-result'
    case 'diagnosis': return 'diagnose'
    case 'write_change': return 'review-write'
    default: return 'answer'
  }
}

function generatedAiResponse(
  route: AiIntentRoute,
  text: string,
  sql: string | undefined,
  partial: boolean,
  runId: string,
  context: Readonly<AiResponseRunContext>
): AiResponseDocument {
  const blocks: AiResponseBlock[] = []
  const readOnly = !sql?.trim() || isReadOnlyAiSql(sql, context.dbType)
  const confirmWrite = route.executionPolicy === 'confirm_write' || !readOnly
  if (text.trim()) blocks.push({ id: 'generated-narrative', type: 'narrative', markdown: text })
  if (sql?.trim()) {
    const sqlBlock: AiSqlBlock = {
      id: 'generated-sql',
      type: 'sql',
      sql,
      dialect: context.dbType,
      statementType: aiSqlStatementType(sql, readOnly),
      readOnly
    }
    blocks.push(sqlBlock)
    if (confirmWrite) {
      blocks.push({
        id: 'generated-write-review',
        type: 'write-review',
        operation: aiWriteOperation(sql),
        risk: 'high',
        summary: '这是写入或结构变更 SQL，仅生成草稿，必须人工审查后再执行。',
        sqlBlockId: sqlBlock.id,
        warnings: ['AI 不会自动执行此 SQL', '请确认目标库、Schema、WHERE 条件与事务策略']
      })
    }
  }
  return {
    version: AI_RESPONSE_VERSION,
    role: 'ai',
    intent: confirmWrite ? 'review-write' : aiResponseIntent(route),
    executionPolicy: confirmWrite
      ? { mode: 'confirm-write', confirmationRequired: true }
      : route.executionPolicy === 'read_only'
        ? { mode: 'read-only' }
        : { mode: 'none' },
    blocks,
    runId,
    partial,
    scope: responseScope(context)
  }
}

function clarificationAiResponse(
  question: string,
  clarificationContext: string,
  runId: string,
  originalPrompt: string,
  scopeContext: Readonly<AiResponseRunContext>,
  options: Array<{ value: string; label: string; description?: string }>,
  allowFreeText = false
): AiResponseDocument {
  return {
    version: AI_RESPONSE_VERSION,
    role: 'ai',
    intent: 'clarify',
    executionPolicy: { mode: 'none' },
    blocks: [{
      id: 'metadata-clarification',
      type: 'clarification',
      question,
      context: clarificationContext,
      options,
      allowFreeText,
      originalPrompt
    }],
    runId,
    partial: false,
    scope: responseScope(scopeContext)
  }
}

function isListTablesRequest(prompt: string, route: AiIntentRoute): boolean {
  if (route.intent !== 'metadata') return false
  if (/(?:视图|数据库|schema|字段|列|索引|结构|详情|定义|ddl)|\b(?:views?|databases?|schemas?|columns?|indexes?|structure|details?|ddl)\b/i.test(prompt)) return false
  return /(?:有(?:哪些|什么)|列出|显示|查看|查询|展示).{0,10}(?:所有|全部|当前)?\s*(?:数据)?表(?:清单|列表|名称|名)?|\b(?:list|show|what|which)\b.{0,12}\btables?\b/i.test(prompt)
}

function finishAiGeneration(aiMsg: AiChatMessage, token: number): boolean {
  if (!isCurrentAiGeneration(token)) return false
  aiMsg.pending = false
  aiGenerating.value = false
  currentAiStreamCtrl = null
  aiSyncCurrentSession()
  return true
}

async function loadAiTableList(
  aiMsg: AiChatMessage,
  context: Readonly<AiResponseRunContext>,
  token: number,
  originalPrompt: string
): Promise<void> {
  const runId = aiMsg.runId || ''
  const { connectionId, database, schemaName: schema } = context
  if (!connectionId || dsStore.getConnectionState(connectionId).status === 'offline') {
    aiMsg.text = '请先连接数据源。'
    const connectionOptions = connections.value.map(connection => ({
      value: `connection:${connection.id}`,
      label: connection.name,
      description: connection.dbType
    }))
    aiMsg.response = clarificationAiResponse(
      '请先连接一个数据源，再查看表列表。',
      '当前没有可用连接',
      runId,
      originalPrompt,
      context,
      connectionOptions.length ? connectionOptions : [{ value: 'open-selector:connection', label: '选择连接' }]
    )
  } else if (!database) {
    aiMsg.text = '请选择数据库。'
    const databaseOptions = (backendDbOptions.value || []).map(name => ({ value: `database:${name}`, label: name }))
    aiMsg.response = clarificationAiResponse(
      '请选择要查看的数据库。',
      '已连接数据源，但未选择数据库',
      runId,
      originalPrompt,
      context,
      databaseOptions.length ? databaseOptions : [{ value: 'open-selector:database', label: '选择数据库' }]
    )
  } else {
    try {
      const tables = await getTables(connectionId, database, schema)
      if (!isCurrentAiGeneration(token)) return
      const list = Array.isArray(tables) ? tables : []
      const state = dsStore.getConnectionState(connectionId)
      const key = state.strategy === 'SCHEMA_ONLY' ? (schema || database) : schema ? `${database}/${schema}` : database
      state.tablesMap = { ...state.tablesMap, [key]: list }
      aiMsg.text = `共找到 ${list.length} 张表。`
      aiMsg.response = {
        version: AI_RESPONSE_VERSION,
        role: 'ai',
        intent: 'inspect-objects',
        executionPolicy: { mode: 'read-only' },
        blocks: [{
          id: 'metadata-tables',
          type: 'object-list',
          title: '数据库表',
          items: list.map(name => ({ name, objectType: 'table', database, schema })),
          total: list.length
        }],
        runId,
        partial: false,
        scope: responseScope(context)
      }
    } catch (error: any) {
      if (!isCurrentAiGeneration(token)) return
      const cause = String(error?.message || '未知错误')
      aiMsg.text = `表列表加载失败：${cause}`
      aiMsg.response = {
        version: AI_RESPONSE_VERSION,
        role: 'ai',
        intent: 'diagnose',
        executionPolicy: { mode: 'none' },
        blocks: [{
          id: 'metadata-diagnosis',
          type: 'diagnosis',
          summary: '表列表加载失败',
          cause,
          recommendations: ['检查连接状态和数据库权限后重试', '确认数据库与 Schema 仍然存在']
        }],
        actions: [{ id: 'retry', label: '重新加载' }],
        runId,
        partial: false,
        scope: responseScope(context)
      }
    }
  }
  finishAiGeneration(aiMsg, token)
}

async function aiSend(intent?: AiChatSubmitIntent) {
  if (aiGenerating.value) return
  const action = intent?.action || 'general'
  const answerMode: AiAnswerMode = intent && 'answerMode' in intent && intent.answerMode ? intent.answerMode : 'auto'
  const actionPrompt = aiActionPrompt(action, aiPrompt.value)
  const command = resolveAiCommand(actionPrompt)
  if (command.handled) return
  const prompt = command.prompt.trim()
  if (command.command === 'agent' && !prompt) {
    aiPrompt.value = ''
    return
  }
  const effectiveAnswerMode: AiAnswerMode = command.command === 'agent' ? 'agent' : answerMode
  const route = resolveWorkbenchAiRoute(prompt, effectiveAnswerMode, action)
  const optimizeFastPath = action === 'optimize' || command.command === 'optimize'
  const listTablesFastPath = command.command === null
    && route.executionPolicy === 'read_only'
    && isListTablesRequest(prompt, route)
  const shouldUseAgent = route.executionPolicy === 'agent_tools'
    || route.executionPolicy === 'answer_only'
    || (route.executionPolicy === 'read_only' && !listTablesFastPath)
  if (shouldUseAgent && !optimizeFastPath) {
    if (prompt) aiSendAgent(prompt, route)
    return
  }
  if (!prompt && !command.attachEditor) return

  const context = freezeAiResponseRunContext()
  const runId = nextAiResponseRunId()
  const generationToken = ++aiGenerationToken
  rememberAiResponseRunContext(runId, context)
  const attached = command.attachEditor ? currentEditorSnippet() : ''
  const userMsg: AiChatMessage = {
    role: 'user',
    text: prompt || '（使用编辑器中的 SQL 作为上下文）',
    ts: Date.now()
  }
  if (attached) userMsg.sql = attached
  aiMessages.value.push(userMsg)
  aiPrompt.value = ''
  scrollAiChatToEnd()

  aiGenerating.value = true
  const aiMsg: AiChatMessage = { role: 'ai', text: '', ts: Date.now(), pending: true, runId }
  aiMessages.value.push(aiMsg)
  scrollAiChatToEnd()

  try {
    if (listTablesFastPath) {
      await loadAiTableList(aiMsg, context, generationToken, prompt)
      return
    }

    if (optimizeFastPath) {
      const optimizeTargetSql = (attached || context.currentSql).trim()
      if (!optimizeTargetSql) throw new Error('当前编辑器没有可优化的 SQL')
      const schemaContext = await buildSqlAiSchemaContext(optimizeTargetSql)
      if (!isCurrentAiGeneration(generationToken)) return
      const result = await optimizeSql({
        sql: optimizeTargetSql,
        dbType: context.dbType,
        schemaContext,
        modelProvider: ui.aiDefaultProvider || undefined
      })
      if (!isCurrentAiGeneration(generationToken)) return
      const narratives = [result.explanation, result.indexSuggestions, result.rawResponse]
        .map(item => item?.trim())
        .filter((item, index, all): item is string => Boolean(item) && all.indexOf(item) === index)
      aiMsg.text = narratives.join('\n\n') || result.optimizedSql || '优化完成'
      aiMsg.sql = result.optimizedSql
      aiMsg.response = generatedAiResponse(route, aiMsg.text, result.optimizedSql, false, runId, context)
      if (aiQuickResponseVisible.value) {
        aiQuickResponseContent.value = result.optimizedSql || aiMsg.text
        aiQuickResponseLoading.value = false
      }
      finishAiGeneration(aiMsg, generationToken)
      scrollAiChatToEnd()
      return
    }

    const mockInsertSql = isMockInsertRequest(prompt) ? buildDeterministicMockInsertSql(prompt) : null
    if (mockInsertSql) {
      if (!isCurrentAiGeneration(generationToken)) return
      aiMsg.text = '已根据当前数据库表结构生成可执行的模拟 INSERT SQL。'
      aiMsg.sql = mockInsertSql
      aiMsg.response = generatedAiResponse(route, aiMsg.text, mockInsertSql, false, runId, context)
      finishAiGeneration(aiMsg, generationToken)
      scrollAiChatToEnd()
      return
    }

    // 只有 draft_only / confirm_write 进入生成链路；具体 slash 决定解释端点还是 SQL 生成端点。
    const isExplain = command.command === 'explain'
      || (command.command === null && /解释|explain/i.test(prompt))
    if (isExplain && attached) {
      const explainSchemaContext = await buildSqlAiSchemaContext(attached)
      if (!isCurrentAiGeneration(generationToken)) return
      let settled = false
      currentAiStreamCtrl = explainSqlStream(attached, ui.aiDefaultProvider || undefined, {
        onToken: (chunk) => {
          if (settled || !isCurrentAiGeneration(generationToken)) return
          aiMsg.text += chunk
          aiMsg.response = generatedAiResponse(route, aiMsg.text, attached, true, runId, context)
          if (aiQuickResponseVisible.value && aiQuickResponseLoading.value) aiQuickResponseContent.value += chunk
          scrollAiChatToEnd()
        },
        onDone: () => {
          if (settled || !isCurrentAiGeneration(generationToken)) return
          settled = true
          aiMsg.sql = attached
          aiMsg.response = generatedAiResponse(route, aiMsg.text, attached, false, runId, context)
          if (aiQuickResponseVisible.value) aiQuickResponseLoading.value = false
          finishAiGeneration(aiMsg, generationToken)
          scrollAiChatToEnd()
        },
        onError: (err) => {
          if (settled || !isCurrentAiGeneration(generationToken)) return
          settled = true
          aiMsg.text = aiMsg.text || `请求失败：${err}`
          aiMsg.response = generatedAiResponse(route, aiMsg.text, undefined, false, runId, context)
          if (aiQuickResponseVisible.value) {
            aiQuickResponseContent.value = aiQuickResponseContent.value || `请求失败：${err}`
            aiQuickResponseLoading.value = false
          }
          finishAiGeneration(aiMsg, generationToken)
        }
      }, explainSchemaContext)
      return
    }

    const schemaContext = attached ? await buildSqlAiSchemaContext(attached) : buildInlineAiSchemaContext()
    if (!isCurrentAiGeneration(generationToken)) return
    const description = [
      prompt || '解释或优化以下 SQL',
      attached ? `\n当前编辑器 SQL（仅作为需求参考，不是表结构）：\n${attached}` : ''
    ].join('')
    const aiRequest = {
      dataSourceId: context.connectionId,
      databaseName: context.database || undefined,
      description,
      dbType: context.dbType,
      schemaContext,
      ...defaultAiRequestOptions()
    }
    if (!ui.aiStreaming) {
      const result = await generateSql(aiRequest)
      if (!isCurrentAiGeneration(generationToken)) return
      aiMsg.text = result.rawResponse || result.explanation || result.sql || ''
      aiMsg.sql = result.sql
      aiMsg.response = generatedAiResponse(route, aiMsg.text, result.sql, false, runId, context)
      aiMsg.usage = result.tokenUsage
      if (aiQuickResponseVisible.value) {
        aiQuickResponseContent.value = result.sql || result.rawResponse || ''
        aiQuickResponseLoading.value = false
      }
      finishAiGeneration(aiMsg, generationToken)
      scrollAiChatToEnd()
      return
    }

    let settled = false
    currentAiStreamCtrl = generateSqlStream(aiRequest, {
      onToken: (chunk) => {
        if (settled || !isCurrentAiGeneration(generationToken)) return
        aiMsg.text += chunk
        aiMsg.response = generatedAiResponse(route, aiMsg.text, undefined, true, runId, context)
        if (aiQuickResponseVisible.value && aiQuickResponseLoading.value) aiQuickResponseContent.value += chunk
        scrollAiChatToEnd()
      },
      onComplete: (result) => {
        if (settled || !isCurrentAiGeneration(generationToken)) return
        settled = true
        if (result.rawResponse) aiMsg.text = result.rawResponse
        else if (!aiMsg.text && result.explanation) aiMsg.text = result.explanation
        aiMsg.usage = result.tokenUsage
        if (result.sql) {
          aiMsg.sql = result.sql
          if (aiQuickResponseVisible.value) aiQuickResponseContent.value = result.sql
        }
        aiMsg.response = generatedAiResponse(route, aiMsg.text, result.sql, false, runId, context)
        if (aiQuickResponseVisible.value) aiQuickResponseLoading.value = false
        finishAiGeneration(aiMsg, generationToken)
        scrollAiChatToEnd()
      },
      onDone: () => {
        if (settled || !isCurrentAiGeneration(generationToken)) return
        settled = true
        aiMsg.response = generatedAiResponse(route, aiMsg.text, aiMsg.sql, false, runId, context)
        if (aiQuickResponseVisible.value) aiQuickResponseLoading.value = false
        finishAiGeneration(aiMsg, generationToken)
        scrollAiChatToEnd()
      },
      onError: (err) => {
        if (settled || !isCurrentAiGeneration(generationToken)) return
        settled = true
        aiMsg.text = aiMsg.text || `请求失败：${err}`
        aiMsg.response = generatedAiResponse(route, aiMsg.text, undefined, false, runId, context)
        if (aiQuickResponseVisible.value) {
          aiQuickResponseContent.value = aiQuickResponseContent.value || `请求失败：${err}`
          aiQuickResponseLoading.value = false
        }
        finishAiGeneration(aiMsg, generationToken)
      }
    })
  } catch (e: any) {
    if (!isCurrentAiGeneration(generationToken)) return
    aiMsg.text = `请求失败：${e?.message || '未知错误'}`
    aiMsg.response = generatedAiResponse(route, aiMsg.text, undefined, false, runId, context)
    finishAiGeneration(aiMsg, generationToken)
  }
}

// 自动同步会话
watch(() => aiMessages.value.length, () => {
  if (!aiWorkbenchMounted || aiMessages.value.length === 0) return
  nextTick(() => {
    if (aiWorkbenchMounted) aiSyncCurrentSession()
  })
}, { flush: 'post' })

function getConnStatus(connId: number): 'online' | 'warning' | 'offline' | 'unknown' {
  const state = dsStore.getConnectionState(connId)
  return state.status
}

// -- Tree root data: favorites + recent + all connections --
const navTreeData = computed<NavNode[]>(() => {
  const connMap = new Map(connections.value.map(c => [c.id, c]))

  const favIds = Array.from(connStore.favorites)
  const recentIds = connStore.recent.slice(0, 5)

  const favChildren = favIds
    .map(id => connMap.get(id))
    .filter(Boolean)
    .map(conn => ({
      id: `fav-conn-${conn!.id}`,
      name: conn!.name,
      nodeKind: 'conn' as const,
      connId: conn!.id,
      dbType: conn!.dbType,
      isLeaf: false,
    }))

  const recentChildren = recentIds
    .map(id => connMap.get(id))
    .filter(Boolean)
    .map(conn => ({
      id: `recent-conn-${conn!.id}`,
      name: conn!.name,
      nodeKind: 'conn' as const,
      connId: conn!.id,
      dbType: conn!.dbType,
      isLeaf: false,
    }))

  const allConnections = connections.value.map(conn => ({
    id: `conn-${conn.id}`,
    name: conn.name,
    nodeKind: 'conn' as const,
    connId: conn.id,
    dbType: conn.dbType,
    isLeaf: false,
  }))

  const nodes: NavNode[] = []
  if (favChildren.length > 0) {
    nodes.push({
      id: 'favorites',
      name: '⭐ 收藏',
      nodeKind: 'folder' as const,
      connId: 0,
      isLeaf: false,
      children: favChildren
    })
  }
  if (recentChildren.length > 0) {
    nodes.push({
      id: 'recent',
      name: '🕐 最近使用',
      nodeKind: 'folder' as const,
      connId: 0,
      isLeaf: false,
      children: recentChildren
    })
  }
  nodes.push(...allConnections)
  return nodes
})

const defaultExpandedKeys = ref<string[]>([])

function refreshQueriesFolder(connId: number, dbName: string, schemaName?: string) {
  const tree = treeRef.value as any
  if (!tree?.store?.nodesMap) return
  const dbType = connections.value.find(c => c.id === connId)?.dbType
  const idPrefix = schemaName ? `${connId}-${dbName}-${schemaName}` : `${connId}-${dbName}`
  const folderId = `fold-queries-${idPrefix}`
  const queryFolderNode = tree.store.nodesMap[folderId]
  if (!queryFolderNode) return
  const nextChildren = buildSavedQueryNodes(connId, dbName, schemaName, dbType)
  if (typeof tree.updateKeyChildren === 'function') {
    tree.updateKeyChildren(folderId, nextChildren)
    queryFolderNode.loaded = true
    return
  }
  queryFolderNode.loaded = false
  queryFolderNode.loading = false
  queryFolderNode.childNodes = []
  if (queryFolderNode.expanded) queryFolderNode.expand()
}

async function saveQueryToTree(tab: { id: string; title: string; sql: string; connectionId: number | null; database: string; schemaName?: string; savedQueryId?: number }): Promise<number | null> {
  if (!tab.connectionId || !tab.database || !tab.sql.trim()) return null
  const name = normalizeSavedQueryName(tab.title)
  let savedQueryId = tab.savedQueryId
  if (savedQueryId == null) {
    savedQueryId = savedQueriesCache.value.find(q =>
      q.connectionId === tab.connectionId &&
      q.database === tab.database &&
      (q.schemaName || '') === (tab.schemaName || '') &&
      q.name === name
    )?.id
  }
  if (savedQueryId != null) {
    await updateSavedQuery(savedQueryId, { name, sqlContent: tab.sql })
  } else {
    const created = await createSavedQuery({
      name,
      sqlContent: tab.sql,
      dataSourceId: tab.connectionId,
      databaseName: tab.database,
      schemaName: tab.schemaName,
    })
    const createdId = Number((created as any)?.data?.id ?? (created as any)?.id)
    if (!Number.isFinite(createdId)) return null
    savedQueryId = createdId
  }
  tabStore.setSavedQueryId(tab.id, savedQueryId)
  await fetchSavedQueries()
  refreshQueriesFolder(tab.connectionId, tab.database, tab.schemaName)
  return savedQueryId
}

function savedQueryPanelNode(query: SavedQuery): NavNode {
  return {
    id: `query-panel-${query.id}`,
    name: query.name,
    nodeKind: 'dbObject',
    connId: query.connectionId,
    dbType: connections.value.find(connection => connection.id === query.connectionId)?.dbType,
    objectKind: 'query',
    dbName: query.database,
    schemaName: query.schemaName,
    queryId: String(query.id),
    querySql: query.sql,
    queryUpdatedAt: query.updatedAt,
    isLeaf: true,
  }
}

function openSavedQueryFromPanel(query: SavedQuery) {
  openSavedQueryNode(savedQueryPanelNode(query))
}

function openSavedQueryNode(data: NavNode) {
  const query = data.queryId
    ? savedQueriesCache.value.find(q => String(q.id) === data.queryId)
    : savedQueriesCache.value.find(q =>
        q.connectionId === data.connId &&
        q.database === data.dbName &&
        (q.schemaName || '') === (data.schemaName || '') &&
        q.name === data.name
      )
  const sql = query?.sql ?? data.querySql ?? ''
  if (!sql) {
    ElMessage.warning('未找到已保存的查询内容')
    return
  }
  const title = query?.name ?? data.name
  const queryId = Number(query?.id ?? data.queryId)
  const savedQueryId = Number.isFinite(queryId) ? queryId : undefined
  const boundTab = savedQueryId == null ? undefined : tabStore.tabs.find(t =>
    (t.mode === 'query' || t.mode === 'script') && t.savedQueryId === savedQueryId
  )
  const existingTab = boundTab ?? tabStore.tabs.find(t =>
    (t.mode === 'query' || t.mode === 'script') &&
    t.savedQueryId == null &&
    t.title === title &&
    t.connectionId === data.connId &&
    t.database === data.dbName &&
    (t.schemaName || '') === (data.schemaName || '')
  )
  if (existingTab) {
    if (existingTab.savedQueryId == null && savedQueryId != null) {
      tabStore.setSavedQueryId(existingTab.id, savedQueryId)
    }
    tabStore.switchTab(existingTab.id)
    syncEditorToActiveTab()
    return
  }
  const tab = tabStore.createTab({
    mode: 'query',
    connectionId: data.connId,
    database: data.dbName || '',
    schemaName: data.schemaName,
    savedQueryId,
    title,
    sql,
  })
  tabStore.markTabSaved(tab.id)
  syncEditorToActiveTab()
}

async function renameSavedQueryNode(data: NavNode, newName: string): Promise<boolean> {
  const trimmed = normalizeSavedQueryName(newName)
  const target = data.queryId
    ? savedQueriesCache.value.find(q => String(q.id) === data.queryId)
    : savedQueriesCache.value.find(q =>
        q.connectionId === data.connId &&
        q.database === data.dbName &&
        (q.schemaName || '') === (data.schemaName || '') &&
        q.name === data.name
      )
  if (!target) return false
  const duplicated = savedQueriesCache.value.some(q =>
    q.id !== target.id &&
    q.connectionId === target.connectionId &&
    q.database === target.database &&
    (q.schemaName || '') === (target.schemaName || '') &&
    q.name === trimmed
  )
  if (duplicated) {
    ElMessage.warning('同一库下已存在同名查询')
    return false
  }
  try {
    await updateSavedQuery(target.id, { name: trimmed })
    await fetchSavedQueries()
    refreshQueriesFolder(target.connectionId, target.database, target.schemaName)
    const existingTab = tabStore.tabs.find(t =>
      (t.mode === 'query' || t.mode === 'script') && t.savedQueryId === target.id
    ) ?? tabStore.tabs.find(t =>
      (t.mode === 'query' || t.mode === 'script') &&
      t.savedQueryId == null &&
      t.title === target.name &&
      t.connectionId === target.connectionId &&
      t.database === target.database &&
      (t.schemaName || '') === (target.schemaName || '')
    )
    if (existingTab) existingTab.title = trimmed
    return true
  } catch {
    ElMessage.error('重命名失败')
    return false
  }
}

async function deleteSavedQueryNode(data: NavNode) {
  const target = data.queryId
    ? savedQueriesCache.value.find(q => String(q.id) === data.queryId)
    : null
  if (!target) return
  try {
    await deleteSavedQuery(target.id)
    for (const tab of tabStore.tabs) {
      if (tab.savedQueryId === target.id) tabStore.setSavedQueryId(tab.id, undefined)
    }
    await fetchSavedQueries()
    refreshQueriesFolder(target.connectionId, target.database, target.schemaName)
    ElMessage.success('已删除查询')
  } catch {
    ElMessage.error('删除失败')
  }
}

async function renameSavedQueryFromPanel(query: SavedQuery) {
  const oldName = query.name
  try {
    const { value } = await ElMessageBox.prompt(
      `将查询 "${oldName}" 重命名为：`,
      '重命名查询',
      {
        confirmButtonText: '确认',
        cancelButtonText: '取消',
        inputValue: oldName,
        inputValidator: (name) => {
          if (!name || !name.trim()) return '名称不能为空'
          if (name.trim() === oldName) return '新名称不能与旧名称相同'
          return true
        },
      },
    )
    const ok = await renameSavedQueryNode(savedQueryPanelNode(query), value)
    if (ok) ElMessage.success(`已重命名为：${value.trim()}`)
  } catch { /* cancelled */ }
}

async function deleteSavedQueryFromPanel(query: SavedQuery) {
  try {
    await ElMessageBox.confirm(
      `确定要删除查询 "${query.name}" 吗？`,
      '删除查询',
      { confirmButtonText: '删除', cancelButtonText: '取消', type: 'warning' },
    )
    await deleteSavedQueryNode(savedQueryPanelNode(query))
  } catch (error: any) {
    if (error !== 'cancel') ElMessage.error(error?.message || '删除失败')
  }
}

const TABLE_BATCH_SIZE = 200

/** Build table NavNode[] for a slice of table names */
function buildTableNodes(idPrefix: string, connId: number, dbName: string, tables: string[], offset: number, schemaName?: string, dbType?: string): NavNode[] {
  return tables.map((tbl, i) => {
    const ti = offset + i
    return {
      id: `tbl-${idPrefix}-${ti}`,
      name: tbl,
      nodeKind: 'table' as const,
      connId,
      dbType,
      tableKey: tbl,
      dbName,
      schemaName,
      children: ([
        'columns',
        'indexes',
        'foreign keys',
        ...(supportsMySqlPartitions(dbType) ? ['partitions' as const] : [])
      ] as SchemaMetaKey[]).map((meta, mi) => ({
        id: `meta-${idPrefix}-${ti}-${mi}`,
        name: META_LABEL[meta] ?? String(meta),
        nodeKind: 'meta' as const,
        connId,
        dbType,
        metaKey: meta,
        parentTableKey: tbl,
        parentDbName: dbName,
        schemaName,
        isLeaf: meta !== 'partitions',
      }))
    }
  })
}

function buildDbChildren(connId: number, dbName: string, tables: string[], schemaName?: string, dbType?: string): NavNode[] {
  const idPrefix = schemaName ? `${connId}-${dbName}-${schemaName}` : `${connId}-${dbName}`
  const totalCount = tables.length
  const firstBatch = tables.slice(0, TABLE_BATCH_SIZE)
  const tableChildren: NavNode[] = buildTableNodes(idPrefix, connId, dbName, firstBatch, 0, schemaName, dbType)

  const tablesFolder: NavNode = {
    id: `fold-tables-${idPrefix}`,
    name: totalCount > 0 ? `表 (${totalCount.toLocaleString('zh-CN')})` : '表',
    nodeKind: 'folder' as const,
    folderKind: 'tables',
    connId,
    dbType,
    dbName,
    schemaName,
    allTables: totalCount > TABLE_BATCH_SIZE ? tables : undefined,
    tableBatchSize: totalCount > TABLE_BATCH_SIZE ? TABLE_BATCH_SIZE : undefined,
    children: tableChildren,
  }

  if (totalCount > TABLE_BATCH_SIZE) {
    tableChildren.push({
      id: `loadmore-${idPrefix}-0`,
      name: `加载更多…（已显示 ${TABLE_BATCH_SIZE} / ${totalCount.toLocaleString('zh-CN')}）`,
      nodeKind: 'loadMore' as const,
      connId,
      dbType,
      dbName,
      schemaName,
      isLeaf: true,
    })
  }

  const folderLabels: Record<DbObjectFolderKind, string> = {
    tables: '表',
    views: '视图',
    functions: '函数',
    procedures: '存储过程',
    packages: '程序包',
    triggers: '触发器',
    queries: '查询',
  }
  const folderIds: Record<DbObjectFolderKind, string> = {
    tables: `fold-tables-${idPrefix}`,
    views: `fold-views-${idPrefix}`,
    functions: `fold-funcs-${idPrefix}`,
    procedures: `fold-procs-${idPrefix}`,
    packages: `fold-pkgs-${idPrefix}`,
    triggers: `fold-trigs-${idPrefix}`,
    queries: `fold-queries-${idPrefix}`,
  }
  const makeFolder = (folderKind: DbObjectFolderKind): NavNode => ({
    id: folderIds[folderKind],
    name: folderLabels[folderKind],
    nodeKind: 'folder' as const,
    folderKind,
    connId,
    dbType,
    dbName,
    schemaName,
  })

  const children: NavNode[] = []
  if (isDbObjectFolderSupported(dbType, 'tables')) children.push(tablesFolder)
  const optionalFolders: DbObjectFolderKind[] = ['views', 'functions', 'procedures', 'packages', 'triggers', 'queries']
  optionalFolders
    .filter(folderKind => isDbObjectFolderSupported(dbType, folderKind))
    .forEach(folderKind => children.push(makeFolder(folderKind)))
  return children
}

// NoSQL tree loaders extracted to composables/useWorkbenchNoSqlTree.ts

/**
 * 元数据加载失败时给出可见提示。store 里的 loader 为了不让树炸掉会吞掉异常并返回 []，
 * 结果就是"库连不上"和"库里真没表"在界面上长得一模一样。这里把吞掉的原因捞出来提示一次。
 */
function reportTreeLoadError(connId: number) {
  const reason = dsStore.takeConnectionError(connId)
  if (!reason) return
  const name = dsStore.dataSources.find(ds => ds.id === connId)?.name || `#${connId}`
  ElMessage.error(`连接「${name}」元数据加载失败：${reason}`)
}

function buildMySqlPartitionNodes(data: NavNode, partitions: MySqlPartition[]): NavNode[] {
  const tableKey = data.parentTableKey || data.tableKey || ''
  const dbName = data.parentDbName || data.dbName || ''
  return partitions
    .filter(partition => Boolean(partition.partitionName))
    .map((partition, index) => {
      const subpartitions = partition.subpartitions || []
      const children = subpartitions.map((subpartition, subIndex) => ({
        id: `subpartition-${data.id}-${index}-${subIndex}`,
        name: subpartition.subpartitionName,
        nodeKind: 'key' as const,
        connId: data.connId,
        dbType: data.dbType,
        dbName,
        schemaName: data.schemaName,
        tableKey,
        parentTableKey: tableKey,
        parentDbName: dbName,
        partitionName: partition.partitionName,
        parentPartitionName: partition.partitionName,
        subpartitionName: subpartition.subpartitionName,
        isLeaf: true,
      }))
      return {
        id: `partition-${data.id}-${index}`,
        name: partition.partitionName,
        nodeKind: 'key' as const,
        connId: data.connId,
        dbType: data.dbType,
        dbName,
        schemaName: data.schemaName,
        tableKey,
        parentTableKey: tableKey,
        parentDbName: dbName,
        partitionName: partition.partitionName,
        children: children.length ? children : undefined,
        isLeaf: children.length === 0,
      }
    })
}

// -- Lazy load callback for el-tree --
async function loadTreeNode(node: any, resolve: (data: NavNode[]) => void) {
  const data: NavNode = node.data
  if (!data) { resolve([]); return }
  const resolveAndKeepExpanded = (children: NavNode[]) => {
    resolve(children)
    if (children.length === 0) return
    const keepExpanded = () => {
      const tree = treeRef.value as any
      const currentNode = tree?.store?.nodesMap?.[data.id]
      if (currentNode && !currentNode.expanded) {
        currentNode.expand?.()
      }
    }
    nextTick(keepExpanded)
    window.setTimeout(keepExpanded, 80)
  }

  try {
    if (data.nodeKind === 'conn' && isKafkaDbType(data.dbType)) {
      const loaded = await loadKafkaConnectionNode(data, resolveAndKeepExpanded)
      dsStore.setConnectionStatus(data.connId, loaded ? 'online' : 'offline')
      return
    }
    if (isKafkaDbType(data.dbType) && (data.nodeKind === 'folder' || data.nodeKind === 'dbObject')) {
      await loadKafkaChildNode(data, resolveAndKeepExpanded)
      return
    }

    // ===== 向量数据库分支（Qdrant，数据源 → collection 平铺）=====
    if (data.nodeKind === 'conn' && isVectorDbType(data.dbType)) {
      const loaded = await loadVectorConnectionNode(data, resolveAndKeepExpanded)
      dsStore.setConnectionStatus(data.connId, loaded ? 'online' : 'offline')
      return
    }

    // ===== NoSQL 分支（新增，零侵入 RDBMS 逻辑）=====
    if (data.nodeKind === 'conn' && isNoSqlDbType(data.dbType)) {
      let loaded = false
      if (isMongoDbType(data.dbType)) {
        loaded = await loadMongoConnectionNode(data, resolveAndKeepExpanded)
      } else if (isRedisDbType(data.dbType)) {
        loaded = await loadRedisConnectionNode(data, resolveAndKeepExpanded)
      }
      dsStore.setConnectionStatus(data.connId, loaded ? 'online' : 'offline')
      return
    }
    if (data.nodeKind === 'database' && isNoSqlDbType(data.dbType)) {
      if (isMongoDbType(data.dbType)) {
        await loadMongoDatabaseNode(data, resolveAndKeepExpanded)
      } else if (isRedisDbType(data.dbType)) {
        await loadRedisDatabaseNode(data, resolveAndKeepExpanded)
      }
      return
    }
    if (isNoSqlDbType(data.dbType) && (data.nodeKind === 'folder' || data.nodeKind === 'table' || data.nodeKind === 'meta' || data.nodeKind === 'loadMore')) {
      if (isMongoDbType(data.dbType)) {
        await loadMongoChildNode(data, resolveAndKeepExpanded)
        return
      } else if (isRedisDbType(data.dbType)) {
        await loadRedisChildNode(data, resolveAndKeepExpanded)
        return
      }
    }

    if (data.nodeKind === 'meta' && data.metaKey === 'partitions') {
      const response = await getMySqlPartitions(
        data.connId,
        data.parentDbName || data.dbName || '',
        data.parentTableKey || data.tableKey || ''
      )
      const partitions = (Array.isArray(response) ? response : (response as any)?.data || []) as MySqlPartition[]
      resolveAndKeepExpanded(buildMySqlPartitionNodes(data, partitions))
      return
    }

    // ===== 原有 RDBMS 逻辑完全不动 =====
    if (data.nodeKind === 'conn') {
      await dsStore.loadStrategyForConnection(data.connId)
      const dbs = await dsStore.loadDatabasesForConnection(data.connId)
      reportTreeLoadError(data.connId)
      const children = dbs.map(dbName => ({
        id: `db-${data.connId}-${dbName}`,
        name: dbName,
        nodeKind: 'database' as const,
        connId: data.connId,
        dbType: data.dbType,
        dbName,
      }))
      resolveAndKeepExpanded(children)
      return
    }

    if (data.nodeKind === 'database') {
      const strategy = dsStore.getConnectionState(data.connId).strategy
      if (strategy === 'CATALOG_THEN_SCHEMA' && !data.schemaName) {
        const schemas = await dsStore.loadSchemasForDatabase(data.connId, data.name)
        reportTreeLoadError(data.connId)
        const children = schemas.map(s => ({
          id: `schema-${data.connId}-${data.name}-${s}`,
          name: s,
          nodeKind: 'schema' as const,
          connId: data.connId,
          dbType: data.dbType,
          dbName: data.name,
          schemaName: s,
        }))
        resolveAndKeepExpanded(children)
        return
      }
      const tables = await dsStore.loadTablesForDatabase(data.connId, data.name, data.schemaName)
      reportTreeLoadError(data.connId)
      resolveAndKeepExpanded(buildDbChildren(data.connId, data.name, tables, data.schemaName, data.dbType))
      return
    }

    if (data.nodeKind === 'schema') {
      const tables = await dsStore.loadTablesForDatabase(data.connId, data.dbName!, data.schemaName)
      reportTreeLoadError(data.connId)
      resolveAndKeepExpanded(buildDbChildren(data.connId, data.dbName!, tables, data.schemaName, data.dbType))
      return
    }

    if (data.nodeKind === 'packageGroup' && data.packageName) {
      // 规范/包体节点保留在前，成员按当前 Package 懒加载；进入数据库时不批量查参数。
      resolveAndKeepExpanded(
        await loadPackageMemberNodes(data as RoutineNavNode, getPackageMembers) as NavNode[]
      )
      return
    }

    if (data.nodeKind === 'folder' && data.folderKind && data.folderKind !== 'tables') {
      if (data.folderKind !== 'kafka' && !isDbObjectFolderSupported(data.dbType, data.folderKind as DbObjectFolderKind)) {
        resolveAndKeepExpanded([])
        return
      }
      const dbName = data.dbName!
      const schemaName = data.schemaName
      const idPrefix = schemaName ? `${data.connId}-${dbName}-${schemaName}` : `${data.connId}-${dbName}`
      const routineCtx = { connId: data.connId, dbType: data.dbType, dbName, schemaName, idPrefix }
      let names: string[] = []
      let kind: NavNode['objectKind'] = 'view'
      switch (data.folderKind) {
        case 'views':
          names = await dsStore.loadViewsForDatabase(data.connId, dbName, schemaName)
          kind = 'view'
          break
        case 'functions': {
          const objects = await dsStore.loadObjectsForDatabase(data.connId, dbName, schemaName, 'function')
          reportTreeLoadError(data.connId)
          resolveAndKeepExpanded(buildRoutineNodes(objects, 'function', routineCtx) as NavNode[])
          return
        }
        case 'procedures': {
          const objects = await dsStore.loadObjectsForDatabase(data.connId, dbName, schemaName, 'procedure')
          reportTreeLoadError(data.connId)
          resolveAndKeepExpanded(buildRoutineNodes(objects, 'procedure', routineCtx) as NavNode[])
          return
        }
        case 'packages': {
          // 包规范与包体一次取回，前端分组为「程序包 → 包规范 / 包体」
          const spec = await dsStore.loadObjectsForDatabase(data.connId, dbName, schemaName, 'package')
          const body = await dsStore.loadObjectsForDatabase(data.connId, dbName, schemaName, 'package_body')
          reportTreeLoadError(data.connId)
          resolveAndKeepExpanded(buildPackageNodes([...spec, ...body], routineCtx) as NavNode[])
          return
        }
        case 'triggers':
          names = await dsStore.loadTriggersForDatabase(data.connId, dbName, schemaName)
          kind = 'trigger'
          break
        case 'queries':
          resolveAndKeepExpanded(buildSavedQueryNodes(data.connId, dbName, schemaName, data.dbType))
          return
      }
      const children: NavNode[] = names.map((n, i) => ({
        id: `${data.folderKind}-${idPrefix}-${i}`,
        name: n,
        nodeKind: 'dbObject' as const,
        connId: data.connId,
        dbType: data.dbType,
        objectKind: kind,
        dbName,
        schemaName,
        isLeaf: true,
      }))
      resolveAndKeepExpanded(children)
      return
    }

    resolveAndKeepExpanded(data.children || [])
  } catch (e: any) {
    ElMessage.error(`加载失败: ${e?.message || '未知错误'}`)
    resolve([])
  }
}

watch(treeSearch, () => {
  if (!treeSearch.value.trim()) treeRef.value?.filter('')
})

watch(selectedConn, () => {
  treeSearch.value = ''
  treeRef.value?.filter('')
  // 切换连接时更新 Monaco Editor 语言
  const dbType = activeConnObj.value?.dbType
  if (sqlEditor) {
    const model = sqlEditor.getModel()
    if (model) {
      if (isMongoDbType(dbType)) {
        monaco.editor.setModelLanguage(model, 'javascript')
      } else if (isRedisDbType(dbType)) {
        monaco.editor.setModelLanguage(model, 'plaintext')
      } else {
        monaco.editor.setModelLanguage(model, 'sql')
      }
    }
  }
  // 切库/切连接后重新校验（不支持的方言或 NoSQL 会在此清除既有标记）
  void runSqlSyntaxCheck()
})

watch([aiPanelCollapsed, sqlFilesPanelVisible], () => layoutSqlEditor())

// 语法检测开关切换：立即刷新（打开时校验当前 SQL，关闭时清除标记）
// 结果标签上限归设置页管，store 只负责按上限淘汰
watch(() => ui.maxResultRuns, v => tabStore.setMaxResultRuns(Number(v)), { immediate: true })
watch(() => ui.sqlSyntaxCheck, () => { void runSqlSyntaxCheck() })

// 换连接就换方言：关键字 / 函数 / 数据类型 / 片段整套都要跟着换。
// 高亮不在此列 —— 它取全方言并集只注册一次，原因见 sqlTokenizer.ts
watch(() => activeConnObj.value?.dbType, () => reRegisterSqlCompletion())
// 片段开关切换：立即生效，无需重开 Tab
watch(() => ui.sqlSnippetSuggestions, () => reRegisterSqlCompletion())

function applyBrowserResult(targetTabId: string, r: WorkbenchBrowserResult, sets?: WorkbenchBrowserResult[], runId?: string) {
  const tab = tabStore.tabs.find(item => item.id === targetTabId)
  if (!tab) return
  const targetDbType = connections.value.find(connection => connection.id === Number(tab.connectionId || 0))?.dbType
  const prepareResult = (item: WorkbenchBrowserResult) => {
    if (item.kind === 'grid' && item.rows) injectVirtualPk(item.rows as any)
    const itemDbType = item.dbType ?? targetDbType
    const itemDatabase = item.dbName ?? tab.database
    const itemTableName = item.tableName ?? item.tableKey
    const strategy = getSchemaStrategy(itemDbType)
    const sqlSchema = item.paginationSql && (strategy === 'CATALOG_THEN_SCHEMA' || strategy === 'SCHEMA_ONLY')
      ? extractEditableSchemaName(item.paginationSql, itemDbType)
      : undefined
    const resultSchema = String(tab.schemaName || '').trim() || sqlSchema
    const qualifiedName = item.exportQualifiedName ?? (itemTableName
      ? qualifiedNameParts(itemTableName, itemDbType, itemDatabase, resultSchema)
      : undefined)
    return freezeWorkbenchResultContext(item, {
      dbType: itemDbType,
      database: itemDatabase,
      schema: resultSchema,
      tableName: itemTableName,
      qualifiedName,
      readOnly: item.readOnly || isResultDbTypeReadOnly(itemDbType)
    })
  }
  const preparedResult = prepareResult(r)
  const normalizedSets = sets?.length ? sets.map(prepareResult) : undefined
  tabStore.updateTabResult(targetTabId, preparedResult, normalizedSets, undefined, runId)
  // 结果属于后台结果运行时只归档：用户正在看旧结果标签，眼前的 UI 不能动。
  if (runId && tab.activeResultRunId && tab.activeResultRunId !== runId) return
  const targetIsActive = tabStore.activeTabId === targetTabId
  if (targetIsActive) revealOutputPanel()
  if (preparedResult.kind === 'code' && preparedResult.viewType !== 'dbObject') {
    tabStore.updateTabResultUi(targetTabId, { showDataTab: false, showTableListTab: false })
    return
  }
  if (preparedResult.kind === 'grid') {
    tabStore.updateTabResultUi(targetTabId, { showDataTab: true, showTableListTab: false })
  }
  if (targetIsActive) {
    activeResultTab.value = preparedResult.viewType === 'meta' ? 'structure' : preparedResult.viewType === 'dbObject' ? 'ddl' : 'data'
  }
}

/**
 * 批次结果构建、行值归一化、可编辑 SELECT 判定和分页闸门都已移到
 * `utils/workbench/batchResults.ts` + `editableSelect.ts`（那里能单测）。
 * 组件里只保留一层薄封装，由调用方显式传入目标 tab 的 dbType。
 */
function buildBatchResultSets(res: SqlResult, fullSql: string, dbType?: string): WorkbenchBrowserResult[] {
  return buildBatchSets(res, fullSql, dbType)
}

/** Load more Redis keys into a type folder */
async function loadMoreRedisKeys(loadMoreNode: NavNode) {
  const tree = treeRef.value as any
  if (!tree) return

  // Find parent folder node
  const parentNode = tree.store?.nodesMap?.[loadMoreNode.id]?.parent
  if (!parentNode) return
  const folderData: NavNode = parentNode.data
  const folderType = REDIS_TYPE_FOLDERS.find(f => folderData.name === f.label)?.type
  if (!folderType) return

  const dbIndex = Number(folderData.dbName || 0)
  const children: NavNode[] = []
  let cursor = folderData.redisCursor ?? 0
  let scanned = 0

  try {
    while (scanned < REDIS_SCAN_BATCH && cursor >= 0) {
      const result = await redisScanKeys(folderData.connId, dbIndex, '*', cursor, REDIS_SCAN_BATCH)
      const keysOfType = result.keys.filter(k => k.type === folderType)
      for (const k of keysOfType) {
        children.push({
          id: `key-${folderData.connId}-${dbIndex}-${folderType}-${k.key}`,
          name: k.key,
          nodeKind: 'dbObject' as const,
          objectKind: 'key' as any,
          connId: folderData.connId,
          dbName: folderData.dbName,
          dbType: folderData.dbType,
          tableKey: k.key,
          isLeaf: true,
        })
        scanned++
        if (scanned >= REDIS_SCAN_BATCH) break
      }
      cursor = result.finished ? -1 : result.cursor
      if (result.finished) break
    }

    folderData.redisCursor = cursor
    if (!folderData.redisLoadedKeys) folderData.redisLoadedKeys = []
    folderData.redisLoadedKeys.push(...children.map(c => c.tableKey!))

    // Remove old loadMore node
    const loadMoreTreeNode = tree.store?.nodesMap?.[loadMoreNode.id]
    if (loadMoreTreeNode) {
      const idx = parentNode.childNodes.indexOf(loadMoreTreeNode)
      if (idx !== -1) parentNode.childNodes.splice(idx, 1)
      delete tree.store.nodesMap[loadMoreNode.id]
    }

    // Append new key nodes
    const newChildNodes = children.map(n => {
      const child = new (tree.store!.constructor as any).Node({
        data: n,
        store: tree.store,
        parent: parentNode,
      })
      child.isLeaf = true
      return child
    })
    parentNode.childNodes.push(...newChildNodes)

    // Add new loadMore if there are more keys
    if (cursor >= 0) {
      const moreNode: NavNode = {
        id: `loadmore-${folderData.connId}-${dbIndex}-${folderType}-${Date.now()}`,
        name: '加载更多…',
        nodeKind: 'loadMore' as const,
        connId: folderData.connId,
        dbName: folderData.dbName,
        dbType: folderData.dbType,
        isLeaf: true,
      }
      const moreTreeNode = new (tree.store!.constructor as any).Node({
        data: moreNode,
        store: tree.store,
        parent: parentNode,
      })
      moreTreeNode.isLeaf = true
      parentNode.childNodes.push(moreTreeNode)
    }
  } catch (e: any) {
    ElMessage.error(`Redis 加载更多失败: ${e?.message || '未知错误'}`)
  }
}

/** Load next batch of tables into the "Tables" folder node */
function loadMoreTables(loadMoreNode: NavNode) {
  const tree = treeRef.value as any
  if (!tree) return

  // NoSQL loadMore handling
  if (isNoSqlDbType(loadMoreNode.dbType)) {
    if (isRedisDbType(loadMoreNode.dbType)) {
      loadMoreRedisKeys(loadMoreNode)
    }
    // MongoDB loadMore is handled in loadMongoChildNode via lazy load
    return
  }

  const tablesFolderNodeId = loadMoreNode.id
    .replace(/^loadmore-/, 'fold-tables-')
    .replace(/-\d+$/, '')
  const folderTreeNode = tree.store?.nodesMap?.[tablesFolderNodeId]
  if (!folderTreeNode) return

  const folderData: NavNode = folderTreeNode.data
  if (!folderData.allTables) return

  const currentCount = folderData.tableBatchSize ?? TABLE_BATCH_SIZE
  const nextBatch = folderData.allTables.slice(currentCount, currentCount + TABLE_BATCH_SIZE)
  if (nextBatch.length === 0) return

  const idPrefix = folderData.schemaName
    ? `${folderData.connId}-${folderData.dbName}-${folderData.schemaName}`
    : `${folderData.connId}-${folderData.dbName}`

  const newNodes = buildTableNodes(idPrefix, folderData.connId, folderData.dbName!, nextBatch, currentCount, folderData.schemaName, folderData.dbType)

  const retainedNodes = folderTreeNode.childNodes
    .filter((child: any) => child.data?.id !== loadMoreNode.id)
    .map((child: any) => child.data as NavNode)

  const newCount = currentCount + nextBatch.length
  folderData.tableBatchSize = newCount
  const nextChildren = [...retainedNodes, ...newNodes]

  if (newCount < folderData.allTables.length) {
    nextChildren.push({
      id: `loadmore-${idPrefix}-${Math.floor(newCount / TABLE_BATCH_SIZE)}`,
      name: `加载更多…（已显示 ${newCount.toLocaleString('zh-CN')} / ${folderData.allTables.length.toLocaleString('zh-CN')}）`,
      nodeKind: 'loadMore' as const,
      connId: folderData.connId,
      dbType: folderData.dbType,
      dbName: folderData.dbName,
      schemaName: folderData.schemaName,
      isLeaf: true,
    })
  }

  if (typeof tree.updateKeyChildren !== 'function') {
    ElMessage.error('当前对象树不支持增量加载，请刷新连接后重试')
    return
  }
  tree.updateKeyChildren(tablesFolderNodeId, nextChildren)
  const updatedFolderNode = tree.store?.nodesMap?.[tablesFolderNodeId]
  if (updatedFolderNode) updatedFolderNode.loaded = true
}

function openKafkaTab(
  connectionId: number,
  kind: 'cluster' | 'topic' | 'consumerGroup',
  title: string,
  payload: { topicName?: string; groupId?: string }
) {
  const existing = tabStore.tabs.find(t =>
    t.mode === 'kafka' &&
    t.connectionId === connectionId &&
    t.kafkaInfo?.kind === kind &&
    (kind === 'cluster' || t.kafkaInfo?.topicName === payload.topicName || t.kafkaInfo?.groupId === payload.groupId)
  )
  if (existing) {
    tabStore.switchTab(existing.id)
    return
  }
  tabStore.createTab({
    mode: 'kafka',
    connectionId,
    database: '',
    title,
    kafkaInfo: {
      kind,
      title,
      ...payload
    }
  })
}

function openVectorTab(connectionId: number, collection: string, dbType?: string, dimension?: number | null) {
  const existing = tabStore.tabs.find(t =>
    t.mode === 'vector' &&
    t.connectionId === connectionId &&
    t.vectorInfo?.collection === collection
  )
  if (existing) {
    tabStore.switchTab(existing.id)
    return
  }
  tabStore.createTab({
    mode: 'vector',
    connectionId,
    database: '',
    title: collection,
    vectorInfo: {
      title: collection,
      collection,
      dbType,
      dimension: dimension ?? null
    }
  })
}

function onTreeKeydown(event: KeyboardEvent) {
  const binding = shortcutStore.getBinding('workbench.refreshTree')
  if (!binding.key || event.isComposing || event.repeat || event.defaultPrevented) return
  if (event.key.toLowerCase() !== binding.key.toLowerCase()
    || Boolean(event.ctrlKey || event.metaKey) !== Boolean(binding.ctrlKey)
    || event.shiftKey !== Boolean(binding.shiftKey)
    || event.altKey !== Boolean(binding.altKey)) return
  const target = event.target as HTMLElement | null
  if (target?.closest('input, textarea, [contenteditable="true"]')) return
  const data = treeRef.value?.getCurrentNode() as NavNode | undefined
  if (!data || data.nodeKind === 'loadMore') return
  event.preventDefault()
  event.stopPropagation()
  void refreshTree(data)
}

async function onTreeRowClick(event: MouseEvent, data: NavNode) {
  if (data.nodeKind !== 'loadMore' && !isTreeLeaf(data)) {
    const content = (event.currentTarget as HTMLElement | null)?.closest('.el-tree-node__content')
    const expandIcon = content?.querySelector<HTMLElement>('.el-tree-node__expand-icon:not(.is-leaf)')
    expandIcon?.click()
  }
  await onTreeNodeClick(data)
}

/**
 * Mongo 生成脚本（单击集合 / 生成 find() / countDocuments()）的落点。
 *
 * 原地替换仅用于同连接、同库的空白 query/script；非空草稿和后台页签保留。
 * 生成脚本的插入操作可在匹配的活动页签追加，其他情况新建绑定目标上下文的页签。
 */
function openMongoScriptTab(data: NavNode, script: string) {
  const dbName = String(data.dbName || '')
  const tab = tabStore.createTab({
    mode: 'query',
    connectionId: data.connId,
    database: dbName,
    sql: script,
    title: data.tableKey || dbName || 'Mongo 查询'
  })
  tabStore.switchTab(tab.id)
  const model = getOrCreateModel(tab.modelUri, script)
  if (sqlEditor) {
    sqlEditor.setModel(model)
    sqlEditor.setValue(script)
  }
  tabStore.updateTabSql(tab.id, script)
  layoutSqlEditor()
}

function writeMongoScriptToWorkbench(data: NavNode, script: string, insert: boolean) {
  const tab = tabStore.activeTab
  if (tab && (tab.mode === 'query' || tab.mode === 'script')
    && Number(tab.connectionId || 0) === Number(data.connId || 0)
    && String(tab.database || '') === String(data.dbName || '')) {
    if (insert) {
      insertToEditor(`${script}\n`, false)
    } else if (!tab.sql.trim() && !(sqlEditor?.getValue() || '').trim()) {
      sqlEditor?.setValue(script)
      tabStore.updateTabSql(tab.id, script)
    } else {
      openMongoScriptTab(data, script)
    }
    return
  }
  openMongoScriptTab(data, script)
}

function openMySqlPartitionQuery(data: NavNode) {
  const tableName = data.parentTableKey || data.tableKey
  const databaseName = data.parentDbName || data.dbName || ''
  const partitionName = data.parentPartitionName || data.partitionName
  if (!supportsMySqlPartitions(data.dbType) || !tableName || !partitionName) return

  const sql = buildMySqlPartitionSelectSql(tableName, partitionName, databaseName, data.schemaName)
  const displayPartition = data.subpartitionName
    ? `${partitionName} / ${data.subpartitionName}`
    : partitionName
  const title = `${tableName} · ${displayPartition}`
  let tab = tabStore.tabs.find(item =>
    (item.mode === 'query' || item.mode === 'script') &&
    item.connectionId === data.connId &&
    item.database === databaseName &&
    (item.schemaName || '') === (data.schemaName || '') &&
    item.sql === sql
  )
  if (!tab) {
    tab = tabStore.createTab({
      mode: 'query',
      connectionId: data.connId,
      database: databaseName,
      schemaName: data.schemaName,
      title,
      sql
    })
  }

  tabStore.switchTab(tab.id)
  const model = getOrCreateModel(tab.modelUri, sql)
  if (sqlEditor) {
    sqlEditor.setModel(model)
    sqlEditor.setValue(sql)
  }
  tabStore.updateTabSql(tab.id, sql)
  layoutSqlEditor()
  void runSql(sql, 'all', { targetTabId: tab.id })
}

async function onTreeNodeClick(data: NavNode) {
  // Handle "load more" click
  if (data.nodeKind === 'loadMore') {
    loadMoreTables(data)
    return
  }

  if (isVectorDbType(data.dbType)) {
    if (data.nodeKind === 'dbObject' && data.objectKind === 'vectorCollection' && data.tableKey) {
      openVectorTab(data.connId, data.tableKey, data.dbType, data.vectorDimension)
    }
    return
  }

  if (isKafkaDbType(data.dbType)) {
    if (data.nodeKind === 'folder' && data.kafkaKind === 'cluster') {
      openKafkaTab(data.connId, 'cluster', 'Kafka Cluster', {})
      return
    }
    if (data.nodeKind === 'dbObject' && data.objectKind === 'kafkaCluster') {
      openKafkaTab(data.connId, 'cluster', 'Kafka Cluster', {})
      return
    }
    if (data.nodeKind === 'dbObject' && data.objectKind === 'kafkaTopic' && data.tableKey) {
      openKafkaTab(data.connId, 'topic', data.tableKey, { topicName: data.tableKey })
      return
    }
    if (data.nodeKind === 'dbObject' && data.objectKind === 'kafkaConsumerGroup' && data.tableKey) {
      openKafkaTab(data.connId, 'consumerGroup', data.tableKey, { groupId: data.tableKey })
      return
    }
  }

  const connId = data.connId
  const dbName = data.dbName ?? data.parentDbName ?? ''

  // Always update status bar to reflect the browsed node's context
  setBrowserContextFromNode(data)

  if (data.nodeKind === 'key' && data.partitionName) {
    openMySqlPartitionQuery(data)
    return
  }

  // Only switch query/script tab connection context on database/schema clicks.
  // Data/meta/ddl tabs are locked to their original connection — never corrupt them.
  if (data.nodeKind === 'folder' && (data.folderKind === 'tables' || data.name.startsWith('表'))) {
    if (tabStore.activeTab) tabStore.updateTabResultUi(tabStore.activeTab.id, { showDataTab: false, showTableListTab: true })
    const tablesKey = data.schemaName ? `${dbName}/${data.schemaName}` : dbName
    if (tableFolderError(data)) {
      setResultState({ breadcrumb: `对象浏览 · ${data.schemaName || dbName} · 表`, subtitle: '加载失败，请在对象树点击重试', kind: 'code', columns: [], rows: [], code: dsStore.getConnectionState(connId).tablesErrors?.[tablesKey] || '元数据加载失败' })
      return
    }
    const tables = dsStore.getConnectionState(connId).tablesMap[tablesKey] ?? []
    setResultState({
      breadcrumb: `对象浏览 · ${data.schemaName ? `${data.schemaName} · ` : ''}表`,
      subtitle: tables.length > 0 ? `共 ${tables.length.toLocaleString('zh-CN')} 张表` : '暂无表',
      kind: 'grid',
      viewType: 'data',
      columns: [
        { prop: 'tableName', label: '表名', minWidth: 240 }
      ],
      rows: tables.map(tableName => ({ tableName })) as any
    })
    activeResultTab.value = 'tables'
    layoutSqlEditor()
    return
  }

  // Handle views/functions/procedures/triggers folder clicks — show list
  if (data.nodeKind === 'folder' && data.folderKind && data.folderKind !== 'tables' && data.dbName) {
    if (tabStore.activeTab) tabStore.updateTabResultUi(tabStore.activeTab.id, { showDataTab: false, showTableListTab: true })
    const kindLabel: Record<string, string> = { views: '视图', functions: '函数', procedures: '存储过程', packages: '程序包', triggers: '触发器', queries: '查询' }
    const label = kindLabel[data.folderKind] || data.folderKind
    const mapKey = data.schemaName ? `${data.dbName}/${data.schemaName}` : data.dbName
    const state = dsStore.getConnectionState(data.connId)
    const objectNames = (objectKind: string) =>
      (state.objectsMap[dsStore.buildObjectsKey(data.dbName!, data.schemaName, objectKind)] ?? []).map(o => o.name)
    let names: string[] = []
    switch (data.folderKind) {
      case 'views': names = state.viewsMap[mapKey] ?? []; break
      case 'functions': names = objectNames('function'); break
      case 'procedures': names = objectNames('procedure'); break
      case 'packages': names = objectNames('package'); break
      case 'triggers': names = state.triggersMap[mapKey] ?? []; break
      case 'queries': names = savedQueriesFor(data.connId, data.dbName, data.schemaName).map(q => q.name); break
    }
    setResultState({
      breadcrumb: `对象浏览 · ${data.schemaName ? `${data.schemaName} · ` : ''}${label}`,
      subtitle: names.length > 0 ? `共 ${names.length.toLocaleString('zh-CN')} 个${label}` : `暂无${label}`,
      kind: 'grid',
      viewType: 'data',
      columns: [
        { prop: 'name', label: '名称', minWidth: 200 },
        { prop: 'type', label: '类型', width: 120 },
      ],
      rows: names.map(n => ({ name: n, type: label })) as any
    })
    activeResultTab.value = 'tables'
    layoutSqlEditor()
    return
  }

  // NoSQL: MongoDB collection click → fill editor with find query
  if (data.nodeKind === 'dbObject' && data.objectKind === 'query' && data.dbName) {
    openSavedQueryNode(data)
    return
  }

  if (data.nodeKind === 'table' && isMongoDbType(data.dbType) && data.tableKey && data.dbName) {
    writeMongoScriptToWorkbench(data, `db.${data.tableKey}.find({}).limit(20)`, false)
    return
  }

  // NoSQL: Redis key click → open/reuse an isolated Redis result tab
  if (data.nodeKind === 'dbObject' && isRedisDbType(data.dbType) && data.tableKey && data.dbName) {
    const redisConnId = data.connId || selectedConn.value
    const redisDbName = String(data.dbName)
    let redisTab = tabStore.tabs.find(t =>
      t.mode === 'redis' && t.title === data.tableKey && t.connectionId === redisConnId && t.database === redisDbName
    )
    if (redisTab) {
      tabStore.switchTab(redisTab.id)
    } else {
      redisTab = tabStore.createTab({
        mode: 'redis',
        connectionId: redisConnId,
        database: redisDbName,
        title: data.tableKey
      })
    }

    layoutSqlEditor()
    return
  }

  if (data.nodeKind === 'table' && data.tableKey) {
    const database = data.dbName || ''
    const tableTitle = isIoTdbType(data.dbType) ? buildIoTdbPath(database, data.tableKey) : data.tableKey
    const existingTab = tabStore.tabs.find(t =>
      t.mode === 'data' && t.title === tableTitle && t.connectionId === (connId || selectedConn.value)
      && t.database === database && (t.schemaName || '') === (data.schemaName || '')
    )
    if (existingTab) {
      tabStore.switchTab(existingTab.id)
      return
    }

    tabStore.createTab({
      mode: 'data',
      connectionId: connId || selectedConn.value,
      database,
      schemaName: data.schemaName,
      title: tableTitle
    })
    return
  }

  if (data.nodeKind === 'meta' && data.metaKey && data.parentTableKey && data.parentDbName) {
    const metaTitle = `${data.parentTableKey} · ${data.metaKey}`
    const existingMetaTab = tabStore.tabs.find(t =>
      t.mode === 'meta' && t.connectionId === (connId || selectedConn.value)
      && t.database === data.parentDbName
      && (t.metaInfo?.schemaName ?? t.schemaName ?? '') === (data.schemaName ?? '')
      && t.metaInfo?.tableKey === data.parentTableKey
      && t.metaInfo?.metaKey === data.metaKey
    )
    if (existingMetaTab) {
      tabStore.switchTab(existingMetaTab.id)
      return
    }

    const metaTab = tabStore.createTab({
      mode: 'meta',
      connectionId: connId || selectedConn.value,
      database: data.parentDbName,
      schemaName: data.schemaName,
      title: metaTitle,
      metaInfo: {
        tableKey: data.parentTableKey,
        dbName: data.parentDbName,
        schemaName: data.schemaName,
        metaKey: data.metaKey as any
      }
    })

    tabStore.updateTabResultUi(metaTab.id, { showDataTab: true, showTableListTab: false })
    return
  }

  if (data.nodeKind === 'dbObject' && data.objectKind && data.dbName) {
    if (data.objectKind === 'view') {
      const existingViewTab = tabStore.tabs.find(t =>
        t.mode === 'data' && t.title === data.name && t.connectionId === (connId || selectedConn.value) &&
        t.database === data.dbName && String(t.schemaName || '') === String(data.schemaName || '')
      )
      if (existingViewTab) {
        tabStore.switchTab(existingViewTab.id)
        return
      }
      tabStore.createTab({
        mode: 'data',
        connectionId: connId || selectedConn.value,
        database: data.dbName,
        schemaName: data.schemaName,
        title: data.name
      })
    } else {
      const kindLabels: Record<string, string> = { view: '视图', function: '函数', procedure: '存储过程', trigger: '触发器', package: '包规范', package_body: '包体' }
      // 包规范 / 包体节点在树上显示为「包规范」「包体」，DDL 标题要用真实对象名
      const objectName = data.objectInfo?.name || data.name
      const ddlTitle = `${kindLabels[data.objectKind] || data.objectKind} ${objectName}`
      const existingDdlTab = tabStore.tabs.find(t =>
        t.mode === 'ddl' &&
        t.connectionId === (connId || selectedConn.value) &&
        t.database === data.dbName &&
        String(t.schemaName || '') === String(data.schemaName || '') &&
        t.objectInfo?.objectKind === data.objectKind &&
        t.objectInfo?.objectName === objectName
      )
      if (existingDdlTab) {
        tabStore.switchTab(existingDdlTab.id)
        return
      }
      tabStore.createTab({
        mode: 'ddl',
        connectionId: connId || selectedConn.value,
        database: data.dbName,
        schemaName: data.schemaName,
        title: ddlTitle,
        objectInfo: {
          objectKind: data.objectKind as any,
          objectName,
          dbName: data.dbName,
          schemaName: data.schemaName
        }
      })
    }
    return
  }

  if (tabStore.activeTab) tabStore.updateTabResultUi(tabStore.activeTab.id, { showDataTab: true, showTableListTab: false })
  if (activeResultTab.value === 'tables') activeResultTab.value = 'data'
}

function onTreeNodeExpand(data: NavNode) {
  if (data.nodeKind === 'loadMore') return
  setBrowserContextFromNode(data)
}

// 侧栏「新建连接」：唤起 MainLayout 的连接中心对话框并直接进入新建表单，
// 保留工作台现场（不做整页路由跳转）。保存成功后 dsStore 更新会驱动对象树刷新。
function openNewConnection() {
  requestConnectionCenter('create')
}

// 侧栏「导入连接」：直接复用连接中心已有的各类导入入口，
// 不在工作台重复实现导入逻辑。
function openImportConnection(cmd: string) {
  requestConnectionCenter(cmd as ConnectionCenterMode)
}

// 刷新对象树时，「重载子树」= 把节点 childNodes 清空后重新 expand()，
// 新建出来的子节点默认全是折叠的。如果不管，用户刚重命名/新建/删除完一张表，
// 整个「表 / 视图 / 函数…」文件夹层就塌回去了 —— 名义上叫刷新，实际是折叠。
// 所以重置前先记下子树里已展开的节点 id（id 由 buildDbChildren 等按
// `fold-tables-${connId}-${dbName}` 规则生成，跨重载稳定），重载后按 id 逐层恢复。
function collectExpandedNodeIds(node: any, acc: Set<string> = new Set()): Set<string> {
  for (const child of node?.childNodes || []) {
    const id = child?.data?.id
    if (child?.expanded && id) acc.add(String(id))
    collectExpandedNodeIds(child, acc)
  }
  return acc
}

// 逐层恢复：expand(callback) 会在 loadData 完成后回调，懒加载层级才能接着往下展开。
// 只对「之前展开过且现在还折叠」的节点调 expand()，避免回调里再次触发自身造成递归。
function restoreExpandedNodeIds(node: any, ids: Set<string>): void {
  if (!ids.size) return
  for (const child of node?.childNodes || []) {
    const id = child?.data?.id ? String(child.data.id) : ''
    if (id && ids.has(id) && !child.expanded) {
      child.expand(() => {
        restoreExpandedNodeIds(child, ids)
        scheduleTreeRefilter()
      })
    } else {
      restoreExpandedNodeIds(child, ids)
    }
  }
}

// 搜索框有内容时重载子树，必须在子节点加载完后重跑一次过滤，否则树会整块消失：
// el-tree 的 filter() 里父节点自身不匹配时，要靠「至少一个子节点匹配」才被救回可见；
// 重载瞬间 childNodes 是空的，此时若过滤器跑到库节点（名字 main 通常不匹配搜索词），
// 它既不匹配又没有子节点可救，就被永久标记 visible=false，之后子节点加载出来也没人再
// 跑过滤器 —— 结果是重命名/建表/删表后整个子树隐藏，用户必须清空搜索框重输才恢复。
// 另外新加载的节点默认 visible=true，不重跑过滤还会漏出不匹配搜索词的节点。
// 用 timer 合并多次调用：懒加载是逐层回调的，只在整串展开安静下来后过滤一次。
let treeRefilterTimer: number | undefined
function scheduleTreeRefilter(): void {
  if (treeRefilterTimer) window.clearTimeout(treeRefilterTimer)
  treeRefilterTimer = window.setTimeout(() => {
    treeRefilterTimer = undefined
    if (treeSearch.value) treeRef.value?.filter(treeSearch.value)
  }, 80)
}

function reloadTreeNodeKeepingExpanded(node: any): void {
  const expandedIds = collectExpandedNodeIds(node)
  node.loaded = false
  node.loading = false
  node.childNodes = []
  node.expand(() => {
    restoreExpandedNodeIds(node, expandedIds)
    scheduleTreeRefilter()
  })
}

async function refreshTree(targetNode?: NavNode) {
  // Determine the connection to refresh: prefer the target node's connection,
  // fall back to the active tab's connection.
  const connId = targetNode?.connId ?? selectedConn.value
  if (!connId) return

  const tree = treeRef.value as any
  if (!tree?.store?.nodesMap) { ElMessage.success('对象树已刷新'); return }

  // Evict backend Caffeine cache so the next API call returns fresh metadata
  try { await evictMetadataCache(connId) } catch { /* non-critical, continue */ }
  // Drop lazily-loaded completion columns for this connection so they reload fresh.
  clearColumnCache(connId)

  // If a specific database/schema was targeted, refresh only that subtree
  const targetDbName = targetNode?.dbName ?? targetNode?.parentDbName
  if (targetDbName && (targetNode?.nodeKind === 'database' || targetNode?.nodeKind === 'schema' || targetNode?.nodeKind === 'table' || targetNode?.nodeKind === 'folder' || targetNode?.nodeKind === 'meta')) {
    // Clear frontend cache for this database so the next load hits the API
    const state = dsStore.getConnectionState(connId)
    const schemaName = targetNode?.schemaName
    const cacheKey = schemaName ? `${targetDbName}/${schemaName}` : targetDbName
    delete state.tablesMap[cacheKey]
    delete state.viewsMap[cacheKey]
    delete state.functionsMap[cacheKey]
    delete state.proceduresMap[cacheKey]
    delete state.triggersMap[cacheKey]

    // Find the database or schema node in the tree and reload its children
    const dbNodeId = targetNode?.nodeKind === 'schema'
      ? `schema-${connId}-${targetDbName}-${targetNode.schemaName}`
      : `db-${connId}-${targetDbName}`
    const dbNode = tree.store.nodesMap[dbNodeId]
    if (dbNode) {
      reloadTreeNodeKeepingExpanded(dbNode)
      ElMessage.success('对象树已刷新')
      return
    }
  }

  // Full connection refresh fallback
  await dsStore.refreshConnection(connId)
  const connNode = tree.store.nodesMap[`conn-${connId}`]
  if (connNode) {
    reloadTreeNodeKeepingExpanded(connNode)
  }
  ElMessage.success('对象树已刷新')
}

async function refreshTreeAfterMetadataChange(connId: number, databaseName?: string, schemaName?: string) {
  try {
    const state = dsStore.getConnectionState(connId)
    const strategy = state.strategyLoaded ? state.strategy : await dsStore.loadStrategyForConnection(connId)
    const targetNode: NavNode = strategy === 'CATALOG_THEN_SCHEMA' && databaseName && schemaName
      ? {
          id: `schema-${connId}-${databaseName}-${schemaName}`,
          name: schemaName,
          nodeKind: 'schema',
          connId,
          dbName: databaseName,
          schemaName,
        }
      : databaseName
        ? {
            id: `db-${connId}-${databaseName}`,
            name: databaseName,
            nodeKind: 'database',
            connId,
            dbName: databaseName,
          }
        : {
            id: `conn-${connId}`,
            name: '',
            nodeKind: 'conn',
            connId,
          }
    await refreshTree(targetNode)
  } catch (error) {
    console.warn('[Workbench] SQL succeeded but object tree refresh failed', error)
    ElMessage.warning('SQL 已执行，但对象树刷新失败，请手动刷新')
  }
}

// Provide tree refresh callback for tab sub-components (DesignerTab uses it after DDL execution)
provide('workbench:refreshTree', refreshTree)

/* ============ 右键菜单 ============ */

interface CtxMenuItem {
  label: string
  action?: string
  shortcut?: string
  icon?: any
  divider?: boolean
  danger?: boolean
  disabled?: boolean
  children?: CtxMenuItem[]
  toolId?: string
  description?: string
}
function schemaDdlMenuItems(): CtxMenuItem[] {
  return [
    { label: '快速导出 Schema', action: 'export-schema-quick', icon: Document },
    {
      label: 'Schema / DDL',
      icon: Document,
      children: [
        { label: '高级 DDL 导出…', action: 'export-schema-advanced', icon: Document },
        { label: '复制全部 DDL', action: 'copy-schema-full', icon: CopyDocument },
        { label: '仅导出表', action: 'export-schema-tables', icon: Document },
        { label: '导出表和索引', action: 'export-schema-tables-indexes', icon: Document },
        { label: '导出完整对象', action: 'export-schema-full', icon: Document },
        { label: '发送到 SQL 编辑器', action: 'schema-to-editor', icon: Edit },
        { label: translateOr('dataToolsShared.workbench.sendToDataSync', '发送到结构同步'), action: 'data-sync', icon: SetUp }
      ]
    }
  ]
}

const installedContextTools = ref<ToolItem[]>([])
let installedContextToolsLoadedAt = 0
let installedContextToolsLoading: Promise<void> | null = null

function loadInstalledContextTools(force = false): Promise<void> {
  if (!force && Date.now() - installedContextToolsLoadedAt < 15_000) return Promise.resolve()
  if (installedContextToolsLoading) return installedContextToolsLoading
  installedContextToolsLoading = listInstalledPluginTools()
    .then(tools => {
      installedContextTools.value = tools.map(normalizePluginTool)
      installedContextToolsLoadedAt = Date.now()
    })
    .catch(() => {
      installedContextTools.value = []
      installedContextToolsLoadedAt = 0
    })
    .finally(() => {
      installedContextToolsLoading = null
    })
  return installedContextToolsLoading
}

const contextToolCatalog = computed<ToolItem[]>(() => {
  const builtInIds = new Set(TOOL_CATALOG.map(tool => tool.id))
  return [
    ...TOOL_CATALOG,
    ...installedContextTools.value.filter(tool => !builtInIds.has(tool.id)),
  ]
})

function appendContextTools(data: NavNode, items: CtxMenuItem[]): CtxMenuItem[] {
  const tools = toolsForWorkbenchNode(data, contextToolCatalog.value)
  if (!tools.length) return items
  const children = tools.map<CtxMenuItem>(tool => ({
    label: tool.pluginKey ? `${tool.name} · 插件` : tool.name,
    action: 'launch-tool',
    toolId: tool.id,
    description: tool.description,
    icon: SetUp,
  }))
  return [
    ...items,
    ...(items.length && !items[items.length - 1]?.divider ? [{ divider: true, label: '' } as CtxMenuItem] : []),
    { label: '更多工具与插件', icon: SetUp, children },
  ]
}

function nodeDbType(data?: NavNode | null): string | undefined {
  if (!data) return activeConnObj.value?.dbType
  return data.dbType || connections.value.find(c => c.id === data.connId)?.dbType || activeConnObj.value?.dbType
}

function manifestAllowsNodeAction(dbType: string | undefined, action: Parameters<typeof isDbObjectActionSupported>[2]): boolean {
  if (!databaseCapabilities.hasSnapshot) return true
  if (action === 'create' || action === 'rename' || action === 'drop') {
    return databaseCapabilities.supports(dbType, 'ddl')
  }
  if (action === 'generateInsert' || action === 'generateUpdate') {
    return databaseCapabilities.supports(dbType, 'tableDataEdit')
  }
  if (action === 'invoke' || action === 'toggle') {
    return databaseCapabilities.supports(dbType, 'routineExecution')
  }
  return true
}

function supportsNodeAction(data: NavNode, objectKind: DbObjectKind, action: Parameters<typeof isDbObjectActionSupported>[2]): boolean {
  const dbType = nodeDbType(data)
  return manifestAllowsNodeAction(dbType, action) && isDbObjectActionSupported(dbType, objectKind, action)
}

function supportsFolderCreate(data: NavNode): boolean {
  const objectKind = folderToObjectKind(data.folderKind as DbObjectFolderKind | undefined)
  return !!objectKind && supportsNodeAction(data, objectKind, 'create')
}

function nodeObjectKind(data: NavNode): DbObjectKind | null {
  if (data.nodeKind === 'table') return 'table'
  if (
    data.nodeKind === 'dbObject' &&
    (data.objectKind === 'view' ||
      data.objectKind === 'function' ||
      data.objectKind === 'procedure' ||
      data.objectKind === 'package' ||
      data.objectKind === 'package_body' ||
      data.objectKind === 'trigger' ||
      data.objectKind === 'query')
  ) {
    return data.objectKind
  }
  return null
}

/**
 * DROP TRIGGER 是否必须带 `ON <table>`。
 *
 * 只有 PG 系是这样。这里的口径与后端 MetadataServiceImpl.getTriggerTable 的 PG 分支
 * （POSTGRE / OPENGAUSS / GAUSS / KINGBASE / COCKROACH）严格对齐 —— 前端判定要带 ON、
 * 后端却查不出父表会直接把删除卡死。
 * 不复用 ddlGenerator.isPGFamily：它按精确串匹配且不归一下划线（KINGBASE_ES 命中而
 * KINGBASEES 不命中），且把 DUCKDB / REDSHIFT 也算进 PG 系 —— 这两个没有触发器。
 */
function isPgFamilyTriggerDrop(dbType: string): boolean {
  const t = (dbType || '').toUpperCase().replace(/[\s_-]/g, '')
  return ['POSTGRE', 'OPENGAUSS', 'GAUSS', 'KINGBASE', 'COCKROACH'].some(k => t.includes(k))
}

/**
 * 右键节点生成的 SQL 能否直接在当前活动 tab 里执行。
 *
 * 判定只看「SQL 落到活动 tab 的连接上会不会跑到别的地方」：
 *  - 连接不同 → 必须换 tab（PG 方言 SQL 发到 MySQL 连接上是硬故障）；
 *  - 连接相同但库不同，且方言是 CATALOG_THEN_SCHEMA（PG 系 / SQL Server）→ 必须换 tab：
 *    这类方言的限定名只有 schema，库是靠连接池 URL 切的，SQL 里体现不出来。
 *  - CATALOG_ONLY（MySQL 系）的限定名自带库名，跨库也能正确执行；
 *    SCHEMA_ONLY（Oracle 系）树上的「库」层本身就是 schema，同样自带限定 —— 都可原地跑。
 */
function nodeNeedsOwnRunTab(data: NavNode, dbType: string): boolean {
  const nodeConnId = Number(data.connId || 0)
  if (!nodeConnId) return false
  const activeConnId = Number(tabStore.activeTab?.connectionId || 0)
  if (nodeConnId !== activeConnId) return true
  if (getSchemaStrategy(dbType) !== 'CATALOG_THEN_SCHEMA') return false
  const nodeDb = (data.dbName || '').trim()
  const activeDb = (tabStore.activeTab?.database || '').trim()
  return !!nodeDb && nodeDb !== activeDb
}

/**
 * 关系型右键生成 SQL（gen-select / gen-insert / gen-update）的落点。
 *
 * SQL 是按「节点」的方言生成的，直接插进活动 tab 时，若活动 tab 绑的是别的连接
 * （或 CATALOG_THEN_SCHEMA 方言下的别的库），就会把 Oracle 方言 SQL 发到 MySQL
 * 连接之类的硬故障。此时新建一个绑定节点上下文的 query tab 承载这段 SQL；
 * 判定规则与 open-data 一致，复用 nodeNeedsOwnRunTab。
 */
function writeGeneratedSqlToWorkbench(data: NavNode, dbType: string, sql: string) {
  if (!nodeNeedsOwnRunTab(data, dbType)) {
    insertToEditor(`${sql}\n`, false)
    return
  }
  const runTab = tabStore.createTab({
    mode: 'query',
    connectionId: data.connId,
    database: data.dbName,
    schemaName: data.schemaName,
    sql,
    title: data.tableKey || data.name || 'SQL 查询'
  })
  tabStore.switchTab(runTab.id)
  const model = getOrCreateModel(runTab.modelUri, runTab.sql)
  if (sqlEditor) sqlEditor.setModel(model)
  layoutSqlEditor()
}

const LIMITED_OBJECT_MENU_DB_TYPES = new Set([
  'APACHEIOTDB', 'IOTDB',
  'SELECTDB', 'KWDB',
  'MANTICORESEARCH', 'MANTICORE',
  'QUESTDB', 'TRINO',
  'APACHESPARK', 'SPARK'
])
const VERIFIED_READ_OBJECT_MENU_ACTIONS = new Set([
  'open-data', 'open-sql-query', 'gen-select', 'copy-name',
  'export-data-csv', 'export-data-json', 'export-data',
  'copy-data-csv', 'copy-data-json', 'data-compare', 'refresh-tree'
])
const VERIFIED_LIMITED_CORE_ACTIONS = new Set<Parameters<typeof isDbObjectActionSupported>[2]>([
  'openData', 'openSql', 'generateSelect'
])

function isLimitedObjectMenuDbType(dbType?: string): boolean {
  return LIMITED_OBJECT_MENU_DB_TYPES.has(normalizeWorkbenchDbType(dbType))
}

function isLimitedObjectMenuActionAllowed(data: NavNode, action?: string): boolean {
  if (!isLimitedObjectMenuDbType(nodeDbType(data))) return true
  if (!action) return true
  if (VERIFIED_READ_OBJECT_MENU_ACTIONS.has(action)) return true
  return isIoTdbType(nodeDbType(data)) && action === 'drop-table'
}

function ensureNodeAction(data: NavNode, action: Parameters<typeof isDbObjectActionSupported>[2], objectKind = nodeObjectKind(data)): boolean {
  const dbType = nodeDbType(data)
  if (!manifestAllowsNodeAction(dbType, action)) {
    const feature = action === 'generateInsert' || action === 'generateUpdate'
      ? 'tableDataEdit'
      : action === 'invoke' || action === 'toggle'
        ? 'routineExecution'
        : 'ddl'
    ElMessage.warning(databaseCapabilities.unsupportedReason(dbType, feature) || '服务端能力清单未开放该对象操作')
    return false
  }
  if (isNoSqlDbType(dbType) || isKafkaDbType(dbType)) return true
  if (isLimitedObjectMenuDbType(dbType)) {
    const isIoTdbTableDrop = isIoTdbType(dbType) && action === 'drop' && objectKind === 'table'
    const allowed = VERIFIED_LIMITED_CORE_ACTIONS.has(action) || isIoTdbTableDrop
    if (!allowed) {
      ElMessage.warning('当前数据库类型仅开放已验证的对象操作')
      return false
    }
    if (isIoTdbTableDrop) return true
  }
  if (!objectKind || supportsNodeAction(data, objectKind, action)) return true
  ElMessage.warning('当前数据库类型不支持该对象操作')
  return false
}

function filterObjectMenu(data: NavNode, objectKind: DbObjectKind, items: CtxMenuItem[]): CtxMenuItem[] {
  const actionMap: Partial<Record<string, Parameters<typeof isDbObjectActionSupported>[2]>> = {
    'open-data': 'openData',
    'open-sql-query': 'openSql',
    'gen-select': 'generateSelect',
    'gen-insert': 'generateInsert',
    'gen-update': 'generateUpdate',
    'view-ddl': 'viewDdl',
    rename: 'rename',
    'drop-object': 'drop',
    'drop-table': 'drop',
    invoke: 'invoke',
    toggle: 'toggle',
    'enable-trigger': 'toggle',
    'disable-trigger': 'toggle',
    'open-query': 'openSql',
  }
  const filterItems = (source: CtxMenuItem[]): CtxMenuItem[] => {
    const filtered = source.flatMap<CtxMenuItem>(item => {
      if (item.divider) return [item]
      if (!isLimitedObjectMenuActionAllowed(data, item.action)) return []
      const capabilityAction = item.action ? actionMap[item.action] : undefined
      const isIoTdbDrop = isIoTdbType(nodeDbType(data)) && item.action === 'drop-table'
      if (capabilityAction && !isIoTdbDrop && !supportsNodeAction(data, objectKind, capabilityAction)) return []
      if (!item.children) return [item]
      const children = filterItems(item.children)
      return children.length ? [{ ...item, children }] : []
    })
    return filtered.filter((item, index, all) => {
      if (!item.divider) return true
      return index > 0 && index < all.length - 1 && !all[index - 1].divider && !all[index + 1].divider
    })
  }
  return filterItems(items)
}

function vectorTreeMenu(data: NavNode): CtxMenuItem[] {
  if (data.nodeKind === 'conn') {
    return [
      { label: '设为活动连接', action: 'set-active', icon: Connection },
      { label: translateOr('vector.tree.refreshCollections', '刷新 Collections'), action: 'refresh-tree', shortcut: shortcutStore.bindingLabel(shortcutStore.getBinding('workbench.refreshTree')), icon: Refresh },
      { label: '复制主机', action: 'copy-host', icon: CopyDocument },
      { divider: true, label: '' },
      { label: '编辑连接…', action: 'open-connection-management', icon: EditPen },
      { label: '断开连接', action: 'disconnect', danger: true, icon: CircleCloseFilled }
    ]
  }
  if (data.nodeKind === 'dbObject' && data.objectKind === 'vectorCollection') {
    return [
      { label: translateOr('vector.tree.openCollection', '打开 Collection'), action: 'vector-open-collection', shortcut: 'Enter', icon: Grid },
      { label: '复制名称', action: 'copy-name', icon: CopyDocument }
    ]
  }
  return [
    { label: '刷新', action: 'refresh-tree', icon: Refresh },
    { label: '复制名称', action: 'copy-name', icon: CopyDocument }
  ]
}

function kafkaTreeMenu(data: NavNode): CtxMenuItem[] {
  if (data.nodeKind === 'conn') {
    return [
      { label: '设置为活动连接', action: 'set-active', icon: Connection },
      { label: '打开 Cluster', action: 'kafka-open-cluster', icon: Grid },
      { label: '刷新 Kafka', action: 'refresh-tree', shortcut: shortcutStore.bindingLabel(shortcutStore.getBinding('workbench.refreshTree')), icon: Refresh },
      { label: '复制 Bootstrap', action: 'kafka-copy-bootstrap', icon: CopyDocument },
      { divider: true, label: '' },
      { label: '编辑连接…', action: 'open-connection-management', icon: EditPen },
      { label: '断开连接', action: 'disconnect', danger: true, icon: CircleCloseFilled }
    ]
  }

  if (data.nodeKind === 'folder') {
    if (data.kafkaKind === 'cluster') {
      return [
        { label: '打开 Cluster', action: 'kafka-open-cluster', icon: Grid },
        { label: '刷新 Cluster', action: 'refresh-tree', icon: Refresh }
      ]
    }
    if (data.kafkaKind === 'topics') {
      return [
        { label: translateOr('kafka.tree.createTopic', '新建 Topic...'), action: 'kafka-create-topic', icon: Plus },
        { label: translateOr('kafka.tree.refreshTopics', '刷新 Topics'), action: 'refresh-tree', icon: Refresh }
      ]
    }
    if (data.kafkaKind === 'consumerGroups') {
      return [
        { label: '刷新 Consumer Groups', action: 'refresh-tree', icon: Refresh }
      ]
    }
  }

  if (data.nodeKind === 'dbObject' && data.objectKind === 'kafkaTopic') {
    return [
      { label: '打开 Topic', action: 'kafka-open-topic', shortcut: 'Enter', icon: Grid },
      { label: '发送演示消息', action: 'kafka-send-demo-message', icon: Plus },
      { label: '复制 Topic 名', action: 'copy-name', icon: CopyDocument },
      { label: '刷新 Topic 列表', action: 'refresh-tree', icon: Refresh },
      { divider: true, label: '' },
      { label: '删除 Topic...', action: 'kafka-delete-topic', danger: true, icon: Delete }
    ]
  }

  if (data.nodeKind === 'dbObject' && data.objectKind === 'kafkaConsumerGroup') {
    return [
      { label: '打开 Offset', action: 'kafka-open-group', shortcut: 'Enter', icon: View },
      { label: '复制 Group ID', action: 'copy-name', icon: CopyDocument },
      { label: '刷新 Consumer Groups', action: 'refresh-tree', icon: Refresh }
    ]
  }

  if (data.nodeKind === 'dbObject' && data.objectKind === 'kafkaCluster') {
    return [
      { label: '打开 Cluster', action: 'kafka-open-cluster', icon: Grid },
      { label: '复制节点', action: 'copy-name', icon: CopyDocument },
      { label: '刷新 Cluster', action: 'refresh-tree', icon: Refresh }
    ]
  }

  return [
    { label: '刷新', action: 'refresh-tree', icon: Refresh },
    { label: '复制名称', action: 'copy-name', icon: CopyDocument }
  ]
}

type CellValueViewMode = 'raw' | 'formatted'

// 菜单状态与打开/关闭生命周期已抽到 composables/useWorkbenchContextMenu.ts；
// 菜单项构建仍留在本文件（缠绕 20+ 图标组件与多个 store，不属于阶段 2 粒度）。
const { ctxMenu, openCtxMenu, closeCtxMenu } = useWorkbenchContextMenu(() => {
  void loadInstalledContextTools()
})

const cellViewer = ref({
  visible: false,
  value: null as unknown,
  columnLabel: '',
  columnProp: '',
  rowIndex: -1,
  initialMode: 'raw' as CellValueViewMode,
  title: '查看单元格内容',
  editable: false,
  row: null as Record<string, unknown> | null
})

const ctxMenuItems = computed<CtxMenuItem[]>(() => {
  if (ctxMenu.value.kind === 'table-cell') return tableCellMenu()
  if (ctxMenu.value.kind === 'table-header') return tableHeaderMenu()
  if (ctxMenu.value.kind === 'ai-sql') return aiSqlMenu()
  const data = ctxMenu.value.node
  if (!data) return []
  const baseItems = (() => {
    if (isVectorDbType(data.dbType)) return vectorTreeMenu(data)
    if (isKafkaDbType(data.dbType)) return kafkaTreeMenu(data)
    switch (data.nodeKind) {
    case 'conn':
      if (isRedisDbType(data.dbType)) {
        return [
          { label: '设为活动连接', action: 'set-active', icon: Connection },
          { label: '打开 Redis 命令窗口', action: 'open-redis-console', icon: Document },
          { divider: true, label: '' },
          { label: 'Redis 监控概览', action: 'redis-monitor-overview', icon: Clock },
          { label: 'Redis 详细信息', action: 'redis-info-all', icon: Document },
          { label: '内存信息', action: 'redis-info-memory', icon: Grid },
          { label: '客户端列表', action: 'redis-client-list', icon: View },
          { label: '慢日志', action: 'redis-slowlog', icon: Clock },
          { divider: true, label: '' },
          { label: '刷新数据库', action: 'refresh-tree', shortcut: shortcutStore.bindingLabel(shortcutStore.getBinding('workbench.refreshTree')), icon: Refresh },
          { label: '复制主机', action: 'copy-host', icon: CopyDocument },
          { label: '编辑连接…', action: 'open-connection-management', icon: EditPen },
          { label: '断开连接', action: 'disconnect', danger: true, icon: CircleCloseFilled }
        ]
      }
      return [
        { label: '设为活动连接', action: 'set-active', icon: Connection },
        { label: '刷新', action: 'refresh-tree', shortcut: shortcutStore.bindingLabel(shortcutStore.getBinding('workbench.refreshTree')), icon: Refresh },
        { label: '复制主机', action: 'copy-host', icon: CopyDocument },
        { divider: true, label: '' },
        { label: '新建数据库…', action: 'create-database', icon: Plus },
        { divider: true, label: '' },
        { label: '打开服务器监控…', action: 'tool-server-monitor', icon: Clock },
        { label: '快速刷新服务器状态', action: 'tool-server-monitor-status', icon: Refresh },
        { label: '查看活动进程', action: 'tool-server-monitor-process', icon: View },
        { label: '查看慢查询', action: 'tool-server-monitor-slow', icon: Clock },
        { label: '查看服务器变量', action: 'tool-server-monitor-variables', icon: Document },
        { label: '编辑连接…', action: 'open-connection-management', icon: EditPen },
        // 与「编辑连接…」区分：不带 connectionId，落地连接中心只展示列表，
        // 不自动弹出编辑弹窗（ConnectionsView.openConnectionFromQuery 依赖该参数）
        { label: '打开连接管理…', action: 'open-connection-list', icon: Connection },
        { label: '刷新连接状态', action: 'refresh-connection-status', icon: Refresh },
        { divider: true, label: '' },
        { label: '备份与恢复…', action: 'tool-backup-restore', icon: Document },
        { divider: true, label: '' },
        { label: '断开连接', action: 'disconnect', danger: true, icon: CircleCloseFilled }
      ]
    case 'database':
      if (isRedisDbType(data.dbType)) {
        return [
          { label: '切换为当前 DB', action: 'use-db', icon: Collection },
          { label: '打开 Redis 命令窗口', action: 'open-redis-console', icon: Document },
          { divider: true, label: '' },
          { label: 'DB 详情', action: 'redis-db-detail', icon: Document },
          { label: 'Keyspace 信息', action: 'redis-keyspace', icon: Grid },
          { label: '客户端列表', action: 'redis-client-list', icon: View },
          { label: '慢日志', action: 'redis-slowlog', icon: Clock },
          { divider: true, label: '' },
          { label: '刷新 Keys', action: 'refresh-tree', icon: Refresh },
          { label: '复制 DB 名', action: 'copy-name', icon: CopyDocument }
        ]
      }
      return [
        { label: '切换为当前数据库', action: 'use-db', icon: Collection },
        { label: '打开 SQL 窗口', action: 'open-sql-query', icon: Document },
        { label: '刷新', action: 'refresh-tree', icon: Refresh },
        { label: '复制库名', action: 'copy-name', icon: CopyDocument },
        { divider: true, label: '' },
        { label: 'ER 图', action: 'er-diagram', icon: Grid },
        ...schemaDdlMenuItems(),
        { label: translateOr('dataToolsShared.workbench.dataSyncMenu', '数据同步…'), action: 'data-sync', icon: SetUp },
        { label: translateOr('dataToolsShared.workbench.dataTransferMenu', '数据传输…'), action: 'data-transfer', icon: ArrowUp },
        { label: translateOr('dataToolsShared.workbench.dataCompareMenu', '数据对比…'), action: 'data-compare', icon: View },
        { divider: true, label: '' },
        { label: '数据字典', icon: Document, children: [
          { label: '打开数据字典…', action: 'tool-data-dictionary', icon: Document },
          { label: '快速导出 HTML', action: 'tool-data-dictionary-export-html', icon: Document },
          { label: '快速导出 Markdown', action: 'tool-data-dictionary-export-markdown', icon: Document },
          { label: '复制数据字典…', action: 'tool-data-dictionary-copy', icon: CopyDocument }
        ] },
        { label: '批量数据生成…', action: 'tool-data-generator', icon: Plus },
        { label: '查看数据生成任务', action: 'tool-data-generator-tasks', icon: Clock },
        { label: 'ER 建模…', action: 'tool-er-modeling', icon: Grid },
        { label: '备份与恢复…', action: 'tool-backup-restore', icon: Document }
      ]
    case 'schema':
      return [
        { label: '切换为当前 Schema', action: 'use-db', icon: Collection },
        { label: '打开 SQL 窗口', action: 'open-sql-query', icon: Document },
        { label: '刷新', action: 'refresh-tree', icon: Refresh },
        { label: '复制 Schema 名', action: 'copy-name', icon: CopyDocument },
        { divider: true, label: '' },
        { label: 'ER 图', action: 'er-diagram', icon: Grid },
        ...schemaDdlMenuItems(),
        { label: translateOr('dataToolsShared.workbench.dataSyncMenu', '数据同步…'), action: 'data-sync', icon: SetUp },
        { label: translateOr('dataToolsShared.workbench.dataTransferMenu', '数据传输…'), action: 'data-transfer', icon: ArrowUp },
        { label: translateOr('dataToolsShared.workbench.dataCompareMenu', '数据对比…'), action: 'data-compare', icon: View },
        { divider: true, label: '' },
        { label: '数据字典', icon: Document, children: [
          { label: '打开数据字典…', action: 'tool-data-dictionary', icon: Document },
          { label: '快速导出 HTML', action: 'tool-data-dictionary-export-html', icon: Document },
          { label: '快速导出 Markdown', action: 'tool-data-dictionary-export-markdown', icon: Document },
          { label: '复制数据字典…', action: 'tool-data-dictionary-copy', icon: CopyDocument }
        ] },
        { label: '批量数据生成…', action: 'tool-data-generator', icon: Plus },
        { label: '查看数据生成任务', action: 'tool-data-generator-tasks', icon: Clock },
        { label: 'ER 建模…', action: 'tool-er-modeling', icon: Grid },
        { label: '备份与恢复…', action: 'tool-backup-restore', icon: Document }
      ]
    case 'folder': {
      // Virtual group nodes (favorites / recent)
      if (data.id === 'favorites' || data.id === 'recent') {
        return [{ label: '刷新', action: 'refresh-tree', icon: Refresh }]
      }
      if (isRedisDbType(data.dbType)) {
        return [
          { label: `刷新 ${data.name}`, action: 'refresh-tree', icon: Refresh },
          { label: '复制类型名', action: 'copy-name', icon: CopyDocument }
        ]
      }
      const folderLabelMap: Partial<Record<NonNullable<NavNode['folderKind']>, string>> = {
        tables: '表',
        views: '视图',
        functions: '函数',
        procedures: '存储过程',
        packages: '程序包',
        triggers: '触发器',
        queries: '查询'
      }
      const n = folderLabelMap[data.folderKind || 'queries'] || data.name
      return [
        { label: `新建 ${n}…`, action: 'new-in-folder', icon: Plus, disabled: !supportsFolderCreate(data) },
        { label: '刷新', action: 'refresh-tree', icon: Refresh }
      ]
    }
    case 'table': {
      // MongoDB Native collection
      if (isMongoDbType(data.dbType)) {
        return [
          { label: '打开查询', action: 'open-data', shortcut: 'Enter', icon: Grid },
          { label: '生成 find()', action: 'gen-select', icon: Search },
          { label: '生成 countDocuments()', action: 'gen-count', icon: Search },
          { label: '复制集合名', action: 'copy-name', icon: CopyDocument },
          { divider: true, label: '' },
          { label: '删除集合', action: 'drop-table', danger: true, icon: Delete }
        ]
      }
      return filterObjectMenu(data, 'table', [
        { label: '打开数据', action: 'open-data', shortcut: 'Enter', icon: Grid },
        { label: '打开 SQL 查询', action: 'open-sql-query', icon: Document },
        { label: '设计表', action: 'view-structure', icon: Edit },
        { divider: true, label: '' },
        { label: '生成 SELECT', action: 'gen-select', icon: Search },
        { label: '生成 INSERT', action: 'gen-insert', icon: Plus },
        { label: '生成 UPDATE', action: 'gen-update', icon: Edit },
        { label: '查看 DDL', action: 'view-ddl', icon: Document },
        { divider: true, label: '' },
        { label: '重命名', action: 'rename', icon: EditPen },
        { label: translateOr('dataToolsShared.workbench.importDataMenu', '导入数据…'), action: 'import-data', icon: ArrowDown },
        { label: '导出数据', icon: ArrowUp, children: [
          { label: '快速导出 CSV', action: 'export-data-csv', icon: Document },
          { label: '快速导出 JSON', action: 'export-data-json', icon: Document },
          { label: '导出 XLSX', action: 'export-data-xlsx', icon: Grid },
          { label: '导出 INSERT SQL', action: 'export-data-insert', icon: Document },
          { label: '高级导出…', action: 'export-data-advanced', icon: SetUp },
          { label: '加载到结果面板', action: 'export-data', icon: View }
        ] },
        { label: '复制为', icon: CopyDocument, children: [
          { label: 'CSV', action: 'copy-data-csv', icon: CopyDocument },
          { label: 'JSON', action: 'copy-data-json', icon: CopyDocument },
          { label: 'INSERT SQL', action: 'copy-data-insert', icon: CopyDocument }
        ] },
        { label: translateOr('dataToolsShared.workbench.dataCompareMenu', '数据对比…'), action: 'data-compare', icon: View },
        { label: '数据字典', icon: Document, children: [
          { label: '查看表数据字典…', action: 'tool-data-dictionary', icon: Document },
          { label: '导出当前表 HTML', action: 'tool-data-dictionary-export-html', icon: Document },
          { label: '导出当前表 Markdown', action: 'tool-data-dictionary-export-markdown', icon: Document },
          { label: '复制字段说明…', action: 'tool-data-dictionary-copy', icon: CopyDocument }
        ] },
        { label: '复制表名', action: 'copy-name', icon: CopyDocument },
        { divider: true, label: '' },
        { label: '生成测试数据', icon: Plus, children: [
          { label: '快速生成 10 行', action: 'tool-data-generator-quick-10', icon: Plus },
          { label: '快速生成 100 行', action: 'tool-data-generator-quick-100', icon: Plus },
          { label: '使用上次规则生成', action: 'tool-data-generator-last-rules', icon: Refresh },
          { label: '打开高级数据生成器…', action: 'tool-data-generator', icon: SetUp }
        ] },
        { label: 'ER 图…', action: 'er-diagram', icon: Grid },
        { divider: true, label: '' },
        { label: '删除表', action: 'drop-table', danger: true, icon: Delete }
      ])
    }
    case 'meta':
      return [
        { label: '复制名', action: 'copy-name', icon: CopyDocument },
        { label: '刷新', action: 'refresh-tree', icon: Refresh }
      ]
    case 'packageGroup':
      // 分组节点本身不是数据库对象，只提供复制名与刷新
      return [
        { label: '复制程序包名', action: 'copy-name', icon: CopyDocument },
        { label: '刷新', action: 'refresh-tree', icon: Refresh }
      ]
    case 'dbObject':
      if (isRedisDbType(data.dbType) && data.objectKind === 'key') {
        return [
          { label: '打开 Key', action: 'open-data', shortcut: 'Enter', icon: Grid },
          { label: '复制 Key', action: 'copy-name', icon: CopyDocument },
          { divider: true, label: '' },
          { label: '删除 Key', action: 'drop-object', danger: true, icon: Delete }
        ]
      }
      if (data.objectKind === 'view') {
        return filterObjectMenu(data, 'view', [
          { label: '打开数据', action: 'open-data', icon: Grid },
          { label: '打开 SQL 查询', action: 'open-sql-query', icon: Document },
          { label: '查看 DDL', action: 'view-ddl', icon: Document },
          { label: '生成 SELECT', action: 'gen-select', icon: Search },
          { label: '导出数据', icon: ArrowUp, children: [
            { label: '快速导出 CSV', action: 'export-data-csv', icon: Document },
            { label: '快速导出 JSON', action: 'export-data-json', icon: Document },
            { label: '导出 XLSX', action: 'export-data-xlsx', icon: Grid },
            { label: '导出 INSERT SQL', action: 'export-data-insert', icon: Document },
            { label: '高级导出…', action: 'export-data-advanced', icon: SetUp },
            { label: '加载到结果面板', action: 'export-data', icon: View }
          ] },
          { label: '复制为', icon: CopyDocument, children: [
            { label: 'CSV', action: 'copy-data-csv', icon: CopyDocument },
            { label: 'JSON', action: 'copy-data-json', icon: CopyDocument },
            { label: 'INSERT SQL', action: 'copy-data-insert', icon: CopyDocument }
          ] },
          { label: '复制名', action: 'copy-name', icon: CopyDocument },
          { divider: true, label: '' },
          { label: '重命名', action: 'rename', icon: EditPen },
          { label: '删除视图', action: 'drop-object', danger: true, icon: Delete }
        ])
      }
      if (data.objectKind === 'function' || data.objectKind === 'procedure') {
        const objectKind = data.objectKind
        return filterObjectMenu(data, objectKind, [
          { label: '查看 DDL', action: 'view-ddl', icon: Document },
          { label: data.objectKind === 'procedure' ? '执行' : '调用', action: 'invoke', icon: SetUp },
          { label: '复制名', action: 'copy-name', icon: CopyDocument },
          { divider: true, label: '' },
          { label: data.objectKind === 'procedure' ? '删除存储过程' : '删除函数', action: 'drop-object', danger: true, icon: Delete }
        ])
      }
      if (data.objectKind === 'package' || data.objectKind === 'package_body') {
        // P0 只开放查看 DDL；成员枚举与调用在 P1-D
        return filterObjectMenu(data, data.objectKind, [
          { label: '查看 DDL', action: 'view-ddl', icon: Document },
          { label: '复制名', action: 'copy-name', icon: CopyDocument }
        ])
      }
      if (data.objectKind === 'trigger') {
        return filterObjectMenu(data, 'trigger', [
          { label: '查看 DDL', action: 'view-ddl', icon: Document },
          { label: '启用触发器', action: 'enable-trigger', icon: SetUp },
          { label: '禁用触发器', action: 'disable-trigger', icon: CircleCloseFilled },
          { label: '复制名', action: 'copy-name', icon: CopyDocument },
          { divider: true, label: '' },
          { label: '删除触发器', action: 'drop-object', danger: true, icon: Delete }
        ])
      }
      if (data.objectKind === 'query') {
        return filterObjectMenu(data, 'query', [
          { label: '打开', action: 'open-query', icon: Document },
          { label: '重命名', action: 'rename', icon: Edit },
          { divider: true, label: '' },
          { label: '删除', action: 'drop-object', danger: true, icon: Delete }
        ])
      }
      return []
    default:
      return []
    }
  })()
  if (nodeObjectKind(data) && isLimitedObjectMenuDbType(nodeDbType(data))) return baseItems
  return appendContextTools(data, baseItems)
})

function onTreeContextMenu(e: MouseEvent, data: NavNode) {
  e.preventDefault()
  if (data.nodeKind === 'loadMore') return
  openCtxMenu(e, { kind: 'tree', node: data })
}

interface TableColumnLike { property?: string; label?: string }
function onResultCellContextMenu(
  row: Record<string, unknown>,
  column: TableColumnLike,
  _cell: HTMLElement,
  e: MouseEvent
) {
  e.preventDefault()
  const prop = column.property ?? ''
  const rows = resultState.value.rows as unknown as Record<string, unknown>[]
  const rowIndex = rows.indexOf(row)
  openCtxMenu(e, {
    kind: 'table-cell',
    cell: {
      rowIndex,
      row,
      colProp: prop,
      colLabel: column.label ?? prop,
      value: row[prop]
    }
  })
}

function onResultCellDblClick(cell: CtxCellPayload) {
  openCellViewer(cell, canFormatCellValue(cell.value) ? 'formatted' : 'raw')
}

function onResultHeaderContextMenu(column: TableColumnLike, _ev: Event, e: MouseEvent) {
  const mev = e || (_ev as unknown as MouseEvent)
  mev.preventDefault?.()
  openCtxMenu(mev, {
    kind: 'table-header',
    colProp: column.property ?? '',
    colLabel: column.label ?? column.property ?? ''
  })
}

const RESULT_WRITE_CONTEXT_ACTIONS = new Set([
  't-edit-cell', 't-copy-insert-row', 't-copy-update-row', 't-set-null-cell', 't-export-insert'
])

function canUseResultInsertSqlActions() {
  return currentResultEditCapability().editable
}

function canEditCurrentResultCell() {
  return currentResultEditCapability().editable
}

function filterResultInsertSqlMenuItems(items: CtxMenuItem[]) {
  const filtered = canUseResultInsertSqlActions()
    ? items
    : items.filter(item => item.divider || !RESULT_WRITE_CONTEXT_ACTIONS.has(item.action || ''))
  return filtered.filter((item, index, all) => {
    if (!item.divider) return true
    return index > 0 && index < all.length - 1 && !all[index - 1].divider && !all[index + 1].divider
  })
}

function toCellViewerText(value: unknown): string {
  if (value === null) return 'NULL'
  if (value === undefined) return 'undefined'
  if (typeof value === 'string') return value
  if (typeof value === 'number' || typeof value === 'boolean' || typeof value === 'bigint') return String(value)
  if (ArrayBuffer.isView(value) || value instanceof ArrayBuffer) return '[BLOB]'
  try {
    return JSON.stringify(value)
  } catch {
    return String(value)
  }
}

function canFormatCellValue(value: unknown): boolean {
  const text = toCellViewerText(value).trim()
  if (!text || !/^[{[]/.test(text)) return false
  try {
    JSON.parse(text)
    return true
  } catch {
    return false
  }
}

function openCellViewer(cell: CtxCellPayload, initialMode: CellValueViewMode) {
  const canFormat = canFormatCellValue(cell.value)
  cellViewer.value = {
    visible: true,
    value: cell.value,
    columnLabel: cell.colLabel,
    columnProp: cell.colProp,
    rowIndex: cell.rowIndex,
    initialMode: initialMode === 'formatted' && canFormat ? 'formatted' : 'raw',
    title: '查看单元格内容',
    editable: canEditCurrentResultCell(),
    row: cell.row
  }
}

function saveCellViewerEdit(value: string) {
  const row = cellViewer.value.row
  const colProp = cellViewer.value.columnProp
  if (!row || !colProp || !canEditCurrentResultCell()) {
    ElMessage.info('当前单元格不可编辑')
    return
  }
  const ok = outputPanelRef.value?.setCellValue?.(row, colProp, value)
  if (ok) {
    cellViewer.value.value = value
    ElMessage.success('已更新单元格，提交后生效')
  } else {
    ElMessage.info('当前单元格无需变更')
  }
}

function buildVisibleRowJson(row: Record<string, unknown>) {
  const result: Record<string, unknown> = {}
  const columns = resultState.value.columns || []
  for (const col of columns) {
    const key = col.prop
    if (!key || key.startsWith('__')) continue
    result[key] = row[key]
  }
  return Object.keys(result).length ? result : row
}

function openRowJsonViewer(cell: CtxCellPayload) {
  cellViewer.value = {
    visible: true,
    value: buildVisibleRowJson(cell.row),
    columnLabel: '当前行',
    columnProp: '',
    rowIndex: cell.rowIndex,
    initialMode: 'formatted',
    title: 'JSON 格式查看当前行',
    editable: false,
    row: null
  }
}

function tableCellMenu(): CtxMenuItem[] {
  const cell = ctxMenu.value.cell
  const canFormat = canFormatCellValue(cell?.value)
  return filterResultInsertSqlMenuItems([
    { label: '查看完整内容', action: 't-view-cell', icon: View },
    { label: '格式化查看', action: 't-view-cell-formatted', icon: Document, disabled: !canFormat },
    { label: '编辑单元格', action: 't-edit-cell', icon: Edit, disabled: !canEditCurrentResultCell() },
    { label: 'JSON 格式查看当前行', action: 't-view-row-json', icon: Grid },
    { divider: true, label: '' },
    { label: '复制单元格', action: 't-copy-cell', shortcut: 'Ctrl+C' },
    { label: '复制整行 (TSV)', action: 't-copy-row' },
    { label: '复制整行（含表头 TSV）', action: 't-copy-row-with-headers' },
    { label: '复制整行 (Markdown)', action: 't-copy-row-markdown' },
    { label: '复制整行 (JSON)', action: 't-copy-row-json' },
    { label: '复制列名', action: 't-copy-col-name' },
    { label: '复制表头 (TSV)', action: 't-copy-headers' },
    { divider: true, label: '' },
    { label: '复制为 INSERT', action: 't-copy-insert-row' },
    { label: '复制为 UPDATE', action: 't-copy-update-row' },
    { divider: true, label: '' },
    { label: '设置为 NULL', action: 't-set-null-cell' },
    { divider: true, label: '' },
    { label: '导出已加载数据为 CSV', action: 't-export-csv' },
    { label: '导出已加载数据为 TSV', action: 't-export-tsv' },
    { label: '导出已加载数据为 Markdown', action: 't-export-markdown' },
    { label: '导出已加载数据为 JSON', action: 't-export-json' },
    { label: '导出已加载数据为 Excel (.xls)', action: 't-export-xls' },
    { label: '导出已加载数据为 INSERT SQL', action: 't-export-insert' }
  ])
}
function tableHeaderMenu(): CtxMenuItem[] {
  return filterResultInsertSqlMenuItems([
    { label: '复制列名', action: 't-copy-col-name' },
    { label: '复制表头 (TSV)', action: 't-copy-headers' },
    { divider: true, label: '' },
    { label: '导出已加载数据为 CSV', action: 't-export-csv' },
    { label: '导出已加载数据为 TSV', action: 't-export-tsv' },
    { label: '导出已加载数据为 Markdown', action: 't-export-markdown' },
    { label: '导出已加载数据为 JSON', action: 't-export-json' },
    { label: '导出已加载数据为 Excel (.xls)', action: 't-export-xls' },
    { label: '导出已加载数据为 INSERT SQL', action: 't-export-insert' }
  ])
}

function aiSqlMenu(): CtxMenuItem[] {
  return [
    { label: '复制 SQL', action: 'ai-copy-sql', icon: CopyDocument },
    { label: '插入到编辑器', action: 'ai-insert-sql', icon: Plus },
    { label: '替换编辑器', action: 'ai-replace-sql', icon: Refresh },
    { divider: true, label: '' },
    { label: '执行前检查', action: 'ai-check-sql', icon: WarningFilled },
    { label: '保存为代码片段', action: 'ai-save-snippet', disabled: true, icon: Document }
  ]
}

// @ts-ignore - may be used later
function openAiSqlMenu(e: MouseEvent, sql?: string) {
  const text = sql?.trim()
  if (!text) return
  openCtxMenu(e, { kind: 'ai-sql', aiSql: text })
}

function insertToEditor(text: string, replace = false): number | null {
  if (!sqlEditor) return null
  let startLine = 1
  if (replace) {
    sqlEditor.setValue(text)
  } else {
    const sel = sqlEditor.getSelection()
    if (!sel) return null
    startLine = sel.startLineNumber
    sqlEditor.executeEdits('ctx', [
      {
        range: sel,
        text,
        forceMoveMarkers: true
      }
    ])
  }
  sqlEditor.focus()
  const tab = tabStore.activeTab
  if (tab) tabStore.updateTabSql(tab.id, sqlEditor.getValue())
  return startLine
}

function highlightInsertedSql(startLine: number, sql: string) {
  if (!sqlEditor) return
  const lineCount = sqlLineCount(sql)
  const endLine = Math.max(startLine, startLine + lineCount - 1)
  const collection = sqlEditor.createDecorationsCollection([{
    range: new monaco.Range(startLine, 1, endLine, 1),
    options: { isWholeLine: true, className: 'ai-inserted-line' }
  }])
  sqlEditor.revealLineInCenter(startLine)
  setTimeout(() => collection.clear(), 700)
}

function copyText(t: string) {
  navigator.clipboard?.writeText(t).then(
    () => ElMessage.success(`已复制：${t.length > 28 ? t.slice(0, 26) + '…' : t}`),
    () => ElMessage.error('复制失败')
  )
}

async function buildInsert(table: string, dbName?: string, dbType?: string, schemaName?: string, connId?: number): Promise<string> {
  let cols: string[] = []
  // 优先用右键节点自身的 connId：跨连接右键时 selectedConn / activeTab 可能指向另一个连接，
  // 会去错误的数据源查列信息（与 nodeDbType / showDdlInResult 的取值口径保持一致）
  const dsId = Number(connId || selectedConn.value || tabStore.activeTab?.connectionId || 0)
  if (dsId) {
    try {
      const detail = await getTableDetail(dsId, table, dbName, schemaName)
      cols = (detail.columns || []).map(c => c.columnName)
    } catch { /* ignore */ }
  }
  if (!cols.length) return `-- 无法获取表 ${table} 的列信息`
  const ref = qualifyObjectName(table, dbType, dbName, schemaName)
  return `INSERT INTO ${ref} (${cols.join(', ')})\nVALUES (${cols.map(() => '?').join(', ')});`
}

async function buildUpdate(table: string, dbName?: string, dbType?: string, schemaName?: string, connId?: number): Promise<string> {
  let cols: string[] = []
  // 同 buildInsert：右键节点的 connId 优先
  const dsId = Number(connId || selectedConn.value || tabStore.activeTab?.connectionId || 0)
  if (dsId) {
    try {
      const detail = await getTableDetail(dsId, table, dbName, schemaName)
      cols = (detail.columns || []).map(c => c.columnName)
    } catch { /* ignore */ }
  }
  if (!cols.length) return `-- 无法获取表 ${table} 的列信息`
  const q = (n: string) => quoteIdentifier(n, dbType || 'MYSQL')
  const ref = qualifyObjectName(table, dbType, dbName, schemaName)
  const sets = cols.slice(1).map(c => `${q(c)} = ?`).join(',\n  ')
  const pk = cols[0] ?? 'id'
  return `UPDATE ${ref}\nSET\n  ${sets}\nWHERE ${q(pk)} = ?;`
}

// buildDdl removed (unused)

function showDdlInResult(node: NavNode) {
  const tableName = node.tableKey ?? node.name
  const dbName = node.dbName ?? node.parentDbName ?? selectedWorkbenchDb.value
  const schemaName = node.schemaName
  const connId = node.connId || Number(tabStore.activeTab?.connectionId || 0)
  const ddlTitle = `表 ${tableName}`
  const existing = tabStore.tabs.find(t =>
    t.mode === 'ddl' &&
    t.connectionId === connId &&
    t.database === dbName &&
    String(t.schemaName || '') === String(schemaName || '') &&
    t.objectInfo?.objectKind === 'table' &&
    t.objectInfo?.objectName === tableName
  )
  if (existing) { tabStore.switchTab(existing.id); return }
  tabStore.createTab({
    mode: 'ddl',
    connectionId: connId,
    database: dbName,
    schemaName,
    title: ddlTitle,
    objectInfo: {
      objectKind: 'table',
      objectName: tableName,
      dbName,
      schemaName
    }
  })
}

function showObjectDdlInResult(node: NavNode) {
  // 包规范 / 包体节点显示名是「包规范」「包体」，真实对象名在 objectInfo 里
  const objectName = node.objectInfo?.name || node.name
  const dbName = node.dbName ?? node.parentDbName ?? selectedWorkbenchDb.value
  const schemaName = node.schemaName
  const connId = node.connId || Number(tabStore.activeTab?.connectionId || 0)
  const objectKind = node.objectKind!
  const kindLabels: Record<string, string> = { view: '视图', function: '函数', procedure: '存储过程', trigger: '触发器', package: '包规范', package_body: '包体' }
  const ddlTitle = `${kindLabels[objectKind] || objectKind} ${objectName}`
  const existing = tabStore.tabs.find(t =>
    t.mode === 'ddl' &&
    t.connectionId === connId &&
    t.database === dbName &&
    String(t.schemaName || '') === String(schemaName || '') &&
    t.objectInfo?.objectKind === objectKind &&
    t.objectInfo?.objectName === objectName
  )
  if (existing) { tabStore.switchTab(existing.id); return }
  tabStore.createTab({
    mode: 'ddl',
    connectionId: connId,
    database: dbName,
    schemaName,
    title: ddlTitle,
    objectInfo: {
      objectKind: objectKind as any,
      objectName,
      dbName,
      schemaName
    }
  })
}

function resolveRedisDbIndex(node: NavNode): string {
  if (node.nodeKind === 'conn') return '0'
  const rawDb = node.dbName ?? node.parentDbName ?? node.name.replace(/^DB\s+/i, '') ?? '0'
  const db = Number(rawDb)
  return Number.isFinite(db) ? String(db) : '0'
}

function openRedisConsole(node: NavNode) {
  const connId = node.connId || selectedConn.value
  const db = resolveRedisDbIndex(node)
  const dbLabel = node.name || `DB ${db}`
  const sql = [
    `-- Redis ${dbLabel}`,
    'SCAN 0 MATCH * COUNT 100',
    ''
  ].join('\n')
  const tab = tabStore.createTab({
    mode: 'query',
    connectionId: connId,
    database: String(db),
    sql,
    title: `Redis ${dbLabel}`
  })
  tabStore.switchTab(tab.id)
  const model = getOrCreateModel(tab.modelUri, tab.sql)
  if (sqlEditor) {
    sqlEditor.setModel(model)
    monaco.editor.setModelLanguage(model, 'plaintext')
  }
  layoutSqlEditor()
}

async function openRedisCommandResult(node: NavNode, command: string, title: string) {
  const connId = node.connId || selectedConn.value
  const dbValue = resolveRedisDbIndex(node)
  const tab = tabStore.createTab({
    mode: 'query',
    connectionId: connId,
    database: dbValue,
    sql: command,
    title
  })
  tabStore.switchTab(tab.id)
  const model = getOrCreateModel(tab.modelUri, tab.sql)
  if (sqlEditor) {
    sqlEditor.setModel(model)
    monaco.editor.setModelLanguage(model, 'plaintext')
  }
  revealOutputPanel()
  await nextTick()
  await runRedisCommand(command)
}

function openRedisToolTab(node: NavNode, kind: RedisToolKind, title: string) {
  const connId = node.connId || selectedConn.value
  const dbValue = resolveRedisDbIndex(node)
  const existing = tabStore.tabs.find(t =>
    t.mode === 'redisTool' &&
    t.connectionId === connId &&
    t.database === dbValue &&
    t.redisToolInfo?.kind === kind
  )
  if (existing) {
    tabStore.switchTab(existing.id)
    return
  }
  tabStore.createTab({
    mode: 'redisTool',
    connectionId: connId,
    database: dbValue,
    title,
    redisToolInfo: {
      kind,
      title,
      db: Number(dbValue)
    }
  })
  layoutSqlEditor()
}

/* ======= 结果表格 复制 / 导出 ======= */
const {
  exportCsv: exportResultCsv,
  exportTsv: exportResultTsv,
  exportMarkdown: exportResultMarkdown,
  exportJson: exportResultJson,
  exportInsert: exportResultInsert,
  exportXls: exportResultXls,
  buildCsv: buildResultCsv,
  buildJson: buildResultJson,
  buildInsertSql: buildResultInsertSql,
  buildInsertForRow,
  buildUpdateForRow
} = useResultExport(resultState, filteredResultRows, computed(() => activeConnObj.value?.dbType || 'MYSQL'))

async function loadNodeForExport(data: NavNode): Promise<boolean> {
  const targetTabId = tabStore.activeTabId
  const tableName = data.tableKey ?? data.name
  const dataSourceId = data.connId || Number(selectedConn.value || 0)
  if (!targetTabId || !tableName || !dataSourceId) {
    ElMessage.warning('缺少导出对象、标签页或连接上下文')
    return false
  }

  const databaseName = data.dbName ?? data.parentDbName ?? selectedWorkbenchDb.value
  const schemaName = data.schemaName
  const dialect = nodeDbType(data) || 'MYSQL'
  const sql = buildSelect(tableName, dialect, databaseName, schemaName)
  try {
    const response = await executeSql({
      dataSourceId,
      databaseName: databaseName || undefined,
      schemaName: schemaName || undefined,
      sql
    })
    if (!response?.success || String(response.sqlType || '').toUpperCase() !== 'QUERY') {
      ElMessage.error(response?.message || '查询导出数据失败')
      return false
    }

    const rows = normalizeSqlRows((response.data || []) as Record<string, unknown>[])
    const totalRows = Number(response.totalRows ?? response.rowCount ?? rows.length) || rows.length
    if (response.truncated || totalRows > rows.length) {
      requestToolLaunch('big-data-export')
      ElMessage.warning(`结果共 ${totalRows.toLocaleString('zh-CN')} 行，已自动转到高级导出，避免只保存截断数据`)
      return false
    }

    // 按层级策略取限定段：MySQL 系用库名，PG/SQLServer 系只用 schema，Oracle 系用 schema（缺省退化到"库"层）
    const qualifiedName = qualifiedNameParts(tableName, dialect, databaseName, schemaName)
    applyBrowserResult(targetTabId, {
      breadcrumb: `${schemaName || databaseName || '查询结果'} · ${tableName}`,
      subtitle: `共 ${rows.length.toLocaleString('zh-CN')} 行`,
      kind: 'grid',
      viewType: 'data',
      columns: (response.columns || []).map(column => ({ prop: String(column), label: String(column), minWidth: 120 })),
      rows,
      totalRows,
      tableName,
      dbType: dialect,
      exportQualifiedName: qualifiedName,
      readOnly: true
    })
    if (tabStore.activeTabId === targetTabId) resultPage.value = 1
    return true
  } catch (error: any) {
    ElMessage.error(error?.message || '查询导出数据失败')
    return false
  }
}

async function runNodeDataExport(data: NavNode, action: string): Promise<void> {
  if (data.nodeKind === 'table' || data.objectKind === 'view') setBrowserContextFromNode(data)
  if (nodeDataExportLoading.value) {
    ElMessage.warning('数据正在导出，请稍候')
    return
  }
  if (action === 'export-data-advanced') {
    requestToolLaunch('big-data-export')
    return
  }
  nodeDataExportLoading.value = true
  try {
    if (!await loadNodeForExport(data)) return

    switch (action) {
      case 'export-data':
        ElMessage.success('已加载表数据，可在结果面板继续筛选和导出')
        break
      case 'export-data-csv':
        await exportResultCsv()
        break
      case 'export-data-json':
        await exportResultJson()
        break
      case 'export-data-xlsx':
        await exportResultXls()
        break
      case 'export-data-insert':
        await exportResultInsert()
        break
      case 'copy-data-csv':
        if (filteredResultRows.value.length) copyText(buildResultCsv().replace(/^﻿/, ''))
        else ElMessage.warning('当前结果为空，暂无可复制的数据')
        break
      case 'copy-data-json':
        if (filteredResultRows.value.length) copyText(buildResultJson())
        else ElMessage.warning('当前结果为空，暂无可复制的数据')
        break
      case 'copy-data-insert':
        if (filteredResultRows.value.length) copyText(buildResultInsertSql())
        else ElMessage.warning('当前结果为空，暂无可复制的数据')
        break
    }
  } finally {
    nodeDataExportLoading.value = false
  }
}

async function runCtx(item: CtxMenuItem) {
  const kind = ctxMenu.value.kind
  const data = ctxMenu.value.node
  const cell = ctxMenu.value.cell
  const colProp = ctxMenu.value.colProp
  const colLabel = ctxMenu.value.colLabel
  const aiSql = ctxMenu.value.aiSql
  closeCtxMenu()
  if (!item.action) return

  if (kind === 'ai-sql') {
    if (!aiSql) return
    switch (item.action) {
      case 'ai-copy-sql':
        aiCopySql(aiSql)
        break
      case 'ai-insert-sql':
        aiInsertToEditor(aiSql)
        break
      case 'ai-replace-sql':
        aiReplaceEditor(aiSql)
        break
      case 'ai-check-sql':
        aiPrompt.value = `检查以下 SQL 的执行风险，并说明是否需要补充 WHERE、备份或事务保护：\n\n${aiSql}`
        aiAttachEditor.value = false
        aiSend()
        break
    }
    return
  }

  // 表格相关动作
  if (kind === 'table-cell' || kind === 'table-header') {
    if (!canUseResultInsertSqlActions() && RESULT_WRITE_CONTEXT_ACTIONS.has(item.action)) {
      ElMessage.info(currentResultEditCapability().reason || '当前结果不可编辑')
      return
    }
    switch (item.action) {
      case 't-view-cell':
        if (cell) openCellViewer(cell, 'raw')
        break
      case 't-view-cell-formatted':
        if (cell) openCellViewer(cell, 'formatted')
        break
      case 't-edit-cell':
        if (cell) {
          const ok = outputPanelRef.value?.startCellEdit?.(cell.rowIndex, cell.colProp)
          if (!ok) ElMessage.info('当前单元格不可编辑')
        }
        break
      case 't-view-row-json':
        if (cell) openRowJsonViewer(cell)
        break
      case 't-copy-cell':
        if (cell) copyText(String(cell.value ?? ''))
        break
      case 't-copy-row':
        if (cell) copyText(formatResultGridClipboard('tsv', resultState.value.columns, [cell.row]))
        break
      case 't-copy-row-with-headers':
        if (cell) copyText(formatResultGridClipboard('tsv', resultState.value.columns, [cell.row], { includeHeader: true }))
        break
      case 't-copy-row-markdown':
        if (cell) copyText(formatResultGridClipboard('markdown', resultState.value.columns, [cell.row], { includeHeader: true }))
        break
      case 't-copy-row-json':
        if (cell) copyText(formatResultGridClipboard('json', resultState.value.columns, [cell.row]))
        break
      case 't-copy-col-name':
        copyText(cell?.colProp || colProp || colLabel || '')
        break
      case 't-copy-headers':
        copyText(formatResultGridHeaders(resultState.value.columns))
        break
      case 't-copy-insert-row':
        if (cell) copyText(buildInsertForRow(cell.row))
        break
      case 't-copy-update-row':
        if (cell) {
          try {
            const sql = buildUpdateForRow(cell.row, resultState.value.primaryKeyColumns || [])
            if (sql) copyText(sql)
            else ElMessage.warning('当前行没有可生成 UPDATE 的字段')
          } catch (error: unknown) {
            ElMessage.error(error instanceof Error ? error.message : '无法生成安全的行级 SQL')
          }
        }
        break
      case 't-set-null-cell':
        if (cell) {
          const ok = outputPanelRef.value?.setCellValue?.(cell.row, cell.colProp, null)
          if (ok) ElMessage.success('已设置为 NULL，提交后生效')
          else ElMessage.info('当前单元格无需变更')
        }
        break
      case 't-export-csv':
        exportResultCsv()
        break
      case 't-export-tsv':
        exportResultTsv()
        break
      case 't-export-markdown':
        exportResultMarkdown()
        break
      case 't-export-json':
        exportResultJson()
        break
      case 't-export-xls':
        exportResultXls()
        break
      case 't-export-insert':
        exportResultInsert()
        break
    }
    return
  }

  if (!data) return
  if (nodeObjectKind(data) && !isLimitedObjectMenuActionAllowed(data, item.action)) {
    ElMessage.warning('当前数据库类型仅开放已验证的对象操作')
    return
  }
  setBrowserContextFromNode(data)
  toolContextNode.value = data
  // 视图/表这类 dbObject 叶子节点只有 name 没有 tableKey（见 buildObjectChildren），
  // 不回落 name 的话 gen-select / gen-insert 之类会静默失效。
  const table = data.tableKey ?? data.parentTableKey
    ?? (data.nodeKind === 'dbObject' ? (data.objectInfo?.name ?? data.name) : undefined)
  // 库名必须优先取 dbName：CATALOG_THEN_SCHEMA（PG/SQLServer 系）节点同时带
  // dbName 与 schemaName，先取 schemaName 会把 tab 的库错置成 schema（工具栏库下拉显示 public）
  const dbName = data.dbName ?? data.parentDbName ?? data.schemaName
  switch (item.action) {
    case 'kafka-open-cluster':
      openKafkaTab(data.connId, 'cluster', 'Kafka Cluster', {})
      break
    case 'vector-open-collection':
      if (data.tableKey) openVectorTab(data.connId, data.tableKey, data.dbType, data.vectorDimension)
      break
    case 'kafka-open-topic':
      if (data.tableKey) openKafkaTab(data.connId, 'topic', data.tableKey, { topicName: data.tableKey })
      break
    case 'kafka-open-group':
      if (data.tableKey) openKafkaTab(data.connId, 'consumerGroup', data.tableKey, { groupId: data.tableKey })
      break
    case 'kafka-copy-bootstrap': {
      const conn = connections.value.find(c => c.id === data.connId)
      let bootstrap = ''
      try {
        const rawProperties = (conn as any)?.properties
        const props = rawProperties ? JSON.parse(rawProperties) : {}
        bootstrap = props.bootstrapServers || ''
      } catch { /* ignore malformed properties */ }
      copyText(bootstrap || [conn?.host, conn?.port].filter(Boolean).join(':') || data.name)
      break
    }
    case 'kafka-create-topic': {
      kafkaCreateTopicConnId.value = data.connId
      kafkaCreateTopicDialogVisible.value = true
      break
    }
    case 'kafka-delete-topic': {
      const topicName = data.tableKey || data.name
      if (!topicName) break
      try {
        await ElMessageBox.confirm(`确认删除 Kafka Topic "${topicName}"？`, '删除 Kafka Topic', {
          confirmButtonText: '删除',
          cancelButtonText: '取消',
          type: 'warning'
        })
        await kafkaDeleteTopic(data.connId, topicName)
        ElMessage.success(`Topic "${topicName}" 已删除`)
        refreshTree(data)
      } catch (e: any) {
        if (e !== 'cancel') ElMessage.error(e?.message || '删除 Topic 失败')
      }
      break
    }
    case 'kafka-send-demo-message': {
      const topicName = data.tableKey || data.name
      if (!topicName) break
      const now = new Date().toISOString()
      const key = `manual-${Date.now()}`
      const value = JSON.stringify({
        type: 'MANUAL_DEMO_MESSAGE',
        topic: topicName,
        source: 'MagicDB Kafka context menu',
        sentAt: now
      })
      try {
        const result: any = await kafkaSendMessage({ dataSourceId: data.connId, topicName, key, value })
        ElMessage.success(`已发送到 ${topicName} / partition ${result?.partition ?? '-'}`)
        openKafkaTab(data.connId, 'topic', topicName, { topicName })
      } catch (e: any) {
        ElMessage.error(e?.message || '发送 Kafka 消息失败')
      }
      break
    }
    case 'copy-name':
      // 包规范 / 包体节点显示名是「包规范」「包体」，真实对象名在 objectInfo 里，
      // 与 showObjectDdlInResult 的取名口径保持一致。
      copyText(data.objectInfo?.name || data.name)
      break
    case 'copy-host': {
      const conn = connections.value.find(c => c.id === data.connId)
      copyText(conn?.host ?? data.name)
      break
    }
    case 'refresh-tree':
      refreshTree(data)
      break
    case 'open-query':
      if (data.objectKind === 'query') openSavedQueryNode(data)
      break
    case 'open-redis-console':
      openRedisConsole(data)
      break
    case 'redis-monitor-overview':
      openRedisToolTab(data, 'monitor', 'Redis 监控概览')
      break
    case 'redis-info-all':
      openRedisToolTab(data, 'info', 'Redis 详细信息')
      break
    case 'redis-info-memory':
      openRedisToolTab(data, 'memory', 'Redis 内存信息')
      break
    case 'redis-client-list':
      await openRedisCommandResult(data, 'CLIENT LIST', 'Redis 客户端列表')
      break
    case 'redis-slowlog':
      await openRedisCommandResult(data, 'SLOWLOG 20', 'Redis 慢日志')
      break
    case 'redis-db-detail':
      openRedisToolTab(data, 'db', `Redis ${data.name || data.dbName || 'DB'} 详情`)
      break
    case 'redis-keyspace':
      openRedisToolTab(data, 'keyspace', 'Redis Keyspace 信息')
      break
    case 'open-data':
      if (!ensureNodeAction(data, 'openData')) break
      if (data.objectKind === 'view' && data.name && data.dbName) {
        const dbTypeView = nodeDbType(data) || 'MYSQL'
        const selectSql = buildSelect(data.name, dbTypeView, data.dbName, data.schemaName)
        const title = data.schemaName ? `${data.schemaName}.${data.name}` : data.name
        let targetTab = tabStore.tabs.find(tab =>
          (tab.mode === 'query' || tab.mode === 'script') &&
          Number(tab.connectionId || 0) === Number(data.connId || 0) &&
          String(tab.database || '') === data.dbName &&
          String(tab.schemaName || '') === String(data.schemaName || '') &&
          tab.title === title
        )
        if (!targetTab) {
          targetTab = tabStore.createTab({
            mode: 'query',
            connectionId: data.connId,
            database: data.dbName,
            schemaName: data.schemaName,
            sql: selectSql,
            title
          })
        }
        tabStore.updateTabSql(targetTab.id, selectSql)
        tabStore.switchTab(targetTab.id)
        const runTabModel = getOrCreateModel(targetTab.modelUri, selectSql)
        if (sqlEditor) {
          sqlEditor.setModel(runTabModel)
          sqlEditor.setValue(selectSql)
        }
        layoutSqlEditor()
        await runSql(selectSql, 'all', { targetTabId: targetTab.id })
      } else {
        onTreeNodeClick(data)
      }
      break
    case 'open-sql-query': {
      if (data.nodeKind !== 'database' && data.nodeKind !== 'schema' && !ensureNodeAction(data, 'openSql')) break
      const connId = data.connId
      if (!connId) break
      // 数据库/Schema 节点：打开空 SQL 窗口
      if (data.nodeKind === 'database' || data.nodeKind === 'schema') {
        const targetDb = data.nodeKind === 'schema' ? (data.dbName || data.name) : data.name
        const targetSchema = data.nodeKind === 'schema' ? (data.schemaName || data.name) : undefined
        const newTab = tabStore.createTab({
          mode: 'query',
          connectionId: connId,
          database: targetDb,
          schemaName: targetSchema,
          sql: '',
          title: data.name || 'SQL 查询'
        })
        tabStore.switchTab(newTab.id)
        // Swap Monaco model to the new empty tab
        const model = getOrCreateModel(newTab.modelUri, newTab.sql)
        if (sqlEditor) sqlEditor.setModel(model)
        layoutSqlEditor()
        break
      }
      // 表节点：打开并生成 SELECT
      const tableName = data.tableKey ?? data.name ?? ''
      const db = data.dbName ?? data.parentDbName ?? data.schemaName ?? ''
      if (!tableName) break
      const dbTypeQ = nodeDbType(data) || 'MYSQL'
      const selectSql = buildSelect(tableName, dbTypeQ, data.dbName, data.schemaName)
      const newTab = tabStore.createTab({
        mode: 'query',
        connectionId: connId,
        database: db,
        schemaName: data.schemaName,
        sql: selectSql,
        title: tableName
      })
      tabStore.switchTab(newTab.id)
      // Swap Monaco model to the new tab
      const tableTabModel = getOrCreateModel(newTab.modelUri, newTab.sql)
      if (sqlEditor) sqlEditor.setModel(tableTabModel)
      layoutSqlEditor()
      break
    }
    case 'view-structure':
      openTableDesigner('alter', data)
      break
    case 'gen-select': {
      if (!ensureNodeAction(data, 'generateSelect')) break
      if (isMongoDbType(data.dbType) && table) {
        writeMongoScriptToWorkbench(data, `db.${table}.find({}).limit(20)`, true)
        break
      }
      const dbTypeSel = nodeDbType(data) || 'MYSQL'
      const schemaSel = data.schemaName
      if (table) writeGeneratedSqlToWorkbench(data, dbTypeSel, buildSelect(table, dbTypeSel, dbName, schemaSel))
      break
    }
    case 'gen-count': {
      if (isMongoDbType(data.dbType) && table) {
        writeMongoScriptToWorkbench(data, `db.${table}.countDocuments({})`, true)
      }
      break
    }
    case 'gen-insert': {
      if (!ensureNodeAction(data, 'generateInsert')) break
      const dbTypeIns = nodeDbType(data) || 'MYSQL'
      const schemaIns = data.schemaName
      if (table) {
        const sql = await buildInsert(table, dbName, dbTypeIns, schemaIns, data.connId)
        writeGeneratedSqlToWorkbench(data, dbTypeIns, sql)
      }
      break
    }
    case 'gen-update': {
      if (!ensureNodeAction(data, 'generateUpdate')) break
      const dbTypeUpd = nodeDbType(data) || 'MYSQL'
      const schemaUpd = data.schemaName
      if (table) {
        const sql = await buildUpdate(table, dbName, dbTypeUpd, schemaUpd, data.connId)
        writeGeneratedSqlToWorkbench(data, dbTypeUpd, sql)
      }
      break
    }
    case 'view-ddl':
      if (!ensureNodeAction(data, 'viewDdl')) break
      if (data.nodeKind === 'dbObject') {
        showObjectDdlInResult(data)
      } else {
        showDdlInResult(data)
      }
      break
    case 'use-db':
      if (data.nodeKind === 'database' || data.nodeKind === 'schema') {
        // Redis 的 DB 节点显示名是「DB 0」，真实库索引在 dbName 里；直接用 name 会让
        // 执行上下文变成 'DB 0'，后续 Number() 得到 NaN。与 openRedisConsole 保持一致。
        const targetDb = data.nodeKind === 'schema'
          ? (data.dbName || data.name)
          : (isRedisDbType(nodeDbType(data)) ? resolveRedisDbIndex(data) : data.name)
        const targetSchema = data.nodeKind === 'schema' ? (data.schemaName || data.name) : undefined
        if (setExecutionContext(data.connId, targetDb, targetSchema)) {
          ElMessage.success(`已切换当前库/Schema：${data.name}`)
        } else {
          ElMessage.warning('当前标签页不是 SQL 编辑器，未切换库/Schema')
        }
      }
      break
    case 'set-active':
      if (setExecutionContext(data.connId, '', undefined)) {
        ElMessage.success('已设为活动连接')
      } else {
        ElMessage.warning('当前标签页不是 SQL 编辑器，未设置活动连接')
      }
      break
    case 'disconnect': {
      if (data.connId) {
        dsStore.removeConnectionState(data.connId)
        // 断开语义：折叠节点并标记为未加载，下次展开时按需懒重连；
        // 不能调 refreshTree（它会立即重连并重新展开，与断开相反）
        // 同一连接可能同时出现在「全部连接」「收藏」「最近」下（conn- / fav-conn- / recent-conn-），
        // 必须把三种节点副本都重置，否则从收藏/最近节点断开时该节点仍保留旧子树。
        const tree = treeRef.value as any
        const nodesMap = tree?.store?.nodesMap ?? {}
        for (const nodeId of [`conn-${data.connId}`, `fav-conn-${data.connId}`, `recent-conn-${data.connId}`]) {
          const connNode = nodesMap[nodeId]
          if (connNode) {
            connNode.loaded = false
            connNode.loading = false
            connNode.childNodes = []
            connNode.collapse()
          }
        }
        ElMessage.success('已断开连接')
      }
      break
    }
    case 'create-database': {
      try {
        const { value } = await ElMessageBox.prompt('请输入新数据库名称', '新建数据库', {
          confirmButtonText: '创建',
          cancelButtonText: '取消',
          inputValidator: (v) => {
            if (!v || !v.trim()) return '数据库名称不能为空'
            return true
          }
        })
        if (value && value.trim()) {
          await createDatabase({ dataSourceId: data.connId || 0, databaseName: value.trim() })
          ElMessage.success(`数据库 "${value.trim()}" 创建成功`)
          refreshTree(data)
        }
      } catch (e: any) {
        if (e !== 'cancel') {
          ElMessage.error(e?.message || '创建数据库失败')
        }
      }
      break
    }
    case 'drop-table':
      if (!ensureNodeAction(data, 'drop', 'table')) break
      handleDropTable(data)
      break
    case 'drop-object': {
      const objKind = data.objectKind
      const objName = data.name
      if (!objName) break
      if (objKind !== 'key' && !ensureNodeAction(data, 'drop')) break

      // Saved query deletion
      if (objKind === 'query') {
        try {
          await ElMessageBox.confirm(`确定要删除查询 "${objName}" 吗？`, '删除查询', { confirmButtonText: '删除', cancelButtonText: '取消', type: 'warning' })
          await deleteSavedQueryNode(data)
        } catch (e: any) {
          if (e !== 'cancel') ElMessage.error(e?.message || '删除失败')
        }
        break
      }

      // Redis key deletion
      if (isRedisDbType(data.dbType) && objKind === 'key') {
        try {
          await ElMessageBox.confirm(`确定要删除 Key "${objName}" 吗？`, '删除 Key', { confirmButtonText: '删除', cancelButtonText: '取消', type: 'warning' })
          const dbIndex = Number(data.dbName || 0)
          await redisExecute({ dataSourceId: data.connId, db: dbIndex, command: `DEL ${objName}` })
          ElMessage.success(`Key "${objName}" 已删除`)
          refreshTree(data)
        } catch (e: any) {
          if (e !== 'cancel') ElMessage.error(e?.message || '删除失败')
        }
        break
      }

      // Map object kind to SQL keyword
      const kindMap: Record<string, string> = {
        view: 'VIEW',
        function: 'FUNCTION',
        procedure: 'PROCEDURE',
        trigger: 'TRIGGER'
      }
      const sqlKeyword = kindMap[objKind || '']
      if (!sqlKeyword) {
        ElMessage.warning('该对象类型暂不支持删除')
        break
      }

      const kindLabel: Record<string, string> = {
        view: '视图',
        function: '函数',
        procedure: '存储过程',
        trigger: '触发器'
      }
      const label = kindLabel[objKind || ''] || '对象'

      try {
        await ElMessageBox.confirm(
          `确定要删除${label} "${objName}" 吗？`,
          `删除${label}`,
          { confirmButtonText: '删除', cancelButtonText: '取消', type: 'warning' }
        )
      } catch { break }

      const dbTypeDropObj = nodeDbType(data) || 'MYSQL'
      const dropDataSourceId = data.connId || Number(tabStore.activeTab?.connectionId || 0)
      const fqObj = qualifyObjectName(objName, dbTypeDropObj, data.dbName, data.schemaName)

      // PG 系的 DROP TRIGGER 语法是 `DROP TRIGGER name ON table`：
      //   - 缺 ON 子句直接报语法错误；
      //   - 触发器名**不能**带 schema 限定，schema 由 ON 后面的表名承载。
      //     真库实测 `DROP TRIGGER "public"."trg" ON "public"."t"` 同样报
      //     syntax error at or near "."（位置就在触发器名里的那个点）。
      // 触发器列表接口只返回名字，所属表在这里按需查一次；查不到就不发这条必然失败的 SQL。
      let dropTarget = fqObj
      if (objKind === 'trigger' && isPgFamilyTriggerDrop(dbTypeDropObj)) {
        let triggerTable: string | null = null
        try {
          triggerTable = await getTriggerTable(dropDataSourceId, objName, data.dbName || undefined, data.schemaName || undefined)
        } catch (e: any) {
          ElMessage.error(e?.message || '获取触发器所属表失败')
          break
        }
        if (!triggerTable) {
          ElMessage.error(`无法确定触发器 ${objName} 所属的表，已取消删除`)
          break
        }
        dropTarget = `${quoteIdentifier(objName, dbTypeDropObj)} ON ${qualifyObjectName(triggerTable, dbTypeDropObj, data.dbName, data.schemaName)}`
      }

      try {
        await executeSql({
          dataSourceId: dropDataSourceId,
          databaseName: data.dbName || undefined,
          schemaName: data.schemaName || undefined,
          sql: `DROP ${sqlKeyword} IF EXISTS ${dropTarget};`
        })
        ElMessage.success(`${label} ${objName} 已删除`)
        refreshTree(data)
      } catch (e: any) {
        ElMessage.error(e?.message || `删除${label}失败`)
      }
      break
    }
    case 'invoke': {
      const objKindInv = data.objectKind
      const objNameInv = data.name
      const dbTypeInv = nodeDbType(data) || 'MYSQL'
      if (!objNameInv) break
      if (!ensureNodeAction(data, 'invoke')) break
      if (objKindInv === 'function' || objKindInv === 'procedure') {
        openRoutineExecutionDialog(data, objKindInv, dbTypeInv)
      } else {
        ElMessage.warning('该对象类型暂不支持调用')
      }
      break
    }
    case 'enable-trigger':
    case 'disable-trigger': {
      if (data.objectKind === 'trigger' && data.name) {
        if (!ensureNodeAction(data, 'toggle', 'trigger')) break
        const enabling = item.action === 'enable-trigger'
        const dbTypeToggle = normalizeDbTypeName(nodeDbType(data) || '')
        // 能力矩阵已保证只有 Oracle 系会显示该菜单（其名-only 语法无需表名），此处仅作兜底
        if (!['ORACLE', 'DM', 'OCEANBASEORACLE'].includes(dbTypeToggle)) {
          ElMessage.warning('当前数据库类型不支持启用/禁用触发器')
          break
        }
        const quotedToggle = quoteIdentifier(data.name, dbTypeToggle)
        const verb = enabling ? 'ENABLE' : 'DISABLE'
        try {
          await executeSql({
            dataSourceId: data.connId || Number(tabStore.activeTab?.connectionId || 0),
            databaseName: data.dbName || undefined,
            schemaName: data.schemaName || undefined,
            sql: `ALTER TRIGGER ${quotedToggle} ${verb};`
          })
          ElMessage.success(enabling ? '触发器已启用' : '触发器已禁用')
        } catch (e: any) {
          ElMessage.error(e?.message || `触发器${enabling ? '启用' : '禁用'}失败`)
        }
      }
      break
    }
    case 'new-in-folder': {
      const folderKind = data.folderKind
      if (!supportsFolderCreate(data)) {
        ElMessage.warning('当前数据库类型不支持该对象操作')
        break
      }
      const dbTypeNew = nodeDbType(data) || 'MYSQL'
      const dbNameNew = data.dbName ?? data.parentDbName ?? ''
      const dsIdNew = data.connId || Number(tabStore.activeTab?.connectionId || 0)
      /** 直接建 tab 并把模板写进编辑器。不能走 openInWorkbench：它靠 sessionStorage +
       *  router.push('/workspace') 传递，而这里本来就在 /workspace，push 是空操作。 */
      const openTemplateTab = (sql: string, title: string) => {
        const newTab = tabStore.createTab({
          mode: 'query',
          connectionId: dsIdNew,
          database: dbNameNew,
          schemaName: data.schemaName,
          sql,
          title
        })
        tabStore.switchTab(newTab.id)
        syncEditorToActiveTab()
      }
      if (folderKind === 'tables') {
        openTableDesigner('create', data)
      } else if (folderKind === 'views') {
        const q = (n: string) => quoteIdentifier(n, dbTypeNew)
        const sql = `CREATE VIEW ${q('new_view')} AS\nSELECT * FROM ${q('table_name')};\n`
        openTemplateTab(sql, '新建视图')
      } else if (folderKind === 'functions') {
        const q = (n: string) => quoteIdentifier(n, dbTypeNew)
        const upper = dbTypeNew.toUpperCase()
        const isMysql = ['MYSQL', 'MARIADB', 'TIDB', 'OCEANBASE', 'DORIS', 'STARROCKS'].includes(upper)
        const sql = isMysql
          ? `DELIMITER $$\nCREATE FUNCTION ${q('new_function')}() RETURNS INT\nBEGIN\n  RETURN 1;\nEND$$\nDELIMITER ;\n`
          : upper === 'ORACLE' || upper === 'DM' || upper === 'DAMENG'
            ? `CREATE OR REPLACE FUNCTION ${q('new_function')} RETURN NUMBER IS\nBEGIN\n  RETURN 1;\nEND;\n/\n`
            : upper === 'SQLSERVER' || upper === 'MSSQL'
              ? `CREATE FUNCTION ${q(data.schemaName || 'dbo')}.${q('new_function')}()\nRETURNS INT\nAS\nBEGIN\n  RETURN 1;\nEND;\nGO\n`
              : `CREATE FUNCTION ${q('new_function')}() RETURNS INT AS $$\nBEGIN\n  RETURN 1;\nEND;\n$$ LANGUAGE plpgsql;\n`
        openTemplateTab(sql, '新建函数')
      } else if (folderKind === 'procedures') {
        const q = (n: string) => quoteIdentifier(n, dbTypeNew)
        const upper = dbTypeNew.toUpperCase().replace(/[\s_-]/g, '')

        // PostgreSQL < 11 不支持存储过程，提前检测版本
        if (upper === 'POSTGRESQL' || upper === 'OPENGAUSS') {
          try {
            const version = await getDatabaseVersion(dsIdNew)
            const major = parseInt(version.split('.')[0])
            if (major < 11) {
              ElMessage.warning({
                message: `${upper} ${version} 不支持存储过程（需要版本 11+），请使用函数（FUNCTION）`,
                duration: 5000
              })
              return
            }
          } catch (err) {
            console.warn('Failed to check PostgreSQL version:', err)
            // 版本检测失败时继续，避免阻塞用户（可能是网络问题或旧版本 API）
          }
        }

        const isMysql = ['MYSQL', 'MARIADB', 'TIDB', 'OCEANBASE', 'DORIS', 'STARROCKS'].includes(upper)
        const sql = isMysql
          ? `DELIMITER $$\nCREATE PROCEDURE ${q('new_procedure')}()\nBEGIN\n  -- 在此处添加逻辑\nEND$$\nDELIMITER ;\n`
          : upper === 'ORACLE' || upper === 'DM' || upper === 'DAMENG'
            ? `CREATE OR REPLACE PROCEDURE ${q('new_procedure')} IS\nBEGIN\n  -- 在此处添加逻辑\n  NULL;\nEND;\n/\n`
            : upper === 'SQLSERVER' || upper === 'MSSQL'
              ? `CREATE PROCEDURE ${q(data.schemaName || 'dbo')}.${q('new_procedure')}\nAS\nBEGIN\n  -- 在此处添加逻辑\n  SELECT 1;\nEND;\nGO\n`
              : `CREATE PROCEDURE ${q('new_procedure')}()\nLANGUAGE plpgsql AS $$\nBEGIN\n  -- 在此处添加逻辑\nEND;\n$$;\n`
        openTemplateTab(sql, '新建存储过程')
      } else if (folderKind === 'triggers') {
        const q = (n: string) => quoteIdentifier(n, dbTypeNew)
        const upper = dbTypeNew.toUpperCase().replace(/[\s_-]/g, '')
        const isMysql = ['MYSQL', 'MARIADB', 'TIDB', 'OCEANBASE', 'DORIS', 'STARROCKS'].includes(upper)
        const sql = isMysql
          ? `DELIMITER $$\nCREATE TRIGGER ${q('new_trigger')}\n  BEFORE INSERT ON ${q('table_name')}\n  FOR EACH ROW\nBEGIN\n  -- 在此处添加逻辑\nEND$$\nDELIMITER ;\n`
          : upper === 'ORACLE' || upper === 'DM' || upper === 'DAMENG'
            ? `CREATE OR REPLACE TRIGGER ${q('new_trigger')}\n  BEFORE INSERT ON ${q('table_name')}\n  FOR EACH ROW\nBEGIN\n  -- 在此处添加逻辑\n  NULL;\nEND;\n/\n`
            : upper === 'SQLSERVER' || upper === 'MSSQL'
              ? `CREATE TRIGGER ${q(data.schemaName || 'dbo')}.${q('new_trigger')}\n  ON ${q(data.schemaName || 'dbo')}.${q('table_name')}\n  AFTER INSERT\nAS\nBEGIN\n  -- 在此处添加逻辑\nEND;\nGO\n`
            : `CREATE TRIGGER ${q('new_trigger')}\n  BEFORE INSERT ON ${q('table_name')}\n  FOR EACH ROW\n  EXECUTE FUNCTION trigger_function();\n`
        openTemplateTab(sql, '新建触发器')
      } else if (folderKind === 'queries') {
        const newTab = tabStore.createTab({
          mode: 'query',
          connectionId: dsIdNew,
          database: dbNameNew,
          schemaName: data.schemaName,
          sql: '',
          title: '新建查询'
        })
        tabStore.switchTab(newTab.id)
        syncEditorToActiveTab()
      }
      break
    }
    case 'export-data':
    case 'export-data-csv':
    case 'export-data-json':
    case 'export-data-xlsx':
    case 'export-data-insert':
    case 'export-data-advanced':
    case 'copy-data-csv':
    case 'copy-data-json':
    case 'copy-data-insert':
      await runNodeDataExport(data, item.action)
      break
    case 'export-schema':
    case 'export-schema-advanced':
      ddlExportNode.value = data
      ddlExportVisible.value = true
      break
    case 'export-schema-quick':
    case 'copy-schema-full':
    case 'export-schema-tables':
    case 'export-schema-tables-indexes':
    case 'export-schema-full':
    case 'schema-to-editor':
      await runNodeDdlAction(data, item.action)
      break
    case 'er-diagram':
      openErDiagram(data)
      break
    case 'data-sync':
      dataSyncNode.value = data
      dataSyncVisible.value = true
      break
    case 'data-compare':
      dataCompareNode.value = data
      dataCompareVisible.value = true
      break
    case 'data-transfer':
      dataTransferVisible.value = true
      break
    case 'import-data':
      openImportWizard(data)
      break
    case 'rename': {
      if (!ensureNodeAction(data, 'rename')) break
      if (data.objectKind === 'query') {
        const oldName = data.name || ''
        if (!oldName) break
        ElMessageBox.prompt(
          `将查询 "${oldName}" 重命名为：`,
          '重命名查询',
          {
            confirmButtonText: '确认',
            cancelButtonText: '取消',
            inputValue: oldName,
            inputValidator: (val) => {
              if (!val || !val.trim()) return '名称不能为空'
              if (val.trim() === oldName) return '新名称不能与旧名称相同'
              return true
            }
          }
        ).then(async ({ value }) => {
          const ok = await renameSavedQueryNode(data, value)
          if (ok) ElMessage.success(`已重命名为：${value.trim()}`)
        }).catch(() => { /* cancelled */ })
        break
      }
      const objName = data.name || data.tableKey || ''
      const objType: 'table' | 'view' = data.objectKind === 'view' ? 'view' : 'table'
      const rDsId = data.connId || Number(tabStore.activeTab?.connectionId || 0)
      const rDbName = data.dbName ?? data.parentDbName ?? data.schemaName ?? ''
      const rSchemaName = data.schemaName
      if (!objName || !rDsId) break
      ElMessageBox.prompt(
        `将 ${objType === 'view' ? '视图' : '表'} "${objName}" 重命名为：`,
        '重命名',
        {
          confirmButtonText: '确认',
          cancelButtonText: '取消',
          inputValue: objName,
          inputValidator: (val) => {
            if (!val || !val.trim()) return '名称不能为空'
            if (val.trim() === objName) return '新名称不能与旧名称相同'
            return true
          }
        }
      ).then(async ({ value }) => {
        const newName = value.trim()
        try {
          await renameObject({
            dataSourceId: rDsId,
            databaseName: rDbName || undefined,
            schemaName: rSchemaName || undefined,
            objectType: objType,
            oldName: objName,
            newName
          })
          ElMessage.success(`已重命名为：${newName}`)
          // Refresh the tree node to reflect the new name
          refreshTree(data)
        } catch (e: any) {
          ElMessage.error(e?.message || '重命名失败')
        }
      }).catch(() => { /* cancelled */ })
      break
    }
    case 'tool-server-monitor':
    case 'tool-server-monitor-status':
    case 'tool-server-monitor-process':
    case 'tool-server-monitor-slow':
    case 'tool-server-monitor-variables': {
      const actionByMenu: Record<string, 'open' | 'status' | 'process' | 'slow' | 'variables'> = {
        'tool-server-monitor': 'open',
        'tool-server-monitor-status': 'status',
        'tool-server-monitor-process': 'process',
        'tool-server-monitor-slow': 'slow',
        'tool-server-monitor-variables': 'variables'
      }
      setBrowserContextFromNode(data)
      serverMonitorInitialAction.value = actionByMenu[item.action] || 'open'
      toolServerMonitorVisible.value = true
      break
    }
    case 'open-connection-management':
      await router.push({ path: '/connections', query: { connectionId: String(data.connId) } })
      break
    case 'open-connection-list':
      await router.push({ path: '/connections' })
      break
    case 'refresh-connection-status':
      await refreshTree(data)
      break
    case 'tool-backup-restore':
      toolBackupRestoreVisible.value = true
      break
    case 'tool-data-dictionary':
    case 'tool-data-dictionary-export-html':
    case 'tool-data-dictionary-export-markdown':
    case 'tool-data-dictionary-copy': {
      const actionByMenu: Record<string, 'open' | 'export-html' | 'export-markdown' | 'copy'> = {
        'tool-data-dictionary': 'open',
        'tool-data-dictionary-export-html': 'export-html',
        'tool-data-dictionary-export-markdown': 'export-markdown',
        'tool-data-dictionary-copy': 'copy'
      }
      // 与生成器同模式：弹窗 initialTable/initialDatabase 取自 browserContext，
      // 右键进入前必须写入右键目标（2026-09-08 实测：不设则字典打开后表为空）
      setBrowserContextFromNode(data)
      dataDictionaryInitialAction.value = actionByMenu[item.action] || 'open'
      toolDataDictionaryVisible.value = true
      break
    }
    case 'tool-er-modeling': {
      const connId = data.connId || selectedConn.value
      const db = data.dbName ?? data.schemaName ?? selectedWorkbenchDb.value
      const schema = data.schemaName
      if (connId) {
        try {
          const list = await getTables(connId, db, schema)
          erModelingTables.value = Array.isArray(list) ? list.filter(Boolean).map(String) : []
        } catch { erModelingTables.value = [] }
      }
      toolErModelingVisible.value = true
      break
    }
    case 'tool-data-generator':
    case 'tool-data-generator-quick-10':
    case 'tool-data-generator-quick-100':
    case 'tool-data-generator-last-rules':
    case 'tool-data-generator-tasks': {
      const actionByMenu: Record<string, 'open' | 'quick-10' | 'quick-100' | 'last-rules' | 'tasks'> = {
        'tool-data-generator': 'open',
        'tool-data-generator-quick-10': 'quick-10',
        'tool-data-generator-quick-100': 'quick-100',
        'tool-data-generator-last-rules': 'last-rules',
        'tool-data-generator-tasks': 'tasks'
      }
      // 必须先把右键目标写入 browserContext：弹窗的 initialTable/initialDatabase/
      // initialSchemaName 全部取自它。漏掉时（2026-09-08 实测）表下拉为空，
      // applyInitialAction 静默返回，用户视角「快速生成点了没反应」。
      setBrowserContextFromNode(data)
      dataGeneratorInitialAction.value = actionByMenu[item.action] || 'open'
      toolDataGeneratorVisible.value = true
      break
    }
    case 'launch-tool':
      if (item.toolId) {
        setBrowserContextFromNode(data)
        requestToolLaunch(item.toolId)
      }
      break
    default:
      break
  }
}

function openTableDesigner(mode: 'create' | 'alter', node?: NavNode) {
  const dsId = node?.connId || Number(tabStore.activeTab?.connectionId || 0) || selectedConn.value
  if (!dsId) {
    ElMessage.warning('请先选择连接')
    return
  }
  const dbName = node?.dbName ?? node?.parentDbName ?? selectedWorkbenchDb.value ?? ''
  // SCHEMA_ONLY 方言（Oracle/DM）树上的「库」节点就是 schema：节点的 schemaName 为空，
  // dbName 才是 schema 名。不兜底会让设计器 DDL 不带 schema 限定，CREATE 落到
  // 连接默认 schema（如 Oracle 的 SYSTEM），REFERENCES 再报 ORA-00942（2026-09-08 实测）。
  let schemaName = node?.schemaName
  if (!schemaName && node && (node.nodeKind === 'database' || node.nodeKind === 'folder')
      && node.dbName && getSchemaStrategy(node.dbType || '') === 'SCHEMA_ONLY') {
    schemaName = node.dbName
  }
  const tableName = mode === 'alter' && node ? (node.tableKey ?? node.name) : undefined

  if (mode === 'alter' && tableName) {
    const existingTab = tabStore.tabs.find(t =>
      t.mode === 'designer' &&
      t.designerInfo?.designerMode === 'alter' &&
      t.designerInfo?.tableName === tableName &&
      t.connectionId === dsId &&
      t.database === dbName &&
      String(t.schemaName || '') === String(schemaName || '')
    )
    if (existingTab) {
      tabStore.switchTab(existingTab.id)
      return
    }
  }

  const title = mode === 'create' ? '新建表' : `设计 ${tableName}`
  tabStore.createTab({
    mode: 'designer',
    connectionId: dsId,
    database: dbName,
    schemaName: schemaName,
    title,
    designerInfo: {
      designerMode: mode,
      tableName,
      dbName,
      schemaName
    }
  })
}

type ErForwardSqlPayload = {
  sql: string
  connectionId: number
  database: string
  schemaName?: string
}

function handleErForwardSqlToEditor(payload: ErForwardSqlPayload) {
  toolErModelingVisible.value = false
  selectedConn.value = payload.connectionId
  selectedWorkbenchDb.value = payload.database
  const tab = tabStore.createTab({
    mode: 'query',
    sql: payload.sql,
    connectionId: payload.connectionId,
    database: payload.database,
    schemaName: payload.schemaName,
    title: (payload.schemaName || payload.database) + ' ER DDL',
  })
  tabStore.switchTab(tab.id)
  const model = getOrCreateModel(tab.modelUri, tab.sql)
  if (sqlEditor) sqlEditor.setModel(model)
  wb.syncFromTabStore()
  syncActiveConnection()
  layoutSqlEditor()
  nextTick(() => highlightInsertedSql(1, payload.sql))
}

async function openImportWizard(node: NavNode) {
  const tableName = node.tableKey ?? node.name
  const dbName = node.dbName ?? node.parentDbName ?? selectedWorkbenchDb.value
  const schemaName = node.schemaName
  const dsId = node.connId || Number(tabStore.activeTab?.connectionId || 0)
  if (!dsId) {
    ElMessage.warning('请先选择数据源')
    return
  }
  const targetConnection = connections.value.find(connection => connection.id === dsId)
  importConnectionId.value = dsId
  importDatabaseName.value = dbName
  importDbType.value = node.dbType || targetConnection?.dbType || 'MYSQL'
  importTableName.value = tableName
  importTableSchemaName.value = schemaName
  importTableColumns.value = []
  importTableColumnTypes.value = {}
  try {
    const detail = await getTableDetail(dsId, tableName, dbName, schemaName)
    importTableColumns.value = (detail.columns || []).map(c => c.columnName)
    importTableColumnTypes.value = Object.fromEntries(
      (detail.columns || []).map(c => [c.columnName, c.dataType]),
    )
  } catch {
    importTableColumns.value = []
    importTableColumnTypes.value = {}
  }
  importWizardVisible.value = true
}

function onImportExecuted() {
  if (resultState.value.tableName === importTableName.value) {
    runFromEditor('all')
  }
}

async function openErDiagram(node: NavNode) {
  const isSchemaNode = node.nodeKind === 'schema'
  const dbName = isSchemaNode
    ? (node.dbName ?? node.parentDbName ?? node.name)
    : node.nodeKind === 'database'
      ? node.name
      : (node.dbName ?? node.parentDbName ?? selectedWorkbenchDb.value)
  const schemaName = isSchemaNode ? (node.schemaName ?? node.name) : node.schemaName
  const dsId = node.connId || Number(tabStore.activeTab?.connectionId || 0)
  if (!dsId) { ElMessage.warning('未选择连接'); return }
  try {
    const tableList = await getTables(dsId, dbName, schemaName)
    const names = (tableList as any)?.data ?? tableList ?? []
    if (!names.length) { ElMessage.info('该数据库/Schema 没有表'); return }
    // 库节点上的 ER 图作用域是整库，表数没有上界：ErDiagram 会对每张表各发一次
    // getTableDetail（并发 6），几百张表就是几百个请求 + 几百个节点，实测能把后端拖到 OOM。
    // 所以超过阈值先让用户确认，避免误点整库直接打爆。
    const ER_TABLE_WARN_THRESHOLD = 80
    if (names.length > ER_TABLE_WARN_THRESHOLD) {
      try {
        await ElMessageBox.confirm(
          `该${isSchemaNode ? ' Schema ' : '数据库'}共 ${names.length} 张表，逐表加载结构会发起 ${names.length} 次元数据请求，可能较慢。是否继续？`,
          '表数量较多',
          { type: 'warning', confirmButtonText: '继续', cancelButtonText: '取消' },
        )
      } catch { return }
    }
    // 先关闭旧的再打开新的，避免多个 ER 图实例同时存在
    erDiagramVisible.value = false
    await nextTick()
    erDiagramDbName.value = dbName
    erDiagramSchemaName.value = schemaName
    erDiagramTables.value = names
    erDiagramConnectionId.value = dsId
    erDiagramVisible.value = true
  } catch (e: any) {
    ElMessage.error(e?.message || '获取表列表失败')
  }
}

function openBatchExec() {
  const input = document.createElement('input')
  input.type = 'file'
  input.accept = '.sql'
  input.onchange = (e: Event) => {
    const file = (e.target as HTMLInputElement).files?.[0]
    if (!file) return
    const reader = new FileReader()
    reader.onload = (ev) => {
      const content = ev.target?.result as string
      // 用方言感知的切分器：批量执行的脚本最常见的就是含存储过程/DELIMITER/GO/`/`
      // 的导出文件，旧的 splitStatements 只认 `;`，会把过程体切碎后逐段发去执行。
      const stmts = splitSqlScriptTexts(activeConnObj.value?.dbType, content).filter(s => s.trim())
      if (!stmts.length) { ElMessage.warning('文件中没有可执行的 SQL 语句'); return }
      batchExecStatements.value = stmts
      batchExecResults.value = []
      batchExecIndex.value = 0
      batchExecRunning.value = false
      // 每次打开都重新同步设置页的口径，否则上一次在对话框里临时改的值会一直粘着
      batchExecStopOnError.value = ui.sqlStopOnError
      batchExecVisible.value = true
    }
    reader.readAsText(file, 'utf-8')
  }
  input.click()
}

/**
 * 批量执行对话框的「中断」。
 *
 * 和工作台的停止按钮一样：先让服务端 cancel 当前那条语句，再 abort HTTP。
 * 只 abort 的话，正在跑的那条语句会在数据库里继续跑到底。
 */
async function onBatchExecAbort() {
  batchExecRunning.value = false
  const token = batchRunToken
  batchRunToken = null
  if (!token) return
  await cancelRunToken(token, cancelSqlExecution)
}

async function runBatchExec() {
  const dsId = Number(selectedConn.value || 0)
  if (!dsId) { ElMessage.warning('未选择连接'); return }
  batchExecRunning.value = true
  batchExecResults.value = []
  const stmts = batchExecStatements.value
  for (let i = 0; i < stmts.length; i++) {
    if (!batchExecRunning.value) break
    batchExecIndex.value = i
    const sql = stmts[i]
    const t0 = Date.now()
    const token = createRunToken('batch')
    batchRunToken = token
    try {
      const res = await executeSql({
        dataSourceId: dsId,
        databaseName: selectedWorkbenchDb.value || undefined,
        schemaName: wb.activeSchema || undefined,
        sql,
        executionId: token.executionId,
        timeoutSecs: resolveQueryTimeoutSecs()
      }, token.abortController.signal)
      if (String(res.status || '') === 'cancelled') {
        batchExecResults.value.push({ sql, ok: false, msg: res.message || '已中断', time: Date.now() - t0 })
        break
      }
      batchExecResults.value.push({ sql, ok: res.success, msg: res.message || '', time: Date.now() - t0 })
      if (!res.success && batchExecStopOnError.value) break
    } catch (e: any) {
      if (isAbortError(e) || e?.message?.includes('aborted')) {
        batchExecResults.value.push({ sql, ok: false, msg: '已中断', time: Date.now() - t0 })
        break
      }
      batchExecResults.value.push({ sql, ok: false, msg: e?.message || '未知错误', time: Date.now() - t0 })
      if (batchExecStopOnError.value) break
    } finally {
      if (batchRunToken === token) batchRunToken = null
    }
  }
  batchExecIndex.value = stmts.length
  batchExecRunning.value = false
}

type NodeDdlAction =
  | 'export-schema-quick'
  | 'copy-schema-full'
  | 'export-schema-tables'
  | 'export-schema-tables-indexes'
  | 'export-schema-full'
  | 'schema-to-editor'

interface NodeDdlOptions {
  includeIndexes: boolean
  includeForeignKeys: boolean
  includeViews: boolean
  includeProcedures: boolean
}

function resolveNodeDdlContext(node: NavNode) {
  const dataSourceId = node.connId || Number(tabStore.activeTab?.connectionId || 0)
  const isSchemaNode = node.nodeKind === 'schema'
  const databaseName = isSchemaNode ? (node.dbName ?? node.parentDbName ?? node.name) : node.name
  const schemaName = isSchemaNode ? (node.schemaName ?? node.name) : undefined
  if (!dataSourceId) throw new Error('未找到数据源上下文')
  if (!databaseName) throw new Error('未找到数据库上下文')
  return { dataSourceId, databaseName, schemaName }
}

function nodeDdlOptions(action: NodeDdlAction): NodeDdlOptions {
  switch (action) {
    case 'export-schema-tables':
      return { includeIndexes: false, includeForeignKeys: true, includeViews: false, includeProcedures: false }
    case 'export-schema-quick':
    case 'export-schema-tables-indexes':
      return { includeIndexes: true, includeForeignKeys: true, includeViews: false, includeProcedures: false }
    default:
      return { includeIndexes: true, includeForeignKeys: true, includeViews: true, includeProcedures: true }
  }
}

async function fetchNodeDdl(node: NavNode, options: NodeDdlOptions): Promise<{ ddl: string; fileName: string }> {
  const { dataSourceId, databaseName, schemaName } = resolveNodeDdlContext(node)
  const response = await exportDatabaseDdl(
    dataSourceId,
    databaseName,
    schemaName,
    options.includeIndexes,
    options.includeForeignKeys,
    options.includeViews,
    options.includeProcedures
  )
  const ddl = typeof response === 'string' ? response : String((response as any)?.data ?? '')
  if (!ddl.trim()) throw new Error('后端未返回可导出的 DDL')
  return { ddl, fileName: `${schemaName || databaseName}_schema.sql` }
}

async function downloadDdlText(ddl: string, fileName: string): Promise<number> {
  const blob = new Blob([ddl], { type: 'text/plain;charset=utf-8' })
  if (!blob.size) throw new Error('DDL 文件内容为空，已取消下载')
  const url = URL.createObjectURL(blob)
  const anchor = document.createElement('a')
  anchor.href = url
  anchor.download = fileName
  anchor.style.display = 'none'
  document.body.appendChild(anchor)
  try {
    anchor.click()
    await new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve())))
    return blob.size
  } finally {
    anchor.remove()
    URL.revokeObjectURL(url)
  }
}

function openNodeDdlInEditor(node: NavNode, ddl: string) {
  const context = resolveNodeDdlContext(node)
  const tab = tabStore.createTab({
    mode: 'query',
    sql: ddl,
    connectionId: context.dataSourceId,
    database: context.databaseName,
    schemaName: context.schemaName,
    title: `${context.schemaName || context.databaseName} Schema DDL`
  })
  tabStore.switchTab(tab.id)
  const model = getOrCreateModel(tab.modelUri, tab.sql)
  if (sqlEditor) sqlEditor.setModel(model)
  layoutSqlEditor()
  nextTick(() => highlightInsertedSql(1, ddl))
}

async function runNodeDdlAction(node: NavNode, action: NodeDdlAction) {
  if (ddlExportLoading.value) {
    ElMessage.warning('DDL 正在处理中，请稍候')
    return
  }
  ddlExportLoading.value = true
  try {
    const { ddl, fileName } = await fetchNodeDdl(node, nodeDdlOptions(action))
    if (action === 'copy-schema-full') {
      await navigator.clipboard.writeText(ddl)
      ElMessage.success(`已复制全部 DDL（${ddl.length.toLocaleString('zh-CN')} 字符）`)
      return
    }
    if (action === 'schema-to-editor') {
      openNodeDdlInEditor(node, ddl)
      ElMessage.success('完整 DDL 已发送到 SQL 编辑器')
      return
    }
    const bytes = await downloadDdlText(ddl, fileName)
    ElMessage.success(`${fileName} 已导出（SQL，${formatDdlFileSize(bytes)}）`)
  } catch (e: any) {
    ElMessage.error(e?.message || 'DDL 处理失败，可重试')
  } finally {
    ddlExportLoading.value = false
  }
}
async function executeDdlExport() {
  const node = ddlExportNode.value
  if (!node || ddlExportLoading.value) return
  ddlExportLoading.value = true
  try {
    const { ddl, fileName } = await fetchNodeDdl(node, ddlExportOptions.value)
    const bytes = await downloadDdlText(ddl, fileName)
    ddlExportVisible.value = false
    ElMessage.success(`${fileName} 已导出（SQL，${formatDdlFileSize(bytes)}）`)
  } catch (e: any) {
    ElMessage.error(e?.message || '导出失败，可重试')
  } finally {
    ddlExportLoading.value = false
  }
}

async function handleDropTable(node: NavNode) {
  const tableName = node.tableKey ?? node.name
  const dbType = node.dbType
  const dbName = node.dbName ?? node.parentDbName
  const dataSourceId = Number(node.connId || 0)
  if (!dbType) {
    ElMessage.warning('节点缺少数据库类型，已阻止删除')
    return
  }
  if (!dataSourceId) {
    ElMessage.warning('节点缺少连接信息，已阻止删除')
    return
  }
  if (!dbName) {
    ElMessage.warning('节点缺少数据库上下文，已阻止删除')
    return
  }

  const isIoTdb = isIoTdbType(dbType)
  const isMongo = isMongoDbType(dbType)
  const objectName = isIoTdb ? buildIoTdbPath(dbName, tableName) : tableName
  let dropSql = ''
  if (isIoTdb) {
    dropSql = `DELETE TIMESERIES ${objectName}.*`
  } else if (!isMongo) {
    const quoted = quoteIdentifier(objectName, dbType)
    if (dbType === 'Oracle' || dbType === 'ORACLE') {
      dropSql = `BEGIN EXECUTE IMMEDIATE 'DROP TABLE ${quoted} CASCADE CONSTRAINTS'; EXCEPTION WHEN OTHERS THEN NULL; END;`
    } else if (dbType === 'SQLServer' || dbType === 'SQLSERVER') {
      dropSql = `IF OBJECT_ID('${objectName}','U') IS NOT NULL DROP TABLE ${quoted}`
    } else {
      dropSql = generateDropTableSql(objectName, dbType, node.schemaName || undefined)
    }
  }

  try {
    await ElMessageBox.confirm(
      isIoTdb
        ? `确定要删除设备 "${objectName}" 下的全部时序吗？此操作不可恢复。`
        : isMongo
          ? `确定要删除表 "${objectName}" 吗？此操作不可恢复。`
          : `确定要执行以下删除语句吗？此操作不可恢复。\n\n${dropSql}`,
      isIoTdb ? '删除设备下全部时序' : '删除表',
      { confirmButtonText: '删除', cancelButtonText: '取消', type: 'warning' }
    )
  } catch { return }

  // MongoDB Native collection drop
  if (isMongo) {
    try {
      await mongoExecute({ dataSourceId, database: dbName, script: `db.${objectName}.drop()` })
      ElMessage.success(`集合 ${objectName} 已删除`)
      refreshTree(node)
    } catch (e: any) {
      ElMessage.error(e?.message || '删除集合失败')
    }
    return
  }
  try {
    const result = await executeSql({
      dataSourceId,
      databaseName: dbName,
      schemaName: node.schemaName || undefined,
      sql: dropSql
    })
    if (!result?.success) {
      throw new Error(result?.message || '删除表失败')
    }
    ElMessage.success(isIoTdb ? `设备 ${objectName} 下的全部时序已删除` : `表 ${objectName} 已删除`)
    refreshTree(node)
  } catch (e: any) {
    ElMessage.error(e?.message || (isIoTdb ? '删除设备时序失败' : '删除表失败'))
  }
}

const filteredTableMeta = computed(() => {
  const rows = resultState.value.rows as unknown as Record<string, unknown>[]
  const q = resultSearch.value.trim().toLowerCase()
  if (!q) return rows
  return rows.filter(row => Object.values(row).some(value => String(value ?? '').toLowerCase().includes(q)))
})



type RunMode = 'current' | 'all' | 'selection'

async function runFromEditor(mode: RunMode = 'all', opts?: { newResultTab?: boolean }) {
  if (!sqlEditor) return
  const code = resolveSqlForRun({
    getValue: () => sqlEditor!.getValue(),
    getSelection: () => sqlEditor!.getSelection(),
    getSelectedValue: selection => sqlEditor!.getModel()?.getValueInRange(selection as monaco.Selection) ?? '',
    getCurrentStatement: () => extractStatementAtCursor()
  }, mode)
  if (!code) {
    ElMessage.warning('没有可执行的 SQL')
    return
  }
  // Detect -- AI: comment and convert to SQL
  const aiCommentMatch = code.match(/^--\s*AI:\s*(.+)$/im)
  if (aiCommentMatch && code.split('\n').length <= 3) {
    await convertAiCommentToSql(aiCommentMatch[1].trim(), mode)
    return
  }
  const batch = analyzeBatch(code)
  if (shouldPromptDanger(batch)) {
    const ok = await confirmDangerousSql(batch, shouldRequireExecuteTyping())
    if (!ok) {
      ElMessage.info('已取消执行')
      return
    }
  }
  runSql(code, mode, opts)
}

/** 「在新结果标签执行」：保留当前结果运行，把本次执行归档到新的结果标签 */
function runFromEditorInNewResultTab(mode: RunMode = 'all') {
  return runFromEditor(mode, { newResultTab: true })
}

function shouldPromptDanger(batch: BatchRisk): boolean {
  if (batch.highest === 'none') return false
  const policy = ui.dangerousSqlConfirm
  if (policy === 'never') return false
  if (policy === 'prod-only') {
    return wb.activeConnection?.environment === 'PROD'
  }
  // 'always'
  return true
}

/**
 * 是否把确认升级为「手打 EXECUTE」。
 *
 * 两个条件同时成立才升级：连接标了 PROD，且用户开着「生产环境保护」。
 * 之前这里只看 environment，设置页那个开关是纯装饰 —— 关掉它 PROD 照样要求打 EXECUTE。
 */
function shouldRequireExecuteTyping(): boolean {
  return ui.prodProtection && wb.activeConnection?.environment === 'PROD'
}

/** 运行句柄定义已移到 utils/workbench/sqlExecution.ts（那里能单测取消编排）。 */
type RunToken = SqlRunToken
/** SQL 标签页各自持有执行令牌，互不覆盖；NoSQL 暂沿用单令牌。 */
const runTokensByTab = new Map<string, RunToken>()
let currentRunToken: RunToken | null = null
/** 取消请求在飞行中：用来禁用「停止」按钮，避免重复点击打出多个取消请求。 */
const cancelling = ref(false)

/**
 * 可编辑 SELECT 判定与分页闸门已移到 `utils/workbench/editableSelect.ts` /
 * `batchResults.ts`。这里只保留补 dbType 的薄封装。
 *
 * 抽走之前这份判定有两套实现（这里的严格版 + sqlRunner.ts 的宽松版），
 * 同一句 SQL 在工作台和 DataTab 上得到不同的 readOnly。现在两边共用严格版。
 */
function isEditableSelect(sql: string): boolean {
  return isEditableSelectSql(sql, activeConnObj.value?.dbType)
}

function extractEditableSelectTableName(sql: string): string | undefined {
  return extractEditableTableName(sql, activeConnObj.value?.dbType)
}

async function runMongoScript(code: string, targetTab?: (typeof tabStore.tabs)[number]) {
  const tabId = targetTab?.id ?? tabStore.activeTabId!
  const token: RunToken = createRunToken('mongo')
  currentRunToken = token
  tabStore.setTabRunning(tabId, true)
  wb.syncFromTabStore()
  wb.clearExecution()
  const startedAt = Date.now()
  wb.setRunningLog({
    sql: code,
    sqlPreview: code.slice(0, 240),
    startedAt,
    connectionName: wb.activeConnection?.name,
    database: selectedWorkbenchDb.value || wb.activeDatabase
  })
  revealOutputPanel()
  try {
    const res = await mongoExecute({
      // 后台执行（targetTabId）时以目标 tab 自己的连接/库为准，不能跟活动 tab 走
      dataSourceId: Number(targetTab?.connectionId ?? selectedConn.value),
      database: String(targetTab?.database ?? selectedWorkbenchDb.value ?? '') || 'test',
      script: code
    })
    displayNoSqlResult(tabId, res, startedAt, code, 'mongo')
  } catch (e: any) {
    const err = e?.message || 'MongoDB 执行失败'
    applyBrowserResult(tabId, {
      breadcrumb: '执行失败',
      subtitle: err,
      kind: 'code',
      viewType: 'data',
      columns: [],
      rows: [],
      code: err
    })
    tabStore.setTabRunning(tabId, false)
    tabStore.setTabLastExecution(tabId, { elapsedMs: Date.now() - startedAt, rowCount: 0, success: false, finishedAt: Date.now(), error: err, sqlPreview: code.slice(0, 200) })
    wb.syncFromTabStore()
  }
}

async function runRedisCommand(code: string, targetTab?: (typeof tabStore.tabs)[number]) {
  const tabId = targetTab?.id ?? tabStore.activeTabId!
  // 后台执行（targetTabId）时以目标 tab 自己的连接/库为准，不能跟活动 tab 走
  const redisDataSourceId = Number(targetTab?.connectionId ?? selectedConn.value)
  const token: RunToken = createRunToken('redis')
  currentRunToken = token
  tabStore.setTabRunning(tabId, true)
  wb.syncFromTabStore()
  wb.clearExecution()
  const startedAt = Date.now()
  wb.setRunningLog({
    sql: code,
    sqlPreview: code.slice(0, 240),
    startedAt,
    connectionName: wb.activeConnection?.name,
    database: selectedWorkbenchDb.value || wb.activeDatabase
  })
  revealOutputPanel()
  try {
    const db = Number(targetTab?.database ?? (selectedWorkbenchDb.value || 0))
    const commands = splitRedisCommands(code)
    if (commands.length === 0) {
      ElMessage.warning('请先输入 Redis 命令')
      tabStore.setTabRunning(tabId, false)
      wb.syncFromTabStore()
      return
    }
    if (commands.length > 1) {
      const rows: Record<string, unknown>[] = []
      let executionTime = 0
      for (const command of commands) {
        const res = await redisExecute({
          dataSourceId: redisDataSourceId,
          db,
          command
        })
        executionTime += Number(res.executionTime || 0)
        rows.push({
          command,
          status: res.success ? 'OK' : '失败',
          result: res.success ? (res.data?.[0]?.result ?? '') : '',
          message: res.success ? (res.message || '') : (res.message || '执行失败')
        })
      }
      displayNoSqlResult(tabId, {
        success: true,
        message: '',
        columns: ['command', 'status', 'result', 'message'],
        data: rows,
        executionTime,
        rowCount: rows.length
      }, startedAt, code, 'redis')
      return
    }
    const res = await redisExecute({
      dataSourceId: redisDataSourceId,
      db,
      command: commands[0]
    })
    displayNoSqlResult(tabId, res, startedAt, code, 'redis')
  } catch (e: any) {
    const err = e?.message || 'Redis 执行失败'
    applyBrowserResult(tabId, {
      breadcrumb: '执行失败',
      subtitle: err,
      kind: 'code',
      viewType: 'data',
      columns: [],
      rows: [],
      code: err
    })
    tabStore.setTabRunning(tabId, false)
    tabStore.setTabLastExecution(tabId, { elapsedMs: Date.now() - startedAt, rowCount: 0, success: false, finishedAt: Date.now(), error: err, sqlPreview: code.slice(0, 200) })
    wb.syncFromTabStore()
  }
}

function splitRedisCommands(code: string): string[] {
  return code
    .split(/\r?\n/)
    .map(line => line.trim())
    .filter(line => line && !line.startsWith('--') && !line.startsWith('#'))
}

function displayNoSqlResult(tabId: string, res: NoSqlResult, startedAt: number, code: string, dataKindOverride?: 'mongo' | 'redis' | 'nosql') {
  const finishedAt = Date.now()
  const elapsedMs = Number(res.executionTime || 0) || finishedAt - startedAt
  if (!res.success) {
    const err = res.message || '执行失败'
    applyBrowserResult(tabId, {
      breadcrumb: '执行失败',
      subtitle: err,
      kind: 'code',
      viewType: 'data',
      columns: [],
      rows: [],
      code: err
    })
    tabStore.setTabRunning(tabId, false)
    tabStore.setTabLastExecution(tabId, { elapsedMs, rowCount: 0, success: false, finishedAt, error: err, sqlPreview: code.slice(0, 200) })
    wb.syncFromTabStore()
    return
  }
  const cols = res.columns || []
  const rows = (res.data || []).map(row => cols.map(c => row[c] ?? null))
  const dbType = activeConnObj.value?.dbType
  // 调用方已知执行的是 mongo 还是 redis（含后台 targetTab 场景）时以调用方为准，
  // 否则回落到活动 tab 连接的 dbType
  const dataKind = dataKindOverride ?? (isMongoDbType(dbType) ? 'mongo' : isRedisDbType(dbType) ? 'redis' : 'nosql')
  const breadcrumb = dataKind === 'mongo' ? 'MongoDB · 执行结果' : dataKind === 'redis' ? 'Redis · 执行结果' : 'NoSQL · 执行结果'
  applyBrowserResult(tabId, {
    breadcrumb,
    subtitle: `${res.rowCount ?? rows.length} 行 · ${elapsedMs} ms`,
    kind: 'grid',
    viewType: 'data',
    dataKind,
    columns: cols.map(c => ({ prop: c, label: c })),
    rows: (res.data || []) as Record<string, unknown>[],
    code: code,
    readOnly: true
  })
  tabStore.setTabRunning(tabId, false)
  tabStore.setTabLastExecution(tabId, { elapsedMs, rowCount: rows.length, success: true, finishedAt, sqlPreview: code.slice(0, 200) })
  wb.syncFromTabStore()
}

async function runSql(
  code: string,
  mode: RunMode = 'all',
  opts?: { newResultTab?: boolean; targetTabId?: string }
) {
  const tabId = opts?.targetTabId || tabStore.activeTabId
  const targetTab = tabStore.tabs.find(tab => tab.id === tabId)
  if (!tabId || !targetTab) return

  const dataSourceId = Number(targetTab.connectionId || 0)
  const targetConnection = connections.value.find(connection => connection.id === dataSourceId)
  const dbType = targetConnection?.dbType
  if (isMongoDbType(dbType)) {
    await runMongoScript(code, targetTab)
    return
  }
  if (isRedisDbType(dbType)) {
    await runRedisCommand(code, targetTab)
    return
  }
  if (isVectorDbType(dbType)) {
    // 向量库没有 SQL 执行器；REST 语句请在 Collection 的向量浏览窗口里执行
    ElMessage.info(translateOr('vector.useVectorTab', '向量数据库不支持 SQL 编辑器执行，请在 Collection 的向量浏览窗口中执行 REST 请求'))
    return
  }
  if (!dataSourceId) {
    ElMessage.warning('未选择连接')
    return
  }

  const targetIsActive = () => tabStore.activeTabId === tabId
  const databaseName = targetTab.database || undefined
  const schemaName = targetTab.schemaName || undefined
  const token: RunToken = createRunToken('ui')
  // 结果运行：普通执行原地刷新当前结果标签，「在新结果标签执行」新开一个并保留旧结果。
  // 必须先建运行再改视图状态，否则让位的旧运行会把本次执行的页签状态存成自己的快照。
  const run = tabStore.beginResultRun(tabId, {
    sql: code,
    database: databaseName,
    executionId: token.executionId,
    newTab: opts?.newResultTab === true
  })
  const runId = run?.id
  tabStore.updateTabResultUi(tabId, { showDataTab: true, showTableListTab: false })
  if (targetIsActive() && activeResultTab.value === 'tables') activeResultTab.value = 'data'

  /** 把本次执行的终态写回结果运行；运行已被关闭或 executionId 过期时自动丢弃。 */
  const archiveRun = (patch: Omit<FinishResultRunPatch, 'executionId'>) => {
    if (!runId) return
    tabStore.finishResultRun(tabId, runId, { ...patch, executionId: token.executionId })
  }
  runTokensByTab.set(tabId, token)
  if (targetIsActive()) cancelling.value = false
  tabStore.setTabRunning(tabId, true)
  wb.syncFromTabStore()
  const startedAt = Date.now()
  if (targetIsActive()) {
    wb.clearExecution()
    wb.setRunningLog({
      sql: code,
      sqlPreview: code.slice(0, 240),
      startedAt,
      connectionName: targetConnection?.name,
      database: databaseName
    })
    revealOutputPanel()
  }

  const runTimeout = createSqlRunTimeout(token)
  try {
    const pageSize = Number(ui.resultRowLimit || resultPageSize.value)
    if (targetIsActive()) resultPageSize.value = pageSize
    const usePagedQuery = canUseServerPagedQuery(code, dbType)
    // stopOnError 取设置页那个「遇错停止」开关，不再硬编码 true：
    // 多语句脚本里第 3 句失败时，是停下还是把剩下的跑完，只有用户知道。
    const genericParams = { stopOnError: ui.sqlStopOnError, transactional: !ui.autoCommit }
    let res: SqlResult
    if (usePagedQuery) {
      // 只读分页接口会在执行前按方言无关的正则判定 sqlType，可能把合法查询判错。
      // 那种拒绝发生在碰数据库之前，所以可以安全地改走通用接口重试一次（代价是这条
      // 语句失去服务端分页）。Safety Guard 拒绝和真实 SQL 错误都不会走到这里。
      const outcome = await executeSelectWithFallback({
        dataSourceId,
        databaseName,
        schemaName,
        sql: code,
        offset: 0,
        limit: pageSize,
        executionId: token.executionId,
        timeoutSecs: resolveQueryTimeoutSecs()
      }, token.abortController.signal, genericParams)
      res = outcome.result
    } else {
      res = await executeSql({
        dataSourceId,
        databaseName,
        schemaName,
        sql: code,
        offset: 0,
        limit: pageSize,
        executionId: token.executionId,
        timeoutSecs: resolveQueryTimeoutSecs(),
        ...genericParams
      }, token.abortController.signal)
    }
    // 三道过期闸门：本次执行被取消 / Tab 已经发起了更新的执行 / 服务端回显的
    // executionId 不是这一次。任一成立都不能让这份结果落到 Tab 上。
    if (token.cancelled || runTokensByTab.get(tabId) !== token || isStaleResult(token, res)) return

    // 服务端 setQueryTimeout 中止的执行：不再靠 HTTP abort 猜，直接用服务端终态。
    if (isTimedOutResult(res)) {
      token.timedOut = true
      handleRunTimeout(tabId, code, startedAt, res.message, { runId, executionId: token.executionId })
      return
    }
    // 服务端说这次是被取消的（用户点了停止，语句真的被 cancel 掉了）。
    // 走 stopExecution 里已经记好的日志，不要再当成一次 SQL 执行错误报红。
    if (String(res.status || '') === 'cancelled') {
      finishCancelledRun(tabId, code, startedAt, res.message, { runId, executionId: token.executionId })
      return
    }

    const finishedAt = Date.now()
    const elapsedMs = Number(res.executionTime || 0) || finishedAt - startedAt
    const batchResultSets = buildBatchResultSets(res, code, dbType)

    if (!res.success && batchResultSets.length) {
      const first = batchResultSets[0]
      applyBrowserResult(tabId, first, batchResultSets.length > 1 ? batchResultSets : undefined, runId)
      // 部分失败仍然有结果集，归档下来 —— 用户要的就是看哪几句成功了
      archiveRun({
        status: 'error',
        result: first,
        resultSets: batchResultSets.length > 1 ? batchResultSets : [],
        error: res.message || '执行失败',
        elapsedMs,
        rowCount: 0,
        finishedAt
      })
      if (targetIsActive()) resultPage.value = 1
      tabStore.setTabRunning(tabId, false)
      tabStore.setTabLastExecution(tabId, {
        elapsedMs,
        rowCount: 0,
        success: false,
        finishedAt,
        error: res.message || '执行失败',
        sqlPreview: code.slice(0, 200)
      })
      wb.syncFromTabStore()
      wb.recordExecution({ elapsedMs, rowCount: 0, success: false, finishedAt, error: res.message || '执行失败', sqlPreview: code.slice(0, 200) })
      wb.setRunningLog(null)
      ElMessage.error(res.message || '执行失败')
      const failedItem = findFirstFailedBatchItem(res)
      const failedSql = failedItem?.sql || code
      const failedMessage = failedItem?.message || res.message || '执行失败'
      triggerAiAutoFix(failedSql, failedMessage, { auto: true })
      return
    }

    if (!res.success) {
      const err = res.message || '执行失败'
      applyBrowserResult(tabId, {
        breadcrumb: '执行失败',
        subtitle: err,
        kind: 'code',
        viewType: 'data',
        columns: [],
        rows: [],
        code: err
      }, undefined, runId)
      // 执行失败不清空归档：原地重跑复用的就是上一次的运行，
      // 把错误写进去等于替用户删掉了上一次的结果。
      archiveRun({ status: 'error', error: err, elapsedMs, rowCount: 0, finishedAt, preservePayload: true })
      tabStore.setTabRunning(tabId, false)
      tabStore.setTabLastExecution(tabId, { elapsedMs, rowCount: 0, success: false, finishedAt, error: err, sqlPreview: code.slice(0, 200) })
      wb.syncFromTabStore()
      wb.recordExecution({ elapsedMs, rowCount: 0, success: false, finishedAt, error: err, sqlPreview: code.slice(0, 200) })
      wb.setRunningLog(null)
      ElMessage.error(err)
      // 自动触发 AI 修复（后台执行，不阻塞用户）
      triggerAiAutoFix(code, err, { auto: true })
      return
    }

    if (batchResultSets.length) {
      const first = batchResultSets.find(item => item.kind === 'grid') || batchResultSets[0]
      applyBrowserResult(tabId, first, batchResultSets.length > 1 ? batchResultSets : undefined, runId)
      if (targetIsActive()) resultPage.value = 1
      tabStore.setTabRunning(tabId, false)
      const rowCount = batchResultSets.reduce((sum, item) => sum + (item.kind === 'grid' ? Number(item.totalRows ?? item.rows.length ?? 0) : 0), 0)
      // 多语句的多个结果集属于同一个运行，切换「结果 1/2/3」不新建运行
      archiveRun({
        status: res.hasErrors ? 'error' : 'success',
        result: first,
        resultSets: batchResultSets.length > 1 ? batchResultSets : [],
        error: res.hasErrors ? res.message || '部分 SQL 执行失败' : undefined,
        elapsedMs,
        rowCount,
        finishedAt
      })
      tabStore.setTabLastExecution(tabId, {
        elapsedMs,
        rowCount,
        success: !res.hasErrors,
        finishedAt,
        error: res.hasErrors ? res.message || '部分 SQL 执行失败' : undefined,
        sqlPreview: code.slice(0, 200)
      })
      wb.syncFromTabStore()
      wb.recordExecution({
        elapsedMs,
        rowCount,
        success: !res.hasErrors,
        finishedAt,
        error: res.hasErrors ? res.message || '部分 SQL 执行失败' : undefined,
        sqlPreview: code.slice(0, 200)
      })
      wb.setRunningLog(null)
      if (didExecutionChangeMetadata(code, res, dbType)) {
        await refreshTreeAfterMetadataChange(dataSourceId, databaseName, schemaName)
      }
      const hasQueryBatch = batchResultSets.some(item => item.kind === 'grid')
      ElMessage[res.hasErrors ? 'warning' : 'success'](res.hasErrors ? '已执行，部分 SQL 失败' : hasQueryBatch ? `已执行 ${batchResultSets.length} 个结果` : '已执行')
      if (res.hasErrors) {
        const failedItem = findFirstFailedBatchItem(res)
        const failedSql = failedItem?.sql || code
        const failedMessage = failedItem?.message || res.message || '部分 SQL 执行失败'
        triggerAiAutoFix(failedSql, failedMessage, { auto: true })
      }
      return
    }

    if (String(res.sqlType || '').toUpperCase() === 'QUERY') {
      const cols = buildSqlResultColumns(res.columns || [], res.columnTypes)
      const data = normalizeSqlRows((res.data || []) as Record<string, unknown>[])
      const rowCount = Number(res.rowCount ?? data.length ?? 0) || 0
      // 服务端分页看 offset/limit 是否回显，不能再看 totalRows —— 总数现在允许为空
      // （第一页不等 COUNT），拿它判断会把分页结果误判成非分页。
      const isServerPaginated = res.offset != null && res.limit != null
      const { totalRows, totalState } = resolvePageTotal(res, data.length)
      const isReadOnly = !isEditableSelect(code)
      const tableName = isReadOnly ? undefined : extractEditableSelectTableName(code)
      const resultIdentity = tableName
        ? await loadResultIdentityInfo(dataSourceId, databaseName, schemaName, tableName, cols)
        : undefined
      if (token.cancelled || runTokensByTab.get(tabId) !== token) return
      const subtitle = isServerPaginated
        ? formatTotalLabel({ totalRows, totalState, loadedRows: data.length })
        : res.truncated
          ? `返回 ${rowCount.toLocaleString('zh-CN')} 行，已按服务端上限 ${Number(res.maxRows || rowCount).toLocaleString('zh-CN')} 行截断`
          : `共 ${rowCount.toLocaleString('zh-CN')} 行`
      applyBrowserResult(tabId, {
        breadcrumb: mode === 'current' ? '当前语句结果' : mode === 'selection' ? '选中语句结果' : '查询结果',
        subtitle,
        truncated: Boolean(res.truncated),
        maxRows: res.maxRows,
        kind: 'grid',
        viewType: 'data',
        columns: resultIdentity?.columns || cols,
        primaryKeyColumns: resultIdentity?.primaryKeyColumns,
        columnMeta: resultIdentity?.columnMeta,
        rows: data as any,
        totalRows: isServerPaginated ? totalRows : rowCount,
        totalState: isServerPaginated ? totalState : 'exact',
        countFailed: false,
        serverPaginated: isServerPaginated,
        loadedHighWater: isServerPaginated ? data.length : undefined,
        paginationSql: code,
        queryContext: isServerPaginated ? {
          mode: 'current-page',
          baseSql: code,
          filters: [],
          sorts: [],
          supported: true
        } : undefined,
        tableName,
        readOnly: isReadOnly
      }, undefined, runId)
      // 结果已由 applyBrowserResult 写进归档，这里只补终态；
      // 后台运行时 tab.resultState 还是前台那份，回读会把别人的结果写进本次归档。
      archiveRun({
        status: 'success',
        preservePayload: true,
        elapsedMs,
        rowCount,
        finishedAt
      })
      if (targetIsActive()) resultPage.value = 1
      tabStore.setTabRunning(tabId, false)
      tabStore.setTabLastExecution(tabId, { elapsedMs, rowCount, success: true, finishedAt, sqlPreview: code.slice(0, 200) })
      wb.syncFromTabStore()
      if (targetIsActive()) {
        wb.recordExecution({ elapsedMs, rowCount, success: true, finishedAt, sqlPreview: code.slice(0, 200) })
        wb.setRunningLog(null)
        // 新结果作废旧统计；总数未知且开了自动统计时在后台补一次 COUNT。
        discardCountTotal()
        void startCountTotal()
      }
      ElMessage.success('已执行')
      return
    }

    applyBrowserResult(tabId, {
      breadcrumb: '执行完成',
      subtitle: res.message || '执行成功',
      kind: 'code',
      viewType: 'data',
      columns: [],
      rows: [],
      code: res.message || '执行成功'
    }, undefined, runId)
    tabStore.setTabRunning(tabId, false)
    const rowCount = Number(res.updateCount ?? 0) || 0
    archiveRun({
      status: 'success',
      preservePayload: true,
      elapsedMs,
      rowCount,
      finishedAt
    })
    tabStore.setTabLastExecution(tabId, { elapsedMs, rowCount, success: true, finishedAt, sqlPreview: code.slice(0, 200) })
    wb.syncFromTabStore()
    wb.recordExecution({ elapsedMs, rowCount, success: true, finishedAt, sqlPreview: code.slice(0, 200) })
    wb.setRunningLog(null)
    if (didExecutionChangeMetadata(code, res, dbType)) {
      await refreshTreeAfterMetadataChange(dataSourceId, databaseName, schemaName)
    }
    ElMessage.success('已执行')
  } catch (e: any) {
    // 被更新的执行取代之后，旧执行的报错不该覆盖目标 Tab 的结果。
    if (runTokensByTab.get(tabId) !== token) return
    if (token.timedOut) {
      handleRunTimeout(tabId, code, startedAt, undefined, { runId, executionId: token.executionId })
      return
    }
    if (token.cancelled || isAbortError(e)) {
      // 用户主动停止：旧结果原样留着，只把运行标成已取消
      if (runId) {
        tabStore.finishResultRun(tabId, runId, {
          status: 'cancelled',
          error: '查询已取消',
          elapsedMs: Date.now() - startedAt,
          executionId: token.executionId,
          preservePayload: true
        })
      }
      return
    }
    tabStore.setTabRunning(tabId, false)
    wb.syncFromTabStore()
    const finishedAt = Date.now()
    const elapsedMs = finishedAt - startedAt
    const err = e?.message || '网络/服务错误'
    applyBrowserResult(tabId, {
      breadcrumb: '执行失败',
      subtitle: err,
      kind: 'code',
      viewType: 'data',
      columns: [],
      rows: [],
      code: err
    }, undefined, runId)
    archiveRun({ status: 'error', error: err, elapsedMs, rowCount: 0, finishedAt, preservePayload: true })
    tabStore.setTabLastExecution(tabId, { elapsedMs, rowCount: 0, success: false, finishedAt, error: err, sqlPreview: code.slice(0, 200) })
    wb.syncFromTabStore()
    wb.recordExecution({ elapsedMs, rowCount: 0, success: false, finishedAt, error: err, sqlPreview: code.slice(0, 200) })
    wb.setRunningLog(null)
    ElMessage.error(err)
    triggerAiAutoFix(code, err, { auto: true })
  } finally {
    clearSqlRunTimeout(runTimeout)
    if (runTokensByTab.get(tabId) === token) {
      runTokensByTab.delete(tabId)
      if (targetIsActive()) cancelling.value = false
    }
  }
}

/**
 * 超时收尾。服务端 status=timed_out 和客户端 abort 兜底都走这里，
 * 保证两条路径的 UI 表现一致。
 */
function handleRunTimeout(
  tabId: string,
  code: string,
  startedAt: number,
  serverMessage?: string,
  runCtx?: { runId?: string; executionId?: string }
) {
  const finishedAt = Date.now()
  const elapsedMs = finishedAt - startedAt
  const err = serverMessage || `查询超时（${Number(ui.queryTimeoutSec || 0)} 秒）`
  tabStore.setTabRunning(tabId, false)
  if (runCtx?.runId) {
    // 超时不删旧结果，只把运行标成超时
    tabStore.finishResultRun(tabId, runCtx.runId, {
      status: 'timed_out',
      error: err,
      elapsedMs,
      finishedAt,
      executionId: runCtx.executionId,
      preservePayload: true
    })
  }
  applyBrowserResult(tabId, {
    breadcrumb: '执行失败',
    subtitle: err,
    kind: 'code',
    viewType: 'data',
    columns: [],
    rows: [],
    code: err
  }, undefined, runCtx?.runId)
  tabStore.setTabLastExecution(tabId, { elapsedMs, rowCount: 0, success: false, finishedAt, error: err, sqlPreview: code.slice(0, 200) })
  wb.syncFromTabStore()
  if (tabStore.activeTabId === tabId) {
    wb.recordExecution({ elapsedMs, rowCount: 0, success: false, finishedAt, error: err, sqlPreview: code.slice(0, 200) })
    wb.setRunningLog(null)
  }
  ElMessage.error(err)
}

/**
 * 取消收尾。服务端已经确认语句被 cancel 掉了，把 Tab 从「执行中」放出来。
 *
 * 这里不调 triggerAiAutoFix —— 用户主动停止不是 SQL 写错了。
 */
function finishCancelledRun(
  tabId: string,
  code: string,
  startedAt: number,
  serverMessage?: string,
  runCtx?: { runId?: string; executionId?: string }
) {
  const finishedAt = Date.now()
  const elapsedMs = finishedAt - startedAt
  const err = serverMessage || '查询已取消'
  tabStore.setTabRunning(tabId, false)
  if (runCtx?.runId) {
    // 取消不删旧结果 —— 用户点停止是想中断这次执行，不是想清屏
    tabStore.finishResultRun(tabId, runCtx.runId, {
      status: 'cancelled',
      error: err,
      elapsedMs,
      finishedAt,
      executionId: runCtx.executionId,
      preservePayload: true
    })
  }
  applyBrowserResult(tabId, {
    breadcrumb: '已取消',
    subtitle: err,
    kind: 'code',
    viewType: 'data',
    columns: [],
    rows: [],
    code: err
  }, undefined, runCtx?.runId)
  tabStore.setTabLastExecution(tabId, { elapsedMs, rowCount: 0, success: false, finishedAt, error: err, sqlPreview: code.slice(0, 200) })
  wb.syncFromTabStore()
  if (tabStore.activeTabId === tabId) wb.setRunningLog(null)
}

function formatCurrentSql() {
  if (!sqlEditor) return
  const conn = connections.value.find(c => c.id === selectedConn.value)
  if (isNoSqlDbType(conn?.dbType)) {
    ElMessage.info('当前数据库类型不支持 SQL 格式化')
    return
  }
  const original = sqlEditor.getValue()
  if (!original.trim()) {
    ElMessage.info('编辑器为空，无需格式化')
    return
  }
  const lang = sqlLanguageForDbType(conn?.dbType)
  try {
    const opts: FormatOptionsWithLanguage = {
      language: lang,
      tabWidth: ui.editorTabSize,
      keywordCase: ui.keywordCase === 'preserve' ? undefined : ui.keywordCase,
      linesBetweenQueries: 2
    }
    const formatted = formatSqlText(original, opts)
    // 尽量保持光标在同一行，先简单 setValue
    const pos = sqlEditor.getPosition()
    sqlEditor.setValue(formatted)
    if (pos) sqlEditor.setPosition(pos)
    const tab = tabStore.activeTab
    if (tab) tabStore.updateTabSql(tab.id, formatted)
    ElMessage.success(`格式化完成（${lang}）`)
  } catch (e: unknown) {
    ElMessage.error(`格式化失败：${(e as Error)?.message || e}`)
  }
}

async function saveScript() {
  const tab = tabStore.activeTab
  if (!tab) {
    ElMessage.warning('没有活动的编辑器标签')
    return
  }
  // 同步编辑器内容到 tab
  if (sqlEditor && (tab.mode === 'query' || tab.mode === 'script')) {
    tabStore.updateTabSql(tab.id, sqlEditor.getValue())
  }
  if (tab.localSqlRootPath && tab.localSqlRelativePath) {
    if (!isTabDirty(tab)) {
      ElMessage.info('没有需要保存的更改')
      return
    }
    const result = await writeLocalSqlFile(tab.localSqlRootPath, tab.localSqlRelativePath, tab.sql)
    if (!result.success) {
      ElMessage.error(`${translateOr('workbench.sqlFilesSaveFailed', '保存本地 SQL 文件失败')}：${result.error || ''}`)
      return
    }
    tabStore.markTabSaved(tab.id)
    tabStore.persistToLocalStorage()
    const root = localSqlRoots.value.find(item => item.rootPath === tab.localSqlRootPath)
    if (root) await refreshLocalSqlRoot(root)
    ElMessage.success('已保存')
    return
  }
  if (!tab.connectionId || !tab.database) {
    ElMessage.warning('请先选择连接和数据库')
    return
  }
  if (!tab.sql.trim()) {
    ElMessage.warning('请输入要保存的 SQL')
    return
  }
  if (!isTabDirty(tab)) {
    ElMessage.info('没有需要保存的更改')
    return
  }
  try {
    const savedQueryId = await saveQueryToTree(tab)
    if (savedQueryId == null) {
      ElMessage.error('保存失败：未返回查询 ID')
      return
    }
    tabStore.markTabSaved(tab.id)
    tabStore.persistToLocalStorage()
    ElMessage.success('已保存')
  } catch (e: unknown) {
    ElMessage.error(`保存失败：${(e as Error)?.message || String(e)}`)
  }
}

function openSnippetCreateFromSelection() {
  if (!sqlEditor) return
  const model = sqlEditor.getModel()
  const selection = sqlEditor.getSelection()
  const selectedSql = model && selection && !selection.isEmpty()
    ? model.getValueInRange(selection)
    : ''
  if (!selectedSql.trim()) {
    ElMessage.warning('请先选择要保存的 SQL')
    return
  }
  snippetCreateInitialSql.value = selectedSql
  snippetCreateVisible.value = true
}

function onSnippetInsert(sql: string) {
  if (!sqlEditor) return
  const current = sqlEditor.getValue()
  const nextSql = current ? `${current}\n${sql}` : sql
  sqlEditor.setValue(nextSql)
  const tab = tabStore.activeTab
  if (tab) tabStore.updateTabSql(tab.id, nextSql)
}

/**
 * 停止当前执行。
 *
 * 以前这里只是 abort 一个 HTTP 请求 —— 前端不再等了，但数据库里那条语句还在
 * 全速跑，连接、CPU、锁全都还占着。现在先请求服务端对 JDBC Statement 发
 * cancel，服务端确认之后才 abort HTTP。
 *
 * 服务端回 already_finished 的情况要单独处理：语句其实刚刚跑完了，这时候不能
 * abort，也不能记「已手动中断执行」—— 那份结果是完整可信的，照常展示。
 */
async function stopExecution() {
  const tabId = tabStore.activeTabId
  const token = (tabId && runTokensByTab.get(tabId)) || currentRunToken
  if (!wb.running || !token) {
    ElMessage.info('当前没有正在执行的任务')
    return
  }
  if (cancelling.value) return

  cancelling.value = true
  try {
    const outcome = await cancelRunToken(token, cancelSqlExecution)
    if (outcome.duplicate) return

    if (outcome.alreadyFinished) {
      // 结果马上就到，让 runSql 正常收尾。
      ElMessage.info('查询已执行完成，无需中断')
      return
    }

    wb.setRunningLog(null)
    const finishedAt = Date.now()
    // 服务端没找到这次执行（重启过 / 请求还没到），只能退回到纯前端中断的语义。
    const error = outcome.cancelRequested ? '已中断执行（数据库端已取消）' : '已手动中断执行'
    if (tabId) {
      tabStore.setTabRunning(tabId, false)
      tabStore.setTabLastExecution(tabId, { elapsedMs: 0, rowCount: 0, success: false, finishedAt, error })
    }
    wb.syncFromTabStore()
    wb.recordExecution({ elapsedMs: 0, rowCount: 0, success: false, finishedAt, error })
    if (outcome.status === 'unsupported') {
      ElMessage.warning('当前数据库驱动不支持取消查询，已停止等待结果')
    } else {
      ElMessage.info('已中断当前执行')
    }
  } finally {
    cancelling.value = false
  }
}

function handleEditorTabAdd() {
  const tab = tabStore.createTab({
    connectionId: selectedConn.value,
    database: selectedWorkbenchDb.value
  })
  // Create Monaco model for new tab
  const model = getOrCreateModel(tab.modelUri, tab.sql)
  if (sqlEditor) sqlEditor.setModel(model)
  layoutSqlEditor()
}

/* ── Tab 右键菜单 ── */
const tabCtxMenu = ref({ visible: false, x: 0, y: 0, tabId: '' })
let removeTabContextMenuListener: (() => void) | null = null

function hideTabContextMenu() {
  tabCtxMenu.value.visible = false
  removeTabContextMenuListener?.()
  removeTabContextMenuListener = null
}

function showTabContextMenu(e: MouseEvent, tabId: string) {
  removeTabContextMenuListener?.()
  tabCtxMenu.value = { visible: true, x: e.clientX, y: e.clientY, tabId }
  const hide = () => hideTabContextMenu()
  document.addEventListener('pointerdown', hide, { once: true })
  removeTabContextMenuListener = () => document.removeEventListener('pointerdown', hide)
}

async function renameEditorTab(tabId: string) {
  hideTabContextMenu()
  const tab = tabStore.tabs.find(t => t.id === tabId)
  if (!tab) return

  try {
    const result = await ElMessageBox.prompt('请输入新的标签名称', '重命名标签', {
      inputValue: tab.title,
      inputPlaceholder: '标签名称',
      inputValidator: value => Boolean(value.trim()) || '标签名称不能为空',
      confirmButtonText: '确定',
      cancelButtonText: '取消',
      autofocus: true
    })
    tabStore.renameTab(tabId, result.value)
  } catch {
    // The user cancelled the rename dialog.
  }
}

function closeOtherTabs(keepId: string) {
  const toDispose = tabStore.tabs.filter(t => t.id !== keepId && !t.running && (t.mode === 'query' || t.mode === 'script'))
  toDispose.forEach(t => disposeModel(t.modelUri))
  tabStore.removeOtherTabs(keepId)
  syncEditorToActiveTab()
}

function closeRightTabs(fromId: string) {
  const idx = tabStore.tabs.findIndex(t => t.id === fromId)
  if (idx < 0) return
  const toDispose = tabStore.tabs.filter((t, i) => i > idx && !t.running && (t.mode === 'query' || t.mode === 'script'))
  toDispose.forEach(t => disposeModel(t.modelUri))
  tabStore.removeRightTabs(fromId)
  syncEditorToActiveTab()
}

function closeAllTabs() {
  const toDispose = tabStore.tabs.filter(t => !t.running && (t.mode === 'query' || t.mode === 'script'))
  toDispose.forEach(t => disposeModel(t.modelUri))
  tabStore.removeAllTabs()
  syncEditorToActiveTab()
}

function refreshActiveDataTab() {
  const tab = tabStore.activeTab
  if (!tab || tab.mode !== 'data') return
  const context = getWorkbenchResultContext(resultState.value, {
    dbType: activeConnObj.value?.dbType,
    database: tab.database,
    schema: tab.schemaName
  })
  runSql(buildSelect(tab.title, context.dbType, context.database, context.schema), 'all')
}

function onResultRefresh() {
  const tab = tabStore.activeTab
  if (!tab) return
  if (tab.mode === 'data') {
    refreshActiveDataTab()
  } else if (tab.mode === 'query' || tab.mode === 'script') {
    runFromEditor('all')
  }
}

function syncEditorToActiveTab() {
  const tab = tabStore.activeTab
  if (tab && (tab.mode === 'query' || tab.mode === 'script') && sqlEditor) {
    const model = getOrCreateModel(tab.modelUri, tab.sql)
    sqlEditor.setModel(model)
    if (tab.viewStateJson) {
      try { sqlEditor.restoreViewState(JSON.parse(tab.viewStateJson)) } catch {}
    }
  }
  layoutSqlEditor()
}

async function handleEditorTabRemove(name: string | number) {
  const tabId = String(name)
  const tab = tabStore.tabs.find(t => t.id === tabId)
  if (!tab) return
  const isEditorTab = tab.mode === 'query' || tab.mode === 'script'
  if (isEditorTab && isTabDirty(tab)) {
    try {
      await ElMessageBox.confirm('当前SQL未保存，确定关闭？', '关闭确认', { type: 'warning' })
    } catch { return }
  }
  if (isEditorTab && sqlEditor) {
    const vs = sqlEditor.saveViewState()
    tabStore.saveViewState(tabId, JSON.stringify(vs))
    disposeModel(tab.modelUri)
  }
  tabStore.removeTab(tabId)
  const newTab = tabStore.activeTab
  if (newTab && (newTab.mode === 'query' || newTab.mode === 'script') && sqlEditor) {
    const model = getOrCreateModel(newTab.modelUri, newTab.sql)
    sqlEditor.setModel(model)
    if (newTab.viewStateJson) {
      try { sqlEditor.restoreViewState(JSON.parse(newTab.viewStateJson)) } catch {}
    }
  }
}

function handleEditorTabChange(name: string | number, options?: { touchRecent?: boolean }) {
  const newTabId = String(name)
  const currentTab = tabStore.activeTab
  if (currentTab && (currentTab.mode === 'query' || currentTab.mode === 'script') && sqlEditor) {
    const vs = sqlEditor.saveViewState()
    tabStore.saveViewState(currentTab.id, JSON.stringify(vs))
  }
  tabStore.switchTab(newTabId, options)
  const newTab = tabStore.activeTab
  if (newTab && (newTab.mode === 'query' || newTab.mode === 'script') && sqlEditor) {
    const model = getOrCreateModel(newTab.modelUri, newTab.sql)
    sqlEditor.setModel(model)
    if (newTab.viewStateJson) {
      try { sqlEditor.restoreViewState(JSON.parse(newTab.viewStateJson)) } catch {}
    }
  }
  // Sync workbench store
  wb.syncFromTabStore()
  // Sync active connection to match the new tab's context
  syncActiveConnection()
}

let recentSwitchSnapshot: string[] | null = null
let recentSwitchIndex = 0
let recentSwitchFinalId: string | null = null

function switchRecentTab(event: KeyboardEvent) {
  if (!recentSwitchSnapshot) {
    const validIds = new Set(tabStore.tabs.map(tab => tab.id))
    const activeId = tabStore.activeTabId
    const ordered = [activeId, ...tabStore.recentTabIds, ...tabStore.tabs.map(tab => tab.id)]
      .filter((id): id is string => !!id && validIds.has(id))
    recentSwitchSnapshot = [...new Set(ordered)]
    recentSwitchIndex = Math.max(0, recentSwitchSnapshot.indexOf(activeId || ''))
  }
  if (recentSwitchSnapshot.length < 2) return
  const delta = event.shiftKey ? -1 : 1
  recentSwitchIndex = (recentSwitchIndex + delta + recentSwitchSnapshot.length) % recentSwitchSnapshot.length
  recentSwitchFinalId = recentSwitchSnapshot[recentSwitchIndex]
  handleEditorTabChange(recentSwitchFinalId, { touchRecent: false })
}

function commitRecentTabSwitch() {
  if (!recentSwitchSnapshot) return
  tabStore.commitRecentTab(recentSwitchFinalId || tabStore.activeTabId)
  recentSwitchSnapshot = null
  recentSwitchIndex = 0
  recentSwitchFinalId = null
}

const { register: registerGlobalShortcut } = useGlobalShortcut()
registerGlobalShortcut('workbench.switchRecentTab', switchRecentTab, {
  allowInMonaco: true,
  allowShiftVariant: true,
  onModifierRelease: commitRecentTabSwitch
})

function inferEnvironment(conn: WorkbenchConn): 'TEST' | 'SIT' | 'DEV' | 'UAT' | 'STAGING' | 'PROD' {
  return resolveEnvironment(conn.environment, conn.name)
}

function toActiveConnection(c: WorkbenchConn) {
  return {
    id: c.id,
    name: c.name,
    dbType: c.dbType,
    host: c.host,
    // 连接状态在调用时实时读取（事件处理器内求值，不进入树数据的响应式依赖）；
    // connections computed 已不再携带 status —— 那会让 navTreeData 随状态流转重建
    status: dsStore.getConnectionState(c.id).status,
    environment: inferEnvironment(c)
  }
}

function syncActiveConnection() {
  const tab = tabStore.activeTab
  if (!tab || (tab.mode !== 'query' && tab.mode !== 'script') || !tab.connectionId) {
    wb.syncExecutionContext(null)
    return
  }
  const c = connections.value.find(x => x.id === tab.connectionId)
  if (!c) {
    wb.syncExecutionContext(null, tab.database || '', tab.schemaName)
    return
  }
  wb.syncExecutionContext(toActiveConnection(c), tab.database || '', tab.schemaName)
}

function nodeContextNames(node: NavNode) {
  const isSchemaNode = node.nodeKind === 'schema'
  const database = isSchemaNode
    ? (node.dbName || node.parentDbName || '')
    : (node.dbName || node.parentDbName || '')
  const schemaName = isSchemaNode
    ? (node.schemaName || node.name)
    : node.schemaName
  return { database, schemaName }
}

function treeNodeTooltip(node: NavNode): string {
  const path = [node.connId ? connections.value.find(c => c.id === node.connId)?.name : '', node.dbName, node.schemaName]
    .filter(Boolean)
    .join(' · ')
  return path ? `${node.name} · ${path}` : node.name
}
function setBrowserContextFromNode(node: NavNode) {
  if (!node.connId) return
  const c = connections.value.find(x => x.id === node.connId)
  if (!c) return
  const { database, schemaName } = nodeContextNames(node)
  wb.setBrowserContext({
    connectionId: c.id,
    connectionName: c.name,
    dbType: c.dbType,
    host: c.host,
    // 调用时实时读取连接状态（事件处理器内求值），connections computed 不再携带 status
    status: dsStore.getConnectionState(c.id).status,
    environment: inferEnvironment(c),
    database,
    schemaName,
    objectName: node.tableKey || node.name,
    objectKind: node.objectKind || node.nodeKind,
    source: 'tree'
  })
}

function setExecutionContext(connectionId: number | null | undefined, database = '', schemaName?: string): boolean {
  const tab = tabStore.activeTab
  if (!tab || (tab.mode !== 'query' && tab.mode !== 'script')) return false
  const connId = connectionId ?? tab.connectionId
  const c = connections.value.find(x => x.id === connId)
  return wb.activateExecutionContext(tabStore, c ? toActiveConnection(c) : null, database, schemaName)
}

function isSqlContextNode(node: NavNode): boolean {
  const tab = tabStore.activeTab
  if (!tab?.connectionId || node.connId !== tab.connectionId) return false
  const { database, schemaName } = nodeContextNames(node)
  if (!tab.database) return node.nodeKind === 'conn'
  if (node.nodeKind === 'database') return database === tab.database && !tab.schemaName
  if (node.nodeKind === 'schema') return database === tab.database && (schemaName || '') === (tab.schemaName || '')
  return false
}

watch(
  [selectedConn, selectedWorkbenchDb],
  () => {
    syncActiveConnection()
  },
  { immediate: true }
)

function onBeforeUnloadGuard(e: BeforeUnloadEvent) {
  // Electron 中 beforeunload 阻止关闭但不显示确认对话框，会导致窗口无法关闭；
  // Electron 的关闭确认由主进程通过 IPC 处理，浏览器环境仍保留默认行为。
  if (hasDirtyTabs.value && !(window as any).electronAPI) {
    e.preventDefault()
    e.returnValue = ''
  }
}

let routeSyncAlive = false
let routeSyncReady = false
let routeSyncToken = 0

function parseRouteConnectionId(raw: unknown): number | null {
  const value = Array.isArray(raw) ? raw[0] : raw
  const id = Number(value)
  return Number.isInteger(id) && id > 0 ? id : null
}

async function applyRouteConnectionId(raw: unknown) {
  const token = ++routeSyncToken
  const connId = parseRouteConnectionId(raw)
  if (!connId) return
  if (!dsStore.dataSourceList.length) {
    try {
      await dsStore.fetchDataSources()
    } catch {
      return
    }
  }
  if (!routeSyncAlive || token !== routeSyncToken) return
  if (!connections.value.some(connection => connection.id === connId)) return

  const targetTab = tabStore.tabs.find(tab =>
    (tab.mode === 'query' || tab.mode === 'script') && tab.connectionId === connId
  )
  if (targetTab) {
    if (tabStore.activeTabId !== targetTab.id) tabStore.switchTab(targetTab.id)
  } else {
    tabStore.createTab({ connectionId: connId, database: '', mode: 'query' })
  }
  wb.syncFromTabStore()
  syncActiveConnection()
  syncEditorToActiveTab()
}

watch(
  () => route.query.connectionId,
  raw => {
    if (routeSyncAlive && routeSyncReady) void applyRouteConnectionId(raw)
  }
)

onMounted(() => {
  routeSyncAlive = true
  fetchSavedQueries()
  restoreLocalSqlDirectories()
  loadInstalledContextTools(true)
  dsStore.fetchDataSources().then(() => {
    routeSyncReady = true
    void applyRouteConnectionId(route.query.connectionId)
  }).catch(() => {})
  nextTick(() => {
    initSqlEditor()
    layoutSqlEditor()
    const pending = sessionStorage.getItem('workbench.pendingSql')
    if (pending && sqlEditor) {
      const pendingConnId = sessionStorage.getItem('workbench.pendingConnectionId')
      const pendingDb = sessionStorage.getItem('workbench.pendingDatabase')
      const pendingSchema = sessionStorage.getItem('workbench.pendingSchemaName')
      handleEditorTabAdd()
      nextTick(() => {
        sqlEditor?.setValue(pending)
        const t = tabStore.activeTab
        if (t) {
          tabStore.updateTabSql(t.id, pending)
          tabStore.markTabSaved(t.id)
          if (pendingConnId) {
            t.connectionId = Number(pendingConnId)
            selectedConn.value = Number(pendingConnId)
          }
          if (pendingDb) {
            t.database = pendingDb
            selectedWorkbenchDb.value = pendingDb
          }
          t.schemaName = pendingSchema || undefined
          wb.syncFromTabStore()
          syncActiveConnection()
        }
        sessionStorage.removeItem('workbench.pendingSql')
        sessionStorage.removeItem('workbench.pendingConnectionId')
        sessionStorage.removeItem('workbench.pendingDatabase')
        sessionStorage.removeItem('workbench.pendingSchemaName')
      })
    }
  })
  setupElectronCloseConfirm()
  window.addEventListener('beforeunload', onBeforeUnloadGuard)
})

function setupElectronCloseConfirm() {
  const electronApi = (window as any).electronAPI
  if (!electronApi?.onQueryCanClose || !electronApi?.replyCanClose) return

  let isCloseConfirmOpen = false
  electronApi.onQueryCanClose(async () => {
    if (isCloseConfirmOpen) return
    isCloseConfirmOpen = true
    try {
      if (hasDirtyTabs.value) {
        await ElMessageBox.confirm(
          '有未保存的 SQL 更改，关闭窗口后将丢失，是否继续关闭？',
          '关闭确认',
          { confirmButtonText: '关闭', cancelButtonText: '取消', type: 'warning' }
        )
      }
      electronApi.replyCanClose(true)
    } catch {
      electronApi.replyCanClose(false)
    } finally {
      isCloseConfirmOpen = false
    }
  })
}

onBeforeUnmount(() => {
  routeSyncAlive = false
  routeSyncReady = false
  routeSyncToken += 1
  metadataWatchToken += 1
  schemaHintWatchToken += 1
  aiWorkbenchMounted = false
  aiGenerationToken += 1
  agentMsgRef.value = null
  agentResponseContext = null
  agentResponseIntent = 'answer'
  pendingAiClarificationReplay = null
  // 卸载必须断 AI 链路：agent run 走后端 cancel（只 abort 本地连接后端会继续跑），
  // 旧链路 generate/explain 流直接 abort，否则离开工作台后端仍消耗 provider 配额
  if (agentRun.isRunning.value) void agentRun.cancelRun()
  currentAiStreamCtrl?.abort()
  currentAiStreamCtrl = null
  stopResizing?.()
  disposeSqlEditor()
  disposeAllModels()
  closeCtxMenu()
  window.removeEventListener('beforeunload', onBeforeUnloadGuard)
})

// accentColor 一并监听：光标 / 选区 / 当前行号取的是 --accent，
// 换强调色要重新 defineTheme 再 setTheme。微任务延后是为了等 documentElement 上的
// data-theme / data-accent 写完再读 --accent
watch(
  () => [ui.theme, ui.accentColor],
  () => {
    void Promise.resolve().then(() => {
      registerSqlEditorThemes(undefined)
      monaco.editor.setTheme(monacoTheme())
    })
  }
)

watch(
  () => ui.fontSize,
  v => {
    sqlEditor?.updateOptions({ fontSize: v })
  }
)

watch(
  () => ui.editorTabSize,
  v => {
    sqlEditor?.updateOptions({ tabSize: v })
  }
)

watch(activeResultTab, () => layoutSqlEditor())
</script>

<style scoped>
.page {
  height: 100%;
  display: flex;
  flex-direction: column;
  gap: 2px;
  color: var(--text-primary);
  overflow: hidden;
}

/* 顶栏与侧栏：普通输入框统一暗色底 */
.wb-input :deep(.el-input__wrapper) {
  background-color: var(--bg-elevated) !important;
  box-shadow: 0 0 0 1px var(--border-color) inset !important;
}
.wb-input :deep(.el-input__inner) {
  color: var(--text-primary);
}
.wb-input :deep(.el-input__inner::placeholder) {
  color: var(--text-muted);
}
.wb-input :deep(.el-input__prefix),
.wb-input :deep(.el-input__suffix) {
  color: var(--text-secondary);
}
.wb-input :deep(.el-input__wrapper.is-focus) {
  box-shadow: 0 0 0 1px var(--accent) inset !important;
}

/* AI 多行输入 */
.ai-prompt :deep(.el-textarea__inner) {
  background-color: var(--bg-elevated) !important;
  color: var(--text-primary) !important;
  border: 1px solid var(--border-color) !important;
  border-radius: 10px;
  box-shadow: none !important;
}
.ai-prompt :deep(.el-textarea__inner:hover) {
  border-color: color-mix(in srgb, var(--accent) 40%, var(--border-color)) !important;
}
.ai-prompt :deep(.el-textarea__inner:focus) {
  border-color: var(--accent) !important;
}
.ai-prompt :deep(.el-textarea__inner::placeholder) {
  color: var(--text-muted);
}

.ai-tip-alert :deep(.el-alert) {
  background: color-mix(in srgb, var(--accent) 10%, var(--bg-elevated)) !important;
  border: 1px solid color-mix(in srgb, var(--accent) 22%, var(--border-color)) !important;
}
.ai-tip-alert :deep(.el-alert__title),
.ai-tip-alert :deep(.el-alert__description) {
  color: var(--text-secondary);
}
.ai-tip-alert :deep(.el-alert__icon) {
  color: var(--accent);
}
.editor-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  margin-bottom: 4px;
}
.editor-head .title {
  margin-bottom: 0;
}
.editor-actions.sql-toolbar {
  display: flex;
  width: 100%;
  min-width: 0;
  flex-wrap: nowrap;
  align-items: center;
  gap: 6px;
  padding: 5px 10px;
  border: 1px solid var(--border-color);
  border-radius: 6px;
  background: color-mix(in srgb, var(--bg-panel) 92%, var(--bg-elevated));
  overflow: hidden;
}
.sql-toolbar-script {
  justify-content: space-between;
}
.sql-tool-spacer {
  flex: 1 1 12px;
  min-width: 8px;
}
.sql-tool-group {
  display: inline-flex;
  align-items: center;
  gap: 2px;
  min-width: 0;
  flex: 0 0 auto;
}
.sql-tool-group + .sql-tool-group {
  border-left: 1px solid color-mix(in srgb, var(--border-color) 75%, transparent);
  padding-left: 10px;
  margin-left: 6px;
}
.sql-tool-conn {
  gap: 0;
  flex: 1 1 300px;
  min-width: 220px;
  /* PG / SQLServer / Oracle 会多出一个 schema 下拉，需要留出第三级的宽度 */
  max-width: 460px;
  border: 1px solid var(--border-color);
  border-radius: 6px;
  background: var(--bg-elevated);
  overflow: hidden;
}
.sql-tool-conn .sql-mini-select {
  flex: 1 1 0;
  min-width: 0;
}
.sql-tool-conn .sql-mini-select + .sql-mini-select {
  border-left: 1px solid color-mix(in srgb, var(--border-color) 75%, transparent);
}
/* 胶囊内的下拉去掉自身边框，融为一个整体 */
.sql-tool-conn .sql-mini-select :deep(.el-select__wrapper) {
  min-height: 26px;
  box-shadow: none !important;
  border-radius: 0;
  background: transparent;
}
.sql-tool-conn .sql-mini-select:hover :deep(.el-select__wrapper) {
  background: color-mix(in srgb, var(--bg-hover) 60%, transparent);
}
.sql-conn-select { width: 170px; }
.sql-db-select { width: 130px; }
.sql-schema-select { width: 120px; }
.sql-tool-exec {
  gap: 6px;
}
.sql-tool-ai {
  gap: 8px;
  flex: 0 0 auto;
  margin-left: auto;
}
.sql-tool-ai .ai-btn-primary,
.sql-tool-ai .ai-btn-secondary,
.sql-tool-ai .ai-btn-ghost {
  height: 28px;
  min-height: 28px;
  min-width: max-content;
  font-size: 12px;
}
.sql-ai-more {
  font-family: inherit;
}
.sql-ai-more .el-icon {
  color: currentColor;
}
/* 带文字的操作按钮 */
.sql-action-btn {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  height: 28px;
  padding: 0 10px;
  font-size: 12px;
  font-weight: 500;
  border-radius: 6px;
  border: 1px solid var(--border-color);
  background: var(--bg-elevated);
  color: var(--text-primary);
  cursor: pointer;
  white-space: nowrap;
}
.sql-tool-exec .sql-ico-run-all {
  order: 1;
  border-radius: 6px 0 0 6px;
}
.sql-tool-exec .sql-ico-run {
  order: 2;
  margin-left: -1px;
  border-radius: 0;
}
.sql-tool-exec .sql-action-stop {
  order: 3;
  margin-left: 4px;
}
/* 分段按钮 hover 时抬升，保证边框完整可见 */
.sql-tool-exec .sql-action-btn:hover {
  position: relative;
  z-index: 1;
}
.sql-action-btn:hover {
  border-color: color-mix(in srgb, var(--accent) 50%, var(--border-color));
  background: color-mix(in srgb, var(--bg-hover) 60%, var(--bg-elevated));
}
.sql-action-btn.sql-ico-run-all {
  border-color: color-mix(in srgb, var(--success) 64%, var(--border-color));
  background: linear-gradient(
    135deg,
    color-mix(in srgb, var(--success) 86%, var(--bg-elevated)) 0%,
    color-mix(in srgb, var(--success) 76%, var(--accent-strong)) 100%
  );
  box-shadow: 0 1px 3px color-mix(in srgb, var(--success) 24%, transparent);
  color: #fff;
}
.sql-action-btn.sql-ico-run-all :deep(.d-icon svg path),
.sql-action-btn.sql-ico-run-all :deep(.d-icon svg rect) {
  fill: currentColor;
}
.sql-action-btn.sql-ico-run-all :deep(.d-icon) {
  color: #fff;
  filter: drop-shadow(0 1px 1px rgba(0, 0, 0, 0.16));
}
.sql-action-btn.sql-ico-run-all:hover {
  border-color: color-mix(in srgb, var(--success) 76%, var(--border-color));
  filter: brightness(1.05);
  box-shadow: 0 2px 6px color-mix(in srgb, var(--success) 28%, transparent);
}
.sql-action-btn.sql-ico-run {
  border-color: color-mix(in srgb, var(--accent) 34%, var(--border-color));
  background: color-mix(in srgb, var(--accent) 7%, var(--bg-elevated));
  box-shadow: none;
  color: color-mix(in srgb, var(--accent) 78%, var(--text-primary));
}
.sql-action-btn.sql-ico-run:hover {
  border-color: color-mix(in srgb, var(--accent) 48%, var(--border-color));
  background: color-mix(in srgb, var(--accent) 12%, var(--bg-elevated));
  box-shadow: 0 4px 12px color-mix(in srgb, var(--accent) 10%, transparent);
  color: color-mix(in srgb, var(--accent) 86%, var(--text-primary));
}
.sql-action-btn.sql-action-stop {
  border-color: color-mix(in srgb, var(--danger) 24%, var(--border-color));
  background: color-mix(in srgb, var(--danger) 5%, var(--bg-elevated));
  color: color-mix(in srgb, var(--danger) 82%, var(--text-secondary));
}
.sql-action-btn.sql-action-stop:hover {
  border-color: color-mix(in srgb, var(--danger) 42%, var(--border-color));
  background: color-mix(in srgb, var(--danger) 10%, var(--bg-elevated));
  color: var(--danger);
}
.sql-action-btn.is-disabled, .sql-action-btn[disabled] {
  opacity: 0.45;
  cursor: not-allowed;
  filter: none;
  box-shadow: none;
}
/* 亮色主题：执行区按钮在浅底上过淡（底色/边框只混了 5%~34% 颜色），单独加强 */
html[data-theme='light'] .sql-action-btn.sql-ico-run-all {
  background: linear-gradient(
    135deg,
    color-mix(in srgb, var(--success) 88%, #166534) 0%,
    color-mix(in srgb, var(--success) 72%, #14532d) 100%
  );
}
html[data-theme='light'] .sql-action-btn.sql-ico-run {
  border-color: color-mix(in srgb, var(--accent) 55%, var(--border-color));
  background: color-mix(in srgb, var(--accent) 14%, var(--bg-elevated));
}
html[data-theme='light'] .sql-action-btn.sql-ico-run:hover {
  border-color: color-mix(in srgb, var(--accent) 65%, var(--border-color));
  background: color-mix(in srgb, var(--accent) 20%, var(--bg-elevated));
}
html[data-theme='light'] .sql-action-btn.sql-action-stop {
  border-color: color-mix(in srgb, var(--danger) 45%, var(--border-color));
  background: color-mix(in srgb, var(--danger) 10%, var(--bg-elevated));
}
html[data-theme='light'] .sql-action-btn.sql-action-stop:hover {
  border-color: color-mix(in srgb, var(--danger) 60%, var(--border-color));
  background: color-mix(in srgb, var(--danger) 16%, var(--bg-elevated));
}
.sql-toolbar-script .sql-tool-exec {
  margin-left: auto;
  border-left: 1px solid color-mix(in srgb, var(--border-color) 75%, transparent);
  padding-left: 6px;
}
@media (max-width: 1180px) {
  .editor-actions.sql-toolbar {
    gap: 4px;
  }
  .sql-tool-group {
    gap: 1px;
  }
  .sql-tool-group + .sql-tool-group {
    padding-left: 4px;
    margin-left: 0;
  }
  .sql-tool-exec {
    gap: 4px;
    padding-inline: 2px;
  }
  .sql-tool-ai {
    gap: 5px;
  }
  .sql-tool-conn {
    flex-basis: 240px;
    min-width: 190px;
  }
  .sql-conn-select {
    width: 135px;
  }
  .sql-db-select {
    width: 105px;
  }
  .sql-schema-select {
    width: 95px;
  }
  .sql-action-btn {
    padding: 0 8px;
  }
  .sql-tool-ai .sql-action-ai-design span,
  .sql-ai-more > span {
    display: none;
  }
  .sql-tool-ai .sql-action-ai-design,
  .sql-ai-more {
    width: 32px;
    min-width: 32px;
    padding: 0;
    justify-content: center;
  }
}
@media (max-width: 860px) {
  .sql-tool-conn {
    flex-basis: 180px;
    min-width: 150px;
  }
  .sql-db-select,
  .sql-schema-select {
    display: none;
  }
  .sql-action-btn {
    width: 32px;
    min-width: 32px;
    padding: 0;
    justify-content: center;
  }
  .sql-action-btn span,
  .sql-tool-ai .sql-action-ai span {
    display: none;
  }
  .sql-tool-ai .ai-btn-primary,
  .sql-tool-ai .ai-btn-secondary,
  .sql-tool-ai .ai-btn-ghost {
    width: 32px;
    min-width: 32px;
    padding: 0;
    justify-content: center;
  }
}
.sql-ico-btn {
  --el-button-text-color: var(--text-secondary);
  --el-button-hover-text-color: var(--accent);
  width: 28px;
  height: 28px;
  min-height: 28px;
  padding: 0;
  margin: 0;
  border-radius: 6px;
  border: 1px solid transparent;
  background: transparent;
}
.sql-ico-btn:hover {
  border-color: color-mix(in srgb, var(--border-color) 70%, transparent);
  background: color-mix(in srgb, var(--bg-hover) 40%, transparent);
}
.sql-ico-btn :deep(.el-icon) {
  font-size: 12px;
  color: color-mix(in srgb, var(--text-secondary) 92%, transparent);
}
.sql-ico-btn:hover :deep(.el-icon) {
  color: color-mix(in srgb, var(--accent) 88%, var(--text-primary));
}
@media (max-width: 1180px) {
  .sql-ico-btn {
    width: 24px;
    height: 24px;
    min-height: 24px;
  }
}
.sql-ico-run {
  border-color: color-mix(in srgb, var(--accent) 45%, var(--border-color));
  background: var(--accent-gradient);
  box-shadow: var(--shadow-accent);
}
.sql-ico-run :deep(.el-icon) {
  color: #fff;
}
.sql-ico-run:hover {
  filter: brightness(1.12);
  box-shadow: var(--accent-glow);
}
.sql-ico-stop.is-idle :deep(.el-icon) {
  opacity: 0.45;
}
.sql-link-btn {
  --el-button-text-color: var(--text-secondary);
  --el-button-hover-text-color: var(--accent);
  width: 24px;
  height: 24px;
  min-height: 24px;
  padding: 0;
  border-radius: 6px;
  border: 1px solid color-mix(in srgb, var(--border-color) 80%, transparent);
  background: color-mix(in srgb, var(--bg-elevated) 84%, transparent);
}
.sql-link-btn :deep(.el-icon) {
  font-size: 13px;
  color: color-mix(in srgb, var(--text-secondary) 90%, transparent);
}
.sql-link-btn:hover :deep(.el-icon),
.sql-link-btn.run-btn :deep(.el-icon) {
  color: color-mix(in srgb, var(--accent) 84%, var(--text-primary));
}
.sql-link-btn.run-btn {
  border-color: color-mix(in srgb, var(--accent) 55%, var(--border-color));
  background: color-mix(in srgb, var(--accent) 20%, var(--bg-elevated));
}
.sql-mini-select :deep(.el-select__wrapper) {
  min-height: 28px;
  padding: 0 8px;
  font-size: 12px;
  box-shadow: 0 0 0 1px var(--border-color) inset !important;
}
.editor.card {
  display: flex;
  flex-direction: column;
  min-height: 0;
  height: 100%;
  overflow: hidden;
}
.sql-editor-body {
  flex: 1;
  min-height: 0;
  display: flex;
  flex-direction: column;
  overflow: hidden;
  position: relative;
  /* 提升编辑器区域层级，避免 AI 生成/设计表弹窗被下方结果面板覆盖 */
  z-index: 100;
}
.sql-editor-body > .sql-monaco-shell {
  flex: 1;
  min-height: 0;
  position: relative;
  display: flex;
}
/* Tab 右键菜单 */
.tab-context-menu {
  position: fixed;
  z-index: 9999;
  background: var(--bg-elevated);
  border: 1px solid var(--border-color);
  border-radius: 6px;
  padding: 4px 0;
  min-width: 140px;
  box-shadow: 0 4px 12px rgba(0,0,0,.18);
}
.tab-ctx-item {
  padding: 6px 16px;
  font-size: 12px;
  color: var(--text-primary);
  cursor: pointer;
  white-space: nowrap;
}
.tab-ctx-item:hover { background: var(--bg-hover); }
.tab-ctx-danger { color: var(--danger); }
.tab-ctx-divider { height: 1px; margin: 4px 8px; background: var(--border-color); }
.wb-tab-bar {
  margin: 2px 0 4px;
  overflow: hidden;
  min-width: 0;
  display: flex;
  align-items: flex-start;
  gap: 6px;
}
.wb-tabs-strip {
  flex: 1;
  min-width: 0;
  /* card 型 header 默认取 40px 的 --el-tabs-header-height，这里收敛到与标签同高 */
  --el-tabs-header-height: 26px;
}
.wb-tab-bar :deep(.el-tabs__header) {
  margin: 0;
  height: 26px;
}
.wb-tab-bar :deep(.el-tabs__nav-wrap) {
  overflow: hidden;
}
.wb-tab-bar :deep(.el-tabs__nav-prev),
.wb-tab-bar :deep(.el-tabs__nav-next) {
  font-size: 12px;
  line-height: 26px;
  width: 20px;
  text-align: center;
  color: var(--text-secondary);
  background: var(--bg-elevated);
}
.wb-tab-bar :deep(.el-tabs__nav-prev:hover),
.wb-tab-bar :deep(.el-tabs__nav-next:hover) {
  color: var(--accent);
}
.wb-tab-bar :deep(.el-tabs__item) {
  height: 26px;
  line-height: 26px;
  font-size: 11px;
  padding: 0 8px;
  color: var(--text-secondary);
}
.wb-tab-bar :deep(.el-tabs__item:hover) {
  color: var(--text-primary);
}
.wb-tab-bar :deep(.el-tabs__item.is-active) {
  color: var(--accent);
  font-weight: 600;
}
.editor-tab-label {
  display: inline-flex;
  align-items: center;
  gap: 3px;
  max-width: 180px;
}
.editor-tab-label .tab-dirty-dot {
  color: var(--warning);
  font-size: 10px;
  line-height: 1;
  flex-shrink: 0;
  margin-top: -1px;
}
.editor-tab-label .tab-mode-icon {
  flex-shrink: 0;
  filter: saturate(2) brightness(1.1);
}
.editor-tab-label .tab-mode-label {
  flex-shrink: 0;
  font-size: 11px;
  line-height: 1;
  padding: 2px 4px;
  border-radius: 3px;
  color: var(--el-text-color-secondary);
  background: var(--el-fill-color-light);
  letter-spacing: 0.5px;
}
.editor-tab-label .tab-title-text {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
/* 非激活态 tab 图标稍微收一点，激活态全彩 */
.wb-tab-bar :deep(.el-tabs__item:not(.is-active)) .editor-tab-label .tab-mode-icon {
  filter: saturate(1.8) brightness(1.05);
}
.wb-tab-bar :deep(.el-tabs__item.is-active) .editor-tab-label .tab-mode-icon {
  filter: saturate(2.2) brightness(1.15);
}
/* 各模式激活态给 tab 加彩色底边 */
.wb-tab-bar :deep(.el-tabs__item.is-active) .editor-tab-label.tab-mode-query,
.wb-tab-bar :deep(.el-tabs__item.is-active) .editor-tab-label.tab-mode-script {
  border-bottom: 2px solid var(--accent);
}
.wb-tab-bar :deep(.el-tabs__item.is-active) .editor-tab-label.tab-mode-data {
  border-bottom: 2px solid var(--success);
}
.wb-tab-bar :deep(.el-tabs__item.is-active) .editor-tab-label.tab-mode-meta {
  border-bottom: 2px solid var(--accent-secondary);
}
.wb-tab-bar :deep(.el-tabs__item.is-active) .editor-tab-label.tab-mode-ddl {
  border-bottom: 2px solid var(--warning);
}
.wb-tab-bar :deep(.el-tabs__item.is-active) .editor-tab-label.tab-mode-designer {
  border-bottom: 2px solid var(--danger);
}
.wb-tab-bar :deep(.el-tabs__item.is-active) .editor-tab-label.tab-mode-redis {
  border-bottom: 2px solid var(--danger);
}
/* 模式标签按类型着色 */
.editor-tab-label.tab-mode-query .tab-mode-label,
.editor-tab-label.tab-mode-script .tab-mode-label { color: var(--accent); }
.editor-tab-label.tab-mode-data .tab-mode-label { color: var(--success); }
.editor-tab-label.tab-mode-meta .tab-mode-label { color: var(--accent-secondary); }
.editor-tab-label.tab-mode-ddl .tab-mode-label { color: var(--warning); }
.editor-tab-label.tab-mode-designer .tab-mode-label { color: var(--danger); }
.editor-tab-label.tab-mode-redis .tab-mode-label { color: var(--danger); }
.editor-tab-label.is-dirty {
  font-style: italic;
}
.wb-tab-bar :deep(.el-tabs__new-tab) {
  width: 26px;
  height: 26px;
  margin: 0 0 0 10px;
  line-height: 26px;
  border-color: var(--border-color);
  color: var(--accent);
  background: var(--bg-elevated);
}
.wb-tab-bar :deep(.el-tabs__new-tab:hover) {
  color: var(--accent);
  border-color: color-mix(in srgb, var(--accent) 44%, var(--border-color));
}
.sql-monaco-host {
  flex: 1;
  min-height: 72px;
  border: 1px solid var(--border-color);
  border-radius: 10px;
  overflow: hidden;
  background: var(--bg-elevated);
}
.sql-editor-empty-hint {
  position: absolute;
  top: 9px;
  left: 68px;
  z-index: 30;
  display: inline-flex;
  align-items: center;
  gap: 4px;
  white-space: nowrap;
  pointer-events: none;
  color: color-mix(in srgb, var(--text-secondary) 70%, transparent);
  font-size: var(--editor-font-size, 13px);
  line-height: 20px;
  letter-spacing: 0;
}
.sql-editor-empty-hint-key {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  box-sizing: border-box;
  min-width: 18px;
  height: 18px;
  margin: 0 2px;
  padding: 0 5px;
  border: 1px solid color-mix(in srgb, var(--accent) 20%, var(--border-color));
  border-radius: 4px;
  background: color-mix(in srgb, var(--accent) 10%, var(--bg-panel));
  color: color-mix(in srgb, var(--text-primary) 82%, var(--accent));
  font-family: inherit;
  font-size: 12px;
  font-weight: 500;
  line-height: 16px;
}
.sql-monaco-host :deep(.ai-mini-toolbar-host) {
  z-index: 80;
  pointer-events: auto;
  padding-top: 4px;
}
.selector {
  width: 250px;
}
.search {
  width: 220px;
}
.body {
  flex: 1;
  min-height: 0;
  display: grid;
  gap: 2px;
  grid-template-columns: var(--left-pane-width, 208px) 6px 1fr var(--ai-shell-width, 22px);
  grid-template-rows: 100%;
  overflow: hidden;
}
.workbench-right-panel {
  grid-column: 4;
  grid-row: 1;
  min-width: 0;
  min-height: 0;
}

.left-panel {
  display: flex;
  flex-direction: column;
  gap: 4px;
  min-height: 0;
  padding: 6px;
  background: var(--bg-panel);
}
.nav-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}
.nav-head-actions {
  display: inline-flex;
  align-items: center;
  gap: 6px;
}
/* el-dropdown 会额外包一层 span，需要它参与 flex 间距而不是塞满 */
.nav-head-actions :deep(.el-dropdown) {
  display: inline-flex;
  align-items: center;
  line-height: 1;
}
.nav-head-actions :deep(.el-button) {
  width: 22px;
  height: 22px;
  min-height: 22px;
  padding: 0 !important;
  margin-left: 0 !important;
}
.nav-import-icon {
  margin-right: 6px;
}
.nav-head-actions :deep(.el-button .el-icon) {
  font-size: 11px;
}
.nav-head-actions :deep(.nav-connection-action) {
  --nav-action-color: var(--text-secondary);
  --nav-action-hover-color: var(--accent);
  border-color: transparent;
  background: transparent;
  color: var(--nav-action-color);
}
.nav-head-actions :deep(.nav-create-connection) {
  --nav-action-color: #4f9b73;
  --nav-action-hover-color: #3f9568;
}
.nav-head-actions :deep(.nav-import-connection) {
  --nav-action-color: #7184b8;
  --nav-action-hover-color: #6177ad;
}
.nav-head-actions :deep(.nav-refresh-connection) {
  --nav-action-color: var(--text-muted);
  --nav-action-hover-color: var(--text-secondary);
}
.nav-head-actions :deep(.nav-connection-action .el-icon) {
  font-size: 14px;
  stroke-width: 2.2;
}
.nav-head-actions :deep(.nav-connection-action:hover),
.nav-head-actions :deep(.nav-connection-action:focus-visible) {
  border-color: color-mix(in srgb, var(--nav-action-hover-color) 28%, transparent);
  background: color-mix(in srgb, var(--nav-action-hover-color) 10%, transparent);
  color: var(--nav-action-hover-color);
}
.nav-title {
  font-weight: 700;
  font-size: 11px;
  letter-spacing: 0.04em;
  color: var(--text-primary);
}
.tree-search {
  width: 100%;
}
.tree-scroll {
  flex: 1;
  min-height: 0;
}
.tree-loading {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
  padding: 24px 0;
  font-size: 12px;
  color: var(--text-muted);
}
.resource-tree {
  background: transparent;
  --el-tree-node-hover-bg-color: var(--bg-hover);
  --el-tree-text-color: var(--text-primary);
}
.metadata-search-results { overflow-y: auto; min-height: 0; padding: 8px; }
.metadata-search-result { display: flex; flex-direction: column; width: 100%; text-align: left; padding: 8px; border: 0; border-radius: 4px; background: transparent; color: var(--text-primary); cursor: pointer; overflow-wrap: anywhere; }
.metadata-search-result:hover, .metadata-search-result:focus-visible { background: var(--bg-hover); }
.metadata-search-result small { color: var(--text-secondary); }
.tree-error { color: var(--danger); font-size: 11px; }
.tree-retry { border: 0; background: transparent; color: var(--accent); cursor: pointer; }
.tree-row {
  display: flex;
  flex: 1;
  width: 100%;
  align-items: center;
  gap: 4px;
  min-width: 0;
  padding-right: 4px;
}
.tree-row.is-sql-context .tree-label {
  color: var(--accent);
}
.tree-sql-badge {
  display: inline-flex;
  align-items: center;
  height: 14px;
  padding: 0 4px;
  border-radius: 3px;
  background: color-mix(in srgb, var(--accent) 14%, transparent);
  color: color-mix(in srgb, var(--accent) 88%, var(--text-primary));
  font-size: 9px;
  font-weight: 700;
  line-height: 1;
  flex-shrink: 0;
}
.conn-dot {
  width: 6px;
  height: 6px;
  border-radius: 50%;
  flex-shrink: 0;
  background: var(--text-muted);
}
.conn-dot.is-online {
  background: var(--success);
  box-shadow: 0 0 0 2px color-mix(in srgb, var(--success) 35%, transparent);
}
.conn-dot.is-warning {
  background: var(--warning);
}
.conn-dot.is-offline {
  background: var(--danger);
}
.conn-dot.is-unknown {
  background: var(--text-muted);
  opacity: 0.65;
}
.tree-db-icon {
  flex-shrink: 0;
}
.tree-ico {
  font-size: 13px;
  color: var(--text-muted);
  flex-shrink: 0;
  width: 13px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
}
.tree-ico.is-conn { color: var(--accent) !important; }
.tree-ico.is-db { color: color-mix(in srgb, var(--warning) 76%, var(--text-secondary)) !important; }
.tree-ico.is-folder { color: color-mix(in srgb, var(--accent) 72%, var(--text-secondary)) !important; }
.tree-ico.is-table { color: color-mix(in srgb, var(--success) 72%, var(--text-secondary)) !important; }
.tree-ico.is-meta { color: color-mix(in srgb, #a78bfa 70%, var(--text-secondary)) !important; }
.tree-ico.is-view { color: color-mix(in srgb, #22d3ee 72%, var(--text-secondary)) !important; }
.tree-ico.is-function { color: color-mix(in srgb, #fbbf24 76%, var(--text-secondary)) !important; }
.tree-ico.is-procedure { color: color-mix(in srgb, #fb7185 74%, var(--text-secondary)) !important; }
.tree-ico.is-trigger { color: color-mix(in srgb, #f97316 74%, var(--text-secondary)) !important; }
.tree-ico.is-query { color: color-mix(in srgb, #c084fc 72%, var(--text-secondary)) !important; }
.tree-ico.is-default { color: var(--text-muted) !important; }
.tree-label {
  font-size: 13px;
  color: var(--text-primary);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.resource-tree :deep(.el-tree-node__content) {
  height: 26px;
  border-radius: 4px;
  margin-bottom: 1px;
}
.resource-tree :deep(.el-tree-node.is-current > .el-tree-node__content) {
  background: color-mix(in srgb, var(--accent) 20%, transparent);
  color: var(--text-primary);
}
.resource-tree :deep(.el-tree-node.is-current > .el-tree-node__content .tree-ico) {
  filter: saturate(1.25) brightness(1.12);
}
.resource-tree :deep(.el-tree-node.is-current > .el-tree-node__content .tree-label) {
  color: var(--text-primary);
  font-weight: 600;
}

.tree-row.is-load-more {
  color: var(--accent);
  cursor: pointer;
  font-style: italic;
  opacity: 0.7;
}
.tree-row.is-load-more:hover {
  opacity: 1;
  text-decoration: underline;
}

.workbench-main {
  min-height: 0;
  min-width: 0;
  display: flex;
  flex-direction: column;
}
.sql-stack {
  flex: 1;
  min-height: 0;
  display: flex;
  flex-direction: column;
  gap: 0;
}
.wb-tab-bar {
  flex: 0 0 auto;
  min-height: 0;
}
.wb-workspace-row {
  display: flex;
  flex: 1;
  min-width: 0;
  min-height: 0;
  overflow: hidden;
}
.wb-tab-content {
  flex: 1;
  min-height: 0;
  min-width: 0;
  display: flex;
  flex-direction: column;
  overflow: hidden auto;
}
/* query/script mode: editor + resizer + OutputPanel grid */
.wb-tab-content > .editor.card {
  flex: 0 0 auto;
  height: var(--editor-pane-height, 210px);
  min-height: 110px;
  display: flex;
  flex-direction: column;
  overflow: hidden;
}
.wb-tab-content > .pane-resizer-row {
  flex: 0 0 auto;
}
.wb-tab-content > .result.card {
  flex: 1;
  min-height: 0;
}
.wb-tab-content > :deep(.data-tab),
.wb-tab-content > :deep(.meta-tab),
.wb-tab-content > :deep(.ddl-tab),
.wb-tab-content > :deep(.designer-tab),
.wb-tab-content > :deep(.redis-tab),
.wb-tab-content > :deep(.redis-tool-tab) {
  flex: 1 1 auto;
  min-height: 0;
}
.sql-stack.output-collapsed .wb-tab-content > .editor.card {
  flex: 1;
}
.sql-stack.output-collapsed .wb-tab-content:not(.is-redis-mode) > .result.card {
  flex: 0 0 0;
  display: none;
}

.result-head {
  display: flex;
  align-items: center;
  justify-content: flex-end;
  gap: 10px;
  margin-bottom: 4px;
}
.result-head-stats {
  display: inline-flex;
  align-items: center;
  gap: 10px;
  flex-shrink: 0;
  font-size: 11px;
  color: var(--text-secondary);
}
.r-stat {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  font-family: ui-monospace, Menlo, Consolas, monospace;
}
.r-stat :deep(.el-icon) {
  font-size: 12px;
  color: color-mix(in srgb, var(--text-secondary) 92%, transparent);
}
.r-stat.r-muted {
  color: var(--text-muted);
}
.r-stat.r-err {
  color: color-mix(in srgb, var(--danger) 82%, var(--text-primary));
  max-width: 320px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.r-stat.r-err :deep(.el-icon) {
  color: var(--danger);
}
.r-stat.r-running {
  color: var(--accent);
}
.r-running-dot {
  width: 7px;
  height: 7px;
  border-radius: 50%;
  background: var(--accent);
  animation: sb-pulse 1.2s ease-in-out infinite;
}
.result-code-wrap {
  flex: 1;
  min-height: 120px;
  border-radius: 10px;
  border: 1px solid var(--border-color);
  background: var(--bg-elevated);
  overflow: auto;
}
.result-code {
  margin: 0;
  padding: 12px 14px;
  font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
  font-size: 12px;
  line-height: 1.55;
  color: var(--text-secondary);
  white-space: pre-wrap;
  word-break: break-word;
}
.result-inner-tabs {
  flex: 1;
  min-height: 0;
  display: flex;
  flex-direction: column;
}
.result-inner-tabs :deep(.el-tabs__header) {
  margin: 0 0 4px;
}
.result-inner-tabs :deep(.el-tabs__content) {
  flex: 1;
  min-height: 0;
}
.result-inner-tabs :deep(.el-tab-pane) {
  height: 100%;
}
.result.card {
  display: flex;
  flex-direction: column;
  min-height: 0;
}

.ai-shell {
  position: relative;
  /* Keep the AI dock/panel above the Monaco editor stacking context (z-index: 100). */
  z-index: 110;
  width: auto;
  height: 100%;
  min-height: 0;
  display: flex;
  align-items: stretch;
  gap: 0;
  pointer-events: none;
  overflow: visible;
}
.ai-shell.collapsed {
  height: auto;
  min-height: 0;
}
.ai-floating-dock {
  position: fixed;
  right: 18px;
  bottom: 18px;
  z-index: 80;
  width: 52px;
  height: 52px;
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 0;
  border: 1px solid color-mix(in srgb, var(--ai-primary) 45%, transparent);
  border-radius: 50%;
  background:
    radial-gradient(circle at 32% 24%, rgba(255, 255, 255, 0.24), transparent 28%),
    var(--ai-gradient);
  color: #fff;
  box-shadow:
    0 12px 28px rgba(15, 23, 42, 0.22),
    var(--ai-glow);
  cursor: pointer;
  pointer-events: auto;
  transition:
    transform 0.16s ease,
    box-shadow 0.16s ease,
    filter 0.16s ease;
}
.ai-floating-dock span {
  position: absolute;
  right: 7px;
  bottom: 6px;
  font-size: 10px;
  font-weight: 800;
  line-height: 1;
  letter-spacing: 0;
}
.ai-floating-dock:hover {
  transform: translateY(-2px) scale(1.04);
  box-shadow:
    0 16px 34px rgba(15, 23, 42, 0.26),
    var(--ai-glow-strong);
}
.ai-floating-dock.active {
  filter: saturate(1.1);
  box-shadow:
    0 0 0 4px color-mix(in srgb, var(--ai-primary) 18%, transparent),
    var(--ai-glow-strong);
}
.right-panel {
  flex: 0 0 auto;
  min-width: 0;
  display: flex;
  flex-direction: column;
  max-width: none;
  overflow: hidden;
  pointer-events: auto;
  backdrop-filter: blur(10px);
  border-radius: 8px;
  padding: 0;
  box-shadow:
    0 18px 50px rgba(15, 23, 42, 0.22),
    0 0 0 1px color-mix(in srgb, var(--ai-primary) 16%, transparent);
}
.right-head {
  display: flex;
  align-items: center;
  gap: 8px;
  margin-bottom: 6px;
}
.right-head .title {
  margin-bottom: 0;
  flex: 1;
  min-width: 0;
}
.pane-resizer-toggle {
  position: absolute;
  left: 50%;
  top: 50%;
  transform: translate(-50%, -50%);
  z-index: 2;
  width: 30px;
  height: 12px;
  border-radius: 6px;
  background: var(--bg-elevated);
  border: 1px solid var(--border-color);
  color: var(--text-secondary);
  display: flex;
  align-items: center;
  justify-content: center;
  opacity: 0;
  transition: opacity 0.2s;
  cursor: pointer;
  padding: 0;
  appearance: none;
  pointer-events: auto;
}
.pane-resizer-row:hover .pane-resizer-toggle,
.pane-resizer-row.is-collapsed .pane-resizer-toggle {
  opacity: 1;
}
.pane-resizer-row.is-collapsed {
  height: 4px;
  flex: 0 0 4px;
  border-top: 1px solid var(--border-color);
}
.head-alert {
  margin-top: 0;
}
.card {
  background: var(--bg-panel);
  border: 1px solid var(--border-color);
  border-radius: 8px;
  padding: 8px;
  box-shadow: var(--shadow-soft);
  min-height: 0;
}
.glow-edge {
  box-shadow:
    var(--shadow-soft),
    0 0 0 1px color-mix(in srgb, var(--accent) 12%, transparent);
}
.title {
  color: var(--text-secondary);
  font-size: 11px;
  margin-bottom: 4px;
}
.result {
  min-height: 0;
  display: flex;
  flex-direction: column;
}
.right-head {
  justify-content: space-between;
}
.right-head-actions {
  display: inline-flex;
  gap: 4px;
}

.ai-chat-list {
  flex: 1;
  min-height: 120px;
  overflow-y: auto;
  padding: 8px;
  display: flex;
  flex-direction: column;
  gap: 10px;
}
.ai-side-summary {
  margin: 8px 8px 0;
  padding: 8px 10px;
  border: 1px solid var(--ai-border);
  border-radius: 8px;
  background: var(--ai-surface);
  box-shadow: inset 3px 0 0 color-mix(in srgb, var(--ai-primary) 78%, transparent);
  display: grid;
  grid-template-columns: 1fr 26px;
  align-items: center;
  gap: 8px;
}
.ai-side-summary-text {
  min-width: 0;
}
.ai-side-summary-main {
  overflow: hidden;
  color: var(--text-primary);
  font-size: 12px;
  font-weight: 700;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.ai-side-summary-sub {
  margin-top: 3px;
  overflow: hidden;
  color: var(--text-muted);
  font-size: 10px;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.ai-panel-close {
  width: 26px;
  height: 26px;
  border: 1px solid transparent;
  border-radius: 6px;
  background: transparent;
  color: var(--text-muted);
  cursor: pointer;
  font-size: 18px;
  line-height: 1;
}
.ai-panel-close:hover {
  border-color: var(--border-color);
  background: var(--bg-elevated);
  color: var(--text-primary);
}
.ai-panel-quick-actions {
  display: grid;
  grid-template-columns: repeat(4, minmax(0, 1fr));
  gap: 6px;
  padding: 8px 8px 0;
}
.ai-panel-quick-actions button {
  height: 28px;
  border: 1px solid var(--ai-border);
  border-radius: 6px;
  background: color-mix(in srgb, var(--bg-elevated) 86%, transparent);
  color: var(--ai-primary);
  cursor: pointer;
  font-size: 12px;
  font-weight: 600;
}
.ai-panel-quick-actions button:hover {
  border-color: var(--ai-border-active);
  background: var(--ai-surface-hover);
  color: var(--ai-primary-light);
}
.ai-welcome {
  margin: auto 0;
  padding: 10px 4px;
  color: var(--text-secondary);
}
.ai-welcome-title {
  font-size: 14px;
  font-weight: 600;
  color: var(--text-primary);
  text-align: center;
}
.ai-welcome-sub {
  font-size: 11px;
  margin-top: 6px;
  color: var(--text-muted);
  text-align: center;
}
.ai-welcome-actions {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 8px;
  margin-top: 12px;
}
.ai-welcome-card {
  min-height: 58px;
  padding: 8px;
  border: 1px solid var(--ai-border);
  border-radius: 8px;
  background: color-mix(in srgb, var(--bg-elevated) 86%, var(--ai-surface));
  color: var(--text-primary);
  cursor: pointer;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 6px;
  font-size: 12px;
  transition: background 0.15s ease, border-color 0.15s ease, transform 0.15s ease, box-shadow 0.15s ease;
}
.ai-welcome-card:hover {
  border-color: var(--ai-border-active);
  background: var(--ai-surface-hover);
  box-shadow: var(--ai-glow);
  transform: translateY(-1px);
}

.ai-msg {
  display: grid;
  grid-template-columns: 24px 1fr;
  gap: 6px;
  align-items: flex-start;
}
.ai-msg.user {
  grid-template-columns: 1fr 24px;
}
.ai-msg-avatar {
  width: 24px;
  height: 24px;
  border-radius: 6px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  font-size: 9px;
  font-weight: 700;
  flex-shrink: 0;
  background: var(--bg-elevated);
  border: 1px solid var(--border-color);
  color: var(--text-secondary);
  letter-spacing: 0.05em;
}
.ai-msg.ai .ai-msg-avatar {
  background: linear-gradient(135deg, var(--accent), var(--accent-strong));
  color: #fff;
  border-color: transparent;
}
.ai-msg.user .ai-msg-avatar {
  order: 2;
}
.ai-msg.user .ai-msg-body {
  order: 1;
  text-align: right;
}
.ai-msg-body {
  min-width: 0;
}
.ai-msg-text {
  font-size: 12px;
  line-height: 1.55;
  padding: 6px 9px;
  border-radius: 8px;
  background: var(--bg-elevated);
  color: var(--text-primary);
  word-break: break-word;
  white-space: pre-wrap;
  display: inline-block;
  max-width: 100%;
  text-align: left;
}
.ai-msg.user .ai-msg-text {
  background: color-mix(in srgb, var(--accent) 22%, var(--bg-elevated));
  color: var(--text-primary);
}
.ai-context-fold {
  margin-top: 5px;
  text-align: left;
}
.ai-context-fold summary {
  cursor: pointer;
  color: var(--text-muted);
  font-size: 10px;
  user-select: none;
}
.ai-context-fold pre {
  margin: 5px 0 0;
  padding: 7px 8px;
  border-radius: 6px;
  border: 1px solid color-mix(in srgb, var(--border-color) 70%, transparent);
  background: color-mix(in srgb, var(--bg-app) 78%, var(--bg-elevated));
  color: var(--text-secondary);
  white-space: pre-wrap;
  word-break: break-word;
  font-size: 11px;
  line-height: 1.45;
}
.ai-typing {
  display: inline-block;
  color: var(--accent);
  animation: ai-typing-blink 0.8s infinite;
  margin-left: 1px;
}
@keyframes ai-typing-blink {
  0%, 100% { opacity: 0.3; }
  50% { opacity: 1; }
}

.ai-msg-sql {
  margin-top: 6px;
  border: 1px solid var(--border-color);
  border-radius: 8px;
  overflow: hidden;
  background: color-mix(in srgb, var(--bg-app) 80%, var(--bg-elevated));
  text-align: left;
  position: relative;
}
.ai-sql-head {
  position: absolute;
  top: 5px;
  right: 5px;
  z-index: 1;
  padding: 0;
  background: transparent;
  border: 0;
}
.ai-sql-tag {
  display: none;
  font-size: 10px;
  letter-spacing: 0.08em;
  color: color-mix(in srgb, var(--accent) 82%, var(--text-primary));
  font-weight: 700;
}
.ai-sql-actions {
  display: flex;
  gap: 2px;
  opacity: 0;
  pointer-events: none;
  transition: opacity 0.12s ease;
}
.ai-msg-sql:hover .ai-sql-actions {
  opacity: 1;
  pointer-events: auto;
}
.ai-sql-actions .sql-link-btn {
  width: 22px;
  height: 22px;
  padding: 0;
  border-radius: 4px;
  border: 1px solid color-mix(in srgb, var(--border-color) 65%, transparent);
  background: color-mix(in srgb, var(--bg-elevated) 88%, transparent);
  color: var(--text-secondary);
  display: inline-flex;
  align-items: center;
  justify-content: center;
  cursor: pointer;
}
.ai-sql-actions .sql-link-btn:hover {
  color: var(--text-primary);
  background: color-mix(in srgb, var(--accent) 14%, var(--bg-elevated));
  border-color: color-mix(in srgb, var(--accent) 44%, var(--border-color));
}
.ai-sql-code {
  margin: 0;
  padding: 8px 10px;
  font-family: ui-monospace, Menlo, Consolas, monospace;
  font-size: 11px;
  line-height: 1.5;
  color: color-mix(in srgb, #9be59b 80%, var(--text-primary));
  white-space: pre-wrap;
  word-break: break-word;
  background: transparent;
}

.ai-input {
  display: flex;
  flex-direction: column;
  gap: 4px;
  padding: 8px;
  border-top: 1px solid color-mix(in srgb, var(--border-color) 70%, transparent);
  background: color-mix(in srgb, var(--bg-panel) 92%, transparent);
  position: relative;
  z-index: 2;
}
.ai-input-row {
  display: grid;
  grid-template-columns: minmax(0, 1fr) 36px;
  align-items: end;
  gap: 8px;
}
.ai-send-btn {
  width: 36px;
  height: 36px;
  border: 1px solid var(--ai-border);
  border-radius: 50%;
  background: var(--ai-gradient);
  color: #fff;
  cursor: pointer;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  box-shadow: 0 2px 8px rgba(168, 85, 247, 0.25);
  transition: transform 0.15s ease, box-shadow 0.15s ease, filter 0.15s ease;
}
.ai-send-btn:hover {
  box-shadow: var(--ai-glow);
  transform: translateY(-1px);
}
.ai-send-btn.is-generating {
  background: color-mix(in srgb, var(--danger) 78%, var(--ai-primary));
  animation: ai-pulse var(--ai-pulse-duration) infinite;
}
.mt12 {
  margin-top: 8px;
}

.pane-resizer {
  pointer-events: auto;
  user-select: none;
}
.pane-resizer-left {
  cursor: col-resize;
  border-radius: 4px;
  background: color-mix(in srgb, var(--border-color) 58%, transparent);
}
.pane-resizer-left:hover {
  background: color-mix(in srgb, var(--accent) 42%, var(--border-color));
}
.pane-resizer-horizontal {
  cursor: row-resize;
  flex: 1;
  height: 6px;
  padding: 4px 0;
  margin: -4px 0;
  display: flex;
  align-items: center;
  justify-content: center;
  transition: background 0.15s;
  border-radius: 3px;
}
.resizer-grip {
  width: 32px;
  height: 3px;
  border-radius: 2px;
  background: color-mix(in srgb, var(--text-muted) 35%, transparent);
  transition: background 0.15s, width 0.15s;
}
.pane-resizer-horizontal:hover {
  background: color-mix(in srgb, var(--accent) 8%, transparent);
}
.pane-resizer-horizontal:hover .resizer-grip {
  background: color-mix(in srgb, var(--accent) 55%, var(--text-muted));
  width: 48px;
}
.pane-resizer-horizontal.is-collapsed {
  cursor: default;
}
.pane-resizer-horizontal.is-collapsed .resizer-grip {
  background: color-mix(in srgb, var(--text-muted) 20%, transparent);
}
.pane-resizer-row {
  position: relative;
  height: 6px;
  display: flex;
  align-items: center;
  cursor: pointer;
}
.pane-resizer-row:hover {
  background: color-mix(in srgb, var(--accent) 4%, transparent);
}
.pane-resizer-ai {
  width: 4px;
  cursor: col-resize;
  background: color-mix(in srgb, var(--border-color) 58%, transparent);
  pointer-events: auto;
}
.pane-resizer-ai:hover {
  background: color-mix(in srgb, var(--accent) 42%, var(--border-color));
}


.result-data-wrap {
  height: 100%;
  display: grid;
  grid-template-rows: auto 1fr auto;
  gap: 4px;
  min-height: 0;
}
.result-data-toolbar {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-shrink: 0;
}
.result-filter {
  width: 220px;
}
.result-data-count {
  color: var(--text-muted);
  font-size: 11px;
  font-variant-numeric: tabular-nums;
}
.result-data-pager {
  display: flex;
  justify-content: flex-end;
  align-items: center;
  flex-shrink: 0;
  padding-top: 2px;
}
.result-data-pager :deep(.el-pagination) {
  --el-pagination-button-color: var(--text-secondary);
  --el-pagination-hover-color: var(--accent);
}
.result-data-pager :deep(.el-pagination .btn-prev),
.result-data-pager :deep(.el-pagination .btn-next),
.result-data-pager :deep(.el-pagination .el-pager li) {
  background: var(--bg-elevated) !important;
  color: var(--text-secondary);
}
.result-data-pager :deep(.el-pagination .el-pager li.is-active) {
  background: var(--accent) !important;
  color: #fff;
}

.cell-null {
  font-style: italic;
  color: var(--text-muted);
  font-family: ui-monospace, Menlo, Consolas, monospace;
  font-size: 11px;
  opacity: 0.8;
}
.cell-json {
  display: inline-block;
  max-width: 100%;
  padding: 0 4px;
  border-radius: 3px;
  background: color-mix(in srgb, var(--accent) 10%, transparent);
  color: color-mix(in srgb, var(--accent) 85%, var(--text-primary));
  font-family: ui-monospace, Menlo, Consolas, monospace;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  cursor: default;
}
.cell-long {
  color: var(--text-primary);
  font-style: normal;
  cursor: default;
}

:deep(.workbench-table.el-table) {
  --el-table-bg-color: var(--bg-elevated);
  --el-table-tr-bg-color: var(--bg-elevated);
  --el-table-header-bg-color: var(--bg-hover);
  --el-table-header-text-color: var(--text-secondary);
  --el-table-row-hover-bg-color: color-mix(in srgb, var(--accent) 12%, var(--bg-hover));
  --el-table-border-color: var(--border-color);
  --el-table-text-color: var(--text-primary);
}
:deep(.workbench-table.el-table th.el-table__cell) {
  font-weight: 600;
  font-size: 12px;
}
:deep(.workbench-table.el-table td.el-table__cell) {
  font-size: 12px;
  padding-top: 5px;
  padding-bottom: 5px;
}
:deep(.workbench-table.el-table th.el-table__cell) {
  padding-top: 6px;
  padding-bottom: 6px;
}
:deep(.workbench-table.el-table .cell) {
  line-height: 1.35;
  font-family: ui-monospace, 'Cascadia Code', 'Fira Code', Consolas, 'Liberation Mono', monospace;
}

/* ========= AI Fix Dialog ========= */
.ai-fix-body {
  display: flex;
  flex-direction: column;
  gap: 12px;
}
.ai-fix-reason {
  margin-bottom: 4px;
}
.ai-fix-diff {
  display: flex;
  flex-direction: column;
  gap: 8px;
}
.ai-fix-section {
  border: 1px solid var(--border-color);
  border-radius: 6px;
  overflow: hidden;
}
.ai-fix-label {
  padding: 6px 10px;
  font-size: 12px;
  font-weight: 600;
  color: var(--text-secondary);
  background: var(--bg-hover);
  border-bottom: 1px solid var(--border-color);
}
.ai-fix-editor {
  height: 180px;
  overflow: auto;
  background: var(--bg-elevated);
}
.ai-fix-code {
  min-height: 100%;
  margin: 0;
  padding: 10px 12px;
  color: var(--text-primary);
  font-family: ui-monospace, 'Cascadia Code', 'Fira Code', Consolas, monospace;
  font-size: 12px;
  line-height: 1.55;
  white-space: pre-wrap;
  word-break: break-word;
}
.ai-fix-arrow {
  text-align: center;
  font-size: 18px;
  color: var(--accent);
  padding: 4px 0;
}
.ai-fix-loading {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 12px;
  padding: 40px 0;
  color: var(--text-secondary);
}
.ai-fix-footer {
  display: flex;
  justify-content: flex-end;
  gap: 8px;
}

/* ========= AI Optimize Dialog ========= */
.ai-optimize-body {
  display: flex;
  flex-direction: column;
  gap: 12px;
  max-height: calc(84vh - 150px);
  min-height: 0;
  overflow-y: auto;
  padding-right: 6px;
}
.ai-optimize-reason {
  flex: 0 0 auto;
  max-height: 180px;
  border: 1px solid var(--border-color);
  border-radius: 6px;
  overflow: hidden;
}
.ai-optimize-reason-content {
  max-height: 140px;
  margin: 0;
  padding: 8px 12px;
  overflow: auto;
  overflow-wrap: anywhere;
  font-size: 12px;
  line-height: 1.55;
  color: var(--text-primary);
  background: var(--bg-elevated);
}
.ai-optimize-reason-content :deep(h1),
.ai-optimize-reason-content :deep(h2),
.ai-optimize-reason-content :deep(h3),
.ai-optimize-reason-content :deep(h4) {
  margin: 8px 0 4px;
  font-size: 13px;
  line-height: 1.4;
}
.ai-optimize-reason-content :deep(p) {
  margin: 0 0 6px;
}
.ai-optimize-reason-content :deep(p:last-child) {
  margin-bottom: 0;
}
.ai-optimize-reason-content :deep(ul),
.ai-optimize-reason-content :deep(ol) {
  margin: 4px 0 6px;
  padding-left: 20px;
}
.ai-optimize-reason-content :deep(li) {
  margin: 2px 0;
}
.ai-optimize-reason-content :deep(pre) {
  margin: 6px 0;
  padding: 8px 10px;
  overflow-x: auto;
  border: 1px solid var(--border-color);
  border-radius: 4px;
  background: var(--bg-primary);
}
.ai-optimize-reason-content :deep(code) {
  padding: 1px 4px;
  border-radius: 3px;
  font-size: 11px;
  font-family: ui-monospace, 'Cascadia Code', 'Fira Code', Consolas, monospace;
  background: var(--bg-primary);
}
.ai-optimize-reason-content :deep(pre code) {
  padding: 0;
  background: transparent;
}
.ai-optimize-reason-content :deep(table) {
  width: 100%;
  margin: 6px 0;
  border-collapse: collapse;
}
.ai-optimize-reason-content :deep(th),
.ai-optimize-reason-content :deep(td) {
  padding: 4px 6px;
  border: 1px solid var(--border-color);
  text-align: left;
}
.ai-optimize-reason-content :deep(blockquote) {
  margin: 6px 0;
  padding-left: 10px;
  border-left: 3px solid var(--accent);
  color: var(--text-secondary);
}
.ai-optimize-diff {
  display: flex;
  flex-direction: column;
  gap: 8px;
}
.ai-optimize-section {
  border: 1px solid var(--border-color);
  border-radius: 6px;
  overflow: hidden;
}
.ai-optimize-label {
  padding: 6px 10px;
  font-size: 12px;
  font-weight: 600;
  color: var(--text-secondary);
  background: var(--bg-hover);
  border-bottom: 1px solid var(--border-color);
}.ai-optimize-label-with-actions {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding-right: 6px;
}
.ai-optimize-label-with-actions :deep(.el-button) {
  min-height: 24px;
  padding: 2px 6px;
  font-size: 12px;
}
.ai-optimize-editor {
  height: 160px;
  min-height: 120px;
  position: relative;
  overflow: hidden;
}
.ai-empty-hint {
  display: flex;
  align-items: center;
  justify-content: center;
  height: 120px;
  color: var(--text-muted);
  font-size: 13px;
  background: var(--bg-elevated);
}
.ai-optimize-arrow {
  text-align: center;
  font-size: 18px;
  color: var(--accent);
  padding: 4px 0;
}
.ai-optimize-index {
  border: 1px solid var(--border-color);
  border-radius: 6px;
  overflow: hidden;
}
.ai-optimize-index-code {
  padding: 10px 12px;
  margin: 0;
  font-size: 12px;
  font-family: ui-monospace, 'Cascadia Code', 'Fira Code', Consolas, monospace;
  background: var(--bg-elevated);
  color: var(--text-primary);
  white-space: pre-wrap;
  max-height: 150px;
  overflow-y: auto;
}
.ai-optimize-loading {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 12px;
  padding: 40px 0;
  color: var(--text-secondary);
}
.ai-optimize-footer {
  display: flex;
  justify-content: flex-end;
  gap: 8px;
}

/* ========= AI Design Table Dialog ========= */
.ai-design-body {
  display: flex;
  flex-direction: column;
  gap: 12px;
  max-height: 75vh;
  overflow-y: auto;
}
.ai-design-input {
  display: flex;
  flex-direction: column;
  gap: 12px;
}
.ai-design-actions {
  display: flex;
  justify-content: center;
}
.ai-design-loading {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 12px;
  padding: 40px 0;
  color: var(--text-secondary);
}
.ai-design-result {
  display: flex;
  flex-direction: column;
  gap: 12px;
}
.ai-design-explanation {
  border: 1px solid color-mix(in srgb, #60a5fa 30%, var(--border-color));
  border-radius: 6px;
  overflow: hidden;
}
.ai-design-explanation-title {
  padding: 6px 10px;
  font-size: 12px;
  font-weight: 600;
  color: var(--text-secondary);
  background: color-mix(in srgb, #60a5fa 8%, var(--bg-hover));
  border-bottom: 1px solid color-mix(in srgb, #60a5fa 20%, var(--border-color));
}
.ai-design-explanation-text {
  padding: 8px 10px;
  font-size: 12px;
  line-height: 1.6;
  max-height: 200px;
  overflow-y: auto;
  white-space: pre-wrap;
  color: var(--text-primary);
}
.ai-design-reason {
  margin-bottom: 4px;
}
.ai-design-ddl {
  border: 1px solid var(--border-color);
  border-radius: 6px;
  overflow: hidden;
}
.ai-design-label {
  padding: 6px 10px;
  font-size: 12px;
  font-weight: 600;
  color: var(--text-secondary);
  background: var(--bg-hover);
  border-bottom: 1px solid var(--border-color);
}
.ai-design-code {
  margin: 0;
  padding: 10px 12px;
  font-size: 12px;
  line-height: 1.6;
  max-height: 50vh;
  overflow: auto;
  white-space: pre-wrap;
  word-break: break-word;
  background: var(--bg-base);
  color: var(--text-primary);
  font-family: 'Cascadia Code', 'Fira Code', Consolas, monospace;
}
.ai-design-footer {
  display: flex;
  justify-content: flex-end;
  gap: 8px;
}

</style>
