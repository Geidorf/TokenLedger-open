# 结构优化任务池

> 更新：2026-11-28 ｜ 只登记**与产品行为无关、但会持续抬高维护成本**的结构问题。
> 每项都写明证据、方案、风险与「为什么还没做」。做完即从本表删除，结论进 `decisions.md`，
> 完成项留档到 [`history.md`](history.md)。

优先级说明：**P1** = 已在制造真实耦合，下一批功能会踩到（本轮已清空）；**P2** = 明确重复或
错位，但当前没有新功能踩；**P3** = 规模问题，收益真实但需要专门窗口。

## 已完成项去哪了

历史完成项（74 条）在 [`history.md`](history.md)：那里只放「做过什么、为什么这么做」。
本文件只保留**还没做或需要拍板**的事项。

## 记录在案：两处重复**不做**，以及为什么

### (A) 7 个测试文件各手写一份 `CREATE TABLE token_logs`

`scanner/tests/cumulative.rs`、`session_analysis/tests.rs`、`wallpaper/tests/fetch_stats.rs`、
`usage_dimension_days.rs`、`scan_scale_gate_tests.rs` 等各自手写当前 schema；
`db/tests/schema_upgrade.rs` 与 `antigravity_provenance_v16.rs` 写的是**历史 schema**（那是它们
存在的意义，不能合并）。

风险：`db.rs` 加一列而某个夹具没跟上，那些测试就在**一个与生产不同的表上**验证行为，而结果是
绿的。

两种修法各有代价，暂不拍板：

| 方案 | 做法 | 代价 |
|---|---|---|
| A. 用 `db::init_db` | 夹具直接调生产初始化 | 测试会连带建出全部表、索引与迁移；单测变慢，且与无关 schema 耦合 |
| B. 共享一份「当前 token_logs」DDL | 抽一个测试辅助常量 | 仍与 `db.rs` 各存一份，**照样会漂**——只是从 5 份变 1 份 |

真正解决问题的是 A 的变体：让 `db.rs` 把 token_logs 的列清单导出成常量，夹具与生产**共用**
同一份。这需要动 `db.rs` 的初始化结构，属于要单独设计的一批。

### (B) `macos_wallpaper_window.rs` 的「主线程投递」骨架重复两次

`show_wallpaper_window` 与 `hide_wallpaper_window` 各写一遍同一段：在主线程就内联执行，否则
`run_on_main_thread` + 取消标记 + `sync_channel(1)` + `recv_timeout(5s)`，超时后置取消标记。
**取消标记与超时是成对的**（主线程侧先查标记，调用方侧超时后置位），漏一边就是挂死或白跑。

**为什么没动**：整段是 `#[cfg(target_os = "macos")]`。本机是 Windows、CI 是 Linux，
`cargo check` 都不会类型检查这段代码——改完无法验证。留给有 macOS 环境的工位，或等
`cargo check --target aarch64-apple-darwin` 可用时再做。

### (D) 有一个 `#[tauri::command]` 挂在非 IPC 函数上，且现有判据看不见

**证据**：`src-tauri/src/commands/mod.rs` 里 `get_usage_details_for_scope` 带着
`#[tauri::command]`，但它**不在** `generate_handler!` 里。它的注释自己也写明：这个函数是从命令函数
里抽出来的，为的是让单测能直接调用（它收 `Arc<AppContext>` 而不是 `tauri::State`）。

`#[tauri::command]` 会展开出 `__cmd__xxx` 胶水与 ACL 相关宏，这里全都用不上——**属性在说谎**：
读代码的人会以为它是 IPC 入口。

**为什么判据没发现**：`tests/tauri-command-acl.test.mjs` 比对的是
`generate_handler` ↔ `APP_COMMANDS` ↔ capabilities 三者，**没有解析 `#[tauri::command]` 声明本身**。

**处置进度**：

1. ✅ **判据已加**（熵治理 182）：`scripts/check-tauri-commands.mjs` 双向比对声明与注册，
   接入 `npm run check` 与 CI。解析坑记在那里：`generate_handler!` 的条目有 `commands::foo` 与
   裸名 `focus_main_window` 两种写法；属性与 `fn` 之间可能夹着别的属性。
2. ⬜ **删掉那行 `#[tauri::command]`**：不改变任何运行时行为，但要 `cargo check` 才能提交。
   现在它登记在 `KNOWN_UNREGISTERED` 里；删掉那行之后，`staleExceptions` 会立刻让门禁失败并
   提示删除这条例外——**例外表自带防腐烂**。

第 2 步待画布门禁锁释放（[`COLLABORATION.md`](../COLLABORATION.md) §2.1）后执行。

### (E) `#[allow(dead_code)]` 的审计：六项里两项是「待清理」的累积

扫 `#[allow(dead_code)]` 修饰的项，再在全仓（含 `src-tauri/tests`、`src/**`）按名字数引用，得 21 项、
其中 6 项全仓只出现一次：

| 项 | 位置 | 判断 |
|---|---|---|
| `age_secs` | `cache.rs` | **有意保留**：注释写明是诊断助手，等设置面板接 |
| `draw_lockscreen_main_trend` / `_kpi_panel` / `_tool_distribution_panel` | `wallpaper/lockscreen.rs` | **有意保留**：注释写明是未来「可选锁屏模式」的版式备选 |
| `append_stats_filters` | `stats_rows.rs` | **待清理**：已被 `append_stats_filters_with_entity`（13 处调用）取代，这是新旧并存 |
| `get_cloud_stats_impl` | `commands/mod.rs` | **待清理**：注释自述「v1 命令移除后暂无调用方，保留待后续统一清理」 |

前四项是好的形态——**带着理由的 `allow(dead_code)`**。后两项是目标里明确要消灭的「新旧体系并存」，
删掉即可（无调用方、无测试、无契约）。

**验证方式**：删掉函数与那行 `allow`，跑 `cargo clippy --all-targets -D warnings`——若真没人用，
它不会报「never used」；若报，说明还有调用方，恢复即可。

**本批没做**的原因同上：130 号机画布门禁锁占用中，`cargo` 属重型编译。

### (F) 已核查：文档里的路径引用不做判据

回扫 `docs/**/*.md` 反引号里的路径（带目录分隔符的 838 处），按「文档所在目录 → 仓库根 →
`src-tauri/src` → `src`」逐级解析，135 处解析不到。逐类看下来**不该判据化**：

| 类型 | 例子 | 为什么不算坏引用 |
|---|---|---|
| **历史描述** | ADR 里写 `scanner/other_tools.rs 1,838 行`、`commands/stats.rs` | 它们描述的是**拆分前**的形态，改成新名字反而失真 |
| **正文举例** | `app_data/gateway/cloud-sync-v1.json`、`.zed/settings.json` | 说的是「用户机器上的某个文件」，不是仓库里的 |
| **跨项目相对路径** | Android 文档里的 `gradle/libs.versions.toml` | 前缀是 `apps/android/`，规则要按文档所属子树配 |

结论：**不做判据**。真要收，只能收「指向已删除文件、且语义上仍是当前事实」的那一小撮，那需要人逐条
判断，机器给不出低误报的规则（ADR-104：误报率决定判据能不能活）。

## 已知不稳定用例

### vitest 偶发单个失败（未定位到具体用例）

2026-11-30 共出现 **3 次**「2330 个里 1 个失败」，每次随后连跑都全绿。失败用例名一直没留下
（dot 报告器 + 失败发生在与其它门禁串在同一条命令里的那次）。

**新增数据点**：单独连跑 4 次 vitest，4 次全绿（2330 passed，每次 78–109 秒）。
3 次失败全部发生在「同一条命令里串了 typecheck / lint / 多个 check-* / vitest / build」的场景，
怀疑是并行进程把机器压满后与真实计时相关的用例抖动。

**遇到时的处理**：先单独重跑 `npx vitest run`。连跑三次全绿即视为负载相关的抖动，
不要据此改业务代码；如果某次留下了用例名，把它记到这里并查该用例是否用了真实计时。

### `gateway::server::tests::real_http_ingress_timeout_and_admission_are_bounded`

Rust 侧已知：全量并行跑偶发 `NoPermits`，单跑通过。同上处理原则。

## 待确认（需要产品/设计决策，不阻塞其它工作）

### (0) 公开仓库红线：全树 65 个文件、535 处存量

`check-sensitive-terms.mjs` 的 `--tree` 模式从来没被任何门禁调用——一跑就红。预提交钩子只查
提交消息，所以「代码、注释、文档、文件名里不得出现对标产品名称」这条规则在代码里等于不存在。

**已经做的**（ADR-ARCH-142）：新增 `--tree-ratchet`，把「不能更多」变成可执行约束。存量 535 处
写进 `docs/architecture/sensitive-terms-baseline.json`，新增或变多才失败。

**没做的原因**：存量分布在三类位置，清理代价差别很大——

| 位置 | 数量级 | 清理代价 |
|---|---|---|
| 文档（`DESIGN`/`PROJECT`/`REQUIREMENTS`/`README`） | 大部分 | 改措辞即可，低风险 |
| Android 与前端标识符、测试断言 | 中 | 改标识符，测试跟着改 |
| Supabase 迁移文件名与 `reason_codes` 取值 | 少量 | **动已落库的数据**：迁移文件名不可改，取值要新增枚举并回填 |

第三类不能只改名。要么保留旧取值做兼容，要么写数据迁移。**需要拍板：是否接受把前两类清干净、
第三类用「新增中性取值 + 双写兼容」过渡**。在此之前，棘轮保证不会更糟。

### (A) 耗时格式有三套精度

`formatLatency`（明细、会话：1 秒以内毫秒，更长一位小数）、`formatLatencyDetailed`
（网关请求日志：10 秒以内两位小数）、`ProviderHealth.formatMs`（本地化文字：
`820 毫秒` / `1.8 秒` / `25 秒`，10 秒以上取整）。

三条规则都在用、都有测试，改成一套会改变至少一块界面的显示。需要有人决定
「同一个耗时在不同页面是否应该精度一致」。本期只做到了「同一套规则只有一份实现」。

### (B) 设计验证页是否还需要保留

`src/prototypes/` 有 4 个设计验证页，经 `?view=android-prototype` 之类的查询参数进入，
不占常规入口。其中 `AndroidDashboardPrototype.tsx`（1,099 行）为安卓看板定方向，
而 `apps/android/` 的真实 Compose 实现已经上线。它同时是唯一需要
`echartsPrototypeRuntime`（Heatmap/VisualMap）的页面，也就是包体预算里
`prototype-chart-extras` 那个 chunk 的全部理由。

删除会减少约 1.1k 行源码与一个图表 chunk，但可能丢掉设计溯源。需要产品确认。

### (C) Rust 侧的 198 条日志目前没有接收者

**证据**：`src-tauri/src` 里有 198 处 `log::debug!/info!/warn!/error!`，但整个 crate
**没有安装任何 logger backend**：`Cargo.toml` 只有 `log = "0.4"`，`Cargo.lock` 里没有
`env_logger` / `simple_logger` / `tauri-plugin-log` / `fern`，源码里也没有
`set_logger` / `set_max_level`。没有 backend 时 `log` 宏是空操作，于是后台扫描失败、
配额同步失败、云同步失败、macOS 壁纸失败这类诊断在真实运行里**一条都不落盘**。

生产路径上还能看到的只有 4 处 `eprintln!`（`report_fatal` 的启动失败、云端 HTTP 重试、
会话闸门自愈失败、内容采样通知失败）——而 Windows 的 GUI 构建没有控制台，stderr 也看不到。

**为什么没直接修**：加 backend 不是纯技术选择，牵涉三件需要拍板的事：

1. **落盘位置与保留期**：Tauri 应用数据目录下的 `logs/`？按天滚动还是按大小？
   托盘与后台任务每天会产生多少行？
2. **隐私边界**：本仓库对隐私的处理很严格（`redact.rs` 遮蔽密钥、项目名默认不上传、
   日志里不得出现路径/账号/金额）。日志文件一旦落盘，`log::warn!` 里现存的
   `{error}` 是否可能带上路径或密钥必须逐条复核，不能靠约定。
3. **默认级别与用户可见性**：默认 `info` 还是 `warn`？用户能否在设置页看到「打开日志目录」？

**可选方案**（按复杂度从低到高）：

| 方案 | 说明 | 代价 |
|---|---|---|
| 只装 `tauri-plugin-log`，默认 `warn`，滚写到应用数据目录 | 改动最小，立刻让现有 198 条生效 | 需要逐条复核 `{error}` 是否可能泄露路径/密钥 |
| 开发期 `env_logger` + 发布期文件 | 开发体验好 | 两套配置，容易「只在开发机有日志」 |
| 换成 `tracing` + subscriber | 结构化字段、可分层过滤 | 一次性改写 198 处调用 |

**建议**：先做第一种，并把「日志内容不得含路径/账号/金额」写入 `redact.rs` 的模块文档，
再加一条只扫描 `log::` 调用参数里是否出现 `path`/`key`/`token` 变量的粗筛测试。

### (D) 前端 9 处 `console.*` 是唯一的诊断出口，且中英文混用

**证据**：`src/App.tsx`、`AppHeader.tsx`、`useStats.ts`、`useBehaviorAnalysis.ts`、
`useTheme.ts`、`shareCardRenderer.ts` 共 9 处 `console.error/warn`，消息有中文也有英文
（`'统计刷新监听注册失败:'` 与 `'Failed to copy share card to clipboard:'` 并存）。
它们只在 WebView 控制台可见，用户与支持人员都拿不到。

**为什么没动**：与 (C) 是同一个问题的一半——先决定「产品要不要有可导出的诊断」，再决定
前端是把 `console` 换成统一上报函数，还是继续只给开发看。现在改成统一函数只是换了个名字。

### 已修：门禁推导规则变化后没同步更新它的判据

2026-11 全量 `npm run check` 在 `release security tests` 处失败：
`scripts/check-required-gates.test.mjs` 里写死了「前端改动必跑门禁」的期望列表，
而本任务池早期把 `check:architecture` 加进了 `frontend` 规则却没有更新该期望。

教训：**门禁脚本的规则表同时被生产代码和它自己的测试消费**，改规则必须跑
`npm run test:release-security`（或直接 `node --test scripts/check-required-gates.test.mjs`）。
单跑 `check:gates` 只打印推导结果，不会发现判据过期。

## 前端待治理（2026-11-28 子代理审计，按价值排序）

每条都有证据文件与行号，可直接开工；已完成的 CSS/utils/近似重复不在本表。

| # | 问题 | 证据 | 最低成本方案 |
|---|---|---|---|
| 1 | ~~失败上报分裂~~ **已修（ADR-ARCH-092）**：`utils/reportError.ts` 统一错误文本与开发诊断；两处会误导状态的静默 catch 改为记录 + 保留原状态 | `App.tsx:484,101`、`AppHeader.tsx:112,124`、`useStats.ts:503`、`useBehaviorAnalysis.ts:238,249`、`useTheme.ts:62`、`shareCardRenderer.ts:892`；会误导界面的：`useAlertWebhooks.ts:182`、`WidgetView.tsx:131,299-314`、`useBudget.ts:131` | 统一 `reportError(cause, {surface})`，先替换 8 处 console-only 与 3 处会误导状态的静默 catch |
| 2 | ~~「可见才轮询」手写 5 份~~ **已修（ADR-ARCH-095）**：`hooks/useVisiblePoll` 收掉形状相同的 3 处；`settings/*` 两处同形但被在途分支占用，合并后再收 | `features/gateway/ProviderHealth.tsx:13-27`、`RequestLogPage.tsx:277-284`、`ContentSamplingPanel.tsx:53-58`、`settings/RoutingPublishCard.tsx:50-67`、`settings/UsageDimensionsCard.tsx:103-130`；共享原语 `utils/statsRefreshSubscription.ts:3-25` 被 `WidgetView.tsx:207-215` 绕开 | 抽 `hooks/useVisiblePoll(read, ms)`（带 requestId 与失败策略）；两个 hook 迁 `src/hooks/` |
| 3 | ~~自定义范围校验两套规则且已不一致~~ **已修（ADR-ARCH-083）**：契约层 `validateCustomRange` 返回错误码，UI 只做映射 |
| 4 | ~~规则层藏在组件里~~ **已修（ADR-ARCH-096）**：四个判定移 `utils/entityComparability.ts`、`civilDateInZone` 归 `utils/civilDate.ts`、跨页文案移 `utils/heldRangeNotice.ts` | `EntityDashboardModal.tsx:142-221`（`sameStringSet`/`sameCostQueryScope`/`civilDateInZone`/`sameFreshnessWindow` 全未导出）；`BehaviorAnalysisView.tsx:21` 从 `DashboardTab.tsx:298-300` 引入文案 | 判定移到 `src/utils/`，文案函数改收 `translate` 参数 |
| 5 | ~~`QuotaSection` 状态密度~~ **已修（ADR-ARCH-099）**：按资源拆五个 hook，组件 1,188 → 896 行、只剩 1 个 `useState`。`MainApp`（`App.tsx` 近 1,100 行）**被在途分支占用**，等合并后单独一条 | `settings/QuotaSection.tsx:253-278`、`:112,116,358,362,366,382,395,410,437`；`App.tsx:83-1178` | 按资源拆 hook（claude 状态栏 / 自定义端点 / 快照动作）；`MainApp` 先抽 `useSessionActions` |
| 6 | i18n：`FULLY_LOCALIZED` 名单外仍有中英硬编码；`lang` 进依赖数组 20 处。**棘轮守新增（ADR-ARCH-116）**，已按文件清零：`App.tsx`、`ShareCardModal`、`ScanStartupSection`、`WidgetSection`、`PricingSection`、`DataHelpSection`、`useSettings.ts`、设置侧栏目的地。基线 1,656/72 → **1,310/54**，其中 **346 条/5 文件有意保留中文**（导出模板固定 zh、成本档位名、报告模板命名），**真正可迁移的是 964 条 / 48 文件** |
| 7 | ~~同一派生值写 2+ 份且语义不同~~ **已修（ADR-ARCH-084）**：`formatLocalDateTime` 六条预设 + `useNowTick`；余下 `sameCustomRange` 三份待处理 |
| 8 | ~~断言过宽~~ **已修（ADR-ARCH-085）**：三处改成能定位到字段的断言，并用「改坏实现→看红→恢复」验证有效 |

## 安卓结构债（待执行）

`apps/android` 剩余三个大文件的拆分方案已落盘：[`android-split-plan.md`](android-split-plan.md)。
8 个批次，全部「同包切分、调用点 0 改动」，逐批可回滚；不可拆的部分（`StatsJson` 门面、
`QuotaSnapshotJson` 校验、共享 `Paint` 状态的绘图原语、按位置构造的 17 字段数据类）都在文档里写明了理由。

## 已知不稳定用例（不是回归）

| 用例 | 现象 | 判定 |
|---|---|---|
| `gateway::server::tests::real_http_ingress_timeout_and_admission_are_bounded` | 全量并行跑 Rust 测试时偶发失败（真实 HTTP 超时/准入），单独跑与重跑均通过 | 时间敏感，与本轮改动无关；遇到它先单跑确认 |

**遇到时的处理**：先 `cargo test <name>` 单跑；通过即记为抖动，不要为它改业务代码。
若要根治，需要把该用例的时间断言改成可控时钟或更大的容差——那是独立任务。

## 归属待纠正（等外部条件）

| 项 | 现状 | 计划 |
|---|---|---|
| `crate::quota::` 上的私有文件转发导出 | 原语已搬到 `crate::private_app_data`（ADR-ARCH-040），`quota/mod.rs` 暂留 `pub(crate) use` 转发，只因 6 处调用点在 `commands/mod.rs`（在途分支占用） | `commands/mod.rs` 拆分后把这 6 处改成 `crate::private_app_data::…`，随后删掉转发层 |

## 死代码审计（2026-11-28，第 45 批）

对 `src-tauri/**` 全量扫「定义存在但文件内外都没有引用点」（排除测试文件与 `#[test]` 函数）：
**15 个命中，逐个核对后全部是有意保留的**，没有发现拆分遗留的孤儿代码。

| 命中 | 判定 |
|---|---|
| 8 个 `#[ignore]` 的诊断用例（`reads_authorized_real_*`、`*_diagnostic` 等） | 需要真机/真账号时手工跑，保留 |
| `cache.rs::age_secs` | 注释写明「诊断辅助，等设置面板接线」，保留 |
| `project_index/sources.rs::visit_some` | serde visitor 方法，经 trait 调用，扫描误报 |
| `wallpaper.rs::draw_lockscreen_{main_trend,kpi_panel,tool_distribution_panel}` | **待维护者决定**：336 行未用的锁屏布局，注释写明「留给未来的可选锁屏模式」 |
| `commands/mod.rs::{append_stats_filters, get_cloud_stats_impl}` | **待清理**：在途分支占用的文件，等拆分时一并处理 |

审计脚本是临时的（未入库）：这类扫描的启发式误报率高（如 trait 方法与 `#[ignore]` 用例），
做成门禁会毁掉门禁的可信度，与 ADR-ARCH-009 的结论一致。

## 验收状态（2026-11-29 复跑，合入 main 之后）

本分支再次跑通**全量门禁** `npm run check`，输出末行：
`All checks passed; tracked files are unchanged.`

（首跑是 2026-11-28 第 63 批；本次是取回 PR #217 之后、`commands/mod.rs` 拆到 10,042 行时复跑。）

| 门禁 | 结果 |
|---|---|
| 版本一致性与升版判据 | 通过 |
| 路径长度（含判据自测） | 通过 |
| 架构分层（10 条判据 + 23 条自测） | 通过 |
| tracked 文件快照助手 | 通过 |
| 运行健康探测 / Android 挂件预览资源 | 通过 |
| 品牌资产与生成器 | 通过 |
| TypeScript / ESLint | 通过 |
| 前端契约测试（含 TZ=Asia/Kathmandu） | 335 通过 |
| 前端单测（含 TZ=Pacific/Kiritimati） | 2328 通过 |
| 生产构建 / 图表包体预算 | 通过 |
| 原生窗口探针契约 / SQL 容器选择 | 通过 |
| **Supabase SQL 回归** | **SKIP**：本机未检测到本地 supabase 容器 |
| Rust clippy（`--all-targets`）/ fmt | 通过 |
| Rust 测试（含 TZ=Asia/Kathmandu） | 1731 + 5 + 243 通过 |
| 空白与已跟踪文件未变化校验 | 通过 |

**未覆盖（需外部条件）**：

| 项 | 原因 | 下一步 |
|---|---|---|
| Supabase SQL 回归（4 个 regression 文件） | 本机没有带本地栈的 Docker | 在有 Docker 的机器上 `docker ps` 检出 `supabase_db_*` 后重跑 `npm run check` |
| Android 门禁（单测/lint/截图/assemble） | 本机未设 `ANDROID_HOME` | 标记「待平台验收」，在具备 Android SDK 的机器上跑 `npm run android:verify` |
| macOS 窗口与锁屏行为 | 非 macOS 主机 | 同上 |

**已完成**：① 两条在途分支已合入 `main`（PR #217）；② `main` 已合回本分支；
③ 合并后重跑各项门禁全绿。原先被它们占用的 `commands/mod.rs` 已从 17,832 拆到 10,042 行，
文件级拆分到安全上限（见 P3(1) 与 ADR-ARCH-114）。

## 工具链遗留

| 项 | 现状 | 下一步 |
|---|---|---|
| 按路径复用生产文件 | `tests/quota_parser.rs` 用 `#[path]` 编译 `settings.rs`、`quota/mod.rs` 等；新模块必须同步登记 | 属于既有设计，不做重构；改这些文件时记得双份清单 |

### 已删除：`scripts/render-share-fixtures.mjs`（194 行）

**为什么删**：`package.json`、CI 工作流、其它脚本与文档里都没有引用它；脚本第一件事是
`require.resolve('@napi-rs/canvas')`，而 `@napi-rs/canvas` **不在依赖里**（`package-lock.json`
只有传递依赖 `@napi-rs/wasm-runtime`），也就是说它在这份仓库里根本跑不起来。它默认把产物写到
一个带内部任务编号的私有产物目录。留着它只会让下一个人以为「海报模板有离线渲染工具」
而实际一跑就崩。

**若要恢复**：需要先决定海报模板是否需要离线渲染（以及谁维护 `@napi-rs/canvas` 这个原生依赖），
再把脚本作为正式工具接入门禁或文档，而不是把一份跑不起来的脚本放回 `scripts/`。

### 已接入门禁：`scripts/increment-version.test.mjs`（14 条判据）

**做了什么**：原先那条「npm release entry forwards the major target」用例在临时目录里
`spawnSync('npm.cmd', ['run', 'release:bump'])`，10 秒超时后 `status` 为 `null`——它依赖 npm
的启动速度，因此从没进过门禁也没人发现它红。现在拆成两件可独立断言的事：

1. 仓库 `package.json` 的 `release:bump` 入口必须带 `--explicit-release`（读源码断言，不 spawn npm）；
2. 脚本本身前后各跑一次 `check-version.mjs`，断言输出 `Version check passed: 2.0.0` 与文件落盘。

新增 `test:version-bump`，同时接进 `run-checks.mjs`（放在 `version:check` 之后）与 CI 主路径。
14 条判据现在在本机秒级通过。

### 已修：用「不存在的字面量」定位会让断言恒真

`tests/frontend-contracts.test.mjs::populated dashboard groups insight panels…` 原先用
`source.indexOf('className={\`dashboard-grid')` 取栅栏起点。该字面量早随卡片布局消失，
`indexOf` 返回 `-1`，于是后面所有「A 在 B 之前」的比较因 `-1` 最小而恒真——守卫没有度量任何东西。

已改为用仍生效的 `<DashboardLayoutGrid` 作锚点，并对每个下标加 `index >= 0` 断言，
锚点消失时用例会明确报「定位锚点不存在」（ADR-ARCH-028）。

**推广（同批已做）**：新增测试助手 `anchorIndex(haystack, marker)`——取下标前先断言锚点存在。
除了上面那处，`temporalSource` 里节奏/异常面板的先后、以及导出 HTML 里工具与模型的排序断言
也改用它；其余用 `indexOf` 做比较的位置逐个看过，要么已有存在性断言，要么被「-1 时更小/更大」
的方向天然拦住（例如 `> guard`）。

## 文案迁移：机械可迁部分已收敛（更新于 2026-11-30）

基线 **715 条 / 36 文件**（起点 1,656 条 / 72 文件）。**「机械可迁移」这一档已经清空**——
剩下 715 条全部落在下面四档里，每一档都卡在别的东西上，不是卡在翻译工作量上。

| 类别 | 条数 | 卡在哪 |
|---|---|---|
| **有意保留中文** | 346 | 导出模板（`reportExport` / `shareCardRenderer` / `periodReportExport` 显式传 `target: 'zh'`）、成本档位名、报告模板命名。**除非产品要改「导出语言」，不动** |
| **数据而非文案** | 114 | `settingsNavigation` 检索同义词（81）、`contracts/*` 的契约校验文案（33+23+15，带稳定错误码，供日志与开发用）。**不翻译** |
| **导出路径待定** | 51 | `shareSummary` 的海报句子。海报固定中文才归上一类；**是否让海报跟随界面语言是产品决定** |
| **固定中文的表面** | 30 | `LiveWallpaperView`：整块壁纸用 `Intl.DateTimeFormat('zh-CN')` 排版。要跟随语言得同时改文案与全部 locale 常量，属设计工作 |

**结论**：文案治理到此为止，继续推进需要产品决定（导出语言 / 海报语言 / 壁纸语言），
不再是工程任务。

### 分诊表怎么读

按**处置方式**分档，而不是按文件。同一批键在不同档里处置完全不同：
`reportExport` 的 107 条永远不该翻译（导出模板要稳定），而 `kit.tsx` 的 11 条两天就迁完了。
把两者放进同一个「待迁移条数」里，会让这个数字永远降不到 0，也就失去了度量意义。

### 已完成的段落（供追溯）

范围名四套合一（ADR-147）、五种「当前范围」说法统一、挂件三件与托盘面板
（熵治理 151–153）、消耗节奏句子层与面板层（155–156）、额度同步提示与确认框（159）。
每一批都同步收紧了棘轮基线。

### 待办：「有效 Token」这个指标名有 14 个键

同一句「有效 Token」出现在 14 个键下（表格列头、指标名、会话统计、挂件文案……），
「模型」「不可得」「预估费用」各 8–13 份。

与范围名不同，这些**大部分是合理的**：不同表格的列头各自拥有键，才能各自调整措辞与列宽。
真正该统一的是「指标名」这一层——但先要有人决定哪些位置属于「同一个指标名」。
两张小组件卡片共用的两条已归到 `widget.*`（熵治理 152），其余没动。

### 一条分类依据：`zh-CN` 是「这块表面固定中文」的指纹

扫「硬编码 `zh-CN` 且未 import i18n」的文件：`reportExport`、`shareSummary`、
`LiveWallpaperView` 三个，正好对应上面两档。**再问「这块表面该不该翻译」不用逐个读组件，
先看它有没有硬编码 locale。**

## P3 · 规模问题

### (0) `quota_sync` 剩余 2,246 行：文件切分到此为止

今天把 `quota_sync/mod.rs` 从 2,825 切到 2,246（`projection.rs` 409、`persistence.rs` 225，
ADR-ARCH-094）。**继续切要先做重构，不是继续搬文件**——实测两次：

- 想搬 `impl QuotaRpcContext`（网络 + 会话栅栏，约 460 行）：它直接读写 `QuotaSyncCoordinator`、
  `OperationClaim`、绑定加载，搬出去后要么把协调器状态全部 `pub(super)` 暴露，要么反向依赖。
- 想搬「响应解析器」（约 315 行，看起来是纯函数）：`parse_delete_response` 尾部又挂着一个
  耦合协调器的 `impl` 块，搬到一半照样连回去。

结论：剩下的 2,246 行**是一个状态机**（协调器状态 + 启用/停止/回滚 + 校验）。要切得先做真重构：
把「协调器持有的状态」与「一次 RPC 需要的上下文」分成两个类型，让后者不依赖前者。
那是产品级改动（会动并发语义），不在熵治理范围，留给专门窗口。

**这条记录本身就是交付物**：它阻止下一个人再花半天去搬同一个块。



### (1) `src-tauri/src/commands/mod.rs` 单文件巨型模块

**证据**：17,761 行；49 个 `#[tauri::command]`；29 个内联 `#[cfg(test)] mod`。
同目录已经有按域拆出的模块（`anomaly_rows.rs`、`magpie_import.rs`、`price_feed.rs`……），
说明拆分模式是既定的，只是主体没跟上。

**方案**：按域继续外移为 `commands/<domain>.rs`（额度、扫描、统计、明细、设置、云同步、
备份），`mod.rs` 只保留 `pub use` 与 `invoke_handler` 注册表；内联测试随模块一起迁出。

**风险**：中-高。改动面大，必须 `cargo test` 全绿；命令名与签名不得变化（IPC 契约）。

**进度**（2026-11-29）：**计划内 6 批完成 + 内联测试外迁**，`17,832 → 10,043` 行（−43.7%）。
切出 `ledger_export`(1,027)、`maintenance`(114)、`prices`(267)、`cloud_http`(174)、
`cloud_session_store`(768)、`stats_model`(655)、`stats_rows`(643)，另把 8 个内联测试模块
（4,227 行）移到 `commands/tests/`。
**剩余**：云端同步 pipeline（约 4,000 行）与登录/退出协调器（约 2,000 行），每刀都落在并发语义上，
需单独一轮并配「并发不变量对照表」。
剩余批次见 [`commands-split-plan.md`](commands-split-plan.md)。注意合并带入的「日切小时」让
`get_local_stats_v2_snapshot_with_entity_at_mode` 同时承载「区间按日切小时算」与「行走快照连接」，
拆分时这两者要一起搬走，不要只搬一半。

### (1b) 云端同步：把「一次同步」显式化为契约

**证据**：`commands/mod.rs` 里 `sync_to_supabase` 主体约 4,000 行，与 `gateway_cloud`、
`usage_dimensions_publish`、`peer_shared_cloud` 共享同一个「一次同步」边界；单飞
（`CLOUD_SYNC_SINGLEFLIGHT`）覆盖整个生命周期，任何「准备阶段」都不许自己再拿锁
（见 [`concurrency-invariants.md`](concurrency-invariants.md) 第 5 节第 5 条）。

**方案**：定义 `SyncSession`（持有单飞守卫、当前会话、修订号基线、本次触碰的小时集合），
把四个域的上传都改成「接收 `&SyncSession`」，主体只剩编排。**这是设计工作，不是搬文件**。

**风险**：高。改的是并发边界，错误不会让测试立刻红，只会在特定时序下丢一次上传。

**为什么还没做**：`commands/mod.rs` 的文件级拆分已到安全上限，继续降熵需要先有这层抽象。

**设计草案已写**：[`sync-session-design.md`](sync-session-design.md)。其中定了三件事：

1. `SyncSession` 的字段边界——**能被两次同步共享的东西才进去**；`prices`、`gateway_hours`、
   能力开关、累计计数都不进去（它们是某一步的输入或本次的结果，不是「同步身份」）。
2. 单飞守卫是**字段而不是参数**，于是「只拿到锁没拿到租约」在类型层面不可表达。
3. 迁移分三步，第 1 步只搬字段不改签名（纯机械、编译器全程盯着），第 3 步才动控制流。

**开工前必须先验证的一件事**（草案 §7 第 2 条）：`HistoryGuard` 在阶段 3 载入、阶段 6 写回，
中间被 `retain_complete_hours` 修改。放进 `SyncSession` 后需要可变借用，构造函数得允许后续
`&mut`——这一点如果走不通，第 2 步会卡住，应在第 1 步就先试。

### (1c) ~~设置搜索索引与界面标签是两份事实源~~（已完成 2026-11-30）

**原问题**：`settingsNavigation.ts` 里每个目的地的 `label`/`description`/`items[]` 都是手抄的
设置页标签，与界面渲染用的 `t()` 键之间没有任何机器校验。界面改名后搜索就搜不到，且不会有
测试变红（实测 6 条已过期）。

**做法（分两步，Deletion Test 指向「删掉这份副本」）**：

1. 目的地名称与说明改为 `labelKey`/`descriptionKey`，侧栏渲染与搜索都走 `t()`
   ——分组名从此可翻译。
2. 设置项清单改为 `itemKeys: MessageKey[]`（49 条，界面已有键的直接存键）+
   `extraTerms?: string[]`（10 条没有独立键的说法）。搜索匹配当前语言的 `t(key)`。

**结果**：`settingsNavigation.ts` 从 148 条中文字面量降到 81 条，剩下的全部是
`keywords`/`extraTerms` 这类**检索用数据**（同义词「托盘」「飞书」、说法「扫描间隔」），
它们不是显示文案，也不需要翻译。

**留下的已知限制**：英文界面下搜索靠英文标签本身命中；中文同义词不会匹配英文输入。
要彻底解决得给同义词也建双语表，收益远小于成本，不做。

**护栏保留**：`extraTerms` 仍受「必须在别处原样出现」的判据保护；
`itemKeys` 已经不会再过期。

### (2) `src/index.css` 的剩余部分基本是「真正的全局样式」（已收敛）

**已完成**：10,949 → 10,064 行，迁出两块（模型费用面板、分享弹窗，含各自断点内的规则），
并消灭了一个只放覆盖规则的补丁文件（ADR-ARCH-013/015/016/017）。

**为什么停在 10,064 而不是继续切**（2026-10 盘点）：

- 文件被 `@layer base` / `@layer components` 切成几段。**层内规则迁移会改变层内顺序**
  （组件侧文件加载更晚 ⇒ 规则落到层尾），只有「无层级区域」和「层尾整段」能机械搬。
- 无层级区域里，单使用者的族（`.comparison-*`/`.tool-*`/`.models-*`）规则少而守卫密；
  多使用者的族（`.detail-*` 8 个组件、`.modal-*` 10 个、`.quota-*` 7 个、`.entity-*` 3 个）
  是**共享外观**，留在全局样式表才是正确归属，按类拆开反而让同一份外观散到多处。

**若要继续，先做这两件事之一**：定义并声明层顺序（让层内追加可控），或等到某个特性块
明确只剩一个使用者。否则继续按行数搬只会得到「文件更小、理解更差」。

**恢复本项时照抄已有流程**（细节见决策记录）：

1. ADR-ARCH-015：六步迁移法（选块 → 主体搬家 → **断点内同类规则一起搬** → 更新守卫 →
   加所有权守卫 → 验证）。
2. ADR-ARCH-017：迁移前查「特异性 × 加载顺序」，比对范围是整个应用样式表；迁移后用
   Playwright 量计算样式，别用推理代替测量。
3. ADR-ARCH-013：顺序事实在 `src/styles/app.css`，新文件要出现在那份声明里。

### (3) `src/devMockTauri.ts` 2,716 行

**证据**：开发期 Tauri IPC mock，只在 `DEV` 且非 Tauri 环境加载，不进生产包。

**方案**：按 IPC 域拆成 `src/devMock/` 目录。

**风险**：低（不影响生产），但收益也低。

**为什么还没做**：不影响用户与生产构建，排在最后。

## 在途分支整合（2026-11-29 已完成）

两条分支的真实关系是**一条链**：`gemini-c4/settings-gateway-align` 的历史包含
`codex-wv/webdav-cloud-usage`。合并 `gemini-c4` 即覆盖两者，`codex-wv` 无需单独处理。

整合结果见 PR #217（2026-11-29 已 squash 合入 `main`），要点：

- 分支是未完成的 WIP：`settings.rs` 里两个函数各定义两次（其中一份调用不存在的函数）、
  `Gateway::new` 把端口 `0` 夹成固定端口导致 11 条网关用例 EADDRINUSE、4 条新命令没进
  ACL 清单与 capabilities、clippy 未过、`panel_shortcut` 的用例与实现互相矛盾。
- `commands/mod.rs` 唯一语义冲突：分支的「日切小时」只改**区间计算**，主线的「查询快照」
  只改**怎么读行**，两者正交，合并为「区间按日切小时算 + 行走快照连接」。
- 按拍板结论：删除三个从未被调用的函数；补上日切小时与网关运行时（暂停/端口/恢复）的 UI。
- 导航**不随总开关隐藏**：Agent / 供应商 / 网关 / 路由 常驻，关闭状态由页内说明。

**留给后续的两件事**：

1. 「外部网关本机共享用量」（本次删除的三个函数所服务的功能）需要产品侧定触发时机。
2. Supabase 迁移需在有本地栈的机器上跑 `npm run supabase:verify:release` 复核（CI 已跑通，
   本机没有 Docker）。

## 并行协调（本仓库同时在跑的分支）

2026-10 实测：两条在途分支（分支名属内部协作材料，见
[`docs/internal-collaboration-materials.md`](../internal-collaboration-materials.md)）
都改了 `src-tauri/src/commands/mod.rs`、`commands/gateway_cloud.rs`、
`commands/peer_shared.rs`、`commands/magpie_import.rs`、`src/i18n/{zh,en}.ts` 与
`components/settings/PeerSharedUsageCard.tsx`。

因此：

- **`commands/mod.rs` 的拆分必须等这两个分支合入**，否则冲突面覆盖整个文件。
- 本轮的 Rust 归一对 `gateway_cloud.rs`、`peer_shared.rs`、`magpie_import.rs` 只改了
  FNV 调用点（各 1-2 行），冲突应当可以在合并时手工消解；不要在这三个文件里继续加改动。
- 结构调整优先选无人占用的路径：`src/utils/**`、`src/hooks/**`、`src/components/**`
  （除 `PeerSharedUsageCard.tsx`）、`src-tauri/src/{scanner,quota,gateway,db,settings}`。

## 待平台验收窗口（本机 Android 门禁：编译/单测/lint/打包可跑，截图回归不可）

### (E) 已修：`LedgerUiLogic.kt` 是 92 个顶层函数的杂货筐

1,636 行、92 个顶层 `fun` 按「UI 相关」塞在一起。第 75 批按语义切成四块（同包顶层函数
不需要 import，调用方零改动）：`LedgerFormatting.kt`（403 行：Token/金额/百分比/无障碍文案）、
`LedgerQuotaLogic.kt`（352 行：额度严重度、供应商与窗口排序）、`LedgerChartCurves.kt`（209 行：
单调插值与 Catmull-Rom）、`LedgerUiLogic.kt`（711 行：布局适配、额度卡呈现、趋势与 scrub）。
见 ADR-ARCH-075。

**顺带纠正一条过时结论**：本任务池曾写「本机没有 Android 工具链」。实测（2026-11-28）：

| 门禁 | 结果 |
|---|---|
| `npm run android:check:offline`（离线 Kotlin 编译 + JVM 单测） | **通过**（main 166 + test 93 源文件、86 个测试类） |
| `node scripts/run-android-gradle.mjs :app:compileDebugKotlin` | **通过**（需 `ANDROID_HOME=%LOCALAPPDATA%\Android\Sdk`） |
| `... testDebugUnitTest` / `lintDebug` / `assembleDebug` | **通过** |
| `... :app:validateDebugScreenshotTest` | **失败 29 条**，且在未改动的 HEAD 上同样失败 → 环境差异（字体/渲染），不是回归 |

所以 Android 侧的**逻辑重构现在可验证**（编译 + 单测 + lint），只有像素级截图回归仍需
CI 或具备匹配渲染环境的机器。

### (F) 样式有三种并存写法

**证据**：自定义类名（`src/styles/*.css` 与 `index.css`）、Tailwind 原子类
（组件里 100+ 处 `className="… flex … gap- …"`）、以及 56 处内联 `style={{…}}`。

**判断**：这不是「多套技术方案并存」的缺陷——内联样式集中在 ECharts 容器尺寸与图片尺寸，
原子类集中在布局壳，其余是产品样式；三者职责其实不重叠。但它没有写成规则，
下一个人可以选择任意一种。

**方案**：先定一条可执行的约定（例如「内联样式只允许出现在 canvas/图片尺寸与动态计算值」），
再决定是否机器化。**暂不动**：这类约定改变的是全仓写法，需要产品与设计一致同意，
不适合由重构顺手决定。
