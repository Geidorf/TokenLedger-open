# 持久化文件与状态所有权

本文件是**唯一权威清单**：应用往磁盘写了哪些文件、每个文件归哪个模块所有、是不是跨进程敏感。
新增或删除一个 `const X_FILE: &str = "..."` 必须同步改这里——
`npm run check:architecture` 会比对代码与本节清单，漏改即失败。

## 写入规则（所有文件共用）

1. **只经 `crate::private_app_data` 读写**：路径限定在应用数据目录下，拒绝符号链接与硬链接，
   有字节上限，写入是「唯一名字的临时文件 + 原子替换」。含密钥或私人数据的用
   `write_private_app_data_file`（`0600`），含用量或地址的用 `write_atomic_private`（`0600`），公开的缓存与价目用 `write_atomic`。**不要直接 `fs::write` 一个状态文件。**
2. **JSON 状态用 `crate::private_state`**：读不出来就用默认值（状态文件只用来避免重复提醒，
   绝不能因为读失败而让主流程失败），写不进去只记一条警告。
3. **可能被多个进程/多个窗口同时写的文件必须配一把跨进程锁**：用
   `crate::cross_process_lock`（SQLite `BEGIN EXCLUSIVE`），锁序固定为
   「进程内 mutex → 跨进程 SQLite 锁」，持锁期间只做本地文件 I/O。
4. **外部工具自己的文件只读不改**：`claude_statusline_quota.json`、被接管的 `config.toml` /
   `settings.json` / `manifest.json` 属于别的应用，我们读它、最多在用户明确操作后备份再改。
5. **schema 版本写在文件里**（`schema_version` 字段或 `-v1`/`-v2` 文件名后缀），
   升级时读旧写新，不做原地修改。
6. **已发布的字段改名**：读时以新名为准、缺失才取旧名；写时两个都写，用户换回旧版本不丢选择。
   `app_settings.json` 的改名登记在 `settings.rs` 的 `RENAMED_FIELDS`。

## 清单

| 文件 | 归属模块 | 内容 | 备注 |
|---|---|---|---|
| `ui_language.json` | `src-tauri\src\language_file.rs` | 应用当前的界面语言（`zh` / `en`），主窗口写，托盘、系统通知与命令行读；缺失或读不懂按中文 |  |
| `alert_webhook_settings.json` | `src-tauri\src\alert_webhook\mod.rs` | 告警 Webhook 端点与开关 |  |
| `alert_webhook_state.json` | `src-tauri\src\alert_webhook\mod.rs` | 告警 Webhook 的发送状态（限流与去重） |  |
| `budget_alert_state.json` | `src-tauri\src\budget.rs` | 预算告警的已触发记录与发送时间戳 |  |
| `budget_settings.json` | `src-tauri\src\budget.rs` | 预算规则与通知开关 |  |
| `cloud-sync-v1.json` | `src-tauri\src\cloud_sync\gateway_cloud.rs` | 网关云同步的本地状态 |  |
| `tokenledger_gateway_requests.csv` | `src-tauri\src\gateway_request_log.rs` | 网关请求日志的导出文件（用户触发） |  |
| `external-ledger-import-v1.json` | `src-tauri\src\usage\external_ledger_import.rs` | 外部账本导入的元信息 |  |
| `external-ledger-usage-v1.jsonl` | `src-tauri\src\usage\external_ledger_import.rs` | 外部账本导入后的本机记录 |  |
| `magpie-import-v1.json` | `src-tauri\src\usage\external_ledger_import.rs` | 旧版导入元信息，读到后改名为新文件 | 一次性迁移 |
| `magpie-usage-v1.jsonl` | `src-tauri\src\usage\external_ledger_import.rs` | 旧版导入记录，读到后改名为新文件 | 一次性迁移 |
| `usage.jsonl` | `src-tauri\src\peer_wire.rs` | 被导入的源账本（只读） |  |
| `cloud_config.json` | `src-tauri\src\cloud_session\store.rs` | 云端账户配置（不含令牌） |  |
| `cloud_session_gate.json` | `src-tauri\src\cloud_session\gate.rs` | 云端会话闸门（读云端前的授权状态） |  |
| `cloud_session_gate.lock.sqlite3` | `src-tauri\src\cloud_session\gate.rs` | 云端会话闸门的跨进程锁 | 跨进程锁（SQLite `BEGIN EXCLUSIVE`） |
| `cloud_session_keyring_failure.json` | `src-tauri\src\cloud_session\gate.rs` | 钥匙串读取失败标记（存在即抑制后台读取） |  |
| `prices.json` | `src-tauri\src\pricing\overrides.rs` | 用户覆盖的模型价目 |  |
| `prices.migration-notice.json` | `src-tauri\src\pricing\overrides.rs` | 价目迁移提示的已读标记 |  |
| `prices.overrides-state.json` | `src-tauri\src\pricing\overrides.rs` | 价目覆盖的校验状态 |  |
| `peer-shared-v1.json` | `src-tauri\src\usage\peer_shared.rs` | 点对点共享的配置 |  |
| `peer-shared-v1.jsonl` | `src-tauri\src\usage\peer_shared.rs` | 点对点共享同步的记录 |  |
| `prices.feed-state.json` | `src-tauri\src\pricing\feed.rs` | 价目订阅源的抓取状态 |  |
| `prices.feed.json` | `src-tauri\src\pricing\feed.rs` | 价目订阅源的缓存 |  |
| `prices.repricing-intent-v1.json` | `src-tauri\src\pricing\repricing.rs` | 重新计价的进行中意图 |  |
| `app_settings.json` | `src-tauri\src\settings.rs` | 应用设置（唯一权威，云端账户不含令牌） |  |
| `app_settings.lock.sqlite3` | `src-tauri\src\settings.rs` | 设置文件的跨进程锁 | 跨进程锁（SQLite `BEGIN EXCLUSIVE`） |
| `device-id` | `src-tauri\src\device_identity.rs` | 本机稳定标识（跨重装保留） |  |
| `manifest.json` | `src-tauri\src\gateway\agent_config.rs` | 被接管的外部工具配置的清单（按工具分别存放） |  |
| `config.toml` | `src-tauri\src\gateway\codex_config.rs` | 被改写前的原生配置文件备份 |  |
| `manifest.json` | `src-tauri\src\gateway\codex_config.rs` | 被接管的外部工具配置的清单（按工具分别存放） |  |
| `sampling-state-v1.json` | `src-tauri\src\gateway\content_sampling.rs` | 内容采样的开关状态 |  |
| `usage-v1.jsonl` | `src-tauri\src\gateway\ledger.rs` | 网关的用量账本（本地账本之一） |  |
| `health-probe-v1.json` | `src-tauri\src\gateway\probe.rs` | 成员健康探测的配置 |  |
| `route-decisions-v1.jsonl` | `src-tauri\src\gateway\request_log.rs` | 路由决策流水（只看最近若干条） |  |
| `routing-v1.json` | `src-tauri\src\gateway\routing.rs` | 路由组与成员的配置 |  |
| `providers-v1.json` | `src-tauri\src\gateway\store.rs` | 网关供应商表（密钥另存钥匙串） |  |
| `ledger-retention-v1.json` | `src-tauri\src\ledger_retention.rs` | 「清理旧数据」的截止时间；扫描据此不再记入更早的用量 | 放在库外，账本重建后仍有效；读不出时停止扫描 |
| `local-backup-v1.json` | `src-tauri\src\local_backup\auto.rs` | 自动备份的配置与轮转状态 |  |
| `db-repair-pending-v1.json` | `src-tauri\src\local_backup\health.rs` | 数据库修复的待办 |  |
| `db-repair-v1.json` | `src-tauri\src\local_backup\health.rs` | 数据库修复结果提示 |  |
| `models-dev-catalog.json` | `src-tauri\src\models_dev.rs` | 模型目录缓存 |  |
| `peer-sync-v1.json` | `src-tauri\src\peer_sync\mod.rs` | 设备间同步的配置 |  |
| `usage-computer.json` | `src-tauri\src\peer_wire.rs` | 跨设备推送来的用量快照 |  |
| `period_report_settings.json` | `src-tauri\src\period_report.rs` | 周期报告的订阅设置 |  |
| `period_report_state.json` | `src-tauri\src\period_report.rs` | 周期报告的发送状态 |  |
| `quota_local_state.lock.sqlite3` | `src-tauri\src\quota_sync_state\local_state.rs` | 本机停止标记的跨进程锁 | 跨进程锁（SQLite `BEGIN EXCLUSIVE`） |
| `quota_local_stop_v1.json` | `src-tauri\src\quota_sync_state\local_state.rs` | 本机已停止同步的标记（崩溃后仍需挡住重启） |  |
| `quota_remote_cache_v2.json` | `src-tauri\src\quota_sync_state\persistence.rs` | 云端额度快照的本地镜像 |  |
| `quota_sync_binding_v2.json` | `src-tauri\src\quota_sync_state\persistence.rs` | 本机与云端 epoch/revision 的绑定 |  |
| `quota_alert_settings.json` | `src-tauri\src\quota\alerts.rs` | 额度告警的阈值与开关 |  |
| `quota_alert_state.json` | `src-tauri\src\quota\alerts.rs` | 额度告警的已发送记录 |  |
| `quota_experimental_plans_v1.json` | `src-tauri\src\quota\balance\experimental.rs` | 实验性套餐来源的开关与风险确认 |  |
| `quota_balance_sources_v1.json` | `src-tauri\src\quota\balance\mod.rs` | 余额来源的手工配置 |  |
| `claude-statusline-chain-v1.json` | `src-tauri\src\quota\claude_setup.rs` | Claude statusline 链路的安装状态 |  |
| `manifest.json` | `src-tauri\src\quota\claude_setup.rs` | 被接管的外部工具配置的清单（按工具分别存放） |  |
| `settings.json.bak` | `src-tauri\src\quota\claude_setup.rs` | 被改写前的 Claude 设置备份 |  |
| `claude_statusline_quota.json` | `src-tauri\src\quota\mod.rs` | Claude Code 写入的窗口快照（我们只读这条、只写归一化结果） |  |
| `quota_lkg_antigravity.json` | `src-tauri\src\quota\mod.rs` | Antigravity 额度的最后一次好观测 |  |
| `quota_lkg_claude.json` | `src-tauri\src\quota\mod.rs` | Claude 额度的最后一次好观测 |  |
| `quota_lkg_codex.json` | `src-tauri\src\quota\mod.rs` | Codex 额度的最后一次好观测 |  |
| `update-check-state.json` | `src-tauri\src\update_check.rs` | 新版本提示：开关、上次检查时间与上次查到的最新发布（公开信息） |  |
| `usage_anomaly_alert_state.json` | `src-tauri\src\usage_anomaly.rs` | 用量异常告警的已发送记录 |  |
| `usage_anomaly_settings.json` | `src-tauri\src\usage_anomaly.rs` | 用量异常告警的阈值与开关 |  |
| `usage-dimensions-publish-v1.json` | `src-tauri\src\usage_dimensions_publish\mod.rs` | 用量维度发布的本地状态 |  |

## 机器校验的清单

下面这段是判据读取的权威集合（按文件名去重）。格式固定为反引号包裹，**不要改格式**，
只增删条目。多一个、少一个都会失败。

<!-- state-files:start -->
- `alert_webhook_settings.json`
- `alert_webhook_state.json`
- `app_settings.json`
- `app_settings.lock.sqlite3`
- `budget_alert_state.json`
- `budget_settings.json`
- `claude-statusline-chain-v1.json`
- `claude_statusline_quota.json`
- `cloud-sync-v1.json`
- `cloud_config.json`
- `cloud_session_gate.json`
- `cloud_session_gate.lock.sqlite3`
- `cloud_session_keyring_failure.json`
- `config.toml`
- `db-repair-pending-v1.json`
- `db-repair-v1.json`
- `device-id`
- `health-probe-v1.json`
- `ledger-retention-v1.json`
- `local-backup-v1.json`
- `external-ledger-import-v1.json`
- `external-ledger-usage-v1.jsonl`
- `magpie-import-v1.json`
- `magpie-usage-v1.jsonl`
- `manifest.json`
- `models-dev-catalog.json`
- `peer-shared-v1.json`
- `peer-shared-v1.jsonl`
- `peer-sync-v1.json`
- `period_report_settings.json`
- `period_report_state.json`
- `prices.feed-state.json`
- `prices.feed.json`
- `prices.json`
- `prices.migration-notice.json`
- `prices.overrides-state.json`
- `prices.repricing-intent-v1.json`
- `providers-v1.json`
- `quota_alert_settings.json`
- `quota_alert_state.json`
- `quota_balance_sources_v1.json`
- `quota_experimental_plans_v1.json`
- `quota_lkg_antigravity.json`
- `quota_lkg_claude.json`
- `quota_lkg_codex.json`
- `quota_local_state.lock.sqlite3`
- `quota_local_stop_v1.json`
- `quota_remote_cache_v2.json`
- `quota_sync_binding_v2.json`
- `route-decisions-v1.jsonl`
- `routing-v1.json`
- `sampling-state-v1.json`
- `settings.json.bak`
- `tokenledger_gateway_requests.csv`
- `ui_language.json`
- `usage-computer.json`
- `usage-dimensions-publish-v1.json`
- `usage-v1.jsonl`
- `usage.jsonl`
- `update-check-state.json`
- `usage_anomaly_alert_state.json`
- `usage_anomaly_settings.json`
<!-- state-files:end -->

## 安卓侧的持久状态（SharedPreferences 与 Keystore）

桌面清单管的是 Rust 侧的 `*_FILE` 常量；**安卓是另一套存储**，此前没有任何清单。它同样属于
「改名字就会丢用户数据」的那一类，所以一并登记在这里。

| 偏好文件 | 归属 | 内容 | 丢了会怎样 |
|---|---|---|---|
| `tokenledger_mobile_session` | `SessionStore` | 加密会话（`session_iv` / `session_payload` / `session_generation`）与解密失败标记 | **要求重新登录** |
| `tokenledger_dashboard_cache` | `DashboardCache` | 每个查询键一份加密快照（`snapshot_<sha256>`），最多 24 份 | 只是下次要重新拉取 |
| `tokenledger_quota_cache` | `QuotaCache` | 额度快照（`snapshot_*`）与删除墓碑（`tombstone_*`） | 只是下次要重新拉取 |
| `tokenledger_display` | `MainActivity` | 待机页模式、指标口径等显示偏好 | 回到默认值 |
| `tokenledger_appearance` | `AppearanceStore`（唯一读写处） | 外观；主应用与小组件配置页共用 | 回到默认外观，墨水屏设备仍是墨水屏外观 |
| `tokenledger_daily_quote` | `DailyQuoteRepository` | 当天那句引文 | 重新取一句 |
| `tokenledger_budget_alerts` | `budget/BudgetAlerts` | 已提醒过的水位 | 可能重复提醒一次 |
| `tokenledger_onboarding` | `ui/onboarding/V2OnboardingStore` | 引导进度 | 重新走一遍引导 |
| `tokenledger_privacy` | `PrivacyStore` | 隐藏费用与币种选择，主应用与小组件共用 | 回到默认值 |
| `tokenledger_quick_tile` | `widget/QuickTileStore` | 磁贴上次的选择 | 回到默认 |
| `tokenledger_widget_config` / `tokenledger_widget_writer` / `tokenledger_widget_routing` / `tokenledger_widget_routing_live` | 依次为 `widget/` 的 `WidgetConfigStore`、`WidgetRefreshWriter`、`WidgetRoutingStore`、`RoutingLiveWidgetRefresh` | 小组件配置、写入者状态、路由快照 | 小组件显示占位 |

**加密与钥匙**：`AesGcmPreferenceCipher` 用 Android Keystore 里的密钥加密落盘内容，别名
`tokenledger_dashboard_cache_key` 与 `tokenledger_quota_cache_key`；`SessionStore` 用同一套算法但
**不同信封**（两个独立偏好键、不绑定 AAD），理由见 ADR-ARCH-205。**Keystore 别名一改，旧密文就再也
解不开**——改别名等于清空那份缓存（会话则等于强制重新登录）。

**一条机器约束**：`Cipher.getInstance` 在安卓 main 源集里只允许出现在 `AesGcmPreferenceCipher.kt`
与 `SessionStore.kt`（由 `check-architecture` 核对）。

