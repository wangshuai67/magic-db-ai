import {
  expect,
  test,
  type Page,
  type Route,
} from '../fixtures/authenticated.fixture'

type ApiCall = {
  method: string
  path: string
  payload: unknown
  contentType: string
}

type DriverLibrary = {
  id: number
  name: string
  type: 'maven' | 'jar'
  version: string
  size: string
  status: 'installed' | 'missing' | 'downloading'
  path?: string
  mavenCoords?: string
  files?: Array<Record<string, unknown>>
}

type Driver = {
  id: string
  name: string
  distribution: 'BUNDLED' | 'CNB_CURATED' | 'MANUAL_ONLY'
  registryManaged: boolean
  availability: 'BUILT_IN' | 'INSTALLED' | 'MISSING'
  libraries: DriverLibrary[]
  [key: string]: unknown
}

type DownloadTask = {
  taskId: string
  driverKey: string
  libraryId: number
  libraryIndex: number
  status: string
  [key: string]: unknown
}

type DriverApiState = {
  drivers: Driver[]
  tasks?: DownloadTask[]
  onRequest?: (route: Route, call: ApiCall) => Promise<boolean>
}

const CURATED_LIBRARY: DriverLibrary = {
  id: 4701,
  name: 'E2E Curated JDBC',
  type: 'maven',
  version: '1.0.0',
  size: '—',
  status: 'missing',
  mavenCoords: 'com.example:e2e-curated:1.0.0',
}

function driver(
  id: string,
  name: string,
  distribution: Driver['distribution'],
  registryManaged: boolean,
  library: DriverLibrary,
): Driver {
  return {
    id,
    name,
    description: `${name} driver`,
    category: 'sql',
    driverClass: `com.example.${id}.Driver`,
    sampleUrl: `jdbc:${id}://127.0.0.1/test`,
    defaultPort: 4701,
    defaultDatabase: 'test',
    defaultUser: 'tester',
    webUrl: '',
    icon: 'icon-database',
    embedded: false,
    promoted: false,
    custom: distribution === 'MANUAL_ONLY',
    distribution,
    runtimeKind: 'JDBC',
    registryManaged,
    availability: distribution === 'BUNDLED' ? 'BUILT_IN' : library.status === 'installed' ? 'INSTALLED' : 'MISSING',
    registryRevision: 47,
    libraries: [structuredClone(library)],
    connectionProperties: {},
    providerId: 'generic',
    anonymousAccess: false,
    allowsEmptyPassword: false,
    propagateDriverProperties: false,
    threadSafe: true,
    instantiable: true,
    disabled: false,
    driverParameters: {},
  }
}

function task(patch: Partial<DownloadTask> = {}): DownloadTask {
  return {
    taskId: 'driver-e2e-task-47',
    taskType: 'DRIVER_DOWNLOAD',
    title: '下载 E2E Curated JDBC',
    driverKey: 'curated-e2e',
    driverName: 'E2E Curated',
    libraryId: CURATED_LIBRARY.id,
    libraryIndex: 0,
    libraryName: CURATED_LIBRARY.name,
    status: 'RUNNING',
    currentStep: 'DOWNLOADING',
    progress: 47,
    completedUnits: 470,
    totalUnits: 1000,
    message: 'downloading',
    cancelable: true,
    recoverable: false,
    ...patch,
  }
}

function envelope(code: number, message: string, data: unknown) {
  return {
    code,
    message,
    data,
    timestamp: 1_786_000_000_000,
    traceId: 'e2e-driver-center-47',
    success: code === 200,
  }
}

async function json(route: Route, data: unknown, code = 200, message = 'success', status = 200) {
  await route.fulfill({
    status,
    contentType: 'application/json; charset=utf-8',
    body: JSON.stringify(envelope(code, message, data)),
  })
}

async function installDriverApi(page: Page, state: DriverApiState) {
  const calls: ApiCall[] = []
  const unexpected: ApiCall[] = []

  await page.route(/^https?:\/\/[^/]+\/api(?:\/|$)/, async route => {
    const request = route.request()
    const url = new URL(request.url())
    const method = request.method()
    const path = `${url.pathname}${url.search}`
    let payload: unknown = null
    if (request.postData() !== null && !request.headers()['content-type']?.startsWith('multipart/form-data')) {
      try {
        payload = request.postDataJSON()
      } catch {
        payload = request.postData()
      }
    }
    const call: ApiCall = {
      method,
      path,
      payload,
      contentType: request.headers()['content-type'] || '',
    }
    calls.push(call)

    if (await state.onRequest?.(route, call)) return

    if (method === 'GET' && path === '/api/settings?key=global') return json(route, '{}')
    if (method === 'GET' && path === '/api/settings?key=shortcuts') return json(route, '{}')
    if (method === 'PUT' && path === '/api/settings?key=global') return json(route, call.payload)
    if (method === 'PUT' && path === '/api/settings?key=shortcuts') return json(route, call.payload)
    if (method === 'GET' && path === '/api/db-types/capabilities') return json(route, [])
    if (method === 'GET' && path === '/api/system/instance') {
      return json(route, { instanceId: 'driver-e2e', mode: 'local' })
    }
    if (method === 'GET' && path === '/api/users/bootstrap') {
      return json(route, {
        initialized: true,
        hasPassword: true,
        username: 'driver-e2e',
        displayName: 'Driver E2E',
        workspace: { id: 47, name: 'Driver E2E', type: 'local', memberCount: 1 },
      })
    }
    if (method === 'GET' && path === '/api/users/me') {
      return json(route, {
        user: {
          id: 47,
          tenantId: 1,
          username: 'driver-e2e',
          displayName: 'Driver E2E',
          role: 'owner',
          hasPassword: true,
        },
        workspace: { id: 47, name: 'Driver E2E', type: 'local', memberCount: 1 },
      })
    }
    if (method === 'GET' && path === '/api/import/tasks?limit=20') return json(route, [])
    if (method === 'GET' && path === '/api/drivers/download-tasks?limit=20') return json(route, state.tasks || [])
    if (method === 'GET' && path === '/api/plugins/tools/catalog') return json(route, [])
    if (method === 'GET' && path === '/api/drivers') return json(route, state.drivers)

    const detail = path.match(/^\/api\/drivers\/([^/?]+)$/)
    if (method === 'GET' && detail) {
      return json(route, state.drivers.find(item => item.id === decodeURIComponent(detail[1])))
    }

    unexpected.push(call)
    return json(route, null, 501, `未声明的 E2E API：${method} ${path}`, 501)
  })

  return { calls, unexpected }
}

async function openDriver(page: Page, name = 'E2E Curated') {
  await page.goto('/driver-center')
  await expect(page.locator('.driver-center-page')).toBeVisible()
  const card = page.locator('.driver-card').filter({ hasText: name }).first()
  await expect(card).toBeVisible()
  await card.click()
  await page.getByRole('tab', { name: '驱动库' }).click()
  return page.locator('.driver-detail-panel')
}

function visibleDialog(page: Page, title: string) {
  return page.locator('.el-dialog:visible').filter({ hasText: title }).last()
}

test('内置、国产与驱动库信息保持紧凑且无恢复入口', async ({ page }) => {
  const clickhouse = driver('clickhouse', 'ClickHouse', 'BUNDLED', true, {
    ...CURATED_LIBRARY,
    id: 4700,
    name: 'clickhouse-jdbc',
    version: '0.6.5',
    size: '1.1 MB',
    status: 'installed',
    mavenCoords: 'com.clickhouse:clickhouse-jdbc:0.6.5',
  })
  const dm = driver('dm', 'DM 达梦', 'MANUAL_ONLY', false, {
    ...CURATED_LIBRARY,
    id: 4703,
    name: 'DmJdbcDriver18',
    version: '8.1.3.140',
    status: 'missing',
    mavenCoords: 'com.dameng:DmJdbcDriver18:8.1.3.140',
  })
  const api = await installDriverApi(page, { drivers: [clickhouse, dm] })

  const panel = await openDriver(page, 'ClickHouse')
  await expect(panel.locator('.detail-tags .el-tag').filter({ hasText: /^内置$/ })).toHaveCount(1)
  await expect(page.getByRole('button', { name: /^恢复/ })).toHaveCount(0)

  const libraryInfo = panel.locator('.library-info')
  await expect(libraryInfo).toContainText('clickhouse-jdbc')
  await expect(libraryInfo).toContainText('Maven')
  await expect(libraryInfo).toContainText('0.6.5')
  const [nameBox, typeBox, versionBox] = await Promise.all([
    libraryInfo.locator('.library-name').boundingBox(),
    libraryInfo.locator('.library-meta .el-tag').boundingBox(),
    libraryInfo.locator('.library-version').boundingBox(),
  ])
  expect(nameBox).not.toBeNull()
  expect(typeBox).not.toBeNull()
  expect(versionBox).not.toBeNull()
  expect(Math.abs((nameBox?.y ?? 0) - (typeBox?.y ?? 0))).toBeLessThan(4)
  expect(Math.abs((typeBox?.y ?? 0) - (versionBox?.y ?? 0))).toBeLessThan(4)

  const dmCard = page.locator('.driver-card').filter({ hasText: 'DM 达梦' }).first()
  await expect(dmCard.locator('.card-title [data-facet="domestic"]')).toHaveText('国产')
  await dmCard.click()
  await expect(page.locator('.driver-detail-panel .detail-tags [data-facet="domestic"]')).toHaveText('国产')
  await expect(page.locator('.driver-detail-panel .info-row').filter({ hasText: /^分类/ }).locator('[data-facet="domestic"]')).toHaveCount(0)
  expect(api.unexpected).toEqual([])
})

test('下载源设置经 PUT 保存并由后续 GET 回显，未审核模板只允许本地上传', async ({ page }) => {
  const curated = driver('curated-e2e', 'E2E Curated', 'CNB_CURATED', true, CURATED_LIBRARY)
  const unmanaged = driver('manual-e2e', 'E2E Manual Only', 'MANUAL_ONLY', false, {
    ...CURATED_LIBRARY,
    id: 4702,
    name: 'E2E Manual Maven',
    mavenCoords: 'com.example:manual-only:1.0.0',
  })
  let persisted = {
    mode: 'CHINA',
    customUrl: null as string | null,
    resolvedRepositories: ['https://maven.cnb.cool/repository', 'https://maven.aliyun.com/repository/public'],
    storageDirectory: 'C:/test-fixture/MagicDB/drivers/repository-v1',
  }
  const putPayloads: unknown[] = []
  const api = await installDriverApi(page, {
    drivers: [curated, unmanaged],
    onRequest: async (route, call) => {
      if (call.method === 'GET' && call.path === '/api/drivers/download-config') {
        await json(route, persisted)
        return true
      }
      if (call.method === 'PUT' && call.path === '/api/drivers/download-config') {
        putPayloads.push(call.payload)
        const request = call.payload as { mode: string; customUrl: string | null }
        persisted = {
          ...persisted,
          mode: request.mode,
          customUrl: request.customUrl,
          resolvedRepositories: ['https://repo.maven.apache.org/maven2', 'https://maven.cnb.cool/repository'],
        }
        await json(route, persisted)
        return true
      }
      return false
    },
  })

  await openDriver(page)
  await page.getByRole('button', { name: '下载源设置' }).click()
  let dialog = visibleDialog(page, '驱动下载源设置')
  await expect(dialog).toContainText('CNB')
  await dialog.locator('.el-select').click()
  await page.locator('.el-select-dropdown__item:visible').filter({ hasText: '国际' }).click()
  await dialog.getByRole('button', { name: '保存' }).click()
  await expect(page.locator('.el-message__content')).toHaveText('驱动下载源设置已保存')
  expect(putPayloads).toEqual([{ mode: 'INTERNATIONAL', customUrl: null }])

  await page.getByRole('button', { name: '下载源设置' }).click()
  dialog = visibleDialog(page, '驱动下载源设置')
  await expect(dialog).toContainText('https://repo.maven.apache.org/maven2')
  await dialog.getByRole('button', { name: '取消' }).click()

  const manualCard = page.locator('.driver-card').filter({ hasText: 'E2E Manual Only' })
  await manualCard.click()
  await page.getByRole('tab', { name: '驱动库' }).click()
  const manualPanel = page.locator('.driver-detail-panel')
  await expect(manualPanel).toContainText('仅支持本地上传')
  await expect(manualPanel.getByRole('button', { name: '下载并安装' })).toHaveCount(0)
  await expect(manualPanel.getByRole('button', { name: '导入离线 ZIP' })).toHaveCount(0)
  expect(api.unexpected).toEqual([])
})

test('下载任务展示 CNB 回退、熔断、SHA，并在完成后刷新到新 generation', async ({ page }) => {
  const curated = driver('curated-e2e', 'E2E Curated', 'CNB_CURATED', true, CURATED_LIBRARY)
  const running = task()
  const completed = task({
    status: 'COMPLETED',
    currentStep: 'REGISTERING',
    progress: 100,
    completedUnits: 2048,
    totalUnits: 2048,
    cancelable: false,
    actualSource: 'https://repo.maven.apache.org/maven2',
    verificationStatus: 'PASSED',
    expectedSha256: { 'com.example:e2e-curated:jar::2.0.0': 'expected-47' },
    actualSha256: { 'com.example:e2e-curated:jar::2.0.0': 'expected-47' },
    sourceAttemptHistory: [
      { repositoryId: 'cnb-curated', category: 'miss', success: false, origin: 'https://maven.cnb.cool' },
      { repositoryId: 'aliyun-public', category: 'circuit-open', success: false, origin: 'https://maven.aliyun.com' },
      { repositoryId: 'maven-central', category: 'success', success: true, origin: 'https://repo.maven.apache.org' },
    ],
  })
  let pollCount = 0
  const api = await installDriverApi(page, {
    drivers: [curated],
    onRequest: async (route, call) => {
      if (call.method === 'POST' && call.path === '/api/drivers/curated-e2e/libraries/0/download-tasks') {
        await json(route, running)
        return true
      }
      if (call.method === 'GET' && call.path === `/api/drivers/download-tasks/${running.taskId}`) {
        pollCount += 1
        const installed = {
          ...CURATED_LIBRARY,
          version: '2.0.0',
          status: 'installed' as const,
          size: '2 KB',
          path: 'C:/test-fixture/MagicDB/drivers/curated-e2e/maven/set/generation-new/root.jar',
        }
        curated.libraries = [installed]
        curated.availability = 'INSTALLED'
        await json(route, completed)
        return true
      }
      return false
    },
  })

  const panel = await openDriver(page)
  await panel.getByRole('button', { name: '下载并安装' }).click()
  await expect(panel).toContainText('下载中')
  await expect.poll(() => pollCount, { timeout: 5000 }).toBe(1)
  await expect(panel).toContainText('已回退')
  await expect(panel).toContainText('熔断跳过')
  await expect(panel).toContainText('实际源：https://repo.maven.apache.org/maven2')
  await expect(panel).toContainText('2.0.0')
  await expect(panel).toContainText('已安装')
  await panel.locator('.library-task-details summary').click()
  await expect(panel.locator('.library-task-details')).toContainText('expected-47')
  await expect(panel.locator('.library-task-details')).toContainText('cnb-curated · miss · 失败')
  expect(curated.libraries[0].path).toContain('generation-new')
  expect(api.unexpected).toEqual([])
})

test('运行中任务可取消；可恢复失败可重试；Registry 变化以真实 409 给出重建任务提示', async ({ page, errorMonitor }) => {
  const firstLibrary = structuredClone(CURATED_LIBRARY)
  const secondLibrary = { ...structuredClone(CURATED_LIBRARY), id: 4702, name: 'E2E Retry JDBC' }
  const thirdLibrary = { ...structuredClone(CURATED_LIBRARY), id: 4703, name: 'E2E Registry Changed JDBC' }
  const curated = driver('curated-e2e', 'E2E Curated', 'CNB_CURATED', true, firstLibrary)
  curated.libraries = [firstLibrary, secondLibrary, thirdLibrary]
  let createCount = 0
  let retryPolls = 0
  const retryTask = task({
    taskId: 'retry-task-47',
    libraryId: secondLibrary.id,
    libraryIndex: 1,
    libraryName: secondLibrary.name,
    status: 'FAILED',
    currentStep: 'VERIFYING',
    progress: 100,
    cancelable: false,
    recoverable: true,
    failureCode: 'SHA256_MISMATCH',
    errorMessage: 'fixture mismatch',
  })
  const changedTask = task({
    taskId: 'changed-task-47',
    libraryId: thirdLibrary.id,
    libraryIndex: 2,
    libraryName: thirdLibrary.name,
    status: 'FAILED',
    currentStep: 'RESOLVING',
    progress: 0,
    cancelable: false,
    recoverable: true,
    failureCode: 'DOWNLOAD_FAILED',
    errorMessage: 'retry available',
  })
  const api = await installDriverApi(page, {
    drivers: [curated],
    onRequest: async (route, call) => {
      const create = call.path.match(/^\/api\/drivers\/curated-e2e\/libraries\/(\d)\/download-tasks$/)
      if (call.method === 'POST' && create) {
        createCount += 1
        const index = Number(create[1])
        if (index === 0) return void await json(route, task()) || true
        if (index === 1) return void await json(route, retryTask) || true
        return void await json(route, changedTask) || true
      }
      if (call.method === 'POST' && call.path === '/api/drivers/download-tasks/driver-e2e-task-47/cancel') {
        await json(route, task({ status: 'CANCELED', cancelable: false, progress: 47, message: 'cancelled safely' }))
        return true
      }
      if (call.method === 'POST' && call.path === `/api/drivers/download-tasks/${retryTask.taskId}/retry`) {
        await json(route, task({
          taskId: 'retry-success-47',
          libraryId: secondLibrary.id,
          libraryIndex: 1,
          libraryName: secondLibrary.name,
          retryOfTaskId: retryTask.taskId,
        }))
        return true
      }
      if (call.method === 'GET' && call.path === '/api/drivers/download-tasks/retry-success-47') {
        retryPolls += 1
        secondLibrary.status = 'installed'
        secondLibrary.version = '2.1.0'
        curated.availability = 'INSTALLED'
        await json(route, task({
          taskId: 'retry-success-47',
          libraryId: secondLibrary.id,
          libraryIndex: 1,
          libraryName: secondLibrary.name,
          status: 'COMPLETED',
          currentStep: 'REGISTERING',
          progress: 100,
          cancelable: false,
          retryOfTaskId: retryTask.taskId,
        }))
        return true
      }
      if (call.method === 'POST' && call.path === `/api/drivers/download-tasks/${changedTask.taskId}/retry`) {
        await json(route, null, 409, 'REGISTRY_CHANGED', 409)
        return true
      }
      return false
    },
  })

  errorMonitor.allowHttp(/\/api\/drivers\/download-tasks\/changed-task-47\/retry$/, 409)
  errorMonitor.allowConsole(/Failed to load resource:.*409.*Conflict/i)
  errorMonitor.allowConsole(
    /\[API\] <<< POST \/drivers\/download-tasks\/changed-task-47\/retry .*error=409.*msg=REGISTRY_CHANGED/,
  )

  const panel = await openDriver(page)
  const rows = panel.locator('.lib-table .el-table__row')
  await rows.nth(0).getByRole('button', { name: '下载并安装' }).click()
  await expect(rows.nth(0).getByRole('button', { name: '取消' })).toBeVisible()
  await rows.nth(0).getByRole('button', { name: '取消' }).click()
  await expect(page.getByText('取消请求已提交，将在安全阶段停止并清理临时文件')).toBeVisible()
  await expect(rows.nth(0).getByRole('button', { name: '下载并安装' })).toBeVisible()

  await rows.nth(1).getByRole('button', { name: '下载并安装' }).click()
  await expect(rows.nth(1)).toContainText('SHA256_MISMATCH')
  await rows.nth(1).getByRole('button', { name: '重试' }).click()
  await expect(page.getByText('已创建重试任务', { exact: true })).toBeVisible()
  await expect.poll(() => retryPolls, { timeout: 5000 }).toBe(1)
  await expect(rows.nth(1)).toContainText('2.1.0')

  await rows.nth(2).getByRole('button', { name: '下载并安装' }).click()
  await rows.nth(2).getByRole('button', { name: '重试' }).click()
  await expect(page.locator('.el-message--error .el-message__content')).toHaveText(
    '驱动 Registry 已更新，旧任务不能重试，请重新发起安装',
  )
  expect(createCount).toBe(3)
  expect(api.unexpected).toEqual([])
})

test('renderer 启动恢复活动任务，离线 ZIP 通过 multipart 导入并激活当前 generation', async ({ page }) => {
  const curated = driver('curated-e2e', 'E2E Curated', 'CNB_CURATED', true, CURATED_LIBRARY)
  const recovered = task({ taskId: 'recovered-task-47', progress: 61, message: 'recovered after restart' })
  let recoveryPolls = 0
  let multipartSeen = false
  const api = await installDriverApi(page, {
    drivers: [curated],
    tasks: [recovered],
    onRequest: async (route, call) => {
      if (call.method === 'GET' && call.path === `/api/drivers/download-tasks/${recovered.taskId}`) {
        recoveryPolls += 1
        await json(route, { ...recovered, progress: 62 })
        return true
      }
      if (call.method === 'POST' && call.path === '/api/drivers/curated-e2e/libraries/0/offline-package') {
        multipartSeen = call.contentType.startsWith('multipart/form-data; boundary=')
        const installed = {
          ...CURATED_LIBRARY,
          version: '3.0.0',
          size: '47 B',
          status: 'installed' as const,
          path: 'C:/test-fixture/MagicDB/drivers/curated-e2e/offline/set/generation-offline/root.jar',
        }
        curated.libraries = [installed]
        curated.availability = 'INSTALLED'
        await json(route, installed)
        return true
      }
      return false
    },
  })

  const panel = await openDriver(page)
  await expect(panel).toContainText('下载中')
  await expect(panel).toContainText('470 B / 1000 B')
  await expect.poll(() => recoveryPolls, { timeout: 5000 }).toBeGreaterThanOrEqual(1)
  await expect(panel).toContainText('62%')

  await panel.getByRole('button', { name: '导入离线 ZIP' }).click()
  await page.locator('input[type="file"][accept*=".zip"]').setInputFiles({
    name: 'magicdb-driver-offline-e2e.zip',
    mimeType: 'application/zip',
    buffer: Buffer.from('PK\u0003\u0004e2e-offline-package'),
  })
  await expect(page.locator('.el-message__content')).toContainText('离线包校验、安装并激活成功')
  await expect(panel).toContainText('3.0.0')
  await expect(panel).toContainText('已安装')
  expect(multipartSeen).toBe(true)
  expect(curated.libraries[0].path).toContain('generation-offline')
  expect(api.unexpected).toEqual([])
})
