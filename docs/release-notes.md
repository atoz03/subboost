# SubBoost v2.13.0

## 中文

### 更新重点

- 同步上游 `main`（`fb4615c`）：包含表单节点源编辑、订阅复制、MRS 规则集类型自动检测、节点过滤与预览对齐修复以及弹窗焦点环与代理组重命名修复。
- 数据库从 PostgreSQL 切换为单文件 SQLite（启用 WAL），简化为单容器 + 数据卷部署；保留多用户账号、`LocalSession` 与 CSRF 防护以及服务端订阅自动更新（`update-subscriptions`）。
- 精简无用组件：移除模板库残留、上游版本检查、Web 自更新和规则索引 Cron。
- 性能优化与体验改进：为 `config.yaml` 生成增加进程内缓存并节流 `lastAccessedAt` 写入；首页默认自动加载主订阅或最近更新的订阅；优化 `useConfigStore` 订阅与编辑器渲染；清理 `"从旧版筛选代理组迁移"` 遗留描述文案。
- 接入脱敏 Streamable HTTP MCP 服务端（`/api/mcp`，基于 `@modelcontextprotocol/sdk`），支持 `MCP_API_TOKENS` 多用户映射与 `MCP_API_TOKEN` 单用户 Bearer Token 鉴权；向外部 AI 严格脱敏 `token`、`urls`、`sources`、节点连接凭证和 `proxy-providers` URL，仅允许白名单配置字段的校验增量修改与脱敏 YAML 预览。

## English

### Highlights

- Synced upstream `main` (`fb4615c`): form node sources, subscription duplication, MRS rule-set type detection, node filter/preview alignment fixes, focus ring and proxy-group rename fixes.
- Switched database from PostgreSQL to single-file SQLite (WAL mode) for lightweight single-container deployment while keeping multi-user accounts, DB-backed sessions with CSRF protection, and server-side subscription auto-update cron (`update-subscriptions`).
- Removed unused template library remnants, upstream release checks, web self-update endpoints, and rule-index cron.
- Performance and UX improvements: added bounded in-memory caching for `config.yaml` generation with throttled `lastAccessedAt` writes, auto-loaded the default subscription on `/`, reduced React/Zustand re-renders in the editor, and removed the legacy `"从旧版筛选代理组迁移"` group description text.
- Added a redacted Streamable HTTP MCP endpoint (`/api/mcp`, powered by `@modelcontextprotocol/sdk`) with environment-variable Bearer Token auth (`MCP_API_TOKENS` / `MCP_API_TOKEN`), strict redaction of secrets/URLs/node credentials, whitelist-only validated config patching, and redacted YAML preview.
