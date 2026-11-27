# 结构决策记录（ADR-ARCH）

只追加。每条记录「当时的真实约束 → 做了什么 → 放弃的替代方案 → 代价」。
产品与平台决策在 `docs/PROJECT.md` §7 的 `ADR-NNN`，编号互不占用。

---

## ADR-ARCH-001 结构约束必须机器化，而不是写进文档

**背景**：2026-10 的降熵复盘找到三类退化，它们一条测试都不会红：
`utils/periodReport.ts` 为了拿预算规则类型反向 import `hooks/useBudget.ts`；
`QuotaPanel.tsx` 与 `settings/QuotaSection.tsx` 互相 import 常量；
`features/gateway/*` 依赖 `prototypes/prototypeKit.tsx`（原型目录成了生产设计系统的所有者）。
每次人工修掉，同类退化都会在别的文件重新长出来。

**决定**：新增 `scripts/check-architecture.mjs`，把「依赖方向」「原型目录」「开发 mock」
「依赖环」四类判据做成门禁，接进 `npm run check`、`npm run check:gates` 与 CI 主路径。
判据只覆盖**当下真实成立**的约定：不预先规定尚未实现的层级（例如没有强制
`components` 不得依赖 `features`，因为设置页与挂件确实会引用网关卡片）。

**放弃的替代方案**
- 只用 ESLint `no-restricted-imports`：无法表达「任意依赖环」，也无法表达原型目录的
  双向约束（`prototypes` 可以依赖 `components`，反之不行）。
- 只在评审里看：这正是此前失败的机制。
- 引入 `dependency-cruiser` 等新依赖：判据很简单，自带 200 行实现比多一个构建依赖更好维护，
  且测试可以直接钉住每条判据（`scripts/check-architecture.test.mjs`）。

**代价**：新增了一条门禁，改动 `src/**` 的 PR 多跑一次（本机 <1s，CI 同量级）。
豁免表刻意设计成「失效即失败」，因此修完问题必须回来删豁免，否则门禁红。

---

## ADR-ARCH-002 展示语义归 utils，组件只负责画

**背景**：`QuotaPanel.tsx` 同时拥有「渲染」和「额度展示语义」（窗口标签、币种金额、
重置时间、分组、速度预测）。设置页与周期总结要显示同一个窗口标签，只能反向 import
组件，两个组件因此互相 import。

**决定**：把纯展示语义抽到 `src/utils/quotaDisplay.ts`，`FALLBACK_CLI_NAME` 也归位到
这里。组件保留渲染与本地交互状态。

**放弃的替代方案**：把 `QuotaPanel` 拆成目录 + 多个文件。目录搬家不改变依赖方向，
设置页仍然会 `import '../../components/QuotaPanel'`；移动纯函数才消除环。

**判断依据（Deletion Test）**：删掉 `quotaDisplay` 这一层，`quotaWindowDisplayLabel`
这类 40 行的分支会扩散到设置页、周期总结、挂件预览三处 —— 抽象封装的是真实复杂度。

**代价**：`tests/frontend-contracts.test.mjs` 里断言「额度卡片只有一个校验路径」的
源码守卫改成跨两个文件读取（`readQuotaPanelWithDisplay`），否则拆分会被误判为实现消失。

---

## ADR-ARCH-003 共享数据契约归 `src/types.ts`，不归使用它的组件

**背景**：`DetailFilters` 定义在 `LogsTable.tsx` 里，于是 `useUsageDetails`、
`useDayDrill`、`useEntityDashboard`、`App.tsx` 都要 import 一个组件文件；
`DayDrillCopy` 定义在 `useDayDrill.ts` 里，`LogsTable.tsx` 反过来 import hook 文件，
构成组件 ↔ hook 的环。`UsageSub` 同理，还和 `utils/usageNavigation.ts` 各写了一份
子页 ↔ Tab 映射。

**决定**：`DetailFilters`、`EMPTY_DETAIL_FILTERS`、`DayDrillCopy` 归 `src/types.ts`；
用量子页身份、正反查映射与标签全部由 `src/utils/usageNavigation.ts` 一张表派生。

**放弃的替代方案**：新建 `src/contracts/` 目录。`src/types.ts` 已经是 StatsData 与
`Tab` 等应用级契约的既有归属，再开一个平级目录会得到两个「契约家」。

**代价**：`types.ts` 继续变大。可接受：它是契约文件，读的人按名字查，不按顺序读；
一旦超过两个维护成本，再按域拆成 `src/types/*.ts`（目录已存在且已被门禁当作契约层）。

---

## ADR-ARCH-004 纯逻辑与 React 状态分离：`utils` 不许出现 React

**背景**：`src/hooks/useStats.ts` 除 hook 外还导出 4 个纯投影；`src/utils/` 里住着
4 个 React hook（`useTheme`、`useDashboardLayouts`、`useDashboardDisplayPreferences`、
`projectNamePrivacy.ts` 里藏着的 `useHideProjectNames`）。后果是依赖方向混乱：
纯派生模块 `components/usage/usageSummary.ts` 要 import 一个 hook 文件才能拿到
`projectActiveTools`；`utils/chartTheme.ts` 要从 `hooks/useTheme` 取一个纯类型。
同一个 `ThemeMode` 在顶栏还另写了一份。

**决定**
- 4 个纯投影迁到 `src/utils/statsProjections.ts`，`useStats.ts` 只留 hook。
- 4 个 hook 迁到 `src/hooks/`；`projectNamePrivacy.ts` 只留存储键与读写函数。
- `ThemeMode` / `EffectiveTheme` 收进 `src/types.ts`，顶栏不再自带一份。
- 门禁新增 `react-in-utils` 判据：`src/utils/**` 直接依赖 `react` 即失败。

**为什么先做迁移再加判据**：反过来会立刻得到 4 条违规，只能用豁免表盖住，
而豁免表存在的意义是记录历史遗留，不是记录「我知道但不改」。

**放弃的替代方案**：允许 `utils` 依赖 React，只靠命名约定区分。约定没有执行者，
这正是此前 4 个 hook 陆续搬进 `utils` 的路径。

**代价**：`tests/frontend-contracts.test.mjs` 里 3 处按路径读 `src/utils/useTheme.ts`
与读 `useStats.ts` 里 `projectTopModels` 的源码守卫要改读取目标（语义不变）。

---

## ADR-ARCH-005 品牌图标只保留一份登记表

**背景**：品牌图标有两份并行实现，各自 `import.meta.glob` 同一批 SVG，并各自维护
「原始名 → 图标键」的映射：`components/kit.tsx`（网关页/设计页的 `mw-brand` 外观）与
`components/brand/BrandIcon.tsx`（明细表/工具条/额度面板的 `tl-brand-badge` 外观）。
两份的 glob 相对键不同。本轮把图标目录从 `src/prototypes/brand-icons/` 搬到
`src/assets/brand/icons/` 时，只有其中一份的查询键跟着改了，另一份静默退化成首字母标签：
TypeScript 查不出字符串键，当时也没有任何测试覆盖图标。

**决定**
- 新增 `src/components/brand/brandIcons.ts`：唯一的 SVG 资源表、`BrandIconId` 联合类型、
  内联矢量来源与 `resolveBrandIconKey`。资源按**文件名**建索引，不再按相对路径字符串匹配，
  目录再搬也不会把查询键搬错。
- 两个渲染组件保留各自的外观（`mw-brand` / `tl-brand-badge`），只共享数据层：
  视图外观是产品决策，不该为了去重而统一视觉。
- 新增 `brandIcons.test.ts`：声明的每个键都必须解析出真实 SVG，资产目录里不允许出现
  未声明的图标，解析出的键必须可渲染。

**放弃的替代方案**：把两个组件合成一个。两者 DOM、类名、回退字号都不同，合并会改变
至少一块界面的视觉，需要截图回归；而重复的根源是资源表与名字解析，不是 DOM。

**代价**：`import.meta.glob` 必须写成完整形式，并保留一层 try/catch 供 esbuild 契约测试
（那里没有 Vite 的 glob 变换）。这条限制写在函数注释里，避免下次有人「优化」成动态调用。

---

## ADR-ARCH-006 通用小工具归一：同类拼法的第二份实现是缺陷

**背景**：用「规范化函数体后比对」扫过 `src/**` 后，找到 6 组完全相同的函数体，
以及若干处内联的同类拼法：

| 语义 | 重复处数 |
|---|---|
| `isRecord`（非 null 对象且非数组） | 5 |
| 主机本地日历日 `YYYY-MM-DD` | 9 |
| 「把 catch 到的 unknown 变成一句话」 | 8 |
| 耗时格式化 | 3（精度不同） |

另外两个 hook（概览布局、概览显示偏好）各自实现了一整套
「模块级快照 + 订阅者集合 + storage 监听」，约 40 行样板。

**决定**
- `isRecord` → `src/utils/typeGuards.ts`（原 `contracts/internal.ts` 删除）。
- 本地日历日 → `src/utils/localDate.ts` 的 `localDateKey`。时区相关的
  `selectedZoneDay(timeZone, now)` 保持独立：它是「选定时区的今天」，与「主机日历日」
  是两个概念，混用会让日桶错位。
- 错误文本 → `src/utils/errorText.ts` 的 `errorText(cause, fallback)` 与
  `errorMessage(cause)`。两条语义必须分开：前者不允许把 `[object Object]` 显示给用户。
- 耗时 → `src/utils/format.ts` 的 `formatLatency`（明细/会话，一位小数）与
  `formatLatencyDetailed`（网关请求日志，亚秒两位小数）。**没有**统一精度：那是产品决策，
  记在 backlog，不由重构顺手改。
- 本机存储快照 → `src/utils/localStore.ts` 的 `createLocalStore`，两个 hook 与后续偏好
  存储都走它。

**放弃的替代方案**：只收「完全字节相同」的 6 组。内联拼法（`${y}-${pad(m)}-${pad(d)}`）
不是函数，但风险更高——它没有名字，评审时看不出这是同一件事。

**代价**：新增 5 个很小的模块。判据是调用方数量：分别在 5、9、8、3、3 处，
每个都超过「值得一个名字」的门槛；只有 2 处的 `finiteNumber` 刻意没有归一。
