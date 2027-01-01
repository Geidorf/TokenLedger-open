# 架构地图与所有权

> 版本：v1（2026-10）｜维护：任何结构改动都要同步本文件
> 判据实现：`scripts/check-architecture.mjs`（`npm run check:architecture`）

## 1. 一眼看懂

```text
┌─────────────────────────────────────────────────────────────────┐
│ 桌面壳（Tauri 2）+ React 前端（src/）                             │
│   shell ──> UI(components/features) ──> hooks ──> utils ──> 契约  │
│                                     infra（图表运行时）任意层可依赖 │
└───────────────────────────┬─────────────────────────────────────┘
                            │ IPC（#[tauri::command]）
┌───────────────────────────▼─────────────────────────────────────┐
│ Rust 后端（src-tauri/src/）                                       │
│   lib（装配）──> commands ──> 领域模块 ──> 共享机制 ──> 基础设施  │
│   单向，顶层模块之间不许成环（机器判据，ADR-ARCH-563）            │
└───────────────────────────┬─────────────────────────────────────┘
                            │ 可选同步（RLS + RPC）
┌───────────────────────────▼─────────────────────────────────────┐
│ Supabase（supabase/migrations/ 是唯一权威）                       │
└───────────────────────────┬─────────────────────────────────────┘
                            │ 只读
┌───────────────────────────▼─────────────────────────────────────┐
│ Android（apps/android/，Compose + Material 3，只读云端看板）       │
└─────────────────────────────────────────────────────────────────┘
```

## 2. 前端分层与依赖方向

依赖只能自上而下。同层之间（`components` 与 `features`）视为一个宽带，允许互相引用。

| 层 | 位置 | 职责 | 不得依赖 |
|---|---|---|---|
| shell | `src/App.tsx`、`src/main.tsx` | 应用装配、标签页与全局状态编排、bootstrap | 无（只做装配） |
| ui | `src/components/`、`src/features/` | 渲染、交互、页面级编排 | shell、dev-mock |
| hooks | `src/hooks/` | React 状态、副作用、IPC 调用与竞态处理 | ui、shell、dev-mock |
| utils | `src/utils/` | 纯函数、派生指标、契约解析、展示语义。**不得 import `react`** | ui、hooks、shell、dev-mock |
| contract | `src/types.ts`、`src/types/` | 跨端数据契约（StatsData、额度、设置等） | ui、hooks、shell、utils |
| i18n | `src/i18n/` | 文案表与语言状态 | 除自身外全部 |
| infra | `src/echartsRuntime.ts` 等根级叶子模块 | 图表运行时注册 | ui、hooks、shell |
| dev-mock | `src/devMock*.ts` | 浏览器里模拟 Tauri IPC，只在 `DEV` 且非 Tauri 时加载 | 被任何非 mock 模块引用 |

**判据（机器执行）**

1. 上表的「不得依赖」出现一条就失败（含「`src/utils/**` 不得直接依赖 `react`」）。
2. `src/devMock*` 只能被 `src/main.tsx` 与同类 mock 引用。
3. 任意两个模块不得构成依赖环。
4. 豁免必须登记在脚本的 `KNOWN_EXEMPTIONS`，且问题消失后门禁主动失败（豁免表不许腐烂）。

## 3. 前端模块所有权

| 业务概念 | 唯一权威实现 | 说明 |
|---|---|---|
| 有效 Token、缓存复用率等 `Summary` 派生口径 | `src/types.ts` | `effectiveTokens` / `summaryEffectiveTokens` / `summaryCacheReuse` |
| 看板 JSON 契约解析与规范化 | `src/utils/contracts/statsQuery.ts` | 与 `docs/contracts/dashboard-stats-v2.md` 一一对应 |
| 云端身份、故障分类、v2 能力探测 | `src/utils/contracts/cloud.ts` | |
| 额度 Provider 信封与窗口校验 | `src/utils/contracts/quota.ts` | 契约 `quota-provider-v1` |
| 预算规则与状态 | `src/utils/contracts/budget.ts` | 纯契约；React 状态在 `src/hooks/useBudget.ts` |
| 预算读数文案（范围名、规则标题、已用/上限、手机同步说明）、哪些预算接近或超出 | `src/utils/budgetDisplay.ts` | 设置页、概览预算卡与超支提示、周期总结共用同一句话 |
| 手填的数字怎么读（点、逗号、空格、全角） | `src/utils/parseNumberInput.ts` | 金额与数量输入都走它；两种读法都通时标出歧义，由界面在保存前写明读成多少 |
| 额度窗口的标签、金额、重置时间、用完与被卡住的说法、分组、速度预测 | `src/utils/quotaDisplay.ts` | 组件只负责画；原因码转文字也只在这里 |
| 内置额度来源的名称、顺序、设置键、可用动作 | `src/utils/quotaProviders.ts` | 与 Rust `quota/local_providers.rs` 对应，漏一项编译不过 |
| 额度**设置页**的视图模型（来源五态、探测结果、余额/实验套餐卡片） | `src/utils/quotaSourceView.ts` | 状态映射与文案口径在这里，`QuotaSection.tsx` 只渲染 |
| 用量子页身份与 Tab 映射 | `src/utils/usageNavigation.ts` | 正向映射、反查、标签同源派生 |
| 明细筛选契约 | `src/types.ts`（`DetailFilters`、`EMPTY_DETAIL_FILTERS`） | |
| 统计查询的纯投影（工具/模型排序、快照键） | `src/utils/statsProjections.ts` | hook 与组件共用同一份 |
| 读一份统计（请求形状、响应校验、回显核对） | `src/utils/readStats.ts` | 五个调用方共用，各自只说明「回显对不上怎么办」 |
| 设置的读取与保存 | `src/hooks/useSettingsEdits.ts` | 只记、只交改过的字段，后端叠到磁盘上的最新设置（`settings.rs` 的 `save_general_settings`）；`useSettings` 负责保存之后的提示与连带刷新 |
| 启动读取、换云端账号、退出登录的先后 | `src/hooks/useCloudLifecycle.ts` | 怎么清由各 hook 自己决定，这里只排次序 |
| 忙碌、防重复点击与报错 | 单张卡片用 `src/hooks/useBusyAction.ts`；设置页「确认 → 整窗忙碌 → 执行 → 提示」用 `src/hooks/useBusyTask.ts` | 两者的区别是忙碌态归谁：卡片自己，还是整窗共享的 `BusyState` |
| 导出用量 CSV | `src/hooks/usageCsvExport.ts` → `export_usage_csv` | 列与行在 `usage/ledger_export.rs`，存哪里、叫什么在 `export_files.rs`，云端翻页在 `cloud_stats/export.rs`；命令行共用同一份列 |
| 可见时才轮询 | `src/hooks/useVisiblePoll.ts` | 固定间隔用 `useVisiblePoll`；要按上次读取时间去重或跨日强制重读，用同文件的 `useVisibleReconcile` |
| 换范围时留住旧画面 | `src/hooks/useHeldFrame.ts` | 看板、会话页、报告与专属看板共用；换账号、换设备或读取失败就不留。留着的旧内容加 `.tl-held`（等久了才变淡） |
| 第一次等来的内容怎么出现 | `src/hooks/useAwaited.ts` + `.tl-arrive`；「正在读取」用 `.tl-late` | 打开时就有的不再单独动一次；没读到之前不写 0、「没有」、「已关闭」 |
| 按需加载的页面与弹窗 | `src/components/lazy.tsx` | 用法同 React 的 `lazy`；120ms 内取到的直接显示，不先画骨架 |
| 会话页的图表配置与「近 N 天」快选 | `src/utils/behaviorCharts.ts`、`src/utils/behaviorQuickRange.ts` | 组件只取数、记图例选择与下钻 |
| 时间范围怎么称呼 | `src/utils/rangeDisplay.ts` | 完整名用 `rangeDisplayName`，控件上的短名用 `rangeControlLabel` |
| 趋势面板的展示语义（口径标签、桶文案、预测叠加层与「为什么没预测」） | `src/utils/trendPresentation.ts` | 组件只负责画；`reportExport` 的判据同层 |
| 同期变化文案（新增/持平/百分比/基线缺失） | `src/utils/metricChange.ts` | KPI 卡、趋势卡与挂件纯模型共用 |
| 年热力图的窗口与覆盖率判据 | `src/utils/heatmapWindow.ts` | 画哪一年、哪天算「今天」、覆盖率怎么说；组件只负责画 |
| 缓存展示（拆分判定、明细指标、净节省格式化） | `src/utils/cacheDisplay.ts` | 单一模块，不再拆出单函数文件 |
| 图表主题与配色 | `src/utils/chartTheme.ts` + `src/styles/tokens.css` 语义令牌 | 悬浮提示一律用 `getChartTooltip`，内容排版在 `src/styles/chartTooltip.css`，不写 `style="…"` |
| 全局样式表的层叠顺序 | `src/styles/app.css`（唯一入口，`main.tsx` 只引它） | 组件私有 CSS 仍随组件 import，不参与全局层叠竞争 |
| 概览的排布与主图 | `src/components/overview/`（`OverviewStage`、`stageModel`、`stageChart`、`MoreAnalysis`，样式 `overview.css`） | 顺序固定，没有布局存储；主图是手写 SVG，不经图表库 |
| 页面、设置分区与动作的搜索目录 | `src/components/appCommands.ts` | 「搜索或跳转」只读这一份；新页面、新动作加在这里 |
| 特性样式（含断点规则） | 由渲染它的组件 import 对应 `src/styles/<feature>.css` | 例：`modelCostDistribution.css`、`shareCardModal.css`、`quotaHighlights.css`；断点内同类规则要跟着一起搬 |
| 跨特性无障碍不变量（44px 触控下限） | `src/index.css` 的选择器组 | 特性类名出现在这里是对的，别按类拆散 |
| 主题身份与状态机 | `ThemeMode` / `EffectiveTheme` 在 `src/types.ts`，状态机在 `src/hooks/useTheme.ts` | 挂件窗口（`data-widget-window`）只认自己的主题设置：`rememberedWidgetTheme` / `rememberWidgetTheme`（`src/utils/widgetConfig.ts`）记住上次的，`index.html` 开屏脚本读同一个键 |
| 文案 | `src/i18n/zh.ts`（键的权威）、`src/i18n/en.ts` | 新增键先加中文 |
| 通用类型守卫（`isRecord`） | `src/utils/typeGuards.ts` | |
| 严格 RFC 3339 解析 | `src/utils/rfc3339.ts` | 契约校验、重置时间与速度推断共用同一份强度 |
| 单文件报告的文档头（doctype/charset/CSP/color-scheme） | `src/utils/reportHtml.ts` | 周期总结与消耗简报共用；CSP 不得有第二份；应用内打印的样式由这里的 `adoptReportStyles` 装上 |
| 弹层定位（夹视口、上下翻转） | `src/components/anchoredPopover.ts::placeAnchoredPopover` | 对齐方式是参数；帮助气泡与顶栏弹层共用 |
| 对话框内「可聚焦元素」的定义与 Tab 环绕 | `src/utils/focusTrap.ts`（`FOCUSABLE_SELECTOR`、`focusablesWithin`、`trapTabKey`） | 纯 DOM，组件与 hook 共用；`anchoredPopover` 只是再导出 |
| 模态框焦点生命周期（初始聚焦 / Escape / Tab 环绕 / 关闭后还焦点） | `src/hooks/useModalDialogFocus.ts` | 八个对话框共用，差异只经参数表达（ADR-ARCH-574）；确认框的外壳另用 `src/components/ModalDialogShell.tsx`。模型接入的 `useModalFocus`（背景不可操作、弹层叠放）与原生 `<dialog>` 是另外的策略 |
| 云端基线可信性判定 | `src/utils/comparisonBaseline.ts` | 单独成文件是为了让导出路径够不到预测模块（导入图不变量） |
| 契约层的对外导入面 | `src/utils/frontendContracts.ts`（barrel） | 有契约理由的转发层，见 ADR-ARCH-014 |
| 动效时长与曲线 | `src/styles/tokens.css`（`--motion-*`、`--ease-*`） | 一种状态变化一个时长一条曲线；别处写字面时长会被契约测试拦下。「减少动态效果」由 `src/index.css` 末尾一处统一压到 1ms，组件不各写一份 |
| 画布与脚本里的动效、是否减少动态效果 | `src/utils/motion.ts` | 画布读不到 CSS 令牌，时长在这里定；脚本动画用 `motionTiming()` 从令牌取时长与曲线；数值补间与 `prefersReducedMotion()` 也在这里 |
| 展开与收起 | `src/components/Disclosure.tsx`（区块 `Disclosure`、提示行 `DisclosureNote`、会增删的一列 `DisclosureList`、原生折叠 `DisclosureDetails`、表格详情行 `DisclosureRow`、箭头 `DisclosureChevron`） | 高度怎么走在 `src/hooks/useDisclosure.ts`，表格行怎么滑在 `src/utils/rowDrawers.ts`；调用方不自己写展开动画。父级要用弹性纵列排间距，网格的行距收不掉 |
| 同一批东西换了排列 | `src/hooks/useMovedItems.ts` | 排序、改宽、显隐、操作行多一个按钮（`SettingsActionRow` 自带）；会换行的小块写 `follow`，里面有图表的块写 `follow: 'after'`（图表每改一次尺寸就要整张重画） |
| 一列里的上移、下移 | `src/components/MoveButtons.tsx` | 调整显示与路由成员共用；挪到头时键盘焦点交给另一个箭头 |
| 图表画布 | `src/components/EChart.tsx` | 什么时候画、怎么换图、跟着框改大小都在这里；调用方只给 `option` |
| 数据条 | `src/components/Meter.tsx` | 一个读数一条横条；填充怎么走在 `src/utils/motion.ts::meterFillTransform` |
| 开关 | `src/components/Switch.tsx` | 设置、模型接入、报告与战报共用；保存中停在新位置 |
| 按下、悬停、锁住时的样子 | `src/index.css` 的基础规则 + `src/styles/motion.css`（`--tl-control-motion`、`--press-scale`、整行 `.tl-row`） | 组件不自己写 `:active` 与过渡；弹窗、抽屉的关闭按钮用 `.modal-close` |
| 控件因保存被锁住后把键盘焦点还回去 | `src/utils/keepFocusThroughLocks.ts` | 整个应用装一次（`main.tsx`） |
| 页内跳到某处 | `src/utils/scrollToElement.ts` | 近的滑、远的直接到；嵌套滚动层各算各的距离 |
| 列表换成更短的一批时留住滚动位置 | `src/hooks/useHeldScroll.ts` | 筛选、换时间段把整页变矮时用（请求、会话、网关请求日志）；行当场换，页尾再收上来。概览的卡片自己会滑，不叠用 |
| 列表行里的「删除 → 确认」 | `src/components/settings/SettingsPrimitives.tsx::DeletableRowActions` | 预算与推送端点共用；两步在同一处换，行宽不变 |
| 设置里一行按钮和它的结果 | `src/components/settings/SettingsPrimitives.tsx::SettingsActionRow` | 出错传 `error`、说明传 `note`，由它写在按钮下面并在需要时滚到看得见；卡片不自己摆结果 |
| 设置里一列东西空着时的那一行 | `src/components/settings/SettingsPrimitives.tsx::SettingsEmptyRow` | 预算、推送端点、公司额度共用；读到之前先占好位置，读完是空的下面不动 |
| 按钮里的图标与文字怎么换 | `src/components/ActionLabel.tsx`（`ActionLabel`、`IconSwap`、`SpinIcon`） | 忙、完成的说法盖在原位，按钮宽度不变；转圈停在整圈 |
| 安卓动效时长、曲线与状态变化的写法 | `LedgerTheme.kt`（`LedgerMotion`、`LedgerEasing`、`ledgerTween`、`ledgerMotionEnabled`）、`ui/foundation/`（`V2Motion.kt`、`V2PageMotion.kt`、`V2RankedRows.kt`、`V2HeldContent.kt`） | 页面不直接写 `tween` 和字面时长；展开收起、换内容、换页、列表换位、返回手势各只有一处实现，契约测试守着。墨水屏与系统「移除动画」在 `ledgerMotionEnabled` 一处判断。用法见 `docs/design/android-visual-refresh-v2.md` §5 |
| 主机本地日历日键 | `src/utils/localDate.ts` | 与「选定时区的今天」是两个概念 |
| 公历日算术（加减天、月界、自然周从周一开始） | `src/utils/civilDate.ts` | 预测与用量分析共用；`DAY_MS` 也只此一份 |
| 把异常变成一句话 | `src/utils/errorText.ts` | `errorText` 用兜底句，`errorMessage` 转文本 |
| 耗时格式化 | `src/utils/format.ts` | 两种精度各有用处：网关请求日志用 `formatLatencyDetailed`，其余用 `formatLatency` |
| 本机存储的可订阅快照 | `src/utils/localStore.ts` | 概览布局/偏好、后续偏好存储共用 |
| 共享 UI 基础件（分段选择、条形/排行/热力图） | `src/components/kit.tsx` | 生产页与设计页共用 |
| 品牌图标资源表与「原始名 → 图标」解析 | `src/components/brand/brandIcons.ts` | 两种外观的渲染组件共享这一份数据；画进页面用 `brandIconHtml`，同一图标只生成一次，列表重画时不重建 |
| 品牌资产（图标 SVG、标志几何） | `src/assets/brand/` | `tokenLedgerGeometry.ts` 由 `scripts/generate-app-icons.mjs` 生成 |

## 4. Rust 分层与所有权

`src-tauri/src/lib.rs` 声明模块；**IPC 的注册是集中的，声明不是**。

`#[tauri::command]` 少数在 `commands/`，多数写在各领域模块自己身上（`gateway/`、`local_backup/`、
`quota_sync/`……）。这是**有意的**：命令与它操作的领域状态放在同一个模块里，
参数校验与 DTO 组装都不必跨模块借用私有字段。**唯一的强制约束是注册**——所有命令必须在
`lib.rs` 的 `generate_handler!` 里登记，`npm run check:tauri-commands` 双向核对声明与注册。

> 此前这里写着「`commands/` 是唯一的 IPC 边界」——那是拆分早期的形状，早就不成立了；地图写错会
> 让接手的人去错的地方找命令。

| 层 | 位置 | 职责 |
|---|---|---|
| 入口 | `cli/`（命令行）、`mcp/`（给 AI 工具的只读接口）与下一行的 IPC；JSON 都出自 `machine_report.rs` | 只做参数解析与输出 |
| IPC | `commands/`（声明）与各领域模块里的 `#[tauri::command]` | 命令与它操作的领域状态同处一个模块；**注册统一在 `lib.rs`**；除 `lib.rs` 外谁都不许依赖 `commands`，由 `check:tauri-commands` 双向核对 |
| 领域 | `scanner/`（含 `other_tools/` 按工具分文件）、`quota/`、`gateway/`、`stats_query.rs`、`usage_dimensions_publish/`、`budget.rs`、`usage/`、`pricing/`、`cloud_session/`、`cloud_stats/`、`cloud_sync/`、`wallpaper_update/`、`project_index/`、`session_analysis/`、`peer_sync/`、`local_backup/`、`wallpaper/`（`mod.rs` 入口与平台接线、`lockscreen.rs` 锁屏版面、`panels.rs` 桌面面板、`canvas.rs` 像素原语、`tool_chart.rs` 工具配色与显示名、`stats.rs` 取数与展示文案、`curve.rs` 刻度与曲线数学）、`widget_window.rs`、`usage_anomaly.rs`（用量异常：每条规则拿近期桶与上一周期中位数比）、`period_report.rs`（周报/月报的**到期判定**，报表本身由前端用同一份 Stats v2 快照生成）、`project_index.rs`（可选的本机项目维度，默认关闭）、`peer_live.rs`（读取对端网关的实时并发状态，供路由动画与 Android 壁纸） | 各自业务规则，不直接处理 UI |
| 基础设施 | `db.rs`、`settings.rs`、`app_paths.rs`、`export_files.rs`（导出文件的位置、重名与打开所在文件夹）、`cache.rs`、`device_identity.rs`、`query_snapshot.rs`（把一次查询的结果以只读快照落盘，供明细/导出共用） | 存储、路径、身份 |
| 共享口径 | `codex_home.rs`（Codex 主目录在哪：额度、网关接管、旧版恢复与扫描共用）、`ledger_identity.rs`（账本里的模型名与会话根编号怎么归一，扫描、数据库、项目索引共用）、`language.rs`（后端直接出字的唯一双语写法：`msg!` / `pick!` / `Text` 把中英两句写在一处，语言跟随应用设置，`check:copy` 拦单写中文）、`language_file.rs`（界面语言存在哪：主窗口写 `ui_language.json`，下次启动与命令行读）、`machine_report.rs`（给机器读的 JSON 报表：命令行 `--json` 与 MCP 输出同一份）、`number_format.rs`（界面上的 Token 与预估费用写法，托盘、壁纸、命令行与 MCP 的文字共用，和前端、安卓对同一份样例；`--json` 的数值不经过它）、`quota/level.rs`（剩余额度分档：低于 20 告急、低于 50 偏紧）、`stable_hash.rs`（FNV-1a、SHA-256 与字节转十六进制：行 id、内容指纹、设备与版本标识）、`cloud_snapshot.rs`（快照内容判据与体积）、`redact.rs`（`Debug` 掩码与通知标签）、`bounded_http::retry_after_seconds`（`Retry-After`） | 一类口径只有一份实现，改错会让持久身份或同步判重悄悄变形 |
| 共享机制 | `private_app_data.rs`（应用数据文件：路径安全、有界读取、两种原子写，见下）、`private_state.rs`（私有 JSON 状态：读不出来用默认值）、`cross_process_lock.rs`（SQLite `BEGIN EXCLUSIVE` 互斥，四把锁共用；以及账本的文件锁 `lock_ledger_across_processes`，扫描与查询快照的写者共用）、`startup_lock.rs`（打开账本前的启动串行锁，避免升级期间第二次启动直接报数据库被占用）、`cloud_rpc.rs`（云端 RPC 的错误类型、有界读、失败归类）、`alert_throttle.rs`（告警一小时窗口与 `retain`）、`alert_state.rs`（三类提醒共用的去重状态与「一轮评估」骨架）、`alert_delivery.rs`（三类提醒共用的投递：系统通知出口与投递策略，通知失败只记日志、webhook 照常转发）、`alert_webhook/`（把提醒发到聊天平台：签名、有界读取、限流）、`app_windows.rs`（窗口标签与「只允许主窗口调用」的唯一判据）、`budget/publish.rs` / `routing_publish.rs`（本机 → 云端的两种小快照发布，各自一份契约）、`peer_wire.rs`（对端网关在磁盘与线上的名字：它是协议，只能有一处拼）、`poisoned_lock.rs`（锁中毒时取里面的数据继续：解毒语义只写一份）、`generation.rs`（延迟动作的世代号：begin 自增并返回、cancel_pending 让已排期的动作失效、owns 比较）、`bounded_http.rs`（带大小上限的 HTTP 响应体读取：先看 Content-Length、再在流式读取里累计，两道检查缺一不可）、`background_thread.rs`（后台线程让出前台）、`app_events.rs`（发给所有窗口的「某类数据变了」）、`blocking_task.rs`（在阻塞线程池跑同步代码并把 JoinError 映射成调用方给的说法） | 机制只写一份；差异用参数表达，不复制流程（ADR-ARCH-032/034/035/036b/040/166/177/179） |
| 外部目录 | `models_dev.rs`（按需拉取模型价格目录，带缓存与超时；只在用户显式搜索时联网）、`update_check.rs`（新版本提示：每天至多读一次仓库的公开发布列表，只比较版本号；有开关，关掉后不发请求） | 外部事实源，失败不得影响本地统计 |
| 平台适配 | `autostart/`、`autostart.rs`（登录启动的登记与可回滚设置）、`main_window.rs`（主窗口显示、隐藏、启动方式与 macOS 材质）、`tray.rs`（托盘图标与菜单，只公开 `install`）、`app_quit.rs`（用户主动退出：有 Agent 接着网关时先问，超时照常退出）、`tray_badge.rs`、`tray_panel.rs`、`macos_wallpaper_window.rs`、`path_picker.rs`（系统的文件与文件夹选择框：只在 Rust 侧经 dialog 插件弹出，只有主窗口能调，网页一侧没有 `dialog:*` 权限） | OS 差异，编译期或运行期分支 |

**约定（机器与评审共用）**：接受 `home` / 路径参数的函数不得暗中读取环境变量；需要本机
环境时由生产入口显式取（`cindy_env_app_data_dirs()`），否则测试在装了真实客户端的机器上
必然与 CI 表现不同。

### 每种机制只有一个主人

能用写法认出来的都有判据守着（`check-architecture.mjs` 的 `PLACEMENT_RULES`），在别处再写一遍门禁就变红。

| 要做的事 | 用这个 | 不要 |
|---|---|---|
| 读 HTTP 响应体 | `bounded_http::read_body` / `fetch_bounded_bytes` | 自己循环 `.chunk()`；告警投递是例外，它只读到够判断为止 |
| 摘要、十六进制、内容指纹 | `stable_hash` | 手写 `{:02x}` |
| 写公开内容的缓存与价目 | `private_app_data::write_atomic` | 固定名字的临时文件 |
| 写含用量或地址的状态文件 | `private_app_data::write_atomic_private`（`0600`） | `write_atomic`：同机其他用户能读 |
| 追加含用量的日志 | `private_app_data::open_append_private`（`0600`） | 自己用 `OpenOptions` 打开 |
| 写含密钥或私人数据的文件 | `private_app_data::write_private_app_data_file`（`0600`、拒绝链接、写后同步目录） | `write_atomic`：它沿用系统默认权限 |
| 改写别的软件的配置文件 | `gateway/config_file.rs`（版本号、遮密钥、差异、保留原权限） | 用上面两种：它们会改掉别人文件的权限 |
| 跨进程互斥 | 状态文件用 `cross_process_lock::CrossProcessLockSpec`；扫描、发布或作废查询快照用同文件的 `lock_ledger_across_processes` | 自己开 `BEGIN EXCLUSIVE`；恢复旧版接管时锁的是旧程序的库，是例外 |
| 扫描哪些工具、怎么估价、去哪里找 | `scanner/catalog.rs` 的 `SCAN_TOOLS`（位置是每行的 `locations`，扫描入口与 `get_scan_inventory` 共用） | 在扫描、计价、项目索引里另列工具名；在界面或文档生成里另抄一份目录 |
| 「现在属于哪一天、哪个周期」 | `usage/day_start.rs` 的 `DayStart` | 读设置里的小时自己算；有意按日历算的地方显式传 `DayStart::CALENDAR` |
| 访问用户云端 | `cloud_session/http.rs`：客户端用 `cloud_client_builder`（不跟随重定向），登录后的身份头用 `authorized` | 自己建 `reqwest::Client`、自己拼 `apikey` |
| 调用云端函数、判断「云端还没部署」 | `cloud_session/http.rs` 的 `rpc_request` 与 `is_function_not_found` | 自己拼 `/rest/v1/rpc/`、自己认错误码 |
| 网关的地址、凭据头、用量字段、流事件含义 | `gateway/protocol.rs` | 在转发、探测、采样里按协议再判断一次 |
| 上游流的分行与大小上限 | `gateway/sse.rs` | 各写一份上限 |
| 取供应商密钥、连上游、抹掉错误里的密钥 | `gateway/upstream.rs` | 在转发与健康探测里各做一遍 |
| 可接管的 Agent | `gateway/agents.rs` 的 `AGENTS` | 在接管、崩溃恢复、来源识别里各列一份名单 |
| 本机额度来源的开关、缓存文件、撤权清理 | `quota/local_providers.rs` 的描述表 | 按来源编号写 `match` |
| 带密钥的额度 JSON 读取 | `quota/http.rs` | 每个来源各写一遍状态码判断 |

### `quota/` 的内部所有权

`quota/mod.rs` 是**协调器**：缓存、单飞、陈旧判定、命令入口。各 provider 与机制各有文件：

| 文件 | 职责 |
|---|---|
| `quota/mod.rs` | 协调器、`get_*_quota_providers` 命令、`clear_*` 清理入口 |
| `quota/local_providers.rs` | 三个内置本机来源的描述表：开关、last-good 文件、撤权清理、陈旧动作 |
| `quota/http.rs` | 一次带密钥的 JSON GET 与失败原因码（余额、公司端点共用） |
| `quota/tightest.rs` | 选出最紧的额度窗口：托盘、挂件、命令行与 MCP 用同一条规则 |
| `quota/envelopes.rs` | 观测 → 信封、失败 → 空信封（三条来源共用） |
| `quota/persisted_envelope.rs` | last-good 的写入/校验/降级 |
| `quota/codex_launch.rs` | 找 Codex 可执行文件（PATH / npm / 打包布局 / 可信路径） |
| `quota/codex_app_server.rs` | Codex app-server 子进程协议与进程管理 |
| `quota/codex_sessions.rs` | 本地会话文件的安全扫描（有界尾巴、身份校验、字节预筛） |
| `quota/codex_common.rs` | 上面两条路径共用的失败原因、归一化窗口与取值函数；两条路径互不依赖 |
| `quota/provider_ids.rs` | 余额来源与公司端点的编号写法、凭编号认出它们 |
| `quota/claude.rs` | Claude 三条来源（statusline / 兜底 CLI / 原生 PTY）与合并判断 |
| `quota/antigravity.rs`、`quota/custom.rs`、`quota/balance/`、`quota/detect.rs`、`quota/types.rs` | 其余 provider 与契约类型 |

**Tauri 命令不出现在子模块里**：`#[tauri::command]` 生成的 `__cmd__` 宏被 `generate_handler!`
按 `quota::<command>` 引用，搬进子模块会让宏导入变私有、引用失效（ADR-ARCH-041）。

### 用量、计价与云端：谁依赖谁

```text
wallpaper_update ─> cloud_stats ─> usage ─> pricing
                    cloud_sync ──> usage、peer_sync、cloud_stats
                    以上云端模块 ─> cloud_session ─> quota_sync_state
                    quota_sync ──> cloud_session、quota_sync_state
```

| 模块 | 回答的问题 |
|---|---|
| `pricing/` | 这条记录值多少钱、价格表现在是什么（内置、用户改价、联网、历史价）；改价从今天起还是用于全部历史只在 `effective_from.rs` 判定 |
| `usage/` | 本机账本怎么读、怎么归并、怎么算成看板 / 明细 / 行为 / 实体；并入的外部用量；导出 |
| `usage/overlay_row.rs` | 并入统计的一行网关类用量长什么样，行号、会话占位名与工具名怎么写；本机网关、外部账本、别的电脑共享三种来源共用 |
| `usage/imported_ledger.rs` | 已导入的外部账本在本机的副本：放在哪、怎么写、怎么读成合并用的行；从来源导入与清除在 `usage/external_ledger_import.rs` |
| `ledger_scan.rs` | 一次完整扫描：入库、清缓存、更新项目索引、找新模型价；手动刷新、命令行、后台三处共用 |
| `cloud_session/` | 登录、刷新、退出；需要云端的都从这里拿会话凭据 |
| `cloud_stats/` | 云端总览 / 明细 / 实体的 RPC，与「本机或云端」的统一入口 |
| `cloud_sync/` | 把本机账本推上云端、清掉该退役的云端行 |
| `quota_sync_state/` | 额度同步在本机的状态与协调器；登录失效时要在同一步停掉它，所以在 `cloud_session` 之下 |
| `quota_sync/` | 额度快照的上传、拉取与显示合并 |
| `wallpaper_update/` | 取数、渲染、设置桌面与锁屏、清理旧图（画面本身在 `wallpaper/`） |
| `background_scheduler.rs` | 什么时候做上面这些事；怎么做都在各自模块里 |
| `account_sign_out.rs` | 退出登录跨多个模块的先后顺序：停额度同步、吊销远端会话、最后清本机会话 |
| `ledger_retention.rs` | 「清理旧数据」的截止时间：扫描落库与旧账本导入据此跳过更早的记录 |
| `ledger_maintenance.rs` | 本机数据库的维护：按日期清理、回收空间、清除本地同步状态 |
| `gateway_request_log.rs` | 网关请求日志页的查询 |
| `tray_status.rs` | 托盘文字跟随今日统计，顺带复查预算与异常 |

### 要加一个 X，改哪些文件

| 要加 | 依次改 | 谁会提醒漏了 |
|---|---|---|
| 扫描工具 | 三个 Rust 文件：`scanner/<工具>.rs` 写扫描函数、`scanner/mod.rs` 声明、`scanner/catalog.rs` 加一行（含 `locations`：扫描入口读的目录或库文件，和扫描函数用同一个函数取）。两份共享表：`fixtures/tool-display-names-v1/names.json`、`fixtures/tool-chart-slots-v1/slots.json`；安卓 `AuditPresentation.kt` 照抄槽位、`ToolDisplayName.kt` 照抄显示名。新的兜底价加在 `src-tauri/prices.json`；要按项目统计再在 `project_index/sources.rs` 写怎么找工作目录。`README.md` 的来源表 | `scanner/tests/catalog.rs`、`scanner/fuzz_tests/catalog_rows.rs`（要补假数据）、三端槽位测试 |
| 本机额度来源 | 先过 `docs/design/quota-source-compliance.md`。Rust 五个文件：`quota/<来源>.rs` 写适配；`quota/mod.rs` 声明、编号与 last-good 文件名；`quota/local_providers.rs` 加描述；`quota/detect.rs` 写怎么算装了；`settings.rs` 加开关。前端六个文件：`src/utils/quotaProviders.ts` 加一项，`src/types.ts` 加设置字段，`src/i18n/zh.ts`、`src/i18n/en.ts` 加文案，`src/devMockTauri.ts` 加示例数据，`src/components/settings/QuotaSection.tsx` 的「删除云端快照」名单。短名：`fixtures/quota-display-v1/cases.json`、`extensions/vscode/src/view.js`、安卓 `QuotaLabels.kt` 与 `LedgerQuotaLogic.kt`（次序）。设置默认值进 `fixtures/settings-defaults-v1/`，缓存文件登记 `state-files.md`。新原因码登记契约、在 `src/utils/quotaDisplay.ts` 配文案；要上云再加 `quota_sync_state/validation.rs` 与一份迁移。来源要手动读取就多一个命令，见下一行 | `tsc`（表写不全编不过）、`state-files.md` 清单、原因码判据、`AppSettings` 字段一致测试；「删除云端快照」名单与安卓次序没有测试提醒 |
| Tauri 命令 | 写在拥有它的领域模块；登记 `lib.rs` 的 `generate_handler!`、`src-tauri/build.rs`、`src-tauri/capabilities/`；`src/devMockTauri.ts` 加分支 | `check:tauri-commands`、命令登记判据 |
| 可接管的 Agent | `gateway/agents/<名字>.rs` 写配置位置、受管键与客户端自称；`gateway/agents.rs` 声明并加进 `AGENTS`；`src/features/gateway/agents.ts` 的 `SUPPORTED_AGENTS` 加一行；`src/features/gateway/devMock.ts` 加示例路径。有图标：SVG 放 `src/assets/brand/icons/`，名字加进 `src/components/brand/brandIcons.ts`。网关里的名字与扫描工具名不同，再改 `usage/overlay_row.rs` 与 `src/features/gateway/helpers.ts` 两处换名。读了新环境变量就登记 `environment.md` | 网关 Agent 测试、环境变量清单 |
| 统计指标 | 契约 `dashboard-stats-v2.md`。本机：`usage/stats_rows.rs` 与 `usage/stats.rs`，明细与实体看板也要显示时再加 `usage/details.rs`、`usage/entity.rs`。云端：一份迁移与 `cloud_stats/response.rs`。前端：`src/types.ts` 与 `src/utils/contracts/statsQuery.ts`。安卓：`StatsContracts.kt`（声明）、`Models.kt`（编解码，缓存也用它）。样本：`fixtures/dashboard-stats-v2/` | `check:gates`、各端契约夹具 |
| 设置项 | `src-tauri/src/settings.rs` 三处：字段、默认值、清洗；只能由专用命令改的再加进 `DEDICATED_SETTING_KEYS` 与 `src/types.ts` 的 `DedicatedSettingKey`；`fixtures/settings-defaults-v1/defaults.json`；`src/types.ts`（类型、默认值）；设置分区组件；`src/i18n/zh.ts`、`src/i18n/en.ts`；`src/utils/settingsNavigation.ts` 检索词。两端都不用写合并规则 | `AppSettings` 字段一致测试、默认值样本；`settings_tests.rs` 要求每个字段归为「通用」或「专用」，漏了就报错 |
| 安卓页面 | 云端读取的 RPC 加在 `SupabaseGateway.kt`，解析放 `<领域>/`；界面新建 `ui/<页面>/`，一个 `…Feed.kt` 管读取与重试，一个 `V2…Section.kt` 只画，共用控件进 `ui/controls`；接进 `ui/LedgerDashboardV2Screen.kt`，是新的一级或二级入口才改 `ui/navigation/V2NavigationModels.kt`；中英 `strings.xml`；截图用例放 `screenshotTest`，示例数据放 `debug` | 包环、资源成对、文案与截图门禁 |

## 5. 跨端契约的所有权

| 契约 | 权威文件 | 消费方 |
|---|---|---|
| 看板统计 JSON | `docs/contracts/dashboard-stats-v2.md` | `src/types.ts`、`src-tauri/src/stats_query.rs`、Supabase RPC、Kotlin `Models.kt` |
| 额度 Provider 机器字段 | `docs/contracts/quota-provider-v1.md` | `src/utils/contracts/quota.ts`、`src-tauri/src/quota/`、Kotlin `QuotaSnapshots.kt` |
| 云端数据库对象与 RLS | `supabase/migrations/` | Rust `quota_sync/`、`peer_sync/`、Android `SupabaseGateway.kt` |
| 版本与发布 | `VERSIONING.md`、`package.json` | `npm run version:check` |

**云端 SQL 的「当前定义」在哪**：`supabase/migrations/` 是唯一权威，但同一个函数会被多份迁移
`create or replace`（例如 `upsert_quota_snapshots_v` 出现在 7 份里）。规则是**最后一份定义它的迁移
才是有效定义**；要找当前实现，`grep -l "function <名字>" supabase/migrations/*.sql | tail -1`。

审计过一件容易埋雷的事：31 份迁移里**每个函数名只有一种参数签名**——没有出现
「`create or replace function f(int)` 改成 `f(bigint)` 后变成两个重载、旧的还留着」那类堆积。
改签名时必须显式 `drop function` 旧的，否则会悄悄多出一个重载。

**数据库回归有哪些**：`scripts/supabase-regressions.mjs` 是唯一清单，本机门禁与发布门禁按它跑。新增 `supabase/tests/*.sql`
必须登记进去，或写进豁免并说明原因。

**改动规则**：任何字段新增都必须同时改契约文档 + 三个消费端 + 契约测试；跨端契约改动
由 `scripts/check-required-gates.mjs` 强制跑 `typecheck` / `test:frontend` / `test:unit`。

### 5.1 本机契约（不进云端）

这五份只约束本机行为，但同样是「改动必须先改契约」的对象。**审计时发现其中三份在全仓库无人提及**
——契约写在那里，实现与测试却从不引用它，改行为的人根本不知道有这份契约。现在每份都在这里挂上
实现位置（判据要求每份契约至少被一处非契约文档/代码引用）。

| 契约 | 权威文件 | 实现与消费方 |
|---|---|---|
| 本机行为分析 | `docs/contracts/behavior-analysis-local-v1.md` | `usage/behavior.rs` 的 `build_local_behavior_analysis`、`BehaviorAnalysisView.tsx` |
| 本机网关能力与资源边界 | `docs/contracts/gateway-safety-v1.md` | `src-tauri/src/gateway/`（仅监听 127.0.0.1、凭据只在 Rust 侧、费用不由成功状态推断） |
| 旧版配置只恢复桥 | `docs/contracts/legacy-codex-restore-v1.md` | `gateway_legacy_inspect` / `gateway_legacy_restore` 两条命令 |
| 会话元数据 | `docs/contracts/session-analysis-v1.md` | `src-tauri/src/session_analysis/`、`fixtures/session-analysis-v1/` |
| 成本档案（订阅） | `docs/contracts/cost-profile-local-v1.md` | 实现已按 ADR-ARCH-559 整套移除（零生产调用），仅保留历史契约文档 |
| 本机备份 | `docs/contracts/local-backup-v1.md` | `src-tauri/src/local_backup/` |
| 用量维度（云端发布） | `docs/contracts/usage-dimensions-cloud-v1.md` | `usage_dimensions_publish/` |
| 活动节奏（云端） | `docs/contracts/activity-rhythm-cloud-v1.md` | `supabase/tests/cloud_heatmap_metrics_activity_rhythm_regression.sql` |
| 对端实时状态 | `docs/contracts/peer-live-v1.md` | `src-tauri/src/peer_live.rs` |
| 路由快照（云端） | `docs/contracts/routing-snapshot-v1.md` | `src-tauri/src/routing_publish.rs` |
| 预算快照（云端） | `docs/contracts/budget-snapshot-v1.md` | `src-tauri/src/budget/publish.rs` |

## 6. 现有机器防线一览

| 防线 | 命令 | 拦什么 |
|---|---|---|
| 架构分层 | `npm run check:architecture` | 跨层反向依赖、原型泄漏、mock 泄漏、依赖环、未锚定切片、环境变量/持久化文件/脚本索引清单漂移 |
| 前端契约 | `npm run test:frontend` | 源码级结构断言（同一校验路径、禁用旧布局等）；含 `AppSettings` 在 Rust 与 TS 两侧的字段一致性 |
| 文档门禁 | `npm run check:docs` | 状态枚举、DoD、台账双向一致 |
| 必跑门禁推导 | `npm run check:gates` | 改了什么就必须跑什么 |
| 路径长度 | `npm run check:paths` | Windows runner 检出失败 |
| 品牌资源 | `npm run icons:check` | 图标与唯一 SVG 源一致 |
| 包体预算 | `node scripts/check-bundle-budget.mjs` | 图表与聚合 chunk 体积 |
| 提交语言 | `npm run check:commits` | 中文提交主题 |

## 7. Android 分层与所有权

`apps/android/` 是独立的 Gradle 工程（Compose + Material 3，只读云端看板）。
包根 `com.jeidorf.tokenledger.mobile` 放模型、契约、网络、缓存与领域规则，**不依赖任何子包**；
编排在 `coordinator/`，界面按页面分目录。整个 `mobile/` 的包之间不许成环（ADR-ARCH-569）。

| 目录 / 文件 | 职责 | 不得做 |
|---|---|---|
| `Models.kt` | `StatsData` 等数据契约的 Kotlin 声明，以及 **`StatsJson`**：所有 `*ToJson` 编码器的唯一实现（缓存也复用它，见 ADR-ARCH-079） | 不画图、不发请求 |
| `QuotaSnapshots.kt` | 额度契约与解析（与 `quota-provider-v1` 对齐） | 不持有 UI 状态 |
| `SupabaseGateway.kt` / `SessionStore.kt` | 云端 RPC、会话与钥匙串 | 不直接拼界面文案 |
| `DashboardCache.kt` / `QuotaCache.kt` | 磁盘缓存（AES-GCM，密钥经 `KeystoreAesGcm`） | 不写 Compose |
| `AppearanceStore.kt` | 外观偏好的唯一读写处，主应用与小组件配置页共用；没选过时墨水屏设备用墨水屏外观 | 别处不得直接读这份偏好 |
| `coordinator/**` | `DashboardViewModel` 与各关注点的编排：查询、下钻、额度、会话、待机 | 不写 Compose、不拼界面文案 |
| `share/**` | 分享海报：摘要、契约、版式、画布与分享 | 不取数 |
| `Ledger*.kt` | **纯逻辑层**：格式化、额度领域、趋势/scrub、图表几何、布局适配、曲线数学、应用外观枚举 | 不持有可变状态、不调用系统 API |
| `ui/**` | Compose 屏幕与组件（`ui/ambient/` 环境屏、`ui/foundation/` 原子组件、`ui/navigation/`） | 不直接读磁盘或网络 |
| `widget/**` | 桌面小组件（含预览资源契约） | 不复用屏幕级组件 |
| `dimensions/**`、`rhythm/**` | 云端维度的上传载荷与节奏聚合 | 不含 UI |

**逻辑层的拆分原则**（ADR-ARCH-075/077/078）：同包顶层声明之间不需要 import，所以「按语义切文件」
是零风险操作；切分判据是「这个文件能否用一句话说清职责」。

**验证方式**（本机即可，见 ADR-ARCH-075）：

```bash
npm run android:check:offline                 # 离线 kotlinc 编译 main+test 并跑 JVM 单测（无 Gradle）
ANDROID_HOME=%LOCALAPPDATA%\Android\Sdk   node scripts/run-android-gradle.mjs testDebugUnitTest lintDebug assembleDebug
node scripts/run-android-gradle.mjs :app:validateDebugScreenshotTest   # 需匹配的渲染环境
```

**测试对文件布局的依赖**：本仓库有四处守卫测试按路径读源码（`RetiredWordingGuardTest`、
`QuotaWindowConsistencyTest`、前端 `readAndroidLogicSources()`、`tauri-command-acl`）。
搬文件后必须一起改，优先改成「扫语义集合」而不是「扫单个文件」（ADR-ARCH-046/077）。


### 7.1 包级所有权

| 包 | 职责 |
|---|---|
| 根包 `mobile/` | 取数与契约：`SupabaseGateway`（云端 RPC）、`Models`/`StatsContracts`、两个加密缓存与 `AesGcmPreferenceCipher`、会话、外观与隐私偏好；不依赖任何子包 |
| `coordinator/` | ViewModel 的编排层，一个 coordinator 一个关注点；`DashboardViewModel` 也在这里 |
| `share/` | 分享海报，自己不取数 |
| `budget/`、`routing/`、`dimensions/`、`rhythm/` | 各份云端快照的读取、解析与提醒判断，不含界面 |
| `tile/` | 快捷设置磁贴 |
| `ui/foundation/` | 设计系统：`LedgerTokens`（与桌面 `tokens.css` 同值）、`LedgerMaterialTheme`、原子组件、按钮与底部面板、状态变化的共用写法、格式化器 |
| `ui/` 其余子包 | 版面：`hero`、`charts`、`calendar`、`quota`、`sources`、`details`、`navigation`、`controls`、`trend`、`split`、`dimensions`、`me`、`onboarding`、`adaptive`、`routing`、`rhythm`、`settings` |
| `ui/ambient/` | 常亮/待机版面与全屏小组件 |
| `widget/` | Glance 小组件：账本卡、实时路由、行与图形、配置存储与刷新（标签渲染适配在 `WidgetQuotaLabelsAndroid.kt`，纯逻辑文件不 import Android） |
| `wallpaper/` | 动态壁纸服务、渲染器、帧节拍、时间线 |

### 7.2 机器约束（都有判据守着）

- **加密信封只有两处实现**：`AesGcmPreferenceCipher.kt` 与 `SessionStore.kt`（后者的信封与 AAD 不同，理由见 ADR-ARCH-205）；
- **偏好文件必须登记**在 `state-files.md` 的「安卓侧的持久状态」一节；
- **资源必须被引用**：`strings.xml` 每条与每个非 `values` 资源文件（否则就是没人知道的死资源）；
- **只读看板**：`/rest/v1/` 后面只能是 `rpc`，不得直连表；
- **包不成环、根包不依赖子包**：只当跳转目标的 `MainActivity::class` 不算依赖。


## 门禁判据按类别（逐条清单见 `scripts.md`）

下面按**类别**说明它们拦什么；条数以 `npm run check:architecture` 的输出为准。

| 类别 | 拦什么 |
|---|---|
| 分层与依赖 | 跨层反向依赖、模块依赖环、Rust 顶层模块环、Rust 子模块环（存量名单只许缩小）、安卓包环、`src/hooks/**` 依赖组件 |
| 单一主人 | `PLACEMENT_RULES` 一张表：某种写法只许出现在列出的文件里；注释、测试不算，名单过期也报。加一条只需加一行和一份正反样本 |
| 泄漏 | 除 `main.tsx` 外引用开发 mock |
| 测试质量 | 测试里 `x.slice(x.indexOf(...))` 这类无锚点定位；每条判据的测试必须**构造违规样本**（只跑真实仓库不算） |
| 三份权威清单 | 环境变量（`environment.md`）、持久化文件（`state-files.md`）、脚本索引（`scripts.md`），均**双向**核对：漏登记与过期都报 |
| 文档与代码同源 | 架构地图分层表、`DESIGN.md` 的 schema 版本、顶层模块清单、ADR 索引与引用、当前事实类文档的路径与相对链接、文档里点名的 npm 脚本、工具链版本四处一致 |
| 契约 | 每份契约都必须被代码或文档引用；两端以上在读的 `fixtures/` 样本必须写明谁在读 |
| 安卓 | 加密信封只允许白名单两处、偏好文件必须登记、资源必须被引用、只走 RPC 不得直连表 |
| 门禁自身 | 判据脚本必须有测试、测试必须跑在 PR 主路径、CI、本机与发布门禁共用 `scripts/run-checks.mjs` 一份清单、`cargo test` 必须串行 |
