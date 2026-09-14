import { test as base, expect, type Route } from './authenticated.fixture'

export function isAiRequest(url: string | URL): boolean {
  return /^\/api\/ai(?:\/|$)/.test(new URL(url).pathname)
}

export async function rejectUnmockedAiRequest(route: Pick<Route, 'request' | 'fulfill'>, unmatched: string[]) {
  const request = route.request()
  const label = `${request.method()} ${new URL(request.url()).pathname}`
  unmatched.push(label)
  await route.fulfill({
    status: 200,
    contentType: 'application/json',
    body: JSON.stringify({ code: 500, message: `Unmocked AI request blocked: ${label}`, data: null }),
  })
}

export const test = base.extend<{ aiMockBoundary: void }>({
  aiMockBoundary: [async ({ context, page }, use) => {
    const unmatched: string[] = []
    await context.route(isAiRequest, route => rejectUnmockedAiRequest(route, unmatched))
    await page.route('**/api/ai/providers', route => route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ code: 200, data: { defaultProvider: 'deterministic-e2e', providers: ['deterministic-e2e'] } }),
    }))
    await page.route('**/api/settings?key=global', route => route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ code: 200, data: route.request().method() === 'GET'
        ? JSON.stringify({ aiDefaultProvider: 'deterministic-e2e', aiStreaming: true }) : null }),
    }))
    await use()
    expect(unmatched, 'Mock AI tests must explicitly fulfill every AI endpoint').toEqual([])
  }, { auto: true }],
})

export { expect }
export type { APIRequestContext, Page, Route } from './authenticated.fixture'
