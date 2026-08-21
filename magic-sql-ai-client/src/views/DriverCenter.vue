<template>
  <div class="page driver-center-page">
    <!-- LEFT PANEL -->
    <div class="driver-list-panel">
      <div class="list-header">
        <h2>{{ translateOr('driverCenter.title', '驱动中心') }}</h2>
        <span class="driver-count">{{ translateOrWith('driverCenter.availableCount', `${installedCount}/${activeDrivers.length} 可用`, { installed: installedCount, total: activeDrivers.length }) }}</span>
      </div>

      <div class="list-toolbar">
        <el-input
          v-model="searchText"
          :placeholder="translateOr('driverCenter.searchPlaceholder', '搜索名称 / ID / 类名 / 描述 / 分类...')"
          clearable
          class="search-input"
        >
          <template #prefix>
            <el-icon><Search /></el-icon>
          </template>
        </el-input>
        <el-select v-model="sortBy" size="default" class="sort-select" :placeholder="translateOr('driverCenter.sortPlaceholder', '排序')">
          <el-option :label="translateOr('driverCenter.sortRecommended', '常用优先')" value="recommended" />
          <el-option :label="translateOr('driverCenter.sortName', '按名称')" value="name" />
          <el-option :label="translateOr('driverCenter.sortStatus', '按状态')" value="status" />
          <el-option :label="translateOr('driverCenter.sortCategory', '按分类')" value="category" />
        </el-select>
        <el-button
          class="domestic-filter"
          :type="domesticOnly ? 'primary' : 'default'"
          :aria-pressed="domesticOnly"
          @click="domesticOnly = !domesticOnly"
        >国产</el-button>
        <el-button @click="onShowDownloadConfig">下载源设置</el-button>
        <el-button @click="onShowDownloadHistory">下载历史</el-button>
        <el-button type="primary" @click="onCreateDriver"><DIcon name="create" :size="14" class="btn-icon" /> {{ translateOr('driverCenter.createDriver', '新建驱动') }}</el-button>
      </div>

      <div v-if="hasDegradedCatalog" class="catalog-stale-warning" role="status">
        当前后端驱动目录尚未同步向量库；兼容卡片仅用于浏览，请重启当前版本后端完成目录播种。
      </div>

      <div class="category-tabs">
        <button
          v-for="cat in availableCategories"
          :key="cat.key"
          class="cat-tab"
          :class="{ active: activeCategory === cat.key }"
          @click="selectCategory(cat.key)"
        >
          {{ cat.label }}
          <span class="cat-count">{{ cat.count }}</span>
        </button>
      </div>

      <div class="driver-card-grid">
        <div
          v-for="d in filteredDrivers"
          :key="d.id"
          class="driver-card"
          :class="{ active: selectedId === d.id }"
          @click="selectedId = d.id"
        >
          <DbIcon :db-type="d.id" :icon-key="driverPresentation(d).iconKey" :size="28" class="card-db-icon" />
          <div class="card-body">
            <div class="card-title">
              <span class="card-name">{{ d.name }}</span>
              <span v-if="isDomesticDriver(d)" class="db-type-facet" data-facet="domestic">国产</span>
              <el-tag size="small" :type="driverStatusType(d)">
                {{ driverStatusLabel(d) }}
              </el-tag>
            </div>
            <div class="card-meta">
              <span>{{ driverCategoryLabel(d) }}</span>
            </div>
            <div class="card-driver-class">{{ d.runtimeKind === 'NATIVE' ? '后端内置 Native 客户端' : d.driverClass }}</div>
            <div class="card-desc">{{ d.description }}</div>
          </div>
        </div>

        <div v-if="filteredDrivers.length === 0" class="empty-list">
          <el-icon :size="32"><Search /></el-icon>
          <p>{{ translateOr('driverCenter.noMatch', '没有匹配的驱动') }}</p>
        </div>
      </div>
    </div>

    <!-- RIGHT PANEL -->
    <div v-if="selectedDriver" class="driver-detail-panel">
      <div class="detail-header">
        <DbIcon :db-type="selectedDriver.id" :icon-key="driverPresentation(selectedDriver).iconKey" :size="40" class="detail-icon" />
        <div class="detail-title-area">
          <h3>{{ selectedDriver.name }}</h3>
          <div class="detail-tags">
            <el-tag :type="driverStatusType(selectedDriver)" size="small">
              {{ driverStatusLabel(selectedDriver) }}
            </el-tag>
            <span v-if="isDomesticDriver(selectedDriver)" class="db-type-facet" data-facet="domestic">国产</span>
            <el-tag v-if="selectedDriver.runtimeKind === 'NATIVE'" type="info" size="small">Native</el-tag>
            <el-tag v-if="selectedDriver.embedded" type="info" size="small">{{ translateOr('driverCenter.tagEmbedded', '内嵌') }}</el-tag>
            <el-tag v-if="isPromotedDriver(selectedDriver)" type="warning" size="small">{{ translateOr('driverCenter.tagPromoted', '推荐') }}</el-tag>
            <el-tag v-if="selectedDriver.custom" size="small">{{ translateOr('driverCenter.tagCustom', '自定义') }}</el-tag>
          </div>
        </div>
      </div>

      <el-tabs v-model="detailTab" class="detail-tabs">
        <!-- 基本信息 -->
        <el-tab-pane :label="translateOr('driverCenter.tabBasic', '基本信息')" name="basic">
          <div class="info-grid">
            <div class="info-row">
              <span class="info-label">{{ selectedDriver.runtimeKind === 'NATIVE' ? '运行时' : translateOr('driverCenter.labelDriverClass', '驱动类名') }}</span>
              <div class="info-value-row">
                <code class="info-value mono flex-1">{{ selectedDriver.runtimeKind === 'NATIVE' ? '后端内置 Native 客户端' : selectedDriver.driverClass }}</code>
                <el-button v-if="selectedDriver.runtimeKind !== 'NATIVE'" size="small" link @click="copyText(selectedDriver.driverClass, translateOr('driverCenter.labelDriverClass', '驱动类名'))"><DIcon name="row_copy" :size="14" class="btn-icon" /></el-button>
              </div>
            </div>
            <div class="info-row">
              <span class="info-label">{{ translateOr('driverCenter.labelSampleUrl', '示例 URL') }}</span>
              <div class="info-value-row">
                <code class="info-value mono url-value flex-1">{{ selectedDriver.sampleUrl }}</code>
                <el-button size="small" link @click="copyText(selectedDriver.sampleUrl, translateOr('driverCenter.labelSampleUrl', '示例 URL'))"><DIcon name="row_copy" :size="14" class="btn-icon" /></el-button>
              </div>
            </div>
            <div class="info-row">
              <span class="info-label">{{ translateOr('driverCenter.labelDefaultPort', '默认端口') }}</span>
              <span class="info-value">{{ selectedDriver.defaultPort || '—' }}</span>
            </div>
            <div class="info-row">
              <span class="info-label">{{ translateOr('driverCenter.labelDefaultDatabase', '默认数据库') }}</span>
              <span class="info-value">{{ selectedDriver.defaultDatabase || '—' }}</span>
            </div>
            <div class="info-row">
              <span class="info-label">{{ translateOr('driverCenter.labelDefaultUser', '默认用户') }}</span>
              <span class="info-value">{{ selectedDriver.defaultUser || '—' }}</span>
            </div>
            <div class="info-row">
              <span class="info-label">{{ translateOr('driverCenter.labelDriverId', '驱动 ID') }}</span>
              <span class="info-value mono">{{ selectedDriver.id }}</span>
            </div>
            <div class="info-row">
              <span class="info-label">Provider</span>
              <span class="info-value">{{ selectedDriver.providerId }}</span>
            </div>
            <div class="info-row">
              <span class="info-label">{{ translateOr('driverCenter.labelCategory', '分类') }}</span>
              <span class="info-value option-tags">
                <el-tag size="small">{{ driverCategoryLabel(selectedDriver) }}</el-tag>
              </span>
            </div>
            <div class="info-row">
              <span class="info-label">{{ translateOr('driverCenter.labelDescription', '描述') }}</span>
              <span class="info-value desc-value">{{ selectedDriver.description }}</span>
            </div>
            <div v-if="selectedDriver.webUrl" class="info-row">
              <span class="info-label">{{ translateOr('driverCenter.labelWebsite', '官网') }}</span>
              <a class="info-value link" href="#" @click.prevent="openExternal(selectedDriver.webUrl)">{{ selectedDriver.webUrl }}</a>
            </div>
            <div class="info-row">
              <span class="info-label">{{ translateOr('driverCenter.labelOptions', '选项') }}</span>
              <div class="info-value option-tags">
                <el-tag v-if="selectedDriver.embedded" size="small" type="info">{{ translateOr('driverCenter.checkEmbedded', '嵌入式') }}</el-tag>
                <el-tag v-if="selectedDriver.anonymousAccess" size="small" type="info">{{ translateOr('driverCenter.tagAnonymousAccess', '匿名访问') }}</el-tag>
                <el-tag v-if="selectedDriver.allowsEmptyPassword" size="small" type="info">{{ translateOr('driverCenter.tagAllowsEmptyPassword', '允许空密码') }}</el-tag>
                <el-tag v-if="selectedDriver.threadSafe" size="small" type="success">{{ translateOr('driverCenter.tagThreadSafe', '线程安全') }}</el-tag>
                <el-tag v-if="!selectedDriver.instantiable" size="small" type="warning">{{ translateOr('driverCenter.tagLegacyInstantiation', '旧版实例化') }}</el-tag>
                <el-tag v-if="selectedDriver.propagateDriverProperties" size="small" type="info">{{ translateOr('driverCenter.tagPropagateProps', '传播属性') }}</el-tag>
                <span v-if="!selectedDriver.embedded && !selectedDriver.anonymousAccess && !selectedDriver.allowsEmptyPassword && selectedDriver.threadSafe && selectedDriver.instantiable && !selectedDriver.propagateDriverProperties" class="no-props">{{ translateOr('driverCenter.tagDefaultOptions', '默认选项') }}</span>
              </div>
            </div>
          </div>
        </el-tab-pane>

        <!-- 驱动库 -->
        <el-tab-pane :label="translateOr('driverCenter.tabLibraries', '驱动库')" name="libraries">
          <el-table :data="selectedDriver.libraries" size="small" border class="lib-table library-main-table">
            <el-table-column label="驱动库信息" min-width="230">
              <template #default="{ row }">
                <div class="library-info">
                  <strong class="library-name" :title="row.name">{{ row.name }}</strong>
                  <div class="library-meta">
                    <el-tag size="small" :type="row.type === 'maven' ? 'primary' : 'info'">
                      {{ row.type === 'maven' ? translateOr('driverCenter.libTypeMaven', 'Maven') : translateOr('driverCenter.libTypeJar', 'JAR') }}
                    </el-tag>
                    <span v-if="row.version" class="library-version">{{ row.version }}</span>
                    <span v-if="row.size" class="library-size">{{ row.size }}</span>
                  </div>
                </div>
              </template>
            </el-table-column>
            <el-table-column :label="translateOr('driverCenter.colStatusProgress', '状态 / 进度')" min-width="130" align="center">
              <template #default="{ row, $index }">
                <div class="library-task-status">
                  <el-tag size="small" :type="libStatusType(row.status)">
                    {{ libStatusLabel(row.status) }}
                  </el-tag>
                  <template v-if="getLibraryDownloadTask(selectedDriver.id, $index)">
                    <span class="library-task-step">
                      {{ driverDownloadStepLabel(getLibraryDownloadTask(selectedDriver.id, $index)?.currentStep) }}
                    </span>
                    <el-progress
                      v-if="isDriverTaskActive(getLibraryDownloadTask(selectedDriver.id, $index))"
                      class="library-task-progress"
                      :percentage="getLibraryDownloadTask(selectedDriver.id, $index)?.progress ?? 0"
                      :indeterminate="getLibraryDownloadTask(selectedDriver.id, $index)?.progress == null"
                      :show-text="getLibraryDownloadTask(selectedDriver.id, $index)?.progress != null"
                      :stroke-width="5"
                    />
                    <span v-if="driverDownloadByteSummary(getLibraryDownloadTask(selectedDriver.id, $index))" class="library-task-bytes">
                      {{ driverDownloadByteSummary(getLibraryDownloadTask(selectedDriver.id, $index)) }}
                    </span>
                    <details class="library-task-details">
                      <summary>诊断信息</summary>
                      <div v-if="getLibraryDownloadTask(selectedDriver.id, $index)?.speedBytesPerSecond != null">
                        速度：{{ formatDriverDownloadBytes(getLibraryDownloadTask(selectedDriver.id, $index)?.speedBytesPerSecond) }}/s
                      </div>
                      <div v-if="getLibraryDownloadTask(selectedDriver.id, $index)?.actualSource">
                        实际源：{{ getLibraryDownloadTask(selectedDriver.id, $index)?.actualSource }}
                      </div>
                      <div class="library-task-flags">
                        <el-tag v-if="hasDriverFallback(getLibraryDownloadTask(selectedDriver.id, $index))" size="small" type="warning">已回退</el-tag>
                        <el-tag v-if="hasDriverCircuitOpen(getLibraryDownloadTask(selectedDriver.id, $index))" size="small" type="danger">熔断跳过</el-tag>
                        <el-tag v-if="getLibraryDownloadTask(selectedDriver.id, $index)?.verificationStatus" size="small" type="info">
                          校验 {{ getLibraryDownloadTask(selectedDriver.id, $index)?.verificationStatus }}
                        </el-tag>
                      </div>
                      <div v-if="getLibraryDownloadTask(selectedDriver.id, $index)?.failureCode" class="library-task-error">
                        {{ getLibraryDownloadTask(selectedDriver.id, $index)?.failureCode }} · {{ getLibraryDownloadTask(selectedDriver.id, $index)?.errorMessage }}
                      </div>
                      <template v-if="hasDriverTaskDetails(getLibraryDownloadTask(selectedDriver.id, $index))">
                        <div>expected SHA：{{ driverTaskShaSummary(getLibraryDownloadTask(selectedDriver.id, $index)?.expectedSha256) }}</div>
                        <div>actual SHA：{{ driverTaskShaSummary(getLibraryDownloadTask(selectedDriver.id, $index)?.actualSha256) }}</div>
                        <div v-for="(attempt, attemptIndex) in getLibraryDownloadTask(selectedDriver.id, $index)?.sourceAttemptHistory || []" :key="attemptIndex">
                          {{ attempt.repositoryId || 'unknown' }} · {{ attempt.category || 'unknown' }} · {{ attempt.success ? '成功' : '失败' }} · {{ attempt.origin || 'unknown' }}
                        </div>
                      </template>
                    </details>
                  </template>
                </div>
              </template>
            </el-table-column>
            <el-table-column :label="translateOr('driverCenter.colActions', '操作')" min-width="110" align="center">
              <template #default="{ row, $index }">
                <span v-if="isBundledDriver(selectedDriver)">内置</span>
                <template v-else-if="!selectedDriver.degradedCatalog">
                  <span v-if="isLocalUploadOnly(selectedDriver, row)" class="local-upload-only">仅支持本地上传</span>
                  <el-button
                    v-if="canDownloadLib(selectedDriver, row) && !isDriverTaskActive(getLibraryDownloadTask(selectedDriver.id, $index))"
                    size="small" type="primary" link
                    @click="onDownloadLib($index)"
                  >{{ translateOr('driverCenter.btnDownloadInstall', '下载并安装') }}</el-button>
                  <el-button
                    v-if="isDriverTaskActive(getLibraryDownloadTask(selectedDriver.id, $index))"
                    size="small" type="warning" link disabled
                  ><el-icon class="btn-icon"><Loading /></el-icon>下载中</el-button>
                  <el-button
                    v-if="isDriverTaskActive(getLibraryDownloadTask(selectedDriver.id, $index)) && getLibraryDownloadTask(selectedDriver.id, $index)?.cancelable"
                    size="small" type="warning" link
                    @click="onCancelDownload(getLibraryDownloadTask(selectedDriver.id, $index))"
                  >{{ translateOr('driverCenter.btnCancel', '取消') }}</el-button>
                  <el-button
                    v-if="getLibraryDownloadTask(selectedDriver.id, $index)?.status === 'FAILED' && getLibraryDownloadTask(selectedDriver.id, $index)?.recoverable"
                    size="small" type="primary" link
                    @click="onRetryDownload(getLibraryDownloadTask(selectedDriver.id, $index))"
                  >重试</el-button>
                  <el-button
                    v-if="canImportOfflinePackage(selectedDriver, row)" size="small" type="primary" link
                    :loading="uploadingOfflinePackage && offlineZipTargetIndex === $index"
                    :disabled="uploadingOfflinePackage" @click="onImportOfflinePackage($index)"
                  >导入离线 ZIP</el-button>
                  <el-button v-if="canUploadJarLib(row)" size="small" type="primary" link @click="onUploadJarFromDetail($index)">
                    {{ translateOr('driverCenter.btnUpload', '上传') }}
                  </el-button>
                  <el-button
                    v-if="row.status === 'installed' && !isDriverTaskActive(getLibraryDownloadTask(selectedDriver.id, $index))"
                    size="small" type="danger" link @click="onRemoveLib($index)"
                  >{{ translateOr('driverCenter.btnRemove', '移除') }}</el-button>
                </template>
              </template>
            </el-table-column>
          </el-table>
        </el-tab-pane>

        <!-- 连接属性 -->
        <el-tab-pane :label="translateOr('driverCenter.tabConnProps', '连接属性')" name="properties">
          <div class="prop-editor">
            <div
              v-for="(value, key) in selectedDriver.connectionProperties"
              :key="key"
              class="prop-row"
            >
              <el-input :model-value="String(key)" disabled size="small" class="prop-key" />
              <span class="prop-eq">=</span>
              <el-input :model-value="String(value)" disabled size="small" class="prop-val" />
            </div>
            <div v-if="!Object.keys(selectedDriver.connectionProperties).length" class="no-props">
              {{ translateOr('driverCenter.noConnProps', '暂无连接属性') }}
            </div>
          </div>
        </el-tab-pane>

        <!-- 高级参数 -->
        <el-tab-pane :label="translateOr('driverCenter.tabDriverParams', '高级参数')" name="parameters">
          <div class="prop-editor">
            <div
              v-for="(value, key) in selectedDriver.driverParameters"
              :key="key"
              class="prop-row"
            >
              <el-input :model-value="String(key)" disabled size="small" class="prop-key" />
              <span class="prop-eq">=</span>
              <el-input :model-value="String(value)" disabled size="small" class="prop-val" />
            </div>
            <div v-if="!selectedDriver.driverParameters || !Object.keys(selectedDriver.driverParameters).length" class="no-props">
              {{ translateOr('driverCenter.noDriverParams', '暂无高级参数') }}
            </div>
          </div>
        </el-tab-pane>
      </el-tabs>

      <div class="detail-actions">
        <el-button v-if="!selectedDriver.degradedCatalog" size="small" @click="onCopyDriver"><DIcon name="row_copy" :size="14" class="btn-icon" /> {{ translateOr('driverCenter.btnCopyDriver', '复制驱动') }}</el-button>
        <el-tag v-if="selectedDriver.distribution === 'MANUAL_ONLY'" type="warning" size="small">
          仅支持手动上传 JAR
        </el-tag>
        <el-button
          v-if="!selectedDriver.degradedCatalog && !isBundledDriver(selectedDriver)"
          size="small" type="primary"
          :disabled="!hasDownloadableMissingLibs"
          :loading="downloadingAll"
          @click="onDownloadAll"
        ><DIcon name="import" :size="14" class="btn-icon" /> {{ translateOr('driverCenter.btnDownloadDriver', '下载驱动') }}</el-button>
        <el-button
          v-if="!selectedDriver.degradedCatalog && !isBundledDriver(selectedDriver)"
          size="small"
          :loading="uploadingJar"
          @click="onUploadJarFromDetail()"
        ><DIcon name="export" :size="14" class="btn-icon" /> {{ translateOr('driverCenter.btnUploadJar', '上传 JAR') }}</el-button>
        <el-button
          v-if="!selectedDriver.degradedCatalog && !isBundledDriver(selectedDriver)"
          size="small"
          @click="onEditDriver"
        ><DIcon name="edit" :size="14" class="btn-icon" /> {{ translateOr('driverCenter.btnEdit', '编辑') }}</el-button>
        <el-button
          v-if="!selectedDriver.degradedCatalog && selectedDriver.custom"
          size="small" type="danger"
          @click="onDeleteDriver"
        ><DIcon name="delete" :size="14" class="btn-icon" /> {{ translateOr('driverCenter.btnDelete', '删除') }}</el-button>
      </div>
    </div>

    <!-- EMPTY STATE -->
    <div v-else class="driver-detail-panel detail-empty">
      <img src="../assets/image/logo.png" alt="MagicDB Studio" class="empty-logo" />
      <p>{{ translateOr('driverCenter.selectDriverHint', '从左侧选择一个驱动查看详情') }}</p>
    </div>

    <!-- EDIT DIALOG (Multi-Tab) -->
    <el-dialog v-model="editDialogVisible" :title="editDialogTitle" width="680px" destroy-on-close>
      <el-tabs v-model="editTab">
        <!-- Tab 1: 设置 -->
        <el-tab-pane :label="translateOr('driverCenter.tabSettings', '设置')" name="settings">
          <el-form :model="editForm" :rules="editRules" ref="editFormRef" label-width="110px" size="default">
            <el-form-item :label="translateOr('driverCenter.formDriverName', '驱动名称')" prop="name">
              <el-input v-model="editForm.name" :placeholder="translateOr('driverCenter.formDriverNamePlaceholder', '如 MySQL 8')" />
            </el-form-item>
            <el-form-item :label="translateOr('driverCenter.formDriverType', '驱动类型')">
              <el-select v-model="editForm.providerId" style="width: 100%">
                <el-option label="Generic" value="generic" />
                <el-option label="MySQL" value="mysql" />
                <el-option label="PostgreSQL" value="postgresql" />
                <el-option label="Oracle" value="oracle" />
                <el-option label="SQL Server" value="sqlserver" />
                <el-option label="SQLite" value="sqlite" />
              </el-select>
            </el-form-item>
            <el-form-item :label="translateOr('driverCenter.labelDriverClass', '驱动类名')" prop="driverClass">
              <div style="display:flex;gap:8px;width:100%">
                <el-input v-model="editForm.driverClass" :placeholder="translateOr('driverCenter.formDriverClassPlaceholder', 'org.postgresql.Driver')" style="flex:1" />
                <el-button size="default" @click="onFindClass" :loading="findingClass">{{ translateOr('driverCenter.btnFindClass', '查找类') }}</el-button>
              </div>
              <el-select
                v-if="foundClasses.length > 0"
                v-model="editForm.driverClass"
                style="width:100%;margin-top:4px"
                :placeholder="translateOr('driverCenter.selectDetectedClass', '选择检测到的驱动类')"
                size="small"
              >
                <el-option v-for="c in foundClasses" :key="c" :label="c" :value="c" />
              </el-select>
            </el-form-item>
            <el-form-item :label="translateOr('driverCenter.formSampleUrl', '示例 URL')">
              <el-input v-model="editForm.sampleUrl" placeholder="jdbc:mysql://${host}:${port}/${database}" />
            </el-form-item>
            <el-row :gutter="12">
              <el-col :span="8">
                <el-form-item :label="translateOr('driverCenter.formDefaultPort', '默认端口')">
                  <el-input v-model="editForm.defaultPort" placeholder="3306" />
                </el-form-item>
              </el-col>
              <el-col :span="8">
                <el-form-item :label="translateOr('driverCenter.formDefaultDatabase', '默认数据库')">
                  <el-input v-model="editForm.defaultDatabase" />
                </el-form-item>
              </el-col>
              <el-col :span="8">
                <el-form-item :label="translateOr('driverCenter.formDefaultUser', '默认用户')">
                  <el-input v-model="editForm.defaultUser" />
                </el-form-item>
              </el-col>
            </el-row>
            <el-form-item :label="translateOr('driverCenter.formCategory', '分类')">
              <el-select v-model="editForm.category" style="width: 100%">
                <el-option v-for="c in editCategories" :key="c.key" :label="c.label" :value="c.key" />
              </el-select>
            </el-form-item>
            <el-form-item :label="translateOr('driverCenter.formDescription', '描述')">
              <el-input v-model="editForm.description" type="textarea" :rows="2" />
            </el-form-item>
            <el-form-item :label="translateOr('driverCenter.formWebsite', '官网')">
              <el-input v-model="editForm.webUrl" />
            </el-form-item>
            <el-form-item :label="translateOr('driverCenter.formDriverId', '驱动 ID')" v-if="editingId">
              <el-input :model-value="editingId" disabled />
            </el-form-item>
            <el-divider content-position="left">{{ translateOr('driverCenter.dividerAdvanced', '高级选项') }}</el-divider>
            <div class="checkbox-row">
              <el-checkbox v-model="editForm.embedded">{{ translateOr('driverCenter.checkEmbedded', '嵌入式') }}</el-checkbox>
              <el-checkbox v-model="editForm.anonymousAccess">{{ translateOr('driverCenter.checkAnonymousAccess', '匿名访问') }}</el-checkbox>
              <el-checkbox v-model="editForm.allowsEmptyPassword">{{ translateOr('driverCenter.checkAllowsEmptyPassword', '允许空密码') }}</el-checkbox>
              <el-checkbox v-model="editForm.propagateDriverProperties">{{ translateOr('driverCenter.checkPropagateDriverProperties', '传播驱动属性') }}</el-checkbox>
              <el-checkbox v-model="editForm.threadSafe">{{ translateOr('driverCenter.checkThreadSafe', '线程安全') }}</el-checkbox>
              <el-checkbox v-model="editForm.nonInstantiable">{{ translateOr('driverCenter.checkNonInstantiable', '使用旧版实例化') }}</el-checkbox>
            </div>
          </el-form>
        </el-tab-pane>

        <!-- Tab 2: 驱动库 -->
        <el-tab-pane :label="translateOr('driverCenter.tabLibraries', '驱动库')" name="libraries">
          <div class="edit-lib-layout">
            <el-table :data="editForm.libraries" size="small" border class="lib-table" style="flex:1" highlight-current-row @current-change="(row: any) => editLibSelected = row ? editForm.libraries.indexOf(row) : -1">
              <el-table-column prop="name" :label="translateOr('driverCenter.colName', '名称')" min-width="140" show-overflow-tooltip />
              <el-table-column prop="type" :label="translateOr('driverCenter.colType', '类型')" width="70" align="center">
                <template #default="{ row }">
                  <el-tag size="small" :type="row.type === 'maven' ? 'primary' : 'info'">
                    {{ row.type === 'maven' ? translateOr('driverCenter.libTypeMaven', 'Maven') : translateOr('driverCenter.libTypeJar', 'JAR') }}
                  </el-tag>
                </template>
              </el-table-column>
              <el-table-column prop="version" :label="translateOr('driverCenter.colVersion', '版本')" width="90" align="center" />
              <el-table-column prop="size" :label="translateOr('driverCenter.colSize', '大小')" width="70" align="center" />
              <el-table-column :label="translateOr('driverCenter.colStatus', '状态')" width="110" align="center">
                <template #default="{ row }">
                  <el-tag size="small" :type="libStatusType(row.status)">
                    {{ libStatusLabel(row.status) }}
                  </el-tag>
                </template>
              </el-table-column>
            </el-table>
            <div class="edit-lib-buttons">
              <el-button size="small" @click="onEditAddJar">{{ translateOr('driverCenter.btnAddJar', '上传 JAR') }}</el-button>
              <el-button size="small" @click="editMavenVisible = true">{{ translateOr('driverCenter.btnAddMaven', '添加 Maven') }}</el-button>
              <el-divider />
              <el-button size="small" :disabled="editLibSelected < 0" @click="onEditRemoveLib">{{ translateOr('driverCenter.btnDeleteLib', '删除') }}</el-button>
              <el-button size="small" :disabled="!hasEditDownloadableMissingLibs" @click="onEditUpdateVersion">{{ translateOr('driverCenter.btnUpdateVersion', '更新版本') }}</el-button>
              <el-button size="small" :disabled="editLibSelected < 0" @click="onEditLibDetails">{{ translateOr('driverCenter.btnDetails', '详情') }}</el-button>
            </div>
          </div>
        </el-tab-pane>

        <!-- Tab 3: 连接属性 -->
        <el-tab-pane :label="translateOr('driverCenter.tabConnProps', '连接属性')" name="connProps">
          <div class="prop-editor">
            <div
              v-for="(value, key) in editForm.connectionProperties"
              :key="key"
              class="prop-row"
            >
              <el-input :model-value="String(key)" disabled size="small" class="prop-key" />
              <span class="prop-eq">=</span>
              <el-input :model-value="String(value)" size="small" class="prop-val" @change="(v: string) => onEditPropChange(String(key), v)" />
              <el-button size="small" type="danger" link @click="onEditPropRemove(String(key))"><DIcon name="delete" :size="14" class="btn-icon" /></el-button>
            </div>
            <div class="prop-row prop-add">
              <el-input v-model="editNewPropKey" :placeholder="translateOr('driverCenter.propKeyPlaceholder', '属性名')" size="small" class="prop-key" />
              <span class="prop-eq">=</span>
              <el-input v-model="editNewPropValue" :placeholder="translateOr('driverCenter.propValuePlaceholder', '属性值')" size="small" class="prop-val" />
              <el-button size="small" type="primary" link @click="onEditPropAdd"><DIcon name="create" :size="14" class="btn-icon" /></el-button>
            </div>
          </div>
        </el-tab-pane>

        <!-- Tab 4: 高级参数 -->
        <el-tab-pane :label="translateOr('driverCenter.tabDriverParams', '高级参数')" name="driverParams">
          <div class="prop-editor">
            <div
              v-for="(value, key) in editForm.driverParameters"
              :key="key"
              class="prop-row"
            >
              <el-input :model-value="String(key)" disabled size="small" class="prop-key" />
              <span class="prop-eq">=</span>
              <el-input :model-value="String(value)" size="small" class="prop-val" @change="(v: string) => onEditParamChange(String(key), v)" />
              <el-button size="small" type="danger" link @click="onEditParamRemove(String(key))"><DIcon name="delete" :size="14" class="btn-icon" /></el-button>
            </div>
            <div class="prop-row prop-add">
              <el-input v-model="editNewParamKey" placeholder="参数名" size="small" class="prop-key" />
              <span class="prop-eq">=</span>
              <el-input v-model="editNewParamValue" placeholder="参数值" size="small" class="prop-val" />
              <el-button size="small" type="primary" link @click="onEditParamAdd"><DIcon name="create" :size="14" class="btn-icon" /></el-button>
            </div>
          </div>
        </el-tab-pane>
      </el-tabs>
      <template #footer>
        <div class="dlg-footer">
          <el-button v-if="editingId && !editForm.custom" class="dlg-btn" @click="onResetDefaults">重置为默认值</el-button>
          <div v-else></div>
          <div class="dlg-footer-right">
            <el-button class="dlg-btn" @click="editDialogVisible = false">取消</el-button>
            <el-button type="primary" class="dlg-btn" @click="onSaveEdit">保存</el-button>
          </div>
        </div>
      </template>
    </el-dialog>

    <!-- MAVEN DIALOG -->
    <el-dialog v-model="editMavenVisible" title="添加 Maven 依赖" width="480px" destroy-on-close>
      <el-form label-width="100px" size="default">
        <el-form-item label="Maven 坐标">
          <el-input v-model="mavenCoords" placeholder="groupId:artifactId:version" />
        </el-form-item>
        <el-form-item>
          <div class="maven-hint">
            格式示例：<code>mysql:mysql-connector-java:8.0.33</code><br />
            或 Gradle 风格：<code>com.google.guava:guava:32.1.3-jre</code>
          </div>
        </el-form-item>
      </el-form>
      <template #footer>
        <div class="dlg-footer">
          <div></div>
          <div class="dlg-footer-right">
            <el-button class="dlg-btn" @click="editMavenVisible = false">取消</el-button>
            <el-button type="primary" class="dlg-btn" @click="onEditAddMaven">添加</el-button>
          </div>
        </div>
      </template>
    </el-dialog>

    <!-- LIB DETAILS DIALOG -->
    <el-dialog v-model="libDetailVisible" title="库文件详情" width="460px" destroy-on-close>
      <div v-if="libDetailData" class="info-grid">
        <div class="info-row"><span class="info-label">名称</span><span class="info-value">{{ libDetailData.name }}</span></div>
        <div class="info-row"><span class="info-label">类型</span><span class="info-value">{{ libDetailData.type === 'maven' ? 'Maven Artifact' : 'JAR File' }}</span></div>
        <div class="info-row"><span class="info-label">版本</span><span class="info-value">{{ libDetailData.version }}</span></div>
        <div class="info-row"><span class="info-label">大小</span><span class="info-value">{{ libDetailData.size }}</span></div>
        <div class="info-row"><span class="info-label">状态</span><span class="info-value">{{ libStatusLabel(libDetailData.status) }}</span></div>
        <div v-if="libDetailData.mavenCoords" class="info-row"><span class="info-label">Maven 坐标</span><code class="info-value mono">{{ libDetailData.mavenCoords }}</code></div>
        <div v-if="libDetailData.path" class="info-row"><span class="info-label">路径</span><code class="info-value mono">{{ libDetailData.path }}</code></div>
        <template v-if="libDetailData.files?.length">
          <div v-for="file in libDetailData.files" :key="file.path" class="info-row">
            <span class="info-label">文件</span>
            <div class="info-value file-detail">
              <code class="mono">{{ file.name }}</code>
              <span>{{ file.size }}</span>
              <code v-if="file.sha256" class="mono checksum">{{ file.sha256 }}</code>
            </div>
          </div>
        </template>
      </div>
      <template #footer>
        <div class="dlg-footer">
          <div></div>
          <div class="dlg-footer-right">
            <el-button class="dlg-btn" @click="libDetailVisible = false">关闭</el-button>
          </div>
        </div>
      </template>
    </el-dialog>

    <el-dialog v-model="downloadConfigVisible" title="驱动下载源设置" width="620px" destroy-on-close>
      <el-form label-width="110px" v-loading="downloadConfigLoading">
        <el-form-item label="区域策略">
          <el-select v-model="downloadConfigForm.mode" style="width: 100%">
            <el-option label="中国大陆（CNB → 阿里 → Central）" value="CHINA" />
            <el-option label="国际（Central → CNB → 阿里）" value="INTERNATIONAL" />
            <el-option label="自定义 HTTPS（custom → 其余）" value="CUSTOM" />
          </el-select>
        </el-form-item>
        <el-form-item v-if="downloadConfigForm.mode === 'CUSTOM'" label="自定义 HTTPS">
          <el-input v-model="downloadConfigForm.customUrl" placeholder="https://packages.example.com/maven" />
        </el-form-item>
        <el-form-item label="实际顺序">
          <div class="download-config-list">
            <code v-for="repository in downloadConfigResolvedRepositories" :key="repository">{{ repository }}</code>
          </div>
        </el-form-item>
        <el-form-item label="存储目录"><code>{{ downloadConfigStorageDirectory || '—' }}</code></el-form-item>
        <div class="maven-hint">下载沿用系统网络代理；客户端不会读取或保存 CNB 发布凭据，所有下载源必须为 HTTPS。</div>
      </el-form>
      <template #footer>
        <el-button @click="downloadConfigVisible = false">取消</el-button>
        <el-button type="primary" :loading="downloadConfigSaving" @click="onSaveDownloadConfig">保存</el-button>
      </template>
    </el-dialog>

    <el-dialog v-model="downloadHistoryVisible" title="驱动下载历史" width="900px" destroy-on-close>
      <el-table :data="downloadHistory" v-loading="downloadHistoryLoading" size="small" border>
        <el-table-column prop="libraryName" label="驱动库" min-width="150" />
        <el-table-column prop="status" label="状态" width="100" />
        <el-table-column prop="currentStep" label="阶段" width="100" />
        <el-table-column prop="actualSource" label="实际源" min-width="160" show-overflow-tooltip />
        <el-table-column prop="verificationStatus" label="校验" width="90" />
        <el-table-column prop="failureCode" label="失败码" width="130" show-overflow-tooltip />
        <el-table-column prop="updateTime" label="更新时间" width="170" />
      </el-table>
    </el-dialog>

    <input
      ref="offlineZipInputRef"
      class="hidden-file-input"
      type="file"
      accept=".zip,application/zip"
      @change="onOfflineZipSelected"
    />
    <input
      ref="jarInputRef"
      class="hidden-file-input"
      type="file"
      accept=".jar,application/java-archive"
      @change="onJarFileSelected"
    />
  </div>
</template>

<script setup lang="ts">
import { ref, reactive, computed, onMounted, onUnmounted, watch } from 'vue'
import { useRoute } from 'vue-router'
import { ElMessage, ElMessageBox, type FormInstance, type FormRules } from 'element-plus'
import { translateOr, translateOrWith } from '../utils/i18nText'
import { Search, Loading } from '@element-plus/icons-vue'
import DIcon from '../components/DIcon.vue'
import DbIcon from '../components/DbIcon.vue'
import { openExternal } from '../utils/openExternal'
import { invalidateDriverStatusCache } from '../composables/useDriverInstallStatus'
import {
  DATABASE_PRIMARY_CATEGORY_ORDER,
  getDatabasePrimaryCategoryLabel,
  resolveDatabasePresentation,
  type DatabasePresentation,
  type DatabasePrimaryCategory,
} from '../catalog/databasePresentation'
import {
  getDriverList, getDriverDetail, createDriver as apiCreateDriver, copyDriver as apiCopyDriver, updateDriver as apiUpdateDriver,
  deleteDriver as apiDeleteDriver, removeDriverLib, uploadDriverJar, importDriverOfflinePackage,
  resetDriverToDefault, findDriverClasses,
  createDriverDownloadTask, cancelDriverDownloadTask, retryDriverDownloadTask, trackDriverDownloadTask,
  listTrackedDriverDownloadTasks, listDriverDownloadTasks, isDriverDownloadTaskTerminal, driverDownloadStepLabel,
  getDriverDownloadConfig, saveDriverDownloadConfig, formatDriverDownloadBytes,
  type DriverInfo, type DriverLibrary, type DriverDownloadTask, type DriverDownloadConfig
} from '../api/driver'

type DriverBrowseCategory = 'all' | 'promoted' | DatabasePrimaryCategory

const browseCategories: readonly { key: DriverBrowseCategory; label: string }[] = [
  { key: 'all', label: '全部' },
  { key: 'promoted', label: '常用' },
  ...DATABASE_PRIMARY_CATEGORY_ORDER.map(key => ({
    key,
    label: getDatabasePrimaryCategoryLabel(key),
  })),
]

const editCategories = DATABASE_PRIMARY_CATEGORY_ORDER.map(key => ({
  key,
  label: getDatabasePrimaryCategoryLabel(key),
}))

const drivers = ref<DriverInfo[]>([])
const selectedId = ref<string | null>(null)
const route = useRoute()
const searchText = ref('')
const activeCategory = ref<DriverBrowseCategory>('all')
const domesticOnly = ref(false)
const detailTab = ref('basic')
const downloadingAll = ref(false)
const uploadingJar = ref(false)
const driverDownloadTasks = ref<Record<string, DriverDownloadTask>>({})
const driverDownloadTaskUnsubscribers = new Map<string, () => void>()
const refreshedDriverDownloadTasks = new Set<string>()
const sortBy = ref<'recommended' | 'name' | 'status' | 'category'>('recommended')
const jarInputRef = ref<HTMLInputElement>()
const jarUploadTarget = ref<'detail' | 'edit'>('detail')
const jarUploadReplaceIndex = ref<number | null>(null)
const offlineZipInputRef = ref<HTMLInputElement>()
const offlineZipTargetIndex = ref<number | null>(null)
const uploadingOfflinePackage = ref(false)
const downloadConfigVisible = ref(false)
const downloadConfigLoading = ref(false)
const downloadConfigSaving = ref(false)
const downloadConfigResolvedRepositories = ref<string[]>([])
const downloadConfigStorageDirectory = ref('')
const downloadConfigForm = reactive<Pick<DriverDownloadConfig, 'mode' | 'customUrl'>>({
  mode: 'CHINA',
  customUrl: null,
})
const downloadHistoryVisible = ref(false)
const downloadHistoryLoading = ref(false)
const downloadHistory = ref<DriverDownloadTask[]>([])

// Edit dialog state
const editDialogVisible = ref(false)
const editDialogTitle = ref('新建驱动')
const editTab = ref('settings')
const editingId = ref<string | null>(null)
const editFormRef = ref<FormInstance>()
const findingClass = ref(false)
const foundClasses = ref<string[]>([])
const editLibSelected = ref(-1)
const editMavenVisible = ref(false)
const mavenCoords = ref('')
const editNewPropKey = ref('')
const editNewPropValue = ref('')
const editNewParamKey = ref('')
const editNewParamValue = ref('')

// Lib detail dialog
const libDetailVisible = ref(false)
const libDetailData = ref<DriverLibrary | null>(null)

interface EditForm {
  name: string
  driverClass: string
  sampleUrl: string
  defaultPort: string
  defaultDatabase: string
  defaultUser: string
  category: string
  description: string
  webUrl: string
  icon: string
  providerId: string
  embedded: boolean
  anonymousAccess: boolean
  allowsEmptyPassword: boolean
  propagateDriverProperties: boolean
  threadSafe: boolean
  nonInstantiable: boolean
  custom: boolean
  libraries: DriverLibrary[]
  connectionProperties: Record<string, string>
  driverParameters: Record<string, string>
}

const editForm = reactive<EditForm>({
  name: '', driverClass: '', sampleUrl: '', defaultPort: '',
  defaultDatabase: '', defaultUser: '', category: 'relational',
  description: '', webUrl: '', icon: 'icon-database',
  providerId: 'generic', embedded: false, anonymousAccess: false,
  allowsEmptyPassword: false, propagateDriverProperties: false,
  threadSafe: true, nonInstantiable: false, custom: true,
  libraries: [], connectionProperties: {}, driverParameters: {}
})

const editRules: FormRules = {
  name: [{ required: true, message: '请输入驱动名称', trigger: 'blur' }],
  driverClass: [{ required: true, message: '请输入驱动类名', trigger: 'blur' }],
}

onMounted(async () => {
  drivers.value = await getDriverList()
  // 支持从连接对话框「去驱动中心安装」跳转过来时预选对应驱动：/driver-center?select=<driverId>
  const preselectId = typeof route.query.select === 'string' ? route.query.select : null
  const preselected = preselectId ? drivers.value.find(d => d.id === preselectId && !d.disabled) : null
  const firstVisibleDriver = [...drivers.value]
    .filter(d => !d.disabled)
    .sort((a, b) => recommendedSortRank(a) - recommendedSortRank(b) || a.name.localeCompare(b.name))[0]
  const target = preselected ?? firstVisibleDriver
  if (target) {
    selectedId.value = target.id
  }
  // 任务恢复可能早于驱动列表返回；列表就绪后重放快照，确保状态标签持续显示“下载中”。
  listTrackedDriverDownloadTasks().forEach(updateDriverDownloadTaskSnapshot)
})

onMounted(() => {
  listTrackedDriverDownloadTasks().forEach(attachDriverDownloadTask)
})

onUnmounted(() => {
  driverDownloadTaskUnsubscribers.forEach(unsubscribe => unsubscribe())
  driverDownloadTaskUnsubscribers.clear()
})

// Computed
const activeDrivers = computed(() => drivers.value.filter(d => !d.disabled))
const hasDegradedCatalog = computed(() => activeDrivers.value.some(driver => driver.degradedCatalog))
const facetDrivers = computed(() => domesticOnly.value
  ? activeDrivers.value.filter(isDomesticDriver)
  : activeDrivers.value)

const availableCategories = computed(() => browseCategories.flatMap(category => {
  const count = facetDrivers.value.filter(driver => driverMatchesCategory(driver, category.key)).length
  return category.key === 'all' || count > 0 ? [{ ...category, count }] : []
}))

const filteredDrivers = computed(() => {
  let list = facetDrivers.value.filter(driver => driverMatchesCategory(driver, activeCategory.value))
  const query = searchText.value.trim().toLocaleLowerCase()
  if (query) {
    list = list.filter(driver => {
      const presentation = driverPresentation(driver)
      const facetLabels = [
        isPromotedDriver(driver) ? '常用 推荐 promoted' : '',
        isDomesticDriver(driver) ? '国产 国内 domestic' : '',
      ]
      return [
        driver.name,
        driver.id,
        driver.driverClass,
        driver.description,
        driver.category,
        driver.primaryCategory,
        presentation.primaryCategory,
        driverCategoryLabel(driver),
        ...presentation.aliases,
        ...facetLabels,
      ].some(value => String(value || '').toLocaleLowerCase().includes(query))
    })
  }

  list = [...list]
  if (sortBy.value === 'recommended') {
    list.sort((a, b) => recommendedSortRank(a) - recommendedSortRank(b) || a.name.localeCompare(b.name))
  } else if (sortBy.value === 'name') {
    list.sort((a, b) => a.name.localeCompare(b.name))
  } else if (sortBy.value === 'status') {
    list.sort((a, b) => {
      const ai = isInstalled(a) ? 0 : 1
      const bi = isInstalled(b) ? 0 : 1
      return ai - bi || a.name.localeCompare(b.name)
    })
  } else if (sortBy.value === 'category') {
    list.sort((a, b) => driverCategoryLabel(a).localeCompare(driverCategoryLabel(b)) || a.name.localeCompare(b.name))
  }
  return list
})

const selectedDriver = computed(() => {
  if (!selectedId.value) return null
  return drivers.value.find(d => d.id === selectedId.value && !d.disabled) || null
})

watch(availableCategories, categories => {
  if (!categories.some(category => category.key === activeCategory.value)) activeCategory.value = 'all'
})

watch(filteredDrivers, visibleDrivers => {
  if (!visibleDrivers.some(driver => driver.id === selectedId.value)) {
    selectedId.value = visibleDrivers[0]?.id ?? null
  }
})

const installedCount = computed(() => activeDrivers.value.filter(d => isInstalled(d)).length)

const hasDownloadableMissingLibs = computed(() => {
  if (!selectedDriver.value) return false
  return selectedDriver.value.libraries.some(lib => canDownloadLib(selectedDriver.value!, lib))
})

const hasEditDownloadableMissingLibs = computed(() => editForm.libraries.some(lib => Boolean(editingId.value && drivers.value.find(item => item.id === editingId.value && canDownloadLib(item, lib)))))

// Helpers
function driverPresentation(driver: DriverInfo): DatabasePresentation {
  return resolveDatabasePresentation(driver.id)
}

function driverPrimaryCategory(driver: DriverInfo): DatabasePrimaryCategory {
  return driver.primaryCategory ?? driverPresentation(driver).primaryCategory
}

function browseCategoryLabel(category: DatabasePrimaryCategory): string {
  return getDatabasePrimaryCategoryLabel(category)
}

function driverCategoryLabel(driver: DriverInfo): string {
  return browseCategoryLabel(driverPrimaryCategory(driver))
}

function isPromotedDriver(driver: DriverInfo): boolean {
  return driver.promoted || driverPresentation(driver).facets.includes('promoted')
}

function isDomesticDriver(driver: DriverInfo): boolean {
  return driverPresentation(driver).facets.includes('domestic')
}

function driverMatchesCategory(driver: DriverInfo, category: DriverBrowseCategory): boolean {
  if (category === 'all') return true
  if (category === 'promoted') return isPromotedDriver(driver)
  return driverPrimaryCategory(driver) === category
}

function selectCategory(category: DriverBrowseCategory) {
  activeCategory.value = category
}

function isBundledDriver(d: DriverInfo) {
  return d.distribution === 'BUNDLED'
}

function isInstalled(d: DriverInfo) {
  return d.availability === 'BUILT_IN' || d.availability === 'INSTALLED'
}

function canDownloadLib(driver: DriverInfo, lib: DriverLibrary) {
  return Boolean(
    !driver.degradedCatalog
    && driver.registryManaged
    && driver.distribution === 'CNB_CURATED'
    && !isBundledDriver(driver)
    && lib.status === 'missing'
    && lib.type === 'maven'
    && lib.mavenCoords?.trim()
  )
}

function persistedLibraryIndex(driver: DriverInfo, library: DriverLibrary) {
  if (library.id == null) return -1
  const matches = driver.libraries
    .map((item, index) => item.id === library.id ? index : -1)
    .filter(index => index >= 0)
  return matches.length === 1 ? matches[0] : -1
}

function hasDuplicateLibraryIds(libraries: DriverLibrary[]) {
  const ids = libraries.map(library => library.id).filter((id): id is number => id != null)
  return new Set(ids).size !== ids.length
}

function isLocalUploadOnly(driver: DriverInfo, lib: DriverLibrary) {
  return Boolean(
    !isBundledDriver(driver)
    && lib.status === 'missing'
    && lib.type === 'maven'
    && lib.mavenCoords?.trim()
    && !canDownloadLib(driver, lib)
  )
}

function canUploadJarLib(lib: DriverLibrary) {
  return lib.status === 'missing' && lib.type === 'jar' && !lib.mavenCoords?.trim()
}

function canImportOfflinePackage(driver: DriverInfo, lib: DriverLibrary) {
  return Boolean(
    !driver.degradedCatalog
    && driver.registryManaged
    && driver.distribution === 'CNB_CURATED'
    && !isBundledDriver(driver)
    && lib.type === 'maven'
  )
}

function recommendedSortRank(d: DriverInfo) {
  const promotedRank = isPromotedDriver(d) ? 0 : 2
  const installedRank = isInstalled(d) ? 0 : 1
  return promotedRank + installedRank
}

function hasActiveTaskForDriver(driverId: string) {
  return Object.values(driverDownloadTasks.value).some(task => task.driverKey === driverId && isDriverTaskActive(task))
}

function driverStatusLabel(d: DriverInfo) {
  if (hasActiveTaskForDriver(d.id)) return '下载中'
  if (d.availability === 'BUILT_IN') return '内置'
  if (d.availability === 'INSTALLED') return '已安装'
  if (d.availability === 'UNKNOWN') return '状态未知'
  return '未安装'
}

function driverStatusType(d: DriverInfo) {
  if (hasActiveTaskForDriver(d.id)) return 'warning'
  if (isInstalled(d)) return 'success'
  if (d.availability === 'UNKNOWN') return 'info'
  return 'warning'
}

function libStatusLabel(status: string) {
  if (status === 'installed') return '已安装'
  if (status === 'available') return '已可用'
  if (status === 'downloading') return '下载中'
  if (status === 'unknown') return '接口不可用'
  return '未安装'
}

function libStatusType(status: string) {
  if (status === 'installed' || status === 'available') return 'success'
  if (status === 'downloading') return 'warning'
  if (status === 'unknown') return 'info'
  return 'danger'
}

function copyText(text: string, label: string) {
  navigator.clipboard.writeText(text).then(() => {
    ElMessage.success(`${label}已复制到剪贴板`)
  }).catch(() => {
    ElMessage.error('复制失败')
  })
}

function driverLibraryTaskKey(driverId: string, libIndex: number, libraryId?: number) {
  return libraryId == null ? `${driverId}:index:${libIndex}` : `${driverId}:id:${libraryId}`
}

function getLibraryDownloadTask(driverId: string, libIndex: number): DriverDownloadTask | undefined {
  const library = drivers.value.find(driver => driver.id === driverId)?.libraries[libIndex]
  if (!library) return undefined
  return driverDownloadTasks.value[driverLibraryTaskKey(driverId, libIndex, library.id)]
}

function taskLibrary(driver: DriverInfo | undefined, task: DriverDownloadTask) {
  if (!driver) return undefined
  if (task.libraryId == null) {
    const library = driver.libraries[task.libraryIndex]
    return library?.id == null ? library : undefined
  }
  const matches = driver.libraries.filter(library => library.id === task.libraryId)
  return matches.length === 1 ? matches[0] : undefined
}

function isDriverTaskActive(task?: DriverDownloadTask): boolean {
  return Boolean(task && !isDriverDownloadTaskTerminal(task.status))
}

function driverDownloadByteSummary(task?: DriverDownloadTask): string {
  if (!task || task.completedUnits == null) return ''
  const completed = formatDriverDownloadBytes(task.completedUnits)
  if (task.totalUnits == null) return `已下载 ${completed}`
  return `${completed} / ${formatDriverDownloadBytes(task.totalUnits)}`
}

function hasDriverFallback(task?: DriverDownloadTask): boolean {
  const attempts = task?.sourceAttemptHistory || []
  return attempts.some(attempt => attempt.success === false) && attempts.some(attempt => attempt.success === true)
}

function hasDriverCircuitOpen(task?: DriverDownloadTask): boolean {
  return (task?.sourceAttemptHistory || []).some(attempt => attempt.category === 'circuit-open')
}

function hasDriverTaskDetails(task?: DriverDownloadTask): boolean {
  return Boolean(task && (
    Object.keys(task.expectedSha256 || {}).length
    || Object.keys(task.actualSha256 || {}).length
    || task.sourceAttemptHistory?.length
  ))
}

function driverTaskShaSummary(values?: Record<string, string>): string {
  const entries = Object.entries(values || {})
  return entries.length ? entries.map(([artifact, sha]) => `${artifact}=${sha}`).join('；') : '—'
}

function attachDriverDownloadTask(task: DriverDownloadTask) {
  updateDriverDownloadTaskSnapshot(task)
  if (driverDownloadTaskUnsubscribers.has(task.taskId)) {
    trackDriverDownloadTask(task)
    return
  }
  const unsubscribe = trackDriverDownloadTask(task, updateDriverDownloadTaskSnapshot)
  driverDownloadTaskUnsubscribers.set(task.taskId, unsubscribe)
}

function updateDriverDownloadTaskSnapshot(task: DriverDownloadTask) {
  driverDownloadTasks.value = {
    ...driverDownloadTasks.value,
    [driverLibraryTaskKey(task.driverKey, task.libraryIndex, task.libraryId)]: task
  }

  const driver = drivers.value.find(item => item.id === task.driverKey)
  const library = taskLibrary(driver, task)
  if (library && isDriverTaskActive(task)) library.status = 'downloading'
  if (library && (task.status === 'FAILED' || task.status === 'CANCELED') && library.status === 'downloading') {
    library.status = 'missing'
  }

  if ((task.status === 'COMPLETED' || task.status === 'COMPLETED_WITH_ERRORS') && !refreshedDriverDownloadTasks.has(task.taskId)) {
    refreshedDriverDownloadTasks.add(task.taskId)
    void refreshDriverAfterDownload(task)
  }
}

async function refreshDriverAfterDownload(task: DriverDownloadTask) {
  try {
    const refreshed = await getDriverDetail(task.driverKey)
    if (!refreshed) return
    invalidateDriverStatusCache()
    const driverIndex = drivers.value.findIndex(item => item.id === task.driverKey)
    if (driverIndex >= 0) drivers.value.splice(driverIndex, 1, refreshed)
    if (editingId.value === task.driverKey) editForm.libraries = refreshed.libraries.map(item => ({ ...item }))
  } catch {
    const driver = drivers.value.find(item => item.id === task.driverKey)
    const library = taskLibrary(driver, task)
    if (library) library.status = 'unknown'
    if (driver) driver.availability = 'UNKNOWN'
  }
}

async function startDriverLibraryDownload(driver: DriverInfo, libIndex: number, announce = true) {
  const lib = driver.libraries[libIndex]
  if (!lib || !canDownloadLib(driver, lib)) {
    if (lib && canUploadJarLib(lib)) onUploadJarFromDetail(libIndex)
    return undefined
  }

  const stableTask = driverDownloadTasks.value[driverLibraryTaskKey(driver.id, libIndex, lib.id)]
  const currentTask = stableTask || (lib.id == null
    ? driverDownloadTasks.value[driverLibraryTaskKey(driver.id, libIndex)]
    : undefined)
  if (isDriverTaskActive(currentTask)) {
    if (announce) ElMessage.info(`${lib.name} 已在后台下载`)
    return currentTask
  }

  lib.status = 'downloading'
  try {
    const task = await createDriverDownloadTask(driver.id, libIndex)
    attachDriverDownloadTask(task)
    if (announce) ElMessage.success(`${lib.name} 已转入后台下载，可离开当前页面`)
    return task
  } catch (error) {
    lib.status = 'missing'
    ElMessage.error(`${lib.name} 下载任务创建失败：${String((error as Error)?.message || error || '未知错误')}`)
    return undefined
  }
}

// Detail panel actions
async function onDownloadLib(libIndex: number) {
  const driver = selectedDriver.value
  if (!driver) return
  await startDriverLibraryDownload(driver, libIndex)
}

async function onCancelDownload(task?: DriverDownloadTask) {
  if (!task?.cancelable || isDriverDownloadTaskTerminal(task.status)) return
  try {
    const canceledTask = await cancelDriverDownloadTask(task.taskId)
    attachDriverDownloadTask(canceledTask)
    ElMessage.success('取消请求已提交，将在安全阶段停止并清理临时文件')
  } catch (error) {
    ElMessage.error(`取消失败：${String((error as Error)?.message || error || '未知错误')}`)
  }
}

async function onRetryDownload(task?: DriverDownloadTask) {
  if (!task?.recoverable || task.status !== 'FAILED') return
  try {
    const retriedTask = await retryDriverDownloadTask(task.taskId)
    attachDriverDownloadTask(retriedTask)
    ElMessage.success('已创建重试任务')
  } catch (error) {
    const detail = error as { message?: unknown; response?: { data?: { message?: unknown } } }
    const message = String(detail.response?.data?.message || detail.message || error || '未知错误')
    if (message.includes('REGISTRY_CHANGED')) {
      ElMessage.error('驱动 Registry 已更新，旧任务不能重试，请重新发起安装')
      return
    }
    ElMessage.error(`重试失败：${message}`)
  }
}

async function onShowDownloadConfig() {
  downloadConfigVisible.value = true
  downloadConfigLoading.value = true
  try {
    const config = await getDriverDownloadConfig()
    downloadConfigForm.mode = config.mode
    downloadConfigForm.customUrl = config.customUrl
    downloadConfigResolvedRepositories.value = config.resolvedRepositories || []
    downloadConfigStorageDirectory.value = config.storageDirectory || ''
  } catch (error) {
    ElMessage.error(`加载下载源配置失败：${String((error as Error)?.message || error || '未知错误')}`)
  } finally {
    downloadConfigLoading.value = false
  }
}

async function onSaveDownloadConfig() {
  if (downloadConfigForm.mode === 'CUSTOM') {
    try {
      const customUrl = new URL(downloadConfigForm.customUrl || '')
      if (customUrl.protocol !== 'https:' || customUrl.username || customUrl.password
        || customUrl.search || customUrl.hash) throw new Error('invalid')
    } catch {
      ElMessage.warning('自定义下载源必须是无凭据、无查询参数的 HTTPS URL')
      return
    }
  }
  downloadConfigSaving.value = true
  try {
    const saved = await saveDriverDownloadConfig({
      mode: downloadConfigForm.mode,
      customUrl: downloadConfigForm.mode === 'CUSTOM' ? downloadConfigForm.customUrl : null,
    })
    downloadConfigResolvedRepositories.value = saved.resolvedRepositories || []
    downloadConfigStorageDirectory.value = saved.storageDirectory || ''
    downloadConfigVisible.value = false
    ElMessage.success('驱动下载源设置已保存')
  } catch (error) {
    ElMessage.error(`保存下载源配置失败：${String((error as Error)?.message || error || '未知错误')}`)
  } finally {
    downloadConfigSaving.value = false
  }
}

async function onShowDownloadHistory() {
  downloadHistoryVisible.value = true
  downloadHistoryLoading.value = true
  try {
    downloadHistory.value = await listDriverDownloadTasks({
      driverKey: selectedDriver.value?.id,
      limit: 50,
    })
  } catch (error) {
    ElMessage.error(`加载下载历史失败：${String((error as Error)?.message || error || '未知错误')}`)
  } finally {
    downloadHistoryLoading.value = false
  }
}

function onImportOfflinePackage(libIndex: number) {
  if (selectedDriver.value?.degradedCatalog) return
  offlineZipTargetIndex.value = libIndex
  offlineZipInputRef.value?.click()
}

async function onOfflineZipSelected(event: Event) {
  const input = event.target as HTMLInputElement
  const file = input.files?.[0]
  input.value = ''
  const driver = selectedDriver.value
  const libIndex = offlineZipTargetIndex.value
  if (!file || !driver || libIndex == null) return
  if (!file.name.toLowerCase().endsWith('.zip')) {
    ElMessage.warning('只支持导入 .zip 离线驱动包')
    return
  }
  uploadingOfflinePackage.value = true
  try {
    const imported = await importDriverOfflinePackage(driver.id, libIndex, file)
    driver.libraries.splice(libIndex, 1, imported)
    driver.availability = 'INSTALLED'
    invalidateDriverStatusCache()
    const refreshed = await getDriverDetail(driver.id).catch(() => undefined)
    if (refreshed) {
      const driverIndex = drivers.value.findIndex(item => item.id === driver.id)
      if (driverIndex >= 0) drivers.value.splice(driverIndex, 1, refreshed)
    }
    ElMessage.success(`${imported.name} 离线包校验、安装并激活成功`)
  } catch (error) {
    ElMessage.error(`离线包导入失败：${String((error as Error)?.message || error || '未知错误')}`)
  } finally {
    uploadingOfflinePackage.value = false
    offlineZipTargetIndex.value = null
  }
}

async function onRemoveLib(libIndex: number) {
  const d = selectedDriver.value
  if (!d || d.degradedCatalog) return
  try {
    await ElMessageBox.confirm('确认移除该驱动库？', '提示', { type: 'warning' })
    await removeDriverLib(d.id, libIndex)
    d.libraries.splice(libIndex, 1)
    invalidateDriverStatusCache()
    ElMessage.success('已移除')
  } catch { /* cancelled */ }
}

async function onDownloadAll() {
  const driver = selectedDriver.value
  if (!driver || driver.degradedCatalog) return
  const libraryIndexes = driver.libraries
    .map((library, index) => canDownloadLib(driver, library) ? index : -1)
    .filter(index => index >= 0)
  if (!libraryIndexes.length) return

  downloadingAll.value = true
  try {
    const tasks = await Promise.all(libraryIndexes.map(index => startDriverLibraryDownload(driver, index, false)))
    const createdCount = tasks.filter(Boolean).length
    if (createdCount) ElMessage.success(`已提交 ${createdCount} 个后台下载任务，可继续其他操作`)
  } finally {
    downloadingAll.value = false
  }
}

function onUploadJarFromDetail(replaceIndex: number | null = null) {
  if (!selectedDriver.value || selectedDriver.value.degradedCatalog) return
  jarUploadTarget.value = 'detail'
  jarUploadReplaceIndex.value = replaceIndex
  jarInputRef.value?.click()
}

function onUploadJarFromEdit() {
  if (!editingId.value) {
    ElMessage.info('请先保存驱动后再上传 JAR')
    return
  }
  jarUploadTarget.value = 'edit'
  jarUploadReplaceIndex.value = null
  jarInputRef.value?.click()
}

async function onJarFileSelected(event: Event) {
  const input = event.target as HTMLInputElement
  const file = input.files?.[0]
  input.value = ''
  if (!file) return
  if (!file.name.toLowerCase().endsWith('.jar')) {
    ElMessage.warning('只支持上传 .jar 文件')
    return
  }
  const driverId = jarUploadTarget.value === 'edit' ? editingId.value : selectedDriver.value?.id
  if (!driverId) return
  uploadingJar.value = true
  try {
    const uploaded = await uploadDriverJar(driverId, file)
    invalidateDriverStatusCache()
    const driver = drivers.value.find(d => d.id === driverId)
    const replaceIndex = jarUploadReplaceIndex.value
    if (driver) {
      const replaceable = replaceIndex !== null && driver.libraries[replaceIndex]?.type === 'jar' && driver.libraries[replaceIndex]?.status === 'missing'
      if (replaceable) {
        driver.libraries.splice(replaceIndex, 1, uploaded)
      } else {
        driver.libraries.push(uploaded)
      }
    }
    if (jarUploadTarget.value === 'edit') {
      editForm.libraries.push(uploaded)
    }
    ElMessage.success(`${uploaded.name} 已上传`)
  } finally {
    uploadingJar.value = false
    jarUploadReplaceIndex.value = null
  }
}

async function onCopyDriver() {
  const d = selectedDriver.value
  if (!d || d.degradedCatalog) return
  const copy = await apiCopyDriver(d.id)
  drivers.value.push(copy)
  selectedId.value = copy.id
  ElMessage.success('已复制驱动')
}

async function onDeleteDriver() {
  const d = selectedDriver.value
  if (!d || d.degradedCatalog) return
  try {
    await ElMessageBox.confirm(
      `确认从驱动中心删除「${d.name}」？删除后将不再显示。`,
      '确认删除',
      { type: 'warning' }
    )
    await apiDeleteDriver(d.id)
    d.disabled = true
    selectedId.value = activeDrivers.value.length > 0 ? activeDrivers.value[0].id : null
    ElMessage.success('已从驱动中心删除')
  } catch { /* cancelled */ }
}

// Create / Edit dialog
function onCreateDriver() {
  editDialogTitle.value = translateOr('driverCenter.dialogTitleCreate', '新建驱动')
  editingId.value = null
  editTab.value = 'settings'
  foundClasses.value = []
  Object.assign(editForm, {
    name: '', driverClass: '', sampleUrl: '', defaultPort: '',
    defaultDatabase: '', defaultUser: '', category: 'relational',
    description: '', webUrl: '', icon: 'icon-database',
    providerId: 'generic', embedded: false, anonymousAccess: false,
    allowsEmptyPassword: false, propagateDriverProperties: false,
    threadSafe: true, nonInstantiable: false, custom: true,
    libraries: [], connectionProperties: {}, driverParameters: {}
  })
  editDialogVisible.value = true
}

function onEditDriver() {
  const d = selectedDriver.value
  if (!d || d.degradedCatalog) return
  editDialogTitle.value = translateOr('driverCenter.dialogTitleEdit', '编辑驱动') + ' — ' + d.name
  editingId.value = d.id
  editTab.value = 'settings'
  foundClasses.value = []
  editLibSelected.value = -1
  const clone = JSON.parse(JSON.stringify(d))
  Object.assign(editForm, {
    name: clone.name,
    driverClass: clone.driverClass,
    sampleUrl: clone.sampleUrl,
    defaultPort: String(clone.defaultPort ?? ''),
    defaultDatabase: clone.defaultDatabase,
    defaultUser: clone.defaultUser,
    category: clone.primaryCategory ?? driverPrimaryCategory(d),
    description: clone.description,
    webUrl: clone.webUrl,
    icon: clone.icon,
    providerId: clone.providerId || 'generic',
    embedded: clone.embedded,
    anonymousAccess: clone.anonymousAccess ?? false,
    allowsEmptyPassword: clone.allowsEmptyPassword ?? false,
    propagateDriverProperties: clone.propagateDriverProperties ?? false,
    threadSafe: clone.threadSafe ?? true,
    nonInstantiable: !(clone.instantiable ?? true),
    custom: clone.custom,
    libraries: clone.libraries,
    connectionProperties: clone.connectionProperties || {},
    driverParameters: clone.driverParameters || {},
  })
  editDialogVisible.value = true
}

async function onSaveEdit() {
  if (editFormRef.value) {
    try {
      await editFormRef.value.validate()
    } catch {
      editTab.value = 'settings'
      return
    }
  }

  const port = editForm.defaultPort ? Number(editForm.defaultPort) : ''

  if (editingId.value) {
    const d = drivers.value.find(d => d.id === editingId.value)
    if (d) {
      Object.assign(d, {
        name: editForm.name,
        driverClass: editForm.driverClass,
        sampleUrl: editForm.sampleUrl,
        defaultPort: port,
        defaultDatabase: editForm.defaultDatabase,
        defaultUser: editForm.defaultUser,
        category: editForm.category,
        primaryCategory: editForm.category as DatabasePrimaryCategory,
        description: editForm.description,
        webUrl: editForm.webUrl,
        providerId: editForm.providerId,
        embedded: editForm.embedded,
        anonymousAccess: editForm.anonymousAccess,
        allowsEmptyPassword: editForm.allowsEmptyPassword,
        propagateDriverProperties: editForm.propagateDriverProperties,
        threadSafe: editForm.threadSafe,
        instantiable: !editForm.nonInstantiable,
        libraries: editForm.libraries,
        connectionProperties: { ...editForm.connectionProperties },
        driverParameters: { ...editForm.driverParameters },
      })
      const updated = await apiUpdateDriver(d)
      Object.assign(d, updated)
    }
  } else {
    const newDriver: DriverInfo = {
      id: '',
      name: editForm.name || '未命名驱动',
      description: editForm.description || '',
      category: editForm.category || 'relational',
      primaryCategory: (editForm.category as DatabasePrimaryCategory) || 'relational',
      driverClass: editForm.driverClass || '',
      sampleUrl: editForm.sampleUrl || '',
      defaultPort: port,
      defaultDatabase: editForm.defaultDatabase || '',
      defaultUser: editForm.defaultUser || '',
      webUrl: editForm.webUrl || '',
      icon: editForm.icon || 'icon-database',
      embedded: editForm.embedded,
      promoted: false,
      custom: true,
      libraries: editForm.libraries,
      connectionProperties: { ...editForm.connectionProperties },
      providerId: editForm.providerId || 'generic',
      anonymousAccess: editForm.anonymousAccess,
      allowsEmptyPassword: editForm.allowsEmptyPassword,
      propagateDriverProperties: editForm.propagateDriverProperties,
      threadSafe: editForm.threadSafe,
      instantiable: !editForm.nonInstantiable,
      disabled: false,
      driverParameters: { ...editForm.driverParameters },
    }
    const created = await apiCreateDriver(newDriver)
    drivers.value.push(created)
    selectedId.value = created.id
  }
  editDialogVisible.value = false
  ElMessage.success('保存成功')
}

// Find driver class
async function onFindClass() {
  if (!editingId.value) {
    ElMessage.info('请先保存驱动后再查找类')
    return
  }
  findingClass.value = true
  try {
    foundClasses.value = await findDriverClasses(editingId.value)
    if (foundClasses.value.length === 0) {
      ElMessage.warning('未找到驱动类')
    } else {
      ElMessage.success(`找到 ${foundClasses.value.length} 个候选类`)
    }
  } finally {
    findingClass.value = false
  }
}

// Edit dialog - library management
function onEditAddJar() {
  onUploadJarFromEdit()
}

function onEditAddMaven() {
  const coords = mavenCoords.value.trim()
  if (!coords) {
    ElMessage.warning('请输入 Maven 坐标')
    return
  }
  const parts = coords.split(':')
  if (parts.length < 3) {
    ElMessage.warning('格式不正确，应为 groupId:artifactId:version')
    return
  }
  editForm.libraries.push({
    name: parts[1],
    type: 'maven',
    version: parts[2],
    size: '—',
    status: 'missing',
    mavenCoords: coords
  })
  mavenCoords.value = ''
  editMavenVisible.value = false
  ElMessage.success(`已添加 Maven 依赖: ${parts[1]}`)
}

function onEditRemoveLib() {
  if (editLibSelected.value >= 0 && editLibSelected.value < editForm.libraries.length) {
    editForm.libraries.splice(editLibSelected.value, 1)
    editLibSelected.value = -1
  }
}

async function onEditUpdateVersion() {
  if (!editingId.value) {
    ElMessage.info('请先保存驱动后再下载驱动库')
    return
  }
  const driver = drivers.value.find(item => item.id === editingId.value)
  if (!driver) return

  if (hasDuplicateLibraryIds(editForm.libraries) || hasDuplicateLibraryIds(driver.libraries)) {
    ElMessage.warning('驱动库标识重复，请先保存并刷新后再下载')
    return
  }

  const tasks: Array<DriverDownloadTask | undefined> = []
  for (const library of editForm.libraries) {
    if (!canDownloadLib(driver, library)) continue
    const persistedIndex = persistedLibraryIndex(driver, library)
    if (persistedIndex < 0) {
      ElMessage.warning('新增或已移除的 Maven 依赖请先保存，再下载')
      continue
    }
    library.status = 'downloading'
    const task = await startDriverLibraryDownload(driver, persistedIndex, false)
    if (!task) library.status = 'missing'
    tasks.push(task)
  }
  const createdCount = tasks.filter(Boolean).length
  if (createdCount) ElMessage.success(`已提交 ${createdCount} 个后台更新任务，可关闭编辑窗口`)
}

function onEditLibDetails() {
  if (editLibSelected.value >= 0 && editLibSelected.value < editForm.libraries.length) {
    libDetailData.value = editForm.libraries[editLibSelected.value]
    libDetailVisible.value = true
  }
}

// Edit dialog - connection properties
function onEditPropChange(key: string, value: string) {
  editForm.connectionProperties = { ...editForm.connectionProperties, [key]: value }
}

function onEditPropRemove(key: string) {
  const props = { ...editForm.connectionProperties }
  delete props[key]
  editForm.connectionProperties = props
}

function onEditPropAdd() {
  if (!editNewPropKey.value.trim()) return
  editForm.connectionProperties = {
    ...editForm.connectionProperties,
    [editNewPropKey.value.trim()]: editNewPropValue.value
  }
  editNewPropKey.value = ''
  editNewPropValue.value = ''
}

// Edit dialog - driver parameters
function onEditParamChange(key: string, value: string) {
  editForm.driverParameters = { ...editForm.driverParameters, [key]: value }
}

function onEditParamRemove(key: string) {
  const params = { ...editForm.driverParameters }
  delete params[key]
  editForm.driverParameters = params
}

function onEditParamAdd() {
  if (!editNewParamKey.value.trim()) return
  editForm.driverParameters = {
    ...editForm.driverParameters,
    [editNewParamKey.value.trim()]: editNewParamValue.value
  }
  editNewParamKey.value = ''
  editNewParamValue.value = ''
}

// Reset to defaults
async function onResetDefaults() {
  if (!editingId.value) return
  try {
    await ElMessageBox.confirm('确认重置为默认值？所有修改将丢失。', '重置', { type: 'warning' })
    const restored = await resetDriverToDefault(editingId.value)
    if (restored) {
      // Refresh local data
      const idx = drivers.value.findIndex(d => d.id === editingId.value)
      if (idx >= 0) drivers.value[idx] = restored
      // Re-populate edit form
      onEditDriver()
      ElMessage.success('已重置为默认值')
    } else {
      ElMessage.warning('该驱动没有默认值可恢复')
    }
  } catch { /* cancelled */ }
}

</script>

<style scoped>
.driver-center-page {
  height: 100%;
  display: grid;
  grid-template-columns: minmax(380px, 0.9fr) minmax(500px, 1.1fr);
  gap: 10px;
  color: var(--text-primary);
  overflow: hidden;
}

/* LEFT PANEL */
.driver-list-panel {
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 8px;
  overflow: hidden;
  background: var(--bg-panel);
  border: 1px solid var(--border-color);
  border-radius: 10px;
  padding: 12px 14px;
}
.list-header {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: 8px;
}
.list-header h2 { font-size: 18px; margin: 0; font-weight: 700; }
.driver-count { font-size: 12px; color: var(--text-secondary); white-space: nowrap; }
.list-toolbar { display: flex; flex-wrap: wrap; gap: 6px; align-items: center; }
.list-toolbar :deep(.el-button + .el-button) { margin-left: 0; }
.catalog-stale-warning {
  padding: 7px 10px;
  border: 1px solid color-mix(in srgb, var(--warning-color) 35%, var(--border-color));
  border-radius: 6px;
  color: var(--text-secondary);
  background: color-mix(in srgb, var(--warning-color) 8%, transparent);
  font-size: 12px;
  line-height: 1.5;
}
.search-input { flex: 1 1 260px; min-width: 200px; }
.sort-select { flex: 0 0 104px; }

/* Category Tabs */
.category-tabs {
  display: flex;
  flex-wrap: wrap;
  gap: 4px;
}
.cat-tab {
  min-height: 26px;
  border: 1px solid var(--border-color);
  border-radius: 7px;
  display: flex;
  align-items: center;
  gap: 4px;
  padding: 3px 9px;
  font-size: 12px;
  line-height: 1;
  color: var(--text-secondary);
  background: var(--bg-elevated);
  cursor: pointer;
  white-space: nowrap;
  transition: all 0.15s ease;
}
.cat-tab:hover { border-color: color-mix(in srgb, var(--accent) 40%, var(--border-color)); }
.cat-tab.active {
  color: var(--text-primary);
  border-color: color-mix(in srgb, var(--accent) 55%, var(--border-color));
  background: color-mix(in srgb, var(--accent) 15%, var(--bg-elevated));
  border-left: 2px solid var(--accent);
}
.cat-count { font-size: 10px; color: var(--text-muted); }

/* Driver Card Grid */
.driver-card-grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(190px, 1fr));
  gap: 6px;
  overflow-y: auto;
  flex: 1;
  align-content: start;
  padding-right: 2px;
}
.driver-card {
  display: flex;
  align-items: flex-start;
  gap: 8px;
  min-width: 0;
  padding: 9px 10px;
  background: var(--bg-elevated);
  border: 1px solid var(--border-color);
  border-radius: 8px;
  cursor: pointer;
  transition: all 0.15s ease;
}
.driver-card:hover {
  border-color: color-mix(in srgb, var(--accent) 50%, var(--border-color));
  background: color-mix(in srgb, var(--accent) 8%, var(--bg-elevated));
  transform: translateY(-1px);
  box-shadow: 0 2px 8px color-mix(in srgb, var(--accent) 10%, transparent);
}
.driver-card.active {
  border-color: var(--accent);
  border-left: 3px solid var(--accent);
  background: color-mix(in srgb, var(--accent) 12%, var(--bg-elevated));
  box-shadow: 0 0 0 1px color-mix(in srgb, var(--accent) 25%, transparent);
}
.card-db-icon {
  width: 28px;
  height: 28px;
  display: flex;
  align-items: center;
  justify-content: center;
  flex-shrink: 0;
}
.card-body { min-width: 0; flex: 1; }
.card-title {
  min-width: 0;
  font-size: 13px;
  font-weight: 600;
  display: flex;
  align-items: center;
  gap: 5px;
  margin-bottom: 2px;
}
.card-title .el-tag { flex-shrink: 0; }
.card-name { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.db-type-facet {
  flex: 0 0 auto;
  padding: 1px 5px;
  border-radius: 999px;
  background: color-mix(in srgb, var(--accent) 12%, transparent);
  color: color-mix(in srgb, var(--accent) 82%, var(--text-primary));
  font-size: 9px;
  font-weight: 500;
  line-height: 1.35;
  white-space: nowrap;
}
.card-meta {
  display: flex;
  align-items: center;
  gap: 4px;
  min-height: 18px;
  color: var(--text-secondary);
  font-size: 10px;
}
.card-driver-class {
  font-size: 10px;
  color: var(--text-muted);
  font-family: 'Cascadia Code', 'Fira Code', monospace;
  margin-bottom: 1px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.card-desc {
  font-size: 11px;
  color: var(--text-secondary);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.empty-list {
  grid-column: 1 / -1;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 8px;
  padding: 40px;
  color: var(--text-muted);
}

/* RIGHT PANEL */
.driver-detail-panel {
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 10px;
  background: var(--bg-panel);
  border: 1px solid var(--border-color);
  border-radius: 10px;
  padding: 14px;
  overflow-y: auto;
}
.detail-header {
  display: flex;
  align-items: center;
  gap: 14px;
  padding-bottom: 12px;
  border-bottom: 1px solid var(--border-color);
}
.detail-icon {
  width: 48px;
  height: 48px;
  display: flex;
  align-items: center;
  justify-content: center;
  flex-shrink: 0;
  background: color-mix(in srgb, var(--accent) 10%, var(--bg-elevated));
  border-radius: 12px;
}
.detail-title-area { min-width: 0; }
.detail-title-area h3 { font-size: 16px; margin: 0 0 6px; }
.detail-tags { display: flex; align-items: center; gap: 6px; flex-wrap: wrap; }

/* Tabs */
.detail-tabs { flex: 1; overflow: hidden; display: flex; flex-direction: column; }
.detail-tabs :deep(.el-tabs__content) { flex: 1; overflow-y: auto; }
.detail-tabs :deep(.el-tabs__header) { margin-bottom: 10px; }

/* Info Grid */
.info-grid { display: flex; flex-direction: column; gap: 10px; }
.info-row { display: grid; grid-template-columns: 80px 1fr; gap: 8px; align-items: baseline; }
.info-label { font-size: 12px; color: var(--text-secondary); white-space: nowrap; }
.info-value { font-size: 13px; word-break: break-all; }
.info-value.mono { font-family: 'Cascadia Code', 'Fira Code', monospace; font-size: 12px; }
.url-value { color: var(--accent); }
.desc-value { color: var(--text-secondary); line-height: 1.5; }
.link { color: var(--accent); text-decoration: none; }
.link:hover { text-decoration: underline; }
.file-detail { display: flex; flex-direction: column; gap: 3px; min-width: 0; }
.checksum { color: var(--text-muted); font-size: 10px; overflow-wrap: anywhere; }
.hidden-file-input { display: none; }
.info-value-row { display: flex; align-items: center; gap: 4px; min-width: 0; }
.flex-1 { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; }
.option-tags { display: flex; gap: 4px; flex-wrap: wrap; }

/* Library Table */
.library-info {
  display: flex;
  align-items: center;
  min-width: 0;
  gap: 8px;
  white-space: nowrap;
}
.library-name {
  min-width: 0;
  flex: 1 1 auto;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.library-meta {
  display: flex;
  flex: 0 0 auto;
  align-items: center;
  gap: 5px;
  color: var(--text-secondary);
  font-size: 10px;
  white-space: nowrap;
}
.library-version,
.library-size { white-space: nowrap; }
.library-task-status {
  display: flex;
  flex-direction: column;
  align-items: stretch;
  gap: 4px;
}
.library-task-status > .el-tag { align-self: center; }
.library-task-step,
.library-task-bytes,
.library-task-meta {
  color: var(--text-secondary);
  font-size: 10px;
  line-height: 1.2;
  overflow-wrap: anywhere;
}
.library-task-error { color: var(--danger); font-size: 10px; overflow-wrap: anywhere; }
.library-task-flags { display: flex; justify-content: flex-start; gap: 4px; flex-wrap: wrap; }
.library-task-details {
  margin-top: 2px;
  padding-top: 3px;
  border-top: 1px dashed var(--border-color);
  text-align: left;
  font-size: 10px;
  line-height: 1.45;
  color: var(--text-secondary);
  overflow-wrap: anywhere;
}
.library-task-details summary { cursor: pointer; color: var(--accent); }
.library-task-progress { width: 100%; }
.download-config-list { display: flex; flex-direction: column; gap: 4px; overflow-wrap: anywhere; }

.lib-table { width: 100%; }
.library-main-table :deep(.el-table__cell) { padding: 6px 0; }
.library-main-table :deep(.el-table__header .cell) { white-space: nowrap; }

/* Property Editor */
.prop-editor { display: flex; flex-direction: column; gap: 6px; }
.prop-row { display: flex; align-items: center; gap: 6px; }
.prop-key { flex: 1; }
.prop-eq { color: var(--text-muted); font-weight: 700; }
.prop-val { flex: 1; }
.no-props { color: var(--text-muted); font-size: 12px; padding: 8px 0; }
.prop-add { margin-top: 4px; padding-top: 6px; border-top: 1px dashed var(--border-color); }

/* Actions */
.detail-actions {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 6px;
  padding-top: 10px;
  border-top: 1px solid var(--border-color);
  margin-top: auto;
}
.detail-actions :deep(.el-button + .el-button) { margin-left: 0; }

/* Empty State */
.detail-empty {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 12px;
  color: var(--text-muted);
}
.empty-logo { width: 48px; height: 48px; opacity: 0.25; object-fit: contain; }
.detail-empty p { font-size: 13px; }

/* Edit Dialog */
.checkbox-row {
  display: flex;
  flex-wrap: wrap;
  gap: 12px;
  padding: 4px 0;
}
/* edit-dialog-footer 已合并到 theme.css .dlg-footer */
.edit-lib-layout {
  display: flex;
  gap: 12px;
}
.edit-lib-buttons {
  display: flex;
  flex-direction: column;
  gap: 6px;
  min-width: 100px;
}
.edit-lib-buttons .el-divider { margin: 4px 0; }

/* Maven Hint */
.maven-hint {
  font-size: 12px;
  color: var(--text-secondary);
  line-height: 1.6;
}
.maven-hint code {
  background: var(--bg-elevated);
  padding: 2px 6px;
  border-radius: 4px;
  font-size: 11px;
}

.btn-icon { margin-right: 4px; vertical-align: middle; }
/* 图标 SVG 内嵌硬编码蓝色，主色按钮蓝底上看不清，强制继承按钮文字色 */
.detail-actions .el-button--primary :deep(.d-icon svg path) { fill: currentColor; }

@media (max-width: 1180px) {
  .driver-center-page {
    grid-template-columns: minmax(0, 1fr);
    align-content: start;
    overflow-y: auto;
  }
  .driver-list-panel {
    min-height: 360px;
    height: min(46vh, 520px);
  }
  .driver-detail-panel {
    min-height: 520px;
    overflow: visible;
  }
  .detail-tabs,
  .detail-tabs :deep(.el-tabs__content) { overflow: visible; }
  .search-input { flex-basis: min(100%, 320px); }
}
</style>
