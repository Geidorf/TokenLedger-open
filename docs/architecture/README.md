# 架构治理材料

本目录是**工程结构本身**的事实源，与 `docs/DESIGN.md`（技术设计与跨端约束）分工如下：

| 问题 | 看哪里 |
|---|---|
| 某个功能怎么实现、跨端如何一致 | `docs/DESIGN.md`、`docs/contracts/**` |
| 模块怎么分层、谁拥有什么、依赖允许朝哪个方向 | 本目录 `architecture-map.md` |
| 已经做过的结构决策与代价 | 本目录 `decisions.md`（`ADR-ARCH-NNN`） |
| 还没做完的结构债、优先级、为什么排队 | 本目录 `backlog.md` |
| 哪些结构约束已经机器化 | `scripts/check-architecture.mjs`（`npm run check:architecture`） |
| 某条判据为什么存在、同一判断以前在哪出现过 | `decisions.md` 索引里的「同一判断的多处实例」表 |
| 每个判据脚本由谁触发、有没有配套测试 | `scripts.md`（唯一脚本索引，判据双向核对） |

## 与 PROJECT.md 的关系

`docs/PROJECT.md` §7 的 `ADR-NNN` 记录**产品与平台**决策（契约、平台边界、发布门槛）。
`ADR-ARCH-NNN` 只记录**代码结构**决策：分层方向、模块所有权、去重与删除。
两者编号不互相占用；发生冲突时以 PRODUCT 侧的契约为准，结构决策不得改变统计口径。

## 维护方式

- 每完成一批结构调整，更新 `architecture-map.md` 里受影响的层与所有权，并在
  `decisions.md` 追加一条 `ADR-ARCH-NNN`（只追加，不改写历史结论）。
- `backlog.md` 里每项都要写清「为什么现在不做」，避免下一轮重复论证。
- 结构约束一旦确立，就把它变成 `scripts/check-architecture.mjs` 里的判据；
  只写在文档里的约定会退化。

## 汇报节奏（自定）

本项治理是长期任务，为避免「每批都打扰」与「静默跑很久」两种极端，约定：

| 时机 | 汇报内容 |
|---|---|
| 每完成 **5 个批次**（即 5 个独立 commit） | 一次结构化进度：完成了什么类别、门禁数字、还剩什么 |
| 遇到**需要拍板**的事（产品/设计决策、破坏性迁移） | 立即汇报，并继续做不受影响的工作 |
| 遇到**外部阻塞**（在途分支占用、工具链缺失） | 立即汇报，并转做其它可推进批次 |
| 一个**阶段收敛**（例如某文件跌破阈值、某类重复清零） | 汇报该阶段的收敛证据 |

平时不逐批打扰；每个批次的结论与证据写在本目录的 `decisions.md` 与 `backlog.md`，
以及对应 commit message 里。

## 当前状态（截至 2026-12-06，基线 `043f157a`）

| 指标 | 值 |
|---|---|
| 结构决策 | **485 条 ADR**（`decisions.md`，编号至 `ADR-ARCH-561`，带主题索引） |
| 机器判据 | `check-architecture.mjs` 内 **50 条**（分层、依赖环、测试锚点、环境变量、持久化文件、脚本索引、判据测试、门禁接入、memo 订阅、索引脚本名、状态页数字、文档标题不得重复、跨端黄金用例三端共读、Supabase 迁移编号唯一、安卓资源键同语言内唯一、中英资源成对与占位符一致、备份清单只允许一份 struct 定义、安卓可能收到的 quota 原因码须有 Kotlin 映射等）；`scripts/check-*.mjs` 共 **18 个**（其中 16 个及 `verify-release-artifact-clean.mjs` 共 17 份配套自测、**300 条**用例；另 2 个工具/包装型免测原因见 `scripts.md`） |
| 权威清单 | 3 份：环境变量、持久化文件、开发脚本（均由判据双向核对） |
| 全量门禁 | **`npm run check` 已整段跑通 47 步**（2026-12-01 两次：46 步那次含一次「运行期间改了已跟踪文件」的自撞；补入 `typecheck:e2e` 后 47 步整段通过，末行 `All checks passed; tracked files are unchanged.`）。覆盖 vitest 2,349（两个时区各跑一遍）、`test:frontend` 336（另跑 Kathmandu 时区）、`cargo test` 1,731 + 5 + 243（19 分钟）、clippy/fmt、`vite build`、20 个 Node 判据/脚本测试步骤（全仓 `scripts/*.test.mjs` 共 33 份）。Supabase SQL 回归在无本地容器时显式 SKIP；Android 截图回归 2026-12-07 重录 10 张 `Share*` 金图（来源：`7da7548f` 将 `cacheReusePercent` 统一为 1 位小数）后复测为 **344 项 / 0 失败**（见 `backlog.md`）；真机与 Supabase 容器门禁仍需外部条件，见 `backlog.md` |

**CI 有、`npm run check` 没有的三步**（都需要外部环境，本地跑不了）：`npm run build`（Tauri release 构建）、`npm run supabase:verify:release`（需要本地 Supabase 容器）、`npm run test:e2e`（需要 Playwright 浏览器）。其余 CI 步骤本地都有——**`typecheck:e2e` 曾经是例外**（纯 `tsc`、不需要任何外部环境），导致「本地全绿、CI 红」可能发生；2026-12-01 已补入，并顺带修掉一处因类型迁走而失效的 e2e import。

| 维度 | 现状 |
|---|---|
| 最大的 Rust 文件 | `commands/mod.rs` **10,057 行**（已从 17,832 拆出 8 个模块；文件级拆分到并发边界，见 ADR-ARCH-114；同步管线已收出 `SyncSession`，见 `sync-session-design.md`） |
| 其次 | `quota_sync/{tests,mod}.rs` 3,289 / 2,244；`gateway/server.rs` 1,900；`quota/antigravity.rs` 1,773 |
| 前端最大源文件 | `i18n/zh.ts` 4,114（词表，不拆）；`devMockTauri.ts` 2,673（开发 mock）；`types.ts` 1,433 |
| Android 最大源文件 | `ui/LedgerDashboardV2Screen.kt` 1,189；`SupabaseGateway.kt` 958；逻辑层 `Ledger*.kt` 最大 403 |
| 文案棘轮 | 桌面 1,656 条 / 72 文件 → **373 条 / 18 文件**（另：`test:frontend` 契约测试 335 条），余下全是导出模板 / 数据 / 海报 / 壁纸（见 `backlog.md` 分诊表）；安卓已拍板跟随并完成全部本机可执行项，1,648 条 / 125 文件 → **116 条 / 22 文件**（103 文件归零，余下 116 条已全部定性，其中 45 条古典引文/壁纸待产品拍板，见 `backlog.md` (R)） |
| 多余导出 | **0**；`utils` 导出名无第二份实现（零容忍，ADR-ARCH-135/136/149） |
| 文案键 | **0 个死键**（当前 `zh.ts` 3,959 键；历史全量回扫 3,784 键均无死键，`src/i18n/LanguageSelect.tsx` 也是消费者，扫描不能整目录排除） |
| 公开仓库红线 | 存量 64 文件 / 524 处**已归档为棘轮**，拦新增与变少（ADR-ARCH-142/513）；清理待拍板 |
| 有效 Token 加法 | **只在 `src/types.ts`**（ADR-ARCH-148） |
| 提醒投递 | 三类提醒（额度 / 预算 / 用量异常）共用 `alert_delivery`——**投递策略与投递载荷都在这一个文件里**，各自只负责「算哪些要发」（ADR-ARCH-177/178/532） |
| Tab 环绕 | 六个对话框共用 `anchoredPopover.trapTabKey`，判据拦「第七个手写一遍」（ADR-ARCH-170/173） |
| Android 本地可验证 | 离线 Kotlin 编译 + JVM 单测、`testDebugUnitTest`、`lintDebug`、`assembleDebug`（需 `ANDROID_HOME`）；截图回归需匹配渲染环境 |

**已经稳定的不变量**（改动时不要破坏）：

1. 统计口径：有效 Token = 输入 + 输出，缓存读写单列（`docs/PROJECT.md` 与 scanner 为准）。
2. 跨端契约：`StatsData` / `quota-provider-v1` 的字段在 React、Rust、Supabase、Kotlin 同步演进。
3. 依赖方向：`utils` 不含 React；生产代码不引用 `prototypes/`；模块无环（判据 1–5 守）。
4. 状态与配置：新状态文件与新环境变量必须同时登记进两份权威清单，否则门禁失败。
5. 测试卫生：判据必须有配套测试（缺测试要在 `scripts.md` 逐条说明原因）。

## 目录

| 文件 | 内容 |
|---|---|
| `architecture-map.md` | 分层、模块边界、门禁判据一览 |
| `decisions.md` | 架构决策记录（ADR-ARCH-###） |
| `backlog.md` | 已完成表、待确认事项、已知不稳定用例、工具链遗留 |
| `environment.md` | **环境变量与目录约定的唯一权威清单**（判据双向核对） |
| `state-files.md` | **持久化文件与状态所有权**（哪些文件、谁写、是否跨进程锁；判据双向核对） |
| `scripts.md` | **开发脚本索引**（80 个 Node 脚本各自做什么、由谁触发；判据双向核对） |
| `history.md` | **已完成项的留档**（做过什么、为什么；开放事项在 `backlog.md`） |
| `commands-split-plan.md` | `commands/mod.rs`（17.8k → 10.0k 行）的拆分记录、批次与不可搬清单 |
| `concurrency-invariants.md` | **锁、世代与获取顺序的对照表**（切分云端同步与登录协调器前必须先读） |
| `sync-session-design.md` | **`SyncSession` 契约设计草案**：把「一次同步」变成值，分三步迁移（未实施） |
| `android-split-plan.md` | 安卓剩余三个大文件的拆分方案（同包切分、调用点 0 改动、不可拆清单） |
