# SubBoost v2.12.0

## 中文

### 更新重点

- 同步上游 v2.11.0 至 v2.12.0：新增 Tailscale 节点配置与表单编辑，可在订阅源中单独管理 Tailscale 节点；自定义规则支持更多 Mihomo 规则类型、AND/OR/NOT 逻辑组合及批量导入格式；新增订阅链接重置、规则格式识别和兼容健康检查共享；改善规则与代理组在移动、停用及重命名后的目标、顺序和引用保持。
- 保留本分支的多用户账号、服务端会话与 CSRF 防护、完整配置导入导出、外部 PostgreSQL 部署方式、`mierus://` 导入和旧代理组配置迁移。
- 新增的订阅链接重置和规则识别接口同样需要 CSRF 令牌；完整配置导出会一并保存“共享健康检查”设置。
- 本分支没有模板库，首页模板选择不显示“我的模板”，继续通过“导入配置”和“导出配置”迁移配置。

### 修复与安全

- 加强登录、订阅解析和规则获取的安全性：登录限速按客户端隔离，无法识别来源的登录请求排队校验，登录请求体有大小和时间上限；这些限制与本分支的多用户账号和数据库会话一起生效。
- 修复应用模板后覆盖正在编辑的订阅信息的问题，完善未保存内容提醒，并改善短屏弹窗和长节点列表的操作体验。
- 备份校验不再因 `pg_restore --list` 提前结束而误报失败，外部 PostgreSQL 的备份同样适用。
- 自部署更新会保留现有端口绑定；新安装默认只监听本机，可选择 `ssh`、`https` 或 `public-http` 访问方式。
- 更新 Next.js 等受影响的依赖。

### 升级说明

- Tailscale 认证密钥会随订阅配置传递，请妥善保管订阅链接。
- 继续使用外部 PostgreSQL。升级前请备份 `.env` 和数据库，然后运行 `subboost update`；本版本没有新增数据库迁移。
- 旧版管理脚本备份较大的数据库时可能报告 `read=141`。遇到这种情况，请先用本次发布附带的 `subboost-manager` 替换 `/usr/local/bin/subboost`，再运行 `subboost update`。

## English

### Highlights

- Synced upstream v2.11.0 through v2.12.0: Tailscale node configuration and form editing, with Tailscale nodes managed separately within subscription sources; more Mihomo custom rule types, AND/OR/NOT logical rules, and batch import formats; subscription link reset, rule format detection, and shared compatible health checks; and better preservation of rule and proxy group targets, order, and references after moving, disabling, or renaming entries.
- Preserved this branch's multi-user accounts, server-side sessions with CSRF protection, complete configuration transfer, external PostgreSQL deployment, `mierus://` imports, and legacy proxy-group migration.
- The new subscription link reset and rule detection endpoints also require the CSRF token, and complete configuration export now includes the shared health check setting.
- This branch has no template library, so the home template picker does not show "My Templates"; use Import Config and Export Config to move configurations.

### Fixes and Security

- Strengthened login, subscription parsing, and rule fetching security: login rate limits are isolated per client, logins from unidentified clients are checked through a queue, and login request bodies are bounded in size and time. These limits apply together with this branch's multi-user accounts and database sessions.
- Fixed applied templates overwriting information for the subscription being edited, improved unsaved input warnings, and made dialogs on short screens and long node lists easier to use.
- Backup verification no longer fails falsely when `pg_restore --list` finishes early, including backups of external PostgreSQL databases.
- Self-hosted updates preserve the existing port binding; new installations listen only on the local host by default and offer `ssh`, `https`, or `public-http` access modes.
- Updated Next.js and other affected dependencies.

### Upgrade Notes

- Tailscale authentication keys are included in subscription configurations, so keep subscription links private.
- External PostgreSQL remains the deployment model. Back up `.env` and the database, then run `subboost update`; this release adds no database migrations.
- Older managers may report `read=141` when backing up a large database. If that happens, replace `/usr/local/bin/subboost` with the `subboost-manager` asset from this release, then run `subboost update`.
