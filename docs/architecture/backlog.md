# 结构优化任务池

> 更新：2026-11-28 ｜ 只登记**与产品行为无关、但会持续抬高维护成本**的结构问题。
> 每项都写明证据、方案、风险与「为什么还没做」。做完即从本表删除，结论进 `decisions.md`，
> 完成项留档到 [`history.md`](history.md)。
>
> **证据里的数字是「测量那天」的**：待办不像判据那样由机器核对，所以「71 处内联 style」这类计数
> 会随代码增长而变旧。读到某个数字时先重测一次再据此判断工作量；改准了就顺手写上日期
> （`（2026-12-01 实测）`），下一个人知道它有多新。

优先级说明：**P1** = 已在制造真实耦合，下一批功能会踩到（本轮已清空）；**P2** = 明确重复或
错位，但当前没有新功能踩；**P3** = 规模问题，收益真实但需要专门窗口。

## 已完成项去哪了

历史完成项（74 条）在 [`history.md`](history.md)：那里只放「做过什么、为什么这么做」。
本文件只保留**还没做或需要拍板**的事项。

## 记录在案：暂不做的重复，以及为什么

> 只放**还没做**的。做完的把结论并进 `history.md`，别让「已完成」和「还没做」混在同一张清单里
> ——那是同一类熵：清单一旦读不出剩余工作，它就不再是任务池。

### (B) `macos_wallpaper_window.rs` 的「主线程投递」骨架重复两次

`show_wallpaper_window` 与 `hide_wallpaper_window` 各写一遍同一段：在主线程就内联执行，否则
`run_on_main_thread` + 取消标记 + `sync_channel(1)` + `recv_timeout(5s)`，超时后置取消标记。
**取消标记与超时是成对的**（主线程侧先查标记，调用方侧超时后置位），漏一边就是挂死或白跑。

**为什么没动**：整段是 `#[cfg(target_os = "macos")]`。本机是 Windows、CI 是 Linux，
`cargo check` 都不会类型检查这段代码——改完无法验证。留给有 macOS 环境的工位，或等
`cargo check --target aarch64-apple-darwin` 可用时再做。

### (O) 安卓根包有一个 316 行的「一行转发」门面（`LedgerDashboardV2Ui.kt`）

`LedgerDashboardV2Ui.kt` 里 60 多个函数每个都只有一行：`internal fun x(...) = com.jeidorf.…ui.x(...)`。
它不是重复实现，而是**迁移脚手架**：`ui/` 子包里的实现要能被根包的老调用点继续调到，而
`android-split-plan.md` 的结论是「把符号搬进子包要付 import 与可见性的账」（约 121 行 import / 45 个
文件），所以选择了门面。

**Deletion Test**：删掉门面 → 45 个文件的 import 要改；保留 → 根包多一层浅转发。当前选择是保留，
但它应该被登记成**「知道自己在还债」**而不是被当成设计。真要继续收，正确顺序是先把根包的调用点迁到
子包（按域分批），再删对应转发。

**为什么还没做**：这一项是 45 个文件的机械改动，风险低但收益也低，排在 (N) 之后。验证同样只需
`npm run android:check:offline`（编译 + 87 个 JVM 测试类，无需 gradle）。

### (P) 样式表里可能有一批没人用的规则（未做：需要「动态拼接 + Rust 侧 HTML」两个语料）

**测量（2026-12-01）**：`src/styles/*.css` + `src/index.css` 共 1,377 个类名；把 `src/**` 与
`src-tauri/src/**` 当语料，仍有 **约 150** 个类名从未出现。抽样看下来分三类：

| 类型 | 例子 | 能不能删 |
|---|---|---|
| 真的没人用 | `form-stack`、`guide-list`、`glass-panel`、`detail-search-pending` | 大概能 |
| 动态拼接 | `confirm-dialog-danger`（`confirm-dialog-${tone}`）、`is-blocked`（`is-${…}`）、`kind-input` | **不能**，机器只看到片段 |
| Tailwind 生成 | `delay-100`、`animate-blob-1` | 不是我们写的 CSS |

**为什么没做**：一次可靠的清理需要三件事同时具备——① 把动态拼接的前缀建出来（`is-`、`kind-`、
`confirm-dialog-`、`quota-provider-state-` …）；② 语料包含 Rust 侧生成的 HTML；③ **浏览器走查**
（`vite build` + 实际页面），因为 CSS 删错不会让任何测试变红，只会让某一块变丑。

**为什么值得记**：这 150 个里若有 80 个是真死规则，那是 27 个样式文件里可观的体积与「改这个类会不会
影响别处」的心智负担。但**它不能靠 grep 拍板**，所以先记下来，等有窗口的人按上面三步做。

### vitest 偶发单个失败（已定位到一类根因，兜底已加）

三次偶发失败里，有一次能在全量跑的汇总里看到 **2 条未处理的 rejection**：

```
TypeError: window.__TAURI_EVENT_PLUGIN_INTERNALS__.unregisterListener is not a function
```

**根因**：`@tauri-apps/api/event` 的 `unlisten()` 是异步的。用例在 `afterEach` 里 `clearMocks()` 之后，
某个组件（或它挂的 `useNativeEvents`）的取消订阅才落地，此时 `__TAURI_EVENT_PLUGIN_INTERNALS__` 已被
清空。它会**让汇总多出「Errors」但不让任何用例失败**——假噪音比假红更难查。

**已做**：`tests/setup.ts` 在每个用例前后各补一个空的 `unregisterListener`，让「拆 mock」与「稍后取消
订阅」的先后顺序不再影响结果。三次全量复跑均为 0 errors。

**已定位（2026-12-01）**：`GatewayPage.test.tsx > 显示运行状态、3462 地址与 token 尾号` 曾在一次全量跑里
报「找不到『运行中』」。原因不是 mock，而是**这个用例自己等得不够**：

```ts
expect((await screen.findAllByText('http://127.0.0.1:3462/v1')).length).toBeGreaterThan(0);
expect(screen.getByText('运行中')).toBeInTheDocument();   // ← 同步断言，但它是同一批异步渲染的另一块
```

`findAllByText` 只保证**它那一个**元素到了；后面两行是同步 `getByText`。空载时同一次 flush 就把三块都
渲染出来，机器一忙就拆成两次。改成逐个 `findByText` 等待即可，**这不是放宽超时，而是等到该等的东西**。

单独重跑 6 次、改后全套跑多次，均通过。

**同一形状的其他位置没有一并改**：`LiveWallpaperView` / `SessionAnalysisDrawer` 里有类似写法，但**没有
一次失败记录**指到它们。等真出现再改，而不是按形状批量润色。

### 两条 Rust 用例只在**并行**跑时互相干扰（已改成机器约束）

`gateway::server::tests::real_http_ingress_timeout_and_admission_are_bounded`（端口与许可分配）与
`settings::tests::model_access_is_only_written…`（跨进程锁）在 `--test-threads=1` 下稳定通过，并行跑
偶发失败。

原先这条要求**只活在 CI 的 `run:` 行与 `package.json`** 里，没有写在任何一份人读文档里——新来的 agent
跑一次 `cargo test` 会看到两条红，然后花时间怀疑自己的改动。

2026-12-01：`AGENTS.md` 与 `CONTRIBUTING.md` 的命令补上 `-- --test-threads=1` 并写了原因；新增第 29 条
判据核对 `package.json`、CI 工作流与这三份文档里的每一处 `cargo test` 调用。

**根因（2026-12-01 查证）**：`real_http_ingress_timeout_and_admission_are_bounded` 为了验证 503，
会**占满进程级**的 `REQUEST_SLOTS`（`static Semaphore`）与 `MAX_CONNECTIONS`：

```rust
let permits: Vec<_> = (0..MAX_ACTIVE_REQUESTS).map(|_| REQUEST_SLOTS.try_acquire().unwrap()).collect();
```

于是它与任何同时自己起网关的用例互相干扰：一边 `try_acquire().unwrap()` 拿到 `None` 直接 panic，
另一边收到意料之外的 503。`settings` 那条同理，争的是跨进程锁。

**两个可选方案，都需要设计取舍，所以没有动**：

1. **把配额变成实例级**（推荐方向）：`REQUEST_SLOTS` 从 `static` 变成 `Gateway` 实例的字段，准入上限
   跟着实例走。这是 `concurrency-invariants.md` 里那条「机制只写一份」的正解，但会动并发语义——
   要确认「同一进程多个网关实例」是不是真实场景（生产只有一个），否则等于为测试改产品设计。
2. **模块级串行**：给 `/gateway` 的全部用例一把测试专用锁（相当于 `#[serial]`）。不改产品代码，
   但要在 27 个用例上都拿锁，且 CI 本来就是 `--test-threads=1`，收益只是「本机裸跑 `cargo test` 不再
   假红」。

**2026-12-01 的复现实验（重要更正）**：

| 实验 | 结果 |
|---|---|
| 只跑这两条（并行） | 3 次全绿（4 条用例） |
| **全量 lib 并行跑** | **2 次全绿**（各 1,731 条，97 秒 / 99 秒） |
| 全量串行跑（门禁用） | 1,731 条，312 秒 |

也就是说：**「并行跑会互相干扰」不是确定性事实**，今天两次全量并行都没有复现。原文写的
「本地裸跑仍会偶发这两条红」证据不足，已改成「历史上偶发过，现在复现不了」。

**保留 `--test-threads=1` 的理由因此变了**：不是「并行必红」，而是「**复现不了的不稳定比多花的 3 分钟
更贵**」——并行 1.7 分钟 vs 串行 5 分钟，在 CI 上一次跑一次，这个代价可以接受；换来的是一条不会因为
机器负载而偶发红的门禁。

**这条记录的教训**：一条「偶发」的结论，如果没有复现步骤与次数，它会长期以「事实」的身份传播，
甚至被写进 `AGENTS.md` 当规矩。今天差点就是这样——是我自己昨晚照着旧记忆写的。**下一步做这种收敛之前，
先问一句「多久没见过了，能复现吗」。**

**为什么没顺手做**：方案 1 是产品级并发改动、方案 2 是 27 处加锁的形状改动。两者都该在有结论的前提下
一次做完，而不是先塞一把只覆盖一个用例的锁——那会让下一个人以为问题解决了。

下面两条是它们的原始记录。

### `gateway::server::tests::real_http_ingress_timeout_and_admission_are_bounded`

原始记录写着「全量并行跑偶发 `NoPermits`，单跑通过」。**2026-12-01 两次全量并行复跑都没有复现**（见本节
上方的实验表），所以这句话现在是「历史上见过一次」，不是「并行必红」。要真正结案，需要在复现时抓到
`REQUEST_SLOTS` 当时被谁占着——没有那一步之前，改并发代码是盲改。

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

### (A) 耗时格式有两套精度（2026-12-01 复核：`formatLatency` 与 `formatLatencyDetailed`，原文写「三套」）

`formatLatency`（明细、会话：1 秒以内毫秒，更长一位小数）、`formatLatencyDetailed`
（网关请求日志：10 秒以内两位小数）、`ProviderHealth.formatMs`（本地化文字：
`820 毫秒` / `1.8 秒` / `25 秒`，10 秒以上取整）。

三条规则都在用、都有测试，改成一套会改变至少一块界面的显示。需要有人决定
「同一个耗时在不同页面是否应该精度一致」。本期只做到了「同一套规则只有一份实现」。

### (B) 设计验证页是否还需要保留

`src/prototypes/` 有 4 个设计验证页（合计 **2,915 行**），经 `?view=android-prototype` 之类的查询参数进入，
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

### (D) 前端 4 处 `console.*` 是唯一的诊断出口，且中英文混用（2026-12-01 实测 4 处，原文写 9 处）

**证据**：`src/App.tsx`、`AppHeader.tsx`、`useStats.ts`、`useBehaviorAnalysis.ts`、
`useTheme.ts`、`shareCardRenderer.ts` 共 9 处 `console.error/warn`，消息有中文也有英文
（`'统计刷新监听注册失败:'` 与 `'Failed to copy share card to clipboard:'` 并存）。
它们只在 WebView 控制台可见，用户与支持人员都拿不到。

**为什么没动**：与 (C) 是同一个问题的一半——先决定「产品要不要有可导出的诊断」，再决定
前端是把 `console` 换成统一上报函数，还是继续只给开发看。现在改成统一函数只是换了个名字。

| # | 问题 | 证据 | 方案 |
|---|---|---|---|
| 5 | `QuotaSection` 状态密度**已修**（ADR-ARCH-099，组件 1,188 → 882 行）；余下 `App.tsx`（1,199 行，其中约 1,100 行是 `MainApp` 的装配与动作编排）**仍需单独评估** | `App.tsx` 全文 | 先列「哪些动作真的属于装配」，再抽 hook；不要按行数硬切 |
| 6 | i18n：`FULLY_LOCALIZED` 名单外仍有中英硬编码；`lang` 进依赖数组 20 处。**棘轮守新增（ADR-ARCH-116）**，已按文件清零：`App.tsx`、`ShareCardModal`、`ScanStartupSection`、`WidgetSection`、`PricingSection`、`DataHelpSection`、`useSettings.ts`、设置侧栏目的地。基线 1,656/72 → **715/36**。**「机械可迁档已清空」这句 2026-12-01 被推翻**：按基线逐文件重算，仍有一档 133 条未分诊（见下文分诊表） |

## 安卓结构债（待执行）

`apps/android` 剩余三个大文件的拆分方案已落盘：[`android-split-plan.md`](android-split-plan.md)。
8 个批次，全部「同包切分、调用点 0 改动」，逐批可回滚；不可拆的部分（`StatsJson` 门面、
`QuotaSnapshotJson` 校验、共享 `Paint` 状态的绘图原语、按位置构造的 17 字段数据类）都在文档里写明了理由。

### (R) 安卓的界面文案**整体没有 i18n 化**（棘轮已立；迁移需拍板：安卓跟不跟随界面语言）

桌面侧有完整的词表与文案棘轮（**616 条 / 22 文件**，起点 1,656/72）。安卓侧从来没有这一层：

| 事实 | 数 |
|---|---|
| Kotlin 里含中文的字符串字面量（已排除注释行） | **1,666 条，分布在 126 个文件** |
| 已外部化到资源文件的 | `values/strings.xml` 19 条 + `values-en/` 三份文件 |
| 覆盖这件事的判据 | **没有**（`check-hardcoded-copy` 只扫 `src/`） |

最多的几处：`SharePosterRenderer` 65、`V2MeSection` 63、`ShareSummary` 58、`V2DimensionsSection` 58。

**为什么先记不复刻桌面的方案**：

1. 这是**产品决定**：安卓要不要跟随界面语言？桌面的「导出模板 / 海报 / 壁纸 / 数据」四档里，海报与壁纸
   都还是待拍板项；安卓侧同样属于「这块表面该不该翻译」的问题，不是工程判断。
2. 工程上也有真实分歧：安卓已经有 `values-en/` 这套 Android 资源机制，而桌面是自建词表。**照搬桌面会把
   一套自建 i18n 架到 Android 原生机制之上**——那是「多套技术方案并存」，与本项目的目标相反。要做也该
   走 `values-*/strings.xml`，但 1,666 条不是一次机械迁移的量级。
3. 若决定做，正确顺序是：先给一个**棘轮基线**（防止继续变多），再按包分批迁到资源文件。

**第 3 步的第一步已经做了（2026-12-01）**：`check-hardcoded-copy` 现在有**两个表面**——桌面
（`hardcoded-copy-baseline.json`，616 条 / 22 文件）与安卓（`android-copy-baseline.json`，**1,648 条 /
125 文件**）。棘轮只拦「超过基线」，**它不决定这块表面该不该翻译**，所以不需要等产品拍板。

注意 1,648 与上面那个 1,666 的差异：1,666 是按行粗数（含被注释掉的行与一行多串），1,648 是
`kotlinChineseLiterals` 的逐字面量计数，以它为准。

**现在唯一确定的事**：这是一处**跨端不一致**——同一个产品，桌面能切英文，安卓不能。它此前没有被任何文档
记录过，因为桌面的文案讨论只覆盖 `src/`。

### (S) 安卓的「无人调用的函数」没有判据，而文本计数法不足以支撑批量删除

桌面有 `check-unused-exports`（`src/**` 的导出无人 import 即报）。安卓侧没有对应判据。

**2026-12-01 的审计**：把 `main`/`test`/`androidTest`/`debug`/`screenshotTest` 五个源集当语料，逐个数
顶层函数名出现次数（先排掉 `@Preview` / `@Test` 标注的函数），**1,507 个顶层函数里 26 个只出现一次**。
抽样看下来有两类：

- **coordinator 里的公开成员函数**（`setCalendarState`、`currentQuota`、`cancelJob`、`setVisible`、
  `updateStatsState`、`clearDayReviewSource`、`currentIdentity`）——确实没有任何调用方；
- **`@Composable` 组件**（`V2DonutChart`、`V2SectionHeader`、`V2QuotaWindow`…）——可能是**为下一屏预留**
  的零件，删之前得先确认不是「马上要用」。

**删这 7 个的过程本身值得记**：前两次都把文件改坏了——第一次用正则匹配函数体，非贪婪 `}` 吃掉了后面的
`fun reset()`；第二次改用行号范围，边界又差一行（删了 `fun reset() {` 的签名、留下函数体）。
`android:check:offline` 每次都如实报 `Expecting member declaration`，两次都干净回滚。

**第三次用「精确文本匹配」逐块删，一次过**：7 个函数、24 行，`android:check:offline` 编译 0 错误、
87 个测试类通过。

**这条经验比那 24 行值钱**：改别人的 Kotlin/TS 结构时，**行号与正则都是猜；只有「把要删的那段原文
贴出来」才是确定的**。批量脚本省下的时间，会在一次改坏 + 回滚 + 重来里全部还回去。

**结论与下一步**：文本计数能**找候选**，但**不能当判据**（Kotlin 的接口实现、委托、Compose 预览都靠约定
调用，静态文本看不见）。要真删，正确做法是**一次只删一个函数、每次跑一遍 `android:check:offline`**，
而不是攒成一批行号编辑；要立判据，则需要 Kotlin 语法树（而不是正则），那是另一个量级的投入。

### 剩下的 19 个候选：成型的 UI 组件，**决定不删**

抽样看过 6 个 `@Composable`，全是**有完整实现、只是还没接线**的组件：

| 组件 | 文件行数 |
|---|---|
| `V2ToolSourceRows` | 271 |
| `V2DonutChart`（`DonutChartCanvas.kt`） | 151 |
| `V2QuotaWindow` | 136 |
| `V2FilterButton`（`V2QueryContext.kt`） | 128 |
| `V2SectionHeader`（`V2CompositionCard.kt`） | 121 |
| `V2CalendarSummary` | 64 |

**删它们不是「删死代码」，是「砍掉一条还没接上的手臂」**——这些是某个屏幕会用的零件，只是那个屏幕还没做。
该不该保留，只有声称要做那些屏的人能回答，所以**列表留下、代码不动**。

判据也不适合立：`@Composable` 可能只被 `@Preview` 或未来的截面调用，静态文本看不见意图；真要立需要
Kotlin 语法树加一份「允许未接线组件」的白名单，成本高于它拦下的东西。**「没人调用」与「不该存在」是两个
判断：前者机器能算，后者要人。**

### (T) CSS 变量里约 70 个「定义后全仓无人提及」，但**这一步不能靠 grep 拍板**

**测量（2026-12-01）**：`src/**/*.css` 共 350 个自定义属性（`--x:` 定义）。把 `src/**` 与
`src-tauri/src/**`（壁纸 HTML 写在 Rust 里）一起当语料，**约 70 个名字除定义处外一次都没出现**。
最多的几类：`--color-bg-shell-grad-1/2/3`、`--chart-axis`、`--chart-grid`、`--clock-font-size`、
`--ambient-faint`。

**但这条路上踩了两个假阳性，先记下来**：

1. **Tailwind 的工具类**：`--color-muted: var(--color-text-muted)` 定义在 `@theme {}` 里，它的消费方式是
   `class="text-muted"`（4 处）而不是 `var(--color-muted)`。按「`var()` 引用」去扫会把这类全判死。
2. **整块 `@theme` 不是普通 CSS**：它的变量会被上游抽成工具类，语义与 `:root` 里的自定义属性不同。
   把两者混在一起统计，得到的就是不可用的数字。

所以：**能算的是「名字没出现」，不能算的是「这份 token 该不该留」**——设计系统里的 slot 常常是
「先定义好、等下一个界面用」，与「删掉未接线的组件」是同一类判断（见 (S)）。

**真要清理，正确顺序**：① 先按「是否在 `@theme` 里」分组，只对 `:root` 组做候选；② 对每个候选确认
没有 `text-/bg-/border-` 形式的工具类消费；③ **浏览器走查**（删错 token 只会在某块界面上变丑，不会让
任何测试变红）。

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
| 按路径复用生产文件 | `src-tauri/tests/quota_parser.rs` 用 `#[path]` 编译 `settings.rs`、`quota/mod.rs` 等；新模块必须同步登记 | 属于既有设计，不做重构；改这些文件时记得双份清单 |


## 文案迁移：机械可迁部分已收敛（2026-12-01 按基线重算）

基线 **715 条 / 36 文件**（起点 1,656 条 / 72 文件）。**「机械可迁移」这一档已经清空**——
剩下 715 条按下面的分档处置，每一档都卡在别的东西上，不是卡在翻译工作量上。

| 类别 | 条数 | 来源（按基线逐文件统计） | 卡在哪 |
|---|---|---|---|
| **导出模板** | 288 | `reportExport` 107、`shareCardRenderer` 107、`periodReportExport` 74 | 导出件显式传 `target: 'zh'`。**除非产品要改导出语言，不动** |
| **契约校验文案** | 124 | `contracts/` 四份（`costProfile` 53、`statsQuery` 33、`quota` 23、`cloud` 15） | 带稳定错误码，供日志与开发看。**不翻译** |
| **检索同义词** | 81 | `settingsNavigation` | 是**数据**（用户搜什么），不是文案 |
| **海报** | 51 | `shareSummary` | 固定中文才归上一类；**是否跟随界面语言是产品决定** |
| **壁纸** | 38 | `LiveWallpaperView` 30、`WallpaperPreview` 8 | 整块用 `Intl.DateTimeFormat('zh-CN')` 排版，跟随语言要同时改文案与全部 locale 常量 |
| **未分诊** | **133** | 25 个文件，见下 | 上一版把这一档整个漏掉了，差额 174 减法 41 归属调整 |

### 未分诊的 133 条：上一版的表格算错了

上一版的分档（346 / 114 / 51 / 30）加起来只有 541，却写着「剩下 715 条全部落在下面四档里」——差 174 条。
按基线逐文件重算之后，这 174 条的归属是：导出模板比上一版多算了 41（上一版把成本档位名也算进去），
其余 **133 条分布在 25 个文件**里：

- **抽查过、多数不是机械可迁**（2026-12-01 逐条看过两个文件）：
  - `widget/WidgetPreview` 10 条里 **6 条是示例数据**（`5 小时` / `每周` / `7 天` 用来模仿真实额度窗口
    标签），其余 4 条已迁（`今日` 复用 `range.today`、浅色/深色复用 `widgetCfg.theme.*`、图注新增
    `widget.preview.caption`），基线 10 → **6**；
  - `usage/UsagePage` 9 条**已全部迁完**（组合句片段按「前导标点也属于文案」逐个成键：`，上期同期无记录`、
    `，比上期同期 `、`；{tool} 占 `、`；缓存复用率`、`（缓存单列，不计入有效 Token）。`），基线条目已删除；
- **已迁完**：`priceTableStatus` 11 条（组合句逐段成键，`describePriceTableSource/Check` 改走 `t()`），基线条目已删；
- **已迁完**：`widget/WidgetChrome` 6 条（三个动作标签、两个 aria/关闭标签，关闭按钮按表面分
  `hideTray` / `removeFromDesktop`），基线条目已删；
- **已迁完**：`widget/TrendSpark` 6 条（峰值句、空态、整条 aria 描述与它的分号片段；日期复用
  `dayDrill.date.monthDay`），基线条目已删；
- **已迁完**：`widget/RoutingCard` 8 条（标题、预览说明、读取中、汇总句、链路与提示），基线条目已删；
- **已迁完**：`usage/usageSummary` 8 条（来源标签原来是**中文当枚举值**，改成返回 `MessageKey`，
  调用点 `t(recordSourceLabelKey(log))`，测试断言也改成断言键），基线条目已删；
- **已迁完**：`cacheDisplay` 10 条（`label: '缓存读取' | …` 是**中文当类型值**，改成 `kind: 'read' |
  'write' | 'total'` + 一张键表；`formatCacheNetSavedUsd` 的「不可得」改成调用方传入的文案），
  基线条目已删（`reportExport` 因导出模板多一条中文，基线 107 → 108，属「导出模板」那一档）；
- **已迁完**：`components/kit.tsx` 11 条（星期名复用 `trend.weekday.*`、热力图图例复用
  `rhythmPanel.legendLow/High`、排行「还有 N 项」新增 `kit.rankMore`），基线条目已删；
- **已迁完**：`utils/heldRangeNotice` 1 条（拼装规则留在原处，措辞进 `heldRange.notice`），
  基线条目已删；
- **已迁完**：`settings/WallpaperPreview` 8 条（模式名复用 `wall.style.*`，其余新增 6 个键）、
  `utils/workbuddyAnalytics` 2 条（纯输入/纯输出 → `ioRatio.*`；「—」是符号不翻译），基线条目已删；
- **剩下的都是逐条判定为「数据 / 导出模板 / 海报主题名」**：`reportExport` 108、`shareCardRenderer` 107、
  `settingsNavigation` 81、`periodReportExport` 74、`contracts/*` 124、`shareSummary` 51、
  `LiveWallpaperView` 30、`QuotaHighlights` 8、`widget/WidgetPreview` 6（示例数据）、`quotaDisplay` 6、
  `rangeDisplay` 5、`reportTheme` 5（海报主题名）、`quotaError` 4（匹配 Rust 错误串）、`format` 2、
  `App.tsx`/`ModelsDevImportDialog`/`brandIcons`/`presets`/`useSettings` 各 1；
- **还没逐条看**：
  `widget/RoutingCard` 8、`usage/usageSummary` 8、`quotaDisplay` 6、`rangeDisplay` 5、`reportTheme` 5；
- **看起来是数据或既有约定**：`QuotaHighlights` 8（`includes('外网')` 是 provider 命名约定）、
  `presets.ts` 1（`monogram: '火'`）、`useSettings` 1（错误文本匹配）、`brandIcons` 1；
- **少量零散**：`App.tsx` 1、`ModelsDevImportDialog` 1、`hooks/*` 14、`kit` 11、`format` 2、
  `heldRangeNotice` 3、`quotaError` 4、`workbuddyAnalytics` 2。

**所以「机械可迁档已清空」这句话现在不成立**——上一版只是没数完。而且抽查结果说明**「清空」这件事
本身也不会靠下一批机械迁移达成**：那 19 条里只有 4 条是干净的替换，其余要么是示例数据，要么是组合句。
要真正处理完，得逐文件看一遍并按条目定性（数据 / 组合句 / 真文案），不是一个统一的机械批。

### 分诊表怎么读

按**处置方式**分档，而不是按文件。同一批键在不同档里处置完全不同：
`reportExport` 的 107 条永远不该翻译（导出模板要稳定），而 `kit.tsx` 的 11 条两天就迁完了。
把两者放进同一个「待迁移条数」里，会让这个数字永远降不到 0，也就失去了度量意义。

（已完成段落的清单见 `history.md`；本文件只留未做项。）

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

### (1) `src-tauri/src/commands/mod.rs` 单文件巨型模块

**证据**：10,123 行；46 个 `#[tauri::command]`；22 个内联 `#[cfg(test)] mod`。
（2026-11-30 的数字是 17,761 / 49 / 29——本轮八次外迁后主体已降四成，条目仍在是因为剩下的四成
同样是「一个文件放三种职责」。）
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

### (3) `src/devMockTauri.ts` 2,738 行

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

### (F) 样式有三种并存写法

**证据**（2026-12-01 实测）：自定义类名（`src/styles/` 27 个文件与 `index.css`）、Tailwind 原子类
（76 处 `className="… flex … gap- …"`）、以及 **71** 处内联 `style={{…}}`。
（原文写的是「100+ 处原子类、56 处内联」，内联那一项已随本段改动增长。）

**判断**：这不是「多套技术方案并存」的缺陷——内联样式集中在 ECharts 容器尺寸与图片尺寸，
原子类集中在布局壳，其余是产品样式；三者职责其实不重叠。但它没有写成规则，
下一个人可以选择任意一种。

**方案**：先定一条可执行的约定（例如「内联样式只允许出现在 canvas/图片尺寸与动态计算值」），
再决定是否机器化。**暂不动**：这类约定改变的是全仓写法，需要产品与设计一致同意，
不适合由重构顺手决定。
