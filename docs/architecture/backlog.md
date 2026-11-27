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

**方案**：按域把块迁进 `src/styles/`，每迁一块同步把对应正则守卫的读取目标改到新文件
（与 ADR-ARCH-002 里 `readQuotaPanelWithDisplay` 的做法一致）。

**风险**：中-高。CSS 层叠顺序变化会造成视觉回归，需要 1200×800 / 1280×860 走查。

**为什么还没做**：需要专门的视觉验证窗口。

### (3) `src/devMockTauri.ts` 2,716 行

**证据**：开发期 Tauri IPC mock，只在 `DEV` 且非 Tauri 环境加载，不进生产包。

**方案**：按 IPC 域拆成 `src/devMock/` 目录。

**风险**：低（不影响生产），但收益也低。

**为什么还没做**：不影响用户与生产构建，排在最后。
