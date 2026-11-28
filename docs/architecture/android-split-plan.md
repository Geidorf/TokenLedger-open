# 安卓剩余三个大文件的拆分方案（待执行）

> 状态：只读准备完成。基线：`Models.kt` 1,195 行 / `QuotaSnapshots.kt` 1,033 行 /
> `widget/TokenLedgerWidget.kt` 906 行。行号随上一批（ADR-ARCH-081）之后的状态，执行前需复核。
>
> 统一原则（ADR-ARCH-075/077/078/081）：**同包顶层声明之间不需要 import，按语义切文件是零调用点
> 改动的操作**；把东西搬进子包才需要付 import 与可见性的账。

## 0. 结论摘要

| 文件 | 推荐拆法 | 调用点改动 | 需同步改的测试 | 净风险 |
|---|---|---|---|---|
| `Models.kt` | 4 刀全在同包（契约 / 编码 / 日费用解析 / JSON 基元） | 0（前提：`object StatsJson` 留门面） | 0 | 中（6 个 `private` 需升 `internal`） |
| `QuotaSnapshots.kt` | 3 刀全在同包（契约 / 标签 / 展示裁决），`QuotaSnapshotJson` 不动 | 0 | 0 | 低 |
| `widget/TokenLedgerWidget.kt` | 4 刀全在同包 `widget`（模式卡 / 卡片行 / 图形 / 原语） | 0 | 2 条前端断言（仅当搬走 `faintArgb`/`providerAccentColor`） | 低 |

**不推荐**：把任何一块搬进子包（`mobile.stats` / `mobile.quota` / `widget.cards`）。
代价：`Models.kt` 符号约 121 行 import / 45 个文件；`QuotaSnapshots.kt` 约 131 行 / 40 个文件；
`widget` 侧会把 21 个 `private` 升成 `internal` 并暴露 `WidgetColors` 等类型。

## 1. `Models.kt`（1,195 → ≈420）

| 顺序 | 目标文件 | 搬什么 | 调用点 | 风险 |
|---|---|---|---|---|
| P1 | `StatsContracts.kt`（≈362） | 73–434 全部契约类型 + `ESTIMATED_TOOLS` + `safeTokenAdd` | 0 | 低。`StatsQueryEcho` 的默认值引用同包 `DashboardQueryContract`；`effectiveTokens` 系列引用同文件 `safeTokenAdd`，闭包完整 |
| P2 | `StatsJsonEncoding.kt`（≈200） | 11 个 `*ToJson`，`object StatsJson` 留 8 个**一行转发** | 0 | **中**：`objects`/`nullableDouble`/`putNullable`/`optLongOrNull` 等 6 个 `private` 顶层须升 `internal` |
| P3 | `DailyCostsJson.kt`（≈135） | `parseDailyCosts`（97 行，最长）+ 两个日期解析 + 三个正则 | 1（`parse()` 内的调用） | 中低。逻辑自洽（窗口/时区/覆盖校验），最适合「一句话说清职责」 |
| P4 | `StatsJsonValues.kt`（≈140） | 1122–1193 JSON 基元 + 21–71 私有读值器 | 0 | 低-中；与 P2 共享可见性提升，建议同一次提交 |

**不可拆**：`object StatsJson` 的门面性（`DashboardCache.kt:420–433` 有 5 处 `StatsJson::x` 方法
引用，把它写进了编译期——ADR-ARCH-079 的防线）；`parseSummary` + `parseCacheSavings` +
`requireCoreSummary` 三者共享严格口径（GLB-01）；`StatsData` 字段顺序与默认值（6 处按位置构造）。

## 2. `QuotaSnapshots.kt`（1,033 → ≈546）

| 顺序 | 目标文件 | 搬什么 | 调用点 | 风险 |
|---|---|---|---|---|
| P1 | `QuotaLabels.kt`（≈175） | 29–48 标签判定 + 200–352 本地化函数 | 0 | 极低（6 个 `private` 只在本块互调，零可见性变化） |
| P2 | `QuotaDisplayLogic.kt`（≈105） | 388–484 `QuotaDisplayValue` / `displayValue` / 两个 `effectiveStatus` / `nextFreshnessDeadline` | 0 | 低（全部已 internal/public） |
| P3 | `QuotaContracts.kt`（≈210） | 51–138 七个枚举 + 142–198 三个数据类 + 355–386 传输快照与异常 | 0 | 低-中：`QuotaTransportSnapshot` 的默认值调 `QuotaSnapshotJson.parseTimestamp`，与解析器双向引用——**必须同包** |

**不可拆**：`object QuotaSnapshotJson`（546 行，20 个 `private` 校验原语 + 4 个字段白名单是
`quota-provider-v1` 的防线）；`MAX_*` 限额常量；`QuotaWindowSnapshot` 的 17 个字段顺序（6 处按位置
构造）；`displayValue` + `effectiveStatus`（与桌面 `quotaOverview.ts` 逐例对齐的唯一展示裁决）。

## 3. `widget/TokenLedgerWidget.kt`（906 → ≈200）

| 顺序 | 目标文件 | 搬什么 | 调用点 | 风险 |
|---|---|---|---|---|
| P1 | `WidgetModeCards.kt`（≈330） | 五个模式卡（`MultiRingQuotaCard`/`SingleUsageCard`/`MultiBarQuotaCard`/`BarUsageComboCard`/`QuotaBarsCard`） | 0 | 极低（互不调用） |
| P2 | `WidgetCardRows.kt`（≈150） | 三个行组件 + `RoutingFooterLine` | 0 | 低 |
| P3 | `WidgetGraphics.kt`（≈100） | `QuotaRingGauge` + `createBarBitmap` + `createRingBitmap` | 0 | 低（`android.graphics` 粘合天然一组） |
| P4 | `WidgetPrimitives.kt`（≈95） | `WidgetHeaderRow`/`DeltaBadge`/`CenterMessage`/`StatusDot`/`WidgetText` | 0 | 低 |
| 保留 | 原文件（≈200） | Glance 入口 + `WidgetBody` + 文案与色板派生（`providerAccentColor`/`faintArgb` 等） | 0 | 见下 |

**保留文案与色板派生的理由**：`tests/frontend-contracts.test.mjs:6305` 与 `:7039` 按**文件名 + 原文**
锚定 `faintArgb` 与 `providerAccentColor`。留原处 = 零测试改动。若坚持搬走，应先把这两条断言改成
「扫 `widget/*.kt` 全集」（照 ADR-ARCH-077 的先例），但那是独立一步，不要与纯搬家混在一起。

**其他硬约束**：新文件里不得出现**任何色值字面量**（`frontend-contracts.test.mjs:6320–6335` 扫全部
`mobile/**/*.kt`，`widget/**` 不在豁免名单）；尺寸/间距字面量必须逐字搬运（`:6109` 的 2px 栅格规则会
扫新文件）；**不要把这些 composable 搬进 `ui/**`**（会触发「每个声明恰好一处」并把挂件文案纳入
看板扫描面）。

## 4. 执行顺序（一次一个提交，各自可独立回滚）

| # | 提交 | 搬动行数 | 调用点 | 风险 |
|---|---|---|---|---|
| 1 | `widget` → `WidgetPrimitives.kt` + `WidgetGraphics.kt` | ≈195 | 0 | 极低 |
| 2 | `widget` → `WidgetCardRows.kt` + `WidgetModeCards.kt` | ≈480 | 0 | 低 |
| 3 | `QuotaSnapshots.kt` → `QuotaLabels.kt` | ≈175 | 0 | 极低 |
| 4 | `QuotaSnapshots.kt` → `QuotaDisplayLogic.kt` | ≈105 | 0 | 低 |
| 5 | `QuotaSnapshots.kt` → `QuotaContracts.kt` | ≈210 | 0 | 低-中 |
| 6 | `Models.kt` → `StatsContracts.kt` | ≈365 | 0 | 低 |
| 7 | `Models.kt` → `StatsJsonValues.kt` + `StatsJsonEncoding.kt` | ≈340 | 0 | 中（可见性） |
| 8 | `Models.kt` → `DailyCostsJson.kt` | ≈135 | 1 | 中低 |

每批的最小闭环：`npm run android:check:offline` + `npm run test:frontend` + `npm run check:docs` +
`git diff --check`；`apps/android/**` 改动会触发 Android 门禁（`check-required-gates.mjs`）。

## 5. 文档闭环

拆完必须同步：`architecture-map.md` 的 Android 表格（`:141–147` 的 `Models.kt` / `QuotaSnapshots.kt` /
`widget/**` 行）、`history.md` 追加行、`backlog.md` 的结构债段落，并新增 ADR（同包切分、调用点 0 改动、
`StatsJson` 留门面、`QuotaSnapshotJson` 不拆）。
