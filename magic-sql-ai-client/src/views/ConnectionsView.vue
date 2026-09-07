<template>
  <div class="page">
    <div class="workspace-grid sidebar-collapsed">
      <section class="list-card">
        <div class="connection-toolbar" data-testid="connection-toolbar">
          <div class="card-title">{{ translateOr('connections.pageTitle', '连接中心') }}</div>
          <div class="toolbar-divider" aria-hidden="true"></div>
          <div class="filters themed-filter">
            <el-input v-model="keyword" :placeholder="translateOr('connections.searchPlaceholder', '搜索连接名称/主机')" clearable size="small" />
            <el-select v-model="envFilter" clearable :placeholder="translateOr('connections.envFilterPlaceholder', '环境')" size="small" data-testid="env-filter">
              <el-option v-for="e in envOptions" :key="e" :label="e" :value="e" />
            </el-select>
            <el-select v-model="statusFilter" clearable :placeholder="translateOr('connections.statusFilterPlaceholder', '状态')" size="small" data-testid="status-filter">
              <el-option :label="translateOr('connections.statusOnline', '在线')" value="online" />
              <el-option :label="translateOr('connections.statusWarning', '告警')" value="warning" />
              <el-option :label="translateOr('connections.statusOffline', '离线')" value="offline" />
              <el-option :label="translateOr('connections.statusUnknown', '未测试')" value="unknown" />
            </el-select>
          </div>
          <div class="toolbar-right">
            <div class="batch-actions" data-testid="connection-batch-actions">
              <el-button
                class="toolbar-btn batch-btn"
                size="small"
                :loading="batchAction === 'test'"
                :disabled="batchDisabled"
                data-testid="batch-test"
                @click="batchTestSelected"
              >{{ translateOr('connections.batchTest', '批量测试') }}</el-button>
              <el-button
                class="toolbar-btn batch-btn"
                size="small"
                :loading="batchAction === 'move'"
                :disabled="batchDisabled"
                data-testid="batch-move"
                @click="batchMoveSelected"
              >{{ translateOr('connections.batchMove', '移动分组') }}</el-button>
              <el-button
                class="toolbar-btn danger-outline-btn"
                type="danger"
                size="small"
                :loading="batchAction === 'delete'"
                :disabled="batchDisabled"
                data-testid="batch-delete"
                @click="batchDeleteSelected"
              >{{ translateOr('connections.batchDelete', '批量删除') }}</el-button>
            </div>
            <div class="action-divider" aria-hidden="true"></div>
            <el-tooltip :content="translateOr('connections.refreshList', '刷新列表')" placement="top">
              <el-button class="toolbar-icon-btn" circle size="small" data-testid="refresh-connections" @click="refreshRows"><DIcon name="refresh" :size="14" /></el-button>
            </el-tooltip>
            <el-dropdown trigger="click" @command="onToolbarCommand">
              <el-button class="toolbar-btn import-btn" size="small">{{ translateOr('connections.importConnections', '导入连接') }}</el-button>
              <template #dropdown>
                <el-dropdown-menu>
                  <el-dropdown-item command="import-url">
                    <DIcon name="import" :size="14" class="dropdown-icon" />{{ translateOr('connections.importFromUrl', '从 JDBC URL 导入') }}
                  </el-dropdown-item>
                  <el-dropdown-item command="import-navicat">
                    <DIcon name="folder_add" :size="14" class="dropdown-icon" />{{ translateOr('connections.importNavicat', '导入 Navicat 连接（.ncx）') }}
                  </el-dropdown-item>
                  <el-dropdown-item command="import-dbeaver">
                    <DIcon name="driver_manager" :size="14" class="dropdown-icon" />{{ translateOr('connections.importDBeaver', '导入 DBeaver 连接（.dbp）') }}
                  </el-dropdown-item>
                  <el-dropdown-item command="import-datagrip">
                    <DIcon name="sql_console" :size="14" class="dropdown-icon" />{{ translateOr('connections.importDataGrip', '导入 DataGrip 连接（复制文本）') }}
                  </el-dropdown-item>
                  <el-dropdown-item command="import-json" :disabled="importingJson">
                    <DIcon name="import" :size="14" class="dropdown-icon" />{{ translateOr('connections.importJson', '导入连接配置（JSON）') }}
                  </el-dropdown-item>
                  <el-dropdown-item command="export-json" divided>
                    <DIcon name="export" :size="14" class="dropdown-icon" />{{ translateOr('connections.exportJson', '导出连接 JSON（不含凭据）') }}
                  </el-dropdown-item>
                  <el-dropdown-item
                    v-if="filteredRows.length !== rows.length"
                    command="export-filtered"
                  >
                    <DIcon name="export" :size="14" class="dropdown-icon" />{{ translateOrWith('connections.exportFiltered', `仅导出筛选后的 ${filteredRows.length} 条`, { count: filteredRows.length }) }}
                  </el-dropdown-item>
                  <el-dropdown-item command="backup" divided data-testid="menu-backup">
                    <DIcon name="save_to_database" :size="14" class="dropdown-icon" />{{ translateOr('connections.backupRestore', '加密备份/恢复') }}
                  </el-dropdown-item>
                </el-dropdown-menu>
              </template>
            </el-dropdown>
            <el-button type="primary" class="toolbar-btn new-btn" size="small" @click="openDialog()">{{ translateOr('connections.newConnection', '新建连接') }}</el-button>
          </div>
        </div>
        <div
          v-if="batchFeedback"
          class="batch-feedback"
          :data-type="batchFeedback.type"
          data-testid="batch-feedback"
        >
          <strong>{{ batchFeedback.title }}</strong>
          <span>{{ batchFeedback.summary }}</span>
          <ul v-if="batchFeedback.errors.length">
            <li v-for="error in batchFeedback.errors" :key="error">{{ error }}</li>
          </ul>
        </div>
        <input
          ref="importFileInput"
          type="file"
          accept="application/json,.json"
          style="display: none"
          @change="onImportFileSelected"
        />
        <input
          ref="importNavicatInput"
          type="file"
          accept=".ncx,application/xml,text/xml"
          style="display: none"
          @change="onImportNavicatSelected"
        />
        <input
          ref="importDbeaverInput"
          type="file"
          accept=".dbp,application/zip,application/octet-stream"
          style="display: none"
          @change="onImportDbeaverSelected"
        />

        <el-table
          ref="tableRef"
          :data="filteredRows"
          stripe
          border
          class="table"
          :row-key="(row: Row) => row.id"
          :row-class-name="rowClassName"
          @selection-change="onSelectionChange"
          @row-dblclick="openWorkbench"
          @row-contextmenu="onRowContextMenu"
        >
          <template #empty>
            <div class="table-empty">
              <img src="../assets/image/logo.png" alt="MagicDB Studio" style="width:48px;height:48px;opacity:0.25;" />
              <div style="margin-top:12px;color:var(--text-muted);font-size:14px;">{{ translateOr('connections.emptyTitle', '暂无连接') }}</div>
              <div style="margin-top:4px;color:var(--text-muted);font-size:12px;">{{ translateOr('connections.emptyHint', '点击右上角「新建连接」或从其他客户端导入') }}</div>
              <el-button type="primary" style="margin-top:16px;border-radius:10px;" @click="openDialog()"><DIcon name="create" :size="14" class="btn-icon-w" />{{ translateOr('connections.newConnection', '新建连接') }}</el-button>
            </div>
          </template>
          <el-table-column type="selection" width="42" align="center" reserve-selection />
          <el-table-column type="index" label="#" width="50" align="center" />
          <el-table-column :label="translateOr('connections.colFavorite', '收藏')" width="50" align="center">
            <template #default="{ row }">
              <span
                class="row-fav"
                :class="{ active: connStore.isFavorite(row.id) }"
                @click="connStore.toggleFavorite(row.id)"
              >★</span>
            </template>
          </el-table-column>
          <el-table-column :label="translateOr('connections.colStatus', '状态')" width="90">
            <template #default="{ row }">
              <span class="status-pill" :data-status="row.status">{{ statusText(row.status) }}</span>
            </template>
          </el-table-column>
          <el-table-column prop="name" :label="translateOr('connections.colName', '连接名称')" min-width="180">
            <template #default="{ row }">
              <div style="display:flex;align-items:center;gap:6px;">
                <span
                  v-if="row.color"
                  class="conn-color-dot"
                  :style="{ backgroundColor: row.color }"
                />
                <DbIcon :db-type="row.dbType" :icon-key="resolveDatabaseIconKey(row.dbType)" :size="16" />
                <el-tooltip v-if="row.description" :content="row.description" placement="top">
                  <span>{{ row.name }}</span>
                </el-tooltip>
                <span v-else>{{ row.name }}</span>
              </div>
            </template>
          </el-table-column>
          <el-table-column prop="dbType" :label="translateOr('connections.colDbType', '类型')" width="130" />
          <el-table-column :label="translateOr('connections.colEnvironment', '环境')" width="100">
            <template #default="{ row }">
              <span v-if="row.environment" class="env-badge" :data-env="row.environment">
                {{ row.environment }}
              </span>
              <span v-else class="env-badge env-empty">—</span>
            </template>
          </el-table-column>
          <el-table-column :label="translateOr('connections.colHost', '主机')" min-width="140">
            <template #default="{ row }">
              <el-tooltip :content="row.host + (row.port ? ':' + row.port : '')" placement="top">
                <span class="host-cell">
                  {{ row.host }}{{ row.port ? ':' + row.port : '' }}
                </span>
              </el-tooltip>
            </template>
          </el-table-column>
          <el-table-column :label="translateOr('connections.colGroup', '分组')" width="140">
            <template #default="{ row }">
              <span
                class="group-chip"
                :class="{ 'is-empty': !(row.folderPath || connStore.groups[row.id]) }"
                @click="editGroup(row)"
              >
                {{ row.folderPath || connStore.groups[row.id] || translateOr('connections.addGroup', '+ 分组') }}
              </span>
            </template>
          </el-table-column>
          <el-table-column :label="translateOr('connections.colTags', '标签')" min-width="160">
            <template #default="{ row }">
              <div class="tag-chips" @click="editTags(row)">
                <span v-for="t in (connStore.tags[row.id] || [])" :key="t" class="tag-chip">
                  {{ t }}
                </span>
                <span v-if="!(connStore.tags[row.id] && connStore.tags[row.id].length)" class="tag-chip is-empty">
                  {{ translateOr('connections.addTag', '+ 标签') }}
                </span>
              </div>
            </template>
          </el-table-column>
          <el-table-column :label="translateOr('connections.colDatabase', '数据库')" min-width="120">
            <template #default="{ row }">
              <span v-if="row.databaseName" style="font-family:ui-monospace,Menlo,Consolas,monospace;font-size:12px;">
                {{ row.databaseName }}
              </span>
              <span v-else style="color:var(--text-muted);font-size:12px;">—</span>
            </template>
          </el-table-column>
          <el-table-column :label="translateOr('connections.colActions', '操作')" width="214" fixed="right">
            <template #default="{ row }">
              <div class="op-actions">
                <el-tooltip :content="translateOr('connections.actionOpenWorkbench', '打开工作台')" placement="top">
                  <el-button
                    class="op-btn compact-icon-btn"
                    :aria-label="translateOr('connections.actionOpenWorkbench', '打开工作台')"
                    data-testid="row-open-workbench"
                    @click="openWorkbench(row)"
                  ><DIcon name="database_navigator" :size="14" /></el-button>
                </el-tooltip>
                <el-tooltip :content="translateOr('connections.actionTestConnection', '测试连接')" placement="top">
                  <el-button
                    class="op-btn compact-icon-btn"
                    :aria-label="translateOr('connections.actionTestConnection', '测试连接')"
                    :loading="isTesting(row.id)"
                    data-testid="row-test"
                    @click="testConn(row)"
                  ><DIcon name="connect" :size="14" /></el-button>
                </el-tooltip>
                <el-tooltip :content="translateOr('connections.actionEdit', '编辑')" placement="top">
                  <el-button
                    class="op-btn compact-icon-btn"
                    :aria-label="translateOr('connections.actionEdit', '编辑')"
                    data-testid="row-edit"
                    @click="openDialog(row)"
                  ><DIcon name="edit" :size="14" /></el-button>
                </el-tooltip>
                <el-tooltip :content="translateOr('connections.actionCopy', '复制连接')" placement="top">
                  <el-button
                    class="op-btn compact-icon-btn"
                    :aria-label="translateOr('connections.actionCopy', '复制连接')"
                    :loading="duplicatingIds.has(row.id)"
                    data-testid="row-duplicate"
                    @click="duplicateConnection(row)"
                  ><DIcon name="row_copy" :size="14" /></el-button>
                </el-tooltip>
                <el-tooltip :content="translateOr('connections.actionDelete', '删除')" placement="top">
                  <el-button
                    class="op-btn danger compact-icon-btn"
                    :aria-label="translateOr('connections.actionDelete', '删除')"
                    data-testid="row-delete"
                    @click="remove(row.id)"
                  ><DIcon name="delete" :size="14" /></el-button>
                </el-tooltip>
              </div>
            </template>
          </el-table-column>
        </el-table>

        <Teleport to="body">
          <div
            v-if="connCtxMenu.visible"
            class="conn-context-menu"
            :style="{ top: `${connCtxMenu.y}px`, left: `${connCtxMenu.x}px` }"
            @click.stop
          >
            <div class="ctx-item" @click="onConnCtxAction('open-workbench')">
              <DIcon name="database_navigator" :size="14" class="ctx-item-icon" />
              <span class="ctx-item-label">{{ translateOr('connections.ctxOpenWorkbench', '打开工作台') }}</span>
            </div>
            <div class="ctx-item" @click="onConnCtxAction('test')">
              <DIcon name="connect" :size="14" class="ctx-item-icon" />
              <span class="ctx-item-label">{{ translateOr('connections.ctxTestConnection', '测试连接') }}</span>
            </div>
            <div class="ctx-item" @click="onConnCtxAction('edit')">
              <DIcon name="edit" :size="14" class="ctx-item-icon" />
              <span class="ctx-item-label">{{ translateOr('connections.ctxEdit', '编辑') }}</span>
            </div>
            <div class="ctx-item" @click="onConnCtxAction('copy-url')">
              <DIcon name="row_copy" :size="14" class="ctx-item-icon" />
              <span class="ctx-item-label">{{ translateOr('connections.ctxCopyUrl', '复制连接串') }}</span>
            </div>
            <div class="ctx-item" @click="onConnCtxAction('duplicate')">
              <DIcon name="row_copy" :size="14" class="ctx-item-icon" />
              <span class="ctx-item-label">{{ translateOr('connections.ctxDuplicate', '复制连接') }}</span>
            </div>
            <div class="ctx-divider" />
            <div class="ctx-item" @click="onConnCtxAction('diagnose')">
              <DIcon name="ai_assistant" :size="14" class="ctx-item-icon" />
              <span class="ctx-item-label">{{ translateOr('connections.ctxDiagnose', 'AI 连接诊断') }}</span>
            </div>
            <div class="ctx-divider" />
            <div class="ctx-item is-danger" @click="onConnCtxAction('delete')">
              <DIcon name="delete" :size="14" class="ctx-item-icon" />
              <span class="ctx-item-label">{{ translateOr('connections.ctxDelete', '删除') }}</span>
            </div>
          </div>
        </Teleport>
      </section>
    </div>

    <el-dialog
      v-model="dialogVisible"
      width="960px"
      class="conn-dialog"
      :show-close="true"
      :close-on-click-modal="false"
      destroy-on-close
      append-to-body
      top="5vh"
      aria-description="选择数据库类型并填写连接信息"
    >
      <span
        id="conn-dialog-desc"
        style="position:absolute;width:1px;height:1px;padding:0;margin:-1px;overflow:hidden;clip:rect(0,0,0,0);white-space:nowrap;border:0;"
      >{{ translateOr('connections.dialogAccessibleDesc', '选择数据库类型并填写连接信息') }}</span>
      <template #header>
        <div class="dlg-hd">
          <div>
            <div class="dlg-hd-title">{{ editing ? translateOr('connections.dialogEditTitle', '编辑连接') : translateOr('connections.dialogCreateTitle', '新建连接') }}</div>
            <div class="dlg-hd-sub">{{ translateOr('connections.dialogCurrentType', '当前类型：') }}{{ form.dbType }}</div>
          </div>
          <el-button class="ai-btn-secondary ai-default-btn" size="small" @click.stop="applyAiConnectionDefaults">
            <DIcon name="ai_assistant" :size="14" class="btn-icon" />{{ translateOr('connections.aiFillDefaults', 'AI 填写默认参数') }}
          </el-button>
        </div>
      </template>
      <div class="dialog-body">
        <aside class="db-types">
          <div class="db-types-title-row">
            <div class="db-types-title">{{ translateOr('connections.dbTypeLabel', '数据库类型') }}</div>
            <span class="db-types-count">{{ filteredDbTypeCount }}</span>
          </div>
          <input
            v-model.trim="dbTypeSearch"
            class="db-type-search"
            type="search"
            placeholder="搜索名称、类型或驱动"
            aria-label="搜索数据库类型"
            data-testid="db-type-search"
          />
          <div class="db-facet-filters" aria-label="数据库特征筛选">
            <button
              type="button"
              class="db-facet-filter"
              :class="{ active: dbFacetFilter === null }"
              @click="dbFacetFilter = null"
            >全部</button>
            <button
              v-for="facet in availableDbFacets"
              :key="facet"
              type="button"
              class="db-facet-filter"
              :class="{ active: dbFacetFilter === facet }"
              :data-facet="facet"
              @click="dbFacetFilter = dbFacetFilter === facet ? null : facet"
            >{{ dbFacetLabel(facet) }}</button>
          </div>
          <div v-if="dbTypeGroups.length" class="db-type-groups">
            <section v-for="group in dbTypeGroups" :key="group.key" class="db-type-group" :data-category="group.key">
              <button type="button" class="db-group-toggle" @click="toggleDbGroup(group.key)">
                <span class="db-group-arrow">{{ isDbGroupOpen(group.key) ? '▾' : '▸' }}</span>
                <span class="db-group-name">{{ group.label }}</span>
                <span class="db-group-count">{{ group.items.length }}</span>
              </button>
              <div v-show="isDbGroupOpen(group.key)" class="db-type-list">
                <button
                  v-for="option in group.items"
                  :key="option.name"
                  type="button"
                  class="db-type-item"
                  :class="{ active: form.dbType === option.displayName }"
                  :data-db-type-name="option.name"
                  :data-driver-class="option.driverClass"
                  :title="option.driverClass || option.displayName"
                  @click="onChooseDbType(option, group.key)"
                >
                  <DbIcon :db-type="option.name" :icon-key="option.iconKey" :size="18" />
                  <span class="db-type-text">{{ option.displayName }}</span>
                  <span v-if="option.facets.includes('domestic')" class="db-type-facet" data-facet="domestic">国产</span>
                </button>
              </div>
            </section>
          </div>
          <div v-else class="db-type-empty">未找到匹配的数据库</div>
        </aside>

        <section class="form-area">
          <el-tabs v-model="tab" class="conn-tabs">
            <el-tab-pane :label="translateOr('connections.tabGeneral', '常规')" name="general">
              <el-form
                ref="formRef"
                :model="form"
                :rules="formRules"
                label-width="132px"
                status-icon
                hide-required-asterisk
              >
                <el-form-item v-if="form.dbType === 'Elasticsearch'">
                  <el-alert
                    data-testid="elasticsearch-version-warning"
                    type="warning"
                    show-icon
                    :closable="false"
                    :title="translateOr('connections.elasticsearchVersionWarning', '内置 Elasticsearch 驱动版本为 8.11.3，驱动版本不能高于服务端；服务端版本需为 8.11.3 或更高。')"
                  />
                </el-form-item>
                <el-form-item v-if="missingDriver">
                  <el-alert
                    type="warning"
                    show-icon
                    :closable="false"
                    class="driver-missing-alert"
                    :title="translateOrWith('connections.driverMissingAlert', `尚未安装 ${form.dbType} 驱动，测试或连接前需要先在驱动中心安装`, { dbType: form.dbType })"
                  >
                    <el-button size="small" type="warning" plain @click="goInstallDriver()">
                      {{ translateOr('connections.driverMissingGoInstall', '去驱动中心安装') }}
                    </el-button>
                  </el-alert>
                </el-form-item>
                <el-form-item :label="translateOr('connections.labelName', '名称')" prop="name">
                  <el-input v-model="form.name" maxlength="64" show-word-limit :placeholder="translateOr('connections.formNamePlaceholder', '例如：生产主库')" />
                </el-form-item>
                <el-form-item :label="translateOr('connections.labelEnvironment', '环境')" prop="environment">
                  <el-select v-model="environment" class="full">
                    <el-option v-for="e in envOptions" :key="e" :label="e" :value="e" />
                  </el-select>
                </el-form-item>
                <template v-if="requiresHost">
                  <el-form-item :label="translateOr('connections.labelHost', '主机')" prop="host">
                    <div class="inline-two">
                      <el-input v-model="form.host" :placeholder="translateOr('connections.formHostPlaceholder', '例如 192.0.2.10 或 db.example.com')" />
                      <div class="inline-two-port">
                        <span class="mini-label">{{ translateOr('connections.labelPort', '端口') }}</span>
                        <el-input v-model="portText" :placeholder="portPlaceholder" />
                      </div>
                    </div>
                  </el-form-item>
                </template>
                <el-form-item v-if="form.dbType === 'H2'" :label="translateOr('connections.labelH2Mode', 'H2 模式')">
                  <el-segmented v-model="form.h2Mode" :options="h2ModeOptions" @change="onH2ModeChange" />
                </el-form-item>
                <el-form-item v-if="isFileDbType" :label="translateOr('connections.labelFilePath', '文件路径')" prop="filePath">
                  <el-input v-model="form.filePath" :placeholder="filePathPlaceholder" />
                </el-form-item>
                <template v-if="showAuthFields && form.dbType !== 'Kafka' && form.dbType !== 'Apache Pulsar'">
                  <el-form-item v-if="showUsernameField" data-testid="generic-username-field" :label="usernameFieldLabel" prop="username">
                    <el-input v-model="form.username" :placeholder="usernamePlaceholder" />
                  </el-form-item>
                  <el-form-item v-if="showPasswordField" data-testid="generic-password-field" :label="credentialLabel" prop="password">
                    <el-input v-model="form.password" type="password" show-password :placeholder="passwordPlaceholder" />
                  </el-form-item>
                </template>
                <el-form-item v-if="showDatabaseNameField" :label="databaseNameLabel" prop="databaseName">
                  <el-input v-model="form.databaseName" :placeholder="databaseNamePlaceholder" />
                </el-form-item>
                <el-form-item v-if="form.dbType === 'Databricks'" label="HTTP Path" prop="databricksHttpPath">
                  <el-input v-model="form.databricksHttpPath" placeholder="例如 /sql/1.0/warehouses/<warehouse_id>" data-testid="databricks-http-path" />
                </el-form-item>
                <el-form-item v-if="showSchemaField" :label="translateOr('connections.labelSchema', 'Schema')">
                  <el-input v-model="form.schema" :placeholder="schemaPlaceholder" />
                </el-form-item>
                <el-form-item v-if="form.dbType === 'Oracle' || form.dbType === 'OceanBase Oracle' || form.dbType === 'Oracle Autonomous Database'" :label="translateOr('connections.labelServiceName', 'Service Name')" prop="serviceName">
                  <el-input v-model="form.serviceName" :placeholder="translateOr('connections.formServiceNamePlaceholder', '请输入数据库服务名')" />
                </el-form-item>
                <el-form-item v-if="form.dbType === 'Oracle' || form.dbType === 'OceanBase Oracle'" :label="translateOr('connections.labelSid', 'SID')">
                  <el-input v-model="form.sid" :placeholder="translateOr('connections.formSidPlaceholder', '可选；Oracle 中填写 SID 后将优先使用 SID')" />
                </el-form-item>
                <el-form-item v-if="form.dbType === 'Oracle' || form.dbType === 'OceanBase Oracle'" :label="translateOr('connections.labelDriver', '驱动')">
                  <el-select v-model="form.oracleDriver" class="full">
                    <el-option label="thin" value="thin" />
                    <el-option label="oci" value="oci" />
                  </el-select>
                </el-form-item>
                <el-form-item v-if="form.dbType === 'SQL Server'" :label="translateOr('connections.labelInstanceName', '实例名')">
                  <el-input v-model="form.instanceName" :placeholder="translateOr('connections.formInstanceNamePlaceholder', '可选，例如 SQLEXPRESS')" />
                </el-form-item>
                <template v-if="form.dbType === 'Redis'">
                  <el-form-item :label="translateOr('connections.labelConnectionMode', '连接模式')">
                    <el-select v-model="form.redisMode" class="full">
                      <el-option label="Standalone" value="standalone" />
                      <el-option label="Sentinel" value="sentinel" />
                      <el-option label="Cluster" value="cluster" />
                    </el-select>
                  </el-form-item>
                  <el-form-item v-if="form.redisMode === 'sentinel'" :label="translateOr('connections.labelMasterName', 'Master 名称')">
                    <el-input v-model="form.redisSentinelMaster" placeholder="默认 mymaster" />
                  </el-form-item>
                  <el-form-item v-if="form.redisMode === 'sentinel'" :label="translateOr('connections.labelSentinelNodes', 'Sentinel 节点')">
                    <el-input v-model="form.redisSentinelNodes" type="textarea" :rows="2" placeholder="host1:26379, host2:26379" />
                  </el-form-item>
                  <el-form-item v-if="form.redisMode === 'cluster'" :label="translateOr('connections.labelClusterNodes', 'Cluster 节点')">
                    <el-input v-model="form.redisClusterNodes" type="textarea" :rows="2" placeholder="host1:6379, host2:6379" />
                  </el-form-item>
                  <el-form-item :label="translateOr('connections.labelDbIndex', 'DB Index')">
                    <el-input-number v-model="form.redisDatabase" :min="0" :max="15" style="width:120px" />
                  </el-form-item>
                </template>
                <template v-if="form.dbType === 'Kafka'">
                  <el-form-item :label="translateOr('connections.labelBootstrap', 'Bootstrap Servers')">
                    <el-input v-model="form.kafkaBootstrapServers" type="textarea" :rows="2" :placeholder="translateOr('connections.kafkaBootstrapPlaceholder', '多个地址用逗号分隔，例如 broker1:9092,broker2:9092')" />
                    <span style="margin-top:4px;color:var(--text-muted);font-size:12px;display:block">{{ translateOr('connections.kafkaClusterHint', '支持多 Broker 集群，多个地址请使用逗号分隔。') }}</span>
                  </el-form-item>
                  <el-form-item :label="translateOr('connections.labelSecurity', 'Security')">
                    <el-select v-model="form.kafkaSecurityProtocol" class="full" @change="onKafkaSecurityProtocolChange">
                      <el-option label="PLAINTEXT" value="PLAINTEXT" />
                      <el-option label="SSL" value="SSL" />
                      <el-option label="SASL_PLAINTEXT" value="SASL_PLAINTEXT" />
                      <el-option label="SASL_SSL" value="SASL_SSL" />
                    </el-select>
                  </el-form-item>
                  <el-form-item v-if="form.kafkaSecurityProtocol.startsWith('SASL')" :label="translateOr('connections.labelSasl', 'SASL')">
                    <el-select v-model="form.kafkaSaslMechanism" class="full">
                      <el-option label="PLAIN" value="PLAIN" />
                      <el-option label="SCRAM-SHA-256" value="SCRAM-SHA-256" />
                      <el-option label="SCRAM-SHA-512" value="SCRAM-SHA-512" />
                    </el-select>
                  </el-form-item>
                  <template v-if="showAuthFields">
                    <el-form-item v-if="showUsernameField" data-testid="generic-username-field" :label="usernameFieldLabel" prop="username">
                      <el-input v-model="form.username" :placeholder="usernamePlaceholder" />
                    </el-form-item>
                    <el-form-item v-if="showPasswordField" data-testid="generic-password-field" :label="credentialLabel" prop="password">
                      <el-input v-model="form.password" type="password" show-password :placeholder="passwordPlaceholder" />
                    </el-form-item>
                  </template>
                </template>
                <template v-if="form.dbType === 'RabbitMQ'">
                  <el-form-item label="Virtual Host" prop="databaseName">
                    <el-input v-model="form.databaseName" placeholder="默认 /" data-testid="rabbitmq-vhost" />
                  </el-form-item>
                  <el-form-item label="地址列表" prop="nativeEndpoint">
                    <el-input v-model="form.nativeEndpoint" type="textarea" :rows="2" placeholder="多个地址用逗号分隔，例如 mq1:5672,mq2:5672" data-testid="rabbitmq-addresses" />
                  </el-form-item>
                  <el-form-item label="Heartbeat (s)">
                    <el-input-number v-model="form.rabbitMqRequestedHeartbeat" :min="0" :max="3600" data-testid="rabbitmq-heartbeat" />
                  </el-form-item>
                  <el-form-item label="Handshake Timeout (ms)">
                    <el-input-number v-model="form.rabbitMqHandshakeTimeout" :min="1000" :max="120000" data-testid="rabbitmq-handshake-timeout" />
                  </el-form-item>
                  <el-form-item label="自动恢复">
                    <el-switch v-model="form.rabbitMqAutomaticRecovery" data-testid="rabbitmq-automatic-recovery" />
                  </el-form-item>
                  <el-form-item label="拓扑恢复">
                    <el-switch v-model="form.rabbitMqTopologyRecovery" data-testid="rabbitmq-topology-recovery" />
                  </el-form-item>
                  <el-form-item label="Network Recovery (ms)">
                    <el-input-number v-model="form.rabbitMqNetworkRecoveryInterval" :min="100" :max="120000" data-testid="rabbitmq-network-recovery" />
                  </el-form-item>
                  <el-form-item label="TLS Protocol" prop="rabbitMqTlsProtocol">
                    <el-input v-model="form.rabbitMqTlsProtocol" placeholder="例如 TLSv1.3" data-testid="rabbitmq-tls-protocol" />
                  </el-form-item>
                </template>
                <template v-if="form.dbType === 'Apache RocketMQ'">
                  <el-form-item label="NameServer" prop="nativeEndpoint">
                    <el-input v-model="form.nativeEndpoint" type="textarea" :rows="2" placeholder="多个地址用分号分隔，例如 namesrv1:9876;namesrv2:9876" data-testid="rocketmq-nameservers" />
                  </el-form-item>
                  <el-form-item label="Request Timeout (s)">
                    <el-input-number v-model="form.connectTimeout" :min="1" :max="120" data-testid="rocketmq-request-timeout" />
                  </el-form-item>
                  <span class="form-hint native-auth-hint">用户名/密码分别作为 AccessKey / SecretKey；不启用 ACL 时可留空。</span>
                </template>
                <template v-if="form.dbType === 'Apache Pulsar'">
                  <el-form-item label="Admin URL" prop="nativeEndpoint">
                    <el-input v-model="form.nativeEndpoint" placeholder="例如 http://localhost:8080" data-testid="pulsar-admin-url" />
                  </el-form-item>
                  <el-form-item label="认证方式">
                    <el-select v-model="form.nativeAuthMode" class="full" data-testid="pulsar-auth-mode" @change="onPulsarAuthModeChange">
                      <el-option label="无认证" value="NONE" />
                      <el-option label="Basic" value="BASIC" />
                      <el-option label="Bearer Token" value="BEARER" />
                    </el-select>
                  </el-form-item>
                  <template v-if="showAuthFields">
                    <el-form-item v-if="showUsernameField" data-testid="generic-username-field" :label="usernameFieldLabel" prop="username">
                      <el-input v-model="form.username" :placeholder="usernamePlaceholder" />
                    </el-form-item>
                    <el-form-item v-if="showPasswordField" data-testid="generic-password-field" :label="credentialLabel" prop="password">
                      <el-input v-model="form.password" type="password" show-password :placeholder="passwordPlaceholder" />
                    </el-form-item>
                  </template>
                  <span v-if="form.nativeAuthMode === 'BASIC'" class="form-hint native-auth-hint">请输入用户名和密码。</span>
                  <span v-else-if="form.nativeAuthMode === 'BEARER'" class="form-hint native-auth-hint">Token 使用上方密码字段保存，不写入高级属性。</span>
                </template>
                <template v-if="form.dbType === 'Apache ZooKeeper'">
                  <el-form-item label="Connect String" prop="nativeEndpoint">
                    <el-input v-model="form.nativeEndpoint" type="textarea" :rows="2" placeholder="多个节点用逗号分隔，例如 zk1:2181,zk2:2181" data-testid="zookeeper-connect-string" />
                  </el-form-item>
                  <el-form-item label="Retry Base Sleep (ms)">
                    <el-input-number v-model="form.zooKeeperRetryBaseSleep" :min="1" :max="120000" data-testid="zookeeper-retry-base-sleep" />
                  </el-form-item>
                  <el-form-item label="Retry Count">
                    <el-input-number v-model="form.zooKeeperRetryCount" :min="0" :max="20" data-testid="zookeeper-retry-count" />
                  </el-form-item>
                  <span class="form-hint native-auth-hint">用户名/密码用于 Digest 认证；当前运行时不支持 TLS。</span>
                </template>
                <template v-if="isVectorDbType">
                  <span class="form-hint native-auth-hint">{{ translateOr('connections.vectorSslHint', 'SSL 设置请在 SSL 页签中配置。') }}</span>
                </template>
                <el-form-item v-if="form.dbType === 'MongoDB' || form.dbType === 'MongoDB Native'" :label="translateOr('connections.labelAuthDatabase', '认证库')">
                  <el-input v-model="form.authDatabase" placeholder="默认 admin" />
                </el-form-item>
                <el-form-item v-if="isMongoDbType(form.dbType)" :label="translateOr('connections.labelAllowWrite', '允许写入')">
                  <el-switch v-model="form.allowWrite" />
                  <span style="margin-left:8px;color:var(--text-muted);font-size:12px">{{ translateOr('connections.mongoWriteHint', '开启后允许 insert/update/delete') }}</span>
                </el-form-item>
                <template v-if="form.dbType === 'BigQuery'">
                  <el-form-item :label="translateOr('connections.bigQueryAuthMode', '认证方式')">
                    <el-select v-model="form.bigQueryAuthMode" class="full" data-testid="bigquery-auth-mode">
                      <el-option :label="translateOr('connections.bigQueryAuthAdc', '应用默认凭据（ADC）')" value="adc" />
                      <el-option :label="translateOr('connections.bigQueryAuthServiceAccount', '服务账号密钥文件')" value="service-account" />
                    </el-select>
                    <span class="form-hint">{{ translateOr('connections.bigQueryAuthHint', 'ADC 使用当前运行环境的 Google 应用默认凭据，不会把访问令牌写入 JDBC URL。') }}</span>
                  </el-form-item>
                  <el-form-item
                    v-if="form.bigQueryAuthMode === 'service-account'"
                    :label="translateOr('connections.bigQueryServiceAccountKeyPath', '服务账号密钥路径')"
                    prop="bigQueryServiceAccountKeyPath"
                  >
                    <el-input
                      v-model="form.bigQueryServiceAccountKeyPath"
                      data-testid="bigquery-service-account-key-path"
                      :placeholder="translateOr('connections.bigQueryServiceAccountKeyPathPlaceholder', '例如 C:\\path\\to\\bigquery-service-account.json')"
                    />
                  </el-form-item>
                  <el-form-item :label="translateOr('connections.labelDataset', 'Dataset')">
                    <el-input v-model="form.bigQueryDataset" :placeholder="translateOr('connections.bigQueryDatasetPlaceholder', '可选，例如 analytics')" />
                  </el-form-item>
                </template>
                <template v-if="form.dbType === 'Amazon Athena'">
                  <el-form-item label="Region" prop="athenaRegion">
                    <el-input v-model="form.athenaRegion" placeholder="例如 us-east-1" data-testid="athena-region" />
                  </el-form-item>
                  <el-form-item label="WorkGroup" prop="athenaWorkGroup">
                    <el-input v-model="form.athenaWorkGroup" placeholder="默认 primary" data-testid="athena-workgroup" />
                  </el-form-item>
                  <el-form-item label="Catalog">
                    <el-input v-model="form.athenaCatalog" placeholder="默认 AwsDataCatalog" data-testid="athena-catalog" />
                  </el-form-item>
                  <el-form-item label="Database">
                    <el-input v-model="form.databaseName" placeholder="可选，例如 analytics" data-testid="athena-database" />
                  </el-form-item>
                  <el-form-item label="Output Location">
                    <el-input v-model="form.athenaOutputLocation" placeholder="可选，例如 s3://bucket/query-results/" data-testid="athena-output-location" />
                  </el-form-item>
                </template>
                <el-form-item v-if="form.dbType === 'ClickHouse'" :label="translateOr('connections.labelProtocol', '协议')">
                  <el-select v-model="form.clickhouseProtocol" class="full">
                    <el-option label="http" value="http" />
                    <el-option label="native" value="native" />
                  </el-select>
                </el-form-item>
                <el-form-item :label="connectionPreviewLabel">
                  <div class="jdbc-row">
                    <el-input :value="jdbcUrlPreview" readonly class="jdbc-input" />
                    <el-tooltip :content="translateOr('connections.copyJdbcUrlTooltip', `复制${connectionPreviewLabel}`)" placement="top">
                      <el-button class="compact-icon-btn" @click="copyJdbcUrl()"><DIcon name="row_copy" :size="14" /></el-button>
                    </el-tooltip>
                    <el-tooltip v-if="!isNativeNoSql" :content="translateOr('connections.importFromUrlTooltip', '从 URL 导入')" placement="top">
                      <el-button class="compact-icon-btn" @click="openImportUrl"><DIcon name="import" :size="14" /></el-button>
                    </el-tooltip>
                  </div>
                </el-form-item>
              </el-form>
            </el-tab-pane>
            <el-tab-pane :label="translateOr('connections.tabAdvanced', '高级')" name="advanced">
              <el-form label-width="96px">
                <el-form-item :label="translateOr('connections.labelDescription', '连接描述')">
                  <el-input v-model="form.description" type="textarea" :rows="2" :placeholder="translateOr('connections.formDescriptionPlaceholder', '例如：生产环境主库，用于订单查询')" />
                </el-form-item>
                <el-form-item :label="translateOr('connections.labelColorTag', '颜色标签')">
                  <div class="color-pick-row">
                    <button
                      v-for="c in ['', '#e53935', '#43a047', '#1e88e5', '#fb8c00', '#8e24aa', '#00acc1']"
                      :key="c"
                      type="button"
                      class="color-dot"
                      :class="{ active: form.color === c, empty: !c }"
                      :style="c ? { backgroundColor: c } : {}"
                      @click="form.color = c"
                    />
                  </div>
                </el-form-item>
                <el-form-item :label="translateOr('connections.labelReadOnly', '只读模式')">
                  <el-switch v-model="form.readOnly" />
                  <span style="margin-left:8px;color:var(--text-muted);font-size:12px">{{ translateOr('connections.readOnlyHint', '开启后禁止执行 DML/DDL') }}</span>
                </el-form-item>
                <el-form-item v-if="!isNativeNoSql" :label="translateOr('connections.labelAutoCommit', '自动提交')">
                  <el-switch v-model="form.autoCommit" />
                  <span style="margin-left:8px;color:var(--text-muted);font-size:12px">{{ translateOr('connections.autoCommitHint', '关闭后需手动提交事务') }}</span>
                </el-form-item>
                <el-form-item :label="translateOr('connections.labelConnectTimeout', '连接超时')">
                  <el-input-number v-model="form.connectTimeout" :min="1" :max="300" style="width:120px" />
                  <span style="margin-left:8px;color:var(--text-muted);font-size:12px">{{ translateOr('connections.connectTimeoutHint', '秒（默认 30）') }}</span>
                </el-form-item>
                <el-form-item :label="translateOr('connections.labelDriverProps', '驱动属性')">
                  <div class="driver-props-table">
                    <div class="dp-header">
                      <span>{{ translateOr('connections.labelPropName', '属性名') }}</span>
                      <span>{{ translateOr('connections.labelPropValue', '属性值') }}</span>
                      <span />
                    </div>
                    <div v-for="(item, idx) in form.driverProps" :key="idx" class="dp-row">
                      <el-input v-model="item.key" size="small" placeholder="key" />
                      <el-input v-model="item.value" size="small" placeholder="value" />
                      <el-button type="danger" size="small" text @click="form.driverProps.splice(idx, 1)">
                        <DIcon name="delete" :size="14" />
                      </el-button>
                    </div>
                    <el-button type="primary" size="small" text @click="form.driverProps.push({ key: '', value: '' })">
                      <DIcon name="add" :size="14" /> {{ translateOr('connections.addProp', '添加属性') }}
                    </el-button>
                    <div v-if="form.dbType === 'GBase8s'" style="margin-top:8px;color:var(--text-muted);font-size:12px;line-height:1.5">
                      可配置 INFORMIXSERVER（或 GBASEDBTSERVER）、DB_LOCALE、CLIENT_LOCALE；未配置实例名时使用 myserver。
                    </div>
                  </div>
                </el-form-item>
              </el-form>
            </el-tab-pane>
            <el-tab-pane :label="translateOr('connections.tabSsl', 'SSL')" name="ssl">
              <el-form-item :label="translateOr('connections.enableSsl', '启用 SSL')">
                <el-switch v-model="form.ssl" :disabled="!supportsSsl" data-testid="ssl-switch" />
                <span v-if="!supportsSsl" style="margin-left:8px;color:var(--text-muted);font-size:12px;">{{ form.dbType }} 当前运行时不支持 SSL 连接</span>
              </el-form-item>
              <template v-if="form.ssl && supportsSsl">
                <el-form-item :label="translateOr('connections.sslSkipVerify', '跳过证书验证')">
                  <el-switch v-model="form.sslSkipVerify" />
                  <span style="margin-left:8px;color:var(--text-muted);font-size:12px;">{{ translateOr('connections.sslSkipVerifyHint', '仅用于开发/测试环境') }}</span>
                </el-form-item>
              </template>
            </el-tab-pane>
            <el-tab-pane v-if="supportsSsh" :label="translateOr('connections.tabSsh', 'SSH')" name="ssh">
              <el-form-item :label="translateOr('connections.enableSshTunnel', '启用 SSH 隧道')">
                <el-switch v-model="form.sshEnabled" :active-value="1" :inactive-value="0" data-testid="ssh-enabled-switch" />
              </el-form-item>
              <template v-if="form.sshEnabled === 1">
                <el-form-item :label="translateOr('connections.sshConfigMode', '配置方式')">
                  <el-radio-group v-model="sshConfigMode" data-testid="ssh-config-mode">
                    <el-radio value="inline">{{ translateOr('connections.sshModeInline', '使用连接内配置') }}</el-radio>
                    <el-radio value="profile">{{ translateOr('connections.sshModeProfile', '共享 SSH 配置') }}</el-radio>
                  </el-radio-group>
                </el-form-item>
                <template v-if="sshConfigMode === 'profile'">
                  <el-form-item :label="translateOr('connections.sshProfileSelect', '共享配置')">
                    <div class="ssh-profile-row">
                      <el-select
                        v-model="form.sshProfileId"
                        class="full"
                        :placeholder="translateOr('connections.selectSshProfile', '选择共享 SSH 配置')"
                        data-testid="ssh-profile-select"
                      >
                        <el-option
                          v-for="profile in sshProfiles"
                          :key="profile.id"
                          :label="sshProfileLabel(profile)"
                          :value="profile.id"
                        />
                      </el-select>
                      <el-button size="small" data-testid="ssh-profile-manage" @click="openSshProfileManager">{{ translateOr('connections.sshProfileManage', '管理') }}</el-button>
                    </div>
                  </el-form-item>
                </template>
                <template v-else>
                  <el-form-item :label="translateOr('connections.sshHost', 'SSH 主机')">
                    <el-input v-model="form.sshHost" placeholder="SSH 服务器地址" data-testid="ssh-host-input" />
                  </el-form-item>
                  <el-form-item :label="translateOr('connections.sshPort', 'SSH 端口')">
                    <el-input-number v-model="form.sshPort" :min="1" :max="65535" style="width:120px" />
                  </el-form-item>
                  <el-form-item :label="translateOr('connections.sshUsername', 'SSH 用户名')">
                    <el-input v-model="form.sshUsername" data-testid="ssh-username-input" />
                  </el-form-item>
                  <el-form-item :label="translateOr('connections.sshAuthType', '认证方式')">
                    <el-radio-group v-model="form.sshAuthType">
                      <el-radio value="password">{{ translateOr('connections.sshAuthPassword', '密码') }}</el-radio>
                      <el-radio value="key">{{ translateOr('connections.sshAuthKey', '私钥') }}</el-radio>
                    </el-radio-group>
                  </el-form-item>
                  <el-form-item v-if="form.sshAuthType === 'password'" :label="translateOr('connections.sshPassword', 'SSH 密码')">
                    <el-input v-model="form.sshPassword" type="password" show-password />
                  </el-form-item>
                  <template v-else>
                    <el-form-item :label="translateOr('connections.sshPrivateKey', '私钥内容')">
                      <el-input v-model="form.sshPrivateKey" type="textarea" :rows="5" :placeholder="translateOr('connections.sshPrivateKeyPlaceholder', '粘贴 PEM 格式私钥')" />
                    </el-form-item>
                    <el-form-item :label="translateOr('connections.sshPassphrase', '私钥口令')">
                      <el-input v-model="form.sshPassphrase" type="password" show-password :placeholder="translateOr('connections.sshPassphraseHint', '无口令留空')" />
                    </el-form-item>
                  </template>
                </template>
              </template>
            </el-tab-pane>
            <el-tab-pane v-if="proxySupport.supported" :label="translateOr('connections.tabHttp', '代理')" name="http">
              <el-alert
                v-if="!proxySupport.supported"
                :type="proxyAlertMessage.type"
                :closable="false"
                style="margin-bottom:16px"
              >
                {{ proxyAlertMessage.text }}
              </el-alert>
              <el-form-item :label="translateOr('connections.enableHttpProxy', '启用连接代理')">
                <div style="display:flex;align-items:center;gap:8px;">
                  <el-switch v-model="httpProxyEnabledBool" :disabled="!proxySupport.supported" />
                  <el-button
                    v-if="proxySupport.supported"
                    size="small"
                    :loading="importingSystemProxy"
                    @click="importSystemProxy"
                  >
                    <DIcon name="import" :size="14" style="margin-right:4px;" />{{ translateOr('connections.importSystemProxy', '导入系统代理') }}
                  </el-button>
                </div>
              </el-form-item>
              <template v-if="httpProxyEnabledBool && proxySupport.supported">
                <el-form-item :label="translateOr('connections.proxyType', '代理类型')">
                  <el-select v-model="form.httpProxyType" class="full">
                    <el-option
                      v-for="opt in proxyTypeOptions"
                      :key="opt.value"
                      :label="opt.label"
                      :value="opt.value"
                    />
                  </el-select>
                </el-form-item>
                <el-form-item :label="translateOr('connections.proxyHost', '代理主机')" prop="httpProxyHost">
                  <div class="inline-two">
                    <el-input v-model="form.httpProxyHost" :placeholder="translateOr('connections.proxyHostPlaceholder', '例如 proxy.example.com 或 127.0.0.1')" />
                    <div class="inline-two-port">
                      <span class="mini-label">{{ translateOr('connections.labelPort', '端口') }}</span>
                      <el-input v-model="httpProxyPortText" placeholder="8080" />
                    </div>
                  </div>
                </el-form-item>
                <el-form-item :label="translateOr('connections.proxyUsername', '代理用户名')">
                  <el-input
                    v-model="form.httpProxyUsername"
                    :placeholder="translateOr('connections.proxyNoAuthPlaceholder', '当前驱动不支持认证，留空')"
                    :disabled="!proxySupport.allowAuth"
                  />
                </el-form-item>
                <el-form-item :label="translateOr('connections.proxyPassword', '代理密码')">
                  <el-input
                    v-model="form.httpProxyPassword"
                    type="password"
                    show-password
                    :placeholder="translateOr('connections.proxyNoAuthPlaceholder', '当前驱动不支持认证，留空')"
                    :disabled="!proxySupport.allowAuth"
                  />
                </el-form-item>
                <el-alert :type="proxyAlertMessage.type" :closable="false" style="margin-top:8px">
                  {{ proxyAlertMessage.text }}
                </el-alert>
              </template>
            </el-tab-pane>
            <el-tab-pane :label="translateOr('connections.tabCloud', '云服务')" name="cloud">
              <el-form-item :label="translateOr('connections.cloudProvider', '云服务商')">
                <el-select v-model="form.cloudProvider" class="full" clearable :placeholder="translateOr('connections.cloudProviderNone', '不使用云预设')" @change="onCloudProviderSelect">
                  <el-option label="AWS RDS (MySQL)" value="aws-rds-mysql" />
                  <el-option label="AWS RDS (PostgreSQL)" value="aws-rds-pg" />
                  <el-option label="阿里云 RDS (MySQL)" value="aliyun-rds-mysql" />
                  <el-option label="阿里云 RDS (PostgreSQL)" value="aliyun-rds-pg" />
                  <el-option label="腾讯云 TDSQL (MySQL)" value="tencent-tdsql-mysql" />
                  <el-option label="Azure SQL Database" value="azure-sql" />
                </el-select>
              </el-form-item>
              <template v-if="form.cloudProvider?.startsWith('aws-')">
                <el-form-item :label="translateOr('connections.awsRegion', 'AWS 区域')">
                  <el-select v-model="form.awsRegion" class="full">
                    <el-option label="亚太-东京 (ap-northeast-1)" value="ap-northeast-1" />
                    <el-option label="亚太-新加坡 (ap-southeast-1)" value="ap-southeast-1" />
                    <el-option label="亚太-首尔 (ap-northeast-2)" value="ap-northeast-2" />
                    <el-option label="亚太-孟买 (ap-south-1)" value="ap-south-1" />
                    <el-option label="美东-弗吉尼亚 (us-east-1)" value="us-east-1" />
                    <el-option label="美西-俄勒冈 (us-west-2)" value="us-west-2" />
                    <el-option label="欧洲-爱尔兰 (eu-west-1)" value="eu-west-1" />
                  </el-select>
                </el-form-item>
              </template>
              <el-alert v-if="form.cloudProvider" type="info" :closable="false" style="margin-top:8px">
                {{ translateOr('connections.cloudPresetHint', '主机/端口已按云服务商预设填充，可在「常规」tab 中调整实例地址。') }}
              </el-alert>
            </el-tab-pane>
          </el-tabs>
        </section>
      </div>
      <template #footer>
        <div class="dlg-footer">
          <el-button
            class="dlg-ft-test dlg-btn"
            :loading="testingCurrent"
            @click="testCurrent"
          >{{ translateOr('connections.btnTestConnection', '测试连接') }}</el-button>
          <div class="dlg-footer-right">
            <el-button class="dlg-btn" @click="dialogVisible = false">{{ translateOr('connections.btnCancel', '取消') }}</el-button>
            <el-button type="primary" class="dlg-btn" @click="save">{{ translateOr('connections.btnSave', '保存') }}</el-button>
          </div>
        </div>
      </template>
    </el-dialog>

    <el-dialog v-model="importUrlVisible" title="从 JDBC URL 导入" width="560px" class="import-url-dialog">
      <el-form label-position="top">
        <el-form-item label="JDBC URL">
          <el-input
            v-model="importUrlText"
            type="textarea"
            :rows="3"
            placeholder="例如：jdbc:mysql://192.0.2.10:3306/order_center?useSSL=true"
          />
        </el-form-item>
        <el-form-item v-if="importUrlParsed" label="解析结果">
          <div class="import-parsed">
            <div><span class="k">类型</span><span class="v">{{ importUrlParsed.dbType || '未识别' }}</span></div>
            <div v-if="importUrlParsed.host"><span class="k">主机</span><span class="v">{{ importUrlParsed.host }}</span></div>
            <div v-if="importUrlParsed.port"><span class="k">端口</span><span class="v">{{ importUrlParsed.port }}</span></div>
            <div v-if="importUrlParsed.databaseName"><span class="k">数据库</span><span class="v">{{ importUrlParsed.databaseName }}</span></div>
            <div v-if="importUrlParsed.filePath"><span class="k">文件</span><span class="v">{{ importUrlParsed.filePath }}</span></div>
            <div v-if="importUrlParsed.extraParams"><span class="k">参数</span><span class="v">{{ importUrlParsed.extraParams }}</span></div>
          </div>
        </el-form-item>
        <el-form-item v-if="importUrlParsed?.ambiguousDbTypes?.length" label="数据库类型（URL 子协议存在歧义）">
          <el-select v-model="importUrlDbTypeChoice" class="full" placeholder="请选择实际数据库类型">
            <el-option v-for="candidate in importUrlParsed.ambiguousDbTypes" :key="candidate" :label="candidate" :value="candidate" />
          </el-select>
          <div class="form-hint">该 JDBC 子协议被多个数据库复用，必须主动确认实际数据库类型后才能导入。</div>
        </el-form-item>
        <el-alert
          v-if="importUrlError"
          :title="importUrlError"
          type="error"
          :closable="false"
          show-icon
          class="import-error"
        />
      </el-form>
      <template #footer>
        <div class="dlg-footer">
          <div></div>
          <div class="dlg-footer-right">
            <el-button class="dlg-btn" @click="importUrlVisible = false">取消</el-button>
            <el-button
              type="primary"
              class="dlg-btn"
              :loading="importingJdbcUrl"
              :disabled="!canApplyImportUrl || importingJdbcUrl"
              @click="applyImportUrl"
            >
              {{ importUrlTarget === 'new' ? '导入并新建连接' : '填充到表单' }}
            </el-button>
          </div>
        </div>
      </template>
    </el-dialog>

    <el-dialog v-model="aiConnectionDiagnosisVisible" title="AI 连接诊断" width="min(680px, calc(100vw - 24px))" top="10vh" destroy-on-close>
      <div class="ai-conn-dialog">
        <div v-if="aiConnectionDiagnosisContext" class="ai-conn-summary">
          <div><span>类型</span><b>{{ aiConnectionDiagnosisContext.dbType }}</b></div>
          <div><span>地址</span><b>{{ aiConnectionDiagnosisContext.host || aiConnectionDiagnosisContext.filePath || '未填写' }}</b></div>
          <div><span>端口</span><b>{{ aiConnectionDiagnosisContext.port || '无' }}</b></div>
          <div><span>数据库</span><b>{{ aiConnectionDiagnosisContext.databaseName || '未填写' }}</b></div>
        </div>
        <el-alert
          type="warning"
          :closable="false"
          show-icon
          title="诊断内容已脱敏，不会发送密码、SSH 私钥或口令。"
        />
        <el-skeleton v-if="aiConnectionDiagnosisLoading && !aiConnectionDiagnosisText" animated :rows="5" />
        <div
          v-else-if="aiConnectionDiagnosisText"
          class="ai-conn-result markdown-body"
          v-html="renderedAiConnectionDiagnosis"
        />
        <el-empty v-else description="暂无诊断结果" />
      </div>
      <template #footer>
        <div class="dlg-footer">
          <div></div>
          <div class="dlg-footer-right">
            <el-button class="dlg-btn" @click="aiConnectionDiagnosisVisible = false">关闭</el-button>
            <el-button
              type="primary"
              class="dlg-btn"
              :loading="aiConnectionDiagnosisLoading"
              :disabled="!aiConnectionDiagnosisContext"
              @click="runAiConnectionDiagnosis"
            >重新诊断</el-button>
          </div>
        </div>
      </template>
    </el-dialog>

    <el-dialog v-model="importDataGripVisible" title="导入 DataGrip 连接" width="620px">
      <el-form label-position="top">
        <el-form-item label="复制的连接文本">
          <el-input
            v-model="importDataGripText"
            type="textarea"
            :rows="12"
            placeholder="#DataSourceSettings# 开头，包含 #BEGIN# 分段"
          />
        </el-form-item>
      </el-form>
      <template #footer>
        <div class="dlg-footer">
          <div></div>
          <div class="dlg-footer-right">
            <el-button class="dlg-btn" @click="importDataGripVisible = false">取消</el-button>
            <el-button type="primary" class="dlg-btn" :loading="importingDataGrip" @click="submitImportDataGrip">导入</el-button>
          </div>
        </div>
      </template>
    </el-dialog>

    <SshProfileManagerDialog v-model:visible="sshProfileManagerVisible" @select="onSshProfileSelected" />
    <!-- 加密备份/恢复为低频入口，按需异步加载；未打开时不解析其依赖（后端 API / 加密工具）。
         弹窗自行收集/应用 clientMetadata（见 connectionBackupMetadata.ts），这里只负责打开与恢复后刷新列表。 -->
    <ConnectionBackupDialog
      v-if="backupDialogVisible"
      v-model:visible="backupDialogVisible"
      @restored="onBackupRestored"
    />
  </div>
</template>

<script setup lang="ts">
import { translateOr, translateOrWith } from '../utils/i18nText'
import { computed, defineAsyncComponent, nextTick, onMounted, onUnmounted, reactive, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { ElMessage, ElMessageBox, ElNotification } from 'element-plus'
import type { FormInstance, FormRules, TableInstance } from 'element-plus'
import DIcon from '../components/DIcon.vue'
import DbIcon from '../components/DbIcon.vue'
import SshProfileManagerDialog from '../components/connection/SshProfileManagerDialog.vue'
import { useConnectionsStore } from '../stores/connections'
import { useDataSourceStore } from '../stores/datasource'
import { renderSafeMarkdown } from '../utils/safeMarkdown'
import { getHostValidationError } from '../utils/hostValidation'
import {
  ENVIRONMENT_OPTIONS,
  resolveEnvironment,
  type Environment
} from '../utils/environmentInference'
import { parseJdbcUrl, type ParsedJdbc as ParsedJdbcUrl } from '../utils/jdbcUrlParser'
import { buildGBase8sJdbcUrl } from '../utils/gbase8sJdbcUrl'
import {
  getDataSourceDetail,
  getDbTypes,
  importDataGripConnections,
  importDBeaverConnections,
  importNavicatConnections,
  testConnection,
  testConnectionWithoutSave,
  type BatchDataSourceResult,
  type DbTypeMeta
} from '../api/datasource'
import {
  DATABASE_FACET_ORDER,
  DATABASE_PRIMARY_CATEGORY_ORDER,
  getDatabasePrimaryCategoryLabel,
  resolveDatabaseIconKey,
  resolveDatabasePresentation,
  type DatabaseFacet,
  type DatabasePrimaryCategory
} from '../catalog/databasePresentation'
import {
  mergeRequiredFrontendDbTypes,
  FRONTEND_NATIVE_VECTOR_DB_TYPES,
} from '../catalog/frontendBuiltinDbTypes'
import { mongoTestConnection, redisTestConnection } from '../api/nosql'
import { vectorTestConnection } from '../api/vector'
import {
  pulsarTestConnection,
  rabbitMqTestConnection,
  rocketMqTestConnection
} from '../api/native'
import { zooKeeperTestConnection } from '../modules/zookeeper/api'
import { sshProfileApi, type SshProfile } from '../api/ssh-profile'
import { kafkaTestConnection } from '../modules/kafka/api'
import { explainSql } from '../api/ai'
import {
  findMissingDriverForDbType,
  invalidateDriverStatusCache,
  isDriverMissingError
} from '../composables/useDriverInstallStatus'
import type { DriverInfo } from '../api/driver'
import { detectSystemProxy } from '../api/system-proxy'
import { saveBlob, textBlob } from '../utils/fileDownload'
import type { BackupRestoreResult } from '../api/datasource-backup'
import type { ConnectionCenterMode } from '../utils/connectionCenterEvents'

// 契约：v-model:visible + @restored(result: BackupRestoreResult)。异步加载见模板处注释。
const ConnectionBackupDialog = defineAsyncComponent(() => import('../components/connection/ConnectionBackupDialog.vue'))

// 内嵌在 MainLayout「连接中心」对话框时，可由外部指定进入后的初始动作。
// initialAction='create' 会直接弹出新建连接表单（工作台侧栏「新建连接」入口）。
const props = withDefaults(defineProps<{
  initialAction?: ConnectionCenterMode
  actionRequestId?: number
}>(), {
  initialAction: 'list',
  actionRequestId: 0
})

type Status = 'online' | 'warning' | 'offline' | 'unknown'
type DbType = string

interface Row {
  id: number
  name: string
  dbType: DbType
  host: string
  port: number
  databaseName: string
  username: string
  status: Status
  environment?: Environment
  properties?: string
  sshEnabled?: number
  sshHost?: string
  sshPort?: number
  sshUsername?: string
  sshPassword?: string
  sshPrivateKey?: string
  sshPassphrase?: string
  sshProfileId?: number
  folderPath?: string
  color?: string
  description?: string
}

interface BatchFeedback {
  type: 'success' | 'warning' | 'error'
  title: string
  summary: string
  errors: string[]
}

interface ConnectionForm {
  id: number
  name: string
  dbType: DbType
  host: string
  port: number
  databaseName: string
  username: string
  password: string
  status: Status
  serviceName: string
  sid: string
  oracleDriver: 'thin' | 'oci'
  instanceName: string
  filePath: string
  authDatabase: string
  allowWrite: boolean
  h2Mode: 'server' | 'file' | 'memory'
  redisMode: 'standalone' | 'sentinel' | 'cluster'
  redisDatabase: number
  redisSentinelMaster: string
  redisSentinelNodes: string
  redisClusterNodes: string
  kafkaBootstrapServers: string
  kafkaSecurityProtocol: string
  kafkaSaslMechanism: string
  nativeEndpoint: string
  nativeAuthMode: 'NONE' | 'BASIC' | 'BEARER'
  bigQueryDataset: string
  bigQueryAuthMode: 'adc' | 'service-account'
  bigQueryServiceAccountKeyPath: string
  athenaRegion: string
  athenaWorkGroup: string
  athenaCatalog: string
  athenaOutputLocation: string
  rabbitMqRequestedHeartbeat: number
  rabbitMqHandshakeTimeout: number
  rabbitMqAutomaticRecovery: boolean
  rabbitMqTopologyRecovery: boolean
  rabbitMqNetworkRecoveryInterval: number
  rabbitMqTlsProtocol: string
  zooKeeperRetryBaseSleep: number
  zooKeeperRetryCount: number
  databricksHttpPath: string
  schema: string
  clickhouseProtocol: 'http' | 'native'
  ssl: boolean
  sslSkipVerify: boolean
  extraParams: string
  sshEnabled: number
  sshHost: string
  sshPort: number
  sshUsername: string
  sshPassword: string
  sshPrivateKey: string
  sshPassphrase: string
  sshAuthType: 'password' | 'key'
  sshProfileId: number | null
  httpProxyEnabled: number
  httpProxyHost: string
  httpProxyPort: number
  httpProxyUsername: string
  httpProxyPassword: string
  httpProxyType: 'HTTP' | 'SOCKS4' | 'SOCKS5'
  cloudProvider: string
  awsRegion: string
  description: string
  color: string
  readOnly: boolean
  autoCommit: boolean
  connectTimeout: number
  authMethod: string
  driverProps: { key: string; value: string }[]
}

interface DbTypePreset {
  port: number
  databaseName?: string
  username: string
  schema?: string
}

interface AiConnectionDiagnosisContext {
  name: string
  dbType: string
  host?: string
  port?: number
  databaseName?: string
  username?: string
  filePath?: string
  schema?: string
  authMethod?: string
  ssl?: boolean
  sslSkipVerify?: boolean
  sshEnabled?: boolean
  sshHost?: string
  sshPort?: number
  sshProfileId?: number
  cloudProvider?: string
  jdbcUrl?: string
  failureMessage?: string
}

const envOptions: Environment[] = ENVIRONMENT_OPTIONS

const router = useRouter()
const route = useRoute()

const connStore = useConnectionsStore()
const dsStore = useDataSourceStore()

const rows = ref<Row[]>([])
const tableRef = ref<TableInstance>()
const selectedRows = ref<Row[]>([])
const batchAction = ref<'' | 'test' | 'move' | 'delete'>('')
const batchFeedback = ref<BatchFeedback | null>(null)
const duplicatingIds = ref<Set<number>>(new Set())

// 批量按钮常显在主工具栏；未勾选时置灰，勾选后自动启用。
const batchDisabled = computed(() => batchAction.value !== '' || selectedRows.value.length === 0)

const dbTypeNameToDisplay = new Map<string, DbType>()
const dbTypeDisplayToName = new Map<string, string>()

function dbTypeLookupKey(value: string): string {
  return String(value || '').trim().toUpperCase().replace(/[\s_-]+/g, '')
}

function isMongoDbType(dbType: string): boolean {
  return ['MONGODB', 'MONGODBNATIVE'].includes(dbTypeLookupKey(dbType))
}

function normalizeDbType(dbType: string): string {
  const value = String(dbType || '').trim()
  if (!value) return 'MySQL'
  if (isMongoDbType(value)) return 'MongoDB'
  const lookupKey = dbTypeLookupKey(value)
  const enumName = dbTypeDisplayToName.get(lookupKey) || value
  const mapped = dbTypeNameToDisplay.get(dbTypeLookupKey(enumName))
  const displayMatch = dbTypeList.value.find(t => dbTypeLookupKey(t) === lookupKey)
  return mapped || displayMatch || value
}

function mapRowFromDataSource(d: any): Row {
  const id = Number(d?.id || 0)
  const name = String(d?.name || '')
  const dbType = normalizeDbType(String(d?.dbType || ''))
  const props = parseProperties(d?.properties)
  return {
    id,
    name,
    dbType,
    host: String(d?.host || ''),
    port: Number(d?.port || 0),
    databaseName: String(d?.databaseName || ''),
    username: String(d?.username || ''),
    status: id ? dsStore.getConnectionState(id).status : 'unknown',
    environment: resolveEnvironment(d?.environment, name),
    properties: d?.properties || '',
    sshEnabled: d?.sshEnabled,
    sshHost: d?.sshHost,
    sshPort: d?.sshPort,
    sshUsername: d?.sshUsername,
    sshPassword: d?.sshPassword,
    sshPrivateKey: d?.sshPrivateKey,
    sshPassphrase: d?.sshPassphrase,
    sshProfileId: d?.sshProfileId ?? undefined,
    folderPath: d?.folderPath || '',
    color: props.color || '',
    description: props.description || '',
  }
}

async function refreshRows() {
  try {
    const list = await dsStore.fetchDataSources()
    rows.value = (list || []).map(mapRowFromDataSource).filter(r => r.id)
  } catch {
    rows.value = []
  }
}

function onSelectionChange(selection: Row[]) {
  selectedRows.value = selection
}

async function syncRowsFromStore(selectedIds = selectedRows.value.map(row => row.id)) {
  rows.value = (dsStore.dataSourceList || []).map(mapRowFromDataSource).filter(row => row.id)
  const selectedIdSet = new Set(selectedIds)
  const nextSelection = rows.value.filter(row => selectedIdSet.has(row.id))
  await nextTick()
  tableRef.value?.clearSelection()
  nextSelection.forEach(row => tableRef.value?.toggleRowSelection(row, true))
  selectedRows.value = nextSelection
}

const MAX_BATCH_CONNECTIONS = 50

function getSelectedBatchRows(): Row[] | null {
  const selected = [...selectedRows.value]
  if (!selected.length) return null
  if (selected.length > MAX_BATCH_CONNECTIONS) {
    ElMessage.warning(`单次最多操作 ${MAX_BATCH_CONNECTIONS} 个连接`)
    return null
  }
  return selected
}

function summarizeBatchResult(label: string, result: BatchDataSourceResult, namesById: Map<number, string>) {
  const succeeded = result.items.filter(item => item.success)
  const failed = result.items.filter(item => !item.success)
  const errors = failed.map(item => `${item.name || namesById.get(item.id) || `ID ${item.id}`}：${item.message || '操作失败'}`)
  batchFeedback.value = {
    type: result.failed === 0 ? 'success' : (result.success ? 'warning' : 'error'),
    title: `${label}完成`,
    summary: `成功 ${result.success} 项，失败 ${result.failed} 项`,
    errors
  }
  if (result.failed) {
    ElNotification({
      title: `${label}完成`,
      message: `成功 ${result.success} 项，失败 ${result.failed} 项`,
      type: result.success ? 'warning' : 'error',
      duration: 4500
    })
  } else {
    ElMessage.success(`${label}成功，共 ${result.success} 项`)
  }
  return {
    successIds: new Set<number>(succeeded.map(item => item.id)),
    failedIds: failed.map(item => item.id)
  }
}

async function duplicateConnection(row: Row) {
  if (duplicatingIds.value.has(row.id)) return
  duplicatingIds.value = new Set([...duplicatingIds.value, row.id])
  const selectedIds = selectedRows.value.map(item => item.id)
  try {
    await dsStore.duplicate(row.id)
    await syncRowsFromStore(selectedIds)
    ElMessage.success(`已复制连接「${row.name}」`)
  } catch {
    // 请求拦截器负责展示失败；保留当前 rows 与 selection。
  } finally {
    const next = new Set(duplicatingIds.value)
    next.delete(row.id)
    duplicatingIds.value = next
  }
}

async function batchTestSelected() {
  const selected = getSelectedBatchRows()
  if (!selected || batchAction.value) return
  const ids = selected.map(row => row.id)
  const namesById = new Map(selected.map(row => [row.id, row.name]))
  batchAction.value = 'test'
  try {
    const result = await dsStore.testMany(ids)
    for (const item of result.items) {
      const row = rows.value.find(candidate => candidate.id === item.id)
      if (!row) continue
      row.status = item.success ? 'online' : 'offline'
      dsStore.setConnectionStatus(item.id, row.status)
    }
    summarizeBatchResult('批量测试', result, namesById)
  } catch {
    // 请求失败时不修改行状态与 selection。
  } finally {
    batchAction.value = ''
  }
}

async function batchMoveSelected() {
  const selected = getSelectedBatchRows()
  if (!selected || batchAction.value) return
  let folderPath: string | null
  try {
    const { value } = await ElMessageBox.prompt(
      `将选中的 ${selected.length} 个连接移动到分组（留空则移出分组）`,
      '批量移动分组',
      {
        confirmButtonText: '移动',
        cancelButtonText: '取消',
        inputPlaceholder: '例如：核心业务库 / 分析集群',
        inputValidator: (input: string) => String(input || '').trim().length <= 32 || '最多 32 个字符'
      }
    )
    folderPath = String(value || '').trim() || null
  } catch {
    return
  }

  const ids = selected.map(row => row.id)
  const namesById = new Map(selected.map(row => [row.id, row.name]))
  batchAction.value = 'move'
  try {
    const result = await dsStore.moveMany(ids, folderPath)
    const { successIds, failedIds } = summarizeBatchResult('批量移动', result, namesById)
    successIds.forEach(id => connStore.setGroup(id, folderPath || ''))
    await syncRowsFromStore(failedIds)
  } catch {
    // 请求失败时不修改 rows、分组缓存与 selection。
  } finally {
    batchAction.value = ''
  }
}

async function batchDeleteSelected() {
  const selected = getSelectedBatchRows()
  if (!selected || batchAction.value) return
  const prodRows = selected.filter(row => row.environment === 'PROD')
  try {
    if (prodRows.length) {
      const challenge = `DELETE PROD ${prodRows.length}`
      const prodNames = prodRows.map(row => `「${row.name}」`).join('、')
      await ElMessageBox.prompt(
        `即将永久删除 ${selected.length} 个连接，其中包含 ${prodRows.length} 个 PROD 生产连接：${prodNames}。请输入「${challenge}」确认。`,
        '批量删除生产环境连接',
        {
          confirmButtonText: '永久删除',
          cancelButtonText: '取消',
          confirmButtonClass: 'el-button--danger',
          inputPlaceholder: challenge,
          inputValidator: (input: string) => input === challenge || `请输入 ${challenge} 以确认`,
          type: 'error',
          customClass: 'danger-confirm-box'
        }
      )
    } else {
      await ElMessageBox.confirm(
        `确认永久删除选中的 ${selected.length} 个连接吗？此操作无法撤销。`,
        '批量删除连接',
        {
          confirmButtonText: '删除',
          cancelButtonText: '取消',
          confirmButtonClass: 'el-button--danger',
          type: 'warning'
        }
      )
    }
  } catch {
    return
  }

  const ids = selected.map(row => row.id)
  const namesById = new Map(selected.map(row => [row.id, row.name]))
  batchAction.value = 'delete'
  try {
    const result = await dsStore.removeMany(ids)
    const { successIds, failedIds } = summarizeBatchResult('批量删除', result, namesById)
    successIds.forEach(id => connStore.purge(id))
    await syncRowsFromStore(failedIds)
  } catch {
    // 请求失败时不修改 rows、本地连接元数据与 selection。
  } finally {
    batchAction.value = ''
  }
}

refreshRows().then(() => openConnectionFromQuery())

// 从工作台"编辑连接…/打开连接管理…"跳转过来时携带 ?connectionId=，
// 定位到对应行并直接打开编辑弹窗；仅在整页路由 /connections 下生效，
// 避免 MainLayout 内嵌"连接中心"对话框实例在 /workspace?connectionId= 下误触发
function openConnectionFromQuery() {
  if (route.path !== '/connections') return
  const targetId = Number(route.query.connectionId || 0)
  if (!targetId) return
  const row = rows.value.find(r => r.id === targetId)
  if (row) openDialog(row)
}

const keyword = ref('')
const statusFilter = ref<'online' | 'warning' | 'offline' | 'unknown' | ''>('')
const envFilter = ref<Environment | ''>('')
const environment = ref<Environment>('TEST')
const dialogVisible = ref(false)
watch(dialogVisible, async (v) => {
  if (v) {
    await nextTick()
    const dlg = document.querySelector('.el-overlay-dialog:has(.conn-dialog)') as HTMLElement | null
    if (dlg) dlg.setAttribute('aria-describedby', 'conn-dialog-desc')
  }
})
const editing = ref(false)
const editingId = ref<number | null>(null)
const tab = ref('general')
const FALLBACK_DB_TYPE_META: readonly DbTypeMeta[] = Object.freeze([
  { name: 'MYSQL', displayName: 'MySQL', driverClass: 'com.mysql.cj.jdbc.Driver' },
  { name: 'POSTGRESQL', displayName: 'PostgreSQL', driverClass: 'org.postgresql.Driver' },
  { name: 'GREENPLUM', displayName: 'Greenplum', driverClass: 'org.postgresql.Driver' },
  { name: 'ORACLE', displayName: 'Oracle', driverClass: 'oracle.jdbc.OracleDriver' },
  { name: 'SQLSERVER', displayName: 'SQL Server', driverClass: 'com.microsoft.sqlserver.jdbc.SQLServerDriver' },
  { name: 'SQLITE', displayName: 'SQLite', driverClass: 'org.sqlite.JDBC' },
  { name: 'H2', displayName: 'H2', driverClass: 'org.h2.Driver' },
  { name: 'RABBITMQ', displayName: 'RabbitMQ', driverClass: '' },
  { name: 'ROCKETMQ', displayName: 'Apache RocketMQ', driverClass: '' },
  { name: 'ZOOKEEPER', displayName: 'Apache ZooKeeper', driverClass: '' },
  { name: 'PULSAR', displayName: 'Apache Pulsar', driverClass: '' },
  ...FRONTEND_NATIVE_VECTOR_DB_TYPES
])

interface DbTypeOption extends DbTypeMeta {
  iconKey: string
  primaryCategory: DatabasePrimaryCategory
  facets: readonly DatabaseFacet[]
  searchText: string
}

interface DbTypeGroup {
  key: DatabasePrimaryCategory
  label: string
  items: DbTypeOption[]
}

const DATABASE_FACET_LABELS: Readonly<Record<DatabaseFacet, string>> = Object.freeze({
  domestic: '国产',
  commercial: '商业',
  cloud: '云服务',
  promoted: '常用'
})
const dbTypeMetaList = ref<DbTypeMeta[]>([...FALLBACK_DB_TYPE_META])
const dbTypeSearch = ref('')
const dbFacetFilter = ref<DatabaseFacet | null>(null)
const collapsedDbGroups = reactive<Record<string, boolean>>({})

function mergeFrontendBuiltinDbTypes(items: DbTypeMeta[]): DbTypeMeta[] {
  return mergeRequiredFrontendDbTypes(items)
}

function toDbTypeOption(meta: DbTypeMeta): DbTypeOption {
  const byName = resolveDatabasePresentation(meta.name)
  const presentation = byName.iconKey === 'database'
    ? resolveDatabasePresentation(meta.displayName)
    : byName
  return {
    ...meta,
    iconKey: presentation.iconKey,
    primaryCategory: presentation.primaryCategory,
    facets: presentation.facets,
    searchText: [meta.name, meta.displayName, meta.driverClass, ...presentation.aliases].join(' ').toLocaleLowerCase()
  }
}

const dbTypeOptions = computed<DbTypeOption[]>(() => {
  const options = dbTypeMetaList.value.map(toDbTypeOption)
  const activeType = String(form.dbType || '').trim()
  if (activeType && !options.some(option => dbTypeLookupKey(option.displayName) === dbTypeLookupKey(activeType))) {
    options.push(toDbTypeOption({
      name: dbTypeDisplayToName.get(dbTypeLookupKey(activeType)) || activeType,
      displayName: activeType,
      driverClass: ''
    }))
  }
  return options
})
const dbTypeList = computed<DbType[]>(() => dbTypeOptions.value.map(option => option.displayName))
const availableDbFacets = computed<DatabaseFacet[]>(() => DATABASE_FACET_ORDER.filter(facet =>
  dbTypeOptions.value.some(option => option.facets.includes(facet))))
const filteredDbTypeOptions = computed(() => {
  const query = dbTypeSearch.value.trim().toLocaleLowerCase()
  return dbTypeOptions.value.filter(option =>
    (!dbFacetFilter.value || option.facets.includes(dbFacetFilter.value))
    && (!query || option.searchText.includes(query)))
})
const filteredDbTypeCount = computed(() => filteredDbTypeOptions.value.length)
const dbTypeGroups = computed<DbTypeGroup[]>(() => DATABASE_PRIMARY_CATEGORY_ORDER.flatMap(category => {
  const items = filteredDbTypeOptions.value.filter(option => option.primaryCategory === category)
  return items.length ? [{ key: category, label: getDatabasePrimaryCategoryLabel(category), items }] : []
}))

function dbFacetLabel(facet: DatabaseFacet): string {
  return DATABASE_FACET_LABELS[facet]
}

onMounted(async () => {
  try {
    const res = await getDbTypes()
    const arr: DbTypeMeta[] = Array.isArray(res) ? res : []
    if (!arr.length) return
    const catalog = mergeFrontendBuiltinDbTypes(arr)
    dbTypeNameToDisplay.clear()
    dbTypeDisplayToName.clear()
    for (const item of catalog) {
      dbTypeNameToDisplay.set(dbTypeLookupKey(item.name), item.displayName as DbType)
      dbTypeDisplayToName.set(dbTypeLookupKey(item.displayName), item.name)
    }
    dbTypeMetaList.value = catalog
    rows.value = rows.value.map(row => ({ ...row, dbType: normalizeDbType(row.dbType) }))
    if (editing.value) form.dbType = normalizeDbType(form.dbType) as DbType
    for (const category of DATABASE_PRIMARY_CATEGORY_ORDER) collapsedDbGroups[category] = false
  } catch { /* 保留默认 catalog */ }
})
const DB_PRESETS: Record<string, DbTypePreset> = {
  MySQL: { port: 3306, databaseName: '', username: 'root' },
  PostgreSQL: { port: 5432, databaseName: 'postgres', username: 'postgres', schema: 'public' },
  Greenplum: { port: 5432, databaseName: 'postgres', username: 'postgres', schema: 'public' },
  Oracle: { port: 1521, databaseName: '', username: 'system' },
  'Oracle Autonomous Database': { port: 1522, databaseName: '', username: 'admin' },
  SQLServer: { port: 1433, databaseName: 'master', username: 'sa' },
  'SQL Server': { port: 1433, databaseName: 'master', username: 'sa' },
  'Azure SQL Database': { port: 1433, databaseName: 'master', username: 'sqladmin' },
  'Azure Synapse Analytics': { port: 1433, databaseName: 'master', username: 'sqladmin' },
  'Babelfish for Aurora PostgreSQL': { port: 1433, databaseName: 'postgres', username: 'postgres' },
  MariaDB: { port: 3306, databaseName: '', username: 'root' },
  DM: { port: 5236, databaseName: '', username: 'SYSDBA' },
  Presto: { port: 8080, databaseName: 'hive', username: 'presto' },
  Trino: { port: 8080, databaseName: 'hive', username: 'trino', schema: 'default' },
  'Starburst Enterprise': { port: 8080, databaseName: 'hive', username: 'trino', schema: 'default' },
  'Apache Cloudberry': { port: 5432, databaseName: 'postgres', username: 'gpadmin', schema: 'public' },
  SelectDB: { port: 9030, databaseName: 'default', username: 'admin' },
  KWDB: { port: 26257, databaseName: 'defaultdb', username: 'root', schema: 'public' },
  GoldenDB: { port: 3306, databaseName: '', username: 'root' },
  TDSQL: { port: 3306, databaseName: '', username: 'root' },
  PolarDB: { port: 3306, databaseName: '', username: 'root' },
  GreatSQL: { port: 3306, databaseName: '', username: 'root' },
  QuestDB: { port: 8812, databaseName: 'qdb', username: 'admin' },
  'Manticore Search': { port: 9306, databaseName: '', username: '' },
  'Apache Spark': { port: 10000, databaseName: 'default', username: 'hive' },
  'Apache Kyuubi': { port: 10009, databaseName: 'default', username: 'hive' },
  DB2: { port: 50000, databaseName: '', username: 'db2inst1' },
  OceanBase: { port: 2881, databaseName: '', username: 'root' },
  'OceanBase Oracle': { port: 2883, databaseName: '', username: 'system' },
  H2: { port: 9092, databaseName: '~/test', username: 'sa' },
  Hive: { port: 10000, databaseName: 'default', username: 'hive' },
  Kingbase: { port: 54321, databaseName: '', username: 'system', schema: 'public' },
  KingbaseES: { port: 54321, databaseName: '', username: 'system', schema: 'public' },
  Redis: { port: 6379, databaseName: '', username: '' },
  Kafka: { port: 9092, databaseName: '', username: '' },
  'Apache ZooKeeper': { port: 2181, databaseName: '', username: '' },
  RabbitMQ: { port: 5672, databaseName: '/', username: 'guest' },
  'Apache RocketMQ': { port: 9876, databaseName: '', username: '' },
  'Apache Pulsar': { port: 8080, databaseName: '', username: '' },
  Qdrant: { port: 6333, databaseName: '', username: '' },
  Milvus: { port: 19530, databaseName: '', username: '' },
  Weaviate: { port: 8080, databaseName: '', username: '' },
  ChromaDB: { port: 8000, databaseName: '', username: '' },
  openGauss: { port: 5432, databaseName: 'postgres', username: 'gaussdb', schema: 'public' },
  SUNDB: { port: 5432, databaseName: '', username: 'sundb', schema: 'public' },
  TiDB: { port: 4000, databaseName: '', username: 'root' },
  CockroachDB: { port: 26257, databaseName: 'defaultdb', username: 'root', schema: 'public' },
  'Apache Kylin': { port: 7070, databaseName: '', username: 'ADMIN' },
  xuguDB: { port: 5138, databaseName: '', username: 'SYSDBA' },
  SQLite: { port: 0, databaseName: '', username: '' },
  DuckDB: { port: 0, databaseName: '', username: '' },
  Elasticsearch: { port: 9200, databaseName: '', username: 'elastic' },
  TDengine: { port: 6041, databaseName: '', username: 'root' },
  'Apache IoTDB': { port: 6667, databaseName: '', username: 'root' },
  BigQuery: { port: 443, databaseName: '', username: 'service_account' },
  Redshift: { port: 5439, databaseName: 'dev', username: 'awsuser', schema: 'public' },
  Informix: { port: 9088, databaseName: '', username: 'informix' },
  Doris: { port: 9030, databaseName: '', username: 'root' },
  StarRocks: { port: 9030, databaseName: '', username: 'root' },
  GaussDB: { port: 5432, databaseName: 'postgres', username: 'gaussdb', schema: 'public' },
  GBase8a: { port: 5258, databaseName: '', username: 'root' },
  GBase8s: { port: 9088, databaseName: '', username: 'gbasedbt' },
  ClickHouse: { port: 8123, databaseName: 'default', username: 'default' },
  'ByConity': { port: 8123, databaseName: 'default', username: 'default' },
  MongoDB: { port: 27017, databaseName: 'admin', username: 'root' },
  'MongoDB Native': { port: 27017, databaseName: '', username: '' },
  YugabyteDB: { port: 5433, databaseName: 'yugabyte', username: 'yugabyte', schema: 'public' },
  AlloyDB: { port: 5432, databaseName: 'postgres', username: 'postgres', schema: 'public' },
  SingleStore: { port: 3306, databaseName: 'information_schema', username: 'root' },
  Snowflake: { port: 443, databaseName: 'SNOWFLAKE', username: '' },
  'SAP HANA': { port: 30015, databaseName: 'SYSTEMDB', username: 'SYSTEM' },
  'Sybase ASE': { port: 5000, databaseName: 'master', username: 'sa' },
  Firebird: { port: 3050, databaseName: '', username: 'SYSDBA' },
  Vertica: { port: 5433, databaseName: 'VMart', username: 'dbadmin', schema: 'public' },
  Teradata: { port: 1025, databaseName: 'DBC', username: 'dbc' },
  Exasol: { port: 8563, databaseName: 'SYS', username: 'sys' },
  HighGo: { port: 5866, databaseName: 'highgo', username: 'highgo', schema: 'public' },
  Vastbase: { port: 5866, databaseName: 'highgo', username: 'highgo', schema: 'public' },
  Neo4j: { port: 7687, databaseName: 'neo4j', username: 'neo4j' },
  OrientDB: { port: 2424, databaseName: 'demodb', username: 'admin' },
  Cassandra: { port: 9042, databaseName: '', username: 'cassandra' },
  ScyllaDB: { port: 9042, databaseName: '', username: 'cassandra' },
  Databend: { port: 8000, databaseName: 'default', username: 'databend' },
  Databricks: { port: 443, databaseName: '', username: 'token' },
  YashanDB: { port: 1688, databaseName: '', username: 'SYS' },
  'InterSystems IRIS': { port: 1972, databaseName: 'USER', username: '_system' },
  'Microsoft Access': { port: 0, databaseName: '', username: '' },
  'Amazon Athena': { port: 443, databaseName: '', username: '' },
  TimescaleDB: { port: 5432, databaseName: 'postgres', username: 'postgres', schema: 'public' },
  'EDB Postgres Advanced Server': { port: 5444, databaseName: 'edb', username: 'enterprisedb', schema: 'public' },
  Neon: { port: 5432, databaseName: 'neondb', username: 'neon', schema: 'public' },
  Supabase: { port: 5432, databaseName: 'postgres', username: 'postgres', schema: 'public' },
  RisingWave: { port: 4566, databaseName: 'dev', username: 'root', schema: 'public' },
  Materialize: { port: 6875, databaseName: 'materialize', username: 'materialize', schema: 'public' },
  CrateDB: { port: 5432, databaseName: 'doc', username: 'crate', schema: 'doc' },
  'Amazon Aurora PostgreSQL': { port: 5432, databaseName: 'postgres', username: 'postgres', schema: 'public' },
  'Percona Server for MySQL': { port: 3306, databaseName: '', username: 'root' },
  MatrixOne: { port: 6001, databaseName: 'system', username: 'dump' },
  GreptimeDB: { port: 4002, databaseName: 'public', username: 'greptime' },
  'Amazon Aurora MySQL': { port: 3306, databaseName: '', username: 'admin' }
}
const form = reactive<ConnectionForm>({
  id: 0,
  name: '',
  dbType: 'MySQL',
  host: 'localhost',
  port: 3306,
  databaseName: '',
  username: 'root',
  password: '',
  status: 'unknown',
  serviceName: '',
  sid: '',
  oracleDriver: 'thin',
  instanceName: '',
  filePath: '',
  authDatabase: 'admin',
  allowWrite: false,
  h2Mode: 'server',
  redisMode: 'standalone',
  redisDatabase: 0,
  redisSentinelMaster: 'mymaster',
  redisSentinelNodes: '',
  redisClusterNodes: '',
  kafkaBootstrapServers: 'localhost:9092',
  kafkaSecurityProtocol: 'PLAINTEXT',
  kafkaSaslMechanism: 'PLAIN',
  nativeEndpoint: '',
  nativeAuthMode: 'NONE',
  bigQueryDataset: '',
  bigQueryAuthMode: 'adc',
  bigQueryServiceAccountKeyPath: '',
  athenaRegion: 'us-east-1',
  athenaWorkGroup: 'primary',
  athenaCatalog: 'AwsDataCatalog',
  athenaOutputLocation: '',
  rabbitMqRequestedHeartbeat: 30,
  rabbitMqHandshakeTimeout: 10000,
  rabbitMqAutomaticRecovery: true,
  rabbitMqTopologyRecovery: true,
  rabbitMqNetworkRecoveryInterval: 5000,
  rabbitMqTlsProtocol: '',
  zooKeeperRetryBaseSleep: 1000,
  zooKeeperRetryCount: 3,
  databricksHttpPath: '',
  schema: 'public',
  clickhouseProtocol: 'http',
  ssl: false,
  sslSkipVerify: false,
  extraParams: '',
  sshEnabled: 0,
  sshHost: '',
  sshPort: 22,
  sshUsername: '',
  sshPassword: '',
  sshPrivateKey: '',
  sshPassphrase: '',
  sshAuthType: 'password',
  sshProfileId: null,
  httpProxyEnabled: 0,
  httpProxyHost: '',
  httpProxyPort: 8080,
  httpProxyUsername: '',
  httpProxyPassword: '',
  httpProxyType: 'HTTP',
  cloudProvider: '',
  awsRegion: 'ap-northeast-1',
  description: '',
  color: '',
  readOnly: false,
  autoCommit: true,
  connectTimeout: 30,
  authMethod: 'native',
  driverProps: []
})

/* ============ 共享 SSH 配置（SSH Profile） ============ */
// inline = 连接内配置（现状行为）；profile = 引用共享 SSH 配置，payload 只传 sshProfileId
const sshConfigMode = ref<'inline' | 'profile'>('inline')
const sshProfiles = ref<SshProfile[]>([])
const sshProfileManagerVisible = ref(false)
let sshProfilesLoaded = false

async function loadSshProfiles(force = false) {
  if (sshProfilesLoaded && !force) return
  try {
    const list = await sshProfileApi.list()
    sshProfiles.value = Array.isArray(list) ? list : []
    sshProfilesLoaded = true
  } catch {
    // 请求拦截器已提示；保留旧列表，不阻断表单
  }
}

watch(sshConfigMode, mode => {
  if (mode === 'inline') {
    form.sshProfileId = null
  } else {
    void loadSshProfiles()
  }
})

function sshProfileLabel(profile: SshProfile) {
  const target = `${profile.username ? profile.username + '@' : ''}${profile.host || ''}${profile.port ? ':' + profile.port : ''}`
  return target ? `${profile.name}（${target}）` : profile.name
}

function openSshProfileManager() {
  sshProfileManagerVisible.value = true
}

/* ============ 系统代理导入 ============ */
const importingSystemProxy = ref(false)

async function importSystemProxy() {
  importingSystemProxy.value = true
  try {
    const info = await detectSystemProxy()
    if (!info.detected) {
      ElMessage.warning('未检测到系统代理配置')
      return
    }

    // 检查当前数据库类型是否支持检测到的代理类型
    const support = proxySupport.value
    if (!support.supported) {
      ElMessage.error(`${form.dbType} 不支持连接级代理`)
      return
    }

    if (!support.types.includes(info.type)) {
      ElMessage.warning(`${form.dbType} 不支持 ${info.type} 代理类型，已调整为 ${support.types[0]}`)
      info.type = support.types[0] as 'HTTP' | 'SOCKS4' | 'SOCKS5'
    }

    // 填充到表单
    form.httpProxyEnabled = 1
    form.httpProxyHost = info.host
    form.httpProxyPort = info.port
    form.httpProxyType = info.type
    form.httpProxyUsername = ''
    form.httpProxyPassword = ''

    const sourceText = info.source?.includes('env_variable')
      ? '环境变量'
      : info.source === 'windows_registry'
        ? 'Windows 注册表'
        : '系统配置'

    ElMessage.success(`已从${sourceText}导入代理：${info.host}:${info.port} (${info.type})`)
  } catch (e: any) {
    ElMessage.error('导入系统代理失败：' + (e.message || '未知错误'))
  } finally {
    importingSystemProxy.value = false
  }
}

async function onSshProfileSelected(profile: SshProfile) {
  if (profile && profile.id != null) {
    form.sshProfileId = profile.id
    sshConfigMode.value = 'profile'
    if (!sshProfiles.value.some(item => item.id === profile.id)) {
      sshProfiles.value = [...sshProfiles.value, profile]
    }
  }
  sshProfileManagerVisible.value = false
  await loadSshProfiles(true)
}

const aiConnectionDiagnosisVisible = ref(false)
const aiConnectionDiagnosisLoading = ref(false)
const aiConnectionDiagnosisText = ref('')
const aiConnectionDiagnosisContext = ref<AiConnectionDiagnosisContext | null>(null)

const FILE_DB_TYPES = new Set(['SQLite', 'DuckDB', 'Microsoft Access'])
const POSTGRES_FAMILY = new Set([
  'PostgreSQL', 'Greenplum', 'GaussDB', 'openGauss', 'SUNDB', 'CockroachDB',
  'Apache Cloudberry', 'QuestDB', 'YugabyteDB', 'AlloyDB', 'TimescaleDB',
  'EDB Postgres Advanced Server', 'Neon', 'Supabase', 'RisingWave', 'Materialize',
  'CrateDB', 'Amazon Aurora PostgreSQL'
])
const MYSQL_COMPATIBLE_TYPES = new Set([
  'MySQL', 'TiDB', 'Doris', 'StarRocks', 'OceanBase', 'SelectDB', 'GoldenDB',
  'TDSQL', 'PolarDB', 'GreatSQL', 'SingleStore', 'Percona Server for MySQL',
  'MatrixOne', 'GreptimeDB', 'Amazon Aurora MySQL'
])
const SQLSERVER_COMPATIBLE_TYPES = new Set([
  'SQL Server', 'Azure SQL Database', 'Azure Synapse Analytics', 'Babelfish for Aurora PostgreSQL'
])
const SCHEMA_FIELD_TYPES = new Set([
  ...POSTGRES_FAMILY, 'Trino', 'Starburst Enterprise', 'KWDB', 'Snowflake',
  'Vertica', 'SingleStore', 'Azure SQL Database', 'Azure Synapse Analytics',
  'Babelfish for Aurora PostgreSQL'
])
const OPTIONAL_USERNAME_TYPES = new Set(['Manticore Search', 'Snowflake', 'Amazon Athena'])
const NATIVE_ENDPOINT_TYPES = new Set(['RabbitMQ', 'Apache RocketMQ', 'Apache Pulsar', 'Apache ZooKeeper'])
const REQUIRED_DATABASE_TYPES = new Set([
  'PostgreSQL', 'Greenplum', 'openGauss', 'GaussDB', 'Kingbase', 'KingbaseES', 'SUNDB',
  'CockroachDB', 'Redshift', 'DB2', 'GBase8s', 'Informix', 'Presto', 'Trino',
  'Starburst Enterprise', 'Apache Cloudberry', 'QuestDB', 'Apache Spark', 'Apache Kyuubi', 'Apache Kylin',
  'BigQuery', 'Neo4j', 'OrientDB', 'YugabyteDB', 'AlloyDB', 'Snowflake', 'Firebird',
  'Sybase ASE', 'SAP HANA', 'Vertica', 'Teradata', 'Exasol', 'HighGo', 'Vastbase',
  'Cassandra', 'ScyllaDB', 'Databend', 'YashanDB', 'InterSystems IRIS',
  'TimescaleDB', 'EDB Postgres Advanced Server', 'Neon', 'Supabase',
  'RisingWave', 'Materialize', 'CrateDB', 'Amazon Aurora PostgreSQL', 'Percona Server for MySQL',
  'MatrixOne', 'GreptimeDB', 'Amazon Aurora MySQL'
])
const OPTIONAL_DATABASE_TYPES = new Set([
  'MySQL', 'MariaDB', 'TiDB', 'OceanBase', 'Doris', 'StarRocks', 'SQL Server',
  'Azure SQL Database', 'Azure Synapse Analytics', 'Babelfish for Aurora PostgreSQL', 'DM',
  'GBase8a', 'ClickHouse', 'ByConity', 'Hive', 'xuguDB', 'TDengine', 'Apache IoTDB',
  'SelectDB', 'KWDB', 'GoldenDB', 'TDSQL', 'PolarDB', 'GreatSQL', 'Manticore Search',
  'Elasticsearch', 'MongoDB', 'MongoDB Native', 'SingleStore'
])
const VECTOR_DB_TYPES = new Set(['Qdrant', 'Milvus', 'Weaviate', 'ChromaDB'])
const VECTOR_TOKEN_TYPES = new Set(['Qdrant', 'Weaviate', 'ChromaDB'])
const NATIVE_NO_SQL_TYPES = new Set([
  'Redis', 'MongoDB Native', 'Kafka', 'Apache ZooKeeper', 'RabbitMQ',
  'Apache RocketMQ', 'Apache Pulsar', ...VECTOR_DB_TYPES
])
const NO_SQL_TYPES = NATIVE_NO_SQL_TYPES
const h2ModeOptions = [
  { label: 'Server', value: 'server' },
  { label: 'File', value: 'file' },
  { label: 'Memory', value: 'memory' }
]
const isH2FileMode = computed(() => form.dbType === 'H2' && form.h2Mode === 'file')
const isH2MemoryMode = computed(() => form.dbType === 'H2' && form.h2Mode === 'memory')
const isFileDbType = computed(() => FILE_DB_TYPES.has(form.dbType) || isH2FileMode.value)
const isPostgresFamily = computed(() => POSTGRES_FAMILY.has(form.dbType))
const showSchemaField = computed(() => SCHEMA_FIELD_TYPES.has(form.dbType))
const supportsSsl = computed(() => {
  if (isFileDbType.value || isH2MemoryMode.value) return false
  if (form.dbType === 'Apache ZooKeeper') return false
  if (form.dbType === 'Apache Pulsar') return false
  if (form.dbType === 'Kafka') return false
  if (form.dbType === 'Redis') return false
  if (isMongoDbType(form.dbType)) return false
  // QuestDB 开源版的 PG wire 协议不提供 TLS（TLS 属企业版），开着开关只会让连接静默失败
  if (form.dbType === 'QuestDB') return false
  return true
})
const isNativeNoSql = computed(() => NO_SQL_TYPES.has(form.dbType) || isMongoDbType(form.dbType))
const supportsSsh = computed(() => !isFileDbType.value && !isNativeNoSql.value && form.dbType !== 'BigQuery' && form.dbType !== 'Amazon Athena')
const isVectorDbType = computed(() => VECTOR_DB_TYPES.has(form.dbType))
const showUsernameField = computed(() => {
  if (isFileDbType.value || isH2MemoryMode.value || form.dbType === 'BigQuery' || form.dbType === 'Amazon Athena') return false
  if (form.dbType === 'Redis' || VECTOR_TOKEN_TYPES.has(form.dbType)) return false
  if (form.dbType === 'Kafka') return form.kafkaSecurityProtocol.startsWith('SASL')
  if (form.dbType === 'Apache Pulsar') return form.nativeAuthMode === 'BASIC'
  return true
})
const showPasswordField = computed(() => {
  if (isFileDbType.value || isH2MemoryMode.value || form.dbType === 'BigQuery' || form.dbType === 'Amazon Athena') return false
  if (form.dbType === 'Kafka') return form.kafkaSecurityProtocol.startsWith('SASL')
  if (form.dbType === 'Apache Pulsar') return form.nativeAuthMode !== 'NONE'
  return true
})
const showAuthFields = computed(() => showUsernameField.value || showPasswordField.value)

function onKafkaSecurityProtocolChange(protocol: string) {
  if (protocol.startsWith('SASL')) return
  form.username = ''
  form.password = ''
}

function onPulsarAuthModeChange(mode: ConnectionForm['nativeAuthMode']) {
  if (mode === 'NONE' || mode === 'BEARER') form.username = ''
  if (mode === 'NONE' || mode === 'BASIC') form.password = ''
}

function onH2ModeChange(mode: ConnectionForm['h2Mode']) {
  if (mode === 'server') {
    form.host ||= 'localhost'
    form.port ||= DB_PRESETS.H2.port
    form.username ||= DB_PRESETS.H2.username
    return
  }
  form.username = ''
  form.password = ''
  if (mode === 'file') form.filePath ||= 'C:\\data\\demo'
}

const usernameFieldLabel = computed(() => {
  if (form.dbType === 'Apache RocketMQ') return 'AccessKey'
  if (form.dbType === 'Apache ZooKeeper') return 'Digest 用户名'
  return translateOr('connections.labelUsername', '用户名')
})
const credentialLabel = computed(() => {
  if (form.dbType === 'Qdrant') return 'API Key'
  if (form.dbType === 'Weaviate' || form.dbType === 'ChromaDB') return 'API Token'
  if (form.dbType === 'Apache RocketMQ') return 'SecretKey'
  if (form.dbType === 'Apache Pulsar' && form.nativeAuthMode === 'BEARER') return 'Bearer Token'
  if (form.dbType === 'Databricks') return 'Personal Access Token'
  return translateOr('connections.labelPassword', '密码')
})
const usernamePlaceholder = computed(() => form.dbType === 'Databricks' ? '通常为 token' : '')
const passwordPlaceholder = computed(() => {
  if (editing.value) return translateOr('connections.formPasswordEditPlaceholder', '留空则保留已保存的凭据')
  if (form.dbType === 'Redis' || VECTOR_TOKEN_TYPES.has(form.dbType) || form.dbType === 'Apache Pulsar' || form.dbType === 'Apache RocketMQ' || form.dbType === 'Apache ZooKeeper' || isMongoDbType(form.dbType) || form.dbType === 'Milvus') {
    return translateOr('connections.formCredentialOptionalPlaceholder', '未启用认证时可留空')
  }
  return translateOr('connections.formPasswordCreatePlaceholder', '请输入连接凭据')
})
const requiresHost = computed(() => !isFileDbType.value && !isH2MemoryMode.value && form.dbType !== 'BigQuery' && form.dbType !== 'Kafka' && form.dbType !== 'Apache Pulsar' && form.dbType !== 'Apache ZooKeeper' && form.dbType !== 'RabbitMQ' && form.dbType !== 'Apache RocketMQ')

/* ============ 行右键菜单 ============ */
interface ConnCtxMenuState {
  visible: boolean
  x: number
  y: number
  row: Row | null
}

const connCtxMenu = ref<ConnCtxMenuState>({
  visible: false,
  x: 0,
  y: 0,
  row: null
})

function closeConnCtxMenu() {
  if (!connCtxMenu.value.visible) return
  connCtxMenu.value.visible = false
  connCtxMenu.value.row = null
  document.removeEventListener('click', closeConnCtxMenuOnce)
  document.removeEventListener('contextmenu', closeConnCtxMenuOnce, { capture: true })
  document.removeEventListener('scroll', closeConnCtxMenuOnce, { capture: true })
}

function closeConnCtxMenuOnce() {
  closeConnCtxMenu()
}

function onRowContextMenu(row: Row, _column: any, event: MouseEvent) {
  event.preventDefault()
  closeConnCtxMenu()
  const { clientX, clientY } = event
  connCtxMenu.value = { visible: true, x: clientX, y: clientY, row }
  nextTick(() => {
    const el = document.querySelector('.conn-context-menu') as HTMLElement | null
    if (!el) return
    const rect = el.getBoundingClientRect()
    const x = Math.max(6, Math.min(clientX, window.innerWidth - rect.width - 6))
    const y = Math.max(6, Math.min(clientY, window.innerHeight - rect.height - 6))
    connCtxMenu.value.x = x
    connCtxMenu.value.y = y
  })
  document.addEventListener('click', closeConnCtxMenuOnce)
  document.addEventListener('contextmenu', closeConnCtxMenuOnce, { capture: true })
  document.addEventListener('scroll', closeConnCtxMenuOnce, { capture: true })
}

function buildFormFromRow(row: Row): Partial<ConnectionForm> {
  const props = parseProperties(row.properties)
  const normalizedType = normalizeDbType(row.dbType)
  const h2Mode = (props.h2Mode || (row.dbType === 'H2' && row.databaseName?.startsWith('mem:') ? 'memory' : 'server')) as ConnectionForm['h2Mode']
  const isFileLike = FILE_DB_TYPES.has(normalizedType) || (normalizedType === 'H2' && h2Mode === 'file')
  return {
    dbType: normalizedType,
    name: row.name,
    host: row.host,
    port: row.port,
    databaseName: isFileLike ? '' : row.databaseName,
    username: row.username,
    serviceName: props.serviceName || '',
    sid: props.sid || '',
    oracleDriver: props.oracleDriver || 'thin',
    instanceName: props.instanceName || '',
    filePath: isFileLike ? row.databaseName || '' : '',
    authDatabase: props.authDatabase || props.authenticationDatabase || 'admin',
    allowWrite: !!props.allowWrite,
    h2Mode,
    redisMode: props.redisMode || 'standalone',
    redisDatabase: Number(props.defaultDb ?? props.redisDatabase ?? 0),
    redisSentinelMaster: props.sentinelMaster || 'mymaster',
    redisSentinelNodes: props.sentinelNodes || '',
    redisClusterNodes: props.clusterNodes || '',
    kafkaBootstrapServers: props.bootstrapServers || '',
    kafkaSecurityProtocol: props.securityProtocol || 'PLAINTEXT',
    kafkaSaslMechanism: props.saslMechanism || 'PLAIN',
    nativeEndpoint: props.addresses || props.nameServers || props.connectString || props.adminUrl || '',
    nativeAuthMode: props.authMode === 'BASIC' || props.authMode === 'BEARER' ? props.authMode : 'NONE',
    bigQueryDataset: props.bigQueryDataset || '',
    bigQueryAuthMode: props.bigQueryAuthMode === 'service-account' ? 'service-account' : 'adc',
    bigQueryServiceAccountKeyPath: props.bigQueryServiceAccountKeyPath || '',
    athenaRegion: props.athenaRegion || 'us-east-1',
    athenaWorkGroup: props.athenaWorkGroup || 'primary',
    athenaCatalog: props.athenaCatalog || 'AwsDataCatalog',
    athenaOutputLocation: props.athenaOutputLocation || '',
    rabbitMqRequestedHeartbeat: Number(props.requestedHeartbeat ?? 30),
    rabbitMqHandshakeTimeout: Number(props.handshakeTimeoutMs ?? 10000),
    rabbitMqAutomaticRecovery: props.automaticRecovery !== false,
    rabbitMqTopologyRecovery: props.topologyRecovery !== false,
    rabbitMqNetworkRecoveryInterval: Number(props.networkRecoveryIntervalMs ?? 5000),
    rabbitMqTlsProtocol: props.tlsProtocol || '',
    zooKeeperRetryBaseSleep: Number(props.retryBaseSleepMs ?? 1000),
    zooKeeperRetryCount: Number(props.retryCount ?? 3),
    databricksHttpPath: props.databricksHttpPath || '',
    schema: props.schema || DB_PRESETS[normalizedType]?.schema || '',
    clickhouseProtocol: props.clickhouseProtocol || 'http',
    ssl: !!props.ssl,
    sslSkipVerify: !!props.sslSkipVerify,
    extraParams: props.extraParams || '',
    driverProps: Array.isArray(props.driverProps) ? props.driverProps : parseExtraParamsToDriverProps(props.extraParams || ''),
    sshEnabled: row.sshEnabled ?? 0,
    sshHost: row.sshHost || '',
    sshPort: row.sshPort || 22,
    sshUsername: row.sshUsername || '',
    sshPassword: '',
    sshPrivateKey: '',
    sshPassphrase: '',
    sshAuthType: row.sshPrivateKey ? 'key' : 'password',
    sshProfileId: row.sshProfileId ?? null,
    cloudProvider: props.cloudProvider || '',
    awsRegion: props.awsRegion || 'ap-northeast-1',
  }
}

function buildJdbcUrlFromRow(row: Row): string {
  return buildJdbcUrl({ ...form, ...buildFormFromRow(row) })
}

function onConnCtxAction(action: 'open-workbench' | 'test' | 'edit' | 'copy-url' | 'duplicate' | 'diagnose' | 'delete') {
  const row = connCtxMenu.value.row
  if (!row) return
  closeConnCtxMenu()
  if (action === 'open-workbench') openWorkbench(row)
  else if (action === 'test') testConn(row)
  else if (action === 'edit') openDialog(row)
  else if (action === 'copy-url') copyJdbcUrl(buildJdbcUrlFromRow(row))
  else if (action === 'duplicate') duplicateConnection(row)
  else if (action === 'diagnose') diagnoseConnectionFailure(buildRowDiagnosisContext(row))
  else if (action === 'delete') remove(row.id)
}

const formRef = ref<FormInstance>()

const formRules: FormRules = {
  name: [
    { required: true, message: '请输入连接名称', trigger: 'blur' },
    { min: 1, max: 64, message: '名称长度应在 1-64 个字符之间', trigger: 'blur' },
    {
      validator: (_r, value: string, cb) => {
        const v = (value || '').trim()
        if (!v) return cb()
        const dup = rows.value.some(r => r.name === v && (!editing.value || r.id !== editingId.value))
        cb(dup ? new Error('已存在同名连接，请使用其他名称') : undefined)
      },
      trigger: 'blur'
    }
  ],
  dbType: [{ required: true, message: '请选择数据库类型', trigger: 'change' }],
  host: [
    {
      validator: (_r, _v, cb) => {
        if (!requiresHost.value) return cb()
        const error = getHostValidationError(form.host || '')
        cb(error ? new Error(error) : undefined)
      },
      trigger: 'blur'
    },
    {
      validator: (_r, _v, cb) => {
        if (!requiresHost.value) return cb()
        const p = Number(form.port)
        if (!p || p < 1 || p > 65535) return cb(new Error('端口必须在 1-65535 之间'))
        cb()
      },
      trigger: 'blur'
    }
  ],
  filePath: [
    {
      validator: (_r, _v, cb) => {
        if (!isFileDbType.value) return cb()
        const p = (form.filePath || '').trim()
        if (!p) return cb(new Error('请输入文件路径'))
        cb()
      },
      trigger: 'blur'
    }
  ],
  nativeEndpoint: [
    {
      validator: (_r, value: string, cb) => {
        if (!NATIVE_ENDPOINT_TYPES.has(form.dbType)) return cb()
        if (!value?.trim()) return cb(new Error('请输入服务地址'))
        cb()
      },
      trigger: 'blur'
    }
  ],
  username: [
    {
      validator: (_r, _v, cb) => {
        if (!showAuthFields.value || !showUsernameField.value || OPTIONAL_USERNAME_TYPES.has(form.dbType)) return cb()
        if (form.dbType === 'RabbitMQ' && !form.username?.trim()) return cb(new Error('请输入用户名'))
        if (form.dbType === 'Apache Pulsar' && form.nativeAuthMode === 'BASIC' && !form.username?.trim()) return cb(new Error('Basic 认证需要用户名'))
        if (form.dbType === 'Kafka' && form.kafkaSecurityProtocol.startsWith('SASL') && !form.username?.trim()) return cb(new Error('SASL 认证需要用户名'))
        if (form.dbType === 'Milvus' && (!!form.username?.trim() !== !!form.password)) return cb(new Error('Milvus 用户名和密码必须同时填写'))
        if (isMongoDbType(form.dbType) || form.dbType === 'Apache RocketMQ' || form.dbType === 'Apache ZooKeeper') {
          if (!!form.username?.trim() !== !!form.password) return cb(new Error('用户名和密码必须同时填写或同时留空'))
          return cb()
        }
        if (isNativeNoSql.value) return cb()
        if (!form.username?.trim()) return cb(new Error('请输入用户名'))
        cb()
      },
      trigger: 'blur'
    }
  ],
  password: [
    {
      validator: (_r, _v, cb) => {
        if (!showPasswordField.value) return cb()
        if (form.dbType === 'RabbitMQ' && !form.password) return cb(new Error('请输入密码'))
        if (form.dbType === 'Apache Pulsar' && form.nativeAuthMode !== 'NONE' && !form.password) {
          return cb(new Error(form.nativeAuthMode === 'BEARER' ? '请输入 Bearer Token' : 'Basic 认证需要密码'))
        }
        if (form.dbType === 'Kafka' && form.kafkaSecurityProtocol.startsWith('SASL') && !form.password) return cb(new Error('SASL 认证需要密码'))
        if (form.dbType === 'Milvus' && (!!form.username?.trim() !== !!form.password)) return cb(new Error('Milvus 用户名和密码必须同时填写'))
        if (isMongoDbType(form.dbType) || form.dbType === 'Apache RocketMQ' || form.dbType === 'Apache ZooKeeper') {
          if (!!form.username?.trim() !== !!form.password) return cb(new Error('用户名和密码必须同时填写或同时留空'))
        }
        cb()
      },
      trigger: 'blur'
    }
  ],
  databaseName: [
    {
      validator: (_r, _v, cb) => {
        if (!showDatabaseNameField.value) return cb()
        if (REQUIRED_DATABASE_TYPES.has(form.dbType) && !form.databaseName?.trim()) {
          return cb(new Error(`请输入${databaseNameLabel.value}`))
        }
        cb()
      },
      trigger: 'blur'
    }
  ],
  databricksHttpPath: [
    {
      validator: (_r, _v, cb) => {
        if (form.dbType !== 'Databricks') return cb()
        if (!form.databricksHttpPath.trim()) return cb(new Error('请输入 HTTP Path'))
        if (!form.databricksHttpPath.trim().startsWith('/')) return cb(new Error('HTTP Path 必须以 / 开头'))
        cb()
      },
      trigger: 'blur'
    }
  ],
  athenaOutputLocation: [
    {
      validator: (_r, value: string, cb) => {
        if (form.dbType !== 'Amazon Athena' || !value?.trim()) return cb()
        if (!/^s3:\/\/[^\s/]+(?:\/.*)?$/i.test(value.trim())) return cb(new Error('Output Location 必须是有效的 s3:// 路径'))
        cb()
      },
      trigger: 'blur'
    }
  ],
  rabbitMqTlsProtocol: [
    {
      validator: (_r, _v, cb) => {
        if (form.dbType === 'RabbitMQ' && form.ssl && !form.rabbitMqTlsProtocol.trim()) {
          return cb(new Error('启用 RabbitMQ TLS 时必须填写 TLS Protocol'))
        }
        if (form.dbType === 'RabbitMQ' && form.rabbitMqTopologyRecovery && !form.rabbitMqAutomaticRecovery) {
          return cb(new Error('启用拓扑恢复时必须同时启用自动恢复'))
        }
        cb()
      },
      trigger: 'blur'
    }
  ],
  serviceName: [
    {
      validator: (_r, _v, cb) => {
        if (form.dbType !== 'Oracle' && form.dbType !== 'OceanBase Oracle' && form.dbType !== 'Oracle Autonomous Database') return cb()
        if (form.dbType === 'Oracle Autonomous Database' && !form.serviceName?.trim()) return cb(new Error('请输入 Service Name'))
        if (!form.serviceName?.trim() && !form.sid?.trim()) return cb(new Error('请输入 Service Name 或 SID'))
        cb()
      },
      trigger: 'blur'
    }
  ],
  bigQueryServiceAccountKeyPath: [
    {
      validator: (_r, _v, cb) => {
        if (form.dbType !== 'BigQuery' || form.bigQueryAuthMode !== 'service-account') return cb()
        if (!form.bigQueryServiceAccountKeyPath.trim()) {
          return cb(new Error(translateOr('connections.bigQueryServiceAccountKeyPathRequired', '请输入服务账号密钥文件路径')))
        }
        cb()
      },
      trigger: 'blur'
    }
  ]
}

const filteredRows = computed(() => {
  return rows.value.filter(r => {
    const hitKeyword = !keyword.value || `${r.name}${r.host}`.toLowerCase().includes(keyword.value.toLowerCase())
    const hitStatus = !statusFilter.value || r.status === statusFilter.value
    const hitEnv = !envFilter.value || r.environment === envFilter.value
    return hitKeyword && hitStatus && hitEnv
  })
})

function rowClassName({ row }: { row: Row }) {
  if (row.environment === 'PROD') return 'row-prod'
  return ''
}

const portText = computed({
  get: () => (form.port > 0 ? String(form.port) : ''),
  set: (v: string) => {
    const digits = v.replace(/[^\d]/g, '')
    const val = digits ? Number(digits) : 0
    form.port = Math.min(Math.max(val, 0), 65535)
  }
})

const httpProxyEnabledBool = computed({
  get: () => form.httpProxyEnabled === 1,
  set: (v: boolean) => {
    form.httpProxyEnabled = v ? 1 : 0
  }
})

const httpProxyPortText = computed({
  get: () => (form.httpProxyPort > 0 ? String(form.httpProxyPort) : ''),
  set: (v: string) => {
    const digits = v.replace(/[^\d]/g, '')
    const val = digits ? Number(digits) : 0
    form.httpProxyPort = Math.min(Math.max(val, 0), 65535)
  }
})

// MySQL 驱动家族：SOCKS4/5 only, no auth
const MYSQL_FAMILY_DBS = [
  'MySQL', 'TiDB', 'Doris', 'StarRocks', 'OceanBase',
  'SelectDB', 'GoldenDB', 'TDSQL', 'PolarDB', 'GreatSQL', 'Manticore Search'
]

const proxySupport = computed(() => {
  const t = form.dbType
  if (MYSQL_FAMILY_DBS.includes(t)) {
    return { supported: true, types: ['SOCKS4', 'SOCKS5'], allowAuth: false, family: 'mysql' }
  } else if (t === 'ClickHouse') {
    return { supported: true, types: ['HTTP', 'SOCKS4', 'SOCKS5'], allowAuth: false, family: 'clickhouse' }
  } else {
    return { supported: false, types: [], allowAuth: false, family: 'unsupported' }
  }
})

const proxyTypeOptions = computed(() => {
  if (!proxySupport.value.supported) return []
  const opts = []
  if (proxySupport.value.types.includes('HTTP')) {
    opts.push({ label: 'HTTP/HTTPS', value: 'HTTP' })
  }
  if (proxySupport.value.types.includes('SOCKS4')) {
    opts.push({ label: 'SOCKS4', value: 'SOCKS4' })
  }
  if (proxySupport.value.types.includes('SOCKS5')) {
    opts.push({ label: 'SOCKS5', value: 'SOCKS5' })
  }
  return opts
})

const proxyAlertMessage = computed(() => {
  const sup = proxySupport.value
  if (!sup.supported) {
    return {
      type: 'warning' as const,
      text: `${form.dbType} 的 JDBC 驱动不支持连接级代理。可改用「SSH 隧道」达到同样效果。`
    }
  }
  if (sup.family === 'mysql') {
    return {
      type: 'info' as const,
      text: `${form.dbType} 使用 TCP 协议，仅支持 SOCKS4/5 代理（无认证）。如需认证代理，请改用 SSH 隧道。`
    }
  }
  if (sup.family === 'clickhouse') {
    return {
      type: 'info' as const,
      text: 'ClickHouse 支持 HTTP 和 SOCKS 代理（无认证）。代理配置应用于连接级别，不影响应用其他网络请求。'
    }
  }
  return { type: 'info' as const, text: '' }
})

const showDatabaseNameField = computed(() => {
  if (form.dbType === 'Oracle' || form.dbType === 'OceanBase Oracle' || form.dbType === 'Redis' || form.dbType === 'Kafka' || form.dbType === 'RabbitMQ') return false
  if (isFileDbType.value) return false
  if (form.dbType === 'H2' && form.h2Mode === 'server') return true
  if (form.dbType === 'H2' && form.h2Mode === 'memory') return true
  return REQUIRED_DATABASE_TYPES.has(form.dbType) || OPTIONAL_DATABASE_TYPES.has(form.dbType)
})

const databaseNameLabel = computed(() => {
  switch (form.dbType) {
    case 'PostgreSQL':
    case 'Greenplum':
    case 'openGauss':
    case 'GaussDB':
    case 'Kingbase':
    case 'KingbaseES':
    case 'SUNDB':
    case 'CockroachDB':
    case 'Redshift':
    case 'Apache Cloudberry':
    case 'QuestDB':
    case 'YugabyteDB':
    case 'AlloyDB':
    case 'HighGo':
    case 'Vastbase':
    case 'TimescaleDB':
    case 'EDB Postgres Advanced Server':
    case 'Neon':
    case 'Supabase':
    case 'RisingWave':
    case 'Materialize':
    case 'CrateDB':
    case 'Amazon Aurora PostgreSQL':
    case 'DB2':
    case 'GBase8s':
    case 'Informix':
      return '连接数据库'
    case 'Presto':
    case 'Trino':
    case 'Starburst Enterprise':
    case 'Apache Kyuubi':
      return 'Catalog'
    case 'Apache Kylin':
      return 'Project'
    case 'BigQuery':
      return 'Project ID'
    case 'H2':
      return form.h2Mode === 'memory' ? '内存库名' : '数据库路径'
    case 'MongoDB':
    case 'MongoDB Native':
      return '默认数据库'
    default:
      return '默认数据库'
  }
})

function getDatabaseNamePlaceholder(dbType: string, h2Mode?: string): string {
  const examples: Record<string, string> = {
    MySQL: '可留空，例如 order_center',
    MariaDB: '可留空，例如 app_db',
    TiDB: '可留空，例如 test',
    OceanBase: '可留空，例如 test',
    Doris: '可留空，例如 analytics',
    StarRocks: '可留空，例如 default_db',
    PostgreSQL: '例如 postgres 或业务库名',
    openGauss: '例如 postgres',
    GaussDB: '例如 postgres',
    Kingbase: '例如 test',
    KingbaseES: '例如 test',
    SUNDB: '请输入连接数据库',
    CockroachDB: '默认 defaultdb',
    Redshift: '默认 dev',
    DB2: '例如 SAMPLE',
    GBase8s: '例如 gbasedbt',
    Informix: '例如 sysmaster',
    Presto: '例如 hive',
    Trino: '例如 hive',
    'Apache Cloudberry': '默认 postgres',
    SelectDB: '默认 default',
    KWDB: '默认 defaultdb',
    GoldenDB: '可留空，例如业务库',
    TDSQL: '可留空，例如业务库',
    PolarDB: '可留空，例如业务库',
    GreatSQL: '可留空，例如业务库',
    QuestDB: '默认 qdb',
    'Manticore Search': '可留空',
    'Apache Spark': '默认 default',
    'Apache IoTDB': '可留空，例如 root.database',
    'Apache Kylin': '例如 DEFAULT',
    BigQuery: '请输入 GCP Project ID',
    'SQL Server': '可留空，常用 master',
    DM: '可留空，通常按用户/Schema 访问',
    GBase8a: '可留空',
    ClickHouse: '默认 default',
    Hive: '默认 default',
    xuguDB: '例如 SYSTEM',
    TDengine: '可留空，例如 log',
    Elasticsearch: '可留空',
    MongoDB: '可留空，例如 admin',
    'MongoDB Native': '可留空，例如 admin',
    H2: h2Mode === 'memory' ? '例如 test' : '例如 ~/test'
  }
  return examples[dbType] || '请输入数据库名'
}

const databaseNamePlaceholder = computed(() => getDatabaseNamePlaceholder(form.dbType, form.h2Mode))
const schemaPlaceholder = computed(() => {
  // KWDB 是 CockroachDB 血统，默认 schema 同样是 public（预设里已带 schema: 'public'）
  if (POSTGRES_FAMILY.has(form.dbType) || form.dbType === 'Kingbase' || form.dbType === 'KingbaseES' || form.dbType === 'KWDB') return translateOr('connections.formSchemaPlaceholder', '默认 public')
  if (form.dbType === 'Trino' || form.dbType === 'Presto' || form.dbType === 'Starburst Enterprise') return '例如 default'
  return translateOr('connections.formSchemaGenericPlaceholder', '按数据库默认 Schema')
})
const portPlaceholder = computed(() => {
  const port = DB_PRESETS[form.dbType]?.port
  return port ? String(port) : translateOr('connections.formPortPlaceholder', '按数据库类型填写')
})
const filePathPlaceholder = computed(() => {
  if (form.dbType === 'DuckDB') return '例如 C:\\data\\demo.duckdb，或 :memory:'
  if (form.dbType === 'H2') return '例如 C:\\data\\demo'
  return '例如 C:\\data\\demo.db'
})

const connectionPreviewLabel = computed(() => isNativeNoSql.value ? '连接串预览' : 'JDBC URL')

function kafkaClientProperties() {
  if (form.dbType !== 'Kafka') return undefined
  const entries = form.driverProps
    .filter(item => item.key.trim())
    .map(item => [item.key.trim(), item.value] as const)
  return entries.length ? Object.fromEntries(entries) : undefined
}

function kafkaBootstrapEndpoint() {
  if (form.dbType !== 'Kafka') return { host: undefined as string | undefined, port: undefined as number | undefined }
  const first = (form.kafkaBootstrapServers || '').split(',').map(item => item.trim()).find(Boolean) || ''
  const bracketedIpv6 = first.match(/^\[([^\]]+)\](?::(\d+))?$/)
  if (bracketedIpv6) {
    return {
      host: bracketedIpv6[1] || undefined,
      port: bracketedIpv6[2] ? Number(bracketedIpv6[2]) : undefined
    }
  }

  const colonIndex = first.lastIndexOf(':')
  const hasSingleColon = colonIndex > -1 && first.indexOf(':') === colonIndex
  const portText = hasSingleColon ? first.slice(colonIndex + 1) : ''
  if (hasSingleColon && /^\d+$/.test(portText)) {
    return {
      host: first.slice(0, colonIndex) || undefined,
      port: Number(portText)
    }
  }

  return { host: first || undefined, port: undefined }
}

const BIGQUERY_UNSAFE_PROPERTY_KEYS = new Set([
  'oauthaccesstoken',
  'oauthrefreshtoken',
  'oauthclientsecret',
  'oauthpvtkey'
])

function connectionPropertyEntries(formLike: ConnectionForm): { key: string; value: string }[] {
  const merged = new Map<string, { key: string; value: string }>()
  const add = (key: string, value: string) => {
    const trimmedKey = key.trim()
    const normalizedKey = trimmedKey.toLowerCase()
    if (!trimmedKey || merged.has(normalizedKey)) return
    merged.set(normalizedKey, { key: trimmedKey, value })
  }
  for (const item of formLike.driverProps || []) add(item.key, item.value)
  for (const rawPair of (formLike.extraParams || '').split(/[&;]/)) {
    const pair = rawPair.trim()
    if (!pair) continue
    const separator = pair.indexOf('=')
    add(separator >= 0 ? pair.slice(0, separator) : pair, separator >= 0 ? pair.slice(separator + 1) : '')
  }
  return [...merged.values()]
}

function allExtraParams(formLike: ConnectionForm = form) {
  return connectionPropertyEntries(formLike).map(item => `${item.key}=${item.value}`).join('&')
}

function isRawBigQueryCredentialValue(value: string): boolean {
  return /^[{[]/.test(value.trim())
}

function findUnsafeBigQueryProperty(formLike: ConnectionForm): string | undefined {
  if (formLike.dbType !== 'BigQuery') return undefined
  if (isRawBigQueryCredentialValue(formLike.bigQueryServiceAccountKeyPath)) return 'OAuthPvtKeyPath'
  return connectionPropertyEntries(formLike).find(item => {
    const key = item.key.toLowerCase()
    return BIGQUERY_UNSAFE_PROPERTY_KEYS.has(key)
      || (key === 'oauthpvtkeypath' && isRawBigQueryCredentialValue(item.value))
  })?.key
}

function blockUnsafeBigQueryProperties(): boolean {
  const property = findUnsafeBigQueryProperty(form)
  if (!property) return false
  ElMessage.error(translateOrWith(
    'connections.bigQueryUnsafePropertyError',
    `BigQuery 高级属性 ${property} 包含令牌或原始私钥，不能保存或测试连接。请改用 ADC 或服务账号密钥文件路径。`,
    { property }
  ))
  return true
}

function buildBigQueryJdbcUrl(formLike: ConnectionForm): string {
  const serviceAccountKeyPath = formLike.bigQueryServiceAccountKeyPath.trim()
  const properties = [
    { key: 'ProjectId', value: formLike.databaseName.trim() || '<project_id>' },
    ...(formLike.bigQueryDataset.trim() ? [{ key: 'DefaultDataset', value: formLike.bigQueryDataset.trim() }] : []),
    { key: 'OAuthType', value: formLike.bigQueryAuthMode === 'service-account' ? '0' : '3' },
    ...(formLike.bigQueryAuthMode === 'service-account' && serviceAccountKeyPath && !isRawBigQueryCredentialValue(serviceAccountKeyPath)
      ? [{ key: 'OAuthPvtKeyPath', value: serviceAccountKeyPath }]
      : [])
  ]
  const reservedKeys = new Set(properties.map(item => item.key.toLowerCase()))
  const unknownProperties = connectionPropertyEntries(formLike).filter(item => {
    const key = item.key.toLowerCase()
    return !reservedKeys.has(key)
      && !BIGQUERY_UNSAFE_PROPERTY_KEYS.has(key)
      && !(key === 'oauthpvtkeypath' && isRawBigQueryCredentialValue(item.value))
  })
  return `jdbc:bigquery://https://www.googleapis.com/bigquery/v2:443;${[...properties, ...unknownProperties]
    .map(item => `${item.key}=${item.value}`)
    .join(';')}`
}

function appendQuery(url: string, params: string) {
  const queryIndex = url.indexOf('?')
  const base = queryIndex >= 0 ? url.slice(0, queryIndex) : url
  const defaults = queryIndex >= 0 ? url.slice(queryIndex + 1) : ''
  const merged = new Map<string, string>()
  for (const query of [defaults, params]) {
    for (const rawPair of query.replace(/^[?&]+/, '').split('&')) {
      const pair = rawPair.trim()
      if (!pair) continue
      const separator = pair.indexOf('=')
      const key = (separator >= 0 ? pair.slice(0, separator) : pair).trim().toLowerCase()
      if (key) merged.set(key, pair)
    }
  }
  const query = [...merged.values()].join('&')
  return query ? `${base}?${query}` : base
}

function appendSemicolonParams(url: string, params: string) {
  if (!params) return url
  return `${url};${params.replace(/[&]/g, ';')}`
}

function mysqlDefaultParams(formLike: ConnectionForm) {
  const params = [
    `useSSL=${formLike.ssl}`,
    'serverTimezone=UTC',
    'allowPublicKeyRetrieval=true'
  ]
  if (formLike.ssl && formLike.sslSkipVerify) params.push('verifyServerCertificate=false')
  return params.join('&')
}

function buildJdbcUrl(formLike: ConnectionForm): string {
  const params = allExtraParams(formLike)
  const db = formLike.databaseName.trim()
  const path = db ? `/${db}` : ''
  if (MYSQL_COMPATIBLE_TYPES.has(formLike.dbType)) {
    return appendQuery(`jdbc:mysql://${formLike.host}:${formLike.port}${path}?${mysqlDefaultParams(formLike)}`, params)
  }
  if (SQLSERVER_COMPATIBLE_TYPES.has(formLike.dbType) && formLike.dbType !== 'SQL Server') {
    const base = `jdbc:sqlserver://${formLike.host}:${formLike.port}${db ? `;databaseName=${db}` : ''};encrypt=${formLike.ssl}`
    return appendSemicolonParams(base, params)
  }
  switch (formLike.dbType) {
    case 'MySQL':
      return appendQuery(`jdbc:mysql://${formLike.host}:${formLike.port}${path}?${mysqlDefaultParams(formLike)}`, params)
    case 'MariaDB':
      return appendQuery(`jdbc:mariadb://${formLike.host}:${formLike.port}${path}`, params)
    case 'PostgreSQL':
    case 'Greenplum':
    case 'GaussDB':
    case 'openGauss':
    case 'SUNDB':
    case 'CockroachDB':
    case 'Apache Cloudberry':
    case 'YugabyteDB':
    case 'AlloyDB':
    case 'HighGo':
    case 'Vastbase':
    case 'TimescaleDB':
    case 'EDB Postgres Advanced Server':
    case 'Neon':
    case 'Supabase':
    case 'RisingWave':
    case 'Materialize':
    case 'CrateDB':
    case 'Amazon Aurora PostgreSQL':
      return appendQuery(`jdbc:postgresql://${formLike.host}:${formLike.port}/${db || getDatabaseNamePlaceholder(formLike.dbType, formLike.h2Mode)}?ssl=${formLike.ssl}${formLike.ssl && formLike.sslSkipVerify ? '&sslfactory=org.postgresql.ssl.NonValidatingFactory' : ''}`, params)
    case 'QuestDB':
      return appendQuery(`jdbc:postgresql://${formLike.host}:${formLike.port}/${db || 'qdb'}`, params)
    case 'Oracle': {
      const service = formLike.serviceName.trim() || '<service_name>'
      const sid = formLike.sid.trim()
      if (sid) return `jdbc:oracle:${formLike.oracleDriver}:@${formLike.host}:${formLike.port}:${sid}`
      return `jdbc:oracle:${formLike.oracleDriver}:@//${formLike.host}:${formLike.port}/${service}`
    }
    case 'SQL Server': {
      const instance = formLike.instanceName.trim() ? `\\\\${formLike.instanceName.trim()}` : ''
      const base = `jdbc:sqlserver://${formLike.host}${instance}:${formLike.port}${db ? `;databaseName=${db}` : ''};encrypt=${formLike.ssl}`
      return appendSemicolonParams(base, params)
    }
    case 'DM':
      return appendQuery(`jdbc:dm://${formLike.host}:${formLike.port}${path}?useSSL=${formLike.ssl}`, params)
    case 'GBase8s':
      return buildGBase8sJdbcUrl(formLike.host, formLike.port, db || '<database>', params)
    case 'ClickHouse':
      return appendQuery(`jdbc:clickhouse://${formLike.host}:${formLike.port}/${db || 'default'}?protocol=${formLike.clickhouseProtocol}&ssl=${formLike.ssl}`, params)
    case 'DuckDB':
      return `jdbc:duckdb:${formLike.filePath || '<duckdb_file>'}`
    case 'Redis':
      if (formLike.redisMode === 'cluster') return `redis-cluster://${formLike.redisClusterNodes || `${formLike.host}:${formLike.port}`}?db=${formLike.redisDatabase}`
      if (formLike.redisMode === 'sentinel') return `redis-sentinel://${formLike.redisSentinelMaster || 'mymaster'}@${formLike.redisSentinelNodes || `${formLike.host}:${formLike.port}`}?db=${formLike.redisDatabase}`
      return `redis://${formLike.host}:${formLike.port}/${formLike.redisDatabase}`
    case 'Kafka':
      return `kafka://${formLike.kafkaBootstrapServers || 'localhost:9092'}`
    case 'Elasticsearch':
      return `jdbc:es://${formLike.host}:${formLike.port}`
    case 'Manticore Search':
      return appendQuery(`jdbc:mysql://${formLike.host}:${formLike.port}${path}?characterEncoding=utf8&maxAllowedPacket=512000&serverTimezone=UTC`, params)
    case 'Kingbase':
    case 'KingbaseES':
      return appendQuery(`jdbc:kingbase8://${formLike.host}:${formLike.port}/${db || '<database>'}`, params)
    case 'GBase8a':
      return appendQuery(`jdbc:gbase://${formLike.host}:${formLike.port}${path}`, params)
    case 'BigQuery':
      return buildBigQueryJdbcUrl(formLike)
    case 'Redshift':
      return appendQuery(`jdbc:redshift://${formLike.host}:${formLike.port}/${db || 'dev'}`, params)
    case 'Presto':
      return appendQuery(`jdbc:presto://${formLike.host}:${formLike.port}/${db || '<catalog>'}${formLike.schema ? `/${formLike.schema}` : ''}`, params)
    case 'Trino':
      return appendQuery(`jdbc:trino://${formLike.host}:${formLike.port}/${db || '<catalog>'}${formLike.schema ? `/${formLike.schema}` : ''}`, params)
    case 'KWDB':
      return appendQuery(`jdbc:kaiwudb://${formLike.host}:${formLike.port}/${db || 'defaultdb'}`, params)
    case 'Snowflake':
      return appendQuery(`jdbc:snowflake://${formLike.host}:${formLike.port}${path}`, params)
    case 'Databend':
      return appendQuery(`jdbc:databend://${formLike.host}:${formLike.port}${path}`, params)
    case 'Databricks':
      return appendSemicolonParams(`jdbc:databricks://${formLike.host}:${formLike.port};httpPath=${formLike.databricksHttpPath.trim() || '/sql/1.0/warehouses/<warehouse_id>'}`, params)
    case 'YashanDB':
      return appendQuery(`jdbc:yasdb://${formLike.host}:${formLike.port}${path}`, params)
    case 'InterSystems IRIS':
      return appendQuery(`jdbc:IRIS://${formLike.host}:${formLike.port}${path}`, params)
    case 'Firebird':
      return appendQuery(`jdbc:firebirdsql://${formLike.host}:${formLike.port}${path}`, params)
    case 'Sybase ASE':
      return appendQuery(`jdbc:jtds:sybase://${formLike.host}:${formLike.port}${path}`, params)
    case 'SAP HANA':
      return appendQuery(`jdbc:sap://${formLike.host}:${formLike.port}/${db ? `?databaseName=${db}` : ''}`, params)
    case 'Vertica':
      return appendQuery(`jdbc:vertica://${formLike.host}:${formLike.port}${path}`, params)
    case 'Teradata':
      return appendSemicolonParams(`jdbc:teradata://${formLike.host}/DATABASE=${db || '<database>'},DBS_PORT=${formLike.port}`, params)
    case 'Exasol':
      return appendSemicolonParams(`jdbc:exa:${formLike.host}:${formLike.port};schema=${db || '<schema>'}`, params)
    case 'DB2':
      return `jdbc:db2://${formLike.host}:${formLike.port}/${db || '<database>'}`
    case 'Informix':
      return `jdbc:informix-sqli://${formLike.host}:${formLike.port}/${db || '<database>'}:INFORMIXSERVER=${params || 'myserver'}`
    case 'Apache Kylin':
      return `jdbc:kylin://${formLike.host}:${formLike.port}/${db || '<project>'}`
    case 'xuguDB':
      return `jdbc:xugu://${formLike.host}:${formLike.port}/${db || '<database>'}`
    case 'TDengine':
      return `jdbc:TAOS-RS://${formLike.host}:${formLike.port}${path}`
    case 'Apache IoTDB':
      return appendQuery(`jdbc:iotdb://${formLike.host}:${formLike.port}/`, params)
    case 'Cassandra':
    case 'ScyllaDB':
      return appendQuery(`jdbc:cassandra://${formLike.host}:${formLike.port}${path}`, params)
    case 'Amazon Athena':
      return appendSemicolonParams(
        `jdbc:athena://Region=${formLike.athenaRegion.trim() || 'us-east-1'};WorkGroup=${formLike.athenaWorkGroup.trim() || 'primary'};Catalog=${formLike.athenaCatalog.trim() || 'AwsDataCatalog'}${db ? `;Database=${db}` : ''}${formLike.athenaOutputLocation.trim() ? `;S3OutputLocation=${formLike.athenaOutputLocation.trim()}` : ''}`,
        params
      )
    case 'H2':
      if (formLike.h2Mode === 'file') return `jdbc:h2:file:${formLike.filePath || '<h2_file>'}`
      if (formLike.h2Mode === 'memory') return `jdbc:h2:mem:${db || 'test'}`
      return `jdbc:h2:tcp://${formLike.host}:${formLike.port}/${db || '~/test'}`
    case 'Hive':
    case 'Apache Kyuubi':
      return appendQuery(`jdbc:hive2://${formLike.host}:${formLike.port}/${db || 'default'}`, params)
    case 'Apache Spark':
      return appendQuery(`jdbc:hive2://${formLike.host}:${formLike.port}/${db || 'default'}${formLike.ssl ? ';ssl=true' : ''}`, params)
    case 'Starburst Enterprise':
      return appendQuery(`jdbc:trino://${formLike.host}:${formLike.port}/${db || '<catalog>'}${formLike.schema ? `/${formLike.schema}` : ''}`, params)
    case 'ByConity':
      return appendQuery(`jdbc:clickhouse://${formLike.host}:${formLike.port}/${db || 'default'}?protocol=${formLike.clickhouseProtocol}&ssl=${formLike.ssl}`, params)
    case 'Oracle Autonomous Database':
      return appendQuery(`jdbc:oracle:thin:@//${formLike.host}:${formLike.port}/${formLike.serviceName.trim() || '<service_name>'}`, params)
    case 'OceanBase Oracle': {
      const service = formLike.serviceName.trim()
      const sid = formLike.sid.trim()
      if (service) return `jdbc:oracle:${formLike.oracleDriver}:@//${formLike.host}:${formLike.port}/${service}`
      return `jdbc:oracle:${formLike.oracleDriver}:@${formLike.host}:${formLike.port}:${sid || '<sid>'}`
    }
    case 'MongoDB':
    case 'MongoDB Native':
      return `mongodb://${formLike.host}:${formLike.port}/${db || ''}?authSource=${formLike.authDatabase || 'admin'}`
    case 'Neo4j':
      return appendQuery(`jdbc:neo4j://${formLike.host}:${formLike.port}/${db || 'neo4j'}`, params)
    case 'OrientDB':
      return appendQuery(`jdbc:orient:remote:${formLike.host}:${formLike.port}/${db || 'demodb'}`, params)
    case 'Microsoft Access':
      return `jdbc:ucanaccess://${formLike.filePath || '<access_file>'}`
    case 'SQLite':
      return `jdbc:sqlite:${formLike.filePath || '<sqlite_file>'}`
    case 'RabbitMQ':
      return `amqp${formLike.ssl ? 's' : ''}://${formLike.nativeEndpoint || `${formLike.host}:${formLike.port}`}${formLike.databaseName || '/'}`
    case 'Apache RocketMQ':
      return `rocketmq://${formLike.nativeEndpoint || `${formLike.host}:${formLike.port}`}`
    case 'Apache Pulsar':
      return formLike.nativeEndpoint || `http://${formLike.host}:${formLike.port}`
    case 'Apache ZooKeeper':
      return `zookeeper://${formLike.nativeEndpoint || `${formLike.host}:${formLike.port}`}`
    case 'Qdrant':
    case 'Weaviate':
    case 'ChromaDB':
      return `http${formLike.ssl ? 's' : ''}://${formLike.host}:${formLike.port}`
    case 'Milvus':
      return `milvus://${formLike.host}:${formLike.port}`
    default:
      return ''
  }
}

const jdbcUrlPreview = computed(() => buildJdbcUrl(form))

function applyDbPreset(dbType: DbType) {
  const preset = DB_PRESETS[dbType]
  form.dbType = dbType
  form.port = preset?.port ?? 0
  form.username = preset?.username ?? ''
  form.password = ''
  form.databaseName = preset?.databaseName || ''
  form.schema = preset?.schema || ''
  if (!supportsSsl.value) {
    form.ssl = false
    form.sslSkipVerify = false
  }
  if (dbType === 'Oracle' || dbType === 'OceanBase Oracle' || dbType === 'Oracle Autonomous Database') {
    form.serviceName = ''
    form.sid = ''
  }
  if (isMongoDbType(dbType)) {
    form.authDatabase = 'admin'
  }
  if (dbType === 'Redis') {
    form.redisMode = 'standalone'
    form.redisDatabase = 0
  }
  if (dbType === 'Kafka') {
    form.kafkaBootstrapServers = form.kafkaBootstrapServers || 'localhost:9092'
    form.kafkaSecurityProtocol = form.kafkaSecurityProtocol || 'PLAINTEXT'
    form.kafkaSaslMechanism = form.kafkaSaslMechanism || 'PLAIN'
  }
  // Native endpoint/auth belongs to the selected product; never carry it across types.
  form.nativeEndpoint = ''
  form.nativeAuthMode = 'NONE'
  if (!supportsSsh.value) {
    form.sshEnabled = 0
    form.sshProfileId = null
    form.sshHost = ''
    form.sshUsername = ''
    form.sshPassword = ''
    form.sshPrivateKey = ''
    form.sshPassphrase = ''
  }
  if (dbType === 'RabbitMQ') {
    form.databaseName = form.databaseName || '/'
  }
  if (dbType === 'Apache Pulsar') {
    form.nativeEndpoint = `http://${form.host || 'localhost'}:${form.port || 8080}`
  }
  if (dbType === 'Apache ZooKeeper') {
    form.nativeEndpoint = `${form.host || 'localhost'}:${form.port || 2181}`
  }
  if (dbType === 'H2') {
    form.h2Mode = 'server'
  }
  if (FILE_DB_TYPES.has(dbType)) {
    form.host = ''
    form.username = ''
    form.password = ''
    form.filePath = ''
  } else if (!form.host) {
    form.host = 'localhost'
  }
  if (dbType === 'RabbitMQ') {
    form.nativeEndpoint = form.nativeEndpoint || `${form.host}:${form.port || 5672}`
  }
  if (dbType === 'Apache RocketMQ') {
    form.nativeEndpoint = form.nativeEndpoint || `${form.host}:${form.port || 9876}`
  }
  if (form.dbType === 'BigQuery') {
    form.host = ''
    form.username = ''
    form.password = ''
    form.bigQueryAuthMode = 'adc'
    form.bigQueryServiceAccountKeyPath = ''
  }
  if (dbType === 'Databricks') {
    form.host = !form.host || form.host === 'localhost' ? 'dbc.example.cloud.databricks.com' : form.host
    form.databricksHttpPath = '/sql/1.0/warehouses/<warehouse_id>'
  } else {
    form.databricksHttpPath = ''
  }
  if ((dbType === 'Kafka' && !form.kafkaSecurityProtocol.startsWith('SASL')) || (dbType === 'Apache Pulsar' && form.nativeAuthMode === 'NONE') || !showUsernameField.value) {
    form.username = ''
  }
  if (!showPasswordField.value) form.password = ''
  // Native/JDBC 参数不跨类型残留；凭据始终只保留在表单 password 链路。
  if (dbType !== 'Apache Pulsar' && dbType !== 'Kafka') {
    form.kafkaSecurityProtocol = 'PLAINTEXT'
    form.kafkaSaslMechanism = 'PLAIN'
  }
  // 代理只对已声明的 JDBC driver family 生效。
  if (form.httpProxyEnabled === 1) {
    const newSupport = MYSQL_FAMILY_DBS.includes(dbType)
      ? { types: ['SOCKS4', 'SOCKS5'] }
      : dbType === 'ClickHouse'
        ? { types: ['HTTP', 'SOCKS4', 'SOCKS5'] }
        : { types: [] }
    if (newSupport.types.length === 0) {
      // 切到不支持代理的类型，关闭代理
      form.httpProxyEnabled = 0
    } else if (!newSupport.types.includes(form.httpProxyType)) {
      // 当前代理类型不支持，切换到第一个支持的类型
      form.httpProxyType = newSupport.types[0] as 'HTTP' | 'SOCKS4' | 'SOCKS5'
    }
  }
  // 选定数据库类型后立即前置检查驱动安装状态，缺失时在表单内给出安装引导
  void updateDriverWarning()
}

// ===== 驱动安装状态前置检查 =====
const missingDriver = ref<DriverInfo | null>(null)

async function updateDriverWarning() {
  const dbType = form.dbType
  try {
    const missing = await findMissingDriverForDbType(dbType)
    // 异步返回时用户可能已切换类型，避免错位提示
    missingDriver.value = form.dbType === dbType ? missing : null
  } catch {
    missingDriver.value = null
  }
}

function goInstallDriver(driver?: DriverInfo | null) {
  const target = driver ?? missingDriver.value
  dialogVisible.value = false
  router.push(target ? { path: '/driver-center', query: { select: target.id } } : '/driver-center')
}

/**
 * 驱动缺失统一拦截：弹出确认框并提供「去驱动中心安装」入口。
 * 返回 true 表示已拦截（调用方不应再发起连接测试）。
 */
async function blockIfDriverMissing(dbType: DbType): Promise<boolean> {
  let missing: DriverInfo | null = null
  try {
    missing = await findMissingDriverForDbType(dbType)
  } catch {
    return false
  }
  if (!missing) return false
  if (form.dbType === dbType) missingDriver.value = missing
  try {
    await ElMessageBox.confirm(
      translateOrWith('connections.driverMissingConfirm', `尚未安装 ${dbType} 驱动，无法进行连接测试。是否前往驱动中心安装？`, { dbType }),
      translateOr('connections.driverMissingConfirmTitle', '驱动未安装'),
      {
        type: 'warning',
        confirmButtonText: translateOr('connections.driverMissingGoInstall', '去驱动中心安装'),
        cancelButtonText: '取消'
      }
    )
    goInstallDriver(missing)
  } catch { /* 用户取消 */ }
  return true
}

function applyAiConnectionDefaults() {
  const dbType = normalizeDbType(form.dbType)
  applyDbPreset(dbType)
  form.connectTimeout = form.connectTimeout || 30
  form.authMethod = form.authMethod || 'native'
  form.autoCommit = true

  if (isPostgresFamily.value && !form.schema) form.schema = 'public'
  if ((dbType === 'MongoDB' || isMongoDbType(dbType)) && !form.authDatabase) form.authDatabase = 'admin'
  if (dbType === 'Kafka' && !form.kafkaBootstrapServers) form.kafkaBootstrapServers = 'localhost:9092'
  if (dbType === 'ClickHouse') form.clickhouseProtocol = form.clickhouseProtocol || 'http'
  if (FILE_DB_TYPES.has(dbType) && !form.filePath) {
    form.filePath = dbType === 'DuckDB' ? 'C:\\data\\demo.duckdb' : 'C:\\data\\demo.db'
  }
  if (!form.name) {
    const target = FILE_DB_TYPES.has(dbType) ? form.filePath : form.host || 'localhost'
    form.name = `${dbType}-${target}`
  }
  ElMessage.success('AI 已按数据库类型填充推荐默认参数')
}

function buildCurrentDiagnosisContext(failureMessage?: string): AiConnectionDiagnosisContext {
  const kafkaEndpoint = kafkaBootstrapEndpoint()
  return {
    name: form.name || form.host || '当前连接',
    dbType: form.dbType,
    host: form.dbType === 'Kafka' ? kafkaEndpoint.host : (requiresHost.value ? form.host : undefined),
    port: form.dbType === 'Kafka' ? kafkaEndpoint.port : (requiresHost.value ? Number(form.port || 0) : undefined),
    databaseName: isFileDbType.value ? undefined : form.databaseName,
    username: showUsernameField.value ? form.username : undefined,
    filePath: isFileDbType.value ? form.filePath : undefined,
    schema: showSchemaField.value ? form.schema : undefined,
    authMethod: form.authMethod,
    ssl: supportsSsl.value && form.ssl,
    sslSkipVerify: supportsSsl.value && form.sslSkipVerify,
    sshEnabled: supportsSsh.value && form.sshEnabled === 1,
    sshHost: supportsSsh.value && form.sshEnabled === 1 && sshConfigMode.value !== 'profile' ? form.sshHost : undefined,
    sshPort: supportsSsh.value && form.sshEnabled === 1 && sshConfigMode.value !== 'profile' ? form.sshPort : undefined,
    sshProfileId: supportsSsh.value && form.sshEnabled === 1 && sshConfigMode.value === 'profile' ? (form.sshProfileId ?? undefined) : undefined,
    cloudProvider: form.cloudProvider || undefined,
    jdbcUrl: jdbcUrlPreview.value,
    failureMessage
  }
}

function buildRowDiagnosisContext(row: Row, failureMessage?: string): AiConnectionDiagnosisContext {
  const props = parseProperties(row.properties)
  const normalizedType = normalizeDbType(row.dbType)
  const h2Mode = props.h2Mode || (normalizedType === 'H2' && row.databaseName?.startsWith('mem:') ? 'memory' : 'server')
  const rowIsFileDb = FILE_DB_TYPES.has(normalizedType) || (normalizedType === 'H2' && h2Mode === 'file')
  const rowSupportsSsh = !rowIsFileDb
    && !NO_SQL_TYPES.has(normalizedType)
    && normalizedType !== 'BigQuery'
    && normalizedType !== 'Amazon Athena'
  const rowSupportsSsl = !rowIsFileDb
    && !(normalizedType === 'H2' && h2Mode === 'memory')
    && normalizedType !== 'Apache ZooKeeper'
    && normalizedType !== 'Apache Pulsar'
    && normalizedType !== 'Kafka'
    && normalizedType !== 'Redis'
    && !isMongoDbType(normalizedType)
  return {
    name: row.name,
    dbType: row.dbType,
    host: row.host,
    port: row.port,
    databaseName: row.databaseName,
    username: row.username,
    schema: props.schema,
    authMethod: props.authMethod,
    ssl: rowSupportsSsl && !!props.ssl,
    sslSkipVerify: rowSupportsSsl && !!props.sslSkipVerify,
    sshEnabled: rowSupportsSsh && row.sshEnabled === 1,
    sshHost: rowSupportsSsh && row.sshEnabled === 1 && !row.sshProfileId ? row.sshHost : undefined,
    sshPort: rowSupportsSsh && row.sshEnabled === 1 && !row.sshProfileId ? row.sshPort : undefined,
    sshProfileId: rowSupportsSsh && row.sshEnabled === 1 ? row.sshProfileId : undefined,
    cloudProvider: props.cloudProvider,
    failureMessage
  }
}

function buildConnectionDiagnosticPrompt(ctx: AiConnectionDiagnosisContext) {
  return [
    '你是数据库连接故障诊断助手。请基于以下脱敏连接信息分析测试失败原因。',
    '输出要求：',
    '1. 按概率列出 3-5 个可能原因。',
    '2. 每个原因给出具体检查命令或配置项。',
    '3. 覆盖网络、端口、防火墙、认证、数据库名/schema、SSL、SSH 隧道、云服务白名单等方向。',
    '4. 不要要求用户提供密码、私钥或访问令牌。',
    '',
    '连接信息（已脱敏）：',
    JSON.stringify(ctx, null, 2)
  ].join('\n')
}

async function runAiConnectionDiagnosis() {
  const ctx = aiConnectionDiagnosisContext.value
  if (!ctx || aiConnectionDiagnosisLoading.value) return
  aiConnectionDiagnosisLoading.value = true
  aiConnectionDiagnosisText.value = ''
  try {
    const res = await explainSql(buildConnectionDiagnosticPrompt(ctx))
    aiConnectionDiagnosisText.value = String((res as any)?.data ?? res ?? '')
  } catch (e: any) {
    aiConnectionDiagnosisText.value = e?.message || 'AI 诊断失败'
  } finally {
    aiConnectionDiagnosisLoading.value = false
  }
}

const renderedAiConnectionDiagnosis = computed(() => {
  if (!aiConnectionDiagnosisText.value) return ''
  return renderSafeMarkdown(aiConnectionDiagnosisText.value)
})

function diagnoseConnectionFailure(ctx: AiConnectionDiagnosisContext) {
  aiConnectionDiagnosisContext.value = ctx
  aiConnectionDiagnosisText.value = ''
  aiConnectionDiagnosisVisible.value = true
  runAiConnectionDiagnosis()
}

function toggleDbGroup(key: DatabasePrimaryCategory) {
  collapsedDbGroups[key] = !collapsedDbGroups[key]
}

function isDbGroupOpen(key: DatabasePrimaryCategory) {
  if (dbTypeSearch.value || dbFacetFilter.value) return true
  return !collapsedDbGroups[key]
}

function onChooseDbType(option: DbTypeOption, groupKey: DatabasePrimaryCategory) {
  applyDbPreset(option.displayName)
  syncDbGroupCollapsed(groupKey)
}

function syncDbGroupCollapsed(activeGroupKey: DatabasePrimaryCategory) {
  for (const category of DATABASE_PRIMARY_CATEGORY_ORDER) {
    collapsedDbGroups[category] = category !== activeGroupKey
  }
}

function parseProperties(propsJson?: string): Record<string, any> {
  if (!propsJson) return {}
  try { return JSON.parse(propsJson) } catch { return {} }
}

function parseExtraParamsToDriverProps(extraParams: string): { key: string; value: string }[] {
  if (!extraParams) return []
  const result: { key: string; value: string }[] = []
  const pairs = extraParams.split(/[&;]/)
  for (const p of pairs) {
    const idx = p.indexOf('=')
    if (idx > 0) {
      result.push({ key: p.slice(0, idx), value: p.slice(idx + 1) })
    }
  }
  return result
}


function buildConnectionProperties() {
  const extraParams = allExtraParams()
  return {
    ssl: supportsSsl.value && form.ssl,
    sslSkipVerify: supportsSsl.value && form.sslSkipVerify,
    serviceName: (form.dbType === 'Oracle' || form.dbType === 'OceanBase Oracle' || form.dbType === 'Oracle Autonomous Database') ? form.serviceName || undefined : undefined,
    sid: (form.dbType === 'Oracle' || form.dbType === 'OceanBase Oracle') ? form.sid || undefined : undefined,
    oracleDriver: (form.dbType === 'Oracle' || form.dbType === 'OceanBase Oracle' || form.dbType === 'Oracle Autonomous Database') ? form.oracleDriver : undefined,
    instanceName: form.dbType === 'SQL Server' ? form.instanceName || undefined : undefined,
    authDatabase: (form.dbType === 'MongoDB' || isMongoDbType(form.dbType)) ? form.authDatabase || 'admin' : undefined,
    allowWrite: isMongoDbType(form.dbType) ? form.allowWrite || undefined : undefined,
    tlsEnabled: form.dbType === 'RabbitMQ' ? form.ssl : undefined,
    tlsSkipVerify: form.dbType === 'RabbitMQ' ? form.sslSkipVerify : undefined,
    tls: form.dbType === 'Apache RocketMQ' ? form.ssl : undefined,
    requestedHeartbeat: form.dbType === 'RabbitMQ' ? Math.max(0, Math.round(form.rabbitMqRequestedHeartbeat)) : undefined,
    handshakeTimeoutMs: form.dbType === 'RabbitMQ' ? Math.max(100, Math.round(form.rabbitMqHandshakeTimeout)) : undefined,
    automaticRecovery: form.dbType === 'RabbitMQ' ? form.rabbitMqAutomaticRecovery : undefined,
    topologyRecovery: form.dbType === 'RabbitMQ' ? form.rabbitMqTopologyRecovery && form.rabbitMqAutomaticRecovery : undefined,
    networkRecoveryIntervalMs: form.dbType === 'RabbitMQ' ? Math.max(100, Math.round(form.rabbitMqNetworkRecoveryInterval)) : undefined,
    tlsProtocol: form.dbType === 'RabbitMQ' ? form.rabbitMqTlsProtocol.trim() || 'TLS' : undefined,
    retryBaseSleepMs: form.dbType === 'Apache ZooKeeper' ? Math.max(1, Math.round(form.zooKeeperRetryBaseSleep)) : undefined,
    retryCount: form.dbType === 'Apache ZooKeeper' ? Math.max(0, Math.round(form.zooKeeperRetryCount)) : undefined,
    requestTimeoutMs: NATIVE_ENDPOINT_TYPES.has(form.dbType)
      ? Math.min(120000, Math.max(1000, Math.round(form.connectTimeout * 1000)))
      : undefined,
    sessionTimeoutMs: form.dbType === 'Apache ZooKeeper'
      ? Math.max(1000, Math.round(form.connectTimeout * 1000))
      : undefined,
    connectionTimeoutMs: form.dbType === 'RabbitMQ' || form.dbType === 'Apache ZooKeeper'
      ? Math.max(1000, Math.round(form.connectTimeout * 1000))
      : undefined,
    schema: showSchemaField.value || form.dbType === 'Presto' ? form.schema || undefined : undefined,
    clickhouseProtocol: form.dbType === 'ClickHouse' || form.dbType === 'ByConity' ? form.clickhouseProtocol : undefined,
    databricksHttpPath: form.dbType === 'Databricks' ? form.databricksHttpPath.trim() || undefined : undefined,
    h2Mode: form.dbType === 'H2' ? form.h2Mode : undefined,
    addresses: form.dbType === 'RabbitMQ' ? form.nativeEndpoint || undefined : undefined,
    nameServers: form.dbType === 'Apache RocketMQ' ? form.nativeEndpoint || undefined : undefined,
    adminUrl: form.dbType === 'Apache Pulsar' ? form.nativeEndpoint || undefined : undefined,
    authMode: form.dbType === 'Apache Pulsar' ? form.nativeAuthMode : undefined,
    connectString: form.dbType === 'Apache ZooKeeper' ? form.nativeEndpoint || undefined : undefined,
    redisMode: form.dbType === 'Redis' ? form.redisMode : undefined,
    defaultDb: form.dbType === 'Redis' ? form.redisDatabase : undefined,
    sentinelMaster: form.dbType === 'Redis' && form.redisMode === 'sentinel' ? form.redisSentinelMaster || 'mymaster' : undefined,
    sentinelNodes: form.dbType === 'Redis' && form.redisMode === 'sentinel' ? form.redisSentinelNodes || undefined : undefined,
    clusterNodes: form.dbType === 'Redis' && form.redisMode === 'cluster' ? form.redisClusterNodes || undefined : undefined,
    bootstrapServers: form.dbType === 'Kafka' ? form.kafkaBootstrapServers || undefined : undefined,
    securityProtocol: form.dbType === 'Kafka' ? form.kafkaSecurityProtocol || 'PLAINTEXT' : undefined,
    saslMechanism: form.dbType === 'Kafka' && form.kafkaSecurityProtocol.startsWith('SASL') ? form.kafkaSaslMechanism || 'PLAIN' : undefined,
    clientProperties: kafkaClientProperties(),
    bigQueryDataset: form.dbType === 'BigQuery' ? form.bigQueryDataset || undefined : undefined,
    bigQueryAuthMode: form.dbType === 'BigQuery' ? form.bigQueryAuthMode : undefined,
    bigQueryServiceAccountKeyPath: form.dbType === 'BigQuery' && form.bigQueryAuthMode === 'service-account'
      ? form.bigQueryServiceAccountKeyPath || undefined
      : undefined,
    athenaRegion: form.dbType === 'Amazon Athena' ? form.athenaRegion.trim() || 'us-east-1' : undefined,
    athenaWorkGroup: form.dbType === 'Amazon Athena' ? form.athenaWorkGroup.trim() || 'primary' : undefined,
    athenaCatalog: form.dbType === 'Amazon Athena' ? form.athenaCatalog.trim() || 'AwsDataCatalog' : undefined,
    athenaOutputLocation: form.dbType === 'Amazon Athena' ? form.athenaOutputLocation.trim() || undefined : undefined,
    extraParams: extraParams || undefined,
    cloudProvider: form.cloudProvider || undefined,
    awsRegion: form.cloudProvider?.startsWith('aws-') ? form.awsRegion : undefined,
    description: form.description || undefined,
    color: form.color || undefined,
    readOnly: form.readOnly || undefined,
    autoCommit: isNativeNoSql.value ? undefined : form.autoCommit,
    connectTimeout: form.connectTimeout,
    authMethod: form.authMethod,
    driverProps: form.driverProps.length ? form.driverProps.filter(p => p.key.trim()) : undefined,
  }
}

function shouldSendPreviewUrl() {
  if (form.dbType === 'Databricks') return true
  if (form.sshEnabled === 1) return false
  if (isNativeNoSql.value) return false
  if (form.dbType === 'BigQuery') return true
  if (form.dbType === 'Amazon Athena') return true
  if (form.dbType === 'H2' && (form.h2Mode === 'file' || form.h2Mode === 'memory')) return true
  return !!allExtraParams()
}

function buildDataSourcePayload(includeSecrets = true) {
  const dbType = form.dbType
  const canonicalDbType = isMongoDbType(dbType) ? 'MONGODB_NATIVE' : dbType
  const kafkaEndpoint = kafkaBootstrapEndpoint()
  // profile 模式只传 sshProfileId，inline SSH 字段不再发送；inline 模式行为与现状一致
  const useSsh = supportsSsh.value && form.sshEnabled === 1
  const useSshProfile = useSsh && sshConfigMode.value === 'profile'
  const databaseName =
    isFileDbType.value
      ? form.filePath.trim()
      : form.databaseName.trim()
  const nativeEndpointHost = ['RabbitMQ', 'Apache RocketMQ', 'Apache ZooKeeper'].includes(dbType)
    ? form.nativeEndpoint.split(/[,;]/).map(item => item.trim()).find(Boolean)?.replace(/^\[([^\]]+)](?::\d+)?$/, '$1').replace(/:\d+$/, '')
    : undefined
  const payload: any = {
    name: form.name || form.host || '当前连接',
    dbType: canonicalDbType,
    host: dbType === 'Kafka' ? kafkaEndpoint.host : (requiresHost.value ? form.host : nativeEndpointHost),
    port: dbType === 'Kafka' ? kafkaEndpoint.port : (requiresHost.value ? Number(form.port || 0) : Number(form.port || 0) || undefined),
    databaseName,
    environment: environment.value,
    username: showUsernameField.value ? (form.username || undefined) : undefined,
    password: showPasswordField.value && includeSecrets ? (form.password || undefined) : undefined,
    sshEnabled: useSsh ? 1 : 0,
    sshProfileId: useSshProfile ? (form.sshProfileId ?? null) : null,
    sshHost: useSsh && !useSshProfile ? form.sshHost : undefined,
    sshPort: useSsh && !useSshProfile ? form.sshPort : undefined,
    sshUsername: useSsh && !useSshProfile ? form.sshUsername : undefined,
    sshPassword: useSsh && !useSshProfile && form.sshAuthType === 'password' && includeSecrets ? form.sshPassword : undefined,
    sshPrivateKey: useSsh && !useSshProfile && form.sshAuthType === 'key' && includeSecrets ? form.sshPrivateKey : undefined,
    sshPassphrase: useSsh && !useSshProfile && form.sshAuthType === 'key' && includeSecrets ? form.sshPassphrase : undefined,
    httpProxyEnabled: proxySupport.value.supported ? form.httpProxyEnabled : 0,
    httpProxyHost: proxySupport.value.supported && form.httpProxyEnabled === 1 ? form.httpProxyHost : undefined,
    httpProxyPort: proxySupport.value.supported && form.httpProxyEnabled === 1 ? form.httpProxyPort : undefined,
    httpProxyUsername: proxySupport.value.supported && form.httpProxyEnabled === 1 && includeSecrets ? form.httpProxyUsername : undefined,
    httpProxyPassword: proxySupport.value.supported && form.httpProxyEnabled === 1 && includeSecrets ? form.httpProxyPassword : undefined,
    httpProxyType: proxySupport.value.supported && form.httpProxyEnabled === 1 ? form.httpProxyType : undefined,
    properties: JSON.stringify(buildConnectionProperties()),
  }
  if (shouldSendPreviewUrl()) {
    payload.url = jdbcUrlPreview.value
  }
  return payload
}

async function testConnectionPayload(payload: any) {
  if (payload.dbType === 'Redis') return redisTestConnection(payload)
  if (isMongoDbType(payload.dbType)) return mongoTestConnection(payload)
  if (payload.dbType === 'Kafka') return kafkaTestConnection(payload)
  if (payload.dbType === 'RabbitMQ') return rabbitMqTestConnection(payload)
  if (payload.dbType === 'Apache RocketMQ') return rocketMqTestConnection(payload)
  if (payload.dbType === 'Apache Pulsar') return pulsarTestConnection(payload)
  if (payload.dbType === 'Apache ZooKeeper') return zooKeeperTestConnection(payload as Parameters<typeof zooKeeperTestConnection>[0])
  if (VECTOR_DB_TYPES.has(payload.dbType)) return vectorTestConnection(payload)
  return testConnectionWithoutSave(payload)
}

const CLOUD_PRESETS: Record<string, { dbType: DbType; port: number; hostSuffix: string }> = {
  'aws-rds-mysql':    { dbType: 'MySQL',      port: 3306, hostSuffix: '.{region}.rds.amazonaws.com' },
  'aws-rds-pg':       { dbType: 'PostgreSQL', port: 5432, hostSuffix: '.{region}.rds.amazonaws.com' },
  'aliyun-rds-mysql': { dbType: 'MySQL',      port: 3306, hostSuffix: '.mysql.rds.aliyuncs.com' },
  'aliyun-rds-pg':    { dbType: 'PostgreSQL', port: 5432, hostSuffix: '.pg.rds.aliyuncs.com' },
  'tencent-tdsql-mysql': { dbType: 'MySQL',   port: 3306, hostSuffix: '.sql.tencentcdb.com' },
  'azure-sql':        { dbType: 'SQL Server',  port: 1433, hostSuffix: '.database.windows.net' },
}

function onCloudProviderSelect(provider: string) {
  if (!provider) return
  const preset = CLOUD_PRESETS[provider]
  if (!preset) return
  applyDbPreset(preset.dbType)
  form.dbType = preset.dbType
  form.port = preset.port
  const suffix = preset.hostSuffix.replace('{region}', form.awsRegion || 'ap-northeast-1')
  if (!form.host || form.host === 'localhost') {
    form.host = 'your-instance' + suffix
  }
}

function openDialog(row?: Row) {
  tab.value = 'general'
  environment.value = row?.environment ?? 'TEST'
  formRef.value?.clearValidate()
  if (row) {
    connStore.markUsed(row.id)
    editing.value = true
    editingId.value = row.id
    const props = parseProperties((row as any).properties)
    const normalizedType = normalizeDbType(row.dbType)
    const h2Mode = (props.h2Mode || (row.dbType === 'H2' && row.databaseName?.startsWith('mem:') ? 'memory' : 'server')) as ConnectionForm['h2Mode']
    Object.assign(form, row, {
      dbType: normalizedType,
      password: '',
      serviceName: props.serviceName || '',
      sid: props.sid || '',
      oracleDriver: props.oracleDriver || 'thin',
      instanceName: props.instanceName || '',
      h2Mode,
      filePath: FILE_DB_TYPES.has(normalizedType) || (normalizedType === 'H2' && h2Mode === 'file') ? (row.databaseName || '') : '',
      authDatabase: props.authDatabase || props.authenticationDatabase || 'admin',
      allowWrite: !!props.allowWrite,
      redisMode: props.redisMode || props.mode || 'standalone',
      redisDatabase: Number(props.defaultDb ?? props.redisDatabase ?? 0),
      redisSentinelMaster: props.sentinelMaster || 'mymaster',
      redisSentinelNodes: props.sentinelNodes || '',
      redisClusterNodes: props.clusterNodes || '',
      kafkaBootstrapServers: props.bootstrapServers || '',
      kafkaSecurityProtocol: props.securityProtocol || 'PLAINTEXT',
      kafkaSaslMechanism: props.saslMechanism || 'PLAIN',
      nativeEndpoint: props.addresses || props.nameServers || props.connectString || props.adminUrl || '',
      nativeAuthMode: props.authMode === 'BASIC' || props.authMode === 'BEARER' ? props.authMode : 'NONE',
      bigQueryDataset: props.bigQueryDataset || '',
      bigQueryAuthMode: props.bigQueryAuthMode === 'service-account' ? 'service-account' : 'adc',
      bigQueryServiceAccountKeyPath: props.bigQueryServiceAccountKeyPath || '',
      athenaRegion: props.athenaRegion || 'us-east-1',
      athenaWorkGroup: props.athenaWorkGroup || 'primary',
      athenaCatalog: props.athenaCatalog || 'AwsDataCatalog',
      athenaOutputLocation: props.athenaOutputLocation || '',
      rabbitMqRequestedHeartbeat: Number(props.requestedHeartbeat ?? 30),
      rabbitMqHandshakeTimeout: Number(props.handshakeTimeoutMs ?? 10000),
      rabbitMqAutomaticRecovery: props.automaticRecovery !== false,
      rabbitMqTopologyRecovery: props.topologyRecovery !== false,
      rabbitMqNetworkRecoveryInterval: Number(props.networkRecoveryIntervalMs ?? 5000),
      rabbitMqTlsProtocol: props.tlsProtocol || '',
      zooKeeperRetryBaseSleep: Number(props.retryBaseSleepMs ?? 1000),
      zooKeeperRetryCount: Number(props.retryCount ?? 3),
      databricksHttpPath: props.databricksHttpPath || '',
      schema: props.schema || DB_PRESETS[normalizedType]?.schema || '',
      clickhouseProtocol: props.clickhouseProtocol || 'http',
      ssl: supportsSsl.value ? !!props.ssl : false,
      sslSkipVerify: supportsSsl.value ? !!props.sslSkipVerify : false,
      extraParams: props.extraParams || '',
      cloudProvider: props.cloudProvider || '',
      awsRegion: props.awsRegion || 'ap-northeast-1',
      sshEnabled: (row as any).sshEnabled ?? 0,
      sshHost: (row as any).sshHost || '',
      sshPort: (row as any).sshPort || 22,
      sshUsername: (row as any).sshUsername || '',
      sshPassword: '',
      sshPrivateKey: '',
      sshPassphrase: '',
      sshAuthType: ((row as any).sshPrivateKey ? 'key' : 'password') as 'password' | 'key',
      sshProfileId: (row as any).sshProfileId ?? null,
      httpProxyEnabled: (row as any).httpProxyEnabled ?? 0,
      httpProxyHost: (row as any).httpProxyHost || '',
      httpProxyPort: (row as any).httpProxyPort || 8080,
      httpProxyUsername: (row as any).httpProxyUsername || '',
      httpProxyPassword: '',
      httpProxyType: (row as any).httpProxyType || 'HTTP',
      description: props.description || '',
      color: props.color || '',
      readOnly: !!props.readOnly,
      autoCommit: props.autoCommit !== false,
      connectTimeout: Number(props.connectTimeout || 30),
      authMethod: props.authMethod || 'native',
      driverProps: Array.isArray(props.driverProps) ? props.driverProps : parseExtraParamsToDriverProps(props.extraParams || '')
    })
  } else {
    editing.value = false
    editingId.value = null
    Object.assign(form, {
      id: 0,
      name: '',
      dbType: 'MySQL',
      host: 'localhost',
      port: 3306,
      databaseName: '',
      username: 'root',
      password: '',
      status: 'unknown',
      serviceName: '',
      sid: '',
      oracleDriver: 'thin',
      instanceName: '',
      filePath: '',
      authDatabase: 'admin',
      allowWrite: false,
      h2Mode: 'server',
      redisMode: 'standalone',
      redisDatabase: 0,
      redisSentinelMaster: 'mymaster',
      redisSentinelNodes: '',
      redisClusterNodes: '',
      kafkaBootstrapServers: 'localhost:9092',
      kafkaSecurityProtocol: 'PLAINTEXT',
      kafkaSaslMechanism: 'PLAIN',
      nativeEndpoint: '',
      nativeAuthMode: 'NONE',
      bigQueryDataset: '',
      bigQueryAuthMode: 'adc',
      bigQueryServiceAccountKeyPath: '',
      athenaRegion: 'us-east-1',
      athenaWorkGroup: 'primary',
      athenaCatalog: 'AwsDataCatalog',
      athenaOutputLocation: '',
      rabbitMqRequestedHeartbeat: 30,
      rabbitMqHandshakeTimeout: 10000,
      rabbitMqAutomaticRecovery: true,
      rabbitMqTopologyRecovery: true,
      rabbitMqNetworkRecoveryInterval: 5000,
      rabbitMqTlsProtocol: '',
      zooKeeperRetryBaseSleep: 1000,
      zooKeeperRetryCount: 3,
      databricksHttpPath: '',
      schema: 'public',
      clickhouseProtocol: 'http',
      ssl: false,
      sslSkipVerify: false,
      extraParams: '',
      sshEnabled: 0,
      sshPassword: '',
      sshPrivateKey: '',
      sshPassphrase: '',
      sshAuthType: 'password' as const,
      sshProfileId: null,
      httpProxyEnabled: 0,
      httpProxyHost: '',
      httpProxyPort: 8080,
      httpProxyUsername: '',
      httpProxyPassword: '',
      httpProxyType: 'HTTP' as const,
      cloudProvider: '',
      awsRegion: 'ap-northeast-1',
      description: '',
      color: '',
      readOnly: false,
      autoCommit: true,
      connectTimeout: 30,
      authMethod: 'native',
      driverProps: []
    })
  }
  // 展示模式以后端 sshProfileId 为准：引用了共享配置则进入 profile 模式，否则回退连接内 inline 配置
  sshConfigMode.value = form.sshProfileId != null ? 'profile' : 'inline'
  const activeGroup = dbTypeGroups.value.find(group =>
    group.items.some(option => option.displayName === form.dbType))
  if (row && activeGroup) {
    syncDbGroupCollapsed(activeGroup.key)
  } else {
    for (const category of DATABASE_PRIMARY_CATEGORY_ORDER) collapsedDbGroups[category] = false
  }
  dialogVisible.value = true
}

// 外部（工作台侧栏「新建连接 / 导入连接」）请求进入指定初始动作。
// requestId 变化即重新触发，保证同一 mode 连续点击也能再次打开。
// import-* 需等 DOM 就绪：隐藏的 file input 由本组件渲染，挂载前 ref 为空。
watch(
  () => props.actionRequestId,
  async () => {
    const action = props.initialAction
    if (action === 'create') {
      openDialog()
    } else if (action.startsWith('import-')) {
      await nextTick()
      onToolbarCommand(action)
    }
  },
  { immediate: true }
)

const testingIds = ref<Set<number>>(new Set())
function isTesting(id: number) {
  return testingIds.value.has(id)
}

function openWorkbench(row: Row) {
  connStore.markUsed(row.id)
  router.push({ path: '/workspace', query: { connectionId: String(row.id) } })
}

async function testConn(row: Row) {
  if (testingIds.value.has(row.id)) return
  // 驱动缺失是本地可判定的确定性问题，直接引导安装，不走后端测试与 AI 诊断
  if (await blockIfDriverMissing(row.dbType)) return
  testingIds.value = new Set([...testingIds.value, row.id])
  try {
    const rowPayload = { id: row.id, name: row.name, dbType: row.dbType }
    const ok = row.dbType === 'Redis'
      ? await redisTestConnection(rowPayload)
      : isMongoDbType(row.dbType)
        ? await mongoTestConnection(rowPayload)
        : row.dbType === 'Kafka'
          ? await kafkaTestConnection(rowPayload)
          : row.dbType === 'RabbitMQ'
            ? await rabbitMqTestConnection(rowPayload)
            : row.dbType === 'Apache RocketMQ'
              ? await rocketMqTestConnection(rowPayload)
              : row.dbType === 'Apache Pulsar'
                ? await pulsarTestConnection(rowPayload)
                : row.dbType === 'Apache ZooKeeper'
                  ? await zooKeeperTestConnection({ ...rowPayload, host: row.host, port: row.port, databaseName: row.databaseName })
                  : VECTOR_DB_TYPES.has(row.dbType)
                    ? await vectorTestConnection(rowPayload)
                    : await testConnection(row.id)
    if (ok) {
      row.status = 'online'
      dsStore.setConnectionStatus(row.id, row.status)
      ElNotification({
        title: '连接测试通过',
        dangerouslyUseHTMLString: true,
        message:
          `<div style="line-height:1.7">` +
          `<div><b>${row.name}</b></div>` +
          `<div style="color:var(--text-muted);font-size:12px;">${row.dbType}</div>` +
          `</div>`,
        type: 'success',
        duration: 3500
      })
    }
  } catch (e: any) {
    row.status = 'offline'
    dsStore.setConnectionStatus(row.id, row.status)
    // 驱动缺失类报错直接引导安装，不再触发 AI 诊断
    if (await isDriverMissingError(row.dbType, e?.message)) {
      invalidateDriverStatusCache()
      if (await blockIfDriverMissing(row.dbType)) return
    }
    // 后端/拦截器已弹出带 TraceId 的详细错误提示，这里不再重复弹窗，仅触发 AI 诊断
    diagnoseConnectionFailure(buildRowDiagnosisContext(row, e?.message || '连接测试异常'))
  } finally {
    const next = new Set(testingIds.value)
    next.delete(row.id)
    testingIds.value = next
  }
}

function statusText(status: Status) {
  if (status === 'online') return '在线'
  if (status === 'warning') return '告警'
  if (status === 'offline') return '离线'
  return '未测试'
}

const testingCurrent = ref(false)
async function testCurrent() {
  if (testingCurrent.value) return
  testingCurrent.value = true
  try {
    if (formRef.value) {
      try {
        await formRef.value.validate()
      } catch {
        ElMessage.warning('请先修正表单中标红的字段')
        return
      }
    }
    if (blockUnsafeBigQueryProperties()) return
    // 驱动缺失是本地可判定的确定性问题，直接引导安装，不走后端测试与 AI 诊断
    if (await blockIfDriverMissing(form.dbType)) return
    const ok = await testConnectionPayload(buildDataSourcePayload(true))
    if (ok) {
      ElNotification({
        title: '连接测试通过',
        dangerouslyUseHTMLString: true,
        message:
          `<div style="line-height:1.7">` +
          `<div><b>${form.name || form.host || '当前连接'}</b></div>` +
          `<div style="color:var(--text-muted);font-size:12px;">${form.dbType}</div>` +
          `</div>`,
        type: 'success',
        duration: 3500
      })
    }
  } catch (e: any) {
    // 驱动缺失类报错直接引导安装，不再触发 AI 诊断
    if (await isDriverMissingError(form.dbType, e?.message)) {
      invalidateDriverStatusCache()
      if (await blockIfDriverMissing(form.dbType)) return
    }
    // 后端/拦截器已弹出带 TraceId 的详细错误提示，这里不再重复弹窗，仅触发 AI 诊断
    diagnoseConnectionFailure(buildCurrentDiagnosisContext(e?.message || '连接测试异常'))
  } finally {
    testingCurrent.value = false
  }
}
async function save() {
  if (!formRef.value) return
  try {
    await formRef.value.validate()
  } catch {
    ElMessage.warning('请先修正表单中标红的字段')
    return
  }
  if (blockUnsafeBigQueryProperties()) return
  const payload: any = buildDataSourcePayload(true)
  if (editing.value && editingId.value != null) {
    const existing = await getDataSourceDetail(editingId.value)
    if (!payload.password && (existing as any)?.password) payload.password = (existing as any).password
    if (isMongoDbType(form.dbType)) {
      delete payload.url
      delete payload.driverClass
      delete payload.driverKey
    } else {
      if (!shouldSendPreviewUrl()) payload.url = undefined
      payload.driverClass = undefined
    }
    await dsStore.update(editingId.value, payload)
  } else {
    await dsStore.create(payload)
  }
  dialogVisible.value = false
  await refreshRows()
  ElMessage.success('保存成功')
  // 保存不要求驱动已安装，但缺失时给出提醒，避免用户保存后才发现无法连接
  try {
    if (await findMissingDriverForDbType(form.dbType)) {
      ElMessage.warning(translateOrWith('connections.driverMissingSavedHint', `连接已保存，但尚未安装 ${form.dbType} 驱动，测试或连接前请先在驱动中心安装`, { dbType: form.dbType }))
    }
  } catch { /* 驱动状态查询失败不影响保存结果 */ }
}
function doRemove(id: number) {
  connStore.purge(id)
}

async function remove(id: number) {
  const row = rows.value.find(r => r.id === id)
  if (!row) return
  const isProd = row.environment === 'PROD'
  if (isProd) {
    try {
      await ElMessageBox.prompt(
        `该连接为 PROD 生产环境。请输入连接名「${row.name}」以确认删除。`,
        '删除生产环境连接',
        {
          confirmButtonText: '永久删除',
          cancelButtonText: '取消',
          confirmButtonClass: 'el-button--danger',
          inputPlaceholder: '请输入连接名',
          inputValidator: (v: string) => v === row.name || '连接名不匹配，无法删除',
          dangerouslyUseHTMLString: false,
          type: 'error',
          customClass: 'danger-confirm-box'
        }
      )
    } catch {
      return
    }
    await dsStore.remove(id)
    doRemove(id)
    await refreshRows()
    ElMessage.success('删除成功')
    return
  }
  try {
    await ElMessageBox.confirm(
      `确认删除连接「${row.name}」吗？此操作无法撤销。`,
      '删除连接',
      {
        confirmButtonText: '删除',
        cancelButtonText: '取消',
        confirmButtonClass: 'el-button--danger',
        type: 'warning'
      }
    )
  } catch {
    return
  }
  await dsStore.remove(id)
  doRemove(id)
  await refreshRows()
  ElMessage.success('删除成功')
}

async function editGroup(row: Row) {
  try {
    const { value } = await ElMessageBox.prompt(
      `为连接「${row.name}」设置分组名（留空则移出分组）`,
      '设置分组',
      {
        confirmButtonText: '保存',
        cancelButtonText: '取消',
        inputPlaceholder: '例如：核心业务库 / 分析集群',
        inputValue: row.folderPath || connStore.groups[row.id] || '',
        inputValidator: (v: string) => v.length <= 32 || '最多 32 个字符'
      }
    )
    // 同步到后端持久化
    const detail = await getDataSourceDetail(row.id)
    const payload = { ...detail, folderPath: value || undefined }
    // 清理 undefined 字段，避免覆盖现有值
    Object.keys(payload).forEach(k => {
      if ((payload as any)[k] === undefined) delete (payload as any)[k]
    })
    await dsStore.update(row.id, payload as any)
    // 同时更新本地缓存（兼容旧数据）
    connStore.setGroup(row.id, value || '')
    await refreshRows()
    ElMessage.success('已更新分组')
  } catch {
    /* 取消 */
  }
}

async function editTags(row: Row) {
  const current = (connStore.tags[row.id] || []).join(', ')
  try {
    const { value } = await ElMessageBox.prompt(
      `为连接「${row.name}」设置标签，多个标签以逗号分隔`,
      '设置标签',
      {
        confirmButtonText: '保存',
        cancelButtonText: '取消',
        inputPlaceholder: '例如：核心, 读写分离, 主库',
        inputValue: current
      }
    )
    const tags = (value || '').split(/[,，]/).map((s: string) => s.trim()).filter(Boolean)
    connStore.setTags(row.id, tags)
    ElMessage.success('已更新标签')
  } catch {
    /* 取消 */
  }
}

/* ============ JDBC URL 复制 & 导入 ============ */

function copyJdbcUrl(url?: string) {
  const target = typeof url === 'string' ? url : jdbcUrlPreview.value
  if (!target) {
    ElMessage.warning('当前没有可复制的 JDBC URL')
    return
  }
  navigator.clipboard?.writeText(target).then(
    () => ElMessage.success('已复制 JDBC URL'),
    () => ElMessage.error('复制失败，请手动复制')
  )
}

type ParsedJdbc = ParsedJdbcUrl

const importUrlVisible = ref(false)
const importUrlText = ref('')
const importUrlError = ref('')
const importUrlParsed = ref<ParsedJdbc | null>(null)
const importUrlDbTypeChoice = ref<DbType | ''>('')
const importingJdbcUrl = ref(false)
/** 'current' 填充到正在编辑的表单；'new' 直接落库成一条新连接 */
const importUrlTarget = ref<'current' | 'new'>('current')
const canApplyImportUrl = computed(() => {
  const parsed = importUrlParsed.value
  if (!parsed?.dbType) return false
  return !parsed.ambiguousDbTypes?.length || Boolean(importUrlDbTypeChoice.value)
})

function openImportUrl() {
  importUrlTarget.value = 'current'
  importUrlText.value = ''
  importUrlError.value = ''
  importUrlParsed.value = null
  importUrlDbTypeChoice.value = ''
  importUrlVisible.value = true
}

function openImportUrlStandalone() {
  importUrlTarget.value = 'new'
  importUrlText.value = ''
  importUrlError.value = ''
  importUrlParsed.value = null
  importUrlDbTypeChoice.value = ''
  importUrlVisible.value = true
}

/**
 * 解析 JDBC / 原生连接 URL。
 * 实现在 utils/jdbcUrlParser.ts，覆盖 buildJdbcUrl 能生成的全部类型并带单元测试。
 */
function parseJdbc(raw: string): ParsedJdbc | null {
  return parseJdbcUrl(raw)
}

watch(importUrlText, val => {
  importUrlError.value = ''
  importUrlDbTypeChoice.value = ''
  if (!val.trim()) {
    importUrlParsed.value = null
    return
  }
  try {
    const p = parseJdbc(val)
    if (!p?.dbType) {
      importUrlError.value = '无法识别的 JDBC URL 或数据库类型'
      importUrlParsed.value = null
      return
    }
    importUrlParsed.value = p
  } catch (e: unknown) {
    importUrlError.value = (e as Error)?.message ?? String(e)
    importUrlParsed.value = null
  }
})

/* ============ 导入 / 导出 JSON ============ */

const importFileInput = ref<HTMLInputElement>()
const importNavicatInput = ref<HTMLInputElement>()
const importDbeaverInput = ref<HTMLInputElement>()
const importDataGripVisible = ref(false)
const importDataGripText = ref('')
const importingDataGrip = ref(false)
const importingJson = ref(false)

interface ExportedConnection {
  name: string
  dbType: string
  host?: string
  port?: number
  databaseName?: string
  username?: string
  url?: string
  environment?: Environment
  status?: 'online' | 'warning' | 'offline' | 'unknown'
  tags?: string[]
  group?: string
  favorite?: boolean
}

interface ExportedFile {
  version: number
  exportedAt: string
  source: string
  connections: ExportedConnection[]
}

function buildExport(source: Row[]): ExportedFile {
  return {
    version: 1,
    exportedAt: new Date().toISOString(),
    source: 'magic-sql-ai-client',
    connections: source.map(r => ({
      name: r.name,
      dbType: r.dbType,
      host: r.host,
      port: r.port,
      databaseName: r.databaseName,
      username: r.username,
      environment: r.environment,
      status: r.status,
      tags: connStore.tags[r.id],
      group: connStore.groups[r.id],
      favorite: connStore.isFavorite(r.id) || undefined
    }))
  }
}

async function downloadText(filename: string, text: string, mime = 'application/json'): Promise<boolean> {
  try {
    // 不在此处提示成功，交由调用方在拿到 true 后提示，避免"取消误报成功"与双重提示。
    return await saveBlob(filename, textBlob(text, mime))
  } catch (e: any) {
    ElMessage.error('保存失败: ' + e.message)
    return false
  }
}

async function exportConnections(source: Row[]) {
  if (source.length === 0) {
    ElMessage.warning('没有可导出的连接')
    return
  }
  const now = new Date()
  const pad = (n: number) => String(n).padStart(2, '0')
  const fname = `magic-sql-connections-${now.getFullYear()}${pad(now.getMonth() + 1)}${pad(now.getDate())}-${pad(now.getHours())}${pad(now.getMinutes())}.json`
  const saved = await downloadText(fname, JSON.stringify(buildExport(source), null, 2))
  if (saved) ElMessage.success(`已导出 ${source.length} 条连接`)
}

// —— 阶段 4：加密备份/恢复接线 ——
// 契约（src/components/connection/ConnectionBackupDialog.vue）：v-model:visible 控制显隐；
// 恢复成功后弹窗内部已按 dataSourceIdMap 重映射并应用 clientMetadata（收藏/分组/标签，
// 见 utils/connectionBackupMetadata.ts），随后抛出 @restored(result)，这里只需刷新数据源列表。
const backupDialogVisible = ref(false)

function openBackupDialog() {
  backupDialogVisible.value = true
}

async function onBackupRestored(_result: BackupRestoreResult) {
  // 恢复会重建数据源记录（ID 经 dataSourceIdMap 重映射），必须刷新列表。
  await refreshRows()
}

function onToolbarCommand(cmd: string) {
  if (cmd === 'import-url') openImportUrlStandalone()
  else if (cmd === 'import-navicat') importNavicatInput.value?.click()
  else if (cmd === 'import-dbeaver') importDbeaverInput.value?.click()
  else if (cmd === 'import-datagrip') {
    importDataGripText.value = ''
    importDataGripVisible.value = true
  }
  else if (cmd === 'import-json') importFileInput.value?.click()
  else if (cmd === 'export-json') exportConnections(rows.value)
  else if (cmd === 'export-filtered') exportConnections(filteredRows.value)
  else if (cmd === 'backup') openBackupDialog()
}

function renderImportResult(title: string, result: { success: number; failed: number; errors?: string[] }) {
  const msg = `${title}完成：成功 ${result.success} 条，失败 ${result.failed} 条`
  if (result.failed > 0) {
    ElNotification({
      title: `${title}部分成功`,
      message: `${msg}${result.errors?.length ? `；示例：${result.errors[0]}` : ''}`,
      type: 'warning',
      duration: 5000
    })
  } else {
    ElMessage.success(msg)
  }
}

async function onImportNavicatSelected(e: Event) {
  const input = e.target as HTMLInputElement
  const file = input.files?.[0]
  input.value = ''
  if (!file) return
  try {
    const result = await importNavicatConnections(file)
    renderImportResult('Navicat 导入', result)
    await refreshRows()
  } catch {
    // error already handled by interceptor
  }
}

async function onImportDbeaverSelected(e: Event) {
  const input = e.target as HTMLInputElement
  const file = input.files?.[0]
  input.value = ''
  if (!file) return
  try {
    const result = await importDBeaverConnections(file)
    renderImportResult('DBeaver 导入', result)
    await refreshRows()
  } catch {
    // error already handled by interceptor
  }
}

async function submitImportDataGrip() {
  if (!importDataGripText.value.trim()) {
    ElMessage.warning('请先粘贴 DataGrip 导出文本')
    return
  }
  importingDataGrip.value = true
  try {
    const result = await importDataGripConnections(importDataGripText.value)
    renderImportResult('DataGrip 导入', result)
    importDataGripVisible.value = false
    await refreshRows()
  } catch {
    // error already handled by interceptor
  } finally {
    importingDataGrip.value = false
  }
}

async function onImportFileSelected(e: Event) {
  const input = e.target as HTMLInputElement
  const file = input.files?.[0]
  input.value = ''
  if (!file || importingJson.value) return
  importingJson.value = true
  try {
    const text = await file.text()
    let parsed: ExportedFile
    try {
      parsed = JSON.parse(text) as ExportedFile
    } catch {
      ElMessage.error('文件不是合法的 JSON')
      return
    }
    if (!parsed || !Array.isArray(parsed.connections)) {
      ElMessage.error('文件格式不正确：缺少 connections 字段')
      return
    }

    const existingNames = new Set(rows.value.map(r => r.name))
    const pending: Array<{
      exported: ExportedConnection
      connection: {
        name: string
        dbType: string
        host?: string
        port?: number
        databaseName: string
        username?: string
        url?: string
        environment: Environment
      }
    }> = []
    let skipped = 0
    for (const c of parsed.connections) {
      if (!c.name || !c.dbType || existingNames.has(c.name)) {
        skipped++
        continue
      }
      existingNames.add(c.name)
      pending.push({
        exported: c,
        connection: {
          name: c.name,
          dbType: c.dbType,
          host: c.host,
          port: c.port,
          databaseName: c.databaseName ?? '',
          username: c.username,
          url: c.url,
          environment: resolveEnvironment(c.environment, c.name)
        }
      })
    }

    if (pending.length === 0) {
      ElMessage.warning(`未导入任何连接（${skipped} 条被跳过，原因：重名或格式错误）`)
      return
    }

    const batch = {
      version: 1 as const,
      source: 'json' as const,
      connections: pending.map(item => item.connection)
    }
    try {
      await dsStore.importBatch(batch)
    } catch {
      return
    }
    await refreshRows()

    const rowsByName = new Map(rows.value.map(row => [row.name, row]))
    let added = 0
    for (const item of pending) {
      const row = rowsByName.get(item.exported.name)
      if (!row) continue
      if (item.exported.tags?.length) connStore.setTags(row.id, item.exported.tags)
      if (item.exported.group) connStore.setGroup(row.id, item.exported.group)
      if (item.exported.favorite && !connStore.isFavorite(row.id)) connStore.toggleFavorite(row.id)
      added++
    }
    skipped += pending.length - added

    if (added === 0) {
      ElMessage.warning(`未导入任何连接（${skipped} 条被跳过，原因：重名、格式错误或后端拒绝）`)
    } else if (skipped === 0) {
      ElMessage.success(`成功导入 ${added} 条连接`)
    } else {
      ElNotification({
        title: '导入完成',
        message: `新增 ${added} 条，跳过 ${skipped} 条（重名、格式错误或后端拒绝）`,
        type: 'success',
        duration: 4000
      })
    }
  } finally {
    importingJson.value = false
  }
}

async function applyImportUrl() {
  const p = importUrlParsed.value
  if (!p?.dbType) return
  const hasAmbiguity = Boolean(p.ambiguousDbTypes?.length)
  const selectedDbType = hasAmbiguity ? importUrlDbTypeChoice.value : p.dbType
  if (!selectedDbType || (hasAmbiguity && !p.ambiguousDbTypes?.includes(selectedDbType))) {
    ElMessage.warning('请先确认实际数据库类型')
    return
  }
  const dbType = normalizeDbType(selectedDbType) as DbType
  const importsSslConfig = /[?&;](?:ssl|usessl|sslmode|sslfactory|sslcert|sslkey|sslrootcert)=/i.test(importUrlText.value)
  if (dbType === 'QuestDB' && importsSslConfig) {
    ElMessage.error('QuestDB 不支持 SSL 连接配置，请移除 SSL 参数后重试')
    return
  }
  const unsafeBigQueryMatch = dbType === 'BigQuery'
    ? importUrlText.value.match(/[?&;](OAuthAccessToken|OAuthRefreshToken|OAuthClientSecret|OAuthPvtKey)=/i)
    : null
  const unsafeBigQueryProperty = unsafeBigQueryMatch?.[1]
    || (dbType === 'BigQuery' && p.bigQueryServiceAccountKeyPath && isRawBigQueryCredentialValue(p.bigQueryServiceAccountKeyPath)
      ? 'OAuthPvtKeyPath'
      : undefined)
  if (unsafeBigQueryProperty) {
    const property = unsafeBigQueryProperty
    ElMessage.error(translateOrWith(
      'connections.bigQueryUnsafePropertyError',
      `BigQuery 高级属性 ${property} 包含令牌或原始私钥，不能保存或测试连接。请改用 ADC 或服务账号密钥文件路径。`,
      { property }
    ))
    return
  }

  if (importUrlTarget.value === 'current') {
    const preset = DB_PRESETS[dbType] || { port: 3306, databaseName: '', username: 'root' }
    const isFileConnection = FILE_DB_TYPES.has(dbType) || (dbType === 'H2' && !!p.filePath)
    Object.assign(form, {
      dbType,
      host: isFileConnection || dbType === 'BigQuery' ? '' : (p.host ?? 'localhost'),
      // BigQuery 的 :443 属于固定 Google endpoint，不是可配置端口；host 已清空，
      // 端口再留着会发出「无 host 但有 port」的半截端点
      port: dbType === 'BigQuery' ? 0 : (p.port ?? (isFileConnection ? 0 : preset.port)),
      databaseName: p.databaseName ?? preset.databaseName ?? '',
      username: isFileConnection || dbType === 'BigQuery' ? '' : (p.username ?? preset.username),
      password: dbType === 'BigQuery' ? '' : (p.password ?? ''),
      serviceName: p.serviceName ?? '',
      sid: p.sid ?? '',
      schema: p.schema ?? preset.schema ?? 'public',
      instanceName: p.instanceName ?? '',
      filePath: p.filePath ?? '',
      authDatabase: p.authDatabase ?? 'admin',
      allowWrite: false,
      oracleDriver: p.oracleDriver === 'oci' ? 'oci' : 'thin',
      h2Mode: p.h2Mode ?? 'server',
      clickhouseProtocol: p.clickhouseProtocol === 'native' ? 'native' : 'http',
      redisMode: p.redisMode ?? 'standalone',
      redisDatabase: p.redisDatabase ?? 0,
      redisSentinelMaster: p.redisSentinelMaster ?? 'mymaster',
      redisSentinelNodes: p.redisSentinelNodes ?? '',
      redisClusterNodes: p.redisClusterNodes ?? '',
      kafkaBootstrapServers: p.kafkaBootstrapServers ?? 'localhost:9092',
      kafkaSecurityProtocol: 'PLAINTEXT',
      kafkaSaslMechanism: 'PLAIN',
      bigQueryDataset: p.bigQueryDataset ?? '',
      bigQueryAuthMode: p.bigQueryAuthMode === 'service-account' ? 'service-account' : 'adc',
      bigQueryServiceAccountKeyPath: p.bigQueryServiceAccountKeyPath ?? '',
      ssl: dbType === 'QuestDB' ? false : (p.ssl ?? false),
      sslSkipVerify: false,
      extraParams: p.extraParams ?? '',
      driverProps: [],
      authMethod: 'native'
    } satisfies Partial<ConnectionForm>)
    if (form.httpProxyEnabled === 1) {
      if (!proxySupport.value.supported) form.httpProxyEnabled = 0
      else if (!proxySupport.value.types.includes(form.httpProxyType)) {
        form.httpProxyType = proxySupport.value.types[0] as 'HTTP' | 'SOCKS4' | 'SOCKS5'
      }
    }
    void updateDriverWarning()
    importUrlVisible.value = false
    ElMessage.success('已填充到表单')
    formRef.value?.clearValidate()
    return
  }

  if (importingJdbcUrl.value) return
  importingJdbcUrl.value = true
  const isFileConnection = FILE_DB_TYPES.has(dbType) || (dbType === 'H2' && !!p.filePath)
  const name = p.host
    ? `${dbType}-${p.host}${p.databaseName ? '-' + p.databaseName : ''}`
    : `${dbType}-${p.filePath || '导入连接'}`
  const batch = {
    version: 1 as const,
    source: 'jdbc-url' as const,
    connections: [{
      name,
      dbType,
      host: p.host,
      port: p.port ?? (isFileConnection ? 0 : (DB_PRESETS[dbType]?.port ?? 3306)),
      databaseName: p.databaseName ?? (p.filePath ?? ''),
      username: dbType === 'BigQuery' ? undefined : p.username,
      password: dbType === 'BigQuery' ? undefined : p.password,
      environment: 'TEST' as const,
      url: importUrlText.value,
      ...(dbType === 'Trino' ? {
        properties: JSON.stringify({
          schema: p.schema ?? DB_PRESETS.Trino.schema ?? 'default',
          ssl: p.ssl ?? false,
          sslSkipVerify: false,
          extraParams: p.extraParams || undefined
        })
      } : dbType === 'BigQuery' ? {
        properties: JSON.stringify({
          bigQueryDataset: p.bigQueryDataset || undefined,
          bigQueryAuthMode: p.bigQueryAuthMode === 'service-account' ? 'service-account' : 'adc',
          bigQueryServiceAccountKeyPath: p.bigQueryAuthMode === 'service-account'
            ? p.bigQueryServiceAccountKeyPath || undefined
            : undefined,
          extraParams: p.extraParams || undefined
        })
      } : {})
    }]
  }
  try {
    await dsStore.importBatch(batch)
    await refreshRows()
    importUrlVisible.value = false
    ElMessage.success(`已导入新连接：${name}`)
  } catch {
    // error already handled by interceptor
  } finally {
    importingJdbcUrl.value = false
  }
}

onUnmounted(() => {
  closeConnCtxMenu()
})
</script>

<style scoped>
.page {
  height: 100%;
  display: flex;
  flex-direction: column;
  gap: 10px;
  padding: 0;
  color: var(--text-primary);
  overflow: hidden;
}
.workspace-grid {
  flex: 1;
  min-height: 0;
  display: grid;
  grid-template-columns: 1fr;
  gap: 10px;
  overflow: auto;
}
.connection-toolbar {
  flex: 0 0 44px;
  min-width: 1070px;
  display: flex;
  align-items: center;
  gap: 10px;
  box-sizing: border-box;
  padding: 6px 10px;
  border: 1px solid color-mix(in srgb, var(--border-color) 78%, transparent);
  border-radius: 10px;
  background: color-mix(in srgb, var(--bg-elevated) 72%, var(--bg-panel));
  box-shadow: 0 1px 3px rgba(0, 0, 0, 0.08);
  white-space: nowrap;
}
.card-title {
  flex: 0 0 auto;
  color: var(--text-primary);
  font-size: 15px;
  font-weight: 650;
  letter-spacing: 0.01em;
}
.toolbar-divider,
.action-divider {
  flex: 0 0 1px;
  width: 1px;
  height: 20px;
  background: color-mix(in srgb, var(--border-color) 82%, transparent);
}
.toolbar-right,
.batch-actions {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  white-space: nowrap;
}
.toolbar-right {
  flex: 0 0 auto;
  margin-left: auto;
}
.batch-actions :deep(.el-button + .el-button) {
  margin-left: 0;
}
.connection-toolbar :deep(.toolbar-btn.el-button),
.connection-toolbar :deep(.toolbar-icon-btn.el-button) {
  height: 30px;
  min-height: 30px;
  border-radius: 8px;
  font-size: 12px;
  font-weight: 500;
  transition: border-color 0.16s ease, background-color 0.16s ease, color 0.16s ease, box-shadow 0.16s ease;
}
.connection-toolbar :deep(.toolbar-btn.el-button) {
  padding: 0 11px;
}
.connection-toolbar :deep(.toolbar-icon-btn.el-button) {
  width: 30px;
  min-width: 30px;
  padding: 0;
  border-color: color-mix(in srgb, var(--border-color) 88%, transparent);
  background: color-mix(in srgb, var(--bg-panel) 64%, transparent);
  color: var(--text-secondary);
}
.connection-toolbar :deep(.toolbar-icon-btn.el-button:hover) {
  border-color: color-mix(in srgb, var(--accent) 52%, var(--border-color));
  background: color-mix(in srgb, var(--accent) 10%, var(--bg-panel));
  color: var(--accent);
}
.connection-toolbar :deep(.batch-btn.el-button),
.connection-toolbar :deep(.import-btn.el-button) {
  border-color: color-mix(in srgb, var(--border-color) 88%, transparent);
  background: color-mix(in srgb, var(--bg-panel) 64%, transparent);
  color: var(--text-secondary);
  box-shadow: none;
}
.connection-toolbar :deep(.batch-btn.el-button:hover),
.connection-toolbar :deep(.import-btn.el-button:hover) {
  border-color: color-mix(in srgb, var(--accent) 48%, var(--border-color));
  background: color-mix(in srgb, var(--accent) 9%, var(--bg-panel));
  color: color-mix(in srgb, var(--accent) 88%, var(--text-primary));
}
.connection-toolbar :deep(.danger-outline-btn.el-button) {
  border-color: color-mix(in srgb, var(--danger) 48%, var(--border-color)) !important;
  background: color-mix(in srgb, var(--danger) 7%, var(--bg-panel)) !important;
  color: color-mix(in srgb, var(--danger) 88%, var(--text-primary)) !important;
  box-shadow: none !important;
}
.connection-toolbar :deep(.danger-outline-btn.el-button:hover) {
  border-color: color-mix(in srgb, var(--danger) 72%, var(--border-color)) !important;
  background: color-mix(in srgb, var(--danger) 13%, var(--bg-panel)) !important;
}
.connection-toolbar :deep(.toolbar-btn.el-button.is-disabled),
.connection-toolbar :deep(.toolbar-btn.el-button.is-disabled:hover) {
  border-color: color-mix(in srgb, var(--border-color) 58%, transparent) !important;
  background: color-mix(in srgb, var(--bg-panel) 46%, transparent) !important;
  color: var(--text-muted) !important;
  box-shadow: none !important;
  opacity: 0.72;
}
.connection-toolbar :deep(.new-btn.el-button) {
  border-color: var(--accent-strong) !important;
  background: var(--accent) !important;
  color: #fff !important;
  box-shadow: 0 2px 6px color-mix(in srgb, var(--accent) 20%, transparent) !important;
}
.connection-toolbar :deep(.new-btn.el-button:hover) {
  border-color: var(--accent-strong) !important;
  background: color-mix(in srgb, var(--accent) 88%, #fff) !important;
  box-shadow: 0 3px 8px color-mix(in srgb, var(--accent) 25%, transparent) !important;
}
.list-card {
  flex: 1;
  display: flex;
  flex-direction: column;
  gap: 8px;
  padding: 10px;
  background: var(--bg-panel);
  border: 1px solid color-mix(in srgb, var(--border-color) 76%, transparent);
  border-radius: 10px;
  box-shadow: 0 2px 10px rgba(0, 0, 0, 0.08);
  min-width: 0;
  overflow-x: auto;
  position: relative;
}
.batch-feedback {
  display: grid;
  grid-template-columns: auto 1fr;
  gap: 4px 10px;
  padding: 8px 10px;
  border: 1px solid var(--border-color);
  border-radius: 8px;
  background: var(--bg-elevated);
  color: var(--text-secondary);
  font-size: 12px;
}
.batch-feedback[data-type='success'] { border-color: color-mix(in srgb, var(--success) 42%, var(--border-color)); }
.batch-feedback[data-type='warning'] { border-color: color-mix(in srgb, var(--warning) 48%, var(--border-color)); }
.batch-feedback[data-type='error'] { border-color: color-mix(in srgb, var(--danger) 48%, var(--border-color)); }
.batch-feedback strong { color: var(--text-primary); }
.batch-feedback ul {
  grid-column: 1 / -1;
  max-height: 120px;
  margin: 2px 0 0;
  padding-left: 20px;
  overflow: auto;
  color: color-mix(in srgb, var(--danger) 76%, var(--text-primary));
}
.filters {
  flex: 1 1 auto;
  min-width: 460px;
  display: grid;
  grid-template-columns: minmax(200px, 360px) 110px 110px;
  gap: 8px;
  align-items: center;
}
.connection-toolbar .themed-filter :deep(.el-input__wrapper),
.connection-toolbar .themed-filter :deep(.el-select__wrapper) {
  min-height: 30px;
  border-radius: 8px !important;
  background: color-mix(in srgb, var(--bg-panel) 74%, transparent) !important;
  box-shadow: 0 0 0 1px color-mix(in srgb, var(--border-color) 88%, transparent) inset !important;
}
.table {
  flex: 1;
  background: transparent;
  border: 1px solid color-mix(in srgb, var(--border-color) 56%, transparent);
  border-radius: 12px;
  overflow: hidden;
}
.dialog-body {
  min-height: 0;
  max-height: calc(85vh - 118px);
  display: grid;
  grid-template-columns: minmax(228px, 264px) minmax(0, 1fr);
  gap: 12px;
  align-items: start;
  overflow: visible;
}
.dropdown-icon {
  margin-right: 8px;
  vertical-align: middle;
}
.btn-icon {
  margin-right: 4px;
  vertical-align: middle;
}
.btn-icon-w {
  margin-right: 4px;
  vertical-align: middle;
  filter: brightness(0) invert(1);
}

:deep(.el-dialog.conn-dialog .el-dialog__header),
:deep(.conn-dialog .el-dialog__header) {
  margin-right: 0;
  padding: 12px 16px;
  border-bottom: 1px solid color-mix(in srgb, var(--border-color) 85%, transparent);
}
:deep(.el-dialog.conn-dialog),
:deep(.conn-dialog .el-dialog) {
  background: var(--bg-panel);
  border: 1px solid var(--border-color);
  border-radius: 10px;
  box-shadow: 0 10px 28px rgba(0, 0, 0, 0.2);
  width: min(960px, calc(100vw - 32px)) !important;
  height: auto !important;
  max-height: min(90vh, 720px);
  display: block;
  margin-bottom: 0;
}
:deep(.el-dialog.conn-dialog .el-dialog__body),
:deep(.conn-dialog .el-dialog__body),
:deep(.el-dialog.conn-dialog .el-dialog__footer),
:deep(.conn-dialog .el-dialog__footer) {
  background: var(--bg-panel);
  flex: 0 0 auto;
}
:deep(.el-dialog.conn-dialog .el-dialog__body),
:deep(.conn-dialog .el-dialog__body) {
  padding: 10px 14px;
  overflow: visible;
}
:deep(.el-dialog.conn-dialog .el-dialog__footer),
:deep(.conn-dialog .el-dialog__footer) {
  border-top: 1px solid color-mix(in srgb, var(--border-color) 75%, transparent);
  padding: 8px 14px;
}
:deep(.el-dialog.conn-dialog .el-dialog__headerbtn),
:deep(.conn-dialog .el-dialog__headerbtn) {
  color: var(--text-secondary);
}
:deep(.el-dialog.conn-dialog .el-dialog__headerbtn:hover),
:deep(.conn-dialog .el-dialog__headerbtn:hover) {
  color: var(--text-primary);
}

.dlg-hd {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
}
.dlg-hd-title {
  font-size: 15px;
  font-weight: 600;
  color: var(--text-primary);
  margin-bottom: 2px;
}
.dlg-hd-sub {
  font-size: 11px;
  color: var(--text-muted);
  line-height: 1;
}
.ai-default-btn {
  flex-shrink: 0;
}

.themed-filter :deep(.el-input__wrapper),
.themed-filter :deep(.el-select__wrapper) {
  background: var(--bg-elevated) !important;
  box-shadow: 0 0 0 1px var(--border-color) inset !important;
}

.table :deep(.el-table) {
  --el-table-bg-color: var(--bg-panel);
  --el-table-tr-bg-color: var(--bg-panel);
  --el-table-border-color: color-mix(in srgb, var(--border-color) 54%, transparent);
  --el-table-header-bg-color: var(--bg-elevated);
  --el-table-row-hover-bg-color: color-mix(in srgb, var(--bg-hover) 72%, var(--bg-panel));
  --el-table-text-color: var(--text-secondary);
  --el-table-header-text-color: var(--text-secondary);
}
.table :deep(.el-table__inner-wrapper::before) {
  display: none;
}
.table :deep(.el-table__header-wrapper th.el-table__cell) {
  background: var(--bg-elevated) !important;
  border-bottom: 1px solid color-mix(in srgb, var(--border-color) 48%, transparent);
  padding-top: 4px;
  padding-bottom: 4px;
  font-weight: 600;
  letter-spacing: 0.01em;
  font-size: 12px;
}
.table :deep(.el-table__body-wrapper td.el-table__cell) {
  background: var(--bg-panel);
  border-bottom: 1px solid color-mix(in srgb, var(--border-color) 40%, transparent);
  border-right: 1px solid color-mix(in srgb, var(--border-color) 30%, transparent);
  padding-top: 3px;
  padding-bottom: 3px;
  font-size: 12px;
}
.table :deep(.el-table__body-wrapper td.el-table__cell:last-child) {
  border-right: none;
}

.table :deep(.el-table__row:last-child td.el-table__cell) {
  border-bottom: none;
}

/* PROD 行整行醒目：左侧红色标记条 + 轻微红色背景 */
.table :deep(.el-table__row.row-prod td.el-table__cell) {
  background: color-mix(in srgb, var(--danger) 7%, var(--bg-panel)) !important;
}
.table :deep(.el-table__row.row-prod td.el-table__cell:first-child) {
  position: relative;
}
.table :deep(.el-table__row.row-prod td.el-table__cell:first-child::before) {
  content: '';
  position: absolute;
  left: 0;
  top: 0;
  bottom: 0;
  width: 3px;
  background: var(--danger);
}

.env-badge {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  min-width: 48px;
  padding: 2px 8px;
  border-radius: 4px;
  font-size: 11px;
  font-weight: 700;
  letter-spacing: 0.06em;
  border: 1px solid transparent;
  font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
}
.env-badge[data-env='PROD'] {
  background: color-mix(in srgb, var(--danger) 18%, transparent);
  color: color-mix(in srgb, var(--danger) 85%, var(--text-primary));
  border-color: color-mix(in srgb, var(--danger) 42%, transparent);
}
.env-badge[data-env='STAGING'],
.env-badge[data-env='UAT'] {
  background: color-mix(in srgb, var(--warning) 16%, transparent);
  color: color-mix(in srgb, var(--warning) 82%, var(--text-primary));
  border-color: color-mix(in srgb, var(--warning) 40%, transparent);
}
.env-badge[data-env='TEST'],
.env-badge[data-env='SIT'],
.env-badge[data-env='DEV'] {
  background: color-mix(in srgb, var(--success) 13%, transparent);
  color: color-mix(in srgb, var(--success) 78%, var(--text-primary));
  border-color: color-mix(in srgb, var(--success) 34%, transparent);
}
.env-badge.env-empty {
  color: var(--text-muted);
  border: 1px dashed color-mix(in srgb, var(--border-color) 80%, transparent);
  background: transparent;
  font-weight: 500;
}

.host-cell {
  display: inline-block;
  max-width: 100%;
  font-family: ui-monospace, Menlo, Consolas, monospace;
  font-size: 12px;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
  vertical-align: middle;
}
.status-pill {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  min-width: 48px;
  padding: 2px 8px;
  border-radius: 999px;
  font-size: 11px;
  font-weight: 600;
  letter-spacing: 0.01em;
  border: 1px solid transparent;
}
.status-pill[data-status='online'] {
  color: color-mix(in srgb, var(--success) 80%, var(--text-primary));
  background: color-mix(in srgb, var(--success) 16%, transparent);
  border-color: color-mix(in srgb, var(--success) 34%, transparent);
}
.status-pill[data-status='warning'] {
  color: color-mix(in srgb, var(--warning) 75%, var(--text-primary));
  background: color-mix(in srgb, var(--warning) 16%, transparent);
  border-color: color-mix(in srgb, var(--warning) 34%, transparent);
}
.status-pill[data-status='offline'] {
  color: color-mix(in srgb, var(--danger) 72%, var(--text-primary));
  background: color-mix(in srgb, var(--danger) 14%, transparent);
  border-color: color-mix(in srgb, var(--danger) 30%, transparent);
}
.status-pill[data-status='unknown'] {
  color: var(--text-muted);
  background: color-mix(in srgb, var(--text-muted) 10%, transparent);
  border-color: color-mix(in srgb, var(--border-color) 60%, transparent);
}

.row-fav {
  font-size: 14px;
  color: color-mix(in srgb, var(--text-muted) 60%, transparent);
  cursor: pointer;
  transition: color 0.15s ease, transform 0.15s ease;
  user-select: none;
}
.row-fav:hover {
  color: var(--warning);
  transform: scale(1.12);
}
.row-fav.active {
  color: var(--warning);
}

.group-chip {
  display: inline-flex;
  align-items: center;
  padding: 2px 8px;
  border-radius: 999px;
  border: 1px solid color-mix(in srgb, var(--border-color) 70%, transparent);
  background: var(--bg-elevated);
  font-size: 11px;
  color: var(--text-secondary);
  cursor: pointer;
  transition: all 0.15s ease;
  max-width: 120px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.group-chip:hover {
  border-color: color-mix(in srgb, var(--accent) 42%, var(--border-color));
  color: var(--text-primary);
}
.group-chip.is-empty {
  color: var(--text-muted);
  border-style: dashed;
}

.tag-chips {
  display: inline-flex;
  flex-wrap: wrap;
  gap: 4px;
  max-width: 100%;
  cursor: pointer;
}
.tag-chip {
  display: inline-flex;
  padding: 1px 7px;
  border-radius: 4px;
  background: color-mix(in srgb, var(--accent) 12%, var(--bg-elevated));
  color: color-mix(in srgb, var(--accent) 78%, var(--text-primary));
  border: 1px solid color-mix(in srgb, var(--accent) 28%, var(--border-color));
  font-size: 11px;
  letter-spacing: 0.02em;
}
.tag-chip.is-empty {
  background: transparent;
  color: var(--text-muted);
  border: 1px dashed color-mix(in srgb, var(--border-color) 70%, transparent);
}

.op-actions {
  display: inline-flex;
  align-items: center;
  gap: 6px;
}
/* Element Plus 给相邻按钮加了 margin-left:12px，5 个按钮会额外吃掉 48px，
   叠加 flex gap 后总宽 212px > 单元格可用 190px，末尾的删除按钮会被
   .cell 的 overflow:hidden 裁掉一半（既显示不全也点不到）。这里必须清零。 */
.op-actions :deep(.el-button + .el-button) {
  margin-left: 0;
}
.op-btn {
  border-radius: 999px;
  border: 1px solid color-mix(in srgb, var(--border-color) 72%, transparent);
  background: color-mix(in srgb, var(--bg-elevated) 90%, transparent);
  color: var(--text-secondary);
  transition: all 0.16s ease;
}
.op-btn:hover {
  color: var(--text-primary);
  border-color: color-mix(in srgb, var(--accent) 38%, var(--border-color));
  background: color-mix(in srgb, var(--accent) 12%, var(--bg-elevated));
  transform: translateY(-1px);
  box-shadow: 0 2px 6px color-mix(in srgb, var(--accent) 14%, transparent);
}
.op-btn.danger:hover {
  border-color: color-mix(in srgb, var(--danger) 42%, var(--border-color));
  background: color-mix(in srgb, var(--danger) 14%, var(--bg-elevated));
  color: color-mix(in srgb, var(--danger) 78%, var(--text-primary));
  box-shadow: 0 2px 6px color-mix(in srgb, var(--danger) 14%, transparent);
}

.db-types {
  min-height: 0;
  max-height: min(500px, calc(85vh - 118px));
  display: flex;
  flex-direction: column;
  gap: 7px;
  padding: 8px;
  overflow: hidden;
  border: 1px solid var(--border-color);
  border-radius: 8px;
  background: var(--bg-elevated);
}

.db-types-title-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}
.db-types-title {
  color: var(--text-muted);
  font-size: 11px;
  font-weight: 700;
  letter-spacing: 0.08em;
  text-transform: uppercase;
}
.db-types-count,
.db-group-count {
  color: var(--text-muted);
  font-size: 10px;
  font-variant-numeric: tabular-nums;
}
.db-type-search {
  width: 100%;
  height: 30px;
  box-sizing: border-box;
  padding: 0 9px;
  border: 1px solid var(--border-color);
  border-radius: 7px;
  outline: none;
  background: var(--bg-panel);
  color: var(--text-primary);
  font: inherit;
  font-size: 12px;
}
.db-type-search:focus {
  border-color: color-mix(in srgb, var(--accent) 65%, var(--border-color));
  box-shadow: 0 0 0 2px color-mix(in srgb, var(--accent) 12%, transparent);
}
.db-type-search::placeholder {
  color: var(--text-muted);
}
.db-facet-filters {
  display: flex;
  flex-wrap: wrap;
  gap: 4px;
}
.db-facet-filter {
  min-height: 23px;
  padding: 1px 7px;
  border: 1px solid color-mix(in srgb, var(--border-color) 78%, transparent);
  border-radius: 999px;
  background: var(--bg-panel);
  color: var(--text-secondary);
  cursor: pointer;
  font-size: 10px;
}
.db-facet-filter:hover,
.db-facet-filter.active {
  border-color: color-mix(in srgb, var(--accent) 42%, var(--border-color));
  background: color-mix(in srgb, var(--accent) 11%, var(--bg-panel));
  color: var(--accent);
}
.db-type-groups {
  min-height: 0;
  display: flex;
  flex-direction: column;
  gap: 5px;
  overflow: auto;
}
.db-type-group {
  flex: 0 0 auto;
  overflow: hidden;
  border: 1px solid color-mix(in srgb, var(--border-color) 70%, transparent);
  border-radius: 7px;
  background: color-mix(in srgb, var(--bg-panel) 90%, var(--bg-elevated));
}
.db-group-toggle {
  width: 100%;
  display: flex;
  align-items: center;
  gap: 6px;
  padding: 5px 7px;
  border: none;
  background: transparent;
  color: var(--text-secondary);
  cursor: pointer;
  text-align: left;
  font-size: 11px;
  font-weight: 600;
}
.db-group-toggle:hover {
  background: var(--bg-hover);
  color: var(--text-primary);
}
.db-group-arrow {
  width: 10px;
  text-align: center;
  font-size: 10px;
}
.db-group-name {
  flex: 1;
}
.db-type-list {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(102px, 1fr));
  gap: 3px;
  padding: 4px;
  border-top: 1px solid color-mix(in srgb, var(--border-color) 65%, transparent);
}
.db-type-item {
  min-width: 0;
  min-height: 31px;
  display: flex;
  align-items: center;
  gap: 6px;
  padding: 4px 6px;
  border: 1px solid transparent;
  border-radius: 6px;
  background: transparent;
  color: var(--text-primary);
  cursor: pointer;
  text-align: left;
}
.db-type-item:hover {
  background: var(--bg-hover);
}
.db-type-item.active {
  border-color: color-mix(in srgb, var(--accent) 38%, var(--border-color));
  background: color-mix(in srgb, var(--accent) 12%, var(--bg-panel));
}
.db-type-text {
  min-width: 0;
  flex: 1;
  overflow: hidden;
  font-size: 11px;
  line-height: 1.2;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.db-type-facet {
  flex: 0 0 auto;
  padding: 1px 4px;
  border-radius: 999px;
  background: color-mix(in srgb, var(--accent) 12%, transparent);
  color: color-mix(in srgb, var(--accent) 82%, var(--text-primary));
  font-size: 9px;
  line-height: 1.35;
}
.db-type-empty {
  padding: 20px 8px;
  color: var(--text-muted);
  font-size: 12px;
  text-align: center;
}

.dlg-footer {
  display: flex;
  justify-content: space-between;
  align-items: center;
  width: 100%;
}
.dlg-footer-right {
  display: flex;
  gap: 8px;
}
.dlg-ft-test {
  min-width: 84px;
}

/* 底部按钮样式已在 theme.css .dlg-btn 中统一定义 */

.jdbc-row {
  display: grid;
  grid-template-columns: 1fr auto auto;
  gap: 8px;
  align-items: center;
  width: 100%;
}
.jdbc-row .jdbc-input :deep(.el-input__inner) {
  font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
  font-size: 12px;
}

.ssh-profile-row {
  display: grid;
  grid-template-columns: 1fr auto;
  gap: 8px;
  align-items: center;
  width: 100%;
}

.import-url-dialog :deep(.el-dialog) {
  background: var(--bg-panel);
  border: 1px solid var(--border-color);
  border-radius: 10px;
}
.import-url-dialog :deep(.el-dialog__header),
.import-url-dialog :deep(.el-dialog__body),
.import-url-dialog :deep(.el-dialog__footer) {
  background: var(--bg-panel);
}
.import-url-dialog :deep(.el-dialog__title) {
  color: var(--text-primary);
  font-weight: 600;
}
.import-parsed {
  width: 100%;
  display: grid;
  gap: 4px;
  padding: 10px;
  border-radius: 8px;
  background: var(--bg-elevated);
  border: 1px solid var(--border-color);
  font-size: 12px;
}
.import-parsed > div {
  display: grid;
  grid-template-columns: 60px 1fr;
  gap: 8px;
}
.import-parsed .k {
  color: var(--text-muted);
}
.import-parsed .v {
  color: var(--text-primary);
  word-break: break-all;
  font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
}
.import-error {
  margin-top: 4px;
}

.form-area { border: 1px solid var(--border-color); border-radius: 6px; padding: 8px; background: var(--bg-panel); max-height: min(500px, calc(85vh - 118px)); overflow: auto; }
.inline-two {
  width: 100%;
  display: grid;
  grid-template-columns: 1fr 178px;
  gap: 8px;
}
.inline-two-port {
  display: grid;
  grid-template-columns: auto 1fr;
  align-items: center;
  gap: 6px;
}
.mini-label {
  color: var(--text-secondary);
  font-size: 11px;
}
.form-area :deep(.el-tabs__header) {
  margin-bottom: 7px;
}
.form-area :deep(.el-tabs__item) {
  font-size: 12px;
  height: 30px;
  line-height: 30px;
  padding: 0 12px;
}
.form-area :deep(.el-form-item) {
  margin-bottom: 10px;
}
.form-area :deep(.el-form-item.is-error) {
  margin-bottom: 24px;
}
.form-area :deep(.el-form-item__label) {
  min-height: 30px;
  height: auto;
  line-height: 1.35;
  display: flex;
  align-items: center;
  justify-content: flex-end;
  white-space: normal;
  overflow-wrap: anywhere;
  font-size: 12px;
  padding-right: 8px;
}
.form-area :deep(.el-input__wrapper),
.form-area :deep(.el-select__wrapper) {
  min-height: 30px;
}
.form-area :deep(.el-input__inner) {
  height: 28px;
  line-height: 28px;
}
.form-area :deep(.el-form-item__error) {
  z-index: 2;
  margin-top: 2px;
  padding: 1px 6px;
  border-radius: 4px;
  background: color-mix(in srgb, var(--danger) 8%, var(--bg-panel));
  color: var(--danger);
  font-size: 11px;
  line-height: 16px;
  white-space: normal;
}
.form-area :deep(.el-input-number) {
  height: 30px;
}
.form-area :deep(.el-input-number .el-input__wrapper) {
  min-height: 30px;
}
.form-area :deep(.el-segmented) {
  min-height: 30px;
  padding: 2px;
}
.form-area :deep(.el-segmented__item) {
  min-height: 26px;
  line-height: 26px;
}
:deep(.conn-dialog .dlg-btn),
:deep(.conn-dialog .el-button) {
  min-height: 30px;
  padding: 0 12px;
}
.form-area :deep(.el-input__wrapper),
.form-area :deep(.el-select__wrapper),
.form-area :deep(.el-textarea__inner) {
  background: var(--bg-elevated) !important;
  box-shadow: 0 0 0 1px var(--border-color) inset !important;
}

.table-empty {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  padding: 60px 20px;
}

.table :deep(.db-type-icon) {
  flex-shrink: 0;
}
.form-area :deep(.el-input__inner),
.form-area :deep(.el-textarea__inner),
.form-area :deep(.el-form-item__label) {
  color: var(--text-primary) !important;
}
.conn-tabs :deep(.el-tabs__item) {
  color: var(--text-secondary);
}
.conn-tabs :deep(.el-tabs__item.is-active) {
  color: var(--text-primary);
}

.driver-missing-alert {
  width: 100%;
}
.driver-missing-alert :deep(.el-alert__content) {
  width: 100%;
}
.driver-missing-alert :deep(.el-alert__description) {
  margin-top: 6px;
}

:global(html[data-theme='light']) .page {
  color: var(--text-secondary);
}
:global(html[data-theme='light']) .list-card {
  box-shadow: 0 8px 20px rgba(15, 23, 42, 0.06);
}
:global(html[data-theme='light']) .table :deep(.el-table) {
  --el-table-row-hover-bg-color: #f4f8fd;
}

.color-pick-row {
  display: flex;
  gap: 8px;
  align-items: center;
}
.color-dot {
  width: 20px;
  height: 20px;
  border-radius: 50%;
  border: 2px solid transparent;
  cursor: pointer;
  transition: transform 0.15s ease, box-shadow 0.15s ease;
}
.color-dot:hover {
  transform: scale(1.15);
}
.color-dot.active {
  border-color: var(--text-primary);
  box-shadow: 0 0 0 2px var(--bg-panel), 0 0 0 4px var(--text-primary);
}
.color-dot.empty {
  background: var(--bg-elevated);
  border: 2px dashed var(--border-color);
}
.color-dot.empty.active {
  border-color: var(--text-primary);
}

.conn-color-dot {
  width: 8px;
  height: 8px;
  border-radius: 50%;
  flex-shrink: 0;
}

.driver-props-table {
  width: 100%;
  border: 1px solid color-mix(in srgb, var(--border-color) 60%, transparent);
  border-radius: 6px;
  padding: 6px;
  background: color-mix(in srgb, var(--bg-elevated) 40%, transparent);
}
.dp-header {
  display: grid;
  grid-template-columns: 1fr 1fr 40px;
  gap: 6px;
  font-size: 11px;
  font-weight: 600;
  color: var(--text-muted);
  padding: 0 4px 5px;
  border-bottom: 1px solid color-mix(in srgb, var(--border-color) 40%, transparent);
}
.dp-row {
  display: grid;
  grid-template-columns: 1fr 1fr 40px;
  gap: 6px;
  align-items: center;
  padding: 3px 0;
}
.ai-conn-dialog {
  display: grid;
  gap: 12px;
}
.ai-conn-summary {
  display: grid;
  grid-template-columns: repeat(4, minmax(0, 1fr));
  gap: 8px;
}
.ai-conn-summary > div {
  display: grid;
  gap: 4px;
  padding: 10px;
  border: 1px solid color-mix(in srgb, var(--ai-primary) 24%, var(--border-color));
  border-radius: 8px;
  background: var(--ai-surface);
  min-width: 0;
}
.ai-conn-summary span {
  color: var(--text-muted);
  font-size: 11px;
}
.ai-conn-summary b {
  color: var(--text-primary);
  font-size: 12px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.ai-conn-result {
  margin: 0;
  padding: 12px;
  border: 1px solid var(--ai-border);
  border-radius: 8px;
  background: var(--bg-elevated);
  color: var(--text-primary);
  font-size: 13px;
  line-height: 1.7;
  word-break: break-word;
  max-height: min(52vh, 520px);
  overflow: auto;
}
.ai-conn-result :deep(*) {
  box-sizing: border-box;
}
.ai-conn-result :deep(> :first-child) {
  margin-top: 0;
}
.ai-conn-result :deep(> :last-child) {
  margin-bottom: 0;
}
.ai-conn-result :deep(h1),
.ai-conn-result :deep(h2),
.ai-conn-result :deep(h3),
.ai-conn-result :deep(h4) {
  margin: 14px 0 8px;
  color: var(--text-primary);
  font-weight: 650;
  line-height: 1.35;
}
.ai-conn-result :deep(h1) {
  font-size: 18px;
}
.ai-conn-result :deep(h2) {
  font-size: 16px;
}
.ai-conn-result :deep(h3),
.ai-conn-result :deep(h4) {
  font-size: 14px;
}
.ai-conn-result :deep(p) {
  margin: 8px 0;
}
.ai-conn-result :deep(ul),
.ai-conn-result :deep(ol) {
  margin: 8px 0;
  padding-left: 20px;
}
.ai-conn-result :deep(li) {
  margin: 4px 0;
}
.ai-conn-result :deep(code) {
  padding: 2px 5px;
  border-radius: 4px;
  background: var(--bg-code);
  color: var(--text-primary);
  font-family: ui-monospace, 'Cascadia Code', Consolas, monospace;
  font-size: 12px;
}
.ai-conn-result :deep(pre) {
  margin: 10px 0;
  padding: 10px 12px;
  border: 1px solid color-mix(in srgb, var(--ai-border) 75%, transparent);
  border-radius: 6px;
  background: var(--bg-code);
  overflow-x: auto;
}
.ai-conn-result :deep(pre code) {
  padding: 0;
  background: transparent;
  white-space: pre;
}
.ai-conn-result :deep(blockquote) {
  margin: 10px 0;
  padding: 8px 12px;
  border-left: 3px solid var(--ai-primary);
  background: color-mix(in srgb, var(--ai-surface) 70%, transparent);
  color: var(--text-secondary);
}
.ai-conn-result :deep(table) {
  display: block;
  overflow-x: auto;
  white-space: nowrap;
}
.ai-conn-result :deep(table) {
  width: 100%;
  margin: 10px 0;
  border-collapse: collapse;
  font-size: 12px;
}
.ai-conn-result :deep(th),
.ai-conn-result :deep(td) {
  padding: 6px 8px;
  border: 1px solid var(--border-color);
  text-align: left;
  vertical-align: top;
}
.ai-conn-result :deep(th) {
  background: var(--bg-panel);
  font-weight: 600;
}
@media (max-width: 820px) {
  .dialog-body {
    grid-template-columns: minmax(0, 1fr);
    overflow: auto;
  }
  .db-types {
    max-height: min(250px, 34vh);
  }
  .db-type-list {
    grid-template-columns: repeat(auto-fit, minmax(116px, 1fr));
  }
}
@media (max-width: 760px) {
  .dlg-hd {
    align-items: flex-start;
    flex-direction: column;
  }
  .ai-conn-summary {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }
}
@media (max-width: 520px) {
  .ai-conn-summary {
    grid-template-columns: 1fr;
  }
}

.conn-context-menu {
  position: fixed;
  z-index: 5000;
  min-width: 200px;
  padding: 4px;
  border-radius: 8px;
  background: var(--bg-elevated);
  border: 1px solid var(--border-color);
  box-shadow: 0 16px 32px rgba(0, 0, 0, 0.28);
  user-select: none;
  animation: conn-ctx-fade 0.12s ease;
}
@keyframes conn-ctx-fade {
  from { opacity: 0; transform: translateY(-4px); }
  to { opacity: 1; transform: translateY(0); }
}
.conn-context-menu .ctx-item {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 5px 10px;
  border-radius: 5px;
  font-size: 12px;
  line-height: 1.4;
  color: var(--text-primary);
  cursor: pointer;
}
.conn-context-menu .ctx-item:hover {
  background: color-mix(in srgb, var(--accent) 18%, var(--bg-hover));
  color: var(--text-primary);
}
.conn-context-menu .ctx-item.is-danger {
  color: color-mix(in srgb, var(--danger) 78%, var(--text-primary));
}
.conn-context-menu .ctx-item.is-danger:hover {
  background: color-mix(in srgb, var(--danger) 20%, var(--bg-hover));
  color: color-mix(in srgb, var(--danger) 92%, #fff);
}
.conn-context-menu .ctx-item-icon {
  flex-shrink: 0;
  color: var(--text-secondary);
  width: 16px;
  display: flex;
  align-items: center;
  justify-content: center;
}
.conn-context-menu .ctx-item-label {
  flex: 1;
  min-width: 0;
}
.conn-context-menu .ctx-divider {
  height: 1px;
  margin: 4px 6px;
  background: color-mix(in srgb, var(--border-color) 70%, transparent);
}
.form-hint {
  margin-top: 4px;
  font-size: 12px;
  color: var(--text-muted);
  line-height: 1.4;
}
</style>
