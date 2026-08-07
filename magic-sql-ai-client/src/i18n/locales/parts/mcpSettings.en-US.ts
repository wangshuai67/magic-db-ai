/**
 * Adds subtrees into the pre-existing `settings` / `common` domains.
 * Depends on the deep merge in `i18n/index.ts` — see the zh-CN counterpart.
 */
export default {
  settings: {
    mcp: {
      title: 'MCP Service',
      subtitle: 'Expose MagicDB Studio database capabilities to AI clients that speak HTTP MCP.',
      refreshStatus: 'Refresh Status',
      readOnlyMode: 'Read-only',
      toolCount: '{count} tools'
    }
  },
  common: {
    authInitFailed: 'Authentication initialization failed',
    retryConnection: 'Retry Connection',
    accountLabel: 'Account: {username}'
  }
}
