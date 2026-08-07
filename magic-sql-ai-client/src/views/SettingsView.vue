<template>
  <div class="settings-page">
    <nav class="settings-nav card">
      <div class="nav-title">{{ t('settings.title') }}</div>
      <button
        v-for="s in sections"
        :key="s.id"
        class="nav-item"
        :class="{ active: activeSection === s.id }"
        @click="activeSection = s.id"
      >
        <el-icon class="nav-ico"><component :is="s.icon" /></el-icon>
        <span>{{ sectionLabel(s) }}</span>
      </button>
      <div class="nav-footer">
        <el-button size="small" :icon="Download" @click="exportSettings">{{ t('settings.export') }}</el-button>
        <el-button size="small" :icon="FolderOpened" @click="importFileInput?.click()">{{ t('settings.import') }}</el-button>
        <el-button size="small" type="danger" :icon="RefreshLeft" @click="resetSettings">{{ t('settings.reset') }}</el-button>
        <input
          ref="importFileInput"
          type="file"
          accept="application/json,.json"
          style="display: none"
          @change="onImportFileSelected"
        />
      </div>
    </nav>

    <section class="settings-body">
      <!-- 通用 -->
      <div v-if="activeSection === 'general'" class="settings-section card">
        <h3 class="section-title">{{ t('settings.sections.general') }}</h3>
        <div class="setting-row">
          <div class="setting-label">
            <div class="setting-name">{{ t('settings.general.density') }}</div>
            <div class="setting-desc">{{ t('settings.general.densityDesc') }}</div>
          </div>
          <el-segmented v-model="ui.density" :options="densityOptions" />
        </div>
        <div class="setting-row">
          <div class="setting-label">
            <div class="setting-name">{{ t('settings.general.language') }}</div>
            <div class="setting-desc">{{ t('settings.general.languageDesc') }}</div>
          </div>
          <el-select
            v-model="ui.locale"
            class="input-220"
            @change="(v: string | number | boolean | undefined) => ui.applyLocale(v as AppLocale)"
          >
            <el-option
              v-for="option in localeOptions"
              :key="option.value"
              :label="option.label"
              :value="option.value"
            />
          </el-select>
        </div>
      </div>

      <!-- 外观 -->
      <div v-if="activeSection === 'appearance'" class="settings-section card">
        <h3 class="section-title">{{ t('settings.sections.appearance') }}</h3>
        <div class="setting-row">
          <div class="setting-label">
            <div class="setting-name">{{ t('settings.appearance.theme') }}</div>
            <div class="setting-desc">
              {{ t('settings.appearance.themeDescPrefix') }} <code>prefers-color-scheme</code>
              {{ t('settings.appearance.themeDescSuffix') }}
              <strong>{{ t(ui.theme === 'dark' ? 'settings.appearance.dark' : 'settings.appearance.light') }}</strong>
            </div>
          </div>
          <el-radio-group v-model="ui.themeMode" @change="(v: string | number | boolean | undefined) => ui.applyTheme(v as UiThemeMode)">
            <el-radio-button label="auto">{{ t('settings.appearance.auto') }}</el-radio-button>
            <el-radio-button label="dark">{{ t('settings.appearance.dark') }}</el-radio-button>
            <el-radio-button label="light">{{ t('settings.appearance.light') }}</el-radio-button>
          </el-radio-group>
        </div>
        <div class="setting-row">
          <div class="setting-label">
            <div class="setting-name">{{ t('settings.appearance.accent') }}</div>
            <div class="setting-desc">{{ t('settings.appearance.accentDesc') }}</div>
          </div>
          <div class="accent-picker">
            <button
              v-for="c in accentPresets"
              :key="c.value"
              type="button"
              class="accent-dot"
              :class="{ 'is-active': ui.accentColor === c.value }"
              :style="{ '--dot-color': c.color }"
              :title="c.label"
              @click="ui.applyAccent(c.value)"
            >
              <span v-if="ui.accentColor === c.value" class="accent-check">✓</span>
            </button>
          </div>
        </div>
        <div class="setting-row">
          <div class="setting-label">
            <div class="setting-name">{{ t('settings.appearance.fontSize') }}</div>
            <div class="setting-desc">{{ t('settings.appearance.fontSizeDesc') }}</div>
          </div>
          <el-slider v-model="ui.fontSize" :min="12" :max="16" :step="1" show-input class="slider-240" />
        </div>
        <div class="setting-row">
          <div class="setting-label">
            <div class="setting-name">{{ t('settings.appearance.wallpaper') }}</div>
            <div class="setting-desc">{{ t('settings.appearance.wallpaperDesc') }}</div>
          </div>
          <div class="wallpaper-picker">
            <button
              v-for="wp in wallpaperPresets"
              :key="wp.value"
              type="button"
              class="wallpaper-dot"
              :class="{ 'is-active': ui.wallpaper === wp.value }"
              :title="wp.label"
              @click="onWallpaperSelect(wp.value)"
            >
              <template v-if="wp.value === 'custom' && ui.customWallpaper">
                <img :src="ui.customWallpaper" class="wallpaper-preview-img" alt="custom" />
              </template>
              <template v-else>
                <span class="wallpaper-preview" :class="wp.previewClass" />
              </template>
              <span v-if="ui.wallpaper === wp.value" class="wallpaper-check">✓</span>
            </button>
          </div>
          <input
            ref="wallpaperFileInput"
            type="file"
            accept="image/*"
            style="display: none"
            @change="onWallpaperFileSelected"
          />
        </div>
        <div v-if="ui.wallpaper !== 'none'" class="setting-row">
          <div class="setting-label">
            <div class="setting-name">{{ t('settings.appearance.wallpaperOpacity') }}</div>
            <div class="setting-desc">{{ t('settings.appearance.wallpaperOpacityDesc') }}</div>
          </div>
          <el-slider v-model="ui.wallpaperOpacity" :min="50" :max="100" :step="1" show-input class="slider-240" />
        </div>
        <div v-if="ui.wallpaper === 'custom'" class="setting-row">
          <div class="setting-label">
            <div class="setting-name">{{ t('settings.appearance.customWallpaper') }}</div>
            <div class="setting-desc">
              <template v-if="ui.customWallpaper">{{ t('settings.appearance.customWallpaperInUse') }}</template>
              <template v-else>{{ t('settings.appearance.customWallpaperPrompt') }}</template>
            </div>
          </div>
          <div class="custom-wallpaper-actions">
            <el-button v-if="!ui.customWallpaper" size="small" @click="wallpaperFileInput?.click()">{{ t('settings.appearance.uploadImage') }}</el-button>
            <template v-else>
              <el-button size="small" @click="wallpaperFileInput?.click()">{{ t('settings.appearance.changeImage') }}</el-button>
              <el-button size="small" type="danger" @click="clearCustomWallpaper">{{ t('settings.appearance.clear') }}</el-button>
            </template>
          </div>
        </div>
      </div>

      <!-- 编辑器 -->
      <div v-if="activeSection === 'editor'" class="settings-section card">
        <h3 class="section-title">{{ t('settings.sections.editor') }}</h3>
        <div class="setting-row">
          <div class="setting-label">
            <div class="setting-name">{{ t('settings.editor.tabSize') }}</div>
            <div class="setting-desc">{{ t('settings.editor.tabSizeDesc') }}</div>
          </div>
          <el-radio-group v-model="ui.editorTabSize">
            <el-radio-button :label="2">{{ t('settings.editor.twoSpaces') }}</el-radio-button>
            <el-radio-button :label="4">{{ t('settings.editor.fourSpaces') }}</el-radio-button>
          </el-radio-group>
        </div>
        <div class="setting-row">
          <div class="setting-label">
            <div class="setting-name">{{ t('settings.editor.keywordCase') }}</div>
            <div class="setting-desc">{{ t('settings.editor.keywordCaseDesc') }}</div>
          </div>
          <el-radio-group v-model="ui.keywordCase">
            <el-radio-button label="upper">{{ t('settings.editor.upper') }}</el-radio-button>
            <el-radio-button label="lower">{{ t('settings.editor.lower') }}</el-radio-button>
            <el-radio-button label="preserve">{{ t('settings.editor.preserve') }}</el-radio-button>
          </el-radio-group>
        </div>
        <div class="setting-row">
          <div class="setting-label">
            <div class="setting-name">{{ t('settings.editor.autoSave') }}</div>
            <div class="setting-desc">{{ t('settings.editor.autoSaveDesc') }}</div>
          </div>
          <el-switch v-model="ui.autoSave" />
        </div>
        <div class="setting-row">
          <div class="setting-label">
            <div class="setting-name">{{ t('settings.editor.sqlSyntaxCheck') }}</div>
            <div class="setting-desc">{{ t('settings.editor.sqlSyntaxCheckDesc') }}</div>
          </div>
          <el-switch v-model="ui.sqlSyntaxCheck" />
        </div>
        <div class="setting-row">
          <div class="setting-label">
            <div class="setting-name">{{ t('settings.editor.sqlSnippetSuggestions') }}</div>
            <div class="setting-desc">{{ t('settings.editor.sqlSnippetSuggestionsDesc') }}</div>
          </div>
          <el-switch v-model="ui.sqlSnippetSuggestions" />
        </div>
      </div>

      <!-- 查询与结果 -->
      <div v-if="activeSection === 'query'" class="settings-section card">
        <h3 class="section-title">{{ t('settings.sections.query') }}</h3>
        <div class="setting-row">
          <div class="setting-label">
            <div class="setting-name">{{ t('settings.query.timeout') }}</div>
            <div class="setting-desc">{{ t('settings.query.timeoutDesc') }}</div>
          </div>
          <el-input-number
            v-model="ui.queryTimeoutSec"
            :min="QUERY_TIMEOUT_SEC_MIN"
            :max="QUERY_TIMEOUT_SEC_MAX"
            :step="5"
            controls-position="right"
            class="input-180"
          />
          <span class="unit-hint">{{ t('settings.query.seconds') }}</span>
        </div>
        <div class="setting-row">
          <div class="setting-label">
            <div class="setting-name">{{ t('settings.query.rowLimit') }}</div>
            <div class="setting-desc">{{ t('settings.query.rowLimitDesc') }}</div>
          </div>
          <el-input-number
            v-model="ui.resultRowLimit"
            :min="RESULT_ROW_LIMIT_MIN"
            :max="RESULT_ROW_LIMIT_MAX"
            :step="100"
            controls-position="right"
            class="input-180"
          />
          <span class="unit-hint">{{ t('settings.query.rows') }}</span>
        </div>
        <div class="setting-row">
          <div class="setting-label">
            <div class="setting-name">{{ t('settings.query.autoTotalRows') }}</div>
            <div class="setting-desc">{{ t('settings.query.autoTotalRowsDesc') }}</div>
          </div>
          <el-switch v-model="ui.autoCalculateTotalRows" />
        </div>
        <div class="setting-row">
          <div class="setting-label">
            <div class="setting-name">{{ t('settings.query.maxResultRuns') }}</div>
            <div class="setting-desc">{{ t('settings.query.maxResultRunsDesc') }}</div>
          </div>
          <el-input-number
            v-model="ui.maxResultRuns"
            :min="MAX_RESULT_RUNS_MIN"
            :max="MAX_RESULT_RUNS_MAX"
            :step="1"
            controls-position="right"
            class="input-180"
          />
          <span class="unit-hint">{{ t('settings.query.resultTabsUnit') }}</span>
        </div>
        <div class="setting-row">
          <div class="setting-label">
            <div class="setting-name">{{ t('settings.query.autoCommit') }}</div>
            <div class="setting-desc">{{ t('settings.query.autoCommitDesc') }}</div>
          </div>
          <el-switch v-model="ui.autoCommit" />
        </div>
        <div class="setting-row">
          <div class="setting-label">
            <div class="setting-name">{{ t('settings.query.stopOnError') }}</div>
            <div class="setting-desc">{{ t('settings.query.stopOnErrorDesc') }}</div>
          </div>
          <el-switch v-model="ui.sqlStopOnError" />
        </div>
        <div class="setting-row">
          <div class="setting-label">
            <div class="setting-name">{{ t('settings.query.dateTimeDisplayFormat') }}</div>
            <div class="setting-desc">{{ t('settings.query.dateTimeDisplayFormatDesc') }}</div>
          </div>
          <el-select
            v-model="ui.dateTimeDisplayFormat"
            class="input-220"
            :placeholder="t('settings.query.dateTimeFormatPlaceholder')"
            clearable
          >
            <el-option
              v-for="pattern in DATE_TIME_PATTERNS"
              :key="pattern"
              :label="pattern"
              :value="pattern"
            />
          </el-select>
        </div>
      </div>

      <!-- SQL 安全 -->
      <SettingsSafetySection v-if="activeSection === 'safety'" />

      <!-- 网络 -->
      <div v-if="activeSection === 'network'" class="settings-section card">
        <h3 class="section-title">{{ t('settings.sections.network') }}</h3>
        <div class="setting-row">
          <div class="setting-label">
            <div class="setting-name">{{ t('settings.network.proxyMode') }}</div>
            <div class="setting-desc">{{ t('settings.network.proxyModeDesc') }}</div>
          </div>
          <el-segmented v-model="proxyMode" :options="proxyModeOptions" />
        </div>

        <!-- 系统代理检测结果 -->
        <div v-if="proxyMode === 'SYSTEM'" class="setting-row">
          <div class="setting-label">
            <div class="setting-name">{{ t('settings.network.detectedProxy') }}</div>
          </div>
          <div v-if="systemProxyInfo?.detected" class="proxy-info">
            <el-tag type="success">{{ systemProxyInfo.type }}://{{ systemProxyInfo.host }}:{{ systemProxyInfo.port }}</el-tag>
            <span class="proxy-source">{{ systemProxyInfo.source }}</span>
          </div>
          <div v-else class="proxy-info">
            <el-tag type="info">{{ t('settings.network.noProxyDetected') }}</el-tag>
          </div>
        </div>

        <!-- 手动配置 -->
        <template v-if="proxyMode === 'MANUAL'">
          <div class="setting-row">
            <div class="setting-label">
              <div class="setting-name">{{ t('settings.network.proxyType') }}</div>
            </div>
            <el-select v-model="manualProxy.type" class="input-220">
              <el-option label="HTTP" value="HTTP" />
              <el-option label="SOCKS5" value="SOCKS5" />
            </el-select>
          </div>
          <!-- SOCKS5 会被后端 HttpClient 静默忽略并直连，必须在保存前就说清楚 -->
          <div v-if="isSocksProxy" class="setting-row">
            <el-alert
              type="warning"
              show-icon
              :closable="false"
              :title="t('settings.network.socksUnsupported')"
            />
          </div>
          <div class="setting-row">
            <div class="setting-label">
              <div class="setting-name">{{ t('settings.network.proxyHost') }}</div>
            </div>
            <el-input v-model="manualProxy.host" class="input-220" placeholder="127.0.0.1" />
          </div>
          <div class="setting-row">
            <div class="setting-label">
              <div class="setting-name">{{ t('settings.network.proxyPort') }}</div>
            </div>
            <el-input-number v-model="manualProxy.port" class="input-180" :min="1" :max="65535" controls-position="right" />
          </div>
          <div class="setting-row">
            <div class="setting-label">
              <div class="setting-name">{{ t('settings.network.proxyAuth') }}</div>
            </div>
            <div style="display: flex; gap: 8px;">
              <el-input v-model="manualProxy.username" class="input-180" :placeholder="t('settings.network.proxyUsername')" clearable />
              <el-input v-model="manualProxy.password" class="input-180" type="password" :placeholder="t('settings.network.proxyPassword')" show-password clearable />
            </div>
          </div>
          <!-- 密码是掩码时告诉用户"不动就是沿用"，避免以为要重新输一遍 -->
          <div v-if="passwordIsMasked" class="setting-row">
            <div class="setting-desc">{{ t('settings.network.passwordMaskHint') }}</div>
          </div>
        </template>

        <div class="setting-row">
          <div class="setting-label">
            <div class="setting-name">{{ t('settings.network.save') }}</div>
            <div class="setting-desc">{{ t('settings.network.saveDesc') }}</div>
          </div>
          <el-button type="primary" :loading="proxySaving" @click="saveProxyConfigToBackend">
            {{ t('settings.network.save') }}
          </el-button>
        </div>

        <!-- 当前生效的代理 -->
        <div class="setting-row">
          <div class="setting-label">
            <div class="setting-name">{{ t('settings.network.effectiveProxy') }}</div>
          </div>
          <div v-if="effectiveProxyInfo?.detected" class="proxy-info">
            <el-tag type="success">{{ effectiveProxyInfo.type }}://{{ effectiveProxyInfo.host }}:{{ effectiveProxyInfo.port }}</el-tag>
            <el-tag v-if="effectiveProxyInfo.authenticated" type="warning">{{ t('settings.network.proxyAuthenticated') }}</el-tag>
          </div>
          <div v-else class="proxy-info">
            <el-tag type="info">{{ t('settings.network.proxyModeDirect') }}</el-tag>
          </div>
        </div>

        <!-- 后端回传的生效告警：配置存下了但实际不按预期走 -->
        <div v-if="effectiveProxyInfo?.warning" class="setting-row">
          <el-alert type="warning" show-icon :closable="false" :title="effectiveProxyInfo.warning" />
        </div>
      </div>

      <!-- AI 助手 -->
      <div v-if="activeSection === 'ai'" class="settings-section card">
        <h3 class="section-title">{{ t('settings.sections.ai') }}</h3>
        <div class="setting-row">
          <div class="setting-label">
            <div class="setting-name">{{ t('settings.ai.defaultProvider') }}</div>
            <div class="setting-desc">{{ t('settings.ai.defaultProviderDesc') }}</div>
          </div>
          <el-select
            v-model="ui.aiDefaultProvider"
            class="input-220"
            :placeholder="t('settings.aiProviders.noEnabled')"
            @change="onDefaultProviderChange"
          >
            <el-option
              v-for="p in enabledAiProviderList"
              :key="p.providerKey"
              :label="p.providerName"
              :value="p.providerKey"
            />
          </el-select>
        </div>
        <div class="setting-row">
          <div class="setting-label">
            <div class="setting-name">Temperature</div>
            <div class="setting-desc">{{ t('settings.ai.temperatureDesc', { value: ui.aiTemperature.toFixed(1) }) }}</div>
          </div>
          <div class="input-220">
            <el-slider v-model="ui.aiTemperature" :min="0" :max="1" :step="0.1" />
          </div>
        </div>
        <div class="setting-row">
          <div class="setting-label">
            <div class="setting-name">{{ t('settings.ai.streaming') }}</div>
            <div class="setting-desc">{{ t('settings.ai.streamingDesc') }}</div>
          </div>
          <el-switch v-model="ui.aiStreaming" />
        </div>
        <div class="setting-row">
          <div class="setting-label">
            <div class="setting-name">{{ t('settings.ai.showCost') }}</div>
            <div class="setting-desc">{{ t('settings.ai.showCostDesc') }}</div>
          </div>
          <el-switch v-model="ui.aiShowCost" />
        </div>
      </div>

      <!-- AI 供应商 -->
      <div v-if="activeSection === 'aiProviders'" class="settings-section card">
        <div class="provider-mgmt-header">
          <div>
            <h3 class="section-title">{{ t('settings.aiProviders.title') }}</h3>
            <div class="section-desc">{{ t('settings.aiProviders.desc') }}</div>
          </div>
          <div class="provider-mgmt-actions">
            <el-select
              v-model="selectedTemplate"
              :placeholder="t('settings.aiProviders.addBuiltin')"
              size="small"
              style="width: 180px"
              clearable
              @change="onTemplateSelect"
            >
              <el-option-group :label="t('settings.aiProviders.domestic')">
                <el-option
                  v-for="t in providerTemplates.filter(x => x.region === 'domestic')"
                  :key="t.id"
                  :label="t.providerName"
                  :value="t.id"
                />
              </el-option-group>
              <el-option-group :label="t('settings.aiProviders.international')">
                <el-option
                  v-for="t in providerTemplates.filter(x => x.region === 'global')"
                  :key="t.id"
                  :label="t.providerName"
                  :value="t.id"
                />
              </el-option-group>
            </el-select>
            <el-button size="small" type="primary" :icon="Plus" @click="openAddProvider">{{ t('settings.aiProviders.customAdd') }}</el-button>
            <el-button size="small" :icon="Refresh" :loading="providerLoading" @click="loadProviders">{{ t('settings.aiProviders.refresh') }}</el-button>
          </div>
        </div>

        <div class="provider-filter">
          <el-radio-group v-model="providerFilter" size="small">
            <el-radio-button label="all">{{ t('settings.aiProviders.filterAll') }} {{ aiProviderList.length }}</el-radio-button>
            <el-radio-button label="enabled">{{ t('settings.aiProviders.filterEnabled') }} {{ enabledAiProviderList.length }}</el-radio-button>
            <el-radio-button label="configured">{{ t('settings.aiProviders.filterConfigured') }} {{ configuredProviderCount }}</el-radio-button>
          </el-radio-group>
          <el-input
            v-model="providerKeyword"
            size="small"
            clearable
            :placeholder="t('settings.aiProviders.searchPlaceholder')"
            style="width: 200px"
            :prefix-icon="Search"
          />
        </div>

        <div class="provider-grid" v-loading="providerLoading">
          <div
            v-for="row in filteredProviderList"
            :key="row.id"
            class="provider-card"
            :class="{ 'is-default': row.isDefault, 'is-disabled': !row.enabled }"
          >
            <div class="pc-head">
              <div class="pc-title">
                <span class="pc-name">{{ row.providerName }}</span>
                <el-tag v-if="row.isDefault" size="small" type="success" effect="dark">{{ t('settings.aiProviders.tagDefault') }}</el-tag>
                <el-tag v-else-if="!row.enabled" size="small" type="info" effect="plain">{{ t('settings.aiProviders.tagDisabled') }}</el-tag>
              </div>
              <el-switch
                v-model="row.enabled"
                size="small"
                @change="(v: boolean) => toggleEnabled(row, v)"
              />
            </div>

            <div class="pc-model">
              <el-icon :size="13"><MagicStick /></el-icon>
              <span class="pc-model-text" :title="row.model">{{ row.model || t('settings.aiProviders.modelNotSet') }}</span>
            </div>

            <div class="pc-meta">
              <span class="pc-chip" :class="row.hasApiKey ? 'ok' : 'warn'">
                <el-icon :size="12"><component :is="row.hasApiKey ? CircleCheck : CircleClose" /></el-icon>
                {{ row.hasApiKey ? t('settings.aiProviders.keyConfigured') : t('settings.aiProviders.keyNotConfigured') }}
              </span>
              <span class="pc-chip">{{ row.region === 'domestic' ? t('settings.aiProviders.regionDomestic') : t('settings.aiProviders.regionInternational') }}</span>
              <span class="pc-chip">T {{ row.temperature ?? 0.2 }}</span>
            </div>

            <div class="pc-url" :title="providerEndpoint(row)">{{ providerEndpoint(row) }}</div>

            <div class="pc-actions">
              <el-button size="small" type="primary" plain :icon="Edit" @click="editProvider(row)">{{ t('settings.aiProviders.edit') }}</el-button>
              <el-button
                size="small"
                plain
                :loading="testingProviderId === row.id"
                @click="testProvider(row)"
              >{{ t('settings.aiProviders.test') }}</el-button>
              <el-button
                v-if="!row.isDefault"
                size="small"
                text
                :disabled="!row.enabled"
                @click="setAsDefault(row)"
              >{{ t('settings.aiProviders.setDefault') }}</el-button>
              <el-button
                v-if="!row.isBuiltin"
                size="small"
                text
                class="pc-del"
                @click="deleteProvider(row)"
              >{{ t('settings.aiProviders.delete') }}</el-button>
            </div>
          </div>

          <el-empty
            v-if="!providerLoading && filteredProviderList.length === 0"
            :description="t('settings.aiProviders.noMatch')"
            :image-size="72"
            class="provider-empty"
          />
        </div>
      </div>

      <!-- 供应商编辑对话框 -->
      <el-dialog
        v-model="providerDialogVisible"
        :title="providerDialogTitle"
        width="600px"
        :close-on-click-modal="false"
        class="provider-dialog"
        append-to-body
        @closed="onProviderDialogClosed"
      >
        <el-form :model="providerForm" label-width="88px" size="small" class="provider-form">
          <!-- 基础 -->
          <div class="pf-group">
            <div class="pf-group-title">{{ t('settings.aiProviders.basic') }}</div>
            <div class="provider-form-row">
              <el-form-item :label="t('settings.aiProviders.providerKey')" style="flex:1">
                <el-input
                  v-model="providerForm.providerKey"
                  :placeholder="t('settings.aiProviders.providerKeyPlaceholder')"
                  :disabled="!!providerForm.id"
                  @change="onProviderKeyInput"
                />
              </el-form-item>
              <el-form-item :label="t('settings.aiProviders.providerName')" style="flex:1">
                <el-input v-model="providerForm.providerName" :placeholder="t('settings.aiProviders.providerNamePlaceholder')" />
              </el-form-item>
            </div>
            <el-form-item label="Base URL">
              <el-input v-model="providerForm.baseUrl" placeholder="https://api.openai.com" @change="onProviderEndpointChange" />
            </el-form-item>
            <el-form-item :label="t('settings.aiProviders.apiKey')">
              <div class="pf-model-row">
                <el-input
                  v-model="providerForm.apiKey"
                  type="password"
                  show-password
                  :placeholder="providerForm.id ? t('settings.aiProviders.apiKeyPlaceholderEdit') : t('settings.aiProviders.apiKeyPlaceholderNew')"
                  class="pf-model-select"
                  @change="onProviderEndpointChange"
                />
                <el-button
                  v-if="providerConsoleLink"
                  :icon="Link"
                  @click="openProviderConsole"
                >{{ t('settings.aiProviders.getKey') }}</el-button>
              </div>
              <div v-if="providerForm.id" class="form-hint">{{ t('settings.aiProviders.apiKeyHintEdit') }}</div>
            </el-form-item>
            <el-form-item :label="t('settings.aiProviders.model')">
              <div class="pf-model-row">
                <el-select
                  v-model="providerForm.model"
                  filterable
                  allow-create
                  default-first-option
                  :loading="modelsLoading"
                  :placeholder="t('settings.aiProviders.modelPlaceholder')"
                  class="pf-model-select"
                >
                  <el-option v-for="m in modelOptions" :key="m" :label="m" :value="m" />
                </el-select>
                <el-button
                  :icon="Refresh"
                  :loading="modelsLoading"
                  @click="refreshProviderModels"
                >{{ t('settings.aiProviders.fetchModels') }}</el-button>
              </div>
              <div class="pf-model-hint" :class="{ 'is-fallback': isFallback }">
                <el-icon :size="12"><component :is="isFallback ? WarningFilled : SuccessFilled" /></el-icon>
                <span>{{ modelsMessage || t('settings.aiProviders.models.hintIdle') }}</span>
              </div>
            </el-form-item>
          </div>

          <!-- 高级 -->
          <el-collapse v-model="providerAdvancedOpen" class="pf-collapse">
            <el-collapse-item name="advanced">
              <template #title>
                <span class="pf-group-title">{{ t('settings.aiProviders.advanced') }}</span>
              </template>
              <div class="provider-form-row">
                <el-form-item :label="t('settings.aiProviders.providerType')" style="flex:1">
                  <el-select v-model="providerForm.providerType" style="width: 100%">
                    <el-option :label="t('settings.aiProviders.providerTypeOpenAI')" value="openai_compatible" />
                    <el-option label="Anthropic" value="anthropic" />
                  </el-select>
                </el-form-item>
                <el-form-item :label="t('settings.aiProviders.region')" style="flex:1">
                  <el-radio-group v-model="providerForm.region" size="small">
                    <el-radio-button label="domestic">{{ t('settings.aiProviders.domestic') }}</el-radio-button>
                    <el-radio-button label="global">{{ t('settings.aiProviders.international') }}</el-radio-button>
                  </el-radio-group>
                </el-form-item>
              </div>
              <el-form-item label="Completions">
                <el-input v-model="providerForm.completionsPath" placeholder="/v1/chat/completions" />
              </el-form-item>
              <el-form-item label="Temperature">
                <el-slider v-model="providerForm.temperature" :min="0" :max="2" :step="0.1" show-input :show-input-controls="false" />
              </el-form-item>
              <div class="provider-form-row">
                <el-form-item label="Max Tokens" style="flex:1">
                  <el-input-number v-model="providerForm.maxTokens" :min="100" :max="16000" :step="100" controls-position="right" style="width:100%" />
                </el-form-item>
                <el-form-item :label="t('settings.aiProviders.timeout')" style="flex:1">
                  <el-input-number v-model="providerForm.timeoutSeconds" :min="5" :max="300" :step="5" controls-position="right" style="width:100%" />
                </el-form-item>
              </div>
              <div class="provider-form-row">
                <el-form-item :label="t('settings.aiProviders.sortOrder')" style="flex:1">
                  <el-input-number v-model="providerForm.sortOrder" :min="0" :max="999" controls-position="right" style="width:100%" />
                </el-form-item>
                <el-form-item :label="t('settings.aiProviders.enabled')" style="flex:1">
                  <div class="pf-switch-row">
                    <span class="pf-switch-item">
                      <el-switch v-model="providerForm.isDefault" size="small" />
                      <span>{{ t('settings.aiProviders.switchDefault') }}</span>
                    </span>
                    <span class="pf-switch-item">
                      <el-switch v-model="providerForm.enabled" size="small" />
                      <span>{{ t('settings.aiProviders.switchEnabled') }}</span>
                    </span>
                  </div>
                </el-form-item>
              </div>
            </el-collapse-item>
          </el-collapse>
        </el-form>
        <template #footer>
          <div class="dlg-footer">
            <div></div>
            <div class="dlg-footer-right">
              <el-button class="dlg-btn" @click="providerDialogVisible = false">{{ t('settings.aiProviders.cancel') }}</el-button>
              <el-button type="primary" class="dlg-btn" :loading="providerSaving" @click="saveProvider">{{ t('settings.aiProviders.save') }}</el-button>
            </div>
          </div>
        </template>
      </el-dialog>

      <!-- MCP 服务 -->
      <McpSettingsPanel v-if="activeSection === 'mcp'" />

      <div v-if="activeSection === 'shortcuts'" class="settings-section card">
        <h3 class="section-title">{{ t('settings.shortcuts.title') }}</h3>
        <div class="shortcut-list">
          <div v-for="group in shortcutGroupNames" :key="group" class="shortcut-group">
            <div class="shortcut-group-title">{{ group }}</div>
            <div v-for="def in shortcutsInGroup(group)" :key="def.id" class="shortcut-row">
              <span class="shortcut-label">{{ def.label }}</span>
              <div class="shortcut-binding-area">
                <template v-if="recordingId === def.id">
                  <button class="shortcut-record-btn is-recording" @click="cancelRecord">
                    {{ t('settings.shortcuts.recording') }}
                  </button>
                </template>
                <template v-else>
                  <span class="shortcut-keys">
                    <kbd v-for="k in shortcutStore.bindingParts(shortcutStore.getBinding(def.id))" :key="k">{{ k }}</kbd>
                  </span>
                  <button
                    v-if="def.scope !== 'component'"
                    class="shortcut-record-btn"
                    @click="startRecord(def.id)"
                  >{{ t('settings.shortcuts.record') }}</button>
                  <button
                    v-if="shortcutStore.overrides[def.id]"
                    class="shortcut-reset-btn"
                    @click="shortcutStore.resetBinding(def.id)"
                  >{{ t('settings.shortcuts.reset') }}</button>
                </template>
              </div>
            </div>
          </div>
        </div>
        <div class="shortcut-actions">
          <el-button size="small" @click="shortcutStore.resetAll()">{{ t('settings.shortcuts.resetAll') }}</el-button>
        </div>
      </div>

      <!-- 虚拟主键 -->
      <div v-if="activeSection === 'virtualKeys'" class="settings-section card">
        <h3 class="section-title">{{ t('settings.virtualKeys.title') }}</h3>
        <p class="setting-desc" style="margin-bottom:16px">
          {{ t('settings.virtualKeys.desc') }}
        </p>
        <el-table :data="virtualKeyList" size="small" style="width:100%" :empty-text="t('settings.virtualKeys.emptyText')">
          <el-table-column prop="table" :label="t('settings.virtualKeys.table')" min-width="200" />
          <el-table-column prop="strategy" :label="t('settings.virtualKeys.strategy')" width="160">
            <template #default="{ row }">
              <el-tag v-if="row.useAllColumns" size="small" type="info">{{ t('settings.virtualKeys.strategyAll') }}</el-tag>
              <el-tag v-else size="small" type="success">{{ t('settings.virtualKeys.strategyCustom') }}</el-tag>
            </template>
          </el-table-column>
          <el-table-column prop="columns" :label="t('settings.virtualKeys.columns')" min-width="200">
            <template #default="{ row }">
              <span v-if="row.useAllColumns">—</span>
              <span v-else>{{ row.columns?.join(', ') || '—' }}</span>
            </template>
          </el-table-column>
          <el-table-column :label="t('settings.virtualKeys.actions')" width="90" align="center">
            <template #default="{ row }">
              <el-button size="small" type="danger" text @click="removeVk(row.key)">{{ t('settings.virtualKeys.remove') }}</el-button>
            </template>
          </el-table-column>
        </el-table>
      </div>

      <!-- 运行时 -->
      <div v-if="activeSection === 'runtime'" class="settings-section card">
        <div class="section-head">
          <h3 class="section-title">{{ t('settings.runtime.title') }}</h3>
          <el-button size="small" :icon="Refresh" :loading="runtimeLoading" @click="loadRuntimeSettings">{{ t('settings.runtime.refresh') }}</el-button>
        </div>

        <div v-if="!runtimeAvailable" class="runtime-empty">
          {{ t('settings.runtime.notAvailable') }}
        </div>
        <template v-else>
          <div class="setting-row runtime-setting-row">
            <div class="setting-label">
              <div class="setting-name">{{ t('settings.runtime.maxMemory') }}</div>
            </div>
            <div class="runtime-memory-control">
              <el-radio-group v-model="runtimeHeapOption" class="runtime-heap-options">
                <el-radio-button
                  v-for="option in runtimeHeapOptions"
                  :key="option.value"
                  :label="option.value"
                  :disabled="isHeapOptionDisabled(option.value)"
                >
                  {{ option.label }}
                </el-radio-button>
              </el-radio-group>
              <div v-if="runtimeHeapOption === 'custom'" class="runtime-custom">
                <el-input-number
                  v-model="runtimeCustomHeapGb"
                  :min="0.5"
                  :max="runtimeCustomMaxGb"
                  :step="0.5"
                  :precision="1"
                  controls-position="right"
                  class="input-180"
                />
                <span class="unit-hint">GB</span>
              </div>
            </div>
          </div>

          <div class="runtime-status">
            <el-tag :type="runtimeStatusType" effect="light">
              {{ runtimeStatusText }}
            </el-tag>
            <span>{{ t('settings.runtime.currentHeap', { heap: formatRuntimeHeap(runtimeActiveSettings, t('settings.runtime.notStarted')) }) }}</span>
            <span v-if="runtimeJvm">{{ t('settings.runtime.heapUsed', { used: formatMemoryMb(runtimeJvm.heapUsedMb) }) }}</span>
            <span class="runtime-status-hint">
              {{ t('settings.runtime.systemHint', {
                total: formatMemoryMb(runtimeSystem?.totalMemoryMb),
                max: formatMemoryMb(runtimeSystem?.maxRecommendedHeapMb)
              }) }}
            </span>
          </div>

          <div class="runtime-actions">
            <span class="runtime-saved">{{ t('settings.runtime.saved', { heap: formatRuntimeHeap(runtimeSavedSettings) }) }}</span>
            <div class="runtime-action-buttons">
              <el-button size="small" :loading="runtimeSaving" @click="saveRuntimeSettings(false)">{{ t('settings.runtime.save') }}</el-button>
              <el-button size="small" type="primary" :loading="runtimeRestarting" @click="saveRuntimeSettings(true)">
                {{ runtimeCanRestart ? t('settings.runtime.saveAndRestart') : t('settings.runtime.saveNeedRestart') }}
              </el-button>
            </div>
          </div>
        </template>
      </div>

      <!-- 诊断与日志 -->
      <div v-if="activeSection === 'diagnostics'" class="settings-section card">
        <h3 class="section-title">{{ t('settings.diagnostics.title') }}</h3>

        <div class="setting-row">
          <div class="setting-label">
            <div class="setting-name">{{ t('settings.diagnostics.exportPackage') }}</div>
            <div class="setting-desc">
              {{ t('settings.diagnostics.exportPackageDesc1') }}
              {{ t('settings.diagnostics.exportPackageDesc2') }}
            </div>
          </div>
          <el-button
            type="primary"
            :loading="exportingDiagnostics"
            @click="onExportDiagnostics"
          >
            {{ t('settings.diagnostics.exportPackageButton') }}
          </el-button>
        </div>

        <div class="setting-row">
          <div class="setting-label">
            <div class="setting-name">{{ t('settings.diagnostics.logLevel') }}</div>
            <div class="setting-desc">{{ t('settings.diagnostics.logLevelDesc') }}</div>
          </div>
          <el-select v-model="logLevel" style="width: 140px" @change="onLogLevelChange">
            <el-option label="DEBUG" value="DEBUG" />
            <el-option label="INFO" value="INFO" />
            <el-option label="WARN" value="WARN" />
            <el-option label="ERROR" value="ERROR" />
          </el-select>
        </div>

        <div class="log-viewer">
          <div class="log-viewer-header">
            <span class="setting-name">{{ t('settings.diagnostics.backendLog') }}</span>
            <div class="log-viewer-actions">
              <el-select v-model="logLines" style="width: 100px" @change="loadLogs">
                <el-option :label="t('settings.diagnostics.rowLimitOptions.rows100')" :value="100" />
                <el-option :label="t('settings.diagnostics.rowLimitOptions.rows200')" :value="200" />
                <el-option :label="t('settings.diagnostics.rowLimitOptions.rows500')" :value="500" />
                <el-option :label="t('settings.diagnostics.rowLimitOptions.rows1000')" :value="1000" />
              </el-select>
              <el-button :icon="Refresh" size="small" @click="loadLogs">{{ t('settings.diagnostics.refresh') }}</el-button>
            </div>
          </div>
          <el-input
            v-model="logContent"
            type="textarea"
            :rows="20"
            readonly
            resize="none"
          />
        </div>
      </div>

      <!-- 关于 -->
      <div v-if="activeSection === 'about'" class="settings-section card">
        <h3 class="section-title">{{ t('settings.about.title') }}</h3>
        <div class="about-grid">
          <div class="about-row"><span class="k">{{ t('settings.about.product') }}</span><span class="v">{{ t('settings.about.productName') }}</span></div>
          <div class="about-row"><span class="k">{{ t('settings.about.version') }}</span><span class="v">{{ APP_VERSION_LABEL }}</span></div>
          <div class="about-row"><span class="k">{{ t('settings.about.buildDate') }}</span><span class="v">{{ buildDate }}</span></div>
          <div class="about-row"><span class="k">{{ t('settings.about.license') }}</span><span class="v">{{ t('settings.about.licenseFree') }}</span></div>
          <div class="about-row">
            <span class="k">{{ t('settings.about.help') }}</span>
            <span class="v">
              <el-link type="primary" @click="openExternalLink(OFFICIAL_DOCS_URL)">{{ t('settings.about.docs') }}</el-link> ·
              <el-link type="primary" @click="openExternalLink(OFFICIAL_FEEDBACK_URL)">{{ t('settings.about.feedback') }}</el-link>
            </span>
          </div>
        </div>
      </div>
    </section>
  </div>
</template>

<script setup lang="ts">
import { computed, ref, onMounted, watch } from 'vue'
import type { Component } from 'vue'
import { ElMessage, ElMessageBox } from 'element-plus'
import { useI18n } from 'vue-i18n'
import {
  Brush,
  CircleCheck,
  CircleClose,
  Cpu,
  Document,
  Download,
  Edit,
  FolderOpened,
  InfoFilled,
  Key,
  Link,
  Lock,
  MagicStick,
  Plus,
  Refresh,
  RefreshLeft,
  Search,
  Setting,
  SuccessFilled,
  Tools,
  WarningFilled
} from '@element-plus/icons-vue'
import { useRoute } from 'vue-router'
import { useUiStore, type UiThemeMode, type AccentColor, type Wallpaper } from '../stores/ui'
import { SUPPORTED_LOCALES, type AppLocale } from '../i18n'
import { useShortcutStore } from '../stores/shortcuts'
import {
  getRuntimeSettings as getRuntimeSettingsHttp,
  getSettings,
  updateRuntimeSettings as updateRuntimeSettingsHttp
} from '../api/settings'
import { getSystemLogs, setLogLevel } from '../api/system'
import { exportDiagnosticBundle } from '../utils/diagnosticReporter'
import { removeVirtualKey, clearVirtualKeyCache, type VirtualKeyConfig } from '../composables/useVirtualKeySettings'
import { useSettingsTransfer } from '../composables/useSettingsTransfer'
import { useProviderModels } from '../composables/useProviderModels'
import { providerConsoleUrl } from '../utils/providerConsoleLinks'
import SettingsSafetySection from '../components/settings/SettingsSafetySection.vue'
import {
  MAX_RESULT_RUNS_MAX,
  MAX_RESULT_RUNS_MIN,
  QUERY_TIMEOUT_SEC_MAX,
  QUERY_TIMEOUT_SEC_MIN,
  RESULT_ROW_LIMIT_MAX,
  RESULT_ROW_LIMIT_MIN
} from '../settings/settingsSchema'
import {
  listAiProviders,
  saveAiProvider,
  deleteAiProvider,
  setDefaultAiProvider,
  testAiProvider,
  getProviderTemplates,
  type AiProviderConfigItem,
  type AiProviderConfigSaveDTO,
  type ProviderTemplate
} from '../api/ai'
import McpSettingsPanel from '../components/settings/McpSettingsPanel.vue'
import { APP_VERSION_LABEL, OFFICIAL_DOCS_URL, OFFICIAL_FEEDBACK_URL } from '../constants/appMeta'
import { openExternal } from '../utils/openExternal'
import { DATE_TIME_PATTERNS } from '../utils/dateTimeFormatter'
import type { NetworkProxyConfig, SystemProxyInfo } from '../api/network-proxy'
import { getNetworkProxyConfig, saveNetworkProxyConfig, detectSystemProxy, getEffectiveProxy, PROXY_PASSWORD_MASK } from '../api/network-proxy'

const route = useRoute()
const ui = useUiStore()
const settingsTransfer = useSettingsTransfer()
const shortcutStore = useShortcutStore()
const { t } = useI18n()

const localeOptions = computed(() => SUPPORTED_LOCALES.map(option => ({
  value: option.value,
  label: t(option.labelKey)
})))

const densityOptions = computed(() => [
  { label: t('settings.general.compact'), value: 'compact' },
  { label: t('settings.general.cozy'), value: 'cozy' }
])

const accentPresets = computed<{ value: AccentColor; label: string; color: string }[]>(() => [
  { value: 'blue', label: t('settings.appearance.accentColors.blue'), color: '#5b9aff' },
  { value: 'purple', label: t('settings.appearance.accentColors.purple'), color: '#a78bfa' },
  { value: 'cyan', label: t('settings.appearance.accentColors.cyan'), color: '#22c1e8' },
  { value: 'green', label: t('settings.appearance.accentColors.green'), color: '#34d399' },
  { value: 'amber', label: t('settings.appearance.accentColors.amber'), color: '#f3a815' },
  { value: 'orange', label: t('settings.appearance.accentColors.orange'), color: '#fb923c' },
  { value: 'red', label: t('settings.appearance.accentColors.red'), color: '#ef4444' },
  { value: 'pink', label: t('settings.appearance.accentColors.pink'), color: '#ec4899' },
])

const wallpaperPresets = computed<{ value: Wallpaper; label: string; previewClass: string }[]>(() => [
  { value: 'none', label: t('settings.appearance.wallpaperPresets.none'), previewClass: 'wp-preview-none' },
  { value: 'aurora', label: t('settings.appearance.wallpaperPresets.aurora'), previewClass: 'wp-preview-aurora' },
  { value: 'nebula', label: t('settings.appearance.wallpaperPresets.nebula'), previewClass: 'wp-preview-nebula' },
  { value: 'mesh', label: t('settings.appearance.wallpaperPresets.mesh'), previewClass: 'wp-preview-mesh' },
  { value: 'frost', label: t('settings.appearance.wallpaperPresets.frost'), previewClass: 'wp-preview-frost' },
  { value: 'particles', label: t('settings.appearance.wallpaperPresets.particles'), previewClass: 'wp-preview-particles' },
  { value: 'custom', label: t('settings.appearance.wallpaperPresets.custom'), previewClass: 'wp-preview-custom' },
])

interface SectionDef {
  id: string
  labelKey?: string
  label?: string
  labelEn?: string
  icon: Component
}

const sections: SectionDef[] = [
  { id: 'general', labelKey: 'settings.sections.general', icon: Setting },
  { id: 'appearance', labelKey: 'settings.sections.appearance', icon: Brush },
  { id: 'editor', labelKey: 'settings.sections.editor', icon: Edit },
  { id: 'query', labelKey: 'settings.sections.query', icon: Document },
  { id: 'safety', labelKey: 'settings.sections.safety', icon: Lock },
  { id: 'network', labelKey: 'settings.sections.network', icon: Link },
  { id: 'ai', labelKey: 'settings.sections.ai', icon: Cpu },
  { id: 'aiProviders', labelKey: 'settings.sections.aiProviders', icon: Link },
  { id: 'mcp', labelKey: 'settings.sections.mcp', icon: Link },
  { id: 'shortcuts', labelKey: 'settings.sections.shortcuts', icon: Document },
  { id: 'virtualKeys', labelKey: 'settings.sections.virtualKeys', icon: Key },
  { id: 'runtime', labelKey: 'settings.sections.runtime', icon: Tools },
  { id: 'diagnostics', labelKey: 'settings.sections.diagnostics', icon: Tools },
  { id: 'about', labelKey: 'settings.sections.about', icon: InfoFilled }
]

const activeSection = ref<string>(typeof route.query.section === 'string' ? route.query.section : 'general')

function sectionLabel(section: SectionDef) {
  if (section.labelKey) return t(section.labelKey)
  return ui.locale === 'en-US' ? section.labelEn || section.label || section.id : section.label || section.id
}

const shortcutGroupNames = computed(() => {
  const groups = new Set<string>()
  for (const d of shortcutStore.definitions) groups.add(d.group)
  return [...groups]
})

function shortcutsInGroup(group: string) {
  return shortcutStore.definitions.filter(d => d.group === group)
}

/* ======= 网络代理配置 ======= */
const proxyMode = ref<'SYSTEM' | 'MANUAL' | 'DIRECT'>('SYSTEM')
const manualProxy = ref({
  type: 'HTTP',
  host: '',
  port: 7890,
  username: '',
  password: ''
})
const systemProxyInfo = ref<SystemProxyInfo | null>(null)
const effectiveProxyInfo = ref<SystemProxyInfo | null>(null)
const proxySaving = ref(false)

/** JDK HttpClient 会忽略 SOCKS 代理直接出网，配置看着生效其实没生效 */
const isSocksProxy = computed(() => manualProxy.value.type?.toUpperCase().startsWith('SOCKS') ?? false)
/** 密码为掩码 = 后端已存有密码且本次未改动 */
const passwordIsMasked = computed(() => manualProxy.value.password === PROXY_PASSWORD_MASK)

const proxyModeOptions = computed(() => [
  { label: t('settings.network.proxyModeSystem'), value: 'SYSTEM' },
  { label: t('settings.network.proxyModeManual'), value: 'MANUAL' },
  { label: t('settings.network.proxyModeDirect'), value: 'DIRECT' }
])

async function loadProxyConfig() {
  try {
    const config = await getNetworkProxyConfig()
    proxyMode.value = config.mode
    if (config.manual) {
      manualProxy.value = {
        type: config.manual.type,
        host: config.manual.host,
        port: config.manual.port,
        username: config.manual.username || '',
        // 后端返回的是掩码而非真实密码，原样保留：保存时回传掩码即沿用已存密码，
        // 只改主机/端口不会把密码抹掉；用户清空则送空串，后端按"删除密码"处理。
        password: config.manual.password || ''
      }
    }

    // 检测系统代理
    systemProxyInfo.value = await detectSystemProxy()

    // 获取生效的代理
    effectiveProxyInfo.value = await getEffectiveProxy()
  } catch (e) {
    console.error('Failed to load proxy config:', e)
  }
}

async function saveProxyConfigToBackend() {
  proxySaving.value = true
  try {
    const config: NetworkProxyConfig = {
      mode: proxyMode.value,
      manual: proxyMode.value === 'MANUAL' ? { ...manualProxy.value } : undefined
    }
    await saveNetworkProxyConfig(config)

    // 后端动态 ProxySelector 会立即失效旧缓存；刷新实际生效信息供用户确认。
    effectiveProxyInfo.value = await getEffectiveProxy()

    ElMessage.success(t('settings.network.saveSuccess'))
  } catch (e: any) {
    console.error('Failed to save proxy config:', e)
    ElMessage.error(e.message || t('settings.network.saveFailed'))
  } finally {
    proxySaving.value = false
  }
}

/* ======= 快捷键 ======= */
const recordingId = ref<string | null>(null)
let recordHandler: ((e: KeyboardEvent) => void) | null = null

function startRecord(id: string) {
  recordingId.value = id
  recordHandler = (e: KeyboardEvent) => {
    e.preventDefault()
    e.stopPropagation()
    if (e.key === 'Escape') {
      cancelRecord()
      return
    }
    if (['Control', 'Shift', 'Alt', 'Meta'].includes(e.key)) return

    const binding = shortcutStore.eventToBinding(e)
    const collisions = shortcutStore.findCollisions(id, binding)
    if (collisions.length > 0) {
      ElMessage.warning(t('settings.messages.shortcutConflict', { label: collisions[0].label }))
      cancelRecord()
      return
    }
    shortcutStore.setBinding(id, binding)
    cancelRecord()
  }
  document.addEventListener('keydown', recordHandler, true)
}

function cancelRecord() {
  recordingId.value = null
  if (recordHandler) {
    document.removeEventListener('keydown', recordHandler, true)
    recordHandler = null
  }
}

onMounted(() => {
  if (route.query.section === 'shortcuts') {
    activeSection.value = 'shortcuts'
  }
  // 加载网络代理配置
  loadProxyConfig()
})

const buildDate = computed(() => new Date().toISOString().slice(0, 10))

/* ======= 运行时配置 ======= */
type RuntimeHeapOption = 'auto' | '1024' | '2048' | '4096' | '6144' | '8192' | 'custom'
type RuntimeHeapMode = 'auto' | 'preset' | 'custom'

interface RuntimeSettings {
  backendMaxHeapMode: RuntimeHeapMode
  backendMaxHeapMb: number | null
}

interface RuntimeSystemMemory {
  totalMemoryMb: number
  defaultJvmMaxHeapMb: number
  maxRecommendedHeapMb: number
  presetsMb: number[]
}

interface RuntimeJvmMemory {
  heapUsedMb: number
  heapCommittedMb: number
  heapMaxMb: number
}

interface RuntimeSettingsResponse {
  settings: RuntimeSettings
  activeSettings: RuntimeSettings | null
  system: RuntimeSystemMemory
  jvm?: RuntimeJvmMemory
}

const runtimeHeapOptions = computed<{ value: RuntimeHeapOption; label: string }[]>(() => [
  { value: 'auto', label: t('settings.runtime.heapOptions.auto') },
  { value: '1024', label: '1 GB' },
  { value: '2048', label: '2 GB' },
  { value: '4096', label: '4 GB' },
  { value: '6144', label: '6 GB' },
  { value: '8192', label: '8 GB' },
  { value: 'custom', label: t('settings.runtime.heapOptions.custom') }
])

const runtimeHeapOption = ref<RuntimeHeapOption>('auto')
const runtimeCustomHeapGb = ref(2)
const runtimeSavedSettings = ref<RuntimeSettings | null>(null)
const runtimeActiveSettings = ref<RuntimeSettings | null>(null)
const runtimeSystem = ref<RuntimeSystemMemory | null>(null)
const runtimeJvm = ref<RuntimeJvmMemory | null>(null)
const runtimeLoading = ref(false)
const runtimeSaving = ref(false)
const runtimeRestarting = ref(false)
const runtimeAvailable = computed(() => true)
const runtimeCanRestart = computed(() => Boolean((window as any).electronAPI?.restartBackend))
const runtimeCustomMaxGb = computed(() => {
  const maxMb = runtimeSystem.value?.maxRecommendedHeapMb || 8192
  return Math.max(0.5, Math.floor(maxMb / 512) / 2)
})
const runtimeDirty = computed(() => {
  if (!runtimeActiveSettings.value) return false
  const draft = buildRuntimeSettingsDraft()
  return draft.backendMaxHeapMode !== runtimeActiveSettings.value.backendMaxHeapMode ||
    draft.backendMaxHeapMb !== runtimeActiveSettings.value.backendMaxHeapMb
})
const runtimeStatusText = computed(() => {
  if (!runtimeActiveSettings.value) return t('settings.runtime.statusNotManaged')
  return runtimeDirty.value ? t('settings.runtime.statusPending') : t('settings.runtime.statusActive')
})
const runtimeStatusType = computed(() => {
  if (!runtimeActiveSettings.value) return 'info'
  return runtimeDirty.value ? 'warning' : 'success'
})

function formatMemoryMb(value?: number | null) {
  if (value === null || value === undefined) return t('settings.runtime.unknown')
  if (value < 1024) return `${value} MB`
  const gb = value / 1024
  return `${Number.isInteger(gb) ? gb : gb.toFixed(1)} GB`
}

function formatRuntimeHeap(settings: RuntimeSettings | null, emptyText = t('settings.runtime.heapOptions.auto')) {
  if (!settings) return emptyText
  if (!settings.backendMaxHeapMb) return t('settings.runtime.heapOptions.auto')
  return formatMemoryMb(settings.backendMaxHeapMb)
}

function runtimeSettingsToDraft(settings: RuntimeSettings | null) {
  if (!settings || !settings.backendMaxHeapMb) {
    runtimeHeapOption.value = 'auto'
    return
  }
  const preset = String(settings.backendMaxHeapMb) as RuntimeHeapOption
  runtimeHeapOption.value = settings.backendMaxHeapMode === 'preset' && runtimeHeapOptions.value.some(o => o.value === preset)
    ? preset
    : 'custom'
  runtimeCustomHeapGb.value = Math.max(0.5, Number((settings.backendMaxHeapMb / 1024).toFixed(1)))
}

function buildRuntimeSettingsDraft(): RuntimeSettings {
  if (runtimeHeapOption.value === 'auto') {
    return { backendMaxHeapMode: 'auto', backendMaxHeapMb: null }
  }
  if (runtimeHeapOption.value === 'custom') {
    return {
      backendMaxHeapMode: 'custom',
      backendMaxHeapMb: Math.round(runtimeCustomHeapGb.value * 1024)
    }
  }
  return {
    backendMaxHeapMode: 'preset',
    backendMaxHeapMb: Number(runtimeHeapOption.value)
  }
}

function isHeapOptionDisabled(value: RuntimeHeapOption) {
  if (value === 'auto' || value === 'custom') return false
  const maxMb = runtimeSystem.value?.maxRecommendedHeapMb
  return Boolean(maxMb && Number(value) > maxMb)
}

function validateRuntimeSettingsDraft(settings: RuntimeSettings) {
  if (!settings.backendMaxHeapMb) return true
  const maxMb = runtimeSystem.value?.maxRecommendedHeapMb || 8192
  if (settings.backendMaxHeapMb < 512 || settings.backendMaxHeapMb > maxMb) {
    ElMessage.warning(t('settings.runtime.memoryRangeWarning', { max: formatMemoryMb(maxMb) }))
    return false
  }
  return true
}

async function loadRuntimeSettings() {
  const api = (window as any).electronAPI
  runtimeLoading.value = true
  try {
    let res = (api?.getRuntimeSettings
      ? await api.getRuntimeSettings()
      : await getRuntimeSettingsHttp()) as RuntimeSettingsResponse
    if (api?.getRuntimeSettings && !res.jvm) {
      try {
        const serverRes = await getRuntimeSettingsHttp()
        res = { ...res, system: serverRes.system || res.system, jvm: serverRes.jvm || res.jvm }
      } catch {
        // Desktop settings can still work if the backend metrics endpoint is unavailable.
      }
    }
    runtimeSystem.value = res.system
    runtimeJvm.value = res.jvm || null
    runtimeSavedSettings.value = res.settings
    runtimeActiveSettings.value = res.activeSettings
    runtimeSettingsToDraft(res.settings)
  } catch (e: any) {
    ElMessage.error(e?.message || t('settings.runtime.loadFailed'))
  } finally {
    runtimeLoading.value = false
  }
}

async function saveRuntimeSettings(restart: boolean) {
  const api = (window as any).electronAPI
  const next = buildRuntimeSettingsDraft()
  if (!validateRuntimeSettingsDraft(next)) return
  runtimeSaving.value = !restart
  runtimeRestarting.value = restart
  try {
    const res = (api?.saveRuntimeSettings
      ? await api.saveRuntimeSettings(next)
      : await updateRuntimeSettingsHttp(next)) as RuntimeSettingsResponse
    runtimeSystem.value = res.system
    runtimeJvm.value = res.jvm || null
    runtimeSavedSettings.value = res.settings
    runtimeActiveSettings.value = res.activeSettings
    runtimeSettingsToDraft(res.settings)
    if (restart) {
      if (!api?.restartBackend) {
        ElMessage.warning(t('settings.runtime.saveSuccessManual'))
        return
      }
      const restartRes = await api.restartBackend()
      if (!restartRes?.success) throw new Error(restartRes?.error || t('settings.runtime.restartFailed'))
      ElMessage.success(t('settings.runtime.saveSuccessRestart'))
    } else {
      ElMessage.success(t('settings.runtime.saveSuccess'))
    }
    await loadRuntimeSettings()
  } catch (e: any) {
    ElMessage.error(e?.message || t('settings.runtime.saveFailed'))
  } finally {
    runtimeSaving.value = false
    runtimeRestarting.value = false
  }
}

/* ======= 虚拟主键管理 ======= */
interface VkListItem {
  key: string
  table: string
  useAllColumns: boolean
  columns?: string[]
}

const virtualKeyList = ref<VkListItem[]>([])

async function loadVirtualKeys() {
  try {
    const res = await getSettings('virtual_keys')
    const text = ((res as any)?.data ?? res ?? '{}') as string
    if (!text) {
      virtualKeyList.value = []
      return
    }
    const parsed = JSON.parse(text) as Record<string, VirtualKeyConfig>
    virtualKeyList.value = Object.entries(parsed).map(([key, config]) => {
      const parts = key.split(':')
      const tableName = parts.length >= 3 ? parts.slice(2).join(':') : key
      return {
        key,
        table: tableName,
        useAllColumns: config.useAllColumns,
        columns: config.columns
      }
    })
  } catch {
    virtualKeyList.value = []
  }
}

async function removeVk(key: string) {
  try {
    await ElMessageBox.confirm(t('settings.messages.virtualKeyDeleteConfirm'), t('settings.messages.virtualKeyDeleteTitle'), { type: 'warning' })
  } catch { return }
  const parts = key.split(':')
  const dsId = Number(parts[0] || 0)
  const db = parts[1] === '_' ? '' : (parts[1] || '')
  const table = parts.slice(2).join(':')
  try {
    await removeVirtualKey(dsId, db, table)
    clearVirtualKeyCache()
    await loadVirtualKeys()
    ElMessage.success(t('settings.messages.virtualKeyDeleted'))
  } catch (e) {
    ElMessage.error(t('settings.messages.virtualKeyDeleteFailed'))
  }
}

const logLines = ref(200)
const logList = ref<string[]>([])
const logContent = computed(() => logList.value.join('\n'))
const logLevel = ref('INFO')

const exportingDiagnostics = ref(false)

async function onExportDiagnostics() {
  exportingDiagnostics.value = true
  try {
    const res = await exportDiagnosticBundle()
    if (!res) {
      ElMessage.warning(t('settings.messages.diagnosticsNotSupported'))
      return
    }
    if (res.canceled) return
    if (res.success) {
      ElMessage.success(t('settings.messages.diagnosticsExported', { size: ((res.bytes ?? 0) / 1024).toFixed(0) }))
    } else {
      ElMessage.error(res.error || t('settings.messages.diagnosticsExportFailed'))
    }
  } catch (e: any) {
    ElMessage.error(e?.message || t('settings.messages.diagnosticsExportFailed'))
  } finally {
    exportingDiagnostics.value = false
  }
}

async function loadLogs() {
  try {
    const res = await getSystemLogs(logLines.value)
    logList.value = (res as any)?.data ?? res ?? []
  } catch (e) {
    ElMessage.error(t('settings.messages.logLoadFailed'))
  }
}

async function onLogLevelChange(val: string) {
  try {
    await setLogLevel(val)
    ElMessage.success(t('settings.messages.logLevelChanged', { level: val }))
  } catch (e) {
    ElMessage.error(t('settings.messages.logLevelChangeFailed'))
  }
}

const importFileInput = ref<HTMLInputElement>()
const wallpaperFileInput = ref<HTMLInputElement>()

function onWallpaperSelect(value: Wallpaper) {
  if (value === 'custom') {
    if (!ui.customWallpaper) {
      wallpaperFileInput.value?.click()
    } else {
      ui.applyWallpaper('custom')
    }
  } else {
    ui.applyWallpaper(value)
  }
}

function compressImage(file: File, maxWidth: number, maxHeight: number, quality: number): Promise<string> {
  return new Promise((resolve, reject) => {
    const img = new Image()
    const url = URL.createObjectURL(file)
    img.onload = () => {
      URL.revokeObjectURL(url)
      let { width, height } = img
      if (width > maxWidth || height > maxHeight) {
        const ratio = Math.min(maxWidth / width, maxHeight / height)
        width = Math.round(width * ratio)
        height = Math.round(height * ratio)
      }
      const canvas = document.createElement('canvas')
      canvas.width = width
      canvas.height = height
      const ctx = canvas.getContext('2d')
      if (!ctx) { reject(new Error('canvas')); return }
      ctx.drawImage(img, 0, 0, width, height)
      resolve(canvas.toDataURL('image/jpeg', quality))
    }
    img.onerror = () => reject(new Error('load'))
    img.src = url
  })
}

async function onWallpaperFileSelected(e: Event) {
  const input = e.target as HTMLInputElement
  const file = input.files?.[0]
  input.value = ''
  if (!file) return
  if (file.size > 10 * 1024 * 1024) {
    ElMessage.warning(t('settings.messages.imageSizeLimit'))
    return
  }
  try {
    const base64 = await compressImage(file, 1920, 1080, 0.7)
    ui.customWallpaper = base64
    ui.applyWallpaper('custom')
    ElMessage.success(t('settings.messages.wallpaperApplied'))
  } catch {
    ElMessage.error(t('settings.messages.imageProcessFailed'))
  }
}

function clearCustomWallpaper() {
  ui.customWallpaper = ''
  ui.applyWallpaper('none')
  ElMessage.success(t('settings.messages.wallpaperCleared'))
}

/* ======= 导入 / 导出 / 恢复默认 ======= */

async function exportSettings() {
  const payload = await settingsTransfer.exportSettingsSnapshot()
  const blob = new Blob(
    [JSON.stringify({ version: 1, exportedAt: new Date().toISOString(), settings: payload }, null, 2)],
    { type: 'application/json;charset=utf-8' }
  )
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = `magic-sql-settings-${Date.now()}.json`
  document.body.appendChild(a)
  a.click()
  document.body.removeChild(a)
  setTimeout(() => URL.revokeObjectURL(url), 0)
  ElMessage.success(t('settings.messages.exported'))
}

async function onImportFileSelected(e: Event) {
  const input = e.target as HTMLInputElement
  const file = input.files?.[0]
  input.value = ''
  if (!file) return
  try {
    const text = await file.text()
    const payload = JSON.parse(text)
    if (!payload.settings || typeof payload.settings !== 'object') {
      ElMessage.error(t('settings.messages.invalidFile'))
      return
    }
    try {
      await settingsTransfer.applyAndPersistImportedSettings(payload.settings)
    } catch {
      ElMessage.warning(t('settings.messages.importedSyncFailed'))
      return
    }
    ElMessage.success(t('settings.messages.imported'))
  } catch {
    ElMessage.error(t('settings.messages.readFailed'))
  }
}

async function resetSettings() {
  try {
    await ElMessageBox.confirm(
      t('settings.messages.resetConfirm'),
      t('settings.messages.resetTitle'),
      {
        confirmButtonText: t('settings.reset'),
        cancelButtonText: t('common.cancel'),
        confirmButtonClass: 'el-button--danger',
        type: 'warning'
      }
    )
  } catch {
    return
  }
  try {
    await settingsTransfer.resetToDefaultsAndPersist()
  } catch {
    ElMessage.warning(t('settings.messages.resetSyncFailed'))
    return
  }
  ElMessage.success(t('settings.messages.resetDone'))
}

/* ======= AI 供应商配置管理 ======= */
const aiProviderList = ref<AiProviderConfigItem[]>([])
const enabledAiProviderList = computed(() => aiProviderList.value.filter(p => p.enabled))
const providerLoading = ref(false)
const providerSaving = ref(false)
const providerDialogVisible = ref(false)
const providerDialogEditName = ref('')
const providerDialogTitle = computed(() => providerDialogEditName.value
  ? t('settings.aiProviders.dialogEditTitle', { name: providerDialogEditName.value })
  : t('settings.aiProviders.dialogAddTitle'))
const selectedTemplate = ref<number | null>(null)
const providerTemplates = ref<ProviderTemplate[]>([])

const providerFilter = ref<'all' | 'enabled' | 'configured'>('all')
const providerKeyword = ref('')
const providerAdvancedOpen = ref<string[]>([])
const testingProviderId = ref<number | null>(null)

// 模型候选走后端：实时拉供应商 /models，失败时回落到后端内置目录
const {
  modelOptions,
  modelsLoading,
  modelsMessage,
  isFallback,
  loadPresets,
  presetOf,
  loadModels,
  reset: resetModelOptions
} = useProviderModels()

const configuredProviderCount = computed(() => aiProviderList.value.filter(p => p.hasApiKey).length)

const filteredProviderList = computed(() => {
  const kw = providerKeyword.value.trim().toLowerCase()
  return aiProviderList.value.filter(p => {
    if (providerFilter.value === 'enabled' && !p.enabled) return false
    if (providerFilter.value === 'configured' && !p.hasApiKey) return false
    if (!kw) return true
    return `${p.providerName} ${p.providerKey} ${p.model}`.toLowerCase().includes(kw)
  })
})

function providerEndpoint(row: AiProviderConfigItem): string {
  const base = (row.baseUrl || '').replace(/\/+$/, '')
  const path = row.completionsPath || '/v1/chat/completions'
  return base + (path.startsWith('/') ? path : `/${path}`)
}

const providerForm = ref<AiProviderConfigSaveDTO>({
  providerKey: '',
  providerName: '',
  providerType: 'openai_compatible',
  baseUrl: '',
  completionsPath: '/v1/chat/completions',
  model: '',
  apiKey: '',
  temperature: 0.2,
  maxTokens: 1000,
  timeoutSeconds: 60,
  isDefault: false,
  enabled: true,
  region: 'global',
  sortOrder: 0
})

/** 当前编辑供应商的 Key 申请页；空串表示无已知入口（自定义供应商 / Ollama） */
const providerConsoleLink = computed(() => providerConsoleUrl(providerForm.value.providerKey))

async function openProviderConsole() {
  const url = providerConsoleLink.value
  if (!url) return
  await openExternal(url)
}

async function openExternalLink(url: string) {
  await openExternal(url)
}

async function loadProviders() {
  providerLoading.value = true
  try {
    const res = await listAiProviders()
    aiProviderList.value = (res as any)?.data ?? res ?? []
    syncDefaultProviderFromList()
  } catch (e) {
    ElMessage.error(t('settings.aiProviders.loadFailed'))
  }
  providerLoading.value = false
}

function syncDefaultProviderFromList() {
  const enabled = enabledAiProviderList.value
  const backendDefault = enabled.find(p => p.isDefault)
  if (backendDefault) {
    ui.aiDefaultProvider = backendDefault.providerKey
    return
  }
  if (!enabled.some(p => p.providerKey === ui.aiDefaultProvider)) {
    ui.aiDefaultProvider = enabled[0]?.providerKey || ''
  }
}

async function onDefaultProviderChange(providerKey: string | number | boolean | undefined) {
  const key = String(providerKey || '')
  const provider = enabledAiProviderList.value.find(p => p.providerKey === key)
  if (!provider) return
  try {
    await setDefaultAiProvider(provider.id)
    ui.aiDefaultProvider = provider.providerKey
    ElMessage.success(t('settings.aiProviders.setDefaultSuccess'))
    await loadProviders()
  } catch (e: any) {
    ElMessage.error(e?.message || t('settings.aiProviders.setDefaultFailed'))
    await loadProviders()
  }
}

async function loadTemplates() {
  try {
    const res = await getProviderTemplates()
    providerTemplates.value = (res as any)?.data ?? res ?? []
  } catch { /* ignore */ }
}

async function onTemplateSelect(templateId: number) {
  if (!templateId) return
  const tpl = providerTemplates.value.find(t => t.id === templateId)
  if (!tpl) return
  try {
    await ElMessageBox.confirm(
      t('settings.aiProviders.enableTemplateConfirm', { name: tpl.providerName }),
      t('settings.aiProviders.enableTemplateTitle'),
      { type: 'info' }
    )
  } catch { selectedTemplate.value = null; return }
  const existing = aiProviderList.value.find(p => p.providerKey === tpl.providerKey)
  if (existing) {
    // 已存在则启用
    await toggleEnabled(existing, true)
  } else {
    // 从模板复制数据
    const all = await listAiProviders()
    const allList = (all as any)?.data ?? all ?? []
    const templateItem = allList.find((p: AiProviderConfigItem) => p.id === templateId)
    if (templateItem) {
      await saveAiProvider({
        id: templateItem.id,
        providerKey: templateItem.providerKey,
        providerName: templateItem.providerName,
        providerType: templateItem.providerType,
        baseUrl: templateItem.baseUrl,
        completionsPath: templateItem.completionsPath,
        model: templateItem.model,
        temperature: templateItem.temperature ?? 0.2,
        maxTokens: templateItem.maxTokens ?? 1000,
        timeoutSeconds: templateItem.timeoutSeconds ?? 60,
        enabled: true,
        region: templateItem.region ?? 'global',
        sortOrder: templateItem.sortOrder ?? 0
      })
      ElMessage.success(t('settings.aiProviders.enabledSuccess'))
      await loadProviders()
    }
  }
  selectedTemplate.value = null
}

function openAddProvider() {
  providerDialogEditName.value = ''
  providerForm.value = {
    providerKey: '',
    providerName: '',
    providerType: 'openai_compatible',
    baseUrl: '',
    completionsPath: '/v1/chat/completions',
    model: '',
    apiKey: '',
    temperature: 0.2,
    maxTokens: 8000,
    timeoutSeconds: 60,
    isDefault: false,
    enabled: true,
    region: 'global',
    sortOrder: aiProviderList.value.length
  }
  providerAdvancedOpen.value = ['advanced'] // 自定义添加通常需要填路径
  resetModelOptions()
  providerDialogVisible.value = true
}

function editProvider(row: AiProviderConfigItem) {
  providerDialogEditName.value = row.providerName
  providerForm.value = {
    id: row.id,
    providerKey: row.providerKey,
    providerName: row.providerName,
    providerType: row.providerType,
    baseUrl: row.baseUrl,
    completionsPath: row.completionsPath || '/v1/chat/completions',
    model: row.model,
    apiKey: '', // 不展示原值
    temperature: row.temperature ?? 0.2,
    maxTokens: row.maxTokens ?? 8000,
    timeoutSeconds: row.timeoutSeconds ?? 60,
    isDefault: row.isDefault,
    enabled: row.enabled,
    region: row.region || 'global',
    sortOrder: row.sortOrder ?? 0
  }
  providerAdvancedOpen.value = []
  resetModelOptions(row.model)
  providerDialogVisible.value = true
  // 已配 Key 的直接预拉一次，用户打开就能看到真实模型清单
  if (row.hasApiKey) {
    void refreshProviderModels(true)
  }
}

/**
 * 新建时输入的 Key 命中内置目录，就用目录里的正确 Base URL / 路径 / 默认模型预填，
 * 省得用户自己猜（gemini 的 /v1beta/openai 这种路径几乎没人能填对）。只填空字段，不覆盖已输入内容。
 */
function onProviderKeyInput() {
  const f = providerForm.value
  if (f.id) return
  const preset = presetOf(f.providerKey)
  if (!preset) return
  if (!f.providerName) f.providerName = preset.providerName
  if (!f.baseUrl) f.baseUrl = preset.baseUrl
  if (!f.model) f.model = preset.defaultModel
  if (!f.completionsPath || f.completionsPath === '/v1/chat/completions') {
    f.completionsPath = preset.completionsPath
  }
  f.providerType = preset.providerType
  if (preset.region) f.region = preset.region
}

/** 手工「拉取模型」；silent=true 时不弹提示（打开对话框自动预拉） */
async function refreshProviderModels(silent = false) {
  const f = providerForm.value
  if (!f.providerKey && !f.id) {
    if (!silent) ElMessage.warning(t('settings.aiProviders.models.keyFirst'))
    return
  }
  await loadModels(
    {
      id: f.id,
      providerKey: f.providerKey,
      providerType: f.providerType,
      baseUrl: f.baseUrl,
      completionsPath: f.completionsPath,
      apiKey: f.apiKey || undefined
    },
    f.model
  )
  if (!silent && isFallback.value && modelsMessage.value) {
    ElMessage.warning(modelsMessage.value)
  }
}

/** 改了 Base URL / Key 之后旧的模型清单不再可信 */
function onProviderEndpointChange() {
  if (modelOptions.value.length > 0) {
    resetModelOptions(providerForm.value.model)
  }
}

function onProviderDialogClosed() {
  resetModelOptions()
}

function validateProviderForm(f: AiProviderConfigSaveDTO): boolean {
  if (!f.providerKey || !f.providerName || !f.baseUrl || !f.model) {
    ElMessage.warning(t('settings.aiProviders.validation.required'))
    return false
  }
  if (!/^[a-zA-Z0-9][a-zA-Z0-9_-]{1,63}$/.test(f.providerKey)) {
    ElMessage.warning(t('settings.aiProviders.validation.keyFormat'))
    return false
  }
  try {
    const url = new URL(f.baseUrl)
    if (!['http:', 'https:'].includes(url.protocol)) {
      ElMessage.warning(t('settings.aiProviders.validation.urlProtocol'))
      return false
    }
  } catch {
    ElMessage.warning(t('settings.aiProviders.validation.urlInvalid'))
    return false
  }
  const duplicated = aiProviderList.value.some(p => p.providerKey === f.providerKey && p.id !== f.id)
  if (duplicated) {
    ElMessage.warning(t('settings.aiProviders.validation.duplicatedKey'))
    return false
  }
  if (f.isDefault && f.enabled === false) {
    ElMessage.warning(t('settings.aiProviders.validation.defaultMustEnable'))
    return false
  }
  return true
}

async function saveProvider() {
  const f = providerForm.value
  if (!validateProviderForm(f)) return
  providerSaving.value = true
  try {
    await saveAiProvider(f)
    ElMessage.success(f.id ? t('settings.aiProviders.updatedSuccess') : t('settings.aiProviders.addedSuccess'))
    providerDialogVisible.value = false
    await loadProviders()
  } catch (e: any) {
    ElMessage.error(e?.message || t('settings.aiProviders.saveFailed'))
  }
  providerSaving.value = false
}

async function toggleEnabled(row: AiProviderConfigItem, val: boolean) {
  if (!val && row.isDefault) {
    ElMessage.warning(t('settings.aiProviders.validation.defaultCannotDisable'))
    row.enabled = true
    return
  }
  try {
    await saveAiProvider({
      id: row.id,
      providerKey: row.providerKey,
      providerName: row.providerName,
      providerType: row.providerType,
      baseUrl: row.baseUrl,
      completionsPath: row.completionsPath,
      model: row.model,
      temperature: row.temperature,
      maxTokens: row.maxTokens,
      timeoutSeconds: row.timeoutSeconds,
      isDefault: row.isDefault,
      enabled: val,
      region: row.region,
      sortOrder: row.sortOrder
    })
    ElMessage.success(val ? t('settings.aiProviders.enabledSuccess') : t('settings.aiProviders.disabledSuccess'))
    await loadProviders()
  } catch (e: any) {
    ElMessage.error(e?.message || t('settings.aiProviders.toggleFailed'))
    row.enabled = !val // rollback
  }
}

async function setAsDefault(row: AiProviderConfigItem) {
  try {
    await setDefaultAiProvider(row.id)
    ui.aiDefaultProvider = row.providerKey
    ElMessage.success(t('settings.aiProviders.setDefaultSuccess'))
    await loadProviders()
  } catch (e: any) {
    ElMessage.error(e?.message || t('settings.aiProviders.setDefaultFailed'))
  }
}

async function testProvider(row: AiProviderConfigItem) {
  testingProviderId.value = row.id
  try {
    const res = await testAiProvider(row.id)
    const msg = (res as any)?.data ?? res ?? t('settings.aiProviders.testDone')
    ElMessage.success(msg)
  } catch (e: any) {
    ElMessage.error(e?.message || t('settings.aiProviders.testFailed'))
  }
  testingProviderId.value = null
}

async function deleteProvider(row: AiProviderConfigItem) {
  try {
    await ElMessageBox.confirm(
      t('settings.aiProviders.deleteConfirm', { name: row.providerName }),
      t('settings.aiProviders.deleteTitle'),
      { type: 'warning' }
    )
  } catch { return }
  try {
    await deleteAiProvider(row.id)
    ElMessage.success(t('settings.aiProviders.deletedSuccess'))
    await loadProviders()
  } catch (e: any) {
    ElMessage.error(e?.message || t('settings.aiProviders.deleteFailed'))
  }
}

watch(activeSection, (val) => {
  if (val === 'virtualKeys') loadVirtualKeys()
  if (val === 'diagnostics') loadLogs()
  if (val === 'runtime') loadRuntimeSettings()
  if (val === 'ai' || val === 'aiProviders') { loadProviders(); loadTemplates(); loadPresets() }
})

// 初始加载（如果当前就在 AI 或 AI 供应商页）
if (activeSection.value === 'ai' || activeSection.value === 'aiProviders') {
  loadProviders()
  loadTemplates()
  loadPresets()
}
if (activeSection.value === 'runtime') {
  loadRuntimeSettings()
}
</script>

<style scoped>
.settings-page {
  height: 100%;
  display: grid;
  grid-template-columns: 200px 1fr;
  gap: 10px;
  color: var(--text-primary);
}
.card {
  background: var(--bg-panel);
  border: 1px solid var(--border-color);
  border-radius: 10px;
  box-shadow: var(--shadow-soft);
}

.settings-nav {
  padding: 10px;
  display: flex;
  flex-direction: column;
  gap: 2px;
  overflow-y: auto;
}
.nav-title {
  padding: 6px 8px 10px;
  font-size: 11px;
  letter-spacing: 0.1em;
  text-transform: uppercase;
  color: var(--text-muted);
  font-weight: 700;
  border-bottom: 1px solid color-mix(in srgb, var(--border-color) 60%, transparent);
  margin-bottom: 6px;
}
.nav-item {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 7px 10px;
  border-radius: 6px;
  border: 1px solid transparent;
  background: transparent;
  color: var(--text-secondary);
  text-align: left;
  cursor: pointer;
  font-size: 13px;
}
.nav-item:hover {
  background: var(--bg-hover);
  color: var(--text-primary);
}
.nav-item.active {
  background: color-mix(in srgb, var(--accent) 18%, var(--bg-elevated));
  border-color: color-mix(in srgb, var(--accent) 36%, transparent);
  color: var(--text-primary);
  font-weight: 600;
}
.nav-ico {
  font-size: 14px;
  color: var(--text-secondary);
}
.nav-item.active .nav-ico {
  color: var(--accent);
}
.nav-footer {
  margin-top: auto;
  padding-top: 10px;
  display: flex;
  flex-direction: column;
  gap: 6px;
  border-top: 1px solid color-mix(in srgb, var(--border-color) 55%, transparent);
}
.nav-footer :deep(.el-button + .el-button) {
  margin-left: 0;
}

.settings-body {
  min-width: 0;
  min-height: 0;
  height: 100%;
  overflow-y: auto;
}

.settings-section {
  padding: 18px 20px;
  max-width: 900px;
}
.section-title {
  margin: 0 0 16px;
  font-size: 16px;
  font-weight: 600;
  color: var(--text-primary);
}
.setting-row {
  display: grid;
  grid-template-columns: 1fr auto auto;
  align-items: center;
  gap: 16px;
  padding: 14px 0;
  border-bottom: 1px dashed color-mix(in srgb, var(--border-color) 60%, transparent);
}
.setting-row:last-child {
  border-bottom: none;
}
.setting-label {
  min-width: 0;
}
.setting-name {
  font-size: 13px;
  font-weight: 600;
  color: var(--text-primary);
}
.setting-desc {
  font-size: 11px;
  color: var(--text-muted);
  margin-top: 4px;
  line-height: 1.5;
}
.setting-desc code {
  padding: 1px 4px;
  border-radius: 3px;
  background: var(--bg-elevated);
  font-family: ui-monospace, Consolas, monospace;
  font-size: 10px;
}

.input-180 {
  width: 180px;
}
.input-220 {
  width: 220px;
}
.slider-240 {
  width: 240px;
}
.unit-hint {
  font-size: 11px;
  color: var(--text-muted);
}

.env-chip {
  display: inline-flex;
  padding: 1px 6px;
  border-radius: 3px;
  font-size: 10px;
  font-weight: 700;
  letter-spacing: 0.06em;
  font-family: ui-monospace, Consolas, monospace;
  background: color-mix(in srgb, var(--danger) 18%, transparent);
  color: color-mix(in srgb, var(--danger) 82%, var(--text-primary));
}

.proxy-info {
  display: flex;
  align-items: center;
  gap: 8px;
  font-size: 12px;
}
.proxy-source {
  color: var(--text-muted);
  font-size: 11px;
}

.shortcut-list {
  display: flex;
  flex-direction: column;
  gap: 18px;
}
.shortcut-group-title {
  font-size: 11px;
  letter-spacing: 0.08em;
  text-transform: uppercase;
  color: var(--text-muted);
  font-weight: 700;
  margin-bottom: 8px;
}
.shortcut-row {
  display: flex;
  justify-content: space-between;
  align-items: center;
  padding: 8px 0;
  border-bottom: 1px dashed color-mix(in srgb, var(--border-color) 55%, transparent);
}
.shortcut-label {
  font-size: 13px;
  color: var(--text-primary);
}
.shortcut-binding-area {
  display: flex;
  align-items: center;
  gap: 8px;
}
.shortcut-keys {
  display: inline-flex;
  gap: 2px;
}
.shortcut-keys kbd {
  display: inline-flex;
  align-items: center;
  padding: 2px 7px;
  border-radius: 4px;
  border: 1px solid var(--border-color);
  background: var(--bg-elevated);
  color: var(--text-secondary);
  font-family: ui-monospace, Consolas, monospace;
  font-size: 11px;
  box-shadow: inset 0 -1px 0 color-mix(in srgb, var(--border-color) 90%, transparent);
}
.shortcut-record-btn {
  padding: 3px 10px;
  border-radius: 4px;
  border: 1px solid var(--border-color);
  background: var(--bg-elevated);
  color: var(--text-secondary);
  font-size: 11px;
  cursor: pointer;
  transition: all 0.15s ease;
}
.shortcut-record-btn:hover {
  border-color: color-mix(in srgb, var(--accent) 50%, var(--border-color));
  color: var(--text-primary);
}
.shortcut-record-btn.is-recording {
  animation: record-pulse 1.2s ease-in-out infinite;
  border-color: var(--accent);
  color: var(--accent);
  background: color-mix(in srgb, var(--accent) 10%, var(--bg-elevated));
}
@keyframes record-pulse {
  0%, 100% { opacity: 0.7; }
  50% { opacity: 1; }
}
.shortcut-reset-btn {
  padding: 3px 8px;
  border-radius: 4px;
  border: 1px solid color-mix(in srgb, var(--danger) 40%, var(--border-color));
  background: transparent;
  color: var(--danger);
  font-size: 11px;
  cursor: pointer;
}
.shortcut-reset-btn:hover {
  background: color-mix(in srgb, var(--danger) 10%, transparent);
}
.shortcut-actions {
  margin-top: 16px;
  padding-top: 12px;
  border-top: 1px solid color-mix(in srgb, var(--border-color) 60%, transparent);
}

.accent-picker {
  display: flex;
  gap: 12px;
  margin-top: 4px;
}
.accent-dot {
  position: relative;
  width: 28px;
  height: 28px;
  border-radius: 50%;
  border: 2px solid transparent;
  background: var(--dot-color);
  cursor: pointer;
  transition: border-color 0.2s, transform 0.15s;
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 0;
}
.accent-dot:hover {
  transform: scale(1.15);
}
.accent-dot.is-active {
  border-color: var(--text-primary);
}
.accent-check {
  color: #fff;
  font-size: 13px;
  font-weight: 700;
  text-shadow: 0 1px 2px rgba(0,0,0,0.3);
  line-height: 1;
}

.section-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  margin-bottom: 16px;
}
.section-head .section-title {
  margin-bottom: 0;
}
.runtime-status {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 10px;
  padding: 10px 14px;
  border: 1px solid var(--border-color);
  border-radius: 8px;
  background: var(--bg-elevated);
  margin-bottom: 8px;
  color: var(--text-primary);
  font-size: 12px;
}
.runtime-status-hint {
  margin-left: auto;
  color: var(--text-muted);
}
.runtime-setting-row {
  align-items: flex-start;
}
.runtime-memory-control {
  display: flex;
  flex-direction: column;
  align-items: flex-end;
  gap: 10px;
  max-width: 520px;
}
.runtime-heap-options {
  display: flex;
  flex-wrap: wrap;
  justify-content: flex-end;
  row-gap: 6px;
}
.runtime-custom {
  display: flex;
  align-items: center;
  gap: 8px;
}
.runtime-actions {
  display: flex;
  justify-content: space-between;
  align-items: center;
  gap: 12px;
  padding-top: 12px;
}
.runtime-saved,
.runtime-empty {
  color: var(--text-muted);
  font-size: 12px;
}
.runtime-action-buttons {
  display: flex;
  gap: 8px;
}

.about-grid {
  display: flex;
  flex-direction: column;
  gap: 10px;
}
.about-row {
  display: grid;
  grid-template-columns: 80px 1fr;
  align-items: center;
  gap: 12px;
  padding: 6px 0;
}
.about-row .k {
  color: var(--text-muted);
  font-size: 12px;
}
.about-row .v {
  color: var(--text-primary);
}

.wallpaper-picker {
  display: flex;
  gap: 10px;
  flex-wrap: wrap;
}
.wallpaper-dot {
  position: relative;
  width: 52px;
  height: 38px;
  border-radius: 8px;
  border: 2px solid transparent;
  background: var(--bg-elevated);
  cursor: pointer;
  overflow: hidden;
  padding: 0;
  transition: border-color 0.2s, box-shadow 0.2s, transform 0.15s;
}
.wallpaper-dot:hover {
  transform: translateY(-1px);
  border-color: color-mix(in srgb, var(--accent) 40%, var(--border-color));
}
.wallpaper-dot.is-active {
  border-color: var(--accent);
  box-shadow: var(--shadow-accent);
}
.wallpaper-preview {
  display: block;
  width: 100%;
  height: 100%;
}
.wallpaper-check {
  position: absolute;
  inset: 0;
  display: flex;
  align-items: center;
  justify-content: center;
  color: #fff;
  font-size: 14px;
  font-weight: 700;
  text-shadow: 0 1px 3px rgba(0,0,0,0.5);
}

.wp-preview-none {
  background: var(--bg-app);
  border: 1px dashed var(--border-color);
}
.wp-preview-aurora {
  background:
    radial-gradient(ellipse 80% 50% at 20% 40%, rgba(91, 154, 255, 0.55) 0%, transparent 50%),
    radial-gradient(ellipse 60% 40% at 80% 60%, rgba(167, 139, 250, 0.45) 0%, transparent 50%),
    radial-gradient(ellipse 50% 60% at 50% 10%, rgba(34, 193, 232, 0.35) 0%, transparent 50%),
    #1a1e26;
}
.wp-preview-nebula {
  background:
    radial-gradient(circle at 20% 50%, rgba(120, 60, 180, 0.55) 0%, transparent 45%),
    radial-gradient(circle at 80% 20%, rgba(60, 100, 200, 0.45) 0%, transparent 40%),
    radial-gradient(circle at 50% 80%, rgba(180, 80, 140, 0.35) 0%, transparent 50%),
    #1a1e26;
}
.wp-preview-mesh {
  background:
    radial-gradient(at 40% 20%, hsla(220, 70%, 60%, 0.45) 0px, transparent 50%),
    radial-gradient(at 80% 0%, hsla(270, 60%, 55%, 0.4) 0px, transparent 50%),
    radial-gradient(at 0% 50%, hsla(340, 60%, 55%, 0.35) 0px, transparent 50%),
    radial-gradient(at 80% 50%, hsla(200, 70%, 55%, 0.4) 0px, transparent 50%),
    #1a1e26;
}
.wp-preview-frost {
  background:
    radial-gradient(ellipse at 20% 30%, rgba(180, 210, 240, 0.5) 0%, transparent 50%),
    radial-gradient(ellipse at 80% 70%, rgba(200, 180, 240, 0.4) 0%, transparent 50%),
    linear-gradient(135deg, rgba(240, 248, 255, 0.25) 0%, transparent 50%),
    #1a1e26;
}
.wp-preview-particles {
  background: #1a1e26;
  position: relative;
  overflow: hidden;
}
.wp-preview-particles::before {
  content: '';
  position: absolute;
  inset: 0;
  background-image:
    radial-gradient(circle at 30% 40%, rgba(255,255,255,0.5) 1px, transparent 1px),
    radial-gradient(circle at 60% 20%, rgba(255,255,255,0.4) 1px, transparent 1px),
    radial-gradient(circle at 80% 60%, rgba(255,255,255,0.45) 1px, transparent 1px),
    radial-gradient(circle at 20% 70%, rgba(255,255,255,0.35) 1px, transparent 1px),
    radial-gradient(circle at 50% 50%, rgba(91,154,255,0.4) 1px, transparent 1px);
}
.wp-preview-particles::after {
  content: '';
  position: absolute;
  top: 30%; left: 40%; width: 30%; height: 1px;
  background: linear-gradient(90deg, transparent, rgba(255,255,255,0.2), transparent);
}
.wp-preview-custom {
  background: var(--bg-app);
  display: flex;
  align-items: center;
  justify-content: center;
}
.wp-preview-custom::after {
  content: '+';
  font-size: 18px;
  color: var(--text-secondary);
  font-weight: 600;
}

.wallpaper-preview-img {
  width: 100%;
  height: 100%;
  object-fit: cover;
  display: block;
}

.custom-wallpaper-actions {
  display: flex;
  gap: 8px;
}

.log-viewer {
  margin-top: 8px;
  border: 1px solid var(--border-color);
  border-radius: 8px;
  background: var(--bg-elevated);
  overflow: hidden;
}
.log-viewer-header {
  display: flex;
  justify-content: space-between;
  align-items: center;
  padding: 10px 14px;
  border-bottom: 1px solid var(--border-color);
  background: var(--bg-panel);
}
.log-viewer-actions {
  display: flex;
  align-items: center;
  gap: 8px;
}
.log-viewer .el-textarea__inner {
  border: none;
  border-radius: 0;
  background: var(--bg-elevated);
  font-family: 'SFMono-Regular', 'Consolas', 'Liberation Mono', 'Menlo', 'Courier New', monospace;
  font-size: 12px;
  line-height: 1.6;
  color: var(--text-primary);
  padding: 12px 14px;
}
.log-viewer .el-textarea__inner:focus {
  box-shadow: none;
}

.provider-mgmt-header {
  display: flex;
  justify-content: space-between;
  align-items: center;
  margin-bottom: 12px;
  flex-wrap: wrap;
  gap: 8px;
}
.section-subtitle {
  margin: 0;
  font-size: 14px;
  font-weight: 600;
  color: var(--text-primary);
}
.provider-mgmt-actions {
  display: flex;
  gap: 8px;
  align-items: center;
}
.provider-name-cell {
  display: flex;
  align-items: center;
  gap: 6px;
}
.form-hint {
  font-size: 11px;
  color: var(--text-muted);
  margin-top: 4px;
}
.section-desc {
  font-size: 12px;
  color: var(--text-muted);
  margin-top: 2px;
}

/* ===== 供应商卡片列表 ===== */
.provider-filter {
  display: flex;
  justify-content: space-between;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
  margin-bottom: 12px;
}
.provider-grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(300px, 1fr));
  gap: 12px;
  min-height: 120px;
}
.provider-card {
  display: flex;
  flex-direction: column;
  gap: 8px;
  padding: 12px 14px;
  border: 1px solid var(--border-color, #e4e7ed);
  border-radius: 10px;
  background: var(--bg-elevated);
  transition: border-color 0.18s, box-shadow 0.18s, transform 0.18s;
}
.provider-card:hover {
  border-color: var(--accent, #409eff);
  box-shadow: 0 4px 14px rgba(0, 0, 0, 0.08);
  transform: translateY(-1px);
}
.provider-card.is-default {
  border-color: var(--success, #67c23a);
  box-shadow: inset 3px 0 0 var(--success, #67c23a);
}
.provider-card.is-disabled {
  opacity: 0.62;
}
.pc-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}
.pc-title {
  display: flex;
  align-items: center;
  gap: 6px;
  min-width: 0;
}
.pc-name {
  font-size: 14px;
  font-weight: 600;
  color: var(--text-primary);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.pc-model {
  display: flex;
  align-items: center;
  gap: 5px;
  font-size: 12px;
  color: var(--text-primary);
}
.pc-model-text {
  font-family: ui-monospace, Consolas, monospace;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.pc-meta {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
}
.pc-chip {
  display: inline-flex;
  align-items: center;
  gap: 3px;
  font-size: 11px;
  line-height: 1.6;
  padding: 0 6px;
  border-radius: 4px;
  color: var(--text-muted);
  background: rgba(128, 128, 128, 0.12);
}
.pc-chip.ok {
  color: var(--success, #67c23a);
  background: rgba(103, 194, 58, 0.14);
}
.pc-chip.warn {
  color: var(--warning, #e6a23c);
  background: rgba(230, 162, 60, 0.14);
}
.pc-url {
  font-size: 11px;
  color: var(--text-muted);
  font-family: ui-monospace, Consolas, monospace;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.pc-actions {
  display: flex;
  align-items: center;
  gap: 6px;
  flex-wrap: wrap;
  padding-top: 4px;
  border-top: 1px dashed var(--border-color, #e4e7ed);
}
.pc-del {
  color: var(--danger, #f56c6c);
}
.provider-empty {
  grid-column: 1 / -1;
}

/* ===== 供应商编辑对话框 =====
   布局规则（flex 列、高度封顶、body 滚动）在文件末尾的非 scoped 块中：
   弹框 append-to-body 后 DOM 脱离本组件，scoped 的 data-v 选择器命中不到。 */
.provider-form .el-form-item {
  margin-bottom: 10px;
}
.provider-form .el-form-item:last-child {
  margin-bottom: 0;
}
.provider-form-row {
  display: flex;
  gap: 14px;
}
.pf-group {
  padding-bottom: 4px;
}
.pf-group-title {
  font-size: 12px;
  font-weight: 600;
  color: var(--text-muted);
  letter-spacing: 0.4px;
  margin-bottom: 10px;
}
.pf-collapse {
  border-top: 1px solid var(--border-color, #e4e7ed);
  border-bottom: none;
}
.pf-collapse :deep(.el-collapse-item__header) {
  border-bottom: none;
  height: 40px;
}
.pf-collapse :deep(.el-collapse-item__wrap) {
  border-bottom: none;
}
.pf-collapse .pf-group-title {
  margin-bottom: 0;
}
.pf-model-row {
  display: flex;
  gap: 8px;
  width: 100%;
}
.pf-model-select {
  flex: 1;
  min-width: 0;
}
.pf-model-hint {
  display: flex;
  align-items: center;
  gap: 4px;
  margin-top: 4px;
  font-size: 11px;
  color: var(--success, #67c23a);
  line-height: 1.5;
}
.pf-model-hint.is-fallback {
  color: var(--warning, #e6a23c);
}
.pf-switch-row {
  display: flex;
  align-items: center;
  gap: 16px;
}
.pf-switch-item {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  font-size: 12px;
  color: var(--text-secondary);
}
@media (max-width: 720px) {
  .provider-form-row {
    flex-direction: column;
    gap: 0;
  }
}
</style>

<!-- 供应商编辑弹窗的框架样式：不能 scoped。
     弹框 append-to-body 后 DOM 挂到 body 下，拿不到本组件的 data-v 属性；
     且 provider-dialog 类落在 .el-dialog 元素自身（非祖先），要用 .provider-dialog 直接命中。
     布局：受限高度的 flex 列，header/footer 固定，body 自己滚；
     height:auto + max-height 让内容少时贴合内容（不留底部空白），多时封顶滚动。 -->
<style>
.provider-dialog.el-dialog {
  display: flex;
  flex-direction: column;
  height: auto;
  max-height: 82vh;
  margin: 6vh auto 6vh !important;
  overflow: hidden;
}
.provider-dialog .el-dialog__header,
.provider-dialog .el-dialog__footer {
  flex: 0 0 auto;
}
.provider-dialog .el-dialog__body {
  flex: 1 1 auto;
  min-height: 0;
  overflow-y: auto;
  padding: 12px 16px;
}
.provider-dialog .el-dialog__footer {
  padding: 10px 16px;
}
</style>
