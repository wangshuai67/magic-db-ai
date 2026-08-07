import { createRouter, createWebHistory } from 'vue-router'
import Layout from '../layouts/MainLayout.vue'
import { APP_NAME } from '../constants/appMeta'
import { translateOr } from '../utils/i18nText'

/**
 * `meta.title` 是中文兜底，`meta.titleKey` 是词条：切语言走 titleKey，i18n 未装或
 * 缺词条时回落到 title。下面的 afterEach 是这两个字段唯一的消费方——在此之前
 * 全项目没有任何地方读 route.meta.title，它们是死字符串。
 */
const router = createRouter({
  history: createWebHistory(),
  routes: [
    {
      path: '/',
      component: Layout,
      redirect: '/workspace',
      children: [
        {
          path: '/product-center',
          name: 'ProductCenter',
          component: () => import('../views/ProductCenter.vue'),
          meta: { title: '功能全景', titleKey: 'routes.productCenter' }
        },
        {
          path: '/connections',
          name: 'Connections',
          component: () => import('../views/ConnectionsView.vue'),
          meta: { title: '连接管理', titleKey: 'routes.connections' }
        },
        {
          path: '/workspace',
          name: 'Workspace',
          component: () => import('../views/WorkbenchView.vue'),
          meta: { title: 'SQL工作台', titleKey: 'routes.workspace' }
        },
        {
          path: '/ask-data',
          name: 'AskData',
          component: () => import('../views/AskDataView.vue'),
          meta: { title: 'AI 问数', titleKey: 'routes.askData' }
        },
        {
          path: '/ai-metrics',
          name: 'AiMetrics',
          component: () => import('../views/AiMetricsView.vue'),
          meta: { title: 'AI 使用统计', titleKey: 'routes.aiMetrics' }
        },
        {
          path: '/schema-compare',
          name: 'SchemaCompare',
          component: () => import('../views/SchemaCompare.vue'),
          meta: { title: '结构对比', titleKey: 'routes.schemaCompare' }
        },
        {
          path: '/schema-change-history',
          name: 'SchemaChangeHistory',
          component: () => import('../views/SchemaChangeHistory.vue'),
          meta: { title: '\u7ed3\u6784\u53d8\u66f4\u8ffd\u8e2a', titleKey: 'routes.schemaChangeHistory' }
        },
        {
          path: '/driver-center',
          name: 'DriverCenter',
          component: () => import('../views/DriverCenter.vue'),
          meta: { title: '驱动中心', titleKey: 'routes.driverCenter' }
        },
        {
          path: '/tools',
          name: 'Tools',
          component: () => import('../views/ToolsPage.vue'),
          meta: { title: '插件市场', titleKey: 'routes.tools' }
        },
        {
          path: '/sql-history',
          name: 'SqlHistory',
          component: () => import('../views/SqlHistoryPage.vue'),
          meta: { title: 'SQL 执行历史', titleKey: 'routes.sqlHistory' }
        },
        {
          path: '/settings',
          name: 'Settings',
          component: () => import('../views/SettingsView.vue'),
          meta: { title: '设置中心', titleKey: 'routes.settings' }
        }
      ]
    },
    {
      path: '/:pathMatch(.*)*',
      redirect: '/workspace'
    }
  ]
})

export function resolveRouteTitle(meta: { title?: unknown; titleKey?: unknown }): string {
  const fallback = typeof meta.title === 'string' ? meta.title : ''
  const key = typeof meta.titleKey === 'string' ? meta.titleKey : ''
  return translateOr(key, fallback)
}

router.afterEach((to) => {
  if (typeof document === 'undefined') return
  const title = resolveRouteTitle(to.meta)
  document.title = title ? `${title} · ${APP_NAME}` : APP_NAME
})

export default router
