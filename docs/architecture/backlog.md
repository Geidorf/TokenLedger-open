# 结构优化任务池

> 更新：2026-12-06（阶段收口，基线 `043f157a`）｜ 只登记**与产品行为无关、但会持续抬高维护成本**的结构问题。
> 每项都写明证据、方案、风险与「为什么还没做」。做完即从本表删除，结论进 `decisions.md`，
> 完成项留档到 [`history.md`](history.md)。
>
> **证据里的数字是「测量那天」的**：待办不像判据那样由机器核对，所以「71 处内联 style」这类计数
> 会随代码增长而变旧。读到某个数字时先重测一次再据此判断工作量；改准了就顺手写上日期
> （`（2026-12-01 实测）`），下一个人知道它有多新。

优先级说明：**P1** = 已在制造真实耦合，下一批功能会踩到（本轮已清空）；**P2** = 明确重复或
错位，但当前没有新功能踩；**P3** = 规模问题，收益真实但需要专门窗口。

## 人工待拍板清单（截至 2026-12-06，阶段收口摘要）

> 下面汇总本文件所有尚未结案、需要产品/设计/维护者拍板的事项（不含已收尾或已定性不动的条目），方便一次性决策；每项的完整证据见下文对应章节。

| 编号 | 事项 | 现状与体量/影响 | 推荐选项 | 详述 |
|---|---|---|---|---|
| **1. (W2)** | 未接线成本档案全套实现 | Rust 实现 1,921 行 + 测试 1,832 行 + 前端契约/测试 1,161 行 + 4 个已注册命令与 mock，**共 ~4,900 行**；生产 UI 零调用，且未见替代物 | **明确「排期接线」或「按已废弃整套删除」**：若短期不接线，建议定明确归属/截止窗口，避免继续漂移 | 见下文 `(W2)` |
| **2. (V)** | Android 12 个 quota 原因码显示「未知」+ 云端白名单 1 个死码 | 12 个桌面本机来源失败码在 Kotlin 落入 `else` 显示「未知」（已有第 44 条判据基线=12 兜底不扩大）；另云端白名单有 1 个 Rust 不产出、契约未登记的死码 | **推荐选项 B（安卓端）**：统一映射为已有 `quota_reason_upstream_unavailable`（「额度来源暂不可用」），再把判据基线收紧至 0；**云端死码**：确认非预留后从白名单移除（或补契约登记） | 见下文 `(V)` |
| **3. 截图回归** | Android 10 张 `Share*` 分享海报/导出截图基线失败 | 2026-12-05 复测 344 项 / **10 失败**（全为 `Share*`），干净基线可复现，属既有基线漂移而非近期改动回归 | **先人工核对 10 张 diff**：确认为预期渲染变化则重录参考金图恢复全绿；若为真实版式回归则另开修复任务 | 见下文「待平台验收窗口」 |
| **4. (Y)** | `quota_app_server_child_is_terminated_after_a_successful_snapshot` 门禁满负载超时 | 单跑 0.19s 稳定通过，仅在 `npm run check` 并发满负载下触发 3s `APP_SERVER_TIMEOUT` 超时，造成门禁偶发红 | **推荐选项 1**：生产保持 3s 不变，仅给该非边界用例使用测试专用更宽超时（它测的是进程回收而非超时边界） | 见下文 `(Y)` |
| **5. (0)** | 公开仓库红线敏感词存量 | 全树 **64 文件 / 524 处**存量已由 `--tree-ratchet` 双向棘轮锁住；其中文档与标识符低风险，少量涉及已落库 Supabase 迁移名与枚举值 | **推荐分两步**：先清理文档与前后端/测试标识符并同步收紧基线；数据库枚举采用「新增中性取值 + 双写兼容」过渡，不改历史迁移文件名 | 见下文 `(0)` |
| **6. (W4)** | 锁屏 3 个未接线路板（`wallpaper/lockscreen.rs`） | 3 个 `#[allow(dead_code)]` 函数共 **336 行**；前 2 个已有 `summary_card` 替代，第 3 个（工具分布）无替代，三者构成一整套可选版式 | **产品定「要不要做可选锁屏版式」**：不做则整套净删 336 行；要做则整套保留 | 见下文 `(W4)` |
| **7. (R) / 壁纸** | 原生壁纸、古典引文与海报的 i18n 口径 | Android 余下 116 条中 **45 条**（`DailyQuote` 25 + 壁纸 20）待拍板；桌面原生壁纸 **43 条**卡在「语言未进 `AppSettings`，定时刷新无前端」；桌面海报 `shareSummary` 51 条同属此档 | **推荐明确按表面定口径**：导出模板/壁纸/古典引文保持固定中文（无需改 `AppSettings` schema）；若确定壁纸/海报需跟随界面语言，再单开 schema 迁移与资源化任务 | 见下文 `(R)` 与「原生壁纸渲染器」 |
| **8. (W3)** | 1 个零生产调用命令 `detect_scan_agents` | 原 5 个死命令已删 4 个，仅剩 `detect_scan_agents` 无前端调用（底层 `scanner::detect_local_agents()` 仍存在） | 确认是否预留给未来设置页引导；若无近期计划则连同注册/ACL/mock 一并删除 | 见下文 `(W3)` |
| **9. (X)** | Android 三份 `*ReadFailure` 枚举与 `classify` | 已消除 `WallpaperReader` 的重复判断；三份枚举结构相同但 `render()` 映射到三套不同资源键 | **推荐维持现状**：仅保留已完成的 `classify` 纠偏，不为省少量样板把三个独立读取面的失败语义硬合为一处 | 见下文 `(X)` |
| **10. (S)** | Android 剩余未接线 `@Composable` 组件（6+ 个） | 如 `V2ToolSourceRows`(271)、`V2DonutChart`(151)、`V2QuotaWindow`(136) 等，无已生效替代物（已替代的 `V2QueryContext` 已删） | 确认哪些属于待开发屏幕的预留件、哪些已放弃；未明确放弃前保持不动 | 见下文 `(S)` |
| **11. (F) / (Z) / 指标键** | 低优先编码约定与局部权衡 | `(F)` 样式三种写法（固定值内联仅剩 3 处）；`(Z)` `commands/mod.rs` 9 行 SQL 重复已有单测防漂移；「有效 Token」等指标名多键并存 | **均推荐维持现状**：收益低于引入全局约定或 Rust 宏的复杂度；仅在未来有统一设计规范窗口时再议 | 见下文 `(F)` / `(Z)` /「待办：有效 Token」 |

## 已完成项去哪了

历史完成项（74 条）在 [`history.md`](history.md)：那里只放「做过什么、为什么这么做」。
本文件只保留**还没做或需要拍板**的事项。

## 记录在案：暂不做的重复，以及为什么

> 只放**还没做**的。做完的把结论并进 `history.md`，别让「已完成」和「还没做」混在同一张清单里
> ——那是同一类熵：清单一旦读不出剩余工作，它就不再是任务池。

### (P) 样式表死规则清理（**已收尾**：四批共删 1,000+ 行；余下类名经模板取值域分析全部可达）

**已收尾（ADR-ARCH-389，2026-12-04）**：写了一个「模板 → 类名取值域」的静态分析（不落仓，一次性脚本），
把 123 个 `className` 模板按三类解析——**三元里的字符串字面量**、**`Record` 常量的取值域**、
**其余记为通配模式**（如 `` `is-${state}` `` → `is-§`）——再与 1,356 个 CSS 类名求差。
结果：**可解析展开 90 个类名、通配模式 117 条，差集为 0**，即样式表里**再没有「证明确实没人用」的类名**。
通配模式那一侧是保守的（`is-§` 会保护所有 `is-*`），所以「0」的含义是「**没有可安全删除的**」，
而不是「全都活着」。要再往下走只能重构模板（让类名成为字面量），那是写法改造、不是清理。


**剩余候选的证明路径（2026-12-04 实测）**：样式表里还剩 60 多个「源码里没有字面量」的类名，
它们的共同特征是**由模板字符串拼出来**：全仓 `className` 里的模板表达式共 **129 处**，
典型如 `` `onboarding-step is-${step.status}` ``、`` `mw-health-dot is-${health.status}` ``、
`` `toast toast-${message.type}` ``。要判断这些类名是死是活，必须先把**每个模板的取值域**列出来：

1. **三元里的字符串字面量**（最容易，约一半）：`` `${enabled ? 'is-on' : 'is-off'}` `` → 直接得出取值集合；
2. **`Record<K, string>` 常量**（如 `HEALTH_TONE[health.status]`）→ 读常量值域；
3. **联合类型**（如 `message.type: 'success' | 'error' | 'warning' | 'info'`）→ 读类型定义；
4. 剩下解析不出的，**一律按「活」处理，不删**。

**产出**应当是一张 `模板 → 类名集合` 的表（放 `docs/architecture/` 下或脚本自测里），
有了它才能安全地删第四簇；**没有它之前不要凭印象删**（ADR-ARCH-388 的结论）。

**2026-12-04 第二次尝试回滚（重要）**：把「选择器里含死类」的规则块再删一轮时，用「从上一个 `}` 到匹配 `}`」
的朴素切片脚本删了 14 块，`test:frontend` 立刻红一条——**误删了 `.price-import-button, .data-coverage-banner button`
这条活规则**。原因是 `src/index.css` 里有大量 `@media` 嵌套块：规则的「上一个 `}`」可能属于内层规则，
切片就把外层/相邻声明一起吞了。**结论：删 CSS 必须用真正的 CSS 解析（或用 `@media` 感知的扫描），
不要再用「数括号」的脚本**。这轮已回滚，`index.css` 停在 8,583 行。

**剩余的 `sidebar-*` 候选也都别急着删**：它们大多出现在 `.sidebar-nav.tl-seg` 这类**与活类并列的复合选择器**里
（`tl-seg` 是活的），「至少一个死类 ⇒ 永不匹配」这个推理在**没有嵌套 `@media`** 时才成立；
要动就得先确认这些块不在 `@media` 里，或者干脆留着。


**2026-12-03 复测（ADR-ARCH-246）：不能一次删完。** 按「选择器含 `.app-sidebar` / `.sidebar-*` /
`.nav-item*` / `.settings-nav*`（`settings-nav-status*` 例外，它是活的）」重写 `index.css`，脚本算出可删
**148 条规则 / 1,152 行**，删完 `test:frontend` 立刻红 **11 条**：6 条是**格式敏感**（断言匹配的是多行选择器表
原文，一旦裁成单行就报「index.css 里不该再有面板样式」），5 条是**真守卫**（规则虽死、但类名只在测试里出现，
例如侧栏紧凑 44px）。所以正确的做法是**逐簇**：一簇 = 一组同类选择器 + 守它的几条断言 + 一次 Playwright
双引擎走查，而不是先全删再收拾红灯。



**2026-12-03 实测与第一批落地（ADR-ARCH-231）**：基于全仓动态前缀（163 个前缀）+ Rust 侧 HTML +
前端/测试全语料复扫 36 份样式表（1,522 个类名），剔除动态拼接后，**首批确认并删除 768 行真死样式**
（跨 7 份样式表，含旧版壁纸 210 行及 11 个仅由它读取的 `:root` 响应式变量、`src/prototypes/` 删除后遗留的
~45 个 `.mw-*` 类、`form-stack`/`toggle-row`/`guide-list`/`donut-center-label`/`tool-distribution-legend`
等旧类，以及被第 35 条判据顺带暴露的 `--motion-toggle`/`--easing-ease` 两枚孤儿令牌），经 `vite build`、
`test:frontend` 与 Playwright Chromium/WebKit（1200×800、1280×860 等视口）走查通过。

**已落地（ADR-ARCH-320，2026-12-04）**：旧侧栏/设置导航簇整簇删除——
`src/index.css` **9,321 → 8,778 行**（删 66 个规则块、约 578 行），涉及 `.app-sidebar`、`.sidebar-top/scroll/
logo/logo-mark/title/subtitle/status-*/tools/tool-item/wallpaper-btn/surface/footer-version/sync-recovery-hint`、
`.nav-sub-item`、`.settings-nav-shell*`、`.settings-nav-group*`。**保留了**仍然活着的
`.sidebar-status-dot`、`.settings-nav`、`.settings-nav-status*`、`.settings-nav-link`
（`.app-sidebar .sidebar-status-dot` 这类复合选择器随 `.app-sidebar` 一起删）。
三条守死代码的断言同步处理：删掉 `.settings-nav-shell`、`.sidebar-logo` 两条，把「侧栏紧凑布局」
那条改成只守**仍然活着**的契约（`sr-only` 恢复说明 + `aria-describedby`）。
走查：Playwright Chromium/WebKit × 1200×800 / 1280×860 四组，0 页面错误、0 越界控件。

**已落地（ADR-ARCH-386，2026-12-04）**：旧侧栏残余簇整簇删除——`src/index.css` **8,778 → 8,583 行**
（删 23 个规则块、约 196 行）：`sidebar-brand`、`sidebar-nav`、`sidebar-actions`、`sidebar-compact-btn`、
`sidebar-wallpaper-actions`、`sidebar-wallpaper-row`、`sidebar-status-recovery`、`settings-nav-group-title`、
`settings-nav-group-items`、`settings-code-command`、`settings-guide-list`、`tl-skeleton`。
零断言改动（`grep` 确认没有测试碰这些类名），`test:frontend` 331、`typecheck`、`vite build`、
**`npm run test:e2e` 616 passed / 108 skipped / 0 failed（Chromium + WebKit × zh/en 双引擎走查）**。



#### `ui/navigation/V2NavigationModels.kt`（11 条）：三个枚举 + 一个纯函数

2026-12-04 试过把 `MobileDestination` / `InsightPane` / `TodayReviewAction` 的 `label` 换成 `labelRes`，
编译直接追出四类落点，且都要一起改才成立：
1. `V2TopBar.v2TopBarTitle(...)` 是**纯函数**（有测试），返回 `String`——换 `labelRes` 就要收 `look`；
2. `V2EmptyState` 里的 `V2EmptyAction.label` 是**数据类的字段**，不是这三个枚举之一（改错了）；
3. `V2SegmentedControls` 拿 `pane.label` 当**observeChoiceBounds 的 key**（`"pane-${...}"`）；
4. 两处导航栏 + 一处看板主屏共 4 个 `stringResource` 落点。

**正确顺序**：先给 `v2TopBarTitle` 收 `look`（含测试），再切三个枚举，最后补 UI 落点——
与 ADR-ARCH-304（`RangeKey`/`WidgetRange` 同批）同构。本次已整体回滚，未留半成品。

#### `widget/WidgetQuotaBars.kt` 剩下的 6 条：`resetText` 有**两个同名但不同类**的字段

2026-12-04 试过把 `WidgetQuotaBarRow.resetText: String?` 一次性换成 `resetAtMillis: Long?` 并迁移
`formatQuotaBarReset`，编译阶段发现**同名陷阱**：除了 `WidgetQuotaBarRow.resetText`，
还有 **`WidgetQuotaProvider.resetText`**（`WidgetModel.kt`，被 `WidgetStateRepository`、
`WidgetCycling`、`TokenLedgerWidget` 用）。两个字段同名、都在挂件语境里，但一个是「额度条行」、
一个是「provider 摘要」，只改一个会让另一半的构造点全部报错，而报错信息看起来像「测试的命名参数写错了」。

**下次的做法（2026-12-04 第三次尝试已把主代码改通，只剩测试，照这个清单直接做完）**：
1. **两个字段同批**换成 `resetAtMillis: Long?`：`WidgetQuotaBarRow`（`WidgetQuotaBars.kt`）与
   `WidgetQuotaProvider`（`WidgetModel.kt`）；
2. `WidgetStateRepository` 存 `primarySource.resetInstant?.toEpochMilli()`，不再在缓存层调
   `formatResetCountdown`；
3. `formatQuotaBarReset(untilMillis, look)` 收通道（六条模板：不足 1 分钟 / 天+小时 / 天 / 小时+分钟 /
   小时 / 分钟），渲染点 `WidgetCardRows`、`TokenLedgerWidget.quotaFooterText`、`WidgetCycling.providerAccessibilityDescription`
   （该函数要加 `look`，调用点在 `WidgetLayout`/`WidgetCardRows`/`WidgetGraphics`）、`QuickTileContent`；
4. `providerAccessibilityDescription(provider, look)` 也要收通道；
5. **测试侧唯一要小心的是时间**：构造夹具时别写固定 epoch（写过去会导致倒计时变成「1 分钟内重置」），
   用 `System.currentTimeMillis() + 49 * 60_000L` 这类**相对现在**的值，断言才稳。
   涉及 `QuotaCompactNameTest`、`QuotaWindowConsistencyTest`、`WidgetLogicTest`、`WidgetQuotaBarsTest`、
   `QuickTileContentTest`、两个截图夹具。
**已完成（ADR-ARCH-338 / ADR-ARCH-342，2026-12-04）**：上面的清单五步全部落地，`WidgetQuotaProvider.resetText` 也换成了 `resetAtMillis`，缓存层不再拼任何倒计时。
`WidgetQuotaBars.kt` 7 → 1，`WidgetModel.kt` 10 → 7；安卓基线 415/69 → 367/67。



2026-12-04 试过给 `widgetQuotaBarValueText` / `widgetQuotaBarAccessibility` / `formatQuotaBarReset` /
`formatHiddenQuotaWindows` / `widgetQuotaBarRows` 都加 `look`，编译一路往下追到 **`WidgetStateRepository`**
（缓存层）也在调 `widgetQuotaBarRows`——那里**没有 `Resources`**，硬塞通道会把界面语言漏进存储层。

**该文件自己的答案是现成的**：它已经有一个 `WidgetQuotaLabels`（把 `providerName` / `compactProviderName` /
`compactWindowLabel` 做成**调用方注入的函数**，默认退回上游原文），注释里也写明「本文件是纯逻辑，
不 import Android/Glance」。所以这批应该**扩这个注入面**：把「数值文字 / 重置倒计时 / 隐藏计数」也做成
`WidgetQuotaLabels` 的成员，由渲染层（`WidgetCardRows`、`WidgetModeCards`、截图夹具）提供带资源的实现，
存储层继续用默认值。这样既不动存储层，也不破坏「纯逻辑可 JVM 单测」。

#### `VALUE_UNAVAILABLE` 专项（2026-12-04 实测，**留给专门一轮**）

目标：让 `LedgerFormatting` 里 `VALUE_UNAVAILABLE = "不可得"` 与 `COST_UNAVAILABLE_SPOKEN = "预估费用不可得"`
两个 `const val` 消失，改成「格式化器返回 null，调用点从资源取」。

**为什么不是加个参数就行**：这两个常量在 6 个格式化函数里当返回值，而那些函数被 23 个生产点、
73 个测试点引用——一次改完必然红一片。**这次已经试过并整体回滚**（未留半成品）。

**推荐做法（关键是全程保持绿）**：
1. **先加兼容层**：新增 `formatCurrencyAmountOrNull(...)` / `formatCostForDisplayOrNull(...)` /
   `formatSharePercentOrNull(...)` / `formatChangePercentOrNull(...)`，内部逻辑搬过去；
   旧函数变成 `orNull(...) ?: VALUE_UNAVAILABLE`。此时编译与测试全绿、行为零变化。
2. **按域迁调用点**（每批一个域，迁完就提交）：调用点改用 `orNull` + `look.text(R.string.common_unavailable)`。
   建议顺序：额度 → 趋势 → 来源/明细 → 海报 → 挂件（挂件最麻烦，`WidgetModel` 是纯逻辑）。
3. **测试同步**：本次实测的 73 个引用里，绝大多数断言的是**已知值**（`¥8,888.83` 这类），
   只需在外层补 `?: error("unexpected")` 或用 `assertEquals(..., formatX(...) ?: "不可得")`；
   只有那些**真的断言「不可得」**的用例才改成断 null。
4. **最后删常量**：两个 `const val` 无引用后删掉，基线自然减 2 条。

**顺带能一起解决的**：`formatCompactMonetaryAmount` 的 `亿` 量级词（同属「格式化器换返回值/换拼接」）。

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
### (Z) `commands/mod.rs` 里 9 行 SQL 子句重复两次——**收拢需要引入宏，收益不抵复杂度**

实测（2026-12-06）：`PENDING_SYNC_WORK_SQL` 与 `RAW_SYNC_LOGS_SQL` 两个常量里，
「本机这台机器上、尚未清理完的 codex 记录不算待同步」这段子句**逐字出现两次**：

```sql
AND NOT (
    tool = 'codex'
    AND (machine_id = ?2 OR machine_id = '')
    AND EXISTS(
        SELECT 1 FROM pending_cloud_purges p
        WHERE p.tool = 'codex'
          AND p.machine_id = ?2
          AND p.ready = 0
    )
)
```

**漂开的后果**：它决定「哪些行还要同步」。两处不一致时，一条记录会在一个查询里算待同步、
在另一个里算已同步——表现为「同步卡住不前进」或「同一批数据反复上传」，
而 SQL 文本没有任何类型或测试会提醒。现有的 `project_dimension_guard_tests` 只检查
「这两个 SQL 读哪些表」，**不检查子句一致性**。

**为什么本轮没做**：

1. `concat!` 只接受字面量，常量引用过不了编译（实测报 `expected a literal`），
   所以不能用 `const NOT_PENDING_PURGE_CLAUSE` + `concat!`。
2. 可行的替代是 `macro_rules!`（实测能编译通过），但**为 2 处引入一个宏**——
   宏在 Rust 里是较重的工具，读代码的人要多一层间接才能看到完整 SQL。
3. 两次尝试都在中途失败并回退（第二次是 `RAW_SYNC_LOGS_SQL` 的定位算错）。
   风险收益比不划算。

**已补的守护测试（2026-12-06）**：`project_dimension_guard_tests` 加了
`pending_purge_clause_is_identical_in_both_sync_statements`——从两个常量里各提取该子句后断言逐字相等。
负向验证：把 `RAW_SYNC_LOGS_SQL` 里的 `ready = 0` 改成 `1`，测试立刻报
「两个 SQL 的待清理排除子句漂开了」。
**这一步的收益比收拢本身更高且零风险**——即使不收拢，漂开也会被立刻发现。

**收拢仍留给愿意为它引入宏的人**（`concat!` 只接受字面量，常量引用过不了编译；
可行的替代是 `macro_rules!`，实测能编译通过，但为 2 处引入宏的复杂度与收益相当）。
这样即使不收拢，漂开也会被立刻发现——**这一步的收益比收拢本身更高且零风险**。
收拢留到有人愿意为它引入宏时再做。

### (Y) `quota_app_server_child_is_terminated_after_a_successful_snapshot` 在门禁满负载下稳定超时——测试对机器负载敏感

实测（2026-12-05）：`npm run check` 连续两次在 `Rust tests (TZ=Asia/Kathmandu)` 这一步红，
失败的都是同一个用例：`quota::tests::coordinator::quota_app_server_child_is_terminated_after_a_successful_snapshot`，
报 `query fake Codex app-server: Timeout`。

**不是代码缺陷，也不是某批改动引入的**：

- 单独跑该用例：**通过**（0.19s）；
- 单独跑整个 `TZ=Asia/Kathmandu cargo test --lib -- --test-threads=1`：**1,763 passed / 0 failed**（127s）；
- 只在 `npm run check` 的完整负载下失败。

**根因**：该用例写一个 `fake-codex` shell 脚本、启动它、等它回一行 JSON，
超时是 `APP_SERVER_TIMEOUT = 3s`（`src-tauri/src/quota/mod.rs:28`）。
3 秒对「起一个子进程 + 读两行」本来够用，但门禁里同时有 vitest 与另一个时区的 cargo 在跑，
子进程调度被挤占就超了。**这个测试的稳定性依赖机器空闲，不依赖代码正确性。**

**修的方向（需拍板，因为改的是安全相关的超时口径）**：

1. 测试里用**测试专用的更宽超时**，生产 `APP_SERVER_TIMEOUT` 保持 3s 不变——
   代价是测试与生产口径分离（但这个用例本来就不测超时边界，测的是「成功快照后子进程被终止」）；
2. 或者把该用例标记为 `#[ignore]` 并在门禁里单独串行跑——代价是它不再随全量门禁覆盖；
3. 或者什么都不改，接受门禁偶发红，靠「重跑确认」兜底。

**在修好之前**：门禁红在 `quota_app_server_child_is_terminated…` 这一个用例上时，
**先单独重跑确认，不要当成自己改动的信号**（与截图回归那 10 条 `Share*` 同一类处理）。
### (X) 安卓三份 `*ReadFailure` 枚举与 `classify`——**已修掉一处判断位置重复，剩下仍等拍板**

实测（2026-12-05）：`RhythmReadFailure`（`rhythm/ActivityRhythm.kt`）、
`RoutingReadFailure`（`routing/RoutingRepository.kt`）、`DimensionsReadFailure`
（`dimensions/UsageDimensions.kt`）三份枚举取值**逐字相同**（`NotDeployed` / `Unauthorized` /
`BadFormat` / `Unavailable`），`classify` 的骨架也相同：`FormatException → BadFormat`、
`isMissingRpcSignature(本模块的 RPC 名) → NotDeployed`、`401/403 → Unauthorized`、`else → Unavailable`。

**2026-12-06 核实：原列的三条「实质差异」里有两条不成立，一条已修（ADR-ARCH-499）**

- ~~「三个 `FormatException` 是三个独立类型，没有共同父类可判」~~——**不成立**：
  三者都继承 `IllegalArgumentException`（`UsageDimensions.kt:97`、`RoutingSnapshots.kt:90`、
  `ActivityRhythm.kt` 同款），共同父类是有的。
- ~~「维度那份多判一条 `DashboardAuthExpiredException`，合并后要么全量加上、要么保留分支」~~——
  **这不是产品语义差异，而是判断位置不一致**：维度与路由**都**经
  `DashboardRepository.readWithStoredSession` 读取、都可能收到这个异常（由 `refreshToken`
  在 `gateway.refresh` 返回 400..403 时抛出）；维度把判断放在 `classify` 里，路由的
  `classify` 不认它、于是 `WallpaperReader.kt` 在 `classify` **之外**单独 catch 补判。
  rhythm 不走 `readWithStoredSession`，不判是对的。**已修**：判断收进
  `RoutingReadFailure.classify`，`WallpaperReader` 的补判分支删除，并补了 `classify` 的
  单测（此前 `RoutingReadFailure.classify` 一条单测都没有，而维度那份有）。
- 「三者的 `render()` 映射到三套不同的资源键，合并后要按来源分发」——**仍然成立**，
  这是本条剩下要拍板的核心。

**为什么没当场统一**：剩下的差异是实质性的，不是复制粘贴的笔误——

1. 三者各自的 `render()` 映射到**三套不同的资源键**（`rhythm_failure_*` / `routing_blocked_*` /
   `dimensions_failure_*`），合并成一个枚举后这层映射要改成按来源分发——那是**新增**分支，不是删除。
2. 三个 `FormatException` 虽同父类，但各自断言的是本模块的契约字段，合并成一个类型会让
   「哪个契约坏了」这个信息消失。

**要拍板的是**：三个读取面在产品上是不是同一件事。如果是，值得抽一个
「RPC 读取失败的分类」通用实现 + 三个薄枚举（各自只留 `render()`）；如果不是（例如壁纸与看板的
失败文案口径本来就该独立演进），维持现状并在此记一笔即可。

**统一后的收益**：分类逻辑改动只动一处。**代价**：把三个模块的独立判断压成一个。

### (V) 12 个 quota 原因码在安卓显示「未知」+ 1 个云端死码——**等拍板**

**实测（ADR-ARCH-503/504）**：云端 wire 枚举 ∩ 契约注册表 = 27 个安卓可能收到的码，其中 **12 个**
Kotlin 的 `quotaReasonText` / `quotaRecoveryGuide` 都不认。两处 `when` 都有 `else` 兜底，
所以**不会崩、不会报错**，只会显示 `quota_reason_unknown`（「未知」）。

这 12 个全是**桌面端本机来源的失败**：本机 app-server 超时与不可用、两个第三方标准化桥接的
三个失败码、status line 快照无效、消费者订阅无可轮询 API、本地来源不可读、扫描预算截断、
Provider worker 失败、Provider 缓存不可用、来源未找到。（逐个 wire 键含第三方产品名，
公开仓库红线要求文档里用中性说法，这里也照此处理；要看全名见 ADR-ARCH-503 的实测方法。）

**桌面端是全覆盖的**（ADR-ARCH-504 实测）：`src/utils/quotaDisplay.ts` 的映射表 43 个键与
契约注册表 43 个码差集为 0，`zh.ts` / `en.ts` 的 `quota.reason.*` 键差集也是 0。
所以这 12 个码的语义在桌面端是明确的，每个都有独立文案。

**要拍板的是**：安卓上这些码的正确提示是什么。选项已收窄成两条：

1. **安卓复用桌面端同样语义**——12 条中英文案，与桌面端一一对应。信息完整，但安卓用户
   看到「app-server 超时」并不能自己解决（那是桌面端本机来源）。
2. **安卓统一提示**「额度来源暂不可用」——1 条文案。理由：契约给这些码的「安全默认呈现」
   几乎全是「显示 LKG / 通用受控错误」，而现有 `quota_reason_upstream_unavailable`
   就是这句（`source_temporarily_unavailable` 已经映射到它）。与既有映射一致但丢失细节。

**同一条目下的第二件事：云端白名单有 1 个死码**（ADR-ARCH-504）——
`claude_statusline_authorization_required` 在 `quota_snapshot_reason_valid_v1` 的接受列表里，
但 **Rust 侧完全不产出它**、契约注册表也没登记。目前无害（没人发它），但它让服务端接受一个
未登记的码，与契约 §4「新增 code 必须先在此登记」相反。**要么补登记，要么从白名单删掉**；
因为可能是历史遗留或为未来预留，删之前要问人。
（这类「白名单接受未登记的码」落在 ADR-ARCH-503 判据的交集之外，判据不会报它；
实测只有 1 个，单独为它立判据的成本高于收益，所以只记录。）

**已做的**：加了第 44 条判据 `findUnmappedQuotaReasons`，让安卓那 12 个缺口**不能无声变大**——
新增云端原因码而 Kotlin 没跟时门禁会红。判据用**条数基线**（12）而不是逐个列名：
列名要把含竞品名的 wire 键硬编码进脚本（公开仓库红线不允许），且缺口修掉后还得同步删名单。
缺口缩小不报，只有超过基线才报。

**修的时候**：按拍板结果补映射与文案（`QuotaReasonText` 是既有的 `@StringRes id` 模式，
加枚举值 + 资源键即可），然后把基线从 12 改成 0——判据会自动开始守「零缺口」。
### (W3) 1 个死命令零生产调用——**已删 4 个有替代物的，只剩 1 个仍保留**

**实测（ADR-ARCH-508）**：扫「Rust 注册的命令里哪些前端生产代码零调用」，严格口径下 5 个：
`autostart_supported`、`detect_scan_agents`、`get_claude_statusline_command`、
`show_widget_window`、`toggle_widget_window`。

**已删 1 个**：`autostart_supported` 有已生效的替代物（设置页改用 `get_autostart_status`，
后者返回 `Status { supported, enabled, error }` 信息更全；
`ScanStartupSection.test.tsx` 有一条 `not.toHaveBeenCalledWith("autostart_supported")`
证明迁移已完成）。按 (S) 的判据「有替代物 → 删」，连 `lib.rs` 注册、`build.rs` ACL、
`devMockTauri.ts` mock 与那条已恒真的测试断言一起删掉。

**已删第 2 个（ADR-ARCH-510）**：`get_claude_statusline_command` 也有已生效的替代物——
`commands/mod.rs:70-73` 的注释写着它只给 `"command": …` 这一行**片段**，既没有外层
`statusLine` 对象也没有`"type"` ，用户复制过去无法直接使用。
于是改成 `claude_helper_command()` 返回完整可贴对象，设置页从 `preview_claude_statusline_setup` 的 `settingsBlock` 拿它。
实测 `useQuotaClaudeStatusline.ts` 里 `claudeStatuslineCommand` 只是初始占位文案，
设置页从不调这个命令；`QuotaSection.test.tsx` 里 4 处 `if (command === …)` 是
`mockImplementation` 的兜底分支，命令删掉后永远不命中，一并删掉。
`statusline_settings_command()` 本身保留（`get_claude_quota_setup:170` 与测试仍在用）。

**已删第 3、4 个（ADR-ARCH-511）**：替代物一直都在，只是走的是 Rust 内部路径而非前端 IPC。

| 底层函数 | Rust 内部调用 | 前端 IPC 包装 | 前端调用 |
|---|---|---|---|
| `dismiss_on_main_thread` | 托盘 2 处（`lib.rs:1038/1057`） | `hide_widget_window` | **有**（`WidgetView.tsx:297`） |
| `toggle_on_main_thread` | 托盘 2 处（`lib.rs:988/1045`） | `toggle_widget_window` | 无 |
| `show_pinned_on_main_thread` | **无** | `show_widget_window` | 无 |

`toggle_on_main_thread` 的注释写着「**托盘单击/菜单『显示 / 隐藏挂件』**」，托盘是它的正主；
前端包装从未被调——功能已由托盘内部调用承担，包装是多余的。
`show_widget_window` 更弱：`show_pinned_on_main_thread` 的**唯一**调用方就是这个命令包装，
而包装前端零调用、无测试覆盖——**整条链都死了**。
删时连带删掉 `show_pinned_on_main_thread`（否则它会变成新的死代码）；
`show_pinned` 本身保留（`lib.rs:1102` 仍在用）。

**由此补一条判定标准**：判断「死命令有没有替代物」不能只看前端有没有别处调它，
还要看**底层函数有没有 Rust 内部调用方**——同一个能力可能通过托盘/菜单/定时器走内部路径，
而不是前端 IPC。只查前端会误判成「找不到替代物」。

**剩下 1 个保留**：`detect_scan_agents`（`detect_local_agents()` 有完整实现但只有这个命令包装在用，
前端零调用——要判断它是「为未来预留」还是「该删」）。：它们确实零生产调用（Rust 侧也只有定义与注册），但**找不到已生效的替代物**：

| 命令 | 现状 |
|---|---|
| `detect_scan_agents` | 只有 mock case；`scanner::detect_local_agents()` 本身在用 |

**要拍板的是**：这 1 个（`detect_scan_agents`）是「为未来功能预留的入口」还是「已被替代但替代物还没接上」。
按 (S) 的判据「没有替代物 → 保留并问人」，本轮不动。

**已加第 46 条判据** `findCommandRegistryDrift`：三份命令注册表（`generate_handler!` /
`build.rs` 的 `APP_COMMANDS` / 全仓 devMock case）必须一致。它立刻抓到 2 个缺口
（`peer_sync_import_providers` 与 `peer_sync_preview` 没有 mock，而 `PeerSyncCard.tsx`
在生产代码里调它们），已补 mock。
### (W4) 锁屏三个未接线路板共 336 行——**等拍板是「做可选锁屏版式」还是「删掉」**

**实测（ADR-ARCH-557）**：`wallpaper/lockscreen.rs` 三个 `#[allow(dead_code)]` 函数，
注释写着「Kept as a layout alternative for a future user-selectable lock-screen mode」。
按 ADR-ARCH-408 的「有替代物 → 删、无替代物 → 保留」逐个核实，**得出两种答案**：

| 函数 | 行数 | 有无已生效替代物 |
|---|---|---|
| `draw_lockscreen_main_trend` | 22 | **有**——与 `draw_lockscreen_summary_card` 共用 `draw_hourly_rhythm_chart` |
| `draw_lockscreen_kpi_panel` | 170 | **有**——`summary_card` 已画有效 Token + 记录数 + 主力模型 |
| `draw_lockscreen_tool_distribution_panel` | 144 | **无**——锁屏当前不画工具分布，桌面壁纸有 `panels::draw_reference_tool_distribution` |

**要拍板的是**：要不要做「用户可选的锁屏版式」这个功能。
不做 → 三个都可删（净删 336 行）；做 → 三个都要留。
它们是**一整套**版式，删掉前两个会让第三个变成孤立的半套，所以不能按「有替代物」逐个删。
### (W2) 一整套 4,900 行的成本档案功能在生产 UI 里零调用——**等拍板是「待接线」还是「已被替代」**

**实测（ADR-ARCH-507）**：

| 位置 | 内容 | 行数 |
|---|---|---|
| `src-tauri/src/cost_profile/{mod,model,cycle}.rs` | Rust 实现 | 1,921 |
| `src-tauri/src/cost_profile/tests.rs` | Rust 测试 | 1,832 |
| `src/utils/contracts/costProfile.ts` | 前端契约 + 4 个 IPC 包装 + 5 个解析函数 | 674 |
| `src/utils/contracts/costProfile.test.ts` | 前端契约测试 | 487 |
| `src/devMockTauri.ts` | 4 个命令的 mock 实现 | — |

**生产 UI 对它的引用是零**：没有任何 `.tsx` 引用 `CostProfile` 系列类型；
`src/components/settings/` 与 `src/features/` 里没有相关设置项；
除 `costProfile.test.ts` 外没有任何地方调那 4 个 IPC 包装，
也没有任何地方直接 `invoke('get_cost_profile')`。

**为什么不是「死代码」**：`src-tauri/src/lib.rs:1239-1242` 把 4 个命令注册进了
`invoke_handler`，Rust 侧实现完整（`mod.rs` 322 行 + `model.rs` 1,508 行）、有 1,832 行测试，
契约测试覆盖了「Rust 返回的形状能被 `parse*` 正确解析」。
这是一套**已实现、已测试、已注册，但界面还没接上**的功能。

**与 (S) 的关系**：(S) 说的是「366 行未接线 UI 组件 + 3 个 `draw_lockscreen_*`」；
这条规模是它的 13 倍，而且是**跨端全套**（Rust 命令 + 前端契约 + mock + 测试），
此前不在任何条目里。

**要拍板的是**：这套功能是「马上要接线的进行中工作」还是「已被替代的旧实现」。
两者处置完全不同——前者保留并等界面，后者按「删除超过积累」删掉 4,900 行。
判据沿用 (S) 的：**有没有一个已生效的替代物**。有 → 删；没有 → 保留并问人。
目前看不到替代物，所以保留并问人。

**顺带核实（不是问题）**：`utils/contracts/costProfile.ts` 直接 `import { invoke }`
看起来像「业务逻辑泄漏到框架」，但 `costProfile.test.ts` 用 `mockIPC` 模拟 Tauri 后端、
验证的是「Rust 返回的形状能被 `parse*` 正确解析」——它测的正是**跨端契约**，
mock IPC 是手段而非被迫的妥协。所以 `utils` 层的 `invoke` 包装是契约测试的合理归属；
真正的问题是那 4 个包装**只有测试在用**。
### (W) Rust 侧跨文件重复的中文消息——**已逐条核实完（23 条），不再需要拍板**

**2026-12-06 已逐条核实完（ADR-ARCH-491/492/493/494）**：实测 **23 条**，
其中 2 条背后是真重复逻辑并已收拢（`bounded_http.rs`、`resolve_enabled_provider`），
其余 21 条逐条判定**不合并**——理由分别是「两个不同协议」「两个不同对象的校验（阈值不同）」
「同一错误的两处消费」「三处语义与措辞都不同」「测试代码里的模拟数据」。
**这条不再需要产品拍板**：拍板的问题是「哪些位置属于同一句话」，
而现在每一条都已有明确判定与依据。

历史实测记录（数字随代码变化）：ADR-ARCH-440 记 33 条 / 73 处 → ADR-ARCH-463 复测 28 条 → 现 23 条。
代表条目：

| 消息 | 出现处 | 性质 |
|---|---|---|
| 「有效 Token」 | 壁纸 4 个文件 | **指标名**，与前端 18 个键同源（见上文「有效 Token 这个指标名有 14 个键」） |
| 「读取云端登录信息失败」 | 两个 publish 模块 + `mod.rs` | 同一操作的错误文案 |
| 「找不到用户主目录。」 | `agents.rs`/网关配置/本机导入 | 三个模块各自发现同一事实 |
| 「凭据读取繁忙，请稍后重试。」 | `health`/`routing_health`/`server` | 同一重试提示 |

**最清楚的一个反例（2026-12-05 实测）**：`gateway/anthropic.rs` 与 `gateway/convert.rs`
各有 4 条逐字相同的校验文案（「消息缺少 content。」「工具缺少 name。」
「Chat 转换不支持 tool_choice 或其工具不存在。」等），但它们校验的是**两个不同协议**：
前者是 Anthropic Messages API 的入参，后者是 OpenAI Responses → Chat 的转换。
字段集不同（`convert.rs` 的 role 多接受 `developer`/`system`，工具还多校验 `parameters` 必须是对象）。
合并成一份校验会把两个协议的要求混在一起。

**为什么没当场统一**：字面相同不等于同一语义。「找不到用户主目录」在三个模块里发生时，
用户看到的上下文不同（Agent 配置 vs 网关配置 vs 导入），统一成一句可能丢掉有用信息。
要拍板的是「哪些位置属于同一句话」——与「有效 Token」那条同一个问题。

**统一后的收益**：改一处文案少动几个文件。**代价**：把三个模块的独立判断压成一个。


### (0) 公开仓库红线：全树 65 个文件、535 处存量

`check-sensitive-terms.mjs` 的 `--tree` 模式从来没被任何门禁调用——一跑就红。预提交钩子只查
提交消息，所以「代码、注释、文档、文件名里不得出现对标产品名称」这条规则在代码里等于不存在。

**已经做的**（ADR-ARCH-142/513）：新增 `--tree-ratchet`，把「不能更多」变成可执行约束（变少时也要求同步收紧基线）。起点 65 文件 / 535 处已收紧至 **64 文件 / 524 处**，记录在 `docs/architecture/sensitive-terms-baseline.json`。

**没做的原因**：存量分布在三类位置，清理代价差别很大——

| 位置 | 数量级 | 清理代价 |
|---|---|---|
| 文档（`DESIGN`/`PROJECT`/`REQUIREMENTS`/`README`） | 大部分 | 改措辞即可，低风险 |
| Android 与前端标识符、测试断言 | 中 | 改标识符，测试跟着改 |
| Supabase 迁移文件名与 `reason_codes` 取值 | 少量 | **动已落库的数据**：迁移文件名不可改，取值要新增枚举并回填 |

第三类不能只改名。要么保留旧取值做兼容，要么写数据迁移。**需要拍板：是否接受把前两类清干净、
第三类用「新增中性取值 + 双写兼容」过渡**。在此之前，棘轮保证不会更糟。

### (R) 安卓界面文案 i18n：**已拍板跟随、按域分批迁移中**（棘轮已立，进度见下表）

**当前进度（2026-12-04 17:10）**：安卓基线 **116 条 / 22 文件**（起点 1,648/125），ADR 到 **ADR-ARCH-385**，
**103 个文件整份归零**。剩余 116 条**已全部定性，本机可执行项为 0**：

| 定性 | 条数 | 说明 |
|---|---|---|
| 需产品拍板 | **45** | `DailyQuote`(25 古典引文)、`WallpaperModel`(16)、`RoutingWallpaperRenderer`(4) 壁纸，与「壁纸 43 条」同级 |
| 上游数据而非文案 | **36** | `RoutingSnapshots`(19)、`QuotaLabels`(17)：去重表、时长正则与快照里的 `description` 由桌面写进 payload |
| 仅预览夹具 | **8** | `V2ChartQuotaPreview`：只服务截图基准，用户看不到 |
| 开发期断言 | **14** | `error(...)` / `check(...)` / `require(...)` 的现场说明（ADR-ARCH-380 已定性不迁） |
| 已定格兼容常量 | **6** | `LedgerFormatting` 的遗留 API（ADR-ARCH-329） |
| 已知例外 | **7** | `V2TopBar`/`V2UsageSplitCard` 的 `onClickLabel`（各 1，PreviewAnnotationDescriptor 例外）、`SharePosterSharing` 的 `ClipData` 标签、`ShareSummary` 的分享标题、`DashboardUiState` 的过期默认句、`V2AmbientGlance`/`V2WidgetPreviewCard` 的预览专用句 |

| 类别 | 文件（条数） | 结论 |
|---|---|---|
| **需产品拍板** | `DailyQuote`(25)、`WallpaperModel`(16) | 古典引文与壁纸类文案，与「壁纸 43 条」同级，等产品决定跟随哪种语言口径后再做（ADR-ARCH-289） |
| **上游数据而非文案** | `QuotaLabels`(17)、`RoutingSnapshots`(19) | 去重表、时长正则与快照里的 `description` 由桌面写进 payload，**英文环境也照原样显示**（ADR-ARCH-235 已定性） |
| **错误消息管线** | `SupabaseGateway`(16)、`coordinator/DashboardStatsCoordinator`(7) | 与 `DashboardUiError` 同一条管线，等 `QuotaNotice`（ADR-ARCH-349）那套枚举经验搬到这条线上再做 |
| **通知管线** | `budget/BudgetSnapshots`(7) | 通知标题/正文在计划生成时落字，与挂件 `resetText` 同类；要迁就把 `BudgetPeriod/Metric.label` 换成资源 id |
| **仅预览夹具** | `ui/charts/V2ChartQuotaPreview`(8) | 整个文件只服务截图基准，用户看不到；**不迁**，改它会牵动十几张金图 |
| **已定格的兼容常量** | `LedgerFormatting`(6) | 专项已收尾（ADR-ARCH-329）：生产调用点为 0，常量只服务测试夹具；要收掉就把包装搬到 `src/test/` |
| **零散可做** | `V2UsageSplitCard`(1)、`WidgetQuotaBars`(1)、`ui/…` 各 1–7 条 | composable 上下文的界面文案，按域分批即可 |

**两种迁移手法的分界（ADR-ARCH-317/318 定下来的）**：
- **无参数、不拼接的短语** → 存 `@StringRes id`，纯逻辑不碰文案，测试调用点不用改（只改断言）；
- **带参数或需要拼接** → 传 `TextLookup`（ADR-ARCH-302/303）+ 模板。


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

**2026-12-01 更新：产品已拍板「跟随」，第一批已完成。** 走原生 `values-*/strings.xml`，
先立第 34 条判据（`values/` 与语言限定符目录的 `<string>` 键双向成对，`values-night` 这类覆盖目录排除），
再迁「设置」（`V2MeSection.kt` 57 条 → 56 条资源）。基线 **1,648 / 125 → 1,585 / 124**。

剩下按 **设置 → 额度 → 看板主屏** 分批，每批把该包的基线调到 0 并跑 `npm run android:check:offline`。

**当前进度（2026-12-03）**：基线 **1,359 条 / 112 文件**（起点 1,648 / 125）。已清零的域：我的/设置页、
明细、设置区、来源（含下钻）、主屏 hero、图表图例与构成环；额度域余 17 条是上游标签数据。
**余下见本节末尾的「还剩」清单。**
两条经验（ADR-ARCH-227）：**每一条都要先判断它是文案还是数据**（`QuotaLabels` 的 `5 小时窗口` 是识别器要匹配
的上游标签，翻掉就认不出来）；**能进 composable 的进 composable，进不去的把 `Context` 显式传进去**，
不要为了「保持纯函数」再自建一份 Kotlin 词表。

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

**2026-12-05 的例外：`V2QueryContext.kt` 整份删除（139 行）**。它不在这条结论里——
这里说的是「某个屏幕会用的零件，只是那个屏幕还没做」，而 `V2QueryContext` 是**已被替代的旧实现**：
`V2TopBar.kt` 的注释写着用户决定 V-Q3「筛选入口并入顶栏副标题」，副标题现在就是筛选入口。
一个被替代的旧实现不是「还没接上的手臂」，是**该删而没删的**。

删的时候连带清掉 **10 个只被它引用的字符串资源**（`nav_collapse_query`、`nav_expand_query`、
`nav_adjust_filter`、`nav_clear_filters`、`nav_devices_count`、`nav_filter_a11y`、
`nav_filter_sources_suffix`、`nav_open_filter`、`nav_source_filters_count`、`nav_filter`）——
「安卓字符串资源必须被引用」这条判据在删完之后立刻报出了孤儿键，**它就是这次删除的验收**。
`android testDebugUnitTest` 982 条 + `lintDebug` 通过。

**判据**：区分「未接线」与「被替代」看的是**有没有一个已生效的替代物**。有 → 删；没有 → 保留并问人。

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

### (T) 已结案：`:root` 里的死令牌清掉 17 个，剩下的「死 CSS 规则」另算

**2026-12-01 复测**：按上面写的正确顺序做（只对 `:root`、排除 `@theme`、再确认没有工具类消费），
候选从「约 70 个」降到 **17 个**，逐个核过全仓引用后全部删除（20 行声明）。

差异的来源很清楚：那个 70 是**粗数**（把 `@theme` 一起算、且只看 `var()`），
而 `@theme` 里的变量消费方式是 `class="text-muted"`，按 `var()` 数必然全判死。

**同时更正上一版的一句判断**：这里原先写着「删错 token 只会在某块界面上变丑，所以要浏览器走查」。
这句话对**死令牌**不成立——一条没有任何地方读的令牌，删掉它在渲染上不可能有任何变化；
真正的风险是**测量错**（把被工具类消费的当成死的）。所以死令牌不需要浏览器走查，
需要的是把测量方法写清楚并固化成判据（第 35 条）。

「死 CSS **规则**」（整条选择器没人命中）是另一件事：它**会**改变渲染，仍需要走查，见下一条。

### (U) 删掉设计验证页后，那 13 条设计断言去哪了

`src/prototypes/` 已删除（2,915 行 / 7 个文件，见 `history.md`）。随之删除的还有
`tests/frontend-contracts.test.mjs` 里 **13 条读该目录的断言**。逐条核对后的去向：

| 断言守的规则 | 现在还有没有守卫 |
|---|---|
| 48dp 触控下限 | **有**：`LedgerTokensTest`（`V2_TOUCH_TARGET`）、`Milestone1DesignChallengerStressTest` |
| 动效必须走 `ledgerTween`（墨水屏开关） | **有**：同一文件里那两条读 **Compose 源码** 的断言保留了下来 |
| 字阶 8 个 role、交互面下限 11sp、Typography 15 槽与全仓不留裸 `sp` | **已补回（ADR-ARCH-232）**：`tests/frontend-contracts.test.mjs` 直接断言 Compose 侧 `LedgerFont` 8 档、`LedgerType`、`LedgerTypography` 15 槽及 Android main 源集 0 裸 `fontSize = \d` |
| 环境屏无表单/按钮控件 | **已补静态断言（ADR-ARCH-232）**：`tests/frontend-contracts.test.mjs` 扫 `ui/ambient/*.kt` 禁止常规按钮/输入/开关控件，仅白名单 `V2AmbientQuotaWall` 的整面切换视图轻点（且必带 `Role.Button` 与读屏说明） |
| 强制横屏可逆、切页重置滚动、筛选面板接管焦点并归还、选择组的无障碍状态、只有承载结果的控件可交互、来源洞察无死动作、趋势图真实时间刻度 | **没有守卫了**：这些属于 Compose 运行时交互行为，需 Android instrumented test 覆盖 |

**为什么其余 7 条没有立刻补**：上面 7 条要断言的是 **Compose 运行时行为**（焦点、滚动、无障碍状态），
静态读源码证明不了；正确做法是 Android instrumented test，而本机无真机/模拟器。标 `待平台验收`。

### 截图门禁已全绿（2026-12-03 收尾，ADR-ARCH-237）

`npm run android:screenshot` 曾长期 10 红（「我的 / 摆件 / 挂件」预览在 `f703f5a` 迁到
`values-*/strings.xml` 后，layoutlib 默认按 `en` 渲染），额度 i18n 迁移（ADR-ARCH-235）把这个数字推到 52 红。
主人拍板后一次性补齐 **52 个** `@Preview` 的 `locale = "zh-rCN"` 并重录参考金图，现在
**344 项 0 失败**。

重录的 52 张里，**39 张是纯改名**（`sips --format bmp` + 逐字节比对，像素完全一致），
6 张只差一个 `≈` 字形（显式 `zh-rCN` 后走中文回退字形，正文一字未变），
**7 张是真正的陈旧金图**：它们最后一次重录是 2026-10-22/23，而 `2452334`（熵治理 78）之后额度条的
虚线样式与描边宽度早就变了，一直没人重录——这也是那 10 红里的一部分从没被真正解释过的原因：
当时归因为「只差 locale」，实际还叠着 5 周的组件漂移。

**仍然没有守卫的**：上表最后一行那 7 条 Compose 运行时交互断言（焦点归还、切页滚动复位、
选择组无障碍状态等），静态读源码证明不了，需要 instrumented test 与真机，标 `待平台验收`。

## 已知不稳定用例（不是回归）

| 用例 | 现象 | 判定 |
|---|---|---|
| `gateway::server::tests::real_http_ingress_timeout_and_admission_are_bounded` | 全量并行跑 Rust 测试时偶发失败（真实 HTTP 超时/准入），单独跑与重跑均通过 | 时间敏感，与本轮改动无关；遇到它先单跑确认 |
| `android:screenshot` 的 `LowPowerDisplayAmbientPulse*`（`AmbientPulse` 预览） | 偶发像素差异（106 px / 20 行或更大），同一提交连跑两次全套 `--rerun-tasks` 均通过 | **动画类预览**：脉冲相位与动画进度跟真实时钟走，layoutlib 渲染不稳定。遇到时先 `--rerun-tasks` 复跑一次确认；不要为它改业务代码 |

**遇到时的处理**：先 `cargo test <name>` 单跑；通过即记为抖动，不要为它改业务代码。
若要根治，需要把该用例的时间断言改成可控时钟或更大的容差——那是独立任务。

## 死代码审计（2026-11-28，第 45 批）

对 `src-tauri/**` 全量扫「定义存在但文件内外都没有引用点」（排除测试文件与 `#[test]` 函数）：
**15 个命中，逐个核对后全部是有意保留的**，没有发现拆分遗留的孤儿代码。

| 命中 | 判定 |
|---|---|
| 8 个 `#[ignore]` 的诊断用例（`reads_authorized_real_*`、`*_diagnostic` 等） | 需要真机/真账号时手工跑，保留 |
| `cache.rs::age_secs` | 注释写明「诊断辅助，等设置面板接线」，保留 |
| `project_index/sources.rs::visit_some` | serde visitor 方法，经 trait 调用，扫描误报 |
| `wallpaper.rs::draw_lockscreen_{main_trend,kpi_panel,tool_distribution_panel}` | **待维护者决定**：336 行未用的锁屏布局，注释写明「留给未来的可选锁屏模式」 |
| ~~`commands/mod.rs::{append_stats_filters, get_cloud_stats_impl}`~~ | **已过时（2026-12-06 核实）**：`append_stats_filters` 已重命名为 `append_stats_filters_with_entity` 并搬进 `commands/stats_rows.rs`（8 处调用）；`get_cloud_stats_impl` 已不存在（现存的是 `get_cloud_stats_for_query_impl`）。这条 2026-11-28 的审计记录已不适用，不要再去找它们清理 |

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
| **壁纸** | 38 → **8** | `LiveWallpaperView` 30（**已完成**）、`WallpaperPreview` 8 | 预览层已跟随语言（ADR-ARCH-228）。`WallpaperPreview` 剩下的是**预览示意图里的示例文字**，与真实渲染无关 |
| **未分诊** | **133** | 25 个文件，见下 | 上一版把这一档整个漏掉了，差额 174 减法 41 归属调整 |

### 安卓文案迁移：额度域已完成（三步全部落地），余下按域分批

`QuotaLabels.kt` 原本自己解析自己生成的中文文案（`removeSuffix("订阅额度")` / `removeSuffix("额度")` /
与渲染中文做等值比对）。

**2026-12-03 第 1–2 步已落地（ADR-ARCH-233）**：
1. 新增 `QuotaProviderLabel`、`QuotaWindowSemantic`、`ResolvedQuotaWindowLabel` 三个结构化语义模型与
   `resolveDisplayLabel()` / `resolveWindowSemantic()` / `resolveWindowLabel()`；
2. 删掉 `localizedCompactWindowLabel` 的 `.removeSuffix("额度")` 削字做法（直接按 `QuotaWindowSemantic` 渲染），
   `isCurrentProviderPrefix` 同时兼容中英文后缀并复用 `quotaProviderCanonicalName`，`GENERIC_QUOTA_WINDOW_LABELS`
   与 `DURATION_WINDOW_LABEL` 覆盖中英文通用窗口与额度模式；既有 `localized*` 退化为纯中文渲染薄壳，
   `QuotaContractTest` 新增语义层与英文前缀去重断言。

**2026-12-03 第 3 步已落地（ADR-ARCH-235）**：34 条文案进 `values/` + `values-en/`；渲染 API 由
`localized*()`（中文薄壳）换成 `render*(res)`，`ui/quota`、`ui/ambient`、`widget` 三处调用点全部切换；
`QuotaCardPresentation.headline` 从 `String` 变成语义类型 `QuotaProviderHeadline`，`V2ProviderCard`
不再拿中文串比集合；两个纯逻辑文件（`LedgerQuotaCardLogic`、`WidgetQuotaBars`）改为**注入标签**而不
import Android。安卓基线 1,585 → **1,554**（`QuotaLabels` 40→**17**、`LedgerQuotaCardLogic` 35→**26**）。

`QuotaLabels.kt` 剩下的 17 条**不是文案**：`GENERIC_QUOTA_WINDOW_LABELS` 与 `DURATION_WINDOW_LABEL` 是
「识别器要认出的上游标签」（`5 小时窗口`、`每周额度`…），翻掉就再也认不出来。所以这个文件的基线
不会归零，**降到 17 就是它的底**——这一点写在这里，免得下一轮有人以为还有 17 条可迁。

**已完成到 2026-12-03（每条都有 ADR，不再重复列清单）**：

| 域 | 结果 | ADR |
|---|---|---|
| 额度（`QuotaLabels` + `ui/quota` + 挂件/摆件调用点） | 渲染 API 全切 `render*(res)`；`QuotaLabels` 40 → 17（余下是上游标签数据） | 233 / 235 / 240 / 244 |
| 我的（设置）页 | 57 → 0 | 227 |
| 明细（`ui/details`） | 30 → 1（余下 1 条是 `v2CacheHit` 的中文输出比对） | 238 / 247 |
| 设置区（看板内 `V2SettingsSections`） | 24 → 0 | 239 |
| 来源（`ui/sources` 全部） | 84 → 0（`modelCostShareLabel` 收成密封类型） | 241 / 242 / 243 |
| 主屏 hero（口径条 / KPI / 走势标签） | 22 → 0 | 245 |
| 图表（图例 + 构成环） | 10 → 0 | 246 |

**还剩（按顺序）**：
1. `ui/foundation/V2Formatters.kt` 余 **1** 条：`v2ShortDateTime` 返回「未知」。
   **2026-12-03 实测（这次没做完，已回滚）**：22 个调用点里有 **9 处在非 composable 上下文**
   （`semantics { }`、`remember { }`、`Modifier` 扩展）：`V2AmbientQuotaComponents` 10 处、
   `V2AtomicComponents` 2 处、`V2AmbientComponents` 2 处、`V2WidgetPreviewCard` 1 处、`V2EntityContent` 2 处、
   `V2ProviderCard`/`V2QuotaSection`/`V2QuotaSummaryCard` 各 1–2 处。直接改成
   `v2ShortDateTime(x, LocalContext.current.resources)` 会在这些位置报
   「@Composable invocations can only happen from the context of a @Composable function」。
   正确顺序：**先给这 9 处把时间戳提到上层算成局部量**（或把 `res` 作为参数传进那个 Modifier 扩展），
   再动纯函数签名——这与 ADR-ARCH-267 里 `tokenModeToggle` 的「先解连锁点」是同一手法。

   **2026-12-04 再测（同一批，仍回滚）**：把 `v2ShortDateTime` 改成返回 `String?` 后，9 处错误精确落在
   `V2AmbientQuotaComponents` ×4（`observedLabel = …` 在 `semantics { }` 里）、`V2WidgetPreviewCard` ×1、
   `V2QuotaSummaryCard` ×1、`V2AtomicComponents` ×3——**最后一处是 `Modifier` 扩展（`fun Modifier.…`），
   根本没有 composable 作用域**，只能像 `tokenModeToggle` 那样把渲染好的字符串当参数传进去。
   所以这一项的正确开工顺序是：**先改那个 Modifier 扩展的签名并改完它的调用点**（连锁点），
   再处理另外 6 处 `semantics { }` 的局部量提升，最后才动 `v2ShortDateTime` 本身。
2. `ui/dimensions` **58**、`ui/rhythm` **34**——composable 为主，直接 `stringResource`；
3. 「渲染层产出中文、逻辑层再用中文判断」那一批：`LedgerQuotaCardLogic` 35 条 + `v2CacheHit` 的
   「不可得」+ `v2QuotaReason` 等 formatters，要一起改成「kind + 数字」；
4. 三个枚举名（`TokenDisplayMode` / `ModelMetricMode` / `RangeKey`）一次性清成 `renderLabel(res)`。
   **2026-12-03 二次尝试的记录（这次没做完，已完整回滚）**：真正的边界比估计的宽——
   `label` 这个字段名被**四个枚举**共用（`TokenDisplayMode`、`AmbientMode`、`ReportMetricMode`、`LedgerAppearance`），
   而它们会出现在**同一行表达式**里（例如 `V2SegmentedControls` 里同时取 `metricMode.label` 与
   `tokenDisplayMode.label`）。按行做 `mode.label → mode.renderLabel(...)` 的批量替换会**互相污染**：
   编译器随后报的「unresolved reference 'label' on receiver TokenDisplayMode」其实是把另一个枚举的调用改坏了。
   **正确做法**：逐个枚举单独做，每次只改一个枚举、按「接收者类型」而不是「字段名」匹配，
   并且先给 `tokenModeToggle`（Modifier 扩展，无 `Resources`）把两个标签作为参数传进去——它有 10 个调用点，
   是会连锁的那一颗。这批需要独立窗口，不要在别的批次尾巴上顺手做。

   **已定性（2026-12-03，`TokenDisplayMode.label` 那次回滚是假警报）**：那批 11 处改 `renderLabel(res)` 后
   3 个 ambient 预览变红，我按「不确定就不硬推」回滚了。随后的排查发现**它们是抖动**：
   - 只保留 `V2AmbientPulse` 一行改动时，`AmbientPulseNoSeries` 单跑通过、全套红 1 条；
   - 把这行也回滚后，全套仍然红（而且红的是**另一个** pulse 预览）；
   - 恢复被 `updateDebugScreenshotTest` 覆盖的金图后，**连跑两次全套 `--rerun-tasks` 都 0 失败**。

   结论：`AmbientPulse*` 这类**动画预览**在 layoutlib 里不稳定（脉冲相位/动画进度与真实时钟相关），
   与文案改动无关。**所以那批改动本身是对的，可以重新做**；重做前先把 `AmbientPulse*` 的抖动登记成
   已知不稳定项（见「已知不稳定用例」表），否则重做时还会被同一批红骗一次。
   教训：**先确认差异可复现，再判断它属于谁**——这次差点因此多花一轮做无用的最小复现。

**已定性（2026-12-03 复现，ADR-ARCH-254）**：`ui/trend` 那一批第一次回的 14 个预览差异，根因是
**aapt2 会去掉字符串资源的首尾空白**——后缀键写成 `" · 记录数 %1$s"` 后前导空格被削掉，
`·` 贴到了前一个词上，一个空格的宽度让整行栅格化位移。改成「整段成键」（`%1$s · 记录数 %2$s`）后
18 个预览里 16 个逐像素完全一致。**规矩**：不要把以空格开头/结尾的片段单独成键，分隔符属于模板。

**2026-12-04 追加（`V2AmbientComponents` 这批）**：把页脚三格（输入 / 输出 / 费用）与
`数据新鲜度`、`看板 · X[ · 本地缓存]`、`额度 · 未同步（不代表 0%）` 换成资源后，
`LowPowerDisplayAmbientPulseLandscapeScreenshot` 与 `LowPowerDisplayAmbientPulseNoSeriesScreenshot`
**稳定**变红（`--rerun-tasks` 复跑两次仍红，回滚后立刻绿——这次不是抖动），diff 只落在
**最下面一排小字**上。已排除：`check:offline`、`android:verify`、88 个 JVM 测试类都绿，说明不是编译或逻辑问题。
**已定性（ADR-ARCH-283，2026-12-04）**：截图预览**默认跑在英文 locale**——只把页脚三格
（费用 / 记录数 / 缓存复用率）换成资源，渲染出来就是 `Cost / Records / Cache reuse`（有像素证据）。
所以「迁移一条硬编码中文 → 预览变红」不是抖动，是**这条文案真的换语言了**。修法是给受影响的
`@Preview` 补 `locale = "zh-rCN"`。
**但我卡在下一步**：补 `locale` 之后**不能直接 `validate`**——参考图文件名里带**参数哈希**
（`..._09fa6f18_0.png` → `..._d72b0cec_0.png`），改名后老图对不上，`validate` 必然红。
正确顺序是 `:app:updateDebugScreenshotTest` → 再把新图与「去掉哈希后缀的同名前缀」老图逐字节比对。
这次比对结果是**不一致**：`locale = zh-rCN` 会让已存在的那些中文字也换一套字形回退，
所以新金图与旧金图不同像素——这是**合理的口径切换**，不是回归，需要人工确认后 `git rm` 旧图。
下一次做这批的顺序：迁移全部 33 条 → 给两个 pulse 预览补 `locale` → `update` → 逐张看 diff 是否只剩
「同一批文案换语言」的位置 → 确认后删旧图收工。**别再直接 `validate` 一遍就判定失败**。

**2026-12-04 追加（`V2AmbientComponents` 最后 5 条）**：`ambientCadenceLabel`（两个节奏说法）、
`ambientUpdatedTime` 的 `?: "待同步"`、日期格式 `"M月d日 EEEE"` 这三处都改成了 `res` 版本
（`ambientCadenceLabel(profile, res)` / `ambientUpdatedTime(state, res)` / `ofLocalizedDate(FULL)`），
`check:offline` 与 88 个 JVM 类全绿——**但截图门禁一次红了 13 张**。两个原因：

1. 节奏与「待同步」进了资源后，**没补 `locale` 的预览按英文渲染**（ADR-ARCH-283 的同一件事）；
2. `ofLocalizedDate(FormatStyle.FULL)` 会把**年份也带上**（中文 `2026年12月4日星期五`），
   待机屏头部本来就窄，这是真正的版式变化，不是换字体。

**下次的正确做法（别再踩）**：日期不要用 `FULL`，把**模式串**放进资源
（`ambient_date_pattern`：中文 `M月d日 EEEE`、英文 `MMM d, EEEE`），用
`DateTimeFormatter.ofPattern(pattern, Locale.getDefault())`——中文下与旧图**逐像素一致**，
只有英文才换写法。并且把这三处**与补 `locale` 一起做**（它们命中的是同一批预览：
`LowPowerDisplay*` 12 张 + `TabletLandscapeMe*` 2 张），流程按 ADR-ARCH-283：`update` → 逐张看 → 删旧图。

**2026-12-04 追加（`RangeKey.label` 那次尝试）**：按 ADR-ARCH-288/291 的 `@StringRes` 手法改成
`labelRes` 后，`check:offline` 一次报出 5 类错误，说明这个枚举的调用面比前几个广得多：

1. `SharePosterRenderer` 里是 `summary.range.label`（**经由 `ShareSummary` 字段**，不是局部 `range`）——
   批量替换 `range.label)` 会把它改成 `LocalContext.current…`，而渲染器里根本没有 `LocalContext`；
2. `InsightCalendar.kt` / `V2RangeSelector.kt` / `SharePosterUi.kt` 各有 `.label` 用法没被
   `${…}` 与 `,` 两种模式覆盖（有 `range.label)`、`selected.range.label` 等形态）；
3. `V2AmbientGlance` 里有一处在**非 composable** 的读屏串里（`@Composable invocations can only…`），
   得先按 ADR-ARCH-272 提局部量。

**2026-12-04 第二次尝试（更进了一步，仍回滚）**：这次连带把 `WidgetLayout` 的三层读屏构造器
（`widgetUsageDescription` / `widgetLayoutDescription` / `widgetQuotaBarsDescription`）都改成收 `Resources`，
结果发现**真实依赖面是 5 个文件**：`AuditPresentation.dashboardQuerySummary`（要新加 `res` 参数）、
`WidgetCardRows`（Glance 里 `semantics {}` 非 composable，得先提局部量）、`TokenLedgerWidget`（同上）、
`InsightCalendar.dashboardRangeLabel`（纯函数，要加 `res`）、以及 `WidgetLayout` 里 `usage.range.label`
用的是 **`WidgetRange` 这个另外的枚举**——它也得一起改，否则改完 `RangeKey` 反而多一处编译错误。
**下一步的正确起点**：把 `RangeKey` 与 `WidgetRange` **当一个任务做**，并先把
`dashboardQuerySummary` / `dashboardRangeLabel` / 三个 widget 读屏构造器的 `res` 参数一次加好（纯函数先行），
再切枚举——这样枚举一改就只剩「传参」一种错误，而不是五种。

**2026-12-04 第三次尝试 → 定了真阻塞点（ADR-ARCH-301）**：按「先给纯函数加 `res`」的顺序一路改到
`dashboardRangeLabel` / `dashboardQuerySummary` / `WidgetLayout` 三个读屏构造器都收下 `Resources` 后，
剩余编译错误**全部只来自 4 个 JVM 测试类**——它们没有任何办法拿到 `Resources`
（`android.jar` 桩全 `throw Stub!`，离线 R 桩 id 全 0），而这些测试恰恰靠**断言整句**守行为。
**下一步不是继续改调用点，而是先解决「JVM 里怎么测资源化文案」**，首选方案见 ADR-ARCH-301（测试侧 `FakeResources`）。

**2026-12-04 第四次尝试（用 `TextLookup`）→ 又前进一大步，仍差最后一处**：这次把 `RangeKey` 的
`label` 换成 `labelRes` 后，靠 `TextLookup` 把 `dashboardRangeLabel` / `dashboardQuerySummary` 与 4 个
ambient 文件、`V2RangeSelector`、两个分享文件全部改完，编译只差**两处**：
`WidgetConfigureActivity`（已可一条 `stringResource` 解决）与 **`WidgetLayout.widgetUsageDescription`**——
它是 `WidgetRange` 的最后一个消费者，而 `WidgetRange` 还没切。
**下一步的正确起点（已试到边界，照这个顺序走一次就能过）**：
1. 先把 `WidgetRange` 换成 `labelRes`；
2. 同时把 `WidgetLayout` 的 `widgetUsageDescription` / `widgetQuotaCaption` / `widgetQuotaValue` /
   `widgetLayoutDescription` / `widgetQuotaBarsDescription` 一次改成收 `TextLookup`，
   再把 `TokenLedgerWidget` / `WidgetCardRows` / `WidgetModeCards` 的调用点传 `ResourceTextLookup(...)`；
3. 最后一并更新 4 个测试类（`AuditPresentationTest`、`InsightCalendarTest`、`WidgetLayoutTest`、
   `QuotaWindowConsistencyTest`）用 `TextLookupTest.kt` 里已经写好的 `rangeFixtures()` 模式补键；
4. 全部绿了再切 `RangeKey`。
**关键约束**：`WidgetRange` 与 `RangeKey` **必须同批**——分两批做时，先切哪个都会让另一个的
`.label` 变成编译错误，看起来像「又多了调用点」。

**结论**：这个枚举不能像 `WidgetThemeMode` 那样「改字段 + 补 `res`」一把过，得**按文件逐个来**：
先 `grep -n "\.label"` 把每个文件的**接收者表达式**抄下来（`state.query.range`、`summary.range`、
`range`、`selected.range`…），确认每个落点是否在 composable 内，再动手。本批已整体回滚，未留半成品。

**还剩 2 例未定性**：`ChartQuotaTrendFullLargeScreenshot`（320dp/font2）与
`LedgerDashboardInsightsDataBarsScreenshot`（320dp 大字）仍与旧图差一段**约 1px 的水平位移**
（右对齐文本左边缘移动，不是换行或文案变化）。已按新渲染重录，若晚间评审认为需要定性，
下一步是「单字符串 + 单预览」的最小复现（怀疑与窄宽度下的字距微调或 `%` 转义有关）。

### 原生壁纸渲染器还有 43 条，但它卡在「语言从哪来」

`src-tauri/src/wallpaper/` 的中文字面量（`mod.rs` 16、`panels.rs` 15、`lockscreen.rs` 9、`stats.rs` 3）
是画到壁纸图片上的文字。**翻译不是难点，管道才是**：界面语言只在前端的 `localStorage`
（`tokenledger.lang.v1`），`AppSettings` 里没有语言字段，Rust 侧不知道用户选了哪种语言。

**给渲染命令带 `lang` 参数走不通**（ADR-ARCH-228 当天更正）：壁纸有两条渲染路径，
`perform_wallpaper_update` 是定时刷新、前端不在场。只给预览命令带参数，会让「手动刷出来是英文、
定时重画变中文」。所以只剩 A（语言进 `AppSettings` 并合并两份真相，要 schema 迁移）或
B（原生壁纸保持固定中文，与导出模板同一档）——**这是产品决定，拍板前不动 Rust 侧**。

做之前先定一件事：43 条里 `星期一…星期日`、`%Y年%m月%d日`、`今天/昨天` 这类是**日期本地化**，
换语言应该走 `chrono` 的 locale 而不是自建词表——否则会造出第二套日期格式。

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

### (1) `src-tauri/src/commands/mod.rs` 单文件巨型模块（**文件级拆分已到安全上限，结案**）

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


**结案（2026-12-04，见 [`commands-split-plan.md`](commands-split-plan.md)）**：计划内 6 批 + 内联测试外迁后
`17,832 → 10,123 行`；剩余两块**经核对不该再搬文件**：
- `CloudSessionCoordinator`（世代 / 刷新单飞 / 退出 drain 三件事互相引用）——**Deletion Test 的结论是留着**，
  拆开会让复杂性扩散到每个调用方；
- 云端同步主体已用**抽象重构**（`SyncSession` 契约）把 380 行切到 276 行，剩下是编排；
  再往下切的就是控制流本身（两个提前返回分支），风险高于收益。
**并发不变量对照表**已落在 [`concurrency-invariants.md`](concurrency-invariants.md)。
### (1b) 云端同步：把「一次同步」显式化为契约（**第 1–3 步已落地**）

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

**已落地（2026-12-04 复核）**：`SyncSession` 已在 `commands/mod.rs`（`pub struct SyncSession`，
「构造它就意味着已拿到单飞守卫」），阶段函数统一接收 `&SyncSession`；
同步主体经四刀从 380 行降到 **276 行**，剩下的只是编排。
`project_dimension_guard_tests.rs` 里也留了对应注释（「同步管线已被拆成几个函数」）。
**再往下切的是控制流本身**（两个提前返回分支），风险高于收益——与 (1) 的结论一致，一并结案。


### (3) `src/devMockTauri.ts` 2,740 行（**决定不做，理由见下**）

**证据**：开发期 Tauri IPC mock，只在 `DEV` 且非 Tauri 环境加载，不进生产包。

**方案**：按 IPC 域拆成 `src/devMock/` 目录。

**风险**：低（不影响生产），但收益也低。

**结案结论（2026-12-04）：不做。** 三条理由：
1. **不进生产包**——只在 `DEV` 且非 Tauri 环境动态 import，用户与发布物都看不到；
2. **拆分是「搬状态」而不是「搬函数」**：`installDevMockTauri()` 直接读写十几个模块级可变状态
   （`mockSettings`/`mockHistory`/`mockCostProfile`/`mockUnsyncedRecords`…），
   拆出去要么导出一堆 `let` 并加 setter，要么包成一个 state 对象——**两种都比现状更绕**；
3. **它没有消费者压力**：这个文件只在人工走查时加载，2,740 行一次读完 vs 六个文件来回跳，
   对下一个人来说后者并不更清楚。
若将来 dev mock 需要被拆，触发条件应当是「**要给它写单测**」或「**要在生产构建里复用某个 fixture**」，
而不是行数。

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

## 待平台验收窗口（本机 Android 门禁：编译/单测/lint/打包/**截图回归都可跑**；真机与 Supabase 容器仍不可）

> **2026-12-05 复测：截图回归不是 0 失败了。** `node scripts/run-android-gradle.mjs :app:validateDebugScreenshotTest`
> 现在是 **344 项 / 10 失败**，全部集中在 `LedgerDashboardScreenshotTestKt` 的 `Share*`（分享海报与导出）：
> `SharePosterLight390`、`SharePosterFontScale200`、`ShareScorecardExport1080`、`ShareSignalExport1080`、
> `ShareAchievementPoster390`、`ShareScorecardLongHeroExport1080`、`ShareReceiptPoster390`、
> `ShareSignalPoster390`、`SharePosterPicker390`、`ShareJournalPoster390`。
>
> **已确认与近期改动无关**：在未改动的干净提交（`5ee24a90` 的前一个提交）上跑同一命令，
> 同样 344 项 / 10 失败（用 `git stash push -- <路径>` 临时收起改动后对照，再 `stash pop` 取回）。
> 所以这是**既有基线失败**，不是某一批熵治理引入的。
>
> **待办**：这 10 张参考图需要重新录制（`npm run android:screenshot`）或确认是渲染漂移。
> 在修好之前，**读这条的人不要把「截图回归红」当成自己改动的信号**——先看失败的是不是 `Share*`。

> **2026-12-03 更正**：早先这条写着「截图回归不可」。它在 macOS + Android SDK 的机器上**能跑**：
> `npm run android:screenshot` 实测 344 项 **0 失败**（ADR-ARCH-232 / 237），并按「预览里有非 Latin 字符就补
> `locale = "zh-rCN"`」的规则重录过 71 张参考图。仍然不可的只有：真机/模拟器上的 instrumented 交互用例
> （焦点归还、切页滚动复位、选择组无障碍状态）与需要 Docker 的 Supabase SQL 回归。

### (F) 样式有三种并存写法

**证据**（2026-12-01 实测）：自定义类名（`src/styles/` 27 个文件与 `index.css`）、Tailwind 原子类
（76 处 `className="… flex … gap- …"`）、以及 **71** 处内联 `style={{…}}`。
（原文写的是「100+ 处原子类、56 处内联」，内联那一项已随本段改动增长。）

**2026-12-06 复测（ADR-ARCH-512 同批）：数字已过时，判断需要更精确**

- 内联 `style={{…}}` 实测 **51 处**（原记 71，2026-12-01 之后有改动）；
- 原子类实测 **63 处**（原记 76）；自定义类名 `src/styles/` **27 个文件**（未变）。

**内联样式的实际用途比原判断更集中**：逐条看下来几乎全是**运行时动态计算值**——
`width: ${Math.max(0, measure(item) / max * 100)}%`、`width: `${segment.share}%``、
`color: toolColor`、`height: size * 0.62`、`transform: scale(...)`。
这些值来自数据或测量结果，**无法用 CSS 类表达**（CSS 类只能给固定值，
动态值要么用 CSS 变量、要么用内联）。

**所以原判断「三者职责不重叠」成立，但依据应该改成**：

| 写法 | 用途 | 为什么不能用别的写法 |
|---|---|---|
| 内联 `style` | 运行时动态计算值（占比宽度、工具配色、缩放比例） | CSS 类只能给固定值；动态值要改用 CSS 变量，那是另一套机制 |
| 原子类 | 布局壳（`flex` / `gap-` / `grid` / `items-center`） | 一次性的布局组合，写成自定义类会 proliferate 一堆单用途类名 |
| 自定义类名 | 产品样式（`src/styles/` 27 个文件） | 需要复用的视觉规则 |

**方案**：先定一条可执行的约定（例如「内联样式只允许出现在运行时动态计算值；
固定值一律用类」），再决定是否机器化。**暂不动**：这类约定改变的是全仓写法，
需要产品与设计一致同意，不适合由重构顺手决定。

**为什么值得记**：原判断「内联样式集中在 ECharts 容器尺寸与图片尺寸」是从少量样本归纳的，
逐条看才发现更准确的规律是「动态计算值」。**归纳的判断要在改写前逐条验证**——
数字会过时（71 → 51），理由也会被更准确的观察取代。
**2026-12-06 进一步精确化：固定值的内联样式只有 5 处**

上条说「内联样式几乎全是动态计算值」——「几乎」需要量化。逐条排除动态值
（`$`、测量结果、占比、配色变量、popover 位置）后，**固定值内联只剩 5 处**：

| 位置 | 内容 | 能不能用类 |
|---|---|---|
| `ProvidersPage.tsx:120` | `border: 0, padding: 0, margin: 0, minWidth: 0, display: 'contents'` | **不能**：fieldset 重置，`display: contents` 让它不参与布局，CSS 类做不了语义等价 |
| `ToolComposition.tsx:39` | `background: 'var(--wl-other)'` | 已在用 CSS 变量，不是硬编码色值 |
| `GatewayPage.tsx:47` | `width: 22, height: 22, fontSize: 9` | 能，但只有 1 处 |
| `ToolStrip.tsx:54` | `fontSize: '11px', color: var(--color-text-caption), marginTop: 2` | 能，但只有 1 处 |
| `QuotaExperimentalPlansCard.tsx:115` | `marginRight: 6` | 能，但只有 1 处 |

**所以 (F) 的结论进一步收紧**：真正「本该用类却内联」的只有 **3 处**，
且分散在三个文件里。**为 3 处改三个文件、或为它立判据，成本都高于收益**——
这与 ADR-ARCH-512 的判断同型（模式靠判断不靠判据）。

**(F) 现在的准确状态**：三种写法各有明确职责（动态计算值 / 一次性布局组合 / 可复用视觉规则），
固定值内联仅 3 处可改。要不要定一条可执行的约定（「固定值一律用类」）仍需产品与设计一致同意——
因为它改变的是全仓写法，不是 3 处的问题。
