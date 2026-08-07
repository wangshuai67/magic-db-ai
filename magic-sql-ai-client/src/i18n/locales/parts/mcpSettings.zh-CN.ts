/**
 * 注意：这个 part 往**已存在**的 `settings` / `common` 顶层域里补子树。
 * 必须靠 `i18n/index.ts` 的 `mergeMessages` 深合并生效——如果哪天改回
 * `{ ...base, ...part }` 浅展开，`locales/zh-CN.ts` 里 settings 下的
 * 十几个子域会被这里的 `{ mcp }` 整域覆盖掉，且不报错。
 */
export default {
  settings: {
    mcp: {
      title: 'MCP 服务',
      subtitle: '将 MagicDB Studio 的数据库能力接入支持 HTTP MCP 的 AI 客户端。',
      refreshStatus: '刷新状态',
      readOnlyMode: '只读模式',
      toolCount: '{count} 个工具'
    }
  },
  common: {
    authInitFailed: '认证初始化失败',
    retryConnection: '重试连接',
    accountLabel: '账号：{username}'
  }
}
