
> 本文引用的 docs/task-logs/…、docs/BACKLOG.md 等路径是内部溯源标记，指向维护方私有仓库中未随本仓库发布的任务证据与待办，不是可点击的相对链接。发布范围说明见 [../internal-collaboration-materials.md](../internal-collaboration-materials.md)。

# 桌面视觉与动效焕新 v2（T10.150）

> **实施状态（2026-10-17 按代码核对）**：已实现并合入 main（T10.150）。

- 适用：桌面 React 看板（Tauri WebView2 / WKWebView，浏览器 fixture），深色、浅色、Auto，系统高对比度与 reduced-motion。
- 不适用：Android、分享海报画布（`shareCardRenderer.ts`）、HTML 简报（`reportExport.ts`）的版式。
- 状态：已实现并按区提交（2026-09-24），待用户看过改前改后截图再合入；事实源仍是 [DESIGN §4.4](../DESIGN.md#44-视觉系统主题与浮层)，本文件给出本轮的具体取值与组件规格。
- 来源：2026-09-24 用户反馈“界面太丑，缺乏现代审美的设计和动效”；改前截图与诊断见 `docs/task-logs/T10.150/`。

## 1. 改前诊断

1. **处处加粗，层级失效**：导航、按钮、分段选项、标签、表格工具名几乎都是 600–750。Windows 中文 UI 字体只有 Regular/Bold，≥600 一律渲染成粗体，于是整屏同样“喊”。
2. **框中套框**：顶栏 5 组分段控件各有边框底色；趋势卡里再套一条带边框的小指标条；专属看板卡片→小卡片→趋势卡→小指标条四层嵌套；侧栏动作也是带框按钮。
3. **平、灰、无纵深**：深色是 macOS 旧窗口灰 #1c1c1e，页面与卡片几乎同色，无阴影层级、无环境光；浅色是灰底白卡，同样扁平。
4. **颜色不表达语义**：明细表把成本染黄、缓存染绿、工具名染蓝；工具卡用彩色左边框；图表默认饱和色、方角柱、单日数据画成一整块大柱。
5. **动效零散**：只有 KPI 入场与数字补间；切页、分段切换、浮层、按压都没有反馈。

## 2. 设计原则

1. **层级靠字号与色阶，不靠字重。** 正文 400；标签、导航、按钮、分段选项 500（中文在 Windows 上即 Regular）；标题、KPI 数值与关键数字 600。除页面 H1 与数字外不使用 650/700/750。
2. **少一层框。** 卡片内部的分组用 `--color-bg-subtle` 填充或细分隔线，不再画带边框的小卡片；分段控件是一条无边框的浅色轨道。
3. **四档纵深。** 窗口/侧栏 `--color-bg-app` → 页面 `--color-bg-page`（叠加 `--color-ambient` 环境光）→ 卡片 `--color-bg-panel` + 1px `--color-border` + `--shadow-card` → 浮起层 `--color-bg-popover` + `--shadow-float`/`--shadow-modal`。
4. **颜色只说意思。** 品牌渐变 `--color-brand-gradient` 只用于身份：Logo、导航选中指示、主 KPI 点缀、主按钮。数据用 `--chart-1…8`。成功/警告/危险只表达状态。数字默认主文字色。
5. **动效只解释状态变化。** 挂载时播放一次（切页、打开浮层、加载完成），数据刷新不重播；悬停/按压给即时反馈；选中态滑动过去而不是跳过去；`prefers-reduced-motion` 下全部关闭。

## 3. 令牌（`src/styles/tokens.css`）

| 类别 | 深色 | 浅色 | 用途 |
|---|---|---|---|
| `--color-bg-app` | #0a0c10 | #eceef2 | 窗口与侧栏底 |
| `--color-bg-page` | #0d0f13 | #f4f5f7 | 内容区底 |
| `--color-bg-panel` | #15181e | #ffffff | 卡片 |
| `--color-bg-elevated` | #1b1f26 | rgba(15,23,42,.03) | 卡内浮起块、次级按钮 |
| `--color-bg-popover` | #1d2129 | #ffffff | 菜单、弹层、tooltip |
| 文字 primary/secondary/tertiary | #f2f4f7 / #c3c8d2 / #9aa2b0 | #0f1729 / #3b4556 / #5d6778 | 卡片上约 16/10.6/6.9 与 17.9/9.7/5.7 : 1 |
| `--color-primary` | #6b9dff | #1f5fd6 | 选中、焦点、当前期 |
| `--color-primary-fill` | #2f6be6 | #1f5fd6 | 主按钮底（白字 ≥4.5:1） |
| `--color-brand-gradient` | #5b8cff→#8b6cff | #3b6ff5→#7c5cf0 | 身份点缀 |
| `--chart-1…8` | 蓝/紫/青/琥珀/玫红/绿/天蓝/橙 | 同色相加深 | 图表系列 |
| `--chart-grid` / `--chart-axis` | 6% 白 / #8f97a5 | 7% 墨 / #5d6778 | 网格与坐标 |
| 阴影 | `--shadow-card` `--shadow-card-hover` `--shadow-float` `--shadow-modal` `--shadow-primary` | 同名 | 深色偏“内高光+长投影”，浅色偏“短而柔” |
| 圆角 | card 16 · button 10 · chip 10 · input 8 · modal 20 · md 10 | | 卡片内控件比卡片小一档 |
| 字号 | 11 caption · 12 meta · 13 `--font-size-md` 正文小 · 14 正文 · 15 `--font-size-title` 卡片标题 · 20–22 页标题 · 30 KPI | | |
| 动效 | press 90ms · hover 120ms · pop 150ms · indicator 200ms · enter 200ms · modal 220ms · stagger 20ms；`--ease-out-expo` `--ease-out-quart`；按下 `--press-scale` 97%、图标 94%、宽块 98% | | |

## 4. 动效原语（`src/styles/motion.css`、`src/hooks/`、`src/components/`）

> 2026-12-24 按代码重写。原先写在这里的切页 10px、选中指示 360ms、`.tl-press` 等已不存在。

三条总则：

1. **动效解释发生了什么。** 说不出它在解释什么，就不动。
2. **排版一步到位，画面追上去。** 能用 `transform`、`opacity` 表达的不逐帧改尺寸；只有「展开、收起」走高度，而且只走屏幕里看得见的那一截。
3. **随时能反向。** 从眼前的位置接着走，不先跳到头；减少动态效果时直接到终态，收尾不依赖动画结束事件。

### 4.1 出现（挂载时播一次）

| 关键帧 | 时长 | 用在 |
|---|---|---|
| `tl-enter-up` | enter 200ms，expo，上移 8px | 切页时的页面根 `.app-content > *` |
| `tl-enter-subtle` / `.tl-arrive` | pop 150ms，quart，上移 4px | 等来的内容补上空位 |
| `tl-enter-fade` / `.tl-late` | pop 150ms，quart | 只淡入；`.tl-late` 先等 120ms，「正在读取」只在真的等久了才说 |
| `tl-pop-in` | pop 150ms，quart | 菜单、弹层 |
| `tl-enter-scale` / `-sheet` / `-toast` | modal 220ms，expo | 弹窗 / 侧边抽屉 / 提示。抽屉里分几步走的（添加供应商：选预设，再填表）给 `Sheet` 写 `step`：往下走的从右边接上来，退回去的从左边，只有关闭按钮不动 |
| `tl-grow-x` | enter 200ms，expo，从 `translateX(-100%)` 滑到读数 | 只有额度页和模型费用的数据条 |

离开比出现快一拍，都是 150ms、quart，从哪边来就回哪边去：

| 关掉的东西 | 怎么走 |
|---|---|
| 弹窗、提示、菜单、弹层 | `useExitTransition`：真节点立刻卸载、焦点当场归还，原位留一份不能操作的副本淡出（`src/utils/exitGhost.ts`），弹窗面板落回 8px，菜单收向触发它的按钮。排在一行里的（顶栏分段、页头的返回、卡上的按钮）也用它，写 `pinned`：副本钉在原处、不占位，那一行不会为它多出一格；它要自成一个组件，随组件一起卸载 |
| 侧边抽屉（模型接入的侧栏、会话逐轮抽屉） | 同一个 hook，往右退 24px。原生 `<dialog>` 的副本不在顶层里，遮罩用它自己的阴影代替 |
| ⓘ 说明气泡（`InfoTip`） | 常驻 DOM，来去都走过渡，半路反向从眼前的样子接着走 |

同一个关键帧只配一种时长和曲线。放在正在展开的一块里的内容不再单独播一次。`tl-pulse-ring`、`tl-pulse`、`tl-shimmer`、`.animate-spin` 只表示「还在进行」，空闲时静止。

### 4.2 变化用哪一件

| 看到的变化 | 用哪一件 | 规则 |
|---|---|---|
| 一块内容展开、收起；一行提示来了又走 | `Disclosure`、`DisclosureNote`、`DisclosureDetails` | 150ms；收起途中不能再被点到、Tab 到。父级用弹性纵列排间距：网格的行距收不掉。数据还没读到时传 `ready={false}`，第一次读到的直接就位。要等它展开完才量得准的事（如滚到看得见）写在 `onOpened` 里 |
| 表格某一行的详情 | `DisclosureRow` | 行一步到位再用位移追上去，几百行的表也不逐帧重排 |
| 列表加一项、删一项 | `DisclosureList` | 新的推开，删掉的收完才离开；标识不随内容变 |
| 换顺序、换列数、操作行多一个按钮 | `useMovedItems`、`MoveButtons`、`SettingsActionRow` | 各自从原处滑到新位置，200ms；名次固定的几格换了人就地换上；会换行的小块写 `follow`，整块高度一起走，用弹性盒折行的加上 `align-content: flex-start`；里面有图表的块写 `follow: 'after'`，块一步到位、只让下面的内容滑开 |
| 正在看的表格来了新行 | `useMovedItems` + `tr.is-fresh` | 下面的行让开，新行的底色慢慢褪掉。人停在顶部、没展开也没翻页才自动换上；否则一动不动，只在表格上方出一枚「有 N 条新记录」，点了才换，并回到看得见新行的地方：页首，窄窗里是表格开头（用量明细、请求日志的尾随） |
| 展开箭头 | `DisclosureChevron` | 写在标题前：收着朝右、打开朝下；写在行尾：收着朝下、打开朝上 |
| 数据条 | `Meter` | 换读数时滑过去；等级变了颜色立刻变；列表换名次时整行带着条一起走 |
| 选中项 | `tl-seg` + `useSegmentedIndicator()` | 选中项自身背景透明，胶囊 200ms 滑过去，首帧不滑；`--seg-bg`、`--seg-shadow`、`--seg-radius`、`--seg-inset-x/y` 按控件定制，DOM 与读屏树不变 |
| 按钮忙、完成、失败 | `ActionLabel`、`IconSwap`、`SpinIcon` | 说法盖在原位，宽度不变；忙态晚 120ms 才说，一下就完的不闪。只有图标的按钮（顶栏）忙时留着原色，不跟着禁用变淡；几枚按钮共用一个忙标记时，只有按下的那一枚在转。有结果的写 `tone`：成了绿、没成红，颜色在图标和字上，悬停盖不住，复制按钮处处一样；失败的原因在按钮那一行下面推开，或写在旁边的空位里，按钮不挪位；复制类的说明在再试一次期间留着，有了结果才换 |
| 设置里按完一个按钮的结果 | `SettingsActionRow` 的 `error`、`note` | 写在这一行按钮下面，出错用红字；按钮不动。按出来的结果如果在屏幕外就滚到看得见，打开页面时读到的、人已经滚走时才到的不滚。一张卡里有几组按钮，各写各的；再按一次先收掉上一条，好让同样的结果也看得出是新的 |
| 选中的勾、「生效几项」的小徽标 | `Tick`、`CountBadge` | 勾一直占着位置，在原处长出来、淡掉，旁边的字不动；徽标从无到有时淡入，归零时在原处淡掉 |
| 拨一个开关 | `Switch` | 按下就停在新位置，重读确认前不弹回；保存期间锁住按的那一个 |
| 设置里改完即存 | `SettingsRow` 的 `saveFeedback`、`SettingsToggleRow` | 保存到哪一步写在设置的名字后面：拖过 120ms 才说「保存中…」，存上说一声「已保存」再淡掉，没存上留着「没有保存」和「重试」。三句在同一处接替，名字、说明、控件都不挪；放不下才换到下一行，行高滑过去 |
| 换范围、换筛选、重读 | `useHeldFrame`、`.tl-held` | 旧内容带着自己的标题留在原位，120ms 后才变淡；新的到了直接换上。页头的「更新于」同样留着，读得久了才在原处改口说「正在更新」，宽度不变 |
| 列表换成更短的一批，而人正滚在下面 | `useHeldScroll` | 行当场换，滚动位置留住，页尾 200ms 收上来；短了超过 1.5 屏直接到；变长不播 |
| 时有时无、又不该推动旁边控件的小块 | `.tl-fade` | 一直占着位置，只淡入淡出 |
| 页内跳到某处 | `scrollToElement` | 近的滑过去，超过 1.5 屏直接到；嵌套的滚动层各算各的 |
| 换图 | 图片：新图盖着旧图淡入；图表：`EChart` | 不先清空。图表和标题同一帧画完，旧图盖在上面 150ms 淡出，不一笔一笔补画 |
| 换主题 | 一帧到位 | 换的那一刻停掉所有过渡。挂件窗口有自己的主题：上次的留在本机，打开的第一帧就是它自己的底色 |

### 4.3 按下与悬停

基础层（`src/index.css`）给每个控件同一条规则，组件不自己写过渡：颜色、底色、边框、阴影用 hover 120ms，按下用 press 90ms 缩到 97%（`--press-scale`；图标 94%，宽块 98%）。整行可点的加 `.tl-row`：悬停出底色、按下加深，不缩。能点的东西悬停时不位移。保存自己时被锁住的控件先保持原样，超过 120ms 才变淡、光标才变成禁止。

按钮换了用途（「登录」换成「退出」）要换 `key`，否则旧按钮的底色会在新文字上褪 100–200ms。

### 4.4 读取与等待

- 读到之前不下结论：不写 0、「没有」、「已关闭」。读完可能是空的一列，先照「还没有…」那一行占好位置、不出声（设置里用 `SettingsEmptyRow`）。
- 占位按真实排版画，等来的内容不推动旁边的东西；没人按的后台刷新不出声，没读到时手上的内容也不动。
- 面板不自己打开。弹窗在读取和多步执行期间大小不变。
- 按需加载的页面用 `src/components/lazy.tsx`：120ms 内取到的直接显示，不先闪一屏骨架。

### 4.5 不用

`@starting-style`、CSS anchor positioning、View Transitions API、`interpolate-size`、`linear()`（WKWebView 目标为 Safari 15）；带数据的元素不用回弹曲线；刷新不重播入场；骨架不逐卡延迟；带 `-webkit-` 前缀的写法放在标准写法前面，否则标准写法在构建时被丢掉。

## 5. 组件规格

### 5.1 侧栏
- 底色 `--color-bg-sidebar`（接近窗口色），右侧 1px 细线。品牌：32px 渐变圆角方块 Logo + 名称 15/600 + 副标题 12 tertiary。
- 导航行 44px、圆角 10、14/500、图标 18px tertiary；悬停 `--color-bg-hover-soft`；选中：`--color-primary-soft-bg` 胶囊（由滑动指示承担）+ 主文字色 + 图标 primary + 左侧 3px 渐变指示条。
- 分组标签 11/500 tertiary、字距 0.04em。快捷动作（战报、壁纸）改为与导航同构的次级行，不再是带框按钮。
- 底部状态卡：圆角 12、`--color-bg-subtle`；状态点在扫描/同步时 `tl-live-dot`；扫描/同步为紧凑次级按钮。

### 5.2 顶栏
- 半透明 `--color-bg-header` + 模糊，底部细线；标题与状态行降为次要信息（13/600 + 11 tertiary）。
- 分段控件：无边框轨道 `--color-bg-subtle`、圆角 10、内边距 3、选项 13/500 secondary，选中项主文字色 + 滑动胶囊（深色 `--color-bg-elevated-2`，浅色 #fff + `--shadow-sm`）。可点选项最小 44px（DESIGN §4.4、GLB-03）；轨道内缩 3px，胶囊用 `--seg-inset-x/y` 对齐。
- 战报、主题：幽灵按钮（图标 + 文字），悬停出底色。

### 5.3 按钮
- 主：`--color-primary-fill` 底白字，悬停 `--color-primary-fill-hover` + `--shadow-primary`；次：`--color-bg-elevated` 底 + 1px `--color-border`；幽灵：透明，悬停 `--color-bg-hover-mid`。圆角 10、500 字重；按下与悬停见 §4.3。

### 5.4 KPI 与卡片
- 卡片：圆角 `--radius-card`、1px `--color-border`、`--shadow-card`。卡片标题 14/600（`--font-size-title`、`--weight-title`），副标题 12–13 tertiary。报告是成文的页面，自有一套字号；模型接入各页的卡片标题 12/600。
- 同一页上下排着的卡，内容从同一条左边线开始：概览、请求、额度、报告离卡边 20px，会话与模型接入各页 16px，设置 14px。只有手机那么窄的卡（≤525px）里，主数字与趋势收到 12px。
- 标题和右边的切换、图例、操作在同一行时按中线对齐，标题自己不带下边距。
- 说明与徽标不小于 11px（`--font-size-xs`）；挂件的刻度与实时路由图里的字属于图，不受此限。年历的星期只标一、三、五，放得下 11px；窄于 960px 时一行排六个月。
- KPI：图标块（主 KPI 用品牌软渐变底 + primary 图标；其余中性底 + tertiary 图标）、标签 13/500 secondary、数值 30/600 等宽数字字距 -0.02em、说明 12 tertiary。主 KPI 卡叠一层 `--color-brand-gradient-soft` 顶部光晕。可点击的卡片才有悬停抬升（边框变强 + `--shadow-card-hover`，不位移）。
- 卡内小指标条：去掉外框与格子边框，用细分隔线；变化值用语义软底胶囊。

### 5.5 图表（`src/utils/chartTheme.ts` 单一来源）
- 系列色取 `--chart-*`；坐标文字 11px `--chart-axis`；网格虚线 `--chart-grid`；不画坐标轴线。
- 柱：顶部圆角 [6,6,2,2]、`barMaxWidth` 36、自上而下的同色渐变；线：2.25px、平滑、面积自 22% 渐隐到 0；hover 强调共享阴影。
- tooltip：`--color-bg-popover` 底、1px 边、圆角 12、`--shadow-float`、等宽数字，`pointer-events:none`。
- 动画：不播入场，第一次出现就是画完的样子；换数据见 4.2「换图」，换主题、换语言一帧换完。屏幕外的图一帧画一张。图表库自己的更新时长只在点图例时用到；`reduceMotion` 每次调用实时读取。
- 停在图上读数时来了新数据，提示框留在原位置，只换数字。

### 5.6 浮层
- 菜单/弹层：`--color-bg-popover`、圆角 12、`--shadow-float`、`tl-pop-in` 150ms。
- 弹窗：遮罩 `--color-bg-scrim` 淡入，macOS 另有 6px 模糊，Windows 只压暗（整窗的模糊每一帧都要重算，没有硬件加速时弹窗里的图表只剩三分之一的帧）；对话框圆角 20、`--shadow-modal`、`tl-enter-scale` 220ms。Portal 到 body 与 z-index 次序不变。
- Toast：圆角 12、`--shadow-toast`，浮在内容之上（`.toast-region`），默认在底部，会挡住正在操作的控件时改到顶部（在对话框里确认的，算打开对话框的那一个）；出现与消失都不推动页面。

### 5.7 明细表与设置
- 表头透明 + 底部细线，12/500 tertiary；行 44px、悬停 `--color-bg-hover-soft`、行分隔 `--color-border-row`。数字右对齐主文字色；成本不染黄、缓存不染绿；工具名 = 8px 色点 + 500 字重主文字色。
- 设置：分组卡同 5.4；行标题 14/500、说明 12–13 tertiary；开关、输入与按钮最小 44px。一行里再带出来的内容（余额状态、中转地址）缩进到这一行的文字处（离卡边 40px），中间不画线；画线的地方就是换了一项。只有一句话的行不留控件的位置。补充说明一律用 `InfoTip`，不用原生 `title`。

## 6. 不可破坏的约束

对比度（正文 ≥4.5:1、工具色 ≥3:1，两套主题）；`prefers-reduced-motion` 末尾全局块在 `forced-colors` 块之后并清零 delay；全局 focus-visible 2px 主色描边；系统高对比度映射；浮层 Portal 到 body 且 `confirm-overlay 1020 > modal-overlay 1000 > sidebar 2`；KPI 数值 `nowrap` 与分级缩字；KPI 说明行可换行不截断；长标识两行截断 + `title`；44px 触控目标；骨架屏无逐卡延迟与悬停；首次渲染不从 0 补间；图表 `outerBounds` 而非 `containLabel`、双轴从 0 起、云端基线缺失画空不画 0；标题区拖动命中规则（新增交互元素需可识别或带 `data-window-drag-block`）；图表包体预算。
