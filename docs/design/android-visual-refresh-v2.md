
> 本文引用的 docs/task-logs/…、docs/BACKLOG.md 等路径是内部溯源标记，指向维护方私有仓库中未随本仓库发布的任务证据与待办，不是可点击的相对链接。发布范围说明见 [../internal-collaboration-materials.md](../internal-collaboration-materials.md)。

# Android 视觉焕新 v2（T10.173）

> **实施状态（2026-10-17 按代码核对）**：部分实现。首批已在 main（T10.177、T10.208、T10.209、T10.217，`LedgerTokens.kt`）；A2–A10、C2–C8 按用户决定 U-20 留到下一轮（见 BACKLOG）。
>
> **路径核对（2026-12-23）**：下文是当时的派单，路径按当时记录。Web 原型 `src/prototypes/` 已删除，字阶以 `ui/foundation/LedgerTokens.kt` 与 `LedgerTheme.kt` 为准；`ChartFormatters.kt`、`V2DeltaGrid.kt`、`V2TrendConclusion.kt`、`V2ModelCostDistribution.kt` 已删除；`SharePoster*.kt` 在 `share/`，`LowPowerDisplayScreen.kt` 在 `ui/ambient/`，`TrendMath.kt` 在根包。

- 适用：Android 应用（今日、复盘四页、专属看板、额度、展示、全屏摆件、分享海报、设置、登录）与 Launcher 小组件；深色、浅色、墨水屏三套主题；320–430dp 手机、横屏与平板。
- 不适用：桌面 React 看板（见 [桌面视觉与动效焕新 v2](desktop-visual-refresh-v2.md)）；功能、报表口径与信息架构的取舍（T10.172 评审，候选任务 C1–C10 与用户问题 Q1–Q8）；费用叫法（T10.154，`cost-naming-subscription-v1.md`，尚在规格分支）；报表信息架构（T10.156，`analytics-ia-v2.md`，尚在规格分支）；预测与速度的算法（T10.153，[forecast-and-pace-v1](forecast-and-pace-v1.md)）。
- 状态：方案，待 root 与用户确认。代码基线 `codex/T10.150-integration@2d772030`。本文件不改任何 Kotlin、Compose、资源、测试或参考图。
- 来源：2026-09-24 用户原话「安卓APK也需要进行评审和整个视觉和报表优化……视觉要大改造」。改前证据是仓库内 242 张 Compose 截图参考图（`apps/android/app/src/screenshotTestDebug/reference/**`，下文按「测试类 / 预览名」引用）。改后示意图、对比页与令牌计算脚本见任务日志 `docs/task-logs/T10.173/`。
- 与既有规格的关系：本文件取代 [android-visual-system.md](android-visual-system.md)（T10.79）中与之冲突的字号、间距、动效与额度配色条目，以及 [android-dashboard-visual-direction.md](android-dashboard-visual-direction.md) 的令牌表；T10.143 的页面结构（今日 / 复盘 / 额度 / 展示）继续有效；DESIGN §6 的数据真实性、稳定画布、TalkBack 与 E-ink 规则继续有效。与 SSOT 冲突处的修改建议写在任务日志「建议写入 SSOT 的文字」。
- 文案：示意图与本文所有可见文字按 T10.154 §1 术语表（「预估费用」「不可得」「隐藏费用」；Android 预估费用金额自 2026-12-24 起与桌面一样带 ≈，差值、坐标刻度与掩码不带，ADR-ARCH-582，本文示意金额未逐个补 ≈）、T10.156 §0.1 词汇（「含缓存」「记录数」「缓存复用率」「同期」「基线缺失」「无自动基线」「充足 / 偏紧 / 告急」、范围名「今日 / 本周 / 本月 / 今年 / 全部」）、T10.153 §5（「预测」标签）与 2026-09-24 用户决定（Android 概览不放「缓存净节省」）。
- 契约编号：`#NNN` 指基线 `2d772030` 上 `npm run test:frontend` 的第 NNN 项（node:test 顺序号，第 1 项是 `tests/design-tokens.test.mjs`）。编号会随增删测试漂移，下文同时写出测试标题。

## 2026-10 修订：令牌对齐参考设计

用户决定（2026-10-23）：Android 的设计令牌全面对齐选定的参考设计。本节取代下文 §3.1 的深浅色色值与对比度表、§3.4 的圆角和 §3.9 的时长；角色名、墨水屏一套、图表 8 色（U-4 方案 B）与热力派生规则不变。

| 令牌 | 深色 | 浅色 | 来源 |
| --- | --- | --- | --- |
| page / card / raised | `#1A1A1E` / `#232327` / `#2D2D33` | `#F5F5F7` / `#FFFFFF` / `#F1F1F4` | 参考设计 `--bg` `--card` `--pill` |
| popover | `#303036`（= `surfaceContainerHigh`，比 raised 亮一档） | `#FFFFFF` | 保持「外壳 → 页面 → 卡片 → 内嵌 → 浮层 → 选中」逐档变亮 |
| text / muted / faint | `#EDEDF1` / `#BEBEC6` / `#9C9CA5` | `#1C1C21` / `#45454D` / `#66666F` | 参考设计 `--fg` 起，按「各档文字在四档表面 ≥4.5:1」收紧 |
| primary / primaryFill | `#A5B4FC` / `#4F46E5` | `#4F46E5` / `#4F46E5` | 参考设计 `--accent` |
| success / warning / danger | `#6FD99B` / `#F2B544` / `#F28B82` | `#17955A` / `#B45309` / `#CC3A3A`（文字色 `#11743F` / `#9A4507` / `#B83232`，软底徽标上文字 ≥4.5:1、圆点 ≥3:1） | 参考设计 `--green` `--amber` `--red` |

- 圆角：徽标 4、胶囊与芯片 6、按钮与输入 7、卡片 8、面板与对话框 10；分段轨道 10（胶囊 6 + 内缩 4）。原先写死的 11–14dp 圆角改用令牌，分享海报与小组件预览不在此列。
- 动效：状态色 120ms，弹出 150ms，标准过渡与数据更新 180ms，指示器 220ms，切页 240ms，条形生长 320ms，曲线首次揭示 480ms；默认曲线换成 参考设计的 `cubic-bezier(.2, .8, .2, 1)`。按压、错开、循环动画不变。
- 对比度门槛不变，逐格数值见 `MobileV2PaletteContrastTest`。

## 0. 一页结论

**方向：同一本账，原生表达。**

1. **同一套材质。** Android 用桌面 T10.150 的四档纵深（外壳 → 页面 → 卡片 → 浮层）、海军蓝中性色、1dp 发丝边与极淡环境光；品牌渐变只做身份（品牌块、导航选中、主卡光晕），数据只用 `chart-1…8`，状态色只表状态。
2. **数字领衔，颜色退场。** 每屏一个主数，等宽数字，层级靠字号与色阶（400 / 500 / 600），数字一律主文字色；变化、费用、缓存不再染色；顶栏、范围与页签收成紧凑的两行，首屏留给数据。
3. **原生骨架。** Material 3 组件、edge-to-edge、48dp 触达、TalkBack 语义优先；320dp + 字体 200% 靠重排而非截断；动效只有挂载一次的揭示、滑动选中与按压，系统关动画、墨水屏时全部退化为瞬时。

**两项待决的定值：**

- **#237「Android 挂件与正文共用同一套配色」——单一色源。** 以应用色板的角色集为准，新建 `ui/foundation/LedgerTokens.kt` 作为唯一色源，取 §3.1 的新值；`v2Palette`、M3 `ColorScheme`、小组件 `WidgetColors`（含圆环位图 ARGB）、海报预览色板与 `res/values*/colors.xml` 全部从它派生，不再各抄一份。分隔线拆成两个角色：**`divider`（装饰发丝线，约 1.2:1，只能与间距、对齐或标题一起出现，不得单独承担边界）**与 **`outline`（功能边界，对页面、卡片、内嵌块、浮层都 ≥3:1）**；墨水屏两者都是纯黑。
- **#235「Android 排版间距落在 2px 栅格上」——间距栅格。** **4dp 基础栅格；2dp 半格只能经命名令牌 `LedgerSpace.hairline` 使用**（标签贴数值、图标贴文字、热力格间隙）。现存 6/10/14/18/22/26 在各组件重写时按 §3.6 映射归位，不做盲目全局替换。当前契约拦下的三处越格直接定值：状态徽标圆点 5.5dp → 6dp（内边距 7×3 → 8×4、间距 4.5 → 4）；日历格 `padding(1.dp)` 取消，改为 10dp 格 + 2dp 间隙；图表读数行距 1dp → 2dp。

**实施（§8）：** A0 令牌、主题与原子组件先行（依赖 T10.166 的契约取源搬迁合入），之后 A1 导航壳、A2 今日、A3 图表与读数、A4 额度、A5 来源 / 明细 / 专属看板、A6 日历、A7 展示与摆件、A8 分享海报、A9 小组件、A10 设置与登录；T10.172 的 C1–C10 按同文件原则并入或排在对应任务之前（§8.2）。

## 1. 改前诊断

| # | 问题 | 证据（参考图） | 后果 |
|---|---|---|---|
| D1 | **框架吃掉首屏。** 顶部依次是「TOKENLEDGER」眉题、页面大标题、单独一行查询摘要、一行范围分段，四层才到内容。320dp 时范围分段折成 3×2 两行，主卡从 y≈225 才开始；390dp + 字体 200% 时主卡从 y≈285 开始，范围仍折两行 | `LedgerDashboard320Compact`（320×720）、`LedgerDashboardFontScale200`（390×844） | 最小屏首屏只剩约六成给数据 |
| D2 | **最响的元素是导航按钮。** 主卡里一个整宽 48dp 品牌蓝胶囊「查看变化原因」，下面再挂「继续复盘」，比主数还抢眼；而它只是切到复盘趋势（T10.172 P2-4） | `LedgerDashboard390`、`LedgerDashboard430Light`、`LedgerDashboardTabletRail`（平板上拉伸到约 700dp 宽） | 层级倒置，主数像配角 |
| D3 | **颜色不说意思。** 明细把输入染蓝、输出染绿、缓存染琥珀；来源行金额全是琥珀；变化值「涨」琥珀、「跌」绿，带褒贬（T10.172 P2-3）；「可用 38%」的琥珀同时表示「偏紧」和「历史数据」；工具色只有 4 色循环（`AuditPresentation.kt` 的 `stableToolColorIndex`），六个工具时两两撞色 | `LedgerDashboardInsightsPaginationError`、`LedgerDashboardInsightsSources`、`ChartQuotaSixSources`、`ChartQuotaQuotaMixed`、`LedgerDashboardQuota` | 读者被迫解码颜色，而且会解错 |
| D4 | **同一概念三种颜色。** 应用额度「充足」是绿、小组件「正常」是蓝、桌面是蓝；浅色额度页绿条配琥珀字 | `LedgerDashboardQuotaFresh`、`LauncherRingDarkOk`、桌面 `QuotaPanel` | 同一窗口在两端看起来是两种状态 |
| D5 | **扁平且不一致的纵深。** 深色卡片 `#151821` 放在 `#0D0F14` 上没有边，靠深色下不可见的 M3 阴影；额度卡里再嵌一块深色诊断块；专属看板四张带彩色左边条的小卡片 | `LedgerDashboardQuota`、`LedgerDashboardV2EntityComparisons` | 盒中盒，边界含糊 |
| D6 | **标题体系三套。** 卡内标题 15–17sp 半粗、卡外分区标题 21sp 常规（「模型组成」「活跃日历」「最近明细」）、额度页又叠「额度 / 订阅窗口 / 需关注」三级 | `LedgerDashboardV2EntityComparisons`、`LedgerDashboardQuota` | 看不出哪一级管哪一块 |
| D7 | **额度数字在喊。** 「可用 57%」约 28sp，连「可用」两个字都与数字同大同色 | `LedgerDashboardQuotaFresh` | 读数与状态词抢焦点 |
| D8 | **年历不可读。** 390dp 三列迷你月历里两位日期被裁（「10 1」「17 1」），圆格里塞数字；色阶是对峰值的线性比例，图例却只有 4 级（T10.172 移交第 12 条） | `LedgerDashboardInsightsCalendar`（390×1280） | 看不出哪天、多少 |
| D9 | **大字体截断。** 展示页页签「额度墙」被裁，额度胶囊折成「Code x 订…」，「¥132.46」剩「¥132.4」且没有省略号（T10.172 P2-10） | `LedgerDashboardWidgetFontScale200` | 违反「不截断数值」 |
| D10 | **叫法漂移。** 预估成本 / 预估金额 / 预计成本 / 成本 / 总计 并存（T10.172 P2-8） | `LedgerDashboard390`、`ChartQuotaTrendNormal`、`LedgerRingsDark`、`LowPowerDisplayAmbientConsoleLandscape` | 同一个数三个名字 |
| D11 | **色板六份手抄。** `MainActivity` 的 M3 配色、`LedgerTheme.kt` 的 `SnapshotPalette`（值无人读取，`ProvideLedgerPalette` 却仍在 5 处生产代码里包裹内容）、`v2Palette`、`WidgetColors`（圆环位图的危险色又是另一套 `#FF625A` / `#D93025`）、海报预览色板、`res/values*/colors.xml`（第三种蓝 `#5B6CFF`）；小组件与应用有 5 个角色分叉；分隔线对比度只有 1.1–1.4:1，而 `MobileV2PaletteContrastTest` 的注释仍写着 ≥3:1、断言只剩墨水屏一条 | 源码；T10.166 日志 | 改一处漏五处，截图测试验的是副本 |
| D12 | **动效零散。** 只有分段控件的颜色过渡和少数数据条补间；切页、选中滑动、浮层、按压都没有；桌面已经有挂载一次的揭示、滑动胶囊与按压 | 源码 `ledgerTween` 调用点 | 点了没反馈，分不清是自己触发还是后台刷新 |
| D13 | **小组件拥挤。** 组合卡三行额度贴在一起；圆环卡里 Provider 名压在圆环下沿 | `LauncherComboDarkOk`、`LauncherRingDarkOk` | 桌面上一眼扫不清 |
| D14 | **平板只是拉宽。** 840dp 仍单列，主卡与按钮拉到约 700dp，行尾箭头离文字很远 | `LedgerDashboardTabletRail` | 宽屏浪费、读行困难 |

已经做对、要保留的：11sp 可交互字号下限（T10.79）、`tnum` 等宽数字而不是等宽字体、48dp 触达常量、稳定画布刷新（DESIGN §6.2）、额度按剩余量分档（20/50，T10.152）、未知显示「不可得」、墨水屏关闭补间、截图夹具不写色值字面量。

## 2. 设计方向

### 2.1 推荐方向：同一本账，原生表达

桌面 T10.150 解决的是「处处加粗、框中套框、平灰无纵深、颜色不表意、动效零散」。Android 的病是同一批，所以药方同源：**同一套令牌与语义**，但**用 Android 自己的骨架表达**——M3 顶栏、底部导航胶囊、底部面板、系统返回、edge-to-edge 与 TalkBack，而不是把桌面网页缩小。

六条原则：

1. **四档纵深。** `chrome`（底栏 / 侧轨）→ `page`（页面，顶部叠极淡的品牌环境光）→ `card`（卡片，1dp 发丝边；浅色加短柔阴影）→ `popover`（面板、菜单、读数气泡，浮层阴影）。卡片内部分组用 `raised` 填充或发丝线，不再画带边小卡片。
2. **颜色只说意思。** 品牌渐变 `brand1 → brand2` 只用于：顶栏品牌块、底部导航选中胶囊、主卡左上光晕、登录页标识。数据系列只用 `chart-1…8`；成功 / 警告 / 危险只表达状态；数字、费用、变化值一律主文字或次级文字色（T10.154 §4.1、T10.156 §2.4）。
3. **层级靠字号与色阶，不靠字重。** 正文 400；标签、按钮、导航、分段 500；标题与数字 600。系统中文字体在多数机型上只有常规与粗体两档（500 显示为常规、600 显示为粗体），与桌面 Windows 同一处境，所以其余位置不加粗。
4. **少一层框，少一行框架。** 查询摘要并入顶栏副标题并兼作筛选入口；范围分段永远一行（放不下就横向滚动）；大按钮降为卡内行动行。
5. **动效只解释状态变化。** 挂载时揭示一次，后台刷新不重播；选中态滑过去；按压即时回弹；读数气泡从触点弹出。系统「移除动画」、动画倍率 0、墨水屏时全部瞬时完成。
6. **诚实优先于好看。** 未知值是「不可得」加虚线空槽或斜纹空档，绝不画成 0 宽的条或 0 高的点；历史数据带时钟与观测时间并淡化；预测永远带可见的「预测」标签。

### 2.2 为什么不选另外两条路

| 备选 | 不选的理由 |
|---|---|
| M3 动态取色（Material You，随壁纸变色） | 图表系列色、额度分档色与桌面同一身份会随壁纸漂移，对比度无法事先证明；四端统计口径一致之外，视觉身份也要一致 |
| 毛玻璃 / 大面积模糊 | `minSdk 26`，`RenderEffect` 要 API 31；低端机与墨水屏代价高，且会降低数字对比度 |
| 在现有样式上继续打磨 | 用户明确要求「视觉要大改造」；D1–D14 多数是体系问题，局部打磨已做过 T10.130–T10.138 多轮 |

## 3. 令牌

所有值集中在新文件 `ui/foundation/LedgerTokens.kt`（§8 A0）。示意图 CSS 与本表逐项一致；对比度由任务日志附带的脚本按 WCAG 2.x 相对亮度公式算出（与契约里的 `wcagContrast` 同一公式，半透明色先与底色合成）。

### 3.1 颜色角色（单一色源，#237 定值）

| 角色 | 用途 | 深色 | 浅色 | 墨水屏 | 对应桌面令牌 |
|---|---|---|---|---|---|
| `chrome` | 底部导航、侧轨、系统栏底 | `#0A0C10` | `#ECEEF2` | `#FFFFFF` | `--color-bg-app` |
| `page` | 页面底 | `#0D0F13` | `#F4F5F7` | `#FFFFFF` | `--color-bg-page` |
| `card` | 卡片、小组件容器 | `#15181E` | `#FFFFFF` | `#FFFFFF` | `--color-bg-panel` |
| `raised` | 卡内浮起块、分段轨道、输入框底、热力 0 级、进度条轨道 | `#1B1F26` | `#EEF0F3` | `#F2F2F2` | `--color-bg-elevated` |
| `selected` / `onSelected` | 分段选中胶囊及其文字 | `#2A303B` / `#F2F4F7` | `#FFFFFF`（加 1dp 阴影）/ `#0F1729` | `#000000` / `#FFFFFF` | `--color-bg-elevated-2` |
| `popover` | 底部面板、菜单、对话框、读数气泡 | `#1D2129` | `#FFFFFF` | `#FFFFFF`（2dp 黑边） | `--color-bg-popover` |
| `text` | 主文字、所有数字 | `#F2F4F7` | `#0F1729` | `#000000` | `--color-text-primary` |
| `muted` | 次级文字、标签、未选中分段 | `#C3C8D2` | `#3B4556` | `#333333` | `--color-text-secondary` |
| `faint` | 三级文字、说明、坐标、未选中导航 | `#9AA2B0` | `#5D6778` | `#595959` | `--color-text-tertiary` |
| `divider` | 装饰发丝线（卡片边、行分隔、网格） | 白 7%（`0x12FFFFFF`） | `#0F172A` 8%（`0x140F172A`） | `#000000` | `--color-border` |
| `outline` | 功能边界：输入框、复选框、未知值虚线槽、覆盖外日历格、焦点外框 | `#737B8A` | `#7A8392` | `#000000` | （新增） |
| `primary` | 选中、焦点、当前期、链接式文字按钮、额度「充足」 | `#6B9DFF` | `#1F5FD6` | `#000000` | `--color-primary` |
| `primaryFill` / `onPrimaryFill` | 主按钮底与文字 | `#2F6BE6` / `#FFFFFF` | `#1F5FD6` / `#FFFFFF` | `#000000` / `#FFFFFF` | `--color-primary-fill` |
| `primaryContainer` / `onPrimaryContainer` | 选中底（筛选芯片选中、导航胶囊的纯色回退） | `#5B8CFF` 14%（压在卡片上约 `#1F283E`）/ `#D6E3FF` | `#1F5FD6` 9%（约 `#EBF1FB`）/ `#123F99` | `#E6E6E6` / `#000000` | `--color-primary-soft-bg` |
| `accent` | 次强调（与 `primary` 并列的第二种强调文字） | `#A78BFA` | `#6D4AE0` | `#000000` | `--color-accent` |
| `brand1` → `brand2` | 身份渐变（135°） | `#5B8CFF` → `#8B6CFF` | `#3B6FF5` → `#7C5CF0` | 纯黑 | `--color-brand-gradient` |
| `brandSoft` | 导航选中胶囊、主卡光晕 | 上两色 24% → 18% | 16% → 12% | 纯黑胶囊 | `--color-brand-gradient-soft`（桌面 20/14、12/8；胶囊面积小，Android 各提 4 个百分点） |
| `success` / `successText` | 状态图形 / 状态小字 | `#4ADE80` / `#4ADE80` | `#15803D` / `#166534` | 黑 | `--color-success` / `-text` |
| `warning` / `warningText` | 偏紧、历史数据 | `#FBBF24` / `#FBBF24` | `#A15C07` / `#8A4B00` | 黑 | `--color-warning` / `-text` |
| `danger` / `dangerText` | 告急、错误 | `#FB7185` / `#FB7185` | `#C81E3C` / `#C81E3C` | 黑 | `--color-danger` / `-text` |
| `*Soft` | 状态徽标底（压在卡片上） | 同色 12% | 同色 8–10% | 白底 + 1dp 黑边 | `--color-*-soft-bg` |

规则：

- **每个角色只写一次色值。** `MobileV2Palette` 的旧字段在 A0 里改为从上表派生的兼容别名，调用点随各任务逐步迁移：`background` = `page`，`surface` = `card`，`surfaceContainer` = `raised`，`surfaceContainerHigh` = §3.2 的 M3 `surfaceContainerHigh`（深色 `#1D2129`、浅色 `#E9EBEF`、墨水屏 = `raised`），`blue` = `primary`，`onBlue` = M3 `onPrimary`，`blueSoft` = `primaryContainer`，`green` = `successText`，`amber` = `warningText`，`violet` = `accent`，`danger` = `dangerText`，`outlineVariant` = `divider`，新增 `outline`。这样契约 #234「Android 三套配色的正文色都过 WCAG AA」仍检查到真正用于文字的那一档（浅色 `chart-2 #8972FE` 在 `raised` 上只有 3.12:1，所以 `violet` 不能指向它）。`surfaceContainerHigh` **不能**别名到 `popover`：现有 8 处调用里 6 处把它当卡内较深的填充（`V2KpiGrid` 瓦片、`V2CompositionCard`、`V2ProviderCard`、`V2QuotaProgressBar` 降级轨道、`V2ModelCostDistribution`、`V2AtomicComponents` 中性徽标），浅色指向白色 `popover` 会变成白上白；只有两处读数气泡改用 `popover`：`TrendChartCanvas` 随 A3，`HeatmapCanvas` 随 A6。浅色 `#E9EBEF` 上 `text / muted / faint / primary` 为 14.98 / 8.10 / 4.79 / 4.80:1，`outline` 3.21:1。
- **小组件不再有自己的 `pick(day, night)`。** `WidgetColors(night)` 直接取 `LedgerPalettes.Dark / Light`，`*Argb`（圆环位图）用同一 `Color.toArgb()`；危险色不再另写 `#FF625A` / `#D93025`。契约 #237 改为断言「`WidgetTheme.kt` 没有任何 `0x` 色值字面量，全部角色经 `LedgerTokens` 派生」，原先「两份拷贝逐项相等」的比对随之删除。
- **`res/values*/colors.xml` 与 `styles.xml` 只保留启动窗口需要的底色**，深色等于 `page`（`#0D0F13`）；浅色刻意也取深色页面色 `#0D0F13` 而不是 `#F4F5F7`，避免冷启动白闪（T10.95 回退，XML 注释写明，T10.177），`colorAccent` 等于 `primary`；由 JVM 测试比对 XML 与 `LedgerTokens`。
- **分隔线规则（#237 的第二半）。** `divider` 是装饰性的，WCAG 1.4.11 不要求它 ≥3:1，但**只允许出现在「边界已由别的方式表达」的地方**：卡片边（卡片本身有底色差与圆角）、同一列表内的行分隔（行高 ≥48dp 且内容左对齐）、图表网格、卡内分组（组间距 ≥12dp 或有组标题）。凡是线条是唯一线索的地方（输入框、复选框、未知值虚线槽、日历覆盖外格、焦点、墨水屏的全部分隔），一律用 `outline`（≥3:1）。`MobileV2PaletteContrastTest` 恢复为：`outline` 对 `page / card / raised / popover` 全部 ≥3:1；`divider` 在深浅色落在 1.1–2.0:1（既不隐形也不变粗）；墨水屏两者 = 纯黑。
- **深色阴影不可见，所以深色卡片靠 1dp `divider` 边与顶部 1dp 内高光（白 3.5%）成形；浅色卡片用 1dp 边加短柔阴影。**

#### 对比度（深色 / 浅色 / 墨水屏）

| 前景 | 在 page | 在 card | 在 raised | 在 popover |
|---|---|---|---|---|
| text | 17.41 / 16.39 / 21.00 | 16.13 / 17.87 / 21.00 | 15.00 / 15.66 / 18.76 | 14.64 / 17.87 / 21.00 |
| muted | 11.43 / 8.86 / 12.63 | 10.59 / 9.67 / 12.63 | 9.85 / 8.47 / 11.29 | 9.61 / 9.67 / 12.63 |
| faint | 7.46 / 5.24 / 7.00 | 6.92 / 5.71 / 7.00 | 6.43 / 5.00 / 6.26 | 6.28 / 5.71 / 7.00 |
| primary | 7.21 / 5.25 / 21.00 | 6.68 / 5.73 / 21.00 | 6.21 / 5.02 / 18.76 | 6.06 / 5.73 / 21.00 |
| accent | 7.05 / 5.19 | 6.53 / 5.67 | 6.07 / 4.96 | 5.93 / 5.67 |
| successText | 11.01 / 6.54 | 10.20 / 7.13 | 9.48 / 6.25 | 9.26 / 7.13 |
| warningText | 11.49 / 6.24 | 10.65 / 6.80 | 9.90 / 5.96 | 9.66 / 6.80 |
| dangerText | 7.13 / 5.19 | 6.61 / 5.67 | 6.14 / 4.96 | 5.99 / 5.67 |
| outline（非文字，要求 ≥3） | 4.50 / 3.51 | 4.17 / 3.83 | 3.88 / 3.35 | 3.79 / 3.83 |
| divider（装饰，要求 1.1–2.0） | 1.18 / 1.17 | 1.21 / 1.17 | 1.23 / 1.17 | 1.24 / 1.17 |

墨水屏所有状态色与强调色都是纯黑，对比度同 `text`。其余成对组合：深色 `primaryFill` 上白字 4.81、浅色 5.73；深色 `onPrimary #0A0C10` 在 `primary` 上 7.36；`onPrimaryContainer` 11.38 / 8.43；`primary` 在 `primaryContainer` 上 5.51 / 5.05；选中胶囊文字 12.03（深）/ 17.87（浅）；未选中分段文字 9.85 / 8.47；导航未选中标签在 `chrome` 上 7.61 / 4.92；`onErrorContainer` 12.35 / 9.36；浅色 `success #15803D` 作为图形在 `raised` 上 4.39（图形只需 ≥3，文字改用 `successText`）；文字三档在 `raised` 上的梯度 muted / faint = 1.53（深）/ 1.69（浅），满足契约 #234 的 ≥1.4。

### 3.2 Material 3 `ColorScheme` 映射

A0 把 `TokenLedgerTheme` 从 `MainActivity.kt` 移到 `ui/foundation/LedgerMaterialTheme.kt`，所有槽位显式赋值（未赋值的槽会回落到 M3 默认紫色系，这是 D11 的来源之一）。

| M3 槽位 | 深色 | 浅色 | 说明 |
|---|---|---|---|
| `primary` / `onPrimary` | `#6B9DFF` / `#0A0C10` | `#1F5FD6` / `#FFFFFF` | Switch、进度环、日期选择器选中 |
| `primaryContainer` / `onPrimaryContainer` | `#1F283E` / `#D6E3FF` | `#EBF1FB` / `#123F99` | 纯色版，供 M3 组件使用 |
| `secondary` / `onSecondary` | `#A78BFA` / `#0A0C10` | `#6D4AE0` / `#FFFFFF` | = `accent` |
| `secondaryContainer` / `onSecondaryContainer` | 同 `primaryContainer` | 同左 | 导航指示器回退色、筛选芯片 |
| `tertiary` / `onTertiary` | `#2DD4BF` / `#0A0C10` | `#0D9488` / `#FFFFFF` | = `chart-3`，基本不用 |
| `error` / `onError` | `#FB7185` / `#0A0C10`（7.27） | `#C81E3C` / `#FFFFFF`（5.67） | |
| `errorContainer` / `onErrorContainer` | `#3A1620` / `#FFD9DF` | `#FDE8EC` / `#7A0E24` | 契约 #236「Android 错误横幅用 onErrorContainer」继续成立 |
| `background` / `onBackground`，`surface` / `onSurface` | `page` / `text` | 同左 | |
| `onSurfaceVariant` / `surfaceVariant` | `muted` / `raised` | 同左 | |
| `surfaceContainerLowest` | `#0A0C10` | `#FFFFFF` | 深色 = `chrome`，浅色 = `card` |
| `surfaceContainerLow` | `#15181E` | `#F7F8FA` | 深色 = `card` |
| `surfaceContainer` | `#1B1F26` | `#EEF0F3` | = `raised` |
| `surfaceContainerHigh` | `#1D2129` | `#E9EBEF` | 深色 = `popover` |
| `surfaceContainerHighest` | `#2A303B` | `#E3E6EB` | 深色 = `selected` |
| `surfaceDim` / `surfaceBright` | `#0A0C10` / `#2B313D` | `#E3E6EB` / `#FFFFFF` | |
| `inverseSurface` / `inverseOnSurface` / `inversePrimary` | `#E6E9EF` / `#15181E` / `#1F5FD6` | `#1D2129` / `#F2F4F7` / `#6B9DFF` | Snackbar、纯文本 Tooltip |
| `outline` / `outlineVariant` | `outline` / `divider` | 同左 | M3 的语义与本文件一致：`outline` 重要边界，`outlineVariant` 装饰 |
| `scrim` | `#030509` 66% | `#0F172A` 28% | 桌面 `--color-bg-scrim` |
| `surfaceTint` | = `page` | = `page` | 关闭色调抬升；本项目不用 `tonalElevation` |

墨水屏：`primary / secondary / tertiary / error = #000000`，`on* = #FFFFFF`；所有 `surface*` 为 `#FFFFFF`，只有 `surfaceContainer = #F2F2F2`；`errorContainer = #FFFFFF` 配 `onErrorContainer = #000000`（靠边框区分）；`outline = outlineVariant = #000000`。

浅色的对话框、底部面板、菜单**不**用偏灰的 `surfaceContainerHigh`，而由 `LedgerComponentDefaults` 显式传 `popover`（白）加浮层阴影，与桌面白色浮层一致；深色两者恰好相同。

### 3.3 纵深、阴影与色调面

| 档 | 深色 | 浅色 | 墨水屏 |
|---|---|---|---|
| L0 外壳 / 页面 | `chrome` / `page`；页面顶部 420dp 内叠两团径向光（`brand1` 12% 于左上、`brand2` 8% 于右上；桌面 `--color-ambient` 为 10% / 7%，手机首屏更短，略提） | 同形，8% / 6% | 无 |
| L1 卡片 | `card` + 1dp `divider` 边 + 顶部 1dp 白 3.5% 内高光；无投影 | `card` + 1dp `#0F172A` 6% 边 + 短柔阴影（桌面 `--shadow-card`） | 1.5dp 黑边，无阴影 |
| L2 卡内块 | `raised` 填充，无边 | 同 | `#F2F2F2` 或 1dp 黑边（二选一，不叠加） |
| L3 浮层 | `popover` + 浮层阴影 + 1dp 白 5% 边（桌面 `--shadow-float`） | 白 + 浮层阴影 + 1dp 墨 6% 边 | 2dp 黑边 |

Compose 落法：深色卡片边用 `Modifier.border(1.dp, divider, shape)`，内高光在 `drawWithCache` 里画一条 1dp 线；浅色阴影用 `Modifier.shadow(elevation = 2.dp, shape, ambientColor = …, spotColor = …)`（彩色阴影 API 28 起生效，26–27 回落为黑色，可接受）。一律 `tonalElevation = 0.dp`。主卡（今日、专属看板）另叠 `brandSoft` 左上径向光晕：`Brush.radialGradient` 在 `drawBehind` 中绘制，不参与布局、不做动画。

### 3.4 形状

| 令牌 | dp | 用于 | M3 `Shapes` |
|---|---|---|---|
| `xs` | 6 | 表格内徽标、「预测」标签 | `extraSmall` |
| `sm` | 8 | 分段胶囊、芯片、输入框、来源字母块 | `small` |
| `md` | 12 | 按钮、分段轨道、方形图标按钮、读数气泡 | `medium` |
| `lg` | 16 | 卡片；API < 31 时小组件外框回退 | `large` |
| `xl` | 20 | 底部面板顶角、对话框、海报预览 | `extraLarge` |
| `full` | 50% | 变化胶囊、状态徽标、导航指示器、进度条 | — |

同心规则：容器半径 − 内边距 = 内部控件半径（轨道 12 − 内缩 4 = 胶囊 8）。墨水屏卡片半径统一 8。小组件外框仍优先用系统 `system_app_widget_background_radius`。

### 3.5 间距、尺寸与图标（令牌名）

| 令牌 | dp | 用于 |
|---|---|---|
| `LedgerSpace.hairline` | 2 | **唯一合法的半格**：标签贴数值、图标贴文字、热力格间隙、读数行距 |
| `xs` | 4 | 同组内的紧贴：行内元素、分段轨道内缩、行标题与说明 |
| `sm` | 8 | 同组内的分隔：芯片间距、卡内小段落、图例项 |
| `md` | 12 | 卡片之间、卡内分组之间、行的上下内边距（与 24dp 内容构成 48dp 行） |
| `lg` | 16 | 页面左右边距（< 600dp）、卡片内边距 |
| `xl` | 20 | 分区眉题上方 |
| `xxl` | 24 | 页面左右边距（≥ 600dp）、空态上下 |
| `xxxl` | 32 | 大段落分隔、全屏空态 |

尺寸（`LedgerSize`）：触达 48；导航栏 80（+ 系统手势区）；顶栏 64；分段轨道 48（胶囊 40）；主按钮 48；芯片可见 32、触达 48；状态点 6；身份点 8；图标 16 / 20 / 24；品牌块 28；来源字母块 32（额度页 36）；数据条 4、概览额度条 6、额度页额度条 8；热力格 10。

厚度（`LedgerStroke`，不受栅格约束但必须用常量）：发丝线 1；墨水屏卡边 1.5；焦点环 2；当前期曲线 2.25；上一期虚线 1.5（5/4）；网格虚线 1（3/4）；日历当前查询描边 1.5。

图标：沿用已有依赖 `material-icons-extended`，不引入新字体或图标库。导航选中用 `Icons.Filled.*`、未选中与其余位置用 `Icons.Outlined.*`（形状差异是非颜色的选中线索）。尺寸三档：16（贴文字）、20（行内与卡内动作）、24（顶栏与导航）；现有 `V2_ICON_TEXT / INLINE / ACTION = 14 / 18 / 22` 随 A0 改为 16 / 20 / 24，契约 #231「Compose 侧不把等宽字体套在含中文的文本上，图标尺寸只有两档」同步改值。

### 3.6 间距栅格定值（#235）

**决定：** 4dp 基础栅格，2dp 半格只能经 `LedgerSpace.hairline` 使用。理由：桌面 `--space-1…` 是 4px 栅格；T10.79 原型定的是 2/4/8/12/16/20/24/32；M3 也是 4dp 栅格。

**现状：** 契约 #235 目前检查的是 2dp 栅格（偶数即可，附近出现 `divider` / 进度条字样就放行），所以 6/10/14/18/22/26 今天都算合规。本次按 `padding(…)` / `spacedBy(…)` 的参数复核 `mobile/**`：6dp 39 处、10dp 38 处、14dp 14 处、18dp 3 处、22dp 2 处，另有 1/2/3/5/7/13/4.5dp 共 17 处。契约当前只拦下三处：`ui/calendar/V2CalendarMonthGrid.kt` 的 `padding(1.dp)`、`ui/charts/TrendChartCanvas.kt` 读数的 `spacedBy(1.dp)`、`ui/foundation/V2AtomicComponents.kt` 徽标的 `size(5.5.dp)`（T10.166 分支已把读数行距改回 2dp）。

**归位方式：** 不做全局替换。§4 为每个组件给出间距；A0–A10 重写到哪个组件，就把哪个组件的旧值归位。组件规格没写到的残余值按下表：

| 旧值 | 同组内（元素贴元素） | 组与组之间 |
|---|---|---|
| 1、3 | 2（`hairline`）或 4 | — |
| 5、6、7 | 4 | 8 |
| 9、10、11 | 8 | 12 |
| 13、14、15 | 12 | 16 |
| 18 | 16 | 20 |
| 22、26 | 24 | 24 |

三处已知越格直接定值：

- `V2StatusBadge`：圆点 5.5 → **6**（`LedgerSize.statusDot`）；内边距 7×3 → **8×4**；圆点与文字间距 4.5 → **4**；形状由圆角 8 改为全圆角，高度由 11sp/16 行高加 2×4 得 24dp。
- `V2CalendarMonthGrid`：删除每格 `padding(1.dp)`；年视图格子固定 **10dp**，行列间隙 **2dp**（`hairline`），整月是一个点击目标（§7.4），格子里不再写日期。
- 趋势读数：行距 1 → **2**（`hairline`）。

**契约 #235 改写为：** `padding / spacedBy / Spacer / offset` 只接受 `LedgerSpace.*` 常量或 0 与 4 的倍数字面量；`size / width / height` 接受 `LedgerSize.*` 常量或 4 的倍数；厚度类（`border / strokeWidth / drawLine`）只接受 `LedgerStroke.*`。原来按「附近 8 行里有没有 divider 字样」放行的启发式删除——同一个 1dp 放在不同位置结果不同，守不住。新规则按路径逐步生效：A0 先对 `ui/foundation/**` 生效，每个任务完成后把自己的路径加入检查范围，A10 合入时覆盖全部 `mobile/**`。

### 3.7 字阶（CJK + 等宽数字）

**尺寸档（`LedgerFont`，8 档）。** 名称不变，与 Web 原型 `src/prototypes/android-dashboard-prototype.css` 的 `--type-*` 同名同值（契约 #229「Compose 主看板字阶与原型 --type-* 逐个对齐」）。变化三处：`subtitle` 17 → 16、`title` 21 → 20、`headline` 28 → 24，向 M3 与桌面 T10.150 的常用档靠拢；A0 同步改原型 CSS 的三个值。

| 档 | caption | label | body | subtitle | title | headline | displaySmall | display |
|---|---|---|---|---|---|---|---|---|
| sp | 11 | 12 | 14 | 16 | 20 | 24 | 32 | 40 |

**文字样式（`LedgerType`，新增，只引用尺寸档）：**

| 样式 | 档 / 行高 | 字重 | 字距与特性 | 用于 |
|---|---|---|---|---|
| `numXL` | display / 44 | 600 | −0.02em，`tnum` | 今日主数、专属看板主数 |
| `numL` | displaySmall / 36 | 600 | −0.02em，`tnum` | 复盘趋势主数、年历总量 |
| `numM` | headline / 28 | 600 | −0.01em，`tnum` | 费用副数、额度页百分比、专属看板构成格 |
| `numS` | subtitle / 22 | 600 | `tnum` | 行尾数值、次级指标 |
| `titleL` | title / 28 | 600 | −0.01em | 顶栏标题、面板标题 |
| `titleM` | subtitle / 24 | 600 | 0 | 卡片标题 |
| `titleS` | body / 20 | 600 | 0 | 卡内小节标题（「时段明细」） |
| `bodyL` | subtitle / 24 | 400 | 0 | 对话框正文、登录页 |
| `body` | body / 22 | 400 | 0 | 正文、说明段落 |
| `label` | body / 20 | 500 | 0 | 按钮、分段、行标题 |
| `labelS` | label / 16 | 500 | +0.01em | 导航标签、芯片、徽标 |
| `meta` | label / 18 | 400 | 0 | 行说明、时间、副行 |
| `caption` | caption / 16 | 500 | +0.02em | 坐标刻度、图例、分组眉题；**可交互与正文的硬下限** |

**M3 `Typography` 15 槽**（契约 #229 要求全部经 `LedgerFont`）：displayLarge → display，displayMedium → displaySmall，displaySmall / headlineLarge / headlineMedium → headline，headlineSmall / titleLarge → title，titleMedium / bodyLarge → subtitle，titleSmall / bodyMedium / labelLarge → body，bodySmall / labelMedium → label，labelSmall → caption。注意 `bodyLarge`（`Text()` 的默认样式）由 14 变 16、`bodyMedium` 由 12 变 14：A0 要先找出没写字号、依赖默认样式的 `Text()`，逐个改为显式 `LedgerType`。

- **字体族：** 不设全局 `fontFamily`，用系统 Sans（拉丁 Roboto、中文 Noto Sans CJK）。`res/font` 里的字体只给海报渲染器（`SharePosterRenderer`）用。数字用 `fontFeatureSettings = "tnum"`，不用 `FontFamily.Monospace`（契约 #231）。
- **CJK 行高：** 多行中文正文行高 ≥ 1.5 倍（14/22）；单行标签可到 1.4；中文不加字距，只有 `caption / labelS` 加 0.01–0.02em。
- **数字不换行，按长度降档：** 格式化后 ≥9 个字符降一档（`numXL → numL`），≥11 个字符再降一档，与桌面 `is-long / is-longer` 同一思路；数值 `maxLines = 1`、`softWrap = false`；标签与副行可换行、不截断（T10.156 §2.4）。
- **大字体：** 字号全部用 sp；图标、触达区、间距用 dp 不放大。Android 14 起系统对大字做非线性放大，示意图按线性 200% 画，属最坏情况。宽度 < 360dp 或 `fontScale ≥ 1.5` 时进入「纵排模式」（§6.2）。
- **摆件字阶**（`AmbientFont`）仍是显式例外，但数字字重统一 600、`tnum`；删除 8sp 的 `micro` 档（现有 5 处用法），全屏摆件上的可读文字 ≥ 11sp，9sp 只留给展示页里不可交互的缩略预览。

### 3.8 图表配色 1…8（与桌面同序）

| # | 色相 | 深色 | 浅色 | 在卡片上（深 / 浅） | 墨水屏编码 | 默认用途 |
|---|---|---|---|---|---|---|
| 1 | 蓝 | `#6B9DFF` | `#2F6BE6` | 6.68 / 4.81 | 实线 2.5dp、实心填充 | 当前期、单系列、热力色阶、输入 |
| 2 | 紫 | `#907ADC` | `#8972FE` | 5.08 / 3.56 | 长虚线 6/3、45° 斜纹 | 第二系列 |
| 3 | 青 | `#2DD4BF` | `#0D9488` | 9.55 / 3.74 | 点线 2/3、点阵 | 输出 |
| 4 | 琥珀 | `#FBBF24` | `#D57501` | 10.65 / 3.29 | 点划线、交叉斜纹 | — |
| 5 | 玫红 | `#FB7185` | `#D41340` | 6.61 / 5.29 | 长划线 10/4、横纹 | — |
| 6 | 绿 | `#3FE480` | `#16A34A` | 10.68 / 3.30 | 细实线 + 圆点标记 | — |
| 7 | 天蓝 | `#3DBDF7` | `#1D85C3` | 8.31 / 4.04 | 短虚线 3/3 + 方点 | — |
| 8 | 橙 | `#FB923C` | `#D34C04` | 7.85 / 4.37 | 实线 + 三角标记 | — |

- 网格 `chartGrid`：深色白 6%、浅色墨 7%、墨水屏 `#8C8C8C`（3.36:1）；坐标文字 `chartAxis`：`#8F97A5` / `#5D6778` / `#333333`（在卡片上 6.04 / 5.71 / 12.63）。
- 色值为色弱方案 B（用户决定 U-4，T10.187 与 T10.177 同批实施），桌面 `--chart-1…8`、桌面静态壁纸与 Android `LedgerTokens` 同值同序。8 个槽位两两之间，在 Machado 2009 严重度 1.0 模拟下的 CIEDE2000 最小值为：深色 deutan 6.38、protan 8.02、tritan 3.63；浅色 6.38、5.97、4.25。全部高于 T10.161 门槛 5.8 / 5.4 / 3.3，余量约 10%。第 9 名起的「其他」用 `muted`（深色 `#A5ACB9`、浅色 `#586273`）。分槽测试向量见共享夹具 `fixtures/tool-chart-slots-v1/slots.json`，色值见同目录 `palette-b.json`，桌面、壁纸与 Android 的测试都读它们（R-30、R-39）。
- 浅色 8 色在白卡上全部 ≥3:1（最低 `chart-4` 3.29），在 `page #F4F5F7` 上也全部 ≥3:1（最低 `chart-4`、`chart-6` 3.02），所以浅色图表可以画在卡片上，也可以直接画在页面上；全屏摆件浅色版直接画在页面上时 8 色都满足 3:1（是否仍只用 `chart-1` 由设计决定）。比页面更深的表面不满足：`raised #EEF0F3` 上 `chart-4`、`chart-6` 只有 2.89:1，§4.7 来源行数据条的「`raised` 轨道 + 身份色填充」待另行处理。
- 上一期一律用 `chartAxis` 色虚线，不占系列色。
- **工具身份色：** `toolChartSlot(name)` 取代 `AuditPresentation.kt` 的四色 `stableToolColorIndex`，按工具名映射到固定槽位，色系沿用桌面 `colorForTool`：antigravity、gemini、copilot → 1（蓝）；codex、marvis、hermes → 2（紫）；pi、qwen、cline → 3（青）；opencode、workbuddy → 4（琥珀）；reasonix、deepseek（含 deepseekgui、dsh）、grok、kilocode → 5（玫红）；claude、qclaw → 6（绿）；kilo、kimi（含 kimidesktop）、trae → 7（天蓝）；minimax、zcode、roo、goose → 8（橙）；未登记的工具按名字哈希落槽。同一视图里两项撞槽时，排名靠后的顺延到下一个空槽（按排名确定，可复现）。模型排行不用分类色，统一 `chart-1` 数据条（排名本身已编码次序）。桌面已改用同一张槽位表（T10.173 V-Q6 决定，T10.178 实施，T10.187 起两端同值）。
- **热力色阶（5 级，图例即真值）：** 深色 `raised`、`chart-1` 28%、50%、74%、100%；浅色 `raised`、20%、40%、66%、100%；墨水屏 `#F2F2F2 / #C8C8C8 / #969696 / #5A5A5A / #000000`。0 级 = 已知为 0 的 `raised` 实心格；1–4 级按本视图参与量化的非零已知日的 25/50/75 分位（四舍五入取最近秩）切分：年度日历与月面板取整条全年 axis，近 12 周热力（实体页、摆件、挂件）取所画窗口。**覆盖外 = 只有 1dp `outline` 边的空格；未来 = 2.4dp 小点（`faint` 85%；55% 不到 3:1）**；当前查询范围 = 填色内缩 1.5dp（月面板 3.5dp）后外沿 1.5dp `text` 框，框只落在底色留白上，不直接画在色阶填色上。月面板日期数字：本级填色先按 alpha 合成到面板底色，再在两个候选文字色里取对比度高者，每级每主题 ≥4.5:1（T10.209，R-69）。桌面年度日历仍按峰值 `rhythmLevel` 分档，与这里的分位量化不同，见 `docs/BACKLOG.md`。

### 3.9 动效令牌（对应桌面原语）

全部经 `ledgerTween(durationMillis, enabled, delayMillis = 0, easing = …)`（契约 #232「Compose 主看板的动效走统一时长，并且墨水屏与系统关动画时退化成 0」）；`enabled = false` 时时长与延迟都压成 0。`FAST_MILLIS / STANDARD_MILLIS / EMPHASIZED_MILLIS` 保留名字，改为 160 / 260 / 420，其余新增。

| Android 令牌 | 时长 | 曲线 | 桌面原语 | Compose 做法 |
|---|---|---|---|---|
| `PRESS` | 90ms | `EaseOutQuart (0.25, 1, 0.5, 1)` | `.tl-press` 缩到 97% | 离散对象（按钮、卡片、分段、图标按钮）：`collectIsPressedAsState()` + `animateFloatAsState(0.97f)`；列表行保留 M3 水波纹，不缩放 |
| `FAST`（state） | 160ms | `EaseOutQuart` | `--motion-hover` | 颜色类状态：选中文字色、Switch、芯片 |
| `POP` | 180ms | `EaseOutQuart` | `tl-pop-in` | 菜单、读数气泡：淡入 + 从 97% 放大，原点在触点 |
| `UPDATE` | 240ms | `EaseOutQuart` | T10.156 §6.3 | 用户主动改变查询或档位后的条宽、数字、重排；**后台刷新立即完成，不动** |
| `STANDARD`（scale） | 260ms | `EaseOutExpo (0.16, 1, 0.3, 1)` | `tl-enter-scale` | 对话框从 98% 落定；底部面板保留 M3 默认弹簧（系统手势手感） |
| `INDICATOR` | 360ms | `EaseOutExpo` | `useSegmentedIndicator` | 分段胶囊与导航胶囊的偏移与宽度；**首帧直接落位不滑** |
| `EMPHASIZED`（enter） | 420ms，位移 10dp | `EaseOutExpo` | `tl-enter-up` | 切一级页、切复盘页签：新页淡入并上移 10dp，旧页 90ms 淡出 |
| `GROW` | 420ms | `EaseOutExpo` | `tl-grow-x` | 数据条、额度条挂载时从起点生长 |
| `STAGGER` | 每项 40ms，最多 4 项 | — | `--motion-stagger` | 只用于首次进入的卡片；骨架屏不逐卡延迟 |
| `CHART_REVEAL` / `CHART_UPDATE` | 700ms / 450ms | `EaseOutCubic` | `getChartAnimation` | 曲线首次揭示（裁剪矩形由左向右）/ 用户切换指标或范围后的形变 |
| `LIVE` | 1800ms 循环 | `EaseOutQuart` | `.tl-live-dot` | 同步中的状态点呼吸环；空闲时静止 |
| `SPIN` | 900ms 循环 | 线性 | `.tl-spin` | 刷新图标旋转，只在刷新进行中 |

## 4. 组件规格

### 4.1 顶栏（`V2TopBar`）

- 64dp 高，内容左 16、右 4；背景 `page`，内容滚到其下方时切为 `chrome` 并出现底部 1dp `divider`（`FAST`）。
- 左：28dp 品牌块（`brand1 → brand2` 135° 渐变、圆角 8、白色 16dp 账本层叠图形；读屏忽略），间距 12；标题 `titleL`；副标题 `meta` `faint` = 查询摘要（「全部设备 · 更新于 14:30」），后跟 14dp 下拉箭头。**副标题就是筛选入口**：整块（标题 + 副标题，≥48dp 高）点按打开筛选面板；有筛选生效时摘要写出条件（「2 台设备 · codex」）并在箭头旁加 6dp `primary` 圆点。长摘要可展开读全文。取消「TOKENLEDGER」眉题与单独的查询摘要行。
- 右：48dp 图标按钮（24dp 图标，`muted`）：分享（今日、复盘；T10.172 Q6 推荐保留顶栏分享）、刷新（进行中 `SPIN`）、设置。额度页只有刷新与设置。最多三个图标，320dp 下不挤标题。
- 专属看板：左侧返回箭头替代品牌块，标题前 10dp 身份色点，副标题为面包屑「复盘 · 来源 / codex · 今日 · 全部设备」。
- 纵排模式（§6.2）：隐藏品牌块，副标题下移为顶栏下方独立一行，可换行，不截断。
- 查询范围切换或后台刷新时，顶栏保留固定高度的状态槽，短暂刷新只显示底边进度条；正常、刷新和稳定状态之间切换不得改变顶栏测量高度或推动范围控件及内容。离线、过期及错误的稳定状态仍显示文字，完整刷新状态由 TalkBack 读出（T10.217）。

### 4.2 底部导航与侧轨（`V2NavigationBar` / `V2NavigationRail`）

- 容器 `chrome`，顶部 1dp `divider`；80dp + 系统手势区。四项：今日 / 复盘 / 额度 / 展示。
- 选中：64×32 指示胶囊填 `brandSoft` 横向渐变（墨水屏为黑胶囊白图标），图标 `primary` 且切换为实心变体，标签 `text` `labelS`；未选中：线框图标与标签均为 `faint`。
- M3 `NavigationBarItem` 的指示器只接受纯色、且每项各自淡入，做不到「一个胶囊滑过去」：实现上与分段控件共用一套自绘指示器（测量各项位置，单个胶囊用 `INDICATOR` 移动），读屏树仍是标准的 tab 语义；做不到时回退为 M3 纯色 `primaryContainer` 指示器。
- 宽度 ≥ 600dp 或横屏：`NavigationRail`，容器 `chrome`，右侧 1dp `divider`，顶部放品牌块，项目同上。

### 4.3 分段控件（`V2SegmentedToggle`，范围与复盘页签）

- 轨道：`raised`、圆角 12、内缩 4、高 48（随字体放大：`max(48, 文字行高 + 16)`），无边框（墨水屏 1.5dp 黑边、白底）。
- 选项：`label` `muted`；选中项文字 `onSelected`，并带 1dp `primary` 描边（墨水屏除外，R-18）；背后是一枚**滑动胶囊**：`selected` 底、圆角 8、浅色加 1dp 短阴影、深色加 1dp 顶部内高光，`INDICATOR` 动效在选项间移动。每项仍是 `Role.Tab` 或单选语义，带 `selected` 与状态描述（契约「Android dashboard range and insight selectors expose one selected radio option」保留）。
- **永远一行：** 范围轨道按内容取宽（每项最小 48dp），放不下时整条横向滚动，溢出侧 28dp 渐隐，选中项自动滚入视野；复盘页签等分宽度，放不下时同样横向滚动。不再折成两行。宽度按最宽文案推出，调用点不写死（契约「Android 分段控件按最宽文案定宽，调用点不写死」）。等分宽度的轨道里文字放不下时，依次把左右留白从 8dp 收到 4dp、逐级缩字到 11sp；仍放不下才折两行，现行生产界面走不到这一步（T10.177 R-31、R-35）。在 320dp × 200% 下引入五段分段控件的任务须让轨道随两行文字长高（契约的轨道高度改为最小高度），不得截断或出省略号（R-40）。
- 「自定义」是轨道右侧 8dp 外的 48dp 方形按钮（`raised`、圆角 12、日历图标）；自定义生效时胶囊离开轨道、按钮切为 `primaryContainer` + `primary` 图标，副标题写出具体日期。
- 墨水屏：胶囊为黑底白字，无动画。

### 4.4 卡片与分区

- 标准卡：`card`、圆角 16、内边距 16、卡间距 12、页边距 16（≥600dp 为 24）；纵深见 §3.3。
- 卡片标题行：`titleM` + 右侧可选文字按钮（`primary` `label` + 14dp 箭头，如「查看全部」，触达 48）；标题与内容间距 12。
- 卡内分组：`divider` 发丝线（上下各 12）或 `raised` 块，二选一；**不再在卡内画带边小卡片**。
- 分区眉题（卡片外，如「需关注 · 1」）：`labelS` `faint`，上方 20、下方 8。卡外不再出现 21sp 的大分区标题；专属看板的「模型组成」「活跃日历」「最近明细」改为各自卡片的 `titleM` 标题。
- 主卡（今日、专属看板）：`card` 之上叠 `brandSoft` 左上径向光晕。

### 4.5 KPI 与数字

- **主数块：** 眉题 `label` `muted`（「有效 Token」）→ 数字 `numXL` `text` → 变化行：中性变化胶囊 + `meta`「较昨日同期」→ 副行 `meta`（「输入 920K · 输出 360K」）。费用列右对齐：`caption`「预估费用」+ 14dp 眼睛（隐藏费用开关，48dp 触达）→ `numM` → 变化胶囊（比较基线与左侧共用，不重复写）。
- **次级指标条（卡内，`V2MiniMetric`）：** 等宽 2–3 格，格间 1dp 竖向 `divider`，无外框；每格 `caption` 标签 → `numS` 数值 → `meta` 副行。
- **专属看板构成格：** 同上，2×2，行间 `divider`；「输入 / 输出」格标签前 8dp 色点与上方 8dp 构成条同色（`chart-1` / `chart-3`），缓存与记录数格无色点（缓存单列，不并入构成条）。
- **变化胶囊（中性）：** 高 22、全圆角、`raised` 底、`labelS` `muted`、12dp 箭头 + 带符号百分比；**不用红绿或琥珀表达好坏**（T10.154 §4.1、T10.156 §2.4）。基线状态只有四种说法（T10.172 P1-2、P2-2、P2-3）：`±x.x%`、「新增」、「基线缺失」（云端上期未经证明，不画上一期线）、「无自动基线」（今年 / 全部）；后三种用同一中性胶囊、不带箭头。
- **口径切换芯片（有效 / 含缓存）：** 高 28、圆角 8、`raised` 底；内容「**有效** ⇄ 含缓存」——当前口径 `text` 600、下一口径 `faint`，满足 DESIGN §6.2「卡头显示当前口径与下一口径」；整卡 Switch 语义不变（读屏：「当前有效 Token，双击切换为含缓存的总 Token」）。「含缓存」按 T10.156 §0.1 与 T10.172 Q8 推荐项，避免与范围「全部」撞名；Q8 若另选，只换这两个字。

### 4.6 徽标、芯片、标签

- **状态徽标（`V2StatusBadge`）：** 高 24、全圆角、内边距 8×4、6dp 圆点 + 4 + `caption`；色调 `*Soft` 底 + `*Text` 字；中性为 `raised` 底 `muted` 字。墨水屏透明底 1dp 黑边、无圆点。
- **筛选芯片：** M3 `FilterChip`，可见高 32、触达 48、圆角 8；未选中 `raised` 底无边，选中 `primaryContainer` 底 + 前置对勾（非颜色线索）。
- **「预测」标签：** 高 20、圆角 6、1dp **虚线** `outline` 边、`caption` `muted`「预测」；虚线边是「这不是实测」的视觉约定，只给预测用（T10.153 §5）。

### 4.7 列表行

- **来源行（工具 / 模型）：** 行高 ≥56；网格 `[8dp 身份点][名称 label + 副行 meta][数值 numS + 费用 meta][16dp 箭头]`，列间 12；行下 4dp 数据条（轨道 `raised`，填充为身份色，长度按可见组最大值），数据条与文字左对齐、不越过箭头列。费用 `muted`，未知写「不可得」（`faint`），隐藏费用写 `¥***.*`。整行点击进入专属看板（水波纹）。
- **明细行：** 标题「codex · gpt-5」`label` + 右侧 `numS`；副行「12:42 · 设备名」`meta`；第三行中性小字「输入 132K · 输出 52K · 缓存读 44K · 18 条记录」`meta` `faint`，**不染色**。点击打开「小时聚合记录」底部面板（§7.5）。
- **定义行（关键上下文、额度详情）：** 左标签 `meta` `muted`、右值 `label` `text` `tnum`，行高 44，行间 `divider`。
- **设置行：** M3 `ListItem`，最小 56，图标 24 `muted` 置于 36dp `raised` 圆角 10 方块，标题 `label`，说明 `meta`，尾部 Switch / 值 / 箭头。

### 4.8 图表与读数

- **趋势线：** 当前期 `chart-1` 2.25dp 圆头曲线（`drawWithCache` 缓存 Path），线下面积自 22% 经 55% 处的 7% 渐隐到 0（与桌面同形）；上一期 `chartAxis` 1.5dp 虚线 5/4；进行中的最后一点画 3.5dp 实心点 + 2dp `card` 描边 + 6dp 18% 光环。
- **坐标：** 左侧刻度槽宽 = 最长刻度文字宽 + 8dp，常规字号约 36dp，上限为绘图宽度的 20%；刻度用紧凑格式（`250K`、`¥30`），文字 `caption` `chartAxis` 右对齐，贴在各自网格线上。现行费用轴按 80dp × 字体倍率预留，320dp 大字下过宽（T10.172 移交第 8 条），随之取消。网格 3 条虚线（顶 / 中 / 0），不画轴线；X 轴只标首、中、末或 5 个整点。柱状从 0 起。
- **读数（点按 / 拖动）：** 图表顶部保留 28–40dp「读数道」，读数气泡只出现在这条道里（`popover`、圆角 12、浮层阴影、`POP`），**永不盖住曲线**；竖向 1dp 虚线指示所选时段，当前期实心点 + 上一期空心点。抬手后读数保留，切换数据或指标时清除（DESIGN §6.2）。气泡内容：时段、本期值、同期值；读屏以 Polite 播报（T10.172 移交第 9 条）。进入该时段明细的动作放在下方表格的行上，不塞进气泡里的小按钮。
- **未知值：** 未知的桶不插值、不画 0；曲线在此断开，该桶位置画一条 `faint` 35% 斜纹竖带（宽 = 0.8 个桶），图例多一项「▨ 费用不可得」；表格对应格写「不可得」（`faint`）。读屏摘要写「周三费用不可得」。哪些桶算未知由数据侧决定（T10.172 C5：日桶费用只信 `dailyCosts`）。
- **明细表：** 列「时段或日期 / 本期 / 同期 / 箭头」，`tnum` 右对齐，行高 ≥40，行分隔 `divider`；默认最近 3 行，标题行右侧「展开全部」；**每行可点**并带动作说明，进入该时段或该日明细（T10.172 P2-9 的读屏路径）。
- **空图：** 当前期为空时不画任何线（包括 0 线），卡内说明「这个范围还没有可画的数据」并给出调整范围的行动（契约「Android 空图表说人话，不画占位横线」）；上一期缺失时只画当前期，图例写「基线缺失」或「无自动基线」。今年 / 全部范围不出现空趋势（T10.172 C4）。
- **构成条：** 8dp 高、全圆角、段间 2dp 间隙；每段颜色与下方图例点一致；未知部分不画段，以「未计入：不可得」说明。
- **动画：** 首次挂载 `CHART_REVEAL`；用户切换指标或范围后 `CHART_UPDATE`；后台刷新直接画新数据；关动画时直接画终态。

### 4.9 额度：条、环与状态

- **一个整数槽，三端同一分档：** 所有表面（今日卡、额度页、摆件、小组件、读屏）显示同一个整数「可用 = 100 − round(已用)」，并**按这个显示值**分档：≥50 充足、<50 偏紧、<20 告急（T10.172 P1-1 与 Q2 推荐项；D4 阈值不变）。避免「显示 20%、却画成告急色」。
- **颜色：** 充足 = `primary`，偏紧 = `warning`，告急 = `danger`；三端一致（桌面 `QuotaPanel` 已是蓝 / 琥珀 / 红，本方案把 Android 应用的「充足 = 绿」改为蓝，小组件保持蓝）。
- **数字不染色：** 百分比 `numM`（额度页）/ `numS`（概览、小组件）`text` 色、`tnum`，后跟 `caption`「可用」。
- **一行写完状态：** 窗口标签（「每周额度」「Codex · 每周」）始终在标题行，不被状态词替换；元数据行 = 档位词 · 重置时间（· 历史数据），档位词偏紧用 `warningText`、告急用 `dangerText` 并前置 14dp 警示图标，重置时间 `faint`。这延续契约「Android 额度行副标题写窗口，不复述状态词」与「Android 额度窗口的重置与状态合成一行」的意图；档位由文字说出，颜色不再是唯一线索，原先告急档的 1dp 描边可以取消（契约 #238 随之改写）。
- **条：** 额度页 8dp、概览 6dp、全圆角；轨道 `raised`；填充从左生长（`GROW`）。墨水屏：白轨道 + 1dp 黑内描边、黑填充；告急再加斜纹。
- **历史数据：** 条仍按档位着色，但填充 45% 不透明（「不是现在」）；元数据行前置时钟图标 +「历史数据」（`warningText`）+ 观测时间「07-15 12:40」（额度页外层只写到分钟，完整时间戳留在详情，契约「Android 额度页外层只写到分钟，完整时间戳留在详情」）。
- **不可用 / 错误 / 需授权：** 不画条、不画 0；位置放 `outline` 1dp 虚线空槽 + 原因文字 + 恢复动作（「去设置授权」「重试」）。
- **速度（T10.153 §5.2，逻辑见 T10.172 C7）：** 每个百分比窗口下一行「[预测] 照此速度，重置时约用 60%」；语气：中性 `muted`、警示 `warningText`、危险 `dangerText`；速度行不复用充足 / 偏紧 / 告急等级词；历史、已用完、不支持时不显示。「预测」标签见 §4.6。
- **来源标识：** 两字母块（Cx / Cl / AG，`raised` 底、`labelS` 600 `muted`），不用厂商标志或厂商色。
- **圆环（小组件、摆件）：** 直径沿用 DESIGN §6.4（2×2 40dp、4×2 58dp、单来源 72dp），线宽约为直径的 10%、圆头；轨道 `raised`；中心只放百分比（`numS` 600）；Provider 名与「窗口 · 档位」在圆环**下方** 8dp 处，两行居中（修 D13）。

### 4.10 按钮

- 主按钮：`primaryFill` 底白字、圆角 12、高 48、`label`；每屏至多一个（登录、生成海报、空态主行动）。按压 `PRESS`。
- 色调按钮：`raised` 底 `text` 字；描边按钮：1dp `outline`（只在需要明确可点边界时用，如「加载更多」）。
- 文字按钮：`primary` 字、无底，触达 48。
- 卡内行动行（取代整宽大按钮）：48dp 行，左 20dp 图标 `primary` + `label` `primary` 文字，右侧 `meta` 说明 + 16dp 箭头；整行水波纹。
- 图标按钮：48dp 触达、24dp 图标 `muted`；方形变体（范围旁的自定义）用 `raised` 底圆角 12。

### 4.11 空、错、加载、刷新、离线

| 状态 | 呈现 |
|---|---|
| 首次加载（无任何可验证数据） | 同结构骨架：与真实卡片同尺寸的 `raised` 块，**整体**做 1.2s 明暗呼吸（关动画时静止），不逐卡延迟；顶栏与导航照常可用 |
| 刷新中（已有数据） | 稳定画布：原内容保留，顶栏固定高度状态槽不显示临时刷新文案，底边 2dp 不确定进度条（`primary`），刷新图标 `SPIN`；状态切换不改变顶栏高度，读屏仍播报完整刷新状态 |
| 空 | 卡内：40dp `raised` 圆角 12 图标块 + `titleM`「当前范围没有明细」或「没有匹配明细」（按是否设了筛选分开说，契约「Android 空态不把『没有数据』说成『你条件设错了』」）+ `body` `muted` 说明 + 色调按钮「换个范围」/ 文字按钮「清除筛选」；不画 0 值图表 |
| 错误（可恢复） | 已有数据照常显示；卡内放 `dangerSoft` 图标块 + 文字 + 色调「重试」；不整卡涂红 |
| 离线 | 顶栏固定状态槽显示「离线快照 · 截至 14:30」；数据照常显示 |
| 会话过期 | 独立账户状态卡，`errorContainer` / `onErrorContainer` |

### 4.12 面板与对话框

- 底部面板（筛选、额度详情、小时聚合记录、日期）：`popover` 底、顶角 20、M3 拖动把手、标题 `titleL`、内容边距 16；标题与分组标题是读屏 heading（契约「Android filter sheet exposes its title as a TalkBack heading」与「… exposes each filter group as a TalkBack heading」保留）。
- 日期：M3 `DateRangePicker` / `DatePicker`，容器显式传 `popover`，选中 `primary`，今天 1dp `primary` 圈。
- 对话框：`popover`、圆角 20、`STANDARD` 动效、主行动 `primaryFill`。

### 4.13 分享海报

- **选择界面：** 全屏面板（`page` 底）；周期用分段轨道（今日 / 本周 / 本月 / 今年 / 里程碑，横向滚动）；主预览圆角 20 + 浮层阴影，点开为全屏查看器（DESIGN §6.6）；布局缩略图横向滚动，选中项 2dp `primary` 外框 + 对勾；底部固定主按钮「生成图片并分享」；隐私开关「隐藏费用」，开启后状态写「费用已隐藏」（T10.154 §4.8）。
- **海报本体（`SharePosterRenderer`）：** 五种版式保留各自的艺术方向，统一三件事：页脚品牌块用 §3.1 品牌渐变与账本图形；数据色取 `chart-1…8`；金额标签按 T10.154 §4.8 与 2026-09-24 用户决定——缓存金额写「缓存净节省」且只在净值 > 0 时上图，任何金额上图时页脚加「金额按价格表估算，非账单」。预测永不上海报（T10.153 §6）。

### 4.14 小组件（Glance）

- 颜色：`WidgetColors` 取 `LedgerPalettes`（§3.1）；容器 `card`，内块 `raised`，圆环与进度条的轨道取 `surfaceContainerHighest`（对容器深色 1.34、浅色 1.25，R-17），外框圆角用系统值（API < 31 回退 16）；深浅按实例主题。
- 字：数值 600 `tnum`；组合卡主数 26sp、费用 17sp、行 13sp、说明 11sp；不抵消系统字体倍率，大字时按 DESIGN §6.4 纵向收束。
- **组合卡 4×2：** 上半「本月 · 有效 Token」+ 主数 + 中性变化胶囊 ｜ 右侧「预估费用」+ 金额；发丝线；下半 1–3 行额度：「Codex · 每周」+ 右侧「57% 充足」+ 6dp 条，行距 8；截断写「+N」。
- **额度圆环：** 见 §4.9。
- **单行消耗 4×1：** 「今日 · 有效 Token 1.28M ｜ 预估费用 ¥132.46」一行；最窄版面用批准缩写「预估 ¥132.46」（T10.154 §4.11）。
- 状态：历史（条或环按档位色淡化到 45%，文字「待刷新」+ 观测日期；DESIGN §6.4 的「待刷新」文字保留，琥珀整环取消）、错误（虚线空槽 + 「不可用」）、未登录（「登录后显示」+ 整卡打开应用）、无数据、尺寸不足（明确提示，不静默降级）。无动画。预测不上小组件（T10.153 §6）。

### 4.15 全屏摆件与墨水屏

- 深色摆件底用 `chrome`（`#0A0C10`），不画卡片；数字 `text`、说明 `faint`；只用 `chart-1` 与热力色阶；图例必须带文字（改前全息档的图例线段没有字，见 `LowPowerDisplayAmbientConsoleLandscape`）。
- 摆件字阶见 §3.7；「成本」统一改「预估费用」，「请求」改「记录数」。
- 每分钟 ≤8dp 的防烧屏像素位移保留（REQ-ANDROID-04），它不是装饰动效，按原规则只在非墨水屏、允许动画、未省电且未过热时启用。
- 墨水屏主题：全部补间关闭；无渐变、无阴影、无半透明；层级靠 1.5dp 黑边、字号与留白；图表用 §3.8 的线型与纹理编码；热力用灰阶 5 级 + 当前范围 1.5dp 黑描边；进度用黑填充 + 1dp 黑轨道；选中态一律反白（黑底白字）；进入或重新聚焦时的完整绘制脉冲沿用 DESIGN §6.2。

## 5. 动效规则

1. **只在挂载时揭示一次。** 切一级页、切复盘页签、打开面板、首次加载完成时播放；后台刷新、轮询、同一查询的数据返回不重播（DESIGN §4.4、T10.156 §6.3）。揭示状态用 `rememberSaveable` 记「已播放」，键 = 目的地 + 页签，不含数据版本。
2. **后台刷新立即完成。** 数值、条宽、重排都直接到新值；只有用户主动改变查询、指标或档位时才用 `UPDATE` / `CHART_UPDATE`。
3. **选中态滑过去，不跳过去：** 分段胶囊、导航胶囊用 `INDICATOR`；首帧落位不滑。
4. **数据相关的元素不用回弹曲线**（阻尼比 < 1 的弹簧只留给底部面板这类系统手势）。
5. **数字只做交叉淡入，不逐帧数数；首次渲染直接给真值。**
6. **关闭条件（任一满足即全部瞬时）：** 系统「移除动画」或 `ANIMATOR_DURATION_SCALE == 0`；墨水屏主题；摆件在省电或过热（`thermalStatus ≥ MODERATE`，沿用 `resolveLowPowerPolicy`）时。瞬时 = 时长与延迟压成 0，直接到终态；无限循环（`LIVE`、`SPIN`、骨架呼吸）不启动，改为静态文字状态。
7. **动画倍率：** Compose 的 `tween` 会随开发者选项的动画倍率缩放，所以错开与延迟必须写成 `ledgerTween(delayMillis = …)`，不用协程 `delay()`（手写的等待不会被缩放）。`systemAnimationsEnabled()` 目前用 `remember(context)` 只读一次，A0 改为在 `ON_RESUME` 时重读，用户在系统设置里改完回到应用即生效。

## 6. 无障碍

### 6.1 TalkBack

- 顶栏标题为 heading；副标题整块是按钮：「查询：今日，全部设备，14:30 更新。双击调整筛选」。
- 导航项：「今日，已选中，第 1 项，共 4 项」；选中同时有实心图标这一非颜色线索。
- 分段：`selectableGroup` + 每项 `selected` / 状态描述；滚动轨道里的离屏选项仍可被读到。
- 主数块合并为一个节点：「有效 Token 1.28M，较昨日同期增加 12.4%，输入 920K，输出 360K」；口径芯片是 Switch 语义。
- 图表：一个摘要节点（范围、本期与同期、峰值、不可得的桶）+「查看数据表」动作；明细表每行是可点击节点并带动作说明；读数以 Polite 播报。
- 额度窗口：「Codex 每周额度，可用 38%，偏紧，4 天后重置」；历史写「历史数据，观测于 07-15 12:40，可能已变化」；速度行读「预测：照此速度，重置时约剩 10%」（T10.153 §5.2 的 `ariaLabel`）。
- 日历：每个月是一个节点，读「3 月：合计 1.2M，活跃 18 天，最高 9 日。双击选择日期」（T10.172 C9）；当前查询范围与覆盖外在月摘要里说出来。
- 隐藏费用：「预估费用已隐藏，双击显示」（T10.154 §4.11）。

### 6.2 字体 200% 与 320dp（纵排模式）

触发：可用宽度 < 360dp 或 `fontScale ≥ 1.5`。

- 顶栏：隐藏品牌块，副标题下移独立成行，可换行；图标按钮不变。
- 范围与页签：一行横向滚动，轨道高度随字增高。
- 主数块：主数、变化行、副行、费用块自上而下纵排；数字仍不换行，按 §3.7 降档；所有标签可换行不截断。
- 行：「名称 / 数值 / 箭头」三列改为名称一行、数值一行，箭头贴右上。
- 次级指标条：改为纵向「标签在左 · 数值在右」行（DESIGN §6.2 的 T10.134 规则）。
- 展示页页签与额度胶囊：不截断，换行或滚动；「额度墙」「Codex 订阅」必须完整可见；金额放不下时整体降档，绝不截成「¥132.4」（修 D9）。
- 验收：320×844 与 390×844 在 200% 下无截断、无重叠、无小于 48dp 的触点（示意图 `overview-320-font2`）。

### 6.3 其他

- edge-to-edge：`Scaffold` 消费 `WindowInsets.safeDrawing`（沿用）；页面环境光与顶栏画到状态栏下面，底部导航承接手势区；横屏时 `NavigationRail` 承接左侧 `displayCutout`；登录页消费 IME insets。
- 48dp：所有可点元素，包括芯片、眼睛开关、日历月块、表格行；视觉可以更小，触达不能。
- 对比度：§3.1 表；新令牌进 Kotlin JVM 测试逐项断言（正文 ≥4.5、`outline` 与图表系列在卡片上 ≥3、装饰线 1.1–2.0）。
- 颜色不是唯一线索：状态有文字（充足 / 偏紧 / 告急 / 历史数据）、选中有实心图标或胶囊、预测有虚线标签、未知有斜纹或虚线空槽、变化有箭头与正负号。

## 7. 分屏方向

内容组成随 T10.172 的结论与用户对 Q1–Q8 的回答调整；以下规定每块的**视觉形态与位置**，槽位数量是弹性的。

### 7.1 今日

顶栏（今日 · 查询摘要即筛选入口）→ 范围轨道（一行）→ **主卡**：有效 Token 主数 + 变化行（较昨日同期）+ 预估费用 + 两期迷你趋势（24 小时轴，首中末三刻度，当前实线至「现在」，上一期虚线全天）+ 次级指标条三格：K3 活跃（今日写「活跃时段 11/15 小时」，多日写「活跃天数」并在可证明时带连续天数）、K4 缓存复用率（副行「缓存读 216K」；按用户决定，Android 概览不放缓存净节省）、记录数（副行「较昨日 +348」）——对应 T10.172 C6 / Q3 推荐项与 T10.156 §2.4 → 行动行「查看趋势 · 峰值 13:00 ›」（T10.172 P2-4）→ **额度摘要卡**（最多 2 个窗口，放在来源之前，与 T10.156 §2.1「额度先于趋势与排行」同序）→ **主要来源卡**（前 3 + 其他，行点进工具专属看板）。示意图：`overview-dark`、`overview-light`、`overview-eink`、`overview-320-font2`。

### 7.2 复盘 · 趋势

顶栏 → 复盘页签轨道（趋势 / 来源 / 日历 / 明细）→ **趋势卡**：标题即指标切换（「有效 Token ⇄」点标题切「预估费用」，费用态标题右侧有 ⓘ 帮助与眼睛）→ `numL` 主数 + 中性变化胶囊 → 副行「较昨日同期 · 记录 3,127 条（+348）」→ 图表（读数道 + 左刻度槽，§4.8）→ 图例 →（本月 / 本周 / 自定义时）预测行槽位（T10.172 C7）→ 发丝线 → 明细表（3 行 + 展开全部，行可点）。「按价格表估算，非账单」「人民币按 1 美元 = 7.2 元换算」放进 ⓘ 帮助，不新增常驻说明行（T10.154 §3.5）。示意图：`trend-dark`（有效 Token、读数气泡）、`trend-light`（本周预估费用，周三逐日费用不可得）。

### 7.3 复盘 · 来源

一张卡：标题「工具 ⇄ 模型」切换 + 右侧「Token ⇄ 费用」排序；总量 `numL`；副行「4 个工具 · 3,127 条记录 · 按用量排序」；行样式 §4.7（工具用身份色，模型统一 `chart-1`）；默认 8 行 + 「其余 N 项 · 合计」行 + 「查看全部」。

### 7.4 复盘 · 日历

一张卡：标题「全年用量日历」+ 年份芯片 → `numL` 今年有效 Token → 副行「活跃 74 天 · 当前连续 12 天 · 最长 31 天」→ 图例行（左「少 ▢▢▢▢▢ 多」，右「覆盖外」「当前查询」）→ 12 个迷你月（3 列 × 4 行，10dp 格、2dp 间隙、周一在前、**不写日期数字**）→ 发丝线 → 「峰值 1.94M（07-09）· 点月份打开当月日期」。点月份打开当月底部面板：7 列 48dp 日格，带日期数字与同色阶底，可信日期点入单日复盘，未来与覆盖外不可点（DESIGN §6.2.1 的「点击整个月份」规则）。年视图在 < 360dp 时改 2 列。示意图：`calendar-dark`。

T10.209 的实现与上段的差异（R-69 P2-6）：图例行为「少 ▢▢▢▢▢ 多」后接「覆盖外」「当前查询」「未来」三个样本键，放不下折行；迷你月只画 axis 覆盖到的月份，不固定 12 个；副行只有活跃天数，暂无「当前连续 / 最长」；峰值行暂无日期；字号 150% 起 2 列、200% 起 1 列（窄于 360dp 同样 2 列）；月面板内容可纵向滚动。连续天数与峰值日期见 `docs/BACKLOG.md`。

### 7.5 复盘 · 明细与单日复盘

搜索框（M3 描边样式、`raised` 底、圆角 8、48dp、前置放大镜、清除按钮）→ 明细行（§4.7）→ 「加载更多」描边按钮 / 分页错误行。点行打开**「小时聚合记录」面板**（T10.172 C3 / Q7 推荐项）：时段、设备、工具 · 模型、有效 Token、输入 / 输出 / 缓存读 / 缓存写、记录数、预估费用，并说明「云端按小时聚合」；不显示会话 ID、不提供「按此会话过滤」。单日复盘：顶部上下文卡（日期、返回原查询、记录数与来源数）+ 趋势卡。

### 7.6 专属看板（工具 / 模型）

返回式顶栏（身份点 + 名称 + 面包屑）→ **主卡**（与今日同构：主数 + 占全部工具的比例 + 费用 + 两期图；今年 / 全部不出现空趋势）→ **构成与效率卡**（构成条 + 2×2：输入、输出、缓存复用率、记录数；四格取实体自己的数）→ **关键上下文卡**（活跃时段或活跃天数——不超过范围天数、峰值时段、设备数）→ **组成卡**：工具看板为「模型组成」，模型看板为「使用它的工具」与设备（REQ-DRILL-02、T10.172 C4）；行内带 Token ⇄ 费用、占比、另一口径与记录数，末行「查看全部 N 项」→ 近 12 周活跃热力（§3.8 色阶）→ 最近明细（3 行 + 在明细中查看）。示意图：`entity-dark`、`entity-light`。

### 7.7 额度

顶栏（额度 · 「订阅额度 · 已同步 07-28 11:59」，刷新、设置）→ 分组眉题「需关注 · N」「可用 · N」「历史 · N（默认收起）」→ **Provider 卡**：36dp 字母块 + 名称 `titleM` + 副行来源方式 + 状态徽标 + 详情箭头 → 发丝线 → 每个窗口：「5 小时额度」标签 +「57% 可用」+ 8dp 条 + 元数据行（档位 · 重置相对时间（绝对时间））+ 速度行槽位。诊断信息（投影生成、逐窗观测、抓取与缓存时间、原因）移到详情底部面板，卡内不再嵌深色块（修 D5）。历史组收起时每个 Provider 一行：字母块 + 名称 · 窗口 + 「历史数据 · 07-15 12:40」+ 展开箭头。示意图：`quota-dark`、`quota-light`。

### 7.8 展示

三张同级入口卡（T10.143；T10.172 C8 / Q6 推荐项）：**全屏摆件**（当前模式的实时缩略预览 + 模式分段：一瞥 / 节奏 / 全息 / 额度墙 / 墨水日报，横向滚动 + 墨水屏预览开关 +「进入全屏」主行动）、**添加桌面小组件**（三种类型的静态预览；系统支持固定小组件时直接请求添加，不支持时写出「在桌面长按空白处添加」的步骤，不伪造已添加实例）、**分享本期总结**（最近一次海报缩略 +「生成图片」）。

### 7.9 全屏摆件（D1–D5 版式）

版式沿用 [android-ambient-modes-v1](android-ambient-modes-v1.md)，只换令牌：底色 `chrome`，数字 600 `tnum`，趋势 `chart-1`，热力 §3.8 色阶，额度环 §4.9；图例带文字；叫法与墨水日报按 §4.15。

### 7.10 分享海报

见 §4.13。

### 7.11 设置

分组列表：显示（外观：深色 / 浅色 / 墨水屏 分段；强制横屏 Switch）、展示与能耗（摆件默认模式、墨水屏刷新说明）、账户（邮箱、退出登录——危险文字按钮 `dangerText`）、关于（版本、帮助）。「数据与契约」常驻说明卡移除，口径与新鲜度解释改为各卡片旁的就近帮助（REQUIREMENTS「T10.143 Android 信息架构重构」；T10.172 C8）。断网时不写「已连接 / 已同步」（契约「Android 设置页不替别的屏改口」保留）。实际窗口达到 840dp 且字号低于 150% 时采用两列；中等宽度与宽窗口大字号采用限宽 720dp 的居中单栏。

### 7.12 登录

居中单列（最大宽 420）：48dp 品牌块 + 「TokenLedger」`titleL` + 一句 `meta` 说明；M3 描边输入框（邮箱、密码，48dp）；主按钮「登录」；错误用 `errorContainer` 横幅；键盘弹出时内容随 IME insets 上移。

### 7.13 横屏与平板

按实际窗口宽度和字号分配内容：小于 600dp 保持单栏；600dp 至不足 840dp 使用 `NavigationRail`，内容单栏居中、最大宽 720dp；至少 840dp 且字号低于 150% 时使用主栏与伴随栏。概览配来源，趋势与日历互配，请求与会话配趋势；专属看板左侧为总量、指标、上下文及模型组成，右侧为日历、最近明细及分页，两栏各自滚动并共用查询。设置按相同断点展开两列。字号达到 150% 时，宽窗口回到居中单栏并沿用底部导航与原有触点策略；指标条按所在栏可用宽度排布。设备方向本身不触发分栏。修 D14。

## 8. 实施拆分

### 8.1 视觉任务

原则：A0 先行且单独合入；之后 A1–A10 并行，**源码路径**互不重叠（参考图见 §8.3）。下表路径均省略 `apps/android/app/src/main/java/com/jeidorf/tokenledger/mobile/`。

| 任务 | 路径 | 依赖 | 验收 | 主要波及的参考图 | 建议模型 |
|---|---|---|---|---|---|
| **A0 令牌、主题与原子组件** | 新 `ui/foundation/LedgerTokens.kt`、新 `ui/foundation/LedgerMaterialTheme.kt`；`ui/foundation/MobileV2Palette.kt`（派生 + 兼容别名、图标与尺寸常量）、`V2Card.kt`、`V2AtomicComponents.kt`（徽标、分段滑动胶囊、FullState）、`V2Modifiers.kt`（`pressScale`、卡片纵深）；`ui/hero/V2KpiGrid.kt`（`V2MiniMetric`、`V2MetricDivider`、`V2KpiCard` 只改样式）；`LedgerTheme.kt`（删 `SnapshotPalette`、`LocalLedgerPalette` 与 `Ledger*` 访问器；`ProvideLedgerPalette` 保留签名改为空转，调用点由各任务顺手删除；`LedgerFont` 三个值、`LedgerType`、动效令牌、`systemAnimationsEnabled` 随 `ON_RESUME` 重读）；`MainActivity.kt`（只把 `TokenLedgerTheme` 移出并改为调用）；`AuditPresentation.kt`（`stableToolColorIndex` → `toolChartSlot`）；`widget/WidgetTheme.kt`（颜色块）；`SharePosterUi.kt`（只动预览色板块）；`res/values/colors.xml`、`res/values-night/colors.xml`、`res/values/styles.xml`；`src/prototypes/android-dashboard-prototype.css`（只改三个 `--type-*` 值）；测试：`tests/frontend-contracts.test.mjs` 中 #229 #231 #232 #234 #235 #236 #237 的取源与断言、`src/test/**/MobileV2PaletteContrastTest.kt`、新 `LedgerTokensTest.kt` | T10.166 合入（契约取源已搬到 `ui/**`，该文件当前由它持有） | 除海报渲染器的艺术色与墨水屏灰阶常量外，`Color(0x` 只出现在 `LedgerTokens.kt`；§3.1 对比度逐项断言通过；#235 #237 转绿；M3 全部槽位显式赋值、`tonalElevation = 0`；关动画实时生效；离线编译 + JVM 单测通过 | **全部**（色板变化波及每张图）：先出按屏分组的改前 / 改后联系表，root 与用户确认后再提交 | Opus |
| **A1 导航壳** | `ui/navigation/**`；`ui/controls/V2RangeSelector.kt`、`V2SegmentedControls.kt`、`V2FilterControls.kt`、`V2CustomRangeDialog.kt`；`ui/LedgerDashboardV2Screen.kt` 的壳层（`LedgerDashboardV2Screen`、`V2DestinationContent`、`V2DestinationStateShell`）与今日页区块顺序 | A0 | 顶栏两行化且副标题即筛选入口、范围一行滚动、导航胶囊滑动、页面揭示；320 / 390 / 430、200%、横屏、平板 rail | `LedgerDashboard390 / 320Compact / 430Light / FontScale200 / TabletRail / Landscape / Refreshing* / RefreshingFilterSheet390 / CustomDateRangeDialogLargeText / LongFilterIdentities390`、`T10136UniformViewport*`、`ChartQuotaControl*` | Sonnet |
| **A2 今日** | `ui/hero/V2HeroCard.kt`；`ui/quota/V2QuotaSummaryCard.kt`；`ui/sources/V2ToolDistributionCard.kt` | A0、A1；并入 C6，排在 C2 之后 | 主卡、变化行、次级指标条、行动行、摘要卡；次级指标 0–3 格均不跳版 | `LedgerDashboard390`、`LedgerDashboardAllToken / WeekComparison / MonthComparison / YearWithoutComparison / LongSourceIdentitiesOverview / LongQuotaSummaryIdentity390`、`ChartQuotaOverviewLarge` | Sonnet（并入 C6 时 Opus） |
| **A3 图表与读数** | `ui/charts/TrendChartCanvas.kt`、`V2ChartLegends.kt`、`ChartFormatters.kt`；`ui/trend/V2TrendSection.kt`、`V2TrendTable.kt`、`TrendMath.kt` | A0；C2 → C5 之后或同一人连做；C9 的图表部分并入 | 读数道、刻度槽、未知斜纹、可点明细行、预测行槽位、首次揭示；`V2DeltaGrid.kt`、`V2TrendConclusion.kt` 是死代码，不改 | `LedgerDashboardInsights`、`LedgerDashboardInsightsDataBars`、`ChartQuotaTrend*`、`ChartQuotaSemantics*`（趋势类）、`DailyCosts*` | Opus |
| **A4 额度** | `ui/quota/V2ProviderCard.kt`、`V2QuotaProgressBar.kt`、`V2QuotaSection.kt`、`V2QuotaStateCard.kt`、`QuotaGrouping.kt`（只动呈现）；契约 #238 与三条额度文案契约的取源 | A0；C1 的整数槽之后 | 按显示整数分档、数字不染色、档位文字、历史淡化、诊断面板化、速度行槽位 | `LedgerDashboardQuota*`、`ChartQuotaQuota*`、`ChartQuotaMixedDark` | Sonnet |
| **A5 来源、明细与专属看板** | `ui/sources/V2SourcesSection.kt`、`V2SourceRow.kt`、`V2EntityContent.kt`；`ui/details/**`；`ui/LedgerDashboardV2Screen.kt` 中明细分支；A0 合入后接管 `ui/hero/V2KpiGrid.kt` 的数据参数 | A0；专属看板图表随 A3；并入 C3、C4 | 行样式、身份色撞槽顺延、+N、小时聚合面板、「使用它的工具」 | `LedgerDashboardInsightsSources*`、`LedgerDashboardV2Entity*`、`LedgerDashboardV2LongEntityTitleLargeText`、`LedgerDashboardLong{Detail,Entity,Source}*`、`LedgerDashboardModel*Toggle*`、`LedgerDashboardInsightsPaginationError`、`T10136Model*`、`ChartQuotaSixSources / SourcesDark / Ranking* / ZeroComposition` | Sonnet（并入 C4 时 Opus） |
| **A6 日历与单日复盘** | `ui/calendar/V2CalendarSection.kt`、`V2CalendarMonthGrid.kt`、`V2HeatmapCard.kt`、`V2SingleDayDialog.kt`、`V2DayReviewSummary.kt`；`ui/charts/HeatmapCanvas.kt`；`InsightCalendar.kt`、`InsightCalendarMonths.kt`（量化分级） | A0；并入 C9 的日历部分 | 五级分位量化与图例一致、未来点 / 覆盖外描边 / 当前查询描边、月面板 48dp 日格、月节点读屏摘要；`V2CalendarSummary.kt`、`V2CalendarTable.kt` 不改 | `LedgerDashboardInsightsCalendar*`、`T10118DateCalendarMatrix` | Sonnet |
| **A7 展示与摆件** | `ui/ambient/**`、`LowPowerDisplayScreen.kt`、`AmbientMode.kt`（呈现参数） | A0；并入 C8 的展示部分 | 展示页三入口、摆件令牌化、图例带字、墨水屏编码、200% 不截断 | `LowPowerDisplay*`、`LedgerDashboardEInk*`、`LedgerDashboardWidgetFontScale200` | Sonnet |
| **A8 分享海报** | `SharePosterUi.kt`（色板块以外）、`SharePosterRenderer.kt`、`SharePosterSharing.kt`（只动文案） | A0；C1 的海报叫法之后 | 选择界面重排、五版式统一品牌块与数据色、费用标签与页脚注 | `Share*` | Sonnet（渲染器改动大时 Opus） |
| **A9 小组件** | `widget/TokenLedgerWidget.kt`、`WidgetConfigureActivity.kt`、`WidgetLayout.kt`、`WidgetModel.kt`（只动文案）、`WidgetCycling.kt`（只动呈现）；`src/debug/**/widget/WidgetDesignPreview.kt`；`src/screenshotTest/**/widget/*` | A0 | 组合卡行距、圆环标签位置、历史淡化、错误空槽、「预估费用」、配置页用 M3 令牌 | `widget/WidgetDesignScreenshotTestKt/*`、`widget/WidgetLauncherScreenshotTestKt/*`（DESIGN §6.4 记录的两张 SHA-256 随之更新） | Opus |
| **A10 设置与登录** | `ui/settings/**`；`MainActivity.kt` 的登录与会话界面函数 | A0、A1；并入 C8 的设置部分 | 分组列表、移除常驻口径卡、外观分段、登录页；#235 新规则覆盖全部 `mobile/**` | `LedgerDashboardLandscapeSettings`，新增设置 / 登录预览 | Sonnet |

不改的文件：预览专用或已无调用方的 `ui/trend/V2DeltaGrid.kt`、`ui/trend/V2TrendConclusion.kt`、`ui/calendar/V2CalendarTable.kt`、`ui/sources/V2ModelDistributionCard.kt`、`ui/sources/V2ModelCostDistribution.kt`、`ui/hero/V2CompositionCard.kt`、`ui/quota/V2QuotaWindow.kt`（本任务核对无调用方；额度窗口实际由 `V2ProviderCard.kt` 的 `V2ProviderWindowRow` 绘制，T10.172 C1 / C7 列出的这个文件应改指它）、`ui/controls` 里只供预览外壳用的 `V2MetricModeToggle` / `V2CurrencyToggle`。这些交给 T10.172 C10 删除或改为渲染生产组件。

### 8.2 与 T10.172 候选任务的衔接

同一文件同一时间只能有一个进行中的改动。建议 root 按下表登记：

| T10.172 | 与视觉任务的关系 | 建议 |
|---|---|---|
| C1 叫法、格式与未知值（与 T10.154 A3 合并） | 逻辑层（`LedgerUiLogic.kt`、`V2Formatters.kt`）不属于任何 A 任务；界面文件与 A2、A4、A7、A8、A9 重叠 | 逻辑部分与 A0 并行；界面文案先于对应 A 任务合入，或由同一人连做 |
| C2 同期基线诚实化 | 与 A2、A3 同文件 | 先合 C2，再做 A2、A3 |
| C3 小时聚合记录 | A5 的明细面板 | 并入 A5 |
| C4 专属看板补齐 | A5 与 `V2KpiGrid.kt` | A0 之后并入 A5 |
| C5 费用趋势只信 `dailyCosts` | A3 的未知缺口 | C2 → C5 → A3 同一人 |
| C6 今日页摘要（按 Q3） | A2 | 并入 A2 |
| C7 预测与速度 Kotlin 移植 | 逻辑独立；界面接到 A3、A4 预留的槽位 | 时间按 Q5；槽位先按本文件留好 |
| C8 展示入口与设置瘦身 | A7、A10 | 分别并入 |
| C9 无障碍补强 | A3、A5、A6 | 分别并入 |
| C10 测试与夹具清理 | 删预览孪生会删掉约 25 张参考图 | 最好在 A0 之前合入，减少 A0 重出的图量 |

### 8.3 参考图更新流程（ADR-007）

1. 开工前经闸门跑一次 `npm run android:screenshot` 取基线（本机与 macOS 的字形栅格化可能不同，先记下已有差异，不能算作自己的变化）。
2. 改完经闸门跑 `node scripts/check-android-kotlin.mjs`（编译 + JVM 单测），再跑 `npm run android:screenshot:update`（Gradle `--max-workers=2`）。
3. 为每张变化的参考图出「旧图 | 新图 | 设计示意图」三联对照（示意图来自本任务日志），逐张确认变化有意；不放宽像素阈值，不批量接受。
4. 参考图不按任务独占：每个任务重出其改动波及的全部参考图，并在日志列出清单与联系表；两个任务改到同一张图时，后合入者在合并后的树上重出，不手工挑选二进制冲突的一侧。新增状态的预览写在新的截图测试文件里（如 `QuotaV2ScreenshotTest.kt`），不改别人的测试文件。
5. 按 ADR-007，权威参考图在 macOS 上生成与校验；在 Windows 上生成的图只算 fixture 证据，由 root 在 macOS 上复验后合入，或由 root 明确沿用本机重出的先例。

**建议合入顺序：** C10 →（C1 逻辑、C2 可与 A0 并行）→ A0 → A1、A3（含 C5）→ A2（含 C6）、A5（含 C3、C4）→ 其余任意顺序。A0 之后每合入一个任务，root 跑一次全量截图校验，确认没有越界改到别人的组件。

## 9. 未决问题（需要用户或 root 拍板）

1. **额度「充足」从绿改蓝**（与桌面、小组件一致，§4.9）——会推翻 T10.131 的绿色取值与契约 #238 的「进度条不许出现 `palette.blue`」断言。
2. **历史数据只淡化、不整条改琥珀**（§4.9、§4.14）——需要修订 DESIGN §6.2「统一使用琥珀色『历史数据』」的理解（文字仍是琥珀）与 §6.4「来源 stale 使用琥珀」一句（改为淡化 + 「待刷新」）。
3. **筛选入口并入顶栏副标题**，腾出位置让顶栏保留分享（§4.1；T10.172 Q6 推荐保留顶栏分享）。
4. **「查看变化原因」改名「查看趋势」、取消「继续复盘」**（T10.172 P2-4）——REQUIREMENTS「T10.143 Android 信息架构重构」现写「主行动为『查看变化原因』，次行动为继续复盘」，需要一起改。
5. **一级目的地「今日」在选了本周 / 本月时仍叫「今日」**：建议导航项仍叫「今日」、顶栏标题跟随范围（今日 / 本周 / 本月…），避免「今日」页显示本月数据。
6. **桌面 `colorForTool` 是否改用同一张「工具 → 图表槽位」表**：已定（V-Q6），T10.178 实施分槽，T10.187 起两端色值相同（§3.8）。
7. **参考图在哪台机器上重出**（ADR-007 要求 macOS；A0 会改全部 242 张）。

## 10. 示意图与证据

- 改后示意图：手工 HTML/CSS，390×844（320×844 字体 200%、小组件 400×200），深浅两色 + 墨水屏，经无头 Chrome 渲染；用系统 Noto Sans SC 排版，与 Android Roboto 的数字字形略有差异。
- 改前：对应参考图原样引用。
- 成对对照、令牌色板与计算脚本见 `docs/task-logs/T10.173/`（少量合成对照图）与 root 发布的评审页。

## 用户决定（2026-09-25，root 逐条询问）

§9 的 7 个未决问题，用户看过改前改后示意页后逐条拍板，全部同推荐：

1. **额度「充足」改蓝**，与桌面、小组件一致。推翻 T10.131 的绿色取值与契约「进度条不许出现 `palette.blue`」的旧口径：令牌与原子层由 A0（T10.177）定义，额度界面由 A4 接上。
2. **历史数据只淡化**，并写「历史数据 · 观测于…」（文字仍琥珀），不再整条改琥珀；来源过期改为「淡化 + 待刷新」。DESIGN §6.2、§6.4 的说法由 SSOT 任务 T10.174 第二轮修订。
3. **筛选入口并入顶栏副标题**（「今日 · 全部设备 ⌄」），顶栏保留分享（A1）。
4. **「查看变化原因」改为一行「查看趋势 · 峰值 HH:mm ›」，取消「继续复盘」**（A2）。REQUIREMENTS「T10.143 Android 信息架构重构」的主次行动条文由 T10.174 第二轮同步修改。
5. **底部导航仍叫「今日」，顶栏标题跟随所选范围**（今日 / 本周 / 本月…）（A1）。
6. **桌面 `colorForTool` 改用同一张「工具 → 图表槽位」表**（§3.8）：桌面由 T10.178 实施并复核 T10.161 的对比度，Android 由 A0 的 `toolChartSlot` 落实。
7. **参考图**：开发期间在本机（Windows）重出，作 fixture 证据；Android 视觉批次全部合入后，由用户在 Mac 上一次性重出并校验，再推送。ADR-007 的补充说明由 T10.174 第二轮写入 PROJECT §7。

A0 已登记为 T10.177；A1–A10 在 A0 合入后按 §8.1 与 §8.2 登记。
