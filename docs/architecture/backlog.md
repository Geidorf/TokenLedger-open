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

## P3 · 规模问题

### (1) `src-tauri/src/commands/mod.rs 单文件巨型模块

**证据**：17,761 行；49 个 `#[tauri::command]`；29 个内联 `#[cfg(test)] mod`。
同目录已经有按域拆出的模块（`anomaly_rows.rs`、`magpie_import.rs`、`price_feed.rs`……），
说明拆分模式是既定的，只是主体没跟上。

**方案**：按域继续外移为 `commands/<domain>.rs`（额度、扫描、统计、明细、设置、云同步、
备份），`mod.rs` 只保留 `pub use` 与 `invoke_handler` 注册表；内联测试随模块一起迁出。

**风险**：中-高。改动面大，必须 `cargo test` 全绿；命令名与签名不得变化（IPC 契约）。

**为什么还没做**：需要 Rust 工具链窗口（本机需显式 `cargo +1.96.0`），且与前端批次并行
更容易出事故。

### (2) `src/index.css` 是 10,948 行单体，同时存在 25 个 `src/styles/*.css`

**证据**：`src/styles/` 已有按域拆分的 CSS（`quotaHighlights.css`、`widget.css`、
`settings-pages.css` 等），但主体样式仍全在 `index.css`；`tests/frontend-contracts.test.mjs`
里有大量针对 `index.css` 的源码正则守卫。

**方案**：按域把块迁进 `src/styles/`，`index.css` 变成有序的 `@import` 入口
（它现在已经是这个写法：先框架、再 tokens、再产品样式）。

**已知障碍（2026-10 实测）**：把守卫改成「读 index.css + src/styles/*.css 的合并文本」会
立刻打红 12 条断言。它们不是内容断言，而是**层叠顺序断言**，例如
`global focus-visible and reduced-motion safeguards remain present`：

```js
assert.ok(styles.lastIndexOf('@media (prefers-reduced-motion: reduce)') > styles.lastIndexOf('@media (forced-colors: active)'));
```

也就是说，这些守卫把「减弱动效块排在强制色块之后」当作不变量，而它们只在
`index.css` **单个文件内**成立。合并读取会让来自其它文件的同名块改变 `lastIndexOf`。

**因此拆分前必须先做一件事**：定义「应用样式表的规范顺序」并让它成为唯一事实
（例如一个 `styles/index.css` 入口，按显式顺序 `@import`，守卫按该顺序拼接）。
否则任何拆分都会与守卫互相矛盾，而改守卫的期望值等于把不变量悄悄改掉。

**风险**：中-高。CSS 层叠顺序变化会造成视觉回归；本机 `npx playwright test` 可用
（Chromium/WebKit 已安装），但 `e2e/dashboard-layout.spec.ts` 的拖拽用例在 Windows 上
本来就有一条失败，只能做「失败集合不变」的对照，不能当严格门槛。

**为什么还没做**：需要一个专门窗口，先立顺序事实，再逐块迁移并逐块跑 Playwright。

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

### (A) `LedgerUiLogic.kt` 是 92 个顶层函数的杂货筐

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

### (B) 样式有三种并存写法

**证据**：自定义类名（`src/styles/*.css` 与 `index.css`）、Tailwind 原子类
（组件里 100+ 处 `className="… flex … gap- …"`）、以及 56 处内联 `style={{…}}`。

**判断**：这不是「多套技术方案并存」的缺陷——内联样式集中在 ECharts 容器尺寸与图片尺寸，
原子类集中在布局壳，其余是产品样式；三者职责其实不重叠。但它没有写成规则，
下一个人可以选择任意一种。

**方案**：先定一条可执行的约定（例如「内联样式只允许出现在 canvas/图片尺寸与动态计算值」），
再决定是否机器化。**暂不动**：这类约定改变的是全仓写法，需要产品与设计一致同意，
不适合由重构顺手决定。
