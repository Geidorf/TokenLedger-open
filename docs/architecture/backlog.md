# 结构优化任务池

> 更新：2026-10 ｜ 只登记**与产品行为无关、但会持续抬高维护成本**的结构问题。
> 每项都写明证据、方案、风险与「为什么还没做」。做完即从本表删除，结论进 `decisions.md`。

优先级说明：**P1** = 已在制造真实耦合，下一批功能会踩到；**P2** = 明确重复或错位，
但当前没有新功能踩；**P3** = 规模问题，收益真实但需要专门窗口。

## 已完成（留档，避免重复论证）

| 问题 | 结论 | 记录 |
|---|---|---|
| 额度展示语义长在 `QuotaPanel.tsx` 里，导致两个组件互相 import | 抽到 `src/utils/quotaDisplay.ts` | ADR-ARCH-002 |
| 预算规则契约长在 `hooks/useBudget.ts` 里，纯函数模块反向依赖 hook | 抽到 `src/utils/contracts/budget.ts` | ADR-ARCH-002 |
| `DetailFilters` / `DayDrillCopy` / `UsageSub` 由组件与 hook 互相持有，构成环 | 收敛到 `src/types.ts` 与 `utils/usageNavigation.ts` | ADR-ARCH-003 |
| 生产页依赖 `src/prototypes/prototypeKit.tsx` | 迁到 `src/components/kit.tsx`，品牌图标进 `src/assets/brand/icons/` | ADR-ARCH-001 |
| 跨层反向依赖与依赖环没有机器防线 | `scripts/check-architecture.mjs` | ADR-ARCH-001 |

## P1 · 正在制造耦合

### (1) `useStats.ts` 里的纯投影没有独立归属

**证据**：`src/hooks/useStats.ts` 620 行，除 `useStats()` 外还导出 4 个纯函数：
`snapshotRangeKey`、`projectActiveTools`、`projectAllModels`、`projectTopModels`。
`src/components/usage/usageSummary.ts` 是纯派生模块，却要 `import { projectActiveTools }
from '../../hooks/useStats'` —— 一个纯函数拖上了整个 React hook 模块。

**方案**：把 4 个纯函数迁到 `src/utils/statsProjections.ts`；`useStats.ts` 只留 hook；
调用方（`DashboardTab.tsx`、`usageSummary.ts`、`useEntityDashboard.ts`、测试）改导入。
迁完后 `utils` 可以直接使用这些投影，不必反向依赖 hooks。

**风险**：低。纯函数，签名不变。

**为什么还没做**：上一批已聚焦「消除依赖环」，这一项不构成环，只构成依赖错位。

### (2) `BrandIcon` 有两份实现，各自 glob 一份 SVG

**证据**：
`src/components/kit.tsx` 的 `BrandIcon({ id, fallback, size })` 与
`src/components/brand/BrandIcon.tsx` 的 `BrandIcon` + `resolveBrandIconKey` 都做
「按名字画品牌图标」，各自 `import.meta.glob` 同一批 SVG（同一份资源进包两次的风险），
API 与回退行为也不同。前者被网关四页与设计页使用，后者被明细表、工具条、额度面板使用。

**方案**：以 `kit.tsx` 的 `BrandIconId` + `resolveBrandIconKey` 为唯一名字解析，
把「原始名 → 图标」的解析、`CUSTOM_BRAND_SVGS` 内联图标与唯一的 `glob` 收进
`src/components/brand/BrandIcon.tsx`，`kit.tsx` 改为从它转出同一个组件；或者反向收口到
`kit.tsx` 并删除另一份。二者只能留一个。

**风险**：中。图标回退行为有用户可见差异，需要逐页走查网关四页、明细表、工具条、
额度面板、挂件预览。

**为什么还没做**：需要视觉走查，不能只靠类型检查。

## P2 · 错位但暂无新增踩点

### (3) React hook 有两个家

**证据**：`src/utils/useTheme.ts`、`src/utils/useDashboardLayouts.ts`、
`src/utils/useDashboardDisplayPreferences.ts` 都是 React hook，却住在 `utils/`；
其余 19 个 hook 在 `src/hooks/`。

**方案**：三个文件迁到 `src/hooks/`，更新约 17 处导入；随后把「`utils/**` 不得 import
`react`」加进 `scripts/check-architecture.mjs`（现在加不了，因为这三个文件会立刻违规）。

**风险**：低-中（纯搬迁，但 `useTheme` 扇入 10）。

**为什么还没做**：会与本轮已改的文件大面积重叠，分批更安全。

### (4) 图表运行时有两个入口但只有一个消费者

**证据**：`src/components/EChart.tsx` 按 `prototype` 标志在
`echartsRuntime` 与 `echartsPrototypeRuntime` 之间切换；两个运行时各自注册图表。
包体预算已告警（aggregate 余量 0.45%）。

**方案**：确认设计页是否真的需要独立运行时；若不需要，删掉
`echartsPrototypeRuntime`，统一到一个运行时并重新测包体。

**风险**：中（设计页若依赖更大图表集合，删掉会渲染失败）。

**为什么还没做**：需要先确认设计验证页的实际使用范围。

## P3 · 规模问题

### (5) `src-tauri/src/commands/mod.rs` 单文件巨型模块

**证据**：17,761 行；49 个 `#[tauri::command]`；29 个内联 `#[cfg(test)] mod`。
同目录已经有按域拆出的模块（`anomaly_rows.rs`、`magpie_import.rs`、`price_feed.rs`……），
说明拆分模式是既定的，只是主体没跟上。

**方案**：按域继续外移为 `commands/<domain>.rs`（额度、扫描、统计、明细、设置、云同步、
备份），`mod.rs` 只保留 `pub use` 与 `invoke_handler` 注册表；内联测试随模块一起迁出。

**风险**：中-高。改动面大，必须 `cargo test` 全绿；命令名与签名不得变化（IPC 契约）。

**为什么还没做**：需要 Rust 工具链窗口（本机需显式 `cargo +1.96.0`），且与前端批次并行
更容易出事故。

### (6) `src/index.css` 是 10,948 行单体，同时存在 25 个 `src/styles/*.css`

**证据**：`src/styles/` 已有按域拆分的 CSS（`quotaHighlights.css`、`widget.css`、
`settings-pages.css` 等），但主体样式仍全在 `index.css`；`tests/frontend-contracts.test.mjs`
里有大量针对 `index.css` 的源码正则守卫。

**方案**：按域把块迁进 `src/styles/`，每迁一块同步把对应正则守卫的读取目标改到新文件
（与 ADR-ARCH-002 里 `readQuotaPanelWithDisplay` 的做法一致）。

**风险**：中-高。CSS 层叠顺序变化会造成视觉回归，需要 1200×800 / 1280×860 走查。

**为什么还没做**：需要专门的视觉验证窗口。

### (7) `src/devMockTauri.ts` 2,716 行

**证据**：开发期 Tauri IPC mock，只在 `DEV` 且非 Tauri 环境加载，不进生产包。

**方案**：按 IPC 域拆成 `src/devMock/` 目录。

**风险**：低（不影响生产），但收益也低。

**为什么还没做**：不影响用户与生产构建，排在最后。
