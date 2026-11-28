# 结构优化任务池

> 更新：2026-10 ｜ 只登记**与产品行为无关、但会持续抬高维护成本**的结构问题。
> 每项都写明证据、方案、风险与「为什么还没做」。做完即从本表删除，结论进 `decisions.md`。

优先级说明：**P1** = 已在制造真实耦合，下一批功能会踩到（本轮已清空）；**P2** = 明确重复或
错位，但当前没有新功能踩；**P3** = 规模问题，收益真实但需要专门窗口。

## 已完成（留档，避免重复论证）

| 问题 | 结论 | 记录 |
|---|---|---|
| 额度展示语义长在 `QuotaPanel.tsx` 里，导致两个组件互相 import | 抽到 `src/utils/quotaDisplay.ts` | ADR-ARCH-002 |
| 预算规则契约长在 `hooks/useBudget.ts` 里，纯函数模块反向依赖 hook | 抽到 `src/utils/contracts/budget.ts` | ADR-ARCH-002 |
| `DetailFilters` / `DayDrillCopy` / `UsageSub` 由组件与 hook 互相持有，构成环 | 收敛到 `src/types.ts` 与 `utils/usageNavigation.ts` | ADR-ARCH-003 |
| 生产页依赖 `src/prototypes/prototypeKit.tsx` | 迁到 `src/components/kit.tsx`，品牌图标进 `src/assets/brand/icons/` | ADR-ARCH-001 |
| 跨层反向依赖与依赖环没有机器防线 | `scripts/check-architecture.mjs` | ADR-ARCH-001 |
| `useStats.ts` 里的 4 个纯投影没有独立归属，纯模块反向依赖 hook | 迁到 `src/utils/statsProjections.ts` | ADR-ARCH-004 |
| React hook 有两个家（`utils/use*.ts` 与 `hooks/`） | 全部归位 `src/hooks/`，并新增 `react-in-utils` 判据 | ADR-ARCH-004 |
| `ThemeMode` 在顶栏与 `useTheme` 各写一份 | 收进 `src/types.ts` | ADR-ARCH-004 |
| `BrandIcon` 两份实现各 glob 同一批 SVG（并在目录搬迁时静默失灵） | 数据层收敛到 `brandIcons.ts`，外观各自保留 | ADR-ARCH-005 |
| `isRecord` / 本地日历日 / 错误文本 / 耗时格式化 各有 3-9 份实现 | 归一到 `typeGuards` / `localDate` / `errorText` / `format` | ADR-ARCH-006 |
| 两个 hook 各写一套本机存储订阅样板 | `src/utils/localStore.ts` 的 `createLocalStore` | ADR-ARCH-006 |
| Rust：FNV-1a 4 份、快照判据 3 份、通知标签 3 份、`Retry-After` 2 份 | `stable_hash` / `cloud_snapshot` / `redact::notification_label` / `quota::retry_after_seconds` | ADR-ARCH-007 |
| Rust：按 home 推导的扫描函数隐藏读取环境变量，测试在装了 Cindy 的机器上必红 | 环境目录改为调用方显式传入 | ADR-ARCH-008 |
| 9 个在生产与测试里都没有第二处引用的导出（浅别名、空壳接口、死测试钩子） | 删除，判据见决策记录 | ADR-ARCH-009 |
| `QuotaSection.tsx` 2,116 行：九个组件与十余个纯函数混住 | 纯视图模型迁 `src/utils/quotaSourceView.ts`，文件降到 1,711 行 | ADR-ARCH-010 |
| 同一文件里剩九个组件，改一张卡要在两千行里穿行 | 来源状态卡/余额卡/实验套餐卡各自成文件，页面主体降到 1,196 行 | ADR-ARCH-011 |
| 预测 Token 三元组格式化在 utils 与 TrendPanel 各一份 | 统一到 `formatTokenTriple`，组件只留图上那条 ≈ 规则 | ADR-ARCH-012 |
| `AppSettings` 的 Rust/TS 字段只有挂件部分有契约测试 | 新增双向字段一致性测试 + 失效即报的豁免表 | ADR-ARCH-012 |
| 趋势面板的纯展示语义长在组件里，utils 测试要 import 组件 | 迁到 `src/utils/trendPresentation.ts` | ADR-ARCH-018 |
| 两条门禁脚本各写一份受跟踪文件快照，指纹格式还不同 | 收敛到 `scripts/tracked-files.mjs` + 自己的判据测试 | ADR-ARCH-016 同批次记录 |
| `describeMetricChange` 住在 KPI 卡组件里，挂件纯模型要 import 它 | 迁到 `src/utils/metricChange.ts` | ADR-ARCH-019 |
| `formatCacheNetSavedUsd` 独占 8 行模块（浅模块） | 并进 `utils/cacheDisplay.ts`，删除原文件 | ADR-ARCH-019 |
| 年热力图的窗口判据住在图表组件里，`HeatmapSection` 跨组件 import | 迁到 `src/utils/heatmapWindow.ts` | ADR-ARCH-020 |
| 严格 RFC 3339 解析三份（校验强度还不同） | 共用 `src/utils/rfc3339.ts` | ADR-ARCH-021 |
| 行为页与项目面板各写一份近似费用写法 | 共用 `utils/format.ts::formatApproxCost` | ADR-ARCH-021 |
| 预算读数文案住在设置页表单组件里，被概览与周报跨组件 import | 迁到 `src/utils/budgetDisplay.ts` | ADR-ARCH-022 |
| 弹层定位算法两份（帮助气泡与顶栏弹层，算法相同、对齐不同） | 共用 `placeAnchoredPopover`，对齐作为参数 | ADR-ARCH-023 |
| 升版脚本的 14 条测试没接进任何门禁，其中一条依赖 npm 启动速度而超时 | 拆成「入口带显式标记」+「脚本自检」两条断言，接入 run-checks 与 CI | ADR-ARCH-024 |
| 两份导出各自内联报告文档头（CSP 有两份） | 收进 `src/utils/reportHtml.ts`，加源码防回归守卫 | ADR-ARCH-025 |
| 公历日算术两份（含「自然周从周一开始」这条产品规则） | 收进 `src/utils/civilDate.ts`，补齐加减天判据 | ADR-ARCH-026 |
| 三个对话框各抄一份可聚焦元素选择器字面量 | 统一为 `focusablesWithin`；六处模态框的交互策略经评估**不合并** | ADR-ARCH-027 |
| 概览栅栏旧 CSS 全死（23 段）且 4 条契约测试在守死代码 | 删除死规则，守卫改断生效的 `dashboardLayout.css` | ADR-ARCH-028 |
| 组件侧样式表 11 条真死规则（其余 40 余个「未引用」是动态拼接） | 逐条核对后删除，含 .tl-spin 关键帧 | ADR-ARCH-029 |
| quota 侧限流退避与金额解析各写两份 | 提到 `quota/mod.rs` 与 `balance/mod.rs` 共用 | ADR-ARCH-030 |
| Claude 额度信封五个构造器各抄一遍契约骨架字段 | 收进 `claude_envelope(...)` 构造器 | ADR-ARCH-031 |
| `quota/balance` 两条测试模块的四个夹具逐字重复 | 收进 `balance/test_support.rs`（`#[cfg(test)]`） | ADR-ARCH-032 |
| 测试定位用 `slice(indexOf(a), indexOf(b))`（锚点缺失静默放大成整文件） | 全部换成 `between`/`tailFrom`/`section`，并立为门禁判据 | ADR-ARCH-033 |
| 三处跨进程 SQLite 状态锁各写一份 60 行加锁流程 | 归 `cross_process_lock.rs`，差异用 spec 表达 | ADR-ARCH-034 |
| 三套告警各写一份「一小时窗口」常量与两行 `retain` | 窗口与 `retain` 归 `alert_throttle.rs`，策略差异留在各模块 | ADR-ARCH-035 |
| 扫描器十个测试模块各写一份 `temp_root()`（三种写法，两份是撞名后的加固版） | 归 `scanner/test_support.rs`，统一到加固版 | ADR-ARCH-036 |
| 三套告警状态文件的 load/save 逐字重复 | 归 `private_state.rs`（读不出来用默认值、写不进去记警告） | ADR-ARCH-036b |
| clippy 只查 lib target；仓库无工具链声明导致本机 1.94 与 CI 1.96 结论不同 | 门禁切 `--all-targets`、修 8 处既有告警、加 `rust-toolchain.toml` 钉版本 | ADR-ARCH-037 |
| `quota/mod.rs` 7.5k 行里混着「怎么找到 codex 可执行文件」 | 切出 `quota/codex_launch.rs`（353 行），接口按调用方给 | ADR-ARCH-038 |
| 同文件里还混着「怎么问 codex 要额度」的 598 行进程管理 | 切出 `quota/codex_app_server.rs`（637 行） | ADR-ARCH-039 |
| 私有 app data 文件原语住在 `quota/mod.rs`（归属错位，50+ 调用点） | 搬 `crate::private_app_data`，暂留转发导出待 commands 拆分后删除 | ADR-ARCH-040 |
| 同文件里 2,122 行是 Claude 三条额度来源 | 切出 `quota/claude.rs`（2,208 行），Tauri 命令与长路径前缀留在 mod.rs | ADR-ARCH-041 |
| 同文件里 765 行是 Codex 本地会话扫描（安全边界集中处） | 切出 `quota/codex_sessions.rs`（820 行），`*_for_test` 留在协调器 | ADR-ARCH-042 |
| 同文件里 174 行是 last-good 快照读写与校验 | 切出 `quota/persisted_envelope.rs`（207 行） | ADR-ARCH-043 |
| 同文件里 365 行是「观测 → 信封」的归一化与空信封 | 切出 `quota/envelopes.rs`（393 行）；mod.rs 拆分到此收敛 | ADR-ARCH-044 |
| 拆分后 3 条按路径读取 Rust 源码的前端契约测试失效 | 改读新模块（一条拼接两份源码） | ADR-ARCH-046 |
| `scanner/tests.rs` 3,898 行塞着九个工具的用例 | 切成 `scanner/tests/` 九个分片，层级不变故 `super::super::` 无需改动 | ADR-ARCH-047 |
| 65 个环境变量只散落在调用点里，无人能一次说清 | `docs/architecture/environment.md` 成为权威清单，第 7 条判据双向核对 | ADR-ARCH-048 |
| `quota_sync.rs` 6,947 行里 3,300 行是内联测试 | 拆成 `quota_sync/{mod,tests}.rs`，`include_str!` 相对路径同步调整 | ADR-ARCH-050 |
| `quota/mod.rs` 2,946 行里 1,953 行是内联测试（比协调器还长） | 测试迁 `quota/tests/`，协调器只剩 969 行 | ADR-ARCH-051 |
| `db.rs` 3,510 行里 1,998 行是内联测试（57%） | 测试迁 `db/tests/`，db.rs 只剩 1,507 行；子进程过滤名与源码扫描白名单同步修正 | ADR-ARCH-052 |
| `wallpaper.rs` 6,496 行里 563 行是与业务无关的绘制原语 | 先切 `wallpaper/canvas.rs`；父文件改目录形态以配合 example 的 `#[path]` 复用 | ADR-ARCH-053 |
| 同文件里 269 行是「工具身份 → 颜色/显示名」（与 `src/types.ts` 同一契约的第二实现） | 切出 `wallpaper/tool_chart.rs` | ADR-ARCH-054 |
| 同文件里 430 行是「读什么 + 怎么念」（哨兵值、昨日同期、变化胶囊） | 切出 `wallpaper/stats.rs`；跨文件后私有项可见性需重划 | ADR-ARCH-055 |
| 同文件里 315 行是刻度与曲线数学（单调插值防假峰） | 切出 `wallpaper/curve.rs` | ADR-ARCH-056 |
| 同文件里 800 行桌面面板 + 2,100 行内联测试 | 面板 → `panels.rs`、测试 → `tests/`；`mod.rs` 只剩 821 行入口 | ADR-ARCH-057 |
| `quota_sync/mod.rs` 401 行是本机状态（清除待办、停止标记、两把跨进程锁） | 切出 `quota_sync/local_state.rs` | ADR-ARCH-058 |
| 同文件里 191 行是 RPC 机制（会话围栏、有界读、错误分类） | 切出 `quota_sync/rpc.rs`；可见性要分「函数/方法/字段」三层一次改完 | ADR-ARCH-059 |
| 同文件开头 216 行是与云端交换的数据形状（契约落点） | 切出 `quota_sync/model.rs`，便于对照契约文档阅读 | ADR-ARCH-060 |
| `gateway/mod.rs` 1,359 行内联测试 + 133 行界面契约类型 | 测试 → `gateway/tests.rs`、类型 → `gateway/model.rs`；命令留在模块根（宏约束） | ADR-ARCH-061 |
| 59 个持久化文件只散落在各模块的 `const *_FILE` 里 | `docs/architecture/state-files.md` 成为权威清单，第 8 条判据双向核对 | ADR-ARCH-062 |
| 62 批改动只有分批验证、没有一次全量 | 完整跑 `npm run check`：全绿，并列出三条「未覆盖」（Supabase/Android/macOS） | ADR-ARCH-063 |
| 62 个开发脚本没有索引，不知道谁在跑、能不能删 | `docs/architecture/scripts.md` 成为权威索引，第 9 条判据双向核对 | ADR-ARCH-064 |
| `usage_dimensions_publish.rs` 里隐私规则与发布循环混在一起 | 载荷构造（白名单/打码/聚合）切出 `payload.rs`，217 行一屏可审计 | ADR-ARCH-065 |
| 中文提交主题与跨端版本两条判据没有测试（改坏无信号） | 补 15 条判据测试；`check-version` 拆成库 + CLI；两条接进全量门禁与 CI | ADR-ARCH-066 |
| 发布产物洁净判据没有测试，且「本机用户路径」规则只匹配双反斜杠（单反斜杠整类漏扫） | 拆成库 + CLI，补 11 条测试；规则改为允许 1–2 个反斜杠 | ADR-ARCH-067 |
| Android 小组件预览契约判据没有测试（比例不符只在真机可见） | 拆成库 + CLI，补 9 条测试（含现场构造 PNG 校验比例） | ADR-ARCH-068 |
| 发布前置判据（阻断性）没有测试，且 import 即执行 | 拆成可注入 env/git 的库，补 12 条测试；两处异常路径改为失败项 | ADR-ARCH-069 |
| 「判据必须有测试」只是文档约定，没有机器守 | 第 10 条判据 `judge-untested`：缺测试必须在索引里逐条登记原因（当前 2 条例外） | ADR-ARCH-070 |
| `scanner/other_tools.rs` 1,838 行是八个工具的堆放场 | 按工具拆成 `other_tools/` 八个文件，`mod.rs` 只做声明与再导出 | ADR-ARCH-071 |

## 待确认（需要产品/设计决策，不阻塞其它工作）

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

## 待确认

| 项 | 现状 | 判定依据 |
|---|---|---|
| （空） | ADR-ARCH-051/052 之后，测试占比过半的 Rust 文件已清零 | — |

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

## 验收状态（2026-11-28，第 63 批实测）

分支 `cindy-a1/arch-entropy` 首次在本机跑通**全量门禁** `npm run check`，输出末行：
`All checks passed; tracked files are unchanged.`

| 门禁 | 结果 |
|---|---|
| 版本一致性与升版判据 | 通过 |
| 路径长度（含判据自测） | 通过 |
| 架构分层（8 条判据 + 19 条自测） | 通过 |
| tracked 文件快照助手 | 通过 |
| 运行健康探测 / Android 挂件预览资源 | 通过 |
| 品牌资产与生成器 | 通过 |
| TypeScript / ESLint | 通过 |
| 前端契约测试（含 TZ=Asia/Kathmandu） | 335 通过 |
| 前端单测（含 TZ=Pacific/Kiritimati） | 2241 通过 |
| 生产构建 / 图表包体预算 | 通过 |
| 原生窗口探针契约 / SQL 容器选择 | 通过 |
| **Supabase SQL 回归** | **SKIP**：本机未检测到本地 supabase 容器 |
| Rust clippy（`--all-targets`）/ fmt | 通过 |
| Rust 测试（含 TZ=Asia/Kathmandu） | 1724 + 5 + 240 通过 |
| 空白与已跟踪文件未变化校验 | 通过 |

**未覆盖（需外部条件）**：

| 项 | 原因 | 下一步 |
|---|---|---|
| Supabase SQL 回归（4 个 regression 文件） | 本机没有带本地栈的 Docker | 在有 Docker 的机器上 `docker ps` 检出 `supabase_db_*` 后重跑 `npm run check` |
| Android 门禁（单测/lint/截图/assemble） | 本机未设 `ANDROID_HOME` | 标记「待平台验收」，在具备 Android SDK 的机器上跑 `npm run android:verify` |
| macOS 窗口与锁屏行为 | 非 macOS 主机 | 同上 |

**合入前仍需**：① 等 `codex-wv/webdav-cloud-usage` 与 `gemini-c4/settings-gateway-align` 合入
`main`；② 把 `main` 合回本分支；③ 重跑 `npm run check`（本条即验证清单）；④ 再动
`commands/mod.rs`（17,761 行）。

## 工具链遗留

| 项 | 现状 | 下一步 |
|---|---|---|
| 按路径复用生产文件 | `tests/quota_parser.rs` 用 `#[path]` 编译 `settings.rs`、`quota/mod.rs` 等；新模块必须同步登记 | 属于既有设计，不做重构；改这些文件时记得双份清单 |

### 已删除：`scripts/render-share-fixtures.mjs`（194 行）

**为什么删**：`package.json`、CI 工作流、其它脚本与文档里都没有引用它；脚本第一件事是
`require.resolve('@napi-rs/canvas')`，而 `@napi-rs/canvas` **不在依赖里**（`package-lock.json`
只有传递依赖 `@napi-rs/wasm-runtime`），也就是说它在这份仓库里根本跑不起来。它默认把产物写到
`artifacts/T10.223-share-templates`——一个带任务编号的私有路径。留着它只会让下一个人以为
「海报模板有离线渲染工具」而实际一跑就崩。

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

## P3 · 规模问题


### (1) `src-tauri/src/commands/mod.rs` 单文件巨型模块

**证据**：17,761 行；49 个 `#[tauri::command]`；29 个内联 `#[cfg(test)] mod`。
同目录已经有按域拆出的模块（`anomaly_rows.rs`、`magpie_import.rs`、`price_feed.rs`……），
说明拆分模式是既定的，只是主体没跟上。

**方案**：按域继续外移为 `commands/<domain>.rs`（额度、扫描、统计、明细、设置、云同步、
备份），`mod.rs` 只保留 `pub use` 与 `invoke_handler` 注册表；内联测试随模块一起迁出。

**风险**：中-高。改动面大，必须 `cargo test` 全绿；命令名与签名不得变化（IPC 契约）。

**为什么还没做**：需要 Rust 工具链窗口（本机需显式 `cargo +1.96.0`），且与前端批次并行
更容易出事故。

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

## 并行协调（本仓库同时在跑的分支）

2026-10 实测：`codex-wv/webdav-cloud-usage` 与 `gemini-c4/settings-gateway-align` 两个
在途分支都改了 `src-tauri/src/commands/mod.rs`、`commands/gateway_cloud.rs`、
`commands/peer_shared.rs`、`commands/magpie_import.rs`、`src/i18n/{zh,en}.ts` 与
`components/settings/PeerSharedUsageCard.tsx`。

因此：

- **`commands/mod.rs` 的拆分必须等这两个分支合入**，否则冲突面覆盖整个文件。
- 本轮的 Rust 归一对 `gateway_cloud.rs`、`peer_shared.rs`、`magpie_import.rs` 只改了
  FNV 调用点（各 1-2 行），冲突应当可以在合并时手工消解；不要在这三个文件里继续加改动。
- 结构调整优先选无人占用的路径：`src/utils/**`、`src/hooks/**`、`src/components/**`
  （除 `PeerSharedUsageCard.tsx`）、`src-tauri/src/{scanner,quota,gateway,db,settings}`。

## 待平台验收窗口（本机无 Android 工具链，只记录不实施）

### (E) `LedgerUiLogic.kt` 是 92 个顶层函数的杂货筐

**证据**：`apps/android/app/src/main/java/com/jeidorf/tokenledger/mobile/LedgerUiLogic.kt`
1,636 行、92 个顶层 `fun`：金额/百分比/Token 格式化、无障碍描述、粒度与类别标签、
视图状态推导，全部按「UI 相关」塞在同一个名字不说明归属的文件里。任何新的格式化需求都
往这里加，文件只增不减。

**方案**（按语义切开，与桌面端 `utils/format.ts` + `utils/*` 的划分对齐）：

| 目标 | 内容 |
|---|---|
| `ui/format/MoneyFormat.kt` | `formatCurrencyAmount`、`formatSignedCurrencyAmount`、`formatCompactMonetaryAmount`、`formatCostForDisplay`、`isKnownCost`、`trimTrailingZeros`、`toFixedHalfUp` |
| `ui/format/TokenFormat.kt` | `formatTokenMagnitude`、`roundTokenUnit`、`v2FormatTokens`、`formatInteger`、`formatSignedTokens`、`formatChangePercent` 系列 |
| `ui/copy/`（已存在 `ui/foundation`） | 无障碍描述、标题折行上限、空态与错误文案 |
| domain（`Models.kt` 邻近） | `displayedTokenCount`、`recentDailyActivityRows`、视图状态推导 |

**为什么没做**：本机**没有 Android 工具链**（`ANDROID_HOME` 未设置），
`node scripts/run-android-gradle.mjs testDebugUnitTest` 与
`validateDebugScreenshotTest` 都跑不了；而这是主路径渲染逻辑，改完必须由截图回归验收。
另外 `gemini-c4/settings-gateway-align` 正在改 Android UI（导航与路由），同目录改动会冲突。
**接手机器条件**：具备 Android SDK 与模拟器，且上述分支已合入。

### (F) 样式有三种并存写法

**证据**：自定义类名（`src/styles/*.css` 与 `index.css`）、Tailwind 原子类
（组件里 100+ 处 `className="… flex … gap- …"`）、以及 56 处内联 `style={{…}}`。

**判断**：这不是「多套技术方案并存」的缺陷——内联样式集中在 ECharts 容器尺寸与图片尺寸，
原子类集中在布局壳，其余是产品样式；三者职责其实不重叠。但它没有写成规则，
下一个人可以选择任意一种。

**方案**：先定一条可执行的约定（例如「内联样式只允许出现在 canvas/图片尺寸与动态计算值」），
再决定是否机器化。**暂不动**：这类约定改变的是全仓写法，需要产品与设计一致同意，
不适合由重构顺手决定。
