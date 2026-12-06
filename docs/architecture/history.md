# 结构治理历史（已完成项）

本文件只回答「做过什么、为什么这么做」。**还没做或需要拍板的事项在 [`backlog.md`](backlog.md)**；
每条结论的完整论证在 [`decisions.md`](decisions.md) 的对应 ADR。

按批次先后排列，便于回溯「某一类退化是什么时候被清掉的」。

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
| 网关三处 `lock` 与两处 `recover_pending` 逐字重复 | `gateway::lock` 与 `transaction::recover_pending` 各归一处 | ADR-ARCH-073 |
| 三套告警的测试替身逐字重复；文档缺「当前状态」总览 | `quota::alerts::test_support` 提供 `RecordingNotifier`/`FailingNotifier`；README 补当前状态与五条不变量 | ADR-ARCH-074 |
| `LedgerUiLogic.kt` 1,636 行、92 个顶层函数混住六类关注点 | 切成 `Ledger{Formatting,QuotaLogic,ChartCurves,UiLogic}.kt`；顺带纠正「本机无 Android 工具链」的过时结论 | ADR-ARCH-075 |
| Android：40 参数转发层重复实现整个屏幕入口；三份密钥创建（其中一份未加锁） | 删转发层让调用方直接引用实现；`KeystoreAesGcm.getOrCreate(alias)` 统一并补锁 | ADR-ARCH-076 |
| `LedgerUiLogic.kt` 仍混着额度卡文案、趋势/scrub、图表几何 | 再切成 `Ledger{QuotaCardLogic,TrendLogic,ChartGeometry}.kt`；测试去掉反射与按文件豁免 | ADR-ARCH-077 |
| 环境屏组件文件 1,278 行混着 token/额度/对比表/水印 | 额度 7 个组件 → `V2AmbientQuotaComponents.kt`（678 行）；顺带修正按函数名抓块的脚本坑 | ADR-ARCH-078 |
| 缓存与 IPC 各写一份 `summaryToJson`/`historyToJson`（加字段会静默丢） | 缓存改为复用 `StatsJson`；缓存独有的 tool/model/trend/meta 编码器保留 | ADR-ARCH-079 |
| 网关内容采样 2,065 行混着 SSE 累积、正文捕获与脱敏原语（两模块互引） | 拆成 `content_{capture,stream,sanitize}.rs` 单向依赖 | ADR-ARCH-080 |
| `SharePosterRenderer.kt` 948 行混着画布原语、文案与版面几何 | 拆出三个同包文件；绘图原语与版式主体因共享 `Paint` 状态留在原处 | ADR-ARCH-081 |
| 首次并行子代理：两条代码改动 + 两份审计 | 结果入库；沉淀「文件域互斥、跨域门禁由主控跑、架构判据必须人工复核」三条规则 | ADR-ARCH-082 |
| 自定义范围校验 UI 与契约层各一套且已不一致（一样范围两边结论不同） | 契约层 `validateCustomRange` 返回错误码，UI 只做映射；「今天」用既有 `localDateKey` | ADR-ARCH-083 |
| 时间戳本地化 6 份、60 秒 tick 4 份 | `formatLocalDateTime` 六条预设 + `useNowTick`；用前后全量 diff 与 oracle 用例证明输出逐字相同 | ADR-ARCH-084 |
| 三处「存在即通过」的断言（任意破折号、truthy、not.toThrow） | 改为定位字段的断言，并用「改坏实现→看红→恢复」证明有效 | ADR-ARCH-085 |
| 并行子代理第二轮：跨 worker 临时文件干扰、契约测试钉死签名 | 沉淀「临时文件自清」「断言行为而非签名」两条规则；安卓方案落盘 | ADR-ARCH-086 |
| 自定义范围判等三份（`sameCustomRange` / `sameBounds`），null 语义写法不同 | 收进契约层 `sameCustomRange`，三处只 import | ADR-ARCH-087 |
| 挂件 `TokenLedgerWidget.kt` 906 行混着模式卡/行/图形/原语 | 拆四个同包文件（230 + 363 + 224 + 163 + 160）；Glance 入口与色板派生留原处 | ADR-ARCH-088 |
| `QuotaSnapshots.kt` 1,033 行混着契约/标签/展示裁决 | 拆三个同包文件（578 + 210 + 206 + 118）；`QuotaSnapshotJson` 防线不动 | ADR-ARCH-089 |
| `Models.kt` 1,195 行混着契约与 JSON 编解码器 | 契约 424 行独立成 `StatsContracts.kt`；JSON 基元因同包同名私有扩展冲突留下（§1b） | ADR-ARCH-090 |
| `usage_dimensions_publish/mod.rs` 2,501 行里 1,102 行是内联测试 | 测试外迁 `tests.rs`，mod.rs → 1,399 行 | ADR-ARCH-091 |
| 前端失败上报三种可见性（toast / console / 静默吞掉） | `utils/reportError.ts` 统一错误文本与开发诊断；两处会误导状态的静默 catch 改为记录 | ADR-ARCH-092 |
| `settings.rs` 1,909 行（测试 932）、`gateway/routing.rs` 1,943 行（测试 749）测试内联 | 测试外迁同级文件 + `#[path]`，两文件降到 979 / 1,196 | ADR-ARCH-093 |
| `quota_sync/mod.rs` 2,825 行混着五件事 | 先切 `projection.rs`(409) 与 `persistence.rs`(225)，mod.rs → 2,246 | ADR-ARCH-094 |
| 「可见才轮询」手写多份，形状其实只有 3 处相同 | `hooks/useVisiblePoll` 收掉 3 处；16 处差异逐条写清为何不合 | ADR-ARCH-095 |
| 实体占比的四个可比性判定与跨页文案函数住在组件里 | 判定移 `utils/entityComparability.ts`、时区日切移 `utils/civilDate.ts`、文案移 `utils/heldRangeNotice.ts`；补 10 条单元测试 | ADR-ARCH-096 |
| `widget_window.rs` 1,810 行（测试 527） | 测试外迁 `widget_window_tests.rs` + `#[path]`，生产 1,285 行 | ADR-ARCH-097 |
| `quota/claude.rs` 2,208 行混着「找不到 CLI」与「解析不对」两类问题 | 切出 `claude_cli.rs`(535)，`claude.rs` 1,670 并用再导出保持门牌；契约测试改扫 `quota/` 目录 | ADR-ARCH-098 |
| `QuotaSection.tsx` 1,188 行 / 21 state / 9 effect 管四摊资源 | 按资源拆五个 hook（194/179/100/37/33），组件 896 行；三处「不拆」写明理由 | ADR-ARCH-099 |
| `quota/custom.rs` 1,822 行混着端点管理与响应解析 | 按「面对谁」切出 `custom_response.rs`(402)；互相引用经判断保留并写明理由；补记「扫集合后锚点必须全局唯一」 | ADR-ARCH-100 |
| `local_backup/mod.rs` 1,701 行混着备份包格式与预览/应用 | 切出 `bundle.rs`(355)，跨版本兼容的三条约束集中一屏 | ADR-ARCH-101 |
| `gateway/agent_config.rs` 1,767 行混着四种配置格式的读写与受管键策略 | 切出 `agent_config/format.rs`(317)；补记「`#[path]` 复用的父文件子模块必须显式带 `#[path]`」 | ADR-ARCH-102 |
| `routing_publish.rs` 1,488 行混着快照构建与发布循环 | 切出 `routing_publish/snapshot.rs`(391)；把二十余次切分的踩坑收成「切前/切后检查清单」 | ADR-ARCH-103 |
| `ci.yml` 的裸多行 `run:` 让 8 条门禁变成参数、从未执行 | 拆成 8 个独立步骤 + 新判据 `check-workflow-runs.mjs`（7 条测试） | ADR-ARCH-104 |
| `useHealthReport` 的 ref 守卫在 StrictMode 下不复位，开发模式永远无数据 | 挂载时复位 + `StrictMode` 包裹的回归用例（已做敏感性验证） | ADR-ARCH-105 |
| 公开文档残留工位分支名与私有产物路径 | 换成中性描述并指向内部材料文档；人工复核项（模式扫描误报过高） | ADR-ARCH-104 关联 |
| 两条在途分支（实为一条链）整合 | PR #217 合入 main：修 5 类 WIP 缺陷、解 1 处语义冲突、补日切小时与网关运行时 UI、导航常驻；再合回本分支解 6 处冲突 | ADR-ARCH-106 |
| `commands/mod.rs` 17,832 行：账本导出与库体检 | 切出 `ledger_export.rs`(1,014)；CSV/JSON 同源取值写成文件头不变式 | ADR-ARCH-107 |
| 同上：本机库维护四函数 | 切出 `maintenance.rs`(110)；附「先失效快照再拿写者租约」的共同前提 | ADR-ARCH-107 |
| 同上：价格编辑与持久化 | 切出 `prices.rs`(252)；「只落用户覆盖项 / 原子替换 / 改价必重算」写成文件头 | ADR-ARCH-107 |
| 同上：云端 HTTP 公共管道 | 切出 `cloud_http.rs`(159)；契约测试第 8 次改为扫 `commands/` 目录 | ADR-ARCH-107 |
| 同上：云会话与云配置的存储层 | 切出 `cloud_session_store.rs`(768)；协调器留在原处，只搬「东西放哪、怎么读回来」 | ADR-ARCH-107 |
| 同上：统计域 | 切出 `stats_model.rs`(655) 与 `stats_rows.rs`(643)；口径三条与时间解析约定写进文件头 | ADR-ARCH-107 |
| 同上：8 个内联测试模块（4,227 行） | 外迁 `commands/tests/` + `#[path]`；踩了「花括号计数」与 `include_str!` 两个坑 | ADR-ARCH-107 |
| `commands/mod.rs` 剩余 10k 行的并发面不可见 | 产出 `concurrency-invariants.md`（锁/世代/获取顺序/切分验收清单），并据此判定文件级拆分已到上限 | ADR-ARCH-114 |
| `App.tsx` 是唯一没接 i18n 的顶层组件（14 处硬编码中文） | 新增 `app.*` 命名空间并全部接上；连带修正切片式测试注入表与一条钉死文案的结构契约 | ADR-ARCH-115 |
| 本地化靠白名单，`App.tsx` 这类顶层文件漏了 14 处 | 立「硬编码文案棘轮」判据：1,656 条存量入基线，只拦新增；6 条判据测试 | ADR-ARCH-116 |
| 棘轮上线后第一批增量迁移 | 7 个「只差一条」的文件清零，基线 1,656/72 → 1,649/65 | ADR-ARCH-116 |
| `ShareCardModal.tsx` 40 处中文字面量 | 全部接入 i18n（`shareCard.*` 35 条键），基线 1,649/65 → 1,609/64；5 条结构契约改为断言键 | ADR-ARCH-116 |
| 第二批棘轮迁移：组件默认值、工具栏 aria、价格来源、Token 构成图例 | 6 个文件清零，基线 1,609/64 → 1,586/58；`reportTheme` 的模板名刻意保留（设计命名，非文案） | ADR-ARCH-116 |
| 设置搜索索引 6 条标签已过期（界面改名、索引没改） | 换成当前标签 + 防漂移判据（每条 items 必须在本文件之外原样出现）；基线 1,586→1,582 | ADR-ARCH-116 / backlog 1c |
| `ScanStartupSection.tsx` 36 处中文字面量 | 整节接入 i18n（`scanStartup.*` 31 条键），基线 1,582/58 → 1,546/57；三条判据去掉引号风格耦合 | ADR-ARCH-116 |
| `WidgetSection.tsx` 32 处中文字面量 | 整节接入 i18n（`widgetSection.*` 30 条键），基线 1,546/57 → 1,514/56；4 条结构契约改为断言键 | ADR-ARCH-116 |
| `PricingSection.tsx` 48 处中文字面量 | 整节接入 i18n（`pricing.*` 39 条键），基线 1,514/56 → 1,466/55；3 组结构契约改为断言键 | ADR-ARCH-116 |
| 设置侧栏 7 个目的地的名称与说明是手写中文 | 改为 `labelKey`/`descriptionKey`，渲染与搜索都走 `t()`；基线 1,466→1,448 | ADR-ARCH-116 / backlog 1c |
| `hooks/useSettings.ts` 63 处中文字面量 | 全部接入 i18n（`settingsHook.*` 55 条键），基线 1,448→1,386；保留一处匹配 Rust 错误原文的「中文作为数据」 | ADR-ARCH-116 |
| `DataHelpSection.tsx` 76 处中文字面量 | 整节接入 i18n（`dataHelp.*` 56 条键，长说明按 `<code>` 前后拆两条），基线 1,386/55 → 1,310/54；6 组契约改为断言键 | ADR-ARCH-116 |
| 设置搜索索引手抄了 148 条界面标签（其中 6 条已过期） | 名称/说明改消息键、设置项改 `itemKeys`（49 条）；余 81 条全是检索用数据；基线 1,310→1,261 | ADR-ARCH-116 / backlog 1c |
| `DashboardTab.tsx` 的同步前置与恢复文案 | 纯函数与顶层常量接完 i18n（`dashboard.*` 20 条键），基线 1,261→1,240，该文件 103→82 | ADR-ARCH-116 |
| `DashboardTab.tsx` 剩余 82 处（JSX 与动作文案） | 整节接入 i18n（`dashboard.*` 67 条键），基线 1,240→1,158，该文件清零；7 条契约改为断言键 | ADR-ARCH-116 |
| `widgetConfig.ts` 31 处文案；且棘轮基线被写坏时静默放行 | 文案接入 i18n（getter 形式）；新增 `validateBaseline()` 校验基线形状（7 条测试） | ADR-ARCH-116 |
| `ModelsDevImportDialog` 45 处、`DashboardDisplayPreferencesDialog` 29 处中文 | 分别接入 `modelsDev.*`(40) 与 `displayPref.*`(24)；后者把「用中文当枚举值」的 `kind` 改成 `card/source`；基线 1,127→1,054 | ADR-ARCH-116 |
| 开发 mock 只排除了 `devMockTauri`，另三处同类未排除（27 条） | 统一按 `src/devMock*.ts` 与 `src/**/devMock.ts` 排除，基线 1,054/51 → 1,027/48 | ADR-ARCH-116 |
| `utils/dashboardLayout.ts` 19 处中文（宽度/卡片名/预设名） | 接入 i18n（`layout.*`），基线 1,027/48 → 1,008/47 | ADR-ARCH-116 |
| 54 个函数/常量被 `export` 但无任何外部 import（34 个文件） | 去掉多余的 `export`；判断依据是含 `tests/` 与 `e2e/` 的全量扫描 | ADR-ARCH-135 |
| 又 54 个导出无人 import（上一批只覆盖了「本文件内引用 ≤2 次」的一半） | 收干净后立零容忍判据 `check-unused-exports.mjs`（5 条测试）并接入门禁 | ADR-ARCH-135/136 |
| `check-sensitive-terms.mjs` 的 `--tree` 模式从未被任何门禁调用（全树 65 文件 / 535 处） | 新增 `--tree-ratchet` 棘轮并接入 `npm run check`；存量清理待拍板 | ADR-ARCH-142 |
| CI 缺三条棘轮与四条判据测试，只在本地 `npm run check` 里跑 | 全部搬进 PR 主路径；新增第 11 条判据「判据测试必须接入 CI」（2 条测试） | ADR-ARCH-143 |
| `check:workflows` 只在 CI 注释里被提到、`check:android:widget-previews` 只有测试在跑 | 判据扩到 `check:*` 并剥掉 YAML 注释再匹配；两条步骤真的补进 CI | ADR-ARCH-144 |
| 模块级表直接调 `t()` 会把语言冻在加载时（26 处命中、真实 1 处） | 文案门禁新增第二条规则（不往函数体里走）；`PricingSection` 拆成顺序常量 + `localized` 表 | ADR-ARCH-145 |
| `useDayDrill` 把范围名与页面名各抄一份，且「全部/总计」两处措辞不一致 | 改为复用 `dashboard.range.*`、`usage.sub.*`、`shell.nav.*`；测试断言跟到权威措辞 | ADR-ARCH-146 |
| 范围名有四套词表，且「总计/全部」两种中文并存 | 收成 `range.*`，删 15 条重复键 × 2 表（键数 3641 → 3626） | ADR-ARCH-147 |
| 「有效 Token = 输入 + 输出」有六份实现、9 处内联，漂移不会让测试变红 | 收成 `effectiveTokenTotal` + 两个形状适配器；新增 `check-effective-tokens.mjs`（5 条测试）并入 CI | ADR-ARCH-148 |
| 网关页保留了 `errorText` 的第二份实现（不 trim、空串也算文本） | 新增 `userFacingErrorText`，13 文件 31 处迁移；公开面判据补「utils 导出名不得在别处再导出」 | ADR-ARCH-149 |
| 小组件用中文字面量当状态值（`error === '扫描失败'`），`PERIOD_LABELS` 声称与看板同一组说法实则各写一份 | 换成 `CardFailure` 类型；共用 `metrics.vs.*` 键 | ADR-ARCH-150 |
| `LedgerCard` 26 处硬编码；两张小组件卡片的指标名各写一份 | 接入 `widgetCard.*`；`预估费用`/`有效 Token` 归到共用的 `widget.*` | ADR-ARCH-147 的延伸 |
| `localeForLang` 存在但被内联重写 5 次，另 5 处写死 `zh-CN` 不看语言 | 全部改用 `localeForLang`；文案门禁补第三条「不得内联 locale 三元组」（11 条测试） | ADR-ARCH-154 |
| `memo` 组件调用 `t()` 却没订阅语言，切语言后不更新 | 新增判据「memo + t() 必须有语言订阅」（29 条测试，零容忍） | ADR-ARCH-157 |
| 差点删掉历史月桶 `5M`/`5月` 兼容分支（契约要求读者保留） | 回退，并在两处补契约出处注释 | ADR-ARCH-158 |
| 两条契约测试直接在源码里找中文确认框标题 | `useQuota` 接入 `quotaSync.*`；测试改为「断言键 + 断言词表措辞」两层 | ADR-ARCH-159 |
| 会话闸门「新租约」的 `Blocked` 字面量写了三份 | 收成 `blocked_gate_state(epoch, nonce, now)`；读侧校验刻意不合并 | ADR-ARCH-164 |
| 两个分布函数逐字相同；明细列清单在两处 SQL 里重复 | 合成 `local_distribution`；列清单收成 `STAT_ROW_SELECT`；oracle 的重复改名保留并注明理由 | ADR-ARCH-165 |
| 两条云端发布路径各有一份 `RpcError` / `read_bounded` / `classify_failure` 骨架 | 收进 `cloud_rpc.rs`，差异用「认得的错误码」谓词参数化 | ADR-ARCH-166 |
| 会话读回的「阻塞检查 + 世代内读 + fail-closed」在两条分支各写一遍 | 收成 `load_session_for_generation`；世代算术留在调用点；第三处形状不同不动 | ADR-ARCH-167 |
| 设备 ID 迁移的四个请求各写一遍「租约前后各查一次」 | 收成 `send_with_lease`（3 参数）；`move_one` 137 → 约 100 行 | ADR-ARCH-167 的延伸 |
| 三个对话框各写一遍 Tab 环绕，且「无可聚焦元素」时三种行为 | 收成 `anchoredPopover.trapTabKey`，统一为「焦点留在对话框」；契约测试改两层断言 | ADR-ARCH-170 |
| `useBudget` 与 `useUsageAnomalies` 各写一遍「可见 + 过期才重读」 | 收成 `useVisibleReconcile`（`crossDay` 变显式选项），补 5 条测试 | ADR-ARCH-095 的延伸 |
| 两个「删除云端快照」入口各写一遍「确认 → 复核绑定 → 领取世代 → 忙碌」 | 收成 `claimCloudMutation`，返回 `{ isCurrent, release }` | ADR-ARCH-167 的延伸 |
| 另有三个对话框（额度实验计划、额度区、首屏引导）各写一遍 Tab 环绕，但可聚焦范围有意收窄 | `trapTabKey` 加可选 `selector`；六个对话框全部接入；新增判据「只有一处实现」 | ADR-ARCH-170 的延伸 |
| 原生事件监听的「装载-摘除 + 卸载竞态守卫」在五处各写一遍 | 收成 `useNativeEvents`；`App.tsx` 少 60 行；补 4 条测试（含竞态那条） | ADR-ARCH-167 的延伸 |
| `useQuota` 五个入口各写一遍「领取世代 + 忙碌 + 每次 await 复核 + 收尾」 | 收成 `beginCloudMutation()`；`claimCloudMutation` 变成它的确认包装 | ADR-ARCH-172 的延伸 |
| `useProjectDimension` 两个命令入口、`useStats` 四处「切到可信快照」各写一遍 | 合成 `runCommand` 与 `applyTrustedSnapshot`；`setDetails` 留在调用点 | ADR-ARCH-176（见 decisions） |
| 预算与异常两类提醒各自写一遍「桌面通知 + webhook 转发」投递策略 | 收成 `alert_delivery::{DeliverableAlert, deliver_alerts}`；`AlertState` 刻意不合并 | ADR-ARCH-166 的延伸 |
| 额度提醒是第三份「通知 + webhook 转发」；该文件被集成测试用 `#[path]` 复用 | 接入 `alert_delivery`；测试 crate 加同签名桩（保留通知、只吞 webhook） | ADR-ARCH-177 的延伸 |
| 三类提醒各有一个 `AlertState` 与一段「锁→载入→plan→有变化才存」骨架 | 收成 `alert_state::{AlertState<F,S>, run_round}`；三把锁仍分开 | ADR-ARCH-179 |
| 三处设置页各写一遍「乐观保存 + 世代守卫 + 回滚」 | 收成 `useOptimisticSave`；补 3 条测试（含「旧响应不覆盖」） | ADR-ARCH-180 |
| 八处生产调用点把 `tools: []`/`search: null`/`tokenMode` 抄一遍 | 契约本就「省略即中性」，删掉手写默认；补 2 条等价性测试 | ADR-ARCH-181 |
| 脚本索引触发列写着已改名的 `npm run build:all:local` | 改正并新增判据「索引里的 `npm run X` 必须在 package.json 存在」（`test:architecture` 31 条） | ADR-ARCH-144 的延伸 |
| 状态页数字两次滞后几十批，每次靠手工发现 | 新增判据「状态页数字必须与实测一致」（只核能算出来的四项）；顺手改准「机器判据」那一行 | ADR-ARCH-185 |
| 有函数看似带 `#[tauri::command]` 却没注册（实为注释里提到该属性） | 新增 `check-tauri-commands`（声明↔注册双向，只认行首属性），6 条自测；接入 check 与 CI | ADR-ARCH-144 的第二次教训 |
| `append_stats_filters` 被 `..._with_entity` 取代、`get_cloud_stats_impl` 无调用方 | 两处都删掉；「保留待后续统一清理」这类注释不算理由 | 熵治理 183 |
| 门禁推导规则表被生产代码与它自己的测试同时消费，改规则忘了改期望 | 当时已修；教训是「改 `check-required-gates` 规则必须连它的测试一起跑」 | 见 backlog 历史 |
| `scripts/render-share-fixtures.mjs` 无人引用、依赖缺失（`@napi-rs/canvas` 不在依赖里） | 删除（194 行）；恢复前需先决定海报模板是否要离线渲染 | 见 backlog 历史 |
| 索引的触发列只查「脚本存在」，不查「真的跑这份文件」 | 扩展为双向一致（`doc-script-unwired`）；实测 92 行全对，零容忍；`test:architecture` 34 条 | ADR-ARCH-185 的延伸 |
| 架构地图的分层表与 `LAYER_ORDER` 是两个来源，可能分叉 | 新增判据「层名与顺序必须一致」；`test:architecture` 36 条 | ADR-ARCH-190 |
| 状态页 `i18n/zh.ts` 3,701 / `types.ts` 1,480 两处行数已漂 | 改准为 3,915 / 1,489，并把这两行纳入「状态页数字」判据 | ADR-ARCH-185 的延伸 |
| ADR 索引只维护到 072，之后 64 条没进导航；另有 4 处引用了不存在的 ADR | 补录 64 条 + 补齐 4 条 ADR 正文；新增两条判据（索引必须完整、引用必须落地），`test:architecture` 36 → 41 | ADR-ARCH-172/177/185/190 已补写 |
| 状态页「机器判据」一行写着 14 条（实际 17）、判据脚本 18 个（未核） | 改准条数；把「判据脚本个数」也纳入状态页判据 | ADR-ARCH-185 的延伸 |
| `scripts/.msg.txt`（提交说明草稿）在 `b45d57e` 被误提交并长期留在仓库 | `git rm --cached` + `.gitignore` 规则 | — |
| `DashboardTab` 里额度来源的显示名是内联三元链，末档是「其他」 | 改成 `Record<QuotaScope, MessageKey>` + `localized()`；新增 scope 会编译失败而不是静默显示「手动预算」 | ADR-ARCH-150 的延伸 |
| `sync_to_supabase_locked` 里「取网关小时 → 滤不完整 → 判断要不要等」三行写成两遍 | 收进 `sync_history_guard::UploadHours::collect(&sync)`，调用点 3 行 → 1 行 | ADR-ARCH-196 |
| 同步主流程里长着约 105 行的纯数据变换（分组/累加/算费/拼 payload） | 外迁 `aggregate_sync_payloads`；主体 366 → 276 行；`agg_` 拼法改用 `Bucket::unique_key()` | ADR-ARCH-197 |
| 文档里的路径会在搬文件后静默失效，全量判据误报 405 条 | 收窄到「根相对写法 + 当前事实类文档」，`0 / 279` 后立为零容忍；上线即抓到 `DESIGN.md` 两处真漂移 | ADR-ARCH-198 |
| 三个统计查询类型把 `#[serde(default)]` 的默认值在 13 个文件里手抄 303 行 | 各加 `Default`，调用点改 `..Default::default()`，303 行 → 0；新增过滤字段从改 30 处变成改 1 处 | ADR-ARCH-201 |
| 模态框焦点生命周期（初始聚焦/Escape/Tab/卸载恢复）在四处逐行重复 | 收成 `useModalDialogFocus`；`trapTabKey` 等纯 DOM 工具搬到 `src/utils/focusTrap.ts`（`hooks` 不得依赖 `components`）；另三个弹窗因行为不同有意不并 | ADR-ARCH-203 |

## 已核查 / 已完成的结论（自 `backlog.md` 迁出）

这些条目曾经以「待办」的形式留在 backlog 里，但它们要么已经做完、要么是「查过之后决定不做」。
结论留在本文件，**backlog 只放还没做的事**。

### (A) ✅ 不合并：7 份 `CREATE TABLE token_logs` 是**不同年代的 schema**

逐份看下来，这不是「同一份东西抄了七遍」：

| 位置 | 列数 | 是什么 |
|---|---|---|
| `db.rs` 的 `CREATE TABLE` | 15 | **建库时的形状**；`cache_write_known` / `usage_provenance` 是后续迁移加上去的 |
| `db/tests/schema_upgrade.rs`、`antigravity_provenance_v16.rs` | 旧 | **历史 schema**，它们存在的意义就是升级路径 |
| `scan_scale_gate_tests.rs` | 17 | **迁移之后的最终形状**（含那两列） |
| `scanner/tests/cumulative.rs` | 13 | 只建这个用例真正用到的列 |
| `usage_dimension_days.rs`、`wallpaper/tests/fetch_stats.rs`、`session_analysis/tests.rs` | 子集 | 同上，故意最小化 |

把七份收成一份**会做错**：`db.rs` 那份必须停在「建库时」，而 `scan_scale_gate_tests.rs` 那份必须
是「迁移后」。合成一份等于把两件事绑死，之后加迁移就得同时改测试的意图。

**保留的真实风险**（不需要合并来解）：某个「想镜像最新形状」的夹具可能落后于最新迁移。这类只有
`scan_scale_gate_tests.rs` 一处，加列时跟着改就行；真要机器守，得让迁移脚本导出「最终列集合」再与
夹具比对，那是另一件事，价值不如它引入的复杂度。

### (F) 已核查：文档里的路径引用不做判据

回扫 `docs/**/*.md` 反引号里的路径（带目录分隔符的 838 处），按「文档所在目录 → 仓库根 →
`src-tauri/src` → `src`」逐级解析，135 处解析不到。逐类看下来**不该判据化**：

| 类型 | 例子 | 为什么不算坏引用 |
|---|---|---|
| **历史描述** | ADR 里写 `scanner/other_tools.rs 1,838 行`、`commands/stats.rs` | 它们描述的是**拆分前**的形态，改成新名字反而失真 |
| **正文举例** | `app_data/gateway/cloud-sync-v1.json`、`.zed/settings.json` | 说的是「用户机器上的某个文件」，不是仓库里的 |
| **跨项目相对路径** | Android 文档里的 `gradle/libs.versions.toml` | 前缀是 `apps/android/`，规则要按文档所属子树配 |

结论：**不做判据**。（后来的收窄版见下面 (J) 条：只扫「当前事实类文档 + 根相对写法」就可行，
已立为第 18 条判据。）真要收，只能收「指向已删除文件、且语义上仍是当前事实」的那一小撮，那需要人逐条
判断，机器给不出低误报的规则（ADR-104：误报率决定判据能不能活）。

### (G) 已核查：契约文档与代码的字段对齐，**不做**自动判据

`docs/contracts/quota-provider-v1.md` 里内联了 8 个 TypeScript 联合类型（`QuotaScope` /
`QuotaSource` / `QuotaMode` / `QuotaCapability` / `QuotaStatus` / `QuotaUnit` / `QuotaActionKind` /
`QuotaWindowStatus`）。想当然的做法是「拿文档里的类型和代码里的类型逐项比对」，实测行不通：

| 事实 | 后果 |
|---|---|
| `src/**` 里**没有**这些具名联合类型，取值以字符串字面量出现在契约校验里 | 没有可比对的锚点 |
| 真正的类型在 Rust（`QuotaScope::ConsumerSubscription` 等），命名风格与 JSON 取值不同 | 需要一张「枚举 → 序列化字符串」的映射才能比 |
| Android 侧又有一份（`QuotaContracts.kt`） | 第三个来源 |

也就是说「文档 ↔ 代码」中间隔着一次命名转换，**机器比对要先造出那张映射表**，而映射表本身又是一份
需要维护的事实源——复杂度不降反升。

**现在靠什么守**：`src-tauri/tests/quota_parser.rs`（243 条）与 `tests/frontend-contracts.test.mjs`
（336 条）双向钉住真实 JSON 形状；`docs/contracts/**` 的改动走 B 级评审（需要另一个工位看）。

**结论**：不加判据。真要自动化，正确顺序是**先让 TS 声明这些联合类型**（把字符串字面量收成类型），
那时文档与代码才第一次有了可直接比对的锚点——那是契约重构，不是加一条门禁。

**前置条件已具备**（熵治理 192）：`src/types.ts` 现在导出了 `QuotaScope` / `QuotaSource` /
`QuotaWindowStatus` / `QuotaProviderStatus` / `QuotaUnit` / `QuotaMode` / `QuotaCapability` /
`QuotaActionKind` 八个具名类型，接口改用它们。下一步才谈得上「文档 ↔ 代码」比对；比对时还要处理
「文档写 TS、代码在 Rust、Android 有第三份」这件事，仍不建议在没有真实漂移案例时先上判据。

### (H) 全量 `npm run check` 的整段执行记录

2026-12-01 在 `cindy-a1/arch-entropy` 整段跑了一次（46 步，约 28 分钟）：

| 结论 | 细节 |
|---|---|
| 通过 | vitest 2,344 / 193 文件、`test:frontend` 336、`cargo test` 1,731 + 5 + 243、两个时区各跑一遍、clippy `--all-targets -D warnings`、fmt、`vite build`（2,619 模块）、15 个 Node 判据测试套 |
| 显式跳过 | Supabase SQL 回归（未检测到本地容器）——契约类改动合入前仍需手工执行 |
| 唯一红项 | 末步「运行期间未改动已跟踪文件」：**当时我正在改 `docs/COLLABORATION.md`**，属自己撞自己，不是仓库问题 |
| 同日复跑 | 补入 `typecheck:e2e` 后 **47 步整段通过**：`EXIT=0`、末行 `All checks passed; tracked files are unchanged.`；vitest 2,349 / 194 文件（两个时区）、`cargo test` 那一步 19 分钟 |
| 没跑 | Android 门禁与真机项（无 SDK/模拟器） |

**这一跑立刻抓到一件单跑抓不到的事**：`check-tauri-commands.test.mjs` 的夹具用了某个真实命令名，
命中公开仓库红线（`0 → 2`），而 `check:tauri-commands` 与 `check:sensitive` **各自都是绿的**。
这就是「每一步都单独跑绿 ≠ 整段跑绿」的具体形态，已修（改用 `example_tool::example_run`）。

### (J) 已核查：「文档里所有路径都存在」不能全量做，只做「当前事实类」

想给文档加一条「引用的路径必须存在」的判据，实测**全量做不可行**：

| 口径 | 失效数 | 原因 |
|---|---|---|
| 所有 backticked 路径 + 8 个候选根目录 | **405 / 2,144** | 裸文件名（`runner.rs`）、运行时数据文件（`prices.overrides-state.json`）、省略号写法（`…/Foo.kt`）都解析不到 |
| 只认根相对写法，全量文档 | 13 / 279 | 其中多数是 `decisions.md` / `history.md` 里「当时在 A 处」的历史记录——**改成新路径等于篡改记录** |
| 只认根相对写法 + 只扫**当前事实类**文档 | **0 / 279** | 可行，已立为第 18 条判据 |

**当前事实类** = `README.md`、`docs/DESIGN.md`、`docs/REQUIREMENTS.md`、`docs/architecture/*.md`（除
`decisions.md` 与 `history.md`）。带 `拟建` / `待建` 的行跳过。

**它上线时就抓到两处真漂移**：`docs/DESIGN.md` 的壁纸模块还指向旧的单文件形态（早已拆成
`wallpaper/mod.rs` 目录），提醒规则还指向已并入 `insightRules.ts` 的旧文件名。

**顺带一条写法约定**：记录「某处路径已失效」时不要把它写成反引号路径形态，否则它本身就是一条
失效引用——判据会连着文档一起报（这条笔记第一版就被自己抓了一次）。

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
| 安卓两个加密缓存各自实现了一遍 AES-GCM 信封（落盘格式，无测试比对一致性） | 抽 `AesGcmPreferenceCipher`；`SessionStore` 因信封与 AAD 不同**有意保留**；新增第 22 条判据把「第三份」挡在外面 | ADR-ARCH-205 |
| 三份契约（行为分析 / 网关边界 / 旧版只恢复桥）在全仓库无人提及 | 架构地图新增「本机契约」表挂上实现位置；新增第 23 条判据：每份契约都必须被契约之外的东西引用 | ADR-ARCH-206 |
| 状态页的行数判据只核了三处，另七处「路径 + 行数」无人管 | 泛化成「扫所有 `路径 N,NNN` 并核」，覆盖 10 处；花括号简写单列 | ADR-ARCH-207 |
| 34 条判据都有夹具用例，但没有任何东西守着这条好状态 | 新增元判据：每个导出 `find*` 必须有构造违规的测试块；上线先抓到它自己 | ADR-ARCH-208 |
| 持久化清单只管桌面，安卓 13 个偏好文件一个都没登记 | `state-files.md` 新增安卓一节（按「丢了会怎样」分档）；第 25 条判据核代码→文档一个方向；上线抓到三个漏登记的名字 | ADR-ARCH-209 |
| 「私有临时文件」的创建在三处各写一遍（`create_new` + `0o600`），只在 unix 生效、无测试 | 收成 `private_app_data::create_private_temp_file`；补 unix-only 0600 断言 | ADR-ARCH-210 |
| `typecheck:e2e` 只在 CI 里跑，于是「本地全绿、CI 红」可能发生（并且已经发生） | 补进 `run-checks.mjs`；修掉一处失效的 e2e import 与一个死辅助函数；第 26 条判据比对 CI 与本地步骤 | ADR-ARCH-211 |
| `check-required-gates` 按名字引用 17 个门禁，改名后引用会静默失效 | 第 27 条判据：每个名字必须是 `package.json` 脚本或伪门禁白名单（四条，各写清由什么承载） | ADR-ARCH-212 |
| README 的「从源码构建」写着 `npm run tauri build`，但 package.json 没有 `tauri` 脚本 | 改成 `npm run build`；第 28 条判据核所有文档里的 `npm run X` | ADR-ARCH-213 |
| `peer_sync_clear_config` 是零调用方的 IPC 命令（前端 0 次、契约里也没有） | 删除命令、`clear_config`、注册、`APP_COMMANDS`、capability 授权与权限文件；契约测试计数 156 → 155 | ADR-ARCH-215 |
| `useEntityDashboard` 把中文错误句子存进 state：英文界面是中文，切语言后仍是旧语言 | 新增 `LocalizedText`（键或原文二选一）与 `LocalizedError`；渲染处 `renderLocalizedText`；一条「切语言后提示跟着变」的测试钉住它 | ADR-ARCH-226 |
| 三个 hook 把中文错误句子存进 state：英文界面是中文，切语言后仍是旧语言 | 三个 hook 全部改成存 `LocalizedText`（键或原文）；`BehaviorAnalysisView`/`EntityDashboardModal` 渲染处 `renderLocalizedText`；测试改为断言键 | ADR-ARCH-226 |
| 安卓 coordinator 里有 7 个「全部源集都没有调用方」的公开函数 | 删掉（24 行）；用精确文本匹配逐块删，前两次行号/正则编辑都把文件改坏并回滚 | —（判据需要 Kotlin AST，暂不立） |
| 安卓的字符串与文件资源没有「必须被引用」的判据（桌面早有 `check-unused-exports`） | 新增第 31 条判据：`strings.xml` 每条与每个非 values 资源文件都必须被 `R.*` / `@*` 引用；实测当前 33 条字符串 + 43 个资源全有引用，故零容忍 | — |
| 「安卓是只读看板」写在文档里，但没有任何东西拦「直连表」 | 第 32 条判据：`/rest/v1/` 后面只能是 `rpc`；实测当前 12 处全是 RPC，故零容忍 | — |
| 架构地图写着「`commands/` 是唯一的 IPC 边界」，实际 155 条命令里只有 51 条在 `commands/` | 改准为「注册集中、声明在领域模块」，并写明为什么（命令与它操作的私有状态同处一模块） | — |
| 架构地图有**两节安卓**（§7 与后加的 §4.1），且判据清单写着「共 10 条」而实际 32 条 | 两节合并为一节 §7（补包级所有权与四条机器约束），移动到编号末尾；判据清单改成**按类别、不写条数** | — |
| `src-tauri` 里 193 处 `log::` 没有任何接收者，全部写进虚空 | 接入 `tauri-plugin-log`：写应用日志目录、2 MiB 滚写保留一份、默认 `warn`（115 warn + 17 error 先覆盖），`TOKENLEDGER_LOG` 可临时抬级；不接 webview（前端走 `reportError`） | — |
| 前端 4 处 `console.*` 是唯一的诊断出口，且中英文混用 | 3 处并进 `reportError`（`secondary-launch-restore`、`window-drag`、`window-maximize`）；只剩 `reportError` 里那条 DEV-only warn，**全仓唯一出口** | — |
| `src/prototypes/` 2,915 行设计验证页：预览职责已由 `devMockTauri` + 截图回归承担 | 整体删除（7 个文件）、`App.tsx` 两个 `?view=*-prototype` 分支、`LAYER_ORDER` 与架构地图里的 `prototypes` 层、13 条读该目录的契约断言 | 见 backlog (U) 的断言去向表 |
| 耗时格式「三套精度」到底要不要统一 | 复核后是**三种语义、三种读者**：`formatLatency`（用户看）、`formatLatencyDetailed`（网关排查）、`formatDuration`（会话总时长，粗到秒/分/时）。**不统一**，改立第 33 条判据：诊断精度只进网关页、用户精度不进网关页 | — |
| 海报（`shareSummary` + `shareCardRenderer`）整块中文，英文界面下海报仍是中文 | **跟随界面语言**：61 个 `share.*` 键、月份名改用 `Intl`（不再维护 12 个名字、也不再解析 periodLabel 文本）、版式名走「键表 + 访问器」（模块级 `t()` 表会冻住语言）；`ShareSummary.periodMonth` 提供数据而不是让渲染器解析文本 | **导出模板仍固定中文**（`reportExport` / `shareCardRenderer` 之外的两份导出），两份主题名因此刻意保留两份 |
| 安卓「我的」页 57 条中文文案写死在 Kotlin 里，英文界面下整页中文 | 全部搬进 `res/values/strings.xml`（56 条，拼接的 body 合并成一条）+ `values-en/` 英文；`budgetAlertMeta` 从普通函数改成 `@Composable` 才能读资源；安卓基线 1,648 / 125 → 1,585 / 124 | ADR-ARCH-227 |
| 「翻译了一半」没有任何东西拦：加中文只写 `values/`，英文界面掉回中文或显示键名 | 新增第 34 条判据：`values/` 与每个语言限定符目录（`values-en` 等）的 `<string>` 键必须**双向**成对；`values-night` 这类覆盖目录天然是子集，必须排除——这是这条判据最容易写错的地方 | ADR-ARCH-227 |
| 壁纸预览（`LiveWallpaperView`）30 条中文 + 5 处写死 `zh-CN` 的 `Intl` 格式 | 24 个 `wallpaper.*` 键；`error` 按 ADR-ARCH-226 存键不存译文；组件补 `useLang()` 订阅（`t()` 是全局读，不订阅要等 60 秒的时钟重渲染才跟上）；被 catch 吞掉的那句「统计响应不一致」改成中性技术描述，不进词表 | 桌面文案基线 464 / 21 → 434 / 20 |
| `:root` 里 17 个设计令牌从来没人 `var()`：六档行高、两档字距、`--weight-heavy`、五个动效曲线、两个玻璃参数，以及 `--heatmap-height` | 全部删除（20 行声明）。`--heatmap-height` 最典型：四个断点各写一遍 100/120/162/230px，看着像「响应式驱动的看板高度」，实际高度早由 JS 算，四行只剩误导。新增第 35 条判据：非 `@theme` 的 `:root` 令牌必须有引用，零容忍 | ADR-ARCH-229 |
| 上一批因为 130 画布锁没跑 `vite build`，留下一个验证缺口 | 锁一释放就补跑：**`vite build` 6 秒通过**。第一次测到的「超过 4 分钟、被超时杀掉」是机器竞争时的读数——**超时值不等于耗时**，别把当时的环境当成事实写进结论 | — |
| `macos_wallpaper_window.rs` 里 `show_wallpaper_window` 与 `hide_wallpaper_window` 各写一遍主线程投递 + 成对取消标记 + 5s `recv_timeout` 骨架 | 收敛到 `run_on_main_thread_with_timeout` / `dispatch_with_timeout`（保留两处原超时错误文案与成对 `Acquire`/`Release` 取消语义），并补 4 条 macOS 单元测试覆盖内联、结果转发、超时后取消与调度失败 | ADR-ARCH-230 |
| 样式表里积压大批无引用死规则（旧动态壁纸 210 行、`src/prototypes/` 删除后残留的 ~45 个 `.mw-*` 类、旧表单/图例/骨架/入场动画类） | 按「动态前缀表 + Rust/前端全语料 + Playwright Chromium/WebKit（1200×800、1280×860）走查」分诊，删 768 行真死 CSS（跨 7 份样式表，含 11 个旧壁纸 `:root` 变量与第 35 条判据顺带暴露的 `--motion-toggle`/`--easing-ease`）；旧侧栏簇因仍有 5 条契约测试引用暂留 | ADR-ARCH-231 |
| 删除设计验证页后，Compose 字阶（8 role / 11sp 下限 / 15 槽 / 0 裸 sp）与环境屏无常规控件两条守卫随原型测试一起消失 | 在 `tests/frontend-contracts.test.mjs` 补回两条纯 Compose 静态断言（全 Android main 源集 0 裸 `fontSize = \d`、`ui/ambient/` 禁常规按钮/表单控件），并实测 macOS `android:screenshot`（334/344 通过，定位到 10 处旧 `Me` Preview 缺 `locale = "zh-rCN"`） | ADR-ARCH-232 |
| 安卓 `QuotaLabels.kt` 既产出中文又解析自己产出的中文（`removeSuffix("额度")`、中英文前缀去重耦合渲染文案） | 拆出结构化语义类型 `QuotaProviderLabel` / `QuotaWindowSemantic` / `ResolvedQuotaWindowLabel` 及 `resolveDisplayLabel()` / `resolveWindowLabel()`；紧凑标签按语义直出、前缀去重兼容中英后缀并复用 `quotaProviderCanonicalName`；既有 `localized*` 收为薄渲染壳，补语义层 JVM 单测 | ADR-ARCH-233 |
| `values/strings.xml` 两条「环境屏」文案把 Kotlin 插值 `${ambientMode.label}` 写进了 XML（英文版是正确的 `%1$s`，调用点也一直传参） | 改成 `%1$s`；新增第 36 条判据：资源值里出现 `${`/`$name` 即报，且同一键的 `%N$` 序号集合跨语言目录必须完全相同（检测前先剔除格式说明符，否则 `%1$s` 会被误判）；`android:check:offline` + `android:verify`（test/lint/assemble）通过，lint 的 `StringFormatCount` 归零 | ADR-ARCH-234 |
| 额度标签仍在 `QuotaLabels.kt` 里渲染成中文，英文界面下额度页、摆件与挂件整片中文；`V2ProviderCard` 还拿中文串当枚举值判断徽标 | 第 3 步落地（ADR-ARCH-235）：34 条文案进 `values/`+`values-en/`，渲染 API 全部改成 `render*(res)`；`QuotaCardPresentation.headline` 改成 `QuotaProviderHeadline` 语义类型；纯逻辑文件 `LedgerQuotaCardLogic`/`WidgetQuotaBars` 改为注入标签而不 import Android；契约测试改成断言语义。安卓基线 1,585 / 124 → **1,554 / 124**（`QuotaLabels` 40→17，`LedgerQuotaCardLogic` 35→26） | ADR-ARCH-235 ｜ 截图门禁 10 红→52 红，待授权改参考图（同 backlog (U) 一类） |
| 根包 `LedgerDashboardV2Ui.kt` 是 316 行「一行转发」门面（45 个函数 + 13 个 typealias + 3 个常量），backlog 估计删它要改 45 个文件 | 实测只剩 **26 个文件 / 58 个符号**在靠门面；按「符号→子包」映射补 import 后整文件删除；`V2RetainedDataHolder` 单独留在根包（压力测试按全限定名反射它）。同批补上 260 漏跑的 `test:frontend` 的 6 条源码契约 | ADR-ARCH-236 |
| `android:screenshot` 长期 10 红、额度 i18n 后又涨到 52 红（layoutlib 默认按 `en` 渲染资源文案） | 一次性给 52 个 `@Preview` 补 `locale = "zh-rCN"` 并重录金图，**344 项 0 失败**。重录后逐张比对：39 张纯改名（像素全同）、6 张只差一个 `≈` 字形、7 张是 2026-10 的陈旧金图（`2452334` 改了额度条虚线样式后一直没重录，当时被合并归因成「只差 locale」） | ADR-ARCH-237 |
| 明细页（`ui/details/V2DetailRow.kt`）21 条中文写死，「云端小时聚合」与「会话详情」的判断被标题/说明句/读屏提示各写一遍 | 判断收成 `V2DetailDialogKind` 枚举，17 条文案进 `values/`+`values-en/`，读屏提示改由标题派生；6 条 JVM 断言从断中文改成断身份；受影响 6 个预览补 `locale` 后重录，逐张比对**像素完全一致**。安卓基线 1,554/124 → 1,533/123 | ADR-ARCH-238 |
| 设置区（`ui/settings/V2SettingsSections.kt`）24 条中文与「我的」页的同义文案各写一遍 | 12 条复用已有 `me_*` 键（键属于同一句话、不属于哪个页面先说），12 条新增 `settings_*`；唯一拆出来的是缓存说明（两屏措辞确实不同）；受影响 1 个预览补 `locale` 后重录，像素完全一致。安卓基线 1,533/123 → 1,509/122 | ADR-ARCH-239 |
| `TokenDisplayMode.label` 是中文，被 15 处句子拼接复用，卡着看板主屏所有域的 i18n | 加 `renderLabel(res)` 与两条资源键，保留旧 `label` 分批迁（一次改完会让九个包的渲染错乱混进同一次 diff）；本批同时把 `ui/sources` 工具来源三件套 8 条迁完。安卓基线 1,509/122 → 1,501/120 | ADR-ARCH-240 |
| 来源卡摘要是一句三段拼接的 Kotlin 模板，模型/工具、按费用/按用量、是否脱敏全塞在里面；「筛选/取消筛选」塞进同一个三元式 | 摘要合成一条 `sources_summary` 模板 + 三个片段键，语序只存在于资源里；互补动作各成一条键。`TodaySourceRows` 的「其他」留给下一批（纯函数输出被 JVM 测试断言，要先给模型加语义标记）。安卓基线 1,501/120 → 1,486/119 | ADR-ARCH-241 |
| 模型分布卡 18 条中文（含组合行注脚三段拼接、读屏句、空态、查看全部） | 16 条进 `models_*` 资源（行注脚改成一条 `%1$s · %2$s · %3$s 条记录` 模板，标点与语序归译者）；`ModelMetricMode.label` 2 条留给「枚举名统一去中文」那一批。8 个受影响预览补 `locale` 后重录，像素完全一致。安卓基线 1,486/119 → 1,470/119 | ADR-ARCH-242 |
| 来源下钻页 38 条中文，其中 `modelCostShareLabel` 是**纯函数**直接返回中文（两个 JVM 测试依赖它） | 占比拆成 `ModelCostShare`（Value/Hidden/Unavailable）+ `render(res)`，测试改断言语义；其余 35 条进资源，复合句一律拆模板。2 个受影响预览补 `locale` 后重录，像素完全一致。安卓基线 1,470/119 → **1,432/118** | ADR-ARCH-243 |
| 额度卡 33 条中文（详情抽屉状态、诊断开关、三个时间戳、来源类型），且靠 `startsWith("可用 ")` 从渲染好的中文里切次级标签 | 30 条进 `quota_*` 资源，前缀句改 `%1$s` 模板；`可用` 3 条留给数值层（应先让 `quotaValueLabel` 返回 kind + 数字，字符串前缀匹配是这一族的病根）。安卓基线 1,432/118 → **1,402/118** | ADR-ARCH-244 |
| 主屏 hero 区（口径构成条、KPI 三格、走势/成本标签）22 条中文，三处用手工拼接（全角逗号 join、`占$label`、`$label。双击…`） | 22 条进 `composition_*/kpi_*/hero_*`，三处改模板；16 个预览补 `locale` 后重录——差异仅是 `⇄`(U+21C4) 的字体回退从数学字体换成 Noto Sans CJK。安卓基线 1,402/118 → **1,380/115** | ADR-ARCH-245 |
| 图表图例「少/多」与构成环 8 条读屏/空态文案写死；读屏分段句用全角分号手工 join | 10 条进 `chart_legend_*` / `donut_*`，读屏句拆成 `%1$s` 模板，分段用 `; ` 连接。安卓基线 1,380/115 → **1,370/113** | ADR-ARCH-246 |
| `(P)` 剩余死 CSS：一次全量删除实测可删 148 规则 / 1,152 行，但会让 11 条契约红（格式敏感 6 条 + 真守卫 5 条） | 本轮回滚全删，把障碍与正确顺序（逐簇 + 断言迁移 + Playwright 走查）记进 ADR-ARCH-246，随后按簇推进 | ADR-ARCH-246 |
| 明细页剩余 6 条：合计行纯函数直接返回「412 条记录 · 250.0K 有效 Token」，JVM 测试也断言中文 | 合计行改成四个数据字段（记录数/Token 数/口径/缓存复用率），句子由 `V2DetailListHeader` 渲染；搜索框 3 条进资源。剩 1 条 `takeUnless { it == "不可得" }` 与额度卡的「可用 」前缀同源，留给「渲染层产出中文、逻辑层再用中文判断」那一批。安卓基线 1,370/113 → 1,365/112 | ADR-ARCH-247 |
| 英文 KPI 副标题显示成「Effective of 50%」：`kpi_share_of` 的英文模板是 `%1$s of %2$s`，而调用点先传口径名再传百分比 | 英文模板改成 `%2$s of %1$s`；新增一条 Node 契约测试，按位置代入后直接比对中英文**最终文案**（只断言模板里有 `%1$s` 抓不到这种错） | 评审 P1-2（ADR-ARCH-248） |
| 第 36 条判据只比 `%N$` 序号，漏掉「`%1$s` vs `%1$d`」「`%s` vs `%s %s`」两类真实缺陷；ADR-ARCH-234 对缺参/多参的描述也不准确 | 判据改成比「序号:类型 / 隐式类型序列 / `%%` 标记」四种形状，显式隐式混用单独算一类；补两个违规夹具 + 一个「英译合法语序调整不报」夹具（83 条自测）；ADR-ARCH-234 末尾追加更正并指向 ADR-ARCH-248 | 评审 P1-3（ADR-ARCH-248） |
| 明细读屏两条用例都只断 `v2DetailDialogKind(...)`，「传错标题」或「丢掉动作文案」仍然会绿（评审 P1-4） | 抽出纯函数 `v2DetailOpenLabel(template, title)`（`Locale.ROOT`），JVM 用例覆盖「打开%1$s / Open %1$s」两种模板的实际拼装；「两种身份指向不同标题资源」改在 `test:frontend` 读源码守（资源桩里 id 全是 0，比不出差异） | 评审 P1-4（ADR-ARCH-248 同批） |
| 挂件/开关的紧凑来源名靠 `replace(" 订阅额度","")` 从渲染好的文本削后缀，英文界面下削不掉，240dp 额度条的标题被「Codex subscription quota」撑满、额度周期被挤掉 | 改成从 `QuotaProviderLabel.compactName()` 派生（`CanonicalSubscription` → 仅规范名、`CanonicalSuffixed` → 保留团队名），`WidgetQuotaLabels`/`WidgetQuotaBarRow`/`WidgetQuotaProvider` 带上紧凑名，完整名留给读屏；删掉两个旧的削后缀函数；新增 4 条 JVM 用例（含英文标题 ≤16 字符的窄宽预算）。安卓基线 1,365/112 → 1,359/112 | 评审 P1-1（ADR-ARCH-249） |
| backlog 里安卓 i18n 的段落自相矛盾：(R) 标题仍写「迁移需拍板」、额度小节标题写「余下第 3 步」、待办里还挂着已迁完的设置/来源/hero 子块；「待平台验收窗口」仍称截图回归不可 | 对照 ADR-ARCH-227/233/235/238–249 把「已完成」按域列成表（附 ADR 号），只留真实余量的小节（me models 26 / formatters 40 / dimensions 58 / rhythm 34 / 中文当判断依据那一批 / 三个枚举名）；截图边界改为「本机可跑、344 项 0 失败，仅真机与 Supabase 容器待验收」 | 评审 P1-5 |
| `donut_a11y_source`（`%1$d` 收到嵌套 `getString` 的实参）与 `kpi_tools_in_use`（`%1$s` 收到 Int）让 `lintDebug` 报 4 个 `StringFormatMatches` 错误——`android:verify` 自熵治理 271 起一直是红的，因为那批只跑了 `android:check:offline`（不含 lint） | 数字统一 `%d`；把嵌套 `getString` 提成局部量；在 ADR-ARCH-250 里记下流程缺口：**动 `res.getString`/`stringResource` 必须跑 `android:verify`**。verify/screenshot/frontend/architecture/copy 全绿 | 评审 P1-3 的连带（ADR-ARCH-250） |
| 「我的」页 26 条中文由纯函数直接返回（账号标题/副标题、同步行六种说法、多久以前、壁纸三态、小组件计数），JVM 测试只能断言句子 | 模型层改成「状态 + 数据」：`V2MeAccountKind`、`V2MeSyncState`、`V2MeAgo`、`V2MeWidgetValue`，措辞全部搬到新的 `V2MeLabels.kt`；测试改断言语义。顺带记下两个坑：`res` 撞包名 `androidx.compose.ui.res`、`userVisibleError` 不能 smart cast。安卓基线 1,359/112 → 1,333/111 | ADR-ARCH-251 |
| 查询条件条与筛选按钮 11 条中文写死（含「筛选，X」+「，N 个来源筛选」两段用中文标点拼接） | 11 条进 `nav_*`，两段拼接句拆成 `nav_filter_a11y` + `nav_filter_sources_suffix`（前导标点属于文案）；`test:frontend` 那条动作行断言改成守「本地化动作名」。安卓基线 1,333/111 → 1,322/110 | ADR-ARCH-252 |
| `ui/foundation/V2Formatters.kt` 的四个标签映射（能力/范围/来源/失败原因）直接返回中文，且 `v2QuotaReason` 让「公司额度接口」这种措辞参与 scope 判断 | 三个改成 `render(res)`；失败原因先归一成 `QuotaReasonText`（15 个语义值）再渲染，措辞不再参与判断；27 条进资源（`quota_source_manual` 与既有键重名，改 `quota_source_configured`——重名只在 `mergeDebugResources` 报，离线编译看不见）。安卓基线 1,322/110 → 1,293/110 | ADR-ARCH-253 |
| `ui/trend` 的 24 条迁资源后 14 个预览变红而文本看似未变（上一轮已回滚） | 复现定性：**aapt2 去掉字符串资源首尾空白**，后缀键 `" · 记录数 %1$s"` 的前导空格被削掉，`·` 贴到前一个词上导致整行栅格化位移；改成整段成键（`%1$s · 记录数 %2$s`）后 18 个预览里 **16 个逐像素完全一致**。规矩记进 ADR-ARCH-254：分隔符属于模板，不得把以空格开头/结尾的片段单独成键。剩 2 例（320dp/font2 与大字号）仍是约 1px 位移，已重录并在 backlog 留最小复现方案。安卓基线 1,293/110 → 1,269/108 | ADR-ARCH-254 |
| `v2CacheHit` 在不可证明时返回 `"—"`，三个调用点靠 `takeUnless { it == "—" \|\| it == "不可得" }` 判断「有没有比例」——占位符一改就静默失效 | 改成返回 `String?`（null = 算不出），「画成什么样」归调用点；新增 `V2_METRIC_UNAVAILABLE = "—"` 常量给指标格。`ui/details/V2DetailListHeader.kt` 中文基线归零。安卓基线 1,269/108 → 1,267/107 | ADR-ARCH-255 |
| `quotaValueLabel` 直接返回中文句子，`V2ProviderCard` 靠 `startsWith("可用 ")` / `removePrefix("可用 ")` 从渲染结果里拆次级标签——英文界面下两个判断同时失效 | 收成 `QuotaValueText`（Available/Used/UsedOfLimit/Limit/Unlimited/Unknown）+ `QuotaAmount(number, unit, currency)`；判断只看 kind，「可用」与单位都进资源（单位是模板一部分，不是空格开头后缀）。15+3 条测试改成断言语义，`V2QuotaHeadlinePresentationTest` 重写成纯语义 + 源码断言。中文输出逐字未变，截图 0 失败。安卓基线 1,267/107 → 1,252/106 | ADR-ARCH-256 |
| `quotaRecoveryGuidance` 是 12 条中文句子的 `when (reasonCode)`，测试只能断言「包含某几个词」，未知码回不回显也埋在字符串里 | 归一成 `QuotaRecoveryGuide`（11 档）+ `render(res)`；测试改断言档位（未知码必须落 Default、实验性同意/余额各有自己的档）。同文件余 3 条（更新于 X、两处未知）留给下一批。安卓基线 1,252/106 → 1,241/106 | ADR-ARCH-257 |
| `quotaFullTimestamp` / `quotaCacheTimestamp` / `v2RelativeReset` 三个纯函数在解析失败时各自返回「未知」，界面用词焊在计算里 | 三个都改成可空（null = 算不出来），「未知」由调用点用 `common_unknown` 渲染；`v2RelativeReset` 顺带能区分「解析失败」与「已到期」。`test:frontend` 那条重置文案断言改成「先解析成 resetsAt 再拼」。安卓基线 1,241/106 → 1,239/106 | ADR-ARCH-258 |
| `quotaWindowAccessibilityDescription` 把 6 段拼成一句中文，测试断言整句（语序、连接词、分隔符全钉死） | 拆成 `quotaWindowAccessibilityParts`（纯逻辑：念什么、什么顺序、何时省略）+ `…Description(..., res)`（「更新于 X」与分隔符走资源）；测试改断言片段列表。**`LedgerQuotaCardLogic.kt` 中文基线 26 → 0**，安卓文件数 106 → 105 | ADR-ARCH-259 |
| 活动节律 34 条中文：失败四句、星期名（单字）、`M月d日` 日期格式、读屏「有用量的时段：…」整句 | 失败/状态走 `render(res)`；星期名改成 7 条资源 + `weekdayLabel(day,res)`，`"周"+标签` 改成整句模板（英文下不会变成「周Mon」）；日期格式从资源读；读屏拆成 `rhythmHourUsage`（纯逻辑）+ 模板拼接。该文件 34 → 15。安卓基线 1,238/105 → 1,219/105 | ADR-ARCH-260 |
| 活动节律余 15 条几乎全是「固定字 + 变量」拼接（`按$title`、`另有 N 个$title`、`最忙 …`）与一个 129 字的 `const val` 说明 | 全部改成 `%N$s` 模板，`RHYTHM_CLOUD_LIMIT_NOTE` 常量换成资源；「Agent」作为技术名词保留字面量（数据 vs 文案的分界）。**`V2RhythmSection.kt` 34 → 0**，安卓文件数 105 → 104 | ADR-ARCH-261 |
| 维度页 58 条中文（失败态、说明句、会话排行、账号用量、Context 构成） | 第一批 21 条进资源：失败四句走 `render(res)`、保留期与日期格式改从资源取、三种维度说明句改模板、「账号数据」这个**分支判断用的词**也进资源。**同批发现离线编译看不见缺键**：脚本的 `R` 桩从源码生成，写错键名也「存在」，只有 `android:verify` 才会报 `Unresolved reference`。该文件 58 → 37。安卓基线 1,204/104 → 1,183/104 | ADR-ARCH-262 |
| 维度页余 37 条：账号用量、Context 构成、成本三态、会话/账号读屏句；`contextSlices()` 把中文标签当数据带着走 | `ContextSlice` 改成 `kind` 枚举 + `render(res)`；其余走模板；成本三态按 `cost == null` / `masked` 取资源不再比较中文；记下「`semantics { }` 里不能调 `stringResource`」的坑。**`V2DimensionsSection.kt` 58 → 0**，安卓文件数 104 → 103 | ADR-ARCH-263 |
| `v2ComparisonLabel` 把 `window.kind` 映射成五句中文；`v2QuotaAbsolute` 有 4 条中文但**全仓零调用方** | 对比标签改成 `ComparisonKindText` + `render(res)`（`future-kind` 必须落 None 作为契约）；直接删掉 `v2QuotaAbsolute`（零调用方的导出函数会让人以为还有第二条格式化路径）。该文件 11 → 4，余下 `v2FormatPercent`/`v2ShortDateTime`/`v2ResetLabel` 共 4 条。安卓基线 1,146/103 → 1,139/103 | ADR-ARCH-264 |
| `v2ResetLabel` 把「重置 X / 重置时间未知」钉在纯函数里，9 处调用共用同一句 | 改成 `v2ResetLabel(value, res)`，9 个调用点机械补 `res`；**没有**为它拆语义类型——判断标准写成规矩：只有「渲染结果被当条件」或「同一份数据多种说法」才拆类型。`V2Formatters.kt` 4 → 2（余 `v2FormatPercent` 与 `v2ShortDateTime`，后者的「未知」有 22 个调用点）。安卓基线 1,139/103 → 1,137/103 | ADR-ARCH-265 |
| 「我的 › 待机屏」设置页 17 条中文（分区眼标、预览、外观/防残影/常亮三组说明） | 12 条新键 + 4 条复用（`me_appearance`/`me_refresh`/`settings_open_fullscreen`——同一动作不抄第二份）；**`V2MeStandby.kt` 17 → 0**，安卓文件数 103 → 102 | ADR-ARCH-266 |
| `TokenDisplayMode.label` 被 15 处直接读；批量替换会被另外三个共用 `label` 的枚举污染（298 那次已回滚） | 按「先解连锁点」的顺序重做：先给 `tokenModeToggle`（Modifier 扩展、无 `Resources`）加 `currentLabel`/`nextLabel` 参数 → 再逐处换 `renderLabel(res)` → 最后删枚举字段，编译器指漏网。测试改成断言 `strings.xml` 含「含缓存」。4 个预览补 locale 后重录（像素一致），3 个 ambient 抖动重录。`LedgerUiLogic.kt` 4 → 2，安卓基线 1,120/102 → 1,118/102 | ADR-ARCH-267 |
| `ModelMetricMode.label` 是零读取的死字段（指标名早已进资源）；`ReportMetricMode.label` 只有一处读屏在用 | 删掉死字段（2 条中文消失）；`ReportMetricMode` 改 `renderLabel(res)`，注意那句话在 `remember { }` 里拼、不能调 composable，先把词提到 lambda 外；三处测试改断言 `storedValue`。12 个 `ChartQuotaControl*` 预览补 locale 后重录（像素一致）。`V2ModelDistributionCard.kt` 清零，安卓基线 1,118/102 → 1,114/101 | ADR-ARCH-268 |
| `v2FormatPercent` 的「基线缺失」在纯函数里；同时发现 `ChartFormatters` 包装对象**全仓零引用** | 删掉零引用对象（连带删掉一个调用点），`v2FormatPercent(value, res)` 走 `comparison_baseline_missing`，5 处补 `Resources`（`V2WidgetPreviewCard` 用内联规避 `res` 撞包名）。`V2Formatters` 2 → 1，安卓基线 1,114/101 → 1,113/101 | ADR-ARCH-269 |
| 控件层 11 条中文：自定义范围、切换到 X、X 视图/X 币种（选中态 9 处在 `semantics { }` 里，留待统一做） | 7 条进 `range_*`/`controls_*`，后缀类整句模板不拼接。2 个范围控件预览补 locale 后重录（像素一致）。`V2RangeSelector` 7→4、`V2SegmentedControls` 4→2，安卓基线 1,113/101 → 1,108/101 | ADR-ARCH-270 |
| 日期占位「未选择」（3 处）与自定义范围弹窗的「开始：X / 结束：Y」 | 进 `common_unselected`/`range_start`/`range_end`；**选中态 9 处刻意没迁**——全在 `semantics { stateDescription }` 里，要迁得先在 4 个 composable 插局部量，实测插错位置后回滚，与 `v2ShortDateTime` 的 9 处合并成一个「非 composable 文案」专项。`V2SingleDayDialog` 4→3、`V2CustomRangeDialog` 10→8，安卓基线 1,108/101 → 1,105/101 | ADR-ARCH-271 |
| 选中态「已选择/未选择」6 处都在 `semantics { stateDescription }` 里（非 composable），上一轮插错锚点被回滚 | 在每个包含它的 composable 里先把两个词算成局部量（锚点选 `forEach` 首行/`val` 声明，不选多处出现的 `Box(`）；`V2RangeSelector` 4→0、`V2SegmentedControls` 2→0，两个文件从基线移除，安卓文件数 101 → 99。`SharePosterUi` 剩 2 处归海报批次 | ADR-ARCH-272 |
| 五个文件各剩 1 条中文（导航「切换到 X」×2、空态「查看接入步骤」、日历「N 月」、摆件「等待可验证的看板快照」） | 4 条资源；两个导航项在 `semantics { }` 里先把 `switchLabel` 算成局部量。**「N 月」一条牵动 16 张预览**（它们缺 `locale`，回落到英文），补 locale 后重录逐张与旧图一致。安卓基线 1,097/99 → 1,092/94（五个文件同时清零） | ADR-ARCH-274 |
| 热力图 18 条中文：星期名（第二次出现）、两张读屏描述、选中浮层 4 条、色阶图例 5 条 | 星期名复用 `rhythm_weekday_*`、「少/多」复用 `chart_legend_*`，其余 9 条新建 `heatmap_*`；0 张预览需要重录（日历预览在上批已补 locale）。`HeatmapCanvas.kt` 整文件清零，安卓基线 1,092/94 → 1,074/93 | ADR-ARCH-275 |
| 额度页骨架 19 条（分区标题、四种状态卡、历史分组展开态与读屏、129 字的匀速线常量） | 19 条进 `quota_*`；`QUOTA_PACE_NOTE` 常量换成资源（常量=不可翻译）；`semantics` 里三句先算局部量。踩到两个资源机制坑：**键名撞车**（`quota_observed_at` 已存在，新键改 `quota_last_observed_at`）、**英文撇号必须转义**（`window\'s`）。3 个预览补 locale 后重录（像素一致）。安卓基线 1,074/93 → 1,055/92 | ADR-ARCH-276 |
| `v2DashboardTopStatusText` 返回 8 句中文，只有 1 个生产调用点却有 8 条 JVM 句子断言 | 收成 `V2TopStatus`（Loading/RefreshingSnapshot(at)/Refreshing/Error(text)/OfflineSnapshot(at)/Stale/Compat）+ `render(res)`；快照时间作为数据留在语义里，时区契约反而更明确。`V2AtomicComponents.kt` 7 → 0，安卓基线 1,055/92 → 1,048/91 | ADR-ARCH-277 |
| 日历两个小文件 6 条（当天复盘标题/返回原视图/计数、查看某一天/取消/查看当天） | 4 条新键 + 2 条复用（「取消」→ `me_cancel`、「查看当天」→ `heatmap_open_day`）。两个文件从基线移除，安卓基线 1,048/91 → 1,042/89（累计 −606 条 / −36 文件，17 个文件整份归零） | ADR-ARCH-278 |
| 主卡三件套（胶囊三种说法、趋势入口、副行）是「纯函数返回一句话」，测试只能断句子 | 收成语义 + `render(res)`：`HeroChangeCapsule(kind, percentText, arrowUp)` / `HeroTrendAction(peak)` / `HeroTokenSubline(mode, first, second)`；百分比与两个数留作数据。断言语义后副行从 `startsWith("有效 ")` 变成直接断 `mode`。三格槽位（标签+数值+备注）留作下一批，文件 23 → 15 | ADR-ARCH-279 |
| 三格固定槽位把「标签+数值+单位+备注」拼成三个字符串（15 条） | `TodaySecondaryMetric(slot, value, unit, notes)` + `labelText/valueText/noteText(res)`；`provenStreakNote` 改返回 `Streak(count, openEnded)`。截图门禁抓到真回归（漏掉「差值为 0 不写」→ 多一行 `0 小时`、20 张预览位移）。顺手把 `text == "0.0%"` 这种「渲染结果当条件」改成 `abs(percent) < 0.05`。文件 15 → 0，安卓 89 → 88 文件、1,034 → 1,019 条 | ADR-ARCH-280 |
| `v2ShortDateTime` 解析失败返回中文「未知」——最后一处把文案埋进格式化器 | 改成 `String?` + `(value, res)` 重载，16 个调用点全部显式传 `Resources`（不加默认参数，否则「哪一处说未知」又不可见）；`v2TopStatus` 保留 nullable 形式（时间戳当数据）。踩到 `res` 撞包名（第四次）。契约测试锚点同步。`V2Formatters.kt` 1 → 0，安卓 88 → 87 文件、1,019 → 1,018 条 | ADR-ARCH-281 |
| 待机额度组件 20 条（三态词、`更新于` 两式三处、`未同步不代表 0%` 三份、额度标签/空态/隐藏计数） | 13 条进 `ambient_quota_*`；全部 composable 上下文，直接用 `stringResource`。`未同步不代表 0%` 收成一个键。文件 20 → 0，安卓 87 → 86 文件、1,018 → 998 条 | ADR-ARCH-282 |
| 待机组件 15 条（同期、两组页脚三格、周期图例、活跃度、新鲜度、看板时效、额度未同步/缓存说明） | 全部 composable 上下文用 `stringResource`；复用 `hero_metric_records`/`hero_metric_cache_reuse`。按 ADR-ARCH-283 完整走了一遍：validate → 只两个 pulse 预览红 → 补 `locale` → update → 人工看图 → 删旧金图 → 344/0。文件 33 → 18，安卓 998 → 983 条 | ADR-ARCH-284 |
| 待机组件 8 条读屏文案（主数字、曲线三段、对比表三行、今日一句、两处字标） | 全部先算成局部量再进 `semantics`；曲线三段的前导「，」留在模板里；对比表 `Triple` 首元素改成 `@StringRes Int`。文件 18 → 5，安卓 983 → 970 条 | ADR-ARCH-285 |
| 待机节奏标签、`待同步`、日期格式（4 条，`ambientCadenceLabel` 6 个调用点） | `(profile, res)` / `(state, res)` 重载；日期改成「模式串进资源 + 按 `LocalConfiguration` 的 Locale 格式化」。第一版用 `Locale.getDefault()` **13 张预览全红**（JVM 默认值不跟配置），改用配置 Locale 后 12 张逐像素一致；glance 那张因「待同步」走资源需要 `locale`，按流程重录一张金图。文件 5 → 1，安卓 970 → 966 条 | ADR-ARCH-286 |
| `DeltaPresentation(label, tone)` 把三种说法与百分比混在一个字段里；`ambientDirectionalDelta` 靠 `label == "本期新增"` 猜箭头 | 拆成 `(kind, percentText, tone)` + `render(res)` + `arrow()`，箭头只看种类与首字符；6 处断言改断 `kind`/`percentText`。`V2AmbientComponents` 1 → 0（整份归零），`LedgerTrendLogic` 19 → 16，安卓 966/86 → 962/85 | ADR-ARCH-287 |
| 摆件五档三组文案（名称 / 摘要 / 墨水屏摘要，15 条） | 枚举字段换 `@StringRes` 键（保持无 Compose / 无 Resources 依赖），渲染留在 UI 层；`V2WidgetPreviewCard` 的读屏句也进资源。**离线 R 桩 id 全为 0**，所以 JVM 断言去掉 id 数值检查，「五档墨水屏摘要两两不同」搬进 `frontend-contracts` 读 XML 文本（330 → 331）。`AmbientMode` 22 → 7，安卓 962/85 → 944/85 | ADR-ARCH-288 |
| 墨水日报 12 条（报头、同期对比、额度、12 周活跃度、今日一句两式、出处行、日期格式两套版式） | 4 条复用既有键 + 5 条新键；日期沿用「模式串进资源 + 配置 Locale」，0 张预览需要重录。**同时定下界线**：`DailyQuote` 的 24 条引文与出处属于内容（与壁纸 43 条同级，待产品拍板），安卓基线不追 0。文件 12 → 0，安卓 944/85 → 932/84 | ADR-ARCH-289 |
| 挂件预览卡 21 条（缩略刷新说明、彩屏/墨水屏与其读屏、日期模式串、报头、三处额度空态、快照/切换提示、页脚三格、两处「另有 N 个」、两种百分比写法） | 5 条复用既有键 + 12 条 `widget_*`；「另有 N 个订阅来源」与「另有 N 个额度窗口」**不合并**（数的东西不同）；`0%` 统一写 `%%`（aapt2 规则），重跑截图逐像素不变。文件 22 → 1，安卓 932 → 911 条 | ADR-ARCH-290 |
| 挂件样式 5 档与主题 3 档的名称+说明（16 条），外加配置页「固定为 X」一句 | 枚举字段换 `@StringRes`（与摆件五档同一手法），配置页用 `stringResource` 渲染；引号留在模板里。`WidgetRange.label` 因与 8 处字符串拼接耦合，单独留批。`WidgetModel` 29 → 13、`WidgetConfigureActivity` 16 → 15，安卓 911 → 894 条 | ADR-ARCH-291 |
| 挂件卡 31 条（空态、尺寸提示、+N 来源、三处用量/费用/更新时间、订阅额度、三句长提示） | 加 `@Composable widgetString(...)` 小壳统一取资源；`"${range} ${tokens}"` 这类拼接全部改成模板（拼接是 i18n 最易错位处）。`WidgetRange.label` 因耦合 `WidgetLayout` 两个读屏构造器，留下批。文件整份归零，安卓 894/84 → 863/83 | ADR-ARCH-292 |
| 币种叫法（美元/人民币，5 个调用点） | `label` → `@StringRes labelRes`；同时拆掉 `fromStored` 里「拿本地化文案当持久化键」的那一支（写入口只写 code，从未命中；换语言会错配）。`LedgerFormatting` 26 → 24，安卓 863 → 861 条 | ADR-ARCH-293 |
| 路由页状态文案 17 条（登录/读取/未部署/过期/格式/不可用/三种空态 + 实时/离线/未开启/失败/读取中 + 失败后缀） | 两个纯函数加 `res`，句子与后缀都改成占位符模板。11 张预览按 locale 流程处理：补 `locale` → `update` → 8 张逐像素一致、4 张仅字形回退 → 删旧图，344/0。`ago()` 因与壁纸共用且需 plurals 留下批。`V2RoutingSection` 46 → 21，安卓 861 → 836 条 | ADR-ARCH-294 |
| 路由页统计三格、最近调用、查看接入步骤、六个阶段词、尝试链四项（15 条） | 两个纯函数各加 `res`（各 1 个调用点）；**「跳过/拒绝/失败」键里不写前导空格**（aapt2 会削，第二次踩），分隔符由代码给。`V2RoutingSection` 21 → 6，安卓 836 → 821 条 | ADR-ARCH-295 |
| 分享版式五档的 10 条名称与说明 + 4 句以版式名开头的读屏/尺寸句 | `@StringRes labelRes/descriptionRes`；四处插值句改成带占位符的模板（中文前缀，英文可能是后缀，拼不得）。`ShareSummary` 58 → 48、`SharePosterUi` 32 → 29，安卓 821 → 808 条 | ADR-ARCH-296 |
| 分享面板 28 条（标题/副题、尺寸、读取中、全屏入口与关闭、选择布局、两组选中态、费用三句、生成/重试、通道说明、缩放手势、总结周期、自定义区间说明） | 五个 composable 各取 `shareRes` 统一取资源（本批 `semantics` 与 `Text` 混排，统一写法比逐个判断更稳）；`高清 W × H（比例）` 三个占位符。7 张分享预览按 locale 流程重录。`SharePosterUi` 29 → 1，安卓 808 → 780 条 | ADR-ARCH-297 |
| 计分板与手记两档海报的 13 条标签（有效 Token/较上期/本期高光/活跃 N 天/缓存复用率/缓存净节省/记录数/主力工具/主力模型/暂无可证明数据/个活跃日） | 两个 `draw*` 各加 `resources: Resources`，调用点传 `context.resources`；复用 `hero_metric_cache_reuse`/`hero_metric_records`。形参叫 `res` 第六次撞包名，改 `resources`。`drawJournal` 的「周报→周记」中文后缀替换留到 `ShareSummary` 那批。3 张 1080 海报导出图按流程重录。`SharePosterRenderer` 65 → 51，安卓 780 → 766 条 | ADR-ARCH-298 |
| 成就/结算单/信号三档海报的 24 条（连续·协作·记录、结算单标题与已结算、X总计、六行明细、输入/输出/缓存竖排三段等） | 三个 `draw*` 各加 `resources`；重复标签全部复用既有键，拼接全部改模板（信号三段是竖排，换序会读不通）。5 张 1080 导出图按流程重录。`SharePosterRenderer` 51 → 27，安卓 766 → 742 条 | ADR-ARCH-299 |
| 海报四处的 19 条（成就事实三格与竖排`天`、结算单记录标题与 IO 行、信号走带词、页脚含估算/费用已隐藏/生成于） | `brandFooter`（5 个调用点）与 `drawComposition` 各加 `resources`；页脚三个事实拆成三条资源。`SharePosterRenderer` 27 → 8（剩的就是「周报→周记」中文后缀替换，留给 `ShareSummary` 结构改造）。安卓 742 → 723 条 | ADR-ARCH-300 |
| 「纯逻辑要吐可翻译句子」与「JVM 单测拿不到 `Resources`」的死结（ADR-ARCH-301） | 新增 `TextLookup` 窄接口：生产 `ResourceTextLookup(res)` 转发 `getString`，测试 `MapTextLookup` 用 id→模板表（按序号代入、`%%` 还原、缺 id 抛异常）。零 Compose 依赖，断言仍是整句。JVM 测试类 88 → 89，文案基线 723 不变 | ADR-ARCH-302 |
| 离线 R 桩给所有资源键写 `const val = 0`，`MapTextLookup` 的键因此全部塌成一个 | 改成按名字排序的序号（`index + 1`）：不同键绝不碰撞、同一版本内稳定。这是「纯逻辑要吐可翻译句子」那批迁移的前置条件。89 个 JVM 测试类仍全绿 | ADR-ARCH-303 |
| `RangeKey` / `WidgetRange` 两个枚举的名称，以及 `WidgetLayout` 五个读屏构造器里的 8 条中文 | 先给纯函数铺 `TextLookup` 通道、最后切枚举；测试用 `rangeFixtures()`/`widgetFixtures()`；截图测试与两条契约锚点同步。`WidgetLayout` 整份归零。挂件 9 张金图按 locale 流程重录。安卓 723/83 → 696/81 | ADR-ARCH-304 |
| 隐藏费用开关三句（读屏描述、状态、动作名） | 三个纯函数收 `TextLookup`，四处 `semantics` 调用点先取通道；`RetiredWordingGuardTest` 的守卫从「扫 main 字面量」改为「两句扫 strings.xml、两句扫 main」，守卫没变弱只改对了地方。`LedgerFormatting` 24 → 18，安卓 696 → 690 条 | ADR-ARCH-305 |
| 分享海报六种周期的标题 | `buildShareSummary` 收必填 `look: TextLookup`（**不给默认值**，避免生产漏传时把崩溃藏起来）；11 个测试调用点传 `shareFixtures()`，其中一个截图 fixture 补 `@Composable`。`ShareSummary` 48 → 42，安卓 690 → 684 条 | ADR-ARCH-306 |
| 海报周期标签 15 条（六种区间写法 + 六条「来源截止不可得」兜底 + 中文日期） | 拆成六段区间模板 + 一个日期模板，**占位符序号由资源决定**（英文日期/区间顺序不同，调用点只管按语义传年月日）；`MapTextLookup` 按序号替换，天然对得上。中文渲染与旧金图逐字一致，0 张重录。`ShareSummary` 42 → 27，安卓 684 → 669 条 | ADR-ARCH-307 |
| 海报叙事 15 句 + 已同步账本两句 + `peakLabel`/`weekdayLabel` 的星期名与「进行中」 | 叙事全部模板化；通道一路传到 `sharePoint`/`heatmapPeakForRange`（这些字段在构建期算）；星期名**不复用**热力图单字键，另立 `share_weekday_*`。`ShareSummary` 27 → 1（剩「周报→周记」替换链，属结构改造），安卓 669 → 643 条 | ADR-ARCH-308 |
| 引导页四步的标题、说明与动作名（21 条） | `v2OnboardingSteps` 与四个 `*Step` 收 `TextLookup`，两处调用点传资源通道、测试传 `onboardingFixtures()`（仍断言整句）。4 张首次引导金图补 locale 后重录，**逐像素一致**。文件整份归零，安卓 643/81 → 622/80 | ADR-ARCH-309 |
| `LedgerAppearance` 三档名称（深色/浅色/E-ink，5 个调用点） | `label` → `@StringRes labelRes`，调用点改 `stringResource`。这是「四个枚举共用 `label`」清单的最后一员。`LedgerUiLogic` 2 → 0，安卓 622/80 → 620/79 | ADR-ARCH-310 |
| 看板主屏 20 条（错误态两句、筛选空态三句、明细空态两套、主要来源、返回原查询、缓存日历提示、加载两句、空数据说明两段） | 全部 `stringResource`，刷新/重试复用 `common_refreshing`/`me_refresh`/`common_retry`；空态分支改成「取哪个键」，契约断言的锚点同步。踩坑：拼接只改前半句会留残料、「`common_loading` 撞键」。`LedgerDashboardV2Screen` 22 → 1，安卓 620 → 599 条 | ADR-ARCH-311 |
| 明细页聚合粒度四条（云端小时聚合/日志聚合/逐次请求/聚合明细） | `detailGranularityLabel` 收 `TextLookup`：「粒度是协议值、叫法是文案」落实成键映射；5 处测试传 `granularityFixtures()`。`entityKindLabel` 因耦合 `v2TopBarSubtitle`（纯函数 + 9 个测试调用点）**刻意留下批**。`LedgerFormatting` 18 → 14，安卓 599 → 595 条 | ADR-ARCH-312 |
| 手记版式标题靠 `title.replace("周报","周记")…` 的中文后缀替换 | `ShareSummary` 新增 `journalTitle`，由五个独立键取；替换链删除，渲染器整份归零。替身缺键会大声失败，当场暴露了 `shareFixtures()` 的遗漏。`SharePosterRenderer` 8 → 0，安卓 595/79 → 587/78 | ADR-ARCH-313 |
| `AmbientModeTest` 里两条因「离线 R 桩 id 全为 0」而退化的弱断言 | ADR-ARCH-303 修好 R 桩后恢复：`summaryRes != einkSummaryRes`、`einkSummaryRes`/`labelRes` 各自去重等于档数。修好基础设施之后要回头把被压弱的断言补回来 | ADR-ARCH-314 |
| 明细「N 条记录」与看板加载两句读屏 | 两个纯函数收 `look`，3 个调用点传资源通道、7 处测试传 `formattingFixtures()`。剩 11 条属「格式化器要换返回值」的专项。`LedgerFormatting` 14 → 11，安卓 587 → 584 条 | ADR-ARCH-315 |
| 每日金额标签 5 条（已隐藏、不可得、元/美元、不足0.01、偏好预算句） | `dailyAmountLabel`/`recentDailyActivityRows` 收 `look`；`不可得` 复用 `common_unavailable`（新加重复键被 aapt2 挡住）。3 张每日费用金图补 locale 后重录、逐像素一致。`LedgerFormatting` 11 → 6，安卓 584 → 579 条 | ADR-ARCH-316 |
| 日历 16 条「为什么不可信」的说明 + 指标不可得三条 | **改存 `@StringRes` id**（不是传通道）：无参数、不拼接，纯逻辑只需知道「哪一种失败」，15 个测试调用点一个没改；渲染留在两个视图点。`DashboardUiError` 那条错误管线暂不动。`InsightCalendar` 16 → 0、`HeatmapMetric` 10 → 7，安卓 579/78 → 558/77 | ADR-ARCH-317 |
| 周期对比的四组说法（今日 vs 昨日 / 较昨日同期 …，8 条） | `ComparisonKindPresentation` 两个字段换 `@StringRes`；`heroBaselineCaption` 返回 `Int?`，`HeroMetricNote.Baseline` 也改存 id；5 处测试断言改断键。`LedgerTrendLogic` 16 → 8，安卓 558 → 550 条 | ADR-ARCH-318 |
| 首次引导 15 条（进度条读屏、稍后再说、标题与说明、完成/进入看板、脚注、四档状态词、检查中、小组件对话框标题） | 全部 `stringResource`，两处带参数的拼成模板；小组件对话框标题复用 `onboarding_widget_title`。文件整份归零，安卓 550/77 → 535/76 | ADR-ARCH-319 |
| `(P)` 旧侧栏/设置导航样式簇（`.app-sidebar`、`.sidebar-*`、`.nav-sub-item`、`.settings-nav-shell*`、`.settings-nav-group*`） | 按「选择器含死类名就整条删」清理：`index.css` 9,321 → 8,778 行（66 块 / 约 578 行）；保留 `.sidebar-status-dot`、`.settings-nav*` 等活着的。三条守死代码的断言同步删改（把「侧栏紧凑布局」改成只守 `sr-only` 说明与 `aria-describedby`）。Playwright 双引擎四视口走查 0 错误。 | ADR-ARCH-320 |
| `VALUE_UNAVAILABLE` 专项第一步：加 `...OrNull` 兼容层 | 五个格式化函数各拆出 `...OrNull`，旧函数变成 `orNull(...) ?: VALUE_UNAVAILABLE`——行为零变化、89 个 JVM 测试类与截图全绿。后续每批迁一个域的调用点，全迁完再删常量 | ADR-ARCH-321 |
| 「不可得」专项第 2 步：占比域四个调用点 | `v2Share`/`v2CacheHit`/`modelCostShare`/海报构成条改用 `formatSharePercentOrNull`；不可得要么回退到 `—` 符号，要么落到已有的 `ModelCostShare.Unavailable` 分支，**不再靠渲染字符串判断**。全门禁绿、0 张金图重录 | ADR-ARCH-322 |
| 「不可得」专项第 3 步：变化率/金额展示/内部三处 | `formatChangePercent` 两处改 `OrNull`（胶囊缺值落回 `Missing` 语义）；`v2FormatMoney`/`v2SignedMoney` 用 `Context` 就地渲染 `common_unavailable`；`dailyAmountLabel` 缺值复用已有 `unavailable` 标签；契约断言同步。剩 `CurrencyUnit.format`、`formatCny`、`formatNetSavedCny`、`HeatmapValueFormat.format` 四个跨语义点 | ADR-ARCH-323 |
| 「不可得」专项第 4 步：海报净节省 | 新增 `formatNetSavedCnyOrNull`，渲染器两处缺值改用 `resources.getString(common_unavailable)`（渲染器本来就有 resources，不必传通道）；契约断言跟随出口。剩 `CurrencyUnit.format`、`formatCny`、`HeatmapValueFormat.format` 三处 | ADR-ARCH-324 |
| 「不可得」专项第 5 步：小组件金额 6 处 | 新增 `formatCnyOrNull`；`WidgetModeCards` 5 处用 `widgetString(common_unavailable)` 兜底、`WidgetLayout` 1 处用 `look`；踩到「同包不需要 import」。剩 `QuickTileContent`×2、`CurrencyUnit.format`×2、`HeatmapValueFormat.format`×1 | ADR-ARCH-325 |
| 日历热力指标 6 条 + 月摘要/日节点读屏路径 | 枚举走 `@StringRes`、带参数的月摘要走 `TextLookup`；`HeatmapValueFormat.format`/`dayAccessibilityLabel`/`monthAccessibilitySummary` 收 `look`。踩到 `%,d` 千分位属于数字不属于句子（改 `%1$s` + `formatInteger`）。2 张日历金图重录、逐像素一致。安卓 535/76 → 519/75 | ADR-ARCH-326 |
| 快速设置磁贴 13 条 | `quickTileContent`/`noData`/`costSpoken` 收 `look`，服务传资源通道、14 处测试传 `tileFixtures()`；`formatCny` 两处改 `OrNull`。踩到同包 import、`%%` 转义、**正则找右括号会炸**（改写跳过字符串的括号匹配）。2 张金图重录、逐像素一致。安卓 519/75 → 507/75 | ADR-ARCH-327 |
| 「不可得」专项第 6 步：趋势表与滑动读屏 + 三处 UI | `CurrencyUnit.format` 返回 `String?`；`trendTableValue`/`formatScrubAccessibilityDescription` 收 `look`；三个 UI 文件改用 `context.getString(common_unavailable)`，不再 import 常量。契约两条锚点同步。 | ADR-ARCH-328 |
| 「不可得」专项收尾：生产调用点已归零 | 7 个兼容包装**只剩 88 处测试调用**，两个常量仍服务它们与 `formatCompact`/`formatWidgetChangePercent`。决定保留兼容层并写进 KDoc（新代码一律 `...OrNull`），并留下「整体搬到 `src/test/`」的现成路径。安卓基线 507/75 → 503/75 | ADR-ARCH-329 |
| 路由舞台 7 条（舞台读屏摘要、网关标题、未连接、更多） | `stageSummary` 收 `TextLookup`（纯函数、产出进 `clearAndSetSemantics`），其余用 `stringResource`；`Agent X`/`返回 X` 留待 `<plurals>` 一起做。`V2RoutingStage` 16 → 9，安卓 503 → 496 条 | ADR-ARCH-330 |
| 趋势画布 14 条（峰值/平滑/数据点读屏摘要、整天数据、来源、明细、较上期、记录数、有效/费用） | 复用文件里已有的 `look`；`平滑 X 曲线图，当前期` 与 `个数据点` 是**中缀片段**，键里不写首尾空格（aapt2 会削），空格留在调用点。文件整份归零，安卓 496/75 → 482/74。契约一条锚点同步 | ADR-ARCH-331 |
| 日历卡 10 条（标题、两处图标动作名、七个星期首字） | 标题与动作进资源；星期首字**复用 `rhythm_weekday_*`** 不新建键。顺序契约锚点换成资源键（顺序本身没变）。2 张金图重录、逐像素一致。文件整份归零，安卓 482/74 → 472/73 | ADR-ARCH-332 |
| 挂件配置页 15 条（标题、兼容提示、四个分区标题与说明、来源选项、两个开关、取消/保存） | 整页 Compose，一次进资源；踩到多参数组件批量替换留下 `,,`。契约一条锚点换成资源键。文件整份归零，安卓 472/73 → 457/72 | ADR-ARCH-333 |
| 导航三枚举 11 条（一级目的地、子页、今日回顾动作） | 先给纯函数 `v2TopBarTitle` 收 `look`，再切三个枚举，最后补 8 个 UI 落点与 6 处测试/夹具；`observeChoiceBounds` 的 key 改用 `labelRes`。踩到「漏写资源键时 verify 绿、只有截图编译报错」。文件整份归零，安卓 457/72 → 445/71 | ADR-ARCH-334 |
| 额度墙 10 条（两种视图名、切换/当前视图读屏三句、标题、两种来源计数句、空态两句） | 全部 `res.getString` + 模板；空态复用 `ambient_quota_empty`/`ambient_quota_unsynced_note`。「当前视图」与「下一步」拆成两个键（陈述 ≠ 动作）。两条契约断言同步。文件整份归零，安卓 445/71 → 435/70 | ADR-ARCH-335 |
| 挂件路由行 11 条（读取中/未同步/未部署/登录过期/在线空闲两种/四种结果句） | `widgetRoutingLine` 收 `look`；七档状态各一条模板（四种结果句**不合并**：英文语序与「谁」的取值不同）。3 张额度条金图重录并人工看图。文件整份归零，安卓 435/70 → 424/69 | ADR-ARCH-336 |
| 挂件额度条 6 条（数值两档、读屏整句、重置不可用、更新于、+N 个窗口） | 只迁「渲染时才需要」的三处函数，调用点全在渲染侧；**存储层一行没动**。`formatQuotaBarReset`/`resetText` 留给数据模型改造（改成 `resetAtMillis`）。`WidgetQuotaBars` 15 → 9、`TokenLedgerWidget` 14 → 13，安卓 424/69 → 415/69 | ADR-ARCH-337 |
| 额度条重置倒计时 6 条 | `WidgetQuotaBarRow.resetText` → `resetAtMillis`（**存时刻，渲染时再落字**），`formatQuotaBarReset` 收 `look`。三次尝试的经验：①两个同名 `resetText` 只动一个 ②测试不能写固定 epoch ③还要留 30 秒余量避开分钟边界。`WidgetQuotaBars` 7 → 1，安卓 415/69 → 409/69 | ADR-ARCH-338 |
| 用量拆分卡 13 条 + 两个枚举 9 条（维度、指标、摘要三段、空态、收起/查看全部） | 枚举换 `@StringRes`（`记录数`/`费用` 复用既有键）；摘要拆三条模板、前导「 · 」留在模板里。2 张拆分预览重录并人工看图。`V2UsageSplitCard` 13 → 1、`UsageSplit` 9 → 4，安卓 409/69 → 392/69 | ADR-ARCH-339 |
| 挂件状态词 5 条 + provider 整句读屏 + 额度周期/重置不可用，环形空态与启动器截图 67 个 `@Preview` 补 `locale` | 先补测试替身键再改主代码；另立 `widget_provider_available_a11y` 与 `widget_quota_unsynced_a11y` 避免共用键改文案；删除无调用点的 `providerCaption`。`WidgetCycling` 10 → 2、`TokenLedgerWidget` 13 → 11、`WidgetGraphics` 归零，安卓 392/69 → 381/68 | ADR-ARCH-340 |
| 主挂件 11 条：三句尺寸提示、`+N 来源`、登录/无数据两态标题副标题，并删除零调用点的 `quotaFooterText` | 分号写进模板；`+N 来源` 合并一个键但不同于 `widget_hidden_sources`；无数据副标题与既有 `widget_open_app_to_sync` 差字，另立键。文案逐字未变所以截图零重录。`TokenLedgerWidget` 11 → 0（归零），安卓 381/68 → 370/67 | ADR-ARCH-341 |
| `WidgetQuotaProvider.resetText` 换成 `resetAtMillis`，缓存层不再拼倒计时；三句倒计时模板入资源 | 与 ADR-338 同构：字段同批改、`formatResetCountdown` 收 `look`、渲染点现算。测试断言与具体分钟解耦。`WidgetModel` 10 → 7，安卓 370/67 → 367/67，截图零重录 | ADR-ARCH-342 |
| 三个挂件字段的 `freshnessText` 换成 `freshnessAtMillis`，相对时间在渲染时算；路由 live 的 `formatRoutingAgo` 跟着收通道 | 五句模板入资源、`widgetFreshnessText` 作唯一渲染入口；`primaryWindowFreshnessText` 退化成返回时刻。离线 R 桩 id 要按源码里出现过的键排序反查，13 份夹具整批补键。`WidgetCycling` 归零、`WidgetModel` 7 → 3，安卓 367/67 → 360/65 | ADR-ARCH-343 |
| 筛选面板 9 条：标题、作用范围说明、设备/工具/模型分节、清除、完成、全部设备、横向查看更多 | 设备/模型/完成/全部设备复用既有键；`v2FilterOptions` 不是 composable，改成收 `allMachinesLabel` 参数而不加默认值；契约测试锚点同步。`V2FilterControls` 9 → 0（归零），安卓 360/65 → 351/64 | ADR-ARCH-344 |
| 路由舞台 9 条：五个节点状态词、`Idle` 两分支、摘要两段分句 | `routingTargetStatus` 收 `look`、「失败」与「返回 N」复用既有键；分句前导「；」写进模板。`V2RoutingStage` 9 → 0（归零），安卓 351/64 → 342/63，截图零重录 | ADR-ARCH-345 |
| 路由 live 模型 18 条：四组空态/状态、在线离线两句、四种行文本、读屏整句 | `look` 已在签名里，只做字面量替换；「在线」在字尾被模板吞掉的错误被单测当场拦住。`RoutingLiveWidgetModel` 18 → 0（归零）、`RoutingLiveWidget` 9 → 8，安卓 342/63 → 323/62，截图零重录 | ADR-ARCH-346 |
| 路由 live 挂件 8 条：登录/尺寸两极、卡片标题、暂无请求、已切换徽标 | 7 条就近换 `liveLook`、四级复用既有键；位图里的「网关」留给 `RoutingFrameRenderer` 加参数那一批。`RoutingLiveWidget` 8 → 1，安卓 323/62 → 316/62，截图零重录 | ADR-ARCH-347 |
| 位图渲染器里的「网关」：`render`/`draw` 各加一个 `gatewayLabel` 参数，渲染器不碰 `Resources` | 标签由调用方取资源传入，`remember` 的 key 带上它以免切语言后复用旧位图。`RoutingLiveWidget` 1 → 0（归零），安卓 316/62 → 315/61，截图零重录 | ADR-ARCH-348 |
| 额度同步协调器 8 条：两类 warning、两类 Unsynced 原因、四类失败分类 | 新增 `QuotaNotice` 枚举（九个值），`Available.warning`/`Unsynced`/`Unavailable` 都存原因、渲染侧取资源；协调器里不再有任何用户可见字符串。`QuotaSyncCoordinator` 8 → 0（归零）、`DashboardUiState` 2 → 1，安卓 315/61 → 305/60 | ADR-ARCH-349 |
| 自定义区间对话框 8 条：四条校验句、标题、应用、取消、未来日期提示 | 按钮/标题直接 `stringResource`；校验句在 `remember` 外先取 `Resources` 并加进 key。`V2CustomRangeDialog` 8 → 0（归零），安卓 305/60 → 297/59，截图零重录 | ADR-ARCH-350 |
| 额度进度条 7 条 + 两处「重置」前缀：匀速线读屏句、判断词、相对重置四档 | 两个纯函数收 `TextLookup`；「前缀 + 值」整句入模板而不是拼接；撞名的 `quota_pace_note` 改名 `quota_pace_a11y_note`。契约锚点同步。`V2QuotaProgressBar` 7 → 0（归零），安卓 297/59 → 290/58 | ADR-ARCH-351 |
| 日历摘要 7 条：卡片标题与三个指标名（纵向/横向两种排布各写一遍） | 标题复用 `entity_calendar_heading`；指标名先算局部量再复用，避免一次渲染调 6 次 `stringResource`。`V2CalendarSummary` 7 → 0（归零），安卓 290/58 → 283/57 | ADR-ARCH-352 |
| 日历表 7 条：标题、两条说明、费用/Token 两个模板、空态 | **先修根因**：`TextLookup` 改从 `LocalConfiguration` 重建的 Resources 取，与 `stringResource` 同源；再迁文案。三张预览补 `locale`，重录后与旧金图逐字节一致。`V2CalendarTable` 7 → 0（归零），安卓 283/57 → 276/56 | ADR-ARCH-353 |
| 顶栏 7 条：三个图标 `contentDescription`、进度条状态句、刷新按钮两态 | 二分定位出唯一迁不动的是 `Modifier.clickable` 的 `onClickLabel`（换 `LocalContext` 取法也红），其余 6 条入资源并保留 1 条字面量+理由。`V2TopBar` 7 → 1，安卓 276/56 → 270/56，截图零重录 | ADR-ARCH-354 |
| 氛围节奏 7 条：五种分桶标题与「昨日/上一周期」对比线名称 | `ambientRhythmSeries` 收 `TextLookup`，四个调用点在 `remember` 外建通道并加进 key；「选哪个说法」留代码、字面量入资源。`AmbientMode` 7 → 0（归零），安卓 270/56 → 263/55，截图零重录 | ADR-ARCH-355 |
| 看板查询摘要 5 条：设备/工具/模型/搜索四个分句与「全部设备」 | 四个分句入资源、全部设备复用 `nav_all_devices`；`、` 作为 `joinToString` 分隔符留在调用点。`AuditPresentation` 6 → 1，安卓 263/55 → 258/55，截图零重录 | ADR-ARCH-356 |
| 结构占比说明句 1 条（`sourceCostStructureLabel`） | 收 `look` 通道；两个占比先算成 `%.1f` 字符串，模板只留 `%N$s`（替身只认这一种）。`AuditPresentation` 1 → 0（归零），安卓 258/55 → 257/54，截图零重录 | ADR-ARCH-357 |
| 路由页 6 条：`ago()` 四档、页脚「最近：」、读屏「又一条：」 | 三个纯函数各收 `TextLookup`，`ANNOUNCE_AGAIN` 常量删除；行内「描述，N 秒前」先算成局部量再进 `clearAndSetSemantics`。`V2RoutingSection` 6 → 0（归零），安卓 257/54 → 251/53，截图零重录 | ADR-ARCH-358 |
| 额度摘要卡 5 条：读数中、无可绘制窗口、`%d% 可用`、`可用`、`onClickLabel` | 五条全部入资源；顺带修正 ADR-354 的推论——`onClickLabel` 改资源在别处是绿的，坑属于那一处预览。`V2QuotaSummaryCard` 5 → 0（归零），安卓 251/53 → 246/52，截图零重录 | ADR-ARCH-359 |
| 额度状态卡 5 条：`V2StableChoiceText` 的两个候选、传输状态行的读屏与可见句、刷新图标两态 | 全文件改用 `resources.getString`，`semantics` 里的句子先算好；测量用的候选文案一并换，避免英文环境按中文宽度占位。`V2QuotaStateCard` 5 → 0（归零），安卓 246/52 → 241/51，截图零重录 | ADR-ARCH-360 |
| 登录页结束段 5 条：三步引导列表（顶层 `val`）、步骤标题、隐私说明 | 顶层 `listOf(文案)` 改成 `v2LoginNextSteps(res)` 函数；预览补 `locale` 后重录，与旧金图逐字节一致。`V2LoginIntro` 5 → 0（归零），安卓 241/51 → 236/50 | ADR-ARCH-361 |
| 日历月摘要 5 条：两段覆盖说明、无可信数据句、日期段的单日/区间 | `dayRunsPhrase` 收 `look`；分号入模板、顿号留调用点；「日」这类量词随句子入资源。`InsightCalendarMonths` 5 → 0（归零），安卓 236/50 → 231/49，截图零重录 | ADR-ARCH-362 |
| 用量拆分 4 条「拆不出来」的原因：账号只在桌面、设备分布缺失、已按设备筛选、只有一台设备 | `SplitResult.Unavailable` 改存 `@StringRes reasonRes`，渲染侧 `stringResource` 取；四个常量保留同名指向资源 id。`UsageSplit` 4 → 0（归零），安卓 231/49 → 227/48，截图零重录 | ADR-ARCH-363 |
| 全屏节奏档 3 条：图例「本期」、角标「峰值 X」「当前 Y」 | 三句入资源；契约第 327 条守「图例只能在空态保护之后」，锚点同步改成 `stringResource` 以免守卫静默失效。`V2AmbientPulse` 3 → 0（归零），安卓 227/48 → 224/47，截图零重录 | ADR-ARCH-364 |
| 挂件卡片 4 条：缺值「不可用」、旧值后缀「… 历史」、状态词「历史数据」、截断「· +N 来源」 | 三条复用既有键，只有后缀与新分隔符两条新立（前导「 · 」与「；」不能共用）。`WidgetCardRows` 4 → 0（归零），安卓 224/47 → 220/46，截图零重录 | ADR-ARCH-365 |
| 额度分组名 3 条（需关注/可用/历史）与分组标题拼接 | 枚举换 `@StringRes labelRes`，标题改成 `%1$s · %2$d` 模板。`QuotaGrouping` 3 → 0（归零），安卓 220/46 → 217/45，截图零重录 | ADR-ARCH-366 |
| 分享失败 3 条恢复建议（无可用应用 / 拒绝授权 / 生成失败） | `sharePosterFailureMessage` 收 `TextLookup`（测试在 JVM 里跑，给 `Resources` 反而要造桩），调用点传 `ResourceTextLookup`。`SharePosterSharing` 4 → 1，安卓 217/45 → 214/45，截图零重录 | ADR-ARCH-367 |
| 详情行 4 条：`shortTime` 的三处「当前进度」兜底、`formatTimestamp` 的「未知」，并删除零调用点的 `formatTimestamp` | `shortTime` 收 `fallback` 参数、`"$time · $machineId"` 改模板。`LedgerTheme` 4 → 0（归零），安卓 214/45 → 210/44 | ADR-ARCH-368 |
| 趋势区 4 条：两条空态、一条上一周期不可得、一条擦洗读数 | `trendAvailabilityMessage` 收 `look`，五个调用点各建通道；`RetiredWordingGuardTest` 的样例从「源集」挪到「资源」而不是删断言。`LedgerTrendLogic` 4 → 0（归零），安卓 210/44 → 206/43 | ADR-ARCH-369 |
| 六处零散残留：设置页两句、屏幕常亮两种画法、末档「其他」、磁贴无数据读屏句、来源下钻兜底 | 三句复用既有键；`todaySourceRows` 收 `otherLabel` 参数并进 `remember` key；拆分卡的 `onClickLabel` 拿不到资源，宁可留 1 条也不降级读屏文案。五个文件归零，安卓 206/43 → 199/38 | ADR-ARCH-370 |
| 口径开关 4 句读屏文案：两种描述、状态、动作标签 | `tokenModeToggle` 收 `look`，11 个调用点各加通道；批量替换踩了命名参数、`displayedValue` 位置、契约锚点三处坑并逐条修好。`V2Modifiers` 4 → 0（归零），安卓 199/38 → 195/37 | ADR-ARCH-371 |
| 模型缓存片段 5 个名字（未命中输入/输出/读/写/合计） | 先确认它只被测试消费，但那 7 条测试守的是模型不变量，**不删**；`ModelCacheSegment` 改存 `@StringRes`。`ModelDistribution` 5 → 0（归零），安卓 195/37 → 190/36 | ADR-ARCH-372 |
| 预算通知 7 条：周期名、指标名、两条通知文案 | `BudgetNotification` 改存 `(key, providerLabel, level, percent, period, metric)`，句子在 `post()` 拿到 `Context` 时落字；测试从断言整句变成断言档位与百分比。`BudgetSnapshots` 7 → 0（归零），安卓 190/36 → 183/35 | ADR-ARCH-373 |
| 分页失败 2 条（无法加载更多 / 会话身份已变化） | 新增 `PaginationFailure`（`Remote` 保留服务端原话、两个本地原因取资源），`paginationError` 与该卡片的参数一起换类型。`DashboardStatsCoordinator` 7 → 5，安卓 183/35 → 181/35 | ADR-ARCH-374 |
| 额度档位 4 条：三个档位名与「可用 N%（档位）」整句 | 按 backlog 的「先设计签名」执行：`QuotaSeverity` 换 `@StringRes`、读屏句收 `look`、函数引用改 lambda。`LedgerQuotaLogic` 6 → 2（剩 14 处引用的恢复动作两句），安卓 181/35 → 177/35，截图零重录 | ADR-ARCH-375 |
| 额度恢复动作 2 条（重新读取额度 / 正在读取额度…） | 改成返回 `@StringRes` 而不是加通道参数（14 处引用、一半在拿不到 `Resources` 的层）；渲染侧 `?.let { stringResource(it) }`，测试断言资源 id。`LedgerQuotaLogic` 2 → 0（归零），安卓 177/35 → 175/34，截图零重录 | ADR-ARCH-376 |
| 通知渠道名与说明 2 条（`BudgetAlerts`） | 建渠道处本来就有 `Context`，改用 `getString`。`BudgetAlerts` 2 → 0（归零），安卓 175/34 → 173/33，截图零重录 | ADR-ARCH-377 |
| 热力日历 6 条：登录态变更、范围不一致两处、暂时不可用两处、加载失败 | 新增 `CalendarNotice`（`Remote` 原话照显、四个本地原因取资源），`Unavailable` 与 `Available.warning` 都存它；`unavailableReasonRes/Text` 一分为二，`isTrusted` 语义不变。`CalendarHeatmapCoordinator` 6 → 0（归零），安卓 173/33 → 167/32 | ADR-ARCH-378 |
| 热力卡片 6 条：动作名两处、读屏整句、两周活跃、N 天有记录 | 五句入资源；契约断言从「横跨三段的大正则」拆成三条独立断言，并用声明切片替代全量拼接。`V2HeatmapCard` 6 → 0（归零），安卓 167/32 → 161/31，截图零重录 | ADR-ARCH-379 |
| 密码可见性按钮 2 条（隐藏/显示密码） | 两句入资源；同时定性：`require`/`check`/`error` 的开发期断言文案**不进**基线迁移范围。`MainActivity` 2 → 0（归零），安卓 161/31 → 159/30，截图零重录 | ADR-ARCH-380 |
| 错误管线 20 条：`DashboardUiError` 的 17 个构造点（会话恢复/登录、趋势下钻、筛选、网络/服务、ViewModel 三处） | `Local(kind, messageRes, suffixRes?, suffixArgs)` + `Remote(kind, message)`，句子在渲染侧落；三处拿不到 `Resources` 的点改成存错误对象（`V2TopStatus.Error`、`V2MeSyncState.Failed`）；测试改断言资源 id 与 kind。五个文件归零或只剩 1 条，安卓 159/30 → 140/26，截图零重录 | ADR-ARCH-381 |
| 能力不足异常 17 条：`SupabaseGateway` 16、`DashboardRepository` 1 | 异常改携带 `@StringRes` + args，`toUiError` 最先匹配「能力不足」并产出 `Local`；`Local` 补回 `args`。留下 2 条 `error(...)` 契约破坏现场说明。`SupabaseGateway` 16 → 2、`DashboardRepository` 1 → 0，安卓 140/26 → 125/25 | ADR-ARCH-382 |
| 挂件额度窗口 5 条：值/不限额/需授权/不支持/不可用 混装在一个字符串字段里 | 拆出 `WidgetQuotaValue`（Percent/Text/Unlimited/Unavailable/Status），三个产出点与六个渲染点跟着改；`Status` 复用 `statusLabel`，只新增「不限额」一键。`WidgetStateRepository` 5 → 0、`WidgetModel` 3 → 2，安卓 125/25 → 119/24，截图零重录 | ADR-ARCH-383 |
| 挂件最后 2 条：`剩 N`、`替代·X` | `WidgetQuotaValue.Remaining` 只存数字、模板负责「剩」；`formatWidgetWindowLabel` 收 `look`；测试从断言 `"—"` 改成断言 `Unavailable`/`Remaining("0")`。`WidgetModel` 2 → 0（归零），安卓 119/24 → 117/23 | ADR-ARCH-384 |
| 趋势下钻可选性文案 1 条（与既有资源句重复） | 置 null，让同一函数里已有的 `Local(… drill_down_error_date_untrusted)` 分支负责；同一句不再存两份。`DrillDownCoordinator` 1 → 0（归零），安卓 117/23 → 116/22，截图零重录 | ADR-ARCH-385 |
| 旧侧栏残余簇：12 个死类、23 个规则块 | 按「选择器里的类全是死的」筛选删除，`.sidebar-nav.tl-seg` 因含活类整块保留；零断言改动。`src/index.css` 8,778 → 8,583 行，`test:e2e` 616 passed / 0 failed | ADR-ARCH-386 |
| 第二簇死 CSS：18 条规则 + 4 条多选择器规则 | 改用 postcss 的 AST **逐选择器**过滤（不再数括号、不再整块删）；`src/index.css` 8,583 → 8,460 行，`test:frontend` 331、`vite build`、`test:e2e` 616 passed | ADR-ARCH-387 |
| 第三簇死 CSS：6 个静态类名、8 条规则 | 先确认不是模板拼接产物，再用 postcss 逐选择器删除；`src/index.css` 8,459 → 8,410 行，`test:e2e` 616 passed | ADR-ARCH-388 |
| 死 CSS 收尾：123 个 className 模板的取值域分析 | 三元字面量 / `Record` 常量可展开 90 个类名，其余记 117 条通配模式；与 1,356 个 CSS 类名求差得 **0**，即没有可安全删除的类名。四批累计约 1,700 行，`index.css` 9,321 → 8,410 行，(P) 条目关闭 | ADR-ARCH-389 |
| 三条结构性大件结案：(1) commands 文件级拆分、(1b) SyncSession、(3) dev mock 拆分 | (1) 到安全上限（Deletion Test 不过）；(1b) `SyncSession` 已落地、主体 380 → 276 行；(3) 决定不做——不进生产包、拆分只能搬模块级可变状态、无消费者压力。判据：文件大小不是重构理由，「下一处改动被绊住」才是 | ADR-ARCH-390 |
| 评审 P1-1 / P1-2：能力不足泄露 "capability"、英文百分号双转义 | `PaginationFailure`/`CalendarNotice` 增 `Local` 分支并在两条协调器路径先判能力不足；`0%% → 0%`（中英）、`%1$d%%%% → %1$d%%`（英文 5 条）；新增「双语百分号」合约体检 | ADR-ARCH-391 |
| 评审 P1-4：非有限变化率显示空白并着色 | `deltaPresentation` 先判 `isFinite()`：null → NoBaseline、非有限 → Unavailable + Neutral；补 NaN 断言 | ADR-ARCH-392 |
| `crate::quota::` 上的私有文件转发导出（8 个符号、约 50 个调用点） | 外部调用点全部改成 `crate::private_app_data::…`（14 个文件），`quota/mod.rs` 只保留本子树自用的私有 `use`，`pub(crate) use` 转发层删除——同一组原语不再有第二个入口；`quota_sync/persistence.rs` 顺带删掉变成未使用的 `use crate::quota;` | ADR-ARCH-394 |
| `DashboardViewModel.kt` 里只服务一个测试的 `calendarHeatmapQuery` 转发壳 | 删掉壳，测试改 import 直接用 `coordinator` 里的真身；`testDebugUnitTest` 982 条全绿、`lintDebug` 通过 | ADR-ARCH-395 |
| 两张额度卡各自渲染同一段状态外壳 DOM（`quota-source-status` / `-head` / `-message` / `-info` / `quota-source-asof`） | 抽成 `QuotaSourceStatusShell`，两张卡只传色调、动作与内容；DOM 与 class 逐字不变，色调映射不合并（两套状态枚举语义不同）；补 4 条外壳契约测试（原先两张卡都没有断言外壳）。`test:unit` 2,354、`test:frontend` 333、`lint`、`vite build` 全绿 | ADR-ARCH-396 |
| `check:exports` 长期红着：`kit.tsx` 4 个导出（`CHART_COLORS`/`StackedBars`/`RankList`/`HourHeatmap`）零引用 | 删 6 个零引用导出，`kit.tsx` 171 → 50 行；连带删 40 条只剩死类引用的 CSS 规则（`.mw-rank*`/`.mw-heat*`/`.mw-bars*`，43 行，postcss 按选择器过滤）；删孤儿文案键 `kit.rankMore`（中英）。`check:exports` 转绿，`test:unit` 2,354、`test:frontend` 333 全绿 | ADR-ARCH-397 |
| `check:paths` 与 `test:paths` 双双红着：路径豁免表指向重录前的旧金图文件名 | 把 `KNOWN_OVER_BUDGET` 两条对齐到当前真实文件名（哈希后缀随 2026-12-03 重录变了，长度没变所以此前没人发现）；不新增豁免、不放宽预算。`npm run check` 恢复整段通过 | ADR-ARCH-398 |
| 五个模态确认框各写一遍同样的 30 行壳（遮罩 / section / 图标 / 标题区 / 页脚） | 抽成 `ModalDialogShell`，五个调用方只传 role / 变体 / 图标 / 内容 / 页脚；DOM 与 class 逐字不变；焦点生命周期与 Portal 有意不收（两套策略确实不同）。契约断言改为核壳。`test:e2e` 632 passed / 0 failed | ADR-ARCH-399 |
| e2e 常红 16 条（4 个 project × 4 条）：`budget.spec` 英文用例写死中文定位器、`share-card.spec` 在入场动画中途量盒子 | budget 定位器按 `lang` 取标签；`.primary-action`/`.secondary-action` 的 `min-height` 从 `--space-8` 改为字面量 44px，三个导出动作共用一条下限规则；share-card 改为等 `getAnimations()` 归零再量。`test:e2e` 632 passed / 0 failed | ADR-ARCH-400 |
| 本机导入模块与读取共享的天（`peer_shared`）各定义一份逐字相同的对端 wire 记录，并各写一遍模型名回退、拒绝判定、token 校验与去重身份串 | 收进 `peer_wire::WireRecord`（该文件已是对端协议名的权威）；两处删掉各自的定义与函数，过滤顺序各自保留（本机导入多一层 `computer` 跳过）；`ended_at` 保留来源偏移而非统一 UTC（`source_hour` 按来源墙上时钟分桶）。补 6 条 wire 契约测试。Rust 1,757 + 5 + 267 全绿 | ADR-ARCH-401 |
| `CodexPreview` 与 `AgentPreview` 字段逐字相同，前端 `codexPreview` 早已用 `AgentPreview` 接收 | 删掉 `CodexPreview`，两个 preview 入口都返回 `AgentPreview`。同批排查另两组字段相同的结构（`MemberTrace`/`StoredTrace`、`LocalStatsSnapshot` oracle 副本），判断均为刻意保留：前者是零拷贝与 `Deserialize` 的类型差异，后者是自述用途的独立 oracle。Rust 1,763 + 5 + 267 全绿 | ADR-ARCH-402 |
| dev mock 手抄了两份生产契约（`MockEndpoint` / `MockBudgetRule`） | 两个 mock 改为直接 `import type` 生产类型，删掉手抄件；窄化断言只留在来自 `unknown` payload 的入口。同批排查另五组字段相同的类型，判断均为边界适配或刻意副本（wire↔场景、提交体↔草稿、解析中间态↔权威、oracle）。`test:unit` 2,359、`test:frontend` 333、`test:e2e` 632 passed / 0 failed | ADR-ARCH-403 |
| 三个界面各写一遍「份额 ≥10% 写整数、否则 1 位小数」的 `percent`；份额恰为 0 时一处写 `0%`、两处写 `0.0%` | 收进 `utils/format.ts` 的 `formatSharePercent`，三处删掉局部实现；null 的处理留在调用点；不并进 `formatSignedPercent`（变化率 vs 份额语义不同）。补 2 条用例。`test:unit` 2,361、`test:e2e` 632 passed / 0 failed | ADR-ARCH-404 |
| 网关叠加层、本机导入、共享的天各写一份逐字相同的 `local_storage_time`（落盘时间格式进过去重键与 SQL 参数） | 收进 `stats_model::local_storage_time`（`storage_boundary` + `storage_timestamp` 的组合，两者是既有权威），三处删掉副本；三个测试文件改为自己 import `Local`，不再依赖生产侧的 import。Rust 1,763 + 5 + 267 全绿 | ADR-ARCH-405 |
| 余额分支两个文件的测试各写一份逐字相同的 `ok_json`（该分支已有共享夹具模块 `test_support`） | `ok_json` 移进 `test_support`，两处测试改为 import。clippy 0 警告、`quota::balance` 38 条全绿 | ADR-ARCH-406 |
| 叠加层三处测试（网关叠加、本机导入、共享的天）各写一份 `COUNTER`/`test_app`/`local_ts`/`insert_scan`，后三个逐字相同 | 新增 `commands::overlay_test_support` 收进三处真正相同的部分；网关叠加层特有的 `local_ts`（日期不同）与 `insert_scan`（工具/模型不同且返回 rowid）保留原样。Rust 1,763 + 5 + 267 全绿 | ADR-ARCH-407 |
| `ui/navigation/V2QueryContext.kt`（139 行、两个 Composable）零引用，且已被「筛选入口并入顶栏副标题」（V-Q3）替代 | 删整份文件 + 连带清掉 10 个只被它引用的字符串资源（中英各 10 条）；「安卓资源必须被引用」判据在删完后报出孤儿键，作为删除的验收。另 12 个零引用函数无替代物，仍按「未接线」保留。982 条单测 + lint 通过 | ADR-ARCH-408 |
| 安卓 `FormatLayerBoundaryTest` 的金额用例逐字内联了一份 29 条副本（token 用例早已从 fixture 读） | 改为从 `fixtures/estimated-usd-format-v1/cases.json` 读并加条数守卫；负向验证（改坏 fixture 立刻红）证明它真的读文件。982 条单测 + lint 通过 | ADR-ARCH-409 |
| 跨端格式化黄金用例（token / estimated-usd）此前没有任何判据守：文件被删或某端改成内联副本都不会立刻红 | 新增第 38 条判据 `findGoldenFormatFixtureDrift`：fixture 必须存在、`schema` 与目录名一致、`cases` 非空、且桌面/Rust/安卓三端各至少有一个文件真的读它。`consumers` 声明不参与判定（它已与实际不符）；只认代码里的完整路径，注释提及不算——第一版用 `includes(name)` 被一句注释骗过，负向验证直接失败。87 条自测全绿 | ADR-ARCH-410 |
| `tool-display-names-v1`（看板/挂件/静态壁纸三处共用的工具显示名）同样没有判据守 | 第 38 条判据从「写死两份 + 写死三端」泛化成一张表（文件名、内容字段名、参与的端各自声明；`schema` 与 `$schema` 两种写法兼容）。中途一次错误收紧已回退：判据守的是「每一端的测试都读它」，因为这两份格式化 fixture 的用途是让三套独立实现产出同一串，生产代码里的路径只是注释。88 条自测全绿 | ADR-ARCH-411 |
| 桌面与安卓的 `modelCostDistribution` 是同一业务规则的两套实现（过滤、占比分母、三级排序逐行对应），但各有测试、无跨端守卫 | 新建 `fixtures/model-cost-distribution-v1/cases.json`（6 条，含两条此前两端都没测的边界：三级 tiebreak、复用率数值），桌面与安卓测试都读它；第 38 条判据纳入这张表。负向验证（改坏 `expectedOrder`）安卓立刻 BUILD FAILED。桌面 15 条、安卓 11 条全绿 | ADR-ARCH-412 |
| 桌面 `splitModelCacheRead` 与安卓 `provenCacheSplit` 是同一条判据的两套实现（决定 UI 画四段还是三段、复用率能否计算），无跨端守卫 | 新建 `fixtures/model-cache-split-v1/cases.json`（9 条，含三种负值、和不等、全 0 等此前两端都没测的边界），两端测试都读；安卓侧断言走用户实际看到的 `modelCacheBreakdown.segments` 而非私有函数。负向验证通过。桌面 24 条、安卓 12 条全绿 | ADR-ARCH-413 |
| 工具色槽位 fixture 是三端共用向量（桌面、Rust、安卓），但安卓——这份 fixture 的源头——一直留着内联副本 | `LedgerTokensTest.chartSlotsMatchTheSharedFixture` 五组向量全改为从 `fixtures/tool-chart-slots-v1/slots.json` 读；判据补扫 `.mjs`（桌面读者是 `tests/frontend-contracts.test.mjs`）并纳入这张表。负向验证通过。26 条全绿 | ADR-ARCH-414 |
| 缓存复用率口径漂移：桌面海报一位小数、安卓海报整数（同一份数据印 80.5% vs 81%），且安卓内部 `ModelDistribution` 与 `ShareSummary` 两种精度并存；两端测试都只断言 null，精度无守卫 | `ShareSummary.cacheReusePercent` 改为 `Double?` 并统一到一位小数；补一条钉住精度的用例（805/(195+805)=80.5%）。986 条单测 + lint 通过，负向验证（期望改 81.0）立刻红 | ADR-ARCH-415 |
| ADR-ARCH-415 抓到一处跨端漂移后，按四个形状系统排查同类（字段精度、返回类型、舍入分布、排序 tiebreak） | 字段级比率精度 0 组不一致；`toolChartSlot` 的 Int/number 是槽位编号；`budget` 的 round 与 `usage_anomaly` 的 floor 量纲用途不同；壁纸与节奏图的 tiebreak 是不同功能；12 个零引用函数无替代物。结论：上一轮那处是唯一真实漂移，跨端一致性现由 6 份黄金用例 + 第 38 条判据守着 | ADR-ARCH-416 |
| Tauri 命令判据只守「声明↔注册」，不守调用点；`get_cached_stats` 有 11 参数、前端 5 处各传不同子集，必填项漏传无判据会红 | `requiredParams` 解析 Rust 侧必填参数（非 Option、非 Tauri 注入），`missingInvokeParams` 核前端每个 invoke 是否传齐，接进 main()。解析踩过四个坑（注入参数按类型认、泛型逗号、括号配平、简写属性），都记进注释。9 条自测全绿，负向验证通过 | ADR-ARCH-417 |
| 排查 Tauri 命令调用点的两个相邻问题（多传后端不认识的参数、响应是否与请求一致） | 两者都不设判据：前者 29 处全是误报（变量名与正则跨 `})`），信噪比太低；后者 `WidgetView` 不做 query echo 是合理的（range 固定 + 有竞态保护），判据守不了「该不该校验」这种场景判断。另确认五处调用全部走 `parseStatsDataContract` 统一解析，是正例 | ADR-ARCH-418 |
| 四个键（`peer.error`/`backup.error.generic`/本机导入的错误键/`peerSync.error`）中文完全相同、英文三种说法，都是 `errorText(cause, t(…))` 的兜底句 | 6 个调用点改用权威的 `userFacingErrorText(cause)`，删除四个键（中英各 4 条）；`errorText(cause, '')` 那处空兜底保留。与「有效 Token 14 个键」不同：那是不同表格列头各自拥有键（合理），这是同一句的四份拷贝（漂移）。2,376 单测 + 333 契约全绿 | ADR-ARCH-419 |
| `AGENTS.md` 写「Supabase 迁移编号由唯一拥有者维护」但无判据守；撞号只在部署时炸（Supabase 按文件名排序执行，顺序不确定） | 新增第 39 条判据 `findMigrationNumberDrift`：编号唯一 + 文件名符合 `YYYYMMDDHHMMSS_<slug>.sql`。31 个迁移实测全部合规。90 条自测全绿，负向验证（造一个撞号迁移）立刻报出 | ADR-ARCH-420 |
| `.mw-table` 基础规则在 model-workspace.css 与 gateway.css 各写一遍；唯一 import 前者的 ui.tsx 同时 import 后者且后加载，前者那 4 条永不生效 | 删掉被覆盖的 4 条（零视觉影响），保留 model-workspace.css 独有的补充规则；两份其实是同一组件的两套皮肤，权威在 gateway.css。顺带修掉 dashboard-layout.spec 一条既有失败：拖放后立即取 DOM 读到中间态，改用 expect.poll。e2e 632 全绿 | ADR-ARCH-421 |
| `surfaces.css` 与 `usage-page.css` 有 4 组同名 `.usage-*` 选择器，后者后加载胜出 | 逐属性核对后只删 3 条（`.usage-toolbar`/`.usage-summary`/`.usage-cost`，surfaces 侧零独有属性）；另 3 条有独有属性（`display`/`color`+`font-size`/`letter-spacing`）保留——CSS 覆盖是逐属性的，同名不等于可删。e2e 632 全绿 | ADR-ARCH-422 |
| `.behavior-stat-icon` 在 `surfaces.css` 写 `display: none`、在 `workbuddyAnalytics.css` 写完整样式；会话详情的图标隐藏**取决于它没有 import 后者** | 在 `sessionDetail.css` 里用更高特异性（0,2,0 vs 0,1,0）显式写一遍，即使后者后加载也胜出——把「靠 import 缺席生效」的隐式耦合变成组件自己的显式决定，不改任何现有渲染。e2e 632、契约 333 全绿 | ADR-ARCH-423 |
| 顺着 ADR-ARCH-423 查「组件用了未 import 的 CSS class」：336 处、其中 272 处跨目录组 | 逐类核实都不是缺陷——CSS 是全局的，样式表被任何组件 import 后其 class 对全应用生效，与 JS 模块「不 import 就没有」不同。真正要修的只有**否定式依赖**（靠「没 import 什么」生效），已由 ADR-ARCH-423 修掉。不设判据（272 处 0 真问题，信噪比太低） | ADR-ARCH-424 |
| `usePeriodReport`/`useUsageDetails`/`useEntityDashboard` 三处各自手写 `instanceof Error ? .message : String()`，而 `errorText.ts` 的注释写着「这段判断在 8 处出现」并已有 `errorMessage` | 三处改用 `errorMessage`；逐输入对拍确认只在 `null`/`undefined` 上不同（手写版显示 "null"，权威版显示空串——是改进）。`useEntityDashboard` 的 `LocalizedError` 分支是两种语义的选择，保留。2,376 单测 + 333 契约全绿 | ADR-ARCH-425 |
| `errorText.ts` 注释写着「这段判断在 8 处出现」，ADR-ARCH-425 修了三处，这轮找齐剩余 | `usePeerLive`（string 优先否则兜底）与 `features/gateway/ui.tsx`（`errorText` 被拆成两半的展开写法）改用 `errorText`；两处语义差异都是改进（空串不再当错误文本、`Error` 的真实原因不再被丢弃）。`utils/contracts/` 的两处刻意保留（契约层不依赖 i18n），注释已更新。2,376 单测 + 333 契约全绿 | ADR-ARCH-426 |
| `extract-apk-dex.mjs` 与 `list-apk-entries.mjs` 各自实现一遍 ZIP 中央目录解析（10 行逐字相同） | 抽出 `scripts/apk-zip-entries.mjs` 导出 `readApkEntries`，两个脚本改为遍历它（45→23、44→19 行）；用真实 app-debug.apk（1199 条目）跑新旧两版，分组与字节数逐字一致。新脚本登记进 scripts.md 权威集合 | ADR-ARCH-427 |
| 发布前置判据与发布血统两个脚本各自实现一遍逐字相同的 `--flag value` 解析（9 行），都在发布流水线上 | 抽出 `scripts/parse-flag-pairs.mjs` 导出 `parseFlagPairs`；两处各自保留返回形状（`parseReleaseArgs` 是被测试覆盖的公开契约，不能改）。`test:release-readiness` 12 条、`release-lineage` 4 条全绿 | ADR-ARCH-428 |
| 目录遍历在判据脚本里出现 19 次（check-architecture 10、check-hardcoded-copy 5、check-effective-tokens 1） | 抽出 `scripts/collect-files.mjs`（参数化 accept/skipDir/relative/tolerant）；本轮迁 check-hardcoded-copy 的 4 处（净删 29 行），计数与迁移前完全一致（434/20、116/22），`test:copy` 14 条全绿。check-architecture 的 10 处与判据逻辑耦合更深，留待下轮分批做 | ADR-ARCH-429 |
| 尝试把 `check-architecture` 的 4 处目录遍历迁到 `collect-files.mjs` | **失败并整体回退**：判据报出大量违规（env-stale 3、unanchored-slice 2、一整串源文件路径）。根因是我误判扫描起点（`collectRustFiles` 原从 root 起、靠 skipDir 排除；改成从 src-tauri/src 起改变了覆盖面），且没核对返回值要喂给 `toRepoPath` 的绝对路径契约。结论：不迁——三处 `collect*` 的起点、排除规则与返回形态是判据语义而非重复。行为基线（--json + 90 条自测）让失败立刻可见且能干净回退 | ADR-ARCH-430 |
| 迁 `check-effective-tokens` 的目录遍历到 `collect-files.mjs` | 先建基线（判据输出 + 5 条自测）；第一次失败于 `relativeBase` 默认是起始目录导致路径翻倍（ENOENT），显式传 `relative: true, relativeBase: root` 后判据输出逐字不变、5 条自测全绿；坑写进 JSDoc。与 ADR-ARCH-430 对照：430 失败于改变了扫描范围（语义），431 成功于只换遍历实现 | ADR-ARCH-431 |
| `useBehaviorAnalysis` 与 `useBehaviorAnalysisSession` 各自手写请求竞态保护，而 9 个 hook 用 `statsQuery.ts` 的 `beginRequest`/`invalidateRequest`/`isCurrentRequest` | 11 处手写全部换成权威实现（`++ref.current` → `beginRequest`、`ref.current += 1` → `invalidateRequest`、比较 → `isCurrentRequest`）。竞态保护写错的后果是旧响应覆盖新响应（只在快速切换时出现且不报错）。2,376 单测 + 333 契约全绿 | ADR-ARCH-432 |
| 剩余手写竞态保护：`useSettings`（4 处）、`useBudget`（2 处卸载清理）、`ScanStartupSection`（4 处） | 全部换成 `beginRequest`/`invalidateRequest`/`isCurrentRequest`；`useQuota` 的 `quotaLoadCount += 1` 是计数器不是竞态保护，保留；契约断言的锚点从 `++` 写法改为 `beginRequest`（它守的是行为不是写法）。2,376 单测 + 333 契约全绿 | ADR-ARCH-433 |
| 三处组件级手写竞态保护（`LiveWallpaperView`/`WidgetView`/`LocalBackupCard`，都用 `generation.current`） | 全部换成 `beginRequest`/`invalidateRequest`/`isCurrentRequest`；`LocalBackupCard` 只读当前值不自增，只用后两者。至此全仓竞态保护只有一种写法，唯一剩下的 `useQuota` 计数器不是竞态保护。2,376 单测 + 333 契约 + e2e 632 全绿 | ADR-ARCH-434 |
| `gateway::lock` 的注释声称已收拢锁解毒写法，实际全仓 103 处散在 30 多个文件（95 Mutex + 8 RwLock） | 新增 `src-tauri/src/poisoned_lock.rs` 导出 `lock`/`read`/`write`；本轮迁 gateway 模块的 23 处（mod 17、routing 3、ledger 6）。剩余 80 处分批做。clippy 0 警告、Rust 1,763 + 5 + 267 全绿 | ADR-ARCH-435 |
| 锁解毒剩余 80 处按三种形态分批迁完（unwrap_or_else / match Ok-Err / 函数调用表达式） | 迁 75 处；剩余 14 处是三类不该迁或未匹配（content_sampling 解毒后还要重置状态、Condvar::wait 语义不同、get_or_init 闭包表达式正则未覆盖）。踩过四个坑：批量去 `&` 误伤必须保留的引用（靠编译逐个定位）、`#[cfg(not(macos))]` 块里的 use 需同条件、`tests/quota_parser.rs` 的 `#[path]` 双份清单要同步登记。clippy 0 error、Rust 1,763 + 5 + 267 与基线一致 | ADR-ARCH-436 |
| 锁解毒剩余 11 处 `get_or_init(|| …)` 形态（正则覆盖不到闭包表达式） | 按文件精确替换（local_state 2、project_index、settings、alert_webhook 2、antigravity、quota/mod、quota/custom）。至此全仓锁解毒只有一种写法，剩 3 处是语义不同：content_sampling 解毒后还要重置状态、quota/mod 与 scanner/runner 的 Condvar::wait 是等待唤醒时中毒。判据：「同一个 poisoned.into_inner() 字面量」不等于同一语义，要看中毒之后做什么。clippy 0 error、Rust 1,763 + 5 + 267 与基线一致 | ADR-ARCH-437 |
| 「调 `get_price_table_status` → 校验 → 失败给 null」三步在 useSettings/CostHelpButton/PriceTableStatusRow 各写一遍 | `priceTableStatus.ts` 加 `readPriceTableStatus()`，三处改调它；`PriceTableStatusRow` 里另两个命令（check/set，失败时保持原值）语义不同，继续用 `parsePriceTableStatus`。2,376 单测 + 333 契约全绿 | ADR-ARCH-438 |
| 安卓资源键在同语言内必须唯一这条不变量此前没有判据（1,327 个键实测零重复，靠人守）；「中英成对」判据在两边都写两遍时照样通过 | 新增第 40 条判据 `findAndroidDuplicateResourceKeys`：扫所有 values 目录，对 string/plurals/string-array 三类键按目录查重；跨语言同名是要求不算重复。92 条自测全绿，负向验证（复制 app_name）立刻报出 | ADR-ARCH-439 |
| 顺着 ADR-ARCH-439 查三个相邻面：前端词表键唯一性、ESLint 配置、Rust 侧重复消息 | ① 词表键唯一已有 `tsc` 守（TS1117），不必加判据；② ESLint 刻意只开 react-hooks 两条，尊重这份克制；③ Rust 侧 33 条跨文件重复中文消息（73 处）需产品判断哪些是同一语义，不强行统一。记入任务池 | ADR-ARCH-440 |
| `project_index::run_blocking` 与 `local_backup::blocking` 各自实现逐字相同的三行（spawn_blocking + JoinError 映射），差异只有文案 | 新增 `src-tauri/src/blocking_task.rs` 导出 `run_blocking(job, join_error)`，两处改为委托并各自传文案（稳定错误码 vs 带原文，是有意的差异）。73 处 spawn_blocking 里另 4 处显式映射 JoinError 的文案描述不同任务，不合并。clippy 0 error、Rust 1,763 + 5 + 267 全绿 | ADR-ARCH-441 |
| `CalendarHeatmapRequestKey.cacheKey()` 与 `DashboardRequestKey.cacheKey()` 各写一份逐字相同的五参数调用 | `DashboardCache.kt` 加 `dashboardCacheKeyOf`，两处改为调它。两个请求键是不同类型（前者多 sourceQuery），但「缓存键由这四个字段决定」是同一件事；缓存键漂开只会表现为「偶发重新加载」。另两处直接调 `DashboardCacheKey.from` 是用 API 不是重复。986 条单测 + lint 通过 | ADR-ARCH-442 |
| `MainActivity` 与 `WidgetConfigureActivity` 各写一份逐字相同的系统栏图标深浅设置（`SideEffect` + `WindowCompat.getInsetsController` + 两个 `isAppearanceLight*`） | `LedgerMaterialTheme.kt` 加 `internal fun SystemBarsForAppearance(window, appearance)`，两个 Activity 改为调它并删掉 `SideEffect`/`LocalView`/`WindowCompat` 三个 import。`window` 仍由调用方传——在主题里从 `LocalView.current.context` 猜 Activity 会引入比重复更糟的隐性依赖。`LowPowerDisplayScreen` 的 `WindowCompat` 只读 controller，语义不同不合并。986 条单测 + lint 通过 | ADR-ARCH-443 |
| 「新加载该显示骨架屏还是刷新指示」的判定（`visibleData == null → InitialLoad` 否则 `Refreshing`）连同 `error`/`loadingMore`/`paginationError` 复位，在 `DashboardViewModel` 写 6 处、`DashboardStatsCoordinator` 写 1 处 | `DashboardUiState.kt` 在枚举旁加 `loadingModeForNewRequest(hasVisibleData)`，7 处改为调它。放在枚举旁而非某个状态类，是因为这段判断跨 `DashboardUiState` 与 `StatsSubState` 两个类型、与字段归属无关。`restoreGlobalQueryFromDayReview` 的 `if (source != null)` 判的是有没有日视图快照，语义不同不合并。986 条单测与基线一致 + lint 通过 | ADR-ARCH-444 |
| `V2AmbientMetricTriple` 与 `V2AmbientQuotaRow` 各写一份逐字相同的七行（`val shape` + `clip` + 按 `fillPolicy` 选 `border`/`background`） | `V2AmbientComponents.kt` 加 `internal fun Modifier.ambientContainerFill(profile, palette)`，两处改为调它并删掉只服务这一块的 `val shape`。这段是「墨水屏不许用实心填充」在容器上的落点，写错只会在 1bit 屏上糊成一片色块。刻意不放 `AmbientMode.kt`：那里明确写了不依赖 Compose，而扩展需要 `Modifier`。另两处 `clip`/`background`/`border` 是另外两套画法（不按 `fillPolicy` 分支），不合并。986 条单测 + lint 通过；截图回归 ambient 全绿，10 条 `Share*` 失败经 stash 对照确认为既有基线 | ADR-ARCH-445 |
| `tokenModeToggle` 的 4 个参数（两个 `renderLabel` + `ResourceTextLookup`）在 11 个调用点各写一遍 | 第一版加 composable 包装版、保留底层扩展，被契约 94（「`Modifier.tokenModeToggle` 在 `ui/**` 恰好声明一次」）否决——那条契约是对的。最终合并成**一个** `@Composable` 声明：语义逻辑与取资源写在一起，11 处改为位置参数调用，删掉 10 个 import。ADR-ARCH-269「扩展拿不到 Resources」那条约束已由「文案不写死」满足。同步改 4 处契约锚点（守的行为约束全部不变）。986 条单测 + 333 项契约全绿 + lint 通过；截图回归失败清单与既有基线逐条一致 | ADR-ARCH-446 |
| 15 个文件 `catch CancellationException`，其中 4 个协调器 import `java.util.concurrent`、11 个 import `kotlinx.coroutines` | 先核实不是 bug：`kotlinx.coroutines.CancellationException` 是 `java.util.concurrent.CancellationException` 的 typealias（jar 里无独立类，`javap ExceptionsKt` 签名直接返回后者），两者同一类型。统一成 `kotlinx.coroutines`（协程语境 + 11 比 4 占多数）。另「读缓存时取消重抛、其它异常当没有」的 try/catch 在两个协调器逐字相同，但后续决策不同（`shouldLoadCache` vs 转 `CalendarHeatmapUiState`），抽公共函数是新增耦合，不收。986 条单测与基线一致 | ADR-ARCH-447 |
| `V2AmbientComponents` 与 `TrendChartCanvas` 各写一份逐字相同的面积路径构造（`moveTo`→`lineTo`→`addSmoothCurve`→`lineTo`→`close`） | `LedgerChartCurves.kt` 加 `buildSmoothAreaPath(points, baselineY, tension, minY, maxY)`，两处改为调它。放在这个文件因为它已是曲线数学权威：面积路径与 `addSmoothCurve` 必须同一套插值，分开写可能一个传 `tension` 一个不传。闭合写错会让填充跑到曲线上方，只有截图回归能发现。两处填充决策不同（摆件多判 `stepped`/`fillArea`，看板判 `isEInk`）留在调用方。986 条单测 + lint 通过；截图回归失败清单与既有基线逐条一致、无新增，两处走势图截图全绿 | ADR-ARCH-448 |
| `onTriggerMidnightRefresh` 里 ViewModel 调完协调器又手写一遍六字段重置，与协调器 `_statsState` 那段逐字相同 | **删除而非抽公共函数**：两段作用于不同状态对象（`DashboardUiState` vs `StatsSubState`），抽公共函数要引入跨类型耦合；而 VM 那段本就冗余——`init` 里 `collect` 协调器 `statsState` 已覆盖这六个字段。证据是同一 VM 另两处 `invalidateClockSensitiveData()` 调用都只调协调器。删 11 行。986 条单测与基线一致 + lint 通过 | ADR-ARCH-449 |
| `commands/mod.rs` 两处注释与代码不符：文件头说「每个命令有兄弟 `xxx_cmd` 包装」（全仓 `fn *_cmd` 实为 0 处，命令自己就是薄转发层）；`update_wallpaper_impl` 标 `#[allow(dead_code)]` 并说「不再接线」（实则 `save_settings` 的 macOS 分支有真实调用方） | 两处注释改成对真实架构的描述，去掉那个不该有的 `#[allow(dead_code)]`。只改注释与标注、不动行为。注释撒谎的代价不只是多读一遍——`allow(dead_code)` 会让下一个人以为可以删，删掉后「保存壁纸设置后不再应用壁纸」是只在 macOS 出现、单测覆盖不到的行为。顺带全仓扫「标 dead_code 但有引用」= 0 处（孤例）；「注释提到但不存在的标识符」12 处里 10 处是数据库 RPC 名（误报）。clippy 0 警告 | ADR-ARCH-450 |
| **四张**设置卡片（`LocalBackupCard`/`PeerSyncCard`/`DatabaseHealthCard`/`PeerSharedUsageCard`）各写一份几乎逐字相同的 `run`（进门看 `busy`、置忙碌、清 error/note、跑任务、出错转文案、finally 复位） | 新增 `src/hooks/useBusyAction.ts`，四处改为调它。代价不是行数而是几处行为会漂开（例如只给一处加「卸载后不再 setState」，问题只在快速切页时出现且不报错）。`isActive`/`withNote` 两个可选项对应真实差异（后两张无 `isActive`；`DatabaseHealthCard` 只报错不报成功，多养一个空 `note` 会误导）。`setError`/`setNote` 导出因为任务体内部还要写；`setBusy` 不导出因为只在 `run` 内用（解构触发 TS6133）。tsc 0 错误、333 项契约 + 2,376 条 vitest 全绿、架构门禁通过 | ADR-ARCH-451 |
| ADR-ARCH-425/426 把错误转换收进 `utils/errorText.ts` 后，仍有 5 处漏网的 `setError(String(reason))`（`QuotaBalanceCard` ×2、`QuotaExperimentalPlansCard` ×2、`ModelsDevImportDialog` ×1） | 5 处改用 `userFacingErrorText(cause)`。这 5 处的 `error` 都直接渲染给用户（`role="alert"`），`String(x)` 对非字符串/非 Error 会产出 `[object Object]`/`"null"`/`"undefined"`——正是 ADR-ARCH-425 修掉的那类噪音。没有顺手改成 `useBusyAction`：两张卡片的忙碌态是按条目 id 记录的 `busyId`、错误文案语义也不同，合并要么改 hook 接口要么放弃该能力。tsc 0 错误、lint 通过、333 项契约 + 2,376 条 vitest 全绿 | ADR-ARCH-452 |
| `PeerSyncCard` 与 `PeerSharedUsageCard` 的勾选框各写一份逐字相同的八行 `toggle`（复制 Set、在就删、不在就加） | 新增 `src/utils/toggleSetMember.ts`，两处改为调它。这段最容易写错的是忘了复制——直接 `current.add/delete` 会改到 React 持有的那一份，界面不刷新，表现是「点了没反应」且没有测试会红。参数用 `ReadonlySet<T>` 让「忘记复制」在类型层面不可写。全仓另 20 处 `new Set(...)` 都是构造（常量集合、去重、订阅者列表），语义不同不收。tsc 0 错误、lint 通过、333 项契约 + 2,376 条 vitest 全绿、架构门禁通过（模块 244→245） | ADR-ARCH-453 |
| 扫 Rust 侧重复时找到两组形似的东西：三类告警的 `run_alerts`（`run_round` + `deliver_alerts`）、四处 `load_settings`（读私有文件 → 解析 JSON → 兜底默认） | **都不合并**。第一组：三处各有独立状态文件、独立 `EVALUATION_LOCK`、不同字节上限（256K/128K/256K），合并会让额度提醒被预算提醒阻塞；ADR-ARCH-177 已收拢真正该收的投递策略。第二组：`private_state::load_json` 的注释描述的问题**已解决**（三套告警的 `load_state` 都走 `run_round` → `load_json`），剩下四处是**用户设置**文件、后处理各不相同（`settings_from_value` / `sanitized` / 无 / 逐条 `filter_map`），给 `load_json` 加映射参数会让它从策略变成通用读取器，而只有一处受益。无代码改动 | ADR-ARCH-454 |
| ADR-ARCH-425/426 与本轮 ADR-ARCH-452 都是**逐处手改**错误转换，第二批仍漏了 5 处 setError(String(reason))——靠人守不住 | 新增第 41 条判据 findRawErrorTextDrift：扫 src/** 的 .ts/.tsx（排除测试），匹配 setError/setMessage/setNote(String(。只拦「显示给用户」那一类——String() 用在 key、拼接、日志上是对的，负向验证里 Good.tsx 确认不误报。写完立刻被 findJudgeWithoutViolationFixture 拦下（测试没构造违规样本），补了测试才通过。真实仓库零违规；test:architecture 92→94 条全绿，scripts.md 判据 40→41 | ADR-ARCH-455 |
| ADR-ARCH-443 收拢的系统栏图标深浅设置是本轮四处收拢里最容易复发的一处（新加 Activity 时「顺手写一遍」最自然，写错的后果要用户肉眼发现） | 新增第 42 条判据 `findAndroidSystemBarsDrift`：扫 `apps/android/app/src/main` 的 `.kt`，匹配 `isAppearanceLightStatusBars/NavigationBars =` **赋值语句**，`LedgerMaterialTheme.kt` 为白名单。只拦赋值不拦读取——`LowPowerDisplayScreen.kt` 只读取 controller，负向验证确认不误报。真实仓库零违规；`test:architecture` 94→96 条全绿，`scripts.md` 判据 41→42 | ADR-ARCH-456 |
| ADR-ARCH-444 收拢的 loadingModeForNewRequest 看起来和 ADR-ARCH-456 立判据的理由一样充分（判错不报错、只让已有数据被骨架屏顶掉），为什么不立？ | **不立判据**。loadingMode 有 20 多处赋值，绝大多数是直接指定具体状态（Idle/SigningIn/InitialLoad），各自语义不同不能拦；要拦的只有「InitialLoad 与 Refreshing 二选一」，而它在文本上与三处合法写法无法区分（权威实现本身、判「有无日视图快照」的 if (source != null)、读取比较）。一条会误报三处的判据比没有更糟——会让人开始加豁免白名单，而豁免表腐烂后判据就失去意义。顺带核实 ambientContainerFill 与 buildSmoothAreaPath 同理（各有合法变体）。无代码改动 | ADR-ARCH-457 |
| budget_publish 与 routing_publish 各定义一份逐字相同的 `struct Published { user, device, key, at }` | 结构搬进 `cloud_snapshot.rs`（已是云端快照共享口径的权威文件，与 `content_key`/`server_text_len` 同类），两处改为 import。它承载发布去重这一条语义；两处 TICK/HEARTBEAT 有意不同（预算 30 分钟、路由 60 秒）但「记什么」没区别——给一处加「账号变了就清空」另一处不会跟着改，而那类问题只在切换账号时出现。没有一起收发布流程：RPC 名、状态类型、backoff 策略都不同，routing 还多 pending_clear 处理旧设备快照待删。clippy 0 警告、1,763 条测试与基线一致 | ADR-ARCH-458 |
| budget 与 usage_anomaly 的 `plan_alerts` 开头各写一遍逐字相同的十行（`retain_sent_in_window` → `retain_recent_fired` → `if !settings.notify` 提前返回） | `alert_throttle` 加 `prepare_round(state, fired_at, now, retention_days, notify) -> bool`，两处改为调它。与 ADR-ARCH-454 不合并 `run_alerts` 的区别：那是各自独立状态文件/锁/字节上限，合并会互相阻塞；这里收的是纯策略、无领域参数。**顺序**是核心——清理必须先于开关判断，否则关掉通知期间 `fired` 一直涨、重新打开时被旧记录挡住，而顺序写反不报错、只在「关一段时间再打开」时异常。`retention_days` 仍由调用方给（40 vs 8 天）。额度提醒开头是 `if !settings.enabled` + `prune`，语义不同不收。fmt + clippy 通过、1,763 条测试与基线一致 | ADR-ARCH-459 |
| 扫安卓主源码 651 个 `internal`/`public fun` 找零引用，命中 31 个 | 逐个核对分三类：测试源集有真实调用方的（`smoothCurveSegments`/`filterModelsForTool`/`donutSliceAtOffset`/`dashboardStatusMaxLines`/`chartXFractions`/`shareLayoutSignature`）保留；`*PreviewContent` 系列只服务截图基准、任务池已定性保留；**6 个真死代码删除**（`buildSmoothCurvePath`/`v2SignedTokens`/`v2SignedMoney`/`v2ModelTokens`/`v2ModelEffectiveTokens`/`renderSource`）+ 6 个随之未使用的 import，净删 53 行。`v2ModelEffectiveTokens` 注释写着「口径与桌面/Rust/Supabase 一致」听起来像守卫，但它只被同样零引用的 `v2ModelTokens` 调用——注释描述的约束与实际不符比没有注释更糟。与 ADR-ARCH-045 同样不做成门禁（误报会让门禁不可信）。986 条单测与基线一致 + lint 通过 | ADR-ARCH-460 |
| ADR-ARCH-460 删了 6 个零引用函数，当时没对照 ADR-ARCH-408 的「有替代物→删、无替代物→保留」标准 | 补上复核：六个都有已生效替代物（`addSmoothCurve`+`buildSmoothAreaPath` / `formatSignedTokens` / `formatSignedCurrencyAmountOrNull` / `displayedTokenCount` / `QuotaCapability.render`），**删除符合标准**。顺带发现 `formatSignedTokens` 现在只剩测试引用，但它不是孤儿——注释写着与桌面 `describeMetricChange` 相同、是跨端对齐口径，与有生产调用方的 `formatSignedInteger` 成对、被 `FormatLayerBoundaryTest` 断言真减号，保留。`V2DonutChart`/`V2SectionHeader`/`V2QuotaWindow`/`V2ToolSourceRows`/`V2CalendarSummary`/`renderQuotaDuration`（约 366 行）仍零引用，但 ADR-ARCH-408 已决策保留（无替代物、属「未接线」）。无代码改动 | ADR-ARCH-461 |
| 前端 10 处逐字相同的「`let active = true` + `invoke().then/catch` + `return () => { active = false; }`」挂载读一次模式，形态上像 ADR-ARCH-432/433/434 收拢的请求竞态 | **不收拢**。三个理由：① 语义不同——那三个函数是世代号机制（需 `useRef` 存世代、每次请求自增、比较 id），这 10 处只在挂载时读一次，只需一个布尔值表达「卸载后别 setState」；② **Deletion Test 不通过**——收成 hook 要传命令名/解析器/成功回调/失败回调/错误文案（10 处里有 `t('quotaSync.alertReadFailed')`/`t('webhook.error.load')`/`userFacingErrorText` 等不同来源），删掉抽象后每个调用点仍要写 `invoke` + `then/catch` + `active` 检查，复杂性没消失只是换了名字；③ `let active = true` 是 React 社区标准惯用法，三行零抽象成本。结论：`beginRequest` 系列收的是「多次请求的先后」，这 10 处是「一次请求的生死」。无代码改动 | ADR-ARCH-462 |
| 任务池 (W) 记着「33 条跨文件重复中文消息等拍板」（依据 ADR-ARCH-440 实测），这轮复测 | 得到 **28 条**（数字随代码变化）。收获不是数字而是**一条最清楚的反例**：`gateway/anthropic.rs` 与 `gateway/convert.rs` 各有 4 条逐字相同的校验文案（「消息缺少 content。」「工具缺少 name。」等），看起来最该合并——但前者校验 Anthropic Messages API 入参、后者是 OpenAI Responses → Chat 转换，字段集不同（`convert.rs` 的 role 多接受 `developer`/`system`，工具多校验 `parameters` 必须是对象），合并会把两个协议的要求混在一起。这条把「字面相同 ≠ 同一语义」变成可核对的证据，产品拍板时不必先理解全部 28 条。无代码改动 | ADR-ARCH-463 |
| `features/gateway/types.ts` 的 `AgentBackup` 与 `hooks/useQuotaClaudeStatusline.ts` 的 `ClaudeStatuslineBackup` 字段完全相同，对应同一个 Rust 契约 `backup { created_at, original_existed, restorable_without_force }` | `AgentBackup` 移进 `src/types.ts`（contract 层），两处删本地定义并 import。放在 contract 层是因为 `features` 属 `ui` 层而 `hooks` 禁止依赖 `ui`（`FORBIDDEN_EDGES`），hook 不能从 features import；contract 不依赖任何其他层，是「两处都要用」的类型定义的正确位置。这是唯一真相来源的直接违反——后端加字段时两处都要改，漏改一处只表现为「某个面板少一个字段」，不报错无测试红。tsc 0 错误、lint 通过、333 项契约 + 2,376 条 vitest 全绿、架构门禁通过（依赖 1054→1055，状态页 types.ts 行数 1,511→1,528） | ADR-ARCH-464 |
| `src/types.ts` 里 `meta` 的五个公共字段（contractVersion/generatedAt/timezone/query/entity）逐字出现四次（UsageDetailsResponse/UsageDetailsUnavailable/EntityDashboard/EntityDashboardUnavailable） | 新增 `export interface StatsMeta`，四处改为 `meta?: StatsMeta`，`UsageDetailsResponse` 额外的 `capabilities` 用交集保留，净减 7 行。加一个 meta 字段要改四处、漏改一处只表现为「某个响应少一个字段」，而 meta 全是可选字段、类型检查不会红——正是唯一真相来源要防的漂移。没一起收的：第 536 行 `StatsData` 的 meta 是另一个变体（多 lastRefreshedAt/range/machine/stale）；两个 `*Unavailable` 的降级字段集完全不同（前者 items/nextCursor…、后者 entity/summary…），是两个 RPC 的响应形状。tsc 0 错误、lint 通过、333 项契约 + 2,376 条 vitest 全绿、架构门禁通过（状态页 types.ts 1,528→1,521） | ADR-ARCH-465 |
| tokens/requests/sessionCount/cost/share 五个字段在 BehaviorProject / BehaviorProjectsRemainder / BehaviorUnattributed 里逐字出现三次 | 新增 `export interface BehaviorMetrics`，三个接口改为 extends（`BehaviorProject` 同时 extends `BehaviorProjectRef`）。`BehaviorProjectsRemainder` 的注释正写着「费用口径与 BehaviorProject 相同」——口径已是同一件事却有三份声明；改口径要改三处，漏改一处只表现为「某一行费用显示不对」，而这三个接口都在同一个面板上，用户会同时看到两种口径。没一起收的：`BehaviorUnattributedReasonRow` 的 sessionCount 是 `number | null`（missing_session 记录不是会话，恒为 null），与基类型不同；`tools[]` 的度量还多 `unknownSessionRecords?`（契约 v1.1 只增字段）。tsc 0 错误、lint 通过、333 项契约 + 2,376 条 vitest 全绿、架构门禁通过（状态页 types.ts 1,521→1,526） | ADR-ARCH-466 |
| `src/types.ts` 两处逐字重复：`status/reasonCode/unavailable`（UsageDetailsUnavailable 与 EntityDashboardUnavailable）、`entity: { kind, tool?, model? }`（EntityDashboard 与 EntityDashboardUnavailable） | 新增 `UnavailableEnvelope` 与 `EntityRef`，四处改为 extends / 引用。第二处尤其要紧——`EntityDashboard` 与 `EntityDashboardUnavailable` 是同一个 RPC 的成功与降级分支，两个分支的实体标识必须一致，否则「降级时换个实体显示」这种错位不会被任何测试发现（降级路径本来就少走）。没一起收的：`EntitySelector`（`{ kind, id }`）是查询入参、响应里不返回 id 给的是 tool/model 名字，语义不同；两个 `*Unavailable` 的降级字段集完全不同。tsc 0 错误、lint 通过、333 项契约 + 2,376 条 vitest 全绿、架构门禁通过（状态页 types.ts 1,526→1,539） | ADR-ARCH-467 |
| `Models.kt` 的 `parseTools` 与 `parseModels` 各写一遍逐字相同的五行（`obj.keys()` + `while` + `optJSONObject(key) ?: continue`） | 加 `private fun JSONObject?.objectEntries(): List<Pair<String, JSONObject>>`，两处改为 `for ((key, item) in obj.objectEntries())`。**跳过非对象项**这一步容易漏——漏了就等于把 null 当对象解析，而 `optJSONObject` 返回 null 时后续取值静默变成 0，表现为「某个工具的 token 突然全是 0」，不会有任何测试红。没一起收的：`parseLongMap` 也用 `obj.keys()` 循环但**不跳过**非对象项（它取 `obj.longValue(key)` 标量），语义不同。986 条单测与基线一致 + lint 通过 | ADR-ARCH-468 |
| `JSONObject.putNullable` 在 DashboardCache / Models / QueryContract / SupabaseGateway 各定义一份逐字相同的两行，共 43 处调用 | 新建 `JsonExtensions.kt`（`internal fun JSONObject.putNullable`），四处删本地定义（四文件同包不需 import）。只有一行逻辑但四份拷贝意味着：给一处加「空串也写成 NULL」或改成 `remove(key)` 时另外三处不会跟着改，而那类差异只在「某个可选字段恰好为空」时暴露。新建文件不需登记架构地图（`findAndroidStateDrift` 只管偏好文件）。同批另两组同名扩展不收：`JSONArray?.objects()` 三处容错策略不同（`getJSONObject` 会抛 vs `optJSONObject`/`mapNotNull` 跳过）；`requiredString` 两处抛的异常类型不同（`require` 抛 IllegalArgumentException vs `DashboardQueryContractException`，后者是契约层专属、调用方靠类型区分）。986 条单测与基线一致 + lint 通过 | ADR-ARCH-469 |
| 两个数值谓词各在两个文件逐字定义一份：`finite`（utils/periodReport.ts 与 utils/shareSummary.ts，6/8 处调用）、`finiteNumber`（utils/contracts/budget.ts 与 utils/projectDimension.ts，2/9 处调用） | 新建 `src/utils/contracts/numeric.ts` 导出两个谓词（`finiteNumber` 用 `finite` 实现），四处删本地定义并 import。放在 contracts 层是因为 `budget.ts` 属 contracts 而 **contracts 禁止依赖 utils**（`FORBIDDEN_EDGES.contract` 含 utils），而 `utils → contracts` 允许（已有 5 处先例）。两份拷贝不会同时漂开，但「加一个判定」要改两处，漏改一处只表现为「某个面板把 Infinity 显示成数字」。同批不收的：`knownNonNegative` 两处签名不同（`number | null` vs 类型守卫）、`prettyBytes` 两处逻辑不同（固定 MB vs 按 1 MB 阈值选 MB/KB）。tsc 0 错误、lint 通过、333 项契约 + 2,376 条 vitest 全绿、架构门禁通过（模块 245→246、依赖 1055→1059） | ADR-ARCH-470 |
| 托盘窗口（lib.rs 的 TrayWindowState）与挂件弹层（widget_window.rs 的 WidgetPopoverState）各写一遍逐字相同的三个方法（begin_* 自增并返回、cancel_pending_* 只自增、owns_* 比较），后者还有第二份 show_generation，共五处 | 新建 `src-tauri/src/generation.rs` 导出 `Generation { begin, cancel_pending, owns }`，五处改为委托，带 3 条单测。lib.rs 那处注释原话是「generation arithmetic itself is platform independent」——作者知道它可共享；但它是**一条容易写错的规则**（begin 必须返回自增**之后**的值、cancel 必须真的自增），写错的后果是「隐藏动画播完后窗口没消失」或「该隐藏时没隐藏」，只在快速进出时出现、无单测红。顺带清掉 lib.rs 变成未使用的 `AtomicU64`/`Ordering` import。fmt 通过、clippy 0 警告、1,766 条测试（基线 1,763 + 新增 3 条）、架构门禁通过（新模块登记进架构地图共享机制表） | ADR-ARCH-471 |
| 本机导入模块与对端共享用量模块都把文件放在应用数据目录下的 imports/ 里，四个函数（store_dir/store_path/meta_path/write_atomic）在两个文件里逐字相同 | 新建 `src-tauri/src/commands/import_store.rs` 导出 `store_dir`/`store_file`/`write_atomic`，两处改为委托；`write_atomic` 的错误文案带操作名（`导入文件`/`共享用量`），是有意的差异。路径拼接错一处会让导入**静默写到别处**而读的那一侧读不到——表现为「导入成功但列表里没有」，不报错。顺带清掉两处的 `const STORE_DIR` 与变成未使用的 `std::io::Write`。踩过的坑：`store_dir` 还要被 `gateway_cloud.rs` 与两个测试文件取用，本机导入模块需 `pub(super) use` 重新导出；对端共享用量模块本身不用它、重新导出会被 clippy 判未使用，改成让测试文件自己 import。fmt 通过、clippy 0 警告、1,766 条测试与基线一致、架构门禁通过（mod.rs 行数 10,071→10,072） | ADR-ARCH-472 |
| `routing_publish` 与 `usage_dimensions_publish` 各写一份逐字相同的三行 `read_bounded` 包装（只把本模块的 `MAX_RESPONSE_BYTES` 绑进 `cloud_rpc::read_bounded`），各只有 1 个调用点 | **删掉两处包装**，两个调用点改为直接调 `crate::cloud_rpc::read_bounded`，净减 6 行。按 Deletion Test 这是正例——删掉这一层后复杂性**消失**（不会扩散），而抽成共享函数反而要给两个模块各自的上限做参数化、比现状更绕。没一起收的：两处 `classify_failure` 的闭包不同（各自 RPC 的错误码集合）；`day` 两处都在 `#[cfg(test)]` 模块里是测试辅助；`commands/mod.rs` 与 `stats_perf_oracle.rs` 的 4 组是测试 oracle 刻意复刻生产实现（删掉就失去对比基准）。fmt 通过、clippy 0 警告、1,766 条测试与基线一致 | ADR-ARCH-473 |
| 前几轮按「函数体逐字相同」「同名函数跨文件」「单语句转发」三种角度扫全仓并收拢 10 余处，这轮把剩余命中逐个核完 | **全部不收**，把判断标准写进 ADR。① Rust 生产代码剩 4 组：`stored_user`/`with_legacy` 是各自 PublishIo trait 的实现与不同结构的 Publisher；`usage` 是两个不同协议的响应结构；`recover_pending` 是两个不同配置写入器。② 安卓 36 个单语句转发**看起来是浅包装，但按 Deletion Test 删掉会扩散**：`addSmoothCurve`（4 个文件用）→ `addMonotoneCubicCurve`（只有它自己用）是公开概念 vs 实现细节；`SessionStore.clear()`→`revoke()` 是业务说法 vs 实现；`returnFromDayDetails()`→`restoreGlobalQueryFromDayReview()` 是 UI 事件名 vs 实现；`SupabaseGateway.fetch*`→`request(...)` 封装易拼错的 RPC 路径。**标准**：给调用点更贴近业务的名字、或封装易拼错的细节，就值得留；只换名字无语义差别才是浅包装。③ 前端 18 组同名函数都语义不同（`median` 返回类型、`dayLabel` 是否校验、`roundRect` arcTo vs 原生 API、`prettyBytes` 固定 MB vs 阈值）。无代码改动 | ADR-ARCH-474 |
| ADR-ARCH-474 那轮只扫了顶层函数与同名函数；这轮扫**类里的 public/internal 成员函数**（排除 @Composable/@Test/override），找出 2 个零引用 | 删掉 `QuotaSyncCoordinator.setQuota`（唯一从外部直接写 `_quotaState` 的入口，零引用——所有实际写入都走协调器内部方法）与 `SupabaseGateway.createCanonicalQueryPayload`（只是 `DashboardQueryContract.canonical(...).toJson()` 的一行包装，紧邻的 `createV2QueryPayload` 才有测试调用）。`setQuota` 留着会让下一个人以为「外部可以改额度状态」，写出绕过竞态保护的代码。按 ADR-ARCH-408 的标准这两个都属于「有已生效的替代物」；而任务池 (S) 里那 19 个 @Composable 组件**没有**替代物（是还没接上的手臂），所以保留。用精确文本匹配删除（遵循任务池 (S) 的经验：行号与正则都是猜）。986 条单测与基线一致 + lint 通过 | ADR-ARCH-475 |
| ADR-ARCH-474 写下「剩余全部不收」，但 ADR-ARCH-475 换个角度（类成员函数）立刻找出 2 个零引用并删掉——说明那句结论只对那三个角度成立，却写成了像是全仓已扫尽 | 这轮补扫另两个角度并记下教训。① Rust 的 impl 方法：0 个零引用，面干净。② 前端 export 但零引用：1 个 `quotaPercent`，**保留**——它只被契约测试用（8 处断言），生产侧用 `validateQuotaWindowValues`；测试用它断言百分比口径的边界值（42→42；106/-2/NaN/Infinity/带 limit 或 remaining/unit 非 percent 都→null），删掉后每个用例都得写 `validateQuotaWindowValues(window)?.kind === percent ? values.used : null`，按 Deletion Test 反而更冗长。**「只服务测试」不等于「死代码」**。③ 教训：写「扫描已尽」必须写清是哪个角度——474 那句读起来像全仓结论，导致下一轮差点直接收工。角度至少包括函数体相同、同名函数、单语句转发、类成员函数、前端导出、顶层函数、测试辅助，命中率差别很大。无代码改动 | ADR-ARCH-476 |
| 扫「跨语言同名同值常量」得 16 组，10 组已有测试守护（MAX_CUSTOM_RANGE_DAYS / WIDGET_CARD_WIDTH / TRAY_HOVER_DELAY_* / MAX_STRING_BYTES 等），6 组没有 | 给费用档案契约的 5 个输入上限加契约测试（MAX_NAME_CHARS=40 / MAX_FEE=100_000 / MAX_MODEL_PREFIX_CHARS=64 / MAX_IDENTIFIER_BYTES=256 / MAX_BILLING_MODES=64，两端在 `cost_profile/model.rs` 与 `utils/contracts/costProfile.ts`）。前端用它们校验用户输入、后端校验同一份数据，数值漂开时前端放行后端拒绝（或反之），表现为「保存时莫名报错」，而两处都只是数字、没有类型或测试会提醒。测试从两端源码各读出数值后断言相等，**不硬编码期望值**——改任何一边都会红，而硬编码的话两边同时改错就测不出来。负向验证：TS 侧临时改成 41 立刻报「MAX_NAME_CHARS 两端不一致」，恢复后全绿。剩下 1 组无守护的（MAX_WEIGHT=100、UNKNOWN_AGENT）本轮未动——它们分属路由权重与未知 Agent 兜底名，不是同一份契约的两端实现。334 项契约测试（333 通过 + 1 跳过） | ADR-ARCH-477 |
| ADR-ARCH-477 留下 2 个「要先确认语义」的无守护跨端常量，这轮核实完 | 两个都该守，加了契约测试。`MAX_WEIGHT=100`（`gateway/routing.rs` / `features/gateway/helpers.ts`）：TS 做输入框 max 限制、Rust 校验同一份权重，漂开时用户能填 150 前端放行后端拒绝；`UNKNOWN_AGENT="Agent"`（`routing_publish.rs` / `routing/RoutingSnapshots.kt`）：Rust 发布快照时填这个兜底名、安卓读快照时用它判断「agent 未知」并改显示为「请求」，漂开时安卓会把正常 agent 误判为未知（或反之）。与 ADR-ARCH-477 同一手法（两端各读出值后断言相等，不硬编码）。负向验证：TS 改 150 立刻报「MAX_WEIGHT 两端不一致」，Kotlin 改 "Unknown" 立刻报「UNKNOWN_AGENT 两端不一致」，恢复后全绿。**至此 16 组跨语言同名同值常量全部有守护或已确认语义**。335 项契约测试（334 通过 + 1 跳过） | ADR-ARCH-478 |
| ADR-ARCH-476 的教训是「写扫描已尽必须写清角度」；这轮扫了两个新角度并把已扫尽的角度列成清单 | 两个新角度都干净：① 跨端 RPC 名 22 个分布合理（Rust 发布、Kotlin 读取），`get_quota_snapshots_v2`/`v3` 并存**不是重复**——`get_function_name(transport_version)` 按传输版本协商，且有独立回归测试；② 前端词表 3,959 键 / 105 前缀分组 vs 安卓 1,322 资源键，键名**零重叠**。**已扫尽的角度清单**（写进 ADR）：函数体逐字相同、同名函数、单语句转发、类成员零引用、前端 export 零引用、顶层函数零引用、跨语言同名同值常量、跨端 RPC 名、词表键。**还没扫的**（留给下一轮）：`src/types/sessionAnalysis.ts` 与安卓 `StatsContracts.kt` 的字段对齐；ADR-ARCH-389 之后新增的 CSS 类名；`commands/mod.rs` 46 个命令的拆分（受 ADR-ARCH-114 并发边界约束，需专门窗口）。无代码改动 | ADR-ARCH-479 |
| ADR-ARCH-479 把「CSS 类名」列为还没扫的角度，这轮按 ADR-ARCH-389 的方法复扫 | **差集仍为 0**，但过程中先踩了一个口径坑：第一次只读 `src/index.css` 得到「595 个类名、差集 0」，而 ADR-ARCH-389 记的是 1,356 个——差 2.3 倍立刻暴露漏了文件。核实后发现 CSS 分在 **28 个文件**里（`src/index.css` + `src/styles/*.css` 27 个），`index.css` 单独只有 159 个类名。按全量口径重扫：823 个类名、源码字面量 1,299 个、通配模式 204 条，**差集 0**——与 ADR-ARCH-389 一致，说明期间 8,410→8,414 行的变动没引入死类名。**教训：扫描前先核口径**——把统计出的数量与历史记录比，595 vs 1,356 差 2.3 倍立刻能发现漏了文件；只报「差集 0」不报「扫了多少个」会让下一个人误以为已覆盖全量。无代码改动 | ADR-ARCH-480 |
| ADR-ARCH-480 刚记下「扫描前先核口径」，这轮立刻又踩了一个**工具层面**的同类坑 | `grep -c '#[tauri::command]' src-tauri/src/commands/mod.rs` 返回 **0**，而文件里明明有 46 个命令。排查：文件里没有 NUL 或控制字符（Python 逐字节查过）；`grep -a` 返回 49、`LC_ALL=C grep` 返回 49、`rg` 返回 49——所以是 **GNU grep 在 `C.UTF-8` locale 下把该文件判成二进制**而默认跳过。影响范围是**孤例**（`gateway/mod.rs` 87 与 `quota/mod.rs` 34 两种模式结果一致）。**为什么值得记**：前几轮我写的扫描脚本里有几处用 `grep` 而非 `rg`，那些脚本都漏了这个文件——而它是全仓最大的源文件（383 KB / 10,072 行）；下一个人用 `grep` 扫「零引用函数」「重复实现」会得到「这个文件很干净」的错误结论。做法：扫描 Rust 侧统一用 `rg`（或 `LC_ALL=C grep`），并在脚本里先核「扫到的文件数是否等于仓库文件数」。`rg` 确认 46 个命令名字各不相同、无重复实现 | ADR-ARCH-481 |
| ADR-ARCH-481 记下 commands/mod.rs 上默认 grep 失效，这轮改用 rg 重扫 Rust 侧，顺带发现第二个口径坑 | **坑一：被检查方与引用方范围不同**——第一版把含 tests 的文件整体排除，结果 `stats_query::literal_search_matches` 被判零引用，而它被 `local_stats_v2_tests.rs` 引用 2 处。正确口径：被检查方只看生产文件、**引用方必须含测试**（排除测试是为了不把测试辅助函数当死代码，不是为了忽略测试的引用）。**坑二：`#[test]` 函数被当顶层函数**——9 个 `price_override_dry_run.rs` 的 `the_dry_run_*` 是 `#[test] fn`，而该文件整个就是测试模块（没有 `#[cfg(test)]` 标记，所以「截到 `#[cfg(test)]` 为止」没起作用），这类文件该在被检查方里排除。**最终结论**：282 个 Rust 文件 / 205 个生产文件，顶层函数零引用**只有 1 个** `cache.rs::age_secs`（ADR-ARCH-045 已决策保留）；`commands/mod.rs` 的 46 个命令名字各不相同、无重复、无零引用。所以 ADR-ARCH-481 担心的「前几轮漏了最大文件」**影响有限**——补扫没有新发现，但口径坑本身要记。无代码改动 | ADR-ARCH-482 |
| `PENDING_SYNC_WORK_SQL` 与 `RAW_SYNC_LOGS_SQL` 里 9 行「待清理 codex 记录不算待同步」子句逐字出现两次，漂开时同步会卡住或反复上传，而 SQL 文本没有类型或测试会提醒 | **尝试收拢后放弃**：`concat!` 只接受字面量，常量引用过不了编译（实测 `expected a literal`）；可行替代是 `macro_rules!`（实测能编译），但为 2 处引入宏的复杂度与收益相当，两次尝试都中途失败并回退。**改做守护测试**：`project_dimension_guard_tests` 加 `pending_purge_clause_is_identical_in_both_sync_statements`，从两个常量各提取子句后断言逐字相等——零风险，且把「漂开」从「要人记得两处一起改」变成「改一处就红」。负向验证：`ready = 0` 改 `1` 立刻报「两个 SQL 的待清理排除子句漂开了」。**踩过的坑**：子句以两个 `)` 收尾且中间有换行缩进，`find("))")` 找不到（第一次这么写报「子句要闭合」），改成从 `AND p.ready = 0` 往后数两个右括号。fmt 通过、clippy 0 警告、1,767 条测试（基线 1,766 + 新增 1 条） | ADR-ARCH-483 |
| `fetch_cloud_yesterday_uncached` 里「新签名」与「退回旧签名」两条路径各写一遍逐字相同的八行（POST + 4 个 header + 发出前后各一次会话租约校验） | 抽 `async fn post_yesterday_rpc(app, context, url, payload)`，两处调用，净 +2 行。这段里有两处**容易漏的守卫**——发出前后各一次租约校验；漏掉任一次只在「同步期间会话刚好失效」时暴露（发出前漏→用失效会话发请求，发出后漏→采用已被抢占的结果），而那是最难复现的一类。与 ADR-ARCH-483 的区别：那条放弃收拢是因为 `concat!` 只接受字面量、收拢 SQL 片段必须引入宏；这里是普通函数抽取不需要宏，且守卫逻辑比 SQL 文本更容易写错。fmt 通过、clippy 0 警告、1,767 条测试与基线一致、架构门禁通过（mod.rs 行数 10,072→10,074） | ADR-ARCH-484 |
| ADR-ARCH-484 之后 commands/mod.rs 里还剩 8 组「8 行逐字相同」的块，逐个核完 | **全部不收**。① 5415/5556：`build_local_behavior_analysis` 与 `_with_limit<const SESSION_LIMIT>` 的参数列表相同——后者是泛型重载、前者委托给它，是正确的复用。② 5878/5968：四个查询函数都调 `append_stats_filters_with_entity` 拼 SQL——调同一个辅助函数不是重复实现。③ 7741/7760：壁纸更新的 `#[cfg(target_os = "macos")]` 与 `#[cfg(not(...))]` 两个分支——**条件编译**，运行时只有一份生效、从不同时存在；收拢要把 cfg 提到辅助函数，而两分支的差异（macOS 动态背景 vs 其他平台静态 PNG）本身就要分开编译。④ 8100-8104/8146-8150：ADR-ARCH-483 已决策（守护测试已补，收拢需引入宏）。**补充 ADR-ARCH-474 的判断标准**：文本相同还要看「它们是否会同时存在于一次构建里」——`cfg` 分支、泛型重载、trait 实现这三类即使文本相同也不是重复。无代码改动 | ADR-ARCH-485 |
| ADR-ARCH-477/478 扫的是「同名同值」的跨端常量（给 7 个加了契约测试），这轮扫另一半「同名但取值不同」 | 扫出的命中**全部是巧合同名**，无口径漂移。`MAX_RESPONSE_BYTES` 在 Rust 6 个文件里 2/8/12/16/32/256——各自限制不同的响应体；`POLL_MS` Kotlin 5000 vs TS 30000——安卓路由轮询 vs 前端健康检查，不同节奏；`MAX_PROVIDERS` Kotlin 8 vs Rust 8/64——快照供应商数 vs 存储条目数；`PAGE_SIZE` Rust 2048/500 vs TS 50——账目/设备迁移/请求日志三种分页；`LABEL_MAX_CHARS` Rust 128 vs TS 256——Rust 是项目索引标签的 code point 上限、TS 是行为分析项目名的数据库约束，两处注释各自写了依据。**判断标准**：常量名相同不等于同一概念，要看注释写的约束对象。无代码改动 | ADR-ARCH-486 |
| `wallpaper/WallpaperTimeline` 与 `ui/routing/V2RoutingStage` 各定义一份逐字相同的三个常量（SEGMENT_MS=700 / 段间隔 250 / MAX_PLAY_MS=4000） | `V2RoutingStage` 删本地常量，改用 `private val SEGMENT_MS get() = WallpaperTimeline.SEGMENT_MS.toInt()` 等。**为什么是同一概念**：`WallpaperTimeline` 的注释写着「数字与桌面路由舞台一致（docs/design/routing-animation-v1.md）」——它就是这套时序的权威定义；而 `V2RoutingStage` 的 `perSegment = minOf(SEGMENT_MS, MAX_PLAY_MS / segments)` 与 `WallpaperTimeline.plan(hopCount)` 算的是同一件事（每段 0.7 秒、总时长压到 4 秒内）。漂开时**壁纸与看板的路由动画快慢会不同**，用户看得出，而两处都只是数字、无测试会提醒（`WallpaperTimeline` 有单测，`V2RoutingStage` 那三个是 private）。用 `val` + `get()` 而非 `const`：后者要求编译期字面量，跨对象引用过不了。986 条单测与基线一致 + lint 通过 | ADR-ARCH-487 |
| ADR-ARCH-479 列过「已扫尽的角度清单」，但之后几轮又新增了多个角度，这轮补完整 | 13 个角度逐个写清「扫出什么、收拢了什么、为什么剩下的不收」：函数体逐字相同（收拢多处，cfg 分支/泛型重载/trait 实现不是重复）、同名函数（前端 18 组语义不同）、单语句转发（Rust 删 2 处，安卓 36 个都给业务名字）、类成员零引用（安卓删 2 个，Rust 0 个）、前端 export 零引用（quotaPercent 只服务测试）、顶层函数零引用（安卓删 6 个，Rust 剩 1 个已决策保留）、跨语言同名同值（7 个加契约测试）、同名不同值（全巧合同名）、同值不同名（不同概念）、安卓内同名常量（路由动画时序收进 WallpaperTimeline）、RPC 名（22 个合理）、词表键（零重叠）、CSS 类名（823 个差集 0）。**还没扫的**：mod.rs 46 个命令拆分（需专门窗口）、Rust impl 块内联常量。**三条工具口径坑**（都会导致错误结论）：grep 在 mod.rs 失效、引用方必须含测试、扫描前先核口径。无代码改动 | ADR-ARCH-488 |
| ADR-ARCH-488 把「Rust 的 impl 块内联常量」列为还没扫的角度，这轮扫完 | 4 组**全是外部平台 API 常量，不收**：`CAN_JOIN_ALL_SPACES`(1<<0) / `STATIONARY`(1<<4) 是 macOS AppKit 公开常量（注释写着「Public NSWindowCollectionBehavior values from AppKit/NSWindow.h」，widget_window.rs 还明确说「与 macos_wallpaper_window.rs 相同的两个常量」）；`CREATE_NO_WINDOW`(0x0800_0000) 是 Windows API 常量；`PARSER_VERSION`(1) 是各自解析器版本。**判断标准再补一条**：外部 API/协议定义的常量不属于「唯一真相来源」治理范围——真相在平台文档里不在本仓；收拢会让「这个值来自 AppKit」变得不透明。这与 ADR-ARCH-477/478 守的业务口径常量（MAX_FEE / MAX_WEIGHT / UNKNOWN_AGENT）性质不同：后者是我们自己定的，漂开就是 bug。无代码改动 | ADR-ARCH-489 |
| 读任务池时发现一条**过时记录**：`commands/mod.rs::{append_stats_filters, get_cloud_stats_impl}` 标着「待清理，等拆分时一并处理」 | 核实后**已不存在**：`append_stats_filters` 被重命名为 `append_stats_filters_with_entity` 并搬进 `commands/stats_rows.rs`（现有 8 处调用）；`get_cloud_stats_impl` 已删除（现存的是 `get_cloud_stats_for_query_impl`）。那是 2026-11-28 的快照，之后的拆分已清掉——留着它会让下一个人去找不存在的东西清理。已更新任务池。同表的 `wallpaper.rs::draw_lockscreen_*` 三条核实后**仍然成立**（都标 `#[allow(dead_code)]`、只有定义无调用），与任务池 (S) 的 19 个安卓「未接线」组件同类。**为什么值得记**：任务池开头写着「证据里的数字是测量那天的，先重测」——这条对**计数**成立，但**具体标识符**更容易过时（重命名/删除后名字指向不存在的东西），而「先重测」对标识符不适用（重测什么？）。无代码改动 | ADR-ARCH-490 |
| `commands/price_feed`（在线价格表）与 `models_dev`（模型目录）各写一遍逐字相同的约 20 行（GET → 查状态 → 查 Content-Length → 流式读 chunk 并累计字节数上限），差异只有上限值（2MB/12MB）、URL 与错误文案 | 新建 `src-tauri/src/bounded_http.rs` 导出 `fetch_bounded_bytes(client, url, max_bytes, label)`，两处改为委托；`label` 保持各自的文案说法。**为什么值得收**：这段最容易写错的是**两道上限检查**——只写第一道时 chunked 响应（没有 Content-Length）会一路读进内存，只写第二道时超大响应会先被整个读进来才检查；两种漏法都不报错，只在对方服务器用 chunked 传输时暴露。**与 ADR-ARCH-463 的区别**：那组合并的是「两个不同协议」的校验文案；这组两处读的是同一件事（带上限的 HTTP 响应体）。**怎么找到的**：ADR-ARCH-490 核实任务池时重测 (W) 的重复中文消息（28→27 条），在 27 条里看到这两处的三条网络错误文案，顺着查下去发现背后是同一段逻辑的两份实现——**重复的文案只是重复逻辑的表象**。fmt 通过、clippy 0 警告、1,767 条测试与基线一致、架构门禁通过（新模块登记进架构地图） | ADR-ARCH-491 |
| `gateway/mod.rs` 的 `check_agent_model` 与 `gateway/server.rs` 的 `find_provider` 各写一遍逐字相同的七行与两条错误文案（按 `/` 拆出供应商ID/模型 → 找已启用供应商 → 找不到给错误） | `gateway/mod.rs` 加 `pub(crate) fn resolve_enabled_provider(providers, model)`，两处改为调用；`check_agent_model` 保留它自己更完整的部分（路由组前缀、模型名合法性、软警告）。**为什么值得收**：这是**同一次请求的两个阶段**（校验阶段 vs 实际转发阶段），漂开时会出现「校验通过但转发拒绝」或反过来，表现为「模型列表里明明有、却报没有启用的供应商」这类难复现的错，而两条路径的测试各自都绿。**与 ADR-ARCH-463 的区别**：那条是「两个不同协议」不合并；这组两处做的是同一件事。**怎么找到的**：沿 ADR-ARCH-491 的路径——重复的文案只是重复逻辑的表象；在 25 条重复中文文案里看到这两处的两条模型名错误文案，查下去发现背后是同一段逻辑。fmt 通过、clippy 0 警告、1,767 条测试与基线一致 | ADR-ARCH-492 |
| ADR-ARCH-491/492 连续两轮沿「重复文案 → 重复逻辑」找到实质改进，这轮把 23 条里剩下的三组「模型名/接口地址」逐个核实 | **都不合并，但理由各不同**：① 「模型名无效」在 mod.rs 与 store.rs 是**两个不同对象的校验**（请求里的模型名 160 字节/查控制字符 vs 供应商配置里保存的模型列表 128 字节/只查空白），合并会强行统一两个本该不同的阈值；② 「接口地址缺少主机名」在 policy.rs 的 `classify` 与 `resolve` 是**同一文件内同一行写两次**——抽 `host_of(url)` 技术上可行，但两行极简、抽完多一层间接，按 Deletion Test 扩散量只有 2 行，判定不值得；③ 「供应商接口地址无效」在 probe.rs 的 `models_url` 与 server.rs 的 `upstream_url` 是**两条不同路径**（模型列表端点 vs 实际转发端点），只是共用错误文案。**判断标准再补一条**：收拢的收益要看**这段逻辑有多容易被写错**，不只是「有两份」——`resolve_enabled_provider` 值得收是因为它有七行且两阶段漂开会导致「校验通过但转发拒绝」；`host_str` 那两行不值得因为只有一行且不会漂开。无代码改动 | ADR-ARCH-493 |
| ADR-ARCH-491/492/493 沿「重复文案 → 重复逻辑」处理了几组，这轮把 23 条**全部核实完**并检查了新角度（错误转换惯用法） | 剩余几组判定：① 「路由组没有可用成员」在 request_log.rs 与 server.rs 是**同一错误的两处消费**（写日志 vs 返响应），不是两份逻辑，跨模块共享 12 字常量收益极低；② 「凭据读取繁忙，请稍后重试」三处**语义与措辞都不同**（转发路径信号量满 / 后台健康探测用「凭据读取繁忙。」无「请稍后重试」/ 测试夹具模拟数据）；③ 「保存设置失败」两处都在**测试代码**里；④ 「价格表必须是 JSON 对象」是同一条规则的两层（命令入口与解析器）。**新角度 `map_err` 惯用法不收拢**：Rust 侧 393 处 `.map_err(|e| e.to_string())` + 180 处 `.map_err(|_| "…".to_string())`，全仓无统一助手——但这是把 `Result<T, E: Display>` 转 `Result<T, String>` 的**标准惯用法**，`to_string()` 零成本；抽助手会让 573 个调用点各多一层调用，按 Deletion Test 删掉抽象复杂性不会扩散。**判断标准再补一条**：语言惯用法不属于重复实现（与 ADR-ARCH-489 的外部平台 API 常量同类）。无代码改动 | ADR-ARCH-494 |
| ADR-ARCH-490 发现任务池里一条过时记录（`append_stats_filters` 已重命名），这轮又发现第二条：(W) 写着「等拍板哪些是同一语义」，而 ADR-ARCH-491/492/493/494 已把 23 条逐条核实完 | 把 (W) 从「等拍板」改为「已核实完」：实测 23 条（历史 33 条/73 处 → 28 条 → 23 条），其中 2 条背后是真重复逻辑并已收拢（`bounded_http.rs`、`resolve_enabled_provider`），其余 21 条逐条判定不合并（理由：两个不同协议 / 两个不同对象的校验阈值不同 / 同一错误的两处消费 / 三处语义与措辞都不同 / 测试代码里的模拟数据）。**拍板的问题已不存在**：原条目要拍的是「哪些位置属于同一句话」，现在每条都已有判定与依据（依据是 ADR-ARCH-493 补的标准：收拢收益要看这段逻辑有多容易被写错，不只是「有两份」）。**为什么值得记**：与 ADR-ARCH-490 同类但更隐蔽——数字过时任务池开头已提醒「先重测」，而**结论过时**（「等拍板」→ 已核实完）没有任何机制提醒。做法：每轮收尾把已核实完的条目改掉状态，不只更新数字。无代码改动 | ADR-ARCH-495 |
| ADR-ARCH-464 把前端两份备份清单收成一份 `AgentBackup`，但当时只看了前端；后端同一个线协议类型仍有三份（`agent_config.rs` 的 `AgentBackupView`、`codex_config.rs` 的 `CodexBackupView`、`quota/claude_setup.rs` 的 `ClaudeStatuslineBackup`），字段与修饰完全相同 | 三份收成 `gateway/agent_config.rs` 的 `AgentBackupView`（经 `gateway/mod.rs` 导出）；`codex_config.rs` 与 `quota/claude_setup.rs` 删本地 struct 改为导入，`commands/mod.rs` 的 `ClaudeQuotaSetup.backup` 改类型。不新增依赖方向：`claude_setup.rs` 本来就 `use crate::gateway::{atomic_write, line_diff, version}`，而 `gateway` 不依赖 `quota`。**为什么不留别名**：改法上有一个看似更安全的选择（`pub use ... as CodexBackupView` 把旧名字留成别名），已试过并放弃：别名不带来任何语义信息，只会让下一个人以为它们是不同类型；按 Deletion Test 删掉别名后复杂性消失（调用方只多写一个实际类型名），所以别名该删。**为什么值得收**：后端加一个字段要改三处，而漏改一处只表现为「某个面板少一个字段」（字段全是可选语义，不报错、无测试红）——正是 ADR-ARCH-493 那条「收拢收益要看这段逻辑多容易被写错」的标准。线协议不变：不改任何字段与命令返回形状。`tests/quota_parser.rs` 的测试 crate 把 `src/` 按路径原样编入、自己有一个 `mod gateway` 垫片，所以它的基子里跟着加一条导出（而不是在测试里重定义一份）。fmt/clippy 通过，cargo test 全绿 | ADR-ARCH-496 |
| ADR-ARCH-496 收拢备份清单时用「字段集合相同」扫了全部 Rust struct，发现同一个线协议还有另外两组重复：`AgentApplyResult`/`CodexApplyResult`（`config_path`/`changed`/`version`/`backup_created`）与 `AgentRestoreResult`/`CodexRestoreResult`（`config_path`/`removed`/`version`） | `codex_config.rs` 删两份本地 struct，`apply()`/`restore()` 返回 `agent_config` 的权威类型；`gateway/mod.rs` 的导出与 `codex_apply`/`codex_restore` 签名跟着改，同样不留别名。**这一组比备份清单更明确**：前端 `features/gateway/types.ts` 一直只定义一份 `AgentApplyResult`/`AgentRestoreResult`，而 `api.ts` 里 `codexApply`/`codexRestore` 返回的正是它们——后端那两份从来没有对应的第二个前端类型，只是内部多写的一份形状。线协议与命令返回形状不变。**判据扩容**：`findDuplicateBackupViewStructs` → `findDuplicateWireProtocolStructs`，从只守备份清单扩成守三组字段指纹（`WIRE_PROTOCOL_FIELDS`），权威文件整体白名单。fmt/clippy 通过，cargo test 全绿（1,767 + 267 + 5），test:architecture 98 条全绿 | ADR-ARCH-497 |
| 更早的 ADR 已把「退避秒数」与 `Retry-After` 解析抽进 `quota/mod.rs`（理由是「两条路径只差在服务商 id 从哪来」），但**状态读写这一层没跟着走**：`quota/custom.rs` 与 `quota/balance/mod.rs` 各有一份 `RateLimitState`（三个字段逐字相同）、两个常量（schema 版本 1、1KB 上限）与四个操作 | `quota/mod.rs` 新增权威的 `RateLimitState`、两个常量与四个操作（`load_rate_limit_state_unlocked` / `rate_limit_is_active` / `register_rate_limit` / `clear_rate_limit`），**按 `file_name` 参数化**；两个调用方各留一个按本地参数取文件名的薄封装（`&CustomQuotaEndpointConfig` / `&str` provider_id）——两条路径真正的差异只有「文件名怎么拼」（`quota_rate_custom_*` vs `quota_rate_balance_*`）。**漂移风险是真实的**：两处校验规则语义相同而写法不同（`custom.rs` 用 `match` + 提前返回，`balance/mod.rs` 用 `and_then` + `valid.then_some`），改一处必漏另一处，后果是「某一条来源的限流状态被静默丢弃」而编译与测试都不红。薄封装按 Deletion Test 保留：删掉后「文件名怎么拼」会扩散到每个调用点。文件名、schema 版本、体积上限、退避策略与校验区间都没改，对外行为不变。fmt/clippy 通过，cargo test 全绿（1,767 + 267 + 5） | ADR-ARCH-498 |
| 任务池 (X) 记着安卓三份 `*ReadFailure` 枚举「等拍板是否算同一语义」，并列出三条「实质差异」；核实后有两条不成立 | 「三个 `FormatException` 没有共同父类」**不成立**——三者都继承 `IllegalArgumentException`。「维度多判一条 `DashboardAuthExpiredException`」**不是产品语义差异而是判断位置不一致**：维度与路由都经 `DashboardRepository.readWithStoredSession` 读取、都可能收到该异常（`refreshToken` 在 `gateway.refresh` 返回 400..403 时抛出），维度把判断放在 `classify` 里，路由的 `classify` 不认它、于是 `WallpaperReader.kt` 在 `classify` 之外单独 catch 补判；rhythm 不走该路径，不判是对的。**已修**：判断收进 `RoutingReadFailure.classify`，`WallpaperReader` 删补判分支与随之不用的 import，并补 `RoutingSnapshotsTest` 的 `classify` 单测（五条分支各锁一次——此前 `RoutingReadFailure.classify` 一条单测都没有，而维度那份有）。壁纸路径结果与改前逐字相同，变化只在于这个判断现在只有一个位置。**剩下仍要拍板**：三份 `render()` 映射到三套资源键（合并后要按来源分发，是新增分支）；三个 `FormatException` 虽同父类但各自断言本模块契约字段，合并会让「哪个契约坏了」这个信息消失。任务池已把两条不成立的依据划掉。`testDebugUnitTest` 986 → **987 条、0 失败**，`lintDebug` 通过 | ADR-ARCH-499 |
| 按「同名同值常量跨文件」扫 Rust 找出 20 组，逐组判断 | 4 组是外部平台 API 常量（ADR-ARCH-489 已判不收）、1 组是解析器版本号，剩下两组是**我们自己定的业务口径**且是影子副本：`MAX_FUTURE_CLOCK_SKEW_SECONDS`（权威在 `quota/mod.rs` 且被 antigravity / codex_sessions / claude / balance/experimental / persisted_envelope / tests 六个模块导入，`alerts.rs` 却另写一份私有副本）与 `ERROR_CHARS`（`health.rs` 与 `probe.rs` 各一份）。**为什么值得收**：漂开的后果是静默的——同一条额度快照在「告警判定」与「信封校验」两条路径上会得出不同的合法性结论，而两条路径都不报错；两个面板会截出不同长度的同一段错误。**与 ADR-ARCH-489 的界线**：外部平台常量的真相在平台头文件（改它等于改平台语义，收拢反而让「这个值来自 AppKit」变得不透明）；这两组的真相在本仓，两处不一致就是 bug。两个 `clip()` 不收拢：`health.rs` 的先 `redact()` 再截断（抹掉凭据形状），`probe.rs` 的直接截断，脱敏要求不同。四个常量的值都没改。fmt/clippy 通过，cargo test 全绿（1,767 + 267 + 5） | ADR-ARCH-501 |
| `gateway/content_stream.rs` 与 `gateway/ledger.rs` 各定义一份 `MAX_SSE_LINE_BYTES = 1MiB` 与 `MAX_SSE_EVENT_BYTES = 2MiB` | 权威定义留在 `content_stream.rs`（`content_capture.rs` 的模块注释本就写着「SSE framing 与 stream rendering 住在 `content_stream`」），提升为 `pub(crate)`；`ledger.rs` 删本地定义改 `pub(crate) use super::content_stream::{…}`，`server_tests.rs` 的 `ledger::MAX_SSE_LINE_BYTES` 引用经 re-export 保持不变。**两条路径的失败策略有意不同、不是重复**：`ledger::SseLines`（转发主路径）超限返回 `Err` 拒绝整个响应，`content_capture`（内容采样旁路）超限丢弃该行/事件并标记 `truncated` 继续解析。**但上限值是同一个口径**——「上游 SSE 单行不超过 1MiB、单事件不超过 2MiB」是网关对上游的资源边界，不是两个解析器各自的决定；上限各写一份时，漂开会让主路径与采样旁路对同一个上游给出不同结论（一边在 1MiB 报错、另一边到 2MiB 才报错）。两个上限的值、失败策略与错误文案都没改。fmt/clippy 通过，cargo test 全绿（1,767 + 267 + 5） | ADR-ARCH-500 |
| 扫「同一个错误码字面量在 Rust 与 Kotlin 两端各写一遍」时发现 quota 原因码在两端各有一份映射表，而没有任何判据核过它们的差集 | 实测：云端 wire 枚举 ∩ 契约注册表 = 27 个安卓可能收到的码，其中 **12 个** Kotlin 的 `quotaReasonText` / `quotaRecoveryGuide` 都不认。两处 `when` 都有 `else` 兜底，未覆盖的码不会崩、不会报错，只会显示 `quota_reason_unknown`（「未知」）——桌面端本机来源失败时，安卓用户看到的是「未知」。**没当场修**：修它要给 12 个码各写一条中英文案，而这 12 个全是桌面端本机来源的失败，安卓上的正确提示是「请到桌面端查看」还是逐条给具体原因要产品拍（记入任务池 (V)）。**能立刻做的**：新增第 44 条判据 `findUnmappedQuotaReasons`，让差集不能无声变大。判据用**条数基线**（12）而不是逐个列名——列名要把含竞品名的 wire 键硬编码进脚本（公开仓库红线不允许），且缺口修掉后还得同步删名单；缺口缩小不报，只有超过基线才报。判据第一版按「表格第一列的第一个码」解析契约，漏了一格多码的 5 行（实测可达 25 个、缺口 10 个），已修正为取第一列整段逐个抓码（可达 27、缺口 12）。`test:architecture` 98 → **101 条**全绿；`check:architecture`、`check:docs`、`check:sensitive` 通过 | ADR-ARCH-503 |
| ADR-ARCH-503 发现 12 个 quota 原因码在安卓显示「未知」并加了判据，顺着这条线核实了两件事 | **一、桌面端是全覆盖的**：`src/utils/quotaDisplay.ts` 的映射表 43 个键与契约注册表 43 个码差集为 0，`zh.ts`/`en.ts` 的 `quota.reason.*` 键差集也是 0——这 12 个码的语义在桌面端是明确的，每个都有独立文案。这把任务池 (V) 的选项从「文案怎么写」收窄成两条：安卓复用桌面端同样语义（12 条文案，信息完整但安卓用户看到「app-server 超时」并不能自己解决），或统一提示「额度来源暂不可用」（1 条文案，契约给这些码的「安全默认呈现」几乎全是「显示 LKG / 通用受控错误」，而 `source_temporarily_unavailable` 已经映射到这句）。**二、云端白名单有 1 个死码**：`claude_statusline_authorization_required` 在 `quota_snapshot_reason_valid_v1` 的接受列表里，但 Rust 侧完全不产出、契约也没登记——服务端接受一个未登记的码，与契约 §4「新增 code 必须先在此登记」相反；补登记还是删掉要问人（可能是历史遗留或预留）。**为什么值得记**：这类「白名单接受未登记的码」落在 ADR-ARCH-503 判据的交集之外（契约没登记 → 不在可达集合里），判据不会报它——差集类判据只守它定义的那个方向；实测只有 1 个，单独立判据成本高于收益，记下来比机器化划算。无代码改动，check:docs 与 check:sensitive 通过 | ADR-ARCH-504 |
| 两个新角度：同名 trait/interface 跨文件、多余 pub use | **同名 trait/interface**（Rust 2 组、Kotlin 0 组）全部不收：`PublishIo`（budget_publish / routing_publish / usage_dimensions_publish）三份方法集完全不同（预算 6 个、路由 6 个、维度 12 个），各自服务自己的发布流程；`Backend`（autostart.rs / autostart/windows.rs）前者 4 个方法管自启动快照与开关、后者 3 个方法管注册表槽位读写——同名但不同契约，与 ADR-ARCH-502 的 `EVALUATION_LOCK` 同类。**多余 pub use**：21 个 `mod.rs` 逐个核，严格匹配下 **0 个**（与状态页「多余导出 0」一致）。**扫描口径的坑**：第一版正则把 `pub(crate) mod xxx;` 误当成 `pub use`，报出 4 个「零引用」（cloud_session_store / ledger_export / maintenance / stats_rows），它们其实是 `mod` 声明、被 `#[tauri::command]` 宏按路径注册；改成「整行以 `pub use` 开头且不跨行」的严格匹配后归零——与 ADR-ARCH-481 的 `grep` 在 `mod.rs` 失效同类，扫描 `mod.rs` 时工具口径要先核。**顺带核实**：跨层访问已被门禁完整守住（`FORBIDDEN_EDGES` 六条全部生效、`KNOWN_EXEMPTIONS` 为空）。无代码改动 | ADR-ARCH-505 |
| 扫「`src/utils` 里调 Tauri IPC」（验收标准「业务逻辑与 UI、存储、框架和外部服务合理解耦」对应的维度）时发现 `src/utils/contracts/costProfile.ts` 直接 `import { invoke }`，而 `utils/contracts` 下 6 个生产文件里只有它一个这么做 | 顺着查下去发现问题比「框架泄漏」大得多：**整套功能没有接线**。Rust 侧 `cost_profile/{mod,model,cycle}.rs` 1,921 行实现 + 1,832 行测试，4 个命令注册进 `lib.rs:1239-1242` 的 `invoke_handler`；前端 `costProfile.ts` 674 行（4 个 IPC 包装 + 5 个解析函数）+ 487 行契约测试；`devMockTauri.ts` 有 4 个命令的 mock。而**生产 UI 对它的引用是零**：没有 `.tsx` 引用 `CostProfile` 系列类型、`components/settings` 与 `features` 里没有相关设置项、除测试外没有任何地方调那 4 个包装。规模约 4,900 行，是任务池 (S)「366 行未接线 UI 组件」的 13 倍，且此前不在任何条目里。**不是死代码**（实现完整、有测试、已注册），是「已实现但界面没接上」——要拍板是「马上要接线的进行中工作」还是「已被替代的旧实现」，前者保留等界面、后者删 4,900 行；判据沿用 (S) 的「有没有一个已生效的替代物」，目前看不到替代物所以保留并问人，记入任务池 (W2)。**顺带核实那条「utils 调 IPC」不是问题**：`costProfile.test.ts` 用 `mockIPC` 模拟后端、验证的正是「Rust 返回的形状能被 `parse*` 正确解析」，测的是跨端契约，mock IPC 是手段而非妥协；真正的问题是那 4 个包装只有测试在用。无代码改动 | ADR-ARCH-507 |
| 扫「Rust 注册的命令里哪些前端生产代码零调用」，严格口径下 5 个：`autostart_supported`、`detect_scan_agents`、`get_claude_statusline_command`、`show_widget_window`、`toggle_widget_window` | **删掉 `autostart_supported`**（判据沿用 (S) 的「有没有一个已生效的替代物」）：它的注释写着「设置页据此决定显示开关还是『应用内暂不支持』」返回 `bool`，而设置页 `ScanStartupSection.tsx:93` 调的是 `get_autostart_status`（返回 `Status { supported, enabled, error }`，信息更全）；`ScanStartupSection.test.tsx:53` 有一条 `not.toHaveBeenCalledWith("autostart_supported")` 证明迁移已完成。`crate::autostart::supported()` 本身不删（`status()` 内部在用），只删 `commands::autostart_supported` 命令包装 + `lib.rs` 注册 + `build.rs` ACL + `devMockTauri.ts` mock + 那条已恒真的测试断言。**由此加第 46 条判据 `findCommandRegistryDrift`**：三份命令注册表（`generate_handler!` / `build.rs` 的 `APP_COMMANDS` 喂给 `tauri_build::AppManifest` 生成 ACL / 全仓 devMock case）必须一致——漏 `build.rs` 则命令注册了但 ACL 没放行、运行时被拒；漏 devMock 则浏览器里该功能不可用而测试都绿。判据立刻抓到 2 个缺口（`peer_sync_import_providers` 与 `peer_sync_preview` 没有 mock，而 `PeerSyncCard.tsx` 在生产代码里调它们），已补 mock。**扫描口径的两个坑**：① 第一版只按 `invoke('字面量')` 统计，报出 18 个「零调用」，实际很多是动态命令名（`const cmd = mode === 'signIn' ? 'supabase_sign_in' : ...`）或带泛型的 `invoke<Record<string, unknown>>('get_prices')`，改成「命令名是否以任何形式出现」后降到 5 个；② 第一版只扫 `devMockTauri.ts` 一个文件，报出 42 个「缺 mock」，实际 gateway 的在 `src/features/gateway/devMock.ts`（前者转发），改成扫全仓 `case '...':` 后降到 2 个。剩下 4 个死命令找不到替代物，保留并问人（任务池 (W3)）。fmt/clippy 通过、typecheck 0 错误、判据自测 103 → 105 条全绿、三道门禁通过；状态页 `commands/mod.rs` 10,074 → 10,068、`devMockTauri.ts` 2,733 → 2,747 | ADR-ARCH-508 |
| ADR-ARCH-508 用「按注册表扫已实现但零生产调用」找出 5 个死命令与 4,900 行未接线功能，同一手法用在另外两个注册表上 | **Supabase RPC**：90 个函数里 61 个在 Rust 与 Kotlin 侧「零提及」，但绝大多数是数据库内部函数（`validate_*` / `purge_*` / `tokenledger_*_v2` 辅助函数），被 SQL 内部调用、不需要客户端提及；收窄到客户端入口类（`get_`/`upsert_`/`replace_`/`sync_`/`list_` 前缀）后只剩 4 个，逐一核实全部有合理解释（`get_dashboard_stats_v2_base_t63` 是 v2 的基座被 SQL 内部调用；`get_quota_snapshots_v1` 与 `replace_quota_snapshots_v1` 是旧版本、`grant execute` 给了 anon/authenticated、契约文档明说 v2/v3 并存是版本协商；`sync_token_log` 是 SQL 内部调用）。**Tauri capability 重叠**：7 个文件共 175 个权限项、去重后 160 个，13 个权限出现在多个 capability（`allow-get-settings` 在 main/wallpaper/widget 三处）——**这不是重复**：同一个命令要授权给不同窗口就必须出现在各自的 capability 里（权限无法跨 capability 继承），而且 `tests/tauri-command-acl.test.mjs` 的 `surfaceCommands` 精确声明每个窗口该有哪些命令、`validatePolicy:123-125` 逐窗口断言相等，重叠是被精确审计过的。**顺带核实** main 窗口的权限按域分在两个文件（`main-app.json` 125 个 + `gateway.json` 29 个，零重叠、后者全是 `allow-gateway-*`）是按域组织而非分散。已扫尽清单从 20 个角度补到 22 个。无代码改动 | ADR-ARCH-509 |
| 任务池 (W3) 记着 4 个「零生产调用但找不到替代物」的死命令，这轮核实发现其中 `get_claude_statusline_command` **有已生效的替代物** | 按 (S) 的判据「有替代物 → 删」删掉。**替代关系是代码自己写着的**：`commands/mod.rs:70-73` 的注释说它「只给 `"command": …` 这一行**片段**，既没有外层 `statusLine` 对象也没有 `"type"`，用户复制过去无法直接使用——这是『两个开关都开了却一直读不到』的根因」，于是改成 `claude_helper_command()` 返回完整可粘贴对象、设置页从 `preview_claude_statusline_setup` 的 `settingsBlock` 拿它。**实测生产代码零调用**：`useQuotaClaudeStatusline.ts` 里 `claudeStatuslineCommand` 只是初始占位文案（`useState(t('qs.claude.readingPath'))`），设置页从不调这个命令；`QuotaSection.test.tsx` 里 4 处 `if (command === 'get_claude_statusline_command')` 是 `mockImplementation` 的兜底分支，命令删掉后永远不命中——一并删掉。`statusline_settings_command()` 本身保留（`get_claude_quota_setup:170` 与 `quota_setup_command_tests.rs:47` 仍在用）。同样改五处（命令包装 / `lib.rs` 注册 / `build.rs` ACL / `capabilities/main-app.json` 权限 / devMock）。fmt/clippy 通过、typecheck 0 错误、`tauri-command-acl` 12 条全绿（命令数 154 → 153）、判据自测 105 条全绿、架构门禁通过；状态页 `commands/mod.rs` 10,068 → 10,061、`devMockTauri.ts` 2,747 → 2,745。(W3) 剩 3 个：`detect_scan_agents`、`show_widget_window`、`toggle_widget_window` 仍找不到替代物 | ADR-ARCH-510 |
| 任务池 (W3) 记着 `show_widget_window` 与 `toggle_widget_window` 零生产调用但「找不到替代物」，核实发现**替代物一直都在，只是走 Rust 内部路径而非前端 IPC** | **三者的调用方对比**（`widget_window.rs`）：`dismiss_on_main_thread` 托盘 2 处 + `hide_widget_window` 前端在用（`WidgetView.tsx:297`）；`toggle_on_main_thread` 托盘 2 处（`lib.rs:988/1045`）但 `toggle_widget_window` 前端零调用；`show_pinned_on_main_thread` **无内部调用**、`show_widget_window` 前端零调用。`toggle_on_main_thread` 的注释写着「**托盘单击/菜单『显示 / 隐藏挂件』**」——托盘是它的正主，前端包装是多余的；`show_widget_window` 更弱：`show_pinned_on_main_thread` 的**唯一**调用方就是这个命令包装，而包装前端零调用、无测试覆盖，**整条链都死了**，删时连带删掉 `show_pinned_on_main_thread`（否则变成新的死代码），`show_pinned` 本身保留（`lib.rs:1102` 仍在用）。同样改五处。**由此补一条判定标准**：判断「死命令有没有替代物」不能只看前端有没有别处调它，还要看**底层函数有没有 Rust 内部调用方**——同一个能力可能通过托盘/菜单/定时器走内部路径，只查前端会误判成「找不到替代物」。fmt/clippy 通过、typecheck 0 错误、`tauri-command-acl` 12 条全绿（命令数 153 → 151）、判据自测 105 条全绿、三道门禁通过；状态页 `devMockTauri.ts` 2,745 → 2,743。(W3) 只剩 `detect_scan_agents` | ADR-ARCH-511 |
| ADR-ARCH-511 删 `show_widget_window` 时连带删掉 `show_pinned_on_main_thread`（唯一调用方是被删的包装，否则会变成新死代码），这条手法可以推广成判据：扫「`#[tauri::command]` 包装独占的下层函数」 | **实测 45 个候选，绝大部分是 `xxx` → `xxx_impl` 的标准包装**（`get_settings` → `get_settings_impl`、`refresh_scan` → `refresh_scan_impl`、`cleanup_db` → `cleanup_db_impl`、`list_quota_balance_sources` → `list_quota_balance_sources_impl`……）。**不收拢也不加判据**：`#[tauri::command]` 要求签名是 `State<'_, Arc<AppContext>>` 而实现要 `&AppContext`——`_impl` 存在的目的就是把 Tauri 的状态注入与业务实现分开（`commands/mod.rs:289` 的 `get_settings_impl(state.inner())`），删掉它会把 `State` 解包混进业务实现、让实现无法脱离 Tauri 独立测试。**与 ADR-ARCH-504 补记、ADR-ARCH-508 同类**：「看起来同类的问题，守护机制/设计意图可能完全不同」——机器化前必须先看模式是否普遍且有意，45 处同型就是有意的信号，而只有 1 处（上轮那个孤儿）才是该修的；**单例靠删除时顺手处理，模式靠判断不靠判据**。顺带核实 (W3) 最后一个 `detect_scan_agents`：`scanner/runner.rs:500` 的 `detect_local_agents()` 是完整业务能力（探测 24 个本机 agent 目录，注释写着「只读、不启子进程、不读凭据内容」），但唯一调用方是这个命令包装、前端类型 `DetectedScanAgent` 零使用、无测试覆盖——与成本档案同型（实现完整但界面没接），需产品判断「是否要做『显示本机可扫描 agent』这个功能」，保留并问人。无代码改动 | ADR-ARCH-512 |
| 上轮确认「判据守着的数字不会过时」，顺着对比三个棘轮发现敏感词棘轮缺两环 | **对比**：`check-hardcoded-copy.mjs` 有 `improvements`（变少要报）与 `validateBaseline`（基线格式校验）；`check-architecture.mjs` 的豁免表注释写着「豁免项失效也要报出来，避免豁免表腐烂成一张没人敢动的白名单」；而 `check-sensitive-terms.mjs` 的 `ratchetViolations` **只报变多**、**不校验基线格式**。两环缺失都是真实风险：只拦「超过基线」时清理存量后基线不会跟着降，下次加回同样数量也不会红，棘轮失去持续收紧能力；基线格式坏了（`check-hardcoded-copy` 的注释记着一次手误把键写成 `Object.entries(array)` 的产物、值变成 0..7）则**静默失效，比不装还危险**。**实测基线确实已过期**：补上后立刻报出 8 个条目（导入功能主实现 52 → 49、设置卡片 34 → 32、中英词表各降 1、导入测试 27 → 26、安卓契约测试 2 → 1、用量摘要 2 → 1、一份安卓原型 1 → 0 已清零），**基线从建立那天起就没收紧过**——总存量 535 → 实际 524。做法：新增 `validateBaseline`（键含逗号或条数非正整数要报）、`ratchetViolations` 增加「变少要报」、基线按实际值收紧（65 文件 → 64、总存量 535 → 524）、导出 `countTree`。**实现踩的坑**：`counts` 是 Map，我第一版用 `Object.entries(counts)` 遍历——**Map 的 `Object.entries` 返回空数组**，两类检查都静默失效；已改 `for (const [file, count] of counts)` 并在代码里写明原因。这类 bug 的特征是「不报错、只是不生效」，所以自测必须覆盖真实形态（现有自测已用 Map，未被掩盖）。判据自测 8 → 10 条全绿、三道门禁通过 | ADR-ARCH-513 |
| ADR-ARCH-513 给敏感词棘轮补了「变少要报」（报错），同一手法用在文案棘轮上时发现它已经有 `improvements` 但只 `console.log`、不 `return 1`（`check-hardcoded-copy.mjs:347` 安卓侧、`:367` 桌面侧）——看起来是同一个缺口 | **不该照抄**。文案棘轮的数字已有**第二重守护**：`findStatusPageDrift` 读 `hardcoded-copy-baseline.json`、核 README 第 58 行写的「434 条 / 20 文件」是否等于基线实际值，基线一旦过期状态页数字判据会红；而敏感词基线的数字此前**没有任何判据核**（README 第 61 行写的数字没人比对），这才是 ADR-ARCH-513 要补它的真正原因。且文案迁移是进行中的工作（任务池 (R) 说「按域分批迁移中」），一次迁移会一次性把某文件基线降很多，「变少就报错」会让每次迁移都必须立刻同步改基线与 README——而这两处已有判据守，报错只制造摩擦。当前基线与实际完全一致（桌面 434/20、安卓 116/22，`check:copy` 实测确认），没有过期。**由此补一条判定标准**（与 ADR-ARCH-504 补记、ADR-ARCH-508、ADR-ARCH-512 同族）：同一个机制在不同判据上的严格程度可以不同，取决于它有没有第二重守护——机械照抄「让所有棘轮一致」会把有意的宽松变成摩擦。无代码改动，三道门禁通过 | ADR-ARCH-514 |
| 题目列出的领域里「错误处理与重试机制」「日志与可观测性」还没系统扫过，这轮扫完 | **错误处理**：按「错误枚举的取值集合是否跨文件重复」扫，**0 组**——10 个 Rust 错误枚举（`QuotaRpcError` / `BoundedReadError` / `ScanFailure` / `AppServerFailure` / `FallbackCliFailure` / `ClaudeNativeFailure` / `AntigravityFailure` / `ProbeError` / `SnapshotFailure` / `OpenError`）与 3 个前端错误类命名与取值都不同，各自服务自己的失败语义。**重试机制**：3 处指数退避实现参数与语义都不同，不收拢——`gateway/routing.rs`（基础 30s、指数上限 16、封顶 300s，成员级冷却）、`gateway/routing_health.rs`（基础 60s、指数上限 3、封顶 300s，健康探测阻断）、`quota/mod.rs`（指数上限 6、封顶 3600s，与 `Retry-After` 取较大值，已被 ADR 收拢为 `rate_limit_backoff_seconds`）。**特别核实一组同值不同名**：`COOLDOWN_MAX_SECS` 与 `BLOCK_MAX_SECS` 都是 `u64 = 300`，但基础值（30 vs 60）、翻倍规则（按 strikes 上限 16 vs 按 block_level 上限 3）、用途都不同——封顶相同是巧合，与 ADR-ARCH-501「同名同值但分属不同对象」同类。**日志与可观测性**：统一用标准 `log` crate（`warn!` 115 / `info!` 32 / `debug!` 29 / `error!` 17），无自建包装；已有判据 `findRawErrorTextDrift` 只管前端三个 setter 不管日志是**合理的**（日志与用户文案是不同出口：前者要可诊断、后者要可读）；核实处理上游响应的模块（`quota/`、`content_sampling.rs`、`probe.rs`）没有把 body/text 写进日志，需要脱敏处都有 `redact` 包裹且有测试。无代码改动 | ADR-ARCH-521 |
| ADR-ARCH-523 到 528 六次用不同口径把「跨端联合类型」的守护从 1 个补到 29 个，自然的下一个问题是「跨端 struct 的字段级契约」要不要也这样守护 | **实测规模**：Rust 侧 185 个 `derive(Serialize)` struct、TS 侧 493 个 interface/type、70 个同名；只算 `pub` 字段（私有字段不序列化）后 59 个有字段交集，其中 50 个字段完全一致、9 个有差异。**但这 9 个差异经核实全部不是漂移，而是口径问题**：`HealthReport`（Rust 7 vs TS 4）是 `health.rs` 里有**两个** `HealthReport`（生产 + 测试），扫描取了错误的定义，权威定义实际 4 = 4 一致；`AppSettings` / `CloudConfig` 的 TS-only 全是 snake_case——TS 侧有**两套** interface（给 IPC 用的 snake_case 与给 UI 用的 camelCase），机械比对会把它们当成漂移；`AnomalyFinding.lastAt` / `ModelsDevCandidate.score` 都是**私有字段**（无 `pub`）不序列化；`RouteAttempt` / `WebhookEndpoint` 是 Rust 侧与 TS 侧**不同语义的结构**只是碰巧同名。**为什么不做**：① 口径复杂度远高于枚举——枚举只有「取值集合」一个维度，struct 有字段名、camelCase/snake_case 转换、可选性（`probe?` vs `probe`）、同名多定义、两套 interface 五六个维度，机械比对必然大量误报；② 已有精确先例——`tests/frontend-contracts.test.mjs:4408` 的「AppSettings 的字段在 Rust 与 TypeScript 两侧一致」做了双向比对 + **豁免登记表（Rust-only 字段必须写明理由）+ 登记表失效检查**，说明字段级契约需要人工判断哪些字段是「Rust-only 且前端不需要」；③ 为 59 个类型各写一份带豁免表的守护，成本远高于它拦下的东西，且会诱使下一个人为了通过门禁而机械补齐字段（那正是「为了形式统一而合并语义不同的概念」）。**顺带核实第七个口径（Kotlin）**：安卓侧 54 个 `enum class` 与 Rust 侧 36 个 `derive(Serialize)` enum **交集为 0**——安卓只读云端快照、不直接消费 Rust 的序列化，命名完全不同，符合架构。无代码改动 | ADR-ARCH-529 |
| 题目列出的领域里「数据访问与缓存」还没系统扫过，这轮扫完 | **三个同名 `struct StoreFile`**（`gateway/routing.rs:713` / `gateway/probe.rs:48` / `gateway/store.rs:68`）不收拢：它们是三个不同文件的持久化格式（`groups` / `settings` / `providers`），只有 `schema_version` 相同——与 ADR-ARCH-501 的 `CONFIG_SCHEMA_VERSION` 同类，合并会让「哪个文件升版」这个信息消失。**内存缓存逐个核实失效键与有界性**：`price_feed` 的 `USABLE_FEED_CACHE` 用 `FeedFileKey`（路径+mtime+大小）、`gateway_overlay` 的 `ROWS_CACHE` 用（PathBuf+内容字符串）——文件变了键就变；`session_analysis` 的 `REQUESTS` 按窗口 label 存、请求完成即 `remove`、新请求取消旧的；`device_identity` 的 `CACHE` 与 `project_index` 的 `SLOTS` 按 PathBuf 键，单机上路径数有界——**全部无无界增长风险**。**清理入口 4 个**（`clear_antigravity_probe_cache` / `clear_remote_cache` / `clear_codex_local_cache` / `clear_claude_native_probe_cache`）对应四条数据来源，各自独立不收拢。**设备 ID 单一来源**：`device_identity::CACHE` 是唯一缓存，其他 7 个模块都通过 `for_data_dir` / `for_db` 取——没有第二个副本。无代码改动 | ADR-ARCH-530 |
| 题目列出的领域里「UI 组件与设计系统」还没系统扫过；已有的 `findDeadDesignTokenDrift` 只守「死令牌」（定义了没用）、**不守「绕过令牌」**，所以扫了一遍硬编码色值 | 实测 `src/styles/*.css` 有 250 处 `#rrggbb`，其中 185 处在 `tokens.css`（令牌定义文件本身，色值在那里是正常的）；其余 65 处分散在 4 个文件，与 `tokens.css` 有 **87 个交集**——看起来像「同一视觉语义两处定义」。**但逐类核实后全部是合法用法**：① 局部令牌定义（`widget.css:35` `--wl-bg: #ffffff`——挂件有独立视觉体系 `--wl-*` 前缀，不是绕过全局令牌）；② 降级 fallback（`shareCardModal.css:205` `var(--color-accent, #3b82f6)`——令牌缺失时的兜底，是**推荐的**写法）；③ 海报品牌色（`shareCardModal.css:225-239` 五种版式配色——海报是**导出图**、不跟随主题，用主题令牌反而会破坏导出的一致性）。**所以不收拢**，与任务池里「壁纸 43 条」「海报文案」同级：海报与挂件的视觉是有意的独立体系。**为什么值得记**：87 个交集是个**看起来很大但实际为零**的发现——判据只看形式（「同一个色值出现两次」）会误报这类情况，必须看语义：局部令牌、降级 fallback、有意的独立体系都是合法的。这与 ADR-ARCH-529 的字段级守护同类：**形式相同不等于语义重复**。无代码改动 | ADR-ARCH-531 |
| ADR-ARCH-177/178 把「怎么投递」收进了 `alert_delivery`，但「投什么」的结构体留在各自模块：`budget.rs`、`usage_anomaly.rs`、`quota/alerts.rs` 各定义一份 `PlannedAlert` | 收拢为 `alert_delivery::PlannedAlert` 一份。前两份字段**逐字相同**（连 `cost` 注释都一样），第三份少 `cost`；三份 `DeliverableAlert` 实现也逐字相同。标识字段名不同（`rule_id`/`id`/`provider_id`）但语义相同（都是「属于哪个来源」），而 trait **根本不读它**——所以不是形式统一，是**加字段要改三处**、漏改一处只表现为「某类提醒的 webhook 少了费用」的静默退化。额度提醒改传 `cost: None`（语义写在构造点，不再靠「结构体少一个字段」）。**顺带删掉一份会漂移的替身**：`tests/quota_parser.rs` 原本手写 `mod alert_delivery` 替身，改 `#[path]` 编入生产文件（替身的 `AlertKind` 补 `Copy`）。fmt + clippy 通过、1,767 + 267 条测试与基线一致 | ADR-ARCH-532 |
| 扫「Rust 侧同名方法」时 `push_chunk` 出现 4 次（`ChatStream` trait 的三个实现），逐个对比实现体发现 `anthropic.rs` 与 `gemini.rs` 那两份**逐字重复** | 收拢到 `convert.rs`（`ChatStream` trait 的权威位置）：加 `ChatChunk` / `chat_chunk()` / `PendingToolCall` / `tool_call_key()`，两处改成「读公共部分 → 各自输出」。**实测 55 行里 47 行逐字相同**（只差变量名 `tool`/`state`）：`usage` 抓取、`/choices/0` 定位、`delta` 取值、`reasoning_content`→`reasoning` 回退、`content` 非空、`tool_calls` 的 22 行累加（`index` 缺省 0、`id` 覆盖、`name`/`arguments` **增量 push_str**）、`finish_reason`；连 tool 状态结构体都逐字相同（`PendingTool` vs `ToolState`，三字段）。**该收的理由不是省行数**：`name`/`arguments` 是增量累加而非覆盖这个口径只写在代码里，改错的表现是「某个协议下工具调用参数丢了一半」且只在流式分片时出现。`convert.rs` 自己的 `ToolState` **不收**（7 字段，多 `output_index`/`call_id`/`custom`/`opened`，Responses 协议要分配输出序号、区分 custom tool）。净删 61 行。fmt + clippy 通过、1,767 条测试与基线一致 | ADR-ARCH-533 |
| ADR-ARCH-533 把 `anthropic`/`gemini` 的 `push_chunk` 收拢到 `convert.rs` 的 `chat_chunk()`，收完复查发现**权威文件自己漏了**——`convert.rs` 里的 `StreamConverter::push_chunk` 仍手写一遍同样解析 | 改成 `let chunk = chat_chunk(chunk);` 后按字段分发，`on_tool_call` 的 key 提取改用 `tool_call_key(call)`。净删 11 行。**为什么分两批**：533 的判断是「两份逐字重复」，这一处当时被判「语义不同不收」（`ToolState` 7 字段）——那个判断对**状态结构**成立、对**输入解析**不成立，分两批才能把两个不同结论分别记清楚。**教训**：新抽象加在 `convert.rs`，而 `convert.rs` 里恰好还有一份同类实现——**加抽象的地方往往正是最容易漏掉的地方**，写的人会默认「这里已经是权威的了」。fmt + clippy 通过、1,767 条测试与基线一致 | ADR-ARCH-534 |
| ADR-ARCH-534 的教训是「加抽象的地方最容易漏」，顺着复查已收拢抽象（`alert_throttle` 两处、`cloud_snapshot` 三处都已迁移，无漏项），再用最硬的口径扫全仓**函数体逐字相同**（≥6 行、剥注释与缩进后哈希） | **只剩 3 组，全在 `commands/stats_perf_oracle.rs` 与 `commands/mod.rs` 之间**（`get_local_entity_dashboard_impl_at` 31 行 / `sort_entity_distribution` 11 行 / `get_local_stats_v2_snapshot_at` 7 行）。**不收拢——这是刻意的**：oracle 文件头写着「同名、同实现，局部定义遮蔽新实现」，`stats_perf_tests` 在两本合成账本上把 oracle 与生产实现的完整 JSON **逐字段比较**。这正是「行为基线」的标准形态——重复是目的本身，收拢成一份会让等价性测试变成「自己跟自己比」，T10.167 那次「结果不变」的重构就失去证据。**这是「删除超过积累」的明确边界：重复不等于熵**，判断标准不是「有几份」而是「删掉一份后剩下的还能不能证明它是对的」。顺带核三个命名口径：前端 52 个 hook 无重名、安卓 `object`/`class` 无重名；安卓两个跨文件同名 `formatCompactTokens` 单位精度不同（海报 M/B 两位 vs 挂件一位，`FormatLayerBoundaryTest` 守这个差异）不收；`custom_response.rs` 的 `generatedAt` 解析别人写的响应、`cloud_snapshot::content_key` 去掉自己的时间戳，语义不同。无代码改动 | ADR-ARCH-535 |
| ADR-ARCH-535 扫的是「逐字相同」，只能抓到连变量名都一样的情况；这轮把**标识符归一化**后再比，抓「改名后的重复」 | **只有 3 组，全部不收拢**：① 网关两个 setter（13 行）——`#[tauri::command]` 签名由 Tauri 契约决定、操作不同字段，与 ADR-ARCH-512 的 45 处 `xxx`→`xxx_impl` 同类；② 三个 scanner 入口（12 行）——都是「用各自 home 目录调各自 `_root` 函数」的两行转发，收成泛型要传两个函数参数，**Deletion Test 不通过**（三个目录约定 `~/.gemini/chats`/`~/.grok`/`~/.dsh/sessions` 各不相同）；③ settings 单字段更新（11 行）——函数体**真的逐字相同**，但底下已有 `with_settings_write_lock`（18 处共用，锁顺序与跨进程 SQLite 事务都封装在内），**复杂性的那一层已经收拢过了**，再收成 `update_bool_field(app, |s| &mut s.xxx, value)` 调用点仍要写字段名，而**具名函数本身是给调用方看的文档**（`quota_sync/mod.rs:1539` 读起来是「更新额度同步开关」），且同文件变体（`update_model_access_enabled` 多写 version、`update_gateway_port` 有端口回退、`update_background_pause` 是 match 两字段）收进去都要走 `Option`/分支。这是「同一语义只留一种标准实现」的反例边界：**标准实现是锁与读改写的顺序（已收拢），不是每个字段的具名入口**。顺带：前端逐字相同函数体 0 组。无代码改动 | ADR-ARCH-536 |
| 扫「跨文件字段集完全相同的 struct」（≥3 字段）得 5 组候选，逐个核实 | **4 组不收**：`RawActive`/`LiveRequest` 与 `BalanceSourceConfig`/`SetBalanceSourceInput` 都是序列化边界的内外两套（反序列化读对端 / 落盘 vs 序列化发前端 / 入参）；`Anchor`/`Bounds` 语义不同（托盘点击位置 vs 显示器工作区，`Anchor` 宽高为 0 表示只是一个点）；`CodexUsageCounters`/`Usage` 前者是 scanner 高水位差分计数、后者是网关账本。**`AgentTarget`/`CodexTarget` 收拢**：字段逐字相同（`base_url`/`token`/`model` 都是 `&'a str`），而 `agent_config.rs` 文件头自己写着「following the Codex writer (T10.265)」——`CodexTarget` 是先写的、`AgentTarget` 是后建的通用版，且 `codex_config.rs` **已从 `agent_config` 导入 4 个类型**（`AgentApplyResult`/`AgentBackupView`/`AgentPreview`/`AgentRestoreResult`），再留一个同字段的 `CodexTarget` 没有理由。删定义 + 5 处引用全迁（`render`/`preview`/`apply`/测试 `target()`/两处构造），0 处残留，净删 5 行。**教训**：`agent_config.rs` 明说自己仿照 `codex_config.rs`，而后续 4 个类型都已收拢成共享——**说明当时的收拢做到了一半**，先写的旧类型没跟着迁移。fmt + clippy 通过（含 `#[path]` 编进来的 `quota_parser.rs`）、1,767 条测试与基线一致 | ADR-ARCH-537 |
| ADR-ARCH-537 发现一个网关目标类型是「收拢做到一半」的产物，顺着系统化复查：扫全仓 **24 处自述「此前各写一份 / 现在只有一份」的注释**，逐个核实是否兑现 | **23 处已兑现、1 处没有**。已核实的：`resolve_enabled_provider`（`server.rs:645` 只剩一行转发）、`ERROR_CHARS`（`probe.rs:24` 导入）、`fetch_bounded_bytes`（两处都调）、`WireRecord`（`peer_shared.rs:74` 与 `本机导入模块:91` 都用）、`cloud_snapshot`（三处）、`alert_throttle`（两处 `prepare_round`）、`non_negative_amount`（两个 vendor 文件）。**没兑现的是 `create_private_temp_file`**：注释说「此前在三处各写一遍」——那三处确实迁移了，但**同样的 8 行模板还有 4 处裸用**（`accounting.rs:66` 账本初始化 / `local_backup/mod.rs:674` VACUUM 目标 / `bundle.rs:305` 备份包临时文件 / `quota/` 下 CLI 设置写入:330 原子替换），四处**逐字相同**。**必须收的理由**：该不变量注释自己写着「漏掉 `mode(0o600)` 不会有任何测试变红，且只在 unix 上体现」——四处裸用正是最危险的形态。四处改为调权威函数，净删 29 行（差异只在错误处理，保留各自的 match/闭包）。**剩两处不收**：`cross_process_lock.rs:63` 与 `cloud_session_store.rs:229` 是锁文件，用 `create(true)` 而非 `create_new(true)` 且要 `set_permissions` 修正既有文件。**教训**：当注释自述「此前在某几处各写一遍」时，那几处通常真迁移了，但**同类其他调用点往往漏了**——写注释的人只清点了当时想到的那几处；复查方法不是读注释，而是**用注释描述的代码形状去全仓搜**。fmt + clippy 通过、1,767 条测试与基线一致 | ADR-ARCH-538 |
| ADR-ARCH-538 用「读注释自述 → 用它描述的代码形状全仓搜」抓到 4 处漏迁移，但只核了 `create_private_temp_file` 一个；这批把剩下 23 处声明**逐个用同样方法**核实完 | **全部兑现，没有第二处漏迁移**。逐条：`redact::notification_label`（三处都调）、`blocking_task::run_blocking`（`project_index.rs:781` 与 `local_backup/mod.rs:1141`）、`generation::Generation`（`lib.rs:78/84` 与 `widget_window.rs:61/62`）、`rate_limit_backoff_seconds`/`retry_after_seconds`（单一实现）、`RateLimitState` + 两常量（单一 struct 与 `load_rate_limit_state_unlocked`）、`cloud_http::send_with_lease`（`device_cloud_move.rs` 4 处 + `commands/mod.rs:8797`）。**但形状搜索会带出「形似而语义不同」的邻居**，这次核 4 组都不收：三处 `is_control()`（快捷键要 ASCII / 名称拦零宽 / 标签是剥离而非拒绝）、三处 `ensure_current` 密度不同（`auth_http` 有重试循环 + 取消轮询、`peer_shared_cloud` 有三种错误分支、`send_with_lease` 是最简形态——硬套会丢掉错误分类）、两处 `mode(0o600)` 锁文件。**这个方法可复现且有明确产出**（上批抓 4 处、这批确认 23 处干净），也暴露固有风险：搜出的邻居大半形似而语义不同，每条都要逐个判，判据是「这个形状承载的是不是同一条业务规则」而不是「长得像不像」。无代码改动 | ADR-ARCH-539 |
| ADR-ARCH-538/539 把「读注释自述 → 用形状全仓搜」用在 Rust 侧（24 处全核实完），这轮用到**前端**——扫出 20+ 处同类声明，逐个验证找到 2 处漏迁移 | **① `YearHeatmap.tsx:76` 手写日桶拼接**：`utils/localDate.ts` 注释点名「此前散落在 9 个文件里（日期选择器、**年热力图**、…）」，而 `YearHeatmap.tsx` **已 import `localDateKey`**（第 33 行算 `todayKey`），第 76 行却仍手写 `${year}-${String(month).padStart(2,'0')}-${String(day).padStart(2,'0')}` → 改 `localDateKey(new Date(year, month-1, day))`，23 条测试全绿。**② `quotaError.ts:3` 的 `rawQuotaErrorMessage` 与 `errorMessage` 逐字相同**：`errorText.ts` 注释说「剩下的两处手写在 `utils/contracts/`——契约层不依赖 i18n，刻意独立」，但 `quotaError.ts` **第 1 行就 import i18n**，「刻意独立」对它不成立；两函数只差 `String(error)` vs `String(cause ?? '')`，而在 `formatQuotaLoadError` 里 `.toLowerCase().includes()` 对 `'undefined'` 与 `''` 结果相同 → 删本地函数改调 `errorMessage`，3 条测试全绿、无循环依赖。**顺带核 3 处形似而语义不同的不收**：`shareSummary.ts:202` 按**指定时区**取日历日（`localDate.ts` 文件头专门写了两者不能混用）、`periodReport.ts:48` 是 UTC 版本、`shareCardRenderer.ts:923` 是无分隔符的文件名标签。**两处漏迁移的形态都是「同一文件已 import 权威实现却仍手写一份」**——注释描述的边界要逐个文件核，不能只看它点名的那几个。typecheck 0 错误、eslint 0 警告、`test:frontend` 335 项（334 通过 + 1 跳过）与基线一致 | ADR-ARCH-540 |
| ADR-ARCH-540 在前端抓到 2 处漏迁移（形态是「同一文件已 import 权威实现却仍手写一份」），这轮把剩下 **26 处**前端/安卓同类声明逐个用形状搜索核实完 | **全部兑现，无第二处漏迁移**：`EntityKind`（生产代码无手写，已在 ADR-ARCH-522~528 判据守护内）、`finite`/`finiteNumber`（四个点名文件全 import）、`toggleSetMember`（只剩权威实现一处）、`AesGcmPreferenceCipher`（两个 cache 都用，`KeystoreAesGcm` 也已收拢三处密钥创建）。**但找到一条「看似漏迁移、实为判据强制」的**：`types.ts:137` 的 `summaryCacheReuse` 手写 `typeof read !== 'number' || !Number.isFinite(read)`，与 `contracts/numeric.ts` 的 `finite()` 完全等价却没 import——**不是漏迁移**：`FORBIDDEN_EDGES.contract` 含 `utils`，而 `layerOf()` 把 `src/types.ts` 判为 contract 层、`src/utils/contracts/numeric.ts` 判为 utils 层（按 `top === 'utils'`，不看 `contracts` 子目录），**types.ts 禁止依赖 numeric.ts**。**这给形状搜索补了一条必要步骤：候选要过一遍分层判据**——`numeric.ts` 放 `utils/contracts/` 而非 `src/types/` 正是为了让 utils 能用而 contract 不能用。**分层约束是「必要手写」的合法理由**，与 ADR-ARCH-539 的「形似而语义不同」并列。顺带核 1 处不收：`SessionStore.kt` 也用 AES-GCM 但落盘格式不同（两个独立 preference key 而非 `.` 拼接、不绑 AAD、有 testCipher 注入分支）。无代码改动 | ADR-ARCH-541 |
| ADR-ARCH-541 记下「`types.ts:137` 手写 `finite` 等价逻辑是判据强制的」，依据是 `layerOf()` 把 `src/utils/contracts/numeric.ts` 判成 utils 层；顺着核实这个依据本身——**`numeric.ts` 文件头自己写着「放在 contracts 层而不是 utils」**，与判据矛盾 | **注释错、判据对**。`layerOf()` 按 `src/` 下**第一段**判层（`top === 'utils'`），不看 `contracts` 子目录，故 `src/utils/contracts/*` 一律是 utils 层。**同目录文件印证**：`quota.ts` 依赖 `../typeGuards` 与 `../rfc3339`、`statsQuery.ts` 依赖 `../localDate`、`costProfile.ts` 依赖 `../typeGuards`——若真是 contract 层这些就违反 `FORBIDDEN_EDGES.contract` 了，它们能过门禁正因为是 utils 层。**这个误解有实际后果**：ADR-ARCH-541 差点据此把 `types.ts:137` 判成「该收拢的漏迁移」，真去收会直接撞上 `FORBIDDEN_EDGES.contract`。改写注释说明「为什么在 `utils/contracts/` 而不是 `src/types.ts`」并写明判层规则与印证证据。**顺带核两处同类声明都准确**：`errorText.ts:7`「契约层不 import i18n」（上批已核实 `quotaError.ts` 不属此列）、`statsQuery.ts:167`「判等归契约层，三处只 import」（`sameCustomRange` 三个点名调用点全 import，形状搜索无手写）。**教训：目录名会骗人，判据不会**——当注释与判据矛盾时先核实判据的判定规则再决定信哪个；本次证据链完整（注释称 contracts 层 → 判据说 utils 层 → 同目录大量依赖 `../` → 门禁绿 → 注释错）。typecheck 0 错误、`test:frontend` 335 项与基线一致 | ADR-ARCH-542 |
| 换口径扫**跨文件同名常量**（排除测试/oracle/mock），实测 105 组 | **绝大多数「同名不同值」不收**：`STATE_FILE`（8 处各自持久化文件名）、`MAX_RESPONSE_BYTES`（7 处 12MB/8KB/16KB/2MB/256KB）、`SETTINGS_FILE`（6 处）、`MAX_SETTINGS_BYTES`（5 处）、`TICK`/`MAX_BACKOFF`（预算 5min→30min vs 另两个 5s→300s）——**名字相同是因为描述同一类角色，不是同一个值**，与 ADR-ARCH-501/521 同类。**两组「同名同值」也不收**：`CONTEXT_WINDOW`（4 处 `128_000`，四个 agent 各声明自己支持的模型能力，类型与字段名都不同：kimi 是 `i64`+`max_context_size`、其余 `u64`+`contextWindow`/`context_window`）；`MAX_IDENTIFIER_BYTES`（3 处 `256`，`cost_profile` 是工具/设备 ID 校验、`content_stream` 是 SSE 流标识符截断、`stats_query` 的 `MAX_FILTER_BYTES` 是第三份）。**发现一处误导性注释并修正**：`cost_profile/model.rs:51` 原写「与 Stats v2 筛选项**同为** 256」暗示应一起改，核实后它们分属**两份独立契约**（`cost-profile-local-v1.md:98` vs `dashboard-stats-v2.md:283/286/324`，前端 `statsQuery.ts:155` 是第三份），改一处不该牵动另一处 → 注释改为写明各自契约出处与「不是同一个常量」。**顺带核 `layerOf()` 判层完整性**：`src/` 8 个顶层目录里只有生成的 `src/assets/brand/tokenLedgerGeometry.ts` 未判层（无 import、只被读），合理。**教训**：「同名同值」最易误判，两组都过了 Deletion Test 反向检验（若真是同一概念就不会各带不同类型/字段名/契约出处）；而那处注释是「把『数值相同』说成『同一个东西』」的实例——比没有注释更糟，会让下一个人以为改一处就够了。clippy 通过 | ADR-ARCH-543 |
| ADR-ARCH-543 发现 `cost_profile` 注释把「数值相同」说成「同一个东西」，顺着系统化：扫全仓 **40 处**声称「与 X 一致/对齐/相同/同步」的注释，逐个核实声称的一致是否真有机制保证 | **39 处准确、1 处误导**。准确的四类：`LedgerQuotaLogic.kt:35`「阈值与桌面 `quotaLevel`、小组件 `widgetAvailabilityBand` 三端一致」**有契约测试**（`QuotaWindowConsistencyTest` 逐条核 49.5/50.4/79.5/80.4/99.6 及两侧两端，`quotaOverview.test.ts` 核桌面侧）；`wallpaper/stats.rs:141`「内联与 `db::get_connection` 相同参数」**约束真实**（`examples/render_wallpaper.rs` 以 `#[path]` 独立编译不能引用 `crate::db`，内联的 open + `busy_timeout(5s)` + `synchronous NORMAL` 逐字相同）；`focusTrap.ts:22` 形状搜索 `button, [href]` 零命中；`cloud_snapshot`/`blocking_task`/`alert_throttle`/`generation` 等 ADR-ARCH-538/539 已核。**误导的一处已修正**：`usageAnomaly.ts:63` 原写「与 Rust 常量一致；改阈值时两边一起改」，核实后前端只导出类型、解析器与**文案键**、**不定义任何阈值**（`HOUR_RATIO`/`DAY_RATIO`/`ENTITY_RATIO`/`SESSION_RATIO` 与各 `*_FLOOR` 全在 `usage_anomaly.rs`），「改阈值时两边一起改」是错的——**前端没有阈值可改** → 注释改为写明「阈值只在 Rust 侧，前端不复制一份」。**危害是指向不存在的同步义务**：下一个人可能因此在前端新增一份阈值副本来「满足」注释，把单源变双源。与 543 同类但方向相反（那处是两个真实常量被说成同一个，这处是一个常量被说成两个）。typecheck 0 错误、eslint 0 警告 | ADR-ARCH-544 |
| ADR-ARCH-544 核实 40 处「声称一致」的注释后，顺着 `types.ts:1522` 的 `EntityRef` 声明（「此前在 `EntityDashboard` 与 `EntityDashboardUnavailable` 里逐字出现两次」）往下查——那两个已收拢，但同文件里还留着一条**同型但没被点名**的缺口 | **`EntitySelection` 两份定义**：`useEntityDashboard.ts:33`（export，`kind`/`name`/`tool?`/`machine?`/`filters`）与 `EntityDashboardModal.tsx:18`（局部 interface，只有 `kind`/`name`/`tool?`）——后者是前者**子集**，而 `App.tsx:1097` 传进 Modal 的正是完整的那个。**该收的理由不是「多字段」而是「两份声明」**：TypeScript 结构化类型允许窄类型接收宽值，字段在 hook 侧改名后 `selection.tool` 会**静默停在旧形状上**。改为 `type EntitySelection = Pick<HookEntitySelection, 'kind' | 'name' | 'tool'>` 并 import 权威类型——`Pick` 表达「本组件只读这三个」，类型来源只有一份，同时保留「Modal 不关心 `machine`/`filters`」的意图（直接用完整类型会丢掉这个信息）。依赖方向合法（`FORBIDDEN_EDGES.ui` 只禁 shell/dev-mock，`ui → hooks` 有 6 处先例）。**教训**：「同名类型的窄化副本」比字段完全相同的重复更隐蔽，因为结构化类型不会报错；判断标准是**两份声明若描述同一个值就该有一份来源**，窄化用 `Pick`/`Omit` 而非手写。typecheck 0 错误、eslint 0 警告、Modal 32 条 + `test:frontend` 335 项与基线一致、`check:architecture` 零违规 | ADR-ARCH-545 |
