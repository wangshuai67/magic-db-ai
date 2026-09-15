<template>
  <div class="result card glow-edge" :class="{ 'data-only': dataOnly }">
    <div v-if="resultState.kind === 'code' && resultState.viewType !== 'dbObject'" class="result-code-wrap">
      <div class="result-code-card" :class="isCodeExecutionError ? 'is-error' : isCodePartialFailure ? 'is-partial' : 'is-success'">
        <div class="result-code-status">
          <div class="result-code-status-left">
            <span class="result-code-status-icon">
              <el-icon v-if="isCodeExecutionError"><CircleCloseFilled /></el-icon>
              <el-icon v-else-if="isCodePartialFailure"><WarningFilled /></el-icon>
              <el-icon v-else><CircleCheckFilled /></el-icon>
            </span>
            <div class="result-code-status-text">
              <div class="result-code-title">{{ resultState.breadcrumb || (isCodeExecutionError ? '执行失败' : '执行完成') }}</div>
              <div class="result-code-subtitle">
                {{ codeResultSubtitle }}
              </div>
            </div>
          </div>
          <div class="result-code-status-actions">
            <el-button size="small" text @click="copyText(resultState.code || resultState.subtitle || '')">
              <el-icon><CopyDocument /></el-icon>
              复制
            </el-button>
          </div>
        </div>

        <pre v-if="!isCodePartialFailure" class="result-code">{{ resultState.code || resultState.subtitle }}</pre>
        <pre v-else class="result-code"><span
            v-for="(line, idx) in codeLines"
            :key="idx"
            class="result-code-line"
            :class="{ 'is-fail-line': line.failed, 'is-ok-line': line.ok }"
          >{{ line.text }}
</span></pre>

        <div v-if="isCodeExecutionError" class="result-code-ai-fix">
          <div v-if="aiFixResult?.fixedSql" class="ai-fix-inline">
            <div class="ai-fix-inline-header" @click="aiFixExpanded = !aiFixExpanded">
              <div class="ai-fix-inline-header-left">
                <span class="ai-fix-inline-icon">&#x1f916;</span>
                <span class="ai-fix-inline-title">AI 修复建议</span>
                <span v-if="aiFixResult.reason && !aiFixExpanded" class="ai-fix-inline-reason-truncate">{{ aiFixResult.reason }}</span>
              </div>
              <el-icon class="ai-fix-inline-chevron" :class="{ 'is-expanded': aiFixExpanded }"><ArrowDown /></el-icon>
            </div>
            <el-collapse-transition>
              <div v-show="aiFixExpanded" class="ai-fix-inline-body">
                <div v-if="aiFixResult.reason" class="ai-fix-inline-reason">{{ aiFixResult.reason }}</div>
                <div class="ai-fix-inline-code-wrap">
                  <pre class="ai-fix-inline-code">{{ aiFixResult.fixedSql }}</pre>
                  <el-tooltip content="复制修复 SQL" placement="top">
                    <button type="button" class="ai-fix-inline-copy" @click="copyText(aiFixResult.fixedSql!)">
                      <el-icon><CopyDocument /></el-icon>
                    </button>
                  </el-tooltip>
                </div>
                <div class="ai-fix-inline-actions">
                  <el-button size="small" text @click="aiFixExpanded = false">忽略</el-button>
                  <el-button type="primary" size="small" @click="emit('apply-ai-fix', aiFixResult!.fixedSql!)">
                    <el-icon><DocumentChecked /></el-icon>
                    应用修复到编辑器
                  </el-button>
                </div>
              </div>
            </el-collapse-transition>
          </div>
          <div v-else-if="aiFixLoading" class="ai-fix-inline-loading">
            <el-icon class="is-loading"><Loading /></el-icon>
            <span>AI 正在分析并修复...</span>
          </div>
          <el-button
            v-else
            class="ai-fix-btn"
            type="primary"
            @click="onAiFix"
          >
            <DIcon name="ai_robot" :size="14" />
            <span style="margin-left:4px">AI 一键修复</span>
          </el-button>
        </div>
      </div>
    </div>

    <!-- 结果标签栏：左侧「结果运行标签」（每次执行一个），右侧「多结果集标签」（同一次执行内部） -->
    <div v-if="showResultTabsStrip" class="result-set-tabs">
      <template v-if="hasResultRuns">
        <div
          v-for="run in resultRuns"
          :key="run.id"
          class="result-set-tab result-run-tab"
          :class="[`is-${run.status}`, { 'is-active': activeResultRunId === run.id }]"
          :title="resultRunTooltip(run)"
          @click="emit('update:activeResultRunId', run.id)"
          @contextmenu.prevent.stop="openResultRunMenu($event, run)"
        >
          <span class="result-run-dot" />
          <span class="result-set-tab-label">{{ run.title }}</span>
          <el-icon v-if="run.pinned" class="result-run-pin"><Lock /></el-icon>
          <el-icon
            v-else-if="run.status !== 'running'"
            class="result-run-close"
            @click.stop="emit('close-result-run', run.id)"
          ><Close /></el-icon>
        </div>
        <span v-if="hasResultSets" class="result-tabs-divider" />
      </template>
      <div
        v-for="(rs, idx) in (hasResultSets ? resultSets : [])"
        :key="`set-${idx}`"
        class="result-set-tab"
        :class="{ 'is-active': activeResultSetIndex === idx }"
        @click="emit('update:activeResultSetIndex', idx)"
      >
        <span class="result-set-tab-label">结果 {{ idx + 1 }}</span>
        <span class="result-set-tab-meta">{{ rs.subtitle || rs.sqlType || 'QUERY' }}</span>
      </div>
    </div>

    <!-- 结果运行标签右键菜单 -->
    <teleport to="body">
      <div v-if="runMenuVisible" class="result-run-menu-mask" @click="closeResultRunMenu" @contextmenu.prevent="closeResultRunMenu">
        <div class="result-run-menu" :style="runMenuStyle" @click.stop>
          <div
            class="result-run-menu-item"
            :class="{ 'is-disabled': runMenuRun?.status === 'running' }"
            @click="runMenuRun?.status === 'running' ? null : emitResultRunMenu('close')"
          >关闭结果标签</div>
          <div
            class="result-run-menu-item"
            :class="{ 'is-disabled': resultRuns.length <= 1 }"
            @click="resultRuns.length <= 1 ? null : emitResultRunMenu('closeOthers')"
          >关闭其他结果</div>
          <div
            class="result-run-menu-item"
            :class="{ 'is-disabled': runMenuIndex < 0 || runMenuIndex >= resultRuns.length - 1 }"
            @click="runMenuIndex < 0 || runMenuIndex >= resultRuns.length - 1 ? null : emitResultRunMenu('closeRight')"
          >关闭右侧结果</div>
          <div class="result-run-menu-divider" />
          <div class="result-run-menu-item" @click="emitResultRunMenu('pin')">
            {{ runMenuRun?.pinned ? '取消固定结果' : '固定结果' }}
          </div>
        </div>
      </div>
    </teleport>

    <el-tabs
      v-if="!isStandaloneCodeResult && visibleTabCount > 0"
      :key="tabsKey"
      :model-value="modelValue"
      class="result-inner-tabs"
      :class="{ 'no-header': visibleTabCount <= 1 }"
      @update:model-value="(v: unknown) => emit('update:modelValue', String(v))"
    >
      <el-tab-pane v-if="showTableListTab" label="对象" name="tables">
        <div class="table-list-pane">
          <div class="table-list-summary">
            <strong>{{ resultState.breadcrumb || '对象浏览' }}</strong>
            <span>{{ resultState.subtitle || `共 ${tableRows.length.toLocaleString('zh-CN')} 个对象` }}</span>
          </div>
          <DataGrid
            v-if="tableRows.length"
            class="workbench-table"
            :rows="tableRows"
            :columns="gridColumns"
            height="100%"
            :persistence-key="`${persistenceKey}:objects`"
            row-selection="none"
          />
          <el-empty v-else :description="resultState.subtitle || '暂无对象'" />
        </div>
      </el-tab-pane>

      <el-tab-pane v-if="showDataTab" :label="dataTabLabel" name="data">
        <div class="result-data-wrap" :class="{ 'without-toolbar': !showDataToolbar }">
          <div v-if="showDataToolbar" class="result-data-toolbar">
            <div class="result-toolbar-row">
              <div class="result-actionbar">
                <div v-if="showDataViewActions" class="result-action-group">
                  <el-dropdown trigger="click" @command="(cmd: 'grid' | 'tree' | 'json' | 'form') => emit('update:dataViewMode', cmd)">
                    <el-button
                      class="wb-icon-btn view-switcher-btn"
                      :class="`is-active view-${dataViewMode}`"
                      native-type="button"
                      title="切换视图"
                    >
                      <i v-if="dataViewMode === 'grid'" class="iconfont-ui icon-biaoge" />
                      <i v-else-if="dataViewMode === 'tree'" class="iconfont-ui icon-shuxingtu-xuanzhong" />
                      <i v-else-if="dataViewMode === 'json'" class="iconfont-ui icon-json" />
                      <i v-else-if="dataViewMode === 'form'" class="iconfont-ui icon-m-biaodan" />
                      <el-icon class="dropdown-arrow"><ArrowDown /></el-icon>
                    </el-button>
                    <template #dropdown>
                      <el-dropdown-menu>
                        <el-dropdown-item command="grid" :class="{ 'is-active': dataViewMode === 'grid' }">
                          <i class="iconfont-ui icon-biaoge c-blue" />
                          <span>表格视图</span>
                        </el-dropdown-item>
                        <el-dropdown-item command="tree" :class="{ 'is-active': dataViewMode === 'tree' }">
                          <i class="iconfont-ui icon-shuxingtu-xuanzhong c-green" />
                          <span>树形视图</span>
                        </el-dropdown-item>
                        <el-dropdown-item command="json" :class="{ 'is-active': dataViewMode === 'json' }">
                          <i class="iconfont-ui icon-json c-amber" />
                          <span>JSON 视图</span>
                        </el-dropdown-item>
                        <el-dropdown-item command="form" :class="{ 'is-active': dataViewMode === 'form' }">
                          <i class="iconfont-ui icon-m-biaodan c-purple" />
                          <span>表单视图</span>
                        </el-dropdown-item>
                      </el-dropdown-menu>
                    </template>
                  </el-dropdown>
                </div>
                <div v-if="showDataViewActions" class="result-action-divider" />

                <div class="result-action-group">
                  <el-tooltip content="列设置" placement="top">
                    <el-button class="wb-icon-btn c-slate" :icon="Setting" native-type="button" @click="openColumnSettings" />
                  </el-tooltip>
                  <el-tooltip :content="showCommentHeaders ? '显示列名' : '显示列注释'" placement="top">
                    <el-button class="wb-icon-btn" :class="showCommentHeaders ? 'c-blue' : 'c-slate'" :icon="ChatDotRound" native-type="button" @click="showCommentHeaders = !showCommentHeaders" />
                  </el-tooltip>
                </div>
                <div class="result-action-divider" />

                <div class="result-action-group">
                  <el-tooltip content="刷新（重跑）" placement="top">
                    <el-button class="wb-icon-btn c-blue" :icon="Refresh" native-type="button" :disabled="running" @click="emit('refresh')" />
                  </el-tooltip>
                </div>
                <div v-if="showRelationalRowActionControls" class="result-action-divider" />

                <div v-if="showRelationalRowActionControls" class="result-action-group">
                  <el-tooltip :content="editToolbarTip" placement="top">
                    <el-button
                      class="wb-icon-btn c-slate"
                      :class="{ 'is-active': editMode && editCapability.editable }"
                      :icon="editCapability.editable && editMode ? Unlock : Lock"
                      native-type="button"
                      :disabled="!editCapability.editable"
                      @click="toggleEdit"
                    />
                  </el-tooltip>
                  <el-tooltip content="新增行" placement="top">
                    <el-button class="wb-icon-btn c-green" :icon="Plus" native-type="button" :disabled="!editCapability.editable" @click="onInsertRow" />
                  </el-tooltip>
                  <el-tooltip content="删除选中行" placement="top">
                    <el-button
                      class="wb-icon-btn c-red"
                      :icon="Minus"
                      native-type="button"
                      :disabled="!selectedCount || !editCapability.editable"
                      @click="onDeleteSelected"
                    />
                  </el-tooltip>
                  <el-tooltip content="克隆选中行" placement="top">
                    <el-button
                      class="wb-icon-btn"
                      :class="selectedCount ? 'c-blue' : 'c-slate'"
                      :icon="CopyDocument"
                      native-type="button"
                      :disabled="!selectedCount || !editCapability.editable"
                      @click="onDuplicateSelected"
                    />
                  </el-tooltip>
                </div>
                <div v-if="showRelationalRowActionControls" class="result-action-divider" />

                <div v-if="showRelationalRowActionControls" class="result-action-group">
                  <el-tooltip content="撤销（Ctrl+Z）" placement="top">
                    <el-button class="wb-icon-btn c-blue" :icon="UndoIcon" native-type="button" :disabled="!canUndo" @click="undoOne" />
                  </el-tooltip>
                  <el-tooltip :content="totalChangeCount ? `预览修改（${totalChangeCount}）` : '预览修改（暂无）'" placement="top">
                    <el-button class="wb-icon-btn c-blue" :class="{ 'is-active': !!totalChangeCount }" :icon="Document" native-type="button" :disabled="!totalChangeCount" @click="openChanges" />
                  </el-tooltip>
                  <el-tooltip content="提交修改" placement="top">
                    <el-button
                      class="wb-icon-btn c-green"
                      :class="{ 'is-active': !!totalChangeCount }"
                      :icon="CircleCheckFilled"
                      native-type="button"
                      :disabled="!totalChangeCount || committing"
                      :loading="committing"
                      @click="commitChanges"
                    />
                  </el-tooltip>
                </div>
                <div v-if="showRelationalRowActionControls" class="result-action-divider" />

                <div class="result-action-group">
                  <el-tooltip :content="showFloatingFilters ? '隐藏列筛选行' : '显示列筛选行'" placement="top">
                    <el-button class="wb-icon-btn c-slate" :class="{ 'is-active': showFloatingFilters }" :icon="View" native-type="button" @click="toggleFloatingFilters" />
                  </el-tooltip>
                  <el-tooltip content="清空列筛选与排序" placement="top">
                    <el-button class="wb-icon-btn c-amber" :icon="Brush" native-type="button" :disabled="!canClearGridState" @click="onClearGridState" />
                  </el-tooltip>
                  <el-tooltip content="重置所有状态" placement="top">
                    <el-button
                      class="wb-icon-btn c-amber"
                      :icon="CircleCloseFilled"
                      native-type="button"
                      :disabled="!canClear"
                      @click="onClearFilters"
                    />
                  </el-tooltip>
                </div>
                <div class="result-action-divider" />

                <div v-if="showRelationalRowActionControls" class="result-action-group">
                  <input ref="importInputRef" class="wb-hidden-file" type="file" accept=".xlsx,.xls,.csv" @change="onImportFileChange" />
                  <el-tooltip content="导入数据（Excel / CSV）" placement="top">
                    <el-button class="wb-icon-btn c-blue" :icon="Upload" native-type="button" :disabled="!editCapability.editable" aria-label="导入" @click="openImportPicker" />
                  </el-tooltip>
                </div>
                <div v-if="showRelationalRowActionControls" class="result-action-divider" />

                <div class="result-action-group">
                  <el-dropdown trigger="click" @command="onExport">
                    <el-button class="wb-icon-btn c-green" :icon="Download" native-type="button" title="导出" aria-label="导出" />
                    <template #dropdown>
                      <el-dropdown-menu>
                        <el-dropdown-item command="xlsx_loaded">导出已加载数据(.xlsx)</el-dropdown-item>
                        <el-dropdown-item command="csv_loaded">导出已加载数据(.csv)</el-dropdown-item>
                        <el-dropdown-item command="tsv_loaded">导出已加载数据(.tsv)</el-dropdown-item>
                        <el-dropdown-item command="markdown_loaded">导出已加载数据(.md)</el-dropdown-item>
                        <el-dropdown-item command="json_loaded">导出已加载数据(.json)</el-dropdown-item>
                        <el-dropdown-item v-if="canExportInsertSql" command="insert_loaded">导出已加载数据(insert sql)</el-dropdown-item>
                        <el-dropdown-item divided command="xlsx_full">全量导出(.xlsx)</el-dropdown-item>
                        <el-dropdown-item command="csv_full">全量导出(.csv)</el-dropdown-item>
                        <el-dropdown-item divided command="xlsx_page">导出当前页(.xlsx)</el-dropdown-item>
                        <el-dropdown-item command="csv_page">导出当前页(.csv)</el-dropdown-item>
                        <el-dropdown-item v-if="canExportInsertSql" command="insert_page">导出当前页(insert sql)</el-dropdown-item>
                        <el-dropdown-item divided command="xlsx_selected" :disabled="!selectedCount">导出选中行(.xlsx)</el-dropdown-item>
                        <el-dropdown-item command="csv_selected" :disabled="!selectedCount">导出选中行(.csv)</el-dropdown-item>
                        <el-dropdown-item v-if="canExportInsertSql" command="insert_selected" :disabled="!selectedCount">导出选中行(insert sql)</el-dropdown-item>
                        <el-dropdown-item divided command="pdf_loaded">导出已加载数据(.pdf)</el-dropdown-item>
                        <el-dropdown-item command="pdf_page">导出当前页(.pdf)</el-dropdown-item>
                        <el-dropdown-item command="pdf_selected" :disabled="!selectedCount">导出选中行(.pdf)</el-dropdown-item>
                      </el-dropdown-menu>
                    </template>
                  </el-dropdown>
                  <el-tooltip content="AI 问数" placement="top">
                    <el-button
                      class="wb-mini-btn result-ai-btn"
                      native-type="button"
                      :disabled="running || !pagedRows.length"
                      @click="openResultAiDrawer"
                    >
                      <DIcon name="ai_robot" :size="14" />
                      <span>AI 问数</span>
                    </el-button>
                  </el-tooltip>
                  <el-tooltip content="对比选中行" placement="top">
                    <el-button
                      class="wb-icon-btn c-blue"
                      :icon="View"
                      native-type="button"
                      :disabled="running || selectedCount < 2"
                      aria-label="对比"
                      @click="openRowCompare"
                    />
                  </el-tooltip>
                  <el-tooltip v-if="showRelationalRowActionControls" content="查看表 DDL" placement="top">
                    <el-button class="wb-mini-btn c-slate" native-type="button" :disabled="!resultState.tableName || !dataSourceId" @click="onViewDdl">DDL</el-button>
                  </el-tooltip>
                </div>
              </div>

              <div class="result-toolbar-spacer" />
              <el-dropdown
                v-if="resultState.serverPaginated"
                trigger="click"
                placement="bottom-end"
                @command="onResultQueryModeCommand"
              >
                <el-button
                  class="wb-icon-btn result-query-mode"
                  :class="{ 'is-active': queryMode === 'database' }"
                  native-type="button"
                  data-testid="result-query-mode-trigger"
                  :title="queryMode === 'database' ? '搜索范围：数据库全部数据' : '搜索范围：当前页数据'"
                  aria-label="选择搜索范围"
                >
                  <el-icon class="result-query-mode-icon"><Search /></el-icon>
                </el-button>
                <template #dropdown>
                  <el-dropdown-menu>
                    <el-dropdown-item
                      command="current-page"
                      data-testid="result-query-mode-current-page"
                      :class="{ 'is-active': queryMode === 'current-page' }"
                    >
                      <span>当前页搜索</span>
                      <small>仅筛选已加载数据</small>
                    </el-dropdown-item>
                    <el-dropdown-item
                      command="database"
                      data-testid="result-query-mode-database"
                      :class="{ 'is-active': queryMode === 'database' }"
                    >
                      <span>数据库筛选</span>
                      <small>查询全部数据，可组合条件</small>
                    </el-dropdown-item>
                  </el-dropdown-menu>
                </template>
              </el-dropdown>
              <el-input
                v-if="queryMode === 'current-page'"
                :model-value="search"
                size="small"
                class="result-filter"
                :prefix-icon="resultState.serverPaginated ? undefined : Search"
                clearable
                placeholder="搜索当前页已加载数据"
                @update:model-value="(v: unknown) => emit('update:search', String(v))"
              />
            </div>

            <div v-if="resultState.serverPaginated && queryMode === 'database'" class="result-database-query">
              <div class="result-database-query-head">
                <strong>数据库筛选 / 排序</strong>
                <span>变更后从第 1 页重新查询；值使用参数绑定</span>
                <el-button size="small" native-type="button" @click="addDatabaseFilter">添加条件</el-button>
                <el-button size="small" native-type="button" @click="addDatabaseSort">添加排序</el-button>
                <el-button size="small" type="primary" native-type="button" :loading="fetchingPage" @click="applyDatabaseQuery">应用</el-button>
                <el-button size="small" native-type="button" @click="clearDatabaseQuery">清空</el-button>
              </div>
              <div v-for="(rule, index) in databaseFiltersDraft" :key="rule.id" class="result-database-rule">
                <el-select v-model="rule.conjunction" size="small" class="rule-conjunction" :disabled="index === 0">
                  <el-option label="AND" value="AND" /><el-option label="OR" value="OR" />
                </el-select>
                <el-select v-model="rule.column" size="small" filterable class="rule-column" placeholder="列">
                  <el-option v-for="column in resultState.columns" :key="column.prop" :label="column.label" :value="column.prop" />
                </el-select>
                <el-select v-model="rule.operator" size="small" class="rule-operator" placeholder="操作符">
                  <el-option
                    v-for="item in databaseOperators"
                    :key="item.value"
                    :label="item.label"
                    :value="item.value"
                    :data-testid="`result-database-operator-${item.value}`"
                  />
                </el-select>
                <el-input v-if="!['IS_NULL', 'IS_NOT_NULL'].includes(rule.operator)" v-model="rule.rawValue" size="small" class="rule-value" :placeholder="rule.operator === 'IN' ? '逗号分隔多个值' : '值'" />
                <el-input v-if="rule.operator === 'BETWEEN'" v-model="rule.rawEndValue" size="small" class="rule-value" placeholder="结束值" />
                <el-button link type="danger" native-type="button" @click="databaseFiltersDraft.splice(index, 1)">删除</el-button>
              </div>
              <div v-for="(sortRule, index) in databaseSortsDraft" :key="`sort:${index}`" class="result-database-rule">
                <span class="rule-kind">排序</span>
                <el-select v-model="sortRule.column" size="small" filterable class="rule-column" placeholder="列">
                  <el-option v-for="column in resultState.columns" :key="column.prop" :label="column.label" :value="column.prop" />
                </el-select>
                <el-select v-model="sortRule.direction" size="small" class="rule-operator">
                  <el-option label="升序 ASC" value="ASC" /><el-option label="降序 DESC" value="DESC" />
                </el-select>
                <el-button link type="danger" native-type="button" @click="databaseSortsDraft.splice(index, 1)">删除</el-button>
              </div>
              <el-alert v-if="queryCapabilityReason" type="warning" :closable="false" show-icon :title="queryCapabilityReason" />
              <details v-if="queryPreviewSql" class="result-query-preview">
                <summary>SQL 预览（? 为绑定参数）</summary>
                <pre>{{ queryPreviewSql }}</pre>
              </details>
            </div>

            <div v-if="queryMode === 'current-page' && (activeColumnFilters.length || activeColumnSorts.length)" class="result-query">
              <div v-if="activeColumnFilters.length" class="result-query-line">
                <span class="result-query-label">WHERE</span>
                <div class="result-query-chips">
                  <el-tag
                    v-for="f in activeColumnFilters"
                    :key="`f:${f.key}`"
                    size="small"
                    closable
                    type="info"
                    @close="clearOneFilter(f.key)"
                  >
                    {{ f.title }}={{ f.desc }}
                  </el-tag>
                </div>
                <el-button link native-type="button" class="result-query-clear" @click="clearAllFilters">清空</el-button>
              </div>
              <div v-if="activeColumnSorts.length" class="result-query-line">
                <span class="result-query-label">ORDER BY</span>
                <div class="result-query-chips">
                  <el-tag
                    v-for="s in activeColumnSorts"
                    :key="`s:${s.key}`"
                    size="small"
                    closable
                    type="warning"
                    @close="clearOneSort(s.key)"
                  >
                    {{ s.title }} {{ s.order === 'asc' ? '↑' : '↓' }}
                  </el-tag>
                </div>
                <el-button link native-type="button" class="result-query-clear" @click="clearAllSorts">清空</el-button>
              </div>
            </div>
          </div>
          <div class="result-grid-wrap">
            <!-- Grid view (default) -->
            <DataGrid
              v-if="dataViewMode === 'grid'"
              ref="gridRef"
              class="workbench-table"
              :rows="pagedRows"
              :columns="gridColumns"
              height="100%"
              :sort="sort"
              :persistence-key="persistenceKey"
              :editable="editMode && canUseRelationalRowActions"
              :db-type="dbType"
              :show-floating-filters="showFloatingFilters"
              :show-comment-headers="showCommentHeaders"
              :row-selection="dataGridRowSelection"
              row-key="__vpk"
              show-column-settings
              @selection-changed="onSelectionChanged"
              @cell-contextmenu="(...args: any[]) => emit('cell-contextmenu', ...args)"
              @header-contextmenu="(...args: any[]) => emit('header-contextmenu', ...args)"
              @sort-change="(...args: any[]) => emit('sort-change', ...args)"
              @filter-state-change="onGridFilterStateChange"
              @cell-dblclick="onCellDoubleClick"
              @cell-keydown="onCellKeyDown"
              @cell-value-changed="onCellValueChanged"
            >
              <template #cell="{ row, column }">
                <span v-if="row[column.key] === null || row[column.key] === undefined || row[column.key] === ''" class="cell-null">
                  {{ row[column.key] === '' ? '(empty)' : 'NULL' }}
                </span>
                <span
                  v-else-if="isJsonLike(displayValue(row[column.key]))"
                  class="cell-json"
                  :title="displayValue(row[column.key])"
                >
                  {{ displayValue(row[column.key]) }}
                </span>
                <span
                  v-else-if="displayValue(row[column.key]).length > 60"
                  class="cell-long"
                  :title="displayValue(row[column.key])"
                >
                  {{ displayValue(row[column.key]) }}
                </span>
                <span v-else>{{ displayValue(row[column.key]) }}</span>
              </template>
            </DataGrid>

            <!-- Tree view -->
            <div v-if="dataViewMode === 'tree'" class="result-tree-view">
              <el-tree :data="treeData" :props="{ label: 'label', children: 'children' }" default-expand-all />
            </div>

            <!-- JSON view -->
            <div v-if="dataViewMode === 'json'" class="result-json-view">
              <div class="json-code json-highlighted" v-html="highlightedJsonView" />
            </div>

            <!-- Form view -->
            <div v-if="dataViewMode === 'form'" class="result-form-view">
              <div v-if="pagedRows.length" class="form-container">
                <div class="form-nav">
                  <el-button :icon="ArrowLeft" :disabled="formRowIndex === 0" @click="formRowIndex--">上一条</el-button>
                  <span class="form-nav-info">{{ formRowIndex + 1 }} / {{ pagedRows.length }}</span>
                  <el-button :disabled="formRowIndex >= pagedRows.length - 1" @click="formRowIndex++">下一条<el-icon style="margin-left:4px"><ArrowRight /></el-icon></el-button>
                </div>
                <el-form label-width="140px" size="default" class="form-fields">
                  <el-form-item v-for="col in gridColumns" :key="col.key" :label="col.title">
                    <el-input :model-value="displayValue(pagedRows[formRowIndex][col.key])" readonly />
                  </el-form-item>
                </el-form>
              </div>
              <el-empty v-else description="无数据" />
            </div>

            <!-- Empty overlay for grid view (shows below header so header stays visible) -->
            <div v-if="dataViewMode === 'grid' && !running && !pagedRows.length && !fetchingPage" class="result-grid-empty-overlay">
              <el-icon :size="32" color="var(--text-muted)"><Grid /></el-icon>
              <span>{{ dataOnly ? '无数据' : '执行 SQL 查询以查看结果' }}</span>
            </div>

            <!-- Loading overlay -->
            <div v-if="(running && !pagedRows.length) || fetchingPage" class="result-grid-loading-overlay">
              <el-icon class="is-loading" :size="24"><Loading /></el-icon>
              <span>{{ fetchingPage ? '加载中...' : '正在执行查询...' }}</span>
            </div>
          </div>
          <el-drawer v-model="changesOpen" size="480px" append-to-body direction="rtl" :close-on-click-modal="false">
            <template #header>
              <div class="drawer-head">
                <span class="drawer-head-title">
                  <el-icon :size="16"><Edit /></el-icon>
                  修改预览
                </span>
                <div class="drawer-head-badges" v-if="totalChangeCount">
                  <span v-if="insertedList.length" class="dh-badge is-insert">{{ insertedList.length }} 新增</span>
                  <span v-if="changesList.length" class="dh-badge is-update">{{ changesList.length }} 修改</span>
                  <span v-if="deletedList.length" class="dh-badge is-delete">{{ deletedList.length }} 删除</span>
                </div>
              </div>
            </template>
            <div class="changes-drawer-body">
              <div class="changes-header">
                <div class="changes-summary">
                  <div v-if="insertedList.length" class="summary-badge badge-insert">
                    <el-icon><DocumentAdd /></el-icon>
                    <span>{{ insertedList.length }} 行新增</span>
                  </div>
                  <div v-if="changesList.length" class="summary-badge badge-update">
                    <el-icon><Edit /></el-icon>
                    <span>{{ changesList.length }} 处修改</span>
                  </div>
                  <div v-if="deletedList.length" class="summary-badge badge-delete">
                    <el-icon><Delete /></el-icon>
                    <span>{{ deletedList.length }} 行删除</span>
                  </div>
                </div>
                <div class="changes-actions">
                  <template v-if="!readOnly">
                    <el-button type="primary" size="default" :disabled="!totalChangeCount" :loading="committing" @click="commitChanges">
                      <el-icon><CircleCheckFilled /></el-icon>
                      提交修改
                    </el-button>
                    <el-button size="default" :disabled="!totalChangeCount" @click="onRevertAll">
                      <el-icon><CircleCloseFilled /></el-icon>
                      放弃全部
                    </el-button>
                  </template>
                </div>
              </div>

              <el-empty v-if="!changesList.length && !insertedList.length && !deletedList.length" description="暂无修改" />

              <div v-else class="changes-content">
                <el-card v-if="insertedList.length" class="change-card" shadow="never">
                  <template #header>
                    <div class="card-header">
                      <el-icon class="card-icon icon-insert"><DocumentAdd /></el-icon>
                      <span class="card-title">新增行</span>
                      <el-tag size="small" type="success">{{ insertedList.length }}</el-tag>
                    </div>
                  </template>
                  <el-table :data="insertedList" max-height="200" size="small">
                    <el-table-column prop="rowNo" label="#" width="56" align="center" />
                    <el-table-column prop="summary" label="内容摘要" min-width="400" show-overflow-tooltip />
                  </el-table>
                </el-card>

                <el-card v-if="changesList.length" class="change-card" shadow="never">
                  <template #header>
                    <div class="card-header">
                      <el-icon class="card-icon icon-update"><Edit /></el-icon>
                      <span class="card-title">单元格修改</span>
                      <el-tag size="small" type="warning">{{ changesList.length }}</el-tag>
                    </div>
                  </template>
                  <el-table :data="changesList" max-height="200" size="small">
                    <el-table-column prop="rowNo" label="#" width="56" align="center" />
                    <el-table-column prop="colTitle" label="列" min-width="120" show-overflow-tooltip />
                    <el-table-column prop="oldValue" label="旧值" min-width="180" show-overflow-tooltip />
                    <el-table-column prop="newValue" label="新值" min-width="180" show-overflow-tooltip />
                  </el-table>
                </el-card>

                <el-card v-if="deletedList.length" class="change-card" shadow="never">
                  <template #header>
                    <div class="card-header">
                      <el-icon class="card-icon icon-delete"><Delete /></el-icon>
                      <span class="card-title">删除行</span>
                      <el-tag size="small" type="danger">{{ deletedList.length }}</el-tag>
                    </div>
                  </template>
                  <el-table :data="deletedList" max-height="200" size="small">
                    <el-table-column prop="rowNo" label="#" width="56" align="center" />
                    <el-table-column prop="summary" label="内容摘要" min-width="400" show-overflow-tooltip />
                  </el-table>
                </el-card>

                <el-card v-if="previewSql" class="change-card sql-card" shadow="never">
                  <template #header>
                    <div class="card-header">
                      <el-icon class="card-icon"><Document /></el-icon>
                      <span class="card-title">生成的 SQL</span>
                      <el-button size="small" text @click="copyText(previewSql)">
                        <el-icon><CopyDocument /></el-icon>
                        复制
                      </el-button>
                    </div>
                  </template>
                  <div class="sql-editor-wrap">
                    <MonacoSqlEditor :model-value="previewSql" :read-only="true" :font-size="ui.fontSize" :tab-size="ui.editorTabSize" />
                  </div>
                </el-card>
              </div>
            </div>
          </el-drawer>
          <el-drawer v-model="ddlOpen" size="460px" append-to-body :close-on-click-modal="false">
            <template #header>
              <div class="drawer-head">
                <span class="drawer-head-title">
                  <el-icon :size="16"><Document /></el-icon>
                  {{ resultState.tableName ? `${resultState.tableName} · DDL` : '表 DDL' }}
                </span>
                <div class="drawer-head-actions">
                  <el-button size="small" text :disabled="!ddlText" @click="copyText(ddlText)">
                    <el-icon><CopyDocument /></el-icon>
                  </el-button>
                  <el-button size="small" text :loading="ddlLoading" @click="onViewDdl">
                    <el-icon><Refresh /></el-icon>
                  </el-button>
                </div>
              </div>
            </template>
            <div class="ddl-drawer-body">
              <div v-if="ddlLoading" class="data-tab-status">
                <el-icon class="is-loading" :size="20"><Loading /></el-icon>
                <span>正在加载 DDL…</span>
              </div>
              <el-empty v-else-if="!ddlText" description="暂无 DDL" />
              <div v-else class="ddl-editor-wrap">
                <MonacoSqlEditor :model-value="ddlText" :read-only="true" :font-size="ui.fontSize" :tab-size="ui.editorTabSize" />
              </div>
            </div>
          </el-drawer>
          <div class="result-data-pager">
            <div class="result-pager-right">
              <span class="result-pager-meta" v-if="selectedCount">
                <span class="result-data-selected">选中 {{ selectedCount }} 行</span>
              </span>
              <span class="result-pager-total">
                <template v-if="resultState.serverPaginated">
                  <!-- 总数已知才直接显示「共 N 条」；未知/统计中/失败都只留一个按钮，不再铺"已加载/总数未知"文案 -->
                  <template v-if="isTotalKnownState">{{ totalRowsLabel }}</template>
                </template>
                <template v-else>已加载 {{ filteredTotal.toLocaleString('zh-CN') }} {{ dataRowUnit }}{{ resultState.truncated ? '+' : '' }}</template>
              </span>
              <el-button
                v-if="countingTotal"
                class="wb-mini-btn result-count-btn"
                size="small"
                text
                native-type="button"
                :title="countLabels.cancelCount"
                @click="emit('cancel-count')"
              ><el-icon class="is-loading"><Loading /></el-icon>{{ countLabels.countingTotal }}</el-button>
              <el-button
                v-else-if="canCountTotal"
                class="wb-mini-btn result-count-btn"
                size="small"
                text
                native-type="button"
                :title="resultState.countFailed ? countLabels.countRetry : countLabels.countTotal"
                @click="emit('count-total')"
              >{{ resultState.countFailed ? countLabels.countRetry : countLabels.countTotal }}</el-button>
              <el-select
                :model-value="pageSize"
                size="small"
                class="result-page-size"
                popper-class="wb-theme-dropdown"
                @update:model-value="(v: number) => emit('update:pageSize', Number(v))"
              >
                <el-option v-for="s in [100, 500, 1000, 2000]" :key="s" :label="`${s}/页`" :value="s" />
              </el-select>
              <el-pagination
                small
                background
                layout="prev, pager, next, jumper"
                :page-size="pageSize"
                :current-page="page"
                :total="resultState.serverPaginated ? paginationRowTotal : filteredTotal"
                @update:current-page="(v: number) => emit('update:page', v)"
              />
            </div>
          </div>

        </div>
      </el-tab-pane>

      <el-tab-pane v-if="showStructureTab" label="结构" name="structure">
        <div class="result-data-wrap" :class="{ 'without-toolbar': !showStructureToolbar }">
          <div v-if="showStructureToolbar" class="result-data-toolbar">
            <div class="result-toolbar-row">
              <div class="result-actionbar">
                <template v-if="isStructColumns">
                  <div class="result-action-group">
                    <el-button class="wb-mini-btn" :icon="DocumentChecked" :type="structDirty ? 'primary' : 'default'" native-type="button" @click="saveStruct">保存</el-button>
                    <el-button
                      class="wb-mini-btn"
                      :icon="CircleCloseFilled"
                      :type="structDirty ? 'warning' : 'default'"
                      native-type="button"
                      :disabled="!structDirty"
                      @click="revertStruct"
                      >放弃</el-button
                    >
                    <el-button class="wb-mini-btn" :icon="Plus" type="primary" native-type="button" @click="addStructField">添加字段</el-button>
                    <el-button
                      class="wb-mini-btn"
                      :icon="DocumentAdd"
                      :type="structSelectedCount === 1 ? 'primary' : 'default'"
                      native-type="button"
                      :disabled="structSelectedCount !== 1"
                      @click="insertStructField"
                      >插入字段</el-button
                    >
                    <el-button
                      class="wb-mini-btn"
                      :icon="Minus"
                      :type="structSelectedCount ? 'danger' : 'default'"
                      native-type="button"
                      :disabled="!structSelectedCount"
                      @click="deleteStructFields"
                    >
                      删除字段
                    </el-button>
                  </div>
                  <div class="result-action-divider" />
                  <div class="result-action-group">
                    <el-button
                      class="wb-mini-btn"
                      :icon="Key"
                      :type="structSelectedCount === 1 ? 'primary' : 'default'"
                      native-type="button"
                      :disabled="structSelectedCount !== 1"
                      @click="togglePrimaryKey"
                    >
                      主键
                    </el-button>
                    <el-button
                      class="wb-mini-btn"
                      :icon="Top"
                      :type="structSelectedCount === 1 ? 'primary' : 'default'"
                      native-type="button"
                      :disabled="structSelectedCount !== 1"
                      @click="() => moveStructRow(-1)"
                    >
                      上移
                    </el-button>
                    <el-button
                      class="wb-mini-btn"
                      :icon="Bottom"
                      :type="structSelectedCount === 1 ? 'primary' : 'default'"
                      native-type="button"
                      :disabled="structSelectedCount !== 1"
                      @click="() => moveStructRow(1)"
                    >
                      下移
                    </el-button>
                    <el-button class="wb-mini-btn" :icon="Document" type="primary" native-type="button" @click="openStructSql">SQL 预览</el-button>
                  </div>
                </template>

                <template v-else-if="isStructIndexes">
                  <div class="result-action-group">
                    <el-button class="wb-mini-btn" :icon="DocumentChecked" :type="indexDirty ? 'primary' : 'default'" native-type="button" @click="saveIndexes">保存</el-button>
                    <el-button
                      class="wb-mini-btn"
                      :icon="CircleCloseFilled"
                      :type="indexDirty ? 'warning' : 'default'"
                      native-type="button"
                      :disabled="!indexDirty"
                      @click="revertIndexes"
                      >放弃</el-button
                    >
                    <el-button class="wb-mini-btn" :icon="Plus" type="primary" native-type="button" @click="addIndex">添加索引</el-button>
                    <el-button
                      class="wb-mini-btn"
                      :icon="Minus"
                      :type="indexSelectedCount ? 'danger' : 'default'"
                      native-type="button"
                      :disabled="!indexSelectedCount"
                      @click="deleteIndexes"
                    >
                      删除索引
                    </el-button>
                  </div>
                  <div class="result-action-divider" />
                  <div class="result-action-group">
                    <el-button class="wb-mini-btn" :icon="Document" type="primary" native-type="button" @click="openStructSql">SQL 预览</el-button>
                  </div>
                </template>

                <template v-else-if="isStructForeignKeys">
                  <div class="result-action-group">
                    <el-button class="wb-mini-btn" :icon="DocumentChecked" :type="fkDirty ? 'primary' : 'default'" native-type="button" @click="saveForeignKeys">保存</el-button>
                    <el-button
                      class="wb-mini-btn"
                      :icon="CircleCloseFilled"
                      :type="fkDirty ? 'warning' : 'default'"
                      native-type="button"
                      :disabled="!fkDirty"
                      @click="revertForeignKeys"
                      >放弃</el-button
                    >
                    <el-button class="wb-mini-btn" :icon="Plus" type="primary" native-type="button" @click="addForeignKey">添加外键</el-button>
                    <el-button
                      class="wb-mini-btn"
                      :icon="Minus"
                      :type="fkSelectedCount ? 'danger' : 'default'"
                      native-type="button"
                      :disabled="!fkSelectedCount"
                      @click="deleteForeignKeys"
                    >
                      删除外键
                    </el-button>
                  </div>
                  <div class="result-action-divider" />
                  <div class="result-action-group">
                    <el-button class="wb-mini-btn" :icon="Document" type="primary" native-type="button" @click="openStructSql">SQL 预览</el-button>
                  </div>
                </template>
              </div>
            </div>
          </div>

          <DataGrid
            v-if="isStructColumns"
            ref="structGridRef"
            :columns="structGridColumns"
            :rows="structRows"
            row-key="__rid"
            :row-selection="structureRowSelection"
            :editable="!isReadonlyStructure"
            :persistence-key="`${persistenceKey}:struct:columns`"
            @selection-changed="onStructSelectionChanged"
            @cell-value-changed="onStructCellValueChanged"
          />

          <DataGrid
            v-else-if="isStructIndexes"
            ref="indexGridRef"
            :columns="indexGridColumns"
            :rows="indexRows"
            row-key="__rid"
            :row-selection="structureRowSelection"
            :editable="!isReadonlyStructure"
            :persistence-key="`${persistenceKey}:struct:indexes`"
            @selection-changed="onIndexSelectionChanged"
            @cell-value-changed="onIndexCellValueChanged"
          />

          <DataGrid
            v-else-if="isStructForeignKeys"
            ref="fkGridRef"
            :columns="fkGridColumns"
            :rows="fkRows"
            row-key="__rid"
            :row-selection="structureRowSelection"
            :editable="!isReadonlyStructure"
            :persistence-key="`${persistenceKey}:struct:foreignKeys`"
            @selection-changed="onFkSelectionChanged"
            @cell-value-changed="onFkCellValueChanged"
          />

          <div v-else class="result-empty-hint">
            请选择左侧 “列/索引/外键/分区” 以查看对应结构信息
          </div>

          <el-drawer v-model="structSqlOpen" size="480px" append-to-body :close-on-click-modal="false">
            <template #header>
              <div class="drawer-head">
                <span class="drawer-head-title">
                  <el-icon :size="16"><Document /></el-icon>
                  SQL 预览
                </span>
                <el-button size="small" text @click="copyText(structPreviewText)">
                  <el-icon><CopyDocument /></el-icon>
                </el-button>
              </div>
            </template>
            <div class="drawer-sql-body">
              <MonacoSqlEditor :model-value="structPreviewText" :read-only="true" :font-size="ui.fontSize" :tab-size="ui.editorTabSize" />
            </div>
          </el-drawer>
        </div>
      </el-tab-pane>

      <el-tab-pane v-if="showDbObjectTab" label="DDL" name="ddl">
        <div class="result-data-wrap">
          <div class="result-data-toolbar">
            <div class="result-toolbar-row">
              <div class="result-actionbar">
                <div class="result-action-group">
                  <el-button class="wb-mini-btn" :icon="DocumentChecked" :type="dbObjectDirty ? 'primary' : 'default'" native-type="button" :disabled="isReadonlyDbObject || !dbObjectDirty" @click="saveDbObjectDdl"
                    >保存</el-button
                  >
                  <el-button
                    class="wb-mini-btn"
                    :icon="CircleCloseFilled"
                    :type="dbObjectDirty ? 'warning' : 'default'"
                    native-type="button"
                    :disabled="isReadonlyDbObject || !dbObjectDirty"
                    @click="revertDbObjectDdl"
                    >放弃</el-button
                  >
                  <el-button class="wb-mini-btn" :icon="Refresh" :type="running ? 'default' : 'primary'" native-type="button" :disabled="running" @click="refreshDbObjectDdl"
                    >刷新</el-button
                  >
                </div>
                <div class="result-action-divider" />
                <div class="result-action-group">
                  <el-button class="wb-mini-btn" :icon="CopyDocument" native-type="button" @click="copyText(dbObjectText)">复制</el-button>
                  <el-button class="wb-mini-btn" :icon="Document" type="primary" native-type="button" @click="openDbObjectSql">SQL 预览</el-button>
                </div>
              </div>
              <div class="result-toolbar-spacer" />
              <div class="result-data-count">
                {{ dbObjectTitle }}
              </div>
            </div>
          </div>

          <div class="result-ddl-editor">
            <MonacoSqlEditor v-model="dbObjectText" :read-only="isReadonlyDbObject" :font-size="ui.fontSize" :tab-size="ui.editorTabSize" />
          </div>

          <el-drawer v-model="dbObjectSqlOpen" size="480px" append-to-body :close-on-click-modal="false">
            <template #header>
              <div class="drawer-head">
                <span class="drawer-head-title">
                  <el-icon :size="16"><Document /></el-icon>
                  SQL 预览
                </span>
                <el-button size="small" text @click="copyText(dbObjectText)">
                  <el-icon><CopyDocument /></el-icon>
                </el-button>
              </div>
            </template>
            <div class="drawer-sql-body">
              <MonacoSqlEditor :model-value="dbObjectText" :read-only="true" :font-size="ui.fontSize" :tab-size="ui.editorTabSize" />
            </div>
          </el-drawer>
        </div>
      </el-tab-pane>

      <el-tab-pane label="控制台" name="console">
        <div class="msg-wrap">
          <div class="msg-toolbar">
            <el-input
              v-model="consoleKeyword"
              size="small"
              class="msg-filter"
              clearable
              placeholder="搜索 SQL..."
              @clear="() => { consolePage = 1; loadConsoleHistory() }"
              @keyup.enter="() => { consolePage = 1; loadConsoleHistory() }"
            />
            <el-select v-model="consoleStatus" size="small" class="msg-select" placeholder="状态" clearable @change="() => { consolePage = 1; loadConsoleHistory() }">
              <el-option label="成功" :value="1" />
              <el-option label="失败" :value="0" />
            </el-select>
            <el-date-picker
              v-model="consoleDateRange"
              type="daterange"
              size="small"
              class="msg-date-range"
              range-separator="至"
              start-placeholder="开始"
              end-placeholder="结束"
              value-format="YYYY-MM-DDTHH:mm:ss"
              @change="() => { consolePage = 1; loadConsoleHistory() }"
            />
            <el-segmented
              v-model="consoleScope"
              size="small"
              :options="[
                { label: '当前连接', value: 'current' },
                { label: '全部', value: 'all' }
              ]"
              @change="() => { consolePage = 1; loadConsoleHistory() }"
            />
            <span class="msg-count">{{ consoleTotal.toLocaleString('zh-CN') }} 条</span>
            <span v-if="consoleSelectedCount" class="msg-selected">已选 {{ consoleSelectedCount }}</span>
            <div class="msg-actions">
              <el-dropdown trigger="click" @command="onExportConsole">
                <el-button size="small" :disabled="!consoleRecords.length">导出</el-button>
                <template #dropdown>
                  <el-dropdown-menu>
                    <el-dropdown-item command="csv_all">CSV（全部）</el-dropdown-item>
                    <el-dropdown-item command="csv_selected" :disabled="!consoleSelectedCount">CSV（选中）</el-dropdown-item>
                    <el-dropdown-item command="json_all">JSON（全部）</el-dropdown-item>
                    <el-dropdown-item command="json_selected" :disabled="!consoleSelectedCount">JSON（选中）</el-dropdown-item>
                  </el-dropdown-menu>
                </template>
              </el-dropdown>
              <el-button size="small" :icon="Refresh" @click="loadConsoleHistory">刷新</el-button>
            </div>
          </div>

          <div v-if="running && runningLog" class="console-running-card">
            <div class="console-running-header">
              <span class="r-running-dot" />
              <span class="console-running-title">正在执行</span>
              <span class="console-running-meta">{{ runningLog.connectionName || '-' }} / {{ runningLog.database || '-' }}</span>
              <span class="console-running-meta">{{ formatTimeShort(runningLog.startedAt) }}</span>
            </div>
            <div class="console-running-sql">{{ runningLog.sqlPreview || runningLog.sql }}</div>
          </div>

          <DataGrid
            ref="consoleGridRef"
            class="workbench-table"
            :rows="consoleRecords"
            :columns="consoleColumns"
            height="100%"
            row-key="id"
            :quick-filter-text="consoleKeyword"
            :persistence-key="`workbench-console-log`"
            show-column-settings
            @selection-changed="onConsoleSelectionChanged"
          >
            <template #cell="{ row, column }">
              <template v-if="column.key === 'status'">
                <span :class="['log-status', row.status === 1 ? 'log-success' : 'log-error']">{{ row.status === 1 ? '成功' : '失败' }}</span>
              </template>
              <template v-else-if="column.key === 'createTime'">
                <span class="log-mono">{{ row.createTime || '-' }}</span>
              </template>
              <template v-else-if="column.key === 'executionTime'">
                <span class="log-mono">{{ formatConsoleElapsed(row.executionTime) }}</span>
              </template>
              <template v-else-if="column.key === 'rowCount'">
                <span class="log-mono">{{ row.rowCount ?? '-' }}</span>
              </template>
              <template v-else-if="column.key === 'sqlContent'">
                <span class="log-sql" :title="String(row.sqlContent || '')">{{ row.sqlContent || '' }}</span>
              </template>
              <template v-else-if="column.key === 'errorMessage'">
                <span class="log-err" :title="String(row.errorMessage || '')">{{ row.errorMessage || '' }}</span>
              </template>
              <template v-else-if="column.key === 'actions'">
                <div class="log-actions">
                  <el-button link native-type="button" @click="openConsoleDetail(row)">查看</el-button>
                  <el-button link native-type="button" @click="copyText(String(row.sqlContent || ''))">复制SQL</el-button>
                  <el-button link native-type="button" @click="emit('open-sql', String(row.sqlContent || ''))">打开</el-button>
                  <el-button link native-type="button" @click="emit('run-sql', String(row.sqlContent || ''))">重跑</el-button>
                </div>
              </template>
              <template v-else>
                {{ displayValue(row[column.key]) }}
              </template>
            </template>
          </DataGrid>

          <div v-if="consoleTotal > consolePageSize" class="history-pagination">
            <el-pagination
              size="small"
              :current-page="consolePage"
              :page-size="consolePageSize"
              :total="consoleTotal"
              layout="prev, pager, next"
              @current-change="(p: number) => { consolePage = p; loadConsoleHistory() }"
            />
          </div>

          <el-empty v-if="!consoleRecords.length && !consoleLoading" description="暂无执行历史" />
        </div>

        <el-drawer v-model="consoleDetailOpen" size="480px" append-to-body :close-on-click-modal="false">
          <template #header>
            <div class="drawer-head" v-if="activeConsoleRow">
              <span class="drawer-head-title">
                <span :class="['log-status-chip', activeConsoleRow.status === 1 ? 'is-success' : 'is-error']">
                  {{ activeConsoleRow.status === 1 ? '成功' : '失败' }}
                </span>
                执行详情
              </span>
              <div class="drawer-head-actions">
                <el-button size="small" text @click="emit('open-sql', activeConsoleRow.sqlContent)">打开</el-button>
                <el-button size="small" text type="primary" @click="emit('run-sql', activeConsoleRow.sqlContent)">重跑</el-button>
              </div>
            </div>
          </template>
          <div v-if="activeConsoleRow" class="log-detail">
            <div class="log-detail-meta-row">
              <span class="ld-meta"><el-icon :size="12"><Timer /></el-icon>{{ activeConsoleRow.createTime || '-' }}</span>
              <span class="ld-meta"><el-icon :size="12"><Timer /></el-icon>{{ formatConsoleElapsed(activeConsoleRow.executionTime) }}</span>
              <span class="ld-meta">rows: {{ activeConsoleRow.rowCount ?? '-' }}</span>
              <span v-if="activeConsoleRow.dataSourceName" class="ld-meta">{{ activeConsoleRow.dataSourceName }}</span>
              <span v-if="activeConsoleRow.databaseName" class="ld-meta">{{ activeConsoleRow.databaseName }}</span>
            </div>
            <div class="log-detail-actions-row">
              <el-button size="small" text @click="copyText(activeConsoleRow.sqlContent)">
                <el-icon><CopyDocument /></el-icon>复制 SQL
              </el-button>
              <el-button v-if="activeConsoleRow.errorMessage" size="small" text type="danger" @click="copyText(activeConsoleRow.errorMessage || '')">
                <el-icon><CopyDocument /></el-icon>复制错误
              </el-button>
            </div>
            <div v-if="activeConsoleRow.errorMessage" class="log-detail-block log-detail-error">
              <div class="log-detail-title">错误</div>
              <pre class="log-detail-pre">{{ activeConsoleRow.errorMessage }}</pre>
            </div>
            <div class="log-detail-block log-detail-sql-block">
              <div class="log-detail-title">SQL</div>
              <div class="log-detail-editor">
                <MonacoSqlEditor :model-value="activeConsoleRow.sqlContent" :read-only="true" :font-size="ui.fontSize" :tab-size="ui.editorTabSize" />
              </div>
            </div>
          </div>
        </el-drawer>
      </el-tab-pane>

    </el-tabs>
  </div>

  <!-- 结果集 AI 问数抽屉 -->
  <ResultAiDrawer
    v-model="resultAiDrawerVisible"
    :context="resultAiContext"
    :answer="resultAiAnswer"
    :error="resultAiError"
    :loading="resultAiLoading"
    :next-query-candidates="resultAiNextQueryCandidates"
    :next-query-loading="resultAiNextQueryLoading"
    @result-ai-submit="onResultAiSubmit"
    @generate-next-query="onResultAiNextQuery"
    @copy="onResultAiCopy"
    @open-sql="onResultAiOpenSql"
    @open-next-sql="onResultAiOpenNextSql"
  />

  <RowCompareDialog
    v-model:visible="rowCompareVisible"
    :rows="rowCompareRows"
    :columns="gridColumns"
    :key-columns="resultState.primaryKeyColumns"
  />

  <!-- 导入预览确认对话框 -->
  <el-dialog
    v-model="importPreviewVisible"
    title="导入预览"
    width="720px"
    :close-on-click-modal="false"
    destroy-on-close
    class="import-preview-dialog"
  >
    <div class="ip-meta">
      <span>文件: <b>{{ importPreviewFileName }}</b></span>
      <span>共 {{ importPreviewRows.length.toLocaleString('zh-CN') }} 行</span>
      <span>共 {{ importPreviewColumns.length }} 列</span>
    </div>
    <el-table :data="importPreviewRows.slice(0, 50)" border size="small" max-height="360" class="ip-table">
      <el-table-column type="index" width="50" label="#" />
      <el-table-column
        v-for="col in importPreviewColumns"
        :key="col.prop"
        :prop="col.prop"
        :label="col.label"
        min-width="100"
        show-overflow-tooltip
      />
    </el-table>
    <p v-if="importPreviewRows.length > 50" class="ip-more">仅显示前 50 行，确认后将导入全部 {{ importPreviewRows.length.toLocaleString('zh-CN') }} 行数据</p>

    <template #footer>
      <div class="dlg-footer">
        <div></div>
        <div class="dlg-footer-right">
          <el-button class="dlg-btn" @click="cancelImport">取消</el-button>
          <el-button type="primary" class="dlg-btn" @click="confirmImport">确认导入</el-button>
        </div>
      </div>
    </template>
  </el-dialog>
</template>

<script setup lang="ts">
import { computed, getCurrentInstance, nextTick, ref, watch } from 'vue'
import { useRouter } from 'vue-router'
import {
  Bottom,
  ArrowDown,
  ArrowLeft,
  ArrowRight,
  Brush,
  CircleCheckFilled,
  CircleCloseFilled,
  Close,
  WarningFilled,
  CopyDocument,
  Delete,
  Document,
  DocumentAdd,
  DocumentChecked,
  Download,
  Edit,
  ChatDotRound,
  Lock,
  Unlock,
  Grid,
  Setting,
  Key,
  Loading,
  Minus,
  Plus,
  Refresh,
  Search,
  Timer,
  Top,
  Upload,
  View
} from '@element-plus/icons-vue'
import { ElMessage, ElMessageBox } from 'element-plus'
import DataGrid from '../datagrid/DataGrid.vue'
import MonacoSqlEditor from '../editor/MonacoSqlEditor.vue'
import DIcon from '../DIcon.vue'
import ResultAiDrawer from './ResultAiDrawer.vue'
import RowCompareDialog from './RowCompareDialog.vue'
import type { DataGridColumn, DataGridSortState } from '../datagrid/types'
import type { QueryResultRun, ResultDatabaseFilter, ResultDatabaseSort, ResultQueryMode } from '../../types/workbench'
import { buildAiContextSnapshot } from '../../types/ai-context'
import type { AiContextSnapshot } from '../../types/ai-context'
import { useDatabaseCapabilitiesStore } from '../../stores/databaseCapabilities'
import { useUiStore } from '../../stores/ui'
import type { RunningLogItem } from '../../stores/workbench'
import { searchSqlHistory, type SqlHistoryItem, type TotalState } from '../../api/sql'
import { formatTotalLabel, isTotalKnown, paginationTotal, type TotalLabelState } from '../../utils/workbench/resultTotal'
import { resolveResultEditCapability } from '../../utils/workbench/resultEditability'
import { createResultAiRequestRegistry } from '../../utils/resultAiRequest'
import { postgresBooleanLiteral } from '../../utils/sqlBooleanDialect'
import {
  createDataExportTask,
  downloadDataExportFile,
  estimateDataExport,
  getDataExportTask,
  type DataExportFormat,
  type DataExportRequest
} from '../../api/data-export'
import { publishAppNotification } from '../../notifications/events'
import { q as ddlQ, isMySQLFamily, isPGFamily } from '../../utils/ddlGenerator'
import { needsSchemaSelector } from '../../utils/dbSchemaStrategy'
import { isWorkbenchResultReadOnlyDbType } from '../../utils/workbenchHelpers'
import { generateInsertSql, generateUpdateSqlsFromChanges, generateDeleteSql, type CellChange } from '../../utils/dmlGenerator'
import { exportTableDdl } from '../../api/metadata'
import { saveBlob as saveBlobFile } from '../../utils/fileDownload'
import { formatResultGrid } from '../../features/export/resultGridAdapter'
import * as XLSX from 'xlsx'
import Prism from 'prismjs'
import 'prismjs/components/prism-json'
import 'prismjs/themes/prism-tomorrow.css'

type WorkbenchResultKind = 'grid' | 'code'

type WorkbenchResultViewType = 'data' | 'meta' | 'dbObject'
type WorkbenchResultDataKind = 'relational' | 'mongo' | 'redis' | 'nosql'
type WorkbenchTableMetaKey = 'columns' | 'indexes' | 'foreign keys' | 'partitions'
type WorkbenchDbObjectKind = 'view' | 'function' | 'procedure' | 'trigger' | 'query'

interface WorkbenchBrowserResult {
  breadcrumb: string
  subtitle?: string
  truncated?: boolean
  maxRows?: number
  kind: WorkbenchResultKind
  viewType?: WorkbenchResultViewType
  dataKind?: WorkbenchResultDataKind
  dbName?: string
  tableKey?: string
  metaKey?: WorkbenchTableMetaKey
  objectKind?: WorkbenchDbObjectKind
  objectName?: string
  columns: { prop: string; label: string; width?: number; minWidth?: number; dataType?: string }[]
  rows: Record<string, unknown>[]
  code?: string
  totalRows?: number
  totalState?: TotalState
  /** 统计失败（区别于用户主动取消），页脚据此提供重试入口 */
  countFailed?: boolean
  serverPaginated?: boolean
  paginationSql?: string
  tableName?: string
  primaryKeyColumns?: string[]
  columnMeta?: Record<string, { nullable?: boolean; maxLength?: number; dataType?: string; comment?: string; autoIncrement?: boolean }>
  readOnly?: boolean
  committing?: boolean
  sqlType?: string
}

const props = defineProps<{
  running: boolean
  lastExecution?: {
    success: boolean
    elapsedMs: number
    rowCount: number
    finishedAt: number
    error?: string
  } | null
  runningLog?: RunningLogItem | null
  resultState: WorkbenchBrowserResult
  resultSets?: WorkbenchBrowserResult[]
  activeResultSetIndex?: number
  /** 结果运行标签（每次执行一个），与多结果集标签是两层不同的概念 */
  resultRuns?: QueryResultRun[]
  activeResultRunId?: string
  modelValue: string
  showDataTab: boolean
  showTableListTab: boolean
  dataOnly?: boolean
  search: string
  displayedRowTotal: number
  rawRowTotal: number
  /** 总数文案与分页器 total 的输入，未传时按"精确总数 = displayedRowTotal"兜底 */
  totalLabelState?: TotalLabelState
  /** 总数未知或统计失败，可以手动统计 */
  canCountTotal?: boolean
  /** 统计进行中 */
  countingTotal?: boolean
  pagedRows: Record<string, unknown>[]
  gridColumns: DataGridColumn[]
  sort?: DataGridSortState
  persistenceKey: string
  filteredTotal: number
  page: number
  pageSize: number
  tableRows: Array<Record<string, unknown>>

  fetchingPage?: boolean
  dbType?: string
  dataViewMode: 'grid' | 'tree' | 'json' | 'form'
  dataSourceId?: number
  databaseName?: string
  schemaName?: string
  readOnly?: boolean
  committing?: boolean
  aiFixLoading?: boolean
  aiFixResult?: { fixedSql?: string; reason?: string } | null
  resultAiQuestionHandler?: (payload: { question: string; context: Readonly<AiContextSnapshot> }) => string | Promise<string>
  resultAiNextQueryHandler?: (payload: { intent: string; context: Readonly<AiContextSnapshot> }) => Promise<Array<{ sql: string; explanation?: string }> | null>
  queryMode?: ResultQueryMode
  databaseFilters?: ResultDatabaseFilter[]
  databaseSorts?: ResultDatabaseSort[]
  queryPreviewSql?: string
  queryCapabilityReason?: string
}>()

const emit = defineEmits<{
  (e: 'update:modelValue', v: string): void
  (e: 'update:search', v: string): void
  (e: 'update:queryMode', v: ResultQueryMode): void
  (e: 'apply-database-query', payload: { filters: ResultDatabaseFilter[]; sorts: ResultDatabaseSort[] }): void
  (e: 'clear-database-query'): void
  (e: 'update:page', v: number): void
  (e: 'update:pageSize', v: number): void
  (e: 'count-total'): void
  (e: 'cancel-count'): void
  (e: 'update:dataViewMode', v: 'grid' | 'tree' | 'json' | 'form'): void
  (e: 'update:activeResultSetIndex', v: number): void
  (e: 'update:activeResultRunId', v: string): void
  (e: 'close-result-run', runId: string): void
  (e: 'close-other-result-runs', runId: string): void
  (e: 'close-right-result-runs', runId: string): void
  (e: 'toggle-pin-result-run', runId: string): void
  (e: 'cell-contextmenu', ...args: any[]): void
  (e: 'cell-dblclick', payload: { rowIndex: number; row: Record<string, unknown>; colProp: string; colLabel: string; value: unknown }): void
  (e: 'header-contextmenu', ...args: any[]): void
  (e: 'sort-change', ...args: any[]): void
  (e: 'delete-rows', rows: Record<string, unknown>[]): void
  (e: 'refresh'): void
  (e: 'insert-row'): void
  (e: 'duplicate-rows', rows: Record<string, unknown>[]): void
  (e: 'commit-changes', payload: { updates: Array<{ row: Record<string, unknown>; colKey: string; oldValue: unknown; newValue: unknown }>; inserts: Record<string, unknown>[]; deletes: Record<string, unknown>[] }): void
  (e: 'revert-inserts'): void
  (e: 'import-result', payload: { columns: WorkbenchBrowserResult['columns']; rows: Record<string, unknown>[] }): void
  (e: 'save-table-structure', payload: { dbName?: string; tableKey?: string; rows: Record<string, unknown>[]; sql?: string }): void
  (e: 'apply-dbobject-ddl', payload: { dbName?: string; objectKind?: WorkbenchDbObjectKind; objectName?: string; ddl: string }): void
  (e: 'refresh-dbobject-ddl', payload: { dbName?: string; objectKind?: WorkbenchDbObjectKind; objectName?: string }): void
  (e: 'open-sql', sql: string, context?: Readonly<AiContextSnapshot>): void
  (e: 'run-sql', sql: string): void
  (e: 'ai-fix'): void
  (e: 'apply-ai-fix', fixedSql: string): void
  (e: 'ai-question', payload: { question: string; context: Readonly<AiContextSnapshot> }): void
}>()

const aiFixExpanded = ref(true)

// JSON 视图高亮
const highlightedJsonView = computed(() => {
  if (props.dataViewMode !== 'json') return ''
  const jsonText = JSON.stringify(props.pagedRows, null, 2)
  // 限制大 JSON 的高亮渲染，避免性能问题
  if (jsonText.length > 100_000) {
    return jsonText // 超过 100KB 不高亮，返回纯文本
  }
  try {
    return Prism.highlight(jsonText, Prism.languages.json, 'json')
  } catch {
    return jsonText // 高亮失败时降级为纯文本
  }
})

const queryMode = computed<ResultQueryMode>(() => props.queryMode || 'current-page')
function onResultQueryModeCommand(mode: ResultQueryMode) {
  emit('update:queryMode', mode)
}
type DatabaseFilterDraft = ResultDatabaseFilter & { rawValue: string; rawEndValue: string }
const databaseFiltersDraft = ref<DatabaseFilterDraft[]>([])
const databaseSortsDraft = ref<ResultDatabaseSort[]>([])
let databaseFilterSequence = 0
const databaseOperators = [
  { label: '等于', value: 'EQ' }, { label: '不等于', value: 'NE' },
  { label: '包含', value: 'CONTAINS' }, { label: '开头是', value: 'STARTS_WITH' },
  { label: '结尾是', value: 'ENDS_WITH' }, { label: '大于', value: 'GT' },
  { label: '大于等于', value: 'GTE' }, { label: '小于', value: 'LT' },
  { label: '小于等于', value: 'LTE' }, { label: '范围', value: 'BETWEEN' },
  { label: '列表 IN', value: 'IN' }, { label: '为空', value: 'IS_NULL' },
  { label: '不为空', value: 'IS_NOT_NULL' }
] as const

function filterValueText(value: unknown): string {
  return value == null ? '' : String(value)
}

watch(() => props.databaseFilters, filters => {
  databaseFiltersDraft.value = (filters || []).map(rule => ({
    ...rule,
    rawValue: rule.operator === 'IN' ? (rule.values || []).join(', ') : filterValueText(rule.value),
    rawEndValue: filterValueText(rule.endValue)
  }))
}, { immediate: true, deep: true })
watch(() => props.databaseSorts, sorts => {
  databaseSortsDraft.value = (sorts || []).map(sort => ({ ...sort }))
}, { immediate: true, deep: true })

function addDatabaseFilter() {
  const column = props.resultState.columns[0]?.prop || ''
  databaseFiltersDraft.value.push({
    id: `db-filter-${Date.now()}-${++databaseFilterSequence}`,
    column,
    operator: 'CONTAINS',
    conjunction: 'AND',
    rawValue: '',
    rawEndValue: ''
  })
}

function addDatabaseSort() {
  const column = props.resultState.columns[0]?.prop || ''
  databaseSortsDraft.value.push({ column, direction: 'ASC' })
}

function applyDatabaseQuery() {
  const filters: ResultDatabaseFilter[] = databaseFiltersDraft.value.map(rule => {
    const { rawValue, rawEndValue, ...base } = rule
    if (rule.operator === 'IN') {
      return { ...base, values: rawValue.split(',').map(v => v.trim()).filter(Boolean), value: undefined, endValue: undefined }
    }
    if (rule.operator === 'IS_NULL' || rule.operator === 'IS_NOT_NULL') {
      return { ...base, value: undefined, endValue: undefined, values: undefined }
    }
    if (rule.operator === 'BETWEEN') {
      return { ...base, value: rawValue, endValue: rawEndValue, values: undefined }
    }
    return { ...base, value: rawValue, endValue: undefined, values: undefined }
  })
  emit('apply-database-query', { filters, sorts: databaseSortsDraft.value.map(sort => ({ ...sort })) })
}

function clearDatabaseQuery() {
  databaseFiltersDraft.value = []
  databaseSortsDraft.value = []
  emit('clear-database-query')
}

const resultSets = computed(() => props.resultSets || [])
const hasResultSets = computed(() => resultSets.value.length > 1)

/* ========= 结果运行标签 ========= */
const resultRuns = computed(() => props.resultRuns || [])
/** 只有一个运行时不占用垂直空间，行为与改造前一致 */
const hasResultRuns = computed(() => resultRuns.value.length > 1)
const showResultTabsStrip = computed(() => hasResultRuns.value || hasResultSets.value)

const RESULT_RUN_STATUS_TEXT: Record<QueryResultRun['status'], string> = {
  running: '执行中',
  success: '成功',
  error: '失败',
  cancelled: '已取消',
  timed_out: '已超时'
}

function resultRunStatusText(run: QueryResultRun) {
  return RESULT_RUN_STATUS_TEXT[run.status] || run.status
}

function formatResultRunTime(ts?: number) {
  if (!ts) return '-'
  const d = new Date(ts)
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`
}

/** tooltip：SQL 摘要 / 数据库 / 执行时间 / 行数 / 状态，不含连接串与密码 */
function resultRunTooltip(run: QueryResultRun) {
  const lines = [`${run.title}（${resultRunStatusText(run)}）`]
  if (run.sqlPreview) lines.push(run.sqlPreview)
  if (run.database) lines.push(`数据库：${run.database}`)
  lines.push(`开始：${formatResultRunTime(run.startedAt)}`)
  if (typeof run.elapsedMs === 'number') lines.push(`耗时：${run.elapsedMs} ms`)
  if (typeof run.rowCount === 'number') lines.push(`行数：${run.rowCount}`)
  if (run.error) lines.push(`错误：${run.error}`)
  return lines.join('\n')
}

const runMenuVisible = ref(false)
const runMenuRunId = ref('')
const runMenuStyle = ref<Record<string, string>>({ left: '0px', top: '0px' })
const runMenuRun = computed(() => resultRuns.value.find(r => r.id === runMenuRunId.value) || null)
const runMenuIndex = computed(() => resultRuns.value.findIndex(r => r.id === runMenuRunId.value))

function openResultRunMenu(e: MouseEvent, run: QueryResultRun) {
  runMenuRunId.value = run.id
  runMenuStyle.value = { left: `${e.clientX}px`, top: `${e.clientY}px` }
  runMenuVisible.value = true
}

function closeResultRunMenu() {
  runMenuVisible.value = false
  runMenuRunId.value = ''
}

function emitResultRunMenu(action: 'close' | 'closeOthers' | 'closeRight' | 'pin') {
  const run = runMenuRun.value
  closeResultRunMenu()
  if (!run) return
  if (action === 'close') emit('close-result-run', run.id)
  else if (action === 'closeOthers') emit('close-other-result-runs', run.id)
  else if (action === 'closeRight') emit('close-right-result-runs', run.id)
  else emit('toggle-pin-result-run', run.id)
}
const databaseCapabilities = useDatabaseCapabilitiesStore()
const isStandaloneCodeResult = computed(() => props.resultState.kind === 'code' && props.resultState.viewType !== 'dbObject')
const normalizedDbType = computed(() => String(props.dbType || '').toUpperCase().replace(/[\s_-]+/g, ''))
const isReadOnlyResultContext = computed(() => Boolean(
  props.readOnly ||
  props.resultState.readOnly ||
  isWorkbenchResultReadOnlyDbType(props.dbType, {
    hasSnapshot: databaseCapabilities.hasSnapshot,
    tableDataEditSupported: databaseCapabilities.supports(props.dbType, 'tableDataEdit'),
  })
))
const isReadonlyMetaResult = computed(() => isReadOnlyResultContext.value && props.resultState.viewType === 'meta')
const dataKind = computed<WorkbenchResultDataKind>(() => {
  if (props.resultState.dataKind) return props.resultState.dataKind
  if (normalizedDbType.value.includes('MONGODB')) return 'mongo'
  if (normalizedDbType.value === 'REDIS') return 'redis'
  return 'relational'
})
const isNoSqlDataResult = computed(() => props.resultState.viewType === 'data' && dataKind.value !== 'relational')
const editCapability = computed(() => resolveResultEditCapability({
  viewType: props.resultState.viewType,
  dataKind: dataKind.value,
  readOnly: isReadOnlyResultContext.value,
  tableName: props.resultState.tableName,
  primaryKeyColumns: props.resultState.primaryKeyColumns,
  resultColumns: props.resultState.columns.map(column => column.prop)
}))
const dataTabLabel = computed(() => {
  if (dataKind.value === 'redis') return '键值'
  if (dataKind.value === 'mongo') return '文档'
  if (dataKind.value === 'nosql') return '数据'
  return '数据'
})
const dataRowUnit = computed(() => {
  if (dataKind.value === 'redis') return '项'
  if (dataKind.value === 'mongo') return '条文档'
  return '条'
})

const appInstance = getCurrentInstance()

/** 取 i18n 文案；没装 i18n（部分单测直接挂载组件）或 key 缺失时退回给定的中文字面量。 */
function translateOr(key: string, fallback: string): string {
  const translate = appInstance?.appContext.config.globalProperties.$t as ((k: string) => string) | undefined
  if (typeof translate !== 'function') return fallback
  try {
    const text = translate(key)
    return text && text !== key ? text : fallback
  } catch {
    return fallback
  }
}

/**
 * 总数文案的输入。
 *
 * 上层没传（客户端分页、NoSQL 等路径）时按"过滤后的行数就是精确总数"兜底，
 * 保持原有页脚行为不变。
 */
const resolvedTotalLabelState = computed<TotalLabelState>(() =>
  props.totalLabelState ?? {
    totalRows: props.filteredTotal,
    totalState: 'exact',
    loadedRows: props.filteredTotal
  }
)

/** 服务端分页页脚文案；仅在总数已知时显示"共 N 条"，未知时不拿已加载行数冒充总数。 */
const totalRowsLabel = computed(() => formatTotalLabel(resolvedTotalLabelState.value, dataRowUnit.value))

/** 总数已知（exact/estimated）：页脚直接显示总数；未知/统计中/失败都只留一个按钮。 */
const isTotalKnownState = computed(() => isTotalKnown(resolvedTotalLabelState.value.totalState))

/**
 * 统计按钮文案。
 *
 * 这个组件在不少测试里是被 stub 掉的，直接在 setup 顶层调 `useI18n()` 会让任何
 * 未装 i18n 插件的挂载直接抛错，所以这里按 key 取、取不到就退回中文字面量。
 */
const countLabels = computed(() => ({
  countTotal: translateOr('settings.query.countTotal', '统计总数'),
  countRetry: translateOr('settings.query.countRetry', '统计失败，点击重试'),
  countingTotal: translateOr('settings.query.countingTotal', '正在统计总数…'),
  cancelCount: translateOr('settings.query.cancelCount', '取消统计')
}))

/**
 * 分页器 total。总数未知时比已加载行数多报一行，否则分页器会算出"只有一页"
 * 把下一页按钮禁掉，用户就再也翻不下去了。
 */
const paginationRowTotal = computed(() => paginationTotal(resolvedTotalLabelState.value))
const showDataViewActions = computed(() => props.resultState.viewType === 'data')
const showRelationalRowActionControls = computed(() => props.resultState.viewType === 'data' && dataKind.value === 'relational')
const canUseRelationalRowActions = computed(() => editCapability.value.editable)
const editToolbarTip = computed(() => {
  if (!editCapability.value.editable) return editCapability.value.reason || '当前结果不可编辑'
  return editMode.value ? '编辑模式：双击编辑单元格，Enter 提交，Esc 取消' : '进入编辑：普通模式下双击查看详情，Enter 可编辑'
})
const canExportInsertSql = computed(() => !isNoSqlDataResult.value && !isReadOnlyResultContext.value)
const showDataToolbar = computed(() => !isReadonlyMetaResult.value)
const dataGridRowSelection = computed<'multiple' | 'none'>(() => (isReadonlyMetaResult.value ? 'none' : 'multiple'))
const isCodePartialFailure = computed(() => props.resultState.breadcrumb === '部分执行失败')
// 覆盖 '执行失败' 与批量里单条失败的 '结果 N · 执行失败'；'部分执行失败' 走黄色分支不算全失败
const isCodeExecutionError = computed(() =>
  !isCodePartialFailure.value && /执行失败/.test(String(props.resultState.breadcrumb || ''))
)
const codeLines = computed(() => {
  const raw = String(props.resultState.code || props.resultState.subtitle || '')
  let section: 'fail' | 'ok' | '' = ''
  return raw.split('\n').map(text => {
    if (/【失败】/.test(text)) section = 'fail'
    else if (/【成功】/.test(text)) section = 'ok'
    const isFailLine = /\[失败\]|【失败】/.test(text)
    const isOkLine = /\[成功\]|【成功】/.test(text)
    // 失败条目下方缩进的 SQL 行也标红
    const isFailContinuation = section === 'fail' && /^\s+/.test(text)
    return {
      text,
      failed: isFailLine || isFailContinuation,
      ok: isOkLine
    }
  })
})
const codeResultSubtitle = computed(() => {
  const subtitle = String(props.resultState.subtitle || '').trim()
  const code = String(props.resultState.code || '').trim()
  if (isCodeExecutionError.value) {
    if (subtitle && subtitle !== '执行成功') return subtitle
    if (code && code !== '执行成功') return code
    return '请检查错误信息或使用 AI 修复'
  }
  return subtitle || 'SQL 已执行完成'
})

function onAiFix() {
  if (props.aiFixLoading) return
  aiFixExpanded.value = true
  emit('ai-fix')
}

// ============ AI 问数抽屉 ============
const resultAiDrawerVisible = ref(false)
const resultAiRequests = createResultAiRequestRegistry()
const resultAiStateVersion = ref(0)
const resultAiNextQueryCandidates = ref<Array<{ sql: string; explanation?: string }>>([])
const resultAiNextQueryLoading = ref(false)
const currentResultAiState = computed(() => {
  resultAiStateVersion.value
  const state = resultAiRequests.get(props.persistenceKey)
  // 注册表对 state 是原地突变：重算若返回同一引用，Vue 的 computed 值相等优化
  // （Object.is）会让下游 resultAiAnswer/resultAiLoading 不再传播，抽屉将永远
  // 停留在 loading。这里必须产出新引用让变更可见。
  return { ...state }
})
const resultAiAnswer = computed(() => currentResultAiState.value.answer)
const resultAiLoading = computed(() => currentResultAiState.value.loading)
const resultAiError = computed(() => currentResultAiState.value.error)

watch(() => props.persistenceKey, () => {
  resultAiDrawerVisible.value = false
})

function openResultAiDrawer() {
  resultAiDrawerVisible.value = true
  // 每次打开都是新一轮结果：上一次的下一步 SQL 候选不跨轮残留
  resultAiNextQueryCandidates.value = []
  resultAiNextQueryLoading.value = false
}

function closeResultAiDrawer() {
  resultAiDrawerVisible.value = false
}

async function onResultAiSubmit(payload: { question: string; context: AiContextSnapshot }) {
  const request = resultAiRequests.start(props.persistenceKey, payload.context)
  resultAiStateVersion.value += 1
  if (!props.resultAiQuestionHandler) {
    emit('ai-question', { question: payload.question, context: request.context })
    resultAiRequests.reject(request, '结果面板未就绪')
    resultAiStateVersion.value += 1
    return
  }
  try {
    const answer = await props.resultAiQuestionHandler({ question: payload.question, context: request.context })
    resultAiRequests.resolve(request, answer || 'AI 未返回内容')
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : String(error || 'AI 问数失败')
    resultAiRequests.reject(request, message)
  } finally {
    resultAiStateVersion.value += 1
  }
}

function onResultAiCopy(text: string) {
  copyText(text)
}

function onResultAiOpenSql(sql: string) {
  emit('open-sql', sql, currentResultAiState.value.submittedContext)
  closeResultAiDrawer()
}

async function onResultAiNextQuery(payload: { intent: string; context: AiContextSnapshot }) {
  if (!props.resultAiNextQueryHandler) {
    ElMessage.warning('结果面板未就绪')
    return
  }
  resultAiNextQueryLoading.value = true
  try {
    const candidates = await props.resultAiNextQueryHandler(payload)
    resultAiNextQueryCandidates.value = candidates || []
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : String(error || '生成下一步 SQL 失败')
    ElMessage.error(message)
    resultAiNextQueryCandidates.value = []
  } finally {
    resultAiNextQueryLoading.value = false
  }
}

function onResultAiOpenNextSql(sql: string) {
  // 候选 SQL 打开新页时使用当前结果上下文（连接/库/Schema），与问数提交上下文同源
  emit('open-sql', sql, resultAiContext.value)
  closeResultAiDrawer()
}

// 构建结果集 AI 问数上下文
const resultAiContext = computed<AiContextSnapshot>(() => {
  // 从样例数据推断列数据类型
  const sampleRows = props.pagedRows.slice(0, 20)
  const cols = props.gridColumns.map(c => {
    const key = c.key
    // 从样例数据中推断类型
    const firstValue = sampleRows.find(r => r[key] !== null && r[key] !== undefined)?.[key]
    let dataType: string = typeof firstValue
    if (firstValue instanceof Date) dataType = 'datetime'
    if (Array.isArray(firstValue)) dataType = 'array'
    return {
      name: key,
      dataType,
      // 简单统计
      nullCount: sampleRows.filter(r => r[key] === null || r[key] === undefined).length,
      distinctCount: new Set(sampleRows.map(r => String(r[key]))).size
    }
  })
  // 执行完成会把 running log 清空，而抽屉需要的是「当前结果运行的 SQL」：
  // 活动运行优先；activeResultRunId 缺省时取最新一次运行
  const activeRunSql = resultRuns.value.find(run => run.id === props.activeResultRunId)?.sql
    || resultRuns.value[resultRuns.value.length - 1]?.sql
    || ''
  return buildAiContextSnapshot(
    {
      dbType: props.dbType,
      dataSourceId: props.dataSourceId,
      databaseName: props.databaseName,
      schemaName: props.schemaName
    },
    {},
    {
      executedSql: props.runningLog?.sql || activeRunSql,
      rowCount: props.displayedRowTotal || props.pagedRows.length,
      columns: cols as any,
      sampleRows
    },
    { tableName: props.resultState.tableKey },
    { contextMode: 'FULL', maxSampleRows: 20, maxFieldLength: 128 }
  )
})

/** Normalize any cell value to a display-safe string.
 *  Handles: backend typed wrapper {type,value,null}, Date, ArrayBuffer, BigInt, objects. */
function displayValue(v: unknown): string {
  if (v == null) return ''
  if (typeof v === 'string' || typeof v === 'number' || typeof v === 'boolean') return String(v)
  if (typeof v === 'bigint') return v.toString()
  if (v instanceof Date) return v.toISOString().replace('T', ' ').replace(/\.\d{3}Z$/, '')
  if (typeof v === 'object') {
    // Backend typed wrapper: {type, value, null} — extract inner value
    const obj = v as Record<string, unknown>
    if ('value' in obj && 'type' in obj && 'null' in obj) {
      return displayValue(obj.value)
    }
    // ArrayBuffers / TypedArrays (binary columns)
    if (ArrayBuffer.isView(v) || v instanceof ArrayBuffer) return '[BLOB]'
    try { return JSON.stringify(v) } catch { return String(v) }
  }
  return String(v)
}

function isJsonLike(v: unknown): boolean {
  if (typeof v !== 'string') return false
  const s = v.trim()
  if (!s) return false
  if ((s.startsWith('{') && s.endsWith('}')) || (s.startsWith('[') && s.endsWith(']'))) {
    try {
      JSON.parse(s)
      return true
    } catch {
      return false
    }
  }
  return false
}

function formatElapsedShort(ms: number): string {
  if (!Number.isFinite(ms)) return `${ms}ms`
  if (ms < 1000) return `${ms}ms`
  if (ms < 60000) return `${Math.round(ms / 100) / 10}s`
  return `${Math.floor(ms / 60000)}m${Math.round((ms % 60000) / 1000)}s`
}

function formatTimeShort(ts: number): string {
  if (!Number.isFinite(ts)) return ''
  const d = new Date(ts)
  const hh = String(d.getHours()).padStart(2, '0')
  const mm = String(d.getMinutes()).padStart(2, '0')
  const ss = String(d.getSeconds()).padStart(2, '0')
  return `${hh}:${mm}:${ss}`
}

/* ========= Console Tab (unified execution log) ========= */
const consoleKeyword = ref('')
const consoleStatus = ref<number | undefined>()
const consoleDateRange = ref<[string, string] | null>(null)
const consolePage = ref(1)
const consolePageSize = 20
const consoleRecords = ref<SqlHistoryItem[]>([])
const consoleTotal = ref(0)
const consoleLoading = ref(false)
const consoleScope = ref<'current' | 'all'>('current')

async function loadConsoleHistory() {
  consoleLoading.value = true
  try {
    const params: Record<string, any> = { page: consolePage.value, pageSize: consolePageSize }
    if (consoleScope.value === 'current') {
      if (props.dataSourceId) params.dataSourceId = props.dataSourceId
      if (props.databaseName) params.databaseName = props.databaseName
    }
    if (consoleKeyword.value.trim()) params.keyword = consoleKeyword.value.trim()
    if (consoleStatus.value !== undefined) params.status = consoleStatus.value
    if (consoleDateRange.value) {
      params.startTime = consoleDateRange.value[0]
      params.endTime = consoleDateRange.value[1]
    }
    const res = await searchSqlHistory(params)
    const data = (res as any)?.data ?? res
    consoleRecords.value = data?.records ?? []
    consoleTotal.value = data?.total ?? 0
  } catch {
    consoleRecords.value = []
    consoleTotal.value = 0
  }
  consoleLoading.value = false
}

const consoleColumns = computed<DataGridColumn[]>(() => [
  { key: 'status', title: '状态', width: 70, sortable: true },
  { key: 'createTime', title: '时间', width: 140, sortable: true },
  { key: 'executionTime', title: '耗时', width: 80, sortable: true, align: 'right' },
  { key: 'rowCount', title: '行数', width: 70, sortable: true, align: 'right' },
  { key: 'dataSourceName', title: '连接', width: 130, sortable: true },
  { key: 'databaseName', title: '库', width: 110, sortable: true },
  { key: 'sqlContent', title: 'SQL', minWidth: 320, sortable: false },
  { key: 'errorMessage', title: '错误', minWidth: 240, sortable: false },
  { key: 'actions', title: '', width: 200, sortable: false }
])

async function copyText(text: string) {
  try {
    await navigator.clipboard.writeText(text)
    ElMessage.success('已复制')
  } catch {
    ElMessage.error('复制失败')
  }
}

const consoleGridRef = ref<any>(null)
const consoleSelectedRows = ref<SqlHistoryItem[]>([])
const consoleSelectedCount = computed(() => consoleSelectedRows.value.length)

function onConsoleSelectionChanged(rows: Record<string, unknown>[]) {
  consoleSelectedRows.value = rows as unknown as SqlHistoryItem[]
}

async function exportConsoleJson(kind: 'all' | 'selected') {
  const rows = kind === 'selected' ? consoleSelectedRows.value : consoleRecords.value
  const saved = await downloadText(`execution_logs_${kind}.json`, JSON.stringify(rows, null, 2), 'application/json;charset=utf-8')
  if (saved) ElMessage.success('已导出')
}

function exportConsoleCsv(kind: 'all' | 'selected') {
  if (kind === 'selected') {
    consoleGridRef.value?.exportCsv?.({ fileName: 'execution_logs_selected.csv', onlySelected: true })
  } else {
    consoleGridRef.value?.exportCsv?.({ fileName: 'execution_logs_all.csv' })
  }
  ElMessage.success('已导出')
}

function onExportConsole(cmd: string) {
  if (cmd === 'csv_all') exportConsoleCsv('all')
  if (cmd === 'csv_selected') exportConsoleCsv('selected')
  if (cmd === 'json_all') exportConsoleJson('all')
  if (cmd === 'json_selected') exportConsoleJson('selected')
}

const consoleDetailOpen = ref(false)
const activeConsoleRow = ref<SqlHistoryItem | null>(null)
function openConsoleDetail(row: SqlHistoryItem) {
  activeConsoleRow.value = row
  consoleDetailOpen.value = true
}

function formatConsoleElapsed(ms: number | undefined): string {
  if (ms == null) return '-'
  return formatElapsedShort(ms)
}

const gridRef = ref<any>(null)
const activeColumnFilters = ref<Array<{ key: string; title: string; desc: string }>>([])
watch(queryMode, (mode, previousMode) => {
  if (mode !== 'database' || previousMode === 'database') return
  gridRef.value?.clearFilters?.()
  activeColumnFilters.value = []
  emit('sort-change', { prop: null, order: null })
})
const formRowIndex = ref(0)
const showCommentHeaders = ref(false)
const treeData = computed(() =>
  props.pagedRows.map((row, i) => ({
    label: `行 ${i + 1}`,
    children: props.gridColumns.map(col => ({
      label: `${col.title}: ${row[col.key] != null ? displayValue(row[col.key]) : 'NULL'}`
    }))
  }))
)
const selectedCount = ref(0)
const selectedRows = ref<Record<string, unknown>[]>([])
const rowCompareVisible = ref(false)
const rowCompareRows = ref<Record<string, unknown>[]>([])
const activeColumnSorts = computed(() => {
  const s = props.sort
  if (!s?.key || !s.order) return [] as Array<{ key: string; title: string; order: 'asc' | 'desc' }>
  const col = props.gridColumns.find(c => c.key === s.key)
  const title = col?.title || s.key
  const order = s.order === 'descending' ? 'desc' : 'asc'
  return [{ key: s.key, title, order }]
})
const editMode = ref(localStorage.getItem(`workbench.result.editMode.${props.persistenceKey}`) === 'true')
watch(editMode, v => localStorage.setItem(`workbench.result.editMode.${props.persistenceKey}`, String(v)))
watch(() => editCapability.value.editable, editable => {
  if (!editable && editMode.value) editMode.value = false
})

const showFloatingFilters = ref(localStorage.getItem(`workbench.result.showFloatingFilters.${props.persistenceKey}`) === 'true')
watch(showFloatingFilters, v => localStorage.setItem(`workbench.result.showFloatingFilters.${props.persistenceKey}`, String(v)))

const ui = useUiStore()
const router = useRouter()

const UndoIcon = ArrowLeft

const editKeyMap = new Map<string, { row: Record<string, unknown>; colKey: string; oldValue: unknown; newValue: unknown }>()
const editVersion = ref(0)
const rowKeySeed = ref(0)
const rowKeyMap = new WeakMap<object, string>()
const originalCellValue = new Map<string, unknown>()
const undoStack = ref<Array<{ row: Record<string, unknown>; colKey: string; prev: unknown; next: unknown }>>([])
const changesOpen = ref(false)
const insertedRows = computed(() => {
  const rows = props.resultState.rows as Record<string, unknown>[]
  return rows.filter(r => r.__rowStatus === 'inserted')
})

const deletedRows = computed(() => {
  const rows = props.resultState.rows as Record<string, unknown>[]
  return rows.filter(r => r.__rowStatus === 'deleted')
})

const editCount = computed(() => {
  editVersion.value
  return editKeyMap.size
})

const totalChangeCount = computed(() => editCount.value + insertedRows.value.length + deletedRows.value.length)

const showStructureTab = computed(() => props.showDataTab && (props.resultState.viewType === 'meta' || props.modelValue === 'structure'))
const showDbObjectTab = computed(() => props.resultState.viewType === 'dbObject')
const visibleTabCount = computed(() => {
  let count = 1 // 控制台入口始终可见，历史在切换后懒加载
  if (props.showTableListTab) count++
  if (props.showDataTab) count++
  if (showStructureTab.value) count++
  if (showDbObjectTab.value) count++
  return count
})
const tabsKey = computed(() => {
  return [
    props.showTableListTab ? 't' : '',
    props.showDataTab ? 'd' : '',
    showStructureTab.value ? 's' : '',
    showDbObjectTab.value ? 'ddl' : '',
    'c',
  ].join('-')
})

// 当当前激活的 tab 被隐藏时，自动切换到第一个可见的 tab
function firstVisibleTab(): string {
  if (props.showTableListTab) return 'tables'
  if (props.showDataTab) return 'data'
  if (showStructureTab.value) return 'structure'
  if (showDbObjectTab.value) return 'ddl'
  return 'console'
}
watch(visibleTabCount, () => {
  const current = props.modelValue
  const visible =
    (current === 'tables' && props.showTableListTab) ||
    (current === 'data' && props.showDataTab) ||
    (current === 'structure' && showStructureTab.value) ||
    (current === 'ddl' && showDbObjectTab.value) ||
    current === 'console'
  if (!visible) {
    emit('update:modelValue', firstVisibleTab())
  }
}, { flush: 'post' })

const isStructColumns = computed(() => props.resultState.viewType === 'meta' && props.resultState.metaKey === 'columns')
const isStructIndexes = computed(() => props.resultState.viewType === 'meta' && props.resultState.metaKey === 'indexes')
const isStructForeignKeys = computed(() => props.resultState.viewType === 'meta' && props.resultState.metaKey === 'foreign keys')
const isReadonlyStructure = computed(() => isReadOnlyResultContext.value && props.resultState.viewType === 'meta')
const isReadonlyDbObject = computed(() => isReadOnlyResultContext.value && props.resultState.viewType === 'dbObject')
const showStructureToolbar = computed(() => !isReadonlyStructure.value)
const structureRowSelection = computed<'multiple' | 'none'>(() => (isReadonlyStructure.value ? 'none' : 'multiple'))

const dbObjectText = ref('')
const dbObjectOriginalText = ref('')
const dbObjectSqlOpen = ref(false)
const dbObjectDirty = computed(() => dbObjectText.value !== dbObjectOriginalText.value)
const dbObjectTitle = computed(() => {
  const k = props.resultState.objectKind
  const n = props.resultState.objectName
  const db = props.resultState.dbName
  const label =
    k === 'view' ? '视图' : k === 'function' ? '函数' : k === 'procedure' ? '存储过程' : k === 'trigger' ? '触发器' : '对象'
  const name = n ? `${label} · ${n}` : label
  return db ? `${db} · ${name}` : name
})

watch(
  () => props.resultState,
  r => {
    if (r.viewType !== 'dbObject') return
    const next = String(r.code || '')
    dbObjectText.value = next
    dbObjectOriginalText.value = next
    dbObjectSqlOpen.value = false
  },
  { immediate: true, deep: false }
)

function openDbObjectSql() {
  dbObjectSqlOpen.value = true
}

function revertDbObjectDdl() {
  dbObjectText.value = dbObjectOriginalText.value
}

function ensureStructureWritable(): boolean {
  if (!isReadonlyStructure.value) return true
  ElMessage.info('当前数据库结构仅支持只读浏览')
  return false
}

function ensureDbObjectWritable(): boolean {
  if (!isReadonlyDbObject.value) return true
  ElMessage.info('当前数据库对象 DDL 仅支持只读浏览')
  return false
}

async function saveDbObjectDdl() {
  if (!ensureDbObjectWritable() || !dbObjectDirty.value) return
  const label = dbObjectTitle.value || '对象'
  try {
    await ElMessageBox.confirm(`确认保存 ${label} 的 DDL？`, '保存 DDL', { type: 'warning' })
  } catch {
    return
  }
  emit('apply-dbobject-ddl', {
    dbName: props.resultState.dbName,
    objectKind: props.resultState.objectKind,
    objectName: props.resultState.objectName,
    ddl: dbObjectText.value
  })
}

/** Quote identifier based on db dialect */
function qId(name: string): string {
  return ddlQ(name, props.dbType || 'MYSQL')
}

/**
 * schema 限定的表引用。
 *
 * 仅 PG / SQLServer / Oracle 这类按 schema 寻址的方言加前缀：
 * SQLServer 后端只切库不切 schema，未限定的 ALTER TABLE / INSERT 只会命中登录账号
 * 默认 schema（dbo），非默认 schema 的表直接报 Invalid object name。
 */
function tRef(name: string): string {
  const dbType = props.dbType || 'MYSQL'
  const schema = needsSchemaSelector(dbType) ? (props.schemaName || '') : ''
  return schema ? `${qId(schema)}.${qId(name)}` : qId(name)
}

/** Current db type uppercased */
function dbUpper(): string {
  return (props.dbType || 'MYSQL').toUpperCase()
}

function refreshDbObjectDdl() {
  emit('refresh-dbobject-ddl', {
    dbName: props.resultState.dbName,
    objectKind: props.resultState.objectKind,
    objectName: props.resultState.objectName
  })
}

const structGridColumns = computed<DataGridColumn[]>(() => [
  { key: 'name', title: '名称', minWidth: 140 },
  { key: 'type', title: '类型', width: 130 },
  { key: 'length', title: '长度', width: 78, align: 'right' },
  { key: 'scale', title: '小数点', width: 78, align: 'right' },
  { key: 'notNull', title: '不是 null', width: 92, cellType: 'checkbox', editable: !isReadonlyStructure.value, align: 'center' },
  { key: 'autoInc', title: '自增', width: 70, cellType: 'checkbox', editable: !isReadonlyStructure.value, align: 'center' },
  { key: 'unsigned', title: '无符号', width: 76, cellType: 'checkbox', editable: !isReadonlyStructure.value, align: 'center' },
  { key: 'pk', title: '键', width: 70, editable: false },
  { key: 'def', title: '默认', minWidth: 130 },
  { key: 'comment', title: '注释', minWidth: 160 }
])
const structGridRef = ref<any>(null)
const structSelectedRows = ref<Record<string, unknown>[]>([])
const structSelectedCount = ref(0)
type StructRow = {
  __rid: string
  ordinal: number
  name: string
  type: string
  length: string
  scale: string
  notNull: boolean
  autoInc: boolean
  unsigned: boolean
  pk: string
  def: string
  comment: string
}

const structRows = ref<StructRow[]>([])
const structOriginalRows = ref<StructRow[]>([])
const structRowSeq = ref(0)
const structDirty = ref(false)
const structSqlOpen = ref(false)
const structSqlText = computed(() => buildStructSql())
const structAlterSqlText = computed(() => buildStructAlterSql())

function cloneRows<T extends Record<string, unknown>>(rows: T[]): T[] {
  return (rows || []).map(r => ({ ...(r as any) }))
}

function withStructIds(rows: Array<Omit<StructRow, '__rid'>>): StructRow[] {
  return rows.map(r => {
    structRowSeq.value += 1
    return { __rid: `sr${structRowSeq.value}`, ...(r as any) } as StructRow
  })
}

function normalizeStructOrdinals() {
  for (let i = 0; i < structRows.value.length; i++) structRows.value[i].ordinal = i + 1
}

function parseTypeParts(s: string): { type: string; length: string; scale: string; unsigned: boolean } {
  const src = String(s || '').trim()
  const m = src.match(/^([a-zA-Z0-9_]+)\s*(?:\(\s*([0-9]+)\s*(?:,\s*([0-9]+)\s*)?\))?(?:\s+(unsigned))?/i)
  if (!m) return { type: src || 'varchar', length: '', scale: '', unsigned: /\bunsigned\b/i.test(src) }
  return { type: (m[1] || '').toLowerCase(), length: m[2] || '', scale: m[3] || '', unsigned: Boolean(m[4]) }
}

function fromRawMetaRow(r: Record<string, unknown>): Omit<StructRow, '__rid'> {
  const name = String(r.column_name ?? '').trim()
  const ordinal = Number(r.ordinal ?? 0) || 0
  const parts = parseTypeParts(String(r.data_type ?? ''))
  const notNull = String(r.nullable ?? '').toUpperCase() === 'NO'
  const extra = String(r.extra ?? '').toLowerCase()
  const autoInc = extra.includes('auto_increment')
  const pk = String(r.column_key ?? '').toUpperCase() === 'PRI' ? 'PRI' : ''
  const comment = String(r.comment ?? '')
  return {
    ordinal,
    name,
    type: parts.type || 'varchar',
    length: parts.length || '',
    scale: parts.scale || '',
    notNull,
    autoInc,
    unsigned: parts.unsigned,
    pk,
    def: String(r.def ?? r.column_default ?? ''),
    comment
  }
}

function buildDataType(row: StructRow): string {
  const t = String(row.type || '').trim() || 'varchar'
  const len = String(row.length || '').trim()
  const sc = String(row.scale || '').trim()
  const base = !len ? t : sc ? `${t}(${len},${sc})` : `${t}(${len})`
  return row.unsigned ? `${base} unsigned` : base
}

function toRawMetaRow(row: StructRow): Record<string, unknown> {
  const extra: string[] = []
  if (row.autoInc) extra.push('auto_increment')
  return {
    column_name: String(row.name || '').trim(),
    ordinal: row.ordinal,
    data_type: buildDataType(row),
    nullable: row.notNull ? 'NO' : 'YES',
    column_key: String(row.pk || '').toUpperCase() === 'PRI' ? 'PRI' : '',
    extra: extra.join(' '),
    def: row.def || '',
    comment: row.comment || ''
  }
}

watch(
  () => props.resultState,
  r => {
    if (r.viewType !== 'meta' || r.metaKey !== 'columns') return
    structSelectedRows.value = []
    structSelectedCount.value = 0
    structRowSeq.value = 0
    const next = withStructIds((r.rows || []).map(fromRawMetaRow))
    structRows.value = next
    structOriginalRows.value = cloneRows(next)
    normalizeStructOrdinals()
    structDirty.value = false
  },
  { immediate: true, deep: false }
)

type IndexRow = {
  __rid: string
  name: string
  unique: boolean
  type: string
  columns: string
}

const indexGridColumns = computed<DataGridColumn[]>(() => [
  { key: 'name', title: '索引名', minWidth: 160 },
  { key: 'unique', title: '唯一', width: 70, cellType: 'checkbox', editable: true, align: 'center' },
  { key: 'type', title: '类型', width: 110 },
  { key: 'columns', title: '列', minWidth: 220 }
])
const indexGridRef = ref<any>(null)
const indexSelectedRows = ref<Record<string, unknown>[]>([])
const indexSelectedCount = ref(0)
const indexRows = ref<IndexRow[]>([])
const indexOriginalRows = ref<IndexRow[]>([])
const indexRowSeq = ref(0)
const indexDirty = ref(false)

function withIndexIds(rows: Array<Omit<IndexRow, '__rid'>>): IndexRow[] {
  return rows.map(r => {
    indexRowSeq.value += 1
    return { __rid: `ir${indexRowSeq.value}`, ...(r as any) } as IndexRow
  })
}

function fromRawIndexRow(r: Record<string, unknown>): Omit<IndexRow, '__rid'> {
  const name = String(r.index_name ?? '').trim()
  const type = String(r.index_type ?? '').trim() || 'BTREE'
  const cols = String(r.columns ?? '').trim()
  const nonUnique = String(r.non_unique ?? '').trim()
  const unique = nonUnique === '0' || nonUnique === 'false' ? true : false
  return { name, unique, type, columns: cols }
}

function toRawIndexRow(r: IndexRow): Record<string, unknown> {
  return {
    index_name: String(r.name || '').trim(),
    index_type: String(r.type || '').trim(),
    columns: String(r.columns || '').trim(),
    non_unique: r.unique ? 0 : 1,
    cardinality: ''
  }
}

watch(
  () => props.resultState,
  r => {
    if (r.viewType !== 'meta' || r.metaKey !== 'indexes') return
    indexSelectedRows.value = []
    indexSelectedCount.value = 0
    indexRowSeq.value = 0
    const next = withIndexIds((r.rows || []).map(fromRawIndexRow))
    indexRows.value = next
    indexOriginalRows.value = cloneRows(next)
    indexDirty.value = false
  },
  { immediate: true, deep: false }
)

function onIndexSelectionChanged(rows: Record<string, unknown>[]) {
  indexSelectedRows.value = rows as unknown as IndexRow[]
  indexSelectedCount.value = rows.length
}

function makeEmptyIndexRow(): Omit<IndexRow, '__rid'> {
  return { name: `idx_${props.resultState.tableKey || 'table'}_${indexRows.value.length + 1}`, unique: false, type: 'BTREE', columns: '' }
}

function addIndex() {
  if (!ensureStructureWritable()) return
  const row = withIndexIds([makeEmptyIndexRow()])[0]
  indexRows.value = [...indexRows.value, row]
  indexDirty.value = true
}

function deleteIndexes() {
  if (!ensureStructureWritable() || !indexSelectedRows.value.length) return
  const ids = new Set(indexSelectedRows.value.map(r => (r as any).__rid))
  indexRows.value = indexRows.value.filter(r => !ids.has(r.__rid))
  indexSelectedRows.value = []
  indexSelectedCount.value = 0
  indexDirty.value = true
}

function onIndexCellValueChanged(payload: { row: Record<string, unknown>; colKey: string; oldValue: unknown; newValue: unknown }) {
  if (!ensureStructureWritable() || payload.oldValue === payload.newValue) return
  indexDirty.value = true
}

function revertIndexes() {
  indexRows.value = cloneRows(indexOriginalRows.value)
  indexSelectedRows.value = []
  indexSelectedCount.value = 0
  indexDirty.value = false
}

function saveIndexes() {
  if (!ensureStructureWritable()) return
  const sql = indexAlterSqlText.value
  if (!sql) {
    ElMessage.info('没有检测到变更')
    return
  }
  emit('save-table-structure', {
    dbName: props.resultState.dbName,
    tableKey: props.resultState.tableKey,
    rows: indexRows.value.map(toRawIndexRow),
    sql
  })
  indexOriginalRows.value = cloneRows(indexRows.value)
  indexDirty.value = false
}

function normalizeIndexColumns(cols: string): string {
  const raw = String(cols || '')
  const list = raw
    .split(',')
    .map(s => s.trim())
    .filter(Boolean)
    .map(s => s.replace(/`/g, ''))
  return list.map(s => `\`${s}\``).join(', ')
}

function buildIndexesSql(): string {
  const table = props.resultState.tableKey || 'table_name'
  const lines = indexRows.value
    .map(r => {
      const name = String(r.name || '').trim()
      const cols = normalizeIndexColumns(r.columns)
      if (!name || !cols) return ''
      const kw = r.unique ? 'UNIQUE INDEX' : 'INDEX'
      return `CREATE ${kw} ${qId(name)} ON ${qId(table)} (${cols});`
    })
    .filter(Boolean)
  return lines.join('\n')
}

function buildIndexesAlterSql(): string {
  const table = props.resultState.tableKey || 'table_name'
  const mysql = isMySQLFamily(dbUpper())
  const oldRows = indexOriginalRows.value
  const newRows = indexRows.value
  const oldByName = new Map(oldRows.map(r => [String(r.name || '').trim(), r]))
  const newByName = new Map(newRows.map(r => [String(r.name || '').trim(), r]))
  const oldNames = oldRows.map(r => String(r.name || '').trim()).filter(Boolean)

  const stmts: string[] = []
  for (const n of oldNames) {
    if (n && !newByName.has(n)) stmts.push(mysql ? `ALTER TABLE ${tRef(table)} DROP INDEX ${qId(n)};` : `DROP INDEX ${qId(n)};`)
  }

  for (const r of newRows) {
    const name = String(r.name || '').trim()
    if (!name) continue
    const cols = normalizeIndexColumns(r.columns)
    if (!cols) continue
    const old = oldByName.get(name)
    const isNew = !old
    const changed = old
      ? Boolean(old.unique) !== Boolean(r.unique) || String(old.type || '').trim() !== String(r.type || '').trim() || String(old.columns || '').trim() !== String(r.columns || '').trim()
      : false

    if (isNew) {
      const kw = r.unique ? 'UNIQUE INDEX' : 'INDEX'
      stmts.push(`CREATE ${kw} ${qId(name)} ON ${qId(table)} (${cols});`)
      continue
    }

    if (!changed) continue
    stmts.push(mysql ? `ALTER TABLE ${tRef(table)} DROP INDEX ${qId(name)};` : `DROP INDEX ${qId(name)};`)
    const kw = r.unique ? 'UNIQUE INDEX' : 'INDEX'
    stmts.push(`CREATE ${kw} ${qId(name)} ON ${qId(table)} (${cols});`)
  }

  if (!stmts.length) return ''
  return stmts.join('\n')
}

const indexSqlText = computed(() => buildIndexesSql())
const indexAlterSqlText = computed(() => buildIndexesAlterSql())

type ForeignKeyRow = {
  __rid: string
  name: string
  column: string
  refTable: string
  refColumn: string
  onUpdate: string
  onDelete: string
}

const fkGridColumns = computed<DataGridColumn[]>(() => [
  { key: 'name', title: '约束名', minWidth: 160 },
  { key: 'column', title: '本表列', width: 120 },
  { key: 'refTable', title: '引用表', width: 140 },
  { key: 'refColumn', title: '引用列', width: 120 },
  { key: 'onUpdate', title: 'ON UPDATE', width: 120 },
  { key: 'onDelete', title: 'ON DELETE', width: 120 }
])
const fkGridRef = ref<any>(null)
const fkSelectedRows = ref<Record<string, unknown>[]>([])
const fkSelectedCount = ref(0)
const fkRows = ref<ForeignKeyRow[]>([])
const fkOriginalRows = ref<ForeignKeyRow[]>([])
const fkRowSeq = ref(0)
const fkDirty = ref(false)

function withFkIds(rows: Array<Omit<ForeignKeyRow, '__rid'>>): ForeignKeyRow[] {
  return rows.map(r => {
    fkRowSeq.value += 1
    return { __rid: `fr${fkRowSeq.value}`, ...(r as any) } as ForeignKeyRow
  })
}

function fromRawFkRow(r: Record<string, unknown>): Omit<ForeignKeyRow, '__rid'> {
  return {
    name: String(r.constraint_name ?? '').trim(),
    column: String(r.column_name ?? '').trim(),
    refTable: String(r.referenced_table ?? '').trim(),
    refColumn: String(r.referenced_column ?? '').trim(),
    onUpdate: String(r.on_update ?? '').trim() || 'RESTRICT',
    onDelete: String(r.on_delete ?? '').trim() || 'RESTRICT'
  }
}

function toRawFkRow(r: ForeignKeyRow): Record<string, unknown> {
  return {
    constraint_name: String(r.name || '').trim(),
    column_name: String(r.column || '').trim(),
    referenced_table: String(r.refTable || '').trim(),
    referenced_column: String(r.refColumn || '').trim(),
    on_update: String(r.onUpdate || '').trim(),
    on_delete: String(r.onDelete || '').trim()
  }
}

watch(
  () => props.resultState,
  r => {
    if (r.viewType !== 'meta' || r.metaKey !== 'foreign keys') return
    fkSelectedRows.value = []
    fkSelectedCount.value = 0
    fkRowSeq.value = 0
    const next = withFkIds((r.rows || []).map(fromRawFkRow))
    fkRows.value = next
    fkOriginalRows.value = cloneRows(next)
    fkDirty.value = false
  },
  { immediate: true, deep: false }
)

function onFkSelectionChanged(rows: Record<string, unknown>[]) {
  fkSelectedRows.value = rows as unknown as ForeignKeyRow[]
  fkSelectedCount.value = rows.length
}

function makeEmptyFkRow(): Omit<ForeignKeyRow, '__rid'> {
  return {
    name: `fk_${props.resultState.tableKey || 'table'}_${fkRows.value.length + 1}`,
    column: '',
    refTable: '',
    refColumn: '',
    onUpdate: 'RESTRICT',
    onDelete: 'RESTRICT'
  }
}

function addForeignKey() {
  if (!ensureStructureWritable()) return
  const row = withFkIds([makeEmptyFkRow()])[0]
  fkRows.value = [...fkRows.value, row]
  fkDirty.value = true
}

function deleteForeignKeys() {
  if (!ensureStructureWritable() || !fkSelectedRows.value.length) return
  const ids = new Set(fkSelectedRows.value.map(r => (r as any).__rid))
  fkRows.value = fkRows.value.filter(r => !ids.has(r.__rid))
  fkSelectedRows.value = []
  fkSelectedCount.value = 0
  fkDirty.value = true
}

function onFkCellValueChanged(payload: { row: Record<string, unknown>; colKey: string; oldValue: unknown; newValue: unknown }) {
  if (!ensureStructureWritable() || payload.oldValue === payload.newValue) return
  fkDirty.value = true
}

function revertForeignKeys() {
  fkRows.value = cloneRows(fkOriginalRows.value)
  fkSelectedRows.value = []
  fkSelectedCount.value = 0
  fkDirty.value = false
}

function saveForeignKeys() {
  if (!ensureStructureWritable()) return
  const sql = fkAlterSqlText.value
  if (!sql) {
    ElMessage.info('没有检测到变更')
    return
  }
  emit('save-table-structure', {
    dbName: props.resultState.dbName,
    tableKey: props.resultState.tableKey,
    rows: fkRows.value.map(toRawFkRow),
    sql
  })
  fkOriginalRows.value = cloneRows(fkRows.value)
  fkDirty.value = false
}

function buildForeignKeysSql(): string {
  const table = props.resultState.tableKey || 'table_name'
  const lines = fkRows.value
    .map(r => {
      const name = String(r.name || '').trim()
      const col = String(r.column || '').trim()
      const rt = String(r.refTable || '').trim()
      const rc = String(r.refColumn || '').trim()
      if (!name || !col || !rt || !rc) return ''
      const ou = String(r.onUpdate || '').trim() || 'RESTRICT'
      const od = String(r.onDelete || '').trim() || 'RESTRICT'
      return `ALTER TABLE ${tRef(table)} ADD CONSTRAINT ${qId(name)} FOREIGN KEY (${qId(col)}) REFERENCES ${qId(rt)}(${qId(rc)}) ON UPDATE ${ou} ON DELETE ${od};`
    })
    .filter(Boolean)
  return lines.join('\n')
}

function buildForeignKeysAlterSql(): string {
  const table = props.resultState.tableKey || 'table_name'
  const pg = isPGFamily(dbUpper())
  const oldRows = fkOriginalRows.value
  const newRows = fkRows.value
  const oldByName = new Map(oldRows.map(r => [String(r.name || '').trim(), r]))
  const newByName = new Map(newRows.map(r => [String(r.name || '').trim(), r]))
  const oldNames = oldRows.map(r => String(r.name || '').trim()).filter(Boolean)

  const stmts: string[] = []
  for (const n of oldNames) {
    if (n && !newByName.has(n)) {
      const dropKw = pg ? 'DROP CONSTRAINT' : 'DROP FOREIGN KEY'
      stmts.push(`ALTER TABLE ${tRef(table)} ${dropKw} ${qId(n)};`)
    }
  }

  for (const r of newRows) {
    const name = String(r.name || '').trim()
    if (!name) continue
    const col = String(r.column || '').trim()
    const rt = String(r.refTable || '').trim()
    const rc = String(r.refColumn || '').trim()
    if (!col || !rt || !rc) continue
    const ou = String(r.onUpdate || '').trim() || 'RESTRICT'
    const od = String(r.onDelete || '').trim() || 'RESTRICT'
    const old = oldByName.get(name)
    const isNew = !old
    const changed = old
      ? String(old.column || '').trim() !== col ||
        String(old.refTable || '').trim() !== rt ||
        String(old.refColumn || '').trim() !== rc ||
        String(old.onUpdate || '').trim() !== ou ||
        String(old.onDelete || '').trim() !== od
      : false

    if (isNew) {
      stmts.push(`ALTER TABLE ${tRef(table)} ADD CONSTRAINT ${qId(name)} FOREIGN KEY (${qId(col)}) REFERENCES ${qId(rt)}(${qId(rc)}) ON UPDATE ${ou} ON DELETE ${od};`)
      continue
    }
    if (!changed) continue
    const dropKw = pg ? 'DROP CONSTRAINT' : 'DROP FOREIGN KEY'
    stmts.push(`ALTER TABLE ${tRef(table)} ${dropKw} ${qId(name)};`)
    stmts.push(`ALTER TABLE ${tRef(table)} ADD CONSTRAINT ${qId(name)} FOREIGN KEY (${qId(col)}) REFERENCES ${qId(rt)}(${qId(rc)}) ON UPDATE ${ou} ON DELETE ${od};`)
  }

  if (!stmts.length) return ''
  return stmts.join('\n')
}

const fkSqlText = computed(() => buildForeignKeysSql())
const fkAlterSqlText = computed(() => buildForeignKeysAlterSql())

const structPreviewText = computed(() => {
  if (isStructColumns.value) return structAlterSqlText.value || structSqlText.value
  if (isStructIndexes.value) return indexAlterSqlText.value || indexSqlText.value
  if (isStructForeignKeys.value) return fkAlterSqlText.value || fkSqlText.value
  return ''
})

function onStructSelectionChanged(rows: Record<string, unknown>[]) {
  structSelectedRows.value = rows as unknown as StructRow[]
  structSelectedCount.value = rows.length
}

function makeEmptyStructRow(): Omit<StructRow, '__rid'> {
  return {
    ordinal: structRows.value.length + 1,
    name: '',
    type: 'varchar',
    length: '64',
    scale: '',
    notNull: false,
    autoInc: false,
    unsigned: false,
    pk: '',
    def: '',
    comment: ''
  }
}

function addStructField() {
  if (!ensureStructureWritable()) return
  const row = withStructIds([makeEmptyStructRow()])[0]
  structRows.value = [...structRows.value, row as StructRow]
  normalizeStructOrdinals()
  structDirty.value = true
}

function insertStructField() {
  if (!ensureStructureWritable()) return
  const idx = structSelectedRows.value.length ? structRows.value.findIndex(r => r.__rid === (structSelectedRows.value[0] as any).__rid) : -1
  const row = withStructIds([makeEmptyStructRow()])[0]
  if (idx < 0) {
    structRows.value = [...structRows.value, row as StructRow]
  } else {
    structRows.value = [...structRows.value.slice(0, idx), row as StructRow, ...structRows.value.slice(idx)]
  }
  normalizeStructOrdinals()
  structDirty.value = true
}

function deleteStructFields() {
  if (!ensureStructureWritable() || !structSelectedRows.value.length) return
  const ids = new Set(structSelectedRows.value.map(r => (r as any).__rid))
  structRows.value = structRows.value.filter(r => !ids.has(r.__rid))
  structSelectedRows.value = []
  structSelectedCount.value = 0
  normalizeStructOrdinals()
  structDirty.value = true
}

function togglePrimaryKey() {
  if (!ensureStructureWritable()) return
  const row = structSelectedRows.value[0] as any
  if (!row) return
  const next = String(row.pk || '').toUpperCase() === 'PRI' ? '' : 'PRI'
  for (const r of structRows.value as any[]) {
    if (r.__rid === row.__rid) r.pk = next
    else if (next === 'PRI') r.pk = ''
  }
  structDirty.value = true
}

function moveStructRow(dir: -1 | 1) {
  if (!ensureStructureWritable()) return
  const row = structSelectedRows.value[0] as any
  if (!row) return
  const idx = structRows.value.findIndex(r => r.__rid === row.__rid)
  const nextIdx = idx + dir
  if (idx < 0 || nextIdx < 0 || nextIdx >= structRows.value.length) return
  const arr = [...structRows.value]
  const tmp = arr[idx]
  arr[idx] = arr[nextIdx]
  arr[nextIdx] = tmp
  structRows.value = arr
  normalizeStructOrdinals()
  structDirty.value = true
}

function onStructCellValueChanged(payload: { row: Record<string, unknown>; colKey: string; oldValue: unknown; newValue: unknown }) {
  if (!ensureStructureWritable() || payload.oldValue === payload.newValue) return
  structDirty.value = true
}

function formatDefaultValue(v: string): string {
  const s = String(v ?? '').trim()
  if (!s) return ''
  if (/^null$/i.test(s)) return 'NULL'
  if (/^[+-]?\d+(\.\d+)?$/.test(s)) return s
  if (/^current_timestamp(\(\))?$/i.test(s)) return 'CURRENT_TIMESTAMP'
  if (/[()]/.test(s)) return s
  return `'${s.replace(/'/g, "''")}'`
}

function buildStructSql(): string {
  const table = props.resultState.tableKey || 'table_name'
  const upper = dbUpper()
  const mysql = isMySQLFamily(upper)
  const pg = isPGFamily(upper)
  const cols = structRows.value
    .map(r => {
      const name = String(r.name || '').trim() || 'col'
      const type = buildDataType(r)
      const nullable = r.notNull ? 'NOT NULL' : 'NULL'
      const def = formatDefaultValue(String(r.def || '').trim())
      const comment = String(r.comment || '').trim()
      const parts = [`${qId(name)}`, type, nullable]
      if (r.autoInc && mysql) parts.push('AUTO_INCREMENT')
      else if (r.autoInc) parts.push('NOT NULL')
      if (def) parts.push(`DEFAULT ${def}`)
      if (comment && mysql) parts.push(`COMMENT '${comment.replace(/'/g, "''")}'`)
      return `  ${parts.join(' ')}`
    })
    .filter(Boolean)

  const pk = structRows.value.find(r => String(r.pk || '').toUpperCase() === 'PRI')
  const pkLine = pk ? `,\n  PRIMARY KEY (${qId(String(pk.name || '').trim() || 'id')})` : ''
  let sql = `CREATE TABLE ${qId(table)} (\n${cols.join(',\n')}${pkLine}\n);`
  // PG column comments
  if (pg) {
    for (const r of structRows.value) {
      const comment = String(r.comment || '').trim()
      const name = String(r.name || '').trim()
      if (comment && name) {
        sql += `\nCOMMENT ON COLUMN ${qId(table)}.${qId(name)} IS '${comment.replace(/'/g, "''")}';`
      }
    }
  }
  return sql
}

function buildStructAlterSql(): string {
  const table = props.resultState.tableKey || 'table_name'
  const upper = dbUpper()
  const mysql = isMySQLFamily(upper)
  const pg = isPGFamily(upper)
  const oldRows = structOriginalRows.value
  const newRows = structRows.value
  const oldByName = new Map(oldRows.map(r => [String(r.name || '').trim(), r]))
  const newByName = new Map(newRows.map(r => [String(r.name || '').trim(), r]))

  const oldNames = oldRows.map(r => String(r.name || '').trim()).filter(Boolean)
  const newNames = newRows.map(r => String(r.name || '').trim()).filter(Boolean)

  const drops = oldNames.filter(n => n && !newByName.has(n))
  const adds = newNames.filter(n => n && !oldByName.has(n))
  const common = newNames.filter(n => n && oldByName.has(n))

  const oldPk = oldRows.find(r => String(r.pk || '').toUpperCase() === 'PRI')?.name || ''
  const newPk = newRows.find(r => String(r.pk || '').toUpperCase() === 'PRI')?.name || ''

  const stmts: string[] = []
  for (const n of drops) stmts.push(`ALTER TABLE ${tRef(table)} DROP COLUMN ${qId(n)};`)

  for (let i = 0; i < newRows.length; i++) {
    const r = newRows[i]
    const name = String(r.name || '').trim()
    if (!name) continue
    if (adds.includes(name)) {
      const type = buildDataType(r)
      const def = formatDefaultValue(String(r.def || '').trim())
      const comment = String(r.comment || '').trim()
      const parts = [`${qId(name)}`, type]
      if (r.autoInc && mysql) parts.push('NOT NULL AUTO_INCREMENT')
      else if (r.autoInc) parts.push('NOT NULL')
      else if (r.notNull) parts.push('NOT NULL')
      if (def) parts.push(`DEFAULT ${def}`)
      stmts.push(`ALTER TABLE ${tRef(table)} ADD COLUMN ${parts.join(' ')};`)
      if (comment && mysql) {
        stmts.push(`ALTER TABLE ${tRef(table)} MODIFY COLUMN ${qId(name)} ${type} ${r.notNull ? 'NOT NULL' : 'NULL'} COMMENT '${comment.replace(/'/g, "''")}';`)
      } else if (comment && pg) {
        stmts.push(`COMMENT ON COLUMN ${qId(table)}.${qId(name)} IS '${comment.replace(/'/g, "''")}';`)
      }
      continue
    }

    if (!common.includes(name)) continue
    const o = oldByName.get(name)!
    const changed =
      buildDataType(o) !== buildDataType(r) ||
      Boolean(o.notNull) !== Boolean(r.notNull) ||
      Boolean(o.autoInc) !== Boolean(r.autoInc) ||
      String(o.def || '').trim() !== String(r.def || '').trim() ||
      String(o.comment || '').trim() !== String(r.comment || '').trim()

    if (!changed) continue

    if (mysql) {
      const type = buildDataType(r)
      const nullable = r.notNull ? 'NOT NULL' : 'NULL'
      const def = formatDefaultValue(String(r.def || '').trim())
      const comment = String(r.comment || '').trim()
      const parts = [`${qId(name)}`, type, nullable]
      if (r.autoInc) parts.push('AUTO_INCREMENT')
      if (def) parts.push(`DEFAULT ${def}`)
      if (comment) parts.push(`COMMENT '${comment.replace(/'/g, "''")}'`)
      stmts.push(`ALTER TABLE ${tRef(table)} MODIFY COLUMN ${parts.join(' ')};`)
    } else {
      const type = buildDataType(r)
      stmts.push(`ALTER TABLE ${tRef(table)} ALTER COLUMN ${qId(name)} TYPE ${type};`)
      if (r.notNull) stmts.push(`ALTER TABLE ${tRef(table)} ALTER COLUMN ${qId(name)} SET NOT NULL;`)
      else stmts.push(`ALTER TABLE ${tRef(table)} ALTER COLUMN ${qId(name)} DROP NOT NULL;`)
      const def = formatDefaultValue(String(r.def || '').trim())
      if (def) stmts.push(`ALTER TABLE ${tRef(table)} ALTER COLUMN ${qId(name)} SET DEFAULT ${def};`)
      const comment = String(r.comment || '').trim()
      if (comment && pg) {
        stmts.push(`COMMENT ON COLUMN ${qId(table)}.${qId(name)} IS '${comment.replace(/'/g, "''")}';`)
      }
    }
  }

  if (oldPk !== newPk) {
    if (oldPk) stmts.push(`ALTER TABLE ${tRef(table)} DROP PRIMARY KEY;`)
    if (newPk) stmts.push(`ALTER TABLE ${tRef(table)} ADD PRIMARY KEY (${qId(newPk)});`)
  }

  if (!stmts.length) return ''
  return stmts.join('\n')
}

function openStructSql() {
  structSqlOpen.value = true
}

function revertStruct() {
  structRows.value = cloneRows(structOriginalRows.value)
  structSelectedRows.value = []
  structSelectedCount.value = 0
  normalizeStructOrdinals()
  structDirty.value = false
}

function saveStruct() {
  if (!ensureStructureWritable()) return
  const sql = structAlterSqlText.value
  if (!sql) {
    ElMessage.info('没有检测到变更')
    return
  }
  emit('save-table-structure', {
    dbName: props.resultState.dbName,
    tableKey: props.resultState.tableKey,
    rows: structRows.value.map(toRawMetaRow),
    sql
  })
  structOriginalRows.value = cloneRows(structRows.value)
  structDirty.value = false
}

function rowKey(row: Record<string, unknown>): string {
  if (typeof row !== 'object' || row === null) return String(row)
  // 优先使用虚拟主键（表格有主键或无主键都会注入）
  const vpk = row.__vpk
  if (typeof vpk === 'string' && vpk) return vpk
  const cached = rowKeyMap.get(row as any)
  if (cached) return cached
  rowKeySeed.value += 1
  const id = `k${rowKeySeed.value}`
  rowKeyMap.set(row as any, id)
  return id
}

function onSelectionChanged(rows: Record<string, unknown>[]) {
  selectedRows.value = rows
  selectedCount.value = rows.length
}

const openRowCompare = () => {
  if (selectedRows.value.length < 2) {
    ElMessage.info('请选择至少 2 行数据')
    return
  }
  rowCompareRows.value = selectedRows.value.slice(0, 10)
  rowCompareVisible.value = true
  if (selectedRows.value.length > 10) {
    ElMessage.info('已取前 10 行进行对比')
  }
}

function toggleEdit() {
  if (!editCapability.value.editable) {
    ElMessage.info(editCapability.value.reason || '当前结果不可编辑')
    return
  }
  editMode.value = !editMode.value
  if (editMode.value) {
    ElMessage.info('已进入编辑模式，修改会暂存，点击“提交修改”后才会写入数据库')
  }
}

function cellValueEq(a: unknown, b: unknown): boolean {
  if (a === b) return true
  if ((a === null || a === undefined || a === '') && (b === null || b === undefined || b === '')) return true
  return String(a) === String(b)
}

function syncUpdatedRowStatus(row: Record<string, unknown>) {
  if (row.__rowStatus === 'inserted' || row.__rowStatus === 'deleted') return
  const hasPendingEdit = Array.from(editKeyMap.values()).some(v => v.row === row)
  if (hasPendingEdit) row.__rowStatus = 'updated'
  else if (row.__rowStatus === 'updated') delete row.__rowStatus
}

function onCellValueChanged(payload: { row: Record<string, unknown>; colKey: string; oldValue: unknown; newValue: unknown }) {
  const k = `${rowKey(payload.row)}::${payload.colKey}`
  if (cellValueEq(payload.oldValue, payload.newValue)) return
  // 新增行和已删除行的字段编辑不记录到 editKeyMap
  if (payload.row.__rowStatus === 'inserted' || payload.row.__rowStatus === 'deleted') return
  if (!originalCellValue.has(k)) originalCellValue.set(k, payload.oldValue)
  undoStack.value.push({ row: payload.row, colKey: payload.colKey, prev: payload.oldValue, next: payload.newValue })
  const original = originalCellValue.get(k)
  if (cellValueEq(original, payload.newValue)) {
    originalCellValue.delete(k)
    editKeyMap.delete(k)
  } else {
    editKeyMap.set(k, { row: payload.row, colKey: payload.colKey, oldValue: original, newValue: payload.newValue })
  }
  syncUpdatedRowStatus(payload.row)
  editVersion.value += 1
  gridRef.value?.redrawRows?.()
}

function setCellValue(row: Record<string, unknown>, colKey: string, newValue: unknown): boolean {
  if (!canUseRelationalRowActions.value || !row || !colKey || row.__rowStatus === 'deleted') return false
  const oldValue = row[colKey]
  if (cellValueEq(oldValue, newValue)) return false
  editMode.value = true
  row[colKey] = newValue
  onCellValueChanged({ row, colKey, oldValue, newValue })
  gridRef.value?.redrawRows?.()
  return true
}

function onCellDoubleClick(payload: { row: Record<string, unknown>; colKey: string; colLabel: string; rowIndex: number; value: unknown }) {
  if (editCapability.value.editable && editMode.value) {
    startCellEdit(payload.rowIndex, payload.colKey)
    return
  }
  emit('cell-dblclick', {
    rowIndex: payload.rowIndex,
    row: payload.row,
    colProp: payload.colKey,
    colLabel: payload.colLabel,
    value: payload.value
  })
}

function onCellKeyDown(payload: { row: Record<string, unknown>; colKey: string; rowIndex: number; event?: KeyboardEvent }) {
  const event = payload.event
  if (event?.key !== 'Enter' || event.isComposing || editMode.value) return
  event.preventDefault()
  event.stopPropagation()
  startCellEdit(payload.rowIndex, payload.colKey)
}

function startCellEdit(rowIndex: number, colKey: string): boolean {
  if (!editCapability.value.editable) {
    ElMessage.info(editCapability.value.reason || '当前结果不可编辑')
    return false
  }
  if (!colKey || rowIndex < 0) return false
  const alreadyEditing = editMode.value
  if (!editMode.value) editMode.value = true
  const openEditor = () => gridRef.value?.startEditingCell?.(rowIndex, colKey)
  if (alreadyEditing) openEditor()
  else void nextTick(openEditor)
  return true
}

const canClear = computed(() => Boolean(props.search || selectedCount.value || totalChangeCount.value))
const canClearGridState = computed(() => Boolean(activeColumnFilters.value.length || activeColumnSorts.value.length))

function onClearFilters() {
  emit('update:search', '')
  gridRef.value?.clearFilters?.()
  emit('sort-change', { prop: null, order: null })
  gridRef.value?.clearSelection?.()
  selectedCount.value = 0
  selectedRows.value = []
  editKeyMap.clear()
  originalCellValue.clear()
  undoStack.value = []
  editVersion.value += 1
  if (deletedRows.value.length) {
    for (const row of deletedRows.value) {
      delete (row as any).__rowStatus
    }
    const rows = props.resultState.rows as Record<string, unknown>[]
    props.resultState.rows = [...rows]
  }
  if (insertedRows.value.length) emit('revert-inserts')
}

function onClearGridState() {
  gridRef.value?.clearFilters?.()
  emit('sort-change', { prop: null, order: null })
}

function onGridFilterStateChange(payload: { active: Array<{ key: string; title: string; desc: string }> }) {
  activeColumnFilters.value = payload.active || []
}

function clearAllFilters() {
  gridRef.value?.clearFilters?.()
}

function clearAllSorts() {
  emit('sort-change', { prop: null, order: null })
}

function clearOneFilter(key: string) {
  gridRef.value?.clearFilterFor?.(key)
}

function clearOneSort(key: string) {
  if (!props.sort?.key) return
  if (props.sort.key !== key) return
  emit('sort-change', { prop: null, order: null })
}

function onInsertRow() {
  if (!editCapability.value.editable) {
    ElMessage.info(editCapability.value.reason || '当前结果不可编辑')
    return
  }
  emit('insert-row')
}

function onDuplicateSelected() {
  if (!editCapability.value.editable) {
    ElMessage.info(editCapability.value.reason || '当前结果不可编辑')
    return
  }
  if (!selectedRows.value.length) return
  emit('duplicate-rows', selectedRows.value)
}

const importInputRef = ref<HTMLInputElement | null>(null)

function openImportPicker() {
  if (!editCapability.value.editable) {
    ElMessage.info(editCapability.value.reason || '当前结果不可编辑')
    return
  }
  importInputRef.value?.click?.()
}

/* ========= Import preview ========= */
const importPreviewVisible = ref(false)
const importPreviewFileName = ref('')
const importPreviewColumns = ref<{ prop: string; label: string }[]>([])
const importPreviewRows = ref<Record<string, unknown>[]>([])
const importPendingPayload = ref<{ columns: { prop: string; label: string }[]; rows: Record<string, unknown>[] } | null>(null)

function cancelImport() {
  importPreviewVisible.value = false
  importPendingPayload.value = null
}

function confirmImport() {
  if (!editCapability.value.editable) {
    ElMessage.info(editCapability.value.reason || '当前结果不可编辑')
    cancelImport()
    return
  }
  if (!importPendingPayload.value) return
  emit('import-result', importPendingPayload.value)
  ElMessage.success(`已导入 ${importPendingPayload.value.rows.length.toLocaleString('zh-CN')} 行，请点击「提交修改」写入数据库`)
  importPreviewVisible.value = false
  importPendingPayload.value = null
}

function normalizeHeaderCell(v: unknown, idx: number): string {
  const s = String(v ?? '').trim()
  return s ? s : `col_${idx + 1}`
}

function parseCsv(text: string): string[][] {
  const rows: string[][] = []
  let row: string[] = []
  let field = ''
  let inQuotes = false

  const pushField = () => {
    row.push(field)
    field = ''
  }
  const pushRow = () => {
    rows.push(row)
    row = []
  }

  const src = text.replace(/\r\n/g, '\n').replace(/\r/g, '\n')
  for (let i = 0; i < src.length; i++) {
    const ch = src[i]
    if (inQuotes) {
      if (ch === '"') {
        const next = src[i + 1]
        if (next === '"') {
          field += '"'
          i++
        } else {
          inQuotes = false
        }
      } else {
        field += ch
      }
    } else {
      if (ch === '"') {
        inQuotes = true
      } else if (ch === ',') {
        pushField()
      } else if (ch === '\n') {
        pushField()
        pushRow()
      } else {
        field += ch
      }
    }
  }
  pushField()
  if (row.length > 1 || (row.length === 1 && row[0] !== '') || rows.length) pushRow()
  return rows.filter(r => r.some(c => String(c ?? '').trim() !== ''))
}

function tableToColumnsAndRows(table: unknown[][]): { columns: WorkbenchBrowserResult['columns']; rows: Record<string, unknown>[] } {
  const header = (table[0] || []).map((v, i) => normalizeHeaderCell(v, i))
  const cols = header.map(h => ({ prop: h, label: h }))
  const outRows = table.slice(1).map(r => {
    const obj: Record<string, unknown> = {}
    for (let i = 0; i < header.length; i++) obj[header[i]] = r?.[i] ?? null
    return obj
  })
  return { columns: cols, rows: outRows }
}

async function onImportFileChange(e: Event) {
  const input = e.target as HTMLInputElement
  const file = input.files?.[0]
  input.value = ''
  if (!file) return
  if (!editCapability.value.editable) {
    ElMessage.info(editCapability.value.reason || '当前结果不可编辑')
    return
  }

  const name = file.name.toLowerCase()
  try {
    if (name.endsWith('.xlsx') || name.endsWith('.xls')) {
      const buf = await file.arrayBuffer()
      const wb = XLSX.read(buf, { type: 'array' })
      const sheetName = wb.SheetNames?.[0]
      if (!sheetName) throw new Error('空文件')
      const sheet = wb.Sheets[sheetName]
      const table = XLSX.utils.sheet_to_json(sheet, { header: 1, raw: false }) as unknown[][]
      const { columns, rows } = tableToColumnsAndRows(table)
      importPreviewFileName.value = file.name
      importPreviewColumns.value = columns
      importPreviewRows.value = rows
      importPendingPayload.value = { columns, rows }
      importPreviewVisible.value = true
      return
    }

    if (name.endsWith('.csv')) {
      const text = await file.text()
      const table = parseCsv(text)
      const { columns, rows } = tableToColumnsAndRows(table as any)
      importPreviewFileName.value = file.name
      importPreviewColumns.value = columns
      importPreviewRows.value = rows
      importPendingPayload.value = { columns, rows }
      importPreviewVisible.value = true
      return
    }

    ElMessage.warning('仅支持导入 .xlsx / .csv')
  } catch (err: any) {
    ElMessage.error(err?.message || '导入失败')
  }
}

async function downloadText(filename: string, text: string, mime: string) {
  const blob = new Blob([text], { type: mime })
  return saveBlob(filename, blob)
}

async function downloadBlob(filename: string, blob: Blob) {
  return saveBlob(filename, blob)
}

async function saveBlob(filename: string, blob: Blob) {
  try {
    // 不在此处提示成功，交由调用方在拿到 true 后提示，避免"取消误报成功"与双重提示。
    return await saveBlobFile(filename, blob)
  } catch (e: any) {
    ElMessage.error('保存失败: ' + e.message)
    return false
  }
}

function openColumnSettings() {
  gridRef.value?.openColumnSettings?.()
}

type ExportKind = 'page' | 'all' | 'selected'

function pickExportRows(kind: ExportKind): Record<string, unknown>[] {
  if (kind === 'selected') return selectedRows.value
  if (kind === 'page') return props.pagedRows as any
  return props.resultState.rows as any
}

const fullExportLoading = ref(false)

function buildFullExportPayload(format: DataExportFormat): DataExportRequest | null {
  if (!props.dataSourceId) {
    ElMessage.warning('请先选择数据源')
    return null
  }
  const fileBase = props.resultState.tableName || 'query_result'
  if (props.resultState.paginationSql) {
    return {
      dataSourceId: props.dataSourceId,
      databaseName: props.databaseName,
      schemaName: props.schemaName,
      sourceType: 'SQL',
      sql: props.resultState.paginationSql,
      format,
      channel: 'STANDARD',
      fileName: `${fileBase}_${new Date().toISOString().slice(0, 10)}`,
      splitRows: 100000,
      compressed: false,
      includeHeader: true,
      fetchSize: 1000
    }
  }
  if (props.resultState.tableName) {
    return {
      dataSourceId: props.dataSourceId,
      databaseName: props.databaseName,
      schemaName: props.schemaName,
      sourceType: 'TABLE',
      tableName: props.resultState.tableName,
      format,
      channel: 'STANDARD',
      fileName: `${fileBase}_${new Date().toISOString().slice(0, 10)}`,
      splitRows: 100000,
      compressed: false,
      includeHeader: true,
      fetchSize: 1000
    }
  }
  ElMessage.warning('当前结果缺少原始 SQL，无法发起全量导出')
  return null
}

async function startFullExport(format: DataExportFormat) {
  if (fullExportLoading.value) return
  const payload = buildFullExportPayload(format)
  if (!payload) return
  fullExportLoading.value = true
  try {
    const estimate = await estimateDataExport(payload)
    if (!estimate.ordinaryExportSupported) {
      await ElMessageBox.confirm(
        `预计 ${formatRows(estimate.estimatedRows)} 行，已超过普通全量导出上限 ${formatRows(estimate.ordinaryThresholdRows)} 行。请使用插件中心的大数据导出功能进行分片和压缩包导出。`,
        '建议使用大数据导出',
        {
          type: 'warning',
          confirmButtonText: '打开大数据导出',
          cancelButtonText: '取消'
        }
      )
      openBigDataExport(payload)
      return
    }

    let backgroundOnly = false
    try {
      await ElMessageBox.confirm(
        `预计导出 ${formatRows(estimate.estimatedRows)} 行，将在后台生成 ${format} 文件。请选择导出方式。`,
        '全量导出',
        {
          type: 'info',
          confirmButtonText: '后台导出',
          cancelButtonText: '完成后自动下载',
          distinguishCancelAndClose: true
        }
      )
      backgroundOnly = true
    } catch (action: any) {
      if (action === 'cancel') {
        backgroundOnly = false
      } else {
        return
      }
    }
    const task = await createDataExportTask(payload)
    const exportName = task.fileName || payload.fileName || `数据导出-${Date.now()}`
    publishAppNotification({
      id: `export-task:${task.taskId}`,
      dedupeKey: `export-task:${task.taskId}`,
      kind: 'task',
      level: 'info',
      status: task.status === 'PENDING' ? 'pending' : 'running',
      title: backgroundOnly ? '后台导出任务已创建' : '导出任务已创建',
      message: `${exportName} · 完成后会在通知中心提醒`,
      progress: task.progress || 0,
      action: { type: 'open-tool', toolId: 'export-tasks', label: '查看任务' },
      metadata: { taskId: task.taskId, fileName: exportName }
    })
    if (backgroundOnly) {
      ElMessage.success('导出任务已创建，可在工具中心的导出任务中查看和下载')
      return
    }
    ElMessage.success('导出任务已创建，完成后将自动下载')
    const finished = await waitForExportTask(task.taskId)
    if (finished.status === 'SUCCESS') {
      const blob = await downloadDataExportFile(finished.taskId)
      const saved = await downloadBlob(finished.fileName || `${payload.fileName || 'export'}.${format.toLowerCase()}`, blob)
      if (saved) ElMessage.success('全量导出完成')
    } else {
      ElMessage.error(finished.message || '全量导出失败')
    }
  } catch (e: any) {
    if (e === 'cancel' || e?.message === 'cancel') return
    ElMessage.error(e?.message || '全量导出失败')
  } finally {
    fullExportLoading.value = false
  }
}

async function waitForExportTask(taskId: string) {
  // 轮询走 silent：单次请求失败不弹右下角全局通知（否则每 1.2 秒一条），
  // 并容忍瞬时失败——连续多次才判定为真失败，具备恢复能力。
  let consecutiveErrors = 0
  for (let i = 0; i < 600; i++) {
    try {
      const task = await getDataExportTask(taskId, { silent: true })
      consecutiveErrors = 0
      if (task.status === 'SUCCESS' || task.status === 'FAILED') return task
    } catch (e) {
      if (++consecutiveErrors >= 5) throw e
    }
    await sleep(1200)
  }
  throw new Error('导出任务超时，请稍后到工具中心的导出任务中查看')
}

function openBigDataExport(payload: DataExportRequest) {
  const key = `${Date.now()}-${Math.random().toString(36).slice(2)}`
  sessionStorage.setItem(`big-data-export:${key}`, JSON.stringify({
    dataSourceId: payload.dataSourceId,
    databaseName: payload.databaseName,
    schemaName: payload.schemaName,
    tableName: payload.tableName,
    sql: payload.sql,
    fileName: payload.fileName
  }))
  router.push({ path: '/tools', query: { tool: 'big-data-export', exportContext: key } })
}

function sleep(ms: number) {
  return new Promise(resolve => setTimeout(resolve, ms))
}

function formatRows(value?: number) {
  return Number(value || 0).toLocaleString('zh-CN')
}

function toPreviewText(v: unknown): string {
  if (v === null || typeof v === 'undefined') return 'NULL'
  if (typeof v === 'string') return v
  if (typeof v === 'number' || typeof v === 'boolean') return String(v)
  try {
    return JSON.stringify(v)
  } catch {
    return String(v)
  }
}

const changesList = computed(() => {
  editVersion.value
  const cols = props.resultState.columns || []
  const colTitleMap = new Map(cols.map(c => [c.prop, c.label] as const))
  const rows = props.resultState.rows || []
  return Array.from(editKeyMap.values()).map(v => {
    const idx = rows.indexOf(v.row as any)
    return {
      rowNo: idx >= 0 ? idx + 1 : 0,
      colTitle: colTitleMap.get(v.colKey) || v.colKey,
      oldValue: toPreviewText(v.oldValue),
      newValue: toPreviewText(v.newValue),
      row: v.row,
      colKey: v.colKey,
      oldRaw: v.oldValue,
      newRaw: v.newValue
    }
  })
})

const insertedList = computed(() => {
  const rows = props.resultState.rows || []
  return insertedRows.value.map(row => {
    const rowIdx = rows.indexOf(row)
    const summary = Object.entries(row)
      .filter(([k]) => !k.startsWith('__'))
      .map(([k, v]) => `${k}=${toPreviewText(v)}`)
      .join(', ')
    return { rowNo: rowIdx >= 0 ? rowIdx + 1 : 0, summary, row }
  })
})

const deletedList = computed(() => {
  const rows = props.resultState.rows || []
  return deletedRows.value.map(row => {
    const rowIdx = rows.indexOf(row)
    const summary = Object.entries(row)
      .filter(([k]) => !k.startsWith('__'))
      .map(([k, v]) => `${k}=${toPreviewText(v)}`)
      .join(', ')
    return { rowNo: rowIdx >= 0 ? rowIdx + 1 : 0, summary, row }
  })
})

const previewSqlResult = computed(() => {
  try {
    if (!editCapability.value.editable || !props.resultState.tableName) return { sql: '', error: '' }
    const tableName = props.resultState.tableName
    const pkCols = props.resultState.primaryKeyColumns || []
    const dbType = props.dbType || 'MYSQL'
    const schemaName = props.schemaName || undefined
    const sqls: string[] = []

    // INSERTs
    for (const row of insertedRows.value) {
      const sql = generateInsertSql(tableName, row, dbType, schemaName)
      if (sql) sqls.push(sql)
    }

    // UPDATEs
    if (editKeyMap.size) {
      const insertedSet = new Set(insertedRows.value)
      const deletedSet = new Set(deletedRows.value)
      const changes: CellChange[] = Array.from(editKeyMap.values())
        .filter(v => !insertedSet.has(v.row) && !deletedSet.has(v.row))
        .map(v => ({
          row: v.row,
          colKey: v.colKey,
          oldValue: v.oldValue,
          newValue: v.newValue
        }))
      sqls.push(...generateUpdateSqlsFromChanges(tableName, changes, pkCols, dbType, schemaName))
    }

    // DELETEs
    for (const row of deletedRows.value) {
      if (row.__rowStatus === 'inserted') continue
      const sql = generateDeleteSql(tableName, row, pkCols, dbType, schemaName)
      if (sql) sqls.push(sql)
    }

    return { sql: sqls.join('\n'), error: '' }
  } catch (error: unknown) {
    return {
      sql: '',
      error: error instanceof Error ? error.message : '无法生成安全的行级 SQL'
    }
  }
})
const previewSql = computed(() => previewSqlResult.value.sql)

function openChanges() {
  if (!editCapability.value.editable) {
    ElMessage.info(editCapability.value.reason || '当前结果不可编辑')
    return
  }
  if (previewSqlResult.value.error) {
    ElMessage.error(previewSqlResult.value.error)
    return
  }
  changesOpen.value = true
}

const ddlOpen = ref(false)
const ddlText = ref('')
const ddlLoading = ref(false)

async function onViewDdl() {
  if (!props.resultState.tableName || !props.dataSourceId) return
  ddlOpen.value = true
  ddlLoading.value = true
  try {
    const res = await exportTableDdl(
      props.dataSourceId,
      props.resultState.tableName,
      props.databaseName,
      props.schemaName
    )
    ddlText.value = (res as any)?.data ?? String(res ?? '')
  } catch (e: any) {
    ElMessage.error(e?.message || '获取 DDL 失败')
    ddlText.value = ''
  } finally {
    ddlLoading.value = false
  }
}

function clearEditState() {
  editKeyMap.clear()
  originalCellValue.clear()
  undoStack.value = []
  editVersion.value += 1
}

function commitChanges() {
  if (!editCapability.value.editable) {
    ElMessage.info(editCapability.value.reason || '当前结果不可编辑')
    return
  }
  if (previewSqlResult.value.error) {
    ElMessage.error(previewSqlResult.value.error)
    return
  }
  const insertedSet = new Set(insertedRows.value)
  const deletedSet = new Set(deletedRows.value)
  const updates = Array.from(editKeyMap.values())
    .filter(v => !insertedSet.has(v.row) && !deletedSet.has(v.row) && !cellValueEq(v.oldValue, v.newValue))
    .map(v => ({
      row: v.row,
      colKey: v.colKey,
      oldValue: v.oldValue,
      newValue: v.newValue
    }))
  const inserts = insertedRows.value.filter(r => !deletedSet.has(r)).slice()
  const deletes = deletedRows.value.filter(r => r.__rowStatus !== 'inserted').slice()
  if (!updates.length && !inserts.length && !deletes.length) return
  emit('commit-changes', { updates, inserts, deletes })
  // 不在这里清除编辑状态，等父组件执行成功后通过 clearEditState() 清除
}

async function exportCsv(kind: ExportKind) {
  const text = formatResultGrid('csv', props.resultState.columns, pickExportRows(kind), {
    includeHeader: true,
    rowDelimiter: '\r\n',
    nullText: 'NULL',
    suffix: '\r\n',
  })
  const saved = await downloadText(`result_${kind}.csv`, text, 'text/csv;charset=utf-8')
  if (saved) ElMessage.success('已导出')
}

type SmallTextExportFormat = 'tsv' | 'markdown' | 'json'

async function exportSmallText(format: SmallTextExportFormat, kind: ExportKind = 'all') {
  const rows = pickExportRows(kind)
  const text = format === 'tsv'
    ? formatResultGrid('tsv', props.resultState.columns, rows, {
        includeHeader: true,
        rowDelimiter: '\r\n',
        nullText: 'NULL',
        suffix: '\r\n',
      })
    : format === 'markdown'
      ? formatResultGrid('markdown', props.resultState.columns, rows, { includeHeader: true })
      : formatResultGrid('json', props.resultState.columns, rows, { pretty: 2 })
  const meta = {
    tsv: { extension: 'tsv', mime: 'text/tab-separated-values;charset=utf-8' },
    markdown: { extension: 'md', mime: 'text/markdown;charset=utf-8' },
    json: { extension: 'json', mime: 'application/json;charset=utf-8' },
  }[format]
  const saved = await downloadText(`result_${kind}.${meta.extension}`, text, meta.mime)
  if (saved) ElMessage.success('已导出')
}

async function exportXlsx(kind: ExportKind) {
  const cols = props.resultState.columns
  const header = cols.map(c => c.label)
  const body = pickExportRows(kind).map(r => cols.map(c => (r as any)[c.prop]))
  const sheet = XLSX.utils.aoa_to_sheet([header, ...body])
  const wb = XLSX.utils.book_new()
  XLSX.utils.book_append_sheet(wb, sheet, 'Result')
  const out = XLSX.write(wb, { bookType: 'xlsx', type: 'array' })
  const blob = new Blob([out], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' })
  const saved = await downloadBlob(`result_${kind}.xlsx`, blob)
  if (saved) ElMessage.success('已导出')
}

function escapeSqlValue(v: unknown): string {
  if (v === null || typeof v === 'undefined') return 'NULL'
  if (typeof v === 'number') return Number.isFinite(v) ? String(v) : 'NULL'
  if (typeof v === 'boolean') return postgresBooleanLiteral(v, props.dbType) ?? (v ? '1' : '0')
  const s = String(v)
  // 纯数字字符串不加引号，避免数字列类型不匹配
  if (/^-?\d+(\.\d+)?$/.test(s)) return s
  return `'${s.replace(/'/g, "''")}'`
}

async function exportInsertSql(kind: ExportKind) {
  if (!canExportInsertSql.value) {
    ElMessage.info('当前数据库结果不支持 INSERT SQL 导出')
    return
  }
  const cols = props.resultState.columns.map(c => c.prop)
  const table = props.resultState.tableName || 'result_table'
  const lines = pickExportRows(kind).map(r => {
    const vals = cols.map(k => escapeSqlValue((r as any)[k])).join(', ')
    return `INSERT INTO ${tRef(table)} (${cols.map(c => qId(c)).join(', ')}) VALUES (${vals});`
  })
  const saved = await downloadText(`result_${kind}_insert.sql`, `${lines.join('\n')}\n`, 'text/plain;charset=utf-8')
  if (saved) ElMessage.success('已导出')
}

function getCssToken(name: string, fallback: string) {
  if (typeof document === 'undefined') return fallback
  return getComputedStyle(document.documentElement).getPropertyValue(name).trim() || fallback
}

function getExportDocumentTheme() {
  return {
    text: getCssToken('--text-primary', '#333333'),
    muted: getCssToken('--text-secondary', '#666666'),
    border: getCssToken('--border-color', '#333333'),
    headerBg: getCssToken('--bg-elevated', '#f2f2f2')
  }
}

function exportPdf(kind: ExportKind) {
  const cols = props.resultState.columns
  const rows = pickExportRows(kind)
  const tableName = props.resultState.tableName || 'Query Result'
  const now = new Date().toLocaleString()
  const exportTheme = getExportDocumentTheme()

  const ths = cols.map(c => `<th style="border:1px solid ${exportTheme.border};padding:6px 8px;background:${exportTheme.headerBg};font-weight:600;text-align:left;white-space:nowrap;">${escapeHtml(c.label)}</th>`).join('')
  const trs = rows.map(r => {
    const tds = cols.map(c => {
      const v = toPreviewText((r as any)[c.prop])
      return `<td style="border:1px solid ${exportTheme.border};padding:5px 8px;text-align:left;">${escapeHtml(v)}</td>`
    }).join('')
    return `<tr>${tds}</tr>`
  }).join('')

  const html = `<!DOCTYPE html>
<html>
<head>
<meta charset="utf-8">
<title>${escapeHtml(tableName)}</title>
<style>
body{font-family:"Segoe UI",Roboto,Helvetica,Arial,sans-serif;margin:20px;color:${exportTheme.text}}
h2{margin:0 0 4px;font-size:18px}
.meta{margin-bottom:12px;font-size:12px;color:${exportTheme.muted}}
table{border-collapse:collapse;width:100%;font-size:12px}
th,td{word-break:break-all}
@media print{
  body{margin:10px}
  table{page-break-inside:auto}
  tr{page-break-inside:avoid;page-break-after:auto}
  thead{display:table-header-group}
}
</style>
</head>
<body>
<h2>${escapeHtml(tableName)}</h2>
<div class="meta">导出时间: ${now} &nbsp;|&nbsp; 共 ${rows.length} 条记录</div>
<table>
<thead><tr>${ths}</tr></thead>
<tbody>${trs}</tbody>
</table>
</body>
</html>`

  const w = window.open('', '_blank')
  if (!w) {
    ElMessage.warning('请允许弹出窗口以导出 PDF')
    return
  }
  w.document.write(html)
  w.document.close()
  w.focus()
  setTimeout(() => { w.print() }, 300)
  ElMessage.success('请在弹出的打印对话框中选择「另存为 PDF」')
}

function escapeHtml(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
}

function onExport(cmd: string) {
  if (cmd.startsWith('insert_') && !canExportInsertSql.value) {
    ElMessage.info('当前数据库结果不支持 INSERT SQL 导出')
    return
  }
  if (cmd === 'xlsx_loaded' || cmd === 'xlsx_all') exportXlsx('all')
  if (cmd === 'xlsx_full') startFullExport('XLSX')
  if (cmd === 'xlsx_page') exportXlsx('page')
  if (cmd === 'xlsx_selected') exportXlsx('selected')
  if (cmd === 'csv_loaded' || cmd === 'csv_all') exportCsv('all')
  if (cmd === 'tsv_loaded') exportSmallText('tsv')
  if (cmd === 'markdown_loaded') exportSmallText('markdown')
  if (cmd === 'json_loaded') exportSmallText('json')
  if (cmd === 'csv_full') startFullExport('CSV')
  if (cmd === 'csv_page') exportCsv('page')
  if (cmd === 'csv_selected') exportCsv('selected')
  if (cmd === 'insert_loaded' || cmd === 'insert_all') exportInsertSql('all')
  if (cmd === 'insert_page') exportInsertSql('page')
  if (cmd === 'insert_selected') exportInsertSql('selected')
  if (cmd === 'pdf_loaded' || cmd === 'pdf_all') exportPdf('all')
  if (cmd === 'pdf_page') exportPdf('page')
  if (cmd === 'pdf_selected') exportPdf('selected')
}

async function onDeleteSelected() {
  if (!editCapability.value.editable) {
    ElMessage.info(editCapability.value.reason || '当前结果不可编辑')
    return
  }
  if (!selectedRows.value.length) return
  const rows = props.resultState.rows as Record<string, unknown>[]
  const selectedSet = new Set(selectedRows.value)
  for (let i = rows.length - 1; i >= 0; i--) {
    const row = rows[i]
    if (!selectedSet.has(row)) continue
    if (row.__rowStatus === 'inserted') {
      rows.splice(i, 1) // 新增行直接移除，无需后端操作
    } else {
      row.__rowStatus = 'deleted'
    }
  }
  props.resultState.rows = [...rows] // 触发刷新
  gridRef.value?.clearSelection?.()
  selectedCount.value = 0
  selectedRows.value = []
}

const canUndo = computed(() => Boolean(undoStack.value.length))

function toggleFloatingFilters() {
  showFloatingFilters.value = !showFloatingFilters.value
}

function updateEditMapAfterCellSet(row: Record<string, unknown>, colKey: string) {
  const k = `${rowKey(row)}::${colKey}`
  const original = originalCellValue.get(k)
  const cur = (row as any)[colKey]
  if (!originalCellValue.has(k)) return
  if (cellValueEq(cur, original)) {
    originalCellValue.delete(k)
    editKeyMap.delete(k)
  } else {
    editKeyMap.set(k, { row, colKey, oldValue: original, newValue: cur })
  }
  syncUpdatedRowStatus(row)
  editVersion.value += 1
}

function undoOne() {
  const h = undoStack.value.pop()
  if (!h) return
  ;(h.row as any)[h.colKey] = h.prev
  updateEditMapAfterCellSet(h.row, h.colKey)
  gridRef.value?.redrawRows?.()
}

function onRevertAll() {
  if (editKeyMap.size) {
    for (const v of editKeyMap.values()) {
      ;(v.row as any)[v.colKey] = v.oldValue
    }
    clearEditState()
  }
  if (deletedRows.value.length) {
    for (const row of deletedRows.value) {
      delete (row as any).__rowStatus
    }
    // 触发表格刷新
    const rows = props.resultState.rows as Record<string, unknown>[]
    props.resultState.rows = [...rows]
  }
  if (insertedRows.value.length) {
    emit('revert-inserts')
  }
  changesOpen.value = false
  ElMessage.success('已撤销')
}

watch(() => props.modelValue, (tab) => {
  if (tab === 'console') {
    loadConsoleHistory()
  }
})

watch(() => [props.dataSourceId, props.databaseName, consoleScope.value], () => {
  if (props.modelValue === 'console') {
    consolePage.value = 1
    loadConsoleHistory()
  }
})

watch(() => props.running, (running, prev) => {
  if (prev && !running && props.modelValue === 'console') {
    loadConsoleHistory()
  }
})

defineExpose({
  clearEditState,
  closeChangesDrawer: () => { changesOpen.value = false },
  setCellValue,
  startCellEdit,
  resultAiAnswer,
  resultAiLoading
})
</script>

<style scoped>
.result {
  min-height: 0;
  display: flex;
  flex-direction: column;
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
  overflow: auto;
  padding: 10px;
  background: color-mix(in srgb, var(--bg-panel) 92%, transparent);
}
.result-code-card {
  min-height: 100%;
  display: flex;
  flex-direction: column;
  border-radius: 8px;
  border: 1px solid color-mix(in srgb, var(--border-color) 86%, transparent);
  background: var(--bg-elevated);
  overflow: hidden;
}
.result-code-card.is-success {
  border-left: 3px solid color-mix(in srgb, var(--success) 82%, var(--text-primary));
}
.result-code-card.is-error {
  border-left: 3px solid color-mix(in srgb, var(--danger) 84%, var(--text-primary));
}
.result-code-card.is-partial {
  border-left: 3px solid color-mix(in srgb, var(--warning) 84%, var(--text-primary));
}
.result-code-status {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  padding: 10px 12px;
  border-bottom: 1px solid color-mix(in srgb, var(--border-color) 80%, transparent);
  background: color-mix(in srgb, var(--bg-hover) 54%, transparent);
}
.result-code-status-left {
  min-width: 0;
  display: flex;
  align-items: center;
  gap: 10px;
}
.result-code-status-icon {
  width: 24px;
  height: 24px;
  border-radius: 999px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  flex: 0 0 auto;
  background: color-mix(in srgb, var(--success) 14%, transparent);
  color: color-mix(in srgb, var(--success) 90%, var(--text-primary));
}
.result-code-card.is-error .result-code-status-icon {
  background: color-mix(in srgb, var(--danger) 14%, transparent);
  color: color-mix(in srgb, var(--danger) 92%, var(--text-primary));
}
.result-code-card.is-partial .result-code-status-icon {
  background: color-mix(in srgb, var(--warning) 16%, transparent);
  color: color-mix(in srgb, var(--warning) 92%, var(--text-primary));
}
.result-code-status-text {
  min-width: 0;
}
.result-code-title {
  font-size: 13px;
  font-weight: 700;
  color: var(--text-primary);
}
.result-code-subtitle {
  margin-top: 2px;
  max-width: 760px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-size: 12px;
  color: var(--text-secondary);
}
.result-code-status-actions {
  flex: 0 0 auto;
}
.result-code {
  flex: 1;
  margin: 0;
  padding: 12px;
  font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
  font-size: 12px;
  line-height: 1.55;
  color: var(--text-primary);
  white-space: pre-wrap;
  word-break: break-word;
  background:
    linear-gradient(color-mix(in srgb, var(--bg-elevated) 96%, transparent), color-mix(in srgb, var(--bg-elevated) 96%, transparent)),
    repeating-linear-gradient(
      to bottom,
      transparent 0,
      transparent 22px,
      color-mix(in srgb, var(--border-color) 22%, transparent) 22px,
      color-mix(in srgb, var(--border-color) 22%, transparent) 23px
    );
}
.result-code-line {
  display: block;
}
.result-code-line.is-fail-line {
  color: color-mix(in srgb, var(--danger) 90%, var(--text-primary));
  font-weight: 600;
}
.result-code-line.is-ok-line {
  color: color-mix(in srgb, var(--success) 84%, var(--text-primary));
}
.result-inner-tabs {
  flex: 1;
  min-height: 0;
  display: flex;
  flex-direction: column;
}
.result-inner-tabs :deep(.el-tabs__header) {
  margin: 0 0 2px;
}
.result-inner-tabs :deep(.el-tabs__content) {
  flex: 1;
  min-height: 0;
  display: flex;
  flex-direction: column;
}
.result-inner-tabs :deep(.el-tab-pane) {
  flex: 1;
  min-height: 0;
  height: 100%;
}
/* dataOnly mode: hide tab bar, show only the data content */
.result.data-only .result-inner-tabs :deep(.el-tabs__header) {
  display: none;
}
.result.data-only .result-inner-tabs :deep(.el-tabs__content) {
  padding-top: 0;
}
.result-inner-tabs.no-header :deep(.el-tabs__header) {
  display: none;
}
.result-inner-tabs.no-header :deep(.el-tabs__content) {
  padding-top: 0;
}
.result.card {
  display: flex;
  flex-direction: column;
  height: 100%;
  min-height: 0;
  overflow: hidden;
}
.result-data-wrap {
  height: 100%;
  display: grid;
  grid-template-rows: auto minmax(0, 1fr) auto;
  gap: 2px;
  min-height: 0;
}
.result-data-wrap.without-toolbar {
  grid-template-rows: minmax(0, 1fr) auto;
}
.table-list-pane {
  height: 100%;
  min-height: 0;
  display: grid;
  grid-template-rows: auto minmax(0, 1fr);
}
.table-list-summary {
  display: flex;
  align-items: center;
  gap: 12px;
  padding: 8px 12px;
  color: var(--text-secondary);
  font-size: 12px;
  border-bottom: 1px solid var(--border-color);
}
.table-list-summary strong {
  color: var(--text-primary);
}
.result-empty-hint {
  padding: 12px;
  color: var(--text-muted);
  font-size: 12px;
}
.result-data-toolbar {
  display: flex;
  flex-direction: column;
  gap: 4px;
  flex-shrink: 0;
  min-width: 0;
  overflow: hidden;
  padding: 4px 6px;
  border: 1px solid color-mix(in srgb, var(--border-color) 75%, transparent);
  border-radius: 10px;
  background: color-mix(in srgb, var(--bg-panel) 94%, var(--bg-elevated));
}
.result-ddl-editor {
  min-height: 0;
  border: 1px solid color-mix(in srgb, var(--border-color) 75%, transparent);
  border-radius: 10px;
  overflow: hidden;
  background: color-mix(in srgb, var(--bg-panel) 92%, transparent);
}
.result-toolbar-row {
  display: flex;
  align-items: center;
  gap: 8px;
  min-width: 0;
  overflow-x: auto;
  overflow-y: hidden;
}
.result-toolbar-row {
  scrollbar-width: thin;
  scrollbar-color: var(--scrollbar-thumb) transparent;
}
.result-toolbar-row::-webkit-scrollbar {
  height: 6px;
}
.result-toolbar-row::-webkit-scrollbar-track {
  background: transparent;
}
.result-toolbar-row::-webkit-scrollbar-thumb {
  border: 1px solid transparent;
  border-radius: 999px;
  background: var(--scrollbar-thumb);
  background-clip: padding-box;
}
.result-toolbar-row::-webkit-scrollbar-thumb:hover {
  background: var(--scrollbar-thumb-hover);
  background-clip: padding-box;
}
.result-filter {
  width: 200px;
  flex: 0 1 auto;
  min-width: 120px;
}
.result-query-mode {
  flex: 0 0 auto;
}
.result-query-mode :deep(.result-query-mode-icon) {
  font-size: 14px;
}
.result-query-mode.is-active {
  color: var(--el-color-primary, #409eff);
  background: color-mix(in srgb, var(--el-color-primary, #409eff) 12%, transparent);
}
.result-database-query {
  display: flex;
  flex-direction: column;
  gap: 6px;
  padding: 8px 10px;
  border-top: 1px solid var(--el-border-color-lighter);
  background: color-mix(in srgb, var(--el-fill-color-light) 72%, transparent);
}
.result-database-query-head,
.result-database-rule {
  display: flex;
  align-items: center;
  gap: 6px;
}
.result-database-query-head > span {
  color: var(--el-text-color-secondary);
  font-size: 12px;
  margin-right: auto;
}
.rule-conjunction { width: 76px; }
.rule-column { width: 160px; }
.rule-operator { width: 118px; }
.rule-value { width: 180px; }
.rule-kind { width: 76px; color: var(--el-text-color-secondary); text-align: center; }
.result-query-preview summary {
  cursor: pointer;
  color: var(--el-color-primary);
  font-size: 12px;
}
.result-query-preview pre {
  margin: 6px 0 0;
  max-height: 180px;
  overflow: auto;
  padding: 8px;
  border-radius: 4px;
  background: var(--el-fill-color-darker);
  white-space: pre-wrap;
  font-size: 12px;
}
.result-data-count {
  color: var(--text-muted);
  font-size: 11px;
  font-variant-numeric: tabular-nums;
}
.result-data-selected {
  color: var(--accent);
  font-size: 11px;
  font-variant-numeric: tabular-nums;
  font-family: ui-monospace, Menlo, Consolas, monospace;
}
.result-page-size {
  width: 92px;
}
.result-actionbar {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  flex-shrink: 0;
}
.result-toolbar-spacer {
  flex: 1;
}
.result-action-group {
  display: inline-flex;
  align-items: center;
  gap: 6px;
}
.result-action-divider {
  width: 1px;
  height: 16px;
  background: color-mix(in srgb, var(--border-color) 75%, transparent);
}
.wb-icon-btn {
  width: 26px;
  height: 26px;
  padding: 0;
  border-radius: 8px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  color: var(--text-secondary);
}
.wb-icon-btn.el-button--default {
  background: transparent;
  border-color: transparent;
}
.wb-icon-btn.el-button--default:hover {
  background: color-mix(in srgb, var(--bg-hover) 60%, transparent);
  color: var(--text-primary);
}
.wb-icon-btn :deep(.el-icon) {
  font-size: 13px;
}
.view-switcher-btn {
  width: 40px;
  position: relative;
}
.view-switcher-btn .dropdown-arrow {
  position: absolute;
  right: 2px;
  bottom: 2px;
  font-size: 9px;
  opacity: 0.7;
}
.view-switcher-btn.view-grid {
  color: var(--el-color-primary, #409eff);
}
.view-switcher-btn.view-tree {
  color: var(--el-color-success, #67c23a);
}
.view-switcher-btn.view-json {
  color: var(--el-color-warning, #e6a23c);
}
.view-switcher-btn.view-form {
  color: var(--el-color-purple, #9c5cff);
}
.view-switcher-btn.is-active {
  background: color-mix(in srgb, currentColor 12%, transparent);
}
:deep(.el-dropdown-menu__item) {
  display: flex;
  align-items: center;
  gap: 8px;
}
:deep(.el-dropdown-menu__item.is-active) {
  background: color-mix(in srgb, var(--accent) 10%, transparent);
  color: var(--text-primary);
}
:deep(.el-dropdown-menu__item small) {
  margin-left: auto;
  color: var(--text-secondary);
  font-size: 11px;
}

@media (max-width: 1180px) {
  .result-toolbar-row {
    gap: 4px;
  }
  .result-actionbar {
    gap: 4px;
  }
  .result-action-group {
    gap: 2px;
  }
  .result-action-divider {
    margin: 0 1px;
  }
  .wb-icon-btn {
    width: 24px;
    height: 24px;
    border-radius: 6px;
  }
  .view-switcher-btn {
    width: 36px;
  }
}
.wb-icon-btn .iconfont,
.wb-icon-btn .iconfont-ui {
  font-size: 13px;
}
.wb-mini-btn {
  height: 26px;
  padding: 0 10px;
  border-radius: 8px;
  display: inline-flex;
  align-items: center;
  gap: 6px;
  font-size: 12px;
  font-weight: 500;
  border-color: color-mix(in srgb, var(--border-color) 80%, transparent);
  background: color-mix(in srgb, var(--bg-elevated) 70%, transparent);
  color: var(--text-secondary);
}
.wb-mini-btn:hover {
  border-color: color-mix(in srgb, var(--accent) 40%, var(--border-color));
  color: var(--accent);
  background: color-mix(in srgb, var(--accent) 6%, var(--bg-elevated));
}
.wb-mini-btn.c-blue { color: var(--accent); border-color: color-mix(in srgb, var(--accent) 30%, var(--border-color)); }
.wb-mini-btn.c-blue:hover { background: color-mix(in srgb, var(--accent) 8%, transparent); color: var(--accent); }
.wb-mini-btn.c-green { color: #4fa143; border-color: color-mix(in srgb, #4fa143 30%, var(--border-color)); }
.wb-mini-btn.c-green:hover { background: color-mix(in srgb, #4fa143 8%, transparent); color: #4fa143; }
/* 亮色主题：70% 透明底色 + 80% 透明边框在白面板上几乎看不见，单独加强 */
html[data-theme='light'] .wb-mini-btn {
  background: var(--bg-elevated);
}
html[data-theme='light'] .wb-mini-btn:not(.result-ai-btn):not(.c-blue):not(.c-green) {
  border-color: color-mix(in srgb, var(--text-muted) 30%, var(--border-color));
}
html[data-theme='light'] .wb-mini-btn:not(.result-ai-btn):not(.c-blue):not(.c-green):hover {
  border-color: color-mix(in srgb, var(--accent) 45%, var(--border-color));
  background: color-mix(in srgb, var(--accent) 8%, var(--bg-elevated));
}
/* AI 问数入口，和其余 AI 入口一致用紫色系（此前 .result-ai-btn 没有任何样式规则） */
.wb-mini-btn.result-ai-btn {
  color: var(--ai-primary);
  border-color: var(--ai-border);
}
.wb-mini-btn.result-ai-btn:hover {
  background: var(--ai-surface-hover);
  border-color: var(--ai-border-active);
  color: var(--ai-primary);
}
.wb-hidden-file {
  display: none;
}
.wb-icon-btn.wb-icon-danger {
  border-color: color-mix(in srgb, var(--danger) 40%, var(--border-color));
}
.wb-icon-btn.wb-icon-danger:hover {
  border-color: color-mix(in srgb, var(--danger) 60%, var(--border-color));
  background: color-mix(in srgb, var(--danger) 10%, var(--bg-elevated));
}
.wb-icon-btn.is-active {
  box-shadow: 0 0 0 2px color-mix(in srgb, var(--accent) 22%, transparent),
              var(--accent-glow);
  background: color-mix(in srgb, var(--accent) 12%, var(--bg-elevated));
  border-color: color-mix(in srgb, var(--accent) 45%, var(--border-color));
  color: var(--accent);
}
.wb-icon-btn.is-active .iconfont,
.wb-icon-btn.is-active .iconfont-ui {
  color: var(--accent);
}
/* 按钮彩色 */
.wb-icon-btn.c-blue { color: var(--accent); }
.wb-icon-btn.c-green { color: var(--success); }
.wb-icon-btn.c-red { color: var(--danger); }
.wb-icon-btn.c-amber { color: var(--warning); }
.wb-icon-btn.c-purple { color: var(--accent-secondary); }
.wb-icon-btn.c-slate { color: var(--text-secondary); }
.wb-icon-btn.c-blue:hover { background: color-mix(in srgb, var(--accent) 10%, transparent); color: var(--accent); }
.wb-icon-btn.c-green:hover { background: color-mix(in srgb, var(--success) 10%, transparent); color: var(--success); }
.wb-icon-btn.c-red:hover { background: color-mix(in srgb, var(--danger) 10%, transparent); color: var(--danger); }
.wb-icon-btn.c-amber:hover { background: color-mix(in srgb, var(--warning) 10%, transparent); color: var(--warning); }
.wb-icon-btn.c-purple:hover { background: color-mix(in srgb, var(--accent-secondary) 10%, transparent); color: var(--accent-secondary); }
.wb-icon-btn.c-blue :deep(.el-icon), .wb-icon-btn.c-blue .iconfont, .wb-icon-btn.c-blue .iconfont-ui { color: var(--accent); }
.wb-icon-btn.c-green :deep(.el-icon), .wb-icon-btn.c-green .iconfont, .wb-icon-btn.c-green .iconfont-ui { color: var(--success); }
.wb-icon-btn.c-red :deep(.el-icon), .wb-icon-btn.c-red .iconfont, .wb-icon-btn.c-red .iconfont-ui { color: var(--danger); }
.wb-icon-btn.c-amber :deep(.el-icon), .wb-icon-btn.c-amber .iconfont, .wb-icon-btn.c-amber .iconfont-ui { color: var(--warning); }
.wb-icon-btn.c-purple :deep(.el-icon), .wb-icon-btn.c-purple .iconfont, .wb-icon-btn.c-purple .iconfont-ui { color: var(--accent-secondary); }

.wb-icon-btn.is-disabled,
.wb-icon-btn:disabled,
.wb-mini-btn.is-disabled,
.wb-mini-btn:disabled {
  opacity: 0.4;
  cursor: not-allowed;
  pointer-events: none;
}

.wb-icon-btn.is-active {
  box-shadow: 0 0 0 2px color-mix(in srgb, var(--accent) 22%, transparent),
              var(--accent-glow);
  background: color-mix(in srgb, var(--accent) 12%, var(--bg-elevated));
  border-color: color-mix(in srgb, var(--accent) 45%, var(--border-color));
}
.wb-icon-btn.is-active :deep(.el-icon),
.wb-icon-btn.is-active .iconfont,
.wb-icon-btn.is-active .iconfont-ui {
  color: var(--accent) !important;
}
.result-query {
  display: flex;
  flex-direction: column;
  gap: 2px;
  min-width: 0;
  max-width: 620px;
}
.result-query-line {
  display: flex;
  align-items: center;
  gap: 6px;
  min-width: 0;
}
.result-query-label {
  font-size: 11px;
  font-weight: 700;
  color: var(--text-muted);
  font-family: ui-monospace, Menlo, Consolas, monospace;
  letter-spacing: 0.3px;
}
.result-query-chips {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  flex-wrap: wrap;
  min-width: 0;
  overflow: hidden;
}
.result-query-clear {
  color: var(--text-muted);
  font-size: 12px;
}
.result-data-pager {
  display: flex;
  justify-content: flex-end;
  align-items: center;
  flex-shrink: 0;
  padding-top: 0;
  height: 22px;
}
.result-pager-right {
  display: inline-flex;
  align-items: center;
  gap: 8px;
}
.result-pager-meta {
  color: var(--text-muted);
  font-size: 11px;
  font-variant-numeric: tabular-nums;
}
.result-grid-wrap {
  position: relative;
  flex: 1;
  min-height: 0;
  overflow: hidden;
}
.result-grid-loading-overlay {
  position: absolute;
  inset: 0;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  background: var(--el-bg-color-overlay);
  opacity: 0.7;
  z-index: 10;
  gap: 8px;
  font-size: 12px;
  color: var(--el-color-primary);
}
.result-grid-empty-overlay {
  position: absolute;
  top: 36px;
  left: 0;
  right: 0;
  bottom: 0;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 8px;
  font-size: 12px;
  color: var(--text-muted);
  pointer-events: none;
  padding-top: 24px;
}
.result-tree-view {
  height: 100%;
  overflow: auto;
  padding: 12px;
  background: var(--bg-base, #fff);
}
.result-json-view {
  height: 100%;
  overflow: auto;
  background: var(--bg-base, #fff);
}
.result-json-view .json-code {
  margin: 0;
  padding: 12px;
  font-family: 'Consolas', 'Monaco', monospace;
  font-size: 12px;
  line-height: 1.5;
  white-space: pre;
  color: var(--text-primary);
}
.result-json-view .json-code.json-highlighted {
  overflow: auto;
}

/* JSON 语法高亮颜色 - 适配暗色主题 */
.result-json-view .json-highlighted :deep(.token.property) {
  color: #79b8ff; /* 键名 - 蓝色 */
}
.result-json-view .json-highlighted :deep(.token.string) {
  color: #9ecbff; /* 字符串值 - 浅蓝 */
}
.result-json-view .json-highlighted :deep(.token.number) {
  color: #ffab70; /* 数字 - 橙色 */
}
.result-json-view .json-highlighted :deep(.token.boolean) {
  color: #56b6c2; /* true/false - 青色 */
}
.result-json-view .json-highlighted :deep(.token.null) {
  color: #c678dd; /* null - 紫色 */
}
.result-json-view .json-highlighted :deep(.token.punctuation) {
  color: var(--text-secondary); /* 括号、逗号 */
}
.result-form-view {
  height: 100%;
  overflow: auto;
  padding: 16px;
  background: var(--bg-base, #fff);
}
.result-form-view .form-container {
  max-width: 720px;
  margin: 0 auto;
}
.result-form-view .form-nav {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 12px;
  padding-bottom: 12px;
  border-bottom: 1px solid var(--border-color);
  margin-bottom: 16px;
}
.result-form-view .form-nav-info {
  font-size: 13px;
  color: var(--text-secondary);
  min-width: 80px;
  text-align: center;
}

/* ====== Common drawer styles ====== */
.drawer-head {
  display: flex;
  align-items: center;
  gap: 10px;
  flex: 1;
  min-width: 0;
}
.drawer-head-title {
  display: flex;
  align-items: center;
  gap: 6px;
  font-size: 14px;
  font-weight: 600;
  color: var(--text-primary);
  flex: 1;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.drawer-head-badges {
  display: flex;
  gap: 6px;
}
.dh-badge {
  display: inline-block;
  padding: 1px 7px;
  border-radius: 3px;
  font-size: 11px;
  font-weight: 600;
  line-height: 18px;
}
.dh-badge.is-insert { background: color-mix(in srgb, var(--success) 12%, transparent); color: var(--success); }
.dh-badge.is-update { background: color-mix(in srgb, var(--warning) 12%, transparent); color: var(--warning); }
.dh-badge.is-delete { background: color-mix(in srgb, var(--danger) 12%, transparent); color: var(--danger); }
.drawer-head-actions {
  display: flex;
  gap: 2px;
}
.drawer-sql-body {
  height: 100%;
  overflow: hidden;
}

/* ====== el-drawer overrides for compact desktop feel ====== */
:deep(.el-drawer__header) {
  margin-bottom: 0;
  padding: 10px 16px;
  border-bottom: 1px solid var(--border-color);
}
:deep(.el-drawer__body) {
  padding: 12px;
  overflow: hidden;
  display: flex;
  flex-direction: column;
}

.changes-drawer-body {
  display: flex;
  flex-direction: column;
  gap: 10px;
  height: 100%;
  overflow: hidden;
}
.changes-header {
  display: flex;
  flex-direction: column;
  gap: 8px;
  padding-bottom: 8px;
  border-bottom: 1px solid var(--border-color);
}
.changes-summary {
  display: flex;
  gap: 8px;
  flex-wrap: wrap;
}
.summary-badge {
  display: flex;
  align-items: center;
  gap: 4px;
  padding: 4px 10px;
  border-radius: 4px;
  font-size: 12px;
  font-weight: 500;
}
.summary-badge .el-icon {
  font-size: 14px;
}
.badge-insert {
  background: var(--el-color-success-light-9);
  color: var(--el-color-success);
  border: 1px solid var(--el-color-success-light-7);
}
.badge-update {
  background: var(--el-color-warning-light-9);
  color: var(--el-color-warning);
  border: 1px solid var(--el-color-warning-light-7);
}
.badge-delete {
  background: var(--el-color-danger-light-9);
  color: var(--el-color-danger);
  border: 1px solid var(--el-color-danger-light-7);
}
.changes-actions {
  display: flex;
  justify-content: flex-end;
  gap: 6px;
}
.changes-content {
  flex: 1;
  overflow-y: auto;
  display: flex;
  flex-direction: column;
  gap: 8px;
  padding-right: 2px;
}
.change-card {
  border: 1px solid var(--border-color);
  border-radius: 6px;
}
.change-card :deep(.el-card__header) {
  padding: 8px 12px;
  background: var(--bg-hover);
  border-bottom: 1px solid var(--border-color);
}
.change-card :deep(.el-card__body) {
  padding: 0;
}
.card-header {
  display: flex;
  align-items: center;
  gap: 6px;
  font-size: 13px;
  font-weight: 500;
}
.card-icon {
  font-size: 15px;
}
.icon-insert {
  color: var(--el-color-success);
}
.icon-update {
  color: var(--el-color-warning);
}
.icon-delete {
  color: var(--el-color-danger);
}
.card-title {
  flex: 1;
}
.sql-card :deep(.el-card__body) {
  padding: 0;
}
.sql-editor-wrap {
  height: 260px;
  border-top: 1px solid var(--border-color);
}
.changes-wrap {
  display: flex;
  flex-direction: column;
  gap: 10px;
}
.changes-sql-preview {
  margin-top: 8px;
}
.changes-section-title {
  font-size: 12px;
  font-weight: 600;
  color: var(--text-secondary);
  margin: 8px 0 4px;
}
.changes-sql-title {
  font-size: 12px;
  font-weight: 600;
  margin-bottom: 4px;
  color: var(--text-muted);
}
.changes-sql-code {
  background: var(--el-fill-color-light);
  border: 1px solid var(--el-border-color-lighter);
  border-radius: 4px;
  padding: 8px 12px;
  font-family: 'Cascadia Code', 'Fira Code', monospace;
  font-size: 12px;
  white-space: pre-wrap;
  word-break: break-all;
  max-height: 30vh;
  overflow-y: auto;
  margin: 0;
}
.ddl-drawer-body {
  display: flex;
  flex-direction: column;
  gap: 8px;
  height: 100%;
}
.ddl-editor-wrap {
  flex: 1;
  min-height: 0;
  border: 1px solid var(--border-color);
  border-radius: 6px;
  overflow: hidden;
}
.data-tab-status {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 12px;
  padding: 40px 20px;
  color: var(--text-secondary);
  font-size: 13px;
}
.result-data-pager :deep(.el-pagination) {
  --el-pagination-button-color: var(--text-secondary);
  --el-pagination-hover-color: var(--accent);
}
.result-pager-total {
  color: var(--text-secondary);
  font-size: 12px;
  white-space: nowrap;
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

.msg-wrap {
  height: 100%;
  min-height: 0;
  display: grid;
  grid-template-rows: auto auto 1fr auto;
  gap: 8px;
}
.msg-toolbar {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-shrink: 0;
  flex-wrap: wrap;
  padding: 8px;
  border: 1px solid color-mix(in srgb, var(--border-color) 78%, transparent);
  border-radius: 8px;
  background: color-mix(in srgb, var(--bg-panel) 88%, transparent);
}
.msg-filter {
  width: 240px;
}
.msg-select {
  width: 130px;
}
.msg-date-range {
  width: 240px;
}
.msg-count {
  min-height: 24px;
  display: inline-flex;
  align-items: center;
  padding: 0 8px;
  border-radius: 999px;
  background: color-mix(in srgb, var(--bg-hover) 72%, transparent);
  font-size: 11px;
  color: var(--text-secondary);
  font-variant-numeric: tabular-nums;
}
.msg-selected {
  min-height: 24px;
  display: inline-flex;
  align-items: center;
  padding: 0 8px;
  border-radius: 999px;
  background: color-mix(in srgb, var(--accent) 12%, transparent);
  font-size: 11px;
  color: color-mix(in srgb, var(--accent) 88%, var(--text-primary));
  font-family: ui-monospace, Menlo, Consolas, monospace;
}
.msg-actions {
  margin-left: auto;
  display: inline-flex;
  align-items: center;
  gap: 8px;
}
.console-running-card {
  border: 1px solid color-mix(in srgb, var(--accent) 28%, var(--border-color));
  background:
    linear-gradient(90deg, color-mix(in srgb, var(--accent) 10%, transparent), transparent 44%),
    color-mix(in srgb, var(--bg-elevated) 96%, transparent);
  border-radius: 8px;
  padding: 10px 12px;
  display: flex;
  flex-direction: column;
  gap: 6px;
}
.console-running-header {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
}
.console-running-title {
  font-size: 12px;
  font-weight: 600;
  color: var(--text-primary);
}
.console-running-meta {
  font-size: 11px;
  color: var(--text-secondary);
  font-family: ui-monospace, Menlo, Consolas, monospace;
}
.console-running-sql {
  font-family: ui-monospace, Menlo, Consolas, monospace;
  font-size: 12px;
  color: var(--text-secondary);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.log-mono {
  font-family: ui-monospace, Menlo, Consolas, monospace;
  font-variant-numeric: tabular-nums;
}
.log-status {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  min-width: 44px;
  height: 20px;
  padding: 0 9px;
  border-radius: 999px;
  font-size: 11px;
  font-weight: 700;
  letter-spacing: 0;
  user-select: none;
  border: 1px solid transparent;
}
.log-status.log-running {
  background: color-mix(in srgb, var(--accent) 18%, transparent);
  color: color-mix(in srgb, var(--accent) 88%, var(--text-primary));
  border-color: color-mix(in srgb, var(--accent) 28%, transparent);
}
.log-status.log-success {
  background: color-mix(in srgb, var(--success) 14%, transparent);
  color: color-mix(in srgb, var(--success) 86%, var(--text-primary));
  border-color: color-mix(in srgb, var(--success) 28%, transparent);
}
.log-status.log-error {
  background: color-mix(in srgb, var(--danger) 14%, transparent);
  color: color-mix(in srgb, var(--danger) 88%, var(--text-primary));
  border-color: color-mix(in srgb, var(--danger) 28%, transparent);
}
.log-status.log-cancelled {
  background: color-mix(in srgb, var(--text-muted) 18%, transparent);
  color: var(--text-secondary);
  border-color: color-mix(in srgb, var(--text-muted) 22%, transparent);
}
.log-sql {
  display: inline-block;
  max-width: 100%;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-family: ui-monospace, Menlo, Consolas, monospace;
  color: color-mix(in srgb, var(--text-primary) 86%, var(--text-secondary));
}
.log-err {
  display: inline-block;
  max-width: 100%;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  color: color-mix(in srgb, var(--danger) 86%, var(--text-secondary));
}
.log-actions {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  flex-wrap: wrap;
}
.log-actions :deep(.el-button) {
  padding: 0;
}

.log-detail {
  display: flex;
  flex-direction: column;
  gap: 10px;
  min-height: 0;
  height: 100%;
}
.log-detail-head {
  display: flex;
  align-items: center;
  gap: 10px;
  flex-wrap: wrap;
}
.log-detail-meta {
  font-size: 12px;
  color: var(--text-secondary);
}
.log-detail-actions {
  margin-left: auto;
  display: inline-flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
}
.log-detail-meta-row {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
  padding: 8px;
  border: 1px solid color-mix(in srgb, var(--border-color) 78%, transparent);
  border-radius: 8px;
  background: color-mix(in srgb, var(--bg-panel) 88%, transparent);
}
.ld-meta {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  min-height: 22px;
  padding: 0 7px;
  border-radius: 999px;
  background: color-mix(in srgb, var(--bg-hover) 64%, transparent);
  font-size: 12px;
  color: var(--text-secondary);
}
.log-detail-actions-row {
  display: flex;
  gap: 4px;
  padding: 0 2px;
}
.log-status-chip {
  display: inline-flex;
  align-items: center;
  min-height: 22px;
  padding: 0 9px;
  border-radius: 999px;
  font-size: 11px;
  font-weight: 600;
  letter-spacing: 0;
}
.log-status-chip.is-running   { background: color-mix(in srgb, var(--accent) 18%, transparent); color: color-mix(in srgb, var(--accent) 88%, var(--text-primary)); }
.log-status-chip.is-success   { background: color-mix(in srgb, var(--success) 18%, transparent); color: color-mix(in srgb, var(--success) 88%, var(--text-primary)); }
.log-status-chip.is-error     { background: color-mix(in srgb, var(--danger) 18%, transparent); color: color-mix(in srgb, var(--danger) 88%, var(--text-primary)); }
.log-status-chip.is-cancelled { background: color-mix(in srgb, var(--text-muted) 18%, transparent); color: var(--text-secondary); }
.log-detail-block {
  border: 1px solid color-mix(in srgb, var(--border-color) 82%, transparent);
  border-radius: 8px;
  background: var(--bg-elevated);
  overflow: hidden;
}
.log-detail-error {
  border-color: color-mix(in srgb, var(--danger) 40%, var(--border-color));
  background:
    linear-gradient(90deg, color-mix(in srgb, var(--danger) 8%, transparent), transparent 45%),
    color-mix(in srgb, var(--bg-elevated) 96%, transparent);
}
.log-detail-sql-block {
  flex: 1;
  min-height: 0;
  display: flex;
  flex-direction: column;
}
.log-detail-title {
  padding: 7px 10px;
  border-bottom: 1px solid color-mix(in srgb, var(--border-color) 82%, transparent);
  font-weight: 600;
  font-size: 11px;
  color: var(--text-secondary);
  background: color-mix(in srgb, var(--bg-hover) 66%, transparent);
  letter-spacing: 0;
}
.log-detail-pre {
  margin: 0;
  padding: 11px 12px;
  white-space: pre-wrap;
  word-break: break-word;
  font-size: 12px;
  line-height: 1.5;
  color: var(--text-primary);
  font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
}
.log-detail-editor {
  flex: 1;
  min-height: 120px;
}
.history-pagination {
  display: flex;
  justify-content: center;
  padding: 8px 0 2px;
  border-top: 1px solid color-mix(in srgb, var(--border-color) 70%, transparent);
}

/* Import preview dialog */
.import-preview-dialog .ip-meta {
  display: flex;
  gap: 16px;
  margin-bottom: 12px;
  font-size: 13px;
  color: var(--el-text-color-secondary);
}
.import-preview-dialog .ip-meta b {
  color: var(--el-text-color-primary);
}
.import-preview-dialog .ip-table {
  width: 100%;
}
.import-preview-dialog .ip-more {
  margin: 8px 0 0;
  font-size: 12px;
  color: var(--el-text-color-secondary);
  text-align: center;
}
.import-preview-dialog .ip-footer {
  display: flex;
  justify-content: flex-end;
  gap: 8px;
}

/* ========= AI Fix Button ========= */
.result-code-ai-fix {
  display: flex;
  flex-direction: column;
  gap: 12px;
  padding: 12px;
}
.result-error-box {
  background: color-mix(in srgb, var(--el-color-danger) 6%, var(--bg-elevated));
  border: 1px solid color-mix(in srgb, var(--el-color-danger) 25%, var(--border-color));
  border-radius: 8px;
  overflow: hidden;
}
.ai-fix-btn {
  align-self: flex-start;
  background: color-mix(in srgb, #a855f7 15%, var(--bg-elevated));
  border-color: color-mix(in srgb, #a855f7 40%, var(--border-color));
  color: color-mix(in srgb, #a855f7 90%, var(--text-primary));
}
.ai-fix-btn:hover {
  background: color-mix(in srgb, #a855f7 25%, var(--bg-elevated));
  border-color: color-mix(in srgb, #a855f7 60%, var(--border-color));
}
.ai-fix-inline {
  background: color-mix(in srgb, var(--success) 6%, var(--bg-elevated));
  border: 1px solid color-mix(in srgb, var(--success) 25%, var(--border-color));
  border-radius: 8px;
  overflow: hidden;
}
.ai-fix-inline-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding: 10px 12px;
  cursor: pointer;
  user-select: none;
  transition: background 0.15s;
}
.ai-fix-inline-header:hover {
  background: color-mix(in srgb, var(--success) 8%, var(--bg-elevated));
}
.ai-fix-inline-header-left {
  display: flex;
  align-items: center;
  gap: 6px;
  min-width: 0;
  flex: 1;
}
.ai-fix-inline-icon { font-size: 16px; flex-shrink: 0; }
.ai-fix-inline-title { font-weight: 600; color: var(--text-primary); font-size: 13px; flex-shrink: 0; }
.ai-fix-inline-reason-truncate {
  color: var(--text-secondary);
  font-size: 12px;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
  min-width: 0;
  margin-left: 4px;
}
.ai-fix-inline-chevron {
  color: var(--text-secondary);
  font-size: 14px;
  transition: transform 0.2s;
  flex-shrink: 0;
}
.ai-fix-inline-chevron.is-expanded {
  transform: rotate(180deg);
}
.ai-fix-inline-body {
  padding: 0 12px 10px;
  display: flex;
  flex-direction: column;
  gap: 8px;
}
.ai-fix-inline-reason {
  color: var(--text-secondary);
  font-size: 12px;
  line-height: 1.5;
}
.ai-fix-inline-code-wrap {
  position: relative;
}
.ai-fix-inline-code {
  background: var(--bg-base);
  border: 1px solid var(--border-color);
  border-radius: 6px;
  padding: 8px 32px 8px 10px;
  font-size: 12px;
  line-height: 1.5;
  overflow-x: auto;
  white-space: pre-wrap;
  margin: 0;
  font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
}
.ai-fix-inline-copy {
  position: absolute;
  top: 4px;
  right: 4px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 26px;
  height: 26px;
  border: none;
  border-radius: 4px;
  background: transparent;
  color: var(--text-secondary);
  cursor: pointer;
  transition: all 0.15s;
}
.ai-fix-inline-copy:hover {
  background: var(--bg-hover);
  color: var(--text-primary);
}
.ai-fix-inline-actions {
  display: flex;
  align-items: center;
  justify-content: flex-end;
  gap: 8px;
}
.ai-fix-inline-loading {
  display: flex;
  align-items: center;
  gap: 8px;
  font-size: 13px;
  color: var(--text-secondary);
  padding: 4px 0;
}

/* ========= 多结果集标签 ========= */
.result-set-tabs {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 4px 12px 0;
  border-bottom: 1px solid var(--border-color);
  background: var(--bg-secondary);
}

.result-set-tab {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 2px;
  padding: 4px 12px;
  border-radius: 6px 6px 0 0;
  cursor: pointer;
  user-select: none;
  transition: all 0.15s;
  border: 1px solid transparent;
  border-bottom: none;
  background: transparent;
  min-width: 80px;
}

.result-set-tab:hover {
  background: var(--bg-hover);
}

.result-set-tab.is-active {
  background: var(--bg-elevated);
  border-color: var(--border-color);
  border-bottom-color: var(--bg-elevated);
  margin-bottom: -1px;
}

.result-set-tab-label {
  font-size: 12px;
  font-weight: 600;
  color: var(--text-primary);
}

.result-set-tab-meta {
  font-size: 10px;
  color: var(--text-secondary);
  text-transform: uppercase;
  display: none;
}

.result-set-tab.is-active .result-set-tab-label {
  color: var(--el-color-primary);
}

/* ========= 结果运行标签 ========= */
.result-run-tab {
  flex-direction: row;
  gap: 6px;
  min-width: 0;
  max-width: 160px;
}

.result-tabs-divider {
  width: 1px;
  align-self: stretch;
  margin: 2px 4px;
  background: var(--border-color);
  flex: 0 0 auto;
}

.result-run-dot {
  width: 6px;
  height: 6px;
  border-radius: 50%;
  flex: 0 0 auto;
  background: var(--text-secondary);
}

.result-run-tab.is-running .result-run-dot {
  background: var(--el-color-primary);
  animation: result-run-pulse 1.2s ease-in-out infinite;
}

.result-run-tab.is-success .result-run-dot { background: var(--el-color-success); }
.result-run-tab.is-error .result-run-dot { background: var(--el-color-danger); }
.result-run-tab.is-cancelled .result-run-dot { background: var(--text-secondary); }
.result-run-tab.is-timed_out .result-run-dot { background: var(--el-color-warning); }

@keyframes result-run-pulse {
  0%, 100% { opacity: 1; }
  50% { opacity: 0.25; }
}

.result-run-tab .result-set-tab-label {
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.result-run-close,
.result-run-pin {
  font-size: 12px;
  color: var(--text-secondary);
  flex: 0 0 auto;
  border-radius: 3px;
  visibility: hidden;
}

.result-run-pin,
.result-run-tab:hover .result-run-close,
.result-run-tab.is-active .result-run-close {
  visibility: visible;
}

.result-run-close:hover {
  background: var(--bg-hover);
  color: var(--el-color-danger);
}

/* ========= 结果运行标签右键菜单 ========= */
.result-run-menu-mask {
  position: fixed;
  inset: 0;
  z-index: 3000;
}

.result-run-menu {
  position: fixed;
  min-width: 148px;
  padding: 4px 0;
  border: 1px solid var(--border-color);
  border-radius: 6px;
  background: var(--bg-elevated, #fff);
  box-shadow: 0 6px 18px rgba(0, 0, 0, 0.16);
  font-size: 12px;
}

.result-run-menu-item {
  padding: 6px 14px;
  cursor: pointer;
  color: var(--text-primary);
  white-space: nowrap;
}

.result-run-menu-item:hover {
  background: var(--bg-hover);
}

.result-run-menu-item.is-disabled {
  color: var(--text-disabled, #c0c4cc);
  cursor: not-allowed;
  background: transparent;
}

.result-run-menu-divider {
  height: 1px;
  margin: 4px 0;
  background: var(--border-color);
}
</style>
