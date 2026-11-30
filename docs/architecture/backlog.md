# 结构优化任务池

> 更新：2026-11-28 ｜ 只登记**与产品行为无关、但会持续抬高维护成本**的结构问题。
> 每项都写明证据、方案、风险与「为什么还没做」。做完即从本表删除，结论进 `decisions.md`，
> 完成项留档到 [`history.md`](history.md)。

优先级说明：**P1** = 已在制造真实耦合，下一批功能会踩到（本轮已清空）；**P2** = 明确重复或
错位，但当前没有新功能踩；**P3** = 规模问题，收益真实但需要专门窗口。

## 已完成项去哪了

历史完成项（74 条）在 [`history.md`](history.md)：那里只放「做过什么、为什么这么做」。
本文件只保留**还没做或需要拍板**的事项。

## 记录在案：暂不做的重复，以及为什么

> 只放**还没做**的。做完的把结论并进 `history.md`，别让「已完成」和「还没做」混在同一张清单里
> ——那是同一类熵：清单一旦读不出剩余工作，它就不再是任务池。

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

### (B) `macos_wallpaper_window.rs` 的「主线程投递」骨架重复两次

`show_wallpaper_window` 与 `hide_wallpaper_window` 各写一遍同一段：在主线程就内联执行，否则
`run_on_main_thread` + 取消标记 + `sync_channel(1)` + `recv_timeout(5s)`，超时后置取消标记。
**取消标记与超时是成对的**（主线程侧先查标记，调用方侧超时后置位），漏一边就是挂死或白跑。

**为什么没动**：整段是 `#[cfg(target_os = "macos")]`。本机是 Windows、CI 是 Linux，
`cargo check` 都不会类型检查这段代码——改完无法验证。留给有 macOS 环境的工位，或等
`cargo check --target aarch64-apple-darwin` 可用时再做。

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

### (K) 对话框焦点生命周期的四份副本（可做，未做：需 vitest 验证）

`trapTabKey` 已经把「Tab 不跑出对话框」收成一份（ADR-ARCH-027/170），但它的**外围**还抄了四遍：

| 位置 | 初始焦点 | Tab 范围 |
|---|---|---|
| `components/ConfirmDialog.tsx` | 取消按钮 | 默认 |
| `components/settings/QuotaSection.tsx`（Claude 预览） | 取消按钮 | `button:not([disabled]), pre[tabindex]` |
| `components/settings/QuotaExperimentalPlansCard.tsx`（实验套餐风险） | 取消按钮 | `button:not([disabled])` |
| `features/onboarding/FirstRunGuide.tsx` | 弹窗内主按钮 | `button:not([disabled]), select:not([disabled])` |

四份逐行相同的部分：

```ts
const previous = document.activeElement instanceof HTMLElement ? document.activeElement : null;
const frame = window.requestAnimationFrame(() => cancelRef.current?.focus());
const handleKeyDown = (event) => { if (event.key === 'Escape') { …; onCancelRef.current(); return; } trapTabKey(…) };
document.addEventListener('keydown', handleKeyDown);
return () => { cancelAnimationFrame(frame); removeEventListener(…); previous?.focus({ preventScroll: true }); };
```

**为什么值得收**：这里有三条只在边角上出错的不变量——① 焦点必须在卸载时**恰好恢复一次**（早恢复会让
对话框还开着却把焦点丢到背后）；② Escape 必须调用**最新的** `onCancel`（所以才有 `onCancelRef` 这一层）；
③ 卸载时必须**取消那一帧**，否则焦点会被一个已经消失的对话框抢走。抄四遍意味着改一处忘三处。

**做法**：`useModalDialogFocus({ onEscape, initialFocus, tabScope })`，返回 `{ dialogRef, initialFocusRef }`，
`initialFocus` 支持 `'cancel'` 或一个选择器。四份全部迁过去（**不许只建 hook 不迁移**）。

**验收**：`vitest` 全绿（对话框相关用例在 `ConfirmDialog`/`QuotaSection`/`FirstRunGuide` 三处都有）、
`typecheck`、`lint`、`check:architecture`。切完再补一条「只有一处实现」的判据。

**为什么还没做**：130 号机画布门禁持锁，`vitest` 属避让范围。

### (L) 审计发现：`peer_sync_clear_config` 是没有任何调用方的 IPC 命令（可删，未做：需 cargo + 重新生成权限）

**证据**：

| 检查 | 结果 |
|---|---|
| 前端 `src/**` 里出现次数 | **0**（`peer_sync_get_config` 2 次、`save_config` 5 次、`shared_clear` 4 次） |
| `docs/contracts/peer-sync-v1.md` | 只约定 `peer_sync_import_providers` / `peer_sync_preview` / `peer_sync_shared_*`，**没有它** |
| 声明与注册 | 有：`src-tauri/src/peer_sync/mod.rs:623`，`lib.rs` 的 `generate_handler!` 里也注册了 |
| 权限与 schema | `permissions/autogenerated/peer_sync_clear_config.toml` 与 `gen/schemas/*.json` 都带着它 |

也就是说：它占着 IPC 面、权限面和生成产物，却没有任何路径能调到。UI 的「清除」走的是
`peer_sync_shared_clear`（清共享云端行），与它无关。

**删除步骤**：① 去掉 `#[tauri::command]` 函数与 `generate_handler!` 里的注册；② 删
`permissions/autogenerated/peer_sync_clear_config.toml`；③ 重新生成 `src-tauri/gen/schemas/`；
④ `cargo check --tests`、`clippy --all-targets -D warnings`、`npm run check:tauri-commands`、
`npm run test:frontend`。

**为什么要先记下来而不是立刻删**：③ 需要 Tauri CLI 重新生成，且本机此刻画布门禁持锁、`cargo` 与
`vitest` 都在避让范围。删一半（只删函数不删权限文件）会让 `check:tauri-commands` 直接红。

**这条审计的副产品**：前端「命令名到调用点」的映射**不能**做成零容忍判据——动态写法真实存在
（`invoke(cond ? 'a' : 'b')`、`invoke<...>(...)`），机器扫会误报 20+ 处。它适合当一次性审计，不适合
当门禁。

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

### (C) Rust 侧的 193 条日志目前没有接收者

**证据**：`src-tauri/src` 里有 193 处 `log::debug!/info!/warn!/error!`，但整个 crate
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
| 只装 `tauri-plugin-log`，默认 `warn`，滚写到应用数据目录 | 改动最小，立刻让现有 193 条生效 | 需要逐条复核 `{error}` 是否可能泄露路径/密钥 |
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

| # | 问题 | 证据 | 方案 |
|---|---|---|---|
| 5 | `QuotaSection` 状态密度**已修**（ADR-ARCH-099，组件 1,188 → 882 行）；余下 `App.tsx`（1,199 行，其中约 1,100 行是 `MainApp` 的装配与动作编排）**仍需单独评估** | `App.tsx` 全文 | 先列「哪些动作真的属于装配」，再抽 hook；不要按行数硬切 |
| 6 | i18n：`FULLY_LOCALIZED` 名单外仍有中英硬编码；`lang` 进依赖数组 20 处。**棘轮守新增（ADR-ARCH-116）**，已按文件清零：`App.tsx`、`ShareCardModal`、`ScanStartupSection`、`WidgetSection`、`PricingSection`、`DataHelpSection`、`useSettings.ts`、设置侧栏目的地。基线 1,656/72 → **715/36**，其中约 570 条属「有意保留 / 数据 / 海报 / 壁纸」四档，**机械可迁档已清空**（见下文分诊表） |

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
