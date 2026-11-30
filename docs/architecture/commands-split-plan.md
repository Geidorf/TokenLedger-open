# `commands/mod.rs` 拆分方案（执行中）

> 状态：**计划内 6 批全部完成，并额外外迁了内联测试**。`17,832 → 10,123` 行（−43.2%）。
>
> | 批次 | 内容 | 新文件 | 行数 |
> |---|---|---|---|
> | 1 | 账本导出与库体检 | `ledger_export.rs` | 1,027 |
> | 2 | 本机库维护 | `maintenance.rs` | 114 |
> | 3 | 价格编辑与持久化 | `prices.rs` | 267 |
> | 4 | 云端 HTTP 公共管道 | `cloud_http.rs` | 174 |
> | 5 | 云会话与云配置的存储层 | `cloud_session_store.rs` | 768 |
> | 6 | 统计域 | `stats_model.rs`(655) + `stats_rows.rs`(643) | 1,298 |
> | 7 | 内联测试外迁 | `tests/<8 个模块>.rs` | 4,227 |
>
> **剩余**：`mod.rs` 仍是 10,123 行，主体是**云端同步 pipeline**
> （约 4,000 行：修订号、整桶重算、费用回填、缓存失效）与**登录/退出的协调器**（约 2,000 行）。
> 前置条件「并发不变量对照表」已补：[`concurrency-invariants.md`](concurrency-invariants.md)。
>
> 对着表逐条核过之后，结论是**这两块不该用「搬文件」的方式处理**：
>
> - `CloudSessionCoordinator` 的世代、刷新单飞、退出 drain 三件事互相引用，拆开会产生双向依赖；
>   它的接口已经很小（`acquire` / `commit` / `sign_out`），Deletion Test 的结论是**留着**——
>   删掉这一层，复杂性会扩散到每个调用方。
> - ~~`sync_to_supabase` 主体~~（**已落地**）：那次「设计工作」已经做完——
>   [`sync-session-design.md`](sync-session-design.md) 定义了「同步会话」契约，`SyncSession` 收掉
>   上下文与单飞守卫，随后四刀把主体从 380 行切到 **276 行**（事务边界 / 降级状态机 / 三件成套 /
>   纯数据变换），剩下的只是编排。
>
> 也就是说：`commands/mod.rs` 的**文件级拆分已到安全上限**，而「同步 pipeline」这块已通过**抽象
> 重构**（而不是搬文件）降到了编排层。下一步若还要动它，切的就是控制流本身（两个提前返回的分支），
> 那属于产品语义决策。

## 0. 硬约束（先记住，别踩）

1. **`#[tauri::command]` 函数必须留在 `commands` 顶层可见位置**。`lib.rs` 的
   `generate_handler![commands::xxx, commands::magpie_import::yyy]` 按路径展开宏；把命令搬进
   `commands/stats.rs` 会让 `__cmd__xxx` 变私有而失效（ADR-ARCH-041 同一个坑）。
   做法：命令壳留在 `mod.rs`，把**实现**搬到子模块，命令体只调用。
2. **`lib.rs` 直接调用了若干 `commands` 内部函数**（`background_sync_to_supabase_impl`、
   `auto_discovered_price_keys`、`publish_query_snapshot`、`perform_wallpaper_update`、
   `local_machine_id`、`enforce_wallpaper_retention`）。搬它们要同步改 `lib.rs` 或保留转发。
3. 共享 DTO（`LocalStatsQuery`、`UsageDetailsQuery`、`EntityDashboardQuery`、`CloudConfig`、
   `CloudSession`、价格迁移结构）有跨模块消费者，不能因子模块私有化而断掉。
4. 17 个 `commands/*_tests.rs` 通过父模块访问私有项；搬逻辑时测试要跟着搬，或把被测项提到
   `pub(super)`。

## 1. 结构地图（按功能域）

| 功能域 | 命令（入口行） | 内部实现区间 | 判断 |
|---|---|---|---|
| Misc | `get_app_version` (206) | 207 | 薄包装 |
| 额度来源 / Claude 接入 | `get_claude_quota_setup`(319) … `restore_claude_statusline_setup`(431) | 211–317、300–317 | 多为薄包装；setup DTO 组装与路径解析是领域逻辑 |
| 设置 / 自启动 | `get_settings`(499) … `save_settings`(542) | 624–658、542–622 | 保存含锁、持久化、额度同步、挂件/托盘/壁纸副作用 |
| 价格 | `get_prices`(659) … `dismiss_price_migration_notice`(730) | 3206–5136、11219–11475、4406–4668 | 覆盖/迁移/重算/原子落盘是完整领域逻辑 |
| 数据库 / 导出 | `get_db_info`(738) … `reset_local_sync`(804) | 11476–12560、12561–12683 | 导出 SQL/CSV 与清理策略是逻辑 |
| 扫描 / 统计 / 明细 | `refresh_scan`(812)、`get_usage_details`(871)、`get_local_behavior_analysis`(902)、`get_entity_dashboard`(916)、`get_cached_stats`(1182) | 2296–2388、5024–5689、5685–9510、16717–17690、12491–12794 | 查询/聚合/比较/缓存/云端降级是逻辑，体量最大 |
| 壁纸 | `cleanup_wallpaper`(786)、`update_wallpaper`(942) | 943–1000、12794–13399 | 平台窗口与事件副作用 |
| 设备 | `get_device_id`(1003) | 3198–3202 | 薄包装；`local_machine_id` 被多域引用 |
| 云配置 / Auth | `get_cloud_config`(1008) … `supabase_sign_out`(1045) | 2241–2388、2448–3188、13401–13430、15356–15713 | Auth 状态机与 keyring/gate **风险最高** |
| 云端同步 | `sync_to_supabase`(1166) | 15488–16716、16717–17662 | 命令薄，流程庞大且跨域 |

## 2. 反向依赖（`crate::commands::` 的使用方）

| 调用方 | 依赖项 | 建议归属 |
|---|---|---|
| `budget.rs:357` | `get_stats_impl` | 统计域 API |
| `budget_publish.rs:529` | `local_machine_id` | `device_identity` |
| `cli/{args,mod,tests}.rs`（10 处） | `LocalStatsQuery`、`QueryLedger`、`refresh_scan_with`、`export_ledger_impl`、`publish_query_snapshot`、`LedgerExportFormat` | 统计 / 账本 / 扫描 / 导出域 |
| `period_report.rs:216,230` | `LocalStatsQuery`、`get_local_stats_v2_impl` | 统计域 |
| `local_backup/{mod,auto,tests}.rs`（15+ 处） | `local_machine_id`、`price_overrides_for_backup`、`restore_price_overrides`、`get_prices_impl`、`save_prices_impl` | 身份 + 价格域 |
| `mcp/{mod,tests}.rs` | `QueryLedger`、`publish_query_snapshot` | 账本域 |
| `routing_publish.rs:470,510,918` | `acquire_current_cloud_session`、`load_cloud_config_file`、`local_machine_id` | 云会话 + 身份 |
| `usage_anomaly.rs:341–350` | `QueryLedger`、`anomaly_rows::{local_usage_rows, local_gateway_outcomes}` | 统计 / 异常域 |
| `usage_dimensions_publish/*`（5 处） | `LocalStatsQuery`、`CloudSessionUseLease`、`acquire_current_cloud_session`、`load_cloud_config_file`、`local_usage_dimension_days` | 统计 + 云会话 + 维度 |
| `peer_sync/shared.rs:17` | `commands::peer_shared::{parse_call, SharedCall, SharedComputer}` | peer-sync 域 |
| `commands/*_tests.rs` | 私有实现（同步 SQL、价格持久化、缓存投影） | 随逻辑一起搬 |

## 3. 批次顺序（每批独立提交 + `cargo check --tests` + `cargo test`）

| 顺序 | 搬什么 → 目标 | 同步改 | 风险 |
|---|---|---|---|
| 0 | ~~建空壳与 `mod` 声明~~ **已随前两批完成** | `mod.rs` 的 `use` | — |
| 1 | ~~导出~~ **已完成** → `ledger_export.rs`；~~清理与空间回收~~ **已完成** → `maintenance.rs` | 命令壳留在 `mod.rs` | 已落地 |
| 2 | 统计查询：DTO、规范化、过滤、时间窗、聚合、行为分析、明细 → `stats.rs`（长远迁 `stats_query.rs`） | budget 1、period_report 2、cli 多、usage_dimensions 2、usage_anomaly 3 + 测试 | ~4,000 行；Stats v2 口径不能漂移 |
| 3 | 价格：覆盖、发现、估价、迁移提示、持久化 → `prices.rs` | local_backup 15+、cli、统计估价、`lib.rs` | 文件锁/原子替换/在线 feed 交织；测试依赖私有项 |
| 4 | 扫描与云同步 pipeline → `sync.rs` | `lib.rs` 3 处、cli 1 处、同步测试、gateway_cloud | 修订号/整桶重算/费用回填/缓存失效跨模块原子性 |
| 5 | Auth 与云配置：session gate、keyring、登录退出 → `cloud_auth.rs` | routing_publish 2、usage_dimensions 4、`lib.rs`、测试 | **最高风险**：跨进程锁 + keyring + 登录代次 + 退出 drain |
| 6 | 壁纸、设置、小型 Misc → `wallpaper.rs` / `settings.rs`；身份函数迁 `device_identity` | `lib.rs` 壁纸调度 6 处、budget_publish/local_backup/routing_publish 的身份引用、peer_sync | 平台差异（Windows 锁屏 / macOS 动态窗口）；`local_machine_id` 调用面广，先留兼容转发 |

## 4. 明确不能搬

- 命令壳与宏生成的 `__cmd__`：留在 `mod.rs`。
- 命令名称与参数签名（例如 `get_cached_stats` 的兼容参数，`mod.rs:1181–1200`）。
- `lib.rs` 的命令注册表与启动调度：本任务不改。
- 已存在的子模块命令（`magpie_import`、`peer_shared`、`gateway_request_log`、`wallpaper_preview`）
  的注册路径：不要为了风格统一搬回 `mod.rs`。

## 5. 测试文件现状

17 个外置测试文件（`cloud_stats_v2_tests`、`cloud_local_rows_http_tests`、`cache_savings_tests`、
`behavior_analysis_tests`、`local_stats_v2_tests`、`stats_perf_tests`、`scan_scale_gate_tests`、
`project_dimension_guard_tests`、`behavior_project_tests`、`sync_revision_tests`、
`scanner_sync_tests`、`price_repricing_tests`、`price_override_tests`、`gateway_overlay_tests`、
`gateway_cloud_tests`、`peer_shared_tests`、`magpie_import_tests`）由 `mod.rs` 作为子模块引入，
因此天然可访问父模块私有项——搬迁时必须一起搬，不能只让生产代码「看起来更整齐」。

明确依赖私有项的证据：`scanner_sync_tests.rs:2,149,470–480`、`price_repricing_tests.rs:2,132–136`、
`cloud_stats_v2_tests.rs:875–876`（这条还断言 `lib.rs` 仍注册顶层命令路径——拆完要一起改）。