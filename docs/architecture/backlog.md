# 结构优化任务池

> 更新：2026-12-23 ｜ 只登记**还没做或需要拍板**的结构问题，每项写明证据、方案和为什么还没做。
> 做完即从本表删除：过程写进提交说明，长期规则才进 `decisions.md`，旧的完成项在 [`history.md`](history.md)。
>
> 能从仓库算出来的数字不抄在这里，看 [`README.md`](README.md)「当前状态」列的命令；
> 必须写的测量值带上日期，用之前先重测。

## 人工待拍板清单

| 编号 | 事项 | 现状与影响 | 推荐选项 |
|---|---|---|---|
| **1. (0)** | 公开仓库红线的敏感词存量 | 存量由 `npm run check:sensitive` 锁住总数，只能减少；文档与普通标识符低风险，少量涉及已落盘的设置字段名、已落库的 Supabase 迁移名与取值 | **分两步**：先清文档与普通标识符；设置字段名与数据库取值用「新增中性取值 + 双写兼容」过渡，不改历史迁移文件名 |
| **2. (W4)** | 锁屏 3 个未接线路板（`wallpaper/lockscreen.rs`） | 3 个 `#[allow(dead_code)]` 函数共 336 行，是一整套可选版式 | **产品定要不要做可选锁屏版式**：不做就整套删，要做就整套留 |
| **3. (R) / 壁纸** | 原生壁纸、古典引文与海报跟不跟随界面语言 | 语言只存在前端，后台定时重画壁纸时拿不到 | **按表面定口径**：导出模板、壁纸、古典引文保持固定中文；若要跟随，再单开 schema 迁移 |
| **4. (W3)** | 命令 `detect_scan_agents` 没有生产调用 | 底层 `scanner::detect_local_agents()` 也只有这个命令在用 | 近期不做设置页引导就连同注册、ACL、mock 一并删除 |
| **5. (X)** | Android 三份 `*ReadFailure` 枚举与 `classify` | 枚举相同，但 `render()` 映射到三套不同资源键 | **维持现状** |
| **6. (S)** | Android 未接线的 `@Composable` | 有完整实现，但没有屏幕用它 | 确认哪些是预留件、哪些已放弃；没确认前不动 |
| **7. (F) / (Z) / 指标键** | 三处低优先约定 | 样式三种写法；两段 SQL 子句重复但有单测防漂移；「有效 Token」等指标名多键并存 | **均维持现状** |
| **8. (设置)** | 十个设置字段存了但没有任何效果 | 没有界面能改，也没有代码读取 | 逐个定「做」或「删」；要删须先确认旧设置文件与旧版本能照常读 |
| **9. (分支审计)** | `scripts/branch-audit.mjs` 与测试约 1,900 行，测试缺一份未公开的文档 | 不在任何门禁里；公开仓库里跑，核对那份文档的 4 条测试必然失败 | 不再用就整套删；要留就把规则写进脚本自身，去掉对外部文档的依赖 |
| **10. (复用率)** | 缓存复用率的小数位与「为零」在各处不一致 | 同一份数据在不同页面读数不同 | 定一个小数位和一种为零写法，全端照办 |
| **11. (工具登记)** | `qwen`、`copilot`、`cline`、`roo`、`kilocode`、`goose` 没有登记显示名、图表色与项目归属 | 显示名取首字母大写，颜色按名字哈希，项目维度里归到「未知」 | 给出正式名字与颜色后登记进两份 fixture；项目归属按能否从日志读到工作目录逐个做 |
| **12. (检测路径)** | Goose 与 Kimi 的「已安装」检测路径和实际扫描路径不同 | 装了但查不到，或查到了却没有数据 | 检测改成看扫描真正读取的目录 |
| **13. (占位型号)** | 七个占位型号没有登记，会出现在「待定价型号」里 | 用户被提示给一个不存在的型号定价 | 登记进 `placeholder_models` |
| **14. (安卓工具名)** | 安卓显示小写的原始工具编号，桌面显示正式名字 | 同一个工具两端叫法不同 | 安卓也读 `tool-display-names-v1`，并重录截图基准 |
| **15. (文件权限)** | 六处普通状态写入用系统默认权限，不是 `0600` | 同机其他用户可能读到 | 逐处看内容：含用量明细与地址的改用私有写入，公开目录缓存不改 |
| **16. (CODEX_HOME)** | 扫描不认 `CODEX_HOME`，额度与接管认 | 改过这个目录的用户看得到额度，却没有用量 | 扫描根目录加上它；先确认不会把别的工具的隔离目录重复计入 |
| **17. (日历口径)** | 行为分析、异常检测、本月、今年与热力图按日历日算，不跟随用户设的每天起始时刻 | 起始时刻设为 4 点时，凌晨的用量在「今日」里算昨天，在热力图里算今天 | 月、年与热力图维持日历；**行为分析改成跟随**，它与「今日」并排显示；异常检测随行为分析一起定 |
| **18. (机器输出)** | 命令行与 MCP 的数字写法、节制提示的阈值与界面不同 | 同一个数两处看着不一样 | 数字改用 `token-format-v1` 与 `estimated-usd-format-v1`；阈值改成与界面同一组 20 / 50 |
| **19. (安卓原因码)** | 两个能上云的额度原因码在安卓只显示通用的「额度来源暂不可用」 | 用户看不出该去电脑上登录还是先跑一次 | 补两句专用文案，中英各一 |
| **20. (安卓来源名)** | 安卓的额度来源名保留账号或团队后缀，桌面与扩展只显示短名 | 同一个来源两端叫法不同；多账号时后缀有用 | **维持现状**，把「多来源要带后缀」反过来补到桌面 |
| **21. (清除标记)** | 云端额度清除没做完的标记只写只删，没有生产代码读它 | 多一个状态文件、一把跨进程锁和约 300 行 | 删掉；「本机停止」标记已经能挡住重启后的上传 |
| **22. (云端迁移)** | 云端有一批要靠新迁移才能改的旧账 | 直传变慢、读数总显示「待刷新」、多余的写入开销 | 攒成一次迁移，按证据一节的顺序做 |
| **23. (旧配置)** | `src-tauri/tauri.legacy.conf.json` 没有任何构建使用 | 每次升版都要跟着改，版本脚本还专门核它 | 删掉，连同版本核对与升版脚本里的对应步骤 |
| **24. (层级与间距)** | 层叠层级没有令牌，间距令牌大多没被用上 | 加一个浮层只能靠试 | 先给层级立六个令牌（内容、吸顶、浮层、弹窗、提示、顶层）；间距只要求新样式使用，不回头批量改 |

## 待拍板项的证据

### (0) 公开仓库红线的敏感词存量

`--tree-ratchet` 只锁总数；「删一处、在别处加一处」由 `--range` 按提交差异拦。存量分三类，清理代价差别很大：

| 位置（2026-12-23 实测） | 占比 | 清理代价 |
|---|---|---|
| Rust 与前端的标识符、界面文案、测试 | 近九成，Rust 最多 | 改标识符，测试跟着改；其中设置字段名写在用户的设置文件里，改名要兼容旧文件 |
| 文档 | 约一成 | 改措辞即可，低风险 |
| Supabase 迁移文件名与 `reason_codes` 取值 | 少量 | **动已落库的数据**：迁移文件名不可改，取值要新增枚举并回填 |

**要拍板的是**：是否接受先清文档与不落盘的标识符，设置字段名与数据库取值用「新增中性取值 + 双写兼容」过渡。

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

### (R) 文案迁移剩下的部分

机械可迁的已经迁完。剩余条数与逐文件分布看两份基线（`npm run check:copy`）。剩下的不要当成「还没翻译」批量处理：

| 类别 | 主要位置 | 处置 |
|---|---|---|
| 需产品拍板 | 安卓 `DailyQuote`、`WallpaperModel`、`RoutingWallpaperRenderer`；桌面原生壁纸 | 见下一节 |
| 导出模板与海报 | `reportExport`、`periodReportExport`、`reportTheme` | 导出件固定中文，除非产品要改导出语言 |
| 数据而非文案 | `settingsNavigation`（检索同义词）、安卓 `QuotaLabels` 与 `RoutingSnapshots`（要认出的上游标签） | 不翻译，翻掉就认不出来 |
| 契约校验文案 | `src/utils/contracts/` | 带稳定错误码，供日志与开发看，不翻译 |
| 遗留与预览 | 安卓 `LedgerFormatting` 的兼容常量（ADR-ARCH-329）、预览夹具、开发期断言 | 不迁 |

安卓改文案时两条容易踩的规则：资源首尾空白会被去掉，分隔符要留在整段模板里（ADR-ARCH-254）；
截图预览默认英文，含中文的预览要补 `locale` 后重录（ADR-ARCH-283）。

### 原生壁纸渲染器卡在「语言从哪来」

`src-tauri/src/wallpaper/` 的中文字面量是画到壁纸图片上的文字。**翻译不是难点，管道才是**：界面语言只在前端的 `localStorage`
（`tokenledger.lang.v1`），`AppSettings` 里没有语言字段，Rust 侧不知道用户选了哪种语言。

**给渲染命令带 `lang` 参数走不通**（ADR-ARCH-228 当天更正）：壁纸有两条渲染路径，
`perform_wallpaper_update` 是定时刷新、前端不在场。只给预览命令带参数，会让「手动刷出来是英文、
定时重画变中文」。所以只剩 A（语言进 `AppSettings` 并合并两份真相，要 schema 迁移）或
B（原生壁纸保持固定中文，与导出模板同一档）——**这是产品决定，拍板前不动 Rust 侧**。

做之前先定一件事：其中 `星期一…星期日`、`%Y年%m月%d日`、`今天/昨天` 这类是**日期本地化**，
换语言应该走 `chrono` 的 locale 而不是自建词表——否则会造出第二套日期格式。

### (W3) `detect_scan_agents` 没有生产调用

三份命令注册表都登记了它，前端只有开发 mock 里有一个分支。它没有已生效的替代物，所以没有随其他死命令一起删
（ADR-ARCH-508/510/511）。**要拍板的是**：它是给设置页引导预留的入口，还是已经放弃。

### (X) 安卓三份 `*ReadFailure` 枚举与 `classify`

`RhythmReadFailure`、`RoutingReadFailure`、`DimensionsReadFailure` 取值逐字相同（`NotDeployed` / `Unauthorized` /
`BadFormat` / `Unavailable`），`classify` 的骨架也相同；登录过期的判断位置已经统一（ADR-ARCH-499）。没有继续合并，因为：

1. 三者的 `render()` 映射到三套资源键（`rhythm_failure_*` / `routing_blocked_*` / `dimensions_failure_*`），
   合成一个枚举要新增按来源分发的分支，不是删除；
2. 三个 `FormatException` 各自断言本模块的契约字段，合并后「哪个契约坏了」就看不出来。

**要拍板的是**：三个读取面的失败提示在产品上是不是同一件事。是，就抽一个通用分类；不是，就维持现状。

### (S) 安卓未接线的 `@Composable`

桌面有 `npm run check:exports`，安卓没有对应判据：接口实现、委托与 Compose 预览都靠约定调用，文本计数只能找候选，
不能当判据。有已生效替代物的旧实现直接删（ADR-ARCH-408）；下面这些没有替代物，像是某个还没做的屏幕要用的零件：
`V2ToolSourceRows`、`V2DonutChart`、`V2QuotaWindow`、`V2SectionHeader`、`V2CalendarSummary`（2026-12-23 实测，五个源集里都只有定义）。

真要删时一次只删一个函数，每次跑 `npm run android:check:offline`。

### (F) 样式有三种并存写法

| 写法 | 用途 |
|---|---|
| 内联 `style` | 运行时算出来的值（占比宽度、工具配色、弹层位置、缩放） |
| 原子类 | 一次性的布局壳（`flex`、`gap-`、`grid`） |
| 自定义类名（`src/styles/`） | 需要复用的视觉规则 |

职责不重叠。本该用类却写成内联的只有 3 处（`GatewayPage`、`ToolStrip`、`QuotaExperimentalPlansCard`，2026-12-06 实测），
不值得为它们立判据；「固定值一律用类」要不要成为约定，由产品与设计一起定。

### (Z) `cloud_sync/pipeline.rs` 里同一段 SQL 子句写了两次

`PENDING_SYNC_WORK_SQL` 与 `RAW_SYNC_LOGS_SQL` 都写着「本机还没清理完的 codex 记录不算待同步」这段子句。
两处不一致会让同步卡住或反复上传，所以有单测 `pending_purge_clause_is_identical_in_both_sync_statements` 断言逐字相等。
没有收成一份：`concat!` 只接受字面量，得为两处引入一个 `macro_rules!`，读 SQL 要多绕一层，不划算。

### 「有效 Token」这个指标名有多个键

同一句「有效 Token」出现在表格列头、指标名、会话统计、挂件文案等多个键下，「模型」「不可得」「预估费用」同样。
大部分是合理的：不同表格的列头各自拥有键，才能各自调整措辞与列宽。真正该统一的是「指标名」这一层，
但先要有人决定哪些位置属于同一个指标名。

### (设置) 十个没有效果的设置字段

`colorblind_palette`、`reduced_motion`、`preferred_terminal`、`panel_shortcut`、`quota_display_mode`、
`quota_refresh_policy`、`display_currency`、`number_unit_style`、`peer_data_dir`、`peer_auto_import_enabled`。

2026-12-23 实测：它们只出现在 `src/types.ts` 的类型与默认值、`src-tauri/src/settings.rs` 的定义、清洗与合并，
以及对应测试里；没有设置界面，也没有任何功能读取。用户手工改了设置文件也不会有变化。
**没有直接删**：设置文件是磁盘格式，删字段要先确认旧文件与旧版本能照常读写。

### (分支审计) 脚本与测试约 1,900 行，但规则写在未公开的文档里

`scripts/branch-audit.test.mjs` 会读一份有意不公开的分支清理手册做逐字比对，所以在公开仓库里有 4 条必然失败（2026-12-23 实测）；
它也因此没有接进任何门禁。**要拍板的是**：还用不用 `npm run branch:audit`。

### (复用率) 缓存复用率在各处写法不同

2026-12-23 实测，公式相同（缓存读 ÷（输入 + 缓存读）），显示不同：

| 位置 | 小数位 | 缓存读为 0 时 |
|---|---|---|
| 桌面明细、缓存流向 | 1 位 | 明细显示 `0.0%` |
| 桌面构成面板 | 整数 | 显示 `0%` |
| 安卓主屏、明细、待机屏 | 整数 | 显示 `0%` |
| 安卓分享海报 | 1 位 | 整项不显示 |

**没有直接改**：这会改变用户看到的数字，也会牵动截图基准。

### (工具登记)(检测路径)(占位型号) 扫描清单里的缺口

`scanner/catalog.rs` 把这些事实放到一处之后才看得清楚，2026-12-23 核对：

- **没登记的工具**：`scanner/tests/catalog.rs` 的 `UNLISTED` 列着这六个账本名；它们的记录来源都是
  `SourceFamily::Unknown`，项目索引不处理。补登记会改变图表颜色，所以要先定名字与颜色。
- **检测与扫描不同路**：Goose 检测配置目录，扫描读数据目录下的 `sessions/sessions.db`（macOS 与 Windows 在另外的位置）；
  Kimi CLI 检测 `~/.kimi`，扫描先读 `~/.kimi-code/sessions`；Kimi 桌面版检测 `~/.kimidesktop`，扫描读应用数据目录。
- **没登记的占位型号**：`dsh-unknown`、`minimax-unknown`、`marvis-unknown`、`hermes-model`、`qclaw-model`、
  `workbuddy-model`、`workbuddy-agent`。扫描器在来源没给型号时写它们，清单却没列。

### (安卓工具名) 安卓直接显示账本里的工具编号

来源、今日与明细用的是 `tool.name` 原文，桌面经 `src/utils/toolDisplayName.ts` 换成正式名字。
改动本身很小，但几乎每张带工具名的截图基准都要重录并人工确认。

### (文件权限) 六处普通状态写入

`private_app_data::write_atomic` 的六个调用方：`gateway/store.rs`（供应商表与路由，密钥在钥匙串）、
`usage/import_store.rs`（外部账本与共享用量）、`cloud_sync/gateway_cloud.rs`、`peer_sync/mod.rs`、
`pricing/feed.rs`、`models_dev.rs`。治理没有顺手收紧：已有文件的权限会随下一次写入改变，属于行为变化。

### (CODEX_HOME) 扫描不认这个变量

2026-12-23 实测：`quota/codex_launch.rs`、`gateway/codex_config.rs`、`gateway/legacy_restore/` 都先看 `CODEX_HOME`，
`scanner/codex.rs` 只从 `~/.codex` 与设置里的附加目录找会话。用户可以手动把目录加进附加目录绕过。

### (日历口径) 哪些统计不跟随每天的起始时刻

2026-12-23 实测，`DayStart::CALENDAR` 的生产调用在 `usage/behavior.rs`、`usage_anomaly/rows.rs`、`usage_dimensions_publish/days.rs`；
本月、今年的起点写在 `usage/day_start.rs` 的 `period_start`；热力图与按日趋势的日期键由统计契约规定为本地日期。
上传云端的按日分片**不能改**：服务端按日整体替换，改边界会让同一天被两种切法各写一次。热力图要改得先改契约和云端 SQL。

### (机器输出) 命令行与 MCP 的写法

| | 命令行、MCP（`machine_report.rs`、`mcp/mod.rs`） | 界面 |
|---|---|---|
| 千级 Token | 两位小数（`1.23K`） | 一位小数（`1.2K`） |
| 999,999 | `1000.00K` | 进位成 `1.00M` |
| 不到一分钱 | `$0.00` | `<$0.01` |
| 预估费用 | `$3.20` | `≈$3.20` |
| 剩余额度分档 | 不高于 20% 节制，不高于 40% 留意 | 低于 20% 告急，低于 50% 偏紧 |

**没有直接改**：输出可能被用户的脚本读取。`--json` 里的数值字段不受影响，只有 `text` 与终端表格会变。

### (安卓原因码) 两个只有通用说法的码

`app_server_auth_required`（要在电脑上登录 Codex）与 `claude_statusline_snapshot_missing`（Claude Code 还没写出第一份读数）。
`QuotaContractTest.cloudReasonsHaveTheirOwnText` 把这两个写成已知缺口，补上文案时删掉那一行。

### (安卓来源名) 后缀的取舍

`QuotaLabels.kt` 的 `CanonicalSuffixed` 只去掉「account usage」这类技术后缀，留下「工作账号」「Team A」；
桌面与扩展按 `quota-display-v1` 的 `providerNames` 一律显示短名。只有一个账号时看不出差别，有两个时桌面分不清是哪一个。

### (清除标记) 谁在读 `quota_remote_clear_pending_v1.json`

`has_remote_clear_pending_at` 与 `has_any_cleanup_pending_at` 只被测试调用；`coordinator.rs` 与 `stop.rs` 只写入、清除。
文件头写的「重启后接着做」没有对应实现。删之前要留意：`coordinator.rs` 把「写标记失败」也算进清除结果，删掉后要核对界面提示不变。

### (云端迁移) 一次迁移要做的事

都不改 RPC 签名；先部署迁移，再发客户端。

1. **直传触发器**：`prefer_direct_usage_v1` 每写一行就按 `left(timestamp, 10)` 找当天的代传行，用不上 `(user_id, machine_id, timestamp)`
   索引。改成 `timestamp >= 当天 and timestamp < 次日` 后，在有 2 万行代传数据时每 500 行从 4.3 秒降到 0.14 秒（本轮治理在本地库实测，部署前要重测）。
2. **v2 的 `stale`**：v2 直接读 `token_logs`，却仍拿物化视图的刷新代次判断，刷新又有 60 秒冷却，于是数据是新的也显示「待刷新」。改成固定 `false`。
3. **共享用量的缓存写入来源**：代传 RPC 要求 `cache_write_tokens` 非空，来源没给时只能写 0，看不出「没有」与「不知道」。补一个「已知」标记，沿用 `cache_write_known`。
4. **下线物化视图与 v1 RPC**：五张物化视图、`sync_state`、`request_refresh` 只服务 v1；桌面与安卓在 v2 缺失时才退回 v1。
   先确认没有旧客户端还在用，再删函数、视图和客户端的退路。
5. **不带时区的旧签名重试**：`cloud_stats/queries.rs` 在 v1 也缺签名时，去掉时区参数再试一次；迁移链里的 v1 从第一份起就带时区，这次重试不会成功。随第 4 步一起删。
6. **多余索引**：`token_logs_user_time_idx`、`_user_machine_idx`、`_user_tool_idx`、`_user_tool_model_idx` 都是后加的 `*_time_id_idx` 的前缀；
   `token_logs_date_idx` 不带用户，客户端查询用不上。删前看线上 `pg_stat_user_indexes`。

### (旧配置) `tauri.legacy.conf.json`

2026-12-23 实测，只有 `VERSIONING.md`、`increment-version.mjs`、`check-version.mjs` 与它们的测试提到它，没有构建命令用 `--config` 指向它。

### (层级与间距) 现状

2026-12-23 实测，`z-index` 在样式里有十七种取值（-2 到 2000），弹窗、气泡与吸顶栏各写各的；
内外边距与间隔直接写像素的约 1,200 行，用 `--space-*` 的约 100 行。

## 已知不稳定用例（不是回归）

| 用例 | 现象 | 判定 |
|---|---|---|
| `gateway::server::tests::real_http_ingress_timeout_and_admission_are_bounded` | 全量并行跑 Rust 测试时偶发失败（真实 HTTP 超时/准入），单独跑与重跑均通过 | 用例会占满进程级的 `REQUEST_SLOTS`，与同时起网关的用例互相干扰；门禁因此固定 `--test-threads=1`，并行全量复跑两次未复现 |
| `android:screenshot` 的 `LowPowerDisplayAmbientPulse*`（`AmbientPulse` 预览） | 偶发像素差异（106 px / 20 行或更大），同一提交连跑两次全套 `--rerun-tasks` 均通过 | **动画类预览**：脉冲相位与动画进度跟真实时钟走，layoutlib 渲染不稳定。遇到时先 `--rerun-tasks` 复跑一次确认；不要为它改业务代码 |

**遇到时的处理**：先 `cargo test <name>` 单跑；通过即记为抖动，不要为它改业务代码。
若要根治，需要把该用例的时间断言改成可控时钟或更大的容差——那是独立任务。

## P3 · 规模问题

### `src/devMockTauri.ts` 很长（**决定不拆，理由见下**）

**证据**：开发期 Tauri IPC mock，只在 `DEV` 且非 Tauri 环境加载，不进生产包。

**方案**：按 IPC 域拆成 `src/devMock/` 目录。

**风险**：低（不影响生产），但收益也低。

**结案结论（2026-12-04）：不做。** 三条理由：
1. **不进生产包**——只在 `DEV` 且非 Tauri 环境动态 import，用户与发布物都看不到；
2. **拆分是「搬状态」而不是「搬函数」**：`installDevMockTauri()` 直接读写十几个模块级可变状态
   （`mockSettings`/`mockHistory`/`mockUnsyncedRecords`…），
   拆出去要么导出一堆 `let` 并加 setter，要么包成一个 state 对象——**两种都比现状更绕**；
3. **它没有消费者压力**：这个文件只在人工走查时加载，一次读完 vs 六个文件来回跳，
   对下一个人来说后者并不更清楚。
若将来 dev mock 需要被拆，触发条件应当是「**要给它写单测**」或「**要在生产构建里复用某个 fixture**」，
而不是行数。

## 待平台验收

真机与模拟器上的 instrumented 交互用例（焦点归还、切页滚动复位、选择组无障碍状态）、macOS 窗口与锁屏行为、
需要 Docker 的 Supabase SQL 回归，本机默认都跑不了，改到相关代码时要在具备条件的机器上补跑。
