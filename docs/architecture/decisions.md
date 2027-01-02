# 结构决策记录（ADR-ARCH）

只追加。每条记录「当时的真实约束 → 做了什么 → 放弃的替代方案 → 代价」。
**只写以后也要遵守的规则**：某一批做了什么、跑了哪些检查，写进提交说明，不在这里新增条目。
结论被后来的改动推翻时，正文保持原样，只在索引里那一行末尾注明「已被取代」。
产品与平台决策在 `docs/PROJECT.md` §7 的 `ADR-NNN`，编号互不占用。

---

## 索引

按主题分组；编号是时间顺序，主题内也按编号排列。新增一条 ADR 后必须同时加进这里
（`npm run check:docs` 不校验本索引，但它是本文件唯一的导航入口）。


### 结构约束与机器判据

- [ADR-ARCH-001](#adr-arch-001) 结构约束必须机器化，而不是写进文档
- [ADR-ARCH-037](#adr-arch-037) clippy 覆盖全部目标，并钉住工具链版本
- [ADR-ARCH-046](#adr-arch-046) Rust 模块搬移必须同时跑前端契约测试
- [ADR-ARCH-048](#adr-arch-048) 环境变量清单成为唯一权威，并由判据双向核对
- [ADR-ARCH-062](#adr-arch-062) 持久化文件清单成为唯一权威，并立为第 8 条判据
- [ADR-ARCH-063](#adr-arch-063) 全量门禁首次在本分支跑通（并把「未覆盖」写清楚）
- [ADR-ARCH-064](#adr-arch-064) 开发脚本索引成为唯一权威，并立为第 9 条判据
- [ADR-ARCH-070](#adr-arch-070) 「判据必须有测试」从约定变成第 10 条判据
- [ADR-ARCH-066](#adr-arch-066) 两条高风险判据补上测试：中文提交主题与跨端版本一致
- [ADR-ARCH-067](#adr-arch-067) 发布产物洁净判据补测试，并修掉一个「整类漏扫」的规则
- [ADR-ARCH-068](#adr-arch-068) Android 小组件预览契约补测试
- [ADR-ARCH-069](#adr-arch-069) 发布前置判据拆成可注入的库，并补 12 条测试
- [ADR-ARCH-024](#adr-arch-024) 把「依赖外部进程的测试」拆成可断言的片段
- [ADR-ARCH-033](#adr-arch-033) 测试里的「先 indexOf 再 slice」定位改成硬锚点，并立成门禁
- [ADR-ARCH-016](#adr-arch-016) index.css 第二批：分享弹窗（并消灭一个 CSS 补丁文件）

### 单一权威实现（前端）

- [ADR-ARCH-002](#adr-arch-002) 展示语义归 utils，组件只负责画
- [ADR-ARCH-003](#adr-arch-003) 共享数据契约归 `src/types.ts`，不归使用它的组件
- [ADR-ARCH-004](#adr-arch-004) 纯逻辑与 React 状态分离：`utils` 不许出现 React
- [ADR-ARCH-005](#adr-arch-005) 品牌图标只保留一份登记表
- [ADR-ARCH-006](#adr-arch-006) 通用小工具归一：同类拼法的第二份实现是缺陷
- [ADR-ARCH-010](#adr-arch-010) 设置页的视图模型与渲染分开
- [ADR-ARCH-011](#adr-arch-011) 额度设置页按来源拆成独立组件文件
- [ADR-ARCH-012](#adr-arch-012) 预测三元组格式化与设置字段一致性各守一处
- [ADR-ARCH-018](#adr-arch-018) 趋势面板的展示语义迁到 utils（组件只负责画）
- [ADR-ARCH-019](#adr-arch-019) 扫「跨模块导入组件文件里的非组件导出」，两类问题一起收
- [ADR-ARCH-022](#adr-arch-022) 预算读数文案归 utils（同一句预算话在三个页面）
- [ADR-ARCH-023](#adr-arch-023) 弹层定位只有一个实现：对齐方式是参数，不是第二份算法
- [ADR-ARCH-025](#adr-arch-025) 报告文档头收进一处：CSP 不是可以有两份的东西
- [ADR-ARCH-026](#adr-arch-026) 公历日算术只有一个实现（周起点是产品规则）
- [ADR-ARCH-027](#adr-arch-027) 对话框焦点管理：只共享能共享的那一半

### 单一权威实现（Rust）

- [ADR-ARCH-007](#adr-arch-007) Rust 侧：持久身份与安全口径各归一处
- [ADR-ARCH-008](#adr-arch-008) 按 home 推导的函数不得读环境变量
- [ADR-ARCH-030](#adr-arch-030) quota 侧两处「同一策略两份实现」
- [ADR-ARCH-031](#adr-arch-031) Claude 额度信封的五处骨架字段收进一个构造器
- [ADR-ARCH-032](#adr-arch-032) 两条余额测试的夹具收成一份
- [ADR-ARCH-034](#adr-arch-034) 三把跨进程状态锁归一个实现
- [ADR-ARCH-035](#adr-arch-035) 三套告警共用一个限流窗口，但各自的条数上限与保留期留在原地
- [ADR-ARCH-036](#adr-arch-036) 扫描器测试的临时目录夹具收成一份（并统一到加固版）
- [ADR-ARCH-036b](#adr-arch-036b) 三套告警状态文件的读写语义收成一份（`private_state`）
- [ADR-ARCH-040](#adr-arch-040) 私有 app data 文件原语搬出额度模块（归属纠正）

### 样式表治理

- [ADR-ARCH-013](#adr-arch-013) 全局样式表的层叠顺序成为显式事实
- [ADR-ARCH-015](#adr-arch-015) index.css 逐块外迁：第一批（模型费用面板）
- [ADR-ARCH-017](#adr-arch-017) 迁移样式块时必须查「特异性 × 加载顺序」，不能只比对同名选择器
- [ADR-ARCH-028](#adr-arch-028) 概览栅栏的旧 CSS 早已失效，而守卫还在守它
- [ADR-ARCH-029](#adr-arch-029) 组件侧样式表里的死类：先排除「动态拼接」再删

### 近似重复的判定

- [ADR-ARCH-021](#adr-arch-021) 近似重复扫描：先判定「为什么有两份」，再决定合不合

### 大文件拆分

- [ADR-ARCH-038](#adr-arch-038) 从 `quota/mod.rs` 切出「怎么找到 codex」：`codex_launch`
- [ADR-ARCH-039](#adr-arch-039) 再切出 `codex_app_server`：进程管理不再住在额度语义里
- [ADR-ARCH-041](#adr-arch-041) 从 `quota/mod.rs` 切出 Claude 族（-2,122 行）（位置已变：`run_claude_statusline_helper` 在 `quota/claude_setup.rs`，找可执行文件在 `quota/claude_cli.rs`）
- [ADR-ARCH-042](#adr-arch-042) 从 `quota/mod.rs` 切出 Codex 本地会话扫描（-765 行）
- [ADR-ARCH-043](#adr-arch-043) 从 `quota/mod.rs` 切出 last-good 持久化（-170 行）
- [ADR-ARCH-044](#adr-arch-044) 从 `quota/mod.rs` 切出信封构造与归一化（-360 行）（位置已变：`stale_from_last_good` 现在是 `quota/local_providers.rs` 描述表的方法，见 567）
- [ADR-ARCH-047](#adr-arch-047) 扫描器测试按被测工具切分（3,898 行 → 九个分片）
- [ADR-ARCH-050](#adr-arch-050) `quota_sync` 的生产代码与测试分开（6,947 行 → 3,629 + 3,300）
- [ADR-ARCH-051](#adr-arch-051) `quota/mod.rs` 的测试外迁：协调器终于只有协调器（2,946 → 969 行）
- [ADR-ARCH-052](#adr-arch-052) `db` 的测试外迁，以及「搬测试」会碰到的两类隐藏依赖
- [ADR-ARCH-053](#adr-arch-053) 壁纸绘制原语独立成 `wallpaper/canvas.rs`
- [ADR-ARCH-054](#adr-arch-054) 壁纸的工具配色与显示名独立成 `wallpaper/tool_chart.rs`
- [ADR-ARCH-055](#adr-arch-055) 壁纸取数与文案独立成 `wallpaper/stats.rs`
- [ADR-ARCH-056](#adr-arch-056) 壁纸的曲线与坐标轴数学独立成 `wallpaper/curve.rs`
- [ADR-ARCH-057](#adr-arch-057) 壁纸拆分收尾：面板与测试外迁，`mod.rs` 只剩入口（4,946 → 821）
- [ADR-ARCH-058](#adr-arch-058) `quota_sync` 的本机状态独立成 `quota_sync/local_state.rs`
- [ADR-ARCH-059](#adr-arch-059) `quota_sync` 的 RPC 传输层独立成 `quota_sync/rpc.rs`
- [ADR-ARCH-060](#adr-arch-060) `quota_sync` 的线上数据形状独立成 `quota_sync/model.rs`
- [ADR-ARCH-061](#adr-arch-061) `gateway` 拆分：测试外迁 + 契约类型独立（2,596 → 1,103）
- [ADR-ARCH-065](#adr-arch-065) 用量维度上传的载荷构造独立成 `usage_dimensions_publish/payload.rs`
- [ADR-ARCH-071](#adr-arch-071) `scanner/other_tools.rs`（1,838 行）按工具拆成八个文件（现为 `scanner/other_tools/` 目录）

### 删除与归属纠正

- [ADR-ARCH-009](#adr-arch-009) 死导出按「无引用」删除，而不是留着当文档
- [ADR-ARCH-014](#adr-arch-014) 转发层只保留有契约理由的那一个
- [ADR-ARCH-020](#adr-arch-020) 年热力图窗口判据外移，并记录 CSS 剩余的收敛结论
- [ADR-ARCH-045](#adr-arch-045) 死代码审计：15 个「零引用」命中，逐个核对后全部保留
- [ADR-ARCH-049](#adr-arch-049) 架构地图跟上九批拆分后的实际边界

### 后续批次（073 起，按编号）

这一段是补录：索引只维护到 072，之后 64 条都没进导航。按编号排列，不再假装分主题；
新增 ADR 仍然应该放进上面的主题分组（`check:architecture` 只校验「有没有进索引」，不校验分组）。

- [ADR-ARCH-073](#adr-arch-073) 逐字重复扫描收尾：网关的锁语义与崩溃恢复各归一处
- [ADR-ARCH-074](#adr-arch-074) 三套告警的测试替身收成一份，并给文档补「当前状态」一页
- [ADR-ARCH-075](#adr-arch-075) Android 的 `LedgerUiLogic.kt` 按语义切成四块，并纠正「本机没有 Android 工具链」
- [ADR-ARCH-076](#adr-arch-076) Android 侧两处平行实现：删除 40 参数转发层、密钥创建归一处
- [ADR-ARCH-077](#adr-arch-077) `LedgerUiLogic.kt` 二拆：额度卡文案、趋势与 scrub、图表几何各自成文件
- [ADR-ARCH-078](#adr-arch-078) 环境屏的额度组件独立成 `V2AmbientQuotaComponents.kt`
- [ADR-ARCH-079](#adr-arch-079) 缓存的 summary/history 编码器改为复用 `StatsJson`
- [ADR-ARCH-080](#adr-arch-080) 网关内容采样拆成「捕获 / 流式 / 脱敏」三个单向模块
- [ADR-ARCH-081](#adr-arch-081) `SharePosterRenderer.kt` 拆出画布原语、文案格式化与版面几何
- [ADR-ARCH-082](#adr-arch-082) 并行子代理：两条审计入库、两条代码改动由子代理完成
- [ADR-ARCH-083](#adr-arch-083) 自定义范围校验收成一份：UI 与契约层不再各一套
- [ADR-ARCH-084](#adr-arch-084) 时间戳本地化与 60 秒时钟各收成一处
- [ADR-ARCH-085](#adr-arch-085) 三处「存在即通过」的断言换成能定位到字段的写法
- [ADR-ARCH-086](#adr-arch-086) 并行子代理第二轮：把「跨域门禁」明确交给主控
- [ADR-ARCH-087](#adr-arch-087) 自定义范围判等收进契约层
- [ADR-ARCH-088～090](#adr-arch-088～090) 安卓三个大文件按语义切分（1,195 + 1,033 + 906 行）
- [ADR-ARCH-091](#adr-arch-091) `usage_dimensions_publish` 的测试外迁
- [ADR-ARCH-092](#adr-arch-092) 前端失败上报收成一处
- [ADR-ARCH-093](#adr-arch-093) 两个大文件的测试外迁用 `#[path]` 而非改目录形态
- [ADR-ARCH-094](#adr-arch-094) `quota_sync` 先切边界最清楚的两块
- [ADR-ARCH-095](#adr-arch-095) 「可见才轮询」只收形状相同的三处（部分已被取代：`useVisiblePoll` 现在是固定间隔轮询的默认写法，网关各页与设置卡片都用它；按间隔去重、跨日强制重读的另走同文件的 `useVisibleReconcile`）
- [ADR-ARCH-096](#adr-arch-096) 规则与文案移出组件：搬出去之后才写得出边界用例
- [ADR-ARCH-097](#adr-arch-097) 大文件的测试外迁已成套路：`#[path]` + 「模块是文件最后一项」
- [ADR-ARCH-098](#adr-arch-098) `quota/claude.rs` 按「排查路径」而不是按「调用关系」切
- [ADR-ARCH-099](#adr-arch-099) 按资源拆 hook：先列归属表，只搬互不共享的
- [ADR-ARCH-100](#adr-arch-100) 按「面对谁」切模块，以及「扫集合」的代价
- [ADR-ARCH-101](#adr-arch-101) 兼容性约束密集的代码值得单独一屏
- [ADR-ARCH-102](#adr-arch-102) 格式层与策略层分开；`#[path]` 复用的父文件子模块必须显式带 `#[path]`
- [ADR-ARCH-103](#adr-arch-103) 切分检查清单（四次切分踩坑的合并版）
- [ADR-ARCH-104](#adr-arch-104) 合法的 YAML 也能让门禁静默失效：`run:` 只允许单行或块标量
- [ADR-ARCH-105](#adr-arch-105) StrictMode 是 effect 的「双重挂载」测试，ref 守卫必须自复位
- [ADR-ARCH-106](#adr-arch-106) 合并一条 WIP 分支：先验证它自己是否成立
- [ADR-ARCH-107](#adr-arch-107) `commands/mod.rs` 拆分：命令壳留根，实现外移
- [ADR-ARCH-114](#adr-arch-114) 切分到「并发边界」就该停手，转而写不变量表（已被取代：命令层按归属拆开，见 563）
- [ADR-ARCH-115](#adr-arch-115) 顶层组件也要接 i18n；顺带两条「测试钉住实现」的修正
- [ADR-ARCH-116](#adr-arch-116) 文案治理用棘轮，不用「必须为零」
- [ADR-ARCH-135](#adr-arch-135) 「导出但无人 import」不是死代码，是多余的接口（部分已被取代：判据不再按单词搜索，改为按语法树核对绑定，见 575）
- [ADR-ARCH-142](#adr-arch-142) 「一直存在但从没被执行」的判据等于不存在
- [ADR-ARCH-143](#adr-arch-143) 判据测试也要跑在 PR 主路径上
- [ADR-ARCH-144](#adr-arch-144) 注释能骗过判据，所以判据不能读原文
- [ADR-ARCH-145](#adr-arch-145) 模块级表不能直接调 `t()`：语言会在加载时被冻住
- [ADR-ARCH-146](#adr-arch-146) 同一批名字不该有第二份译文
- [ADR-ARCH-147](#adr-arch-147) 同一个范围选项有四个名字，其中两个中文还不一样
- [ADR-ARCH-148](#adr-arch-148) 口径铁律写了六份，且漂移不会让任何测试变红
- [ADR-ARCH-149](#adr-arch-149) 「规范实现」存在不等于「旧实现消失」
- [ADR-ARCH-150](#adr-arch-150) 中文字面量当状态值：改措辞就会改行为
- [ADR-ARCH-154](#adr-arch-154) locale 三元组：写得对，但每份都写了一遍
- [ADR-ARCH-157](#adr-arch-157) `memo` 把父组件的语言重渲染挡在外面
- [ADR-ARCH-158](#adr-arch-158) 「本仓库没有生产者」不等于「可以删」
- [ADR-ARCH-159](#adr-arch-159) 契约测试该断言「传的是哪条键」，不该断言句子
- [ADR-ARCH-164](#adr-arch-164) 同一个状态字面量出现三份：加字段要三处同步，而漏掉的那处不会编译失败
- [ADR-ARCH-165](#adr-arch-165) 看到重复先问「它为什么重复」
- [ADR-ARCH-166](#adr-arch-166) 共享骨架 + 参数化差异，而不是合并两份清单
- [ADR-ARCH-167](#adr-arch-167) 「三件配套事」重复时，漏一处不会有测试变红
- [ADR-ARCH-170](#adr-arch-170) 三处「同一段组装」的真正问题是三处边界处理不同
- [ADR-ARCH-172](#adr-arch-172) `claimCloudMutation` 拆成两层：领取句柄与「确认」是两件事
- [ADR-ARCH-176](#adr-arch-176) 合并时把「多出来的一句」留在调用点
- [ADR-ARCH-177](#adr-arch-177) 三类提醒的投递是策略，不是实现细节
- [ADR-ARCH-178](#adr-arch-178) 测试替身应该只替「不可用的那一半」
- [ADR-ARCH-179](#adr-arch-179) 泛型化时两处「派生默认行为」的坑
- [ADR-ARCH-180](#adr-arch-180) 乐观写入的三处守卫，是三个「只在快连点时才错」的判断（已扩大：额度提醒与报告提醒也用它；整份应用设置不用它，见 574）
- [ADR-ARCH-181](#adr-arch-181) 把默认值抄到调用点，等于让默认值有了十个副本
- [ADR-ARCH-185](#adr-arch-185) 状态页的数字必须由机器核对（已被取代：状态页不再抄能算出来的数字，判据已删）
- [ADR-ARCH-190](#adr-arch-190) 文档表与判据必须同源
- [ADR-ARCH-196](#adr-arch-196) 三件成套的步骤写了两遍，就是两处会各自忘记的语义
- [ADR-ARCH-197](#adr-arch-197) 纯数据变换不该长在事务主流程里
- [ADR-ARCH-198](#adr-arch-198) 判据上线前先量误报，历史文档永远不该被「修正」
- [ADR-ARCH-201](#adr-arch-201) Rust 侧的「默认值十个副本」：三个查询类型共享同一张过滤表
- [ADR-ARCH-203](#adr-arch-203) 模态框焦点生命周期：四处收成一份，另三处有意不并（部分已被取代：另外三个弹窗已并进来，差异由 `resetKey`、`tabSequence` 与各自的 `onEscape` 表达，见 574）

### 同一判断的多处实例（按「判断」查，而不是按编号查）

141 条 ADR 是按时间追加的，同一个判断会在不同批次里重复出现。**要论证一件新事，先在这里找它有没有
先例**——照着先例的理由讲，比重新论证一遍更可靠。

| 判断 | 实例 |
|---|---|
| **合并前先把差异列成表**；差异往往是不一致的行为，选哪一种要写进提交说明 | 170（三处组装的边界处理不同）、203（三个弹窗各有四条不同，故不并） |
| **把默认值抄到调用点 = 默认值有 N 个副本** | 181（前端查询规范化）、201（Rust 三个查询类型的空过滤器 303 行） |
| **文档里复述一个能从仓库算出来的数字，先问能不能不抄；非抄不可才由机器核** | 185（状态页数字）、190（架构地图分层表）、199（脚本索引的自测条数）、200（schema 版本）、202（顶层模块清单）、207（状态页里**每一处**行数声明）。2026-12-23 起先问一句能不能不写：状态页与自测条数已改成给命令，对应判据已删；现行规则见 568 |
| **判据的输入必须是「会被执行的东西」，不是提到它的文本** | 140（注释骗过判据）、144（属性只认行首） |
| **判据的边界比规则本身更重要**（误报率决定它能不能活） | 145（不往函数体里走）、198（只扫「当前事实类」文档）、199（跳过「工具型」行） |
| **重复分两类**：无意（合并）/ 有意（oracle、契约两端、不同年代的 schema），后者要命名区分并写清理由 | 158（本仓库没有生产者 ≠ 可删）、165（看到重复先问为什么）、A（7 份 `CREATE TABLE`） |
| **同一段代码在 N 处逐行重复，收的是「必须一起成立的不变量」** | 196（取→滤→等三件成套）、203（焦点恰好恢复一次）、M（临时文件从创建起就是 0600） |
| **测试替身只替「不可用的那一半」** | 178、177（集成测试只吞 webhook） |
| **能清零的存量，优先清零后上零容忍判据，而不是永久基线** | 136（108 个多余导出）、116（文案棘轮） |
| **一个函数里同时有编排与纯变换时，先看纯变换需要什么** | 197（只需要值 → 独立成函数并可单测） |
| **锁/租约的配对与「三件配套事」漏一处不会有测试变红** | 164、167、196 |
| **乐观写入的四条规则里三条是世代判断** | 180、172 |
| **迁移脚手架要登记成「知道自己在还债」** | O（安卓根包 316 行一行转发门面） |
- [ADR-ARCH-205](#adr-arch-205) 安卓的加密信封：合并两份，白名单第三份
- [ADR-ARCH-206](#adr-arch-206) 契约没人引用，等于不存在
- [ADR-ARCH-207](#adr-arch-207) 状态页的行数判据只核了「最大的那个」，其余七处没人管（已被取代：同 185）
- [ADR-ARCH-208](#adr-arch-208) 判据的测试只跑真实仓库，等于只证明了「今天仓库干净」
- [ADR-ARCH-209](#adr-arch-209) 持久化清单只管桌面，安卓那一半从来没有清单
- [ADR-ARCH-210](#adr-arch-210) 「私有临时文件」的 0600 必须在创建那一刻成立，而它被抄了三遍
- [ADR-ARCH-211](#adr-arch-211) 「本地全绿、CI 红」是怎么发生的：`typecheck:e2e` 只在 CI 里跑
- [ADR-ARCH-212](#adr-arch-212) `check-required-gates` 点名的门禁，也必须真的存在
- [ADR-ARCH-213](#adr-arch-213) README 里的构建命令是错的：`npm run tauri build` 从来不存在
- [ADR-ARCH-215](#adr-arch-215) 零调用方的 IPC 命令要删，而删它的成本恰好证明了「IPC 面是一份契约」
- [ADR-ARCH-226](#adr-arch-226) 错误提示的 state 存**词表键**，不存译文
- [ADR-ARCH-227](#adr-arch-227) 安卓 i18n 走原生资源、分期迁移，并先立「中英成对」判据
- [ADR-ARCH-228](#adr-arch-228) 壁纸预览跟随语言，但**原生渲染器**要先把语言送过去
- [ADR-ARCH-229](#adr-arch-229) 没人读的设计令牌不是「备用」，是误导
- [ADR-ARCH-230](#adr-arch-230) `macos_wallpaper_window.rs` 的主线程投递与成对取消收成一份
- [ADR-ARCH-231](#adr-arch-231) 样式表死规则首批清理：动态前缀过滤 + 浏览器走查（-768 行）
- [ADR-ARCH-232](#adr-arch-232) 删原型后补回两条纯 Compose 静态守卫（字阶全仓 0 裸 sp、环境屏无常规控件）
- [ADR-ARCH-233](#adr-arch-233) 安卓 `QuotaLabels.kt` 先拆结构化语义层，解除「产出中文又消费中文」耦合
- [ADR-ARCH-234](#adr-arch-234) 安卓资源里的 `${…}` 是字面字符，占位符跨语言一致要上判据（第 36 条）
- [ADR-ARCH-235](#adr-arch-235) 额度标签第 3 步：语义进逻辑层、文本进资源，纯逻辑文件靠注入而不是 import Android
- [ADR-ARCH-236](#adr-arch-236) 删掉 316 行的根包转发门面：45 个「要改 import 的文件」实际只剩 26 个
- [ADR-ARCH-237](#adr-arch-237) 截图参考图按 `locale` 全量拉绿：52 张里 39 张是纯改名，7 张是五周的陈旧金图
- [ADR-ARCH-238](#adr-arch-238) 明细页 i18n：把「弹窗是哪一种」从中文句子变成枚举，读屏提示派生而不重写
- [ADR-ARCH-239](#adr-arch-239) 设置区的 12 条新键 + 12 条复用：同一个词在两屏上说同一句话
- [ADR-ARCH-240](#adr-arch-240) 口径名先加 `renderLabel(res)`、不删旧 `label`：一个枚举跨九个域，得分批迁
- [ADR-ARCH-241](#adr-arch-241) 来源卡的组合句拆成「一条模板 + 三个片段」，而不是三段各拼各的
- [ADR-ARCH-242](#adr-arch-242) 模型分布卡：18 条里 2 条留着——那是枚举自己的名字，不是这一屏的文案
- [ADR-ARCH-243](#adr-arch-243) 占比的三种结果收成密封类型：纯函数不返回中文，调用点各自渲染
- [ADR-ARCH-244](#adr-arch-244) 额度卡 33 条里迁 30 条，「可用」这个词留给数值层一起迁
- [ADR-ARCH-245](#adr-arch-245) 主屏 hero 三件套（口径标题、KPI 格、成本/走势标签）迁资源；「⇄」字形跟着 locale 变
- [ADR-ARCH-246](#adr-arch-246) 图表图例与构成环 10 条文案迁资源；顺带记下 (P) 全量删 CSS 的实测障碍
- [ADR-ARCH-247](#adr-arch-247) 明细页收尾：合计行只带数据，句子归资源；「不可得」还差一步
- [ADR-ARCH-248](#adr-arch-248) 第 36 条判据补上「转换类型 / 隐式参数 / 字面百分号」，并更正 ADR-ARCH-234 的描述
- [ADR-ARCH-249](#adr-arch-249) 紧凑来源名从语义标签派生，不再削「渲染好的中文后缀」
- [ADR-ARCH-250](#adr-arch-250) 格式化模板的参数类型要与转换符一致，且不要在实参位置嵌套 `getString`
- [ADR-ARCH-251](#adr-arch-251) 「我的」页模型层只给状态与数据，措辞全部搬到 `V2MeLabels`
- [ADR-ARCH-252](#adr-arch-252) 查询条件条与筛选按钮 11 条文案迁资源；动作名不再写死中文
- [ADR-ARCH-253](#adr-arch-253) 额度诊断文案先归一成 `QuotaReasonText` 枚举，再渲染；不再让措辞参与判断
- [ADR-ARCH-254](#adr-arch-254) Android 字符串资源会去掉首尾空白：以后缀形式成键会把标点贴到词上
- [ADR-ARCH-255](#adr-arch-255) 缓存复用率不可证明时返回 `null`，不再让调用方去比对占位符
- [ADR-ARCH-256](#adr-arch-256) 额度数值收成 `QuotaValueText`：判断只看语义，「可用」这个词从资源取
- [ADR-ARCH-257](#adr-arch-257) 额度恢复指引归一成 `QuotaRecoveryGuide`：reasonCode 与「该说什么」分开
- [ADR-ARCH-258](#adr-arch-258) 时间戳与相对重置「算不出来」时返回 `null`，不再各自背一句「未知」
- [ADR-ARCH-259](#adr-arch-259) 额度读屏内容拆成「片段顺序」+「连接词」：`LedgerQuotaCardLogic` 中文基线归零
- [ADR-ARCH-260](#adr-arch-260) 活动节律：星期标签与日期格式也是文案，读屏列表只挑「哪些小时有量」
- [ADR-ARCH-261](#adr-arch-261) 活动节律收尾：`"周" + 星期名` 这类「固定字拼接」全部改成整句模板
- [ADR-ARCH-262](#adr-arch-262) 维度页第一批：失败态、空态与说明句进资源；顺带发现离线编译看不见「资源键缺失」
- [ADR-ARCH-263](#adr-arch-263) 维度页收尾：`ContextSlice` 改成「种类 + 字节 + 占比」，整文件清零
- [ADR-ARCH-264](#adr-arch-264) 对比标签收成语义档位；顺手删掉零调用方的 `v2QuotaAbsolute`
- [ADR-ARCH-265](#adr-arch-265) 重置文案进资源；`V2Formatters` 余 2 条（都卡在「22 个调用点」那一类）
- [ADR-ARCH-266](#adr-arch-266) 待机/摆件设置页清零：12 条新键 + 4 条复用，`V2MeStandby` 归零
- [ADR-ARCH-267](#adr-arch-267) `TokenDisplayMode` 去掉 `label`：标签由调用方渲染后传进 Modifier
- [ADR-ARCH-268](#adr-arch-268) `ModelMetricMode` 的 `label` 是死字段，`ReportMetricMode` 的标签迁资源
- [ADR-ARCH-269](#adr-arch-269) 删掉零引用的 `ChartFormatters`，变化率回退文案进资源
- [ADR-ARCH-270](#adr-arch-270) 控件层收尾：选中态、自定义范围、视图/币种后缀进资源
- [ADR-ARCH-271](#adr-arch-271) 日期占位与「开始/结束」标签进资源；选中态留给 `semantics` 专项
- [ADR-ARCH-272](#adr-arch-272) 选中态两个词提到 `semantics` 之前：`V2RangeSelector` / `V2SegmentedControls` 整文件清零
- [ADR-ARCH-274](#adr-arch-274) 五个「只剩一条」的界面文件一次清完：单条也要连预览一起改
- [ADR-ARCH-275](#adr-arch-275) 热力图与图例 18 条清零：星期名与「少/多」直接复用已有键
- [ADR-ARCH-276](#adr-arch-276) 额度页骨架 19 条清零：`QUOTA_PACE_NOTE` 常量换成资源
- [ADR-ARCH-277](#adr-arch-277) 顶栏状态收成 `V2TopStatus` 语义：`V2AtomicComponents` 中文基线归零
- [ADR-ARCH-278](#adr-arch-278) 日历两个小文件清零：能复用的「取消 / 查看当天」不新建键
- [ADR-ARCH-279](#adr-arch-279) 主卡三件套收成语义：胶囊 / 趋势入口 / 副行
- [ADR-ARCH-280](#adr-arch-280) 三格槽位语义化：`TodayHeroPresentation.kt` 整份归零
- [ADR-ARCH-281](#adr-arch-281) `v2ShortDateTime` 不再替调用点说「未知」
- [ADR-ARCH-282](#adr-arch-282) 待机额度组件清零：`设置`/`可用`/`历史数据` 三态先说清
- [ADR-ARCH-283](#adr-arch-283) 截图预览默认英文：文案迁移变红 ≠ 抖动，补 `locale` 后必须 `update`
- [ADR-ARCH-284](#adr-arch-284) 待机组件 15 条清零 + 按 ADR-ARCH-283 的流程重录两张金图
- [ADR-ARCH-285](#adr-arch-285) 待机组件读屏文案：8 条 `semantics` 里的话先算成局部量
- [ADR-ARCH-286](#adr-arch-286) 待机节奏 / 待同步 / 日期模式串：`Locale.getDefault()` 不跟配置走
- [ADR-ARCH-287](#adr-arch-287) `DeltaPresentation` 拆种类：`ambientDirectionalDelta` 不再从字符串猜方向
- [ADR-ARCH-288](#adr-arch-288) 摆件五档的文案进资源：枚举只留 `@StringRes` 键，测试改由资源文本守
- [ADR-ARCH-289](#adr-arch-289) 墨水日报整份归零；顺带把「内容」与「文案」的界线写下来
- [ADR-ARCH-290](#adr-arch-290) 挂件预览卡 21 条清零：三种「空/未同步」说法收成一套
- [ADR-ARCH-291](#adr-arch-291) 挂件样式与主题进资源：`@StringRes` 又一次替掉了枚举里的中文字段
- [ADR-ARCH-292](#adr-arch-292) 挂件卡整份归零；`WidgetRange` 留到下一批（拼接是关键）
- [ADR-ARCH-293](#adr-arch-293) 币种叫法进资源；顺手拆掉「拿界面文案当持久化键」
- [ADR-ARCH-294](#adr-arch-294) 路由页两类状态文案进资源；11 张金图按 locale 流程重录
- [ADR-ARCH-295](#adr-arch-295) 路由页再削 15 条：阶段词与尝试链也进资源，「跳过 / 拒绝 / 失败」的前导空格怎么处理
- [ADR-ARCH-296](#adr-arch-296) 分享版式五档进资源：`ShareLayoutKey` 换成 `@StringRes`，读屏句改成带占位符的模板
- [ADR-ARCH-297](#adr-arch-297) 分享面板 28 条清零：一句按钮文案里藏了两个分支
- [ADR-ARCH-298](#adr-arch-298) 海报渲染器先做两档：`draw*` 各加一个 `Resources`，`res` 这个名字又撞包名
- [ADR-ARCH-299](#adr-arch-299) 海报剩下三档：重复标签一律复用，拼接一律模板
- [ADR-ARCH-300](#adr-arch-300) 海报渲染器收敛到 8 条：`brandFooter` 与 `drawComposition` 也要 `Resources`
- [ADR-ARCH-301](#adr-arch-301) `RangeKey` 迁移卡在「JVM 测试没有 `Resources`」——这才是真正的阻塞点
- [ADR-ARCH-302](#adr-arch-302) `TextLookup`：给「无 Compose 的纯逻辑」一条能测的取文本通道
- [ADR-ARCH-303](#adr-arch-303) 离线 R 桩给每个资源键**不同的 id**：这是 `MapTextLookup` 能用的前提
- [ADR-ARCH-304](#adr-arch-304) `RangeKey` / `WidgetRange` 两个枚举一起进资源：先铺通道，最后才切枚举
- [ADR-ARCH-305](#adr-arch-305) 隐藏费用开关的三句话进资源：`TextLookup` 的第二次实战
- [ADR-ARCH-306](#adr-arch-306) 分享海报标题进资源：`buildShareSummary` 收 `look`，默认值一个字都不给
- [ADR-ARCH-307](#adr-arch-307) 海报周期标签：中文的「7月13日—7月15日」拆成六段模板
- [ADR-ARCH-308](#adr-arch-308) 海报叙事句与星期名进资源：`ShareSummary` 只剩一处中文替换链
- [ADR-ARCH-309](#adr-arch-309) 引导页四步整份归零：模型层收 `look`，四张金图只改名不改像素
- [ADR-ARCH-310](#adr-arch-310) `LedgerAppearance` 名称进资源：最后一个共用 `label` 字段的枚举
- [ADR-ARCH-311](#adr-arch-311) 看板主屏 20 条进资源：空态分支改成「取哪个键」，而不是「取哪句字符串」
- [ADR-ARCH-312](#adr-arch-312) 明细聚合粒度进资源；`entityKindLabel` 这批先按住
- [ADR-ARCH-313](#adr-arch-313) 手记版式标题拆字段：把「周报→周记」的中文替换链拆掉
- [ADR-ARCH-314](#adr-arch-314) 把「不敢断 id」的两条测试改回真断言
- [ADR-ARCH-315](#adr-arch-315) 明细记录数与看板加载读屏进资源
- [ADR-ARCH-316](#adr-arch-316) 每日金额标签进资源：`dailyAmountLabel` 收 `look`，`不可得` 先复用旧键
- [ADR-ARCH-317](#adr-arch-317) 日历不可信原因改存资源 id：视图层才渲染，纯逻辑不碰文案
- [ADR-ARCH-318](#adr-arch-318) 周期对比的说法改存资源 id：`heroBaselineCaption` 返回 `Int?`
- [ADR-ARCH-319](#adr-arch-319) 首次引导整份归零：状态词与进度句都进资源
- [ADR-ARCH-320](#adr-arch-320) 旧侧栏样式整簇删除：「守死代码的断言」要跟着规则一起走
- [ADR-ARCH-321](#adr-arch-321) 给「不可得」格式化器加 `...OrNull` 兼容层：让专项能分批做且全程绿
- [ADR-ARCH-322](#adr-arch-322) 「不可得」专项第 2 步：占比域四个调用点改用 `...OrNull`
- [ADR-ARCH-323](#adr-arch-323) 「不可得」专项第 3 步：变化率、金额展示与内部调用点改走 `...OrNull`
- [ADR-ARCH-324](#adr-arch-324) 「不可得」专项第 4 步：海报的净节省改走 `...OrNull`
- [ADR-ARCH-325](#adr-arch-325) 「不可得」专项第 5 步：小组件金额改走 `...OrNull`
- [ADR-ARCH-326](#adr-arch-326) 日历热力指标与月摘要进资源：`HeatmapMetric` 也换 `@StringRes`
- [ADR-ARCH-327](#adr-arch-327) 快速设置磁贴 13 条进资源：`quickTileContent` 收 `look`
- [ADR-ARCH-328](#adr-arch-328) 「不可得」专项第 6 步：趋势表与滑动读屏改走 `...OrNull`，UI 侧不再引用常量
- [ADR-ARCH-329](#adr-arch-329) 「不可得」专项收尾：兼容层只在测试里被调用，常量就此定格
- [ADR-ARCH-330](#adr-arch-330) 路由舞台 7 条进资源：`stageSummary` 收通道，其余用 `stringResource`
- [ADR-ARCH-331](#adr-arch-331) 趋势画布整份归零：读屏摘要与浮层提示都进资源
- [ADR-ARCH-332](#adr-arch-332) 日历卡整份归零：星期首字复用热力图那组键
- [ADR-ARCH-333](#adr-arch-333) 挂件配置页整份归零：15 条全是 Compose 文本
- [ADR-ARCH-334](#adr-arch-334) 导航三个枚举进资源：先给纯函数开通道，最后才切枚举
- [ADR-ARCH-335](#adr-arch-335) 额度墙整份归零：屏幕阅读用的「当前视图 / 下一步」成对成键
- [ADR-ARCH-336](#adr-arch-336) 挂件路由行整份归零：一行字有七种状态，模板按状态拆
- [ADR-ARCH-337](#adr-arch-337) 挂件额度条：数值与读屏先迁，`resetText` 留给数据模型改造
- [ADR-ARCH-338](#adr-arch-338) 额度条重置改存时刻：缓存层不该拼句子
- [ADR-ARCH-339](#adr-arch-339) 用量拆分卡整份归零：两个枚举 + 一句三段拼接的摘要
- [ADR-ARCH-340](#adr-arch-340) 挂件状态词进资源：先补测试替身，再顺手删掉一段死代码
- [ADR-ARCH-341](#adr-arch-341) 主挂件整份归零：尺寸提示、空态两极与一段死代码
- [ADR-ARCH-342](#adr-arch-342) 缓存层的第二个倒计时：`WidgetQuotaProvider.resetText` 换成时刻
- [ADR-ARCH-343](#adr-arch-343) 挂件的相对时间也改成存时刻：三个字段、一条渲染函数
- [ADR-ARCH-344](#adr-arch-344) 筛选面板整份归零：`@Composable` 不是标在函数签名上就一定成立
- [ADR-ARCH-345](#adr-arch-345) 路由舞台整份归零：一个纯函数收通道，两段分句留下前导分号
- [ADR-ARCH-346](#adr-arch-346) 路由 live 模型整份归零：`look` 早在签名里，缺的只是「先看原文再写模板」
- [ADR-ARCH-347](#adr-arch-347) 路由 live 挂件：7 条进资源，`网关` 留给位图渲染器
- [ADR-ARCH-348](#adr-arch-348) 位图渲染器的最后一个中文：给 `render` 加一个标签参数
- [ADR-ARCH-349](#adr-arch-349) 额度同步提示改存枚举：句子的过期问题在「原因」这一层同样存在
- [ADR-ARCH-350](#adr-arch-350) 自定义区间对话框整份归零：四条校验句先在 `remember` 外面取 `Resources`
- [ADR-ARCH-351](#adr-arch-351) 额度进度条与相对重置时间归零：整句入资源，别把「前缀 + 值」拆两半
- [ADR-ARCH-352](#adr-arch-352) 日历摘要归零：同一句指标名在一次渲染里出现两次时先算好再复用
- [ADR-ARCH-353](#adr-arch-353) 日历表 7 条收口：先把「中文标签 + 英文缺值」的根因修掉，再迁文案
- [ADR-ARCH-354](#adr-arch-354) 顶栏 7 条里 6 条能迁、`onClickLabel` 那 1 条迁不动（二分结果）
- [ADR-ARCH-355](#adr-arch-355) 氛围节奏的标题与对比线名称：分桶决定的不是文案，是「该说哪个周期」
- [ADR-ARCH-356](#adr-arch-356) 看板查询摘要的四个筛选分句：分隔符 `、` 不进模板
- [ADR-ARCH-357](#adr-arch-357) 结构占比那一句：小数位归调用点，模板只摆位置（顺手确认它不是死代码）
- [ADR-ARCH-358](#adr-arch-358) 路由页「N 秒前」与两段播报前缀：三个纯函数各收一条通道
- [ADR-ARCH-359](#adr-arch-359) 额度摘要卡归零：`onClickLabel` 的坑不是全局的，它是那一处预览的
- [ADR-ARCH-360](#adr-arch-360) 额度状态卡归零：测量用的两个候选文案也要取资源
- [ADR-ARCH-361](#adr-arch-361) 登录页结束段归零：顶层 `val listOf(文案)` 是最容易被忽略的一类硬编码
- [ADR-ARCH-362](#adr-arch-362) 日历月摘要归零：日期段的「日」字是句子，不是格式
- [ADR-ARCH-363](#adr-arch-363) 用量拆分的四种「拆不出来」：`SplitResult.Unavailable` 存资源 id 而不是句子
- [ADR-ARCH-364](#adr-arch-364) 全屏节奏档的图例与角标：契约测试守的是「位置」，锚点要跟着换
- [ADR-ARCH-365](#adr-arch-365) 挂件卡片的「不可用 / 历史 / +N 来源」：三句都能复用既有键
- [ADR-ARCH-366](#adr-arch-366) 额度分组名归零：枚举换 `@StringRes`，标题拼接交给模板
- [ADR-ARCH-367](#adr-arch-367) 分享失败的三种说法：改的是「谁取文案」，不是「谁说」
- [ADR-ARCH-368](#adr-arch-368) 详情行的时间兜底：`shortTime` 收 fallback，顺手删掉一个没人调用的格式化器
- [ADR-ARCH-369](#adr-arch-369) 趋势区的空态与读数：`trendAvailabilityMessage` 收通道，守卫测试扫描面要跟着挪
- [ADR-ARCH-370](#adr-arch-370) 六处零散残留一次收掉：`其他` 是参数、不是常量
- [ADR-ARCH-371](#adr-arch-371) 口径开关的四句读屏文案：`Modifier` 扩展收 `look`，11 个调用点一起加
- [ADR-ARCH-372](#adr-arch-372) 缓存片段的五个名字：只被测试消费的模型，也该把文案放资源
- [ADR-ARCH-373](#adr-arch-373) 预算通知改存原因与数字：句子在真的发通知那一刻才落字
- [ADR-ARCH-374](#adr-arch-374) 分页失败改存原因：`Remote` 保留服务端原话，自己的两句进资源
- [ADR-ARCH-375](#adr-arch-375) 额度档位与「可用 N%」：先改签名，再改 9 个落点
- [ADR-ARCH-376](#adr-arch-376) 额度恢复动作改返回资源 id：14 处引用、一半拿不到 `Resources`
- [ADR-ARCH-377](#adr-arch-377) 通知渠道名与说明：`BudgetAlerts` 的两个字面量顺手收掉
- [ADR-ARCH-378](#adr-arch-378) 热力日历的读不出原因：`CalendarNotice` 与「资源 id / 服务端原话」二选一
- [ADR-ARCH-379](#adr-arch-379) 热力卡片归零：契约锚点别写成「跨整段代码的大正则」
- [ADR-ARCH-380](#adr-arch-380) 登录页密码可见性按钮：一处两个分支的读屏文案
- [ADR-ARCH-381](#adr-arch-381) 错误管线一次做完：`Local` / `Remote` 与三处「拿不到 Resources」的落点
- [ADR-ARCH-382](#adr-arch-382) 能力不足的异常改携带资源 id：`DashboardCapabilityException` 也走 `Local`
- [ADR-ARCH-383](#adr-arch-383) 挂件额度窗口拆出 `WidgetQuotaValue`：值不是句子，状态词才是
- [ADR-ARCH-384](#adr-arch-384) 挂件最后两条：`Remaining` 只存数字、「替代·X」收 `look`
- [ADR-ARCH-385](#adr-arch-385) 趋势下钻的可选性文案：删掉重复的那一句，让既有分支负责
- [ADR-ARCH-386](#adr-arch-386) 旧侧栏残余簇删除：先按「选择器里的类全是死的」筛，再靠双引擎走查收尾
- [ADR-ARCH-387](#adr-arch-387) 死 CSS 用 postcss 逐选择器过滤：多选择器规则不能整块删
- [ADR-ARCH-388](#adr-arch-388) 第三簇死 CSS：6 个「静态名字」的类，先确认不是模板拼出来的
- [ADR-ARCH-389](#adr-arch-389) 死 CSS 收尾：用「模板取值域」证明，差集为 0 即没有可安全删除的类
- [ADR-ARCH-390](#adr-arch-390) 把「结构性大件」按判断而非行数结案：(1)/(1b) 到安全上限、(3) 决定不做
- [ADR-ARCH-391](#adr-arch-391) 评审 P1 修复（第一批）：能力不足不再泄露 "capability"、百分号不再双转义
- [ADR-ARCH-392](#adr-arch-392) 非有限变化率：先判有限性，再决定走不走 Percent
- [ADR-ARCH-393](#adr-arch-393) 文档里同级标题不得重复：把「任务池被抄成两份」变成判据
- [ADR-ARCH-394](#adr-arch-394) 删掉 `crate::quota::` 上的私有文件转发导出：原语只有一个入口
- [ADR-ARCH-395](#adr-arch-395) 删掉只服务一个测试的 `calendarHeatmapQuery` 转发壳
- [ADR-ARCH-396](#adr-arch-396) 两张额度卡共用一个状态外壳：同一段 DOM 只留一份
- [ADR-ARCH-397](#adr-arch-397) `check:exports` 长期红着：`kit.tsx` 里 121 行是原型遗留
- [ADR-ARCH-398](#adr-arch-398) 路径豁免表跟着金图哈希漂开：`check:paths` 与 `test:paths` 双双红着
- [ADR-ARCH-399](#adr-arch-399) 五个对话框共用一个外壳：同一段 30 行壳只留一份
- [ADR-ARCH-400](#adr-arch-400) e2e 的 16 条常红：一条是测试自己的语言假设，一条是动画中途量盒子
- [ADR-ARCH-401](#adr-arch-401) 对端 wire 记录只定义一次：本机导入与共享的天共用 `WireRecord`
- [ADR-ARCH-402](#adr-arch-402) `CodexPreview` 与 `AgentPreview` 是同一个形状：删掉第二份
- [ADR-ARCH-403](#adr-arch-403) dev mock 不再手抄生产类型：`MockEndpoint` / `MockBudgetRule` 删掉
- [ADR-ARCH-404](#adr-arch-404) 「份额写成百分比」只留一个实现：`formatSharePercent`
- [ADR-ARCH-405](#adr-arch-405) 落盘时间格式只留一处：`stats_model::local_storage_time`
- [ADR-ARCH-406](#adr-arch-406) 余额分支的 `ok_json` 测试夹具收进 `test_support`
- [ADR-ARCH-407](#adr-arch-407) 叠加层三处测试共用夹具：`commands::overlay_test_support`
- [ADR-ARCH-408](#adr-arch-408) 删掉被替代的 `V2QueryContext.kt`：区分「未接线」与「被替代」
- [ADR-ARCH-409](#adr-arch-409) 安卓金额用例不再内联副本：与 token 用例一样从 fixture 读
- [ADR-ARCH-410](#adr-arch-410) 第 38 条判据：跨端格式化黄金用例必须存在且三端都在读
- [ADR-ARCH-411](#adr-arch-411) 第 38 条判据扩到三份 fixture，并纠正一次错误的收紧
- [ADR-ARCH-412](#adr-arch-412) 模型成本分布：给跨端双实现建一份黄金用例
- [ADR-ARCH-413](#adr-arch-413) 命中缓存读写拆分：第二条跨端黄金用例
- [ADR-ARCH-414](#adr-arch-414) 工具身份色槽位：安卓改读共享 fixture，三端同源
- [ADR-ARCH-415](#adr-arch-415) 缓存复用率：安卓海报的整数口径与桌面不一致，统一到一位小数
- [ADR-ARCH-416](#adr-arch-416) 跨端口径漂移的系统性排查：四类形状与各自的结论
- [ADR-ARCH-417](#adr-arch-417) Tauri 命令判据扩到「前端 invoke 必须传齐必填参数」
- [ADR-ARCH-418](#adr-arch-418) Tauri 命令调用点的两个「不设判据」与一个已规范的事实
- [ADR-ARCH-419](#adr-arch-419) 四处「操作失败」兜底句并进权威的 `userFacingErrorText`
- [ADR-ARCH-420](#adr-arch-420) 第 39 条判据：Supabase 迁移编号必须唯一且格式正确
- [ADR-ARCH-421](#adr-arch-421) 删掉被覆盖的 `.mw-table` 死规则，并修掉一条「拖放后立即断言」的 e2e
- [ADR-ARCH-422](#adr-arch-422) 逐属性核对后删掉 surfaces.css 里 3 条被覆盖的 usage 规则
- [ADR-ARCH-423](#adr-arch-423) 消除一条「靠缺席生效」的 CSS 隐式耦合
- [ADR-ARCH-424](#adr-arch-424) 「组件用了未 import 的 CSS class」不是缺陷：CSS 全局性的固有结果
- [ADR-ARCH-425](#adr-arch-425) 三处手写的错误转换并进 `errorMessage`
- [ADR-ARCH-426](#adr-arch-426) 收完 `errorText.ts` 注释里说的「8 处手写」剩余两处
- [ADR-ARCH-427](#adr-arch-427) APK 的 ZIP 中央目录解析只留一份：`apk-zip-entries.mjs`
- [ADR-ARCH-428](#adr-arch-428) `--flag value` 解析只留一份：`parse-flag-pairs.mjs`
- [ADR-ARCH-429](#adr-arch-429) 判据脚本的目录遍历收进 `collect-files.mjs`（先迁 `check-hardcoded-copy`）
- [ADR-ARCH-430](#adr-arch-430) `check-architecture` 的目录遍历不迁：失败的一次尝试与真实约束
- [ADR-ARCH-431](#adr-arch-431) 迁 `check-effective-tokens` 的遍历，并记下 `relativeBase` 的坑
- [ADR-ARCH-432](#adr-arch-432) 两个行为分析 hook 的竞态保护并进 `beginRequest` / `isCurrentRequest`
- [ADR-ARCH-433](#adr-arch-433) 竞态保护全部收进 `beginRequest` / `invalidateRequest` / `isCurrentRequest`
- [ADR-ARCH-434](#adr-arch-434) 三处组件级竞态保护收进权威实现，竞态保护至此全部统一
- [ADR-ARCH-435](#adr-arch-435) 锁解毒收进 `poisoned_lock`：注释声称已收拢、实际散在 103 处
- [ADR-ARCH-436](#adr-arch-436) 锁解毒迁完 75 处，剩余 14 处是三类「不该迁或未匹配」
- [ADR-ARCH-437](#adr-arch-437) 锁解毒全部收完：剩 3 处是语义不同，不是遗漏
- [ADR-ARCH-438](#adr-arch-438) 读价格表出处只留一处：`readPriceTableStatus`
- [ADR-ARCH-439](#adr-arch-439) 第 40 条判据：安卓资源键在同语言内必须唯一
- [ADR-ARCH-440](#adr-arch-440) 两处「已有机器守、不必加判据」与一处需要产品判断的重复
- [ADR-ARCH-441](#adr-arch-441) 阻塞任务封装只留一份：`blocking_task::run_blocking`
- [ADR-ARCH-442](#adr-arch-442) 缓存键的构造只留一处：`dashboardCacheKeyOf`
- [ADR-ARCH-443](#adr-arch-443) 系统栏图标深浅只留一处：`SystemBarsForAppearance`
- [ADR-ARCH-444](#adr-arch-444) 新请求的加载态判定只留一处：`loadingModeForNewRequest`
- [ADR-ARCH-445](#adr-arch-445) ambient 容器的填充策略只留一处：`ambientContainerFill`
- [ADR-ARCH-446](#adr-arch-446) 口径切换开关只留一个声明：composable 版 `tokenModeToggle`
- [ADR-ARCH-447](#adr-arch-447) 协程取消异常只用一个 import：`kotlinx.coroutines`
- [ADR-ARCH-448](#adr-arch-448) 面积图路径只留一处：`buildSmoothAreaPath`
- [ADR-ARCH-449](#adr-arch-449) 跨零点清空时钟敏感数据只留一处：删掉 ViewModel 的冗余重置
- [ADR-ARCH-450](#adr-arch-450) 删掉两处描述已不存在代码的注释：`_cmd` 包装与壁纸 `dead_code`
- [ADR-ARCH-451](#adr-arch-451) 带忙碌态的异步操作只留一处：`useBusyAction`（已扩大：网关各页也用它；多了 `onError`，防重复点击改由 ref 判断，同一次渲染里连点也只执行一次；设置页整窗共享的忙碌态归 `useBusyTask`）
- [ADR-ARCH-452](#adr-arch-452) 最后 5 处 `String(cause)` 噪音改用 `userFacingErrorText`
- [ADR-ARCH-453](#adr-arch-453) 集合成员切换只留一处：`toggleSetMember`
- [ADR-ARCH-454](#adr-arch-454) 三类告警的 `run_alerts` 与四处 `load_settings`：核实与不合并的理由
- [ADR-ARCH-455](#adr-arch-455) 第 41 条判据：给用户看的错误文案不得直接 String(cause)
- [ADR-ARCH-456](#adr-arch-456) 第 42 条判据：安卓系统栏图标深浅只允许一处设置
- [ADR-ARCH-457](#adr-arch-457) 判据不是越多越好：loadingMode 那处为什么不立
- [ADR-ARCH-458](#adr-arch-458) 发布去重的记账结构只留一处：`cloud_snapshot::Published`
- [ADR-ARCH-459](#adr-arch-459) 一轮评估开头的「清理 + 开关」只留一处：`prepare_round`
- [ADR-ARCH-460](#adr-arch-460) 删掉安卓 6 个零引用的 internal 函数
- [ADR-ARCH-461](#adr-arch-461) 复核 ADR-ARCH-460 的删除是否符合 ADR-ARCH-408 的「未接线 vs 被替代」标准
- [ADR-ARCH-462](#adr-arch-462) 十处「挂载读一次 + 卸载保护」不收拢：Deletion Test 的反例
- [ADR-ARCH-463](#adr-arch-463) 复测 Rust 侧重复中文消息：28 条，并给出一条最清楚的反例
- [ADR-ARCH-464](#adr-arch-464) 网关备份清单只留一处：`AgentBackup` 进 contract 层
- [ADR-ARCH-465](#adr-arch-465) 统计响应的 meta 公共字段只留一处：`StatsMeta`
- [ADR-ARCH-466](#adr-arch-466) 行为分析的度量字段只留一处：`BehaviorMetrics`
- [ADR-ARCH-467](#adr-arch-467) 降级响应的公共部分只留一处：`UnavailableEnvelope` 与 `EntityRef`
- [ADR-ARCH-468](#adr-arch-468) 遍历 JSONObject 取对象项只留一处：`objectEntries`
- [ADR-ARCH-469](#adr-arch-469) `putNullable` 只留一处：新建 `JsonExtensions.kt`
- [ADR-ARCH-470](#adr-arch-470) 数值判定谓词只留一处：`contracts/numeric.ts`
- [ADR-ARCH-471](#adr-arch-471) 延迟动作的世代号只留一处：`generation.rs`（位置更新：`TrayWindowState` 在 `main_window.rs`）
- [ADR-ARCH-472](#adr-arch-472) 导入类存储的布局只留一处：`commands/import_store.rs`
- [ADR-ARCH-473](#adr-arch-473) 删掉两处 `read_bounded` 转发包装：Deletion Test 的正例
- [ADR-ARCH-474](#adr-arch-474) 三类形似重复扫尽后的结论：何时是重复、何时是语义命名
- [ADR-ARCH-475](#adr-arch-475) 删掉两个零引用的公开成员函数：`setQuota` 与 `createCanonicalQueryPayload`
- [ADR-ARCH-476](#adr-arch-476) 补扫「类成员函数」与「前端导出」两个角度：为什么上轮结论下早了
- [ADR-ARCH-477](#adr-arch-477) 费用档案的五个输入上限加契约测试：跨端同名同值常量里的无守护项
- [ADR-ARCH-478](#adr-arch-478) 路由权重上限与未知 Agent 兜底名也加契约测试：跨端常量全部有守护
- [ADR-ARCH-479](#adr-arch-479) 两个新角度扫完（RPC 名、词表键）并列出已扫尽的角度清单
- [ADR-ARCH-480](#adr-arch-480) 复扫 CSS 类名：差集仍为 0，并记下「扫描口径必须先核」的教训
- [ADR-ARCH-481](#adr-arch-481) `commands/mod.rs` 上默认 `grep` 失效：扫描工具的口径坑
- [ADR-ARCH-482](#adr-arch-482) 用 `rg` 重扫 Rust 顶层函数：两个口径坑与最终结论
- [ADR-ARCH-483](#adr-arch-483) 两个同步 SQL 的待清理子句：收拢要引入宏，改补守护测试
- [ADR-ARCH-484](#adr-arch-484) 昨日统计的 POST 收进 `post_yesterday_rpc`：两处逐字相同的八行（已被取代：`post_yesterday_rpc` 已删，昨日曲线与看板共用 `CloudRpcContext::call`）
- [ADR-ARCH-485](#adr-arch-485) `mod.rs` 剩余重复块核完：`cfg` 分支与泛型重载都不是重复
- [ADR-ARCH-486](#adr-arch-486) 扫「同名不同值」的跨端常量：绝大多数是巧合同名
- [ADR-ARCH-487](#adr-arch-487) 路由动画的时序只留一处：`V2RoutingStage` 改用 `WallpaperTimeline`
- [ADR-ARCH-488](#adr-arch-488) 已扫尽角度清单的完整版：13 个角度与各自的收尾结论
- [ADR-ARCH-489](#adr-arch-489) `impl` 块内联常量扫完：4 组全是外部平台 API 常量
- [ADR-ARCH-490](#adr-arch-490) 任务池里有过时记录：核实两条「待清理/待决定」的现状
- [ADR-ARCH-491](#adr-arch-491) 有上限的 HTTP 响应体读取只留一处：`bounded_http.rs`
- [ADR-ARCH-492](#adr-arch-492) 「拆分模型名 + 找启用供应商」只留一处：`resolve_enabled_provider`（位置更新：转发侧的请求地址与凭据头已归 `gateway/protocol.rs`）
- [ADR-ARCH-493](#adr-arch-493) 三组「模型名/接口地址」重复文案核实：都不合并，理由各不同（位置更新：两种地址都在 `gateway/protocol.rs`，仍是两个函数）
- [ADR-ARCH-494](#adr-arch-494) 23 条重复文案全部核实完 + `map_err` 惯用法不收拢
- [ADR-ARCH-495](#adr-arch-495) 任务池 (W) 从「等拍板」改为「已核实完」：第二条过时记录
- [ADR-ARCH-496](#adr-arch-496) 后端备份清单只留一处：三份字段相同的 struct 收进 `AgentBackupView`
- [ADR-ARCH-497](#adr-arch-497) 后端接入结果与恢复结果也只留一份：同一批收拢的另外两组
- [ADR-ARCH-498](#adr-arch-498) 限流状态读写只留一处：两条来源共用 quota/mod.rs
- [ADR-ARCH-499](#adr-arch-499) 续期失败也算 Unauthorized：判断只留在 classify 里
- [ADR-ARCH-500](#adr-arch-500) 上游 SSE 的两个上限只留一处（位置更新：上限与 `SseLines` 都在 `gateway/sse.rs`）
- [ADR-ARCH-501](#adr-arch-501) 两组影子常量：权威定义已在别处，却另写一份私有副本
- [ADR-ARCH-502](#adr-arch-502) 「同名 static 跨文件」扫完：9 组全部不收
- [ADR-ARCH-503](#adr-arch-503) 12 个原因码在安卓会显示「未知」：跨端差集此前无人核
- [ADR-ARCH-504](#adr-arch-504) 桌面端对 43 个原因码全覆盖，只有安卓缺 12 个；云端白名单有 1 个死码
- [ADR-ARCH-505](#adr-arch-505) 两个新角度扫完：同名 trait/interface 与多余 pub use
- [ADR-ARCH-506](#adr-arch-506) 已扫尽角度清单的当前完整版：20 个角度
- [ADR-ARCH-507](#adr-arch-507) 一整套 4,900 行的成本档案功能在生产 UI 里零调用
- [ADR-ARCH-508](#adr-arch-508) 删掉已被替代的 autostart_supported 命令，并给三份命令注册表加判据
- [ADR-ARCH-509](#adr-arch-509) 两个注册表角度扫完：Supabase RPC 与 Tauri capability 重叠
- [ADR-ARCH-510](#adr-arch-510) 删掉第 2 个已被替代的命令 get_claude_statusline_command
- [ADR-ARCH-511](#adr-arch-511) 删掉两个挂件命令：托盘走 Rust 内部调用，前端包装多余
- [ADR-ARCH-512](#adr-arch-512) 「命令包装独占下层函数」不机器化：45 处全是有意的解耦
- [ADR-ARCH-513](#adr-arch-513) 敏感词质轮转补上两环：基线格式校验与「变少要报」（已被取代：基线只记一个总数，变少只提醒，逐行由 `--range` 拦，见 575）
- [ADR-ARCH-514](#adr-arch-514) 文案质轮的 improvements 只提示不报错是合理的，不改
- [ADR-ARCH-515](#adr-arch-515) 状态页判据的两处措辞/条目缺口：门禁步数与判据条数（已被取代：同 185）
- [ADR-ARCH-516](#adr-arch-516) 状态页锚点元判据：把「匹配不到」从静默变成报错（已被取代：同 185）
- [ADR-ARCH-517](#adr-arch-517) check-docs 曾声称核了没核的事：日志目录不存在时必须如实报告
- [ADR-ARCH-518](#adr-arch-518) 架构门禁的通过文案只列举 8 项，实际核 47 条判据（已被取代：条数由脚本自己数）
- [ADR-ARCH-519](#adr-arch-519) DESIGN.md 的 schema 版本声明也加锚点守护（已被取代：锚点并进版本核对，单独的判据已删）
- [ADR-ARCH-520](#adr-arch-520) check-docs 台账缺席时整段跳过，输出必须如实说明
- [ADR-ARCH-521](#adr-arch-521) 两个领域扫完：错误处理与重试、日志与可观测性
- [ADR-ARCH-522](#adr-arch-522) PhoneSyncState 的跨端取值加判据
- [ADR-ARCH-523](#adr-arch-523) 11 个跨端字符串联合类型加判据：PhoneSyncState 同类缺口的完整版
- [ADR-ARCH-526](#adr-arch-526) 判据支持 (typeof CONST)[number] 派生，覆盖最后 6 个跨端类型
- [ADR-ARCH-527](#adr-arch-527) 第三个口径复核：7 个「名字不同」的跨端类型
- [ADR-ARCH-528](#adr-arch-528) 第四个口径复核：TS 内联字段里的联合类型
- [ADR-ARCH-529](#adr-arch-529) 字段级跨端守护**不做**：口径复杂度远高于枚举，且已有精确先例
- [ADR-ARCH-530](#adr-arch-530) 数据访问与缓存扫完：无重复、无泄漏、身份单一来源
- [ADR-ARCH-531](#adr-arch-531) UI 组件与设计系统扫完：色值硬编码的 87 个交集全是合法用法
- [ADR-ARCH-532](#adr-arch-532) `PlannedAlert` 三份定义收拢为一份：三类提醒共用同一个结构
- [ADR-ARCH-533](#adr-arch-533) 上游 chunk 的解析口径收拢为一份：`anthropic` 与 `gemini` 的 `push_chunk` 逐字重复
- [ADR-ARCH-534](#adr-arch-534) 补完 ADR-ARCH-533 的漏项：`StreamConverter` 自己也该用共享解析
- [ADR-ARCH-535](#adr-arch-535) 逐字相同函数体只剩 3 组，全是刻意的等价性基准；安卓与前端命名无重复
- [ADR-ARCH-536](#adr-arch-536) 结构相同的函数体扫完：3 组候选全部不收拢
- [ADR-ARCH-537](#adr-arch-537) `CodexTarget` 删除：与 `AgentTarget` 字段逐字相同，且权威位置就在隔壁
- [ADR-ARCH-538](#adr-arch-538) 复查 24 处「自述已收拢」的注释：只有 `create_private_temp_file` 没兑现
- [ADR-ARCH-539](#adr-arch-539) 把「用注释描述的形状去搜」做成复查方法：24 处声明全部核实完
- [ADR-ARCH-540](#adr-arch-540) 前端两处漏迁移：注释点名的文件自己还在手写
- [ADR-ARCH-541](#adr-arch-541) 前端与安卓 26 处声明核实完：全部兑现，但找到一条「分层强制的必要手写」
- [ADR-ARCH-542](#adr-arch-542) 修正 `numeric.ts` 的误导性注释：目录名 `contracts` 不代表分层
- [ADR-ARCH-543](#adr-arch-543) 105 组同名常量核实完：全部不收拢，一处注释措辞误导已修正
- [ADR-ARCH-544](#adr-arch-544) 40 处「声称一致」的注释核实完：只有 `usageAnomaly.ts` 一处误导
- [ADR-ARCH-545](#adr-arch-545) `EntitySelection` 的手写子集改为 `Pick`：同名类型两份声明
- [ADR-ARCH-546](#adr-arch-546) `onNotify` 的回调签名收成 `GatewayNotify`：6 处手写同一行
- [ADR-ARCH-547](#adr-arch-547) 回调签名扫全仓：再收两处，`ShowMessage` 上移到 `types.ts`
- [ADR-ARCH-547 补记](#adr-arch-547) Rust 侧 `dyn FnMut` 签名**不收**：类型别名会引入 `'static` 约束
- [ADR-ARCH-548](#adr-arch-548) 修正 ADR-ARCH-547 补记：`dyn FnMut` 签名**可以收**，带 `'_` 的别名即可
- [ADR-ARCH-549](#adr-arch-549) `storage_time` 的三处签名收成 `StorageTime`：调用点传的是同一个函数
- [ADR-ARCH-550](#adr-arch-550) 跨文件闭包签名清零；同名方法与普通参数不适用「看实参」判据
- [ADR-ARCH-551](#adr-arch-551) 统计口径字段在 9 个 struct 各写一份；`check:tokens` 只守前端，Rust 侧三处实现口径一致
- [ADR-ARCH-552](#adr-arch-552) 实测复核 ADR-ARCH-551 的「`check:tokens` 不扫 Rust 不是缺口」：三处都有有效守护
- [ADR-ARCH-553](#adr-arch-553) SQL 片段与 SQL 字符串两个口径都无收获；任务池 (Z) 的守护测试确认在跑
- [ADR-ARCH-554](#adr-arch-554) 上游契约注释与 `cfg` 分支两个口径核实完：都是「必然不同」而非重复
- [ADR-ARCH-555](#adr-arch-555) 三处过期的 `#[allow(dead_code)]` 删除：注释说「暂无调用方」但都有生产调用
- [ADR-ARCH-556](#adr-arch-556) 全仓 62 处 `#[allow(...)]` 逐个实测：剩余 59 处全部必要
- [ADR-ARCH-557](#adr-arch-557) 锁屏三个未接线路板核实：KPI 已被覆盖、工具分布无替代物（待产品确认）
- [ADR-ARCH-558](#adr-arch-558) 全仓零引用函数扫完：10 个全部有明确归属，无需新增删除
- [ADR-ARCH-559](#adr-arch-559) 按维护者拍板整套删除未接线成本档案（任务池 (W2)）
- [ADR-ARCH-560](#adr-arch-560) 安卓 12 个桌面本机 quota 原因码统一映射至「额度来源暂不可用」，第 44 条判据基线收紧至 0（任务池 (V)）
- [ADR-ARCH-561](#adr-arch-561) 进程回收用例使用测试专用超时，消除满负载门禁偶发红灯（任务池 (Y)）
- [ADR-ARCH-562](#adr-arch-562) 删掉重复编译二十个模块的影子测试包，把七处互相回调的小环拆开
- [ADR-ARCH-563](#adr-arch-563) 把计价、用量、云端会话、云端汇总与云端同步从命令层里分出来，Rust 顶层模块不再成环并由门禁守住
- [ADR-ARCH-564](#adr-arch-564) 模块公开面判据按真实引用统计，默认导出只留给整块加载，样式类没人用就报
- [ADR-ARCH-565](#adr-arch-565) 安卓界面子包单向依赖：共用控件进 ui/controls，预览页移出正式包（没做的根包部分已由 569 完成，判据扩大到整个 `mobile/`）
- [ADR-ARCH-566](#adr-arch-566) 共用的 Rust 机制各有一个主人，写法由一张表守住；原子写保留两种（部分已被取代：Windows 上有别的进程开着目标文件时，两种原子写都会退到普通改名并短暂重试，见 573）
- [ADR-ARCH-567](#adr-arch-567) 扫描工具与本机额度来源用静态清单描述，不用 trait
- [ADR-ARCH-568](#adr-arch-568) 文档不抄能算出来的数字，门禁清单只有一份，棘轮只记总数，行为用测试守而不是比对源码
- [ADR-ARCH-569](#adr-arch-569) 安卓根包是最底层，整个 mobile 包不成环
- [ADR-ARCH-570](#adr-arch-570) 「一天从几点开始」只有 `DayStart` 一个参数，壁纸与看板读同一条统计查询
- [ADR-ARCH-571](#adr-arch-571) 访问用户云端只有一种客户端：不跟随重定向，身份头由一处加
- [ADR-ARCH-572](#adr-arch-572) 一套动效语言，「减少动态效果」在一处统一关掉
- [ADR-ARCH-573](#adr-arch-573) 跨端规则与接口用共享样本核对，发布方与解析方各读一次；Windows 替换文件时宁可少一次落盘保证也不丢写入
- [ADR-ARCH-574](#adr-arch-574) 前端每份共享状态只有一个入口：设置只交改过的字段，统计请求只走 `readStats`，各 hook 自己清自己的状态
- [ADR-ARCH-575](#adr-arch-575) 公开仓库红线逐行判断、总数变少只提醒；多余导出按语法树核对绑定
- [ADR-ARCH-576](#adr-arch-576) 云端回应里不可信的字段在客户端归一，「还没部署」只认 `PGRST202`
- [ADR-ARCH-577](#adr-arch-577) 来源没给的型号只记占位名；工具的占位名、目录与名字各登记一处
- [ADR-ARCH-578](#adr-arch-578) 行为分析与异常检测按每天的起始时刻分天，上传云端的分片仍按日历
- [ADR-ARCH-579](#adr-arch-579) 命令行与 MCP 的文字和界面同一种写法，剩余额度分档只有 `quota/level.rs`
- [ADR-ARCH-580](#adr-arch-580) 含用量或地址的状态文件仅本人可读
- [ADR-ARCH-581](#adr-arch-581) 多账号写「来源 · 账号」，浮层次序只用六个令牌，闲置代码删除
- [ADR-ARCH-582](#adr-arch-582) 安卓金额带 ≈ 且默认美元，桌面动效缩短，「请求」子页改叫「明细」
- [ADR-ARCH-583](#adr-arch-583) 查询快照与扫描共用账本文件锁，数据没覆盖到的周期报未知而不是 0
- [ADR-ARCH-584](#adr-arch-584) 清理截止日存在账本外，重建丢行时先不清旧备份，恢复按字段保留本机改动
- [ADR-ARCH-585](#adr-arch-585) 路由组按「成员的问题」换下一个，网关停下前说明会断开谁
- [ADR-ARCH-586](#adr-arch-586) 导出只有一份定义并由后端一次写完，排序先于截断，读到一半不换列表
- [ADR-ARCH-587](#adr-arch-587) 后端直接出字的句子中英写在一处，导出跟随界面语言，MCP 固定中文
- [ADR-ARCH-588](#adr-arch-588) 改已有价格要选从哪天算起，默认今天，旧价段沿用 `history`
- [ADR-ARCH-589](#adr-arch-589) 数字输入只有一份解析并回显读法，第一条预算随之打开提醒，额度用完单独说明
- [ADR-ARCH-590](#adr-arch-590) 安卓额度最紧的排最前，后台读取自己续期，跨天写数据日期
- [ADR-ARCH-591](#adr-arch-591) 应用内的报告文档不靠内联样式，不放宽安全策略
- [ADR-ARCH-592](#adr-arch-592) 安卓动态壁纸跟随系统语言，英文界面由门禁和截图守着
- [ADR-ARCH-593](#adr-arch-593) 一级导航回到侧栏，概览顺序固定，主图自己画
- [ADR-ARCH-594](#adr-arch-594) 额度先说结论，撑不撑得到重置处处同一句
- [ADR-ARCH-595](#adr-arch-595) 账目先说花了多少，再给明细；分析收起来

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

---

## ADR-ARCH-007 Rust 侧：持久身份与安全口径各归一处

**背景**：用同样的「规范化函数体比对」扫 `src-tauri/src/**`（跳过 `#[cfg(test)]`），
在纯函数层面找到四组重复，且都不是无关紧要的重复：

| 语义 | 重复处数 | 改错的后果 |
|---|---|---|
| FNV-1a 64（行 id 与内容指纹） | 4 | 明细游标指向别的行；一小时/一份快照被判成「变了」反复重传，或被判成「没变」吞掉更新 |
| 快照 `content_key` / `server_text_len` | 3 | 同一次改动在一个同步模块里重传、在另一个里不传 |
| 通知标签 `safe_label` | 3 | 新增一个可疑字符时漏改一处，路径/URL/账号/金额就被带进系统通知 |
| `Retry-After` 解析 | 2 | 同一个上游在两条额度路径上表现出不同的重试节奏 |

**决定**
- `src-tauri/src/stable_hash.rs`：`fnv1a` / `fnv1a_hex` 的唯一定义，附「旧实现产出的值」
  断言，算法一变测试先红。
- `src-tauri/src/cloud_snapshot.rs`：`content_key`（忽略 `generatedAt`）与
  `server_text_len`（按 `octet_length(jsonb::text)` 估算）的唯一实现。
- `redact.rs`：`notification_label` + `MAX_NOTIFICATION_LABEL_CHARS`。`redact` 的职责
  扩写为「不把敏感信息带出去的两处口径」（`Debug` 掩码与通知标签）。
- `quota/mod.rs`：`retry_after_seconds` + `MAX_RETRY_AFTER_SECONDS`（余额 Provider 与
  自定义端点共用）。

**放弃的替代方案**：把 `content_key` 放进 `routing_publish`（`budget_publish` 已经在
`use` 它的 `server_text_len`）。那会让「预算同步」依赖「路由同步」这个无关功能；
判据属于两者共有的概念，应放在两者之下。

**代价**：新增两个顶层小模块，并以全路径 `crate::…` 引用而不是再引入别名——全路径让
「这个调用属于哪个口径」在调用点就能读出来。

---

## ADR-ARCH-008 按 home 推导的函数不得读环境变量

**背景**：`cargo test` 在本机（Windows，且本机正跑着 Cindy）红了一条与本轮改动无关的
测试：`scanner::tests::…cindy_fork_of_a_default_home_thread_skips_the_replayed_history`
断言 `batch.complete` 失败，单条耗时 137 秒。原因是
`scanner::cindy::app_data_dirs_for_home(home)` 在读环境变量的同时接受一个 `home` 参数：
测试传入临时 home，函数却仍然把真实的 `%APPDATA%` 加进来，于是扫描把开发机上真实的
Cindy 安装一起扫了一遍，数据量大到扫描被判为不完整。CI 在 Linux 上跑，
`XDG_CONFIG_HOME` 通常未设，所以这个问题在 CI 永远看不到。

**决定**
- `cindy_user_data_dirs(home, extra_app_data_dirs)`：**只**按 home 推导；
  额外目录由调用方显式传入。`cindy_env_app_data_dirs()` 负责读环境变量。
- 生产入口（`scan_codex`、`pi_session_roots`、`project_index`、`session_analysis`）
  显式传入 `cindy_env_app_data_dirs()`，行为不变；测试传 `&[]`，结果与宿主无关。
- 新增两条测试：`roots_derived_from_a_home_never_escape_it`（推导结果不得跑出 home）、
  `extra_app_data_dirs_are_used_only_when_passed_in`。

**判断依据**：接受 `home` 参数的函数读全局环境，属于「看起来是纯函数、实际依赖宿主」
的隐式耦合——它让同一份代码在 CI 与开发机上行为不同，而这正是测试最不该有的性质。

**代价**：四个生产调用点多了一个参数；`cindy_*_roots_in` 改名为 `cindy_*_roots`
（`_in` 后缀原来是「按 home 推导」的标记，现在由参数表达）。修复后该测试从 137 秒
降到 0.04 秒，Rust 全量测试从 199 秒降到 139 秒。

---

## ADR-ARCH-009 死导出按「无引用」删除，而不是留着当文档

**背景**：用一次性探针（按标识符统计 `src/**`、`tests/**`、`e2e/**` 里的引用）扫出 12 个
导出在生产与测试里都没有第二处引用。逐条核对后删除 9 个：

| 位置 | 内容 |
|---|---|
| `src/utils/shareCardRenderer.ts` | `SHARE_TEXT_FIT_MODES`、`SHARE_LAYOUT_ANCHORS`、`SHARE_PAINT_CALIBRATION_BOXES`（`SHARE_TEXT_BOXES` 的别名）、`getAchievementCardPositions`、`ensureShareCardFontsReady`（`ensureShareCardAssetsReady` 的别名） |
| `src/types.ts` | `BehaviorAnalysisQuery`（`extends StatsQueryContext {}` 空壳）、`BehaviorAnalysisRequest` |
| `src/hooks/useDashboardLayouts.ts` | `reloadDashboardLayoutsForTest` |
| `src/features/gateway/contentSamplingApi.ts` | `SamplingStatusLoader`、`SamplingStatusSetter`、`SampleReader` |

**判据**：别名（`export const x = y`）与空壳接口先删——它们不增加任何信息，只增加「改哪个」
的歧义。带注释的类型也删：注释写的是**过去**的调用约定，而真正生效的约定在 Rust 命令的
参数校验与契约测试里；留一个没人用的 `interface` 会让下一个读者以为它在约束什么。

**不做的**：没有把「无引用导出」做成门禁。判据依赖启发式（`export` 后仍可能被本文件使用、
或跨 `scripts/` 被 Node 脚本按路径直取），误报会让门禁失去信任，而清理是一次性动作。
探针方法记录在此，需要时按「标识符出现次数」重扫即可。

**代价**：`BehaviorAnalysisRequest` 上那段契约 v1.2 的说明文字不再出现在源码里；对应语义
仍由 `docs/contracts/`、Rust 侧参数校验与其测试承载。

---

## ADR-ARCH-010 设置页的视图模型与渲染分开

**背景**：`src/components/settings/QuotaSection.tsx` 2,116 行，装着 9 个组件与十余个纯函数：
来源五态映射、来源探测结果解析、余额卡片视图模型、实验套餐卡片视图模型，与页面组件混住。
后果是「改一条状态的文案或判定」要打开所有来源共同所在的文件，而纯函数无法脱离整页渲染
被单独钉住。

**决定**：把纯视图模型迁到 `src/utils/quotaSourceView.ts`（439 行），组件文件降到 1,711 行。

**切分判据**：只搬「不碰 React、不读 DOM、只依赖契约类型与文案表」的部分：
`quotaOverviewSummary`、`quotaSourceCardView`、`parseQuotaSourceDetections`、
`orphanedCustomQuotaProviders`、`balanceAmounts`、`balanceCardView`、`formatBalanceAmount`、
`experimentalPlanCardView`、`experimentalPlanReasonSentence`，以及它们共用的类型与内部小函数
（`sourceWindows`、`latestObservedAt`、`formatSourceAsOf/Relative/Reset`）。

**留在组件文件的**：`BALANCE_STATE_TONES`、`BALANCE_VENDOR_HINTS`、`emptyRelayDraft`、
`BalanceSourceStatus`、`QuotaBalanceCard`、`QuotaExperimentalPlansCard` 等——它们是渲染细节
（DOM 结构、样式类名、图标），搬进 `utils` 只会把 JSX 带到纯逻辑层，并被架构门禁拦住。

**放弃的替代方案**：把 `QuotaSection` 拆成目录 + 每来源一个组件文件。那是第二步，且会与
在途的 `settings-gateway-align` 分支在设置页目录里冲突；而**纯函数外移**这一步没有冲突面，
还顺带让三个测试文件从「从组件里 import 纯函数」改成从 `utils` 取，语义更直。

**代价**：三个测试文件的 import 指向改变（`QuotaSection.test.tsx`、
`QuotaBalanceCard.test.tsx`、`QuotaExperimentalPlansCard.test.tsx`），以及
`tests/frontend-contracts.test.mjs` 里 `orphanedCustomQuotaProviders` 的取用路径。

---

## ADR-ARCH-011 额度设置页按来源拆成独立组件文件

**背景**：ADR-ARCH-010 把纯视图模型搬出 `QuotaSection.tsx`（2,116 → 1,711 行）后，剩下九个
组件仍共处一文件：来源状态卡、余额卡、实验套餐卡、Claude 接入预览弹窗、告警卡与页面主体。
改任何一张卡都要在同一个文件里穿行，且三张卡各自的测试都要从 `./QuotaSection` 取组件。

**决定**（组件文件 1,711 → 1,196 行）：

| 文件 | 内容 |
|---|---|
| `QuotaSourceStatus.tsx`（90 行） | 来源五种状态的状态卡：色调、安装入口、读取按钮 |
| `QuotaBalanceCard.tsx`（222 行） | API key 供应商与中转站的自有余额读取 |
| `QuotaExperimentalPlansCard.tsx`（200 行） | 实验套餐卡与「确认风险后才读取」的弹窗 |
| `QuotaSection.tsx`（1,196 行） | 页面主体、自定义/公司来源、Claude 一键接入 |

`QuotaSourceStatus` 单独成文件而不是复制进两张卡：它同时被页面主体与实验套餐卡使用，
留在页面里会让「实验套餐卡」反向依赖「页面」。

**代价**：`tests/frontend-contracts.test.mjs` 的 `readQuotaSectionWithCopy()` 改为读取这四个
文件。这不是迁就重构——守卫断言的是「设置页里存在这条行为」，一个只读页面主体的守卫在
拆分后读到的就是搬空的文件，会静默变成永远通过。同理把三个新文件加进
`src/i18n/messages.test.ts` 的「已完全本地化」清单（实测三者无硬编码中文）。

---

## ADR-ARCH-012 预测三元组格式化与设置字段一致性各守一处

**背景（两件事，同一类问题：同一事实存在两份）**

1. **预测数值格式**：`src/utils/forecast.ts` 里有一份 `formatTokenTriple` 与 `TOKEN_UNITS`，
   `src/components/TrendPanel.tsx` 里另有一份完全相同的算法与同内容的 `FORECAST_TOKEN_UNITS`。
   金额那一半在 T10.197 就统一了（注释里还留着记录），Token 这一半没跟上——两侧同时改才不漂移。
2. **设置字段**：`AppSettings` 在 Rust（`settings.rs` 的 struct + `Default`）与 TypeScript
   （`types.ts` 的 interface + `DEFAULT_SETTINGS`）各有一份。既有契约测试只覆盖了挂件相关的
   十几个字段，其余字段加在 Rust 而没加进 TS 时，两端测试都不会红，UI 只是永远看不到那个设置。

**决定**

1. `formatTokenTriple` 与 `FormattedTriple` 由 `utils/forecast.ts` 导出，`TrendPanel.formatForecastTriple`
   只保留图上特有的一条规则（点值写成 `<$0.01` 时不再叠加 ≈），Token 分支直接委托。删掉
   组件里的单位表与算法副本。
2. 新增契约测试「AppSettings 的字段在 Rust 与 TypeScript 两侧一致」：解析两侧字段名做双向比对，
   并用 `RUST_ONLY` 登记表记录「前端不需要」的字段（当前只有 `widget_panel_version`，一次性迁移
   标记）。登记表**失效即报**：字段被前端接手后必须删除豁免，否则它会退化成永久白名单。

**验证方式**：把 `types.ts` 的 `cost_cny_per_usd` 改名后，新测试立刻报
「types.ts 的 AppSettings 缺字段：cost_cny_per_usd」；改回即绿。

**代价**：契约测试多了两个解析函数（四空格 Rust 字段 / 两空格 TS 字段）。格式变了会解析失败——
测试会明确报「没能解析」，而不是静默通过。

---

## ADR-ARCH-013 全局样式表的层叠顺序成为显式事实

**背景**：全局样式的层叠顺序此前由三处共同决定——`src/main.tsx` 的五条 import、
`src/index.css` 内部的 `@import`、以及散落在组件里的 `import './x.css'`。要回答
「同权重下哪条规则生效」，得同时读入口、25 个 `src/styles/*.css` 和组件的 import。

**决定**：新增 `src/styles/app.css` 作为唯一的全局入口，用五条 `@import` 声明顺序
（`../index.css` → `shell` → `surfaces` → `settings-pages` → `onboarding`），
`main.tsx` 只 import 它。新增契约测试钉住这份顺序，并断言 `main.tsx` 不再逐个引入全局样式；
原有那条「settings-pages 必须晚于 surfaces」的守卫改为读 `app.css`。

**构建产物差异（实测）**：改前改后主 CSS 都是 310,975 字节，唯一的位置变化是 Tailwind 的
`@property` 注册块从外壳样式之后移到了文件末尾，其余内容相对顺序不变（后续内容整体位移
3,202 字节，即该块的长度）。`@property` 是全局属性注册，不参与选择器层叠，因此这一步
对渲染是无害的；已用 Playwright 在本机对照：`dashboard-layout`（1 条既有 Windows 拖拽失败
保持不变）、`settings-cards` + `onboarding`（13 条全过）。

**放弃的替代方案**：只用注释约定顺序。约定没有执行者——这正是顺序变成隐式的原因。
也考虑过把 `index.css` 内部的 `tokens.css`/`motion.css` 一并搬进 `app.css`：
那会改变令牌与产品样式的相对位置（令牌必须在最前），风险远大于收益。

**顺带记录一次失败的尝试**：本想把 64 处契约守卫的 `readSource(index.css)` 一律换成
「按 app.css 顺序拼接全文」，`test:frontend` 立刻打红 8 条。原因是那些守卫里有
`css.slice(css.lastIndexOf('@media (max-width: 600px)'))` 这类**位置性**写法——拼接后
「最后一个 600px 断点」来自另一个文件，切片指向了错误位置。结论：拆分 index.css 时必须
逐块处理，存在性守卫可以换成拼接读取，位置性守卫必须改成在所属文件内定位。已回滚，
未提交任何半成品。

---

## ADR-ARCH-014 转发层只保留有契约理由的那一个

**背景**：`src/**` 里除 `utils/frontendContracts.ts` 的契约 barrel 外，还剩两处纯转发：

- `components/brand/BrandIcon.tsx` 转发 `brandIcons.ts` 的 `CUSTOM_BRAND_SVGS`、
  `resolveBrandIconKey`（以及一个没人用的 `BrandIconId`）；
- `utils/shareCardRenderer.ts` 转发 `shareSummary.ts` 的 `ShareLayoutKey`。

两处都是上一轮拆分留下的兼容层：`resolveBrandIconKey` 只有一个调用方从旧路径取，
`ShareLayoutKey` 只有 `ShareCardModal.tsx` 从旧路径取。转发层不封装任何复杂度，只让
「这个名字到底归谁」多一个候选答案。

**决定**：删除这两处转发，两个调用方改为从权威模块导入。

**保留的**：`utils/frontendContracts.ts` 的 barrel。它是**契约层对外的稳定导入面**
（29 个模块依赖它），隐藏了契约子模块的划分；上游按域拆分契约时，调用方不需要跟着改。
这与「只为兼容旧路径存在的转发」是两件事，判断标准是：删掉它会让调用方被迫知道更多
实现细节，还是只是迫使他们改一行 import。

**代价**：`QuotaHighlights`/`QuotaPanel` 各多一行 import；`ShareCardModal` 的类型来源
从渲染器改为摘要模块（更准确：`ShareLayoutKey` 本来就是摘要的布局键）。

---

## ADR-ARCH-015 index.css 逐块外迁：第一批（模型费用面板）

**背景**：`index.css` 10,949 行，25 个 `src/styles/*.css` 里已有按域拆好的样式，主体却仍在
一个文件里。上一批立好了层叠顺序事实（ADR-ARCH-013），本批做第一块迁移并把它走成一套
可复用的流程。

**选块标准**：选择器全部带同一个特性前缀、单一组件渲染、无位置性守卫引用。

第一批：`Model Cost Distribution & Cache Breakdown Panel`（43 条 `.model-cost-*` /
`.model-cache-*` 规则）→ `src/styles/modelCostDistribution.css`，由
`ModelCostDistributionPanel.tsx` 自己 import。

**关键点：断点内的同类规则要一起搬。** 只搬主体会留下「一半在这里、一半在全局表」的分裂，
locality 反而更差。因此 601 断点里的 `.model-cost-name`、600 断点里的
`.model-cost-row-btn` / `-meter` / `-amount` / `-share` / `-badge` / `-drilldown-btn` /
`-drilldown-label` 也一并搬进面板文件（在同名 `@media` 里按原顺序重建）。

**例外**：`.model-cost-row-btn` 仍在 `index.css` 的 `min-block-size: 44px` 选择器组里。
那是跨特性的无障碍不变量，按类拆开会让「44px 清单」不再集中可审；面板文件头写明了这件事。

**顺带修掉一条假通过的守卫**：原断言
`/\.model-cost-row-btn\s*\{[\s\S]*min-block-size:\s*44px;/` 靠 `[\s\S]*` 吃到文件后面
不相关的规则而恒真——`.model-cost-row-btn` 从来没有独立的 44px 规则。迁移后它暴露出来，
改成断真实的组：`/\.model-cost-row-btn,[\s\S]{0,200}?\{\s*min-block-size:\s*44px;/`。

**新增防回归守卫**「模型费用面板的样式只住在它自己的文件里」：断言组件 import 了面板样式、
主体与两个断点规则都在面板文件里，且 `index.css` 除那条 44px 选择器组外不再出现
`.model-cost-*` / `.model-cache-*`。这样下一块迁移时不会有人把规则又写回全局表。

**验证**：`test:frontend` 335 条全过；`vite build` + 包体预算不变；Playwright 本机跑
`english.spec.ts` 全量 23 条通过（其中一条专门点击模型费用面板的下钻按钮），
`dashboard-layout` 保持原有 1 条 Windows 拖拽失败。

**代价**：面板样式现在是懒加载 chunk 的一部分。面板首次出现在概览页时样式随组件模块一起
到位，不会有「先无样式后补样式」的可见阶段（面板本身也是懒加载的）。

---

## ADR-ARCH-016 index.css 第二批：分享弹窗（并消灭一个 CSS 补丁文件）

**背景**：`src/styles/shareCardModal.css` 原本是个**补丁文件**：它只有两条规则
（`.share-action-digest { min-block-size: 44px }`、`.share-modal-actions { flex-wrap: wrap }`），
作用是覆盖 `index.css` 里同名规则的挤压问题，理由写在 30 多行注释里。也就是说，
「分享弹窗长什么样」分散在 `index.css`（主体 407 行 + 两个断点）与一个补丁文件里。

**决定**（`index.css` 10,575 → 10,068 行）

- 分享弹窗主体（`.share-modal-*` / `.share-action-*` / `.share-privacy-*`）与三个断点内的
  规则（768 纵向堆叠、600 收紧预览、340 收窄布局说明）整体迁入 `shareCardModal.css`。
- 补丁文件的两条规则并入对应位置：`flex-wrap` 写进顶层 `.share-modal-actions`（并保留
  「为什么必须无条件生效」那半段解释——768/769 之间曾有开区间缝隙），
  `.share-action-digest` 的 44px 下限写到其余动作按钮旁。补丁文件不再存在。

**新增一处浏览器级回归** `e2e/share-card.spec.ts`：分享弹窗此前**没有任何 e2e 覆盖**，
那次挤压事故只靠注释 + 一条 CSS 规则守着。新用例断言三个动作按钮的盒宽不被挤成竖排、
盒高不低于 44px 且不超过一行（换了行但没被压扁），容器不横向溢出；窄窗另有一条纵向堆叠用例。
**已验证守卫有效**：把 `flex-wrap: wrap` 删掉后用例立刻失败（盒高 139px，逐字竖排），
恢复即通过。

**代价与教训**：迁移过程中 `@media (max-width: 600px)` 块的收尾大括号被切掉，`vite build`
报 `CssSyntaxError`。当时我把 build 输出末尾的 `errors: [Getter/Setter]` 当成了 Tailwind
的常规提示而没有检查退出码，直到 e2e 报「模块动态导入 500」才定位到。此后本批改为显式检查
`build exit=0`。契约测试与 vitest 都发现不了 CSS 语法错误，构建退出码才是那道门。

---

## ADR-ARCH-017 迁移样式块时必须查「特异性 × 加载顺序」，不能只比对同名选择器

**背景**：第二批把分享弹窗迁出 `index.css` 之后，我做了一次「同名选择器 + 同名属性」的重叠
比对，发现三处；逐一处理后我以为渲染等价，结果 e2e 量出来版式按钮圆角是 **8px**，而按我
当时的推理应该是 10px。真正的原因不在我检查的两个文件里：

```css
/* src/styles/settings-pages.css（迁移前） */
.share-modal-surface .share-layout-btn { border-radius: 8px; }   /* 特异性 0,2,0 */
/* src/index.css 末尾「Apple 打磨」段 */
.share-layout-btn { border-radius: 10px; }                        /* 特异性 0,1,0，一直被盖住 */
```

也就是说：那条 10px 的「打磨」规则**从来没有生效过**，用户看到的始终是 8px。我按「谁排在
后面谁赢」去推理，漏了特异性这一维。

**决定**

- 迁移一块样式前，比对范围必须是**整个应用样式表**（`app.css` 声明的全局文件 +
  所有组件侧文件），而不是只看 `index.css`；比对内容至少包含「同名选择器」与「同一元素的
  不同特异性选择器」。前者可以脚本化，后者要在评审里看。
- 分享弹窗真正生效的那组 `.share-modal-surface …` 规则（126 行）原本住在
  `settings-pages.css`——因为弹窗能从设置页打开。它现在与弹窗基础规则同处
  `shareCardModal.css`：基础在前、定稿覆盖在后，读一个文件就能回答「为什么是这个样子」。
- e2e 新增一条断言，钉住**用户实际看到的**圆角（8px），不钉我推出来的值。

**代价**：`settings-pages.css` 少了 126 行（1,255 → 1,129 行区间），分享弹窗样式集中到
一处；`tests/frontend-contracts.test.mjs` 里两条 44px 触控下限断言改为读分享样式表。

**教训**：`--radius-md: 8px` 与打磨段写的 `10px` 相差 2px，肉眼在截图里未必分得出来，
只有「量计算样式」这种断言才靠得住。迁移 CSS 的验证标准应当是浏览器实测，而不是读代码。

### 补充：迁移后的全量重叠盘点（2026-10）

把「组件侧样式文件」与「`app.css` 声明的全局样式表」按选择器 + 属性做重叠比对，当前 6 处：

| 组件侧文件 | 选择器 | 重叠属性 | 判定 |
|---|---|---|---|
| `modelCostDistribution.css` | `.model-cost-meter-fill` | `animation` | 全局规则在 `motion.css` 的 `:is(…)` 里（特异性更高），实际由它赢；不冲突 |
| `settings-navigation.css` | `.settings-directory-list > button:hover` | `background`、`color` | 全局那两条在 `@media` 内，与这里不是同一上下文 |
| `workbuddyAnalytics.css` | `.behavior-summary-grid` / `.behavior-stat-icon` / `.behavior-stat-text` / `.behavior-stat-label` | 若干 | 有意的分层：`surfaces.css` 给卡片外观（边框/圆角/底色）并与 `.details-summary` 共用，特性文件只细化 `display`/`gap`/排版 |

结论：**没有**因本轮迁移引入的无意冲突。盘点也说明「重叠 ≠ 重复」——`surfaces.css` 那几组是
与 `.details-summary` 共享的基础外观，按类拆开会让两个摘要条的外观各自漂移。因此不做
「组件侧不得与全局重叠」的门禁：宽泛的重叠会淹没真正的冲突，判断仍要人看特异性与上下文。

---

## ADR-ARCH-018 趋势面板的展示语义迁到 utils（组件只负责画）

**背景**：`src/components/TrendPanel.tsx` 1,443 行，除图表渲染外还带着一层纯展示语义：
口径标签、桶/星期文案、预测叠加层，以及「这次为什么没有预测」的判据。它们不碰 React、
不读 DOM，只依赖契约类型、文案与 `utils/forecast` 的统计结果。

最直接的证据是 `src/utils/reportExport.test.ts` 里的
`import { isCloudComparisonBaselineUnverified } from '../components/TrendPanel'`：
一个 `utils` 层的纯判据，却要 import 整个图表组件（连带 ECharts）才能测。

**决定**：把纯展示语义迁到 `src/utils/trendPresentation.ts`（245 行），TrendPanel 降到
1,216 行。留在组件里的是 props 形状、`RANGE_COMPARISON_LABELS`、
`formatAverageTokens`、KPI 单元格与图表配置——即「怎么画」。

**踩到的一个边界**：第一次切分把 `TrendPanelProps`、`RANGE_COMPARISON_LABELS`、
`formatAverageTokens` 一起带走了，编译立刻报它们在新位置无人使用——因为使用者是组件里的
渲染代码。这说明切分边界应当按**调用方**而不是按行号：先问「谁在用」，再决定归谁。
另外 `civilMonthDay` 在两个文件里都有调用方，因此导出共享，而不是复制第二份。

**代价**：三个 TrendPanel 测试文件的 import 拆成「组件从 `./TrendPanel`、纯函数从
`../utils/trendPresentation`」；`tests/frontend-contracts.test.mjs` 里那处 import 同步改指。

---

## ADR-ARCH-019 扫「跨模块导入组件文件里的非组件导出」，两类问题一起收

**背景**：按「谁在 import 组件文件里的纯函数/类型」扫全仓，得到 30 处。多数是
`anchoredPopover.ts`、`brandIcons.ts`、`SettingsPrimitives.tsx`、`usageSummary.ts` 这类
**本来就住在 components 下的非组件模块**，属于合理归属。真正的问题是纯逻辑被组件拥有：

1. `describeMetricChange` / `MetricChange` 住在 `MetricsGrid.tsx`（KPI 卡片组件），却被
   趋势卡、**挂件的纯数据模型** `widget/cardModel.ts` 与挂件卡片使用——一个纯模型为了拿
   一条文案去 import 一个 UI 面板。
2. `formatCacheNetSavedUsd` 独占一个 8 行模块 `utils/cacheSavingsDisplay.ts`，而它属于
   `utils/cacheDisplay.ts` 的缓存展示语义：**浅模块**（一个函数、四个调用方）。

**决定**

- 新增 `src/utils/metricChange.ts`（93 行）：`MetricChange`、`describeMetricChange` 与三个
  纯助手（`signed`、`incomparableChange`、`baselineMissing`，组件里还有调用方因此导出）。
  四个消费者改指新模块。
- 把 `formatCacheNetSavedUsd` 并进 `utils/cacheDisplay.ts`，删除 `cacheSavingsDisplay.ts`。
  判断依据是 Deletion Test：删掉这层，复杂度没有扩散到调用方（只是 import 路径换一行）。

**没有动的**：`DashboardTab.tsx` 的 `dashboardQueryIdentity`（被 `App.tsx` 使用）与
`heldRangeNoticeCopy`（被 `BehaviorAnalysisView` 使用）。它们同样属于「纯文案住在组件里」，
但把整组外移要改 `App.tsx` 的 import，而该文件正被在途分支大改——按「保护并行改动」优先，
留到分支合入后处理。

**代价**：`MetricsGrid.tsx` 从 ~360 行降到 286 行，多了 6 条 import 指向 utils；
`MetricsGrid.test.tsx` 的 import 拆成「组件从 ./MetricsGrid、纯函数从 utils」。

---

## ADR-ARCH-020 年热力图窗口判据外移，并记录 CSS 剩余的收敛结论

**背景（两件事）**

1. `resolveHeatmapWindow` / `heatmapCoverageNote` / `HeatmapWindow` / `HeatmapSnapshotCutoff`
   住在 `YearHeatmap.tsx`（图表组件），由同一特性下的 `HeatmapSection` 跨组件 import——
   组件彼此依赖只为拿一条派生逻辑（画哪一年、哪一天算「今天」、覆盖率怎么说）。
2. 想继续切 `index.css` 时，先做了一次「无层级区域内、按族统计」的盘点，结论改变了后续计划。

**决定 1**：纯窗口判据迁到 `src/utils/heatmapWindow.ts`（129 行），`YearHeatmap.tsx` 到 141 行。
`DAY_KEY`（日期键形状）两边都要用，导出共享而不复制；`YearHeatmapProps`、
`WEEKDAY_KEYS`、`EN_MONTHS`、`formatTokenValue` 属于渲染，留在组件。

**决定 2（记录，不改代码）**：`index.css` 的逐块外迁到这里基本收敛。

- 文件被 `@layer base` / `@layer components` 切成若干段，**层内规则移动会改变层内顺序**
  （组件侧文件加载更晚 ⇒ 移到层尾）。只有「无层级区域」和「层尾整段」可以机械迁移，
  其余要先设计层顺序，那是另一个量级的改动。
- 无层级区域里，按族统计使用者：`.comparison-*`（TrendPanel）、`.tool-*`（ToolStrip）、
  `.models-*`（ModelsDevImportDialog）是单使用者，但**规则少、守卫密**（这些族在契约测试里
  有位置性断言）；`.cloud-*`(3)、`.entity-*`(3)、`.detail-*`(8)、`.modal-*`(10)、
  `.quota-*`(7) 是多使用者，属于**真正的共享样式**，留在全局样式表是正确的，按类拆开会让
  同一份外观散到多个组件里。

因此本项从「继续按行数切分」改为「只在出现新的单使用者特性块、或决定引入层顺序时继续」，
避免为了减少行数而做没有架构收益的搬迁。

**顺带记录一次自查**：本批第一次切分把 `YearHeatmapProps`、`WEEKDAY_KEYS`、`EN_MONTHS`、
`DAY_KEY`、`formatTokenValue` 一起搬走，编译立刻报错——和 ADR-ARCH-018 是同一个错误。
两次说明这条规则值得写成习惯：**先按调用方划边界，再动行号**。

---

## ADR-ARCH-021 近似重复扫描：先判定「为什么有两份」，再决定合不合

**背景**：精确函数体比对只能抓逐字相同的副本。这次改用「6-token 滑窗 + Jaccard ≥ 0.72」扫近似重复，
前端 1,045 个函数里 3 对，Rust 4,288 个函数里 88 对。逐对判定后得到三类，结论完全不同：

**类 A：应当合并（本批已做）**

| 位置 | 情况 | 处理 |
|---|---|---|
| `quotaReset.ts::parseResetAt` ↔ `contracts/quota.ts::parseQuotaTimestamp` ↔ `quotaPace.ts::parseTimestamp` | 三份严格 RFC 3339 解析，**校验强度不同** | 新增 `src/utils/rfc3339.ts` 的 `parseRfc3339`，三处改为共用 |
| `BehaviorAnalysisView.tsx::formatBehaviorSessionCost` ↔ `BehaviorProjectPanel.tsx::formatCost` | 同一套「≈$0.00 / <$0.01 / 近似值」写法，只有「不可得」文案不同 | 新增 `utils/format.ts::formatApproxCost(cost, unavailable)`，文案仍由调用方给 |

第三份解析（`quotaPace`）此前把 `2026-02-30` 交给 `Date.parse`，V8 会顺延成 3 月 2 日并返回时间戳，
于是「不存在的时刻」也能算出一段消耗速度。共用严格实现后这类输入返回 `null`（不显示速度）。
这是行为变化，方向是修正：契约层的校验强度应当一致。

**类 B：看起来该合、其实不能合（一次被门禁拦下的合并）**

上一批把 `isCloudComparisonBaselineUnverified` 从组件迁到 `utils/trendPresentation.ts` 时，我顺手让
`reportExport.ts` 删掉本地副本、改 import 权威实现——`test:frontend` 立刻红：
`forecast.exclusion.test.ts` 的导入图检查发现 `reportExport → trendPresentation → forecast`。
那份「重复」是**契约边界**：HTML 简报 / 导出路径不得进入预测与额度速度，副本是当年为了避开这条
依赖而写的。正确做法不是删副本，而是把判据放进一个不依赖 forecast 的模块——
新增 `src/utils/comparisonBaseline.ts`（只依赖类型），两边共用同一实现，导出路径仍然够不到预测。

**类 C：不该动**

Rust 那 88 对里绝大多数是 `commands/mod.rs` ↔ `commands/stats_perf_oracle.rs` 的同名函数，
以及 `quota/balance/{mod,experimental}.rs` 测试模块里的 `record` / `write_gateway` / `serve_once`。
前者是**性能对拍的独立实现**（用第二份实现验证第一份的结果与耗时），后者是**测试夹具**。
把它们「去重」会消灭验证本身，属于把一致性误当重复。

**结论（流程）**：近似重复比对是发现手段，判定要回答三个问题——两份的语义是否相同、为什么当初
有两份、合并会不会破坏导入图或验证独立性。只有第一问为「相同」且第二问的约束已消失时，才合并。

---

## ADR-ARCH-022 预算读数文案归 utils（同一句预算话在三个页面）

**背景**：`budgetScopeName` / `budgetRuleTitle` / `budgetReading` / `phoneSyncHint` 四条纯函数
住在 `src/components/settings/BudgetSection.tsx`（设置页的预算编辑表单），却被概览页的预算卡
与周期总结跨组件 import。同一个预算要在三个页面里说同一句话，而「同一句话」的实现落在一个
表单组件里。

**决定**：迁到 `src/utils/budgetDisplay.ts`（62 行），`BudgetSection.tsx` 385 → 335 行。
表单专用的一对（`LEVEL_LABELS` 级别标签、`parseLimit` 用户输入校验）留在组件——它们只服务
编辑表单，属于交互而不是读数语义。

**这是第三次踩同一个边界**（前两次见 ADR-ARCH-018/020）：第一次切分把 `parseLimit` 与
`LEVEL_LABELS` 一起带走了，编译立刻报组件里无人定义。三次都说明同一条规则值得写成检查项：
**按调用方划边界**——先问「谁在用这个函数」，再决定它归谁；行号只是搬运工具。

**代价**：三个消费者（`dashboard/BudgetOverviewCard.tsx`、`report/PeriodReportView.tsx`、
`settings/BudgetSection.test.tsx`）改 import 路径。

---

## ADR-ARCH-023 弹层定位只有一个实现：对齐方式是参数，不是第二份算法

**背景**：两处各写了一份「把弹层放在锚点旁」的算法：

- `components/anchoredPopover.ts::measureAnchoredPopover`（顶栏与范围选择器的弹层）；
- `components/CostHelpButton.tsx::placeCostHelp`（费用帮助气泡）。

两份都做同一件事：水平夹在视口内、优先放下方、下方放不下且上方够时翻到上方、四舍五入。
唯一差别是**水平对齐**——一个是右缘对齐（`anchor.right - width`），一个是左缘对齐再左移 12px
（`anchor.left - 12`，让箭头落在按钮中间），以及边距常量各自定义。这类「算法相同、参数不同」
的重复最危险：有人只修其中一处的边界条件，两种弹层就会在窄窗口下表现不一致。

**决定**：`anchoredPopover.ts` 新增纯函数 `placeAnchoredPopover(placement)`，
对齐方式由 `align: { kind: 'start'; offset } | { kind: 'end' }` 表达；两处调用都改成它：

- `measureAnchoredPopover` → `align: { kind: 'end' }`，另外保留自己的 `maxHeight`；
- `placeCostHelp` → `align: { kind: 'start', offset: -12 }`，签名不变（现有测试的像素断言原样通过）。

**验证**：`MetricsGrid.test.tsx` 里那三条既有像素断言（88/66、872/66、88/662）在合并后原样通过，
说明左缘对齐路径**逐像素未变**；新增 `anchoredPopover.test.ts` 六条判据覆盖两条对齐方式、
右缘夹取、上方翻转、上下都放不下时的下沿夹取、贴左缘不出现负坐标。

**判断依据（Deletion Test）**：删掉这个共用函数，两个调用方各自要重写「夹取 + 翻转」十来行，
且没有地方能同时约束它们；留下它，替代的是两条路径共享的一套规则。

**代价**：`CostHelpButton.tsx` 多一条 import；`placeCostHelp` 从 18 行缩到 12 行的转发。
转发仍保留是因为它是该组件的公开导出（测试与 `InfoTip` 都在用），且它的名字表达了「帮助
气泡的定位约定」，而这个约定现在只剩对齐参数一件事。

---

## ADR-ARCH-024 把「依赖外部进程的测试」拆成可断言的片段

**背景**：`scripts/increment-version.test.mjs` 有 14 条判据，测的是发布升版脚本
（`npm run release:bump` → `scripts/increment-version.mjs`），却从未接进任何门禁。上一轮盘点
发现它在本机（Windows）就是红的：那条用例在临时目录 `spawnSync('npm.cmd', ['run', 'release:bump'])`，
10 秒超时后 `status` 为 `null`。也就是说，一条**依赖 npm 启动速度**的用例既让门禁无法接入，
又因为没接门禁而没人发现它坏了——两层沉默叠在一起。

**决定**：把那条用例拆成两件可独立断言的事。

1. 仓库入口是否转发显式标记：直接读仓库 `package.json`，断言 `scripts['release:bump']` 含
   `--explicit-release`。这是**源码事实**，不该靠跑一次 npm 来证明。
2. 脚本自身是否自检：用 fixture 里已有的 `run()`（直接 `spawn node`）跑
   `--explicit-release --version 2.0.0`，断言输出 `Version check passed: 2.0.0` 且文件落盘。

随后新增 `test:version-bump`，同时接入 `run-checks.mjs`（紧跟 `version:check`）与 CI 主路径。
14 条判据现在秒级通过。

**为什么不是简单加长超时**：超时长短取决于机器，加长只是把「必然失败的慢机器」换成「偶尔
失败的随机机器」。判据应当只依赖被测代码，不依赖工具链的启动速度。

**推广**：`scripts/*.test.mjs` 里凡是 `spawnSync('npm', …)` 的用例，都应当先问「我到底要断言
npm 做了什么」——转发的参数可以读源码断言，真正的行为应当直接调用被测脚本。

---

## ADR-ARCH-025 报告文档头收进一处：CSP 不是可以有两份的东西

**背景**：两份导出各内联了一份几乎相同的 `<!DOCTYPE html>` … `<body data-layout>`：
周期总结（`periodReportExport.ts`）与消耗分析简报（`reportExport.ts`）。相同的是 charset、
viewport、`Content-Security-Policy: default-src 'none'`、`color-scheme`、以及 `<style>` 里
`:root` 变量行的位置；不同的是标题、主题变量与周期报告额外的打印/分页样式。

**为什么不能留两份**：CSP 是安全边界。收紧或放宽时只改一处，另一份导出就会带着旧策略被用户
下载、转发、长期离线保存。共享版式（`DIGEST_STYLES`）早就在 `reportTheme.ts` 里统一了，
唯独最该统一、也最容易被忘的这段头还是两份。

**决定**：新增 `src/utils/reportHtml.ts::reportDocumentOpen({ title, rootVariables, extraStyles?, layout })`
产出从 doctype 到 `<body data-layout>` 的开头部分；两侧只传各自的差异。

**逐字保持输出**：这不是「换个写法」，生成结果必须一模一样。`extraStyles` 为空时不产生多余
换行（周期报告那段是 `${DIGEST_STYLES}
${REPORT_EXTRA_STYLES}`，简报是 `${DIGEST_STYLES}`）。
`reportHtml.test.ts` 三条判据钉住逐字输出（含 CSP 全文、`data-layout`、无附加样式时不多空行）；
`reportExport.test.ts`（59 条）与 `periodReport.test.ts` 里既有的 HTML 断言全部原样通过。

**防回归**：`tests/frontend-contracts.test.mjs` 新增一条源码守卫——两份导出一律
`import { reportDocumentOpen }` 并调用它，且不得再出现 `Content-Security-Policy` 或
`<!DOCTYPE html>` 字面量。这样「再加一个导出」时也不会偷偷长出第三个头。

---

## ADR-ARCH-026 公历日算术只有一个实现（周起点是产品规则）

**背景**：近似重复扫描（6-token 滑窗）在 `utils/forecast.ts` 与 `utils/insightRules.ts`
之间抓到 73% 相似的 `addCivilDays`。顺着看下去是整整一组重复：

| 名字（两处各自的叫法） | 实际是同一件事 |
|---|---|
| `civilDate` / `civilDayFromValue` | 公历日毫秒值 → `YYYY-MM-DD` 键 |
| `addCivilDays` | 加减天数 |
| `civilDaysBetween` | 两个公历日相差的天数 |
| `monthBounds` | 所在公历月的起止 |
| `weekBounds` / `dayWindowOf` 的 week 分支 | 所在自然周，**周一开始**（DESIGN §3） |
| `DAY_MS` | 一天的毫秒数（两份常量） |

其中「自然周从周一开始」是**产品规则**，两处实现相同纯属巧合。任何一处改了边界，预测与
用量分析就会对不上同一周——而这两种视图经常并列显示在同一个看板上。

**决定**：新增 `src/utils/civilDate.ts`，把上述六个导出收成一份；`forecast.ts` 与
`insightRules.ts` 改为引入。`insightRules.dayWindowOf` 的 week/month 分支现在直接调用
`weekBounds` / `monthBounds`，不再是第二份公式。

**三处「日期」概念在文档里分清**（此前只在代码里隐含）：

| 概念 | 归属 | 含义 |
|---|---|---|
| 公历日 | `utils/civilDate.ts` | 与时区无关的日历日，`2026-09-24` 就是那一天 |
| 主机本地日历日 | `utils/localDate.ts` | 按运行机器的时区取「今天」 |
| 选定时区的今天 | `useBehaviorAnalysis.selectedZoneDay` | 按用户选的统计时区取 |

**测试**：`civilDate.test.ts` 五条判据覆盖闰年、大小月、周起点、夏令时切换、跨年加减与非法
日期（`addCivilDays` 此前**没有任何直接测试**）；原 `forecast.test.ts` 里那三条日期用例迁到
新文件，`forecast.test.ts` 只剩一条跨模块断言需要的 `civilDaysBetween` 引入。

**代价**：`forecast.ts` 少了约 45 行、`insightRules.ts` 少了约 40 行；两个模块各多一条 import。

---

## ADR-ARCH-027 对话框焦点管理：只共享能共享的那一半

**背景**：近似重复扫描在第 25 批之后只剩两对，其一是两个额度对话框
（`ClaudeSetupPreviewDialog` ↔ `ExperimentalPlanRiskDialog`，64% 相似）。顺着看下去，
全仓有 **六个**组件各写一遍模态框的键盘交互：`ConfirmDialog`、`EntityDashboardModal`、
`ModelsDevImportDialog`、两个额度对话框、`FirstRunGuide`。

**先评估了「抽一个 useModalDialog」**：把六处并排看过后否掉了。它们的差异是**承载信息的**，
不是可以抹平的历史包袱：

| 组件 | 首焦点 | Escape 条件 | 可聚焦范围 | 关闭后落点 |
|---|---|---|---|---|
| ConfirmDialog | 取消按钮 | 总是 | 完整可聚焦集合 | 原锚点 |
| EntityDashboardModal | 关闭按钮（同步） | 总是 | 完整可聚焦集合 | 锚点已卸载时落到 `#main-content` |
| ModelsDevImportDialog | 关闭按钮或对话框（禁用时） | 保存中不响应 | 完整可聚焦集合 | 原锚点 |
| QuotaSection（Claude 接入） | 取消按钮 | 总是 | 按钮 + 预览 `pre` | 原锚点 |
| QuotaExperimentalPlansCard | 取消按钮 | 总是 | 只有按钮 | 原锚点 |
| FirstRunGuide | 当前步骤的主按钮 | 总是 | 按钮 + 下拉 | 原锚点 |

一个能吃下这六行的 hook 需要六个开关，等于把同一段代码换个地方写，还多一层间接
（这正是 Ousterhout 说的「浅模块」）。而**环绕算法本身就是共享的**：
`focusWrapTarget` 是纯函数，各处只是应用它的结果。

**决定**：只抽出真正相同的那一件——「对话框里哪些元素算可聚焦」：

```ts
focusablesWithin(root: Element, selector = FOCUSABLE_SELECTOR): HTMLElement[]
```

`FOCUSABLE_SELECTOR` 早已存在于 `components/anchoredPopover.ts`，但三个对话框把同一串选择器
**字面量**又抄了一遍（内容相同、顺序不同），另加 `hidden` 过滤。现在三处改为调用该函数；
另外三处（只取按钮、按钮 + `pre`、按钮 + `select`）保留自定义选择器——它们是有意收窄。

**代价**：无行为变化（选择器集合逐个比对过，`querySelectorAll` 与顺序无关）；新增两条判据
覆盖默认集合与自定义集合。

**记录这件事的价值**：下次有人看到六个对话框又开始想「抽个通用模态框」时，这张表就是答案。

---

## ADR-ARCH-028 概览栅栏的旧 CSS 早已失效，而守卫还在守它

**背景**：做「未使用 CSS 类」盘点时发现 `index.css` 里还留着整套旧概览栅栏的样式：
`.dashboard-grid`、`.dashboard-grid-with-devices`、`.chart-panel`（含 `.modal-content .chart-panel`）、
`.chart-access-list`（10 条规则）、`.model-ranking-panel`（5 条）。这些类名在 `src/**/*.tsx` 里
**一次都没有出现**——概览早已改成卡片布局（`.dashboard-layout*`，样式在 `styles/dashboardLayout.css`），
模型排行也并入了用量拆分。

更要紧的是：**有 4 条契约测试在断言这些已失效的样式**。

| 守卫 | 它「保证」的事 | 实情 |
|---|---|---|
| `dashboard visual hierarchy keeps contributor panels aligned` | `.dashboard-grid > .chart-panel` 有 min-height | 该类不存在于 DOM |
| `phone model ranking exposes every drilldown item…` | `.chart-access-list` / `.model-ranking-panel` 的窄屏布局 | 组件已被用量拆分取代 |
| `desktop model ranking keeps long IDs distinguishable…` | `.chart-access-list button span` 两行截断 | 同上 |
| `design-tokens.test.mjs::模型排行快捷入口…` | `.chart-access-list` 网格与 44px | 同上 |

还有一处更隐蔽：`populated dashboard groups insight panels…` 里用
`source.indexOf('className={\`dashboard-grid')` 定位栅栏起点。该类不存在，`indexOf` 返回 `-1`，
于是后面所有「A 在 B 之前」的断言因为 `-1` 最小而**恒真**——守卫变成断言空字符串。

**决定**

- 删除 23 段死规则（`index.css` 10,065 → 9,947 行），并从两处 `.chart-panel, .trend-panel`
  选择器组、44px 触控下限列表里摘掉失效的 `.chart-panel` / `.chart-access-list button`（其余成员仍生效）。
- 删除两条只断死代码的用例；`phone model ranking` 改名并只保留仍生效的 `.model-cost-*` 判据。
- `dashboard visual hierarchy` 改为断**现在生效**的 `dashboardLayout.css`（`.dashboard-layout-grid`
  的六列栅栏、`.dashboard-layout-card` 的 `span 6` 与 `min-width: 0`），并加一条
  `assert.doesNotMatch(css, /\.dashboard-grid|\.chart-panel/)` 防它们回来。
- 任务池记录「`populated dashboard groups insight panels…` 的 -1 定位问题」——它属于测试写法，
  不在本批范围，但同类写法（用不存在的字面量定位）会静默变成恒真断言。

**验证**：`test:frontend` 335（少了一条重复用例）、`vitest` 2241、`vite build`、包体预算不变；
Playwright `dashboard-layout` + `usage` 8 条、`english` 23 条通过——这些类在 DOM 里不存在，
删除对渲染没有影响，e2e 的结果也印证了这一点。

**方法论**：CSS 守卫要盯「现在生效的那份样式表 + 真实类名」。断言一个已不存在的类，比没有断言
更糟——它会让人以为这块有守卫。

**同一批的连带修复**：新增测试助手 `anchorIndex()`，把「用 `indexOf` 取下标再比较先后」的写法
统一成「先断言锚点存在」。仓库里这类写法还有若干处（导出 HTML 的工具/模型排序、定时区面板的
先后），逐一看过并改掉没有存在性检查的那几处——`-1` 是「最小的下标」，`a < b` 遇到它时
会静默恒真，这正是上面那条守卫失效的原因。

---

## ADR-ARCH-029 组件侧样式表里的死类：先排除「动态拼接」再删

**背景**：`index.css` 的死规则清完（ADR-ARCH-028）后，把同样的盘点做到组件侧样式表，
报告 14 个文件里共 50 余个「未见引用」的类。逐个核对后大部分是**动态拼接**的假阳性：

| 类名 | 实际来源 |
|---|---|
| `is-l1`…`is-l4`、`is-rule`、`is-failover`、`is-affinity` | `` `is-${level}` `` |
| `kind-cacheRead`、`kind-input`… | `` `kind-${kind}` `` |
| `is-scorecard`…`is-signal` | `` `is-${key}` `` |
| `is-systemBytes`…`is-attachmentsBytes` | `` `is-${metric}Bytes` `` |
| `is-not_reached`、`is-excluded`、`is-down` | `` `is-${verdict}` `` / `` `is-${status}` `` |
| `tl-empty-card`/`-inset`/`-banner` | `` `tl-empty-${variant}` `` |

删除前必须对每个候选做「这个组件里有没有 `` `${…}` `` 拼出它」的核对，否则删掉的是活样式。

**实际删除 11 条真死规则**：`usage-faint` / `usage-card` / `usage-empty` / `usage-more`、
`mw-empty`、`behavior-empty`、`.rs-agent .rs-node-label` / `.rs-node-dot`、
`budget-overview-error`（同组的 `budget-overview-empty` 仍在用，只摘掉 error 这一半）、
`.tl-spin` 及其 `@keyframes tl-spin`。

**顺带记一条教训**：我先是写了一个「未被任何 animation 引用的 keyframes」扫描，
它报出 28 个「未使用」的关键帧——其中 `tl-enter-fade`、`tl-pop-in` 明明被大量引用。
原因是那个脚本的正则经 shell 转义后失效了。**结论：扫描脚本报出「未使用」时，先手工
`grep` 抽查两三条**，再决定是否采信批量结果。

---

## ADR-ARCH-030 quota 侧两处「同一策略两份实现」

**背景**：把近似重复扫描限定在 `src-tauri/src/quota/` 上跑，22 对高相似里有两对是**生产代码**：

1. `balance/mod.rs::register_rate_limit` ↔ `custom.rs::register_rate_limit`（73%）：两份相同的
   限流退避计算，连带两份 `DEFAULT_RATE_LIMIT_BACKOFF_SECONDS` / `MAX_EXPONENTIAL_BACKOFF_SECONDS`
   常量。两份只差「服务商 id 从哪来」（一个直接传 `&str`，一个从 `CustomQuotaEndpointConfig` 取）。
2. `balance/vendors.rs::non_negative_amount` ↔ `balance/plan_vendors.rs::amount`（96%）：
   两份相同的「JSON 数字或数字字符串 → 非负有限金额」。

这两处都属于**策略**而不是各自模块的细节：退避上限、金额合法性判断一旦只改一边，余额 Provider
与自定义端点就会对同一个上游表现出不同的重试节奏或不同的金额接受范围。

**决定**

- `quota/mod.rs` 新增 `rate_limit_backoff_seconds(consecutive: u8, retry_after, now)` 与两个常量；
  `balance/mod.rs`、`custom.rs` 改为调用它，各自的持久化/文件命名保持不变。
- `balance/mod.rs` 新增 `pub(super) fn non_negative_amount(&Value) -> Option<f64>`；
  `vendors.rs` 与 `plan_vendors.rs` 改为共用（后者原来的私有名 `amount` 直接改调共用函数）。

**踩到的两个小坑（记录以便下次更快）**

- 退避函数的 `consecutive` 在两处调用点其实是 `u8`（来自 `RateLimitState.consecutive_limits`），
  第一版签名写成 `u32` 编译不过；保留 `u8` 并在内部 `u32::from`，与原实现一致。
- 用脚本插入 `use super::non_negative_amount;` 时，落点是文件里第一个 `use super::`——
  那是**测试模块里的 `use super::*;`**。已改到文件顶层 use 块之后。
  继续用脚本改 Rust 时，落点断言要写成「顶层 use 块的最后一行」，而不是「第一个 use」。

**验证**：`cargo check` 干净、`cargo clippy -D warnings` 通过、`cargo fmt --check` 通过、
`cargo test` 全绿（lib 1718 + 集成 5 + 234）。

**顺带记录**：`quota/balance/{mod,experimental}.rs` 的测试模块里 `record` / `write_gateway` /
`serve_once` / `temporary_dir` 四组夹具逐字相同。它们属于测试支撑，合并需要一个
`#[cfg(test)] mod test_support`；价值不高、且会牵动两个大文件的测试结构，暂不做。

---

## ADR-ARCH-031 Claude 额度信封的五处骨架字段收进一个构造器

**背景**：`quota/mod.rs` 里有五个「Claude 消费者额度」信封构造器（`claude_unsupported`、
`claude_authorization_required`、`claude_fallback_cli_error`、`claude_native_error_code`、
`claude_error`）。每个都把 `schema_version`、`provider_id`、`display_name`、`scope`、`windows`
这五个固定字段各抄一遍，只有模式、能力、状态、原因码与动作不同。

**为什么值得合**：这五个字段是**契约形状**（`quota-provider-v1`）。将来新增一个字段（例如抓取
时间或 last-good 标记）必须记得改五处，漏一处就会让某一个失败分支的响应形状与契约不符——
而失败分支恰恰是最少被真实跑到的路径。

**决定**：新增 `claude_envelope(mode, capability, status, reason_code, action)`，五个构造器各变成
一次调用（3–8 行）。

**踩坑**：`claude_unsupported` 原本带 `#[cfg(test)]`，我的脚本把新构造器插在它前面，
`#[cfg(test)]` 就把**构造器**吞成了测试专用函数，编译报「找不到 claude_envelope」。
已把构造器移到该属性之前。教训与 ADR-ARCH-030 同源：**用脚本改 Rust 时，落点必须核对上下文
属性**（`#[cfg(test)]`、`#[cfg(target_os)]` 会改变插入项的可见性）。

**顺带记录一处不稳定的测试**：`gateway::server::tests::real_http_ingress_timeout_and_admission_are_bounded`
在全量并行跑时偶发失败（超时/准入类真实 HTTP 测试），单独跑与重跑均通过。它不是本批改动引入的，
已记入任务池「已知不稳定用例」，避免以后被误判成回归。

---

## ADR-ARCH-032 两条余额测试的夹具收成一份

**背景**：`quota/balance/mod.rs` 与 `quota/balance/experimental.rs` 的测试模块各自写了一份
`temporary_dir`、`record`、`write_gateway`、`serve_once`：前三个逐字相同，最后一个只差临时目录
前缀（`tokenledger-balance-` / `tokenledger-plan-`）。

**为什么值得合**：这四个夹具描述的是「一份合法的 `ProviderRecord`、一份网关供应商表、一次单次
HTTP 应答长什么样」。两处各写一份，意味着两条测试可能在**不同形状**的夹具上通过——而它们本该
测同一件事（余额读取路径）。夹具一旦在一边被放宽（例如 `wire` 字段改成默认值），另一边仍会
用严格形状，测试覆盖就会悄悄分叉。

**决定**：新增 `src-tauri/src/quota/balance/test_support.rs`（`#[cfg(test)] mod test_support;`），
四个夹具改为 `pub(super)` 并带 `scope` 参数（`temporary_dir(scope, name)`）；
两个测试模块改为 `use ... test_support::{...}`，并删掉各自的重复定义与随之失效的 import。
`gateway_dir` 提升为 `pub(super)`，供夹具写网关文件。

**验证**：`cargo check --tests` 无警告、`cargo fmt --check` 通过、`cargo clippy -D warnings` 通过、
`cargo test` 全绿（1718 + 5 + 234）。净减约 90 行。

**踩坑**：删夹具时连带删掉了 `use std::fs;` / `io` / `net` / `thread` / `time` 这些**测试模块里
别处仍在用**的导入，编译报错后才补回；补回后又出现「unused import」，说明两个测试模块对这些
标准库项的依赖并不一致。教训：删代码块前先看该文件的 import 是否只服务这个块——一次 grep
就能回答，比来回编译快。

---

## ADR-ARCH-033 测试里的「先 indexOf 再 slice」定位改成硬锚点，并立成门禁

**背景**：契约测试里有 40 处 `text.slice(text.indexOf(a), text.indexOf(b))`、16 处同类写法在
`reportExport.test.ts`、4 处在 `TrendPanel.forecast.test.tsx`。这个写法的失效模式是**静默通过**：

- `indexOf` 找不到返回 -1；
- `slice(-1)` 是「最后 1 个字符」，`slice(from, -1)` 是「切到倒数第二个字符」；
- 于是锚点一改名，切片就悄悄变成空串或**整份文件**，后面的 `includes` / `toContain` 断言照样能过。

实测已经中过一次：一条 Android 分享海报的断言，终点锚点缩进写少 4 个空格，实际比对的是整份
`SharePosterUi.kt`——`assert.match` 永远成立。这不是「可能的隐患」，是**正在发生的假通过**。

**决定**：

1. `tests/frontend-contracts.test.mjs` 新增 `between(text, start, end)` 与 `tailFrom(text, start)`，
   两端都过 `anchorIndex`（缺失即失败），40 处全部迁移；
2. `src/utils/reportExport.test.ts` 新增同类 `section(html, start, end?)`，16 处迁移；
3. `src/components/TrendPanel.forecast.test.tsx` 新增 `between` / `after`（针对 tooltip 运行时字符串），
   4 处迁移；
4. 把「测试文件里不得出现 `x.slice(x.indexOf(`」写进 `scripts/check-architecture.mjs` 作为第 6 条判据
   （`unanchored-slice`，按 `文件:行` 报出），并补两条判据测试（夹具命中 2 行 + 真实仓库 0 处）。

**为什么不只靠人看**：这类写法每抄一次就复活一次，而它的坏处不在编译期、不在运行时，只在
「某天有人改了锚点之后，测试还是绿」。只有机器判据能挡住。

**为什么不检查源码里的同类写法**：业务代码里 `slice` 的起点通常来自已校验的偏移量，规则会大面积
误报；本轮只覆盖测试定位（唯一目的就是「取一段文本再断言」）。

---

## ADR-ARCH-034 三把跨进程状态锁归一个实现

**背景**：仓库里有三段几乎相同的加锁流程（约 60 行/段），都以 SQLite `BEGIN EXCLUSIVE` 当互斥体：

| 调用点 | 锁文件 | 表名 | 超时 |
|---|---|---|---|
| `settings::with_settings_cross_process_lock` | `app_settings.lock.sqlite3` | `settings_lock` | 2 s |
| `quota_sync::with_remote_clear_pending_cross_process_lock` | `quota_remote_clear_pending_v1.lock.sqlite3` | `pending_lock` | 2 s |
| `quota_sync::with_local_state_cross_process_lock` | `quota_local_state.lock.sqlite3` | `local_state_lock` | 2 s |

**为什么必须归一处**：这段流程的价值全在细节里——拒绝符号链接、拒绝 `nlink() != 1` 的硬链接、
在 Unix 上强制 `0o600`、失败即 `ROLLBACK`。少一条检查不会报错，只会在某个平台上偶尔丢一次写入；
三份拷贝意味着每次加固都要改三遍，迟早漏一处。

**决定**：新增 `src-tauri/src/cross_process_lock.rs`：

```rust
pub(crate) struct CrossProcessLockSpec<'a> {
    pub file_name: &'a str,
    pub table: &'a str,
    pub timeout_millis: u64,
    pub acquire_error: &'a str,
    pub release_error: &'a str,
}
pub(crate) fn with_cross_process_lock<T>(app, spec, action: impl FnOnce() -> Result<T, String>) -> Result<T, String>
```

三处调用各保留自己的文件名、表名、超时与**错误文案**（文案已是对外契约，逐字不变）；
第三处的动作不可失败，用 `|| Ok(action())` 表达，语义仍是恒 `COMMIT`。
净减约 130 行，`settings.rs` 缩减 70 → 约 20 行。

**顺带发现（记入任务池）**：`settings.rs` 被 `tests/quota_parser.rs` 以 `#[path]` 单独编译进另一个
测试 crate，所以新模块必须在那份清单里也声明一次；否则主 crate 绿、测试 crate 红。这是本仓库
「按路径复用生产文件」的固定成本，改动被复用的文件时必须想到这里。

**另一处工具链遗留**：本轮的 clippy 门禁只查 lib target（`cargo clippy -- -D warnings`）。
一旦加上 `--all-targets`，测试代码里有 15 处既有告警（`useless_vec`-类、`unused_io_amount` 等）
会让门禁直接红，所以测试目标的 lint 目前没有门禁。已记入任务池，留作独立批次。

---

## ADR-ARCH-035 三套告警共用一个限流窗口，但各自的条数上限与保留期留在原地

**背景**：预算告警（`budget.rs`）、用量异常告警（`usage_anomaly.rs`）、额度告警
（`quota/alerts.rs`）各自维护 `sent` 时间戳列表做全局限流，并各写一份
`const GLOBAL_WINDOW_SECONDS: i64 = 60 * 60;` 与两行 `retain`：

```rust
state.sent.retain(|sent| (0..GLOBAL_WINDOW_SECONDS).contains(&(now - *sent).num_seconds()));
state.fired.retain(|entry| now - entry.fired_at < Duration::days(FIRED_RETENTION_DAYS));
```

**判断「哪些该合、哪些不该合」**：三者的**策略**不同，且差异是有意的——

| 告警 | 每小时条数上限 | `fired` 保留期 |
|---|---|---|
| 预算 | 4 | 40 天（跨月不重复提醒） |
| 用量异常 | 3 | 8 天 |
| 额度 | 4 | 按窗口与重置时间 |

但「窗口是一小时」这个**口径**只有一个答案。三份拷贝的风险不是行数冗余，而是：有人在其中一处
把窗口改成 2 小时，用户就会收到两套节奏不一致的提醒，而三份代码都不报错。

**决定**：新增 `src-tauri/src/alert_throttle.rs`：

- `ALERT_WINDOW_SECONDS = 3600`（唯一权威口径）；
- `retain_sent_in_window(&mut Vec<DateTime<Utc>>, now)`；
- `retain_recent_fired(&mut Vec<T>, fired_at_fn, now, retention_days)`——保留期由调用方给出，
  把「各处策略不同」显式化。

条数上限与保留期**保持在各模块**：它们是按告警类型定的策略，合到一处反而会让读者以为可以统一调。
补三条判据测试：窗口左闭右开（差 3599 秒在、差整 3600 秒出局）、未来时间戳也要丢弃（时钟回拨后
否则会永久占满限流额度）、`fired` 按保留期过期。

**同类踩坑第二次**：`tests/quota_parser.rs` 用 `#[path]` 单独编译 `quota/mod.rs`，所以 `quota/alerts.rs`
新引入的 `crate::alert_throttle` 在那份清单里也要登记一次（上一次是 `cross_process_lock`，ADR-ARCH-034）。
规则补一句：**改动任何被 `#[path]` 复用的文件时，先看 `src-tauri/tests/*.rs` 有没有引用它。**

---

## ADR-ARCH-036 扫描器测试的临时目录夹具收成一份（并统一到加固版）

**背景**：`src-tauri/src/scanner/**` 的十个测试模块各写一份 `fn temp_root()`：

| 写法 | 份数 | 唯一性依据 |
|---|---|---|
| 只用纳秒时间戳 | 8 | `temp_dir()/tokenledger_<工具>_test_<nanos>` |
| 纳秒 + 进程 id + 进程内原子序号 | 2（Kimi、Pi） | 同上 + `_<pid>_<seq>` |
| Claude 变体 | （含在上面） | 额外 `create_dir_all(root/proj)` |

**为什么值得合**：第三种写法不是风格差异，是**教训的落点**——Kimi 与 Pi 因为并行跑时撞了同名
目录互相覆盖文件，才加了 pid 与序号。这条教训只落在两个模块里，其它八个模块下次并行跑仍会
偶发同名，表现为「与本次改动无关的断言失败」，最容易被误判成 flaky。

**决定**：新增 `src-tauri/src/scanner/test_support.rs`（`#[cfg(test)]`），
`temp_root(label: &str) -> PathBuf` 采用加固版（纳秒 + pid + 进程内序号），只有 26 行。
十个模块的 90 处调用改成 `temp_root("<工具名>")`，各模块删掉自己的拷贝。

**一处不能顺带统一**：Claude 的旧夹具顺带建了 `proj/` 子目录。共享助手只建根目录——夹具布局
属于测试自己的事，改成在用到它的两个用例里显式 `fs::create_dir_all(root.join("proj"))`。
第一次全量跑就有 2 条 Claude 去重用例因此失败（`File::create` 找不到目录），改为显式建目录后全绿。

**教训**：合夹具时不能只看「函数体像不像」，要看**它顺带做了什么**。`temp_root` 这个名字掩盖了
「它还建子目录」这一副作用；名字越通用，越要逐行读旧实现。

**顺带**：`cargo fix --tests` 清掉了迁移后失效的 16 处 `SystemTime`/`UNIX_EPOCH` 导入。

---

## ADR-ARCH-036b 三套告警状态文件的读写语义收成一份（`private_state`）

> 编号说明：本条与上一条同日落地，顺序上排在「扫描器夹具」之后，沿用同一个批次编号序列，
> 记为 036b 以免重排既有引用。

**背景**：预算、用量异常、额度三套告警各写一份 `load_state`/`save_state`，逐字相同：

```rust
read_private_app_data_file(dir, STATE_FILE, MAX_STATE_BYTES)
    .ok().flatten()
    .and_then(|bytes| serde_json::from_slice(&bytes).ok())
    .unwrap_or_default()
```

**为什么值得合**：这段语义是**一条策略**——「状态文件只用来别重复提醒，读不出来就当没提醒过，
绝不因此让告警流程失败」。三份实现的风险不是行数，而是有人把其中一处改成「读失败就报错」，
用户会在状态文件损坏后再也收不到任何告警，而另外两套行为照旧，排查时几乎看不出差异。

**决定**：新增 `src-tauri/src/private_state.rs`：

- `load_json<T: DeserializeOwned + Default>(dir, file, max_bytes) -> T`
- `save_json<T: Serialize>(dir, file, state, label)`，`label` 只进日志（`budget alert state` 等，
  日志文案逐字保持不变）

三处调用各缩成 1 行，净减约 40 行。补三条判据测试：缺失文件读成默认值、写读往返、**损坏与超限
都读成默认值**（超限不能截断后解析出半个状态）。

**刻意没做的事**：底层 `read_private_app_data_file`/`write_private_app_data_file` 仍住在
`quota/mod.rs`，尽管「私有文件 I/O」本不该是额度模块的职责——它们有 50+ 调用点、其中 6 处在
`commands/mod.rs`（当前被在途分支占用）。本轮只在 `private_state` 里复用它们；等 `commands/mod.rs`
拆分时再把这两个原语搬到中性位置，届时只需改 `private_state` 一个文件。

---

## ADR-ARCH-037 clippy 覆盖全部目标，并钉住工具链版本

**背景一（lint 覆盖面）**：门禁一直只跑 `cargo clippy -- -D warnings`，即只查 lib target。
测试代码因此从不被 lint 检查——加上 `--all-targets` 后立刻暴露 8 处既有告警（`useless_vec`、
`unused_io_amount`、`single_match`、`sort_by` 可换 `sort_by_key` 等）。也就是说测试代码的
lint 一直在腐烂，只是没人看。

**背景二（工具链漂移，更严重）**：仓库没有任何工具链声明。CI 用 `dtolnay/rust-toolchain@1.96.0`，
本机 `cargo` 用系统默认 **1.94.0**。两者对 `scanner/fuzz_tests.rs` 里一处
`rng.pick(&[&b"ÿ"[..], b"Ã", ...])` 的类型推断不同：1.94 报 `E0308/E0277`，1.96 通过。
于是 `npm run lint:rust:clippy` 在**本机红、CI 绿**——同一道门禁两种结论，而且失败原因与本机改动无关。

**决定**：

1. 新增 `rust-toolchain.toml`（`channel = "1.96.0"`，`components = ["rustfmt", "clippy"]`，
   `profile = "minimal"`）。rustup 读到即自动切版本，把 AGENTS.md 里「Rust 固定 1.96.0」从
   文档约定变成机器约束。验证：`cargo --version` 由 1.94.0 变为 1.96.0，`npm run lint:rust:clippy`
   随即通过。
2. 修掉 8 处既有告警（全部是测试代码里的写法问题，不改任何断言语义）：
   `&[x.clone()]` → `std::slice::from_ref(&x)`（2 处）、单分支 `match` → `if let`、
   `sort_by(|a,b| b.1.cmp(&a.1))` → `sort_by_key(Reverse)`、`stream.read(..)` 未处理返回值 → `let _read =`（4 处）。
3. 门禁全部切到 `--all-targets`：`package.json` 的 `lint:rust:clippy`、`run-release-checks.mjs`、
   `ci.yml` 两处、`release-rc.yml`、`unsigned-macos-dmg.yml`。

**为什么值得**：测试代码是「验证其它代码的代码」，它自身的死代码、误用与过时写法同样会腐烂，
而且腐烂后往往表现为「测试还在跑、但已经测不到东西」。覆盖面与工具链版本这两件事都属于
「机器能查的就不该靠人记」。

---

## ADR-ARCH-038 从 `quota/mod.rs` 切出「怎么找到 codex」：`codex_launch`

**背景**：`quota/mod.rs` 当时 7,515 行。它前半段（约 581–914 行）是一整块与额度语义无关的逻辑：
解析 `TOKENLEDGER_CODEX_BIN`、扫 `PATH`、npm 前缀、打包布局（6 个 `#[cfg]` 变体）、
判定 `node` 脚本、解析绝对 node、校验可信子路径、`canonical_executable`、可执行文件名回退表。
它只做路径探测与 `metadata` 判断，没有任何 I/O 副作用，也不认识 envelope。

**为什么切这一块**：它是「按调用方划边界」的最清晰一刀——块内**没有** `crate::`/`super::` 引用，
外部只被三处使用：`quota/mod.rs` 自身的 app-server 启动、`quota::detect`（列出可用工具）、
`quota::antigravity`（复用 `canonical_executable`）。行数不是理由，理由是**职责**：
额度模块此前把「找可执行文件」和「读额度」混在一个 7500 行文件里，改任何一侧都要在同一个文件里
翻页。

**决定**：新增 `src-tauri/src/quota/codex_launch.rs`（353 行，含模块级说明），搬走整段。
接口按真实调用方给：块内函数/结构体 `pub(super)`，`CodexLaunchPlan` 的字段也 `pub(super)`
（app-server 侧要读 `program`/`prefix_args`）；`quota/mod.rs` 保留两条显式导入——
生产用的四个名字，以及**只在「测试 + Unix」下编译**的四个名字（它们的调用点本身就是
`#[cfg(all(test, unix))]`，否则在 Windows 上会变成未使用导入）。

**踩坑记录**：

1. `findIndex((l) => ... lines[l + 1] ...)` —— `l` 是元素不是下标，`l + 1` 变成字符串拼接，
   谓词恒假。改为 `(l, i) => ... lines[i + 1]`。
2. 搬移后第一轮编译暴露 4 处隐含依赖：`File`、`std::io::Read`（`file.take(512)`）、
   `contains_bytes`（留在 `quota/mod.rs`），以及 `CodexLaunchPlan` 字段可见性。这说明**被搬块
   的「自包含」要用编译器确认，不能靠 grep**。

**结果**：`quota/mod.rs` 7,515 → 7,195 行；`cargo test` 1724 + 5 + 240 全绿，clippy
`--all-targets` 无告警。

**下一步**（同一方向，下一批）：`quota/mod.rs` 里紧邻的 app-server 协议与子进程管理族
（`AppServerFailure`、`AppServerReader`、`ChildGuard`、`terminate_process_tree`、
`query_codex_app_server*`、`APP_SERVER_*` 常量，约 500 行）同样只服务 Codex 本地额度，
可再切一个 `codex_app_server` 子模块。

---

## ADR-ARCH-039 再切出 `codex_app_server`：进程管理不再住在额度语义里

**背景**：ADR-ARCH-038 之后 `quota/mod.rs` 仍有 7,195 行，其中 598 行（`enum AppServerFailure`
到 `sanitize_stable_id`）是「怎么问 codex 要额度」：JSON-RPC 协议消息、有界读行、读线程与
`ChildGuard`、跨平台结束进程树、握手超时、错误分类、响应归一化。它与额度**语义**
（envelope、窗口含义、状态码）无关，只负责「把一次查询安全地做完」。

**决定**：新增 `src-tauri/src/quota/codex_app_server.rs`（637 行含模块说明），整段搬走。
`APP_SERVER_*` 常量暂留 `quota/mod.rs`（其中 `APP_SERVER_TIMEOUT` 仍被协调器使用），
新模块经 `use super::{...}` 取用；`quota::antigravity` 复用子进程守卫的三处改为
`super::codex_app_server::…`。

**踩坑（都是脚本与可见性，不是逻辑）**：

1. 块尾定位：`static QUOTA_COORDINATOR` 与 `fn quota_coordinator` 之间隔着静态项，按函数名找
   边界会把静态项一起搬走——改为按 `static QUOTA_COORDINATOR:` 定位。
2. 用正则给「结构体字段」补 `pub(super)` 时误伤了函数参数（`request_id: u64,` 变成
   `pub(super) request_id: u64,`）。正确做法是**只处理结构体花括号内的行**；顺带发现第一版
   正则只覆盖了部分字段类型（`Option<NormalizedWindow>` 之类漏掉），改为按结构体块统一处理。
3. `#[cfg(all(test, unix))]` 的入口（`query_codex_app_server`）与只在测试里用的协议消息构造器，
   导入必须带同样的 cfg，否则在 Windows 上要么找不到、要么变成未使用导入。

**结果**：`quota/mod.rs` 7,195 → 6,608 行（两批合计 7,515 → 6,608，−12%）；新增两个子模块
（`codex_launch` 353 行、`codex_app_server` 637 行），`cargo test` 1724 + 5 + 240 全绿，
clippy `--all-targets` 无告警。

---

## ADR-ARCH-040 私有 app data 文件原语搬出额度模块（归属纠正）

**背景**：ADR-ARCH-036b 记过一笔欠账——`read_private_app_data_file` / `write_private_app_data_file`
等原语住在 `quota/mod.rs`，但「应用私有数据目录里怎么安全地读写一个文件」与额度毫无关系，
只是第一个需要它的模块恰好是额度。它被十余个模块使用（账本导出、自动备份、设置、网关凭据、
额度同步、预算、异常检测……合计 50+ 调用点，其中 6 处在 `commands/mod.rs`）。

**决定**：新增 `src-tauri/src/private_app_data.rs`（282 行），搬走三块：

1. `SnapshotFailure`（`Missing` / `Invalid`）；
2. 文件原语：`secure_app_data_root`、`secure_snapshot_path`、`read_bounded_private_file`、
   `atomic_write_private`、`atomic_replace`（Unix/Windows 两个变体）、`write_private_app_data_file`、
   `private_app_data_path`、`replace_private_app_data_file`、`read_private_app_data_file`、
   `remove_private_app_data_file`、`remove_private_app_data_file_checked`、`remove_persisted_snapshot`；
3. `same_object_identity`（被文件原语与扫描器的会话文件校验共用）与 `ATOMIC_FILE_COUNTER`。

**迁移策略（重要）**：`quota/mod.rs` 保留一层 `#[allow(unused_imports)]` 的 `pub(crate) use`
转发导出，让既有 `crate::quota::read_private_app_data_file` 调用点（含被在途分支占用的
`commands/mod.rs`）**本批不动**。`private_state.rs` 已经改指中性路径。移除条件写进了任务池：
`commands/mod.rs` 拆分完成、调用点迁移完毕后删除这层转发（ADR-ARCH-014 的例外理由正是「有在途
改动占用调用点」）。

**顺带**：`private_state` 不再依赖 `quota`，两个模块的依赖方向从「格式化语义 → 额度」变成
「格式化语义 → 文件原语」，层级更浅。

**踩坑**：搬移时漏了两个「块外但块内用」的项——`same_object_identity` 与
`ATOMIC_FILE_COUNTER`（后者在文件头部的 `static`）。编译器立刻报出，但这说明**按行区间搬移时
必须把「块内引用的所有符号」当成清单核对**，而不是指望块看起来完整。

**结果**：`quota/mod.rs` 6,608 → 6,362 行；三批合计 7,515 → 6,362（−15%）。
`cargo test` 1724 + 5 + 240 全绿，clippy `--all-targets` 无告警。

---

## ADR-ARCH-041 从 `quota/mod.rs` 切出 Claude 族（-2,122 行）

**背景**：三批拆分之后 `quota/mod.rs` 仍有 6,362 行，其中 2,122 行是 Claude 额度来源：
statusline 文件、兜底状态栏 CLI 探测、原生 CLI 的 PTY 探测与文本解析、窗口角色/来源优先级/
新鲜度比较、信封合成与合并判断。

**为什么这一块该独立**：三条来源各有自己的失败语义，却都要产出同一种 `QuotaProviderEnvelope`，
还要能互相比较、合并、判断「本机观测是否可以替换云端缓存」。这套判断（窗口角色、来源优先级、
完整性）是 Claude 独有的领域知识，不是额度模块的通用职责。

**决定**：新增 `src-tauri/src/quota/claude.rs`（2,208 行，含模块说明）。接口分三层：

- 模块内 `pub(super)`：绝大多数结构与函数（约 90 个）；
- `quota/mod.rs` 里 `use claude::*`（私有 glob，供本文件及其庞大测试模块使用）；
- 真正跨模块的入口用 `pub(crate) use` 显式转发（`merge_claude_provider_envelopes`、
  `claude_cli_candidate_paths`、`claude_local_envelope_may_replace_remote`、
  `FallbackCliFailure`、兜底 CLI 的四个解析/解析辅助等）；`run_claude_statusline_helper`
  用 `pub use`，因为 `main.rs` 的子命令要直接调用。

**两个必须留在 `quota/mod.rs` 的东西**（不是风格问题，是机制约束）：

1. **Tauri 命令**（`authorize_claude_native_quota`、`authorize_antigravity_quota`）：
   `#[tauri::command]` 同时生成 `__cmd__<name>` 宏，`generate_handler!` 按
   `quota::<command>` 路径展开；把命令搬进子模块会让宏导入变成私有、引用直接失效。
2. **`WINDOWS_EXTENDED_PATH_PREFIX`**（长路径前缀）：被 `quota::detect` 使用，仍在
   `claude` 内定义，`detect` 改为 `super::claude::…` 取用即可。

**踩坑（值得单独记）**：用 `cargo fix --lib` 清理未使用导入时，它把四个**只被测试模块使用**的
导入（`std::env`、`OsString`、`thread`、`AtomicOrdering`）也删了，于是 `cargo check --tests`
立刻红。正确做法：要么 `cargo fix --tests`，要么把这些导入改成 `#[cfg(test)]`——本批采用后者，
让「只在测试里用」这件事在代码里显式可见。

**结果**：`quota/mod.rs` 6,362 → 4,240 行（四批合计 7,515 → 4,240，**−44%**），
新增子模块 `codex_launch`（353）、`codex_app_server`（637）、`claude`（2,208）与
`crate::private_app_data`（282）。`cargo test` 1724 + 5 + 240 全绿，clippy `--all-targets` 无告警。

---

## ADR-ARCH-042 从 `quota/mod.rs` 切出 Codex 本地会话扫描（-765 行）

**背景**：四批拆分后 `quota/mod.rs` 仍有 4,240 行，其中约 765 行是「读 `sessions/**/*.jsonl` 的
有界尾巴、取出最新 `rate_limits` 事件」。这是本项目「不碰私有接口」原则的落点：不抓包、不逆向，
只在用户开启本地额度读取时读**有界尾部**，做字节级预筛（先找 `rate_limits` 字面量再反序列化），
只保留归一化后的窗口数字，从不返回或记录会话路径、原始 JSON、提示词、响应或凭据。

**为什么这一块该独立**：安全约束全部集中在这里——目录/文件身份校验（拒符号链接、拒
`nlink > 1`、读前读后 `same_object_identity`）、每条记录字节上限、文件数与目录深度上限、
时间戳与窗口数值合理性（不接受未来时钟、不接受超长窗口）。把它埋在额度模块里，等于让
「额度语义」和「本地文件扫描的安全边界」共用同一个 4000 行文件。

**决定**：新增 `src-tauri/src/quota/codex_sessions.rs`（820 行，含模块说明），块内 `pub(super)`；
`quota/mod.rs` 用私有 glob 引入（本文件与两个测试模块大量引用其中细节）。

**留在 `quota/mod.rs` 的四个 `*_for_test` 入口**：`codex_envelope_from_root_for_test` 等函数
构造的是**整条 envelope**（含扫描失败时降级为 `codex_error`、以及三家 provider 的未授权信封），
属于协调器层的测试 API，不属于会话扫描。搬走后编译立刻报「找不到 `DEFAULT_SCAN_LIMITS`」——
这正是「按调用方划边界」该拦下的地方。

**踩坑（新的，值得记）**：被搬的块起点紧跟在 `#[cfg(test)]` 之后，而我的提取脚本只向上吞了
`///` 注释、没吞 `#[...]` 属性——属性留在原处变成悬空的 `#[cfg(test)]`（编译错误），而
`codex_envelope_from_root_for_test` 因为丢了 `#[cfg(test)]` 在 lib 构建里调用了 cfg(test) 才存在的
函数。教训：**搬移前先看块首上方是否有属性行，属性属于被搬的项，不是它前面的项**。

**结果**：`quota/mod.rs` 4,240 → 3,475 行（五批合计 7,515 → 3,475，**−54%**）。
`cargo test` 1724 + 5 + 240 全绿，clippy `--all-targets` 无告警。

---

## ADR-ARCH-043 从 `quota/mod.rs` 切出 last-good 持久化（-170 行）

**背景**：云端读取失败时，界面要显示「上一次成功观测到的额度」并标注陈旧，而不是空白。
这份缓存（`quota_lkg_{codex,claude,antigravity}.json`）的读写与校验共 174 行，此前埋在额度模块里。

**为什么这三件事要放在一个模块**：

1. **写入**：只有「直接来源的观测」才值得持久化（`is_direct_source_observation`）——
   从缓存读出来又原样写回去，会让陈旧数据永远看起来新鲜；
2. **读取与校验**（`validate_persisted_envelope`）：磁盘文件必须当作不可信输入——字段合法性、
   窗口 id 形状、时间戳不得远超当前时钟、保留期；
3. **降级**（`finalize_with_persisted_last_good`）：把「刚拿到的失败」与「上次的好观测」合成
   最终交给 UI 的信封。

三者是同一个策略的三个阶段，拆开任何一段都读不出完整规则。

**决定**：新增 `src-tauri/src/quota/persisted_envelope.rs`（207 行，含模块说明）。
它显式依赖 `crate::private_app_data` 的文件原语，以及 `super::{balance, custom, claude,
stale_from_last_good, currency_fields_valid, sanitize_plan_type}`——这些依赖正是「校验要知道
哪些 scope/来源算可信」的体现，写进导入表比藏在 4000 行文件里更清楚。

**结果**：`quota/mod.rs` 3,475 → 3,305 行（六批合计 **7,515 → 3,305，−56%**）。
`cargo test` 1724 + 5 + 240 全绿，clippy `--all-targets` 无告警。

**下一步**（任务池）：`quota/mod.rs` 剩下的主体是协调器（`QuotaCoordinator`：缓存、单飞、
最近结果复用、陈旧判定）与六个命令/清理入口，以及约 1,800 行测试；下一个可切的是
「envelope 构造与归一化」（`codex_*`/`claude_envelope`/`normalize_*`，约 400 行）。

---

## ADR-ARCH-044 从 `quota/mod.rs` 切出信封构造与归一化（-360 行）

**背景**：七批拆分后 `quota/mod.rs` 3,305 行，其中 365 行是「观测 → 信封」的转换：app-server 快照、
本地会话事件、statusline 三条路径各有 `normalize_*`，再做窗口去重/排序、补齐 `stale` 与
`reason_code`；另有 `codex_error` / `codex_authorization_required` / `claude_unsupported` 这类
「空信封」，它们是 UI 的分支输入，字段一旦缺失或被猜改，界面就会给出错误的引导文案。

**决定**：新增 `src-tauri/src/quota/envelopes.rs`（393 行，含模块说明）。归一化的每条规则都对应
过一次线上问题（超长窗口、未来时钟、重复窗口、缓存读数被重复计入有效 Token），集中一处比散落
在协调器里更安全。

**刻意留下的**：`format_timestamp` 仍是 `quota/mod.rs` 的叶子工具（被 claude、codex_app_server、
persisted_envelope 四处使用）；`stale_from_last_good` 搬进 `envelopes`，`persisted_envelope`
经 `super::stale_from_last_good` 取用——两者都通过 `use envelopes::*;` 保持原有路径可用。

**结果**：`quota/mod.rs` 3,305 → **2,945 行**（七批合计 **7,515 → 2,945，−61%**）。
`cargo test` 1724 + 5 + 240 全绿，clippy `--all-targets` 无告警。

**现在的 `quota` 目录形状**（每一块都能一句话说清职责）：

| 文件 | 行数 | 职责 |
|---|---|---|
| `mod.rs` | 2,945 | 协调器（缓存/单飞/陈旧判定）+ 命令入口 + 测试 |
| `claude.rs` | 2,208 | Claude 三条来源与合并判断 |
| `codex_sessions.rs` | 820 | 本地会话文件的安全扫描 |
| `codex_app_server.rs` | 637 | 子进程协议与进程管理 |
| `envelopes.rs` | 393 | 观测 → 信封、失败 → 空信封 |
| `codex_launch.rs` | 353 | 找可执行文件 |
| `model`/… | — | （既有）`types`、`alerts`、`balance`、`custom`、`detect`、`claude_setup`、`antigravity` |

`mod.rs` 剩下的主体是协调器与约 1,800 行测试；再切「协调器」意义不大（它本来就是这些模块的
编排者），**本轮对该文件的拆分到此收敛**。

---

## ADR-ARCH-045 死代码审计：15 个「零引用」命中，逐个核对后全部保留

> 补记：本批当时只写了任务池条目，没有单独的 ADR。ADR 日志缺号会让人以为记录丢了，所以按当时的
> 证据补写——内容取自 `backlog.md` 的「死代码审计」一节，未新增结论。

**背景**：九批拆分之后需要确认「有没有拆分遗留的孤儿代码」。对 `src-tauri/**` 全量扫
「定义存在但文件内外都没有引用点」（排除测试文件与 `#[test]` 函数）。

**结果**：15 个命中，逐个核对后**全部是有意保留的**：

| 命中 | 判定 |
|---|---|
| 8 个 `#[ignore]` 诊断用例（`reads_authorized_real_*`、`*_diagnostic` 等） | 需要真机/真账号时手工跑 |
| `cache.rs::age_secs` | 注释写明「诊断辅助，等设置面板接线」 |
| `project_index/sources.rs::visit_some` | serde visitor 方法，经 trait 调用，扫描误报 |
| `wallpaper.rs::draw_lockscreen_{main_trend,kpi_panel,tool_distribution_panel}` | **待维护者决定**：336 行未用的锁屏布局，注释写明「留给未来的可选锁屏模式」 |
| `commands/mod.rs::{append_stats_filters, get_cloud_stats_impl}` | 在途分支占用的文件，等拆分时处理 |

**为什么不做成门禁**：这类扫描的启发式误报率高（trait 方法、`#[ignore]` 用例都会被误判），
做成门禁会毁掉门禁的可信度——与 ADR-ARCH-009 同一条判断。审计脚本因此不入库。

---

## ADR-ARCH-046 Rust 模块搬移必须同时跑前端契约测试

**发现**：第 41–44 批把 `quota/mod.rs` 逐块拆开，每批只跑了 `cargo test` 与 clippy。
收尾跑 `npm run test:frontend` 时红了 **3 条**——它们按**文件路径**读取 Rust 源码做断言：

| 用例 | 断言的实现已经搬到 | 修法 |
|---|---|---|
| Claude 内置 PTY 优先、兜底 CLI 兜底 | `quota/claude.rs`（PTY 探测、CLI 候选、兜底信封） | 该用例改为把 `quota/mod.rs` 与 `quota/claude.rs` 两份源码拼起来读（它同时断言协调器的缓存失效与命令入口） |
| 钥匙串闸门清除失败必须向上暴露 | `crate::private_app_data`（第 40 批） | 改读 `src-tauri/src/private_app_data.rs` |
| 内置 `/usage` 探针认得 npm shim | `quota/claude.rs` | 改读 `quota/claude.rs` |

**为什么值得单独记**：这三条测试守的是**行为契约**（「失败必须暴露」「必须认得 .cmd/.ps1」），
它们读源码只是手段。文件一搬，手段失效，测试就红——这本身是好事（说明它没被绕过），但它
只在跑前端契约测试时才出现，而 `cargo test` 与 clippy 都不会提示。

**规则（写入工作守则）**：任何搬动 `src-tauri/src/**` 文件或代码块的批次，收尾必须同时跑
`npm run test:frontend`（`tests/frontend-contracts.test.mjs` 与 `tauri-command-acl.test.mjs`
都按路径读 Rust 源）。反之亦然：搬前端文件要跑 `cargo test` 吗？不需要，但没有对应关系不代表
可以省——`npm run check` 两端都跑，是唯一不会漏的组合。

**修复后**：`test:frontend` 335 通过；这批修复独立成提交，不掺进拆分批次。

---

## ADR-ARCH-047 扫描器测试按被测工具切分（3,898 行 → 九个分片）

**背景**：`src-tauri/src/scanner/tests.rs` 3,898 行，里面是**九个工具**的用例（codex 1,581 行、
reasonix 499、scale-gate 469、antigravity 459、deepseekgui 278、claude 255、cumulative 140、
model-discovery 70、singleflight 74），外加共享导入与一个顶层用例。改 codex 的解析规则时，
要在深研 gui、reasonix、antigravity 的用例之间翻页找上下文——这正是「一个业务概念应当只有一处
可以改」的反面。

**决定**：`scanner/tests.rs` → `scanner/tests/mod.rs` + 九个分片文件（名与被测工具对应）。
`mod.rs` 只保留共享导入、九个 `mod` 声明与那个顶层用例；各分片保留自己的 `use super::*;`。

**为什么 `super::super::` 不用改**：拆分没有改变层级深度——原来 `scanner::tests::scanner_codex_tests`
是两层，现在 `scanner::tests::codex` 也是两层，所以分片里 4 处 `super::super::cindy::…` 原样可用。
这是「按模块层级搬移」与「按文件路径搬移」的区别：**只有层级变了才需要改路径**。

**踩坑**：第一版脚本用花括号计数找模块结尾，结果只认出 3 个模块——文件里字符串与格式串中的
花括号把深度算乱了。改成「顶层模块的收尾花括号一定在第 0 列」后一次通过。这类结构性搬移，
**用列位置判定比用括号配对更稳**（Rust 里模块体一定被缩进）。

**结果**：最大的测试文件从 3,898 行降到 1,581（codex 分片），其余分片 70–499 行。
`cargo test` 1724 + 5 + 240、`test:frontend` 335、clippy `--all-targets`、`check:paths` 全绿——
按 ADR-ARCH-046 的新规则，本批同时跑了前端契约测试。

---

## ADR-ARCH-048 环境变量清单成为唯一权威，并由判据双向核对

**背景**：应用读了 **65 个**环境变量，此前它们只散落在各文件的 `env::var` 调用点里。按性质分成
四类，每类的含义完全不同：

| 类别 | 例子 | 数量级 |
|---|---|---|
| 用户可配（我们拥有的开关） | `TOKENLEDGER_APPDATA`、`TOKENLEDGER_CODEX_BIN`、`CODEX_HOME` | 6 |
| 外部工具自己的目录约定（只读） | `GEMINI_CLI_HOME`、`XDG_*`、`QWEN_HOME`、`PI_CONFIG_DIR` | 22 |
| 测试与诊断开关 | `*_WORKER_ROOT/ROLE`、`T167_BENCH_*`、`TOKENLEDGER_*_REAL_*`、`TOKENLEDGER_FUZZ_*` | 34 |
| 构建期（cargo 注入 `build.rs`） | `CARGO_CFG_TARGET_OS`、`OUT_DIR` | 3 |

**为什么值得做成权威清单**：多读一个来自环境的输入，就是多一条用户看不见的影响路径；
而「我们到底读哪些变量」此前没人能一次说清。反过来，清单过期（代码删了、文档还留着）
会让人以为某个开关仍然有效。

**决定**：新增 `docs/architecture/environment.md`，分四节说明每类的含义与判断标准；
末尾 `<!-- env-vars:start -->` … `<!-- env-vars:end -->` 区间是**机器校验的权威集合**。
`scripts/check-architecture.mjs` 新增第 7 条判据 `undocumented-env`，双向比对：

- 代码里有、文档里没有 → `env-undocumented`（新读一个变量必须登记）；
- 文档里有、代码里没有 → `env-stale`（清单过期同样失败）；
- 缺标记 → `env-doc-missing`（不允许静默通过）。

采集方式是三种字面量（`env::var("X")`、`env::var_os("X")`、`env_dir("X")`）加上
`TOKENLEDGER_`/`TL_`/`T167_` 前缀的字面量常量——间接形式（名字放进变量再传）无法静态识别，
这一局限写在文档末尾，不假装覆盖。

**判据只在真实仓库生效**：合成夹具（判据自测）没有 `src-tauri`，若一并核对会让 3 条既有
自测变红。加了一条作用域规则，并为新判据补 3 条测试（双向漂移、缺标记、真实仓库一致）。

**顺带收获**：判据第一次跑就抓出 3 个我漏掉的构建期变量——写文档时按「运行时」思维梳理，
正好漏掉 `build.rs`。这说明**机器核对写文档，比人肉梳理更可靠**。

**结果**：清单 65 条与代码完全一致；`check-architecture` 的 7 条判据全绿。

---

## ADR-ARCH-049 架构地图跟上九批拆分后的实际边界

> 补记：本批当时只更新了文档、没有写 ADR。补写以免日志缺号被误认为记录丢失。

**背景**：第 32–48 批把 `quota`、`quota_sync`、`scanner`、`wallpaper` 逐块拆开之后，
`architecture-map.md` 仍在描述拆分前的形状——「`wallpaper*.rs`」「`quota/` 一个目录」这类说法
已经对不上代码。

**决定**：更新三处——

1. Rust 分层表新增「共享机制」一行：`private_app_data`（私有文件路径安全/有界读取/原子写）、
   `private_state`（私有 JSON 状态）、`cross_process_lock`（SQLite `BEGIN EXCLUSIVE` 互斥）、
   `alert_throttle`（告警一小时窗口）；
2. 新增「`quota/` 的内部所有权」小节：协调器与六个子模块各自的职责，并写明
   **Tauri 命令不得搬进子模块**（宏被 `generate_handler!` 按 `quota::<command>` 引用）；
3. 机器防线表与判据表同步补条目。

**为什么值得单独记**：架构地图的价值全在「与代码一致」。一份落后两个月的图比没有图更糟——
它会让读者按错误的心智模型去找代码。这条也解释了为什么后续几批都坚持「拆完就更新图」。

---

## ADR-ARCH-050 `quota_sync` 的生产代码与测试分开（6,947 行 → 3,629 + 3,300）

**背景**：`src-tauri/src/quota_sync.rs` 6,947 行，其中 **3,300 行是内联测试**——比被测代码还长。
改一行传输层或本地状态机，要在三千行用例前面翻页才找得到位置。

**决定**：`quota_sync.rs` → `quota_sync/mod.rs`（生产代码 3,629 行）+ `quota_sync/tests.rs`
（测试 3,300 行）。模块层级未变（`crate::quota_sync::…` 的所有路径保持有效），
`#[cfg(test)] mod tests;` 指向新文件，测试里的 `use super::*` 仍指向 `quota_sync`。

**踩坑（文件级路径的两类）**：

1. **`include_str!` 的相对路径按「声明它的文件」解析**：原来 `../../fixtures/quota-provider-v1/*.json`
   指向 `src-tauri/fixtures/`，搬到子目录后多了一层，9 处全部要变成 `../../../fixtures/`。
2. **一条测试对自身源码做断言**（`include_str!("quota_sync.rs")` 后找函数体）：文件改名后路径失效，
   改成 `include_str!("mod.rs")`。

**顺带修正了一处过宽的断言**：那条源码断言的切片原来是 `&source[body_start..]`（到文件末尾），
即**包含整个测试模块**；`upsert_function_name(` 之类的标记有可能在测试里先命中。分开之后
`mod.rs` 只含生产代码，切片自然收窄到生产源码——这正是它本该的语义。

**结果**：最大 Rust 文件排名里 `quota_sync` 从 6,947 降到 3,629。`cargo test` 1724 + 5 + 240、
`test:frontend` 335、clippy `--all-targets` 全绿。

---

## ADR-ARCH-051 `quota/mod.rs` 的测试外迁：协调器终于只有协调器（2,946 → 969 行）

**背景**：九批拆分之后 `quota/mod.rs` 剩 2,946 行，其中 **1,953 行是内联测试**
（`coordinator_tests` 1,845 行 + `claude_statusline_chain_tests` 106 行）——测试比协调器本身还长。
编辑缓存/单飞逻辑要先滚过近两千行用例。

**决定**：两个测试模块搬到 `quota/tests/`（`coordinator.rs`、`claude_statusline_chain.rs`），
`quota/tests/mod.rs` 只放「只服务测试的导入」（原本以 `#[cfg(test)]` 标注在 `quota/mod.rs` 顶部）
与两个 `mod` 声明；`quota/mod.rs` 末尾留 `#[cfg(test)] mod tests;`。

**为什么这不是「无价值的目录搬迁」**：判据是同一条——**测试占据了文件的一半以上**，
且它们是「用例清单」而不是「模块接口」。Rust 惯例把单元测试放在同文件，前提是文件不大；
一旦测试长到要让读者滚动，惯例的收益（就地可读）就已经被成本（找代码困难）超过。
按这条判据，全仓只有 `quota/mod.rs`（66%）与 `db.rs`（57%）越线；其余文件保持内联，
不做批量清洗。

**踩坑**：脚本把「`#[cfg(test)]` + 紧随其后的 `use` 行」当成**单行导入**删除，而其中一条是
多行导入（`use codex_app_server::{ … };`）——只删掉头两行，留下悬空的续行与一个 `}`，
编译报「unexpected closing delimiter」，位置在生产代码中段，与测试无关，第一眼很容易误判。
教训：**按「两行」删除前要先确认第二行是不是以 `{` 结尾的块状导入**。

**结果**：`quota/mod.rs` 2,946 → **969 行**（十批合计 **7,515 → 969，−87%**）。
`cargo test` 1724 + 5 + 240、`test:frontend` 335、clippy `--all-targets`、`check:paths` 全绿。

---

## ADR-ARCH-052 `db` 的测试外迁，以及「搬测试」会碰到的两类隐藏依赖

**背景**：按 ADR-ARCH-051 的判据（测试占文件一半以上），`db.rs` 是第二个越线文件：
3,510 行里 1,998 行是内联测试（57%）。

**决定**：`db.rs` 3,510 → **1,507 行**；三个测试模块搬到 `db/tests/{schema_upgrade,storage,
antigravity_provenance_v16}.rs`（1,647 + 126 + 225 行），`db/tests/mod.rs` 只放 `use super::*;`
与三个声明。

**两类隐藏依赖（第一次跑就红了 3 条，都不是语法问题）**：

1. **子进程按「完整测试路径」过滤**：`run_legacy_migration_test_child` 用
   `--exact db::schema_upgrade_tests::…` 拉起同名的子进程；模块路径一变（`db::tests::schema_upgrade::…`），
   子进程跑 0 个用例，父进程断言「running 1 test」失败。**测试名是接口的一部分**。
2. **源码扫描型守卫按路径白名单**：`project_dimension_guard_tests` 遍历 `src/**`，断言只有
   `db.rs` / `project_index*` 碰项目表。搬出来的 `db/tests/schema_upgrade.rs` 里有项目表夹具，
   立刻被判违规。修法是**收紧而不是放宽**：白名单加 `db/tests/` 前缀，语义仍是「只有 db 自己的
   测试与 project_index 能碰项目表」。

**通用结论**：搬移测试比搬移生产代码更容易漏——生产代码的依赖由编译器检查，测试的依赖里有一类
是**「字符串里的路径与名字」**（子进程过滤名、源码扫描白名单、`include_str!` 相对路径）。
搬之前先 `grep` 三样东西：`#[cfg(test)]` 里出现的 `--exact`、`include_str!`、以及会遍历
`src/**` 的守卫测试。

---

## ADR-ARCH-053 壁纸绘制原语独立成 `wallpaper/canvas.rs`

**背景**：`wallpaper.rs` 6,496 行，开头 563 行是纯粹的像素绘制工具：渐变背景、圆角卡片、
折线/虚线/点线、圆环、多边形、文字测量与截断、系统字体加载。它们不认识任何业务概念，
却和「读统计、算环比、排版面板」混在一个文件里——想调一处抗锯齿，要先在 6,000 行里找绘制代码。

**决定**：`src-tauri/src/wallpaper.rs` → `wallpaper/mod.rs`（5,941 行）+ `wallpaper/canvas.rs`
（590 行）。模块内 `pub(super)`，`mod.rs` 用 `use canvas::*;`；`system_font_available`
（只在测试里用）单独 `#[cfg(test)] pub(crate) use` 转发给 `commands::wallpaper_preview` 的测试。

**关键约束（本批真正的难点）**：`wallpaper.rs` 被 `examples/render_wallpaper.rs` 以
`#[path = "../src/wallpaper.rs"]` **独立编译**。这带来两个连锁反应：

1. **`#[path]` 引入的文件，子模块解析基准会变**：把子模块放 `wallpaper/canvas.rs` 后，
   `cargo check --examples` 报「file not found for module canvas」，`cargo fmt` 也解析失败。
   解法是把父文件变成目录形态（`wallpaper/mod.rs`），示例侧改成
   `#[path = "../src/wallpaper/mod.rs"]`——`mod.rs` 的子模块就在同目录，两种编译方式都能解析。
2. **相对路径整体上移一层**：`include_str!("../../fixtures/…")`（4 处）、
   `include_bytes!("../assets/lockscreen-bg-v2.png")`（1 处）都要多一层 `../`。

**教训**：`cargo test` 不编译 examples。这次是 `cargo fmt` 先报错才暴露的；**凡是可能被
example / bench / `#[path]` 复用的文件，搬动后必须跑 `cargo check --examples`**（本条补充进
ADR-ARCH-046 的规则清单）。

**结果**：最大 Rust 文件排名里 `wallpaper/mod.rs` 从 6,496 降到 5,941；`cargo test` 1724 + 5 + 240、
`cargo check --examples`、`test:frontend` 335、clippy `--all-targets`、`check:paths` 全绿。

**下一步**：`wallpaper/mod.rs` 剩下的 5,941 行可按「渲染目标」切分——桌面壁纸、锁屏壁纸、组件
面板各一块，取数与展示文案再各一块；本轮只完成了最底层的绘制原语。

---

## ADR-ARCH-054 壁纸的工具配色与显示名独立成 `wallpaper/tool_chart.rs`

**背景**：`wallpaper/mod.rs` 5,941 行里的第二块是「工具身份 → 颜色与名字」：槽位表（18 个工具 →
1–8 号色）、别名表、9 名以后的中性色、ECMAScript 语义的 trim、显示名表（读
`fixtures/tool-display-names-v1/names.json`）、槽位冲突移位算法、`hud_tool_color*`。

**为什么这一块该独立**：它是**同一份契约的第二个实现**——`src/types.ts` 的 `TOOL_CHART_SLOT`
是桌面前端那份，这里是壁纸渲染那份，两边必须逐条一致（契约测试会比对）。这份耦合不该埋在
5,900 行里；放在一个只有 285 行的文件里，改动时一眼能看出「这是要同步两端的表」。

**决定**：`wallpaper/tool_chart.rs`（285 行）。`tool_display_name` 被 `budget`、`cli`、
`usage_anomaly` 直接调用，所以在 `mod.rs` 里显式 `pub(crate) use`（私有 glob 导入的绑定
不能被兄弟模块访问——这是第三次遇到同一个模式，已写进 ADR-ARCH-034 的注释里）。

**踩坑（脚本按分号截断）**：第一个片段的结尾用「找到以 `;` 结尾的行」定位，而文档注释里
恰好有一句以 `(T10.187);` 结尾——于是切割点落在**注释中间**，把 `ACCENT_PRIMARY` 的文档注释
劈成两半：一半留在 `mod.rs` 悬空（clippy 报 empty line after doc comment），一半搬进新文件。
教训：**按行扫描做切割时，定位锚点必须是结构（`const X: … = …;` 的完整行）而不是「以某字符
结尾」**；注释与字符串里什么都可能出现。

**结果**：`wallpaper/mod.rs` 5,941 → 5,685；`canvas.rs` 590 + `tool_chart.rs` 285。
`cargo test` 1724 + 5 + 240、`cargo check --examples`、`test:frontend` 335、clippy
`--all-targets` 全绿。

---

## ADR-ARCH-055 壁纸取数与文案独立成 `wallpaper/stats.rs`

**背景**：`wallpaper/mod.rs` 里第三块是「读到什么 + 怎么念出来」：`WallStats` 结构、昨日同期窗口、
读库、`format_tokens`/`format_known_*`、`ChangeBadge`（差值 → 中性胶囊文案）、`MetricTexts`。
430 行，与绘制无关，也不认识像素。

**两条业务规则写进了模块头**（它们各自对应一次显示事故）：

1. **读失败必须画「不可得」**，不能退化成 0——`STAT_UNKNOWN` / `STAT_BASELINE_MISSING` 两个哨兵
   存在的唯一理由就是这个；
2. **比较基准是昨日同一时刻**（`yesterday_same_time_window`），不是昨日全天（GLB-01 同口径）。

**决定**：`wallpaper/stats.rs`（447 行）。`WallStats` 用 `pub use` 真正公开（`commands` 侧构造云
备份的 `WallStats`），两个哨兵常量用 `#[allow(unused_imports)] pub(crate) use` 转发
（`commands` 要用，example 构建不需要）。

**踩坑**：`MetricTexts` 的字段与 `ChangeBadge` 的方法原来是「同文件私有」，搬到子模块后
`mod.rs` 的绘制代码读不到——一次编译报了 8 处。这不是遗漏，而是**可见性随文件边界重新划定**
这一事实的体现：跨文件后，每个被外部使用的私有项都要显式升级为 `pub(super)`。

**结果**：`wallpaper/mod.rs` 5,685 → **5,260 行**（三批合计 6,496 → 5,260，−19%）；
子模块 `canvas.rs` 590、`tool_chart.rs` 285、`stats.rs` 447。
`cargo test` 1724 + 5 + 240、`cargo check --examples`、`test:frontend` 335、clippy 全绿。

**剩余**：`wallpaper/mod.rs` 现在的 5,260 行里约 3,000 行是**各个面板的绘制**（桌面趋势/模型排行/
工具分布/热力图/锁屏摘要/小时节奏），可按「渲染目标 × 面板」继续切；两条纯数学（曲线与面积填充）
也可独立。下一轮视优先级继续。

---

## ADR-ARCH-056 壁纸的曲线与坐标轴数学独立成 `wallpaper/curve.rs`

**背景**：`wallpaper/mod.rs` 里 315 行是「把一串数字变成可画的点」：刻度文案（`1.2M`）、
「好看」的刻度上限、逐小时分桶、滑动平均、单调三次 Hermite 插值、Catmull-Rom 样条、面积填充。

**为什么单独成文件**：单调插值不是「更好看的平滑」，而是**正确性要求**——用量趋势若在数据点
之间冲高，用户会看到一条并不存在的峰。这段数学值得被读懂、被单独测，而不是埋在 5,000 行的
渲染编排里。

**决定**：`wallpaper/curve.rs`（331 行）。它依赖 `canvas` 的绘图原语（`use super::canvas::*`），
其余全是纯函数。

**结果**：`wallpaper/mod.rs` 5,260 → **4,946 行**（四批合计 **6,496 → 4,946，−24%**）。
`cargo test` 1724 + 5 + 240、`cargo check --examples`、`test:frontend` 335、clippy 全绿。

**观察（下一批的依据）**：剩下的 4,946 行里，桌面壁纸与锁屏壁纸是**两个独立渲染目标**：
两者的画布尺寸、面板集合、字体缩放与可用交互都不同，却共用同一个文件。按渲染目标切开
（`wallpaper/desktop.rs` / `wallpaper/lockscreen.rs`）是下一刀。

---

## ADR-ARCH-057 壁纸拆分收尾：面板与测试外迁，`mod.rs` 只剩入口（4,946 → 821）

**背景**：ADR-ARCH-053/054/055/056 之后 `wallpaper/mod.rs` 还有 4,946 行，其中约 800 行是桌面
面板的排版（指标、模型排行、工具分布、热力图），约 2,100 行是内联测试。

**决定**（两刀，一个批次）：

1. **面板** → `wallpaper/panels.rs`（803 行）：每个面板都是「一块矩形里怎么排」——标题点、
   大数字、变化胶囊、条形分布、热力格子，尺寸一律按 `sf` 等比缩放。它们只被桌面入口调用
   （锁屏有自己的版面，见 `lockscreen.rs`）。
2. **测试** → `wallpaper/tests/`（`fetch_stats` 1,658、`tool_chart_slots` 353、
   `tool_display_name` 66）：按 ADR-ARCH-051 的判据（测试占文件一半以上）外迁。

**结果**：`wallpaper/mod.rs` 4,946 → **821 行**，现在只含「入口与平台接线」：
`draw_desktop_wallpaper_image*`、`draw_lockscreen_wallpaper_image*`、三份按平台
`#[cfg]` 的 `set_wallpaper` 与 `set_lockscreen`。整个文件一眼可以读完。

**`wallpaper/` 最终形状**（六批合计 6,496 → 821，−87%）：

| 文件 | 行数 | 职责 |
|---|---|---|
| `mod.rs` | 821 | 入口与平台接线 |
| `lockscreen.rs` | 1,260 | 锁屏版面（场景背景、摘要卡、小时节奏、三个保留布局） |
| `panels.rs` | 803 | 桌面面板排版 |
| `canvas.rs` | 590 | 像素原语 |
| `stats.rs` | 447 | 取数与展示文案 |
| `curve.rs` | 331 | 刻度与曲线数学 |
| `tool_chart.rs` | 285 | 工具配色与显示名 |
| `tests/` | 2,088 | 三个测试分片 |

**踩坑（第五次同类）**：`include_str!` 的路径层级。这次是**反向**出错：我以为 `fixtures/`
在 `src-tauri/` 下，实际在仓库根，于是第一次调整把 3 层 `../` 写成了「够用」的 3 层，
编译报「file not found」并提示 `../../../../fixtures` 才纠正。**教训：相对路径不要靠推理，
让编译器说；或者先 `ls` 一下目标目录的真实位置再改。**

---

## ADR-ARCH-058 `quota_sync` 的本机状态独立成 `quota_sync/local_state.rs`

**背景**：`quota_sync/mod.rs` 3,629 行。其中 401 行是**本机状态**：两份持久文件与三把锁。

- **云端清除待办**（`quota_remote_clear_pending_v1.json`）：用户点了「从云端删除额度数据」，
  这次没做完就记待办，重启后接着做；带 25 小时 TTL 与 intent id，避免过期意图被重放；
- **本机停止标记**（`quota_local_stop_v1.json`）：本机已停止同步，必须足够"粘"——崩溃恢复后
  仍要挡住重启，直到真的清干净；
- 两份状态各自的跨进程锁（复用 `crate::cross_process_lock`），锁序统一为
  「进程内 mutex → 跨进程 SQLite 锁」，action 里只做本地文件读写。

**决定**：新增 `quota_sync/local_state.rs`（424 行，含模块说明）。`mod.rs` 用 `use local_state::*;`。

**为什么这三块要在一起**：它们共同回答「重启之后，这台机器还欠云端什么」。分开看任何一份文件
都读不出「为什么崩溃后不能直接重试」——这条规则横跨待办、停止标记与清理判定。

**结果**：`quota_sync/mod.rs` 3,629 → **3,231 行**。`cargo test` 1724 + 5 + 240、
`test:frontend` 335、clippy `--all-targets` 全绿。

**下一个可切**：RPC 传输层（`QuotaRpcContext`/`QuotaRpcError`/`QuotaRpcSessionFence`/有界读，
约 200 行）与 DTO 定义（约 280 行），后者与 `quota-provider-v1` 契约直接相关，适合单独一份
便于对照契约文档阅读。

---

## ADR-ARCH-059 `quota_sync` 的 RPC 传输层独立成 `quota_sync/rpc.rs`

**背景**：`quota_sync/mod.rs` 3,231 行里 191 行是「怎么把一次 HTTP 调用做完而不出错」：
会话围栏（每次登录一个代号，迟到响应必须丢弃而不是写进新账号的缓存）、有界读取
（响应体上限、`Content-Length` 先行判断、分块累积）、错误分类（网络 / 未授权 / 服务端拒绝 /
响应损坏分开，上层据此决定重试、重新授权还是标记不可得）。

**决定**：`quota_sync/rpc.rs`（207 行，含模块说明）。这些是**机制**而不是业务：它们唯一的
目标是「不越权、不越界、不误判」。

**踩坑（可见性第三类）**：这一轮的编译错误分三批出现，因为**可见性有三个层次**：
自由函数（`read_response_bounded`，`async fn` 开头，我第一版的 `expose()` 只匹配 `fn `，
漏掉了 `async`）、trait/impl 内的方法（`ensure_session_current`、`commit_if_session_current`、
`safe_message`、`reason_code`）、以及**结构体字段**（`QuotaRpcSessionFence` 的 `app`/`lease`）。
按「函数 → 方法 → 字段」的顺序一次处理完，比编译器报一批改一批快得多。

**结果**：`quota_sync/mod.rs` 3,231 → **3,043 行**（两批合计 3,629 → 3,043，−16%）。
`cargo test` 1724 + 5 + 240、`test:frontend` 335、clippy `--all-targets` 全绿。

**下一个可切**：DTO 定义（约 280 行，与 `quota-provider-v1` 契约一一对应，单独一份便于对照
契约文档阅读）。

---

## ADR-ARCH-060 `quota_sync` 的线上数据形状独立成 `quota_sync/model.rs`

**背景**：`quota_sync/mod.rs` 3,043 行开头 216 行是**与云端交换的数据形状**：同步状态枚举、
状态报告、绑定、$	ext{SyncedQuota}$ 的 provider/window、远端缓存、RPC 请求与响应、
PostgREST 错误体、身份、以及两份本机状态文件的结构。

**为什么单独成文件**：这些类型是**契约的落点**——字段名用 `camelCase` 与
`docs/contracts/quota-provider-v1.md` 及 Supabase RPC 对齐，`deny_unknown_fields` 让服务端多
返回一个字段就成为显式错误而不是静默忽略。想知道「我们往云端写了什么、从云端读了什么」，
打开这一份就够，不必在 3,000 行同步逻辑里翻结构体定义。

**踩着同一个洞两次**：脚本用「最后一行以 `use ` 开头的行」找顶部 use 块，结果命中的是文件
中段的 `use local_state::*;`（上一批插入的），模块声明被插到了文件中间，变成重复声明。
修法是**把声明全部删除后重新插入**，锚点改成「前 40 行内的最后一条 `use`」。
教训：**「最后一条 use」这种锚点在文件内部有多个 use 块时必然出错**，要用结构锚点
（例如「紧跟在 `use std::time::Duration;` 之后」或「第一个 `const` 之前」）。

**结果**：`quota_sync/mod.rs` 3,043 → **2,825 行**（三批合计 3,629 → 2,825，−22%）。
`cargo test` 1724 + 5 + 240、`test:frontend` 335、clippy `--all-targets` 全绿。

**`quota_sync/` 现在的形状**：`mod.rs`（2,825，同步编排与 RPC 调用）、`model.rs`（232，契约类型）、
`local_state.rs`（424，本机状态与锁）、`rpc.rs`（207，传输机制）、`tests.rs`（3,316）。

---

## ADR-ARCH-061 `gateway` 拆分：测试外迁 + 契约类型独立（2,596 → 1,103）

**背景**：`gateway/mod.rs` 2,596 行，其中 1,359 行是内联测试（52%），另有 133 行是「界面看到的
数据形状」（`GatewayStatus`、`RoutingFeed*`、`ProviderView`、写操作入参）。

**决定**（两刀，一个批次）：

1. **测试** → `gateway/tests.rs`（1,364 行）：覆盖启动/停止监听、供应商密钥、路由与冷却、
   请求日志与采样、代理转发时的头与体积处理。依据 ADR-ARCH-051 的判据（测试过半即外迁）。
2. **契约类型** → `gateway/model.rs`（148 行）：字段一律 `camelCase`，与 `src/types.ts` 及设置页
   展示逻辑联动。理由与 `quota_sync/model.rs` 相同——想问「界面上那片数据从哪来」，打开一份就够。

**刻意没做的事**：把 40 多个 `gateway_*` 命令搬进子模块。它们由
`tauri::generate_handler![gateway::gateway_status, …]` 按 `gateway::<command>` 引用，
`#[tauri::command]` 生成的 `__cmd__<name>` 宏必须与该命令同处一个模块才能被宏展开找到
（ADR-ARCH-041 的同一个约束）。**命令留在模块根是机制要求，不是偷懒。**

**结果**：`gateway/mod.rs` 2,596 → **1,103 行**（现在只含模块声明与再导出、`Gateway` 核心实现、
窗口/事件辅助、命令封装）。`cargo test` 1724 + 5 + 240、`test:frontend` 335、
clippy `--all-targets` 全绿。

**现在全仓超过 3,000 行的 Rust 文件只剩一个**：`commands/mod.rs`（17,761 行），它被两条在途
分支占用，是唯一还没动的大文件。

---

## ADR-ARCH-062 持久化文件清单成为唯一权威，并立为第 8 条判据

**背景**：应用往磁盘写 **59 个文件**（63 个 `const *_FILE` 定义，部分同名不同值，例如三个模块各有
自己的 `manifest.json` 与 `CONFIG_FILE`）。它们此前只散落在各模块里。谁能写哪个文件、是否需要
跨进程锁，恰恰是排查「状态不一致 / 重启后行为变了」时最先要回答的问题。

**决定**：新增 `docs/architecture/state-files.md`：

- 开头写**五条共用写入规则**（只经 `private_app_data`；JSON 状态用 `private_state`；多进程写必须
  配跨进程锁且锁序固定；外部工具的文件只读不改；schema 版本写在文件里并读旧写新）；
- 清单表按「文件 → 归属模块 → 内容 → 备注」列出全部 63 处定义，跨进程锁单独标注；
- 末尾 `<!-- state-files:start -->` 区间是机器校验的权威集合（按文件名去重后的 59 项）。

`scripts/check-architecture.mjs` 新增第 8 条判据 `undocumented-state`，双向比对（漏登记 /
过期条目 / 缺标记），并补 3 条自测（双向漂移、缺标记、真实仓库一致）。

**为什么值得**：「应用的状态住在哪」是一份架构事实，和「读哪些环境变量」并列。两份清单都做成
机器核对后，**新增一个状态文件必须同时回答「它住哪、谁写、要不要锁」**——这三个问题在 PR 里
经常没人问。

**生成方式（以及为什么没做成纯手工）**：清单表由一次性脚本从源码生成（`const *_FILE` 扫描 +
用途字典），脚本对「有定义但没写用途」的文件直接抛错——保证 63 处**没有一处被漏掉**。生成后
脚本删除，仓库里只留下文档与本判据。

**结果**：`check-architecture` 8 条判据全绿（231 模块 / 911 依赖 / 0 未锚定切片 / 环境变量一致 /
持久化文件一致）。

---

## ADR-ARCH-063 全量门禁首次在本分支跑通（并把「未覆盖」写清楚）

**背景**：这一支做了 62 批改动（含构建脚本、工具链、判据脚本），但始终是**分批验证**——
每批跑该批相关的门禁。分批验证有个盲区：**跨批次的耦合**（例如我改了 `package.json` 的
clippy 调用、又改了 `check-architecture` 的判据、还改了 CI 工作流，三处只有全量跑才会同时被
执行到）。

**做法**：完整跑 `npm run check`（它包含版本与升版判据、路径长度、8 条架构判据及其自测、
TypeScript、ESLint、前端契约（两个时区）、前端单测（两个时区）、生产构建、包体预算、原生窗口
契约、SQL 容器选择、Rust clippy（`--all-targets`）、Rust fmt、Rust 测试（两个时区）、空白检查）。

**结果**：`All checks passed; tracked files are unchanged.`

**同时把「没跑到的」写成清单**（比"全绿"更重要）：

| 未覆盖 | 原因 | 处理 |
|---|---|---|
| Supabase SQL 回归（4 个 regression） | 本机无带本地栈的 Docker | 门禁输出 `SKIP` 提示；在有 Docker 的机器重跑 |
| Android 单测/lint/截图/assemble | 本机未设 `ANDROID_HOME` | 标「待平台验收」 |
| macOS 窗口与锁屏实测 | 非 macOS 主机 | 同上 |

**为什么值得单独记**：`npm run check` 是合并门槛，但它**不是验收**。这次跑通说明「本机能验的
都验了」，而三条 `SKIP`/缺失说明「端到端仍未完成」——两者必须分开记录，否则「CI 绿」会被误读成
「功能已验证」。

**收尾清单**（写入任务池）：等两条在途分支合入 → 把 `main` 合回本分支 → 重跑 `npm run check`
→ 再动 `commands/mod.rs`。

---

## ADR-ARCH-064 开发脚本索引成为唯一权威，并立为第 9 条判据

**背景**：`scripts/` 下有 **62 个** Node 脚本，混着四类东西：门禁判据、编排器、发布/迁移工具、
一次性手工排查脚本。没有索引时，「这个脚本还有用吗、谁在跑它」只能靠猜——删错一个发布脚本的
代价很高，而留着死脚本会让 `scripts/` 持续膨胀。

**决定**：新增 `docs/architecture/scripts.md`：

- 开头写四条约定：门禁类必须返回非零退出码（不允许"打印异常但返回 0"）、编排类只管子进程、
  手工类在文件头写 `用法：`、**判据脚本必须有配套 `.test.mjs` 且接进 `npm run check`**
  （否则判据失效时没人知道）；
- 清单表按「脚本 → 作用 → 触发」列全 62 个，触发方由脚本自身推导（`package.json` 的哪个
  npm script、哪些 CI 工作流、被谁 import）；
- 末尾 marker 区间是机器校验的权威集合，新增第 9 条判据 `undocumented-script` 双向比对。

**生成方式**：清单由一次性脚本从「目录 + `package.json` + 工作流 + 相互 import」推导，
`62` 个脚本里 55 个有触发方、7 个是手工工具——这个比例本身就是有用的事实（哪些是活代码、
哪些是随手工具）。脚本对「既没字典条目也没头注释」的文件直接抛错，保证没有一行是空转的。

**踩坑**：判据函数在合成夹具（没有 `scripts/` 目录）上 `readdir` 抛异常，让两条既有自测变红。
补 `try/catch` 返回空集合——与环境变量、持久化文件两条判据同一条作用域规则：**夹具目录不等于
真实仓库**。

**结果**：`check-architecture` 9 条判据全绿，自测 21 条通过。

---

## ADR-ARCH-065 用量维度上传的载荷构造独立成 `usage_dimensions_publish/payload.rs`

**背景**：`usage_dimensions_publish.rs` 2,692 行。其中约 200 行是**唯一会把用户数据送出本机**的
地方：provider 白名单、会话标识打码、按当地日期聚合、只保留计数与结构性字段。

**决定**：`usage_dimensions_publish.rs` → `usage_dimensions_publish/mod.rs`（2,501 行）+
`payload.rs`（217 行）。模块头把四条隐私规则写成可核对的清单：

1. **只认白名单**（`PROVIDER_WHITELIST`）：不在表里的供应商一律归 `other`，绝不把原始 provider
   字符串上传；
2. **会话标识必须打码**（`session_key`）：用本机钥匙串里的会话密钥对 `tool + session_id` 做 HMAC，
   上传摘要而不是 id；
3. **只上传计数与结构**：不传提示词、响应、文件路径、模型原话；
4. **日切以当地日期为准**：三个 `*_day` 都接 `date` 参数。

**为什么值得单独成文件**：隐私边界应当**一屏读完并逐条核对**。埋在 2,700 行的发布循环里时，
审计只能靠搜索。现在「哪些字段会出门」集中在 217 行内。

**踩坑**：搬移后 `README`/`MAX_LABEL_CHARS` 之类的依赖由编译器报出，但额外暴露了一个类别——
**测试里用到的私有常量**（`OTHER_PROVIDER`、`hh_mm`）在 `mod.rs` 必须保留 `#[cfg(test)]` 或
`#[allow(unused_imports)]` 的再导出，否则生产构建报未使用、测试构建又找不到。这次按「对外契约
/ 仅测试」两档分别标注。

**结果**：`mod.rs` 2,692 → 2,501 行。`cargo test` 1724 + 5 + 240、`test:frontend` 335、
clippy `--all-targets` 全绿。

---

## ADR-ARCH-066 两条高风险判据补上测试：中文提交主题与跨端版本一致

**背景**：ADR-ARCH-064 在脚本索引里写下一条约定——**判据脚本必须有配套 `.test.mjs`**。按这条
约定回头审，发现两条最要害的判据没有测试：

| 判据 | 守什么 | 坏掉的后果 |
|---|---|---|
| `check-commit-message.mjs` | 提交主题（含 squash 后的 PR 标题）必须含中文 | 英文提交悄悄进主干，`npm run check:commits` 形同虚设 |
| `check-version.mjs` | 六个位置（package.json / lock / Cargo.toml / Cargo.lock / 两个 tauri.conf）与 Android 接线必须一致 | 发布出两个版本的安装包 |

两条都在 CI 里跑，但没有测试——**改坏它们不会有任何信号**。

**决定**：

1. `check-commit-message.test.mjs`（8 条）：空/空白主题、纯英文、含单个汉字、`---file` 的
   "首条非注释行"语义（正文有中文也不算）、PR 标题复用、用法错误退出码。
2. `check-version.mjs` 先重构成「库 + CLI」：`evaluateVersions(root)` 接受任意根目录，CLI 只负责
   打印与退出码——与 `bundle-budget`/`check-bundle-budget` 同一个模式。然后
   `check-version.test.mjs`（7 条）：六处一致、预发布号 `2.0.0-rc.3`、`2.0` 被拒、单处落后时
   报出具体位置、字段缺失按"没找到"报错、**Cargo.lock 只认 `tokenledger` 这个包**（不被
   serde 之类同名字段带偏）、Android 三条接线缺失。
3. 两条都接进 `npm run check`（`test:commit-message` / `test:version`）与 CI。

**副作用（好的那种）**：新加的两个 `.test.mjs` 立刻被第 9 条判据（脚本索引）拦下，要求登记进
`docs/architecture/scripts.md`——**判据咬到了自己的新文件**，这就是「机器约束」该有的样子。

**结果**：`scripts/check-version.mjs` 从 82 行变成「82 行库 + CLI」；两条判据从"跑得动但没人守"
变成"有 15 条判据测试"。全量门禁步骤 +2。

---

## ADR-ARCH-067 发布产物洁净判据补测试，并修掉一个「整类漏扫」的规则

**背景**：`verify-release-artifact-clean.mjs` 是发布前的最后一道核验——安装包会把
`cloud.defaults.json` 编译进二进制，凭据与内网地址会随产物一起分发。它此前**没有任何测试**，
且整个文件是「import 即执行」的脚本，无法被测试引用。

**做法**：

1. **拆成「库 + CLI」**：导出 `GENERIC_RULES`、`ALLOWED_PLACEHOLDERS`、`opaqueFormat`、
   `readZipEntries`、`readScannable`、`loadLocalList(env, defaultFile)` 与
   `evaluateArtifacts(files, options)`；CLI 尾部收进 `main()` 并加执行守卫。清单来源改为可注入
   （`env` 与 `defaultListFile` 参数），测试因此不读开发者本机的
   `~/.config/tokenledger/release-forbidden.json`。
2. **11 条测试**：清单缺失/结构非法/文件不存在、通用规则命中真实凭据、占位符白名单放行、
   MSI/DMG/NSIS 判为「无法检查」、ZIP 的 stored 与 deflate 两条路径、ZIP 损坏时不放行、
   `--require-list` 语义、产物不存在不静默跳过、本机清单条目参与匹配。

**测试直接抓出一个真 bug**：「本机用户路径」规则写的是 `/C:\\Users\\…/`
（正则里 `\` 表示**两个**字面反斜杠），所以它只匹配 `C:\Users\alice` 这种**双反斜杠**
形式——也就是只覆盖了「JSON 文本里转义过的路径」，而直接拼接进二进制的单反斜杠路径整类漏扫。
注释里那句「匹配一个反斜杠须写四个」恰好说反了。

修法：允许 1–2 个反斜杠（`C:\{1,2}Users\{1,2}`），并把占位账号的负向断言放宽到 0–2 个
反斜杠（否则 `C:\Users\Administrator` 不带尾斜杠时会被误报）。测试同时覆盖两种形式。

**为什么这条比"补测试"本身重要**：这条规则的失效模式是**静默放行**——发布照常，泄露照常，
没有任何信号。补测试的价值不在覆盖率，而在于**它逼着人去逐条读规则**，从而发现规则本身写错了。

**结果**：`npm run test:release-artifact` 接进全量门禁与 CI；脚本索引同步登记（第 9 条判据再次
咬住新文件）。

---

## ADR-ARCH-068 Android 小组件预览契约补测试

**背景**：`check-widget-preview-assets.mjs` 校验五个 provider 的 `previewImage` / `previewLayout` /
`targetCellWidth·Height` 是否互相对齐。它守的是 **Play 商店与桌面选择器里显示的那张预览图**：
比例不一致时预览会被拉伸或裁切，而这种问题只在真机桌面上看得出来。此前它没有测试，且整个文件
是「import 即执行」，无法被引用。

**决定**：拆成「库 + CLI」——`evaluateWidgetPreviews(root, providerNames)` 接受任意根目录，
CLI 只负责打印与退出码（与 `check-version`、`verify-release-artifact-clean` 同一模式）。
补 9 条测试：

| 判据 | 用例 |
|---|---|
| 对齐时通过 | 摘要行逐字匹配 |
| provider 缺失 | 报「缺少文件」而不是静默跳过 |
| 四个属性缺失 | 逐条报 `android:previewImage/previewLayout/targetCellWidth/targetCellHeight` |
| 资源引用非法 | `@string/…` 与 `@drawable/…` 两种错位 |
| PNG 比例不符 | 报出「比例 400×400 不匹配 targetCell 400×200」 |
| PNG 是假的 | JPEG 头不算 PNG |
| 布局 src 不一致 | provider 与 layout 指向不同 drawable |
| 缺 contentDescription | 无障碍缺口单独报 |
| 残留「previewImage 暂缺」 | 过期说明也算失败 |

测试里的 PNG 是**按 IHDR 现场构造**的（`png(width, height)`），不依赖二进制夹具——这样比例断言
改起来只需改一个数字。

**结果**：`npm run test:widget-previews` 接进全量门禁与 CI；脚本索引同步登记。判据自测总数
从 47 条（21+8+7+11）增到 56 条。

---

## ADR-ARCH-069 发布前置判据拆成可注入的库，并补 12 条测试

**背景**：`check-public-rc-readiness.mjs` 是**阻断性**判据——它失败就意味着不能发。它检查：
tag 必须等于 `v<package.json version>`、checkout 必须干净、客户端发布环境不得出现 service role
密钥、Supabase URL 必须 HTTPS、三个平台各自的签名材料齐全、Android `applicationId` 未被改动。
此前它没有测试，且「import 即执行」，无法在临时目录上演练。

**决定**：`evaluateReleaseReadiness({ channel, platform, env, root, runGit })` 接受注入的
环境、根目录与 git 调用，返回失败清单；CLI 只负责解析参数、打印与退出码。补 12 条测试：

| 组 | 覆盖 |
|---|---|
| 材料齐全 | common / android / macos / windows 四个平台各自零失败 |
| 参数 | 缺 `--channel`/`--platform`；`--flag value` 必须成对 |
| 版本与仓库 | tag 不等于 `v<version>`（含 `<missing>`）、checkout 不干净、拿不到 40 位提交号 |
| 客户端密钥 | 三种 service role 变量名逐一拒绝、非 HTTPS URL、非客户端密钥 |
| Android | keystore 文件不可读、密码/别名缺失、指纹不是 64 位十六进制、缺 `applicationIdSuffix = ".debug"` |
| macOS / Windows | 变量逐项缺失、时间戳 URL 非 HTTPS、证书文件不可读 |
| 其他 | 未知平台、开源发行版没有任务台账时跳过台账门禁但其余仍强制 |

**关键设计**：`runGit` 可注入。发布前置里最难测的两条（「提交号必须 40 位」与「checkout 必须
干净」）此前只能靠真实 git 状态碰运气；现在测试直接给定返回值，还能构造「git 命令失败」的分支。

**顺带修正的两处行为**（不是风格调整，是让判据更严格而不是更松）：

1. `new URL()` 抛错时原本会冒泡成未捕获异常（输出成 `Formal release blocked: Invalid URL`），
   现在归入同一条 `must be an HTTPS production endpoint` 失败项；
2. `git rev-parse` / `git status` 失败时原本会以异常终止，现在归入
   `release source commit could not be resolved`，与其它失败项一起列出，便于一次看全。

**结果**：判据自测从 56 条增到 68 条；`npm run test:release-readiness` 接进全量门禁与 CI，
脚本索引同步登记。

---

## ADR-ARCH-070 「判据必须有测试」从约定变成第 10 条判据

**背景**：ADR-ARCH-064 在脚本索引里写下了约定——「判据脚本必须有配套 `.test.mjs`」。之后四批
（066–069）就是照这条约定把 5 条判据补到 68 条测试。但**约定本身没有机器守**：下次有人加一个
`check-foo.mjs` 而不写测试，没有任何东西会拦。

**决定**：新增第 10 条判据 `judge-untested`：

- 对每个 `scripts/check-*.mjs`（排除 `.test.mjs` 自身）检查是否存在同名 `.test.mjs`；
- 没有测试的，必须登记进 `docs/architecture/scripts.md` 的
  `<!-- untested-judges:start -->` 区间**并逐条说明原因**；
- 双向比对：登记了但已经有测试 → 过期条目；登记的名字不是 `check-*.mjs` → 未知条目。

**当前的两条例外**（都是「不是纯判据」）：

| 脚本 | 为什么没有测试 |
|---|---|
| `check-android-kotlin.mjs` | 编译器驱动：本机拼 classpath 直接调 kotlin-compiler-embeddable 编 `:app` 源集，靠「编译是否通过」自证。为它写单测等于再造一套 Gradle 缓存与 SDK 夹具。 |
| `check-bundle-budget.mjs` | 只是 CLI 包装；判据在 `bundle-budget.mjs`，已被 `tests/frontend-contracts.test.mjs` 直接覆盖。 |

**踩坑**：第一版判据把 `check-x.test.mjs` 也当成了「判据脚本」，于是要求 `check-x.test.test.mjs`
——11 条误报一次全出来。修法是过滤 `.test.mjs`，并在注释里写清「测试文件是被测对象，不需要
再有自己的测试」。这类**规则自己咬自己**的错误，只有跑起来才会暴露。

**结果**：`check-architecture` 10 条判据、自测 23 条；判据自测总数 68 条。

---

## ADR-ARCH-071 `scanner/other_tools.rs`（1,838 行）按工具拆成八个文件

**背景**：`scanner/other_tools.rs` 是字面意义上的**堆放场**——文件名叫「其他工具」，里面是八个
互不相干的扫描器：OpenCode 系（312 行）、Marvis（168）、WorkBuddy（354）、QClaw（177）、
Hermes（91）、Trae（184）、ZCode（115 + 两个测试模块）、DeepSeek GUI（285）。改任何一个工具的
解析规则，都要在一堆别人的代码里找位置。

**决定**：`other_tools.rs` → `other_tools/mod.rs`（31 行）+ 八个 `<tool>.rs`。`mod.rs` 只做两件事：
声明子模块、把各子模块的 `pub(crate)` 项再导出。因此
`scanner::other_tools::scan_zcode_db` 等既有路径全部不变（`runner`、`project_index`、
`scanner/fuzz_tests` 都按这些路径调用）。

**为什么这次值得拆**：判据是「文件名说得出职责」。`other_tools` 这个名字本身就是职责缺失的
证据——它不是「其他工具的公共逻辑」，而是「暂时没地方放的八个工具」。拆开后新增一个工具只需
新建一个文件加一行声明。

**踩坑（三处，都是搬移工具的边界问题）**：

1. **首段把原文件的 import 块一起搬走了**，与新的公共 import 重复，一次报 15 个
   「defined multiple times」。修法：首段从「第一个函数」开始，而不是从第 0 行。
2. **片段边界按「下一个起点」而不是「各自算结尾」**：先按锚点算出所有起点（并把上方文档注释
   纳入），再让每段终点等于下一段起点。第一版分别算起点与终点，结果注释被两段抢，出现重叠。
3. **测试模块里的 `super::super::` 深度变了**：`other_tools::zcode::tests` 比原来的
   `other_tools::tests` 深一层，`temp_root` 的路径要变成 `super::super::super::`。

**结果**：最大文件从 1,838 降到 371（workbuddy）；`cargo test` 1724 + 5 + 240、`test:frontend` 335、
clippy `--all-targets` 全绿。

---

## ADR-ARCH-073 逐字重复扫描收尾：网关的锁语义与崩溃恢复各归一处

**背景**：全仓扫「函数体逐字相同」共 16 组。逐组判定后，只有两组是**该合的**（其余是测试夹具、
被阻塞文件、或刻意保留的平行结构）：

| 组 | 判定 |
|---|---|
| `gateway::{probe,routing,routing_health}::lock` | **合**：同一段「忽略中毒状态的取锁」写三遍 |
| `gateway::{agent_config,codex_config}::recover_pending` | **合**：崩溃恢复策略（加锁 → 检查 pending → 恢复）写两遍 |
| 三个告警模块的 `load_state` | **不合**：它们只是对 `private_state::load_json` 的具名薄包装，删除会让每个调用点重复三个常量——按 Deletion Test，删了复杂度只会扩散 |
| 三处 `Recorder`/`RecordingNotifier` | 测试替身，价值低，暂不动 |
| `local_storage_time`（3 份） | 两份所在文件被在途分支占用，等合入后一起处理 |
| `stats_perf_oracle` 与 `commands/mod.rs` 的 6 组 | 等价性基准的刻意副本，见任务池「待确认」 |

**决定**：

1. `gateway/mod.rs` 新增 `pub(super) fn lock<T>(&Mutex<T>) -> MutexGuard<'_, T>`——它定义的是
   **网关的锁语义**（中毒后继续用内部值而不是 panic，因为让正在跑的代理挂掉更糟），归模块根。
   三个子模块改为 `use super::lock;`。
2. `transaction::recover_pending(dir, allowed)` 承载崩溃恢复策略；两个配置写入器各变成一行委托。
   这段是**正确性规则**而不是便利函数：任一处改成「先恢复再检查」或「不加锁」，另一个写入器的
   崩溃恢复就会悄悄失效。

**为什么不把 114 处内联的 `poisoned.into_inner()` 全改掉**：那是同一个惯用法的重复书写，不是
两套实现；其中一部分落在被在途分支占用的文件里。把「网关的锁」收敛到一处已经足够，剩下的
按需在各自模块内演进——批量改写 100+ 调用点的风险远大于收益。

**结果**：`cargo test` 1724 + 5 + 240、`test:frontend` 335、clippy `--all-targets` 全绿。
逐字重复从 16 组降到 13 组（其余 3 组已判定为「不该合」或「被阻塞」）。

---

## ADR-ARCH-074 三套告警的测试替身收成一份，并给文档补「当前状态」一页

**背景**：逐字重复扫描（ADR-ARCH-073）剩下的最后一组是**测试替身**：预算、周期报告、额度三套
告警的测试各自写了一份「记录通知」的 `AlertNotifier` 实现，逐字相同；周期报告还多一份
`FailingNotifier`。

**决定**：

1. `quota::alerts::test_support`（`#[cfg(test)]`）提供 `RecordingNotifier`（带 `notified()` 快照）
   与 `FailingNotifier`；三处测试改为引用它。通知器的语义只有一条——「拿到标题与正文」——
   所以替身也只该有一份：改断言方式时三处一起跟上，而不是各自演化。
2. `docs/architecture/README.md` 新增「当前状态」一页：74 条 ADR、10 条判据、68 条判据自测、
   三份权威清单、最大文件排行、以及**五条已经稳定的不变量**（统计口径、跨端契约、依赖方向、
   状态与配置登记、判据测试覆盖）。新接手的 agent 读这一页就能知道「哪些东西不能碰」。

**顺带的验证补跑**：`npm run check` 的其余步骤（版本一致、release security 68 条、run health
22 条、品牌图标、原生窗口契约 31 条、SQL 容器选择 3 条）逐一补跑，全绿。

**结果**：逐字重复从 16 组降到 12 组，剩下的都是「已判定不该合」或「被在途分支阻塞」。
`cargo test` 1724 + 5 + 240、`test:frontend` 335、clippy `--all-targets` 全绿。

---

## ADR-ARCH-075 Android 的 `LedgerUiLogic.kt` 按语义切成四块，并纠正「本机没有 Android 工具链」

**背景**：`LedgerUiLogic.kt` 1,636 行、92 个顶层 `fun`，按「UI 相关」塞在一起：金额/百分比/Token
格式化、无障碍描述、额度严重度与窗口排序、曲线插值、布局适配、趋势与 scrub。任务池里这条
一直标着「本机无 Android 工具链，只记录不实施」。

**先纠正前提**（这批最重要的发现）：Android 门禁在本机**大部分可跑**。

| 门禁 | 结果 |
|---|---|
| `npm run android:check:offline` | 通过（main 166 + test 93 源文件、86 个测试类） |
| `:app:compileDebugKotlin` | 通过（`ANDROID_HOME=%LOCALAPPDATA%\Android\Sdk`） |
| `testDebugUnitTest` / `lintDebug` / `assembleDebug` | 通过 |
| `:app:validateDebugScreenshotTest` | 失败 29 条——**在未改动的 HEAD 上同样失败**，是环境差异（字体/渲染）而非回归 |

也就是说：**Android 的逻辑重构可以本地验证**，只有像素级截图回归要等 CI 或匹配的渲染环境。

**决定**：按语义切成四块。Kotlin 同包顶层函数之间不需要 import，所以**调用方零改动**——这让
「切文件」成为真正的零风险操作：

| 文件 | 行数 | 职责 |
|---|---|---|
| `LedgerFormatting.kt` | 403 | Token/金额/百分比格式化、无障碍描述、标题折行 |
| `LedgerQuotaLogic.kt` | 352 | 额度严重度分档、供应商与窗口排序/选择 |
| `LedgerChartCurves.kt` | 209 | 单调三次插值、Catmull-Rom、路径构建 |
| `LedgerUiLogic.kt` | 711 | 布局适配、额度卡呈现、趋势与 scrub、筛选 |

**踩坑（两次，同一类）**：拆完先红了 5 条——

1. Kotlin 侧的 `RetiredWordingGuardTest` 把「新叫法必须出现」钉在 `LedgerUiLogic.kt` 一个文件上；
2. 前端契约测试有 **4 条**按路径读 `LedgerUiLogic.kt`（金额千分位、额度条着色、scrub 不造假、
   TalkBack 文案）。

修法统一成「扫集合而不是扫文件」：Kotlin 守卫改扫整个 main 源集；前端契约测试新增
`readAndroidLogicSources()`，把 `Ledger{Formatting,QuotaLogic,ChartCurves,UiLogic}.kt` 拼起来读。
**这是本仓库第五次遇到「源码扫描型测试绑定路径」**——规则已写进 ADR-ARCH-046：搬动被契约测试
读取的源文件后，必须同步改那些测试，且优先改成「扫整个语义集合」。

**结果**：最大 Kotlin 文件从 1,636 降到 711；离线编译、JVM 单测、lint、assemble 全绿。

---

## ADR-ARCH-076 Android 侧两处平行实现：删除 40 参数转发层、密钥创建归一处

**背景**：Android 现在可本地验证（ADR-ARCH-075）后，第一次对 Kotlin 做近似重复扫描（阈值 0.6），
7 对命中里有两对是**真重复**：

| 命中 | 判定 |
|---|---|
| `LedgerDashboardV2Screen` 在 `LedgerDashboardV2Ui.kt` 与 `ui/LedgerDashboardV2Screen.kt` 各有一份 | 前者是 72 行的**参数镜像转发层**（`import … as ModularLedgerDashboardV2Screen`），只有注解与 `@OptIn` 不同 |
| `getOrCreateSecretKey` 在 `DashboardCache`/`SessionStore`/`QuotaCache` 各一份 | 同一段「取或生成 AES-GCM 密钥」，只有别名不同 |
| `summaryToJson` 在 `DashboardCache`/`Models` 各一份（91%） | 缓存编解码的两个方向，暂留（见下） |
| `donutSliceAtOffset` 与 `donutSliceAtOffsetDouble`（78%） | 同一算法两套数值类型，暂留 |
| `count(...)`（`dimensions` 与 `rhythm`，76%）、`LiveText`/`WidgetText`（77%） | 各自领域的同名小函数，暂留 |

**决定**：

1. **删掉转发层**：调用方（`MainActivity`、debug 预览、两个 androidTest 夹具）改为
   `import com.jeidorf.tokenledger.mobile.ui.LedgerDashboardV2Screen`，直接引用实现。
   转发层的唯一理由是「让调用方少写一个 import」，代价是**每加一个参数要改两处 40 参数签名**
   ——按 ADR-ARCH-014 的判据（转发层只保留有契约理由的），它该删。
2. **密钥创建归 `KeystoreAesGcm.getOrCreate(alias)`**。三份实现里还有一处**真实缺陷**：
   `SessionStore` 那份**没有加锁**，并发首次调用可能各生成一把密钥、后写的覆盖前一把，
   用旧密钥加密的数据再也解不开。共享实现带进程级锁；算法（AES/GCM/NoPadding）、用途与
   随机 IV 要求写成常量而不开放给调用方覆盖——安全口径不该被"兼容"放宽。

**结果**：`LedgerDashboardV2Ui.kt` 390 → 317 行（转发层 72 行删除）；三份密钥实现合成一份。
离线 Kotlin 编译（main 167 + test 93）、JVM 单测 86 类、`testDebugUnitTest`、`lintDebug`、
`compileDebugAndroidTestKotlin` 全绿。

---

## ADR-ARCH-077 `LedgerUiLogic.kt` 二拆：额度卡文案、趋势与 scrub、图表几何各自成文件

**背景**：ADR-ARCH-075 之后 `LedgerUiLogic.kt` 仍有 711 行，装着三类互不相干的东西：额度卡的
文案与状态（谁先显示是 `LedgerQuotaLogic.kt` 的事）、趋势与 scrub 的判定、图表命中几何。

**决定**：再切成三块，`LedgerUiLogic.kt` 只留「应用外观枚举 + 布局适配」（90 行）：

| 文件 | 行数 | 职责 |
|---|---|---|
| `LedgerQuotaCardLogic.kt` | 209 | 一张额度卡上写什么：状态、标题、窗口行、时间戳、引导文案、金额 |
| `LedgerTrendLogic.kt` | 288 | 口径文案、表格行、缺失态说明、scrub 读数 |
| `LedgerChartGeometry.kt` | 160 | 热力格命中、环形扇区命中、tooltip 贴边、桶切分（纯几何） |
| `LedgerUiLogic.kt` | 90 | `LedgerAppearance` / `TokenDisplayMode` 与布局适配 |

**踩坑（又是「测试绑定实现细节」，但这次抓到两处更隐蔽的）**：

1. `RetiredWordingGuardTest` 的豁免表按**文件**写（`"LedgerUiLogic.kt" to setOf("次请求")`），
   文案一搬家豁免就失效。改成**按词条**豁免——豁免的理由是语义（额度单位「次请求」本来就是
   请求次数），与它住在哪个文件无关。
2. `LedgerM2RemediationChallengeTest` 用**反射**读 `LedgerUiLogicKt` 的私有正则常量（18 处）。
   搬家后 facade 类名变了，18 条断言一起红。改成把四个正则声明为 `internal` 并直接引用——
   反射取私有常量本身就是「测试依赖文件布局」的最强形式，一次搬家就碎。

**顺带**：前端契约测试的 `readAndroidLogicSources()` 也从固定清单改成读 `Ledger*.kt` 全集，
下次再拆不会假失败。

**结果**：`Ledger*.kt` 现在是 9 个文件、最大 403 行（`LedgerFormatting.kt`），职责一目了然。
离线 Kotlin 编译（main 170 + test 93）、JVM 单测 86 类、`testDebugUnitTest`、`lintDebug`、
`test:frontend` 335 全绿。

---

## ADR-ARCH-078 环境屏的额度组件独立成 `V2AmbientQuotaComponents.kt`

**背景**：`ui/ambient/V2AmbientComponents.kt` 1,278 行、约 20 个 composable，混着三类互不相干的
东西：token 块与节奏图、**额度环形/聚合簇/面板/行/进度轨/新鲜度/条卡**、以及对比表、水印、
通用规则线。改「额度在环境屏上长什么样」要在别人的组件之间翻找。

**决定**：把 7 个额度组件搬到 `V2AmbientQuotaComponents.kt`（678 行），原文件剩 726 行
（token 块、节奏图、对比表、水印与通用规则线）。同包 `internal` 组件之间不需要 import，
调用方零改动。

**踩坑**：

1. **按函数名抓块的脚本不可靠**：参数默认值是 lambda 时，行尾的 `{` 会被当成函数体开头，
   花括号计数仍然平衡、却把下一个函数包进了上一个，编译报 16 条
   「modifier 'internal' is not applicable to 'local function'」。改为**先按函数名算出区间、
   再按区间搬**（三段连续区间），一次通过。
2. **又一条按路径扫描的守卫**：`QuotaWindowConsistencyTest` 的 `wiring` 表写死了
   `ui/ambient/V2AmbientComponents.kt` 必须出现 `presentation.availablePercent`。跟着搬家改路径，
   断言内容不变。

**结果**：`ui/ambient/` 现在 7 个文件、最大 726 行，每个文件对应一类环境屏内容。离线 Kotlin
编译（main 171 + test 93）、JVM 单测 86 类、`testDebugUnitTest`、`lintDebug`、`test:frontend` 335 全绿。

---

## ADR-ARCH-079 缓存的 summary/history 编码器改为复用 `StatsJson`

**背景**：Kotlin 近似重复扫描里有一对 91% 的命中：`DashboardSnapshotJson.summaryToJson`
（缓存格式）与 `StatsJson.summaryToJson`（IPC 格式）——两份实现的**逐字相同**，只有注释措辞和
`cacheSavingsToJson` 的调用前缀不同。`historyToJson` 同样是两份。

**为什么这是缺陷而不是巧合**：两者编码的是**同一个领域类型**（`Summary`、`LogHistoryItem`），
字段名也相同。缓存把「刚从 IPC 收到的 stats」原样存下来，所以两份编码器必须永远一致——
而两份实现意味着：给 `Summary` 加一个字段时，只改 IPC 那份，缓存就会**静默丢掉该字段**，
表现为「刷新后有值、重启后归零」。`DashboardSnapshotJson` 早就在调用
`StatsJson.cacheSavingsToJson`，说明共用本来就是设计意图。

**决定**：删掉 `DashboardSnapshotJson` 里的 `summaryToJson` / `historyToJson`，调用点改为
`StatsJson.summaryToJson(...)` / `StatsJson.historyToJson(...)`。缓存格式因此与 IPC 共用同一份
字段定义；`DashboardSnapshotJson` 保留自己的 `statsToJson`/`toolToJson`/`modelToJson`/
`trendToJson`/`metaToJson`——缓存存的是比 IPC 更完整的 `StatsData` 形状，这些没有对应实现。

**结果**：Android 侧逐字重复只剩「已判定不该合」的几组（`donutSliceAtOffset` 两套数值类型、
`dimensions`/`rhythm` 各自的 `count`、`LiveText`/`WidgetText`）。离线 Kotlin 编译（main 171 +
test 93）、JVM 单测 86 类、`testDebugUnitTest` 全绿。

---

## ADR-ARCH-080 网关内容采样拆成「捕获 / 流式 / 脱敏」三个单向模块

**背景**：`gateway/content_capture.rs` 2,065 行，混着三件事：SSE 流式累积、整体正文捕获、
JSON 脱敏原语。

**决定**：`content_stream.rs`（841 行，SSE 上限 + `StreamAccumulator` + 协议识别与渲染）、
`content_capture.rs`（780 行，对外入口 `sanitize_body` / `ContentCapture`）、
`content_sanitize.rs`（475 行，`JsonSink` + 递归脱敏 + 附件/媒体类型判定 + `sanitize_argument`）。

**为什么是三个而不是两个**：第一版按「捕获 / 流式」拆开后，两个模块**互相引用**——捕获用流式的
累积器，流式用捕获的 `sanitize_argument`（进而用 `JsonSink`）。把脱敏原语单独成模块后依赖变成
单向：`capture → {stream, sanitize}`、`stream → sanitize`。两模块互引是 Rust 允许、架构原则不
允许的形态，也是「拆分时最容易悄悄制造」的耦合。

**踩坑（脱敏原语搬移的连锁）**：脱敏簇被正文捕获与流式两边共用，连带搬走的东西比预想多——
`JsonSink` 的字段/方法可见性、`payload_size`（原本留在捕获侧）、以及三个提示文案常量
（`NONSTREAM_INVALID` / `SANITIZE_OVERSIZE` / `STREAM_OVERSIZE`，两边都用）。另外两段文档注释
因为切割点落在函数行而不是注释行，留在了原文件变成孤立 doc comment（clippy 直接报
`empty lines after doc comment`）——搬完要把注释一起补到新位置。

**结果**：capture 2,065 → 780；三个模块都 <900 行。`cargo check --tests` 0 error 0 warning、
clippy `--all-targets -D warnings`、fmt、`cargo test`（1724 + 5 + 240）全绿。

---

## ADR-ARCH-081 `SharePosterRenderer.kt` 拆出画布原语、文案格式化与版面几何

**背景**：948 行里，除五个版式主体还塞着三类与「画」无关的东西。

**决定**：`SharePosterCanvasPrimitives.kt`（50 行：五版式共用色板、Lucide 路径、两色插值）、
`SharePosterCopyFormatting.kt`（27 行：金额与小票标签）、`SharePosterLayoutMetrics.kt`（60 行：
下缘丝带、字形计数、记分卡趋势点、等距左边距）、原文件 829 行（`Paint` 状态与五个版式主体）。

**刻意留下的**：所有绘图原语（`resetPaint`/`text`/`rule`/`circle`/`roundRect`…）与五个版式主体
都读写同一个 `Paint` 实例。抽成 `Canvas.xxx(...)` 会改数百个调用点——那已经不是「搬文件」而是
「改设计」，且会牺牲可读性。**行的归属由「共享什么状态」决定，不由行数决定。**

**测试跟进**：两条契约测试按路径读这个文件——海报艺术色豁免扩到画布原语文件；金额格式化改为读
`SharePoster*.kt` 全集，下次再拆不假失败。

**结果**：最大文件 948 → 829；离线 Kotlin 编译（main 174 + test 93）、86 个 JVM 测试类、
`testDebugUnitTest`、`lintDebug`、`test:frontend` 335 全绿。

---

## ADR-ARCH-082 并行子代理：两条审计入库、两条代码改动由子代理完成

**背景**：这批第一次用并行子代理（2 个 worker + 2 个 scout，模型限定在 DeepSeek Flash 与
GPT-6 Luna 之间）。目的是验证「同一 worktree 内按文件域分工」是否可安全加速。

**做法与结果**：

| 角色 | 任务 | 结果 |
|---|---|---|
| worker（Flash） | Android `SharePosterRenderer.kt` 拆分 | 完成，`android:check:offline` 自验通过（ADR-ARCH-081） |
| worker（Luna） | Rust `content_capture.rs` 机制拆分 | 完成，`cargo check/clippy/fmt` 自验通过（ADR-ARCH-080 前两模块） |
| scout（Luna） | `commands/mod.rs` 拆分方案 | 产出可执行方案，落盘 [`commands-split-plan.md`](commands-split-plan.md) |
| scout（Flash） | 前端剩余熵审计 | 产出 8 项带行号的清单，落盘 `backlog.md`「前端待治理」 |

**复审发现的两件事（都靠人工复查，子代理不会自己报）**：

1. **Rust worker 的拆法制造了双向依赖**（capture ↔ stream）。子代理在报告里诚实写了「两模块间
   存在这项共享依赖」，但它按「能编译通过」验收——编译当然通过。**架构判据（单向依赖）必须由
   主控复核**，我据此追加第三个模块 `content_sanitize`。
2. **两条契约测试因文件搬家而假失败**（海报艺术色豁免、金额格式化路径）。子代理按约定不跑
   `test:frontend`，这类失败只能由主控跑全量时发现——**分工时必须把「谁跑跨域门禁」说清**。

**分工规则（沉淀）**：

- **文件域互斥**：两个 worker 不得碰同一个包/目录；同一语言的重构建（cargo、Gradle）不能并行。
- **子代理只跑本域快验**（`android:check:offline`、`cargo check --tests`），跨域门禁（`cargo test`、
  `test:frontend`、Gradle、`npm run check`）由主控串行跑。
- **架构判据不复核不可信**：合并前主控必须自己看依赖方向、可见性、是否留下孤立注释。
- **scout 的产出必须落盘**，否则等于没做（本批两篇都进了仓库）。

---

## ADR-ARCH-083 自定义范围校验收成一份：UI 与契约层不再各一套

**背景**：自定义范围的合法性有两条路径。契约层 `normalizeCustomBounds` 校验缺失/格式/顺序/≤731 天，
错误文案是中文常量；UI 层 `RangeControls.validateCustomRangeInput` 复写同一组规则，**多一条「不得晚于
今天」**，文案走 i18n。结果：同一天范围在一次调用里合法、在另一条里非法，而英文界面必然漏中文。

**决定**：契约层导出 `validateCustomRange({start,end,todayIso})` 返回**错误码**
（`missing|format|order|future|too-long`），中文映射保留给非 UI 调用方；`RangeControls` 只做
「错误码 → i18n key → 文案」。用户可见文案逐字不变；「今天」用既有 `localDateKey()`（ADR-ARCH-026：
公历日算术只有一份），不新拼日历日。

**唯一的行为差异**（也是目的）：契约层现在也拒绝晚于今天的范围。UI 早就在拦，所以不存在用户可达的
合法路径；但**这是行为变更**，必须写在这里而不是当成纯重构。

**结果**：`typecheck`、`eslint`、`vitest` 2256、`test:frontend` 335 全绿。

---

## ADR-ARCH-084 时间戳本地化与 60 秒时钟各收成一处

**背景**：时间戳本地化有六份各自 `new Intl.DateTimeFormat`（明细表、实体面板、额度重置/读数/来源
截至），60 秒 tick 有四份各自 `setInterval`。两处都是「同一语义多份实现」，改一处不会同步其余
——而时间格式的差异只在「少一个零 / 多一个空格 / 差一秒」时才被看见。

**决定**：

1. `format.ts` 提供 `formatLocalDateTime(value, lang, preset, fallback)` 与六条预设
   （`full`/`compact`/`minute`/`weekdayTime`/`monthDayTime`/`monthDayTime24`）。每条预设都是既有
   调用点原选项**逐字搬运**；默认值保持旧签名行为（既有五个调用方一行不改）。`Intl` 实例按
   `locale + 选项` 缓存——格式化发生在每行明细、每张额度卡上。
2. `hooks/useNowTick(ms)`：可见才走表，转可见时立即对齐，卸载清理；`QuotaHighlights` 与
   `QuotaPanel` 改用它。

**刻意不合并**：`monthDayTime` 与 `monthDayTime24` 只差 `hour12`，en-US 下分别是 `04:05 PM` 与
`16:05`——两处界面确实显示不同，**不为了形式统一改文案**。

**「输出逐字相同」的两道证据**（这类纯搬运最需要证明的就是它）：① 一次性的重构前后全量 diff
（7 个时刻 × zh/en × 6 预设 + 非法值 + 空值 + `formatReset` 的 7 个分支，diff 为空）；② 进仓库的
oracle 用例（把旧实现抄成参照实现，同进程同时区逐字符 `toBe`，期望值由 `Intl` 现算因此不依赖跑测
机器时区）。

**刻意没改**：`WidgetView`（在途分支占用）、`QuotaSection` 的 30 秒 tick（与 `invoke` 清理同 effect，
拆开要动副作用路径）、`LiveWallpaperView`（固定 `zh-CN`，单列待定）。

---

## ADR-ARCH-085 三处「存在即通过」的断言换成能定位到字段的写法

**背景**：`WidgetView.test.tsx` 三处 `expect(screen.getAllByText('—').length).toBeGreaterThan(0)`
——页面任意破折号都能过，无法证明是「未知费用没伪装成 0」；`costProfile.test.ts` 的
`expect(PARSER_SOURCE).toBeTruthy()` 永远成立；`statsQuery.test.ts` 的 `not.toThrow()` 没有断言形状。
这三处正好覆盖「未知不得存成 0」这条铁律。

**决定与**方法**：改为定位具体容器/字段（`.wl-hero-cost` 等）、断言完整导出签名、断言解析后的
关键字段。**每处都用「临时改坏实现 → 看到红 → 恢复」证明断言真的有效**——这是判断断言是否有效的
最低成本方法。其中 `costProfile` 首次的较宽断言（只查导出名）仍然通过，因此才改成完整签名。

**结果**：三个文件 200 条用例全绿，生产代码最终无改动（`git status` 仅含测试文件）。

---

## ADR-ARCH-086 并行子代理第二轮：把「跨域门禁」明确交给主控

**背景**：第二轮并行（3 worker + 1 scout，模型限定 DeepSeek Flash / GPT-6 Luna）跑前端三项治理
与安卓拆分方案。

**结果**：三项代码治理（ADR-ARCH-083/084/085）全部完成并自验；scout 产出
[`android-split-plan.md`](android-split-plan.md)。

**这一轮暴露的两个新问题**：

1. **跨 worker 干扰**：worker B 建了临时用例 `timestampCapture.tmp.test.ts` 做 before/after 取证，
   而 worker A 在同一时刻跑 `npm run typecheck` 直接红（临时文件用了 Node 类型）。子代理各自「自验
   通过」，但**验证是共享环境的**。规则补充：临时文件必须放在 `tmp-*` 目录并**在自验前删除**；
   或者用只读分析代替「造临时用例取证」。
2. **契约测试按签名钉死**：`formatLocalDateTime` 加参数后，`frontend-contracts.test.mjs` 里
   `export function formatLocalDateTime(value: string | Date)` 的断言立刻红。改成「断言 full 预设仍带
   年月日与秒」——**断言行为而不是签名**，与 ADR-ARCH-046/077 同一条原则。

**沉淀**（合并进 ADR-ARCH-082 的规则表）：文件域互斥、子代理只跑本域快验、跨域门禁由主控串行跑、
架构判据人工复核、**临时取证文件必须自清**、**契约测试断言行为而非签名**。

---

## ADR-ARCH-087 自定义范围判等收进契约层

**背景**：`sameCustomRange` 在 `useStats`、`DashboardTab`（叫 `sameBounds`）、`BehaviorAnalysisView`
各写一份。三份目前等价，但 `null` 的处理写法不同（早退 vs 可选链）。

**决定**：契约层导出 `sameCustomRange(left, right)`；三处改为 import，`sameBounds` 这个同义异名一并删除。
补三条判据：两端相同、都没选（`null/null` 视为相同）、一边有一边没有。

**为什么值得**：它决定「范围切换时是否复用屏幕上那一帧」。一次手滑改成 `left?.start === right?.start ||
!left`，就会让「从自定义切回预设」保留旧帧——而这类 bug 只在用户连续切范围时出现。判等归契约层，
三处只 import。

---

## ADR-ARCH-088～090 安卓三个大文件按语义切分（1,195 + 1,033 + 906 行）

**统一原则**（承 ADR-ARCH-075/077/078）：**同包顶层声明之间不需要 import**，所以「按语义切文件」
是零调用点改动的操作；把东西搬进子包才需要付 import 与可见性的账（`Models.kt` 符号约 121 行
import / 45 文件，`QuotaSnapshots.kt` 约 131 行 / 40 文件）。

| 文件 | 结果 | 保留在原文件的部分与理由 |
|---|---|---|
| `widget/TokenLedgerWidget.kt` | 906 → 230 + 模式卡 363 / 卡片行 224 / 图形 163 / 原语 160 | Glance 入口与 `WidgetBody`（尺寸预算 + 分派是一个原子）；`faintArgb`/`providerAccentColor`（两条前端契约测试按文件名 + 原文锚定） |
| `QuotaSnapshots.kt` | 1,033 → 578 + 契约 210 / 标签 206 / 展示裁决 118 | `QuotaSnapshotJson` 的 20 个私有校验原语与 4 个字段白名单是 `quota-provider-v1` 的防线；`QuotaTransportSnapshot` 与解析器互相引用，**必须同包** |
| `Models.kt` | 1,195 → 825 + 契约 424 | `object StatsJson`（685 行）本身就是「看板 JSON 的解析与编码器」；5 处 `StatsJson::x` 方法引用把门面性写进编译期 |

**实测撞上的两个坑（都记进 `android-split-plan.md`）**：

1. **按「连续区间」搬会把区间里的东西一起带走**：`usage_dimensions_publish` 的三段切分带走了
   区间内的 trait 与辅助函数，导致 mod.rs 反过来找不到它们、兄弟模块之间又互相引用。教训：
   **一次只切一个目标文件并立刻编译**，不要一次切三段；切完先看「谁引用了我」再动导入。
2. **同包私有扩展函数是隐式命名空间**：`Models.kt` 的 `putNullable`/`requiredString` 与
   `QueryContract.kt`、`SupabaseGateway.kt` 各有一份同名但语义不同的实现，提成 `internal` 后
   调用点立刻 `overload resolution ambiguity`。搬动前必须先 `grep` 同包同名函数。

**功能卡壳的记录**：本批第一个子代理在「按名称抓块」上失败（参数默认值是 lambda 时，行尾的 `{`
会被当成函数体开头），我改为「以声明行为锚、向上吞注解、按下一锚点定尾」，一次通过。

---

## ADR-ARCH-091 `usage_dimensions_publish` 的测试外迁

`mod.rs` 2,501 行里 1,102 行是内联测试（44%）。按 ADR-ARCH-050/051 外迁到 `tests.rs`，
`mod.rs` 2,501 → 1,399 行，测试一行未改（子模块仍可访问父模块私有项）。

---

## ADR-ARCH-092 前端失败上报收成一处

**背景**：同一类失败有三种可见性——有的走 toast、有的只写 `console`、有的 `catch(() => {})` 还让
界面显示旧值。用户与支持人员都无法判断「数据不可得」还是「操作没生效」。

**决定**：新增 `utils/reportError.ts`，把 unknown 归一成 `{ message, context }`（复用 `errorText`
的口径），开发构建下统一 `console.warn('[context]', cause)`。**不引入全局 toast**——用户可见通道
仍是各 hook 自己的 error 状态；统一的是「错误文本怎么整理」，不是「弹在哪」。

七个 hook 与 `shareCardRenderer` 改为调用它；两处会误导界面状态的静默 catch（`useAlertWebhooks`
测试后刷新、`useBudget` 状态监听）改为「记录诊断 + 保留原状态语义」，并在注释里写明为什么不能静默。

**契约测试的写法**：扫描失败那条断言原本钉死单个表达式 `t('statsMsg.scanFailed', { error: String(err) })`，
改造后改为断言「经 reportError 归一 + 文案模板不变」。**断言行为与文案，不钉实现形状**——与
ADR-ARCH-046/077 同一条原则。

---

## ADR-ARCH-093 两个大文件的测试外迁用 `#[path]` 而非改目录形态

`settings.rs`（1,909 行，测试 932）与 `gateway/routing.rs`（1,943 行，测试 749）的测试外迁，
目标文件与源文件同级，因此用 `#[cfg(test)] #[path = "settings_tests.rs"] mod tests;`。

**为什么不把 `settings.rs` 改成 `settings/mod.rs`**：`mod tests;` 默认去 `<模块名>/tests.rs` 找，
改目录形态能省掉 `#[path]`，但会移动文件路径——而本仓库有多处按路径读源码的契约测试，以及
`include_str!` 与既有的 `#[path]` 使用者（ADR-ARCH-053）。为省一个属性付这个代价不划算。

**踩到的坑**：按 `{`/`}` 计数找模块末尾会算错——`format!("{error}")` 里的花括号不是块边界，
第一次切出来少一行、编译报「unexpected closing delimiter」。可靠判据是**测试模块是文件最后一项**：
取到 EOF、去掉收尾大括号即可。

---

## ADR-ARCH-094 `quota_sync` 先切边界最清楚的两块

`quota_sync/mod.rs` 2,825 行混着五件事：协调器状态机、校验、投影编码、绑定与缓存落盘、
启用/停止/回滚生命周期。一次切五块会重演「按连续区间搬会带走区间内一切」的连环错误
（ADR-ARCH-088～090 的教训），所以**先切两块边界最清楚的**：

| 文件 | 行数 | 内容 | 为什么是它 |
|---|---|---|---|
| `projection.rs` | 409 | 本机额度 → 云端投影，含上行白名单与下行校验 | 上行与下行必须同步演进，放同一文件才看得见 |
| `persistence.rs` | 225 | 绑定与远端缓存落盘、从 RPC 响应重建 | 共同约束一句话能写完：读失败降级 `None`，写失败必须抛 |

`mod.rs` 2,825 → 2,246。`provider_key`/`validate_provider_states` 被两边共用，归 `projection`，
`persistence` 的导入改指——这是唯一一处跨文件调整，也说明**共用辅助函数的归属要在切第一刀前想清楚**。

剩余三块（协调器状态机、启用/停止/回滚、校验）留待后续批次，各自单独一刀。

---

## ADR-ARCH-095 「可见才轮询」只收形状相同的三处

**先调查再动手**：`src/` 下「定时器 + 可见性判断」共 21 处，逐处分类后只有 3 处形状真正相同
（固定间隔 + 同一门控 + 挂载先读一次 + 同一清理）；其余 16 处各有额外语义——tick 内节流、
多一个 focus 触发器、间隔随状态变、`setTimeout` 链、debounce reconciler、停表-启表时钟、
门控来源不是文档可见性。

**决定**：新增 `hooks/useVisiblePoll(read, { intervalMs, enabled, immediate })`，只迁这 3 处。
硬把 16 处合进来要往参数表里加 `force`、`onFocus`、动态间隔、debounce、取消控制——那就不是
「只差读函数和间隔」了，是把 16 种语义塞进一个函数。

**一处刻意的行为变化**：这三处原本没有 `visibilitychange` 监听，迁移后回到窗口会立刻补读一次。
三处读的都是本机 Tauri 命令，代价可忽略，且与 `useBudget`/`usePeriodReport`/`useQuota` 的既有
做法一致。写进 hook 的 JSDoc，不藏在提交信息里。

**这条 ADR 的方法论价值**：「先调查、把不合的写清楚为什么不合」本身就是交付物。审计报告里
16 条「不改」的差异清单，比强行统一的 16 处更有用——下一个想动手的人能直接看到边界。

---

## ADR-ARCH-096 规则与文案移出组件：搬出去之后才写得出边界用例

两处「规则住在组件里」：

| 从 | 到 | 内容 |
|---|---|---|
| `EntityDashboardModal.tsx`（81 行私有函数） | `utils/entityComparability.ts` | `sameStringSet`、`sameCostQueryScope`、`sameFreshnessWindow` |
| 同上 | `utils/civilDate.ts` | `civilDateInZone` |
| `DashboardTab.tsx` | `utils/heldRangeNotice.ts` | `heldRangeNoticeCopy` |

**为什么 `civilDateInZone` 归 `civilDate.ts`**：它就是「某时区里的公历日」，与那里既有的
UTC 日切函数（`civilDayFromValue`/`monthBounds`/`weekBounds`）是同一类概念的两种口径。
放在一起才看得出区别——分开放，下一个人会以为仓库里只有一种日切。

**为什么 `heldRangeNoticeCopy` 要搬**：它被明细页（`BehaviorAnalysisView`）跨页 import，
组件文件之间的 import 会把两个页面的模块图连起来。

**这批的真正价值不是行数**：这些判定的错误后果是「界面照常显示一个精确到小数点后的百分比」，
用户无从发现分子分母对不上，所以它们此前只在组件集成测试里被间接覆盖。搬到 utils 后可以直接
写 8 条单元测试，其中两条是**搬出来才发现的边界**：

1. 「只有一侧被收窄」也要拦下——单向判定（只检查实体一侧没被额外收窄）在「全局反而被收窄」
   时漏掉，那时分子分母同样不可比。
2. 「相差 2 分钟但在查询时区跨了午夜」必须判不可比，而**同一对时间戳在 UTC 下是可比**。
   这条证明判定确实按查询时区算，而不是拿时间差糊过去。

写第二条时第一版参数取错（用了 30 分钟差，超过 5 分钟阈值，失败在时间差而不是日期上）——
**一个看似通过的边界用例，可能测的根本不是你想测的那条规则**。

---

## ADR-ARCH-097 大文件的测试外迁已成套路：`#[path]` + 「模块是文件最后一项」

`widget_window.rs` 1,810 → 1,285（测试 527 行外迁）。到这一批，测试外迁已经是固定动作：

1. 判据：测试占比接近或超过三成（ADR-ARCH-050/051 的 50% 是上限，不是门槛）；
2. 形态：同级 `<模块>_tests.rs` + `#[cfg(test)] #[path = "..."] mod tests;`（ADR-ARCH-093）；
3. 切法：**测试模块是文件最后一项**——取到 EOF、去掉收尾大括号（按花括号计数会算错）；
4. `use super::*` 原样保留，测试一行不改；
5. 搬完跑 `test:frontend`（ADR-ARCH-046）。

价值不在行数，在于「生产代码与它的测试不再共处一个滚动视口」——读生产代码时不会被 500 行
夹具打断，改测试时也不会顺手改到生产代码。

---

## ADR-ARCH-098 `quota/claude.rs` 按「排查路径」而不是按「调用关系」切

`claude.rs` 2,208 行切出 `claude_cli.rs`（535 行）。判据不是「谁调用谁」（两边互相调用），
而是**出错时的表现不同**：

| 一半 | 错误表现 | 排查手段 |
|---|---|---|
| CLI 发现与 PTY 抓取（`claude_cli.rs`） | 找不到 / 起不来 / 卡住 | 看候选路径、看进程、看超时 |
| 文本解析与信封合成（`claude.rs`） | 读出来的数不对 | 喂一段文本、看解析结果 |

**`claude.rs` 用 `pub(crate) use super::claude_cli::*` 再导出**，保持 `quota::claude::*` 的既有
表面——测试与 `detect.rs` 都按这个路径取用，不用跟着改。这是「搬家但不动门牌」的做法：
模块内部重组，模块对外的名字不变。

**契约测试第 7 次同类修正**：`frontend-contracts.test.mjs` 里那条 PTY 契约硬编码读
`quota/mod.rs` + `quota/claude.rs`，这次搬动立刻假失败。新增 `readQuotaBackendSources()`
递归读 `quota/` 下全部 `.rs`。**这条规则已经重复到第 7 次**：凡是被契约测试按路径读的目录，
断言就该扫目录，不该写清单。

---

## ADR-ARCH-099 按资源拆 hook：先列归属表，只搬互不共享的

`QuotaSection.tsx` 1,188 行 / 21 个 `useState` / 9 个 `useEffect` 管四摊资源。做法不是「按代码
位置切块」，而是：

1. **先列归属表**：每个 state 属于哪摊、谁读、谁写、有没有跨摊共享；
2. **只搬互不共享的**（21 个 state 里搬走 20 个）；
3. 共享点单列或保留：`activeQuotaRead`（Claude/Antigravity 共用）单列 37 行 hook；
   `now`（5 处读）留在组件；快照 busy 与端点行 `disabled` 的交叉只在渲染期只读拼装。

**三个「不拆」的理由都要写出来**，否则下一个人会以为是漏了：

- `now`：现有 `useNowTick` 在标签页隐藏时停表，直接复用会改变「相对时间文案何时停止更新」
  ——这是可见行为变化，不属于熵治理；
- `activeQuotaRead`：塞进任一来源 hook 都会造成隐式共享；
- 快照 busy ↔ 端点行 `disabled`：合并成一个「大额度 hook」会让两摊重新耦合。

结果：组件 1,188 → 896，剩 1 个 `useState`；文案、可用性、请求次数、i18n 调用方式均未变，
组件现有 34 条测试一条未改全部通过。新增 36 条 hook 测试，其中三条是组件测试覆盖不到的角度
（在途重复点击只发一次请求、抛错也释放动作锁、结束后焦点回到原触发按钮）。

---

## ADR-ARCH-100 按「面对谁」切模块，以及「扫集合」的代价

`quota/custom.rs` 1,822 → `custom.rs` 1,446 + `custom_response.rs` 402。判据是**面对谁**：

| 一半 | 面对 | 内容 |
|---|---|---|
| `custom.rs` | 用户与本机 | 端点增删改、系统钥匙串里的 API key、限流状态 |
| `custom_response.rs` | 别人写的接口 | 字段可能缺、可能是字符串也可能是数字、单位可能写 `%` 也可能写 `0.42` |

**所有宽容只在这一层**。端点管理那半边不该知道响应的形状，否则「接口字段变了」会变成
「配置页读不出来」。

### 两个模块互相引用时，先判断是「切错」还是「只是命名同源」

这次切完两边互相引用：解析要用 `last_good_file_name`（配置文件命名），管理要用
`parse_quota_response`。Rust 允许模块环，所以能编译，但**环是「切错了」的信号**，必须看一眼。

检查结论：不是切错。一边是「解析出的信封怎么落盘」，一边是「端点配置长什么样」，共同点只有
配置文件命名。再拆一个「文件命名」第三方模块，会让「改一个文件名要动三个文件」——比环更糟。
于是保留环，并把理由写在这里。

### 「扫集合」的代价：锚点必须全局唯一（补充 ADR-ARCH-033）

契约测试改成扫整个目录后，这条立刻暴露：

```js
between(backend, 'fn view_for(', 'fn list_views(')   // ← 撞上 balance/mod.rs 的同名函数
```

拼接后的文本里 `fn view_for(` 出现两次，`between` 取到了 `balance` 的那一份，于是
`doesNotMatch(/load_api_key|credential_entry|decode_bound_key/)` 报红——**断言其实在测另一个模块**。

规则：**扫集合之后，`between`/`tailFrom`/`section` 的锚点必须带签名或限定词，不能只用一个
函数名**。这是 ADR-ARCH-033「锚点用结构不用巧合」在「多文件拼接」场景下的加强版。

---

## ADR-ARCH-101 兼容性约束密集的代码值得单独一屏

`local_backup/mod.rs` 1,701 → 1,383 + `bundle.rs` 355。切分判据不是行数，而是
**「这半边承载了所有跨版本兼容承诺」**：

| 约束 | 违反的后果 |
|---|---|
| 表用「列名 + 行」而非结构体 | 新版本的额外列会在旧版本保存时被丢掉 |
| `Bundle` 每个字段 `#[serde(default)]` | 缺字段变成「文件损坏」，老备份全读不出来 |
| 字节上限在**解密前**检查 | 恶意备份可以先撑爆内存再报错 |

这三条放一屏，改动时看得见；散在 1,700 行里，改的人只会看到自己那一屏。

**配套的机械教训**（都是以前踩过的，这次一次过是因为逐条照着做）：

1. 切点不能落在 `#[derive]` 与结构体之间——会留下悬空属性，编译报
   `expected item after attributes`。切点要选在「完整项的边界」。
2. 兄弟模块用 `super::` 取走的私有项，搬走后必须提成 `pub(super)`，否则
   `use xxx::*` 的 glob 带不出来（glob 只导入可见项）。
3. 测试里的 `seal::` 这类「模块别名」引用，要在原模块保留一条
   `pub(crate) use ... as seal`，否则测试跟着碎。

---

## ADR-ARCH-102 格式层与策略层分开；`#[path]` 复用的父文件子模块必须显式带 `#[path]`

`gateway/agent_config.rs` 1,767 → 1,476 + `agent_config/format.rs` 317。判据是**格式与策略分开**：

| 层 | 知道什么 | 不知道什么 |
|---|---|---|
| `format.rs` | `.env`/TOML/YAML/JSONC 怎么解析与回写，怎么保留注释与引号风格 | 哪些键归 TokenLedger 管 |
| `agent_config.rs` | 受管键、快照/预览/应用、备份清单 | 文件是 TOML 还是 YAML |

**一条关键区别写在 `format.rs` 的文件头**：读不到的文件返回 `Ok(None)`，读得到但解析失败才是
`Err`。这是「用户没装这个工具」与「用户装了但配置写坏了」的分界——混在一起会把前者报成错误，
于是界面上每个没装的工具都亮红灯。

### 第 8 次同类踩坑：`#[path]` 复用的父文件

`src-tauri/tests/quota_parser.rs` 用 `#[path = "../src/gateway/agent_config.rs"]` 直接包含这个文件。
因此新子模块**必须**写成 `#[path = "agent_config/format.rs"] mod format;`（与既有的
`jsonc`/`preview`/`transaction` 一致）；只写 `mod format;` 时，`mod` 相对于**包含者**的位置解析，
集成测试立刻找不到文件。

**规则**（ADR-ARCH-053 的加强版）：凡是被 `#[path]` 复用的父文件，它的每个子模块声明都必须
显式带 `#[path]`。判断方法：`grep '#\[path.*<文件名>' src-tauri/tests` 有命中就按这条办。

---

## ADR-ARCH-103 切分检查清单（四次切分踩坑的合并版）

到这一批，`mod.rs` 类的大文件切分已经做了二十余次。把踩过的坑收成一份**切前/切后检查清单**，
每次照做即可一次过——ADR-101/102 的教训都在这里：

### 切前

1. **切点选在「完整项的边界」**：不能落在 `#[derive]`/`///` 与紧随其后的项之间，
   否则留下悬空属性（编译报 `expected item after attributes`）。已犯 2 次。
2. **`grep '#\[tauri::command\]'` 与 `generate_handler!`**：命令壳必须留在模块根，
   `lib.rs` 按 `模块::<command>` 找。已犯 1 次。
3. **`grep '#\[path.*<文件名>' src-tauri/tests`**：命中就说明父文件被 `#[path]` 复用，
   新子模块必须显式带 `#[path]`（ADR-102）。已犯 1 次。
4. **找出「两半都要用的助手」**：被切区间里常混着另一侧也要的函数。决定它跟哪一半走，
   另一侧从新模块取（`pub(crate) use`）。已犯 1 次（重复定义）。

### 切后

5. **`cargo check --tests`** 会暴露可见性问题：兄弟模块 `super::` 取走的私有项要提成
   `pub(super)` 才被 glob 导入带出来。
6. **单独跑一次 `clippy --all-targets`**：内联测试的 `use super::*` 会让「生产代码不用但
   测试要用」的导入看起来未使用，`cargo fix` 会把它删掉，然后测试编译失败。已犯 2 次。
7. **`npm run test:frontend`**：凡是被契约测试按路径读的目录，搬动必然假失败；
   断言要扫目录（ADR-098），且扫集合后锚点必须带签名（ADR-100）。

### 为什么值得把清单写下来

这七条没有一条需要「聪明」，全都只需要**记得**。二十余次切分里，真正花时间的不是切分本身，
而是「忘了其中一条 → 编译红 → 定位 → 修」。清单把这类返工从每次 2–3 轮压到 0–1 轮。

---

## ADR-ARCH-104 合法的 YAML 也能让门禁静默失效：`run:` 只允许单行或块标量

`ci.yml` 里一个步骤写成了：

```yaml
- name: Verify release readiness rule
  run: npm run test:release-readiness
    npm run typecheck
    npm run lint
    ...
```

YAML 把后面 8 行折叠成**同一个普通标量**，于是 `run` 的值是
`npm run test:release-readiness npm run typecheck npm run lint ...`——那 8 条门禁变成前一条的
**参数**，再也没有作为命令执行过。YAML 合法、步骤名正常渲染、CI 日志全绿。

**这类错误为什么最危险**：它不会报错，只会让「门禁通过」这句话开始说谎。发现它的途径只有
「有人真的去读 ci.yml」或「有人统计过 CI 实际执行了哪些命令」。

**决定**：
1. `run:` 的值**只能**是单行或 `|`/`>` 块标量；想写多条命令就用块标量，想分步就拆 step（拆 step
   才能让 CI 页面逐条显示结果）。
2. 立为判据 `check-workflow-runs.mjs`（7 条测试），接入 `npm run check`。它在本仓库只命中那一处，
   其余 11 个工作流零误报——**误报率是判据能否长期存活的唯一标准**（与 ADR-ARCH-009 一致）。

**一般化**：凡是「配置文件里的一种合法写法会让程序静默少做事」的地方，都值得一条判据。
这类 bug 的特征是**没有异常、没有日志、结论为真但事实为假**。

---

## ADR-ARCH-105 StrictMode 是 effect 的「双重挂载」测试，ref 守卫必须自复位

把「卸载后不再 setState」的守卫从 effect 内的 `let alive = true` 改成组件级 `useRef` 时，很容易
只写清理：

```ts
const alive = useRef(true);
useEffect(() => () => { alive.current = false; }, []);
```

StrictMode 下 effect 会「挂载 → 清理 → 再挂载」。清理置 `false` 后**没有地方复位**，第二次挂载
之后所有异步回写都被丢掉——表现是开发模式下永远没有数据，生产构建恰好正常（生产不双挂载）。

**规则**：
1. 用 ref 做卸载守卫时，**复位必须写在挂载分支里**，与清理成对；
2. 这类守卫的测试要**用 `StrictMode` 包裹** `renderHook`，否则测不到；
3. 更一般地：`useEffect` 里的局部 `let alive = true` 是天然正确的（每次执行都是新变量）；
   改成 ref 就丢掉了这个性质，改的时候必须显式补回来。

**敏感性验证**（本次照做）：把代码改回旧写法，新用例转红；恢复后全绿。没有这一步，
「加了一条测试」只是增加了行数。

---

## ADR-ARCH-106 合并一条 WIP 分支：先验证它自己是否成立

`codex-wv` 与 `gemini-c4` 两条分支最后被证明是**一条链**（后者的历史包含前者），
且**从未在 CI 上绿过**。合并过程实测到五类问题，全部属于「分支作者没跑过门禁」：

| 表现 | 为什么 CI 没拦住 |
|---|---|
| 两个函数各定义两次，其中一份调用不存在的函数 | 分支根本没编译过 |
| `Gateway::new` 把端口 `0` 夹成固定端口 → 11 条用例 EADDRINUSE | 分支没跑过测试 |
| 4 条新命令没进 `build.rs` 的 `APP_COMMANDS` 与 capabilities | ACL 判据在 main 上跑，分支没跑 |
| clippy 未过（死函数、未处理返回值、可简化写法） | 同上 |
| 回归脚本首行写成 `set ON_ERROR_STOP on`（少一个反斜杠） | 该脚本只有 CI 会跑，分支没跑过 |

**规则**：接手一条分支时，第一个动作不是看 diff，而是**在它自己的 tip 上跑一遍门禁**。
门禁红了，后面的都是「先修分支再谈合并」；把一条编译不过的分支并进主线，等于把修复责任
隐式转给下一个看到冲突的人。

**配套的两个具体判据**：

1. **`0` 是端口类配置的合法哨兵**（「让系统挑临时端口」）。在构造函数里清洗范围会
   悄无声息地把所有测试挤到同一个端口；清洗只应发生在设置入口（命令层）。
2. **SQL 回归脚本的 `\set` 是 psql 元命令**，少了反斜杠会被当普通 SQL 发给服务端。
   门禁本身用 `-v ON_ERROR_STOP=1` 兜住了「出错即停」，所以这条错误只表现为一句
   `syntax error at or near "on"`——**断言脚本自己要能被单独执行一次**。

**关于「测试一直没生效」**：账号隔离那条断言写的是 `<> 2`，而正确值是 `3`（从另一个账号的
场景抄来的数字）。这类错误的特点是**测试永远绿或永远红**，不会给出有用的信号。
发现它靠的是把复合条件拆成两条独立断言并带上实测值——**断言要能自解释**。

---

## ADR-ARCH-107 `commands/mod.rs` 拆分：命令壳留根，实现外移

**约束**（ADR-ARCH-041 同一个坑）：`#[tauri::command]` 必须留在 `commands` 顶层可见位置。
`lib.rs` 的 `generate_handler![commands::xxx]` 按路径展开宏，把命令搬进子模块会让
`__cmd__xxx` 变私有而失效。做法固定为：**命令壳留在 `mod.rs`，实现搬到子模块，壳只调用**。

**已执行六批 + 测试外迁**（`17,832 → 10,043`，−43.7%）：

| 文件 | 行数 | 内容 | 为什么先切它 |
|---|---|---|---|
| `ledger_export.rs` | 1,014 | CSV/JSON 导出、逐行估价、用量 CSV 落盘、`export_ledger_impl` + 两个内联测试 | 自成领域（把账本变成文件），无锁、无 keyring、无登录代次，反向依赖只有一处 |
| `maintenance.rs` | 110 | 按日期清理、回收空间、清除本地同步状态 | 四件事共享同一个前提，拆开反而看不出「先失效快照再拿写者租约」 |
| `prices.rs` | 252 | 用户覆盖、备份往返、原子替换、重算恢复 | 三条不变式（只落覆盖项/原子替换/改价必重算）放一屏才看得见 |
| `cloud_http.rs` | 174 | 重试退避、失败归类、PostgREST 能力探测、错误文案 | 所有云端请求都从这里出去，重试与文案只能有一份 |
| `cloud_session_store.rs` | 768 | 门禁状态、钥匙串会话、配置文件三条读取路径 | 切「存储」不切「协调器」：状态机留下，组合规则搬走 |
| `stats_model.rs` + `stats_rows.rs` | 1,298 | 范围/时区模型 + 聚合与读行 | 全仓库口径最敏感处，三条口径规则必须一屏可读 |
| `tests/*.rs`（8 个） | 4,227 | 原本内联在 `mod.rs` 的测试 | 测试占全文 30%，与生产代码混在一个滚动视口里 |

**顺带把领域不变式写进文件头**，而不是留在提交信息里：CSV 与 JSON 从同一份取值生成
（否则两条导出各自漂移）、缺失费用写空不写 0（这一列会被逐行相加，0 会让合计看起来更便宜）、
维护类操作先失效查询快照再拿写者租约。

### 补记到 ADR-ARCH-103 清单的第 8 条

**切点不能落在函数的文档注释与函数之间**。第 2 批在这里踩了一次：末尾留下三行悬空 `///`，
编译报 `expected item after doc comment`；而因为该模块整体解析失败，`mod.rs` 里的
`pub(crate) use maintenance::*` 转发出空集，于是额外报出三处「找不到函数」——
**一个语法错误伪装成三个可见性错误**。定位时先看第一个错误所在文件，别被下游的
「找不到」带偏。

### 契约测试的第 8、9 次同类修正

第 4 批把错误原文搬进 `cloud_http.rs` 后，`frontend-contracts.test.mjs` 里那条「云端失败归类」
立刻假失败——它逐字读 `commands/mod.rs` 的文案。改成 `readCommandSources()` 递归读
`commands/` 全目录。

第 5 批又命中 4 处（同一文件里逐字读 `commands/mod.rs`），一并改为 `readCommandSources()`。

**规则升级**：只要 `commands/` 还在按域拆分，任何逐字读它的契约测试都必须扫目录。
这条已经重复 9 次，已写死在测试助手的注释里。

**由此得出的一条通用判据**：**「按域拆目录」这个动作本身，会把所有按文件路径读源码的测试
变成会过期的测试**。拆之前先把这些测试改成扫目录，比拆完逐个修便宜得多。

### 测试外迁这次踩的两个坑

1. **按花括号计数找模块结尾会算错**（ADR-ARCH-093 同一个坑）。测试体里有大量含花括号的字符串
   与宏，第一版把后面的生产代码一起吞了，编译报 `unexpected closing delimiter`。
   可靠判据是**缩进**：`mod x {` 顶格，它的收尾就是下一条顶格的 `}`。
2. **`include_str!("mod.rs")` 会随文件位置失效**。有一条测试用 `include_str!` 读源码做编排断言，
   搬进 `tests/` 后必须改成 `../mod.rs`。这类「测试直接读源码」的写法在按域拆分时都会断。

**由此得到一条通用规则**：搬测试之前先 `grep` 三样东西——`include_str!`、`#[path`、
以及相对路径的 `read`/`open`。它们都是「测试对文件布局的依赖」，而布局正是要变的东西。

---

## ADR-ARCH-114 切分到「并发边界」就该停手，转而写不变量表

`commands/mod.rs` 从 17,832 切到 10,042 行后，剩下的主体是云端同步 pipeline 与登录协调器。
按前七批的经验，下一步自然是继续搬；但对着代码核过之后，结论是**不该搬**：

| 剩下什么 | 为什么不能靠搬文件解决 |
|---|---|
| `CloudSessionCoordinator`（约 700 行） | 世代、刷新单飞、退出 drain 三件事互相引用；拆开即双向依赖。接口已经很小，Deletion Test 的结论是**留着**——删掉它，复杂性会扩散到每个调用方 |
| `sync_to_supabase` 主体（约 4,000 行） | 与 `gateway_cloud`、`usage_dimensions_publish`、`peer_shared_cloud` 共享「一次同步」的边界。切开需要先定义**「同步会话」契约**，那是设计工作 |

**决定**：文件级拆分到此为止，转而产出
[`concurrency-invariants.md`](../architecture/concurrency-invariants.md)——锁、世代、获取顺序
的对照表，并把它作为**下一次抽象重构的验收依据**。

### 为什么「先写表再动刀」

并发代码的错误不会让测试立刻红：它只在特定时序下丢一次上传、或者让某个用户在退出后仍持有
一个可用会话。**这类缺陷的验收依据不是「测试通过」，而是「不变量仍成立」**。把不变量写成表，
切分者每批回来核对，比事后补测试便宜得多。

### 表里最重要的一条

`CLOUD_SYNC_SINGLEFLIGHT` 必须覆盖**整个同步生命周期**（含 purge 与随后的聚合上传）。
切分中最容易破的正是它：把「同步前准备」搬到别处后，如果准备阶段也去拿单飞，就变成两段式
加锁，中间会漏进第二个同步。**准备阶段必须留在单飞内部**——这一条写进表的第 5 节第 5 条。

### 一条元规则

**当「继续搬」的收益来自行数、而风险来自语义时，就该停。** 前七批每批都能用「测试全绿」验收；
剩下的两块不能。这不是偷懒，是承认验收手段的边界。

---

## ADR-ARCH-115 顶层组件也要接 i18n；顺带两条「测试钉住实现」的修正

`App.tsx` 是全仓库**唯一没有接 i18n** 的顶层组件：14 处用户可见文案硬编码中文。
英文界面下，一次性提示、主内容区的 `aria-label`、壁纸禁用说明全是中文。

**为什么它能漏到现在**：`FULLY_LOCALIZED` 名单是一份**白名单**，新文件默认不在里面；
而 `App.tsx` 太"根"了，谁改它都在改业务逻辑，没人顺手加 `t()`。**白名单制的本地化门禁会漏掉
最顶层与最边缘的文件**——这条值得记住。

做法：新增 `app.*` 命名空间（中英各 13 条），把 14 处全部接上；开发诊断那条改走
`reportError`（ADR-ARCH-092）。

### 连带修正一：切片式测试的注入列表

`App.quotaLifecycle.test.tsx` 用 `new Function(...)` 把 `App.tsx` 的一段源码切片注入执行，
显式列出切片能用的标识符。切片里新增 `t()` 之后，运行期 `ReferenceError` 被 promise 链吞掉，
测试表现为**「showMessage 一次都没被调用」**——看起来像业务逻辑坏了，其实是注入表过期。

**规则**：切片式测试的注入列表必须与切片实际用到的外部标识符保持同步，并在注释里写明这一点。

### 连带修正二：结构契约不该钉死文案

skip-link 那条契约原本断言 `aria-label="主要内容"`。文案接进 i18n 后它必然失效。
改成断言「该 section 有一个计算出来的 `aria-label`」——**文案归 `zh.ts`/`en.ts`，不归结构契约**。
这与 ADR-ARCH-092「断言行为与文案，不钉实现形状」是同一条原则的又一次应用。

---

## ADR-ARCH-116 文案治理用棘轮，不用「必须为零」

`FULLY_LOCALIZED` 是白名单制，`App.tsx` 因此漏了 14 处（ADR-ARCH-115）。治根因的做法不是继续
补名单，而是立一条**方向性判据**：`src/**` 里含中文的字符串字面量**不得新增**。

**实测规模**：72 个文件、1,656 条（排除文案表、测试、开发 mock、设计验证页之后）。
一次性清零要给上百条文案补英文，与结构治理混在一批会让两边都做不干净。

**做法（棘轮）**：

- 基线 `docs/architecture/hardcoded-copy-baseline.json` 记录每个文件的条数；
- 门禁只拦「超过基线」，等于基线放行；
- 某文件降到基线以下时，门禁**提示把基线调低**——不自动改，因为基线是评审对象；
- 基线里没有的新文件，任何一条中文都算新增。

**为什么用 TypeScript 编译器而不是正则**：注释里的中文、正则字面量、模板串的静态片段要区别
对待（`${count}` 是代码不是文案），正则做不到。实测 TS 解析能正确把 `` `共 ${n} 条` `` 拆成
两段文案。

**已知误报面（棘轮的代价，接受它）**：中文有时是**数据**而不是文案——
`presets.ts` 的 `monogram: '火'` 是图标字形；`QuotaPanel.tsx` 的 `name.includes('外网')`
在匹配已有的 provider 名；`quotaError.ts` 在匹配 Rust 返回的错误原文。这些条目会一直留在
基线里。**棘轮的目标是「不再增长」，不是「数字归零」**，所以这不算失败。

**排除项与理由**（写进脚本注释，不是口头约定）：`src/i18n/` 是文案表本身；测试是夹具；
`devMockTauri.ts` 是样例数据；`src/prototypes/` 的去留是待拍板项（backlog「设计验证页是否
保留」），在它定下来之前不该被文案门禁绑住。

### 模板串替换要立刻 typecheck

迁 `DashboardTab` 时，替换一处带插值的模板串把收尾反引号一起吃掉，`tsc` 报的却是几十行之后的
`',' expected`。**模板串缺字符的报错点离真正出错处很远**，所以这类替换要分批做、每批立刻
`typecheck`，别等整批做完再查。

### 迁移时：断言源码文本的要改，断言运行时值的不用改

迁 `DashboardTab` 时同一份契约文件里出现两类断言：

- `assert.match(source, /'本地扫描失败…'/)` —— 读源码文本，**必须**改成断言键；
- `assert.deepEqual(cloudSyncRecoveryCopy(...), { title: '先验证 Stats v2…' })` —— 比函数
  返回值，而测试环境默认语言是中文，值仍是同一句话，**不用改**。

判断方法：看这条断言读的是文件内容还是运行结果。前者绑实现形状，后者绑行为。

### 别用中文当枚举值

`DashboardDisplayPreferencesDialog` 的 `PreferenceRows` 参数类型是 `'卡片' | '来源'`——
中文直接当枚举值，组件因此永远只能有一种语言，而类型系统一点都不会报错。

改成 `'card' | 'source'`，文案走 `t()`。**这类「数据里混进显示文案」的地方，类型检查不会
提醒，只有迁移时才会撞见**。

### 判据不该规定引号风格

迁移 `ScanStartupSection` 时撞上一条隐式耦合：两条判据把「键被用到」写成只认单引号
（`corpus.includes('${key}')`、`aria-label={t('${key}')}`），而 settings 下有几个文件统一用
双引号。结果每迁移一个文件，要么改文件风格、要么改判据。

判据该关心的是「这条键有没有被用到」「这个控件有没有可访问名」，**不是源码里用哪种引号**。
两条都改成接受两种写法。

### 结构契约要跟着文案走

迁移 `ShareCardModal` 时，五条结构契约断言的是中文原文（`复制图片`、`隐藏费用`、
`关闭弹窗`…）。文案进 i18n 后它们必然失效——正确的改法是**断言用的是哪条键**，
而不是把键里的中文抄回测试。

其中一条特意没保留顺序断言：原本要求「包含 → 不含 → HTML」三句按序出现，而实现里是
`html` 外层、`included`/`excluded` 内层嵌套。**顺序是实现细节，三条键齐备才是契约。**

### 基线里 346 条是「有意保留中文」

拆开看 1,310 条的构成，其中 **346 条 / 5 个文件是有意保留的**：

| 文件 | 条数 | 为什么保留 |
|---|---|---|
| `utils/reportExport.ts` | 107 | 导出模板显式传 `target: 'zh'`——**分享出去的简报固定中文**，这是产品决定（同一张海报给谁都读得懂），不是遗漏 |
| `utils/shareCardRenderer.ts` | 107 | 同上，画到 Canvas 上的战报图片 |
| `utils/periodReportExport.ts` | 74 | 同上，周报/月报导出 |
| `utils/contracts/costProfile.ts` | 53 | 内置成本档位的展示名，属产品数据 |
| `utils/reportTheme.ts` | 5 | 五套报告模板的设计命名 |

**所以真正可迁移的面是 964 条 / 48 文件**，不是 1,310 条。这个拆分写进 backlog，
免得下一个人对着导出模板做 288 条无意义迁移（真要动，得先改「导出语言」这条产品决定）。

### 迁移时怎么判断「这条该不该翻」

第二、三批里出现两类明显不该翻的：

- **设计命名**：`reportTheme.ts` 的五套报告模板名（`编辑宣言`、`AI 搭子`、`流光档案`…）
  是品牌化的设计标识，翻成英文反而丢掉识别度；
- **匹配用的字符串**：`quotaError.ts` 用中文子串匹配 Rust 返回的错误原文，`QuotaPanel.tsx`
  用 `name.includes('外网')` 识别已有的 provider 名。

判据是**「这句会不会出现在用户看到的界面上，并且换语言时该变」**。三条都不满足就留在基线里，
不要为了把数字做小去翻它们。

### 基线坏了，棘轮会静默失效

写基线时手误用过一次 `Object.fromEntries(Object.entries(array))`：键变成 `src/App.tsx,1`，
值变成 0..7，而**门禁照样通过**——棘轮只拦「超过基线」，基线被写成个位数就等于全部放行。

**这比不装门禁更危险**：不装时你知道没有保护；装坏了你以为有。所以加了 `validateBaseline()`：
键必须是 `src/**.ts(x)` 形状且不含逗号，值必须是正整数，不合法直接失败。

**一般化**：凡是以「基线 / 允许清单」为输入的判据，都要校验**清单本身的形状**。
清单被写坏时的表现是「永远通过」，而这恰恰是最不容易被发现的失败模式。

### 为什么棘轮比「先清零再上闸」好

「必须为零」的判据只有两种状态：绿或红。存量 1,656 条时它必然是红的，于是只能靠一份
豁免名单让它变绿——又回到白名单制的老问题。棘轮让**判据今天就能生效**，并且每迁移一个文件
就自动收紧一格。这与 ADR-ARCH-070「约定变成判据」是同一思路的延伸：**判据要能带着存量上线**。

---

## ADR-ARCH-135 「导出但无人 import」不是死代码，是多余的接口

用脚本扫 `src` + `tests` + `e2e` 全量文本，找出**只在自己文件里出现过**的导出函数与常量。
命中 54 个、分布在 34 个文件，全部去掉 `export`，行为零变化。

**它们不是死代码**——在本文件内都有用；但每多一个无谓的 `export`，就是模块接口上多一个别人
可以依赖的点。收掉之后，「这个模块对外提供什么」才真的等于「别人 import 了什么」。

### 两个判断细节

1. **只收函数与常量，不收类型/接口。** 类型的「未被外部引用」无害，去掉 `export` 反而让
   props 更难被测试或调用方引用，得不偿失。
2. **扫描必须包含 `tests/` 与 `e2e/`。** 只看 `src/` 会误报十几个——契约测试住 `tests/`、
   Playwright 用例住 `e2e/`，两者都是真实调用方。

### 从一次性清理变成判据

手工收完 108 个（两批：先处理「本文件内引用 ≤2 次」的一半，再扫全量）之后，立成**零容忍判据**
`check-unused-exports.mjs`，进 `npm run check`。

**为什么这次不需要基线**：文案棘轮需要基线是因为存量 1,656 条太多；这里存量被清到 0，
判据就能直接要求「永远为 0」。**能清零的存量，优先清零后上零容忍判据，而不是永久的基线**——
基线是妥协，零容忍才是收敛。

### 批量改写的坑：别在循环里反复读同一文件

按文件读原文、逐符号替换、却只写回最后一次结果，同一文件有多个符号时前面的改动会被覆盖。
表现是「明明处理了 54 个，判据还剩 26」。**批量改写要按文件聚合所有替换后再一次性写回**。

### 为什么值得单独一批

去掉 54 个 `export` 只改了 34 行，但它把「不必要的公开面」这类熵变成了可复核的检查项：
下次有人想问「这个导出有人用吗」，脚本跑一遍即可。这与文案棘轮是同一类工作——
**让「多余」变得可见，而不是靠人记得**。

---

## ADR-ARCH-142 「一直存在但从没被执行」的判据等于不存在

`check-sensitive-terms.mjs` 有 `--tree` 模式，能扫全树；但预提交钩子只调 `--file`（提交消息），
`npm run check` 里也没有它。结果这条红线只在提交消息上生效，代码里怎么写都没人管——
实际存量是 **65 个文件、535 处**。

### 判断方法

发现一个模式（`--tree`、`--range`、`--pr-event`）时，**去门禁链里找它的调用点**。找不到就说明
它没有被执行过；而一个从没被执行的模式，其正确性也从未被验证。这比「没有这条规则」更糟：
它让人以为规则存在。

### 处置：先上棘轮，不动存量

存量清理要改已落库的标识符（迁移文件名、`reason_codes` 取值），属破坏性变更，需要拍板。
在那之前，**把「不能更多」变成可执行约束**：

- `--tree-ratchet <基线>` 逐文件比对命中数，只拦新增或变多；
- 基线文件本身在扫描时跳过（它记录了含名单词的路径，否则自我命中）；
- 报告带前后两个数字（`3 → 4`），失败信息要能自解释；
- `--tree` 保留，等存量清完再切换成零容忍。

### 一条可复用的检查

**每加一条判据，都要问「它会在哪个流程里被执行」**。只在文档里写「请遵守」的规则，
和只在提交消息上生效的红线，是同一种东西：看起来有，实际上没有。

---

## ADR-ARCH-143 判据测试也要跑在 PR 主路径上

上一批的结论是「没被执行的判据等于不存在」。这一批把它变成规则：`check-architecture` 新增
第 11 条判据——凡是 `package.json` 里跑 `scripts/check-*.test.mjs` 的 `test:*` 脚本，名字必须
出现在 `.github/workflows/**` 里。

### 为什么是「判据测试」而不是「全部测试」

范围越窄，误报越少，判据才活得久（ADR-104）。这条规则只关心一件事：**判据坏了谁会发现**。
产品测试坏了有一堆别的测试兜着；判据测试坏了，如果没有 CI，就是彻底没人知道。

### 补上的缺口

CI 此前缺三条棘轮（文案、多余导出、公开仓库红线）与四条判据测试（路径、工作流写法、
受控文件、macOS 窗口契约）。**棘轮的全部价值在于「没人能绕过」**，而合并门槛是 CI：
只在本地跑的棘轮，一个 `--no-verify` 或一台没配 hooks 的机器就绕过了。

### 两处判断细节

1. **夹具目录没有 `package.json` 或工作流目录时返回空**，不是违规——那是「没有 npm 脚本」。
   但**文件存在却解析失败要报**：损坏的清单会让判据静默失效，这与文案棘轮的基线自检同理。
2. **不设豁免名单**。规则窄到「只有跑判据测试的脚本」才在范围内，存量能一次清到 0，
   就不该留白名单——白名单会腐烂，零容忍不会。

---

## ADR-ARCH-144 注释能骗过判据，所以判据不能读原文

上一批的判据用 `workflows.includes(name)` 判断「门禁是否接入 CI」。扩到 `check:*` 之后它立刻
抓出两条缺口，其中一条暴露了判据自身的缺陷：

CI 里有一行注释——「写法本身由 `npm run check:workflows` 守住」——**而那个步骤根本不存在**。
判据把注释当成了接入证据，于是这个缺口一直没被发现。

修法：先剥掉 YAML 的行尾注释，再匹配命令。规则变成「只看真正会被跑的命令行」。

### 同一批抓出的第二条

`check:android:widget-previews`（预览图存在性与尺寸）**只有它的测试进了 CI**，规则本身没跑。
于是预览图缺失或尺寸不对时，CI 照样绿。这类「测试在跑、被测对象不在跑」的错位，比完全没接入
更难发现。

### 一条通用判断

**判据的输入必须是「会被执行的东西」，而不是「提到它的文本」。** 注释、文档、提交信息都能
包含脚本名；只有 `run:` 下面的命令行、`package.json` 里的 scripts、实际被调用的函数才是事实。

扩范围时也要一并想清楚：登记为本地专用的门禁（`check:gates` 要传参数、`check:native:macos*`
要真机、`android:check:offline` 是本机 Gradle 故障的绕行）要写理由，且**理由过期要报**——
登记了不存在的门禁同样失败。

---

## ADR-ARCH-145 模块级表不能直接调 `t()`：语言会在加载时被冻住

`t()` 在调用那一刻求值。写成 `const TABLE = { label: t('k') }`，语言就在**模块加载时**定下来——
用户切到英文后这些标签仍是中文，直到整页重载。

正确写法两种：`localized({ a: 'k.a' })`（返回 getter，每次读取才查词表），或对象里的
`get label() { return t('k') }`。

### 为什么这类 bug 能活很久

**看起来能跑，只在切换语言时才错**；而测试通常在默认语言下跑，产品测试也发现不了。
它不会让任何构建或测试变红，只会让英文用户看到中文。

### 判据的边界比规则本身更重要

第一版判据扫出 26 处，其中 25 处是误报——它们是函数体、getter 与 `localized()` 调用，
恰恰是正确写法。于是判据补了一条限定：**不往函数体（含 getter/method）里走**。

**误报率决定判据能不能活下来**（ADR-104）。一条把正确写法也报出来的规则，第一周就会被
`// eslint-disable` 式的豁免淹没。真正违规的只有 1 处：把「字段顺序」和「列标题」写在一个
数组里——顺序是常量，标题要随语言变，本来就该分开。

### 一条更普遍的判断

**常量与文案同处一个字面量时，它们的时间语义不同。** 顺序、宽度、枚举值是加载期常量；
标签是读取期值。把它们写在一起，就等于强制其中一方接受另一方的求值时机。

---

## ADR-ARCH-146 同一批名字不该有第二份译文

`useDayDrill` 里两张模块级表把「范围名」（今日/本周/本月/今年/全部）与「页面名」（概览/会话/
请求/额度/报告/设置/供应商/网关/请求日志/路由）各抄了一份。它们与范围控件、侧栏、用量二级
分段说的是同一批名字。

改成复用既有键（`dashboard.range.*`、`usage.sub.*`、`shell.nav.*`）之后立刻暴露一处不一致：
**范围控件上写「总计」，返回按钮写「返回全部」。** 同一个范围两个说法，用户点返回时会怀疑
自己是不是换了范围。

### 为什么这类重复难发现

两处文案各自「读起来都对」。只有把它们接到同一批键上，编译器（`MessageKey` 类型）才会强迫
你面对「这两个名字是不是同一个东西」。

### 一条测试经验

原先的测试钉住的是「返回全部」。**断言源码措辞的测试，措辞变了就该跟着事实源改**——
这里的改动不是「为了测试通过而改断言」，而是承认控件上的写法是权威来源。

---

## ADR-ARCH-147 同一个范围选项有四个名字，其中两个中文还不一样

「范围选择」在四处各有一套词表：`range.*`（范围控件）、`dashboard.range.*`（概览与单日复盘）、
`logs.range.*`（请求日志）、`widgetCfg.range.*`（挂件选择器），外加 `entity.rangeAll`。

中文重复四遍，英文也不一致（`range.week` 是 "Week"，其余是 "This week"）。更要紧的是
**中文本身不一致**：范围控件与概览写「总计」，请求日志与实体看板写「全部」。

收成一套 `range.*`，删掉 15 条重复键 × 2 张表。

### 判断「该不该合并」的标准

不是「形式统一」，而是：**这四个位置说的都是同一件事**——范围选项在控件上、在摘要徽章上、
在挂件选择器上、在「返回」按钮上的名字。同一概念有四个落点，就该只有一个词表。

反例（不该合并）：`widgetCfg.range.todayPrevious`（昨日同期）是挂件独有的比较基准，
范围控件里没有这个概念，它留在原处。

### 一条可以复用的扫描

按**译文值**分组统计 `src/i18n/zh.ts`：同一句中文出现在 ≥4 个键下就值得看一眼。
本次 3,640 个键里有 40 组命中，其中「今日/本周/本月」各 4 份、「有效 Token」14 份
（列标题，属合理重复）。**这条扫描给的是「值得看一眼」的清单，不是「必须合并」的结论**——
列标题在不同表格里重复出现是正常的，范围选项在四个控件里重复出现就不是。

---

## ADR-ARCH-148 口径铁律写了六份，且漂移不会让任何测试变红

「有效 Token = 输入 + 输出」写在 `docs/PROJECT.md` 的铁律第一条。代码里有**六份实现**：
`types.ts` 两份（`effectiveTokens` / `summaryEffectiveTokens`）、网关一份、会话明细一份、
请求明细里一份内联；判据上线后又抓出 9 处。

### 为什么它能活这么久

**漂移不会让任何测试变红。** 多算一点缓存量，看起来只是「数字有点大」；契约测试断言的是
字段存在与口径说明，不是「这个加法只出现在一处」。

这类规则的特点是：**违反它不会出错，只会慢慢地对不上。** 所以它必须靠判据守，不能靠评审。

### 收法：一个算法 + 两个形状适配器

- `effectiveTokenTotal(input, output)`：唯一算法；
- `effectiveTokens(stat)` / `summaryEffectiveTokens(summary)`：形状适配器，内部只调它。

保留适配器是因为它们的调用方很多（十处以上），改成传两个参数只会把复杂度推给调用方；
但它们内部**不再各写一次加法**，这才是关键。

### 判据的形状

只看「同一条 `+` 表达式里同时出现 input 侧与 output 侧」的写法。于是
`cachedTokens + inputTokens`、`inputTokens + requests`、`a + b` 都不报——
**误报率决定判据能不能活下来**（ADR-104）。

开发 mock 与原型页排除，理由与文案门禁一致：前者模拟后端返回，后者去留待拍板。

---

## ADR-ARCH-149 「规范实现」存在不等于「旧实现消失」

`src/utils/errorText.ts` 头部注释写着「这段三分支判断在 8 处出现」，并把两种语义分开写明。
但网关页里还留着一份自己的 `errorText(error)`：不 trim、空串也算文本、兜底句写死。

**建了规范实现、没迁移全部调用方**，就是新旧并存。这一份特别隐蔽，因为两版都能跑，
只在「catch 到空字符串」或「调用方想自己挑兜底句」时才不同。

### 收法

- 规范模块新增 `userFacingErrorText(cause)`，把「面向用户的默认兜底句」也收进去；
- 删掉旧实现，13 个文件、31 处调用全部迁移（含跨目录的 `onboarding/FirstRunGuide`）；
- 顺手清掉旧实现所在文件里因此不再使用的 `t` 导入。

### 判据：只认客观事实，不猜相似

模块公开面判据补第二条：**`src/utils/**` 里导出的函数名，不得在 `src/utils/` 之外再导出一份**。

它只认「同名导出」这个客观事实。功能相似的重复（比如两个名字不同的百分号格式化）仍然要靠人
判断——机器报「同一个名字出现在两个地方」，人负责判断是不是同一个东西。

反例保留：两处都在 `src/utils/` 里同名不算违规（同一层内允许按职责拆分文件）。

---

## ADR-ARCH-150 中文字面量当状态值：改措辞就会改行为

`WidgetView` 把 `'读取失败'` / `'扫描失败'` 当**状态值**存进 `errors`，再由 `cardModel` 用
`error === '扫描失败'` 反推原因。与 ADR-138（涨跌方向靠解析文案）是同一类。

三处代价：

1. **改措辞就改行为**——把「扫描失败」改成「本地扫描失败」，判断立刻失效，且没有任何编译错误；
2. **挡住国际化**——这两个串一旦翻译，判断永远走 else 分支；
3. **让测试断言文案而不是语义**——旧测试传 `error: '读取失败：数据库忙'` 并断言模型把它丢掉，
   看起来在测「不泄漏后端错误」，其实测的是「这段字符串不等于某个常量」。

换成 `CardFailure = 'read' | 'scan'` 后，第 3 点变成由**类型**保证：后端异常文本没有进入模型的
通道，不需要一次字符串比较来证明它被丢掉了。

### 同一批修掉的第二处

`cardModel` 的 `PERIOD_LABELS` 注释写着「与看板 KPI 同一组说法」，实际是各写一份中文。
注释声明的一致性没有任何东西守着。改成共用 `metrics.vs.*` 那批键后，
**「同一组说法」由键名保证，而不是由注释保证**。

### 可复用的检查

注释里出现「与某处一致」「同一组说法」「与 X 保持同步」这类措辞时，去看那两处是不是各有一份。
声明一致性的注释，往往正是重复存在的地方。

---

## ADR-ARCH-154 locale 三元组：写得对，但每份都写了一遍

`utils/format.ts` 早就有 `localeForLang(lang)`。同一个三元组
（`getLang() === 'en' ? 'en-US' : 'zh-CN'`）却在 5 处被内联重写；另有 5 处**根本不看语言**，
写死 `'zh-CN'`，英文界面于是看到中式日期与 24 小时制。

这两类都没有症状：每份实现单独看都对，只有「英文用户看到中文日期」时才错，而测试通常在
默认语言下跑。

### 判据的划界

文案门禁补第三条：不得出现「同一表达式里同时出现 `en-US` 与 `zh-CN`」的三元组。
`utils/format.ts` 自己豁免——它就是定义处。

**刻意不报的写法**：`localeCompare(x, 'zh-CN')`。排序用的 collation 与界面语言是两件事：
中文模型名按拼音排序，不会因为用户切到英文就变成按字母顺序。判据只看三元组，所以不会把它
一起收掉——**规则窄，才能长期存活**（ADR-104）。

### 前两批的同一个形状

ADR-149（`errorText` 两份）、本批（`localeForLang` 十份）：**权威实现存在，但复制品没人收**。
区别只在于，前者是函数级复制，后者是表达式级复制——后者更难发现，因为它没有名字。

---

## ADR-ARCH-157 `memo` 把父组件的语言重渲染挡在外面

`memo` 的作用正是「props 没变就不重渲染」。组件里又调模块级 `t()` 取文案，于是切到英文后
这一块仍是中文——**看起来像「翻译没生效」，很难查**，因为它和「词表没加这条键」的症状不同：
键在、译文也在，只是没有触发重渲染。

`UsageRhythmPanel` 就踩过。修法是在组件里加一个 `useLang()` 订阅。

### 判据

文件里同时出现 `memo(`、`t('`，且没有 `useLang()` / `useT()` / `useLangPreference()`，就报。
三个入口都算订阅——判据只关心「有没有订阅」，不规定形式。

**普通（非 memo）组件不受这条约束**：它们随父组件重渲染，不需要自己订阅。把规则限定在
`memo` 上，误报率才接近 0；否则每个用了 `t()` 的文件都会亮，判据第一周就会被关掉。

### 一条通用判断

**`memo` / `useMemo` / `React.memo` 这类「跳过重渲染」的优化，都会把上游的隐式状态变化
一起挡住。** 被挡住的可能是语言、主题、时区，也可能是单位设置。凡是在 `memo` 边界内读全局
状态的地方，都要自己订阅那个状态。

---

## ADR-ARCH-158 「本仓库没有生产者」不等于「可以删」

`trendBucketKind` / `monthBucketParts` 接受 `5M`、`5月` 两种历史年桶写法。Rust 发 `YYYY-MM`、
云端 RPC 也发 `YYYY-MM`、前端展示是 `5月` / `May`——**本仓库里没有任何生产者**，看起来是标准
的死代码。我按惯常做法删了它，还改了三处测试夹具去适配。

然后查到契约：`dashboard-stats-v2.md` 写明「迁移期读者仍须接受历史本地年桶 `M`/`M月`，
但不得继续产生历史格式」。已全部回退。

### 为什么这次测试不会红

因为**测试夹具是我改的**。删掉一个契约要求的兼容分支，再顺手把测它的用例改成新格式，
测试当然全绿——这不是「验证通过」，是「把刹车拆了再宣布能停车」。

### 一条可执行的判断顺序

看到一个「本仓库没有生产者」的分支，删除前按顺序问三句：

1. **契约里写没写要我接受它？** 先搜 `docs/contracts/**`。
2. **谁的数据会进到这里？** 历史快照、旧版客户端上传的云端数据、导入的备份——都不在本仓库里。
3. **删掉之后，失败是变红还是变成「未知」？** 这个分支删掉后，历史月桶被判成未知粒度，
   界面不报错、只是静默少画——**静默降级正是最难发现的那种失败**。

### 处置

不删，改为在两处各加注释：写明契约出处、说明「为什么看起来像死代码却不是」。
`5M` 丢年份这件事本身也写进注释——正因如此后来的生产者改了格式，而读者要兼容到迁移期结束。

---

## ADR-ARCH-159 契约测试该断言「传的是哪条键」，不该断言句子

`useQuota.ts` 的提示与确认框迁到词表后，两条契约测试红了——它们直接在源码里找中文字面量：

```js
assert.match(hook, /title: '删除这个来源的云端额度快照？'/);
```

改法不是把测试里的中文换成新的中文，而是**分成两层断言**：

1. 钩子里断言结构：`title: t('quotaSync.deleteSource.title')`——「这里用哪条键」；
2. 词表里断言措辞：`'quotaSync.deleteSource.title': '删除这个来源的云端额度快照？'`。

### 为什么值得多写一行

只断言结构，「界面不说话」也能过；只断言措辞，词表里有这条但没人用也能过。两条一起才是
「界面确实会这么说」。而分开之后，**以后改措辞只需要改词表和那一条断言，不用动结构断言**。

### 与 ADR-116 的关系

那里说的是「断言源码文本的要改、断言运行时值的不用改」。这一条补上前半句的具体做法：
**把「文本」拆成「键」与「值」两半，各断言一次**。测试因此从「钉住句子」变成「钉住接线」。

---

## ADR-ARCH-164 同一个状态字面量出现三份：加字段要三处同步，而漏掉的那处不会编译失败

`CloudSessionGateState::Blocked { .. }` 的「新租约」字面量在 `mod.rs` 里出现过三次：登出、
身份切换、阻塞回收。三份一模一样，收成一个 `blocked_gate_state(epoch, owner_nonce, now)`。

### 为什么普通重构优先级里它该靠前

**这是全应用最不能出错的状态机**，而「三份字面量」的代价不对称：

- Rust 结构体加字段会让**所有**构造点编译失败——这一层是安全的；
- 但**租约时长的算术**（`now + LEASE_MILLIS`）不是类型，改两处忘一处不会有任何报错，只会让
  某一条路径的租约长度不同。漏掉的那处写出的状态**依然合法**，只是语义错了。

所以真正危险的不是「字段少写」（编译器管），而是「同一条规则写了三遍」（没人管）。

### 刻意不合并的另一侧

`cloud_session_store` 里读回状态时校验 `lease_expires_at - blocked_at <= LEASE_MILLIS`。
它与写入侧的 `now + LEASE_MILLIS` 是**一对**：写多长、读回时接受多长。合并它俩会把
「我们承诺的租约」与「我们愿意接受的租约」压成一个数，反而看不出它们互为约束。

### 一条通用判断

**状态机的字面量重复比普通代码的重复更值得收**，因为它们往往带着「时间/序号/凭证」这类不可见
的算术，而算术不在类型系统里。

---

## ADR-ARCH-165 看到重复先问「它为什么重复」

`local_token_distribution` 与 `local_machine_distribution` 逐字相同（只差一句 panic 文案），
合并成一个 `local_distribution` 是对的。

但在同一个文件里，`stats_perf_oracle.rs` 也有一份同名实现——**那是独立参照实现**，
`use super::super::*` 把它和生产代码放进同一作用域。第一版把三处一起改名，编译直接报重复定义；
看清原因后反过来处理：给 oracle 的两个函数各自改名 `oracle_*`，并加注释「别为了消重把它们接到
生产实现上」。

### 判据

**重复有两种，处理方式相反：**

| 类型 | 特征 | 处理 |
|---|---|---|
| 无意的重复 | 两份会一起漂移，且没有任何机制保证一致 | 合并 |
| 有意的重复 | 独立参照实现（oracle）、契约的两端（写入/校验）、跨端各自的实现 | 命名区分 + 写清为什么 |

判断方法：**问「如果这两处一起改错，会有人发现吗」**。无意的重复没有人会发现；oracle 的重复
恰恰是「两边一起错」才算失败信号，所以它必须独立。

### 同批的第二个发现

`SELECT id, tool, model, …` 那份列清单在两处查询里逐字重复，而 `map_stat_row` 按**列顺序**取
索引——加一个列只改一处，另一处会静默少读一个字段，且不会编译失败。收成 `STAT_ROW_SELECT`
常量。这与 ADR-164 同属「规则写了多遍但不在类型系统里」。

---

## ADR-ARCH-166 共享骨架 + 参数化差异，而不是合并两份清单

`routing_publish` 与 `usage_dimensions_publish` 各自写了一遍「云端 RPC 失败怎么解释」：
`RpcError` 枚举、`read_bounded`、以及同一套 `classify_failure` 骨架。

收进 `cloud_rpc.rs` 后，差异用**谓词参数**表达：

```rust
pub(crate) fn classify_failure(status: u16, body: &[u8], known: impl Fn(&str) -> bool) -> RpcError
```

路由传前缀判断，用量维度传五个精确码。**把两份清单合并成一份是错的**：那会让一个 RPC 把另一个
RPC 的错误码当成自己的原文透给用户——这正好违反骨架里那条「不能把任意服务端文本原样透出去」。

### 一条通用形状

**当两处代码只有「一张清单」不同时，共享骨架、参数化清单**，不要合并清单，也不要复制骨架。
清单是各模块的知识，骨架是共有的规则。

### 顺手记下两处必须保留的差异

1. 路由的 `RpcError` 要序列化进前端载荷（`Serialize` + camelCase），共享枚举因此带上该派生；
   另一侧不用它，派生的实现不会被用到也不报警。
2. `read_bounded` 的失败文案两支原本不同（一支带 `error.without_url()` 细节）。共享后统一成
   带细节那支——**这是本批唯一的行为变化**，写进提交说明以便评审否决。

---

## ADR-ARCH-167 「三件配套事」重复时，漏一处不会有测试变红

读回云端会话有两步必须成对：**世代内读会话** 与 **读失败时先 fail-closed 再抛错**；再加上
前面「闸门已阻塞就别读」的检查，一共三件事。它们在两条主分支里各写了一遍。

这类重复的危险不在「多写了几行」：

- 覆盖两条分支的测试**通常只覆盖一条**（另一条要求配置文件不存在）；
- 漏掉 fail-closed 后，那条路径的行为是「读失败但没有把闸门置为阻塞」——功能看着正常，
  只在崩溃恢复时才暴露。

### 处置

收成 `load_session_for_generation(...)`，阻塞时返回 `Ok(None)`，调用方据此让 `session` 保持为空。
安全性由已有的不变量保证：`CloudConfig.session` 是 `#[serde(default, skip_serializing)]`，
所以赋值前它必然是 `None`，`Ok(None)` 与「提前 return 原 config」等价。

### 刻意没搬进 helper 的东西

**世代算术**。两条分支用的是同一个 `expected_generation`，但第三处（迁移闭包里）用的是
`wrapping_add(1)`。把算术搬进 helper 就得再传一个 `failure_generation` 参数，那是把最容易改错的
一处藏进签名。留在调用点，一眼能看出谁用哪个。

第三处形状不同（返回 `Ok(None)` 且不在这里 fail-closed），本批不动——**同样的三件事，但上下文
不同，就不是同一个函数**。

---

## ADR-ARCH-170 三处「同一段组装」的真正问题是三处边界处理不同

`ConfirmDialog`、`EntityDashboardModal`、`ModelsDevImportDialog` 各写一遍「取可聚焦元素 →
算环绕目标 → 聚焦」。选择器和环绕规则本来就已共享，所以这段看起来只是「重复」。

真正的收获在合并时出现：**三处对「可聚焦元素为空」的处理各不相同**——一处 preventDefault 并把
焦点还给对话框，一处直接放行（Tab 逃到背后页面），一处在别处单独的 `dialogRef` 上兜底。

同一个键盘操作在三个弹窗里有三种行为，而且**不会有任何测试变红**：它只在「弹窗里恰好没有可
聚焦元素」时体现，那通常是禁用态或加载态——正是测试最少覆盖的时刻。

### 判据

**当你打算合并三份「看起来一样」的代码时，先把差异列成表。** 差异往往不是无关紧要的细节，而是
三种不一致的行为；选哪一种，是这次重构的产品决策，必须写进提交说明。

这里选「没有可聚焦元素就把焦点留在对话框上」：另两种里「放行」会让键盘用户掉进背景页。

### 契约测试怎么写

按 ADR-159 的两层写法：对话框那一侧断言「接了 `trapTabKey`」，实现那一侧（`anchoredPopover.ts`）
断言「导出了它且用 `focusWrapTarget`」。**断言接线，不断言句子。**

---

## ADR-ARCH-176 合并时把「多出来的一句」留在调用点

`useStats` 有四处「切到可信快照」：把上次成功读到的数据先摆上，并清掉错误与实体选择。
不这么做，界面会停在「没有请求、也没有错误」的空帧上，看板只能把它画成失败（T10.200）。

其中两处还多一句 `setDetails(null)`。**它没有跟着进 `applyTrustedSnapshot`**：那句是「切换设备/
范围时把明细抽屉关掉」，属于各自的交互，不属于这条不变量。塞进去会让「切作用域」也顺手关掉
抽屉——那是没人要求的行为变化。

判据：**合并的是「必须一起成立的不变量」，不是「目前恰好一样的那几行」。** 多出来的一句如果
语义上不属于这条不变量，就留在调用点，并在注释里说明它为什么不在里面。

---

## ADR-ARCH-178 测试替身应该只替「不可用的那一半」

`src/quota/alerts.rs` 被 `tests/quota_parser.rs` 通过 `#[path]` 编进一个**独立集成测试 crate**，
那里没有 `crate::alert_delivery`——与被 `#[path]` 复用的父文件不能引用 crate 私有兄弟模块
（ADR-051/103）是同一类坑。

于是给测试 crate 加一个同签名的 `alert_delivery` 桩。第一版写成了**完全空实现**，编译通过，
但有一条用例红了：它断言「通知确实发了一次」。

正确的替身边界是：**只替不可用的那一半**。这个测试 crate 不可用的是 webhook 转发（它的
`alert_webhook` 本来就是空替身），而桌面通知是可用的、且正是被测行为的一部分。所以桩保留通知
调用、只在 webhook 那侧什么都不做。

### 一条通用判断

写测试替身时问：**这段代码里，哪些部分是真的不能在这里跑，哪些只是"顺便一起替掉了"？**
把后者也替掉，测试就从「验证行为」退化成「验证替身」。

---

## ADR-ARCH-179 泛型化时两处「派生默认行为」的坑

三类提醒的 `AlertState` 与「锁 → 载入 → plan → 有变化才存」骨架收成
`alert_state::AlertState<F, S>` + `run_round(...)`。

### 坑一：派生的 `Default` 会要 `F: Default`

```rust
#[derive(Default)]                     // 要求 F: Default + S: Default
struct AlertState<F, S> { fired: Vec<F>, sent: Vec<S> }
```

但两个字段都是空集合，缺省值与元素类型无关。改成手写 `impl<F, S> Default`，界自然消失。

### 坑二：`#[serde(default)]` 让派生把「元素类型要 Default」也算进界里

手写 `Default` 之后仍然报 `FiredEntry: Default` 未满足——serde 的派生逻辑在推导约束时把
`#[serde(default)]` 也算了进去。用 `#[serde(bound(...))]` 写死序列化/反序列化的界即可：

```rust
#[serde(bound(
    serialize = "F: Serialize, S: Serialize",
    deserialize = "F: Deserialize<'de>, S: Deserialize<'de>"
))]
```

**一条通用判断**：给泛型结构体加 derive 时，派生出来的 trait 界往往比你以为的宽。
编译器报的「X 未实现 Default」通常不是要你去给 X 加 Default，而是提示「这里的界被推错了」。

### 保留下来的差异

三把 `EVALUATION_LOCK` 仍是三把，作为 `&Mutex<()>` 参数传进 `run_round`。合成一把会让预算与异常
互相排队——它们本来可以并发评估。**合并的是实现，不是并发度。**

---

## ADR-ARCH-180 乐观写入的三处守卫，是三个「只在快连点时才错」的判断

预算、用量异常、额度提醒三处设置页各写一遍：

```
乐观写入本地 → 调后端
→ 响应回来时若已被更晚的一次保存顶掉，就什么都不做
→ 失败时同样先判断世代，再决定回滚与报错
→ `saving` 复位也只归当前世代
```

**四条规则里有三条是世代判断**，而它们错在哪一眼看不出来：没有世代判断时，快速连点会看到界面
闪回旧值——不是崩溃，不是报错，只是「怪怪的」。

### 收的时候守住两条边界

1. **`saving` / `error` 留在各 hook**：它们同时被读取路径使用（读失败也会 `setError`），不属于
   「保存」这一层。这是 ADR-176「多出来的那句留在调用点」的同一判断。
2. **`run` / `parse` / `failureMessage` / `context` 作为参数传入**，不合并成一张“后端命令表”：
   那是各 hook 自己的知识，合并只会让一个文件变成四件事的注册表。

### 测试怎么写

重点不是「保存成功」，而是**旧响应被丢弃**：用一个可控 Promise 挂住第一次保存，跑第二次，再放出
第一次的响应，断言 `setSettings` 的调用次数没有增加。**能证明守卫存在的测试，必须在没有守卫时
失败。**

---

## ADR-ARCH-181 把默认值抄到调用点，等于让默认值有了十个副本

`normalizeStatsQuery` 一直支持「省略即中性」。但八处生产调用点仍逐字写着
`machines: []`、`tools: []`、`models: []`、`search: null`、`tokenMode: 'effective'`。

后果不是「啰嗦」，而是：**改口径要在九个地方改**，而漏掉的那一处不会报错——它只是显式地传了一个
已经过时的默认值，后来的默认变了它不跟。

### 敢删的前提是两条等价性测试

1. 省略维度与显式给中性值 → `normalizeStatsQuery` 结果相等，且 `statsQueryKey` 相等；
2. 只写变化的维度 → 其它维度仍是中性值，不会丢。

没有这两条，「删掉看起来一样的参数」就只是猜测。

### 保留的例外

`devMock*` 保持完整形状：它模拟的是**线上输入**，而这个函数的默认值是给**调用方**用的便利。
替身与生产者该长什么样，不该由便利层决定。

---

## ADR-ARCH-172 `claimCloudMutation` 拆成两层：领取句柄与「确认」是两件事

额度页有五个入口会改云端状态（切换同步、立即同步、两个删除、自定义端点）。它们各自要写一遍：

```ts
invalidate in-flight read; const mutationId = beginRequest(...); setBusy(settings: true);
// 每次 await 之后：if (!isCurrent(binding) || !isCurrent(mutationId)) return ...
// 收尾：if (isCurrent(mutationId)) setBusy(settings: false);
```

**三件事必须成套**：领取世代 → 每次 `await` 之后复核 → 收尾只在仍是当前世代时解除忙碌。
少写任何一条都不会让测试变红——它只在「操作期间切了账户或设备绑定」时出错。

但五个入口里有三个还多一步：**危险操作要先弹确认**。`await confirm(...)` 期间用户完全可能切换
账户，所以确认返回后必须**再比一次** `quotaBindingId`；漏掉它，删除请求会落在用户已经离开的那个
账户上。

于是拆成两层，而不是把「确认」也塞进领取里：

| 层 | 职责 | 谁用 |
|---|---|---|
| `beginCloudMutation()` | 只做三件套，返回 `{ isCurrent, release, applyStatus }` | 五个入口全部 |
| `claimCloudMutation(prompt)` | `确认 → 复核绑定 → beginCloudMutation()`，取消或绑定已变返回 `null` | 三个危险入口 |

**判断标准**：把「等待用户输入」和「领取世代」放一起，会让不需要确认的两个入口被迫吞下一个永远
返回 `true` 的确认参数。**拆开的依据是「有没有一步是等外部输入」，不是「有重复」。**

---

## ADR-ARCH-177 三类提醒的投递是策略，不是实现细节

预算、用量异常、额度三类提醒各自算完「要发哪些」之后，做的是同一件事：

1. 逐条发桌面通知——**发失败只记日志**，不能因为通知发不出去就让整轮提醒失败；
2. 无论通知成功与否，都按各自的 `AlertKind` 转发 webhook（用户可能只开了 webhook）。

这两条**是策略**。此前它在两个模块的 `run_alerts` 里各写一份，第三类（额度）又写一份；改一处忘
另一处时，某一类提醒就会在某条路径上悄悄不转 webhook。

收成 `alert_delivery::{DeliverableAlert, deliver_alerts}`。三类 `PlannedAlert` 字段不同（预算用
`rule_id`、异常用 `id`），但**投递只关心三样**：标题、正文、可选费用。trait 就只要这三样。

### 一个容易看漏的约束

`src-tauri/tests/quota_parser.rs` 用 `#[path]` 把提醒模块拉进集成测试，因此也需要
`alert_delivery`。那里的桩**只发通知、不转发 webhook**——因为测试环境没有 webhook 端点。

这正是 ADR-ARCH-178 的场景：替身只替「不可用的那一半」。「转发 webhook」这一半在这里确实不可用，
而「发通知」这一半是可用的，所以不能一起替掉。

---

## ADR-ARCH-185 状态页的数字必须由机器核对

`docs/architecture/README.md` 顶部的状态表长期是**手写**的。两次上线判据时立刻抓到两处漂移：

- ADR 条数写着 129，实际 132；
- `commands/mod.rs` 写着 10,115 行，实际 10,090 行。

漂移的方向没有规律（有时多了有时少了），所以「记得更新」这种提醒没有用。

判据只核**能从仓库算出来**的四类数字：

| 核什么 | 怎么算 |
|---|---|
| ADR 条数 | `decisions.md` 里 `^## ADR-ARCH-` 的标题数 |
| `commands/mod.rs` 行数 | 读文件数行 |
| `i18n/zh.ts` / `types.ts` 行数 | 同上 |
| 文案基线条数与文件数 | 读基线 JSON 求和 |

**断言类的文字不核**（比如「三个大文件都拆完了」）——机器核不了的东西塞进判据，只会制造误报。
「只核能算出来的」这条边界，比判据本身更重要。

延伸教训：**一个会持续增长的文件，它的行数写在状态页上就一定会漂**。要么别写，要么让机器核。
`i18n/zh.ts` 的行数在本段漂过两次，正是这条的实例。

---

## ADR-ARCH-190 文档表与判据必须同源

三张最容易漂的表：**脚本索引**（哪条 `npm run X` 由哪个脚本实现）、**状态页**（数字）、
**架构地图**（分层表）。

架构地图的「层」一栏是手写的层名列表，而 `check-architecture.mjs` 里的 `LAYER_ORDER` 才是分层
判据真正用的顺序。两者分叉的后果是：**判据按 A 序判、文档按 B 序写**，谁都没错，但读文档的人
得到的地图是假的。

判据改为「地图里的层名与顺序必须逐项等于 `LAYER_ORDER`」，`test:architecture` 34 → 36 条。

**通用做法**：文档里凡是「复述某个代码常量」的表，都该由判据双向核对。复述就是第二份事实源，
不核就等于允许它悄悄变旧。

---

## ADR-ARCH-196 三件成套的步骤写了两遍，就是两处会各自忘记的语义

`sync_to_supabase_locked` 里这三行出现了**两次**（清库之前、清库之后各一次），变量名都一样：

```rust
let mut gateway_hours = gateway_cloud::collect_hours(...)?;
sync.history_guard.retain_complete_hours(&mut gateway_hours);
let gateway_deferred = !gateway_hours.is_empty() && codex_rebuild_pending(...)?;
```

**顺序本身是语义**：不完整的小时如果没被 `retain_complete_hours` 丢掉，`deferred` 判断会看着它们
说「没必要等」，于是把合并后的半份数据推上去——违反 `dashboard-stats-v2` §2.5，而**不会有任何测试
变红**（那条不变量只在不完整的旧历史与网关接管同一小时时才成立）。

收成 `sync_history_guard::UploadHours { hours, deferred }` + `collect(&sync)`：这个模块本来就负责
「哪些小时可以上传」，把决定放在拥有它的地方，而不是留在两个调用点。

**判断标准**：重复的若是「几条必须一起成立的步骤」，合并的价值不是少写两行，而是让
**漏掉其中一步这件事变得无法表达**。

---

## ADR-ARCH-197 纯数据变换不该长在事务主流程里

`sync_to_supabase_locked` 里有约 105 行是「原始行 → 按小时的上传主体」：分组、累加、算费用、
拼 payload。它与事务、租约、云调用、单飞状态**全都不相干**，却一直长在同步主流程里，原因只是
「它需要 `raw_logs`，而 `raw_logs` 在这里」。

外迁成 `aggregate_sync_payloads(raw_logs, skip_hours, machine, user, prices, dirty)` 之后，主体
366 → **276 行**，剩下的是编排。

### 顺手抓到的第三份副本

```rust
let unique_key = format!("agg_{}_{}_{}_{}", key.machine_id, key.tool, key.model, key.hour_bucket);
```

`gateway_cloud::unique_key` 与 `Bucket::unique_key()` 已经各有一份同样的拼法。**第三份的出现方式
永远是「我手里正好有这四个字段」**——不是有人决定再写一份，而是没人知道已经有了一份。

改法是 `key.unique_key()`：聚合键本来就来自 `Bucket`，让它自己拼。

### 契约测试必须跟着搬

`project_dimension_guard_tests` 断言「发出去的 payload 带哪些键、不带哪些键」，它 `between(...)`
扫的是某个函数的源码。**代码搬走而断言留在原地**时，测试会因为找不到锚点而失败——这算是好事
（它至少红了）。更容易漏掉的是另一种：断言扫的是拼接后的整条链，搬走之后仍然通过，但被搬走的
那一半已经没人看了。

所以这条测试的写法是「扫整条链的签名列表」，**每拆一刀就往列表里加一个签名**。

**一条通用判断**：一个函数里同时有「编排」和「纯变换」时，先看纯变换那部分需要什么——如果它
只需要值（不需要 `&self` 的状态、不需要事务），它就该独立成函数，并且可以单测。

---

## ADR-ARCH-198 判据上线前先量误报，历史文档永远不该被「修正」

想把「文档里引用的路径必须存在」变成判据。第一版按「所有反引号里的路径 + 八个候选根目录」扫，
**2,144 条里 405 条报错**——裸文件名（`runner.rs`）、运行时才生成的数据文件、带省略号的写法都解析
不到。这样的判据上线当天就会被关掉。

逐步收窄，每一步都重新量：

| 口径 | 失效数 | 说明 |
|---|---|---|
| 全部路径 + 8 个候选根 | 405 / 2,144 | 误报淹没真信号 |
| 只认根相对写法（`src/`、`src-tauri/`…），全量文档 | 13 / 279 | 剩下的多数是历史记录 |
| 同上，只扫**当前事实类**文档 | **0 / 279** | 可以零容忍 |

### 两份文档不能被这道判据管

`decisions.md` 与 `history.md` 写的是「**当时**某个东西在哪儿」。把它们里的旧路径改成新路径，
等于篡改记录——一份说「我们把 `useTheme` 从 utils 搬到 hooks」的 ADR，如果路径被改成新位置，
读者就再也看不出搬过什么。

**「当前事实」与「历史记录」是两类文档，同一条判据不能同时管它们。**

### 另一个自指的坑

这条待办第一版在正文里用反引号写着那两个失效路径（为了说明「它抓到了什么」），结果**判据把这条
笔记本身也报了出来**。记录「某处路径已失效」时，不要把它写成路径形态。

**通用做法**：判据的作用域要按「这段话是在描述现状，还是在描述历史/提案」来划，而不是按文件后缀
或目录来划。

### 后来扩过的两次作用域

1. 纳入了 `docs/contracts/*.md`——机器契约描述的是「现在必须成立的东西」。
2. 扫描前缀从 `src|src-tauri|scripts|supabase|apps` 扩到加 `fixtures|tests|e2e`——这三个前缀只出现在
   仓库里，不会有「运行时生成」的情况。**扩完当场抓到一处**：`tests/quota_parser.rs` 实际在
   `src-tauri/tests/` 下。

`docs/` 前缀**仍然排除**：① 公开仓库只发布文档的子集，`docs/task-logs/…`、`docs/BACKLOG.md` 是内部
溯源标记；② 设计稿会写「建议新建 `docs/contracts/x.md`」，那是提案不是现状。

---

## ADR-ARCH-201 Rust 侧的「默认值十个副本」：三个查询类型共享同一张过滤表

`LocalStatsQuery`、`UsageDetailsQuery`、`EntityDashboardQuery` 的可选字段**逐个**都带
`#[serde(default)]`——结构体自己已经声明了「缺省 = None」。但 Rust 侧的构造点仍然把这一串 `None`
手写出来：13 个文件、303 行。

各加一个 `Default` 派生，调用点写 `..Default::default()`，**303 行 → 0**。

### 为什么不是「合并成一个结构体」

三个类型确实共享同一张过滤表（`machines` / `machine` / `tools` / `tool` / `models` / `model` /
`search` / `token_mode` / `start` / `end`），诱惑是抽一个 `StatsFilters` 然后 `#[serde(flatten)]`。

没这么做，因为**它们是三条不同的 IPC 契约**：`scope` 只有云端查询有、`entity` 只有实体查询有、
`cursor` / `limit` 只有明细查询有。`flatten` 会把三条契约合成一条，于是：
新增一个字段时，「哪几条命令该接受它」这个问题从类型上消失了，只能靠文档和评审。

**合并的是默认值，不是契约。** 这条与 ADR-ARCH-196 是同一个判断的两面：能合并的是「必须一起成立的
东西」，不是「目前长得一样的字段」。

### 一个可推广的判据

看一个结构体字面量里 `field: None,` 的比例：**当一个类型的大多数字段在大多数构造点都是 `None`，
那这些 `None` 就是默认值，不是数据。** 默认值属于类型，不属于每个调用点。

---

## ADR-ARCH-203 模态框焦点生命周期：四处收成一份，另三处有意不并

`ConfirmDialog`、`QuotaSection` 的 Claude 预览、`QuotaExperimentalPlansCard` 的实验套餐风险弹窗、
`FirstRunGuide` 里有四段**逐行相同**的骨架：

```ts
const previous = document.activeElement instanceof HTMLElement ? document.activeElement : null;
const frame = requestAnimationFrame(() => cancelRef.current?.focus());
// Escape → 最新回调；其它键 → trapTabKey(…)
return () => { cancelAnimationFrame(frame); removeEventListener(…); previous?.focus({ preventScroll: true }); };
```

差异只有三个参数：初始焦点目标、Tab 选择器、Escape 回调。收成
`useModalDialogFocus({ onEscape, initialFocus, tabScope })`。

### 为什么值得收：三条只在边角上出错的不变量

1. 焦点必须在卸载时**恰好恢复一次**——早恢复会让对话框还开着却把焦点丢到背后；
2. Escape 必须调用**最新的**回调（所以内部有 `onEscapeRef` 一层，依赖数组为空也不会调旧闭包）；
3. 卸载时必须**取消那一帧**，否则焦点会被一个已经消失的对话框抢走。

三条都不会被普通用例覆盖，抄四遍就是改一处忘三处。`useModalDialogFocus.test.tsx` 逐条钉住。

### 为什么另外三个弹窗**不并**

`EntityDashboardModal`、`ModelsDevImportDialog`、`DashboardDisplayPreferencesDialog` 看起来也是
同一段，但它们各自有四条不同：

| 差异 | 谁 |
|---|---|
| 同步聚焦（无 rAF） | 模型导入 |
| 聚焦目标取决于关闭按钮是否 disabled | 模型导入 |
| Escape 有「保存中不关」的条件 | 模型导入 |
| effect 依赖 `[modelKey]`，切换模型时**重新聚焦**是有意的 | 模型导入 |
| 恢复焦点**不带** `preventScroll` | 三者都是 |

把它们并进来会让上面任何一条变成「参数」，而参数化的默认值会掩盖差异——正是 ADR-ARCH-170 说的
「合并前先把差异列成表」。**合的是同一段语义，不是长得像的代码。**

### 一次连带的分层修正

hook 起初从 `../components/anchoredPopover` 取 `trapTabKey`，`check-architecture` 立刻报
「hooks 不得依赖 ui」。于是把 `FOCUSABLE_SELECTOR` / `focusablesWithin` / `trapTabKey` 搬进
`src/utils/focusTrap.ts`（纯 DOM、无 React），`anchoredPopover` 只再导出——既有导入面不变。

**判据在这里起的是「设计约束的守门人」作用**：如果没有这条分层判据，这个反向依赖会悄悄留下来，
而 `hooks` 与 `components` 的边界就此失效。

---

## ADR-ARCH-205 安卓的加密信封：合并两份，白名单第三份

`DashboardCache` 与 `QuotaCache` 的 `encrypt` / `decrypt` 逐行相同：`Base64(iv) + "." + Base64(payload)`、
`AAD = preferenceKey`、`GCM_TAG_BITS = 128`。只有密钥别名、报错文案与测试替身的注入方式不同。

**这不是普通重复，是落盘格式**：三条里任何一条在两个实现之间漂开，就会有一半缓存读不出来；而
**没有任何测试比对过两份实现是否一致**。收成 `AesGcmPreferenceCipher(keyAlias, envelopeLabel)`，
`QuotaCache` 的实现变成两行适配器，`DashboardCache` 的 `testCipher` 钩子原样保留。

### 判据上线时抓到第三份，但它**不该合并**

`SessionStore.kt` 也用同一套 `Cipher.getInstance("AES/GCM/NoPadding")` + 128 位标签。差别有两条，
按 ADR-ARCH-170 的办法先列表：

| | 偏好项缓存（两份） | `SessionStore` |
|---|---|---|
| 信封 | 一个字符串 `iv.payload` | 两个独立偏好键 `KEY_IV` / `KEY_PAYLOAD` |
| AAD | 绑定 preference key（防止块在键之间被调包） | 无 |
| 存什么 | 看板/额度快照 | 会话令牌（access/refresh token） |

合并会改变**已经落盘的会话格式**，需要迁移与回滚方案——那是数据格式决策，不是机械合并。所以判据
写成**带理由的白名单**：`AesGcmPreferenceCipher.kt` 与 `SessionStore.kt` 允许，第三份报错。

**白名单的意思不是「允许两份」，而是「这两份各有理由，第三份不行」**——理由写在判据旁边的注释里，
而不是只留在这次提交说明里。

### 顺带确认的一件事

安卓改动在本机**可以验证**：`npm run android:check:offline` 会把 main + test 两个源集真的编译一遍，
并用 `android.jar` 桩跑完 87 个 JVM 测试类，不需要 gradle / SDK / 模拟器。此前「Android 侧在本机
无法验证」的判断是错的，它让整个 Android 侧在任务池里被标成了「做不到」。

---

## ADR-ARCH-206 契约没人引用，等于不存在

审计「每份契约是否被实现或测试引用」时发现三份**零引用**：

- `behavior-analysis-local-v1`（本机行为分析）
- `gateway-safety-v1`（本机网关能力与资源边界）
- `legacy-codex-restore-v1`（旧版配置只恢复桥）

三份描述的行为都**真实存在**（`build_local_behavior_analysis`、`src-tauri/src/gateway/`、
`gateway_legacy_*` 两条命令），所以不是死文档。问题是**改这些行为的人不会知道有这份契约**——而契约
的全部价值就是「改之前先看它」。

### 做法

架构地图新增 §5.1「本机契约」，把 11 份非跨端契约连同实现位置列出来；第 23 条判据要求每份契约
至少被 `src/`、`src-tauri/src/`、`tests/`、`supabase/`、`scripts/`、`docs/architecture/` 之一引用
（契约目录自身不算，否则每份都「被自己引用」）。

### 为什么不把引用写在代码里

更自然的做法是在实现模块的注释里写「见契约 X」。本轮试过，但那两处是 Rust 文件——**改 Rust 就要
跑 cargo 门禁**，而当时画布锁被占。所以先落在架构地图：**地图本来就是回答「谁拥有什么、规矩在哪」
的地方**，契约引用放在这里同样可发现，而且不需要编译。

代码里再写一遍是后续可以做的（不是必须）：判据只要求「至少一处引用」，两处引用不算错。

### 一条可推广的判据形状

**「某类文档必须被某类东西引用」** 是成本很低的活判据：它不需要理解内容，只需要一个 grep 面的定义。
同类可推广的还有「每个 `check-*.mjs` 必须接进 `npm run check`」（已有）与「每个判据必须有测试」（已有）。

---

## ADR-ARCH-207 状态页的行数判据只核了「最大的那个」，其余七处没人管

第 185 条判据上线时只核三处行数：`commands/mod.rs`、`i18n/zh.ts`、`types.ts`。而状态页上还有
**七处**「路径 + 行数」的说法（`gateway/server.rs` 1,914、`quota/antigravity.rs` 1,778、
`devMockTauri.ts` 2,738、安卓两个最大文件、`quota_sync/{tests,mod}.rs` 3,289 / 2,246）——它们同样
会随代码漂，同样没人管。

**为什么当时漏了**：那三处是「最显眼、最常改」的，其余是「顺手写上的背景数字」。而背景数字恰恰最
容易长期漂：没人会为了它跑一遍判据。

改法是把规则**泛化**，而不是加七条：扫状态页里所有 `\`路径\` N,NNN` 的说法，路径能解析到就核行数
（解析不到就跳过——`Ledger*.kt` 这类通配不是真路径）。花括号简写
`quota_sync/{tests,mod}.rs` 不是真路径，单列一条把它展开成两个文件。

实测覆盖 **10 处**，双向验证过（把 `gateway/server.rs` 改成 1,999 → 判据报错；改回即通过）。

**一条通用判断**：判据上线时只覆盖「最显眼的那几处」是常态。过一段时间要回来问一次：
**同一类说法在这份文档里还有几处没被覆盖？** 泛化一条规则，比加 N 条特例便宜得多。

---

## ADR-ARCH-208 判据的测试只跑真实仓库，等于只证明了「今天仓库干净」

审计 41 个导出函数时发现一件值得钉住的事：34 条判据**都有**构造违规的夹具用例，7 个辅助函数
（`buildGraph`、`collectSourceFiles`、`isSourceFile`、`layerOf`、`toRepoPath`、`formatReport`、
`documentedLocalOnlyGates`）没有——那是正常的，它们不是判据。

问题在于**这条好状态没有任何东西守着**。新加一条判据时，最省事的测试写法是：

```js
test('真实仓库没有 X', () => assert.deepEqual(findX(process.cwd()), []));
```

它绿得很快，但它证明的是「今天仓库干净」，不是「判据会报警」。判据失效（正则写错、字段改名、
异常被吞）时，这种测试**照样绿**。

于是加第 24 条判据（元判据）：`check-architecture.mjs` 里每个导出的 `find*` 都必须有一个测试块
同时满足「调用了它」与「用了 `fixture(` / `writeDecisions(` 构造出来的违规样本」。

### 它上线时先抓到了自己

元判据自己没有夹具用例 → 立刻报「`findJudgeWithoutViolationFixture` 只跑真实仓库」。补上测试后通过。

### 顺带修掉元判据自己的一个 bug

第一版用 `tests.split('
test(')` 切块，**文件第一行就是 `test(` 时切不开**，第一块会把整份文件
吞进去，于是所有判据都被判成「有夹具」。是夹具用例抓到的——这正是这条判据存在的意义。

---

## ADR-ARCH-209 持久化清单只管桌面，安卓那一半从来没有清单

`state-files.md` 的标题是「持久化文件与状态所有权」，第 8 条判据双向核对着它——但它核的只是
**Rust 侧的 `*_FILE` 常量**。安卓是另一套存储（SharedPreferences + Android Keystore），
**13 个偏好文件一个都没登记**。

风险与桌面同类，而且更直接：改一个偏好文件名，`tokenledger_mobile_session` 里的加密会话就悄悄没了
——用户莫名其妙被登出；改一个 Keystore 别名，旧密文再也解不开。这两件事都不会有测试变红。

补法：`state-files.md` 新增「安卓侧的持久状态」一节，按「丢了会怎样」分档（强制重登 / 重新拉取 /
回默认 / 重复提醒一次），并写明 Keystore 别名的后果。

第 25 条判据只核**一个方向**（代码 → 文档）：每个 `getSharedPreferences("…")` / `PREFS_NAME = "…"` /
`PREFS = "…"` 的名字都必须出现在清单里。反方向（文档多写的行）由人维护——文档里可以写「这一档已经
没有人用了」这类说明，机器分不清。

**它上线时立刻抓到三个漏登记的名字**：`tokenledger_widget_writer`、`tokenledger_widget_routing`、
`tokenledger_widget_routing_live`——我在表格里用了 `_widget_writer` 这种简写，机器不认简写。

### 一条通用判断

**「清单类文档」的判据很容易只覆盖了一半。** 这里的分界线是「哪一侧的代码在写它」：桌面写文件、
安卓写偏好，两套存储、两份清单、两条判据。上线一条清单判据之后，要回来问一次：**还有哪一侧的存储
没人管？**

---

## ADR-ARCH-210 「私有临时文件」的 0600 必须在创建那一刻成立，而它被抄了三遍

三处各自写着同一段：

```rust
let mut options = OpenOptions::new();
options.write(true).create_new(true);
#[cfg(unix)]
{
    use std::os::unix::fs::OpenOptionsExt;
    options.mode(0o600);
}
```

`private_app_data::atomic_write_private` 内部、`query_snapshot`（统计快照先建空文件再 `ATTACH`）、
`gateway/agent_config/transaction`（网关配置事务暂存）。

**为什么这不是「三行重复无所谓」**：这条不变量是**临时文件从创建那一刻就是 0600**——不是先建再
chmod（两者之间有一个窗口，同机其他用户能读到内容）。它保护的是会话日志、统计快照与**带 key 的
网关配置**。

而且漏掉 `mode(0o600)` **不会有任何测试变红**，并且**只在 unix 上体现**：CI 跑 Linux，开发机是
Windows——本机永远看不到这个问题。

收成 `private_app_data::create_private_temp_file(path) -> io::Result<File>`，三处都改用它；补一条
`#[cfg(all(test, unix))]` 断言：文件创建后 `mode & 0o777 == 0o600`，且 `create_new` 不覆盖已有文件。

### 一条通用判断

**「只在另一个平台上生效的安全属性」是最容易长期无人守的一类。** 它有三个特征同时成立：
抄起来只要五行、错了不影响本机、CI 上错了也只是一条测试没写。遇到这种属性，第一件事是把它的
**创建方式**收成一处，第二件事是在**那个平台**上加断言。

---

## ADR-ARCH-211 「本地全绿、CI 红」是怎么发生的：`typecheck:e2e` 只在 CI 里跑

`npm run check` 的设计目标是「合并门槛，本地跑得出来」。但它比 CI 少了四步，其中三步是合理的
（`build` 要桌面工具链、`supabase:verify:release` 要本地容器、`test:e2e` 要 Playwright 浏览器），
**第四步 `typecheck:e2e` 是纯 `tsc`，什么都不需要，却一直只在 CI 里跑。**

后果不是理论上的。类型从 `hooks/useBudget.ts` 迁到 `utils/contracts/budget.ts` 时，
`e2e/budget.spec.ts` 的 import 没跟着改；本地全量门禁全绿，因为没有任何一步会去检查 e2e 的 import。
**这一步一跑就红三条**，另外还暴露一个死掉的辅助函数（`switchPage`）和 `import.meta.env` 缺类型。

修法三件：

1. `run-checks.mjs` 补上 `typecheck:e2e`；
2. `e2e/tsconfig.json` 的 `types` 补 `vite/client`（`import.meta.env` 的类型来自它）；
3. 第 26 条判据：**CI 里每一步 `npm run X` 都必须在本地 `run-checks.mjs` 里有对应步骤，除非列进
   豁免表并写明原因**。豁免表现在正好三条，每条一句为什么。

### 判据自己踩的老坑

第一版判据把 YAML **注释**里的「本地 `npm run check` 里跑」当成了一步，于是报 `check` 缺失。
剥掉注释后正常——这是 ADR-ARCH-144「判据的输入必须是会被执行的东西，不是提到它的文本」的第三次
复发。**每次写「扫描配置/文档里的命令」这类判据，第一件事都应该是剥注释。**

### 一条通用判断

**「本地门禁」与「CI」是两份清单，会各自漂。** 它们漂开的方式很隐蔽：本地绿、CI 红，而且只有下一次
推送才发现。把两者做成机器比对（带豁免表），比在文档里写「记得同步」可靠。

---

## ADR-ARCH-212 `check-required-gates` 点名的门禁，也必须真的存在

`check-required-gates.mjs` 决定「改了哪类文件，PR 里必须跑哪些门禁」。它按**名字**引用 npm 脚本
（17 个名字）。名字一旦被改（`check:architecture` → `check:arch`），引用就指向一个不存在的命令，
而**不会有任何东西变红**——改契约的人会照着提示跑一条跑不通的命令，或者干脆跳过。

这与 ADR-ARCH-185 那条「索引里的 `npm run X` 必须真的存在」是同一类：**名字是软引用**。
区别只在于这次引用方是门禁机制本身，失效的后果更重。

第 27 条判据：`gates: [...]` 里每个名字都必须是 `package.json` 里的脚本，或在**伪门禁白名单**里
（`android-compile` / `android-screenshot` / `diff-check` / `supabase-regression`），每条白名单都写
清楚由什么承载。

### 为什么留白名单而不是要求「都必须是 npm 脚本」

那四个动作没有独立的 npm 脚本：编译与截图由 gradle 任务承载、`diff-check` 就是 `git diff --check`、
Supabase 回归在无本地容器时是手工动作。**给它们各自造一个 npm 脚本只会多一层转发**（浅模块），
不如在判据里登记「这个名字由什么承载」。

---

## ADR-ARCH-213 README 里的构建命令是错的：`npm run tauri build` 从来不存在

`README.md` 的「从源码构建」写着：

```bash
npm install
npm run tauri build      # 桌面安装包
```

而 `package.json` 里**没有** `tauri` 这个脚本。真正的命令是 `npm run build`（它先跑
`version:check` 再调 `tauri build`）。照着 README 做的新人会得到 `Missing script: tauri`——
而**没有任何东西会变红**：文档不参与任何门禁。

第 28 条判据：`README.md` / `CONTRIBUTING.md` / `AGENTS.md` / `CLAUDE.md` / `VERSIONING.md` /
`docs/**`（除历史两份）里出现的每个 `npm run X`，X 都必须是 `package.json` 的脚本。

### 两处边界

1. **历史文档豁免**：`decisions.md` / `history.md` 会提到已经删掉的脚本（`build:all:local` 就是），
   那是记录，改了反而失真——与 ADR-ARCH-198 的分界线一致。
2. **`scripts.md` 交给已有的 `findDocScriptRefs`**：那条判据本来就在核「索引的触发列」，新判据不重复报。

### 判据的自指

第一版判据把 `scripts.md` 里我写的 **「文档里的 `npm run X` 必须存在」** 这句当成了一条真命令并报错。
改成「文档里点名的 npm 脚本必须存在」后正常——**描述命令的句子本身不该长得像命令**。这是 ADR-198
那条「记录失效路径时别写成路径形态」的同族问题，第二次踩。

---

## ADR-ARCH-215 零调用方的 IPC 命令要删，而删它的成本恰好证明了「IPC 面是一份契约」

审计「注册的命令」与「前端 invoke 的名字」时发现 `peer_sync_clear_config` **零调用方**：前端 0 次、
`docs/contracts/peer-sync-v1.md` 里也没有它。UI 的「清除」走的是 `peer_sync_shared_clear`（清共享
云端行），与它无关。它却完整地占着一整套面。

### 删一条命令要动六处

| 位置 | 为什么 |
|---|---|
| `peer_sync/mod.rs` 的 `#[tauri::command]` | 声明 |
| 同文件的 `clear_config` | 只被这条命令和它的测试用；留下就是死代码（`clippy -D warnings` 会红） |
| `lib.rs` 的 `generate_handler!` | 注册 |
| `build.rs` 的 `APP_COMMANDS` | **契约测试的第二份清单**（`tests/tauri-command-acl.test.mjs` 要求它与注册一一对应） |
| `capabilities/main-app.json` 的 `allow-peer-sync-clear-config` | 窗口授权 |
| `permissions/autogenerated/*.toml` + `gen/schemas/*.json` | 生成产物（两者都在 `.gitignore` 里，但本地要删，否则契约测试读到的清单对不上） |

**只删一半就会红**：这就是这份契约测试的价值——它把「IPC 面」变成了六处必须同时成立的清单。删掉
命令却漏掉 `APP_COMMANDS` 时，报的是「manifest and invoke handler must cover exactly the same
commands」，而不是某个功能悄悄消失。

### 顺带确认的两件事

1. `permissions/` 与 `gen/schemas/` 都被 gitignore：它们是生成产物，**改它们不影响提交**，但不改
   本地就会让契约测试失败。这一点值得记住——`git status` 干净不代表门禁是绿的。
2. 那份契约测试里 **156 → 155** 是唯一的「硬编码计数」，改它之前要先让两侧清单一致；顺序反了会
   得到一条看不懂的 `deepEqual` 失败。

---

## ADR-ARCH-226 错误提示的 state 存**词表键**，不存译文

`useEntityDashboard` 过去把中文句子塞进 `setEntityError`，state 被组件原样渲染。两个后果：

1. 英文界面下这些提示是中文；
2. **切换语言后，已经显示的错误仍是旧语言**——state 里是译好的字符串，不是「哪条键 + 什么参数」。
   这类提示偏偏会一直留着（错误在重试成功前不清），所以用户最容易撞见。

### 形状

```ts
type LocalizedText = { key: MessageKey; vars?: Record<string, string | number> } | { text: string };
```

- `{ key }`：我们自己的提示，词表里有译文，切语言跟着变；
- `{ text }`：外部原文（Rust 的错误串、第三方报错）——**没有词表条目，原样显示**，不要试图翻译它；
- `LocalizedError` 让中间层（hook → App → 组件）只搬运、不翻译；渲染处 `renderLocalizedText(error, t)`。

两种来源必须能共存：一个字段既有「我们的话」也有「别人的话」，用同一个类型表达，而不是靠约定
（比如「看起来像中文就当自己的」）。

### 为什么不能只换成 `t()`

最省事的做法是把 `setError('中文')` 改成 `setError(t('key'))`——**它只修了第一个后果，第二个照旧**：
存进 state 的仍是那一刻的译文。判断标准是「这段文本要不要在语言变化时重算」，要，就必须存键。

### 一条测试专门钉住它

以 `{ key: 'entity.unavailable' }` 渲染 → 断言中文 → 切到 `en` → 断言英文。**把 state 改回存译文，
这条测试就会红**——这是「能证明守卫存在的测试必须在没有守卫时失败」的又一次应用（ADR-ARCH-180）。

另外两个 hook（`useBehaviorAnalysis` 3 条、`useBehaviorAnalysisSession` 6 条）已按同一形状改完；它们的测试也从断言中文句子改成断言键（`{ key, vars }`），措辞改了测试不会跟着红。

`useBehaviorAnalysisSession` 里还顺手收掉一个容易漏的点：`windowLabel` 把两段日期拼成
「A 至 B」——**连接词也是文案**，英文用 `–`。

## ADR-ARCH-227 安卓 i18n 走原生资源、分期迁移，并先立「中英成对」判据

安卓侧 1,648 条中文字面量 / 125 个文件。一次机械迁移是做不到的——每条都要判断它是**文案**还是**数据**
（`QuotaLabels` 里 `5 小时窗口` 是识别器要匹配的上游标签，翻掉就认不出来了）。

所以分期，并且**先立判据再迁移**：

1. **判据先行**：`values/` 与每个语言限定符目录的 `<string>` 键必须双向成对。加中文只写 `values/`
   是「翻译了一半」最常见的样子，编译器不管、`check:copy` 也不管（它管 Kotlin 字面量），
   于是它会一直躺到某个英文用户截图。实测当前 33 对是齐的，所以零容忍。
2. **只比语言目录**：`values-night` 是「夜间模式只写差异」，天然是子集。把它算进「必须成对」
   会立刻满屏误报——判据的边界比规则本身更容易写错（ADR-ARCH-198 的又一次）。
3. **第一批选「我的」页**（`V2MeSection.kt`，57 条）：它整页都是文案、没有数据混在里面，
   且所有调用点都在 composable 里，`stringResource` 直接可用。
4. **一个签名改动换来的**：`budgetAlertMeta(...)` 是普通函数（纯 Kotlin 单元测试也在用），
   读资源就得 `@Composable`。这是这套迁移唯一无法避免的形状变化——**资源必须由 `Context` 解析，
   纯函数拿不到**。以后每个文件都会遇到同一条分界线：能进 composable 的进 composable，
   进不去的把 `Context` 显式传进去，不要为了「保持纯函数」再自建一份 Kotlin 词表。
5. **不照搬桌面的自建词表**。桌面那套 `zh.ts`/`en.ts` 是因为它没有平台资源系统；
   安卓有 `values-*/strings.xml`、有系统的语言回退、有翻译工具链，自建一套等于把两边的好处都丢掉。

### 剩下的怎么排

顺序：**设置 → 额度 → 看板主屏**。每批把该包的基线调到 0，`check:copy` 的安卓基线随之下降；
每批都要 `npm run android:check:offline`（本机可跑，不需要模拟器）。
「设置」这一批已完成为样板：56 条资源 + 一条拼接句合并 + 一个函数改 `@Composable`。

## ADR-ARCH-228 壁纸预览跟随语言，但**原生渲染器**要先把语言送过去

`LiveWallpaperView` 是前端预览，跟随语言是直接的：24 个 `wallpaper.*` 键、五处 `Intl` 改成
`localeForLang(getLang())`、`error` 存键（ADR-ARCH-226 同一形状）。

它顺手暴露了一件事：**原生渲染器那一半没法这么改**。`src-tauri/src/wallpaper/` 里有 43 条中文字面量
（`mod.rs` 16、`panels.rs` 15、`lockscreen.rs` 9、`stats.rs` 3），它们是画到壁纸图片上的文字。

问题不在翻译，在**语言从哪来**：

- 界面语言只存在于前端（`localStorage` 的 `tokenledger.lang.v1`）；
- `AppSettings` 里**没有**语言字段，Rust 侧根本不知道用户选了哪种语言。

三条路，代价差别很大：

1. **给 `AppSettings` 加语言字段**：要动持久化 schema（`*_SCHEMA_VERSION` 递增 + 迁移），
   而且立刻产生「设置里的语言」与「localStorage 里的语言」两份真相——两份真相迟早不一致；
2. **渲染命令带 `lang` 参数**：`AppSettings` 不动，前端每次调用把当前语言传过去。
   壁纸是「生成一张图」，调用点都在前端，参数天然可用；
3. **Rust 侧自建词表**：等于把已经收口的那套东西再造一遍，直接否掉。

### 当天更正：方案 2 走不通，因为自动化那条路没有前端

上面写着「推荐 2」，写完去核调用链就发现它不成立：

`perform_wallpaper_update(app, target)` 是**定时刷新**的入口（`&AppContext`，没有语言参数），
它内部照样调 `render_desktop_wallpaper(...)` / `draw_lockscreen_wallpaper_image_with_stats(...)`。
也就是说壁纸有两条渲染路径：**用户点预览**（前端在场，能带 `lang`）与**定时重画**（前端不在场）。

方案 2 只覆盖第一条。结果是同一台机器上，手动刷新出来的壁纸是英文、三十分钟后定时重画变成中文——
这比整块固定中文更糟：**语言成了「上次是谁画的」的函数**。

所以只剩两条：

- **A. 语言进 `AppSettings`**（要 schema 版本 + 迁移），并让前端只读它、不再另存 localStorage——
  把两份真相合成一份，代价是迁移与「设置里怎么改语言」的入口要一起改；
- **B. 原生壁纸**保持固定中文，与导出模板同一档（ADR-ARCH-226 附近的分类），并在文档里写清理由。

**这是产品决定，不是工程判断**：壁纸是「贴在自己屏幕上的东西」，它该跟界面语言还是该像导出件一样稳定？
两条都能自洽。在拍板前不动 Rust 侧——现在这 43 条固定中文是**已知且一致**的，不是缺陷。

这条 ADR 只记决定与代价，实现留给单独一批（见任务池）。

## ADR-ARCH-229 没人读的设计令牌不是「备用」，是误导

`:root` 里 17 个自定义属性从头到尾没有一次 `var()`。它们看起来像设计系统的底座，实际只有一种效果：
**让下一个读代码的人以为这里有用**。

最典型的是 `--heatmap-height`：它在四个断点各写了一遍（100 / 120 / 162 / 230px），
读起来是「响应式驱动的看板高度」。实际高度早就由 JS 算好了，四行声明一次都没被读过。
剩下十六个是同一类残骸：六档行高、两档字距、`--weight-heavy`、五个动效曲线、两个玻璃参数。

### 为什么以前没人发现

- **删掉不会红**：CSS 里没人读的变量既不报错也不影响渲染，只有「读代码的人被误导」这一种代价，
  而这是唯一一种没有测试会失败的代价；
- **看起来成组**：`--leading-tight/snug/normal/display/body/compact` 六行整整齐齐，
  谁也不会怀疑其中一行是死的——它们**全是死的**。

### 判据的边界：`@theme` 不算

Tailwind 4 的 `@theme` 块里，变量名本身就是给工具类用的（`text-x`、`bg-x`），
不能用 `var()` 计数。把 `@theme` 算进来会立刻满屏误报——这是这条判据唯一容易写错的地方，
也是 ADR-ARCH-198「判据上线前先量误报」的又一次应用。

「被引用」认两种：CSS/JS 里的 `var(--x)`，以及 JS 直接拿名字用
（`setProperty('--x', …)`、内联 `style={{ '--x': … }}`）。第二种必须算，否则会误删运行期才赋值的令牌。

实测清零后上**零容忍**判据（第 35 条），存量 0。

## ADR-ARCH-230 `macos_wallpaper_window.rs` 的主线程投递与成对取消收成一份

**背景**：`src-tauri/src/macos_wallpaper_window.rs` 的 `show_wallpaper_window` 与
`hide_wallpaper_window` 各写了一遍完全相同的主线程投递骨架：先用 `is_main_thread()` 判定是否内联执行，
否则经 `run_on_main_thread` + `Arc<AtomicBool>` 取消标记 + `mpsc::sync_channel(1)` + 5 秒
`recv_timeout` 等待结果，超时后置 `cancelled.store(true, Ordering::Release)`。两处差异只有主线程操作
与超时错误前缀（`timed out applying wallpaper window` / `timed out closing wallpaper window`）。
取消标记与超时是必须成对成立的不变量，此前仅因缺少 macOS 原生编译与验证环境而延后。

**决定**：抽出 `dispatch_with_timeout`（纯调度逻辑，接受可注入的 `on_main_thread` / `timeout` /
`schedule`）与 `run_on_main_thread_with_timeout`（接线 `is_main_thread()` 与
`app_handle.run_on_main_thread`），两处入口只传各自的错误前缀与主线程操作函数；同步补 4 条
`#[cfg(all(test, target_os = "macos"))]` 单元测试，直接钉住「主线程内联不调度」「调度结果与错误转发」
「超时后置位取消标记、迟到任务跳过执行」「调度失败透传」四条行为。

**放弃的替代方案**：只抽 `run_on_main_thread_with_timeout` 而不拆出可注入调度器的 `dispatch_with_timeout`。
那样仍无法在不拉起完整 macOS AppKit/Tauri 事件循环的情况下单测「超时后迟到任务不执行」这条最关键的不变量。

**代价**：文件内多一个仅 25 行的内部辅助函数；对非 macOS 平台零影响，在 macOS 上可通过
`cargo clippy --all-targets -- -D warnings` 与 `cargo test` 完整验证。

## ADR-ARCH-231 样式表死规则首批清理：动态前缀过滤 + 浏览器走查（-768 行）

**背景**：`backlog.md (P)` 登记了样式表中约 150 个零引用候选类名，其中混杂真死规则、动态拼接类名
（`is-*`、`kind-*`、`toast-*`、`quota-provider-state-*` 等）与已删除原型页的遗留样式。仅靠文本 grep
极易误删动态类，因此此前一直等待具备 Playwright 真实浏览器走查能力的环境。

**决定**：按三步闭环完成首批清理（7 份样式表净删 768 行）：
1. **建立全仓语料与动态前缀表**：扫描 `src/`、`src-tauri/src/`、`index.html`、`tests/`、`e2e/`、
   `scripts/`，先剔除所有模板字符串/拼接动态前缀命中的类（81 个），绝不碰动态状态类；
2. **逐块人工复核并删除真死簇**：清理 `src/index.css` 中已被 `live-wallpaper.css` 取代的旧动态壁纸区块
   （210 行，含 11 个四断点 `:root` 变量与 2 组 `@keyframes`）、旧设置表单与图例/骨架/入场动画类，清理
   `src/styles/model-workspace.css` 中 `src/prototypes/` 删除后遗留的 ~45 个 `.mw-*` 类，以及
   `gateway.css` / `shareCardModal.css` / `modelCostDistribution.css` / `usage-page.css` 的零引用规则；
   随后由第 35 条判据（ADR-ARCH-229）立刻抓出两枚仅被旧 `.toggle-row` 引用的孤儿令牌
   `--motion-toggle`、`--easing-ease` 并从 `src/styles/tokens.css` 同步移除；
3. **浏览器与门禁双验证**：通过 `check:architecture`、`test:frontend`、`build:web`（主 CSS 产物降至
   288.23 kB）、`check-bundle-budget`，并在 Playwright Chromium 与 WebKit 上跑通 9 页导航、设置、用量、
   路由组、网关请求日志、健康状态、会话详情及 `/?view=wallpaper` / `/#settings-wallpaper` / `/#dashboard`
   的 1200×800 与 1280×860 走查（0 异常、0 横向溢出）。

**有意暂留**：`src/index.css` 中的旧侧栏与设置导航簇（`.sidebar-*`、`.app-sidebar`、`.nav-item*` 等）
在 `tests/frontend-contracts.test.mjs` 仍有 5 条契约断言引用，留待后续先把守卫迁到生效样式表后再统一删除。

**代价**：不引入新的「死 CSS 判据」——静态扫描对动态拼接误报率高，仍沿用 ADR-ARCH-029 的分批人工复核 +
浏览器走查方式。

## ADR-ARCH-232 删原型后补回两条纯 Compose 静态守卫（字阶全仓 0 裸 sp、环境屏无常规控件）

**背景**：熵治理 248 删除 `src/prototypes/` 时，一并删除了 `tests/frontend-contracts.test.mjs` 里 13 条
读该目录的断言，导致原本挂在原型比对测试里的 Compose 侧字阶守卫（`LedgerFont` 8 档、11sp 下限、
`LedgerTypography` 15 槽、0 裸 `sp`）以及摆件环境屏无常规交互控件的防线出现空窗（`backlog.md (U)`）。

**决定**：在 `tests/frontend-contracts.test.mjs` 中以纯 Compose 为权威补回两条静态守卫：
1. **字阶与 Typography 守卫**：断言 `LedgerFont` 精确声明 8 档（11/12/14/16/20/24/32/40sp，下限 11sp）、
   `LedgerType` 全部经 `LedgerFont`、`LedgerTypography` 填满全部 15 个 Material 3 槽、`MainActivity.kt`
   不重复构造 `Typography(`，并将「禁止裸 `fontSize = \d`」的扫描范围从原先 2 个文件扩大到整个 Android
   `main` 源集（实测全仓 0 违规）；同步清理 `LedgerTheme.kt` 注释中对已删原型 CSS 的过时引用。
2. **摆件环境屏控件守卫**：扫描 `ui/ambient/*.kt`（去注释后），禁止出现 `Button`/`IconButton`/`Switch`/
   `Checkbox`/`Slider`/`TextField` 等常规交互控件；仅白名单 `V2AmbientQuotaWall.kt` 的整面切换视图轻点，
   并要求其显式声明 `Role.Button`、`onClickLabel` 与 `stateDescription`。

**顺带实测（macOS 截图门禁）**：在本机 Apple Silicon 首次实跑 `npm run android:screenshot`（65s），
344 项中 334 项像素级完全通过，验证本机可作为 macOS 金图宿主；其余 10 项失败均为旧 `Me`/摆件/挂件
`@Preview` 未声明 `locale = "zh-rCN"`，在 `f703f5a` 迁入 `values-en/strings.xml` 后被 layoutlib 默认按英文渲染。
因改动 `@Preview` 参数会改变参考图哈希，暂不擅自改金图，登记在 `backlog.md (U)` 待拍板处理。

**代价**：其余 7 条运行时交互断言（焦点归还、切页滚动复位等）仍属真机/模拟器 instrumented test 范围，
不强行用脆弱的静态正则替代。

## ADR-ARCH-233 安卓 `QuotaLabels.kt` 先拆结构化语义层，解除「产出中文又消费中文」耦合

**背景**：`backlog.md (R)` 指出 `QuotaLabels.kt` 不能直接做机械文案迁移：该函数族既生成中文标签又解析自己
生成的中文（`localizedCompactWindowLabel` 对 `localizedQuotaDuration` 调 `.removeSuffix("额度")`；
`isCurrentProviderPrefix` 只剥离中文后缀 `"订阅额度"`/`"额度"` 且重复写了一遍 `providerId → canonical`
映射；通用标签模式只匹配「窗口」未覆盖英文 `quota`）。如果直接把字符串搬进 `values-en/strings.xml`，
前缀去重与紧凑标签会静默失效。

**决定**：按 `backlog.md (R)` 既定三步先落地第 1–2 步（不改变任何现有界面输出，零破坏）：
1. 在 `QuotaLabels.kt` 新增 `QuotaProviderLabel`、`QuotaWindowSemantic`、`ResolvedQuotaWindowLabel`
   三个结构化密封模型，及 `resolveDisplayLabel()`、`quotaDurationSemantic()`、`resolveWindowSemantic()`、
   `resolveWindowLabel()` 纯函数，把「上游身份归一化与去重」和「具体语言渲染」彻底拆开；
2. `renderChineseFull()` / `renderChineseCompact()` 直接按 `QuotaWindowSemantic` 穷举渲染，彻底删除
   `.removeSuffix("额度")` 削字逻辑；`isCurrentProviderPrefix` 同时剥离中英文通用后缀并复用
   `quotaProviderCanonicalName`，`GENERIC_QUOTA_WINDOW_LABELS` 与 `DURATION_WINDOW_LABEL` 覆盖中英双语
   通用窗口与额度短语；
3. 在 `QuotaContractTest` 新增 `quotaSemanticResolutionDecouplesIdentityAndPrefixDedupFromDisplayLanguage`，
   直接钉住结构化语义与英文 `providerName` / `windowLabel` 下的前缀去重行为。

**放弃的替代方案**：本批直接把 20+ 处额度调用点与 4 个测试类一并改成 `stringResource(...)` + `Context`。
那会把语义重构与 UI/截图变更混进同一批，一旦出错很难分辨是语义去重退化还是资源绑定错误。

**代价**：`localized*` 薄渲染壳暂时保留，待下一批逐个把 UI / 小组件调用点切到 `values/strings.xml` +
`values-en/strings.xml` 后再移除并把 `QuotaLabels.kt` 的中文基线清零。

## ADR-ARCH-234 安卓资源里的 `${…}` 是字面字符，占位符跨语言一致要上判据（第 36 条）

**背景**：`values/strings.xml` 的两条 `me_ambient_epaper_meta` / `me_ambient_charging_meta` 写成了
`${ambientMode.label} · 墨水屏低频刷新`。Android 字符串资源**没有插值语义**，`$` 就是一个字符，
所以中文界面上显示的是原样的「`${ambientMode.label} · 墨水屏低频刷新`」。英文版一直是正确的 `%1$s`，
调用点也一直传了 `stringResource(R.string.me_ambient_epaper_meta, ambientMode.label)`——三处里只有一处错，
而没有任何门禁拦。

**为什么 lint 不够**：`lintDebug` 确实会报 `StringFormatCount`（「found both 1 here and 0 in values/strings.xml」），
但 lint 只在装了 Android SDK 的机器上跑；而「编译通过」从来不等于「资源对」。这条缺陷就是在这个前提下
活到了线上。判据成本极低：一次 XML 正则，跟着 `check:architecture` 每次都跑。

**决定**：新增第 36 条判据 `findAndroidStringPlaceholderDrift`，核两类：

1. **插值混进资源**：值里出现 `${` 或 `$name` 就报——任何语言目录都是错的。检测前先剔掉 `%1$s`
   这类格式说明符，否则 `%1$s` 里的 `$s` 会被当成插值，是这条判据自己唯一的假阳性来源；
2. **占位符跨语言不一致**：同一个键在 `values/` 与语言目录里的 `%N$` 序号集合必须完全相同。
   少一个会在运行时抛 `IllegalFormatException`，多一个则静默丢掉实参。

**边界**：只核 `<string>`。`plurals` 的每个 `quantity` 各自带占位符，口径不同，算进来会立刻满屏误报
（与第 34 条「成对」判据同一条边界）；`values-night` 这类覆盖目录也在比对之外。基准侧已有插值时
不再重复报占位符差异——一条错只报一条。

**代价**：`scripts/check-architecture.test.mjs` 增 2 条（其中一条构造违规样本），`scripts.md` 的自测条数
80 → 82、判据条数同步改准；`README.md` 状态页的「35 条」改「36 条」（这一项由人守，
状态页数字判据只核其中能从仓库算出的四项）。

> **2026-12-03 更正**：上面「少一个会抛 `IllegalFormatException`、多一个静默丢掉实参」的说法不准确，
> 且当时的实现只比序号、漏掉了转换类型与隐式参数两类缺陷。正确描述与加强后的判据见
> [ADR-ARCH-248](#adr-arch-248)。

## ADR-ARCH-235 额度标签第 3 步：语义进逻辑层、文本进资源，纯逻辑文件靠注入而不是 import Android

**背景**：`backlog.md (R)` 的第 3 步——把额度 UI 与小组件从 `QuotaLabels.kt` 的 `localized*` 中文薄壳
切到 `values/` + `values-en/` 资源。第 1–2 步（ADR-ARCH-233）已经把「身份归一化」与「怎么念」拆开，
但渲染仍是 Kotlin 里的中文字面量，英文界面下依旧是中文。

**决定**：把「语义」和「文本」彻底分层，并且**不允许纯逻辑文件 import Android**：

| 位置 | 变成什么 |
|---|---|
| `QuotaLabels.kt` | `QuotaProviderLabel.renderName(res)`、`QuotaProviderStatus.renderLabel(res)`、`QuotaWindowStatus.renderLabel(res)`、`QuotaWindowSemantic.renderFull/renderCompact(res)`、`QuotaWindowSnapshot.renderWindowLabel/renderCompactWindowLabel(res, …)`；34 条文案进 `values/` + `values-en/` |
| `LedgerQuotaCardLogic.kt`（纯逻辑、可 JVM 单测） | `QuotaCardPresentation.headline` 从 `String` 变成 `QuotaProviderHeadline`（含 `PartialHistory`）；`quotaHistoryMetadata()` 返回 `QuotaHistoryMetadata?` 而不是拼好的句子 |
| `ui/quota/QuotaLabelText.kt`（新） | 上述语义 → 文案；`V2ProviderCard` 判「要不要显示徽标」从「中文串比集合」改成 `!is Historical && !is CachedSnapshot` |
| `widget/WidgetQuotaBars.kt`（纯逻辑、不 import Android/Glance） | `widgetQuotaBarRows(..., labels: WidgetQuotaLabels)`；`WidgetQuotaLabelsAndroid.kt` 用 `Resources` 实现它，`WidgetStateRepository` 注入 |

**顺手修掉的两处「中文当枚举值」**：`V2ProviderCard` 里 `presentation.headline !in setOf("历史数据", "本机历史快照")`
和 `quotaHeadlinePresentation` 里 `raw.startsWith("可用 ")`。前者换成类型判断；后者把状态文案改成
调用方传入的 `statusLabel`，于是纯函数不再需要 `Resources`，测试也不必造 `Resources`。

**为什么不在 `LedgerQuotaCardLogic` / `WidgetQuotaBars` 里直接读资源**：这两个文件的注释写着「纯逻辑、
不 import Android，JVM 可直接单测」，这是它们存在的理由。给它们加 `Resources` 参数会把 JVM 单测变成
「需要 android.jar 的真实实现」（桩里的 `getString` 直接抛异常）。注入标签函数既能保持纯逻辑，
又能让渲染层决定语言——比「为了少一个参数而把 Android 拖进来」便宜得多。

**测试也跟着换了口径**：`QuotaContractTest` 的「等于哪句中文」断言全部改成「等于哪个语义」
（`CanonicalSubscription("Codex")`、`DurationDays(30)`、`prefix == null`），`QuotaCardPresentationTest`、
`LedgerUiLogicTest`、`Milestone3DenoisingChallengerStressTest` 同理。措辞调整不会再让契约测试变红，
而身份认不出、前缀该去没去仍然会红。

**代价与已知缺口**：`android:screenshot` 从 10 红变成 **52 红**。原因不是渲染退化，而是 layoutlib 的渲染
locale 是 `en`：这些文案以前是 Kotlin 字面量（永远中文），现在按资源解析就变成了英文。
实测验证过修法（对一个原本通过、一个原本失败的预览各加 `locale = "zh-rCN"`，`updateDebugScreenshotTest`
重录后用 `sips --format bmp` + `cmp` 逐像素比对）：**新参考图与旧图完全相同，只有文件名哈希变了**。
补 locale 会重命名 40+ 张参考金图，其中一部分与 `backlog.md (U)` 里「等主人拍板」的 10 张同类，
所以本批不改参考图，把这件事连同证据一起上报。

## ADR-ARCH-236 删掉 316 行的根包转发门面：45 个「要改 import 的文件」实际只剩 26 个

**背景**：`backlog.md (O)` 说根包 `LedgerDashboardV2Ui.kt` 是个 316 行的一行转发门面，
`android-split-plan.md` 当初估计「删门面要改约 121 行 import / 45 个文件」，所以一直留着。
门面里 45 个转发函数、13 个 `typealias`、3 个 `const val`，每个都是 `= com.jeidorf.…ui.x(…)`。

**动手前先量了一遍**：把「符号在文件里出现」按三件事过滤——是否在该文件自己的声明里、是否已经
从子包 import、是否与文件同包——真正还在靠门面拿符号的只有 **26 个文件、58 个符号**，
而且 `ui/**` 的调用点早就全部直接 import 子包了，剩下的全是同包的测试/预览/`debug` 源集。
**估计值 45 是拆分那天的量，不是今天的**：拆分时顺手改掉的 import 让门面变成了化石。

**决定**：按「符号 → 所属子包」的映射给这 26 个文件补 import，然后把整个门面文件删掉：

1. 补 import 的判定不复用「按名字搜索」——先**去注释**再判断符号是否真的被使用。第一版没做这一步，
   `V2AtomicComponents.kt` 因为一句注释里提到 `v2SeverityColor` 被塞进一条无用 import（实测抓到并修掉）；
2. `V2RetainedDataHolder` 留在**根包**，单独成 `V2RetainedDataHolder.kt`：`Milestone1Challenger2StressTest`
   按全限定名反射加载它，换包会让那条压力测试静默失去靶子；
3. `tests/frontend-contracts.test.mjs` 的 `androidDashboardUiFiles()` 不再把门面排在第一位，
   `androidUiDeclaration()` 也随之去掉 `slice(1)`——那两行是「门面存在」的硬编码前提。

**同时补上上一批的验证缺口**：`熵治理 260`（ADR-ARCH-235）改了额度渲染 API，却漏跑 `test:frontend`，
导致 6 条按源码文本断言的契约（窗口行标签、标题函数切片锚点、摘要副标题、挂件来源名）红着。
本批把它们的锚点跟到新 API。**教训**：`test:frontend` 读的是安卓源码，改任何 Android 渲染 API
都要跟 `android:check:offline` 一起跑；只跑「编译通过」不算验证（这正是 AGENTS.md 那条「编译通过
不等于端到端完成」的实例）。

**验证**：`main`+`test` 离线编译与 87 个 JVM 测试类通过；`:app:compileDebugKotlin`、
`compileDebugUnitTestKotlin`、`compileDebugAndroidTestKotlin`、`compileDebugScreenshotTestKotlin` 四个
源集全部编译通过（离线脚本只覆盖前两个，这正是它看不见 `androidTest`/`screenshotTest` 的那一半）；
`test:frontend` 327 通过；`check:architecture`、`check:docs`、`check:copy` 通过。

**代价**：根包少一个 316 行的化石文件；`V2AtomicComponents`（`ui/foundation`）现在显式 import
`ui/quota` 的 `v2SeverityColor`——它在拆分前就是这条依赖，只是被门面遮住了，现在写在 import 里。

## ADR-ARCH-237 截图参考图按 `locale` 全量拉绿：52 张里 39 张是纯改名，7 张是五周的陈旧金图

**背景**：`android:screenshot`（`:app:validateDebugScreenshotTest`，344 个 `@Preview`）长期 10 红。
`backlog.md (U)` 当时的结论是「10 张全是旧 `Me`/摆件/挂件预览缺 `locale = "zh-rCN"`，补 locale 会改参考图
哈希，等拍板」。额度 i18n 迁移（ADR-ARCH-235）把文案搬进资源后，layoutlib 的渲染 locale 是 `en`，
红数从 10 涨到 **52**。

**决定**（主人拍板选 B）：一次性给这 52 个预览补 `locale = "zh-rCN"` 并重录参考金图，
`npm run android:screenshot` 拉回 **0 红**。只补**当前失败的那 52 个**，不是全量 344 个——
其余预览本来就渲染中文（文案还在 Kotlin 字面量里），补 locale 只会白白改 300 个文件名。

**重录不是「一键信任」**：更新后按「同名前缀（去掉哈希后缀）」把每张新图与旧图配对，
`sips --format bmp` 转无损位图后逐字节比对，得到三档：

| 档位 | 张数 | 差异 |
|---|---|---|
| 纯改名 | **39** | 像素完全一致，只有文件名哈希变 |
| 单字形 | **6** | 只差 `有效 ≈ 含缓存` 里的 `≈`（11×11 像素）：显式 `zh-rCN` 后该符号走中文回退字形。正文一字未变 |
| 陈旧金图 | **7** | 额度条的虚线样式与描边宽度整体不同 |

那 7 张是这次真正值得记的：它们最后一次重录是 2026-10-22/23，而 `2452334`（熵治理 78，11-28）把
`dashPathEffect` 与 `strokeWidth` 一起改了，之后**没有任何东西提示金图已经过期**——门禁只报「与金图不符」，
而当时同一批里还有「缺 locale」这个更显眼的原因，于是 5 周的组件漂移被合并归因成「只差 locale」。
**教训**：门禁红的时候，把「已知原因」和「未知原因」分开计数；把 10 条一概解释成 locale，
就等于让另外 7 条永远不用被解释。

**代价**：`apps/android/app/src/screenshotTestDebug/reference/**` 下 52 张 PNG 变名（39 张内容不变）；
`@Preview` 多了 52 处 `locale = "zh-rCN"`。**仍未覆盖**：先前那 7 条 Compose 运行时交互断言
（焦点归还、切页滚动复位、选择组无障碍状态）静态证明不了，要 instrumented test + 真机，标 `待平台验收`。

**以后新预览的默认写法**：只要预览里出现**资源文案**，就显式写 `locale = "zh-rCN"`。
没写的预览在 layoutlib 里是 `en`——它不会红，只会悄悄把英文渲染成「通过」。

## ADR-ARCH-238 明细页 i18n：把「弹窗是哪一种」从中文句子变成枚举，读屏提示派生而不重写

**背景**：`ui/details/V2DetailRow.kt` 里 21 条中文是看板主屏「明细」这一域的全部文案。其中三处最容易腐化的是
`v2DetailDialogTitle`、`v2DetailAggregateNotice`、`v2DetailRowClickLabel`：它们把「云端小时聚合 vs 真实会话」
这个判断各写一遍，各自直接返回中文句子。读屏提示还得靠 `"打开" + 标题` 拼接才能和弹窗标题不各说各话。

**决定**：判断收成枚举，文本进资源。

| 原来 | 现在 |
|---|---|
| `v2DetailDialogTitle(granularity): String` → 中文 | `v2DetailDialogKind(granularity): V2DetailDialogKind`（`CloudAggregate` / `Session`）+ `v2DetailDialogTitle(kind, res)` |
| `v2DetailAggregateNotice(granularity): String?` | `v2DetailNeedsAggregateNotice(granularity): Boolean` + 渲染处读 `detail_aggregate_notice` |
| `v2DetailRowClickLabel(granularity): String` | `v2DetailRowClickLabel(kind, res)` = `res.getString(detail_open, title)`，仍派生自标题 |

17 条资源（`detail_*`）进 `values/` + `values-en/`；`V2DetailRowTest` 的 6 条断言从「等于哪句中文」
改成「等于哪种弹窗身份」，其中两条原本专门守读屏提示的用例改为守「两种粒度必须落到不同身份」——
提示文本既然由标题派生，再断言一遍中文只会随措辞变红。

**为什么用 `Resources` 而不是 `@Composable stringResource`**：`v2Detail*` 这一族是纯函数，被弹窗之外的
判断逻辑复用；`@Composable` 会把它们锁进组合作用域。调用点已经在 composable 里，`LocalContext.current.resources`
一行就够，这也是 ADR-ARCH-227 那条「进不去的把 Context 显式传进去」。

**顺带踩到的坑（值得记）**：KDoc 里写 `values*/strings.xml` 会把注释提前结束——`*/` 就是注释终止符，
编译器随后报「Expecting a top level declaration」，而报错行指向的是下一行的 `if`。写资源目录时用
`values/` 与 `values-en/`，不要用通配写法。

**验证**：`android:check:offline`（87 个 JVM 测试类）、`android:verify`、`android:screenshot`
（6 个受影响预览补 `locale = "zh-rCN"` 后重录，逐张与旧图比对**像素完全一致**，344 项 0 失败）、
`test:frontend`、`check:architecture`、`check:copy`（安卓 1,554/124 → **1,533/123**）。

## ADR-ARCH-239 设置区的 12 条新键 + 12 条复用：同一个词在两屏上说同一句话

**背景**：`ui/settings/V2SettingsSections.kt` 24 条中文（横屏、显示模式、数据与契约、摆件与能耗四张卡）。
其中 12 条在「我的」页迁资源时已经成键（ADR-ARCH-227：`me_force_landscape`、`me_stats_basis`、
`me_contract_enabled`、`me_quota_snapshot`…），另 12 条是这块表面独有的说法。

**决定**：**复用已存在的键，不为了「归属清晰」再抄一份**。同一个词在两屏上说着同一句话时，两份键迟早
各改一次、然后不一致；差异真的出现时再拆（本批唯一拆出来的是缓存说明——设置页写「读写独立，不重复计入
有效 Token」，我的页写「读写单列，不计入有效 Token」，措辞不同，所以 `settings_cache_meta` 单独成键）。
新建 12 条 `settings_*` 键，四张卡全部走 `LocalContext.current.resources`。

**代价**：`settings_*` 的前缀看起来像「这一屏的私有词表」，实际其中一半是跨屏共享的 `me_*` 键。
这是有意的取舍：**键属于「同一句话」，不属于「哪个页面先说」**。

**验证**：`android:check:offline`、`android:verify`、`android:screenshot`（1 个受影响预览补 `locale`
后重录，与旧图像素完全一致，344 项 0 失败）、`test:frontend`、`check:architecture`、`check:copy`
（安卓 1,533/123 → **1,509/122**）。

## ADR-ARCH-240 口径名先加 `renderLabel(res)`、不删旧 `label`：一个枚举跨九个域，得分批迁

**背景**：`TokenDisplayMode(val storedValue, val label)` 的 `label` 是中文（`有效` / `含缓存`），
在挂件、摆件、趋势、拆分卡、明细表头、分段控件里共 **15 处**被拼进句子。它卡着看板主屏几乎所有域的 i18n：
只要它还返回中文，那些句子里就永远混着中文。

**决定**：加 `TokenDisplayMode.renderLabel(res)`（两条资源键 `token_mode_effective` / `token_mode_all`），
**暂时保留 `label`**，由迁移中的域逐个改到 `renderLabel(res)`；15 处全部迁完后才删 `label` 与那两条中文。

**为什么不一次改完**：15 处在九个包里，而 `label` 出现的位置都是长句拼接（`"${mode.label} Token"`）。
一次性改完，任何一个域的渲染错乱都会和另外八个混在同一次 diff 里——ADR-ARCH-233 拒绝的正是这种
「语义重构与 UI 变更同批」。分批的代价是枚举上一个过渡字段多活几批，收益是每批的截图回归都能指出
「是哪一处渲染错了」。

**本批同时落地的**：`ui/sources` 里的工具来源三件套——`V2ToolDistributionCard`（3 条）、
`V2ToolSourceRows`（5 条，含 `筛选工具 X` / `取消筛选工具 X` 这对互补动作、`收起明细` / `展开明细`、
`打开 X 专属看板`）。卡片标题是**默认参数**里的 `stringResource(...)`：Compose 允许在 `@Composable`
函数的默认参数里调用 composable 函数，这样调用点不传标题时也拿得到本地化文案。

**验证**：`android:check:offline`、`android:verify`、`android:screenshot`（7 个受影响预览补 `locale`
后重录，逐张与旧图**像素完全一致**，344 项 0 失败）、`test:frontend`、`check:architecture`、`check:copy`
（安卓 1,509/122 → **1,501/120**）。

## ADR-ARCH-241 来源卡的组合句拆成「一条模板 + 三个片段」，而不是三段各拼各的

**背景**：`ui/sources/V2SourcesSection.kt` 15 条中文里最难的是那句摘要：
`"${rows.size} 个${模型/工具} · ${记录数} 条记录 · ${排序说明}"`——它把三个分支（模型/工具、是否按费用、
是否脱敏排序）全塞进一个 Kotlin 字符串模板，中文语序也钉死在里面。英文里 `3 models · 1,024 records ·
sorted by cost` 的顺序恰好一样，所以**可以**用一条模板解决；但如果按原来的写法逐段拼，顺序一改就得再动代码。

**决定**：摘要合成**一条** `sources_summary`（`%1$d 个%2$s · %3$s 条记录 · %4$s`），三个可变片段各自成键
（`sources_kind_models/tools`、`sources_summary_masked`、`sources_summary_sorted_cost/usage`），
由调用点组好后一次 `getString`。这样语序只存在于资源文件里，译者能整句调整。

**顺带把「一个斜杠里的两个动作」拆开**：`筛选工具 X` / `取消筛选工具 X`、`展开明细` / `收起明细` 各成一条键——
它们本来就是一对互补动作，塞进同一个布尔三元式里，读者看不出「选中与未选中说的不是同一句话」，
而 `test:frontend` 里那两条断言也正好守这一点（本批已改为守「是两个不同的键」）。

**留下的**：`TodaySourceRows.kt` 的「其他」1 条没动。它是 `todaySourceRows` 纯函数的输出，被 JVM 测试
直接断言；要迁得先让模型带「这是聚合行」的语义标记而不是文本，那是下一批的事（与 ADR-ARCH-235 同形）。

**验证**：`android:check:offline`、`android:verify`、`android:screenshot`（2 个受影响预览补 `locale` 后
重录，像素完全一致，344 项 0 失败）、`test:frontend` 327、`check:architecture`、`check:copy`
（安卓 1,501/120 → **1,486/119**）。

## ADR-ARCH-242 模型分布卡：18 条里 2 条留着——那是枚举自己的名字，不是这一屏的文案

**背景**：`ui/sources/V2ModelDistributionCard.kt` 18 条中文。16 条是界面文案（标题、切换动作、排序指标名、
「当前工具：X」、「重置」、「缓存另计 X」、行注脚、读屏句、空态、「查看全部 N 个模型」），
另 2 条在 `ModelMetricMode(val label: String)` 里——它是**枚举自带的显示名**，与 `TokenDisplayMode.label`
同一类（ADR-ARCH-240），被 `TrendChartCanvas` 等别处也读。

**决定**：16 条进资源（`models_*`，其中「收起」复用 `sources_collapse`）；`ModelMetricMode.label` 暂不动，
留给「枚举名统一去中文」那一批——那一批会用 `renderLabel(res)` 一次覆盖两个枚举的所有调用点，
现在动它只会让 `MetricToggle` 的渲染和别的域混在一次 diff 里。

**行注脚为什么不用三条键拼**：`%1$s · %2$s · %3$s 条记录` 是一条模板。原来三个片段各自带标点拼在
Kotlin 里（`"${share} · $cacheNote · ${records} 条记录"`），译文要改分隔符就得改代码。
用一条模板后，标点与语序都归译者。

**验证**：`android:check:offline`、`android:verify`、`android:screenshot`（8 个受影响预览补 `locale` 后
重录，逐张**像素完全一致**，344 项 0 失败）、`test:frontend` 327、`check:architecture`、`check:copy`
（安卓 1,486/119 → **1,470/119**——文件数不变，因为这个文件的 2 条枚举名还在）。

## ADR-ARCH-243 占比的三种结果收成密封类型：纯函数不返回中文，调用点各自渲染

**背景**：`ui/sources/V2EntityContent.kt` 38 条中文里有一个**纯函数**混在里面：
`modelCostShareLabel(costMasked, sharePercent)` 直接返回「占比已隐藏」/「占比不可得」/「90%」。
它被来源卡与模型分布卡各用一次，也被两个 JVM 测试用；直接改成 `res` 参数会让那两个测试失去靶子。

**决定**：拆成「语义 + 渲染」——

```kotlin
sealed interface ModelCostShare { data class Value(val text: String); data object Hidden; data object Unavailable }
fun modelCostShare(costMasked: Boolean, sharePercent: Double?): ModelCostShare   // 纯函数
fun ModelCostShare.render(res: Resources): String                                 // 渲染
```

测试改成断言 `ModelCostShare.Hidden` / `Value("90%")` / `Unavailable`——「哪些情况算隐藏」是契约，
「隐藏这两个字怎么写」不是。这与 ADR-ARCH-235/238 是同一形状，到这里它已经是本仓库处理
「纯逻辑 vs 界面语言」的固定手法：**能进 composable 的进 composable，进不去的返回语义、由调用点渲染。**

**同一批迁完的**：来源下钻页其余 35 条——错误/不支持两套空态、四个 section 标题与副标题、
分页三态（载入中/加载更多/加载更多失败/重试加载更多）、离线快照、两个图例、关键上下文六行、
设备与模型行的「不可得」「N 条记录」「Token 不可得」。复合句一律拆成模板（`%1$s · 显示实际桶时间`、
`设备 · %1$s`、`%1$d 天`、`%1$s 条记录`），标点不留在 Kotlin 里。

**验证**：`android:check:offline`（87 个 JVM 测试类，含改过的 4 条占比断言）、`android:verify`、
`android:screenshot`（2 个受影响预览补 `locale` 后重录，像素完全一致，344 项 0 失败）、
`test:frontend` 327、`check:architecture`、`check:copy`（安卓 1,470/119 → **1,432/118**）。

## ADR-ARCH-244 额度卡 33 条里迁 30 条，「可用」这个词留给数值层一起迁

**背景**：`ui/quota/V2ProviderCard.kt` 33 条中文：详情抽屉的展开/收起状态、两处「详情 / 收起」按钮、
「额度来源暂不可用」、「原因：X」、诊断信息开关、云端投影/本机缓存、三种来源类型、来源前缀、
观测/抓取/重置三个时间戳、时间未知，以及**「可用」**——最后这个词出现在
`quotaHeadlinePresentation` 里：它靠 `raw.startsWith("可用 ")` 从**已经渲染好的中文**里切出次级标签。

**决定**：前 30 条进资源（`quota_*`）；`可用` 那 3 条不动，等 `LedgerQuotaCardLogic` 那一批——
那里的 `quotaValueLabel` 现在返回「可用 X / 已用 X / 上限 X」，本身就是中文。
**字符串前缀匹配是这一族的病根**：正确形状是让数值层返回 `QuotaValueKind`（Available/Used/Limit/Unknown）
+ 数字，渲染层再按 kind 选模板。先迁额度卡、再动数值层的顺序不能反过来，否则两边会同时半迁。

**另外**：「历史数据 · 观测 X」「来源：X」「原因：X」这类前缀句一律改成带 `%1$s` 的模板，
不再用 `"$a$b"` 拼——拼出来的句子在英文里常常要换语序（`Observed X` vs `观测 X`）。

**验证**：`android:check:offline`、`android:verify`、`android:screenshot`（本批 **0 个**预览需要补
`locale`：额度卡文案此前已在带 locale 的预览里渲染，344 项 0 失败）、`test:frontend` 327
（改了 2 条读源码的锚点）、`check:architecture`、`check:copy`（安卓 1,432/118 → **1,402/118**）。

## ADR-ARCH-245 主屏 hero 三件套（口径标题、KPI 格、成本/走势标签）迁资源；「⇄」字形跟着 locale 变

**背景**：看板主屏的 hero 区由三块拼成：`V2CompositionCard`（口径构成条）、`V2KpiGrid`（输入/输出/缓存三格）、
`V2HeroCard`（Token 走势标题、预估费用标签、趋势动作行）。22 条中文，全部是**纯 composable**，
没有纯函数夹在里面，所以直接 `LocalContext.current.resources` 即可（ADR-ARCH-228 那条「进得去的进 composable」）。

**决定**：22 条进资源（`composition_*`、`kpi_*`、`hero_*`），并把三处拼接改成模板：
- 构成条的读屏句：`%1$s Token 构成，%2$s` + 图例 `%1$s %2$s`（原来用全角逗号手工 join，英文下要换 `, `）；
- KPI 副标题：`占%1$s %2$s`（原来 `"占$denominatorLabel ${…}"`，`占` 后面不留空格，英文得另写）；
- 趋势动作行：`%1$s。双击查看趋势`。

**这批唯一的像素变化，值得单独记**：16 个预览的参考图各差 **一个字形**（74–75 px 的墨迹，200% 字号时 238 px），
位置固定在口径切换胶囊的 `有效 ⇄ 含缓存` 中间那个 **U+21C4（⇄）**。原因不是文案变了，而是
**这个符号不在 Roboto 里**：默认 locale 下回退到某个数学字体，画出来像 `≈`；显式 `zh-rCN` 后由
Noto Sans CJK 提供真正的 `⇄`。字符本身、位置、字号都没变。

所以补 `locale` 时不能只看「有没有中文」——**非 CJK 符号也会因为字体回退链换供应商**。
判断标准应该是「这个预览里有没有任何字符不是 Latin 基础区」。这 16 张按新字形重录，344 项回到 0 失败。

**验证**：`android:check:offline`、`android:verify`、`android:screenshot`（16 张重录，逐张确认差异只在
那一个字形）、`test:frontend` 327、`check:architecture`、`check:copy`（安卓 1,402/118 → **1,380/115**）。

## ADR-ARCH-246 图表图例与构成环 10 条文案迁资源；顺带记下 (P) 全量删 CSS 的实测障碍

**背景（本批主体）**：`ui/charts/V2ChartLegends.kt` 2 条（图例两端「少 / 多」）、`DonutChartCanvas.kt` 8 条
（圆心空态、已选占比、四条读屏描述、脚注「未显示 X%」）。10 条都在 composable 里，直接
`LocalContext.current.resources`。读屏句拆成模板：`来源构成，总计 %1$s Token；%2$s` +
`%1$s %2$s Token，%3$s`，分段之间用 `; ` 连接（原来是全角分号手写）。

**同一轮里对 `(P)` 死 CSS 做了一次实测，结论是「不能一次删完」**（写在这里，免得下一个人重跑）：

按「选择器里出现 `.app-sidebar` / `.sidebar-*` / `.nav-item*` / `.settings-nav*`（`settings-nav-status*`
例外，它是活的）」去重写 `index.css`，脚本算出 **148 条规则、1,152 行**可删，删完 `test:frontend` 立刻红 **11 条**，
分两类：

| 类型 | 例子 | 处理 |
|---|---|---|
| **格式敏感**（断言匹配多行选择器表的原文） | `.nav-item,\n.primary-inline, …{ min-block-size: 44px }` 被裁成单行后，`模型费用面板的样式只住在它自己的文件里` 直接报「index.css 里不该再有面板样式」 | 断言要一起改成「按类名逐个断言」，而不是匹配整段原文 |
| **真守卫**（规则活着但类名只在测试里出现） | 侧栏紧凑布局 44px、看板恢复动作 44px、额度页单列、面板样式归属 | 得先判定这条规则是死是活，再决定迁移还是保留 |

所以 `(P)` 的正确顺序是**逐簇**做：一簇 = 一组同类选择器 + 守它的那几条断言 + 一次 Playwright 双引擎走查，
而不是先跑一遍全量删除再收拾红灯。本轮回滚了那次全量删除（`git status` 无残留），把这个障碍记在这里。

**验证**：`android:check:offline`、`android:verify`、`android:screenshot`（本批 0 个预览需要补 `locale`，
344 项 0 失败）、`test:frontend` 327（改了 1 条读源码的断言）、`check:architecture`、`check:docs`、
`check:copy`（安卓 1,380/115 → **1,370/113**）。

## ADR-ARCH-247 明细页收尾：合计行只带数据，句子归资源；「不可得」还差一步

**背景**：`ui/details` 还剩 6 条：搜索框占位/读屏/按钮 3 条、合计行 3 条。合计行的
`detailListSummary(page, mode)` 是**纯函数**，直接返回「412 条记录 · 250.0K 有效 Token」与「缓存复用 80%」，
它的 JVM 测试也断言这两句中文。

**决定**：合计行改成 `DetailListSummary(recordCount, tokenCount, tokenMode, cacheReuseRate)` 四个**数据**字段，
文本由 `V2DetailListHeader` 用 `detail_list_totals` / `detail_list_cache_reuse` 两条模板渲染
（`%1$s 条记录 · %2$s %3$s Token`）。测试改断言四个字段——「记录数取 filteredSummary」是契约，
「这句话怎么写」不是。搜索框三条直接进资源。

**留下的一条**：`detailListSummary` 里仍有 `takeUnless { it == "—" || it == "不可得" }`——它在匹配
`v2CacheHit` 的**中文输出**。这与额度卡的「可用 」前缀（ADR-ARCH-244）是同一类问题：**渲染层产出中文、
逻辑层再用中文做判断**。修法也一样——`v2CacheHit` 该返回「比例 + 是否不可得」，把措辞留给调用点。
它和 `LedgerQuotaCardLogic`（35 条）应该在同一批里改，否则两边会同时半迁。

**验证**：`android:check:offline`、`android:verify`、`android:screenshot`（0 个预览受影响，344 项 0 失败）、
`test:frontend` 327、`check:architecture`、`check:docs`、`check:copy`（安卓 1,370/113 → **1,365/112**）。

## ADR-ARCH-248 第 36 条判据补上「转换类型 / 隐式参数 / 字面百分号」，并更正 ADR-ARCH-234 的描述

**背景（每晚 GPT-6.2-Sol 评审 P1-3）**：第 36 条判据只把 `%N$` 的**序号**收进 Set，于是两类真实缺陷都能漏：

| 喂给它的样本 | 实际后果 | 旧判据 |
|---|---|---|
| `values: 已用 %1$s` / `values-en: %1$d used` | 序号相同、转换类型不同 → 运行时 `IllegalFormatConversionException` | **漏报** |
| `values: 已用 %s` / `values-en: %s %s used` | 隐式参数个数不同 → 少传/多传实参 | **漏报** |

**决定**：判据改成比较**形状**而不是序号集合：

- 显式参数 → `序号:类型`（`1:s`、`2:d`）排序后比较；
- 隐式参数（`%s` 不带序号）→ 按出现顺序的类型序列比较（`implicit:s,s`）；
- **显式与隐式混用**单独算一种形状：运行时无法判断第一个隐式参数取哪一位；
- `%%` 是字面百分号、不消耗参数，单独记一个标记并一起比较（一侧 `%%` 一侧 `%`，走 `getString` 带参时行为不同）；
- 英译合法的**语序调整**（`%1$s %2$s` → `%2$s of %1$s`）序号集合相同，**不该报**——这条作为「必须通过」的夹具钉住，
  免得把「参数顺序」和「语序」混为一谈。

**同时更正 ADR-ARCH-234 的描述**：那里写「少一个会在运行时抛 `IllegalFormatException`，多一个则静默丢掉实参」——
不准确。少参数抛的是 `MissingFormatArgumentException`，多参数多数实现是**忽略多余实参**（不报错），
而**类型不符**抛 `IllegalFormatConversionException`；隐式与显式混用在 `getString` 带参时同样会抛。
按本仓库「只追加、不改写历史结论」的规矩，那段原文保留，在本条更正（ADT-ARCH-234 末尾已加指回本条的说明）。

**代价**：`scripts/check-architecture.test.mjs` 83 条（新增 1 条含两个违规样本 + 一个合法样本的夹具），
`scripts.md` 自测条数 82 → 83。当前仓库实测 0 违规。

---

## 同一批（评审 P1-2/P1-4）的处理

- **P1-2 英文 KPI 占比语序**（`Effective of 50%`）：`kpi_share_of` 的英文模板改为 `%2$s of %1$s`
  （调用点语义是「先口径、后百分比」）。新增一条 Node 契约测试，按位置代入后断言**最终文案**——
  只断言「模板里有 `%1$s`」正是这条 bug 能溜过去的原因。单独提交在 `熵治理 273`。
- **P1-4 明细读屏用例重复断言弹窗枚举**：两条用例原本都只断 `v2DetailDialogKind(...)`，等于没有守
  「点击提示说清会打开什么」。改成：分类单测保留，另加**资源层**断言（`detail_open` 带 `%1$s`、
  两种身份的标题键不同、点击提示由标题派生），这样传错标题或丢掉动作文案都会红。同一个提交里完成。

## ADR-ARCH-249 紧凑来源名从语义标签派生，不再削「渲染好的中文后缀」

**背景（每晚评审 P1-1）**：额度条/环形/组合卡/快捷开关的标题位要的是「Codex」，不是「Codex 订阅额度」。
旧实现是 `name.replace(" 订阅额度", "").replace(" 额度", "")…` —— **从渲染好的文本里削后缀**。
中文能削干净，英文那串后缀是 ` subscription quota`，一个字符都削不掉：
240dp 的额度条在右侧同时有「重置时间 + 百分比」时，标题位只剩约 93dp，
「Codex subscription quota · 5 hours」根本放不下，用户会**丢掉额度周期**（哪个窗口的那一行说不清了）。

**决定**：紧凑名从**语义**派生，而不是从文本削：

```kotlin
fun QuotaProviderLabel.compactName(manualBudgetLabel: String): String = when (this) {
    ManualBudget -> manualBudgetLabel            // 「手动预算」/「Manual budget」
    is CanonicalSubscription -> canonicalName    // "Codex"
    is CanonicalSuffixed -> "$canonicalName · $suffix"  // "Codex · Team A"（团队名是有效区分信息）
    is Raw -> text
}
```

- `WidgetQuotaLabels` 新增 `compactProviderName`，由 `WidgetQuotaLabelsAndroid` 用 `res` 实现；
- `WidgetQuotaBarRow.compactProviderName` 与 `WidgetQuotaProvider.compactName` 带上它（默认取完整名，
  只为不破坏手工构造的测试夹具）；
- **完整名仍给读屏**（`widgetQuotaBarAccessibility` 与 `providerAccessibilityDescription` 不变）；
- 旧的 `widgetShortProviderName` / `shortProviderName` 一并删除——留着就是给下一个人「再削一次」的理由。

**为什么把团队名留下**：`CanonicalSuffixed` 的后缀是用户用来区分多个授权的信息（「Codex · 工作账号」），
它不是产品名后缀，不该被当作噪音削掉。真正的噪音只有 `CanonicalSubscription` 那个「订阅额度」。

**验证**：新增 `QuotaCompactNameTest`（88 个 JVM 测试类）：四种标签的派生、英文完整名在旧做法下「什么也削不掉」
的对照、以及英文额度条标题必须等于 `Codex · 5 h` 且不含 `subscription`、长度 ≤ 16 字符（93dp / 11sp 的窄位预算）。
`android:check:offline`、`android:verify`、`android:screenshot`（344 项 0 失败，中文渲染与旧紧凑名一致）、
`test:frontend`、`check:architecture`、`check:copy`（安卓 1,365/112 → **1,359/112**）。

## ADR-ARCH-250 格式化模板的参数类型要与转换符一致，且不要在实参位置嵌套 `getString`

**背景**：评审 P1-3 加强第 36 条判据后，`lintDebug` 又抓出两处**类型与转换符不一致**（`android:verify` 因此
一直是红的，而我上一批只跑了 `android:check:offline`——它不跑 lint，这是流程缺口，不是运气）：

| 位置 | 问题 |
|---|---|
| `donut_a11y_source` | 模板是 `来源 %1$d`，实参写成 `segment.sourceIndex + 1`；在**实参位置嵌套 `getString`** 让 lint 的数据流分不出实参位置，报「received String」 |
| `kpi_tools_in_use` | 模板是 `%1$s 个工具在用`，实参是 `stats.tools.size`（Int）→「Suspicious argument type」 |

**决定**：

1. **数字一律走 `%d`**（`kpi_tools_in_use` 的 `%1$s` → `%1$d`）。转换符是契约的一部分，与语言无关；
2. **不在实参位置嵌套 `getString`**：先把 `sourceIndex` 与 `sourceLabel` 提成局部量，每个模板一句话。
   这既是 lint 能读懂的形状，也是人能读懂的；
3. 把「改了 Android 渲染代码只跑 `android:check:offline`」记为流程缺口：那个脚本**不跑资源合并与 lint**，
   而 lint 正是唯一会检查「模板转换符 vs 实参类型」的东西。**涉及 `res.getString` / `stringResource`
   的改动必须跑 `npm run android:verify`。**

**验证**：`npm run android:verify` BUILD SUCCESSFUL（4 个 StringFormatMatches 错误清零，107 个 warning
全是既有的 `ApplySharedPref` / `UseKtx` 一类）；`android:screenshot` 344 项 0 失败；`test:frontend` 329；
`check:architecture`、`check:copy` 通过。

## ADR-ARCH-251 「我的」页模型层只给状态与数据，措辞全部搬到 `V2MeLabels`

**背景**：`ui/me/V2MeModels.kt` 26 条中文，全部由**纯函数**直接返回：账号标题/副标题、同步行的六种说法、
「刚刚 / N 分钟前 / N 小时前」、壁纸张的三种 meta/value、小组件行的「N 个 / 添加」。
它们的 JVM 测试也只能断言句子（`assertEquals("还没有同步数据", …)`）。

**决定**（与 ADR-ARCH-238/243/247 同一形状）：

| 原来 | 现在 |
|---|---|
| `V2MeAccount(title, initial, status: String, signedIn)` | `V2MeAccount(kind, emailName, initial, machineCount, detail, signedIn)` + `V2MeAccountKind` |
| `V2MeSync(summary: String, tone)` | `V2MeSync(state: V2MeSyncState, tone)`，`V2MeSyncState` = Loading / Failed(msg) / NoData / Offline(ago?) / Connected / Synced(ago) |
| `v2MeAgo(): String` | `V2MeAgo` = JustNow / Minutes(n) / Hours(n) / At(text) |
| `v2MeWallpaperMeta/Value(): String` | 直接由 `V2MeWallpaperState.meta(res)` / `.value(res)` 渲染 |
| `v2MeWidgetValue(): String` | `V2MeWidgetValue` = Placed(n) / Add |

26 条文案进 `me_*` 资源；测试从「等于哪句中文」改成「等于哪种状态 + 带哪个数」，另加一条
「设备数要进模型」（副标题说「已登录 · N 台设备」靠它）。

**两个踩到的坑（都记在这里，免得下一个人再花时间）**：

1. **本文件所在包里 `res` 不能当局部变量名**：`V2MeSection.kt` import 了
   `androidx.compose.ui.res.stringResource`，于是简单名 `res` 会解析到**包** `androidx.compose.ui.res`，
   编译器报的是「expression expected, but package name found」——看着像语法错，其实是名字撞了包名。
   同一个坑在 `V2ProviderCard.kt` 也踩过一次（那里改成 `androidRes`）。现在统一写 `resources`。
2. **`state.userVisibleError` 是带自定义 getter 的派生属性**，不能直接做 smart cast：
   先取到 `val errorText = state.userVisibleError` 再判空，否则编译期报
   「smart cast to 'String' is impossible」。

**验证**：`android:check:offline`（88 个 JVM 测试类）、`android:verify`（lint + assemble，BUILD SUCCESSFUL）、
`android:screenshot`（344 项 0 失败：这些句子在中文下逐字未变，只是来源从 Kotlin 变成资源）、
`test:frontend` 329、`check:architecture`、`check:docs`、`check:copy`（安卓 1,359/112 → **1,333/111**）。

## ADR-ARCH-252 查询条件条与筛选按钮 11 条文案迁资源；动作名不再写死中文

**背景**：`ui/navigation/V2QueryContext.kt` 11 条中文：展开/收起查询条件的动作名、两个图标的读屏标签、
「N 台设备 / 全部设备」、「筛选，X」与「，N 个来源筛选」两段拼接、以及筛选按钮的「打开筛选」「筛选」。

**决定**：11 条进 `nav_*` 资源。两段拼接句改成 `nav_filter_a11y`（`筛选，%1$s`）+ `nav_filter_sources_suffix`
（`，%1$d 个来源筛选`）——**前导标点也属于文案**：英文里那两段之间是 `, ` 而不是 `，`，把它留在 Kotlin
里就等于把中文标点钉死在拼接处（这条经验桌面侧早就有了，见 `usageSummary` 的组合句迁法）。

**代价**：`tests/frontend-contracts.test.mjs` 里那条「动作行必须有明确的 TalkBack 动作」的断言跟着改成
守「本地化动作名」而不是「字面量 `打开筛选`」——它守的是**有明确的动作名**，不是那句话必须叫这个。

**验证**：`android:check:offline`、`android:verify`、`android:screenshot`（0 个预览受影响，344 项 0 失败）、
`test:frontend` 329、`check:architecture`、`check:docs`、`check:copy`（安卓 1,333/111 → **1,322/110**）。

## ADR-ARCH-253 额度诊断文案先归一成 `QuotaReasonText` 枚举，再渲染；不再让措辞参与判断

**背景**：`ui/foundation/V2Formatters.kt` 里 40 条中文，最重的一组是四个「标签映射」：
`v2Capability`、`v2Scope`、`v2QuotaSource`、`v2QuotaReason`。其中 `v2QuotaReason` 的两个分支靠
**scope 判断**决定说「公司额度接口」还是「额度来源」，JVM 测试也只能断言整句中文。

**决定**：

1. 三个纯映射改成 `render(res)`：`QuotaCapability.render`、`QuotaScope.render`、`QuotaProviderEnvelope.renderSource`；
2. 失败原因先归一成 **`QuotaReasonText`（15 个语义值）**，再由 `.render(res)` 说人话。
   `reasonCode → 语义` 与「语义 → 措辞」彻底分开，于是**措辞不再参与判断**——
   以前「公司额度接口」这句话是 `if (scope == ApiOrganization)` 的结果，现在它只是某个枚举值的渲染；
3. 27 条文案进 `quota_*` / `capability_*` 资源（`quota_source_manual` 与既有的「手工配置」键重名，
   新键改名 `quota_source_configured`——**重名在 `mergeDebugResources` 阶段才会报，离线编译
   `android:check:offline` 看不见**，这是那个脚本的又一处盲区）。

**测试口径**：`ExperimentalConsentReasonTest` / `QuotaCurrencyContractTest` 从断言句子改成断言
`QuotaReasonText`；`test:frontend` 里「秒级存储不可用要有一句人话」的断言改成「reasonCode 落到专用键」+
「资源里的那句话还在」。

**验证**：`android:verify`（BUILD SUCCESSFUL）、`android:check:offline`（88 个 JVM 测试类）、
`android:screenshot`（344 项 0 失败）、`test:frontend` 329、`check:architecture`、`check:docs`、
`check:copy`（安卓 1,322/110 → **1,293/110**）。

## ADR-ARCH-254 Android 字符串资源会去掉首尾空白：以后缀形式成键会把标点贴到词上

**背景**：把 `ui/trend` 的 24 条迁进资源后，`android:screenshot` 有 14 个预览变红，而**文本看着一字未变**。
上一版我把这批回滚了，并把「先单独复现一次」写进了 backlog。这次复现出来了，根因很朴素：

旧的拼接是 `v2ComparisonLabel(comparison) + " · 记录数 " + v2SignedNumber(...)`。我把它拆成
「标签 + 后缀键」，后缀键写成 `" · 记录数 %1$s"`——**以一个空格开头**。而 **aapt2 会去掉字符串资源值
的首尾空白**，于是渲染出来变成 `今日 vs 昨日 · 同进度· 记录数 +348`：`·` 前面那个空格没了。
一个空格宽度就足以让那一行的字形栅格化整体位移，逐像素比对自然是「差几百个像素」。

**为什么只有 14 个预览红、4 个没红**：那 4 个预览里这一行是空值（没有 `delta.requests`），根本没渲染后缀。

**决定**（写成规矩，后面每一批都照做）：

1. **不要把「以空格开头/结尾」的片段单独成键**。要么把整段（含分隔符）做成一条模板，
   例如 `trend_comparison_with_records` = `%1$s · 记录数 %2$s`；要么在 XML 里用 `\u0020` 或加引号
   （`" · 记录数 %1$s"`）显式保留。
2. 分词时**分隔符属于模板**：`·`、`，`、`(` 这些标点跟空格一起进资源，不要留在 Kotlin 的 `+` 里。
   这条与 ADR-ARCH-252「前导标点也属于文案」是同一条规则的两种表现。

**结果**：按「整段成键」重做后，18 个受影响预览里 **16 个逐像素完全一致**（证明第一次的差异就是那个空格）。

**仍未定性的一处（留给评审）**：另 2 个预览仍与旧图有差异——`ChartQuotaTrendFullLargeScreenshot`
（320dp / fontScale 2）与 `LedgerDashboardInsightsDataBarsScreenshot`（320dp 大字号）。测到的现象是
**同一段文字整体水平位移约 1px**（右对齐的 `$6.91` 左边缘移动），不是文案或布局行数变化；
30753 px / 648 行与 188 px / 44 行，全部落在这个位移上。已按新渲染重录，但根因未定——
怀疑与「同一字符串来自资源 vs 来自字面量」时 Compose 的测量缓存无关、而是 aapt 对 `%1$s` 的
`%` 转义或窄宽度下的字距微调，需要在专门的窗口里用单字符串单图复现。

**验证**：`android:verify`（BUILD SUCCESSFUL）、`android:check:offline`（88 个 JVM 测试类）、
`android:screenshot`（344 项 0 失败；18 张重录，其中 16 张与旧图逐字节相同）、`test:frontend` 329、
`check:architecture`、`check:docs`、`check:copy`（安卓 1,293/110 → **1,269/108**）。

## ADR-ARCH-255 缓存复用率不可证明时返回 `null`，不再让调用方去比对占位符

**背景**：`v2CacheHit(summary)` 以前在「缓存拆分不可证明」时返回 `"—"`，于是三个调用点各自写了
`takeUnless { it == "—" || it == "不可得" }` 这类**拿渲染结果当条件**的判断：

- `ui/details/V2DetailListHeader.kt`（本次清掉，这个文件的中文基线归零）；
- `ui/hero/TodayHeroPresentation.kt` 的 `cacheReuseMetric`（同理）。

**为什么危险**：占位符属于渲染层，改一个字（或换成本地化文案）就会让这些判断静默失效——比例该隐藏时没隐藏，
或者拿 `"—"` 当比例去显示。这与 ADR-ARCH-244 的 `startsWith("可用 ")` 是同一类：**渲染产物回流成判断条件**。

**决定**：`v2CacheHit` 改成 `String?`，`null` 表示「算不出这个比例」（拆分不可证明 / 分母非正）。
「画成什么样」留给调用点：`V2_METRIC_UNAVAILABLE = "—"`（符号不进词表）用于三处指标格，
详情合计行与今日卡则直接不占位。

**代价**：5 个调用点各改一行；测试不用改（`TodayHeroPresentationTest` 断言的本来就是数值相等）。

**仍未做**：`quotaValueLabel` 那一族的「可用 / 已用 / 上限」动词仍是中文，`V2ProviderCard` 里
`raw.startsWith("可用 ")` / `removePrefix("可用 ")` 还在。它要连 `QuotaCardPresentationTest` 的
20 条断言一起改成「哪一种 + 金额」，工作量够一个独立批次，已留在 backlog 的「渲染层产出中文、
逻辑层再用中文判断」那一项里。

**验证**：`android:verify`（BUILD SUCCESSFUL）、`android:check:offline`（88 个 JVM 测试类）、
`android:screenshot`（344 项 0 失败，无预览受影响）、`test:frontend` 329、
`check:copy`（安卓 1,269/108 → **1,267/107**）。

## ADR-ARCH-256 额度数值收成 `QuotaValueText`：判断只看语义，「可用」这个词从资源取

**背景**：`LedgerQuotaCardLogic.quotaValueLabel(value)` 直接返回中文句子（「可用 72%」/「已用 17 次请求」/
「上限 100 Token」/「无限 Credits」/「额度数值未知」）。`V2ProviderCard` 要把「可用」从数值里拆成次级标签，
于是写了 `raw.startsWith("可用 ")` 与 `raw.removePrefix("可用 ")`——**在渲染结果上做前缀匹配**。
英文界面下这句话是 `5 h available`，两个判断同时失效：次级标签不出现，数字还会带着英文句子整段塞进大号数字位。

**决定**：

```kotlin
sealed interface QuotaValueText { Available/Used/UsedOfLimit/Limit/Unlimited/Unknown }
data class QuotaAmount(number, unit, currency)  // 已按单位精度取整的数字 + 单位
fun quotaValueText(value): QuotaValueText?      // 纯函数：只回答「哪一种 + 多少」
fun QuotaValueText.render(res) / QuotaAmount.render(res)   // 措辞与单位写法
```

- 判断改成 `text is QuotaValueText.Available`；「可用」这个词来自 `quota_value_available_word`；
- 单位也进资源（`quota_amount_percent/credits/tokens/requests/usd`）——注意 `%1$s Credits` 这种写法：
  **单位是模板的一部分，不是以空格开头的后缀**（ADR-ARCH-254 的同一课）；
- 币种值（`¥12.50`、`7.00 XTS`）保持 `formatQuotaCurrencyAmount` 的符号规则，不进词表。

**测试口径**：`QuotaCardPresentationTest` 的 15 条断言从「等于哪句中文」改成「等于哪种语义 + 哪个数字」；
`QuotaWindowConsistencyTest` 与 `QuotaCurrencyContractTest` 同步；`V2QuotaHeadlinePresentationTest` 整个重写成
纯语义断言（它原本断言渲染结果，而 JVM 里拿不到 `Resources`），另加一条 `test:frontend` 源码断言：
`quotaHeadlinePresentation` 必须用 `QuotaValueText.Available` 判断、且**不得**再出现
`startsWith("可用` / `removePrefix("可用`。

**中文输出逐字未变**，所以 `android:screenshot` 344 项 0 失败（没有一条预览需要重录）。

**验证**：`android:verify`（BUILD SUCCESSFUL）、`android:check:offline`（88 个 JVM 测试类）、
`android:screenshot` 344/0、`test:frontend` **330**、`check:architecture`、`check:docs`、
`check:copy`（安卓 1,267/107 → **1,252/106**）。

## ADR-ARCH-257 额度恢复指引归一成 `QuotaRecoveryGuide`：reasonCode 与「该说什么」分开

**背景**：`quotaRecoveryGuidance(provider)` 是 12 条中文句子的 `when (reasonCode)`：限流、安全存储、
凭据、实验性同意、Claude statusline、本地授权、原生登录、刷新来源、余额、不支持、默认。
它的测试只能断言句子（`assertTrue(limited.contains("等待"))`），措辞一改就红；而且「未知码要不要回显」
这种结构约束也被埋在字符串比较里。

**决定**：`reasonCode → QuotaRecoveryGuide（11 档）→ render(res)`，与 ADR-ARCH-253 的 `QuotaReasonText`
同一形状。测试改成断言档位：

- 未知码必须落到 `Default`（**结构约束**：永远不回显 `reasonCode` 原文——那是可能含私有路径的字符串）；
- 实验性同意要有自己的一档（不能和未知混在一起）；
- 余额类失败要有自己的一档（不能掉进默认）。

**为什么这条不能再拖**：`reasonCode` 是后端字段，句子里却写着「在桌面端…」这类**操作指引**。两者混在一个
`when` 里时，新增一个 reasonCode 的人会顺手在这里加一句中文——文件里的中文基线就永远降不下去。

**剩余**：同一文件还剩 3 条（`更新于 X`、两处「未知」），属于 `quotaFullTimestamp` / `quotaCacheTimestamp` /
`quotaWindowAccessibilityDescription` 的收尾（那两个函数要把「未知」改成 `null`，由调用点渲染），下一批做。

**验证**：`android:verify`（BUILD SUCCESSFUL）、`android:check:offline`（88 个 JVM 测试类）、
`android:screenshot`（344 项 0 失败，中文输出逐字未变）、`test:frontend` 330、`check:architecture`、
`check:docs`、`check:copy`（安卓 1,252/106 → **1,241/106**）。

## ADR-ARCH-258 时间戳与相对重置「算不出来」时返回 `null`，不再各自背一句「未知」

**背景**：`quotaFullTimestamp` / `quotaCacheTimestamp` / `v2RelativeReset` 三个纯函数在解析失败时各自返回
「未知」。它们是**计算**，却把界面用词焊在自己身上：切语言切不动，测试也只能断言那两个字。

**决定**：三个函数改成返回 `String?`，`null` 表示算不出来；「未知」由调用点用 `common_unknown` 渲染。

- `v2RelativeReset` 的语义顺带更准确了：以前它对「解析失败」和「已到期」之外的边界都吞成一个字符串，
  现在 `null` 与「已到期」可区分（测试从 `assertEquals("未知", …)` 改成 `assertNull(…)`）；
- 测试与 `test:frontend` 里那条「重置文案必须带完整时间戳」的断言跟着改成「先解析成 `resetsAt` 再拼」，
  守的东西没变。

**剩余**：`LedgerQuotaCardLogic` 只剩 1 条（`quotaWindowAccessibilityDescription` 里的「更新于 X」，
连带它的 5 个调用点与 2 条测试要一起改），留给下一批把该文件清零。

**验证**：`android:verify`（BUILD SUCCESSFUL）、`android:check:offline`（88 个 JVM 测试类）、
`android:screenshot`（344 项 0 失败）、`test:frontend` 330、`check:architecture`、`check:docs`、
`check:copy`（安卓 1,241/106 → **1,239/106**）。

## ADR-ARCH-259 额度读屏内容拆成「片段顺序」+「连接词」：`LedgerQuotaCardLogic` 中文基线归零

**背景**：`quotaWindowAccessibilityDescription(...)` 把 6 段拼成一句话，用中文逗号 `，` 连接，最后一段是
「更新于 X」。它是纯函数，JVM 测试断言整句——于是**语序、连接词与分隔符全被钉死**，切语言与调顺序都得改代码。

**决定**：拆成两层：

- `quotaWindowAccessibilityParts(providerName, windowLabel, statusLabel, valueLabel, resetLabel): List<String>`
  ——纯逻辑，只决定「念什么、什么顺序、什么情况省略」（值为空时不念）；
- `quotaWindowAccessibilityDescription(..., observedLabel, res)` ——补「更新于 X」（
  `quota_a11y_updated`）并用 `a11y_list_separator` 连接（中文「，」、英文 `, `）。

测试从「断言整句」改成「断言片段列表」，连接词与分隔符交给资源与一条 `test:frontend` 之外的间接覆盖
（模板与分隔符都只在 `render` 层出现，改了不会静默）。

**收敛**：`LedgerQuotaCardLogic.kt` 的中文基线 **26 → 0**，从 `android-copy-baseline.json` 里整条移除
（安卓文件数 106 → 105）。它是这个分支上第一个「整文件清零」的额度相关文件。

**验证**：`android:verify`（BUILD SUCCESSFUL）、`android:check:offline`（88 个 JVM 测试类）、
`android:screenshot`（344 项 0 失败，中文输出逐字未变）、`test:frontend` 330、`check:architecture`、
`check:docs`、`check:copy`（安卓 1,239/106 → **1,238/105**）。

## ADR-ARCH-260 活动节律：星期标签与日期格式也是文案，读屏列表只挑「哪些小时有量」

**背景**：`ui/rhythm/V2RhythmSection.kt` 34 条中文，其中三类是纯函数里的「数据性文案」：

1. `rhythmFailureMessage(failure)` 直接返回四句中文；同文件还有「正在读取 / 登录后可查看」两句；
2. `WEEKDAY_LABELS = listOf("一"…"日")` 是**星期名**——英文下是 `Mon`…`Sun`，不是单字；
3. `RANGE_DATE = DateTimeFormatter.ofPattern("M月d日")` —— **日期格式本身也是文案**（英文是 `MMM d`）；
4. `rhythmHourBreakdown(tokens)` 把「有用量的时段：」+ 顿号 + 「N 点 M」拼成一句，JVM 测试只能断言整句。

**决定**：

- `RhythmReadFailure.render(res)`；两句状态文案进资源（`rhythm_state_*`）；
- 星期名改成 `WEEKDAY_LABEL_RES` + `weekdayLabel(day, res)` —— **中文单字是巧合，英文是缩写**，所以不能靠
  `"周" + 标签` 拼（那样英文会变成「周Mon」），整句改成模板 `rhythm_busiest_weekday` = `周%1$s用得最多 · …`；
- 日期格式从资源读：`rhythmDateFormatter(res)`，中文仍是 `M月d日`（逐字不变），英文是 `MMM d`；
- `rhythmHourBreakdown` 拆成 `rhythmHourUsage(tokens): List<Pair<Int, Long>>`（挑哪些小时、什么顺序）+
  `rhythmHourBreakdown(tokens, res)`（前缀、分隔符、每格模板）。测试改断言 `[(9, 1200), (14, 35000)]`。

**教训**：`"周" + 星期名` 这种「固定字 + 可变字」的拼接在中文里天然，在英文里立刻暴露——与 ADR-ARCH-252
「前导标点也属于文案」同源。**能整句成模板的时候，不要留固定字在代码里**。

**验证**：`android:verify`（BUILD SUCCESSFUL）、`android:check:offline`（88 个 JVM 测试类）、
`android:screenshot`（344 项 0 失败，中文逐字未变）、`test:frontend` 330、`check:copy`
（安卓 1,238/105 → **1,219/105**；该文件 34 → 15）。

## ADR-ARCH-261 活动节律收尾：`"周" + 星期名` 这类「固定字拼接」全部改成整句模板

**背景**：`ui/rhythm` 余下 15 条，几乎都是「固定字 + 变量」的拼接：
`"按$title"`、`"${rows.size} 个$title · 有效 Token"`、`"另有 ${n} 个$title"`、
`"最忙 HH:00–HH:00 · X Token"`、`"24 小时分布，最忙 A 点到 B 点…"`、以及一句 129 字的云端说明常量。

**决定**：全部改成带 `%N$s` 的模板（`rhythm_ranking_by` / `rhythm_ranking_count` / `rhythm_ranking_more` /
`rhythm_busiest_hour` / `rhythm_hour_a11y` / `rhythm_range` / `rhythm_range_truncated` / `rhythm_summary_counts`），
并把 `RHYTHM_CLOUD_LIMIT_NOTE` 这个 `const val` 换成资源（它是**一屏说明文案**，常量形式让它无法翻译）。

**「Agent」为什么不进资源**：它是**产品名/技术名词**，不是可翻译文案；`V2RhythmRanking` 的 `title`
仍是字符串参数，模型那一侧传 `stringResource(R.string.rhythm_models)`，Agent 那一侧传字面量。
这与「数据 vs 文案」的分界一致（同 ADR-ARCH-227 对 `QuotaLabels` 上游标签的处理）。

**收敛**：`V2RhythmSection.kt` 中文基线 **34 → 0**，从 `android-copy-baseline.json` 整条移除
（安卓文件数 105 → 104）。这是本分支第二个整文件清零的界面文件。

**验证**：`android:verify`（BUILD SUCCESSFUL）、`android:check:offline`（88 个 JVM 测试类）、
`android:screenshot`（344 项 0 失败：中文逐字未变，`%02d` 的补零仍在代码里、只把「最忙 …」整句留给模板）、
`test:frontend` 330、`check:architecture`、`check:docs`、`check:copy`（安卓 1,219/105 → **1,204/104**）。

## ADR-ARCH-262 维度页第一批：失败态、空态与说明句进资源；顺带发现离线编译看不见「资源键缺失」

**背景**：`ui/dimensions/V2DimensionsSection.kt` 58 条中文，是剩余最大的一块。第一批先做**状态与说明**
这一类（失败四句、正在读取、桌面端提示、会话排行的标题/计数/脚注、维度缺失的三种说明、保留期说明、日期格式），
37 条留到下一批（账号用量与 Context 构成）。

**决定**：`DimensionsReadFailure.render(res)`；`retentionNote(dimensions, res)`；日期格式与活动节律同法
（`sessionDateFormatter(res)` 从资源取 `M月d日` / `MMM d`）；三种维度说明句改成带 `%1$s` 的模板
（`dimensions_notice_filtered` / `dimensions_notice_missing`），「账号数据」这个**分支判断用的词**也进资源
（`dimensions_accounts_label`）——它以前以中文字面量参与 `what == "账号数据"` 的比较，英文下必然失效。

**这一批抓到的坑（重要）**：我引用了一个**不存在的资源键** `dimensions_accounts_label`，
`npm run android:check:offline` **照样报「错误 0 条」**，只有 `android:verify` 的真实编译才报
`Unresolved reference`。原因：离线检查脚本的 `R` 桩是**从源码里扫出来的**——
源码写了 `R.string.dimensions_accounts_label`，桩就生成同名常量，于是永远「存在」。
**结论**：离线编译能证明「语法与类型对」，**不能证明「资源键存在」**；改 `res.getString` 时至少要跑一次
`android:verify`（或 `lintDebug`），否则缺键会一直躲到真机。

**验证**：`android:verify`（BUILD SUCCESSFUL）、`android:check:offline`（88 个 JVM 测试类）、
`android:screenshot`（344 项 0 失败）、`test:frontend` 330、`check:architecture`、`check:docs`、
`check:copy`（安卓 1,204/104 → **1,183/104**；该文件 58 → 37）。

## ADR-ARCH-263 维度页收尾：`ContextSlice` 改成「种类 + 字节 + 占比」，整文件清零

**背景**：`ui/dimensions` 余 37 条，集中在账号用量与 Context 构成两块。其中 `contextSlices()` 是纯函数，
返回的 `ContextSlice(label: String, …)` 直接把「系统提示 / 工具定义 / 历史对话 / 工具结果 / 附件」当**数据**带着走——
测试也就只能断言 `averageBytes`，标签永远是中文。

**决定**：`ContextSlice(kind: ContextSliceKind, averageBytes, share)` + `ContextSliceKind.render(res)`；
其余 36 条照既有形状处理：

- 卡片标题/计数/说明句 → `dimensions_providers_*` / `dimensions_context_*` 模板；
- 成本三态（不可得 / 已隐藏 / 有值）改成按 `provider.cost == null` 与 `masked` 分别取资源，不再靠中文比较；
- 「其他」这个**合并账号的显示名**进资源（`dimensions_other`）；
- 会话行的读屏句与账号行的读屏句都拆成模板（`dimensions_session_a11y` / `dimensions_provider_a11y`）。

**`semantics { }` 不是 composable 上下文**：中途踩到一次——在里面直接调 `stringResource(...)` 会报
「@Composable invocations can only happen from the context of a @Composable function」。正确写法是把说明句
在那之前算成局部量（`sliceDescription` / `sessionDescription`），`semantics` 里只赋值。

**收敛**：`V2DimensionsSection.kt` 中文基线 **58 → 0**，从基线移除（安卓文件数 104 → **103**）。
这是本分支第三个整文件清零的界面文件（前两个：`LedgerQuotaCardLogic.kt`、`V2RhythmSection.kt`）。

**验证**：`android:verify`（BUILD SUCCESSFUL）、`android:check:offline`（88 个 JVM 测试类）、
`android:screenshot`（344 项 0 失败，中文逐字未变）、`test:frontend` 330、`check:architecture`、
`check:docs`、`check:copy`（安卓 1,183/104 → **1,146/103**）。

## ADR-ARCH-264 对比标签收成语义档位；顺手删掉零调用方的 `v2QuotaAbsolute`

**背景**：`V2Formatters.kt` 余 11 条。两件事重合在一处：

1. `v2ComparisonLabel(comparison)` 把 `window.kind` 映射成五句中文；
2. `v2QuotaAbsolute(value)` 有 4 条中文（含 `%.1f 额度点`），但**全仓零调用方**——它是额度页早期形态的遗留。

**决定**：

- `comparisonKindText(comparison): ComparisonKindText`（DayOverDay / WeekOverWeek / MonthOverMonth /
  PeriodOverPeriod / None）+ `render(res)`，三处调用点改过去；测试从「等于哪句中文」改成「归到哪一档」——
  其中 `future-kind` 必须落 `None`，这条是契约（新增对比种类不能靠猜）。
- **删掉 `v2QuotaAbsolute`**：零调用方的导出函数不是「备用」，是让下一个读代码的人以为额度数值还有第二条格式化路径。

**剩 4 条**（同文件）：`v2FormatPercent` 的「基线缺失」、`v2ShortDateTime` 的「未知」×2、`v2ResetLabel` 的
「重置 X / 重置时间未知」。它们的调用点分别是 6 / 22 / 9 个，`v2ShortDateTime` 那 22 处要一起改成可空，
够一个独立批次——留在 backlog 的 (R) 清单里。

**验证**：`android:verify`（BUILD SUCCESSFUL）、`android:check:offline`（88 个 JVM 测试类）、
`android:screenshot`（344 项 0 失败）、`test:frontend` 330、`check:architecture`、`check:docs`、
`check:copy`（安卓 1,146/103 → **1,139/103**；该文件 11 → 4）。

## ADR-ARCH-265 重置文案进资源；`V2Formatters` 余 2 条（都卡在「22 个调用点」那一类）

**背景**：`v2ResetLabel(value)` 返回「重置 X」或「重置时间未知」，被 9 处调用（额度卡、摆件三张卡、
挂件预览、摘要卡）。它是 9 处共用的一句短语，却把措辞钉在纯函数里。

**决定**：`v2ResetLabel(value, res)`（`quota_reset_label` / `quota_reset_unknown`）。9 个调用点都已在
composable 里且都有 `Resources`，所以这是一次机械改动——**没有再引入新的语义类型**：这里没有分支判断，
只有一句带参模板，加一层枚举只会多一层间接。

**判断标准写下来**（这批之后反复用到）：**只有当「渲染结果被当成条件」或「同一份数据有多种说法」时才拆语义类型**；
单纯一句话的模板化，直接传 `res` 就够。前面几条 ADR 拆类型的理由都是前者（`startsWith("可用 ")`、
`takeUnless { it == "—" }`、`hashCode` 当键），不是「为了整齐」。

**余 2 条**：`v2FormatPercent` 的「基线缺失」（6 个调用点，其中 `ChartFormatters` 是纯包装、
`TrendChartCanvas` 在 Canvas 绘制回调里没有 `Resources`，需要把 `res` 从上层传进去）与
`v2ShortDateTime` 的「未知」（**22 个调用点**）。这两条都不是机械替换，各够一个独立批次。

**验证**：`android:verify`（BUILD SUCCESSFUL）、`android:check:offline`（88 个 JVM 测试类）、
`android:screenshot`（344 项 0 失败）、`test:frontend` 330、`check:architecture`、`check:docs`、
`check:copy`（安卓 1,139/103 → **1,137/103**；`V2Formatters.kt` 4 → 2）。

## ADR-ARCH-266 待机/摆件设置页清零：12 条新键 + 4 条复用，`V2MeStandby` 归零

**背景**：「我的 › 待机屏 / 墨水屏」这一页 17 条中文：两个分区眼标（显示模式 / 屏幕）、预览、进全屏按钮、
外观行的两套说明、防残影行的标题/说明/取值、常亮行的三句。

**决定**：12 条新键（`me_standby_*`）+ **4 条复用**（`me_appearance`、`me_refresh`、`settings_open_fullscreen`、
`me_standby_preview` 之外的眼标）。复用理由与 ADR-ARCH-239 一致：**同一个词在两屏上说着同一句话时，
两份键迟早各改一次**。这里「外观」「刷新」「进入全屏摆件」在设置区与待机页是同一个动作，所以共用。

**收敛**：`V2MeStandby.kt` **17 → 0**，从基线移除（安卓文件数 103 → **102**）。这是本分支第四个整文件清零的
界面文件。

**验证**：`android:verify`（BUILD SUCCESSFUL）、`android:check:offline`（88 个 JVM 测试类）、
`android:screenshot`（344 项 0 失败，中文逐字未变）、`test:frontend` 330、`check:architecture`、`check:docs`、
`check:copy`（安卓 1,137/103 → **1,120/102**）。

## ADR-ARCH-267 `TokenDisplayMode` 去掉 `label`：标签由调用方渲染后传进 Modifier

**背景**：`TokenDisplayMode` 自带 `label`（「有效 / 含缓存」），15 处调用点直接读它。上一轮尝试批量替换时
被回滚，因为 `label` 这个字段名被**四个枚举共用**，按行替换会互相污染（见 backlog 里 298 那次的记录）。

**这次的做法（可复现的顺序）**：

1. **先给 `Modifier.tokenModeToggle` 加两个参数**（`currentLabel` / `nextLabel`）。它是 **Modifier 扩展、
   不是 composable**，拿不到 `Resources`，所以标签必须由调用方算好传进来。这一步不删枚举字段，
   改完就能编译——把「连锁点」先解开；
2. 再逐处把 `tokenDisplayMode.label` 换成 `renderLabel(...)`；**`AmbientMode` / `ReportMetricMode` /
   `LedgerAppearance` 的 `label` 一律不动**（它们仍是中文，属于后面的批次）；
3. 最后才删枚举字段，编译器把漏网的调用点全部指出来。

**两处 `semantics { }` 里要先算好**（`ambientComponents` / `ambientGlance`）：那里不是 composable 上下文，
直接调 `renderLabel(LocalContext.current.resources)` 会报 `@Composable invocations can only happen…`
——提成 `val tokenModeWord` 再用（ADR-ARCH-263 的同一坑，这次一次就避开了）。

**测试口径**：`RetiredWordingGuardTest` 从「断言 `TokenDisplayMode.All.label == 含缓存`」改成
「断言 `strings.xml` 里含这句话」——枚举上已经没有这个字段，而「A-Q8 改名生效」这条契约本身要留着。
`test:frontend` 里三条读源码的断言改守 `$currentLabel` / `currentLabel = current.renderLabel(`。

**截图**：4 个 sources 相关预览补 `locale = "zh-rCN"` 后重录，逐张与旧图**像素完全一致**；
另外 3 个 `AmbientPulse*` / `AmbientGlanceLandscape` 是**已知抖动**（backlog「已知不稳定用例」），
这次重录后全套通过。重录前后各跑一次全套都绿。

**验证**：`android:verify`（BUILD SUCCESSFUL）、`android:check:offline`（88 个 JVM 测试类）、
`android:screenshot` 344/0、`test:frontend` 330、`check:architecture`、`check:docs`、
`check:copy`（安卓 1,120/102 → **1,118/102**；`LedgerUiLogic.kt` 4 → 2）。

## ADR-ARCH-268 `ModelMetricMode` 的 `label` 是死字段，`ReportMetricMode` 的标签迁资源

**背景**：这两个枚举都带 `label`，与刚清掉的 `TokenDisplayMode` 同形，但情况完全不同：

1. `ModelMetricMode(label)` 的 `label` **全仓零读取**——模型卡的指标名在 ADR-ARCH-242 那一批已经改成
   `models_metric_tokens/cost` 资源。字段是早期形态的残留，直接删掉（2 条中文随之消失）。
2. `ReportMetricMode(storedValue, label)` 的 `label`（「Token 消耗 / 预估费用」）只有一处生产读取：
   `TrendChartCanvas` 的读屏描述。改成 `renderLabel(res)`（`report_metric_tokens/cost`）。

**一个必须注意的位置**：`TrendChartCanvas` 里那句话是在 `remember { ... }` **lambda 内**拼的，
不是 composable 上下文——`metricMode.renderLabel(LocalContext.current.resources)` 会报
`@Composable invocations can only happen…`。把词提到 `remember` 之前算成 `val metricLabel`（ADR-ARCH-263 的坑，
这次是第三次遇到，已经成了这个仓库最常见的「资源迁移陷阱」）。

**测试口径**：三处 `assertEquals("Token 消耗", ReportMetricMode.Tokens.label)` 改成断言 `storedValue`
（`"tokens"` / `"cost"`）——**存储值是契约，措辞不是**；措辞由资源成对判据与截图回归守。

**截图**：12 个 `ChartQuotaControl*` 预览（分段控件的四种状态 × 三档字号）补 `locale = "zh-rCN"` 后重录，
**逐张与旧图像素完全一致**。

**验证**：`android:verify`、`android:check:offline`（88 个 JVM 测试类）、`android:screenshot` 344/0、
`test:frontend` 330、`check:architecture`、`check:docs`、`check:copy`
（安卓 1,118/102 → **1,114/101**；`V2ModelDistributionCard.kt` 清零）。

## ADR-ARCH-269 删掉零引用的 `ChartFormatters`，变化率回退文案进资源

**背景**：`V2Formatters` 余 4 条里，`v2FormatPercent` 的「基线缺失」是其中一条。它有一层包装：
`internal object ChartFormatters { formatMoney / formatPercent / formatShare }`。

**发现**：`ChartFormatters` **全仓零引用**（除自身定义外没有任何调用点）——和 `v2QuotaAbsolute` 一样，
是早期 canvas 渲染器的遗留包装层。删除它，顺带消掉一个 `v2FormatPercent` 调用点。

**决定**：`v2FormatPercent(value, res)`，`null` 时取 `comparison_baseline_missing`；5 个调用点补 `Resources`
（其中 `V2WidgetPreviewCard` 的 `res` 与包名 `androidx.compose.ui.res` 同名冲突，用
`LocalContext.current.resources` 内联——这个坑在 ADR-ARCH-251 记过一次）。

**余 1 条**：`v2ShortDateTime` 的「未知」。它的调用点有 **22 个**，要改成可空再逐处补
`?: res.getString(common_unknown)`，是独立一批，留到下一轮。

**验证**：`android:verify`、`android:check:offline`（88 个 JVM 测试类）、`android:screenshot`（344 项 0 失败）、
`test:frontend` 330、`check:architecture`、`check:docs`、`check:copy`（安卓 1,114/101 → **1,113/101**）。

## ADR-ARCH-270 控件层收尾：选中态、自定义范围、视图/币种后缀进资源

**背景**：`ui/controls` 里两个控件的 11 条中文：范围选择器的「选择自定义日期范围 / 自定义」、
选中态的「已选择 / 未选择」（两处重复）、「切换到 X」，以及分段控件的「X 视图 / X 币种」。

**决定**：7 条进 `range_custom_date` / `range_custom` / `range_switch_to` / `controls_view_suffix` /
`controls_currency_suffix`。**选中态的「已选择 / 未选择」这次没有迁**：它们全部出现在
`semantics { stateDescription = … }` 里（6 个文件 9 处），那是非 composable 上下文，要先把状态词提到上层
——与 ADR-ARCH-262 记的「离线编译 / semantics 上下文」是同一类障碍，留给选中态那一批统一做。
后缀类一律整句模板（`%1$s视图`、`%1$s币种`），**不拼接**——中文没有空格、英文有，拼接会把空格问题留到下一次。

**范围名与币种名仍是枚举自带的中文**（`RangeKey.label`、`CurrencyUnit.label`）：它们是后面的枚举批次，
这次只把「包在外面的那层」搬走。

**截图**：2 个 `V2GlobalRangeControl*` 预览补 `locale = "zh-rCN"` 后重录，**逐张与旧图像素完全一致**。

**验证**：`android:verify`、`android:check:offline`（88 个 JVM 测试类）、`android:screenshot` 344/0、
`test:frontend` 330、`check:architecture`、`check:docs`、`check:copy`
（安卓 1,113/101 → **1,108/101**；`V2RangeSelector.kt` 7 → 4、`V2SegmentedControls.kt` 4 → 2）。

## ADR-ARCH-271 日期占位与「开始/结束」标签进资源；选中态留给 `semantics` 专项

**背景**：`ui/controls` 与 `ui/calendar` 里还剩两类中文：日期占位「未选择」（3 处）、
自定义范围弹窗的「开始：X / 结束：Y」（2 处），以及选中态「已选择 / 未选择」（**9 处**）。

**决定**：前两类迁走（`common_unselected`、`range_start`、`range_end`）；
**选中态这次没迁，是刻意的**——9 处全部在 `semantics { stateDescription = if (…) "已选择" else "未选择" }` 里，
那是**非 composable 上下文**，不能直接 `stringResource`。要迁就必须在 4 个 composable 里各插一对
`val selectedWord / unselectedWord` 到正确的 Modifier 之前；我实测插错位置（锚点落到了别的 Box 上），
编译器报 `unresolved reference 'selectedWord'`，于是**回滚这部分**，只留可验证的 3 条。

**保留的判断标准**（前面已用过）：一次只做「能在一个批次内验证完」的量。9 处选中态 + 5 个 composable 的
局部量插入是独立一批，和「`v2ShortDateTime` 的 9 处非 composable 落点」属于同一类障碍（ADR-ARCH-262/270），
应该合并成一个「非 composable 文案」专项做完。

**截图**：1 个 `CustomDateRangeDialogLargeText` 预览补 `locale = "zh-rCN"`；补完后与旧图**自动一致**
（`updateDebugScreenshotTest` 没有产生新文件），说明中文输出逐字未变。

**验证**：`android:verify`、`android:check:offline`（88 个 JVM 测试类）、`android:screenshot` 344/0、
`test:frontend` 330、`check:architecture`、`check:docs`、`check:copy`
（安卓 1,108/101 → **1,105/101**；`V2SingleDayDialog.kt` 4 → 3、`V2CustomRangeDialog.kt` 10 → 8）。

## ADR-ARCH-272 选中态两个词提到 `semantics` 之前：`V2RangeSelector` / `V2SegmentedControls` 整文件清零

**背景**：ADR-ARCH-271 把「选中态 9 处」记成了待办，因为它们全在
`semantics { stateDescription = if (…) "已选择" else "未选择" }` 里——**非 composable 上下文**。
上一轮插错了锚点（落到了别的 `Box` 上）被编译器抓出来并回滚。

**这次的做法**：在**每个**包含该 `semantics` 的 composable 作用域里，先把两个词算成局部量，再进 Modifier 链：

| 文件 | 插入位置 |
|---|---|
| `V2AtomicComponents.kt` | `rows.forEach { row -> … SideEffect { … } }` 之后（每行一份） |
| `V2RangeSelector.kt` | `V2RangeOption` 的函数体开头；`V2GlobalRangeControl` 里 `val customShape` 之后 |
| `V2SegmentedControls.kt` | `panes.forEach { pane -> … }` 之后 |

**关键点**：**锚点要选「按行执行一次的语句」**（`forEach` 的首行、`val` 声明），不要选 `Box(` / `TextButton(`
这类**在多处出现**的调用——上一轮就是撞在这里。与 ADR-ARCH-267 的「先解连锁点」是同一套手法。

**收敛**：`V2RangeSelector.kt` **4 → 0**、`V2SegmentedControls.kt` **2 → 0**，两个文件从基线移除
（安卓文件数 101 → **99**）。`common_selected` / `common_unselected` 现在是共用键。

**剩余**：`SharePosterUi.kt` 还有 2 处同样的 `semantics` 选中态（海报表面，与 `shareSummary` 同一批），
按「逐表面」的节奏留到海报批次。

**验证**：`android:verify`、`android:check:offline`（88 个 JVM 测试类）、`android:screenshot`（344 项 0 失败，
没有预览需要重录）、`test:frontend` 330（4 条读源码断言改守 `selectedWord`/`unselectedWord`）、
`check:architecture`、`check:docs`、`check:copy`（安卓 1,105/101 → **1,097/99**）。

## ADR-ARCH-274 五个「只剩一条」的界面文件一次清完：单条也要连预览一起改

**背景**：基线里有一批文件只剩 1 条中文：`V2EmptyState`（「查看接入步骤」默认参数）、
`V2NavigationBar` / `V2NavigationRail`（`onClick("切换到${destination.label}")`）、
`V2CalendarMonthGrid`（`"${monthValue}月"`）、`FullScreenWidgetV2`（「等待可验证的看板快照」）。

**决定**：一次清完，4 条资源（`nav_switch_to` / `onboarding_view_steps` / `calendar_month_value` /
`ambient_waiting_snapshot`）。两个导航项的读屏动作名在 `semantics { }` 里，**先把 `switchLabel` 算成局部量**
（ADR-ARCH-272 的手法）；`V2EmptyState` 的默认参数可以直接用 `stringResource`（Composable 默认参数允许）。

**踩到的现实：一条文案也能牵动 16 张预览。**「N 月」这一条让所有日历/热力图/`Toke14`/onboarding 预览重渲染
（它们没声明 `locale`，于是回落到英文「Month 7」）。16 张都补了 `locale = "zh-rCN"`，重录后
**逐张与旧图像素完全一致**——说明中文输出没变，只是这些预览以前靠「字面量是中文」碰巧对得上。

**判断标准（写给下一批）**：估一个批次的工作量，不能只看「几条文案」，要看**这条文案出现在几个预览里**。
a11y-only 的文案（`contentDescription` / `stateDescription`）最便宜——不进像素；可见文案一律要按
「涉及多少个预览」来估，而预览的 `locale` 缺失会让一次小改动变成十几张图的核对。

**验证**：`android:verify`、`android:check:offline`（88 个 JVM 测试类）、`android:screenshot` 344/0、
`test:frontend` 330（2 条读源码断言改守 `switchLabel`）、`check:architecture`、`check:docs`、`check:copy`
（安卓 1,097/99 → **1,092/94**，五个文件同时从基线移除）。

## ADR-ARCH-275 热力图与图例 18 条清零：星期名与「少/多」直接复用已有键

**背景**：`ui/charts/HeatmapCanvas.kt` 18 条中文：星期名一列（一…日）、两张读屏描述、
选中日期的浮层（「· 活跃 / 无消耗 / 查看当天 / 关闭选中日期」）、色阶图例两端（少 / 多）与三个非颜色线索
（覆盖外 / 当前查询 / 未来）。

**决定**：**先找能复用的，再建新键**——

| 原来 | 现在 |
|---|---|
| `listOf("一"…"日")` | 复用 `rhythm_weekday_*`（活动节律那套 7 条） |
| 「少」「多」 | 复用 `chart_legend_less/more`（ADR-ARCH-246 建的） |
| 其余 9 条 | 新建 `heatmap_*` |

星期名这次是**第二次**出现（第一次在 rhythm），所以没有新建；下次在第三个地方再看到，应该问一句
「为什么它不在一个共享的地方」。这也是本分支反复验证的一条：**同一句话的第二份副本，永远比第一份贵**。

**截图**：**0 张预览需要重录**——日历/热力图相关的 16 张在 ADR-ARCH-274 已经补过 `locale`，
而这里的中文输出逐字未变。

**验证**：`android:verify`、`android:check:offline`（88 个 JVM 测试类）、`android:screenshot` 344/0、
`test:frontend` 330、`check:architecture`、`check:docs`、`check:copy`
（安卓 1,092/94 → **1,074/93**；`HeatmapCanvas.kt` 整文件清零）。

## ADR-ARCH-276 额度页骨架 19 条清零：`QUOTA_PACE_NOTE` 常量换成资源

**背景**：`ui/quota/V2QuotaSection.kt` 19 条中文：分区标题、四种状态卡（读取中 / 未同步 / 不可用 / 空态）、
同步行标签、警告标题、历史分组的展开态与读屏描述、以及一句 129 字的「匀速线怎么读」常量。

**决定**：19 条进 `quota_*` 资源；`QUOTA_PACE_NOTE` 这个 `const val` 换成 `quota_pace_note`——
**常量形式的说明文案等于不可翻译**（ADR-ARCH-261 在 `RHYTHM_CLOUD_LIMIT_NOTE` 上踩过同一条）。
历史分组的 `semantics { stateDescription / contentDescription }` 里先把三句算成局部量（ADR-ARCH-272 的手法）。

**踩到的两个坑（都是 Android 资源机制本身）**：

1. **键名撞车**：`quota_observed_at` 已存在（「观测 %1$s」，ADR-ARCH-244），我新加的「最近观测 %1$s」
   与它重名 → `mergeDebugResources: Found item String/quota_observed_at more than one time`。
   新键改名 `quota_last_observed_at`。**这已是第二次撞键**（前一次是 `quota_source_manual`），
   说明「按语义起名」时得先 `grep` 一遍字符串表。
2. **英文撇号必须转义**：`quota_empty_body` 里有 `window's`，aapt2 报
   `Invalid unicode escape sequence in string`——资源里的 `'` 要么写成 `\'`，要么整串加双引号。

**截图**：3 个额度状态预览（`Fresh account quota dark`、`Quota recovery refreshing`、`Quota unavailable recovery`）
补 `locale = "zh-rCN"` 后重录，**逐张与旧图像素完全一致**。

**验证**：`android:verify`、`android:check:offline`（88 个 JVM 测试类）、`android:screenshot` 344/0、
`test:frontend` 330、`check:architecture`、`check:docs`、`check:copy`
（安卓 1,074/93 → **1,055/92**；`V2QuotaSection.kt` 整文件清零）。

## ADR-ARCH-277 顶栏状态收成 `V2TopStatus` 语义：`V2AtomicComponents` 中文基线归零

**背景**：`v2DashboardTopStatusText(state)` 是纯函数，直接返回 8 句中文（加载中 / 正在刷新 + 快照时间 /
刷新失败 / 离线快照 / 数据已过期 / 兼容模式）。它只有一个生产调用点，却有 **8 条 JVM 断言**钉在句子上。

**决定**：拆成 `v2TopStatus(state): V2TopStatus?`（Loading / RefreshingSnapshot(at) / Refreshing /
Error(text) / OfflineSnapshot(at) / Stale / Compat）+ `render(res)`。快照时间作为**数据**留在语义里
（测试仍能断言时区换算的结果 `07-15 12:41`，这条是这个函数最值钱的契约）；`Error` 携带后端原文，
空串时回退到「刷新失败 · 显示已有数据」。

**为什么值得拆**：它是唯一一个「纯函数 + 只有一处渲染 + 有 8 条句子断言」的组合。改成语义后，
测试断言从「哪句中文」变成「哪种状态 + 哪个时间戳」——**时区契约反而更明确了**（以前靠句子里的时间片段间接验证）。

**收敛**：`V2AtomicComponents.kt` **7 → 0**，从基线移除（安卓文件数 92 → **91**）。

**验证**：`android:verify`、`android:check:offline`（88 个 JVM 测试类）、`android:screenshot`（344 项 0 失败，
0 张需要重录）、`test:frontend` 330、`check:architecture`、`check:docs`、`check:copy`
（安卓 1,055/92 → **1,048/91**）。

## ADR-ARCH-278 日历两个小文件清零：能复用的「取消 / 查看当天」不新建键

**背景**：`V2DayReviewSummary`（3 条：当天复盘标题、返回原视图、记录/模型/工具计数）与
`V2SingleDayDialog`（3 条：查看某一天、取消、查看当天）。

**决定**：4 条新键（`calendar_*`）+ **2 条复用**——「取消」复用 `me_cancel`、「查看当天」复用
`heatmap_open_day`（热力图浮层上那个按钮说的是同一件事）。这是第三次在同一批里靠「先找现有键」
减少新增（前两次：设置区复用 `me_*`、热力图复用星期名与「少/多」）。

**累计口径**：到本条为止，安卓文案基线 **1,648 → 1,042 条**、**125 → 89 文件**（−606 条 / −36 文件），
其中 **17 个文件整份归零**并从 `android-copy-baseline.json` 移除：
`LedgerQuotaCardLogic`、`V2RhythmSection`、`V2DimensionsSection`、`V2MeStandby`、`V2RangeSelector`、
`V2SegmentedControls`、`V2NavigationBar`、`V2NavigationRail`、`V2CalendarMonthGrid`、`V2EmptyState`、
`FullScreenWidgetV2`、`HeatmapCanvas`、`V2QuotaSection`、`V2AtomicComponents`、`V2ModelDistributionCard`、
`V2DayReviewSummary`、`V2SingleDayDialog`。

**验证**：`android:verify`、`android:check:offline`（88 个 JVM 测试类）、`android:screenshot` 344/0
（0 张需要重录）、`test:frontend` 330、`check:architecture`、`check:docs`、`check:copy`
（安卓 1,048/91 → **1,042/89**）。

## ADR-ARCH-279 主卡三件套收成语义：胶囊 / 趋势入口 / 副行

**背景**：`TodayHeroPresentation.kt` 23 条中文里有三块是「一个纯函数直接返回一句话」：
变化胶囊的三种非百分比说法（新增 / 基线缺失 / 无自动基线）、趋势入口（`查看趋势[ · 峰值 X]`）、
主卡副行（`有效 X · 缓存 Y` / `输入 X · 输出 Y`）。它们的调用点全在 `V2HeroCard.kt` 的 composable 里，
但 `TodayHeroPresentationTest` 拿不到 `Resources`（纯 JUnit + `android.jar` 桩），所以断的全是句子。

**决定**：三块都收成**语义类型 + `render(res)`**——
`HeroChangeCapsule(kind, percentText, arrowUp)`、`HeroTrendAction(peak)`、
`HeroTokenSubline(mode, first, second)`。百分比与两个数是**数据**（保留在语义里），措辞进资源。

**收益**：测试从「哪句中文」变成「哪种基线 / 峰值是不是 10:00 / 两个数是不是 900K 与 360K」。
副行那条尤其明显——以前靠 `startsWith("有效 ")` 判断口径，现在直接断 `mode`。

**本批刻意没动**：三格固定槽位（`todayMetricStrip` 的「活跃时段 / 活跃天数 / 缓存复用率 / 记录数」与
`小时 / 天 / 连续 N 天` 这类单位）、`recordNote`。它们把「标签 + 数值 + 备注」三件一起返回，
需要整条链路换成语义槽位才能翻，属于下一批。文件因此仍在基线里：**23 → 15 条**。

**验证**：`android:verify`、`android:check:offline`（88 个 JVM 测试类）、`android:screenshot` 344/0
（0 张需要重录）、`test:frontend` 330、`check:architecture`、`check:docs`、`check:copy`
（安卓 1,042/89 → **1,034/89**）。

## ADR-ARCH-280 三格槽位语义化：`TodayHeroPresentation.kt` 整份归零

**背景**：上一批（ADR-ARCH-279）留下的 15 条：三格固定槽位把「标签 + 数值 + 单位 + 备注」拼成三个字符串返回，
`小时 / 天`、`连续 N 天`、`≥ N 天`、`缓存读 X`、`较昨日同期 +5` 全在字符串里。

**决定**：`TodaySecondaryMetric(slot: HeroMetricSlot, value, unit: HeroUnit?, notes: List<HeroMetricNote>)`
+ `labelText(res)` / `valueText(res)` / `noteText(res)`。单位由 `slot` / `unit` 决定，不再作为字符串传入；
`provenStreakNote` 从「返回 `≥ 3 天`」改成「返回 `HeroMetricNote.Streak(3, openEnded = true)`」。

**截图门禁抓到一个真回归**：改造时把 `activeDeltaNote` 里「差值为 0 就不写」的分支漏了，于是三格下方多出一行
`0 小时`，20 张看板预览整卡位移。旧代码的空串靠 `joinToString` 过滤，新代码必须显式 `null`。
**这是本分支第 N 次靠像素比对发现逻辑漏项**，也说明「返回空串」改成「返回 null」时，要顺着原来的
`filter { it.isNotBlank() }` 找到那个隐式条件。

**另一处：把「渲染结果当条件」的最后一例改掉**。`heroChangeCapsule` 里 `if (text == "0.0%" || text == "不可得")`
正是 ADR-ARCH-265 点名的坏味道，改成 `abs(percent) < 0.05`（一位小数显示阈值），既去掉字面量，
也不再依赖格式化器的输出形状。

**收敛**：`TodayHeroPresentation.kt` **15 → 0**，整份从基线移除（安卓 89 → **88 文件**、1,034 → **1,019 条**）。

**验证**：`android:verify`、`android:check:offline`（88 个 JVM 测试类）、`android:screenshot` 344/0、
`test:frontend` 330、`check:architecture`、`check:docs`、`check:copy`。

## ADR-ARCH-281 `v2ShortDateTime` 不再替调用点说「未知」

**背景**：`ui/foundation/V2Formatters.kt` 的 `v2ShortDateTime(value)` 是纯格式化函数，解析失败时直接返回
中文「未知」。它是**最后一处**把文案埋进格式化器的写法（`v2ResetLabel`、`v2CacheHit` 都已改成返回 null，
见 ADR-ARCH-255/258），也是「非 composable 专项」里唯一没解开的结：16 个调用点，其中 10 个在 ambient、
2 个在 `V2QuotaSection`、还有额度摘要卡、来源实体页等。

**决定**：`v2ShortDateTime(value): String?`（解析不出来就 null）+ `v2ShortDateTime(value, res): String`
（取 `common_unknown`）。**16 个调用点全部显式传 `Resources`**——不是加一个默认参数，因为默认参数会
让「哪一处说未知」重新变得不可见；已经有 `res` 在作用域的传 `res`，`semantics { }` 里也可以传（它不是 composable）。
唯一两处保留 nullable 形式的是 `v2TopStatus`（它把快照时间当**数据**放进 `V2TopStatus.RefreshingSnapshot`，
渲染时才落字，ADR-ARCH-277 已经这么设计了）。

**踩到的坑**：`V2QuotaSection` 里 `res` 在 LazyList 的 item lambda 里不可见，写成 `, res)` 会撞上包名
`androidx.compose.ui.res`，报 `expression expected, but package name found`（第四次踩同一个坑）。
那处改用内联 `LocalContext.current.resources`。

**契约测试同步**：`tests/frontend-contracts.test.mjs` 那条「额度页外层只写到分钟」是按源码文本断言的，
锚点从 `v2ShortDateTime(quota.snapshot.generatedAt)` 改成带 `LocalContext.current.resources` 的新写法。

**收敛**：`V2Formatters.kt` **1 → 0**（安卓 88 → **87 文件**、1,019 → **1,018 条**）。

**验证**：`android:verify`、`android:check:offline`（88 个 JVM 测试类）、`android:screenshot` 344/0
（0 张需要重录）、`test:frontend` 330、`check:architecture`、`check:docs`、`check:copy`。

## ADR-ARCH-282 待机额度组件清零：`设置`/`可用`/`历史数据` 三态先说清

**背景**：`ui/ambient/V2AmbientQuotaComponents.kt` 20 条——仪表下方的三态词（可用 / 历史数据 / 状态）、
`历史数据 · 更新于 X` 与 `X · 更新于 Y`（同一句话在三个绘制路径里各出现一次）、`额度[/ · 另有 N 个来源]`、
`额度待同步`、`未同步不代表 0%`（出现 **3 次**）、`额度加载中`、`暂无可绘制的额度窗口`、
`另有 N 个窗口未显示`、`更新 · X`。

**决定**：13 条进 `ambient_quota_*`。这 20 条全在 composable 上下文里（没有 `semantics { }`），
所以直接用 `stringResource(...)`，不必像 ADR-ARCH-272 那样先提局部量；
其中两处已经在用 `val res`，直接用 `res.getString`。

**收益**：`未同步不代表 0%` 这份「第三次副本」收成一个键——它是这个文件的语义核心（缺数据 ≠ 0%），
以前三处各自维护、漏改一处就会在某个尺寸上回到旧说法。

**收敛**：文件 **20 → 0**，整份从基线移除（安卓 87 → **86 文件**、1,018 → **998 条**）。

**验证**：`android:verify`、`android:check:offline`（88 个 JVM 测试类）、`android:screenshot` 344/0
（0 张需要重录）、`check:architecture`、`check:docs`、`check:copy`。

## ADR-ARCH-283 截图预览默认英文：文案迁移变红 ≠ 抖动，补 `locale` 后必须 `update` 而不是 `validate`

**背景**：把 `ui/ambient` 页脚三格（费用 / 记录数 / 缓存复用率）换成资源后，
`LowPowerDisplayAmbientPulseLandscapeScreenshot` 与 `...NoSeriesScreenshot` 稳定变红（`--rerun-tasks` 复跑两次仍红，
回滚立即绿）。`android:verify`、`android:check:offline`（88 个 JVM 测试类）全绿，说明不是编译或逻辑问题。

**根因（有像素证据）**：这些预览**没有 `locale`**，因此跑在默认的**英文 locale** 上——
硬编码中文时它照样显示中文，一旦换成资源就按 `values-en` 渲染成 `Cost / Records / Cache reuse`。
红的是那三个标签，位置与宽度都变了，其余像素不动。

**第二个坑（这次真正卡住的）**：给预览补 `locale = "zh-rCN"` 之后，参考图**文件名里的参数哈希变了**
（`_09fa6f18_0` → `_d72b0cec_0`），于是 `validateDebugScreenshotTest` 找不到对应金图、必然失败。
**补 `locale` 的正确顺序是 `updateDebugScreenshotTest` → 比对 → 删旧图**，不是 `validate`。
重录后与旧金图**不完全一致**（`zh-rCN` 会让已有的中文字也换一套字形回退），这是口径切换，需要人工确认。

**教训**：把「预览变红」判成抖动之前，先看**红的那几个像素在哪**——这次 diff 只有页面最底部一排小字，
而 `AmbientPulse*` 的已知抖动会落在脉冲弧上。位置不同，归属就不同。

**本批处置**：按「不确定就不硬推」回滚（未留半成品），顺序与结论已写进 `backlog.md`。

## ADR-ARCH-284 待机组件 15 条清零 + 按 ADR-ARCH-283 的流程重录两张金图

**背景**：`ui/ambient/V2AmbientComponents.kt` 33 条，先做 composable 上下文里那 15 条：
同期、三格页脚（输入 / 输出 / 费用）、待机页脚三格（费用 / 记录数 / 缓存复用率）、`12 周活跃度`、
`当前周期` / `上一周期`、`同期数据不可用`、`数据新鲜度`、`看板 · X[ · 本地缓存]`、
`额度 · 未同步（不代表 0%）`、`额度来自本地缓存`。

**按 ADR-ARCH-283 走了一遍完整流程**（这次没有停在中间）：
`validate` → 红的只有两个 `LowPowerDisplayAmbientPulse*` 预览 → 给这两条 `@Preview` 补
`locale = "zh-rCN"` → `updateDebugScreenshotTest` → 新图与旧图逐字节**不一致**（预期：`zh-rCN`
换了一套字形回退）→ **人工看图确认**：页脚三格是 `费用 / 记录数 / 缓存复用率`，
其余像素与旧图同版式 → `git rm` 旧图 → `validate` **344 项 0 失败**。

**复用键**：`记录数` 复用 `hero_metric_records`、`缓存复用率` 复用 `hero_metric_cache_reuse`
（这两个键是 313 那批为今日主卡建的，措辞相同）。

**留下的 18 条**（下一批，都是非 composable）：`ambientCadenceLabel`（纯函数返回「数据变化时更新 /
对齐整点 15 分钟刷新」）、`ambientDirectionalDelta`（**拿渲染结果当条件**：`delta.label == "本期新增"`）、
`ambientUpdatedTime`（返回「待同步」）、`semantics { contentDescription }` 五处、
以及 555–625 那段读屏文案列表。

**验证**：`android:verify`、`android:check:offline`（88 个 JVM 测试类）、`android:screenshot` 344/0、
`test:frontend` 330、`check:architecture`、`check:docs`、`check:copy`（安卓 998/86 → **983/86**）。

## ADR-ARCH-285 待机组件读屏文案：8 条 `semantics` 里的话先算成局部量

**背景**：`V2AmbientComponents.kt` 剩下 18 条里有 8 条在 `semantics { contentDescription = ... }` 里：
主数字读屏、曲线读屏（`buildString` 拼三段）、对比表三行（`label` + 本期/上期/差值）、
今日一句、以及两处 `JEIDORF` 字标（`V2AmbientFooter` 与 `V2JeidorfWordmark` 各一处）。

**决定**（全部沿用 ADR-ARCH-272 的手法，这次一次做四组）：
- 主数字与今日一句：在 composable 顶部用 `LocalContext.current.resources.getString(key, args...)` 算成
  `heroA11y` / `quoteA11y`，`semantics { }` 里只引用变量。
- 曲线读屏那段 `buildString`：`res` 在 `remember` 外面取（`chartRes`），三句改成
  `ambient_series_points / prev_points / peak`，**前导「，」留在模板里**（ADR-ARCH-254：不要把以空格开头
  的片段单独成键；全角逗号不是空白，所以这里安全）。
- 对比表：`Triple` 的第一个元素从 `String` 换成 `@StringRes Int`，`rows.forEach { (labelRes, ...) }` 里
  先取 `labelText`，整句 `ambient_row_a11y` 也一起算好。
- 字标：两处各取一次 `signatureA11y`（同一个键，两处都要用，不能提到文件级——那会脱离 composition）。

**收敛**：`V2AmbientComponents.kt` **18 → 5**（安卓 983 → **970 条**，文件数仍 86）。

**剩下的 5 条**（下一批，都要动签名）：`ambientCadenceLabel`（两个枚举标签）、
`ambientDirectionalDelta` 里的 `delta.label == "本期新增"`（**拿渲染结果当条件**，ADR-ARCH-265 正例）、
`ambientUpdatedTime` 的 `?: "待同步"`、日期格式 `"M月d日 EEEE"`。

**验证**：`android:verify`、`android:check:offline`（88 个 JVM 测试类）、`android:screenshot` 344/0
（0 张需要重录）、`check:architecture`、`check:docs`、`check:copy`。

## ADR-ARCH-286 待机节奏 / 待同步 / 日期模式串：`Locale.getDefault()` 不跟配置走

**背景**：`V2AmbientComponents.kt` 最后 5 条里的 4 条：`ambientCadenceLabel`（数据变化时更新 / 对齐整点 15 分钟刷新）、
`ambientUpdatedTime` 的 `?: "待同步"`、日期格式 `"M月d日 EEEE"`。（第 5 条 `delta.label == "本期新增"`
属于 `LedgerTrendLogic` 那批，见下。）

**决定**：
- `ambientCadenceLabel(profile): String` → `(profile, res)`，6 个调用点全部显式传 `LocalContext.current.resources`；
- `ambientUpdatedTime(state)` → 返回 `String?`，另加 `(state, res)` 重载（与 ADR-ARCH-281 同一套手法）；
- 日期**不用** `ofLocalizedDate(FULL)`：`FULL` 会把年份也带上（中文 `2026年12月4日星期五`），
  待机屏头部本来就窄，那是真版式变化。改成「**模式串进资源**（中文 `M月d日 EEEE`、英文 `MMM d, EEEE`）
  + 按配置 Locale 格式化」。

**撞到的真问题**：第一版用 `Locale.getDefault()` 格式化，**13 张预览全红**。
`Locale.getDefault()` 是 JVM 默认值，既不跟系统语言、也不跟 `@Preview(locale = …)` 走；
换成 `LocalConfiguration.current.locales[0]` 之后，13 张里 12 张**逐像素与旧图一致**（AAA 说明模式串方案对）。
剩下 1 张 `LowPowerDisplayAmbientGlanceLandscape`：它显示的「更新 13:21」在 `lastUpdatedEpochMillis`
为空时会写「待同步」→ 现在走资源 → 默认英文 locale 下变 `Not synced`，因此它**确实需要** `locale = "zh-rCN"`。
补上后按 ADR-ARCH-283 流程重录一张金图（`12a6c8a2` → `8bf6e56e`），人工看图确认「数据变化时更新」与
「更新 13:21」都对，删旧图收尾。**344 项 0 失败**。

**顺带修掉一个格式瑕疵**：批量补 `locale` 的脚本把参数拼成了 `backgroundColor = …\n,\n locale = …`，
Kotlin 允许（尾随逗号）但很难看，已统一改回 `,\n locale = …`。

**收敛**：`V2AmbientComponents.kt` **5 → 1**（安卓 970 → **966 条**，文件数仍 86）。
剩下那 1 条跟着 `LedgerTrendLogic` 一起做——它要先把 `DeltaPresentation(label, tone)` 的 `label`
拆成「种类 + 数据」，`ambientDirectionalDelta` 里 `delta.label == "本期新增"` 这种**拿渲染结果当条件**
才能一起消失。

**验证**：`android:verify`、`android:check:offline`（88 个 JVM 测试类）、`android:screenshot` 344/0、
`check:architecture`、`check:docs`、`check:copy`。

## ADR-ARCH-287 `DeltaPresentation` 拆种类：`ambientDirectionalDelta` 不再从字符串猜方向

**背景**：`LedgerTrendLogic.kt` 的 `DeltaPresentation(label, tone)` 把三种说法（本期新增 / 无可比基数 /
同期不可用）和「百分比数字」混在同一个 `label` 里。后果有两层：

1. 三种说法不可翻译（英文界面下也说中文）；
2. `ui/ambient/V2AmbientComponents.kt` 的 `ambientDirectionalDelta` 靠**渲染结果**决定箭头：
   `label.startsWith("+") || label == "本期新增"` → `↑`。这正是 ADR-ARCH-265 点名的坏味道，
   也是这个文件最后一条中文（改语言就会让箭头判断失效）。

**决定**：`DeltaPresentation(kind: DeltaLabelKind, percentText: String?, tone)` + `render(res)` + `arrow()`。
`arrow()` 只看 **kind 与 percentText 的首字符**，`New` 直接给 `↑`，两种「不可比」直接给 `→`。
`ambientDirectionalDelta(delta, res)` 变成 `"${delta.arrow()} ${delta.render(res)}"` 一行。

**测试同步**：6 处 `assert(X.label)` 改成断 `kind` / `percentText`——`−10%`、`+25%` 这类**数值契约仍逐字断言**
（它们是 R-11 的格式契约，不是文案）。

**踩坑（第五次）**：`V2AmbientComponents` 里两处 `delta.render(res)` 撞上包名 `androidx.compose.ui.res`
（那两处作用域里没有 `res` 局部量），改内联 `LocalContext.current.resources`。

**收敛**：`ui/ambient/V2AmbientComponents.kt` **1 → 0**（安卓 **85 文件**、**962 条**），
`LedgerTrendLogic.kt` **19 → 16**。

**验证**：`android:verify`、`android:check:offline`（88 个 JVM 测试类）、`android:screenshot` 344/0
（0 张需要重录）、`test:frontend`、`check:architecture`、`check:docs`、`check:copy`。

## ADR-ARCH-288 摆件五档的文案进资源：枚举只留 `@StringRes` 键，测试改由资源文本守

**背景**：`AmbientMode` 是 `label` / `summary` / `einkSummary` 三个中文字段（5 档 ×3 = 15 条），
共 22 条。这个枚举**刻意不依赖 Compose 也不依赖 Android 资源**（文件头写着「必须能在 JVM 单测里穷举验证」），
所以不能像别处那样直接 `renderLabel(res)`。

**决定**：字段换成 `@StringRes val labelRes / summaryRes / einkSummaryRes`。
`@StringRes` 只是注解，枚举仍然拿不到 `Resources`、仍然无 Compose 依赖；渲染留在 UI 层
（`stringResource(mode.labelRes)` / `res.getString(...)`）。

**两处 `semantics { }` 的连锁**：`V2WidgetPreviewCard` 里那句读屏文案（`X摆件预览，彩色形态。摘要`）
也一起进资源（`widget_preview_a11y` + 两个形态词），并在 composable 顶部拼好再放进 `semantics`。

**测试怎么改（这里有个真坑）**：离线 R 桩把**所有资源 id 都算成 0**，所以 `labelRes != 0` 恒假、
`modes.map { it.einkSummaryRes }.toSet().size` 恒为 1——两条断言在 JVM 里**看起来通过不了**。
处理方式：
- `AmbientModeTest` 只保留「键存在性由编译与 `check:copy` 保证」这句话的注释，去掉 id 数值断言；
- 把「五档的墨水屏摘要两两不同、且不能与自己那档的彩色摘要雷同」搬到
  `tests/frontend-contracts.test.mjs`——直接读 `values/strings.xml` 的文本比对。
  这条**必须搬**，否则「打开墨水屏开关等于没变化」这种退化就没人守了（`test:frontend` 330 → 331）。

**收敛**：`AmbientMode.kt` **22 → 7**（安卓 **85 文件**、**944 条**）。`ui/ambient/V2WidgetPreviewCard` 也顺带少 1 条。

**验证**：`android:verify`、`android:check:offline`（88 个 JVM 测试类）、`android:screenshot` **344/0
且 0 张需要重录**（说明 `stringResource` 取到的就是原来那五个词）、`test:frontend` 331、
`check:architecture`、`check:docs`、`check:copy`。

## ADR-ARCH-289 墨水日报整份归零；顺带把「内容」与「文案」的界线写下来

**背景**：`ui/ambient/V2AmbientLedger.kt` 12 条——报头 `TOKENLEDGER 日报`、`同期对比`、`额度`、
`12 周活跃度`、`今日一句[：…]`、`— <出处>`、以及日期格式 `yyyy 年 M 月 d 日 EEEE`（两套版式各一份）。

**决定**：
- 4 条**直接复用**已有键（`ambient_quota_label`、`ambient_activity_weeks_12`、`ambient_quote_a11y`）；
- 新键 5 条（`ambient_ledger_title`、`ambient_ledger_date_pattern`、`ambient_comparison_title`、
  `ambient_quote_title`、`ambient_quote_source_line`）。`— %1$s` 里破折号不是空白，aapt2 不会削，安全（ADR-ARCH-254）；
- 日期沿用 ADR-ARCH-286 的做法：**模式串进资源 + 按 `LocalConfiguration` 的 Locale 格式化**。
  这次没有再撞 `Locale.getDefault()` 的坑，也没有一张预览需要重录。

**顺带定一条界线（写给后面的批次）**：`DailyQuote.kt` 里那 24 条是**引文与出处**（《论语》《荀子》…），
属于**内容**而不是界面文案——把它们翻译成英文等于替编辑部选「对应的英文格言」，与原生壁纸那 43 条同级，
**需要产品拍板**。Android 文案基线因此**不应该**追到 0：`DailyQuote` 会一直留在基线里，
唯一属于界面文案的是它的兜底标签「一言」（出处为空时的占位），那条等这 24 条一起定。

**收敛**：`V2AmbientLedger.kt` **12 → 0**（安卓 **84 文件**、**932 条**）。

**验证**：`android:verify`、`android:check:offline`（88 个 JVM 测试类）、`android:screenshot` **344/0 且 0 张重录**、
`test:frontend` 331、`check:architecture`、`check:docs`、`check:copy`。

## ADR-ARCH-290 挂件预览卡 21 条清零：三种「空/未同步」说法收成一套

**背景**：`ui/ambient/V2WidgetPreviewCard.kt` 22 条——缩略预览的两种刷新说明、`彩屏 / 墨水屏` 与它们
的读屏（`彩屏预览 / 墨水屏预览`）、报头日期模式串、`TOKENLEDGER 日报`、三处额度空态与未同步说明、
`X快照`、`Token · 点击切换`、三格页脚标签、两处「另有 N 个…」、以及两种 `% 可用 / 可用 %` 写法。

**决定**：
- 5 条**复用**已有键：`ambient_ledger_title`（报头）、`ambient_metric_cost` / `hero_metric_records` /
  `hero_metric_cache_reuse`（页脚三格）；
- 12 条新键（`widget_*`）。`另有 N 个订阅来源` 与 `另有 N 个额度窗口未显示` **不合并**——两处数的是
  不同的东西（来源 vs 窗口），措辞必须分开；
- 两种百分比写法（`19% 可用` / `可用 19%`）也都成键：它们出现在**不同位置**（数值行 vs 读屏），
  语序不同才是正确的中文，不是重复。

**`%` 的转义**：资源里写 `0%` 会被 aapt2 当成格式串，必须写 `%%` 才渲染出一个百分号。
中英两处都统一成 `%%`（先前中文那两串写的是裸 `%`，能编译但语义模糊），重跑截图**逐像素不变**。

**收敛**：`V2WidgetPreviewCard.kt` **22 → 1**（安卓 932 → **911 条**，文件数仍 84）。
剩下 1 条是 `severity` 档位标签 `（$label）`，属于 `widgetAvailabilityBand` 那批（`WidgetModel.kt`），
下一批一起做。

**验证**：`android:verify`、`android:check:offline`（88 个 JVM 测试类）、`android:screenshot` **344/0 且 0 张重录**、
`check:architecture`、`check:docs`、`check:copy`。

## ADR-ARCH-291 挂件样式与主题进资源：`@StringRes` 又一次替掉了枚举里的中文字段

**背景**：`widget/WidgetModel.kt` 29 条，其中 16 条是三个枚举字段——
`WidgetMode(label, description)` 5 档 ×2、`WidgetThemeMode(label, description)` 3 档 ×2。
这些文案只出现在**配置页**（`WidgetConfigureActivity`，Compose）与**挂件本身**（Glance/RemoteViews），
都不需要从纯逻辑层拿到 `Resources`。

**决定**：沿用 ADR-ARCH-288 的做法——字段换成 `@StringRes labelRes / descriptionRes`，
渲染在配置页用 `stringResource(...)`（Compose），挂件那侧保持原样。
`WidgetConfigureActivity` 里那句「当前卡片固定为「X」」也一并成键（`widget_locked_mode`，
引号留在模板里——`「」` 是全角标点，不是空白，不会被 aapt2 削）。

**没收进本批的**：`WidgetRange.label`（今日/本周/本月）。它被 `WidgetModeCards` 里 8 处
`"${usage.range.label}有效 Token"` 这样的**字符串拼接**直接吃进去，而动宾结构在英文里顺序不同
（`Today effective token` 能直译，但 `"${label} ${tokens}"` 这种拼法换语言就可能错位），
所以要连拼接一起改成模板，单独一批做。

**收敛**：`WidgetModel.kt` **29 → 13**、`WidgetConfigureActivity.kt` **16 → 15**
（安卓 911 → **894 条**，文件数仍 84）。

**验证**：`android:verify`、`android:check:offline`（88 个 JVM 测试类）、`android:screenshot` **344/0 且 0 张重录**、
`check:architecture`、`check:docs`、`check:copy`。

## ADR-ARCH-292 挂件卡整份归零；`WidgetRange` 留到下一批（拼接是关键）

**背景**：`widget/WidgetModeCards.kt` 31 条——空态（`额度未同步 / 用量未同步 / 打开应用完成一次同步`）、
尺寸提示（`尺寸不足 / 请放大 / 请放大以…`）、`+N 来源`、`X有效 Token`、`预估费用 N`、`更新于 X`、
`订阅额度`、以及三句带破折号的长提示。

**做法**：Glance 的 `LocalContext` 是 composable，所以加了一个
`@Composable private fun widgetString(@StringRes id: Int, vararg args: Any)` 的小壳，
所有文案统一走它；`"${range} ${tokens}"` 这类**拼接改成模板**
（`widget_range_inline`、`widget_range_usage_line`、`widget_range_effective_tokens`），
不再把两个词直接拼在一起——拼接是 i18n 最容易错位的地方（语序不同就散架）。

**`WidgetRange.label` 这批没收**：它同时被 `WidgetLayout.kt` 的两个**纯函数**读屏构造器吃
（`widgetLayoutDescription` / `widgetQuotaBarsDescription`，里面还有 `额度未同步`、`用量未同步`、
`所选来源暂时读不到`、`；` 连接符）。改枚举字段会连带这两个函数、它们的调用方与拼接方式，
不是「换一个字段」的量级。已按原样留在基线里，下一批连读屏构造器一起改。

**收敛**：`WidgetModeCards.kt` **31 → 0**（安卓 **83 文件**、**863 条**）。

**验证**：`android:verify`、`android:check:offline`（88 个 JVM 测试类）、`android:screenshot` **344/0 且 0 张重录**、
`check:architecture`、`check:docs`、`check:copy`。

## ADR-ARCH-293 币种叫法进资源；顺手拆掉「拿界面文案当持久化键」

**背景**：`LedgerFormatting.kt` 26 条里，`CurrencyUnit(symbol, code, label)` 的 `label` 是中文字段
（美元 / 人民币），5 个调用点全在 composable 里（趋势页切换、趋势表单位、分段控件读屏、设置页两处）。

**决定**：`label` → `@StringRes labelRes`（ADR-ARCH-288/291 的同一手法），调用点用
`stringResource(...)` 或 `resources.getString(...)` 渲染。

**顺手修掉的一个真问题**：`CurrencyUnit.fromStored()` 里原来有一支
`it.label.equals(value, ignoreCase = true)`——**拿本地化文案当持久化键**。查了一下写入口：
`PrivacyStore.setPreferredCurrency` 存的是 `currency.code`（`USD` / `CNY`），所以那一支从来没被命中过；
而它一旦在别的语言下被用到，就会出现「存的是中文标签、读的时候语言已经变了」的错配。
改成按 `name` / `code` / `symbol` 认，并在 KDoc 里写明「持久化只写 code」。

**测试**：`LedgerUiLogicTest` 两条 `assertEquals("美元", …)` 改成断符号（离线 R 桩 id 恒为 0，
断不了资源 id）。这条契约的真正守卫是「设置页显示 `USD · 美元`」——它在截图门禁里。

**收敛**：`LedgerFormatting.kt` **26 → 24**（安卓 863 → **861 条**，文件数仍 83）。

**验证**：`android:verify`、`android:check:offline`（88 个 JVM 测试类）、`android:screenshot` **344/0 且 0 张重录**、
`test:frontend` 331、`check:architecture`、`check:docs`、`check:copy`。

## ADR-ARCH-294 路由页两类状态文案进资源；11 张金图按 locale 流程重录

**背景**：`ui/routing/V2RoutingSection.kt` 46 条里，最先做的是两类**纯函数返回的成对文案**：
`routingBlocker(feed, scene)`（登录中 / 读取中 / 云端没部署 / 登录过期 / 格式不认 / 云端不可用 /
三种空态，共 12 条）与 `routingStatusLine(...)`（实时 / 离线 / 未开启 / 失败 / 读取中 + 「读取失败，
显示上次结果」后缀，共 5 条）。

**做法**：两个函数都加 `res: Resources`（ADR-ARCH-281 的手法），调用点在 composable 里传
`LocalContext.current.resources`。`实时 · X更新Y` 与 `桌面已离线 N 分钟Y` 改成**带占位符的模板**，
不再把后缀拼在句子尾巴上——后缀里带不带括号由资源决定。

**截图**：11 张路由相关预览一次全红（它们都没写 `locale`，资源化后按英文渲染）。按 ADR-ARCH-283 走完：
补 `locale = "zh-rCN"`（12 处注解，其中一处是被顺带影响的挂件预览）→ `update` → 逐张比对——
**8 张逐像素完全一致**（只是文件名哈希变了），**4 张只有字形回退差异**（内容逐字对照过，`实时路由 ·
桌面在线 · 刚刚读取`、`网关`、`已切换 2 分钟前` 都在）→ 删旧图 → `validate` **344 项 0 失败**。

**没动的**：`ago()`（刚刚 / N 秒前 / N 分钟前 / N 小时前）**被 `wallpaper/WallpaperModel.kt` 共用**，
那是「壁纸 43 条待产品拍板」的同一片区域，而且「N 秒前」在英文里要复数（`1 second ago` vs
`5 seconds ago`），应该改成 `<plurals>` 而不是模板——留给壁纸那批一起定。

**收敛**：`V2RoutingSection.kt` **46 → 21**（安卓 861 → **836 条**，文件数仍 83）。

**验证**：`android:verify`、`android:check:offline`（88 个 JVM 测试类）、`android:screenshot` **344/0**、
`test:frontend` 331、`check:architecture`、`check:docs`、`check:copy`。

## ADR-ARCH-295 路由页再削 15 条：阶段词与尝试链也进资源，「跳过 / 拒绝 / 失败」的前导空格怎么处理

**背景**：`V2RoutingSection.kt` 剩 21 条：统计三格（请求 / 转路 / 报错）、`最近调用`、`查看接入步骤`、
阶段词（在途 / 已接通 / 转路接通 / 完成 / 转路完成 / 失败）、尝试链里的 `跳过 / 拒绝 / 失败` 与 `选路中`。

**做法**：`routingPhaseLabel(flow, res)` 与 `routingHopChain(flow, res)` 各加 `res`（各 1 个调用点，都在
composable），其余 5 条用 `stringResource`。

**踩到 ADR-ARCH-254 的老坑（第二次）**：`" 跳过"`、`" 拒绝"`、`" 失败"` 是**以空格开头**的片段，
单独成键会被 aapt2 削掉前导空格，尝试链就变成 `openai/gpt-5 429deepseek/…` 糊在一起。
处理：**键里不写空格**，分隔符由代码给（`" " + res.getString(...)`）——空格在两种语言里都是正确的分隔符，
所以它属于代码而不是文案。

**剩下的 6 条**：`ago()` 的 4 条（刚刚 / N 秒前 / N 分钟前 / N 小时前）与 `最近：` / `又一条：` 两个前缀。
`ago` 被 `wallpaper/WallpaperModel.kt` 共用，且英文要复数（`1 second ago` / `5 seconds ago`），
应该用 `<plurals>`；`最近：` / `又一条：` 与「读屏去重」的逻辑耦合（`previous.text.removePrefix(ANNOUNCE_AGAIN)`），
要连逻辑一起改。三条都属于壁纸那批的范围，留待产品拍板后统一处理。

**收敛**：`V2RoutingSection.kt` **21 → 6**（安卓 836 → **821 条**，文件数仍 83）。

**验证**：`android:verify`、`android:check:offline`（88 个 JVM 测试类）、`android:screenshot` **344/0 且 0 张重录**
（上一批已经把 locale 补齐了）、`test:frontend` 331、`check:architecture`、`check:docs`、`check:copy`。

## ADR-ARCH-296 分享版式五档进资源：`ShareLayoutKey` 换成 `@StringRes`，读屏句改成带占位符的模板

**背景**：`ShareSummary.kt` 58 条里最先动的是 `ShareLayoutKey(label, description)`
（数据海报 / 协作手记 / 连续成就 / 协作结算单 / 极简信号，各带一句说明，共 10 条）。
它被 `SharePosterUi` 用了 6 处，其中 4 处在 `semantics { }` 与插值句里：
`"${label}海报预览，点击查看可缩放大图"`、`"${label}全屏大图预览，可双指或双击缩放并拖动"`、
`"${label} · ${w} × ${h} · ${scale}×"`、`"${label}，${description}"`。

**决定**：枚举字段换 `@StringRes labelRes / descriptionRes`（ADR-ARCH-288 的同一手法）。
四处插值句全部改成**带占位符的模板**（`share_poster_preview_a11y`、`share_fullscreen_preview_a11y`、
`share_fullscreen_caption`、`share_layout_option_a11y`）——中文里「X海报预览」是前缀，英文里可能是后缀，
拼不得。`SharePosterPanel` 与 `SharePosterFullscreenPreview` 各取一个 `context.resources` 局部量，
`semantics` 里只引用变量。

**顺手的一致性**：那两句读屏原来把版式名直接拼在中文前面，现在完整句子由资源给出，
所以「海报预览，点击查看可缩放大图」这句也能单独翻译了。

**收敛**：`ShareSummary.kt` **58 → 48**、`SharePosterUi.kt` **32 → 29**（安卓 821 → **808 条**，文件数仍 83）。

**验证**：`android:verify`、`android:check:offline`（88 个 JVM 测试类）、`android:screenshot` **344/0 且 0 张重录**、
`check:architecture`、`check:docs`、`check:copy`。

## ADR-ARCH-297 分享面板 28 条清零：一句按钮文案里藏了两个分支

**背景**：`SharePosterUi.kt` 剩 29 条：标题与副题、尺寸说明（`高清 W × H（比例）`）、读取中、
`打开全屏大图预览`、`选择布局`、两组 `已选择/未选择`、费用隐藏三句、`正在生成 PNG…`、
`生成图片并分享 / 重试生成图片`、分享通道说明、`关闭大图预览`、缩放手势说明、`总结周期`、自定义区间说明。

**做法**：`SharePosterSheet` / `SharePosterPanel` / `SharePosterFullscreenPreview` / `SharePeriodSelector` /
`SharePeriodOption` 各取一个 `val shareRes = context.resources`，全部走 `shareRes.getString(...)`——
统一一套写法，是因为这批里 `semantics { }` 与 `Text(...)` 混在一起，逐个判断「这里能不能调 composable」
比统一取资源实例更容易出错。

**两个细节**：`生成图片并分享 / 重试生成图片` 原来是一行 `Text(if (…))`，进资源后展开成 if/else 两块；
`高清 W × H（比例）` 是**三个占位符**（宽、高、比例标签），比例标签本身由 `shareExportAspectLabel` 给出。

**截图**：7 张分享海报预览按 ADR-ARCH-283 流程处理（补 `locale` → `update` → 逐张看图确认
「生成周期总结 / 总结周期 / 选择布局 / 生成图片并分享 / 通道说明」都在 → 删旧图），**344 项 0 失败**。

**收敛**：`SharePosterUi.kt` **29 → 1**（安卓 808 → **780 条**，文件数仍 83）。
剩的 1 条是 `range.label`（`RangeKey` 枚举），与「剩余枚举名」那批一起做。

**验证**：`android:verify`、`android:check:offline`（88 个 JVM 测试类）、`android:screenshot` **344/0**、
`test:frontend` 331、`check:architecture`、`check:docs`、`check:copy`。

## ADR-ARCH-298 海报渲染器先做两档：`draw*` 各加一个 `Resources`，`res` 这个名字又撞包名

**背景**：`SharePosterRenderer.kt` 65 条，是五个海报版式的画布渲染（829 行）。文案分散在
`drawScorecard` / `drawJournal` / `drawAchievement` / `drawReceipt` / `drawSignal` 五个私有函数里。

**本批做了两档**（计分板 + 手记，13 条）：`有效 Token`、`较上期`、`本期高光`、`活跃` / `N 天`、
`缓存复用率`、`缓存净节省`、`记录数`、`主力工具`、`主力模型`、`暂无可证明数据`、`个活跃日`。
做法是给这两个 `draw*` 各加一个 `resources: Resources` 形参，调用点传 `context.resources`
（`render(context, …)` 本来就有 `context`）。

**踩到第六次同一个坑**：形参起名 `res` 会与包名 `androidx.compose.ui.res` 冲突，
报 `expression expected, but package name found`。改名 `resources` 立刻好。

**复用既有键**：`缓存复用率` → `hero_metric_cache_reuse`、`记录数` → `hero_metric_records`
（今日主卡那批建的键，措辞一致）；其余进 `poster_*`。

**刻意没动的**：`drawJournal` 里那句
`title.replace("周报","周记").replace("日报","日记")…`——它靠**中文后缀替换**把「周报」改成「周记」，
换语言直接失效。要改得先让 `ShareSummary.title` 带上「周期种类 + 版式」两个维度，
属于 `ShareSummary` 那批的活，这批先绕开。

**截图**：3 张 1080 海报导出预览按流程补 `locale` → `update` → **逐张看图确认**（计分板里
`有效 Token`、`较上期 +12%`、`活跃 3 天`、`缓存复用率 19%`、`主力工具 codex`、`已同步账本 · 生成于 …` 都在）
→ 删旧图 → `344 项 0 失败`。

**收敛**：`SharePosterRenderer.kt` **65 → 51**（安卓 780 → **766 条**，文件数仍 83）。

**验证**：`android:verify`、`android:check:offline`（88 个 JVM 测试类）、`android:screenshot` **344/0**、
`test:frontend` 331、`check:architecture`、`check:docs`、`check:copy`。

## ADR-ARCH-299 海报剩下三档：重复标签一律复用，拼接一律模板

**背景**：`SharePosterRenderer.kt` 剩 51 条里的 24 条，分布在成就 / 结算单 / 信号三档：
`连续 / 协作 / 记录`（成就竖排三行）、`协作结算单`、`已结算`、`X总计`、`有效 Token`、
`协作天数 / 本期峰值 / 主力工具 / 主力模型 / 较上期 / 记录数`（结算单六行）、
`输入 X / 输出 X / 缓存 X`（信号竖排三段）、`活跃`、`缓存复用率`。

**做法**：三个 `draw*` 各加 `resources: Resources`（调用点 `context.resources`）。
- **重复标签全部复用**：`有效 Token` → `poster_effective_token`（上一批建的）、`记录数` → `hero_metric_records`、
  `缓存复用率` → `hero_metric_cache_reuse`、`主力工具 / 主力模型` → `poster_top_tool / poster_top_model`、
  `较上期` → `poster_vs_previous`、`N 天` → `poster_days_value`。
- **拼接全部改模板**：`X总计` → `poster_receipt_total_of`、`输入X / 输出X / 缓存X` → 三个 run 模板。
  信号那三行是**竖排**的（一个字一个字画），如果写 `"输入" + 数字`，英文换序后竖排会读不通。

**截图**：5 张 1080 导出图按流程补 `locale` → `update` → 看结算单确认
（`AI协作结算单`、`已结算`、`本周总计`、`协作天数 3 天`、`主力工具 codex`、`较上期 +12%` 都在）
→ 删旧图 → `344 项 0 失败`。

**收敛**：`SharePosterRenderer.kt` **51 → 27**（安卓 766 → **742 条**，文件数仍 83）。
剩 27 条里主要是 `含估算`、`费用已隐藏`、`生成于 X`、`本期协作打卡 / 本期协作记录`、
`receiptPointLabels` 的星期名与五个「无数据」兜底，留一批做完。

**验证**：`android:verify`、`android:check:offline`（88 个 JVM 测试类）、`android:screenshot` **344/0**、
`test:frontend` 331、`check:architecture`、`check:docs`、`check:copy`。

## ADR-ARCH-300 海报渲染器收敛到 8 条：`brandFooter` 与 `drawComposition` 也要 `Resources`

**背景**：`SharePosterRenderer.kt` 剩 27 条，散在四处：成就档的「事实三格」与竖排 `天`、
结算单的 `本期协作打卡 / 本期协作记录` 与 `输入 X · 输出 Y · 缓存 Z`、信号档的 `输入/输出/缓存` 三个走带词、
以及**页脚**的 `含估算 / 费用已隐藏 / 生成于 X`。

**做法**：又给两个共享函数加了 `resources: Resources`——`brandFooter`（5 个调用点，逐个补
`resources = resources` 命名参数）与 `drawComposition`。页脚那段特别值得说：`含估算`、`费用已隐藏`、
`生成于 X` 是**三个独立事实拼接**，以前 `buildList { add(...) }` 里直接写中文；现在每个事实各自一条资源。

**复用与新建**：`有效 Token`、`较上期`、`本期高光`、`缓存净节省`、`记录数`、`缓存复用率`、`N 天` 全部复用前几批的键；
新增 10 条（`poster_longest_streak`、`poster_days_unit`、`poster_still_accumulating`、两条记录标题、
`poster_io_cache_line`、`poster_cache_word`、`poster_includes_estimates`、`poster_cost_hidden`、`poster_generated_on`）。

**收敛**：`SharePosterRenderer.kt` **27 → 8**（安卓 742 → **723 条**，文件数仍 83）。
剩的 8 条是 `周报→周记 / 日报→日记 / 月报→月记 / 年报→年记` 这**四条中文后缀替换**
（每行两个字面量）——它靠替换中文后缀来改口，换语言直接失效；要改得先让 `ShareSummary.title`
带上「周期种类 × 版式」两个维度，属于 `ShareSummary` 那批的结构改造，这里明确留给它。

**验证**：`android:verify`、`android:check:offline`（88 个 JVM 测试类）、`android:screenshot` **344/0 且 0 张重录**、
`check:architecture`、`check:docs`、`check:copy`。

## ADR-ARCH-301 `RangeKey` 迁移卡在「JVM 测试没有 `Resources`」——这才是真正的阻塞点

**背景**：前两次尝试（ADR 记录见 `backlog.md`）都停在编译错误上，看起来是「调用点多」。
第三次按 `backlog.md` 里写的顺序做——**先给纯函数加 `res` 参数，再切枚举**——一路改到
`InsightCalendar.dashboardRangeLabel`、`AuditPresentation.dashboardQuerySummary`、`WidgetLayout` 的三个读屏
构造器都收下 `Resources` 之后，编译器剩下的错误**全部只来自测试**：

```
AuditPresentationTest / InsightCalendarTest / QuotaWindowConsistencyTest / WidgetLayoutTest
  error: no value passed for parameter 'res'
```

**这才是真阻塞**：这几个函数的 JVM 单测**没有任何办法拿到 `Resources`**——
`android.jar` 桩里 `Resources` 的每个方法都是 `throw Stub!`，离线 R 桩的 id 又全是 0。
之前的批次之所以能顺利推进，是因为那些函数要么被改成**语义类型**（`V2TopStatus`、`DeltaPresentation`、
`AmbientMode.labelRes`），要么本来就没有句子断言；而这些函数**恰恰是靠断言整句来守行为的**
（「额度未同步」「同日自定义区间写成 `7/13`、跨日写成 `7/13 至 7/15`」）。

**决定（本批不做，记录方向）**：这三类函数迁移前必须先解决「JVM 里怎么测带 `Resources` 的渲染」。
三个候选，按代价从低到高：
1. **测试侧自带一个 `FakeResources`**：继承 `Resources` 覆盖 `getString(Int)` / `getString(Int, vararg Any)`，
   从 `values/strings.xml` 解析出真实文案喂进去。好处是断言仍是整句、不需要 Robolectric；
   代价是要维护一个解析器（约 40 行），且字符串带占位符时要按 `%n$s` 顺序填。
2. **把断言改成断语义**（像 `DeltaPresentation` 那样先拆种类）：适合「同一句话有多种来源」的函数，
   不适合纯排版句（`7/13 至 7/15`）。
3. **引入 Robolectric**：最正统，但会给全部 88 个测试类加依赖与启动开销，需要单独评估。

**结论**：先把「JVM 里怎么测资源化文案」定下来（建议从方案 1 起），再动 `RangeKey` / `WidgetRange` /
`LedgerFormatting` 这批**带句子断言的**函数。本条不是「做不动」，而是「顺序错了会反复回滚」——
三次尝试全部回滚、未留半成品，就是这笔学费买到的东西。

## ADR-ARCH-302 `TextLookup`：给「无 Compose 的纯逻辑」一条能测的取文本通道

**背景**：ADR-ARCH-301 定下了 RangeKey 类迁移的死结——生产要 `Resources`，而 JVM 单测里的
`Resources` 来自 `android.jar` 桩，**每个方法都 `throw Stub!`**，于是那些「断言整句」的测试再也写不出来。

**决定**：新增一层自己的窄接口 `TextLookup`（`text(id)` / `text(id, vararg args)`）：
- 生产实现 `ResourceTextLookup(res)` 直接转发 `Resources.getString`；
- 测试实现 `MapTextLookup(map)` 用「id → 模板」的表，按 `%1$s` / `%2$d` 序号代入，
  并把 `%%` 还原成一个百分号（与 `getString` 一致，ADR-ARCH-290 踩过）；
- 这层**不依赖 Compose**，只依赖 `androidx.annotation.StringRes`，所以纯逻辑层可以只认这个接口。

**为什么不是别的方案**：继承 `Resources` 做假实体会在 `super(...)` 就抛 `Stub!`；Robolectric 会给
88→89 个测试类整体加开销。自定义窄接口是唯一「零运行时依赖 + 断言仍是整句」的解。

**自测**（`TextLookupTest`，4 条）：位置占位符代入、`%%` 还原、缺 id 时**大声失败**（不许静默返回空串）、
无参模板忽略多余参数。**缺 id 要抛**是刻意的：它防的是「替身里漏了一条键，测试却绿」。

**踩到的文案门禁**：替身的失败信息一开始写成中文，被 `check:copy` 拦住（新增文件 +2 条中文）。
开发者侧异常信息不属于界面文案，改成英文后基线不变——**但这也说明门禁对 main 源集是无差别的**。

**收敛**：文件数 83 不变、文案基线 723 不变（新文件 0 条中文）；JVM 测试类 **88 → 89**。
下一批用这条通道做 `RangeKey` / `WidgetRange` 与 `LedgerFormatting` 里那批带句子断言的函数。

## ADR-ARCH-303 离线 R 桩给每个资源键**不同的 id**：这是 `MapTextLookup` 能用的前提

**背景**：ADR-ARCH-302 加了 `MapTextLookup`（id → 文案的测试替身），第一次用它写测试就发现结果错位：
`widgetQuotaValue` 期望「可用 57%」却拿到「记录数」——因为离线编译脚本给**每个资源键都写
`const val X: Int = 0`**，`MapTextLookup` 的 map 里所有键因此是同一个 0，后写的那条覆盖全部。

**决定**：`scripts/check-android-kotlin.mjs` 生成 R 桩时按**名字排序后的序号**（`index + 1`）赋 id。
选序号而不是哈希：不同键之间绝不碰撞；同一版本内多次生成也稳定。Gradle 侧用真 `R`，不受影响。

**影响面**：`android:check:offline` 的 89 个 JVM 测试类全绿（此前靠 `id != 0` 或 id 去重的断言
本来就不可能成立，现在也仍然成立）；`AmbientModeTest` 里那两条「离线 R 桩 id 全为 0，所以不断言 id」
的注释可以改写成真正的 id 断言——留作下一批的清理项。

**为什么这条值得单独一笔**：它是**所有**「纯逻辑要吐可翻译句子」迁移的前置条件（`RangeKey`、
`WidgetRange`、`LedgerFormatting` 都卡在这）。没有它，`TextLookup` 只是好看。

**验证**：`npm run android:check:offline`（89 个测试类通过）。

## ADR-ARCH-304 `RangeKey` / `WidgetRange` 两个枚举一起进资源：先铺通道，最后才切枚举

**背景**：这个迁移来回试了四次（`backlog.md` 里记了全过程）。前三次都停在「编译错误看起来越改越多」，
第四次找到了两个真原因：**JVM 测试拿不到 `Resources`**（ADR-ARCH-301），以及 **`WidgetRange` 与
`RangeKey` 必须同批切**——先切哪个都会让另一个的 `.label` 变成编译错误，看着像「又冒出调用点」。

**这次的做法（也是留给同类的顺序）**：
1. **先铺通道**：`dashboardRangeLabel` / `dashboardQuerySummary` 与 `WidgetLayout` 的五个读屏构造器
   （`widgetUsageDescription` / `widgetQuotaCaption` / `widgetQuotaValue` / `widgetLayoutDescription` /
   `widgetQuotaBarsDescription`）一次性改成收 `TextLookup`；
2. **最后切枚举**：`RangeKey`、`WidgetRange` 的 `label` 换 `labelRes`，调用点只剩「传参」一种错误；
3. **测试补替身**：`rangeFixtures()` / `widgetFixtures()` 放在 `TextLookupTest.kt`，句子显式写在测试里；
4. **截图测试与契约测试同步**：`V2NavigationShellScreenshotTest` 用 `LocalContext.current.resources`
   取同一份文案再比对；`frontend-contracts` 里两条按源码文本断言的锚点跟着换成新签名。

**`WidgetLayout` 顺带清空**：它原来自己还有 8 条中文（`TokenLedger，暂无数据`、`；`分隔符、
`所选来源暂时读不到`…），这次跟着 `TextLookup` 一并进资源，于是这个文件**整份归零**。

**金图**：挂件的 9 张预览在资源化后变红（缺 `locale`），按 ADR-ARCH-283 的流程补 `locale` → `update` →
逐张比对（3 张逐像素一致、6 张仅字形回退）→ 删旧图，**344 项 0 失败**。

**收敛**：安卓 723/83 → **696/81**；`StatsContracts` 7 → 1、`WidgetLayout` 14 → 0、
`SharePosterUi` 1 → 0、`InsightCalendar` 17 → 16。

**验证**：`android:verify`、`android:check:offline`（89 个 JVM 测试类）、`android:screenshot` 344/0、
`test:frontend` 331、`check:architecture`、`check:docs`、`check:copy`。

## ADR-ARCH-305 隐藏费用开关的三句话进资源：`TextLookup` 的第二次实战

**背景**：`LedgerFormatting.kt` 里 `costMaskAccessibilityDescription` / `costMaskStateDescription` /
`costMaskActionLabel` 三个纯函数各返回一句中文（预估费用已隐藏 / 已显示 / 显示预估费用…），
6 个调用点全在 `semantics { }` 里（`V2HeroCard`、`V2TrendSection`、`V2SourcesSection`、`V2EntityContent`）。

**做法**：三个函数改收 `look: TextLookup`；四处调用点各提一个
`val costMaskLook = ResourceTextLookup(LocalContext.current.resources)` 到 composable 顶部，
`semantics { }` 里只引用这个名字。测试用 `costMaskFixtures()`，**断言仍是整句**。

**顺手修掉的一处守卫错位**：`RetiredWordingGuardTest` 原来要求「预估费用已隐藏，双击显示」「隐藏预估费用」
出现在**main 源集字面量**里——文案进资源后这条必然失败。改成：不在 Kotlin 里的两句去 `strings.xml` 里找，
仍在 Kotlin 里的（`不可得`、`预估费用不可得`）继续扫 main。**守卫没有变弱**（仍逐句断言），只是改对了地方。

**契约测试**：`frontend-contracts` 里那条按源码断言的 `costMaskActionLabel(masked)` 锚点换成带通道的新签名。

**收敛**：`LedgerFormatting.kt` **24 → 18**（安卓 696 → **690 条**，文件数仍 81）。

**验证**：`android:verify`、`android:check:offline`（89 个 JVM 测试类）、`android:screenshot` **344/0 且 0 张重录**、
`test:frontend` 331、`check:architecture`、`check:docs`、`check:copy`。

## ADR-ARCH-306 分享海报标题进资源：`buildShareSummary` 收 `look`，默认值一个字都不给

**背景**：`ShareSummary.kt` 48 条里先动 `shareTitle(range)`——六种周期各一句标题
（我的 AI 协作日报 / 周报 / 月报 / 年报、AI 协作里程碑、我的 AI 协作复盘）。

**决定**：`buildShareSummary(..., look: TextLookup)`，`shareTitle(range, look)` 变成「枚举 → 资源键」的映射。
**不给默认值**：中间我试过 `look: TextLookup = MapTextLookup(emptyMap())`，编译立刻过，
但那是**把崩溃藏起来**——生产调用点漏传时会在 `requireNotNull` 上抛「缺少资源 id」。默认参数在这个场景
等于给漏传开了后门，所以宁可让编译器逼着 11 个调用点都写上。

**调用点**：`SharePosterUi` 传 `ResourceTextLookup(context.resources)`；两个截图 fixture 传
`ResourceTextLookup(LocalContext.current.resources)`（其中一个 fixture 因此要标 `@Composable`，
它本来就在 composable 里被调用，只是签名没标）；`SharePosterTest` 的 11 处传 `shareFixtures()`。

**踩到的小坑**：用正则给 11 个调用点批量补参数时，跨行调用（`cnyExchangeRate = 7.2,` 后面还有参数）
被塞进了中间，编译器报的却是别的行——**批量改调用点后先 `check:offline` 再往下走**，比事后读 diff 便宜。

**收敛**：`ShareSummary.kt` **48 → 42**（安卓 690 → **684 条**，文件数仍 81）。

**验证**：`android:verify`、`android:check:offline`（89 个 JVM 测试类）、`android:screenshot` **344/0 且 0 张重录**
（标题文案与旧金图逐像素一致）、`test:frontend` 331、`check:architecture`、`check:docs`、`check:copy`。

## ADR-ARCH-307 海报周期标签：中文的「7月13日—7月15日」拆成六段模板

**背景**：`ShareSummary.sharePeriodLabel` 15 条，是海报上那行「7月13日—7月15日」「2026年7月 · 截至15日」
「累计至 2026年8月31日」，还有六种「来源截止不可得」的兜底。它由 `LocalDate` 的字段直接插值拼成，
断言在 `SharePosterTest` 里（`2026年7月14日—2026年7月14日`、`2026年8月31日`）。

**做法**：六个区间模板 + 一个日期模板（`share_date_cn` = `%1$d年%2$d月%3$d日`）+ 六条兜底，
全部经 `look.text(...)`。**关键是模板里带序号**：英文的日期顺序是「日/月/年」、区间是「后段在前」，
所以 `share_date_cn` 在英文里是 `%2$d/%3$d/%1$d`、`share_period_week_span` 是 `%3$d/%4$d – %1$d/%2$d`——
占位符顺序由资源决定，调用点只管按**语义**传（年、月、日）。

**`MapTextLookup` 的填法正好配合**：它按序号替换（`%1$`、`%2$`…），与参数顺序无关，
所以同一份调用点在两种语言下都能填对。

**截图零重录**：中文模板渲染出的字符串与旧金图逐字一致，**344 项 0 失败、0 张重录**。

**收敛**：`ShareSummary.kt` **42 → 27**（安卓 684 → **669 条**，文件数仍 81）。

**验证**：`android:verify`、`android:check:offline`（89 个 JVM 测试类）、`android:screenshot` 344/0、
`test:frontend` 331、`check:architecture`、`check:docs`、`check:copy`。

## ADR-ARCH-308 海报叙事句与星期名进资源：`ShareSummary` 只剩一处中文替换链

**背景**：`ShareSummary.kt` 剩 27 条，主要是海报上那句**叙事**（「这周，我和 AI 并肩协作了 3 天」
「今年最长连续记录 5 天」「区间高光落在 周二 · 450.0K」…共 15 句）、`已同步账本[ · 历史快照]`、
以及 `peakLabel` / `weekdayLabel` 里的星期名与 `（进行中）`。

**做法**：
- 15 句叙事全部模板化（`share_highlight_*`），带 `%1$d` / `%1$s` 占位；
- `peakLabel(point, look)`、`weekdayLabel(date, look)`、`sharePoint(..., look, ...)`、
  `heatmapPeakForRange(..., look)` 都收 `TextLookup`——`SharePoint` 是在**构建期**算出这些字段的，
  所以通道必须一路传下去，不能在渲染期补；
- 星期名单独成 `share_weekday_*`：**不复用**热力图那组 `rhythm_weekday_*`，后者是单字（一/二/三），
  海报要的是「周一」——同 ADR-ARCH-254 的原则：长得像不等于能复用。

**收敛**：`ShareSummary.kt` **27 → 1**（安卓 669 → **643 条**，文件数仍 81）。
剩的那 1 条是 `drawJournal` 里那个 `title.replace("周报","周记")…` 依赖的中文后缀，属于
**结构改造**（`title` 要带上「周期种类 × 版式」两个维度），单独一批做。

**验证**：`android:verify`、`android:check:offline`（89 个 JVM 测试类）、`android:screenshot` **344/0 且 0 张重录**、
`test:frontend` 331、`check:architecture`、`check:docs`、`check:copy`。

## ADR-ARCH-309 引导页四步整份归零：模型层收 `look`，四张金图只改名不改像素

**背景**：`ui/onboarding/V2OnboardingModels.kt` 21 条——四步引导（登录 / 桌面同步 / 锁屏壁纸 / 桌面小组件）
各自的标题、说明与动作名，全部按状态拼出来。

**做法**：`v2OnboardingSteps(facts, look)` 与四个 `*Step(facts, look)` 收 `TextLookup`；
调用点两处（`V2MeSection`、`V2FirstRunGuide`）传 `ResourceTextLookup(LocalContext.current.resources)`；
`V2OnboardingModelsTest` 的 4 处传 `onboardingFixtures()`——**断言仍是整句**
（例如「已收到 2 台设备的用量。」这种带数字的句子仍逐字比对）。

**截图**：4 张首次引导预览补 `locale = "zh-rCN"` 后重录，**逐像素完全一致**（只是文件名哈希变了），
说明资源里的中文与原来字面量**逐字相同**——这正是这批迁移想要的「零视觉改动」。

**收敛**：`V2OnboardingModels.kt` **21 → 0**（安卓 643 → **622 条**、**80 文件**）。

**验证**：`android:verify`、`android:check:offline`（89 个 JVM 测试类）、`android:screenshot` **344/0**、
`test:frontend` 331、`check:architecture`、`check:docs`、`check:copy`。

## ADR-ARCH-310 `LedgerAppearance` 名称进资源：最后一个共用 `label` 字段的枚举

**背景**：`LedgerAppearance`（深色 / 浅色 / E-ink）是 `label` 字段被四个枚举共用的最后一个
（前三个 `TokenDisplayMode` / `AmbientMode` / `ReportMetricMode` / `RangeKey` 都已迁完）。

**做法**：`label` → `@StringRes labelRes`，4 个调用点（`V2MeStandby` 两处、`V2MeSection` 两处、
`V2SettingsSections` 的 FilterChip）改用 `stringResource(...)`。`E-ink` 这一档中英同形，也照样成键——
**同形不等于不用键**：将来若要改成「墨水屏」，只改资源即可。

**收敛**：`LedgerUiLogic.kt` **2 → 0**（安卓 622 → **620 条**、**79 文件**）。

**验证**：`android:verify`、`android:check:offline`（89 个 JVM 测试类）、`android:screenshot` **344/0 且 0 张重录**、
`test:frontend` 331、`check:architecture`、`check:docs`、`check:copy`。

## ADR-ARCH-311 看板主屏 20 条进资源：空态分支改成「取哪个键」，而不是「取哪句字符串」

**背景**：`ui/LedgerDashboardV2Screen.kt` 22 条——全屏错误态（`看板暂时不可用` / `重试`）、
筛选空态（`没有匹配的消耗记录` / `当前筛选没有匹配记录。` / `清除筛选`）、明细空态的两套标题与提示、
`主要来源`、`返回原查询与复盘`（两处）、`当前显示缓存日历`、`载入中… / 加载更多`、
以及「还没有收到桌面端的数据」的两段说明。

**做法**：全部 `stringResource(...)`；`刷新中… / 刷新 / 重试` **复用**已有键
（`common_refreshing`、`me_refresh`、`common_retry`）。明细空态那两个分支
`if (narrowed) "没有匹配明细" else "当前范围没有明细"` 改成
`if (narrowed) stringResource(a) else stringResource(b)`——**分支结构没变**，
`frontend-contracts` 那条「空态不把『没有数据』说成『你条件设错了』」的断言跟着断「取哪个键」。

**踩到两个小坑**：
1. 批量替换时 `Concat` 拼的一半（`"载入中…" else "加`）把后面的 `载更多"` 剩在源码里，
   编译器报的是「unresolved reference '载更多'」——**改拼接要整段匹配**，不要只改前半句；
2. `common_loading` 已存在于旧键里，新加的造成 `Found item String/common_loading more than one time`，
   去重后保留旧值。

**收敛**：`LedgerDashboardV2Screen.kt` **22 → 1**（安卓 620 → **599 条**，文件数仍 79）。
剩 1 条是 `entityDescriptor?.label`（来源下钻的实体名，属于数据模型，不是界面文案）。

**验证**：`android:verify`、`android:check:offline`（89 个 JVM 测试类）、`android:screenshot` **344/0 且 0 张重录**、
`test:frontend` 331、`check:architecture`、`check:docs`、`check:copy`。

## ADR-ARCH-312 明细聚合粒度进资源；`entityKindLabel` 这批先按住

**背景**：`LedgerFormatting.kt` 剩 18 条，其中 4 条是明细页的聚合粒度（`云端小时聚合` / `日志聚合` /
`逐次请求` / `聚合明细`），另 3 条是协议实体类型（`工具` / `模型` / `来源`）。

**这批做了什么**：`detailGranularityLabel(granularity, items, look)` —— **粒度是协议值，叫法是文案**，
这句话原来写在函数 KDoc 里，现在落实成 `look.text(枚举键)`。调用点 1 处（明细页），
测试 5 处改传 `granularityFixtures()`，断言仍是整句。

**这批没做什么（刻意的）**：`entityKindLabel(kind)`。它与粒度长得一样，但它的调用点有一个是
**`v2TopBarSubtitle`——纯函数**，而该函数有 **9 个测试调用点**。要迁就得给纯函数加通道、
再改 9 处测试；它只值 3 条文案，性价比明显低于同批的其他项，所以**先按住**，
留给「顶栏副标题」那批一起做（那批本来就要动这个函数）。

**收敛**：`LedgerFormatting.kt` **18 → 14**（安卓 599 → **595 条**，文件数仍 79）。

**验证**：`android:verify`、`android:check:offline`（89 个 JVM 测试类）、`android:screenshot` **344/0 且 0 张重录**、
`test:frontend` 331、`check:architecture`、`check:docs`、`check:copy`。

## ADR-ARCH-313 手记版式标题拆字段：把「周报→周记」的中文替换链拆掉

**背景**：`SharePosterRenderer.drawJournal` 里有一段
`summary.title.replace("周报","周记").replace("日报","日记")…`——它靠**替换中文后缀**把手记版式的标题
改成另一种说法。换语言直接失效，而且「周报」变成「周记」这种语义差别无法用 substring 表达。

**决定**：`ShareSummary` 多一个 `journalTitle` 字段，由 `shareJournalTitle(range, look)` 从
五个独立键（`share_title_journal_*`）取；渲染器直接用 `summary.journalTitle`，**替换链删除**。
里程碑那档两种版式同名（`AI 协作里程碑`），所以复用 `share_title_all`。

**顺带**：`SharePosterRenderer.kt` **8 → 0**（整份归零），安卓 595/79 → **587/78**。

**踩到的**：`SharePosterTest` 的 `shareFixtures()` 缺新键，18 条测试一起抛「missing fixture text」——
**替身缺键会大声失败**（ADR-ARCH-302 刻意这么设计），正是它让这次遗漏当场暴露，而不是静默渲染成空串。

**验证**：`android:verify`、`android:check:offline`（89 个 JVM 测试类）、`android:screenshot` **344/0 且 0 张重录**、
`test:frontend` 331、`check:architecture`、`check:docs`、`check:copy`。

## ADR-ARCH-314 把「不敢断 id」的两条测试改回真断言

**背景**：ADR-ARCH-288 迁移 `AmbientMode` 时，因为离线 R 桩把所有资源 id 都写成 `0`，
`AmbientModeTest` 里两条本想断「不同键」的测试只能退化成弱断言（断 `storedValue` 去重），并在注释里写明「JVM 里断不了 id」。

**决定**（ADR-ARCH-303 修好 R 桩之后补上）：
- `everyModeCommitsToASubjectAndCarriesBothSummaries` 恢复 `assertNotEquals(mode.summaryRes, mode.einkSummaryRes)`；
- `einkSummariesAreDistinctPerMode` 恢复 `modes.map { it.einkSummaryRes }.toSet().size == modes.size`，并补一条 `labelRes` 的去重。

**为什么值得单独一笔**：弱断言会一直留在代码里当「已经测过了」的假象。**修好基础设施之后应该回头把
被它压弱的断言恢复**——否则那些注释会误导下一个读代码的人（「这里断不了」其实早就能断了）。

**验证**：`android:check:offline`（89 个 JVM 测试类通过）；改动只涉及测试，不触发截图/构建门禁。

## ADR-ARCH-315 明细记录数与看板加载读屏进资源

**背景**：`LedgerFormatting.kt` 剩 14 条里的 3 条：明细行的「N 条记录」与看板加载时的两句读屏
（`正在加载看板` / `正在刷新看板，当前仍显示上一次可验证快照`）。两者都是**纯函数返回整句**，
调用点在 composable 里。

**做法**：两个函数收 `look: TextLookup`；3 个调用点传 `ResourceTextLookup(LocalContext.current.resources)`
（`V2AtomicComponents` 的加载描述、`V2DetailRow` 的两处行标签）；测试 7 处传 `formattingFixtures()`。

**收敛**：`LedgerFormatting.kt` **14 → 11**（安卓 587 → **584 条**，文件数仍 78）。

**剩下的 11 条**：`VALUE_UNAVAILABLE` / `COST_UNAVAILABLE_SPOKEN` 两个 `const val`（它们**同时被当作比较依据**，
要先把「返回 null」改造做完才能搬）、`亿` 这一档金额量级词、`DailyAmountLabel` 的 4 条（元/美元/不足0.01/预估费用…）
与 `formatCompactMonetaryAmount`。这几条都属于「格式化器自身要换一种返回值」，不是加个参数能了事的，
留给下一次专项。

**验证**：`android:verify`、`android:check:offline`（89 个 JVM 测试类）、`android:screenshot` **344/0 且 0 张重录**、
`test:frontend` 331、`check:architecture`、`check:docs`、`check:copy`。

## ADR-ARCH-316 每日金额标签进资源：`dailyAmountLabel` 收 `look`，`不可得` 先复用旧键

**背景**：`LedgerFormatting.kt` 剩 11 条里，`dailyAmountLabel` 独占 5 条（`预估费用已隐藏` / `预估费用不可得` /
`元` 与 `美元` / `预估费用不足0.01X` / `预估费用X元`），另加它生成 `不可得` 时用的两个常量之一。

**做法**：`dailyAmountLabel(..., look)` 与 `recentDailyActivityRows(..., look)` 都收 `TextLookup`；
调用点 1 处（日历表）传资源通道，测试 15 处传 `formattingFixtures()`。
**`不可得` 复用已有键 `common_unavailable`**（去重时保留了旧值，英文是 `Unavailable`）——
新加的重复键被 aapt2 挡下（`Found item String/common_unavailable more than one time`），这是第 N 次提醒：
**加键之前先 grep**。

**截图**：3 张「每日费用」预览补 `locale` 后重录，**逐像素完全一致**。

**收敛**：`LedgerFormatting.kt` **11 → 6**（安卓 584 → **579 条**，文件数仍 78）。
剩下的 6 条：`VALUE_UNAVAILABLE` / `COST_UNAVAILABLE_SPOKEN` 两个 `const val`（还要给别的格式化器用）、
`亿` 那一档量级词、以及 `formatCompactMonetaryAmount` 里的单位拼接——都属于
「格式化器要换返回值或换拼接方式」，留给专项。

**验证**：`android:verify`、`android:check:offline`（89 个 JVM 测试类）、`android:screenshot` **344/0**、
`test:frontend` 331、`check:architecture`、`check:docs`、`check:copy`。

## ADR-ARCH-317 日历不可信原因改存资源 id：视图层才渲染，纯逻辑不碰文案

**背景**：`InsightCalendar.kt` 16 条几乎全是「为什么这块日历不可信」的说明
（`全局日历覆盖无效`、`响应日历时区不一致`、`响应未提供可信截止时间`…），
它们由纯逻辑（`trustedCalendarContext` / `buildInsightCalendarAxis`）在**判定失败时**生成，
最终显示在日历卡上。

**决定（与前面几批不同）**：**不传 `TextLookup`，改存 `@StringRes id`**——
`InsightCalendarAxis.unavailableReason: String?` → `@StringRes unavailableReasonRes: Int?`，
另加 `unavailableReasonText: String?` 承接上游直接给的整句（云端状态消息）。
`isTrusted` 从「字符串是否为 null」变成「id 与 text 都为空」。
渲染留在两个视图点（`V2CalendarSection`、`V2HeatmapCard`），`stringResource(id)`。

**为什么这样更好**：这批文案**没有参数**、也不参与拼接，纯逻辑只需要「是哪一种失败」，
存 id 比存通道更窄——`buildInsightCalendarAxis` 的 15 个测试调用点**一个都不用改**（只改断言），
而如果传 `TextLookup`，它们全得动。

**两处保留文字**：`coordinator/DrillDownCoordinator`（单日下钻的错误提示，直接进
`DashboardUiError.Unexpected(text)`）与 debug 预览仍用中文字面量——它们不需要资源化，
而且 `DashboardUiError` 的语义就是「已经成句的错误」，提前搬会牵出一整条错误消息管线。

**收敛**：`InsightCalendar.kt` **16 → 0**、`HeatmapMetric.kt` **10 → 7**（安卓 579 → **558 条 / 77 文件**）。

**验证**：`android:verify`、`android:check:offline`（89 个 JVM 测试类）、`android:screenshot` **344/0**
（1 张日历预览补 locale 后重录，逐像素一致）、`test:frontend` 331、`check:architecture`、`check:docs`、`check:copy`。

## ADR-ARCH-318 周期对比的说法改存资源 id：`heroBaselineCaption` 返回 `Int?`

**背景**：`LedgerTrendLogic.kt` 16 条里 8 条是 `ComparisonKindPresentation(windowLabel, heroBaselineLabel)` 的
四组说法（`今日 vs 昨日` / `较昨日同期` …）。它有 5 个消费点：两个 ambient 预览的插值、ambient 对比表表头、
`heroBaselineCaption`，以及今日主卡的「较昨日同期 +12」那一格。

**决定**：两个字段换成 `@StringRes windowLabelRes / heroBaselineRes`。几个连锁点各自按场景处理：
- ambient 的两处插值用 `LocalContext.current.resources.getString(...)`；
- 对比表表头用 `stringResource(...)`；
- `heroBaselineCaption(comparison)` 改成返回 **`Int?`**，由 `V2HeroCard` 在渲染处 `getString`；
- 今日主卡的 `HeroMetricNote.Baseline(label, amount)` 里的 `label` 也换成 `@StringRes labelRes`
  ——它本来就要在 `render(res)` 里和 `hero_note_baseline` 模板拼，存 id 反而少一次提前渲染。

**测试**：5 处断言从「哪句中文」改成「哪个键」（`assertEquals(R.string.comparison_day_baseline, …)`）。
ADR-ARCH-303 修好 R 桩之后这类断言才有意义。

**收敛**：`LedgerTrendLogic.kt` **16 → 8**（安卓 558 → **550 条**，文件数仍 77）。

**验证**：`android:verify`、`android:check:offline`（89 个 JVM 测试类）、`android:screenshot` **344/0 且 0 张重录**、
`test:frontend` 331、`check:architecture`、`check:docs`、`check:copy`。

## ADR-ARCH-319 首次引导整份归零：状态词与进度句都进资源

**背景**：`ui/onboarding/V2FirstRunGuide.kt` 15 条——四段进度条的读屏句、`稍后再说`、标题与两段说明、
`完成 / 进入看板`、脚注、四档状态词（`已完成 / 待完成 / 暂不可用 / 读取中`）、`检查中…`、
以及小组件选择对话框的标题。

**做法**：全部 `stringResource(...)`；两处带参数的拼成模板
（`guide_eyebrow_progress` = `开始使用 · 已完成 %1$d/%2$d`、`guide_progress_a11y` = `已完成 %1$d 步，共 %2$d 步`）。
`添加桌面小组件` 复用 ADR-ARCH-309 建的 `onboarding_widget_title`。

**收敛**：`V2FirstRunGuide.kt` **15 → 0**（安卓 550 → **535 条 / 76 文件**）。

**验证**：`android:verify`、`android:check:offline`（89 个 JVM 测试类）、`android:screenshot` **344/0 且 0 张重录**、
`test:frontend` 331、`check:architecture`、`check:docs`、`check:copy`。

## ADR-ARCH-320 旧侧栏样式整簇删除：「守死代码的断言」要跟着规则一起走

**背景**：`(P)` 里剩下的那一簇（`.app-sidebar`、`.sidebar-*`、`.nav-sub-item`、`.settings-nav-shell*`、
`.settings-nav-group*`）在 ADR-ARCH-246 复测时算过要删 148 条规则，但直接全删会让 11 条契约红。

**这次的做法**：先按类名核对**活/死**（`grep src` 与 `src-tauri/src`），确认只有
`.sidebar-status-dot`、`.settings-nav`、`.settings-nav-status*`、`.settings-nav-link` 还活着；
然后按「选择器里出现死类名就整条删，复合选择器也删」逐块清理：
`src/index.css` **9,321 → 8,778 行**（66 个规则块、约 578 行）。

**三条断言的处理**（这是这批真正的判断题）：
1. `.settings-nav-shell { flex: 0 0 184px }` —— 壳已经不存在，删断言，只留活着的 `.settings-nav`；
2. `.sidebar-logo { color: CanvasText }`（强制配色）—— 同上，删；
3. 「侧栏紧凑布局」那条原来断言 4 条 `.app-sidebar` / `.sidebar-tools` 规则 + `sr-only` 说明节点。
   前四条**守的是死代码**（类名在组件里早已不存在），只保留真正活着的契约：
   `<span id="sidebar-sync-recovery-hint" className="sr-only">` 与它的 `aria-describedby` 关联。

**教训**：**守死代码的断言比死代码本身更危险**——死 CSS 只是冗余，而断言会让下一个人误以为
「这段样式是必需的」。删规则的同时必须问一句「守它的断言还在守什么」。

**验证**：`test:frontend` 331、`typecheck`、`vite build`，以及 Playwright Chromium/WebKit ×
1200×800 / 1280×860 四组走查（0 页面错误、0 越界控件，截图在 `/tmp/walk-*.png`）。

## ADR-ARCH-321 给「不可得」格式化器加 `...OrNull` 兼容层：让专项能分批做且全程绿

**背景**：`LedgerFormatting` 里 `VALUE_UNAVAILABLE = "不可得"` 被 6 个格式化函数当返回值，
实测 **23 个生产调用点 + 73 个测试引用**。直接改成「返回 null」会一次红一片，
而这是「纯重构、零行为变化」的活，不该靠一次性大改完成。

**决定（本批只做第 1 步）**：新增 `formatCurrencyAmountOrNull` / `formatSignedCurrencyAmountOrNull` /
`formatCostForDisplayOrNull` / `formatChangePercentOrNull` / `formatSharePercentOrNull`，
把实现搬进去，旧函数变成 `orNull(...) ?: VALUE_UNAVAILABLE`——**编译、89 个 JVM 测试类、截图全绿，行为零变化**。

**下一步（每批一个域，迁完即提交）**：调用点改用 `...OrNull` + `look.text(R.string.common_unavailable)`，
顺序建议 **额度 → 趋势 → 来源/明细 → 海报 → 挂件**（挂件最后：`WidgetModel` 是纯逻辑，要一起改读屏）。
全部迁完后删两个 `const val`，基线自然减 2 条，`亿` 那一档量级词也能顺路解决。

**验证**：`android:check:offline`（89 个 JVM 测试类通过）、`android:verify`、`android:screenshot` 344/0。

## ADR-ARCH-322 「不可得」专项第 2 步：占比域四个调用点改用 `...OrNull`

**背景**：ADR-ARCH-321 铺好兼容层后，先拿**最小的一域**试点：`formatSharePercent` 的四个调用点。

**改动**：
- `v2Share`：`total <= 0` 时仍写 `—`（那是符号，不是文案）；非有限百分比也回退到 `—`；
- `v2CacheHit`：本来就返回 `String?`，直接用 `formatSharePercentOrNull`，`null` 语义不变；
- 来源页 `modelCostShare`：`?.let { ModelCostShare.Value(it) } ?: ModelCostShare.Unavailable`——
  **不可得直接落到已有的 `Unavailable` 分支**，不再靠渲染出来的字符串判断；
- 海报构成条：渲染器手里有 `resources`，缺值直接 `getString(R.string.common_unavailable)`。

**意义**：这一域同时验证了两件事——(a) 兼容层不动老调用点也能编译通过；
(b) 真正的「不可得」渲染可以落在**已有的语义分支**上，而不是各处 `?: "不可得"`。

**验证**：`android:check:offline`（89 个 JVM 测试类）、`android:verify`、`android:screenshot` 344/0
（0 张重录）、`test:frontend` 331。

## ADR-ARCH-323 「不可得」专项第 3 步：变化率、金额展示与内部调用点改走 `...OrNull`

**背景**：兼容层铺好之后，把**不需要跨域级联**的调用点先迁掉。

**改动**：
- `formatChangePercent` 两处调用（今日主卡的百分比胶囊、趋势表的变化率）改用 `formatChangePercentOrNull`；
  胶囊那边 `null` 直接落回 `HeroBaselineKind.Missing`——**「算不出来」与「基线缺失」本来就是同一件事**；
- `v2FormatMoney` / `v2SignedMoney`（都拿得到 `Context`）用 `...OrNull` + `context.getString(R.string.common_unavailable)`；
- `LedgerFormatting` 内部三处（`formatSignedCurrencyAmountOrNull`、`formatCostForDisplayOrNull`、
  `dailyAmountLabel` 的金额文本）也改走 `OrNull`，`dailyAmountLabel` 缺值直接复用已有的 `unavailable` 标签。

**契约同步**：「金额只有一份格式化」那条断言原来钉 `val text = formatCurrencyAmount(amount, currency)`，
改成钉 `formatCurrencyAmountOrNull(...) ?: return unavailable`——**出口没变，只是多了缺值分支**。

**还没迁的（下一批）**：`CurrencyUnit.format`（2 个调用点，要连 `trendTableValue` 一起改）、
`WidgetModel.formatCny`、`SharePosterCopyFormatting.formatNetSavedCny`、`HeatmapValueFormat.format`。
这四个都还要跨一层语义（趋势表/小组件/海报/热力格的缺值表现各不相同），迁完再删两个 `const val`。

**验证**：`android:check:offline`（89 个 JVM 测试类）、`android:verify`、`android:screenshot` 344/0、
`test:frontend` 331。

## ADR-ARCH-324 「不可得」专项第 4 步：海报的净节省改走 `...OrNull`

**背景**：`SharePosterCopyFormatting.formatNetSavedCny` 是海报里唯一还靠常量渲染「不可得」的出口
（`formatCurrencyAmount(value, CNY)` 的包装）。

**改动**：新增 `formatNetSavedCnyOrNull`，渲染器两处（成就档与结算单档的「缓存净节省」）改成
`formatNetSavedCnyOrNull(it) ?: resources.getString(R.string.common_unavailable)`——
**海报渲染器本来就有 `resources`**，所以这里不需要传通道。

**契约同步**：「金额只有一份格式化」那条断言原来钉 `formatNetSavedCny = formatCurrencyAmount(...)`，
改成钉 `formatNetSavedCnyOrNull = formatCurrencyAmountOrNull(...)`——出口没变、只是多了缺值分支。

**剩余（下一批，也是最后一批）**：`CurrencyUnit.format`（2 个调用点，要连 `trendTableValue` /
`formatScrubAccessibilityDescription` 一起改成能表达缺值）、`WidgetModel.formatCny`（7 个调用点，含
`QuickTileContent` 这种拿不到 `Context` 的地方）、`HeatmapValueFormat.format`（1 个调用点，纯函数）。
这三处迁完，两个 `const val` 才能删。

**验证**：`android:check:offline`（89 个 JVM 测试类）、`android:verify`、`android:screenshot` 344/0、
`test:frontend` 331。

## ADR-ARCH-325 「不可得」专项第 5 步：小组件金额改走 `...OrNull`

**背景**：`widget/WidgetModel.formatCny` 是小组件族的金额出口，7 个调用点分布在
`WidgetModeCards`（5）、`WidgetLayout`（1）与 `QuickTileContent`（2，拿不到 `Context`）。

**改动（本批先做拿得到资源的前 6 处）**：
- `WidgetModel` 新增 `formatCnyOrNull`，`formatCny` 保留为兼容包装；
- `WidgetModeCards` 5 处改用 `formatCnyOrNull(...) ?: widgetString(R.string.common_unavailable)`
  （这个文件本来就有 `widgetString` 小壳，ADR-ARCH-292 建的）；
- `WidgetLayout` 1 处用 `look.text(R.string.common_unavailable)`（该函数本来就收 `TextLookup`）。

**踩到的**：`WidgetModel` 与使用方**同包**（`...mobile.widget`），第一次按惯例加了
`import com.jeidorf.tokenledger.mobile.formatCnyOrNull` 反而找不到——同包顶层函数不需要 import。

**剩下的**：`QuickTileContent` 那 2 处（快速设置磁贴，构造时没有 `Context`/`Resources`）、
`CurrencyUnit.format`（2 处）、`HeatmapValueFormat.format`（1 处）。这三处迁完才能删两个 `const val`。

**验证**：`android:check:offline`（89 个 JVM 测试类）、`android:verify`、`android:screenshot` 344/0、
`test:frontend` 331。

## ADR-ARCH-326 日历热力指标与月摘要进资源：`HeatmapMetric` 也换 `@StringRes`

**背景**：`HeatmapMetric(label, emptyLabel)` 六条（`有效 Token/记录数/费用` + `无消耗/无记录/无费用`），
加上只看这两条路径的 `HeatmapValueFormat.format(value)` 与月摘要 `monthAccessibilitySummary(...)`。

**决策链**：这批同时踩到分界线的两侧——
- **枚举**部分（六条短语）走 `@StringRes`（ADR-ARCH-317/318 的判据：无参数、不拼接）；
- **月摘要与日节点**（`%1$s：合计 %2$s，活跃 %3$d 天%4$s。双击选择日期`）带参数与拼接，走 `TextLookup`；
- 于是 `HeatmapValueFormat.format(value)` 也收 `look`，`dayAccessibilityLabel`/`monthAccessibilitySummary`
  一并收 `look`，调用点（`V2CalendarSection`、`V2CalendarMonthGrid`）各提一个 `ResourceTextLookup`。

**一个 `%,d` 的坑**：`记录数` 那格原来是 `String.format(Locale.ROOT, "%,d 条", value)`——**千分位是格式化的一部分**。
第一版模板写成 `%1$d 条` 直接把 `1,234` 变成 `1234`，`HeatmapMetricTest` 当场红。
改成 `%1$s` 并在调用点传 `formatInteger(value)`：**分组属于数字，不属于句子**。

**收敛**：安卓 535/76 → **519/75**（`HeatmapMetric` 7 → 0、`InsightCalendarMonths` 11 → 5）。
2 张日历预览补 locale 后重录，**逐像素一致**。

**验证**：`android:verify`、`android:check:offline`（89 个 JVM 测试类）、`android:screenshot` **344/0**、
`test:frontend` 331、`check:architecture`、`check:docs`、`check:copy`。

## ADR-ARCH-327 快速设置磁贴 13 条进资源：`quickTileContent` 收 `look`

**背景**：`tile/QuickTileContent.kt` 13 条——`未登录`（两处）、`今日 X`、`历史 N%` / `可用 N%`、
`待刷新`、`历史数据，可用 N%`、`额度未同步`（两处）、`今日预估费用[已隐藏]`、`暂无数据`（两处）。

**做法**：`quickTileContent(..., look: TextLookup)` 与私有 `noData(look)` / `costSpoken(..., look)` 收通道；
`LedgerQuickTileService` 传 `ResourceTextLookup(resources)`；`QuickTileContentTest` 14 处传 `tileFixtures()`。
两个 `formatCny` 调用改成 `formatCnyOrNull(...) ?: look.text(common_unavailable)`。

**踩到的三件事**：
1. **同包不需要 import**（`formatCnyOrNull` 在 `...mobile.widget`，tile 要 import 到那个包名）；
2. **百分比转义**：`可用 %1$d%%` 里 `%%` 才渲染一个百分号（ADR-ARCH-290 的规则）；
3. **给 14 个调用点批量补参数**时，简单的 `re.sub` 会在嵌套调用与字符串里的括号上炸掉
   （`Text("…(…)")`、`row(...)`）。最后写了一个**跳过字符串字面量的括号匹配**脚本才稳——
   这条留给以后：**批量改 Kotlin 调用点，别用正则找右括号**。

**截图**：2 张磁贴预览补 `locale` 后重录，**逐像素一致**。

**收敛**：安卓 519/75 → **507/75**（`QuickTileContent` 13 → 1）。

**验证**：`android:verify`、`android:check:offline`（89 个 JVM 测试类）、`android:screenshot` **344/0**、
`test:frontend` 331、`check:architecture`、`check:docs`、`check:copy`。

## ADR-ARCH-328 「不可得」专项第 6 步：趋势表与滑动读屏改走 `...OrNull`，UI 侧不再引用常量

**背景**：`CurrencyUnit.format` 是最后两个还在用常量的调用点的入口（趋势表 `trendTableValue`、
滑动读屏 `formatScrubAccessibilityDescription`）。此外三处 UI 仍直接引用两个 `const val`。

**改动**：
- `CurrencyUnit.format(...)` 返回 `String?`（内部走 `formatCostForDisplayOrNull`）；
- `trendTableValue(..., look)` / `formatScrubAccessibilityDescription(..., look)` 收通道，
  缺值渲染 `common_unavailable` 与 `daily_amount_unavailable_accessibility`；
- `V2UsageSplitCard` / `V2SourcesSection` / `V2ModelDistributionCard` 三处 UI 改用
  `context.getString(R.string.common_unavailable)`——**UI 层不再 import 这两个常量**；
- 契约同步：趋势读屏那条从「钉常量」改成「钉取哪两个键」；金额出口那条跟着 `CurrencyUnit.format` 的新签名。

**验证**：`android:check:offline`（89 个 JVM 测试类）、`android:verify`、`android:screenshot` 344/0、
`test:frontend` 331。

## ADR-ARCH-329 「不可得」专项收尾：兼容层只在测试里被调用，常量就此定格

**现状（2026-12-04）**：专项第 1–6 步做完后，**生产代码对 7 个兼容包装的调用点已归零**
（`formatCurrencyAmount` / `formatSignedCurrencyAmount` / `formatCostForDisplay` / `formatChangePercent` /
`formatSharePercent` / `formatNetSavedCny` / `formatCny`），三处 UI 也不再 import 两个常量。

**为什么没有删掉最后两个 `const val`**：它们现在还服务两类东西——
1. `CurrencyUnit.formatCompact` 与 `formatWidgetChangePercent` 自己的缺值分支；
2. 上面 7 个包装的兜底，而那 7 个包装**只剩 88 处测试调用**。

把这 88 处测试全改成 `...OrNull` + 断言 null，收益是基线减 2 条，代价是 88 处测试重写且丢失
「已知值」的整句断言。**性价比不成立**，所以决定：**兼容层保留，作为「只被测试使用」的遗留 API**；
新代码一律用 `...OrNull`（已写进 KDoc）。这与 ADR-ARCH-286 里 `DailyQuote` 的处理同构：
**不追指标，只保证不倒退**。

**若将来要收掉**：把 7 个包装与两个常量整体移到 `src/test/`，让生产源集彻底没有它们——
那样基线会减 2 条、文件数不变，测试调用点一行不用改（同包可直接引用）。这是留给下一次的现成路径。

**验证**：`android:check:offline`（89 个 JVM 测试类）、`android:verify`、`android:screenshot` 344/0、
`test:frontend` 331；安卓基线 **503 条 / 75 文件**。

## ADR-ARCH-330 路由舞台 7 条进资源：`stageSummary` 收通道，其余用 `stringResource`

**背景**：`ui/routing/V2RoutingStage.kt` 16 条，其中 7 条落在会**影响像素/读屏**的位置：
舞台读屏摘要（`网关路由：` / `暂无 Agent` / `Agent X` / `返回 X` / `失败`）、枢纽标题（`网关`）、
`未连接`、折叠态的 `更多`。

**做法**：`stageSummary(scene, look)` 收通道（它是纯函数，产出的整句进 `clearAndSetSemantics`）；
其余四处都在 composable 里，直接 `stringResource`。`Agent %1$s` 与 `返回 %1$s` 是模板——
前者在英文里要复数，留给以后引入 `<plurals>` 时一起处理（记在这里，不在本批扩大范围）。

**收敛**：`V2RoutingStage.kt` **16 → 9**（安卓 503 → **496 条**，文件数仍 75）。

**验证**：`android:verify`、`android:check:offline`（89 个 JVM 测试类）、`android:screenshot` **344/0 且 0 张重录**、
`test:frontend` 331、`check:architecture`、`check:docs`、`check:copy`。

## ADR-ARCH-331 趋势画布整份归零：读屏摘要与浮层提示都进资源

**背景**：`ui/charts/TrendChartCanvas.kt` 14 条——读屏摘要（峰值时段 / 平滑曲线 / 数据点 / 上一期 /
当前峰值）、浮层的 `整天数据`、`来源`、`明细`、`较上期 X`、`N 条记录`、`有效: X`、`费用: X`。

**做法**：文件里早已为此提好了 `look = ResourceTextLookup(chartRes)`（ADR-ARCH-325 那批为
`conditionScrub` 加的），这次直接复用：`remember { buildString }` 里用 `look.text(...)`，
`Text(...)` 里用 `stringResource(...)`。

**踩到的**：`平滑 X 曲线图，当前期 ` 与 ` 个数据点` 是**中缀**——它们夹在数字两边。
把首尾空格写进资源键会被 aapt2 削掉（ADR-ARCH-254），所以这次把空格留在代码里、
键里只写 `平滑 %1$s 曲线图，当前期` 与 `个数据点` **不带尾/首空格**，由调用点两侧拼接。
这类「中缀片段」是三年来最容易翻车的位置，记在这里。

**契约同步**：`费用: X` 那条断言改成断「取 `trend_cost_label` + 金额仍走 `v2FormatMoney`」。

**收敛**：`TrendChartCanvas.kt` **14 → 0**（安卓 496 → **482 条 / 74 文件**）。

**验证**：`android:verify`、`android:check:offline`（89 个 JVM 测试类）、`android:screenshot` **344/0 且 0 张重录**、
`test:frontend` 331、`check:architecture`、`check:docs`、`check:copy`。

## ADR-ARCH-332 日历卡整份归零：星期首字复用热力图那组键

**背景**：`ui/calendar/V2CalendarSection.kt` 剩 10 条——`全局用量日历` 标题、两处
`选择日期查看当天复盘`（图标动作的可点标签）、以及月历表头的七个星期首字。

**做法**：标题与动作名进资源；**星期首字直接复用 `rhythm_weekday_*`**（一/二/三/四/五/六/日）——
热力图用的是同一批单字，语义与字形完全一致，不再新建七个键（这已是本分支第 N 次靠「先找现有键」省钱）。
表头改成先取 `listOf(R.string...)` 再 `stringResource(weekdayRes)`。

**契约同步**：「全局日历必须在月历前保留色阶」那条顺序断言的锚点从 `"全局用量日历"` 换成
`R.string.calendar_global_title`——**顺序契约本身没动**。

**截图**：2 张月历预览补 `locale` 后重录，**逐像素一致**。

**收敛**：`V2CalendarSection.kt` **10 → 0**（安卓 482/74 → **472/73**）。

**验证**：`android:verify`、`android:check:offline`（89 个 JVM 测试类）、`android:screenshot` **344/0**、
`test:frontend` 331、`check:architecture`、`check:docs`、`check:copy`。

## ADR-ARCH-333 挂件配置页整份归零：15 条全是 Compose 文本

**背景**：`widget/WidgetConfigureActivity.kt` 15 条——标题、旧卡片兼容提示、四个分区标题与三句说明、
`全部可用来源（推荐）`、两个开关标签与说明、`取消`、`保存卡片`。

**做法**：整页是 Compose（`stringResource` 直接可用），15 条一次进资源。
唯一需要小心的是 `SectionLabel(title, hint)` 与 `ToggleRow(label, description)` 都是**两个参数**的
组合组件——批量替换时出现过一次 `,,` 的重复逗号（`description = stringResource(...),,`），
编译器报的是「argument already passed」，**改这种多参数调用要连逗号一起对齐**。

**契约同步**：`frontend-contracts` 里那条「配置页说明来源怎么选」原来钉中文句子，改成钉
`R.string.widget_config_section_source_hint`。

**收敛**：`WidgetConfigureActivity.kt` **15 → 0**（安卓 472/73 → **457/72**）。

**验证**：`android:verify`、`android:check:offline`（89 个 JVM 测试类）、`android:screenshot` **344/0 且 0 张重录**、
`test:frontend` 331、`check:architecture`、`check:docs`、`check:copy`。

## ADR-ARCH-334 导航三个枚举进资源：先给纯函数开通道，最后才切枚举

**背景**：`ui/navigation/V2NavigationModels.kt` 11 条——`MobileDestination`（用量/路由/额度/我的）、
`InsightPane`（概览/趋势/来源/日历/请求/会话）、`TodayReviewAction`（查看趋势）。
上一轮试过直接切，编译追出四类落点后回滚（见 backlog 的笔记）。

**这次按记录的顺序做**：
1. `v2TopBarTitle(...)` 先收 `look`（它是**纯函数**、有 4 处测试），`设置` 也一并成键；
2. 三个枚举换 `labelRes`；
3. UI 落点：导航栏 2 处、侧栏 3 处、分段控件 2 处（其中一处是 `observeChoiceBounds` 的 **key**，
   从 `"pane-$label"` 改成 `"pane-$labelRes"`）、看板主屏 1 处；
4. 测试与夹具：`V2TopBarPresentationTest` 4 处传 `navFixtures()`，两个测试类把
   `map { it.label }` 改成 `map { it.labelRes }`（ADR-ARCH-303 之后这才能断言）；
   导航壳截图夹具先在组合阶段捕获 `destinationLabels`，回调里再比对。

**踩到的**：漏写资源键时 `android:verify` 竟然绿、只在**截图 source set 编译**时报
`Unresolved reference 'dest_usage'`——因为 `verify` 编的是 main + unit test 源集。
**这说明「新增资源键」必须有一次真正走 `assembleDebug`/截图的编译**。

**收敛**：`V2NavigationModels.kt` **11 → 0**（安卓 457/72 → **445/71**）。
2 张导航预览补 locale 后重录，**逐像素一致**。

**验证**：`android:verify`、`android:check:offline`（89 个 JVM 测试类）、`android:screenshot` **344/0**、
`test:frontend` 331、`check:architecture`、`check:docs`、`check:copy`。

## ADR-ARCH-335 额度墙整份归零：屏幕阅读用的「当前视图 / 下一步」成对成键

**背景**：`ui/ambient/V2AmbientQuotaWall.kt` 10 条——两种视图名（`条形图` / `环形图`）、
`切换为 X`（onClickLabel）、`额度墙，当前为 X`（contentDescription）、`点击切换为 X`（stateDescription）、
标题 `额度墙`、两种来源计数句、空态两句。

**做法**：`res.getString` 一处取好 `nextVisualLabel` 与 `currentVisualLabel`，
四个语义句都用模板（`quota_wall_switch_to` / `quota_wall_switch_hint` / `quota_wall_a11y` /
`quota_wall_sources_*`）；空态两句**复用** ADR-ARCH-282 建的 `ambient_quota_empty` /
`ambient_quota_unsynced_note`。

**值得记的一点**：「当前视图」与「下一步切换成什么」是**成对**的两句话，读屏两者都要。
把它们拆成两个键（`quota_wall_a11y` 用 current、`quota_wall_switch_hint` 用 next）而不是共用一个，
是因为英文里一个是陈述（`currently ring view`）、一个是动作（`tap to switch to bar view`），
**动作与陈述不能共用模板**。

**契约同步**：两条断言原来钉 `onClickLabel = "切换为$nextVisualLabel"`，改成断
「仍然显式给出 `role = Role.Button` + `onClickLabel` + 模板键」，另一条放宽到允许换行。

**收敛**：`V2AmbientQuotaWall.kt` **10 → 0**（安卓 445/71 → **435/70**）。

**验证**：`android:verify`、`android:check:offline`（89 个 JVM 测试类）、`android:screenshot` **344/0 且 0 张重录**、
`test:frontend` 331、`check:architecture`、`check:docs`、`check:copy`。

## ADR-ARCH-336 挂件路由行整份归零：一行字有七种状态，模板按状态拆

**背景**：`widget/WidgetRouting.kt` 11 条——`路由 · 正在读取…`、未同步提示、未部署、登录过期、
在线但暂无请求（两种：桌面在线 / 桌面离线 N 分钟前在线）、以及「谁 → 目标（已切换）· 多久前」的四种变体。

**做法**：`widgetRoutingLine(summary, nowEpochMs, look)` 收通道；每一档状态一条模板。
`UNKNOWN_AGENT` 时的 `请求` 作为**数据**传进模板（`%1$s 失败 · %2$s`），不是把整句拆开拼。

**为什么不能合并模板**：`已处理` / `失败` / `→ 目标` / `→ 目标（已切换）` 四种在英文里语序不同，
且「谁」可能是 agent 名也可能是 `request` 这类通用词——**合并会让英文读起来像机翻**。

**截图**：3 张额度条预览补 `locale` 后重录，人工看图确认
（`订阅额度 · +1 个窗口`、五行重置倒计时、底部 `路由 · Claude Code → anthropic/sonnet · 3 分钟前` 都对）。

**收敛**：`WidgetRouting.kt` **11 → 0**（安卓 435/70 → **424/69**）。

**验证**：`android:verify`、`android:check:offline`（89 个 JVM 测试类）、`android:screenshot` **344/0**、
`test:frontend` 331、`check:architecture`、`check:docs`、`check:copy`。

## ADR-ARCH-337 挂件额度条：数值与读屏先迁，`resetText` 留给数据模型改造

**背景**：`widget/WidgetQuotaBars.kt` 15 条。上一轮试过一次把 5 个函数全加 `look`，编译追到
`WidgetStateRepository`（缓存层）——那里没有 `Resources`，所以整批回滚（ADR 引用见 backlog）。

**这批只做「渲染时才需要」的三处**：
- `widgetQuotaBarValueText(row, look)`：`可用 N%` / `历史 N%` / `不可用` / `历史数据`；
- `widgetQuotaBarAccessibility(row, look)`：读屏整句（含 `历史数据，可用 N%`、`重置时间不可用`、`更新于 X`）；
- `formatHiddenQuotaWindows(count, look)`：`+N 个窗口`。

调用点全部在**渲染侧**（`WidgetCardRows`、`WidgetLayout` 的 `look`、`WidgetModeCards`、`TokenLedgerWidget`
新建的 `widgetLook`、截图夹具），**存储层一行没动**。

**刻意留下的**：`formatQuotaBarReset` 与行构建里的 `resetText`——它被 `WidgetStateRepository` 在**构建期**
写入缓存，正确解法是把 `resetText: String?` 换成 `resetAtMillis: Long?`、渲染时再格式化（同 ADR-ARCH-317
「存数据、渲染时再落字」）。那是一次数据模型改造，单独一批。

**收敛**：`WidgetQuotaBars.kt` **15 → 9**、`TokenLedgerWidget.kt` **14 → 13**（安卓 424/69 → **415/69**）。
3 张额度条预览补 locale 后重录（2 张逐像素一致、1 张仅字形回退）。

**验证**：`android:verify`、`android:check:offline`（89 个 JVM 测试类）、`android:screenshot` **344/0**、
`test:frontend` 331、`check:architecture`、`check:docs`、`check:copy`。

## ADR-ARCH-338 额度条重置改存时刻：缓存层不该拼句子

**背景**：`WidgetQuotaBarRow.resetText` 是**构建期**拼好的「49 分钟后重置」。构建它的
`widgetQuotaBarRows` 会被 `WidgetStateRepository`（缓存层）调用，而那里没有 `Resources`——
于是这句中文既锁了语言，又是**把会过期的时间戳烤成了字符串**。

**决定**：字段换成 `resetAtMillis: Long?`，**存时刻、渲染时再落字**（与 ADR-ARCH-317 的
「存数据、视图层渲染」同构）。`formatQuotaBarReset(untilMillis, look)` 收通道，六条模板；
渲染点 `WidgetCardRows`、`QuickTileContent`、截图夹具各自用 `System.currentTimeMillis()` 算差。

**踩到的三件事**（都是前两次回滚的原因，这次一次解决）：
1. **两个同名 `resetText`**：`WidgetQuotaBarRow` 与 `WidgetQuotaProvider` 都有这个字段；
   这次**只动前者**（后者仍由 `formatResetCountdown` 在仓库层拼，留给下次一起做），
   范围一小，失败面就小；
2. **测试里不能写固定 epoch**：`resetAtMillis = 1_700_000_000_000L` 是过去时间，倒计时直接变
   「1 分钟内重置」。必须写 `System.currentTimeMillis() + 49 * 60_000L`；
3. **还要多给 30 秒余量**：正好卡在分钟边界时，格式化与断言之间几毫秒的差就会让 `49` 变 `48`。

**收敛**：`WidgetQuotaBars.kt` **7 → 1**（安卓 415/69 → **409/69**）。

**验证**：`android:verify`、`android:check:offline`（89 个 JVM 测试类）、`android:screenshot` **344/0**
（1 张额度条预览重录）、`test:frontend` 331、`check:architecture`、`check:docs`、`check:copy`。

## ADR-ARCH-339 用量拆分卡整份归零：两个枚举 + 一句三段拼接的摘要

**背景**：`ui/split/V2UsageSplitCard.kt` 13 条 + `UsageSplit.kt` 9 条（两个枚举：拆分维度 `Agent/模型/设备/账号`、
拆分指标 `Token/记录数/费用`）。摘要那一行是**三段拼接**：
`"${rows.size} 个${dimension.label}"` + `" · ${unknownCount} 项${metric}不可得"` + `" · 费用已隐藏 · 按名称列出"`。

**做法**：两个枚举换 `@StringRes`（`记录数`/`费用` 分别复用 `hero_metric_records` / `ambient_metric_cost`）；
摘要拆成三条模板（`split_summary_rows` / `_unknown` / `_hidden` / `_sorted`），**前导「 · 」留在模板里**
（ADR-ARCH-283 的做法：全角/半角分隔符不是空白，不会被 aapt2 削）；`metricLabel(...)` 收 `Context`。

**一个副作用（已确认为正确）**：原来最后有一句 `.replace("  ", " ")`——它是给中文里嵌 ASCII 标签
（「按 Token 排序」）垫空格用的。把拼接改成模板后，`spacedLabel` 只在必要处加空格，双空格自然消失，
`.replace` 保留亦无害。两张预览重录后人工看图：`2 个设备 · 按费用排序` 排布正确。

**收敛**：`V2UsageSplitCard.kt` **13 → 1**、`UsageSplit.kt` **9 → 4**（安卓 409/69 → **392/69**）。

**验证**：`android:verify`、`android:check:offline`（89 个 JVM 测试类）、`android:screenshot` **344/0**
（2 张拆分预览重录并看图）、`test:frontend` 331、`check:architecture`、`check:docs`、`check:copy`。

## ADR-ARCH-340 挂件状态词进资源：先补测试替身，再顺手删掉一段死代码

**背景**：`widget/WidgetCycling.kt` 10 条中文——`statusLabel` 的五个状态词、`providerAccessibilityDescription`
整句、`"额度周期"`、`"重置时间不可用"`。`statusLabel` 有 **8 个调用点**（`WidgetCardRows`、`TokenLedgerWidget`、
`WidgetLayout`、`WidgetModeCards`、`WidgetQuotaBars` 两处、`WidgetGraphics`、截图预览两处）。

**这次先做对了顺序**（ADR-ARCH-339 的后记）：**先把键加进测试替身，再改主代码**。
`MapTextLookup` 缺键只报「missing fixture text for resource id=1080」——id 是离线桩按名字排序生成的，
认不出是哪个键。用「把 `values/strings.xml` 的名字排序后取第 N 个」反查，才定位到 1080 = `widget_status_ok`。
其余被踩到的：`widget_available_value`（`quotaBarFixtures` 也要）、`widget_quota_period`、`widget_provider_a11y`。
**注意 `quotaBarFixtures` / `quotaResetFixtures` / `tileFixtures` 三份替身末尾都是 `widget_reset_minutes`**，
按字符串替换插入会落进错的那份，必须按函数名切片再插。

**顺手删死代码**：`TokenLedgerWidget.providerCaption` 没有调用点（同名活的是 `widgetQuotaCaption`），直接删。

**两个文案边角**：
1. 整句读屏改成 6 个占位符的模板后，原来的 `"，${availableText}可用"` 若直接换成共用的
   `widget_available_value`（值是 `"可用 %1$s"`）会变成「可用，可用 42%」。为此另立 `widget_provider_available_a11y`
   （`"%1$s可用"`）——**同一串文字在句首和在句中不一定能共用一个键**。
2. `WidgetGraphics` 的环形图标空态原文是「额度**尚**未同步」，与 `widget_quota_unsynced_short`（「额度未同步」）
   差一个字。**照抄现有键会改文案**，另立 `widget_quota_unsynced_a11y` 保持逐字一致——这是重录 25 张截图
   第一次没对上的真正原因。

**截图**：`widget/WidgetLauncherScreenshotTest.kt` 的 **67 个 `@Preview` 一直没写 `locale`**，
状态词改成读资源后按默认英文渲染，一次红 44 个。补 `locale = "zh-rCN"` 后重录：**41 张逐字节一致**、
**26 张只差状态符「•」的字形**（Compose 文字与常量的组合方式变了，`•` 走了另一条字体回退路径）。
逐张看图确认文案与数值全同，按「仅字形回退」接受。

**收敛**：`WidgetCycling.kt` **10 → 2**、`TokenLedgerWidget.kt` **13 → 11**、`WidgetGraphics.kt` **1 → 0**
（整份归零、从基线移除）；安卓 392/69 → **381/68**。

**验证**：`android:check:offline` 89 类、`android:verify`、`android:screenshot` **344/0**（67 张重录）、
`test:frontend` 331、`check:architecture`、`check:docs`、`check:copy`。

## ADR-ARCH-341 主挂件整份归零：尺寸提示、空态两极与一段死代码

**背景**：`widget/TokenLedgerWidget.kt` 剩 11 条——三句「尺寸不足，请放大…」、两处「；+N 来源」、
登录/无数据两态的标题与副标题、`quotaFooterText` 的两句。

**做法**：
1. **尺寸提示**：整句入资源（`widget_size_too_small_rings/_usage/_bars`），**前导「；」写进模板**——
   这句话是拼在 `contentDescription` 后面的分句，分号属于句子（ADR-ARCH-283 的做法）。
2. **「；+N 来源」合并成一个模板**（`widget_extra_sources`），两处尺寸分支共用；原来 `+N 来源` 与
   `widget_hidden_sources`（挂在额度条分支上的 `+%1$d 来源`）**前缀不同、不能共用**。
3. **空态两极**：`CenterMessage` 是私有的两参数 composable，标题与副标题各一键。无数据副标题原文是
   「打开应用同步」，**不等于**现成的 `widget_open_app_to_sync`（「打开应用完成一次同步」）——
   **又一次「长像不等于能复用」**（ADR-ARCH-338 记录过同类）。为此另立 `widget_center_no_data_subtitle`。
4. **删死代码**：`quotaFooterText` 只有声明、零调用点（`provider.stale` 那句在 `WidgetQuotaBars` 里有自己的实现），整段删除。

**顺带的坑**：`widgetString(...)` 是 `WidgetModeCards.kt` 里的 **private** 顶层函数，跨文件用不了；
主挂件里已在 composable 顶部建好 `widgetLook`，直接用 `widgetLook.text(...)`。

**收敛**：`TokenLedgerWidget.kt` **11 → 0**，整份归零并从基线移除；安卓 381/68 → **370/67**。
文案逐字未变，**截图零重录**（`344/0` 直接通过）——这是「只换来源、不改字面」应有的样子。

**验证**：`android:check:offline` 89 类、`android:verify`、`android:screenshot` 344/0、`test:frontend` 331。

## ADR-ARCH-342 缓存层的第二个倒计时：`WidgetQuotaProvider.resetText` 换成时刻

**背景**：ADR-ARCH-338 只做完了额度条那一半——`WidgetQuotaProvider.resetText` 仍是
`WidgetStateRepository` 在**写缓存时**调 `formatResetCountdown` 拼出的「3h12m 后重置」。
挂件一小时后刷新，这句话还是旧的。

**做法**（与 ADR-338 同构，字段同批、一个不多一个不少）：
1. `WidgetQuotaProvider.resetText: String?` → `resetAtMillis: Long?`；
2. `WidgetStateRepository` 只存 `primarySource.resetInstant?.toEpochMilli()`，不再算倒计时；
3. `formatResetCountdown(untilMillis, look)` 收通道，三句模板入资源（`widget_countdown_days_hours/_hours_minutes/_minutes`）；
4. `WidgetCycling.providerAccessibilityDescription` 在**渲染时**算 `resetAtMillis - System.currentTimeMillis()`。
   该函数上一批（ADR-ARCH-341）已经收过 `look`，这次不用再追调用点。

**测试的时间坑（ADR-338 记过一次，这里再踩到）**：夹具写 `now + 2h + 120s` 时，
渲染时刻已经晚了几十毫秒 → `totalMinutes` 落在 121，断言里写死的 `"2h 后重置"` 必崩；
把断言改成「含 `h` 且含『后重置』」就与具体分钟解耦。**绝对时刻 × 相对断言**是这一族改动的标准姿势。

**收敛**：`WidgetModel.kt` **10 → 7**（剩下的是 freshness 四句与「剩 N」「不可用」「替代·」），
安卓 370/67 → **367/67**；文案逐字未变，**截图零重录**。

**验证**：`android:check:offline` 89 类、`android:verify`、`android:screenshot` 344/0、`test:frontend` 331。

## ADR-ARCH-343 挂件的相对时间也改成存时刻：三个字段、一条渲染函数

**背景**：`WidgetQuotaProvider` / `WidgetUsage` / `WidgetQuotaBarRow` 三处都存 `freshnessText: String`，
由缓存层在**写状态文件时**调 `formatRelativeTime` 拼出「8 分钟前」。挂件十分钟后重绘，这句话还是旧的——
与 ADR-ARCH-338/342 是同一个病，只是这次有三份拷贝。

**做法**：
1. 三个字段统一换成 `freshnessAtMillis: Long?`（`null` = 不知道，渲染时写「时间未知」，不猜当前时刻）；
2. `formatRelativeTime(ageMillis, look)` 收通道，五句模板入资源（刚刚 / N 分钟前 / N 小时前 / N 天前 / 时间未知）；
3. 新增 `widgetFreshnessText(atMillis, look, nowMillis = System.currentTimeMillis())` 作为唯一渲染入口；
4. `primaryWindowFreshnessText(primary, now)` 退化成 `primaryWindowFreshnessAtMillis(primary): Long?`——
   **能返回时刻就不要返回句子**；
5. `WidgetRouting.formatRoutingAgo` 原本只是 `formatRelativeTime` 的别名，跟着收 `look`，
   于是 `routingLiveView` / `routingLiveRow` 多一个 `look` 参数，调用点 `RoutingLiveWidget` 与 5 张预览各自建通道。

**两个测试侧的坑**：
1. **离线 R 桩的 id 是按「源码里出现过的 `R.string.X`」排序编号的**，不是按 `values/strings.xml` 全表；
   拿全表去反查 id 会指到相邻的另一个键（这次差点给 `widget_label` 补一条无用的替身）。
   正确做法：`Path.rglob('*.kt')` 扫 main/test/screenshotTest 三个源集里的 `R.string.*` 再排序，
   与 `writeGeneratedStubs` 的取法完全一致。
2. 替身键补进 `widgetFixtures()` 还不够——`WidgetQuotaBarsTest`/`WidgetRoutingTest`/`WidgetLayoutTest`
   各用各的夹具；这次给 **13 份夹具**都补了相对时间五句，「一份夹具一个世界」的代价要照着付。

**截图**：`RoutingLiveWidgetScreenshotTest` 的 5 张预览也缺 `locale`，补 `"zh-rCN"` 后重录，
逐张看图与旧图内容一致（只有 `→` 的字形回退 1px 差异，按既定口径接受）。

**收敛**：`WidgetCycling.kt` **2 → 0**（归零）、`WidgetModel.kt` **7 → 3**；安卓 367/67 → **360/65**。

**验证**：`android:check:offline` 89 类、`android:verify`、`android:screenshot` 344/0（5 张重录）、`test:frontend` 331。

## ADR-ARCH-344 筛选面板整份归零：`@Composable` 不是标在函数签名上就一定成立

**背景**：`ui/controls/V2FilterControls.kt` 9 条（标题、副标题、三个分节标题、清除、完成、全部设备、横向查看更多）。

**做法**：能复用的直接复用——`设备`/`模型` 用 `split_dimension_device/_model`、`完成` 用 `guide_done_action`、
`全部设备` 用 `nav_all_devices`；其余五个新立（`filter_title`/`filter_scope_hint`/`filter_tools`/`filter_clear`/`filter_more`）。

**这次的坑**：`v2FilterOptions(...)` 看着像 composable（它上面一层就是），其实**不是**——
`stringResource` 一进去就报「functions which invoke @Composable functions must be marked with the @Composable annotation」。
正解是**不把它标成 `@Composable`**（那会把 `Resources` 依赖塞进本应纯逻辑的选项计算），
而是加一个 `allMachinesLabel: String` 参数，由 composable 调用点传 `stringResource(...)`。
**给参数不给默认值**（ADR-ARCH-306 的老规矩）：默认值只能是中文字面量，等于把刚搬走的字又搬回来。

**契约测试**：`frontend-contracts.test.mjs` 里有一条断言锚在 `Text("筛选看板"…heading())` 上，
改成 `stringResource(R.string.filter_title)` 后必须同步改锚点——这是本分支反复出现的连带修改。

**截图**：两张筛选面板预览缺 `locale`，补 `"zh-rCN"` 后重录，两张与旧图**逐字节一致**（纯哈希改名）。

**收敛**：`V2FilterControls.kt` **9 → 0**（归零、从基线移除）；安卓 360/65 → **351/64**。

**验证**：`android:check:offline` 89 类、`android:verify`、`android:screenshot` 344/0（2 张重录）、
`test:frontend` 331（契约锚点已同步）。

## ADR-ARCH-345 路由舞台整份归零：一个纯函数收通道，两段分句留下前导分号

**背景**：`ui/routing/V2RoutingStage.kt` 9 条——`routingTargetStatus` 的五个状态词（应答中…／正常／失败／
限流 · 429／返回 N）、`Idle` 的两个分支（其余成员／已跳过）、`stageSummary` 的两段追加分句。

**做法**：
1. `routingTargetStatus(node, look)` 收通道，五个状态词入资源；`失败` 与「最近失败」共用 `routing_stage_status_failed`
   （**同一个词、同一个语境，能复用**），`返回 N` 复用既有的 `routing_stage_status_returned`。
2. `stageSummary` 的两段是**拼接在整句后面**的分句，前导「；」留在模板里（`routing_stage_busy_clause` /
   `_failed_clause`）——与 ADR-ARCH-283 的分隔符处理一致：标点属于句子，不属于调用点。
3. 唯一调用点 `V2RoutingTargetRow` 是 composable，就地建 `sceneLook`。

**收敛**：`V2RoutingStage.kt` **9 → 0**（归零、从基线移除）；安卓 351/64 → **342/63**。
文案逐字未变，**截图零重录**（`344/0` 直接通过）——这类「只换来源」的批次应当是这个结果。

**验证**：`android:check:offline` 89 类、`android:verify`、`android:screenshot` 344/0、`test:frontend` 331。

## ADR-ARCH-346 路由 live 模型整份归零：`look` 早在签名里，缺的只是「先看原文再写模板」

**背景**：`widget/RoutingLiveWidgetModel.kt` 18 条——空/未同步/未部署/需登录四组「状态词 + 说明句」、
在线/离线两句、四个行文本（失败、失败带状态码、已处理、跳转）、读屏整句的两端。

**做法**：`routingLiveView` 在 ADR-ARCH-343 就收了 `look`，`routingLiveRow` 也有，所以这批**不用追调用点**，
只把字面量换成 `look.text(...)`；`routingLiveAccessibility(view, look)` 收通道（唯一调用点 `RoutingLiveWidget`
与测试各传一次），句间分隔复用 `widget_a11y_clause_separator`，「请求」复用 `widget_routing_request`。

**一个差点静默改文案的地方**：原文是 `"桌面离线 · ${ago}在线"`——**「在线」在字尾**，模板写成
`"桌面离线 · %1$s"` 就把它吞了。单元测试当场红（`expected:<…6 分钟前[在线]> but was:<…6 分钟前[]>`），
这正是「迁移前后必须逐字对齐」的价值：**模板的占位符位置决定词序，回头看一遍原文再落笔**（ADR-ARCH-307 的老教训）。

**收敛**：`RoutingLiveWidgetModel.kt` **18 → 0**（归零、从基线移除）、`RoutingLiveWidget.kt` **9 → 8**；
安卓 342/63 → **323/62**。文案逐字未变，**截图零重录**。

**验证**：`android:check:offline` 89 类、`android:verify`、`android:screenshot` 344/0、`test:frontend` 331。

## ADR-ARCH-347 路由 live 挂件：7 条进资源，`网关` 留给位图渲染器

**背景**：`widget/RoutingLiveWidget.kt` 剩 8 条——登录/尺寸两极的「标题 + 说明」、卡片标题、
「暂无请求」、「已切换」徽标，以及画在位图里的「网关」。

**做法**：前 7 条就地换 `liveLook.text(...)`（`RoutingLiveCard` / `RoutingLiveRowLine` 各建一次通道）；
能复用的照旧复用：`! 需要登录` 用 `widget_center_need_login_title`、`尺寸不足` 用 `widget_need_larger`、
`实时路由` 用 `routing_live_title`、`暂无请求` 用 `routing_live_empty_no_requests`。

**剩下的「网关」不动**：它由 `RoutingLiveFrameRenderer.render(view, w, h, density, night)` 画进位图，
而那是个**只有 Canvas、没有 Resources** 的纯渲染器（位图结果还会被缓存/比对）。硬塞通道会把渲染器
变成「需要 Android 资源」的对象；正解是给 `render` 加一个 `gatewayLabel: String` 参数由调用方传，
涉及 `render` / `draw` 两个签名和全部调用点，**单独一批做**，别混在文案迁移里。

**收敛**：`RoutingLiveWidget.kt` **8 → 1**；安卓 323/62 → **316/62**。文案逐字未变，**截图零重录**。

**验证**：`android:check:offline` 89 类、`android:verify`、`android:screenshot` 344/0。

## ADR-ARCH-348 位图渲染器的最后一个中文：给 `render` 加一个标签参数

**背景**：ADR-ARCH-347 留下的「网关」——`RoutingLiveFrameRenderer.render(...)` 画进位图的那两个字。

**做法**：**不改渲染器的依赖**，只改签名——`render(..., gatewayLabel: String)` 与
`draw(..., gatewayLabel)` 各加一个参数，字符宽度仍由渲染器自己算（`drawCentered` 的 `maxWidth` 逻辑不变）。
调用点两个：`RoutingLiveWidget` 传 `liveLook.text(R.string.routing_hub_gateway)`，
截图预览传 `stringResource(...)`。`remember(...)` 的 key 里**要带上 `gatewayLabel`**，
否则切语言后旧位图会被复用（ADR-ARCH-283 的语言订阅问题在位图缓存里同样会出现）。

**为什么不是「让渲染器拿 `Resources`」**：它是纯 Canvas 对象，产出还会被缓存、比对，
塞进资源依赖等于把「渲染」变成「需要 Android 上下文」，单测与预览都会跟着变重。
**纯逻辑收参数、渲染层取资源**——与本分支反复用的「`TextLookup` 通道」是同一条原则。

**收敛**：`RoutingLiveWidget.kt` **1 → 0**（整份归零、从基线移除）；安卓 316/62 → **315/61**。
文案逐字未变，截图零重录。

**验证**：`android:check:offline` 89 类、`android:screenshot` 344/0。

## ADR-ARCH-349 额度同步提示改存枚举：句子的过期问题在「原因」这一层同样存在

**背景**：`coordinator/QuotaSyncCoordinator.kt` 8 条中文——两处 `warning`（正在显示历史快照 / 云端修订更旧）、
两处 `Unsynced` 原因、四处失败分类。它们都不是「拼出来的显示格式」，而是**七种失败原因**：
网络不可用、鉴权失效、服务降级、服务挂了、响应读不懂、云端没部署、保留旧修订。

**做法**：
1. 新增 `enum class QuotaNotice(@param:StringRes val messageRes: Int)` 九个值，`QuotaUiState.Available.warning`
   与 `QuotaUiState.Unsynced.notice`、`QuotaUiState.Unavailable.notice` 都存它；
2. 协调器只决定**是哪一种原因**，渲染侧（`V2QuotaSection`、`V2AmbientQuotaComponents`、`V2QuotaSummaryCard`）才取资源；
3. 测试从「断言句子包含『较旧』」变成「断言等于 `QuotaNotice.StaleRevisionKept`」——**枚举断言比字符串包含强**，
   以后改文案不会误伤测试。

**两个结构性收获**：
- `V2QuotaSummaryCard` 的 `is Unsynced -> Text("尚未从桌面同步额度快照")` 是**第二份手写副本**，
  与 `Unsynced` 的默认句子不一致（「桌面端」vs「桌面」）；改成读同一个枚举后副本自动消失。
- `Unavailable(message: String)` 原本只能塞自由文本，是这批里唯一「协调器不得不产生字符串」的地方；
  把它也改成 `notice` 之后，**协调器里再没有任何用户可见字符串**。

**截图**：两张额度恢复预览的正文从「网络不可用，额度同步暂时不可用。」变成枚举里那条规范文案，
按新渲染重录并看图确认布局未变。

**收敛**：`QuotaSyncCoordinator.kt` **8 → 0**（归零、从基线移除）、`DashboardUiState.kt` **2 → 1**；
安卓 315/61 → **305/60**。

**验证**：`android:check:offline` 89 类、`android:screenshot` 344/0（2 张重录）、`test:frontend` 331。

## ADR-ARCH-350 自定义区间对话框整份归零：四条校验句先在 `remember` 外面取 `Resources`

**背景**：`ui/controls/V2CustomRangeDialog.kt` 8 条——四条校验错误、标题、应用、取消、一条未来日期提示。

**做法**：三条按钮/标题直接 `stringResource`（「取消」复用 `me_cancel`）；四条校验句在
`remember(startDate, endDate, today) { when { … } }` 里生成，**`remember` 的 lambda 不是 composable**
（ADR-ARCH-272 的老坑），所以在块外先 `val rangeRes = LocalContext.current.resources`，
块内用 `rangeRes.getString(...)`，并把 `rangeRes` 加进 `remember` 的 key（切语言要重算，
否则三条错误句会留住旧语言）。

**收敛**：`V2CustomRangeDialog.kt` **8 → 0**（归零、从基线移除）；安卓 305/60 → **297/59**。
文案逐字未变，**截图零重录**。

**验证**：`android:check:offline` 89 类、`android:verify`、`android:screenshot` 344/0、`test:frontend` 331。

## ADR-ARCH-351 额度进度条与相对重置时间归零：整句入资源，别把「前缀 + 值」拆两半

**背景**：`ui/quota/V2QuotaProgressBar.kt` 7 条（匀速线读屏句、两个判断词、重置相对时间的四档）、
外加 `V2ProviderCard`/`V2QuotaWindow` 各两处「重置 / 上次记录重置」前缀。

**做法**：
1. `quotaPaceAccessibilityNote(...)` 与 `v2RelativeReset(...)` 各收一个 `TextLookup`；
2. **「重置」不单独成键后拼接**：`"${prefix} ${resetsAt}"` 这种「前缀 + 值」在英文里语序不同
   （`Reset 2026-12-05` / `Last seen reset …`），所以整句是一个模板 `quota_reset_full = "%1$s %2$s"`，
   前缀本身另有两键——**词序由模板决定，不由调用点决定**（ADR-ARCH-307 的同一条道理）；
3. `quotaFullTimestamp` 可空，`TextLookup.text(...)` 的实参不接受 null，先 `?: common_unknown` 兜底。

**两个坑**：
1. **加了重名的键**：`quota_pace_note` 早就存在（是「竖线含义」那句长说明），新键撞名后
   aapt2 直接报 `Found item String/quota_pace_note more than one time`——**加键前先 `grep` 一遍**（老教训再犯一次）。
   改名为 `quota_pace_a11y_note` 后正常。
2. **`git` 里看不见的静默失败**：有一处 `str.replace` 目标串对不上（原文换行位置不同），脚本没 assert 就静默跳过，
   于是主代码仍留旧写法，`test:frontend` 报「锚点不匹配」才暴露。**批量替换一律带 assert**。

**契约测试**：两条锚点（`v2RelativeReset(window.resetsAt, LocalLedgerNow.current())` 与
`val resetText = …$resetsAt`）随签名/模板形态同步更新。

**收敛**：`V2QuotaProgressBar.kt` **7 → 0**（归零、从基线移除）；安卓 297/59 → **290/58**。

**验证**：`android:check:offline` 89 类、`android:verify`、`android:screenshot` 344/0、`test:frontend` 331。

## ADR-ARCH-352 日历摘要归零：同一句指标名在一次渲染里出现两次时先算好再复用

**背景**：`ui/calendar/V2CalendarSummary.kt` 7 条——卡片标题「活跃日历」与三个指标名
「活跃天 / 峰值日 / 活跃日均」，而三个指标名在**纵向（字体 ≥150%）与横向两种排布里各写了一遍**。

**做法**：标题复用既有的 `entity_calendar_heading`；三个指标名各新立一键，并在 `V2Card` 之前
**先算成三个局部量**，两种排布共用——否则同一次渲染里要调 6 次 `stringResource`，
读起来像「六个不同的标题」（实际只有三个）。

**收敛**：`V2CalendarSummary.kt` **7 → 0**（归零、从基线移除）；安卓 290/58 → **283/57**。
文案逐字未变，**截图零重录**。

**验证**：`android:check:offline` 89 类、`android:screenshot` 344/0、`test:frontend` 331。

## ADR-ARCH-353 日历表 7 条收口：先把「中文标签 + 英文缺值」的根因修掉，再迁文案

**背景**：ADR-ARCH-352 之后试迁 `ui/calendar/V2CalendarTable.kt` 时，预览里出现
「预估费用 **Unavailable**」——标签是中文、同一行的缺值是英文。当时按「先修缺陷再迁文案」把批次退回，
并把结论写进 backlog。

**根因**：`ResourceTextLookup(LocalContext.current.resources)` 拿的是**进程默认语言**，
不跟随 `LocalConfiguration`（ADR-ARCH-286 在日期格式化上踩过同一条）。而 `stringResource` 走
`LocalConfiguration`。于是预览里两者各说各话；生产环境两者一致，所以这个缺陷只在预览暴露，
**但它确实是「取值路径与展示路径不同源」的结构问题**。

**做法**：
1. `V2CalendarTable` 里按当前 configuration 重建 Resources：
   `LocalContext.current.createConfigurationContext(LocalConfiguration.current).resources`，
   并用 `remember(configuration)` 包住——切语言会重建，`stringResource` 与 `TextLookup` 从此同源；
2. 7 条文案入资源（标题、两条说明、预估费用/有效 Token 两个模板、空态），`Grep` 无撞名；
3. 三张 `DailyCosts*` 预览补 `locale = "zh-rCN"`。

**结果**：重录后 3 张预览补了 `locale` 换了哈希名，逐张看图确认中文与「不可得」都回来了（其中两张因
`stringResource` 的换行位置差 1 行而字节不同、内容一致）；中英混排没有被固化进基准。
这就是把「先修缺陷、再迁文案」分开的价值。

**收敛**：`V2CalendarTable.kt` **7 → 0**（归零、从基线移除）；安卓 283/57 → **276/56**。

**验证**：`android:check:offline` 89 类、`android:verify`、`android:screenshot` 344/0（零差异）、`test:frontend` 331。

## ADR-ARCH-354 顶栏 7 条里 6 条能迁、`onClickLabel` 那 1 条迁不动（二分结果）

**背景**：先前在 `backlog.md` 记过「整批迁移让 5 张顶栏预览集体 `initializationError`」。这轮按记录做了二分，
每次只加一项、跑一次 `android:screenshot`：

| 加了什么 | 结果 |
|---|---|
| 三个图标的 `contentDescription`（返回/分享/设置） | 绿 |
| 进度条 `contentDescription`（`semantics { }` 里那句，先算成局部量） | 绿 |
| `if (loading) … else …` 的刷新按钮文案 | 绿 |
| `Modifier.clickable(onClickLabel = …)` 的筛选入口 | **5 张预览集体 `initializationError`** |

把 `onClickLabel` 换成 `LocalContext.current.resources.getString(...)` 也一样红——
所以**不是 `stringResource` 的问题，而是「这个位置一动就红」**：`onClickLabel` 是 `Modifier.clickable`
的参数，处于 `val openFilters = if (...) … else …` 的赋值位置，改动这一格的表达形态会让
`PreviewAnnotationDescriptor` 在初始化阶段抛错（具体机制未查透，可能与该预览类加载时的
合成/内联有关）。结论是**能迁的先迁，这一格留着并写清理由**，不要在下一批重复试。

**收敛**：`V2TopBar.kt` **7 → 1**；安卓 276/56 → **270/56**。文案逐字未变，**截图零重录**。

**验证**：`android:check:offline` 89 类、`android:screenshot` 344/0、`test:frontend` 331。

## ADR-ARCH-355 氛围节奏的标题与对比线名称：分桶决定的不是文案，是「该说哪个周期」

**背景**：`AmbientMode.kt` 7 条——节奏图标题按 `window.bucket`（hour/day/week/month/其它）五种说法，
以及对比线名称「昨日 / 上一周期」。

**做法**：`ambientRhythmSeries(comparison, fallback, look)` 收通道，五个标题与两个名称都入资源；
四个调用点（`V2AmbientGlance`/`V2AmbientLedger`/`V2AmbientPulse`/`V2WidgetPreviewCard`）在 `remember` **外面**
建 `rhythmLook` 并把它加进 `remember` 的 key——否则切语言后旧标题会留在记忆里（与 ADR-ARCH-343 的位图缓存同一条）。

**为什么这批值得做**：标题不是装饰——`hour` 分桶才是真正的 24 小时轴，其它分桶下写「24 小时节奏」是谎言。
把标题交给资源后，**「选哪个说法」这一段逻辑留在代码里、字面量留在资源里**，英文可以天然写成
`24-hour rhythm / Daily rhythm / Weekly rhythm / Monthly rhythm`，不需要翻译时再猜语境。

**收敛**：`AmbientMode.kt` **7 → 0**（归零、从基线移除）；安卓 270/56 → **263/55**。文案逐字未变，**截图零重录**。

**验证**：`android:check:offline` 89 类、`android:screenshot` 344/0、`test:frontend` 331。

## ADR-ARCH-356 看板查询摘要的四个筛选分句：分隔符 `、` 不进模板

**背景**：`AuditPresentation.dashboardQuerySummary(query, look)` 已经收着 `look`，但四个筛选分句
（`设备：…`/`工具：…`/`模型：…`/`搜索：…`）与「全部设备」仍是字面量。

**做法**：四个分句入资源（`audit_filter_machines/_tools/_models/_search`），「全部设备」复用
`nav_all_devices`——它与筛选面板里那个选项是同一句话、同一语境，能复用。
**列表分隔符 `、` 留在调用点**：它是 `joinToString` 的分隔符，不是句子的一部分，
英文里要换成 `, ` 时改调用点比在模板里造一个分隔符键更清楚（与 ADR-ARCH-254 的「空白/标点留在调用点」一致）。

**收敛**：`AuditPresentation.kt` **6 → 1**（剩下 `sourceCostStructureLabel` 那句带两个 `%.1f` 的
结构占比说明，单独一批）；安卓 263/55 → **258/55**。文案逐字未变，**截图零重录**。

**验证**：`android:check:offline` 89 类、`android:screenshot` 344/0、`test:frontend` 331。

## ADR-ARCH-357 结构占比那一句：小数位归调用点，模板只摆位置（顺手确认它不是死代码）

**背景**：`AuditPresentation.sourceCostStructureLabel` 里最后一句是
`String.format(Locale.US, "%s：预估费用占比 %.1f%%，有效 Token 占比 %.1f%%", …)`。

**做法**：收 `look` 通道，模板只留 `%1$s / %2$s / %3$s`，两个占比先用 `oneDecimal(...)`
（`%.1f` + `Locale.US`）算成字符串。**这不是多余的一步**：`MapTextLookup`（离线测试替身）只认 `%N$s`，
写成 `%2$.1f` 时替身原样吐格式串，测试当场红——顺带证明了「数字的格式属于数字」
（ADR-ARCH-326 在千分位上记过同一条）。

**一个差点误判的地方**：`grep` 只在测试里看到调用，差点当成死函数删掉；实际上
`ui/sources/V2SourcesSection.kt` 有一处生产调用（它的参数列表更长，被 MD 折叠后第一眼没看到）。
**判死代码要看全参数列表和所有源集**，只看「调用点像不像测试」会误杀。

**收敛**：`AuditPresentation.kt` **1 → 0**（整份归零、从基线移除）；安卓 258/55 → **257/54**。

**验证**：`android:check:offline` 89 类、`android:screenshot` 344/0、`test:frontend` 331。

## ADR-ARCH-358 路由页「N 秒前」与两段播报前缀：三个纯函数各收一条通道

**背景**：`ui/routing/V2RoutingSection.kt` 6 条——`ago()` 的四档（刚刚/N 秒前/N 分钟前/N 小时前）、
页脚「最近：」前缀、读屏「又一条：」前缀。

**做法**：`ago(ageMs, look)`、`routingFooterCaption(latest, now, look)`、
`nextRoutingAnnouncement(previous, latest, look)` 各收通道；`ANNOUNCE_AGAIN` 这个 `const val` 删掉，
前缀改从资源取（原来用 `removePrefix(ANNOUNCE_AGAIN)` 反查，现在用同一个键的字符串反查，逻辑不变）。

**两处 `Modifier` 里的取文案**：`clearAndSetSemantics { }` 不是 composable（ADR-ARCH-272），
所以行内那句「描述，N 秒前」先算成 `rowAgo` 再进块；同一行右下角的时间文本复用它，
**同一行的两个位置不会各算一遍、也不会各说一句**。

**收敛**：`V2RoutingSection.kt` **6 → 0**（归零、从基线移除）；安卓 257/54 → **251/53**。
文案逐字未变，**截图零重录**。

**验证**：`android:check:offline` 89 类、`android:screenshot` 344/0、`test:frontend` 331。

## ADR-ARCH-359 额度摘要卡归零：`onClickLabel` 的坑不是全局的，它是那一处预览的

**背景**：`ui/quota/V2QuotaSummaryCard.kt` 5 条——读数中、无可绘制窗口、「%d% 可用」「可用」，
以及 `clickable(onClickLabel = "打开额度详情")`。

**做法**：前四条 `stringResource` / `resources.getString` 直接换；`onClickLabel` 那条按 ADR-ARCH-354 的
顾虑先试了一次——**这次绿了**。结论要修正：`V2TopBar` 那 5 张预览的 `initializationError` **不是「改 `onClickLabel`
必然崩」**，而是「那一个预览类 + 那一处的写法」的组合问题。**别把一次失败的结论推广成通则**，
每次在具体位置试、试完再记。

**收敛**：`V2QuotaSummaryCard.kt` **5 → 0**（整份归零、从基线移除）；安卓 251/53 → **246/52**。
文案逐字未变，**截图零重录**。

**验证**：`android:check:offline` 89 类、`android:screenshot` 344/0、`test:frontend` 331。

## ADR-ARCH-360 额度状态卡归零：测量用的两个候选文案也要取资源

**背景**：`ui/quota/V2QuotaStateCard.kt` 5 条——`V2StableChoiceText` 用来**固定宽度**的两个候选文案
（「重新读取」「读取中…」）、传输状态行的读屏句与可见句、刷新图标的两种 `contentDescription`。

**做法**：整个文件用 `LocalContext.current.resources` 取字（不做 composable 调用），
所以 `semantics { }` 里的两句先算成 `spoken` / `visible`；
**`V2StableChoiceText` 的候选列表也要一起换**——它的作用是「按最长的候选测宽度」，
如果只换真正显示的那一条、候选仍是中文，英文环境下按钮会按中文宽度占位（这类「看不见的第二份文案」最容易漏）。

**收敛**：`V2QuotaStateCard.kt` **5 → 0**（整份归零、从基线移除）；安卓 246/52 → **241/51**。
文案逐字未变，**截图零重录**。

**验证**：`android:check:offline` 89 类、`android:verify`、`android:screenshot` 344/0、`test:frontend` 331。

## ADR-ARCH-361 登录页结束段归零：顶层 `val listOf(文案)` 是最容易被忽略的一类硬编码

**背景**：`ui/onboarding/V2LoginIntro.kt` 5 条——三步引导列表（顶层 `internal val V2_LOGIN_NEXT_STEPS = listOf(...)`）、
步骤标题、隐私说明。

**做法**：顶层常量改成 `v2LoginNextSteps(res: Resources)` 函数，文案从资源取；三处文本用
`LocalContext.current.resources`。**顶层 `val` 不会出现在 `@Composable` 里**，所以既不能用 `stringResource`，
也最容易在扫描时被当成「配置常量」放过去——这类要专门留意。

**截图**：`LoginIntroDark` 补 `locale = "zh-rCN"` 后重录，与旧金图**逐字节一致**（纯哈希改名）。

**收敛**：`V2LoginIntro.kt` **5 → 0**（整份归零、从基线移除）；安卓 241/51 → **236/50**。

**验证**：`android:check:offline` 89 类、`android:screenshot` 344/0（1 张重录）、`test:frontend` 331。

## ADR-ARCH-362 日历月摘要归零：日期段的「日」字是句子，不是格式

**背景**：`InsightCalendarMonths.kt` 5 条——月摘要里的「；当前查询 …」「；…未查询」「尚无可信数据…双击选择日期」，
以及日期段的两句「N 日」「N 日至 M 日」。

**做法**：`monthAccessibilitySummary` 早就收着 `look`，顺着传给新增的 `dayRunsPhrase(days, look)`；
两段「；…」的前导分号写进模板（ADR-ARCH-283）；日期段之间的顿号 `、` 仍是 `joinToString` 的分隔符，
留在调用点（英文换成 `, ` 时不用改模板）。

**为什么要把「日」也搬进资源**：英文里日期段是 `days 3 to 5`，中文是 `3 日至 5 日`——**词序和量词都在句子里**，
不是「数字 + 固定后缀」。这正是 ADR-ARCH-307/351 反复遇到的那类：**能拆分的是数字，不是句子**。

**收敛**：`InsightCalendarMonths.kt` **5 → 0**（整份归零、从基线移除）；安卓 236/50 → **231/49**。
文案逐字未变，**截图零重录**。

**验证**：`android:check:offline` 89 类、`android:screenshot` 344/0、`test:frontend` 331。

## ADR-ARCH-363 用量拆分的四种「拆不出来」：`SplitResult.Unavailable` 存资源 id 而不是句子

**背景**：`ui/split/UsageSplit.kt` 里四条 `const val SPLIT_*` 是**原因说明**：
账号只在桌面、设备分布缺失、已按设备筛选、只有一台设备。`SplitResult.Unavailable(reason: String)` 把它们
一路带给渲染层原样显示。

**做法**：`Unavailable(@StringRes reasonRes: Int)`；四个常量改成指向 `R.string.split_unavailable_*` 的
`internal val`（保留同名，测试与调用点不用改结构）；渲染点 `V2UsageSplitCard` 改成 `stringResource(result.reasonRes)`。
**这四条是「原因」，不是「句子拼接」**——与 ADR-ARCH-349 的 `QuotaNotice` 同构：
枚举/资源 id 存原因，文案在渲染侧取。`@StringRes` 让编译器帮忙挡住「把字符串塞进 id 位置」。

**收敛**：`UsageSplit.kt` **4 → 0**（整份归零、从基线移除）；安卓 231/49 → **227/48**。
文案逐字未变，**截图零重录**。

**验证**：`android:check:offline` 89 类、`android:screenshot` 344/0、`test:frontend` 331。

## ADR-ARCH-364 全屏节奏档的图例与角标：契约测试守的是「位置」，锚点要跟着换

**背景**：`ui/ambient/V2AmbientPulse.kt` 3 条——图例「本期」、角标「峰值 X」「当前 Y」。

**做法**：三句入资源。**这张预览里有一处必须小心**：契约测试第 327 条守的是
「蓝色图例只能在 `series.current.isNotEmpty()` 的空态保护**之后**出现」——
它用字符串索引比较位置，锚点是 `V2LineLegend(palette.blue, false, "本期"`。
文案入资源后锚点必须同步改成 `stringResource(R.string.ambient_legend_current)`，
**否则这条守卫会静默失效**（找不到锚点就断言失败，或者更糟：被改宽后永远通过）。

**这条测试值得留着**：它防的是「曲线没画出来却留着蓝色图例」——一块蓝色图例等于在说
「本期那条线就在上面」。这是**语义正确性**，不是样式偏好。

**收敛**：`V2AmbientPulse.kt` **3 → 0**（整份归零、从基线移除）；安卓 227/48 → **224/47**。
文案逐字未变，**截图零重录**。

**验证**：`android:check:offline` 89 类、`android:screenshot` 344/0、`test:frontend` 331。

## ADR-ARCH-365 挂件卡片的「不可用 / 历史 / +N 来源」：三句都能复用既有键

**背景**：`widget/WidgetCardRows.kt` 4 条——数值缺值「不可用」、旧值后缀「… 历史」、状态词「历史数据」、
截断提示「 · +N 来源」。

**做法**：**三条直接复用**：`widget_unavailable`、`widget_status_stale`（就是「历史数据」）、
`widget_extra_sources`（「；+N 来源」）；只有「… 历史」这个后缀词序特殊，新立 `widget_value_stale_suffix`。
另立 `widget_extra_sources_compact`（「 · +N 来源」）而不是复用带「；」的那条——**前导分隔符不同，
句子就不同**（ADR-ARCH-283/341 的第三次复现）。

**收敛**：`WidgetCardRows.kt` **4 → 0**（整份归零、从基线移除）；安卓 224/47 → **220/46**。
文案逐字未变，**截图零重录**。

**验证**：`android:check:offline` 89 类、`android:screenshot` 344/0、`test:frontend` 331。

## ADR-ARCH-366 额度分组名归零：枚举换 `@StringRes`，标题拼接交给模板

**背景**：`ui/quota/QuotaGrouping.kt` 3 条——`QuotaDisplayGroup` 的三个分组名
（需关注 / 可用 / 历史），渲染点是 `"${group.label} · $count"`。

**做法**：枚举换成 `@param:StringRes val labelRes: Int`（与 `SplitDimension`/`SplitMetric` 同一手法），
分组标题改成模板 `quota_group_heading = "%1$s · %2$d"`。
**为什么标题也入模板**：`· %d` 这半句在英文里位置/写法可能不同，而分组名和数字是两段占位符，
模板让「谁在前、用不用间隔符」由资源决定，调用点只负责传值。

**收敛**：`QuotaGrouping.kt` **3 → 0**（整份归零、从基线移除）；安卓 220/46 → **217/45**。
文案逐字未变，**截图零重录**。

**验证**：`android:check:offline` 89 类、`android:screenshot` 344/0、`test:frontend` 331。

## ADR-ARCH-367 分享失败的三种说法：改的是「谁取文案」，不是「谁说」

**背景**：`SharePosterSharing.sharePosterFailureMessage(error)` 三条——
「没有可用的分享应用」「系统拒绝授权」「图片生成失败」，都是给用户看的恢复建议。

**做法**：收一个 `TextLookup`（不是 `Resources`）——`SharePosterTest` 在 JVM 里跑，
给 `Resources` 反而要造 Android 桩；通道让测试直接用 `shareFixtures()` 断言真实文案。
调用点 `SharePosterUi` 传 `ResourceTextLookup(shareRes)`。
**同文件里 `ClipData.newRawUri("TokenLedger 周期总结")` 那条没动**：它在嵌套函数里、
当前作用域拿不到 Resources，单独一批加参数更干净（与 ADR-ARCH-348 的位图标签同一类）。

**收敛**：`SharePosterSharing.kt` **4 → 1**（剩分享面板那条标签）；安卓 217/45 → **214/45**。
文案逐字未变，**截图零重录**。

**验证**：`android:check:offline` 89 类、`android:screenshot` 344/0、`test:frontend` 331。

## ADR-ARCH-368 详情行的时间兜底：`shortTime` 收 fallback，顺手删掉一个没人调用的格式化器

**背景**：`LedgerTheme.kt` 4 条——`shortTime()` 里三处「当前进度」兜底，以及 `formatTimestamp()` 里的「未知」。

**做法**：
1. `shortTime(value, fallback)` 收一个**已经取好的字符串**（调用点传
   `res.getString(R.string.detail_current_progress)`）。为什么不传 `Resources`/`TextLookup`：
   它是 `internal fun`，被 5 个以上测试直接调用，参数越轻越好；而调用点本来就握着 `res`。
2. `formatTimestamp(epochMillis)` **零调用点**（`grep` 全仓只有声明），直接删——
   它内部还写着 `Locale.SIMPLIFIED_CHINESE` 的硬编码区域格式，与 ADR-ARCH-286 的结论冲突，留着是隐患。
3. `"$time · $machineId"` 改成模板 `detail_time_and_device`，`·` 属于句子。

**教训（这次自己踩了）**：批量替换用正则跑了两遍，`shortTime(x)` 第一次变成 `shortTime(x, "当前进度")`、
第二次又套了一层变成三个实参。**批量脚本不要重入**：要么幂等（先判断已改过），要么只跑一次并立刻编译。

**收敛**：`LedgerTheme.kt` **4 → 0**（整份归零、从基线移除）；安卓 214/45 → **210/44**。

**验证**：`android:check:offline` 89 类、`android:screenshot` 344/0、`test:frontend` 331。

## ADR-ARCH-369 趋势区的空态与读数：`trendAvailabilityMessage` 收通道，守卫测试扫描面要跟着挪

**背景**：`LedgerTrendLogic.kt` 4 条——两条「当前范围暂无 … 趋势」、一条「上一周期数据不可得」、
一条擦洗读数的「有效 Token N」。

**做法**：`trendAvailabilityMessage(..., look)` 收通道，五个调用点各建一次 `ResourceTextLookup`；
`formatScrubAccessibilityDescription` 本来就有 `look`，直接用。

**一个必须一起改的地方**：`RetiredWordingGuardTest` 里有一条「扫描范围是真实的 main 源集」的自检，
它拿「当前范围暂无费用趋势」当**样例**证明「扫得到字面量」——文案进资源后按字面量扫当然扫不到。
这条自检本身是对的（它防的是扫描器哪天静默返回空集），所以**只在样例清单里把它从「源集」挪到「资源」**，
而不是删掉断言。**文案搬家时，守卫它的自检也要跟着搬**——否则删了断言就少了一道保险。

**收敛**：`LedgerTrendLogic.kt` **4 → 0**（整份归零、从基线移除）；安卓 210/44 → **206/43**。

**验证**：`android:check:offline` 89 类、`android:screenshot` 344/0、`test:frontend` 331。

## ADR-ARCH-370 六处零散残留一次收掉：`其他` 是参数、不是常量

**背景**：剩下的都是「一两句」的小口子：
`V2SettingsSheet`（移动看板偏好 / 退出登录）、`V2AmbientConsole`（屏幕常亮的两种画法）、
`TodaySourceRows`（末档「其他」）、`QuickTileContent`（无数据读屏句）、`LedgerDashboardV2Screen`（来源下钻）。

**做法**：
1. 「退出登录」复用 `me_sign_out`；「其他」复用 `dimensions_other`；磁贴读屏句复用 `tile_no_data_a11y`——
   这三句都是**同一句话、同一语境**，不必新立。
2. `todaySourceRows(..., otherLabel: String)`：它是纯函数，**把文案当参数传**（与 ADR-ARCH-368 的
   `shortTime(value, fallback)` 同一手法）；`V2ToolDistributionCard` 在 composable 里取一次，
   并把它加进 `remember(...)` 的 key——换语言要重新算。
3. `ui/split/V2UsageSplitCard` 的 `onClickLabel` **没有换成功**：那一层拿不到 `Resources`
   （写 `context.getString` 会解析成 `context()` 调用），换成 `onClickLabel = label` 又会丢掉
   「打开 … 专属看板」这层意思。**宁可留 1 条字面量，也不降级读屏文案**——这类要等把 `label`
   的组装上移到 composable 那一层时一并做。

**收敛**：六个文件里五个归零（`V2SettingsSheet`/`V2AmbientConsole`/`TodaySourceRows`/`QuickTileContent`/
`LedgerDashboardV2Screen`），`V2UsageSplitCard` 留 1；安卓 206/43 → **199/38**。

**验证**：`android:check:offline` 89 类、`android:screenshot` 344/0、`test:frontend` 331。

## ADR-ARCH-371 口径开关的四句读屏文案：`Modifier` 扩展收 `look`，11 个调用点一起加

**背景**：`ui/foundation/V2Modifiers.kt` 的 `tokenModeToggle` 是 **Modifier 扩展**——不是 composable、
拿不到 `Resources`，所以四句读屏文案（带/不带数值的两种描述、状态、动作标签）一直是字面量。
ADR-ARCH-269 当年只把两个**标签**由调用方传入，句子没动。

**做法**：给扩展加第 5 个参数 `look: TextLookup`（放在 `displayedValue` 之前），四句进资源，
11 个调用点各加一个 `ResourceTextLookup(...)`。**这次批量替换踩了三个坑**，都记在下面：

1. **命名参数形式**的调用（`V2TrendSection`、`V2HeroCard` 用 `current = … displayedValue = …`）
   不能简单在末尾追加位置参数，要显式写 `look = …`；
2. **位置参数里带 `displayedValue` 的那一处**（`V2SourcesSection`）追加后会错位成
   `..., displayedValue, look)` → 报「actual type is String, but TextLookup was expected」；
3. **参数顺序影响到契约测试**：测试匹配 `.tokenModeToggle(\s*current = tokenDisplayMode`，
   如果把 `look = …` 插在**第一个**参数位置，锚点就失配。**加参数时顺手按「读起来像调用方参数」的顺序摆**，
   不要贪图脚本方便插在最前面。

**收敛**：`V2Modifiers.kt` **4 → 0**（整份归零、从基线移除）；安卓 199/38 → **195/37**。
文案逐字未变，**截图零重录**。

**验证**：`android:check:offline` 89 类、`android:screenshot` 344/0、`test:frontend` 331（两条锚点已同步）。

## ADR-ARCH-372 缓存片段的五个名字：只被测试消费的模型，也该把文案放资源

**背景**：`ModelDistribution.kt` 的 `modelCacheBreakdown()` 产出 `ModelCacheSegment(kind, label, tokens)`，
五个 `label` 是「未命中输入／输出／命中缓存读／缓存写／缓存合计」。

**先查了它到底是不是死代码**：`grep` 全仓，main 里只有它自己的声明，调用点全在
`ModelDistributionTest`、`StatsJsonTest`。**但它不是纯死代码**——那 7 条测试守的是
「显式 read/write 拆分才认、溢出时 `totalTokens` 为 null、合计不重不漏」这些**模型不变量**，
删函数就得连着删掉这些断言，等于用「减两行基线」换掉一层保险（ADR-ARCH-329 的老结论）。

**做法**：`ModelCacheSegment(..., @param:StringRes labelRes: Int, ...)`，五个名字入资源。
**存 id 而不是句子**：将来这个分段真的接到界面上时，渲染侧 `stringResource` 就能取，
不需要回来再改一遍；现在也没有任何调用点需要 `TextLookup`。

**收敛**：`ModelDistribution.kt` **5 → 0**（整份归零、从基线移除）；安卓 195/37 → **190/36**。

**验证**：`android:check:offline` 89 类、`android:screenshot` 344/0、`test:frontend` 331。

## ADR-ARCH-373 预算通知改存原因与数字：句子在真的发通知那一刻才落字

**背景**：`budget/BudgetSnapshots.kt` 7 条——周期名（今日/本周/本月）、指标名（费用/Token），
以及通知标题/正文两句拼出来的文案。计划层（纯 Kotlin、有单测）在**规划时**就把句子拼好放进
`BudgetNotification(title, body)`，而真正发通知的 `BudgetAlerts.post(context, …)` 明明握着 `Context`。

**做法**：
1. `BudgetPeriod` / `BudgetMetric` 换 `@param:StringRes labelRes`；
2. `BudgetNotification` 改成 `(key, providerLabel, level, percent, period, metric)`——
   **存「哪条预算、哪一档、多少百分比」，不存句子**；
3. 标题与正文在 `post()` 里 `context.getString(...)` 落字，三条模板入资源。

**测试因此变强了**：原来断言 `"gpt-5 已超出预算"` 这种整句，现在断言
`listOf(BudgetLevel.Over to "gpt-5", BudgetLevel.Warn to "Codex")` 与 `percent`、
`period`、`metric`——**改文案不再误伤测试，改档位/百分比才会**。这是 ADR-ARCH-349 同一条收益。

**收敛**：`BudgetSnapshots.kt` **7 → 0**（整份归零、从基线移除）；安卓 190/36 → **183/35**。

**验证**：`android:check:offline` 89 类、`android:screenshot` 344/0、`test:frontend` 331。

## ADR-ARCH-374 分页失败改存原因：`Remote` 保留服务端原话，自己的两句进资源

**背景**：`StatsSubState/DashboardUiState.paginationError: String?` 里混着两种东西——
服务端抛出来的 `error.message`（原话照显）和协调器自己写的两句（「无法加载更多」「会话身份已变化，请重新登录」）。

**做法**：新增 `sealed interface PaginationFailure { Remote(message), SessionChanged, LoadMoreFailed }`；
`paginationError` 换成这个类型；渲染点 `V2PaginationErrorCard` 收 `PaginationFailure`，
用 `paginationFailureText(error, res)` 落字——`Remote` 原样返回（**不翻译服务端的原话**），
两个本地原因各取一条资源。`DashboardViewModelTest` 的断言从字符串改成 `PaginationFailure.Remote("…")`。

**一个类型可见性的小坑**：`PaginationFailure` 起初写成 `internal`，但 `DashboardUiState` 是 public，
编译报「public 函数暴露 internal 类型」。**跨层传递的类型要么都 internal、要么都 public**，
这里状态类是 public，所以接口也放成 public。

**收敛**：`DashboardStatsCoordinator.kt` **7 → 5**（剩下 5 条属于同一条错误管线里的
`toUiError` 文案，要连同 `DashboardUiError` 一起改，单独一批）；安卓 183/35 → **181/35**。
文案逐字未变，**截图零重录**。

**验证**：`android:check:offline` 89 类、`android:screenshot` 344/0、`test:frontend` 331。

## ADR-ARCH-375 额度档位与「可用 N%」：先改签名，再改 9 个落点

**背景**：`LedgerQuotaLogic.kt` 6 条——`QuotaSeverity` 的三个档位名、「可用 N%（档位）」整句、
`quotaRecoveryActionLabel` 的两句。上一轮试到一半退回，backlog 里留了「先设计签名再动手」的结论。

**做法**（按那份结论执行）：
1. `QuotaSeverity(@param:StringRes labelRes)`；
2. `quotaAvailableAccessibilityLabel(percent, look)` —— 两处 `::quotaAvailableAccessibilityLabel`
   的**函数引用**改成 lambda（`{ quotaAvailableAccessibilityLabel(it, ResourceTextLookup(res)) }`），
   这是这轮最容易漏的一处：函数引用不会因为多一个参数而报错，只会「找不到候选」；
3. 五处渲染点用 `res.getString(R.string.quota_value_with_severity, label, res.getString(it.labelRes))`；
4. 契约测试三条锚点同步（两条正则、一条「读屏描述里有没有档位名」）。

**还留着的 2 条**：`quotaRecoveryActionLabel` 的「正在读取额度…／重新读取额度」。它被 **14 处**引用
（含 6 条测试），且调用点在 `LazyListScope` 扩展里、`LocalContext` 不在作用域内——**改它要先把
`TextLookup` 从上层传进 `v2QuotaItems`**，单独一批。

**收敛**：`LedgerQuotaLogic.kt` **6 → 2**；安卓 181/35 → **177/35**。文案逐字未变，**截图零重录**。

**验证**：`android:check:offline` 89 类、`android:screenshot` 344/0、`test:frontend` 331。

## ADR-ARCH-376 额度恢复动作改返回资源 id：14 处引用、一半拿不到 `Resources`

**背景**：`quotaRecoveryActionLabel(quota, refreshing)` 的两句（「重新读取额度」「正在读取额度…」）。
它被 **14 处**引用：2 个渲染点（都在 `LazyListScope` 扩展里，`LocalContext` 不在作用域）、
6 条测试断言，其余是测试夹具。

**做法**：**不改签名加参数，而是改返回值**——`quotaRecoveryActionRes(quota, refreshing): Int?`
返回资源 id，渲染侧 `?.let { stringResource(it) }` 落字。这样：
- `LazyListScope` 里不需要 `Resources`（`stringResource` 在 `item {}` 里是 composable）；
- 测试断言从「字符串」变成「资源 id」，比字符串断言更稳；
- 不需要把 `TextLookup` 一路从看板主屏传下来（那会牵动 `v2QuotaItems` 的参数表）。

**可复用的判断**：当「一句话被很多处引用、其中一部分在拿不到 `Resources` 的层」时，
**优先让纯逻辑返回 `@StringRes`**，而不是给它加通道参数——加的通道要跟着所有引用走一遍，
返回 id 则只影响真正渲染的那几处。

**收敛**：`LedgerQuotaLogic.kt` **2 → 0**（整份归零、从基线移除）；安卓 177/35 → **175/34**。
文案逐字未变，**截图零重录**。

**验证**：`android:check:offline` 89 类、`android:screenshot` 344/0、`test:frontend` 331。

## ADR-ARCH-377 通知渠道名与说明：`BudgetAlerts` 的两个字面量顺手收掉

**背景**：`budget/BudgetAlerts.kt` 建通知渠道时写死了「预算提醒」与「桌面端预算接近或超出上限时提醒」。
这两句出现在**系统设置的通知列表**里，是用户能看到的文字，只是不在我们自己的界面上。

**做法**：`context.getString(R.string.budget_channel_name / _channel_description)`——
`ensureChannel(context)` 本来就握着 `Context`，一行一换。

**收敛**：`BudgetAlerts.kt` **2 → 0**（整份归零、从基线移除）；安卓 175/34 → **173/33**。
文案逐字未变，**截图零重录**。

**验证**：`android:check:offline` 89 类、`android:screenshot` 344/0、`test:frontend` 331。

## ADR-ARCH-378 热力日历的读不出原因：`CalendarNotice` 与「资源 id / 服务端原话」二选一

**背景**：`CalendarHeatmapCoordinator.kt` 6 条——登录态变更、响应范围不一致（两处）、
「日历数据暂时不可用」（两处）、「日历数据加载失败」；它们装在
`CalendarHeatmapUiState.Unavailable(query, message)` 的 `message` 里，也被 `Available.warning` 复用。

**做法**：新增 `sealed interface CalendarNotice { Remote(message), SessionChanged, RangeMismatch,
DataUnavailable, LoadFailed }`，`Unavailable` 与 `Available.warning` 都存它；
`calendarNoticeRes(notice): Int?` 把**本地原因**映射到资源 id，`Remote` 返回 null——
`InsightCalendar.buildInsightCalendarAxis` 于是把 axis 的 `unavailableReasonRes` 填成本地原因、
`unavailableReasonText` 只放 `Remote` 的原话。这样 `isTrusted`（要求两者都 null）的语义不变，
渲染侧既有的「`unavailableReasonRes ?: 兜底句`」写法也不用改。

**一条边界要说清**：`Remote` 是**服务端的原话**，照样原样展示、不翻译——这与 ADR-ARCH-374 的
`PaginationFailure.Remote` 同一处理。**「我们的句子进资源、别人的句子不进」** 是这条管线的口径。

**截图**：一张「日历时区不可用」预览的说明从旧夹具句变成 `日历响应与请求范围不一致`，按新渲染重录并看图。

**收敛**：`CalendarHeatmapCoordinator.kt` **6 → 0**（整份归零、从基线移除）；安卓 173/33 → **167/32**。

**验证**：`android:check:offline` 89 类、`android:screenshot` 344/0（1 张重录）、`test:frontend` 331。

## ADR-ARCH-379 热力卡片归零：契约锚点别写成「跨整段代码的大正则」

**背景**：`ui/calendar/V2HeatmapCard.kt` 6 条——动作名两处（「打开日历洞察」/「查看活跃日历」）、
读屏整句「活跃日历，N 天有记录，峰值 X，…」、「近 N 周活跃」、「N 天有记录」。
这已经是第三次尝试：前两次都卡在 `test:frontend` 的锚点上，不是 Kotlin 编译。

**做法**：五句入资源，动作名由 `calendarRes.getString(...)` 预取（`onClickLabel` 与
`contentDescription` 共用一份）。

**这次真正解决问题的一步**：把契约断言从
`/val actionLabel = …[\s\S]{0,400}?onClickLabel = actionLabel[\s\S]{0,200}?semantics(mergeDescendants = true)/`
**拆成三条独立断言**（有没有资源取法 / 有没有把 `actionLabel` 当 `onClickLabel` / 有没有合并语义）。
原来那条正则横跨两三段代码，**中间多插一行就会失配**，而失配信息只说「没匹配上」，
看不出是哪一段断的——这正是它反复红的原因。

**顺带记一条通用规则**：契约测试用 `androidUiDeclaration('Xxx')` 取**声明切片**，
比在 `androidUi` 全量拼接里跨文件匹配稳得多；拼接语料会让 `[\s\S]` 跨过函数边界。

**收敛**：`V2HeatmapCard.kt` **6 → 0**（整份归零、从基线移除）；安卓 167/32 → **161/31**。
文案逐字未变，**截图零重录**。

**验证**：`android:check:offline` 89 类、`android:screenshot` 344/0、`test:frontend` 331。

## ADR-ARCH-380 登录页密码可见性按钮：一处两个分支的读屏文案

**背景**：`MainActivity.kt` 的密码框眼睛按钮，`contentDescription` 按可见性在「隐藏密码 / 显示密码」之间切换。

**做法**：两句入资源，`if/else` 各取一条。顺带把同类「开发期断言文案」定性记下来：
`LedgerTokens` 的 `require(...)`、`WidgetRefreshWriter`/`DashboardCache`/`QuotaCache` 的 `check`/`error`
**不进基线迁移范围**——它们是给开发者看的异常说明，永远不会出现在界面上；
把它们搬进 `strings.xml` 只会让「资源文件」混入不属于用户的语言。

**收敛**：`MainActivity.kt` **2 → 0**（整份归零、从基线移除）；安卓 161/31 → **159/30**。
文案逐字未变，**截图零重录**。

**验证**：`android:check:offline` 89 类、`android:screenshot` 344/0、`test:frontend` 331。

## ADR-ARCH-381 错误管线一次做完：`Local` / `Remote` 与三处「拿不到 Resources」的落点

**背景**：`DashboardUiError` 17 个构造点分布在 5 个文件，一半是异常原话、一半是我们自己的句子。
前两次尝试都因为「`userVisibleError` 改成函数后三个消费点没有 `Resources`」回滚，这次按
`backlog.md` 里记的三条缺口一次做完。

**做法**：
1. `sealed interface DashboardUiError { kind; Local(kind, @StringRes messageRes, @StringRes suffixRes?, suffixArgs); Remote(kind, message) }`，
   `dashboardErrorText(error, res)` 负责落字——`Remote` 原样返回，`Local` 取资源并追加后缀句；
2. **网络/服务那两句带后缀**（「，正在显示 12:30 的数据」/「，继续显示上次成功的数据」）拆成
   三条 suffix 模板 + 一个「空后缀」键，后缀的实参由渲染侧代进——这样协调器不需要 `Resources`；
3. 三个「拿不到 `Resources`」的落点改成**存错误对象、渲染时解析**：
   `V2TopStatus.Error(error)`、`V2MeSyncState.Failed(error)`，各自的 `render(res)` 里调
   `dashboardErrorText(...)`；`MainActivity` 传 `LocalContext.current.resources`。
4. 测试从「断言整句」改成「断言资源 id / 后缀 / kind」——`is DashboardUiError.Network` 变成
   `error?.kind == DashboardErrorKind.Network`。

**踩到的两个坑**：
- 上次回滚时**资源键跟着被回滚**，这次代码改完先编译才想起补 `strings.xml`，白跑一轮编译；
  **改代码与加资源要么同一个脚本、要么先加资源**。
- `resources` 在 composable 里会解析成 Compose 的 `resources()` 扩展（返回 Unit），
  必须写 `LocalContext.current.resources`。

**收敛**：`DashboardViewModel` **3 → 0**、`DashboardStatsCoordinator` **5 → 0**、
`FilterAndQueryCoordinator` **4 → 0**、`SessionCoordinator` **4 → 0**、`DrillDownCoordinator` **4 → 1**；
安卓 159/30 → **140/26**。文案逐字未变，**截图零重录**。

**验证**：`android:check:offline` 89 类、`android:screenshot` 344/0、`test:frontend` 331。

## ADR-ARCH-382 能力不足的异常改携带资源 id：`DashboardCapabilityException` 也走 `Local`

**背景**：`SupabaseGateway.kt` 16 条 + `DashboardRepository.kt` 1 条，全是
`DashboardCapabilityException("当前云端不支持…")`。这些句子**会出现在界面上**——
异常被 `toUiError` 转成 `DashboardUiError` 之后原样显示。

**做法**：
1. `DashboardCapabilityException(@param:StringRes messageRes, args: List<Any> = emptyList())`，
   `Throwable.message` 固定成 `"capability"`（只给日志看）；
2. `toUiError` 增加一个**最先匹配**的分支：能力不足 → `DashboardUiError.Local(kind, messageRes, args)`，
   于是这类句子不再走 `Remote` 的「原话照显」通道；
3. `DashboardUiError.Local` 补回 `args`，解析时 `res.getString(messageRes, *args)`；
   `capability_degrade_query`（「当前云端 %1$s 无法无损降级…」）把 `v2Function` 作为实参传进去。
4. 测试里两处 `DashboardCapabilityException("not available")` 改成传一个资源 id。

**留下的 2 条**：`error("登录响应缺少账号信息")` / `error("登录响应缺少有效会话字段：$key")`——
这两个是 `IllegalStateException`，只在「云端返回的形状根本不对」时抛，等于契约被破坏的现场说明，
按 ADR-ARCH-380 的口径**不进迁移范围**。

**收敛**：`SupabaseGateway.kt` **16 → 2**、`DashboardRepository.kt` **1 → 0**；
安卓 140/26 → **125/25**。文案逐字未变，**截图零重录**。

**验证**：`android:check:offline` 89 类、`android:screenshot` 344/0、`test:frontend` 331。

## ADR-ARCH-383 挂件额度窗口拆出 `WidgetQuotaValue`：值不是句子，状态词才是

**背景**：`WidgetQuotaWindow.availableText: String` 一个字段装了五种东西——百分比、上游给的绝对量、
`不限额`、`不可用`、状态词（`需授权`/`不支持`）。它**既被渲染又被当条件用**，所以按 ADR-ARCH-265
必须拆语义类型，这也是 backlog 里那条「需先拆语义类型」的待办。

**做法**：
```kotlin
sealed interface WidgetQuotaValue {
    data class Percent(val percent: Int)
    data class Text(val text: String)          // 「剩 12K」这类上游给的量
    data object Unlimited
    data object Unavailable
    data class Status(val status: QuotaProviderStatus)
}
fun WidgetQuotaValue.render(look: TextLookup): String
```
三个产出点（`widgetProgressQuotaWindow`、`WidgetStateRepository.mapWindow`）改成构造语义值；
六个渲染点（`WidgetCardRows` 两处、`WidgetGraphics`、`WidgetCycling`、`WidgetLayout` 两处）
改成 `value.render(look)`。`Status` 复用既有的 `statusLabel(status, look)`——**「需授权/不支持」
本来就有资源，不需要新键**；只有 `不限额` 新增一条。

**收益**：`availableText` 这个「值和句子混装」的字段消失；**判断「有没有值」不再比较字符串**
（测试里也是断言 `WidgetQuotaValue.Percent(57)` 而不是 `"57%"`）。

**收敛**：`WidgetStateRepository.kt` **5 → 0**、`WidgetModel.kt` **3 → 2**；
安卓 125/25 → **119/24**。文案逐字未变，**截图零重录**。

**验证**：`android:check:offline` 89 类、`android:screenshot` 344/0、`test:frontend` 331。

## ADR-ARCH-384 挂件最后两条：`Remaining` 只存数字、「替代·X」收 `look`

**背景**：ADR-ARCH-383 之后 `WidgetModel` 还剩 2 条——`"剩 N"` 与 `"替代·$label"`。
两者的共同点是：**都不是「拼句子」，而是「值 + 一个词」**。

**做法**：
1. `WidgetQuotaValue.Remaining(amount)`：只存数字文本（`"9999"`/`"1.0M"`），
   `render(look)` 里拼 `widget_remaining_amount = "剩 %1$s"`。于是
   `widgetRemainingQuotaText` 改名 `widgetRemainingValue`，返回语义值而不是句子；
2. `formatWidgetWindowLabel(label, roleSubstitute, look)`：`"替代·X"` 走 `widget_label_substituted` 模板；
3. **测试跟着变强**：`FormatLayerBoundaryTest` 原来断言 `"—"` 与 `"剩 0"` 这两个**显示文本**，
   现在断言 `WidgetQuotaValue.Unavailable` 与 `Remaining("0")`——**「缺值不写成 0」这条口径由类型守住，
   而不是由某个字符守住**。

**五个调用点都本来就有 `look`**（`WidgetCardRows`、`WidgetQuotaBars` 两处、`WidgetLayout`、
`QuickTileContent`），所以这次没有出现 ADR-ARCH-375 那种「一路追签名」的情况；
`widgetQuotaBarTitle` 与 `quickTileSourceName` 各补一个参数即可。

**收敛**：`WidgetModel.kt` **2 → 0**（整份归零、从基线移除）；安卓 119/24 → **117/23**。
文案逐字未变，**截图零重录**。

**验证**：`android:check:offline` 89 类、`android:screenshot` 344/0、`test:frontend` 331。

## ADR-ARCH-385 趋势下钻的可选性文案：删掉重复的那一句，让既有分支负责

**背景**：`DrillDownCoordinator` 里 `InsightCalendarDateEligibility(unavailableReasonText = "日期不在当前可信覆盖范围内")`
的这句话，**唯一消费者就是同一函数下面那条错误构造**，而那条构造已经写了
`Local(Unexpected, R.string.drill_down_error_date_untrusted)` 作为兜底。

**做法**：把 `unavailableReasonText` 置 `null`——于是不可选时直接走既有的 `Local` 分支，
句子从资源取，**同一个意思不再存两份**（一份在代码里、一份在资源里，且两处措辞还不一样）。

**这条改动很小，但值得记**：**当一句话的两个副本里，已经有一个改成了资源，另一个副本就该删**——
留着只会让「改文案」变成「改两处、还容易只改一处」。

**收敛**：`DrillDownCoordinator.kt` **1 → 0**（整份归零、从基线移除）；安卓 117/23 → **116/22**。

**验证**：`android:check:offline` 89 类、`android:screenshot` 344/0、`test:frontend` 331。

## ADR-ARCH-386 旧侧栏残余簇删除：先按「选择器里的类全是死的」筛，再靠双引擎走查收尾

**背景**：ADR-ARCH-320 只删了 `.app-sidebar` 作用域内的规则，`src/index.css` 里还留着一批**独立存在的**
旧侧栏残余（`.sidebar-nav`、`.sidebar-actions`、`.sidebar-brand`、`.sidebar-compact-btn`、
`.sidebar-wallpaper-actions/row`、`.sidebar-status-recovery`），以及设置页的两组旧类与 `tl-skeleton`。

**做法**：
1. 全语料扫描（`src/**/*.ts(x)`、`tests/**/*.mjs`、`src-tauri/**/*.rs` + 模板字符串）算出**没人用的类名**；
2. **删规则的条件是「选择器里的类名全是死的」**——只要还混着一个活类（`.sidebar-nav.tl-seg` 里的 `tl-seg`），
   就整块保留，避免把活的复合选择器删坏；
3. 一条断言都没改：`grep` 确认没有测试碰这些类名（与 ADR-ARCH-320 那一簇不同，那次有三条断言要处理）。

**两个坑**：
- **`tl-empty-banner` 看着像死的，其实活着**：`EmptyState.tsx` 写的是 `tl-empty tl-empty-${variant}`，
  动态拼接。所以扫描必须把模板字符串里的**前缀/后缀片段**也纳入判断，否则会删掉正在用的变体样式。
- **`test:e2e` 的输出里有一串「看起来像失败」的列表**，其实是 **skipped**（108 条），
  真正的结论在最后一行：`616 passed`。看最后一行，别看中间。

**收敛**：`src/index.css` **8,778 → 8,583 行**（删 23 个规则块、约 196 行）。
**验证**：`test:frontend` 331、`typecheck`、`vite build`、`npm run test:e2e` 616 passed / 0 failed。

## ADR-ARCH-387 死 CSS 用 postcss 逐选择器过滤：多选择器规则不能整块删

**背景**：ADR-ARCH-386 之后 `src/index.css` 还留着一批只出现在**复合选择器**里的旧侧栏类
（`.sidebar-nav.tl-seg`、`.sidebar-actions` 等）。`backlog.md` 记过一次失败（见 (P) 小节的「第二次尝试回滚」）：用「数括号」的脚本删块，
**误删了 `.price-import-button, .data-coverage-banner button` 这条活规则**。

**根因有两个**：
1. **括号切片不安全**：`@media` 嵌套时「上一个 `}`」可能属于内层规则；
2. **一条规则可以有多个选择器**：`.a, .b, .sidebar-x { … }` 里只有一个选择器是死的，
   整块删就会把 `.a`/`.b` 的声明一起带走——**这才是那次误删的真正原因**（即使括号配对正确）。

**做法**：用仓库里已有的 `postcss`
```js
root.walkRules(rule => {
  const alive = rule.selectors.filter(s => !hasDead(s))
  if (alive.length === 0) rule.remove()
  else if (alive.length !== rule.selectors.length) rule.selectors = alive
})
```
即**按选择器过滤，而不是按规则块过滤**；顺带删掉变空的 `@media`。

**结果**：删 18 条规则、修剪 4 条多选择器规则；`src/index.css` **8,583 → 8,460 行**。
**验证**：`test:frontend` 331、`vite build`、`npm run test:e2e` **616 passed / 0 failed**。

**可复用的结论**：处理样式表这类嵌套结构，**别自己数括号**——仓库里已经有 postcss，
用它拿 AST 才是「不会误伤」的前提；这也解释了为什么上一轮同样的 12 个类名删起来是安全的
（那次全是单选择器块），而这次必须换工具。

## ADR-ARCH-388 第三簇死 CSS：6 个「静态名字」的类，先确认不是模板拼出来的

**背景**：ADR-ARCH-387 之后，剩余的候选类名大多来自模板字符串（`toast-${type}`、`is-${state}`、
`tl-empty-${variant}`、`kind-${k}` 等），**不能删**。这一簇挑的是 6 个**静态写法、源码里没出现**的：
`settings-heading`、`sidebar-group-title`、`sidebar-top`、`sidebar-status-card`、
`sidebar-status-compact-label`、`settings-nav-scroll-cue`。

**做法**：先 `grep -rn 'sidebar-$\{\|settings-$\{\|settings-nav-$\{\|sidebar-status-$\{\|group-$\{'`
确认没有动态拼接会生成这些名字（发现的 `${...}` 只用于 `id` 属性，不是 `className`），
再用 ADR-387 的 postcss 逐选择器方案删除。

**结果**：删 8 条规则（0 条修剪）；`src/index.css` **8,459 → 8,410 行**。
**验证**：`test:frontend` 331、`vite build`、`npm run test:e2e` **616 passed / 0 failed**。

**方法论**：**死 CSS 判断的瓶颈不是删除，而是「证明没人用」**。静态字面量好证明；
模板拼接出来的名字必须先找出拼接点的取值域，否则删的是活样式。剩下的候选基本都属于后者，
要清就得先把「哪些模板能产生哪些类名」列成表——那是另一轮的工作。

## ADR-ARCH-389 死 CSS 收尾：用「模板取值域」证明，差集为 0 即没有可安全删除的类

**背景**：ADR-ARCH-388 之后，剩下的候选类名全在模板字符串里。要判断死活，必须先知道
**每个模板能拼出哪些名字**。

**做法**（一次性脚本，不落仓）：
1. 收集 `src/**/*.tsx` 里 123 个 `className` 模板；对每个 `${…}` 插值按三类解析——
   **三元里的字符串字面量**、**`Record` 常量（`HEALTH_TONE[status]` 这类）的取值域**、
   其余**记为通配模式**（`` `is-${state}` `` → `is-§`）；
2. 能全部解析的模板**展开成具体类名**（90 个），解析不出的记为通配（117 条）；
3. 与 1,356 个 CSS 类名求差：**字面量出现过、可展开、或匹配任一通配**的都不算死；
4. 差值 **0**。

**怎么读这个 0**：它表示「**没有可安全删除的类名**」，不等于「所有类都活着」——
`is-§` 这种通配会保护所有 `is-*`。这是**保守侧的正确答案**：证明不了就不删。

**四批累计**：768（ADR-231）+ 578（ADR-320）+ 196（ADR-386）+ 123（ADR-387）+ 53（ADR-388）≈ 1,700 行，
`src/index.css` 从 9,321 降到 **8,410 行**。

**结论**：`(P)` 条目可以关掉了。再往下不是清理而是**写法改造**（让类名成为字面量常量），
那属于产品与设计要先拍板的样式约定（见 (F)），不在本轮范围。

## ADR-ARCH-390 把「结构性大件」按判断而非行数结案：(1)/(1b) 到安全上限、(3) 决定不做

**背景**：本分支的熵治理做到最后，`backlog.md` 里只剩三类结构性条目——`commands/mod.rs` 的文件级拆分、
云端同步的 `SyncSession` 抽象、以及 `src/devMockTauri.ts` 的拆分。它们都不是「文案 / 死代码」那种
有明确完成定义的清理。

**这次的判断（三条，都写进了 backlog）**：
1. **(1) 文件级拆分到安全上限**：`17,832 → 10,123` 行后，剩下的 `CloudSessionCoordinator` 过不了
   Deletion Test（拆开会让复杂性扩散到每个调用方）；
2. **(1b) 抽象重构已落地**：`SyncSession` 存在且「构造即持有单飞守卫」，同步主体 380 → 276 行，
   再切就是控制流本身；
3. **(3) dev mock 决定不做**：不进生产包；拆分要搬的是**模块级可变状态**而不是函数，
   拆完要么导出一堆 `let` 加 setter、要么包成 state 对象，**比现状更绕**；
   触发条件应写成「要给 dev mock 写单测」或「要在生产里复用某个 fixture」，而不是行数。

**可复用的判据**：**「文件多大」不是重构理由，「下一处改动会被它绊住」才是。**
当一个 2,740 行的文件只有一个入口、零消费者压力、且拆分只能靠搬状态时，
正确答案是**写下不做的理由**——否则下一个人会把同一件事再评估一遍。

## ADR-ARCH-391 评审 P1 修复（第一批）：能力不足不再泄露 "capability"、百分号不再双转义

**P1-1 旧云端降级泄露占位词**：`DashboardCapabilityException` 的 `Throwable.message` 是固定的
`"capability"`（只给日志看），而分页失败与日历两处把它当原文展示。主看板的 `toUiError` 早有
`is DashboardCapabilityException -> Local(...)` 分支，**这两条路没跟上**。做法：
- `PaginationFailure` 增 `Local(@StringRes messageRes, args)`，分页 `catch` 里先判能力不足；
- `CalendarNotice` 增 `Local(...)`，`calendarNotice()` 先判能力不足；
- 两个渲染器（`paginationFailureText`、`calendarNoticeRes`）各加一条 `Local` 分支。

**P1-2 百分号双重转义**：无参字符串写了 `0%%`（`getString(id)` 不格式化，会**原样显示两个百分号**），
英文模板写了 `%1$d%%%%`（格式化后是 `57%%`）；中文侧本来就是 `%1$d%%`，**只有英文错**。
已改 `0%% → 0%`（中英各两条）与 `%1$d%%%% → %1$d%%`（英文五条）。
**并加了一条体检**：`frontend-contracts` 里断言 `values/` 与 `values-en/` 都不再出现 `0%%` / `%N$d%%%%`。

**教训**：`%%` 只在**会走格式化**的字符串里正确；无参字符串里它就是两个字符。
中英两侧由不同人写时最容易一边多一层——所以这条体检要按**两种语言**一起扫。

## ADR-ARCH-392 非有限变化率：先判有限性，再决定走不走 Percent

**背景**：`LedgerTrendLogic.deltaPresentation` 只要 `percent != null` 就走 `Percent`，
而 `formatChangePercentOrNull` 对 NaN / ±Infinity 返回 null → `percentText` 为空，
界面上是**空白**但箭头与颜色仍按「涨」渲染（`Models.kt` 的兼容解析确实能产出这种值）。

**做法**：把 `delta.percent` 先过 `takeIf { it.isFinite() }`：
- `null` → `NoBaseline`（没有基线）；
- 非有限 → `Unavailable`（**算不出来**），并且 `tone = Neutral`——不渲染空白、不染色。
测试补了 NaN 一条：`kind == Unavailable && tone == Neutral`。

**判据**：**「有没有值」和「值能不能用」是两件事**。前者用 null 表达，后者要用有限性判断；
把两者混成一个 `percent != null` 会在 NaN 上同时错两次（显示空白 + 着色）。

## ADR-ARCH-393 文档里同级标题不得重复：把「任务池被抄成两份」变成判据

**背景**：`backlog.md` 里「已知不稳定用例 / 归属待纠正 / 死代码审计 / 验收状态 / 工具链遗留 /
文案迁移」六个小节连同正文**逐字出现了两次**（第 440–529 行与第 694–782 行，共 89 行）。
两份还各自漂了一点：第二份少了「`android:screenshot` 的 `LowPowerDisplayAmbientPulse*` 偶发像素差异」
那一行——**读者按标题跳过去只会看到其中一份，改其中一份也没人知道另一份存在**。
文件开头自己写着「清单一旦读不出剩余工作，它就不再是任务池」，而它当时正是这样。

**做法**：删掉第二份（逐字比对确认零信息损失，只少了那一行、而第一份有），并立成第 37 条判据
`findDuplicateDocHeadings`：同一份「当前事实类」文档里**同级同文**标题出现两次即失败。

**为什么不新立一份范围清单**：范围直接复用 `currentTruthDocs()`——它已经是「哪些文档描述现状」的
唯一权威（`decisions.md` / `history.md` 因此天然豁免：每条 ADR 都用同一组小标题
「一条通用判断 / 判据 / 处置」，那里的重复是体例不是熵）。为一条判据再造一份清单，等于立刻多出
一处要同步维护的真相。

**误报控制**（误报率决定判据能活多久）：只认 ATX 标题；**围栏代码块里的 `# 注释` 不算标题**；
不同级同名（`## 判据` 与 `### 判据`）是两个不同的节，不报。上线时全仓 `docs/**` 加根目录四份文档
只有 `decisions.md` 命中（9 处，全是 ADR 模板小标题），已在豁免范围内。

**教训**：**文档也会长出「同一语义两套实现」**，而且比代码更难发现——代码有编译器和测试，文档只有
人眼。判据上线当天就抓到一条真实的 89 行重复，说明这类熵此前完全没有防线。

## ADR-ARCH-394 删掉 `crate::quota::` 上的私有文件转发导出：原语只有一个入口

**背景**：ADR-ARCH-040 把「应用私有数据目录里怎么安全读写一个文件」从 `quota/mod.rs` 搬到
`crate::private_app_data`，但为了不同时改动调用点，留了一层 `pub(crate) use` 转发导出
（8 个符号），并写下「等 `commands/mod.rs` 拆分完成、调用点迁移完毕后删除这层转发」。
拆分后来结案了（ADR-ARCH-390），转发层却一直留着——**它的阻塞条件消失了，债务没跟着消失**。

**做法**：
1. 外部调用点（14 个文件、约 50 处 `crate::quota::X` / `quota::X`）改成 `crate::private_app_data::X`；
2. `quota/mod.rs` 删掉 `pub(crate) use` 转发块，只留**本模块子树自己要用**的私有 `use`
   （子模块的 `super::X` 仍能解析——父模块的私有导入对后代可见）；
3. `quota_sync/persistence.rs` 因此变成未使用的 `use crate::quota;` 一并删掉。

**验证**：`cargo check --all-targets`、`cargo clippy --all-targets -- -D warnings`（0 警告）、
`cargo test -- --test-threads=1` 全绿。编译期就是判据：转发层删掉后，任何漏改的调用点都会直接报错，
所以「删掉一层」比「保留一层」更安全——**兼容性层的存在本身会掩盖它已经没有调用方这件事**。

**Deletion Test**：删掉转发层后，复杂性没有扩散到调用方——它们本来就该写全路径，
`quota` 与「私有文件读写」之间也不存在语义关系（那正是 ADR-ARCH-040 搬走的理由）。

## ADR-ARCH-395 删掉只服务一个测试的 `calendarHeatmapQuery` 转发壳

**背景**：`DashboardViewModel.kt` 里有一个三行转发函数，函数体只有一句
`com.jeidorf.tokenledger.mobile.coordinator.calendarHeatmapQuery(query, today)`。
它**没有任何生产调用方**：唯一的使用者是 `DashboardViewModelQueryTest`（`mobile` 包）里的一个断言，
而 `CoordinatorAdversarialTest`（`coordinator` 包）本来就在直接调真身。

**为什么它存在**：早期这个函数住在 `mobile` 包，搬进 `coordinator` 之后为了不让那个测试改 import 留了壳。
测试改一行 import 就能解决的事，不该由生产代码付一层转发。

**做法**：删掉转发壳，测试加 `import com.jeidorf.tokenledger.mobile.coordinator.calendarHeatmapQuery`
（`internal` 可见性，同模块测试本来就能直接用）。

**验证**：`testDebugUnitTest` 982 条全绿（89 个测试类）、`lintDebug` 通过。

**判据**：**「为测试而存在的产品代码」是隐性兼容层**。它让读者以为 `mobile` 包对外提供这个能力，
而实际上真身只在 `coordinator`——同一语义两个入口，删掉壳之后入口唯一。

## ADR-ARCH-396 两张额度卡共用一个状态外壳：同一段 DOM 只留一份

**背景**：`QuotaSourceStatus`（来源类）与 `QuotaBalanceCard` 里的 `BalanceSourceStatus`（余额类）
各自渲染**完全相同**的外壳：`quota-source-status` / `-head` / `-message` / `-info` /
`quota-source-asof` 五个 class 的 DOM 结构、ⓘ 详情提示的 `role`/`title`/`aria-label` 都一样，
只差三处：色调表（两套状态枚举）、说明段里的动作（安装入口 / 读取按钮）、下方内容（额度窗口 / 余额）。

**风险**：改一处样式或无障碍文案要同时改两处，而**两处都不会报错**——这正是「同一语义两套实现」
最难发现的那种：编译过、测试过，只是慢慢漂开。

**做法**：新增 `QuotaSourceStatusShell`，只负责外壳 + 状态头 + 说明段；两张卡各自传入 `tone`、
`actions` 与 `children`。**DOM 与 class 逐字不变**，所以 CSS、截图金图与既有测试都不受影响。
色调映射**不**搬进外壳：两套状态枚举语义不同，合并它们等于为了形式统一牺牲语义。

**补的测试**：两张卡原先都没有断言外壳 DOM 的用例（`QuotaBalanceCard.test.tsx` 只测列表与表单），
所以新加 `QuotaSourceStatusShell.test.tsx` 四条：色调 class 与 `data-state`、`asOf` 有无、
ⓘ 的 `role`/`title`/`aria-label`、动作与内容相对说明段的位置。这层契约此后只有一份。

**验证**：`typecheck`、`test:unit` 2,354、`test:frontend` 333、`lint`、`vite build` 全绿；
新文件加进 `messages.test.ts` 的 `FULLY_LOCALIZED` 棘轮。

## ADR-ARCH-397 `check:exports` 长期红着：`kit.tsx` 里 121 行是原型遗留

**背景**：`npm run check:exports` 在本轮之前**一直是红的**——`src/components/kit.tsx` 的
`CHART_COLORS` / `StackedBars` / `RankList` / `HourHeatmap` 四个导出全仓库零引用。
它们是 `src/prototypes/` 设计验证页的依赖，验证页删除后没人回收。

**这条红灯的含义**：「门禁长期红着」比「门禁不存在」更糟——它让 `npm run check` 无法整段通过，
于是**其它判据的失败被当成背景噪音**。本轮发现它时已经不知道红了多久。

**做法**：
1. 删掉 6 个零引用导出（4 个 + `StackSeries` / `RankRow` 两个类型），`kit.tsx` **171 → 50 行**；
2. 连带清掉随之失去全部引用的 **40 条 CSS 规则**（`.mw-rank*` / `.mw-heat*` / `.mw-bars*`，43 行）——
   用 postcss 按选择器过滤，只删「整条规则的选择器全是死类」的块，不数括号（ADR-ARCH-386 的教训）；
3. 删掉孤儿文案键 `kit.rankMore`（中英各一）。

**没有误删**：删除前逐个确认 22 个类名在 `src/**/*.tsx` 里引用数为 0，且无动态拼接（模板里只有
`mw-seg` / `mw-chip` / `mw-switch` / `mw-pick` / `mw-row` / `mw-trace-item` 等活类）。

**验证**：`check:exports` 转绿；`typecheck`、`test:unit` 2,354、`test:frontend` 333、`lint`、
`vite build`、`check:copy`、`check:architecture` 全绿。

**教训**：**原型代码被删除时，它独占的组件、样式与文案键不会跟着消失**，只会变成一批谁也不敢动的
「看起来还有用」的死代码。而一条常红的门禁会让这类事一直不被看见——所以门禁红着要当事故处理。

## ADR-ARCH-398 路径豁免表跟着金图哈希漂开：`check:paths` 与 `test:paths` 双双红着

**背景**：`npm run check` 在本轮之前跑不到最后一步——`check:paths` 报两条超限（234 / 232 字符），
同时说豁免表里那两条「已失效」。原因在 2026-12-03（熵治理 262）：52 个预览补 `locale` 并重录金图后，
这两个文件名的哈希后缀从 `4013e400` / `b107c572` 变成 `8620a7c8` / `2b8c2273`，
**长度没变所以没人发现，豁免表却指向了已经不存在的旧名字**。

**为什么这值得当事故**：豁免表与实际文件名是一对**必须同时更新的事实**，而它们之间没有任何自动联系——
重录金图的人看到门禁通过（当时它确实通过，因为旧豁免项对应的路径仍在仓库里）不会想到要改表。
直到下一轮有人跑全量门禁才发现：超限项没被豁免、豁免项已失效，两头都红。

**做法**：把 `KNOWN_OVER_BUDGET` 的两条路径换成当前真实文件名。
**不是**放宽预算，也**不是**新增豁免——超限的仍是原来那两条，豁免项仍是原来那两条，只是名字对齐了。

**验证**：`check:paths` 通过（1,957 条跟踪路径，最长 234，预算 230，豁免 2 条）；`test:paths` 5/5；
**`npm run check` 整段跑通，末行 `All checks passed; tracked files are unchanged.`**。

**教训**：**「门禁红了多久」没人知道，就是它红着的理由**。`npm run check` 一旦不能整段通过，
后续每一轮都会把它的失败当成背景噪音，于是真正的回归也一起被吞掉。本轮把两条常红判据
（`check:exports` 与 `check:paths`）都清掉之后，全量门禁才第一次回到整段可跑的状态。

## ADR-ARCH-399 五个对话框共用一个外壳：同一段 30 行壳只留一份

**背景**：仓库里有五个模态确认框——`ConfirmDialog`、额度区的 Claude 预览、实验套餐风险确认、
内容采样的三个弹窗、模型接入的关闭确认。它们**各写一遍同样的 30 行壳**：`modal-overlay
confirm-overlay` 遮罩、`modal-content confirm-dialog` 的 `section`、`confirm-dialog-icon`、
`confirm-dialog-copy` 与 `confirm-dialog-actions` 页脚，差异只有变体 class、`role`、图标、文案与按钮。

**风险**：「确认框长什么样」因此有五个答案。改一处样式或无障碍属性要同时改五处，而五处都不会报错。

**做法**：新增 `ModalDialogShell`（82 行），只负责壳；五个调用方各自传 `role` / `variantClass` /
`icon` / `busy` / `children` / `footer`。**DOM 与 class 逐字不变**，CSS 与截图金图不受影响。

**明确没有收进去的**（因为它们确实不同，合并等于牺牲语义）：
- 焦点生命周期：`useModalDialogFocus`（带 `cancelRef` 与初始聚焦）与 `useModalFocus`（带触发器恢复）
  是两套有意不同的策略，壳只接收 `sectionRef`；
- Portal：五个调用方各自 `createPortal(dialog, document.body)`（契约测试也逐个断言），壳不代劳；
- 文案与按钮：都是各对话框自己的业务内容。

**契约测试同步**：`frontend-contracts.test.mjs` 原先断言 `ConfirmDialog.tsx` 里有 `aria-modal="true"`，
现在这条属性在壳里——断言改为核壳，并补 `aria-labelledby`。这是**契约没变、实现位置变了**：
五个对话框的 `aria-modal` 从五份变成一份，漏写的可能反而更小。

**验证**：`typecheck`、`lint`、`test:unit` 2,359、`test:frontend` 333、`test:e2e` **632 passed / 0 failed**
（Chromium + WebKit × zh/en）。

## ADR-ARCH-400 e2e 的 16 条常红：一条是测试自己的语言假设，一条是动画中途量盒子

**背景**：`npm run test:e2e` 在本轮之前是 **616 passed / 16 failed**——四个 project
（Chromium/WebKit × zh/en）各 4 条，全在 `budget.spec.ts` 与 `share-card.spec.ts`。
这两处都与我本轮的改动无关（`git stash` 后同样失败），但它们让 e2e 无法作为门禁使用。

**第一条：`budget.spec.ts` 的定位器写死中文**。`openBudgetOverview(page, lang)` 用
`?lang=en` 打开页面，却仍然找 `概览布局` / `省钱`——英文界面里它们是 `Overview layout` / `Thrifty`，
于是 radiogroup 上等到 45 秒超时。这是**测试自己假设「语言不会变」**，而它测的正是英文布局。
改成按 `lang` 取标签后 8 条全绿。

**第二条：`share-card.spec.ts` 在动画中途量盒子**。断言「动作按钮不低于 44px」，实测 43.9067px。
排查过程值得记下来：
1. 先怀疑 `.primary-action` / `.secondary-action` 的 `min-height: var(--space-8)`（32px）加 `padding: 10px`
   凑不出 44——这条**确实是真的**：它靠内容高 + 20px 浮动出 43.9px，已改成字面量 `44px`
   （全仓其余触控下限都是字面量，只有这里用了间距 token）；
2. 改完仍差 0.06px。量 computed 样式发现 `height` **已经是 44px**，只有 `getBoundingClientRect()` 是 43.85px
   ——差异只能来自 transform；
3. 沿祖先链查到 `.share-modal-surface` 挂着 `tl-enter-scale`（`backwards` 填充、260ms），
   动画未结束时 `scale(0.98)` 让 44px 盒子量出 43.85px。等 `getAnimations()` 归零后量到精确 44。

**两个教训**：
- **`.share-action-digest` 那条「漏了一个就单独补」的 CSS 补丁是错的信号**：它暗示触控下限可以
  按 class 逐个补，而正确做法是让全局组直接给出 44px。现在三个动作由同一条规则钉住。
- **在动效项目里量几何尺寸必须先等动画结束**。这里量到的是「动画某一帧的盒子」而不是「用户看到的稳态」，
  断言因此对真实的 44px 报假红。等动画结束不是放宽标准，是量对东西。

**验证**：`npm run test:e2e` **632 passed / 108 skipped / 0 failed**。

## ADR-ARCH-401 对端 wire 记录只定义一次：本机导入与共享的天共用 `WireRecord`

**背景**：本机导入模块（读对端自己的 `usage.jsonl`）与 `commands/peer_shared.rs`
（读取其它电脑共享的天）解析的是**同一份 wire 格式**——对端导出的记录行。两处各自定义了
逐字相同的 16 字段结构（`t` / `agent` / `provider` / `model` / `req` / `served` / `in` / `out` /
`cache_read` / `cache_write` / `ms` / `status` / `rejected` / `session` / `route_id` / `rid`），
并且各自写了一遍 `model_of`（model → served → `req` 的 `厂商/模型` 后半段）、
「是否被拒」判定（`rejected || (provider 空 && status >= 400)`）、token 负值/全零判定，
以及**去重身份串的格式**（九个字段用 `\u{1f}` 拼起来再 `fnv1a_hex`）。

**风险**：字段名与 `in` 的重命名是**对端的协议**。两份定义漂开时不会编译报错——只会让同一通调用
在两条路径上算出不同的去重键，于是被数两次，或者在某条路径上被悄悄丢掉。

**做法**：`peer_wire.rs` 已经是「对端在磁盘与线上的名字只在这里」的权威（ADR-ARCH-040 一脉），
把记录结构与它的五个判定一并放进去：`WireRecord` + `tokens` / `has_negative_tokens` /
`has_no_tokens` / `is_rejected` / `model_name` / `identity` / `ended_at`。两处调用点改为直接用，
各自删掉自己的结构与函数。**过滤顺序仍然各自保留**——本机导入多一层「`computer` 非空即跳过」
（那是别的电脑的账），共享的天不带这个字段；这两条语义确实不同，不合并。

**一次真实的行为回归与修复（值得记住）**：第一版把 `ended_at()` 统一返回 UTC，两条用例立刻红——
`peer_shared` 的 `source_hour` 要的是**来源墙上时钟**（`10:12+08:00` → `10:00`），与时区无关；
转成 UTC 后变成 `02:00`，跨时区分桶就错了。改为返回 `DateTime<FixedOffset>`，需要 UTC 的
`t` 字段由调用方显式 `with_timezone(&Utc)`。**「统一成一个时区」看起来更规整，但分桶口径是业务事实**——
这次合并差点把一个正确的不变量抹掉。

**补的测试**：`peer_wire` 新增 6 条契约用例——模型名三级回退、拒绝对端规则、负值与全零分开、
`ended_at` 保留来源偏移、身份串对空白不敏感但对任一被计数字段敏感、`computer` 缺省为空。

**验证**：`cargo clippy --all-targets -- -D warnings`（0 警告）、`cargo fmt --check`、
`cargo test -- --test-threads=1` 1,757 + 5 + 267 全绿。

## ADR-ARCH-402 `CodexPreview` 与 `AgentPreview` 是同一个形状：删掉第二份

**背景**：`gateway/codex_config.rs` 的 `CodexPreview` 与 `gateway/agent_config.rs` 的 `AgentPreview`
字段逐字相同（`config_path` / `changed` / `before_version` / `diff` / `warnings`），
序列化方式也相同（`camelCase`）。两处是同一个语义——「改配置之前给用户看的预览」。

**最硬的证据在前端**：`src/features/gateway/api.ts` 里 `codexPreview` 已经写成
`invoke<AgentPreview>('gateway_codex_preview', …)`——**前端早就把两者当同一个类型**。
Rust 侧却各留一份结构：加一个字段要改两处，而只改一处时前端照样能编译（TS 是结构化类型），
只有真到运行时才会缺字段。

**做法**：删掉 `CodexPreview`，`CodexConfig::preview` 与 `gateway_codex_preview` 命令改为返回
`AgentPreview`。`codex_config.rs` 本来就已经复用 `agent_config::preview::projection` 与 `line_diff`，
所以这次只是把返回类型也统一到同一处。

**同批排查了另外两组「字段完全相同」的结构，判断都是不合并**：
1. `routing::MemberTrace` 与 `request_log::StoredTrace`：JSON 形状相同，但前者用
   `&'static str`（verdict / reasons 都是编译期常量，零拷贝），后者必须 `Deserialize`
   所以用 `String`。两边靠 `serde_json` 往返转换，**类型差异是刻意的性能选择**，合并会丢掉零拷贝；
2. `commands::LocalStatsSnapshot` 与 `stats_perf_oracle::LocalStatsSnapshot`：后者是
   **独立 oracle**，文件头自述「锁定 T10.167 那次结果不变的重构」，本地副本是它的存在理由。

**判据**：字段相同 ≠ 同一语义。要问三件事：**它们序列化出去是同一份契约吗**（是 → 合并）、
**类型差异是不是为了性能或所有权**（是 → 保留）、**其中一份是不是刻意保留的旧实现**（是 → 保留）。
`CodexPreview` 三问都是「前者」，另两组是「后者」。

**验证**：`cargo clippy --all-targets -- -D warnings`、`cargo fmt --check`、
`cargo test -- --test-threads=1` 1,763 + 5 + 267 全绿。

## ADR-ARCH-403 dev mock 不再手抄生产类型：`MockEndpoint` / `MockBudgetRule` 删掉

**背景**：`src/devMockAlertWebhook.ts` 的 `MockEndpoint` 与 `src/devMockTauri.ts` 的 `MockBudgetRule`
是生产契约 `WebhookEndpoint` / `BudgetRule` 的**手抄副本**——字段逐字相同，只是把枚举宽化成
`string`、把 `lastResult` 内联展开。dev mock 正是浏览器预览与 e2e 走的路径。

**风险**：生产契约加字段或收紧枚举时，手抄件不会报错，于是浏览器预览返回一份与真实后端**不同形**
的对象。而预览的存在理由就是提前发现这类差异——它自己成了差异的来源。

**做法**：两个 mock 直接 `import type` 生产类型（`dev-mock` 层不在 `FORBIDDEN_EDGES` 的任何禁止项里，
允许依赖 `utils/contracts`）。`MockEndpoint` / `MockBudgetRule` 删除；窄化处显式断言
（`as WebhookPlatform` / `as AlertKind[]` / `as BudgetRule[]`）只留在**来自 `unknown` payload** 的入口，
类型本身不再有第二份。

**同批排查了另外五组「字段完全相同」的类型，判断都是不合并**：
1. `contracts/costProfile::Draft`（全字段可选的逐字段解析中间态）与 `types::CostSubscriptionPlan`（权威契约）；
2. `routingScene::ExternalLiveSnapshot` 与 `usePeerLive::PeerLiveSnapshot`：后者是后端 wire 契约
   （`id: number`），前者是场景层契约（`id: string`），`toExternalSnapshot` 是刻意的适配边界；
3. `AlertWebhookCard::Draft`（表单草稿，`id: string | null`）与 `useAlertWebhooks::EndpointInput`（提交体）；
4. `WallpaperPreview::WallpaperPreviewImage` 与 `devMockWallpaperPreview::MockWallpaperPreview`；
5. `devMockTauri` 的 `LocalStatsSnapshot` 类 oracle 副本（自述用途）。

**判据（与 ADR-ARCH-402 同一套三问，这里补第四问）**：字段相同 ≠ 同一语义。要问：
**序列化出去是同一份契约吗 / 类型差异是否为了性能或所有权 / 其中一份是否是刻意保留的旧实现 /**
**其中一份是不是「边界上的适配」**（wire ↔ 场景、提交体 ↔ 草稿、解析中间态 ↔ 权威）——
第四问是这批的多数答案：适配层有存在理由，合并会把两个层的语义压成一个。

**验证**：`typecheck`、`lint`、`check:architecture`、`check:exports`、`test:unit` 2,359、
`test:frontend` 333、`vite build`、`test:e2e` **632 passed / 0 failed**。

## ADR-ARCH-404 「份额写成百分比」只留一个实现：`formatSharePercent`

**背景**：三个界面各自写了一遍同一个规则——「份额 ≥ 10% 写整数，低于 10% 保留 1 位小数」：
`components/usage/ContextComposition.tsx`、`components/usage/UsageSplitPanel.tsx`、
`features/sessionDetail/SessionDetailPage.tsx` 各有一个叫 `percent` 的局部函数。

**两处真实差异（都不是「语义不同」）**：
1. `SessionDetailPage` 多一个 `|| value === 0`，所以份额恰好为 0 时它写 `0%`、另两处写 `0.0%`——
   **同一个口径在三个界面上有两种写法**，而没有任何一条测试钉住其中任何一个；
2. `UsageSplitPanel` 的入参是 `number | null`（未知时写空串再被 `filter(Boolean)` 滤掉）——
   那是**调用点自己的形态**，不是口径的一部分。

**做法**：`utils/format.ts` 新增 `formatSharePercent(share: number)`，采用 `0 → 0%` 的写法；
三处删掉各自的 `percent`，null 的处理留在调用点。

**为什么不并进 `formatSignedPercent`**：那个写**变化率**（带正负号、未知写「不可得」），
这个写**份额**（无符号）。两者语义不同，合并会逼出一个没人要的「带符号的份额」。

**同批排查、决定不动**：`cardModel::formatShare`（挂件要整数百分比 + `<1%` 下限）、
`BehaviorProjectPanel::formatShare`（`<0.1%` 下限 + 10% 以下一位小数）、
`UsageRhythmPanel::percent`（四舍五入整数）、`PeriodReportView::percent`（固定 digits）——
它们各自的精度与下限是**不同表面的设计决定**，不是同一个口径的多份实现。

**判据**：**函数名相同不等于同一语义，函数名不同也不等于不同语义**。判断依据是
「这几处回答的是同一个问题吗」——三处都在回答「构成里的一项占多少」，是；挂件与行为面板的
下限与精度是各自的设计决定，不是。

**跨端同名但语义不同，不合并**：安卓 `LedgerFormatting.formatSharePercent` 收的是
**0–100 的百分比**（`value * 100.0 / total` 传进去）并四舍五入到整数，桌面这个收的是
**0–1 的份额**并保留一位小数。两端的名字一样、量纲相反，`FormatLayerBoundaryTest`
钉的是安卓那套口径。**这不是「两端没对齐」，是两个不同的概念恰好重名**——
按形式统一去合并会同时改坏两边的调用点与既有断言。
要防的是「将来有人以为它们该统一」：判断依据仍是「它们回答同一个问题吗」，这里不是。

**验证**：新增 2 条用例钉住 `0` 的写法与「无符号」；`typecheck`、`lint`、`test:unit` 2,361、
`test:frontend` 333、`check:exports`、`check:architecture`、`vite build`、
`test:e2e` **632 passed / 0 failed**。

## ADR-ARCH-405 落盘时间格式只留一处：`stats_model::local_storage_time`

**背景**：网关叠加层、本机导入模块与 `commands/peer_shared.rs`
各写了一份**逐字相同**的 `local_storage_time`：把 UTC 时刻转成本地墙上时钟并格式化成
`%Y-%m-%d %H:%M:%S`。而 `commands/stats_model.rs` 早就有权威实现
`storage_boundary`（转本地）+ `storage_timestamp`（格式化），三处只是把这两者手抄了一遍。

**风险**：这三处产出的字符串会进**去重键与 SQL 参数**。格式一旦漂开不会编译报错，
只会让同一通调用在三条路径上匹配不上——而「同一通调用只数一次」正是叠加层存在的理由。

**做法**：`stats_model` 加 `local_storage_time(ts: DateTime<Utc>)`（两者组合），三处删掉自己的副本，
调用点改为 `&super::stats_model::local_storage_time`。顺带把三个测试文件对 `Local` 的隐式依赖
（经 `use super::*` 取生产侧的 import）改成自己 `use chrono::{Local, TimeZone}`——
生产代码不该为测试保留 import。

**验证**：`cargo clippy --all-targets -- -D warnings`（0 警告）、`cargo fmt --check`、
`cargo test -- --test-threads=1` 1,763 + 5 + 267 全绿。

## ADR-ARCH-406 余额分支的 `ok_json` 测试夹具收进 `test_support`

**背景**：`quota/balance/mod.rs` 与 `quota/balance/experimental.rs` 的测试各写了一份逐字相同的
`ok_json`（拼一份 200 + JSON 的假 HTTP 应答）。两处都是 `#[cfg(test)]` 里的局部函数，
而这个分支**已经有共享的测试辅助模块** `test_support`（`temporary_dir` / `record` /
`write_gateway` / `serve_once` 都在那里）。

**做法**：`ok_json` 移进 `test_support`，两处测试改为从那里 import。

**这条与前几批的区别**：这是**测试夹具**的重复，不是生产逻辑。测试夹具的重复代价低得多，
所以判断标准也不同——不是「会不会让用户看到不一致」，而是「**这个模块已经有共享夹具的地方了，
为什么还在各写**」。夹具散落会让后来的人不知道该往哪加，于是继续散落。

**验证**：`cargo clippy --all-targets -- -D warnings`、`cargo fmt --check`、
`cargo test --lib quota::balance` 38 条全绿。

## ADR-ARCH-407 叠加层三处测试共用夹具：`commands::overlay_test_support`

**背景**：网关叠加层、本机导入与共享的天三处测试各写了一份
`COUNTER` / `test_app` / `local_ts` / `insert_scan`。后三个**逐字相同**（`test_app` 只差临时目录名前缀）。
这三处测的是同一件事的三个入口——「一通调用只被数一次」。

**做法**：新增 `commands::overlay_test_support.rs`（`#[cfg(test)]`），收进 `test_app(scope)` /
`local_ts` / `insert_scan`；三处删掉自己的副本并 import。

**只共享了真正相同的部分**：`gateway_overlay_tests` 的 `local_ts`（日期是 10-04 而非 10-20）与
`insert_scan`（工具/模型是网关自己的、且返回 `last_insert_rowid`）**保留原样**——它们是网关叠加层
特有的夹具，语义不同。合并进去会让三处测试断言在不同的前提上。

**验证**：`cargo clippy --all-targets -- -D warnings`（0 警告）、`cargo fmt --check`、
`cargo test -- --test-threads=1` 1,763 + 5 + 267 全绿。

## ADR-ARCH-408 删掉被替代的 `V2QueryContext.kt`：区分「未接线」与「被替代」

**背景**：`backlog.md` 的 (S) 条目里有一条结论——安卓那些「零引用的成型 UI 组件」**决定不删**，
理由是「它们是某个屏幕会用的零件，只是那个屏幕还没做」。

**这次的例外**：`ui/navigation/V2QueryContext.kt`（139 行，两个 `@Composable`）不适用那条结论。
`V2TopBar.kt` 的注释写明用户决定 V-Q3「筛选入口并入顶栏副标题」，副标题现在就是筛选入口。
所以它不是「还没接上的手臂」，是**已被替代的旧实现**——按「删除超过积累」该删而没删。

**做法**：删整份文件 + 连带清掉 **10 个只被它引用的字符串资源**（中英各 10 条）。
「安卓字符串资源必须被引用」这条判据在删完后立刻报出孤儿键 `nav_filter`——**它就是这次删除的验收**：
不是「我觉得没人用了」，是判据说的。

**新增的判据**：区分「未接线」与「被替代」看的是**有没有一个已生效的替代物**。
有 → 删；没有 → 保留并问人。这条把 (S) 原来的「一律不删」细化成可判断的两类。

**同批扫描出的另外 12 个零引用函数仍然保留**（`V2DonutChart` / `V2SectionHeader` / `V2QuotaWindow` /
`V2ToolSourceRows` / `V2CalendarSummary` / `V2HeatmapLegend` 等）：它们没有替代物，属于「未接线」。

**三条契约断言跟着迁移（不是放宽）**：删完之后 `test:frontend` 红了三条，逐条看它们守的是什么：
1. 「查询摘要显示当前查询」原先锚在 `V2QueryContext` 上 → 迁到真正渲染摘要的
   `LedgerDashboardV2Screen`（`dashboardQuerySummary(state.query, …)`）；
2. `block('V2RangeOption', 'V2QueryContext', 'V2FilterButton')` 是「从 A 声明切到 B 声明」的
   切片锚点 → 收窄为 `block('V2RangeOption')`；
3. 「筛选入口是按钮角色 + 带动作名」原先锚 `nav_open_filter` 资源键 → 锚到 `V2TopBar` 的
   `openFilters`。**动作名这一格是已知例外**：ADR-ARCH-354 二分出 `onClickLabel` 改取资源会让
   5 张顶栏预览集体 `initializationError`，所以它有意保留字面量。

**教训**：契约断言锚在「某个声明」上时，删掉那个声明会让断言失去对象——但**断言守的不变量往往还在**，
只是搬到了新落点。正确做法是**把锚点迁到新落点**，而不是删掉断言（那会让不变量失守）。

**验证**：`android testDebugUnitTest` 982 条、`lintDebug` 通过；`check:architecture` 通过。

## ADR-ARCH-409 安卓金额用例不再内联副本：与 token 用例一样从 fixture 读

**背景**：`FormatLayerBoundaryTest` 里 token 用例已经从 `fixtures/token-format-v1/cases.json` 读，
金额用例却**逐字内联**了一份 29 条副本（注释写着「金额用例仍逐字内联…Android 金额不带 ≈」）。

**内联没有任何好处**：断言本来就是 `expected.replace("≈", "")` 剥掉前缀再比——
也就是说**唯一的差异只是一个前缀**，而这个差异在断言里处理，与数据放在哪无关。
内联的代价是：fixture 加一条边界值时安卓会**悄悄少测一条**，而两边都不会报错。

**做法**：改为与 token 用例同一套找法（从当前目录逐级向上找 `fixtures/estimated-usd-format-v1/cases.json`），
用正则取 `input` / `expected`；加一条 `size >= 29` 的条数守卫。

**负向验证（证明它真的读文件）**：临时把 fixture 第 1 条的 `expected` 改坏，
`testDebugUnitTest` 立刻 BUILD FAILED；恢复后干净。改坏内联副本做不到这一点——
因为那时文件根本不参与测试。

**验证**：`android testDebugUnitTest` 982 条全绿、`lintDebug` 通过。

## ADR-ARCH-410 第 38 条判据：跨端格式化黄金用例必须存在且三端都在读

**背景**：`fixtures/token-format-v1` 与 `fixtures/estimated-usd-format-v1` 是**前端、Rust 托盘、安卓
三方共用**的格式化黄金用例——同一份输入必须写出同一串。这条不变量全靠「三处都去读那一个文件」成立，
而**此前没有任何判据守它**：文件被删、被改名、或某一端悄悄改成内联副本，都不会立刻红，
只会在下一次有人跑那一端的测试时才发现口径已经分叉。

**做法**：`findGoldenFormatFixtureDrift` 核三件事——
1. fixture 存在且 `schema` 与目录名一致（目录名是版本号，`schema` 是它自己的声明）；
2. 桌面、Rust、安卓**三端各至少有一个文件真的读它**；
3. `cases` 不是空的。

**两个刻意的设计**：
- **`consumers` 字段不参与判定**。它记的是「谁该读」，判据守的是「谁真的在读」——
  两者不一致本身是需要人看一眼的信号，但不该由机器按一份可能过期的声明去判对错。
  实测这两份 fixture 的 `consumers` 只列了前端与 Rust 两端，而安卓（上一轮刚改成读文件）也读。
- **只认真正读取它的文件**（路径字符串 `fixtures/<name>/cases.json` 出现在代码里），
  注释里提一句名字不算。第一版用 `text.includes(name)`，**负向验证直接失败**——
  把安卓测试改成内联副本后判据仍然通过，因为 `LedgerFormatting.kt` 的注释里写着
  「`fixtures/token-format-v1/cases.json`，`FormatLayerBoundaryTest` 直接读这份文件」。
  一句文档注释就能骗过判据，而这一端实际早已不再读它。

**负向验证**：把安卓测试文件里的两处 fixture 路径换掉，`check:architecture` 立刻报
`golden-fixture-surface`；恢复后通过。

**验证**：`check-architecture.test.mjs` 87 条全绿；`check:architecture` 通过。

## ADR-ARCH-411 第 38 条判据扩到三份 fixture，并纠正一次错误的收紧

**背景**：ADR-ARCH-410 的判据只覆盖两份格式化 fixture。扫其余 fixture 时发现
`tool-display-names-v1`（工具 id → 显示名，看板、挂件、静态壁纸三处共用）**同样没有任何判据守**。

**做法**：把判据从「写死两份 + 写死三端」泛化成一张表——每份 fixture 声明自己的文件名
（`cases.json` / `names.json`）、内容字段名（`cases` / `names`）与参与的端。
`tool-display-names-v1` 只声明桌面与 Rust 两端：安卓不画工具名，不参与。
`schema` 字段也兼容两种写法：两份格式化 fixture 写 `schema`，工具显示名那份写 `$schema`。

**一次错误的收紧与回退（值得记）**：负向验证时我把 Rust 侧的 `tool_chart.rs` 换成内联副本，
判据**没有红**——因为 `wallpaper/tests/tool_display_name.rs` 还在读它。于是我加了一条
「只认生产代码的读者」，结果判据立刻报出**三条真实告警**：
`token-format-v1` 与 `estimated-usd-format-v1` 在 `src` 与安卓的**生产代码里根本不读它们**，
只有测试读。查证后确认这不是缺陷，而是这两份 fixture 的**本来用途**：
三端各有独立的格式化实现（`formatTokens` / `format_tokens` / `v2FormatTokens`），
fixture 的作用是**让三套实现产出同一串**（黄金用例验证），而不是被生产代码读取；
生产代码里出现的那两处路径只是**注释**（说明规则出处）。

**所以判据守的是「每一端的测试都读它」**——因为「三套实现口径一致」这件事只在测试里被验证。
那条「只认生产代码」的收紧已回退。

**教训**：**负向验证失败时，先查「判据的假设是否成立」，再改判据**。我第一次的反应是
「判据不够严」，于是加严；加严后判据报出的告警反而暴露了「我误解了 fixture 的用途」。
如果当时直接改严判据并顺手「修掉」那三条告警，就会把三端各自的实现强行改成读同一个文件——
那是把黄金用例变成了运行时依赖。

**验证**：`check-architecture.test.mjs` 88 条全绿；负向验证（安卓端改内联副本）判据立刻报出。

## ADR-ARCH-412 模型成本分布：给跨端双实现建一份黄金用例

**背景**：桌面 `src/utils/modelDistribution.ts` 与安卓 `ModelDistribution.kt` 的 `modelCostDistribution`
是**同一业务规则的两套实现**——过滤条件、金额占比分母、三级排序 tiebreak（成本 → 有效 Token → 模型名）
逐行对应，输出字段也一一相同（`cost` / `costSharePercent` / `effectiveTokens` / `cacheReusePercent`）。
但两端各有自己的测试用例，**没有跨端一致性守卫**：一边改了口径，另一边不会红。

**为什么不合进一份实现**：两端语言不同、跑在不同设备上，且各自还有本地特有行为
（安卓有 `Long` 溢出保护，桌面有 `splitModelCacheRead`）。合并需要一套跨端共享逻辑层，
那是另一个量级的投入。**黄金用例是这类「必须一致但不能合并」的规则的标准解法**——
它把「一致」这件事变成可执行的约束，而不是靠人记得两端都要改。

**做法**：新建 `fixtures/model-cost-distribution-v1/cases.json`（6 条用例），两端测试都读它：
- 桌面：`modelDistribution.test.ts` 遍历 `golden.cases` 逐条断言；
- 安卓：`ModelDistributionTest.matchesTheDesktopGoldenCases` 用 `org.json` 解析同一份文件。

**两条用例是新增的边界**：
- 「成本相同时按有效 Token 降序，再按模型名升序」——三级 tiebreak 此前两端都**没有测试**；
- 「复用率 80%」——`cacheRead/(input+cacheRead)` 的具体数值此前只在桌面测。

**验证**：桌面 15 条、安卓 11 条全绿；负向验证（改坏 fixture 的 `expectedOrder`）
安卓 `BUILD FAILED`，恢复后干净。第 38 条判据加进这张表，两端都在读所以通过。

## ADR-ARCH-413 命中缓存读写拆分：第二条跨端黄金用例

**背景**：上一步给 `modelCostDistribution` 建了跨端黄金用例。同一模块里还有第二条跨端双实现：
桌面 `splitModelCacheRead` 与安卓 `ModelStat.provenCacheSplit`——**同一条判据的两套实现**。

**这条判据的分量比它的行数大得多**：「只有 `cacheRead` 与 `cacheWrite` 同时出现、各自非负、
且两者之和恰好等于 `cached` 时才认这个拆分；否则降级为缓存合计，绝不从一侧反推另一侧，
也不伪装成命中缓存」。它决定 UI 画四段还是三段、复用率能否计算——
两端漂开时用户会在桌面看到四段、在安卓看到三段，而两边各自的测试都绿。

**做法**：新建 `fixtures/model-cache-split-v1/cases.json`（9 条），两端测试都读它。
安卓侧断言走 `modelCacheBreakdown(model).segments`——即**用户实际看到的分段**，
而不是直接测私有的 `provenCacheSplit`（那是实现细节）。

**新增的边界**（此前两端都没测）：
- 读为负 / 写为负 / `cached` 为负——三种非法输入各自降级；
- 两侧都在但和不等（800 + 400 ≠ 1300）——最容易被「优化」成只判一侧的漏洞；
- 全为 0——`0` 是合法值，必须认拆分。

**验证**：桌面 24 条、安卓 12 条全绿；负向验证（把第 1 条的 `expectSplit` 改成 false）
安卓立刻 FAILED，恢复后两端都绿。第 38 条判据纳入这张表。

## ADR-ARCH-414 工具身份色槽位：安卓改读共享 fixture，三端同源

**背景**：`fixtures/tool-chart-slots-v1/slots.json` 是**桌面、Rust、安卓三端共用**的工具色槽位向量
（规范化 → 别名 → 注册表 → FNV-1a 哈希 → 撞槽顺延 → 第 9 名归「其他」）。桌面与 Rust 早就读它，
**安卓却一直留着内联副本**——注册表、别名、哈希向量、trimProbes 四份都手抄在 `LedgerTokensTest.kt` 里。

**最有意思的一点**：这份 fixture 的 `note` 写着 trimProbes 是「ported verbatim from Android」——
**安卓是这份 fixture 的源头**，它把向量搬出去之后自己却没改成读文件。于是三端里只有源头在漂。

**做法**：新增 `LedgerTokensTest.chartSlotsMatchTheSharedFixture`，五组向量（注册表、别名、哈希、
撞槽与回绕、九工具视图、trimProbes）全部从 fixture 读；原有的内联副本保留——
它们断言的是**比 fixture 更细的东西**（500 个名字的稳定性、大小写与空白的各种组合），不是同一份真相。

**判据的两处适配**：
- 这份 fixture 的向量不是 `cases` 数组而是几组命名对象，`casesKey` 给 `registered`；
- 桌面侧读它的是 `tests/frontend-contracts.test.mjs`（**`.mjs`**，不在 `src/**` 下）——
  判据的扫描范围因此补上 `.mjs`，surface 声明为 `tests`。

**验证**：`LedgerTokensTest` 26 条全绿；负向验证（把 `registered.codex` 改成 5）立刻 FAILED，
恢复后干净；判据自测 88 条全绿。

## ADR-ARCH-415 缓存复用率：安卓海报的整数口径与桌面不一致，统一到一位小数

**背景**：查 `buildShareSummary` 的跨端实现时发现一处真实的口径漂移——
桌面 `shareSummary.ts` 的 `cacheReusePercent` 是**一位小数**（`Math.round(x * 1000) / 10`），
安卓 `ShareSummary.kt` 的是**整数**（`roundToLong().toInt()`）。海报直接印 `"$it%"`，
所以同一份数据**桌面海报印 80.5%、安卓海报印 81%**。

**更糟的是安卓内部也不一致**：`ModelDistribution.kt` 的 `cacheReusePercent` 是 `Double?`（一位小数，
与桌面一致），只有 `ShareSummary.kt` 是 `Int?`。同一个指标在安卓两个界面精度不同。

**为什么一直没被发现**：两端各有一份测试，但**都只断言 null 情况**（缓存未拆分时不可得）。
精度这一维没有任何守卫——这是「无守卫的漂移」的典型形状：不是有人改错了，是从来没人对过。

**做法**：`ShareSummary.cacheReusePercent` 改成 `Double?`，算法换成与桌面、与
`ModelDistribution` 相同的 `Math.round(x * 10) / 10.0`；补一条测试钉住精度本身
（读 805、输入 195 → 80.5%，整数口径会写成 81%）。

**文档依据**：`docs/DESIGN.md` 只规定公式「缓存读 ÷（输入 + 缓存读）」，**未规定精度**——
所以这不是「违反规格」，是规格留白处的两端各自选择。把选择统一到与桌面、与安卓另一处一致的那一个。

**验证**：`android testDebugUnitTest` 986 条、`lintDebug` 通过；
负向验证（把期望改成 81.0）该用例立刻 FAILED，恢复后干净。

## ADR-ARCH-416 跨端口径漂移的系统性排查：四类形状与各自的结论

**背景**：ADR-ARCH-415 抓到一处真实的跨端漂移（缓存复用率：桌面一位小数、安卓整数）。
那处是偶然撞见的，所以这一轮按四个形状系统地扫了一遍，确认还有没有同类。

**四个形状与结论**：

1. **同名字段的数字精度**（132 组同名字段）：只报「一端整数、一端小数」的比率类字段——
   **0 组**。`Long` vs `number` 是语言差异（TS 没有 64 位整数），不是漂移；
   纯计数字段（tokens / requests / activeDays）用 `Long` / `Int` 是正确选择。
   **判据**：只比「整数 vs 小数」，且只看字段名含 percent/ratio/share/rate/reuse 的。

2. **同名函数的返回类型**（15 组）：唯一命中是 `toolChartSlot`（`Int` vs `number`）——
   槽位编号 1–8，语义上就该是整数。不是漂移。

3. **百分比舍入方式的分布**：桌面 105 处 `Math.round`、40 处 `toFixed(1)`、9 处 `round(x*1000)/10`；
   安卓 9 处 `Math.round`、4 处 `roundToLong`、3 处 `round(x*1000)/10`。
   各种精度都有真实用途（状态判据要精确、通知文案要「不超过」），分布本身不说明问题。
   抽查两处可疑的：`budget.rs` 用 `round`（状态判据）、`usage_anomaly.rs` 用 `floor`（通知文案，
   「不超过」的口径）——**量纲与用途都不同，不合并**。

4. **排序 tiebreak**：`liveWallpaper.ts` 用 `localeCompare(…, 'zh-CN')`、安卓 `ActivityRhythm.kt`
   用 `thenBy { it.first }`——前者是动态壁纸取前 3 个工具，后者是节奏图的模型合计，
   **不是同一个功能**，不构成跨端漂移。

**安卓那 12 个零引用函数**：逐个查了有没有「已被替代」的证据（像 ADR-ARCH-408 的
`V2QueryContext` 那样）——**没有**。它们都符合 `backlog.md` (S) 的「未接线」结论，继续保留。

**结论**：上一轮那处是这一类里唯一的真实漂移，已修。跨端一致性现在由 6 份黄金用例 +
第 38 条判据守着：`token-format-v1` / `estimated-usd-format-v1` / `tool-display-names-v1` /
`model-cost-distribution-v1` / `model-cache-split-v1` / `tool-chart-slots-v1`。

**可复用的判据（比结论更值钱）**：
- **「语言差异」不是漂移**：`Long` vs `number`、`Int` vs `number` 是类型系统的差别；
- **「不同功能」不是漂移**：名字或公式相似但用途不同（状态判据 vs 通知文案、壁纸 vs 节奏图）时，
  合并会同时改坏两边；
- **真正的漂移形状是**：同一个业务指标、同一个公式，精度或舍入方式不同，
  **且两端测试都没有钉住那一维**（ADR-ARCH-415 的复用率正是这样）。

## ADR-ARCH-417 Tauri 命令判据扩到「前端 invoke 必须传齐必填参数」

**背景**：`check-tauri-commands.mjs` 原先只守「`#[tauri::command]` 声明 ↔ `generate_handler!` 注册」，
**不守调用点**。而 `get_cached_stats` 有 11 个参数、前端 5 处调用各传不同子集——
必填项（`scope` / `range` / `timezone`）一旦在某处漏传，Tauri 会拒绝或后端拿到 `None`，
而**没有判据会红**。

**做法**：`requiredParams` 从 Rust 侧解析每个命令的必填参数（非 `Option`、非 Tauri 注入），
`missingInvokeParams` 核前端每个 `invoke(命令, { … })` 是否传齐；接进 `main()`。

**只核必填项**：可选参数本来就该按需省略——五处调用传不同子集是合理的，不是漂移。

**解析上踩过的四个坑（都记在代码注释里）**：
1. **注入参数按类型认，不按名字**：第一版白名单是 `state`/`window`/`app`，
   漏了 `app_state` / `app_handle` / `std`，误报 23 处。改成认 `tauri::State` / `AppHandle` / `WebviewWindow`；
2. **类型里可能有泛型逗号**：`State<'_, std::sync::Arc<A, B>>` 按逗号切会截成 `std`，
   于是 `std` 被当成必填参数。改为按「下一个参数名 + 冒号 + 空白」切分；
3. **参数表要括号配平**：`[^)]*` 会在第一个 `)` 处截断，用 `balancedParams` 取；
4. **简写属性算传了**：`{ query }` 这种写法第一版没认，误报 `query` 缺失。

**验证**：`check-tauri-commands.test.mjs` 9 条全绿（新增 3 条）；真实仓库零违规
（说明当前五处调用确实都传齐了）；负向验证（删掉 `useStats.ts` 的 `timezone`）
门禁立刻报 `get_cached_stats: … 漏传必填参数 timezone`，恢复后干净。

## ADR-ARCH-418 Tauri 命令调用点的两个「不设判据」与一个已规范的事实

**背景**：ADR-ARCH-417 给 Tauri 命令判据加了「前端 invoke 必须传齐必填参数」。
这一轮顺势查了两个相邻问题，结论都是**不加判据**——记下来是为了让下一个人不必重新评估。

**一、「多传后端不认识的参数」不设判据**。写了个脚本扫「前端传了后端没有的参数」，
报出 29 处，逐个看下来**全是误报**：`dataScope` / `nextRange` 是变量名（`range: dataScope` 的值被
当成键），`null` / `error` / `title` / `confirm_label` 是正则跨过 `})` 继续匹配到了后面的代码。
信噪比太低：**一个满是误报的判据比没有判据更糟**，因为它会训练人忽略它的输出。

**二、「响应是否与请求一致」不设判据**。`get_cached_stats` 五处调用里四处做了 query echo 校验
（`queryEchoMatches`），只有 `WidgetView.tsx` 没做。核实后这是合理的：
挂件的 range 是固定预设、有 `generation` 竞态保护，不会出现主界面那种「切了筛选却拿到旧响应」的错配。
**判据守不了「该不该校验」这种场景判断**——它只能守「同一件事各处做法一致」，而这里恰恰是
「不同场景需要不同强度」，强行统一会给挂件加一层它不需要的校验。

**三、一个已规范的事实**：`get_cached_stats` 五处调用的响应**全部**走 `parseStatsDataContract`
统一解析，没有一处自己解析 JSON。这是「同一语义只留一种实现」的正例，不需要动。

**可复用的判据（这轮的收获）**：
- **误报率决定判据能不能活**。ADR-ARCH-009 早就写过这条，这轮又验证一次：
  29 处里 0 处真问题，说明这类检查的形状本身不可靠；
- **判据守「一致性」，不守「该不该做」**。后者的答案依赖场景（挂件 vs 主界面），
  机器没有那个上下文，硬守会把合理的差异抹平。

## ADR-ARCH-419 四处「操作失败」兜底句并进权威的 `userFacingErrorText`

**背景**：扫中英词表里「值完全相同的键」时发现一组真实的文案层重复——
`peer.error` / `backup.error.generic` / 本机导入的错误键 / `peerSync.error` 四个键的
**中文完全相同**（「操作失败，请稍后重试。」），**英文却各不相同**：
「Something went wrong. Please try again later.」/「…Please try again.」/
「That did not work. Please try again in a moment.」。

**为什么这是漂移而不是合理差异**：四个键的用法**完全一样**——都是 `errorText(cause, t('…'))`
的兜底句，出现在 6 个调用点。中文侧看不出差异，英文侧已经漂出三种说法。
这与任务池里「有效 Token 有 14 个键」那条**不同**：那是不同表格的列头，各自拥有键才能
各自调整措辞与列宽（合理）；这里是同一个兜底句的四份拷贝（漂移）。

**权威实现本来就在**：`utils/errorText.ts` 的 `userFacingErrorText(cause)` 内部就是
`errorText(cause, t('ui.actionFailedRetry'))`，注释写着「面向用户的默认兜底句：各处不必自己挑措辞」。
四个键是它之外的平行实现。

**做法**：6 个调用点改用 `userFacingErrorText(cause)`；删除四个键（中英各 4 条）。
`LocalBackupCard` 里那处 `errorText(cause, '')`（**空兜底**，不是这句）保留不动。

**验证**：`typecheck`、`lint`、`test:unit` 2,376、`test:frontend` 333 全绿。

## ADR-ARCH-420 第 39 条判据：Supabase 迁移编号必须唯一且格式正确

**背景**：`AGENTS.md` 写着「Supabase 迁移编号由唯一拥有者维护」，但**没有判据守它**。
两个迁移撞号只会在部署时炸——Supabase 按文件名排序执行，撞号的两个顺序不确定——
而那一刻已经太晚：迁移已经进了仓库、可能已经被人拉到本地跑过。

**做法**：`findMigrationNumberDrift` 核两件事：编号（`YYYYMMDDHHMMSS_` 前缀）唯一；
文件名整体符合 `YYYYMMDDHHMMSS_<slug>.sql`。格式也核，因为编号是时间戳——
格式不对说明它不是按约定生成的（手工改名、复制粘贴漏了前缀）。

**实测**：31 个迁移全部符合格式、无重复（判据上线即通过）。

**验证**：`check-architecture.test.mjs` 90 条全绿；负向验证（临时造一个撞号的迁移）
门禁立刻报出两个文件名，恢复后干净。

**同批排查、确认无需动**：15 份契约文档全部有引用（第 17 条判据守）；
词表里「中英都相同」的键只有 1 组（「Agent」——专有名词，不该翻译）。

## ADR-ARCH-421 删掉被覆盖的 `.mw-table` 死规则，并修掉一条「拖放后立即断言」的 e2e

**背景**：扫 CSS 里「跨文件完全相同的规则」时发现 `.mw-table` 的基础规则在
`src/styles/model-workspace.css` 与 `src/features/gateway/gateway.css` 各写一遍。

**为什么其中一份永不生效**：唯一 import `model-workspace.css` 的是 `features/gateway/ui.tsx`，
而它**同时** import `gateway.css` 且后加载——所以 `model-workspace.css` 里那 4 条同名规则
（`.mw-table` / `th` / `td` / `.mw-table-wrap`）**永远被覆盖**。

**两份不只是重复一行**：`th`/`td` 的 padding、边框色与字重都不同——它们是同一组件的
**两套完整皮肤**，权威版本在 `gateway.css`（`ModelWorkspace.tsx` 只 import 那一份）。
删掉被覆盖的 4 条零视觉影响；`model-workspace.css` 独有的补充规则（行分隔、悬停、
`is-time` / `is-cost`）保留，它们没有被覆盖。

**验证**：`vite build`、`test:frontend` 333、`test:e2e` 632 全绿。

**顺带修掉一条既有 e2e 失败**（`dashboard-layout.spec.ts` 的「窄窗口下按上下半边决定落点」）。
排查过程值得记：先用探针确认**拖拽本身是成功的**（`metrics` 确实移到了 `budget` 之后），
而测试的 `order.indexOf('metrics')` 拿到 `-1`——因为它在 `mouse.up()` 之后**立即**取 DOM，
拿到的是拖动中的中间态。改成 `expect.poll` 等重渲染完成。

**这与 ADR-ARCH-400 的 share-card 那条是同一个形状**：在动效/过渡项目里**立即断言会读到中间态**。
两次都是「不是放宽标准，是等到该等的东西」。

**教训**：CSS 层的「同一语义两套实现」比代码更难发现——两份样式表都合法、都能构建，
只是其中一份被加载顺序默默吃掉。判据只能靠「跨文件相同规则」这类扫描发现它。

## ADR-ARCH-422 逐属性核对后删掉 surfaces.css 里 3 条被覆盖的 usage 规则

**背景**：上一步查了「跨文件完全相同的规则」，这一步查**同选择器跨文件但值不同**——
那是更隐蔽的覆盖关系。扫出 5 组，其中 4 组是 `surfaces.css` 与 `usage-page.css` 的
`.usage-*` 选择器。

**加载顺序**：`styles/app.css` 在 `main.tsx` 顶层引入（`surfaces.css` 经它），
`usage-page.css` 由 `UsagePage.tsx` 组件引入（后加载）——所以 `usage-page.css` 胜出。

**关键判断：不是「被覆盖就都能删」**。`app.css` 的注释写着「组件私有 CSS 只在自己子树里生效，
不参与全局层叠竞争」，但 CSS 的层叠是全局的——后加载的组件 CSS 照样覆盖全局规则。
所以要**逐属性核对**：`usage-page.css` 是否覆盖了 `surfaces.css` 那条的**全部属性**。

| 选择器 | surfaces 独有属性 | 结论 |
|---|---|---|
| `.usage-toolbar` | 无 | 删 |
| `.usage-summary` | 无 | 删 |
| `.usage-cost` | 无 | 删 |
| `.usage-summary::before` | `display` | **保留** |
| `.usage-summary .usage-conclusion` | `color`、`font-size` | **保留** |
| `.usage-cost b` | `letter-spacing` | **保留** |

后三条虽然同名规则被覆盖，但 `surfaces.css` 侧有 `usage-page.css` **没有**的属性——
删掉会丢样式。只删前三条。

**教训**：**「同名规则被覆盖」不等于「可以删」**。CSS 的覆盖是**逐属性**的：
同名规则里未被覆盖的属性仍然生效。判断依据必须是属性集合的差集，不是选择器是否重名。
（与 ADR-ARCH-386「选择器含活类就不删」是同一类判断：不能只看一个维度。）

**验证**：`vite build`、`test:frontend` 333、`test:e2e` 632 全绿。

## ADR-ARCH-423 消除一条「靠缺席生效」的 CSS 隐式耦合

**背景**：上一步扫「同选择器跨文件且值不同」时，第 5 组 `.behavior-stat-icon` 值得单独看：
`surfaces.css` 写 `display: none`（隐藏），`workbuddyAnalytics.css` 写完整样式（显示）。

**它不是死规则**——两个组件用这个 class：
- `BehaviorAnalysisView` import `workbuddyAnalytics.css` → 图标**显示**；
- `SessionDetailPage` 只 import `sessionDetail.css` → 图标**被 `surfaces.css` 隐藏**。

**真正的问题是隐式耦合**：会话详情「不显示图标」这件事，取决于**它没有 import 另一份 CSS**。
谁给 `SessionDetailPage` 加一行 `import '../../styles/workbuddyAnalytics.css'`（比如为了复用别的
行为分析样式），图标就会突然全部冒出来——而那一行 import 看起来完全无害。

**做法**：在 `sessionDetail.css` 里显式写一遍，用**更高特异性**（`0,2,0` vs `0,1,0`）：
```css
.session-detail-stat .behavior-stat-icon { display: none; }
```
即使 `workbuddyAnalytics.css` 后加载，这条仍然胜出。「会话明细要不要图标」从此是这个组件
自己的决定，不依赖另一个文件的加载状态。

**为什么用特异性而不是删掉 `surfaces.css` 那条**：那条对 `SessionDetailPage` 仍然生效
（它没有别的地方声明），删掉会改视觉。显式规则 + 更高特异性是「把隐式依赖写成显式契约」，
不改变任何现有渲染结果。

**验证**：`vite build`、`test:frontend` 333、`test:e2e` 632 全绿；
`session-detail.spec` + `behavior.spec` 20 条专项通过。

**教训**：**「靠某个 import 的缺席生效」是最脆弱的一类隐式耦合**——它没有任何声明，
只存在于「谁没做什么」里。判据守不了它（机器不知道「没 import」是意图还是巧合），
但扫「同选择器跨文件冲突」能把它暴露出来。修法是**把隐式依赖显式化**，不是删规则。

## ADR-ARCH-424 「组件用了未 import 的 CSS class」不是缺陷：CSS 全局性的固有结果

**背景**：ADR-ARCH-423 抓到一条「靠 import 缺席生效」的隐式耦合。顺着这条线查下去：
有多少组件用了「自己没 import 的 CSS」里定义的 class？

**实测**：336 处，其中 272 处是**跨目录组**依赖。逐类看下来都不是缺陷：
- `features/gateway` 全域用 `styles/model-workspace.css`（`ui.tsx` import 它）——同一功能域共享一份样式表；
- `components/dashboard/*` 用 `dashboardLayout.css`（`DashboardTab.tsx` import 它）——同上；
- `components/behavior/*` 用 `workbuddyAnalytics.css`——同上。

**为什么这不是隐式耦合**：CSS 是**全局的**——样式表一旦被任何组件 import，它定义的 class 就对全应用
生效。这与 JS 模块的「不 import 就没有」完全不同。所以「子组件用父组件 import 的 CSS」是
**CSS 的固有语义**，不是设计缺陷。

**那 ADR-ARCH-423 那条为什么是缺陷**：它不是「用了别人 import 的 CSS」，而是
「自己的行为取决于**没有** import 某个东西」——一个**否定条件**。
肯定条件（别人 import 了 → 我能用）在 CSS 里是稳定的；否定条件（没人 import → 我靠这个）
会被任何一次无害的 import 打破。**判据：看依赖是肯定式还是否定式。**

**结论：不设判据**。理由与 ADR-ARCH-418 同一条——这类检查的形状是「报出 272 处、
逐个看都不是问题」，信噪比太低。而真正需要守的形状（否定式依赖）已经由
「同选择器跨文件冲突」扫描暴露并修掉了。

**可复用的判据（这轮的收获）**：
- **CSS 的全局性让「间接依赖」成为常态**——不要用 JS 模块的直觉去判断 CSS 依赖；
- **只有否定式依赖（「靠没做什么生效」）值得修**，修法是显式化（ADR-ARCH-423）；
- **误报率决定判据能不能活**（第三次验证这条）：272 处里 0 处真问题。

## ADR-ARCH-425 三处手写的错误转换并进 `errorMessage`

**背景**：`utils/errorText.ts` 的注释写着「这段三分支判断在 8 处出现」，并明确区分两种语义：
`errorText(cause, fallback)`（非 Error 用兜底句）与 `errorMessage(cause)`（任何值都转文本）。
但 `usePeriodReport` / `useUsageDetails` / `useEntityDashboard` 三处**各自手写**了一遍
`cause instanceof Error ? cause.message : String(cause)`——那正是 `errorMessage` 的实现。

**做法**：三处改用 `errorMessage`。

**语义差异是改进，不是回归**：逐个输入对拍后只有 `null` / `undefined` 不同——
手写版显示 `"null"` / `"undefined"`（对用户毫无意义），`errorMessage` 显示空串。
`errorText.ts` 的注释正记着「两处混淆过一次（把 `[object Object]` 显示给用户）」，
这次是同一类问题：`String(null)` 同样是给用户看的噪音。

**为什么 `useEntityDashboard` 那处保留 `LocalizedError` 分支**：它先判「是不是已本地化的错误」，
是**两种语义的选择**（本地化优先，否则退回原始文本），不是重复实现。

**验证**：`typecheck`、`lint`、`test:unit` 2,376、`test:frontend` 333 全绿。

## ADR-ARCH-426 收完 `errorText.ts` 注释里说的「8 处手写」剩余两处

**背景**：`errorText.ts` 的注释写着「这段三分支判断在 8 处出现」。ADR-ARCH-425 修了三处
（`usePeriodReport` / `useUsageDetails` / `useEntityDashboard`），这轮把剩下的找齐：

- `usePeerLive.ts`：`typeof cause === 'string' ? cause : t('peer.liveReadFailed')`
  ——正是 `errorText` 语义（string 优先、否则兜底）；
- `features/gateway/ui.tsx`：`typeof cause === 'string' ? cause : errorText(cause, …)`
  ——**`errorText` 的展开写法**：外层已经判过 string，内层又判一遍，是同一函数被拆成两半。

**两处的语义差异都是改进**：
- 空串与纯空白不再当错误文本（`errorText` 会 `trim()`），此前 `usePeerLive` 会把 `''` 直接放进 UI；
- `Error('boom')` 现在能显示真实原因，此前 `usePeerLive` 会丢掉它改用兜底句。

**剩下两处刻意不动**：`utils/contracts/cloud.ts` 与 `utils/contracts/quota.ts` 各有一处手写——
契约层不 import i18n、不依赖 UI，刻意保持独立。`errorText.ts` 的注释已更新说明这个边界。

**验证**：`typecheck`、`lint`、`test:unit` 2,376、`test:frontend` 333 全绿。

## ADR-ARCH-427 APK 的 ZIP 中央目录解析只留一份：`apk-zip-entries.mjs`

**背景**：扫判据脚本自身的跨文件重复时发现 `extract-apk-dex.mjs` 与 `list-apk-entries.mjs`
各自实现了一遍 **ZIP 中央目录解析**——EOCD 定位 + 条目遍历，10 行逐字相同。

**为什么这类重复比业务代码更危险**：这是**二进制格式解析**。两份漂开时不会报错，
只会静默读错条目（偏移错一个字节就读到别的字段）。而这两个脚本的用途正是
「核对编译进包的实际配置值」与「核对产物完整性」——**读错等于核对失效**，
而核对失效不会有人知道。

**做法**：抽出 `scripts/apk-zip-entries.mjs`（60 行），导出 `readApkEntries(file)`；
两个脚本改为遍历它。`list-apk-entries` 45 → 23 行，`extract-apk-dex` 44 → 19 行。

**功能等价的实证**：用仓库里真实的 `app-debug.apk`（1199 个条目）跑新旧两版，
分组与字节数**逐字一致**（`entries=1199  compressed=21.16 MB` 与全部 26 组明细）。
过程中发现我把 `entries` 显示成了组数（26）而非条目数（1199），已按旧版行为改回。

**顺带补上一个原有疏漏**：`list-apk-entries` 原本读了解出 `method` 却不用（压缩方式），
共享模块里把它用在 `data` 上（存原样 / deflate 要 `inflateRaw`），语义更完整。

**验证**：`check:architecture` 通过（新脚本已登记进 `scripts.md` 的权威集合——
判据立刻报出 `script-undocumented`，说明这条门禁有效）。

## ADR-ARCH-428 `--flag value` 解析只留一份：`parse-flag-pairs.mjs`

**背景**：`check-public-rc-readiness.mjs`（发布前置判据，阻断性）与 `release-lineage.mjs`
（发布血统）各自实现了一遍**逐字相同的 9 行** `--flag value` 解析。

**为什么值得收**：两处都在**发布流水线**上。行为漂开时不会有测试失败，
只会在某次发版时参数被静默读错——而发版参数读错（channel / platform / current）
的后果是发到错误的通道或对着错误的上一版。

**做法**：抽出 `scripts/parse-flag-pairs.mjs`（27 行），导出 `parseFlagPairs(args)`；
两处各自保留自己的返回形状——`release-lineage` 的 `parseArgs` 直接返回 Map，
`check-public-rc-readiness` 的 `parseReleaseArgs` 再取 `{channel, platform}`
（后者是**导出并被测试覆盖**的公开契约，不能改形状）。

**验证**：`test:release-readiness` 12 条、`release-lineage.test.mjs` 4 条全绿
（含 `parseReleaseArgs` 对非法参数的 `assert.throws` 三条）。

## ADR-ARCH-429 判据脚本的目录遍历收进 `collect-files.mjs`（先迁 `check-hardcoded-copy`）

**背景**：目录遍历在判据脚本里出现 **19 次**——`check-architecture.mjs` 10 处、
`check-hardcoded-copy.mjs` 5 处、`check-effective-tokens.mjs` 1 处。
各处差异只有三件事：跳过哪些目录、要哪些文件、返回绝对还是相对路径。

**为什么值得收**：判据脚本本身就是「可执行架构」的一部分——**它写错时不会有人发现**，
门禁只会静默少扫文件。「跳过哪些目录」这类决定散在 19 处时，
改错一处就会让那条判据的覆盖面悄悄缩小，而没有任何信号。

**做法**：抽出 `scripts/collect-files.mjs`（56 行），导出参数化的 `collectFiles(root, options)`：
`accept`（文件名过滤）、`skipDir`（默认跳 `node_modules` 与点开头）、`relative` / `relativeBase`、
`tolerant`（读不到目录时静默返回——判据不该因缺目录而崩）。

**这轮只迁 `check-hardcoded-copy` 的 4 处**（第 5 处是 TypeScript AST 遍历，不是目录遍历）：
净删 29 行（55 删 / 26 增），**计数与迁移前完全一致**（桌面 434 条 / 20 文件、安卓 116 条 / 22 文件），
`test:copy` 14 条全绿。

**`check-architecture.mjs` 的 10 处留待下轮**：它的遍历与判据逻辑耦合更深
（多处要在遍历中做 `path.relative` 与分层判定），且它是 39 条判据的宿主——
一次改 10 处风险高于收益。分批做，每批用「计数不变」验证。

## ADR-ARCH-430 `check-architecture` 的目录遍历不迁：失败的一次尝试与真实约束

**背景**：ADR-ARCH-429 抽出 `collect-files.mjs` 并迁了 `check-hardcoded-copy` 的 4 处，
当时判断 `check-architecture.mjs` 的 10 处「耦合更深，留待下轮」。这一轮试了，**失败了**。

**做法与结果**：先建立行为基线（`--json` 输出 + 90 条自测），然后迁 4 处纯收集型的
（`collectSourceFiles` / `collectTestFiles` / `collectRustFiles` / `findLatencyPrecisionDrift`）。
判据立刻报出**大量违规**（env-stale 3 条、unanchored-slice 2 条、还有一整串源文件路径）。
已整体回退，基线恢复逐字一致。

**根因**：我误判了扫描起点。`collectRustFiles` 原先从 `root` 起递归（靠 `skipDir` 排除
`node_modules` / 点开头 / `target`），我改成了从 `src-tauri/src` 起——**扫描范围变了**。
另外 `collectSourceFiles` 的返回值要喂给 `toRepoPath`（需要绝对路径），
我第一次没核对这个契约。

**真正的约束（比「耦合更深」更准确）**：
1. **扫描起点是判据语义的一部分**。`collectRustFiles` 从 `root` 起、
   `collectSourceFiles` 从 `src` 起——两者的 `skipDir` 承担了不同的排除责任。
   统一成「都从某个子目录起」会改变覆盖面，而覆盖面就是判据的有效性；
2. **返回值形态是契约**。`collect*` 的结果要喂给 `toRepoPath` / `buildGraph` / `resolveLocalImports`，
   它们都按绝对路径工作。

**结论：不迁**。三处 `collect*` 各自保留——它们的差异（起点、排除规则、返回形态）
是**判据语义**，不是重复。`collect-files.mjs` 只服务 `check-hardcoded-copy` 那类
「从固定子目录收集、返回绝对路径」的简单场景。

**教训（与 ADR-ARCH-429 的「分批做」互补）**：**行为基线要在动手前建立**。
这次有基线（`--json` + 90 条自测），所以失败立刻可见且能干净回退；
如果先改再验证，7 条红要逐个排查「是迁移错了还是判据本来就红」。
另外**「耦合更深」是模糊判断**——真正该问的是「这几处的差异是实现细节还是语义」。

## ADR-ARCH-431 迁 `check-effective-tokens` 的遍历，并记下 `relativeBase` 的坑

**背景**：ADR-ARCH-430 的失败让这轮先建行为基线（判据输出 + 5 条自测），再动 `check-effective-tokens.mjs`
里那处目录遍历——它与 `collect-files.mjs` 语义完全匹配（从 `src` 起、`.tsx?`、返回相对路径）。

**第一次尝试失败（基线立刻抓到）**：判据报 `ENOENT …/src/App.tsx` 路径翻倍。
根因是 `collect-files.mjs` 的 `relativeBase` **默认是传入的起始目录**（这里是 `src` 的绝对路径），
于是返回 `App.tsx` 而非 `src/App.tsx`，调用方 `path.join(root, relative)` 再拼一次就翻倍。

**做法**：显式传 `relative: true, relativeBase: root`；并在 `collect-files.mjs` 的 JSDoc 里
写明「要相对仓库根时必须显式传」，把这个坑留给下一个人。

**验证**：判据输出**逐字不变**（「有效 Token 口径判据通过：加法只出现在 src/types.ts。」），
5 条自测全绿，`check:architecture` 通过。

**与 ADR-ARCH-430 的对照（同一个模块，两种结果）**：
- 430 失败：迁移改变了**扫描范围**（`root` 起 → `src-tauri/src` 起），那是判据语义；
- 431 成功：迁移只换了**遍历的实现**，起点、过滤与返回形态都保持。

**判据**：**能不能迁，看「差异是实现细节还是语义」**。实现细节（怎么递归、怎么容错）可以收；
语义（从哪起、跳过什么、返回什么形态）不能动——而后者恰恰是判据的有效性所在。

## ADR-ARCH-432 两个行为分析 hook 的竞态保护并进 `beginRequest` / `isCurrentRequest`

**背景**：9 个 hook 用 `utils/contracts/statsQuery.ts` 的 `beginRequest` / `invalidateRequest` /
`isCurrentRequest` 做请求竞态保护，但 `useBehaviorAnalysis` 与 `useBehaviorAnalysisSession`
**各自手写了一遍**：`++requestId.current` / `id !== requestId.current` / `id === requestId.current`。

**语义完全对应**：
- `++ref.current` → `beginRequest(ref)`（返回新 id）；
- `ref.current += 1`（不取值）→ `invalidateRequest(ref)`；
- `id !== ref.current` → `!isCurrentRequest(ref, id)`；
- `id === ref.current` → `isCurrentRequest(ref, id)`。

**做法**：两个 hook 的 11 处手写全部换成权威实现（`useBehaviorAnalysis` 5 处、
`useBehaviorAnalysisSession` 6 处）。

**为什么这值得收**：竞态保护写错的后果是**旧响应覆盖新响应**——用户看到过期数据，
而这种 bug 只在快速切换时出现、且不报错。9 处用权威实现、2 处手写时，
「加一处保护该用哪个」这个问题没有唯一答案。

**验证**：`typecheck`、`lint`、`test:unit` 2,376（与基线一致）、`test:frontend` 333 全绿；
两个 hook 的专项测试 33 + 18 条通过。

## ADR-ARCH-433 竞态保护全部收进 `beginRequest` / `invalidateRequest` / `isCurrentRequest`

**背景**：ADR-ARCH-432 迁了两个行为分析 hook。这轮扫完剩下的手写竞态保护，共 3 个文件：

- `useSettings.ts`（4 处）：`++pricesRequestId.current` 与比较；
- `useBudget.ts`（2 处）：卸载清理里的 `loadId.current += 1`（它已 import 权威实现，只差这两处）；
- `ScanStartupSection.tsx`（4 处）：`++requestIdRef.current`、比较、卸载清理。

**语义对应**：`++ref.current` → `beginRequest(ref)`；`ref.current += 1`（卸载清理里，
让在途请求的结果失效）→ `invalidateRequest(ref)`；比较 → `isCurrentRequest(ref, id)`。

**一处刻意不动**：`useQuota.ts` 的 `quotaLoadCount.current += 1`——它是**计数器**
（记录发起过几次加载），不是竞态保护；该文件另有 `beginRequest(quotaRequestId)`。

**契约断言跟着迁移**：`frontend-contracts` 有一条锚在 `++pricesRequestId.current` 上，
它守的是「读表前先清空错误」这个**行为**，不是「用 ++ 自增」这个**写法**。锚点改为
`beginRequest(pricesRequestId)` 并写明理由。

**验证**：`typecheck`、`lint`、`test:unit` 2,376、`test:frontend` 333 全绿。

**还剩的手写**：`LiveWallpaperView` / `WidgetView` / `LocalBackupCard` 三处用 `generation.current`——
它们的形态与权威实现一致，留待下一批（这三处都在组件里，与 hook 的清理时机耦合）。

## ADR-ARCH-434 三处组件级竞态保护收进权威实现，竞态保护至此全部统一

**背景**：ADR-ARCH-433 迁完 hook 层，留下三处组件级手写：`LiveWallpaperView`、
`WidgetView`、`LocalBackupCard`（都用 `generation.current`）。

**做法**：
- `LiveWallpaperView`：`++generation.current` → `beginRequest(generation)`，比较 → `isCurrentRequest`，
  卸载清理的 `+= 1` → `invalidateRequest`；
- `WidgetView`：同上（3 处）；
- `LocalBackupCard`：**只读当前值**（`const generation = restoreGeneration.current`，不自增）
  + 比较 + 卸载清理失效——它不需要 `beginRequest`，只用 `isCurrentRequest` / `invalidateRequest`。

**至此全仓的竞态保护只有一种写法**：`beginRequest` / `invalidateRequest` / `isCurrentRequest`。
唯一剩下的是 `useQuota.ts` 的 `quotaLoadCount.current += 1`——它是**计数器**
（记录发起过几次加载），不是竞态保护，刻意保留。

**验证**：`typecheck`、`lint`、`test:unit` 2,376（与基线一致）、`test:frontend` 333、
`test:e2e` 632 passed / 0 failed。

## ADR-ARCH-435 锁解毒收进 `poisoned_lock`：注释声称已收拢、实际散在 103 处

**背景**：`gateway/mod.rs` 的 `lock` 函数注释写着「这段实现曾在 `probe`、`routing`、
`routing_health` 各写一份；它定义的是**网关的锁语义**，所以归到模块根」。
扫全仓后发现**注释与实际不符**：`lock().unwrap_or_else(|poisoned| poisoned.into_inner())`
这段写法在 **30 多个文件里出现 103 处**（95 个 `Mutex`、8 个 `RwLock`）——收拢只做了一处。

**这正是任务池警告的那类熵**：「注释说做了、实际没做」。读注释的人会以为已有权威实现，
于是继续在别处手写。

**为什么值得统一**：解毒的语义是「锁住的数据仍然可读」，它不该在某些地方 panic、
在另一些地方继续。一处改成 `expect` 就可能让某个后台任务在锁中毒时整体崩掉，
而中毒本身往往只是「上一次 panic 留下的数据」——那数据通常还是可用的。

**做法**：新增 `src-tauri/src/poisoned_lock.rs`（26 行），导出 `lock` / `read` / `write` 三个函数；
本轮迁 `gateway` 模块的 **23 处**（`mod.rs` 17、`routing.rs` 3、`ledger.rs` 6 中的全部）。

**验证**：`cargo fmt --check`、`clippy --all-targets -- -D warnings`（0 警告）、
`cargo test -- --test-threads=1` 1,763 + 5 + 267 全绿。

**剩余 80 处留待后续批次**：分布在 `commands/mod.rs`（19）、`alert_webhook`（10）等 30 个文件。
分批做，每批跑全量测试——`poisoned_lock` 的三个函数已就位，后续只是机械替换。

## ADR-ARCH-436 锁解毒迁完 75 处，剩余 14 处是三类「不该迁或未匹配」

**背景**：ADR-ARCH-435 建了 `poisoned_lock.rs` 并迁了 `gateway` 模块的 23 处。这轮把剩余 80 处
按形态分三批迁完（`unwrap_or_else` 形态、`match Ok/Err` 形态、函数调用表达式形态）。

**迁移过程踩到的四个坑（都用 clippy/编译逐个定位）**：
1. **`&` 该不该去**：clippy 的 `needless_borrow` 指出裸标识符与函数调用的 `&` 多余。
   我先用正则批量去 `&`，结果把 `&LATEST` / `&state` 这类**必须保留**的也去了（编译报
   `expected &Mutex<_>, found Mutex<…>`）——**批量改完必须让编译器逐个指出，而不是自己猜**；
2. **`#[cfg(not(target_os = "macos"))]` 块**：`widget_window.rs` 的使用点在 Windows/Linux 分支里，
   本机是 macOS 时不编译，于是 `use` 成了未使用。给 import 加同一 cfg 条件；
3. **`tests/quota_parser.rs` 的双份清单**：它用 `#[path]` 编译生产源文件，那套编译里没有
   `poisoned_lock` 模块。任务池「工具链遗留」条目写着「新模块必须同步登记」——照做，登记进去；
4. **正则覆盖不到闭包**：`get_or_init(|| Mutex::new(…))` 这类表达式没被匹配，留在原地。

**剩余 14 处刻意保留或未匹配**：
- `content_sampling.rs` 的 `lock`：解毒后**还要重置状态**（`configuration = default()`、
  `revoke_tickets()`），不是纯取值——语义不同，不该迁；
- `quota/mod.rs` 的 `Condvar::wait`：`wait()` 的 `Err(poisoned)` 是**等待被唤醒时中毒**，
  不是锁获取——语义不同；
- `get_or_init(|| …)` 形态 11 处：正则未覆盖闭包表达式，可后续手工迁。

**验证**：`clippy --all-targets -- -D warnings` **0 error**、`cargo fmt --check`、
`cargo test -- --test-threads=1` 1,763 + 5 + 267（与基线逐字一致）。

## ADR-ARCH-437 锁解毒全部收完：剩 3 处是语义不同，不是遗漏

**背景**：ADR-ARCH-436 迁了 75 处，剩 14 处。这轮把其中的 `get_or_init(|| …)` 形态
（11 处）逐个迁完——**正则覆盖不到闭包表达式**，所以改成按文件精确替换（数量小，不需要正则）。

**做法**：`X.get_or_init(|| …).lock().unwrap_or_else(|p| p.into_inner())` →
`poisoned_lock::lock(X.get_or_init(|| …))`。覆盖 `quota_sync/local_state`（2）、
`project_index`、`settings`、`alert_webhook`（2）、`quota/antigravity`、`quota/mod`、`quota/custom`。

**至此全仓的锁解毒只有一种写法**。剩下 3 处是**语义不同**，不是遗漏：

| 位置 | 为什么不同 |
|---|---|
| `gateway/content_sampling.rs` 的 `lock()` | 解毒后**还要重置状态**（`configuration = default()`、`revoke_tickets()`、写错误标记）——它不是「取值」，是「取值 + 复位」 |
| `quota/mod.rs` 与 `scanner/runner.rs` 的 `Condvar::wait` | `wait()` 的 `Err(poisoned)` 是**等待被唤醒时中毒**，不是锁获取失败——`poisoned_lock` 的三个函数都不覆盖这个语义 |

**判据（这轮的收获）**：**「同一个 `poisoned.into_inner()` 字面量」不等于同一个语义**。
判断依据是「中毒之后做什么」：只取值 → 收进 `poisoned_lock`；
取值后还要复位 → 那段逻辑本身就是该模块的职责；等待唤醒 → 是 Condvar 的语义。

**验证**：`clippy --all-targets -- -D warnings` 0 error、`cargo fmt --check`、
`cargo test -- --test-threads=1` 1,763 + 5 + 267（与基线逐字一致）。

## ADR-ARCH-438 读价格表出处只留一处：`readPriceTableStatus`

**背景**：「调 `get_price_table_status` → `parsePriceTableStatus` 校验 → 失败给 null」
这三步在 `useSettings`、`CostHelpButton`、`PriceTableStatusRow` **各写一遍**。

**为什么值得收**：三处都是「出处读不到就不显示」，但三份判断各自独立——
某一处忘了 catch 或忘了校验，用户就会看到 `undefined` 或一个形状不对的对象，
而那种错误只在「后端暂时不可用」时出现，平时测不到。

**做法**：`utils/priceTableStatus.ts` 加 `readPriceTableStatus()`（`try` 里调命令 + 校验，
`catch` 给 null）；三处调用点改为调它。

**一处不能一起收**：`PriceTableStatusRow` 里还有 `check_price_table_update` 与
`set_price_table_auto_update` 两个命令，它们各自返回状态、**失败时保持原值**（不是给 null），
语义不同——那两处继续用 `parsePriceTableStatus`。

**验证**：`typecheck`、`lint`、`test:unit` 2,376、`test:frontend` 333 全绿。

## ADR-ARCH-439 第 40 条判据：安卓资源键在同语言内必须唯一

**背景**：现有判据管「中英成对」（两个目录的键集合一致）与「资源必须被引用」，
但**不查同一个 `values*/` 目录里的键是否重复**。实测 1,327 个键零重复——
也就是说这条不变量一直靠人守，机器没管。

**为什么这条必须有判据**：Android 的资源键在同语言内必须唯一。同名键出现两次时，
aapt 的行为取决于工具链版本（报错，或**后者静默覆盖前者**）——
而「中英成对」那条判据在两边都写两遍时照样通过。典型来源是复制粘贴一个 `<string>` 忘了改名，
后果是**用户看到哪一句取决于构建顺序**。

**做法**：`findAndroidDuplicateResourceKeys` 扫所有 `values*/` 目录，
对 `<string>` / `<plurals>` / `<string-array>` 三类键按目录分组查重。
**跨语言同名是要求（中英成对），不算重复**——只核同目录内。

**验证**：`check-architecture.test.mjs` 92 条全绿；负向验证（把 `app_name` 复制一份）
门禁立刻报出 `res/values 里资源键 app_name 定义了两次`，恢复后干净。

## ADR-ARCH-440 两处「已有机器守、不必加判据」与一处需要产品判断的重复

**背景**：ADR-ARCH-439 给安卓资源键唯一性加了判据。这轮用同样思路查了三个相邻面。

**一、前端 i18n 词表的键唯一性——已有机器守，不必加判据**。实测 `zh.ts` / `en.ts` 各 3,959 个键
零重复。负向验证（复制一个键）证明 **`tsc` 已经报 TS1117「An object literal cannot have
multiple properties with the same name」**，而 `typecheck` 在门禁里。所以这条不变量已经有机器守，
加判据是重复。

**二、ESLint 为什么不开 `no-dupe-keys`**：`eslint.config.js` 的注释写明它只做一件事
（让 react-hooks 两条规则真正生效），并明确「风格类规则、`no-unused-vars` 之类一概不开」。
**尊重这份克制**——词表键唯一已由 `tsc` 覆盖，不需要在 ESLint 里再开一条。

**三、Rust 侧 33 条跨文件重复的中文消息（73 处）——需要产品判断，不强行统一**。
按重复次数排序的代表性条目：

| 消息 | 出现文件 | 性质 |
|---|---|---|
| 「有效 Token」 | `lockscreen.rs`/`mod.rs`/`panels.rs`/`usage_anomaly.rs` | **指标名**，与前端 18 个键同源 |
| 「读取云端登录信息失败」 | `budget_publish`/`routing_publish`/`mod.rs` | 同一操作的错误文案 |
| 「找不到用户主目录。」 | `agents.rs`/网关配置/本机导入三处 | 三个模块各自发现同一事实 |
| 「凭据读取繁忙，请稍后重试。」 | `health`/`routing_health`/`server` | 同一重试提示 |

**为什么不当场统一**：
- 「有效 Token」与前端那 18 个键是同一个问题（任务池已有条目，写明「先要有人决定哪些位置
  属于同一个指标名」）；
- 其余几条虽然字面相同，但**是否同一语义需要人判断**：三个模块各自「找不到用户主目录」时，
  用户看到的上下文不同（Agent 配置 vs 网关配置 vs 导入），统一成一句可能丢掉有用信息；
- 收益是「改一处文案少动几个文件」，代价是「把三个模块的独立判断压成一个」——
  这正是守则警告的「为了形式统一而合并语义不同的概念」。

**结论**：记入任务池，等产品对「哪些消息是同一语义」拍板。

## ADR-ARCH-441 阻塞任务封装只留一份：`blocking_task::run_blocking`

**背景**：`project_index::run_blocking` 与 `local_backup::blocking` 各自实现了**逐字相同的三行**：
```rust
tauri::async_runtime::spawn_blocking(job).await.map_err(|_| <文案>)?
```
差异只有 `JoinError` 映射成的文案：前者给**稳定错误码** `project_index_task_failed`
（调用方按码分支），后者给**带原文**的 `备份任务异常结束：{error}`（给用户看）。

**为什么值得收**：「异步任务 panic 或被取消」这件事只有一个答案——它不是业务失败，
是**基础设施层失败**。两处各写一遍时，改错其中一处不会有人发现；
而且 `spawn_blocking` 的返回类型是 `tauri::Error`（不是 `tokio::task::JoinError`），
这个细节在两处各写一遍时更容易写错。

**做法**：新增 `src-tauri/src/blocking_task.rs`，导出 `run_blocking(job, join_error)`；
两个模块的封装改为委托，各自传入自己的文案闭包（**文案差异是有意的**，不是重复）。

**验证**：`clippy --all-targets -- -D warnings` 0 error、`cargo fmt --check`、
`cargo test -- --test-threads=1` 1,763 + 5 + 267 全绿；新模块登记进架构地图（判据立刻要求）。

**顺带确认不统一的一处**：73 处 `spawn_blocking` 里只有 4 处显式映射 `JoinError`，
其余用 `?` 或 `unwrap`——那 4 处的文案描述的是**各自不同的任务**（钥匙串、登录状态、项目索引），
不是同一语义，不合并。

## ADR-ARCH-442 缓存键的构造只留一处：`dashboardCacheKeyOf`

**背景**：`CalendarHeatmapRequestKey.cacheKey()` 与 `DashboardRequestKey.cacheKey()`
各写了一份**逐字相同**的五参数调用（`DashboardCacheKey.from(userId, query, timezoneId, entity)`）。

**为什么值得收**：两个请求键是不同的类型（前者多一个 `sourceQuery`），
但「缓存键由这四个字段决定」是**同一件事**。缓存键一旦漂开，同一个响应会被当成两份
（或读不到），而读不到只会表现为「偶发重新加载」——不报错、不明显。

**做法**：`DashboardCache.kt` 加 `dashboardCacheKeyOf(userId, query, timezoneId, entity)`；
两处 `cacheKey()` 改为调它。

**没有一起收的**：`WidgetStateRepository` 与 `WidgetRefreshWriter` 也调 `DashboardCacheKey.from`，
但它们**没有自己的 `cacheKey()` 方法**——那是直接用 API，不是重复实现。

**验证**：`testDebugUnitTest` 986 条、`lintDebug` 通过。

## ADR-ARCH-443 系统栏图标深浅只留一处：`SystemBarsForAppearance`

**背景**：`MainActivity` 与 `WidgetConfigureActivity` 的 `setContent` 里各写了一份**逐字相同**的七行：
取 `LocalView.current`，在 `SideEffect` 里按 `appearance != LedgerAppearance.Dark` 设
`isAppearanceLightStatusBars` 与 `isAppearanceLightNavigationBars`。

**为什么值得收**：两个 Activity 都调 `enableEdgeToEdge()`，系统栏是**画在应用内容之上**的，
图标深浅与主题不匹配时用户看到的是「深色主题上叠着浅色图标」——不报错、不崩溃，
只是看不清。改错其中一处（比如只调状态栏忘了导航栏）不会有任何测试红。

**做法**：`LedgerMaterialTheme.kt` 加 `internal fun SystemBarsForAppearance(window, appearance)`；
两个 Activity 改为调它，各自删掉 `SideEffect` / `LocalView` / `WindowCompat` 三个 import。
`window` 仍由调用方传：`LocalView.current.context` 在 Compose 里不保证是 Activity，
在主题内部猜会引入一个比重复更糟的隐性依赖。

**没有一起收的**：`LowPowerDisplayScreen.kt` 也 import `WindowCompat`，但它只是**读取** controller
（`val controller = activity?.let { … }`），语义不同，不合并。

**验证**：`compileDebugKotlin`、`testDebugUnitTest` 986 条、`lintDebug` 通过；
全仓 `isAppearanceLightStatusBars` 只剩权威实现一处。

## ADR-ARCH-444 新请求的加载态判定只留一处：`loadingModeForNewRequest`

**背景**：「开启一次新加载」时该显示骨架屏还是「旧数据 + 刷新指示」——
`if (it.visibleData == null) InitialLoad else Refreshing` 连同 `error = null`、
`loadingMore = false`、`paginationError = null` 这四个字段的复位，
在 `DashboardViewModel` 写了 6 处、在 `DashboardStatsCoordinator` 写了 1 处，逐字相同。

**为什么值得收**：判错不会报错，只会让已有数据被骨架屏顶掉
（或反过来，该转圈时一片空白）。7 处里漏改一处，测试不会红。

**做法**：`DashboardUiState.kt` 在 `DashboardLoadingMode` 旁加
`internal fun loadingModeForNewRequest(hasVisibleData: Boolean)`；7 处改为调它。
放在枚举旁而不是某个状态类里，是因为这段判断跨了两个类型
（`DashboardUiState` 与协调器的 `StatsSubState`），它本身与字段归属无关。

**没有一起收的**：`restoreGlobalQueryFromDayReview` 里的 `val mode = if (source != null) …`
判的是「有没有日视图快照」而不是「有没有可见数据」，语义不同；
那处还连带 `data` / `cachedData` / `lastUpdatedEpochMillis` 的复位，不是同一组字段。

**验证**：`compileDebugKotlin`、`testDebugUnitTest` 986 条（与基线一致）、`lintDebug` 通过；
全仓已无 `loadingMode = if (it.visibleData` 字面写法。

## ADR-ARCH-445 ambient 容器的填充策略只留一处：`ambientContainerFill`

**背景**：`V2AmbientMetricTriple`（`V2AmbientComponents.kt`）与 `V2AmbientQuotaRow`
（`V2AmbientQuotaComponents.kt`）各写了一份**逐字相同**的七行：`val shape = RoundedCornerShape(profile.cornerRadiusDp.dp)`
加 `modifier.clip(shape).then(if (fillPolicy == Outline) border(…) else background(palette.surface))`。

**为什么值得收**：这段是「墨水屏不许用实心填充」这条物理约束（REQ-ANDROID-04）在容器上的落点。
写错不会报错、不会有单测红，只会在 1bit 屏上渲染出一片糊掉的色块；
而两个文件里各写一遍时，改对一处、漏掉另一处是最可能的结局。

**做法**：`V2AmbientComponents.kt` 末尾加 `internal fun Modifier.ambientContainerFill(profile, palette)`；
两处改为 `.ambientContainerFill(profile, palette)`，各自删掉只服务这一块的 `val shape`。

**放在哪**：`AmbientMode.kt` 是 `FillPolicy` 与 `AmbientRenderProfile` 的权威所在，
但它开头明确写了「刻意不依赖 Compose 或 Android」（好让渲染策略能在 JVM 单测里穷举验证），
而这个扩展需要 `Modifier` 与 `RoundedCornerShape`——所以放回 ambient UI 包，不破坏那层无依赖约定。

**没有一起收的**：`V2AmbientComponents` 第 809 行与 `V2AmbientQuotaComponents` 第 684 行的
`clip`/`background`/`border` 是**另外两套画法**（字标徽章固定透明底 + 按 `isEInk` 变描边粗细；
额度条固定表面底 + 固定描边），既不按 `fillPolicy` 分支，也不共用 `shape` 变量。合并会引入新分支。

**验证**：`compileDebugKotlin`、`testDebugUnitTest` 986 条（与基线一致）、`lintDebug` 通过；
`validateDebugScreenshotTest` 344 项中 ambient 相关全绿——另有 10 条 `Share*` 海报截图失败
**在未改动的干净提交上同样复现**（已用 stash 对照验证），是既有基线失败，与本次改动无关。

## ADR-ARCH-446 口径切换开关只留一个声明：composable 版 `tokenModeToggle`

**背景**：`tokenModeToggle` 有 4 个参数完全由 `current` 与 `Resources` 推出——
`current.renderLabel(res)`、`nextTokenDisplayMode(current).renderLabel(res)`、
`ResourceTextLookup(res)`——而这四个表达式在 **11 个调用点**各写了一遍
（`V2AmbientComponents`、`V2AmbientGlance`、`V2AmbientPulse`、`V2AmbientLedger` ×2、
`V2WidgetPreviewCard` ×2、`V2SourcesSection`、`V2TrendSection`、`V2HeroCard`、`V2SegmentedControls`）。

**为什么值得收**：这四个表达式决定读屏念的是哪个口径。少写或写错一处（例如标签用错模式）
不会有任何测试红，只会在 TalkBack 里念错当前口径——而那正是这个开关存在的意义。
11 处里要改一次措辞或加一个参数，得同步改 11 个文件。

**第一版做法（被契约否决）**：先加了 `@Composable` 包装版、底层 Modifier 扩展原样保留。
`test:frontend` 立刻红——契约 94 断言「`Modifier.tokenModeToggle` 在 `ui/**` 里**恰好声明一次**」，
两份声明直接违反。**这条契约是对的**：它守的正是「同一语义只有一个实现」。

**最终做法**：合并成**一个** `@Composable` 声明——语义逻辑（`toggleable` + `semantics` 的三个描述）
与取资源（`renderLabel` / `ResourceTextLookup`）写在一起；11 处调用点改为
`tokenModeToggle(current, onChange, resources, displayedValue)`，各处删掉不再使用的
`nextTokenDisplayMode` / `ResourceTextLookup` import（共 10 个）。

**ADR-ARCH-269 那条约束去哪了**：它当初让扩展「拿不到 `Resources`」，是为了不让写死的中文进到英文界面。
现在资源由调用方以参数传入、文案全在 `strings.xml`，那条约束已经由**「文案不写死」**满足，
不需要再靠「扩展拿不到资源」来保证。

**同步改了契约锚点（4 处）**：契约 92/94 里有 4 条断言锚在已被收拢掉的写法上
（`currentLabel = current.renderLabel(`、`current = tokenDisplayMode` 具名参数）。
它们守的**行为**约束没有变，仍然全部通过：`doesNotMatch(V2SegmentedToggle)`（Token 口径不长出分段按钮）、
`doesNotMatch(trendHero, V2TokenModeToggle)`（趋势卡不引入第二个开关）等。
改的是锚点，不是约束——**这一点必须写清楚，否则下一个人会以为契约被放宽了**。

**验证**：`compileDebugKotlin`、`testDebugUnitTest` 986 条（与基线一致）、`lintDebug` 通过；
`test:frontend` 333 项全绿（332 通过 + 1 跳过，与迁移前一致）；
`validateDebugScreenshotTest` 344 项 10 失败，失败清单与既有基线**逐条一致、无新增**。
## ADR-ARCH-447 协程取消异常只用一个 import：`kotlinx.coroutines`

**背景**：15 个文件 `catch (… CancellationException)`，其中 4 个（`CalendarHeatmapCoordinator`、
`DashboardStatsCoordinator`、`QuotaSyncCoordinator`、`SessionCoordinator`）import 的是
`java.util.concurrent.CancellationException`，另外 11 个 import 的是
`kotlinx.coroutines.CancellationException`。

**先核实是不是 bug**：两者是**同一个类型**。`kotlinx.coroutines` 里没有独立的
`CancellationException` 类（1.10.2 的 jar 里只有 `JobCancellationException` 与
`TimeoutCancellationException`），它是 `java.util.concurrent.CancellationException` 的
`typealias`——`javap kotlinx/coroutines/ExceptionsKt` 的签名直接返回
`java.util.concurrent.CancellationException`。所以这不是两套实现，是**同一类型的两种写法**。

**为什么仍要统一**：零行为风险（typealias 编译后完全等价），但它让读代码的人
以为这里有两种取消语义——「协程取消」与「线程池取消」的区别恰好是这类代码最容易搞错的地方。
统一成 `kotlinx.coroutines` 是因为 15 处全部在协程语境（`launch` / `withContext` / Worker）里，
而且 11 比 4 占多数。

**没有一起收的**：「读缓存时取消要重抛、其它异常当没有」这段 try/catch
（`cache.load(…)` 外面那三层）在两个协调器里逐字相同，但它的**后果不同**：
`DashboardStatsCoordinator` 之后要按 `shouldLoadCache` 决定用不用缓存，
`CalendarHeatmapCoordinator` 之后要转成 `CalendarHeatmapUiState`。
抽成「loadOrNull」会把两个不同的后续决策挤进同一个函数——那是新增耦合，不是去重。

**验证**：`compileDebugKotlin`、`testDebugUnitTest` 986 条（与基线一致）、`lintDebug` 通过；
全仓已无 `import java.util.concurrent.CancellationException`。

## ADR-ARCH-448 面积图路径只留一处：`buildSmoothAreaPath`

**背景**：`V2AmbientComponents`（摆件走势）与 `TrendChartCanvas`（看板走势）各写了一份
**逐字相同**的面积路径构造：`moveTo(first.x, bottom)` → `lineTo(first.x, first.y)` →
`addSmoothCurve(...)` → `lineTo(last.x, bottom)` → `close()`。

**为什么值得收**：闭合顺序一旦写错或漏掉 `close()`，填充区域会跑到曲线**上方**——
「图看起来在说相反的事」。它不会报错、不会有单测红，
只有截图回归能发现，而截图回归只在参考图被重录时才比对得上。

**做法**：`LedgerChartCurves.kt` 加 `internal fun buildSmoothAreaPath(points, baselineY, tension, minY, maxY)`；
两处改为调它。放在这个文件是因为它已经是曲线数学的权威来源：
面积路径与 `addSmoothCurve` 必须用同一套单调三次插值，分开写就可能一个传 `tension` 一个不传。

**没有一起收的**：两处的**填充决策**不同且都留在调用方——
摆件是 `stepped || !fillArea || currentPoints.isEmpty()`，看板是 `palette.isEInk || currentPoints.isEmpty()`；
墨水屏不填充是物理约束（REQ-ANDROID-04），不是重复。
`addSmoothCurve` 与 `Path` 的 import 也都保留：画线路径（不带面积）仍在用。

**验证**：`compileDebugKotlin`、`testDebugUnitTest` 986 条（与基线一致）、`lintDebug` 通过；
`validateDebugScreenshotTest` 344 项 10 失败，失败清单与 ADR-ARCH-445 记录的既有基线
**逐条一致、无新增**——摆件与看板两处走势图的截图全部通过，即视觉零变化。

## ADR-ARCH-449 跨零点清空时钟敏感数据只留一处：删掉 ViewModel 的冗余重置

**背景**：`onTriggerMidnightRefresh` 里，`DashboardViewModel` 先调
`statsCoordinator.invalidateClockSensitiveData()`，紧接着又手写一遍
`mutableUiState.update { it.copy(data = null, cachedData = null, loadingMode = InitialLoad,
error = null, lastUpdatedEpochMillis = null, showingCachedData = false) }`——
与协调器 `_statsState` 里那段逐字相同（只多一个 `contentIdentity = null`）。

**为什么是删除而不是抽公共函数**：这两段作用于**两个不同的状态对象**
（`DashboardUiState` 与 `StatsSubState`），抽公共函数要引入跨类型的耦合。
而真正的问题是——**VM 那段本来就是冗余的**：VM 在 `init` 里 `collect` 协调器的 `statsState`
并把 `data`/`cachedData`/`loadingMode`/`error`/`lastUpdatedEpochMillis`/`showingCachedData`
六个字段覆盖到 `uiState`。协调器一改，`StateFlow` 立刻推新值，VM 自己再写一遍是**多写一次**。

**证据**：同一个 VM 里另两处 `invalidateClockSensitiveData()` 调用
（`onForeground` 的日期/时区变化分支、`onClockChanged`）**都只调协调器、不手写重置**。
三处行为一致才是正确的，那一处是历史遗留。

**做法**：删掉 VM 的手写重置（-11 行），只留 `statsCoordinator.invalidateClockSensitiveData()`。
按 Deletion Test：删掉这一层后复杂性没有扩散——`collect` 已经承担了同步。

**验证**：`compileDebugKotlin`、`testDebugUnitTest` 986 条（与基线一致）、`lintDebug` 通过。

## ADR-ARCH-450 删掉两处描述已不存在代码的注释：`_cmd` 包装与壁纸 `dead_code`

**背景**：`commands/mod.rs` 里找到两处**注释与代码不符**的地方。

**第一处**——文件头「Tauri command wrappers」注释写着：
「每个前端调用的命令都有一个兄弟 `#[tauri::command] xxx_cmd` 包装，从 `tauri::State` 解析
`AppContext` 后转给内部版本」。实测**全仓 `fn *_cmd` 为 0 处**：46 个命令**自己就是薄转发层**，
直接调同名的 `xxx_impl`，没有第二层包装。读的人会去找一个找不到的函数。

**第二处**——`update_wallpaper_impl` 标着 `#[allow(dead_code)]`，注释说
「为已移除的 eframe 路径保留，Tauri 命令经 `update_wallpaper_cmd` 走 `perform_wallpaper_update`，
不算死代码、只是不再接线」。两件事都是错的：`update_wallpaper_cmd` 不存在，
而这个函数**有真实调用方**——`save_settings` 的 macOS 分支在用户改完壁纸设置后调它应用一次。

**为什么按「唯一真相来源」处理**：注释是**关于代码的事实**的来源之一。
它撒谎时，代价不只是多读一遍——`#[allow(dead_code)]` 会让下一个人以为可以删，
删掉之后「保存壁纸设置后不再应用壁纸」，而那是一个只在 macOS 上出现、
单测覆盖不到的行为。

**做法**：两处注释改成对真实架构的描述；`update_wallpaper_impl` 去掉 `#[allow(dead_code)]`
（它本来就不该有）。**只改注释与标注，不动行为**。

**顺带全仓扫了一遍**：写了个一次性脚本找「标了 `#[allow(dead_code)]` 但实际有引用」的函数——
**0 处**，说明这两处是孤例，不是系统性问题。
另找「注释提到但代码里不存在的标识符」，12 处里 10 处是数据库 RPC 名
（`get_routing_snapshots_v1` 这类，定义在 Supabase 而非本仓），属误报。

**验证**：`cargo check --lib` 通过、`cargo clippy --all-targets -- -D warnings` 0 警告
（去掉 `#[allow(dead_code)]` 后仍无警告，印证它确实有调用方）。

## ADR-ARCH-451 带忙碌态的异步操作只留一处：`useBusyAction`

**背景**：**四张**设置卡片各写了一份几乎逐字相同的 `run`：
`LocalBackupCard`、`PeerSyncCard`、`DatabaseHealthCard`、`PeerSharedUsageCard`。
流程都是：进门前看 `busy`、置忙碌、清空 error（与 note）、跑任务、
出错转成给用户看的话、`finally` 复位忙碌。

**为什么值得收**：代价不是行数，是**几处行为会漂开**。比如有人给其中一处加上
「卸载后不再 setState」，其余几处不会跟着改——而那种问题只在快速切页时出现、不报错。

**做法**：新增 `src/hooks/useBusyAction.ts`，导出
`useBusyAction<Busy>({ isActive?, withNote? })`，返回 `{ busy, error, note, setError, setNote, run }`；
四张卡片改为调它。

**两个可选项对应真实差异，不是一刀切**：

- `isActive`（默认 `true`）：卡片当前是否可见/挂载。`LocalBackupCard` 与 `PeerSyncCard`
  有这个概念（后者还额外清密码），另外两张没有。判定方式各自不同，所以由调用方传。
- `withNote`（默认 `true`）：是否需要一条成功提示。`DatabaseHealthCard` 只报错误、不报成功——
  多养一个永远为空的 `note` 会让人以为它有成功态。

**为什么 `setError` / `setNote` 一起导出**：任务体内部还要直接写它们
（`PeerSharedUsageCard` 的「拉到几条」、`LocalBackupCard` 的导出完成提示）。
只导出 `run` 会逼调用方再养一份 state——那就成了「收拢后又多一份」。

**为什么 `setBusy` 不导出**：四处都只在 `run` 内部用它，解构出来会触发 `TS6133`。
`busy` 导出是因为渲染要按它禁用按钮。

**踩过的坑（ESLint 抓到的）**：迁移后 `npm run lint` 红了两条
`vitest run` 2,376 条全绿（196 文件）、`check:architecture` 通过
（模块 243→244、依赖 1046→1049，新 hook 被正确识别为 hooks 层）。

## ADR-ARCH-452 最后 5 处 `String(cause)` 噪音改用 `userFacingErrorText`

**背景**：ADR-ARCH-425/426 把「`catch` 到的值怎么变成给用户看的话」收进 `utils/errorText.ts`，
并在注释里写明「两处混淆过一次（把 `[object Object]` 显示给用户）」。
但还剩 **5 处**漏网：`QuotaBalanceCard`（2）、`QuotaExperimentalPlansCard`（2）、
`ModelsDevImportDialog`（1），都是 `setError(String(reason))`。

**为什么是缺陷而非风格差异**：这 5 处的 `error` 都直接渲染给用户
（`{error && <p className="settings-error" role="alert">{error}</p>}`）。
`String(x)` 对非字符串/非 Error 值会产出 `[object Object]`、`"null"`、`"undefined"`——
正是 ADR-ARCH-425 修掉的那类噪音。`userFacingErrorText` 会给出兜底句
（`ui.actionFailedRetry`），用户至少看到一句能行动的话。

**做法**：5 处改用 `userFacingErrorText(cause)`。
**没有顺手改成 `useBusyAction`**：这两张卡片的忙碌态是 `busyId`（按条目 id 记录，
不是单一 action），且错误文案语义不同——合进去要么改 hook 接口、要么放弃「按条目 id」
这个能力，两者都会引入新的复杂度。错误转换这一件事先统一，忙碌态维持现状。

**验证**：`tsc --noEmit` 0 错误、`npm run lint` 通过、`test:frontend` 333 项全绿
（332 通过 + 1 跳过）、`vitest run` 2,376 条全绿（196 文件）。

## ADR-ARCH-453 集合成员切换只留一处：`toggleSetMember`

**背景**：`PeerSyncCard` 与 `PeerSharedUsageCard` 的勾选框各写了一份**逐字相同**的八行
`toggle`：复制一份 Set、在就删、不在就加。

**为什么值得收**：这段最容易写错的是**忘了复制**——直接 `current.add(id)` / `current.delete(id)`
会改到 React 持有的那一份，界面不刷新（React 靠引用变化判断重渲染）。
而这种 bug 的表现是「点了没反应」，没有任何测试会红。

**做法**：新增 `src/utils/toggleSetMember.ts`，导出
`toggleSetMember<T>(current: ReadonlySet<T>, member: T): Set<T>`；两处改为调它。
参数用 `ReadonlySet<T>` 是为了让「忘记复制」在类型层面就不可写。

**没有一起收的**：全仓另 20 处 `new Set(...)` 都是**构造**（常量集合、去重、订阅者列表），
不是切换成员，语义不同。

**验证**：`tsc --noEmit` 0 错误、`npm run lint` 通过、`test:frontend` 333 项全绿
（332 通过 + 1 跳过）、`vitest run` 2,376 条全绿、`check:architecture` 通过
（模块 244→245、依赖 1052→1054）。

## ADR-ARCH-454 三类告警的 `run_alerts` 与四处 `load_settings`：核实与不合并的理由

**背景**：扫 Rust 侧跨文件重复时找到两组形似的东西，逐个核实后结论都是**不合并**，理由写在这里，
免得下一个人再花一遍力气。

### 第一组：三类告警的 `run_alerts`（预算 / 用量异常 / 额度）

三处的骨架相同：`alert_state::run_round(...)` → `alert_delivery::deliver_alerts(...)` → 返回 planned。

**不合并**：三处各有**独立的状态文件、独立的锁、不同的字节上限**——
`budget_alert_state.json` / `usage_anomaly_alert_state.json` / `quota_alert_state.json`，
`EVALUATION_LOCK` 三把，`MAX_STATE_BYTES` 分别是 256K / 128K / 256K。
合并会强制三类提醒**共享一把锁和同一个上限**，额度提醒的评估会被预算提醒阻塞——
那是真实的隔离与性能损失，不是「更规整」。

ADR-ARCH-177 已经收拢了真正该收的那一层（**投递策略**：逐条发通知 + 无论成败都转 webhook）。
`run_alerts` 剩下的差异是各自的领域参数，不是重复的策略。

### 第二组：四处 `load_settings`

四处都是「读私有文件 → 解析 JSON → 兜底默认值」，骨架逐字相同。
`private_state::load_json` 的文档注释正是为这件事写的（「三套告警各自维护一份状态文件，写法逐字相同……
它是**一条策略**，不该有三份实现」）。

**核实结果**：那条注释描述的问题**已经解决了**——三套告警的 `load_state` 现在都走
`alert_state::run_round` → `private_state::load_json`，`load_json` 的调用方是 `alert_state.rs`。
注释说的是历史状态，但结论仍成立。

**剩下四处是设置文件，不合并**：它们读的是**用户设置**而非提醒状态，后处理各不相同——
预算要 `settings_from_value`（规则逐条解析，旧/新版本读不了的行各自丢弃）、
额度要 `QuotaAlertSettings::sanitized`、用量异常无后处理、webhook 要逐条 `filter_map`（新增的 kind 跳过而非致命）。
给 `load_json` 加「解析后映射」参数会让它从一条策略变成通用读取器，而四处里只有一处能直接受益。

**验证**：本批无代码改动，仅核实与记录。`cargo check --lib` 通过。

## ADR-ARCH-455 第 41 条判据：给用户看的错误文案不得直接 String(cause)

**背景**：ADR-ARCH-425/426 把「catch 到的 unknown 怎么变成给用户看的话」收进 utils/errorText.ts，
并在注释里写明「两处混淆过一次（把 [object Object] 显示给用户）」。
本轮 ADR-ARCH-452 又在 QuotaBalanceCard / QuotaExperimentalPlansCard / ModelsDevImportDialog
找到 **5 处漏网**的 setError(String(reason))。

**为什么立判据**：两批都是**逐处手改**，第二批仍漏了 5 处——说明靠人守不住。
而这个缺陷的表现是用户看到 [object Object] 或 null 字样，
只在特定错误路径出现，没有任何测试会红。

**做法**：新增 findRawErrorTextDrift，扫 src/** 的 .ts/.tsx（排除测试文件），
匹配 setError(String( / setMessage(String( / setNote(String(。

**只拦「显示给用户」那一类**：这三个 setter 的值会渲染到界面。
String(x) 用在 key、字符串拼接、日志、文件名上是对的，判据不该拦——
负向验证里 Good.tsx（key 拼接与模板串里嵌 String）确认不被误报。

**判据自己被另一条判据管着**：写完立刻被 findJudgeWithoutViolationFixture 拦下
（「这些判据的测试只跑真实仓库、没有构造违规样本」）——先补了带违规样本的测试才通过。
这正是「可执行架构」该有的样子：新判据不能只写不验。

**验证**：负向样本报出 Bad.tsx 且不误报 Good.tsx；真实仓库零违规；
check:architecture 通过、test:architecture 94 条全绿（92→94）；
scripts.md 的自测条数与判据条数已同步（判据 40→41）。

## ADR-ARCH-456 第 42 条判据：安卓系统栏图标深浅只允许一处设置

**背景**：ADR-ARCH-443 把 `MainActivity` 与 `WidgetConfigureActivity` 各写一份的
`SideEffect` 块收成 `SystemBarsForAppearance`。那段 ADR 写着：
「这段必须与主题**同批**生效：漏掉一处，那块表面就会在深色主题下用浅色图标（或反之），
而那是「看不清」级别的可见缺陷」——不报错、不崩溃、没有任何单测会红。

**为什么值得立判据**：这是本轮收拢的四处里**最容易复发**的一处。
新加一个 Activity 时，「顺手写一遍系统栏设置」是最自然的事，
而写错的后果要用户肉眼发现。判据把它变成机器守。

**做法**：新增 `findAndroidSystemBarsDrift`，扫 `apps/android/app/src/main` 的 `.kt`，
匹配 `isAppearanceLightStatusBars =` / `isAppearanceLightNavigationBars =` **赋值语句**；
`LedgerMaterialTheme.kt` 是白名单（权威实现）。

**只拦赋值、不拦读取**：`LowPowerDisplayScreen.kt` 也 import 了 `WindowCompat`，
但它只是 `val controller = activity?.let { ... }` **读取** controller，语义不同。
负向验证里它与权威实现都不被误报。

**验证**：负向样本报出 `MainActivity.kt`（2 处）且不误报只读取的文件；真实仓库零违规；
`check:architecture` 通过、`test:architecture` 96 条全绿（94→96）；
`scripts.md` 判据 41→42。

## ADR-ARCH-457 判据不是越多越好：loadingMode 那处为什么不立

**背景**：ADR-ARCH-444 把「新加载该显示骨架屏还是刷新指示」的判定收成
loadingModeForNewRequest，7 处调用。那处 ADR 同样写着「判错不会报错，
只会让已有数据被骨架屏顶掉」——看起来和 ADR-ARCH-456 立判据的理由一样充分。

**为什么不立**：loadingMode 全仓有 20 多处赋值，绝大多数是**直接指定**具体状态
（Idle / SigningIn / InitialLoad），那些是各自不同的语义，判据不能拦。
要拦的只有「InitialLoad 与 Refreshing 二选一」这一种形态，而它在文本上与两处**合法**写法无法区分：

- DashboardUiState.kt:39：权威实现本身；
- DashboardViewModel.kt:431：val mode = if (source != null) Refreshing else InitialLoad，
  判的是「有没有日视图快照」，ADR-ARCH-444 明确记为语义不同、刻意不合并；
- DashboardUiState.kt:262：loadingMode == InitialLoad || loadingMode == Refreshing 是**读取**比较。

**结论**：一条会误报三处的判据比没有判据更糟——它会让人开始加豁免白名单，
而豁免表一旦腐烂成没人敢动的清单（KNOWN_EXEMPTIONS 的注释正警告这件事），
判据就失去意义。**判据要立在「违规与合法在文本上可区分」的地方**。

**顺带核实的**：ambientContainerFill（ADR-ARCH-445）与 buildSmoothAreaPath（ADR-ARCH-448）
也有类似情况——fillPolicy == FillPolicy.Outline 在 V2WidgetPreviewCard 另有一处合法用法
（多一个 isEInk 条件），addSmoothCurve 也仍被画线路径（不带面积）使用。两者都不适合立判据。

**验证**：本批无代码改动，仅核实与记录。

## ADR-ARCH-458 发布去重的记账结构只留一处：cloud_snapshot::Published

**背景**：budget_publish 与 routing_publish 各定义了一份**逐字相同**的四字段结构：
struct Published { user, device, key, at: Instant }。

**为什么值得收**：它承载的是**发布去重**这一条语义——同一 user + device + key
在心跳窗口内不重传。两处的 TICK / HEARTBEAT 有意不同（预算 30 分钟、路由 60 秒），
但「记什么」没有区别。哪天有人给其中一处加上「账号变了就清空」，另一处不会跟着改，
而那类问题只在切换账号时出现。

**做法**：结构搬进 cloud_snapshot.rs（它已经是「云端快照共享口径」的权威文件，
与 content_key / server_text_len 同类），两处改为 import。

**没有一起收的**：两处的**发布流程**（run_round 式的重试、backoff、状态更新）
差异是实质的——RPC 名不同、状态类型不同（PhoneSyncStatus vs RoutingPublishStatus）、
backoff 策略不同（预算从 MIN_BACKOFF 起、路由固定 TICK），
routing_publish 还多一个 pending_clear 字段处理「旧设备快照待删」。
合并流程会把两类不同节奏的同步挤进一个函数。

**验证**：cargo check --lib 通过、clippy --all-targets -- -D warnings 0 警告、
cargo test --lib -- --test-threads=1 1,763 passed / 0 failed（与基线一致）、
check:architecture 与 check:docs 通过。

## ADR-ARCH-459 一轮评估开头的「清理 + 开关」只留一处：prepare_round

**背景**：budget 与 usage_anomaly 的 `plan_alerts` 开头各写一遍**逐字相同**的十行：
`retain_sent_in_window` → `retain_recent_fired` → `if !settings.notify { return Vec::new(); }`。

**与 ADR-ARCH-454 的区别**：那处判断不合并的是 `run_alerts`（各自独立状态文件、独立锁、
不同字节上限，合并会让额度提醒被预算提醒阻塞）。这里收的是 `plan_alerts` 开头的**纯策略**，
没有任何领域参数——只有 `retention_days` 与 `notify` 两个可配置值。

**为什么值得收**：**顺序**是这个策略的核心——清理必须先于开关判断。
否则用户关掉通知期间 `fired` 会一直涨，重新打开时被旧记录挡住，该提醒的反而不再提醒。
两处各写一遍时，顺序写反不会报错，只在「关一段时间再打开」时表现异常。

**做法**：alert_throttle 加 `prepare_round(state, fired_at, now, retention_days, notify) -> bool`，
返回 `false` 表示通知已关、调用方应当直接返回空计划。两处改为调它。
`retention_days` 仍由调用方给（预算 40 天、用量异常 8 天），是各自有意的差异。

**没有一起收的**：额度提醒的 `plan_alerts` 开头是 `if !settings.enabled` + `prune(state, now)`——
开关叫 `enabled` 而非 `notify`，清理走自己的 `prune`，语义不同。

**验证**：cargo fmt --check 通过、clippy --all-targets -- -D warnings 0 警告、
cargo test --lib -- --test-threads=1 1,763 passed / 0 failed（与基线一致）。

## ADR-ARCH-460 删掉安卓 6 个零引用的 internal 函数

**背景**：扫安卓主源码的 `internal`/`public fun`（651 个）找「声明了但全仓零引用」。
命中 31 个，逐个核对后分成三类：

| 命中 | 判定 |
|---|---|
| `smoothCurveSegments` / `filterModelsForTool` / `donutSliceAtOffset` / `dashboardStatusMaxLines` / `chartXFractions` / `shareLayoutSignature` 等 | **测试源集有真实调用方**，是测试覆盖的纯逻辑，保留 |
| `*PreviewContent` 系列（`V2ChartQuotaPreview` / `V2CustomRangeDialog` / `V2FilterControls` 等） | 只服务截图基准，任务池已定性不迁、保留 |
| `buildSmoothCurvePath` / `v2SignedTokens` / `v2SignedMoney` / `v2ModelTokens` / `v2ModelEffectiveTokens` / `renderSource` | **零引用、无 KDoc 引用、无文档记录 → 删除** |

**为什么删而不是留**：`v2ModelEffectiveTokens` 注释写着「有效 Token 恒等于 输入+输出，
不回退到 model.total（与桌面/Rust/Supabase 口径一致）」——听起来像口径守卫，
但它只被同样零引用的 `v2ModelTokens` 调用，两个一起构成死代码。
留着它们的代价是：下一个人读注释会以为「口径在这里守」，改口径时来找它，
却不知道它根本没生效。**注释描述的约束与实际不符，比没有注释更糟**。

**做法**：删 6 个函数 + 随之变成未使用的 6 个 import。**判据立刻抓到连带影响**：`findAndroidUnusedResourceDrift` 报出 5 个字符串资源（`quota_source_{stable,experimental,plan_dependent,configured,unsupported}`，中英各一份）变成孤儿——它们只为 `renderSource` 服务。一并删掉，共净删 64 行。

**与 ADR-ARCH-045 的区别**：那条扫的是 Rust 侧，15 个命中全部有意保留，
并判断「这类扫描误报率高，不做成门禁」。这次是安卓侧、且命中里确实有真死代码。
**同样不做成门禁**：误报（测试源集调用、预览夹具）会让门禁不可信。

**验证**：`compileDebugKotlin` 通过、`testDebugUnitTest` 986 条（与基线一致）、`lintDebug` 通过、`check:architecture` 通过（资源孤儿已清）。

## ADR-ARCH-461 复核 ADR-ARCH-460 的删除是否符合 ADR-ARCH-408 的标准

**背景**：ADR-ARCH-408 立过一条判断标准——**有已生效的替代物 → 删；没有 → 保留并问人**，
并明确「同批扫描出的另外 12 个零引用函数仍然保留」（`V2DonutChart` / `V2SectionHeader` /
`V2QuotaWindow` / `V2ToolSourceRows` / `V2CalendarSummary` 等），理由是「它们是某个屏幕会用的零件，
只是那个屏幕还没做」。

ADR-ARCH-460 删了 6 个零引用函数，**当时没有对照这条标准**。这轮补上复核：

| 删掉的 | 替代物 | 判定 |
|---|---|---|
| `buildSmoothCurvePath` | `addSmoothCurve` + `buildSmoothAreaPath`（ADR-ARCH-448 收拢的面积路径） | 符合 |
| `v2SignedTokens` | `formatSignedTokens`（仍在 `LedgerFormatting`，有测试） | 符合 |
| `v2SignedMoney` | `formatSignedCurrencyAmountOrNull` + `v2FormatMoney` | 符合 |
| `v2ModelTokens` / `v2ModelEffectiveTokens` | `displayedTokenCount`（口径权威，30+ 处调用） | 符合 |
| `renderSource` | `QuotaCapability.render(res)`（`V2Formatters.kt:129`，同类但更完整） | 符合 |

**六个都符合标准**，删除没有问题。

**顺带发现一处需要留意的**：`formatSignedTokens` 在 ADR-ARCH-460 之后只剩测试引用
（生产侧唯一的调用方 `v2SignedTokens` 被删了）。但它**不是孤儿**——注释写着
「与桌面 `describeMetricChange` 的 `signed(absolute, formatTokens)` 相同」，
是跨端对齐的格式化口径，与有生产调用方的 `formatSignedInteger` 成对存在，
并被 `FormatLayerBoundaryTest` 断言真减号（U+2212）。**保留。**

**这轮没删的**：`V2DonutChart` / `V2SectionHeader` / `V2QuotaWindow` / `V2ToolSourceRows` /
`V2CalendarSummary` / `renderQuotaDuration`（合计约 366 行）仍零引用，但 ADR-ARCH-408 已决策保留；
它们从开源首次提交起就是孤儿、无替代物，属「未接线」。要删需要产品判断「那个屏幕还做不做」。

**验证**：本批无代码改动，仅复核与记录。

## ADR-ARCH-462 十处「挂载读一次 + 卸载保护」不收拢：Deletion Test 的反例

**背景**：前端 10 处写着**逐字相同**的三行：

```ts
let active = true;
invoke<T>('cmd').then((v) => { if (active) setX(v); }).catch((e) => { if (active) setError(...); });
return () => { active = false; };
```

分布在 `useQuota` / `useQuotaSourceDetections` / `usePeriodReport` / `useUsageAnomalies` /
`useQuotaClaudeStatusline` / `useAlertWebhooks` / `CostHelpButton` / `PriceTableStatusRow` /
`QuotaBalanceCard` / `QuotaExperimentalPlansCard`。

**为什么看起来该收**：ADR-ARCH-432/433/434 刚把**请求竞态**（多次请求间防旧响应覆盖新响应）
全仓收进 `beginRequest` / `invalidateRequest` / `isCurrentRequest`。这 10 处形似。

**为什么不该收**：

1. **语义不同**：那三个函数是**世代号**机制，需要 `useRef` 存世代、每次请求自增、
   用 `isCurrentRequest(gen, id)` 比较。这 10 处只在挂载时读一次，
   只需要一个布尔值表达「卸载后别 setState」。用世代号要引入 `useRef`，
   比局部变量更重。
2. **Deletion Test 不通过**：收成一个 hook 需要传命令名、解析器、成功回调、失败回调、
   错误文案（这 10 处里有 `t('quotaSync.alertReadFailed')`、`t('webhook.error.load')`、
   `userFacingErrorText` 等不同来源）。删掉这个抽象后，每个调用点**仍然要写**
   `invoke` + `then/catch` + `active` 检查——复杂性没有消失，只是换了个名字。
3. `let active = true` 是 React 社区的标准惯用法，三行、零抽象成本、读的人一眼懂。

**结论**：`beginRequest` 系列收的是「多次请求的先后」，这 10 处是「一次请求的生死」。
两件事，不合并。

**验证**：本批无代码改动，仅核实与记录。

## ADR-ARCH-463 复测 Rust 侧重复中文消息：28 条，并给出一条最清楚的反例

**背景**：任务池 (W) 条目记着「33 条跨文件重复的中文消息（73 处），等拍板哪些是同一语义」，
依据是 ADR-ARCH-440 的实测。这轮复测得到 **28 条**——数字随代码变化，
所以任务池里那条本来就写着「读到某个数字时先重测一次」。

**这轮的收获不是数字，是一条最清楚的反例**：`gateway/anthropic.rs` 与 `gateway/convert.rs`
各有 4 条**逐字相同**的校验文案（「消息缺少 content。」「工具缺少 name。」
「Chat 转换不支持 tool_choice 或其工具不存在。」等），看起来是最该合并的一组。

**但它们校验的是两个不同协议**：前者是 Anthropic Messages API 的入参校验，
后者是 OpenAI Responses → Chat 的转换。字段集不同——`convert.rs` 的 role 多接受
`developer` / `system`，工具还多校验 `parameters` 必须是对象。
合并成一份校验会把两个协议的要求混在一起，某个协议放宽时另一个会被跟着放宽。

**这条反例的价值**：它把「字面相同 ≠ 同一语义」从抽象判断变成了可核对的证据——
产品拍板时不需要理解全部 28 条，先看这一条就能明白为什么不能靠字面去重。

**做法**：无代码改动。把复测数字与这条反例写进任务池，替换掉过时的 33 条。

**验证**：check:docs 与 check:sensitive 通过。

## ADR-ARCH-464 网关备份清单只留一处：AgentBackup 进 contract 层

**背景**：`features/gateway/types.ts` 的 `AgentBackup` 与
`hooks/useQuotaClaudeStatusline.ts` 的 `ClaudeStatuslineBackup` 字段**完全相同**
（`createdAt` / `originalExisted` / `restorableWithoutForce`），
对应同一个 Rust 契约 `backup { created_at, original_existed, restorable_without_force }`。

**为什么值得收**：这是「唯一真相来源」的直接违反——后端加字段时两处都要改，
而漏改一处只表现为「某个面板少一个字段」，不会报错、不会有测试红。

**放在哪**：`src/types.ts`（contract 层）。
`features` 属于 `ui` 层，而 `hooks` **禁止依赖 `ui`**（`FORBIDDEN_EDGES.hooks`），
所以 hook 不能从 `features/gateway/types.ts` import。contract 层不依赖任何其他层，
是这类「两处都要用」的类型定义的正确位置。

**做法**：`AgentBackup` 移进 `src/types.ts`；`features/gateway/types.ts` 删本地定义并 import；
`hooks/useQuotaClaudeStatusline.ts` 删 `ClaudeStatuslineBackup`、改用 `AgentBackup`。

**验证**：`tsc --noEmit` 0 错误、`npm run lint` 通过、`test:frontend` 333 项全绿（332 通过 + 1 跳过）、
`vitest run` 2,376 条全绿、`check:architecture` 通过（依赖 1054→1055）。
状态页 `types.ts` 行数同步 1,511→1,528（判据要求）。

## ADR-ARCH-465 统计响应的 meta 公共字段只留一处：StatsMeta

**背景**：`src/types.ts` 里 `meta` 的五个公共字段（`contractVersion` / `generatedAt` /
`timezone` / `query` / `entity`）**逐字出现四次**：`UsageDetailsResponse`、
`UsageDetailsUnavailable`、`EntityDashboard`、`EntityDashboardUnavailable`。

**为什么值得收**：加一个 meta 字段要改四处，而漏改一处只表现为「某个响应少一个字段」——
`meta` 里全是可选字段，**类型检查不会红**。这正是「唯一真相来源」要防的那类漂移。

**做法**：新增 `export interface StatsMeta`（那五个字段），四处改为 `meta?: StatsMeta`；
`UsageDetailsResponse` 额外有 `capabilities`，用交集 `StatsMeta & { capabilities?: ... }`。
净减 7 行。

**没有一起收的**：

- 第 536 行那个 `meta`（`StatsData` 的）是**另一个变体**——多 `lastRefreshedAt` / `range` /
  `machine` / `stale` / `capabilities`，且 `entity` 换成别的形状。它与前四处不同源，不合并。
- `UsageDetailsUnavailable` 与 `EntityDashboardUnavailable` 各自的**降级字段集**完全不同
  （前者 `items: []` / `nextCursor: null`…，后者 `entity: {...}` / `summary: null`…）——
  那是两个 RPC 的响应形状，不是重复。

**验证**：`tsc --noEmit` 0 错误、`npm run lint` 通过、`test:frontend` 333 项全绿（332 通过 + 1 跳过）、
`vitest run` 2,376 条全绿、`check:architecture` 通过（状态页 `types.ts` 行数同步 1,528→1,521）。

## ADR-ARCH-466 行为分析的度量字段只留一处：BehaviorMetrics

**背景**：`tokens` / `requests` / `sessionCount` / `cost` / `share` 这五个字段在
`BehaviorProject` / `BehaviorProjectsRemainder` / `BehaviorUnattributed` 里**逐字出现三次**。

**为什么值得收**：`BehaviorProjectsRemainder` 的注释正写着「费用口径与 `BehaviorProject` 相同」——
口径已经是同一件事，却有三份声明。改口径（例如 `cost` 改成别的可空语义）要改三处，
漏改一处只表现为「某一行费用显示不对」，而这三个接口**都在同一个面板上**，
用户会同时看到两种口径。

**做法**：新增 `export interface BehaviorMetrics`（那五个字段），三个接口改为 `extends`。
`BehaviorProject` 同时 `extends BehaviorProjectRef, BehaviorMetrics`。

**没有一起收的**：

- `BehaviorUnattributedReasonRow`（961 行）的 `sessionCount` 是 `number | null`——
  注释写明「`missing_session` 的记录不是会话，会话数未知，恒为 `null`（不是 0）」，
  与基类型的 `number` 不同，不能 extends。
- `tools[].{tokens,requests,sessionCount}`（1029 行）是**工具维度**的度量，
  还多一个 `unknownSessionRecords?: number`（契约 v1.1 只增字段），形状不同。

**验证**：`tsc --noEmit` 0 错误、`npm run lint` 通过、`test:frontend` 333 项全绿（332 通过 + 1 跳过）、
`vitest run` 2,376 条全绿、`check:architecture` 通过（状态页 `types.ts` 行数同步 1,521→1,526）。

## ADR-ARCH-467 降级响应的公共部分只留一处：UnavailableEnvelope 与 EntityRef

**背景**：`src/types.ts` 里还有两处逐字重复：

1. `status: 'unavailable'` / `reasonCode?` / `unavailable: { code, message }` ——
   在 `UsageDetailsUnavailable` 与 `EntityDashboardUnavailable` 各写一遍；
2. `entity: { kind: EntityKind; tool?: string | null; model?: string | null }` ——
   在 `EntityDashboard` 与 `EntityDashboardUnavailable` 各写一遍。

**为什么值得收**：第二处尤其要紧——`EntityDashboard` 与 `EntityDashboardUnavailable`
是**同一个 RPC 的成功与降级分支**。两个分支的实体标识必须一致，
否则「降级时换个实体显示」这种错位不会被任何测试发现（降级路径本来就少走）。

**做法**：新增 `UnavailableEnvelope`（那三个字段）与 `EntityRef`（那三个字段），四处改为 extends / 引用。

**没有一起收的**：

- `EntitySelector`（`{ kind, id }`）是**查询入参**，响应里不返回 `id`、给的是 `tool` / `model` 名字，
  语义不同，不能复用 `EntityRef`。
- 两个 `*Unavailable` 各自的**降级字段集**（`items: []` / `summary: null` 等）完全不同，
  那是各自 RPC 的响应形状。

**验证**：`tsc --noEmit` 0 错误、`npm run lint` 通过、`test:frontend` 333 项全绿（332 通过 + 1 跳过）、
`vitest run` 2,376 条全绿、`check:architecture` 通过（状态页 `types.ts` 行数同步 1,526→1,539）。

## ADR-ARCH-468 遍历 JSONObject 取对象项只留一处：objectEntries

**背景**：`Models.kt` 的 `parseTools` 与 `parseModels` 各写一遍**逐字相同**的五行：
`val keys = obj.keys()` + `while (keys.hasNext()) { val key = keys.next();
val item = obj.optJSONObject(key) ?: continue; ... }`。

**为什么值得收**：**跳过非对象项**这一步容易漏——漏了就等于把 `null` 当对象解析，
而 `optJSONObject` 返回 null 时后续取值会静默变成 0，
表现为「某个工具的 token 突然全是 0」，不会有任何测试红。

**做法**：`Models.kt` 加 `private fun JSONObject?.objectEntries(): List<Pair<String, JSONObject>>`，
两处改为 `for ((key, item) in obj.objectEntries())`。

**没有一起收的**：`parseLongMap`（744 行）也用 `obj.keys()` 循环，但它**不跳过**非对象项——
它取的是 `obj.longValue(key)`（标量），语义不同。合并会让它多一次无用的 `optJSONObject` 调用。

**顺带确认**：`RoutingSnapshots.kt` 与 `ActivityRhythm.kt` 已有各自的 `JSONArray?.objects()` 扩展，
那是**数组**遍历，与这里的对象遍历不同源。

**验证**：`compileDebugKotlin` 通过、`testDebugUnitTest` 986 条（与基线一致）、`lintDebug` 通过。

## ADR-ARCH-469 putNullable 只留一处：新建 JsonExtensions.kt

**背景**：`JSONObject.putNullable` 在 `DashboardCache` / `Models` / `QueryContract` /
`SupabaseGateway` 各定义一份**逐字相同**的两行，共 43 处调用。

**为什么值得收**：它只有一行逻辑（`put(key, value ?: JSONObject.NULL)`），
但四份拷贝意味着：哪天有人给其中一处加上「空串也写成 NULL」或改成 `remove(key)`，
另外三处不会跟着改——而那类差异只在「某个可选字段恰好为空」时才暴露。

**做法**：新建 `JsonExtensions.kt`（`internal fun JSONObject.putNullable`），四处删本地定义。
四个文件都在 `com.jeidorf.tokenledger.mobile` 包下，不需要 import。

**新建文件不需要登记架构地图**：判据 `findAndroidStateDrift` 只要求登记**偏好文件**
（`ANDROID_PREFS_PATTERNS`），普通 `.kt` 文件不在其列。

**同批扫描出的另外两组同名扩展不收**：

- `JSONArray?.objects()` 三处**实现各不相同**：`ActivityRhythm` 用 `getJSONObject`（会抛）、
  `Models` 用 `optJSONObject` + `buildList`（跳过 null）、`RoutingSnapshots` 用 `mapNotNull`（跳过 null）。
  前者「遇到非对象就抛」与后两者「跳过」是**不同的容错策略**，统一要拍板取哪一个。
- `JSONObject.requiredString` 两处**抛的异常类型不同**：`Models` 用 `require`（抛 `IllegalArgumentException`）、
  `QueryContract` 抛 `DashboardQueryContractException`。后者是契约层的专属异常，
  调用方靠异常类型区分「查询契约错」与「普通参数错」——合并会丢掉这个区分。

**验证**：`compileDebugKotlin` 通过、`testDebugUnitTest` 986 条（与基线一致）、`lintDebug` 通过。

## ADR-ARCH-470 数值判定谓词只留一处：contracts/numeric.ts

**背景**：两个谓词各在两个文件里**逐字定义**一份：

| 谓词 | 重复处 | 调用数 |
|---|---|---|
| `finite(value): value is number` | `utils/periodReport.ts` / `utils/shareSummary.ts` | 6 / 8 |
| `finiteNumber(value): number \| null` | `utils/contracts/budget.ts` / `utils/projectDimension.ts` | 2 / 9 |

**为什么值得收**：两份拷贝不会同时漂开，但「加一个判定」要改两处，
漏改一处只表现为「某个面板把 Infinity 显示成数字」——不报错、无测试红。

**放在哪**：`src/utils/contracts/numeric.ts`（contracts 层）。
`budget.ts` 属 contracts 而 **contracts 禁止依赖 utils**（`FORBIDDEN_EDGES.contract` 含 `utils`），
而 `utils → contracts` 允许（已有 5 处先例，如 `periodReport.ts` import `contracts/budget`）。
所以权威实现只能放 contracts 层。

**做法**：新建 `numeric.ts` 导出 `finite` / `finiteNumber`（后者用前者实现），四处删本地定义并 import。

**同批扫描出但不收的**：

- `knownNonNegative` 两处**签名不同**（`forecast.ts` 返回 `number | null`、
  `shareSummary.ts` 是类型守卫 `value is number`），合并要统一签名。
- `prettyBytes` 两处**逻辑不同**：`DataHelpSection` 固定写 MB、`LocalBackupCard` 按 1 MB 阈值选 MB/KB。
  后者是为备份文件大小专门写的，前者用于导出体积——两种场景的精度需求不同。

**验证**：`tsc --noEmit` 0 错误、`npm run lint` 通过、`test:frontend` 333 项全绿（332 通过 + 1 跳过）、
`vitest run` 2,376 条全绿、`check:architecture` 通过（模块 245→246、依赖 1055→1059）。

## ADR-ARCH-471 延迟动作的世代号只留一处：generation.rs

**背景**：托盘窗口（`lib.rs` 的 `TrayWindowState`）与挂件弹层（`widget_window.rs` 的
`WidgetPopoverState`）各写一遍**逐字相同**的三个方法：
`begin_*` 自增并返回、`cancel_pending_*` 只自增（让待执行的动作失效）、`owns_*` 比较。
后者还有第二份（`show_generation`），所以**一共五处相同的三行**。

**为什么值得收**：`lib.rs` 那处注释原话是「generation arithmetic itself is platform independent」——
作者知道它可共享。但它是**一条容易写错的规则**：`begin` 必须返回自增**之后**的值、
`cancel` 必须真的自增（否则待执行的动作不会失效）。
写错的后果是「隐藏动画播完后窗口没消失」或「该隐藏时没隐藏」，
只在快速进出时出现、没有任何单测会红。

**做法**：新建 `src-tauri/src/generation.rs` 导出 `Generation { begin, cancel_pending, owns }`，
五处改为委托。带 3 条单测（`begin` 返回它拥有的世代、`cancel` 让更早的失效、
后来的 `begin` 取代更早的）。

**顺带清掉**：`lib.rs` 的 `use std::sync::atomic::{AtomicU64, Ordering}` 变成未使用（clippy 会拦），一并删。

**验证**：`cargo fmt --check` 通过、`clippy --all-targets -- -D warnings` 0 警告、
`cargo test --lib -- --test-threads=1` **1,766 passed**（基线 1,763 + 新增 3 条）、
`check:architecture` 通过（新模块已登记进架构地图的「共享机制」表）。

## ADR-ARCH-472 导入类存储的布局只留一处：commands/import_store.rs

**背景**：本机导入模块与对端共享用量模块都把文件放在
应用数据目录下的 `imports/` 里，各有一份数据文件与一份元数据文件。四个函数在两个文件里
**逐字相同**：`store_dir` / `store_path` / `meta_path` 三对路径拼接，以及 `write_atomic` 的原子写。

**为什么值得收**：路径拼接错一处（少一层目录、文件名写错）会让导入**静默写到别处**，
而读的那一侧读不到——表现为「导入成功但列表里没有」，不报错。

**做法**：新建 `src-tauri/src/commands/import_store.rs` 导出 `store_dir` / `store_file` / `write_atomic`；
两处改为委托，`write_atomic` 的错误文案里带操作名（`导入文件` / `共享用量`）——
那是有意的差异，不是重复。

**顺带清掉**：两处的 `const STORE_DIR`、以及因此变成未使用的 `std::io::Write` import。

**踩过的坑**：`store_dir` 还要被 `gateway_cloud.rs`（通过本机导入模块的 `store_dir`）
与两个测试文件（通过 `use super::*`）取用，所以本机导入模块需要 `pub(super) use` 重新导出；
而对端共享用量模块本身不用它，重新导出会被 clippy 判为未使用——那里改成让测试文件自己 import。

**验证**：`cargo fmt --check` 通过、`clippy --all-targets -- -D warnings` 0 警告、
`cargo test --lib -- --test-threads=1` 1,766 passed / 0 failed（与基线一致）、
`check:architecture` 通过（状态页 `commands/mod.rs` 行数同步 10,071→10,072）。

## ADR-ARCH-473 删掉两处 read_bounded 转发包装：Deletion Test 的正例

**背景**：`routing_publish` 与 `usage_dimensions_publish` 各写一份**逐字相同**的三行：

```rust
async fn read_bounded(response: reqwest::Response) -> Result<Vec<u8>, RpcError> {
    crate::cloud_rpc::read_bounded(response, MAX_RESPONSE_BYTES).await
}
```

两处各只有 **1 个调用点**，且这个包装只做一件事——把本模块的 `MAX_RESPONSE_BYTES` 绑进去。

**为什么删而不是抽共享函数**：按 Deletion Test，**删掉这一层后复杂性消失**（不会扩散）——
调用点直接写 `cloud_rpc::read_bounded(response, MAX_RESPONSE_BYTES).await?` 即可，
少一层间接。而抽成共享函数反而要给两个模块各自的上限做参数化，比现状更绕。

**做法**：删两处包装，两个调用点改为直接调 `crate::cloud_rpc::read_bounded`。净减 6 行。

**没有一起收的**：两处的 `classify_failure` 闭包不同（`routing_publish` 认
`routing_snapshot_` / `budget_snapshot_` 前缀，`usage_dimensions_publish` 认自己的三个错误码）——
那是各自 RPC 的错误码集合，有意的差异。

**同批扫描出的其他「逐字相同」不收**：

- `day`（`budget.rs` / `period_report.rs`）两处都在 **`#[cfg(test)]` 模块里**，是测试辅助函数。
- `commands/mod.rs` 与 `commands/stats_perf_oracle.rs` 的 4 组是**测试 oracle 刻意复刻生产实现**——
  删掉 oracle 就失去对比基准，那正是它的用途。

**验证**：`cargo fmt --check` 通过、`clippy --all-targets -- -D warnings` 0 警告、
`cargo test --lib -- --test-threads=1` 1,766 passed / 0 failed（与基线一致）。

## ADR-ARCH-474 三类形似重复扫尽后的结论：何时是重复、何时是语义命名

**背景**：前几轮按「函数体逐字相同」「同名函数跨文件」「单语句转发」三种角度扫了全仓，
收拢了 10 余处。这轮把**剩余的全部命中**逐个核完，把判断标准写下来——
下一个人不必重新分析。

### 一、Rust 生产代码：函数体逐字相同且跨文件，剩 4 组，全部不收

| 命中 | 为什么不收 |
|---|---|
| `stored_user`（budget_publish / routing_publish） | 两处是**各自 PublishIo trait 的实现**，方法体相同因为都委托给同名自由函数 |
| `with_legacy`（同上） | 两处的 Publisher 结构不同（一个泛型、一个非泛型），方法体相同是巧合 |
| `usage`（gateway/convert.rs / gateway/gemini.rs） | 两个**不同协议**的响应结构，各有自己的 chat_usage 字段 |
| `recover_pending`（agent_config / codex_config） | 两个不同的配置写入器，各自的 backup_dir 与 transaction_paths |

### 二、安卓：单语句转发给同文件已有函数，36 个，全部不收

这 36 个**看起来是浅包装**，但按 Deletion Test 删掉后复杂性会扩散：

- `addSmoothCurve` → `addMonotoneCubicCurve`：**4 个文件**在用前者、只有它自己用后者。
  前者是公开概念，后者是实现细节——删掉会让 4 个调用点都写实现名。
- `SessionStore.clear()` → `revoke()`：`clear` 是业务说法（清空），`revoke` 是实现（撤销令牌）。
- `returnFromDayDetails()` → `restoreGlobalQueryFromDayReview()`：前者是 **UI 事件名**，
  后者是实现细节，4 个调用点（含两个测试）用业务语言。
- `SupabaseGateway.fetchRoutingSnapshots` 等 4 个 → `request(...)`：把 RPC 路径与参数
  封装成业务方法，调用点不必知道 `/rest/v1/rpc/` 的拼法。

**判断标准**：一个转发包装值得留，当它**给调用点一个更贴近业务的名字**，
或**封装了一个容易拼错的细节**（RPC 路径、参数名）。只是换个名字而无语义差别的才是浅包装。

### 三、前端：同名函数跨文件，18 组，全部不收

| 命中 | 为什么不收 |
|---|---|
| `median` | 一处返回 number（假定非空）、一处 number 或 null（空数组返回 null） |
| `dayLabel` | 一处直接 split（信任输入）、一处正则校验并返回 null |
| `roundRect` | 一处手写 arcTo（兼容旧浏览器）、一处用原生 ctx.roundRect 且多 lineWidth |
| `knownNonNegative` | 一处返回 number 或 null、一处是类型守卫 value is number |
| `prettyBytes` | 一处固定写 MB、一处按 1 MB 阈值选 MB/KB |

**验证**：本批无代码改动，仅核实与记录。

## ADR-ARCH-475 删掉两个零引用的公开成员函数：setQuota 与 createCanonicalQueryPayload

**背景**：ADR-ARCH-474 说「剩余命中全部不收」，但那轮只扫了**顶层函数**与**同名函数**。
这轮换了个角度：扫**类里的 public/internal 成员函数**（排除 `@Composable` / `@Test` / `override`），
找出 2 个零引用的。

| 命中 | 性质 |
|---|---|
| `QuotaSyncCoordinator.setQuota(state)` | 唯一从外部直接写 `_quotaState` 的入口，零引用——所有实际写入都走协调器内部方法（restore / refresh / invalidate） |
| `SupabaseGateway.createCanonicalQueryPayload(...)` | 只是 `DashboardQueryContract.canonical(...).toJson()` 的一行包装，零引用；紧邻的 `createV2QueryPayload` 才有测试调用 |

**为什么删**：`setQuota` 给外部一个「绕过协调器状态机直接改状态」的能力，
而没人用——留着它，下一个人可能以为「外部可以改额度状态」，写出绕过竞态保护的代码。
`createCanonicalQueryPayload` 的权威实现是 `DashboardQueryContract.canonical`（紧邻的
`createDashboardV2Payload` 也在用它），这个包装没有独立价值。

**做法**：删两个函数（用精确文本匹配，遵循任务池 (S) 的经验——行号与正则都是猜）。净减 9 行。

**与 ADR-ARCH-408 的界线**：那条立的标准是「有已生效的替代物 → 删；没有 → 保留并问人」。
这两个都属于「有替代物」：`_quotaState` 的写入由协调器内部方法承担，
`canonical` 由 `DashboardQueryContract` 承担。而任务池 (S) 里那 19 个 `@Composable` 组件
**没有**替代物（是「还没接上的手臂」），所以保留。

**验证**：`compileDebugKotlin` 通过、`testDebugUnitTest` 986 条（与基线一致）、`lintDebug` 通过；
全仓（含测试源集）已无 `setQuota` 与 `createCanonicalQueryPayload`。

## ADR-ARCH-476 补扫「类成员函数」与「前端导出」两个角度：为什么上轮结论下早了

**背景**：ADR-ARCH-474 核完了「函数体逐字相同」「同名函数跨文件」「单语句转发」三类命中，
写下「剩余全部不收」。但 ADR-ARCH-475 换个角度（**类里的 public/internal 成员函数**）
立刻找出 2 个零引用并删掉——说明 474 那句「剩余全部不收」**只对那三个角度成立**，
写成了像是「全仓已扫尽」。这轮把另外两个角度补扫完。

### 一、Rust 的 impl 方法：0 个零引用

扫 `src-tauri/src/**` 的 `impl` 块方法（排除 `#[cfg(test)]` 之后的部分），零引用 0 个。这个面干净。

### 二、前端 export 但全仓零引用：1 个，保留

`utils/contracts/quota.ts` 的 `quotaPercent` 只被 `tests/frontend-contracts.test.mjs` 断言（8 处），
**没有生产调用方**——生产侧用 `validateQuotaWindowValues`（`quotaOverview` / `quotaDisplay` / `quota.currency.test`）。

**为什么保留**：契约测试用它断言百分比口径的**边界值**（42 返回 42；106 / -2 / NaN / Infinity /
带 limit 或 remaining / unit 不是 percent 都返回 null）。删掉它，测试每个用例都得写
`validateQuotaWindowValues(window)?.kind === 'percent' ? values.used : null`——
按 Deletion Test，删掉会让测试更冗长。**「只服务测试」不等于「死代码」。**

### 三、这轮确立的教训

写「扫描已尽」的结论时，**必须写清是哪个角度的扫描已尽**。
ADR-ARCH-474 的「剩余全部不收」实际是「那三类命中全部不收」，但读起来像全仓结论，
导致下一轮差点直接收工。角度至少包括：函数体相同、同名函数、单语句转发、
类成员函数、前端导出、顶层函数、测试辅助——**每个角度的命中率差别很大**。

**验证**：本批无代码改动，仅补扫与记录。

## ADR-ARCH-477 费用档案的五个输入上限加契约测试：跨端同名同值常量里的无守护项

**背景**：扫「跨语言同名同值常量」得到 16 组，其中 10 组已有测试守护
（`MAX_CUSTOM_RANGE_DAYS` / `WIDGET_CARD_WIDTH` / `TRAY_HOVER_DELAY_*` / `MAX_STRING_BYTES` 等），
**6 组没有**。其中 5 个是费用档案契约的输入上限：

| 常量 | 值 | 两端 |
|---|---|---|
| `MAX_NAME_CHARS` | 40 | `cost_profile/model.rs` / `utils/contracts/costProfile.ts` |
| `MAX_FEE` | 100_000 | 同上（Rust 写 `100_000.0`） |
| `MAX_MODEL_PREFIX_CHARS` | 64 | 同上 |
| `MAX_IDENTIFIER_BYTES` | 256 | 同上 |
| `MAX_BILLING_MODES` | 64 | 同上 |

**为什么值得守**：前端用它们校验用户输入，后端校验同一份数据。
数值漂开时前端放行、后端拒绝（或反之），表现为「保存时莫名报错」——
而两处都只是数字，**没有类型或测试会提醒**。

**做法**：`tests/frontend-contracts.test.mjs` 加一条契约测试，从两端源码各读出数值后断言相等。
不硬编码期望值——这样改任何一边都会红，而硬编码的话两边同时改错就测不出来。

**负向验证**：把 TS 侧 `MAX_NAME_CHARS` 临时改成 41，测试立刻报「`MAX_NAME_CHARS` 两端不一致」；
恢复 40 后全绿。

**剩下 1 组无守护的**（`MAX_WEIGHT = 100`、`UNKNOWN_AGENT = "Agent"`）本轮未动——
它们分属路由权重与未知 Agent 兜底名，不是同一份契约的两端实现，
要不要守需要先确认语义。

**验证**：`test:frontend` 334 项（333 通过 + 1 跳过，与基线一致）、负向验证通过。

## ADR-ARCH-478 路由权重上限与未知 Agent 兜底名也加契约测试：跨端常量全部有守护

**背景**：ADR-ARCH-477 扫出 6 组无守护的跨端同名同值常量，给其中 5 个（费用档案输入上限）加了测试，
留下 2 个说「要先确认语义」。这轮核实完，两个都该守。

| 常量 | 值 | 两端 | 漂开的后果 |
|---|---|---|---|
| `MAX_WEIGHT` | 100 | `gateway/routing.rs` / `features/gateway/helpers.ts` | TS 做输入框 `max` 限制、Rust 校验同一份权重；漂开时用户能填 150、前端放行、后端拒绝 |
| `UNKNOWN_AGENT` | `"Agent"` | `routing_publish.rs` / `routing/RoutingSnapshots.kt` | Rust 发布快照时填这个兜底名，安卓读快照时用它判断「agent 未知」并改显示为「请求」；漂开时安卓会把正常 agent 误判为未知（或反之） |

**做法**：与 ADR-ARCH-477 同一手法——从两端源码各读出值后断言相等，不硬编码期望值。

**负向验证**：TS 侧 `MAX_WEIGHT` 改 150 → 立刻报「`MAX_WEIGHT` 两端不一致」；
Kotlin 侧 `UNKNOWN_AGENT` 改 `"Unknown"` → 立刻报「`UNKNOWN_AGENT` 两端不一致」。两者恢复后全绿。

**至此 16 组跨语言同名同值常量全部有守护或已确认语义**。

**验证**：`test:frontend` 335 项（334 通过 + 1 跳过）、两处负向验证通过、工作区干净。

## ADR-ARCH-479 两个新角度扫完（RPC 名、词表键）并列出已扫尽的角度清单

**背景**：ADR-ARCH-476 的教训是「写扫描已尽必须写清是哪个角度」。这轮扫了两个新角度，
并把**已扫尽的角度列成清单**——下一个人可以直接查，不必重新推导。

### 这轮扫的两个角度：都干净

**一、跨端 RPC 名（22 个带 `_vN` 的）**

分布合理：Rust 是发布方（`publish_*` / `clear_*`）、Kotlin 是读取方（`get_*` / `list_*`）。
`get_quota_snapshots_v2` 与 `v3` 两端并存**不是重复**——`quota_sync/mod.rs` 的
`get_function_name(transport_version)` 按传输版本协商选哪个，且有独立的回归测试
（`supabase/tests/quota_snapshot_v2_regression.sql` / `v3`）。

**二、前端词表键与安卓资源键的重叠：0**

前端 `src/i18n/zh.ts` 3,959 键 / 105 个前缀分组；安卓 1,322 个资源键。
两者键名**零重叠**——各自命名空间独立，没有「同一概念两个键名」的风险。

### 已扫尽的角度清单（截至 ADR-ARCH-479）

| 角度 | 结果 |
|---|---|
| 函数体逐字相同且跨文件 | 收拢多处，剩余 4 组是不同类型的各自实现（ADR-ARCH-474） |
| 同名函数跨文件 | 前端 18 组全部语义不同（ADR-ARCH-474） |
| 单语句纯转发 | 安卓 36 个全部值得留（ADR-ARCH-474），Rust 删了 2 处（ADR-ARCH-473） |
| 类成员函数零引用 | 安卓删 2 个（ADR-ARCH-475），Rust 0 个（ADR-ARCH-476） |
| 前端 export 零引用 | 1 个 `quotaPercent`，只服务契约测试，保留（ADR-ARCH-476） |
| 顶层函数零引用 | 安卓删 6 个（ADR-ARCH-460） |
| 跨语言同名同值常量 | 16 组全部有守护或已确认语义（ADR-ARCH-477/478） |
| 跨端 RPC 名 | 干净，v2/v3 并存是版本协商（本条） |
| 前端词表键 vs 安卓资源键 | 零重叠（本条） |

### 还没扫的角度（留给下一轮）

- **CSS 类名**：ADR-ARCH-389 做过模板取值域分析（差集为 0），但之后 `src/index.css` 从 8,583 行
  降到 8,414 行——期间有清理，新增与删除的类名未复查。
- **`commands/mod.rs` 的 46 个命令**：拆分受 ADR-ARCH-114 的并发边界约束，需专门窗口。

**验证**：本批无代码改动，仅扫描与记录。

## ADR-ARCH-480 复扫 CSS 类名：差集仍为 0，并记下「扫描口径必须先核」的教训

**背景**：ADR-ARCH-479 把「CSS 类名」列为还没扫的角度。这轮按 ADR-ARCH-389 的方法复扫。

**第一次扫错了口径**：只读 `src/index.css`，得到「595 个类名、差集 0」。
但 ADR-ARCH-389 记的是 **1,356 个**类名——差这么多说明口径不对。
核实后发现 CSS 分在 **28 个文件**里（`src/index.css` + `src/styles/*.css` 27 个），
`index.css` 单独只有 159 个类名。

**第二次按全量口径重扫**：28 个文件、**823 个类名**、源码字面量 1,299 个、通配模式 204 条，
**差集 0**——与 ADR-ARCH-389 的结论一致，说明期间从 8,410 行到 8,414 行的变动没有引入死类名。

**怎么读这个 0**：与 ADR-ARCH-389 相同——它表示「**没有可安全删除的类名**」，
不等于「所有类都活着」。通配模式（如 `is-§`）会保护所有同前缀的类，这是保守侧的正确答案。

### 教训：扫描前先核口径

第一次扫完的「差集 0」看起来是结论，其实是**扫错了范围**。
判断口径对不对的办法很便宜：**把统计出的数量与历史记录比**——
595 vs ADR 记的 1,356 差了 2.3 倍，立刻能发现漏了文件。
只报「差集 0」而不报「扫了多少个」会让下一个人误以为已经覆盖全量。

**验证**：本批无代码改动，仅扫描与记录。

## ADR-ARCH-481 commands/mod.rs 上默认 grep 失效：扫描工具的口径坑

**背景**：ADR-ARCH-480 刚记下「扫描前先核口径」，这轮立刻又踩了一个同类坑——
**工具层面**的。

**现象**：`grep -c '#[tauri::command]' src-tauri/src/commands/mod.rs` 返回 **0**，
而这个文件里明明有 **46 个**命令。

**排查**：

- 文件里**没有** NUL 字节或控制字符（Python 逐字节查过）；
- `grep -a`（强制文本）返回 **49**；
- `LC_ALL=C grep` 返回 **49**；
- `rg`（ripgrep 16.0.0）返回 **49**。

所以是 **GNU grep 在 `C.UTF-8` locale 下把这个文件判成了二进制**，于是默认跳过它。
`rg` 与 `LC_ALL=C grep` 都正常。

**影响范围**：**孤例**。同批验证 `gateway/mod.rs`（87）与 `quota/mod.rs`（34）
在两种模式下结果一致，只有 `commands/mod.rs` 有这个问题。

**为什么值得记**：前几轮我写的扫描脚本里有几处用的是 `grep` 而不是 `rg`，
那些脚本**都漏了这个文件**——而它是全仓最大的源文件（383 KB / 10,072 行）。
如果下一个人用 `grep` 扫「零引用函数」「重复实现」，会得到「这个文件很干净」的错误结论。

**做法**：本批无代码改动。扫描 Rust 侧时**统一用 `rg`**（或 `LC_ALL=C grep`），
并在脚本里先核一遍「扫到的文件数是否等于仓库里的文件数」。

**验证**：`rg` 确认 46 个命令、名字各不相同（无重复实现）；`check:docs` 通过。

## ADR-ARCH-482 用 rg 重扫 Rust 顶层函数：两个口径坑与最终结论

**背景**：ADR-ARCH-481 记下 `commands/mod.rs` 上默认 `grep` 失效。这轮改用 `rg` 重扫 Rust 侧，
顺带发现**第二个口径坑**。

### 第一个坑：被检查方与引用方的范围不同

第一版脚本把含 `tests` 的文件**整体排除**，结果 `stats_query::literal_search_matches`
被判成零引用——但它被 `commands/local_stats_v2_tests.rs` 引用了 2 处。

**正确口径**：`被检查方` 只看生产文件，**`引用方` 必须含测试**。
排除测试是为了「不把测试辅助函数当死代码」，不是为了「忽略测试的引用」。

### 第二个坑：`#[test]` 函数被当成顶层函数

修正后仍报 9 个 `price_override_dry_run.rs` 的函数零引用——它们是 `#[test] fn the_dry_run_*`，
而该文件**整个就是测试模块**（没有 `#[cfg(test)]` 标记，所以我的「截到 `#[cfg(test)]` 为止」
没起作用）。这类文件该在「被检查方」里排除。

### 最终结论

按正确口径（`rg` 取文件 + 引用方含测试 + 排除 `*_tests.rs` / `*_test.rs` / oracle）：

- 282 个 Rust 文件、205 个生产文件；
- 顶层函数零引用**只有 1 个**：`cache.rs::age_secs`——ADR-ARCH-045 已决策保留
  （注释写明「诊断辅助，等设置面板接线」）；
- `commands/mod.rs` 的 **46 个命令**名字各不相同、无重复实现、无零引用。

**所以 ADR-ARCH-481 担心的「前几轮扫描漏了最大文件」影响有限**：
用 `rg` 补扫后没有新发现。但口径坑本身要记——下一个人若用 `grep` 或
「整体排除测试文件」的方式扫，会得到错误结论。

**验证**：本批无代码改动，仅扫描与记录。

## ADR-ARCH-483 两个同步 SQL 的待清理子句：收拢要引入宏，改补守护测试

**背景**：`commands/mod.rs` 的 `PENDING_SYNC_WORK_SQL` 与 `RAW_SYNC_LOGS_SQL` 里，
「本机这台机器上、尚未清理完的 codex 记录不算待同步」这段 9 行子句**逐字出现两次**。
它决定「哪些行还要同步」——两处漂开时，一条记录会在一个查询里算待同步、
在另一个里算已同步，表现为「同步卡住不前进」或「同一批数据反复上传」，
而 SQL 文本没有任何类型或测试会提醒。

**尝试收拢并放弃**：`concat!` 只接受字面量，常量引用过不了编译
（实测报 `expected a literal`）。可行替代是 `macro_rules!`（实测能编译通过），
但**为 2 处引入一个宏**——读代码的人要多一层间接才能看到完整 SQL。
两次尝试都在中途失败并回退，风险收益比不划算。

**改做的事**：`project_dimension_guard_tests` 加一条守护测试，
从两个常量里各提取该子句后断言逐字相等。

**为什么这一步更值**：它零风险，且把「漂开」从「要人记得两处要一起改」变成
「改一处就红」。即使永远不收拢，这个不变量也守住了。

**负向验证**：把 `RAW_SYNC_LOGS_SQL` 里的 `ready = 0` 改成 `1`，测试立刻报
「两个 SQL 的待清理排除子句漂开了」；恢复后通过。

**提取子句的手法**：从 `AND NOT (` 起、到 `AND p.ready = 0` 之后**数两个右括号**为止——
子句以两个 `)` 收尾且中间有换行与缩进，所以不能用 `find("))")`（第一次就是这么写错的，
报「子句要闭合」）。

**验证**：`cargo fmt --check` 通过、`clippy --all-targets -- -D warnings` 0 警告、
`cargo test --lib -- --test-threads=1` **1,767 passed**（基线 1,766 + 新增 1 条）、
负向验证通过。

## ADR-ARCH-484 昨日统计的 POST 收进 post_yesterday_rpc：两处逐字相同的八行

**背景**：`fetch_cloud_yesterday_uncached` 里「新签名」与「退回旧签名」两条路径
各写一遍**逐字相同**的八行：

```rust
context.session_lease.ensure_current(app)?;
let res = context.client.post(&url)
    .header("apikey", &context.config.supabase_key)
    .header("Authorization", format!("Bearer {}", context.session.access_token))
    .header("Content-Type", "application/json")
    .json(&payload).send().await
    .map_err(|e| format!("Cloud yesterday request failed: {}", e))?;
context.session_lease.ensure_current(app)?;
```

**为什么值得收**：这段里有两处**容易漏的守卫**——发出前后各一次会话租约校验。
漏掉任一次，只在「同步期间会话刚好失效」时暴露（发出前漏 → 用了已失效的会话发请求；
发出后漏 → 采用已被抢占的结果），而那正是最难复现的一类。

**做法**：抽 `async fn post_yesterday_rpc(app, context, url, payload)`，两处调用。
净变化 +2 行（函数签名与文档比省下的多）。

**与 ADR-ARCH-483 的区别**：那条放弃收拢是因为 `concat!` 只接受字面量、
收拢 2 处 SQL 片段必须引入宏；这里是普通函数抽取，不需要宏，
且守卫逻辑比 SQL 文本更容易写错。

**验证**：`cargo fmt --check` 通过、`clippy --all-targets -- -D warnings` 0 警告、
`cargo test --lib -- --test-threads=1` 1,767 passed / 0 failed（与基线一致）、
`check:architecture` 通过（状态页 `commands/mod.rs` 行数同步 10,072→10,074）。

## ADR-ARCH-485 mod.rs 剩余重复块核完：cfg 分支与泛型重载都不是重复

**背景**：ADR-ARCH-484 收拢了 `post_yesterday_rpc` 之后，`commands/mod.rs` 里还剩 8 组
「8 行逐字相同」的块。逐个核完，结论如下。

| 行 | 性质 | 判定 |
|---|---|---|
| 5415 / 5556 | `build_local_behavior_analysis` 与 `build_local_behavior_analysis_with_limit<const SESSION_LIMIT>` 的**参数列表相同** | 后者是泛型重载、前者委托给它——**正确的复用**，不是重复 |
| 5878 / 5968 | 四个查询函数都调 `append_stats_filters_with_entity` 拼 SQL | 调同一个辅助函数不是重复实现 |
| 7741 / 7760 | 壁纸更新的 `#[cfg(target_os = "macos")]` 与 `#[cfg(not(target_os = "macos"))]` 两个分支 | **条件编译**——运行时只有一份生效，从不同时存在 |
| 8100-8104 / 8146-8150 | 上一轮那个 SQL 子句（5 个重叠窗口） | ADR-ARCH-483 已决策：守护测试已补，收拢需引入宏 |

**7741 / 7760 那组特别值得写清**：文本上看是「6 行逐字相同」，
但它们分处 `#[cfg(target_os = "macos")]` 与 `#[cfg(not(target_os = "macos"))]` 两个块里。
**条件编译的两个分支从不同时编译进同一个二进制**——收拢它们要把 `cfg` 提到辅助函数，
而两个分支的差异（macOS 走动态背景 / 其他平台走静态 PNG）本身就是要分开编译的。

**判断标准（补充 ADR-ARCH-474 的清单）**：
文本相同还要看**它们是否会同时存在于一次构建里**。
`cfg` 分支、泛型重载、trait 实现这三类即使文本相同也不是重复。

**验证**：本批无代码改动，仅核实与记录。

## ADR-ARCH-486 扫「同名不同值」的跨端常量：绝大多数是巧合同名

**背景**：ADR-ARCH-477/478 扫的是「同名**同值**」的跨端常量（给 7 个加了契约测试）。
这轮扫另一半：**同名但取值不同**——如果它们指同一概念，那就是口径漂移。

**结果**：扫出的命中**全部是巧合同名**，逐个核实如下。

| 常量 | 取值 | 为什么不是漂移 |
|---|---|---|
| `MAX_RESPONSE_BYTES` | Rust 6 个文件里 2/8/12/16/32/256 | 各自限制**不同的响应体**（价格表 / 模型目录 / RPC / 自定义端点…），不是同一上限 |
| `POLL_MS` | Kotlin 5_000 / TS 30_000 | 安卓路由轮询 vs 前端健康检查，**不同节奏** |
| `MAX_PROVIDERS` | Kotlin 8 / Rust 8 与 64 | 一个限快照里的供应商数、一个限存储条目数 |
| `PAGE_SIZE` | Rust 2048 / 500 / TS 50 | 账目分页 / 设备迁移分页 / 请求日志分页，三种不同数据 |
| `LABEL_MAX_CHARS` | Rust 128 / TS 256 | Rust 是**项目索引标签**的 code point 上限；TS 是**行为分析项目名**的数据库约束——注释各自写了依据 |
| `KEY_ACCOUNT` / `MODEL` / `PROVIDER` | 各处不同 | 键名常量，同名但语义不同 |

**判断标准（再补一条）**：常量名相同**不等于**同一概念。要看它的**注释写的约束对象**——
`LABEL_MAX_CHARS` 两处的注释分别写「Hard cap on code points」与「Index constraint on a stored folder name」，
一眼能看出约束的是不同字段。

**验证**：本批无代码改动，仅扫描与记录。

## ADR-ARCH-487 路由动画的时序只留一处：V2RoutingStage 改用 WallpaperTimeline

**背景**：`wallpaper/WallpaperTimeline` 与 `ui/routing/V2RoutingStage` 各定义一份
**逐字相同**的三个常量：`SEGMENT_MS = 700` / 段间隔 `250` / `MAX_PLAY_MS = 4_000`。

**为什么是同一概念**：`WallpaperTimeline` 的注释写着「数字与桌面路由舞台一致
（`docs/design/routing-animation-v1.md`「动画时序」）」——它就是这套时序的权威定义；
而 `V2RoutingStage` 的用法（`perSegment = minOf(SEGMENT_MS, MAX_PLAY_MS / segments)`）
与 `WallpaperTimeline.plan(hopCount)` 算的是同一件事：每段 0.7 秒、总时长压到 4 秒内。

**为什么值得收**：漂开时**壁纸与看板的路由动画快慢会不同**——用户看得出，
而两处都只是数字，没有类型或测试会提醒（`WallpaperTimeline` 有单测，
`V2RoutingStage` 那三个是 `private`）。

**做法**：`V2RoutingStage` 删本地常量，改为 `private val SEGMENT_MS get() = WallpaperTimeline.SEGMENT_MS.toInt()` 等。
用 `val` + `get()` 而不是 `const`：后者要求编译期字面量，跨对象引用过不了。

**验证**：`compileDebugKotlin` 通过、`testDebugUnitTest` 986 条（与基线一致）、`lintDebug` 通过。

## ADR-ARCH-488 已扫尽角度清单的完整版：13 个角度与各自的收尾结论

**背景**：ADR-ARCH-479 列过一份「已扫尽的角度清单」，但之后几轮又新增了多个角度。
这轮把清单补完整——**每个角度写清扫出什么、收拢了什么、为什么剩下的不收**。

| # | 角度 | 收拢了什么 | 剩余为什么不收 |
|---|---|---|---|
| 1 | 函数体逐字相同且跨文件 | 多处（Rust 侧 ADR-ARCH-470/471/472/473/484） | `cfg` 分支、泛型重载、trait 实现不是重复（ADR-ARCH-485） |
| 2 | 同名函数跨文件 | — | 前端 18 组全部语义不同（ADR-ARCH-474） |
| 3 | 单语句纯转发 | Rust 删 2 处 `read_bounded`（ADR-ARCH-473） | 安卓 36 个都给调用点业务名字或封装易拼错细节（ADR-ARCH-474） |
| 4 | 类成员函数零引用 | 安卓删 2 个（ADR-ARCH-475） | Rust 0 个（ADR-ARCH-476） |
| 5 | 前端 export 零引用 | — | `quotaPercent` 只服务契约测试，删了测试更冗长（ADR-ARCH-476） |
| 6 | 顶层函数零引用 | 安卓删 6 个（ADR-ARCH-460） | Rust 只剩 `cache.rs::age_secs`，ADR-ARCH-045 已决策保留 |
| 7 | 跨语言同名**同值**常量 | 7 个加契约测试（ADR-ARCH-477/478） | — |
| 8 | 跨语言同名**不同值**常量 | — | 全部巧合同名，看注释写的约束对象（ADR-ARCH-486） |
| 9 | 跨语言同值**不同名**常量 | — | 全部不同概念（ADR-ARCH-487 前的扫描） |
| 10 | 安卓内同名常量跨文件 | 路由动画时序收进 `WallpaperTimeline`（ADR-ARCH-487） | `PREFS_NAME`/`KEY_ALIAS`/`CACHE_SCHEMA_VERSION` 是各自存储键与 schema 版本；`HEADER_DP`/`ROW_DP` 是两个挂件的刻意不同版面 |
| 11 | 跨端 RPC 名 | — | 22 个分布合理；v2/v3 并存是版本协商（ADR-ARCH-479） |
| 12 | 前端词表键 vs 安卓资源键 | — | 零重叠（ADR-ARCH-479） |
| 13 | CSS 类名死活 | — | 28 个 CSS 文件、823 个类名，差集 0（ADR-ARCH-480） |

### 还没扫的

- **`commands/mod.rs` 的 46 个命令拆分**：受 ADR-ARCH-114 的并发边界约束，需专门窗口。
- **Rust 侧的 `impl` 块内联常量**：已扫（ADR-ARCH-489），4 组全是外部平台 API 常量，不收。

### 扫描工具的三条口径坑（都会导致错误结论）

1. **`grep` 在 `commands/mod.rs` 上失效**（ADR-ARCH-481）：`C.UTF-8` locale 下被判成二进制，
   返回 0 而实际有 46 个命令。**统一用 `rg` 或 `LC_ALL=C grep`**。
2. **引用方必须含测试**（ADR-ARCH-482）：被检查方只看生产文件，但排除测试文件做引用方
   会把「被测试引用」的函数误判成死代码。
3. **扫描前先核口径**（ADR-ARCH-480）：把统计出的数量与历史记录比——
   595 vs ADR 记的 1,356 差 2.3 倍，立刻能发现漏了文件。

**验证**：本批无代码改动，仅整理清单。

## ADR-ARCH-489 impl 块内联常量扫完：4 组全是外部平台 API 常量

**背景**：ADR-ARCH-488 把「Rust 的 `impl` 块内联常量」列为还没扫的角度。这轮扫完。

| 常量 | 值 | 出现处 | 性质 |
|---|---|---|---|
| `CAN_JOIN_ALL_SPACES` | `1 << 0` | `macos_wallpaper_window.rs` / `widget_window.rs` | macOS AppKit 公开常量 |
| `STATIONARY` | `1 << 4` | 同上 | 同上 |
| `CREATE_NO_WINDOW` | `0x0800_0000` | `quota/claude_setup.rs` / `quota/codex_app_server.rs` | Windows API 常量 |
| `PARSER_VERSION` | `1` | `scanner/other_tools/marvis.rs` / `opencode.rs` | 各自解析器的版本 |

**为什么不收**：前三组是**外部平台 API 定义的字面量**——
`macos_wallpaper_window.rs` 的注释写着「Public NSWindowCollectionBehavior values from AppKit/NSWindow.h」，
`widget_window.rs` 的注释还明确说「与 `macos_wallpaper_window.rs` 相同的两个常量」。
它们不是业务口径，是**别人定的值**：收拢成一个共享常量会让「这个值来自 AppKit」这件事变得不透明，
而两处各写一份反而让读者知道这是平台 API。

**判断标准（再补一条）**：**外部 API / 协议定义的常量**不属于「唯一真相来源」的治理范围——
真相在平台文档里，不在本仓。这与 ADR-ARCH-477/478 守的那些**业务口径常量**（
`MAX_FEE`、`MAX_WEIGHT`、`UNKNOWN_AGENT`）性质不同：后者是我们自己定的，漂开就是 bug。

**验证**：本批无代码改动，仅扫描与记录。

## ADR-ARCH-490 任务池里有过时记录：核实两条「待清理/待决定」的现状

**背景**：ADR-ARCH-489 之后本轮继续找可做的改进，读任务池时发现一条**过时记录**。

### 已过时的一条（已更新任务池）

任务池的「死代码审计（2026-11-28）」表里写着：
`commands/mod.rs::{append_stats_filters, get_cloud_stats_impl}` — **待清理**：在途分支占用的文件，等拆分时一并处理。

**2026-12-06 核实**：

- `append_stats_filters` **已不存在**——它被重命名为 `append_stats_filters_with_entity` 并搬进
  `commands/stats_rows.rs`，现有 8 处调用（`mod.rs` 4 + `stats_perf_oracle` 2 + `usage_dimension_days` 1 + `stats_rows` 1）；
- `get_cloud_stats_impl` **已不存在**（现存的是 `get_cloud_stats_for_query_impl`）。

这条记录是 2026-11-28 的快照，之后的拆分已经把它清掉了。**留着它会让下一个人去找一个不存在的东西清理。**

### 未过时的一条

同一张表里的 `wallpaper.rs::draw_lockscreen_{main_trend,kpi_panel,tool_distribution_panel}`
（**待维护者决定**，336 行未用的锁屏布局）核实后**仍然成立**：三个函数都在 `wallpaper/lockscreen.rs`、
都标着 `#[allow(dead_code)]`、都只有定义无调用。它们与任务池 (S) 里那 19 个安卓「未接线」组件
是同一类——无替代物，保留并问人。

### 为什么值得记

任务池开头写着「**证据里的数字是「测量那天」的**：读到某个数字时先重测一次再据此判断工作量」。
这条规则对**计数**成立，但**具体标识符**更容易过时——函数被重命名或删除后，
记录里的名字就指向了不存在的东西，而「先重测」对标识符不适用（重测什么？）。

**做法**：本批只更新任务池里那条过时记录，并把核实结论写在这里。

**验证**：`check:docs` 与 `check:sensitive` 通过。

## ADR-ARCH-491 有上限的 HTTP 响应体读取只留一处：bounded_http.rs

**背景**：`commands/price_feed`（在线价格表）与 `models_dev`（模型目录）各写一遍
**逐字相同**的约 20 行：GET → 查状态 → 查 `Content-Length` → 流式读 chunk 并累计字节数上限。
差异只有上限值（2 MB / 12 MB）、URL 与错误文案（「服务器」/「接口」）。

**为什么值得收**：这段最容易写错的是**两道上限检查**——先看 `Content-Length`、
再在流式读取里累计。**只写第一道**时，chunked 响应（没有 `Content-Length`）会一路读进内存；
**只写第二道**时，超大响应会先被整个读进来才检查。两种漏法都不会报错，
只在对方服务器用 chunked 传输时暴露。

**做法**：新建 `src-tauri/src/bounded_http.rs` 导出
`fetch_bounded_bytes(client, url, max_bytes, label)`；两处改为委托。
`label` 参数保持各自的错误文案说法——那是有意的差异。

**与 ADR-ARCH-463 那组的区别**：那条记的是 `gateway/anthropic.rs` 与 `gateway/convert.rs` 的
校验文案重复，结论是「两个不同协议，不合并」。这组不同——**两处读的是同一件事**
（带上限的 HTTP 响应体），只有上限值与文案不同。

**怎么找到的**：ADR-ARCH-490 核实任务池时顺手重测了 (W) 条目的重复中文消息（28 → 27 条），
在 27 条里看到 `price_feed.rs` / `models_dev.rs` 的三条网络错误文案，
顺着查下去发现它们背后是同一段逻辑的两份实现——**重复的文案只是重复逻辑的表象**。

**验证**：`cargo fmt --check` 通过、`clippy --all-targets -- -D warnings` 0 警告、
`cargo test --lib -- --test-threads=1` 1,767 passed / 0 failed（与基线一致）、
`check:architecture` 通过（新模块已登记进架构地图的「共享机制」表）。

## ADR-ARCH-492 「拆分模型名 + 找启用供应商」只留一处：resolve_enabled_provider

**背景**：`gateway/mod.rs` 的 `check_agent_model` 与 `gateway/server.rs` 的 `find_provider`
各写一遍**逐字相同**的七行与两条错误文案：按 `/` 拆出 `供应商ID/模型` → 找已启用的供应商 →
找不到就给「模型名需要写成 供应商ID/模型。」或「没有启用的供应商。」。

**为什么值得收**：这是**同一次请求的两个阶段**——`check_agent_model` 在校验阶段、
`find_provider` 在实际转发阶段。漂开时会出现「校验通过但转发拒绝」或反过来，
表现为「模型列表里明明有、却报没有启用的供应商」这类难复现的错；
而两条路径的测试各自都绿。

**做法**：`gateway/mod.rs` 加 `pub(crate) fn resolve_enabled_provider(providers, model)`，
两处改为调用。`check_agent_model` 保留它自己更完整的部分（路由组前缀、模型名合法性、软警告）。

**与 ADR-ARCH-463 那组的区别**：那条记的是 `anthropic.rs` / `convert.rs` 的校验文案重复，
结论「两个不同协议，不合并」。这组不同——两处做的是**同一件事**，
只是 `check_agent_model` 在它前面多做了几项检查。

**怎么找到的**：沿 ADR-ARCH-491 的路径——重复的文案只是重复逻辑的表象。
在 25 条重复中文文案里看到这两处的两条模型名错误文案，查下去发现背后是同一段逻辑。

**验证**：`cargo fmt --check` 通过、`clippy --all-targets -- -D warnings` 0 警告、
`cargo test --lib -- --test-threads=1` 1,767 passed / 0 failed（与基线一致）。

## ADR-ARCH-493 三组「模型名/接口地址」重复文案核实：都不合并，理由各不同

**背景**：ADR-ARCH-491/492 连续两轮沿「重复文案 → 重复逻辑」找到实质改进。
这轮把 23 条重复文案里剩下的三组「模型名/接口地址」逐个核实，**结论都不合并**，
但**理由各不相同**——写清楚是为了让下一个人不必重新推导。

| 重复文案 | 出现处 | 为什么不合并 |
|---|---|---|
| 模型名「{model}」无效。 | `gateway/mod.rs` / `gateway/store.rs` | **两个不同对象的校验**：前者校验**请求里的模型名**（上限 160 字节、查空白与控制字符），后者校验**供应商配置里保存的模型列表**（上限 128 字节、只查空白）。阈值与检查项都不同，合并会强行统一两个本该不同的上限 |
| 接口地址缺少主机名。 | `gateway/policy.rs`（`classify` 与 `resolve`）| **同一文件内同一行写两次**（`url.host_str().ok_or_else(...)`）。抽成 `host_of(url)` 技术上可行，但两行极简、抽完多一层间接——按 Deletion Test，删掉抽象后扩散的量只有 2 行，不值得 |
| 供应商接口地址无效。 | `gateway/probe.rs`（`models_url`）/ `gateway/server.rs`（`upstream_url`）| **两条不同路径**：前者拼「模型列表端点」、后者拼「实际转发端点」，按 wire 类型拼不同后缀，只是共用同一个错误文案 |

**`policy.rs` 那组值得单独说**：它是**同一文件内的真重复**（`resolve` 最后会调 `classify`，
而两者开头都查 `host_str`）。但收拢它要给一个 2 行的操作加一层间接，
而收益只是「错误文案只有一个地方」——这两行的错误文案不会被单独改动。**判定不值得。**

**判断标准（再补一条）**：收拢的收益要看**这段逻辑有多容易被写错**，
不只是「有两份」。`resolve_enabled_provider`（ADR-ARCH-492）值得收是因为它有七行且
两个阶段漂开会导致「校验通过但转发拒绝」；`host_str` 那两行不值得是因为它只有一行且不会漂开。

**验证**：本批无代码改动，仅核实与记录；`cargo test --lib` 1,767 passed（基线正常）。

## ADR-ARCH-494 23 条重复文案全部核实完 + map_err 惯用法不收拢

**背景**：ADR-ARCH-491/492 沿「重复文案 → 重复逻辑」找到两处实质改进，ADR-ARCH-493 核实了
三组不合并。这轮把 23 条**全部核实完**，并检查了一个新角度（错误转换惯用法）。

### 剩余几组的判定

| 重复文案 | 出现处 | 判定 |
|---|---|---|
| 路由组没有可用成员。 | `request_log.rs` / `server.rs` | **同一错误的两处消费**（一个写日志、一个返响应），不是两份逻辑。跨模块共享一个 12 字常量收益极低 |
| 凭据读取繁忙，请稍后重试。 | `routing_health.rs` / `server.rs` | **三处语义与措辞都不同**：转发路径的信号量满、后台健康探测的另一条路径（「凭据读取繁忙。」无「请稍后重试」）、以及测试夹具里的模拟数据 |
| 保存设置失败 | `autostart.rs` / `autostart/linux.rs` | 两处都在**测试代码**里（模拟保存失败的场景），不是生产逻辑 |
| 价格表必须是 JSON 对象 | `commands/mod.rs` / `commands/price_feed.rs` | 同一条校验规则的两层（命令入口与解析器），各在自己的层做——不合并 |

### 新角度：`map_err` 惯用法不收拢

Rust 侧有 **393 处** `.map_err(|e| e.to_string())` 与 **180 处** `.map_err(|_| "…".to_string())`，
而全仓**没有**统一的错误转换助手。

**不收拢**：这是 Rust 把 `Result<T, E: Display>` 转成 `Result<T, String>` 的**标准惯用法**，
`to_string()` 本身零成本。抽成 `fn err_str(e: impl Display) -> String` 会让 573 个调用点各多一层函数调用，
而按 Deletion Test，删掉这个抽象**复杂性不会扩散**——因为惯用法本身就是最简形式。

**判断标准（再补一条）**：**语言惯用法不属于重复实现**。
这与 ADR-ARCH-489 的「外部平台 API 常量」同类——不是我们定的规则，是语言/平台的标准写法。

**验证**：本批无代码改动，仅扫描与记录。

## ADR-ARCH-495 任务池 (W) 从「等拍板」改为「已核实完」：第二条过时记录

**背景**：ADR-ARCH-490 发现任务池里有一条过时记录（`append_stats_filters` 已重命名）。
这轮又发现第二条——(W) 条目写着「**等拍板哪些是同一语义**」，
但 ADR-ARCH-491/492/493/494 已经把 23 条**逐条核实完**了。

**过时的不只是数字**：条目标题与「为什么没当场统一」那段都还在说「要拍板」，
而实际状态是每一条都已有明确判定与依据。留着它会让下一个人以为还有 23 条待决策，
重新去拍一个已经拍过的问题。

**实际状态**（写进任务池）：

- 实测 **23 条**（历史：ADR-ARCH-440 记 33 条/73 处 → ADR-ARCH-463 复测 28 条 → 现 23 条）；
- **2 条背后是真重复逻辑并已收拢**：`bounded_http.rs`（ADR-ARCH-491）、
  `resolve_enabled_provider`（ADR-ARCH-492）；
- **其余 21 条逐条判定不合并**，理由分别是「两个不同协议」「两个不同对象的校验（阈值不同）」
  「同一错误的两处消费」「三处语义与措辞都不同」「测试代码里的模拟数据」。

**拍板的问题已经不存在**：原条目要拍的是「哪些位置属于同一句话」，
而现在每一条都已有判定与依据——判断依据就是 ADR-ARCH-493 补的那条标准：
**收拢的收益要看这段逻辑有多容易被写错，不只是「有两份」**。

**为什么值得记**：这与 ADR-ARCH-490 是同一类问题——任务池的记录会过时。
但这次更隐蔽：数字过时（33 → 23）任务池开头已经提醒「先重测」，
而**结论过时**（「等拍板」→ 已核实完）没有任何机制提醒。
做法：每轮收尾时把**已核实完的条目**从任务池里改掉状态，不只是更新数字。

**验证**：本批无代码改动，仅更新任务池；`check:docs` 与 `check:sensitive` 通过。

---

## ADR-ARCH-496 后端备份清单只留一处：三份字段相同的 struct 收进 `AgentBackupView`

**背景**：ADR-ARCH-464 把前端的两份备份清单收成了 `AgentBackup`（`src/types.ts`），
但当时只看了前端。后端同一个线协议类型仍然有三份：

- `gateway/agent_config.rs` 的 `AgentBackupView`；
- `gateway/codex_config.rs` 的 `CodexBackupView`；
- `quota/claude_setup.rs` 的 `ClaudeStatuslineBackup`。

三者字段完全相同（`created_at` / `original_existed` /
`restorable_without_force`），修饰也相同（`Debug` + `Serialize` +
`rename_all = "camelCase"`）。

**为什么值得收**：这是「唯一真相来源」的直接违反，而且它比大多数重复更危险：
后端加一个字段要改三处，而漏改一处只表现为「某个面板少一个字段」——
不报错、不会有测试红，因为字段全是可选语义（缺了只是不展示）。
这正是 ADR-ARCH-493 补的那条标准：收拢收益要看「这段逻辑多容易被写错」，
而不是「有两份」——这里的写错方式就是「忘记改其中一处」。

**放在哪**：`gateway/agent_config.rs` 的 `AgentBackupView` 作为权威定义，
经 `gateway/mod.rs` 导出（`pub use agent_config::AgentBackupView`）。
理由与 ADR-ARCH-464 同类：两个消费方都在用，而 `gateway` 已是
`quota/claude_setup.rs` 的现成依赖（它本来就 `use crate::gateway::{atomic_write, line_diff, version}`），
所以不新增任何依赖方向（`gateway` 不依赖 `quota`，方向仍是单向的）。

**为什么不留别名**：改法上有一个看似更安全的选择——
`pub use super::agent_config::AgentBackupView as CodexBackupView`，把旧名字留成别名。已试过并放弃：
别名不带来任何语义信息（两个旧名字一个按工具命名、一个按用途命名，
但字段与修饰完全一样），只会让下一个人以为它们是不同的类型，
于是又回到「后端有三个备份清单类型」的错觉里。按 Deletion Test：删掉别名后
复杂性消失（调用方只多写一个实际类型名），而不是扩散，所以别名该删。

**做法**：

- `agent_config.rs` 的 `AgentBackupView` 留作权威定义，补文档说明。
- `gateway/mod.rs` 新增 `pub use agent_config::AgentBackupView;`。
- `codex_config.rs` 删本地 struct，改为从 `super::agent_config` 导入；
  字段名、构造点（`inspect`）不变。
- `quota/claude_setup.rs` 删本地 struct，改为从 `crate::gateway` 导入；
  公开函数 `backup()` 的返回类型不变。
- `commands/mod.rs` 的 `ClaudeQuotaSetup.backup` 字段类型改为 `crate::gateway::AgentBackupView`。
- `tests/quota_parser.rs` 的测试 crate 把 `src/` 按路径原样编入（它自己有一个
  `mod gateway` 垫片），所以它的基子里跟着加一条
  `pub(crate) use crate::agent_config::AgentBackupView;`——而不是在测试里重定义一份。

**线协议不变**：三处的序列化字段名与前端 `AgentBackup` 一致，
本批不改任何字段、不改任何命令返回形状。

**防回归**：新增第 43 条判据 `findDuplicateBackupViewStructs`：任何 Rust 文件里出现「这三个字段
同时在一个 struct 体里」就报违规，权威定义（`gateway/agent_config.rs` 的 `AgentBackupView`）白名单。
为什么不用名字白名单：三个字段同时出现的概率极低，而它们本身就是这个线协议的
识别指纹；而名字白名单会在别人换个名字（比如按新工具命名）时直接失效。
这也是本条最容易复发的地方：下次接入新工具时「顺手写一个备份 struct」是最自然的做法，
而它的后果到人看面板为止都不会红。

**验证**：`cargo fmt --check` 通过；`cargo clippy --all-targets -- -D warnings` 通过；
`cargo test -- --test-threads=1` 全绿（lib 1,767 + quota_parser 267 + cli 5，0 失败）；
`test:architecture` 96 → **98 条**全绿；`check:architecture` 通过（246 个模块、1059 条内部依赖）。
`scripts.md` 与 `README.md` 的判据数同步（原 README 写的 40 条已过时，一并改为 43）。
---

## ADR-ARCH-497 后端接入结果与恢复结果也只留一份：同一批收拢的另外两组

**背景**：ADR-ARCH-496 收拢备份清单时，用「字段集合相同」扫了全部 Rust struct，
发现同一个线协议还有另外两组重复：

| 权威（`gateway/agent_config.rs`） | 重复（`gateway/codex_config.rs`） | 字段 |
|---|---|---|
| `AgentApplyResult` | `CodexApplyResult` | `config_path` / `changed` / `version` / `backup_created` |
| `AgentRestoreResult` | `CodexRestoreResult` | `config_path` / `removed` / `version` |

两组的字段与修饰（`Debug` + `Serialize` + `rename_all = "camelCase"`）逐字相同。

**与 496 同类但更明确**：前端 `src/features/gateway/types.ts` **一直只定义一份**
`AgentApplyResult` / `AgentRestoreResult`，而 `api.ts` 里 `codexApply` / `codexRestore`
返回的正是这两个类型——也就是说后端的两份 struct 从来就没有对应的第二个前端类型，
`CodexApplyResult` 只是后端内部多写的一份形状。

**为什么值得收**：与备份清单同一个理由——加一个字段要改两处，漏改一处只表现为
「某个面板少一个字段」，而字段全是可选语义，编译与测试都不会红。

**做法**：

- `codex_config.rs` 删两份本地 struct，`apply()` / `restore()` 的返回类型改为
  `agent_config` 的 `AgentApplyResult` / `AgentRestoreResult`（构造点字段不变）；
- `gateway/mod.rs` 的导出与 `codex_apply` / `codex_restore` 签名跟着改，
  删掉 `pub use codex_config::{CodexApplyResult, CodexRestoreResult}`；
- 同样不留别名。

**线协议不变**：字段名、命令返回形状与前端类型都不变，本批不改任何对外行为。

**防回归**：把 ADR-ARCH-496 的判据从「只守备份清单」扩成
`findDuplicateWireProtocolStructs`，守三组字段指纹（`WIRE_PROTOCOL_FIELDS`）；
权威文件 `gateway/agent_config.rs` 整体白名单。
为什么按字段指纹而不是按名字：名字白名单在别人换个名字（例如按新工具命名）时直接失效，
而「这组字段同时出现在一个 struct 体里」本身就是这个线协议的识别指纹。

**验证**：`cargo fmt --check` 与 `cargo clippy --all-targets -- -D warnings` 通过；
`cargo test -- --test-threads=1` 全绿（lib 1,767 + quota_parser 267 + cli 5，0 失败）；
`test:architecture` 98 条全绿；`check:architecture` 通过（246 个模块、1059 条内部依赖）。

## ADR-ARCH-498 限流状态读写只留一处：两条来源共用 `quota/mod.rs`

**背景**：用「字段集合相同」扫 Rust struct 时发现 `quota/custom.rs` 与
`quota/balance/mod.rs` 各有一份 `RateLimitState`（`schema_version` / `retry_at` /
`consecutive_limits`），连修饰与两个常量（`RATE_LIMIT_STATE_SCHEMA_VERSION = 1`、
`MAX_RATE_LIMIT_STATE_BYTES = 1_024`）都逐字相同。

**这不是巧合，是同一批收拢的遗漏**：更早的 ADR 已把「退避秒数」
（`rate_limit_backoff_seconds`）与「`Retry-After` 解析」（`retry_after_seconds`）抽进
`quota/mod.rs`，理由写的是「两条路径只差在服务商 id 从哪来」。但**状态读写这一层没跟着走**，
于是「读状态 → 校验 → 退避 → 写回」仍是两套。

**漂移风险是真实的，不只是「有两份」**：两处校验规则的**语义相同而写法不同**——
`custom.rs` 用 `match` + 提前返回，`balance/mod.rs` 用 `and_then` +
`valid.then_some`。改一处（比如放宽 `retry_at` 的合法区间）必然漏另一处，
而后果是「某一条来源的限流状态被静默丢弃」，不会有编译或测试报错。
`register_rate_limit` 则是逐字相同的两份。

**做法**：

- `quota/mod.rs` 新增权威的 `RateLimitState`、两个常量与四个操作
  （`load_rate_limit_state_unlocked` / `rate_limit_is_active` /
  `register_rate_limit` / `clear_rate_limit`），**按 `file_name` 参数化**；
- 两个调用方各留一个按本地参数取文件名的薄封装
  （`&CustomQuotaEndpointConfig` / `&str` provider_id）——
  两条路径真正的差异只有「文件名怎么拼」（`quota_rate_custom_*` vs `quota_rate_balance_*`），
  这层封装不隐藏任何复杂性，只是把本地参数换算成文件名；
- 校验规则统一取 `balance/mod.rs` 的 `and_then` 写法（两处语义等价）；
- 删掉两处的本地 struct、两个常量与四个函数。

**对外行为不变**：文件名、schema 版本、体积上限、退避策略与校验区间都没改，
`custom_response.rs` 与 `balance` 的调用点签名不变。

**为什么不用 Deletion Test 删掉那层薄封装**：删掉后「文件名怎么拼」会扩散到
每个调用点（`custom_response.rs` 三处、`balance` 三处、测试若干），
每次都要 `rate_limit_file_name(...)` 一次——这正是 Deletion Test 说的「复杂性扩散」，
所以保留。

**验证**：`cargo fmt --check` 与 `cargo clippy --all-targets -- -D warnings` 通过；
`cargo test -- --test-threads=1` 全绿（lib 1,767 + quota_parser 267 + cli 5，0 失败）。
---

## ADR-ARCH-499 续期失败也算 Unauthorized：判断只留在 classify 里

**背景**：任务池 (X) 记着安卓三份 `*ReadFailure` 枚举（`RhythmReadFailure` /
`RoutingReadFailure` / `DimensionsReadFailure`）取值逐字相同、`classify` 骨架相同，
标着「等拍板是否算同一语义」，并列出三条「实质差异」。

**核实后有两条不成立**：

1. 条目写「三个 `FormatException` 是三个独立类型，判『返回体不符合契约』没有共同父类可判」——
   实测三者**都继承 `IllegalArgumentException`**（`UsageDimensions.kt:97`、
   `RoutingSnapshots.kt:90`、`ActivityRhythm.kt` 同款），共同父类是有的。
2. 条目写「维度那份多判一条 `DashboardAuthExpiredException`，合并后要么全量加上（改变另两个模块的行为），
   要么保留分支（那就不是一份实现）」——实测这**不是产品语义差异，而是判断位置不一致**：
   - 维度与路由**都**经 `DashboardRepository.readWithStoredSession` 读取，都可能收到这个异常
     （它由 `refreshToken` 在 `gateway.refresh` 返回 400..403 时抛出）；
   - 维度把判断放在 `classify` 里；
   - 路由的 `classify` **不认它**，于是 `WallpaperReader.kt` 在 `classify` **之外**
     单独 `catch (_: DashboardAuthExpiredException)` 补判成 `Unauthorized`；
   - rhythm 不走 `readWithStoredSession`，不判是对的。

**所以要修的不是「要不要统一」，而是「同一个判断为什么有两处」**：
`DashboardAuthExpiredException → Unauthorized` 这条语义此前由「classify 里一条」+
「classify 外一个 catch 分支」两处共同承担，而后者还让 `RoutingReadFailure.classify`
对壁纸路径失真（挂件与路由页走 classify，只有壁纸走补判）。

**做法**：

- `RoutingReadFailure.classify` 补 `error is DashboardAuthExpiredException -> Unauthorized`；
- `WallpaperReader` 删掉那个单独 catch 分支与随之不再使用的 import，
  续期失败由 `classify` 统一判为 `Unauthorized`；
- 补 `RoutingSnapshotsTest` 的 `classify` 单测（五条分支各锁一次）——
  此前 `RoutingReadFailure.classify` **一条单测都没有**，而维度那份有。

**行为不变**：壁纸路径的结果与改前逐字相同（原本也是 `Unauthorized`）；
变化只在于这个判断现在只有一个位置。

**(X) 剩下的部分仍然要拍板**：三个读取面是否统一成一个「RPC 读取失败的分类」通用实现 +
三个薄枚举，仍取决于「三个读取面在产品上是不是同一件事」，且三条 `render()` 映射到三套
不同的资源键（合并后要按来源分发，那是新增分支）。本条只修掉其中一处**不依赖拍板**的
判断位置重复，并把任务池里那两条已不成立的依据改掉。


**由此确立的扫描角度：「同一判断散在两处」不只存在于重复代码里**——
还包括「一个在分类函数里、一个在调用方的 catch 分支里」。按这个口径扫了全仓：

- 安卓 `catch` 后直接映射成 `*ReadFailure` 的只有刚修掉的那一处，其余 `catch` 都是
  改变控制流（`SessionRevokedException → return false`、
  `DashboardAuthExpiredException → transientFailure = false; break` 退出循环）或重新抛出
  `CancellationException`，与「给用户看什么原因」是不同职责，**不收**。
- `WidgetRefreshWriter.isTransient`（判 408/429/5xx 是否值得重试）与 `classify`
  （判 404 缺签名 / 401 / 格式错，给用户看什么原因）回答的是**两个不同问题**，
  判据不同、后果不同，**不收**。
- Rust 侧 `classify_failure` / `classify_app_server_error` 的调用点都是正常的错误传播。

**判定标准**：只有当两处做的是**同一个判断**（同样的输入 → 同样的结论，且结论被同样地使用）
时才是重复；如果一处改变控制流、另一处产生展示文案，那是两个职责。

**验证**：`testDebugUnitTest` **986 → 987 条、0 失败**；`lintDebug` 通过（唯一警告是
SDK XML 版本，与本改动无关）。
---

## ADR-ARCH-500 上游 SSE 的两个上限只留一处

**背景**：按「同名同值常量跨文件」扫 Rust 时发现 `gateway/content_stream.rs` 与
`gateway/ledger.rs` 各定义一份 `MAX_SSE_LINE_BYTES = 1024 * 1024` 与
`MAX_SSE_EVENT_BYTES = 2 * 1024 * 1024`。

**两条路径的失败策略有意不同，不是重复**：

| | `ledger::SseLines`（转发主路径） | `content_capture`（内容采样旁路） |
|---|---|---|
| 超限 | 返回 `Err`（拒绝整个响应） | 丢弃该行/事件并标记 `truncated`（继续解析） |
| 用途 | 决定要不要把上游响应转给客户端 | 决定采样内容要不要截断 |

**但上限值是同一个口径**：「上游 SSE 单行不超过 1MiB、单事件不超过 2MiB」是网关对上游的
资源边界，不是两个解析器各自的决定。上限各写一份时，漂开会让主路径与采样旁路对**同一个上游**
给出不同结论（一边在 1MiB 报错、另一边到 2MiB 才报错）。

**做法**：权威定义留在 `content_stream.rs`（`content_capture.rs` 的模块注释本就写着
「SSE framing 与 stream rendering 住在 `content_stream`」），提升为 `pub(crate)`；
`ledger.rs` 删本地定义、改 `pub(crate) use super::content_stream::{…}`。
`server_tests.rs` 的 `ledger::MAX_SSE_LINE_BYTES` 引用经 re-export 保持不变。

**对外行为不变**：两个上限的值、两条路径的失败策略与错误文案都没改。

**验证**：`cargo fmt --check` 与 `cargo clippy --all-targets -- -D warnings` 通过；
`cargo test -- --test-threads=1` 全绿（lib 1,767 + quota_parser 267 + cli 5，0 失败）。
---

## ADR-ARCH-501 两组影子常量：权威定义已在别处，却另写一份私有副本

**背景**：按「同名同值常量跨文件」扫 Rust 找出 20 组，逐组判断后，4 组是外部平台 API 常量
（ADR-ARCH-489 已判不收）、1 组是解析器版本号，剩下两组是**我们自己定的业务口径**：

| 常量 | 权威 | 影子副本 | 值 |
|---|---|---|---|
| `MAX_FUTURE_CLOCK_SKEW_SECONDS` | `quota/mod.rs`（被 antigravity / codex_sessions / claude / balance/experimental / persisted_envelope / tests 六个模块导入） | `quota/alerts.rs` 私有 | `5 * 60` |
| `ERROR_CHARS` | `gateway/health.rs` | `gateway/probe.rs` 私有 | `160` |

**为什么这两组值得收**：与备份清单那批同一个理由——漂开的后果是静默的。

- `MAX_FUTURE_CLOCK_SKEW_SECONDS`：语义是「观测时间不能比现在晚 5 分钟以上」。
  它已经是 `quota` 的权威口径（六个模块导入），而 `alerts.rs` 另写一份——
  改权威值时 `alerts.rs` 不会跟着变，于是**同一条额度快照**在「告警判定」与
  「信封校验」两条路径上会得出不同的合法性结论，而两条路径都不报错。
- `ERROR_CHARS`：`health.rs` 与 `probe.rs` 的 `clip()` 都用它截断上游错误文本。
  漂开时两个面板会截出不同长度的同一段错误。

**与 ADR-ARCH-489 的界线**（那条判「外部平台 API 常量不收」）：

| | 真相在哪 | 漂开是不是 bug |
|---|---|---|
| `CAN_JOIN_ALL_SPACES` / `CREATE_NO_WINDOW` / `STATIONARY` | 平台头文件 | 不是——改它等于改平台语义，收拢反而让「这个值来自 AppKit」变得不透明 |
| `MAX_FUTURE_CLOCK_SKEW_SECONDS` / `ERROR_CHARS` / `MAX_SSE_*` | **本仓** | 是——我们定的口径，两处不一致就是 bug |

**做法**：

- `quota/mod.rs` 的 `MAX_FUTURE_CLOCK_SKEW_SECONDS` 提升为 `pub(crate)` 并写清语义，
  `alerts.rs` 删私有副本改 `use super::MAX_FUTURE_CLOCK_SKEW_SECONDS`；
- `gateway/health.rs` 的 `ERROR_CHARS` 提升为 `pub(crate)`，
  `probe.rs` 删私有副本改 `use super::health::ERROR_CHARS`。

两个 `clip()` **不收拢**：`health.rs` 的先 `redact(text)` 再截断（抹掉凭据形状），
`probe.rs` 的直接截断——脱敏要求不同，合并不了。

**对外行为不变**：四个常量的值都没改。

**这次扫描的完整判定**（20 组，避免下一轮重复推导）：

| 组 | 判定 | 依据 |
|---|---|---|
| `MAX_FUTURE_CLOCK_SKEW_SECONDS`、`ERROR_CHARS` | **已收** | 权威定义已在别处且被多处导入，影子副本漂开的后果是静默的 |
| `MAX_SSE_LINE_BYTES`、`MAX_SSE_EVENT_BYTES` | **已收**（ADR-ARCH-500） | 上限是网关对上游的统一资源边界；两条路径的失败策略有意不同 |
| `CAN_JOIN_ALL_SPACES`、`STATIONARY`、`CREATE_NO_WINDOW` | 不收 | 外部平台 API 常量，真相在平台头文件（ADR-ARCH-489） |
| `PARSER_VERSION`、`CONFIG_SCHEMA_VERSION`、`STORE_SCHEMA_VERSION`、`VERSION` | 不收 | 各自是**不同文件/不同解析器**的 schema 版本；合并会让「哪个升版」这个信息消失 |
| `MAX_URL_BYTES`（webhook / 自定义端点 / 余额来源三处） | 不收 | 三个不同的输入面，各有 `normalize_*` 与错误文案；语义相近但对象不同（与 ADR-ARCH-493「两个不同对象的校验阈值」同类） |
| `MAX_API_KEY_BYTES`、`MAX_IDENTIFIER_BYTES`、`MAX_RULES`、`MAX_WINDOWS`、`MAX_WINDOW_MINUTES`、`MAX_RESET_FUTURE_SECONDS`、`ITERATIONS`、`CONTEXT_WINDOW`、`SIGNED_OUT_RETRY` | 不收 | 同名同值但分属不同模块的不同对象（各 agent 的上下文窗口、各 provider 的窗口上限等），值相同是巧合 |

**「同名同值」本身不是重复的证据**——同一个数字出现在两个地方，可能是同一个口径（该收），
也可能是两个不同对象碰巧同值（不该收）。判据是**改这个值时该不该一起改**：
该一起改 → 收；各自独立演进 → 不收。

**验证**：`cargo fmt --check` 与 `cargo clippy --all-targets -- -D warnings` 通过；
`cargo test -- --test-threads=1` 全绿（lib 1,767 + quota_parser 267 + cli 5，0 失败）。
---

## ADR-ARCH-502 「同名 static 跨文件」扫完：9 组全部不收

**背景**：ADR-ARCH-501 按「同名同值常量跨文件」扫了 20 组，收了 4 组。姊妹维度是
「同名 static 跨文件」——常量是编译期值，static 是**运行期共享可变状态**，
「共享可变状态」在架构上是更敏感的东西（验收标准里点名要消除的）。

实测 9 组，逐组判定**全部不收**：

| 组 | 出现处 | 为什么不收 |
|---|---|---|
| `KEYRING_READ_FAILURES` | `quota/custom.rs`、`quota/balance/mod.rs` | **名字与用途相同但语义不同**：custom 用 `HashMap<String, String>` 缓存**失败原因**（重试时返回缓存的原始错误文案）；balance 用 `HashSet<String>` 只记 id、失败一律返回 `KeyRead::Unavailable`，并额外校验 key 内容（非空 / 长度 / 无控制字符）。数据结构、返回类型与校验逻辑都不同 |
| `EVALUATION_LOCK` | `budget.rs`、`quota/alerts.rs`、`usage_anomaly.rs` | 三把锁都传给同一个 `alert_state::run_round`，但各自保护**不同的状态文件**（`budget alert state` / `quota alert state` / 用量异常）。合并成一把会让三类告警互相阻塞——锁必须按被保护的资源分 |
| `CACHE`、`COUNTER`、`NEXT`、`SEQUENCE`、`STATUS`、`TEMP_COUNTER`、`TEST_COUNTER` | 各模块与测试文件 | 模块私有的计数器与缓存，名字相同纯属通用命名习惯（`COUNTER` 19 处、`TEST_COUNTER` 7 处） |

**由此补一条判定标准**（与 ADR-ARCH-501 的「改这个值时该不该一起改」互补）：

> **共享可变状态看的是「它保护/缓存的是不是同一个东西」**，而不是名字或类型。
> 两把同名同类型的锁保护不同资源时，合并会把不相关的并发串行化——
> 这是**引入**耦合，不是消除重复。

**验证**：本批无代码改动；`check:docs` 与 `check:sensitive` 通过。
---

## ADR-ARCH-503 12 个原因码在安卓会显示「未知」：跨端差集此前无人核

**背景**：扫「同一个错误码字面量在 Rust 与 Kotlin 两端各写一遍」时发现
`quota-provider-v1` 的原因码在两端各有一份映射表，而**没有任何判据核过它们的差集**。

**三方清单**：

1. **契约 §4 登记**：49 个原因码（含状态/窗口类噪声）；
2. **云端 wire 枚举**（`quota_snapshot_reason_valid_v1`）：服务端接受的原因码白名单；
3. **Kotlin 两个映射表**：`V2Formatters.quotaReasonText`（19 个）与
   `LedgerQuotaCardLogic.quotaRecoveryGuide`（恢复指引）。

安卓读的是**云端**快照（`get_quota_snapshots_v3`），所以
**安卓可能收到的集合 = 云端白名单 ∩ 契约登记**（27 个）。

**实测差集：12 个码在云端白名单里、契约登记了、Rust 会产出，但 Kotlin 映射表都不认**：

本机 app-server 的超时与不可用、两个第三方标准化桥接的三个失败码、status line 快照无效、
消费者订阅无可轮询 API、本地来源不可读、扫描预算截断、Provider worker 失败、
Provider 缓存不可用、来源未找到——共 **12 个**（逐个 wire 键见任务池 (V)，
它们含第三方产品名，公开仓库红线要求文档里用中性说法）。

**后果是静默的**：两处 `when` 都有 `else` 兜底（`QuotaReasonText.Unknown` /
`QuotaRecoveryGuide.Default`），未覆盖的码**不会崩、不会报错**，只会显示
`quota_reason_unknown`（「未知」）。桌面端本机来源失败时，安卓用户看到的是「未知」
而不是「这台设备上的来源读不到」。

**为什么没当场修**：修它要给这 12 个码各写一条中英文案（`QuotaReasonText` 是既有的
`@StringRes id` 模式，加枚举值 + 资源键即可），而**文案口径属产品决策**——
这些码全是「桌面端本机来源的失败」，安卓上的正确提示是「请到桌面端查看」还是逐条给
具体原因，要产品拍。已记入任务池 (V)。

**能立刻做的**：加一条判据，让这个差集**不能无声变大**——新增云端原因码而 Kotlin
映射表没跟时，门禁要报出来。这把「漂开的后果是静默的」变成「漂开时门禁红」。

**验证**：本批只加判据与记录，不改安卓文案；`check:architecture` 与
`test:architecture` 通过。
---

## ADR-ARCH-504 桌面端对 43 个原因码全覆盖，只有安卓缺 12 个；云端白名单有 1 个死码

**背景**：ADR-ARCH-503 发现 12 个 quota 原因码在安卓显示「未知」并加了判据。
顺着这条线核实了两件事。

**一、桌面端（前端）是全覆盖的**：`src/utils/quotaDisplay.ts` 的映射表有 **43 个键**，
与契约注册表的 **43 个码**差集为 0；`src/i18n/zh.ts` 与 `en.ts` 的 `quota.reason.*` 键
差集也是 0。也就是说**这 12 个码的语义在桌面端是明确的**（每个码都有独立文案，
例如「当前计划没有可用的消费者额度来源」「本机 app-server 暂不可用」）。

这把任务池 (V) 的选项收窄成两条，不再是「文案怎么写」：

1. **安卓复用桌面端同样语义**——12 条中英文案，与桌面端一一对应；
2. **安卓统一提示**「额度来源暂不可用」——1 条文案，理由是这 12 个全是桌面端本机来源的失败，
   安卓用户读到它们时无法在安卓上处理，而契约给这些码的「安全默认呈现」几乎全是
   「显示 LKG / 通用受控错误」，与现有 `quota_reason_upstream_unavailable`
   （`source_temporarily_unavailable` 就映射到它）一致。

两条都要产品拍：前者信息完整但安卓用户看到「app-server 超时」并不能自己解决；
后者与既有映射一致但丢失细节。

**二、云端白名单有 1 个死码**：`claude_statusline_authorization_required` 在
`quota_snapshot_reason_valid_v1` 的接受列表里，但 **Rust 侧完全不产出它**，
契约注册表也没登记它。目前无害（没人发它），但它让服务端接受一个未登记的码——
契约 §4 写着「Producer 不得把任意上游错误字符串塞入 reasonCode；新增 code 必须先在此登记」，
而服务端白名单反过来接受未登记的码。**要么补登记，要么从白名单删掉**；
因为它可能是历史遗留或为未来预留，删之前要问人，已记入任务池 (V) 的同一条目。

**为什么值得记**：ADR-ARCH-503 的判据核的是「云端白名单 ∩ 契约注册表 − Kotlin 映射」，
所以这个死码落在判据的**交集之外**（契约没登记 → 不在可达集合里），判据不会报它。
差集类判据只守它定义的那个方向；反向的「白名单接受未登记的码」需要另一条判据，
而它只找到 1 个，单独为它立判据的成本高于收益——记下来比机器化划算。

**补记（核实后不需要判据）**：那条链的第三环「映射表指向的 i18n 键是否存在」
**已有完整守护，不需要加判据**——上一轮我判断「同样无守护」是错的：

- `src/i18n/zh.ts` 的文件头注释写明「中文原文也是键的唯一来源：`en.ts` 必须逐键对应
  （类型检查与 `src/i18n/messages.test.ts` 都会拦）」；
- `MessageKey` 类型从 `zh` 推导，`t(key: MessageKey)` 在**编译期**就拦不存在的键——
  `quotaDisplay.ts` 的映射表正是 `Map<string, MessageKey>` / `Record<number, MessageKey>`，
  所以「映射表指向不存在的键」过不了 `tsc`；
- `messages.test.ts` 另有四条：中英键一一对应、占位符一致、
  英文里不得出现中文、**每个键都有代码在用**（死键检查）。

**为什么值得记**：这条链的三环里，前两环（安卓映射、前端映射）此前都没有守护、
需要新加判据；第三环看起来一样，实则由**类型系统**守着——
「看起来同类的问题，守护机制可能完全不同」，扫描时不能只按形态归类。

**验证**：本批无代码改动；`check:docs` 与 `check:sensitive` 通过。
---

## ADR-ARCH-505 两个新角度扫完：同名 trait/interface 与多余 pub use

**一、同名 trait / interface 跨文件**（Rust 2 组、Kotlin 0 组），**全部不收**：

- `PublishIo`（`budget_publish.rs` / `routing_publish.rs` / `usage_dimensions_publish/mod.rs`）：
  三份方法集**完全不同**（预算 6 个、路由 6 个、维度 12 个），各自服务自己的发布流程。
  同名但不同契约——与 ADR-ARCH-502 的 `EVALUATION_LOCK` 同类。
- `Backend`（`autostart.rs` / `autostart/windows.rs`）：前者 4 个方法管自启动快照与开关，
  后者 3 个方法管注册表槽位读写。

**二、多余 `pub use`**：21 个 `mod.rs` 逐个核 `pub use` 出去的名字是否在 `mod.rs` 之外被引用，
**严格匹配下 0 个**（与状态页「多余导出 0」一致）。

**扫描口径的一个坑**：第一版正则把 `pub(crate) mod xxx;` 误当成 `pub use`，
报出 4 个「零引用」（`cloud_session_store` / `ledger_export` / `maintenance` / `stats_rows`）。
它们其实是 `mod` 声明，被 `#[tauri::command]` 宏按路径注册。
改成「整行以 `pub use` 开头且不跨行」的严格匹配后归零。
**与 ADR-ARCH-481 的 `grep` 在 `mod.rs` 失效同类**：扫描 `mod.rs` 时工具口径要先核。

**三、顺带核实：跨层访问已被门禁完整守住**——`FORBIDDEN_EDGES` 六条规则全部生效，
`KNOWN_EXEMPTIONS` 为空（没有豁免）。

**验证**：本批无代码改动；`check:docs` 与 `check:sensitive` 通过。
---

## ADR-ARCH-506 已扫尽角度清单的当前完整版：20 个角度（ADR-ARCH-507/508/509 补到 22 个）

**背景**：ADR-ARCH-488 列过「13 个角度」的完整版，之后几轮又新增了 7 个角度
（同名同值常量、同名 static、跨端错误码映射、同名 trait/interface、多余 pub use、
同字段跨文件 struct、同一判断散在两处）。**这份清单是「已扫尽」这个知识本身的
唯一真相来源**，下一个人可以直接查，不必重新推导。

| # | 角度 | 收拢了什么 | 剩余为什么不收 |
|---|---|---|---|
| 1 | 函数体逐字相同且跨文件 | 多处（ADR-ARCH-470/471/472/473/484） | `cfg` 分支、泛型重载、trait 实现不是重复（ADR-ARCH-485） |
| 2 | 同名函数跨文件 | — | 前端 18 组全部语义不同（ADR-ARCH-474） |
| 3 | 单语句纯转发 | Rust 删 2 处 `read_bounded`（ADR-ARCH-473） | 安卓 36 个都给调用点业务名字（ADR-ARCH-474） |
| 4 | 类成员函数零引用 | 安卓删 2 个（ADR-ARCH-475） | Rust 0 个（ADR-ARCH-476） |
| 5 | 前端 export 零引用 | — | `quotaPercent` 只服务契约测试（ADR-ARCH-476） |
| 6 | 顶层函数零引用 | 安卓删 6 个（ADR-ARCH-460） | Rust 只剩 `cache.rs::age_secs`，ADR-ARCH-045 已决策保留 |
| 7 | 跨语言同名**同值**常量 | 7 个加契约测试（ADR-ARCH-477/478） | — |
| 8 | 跨语言同名**不同值**常量 | — | 全部巧合同名（ADR-ARCH-486） |
| 9 | 跨语言同值**不同名**常量 | — | 全部不同概念 |
| 10 | 安卓内同名常量跨文件 | 路由动画时序收进 `WallpaperTimeline`（ADR-ARCH-487） | 各自存储键、schema 版本与两个挂件的刻意不同版面 |
| 11 | 跨端 RPC 名 | — | 22 个分布合理；v2/v3 并存是版本协商（ADR-ARCH-479） |
| 12 | 前端词表键 vs 安卓资源键 | — | 零重叠（ADR-ARCH-479） |
| 13 | CSS 类名死活 | — | 28 个文件、823 个类名，差集 0（ADR-ARCH-480） |
| 14 | Rust `impl` 块内联常量 | — | 4 组全是外部平台 API 常量（ADR-ARCH-489） |
| 15 | **同字段跨文件 struct** | 三份备份清单收成 `AgentBackupView`（ADR-ARCH-496）；接入/恢复结果两组（ADR-ARCH-497）；限流状态读写（ADR-ARCH-498） | `stats_perf_oracle.rs` 是刻意保留的旧实现基准；`FileTime` 是 Windows FFI 布局；`Usage`/`CodexUsageCounters` 属不同领域；`ToolState`/`PendingTool` 是模块私有流式缓冲、字段相同属巧合 |
| 16 | **同名同值常量跨文件** | 上游 SSE 两个上限（ADR-ARCH-500）；两组影子常量（ADR-ARCH-501） | 16 组不收：外部平台 API 常量、各自不同文件的 schema 版本、三个不同输入面的 URL 上限、同名同值但分属不同对象（ADR-ARCH-501 有完整判定表） |
| 17 | **同名 static 跨文件** | — | 9 组全部不收：共享可变状态看「它保护/缓存的是不是同一个东西」而非名字或类型（ADR-ARCH-502） |
| 18 | **同一判断散在两处** | 续期失败的判断收进 `classify`（ADR-ARCH-499） | 其余 `catch` 是改变控制流；`isTransient` 与 `classify` 回答两个不同问题 |
| 19 | **同一错误码两端各写一遍** | 加两条判据（ADR-ARCH-503/504/本轮） | 12 个安卓缺口与 1 个云端死码等拍板（任务池 (V)） |
| 20 | **同名 trait/interface 跨文件 + 多余 pub use** | — | `PublishIo` 三份方法集不同、`Backend` 两份职责不同；多余 `pub use` 严格匹配下 0 个（ADR-ARCH-505） |
| 21 | **注册表里的死项**（Tauri 命令 / Supabase RPC / capability） | 删掉已被替代的 `autostart_supported` 命令（ADR-ARCH-508）；补 2 个缺失的 devMock | Supabase 90 个函数里 61 个「零提及」全是数据库内部函数；客户端入口类 4 个逐一有解释（SQL 内部调用或旧版本协商）；capability 的 13 处重叠是跨窗口授权的必然，且被逐窗口断言精确审计（ADR-ARCH-509） |
| 22 | **已实现但零生产调用**（跨端全套功能） | — | 成本档案 4,900 行（Rust 1,921 + 测试 1,832、前端 674 + 测试 487、4 个命令已注册）生产 UI 引用为零，但实现完整有测试——按「没有替代物 → 保留并问人」记入任务池 (W2)（ADR-ARCH-507） |

### 还没扫的

- **`commands/mod.rs` 的 46 个命令拆分**：受 ADR-ARCH-114 的并发边界约束，需专门窗口。

### 扫描工具的四条口径坑（都会导致错误结论）

1. **`grep` 在 `commands/mod.rs` 上失效**（ADR-ARCH-481）：`C.UTF-8` locale 下被判成二进制。
   **统一用 `rg`**。
2. **引用方必须含测试**（ADR-ARCH-482）：排除测试文件做引用方会把「被测试引用」的函数误判成死代码。
3. **扫描前先核口径**（ADR-ARCH-480）：把统计出的数量与历史记录比——
   595 vs 1,356 差 2.3 倍立刻能发现漏了文件。
4. **扫 `mod.rs` 时正则会把 `pub(crate) mod xxx;` 误当成 `pub use`**（ADR-ARCH-505）：
   报出 4 个假「零引用」。用「整行以 `pub use` 开头且不跨行」的严格匹配。

### 判定标准的累积（每条都来自一次具体的收/不收决定）

- **收拢收益看「这段逻辑多容易被写错」，不只是「有两份」**（ADR-ARCH-493）。
- **改这个值时该不该一起改**：该一起改 → 收；各自独立演进 → 不收（ADR-ARCH-501）。
- **共享可变状态看「它保护/缓存的是不是同一个东西」**，而非名字或类型（ADR-ARCH-502）。
- **同一判断 = 同样输入 → 同样结论、且结论被同样地使用**；一处改变控制流、
  另一处产生展示文案是两个职责（ADR-ARCH-499）。
- **看起来同类的问题，守护机制可能完全不同**：那条链的前两环需新加判据、
  第三环已由类型系统守住（ADR-ARCH-504 补记）。
- **不收拢的三类**：语言惯用法（`.map_err(|e| e.to_string())` 全仓 393 处）；
  外部平台 API 常量（真相在平台文档不在本仓）；有价值的语义命名包装。

**验证**：本批无代码改动，仅整理清单。
---

## ADR-ARCH-507 一整套 4,900 行的成本档案功能在生产 UI 里零调用

**背景**：扫「`src/utils` 里调 Tauri IPC」（验收标准「业务逻辑与 UI、存储、框架和外部服务
合理解耦」对应的维度）时发现 `src/utils/contracts/costProfile.ts` 直接
`import { invoke } from '@tauri-apps/api/core'`，而 `utils/contracts` 下 6 个生产文件里
只有它一个这么做。顺着查下去发现问题比「框架泄漏」大得多。

**实测：整套功能没有接线**

| 位置 | 内容 | 行数 |
|---|---|---|
| `src-tauri/src/cost_profile/{mod,model,cycle}.rs` | Rust 实现 | 1,921 |
| `src-tauri/src/cost_profile/tests.rs` | Rust 测试 | 1,832 |
| `src/utils/contracts/costProfile.ts` | 前端契约 + 4 个 IPC 包装 + 5 个解析函数 | 674 |
| `src/utils/contracts/costProfile.test.ts` | 前端契约测试 | 487 |
| `src/devMockTauri.ts` | 4 个命令的 mock 实现 | — |

**而生产 UI 对它的引用是零**：

- 没有任何 `.tsx` 引用 `CostProfile` / `CostProfileInput` / `CostProfileValidation` 类型；
- `src/components/settings/` 与 `src/features/` 里没有相关设置项；
- 除 `costProfile.test.ts` 外，**没有任何地方调那 4 个 IPC 包装**（`getCostProfile` /
  `validateCostProfile` / `saveCostProfile` / `clearCostProfile` 只有测试在用）；
- 也没有任何地方直接 `invoke('get_cost_profile')` 之类。

**为什么不是「死代码」**：`src-tauri/src/lib.rs:1239-1242` 把 4 个命令注册进了
`invoke_handler`，Rust 侧实现完整（`cost_profile/mod.rs` 322 行 + `model.rs` 1,508 行）、
有 1,832 行测试，契约测试还覆盖了「Rust 返回的形状能被 `parse*` 正确解析」。
这是一套**已实现、已测试、已注册，但界面还没接上**的功能——
与任务池 (S) 那条「366 行未接线 UI 组件」同类，但规模是它的 13 倍，
而且此前不在任何条目里。

**要拍板的是**：这套功能是「马上要接线的进行中工作」还是「已被替代的旧实现」。
两者处置完全不同——前者保留并等界面，后者按「删除超过积累」删掉 4,900 行。
判据（沿用任务池 (S) 的）：**有没有一个已生效的替代物**。有 → 删；没有 → 保留并问人。
目前看不到替代物，所以保留并问人，记入任务池 (W2)。

**顺带核实：那条「utils 调 IPC」不是框架泄漏**。`costProfile.test.ts` 用 `mockIPC`
模拟 Tauri 后端，验证的是「Rust 返回的形状能被 `parse*` 正确解析」——
它测的正是**跨端契约**，mock IPC 是它的手段而不是被迫的妥协。
所以 `utils` 层的 `invoke` 包装是**契约测试的合理归属**；
真正的问题是那 4 个包装**只有测试在用**，生产代码零调用。

**验证**：本批无代码改动；`check:docs` 与 `check:sensitive` 通过。
---

## ADR-ARCH-508 删掉已被替代的 `autostart_supported` 命令，并给三份命令注册表加判据

**背景**：扫「Rust 注册的命令里哪些前端生产代码零调用」时发现 5 个：
`autostart_supported`、`detect_scan_agents`、`get_claude_statusline_command`、
`show_widget_window`、`toggle_widget_window`。逐个核实后只有第一个是「已被替代」。

**`autostart_supported` 为什么该删**（判据沿用任务池 (S) 的「有没有一个已生效的替代物」）：

- 它的注释写着「设置页据此决定显示『开机自动启动』开关还是『应用内暂不支持』」，
  返回 `bool`；而设置页 `ScanStartupSection.tsx:93` 调的是 `get_autostart_status`，
  后者返回 `Status { supported, enabled, error }`——**信息更全**；
- `ScanStartupSection.test.tsx:53` 有一条 `expect(invokeMock).not.toHaveBeenCalledWith(
  "autostart_supported")`——这是**迁移后的回归保护**，证明设置页已刻意不再用它；
- `crate::autostart::supported()` 本身**不能删**（`status()` 内部在用，`:41/:42/:46`），
  删的只是 `commands::autostart_supported` 这个命令包装。

**删除要改四处**——这本身暴露了一个问题：

| 位置 | 内容 |
|---|---|
| `src-tauri/src/commands/mod.rs` | `#[tauri::command] pub fn autostart_supported()` |
| `src-tauri/src/lib.rs:1161` | `generate_handler!` 里的注册 |
| `src-tauri/build.rs:98` | `APP_COMMANDS`（喂给 `tauri_build::AppManifest` 生成 ACL） |
| `src/devMockTauri.ts:2165` | mock case |

**由此加第 46 条判据 `findCommandRegistryDrift`**：三份命令注册表必须一致——
`generate_handler!` 与 `APP_COMMANDS` 逐项相等，且每个命令都要有 devMock case。
漏掉任何一处的后果都是静默的：漏 `build.rs` → 命令注册了但 ACL 没放行、运行时被拒；
漏 devMock → 浏览器里（没有 Tauri 时）该功能直接不可用，而测试都绿。

**判据立刻抓到 2 个缺口**：`peer_sync_import_providers` 与 `peer_sync_preview`
没有任何 mock，而 `PeerSyncCard.tsx:113/120` 在生产代码里调它们——
浏览器走查时这个卡片用不了。已补 mock（一个可导入的候选 + 一个因没有接口地址被排除的）。

**扫描口径的两个坑**（都会导致错误结论）：

1. 第一版只按「`invoke('字面量')`」统计调用方，报出 18 个「零调用」；实际很多是通过
   **动态命令名**（`const cmd = mode === 'signIn' ? 'supabase_sign_in' : 'supabase_sign_up'`）
   或带泛型的 `invoke<Record<string, unknown>>('get_prices')` 调的。改成「命令名是否在生产代码里
   以任何形式出现」后降到 5 个。
2. 第一版只扫 `devMockTauri.ts` 一个文件，报出 42 个「缺 mock」；实际 gateway 的 mock
   在 `src/features/gateway/devMock.ts`（`devMockTauri.ts` 转发过去）。改成扫全仓 `case '...':` 后降到 2 个。

**剩下 4 个死命令不动**：`detect_scan_agents`、`get_claude_statusline_command`、
`show_widget_window`、`toggle_widget_window` 确实零生产调用，但**找不到已生效的替代物**——
按 (S) 的判据「没有替代物 → 保留并问人」，记入任务池 (W3)。

`tests/tauri-command-acl.test.mjs` 12 条全绿（命令数 155 → 154 同步）；
**验证**：`cargo fmt --check` 与 `cargo clippy --all-targets -- -D warnings` 通过；
`npm run typecheck` 0 错误；`test:architecture` 103 → **105 条**全绿；
`check:architecture`、`check:docs`、`check:sensitive` 通过。
状态页 `commands/mod.rs` 10,074 → 10,068、`devMockTauri.ts` 2,733 → 2,747 已同步。
---

## ADR-ARCH-509 两个注册表角度扫完：Supabase RPC 与 Tauri capability 重叠

**背景**：ADR-ARCH-508 用「按注册表扫已实现但零生产调用」找出 5 个死命令与 4,900 行未接线功能。
同一手法用在另外两个注册表上。

**一、Supabase RPC**：90 个函数里，61 个在 Rust 与 Kotlin 侧都「零提及」——
但绝大多数是**数据库内部函数**（`validate_*` / `purge_*` / `tokenledger_*_v2` 辅助函数），
被 SQL 内部调用、不需要客户端提及。收窄到「客户端入口类」
（`get_` / `upsert_` / `replace_` / `sync_` / `list_` 前缀）后只剩 4 个，逐个核实**全部有合理解释**：

| 函数 | 为什么不是死代码 |
|---|---|
| `get_dashboard_stats_v2_base_t63` | SQL 内部调用（`20260723042753:120`），是 v2 的基座、被 `get_dashboard_stats_v2` 包一层 |
| `get_quota_snapshots_v1` | 旧版本，`grant execute` 给了 anon/authenticated——契约文档明说 v2/v3 并存是版本协商 |
| `replace_quota_snapshots_v1` | 同上 |
| `sync_token_log` | SQL 内部调用（`20260611033024:430`） |

**二、Tauri capability 重叠**：7 个 capability 文件共 175 个权限项、去重后 160 个，
13 个权限出现在多个 capability（`allow-get-settings` 在 main / wallpaper / widget 三处）。
**这不是重复**：同一个命令要授权给不同窗口就必须出现在各自的 capability 里
（`main` 与 `widget` 是不同窗口，权限无法跨 capability 继承）。
而且 `tests/tauri-command-acl.test.mjs` 的 `surfaceCommands` 精确声明每个窗口该有哪些命令、
`validatePolicy:123-125` 逐窗口断言相等——**重叠是被精确审计过的，不是漂移**。

**顺带核实：main 窗口的权限按域分在两个文件**（`main-app.json` 125 个 + `gateway.json` 29 个，
零重叠，后者全是 `allow-gateway-*`）。这是**按域组织**而非分散——
合并会破坏按域可读性，而逐窗口断言已经守住了正确性。

**三、前端命令的多处调用**：137 个命令里 10 个被多个文件调用，最多的是 `get_cached_stats`
（5 个文件：两个视图组件 + 三个 hook）。**这不是问题**——不同的消费方各自需要这个数据。
唯一疑点 `get_local_quota_providers` 在 `widget/` 下 3 个文件出现，核实后**只有 `WidgetView.tsx:106`
一处真的 `invoke`**，`cardModel.ts:248` 与 `quotaRead.ts:48` 是注释（说明 `failed` 字段的来源）。

**四、安卓零调用函数**：任务池 (S) 已定性——「文本计数能找候选，但**不能当判据**」
（Kotlin 的接口实现、委托、Compose 预览都靠约定调用，静态文本看不见），
要真立判据需要 Kotlin 语法树，成本高于它拦下的东西。本轮不重复这条。

**这条扫描手法本身值得记**：按注册表扫「已实现但零生产调用」比按文件扫更有效——
注册表（`generate_handler!` / Supabase 函数 / capability）是**权威清单**，
差集直接可算；而按文件扫要处理动态命令名、注释、转发等一堆口径问题
（ADR-ARCH-508 已记两个坑）。

**验证**：本批无代码改动；`check:docs` 与 `check:sensitive` 通过。
---

## ADR-ARCH-510 删掉第 2 个已被替代的命令 `get_claude_statusline_command`

**背景**：任务池 (W3) 记着 4 个「零生产调用但找不到替代物」的死命令。
这轮核实发现其中 `get_claude_statusline_command` **有已生效的替代物**，按 (S) 的判据该删。

**替代关系**（`commands/mod.rs:70-73` 的注释自己写着）：

> 此前设置页只给 `"command": …` 这一行**片段**，既没有外层 `statusLine` 对象也没有 `"type"`，
> 用户复制过去无法直接使用——这是「两个开关都开了却一直读不到」的根因。

于是改成 `claude_helper_command()` 返回**完整可粘贴的 `statusLine` 对象**，
设置页从 `preview_claude_statusline_setup` 的 `settingsBlock` 拿它。

**实测生产代码零调用**：`useQuotaClaudeStatusline.ts` 里 `claudeStatuslineCommand` 只是初始
占位文案（`useState(t('qs.claude.readingPath'))`），真正的数据来自 `claudeSetup.settingsBlock`；
设置页**从不调** `get_claude_statusline_command`。`QuotaSection.test.tsx` 里那 4 处
`if (command === 'get_claude_statusline_command')` 是 `mockImplementation` 的兜底分支，
命令删掉后永远不命中——一并删掉。

**`statusline_settings_command()` 本身保留**：它仍被 `get_claude_quota_setup:170` 与
`quota_setup_command_tests.rs:47` 使用。

**同样要改五处**（与 ADR-ARCH-508 一致）：`commands/mod.rs` 的命令包装、`lib.rs` 的注册、
`build.rs` 的 `APP_COMMANDS`、`capabilities/main-app.json` 的 `allow-*` 权限、
`devMockTauri.ts` 的 mock case。

**验证**：`cargo fmt --check` 与 `cargo clippy --all-targets -- -D warnings` 通过；
`npm run typecheck` 0 错误；`tests/tauri-command-acl.test.mjs` 12 条全绿（命令数 154 → 153）；
`test:architecture` 105 条全绿；`check:architecture` 通过。
状态页 `commands/mod.rs` 10,068 → 10,061、`devMockTauri.ts` 2,747 → 2,745 已同步。

**任务池 (W3) 剩 3 个**：`detect_scan_agents`、`show_widget_window`、`toggle_widget_window`
仍找不到替代物，保留并问人。
---

## ADR-ARCH-511 删掉两个挂件命令：托盘走 Rust 内部调用，前端包装是多余的

**背景**：任务池 (W3) 记着 `show_widget_window` 与 `toggle_widget_window` 零生产调用但
「找不到替代物」。这轮核实发现**替代物一直都在**，只是走的是 Rust 内部路径而非前端 IPC。

**三者的调用方对比**（`widget_window.rs`）：

| 底层函数 | Rust 内部调用 | 前端 IPC 包装 | 前端调用 |
|---|---|---|---|
| `dismiss_on_main_thread` | 托盘 2 处（`lib.rs:1038/1057`） | `hide_widget_window` | **有**（`WidgetView.tsx:297`） |
| `toggle_on_main_thread` | 托盘 2 处（`lib.rs:988/1045`） | `toggle_widget_window` | **无** |
| `show_pinned_on_main_thread` | **无** | `show_widget_window` | **无** |

**`toggle_widget_window`**：`toggle_on_main_thread` 的注释写着「**托盘单击/菜单『显示 / 隐藏挂件』**」，
托盘是它的正主（`lib.rs:988` 的 `"widget"` 菜单项与 `:1045`）。前端包装从未被调——
功能已由托盘内部调用承担，包装是多余的。

**`show_widget_window`**：`show_pinned_on_main_thread` 的**唯一**调用方就是这个命令包装
（`widget_window.rs:691`），而包装前端零调用、无测试覆盖——**整条链都死了**。
删命令时连带删掉 `show_pinned_on_main_thread`（否则它会变成新的死代码）；
`show_pinned` 本身保留（`lib.rs:1102` 仍在用）。

**删除要改五处**（与 ADR-ARCH-508/510 一致）：`widget_window.rs` 的命令包装、
`lib.rs` 的注册、`build.rs` 的 `APP_COMMANDS`、`capabilities/main-app.json` 的 `allow-*`、
`devMockTauri.ts` 的 mock case。

**由此补一条判定标准**：判断「死命令有没有替代物」不能只看前端有没有别处调它，
还要看**底层函数有没有 Rust 内部调用方**——同一个能力可能通过托盘/菜单/定时器
走内部路径，而不是前端 IPC。只查前端会误判成「找不到替代物」。

**验证**：`cargo fmt --check` 与 `cargo clippy --all-targets -- -D warnings` 通过；
`npm run typecheck` 0 错误；`tests/tauri-command-acl.test.mjs` 12 条全绿（命令数 153 → 151）；
`test:architecture` 105 条全绿；`check:architecture`、`check:docs`、`check:sensitive` 通过。
状态页 `devMockTauri.ts` 2,745 → 2,743 已同步。

**任务池 (W3) 只剩 1 个**：`detect_scan_agents`（`detect_local_agents()` 有完整实现但只有
这个命令包装在用，前端零调用——要判断它是「为未来预留」还是「该删」）。
---

## ADR-ARCH-512 「命令包装独占下层函数」不机器化：45 处候选全是有意的解耦模式

**背景**：ADR-ARCH-511 删 `show_widget_window` 时连带删掉了 `show_pinned_on_main_thread`
（它的唯一调用方就是被删的包装，否则会变成新的死代码）。这条手法可以推广成判据：
扫「`#[tauri::command]` 包装独占的下层函数」，防止删入口后留下孤儿。

**实测 45 个候选，绝大部分是 `xxx` → `xxx_impl` 的标准包装**：
`get_settings` → `get_settings_impl`、`refresh_scan` → `refresh_scan_impl`、
`cleanup_db` → `cleanup_db_impl`、`list_quota_balance_sources` → `list_quota_balance_sources_impl`……

**为什么不收拢也不加判据**：`#[tauri::command]` 要求签名是
`State<'_, Arc<AppContext>>`，而实现要 `&AppContext`——`_impl` 存在的目的就是
**把 Tauri 的状态注入与业务实现分开**（`commands/mod.rs:289` 的 `get_settings_impl(state.inner())`）。
删掉它会把 `State` 解包混进业务实现，让实现无法脱离 Tauri 独立测试。

**这条与 ADR-ARCH-504 补记、ADR-ARCH-508 同类**：
「看起来同类的问题，守护机制/设计意图可能完全不同」。
机器化前必须先看这个模式是否**普遍且有意**——45 处同型就是有意的信号，
而只有 1 处（上轮那个孤儿）才是该修的。**单例靠删除时顺手处理，模式靠判断不靠判据。**

**顺带核实 (W3) 最后一个 `detect_scan_agents`**：`scanner/runner.rs:500` 的
`detect_local_agents()` 是完整业务能力（探测 24 个本机 agent 目录，
注释写着「只读、不启子进程、不读凭据内容」），但唯一调用方是这个命令包装、
前端类型 `DetectedScanAgent` 零使用、无测试覆盖。与成本档案（ADR-ARCH-507）同型——
**实现完整但界面没接**，需要产品判断「是否要做『显示本机可扫描 agent』这个功能」，
所以保留并问人，不删。

**验证**：本批无代码改动；`check:docs` 与 `check:sensitive` 通过。
---

## ADR-ARCH-513 敏感词棘轮补上两环：基线格式校验与「变少要报」

**背景**：上轮确认「判据守着的数字不会过时」，顺着这条线对比三个棘轮：

| 棘轮 | 拦「变多」 | 报「变少」 | 校验基线格式 |
|---|---|---|---|
| `check-hardcoded-copy.mjs` | 有 | **有**（`improvements`） | **有**（`validateBaseline`） |
| `check-architecture.mjs` 豁免表 | — | **有**（注释：「豁免项失效也要报出来，避免豁免表腐烂成一张没人敢动的白名单」） | — |
| `check-sensitive-terms.mjs` | 有 | **无** | **无** |

**缺的两环都是真实的风险**：

1. **不报「变少」**：只拦「超过基线」时，清理存量后基线不会跟着降——
   下次别人把同样数量加回来也不会红，棘轮就**失去了持续收紧的能力**。
2. **不校验基线格式**：`check-hardcoded-copy.mjs` 的 `validateBaseline` 注释记着一次事故——
   手误把基线的键写成 `src/App.tsx,1`（`Object.entries(array)` 的产物）、值变成 0..7，
   而棘轮只拦「超过基线」，于是门禁**照样通过**：**基线坏了，棘轮就静默失效，比不装还危险**。

**实测：基线确实已经过期**。补上「变少要报」后立刻报出 8 个条目：
导入功能的主实现 52 → 49、它的设置卡片 34 → 32、中英词表各降 1（22 → 21、23 → 22）、
导入功能的测试 27 → 26、安卓契约测试 2 → 1、用量摘要 2 → 1、
一份安卓原型 1 → 0（已整份清零）。
（文件名含第三方产品名，公开仓库红线要求文档里用中性说法。）
**基线从建立那天起就没收紧过**——总存量 535 → 实际 524。

**做法**：

- 新增 `validateBaseline`：键含逗号（`Object.entries` 产物）或条数非正整数都要报；
- `ratchetViolations` 增加「变少要报」，提示把基线收紧到当前值；
- 基线按当前实际值收紧：65 个文件 → 64 个（`AndroidDashboardPrototype.tsx` 已清零、删除），
  总存量 535 → 524；
- 导出 `countTree`（收紧基线时需要它算实际值）。

**实现时踩的一个坑**：`counts` 是 `Map`（`countTree` 的返回值），
我第一版用 `Object.entries(counts)` 遍历——**Map 的 `Object.entries` 返回空数组**，
于是「变多」与「变少」两类检查都静默失效。已改为 `for (const [file, count] of counts)`，
并在代码里写明原因。**这类 bug 的特征是「不报错、只是不生效」**，
所以判据自测必须覆盖真实形态（现有自测已用 Map，所以没被掩盖）。

**验证**：`check-sensitive-terms.test.mjs` 8 → **10 条**全绿（含基线格式损坏与变少两条新样本）；
`check:sensitive`、`check:architecture`、`check:docs` 通过。
---

## ADR-ARCH-514 文案棘轮的 `improvements` 只提示不报错是合理的，不改

**背景**：ADR-ARCH-513 给敏感词棘轮补了「变少要报」（**报错**）。
同一手法用在文案棘轮上时发现它**已经有** `improvements`，但只 `console.log`、不 `return 1`
（`check-hardcoded-copy.mjs:347` 安卓侧、`:367` 桌面侧）。
看起来是同一个缺口，但**不该照抄**。

**为什么文案棘轮不需要报错**：

1. **它的数字已经有第二重守护**：`findStatusPageDrift` 读
   `docs/architecture/hardcoded-copy-baseline.json`，核 README 第 58 行写的
   「434 条 / 20 文件」是否等于基线实际值。基线一旦过期，状态页数字判据会红。
   而敏感词基线的数字**此前没有任何判据核**（README 第 61 行写的数字没人比对）——
   这才是 ADR-ARCH-513 要补它的真正原因。
2. **文案迁移是进行中的工作**：任务池 (R) 说安卓文案「按域分批迁移中」，
   一次迁移会一次性把某文件的基线降很多。如果「变少」就报错，
   每次迁移都必须立刻同步改基线与 README——而这两处已经有判据守，
   报错只会制造摩擦。
3. 当前基线与实际**完全一致**（桌面 434/20、安卓 116/22，`check:copy` 实测确认），
   没有过期。

**由此补一条判定标准**（与 ADR-ARCH-504 补记、ADR-ARCH-508、ADR-ARCH-512 同族）：

> **同一个机制在不同判据上的严格程度可以不同，取决于它有没有第二重守护。**
> 敏感词棘轮的「变少」要报错（无第二重守护）；文案棘轮的「变少」只提示
> （`findStatusPageDrift` 会核 README 数字）。
> 机械照抄「让所有棘轮一致」会把有意的宽松变成摩擦。

**补记（ADR-ARCH-514 之后发现）**：敏感词基线的数字此前**没有任何判据核**。
`findStatusPageDrift` 核 ADR 数、`commands/mod.rs` 行数、门禁步数、判据脚本数、
文件行数与**文案基线**（`status-copy-entries` / `status-copy-files`），
但没有核敏感词基线——所以 ADR-ARCH-513 把它从 535 收紧到 524 时，
README 第 61 行的数字漂了一轮才发现。

**「变少要报」只守基线文件，守不住 README 上的数字**——这是两个不同的位置。
已补 `status-sensitive-entries` / `status-sensitive-files`，与文案基线同型；
负向验证确认能报出漂移（故意把 README 改成 99 文件 / 999 处，门禁报「状态页写 999，实测 524」）。

**为什么值得记**：ADR-ARCH-514 说「文案棘轮的 improvements 只提示不报错是合理的，
因为它有 `findStatusPageDrift` 兜底」——那句话反过来暴露了敏感词基线**缺**这个兜底。
**一个判据的宽松通常依赖另一个判据的兜底，所以评估某个判据时要看它依赖的守护链是否完整**。

**验证**：本批无代码改动；`check:copy`、`check:docs`、`check:sensitive` 通过。
---

## ADR-ARCH-515 状态页判据的两处措辞/条目缺口：门禁步数与判据条数

**背景**：ADR-ARCH-514 补完敏感词基线的守护链后，我核实「还有哪些文档里的数字没被核」。
`findStatusPageDrift` 此前核 10 类条目（ADR 数、`commands/mod.rs` 行数、门禁步数、
判据脚本数、文件行数、文案基线、敏感词基线），逐条比对 README 后发现两处缺口。

**一、门禁步数的正则只匹配一种措辞**：`stepClaim` 的正则是 `/后为 \*{0,2}(\d+) 步\*{0,2}/`，
而 README 写的是「已整段跑通 **47 步**」——**措辞不同就匹配不到，判据静默失效**。
（我一度以为步数漂了：自己用 `node -e` 数出 48，而判据从 `const checks = [` 开始数出 47；
后者与 README 一致，是我的临时计数正则不同。**教训：验证漂移前先核自己的计数口径**。）

**二、判据条数此前没被核**：`status-judge-scripts` 核的是「`scripts/check-*.mjs` 共 N 个」，
而「`check-architecture.mjs` 内 **46 条**」这个数字没人核——它随每次新增判据漂。

**做法**：

- `stepClaim` 正则扩成 `(?:后为|跑通)\s+\*{0,2}(\d+)\s*步`——两种措辞都核，
  数字前后允许空格与 `**`（原文是「跑通 47 步**」，数字前后都有空格）；
- 新增 `status-judge-count`：读 `check-architecture.mjs` 数 `export function find*` 的个数
  加 1（`evaluateArchitecture` 是汇总函数，也算一条判据），核 README 的「内 **N 条**」。

**负向验证**：故意把 README 改成「跑通 99 步」与「内 **99 条**」，门禁报
「状态页写 99，实测 47」与「状态页写 99，实测 46」；恢复后通过。

**为什么值得记**：这两处缺口的共同点是**判据的匹配模式比文档的措辞更窄**——
文档改个说法（「补入后为」→「已整段跑通」），判据就静默失效，而它失效时不报错、
只是不再核。这类失效最难发现，因为「门禁绿」与「判据在核」看起来一样。
**加判据时要把匹配模式写宽一点，并在注释里写清它该匹配哪些措辞。**

**验证**：`check:architecture` 通过；`test:architecture` 105 条全绿（自测跑真实仓库，
所以新增的两条守护已被覆盖）；`check:docs` 与 `check:sensitive` 通过。
---

## ADR-ARCH-516 状态页锚点元判据：把「匹配不到」从静默变成报错

**背景**：ADR-ARCH-515 发现 `stepClaim` 的正则只匹配「补入后为 N 步」，
README 改成「已整段跑通 N 步」后判据**静默失效**。修完那一条后我核实了
另外 7 处 `if (xxxClaim)` 型判据——**它们全是同一类风险**：
匹配不到就跳过，不报错、只是不再核，而「门禁绿」与「判据在核」看起来一样。

**8 处逐个核实当前都匹配**（README 侧没有其他措辞缺口），
但**从机制上防止复发**才是关键：只修一条、下一条还会漂。

**做法**：新增第 47 条判据 `findStatusPageAnchorDrift`——
状态页必须包含 7 个锚点（ADR 条数、`commands/mod.rs` 行数、门禁步数、判据条数、
判据脚本数、文案棘轮条数、敏感词存量），缺任何一个就报错。

**锚点用宽松模式**（只要求关键字与数字同时出现），比 `findStatusPageDrift` 的精确正则更宽：
措辞小幅调整不会误报，而整项删掉或大改一定会报。
这样形成两层守护：**精确正则核数值、宽松锚点核「这项还在被核」**。

**验证**：`test:architecture` 105 → **107 条**全绿（含一条构造缺锚点的违规样本）；
`check:architecture`、`check:docs`、`check:sensitive` 通过。
判据数 46 → 47、README 与 `scripts.md` 的数字已同步。

**为什么值得记**：这条是**元判据**（判据的判据）。
ADR-ARCH-515 修的是「某一条判据失效」，这条防的是「判据失效这件事本身无人发现」。
**当一类失效的特征是「静默」时，修复不能只修个案——要加一条让静默变成报错的守护。**
---

## ADR-ARCH-517 `check-docs` 曾声称核了没核的事：日志目录不存在时必须如实报告

**背景**：ADR-ARCH-516 把「判据匹配不到就静默跳过」从静默变成报错（状态页锚点元判据）。
顺着同一模式扫其他判据脚本，发现 `check-docs.mjs` 有同类问题，且更隐蔽。

**实测**：`docs/task-logs/` 与 `docs/TASKS.md` **都不存在**
（`docs/PROJECT.md:57` 说明这些路径是「内部溯源标记，指向未发布的材料」，
该协作流程已归档）。而 `checkLogs` 的第一行是
`if (!fs.existsSync(LOG_DIR)) return;`——**整项跳过**。

**问题不在跳过本身**（脚本注释写着「T10.211：台账归档……不存在时门禁照常通过」，是有意的），
**而在输出文案**：`main` 里硬编码
「文档门禁通过：0 行任务、状态枚举、DoD、依赖、里程碑与**任务日志双向一致**」——
**声称核了「任务日志双向一致」，而实际什么都没核**。

**这比状态页那类失效更隐蔽**：不是「措辞变了匹配不到」，而是「文件不存在时的跳过被输出文案掩盖」。
门禁绿 + 输出声称核过 = 读日志的人会以为日志机制还在工作。

**做法**：

- `checkLogs` 返回 `boolean`（`false` = 目录不存在、整项跳过）；
- `main` 的输出按返回值如实说明：「任务日志双向一致」或
  「任务日志未核（`docs/task-logs/` 不存在，该机制已随协作流程归档）」；
NaN

**验证**：`check-docs.test.mjs` 18 → **19 条**全绿；`check:docs` 输出现在如实说明；
`check:architecture` 通过。

**为什么值得记**：ADR-ARCH-516 防的是「判据失效无人发现」，这条防的是
**「判据跳过但输出声称核过」**——两者的共同点是「门禁绿」与「核验真的发生」看起来一样。
**判据的输出文案也是判据的一部分**：它向读日志的人承诺了什么，就必须真的核了什么。
---

## ADR-ARCH-518 架构门禁的通过文案只列举 8 项，实际核 47 条判据

**背景**：ADR-ARCH-517 修掉 `check-docs`「声称核了没核」后，我核实 `check-architecture.mjs`
那条列举多项的通过文案：

```
架构分层门禁通过：246 个模块、1059 条内部依赖，无跨层反向依赖、无依赖环；
测试定位 0 处未锚定切片；环境变量、持久化文件、脚本索引、判据测试覆盖、
PR 主路径接入与 memo 组件的语言订阅均与代码一致。
```

**它列举了 8 项，而 `evaluateArchitecture` 实际汇总 47 条判据。**

**与 `check-docs` 的区别**：这里**没有**「声称核了没核」——8 项都真的核了；
问题是**严重低估覆盖范围**：读日志的人会以为门禁只核这 8 项。

**先核实有没有跳过**：5 处 `if (!fs.existsSync(...)) return []` 早退
（`quota-provider-v1.md`、`lib.rs`、`fixtures/`、`README.md`）——
这些文件在真实仓库里**都存在**，所以没有跳过问题。那 5 处是为合成夹具（判据自测）设计的守卫。

**做法**：文案改为运行时数出判据条数并说明「N 条判据全部零违规」，
列举的 8 项保留（它们是最容易出问题的）：

```
架构分层门禁通过：47 条判据全部零违规；246 个模块、1059 条内部依赖，……
```

**验证**：`check:architecture` 通过且输出如实；`test:architecture` 107 条全绿；
README 的「内 **47 条**」与运行时数出的一致（`status-judge-count` 也在核它）。

**为什么值得记**：这是 ADR-ARCH-517 那条的**另一面**——
517 是「声称核了没核」（正确性问题），这条是「核了但没说清」（表述问题）。
两者都指向同一条原则：**判据的输出文案是它向读日志的人作出的承诺**，
承诺的范围要与实际一致——不能多说（517），也不该少说（本条）。
---

## ADR-ARCH-519 `DESIGN.md` 的 schema 版本声明也加锚点守护

**背景**：ADR-ARCH-515/516 给状态页的 8 处 `if (xxxClaim)` 加了锚点元判据。
我系统扫了 `check-architecture.mjs` 里**所有**早退形式（57 处 `return []`），
按「零违规返回空」（正常）与「条件不满足返回空」（可能跳过）分类，
找出还有一处与 `stepClaim` 同型：

```js
export function findSchemaVersionDrift(root, readFile) {
  const claim = /当前 v(\d+)/u.exec(design);
  if (!claim) return [];        // ← 匹配不到就静默跳过
  ...
}
```

**DESIGN.md 改个说法**（「现行版本 v16」「schema v16」）判据就悄悄不再核，
而门禁照样绿。当前它匹配且一致（DESIGN.md 写「当前 v16」，`db.rs` 最大也是 v16），
但没有守护防止失效。

**做法**：新增第 48 条判据 `findSchemaVersionAnchorDrift`——
`docs/DESIGN.md` 必须包含 schema 版本声明锚点，缺了就报。
锚点用**宽松模式**（版本号语境附近出现 `v + 数字`），比 `findSchemaVersionDrift`
的精确正则更宽：措辞小幅调整不误报，整项删掉或大改一定报。

**补记（ADR-ARCH-519 同批）**：`scripts.md` 的自测条数表此前只列 12 个脚本，
而磁盘上有自测的脚本共 **17 个**——`check-docs`（19 条）、`check-macos-window-launch`（31 条）、
`check-path-length`（5 条）、`check-required-gates`（9 条）、`check-run-health`（23 条）
这 5 个**不在表里，它们的自测条数漂移无人核**（共 87 条）。

已补进表里，负向验证确认有效（把 `check-docs` 改成 99 条，门禁报「索引写 99 条，实际 19 条」）。

**这是「守护不完整」而非「守护失效」**：与 ADR-ARCH-515/519 的区别是那两处判据写好了但会静默跳过，
这里是 5 个脚本**从来没被纳入**。两者都需要扫一遍才能发现——
**加了一条判据后要问「它覆盖了全部应覆盖的对象吗」，而不只是「它能报出违规吗」。**

**验证**：`test:architecture` 107 → **109 条**全绿；`check:architecture` 通过（48 条判据）；
判据数 47 → 48、README 与 `scripts.md` 的数字已同步。

**为什么值得记**：这是 ADR-ARCH-516 那条元判据的**第二次应用**——
516 覆盖状态页的 8 处，这次覆盖 `findSchemaVersionDrift`。
**同一类失效（匹配不到就静默跳过）可能散在多处，修完一处要系统扫一遍剩余的早退。**
---

## ADR-ARCH-520 `check-docs` 台账缺席时整段跳过，输出必须如实说明

**背景**：ADR-ARCH-517 修掉 `checkLogs`「目录不存在时跳过但输出声称核过」。
这轮扫其他判据脚本的早退时发现**同一个脚本里更大的同类问题**。

**实测**：`runChecks` 在 `docs/TASKS.md` 不存在时**提前 return**（`:614-616`），
只核了 `checkEnumsMatchProject`（枚举）。注释写明这是有意的：

> 开源发行版不随仓库发布任务台账与任务日志（内部协作材料）。台账缺席时，
> 只校验与台账无关的契约部分（枚举、跨端事实），台账专项整段跳过。

**问题不在跳过本身，而在输出文案**：`main` 里仍写
「文档门禁通过：0 行任务、状态枚举、**DoD、依赖、里程碑**与任务日志未核」——
**DoD / 依赖 / 里程碑 / 远程集成全部依赖台账行，台账缺席时它们一个都没核**，
但输出声称核了。

**这比 ADR-ARCH-517 那处更严重**：517 是一小项（日志）被跳过而文案掩盖，
这里是**五项**（DoD、依赖、里程碑、远程集成、任务日志）被跳过而文案掩盖。

**做法**：

- `runChecks` 返回 `ledgerChecked`（台账存在且解析成功才是 true）；
- `main` 在 `ledgerChecked === false` 时输出
  「状态枚举与 PROJECT §3.2 一致；任务台账与日志未核（`docs/TASKS.md` 不存在，
  开源发行版不随仓库发布内部协作材料）」——只声称真的核了的那一项。

**验证**：`check-docs.test.mjs` 19 条全绿；`check:docs` 输出如实；`check:architecture` 通过。

**为什么值得记**：这是 ADR-ARCH-517/518 那条原则的**第三次应用**，也是最严重的一次。
**同一个脚本里可能有多处「跳过被文案掩盖」，修完一处要问「还有哪些检查依赖同一个前提」**——
517 只看了 `checkLogs`，这次是同一个 `if (!fs.existsSync(TASKS)) return` 影响五项。
---

## ADR-ARCH-521 两个领域扫完：错误处理与重试、日志与可观测性

**一、错误处理**：扫 `enum *Error*` / `enum *Failure*` 的**取值集合**是否跨文件重复——
**0 组**。10 个错误枚举命名与取值都不同（`QuotaRpcError` / `BoundedReadError` / `ScanFailure` /
`AppServerFailure` / `FallbackCliFailure` / `ClaudeNativeFailure` / `AntigravityFailure` /
`ProbeError` / `SnapshotFailure` / `OpenError`），各自服务自己的失败语义。
前端 3 个错误类（`QueryContractError` / `CostProfileContractError` / `LocalizedError`）同样各不相同。

**二、重试机制**：3 处指数退避实现，参数与语义都不同，**不收拢**：

| 位置 | 基础 | 指数上限 | 封顶 | 额外逻辑 |
|---|---|---|---|---|
| `gateway/routing.rs` | 30s | 16 | 300s | 无（成员级冷却：把失败成员排到后面） |
| `gateway/routing_health.rs` | 60s | 3 | 300s | 无（健康探测阻断：失败达阈值后暂停探测） |
| `quota/mod.rs` | 默认值 | 6 | 3600s | 与 `Retry-After` 取较大值（已被 ADR 收拢为 `rate_limit_backoff_seconds`） |

**特别核实一组同值不同名**：`COOLDOWN_MAX_SECS`（`routing.rs:32`）与 `BLOCK_MAX_SECS`
（`routing_health.rs:22`）都是 `u64 = 300`——**封顶相同是巧合**：
基础值（30 vs 60）、翻倍规则（按 strikes 上限 16 vs 按 block_level 上限 3）、
用途（成员冷却 vs 探测阻断）都不同。与 ADR-ARCH-501「同名同值但分属不同对象」同类。

**三、日志与可观测性**：

- 日志统一用标准 `log` crate（`warn!` 115 / `info!` 32 / `debug!` 29 / `error!` 17），
  **无自建日志包装**；
- 已有判据 `findRawErrorTextDrift` 管「给用户看的错误文案不得直接 `String(cause)`」，
  但它只覆盖前端三个 setter（`setError`/`setMessage`/`setNote`），不管日志——
  **这是合理的**：日志与用户文案是不同出口，用户文案要求可读，日志要求可诊断；
- 核实处理上游响应的模块（`quota/`、`content_sampling.rs`、`probe.rs`）**没有**把 body/text 写进日志，
  需要脱敏的地方都有 `redact` 包裹且有测试（`health.rs:360`、`agent_config/preview.rs:58`）。

**验证**：本批无代码改动；`check:docs` 与 `check:sensitive` 通过。
---

## ADR-ARCH-522 `PhoneSyncState` 的跨端取值加判据

**背景**：扫「状态管理与数据流」时发现 `budget_publish.rs`、`usage_dimensions_publish/mod.rs`、
`routing_publish/snapshot.rs` 三处各有 `static STATUS`——先核实是否可收拢：
**不能**，三个状态结构字段不同（`PhoneSyncStatus` 3 个字段、`RoutingPublishStatus`
多一个 `flows: usize` 且 `state` 取值集合不同、`UsageDimensionsStatus` 按维度分三档），
与 ADR-ARCH-497 的「字段完全相同」不同——这里是「部分相同」，
收拢会引入可选字段或语义混淆。

**但顺着查 `state` 的取值集合时发现一个守护缺口**：`PhoneSyncStatus.state` 的注释写着
「`off`, `signed-out`, `ok`, `not-deployed` or `error`」共 5 个值，
TS 侧 `src/utils/contracts/budget.ts` 声明 `PhoneSyncState` 联合类型、
`budgetDisplay.phoneSyncHint` 用 `switch` 消费。

**Rust 新增第 6 个 state 而 TS 没跟时**，前端会落到 `default` 分支显示「pending」——
不报错、不崩，只是用户看到的状态说明不对，而所有测试都绿。
前端测试只覆盖了 5 个已知的 state（`BudgetSection.test.tsx:108-112`），
**没有任何守护保证两端取值集合相等**。

**做法**：新增第 49 条判据 `findPhoneSyncStateDrift`——
从 Rust 侧扫 `state: "…"` / `state = "…"` 的字面量、
从 TS 侧读 `PhoneSyncState` 联合类型，要求两侧集合相等；
任一侧多出的值都报（Rust-only = 前端会落到 default；TS-only = 死分支）。

**实测两端各 5 个值完全一致**（`error` / `not-deployed` / `off` / `ok` / `signed-out`），
负向验证确认能检出漂移。

**验证**：`test:architecture` 109 → **111 条**全绿；`check:architecture` 通过（49 条判据）；
判据数 48 → 49、README 与 `scripts.md` 已同步。

**为什么值得记**：这是 ADR-ARCH-503 那条（quota 原因码跨端差集）的**同型但更简单**的版本。
**同一类漏洞会以不同规模反复出现**——503 是 27 个码里 12 个缺口（需要拍板文案），
这条是 5 个值里 0 个缺口（只需守护）。
扫一个领域时要问「这个领域的跨端取值有没有守护」，而不只是「有没有重复实现」。
---

## ADR-ARCH-523 11 个跨端字符串联合类型加判据：`PhoneSyncState` 同类缺口的完整版

**背景**：ADR-ARCH-522 给 `PhoneSyncState` 加了守护。顺着扫发现**同类缺口有 11 个**——
这些类型在 Rust（enum + `serde` 序列化）与 TS（字符串联合类型）两端都有定义、
**当前取值集合完全一致，但没有任何判据保证它们继续一致**。

| 类型 | 值数 | Rust 侧 |
|---|---|---|
| `QuotaScope` / `QuotaSource` / `QuotaMode` / `QuotaActionKind` | 3 | `quota/types.rs` |
| `QuotaWindowStatus` / `BudgetLevel` | 4 | `quota/types.rs` / `budget.rs` |
| `QuotaCapability` | 5 | `quota/types.rs` |
| `QuotaUnit` | 6 | `quota/types.rs` |
| `WireApi` | 3 | `gateway/store.rs` |
| `ReportKind` / `EntityKind` | 2 | `period_report.rs` / `stats_query.rs` |

**任一端加一个值**，另一端的 `switch` / 联合类型就会落到 `default` 或类型不匹配——
不报错、不崩，只是行为不对，而所有测试都绿。

**做法**：新增第 50 条判据 `findCrossEndUnionDrift`——
从 Rust 侧读 enum 的 wire 取值（逐个 `#[serde(rename = "…")]` 优先，
否则按 enum 上的 `rename_all`（`kebab-case` / `snake_case` / `camelCase`）转换），
从 TS 侧读 `export type X = 'a' | 'b';` 的取值集合，要求两侧相等。

**实现时踩的两个正则坑**（都会导致全部误报）：

1. `rename_all` 的值可能是 `snake_case`（含下划线）也可能是 `kebab-case`（含连字符）——
   字符类写成 `[a-zA-Z-]` 漏了下划线、改成 `[a-zA-Z_]` 又漏了连字符，
   最终必须是 `[a-zA-Z_-]`。**这条坑的诊断过程值得记**：`lastBlock` 抓对了、
   `styleMatch` 却是 `null`，插桩打印 `style` 才发现是字符类漏字符。
2. 属性块匹配不能只用一条大正则（`#[serde(...)]` 里可能有多个参数）——
   改成「先抓属性块、再在块内找 `rename_all`」两步。

**补记（判据写完后又扫出 2 个遗漏）**：判据上线后我按「Rust 侧带 `rename_all` 的 enum
∩ TS 侧字符串联合类型」这个更宽的口径复核，找出 **2 个判据没覆盖的类型**：
`AnomalyUnit`（`usage_anomaly.rs`，3 值）与 `CostBillingCycle`（`model.rs`，2 值）。
两者取值都一致，只是我列清单时漏了。

已补进 `CROSS_END_UNION_TYPES`（共 13 个），并给 `convertVariant` 补了 `lowercase`
支持（`CostBillingCycle` 用的是 `rename_all = "lowercase"`，而我最初只处理
`kebab-case` / `snake_case` / `camelCase` 三种）。

**为什么值得记**：这验证了「判据的清单本身也会漏」——
写完判据后要**用判据之外的口径复核一遍**（这里是「Rust enum ∩ TS 联合类型」的交集），
而不是相信手写的清单是完整的。

**第二次补记（最宽口径复核又找出 2 个）**：按「Rust `enum`（不限 `pub`、不限有无 `rename_all`）
∩ TS `export type X =`」这个最宽口径复核，23 个交集里有 10 个不在清单。逐个核实后：

- **6 个用 `(typeof CONST)[number]` 派生**（`AlertKind` / `AnomalyKind` / `BudgetMetric` /
  `BudgetPeriod` / `BudgetScopeKind` / `WebhookPlatform`）——值来自常量数组，
  判据要覆盖它们得额外解析常量定义；本轮不做（成本高于收益，且这些常量的跨端漂移
  会被现有的类型检查与契约测试拦住）；
- **2 个非字符串联合**（`ToolChartSlotAssignment = number | 'other'`、
  `CostBillingMode = 'payg'` 单值）——不是同类；
- **2 个真字符串联合**（`CostCurrency`、`CostProvider`）——**已补进清单**（共 15 个）。

补进去时又发现判据的一个缺陷：`tsUnionValues` 的正则要求 wire 值**小写开头**
（`[a-z]`），而 `CostCurrency` 是 `'USD' | 'CNY'`（大写）——判据误报「TS 侧没有」。
已放宽为 `[A-Za-z]`。

**这两次补记的共同教训**：判据的清单与正则都会漏/过窄，
**写完判据后要用判据之外的口径复核两遍**（第一次按 `rename_all` 口径、第二次按最宽口径），
而且每补一个类型都要跑一遍判据——`CostCurrency` 就是补进去之后才暴露正则过窄的。

**验证**：`test:architecture` 111 → **113 条**全绿；`check:architecture` 通过（50 条判据）；
判据数 49 → 50、README 与 `scripts.md` 已同步。

**为什么值得记**：ADR-ARCH-522 修的是 1 个类型，这条是**同类缺口的完整版**（11 个）。
**修完一个具体问题后要问「同类问题还有多少个」**——522 只扫了 `budget_publish.rs` 附近的
状态结构，523 系统扫了全部 76 个前端字符串联合类型、找出 12 个跨端的（11 个加
`PhoneSyncState`），逐一核实后全部一致。
---

## ADR-ARCH-526 判据支持 `(typeof CONST)[number]` 派生，覆盖最后 6 个跨端类型

**背景**：ADR-ARCH-523 及其两次补记，判据覆盖 15 个跨端联合类型。
ADR-ARCH-523 留下的 6 个「用 `(typeof CONST)[number]` 派生」的类型本轮处理。

**实测这 6 个全部一致**：

| 类型 | 值数 | Rust 侧 | TS 侧常量 |
|---|---|---|---|
| `AlertKind` | 4 | `alert_webhook/mod.rs` | `ALERT_KINDS` |
| `AnomalyKind` | 7 | `usage_anomaly.rs` | `ANOMALY_KINDS` |
| `BudgetMetric` | 2 | `budget.rs` | `BUDGET_METRICS` |
| `BudgetPeriod` | 3 | `budget.rs` | `BUDGET_PERIODS` |
| `BudgetScopeKind` | 4 | `budget.rs` | `BUDGET_SCOPE_KINDS` |
| `WebhookPlatform` | 6 | `alert_webhook/mod.rs` | `WEBHOOK_PLATFORMS` |

它们当前没漂，但同样没有守护——与前 15 个同类。

**做法**：`tsUnionValues` 支持第二种写法——遇到 `(typeof CONST)[number]` 时
去常量数组的定义里读取值（常量数组找不到定义就返回 `null`，让别的判据负责）；
6 个类型补进 `CROSS_END_UNION_TYPES`（共 **21 个**）。

**验证**：`findCrossEndUnionDrift` 21 个类型全部一致零违规；
`test:architecture` 113 条全绿；`check:architecture` 通过（50 条判据）。

**为什么值得记**：这是 ADR-ARCH-523 那条「修完一个具体问题后要问同类还有多少个」的
**第三次应用**，也是收尾——从 1 个（522）→ 11 个（523）→ 13 个（524）→ 15 个（525）
→ 21 个（526）。**清单是逐轮补全的，每次补完都以为完整了，下一次用更宽的口径复核
又能找出遗漏**——所以判据上线后要持续复核，而不是一次写完就信任。
---

## ADR-ARCH-527 第三个口径复核：7 个「名字不同」的跨端类型

**背景**：ADR-ARCH-523/524/525/526 四次补记把跨端联合类型的守护从 1 个补到 21 个。
每次都换了口径（`rename_all` → 最宽 → `(typeof CONST)[number]`），本轮用**第三个口径**：

> Rust 侧所有 `derive(Serialize)` 的 enum（36 个） ∩ TS 侧所有 `export type` / `export interface`
> ——**不要求名字相同**，只看 TS 侧是否有「同名前缀/后缀」的近似名。

**找出 8 个候选，其中 7 个是真实的跨端类型但名字不同**：

| Rust 名 | TS 名 | 值数 |
|---|---|---|
| `BalanceVendor` | `QuotaBalanceVendor` | 5 |
| `CheckState` | `AnomalyCheckState` | 3 |
| `Granularity` | `AnomalyGranularity` | 3 |
| `ItemStatus` | `LocalBackupItemStatus` | 3 |
| `PlanVendor` | `QuotaExperimentalPlanVendor` | 3 |
| `SamplingMode` | `ContentSamplingMode` | 3 |
| `Strategy` | `RoutingStrategy` | 4 |

（第 8 个 `CostBillingMode` 名字相同但只有 1 个值，已在清单里。）

**实测 7 个全部一致**（Rust kebab/snake/camel ↔ TS 字面量），但**判据的清单靠名字匹配，
所以这 7 个完全不在守护范围内**——这是真实的缺口。

**做法**：新增 `CROSS_END_UNION_ALIASES` 显式映射 Rust 名 → TS 名，
判据循环改为遍历 `CROSS_END_UNION_TYPES` + 别名的键，TS 侧按别名查。

**负向验证**：把 `QuotaBalanceVendor` 的 `relay` 改成 `relayx`，判据同时报出
「Rust enum 产出 relay，但 TS 没有」与「TS 声明了 relayx，但 Rust 不产出」；恢复后通过。

**验证**：`findCrossEndUnionDrift` **28 个类型**全部一致零违规；
`test:architecture` 113 条全绿；`check:architecture` 通过（50 条判据）。

**为什么值得记**：这是同一类缺口的**第五次应用**，也是口径最宽的一次。
前四次都是「TS 侧有同名 type」，这次是「TS 侧名字不同」——
**判据的覆盖面取决于它的匹配口径，而口径总可以更宽**。
所以判据上线后要不断问「还有什么对象没被这个口径覆盖」，而不是一次补完就收工。
---

## ADR-ARCH-528 第四个口径复核：TS 内联字段里的联合类型

**背景**：ADR-ARCH-523/524/525/526/527 五次补记把跨端联合类型的守护从 1 个补到 28 个，
每次都换口径。本轮用**第四个口径**：

> TS 侧**内联在 interface 字段上**的字符串联合（不通过 `export type`），
> 与 Rust 侧 `derive(Serialize)` 的 enum 按**值集合完全相同**匹配。

**找出 1 个**：`AuthMode`（`gateway/store.rs`，`key` / `none`）↔
`ProviderDraft.authMode?: 'key' | 'none'`（`features/gateway/providerDrafts.ts`）——
TS 侧没有 `export type AuthMode`，而是内联在字段上，所以前五个口径都漏了它。

**做法**：

- 新增 `CROSS_END_UNION_INLINE_FIELDS` 映射（Rust 名 → TS 字段名）；
- `tsUnionValues` 支持第三种写法：内联字段；
- 判据的名字列表加上内联字段的键（共 **29 个**类型）。

**实现时踩的一个坑**（会导致假违规）：内联正则第一版在**任何** source 里匹配到
`authMode: 'none' }` 这种单值就返回——第 206 个 source 里正好有这种窄化写法，
判据报「Rust 产出 key，但 TS 没有」。已加 `values.size < 2` 的守卫：
**单值不是联合类型**，要继续找。

**验证**：`findCrossEndUnionDrift` 29 个类型全部一致零违规；
`test:architecture` 113 条全绿；`check:architecture` 通过（50 条判据）。

**为什么值得记**：这是同一类缺口的**第六次应用**。六次用了六个不同口径：
`PhoneSyncState` 单点 → TS 有同名 `export type` → `rename_all` 口径 → 最宽口径 →
`(typeof CONST)[number]` 派生 → **TS 内联字段**。
**每次换口径都能再找出遗漏，说明「一次补完」是幻觉**——
判据的覆盖面取决于口径，而口径总可以更宽。
这条经验对所有「清单型判据」都成立：清单要持续复核，且每次复核换一个新口径。
---

## ADR-ARCH-529 字段级跨端守护**不做**：口径复杂度远高于枚举，且已有精确先例

**背景**：ADR-ARCH-523 到 528 六次用不同口径把「跨端联合类型」的守护从 1 个补到 29 个。
自然的下一个问题是：**跨端 struct 的字段级契约**要不要也这样守护？

**实测规模**：Rust 侧 185 个 `derive(Serialize)` struct、TS 侧 493 个 interface/type，
**70 个同名**；只算 `pub` 字段（私有字段不序列化）后 59 个有字段交集，
其中 **50 个字段完全一致、9 个有差异**。

**但这 9 个差异经核实全部不是漂移，而是口径问题**：

| 类型 | 差异 | 真实原因 |
|---|---|---|
| `HealthReport` | Rust 7 字段 vs TS 4 字段 | `health.rs` 里有**两个** `HealthReport`（生产 + 测试），我的扫描取了错误的定义；权威定义实际 4 = 4 一致 |
| `AppSettings` / `CloudConfig` | TS-only 全是 snake_case | TS 侧有**两套** interface：给 IPC 用的 snake_case 与给 UI 用的 camelCase——机械比对会把它们当成漂移 |
| `AnomalyFinding.lastAt` / `ModelsDevCandidate.score` | Rust-only | 都是**私有字段**（无 `pub`），不序列化；第一版扫描没区分 `pub` |
| `RouteAttempt` / `WebhookEndpoint` | 字段名不同 | Rust 侧与 TS 侧是**不同语义的结构**（TS 的 `RouteAttempt` 在 `features/gateway/types.ts`，Rust 的在 `peer_live.rs`），只是碰巧同名 |

**为什么不做**：

1. **口径复杂度远高于枚举**：枚举只有「取值集合」一个维度，
   struct 有字段名、camelCase/snake_case 转换、可选性（`probe?` vs `probe`）、
   同名多定义、两套 interface 五六个维度——机械比对必然大量误报。
2. **已有精确先例**：`tests/frontend-contracts.test.mjs:4408` 的
   「AppSettings 的字段在 Rust 与 TypeScript 两侧一致」做了双向比对 +
   **豁免登记表（Rust-only 字段必须写明理由）+ 登记表失效检查**——
   这说明字段级契约**需要人工判断哪些字段是「Rust-only 且前端不需要」**，
   不能机械要求相等。
3. 为 59 个类型各写一份带豁免表的守护，成本远高于它拦下的东西，
   且会诱使下一个人为了通过门禁而机械补齐字段（那正是「为了形式统一而合并语义不同的概念」）。

**所以本轮不做**，但把规模与判断依据记下来——
下次有人想「把字段级也机器化」时，先读这条。

**顺带核实第七个口径（Kotlin）**：安卓侧 54 个 `enum class` 与 Rust 侧 36 个
`derive(Serialize)` enum **交集为 0**——安卓只读云端快照、不直接消费 Rust 的序列化，
命名完全不同。这符合架构，无缺口。

**验证**：本批无代码改动；`check:docs` 与 `check:sensitive` 通过。
---

## ADR-ARCH-530 数据访问与缓存扫完：无重复、无泄漏、身份单一来源

**背景**：题目列出的领域里「数据访问与缓存」还没系统扫过。

**一、三个同名 `struct StoreFile`**（`gateway/routing.rs:713` / `gateway/probe.rs:48` /
`gateway/store.rs:68`）——**不收拢**：它们是三个不同文件的持久化格式
（`groups` / `settings` / `providers`），只有 `schema_version` 相同。
与 ADR-ARCH-501 的 `CONFIG_SCHEMA_VERSION` 同类：
各自不同文件的 schema 版本，合并会让「哪个文件升版」这个信息消失。

**二、内存缓存的失效键与有界性**（逐个核实）：

| 缓存 | 键 | 失效/清理 | 有界 |
|---|---|---|---|
| `commands/price_feed.rs` `USABLE_FEED_CACHE` | `FeedFileKey` =（路径, mtime, 大小） | 文件变了键就变 | 单值 |
| `commands/gateway_overlay.rs` `ROWS_CACHE` | （PathBuf, 内容字符串） | 同上 | 单值 |
| `session_analysis` `REQUESTS` | 窗口 label | 请求完成即 `remove`；新请求取消旧的 | 窗口数有界 |
| `device_identity` `CACHE` | 数据目录 PathBuf | 无（身份不变） | 单机上路径数有界 |
| `project_index` `SLOTS` | db 路径 PathBuf | 无 | 同上 |
| `tray_panel` `CACHE` | — | — | 单值 |
| `scanner/checkpoints` `CACHE` | 来源标识 | — | 来源数有界 |

**三、清理入口**：4 个（`clear_antigravity_probe_cache` / `clear_remote_cache` /
`clear_codex_local_cache` / `clear_claude_native_probe_cache`），
对应四条数据来源，各自独立——与 ADR-ARCH-493「两个不同对象的校验阈值不同」同类，**不收拢**。

**四、设备 ID 单一来源**：`device_identity::CACHE` 是唯一缓存，
其他 7 个模块（`settings` / `routing_publish` / `budget_publish` /
`usage_dimensions_publish` / `lib.rs` 等）都通过 `for_data_dir` / `for_db` 取——
**没有第二个副本**。

**验证**：本批无代码改动；`check:docs` 与 `check:sensitive` 通过。
---

## ADR-ARCH-531 UI 组件与设计系统扫完：色值硬编码的 87 个交集全是合法用法

**背景**：题目列出的领域里「UI 组件与设计系统」还没系统扫过。
已有的 `findDeadDesignTokenDrift` 只守「死令牌」（定义了没用），
**不守「绕过令牌」**——所以扫了一遍硬编码色值。

**实测**：`src/styles/*.css` 有 250 处 `#rrggbb`，其中 185 处在 `tokens.css`
（令牌定义文件本身，色值在那里是正常的）。其余 65 处分散在 4 个文件，
与 `tokens.css` 的色值有 **87 个交集**——看起来像「同一视觉语义两处定义」。

**但逐类核实后全部是合法用法**：

| 模式 | 例子 | 为什么合法 |
|---|---|---|
| 局部令牌定义 | `widget.css:35` `--wl-bg: #ffffff` | 挂件有独立视觉体系（`--wl-*` 前缀），不是绕过全局令牌 |
| 降级 fallback | `shareCardModal.css:205` `var(--color-accent, #3b82f6)` | 令牌缺失时的兜底，是**推荐的**写法 |
| 海报品牌色 | `shareCardModal.css:225-239` 的五种版式配色 | 海报是**导出图**，不跟随主题，用主题令牌反而会破坏导出的一致性 |

**所以不收拢**——这与任务池里「壁纸 43 条」「海报文案」同级：
海报与挂件的视觉是有意的独立体系，
强行统一成主题令牌会破坏它们各自的要求（导出图必须跨主题一致）。

**为什么值得记**：87 个交集是个**看起来很大但实际为零**的发现。
**判据只看形式（「同一个色值出现两次」）会误报这类情况**——
必须看语义：局部令牌、降级 fallback、有意的独立体系都是合法的。
这与 ADR-ARCH-529 的字段级守护同类：**形式相同不等于语义重复**。

**验证**：本批无代码改动；`check:docs` 与 `check:sensitive` 通过。
---

## ADR-ARCH-532 `PlannedAlert` 三份定义收拢为一份：三类提醒共用同一个结构

**背景**：ADR-ARCH-177/178 把「怎么投递」收进了 `alert_delivery`，但「投什么」这个结构体当时留在了各自的模块里。上一轮（ADR-ARCH-531）扫 UI 组件时顺带发现：`budget.rs`、`usage_anomaly.rs`、`quota/alerts.rs` 各定义一份 `PlannedAlert`。

**实测**：前两份的字段**逐字相同**（连 `cost` 的注释都一样），第三份少一个 `cost` 字段；三份的 `DeliverableAlert` 实现也逐字相同。标识字段名各不相同（`rule_id` / `id` / `provider_id`），但语义都是「这条提醒属于哪个来源」，而 `DeliverableAlert` **根本不读它**——它只读 `title` / `body` / `cost`。

**为什么该收**：这不是「形式相同」，而是**加字段要改三处**的真实风险。第四类提醒（或给某类提醒加一个字段）一旦出现，漏改一处不会编译失败，只会表现为「某类提醒的 webhook 少了费用」——正是 ADR-ARCH-177 记录的那类静默退化。

**做法**：权威定义放进 `alert_delivery::PlannedAlert`，标识字段统一叫 `source_id`；额度提醒原本没有 `cost`，现在显式传 `None`（语义写在构造点注释里，不再靠「结构体少一个字段」来表达）。

**顺带删掉一份会漂移的替身**：`tests/quota_parser.rs` 按 `#[path]` 原样编进 `src/quota/alerts.rs`，为此在测试里手写了一份 `mod alert_delivery` 替身（`DeliverableAlert` trait + `deliver_alerts`）。替身与生产文件是两份定义，字段一变就漂——正是本批要消灭的东西。改为 `#[path = "../src/alert_delivery.rs"]` 直接编入生产文件；它的两个依赖（`alert_webhook` 空替身、`quota::alerts::AlertNotifier`）本来就都在，唯一要补的是让替身的 `AlertKind` 也是 `Copy`（生产里是 `Copy`，`deliver_alerts` 每条提醒都要用它）。

**为什么值得记**：ADR-ARCH-177/178 收的是「投递策略」，本批收的是「投递载荷」。两者都收完之后，`alert_delivery` 才真正成为三类提醒的单一入口：模块只负责「算哪些要发」，投递需要的一切（结构、顺序、失败策略）都在这一个文件里。另外，测试里的手写替身是**平行实现的另一种形态**——它不会出现在「同名函数跨文件」的扫描里，因为名字和位置都不同，只有顺着 `#[path]` include 关系才能发现。

**验证**：`cargo fmt` / `cargo clippy --all-targets -- -D warnings` 通过；`cargo test --lib` **1,767 passed / 0 failed**（与基线一致）；`cargo test --test quota_parser` **267 passed / 0 failed**；`npm run check` 整段通过。
---

## ADR-ARCH-533 上游 chunk 的解析口径收拢为一份：`anthropic` 与 `gemini` 的 `push_chunk` 逐字重复

**背景**：扫「Rust 侧同名方法」时，`push_chunk` 出现 4 次——它是 `ChatStream` trait 的方法，三个转换器各实现一次（`convert.rs` 的 `StreamConverter`、`anthropic.rs` 的 `MessageStream`、`gemini.rs` 的 `GeminiStream`）。逐个对比实现体发现 `anthropic` 与 `gemini` 那两份**高度重复**。

**实测**：两份的 55 行里 **47 行逐字相同**（只差变量名 `tool` / `state`）：

| 重复的部分 | 内容 |
|---|---|
| `usage` 抓取 | `chunk.get("usage").filter(is_object)` |
| `choice` 定位 | `chunk.pointer("/choices/0")` |
| `delta` 取值 | `choice.get("delta").cloned().unwrap_or_default()` |
| `reasoning` 提取 | `reasoning_content` 优先、其次 `reasoning`、空串视为没有 |
| `text` 提取 | `delta.content` 且非空 |
| `tool_calls` 累加（22 行） | `index` 缺省 0；`id` 覆盖、`name` 与 `arguments` **增量 `push_str`** |
| `finish_reason` | `choice.finish_reason` |

连两个 tool 状态结构体都逐字相同：`anthropic` 叫 `PendingTool`、`gemini` 叫 `ToolState`，字段都是 `id` / `name` / `arguments`。

**为什么该收**：这不是形式统一。`name` 与 `arguments` 是**增量累加而不是覆盖**——这个口径只写在代码里、没有注释解释，改错的表现是「某个协议下工具调用参数丢了一半」，而它只在流式分片时出现，现有测试很难碰巧覆盖。`reasoning_content` 与 `reasoning` 的回退顺序同理。

**做法**：在 `convert.rs`（`ChatStream` trait 的权威位置，`anthropic.rs` 本来就从它导入）加 `ChatChunk` / `chat_chunk()` / `PendingToolCall` / `tool_call_key()`。两个转换器改成「读公共部分 → 各自输出」：

- `anthropic` 输出 `content_block_delta` 事件；`gemini` 输出 `parts` 数组——**输出格式完全不动**；
- 净删 61 行（两处各删 45/46 行，`convert.rs` 加 101 行）。

**`convert.rs` 自己的 `ToolState` 不收拢**：它有 7 个字段（多 `output_index` / `call_id` / `custom` / `opened`），因为 Responses 协议要给每个工具调用分配 `output_index`、要区分 custom tool、要在 `added` 事件里标记是否已开——与那两份的三字段结构语义不同，合并会把它退化成需要大量 `Option` 的宽结构。

**为什么值得记**：这是「同名方法」这个口径第一次抓到**跨协议的输入解析重复**。此前扫过的重复都在同一个领域内（三个 publish 模块、三个提醒模块），而这里是「两个协议转换器读同一份上游格式」——**上游格式是唯一的，读它的口径就该只有一份**。同时它也印证了 ADR-ARCH-529 的边界：形式相同不等于语义重复（`convert.rs` 的 `ToolState` 就是反例），要逐字段看语义。

**验证**：`cargo fmt` / `cargo clippy --all-targets -- -D warnings` 通过；`cargo test --lib` **1,767 passed / 0 failed**（与基线一致）。
---

## ADR-ARCH-534 补完 ADR-ARCH-533 的漏项：`StreamConverter` 自己也该用共享解析

**背景**：ADR-ARCH-533 把 `anthropic.rs` 与 `gemini.rs` 的 `push_chunk` 收拢到 `convert.rs` 的 `chat_chunk()`。收完复查发现**权威文件自己漏了**——`convert.rs` 里的 `StreamConverter::push_chunk` 仍然手写一遍同样的解析（`usage` 抓取、`/choices/0` 定位、`delta` 取值、`reasoning_content`→`reasoning` 回退、`content` 非空、`tool_calls` 遍历、`finish_reason`），`on_tool_call` 里的 `index` 缺省 0 也还是内联。

**实测**：三处 `push_chunk` 现在是「两处用共享层、一处手写」。改动前 `StreamConverter` 那份与另两份的差异只在**输出**（`on_reasoning` / `on_text` / `on_tool_call` 回调）与 `reasoning` 用 `unwrap_or_default()` 而非 `Option`——输入解析口径完全相同。

**做法**：`StreamConverter::push_chunk` 改成 `let chunk = chat_chunk(chunk);` 后按字段分发，`on_tool_call` 的 key 提取改用 `tool_call_key(call)`。净删 11 行。

**为什么不与 ADR-ARCH-533 合并成一批**：那批的判断依据是「`anthropic` 与 `gemini` 两份逐字重复」；这一处当时被判为「语义不同不收」（因为 `ToolState` 有 7 个字段），那个判断对**状态结构**成立，但对**输入解析**不成立。分两批才能把「状态结构不收」与「输入解析要收」这两个不同结论分别记清楚——合并会让人以为整块都不该动。

**为什么值得记**：这是「收拢后要复查权威文件自己」的一个实例。新抽象加在 `convert.rs`，而 `convert.rs` 里恰好还有一份同类实现——**加抽象的地方往往正是最容易漏掉的地方**，因为写的人会默认「这里已经是权威的了」。现在三处 `push_chunk` 的输入解析口径只有一份，输出格式各自保留。

**验证**：`cargo fmt` / `cargo clippy --all-targets -- -D warnings` 通过；`cargo test --lib` **1,767 passed / 0 failed**（与基线一致）。
---

## ADR-ARCH-535 逐字相同函数体只剩 3 组，全是刻意的等价性基准；安卓与前端命名无重复

**背景**：ADR-ARCH-534 的教训是「加抽象的地方最容易漏」，顺着它复查已收拢抽象是否漏了权威文件自己——`alert_throttle`（ADR-ARCH-459）两处调用点都已迁移、`cloud_snapshot` 三处都用上了，没有漏项。接着用最硬的口径扫了一遍全仓：**Rust 侧函数体逐字相同**（≥6 行、剥掉注释与缩进后哈希）。

**实测只有 3 组，全在 `commands/stats_perf_oracle.rs` 与 `commands/mod.rs` 之间**：

| 函数 | 行数 |
|---|---|
| `get_local_entity_dashboard_impl_at` | 31 |
| `sort_entity_distribution` | 11 |
| `get_local_stats_v2_snapshot_at` | 7 |

**不收拢——这是刻意的**：oracle 的文件头写着「下方分隔线之间是 `945cc718:src-tauri/src/commands/mod.rs` 中被 T10.167 改动或依赖其改动的函数（**同名、同实现**，局部定义遮蔽 `super::super::*` 的同名新实现）」。`stats_perf_tests` 在两本合成账本上把 `oracle::overview` / `oracle::details` / `oracle::entity` 与生产实现的完整 JSON **逐字段比较**。

**这正是「行为基线」的标准形态**：它与生产实现的重复是**目的本身**——一旦收拢成一份，等价性测试就变成「自己跟自己比」，T10.167 那次「结果不变」的重构就失去了证据。文件头也写了出路：「若以后有意改变 Stats v2 / 明细 / 专属看板的输出，请同步改这里或连同对应等价测试一起删除」。

**为什么值得记**：这是「删除超过积累」的一个明确边界。**重复不等于熵**——当两份代码的关系是「一份是另一份的历史快照，且有测试逐字段核它们相等」时，删掉快照会让测试失去意义。判断标准不是「有几份」，而是「删掉其中一份，剩下的一份还能不能证明它是对的」。

**顺带核了三个命名口径，均无重复**：前端 52 个自定义 hook 无重名；安卓 `object` 单例无重名、安卓 `class` 无重名；安卓同名 `fun` 里只有两个 `formatCompactTokens` 是跨文件同名——但它们单位精度不同（海报用 `APP_TOKEN_UNITS` 的 M/B 两位、挂件用 `WIDGET_TOKEN_UNITS` 的一位），`FormatLayerBoundaryTest` 正是守这个差异的，**不收拢**。`custom_response.rs` 的 `generatedAt` 与 `cloud_snapshot::content_key` 也不同：前者解析**别人写的**响应（5 个字段回退 + 5 分钟时钟容差），后者去掉**自己的**时间戳。

**验证**：本批无代码改动；`check:docs` / `check:sensitive` / `check:architecture` 通过。
---

## ADR-ARCH-536 结构相同的函数体扫完：3 组候选全部不收拢

**背景**：ADR-ARCH-535 扫的是「逐字相同」，只能抓到连变量名都一样的情况。这轮把**标识符归一化**后再比（保留控制流、字面量与调用形状），能抓到「改名后的重复」。

**实测只有 3 组**：

| 候选 | 行数 | 判定 |
|---|---|---|
| `gateway_set_model_access` / `gateway_set_paused` | 13 | 不收——`#[tauri::command]` 包装 |
| `scan_gemini` / `scan_grok` / `scan_dsh` | 12 | 不收——各自的目录约定 |
| `update_quota_snapshot_sync_enabled` / `update_desktop_widget_enabled` | 11 | 不收——具名入口本身有价值 |

**逐个说明**：

1. **网关两个 setter**：签名由 `#[tauri::command]` 契约决定（`State<'_, Arc<Mutex<AppSettings>>>` 等），且操作的是不同字段（`model_access_enabled` / `gateway_paused`）。与 ADR-ARCH-512「45 处 `xxx` → `xxx_impl` 是有意的状态注入解耦」同类。

2. **三个 scanner 入口**：都是「用各自的 home 目录调各自的 `_root` 函数」的两行转发。收成泛型要传「home 目录函数 + root 函数」两个参数，**Deletion Test 不通过**——删掉这层后调用点仍要写 `scan_gemini_root(&gemini_chats_root(&gemini_home_dir()), ...)`，而三个目录约定（`~/.gemini/chats` / `~/.grok` / `~/.dsh/sessions`）各不相同，抽象只会把它们混在一处。

3. **settings 的单字段更新**（这个最像该收的）：`update_quota_snapshot_sync_enabled` / `update_desktop_widget_enabled` / `update_gateway_paused` 三个的函数体**逐字相同**，都是「取锁 → 读最新 → 改一个 bool → 落盘 → 返回」。但**不收**：

   - 底下已经有 `with_settings_write_lock`（18 处共用，锁顺序与跨进程 SQLite 事务都封装在内）——**复杂性的那一层已经收拢过了**；
   - 再往上收成 `update_bool_field(app, |s| &mut s.xxx, value)`，调用点仍要写一次字段名，而**具名函数本身是给调用方看的文档**（`quota_sync/mod.rs:1539` 与 `widget_window.rs:917` 读起来是「更新额度同步开关」「更新挂件开关」，而不是「更新某个 bool 字段」）；
   - 同文件里 `update_model_access_enabled` 多写一个 `model_access_version`、`update_gateway_port` 有端口下限回退、`update_background_pause` 是 `match` 两个字段——**收进去之后这些变体都要走 `Option`/分支**，正是 ADR-ARCH-529 说的「口径复杂度远高于收益」。

**为什么值得记**：`update_*` 那组是这轮最像重复的候选（函数体真的逐字相同），但**Deletion Test 的答案是「复杂性不会消失」**——锁语义已经在 `with_settings_write_lock` 里了，剩下的三行是「哪个字段」的声明，而那个声明恰恰应该留在具名函数上。这是「同一语义只留一种标准实现」的一个反例边界：标准实现是**锁与读改写的顺序**（已收拢），不是**每个字段的具名入口**。

**顺带**：前端侧逐字相同的函数体（≥8 行）**0 组**。

**验证**：本批无代码改动；`check:docs` / `check:sensitive` / `check:architecture` 通过。
---

## ADR-ARCH-537 `CodexTarget` 删除：与 `AgentTarget` 字段逐字相同，且权威位置就在隔壁

**背景**：扫「跨文件字段集完全相同的 struct」（≥3 字段）得到 5 组候选，逐个核实后 4 组是刻意的边界隔离，只有 1 组是真重复。

**先说 4 组不收的**：

| 候选 | 为什么不收 |
|---|---|
| `RawActive` / `LiveRequest`（`peer_live.rs`） | 序列化边界的内外两套：前者 `Deserialize` 读对端响应、后者 `Serialize` 发给前端 |
| `BalanceSourceConfig` / `SetBalanceSourceInput`（`quota/balance`） | 前者落盘（`deny_unknown_fields`）、后者入参，合并会让落盘格式与 API 契约互相牵连 |
| `Anchor` / `Bounds`（`widget_window.rs`） | 托盘点击位置 vs 显示器工作区——**语义不同**（`Anchor` 宽高为 0 表示只是一个点），不是同一个概念 |
| `CodexUsageCounters` / `Usage` | 前者是 scanner 的高水位差分计数（有 `delta_from_high_water`），后者是网关账本 |

**`AgentTarget` / `CodexTarget` 该收**，理由三条：

1. **字段逐字相同**：`base_url` / `token` / `model`，都是 `&'a str` 借用；`AgentTarget` 只多一行注释说明 `model` 的取值形态。
2. **权威位置就在隔壁**：`agent_config.rs` 的文件头写着「following the Codex writer (T10.265)」——`CodexTarget` 是先写的，`AgentTarget` 是后建的通用版。而 `codex_config.rs` **已经从 `agent_config` 导入 4 个类型**（`AgentApplyResult` / `AgentBackupView` / `AgentPreview` / `AgentRestoreResult`），再留一个同字段的 `CodexTarget` 没有任何理由。
3. **同一个调用方**：`gateway/mod.rs` 里 `codex_preview` / `codex_apply` 与 `agent_preview` / `agent_apply` 的构造代码逐字相同，只是类型名不同。

**做法**：删掉 `CodexTarget` 定义，`codex_config.rs` 的 `render` / `preview` / `apply` 与测试的 `target()` 改用 `AgentTarget`，`gateway/mod.rs` 两处构造同步改名并删掉 `use codex_config::CodexTarget;`。**5 处引用全部迁移，0 处残留**。净删 5 行。

**为什么值得记**：`agent_config.rs` 的文件头自己写着「following the Codex writer」——**当一份代码明说自己是仿照另一份写的，就该检查有没有把「仿照」做成了「复制」**。这里 `CodexTarget` 与 `AgentTarget` 就是复制出来的一对，而后续的 `AgentPreview` / `AgentApplyResult` 等 4 个类型都已经收拢成了共享——**说明当时的收拢做到了一半**。这与 ADR-ARCH-534「加抽象的地方最容易漏」是同一类问题的另一面：抽象建好之后，先写的那个旧类型没跟着迁移。

**验证**：`cargo fmt` / `cargo clippy --all-targets -- -D warnings` 通过（含按 `#[path]` 编进 `codex_config.rs` 的 `tests/quota_parser.rs`）；`cargo test --lib` **1,767 passed / 0 failed**（与基线一致）。
---

## ADR-ARCH-538 复查 24 处「自述已收拢」的注释：只有 `create_private_temp_file` 没兑现

**背景**：ADR-ARCH-537 发现一个网关目标类型是「收拢做到一半」的产物。顺着这个教训系统化复查：扫出全仓 **24 处自述「此前各写一份 / 现在只有一份」的注释**，逐个核实它们声称的收拢是否真的兑现。

**结果：23 处已兑现，1 处没有。**

已核实的（各举一个证据）：`resolve_enabled_provider`（`server.rs:645` 的 `find_provider` 确实只剩一行转发）、`ERROR_CHARS`（`probe.rs:24` 从 `health` 导入）、`fetch_bounded_bytes`（`models_dev.rs:167` 与 `price_feed.rs:322` 都调它）、`WireRecord`（`peer_shared.rs:74` 与 `本机导入模块:91` 都用 `peer_wire::WireRecord`）、`cloud_snapshot`（三处都用）、`alert_throttle`（两处都调 `prepare_round`）、`non_negative_amount`（`balance` 的两个 vendor 文件都调它）。

**没兑现的是 `create_private_temp_file`**：它的注释写着「此前在三处各写一遍（这里、`query_snapshot`、网关配置事务）」——那三处确实都迁移了，但**同样的 8 行模板还有 4 处裸用**：

| 位置 | 用途 |
|---|---|
| `gateway/ledger/accounting.rs:66` | 网关会计账本初始化 |
| `local_backup/mod.rs:674` | `VACUUM INTO` 的目标文件 |
| `local_backup/bundle.rs:305` | 备份包的临时文件 |
| `quota/` 下的 CLI 设置写入:330 | 设置文件的原子替换临时文件 |

四处**逐字相同**：`OpenOptions::new()` + `write(true).create_new(true)` + `#[cfg(unix)] { mode(0o600) }`。

**为什么必须收**：这条不变量的注释自己写着「漏掉 `mode(0o600)` 不会有任何测试变红，且**只在 unix 上体现**」——正因如此，四处裸用是最危险的形态：它们看起来一样，但没有任何机制保证它们一起改。

**做法**：四处改为调 `create_private_temp_file`，净删 29 行。差异只在错误处理（`accounting` 要区分 `AlreadyExists` 重试、`bundle` 要在 64 个候选名里重试、CLI 设置写入那处映射成 `CliUnavailable`），所以保留各自的 `match` / 闭包，只把「怎么创建」换成权威函数。

**剩下两处 `mode(0o600)` 不收**：`cross_process_lock.rs:63` 与 `commands/cloud_session_store.rs:229` 是**锁文件**，用 `create(true)`（存在就打开）而不是 `create_new(true)`（存在就失败），且后面还要 `set_permissions` 修正既有文件的权限——语义不同。

**为什么值得记**：这是「收拢做到一半」的**可复现判据**——**当代码注释自述「此前在某几处各写一遍」时，那几处通常真的迁移了，但同类的其他调用点往往漏了**。因为写注释的人只清点了他当时想到的那几处。复查方法不是读注释，而是**用注释里描述的代码形状去全仓搜**（这里是 `mode(0o600)` + `create_new`）。

**验证**：`cargo fmt` / `cargo clippy --all-targets -- -D warnings` 通过；`cargo test --lib` **1,767 passed / 0 failed**（与基线一致）。
---

## ADR-ARCH-539 把「用注释描述的形状去搜」做成复查方法：24 处声明全部核实完

**背景**：ADR-ARCH-538 用「读注释自述 → 用它描述的代码形状全仓搜」抓到 4 处漏迁移。那批只核了 `create_private_temp_file` 一个；这批把剩下 23 处声明**逐个用同样的方法**核实完。

**方法**：对每条注释声称「此前各写一份 / 现在只有一份」的东西，取它**最具辨识度的代码形状**去全仓搜，确认没有第二份：

| 声明 | 用的形状 | 结果 |
|---|---|---|
| `redact::notification_label`（三个提醒模块共用） | `is_control()` + 可疑符号集合 | 三处都调它；`settings.rs:628` / `cost_profile/model.rs:403` / `project_index/label.rs:1169` 也有 `is_control()` 但**语义不同**（快捷键要 ASCII、名称拦零宽字符、标签是剥离而非拒绝） |
| `blocking_task::run_blocking` | `spawn_blocking` + `map_err(JoinError)` | `project_index.rs:781` 与 `local_backup/mod.rs:1141` 都调它 |
| `generation::Generation`（托盘与挂件五处） | `fetch_add` + `owns_*` 比较 | `lib.rs:78/84` 与 `widget_window.rs:61/62` 都用它 |
| `quota::rate_limit_backoff_seconds` / `retry_after_seconds` | `1_u64 << exponent` / `parse_from_rfc2829` | 单一实现，两条来源都调 |
| `RateLimitState` + 两个常量 | `consecutive_limits` 字段 | 单一 struct、单一 `load_rate_limit_state_unlocked` |
| `cloud_http::send_with_lease`（四个请求） | 前后各一次 `ensure_current` | `device_cloud_move.rs` 4 处 + `commands/mod.rs:8797` 都调它 |

**全部兑现，没有第二处漏迁移。**

**但形状搜索会带出「形似而语义不同」的邻居**，这次核了 4 组，都不收：

- **三处 `is_control()`**（上一批已记）：快捷键 / 名称 / 标签三种语义；
- **三处 `ensure_current` 密度不同**：`auth_http.rs` 有重试循环 + 取消轮询（每次尝试前 + 拿到响应后 + 轮询里都查）、`peer_shared_cloud.rs` 有三种错误分支（回执无效 / 缺 RPC 签名 / HTTP 失败）、`cloud_http::send_with_lease` 是最简形态。**`send_with_lease` 只能服务「非 2xx 直接折叠」这一种**，硬套到另两处会丢掉它们的错误分类；
- **三处 `mode(0o600)`**（上一批已记）：两处锁文件用 `create(true)`。

**为什么值得记**：这个复查方法**可复现且有明确产出**——上一批抓到 4 处漏迁移，这批确认剩下 23 处干净。它也暴露了形状搜索的固有风险：**搜出来的邻居大半是形似而语义不同的**，所以每一条都要逐个判，不能批量收。判据是「这个形状承载的是不是同一条业务规则」，而不是「长得像不像」。

**验证**：本批无代码改动；`check:docs` / `check:sensitive` / `check:architecture` 通过。
---

## ADR-ARCH-540 前端两处漏迁移：注释点名的文件自己还在手写

**背景**：ADR-ARCH-538/539 把「读注释自述 → 用它描述的代码形状全仓搜」用在 Rust 侧，24 处声明全部核实完。这轮把同一方法用到**前端**——扫出 20+ 处同类声明，逐个用形状搜索验证，找到 2 处漏迁移。

**第一处：`YearHeatmap.tsx:76` 手写日桶拼接。** `utils/localDate.ts` 的注释明确点名「这个 `YYYY-MM-DD` 拼接此前散落在 9 个文件里（日期选择器、**年热力图**、行为分析预设、异常分桶、开发 mock 等）」——年热力图就是它点名的那个，而 `YearHeatmap.tsx` **已经 import 了 `localDateKey`**（第 33 行用它算 `todayKey`），第 76 行却还在手写 `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`。改为 `localDateKey(new Date(year, month - 1, day))`——`year` / `month` / `day` 都是纯整数，构造后结果逐字相同。23 条 `YearHeatmap.test.tsx` 全绿。

**第二处：`quotaError.ts:3` 的 `rawQuotaErrorMessage` 与 `errorMessage` 逐字相同。** `utils/errorText.ts` 的注释写着「剩下的两处手写在 `utils/contracts/`——契约层不 import i18n、不依赖 UI，刻意保持独立」。但 `quotaError.ts` **第 1 行就 `import { t } from '../i18n'`**——「刻意独立」对它不成立，它只是漏了。两函数只差 `String(error)` vs `String(cause ?? '')`，而在 `formatQuotaLoadError` 里 `.toLowerCase().includes(关键词)` 对 `'undefined'` 与 `''` 的结果相同（都不含任何关键词，都走兜底）。删掉本地函数改调 `errorMessage`，3 条测试全绿；`errorText.ts` 只依赖 i18n，无循环依赖。

**顺带核实 3 处形似而语义不同的，不收**：

| 位置 | 为什么不收 |
|---|---|
| `shareSummary.ts:202` `civilDayInTimeZone` | 按**指定时区**取日历日（`localizedDateParts(value, timezone)`），不是主机本地日——`localDate.ts` 的文件头专门写了这两者不能混用 |
| `periodReport.ts:48` `formatDay` | `getUTCFullYear` 版本，导出件的日期口径是有意的 UTC |
| `shareCardRenderer.ts:923` | 文件名标签，**无分隔符**的 `YYYYMMDD_HHMM`，语义不同 |

**为什么值得记**：两处漏迁移的形态都是「**同一个文件里已经 import 了权威实现，却还在手写一份**」。`YearHeatmap.tsx` 用 `localDateKey` 算今天、用手写拼接算每一格；`quotaError.ts` 的注释把「刻意独立」的范围划在 `contracts/`，而它自己在范围之外却照着做了。**注释描述的边界要逐个文件核，不能只看它点名的那几个**——这与 ADR-ARCH-539 的结论一致，但这次的对象是「注释声明的例外清单」而不是「注释声明的收拢范围」。

**验证**：`npm run typecheck` 0 错误；`npx eslint` 两文件 0 警告；`npm run test:frontend` **335 项（334 通过 + 1 跳过）**，与基线一致；`npm run check` 整段通过。
---

## ADR-ARCH-541 前端与安卓 26 处声明核实完：全部兑现，但找到一条「分层强制的必要手写」

**背景**：ADR-ARCH-540 在前端抓到 2 处漏迁移，形态是「同一文件已 import 权威实现却仍手写一份」。这轮把剩下 **26 处**前端/安卓的同类声明逐个用形状搜索核实完。

**全部兑现，没有第二处漏迁移。** 逐条证据：

| 声明 | 形状搜索 | 结果 |
|---|---|---|
| `EntityKind`（七个文件各写一遍联合） | `'model' \| 'tool'` | 生产代码无手写，只剩测试夹具；已在 ADR-ARCH-522~528 的跨端联合类型判据守护范围内 |
| `finite` / `finiteNumber`（四个文件两份拷贝） | `typeof x === 'number' && Number.isFinite` | `periodReport.ts` / `shareSummary.ts` / `contracts/budget.ts` / `projectDimension.ts` 四个点名文件全部 import |
| `toggleSetMember`（两处八行） | `new Set(current)` + `has` 后 `delete`/`add` | 只剩权威实现一处；两个卡片都调它 |
| `AesGcmPreferenceCipher`（`DashboardCache` 与 `QuotaCache` 各写一遍） | `GCMParameterSpec` / `updateAAD` / `Base64(iv) + "." + Base64(ct)` | 两个 cache 都用它；`KeystoreAesGcm` 也已收拢三处密钥创建 |

**但核实过程中找到一条「看起来像漏迁移、其实是判据强制的」**：`types.ts:137` 的 `summaryCacheReuse` 手写 `typeof read !== 'number' || !Number.isFinite(read)`——与 `contracts/numeric.ts` 的 `finite()` **完全等价**，而 `types.ts` 没有 import 它。

**这不是漏迁移**：`FORBIDDEN_EDGES.contract` 含 `utils`，而 `layerOf()` 把 `src/types.ts` 判为 `contract` 层、把 `src/utils/contracts/numeric.ts` 判为 `utils` 层（按 `top === 'utils'`，不看 `contracts` 子目录）。**`types.ts` 禁止依赖 `numeric.ts`**，手写是判据强制的。

**为什么值得记**：这是「注释说收拢了、形状搜索找到手写、但其实不该收」的完整判例。它给形状搜索补了一条必要步骤：**候选要过一遍分层判据**——`numeric.ts` 放在 `utils/contracts/` 下而不是 `src/types/` 下，正是为了让 `utils` 能用而 `contract` 不能用（它的文件头写着「`budget.ts` 属 contracts，**禁止依赖 utils**，而 `utils → contracts` 是允许的」）。**分层约束是「必要手写」的合法理由**，与 ADR-ARCH-539 记的「形似而语义不同」并列。

**顺带核实 1 处形似而语义不同的，不收**：`SessionStore.kt:46/107` 也用 AES-GCM，但**落盘格式不同**——它存**两个独立 preference key**（`KEY_IV` / `KEY_PAYLOAD`）而不是 `.` 拼接、**不绑 AAD**、且有 `testCipher` 测试注入分支。信封格式是落盘契约，合并会让一种格式读不出另一种。

**验证**：本批无代码改动；`check:docs` / `check:sensitive` / `check:architecture` 通过。
---

## ADR-ARCH-542 修正 `numeric.ts` 的误导性注释：目录名 `contracts` 不代表分层

**背景**：ADR-ARCH-541 记下「`types.ts:137` 手写 `finite` 的等价逻辑是判据强制的」，依据是 `layerOf()` 把 `src/utils/contracts/numeric.ts` 判成 `utils` 层。顺着核实这个依据本身是否可靠——**`numeric.ts` 的文件头自己写着「放在 contracts 层而不是 utils」**，与判据的实际判定矛盾。

**核实**：`layerOf()` 按 `src/` 下的**第一段**判层（`if (top === 'utils') return 'utils'`），不看 `contracts` 子目录。所以 `src/utils/contracts/*` **一律是 utils 层**。

**而目录里的其他文件印证了这一点**：`quota.ts` 依赖 `../typeGuards` 与 `../rfc3339`、`statsQuery.ts` 依赖 `../localDate`、`costProfile.ts` 依赖 `../typeGuards`——**如果它们真是 contract 层，这些 `utils → utils` 的依赖就违反 `FORBIDDEN_EDGES.contract` 了**。它们能通过门禁，正因为它们是 utils 层。

**所以注释是错的，判据是对的**：不是判据误判，而是注释把「目录名」当成了「分层」。而这个误解有实际后果——ADR-ARCH-541 差点据此把 `types.ts:137` 判成「该收拢的漏迁移」，若真去收会直接撞上 `FORBIDDEN_EDGES.contract`。

**做法**：改写注释，说明「为什么在 `utils/contracts/` 而不是 `src/types.ts`」——`types.ts` 属 contract 层、禁止依赖 utils，放进来它就用不了；并写明 `layerOf()` 的判层规则与同目录的印证证据。

**顺带核实两处同类声明，都准确**：`errorText.ts:7` 的「契约层不 import i18n」（上一批已核实 `quotaError.ts` 不属此列——它自己就 import 了 i18n，所以已被收拢）；`statsQuery.ts:167` 的「判等归契约层，三处只 import」——`sameCustomRange` 的三个点名调用点（`useStats.ts:413` / `DashboardTab.tsx:435` / `BehaviorAnalysisView.tsx:274`）全部 import，形状搜索无手写。

**为什么值得记**：这是「**目录名会骗人，判据不会**」的一个实例，也是 ADR-ARCH-541 那条方法论的反向校验——**当注释与判据矛盾时，先核实判据的判定规则，再决定信哪个**。本次的证据链是完整的：注释声称 contracts 层 → 判据说 utils 层 → 同目录文件大量依赖 `../`（若是 contracts 层就该违规）→ 门禁绿 → **注释错**。

**验证**：`npm run typecheck` 0 错误；`npm run test:frontend` **335 项（334 通过 + 1 跳过）**，与基线一致；`npm run check` 整段通过。
---

## ADR-ARCH-543 105 组同名常量核实完：全部不收拢，一处注释措辞误导已修正

**背景**：上一批发现「目录名不代表分层」，这轮换一个还没用过的口径——**跨文件同名常量**（排除测试、oracle 与 mock）。实测 **105 组**。

**绝大多数是「同名不同值」，不收拢**：`STATE_FILE`（8 处，各自的持久化文件名）、`MAX_RESPONSE_BYTES`（7 处，12MB / 8KB / 16KB / 2MB / 256KB 各自的上限）、`SETTINGS_FILE`（6 处）、`MAX_SETTINGS_BYTES`（5 处）、`TICK` / `MAX_BACKOFF`（3 处，预算 5min→30min vs 另两个 5s→300s）。**名字相同是因为它们描述的是同一类角色，不是同一个值**——这与 ADR-ARCH-501 的 `CONFIG_SCHEMA_VERSION`、ADR-ARCH-521 的 `StoreFile` 同类。

**两组「同名同值」也核实过，都不收**：

| 组 | 为什么不收 |
|---|---|
| `CONTEXT_WINDOW`（4 处 `128_000`） | 四个 agent 适配器各声明**自己支持的模型能力**，且类型与字段名都不同（`kimi.rs` 是 `i64` + `max_context_size`，其余是 `u64` + `contextWindow` / `context_window`）。收成一个共享常量会让「某个 agent 改了自己的上下文窗口」变成要动公共文件 |
| `MAX_IDENTIFIER_BYTES`（3 处 `256`） | `cost_profile/model.rs` 与 `content_stream.rs` **语义完全不同**（前者是成本档案的工具/设备 ID 校验，后者是 SSE 流的标识符截断上限）；而 `stats_query.rs` 的 `MAX_FILTER_BYTES` 是第三份 |

**发现一处误导性注释并修正**：`cost_profile/model.rs:51` 原写「工具与设备 ID 的上限，**与 Stats v2 筛选项同为** 256 个 UTF-8 字节」——这个措辞暗示两者应当一起改，但核实后它们分属**两份独立契约**：`docs/contracts/cost-profile-local-v1.md:98`（工具/设备 ID）与 `docs/contracts/dashboard-stats-v2.md:283/286/324`（查询数组元素、`search`、`entity.id` 的预算），前端 `src/utils/contracts/statsQuery.ts:155` 的 `QUERY_VALUE_UTF8_LIMIT` 是第三份。**改一处不该牵动另一处**，注释改成写明各自的契约出处与「不是同一个常量」。

**顺带核实 `layerOf()` 的判层完整性**：`src/` 下 8 个顶层目录里只有 `src/assets/brand/tokenLedgerGeometry.ts` 未判层（返回 `null`）。它是 `scripts/generate-app-icons.mjs` **生成的常量文件**（无 import、只被读），不参与依赖约束是合理的——它不可能引入反向依赖。

**为什么值得记**：「同名同值」是重复扫描里最容易误判的一类。本次两组都通过了 Deletion Test 的反向检验：**如果它们真是同一个概念，就不会各自带不同的类型、字段名或契约出处**。而 `cost_profile` 那处注释是「**注释把「数值相同」说成「同一个东西」**」的实例——这类注释比没有注释更糟，因为它会让下一个人以为改一处就够了。

**验证**：`cargo clippy --all-targets -- -D warnings` 通过；本批只改注释，`npm run check` 整段通过。
---

## ADR-ARCH-544 40 处「声称一致」的注释核实完：只有 `usageAnomaly.ts` 一处误导

**背景**：ADR-ARCH-543 发现 `cost_profile/model.rs` 的注释把「数值相同」说成「同一个东西」。顺着这个形态系统化：扫出全仓 **40 处**声称「与 X 一致 / 对齐 / 相同 / 同步」的注释，逐个核实它们声称的一致是否真有机制保证。

**39 处准确。** 逐类证据：

| 声明 | 保证机制 |
|---|---|
| `LedgerQuotaLogic.kt:35`「阈值与桌面 `quotaLevel`、小组件 `widgetAvailabilityBand` 三端一致」 | **有契约测试**：`QuotaWindowConsistencyTest` 逐条核三把尺的边界（49.5 / 50.4 / 79.5 / 80.4 / 99.6 及两侧两端），`quotaOverview.test.ts` 核桌面侧 |
| `wallpaper/stats.rs:141`「内联与 `db::get_connection` 相同的连接参数」 | **约束真实**：`examples/render_wallpaper.rs` 以 `#[path = "../src/wallpaper/mod.rs"]` 独立编译，不能引用 `crate::db`。内联的 open + `busy_timeout(5s)` + `synchronous NORMAL` 与 `db::get_connection` 逐字相同 |
| `focusTrap.ts:22`「此前多个对话框各自抄了一遍选择器」 | 形状搜索 `button, [href]` 等字面量**零命中**，选择器只有 `FOCUSABLE_SELECTOR` 一份 |
| `cloud_snapshot.rs` / `blocking_task.rs` / `alert_throttle.rs` / `generation.rs` 等 | ADR-ARCH-538/539 已逐个核实兑现 |

**一处误导已修正**：`src/utils/usageAnomaly.ts:63` 原写「每条规则的判定口径，**与 Rust 常量一致；改阈值时两边一起改**」。核实后：前端 `usageAnomaly.ts` 只导出类型、解析器与**文案键**（`ANOMALY_KINDS` / `KIND_LABELS` / `RULE_TEXT` / `CHECK_STATE_TEXT` / `parseAnomalyReport` / `describeFinding` 等），**不定义任何阈值**——`HOUR_RATIO` / `DAY_RATIO` / `ENTITY_RATIO` / `SESSION_RATIO` 与各 `*_FLOOR` 全在 `src-tauri/src/usage_anomaly.rs`。所以「改阈值时两边一起改」是错的：**前端没有阈值可改**。注释改为写明「判定阈值只在 Rust 侧，前端不复制一份——这里只负责把已经判定好的 `kind` 映射成文案」。

**为什么值得记**：这类注释的危害是**指向一个不存在的同步义务**。`usageAnomaly.ts` 那句会让人以为改 Rust 阈值时还要找前端改什么，而前端根本没有对应物——下一个人可能因此在前端**新增一份阈值副本**来「满足」注释说的同步，把单源变成双源。这与 ADR-ARCH-543 的 `cost_profile` 是同一类（注释声称的对齐关系与实际不符），但方向相反：那处是**两个真实常量被说成同一个**，这处是**一个常量被说成两个**。

**验证**：`npm run typecheck` 0 错误；`npx eslint` 0 警告；本批只改注释，`npm run check` 整段通过。
---

## ADR-ARCH-545 `EntitySelection` 的手写子集改为 `Pick`：同名类型两份声明

**背景**：ADR-ARCH-544 核实了 40 处「声称一致」的注释。这轮顺着 `types.ts:1522` 的 `EntityRef` 声明（它写着「此前在 `EntityDashboard` 与 `EntityDashboardUnavailable` 里逐字出现两次」）往下查——那两个已收拢，但同一文件里还留着一条**同型但没被点名**的缺口。

**实测**：`EntitySelection` 有两份定义：

| 位置 | 字段 |
|---|---|
| `src/hooks/useEntityDashboard.ts:33`（`export`） | `kind` / `name` / `tool?` / `machine?` / `filters` |
| `src/components/EntityDashboardModal.tsx:18`（局部 `interface`） | `kind` / `name` / `tool?` |

后者是前者的**子集**。而 `App.tsx:1097` 传进 Modal 的 `selection` 就是 `entityDashboard.entitySelection`——**完整的那个**。所以 Modal 里的局部 interface 是手写的窄化视图，与 `types.ts:1522` 记的 `EntityRef` 完全同型。

**为什么该收**：字段一旦在 hook 侧改名或改语义，Modal 这份**不会报错**——TypeScript 的结构化类型允许窄类型接收宽值，局部 interface 只在 Modal 内部被读，改名后 `selection.tool` 会静默停在旧形状上。而 `machine` 与 `filters` 本来就没被 Modal 读，所以真正的风险不是「多字段」而是「**两份声明**」。

**做法**：`type EntitySelection = Pick<HookEntitySelection, 'kind' | 'name' | 'tool'>`，并 import 权威类型。`Pick` 表达的是「本组件只读这三个字段」——**类型来源只有一份**，同时保留「Modal 不关心 `machine` / `filters`」这个信息（如果直接用完整类型，就丢掉了这个意图）。

**依赖方向合法**：`FORBIDDEN_EDGES.ui` 只禁 `shell` 与 `dev-mock`，`ui → hooks` 有 6 处先例（`BehaviorAnalysisView` / `UsageAnomalyPanel` / `Sidebar` 等）。架构门禁通过。

**为什么值得记**：这是「**同名类型的窄化副本**」这一类——它比字段完全相同的重复更隐蔽，因为结构化类型不会报错。判断标准是：**如果两份声明描述的是同一个值，就该有一份来源**；窄化用 `Pick` / `Omit` 表达，而不是手写一份。`types.ts:1522` 的 `EntityRef` 注释记着同型的收拢，说明这个模式在本仓已被识别过，而 `EntitySelection` 是漏掉的那一个。

**验证**：`npm run typecheck` 0 错误；`npx eslint` 0 警告；`EntityDashboardModal.test.tsx` 32 条通过；`npm run test:frontend` **335 项（334 通过 + 1 跳过）**与基线一致；`check:architecture` 50 条判据零违规；`npm run check` 整段通过。
---

## ADR-ARCH-546 `onNotify` 的回调签名收成 `GatewayNotify`：6 处手写同一行

**背景**：ADR-ARCH-545 抓到「同名类型的窄化副本」，顺着这个口径扫全仓同名 `interface` / `type`。除各组件自己的 `Props` / `Draft` / `Busy`（语义不同，不收）外，找到一组**字段逐字相同**的：

| 位置 | 字段 |
|---|---|
| `AgentsPage.tsx:19` | `onNotify` / `onConfirm` / `supported?` / `manual?` / `pending?` / `onOpenProviders?` |
| `ProvidersPage.tsx:19` | `onNotify` / `onConfirm` / `onChanged?` |
| `RoutingPage.tsx:37` | `onNotify` / `onConfirm` |

三个 `PageProps` 都由 `ModelWorkspace.tsx:67-71` 传入**同一对** `onNotify` / `onConfirm`。而 `onNotify` 的签名 `(type: ToastType, text: string) => void` 在 **6 个文件**手写：`AgentsPage` / `ProvidersPage` / `RoutingPage` / `RequestLogPage` / `ContentSamplingPanel` / `ModelWorkspace`。

**为什么该收**：`onConfirm` 已经有权威类型 `RequestConfirmation`（`utils/confirmation.ts`，**8 处**都在用），`onNotify` 缺的正是同一个东西。而手写签名的失败模式是**静默的**：某处把 `text` 写成可选、或把 `ToastType` 换成 `string`，调用方仍能编译，只在运行时少传一个参数——与 ADR-ARCH-545 的 `EntitySelection` 同型（结构化类型不会报错）。

**做法**：在 `src/features/gateway/types.ts`（该目录的类型权威位置，文件头写着「Mirrors `src-tauri/src/gateway`」）加 `export type GatewayNotify = (type: ToastType, text: string) => void;`，6 处改为引用它，并清掉因此不再需要的 `ToastType` import（5 个文件整行删除、`ModelWorkspace` 从合并 import 里去掉）。

**顺带核实 4 组同名类型，都不收**：三个 `Draft`（`costProfile` / `AlertWebhookCard` / `BudgetSection` 各是自己的表单草稿）、四个 `Busy`（各卡片的操作名联合：`'check' | 'repair' | 'quit'` vs `'list' | 'pull' | 'clear'` vs 7 个 vs 3 个）、两个 `Summary`（`types.ts` 的看板总览 vs `behaviorProjects.ts` 的行为分析摘要，字段完全不同）、四个 `Props`（各组件自己的）。

**为什么值得记**：这是「**回调签名**也是类型」的一个实例。此前扫的重复都在数据结构上，而 `(type: ToastType, text: string) => void` 这种**函数类型**同样是「同一语义多份声明」——而且比结构体更容易漏，因为它通常藏在 props 声明里、不占独立行。判断标准与 ADR-ARCH-545 相同：**同一目录里已有权威类型却还手写同签名，就是缺口**（`onConfirm` 有 `RequestConfirmation` 而 `onNotify` 没有，这个不对称就是信号）。

**验证**：`npm run typecheck` 0 错误；`npx eslint src/features/gateway/` 0 警告；`npm run test:frontend` **335 项（334 通过 + 1 跳过）**与基线一致；`check:architecture` 50 条判据零违规；`npm run check` 整段通过。
---

## ADR-ARCH-547 回调签名扫全仓：再收两处，`ShowMessage` 上移到 `types.ts`

**背景**：ADR-ARCH-546 收了 `features/gateway/` 的 `onNotify`。这轮把「手写回调签名」这个口径扫全仓（参数名归一化后跨文件比对），实测 **11 组**，收 2 组。

**第一处：`(type: ToastType, text: string) => void` 在 `hooks/` 还有 4 处**。ADR-ARCH-546 把权威类型放在 `features/gateway/types.ts`，但 `useStats` / `useCloud` / `useSettings` / `useQuota` 的 `showMessage` 是**同一个签名**——而 `hooks` 禁止依赖 `ui`（`FORBIDDEN_EDGES.hooks` 含 `ui`，`features` 归 `ui` 层），**它们用不了 `GatewayNotify`**。所以权威位置选错了：上移到 `src/types.ts`（contract 层，hooks 与 ui 都能依赖），命名 `ShowMessage` 并与同源的 `ToastMessage` 放在一起；`GatewayNotify` 保留为别名（`export type GatewayNotify = ShowMessage`），该目录的 6 处引用不必改。

**这是上一批的一个真实疏漏**：把类型放在 `features/` 下时没有检查「还有谁需要它」。分层判据会在编译通过后拦住 `hooks → features` 的 import，但**不会提醒「这个类型本该放在更低的层」**——只有把所有需要它的地方列出来才会发现。

**第二处：`<K extends keyof AppSettings>(key: K, value: AppSettings[K]) => void` 在 6 处手写**（`QuotaSection` / `WallpaperSection` 的 `onSettingChange` 与 `onSettingChangeDebounced` / `RoutingPublishCard` / `DataHelpSection` / `UsageDimensionsCard`），实现侧是 `useSettings.ts:267/285` 的 `updateSetting` / `updateSettingDebounced`。收成 `types.ts` 的 `SettingChange`。

**泛型签名比普通签名更值得收**：把 `value` 写成 `AppSettings[keyof AppSettings]` 会让调用方能把任意值塞给任意键——而那正是设置页要防的事，类型系统本该拦住它。

**剩下 9 组不收**：`(type: 'success' | 'error', text: string) => void`（3 处，**取值域更窄**、与 `ToastType` 的 4 个值不同）、`(kind: EntityKind, name: string, tool?: string) => void`（3 处，其中 2 处在同一文件 `LogsTable.tsx` 内）、`DashboardCardId` 相关的 3 组（`DashboardDisplayPreferencesDialog` 与 `DashboardLayoutGrid` 之间是**父传子**的 props，不是重复声明）、`(modelKey: string, candidate: ModelsDevCandidate) => Promise<boolean>` 与 `(providerId: string, scope: string) => Promise<boolean>`（各 2 处，语义不同）。

**顺带**：状态页行数判据两次抓到 `types.ts` 从 1,539 → 1,550 → 1,561，已同步——它证明这条判据对「加类型」的改动是敏感的。

**验证**：`npm run typecheck` 0 错误；`npx eslint` 0 警告；`npm run test:frontend` **335 项（334 通过 + 1 跳过）**与基线一致；`check:architecture` 50 条判据零违规；`npm run check` 整段通过。
---

## ADR-ARCH-547 补记：Rust 侧 `dyn FnMut` 签名**不收**——类型别名会引入 `'static` 约束

**背景**：ADR-ARCH-547 把「手写回调签名」的口径扫了前端（收 `ShowMessage` / `SettingChange`）。顺手扫 Rust 侧，实测跨文件重复 3 组，其中 `cloud_session_store.rs` 那组最像该收：`load_secure_session` / `save_secure_session` / `clear_secure_session` 三个签名在 **11 + 2 处**手写，且它们是**同一组钥匙串能力的三种操作**（模块文件头写着「会话只进系统钥匙串」）。

**尝试**：在 `cloud_session_store.rs` 加三个类型别名（`LoadSecureSession` / `SaveSecureSession` / `ClearSecureSession`），13 处改为引用。

**结果：编译失败，已回退。** 14 个错误集中在 `commands/tests/cloud_config_security_tests.rs`——测试传的是**借用闭包**：

```rust
let reads = AtomicUsize::new(0);
load_cloud_config_file_with_keyring_ops(
    &app, &coordinator,
    &mut || { reads.fetch_add(1, Ordering::SeqCst); Ok(Some(expected_session.clone())) },
    //  ^^^^ 借用了 reads 与 expected_session
```

**根因**：`&mut dyn FnMut() -> Result<Option<CloudSession>, String>` 写在**参数位置**时，生命周期由调用方推断，闭包可以借用局部变量；而 `type LoadSecureSession = dyn FnMut() -> ...` 作为**类型别名**时，`dyn` 的生命周期默认是 `'static`，于是要求闭包不借用任何东西——`E0373`（闭包可能超出借用期）与 `E0503`（借用被移动）同时出现。

> **已被 ADR-ARCH-548 推翻**：本条说「要收就得写成带 `'a` 的别名、抽象成本高于收益」，那是**推测**。实测带 `'_` 的别名可行、调用点零改动、13 处手写 0 残留。**结论应为「收」，见 ADR-ARCH-548。**

**所以不收**。这与前端的 `ShowMessage` / `SettingChange` **不是同一类**：TS 的函数类型别名不引入生命周期约束，Rust 的 `dyn` 别名会。要收就得写成带生命周期参数的别名（`type LoadSecureSession<'a> = dyn FnMut() -> ... + 'a`），那样每个签名反而要多带一个泛型参数、调用点也要改——**抽象成本高于它省下的 13 行**。

**为什么值得记**：这是「**同一语义多份声明**」在 Rust 里的一个真实边界，也是 Deletion Test 的一个直接反例：**删掉这 13 处手写不会让复杂性消失，只会把生命周期约束从「调用方推断」变成「别名默认 `'static`」**。判断标准不是「有几份」，而是「收拢之后调用方的负担是变轻还是变重」。

**另外两组跨文件的**：

> **已被 ADR-ARCH-549 推翻**：`DateTime<Utc> -> String` 那组（3 处）**该收**——三处调用点传的都是同一个 `stats_model::local_storage_time`，上条说「各是自己的时间格式化参数」是错的（没看实参）。已收成 `StorageTime<'a>`。

`Result<(), String>` 那组**也已收**——ADR-ARCH-548 的 `ClearSecureSession` 覆盖了 `cloud_session_store` 的 4 处与 `commands/mod.rs:7844` 的 `persist_cloud_config_change`（本条写于 548 之前，已过期）。

**验证**：改动已回退（`git status` 干净）；`cargo clippy --all-targets -- -D warnings` 通过；本批无代码改动，`check:docs` / `check:sensitive` / `check:architecture` 通过。**（后续：ADR-ARCH-548 用带 `'_` 的别名重新收拢成功，本条的回退结论作废。）**
---

## ADR-ARCH-548 修正 ADR-ARCH-547 补记：`dyn FnMut` 签名**可以收**，带 `'_` 的别名即可

**背景**：ADR-ARCH-547 补记记下「Rust 侧 `dyn FnMut` 签名不收」，理由是「要收就得写成 `dyn FnMut() -> ... + 'a`，那样每个签名要多带一个泛型参数、调用点也要改——抽象成本高于它省下的 13 行」。**这个判断是推测，没有实测。**

**实测：可行，且成本极低。**

```rust
pub(crate) type LoadSecureSession<'a> = dyn FnMut() -> Result<Option<CloudSession>, String> + 'a;
pub(crate) type SaveSecureSession<'a> = dyn FnMut(&CloudSession) -> Result<(), String> + 'a;
pub(crate) type ClearSecureSession<'a> = dyn FnMut() -> Result<(), String> + 'a;
```

13 处签名改为 `&mut LoadSecureSession<'_>` 等。**调用点零改动**——`'_` 由编译器推断，测试里的借用闭包照常工作。`cargo clippy --all-targets -- -D warnings` 通过、`cargo test --lib` **1,767 passed / 0 failed**、13 处手写 0 残留。

**上一批错在哪**：它把「别名默认 `'static`」这个**真实约束**与「要写成带 `'a` 的别名」这个**推测成本**混在一起，得出了「不收」的结论。实际上 `'_` 就是为这种情况准备的——它让别名与参数位置的手写签名行为一致，而代价只是签名里多三个字符。

**为什么值得记**：这是「**回退之后要复查结论**」的一个实例。上一批的实验确实失败了（编译错误），但失败的**根因是别名写法不对，不是这个抽象不该建**。正确的做法是：先试不带生命周期的别名 → 失败 → 试带 `'_` 的别名 → 成功；而不是失败一次就记成「不收」。**Deletion Test 的答案要是实测出来的，不能是推测出来的。**

**验证**：`cargo fmt` / `cargo clippy --all-targets -- -D warnings` 通过；`cargo test --lib` **1,767 passed / 0 failed**（与基线一致）；`npm run check` 整段通过。
---

## ADR-ARCH-549 `storage_time` 的三处签名收成 `StorageTime`：调用点传的是同一个函数

**背景**：ADR-ARCH-548 用实测推翻了「`dyn FnMut` 签名不收」。同一份扫描里还有两组被记为「不收」，按同样的原则**用实测复核**——其中一组该收。

**实测**：`gateway_overlay::map_record`、`peer_shared::call_to_row`、本机导入模块的 `call_to_row` 三个函数都接 `storage_time: &dyn Fn(DateTime<Utc>) -> String`，而**三处调用点传的都是同一个 `stats_model::local_storage_time`**（`gateway_overlay.rs:450` / `peer_shared.rs:221` / 本机导入模块:292）。

**权威实现早已存在**：`stats_model.rs:635` 的 `local_storage_time` 是唯一实现（`storage_timestamp(ts.with_timezone(&Local).naive_local())`）。三处签名只是把它的类型手写一遍——上一批记的「三处各是自己的时间格式化参数」是错的：参数名、类型、传的实参全都相同。

**做法**：`stats_model.rs` 加 `pub(crate) type StorageTime<'a> = dyn Fn(DateTime<Utc>) -> String + 'a;`，三处改为 `storage_time: &super::stats_model::StorageTime<'_>`。**调用点零改动**、clippy 通过、1,767 条测试与基线一致。

**为什么值得记**：这是 ADR-ARCH-548 那条教训的**第二次应用**——「不收」的结论要实测复核。上一批对这两组的判断依据是「各是自己的时间格式化参数」，但只要**看调用点传的是什么**就能发现它们传的是同一个函数。**判断重复不看声明、看实参**：`storage_time` 这个名字在三个模块里都出现，而实参都是 `local_storage_time`，那么声明就一定是同一份。

**验证**：`cargo fmt` / `cargo clippy --all-targets -- -D warnings` 通过；`cargo test --lib` **1,767 passed / 0 failed**（与基线一致）；`npm run check` 整段通过。
---

## ADR-ARCH-550 跨文件闭包签名清零；同名方法与普通参数不适用「看实参」判据

**背景**：ADR-ARCH-549 的判据是「判断重复不看声明、看实参」。这轮把它系统化复核：

**① 跨文件闭包签名已清零。** 重新扫全仓（排除测试与 oracle），**0 组**。前三批收掉的 `LoadSecureSession` / `SaveSecureSession` / `ClearSecureSession`（13 处）与 `StorageTime`（3 处）覆盖了全部跨文件重复。

**② 同名同类型的普通参数不适用这条判据。** `app: &AppContext` 出现 **141 处 / 25 个文件**、`app_data_dir: &Path` 57 处 / 18 文件、`now: DateTime<Utc>` 51 处 / 19 文件、`logs: &mut Vec<LogRecord>` 43 处 / 18 文件——**Rust 的参数必须在每个函数上写出**，它们不是「声明」而是「用法」。这条判据只适用于**闭包类型**（可以用别名把类型收成一份），因为函数参数的类型无法用别名省掉。

**③ `impl` 块内同名方法跨文件 25 组，全部不收**：

| 组 | 处数 | 为什么不收 |
|---|---|---|
| `new` / `default` / `from` / `drop` / `fmt` / `as_str` | 52 / 12 / 6 / 13 / 15 / 13 | 语言与生态惯用法，各类型自己的实现 |
| `reason_code` | 5 | 五个**不同错误枚举**的取值映射（`QuotaRpcError` 15 个值 / `FallbackCliFailure` 3 个 / `ClaudeNativeFailure` / `ScanFailure` 9 个 / `AntigravityFailure` 8 个），取值与前缀都不同——ADR-ARCH-521 已核实 10 个错误枚举无取值重复 |
| `start` | 3 | `ChatStream` trait 的三个实现（ADR-ARCH-533/534 已收拢输入解析，输出格式各自保留） |
| `sanitized` / `parse` / `label` / `load` / `tokens` / `key` / `add` | 2–4 | 各类型自己的方法 |

**顺带修正 ADR-ARCH-547 补记的一处过期判断**：它写着「`Result<(), String>` 那组仍不收」，但 ADR-ARCH-548 的 `ClearSecureSession` 已经覆盖了 `cloud_session_store` 的 4 处与 `commands/mod.rs:7844`——本条写于 548 之前。已加标注。

**为什么值得记**：这批把「看实参」判据的**适用边界**划清楚了——它适用于**闭包/函数类型**（可以用别名收成一份），不适用于**普通函数参数**（Rust 要求逐个写出）与 **trait 方法实现**（各类型自己的语义）。三条边界都是「看起来同名但无法收拢」，而判断依据各不相同：参数是语法要求、trait 实现是接口契约、闭包类型才是可收拢的声明。

**验证**：本批只改注释（修正过期判断）；`check:docs` / `check:sensitive` / `check:architecture` 通过。
---

## ADR-ARCH-551 统计口径字段在 9 个 struct 各写一份；`check:tokens` 只守前端，Rust 侧三处实现口径一致

**背景**：ADR-ARCH-550 划清了「看实参」判据的边界。这轮换口径扫**同名字段 + 同类型跨 struct 出现**（≥3 个 struct 且跨文件），实测 92 组。逐个核实后全部不收拢，但其中一组引出一个值得记的事实。

**92 组都不收**：`provider_id`（14 struct / 7 文件）、`revision`（12 / 5）、`epoch`（11 / 4）是**不同对象的标识**；`session_id` / `timestamp` / `ok` / `group` / `member` / `display_name` 各有自己的语义。判断标准与 ADR-ARCH-550 一致：**struct 的字段集是它的契约，同名字段不代表同一个值**。

**但 `input_tokens` / `output_tokens` / `cached_tokens` / `cache_write_tokens` 这组值得单独说**：它们出现在 **9 个 struct**（`LogRecord` / `HourRow` / `Aggregate` / `GatewayRow` / `ScanCandidate` / `StatRow` / `BehaviorAccumulator` / `RawLog` / `session_analysis::Usage`），而**没有共享的 token 聚合类型**。不收拢的理由是每个 struct 都有自己特有的其他字段（`LogRecord` 有 `unique_key` / `cumulative`、`HourRow` 有 `sync_revision` / `cache_write_known`、`GatewayRow` 有 `latency_ms` / `context`）——抽成共享类型会退化成满是 `Option` 的宽结构，与 ADR-ARCH-529 的结论一致。

**顺带核实项目铁律「有效 Token = 输入 + 输出」在 Rust 侧的实现**：

| 位置 | 形式 |
|---|---|
| `commands/mod.rs:4159` | `fn effective_tokens(input: i64, output: i64) -> i64`（内部聚合，11 处调用） |
| `period_report.rs:200` | `fn effective_tokens(stats: &Value) -> Option<f64>`（从 Stats v2 JSON 读 `inputTokens` / `outputTokens`） |
| `wallpaper/stats.rs:170` | SQL 表达式 `input_tokens + output_tokens` |

**三处口径一致**（都是 input + output，缓存不并入），但**类型与数据来源不同**——它们是同一规则在三种表示下的必然结果，不是重复实现。

**而 `check:tokens` 只守前端**：`scripts/check-effective-tokens.mjs` 的 `ALLOWED_FILE = 'src/types.ts'`，`collectFiles` 只扫 `src/`。它守的是「前端内联的 `input + output` 加法只能出现在 `types.ts`」，**Rust 侧不在它的范围内**。这不是缺口——前端能内联加法（类型系统拦不住），Rust 侧这三处各自被类型与 SQL 边界约束；而要跨语言核「三者口径一致」需要另一条判据，成本与收益不匹配（当前三处都有测试或调用点守护）。

**为什么值得记**：这批把「字段级重复」的边界也划清了——**同名字段跨 struct 出现是常态，判断依据是「这个 struct 的字段集是不是它的契约」**；而「同一业务规则在三种表示下各写一遍」与「重复实现」的区别在于**数据来源是否相同**：`i64` 参数、JSON 读取、SQL 表达式三者的输入根本不是同一个东西。

**验证**：本批无代码改动；`check:docs` / `check:sensitive` / `check:architecture` / `check:tokens` 通过。
---

## ADR-ARCH-552 实测复核 ADR-ARCH-551 的「`check:tokens` 不扫 Rust 不是缺口」：三处都有有效守护

**背景**：ADR-ARCH-551 记下「`check-effective-tokens.mjs` 只扫前端 `src/`，Rust 侧三处实现口径一致」，并判断「这不是缺口」。**这个判断同样是推测**——按 ADR-ARCH-548/549 的教训，「不是缺口」要实测。

**实测：三处都有有效守护。**

| 位置 | 守护 |
|---|---|
| `commands/mod.rs:4159`（`i64` 参数） | 4 个测试直接断言：`cache_savings_tests.rs:594` `effective_tokens_cost_and_cache_split_are_unchanged_by_the_new_object`、`gateway_overlay_tests.rs:75`、`cloud_stats_v2_tests.rs:591`、`behavior_project_tests.rs:621` |
| `period_report.rs:200`（`f64`） | `period_report.rs:586` `assert_eq!(effective_tokens(&stats), Some(7.0))` |
| `wallpaper/stats.rs:170`（SQL） | `wallpaper/tests/fetch_stats.rs:17` `fetch_stats_uses_effective_tokens_without_cached_volume` |

**壁纸那个测试是有效的守护**：两行数据（`100+50` 配 `900` 缓存、`20+30` 配 `400` 缓存）断言 `today_total == 200`（=150+50，**不含缓存**），并核了 `hourly_trend` / `tool_distribution` / `heatmap` 四个出口。若有人把 `token_total_expr` 改成含缓存，测试立刻红。

**另外 `wallpaper/stats.rs` 内部已经收拢过**：6 处 SQL 都插值同一个 `token_total_expr` 变量（`today_query` / `yesterday_query` / `hourly_query` / `yesterday_hourly_query` / `tool_query` / `model_query` / `heatmap_query`），改一处就全改——这正是 ADR-ARCH-538 那条「带 `'_` 的别名」在 SQL 场景下的对应做法（用变量而非别名）。

**顺带试了一个新口径（SQL 表名跨文件重复）并否决**：49 组，其中 `token_logs` 107 处 / 29 文件、`pending_cloud_purges` 27 处 / 6 文件。**表名跨文件出现是常态**——每条查询都要写表名，这与「字段名跨 struct 出现」同类（ADR-ARCH-551）。这个口径抓不到重复，已放弃。

**为什么值得记**：ADR-ARCH-548/549 之后，「实测优先于推测」已经第三次应用——这次的对象是「判据的覆盖边界是否真的够」。结论是**够**，而支撑它的证据不是「看起来没问题」而是**三个具体测试 + 一个内部变量收拢**。同时这次也记下一个**被否决的口径**（SQL 表名），它与 ADR-ARCH-551 的字段名同类，避免下轮重试。

**验证**：本批无代码改动；`check:docs` / `check:sensitive` / `check:architecture` / `check:tokens` 通过。
---

## ADR-ARCH-553 SQL 片段与 SQL 字符串两个口径都无收获；任务池 (Z) 的守护测试确认在跑

**背景**：ADR-ARCH-552 发现 `wallpaper/stats.rs` 用单一变量 `token_total_expr` 收拢了 6 处 SQL。顺着试两个 SQL 相关的口径。

**口径一：同一文件内重复的 SQL 表达式片段。** 命中 9 个文件，逐个核实后**全部不收**：

| 文件 | 命中 | 为什么不收 |
|---|---|---|
| `usage_anomaly.rs` / `budget.rs` / `period_report.rs` / `mcp/mod.rs` / `commands/mod.rs` | `input + output` ×2 | **注释 + 实现的配对**——注释解释口径、代码实现它，不是两份实现 |
| `scanner/pi.rs` | `input + output` ×4 | **两种语义**：第 312/327/460 行是上游 `totalTokens` 契约（**含**缓存），只有第 988 行是本项目铁律（**不含**缓存） |
| `scanner/other_tools/zcode.rs` | `input + output` ×3 | 全是**上游数据格式的说明**（`computed_total == input + output`），不是本项目铁律的实现 |
| `wallpaper/stats.rs` | `input_tokens + output_tokens` ×2 | 已是权威位置（变量定义 + 使用） |

**口径二：同一文件内重复的 SQL 字符串（≥30 字符）。** 只命中 **3 个测试文件**（`db/tests/schema_upgrade.rs` / `db/tests/antigravity_provenance_v16.rs` / `gateway/legacy_restore/mod.rs`），生产代码**零重复**。测试里重复是因为各用例断言同一个查询的结果。

**顺带核实任务池 (Z) 的守护测试**：`project_dimension_guard_tests.rs:596` 的 `pending_purge_clause_is_identical_in_both_sync_statements` 确实在跑，且实现严谨——用**字符扫描数右括号**定位子句结尾，而不是朴素切片（ADR-ARCH-388 记过「数括号」的 CSS 脚本误删过活规则）。它守的是「两个 SQL 常量的待清理排除子句逐字相等」，负向验证已做过（改 `ready = 0` → `1` 立刻报漂开）。

**为什么值得记**：两个 SQL 口径都无收获，但它们**划清了一条边界**——SQL 文本的重复与代码的重复不同：注释里的 SQL 片段是**契约说明**（如 `pi.rs` / `zcode.rs` 描述上游格式），与本项目铁律的实现并存是正常的。判断标准是「这段文本是在描述别人的格式，还是在实现我们的规则」。

**验证**：本批无代码改动；`check:docs` / `check:sensitive` / `check:architecture` / `check:tokens` 通过。
---

## ADR-ARCH-554 上游契约注释与 `cfg` 分支两个口径核实完：都是「必然不同」而非重复

**背景**：ADR-ARCH-553 发现 `pi.rs` 有两种 `input + output` 语义（上游 `totalTokens` 契约 vs 本项目铁律）。顺着核实这两条边界是否稳固。

**口径一：含缓存的 token 加法是否只出现在上游契约里。** 全仓只有 **2 个 scanner**（`pi.rs:312/327/460` 与 `minimax.rs:64`），且都标明来源与验证方式——`pi.rs` 的注释写着「`totalTokens` equals input + output + cacheRead + cacheWrite」，`minimax.rs` 写着「both were verified to agree on every real v2 row」。**没有第三处混淆**：本项目铁律（不含缓存）的实现仍只有 ADR-ARCH-551 核实的那三处。

**口径二：`#[cfg]` 分支内的同名函数。** 5 处，全部是**平台 API 差异**：

| 函数 | 分支 | 差异 |
|---|---|---|
| `price_override_dry_run::file_identity` | windows / unix | `ByHandleFileInformation` vs `MetadataExt::dev/ino` |
| `codex_app_server::terminate_process_tree` | unix / windows | `kill(-pgid, SIGKILL)` vs `taskkill.exe` |
| `checkpoints::platform_source_identity` | unix / windows | `dev:ino` vs 文件句柄 + `WindowsFileTime` |
| `session_analysis::handle::identity_and_path` | windows / unix | 同上 |
| `wallpaper::set_wallpaper` | windows / macos / 其他 | `SystemParametersInfoW` vs `osascript`（含「先清后设」避免 1s 闪烁）vs 仅警告 |

**不收拢**——这正是 `#[cfg]` 的用途：语义相同但平台 API 必然不同。

**为什么值得记**：这批与 ADR-ARCH-550/551/553 一起，把「看起来重复但不该收」的三类边界补齐了：

1. **语法要求**（普通函数参数，Rust 必须逐个写出）——ADR-ARCH-550；
2. **接口契约**（trait 方法实现，各类型自己的语义）——ADR-ARCH-550；
3. **平台差异**（`#[cfg]` 分支，语义相同但 API 必然不同）——本条；
4. **外部契约**（上游数据格式的注释与实现，与本项目铁律并存）——本条；
5. **表示差异**（同一规则在 `i64` 参数 / JSON 读取 / SQL 表达式三种来源下）——ADR-ARCH-551。

**验证**：本批无代码改动；`check:docs` / `check:sensitive` / `check:architecture` / `check:tokens` 通过。
---

## ADR-ARCH-555 三处过期的 `#[allow(dead_code)]` 删除：注释说「暂无调用方」但都有生产调用

**背景**：前几批扫的都是「重复」，这轮换方向——扫**注释声称的状态与实际不符**的地方。`commands/mod.rs` 有两处 `#[allow(dead_code)]` 配 TODO：

```rust
// TODO(T7.3b 跟进)：v1 命令移除后本函数暂无调用方，保留待后续统一清理；allow 防止 clippy -D warnings 门禁误伤。
#[allow(dead_code)]
pub fn get_local_stats_v2_impl(app: &AppContext, query: LocalStatsQuery) -> Result<Value, String> {
```

**实测：两处都有真实生产调用方。** `get_local_stats_v2_impl` 被 `period_report.rs:225` 用；`get_stats_impl` 被 `widget_window.rs:1194` 与 `budget.rs:338` 用。去掉 `#[allow(dead_code)]` 后 `cargo clippy --all-targets -- -D warnings` **不报 dead_code**——这是最直接的证据。

**第三处：`cache.rs:146` 的 `invalidate_all`** 同样标着 `#[allow(dead_code)]`，但 `lib.rs:188` 在生产代码里调它。

**做法**：三处删掉 `#[allow(dead_code)]` 与那条过期 TODO，净删 5 行。

**顺带核实全仓其余 6 处 `#[allow(dead_code)]`，都必要**：

| 位置 | 为什么必要 |
|---|---|
| `quota/mod.rs` 4 处 | `#[cfg(test)]` 测试夹具，被 `tests/quota_parser.rs` 用 |
| `cache.rs:48` `CacheKey::new` | 只被 `cache.rs` 自己的测试用（实测去掉后 clippy 报 `associated function new is never used`） |
| `cache.rs:166` `age_secs` | 零引用（实测去掉后 clippy 报 `function age_secs is never used`） |
| `stats_query.rs:183` `literal_search_matches` | 只被 `commands/local_stats_v2_tests.rs` 用（实测去掉后 clippy 报 `never used`） |

**为什么值得记**：`#[allow(dead_code)]` 的危害不是「多一行」而是**它让死代码检测失效**——一旦标上，这个函数永远不会被 clippy 检查，而 TODO 说的「待后续统一清理」在有生产调用方时是错的。**验证方法极简：删掉 `allow` 跑一次 clippy**——报就是真死代码，不报就是 `allow` 过期。这个方法比读注释可靠，因为注释会过期而编译器不会。

**验证**：`cargo fmt` / `cargo clippy --all-targets -- -D warnings` 通过；`cargo test --lib` **1,767 passed / 0 failed**（与基线一致）；`npm run check` 整段通过。
---

## ADR-ARCH-556 全仓 62 处 `#[allow(...)]` 逐个实测：剩余 59 处全部必要

**背景**：ADR-ARCH-555 用「删掉 `allow` 跑 clippy」删了 3 处过期的 `dead_code`。这轮把同一方法用到全仓 **62 处** `#[allow(...)]`。

**分类统计与逐类核实**：

| 类别 | 处数 | 核实结果 |
|---|---|---|
| `dead_code` | 28 → 25 | 见下 |
| `unused_imports` | 16 | **全部必要**——都是 `pub use` / `pub(crate) use` 转发（`quota/mod.rs` 的 `use envelopes::*` / `use claude::*` / `use codex_sessions::*`、`local_backup` 的 `pub(crate) use ... as seal`、`wallpaper` 的 `pub(crate) use stats::{STAT_*}`）。clippy 对**未在本模块使用**的 `pub use` 会误报，而这些正是跨模块导出 |
| `clippy::too_many_arguments` | 14 | **全部必要**——都是真实 8+ 参数的函数（`alert_state::run_round` / `stats_query::normalize_filters` / `cloud_session_store::load_cloud_config_file_with_keyring_ops_at_generation` / `wallpaper::draw_hourly_rhythm_chart` / `commands::estimate_cost_at` / `quota::antigravity::quota_window` 等），clippy 阈值是 7 |
| `unreachable_code` / `unused_variables` / `deprecated` | 2 / 1 / 1 | 零散个案 |

**`dead_code` 剩余 25 处逐个核实**：

| 位置 | 为什么必要 |
|---|---|
| `quota/types.rs` 8 处 | **跨端契约枚举**（`QuotaScope` / `QuotaSource` / `QuotaMode` / `QuotaCapability` / `QuotaStatus` / `QuotaWindowStatus` / `QuotaUnit` / `QuotaActionKind`）——某些变体在 Rust 侧不构造但**要保留在 wire 格式上**，删掉会破坏跨端契约 |
| `quota/mod.rs` 4 处 | `#[cfg(test)]` 测试夹具，被 `tests/quota_parser.rs` 用 |
| `commands/mod.rs` 3 处 | `query_filtered_summary` / `query_detail_items` / `query_detail_facet` 只被 `scan_scale_gate_tests.rs` 用 |
| `wallpaper/lockscreen.rs` 3 处 | `draw_lockscreen_main_trend` / `_kpi_panel` / `_tool_distribution_panel` 零引用，但注释写着「Kept as a layout alternative for a future user-selectable lock-screen mode」——**有意的未接线**，与任务池 (W2) 同型 |
| `macos_wallpaper_window.rs` 2 处 | **非 macOS 平台的空桩**（`#[cfg(not(target_os = "macos"))]` 下返回 `Ok(())`） |
| `cache.rs` 2 处 / `stats_query.rs` 1 处 | 上一批已实测（去掉后 clippy 报 `never used`） |
| `peer_sync/backup.rs` 1 处 | 注释写着「nothing is sealed for the peer yet」——`ITERATIONS` 是 PBKDF2 参数，留给未来的对端加密 |
| `wallpaper/tool_chart.rs` / `commands/stats_perf_tests.rs` 各 1 处 | 测试相关 |

**为什么值得记**：这批把「`allow` 是否必要」的**四类合法理由**划清了：

1. **跨模块导出**（`pub use` 转发，clippy 误报未在本模块使用）；
2. **wire 契约**（枚举变体在 Rust 侧不构造但要保留在序列化格式上）；
3. **平台桩**（`#[cfg]` 分支下的空实现）；
4. **有意的未接线**（注释写明为未来功能保留，与任务池 (W2) 同型）。

而**过期的 `allow` 只有一个特征：删掉后 clippy 不报**。上一批那 3 处就是这一类——它们的注释说「暂无调用方」但实际有生产调用。

**验证**：本批无代码改动；`check:docs` / `check:sensitive` / `check:architecture` / `check:tokens` 通过。
---

## ADR-ARCH-557 锁屏三个未接线路板核实：KPI 已被覆盖、工具分布无替代物（待产品确认）

**背景**：ADR-ARCH-556 把 `wallpaper/lockscreen.rs` 的 3 处 `#[allow(dead_code)]` 归为「有意的未接线」。按 ADR-ARCH-408 的标准（**有替代物 → 删、无替代物 → 保留**）逐个核实。

**三个函数共 336 行**：

| 函数 | 行数 | 核实结果 |
|---|---|---|
| `draw_lockscreen_main_trend` | 22 | **已被覆盖**——它与 `draw_lockscreen_summary_card` 共用 `draw_hourly_rhythm_chart`（注释自己写着「it now shares `draw_hourly_rhythm_chart` with the summary card」），而 summary card 是当前锁屏实际画的 |
| `draw_lockscreen_kpi_panel` | 170 | **已被覆盖**——`draw_lockscreen_summary_card` 已画有效 Token + 记录数 + 主力模型三块 KPI（`metric_texts` 统一计算），功能重叠 |
| `draw_lockscreen_tool_distribution_panel` | 144 | **无替代物**——锁屏当前**不画工具分布**，而桌面壁纸有已生效的 `panels::draw_reference_tool_distribution`；这个函数是同一功能的锁屏版本 |

**所以不能一刀切**：前两个有已生效的替代物（按 ADR-ARCH-408 可删），第三个没有（按同一标准应保留）。

**为什么本轮不动**：三个函数的注释都写着「Kept as a layout alternative for a future user-selectable lock-screen mode」——它们是**一整套**为「未来可选锁屏模式」保留的版式，删掉前两个会让第三个变成孤立的半套。而「要不要做用户可选的锁屏模式」是**产品决策**，与任务池 (W2)（成本档案 4,900 行未接线）同型。

**已登记为待确认**：这 336 行的去留取决于产品是否要做「可选锁屏版式」。若不做，三个都可删（净删 336 行）；若做，三个都要留。

**为什么值得记**：这是 ADR-ARCH-408 那条标准（「有替代物 → 删、无替代物 → 保留」）在**同一组代码里出现两种答案**的实例——前两个函数有替代物、第三个没有。这说明标准要**逐个函数**应用，不能按「一组未接线代码」整体判断；同时也说明「注释说为未来保留」不足以让它免于审查——审查的价值正是把「有替代物的」与「没替代物的」分开。

**验证**：本批无代码改动；`check:docs` / `check:sensitive` / `check:architecture` / `check:tokens` 通过。
---

## ADR-ARCH-558 全仓零引用函数扫完：10 个全部有明确归属，无需新增删除

**背景**：ADR-ARCH-557 核实了锁屏三个未接线路板。这轮把「零引用函数」扫全仓（Rust 生产代码，排除 `#[test]` 与测试文件），看是否还有没被判过的。

**实测 10 个，逐个有归属**：

| 函数 | 归属 |
|---|---|
| `cache.rs:166` `age_secs` | 上一批已实测（去掉 `allow` 后 clippy 报 `never used`）——**真死代码但有 `#[allow(dead_code)]` 标着** |
| `stats_query.rs:184` `literal_search_matches` | 只被 `commands/local_stats_v2_tests.rs` 用 |
| `project_index/behavior_view.rs:342` `hide_table` | 只被 `commands/behavior_project_tests.rs:854` 用（测试辅助：把表改名模拟损坏的索引） |
| `project_index/sources.rs:1533` `visit_some` | **serde `Visitor` trait 实现**（`impl<'de> Visitor<'de> for StringOnly`）——由框架调用，不是死代码 |
| `cost_profile/cycle.rs:30` `billing_cycle_containing` | 只被 `cost_profile/tests.rs` 用——属**任务池 (W2)** 的成本档案（4,900 行未接线，已登记待拍板） |
| `wallpaper/lockscreen.rs` 3 个 `draw_lockscreen_*` | 上一批已核实（任务池 (W4) 待拍板） |
| `commands/mod.rs:5840/5998` `query_filtered_summary` / `query_detail_facet` | 只被 `scan_scale_gate_tests.rs` 用 |

**没有新的可安全删除项。** 唯一「真死代码」`age_secs` 已在 ADR-ARCH-556 核实过（`allow` 必要，因为零引用），而它是否该删属产品/维护决策——它与 `CacheKey::new` 同组，都是缓存模块的 API 表面。

**顺带修正一个扫描陷阱**：第一版扫描**排除整个自身文件**，导致 `normalize_tool_chart_name` 被误报为零引用——它其实在同文件的 `tool_chart_slot`（L181）被调。正确做法是**只排除自身定义行**而非整个文件。这个陷阱与 ADR-ARCH-388 记的「数括号的 CSS 脚本」同类：扫描工具的边界处理错了，结果就不可信。

**为什么值得记**：这批确认了「零引用」这个口径已经**扫尽**——10 个命中全部有明确归属（测试辅助 / trait 实现 / 已登记的产品决策项），没有新的可安全删除项。同时记下一个扫描陷阱（排除整个文件 vs 排除定义行），它会让「零引用」扫描产生假阳性。

**验证**：本批无代码改动；`check:docs` / `check:sensitive` / `check:architecture` / `check:tokens` 通过。
---

## ADR-ARCH-559 按维护者拍板整套删除未接线成本档案（任务池 (W2)）

**背景**：ADR-ARCH-507 实测发现整套约 4,900 行的成本档案功能（`src-tauri/src/cost_profile/`、前端契约 `src/utils/contracts/costProfile.ts`、4 个已注册 Tauri 命令及 devMock）在生产 UI 中零调用，登记为任务池 `(W2)` 待拍板。2026-12-06 维护者拍板：整套清理删除。

**决定与清理范围**：
- **Rust 侧**：删除 `src-tauri/src/cost_profile/{mod,model,cycle,tests}.rs` 整目录；移除 `src-tauri/src/lib.rs` 模块声明与 4 个命令注册（`get_cost_profile` / `validate_cost_profile` / `save_cost_profile` / `clear_cost_profile`）；移除 `src-tauri/build.rs` 与 `src-tauri/capabilities/main-app.json` 中对应权限条目；移除 `src-tauri/src/settings.rs` 中的 `cost_model` 模块声明、4 个 `cost_*` 字段、`update_cost_profile` 以及 `move_device_filters` / `restored_settings` / `restore_backup_settings` 中仅服务于成本档案的逻辑（`AppSettings` 反序列化默认忽略未知键，旧设置文件兼容性不受影响）；同步精简 `src-tauri/src/settings_tests.rs`。
- **前端与测试侧**：删除 `src/utils/contracts/costProfile.ts` 与 `src/utils/contracts/costProfile.test.ts`；移除 `src/types.ts` 中的 `Cost*` 类型与 `AppSettings` 的 4 个只读镜像字段；移除 `src/devMockTauri.ts` 中 4 个命令的 mock 与专属辅助函数；移除 `tests/frontend-contracts.test.mjs` 中仅针对费用档案常量的断言。
- **文档与基线**：从 `docs/architecture/backlog.md` 移除已完成项 `(W2)`；更新 `docs/architecture/state-files.md`（`app_settings.json` 与 `app_settings.lock.sqlite3` 归属更正为 `src-tauri\src\settings.rs`）、`docs/architecture/hardcoded-copy-baseline.json`（移除 `costProfile.ts` 53 条）、`docs/architecture/architecture-map.md`、`docs/architecture/history.md` 与 `docs/architecture/README.md`；同步清理 `docs/DESIGN.md` 与 `docs/contracts/cost-profile-local-v1.md` 中指向已删文件的失效路径引用（归档说明保留）。

**验证**：`check:architecture`、`check:docs`、`check:sensitive`、`typecheck`、`test:frontend`、`build:web`、`lint:rust:fmt`、`lint:rust:clippy`、`test:rust -- --test-threads=1` 全量通过。
---

## ADR-ARCH-560 安卓 12 个桌面本机 quota 原因码统一映射至「额度来源暂不可用」，第 44 条判据基线收紧至 0（任务池 (V)）

**背景**：ADR-ARCH-503/504 发现 12 个桌面端本机来源的 quota 失败原因码在 Android `quotaReasonText` 中落入 `else` 显示「未知」，当时通过第 44 条判据 `findUnmappedQuotaReasons` 以基线 `12` 兜底不扩大；另记录云端白名单存在 1 个历史死码 `claude_statusline_authorization_required`。

**决定**：
1. **Android 端统一映射（选项 B）**：在 `V2Formatters.kt` 将 9 个中性桌面本机来源失败码（`app_server_timeout` / `app_server_unavailable` / `claude_statusline_snapshot_invalid` / `consumer_api_unavailable` / `permission_denied` / `provider_cache_unavailable` / `provider_worker_failed` / `source_not_found` / `source_scan_truncated`）直接映射至既有 `QuotaReasonText.UpstreamUnavailable`（`quota_reason_upstream_unavailable`「额度来源暂不可用」）；在 `QuotaLabels.kt` 复用既有历史桥接前缀常量新增 `isLegacyBridgeQuotaFailureReason`，覆盖 3 个历史第三方标准化桥接失败码并同样映射至 `QuotaReasonText.UpstreamUnavailable`，零新增公开仓库敏感词存量。
2. **第 44 条判据收紧至 0**：`scripts/check-architecture.mjs` 将 `KNOWN_UNMAPPED_QUOTA_REASON_COUNT` 从 `12` 降至 `0`；`kotlinMappedReasons` 纳入 `QuotaLabels.kt` 并支持同文件 `const val` 模板展开；`findUnmappedQuotaReasons` 按迁移文件名升序仅取最新一份 `create or replace function private.quota_snapshot_reason_valid_v1` 定义，符合 SQL 运行时语义。
3. **云端白名单 1 个死码核实**：`claude_statusline_authorization_required` 仅存于早期历史迁移 `supabase/migrations/20260715012217_quota_snapshot_sync.sql`，后续迁移（含最新 `20261004150000_quota_balance_reason_codes.sql`）已通过 `create or replace function` 将其替换为 `claude_local_authorization_required`。线上生效白名单已无该死码，不改历史迁移文件，也不新增冗余迁移。

**验证**：`QuotaContractTest` 补充 12 码映射断言；`check:architecture`（50 判据零违规）、`test:architecture`、`check:sensitive`、`android:check:offline`、`android:verify` 全部通过。
---

## ADR-ARCH-561 进程回收用例使用测试专用超时，消除满负载门禁偶发红灯（任务池 (Y)）

**背景**：`quota::tests::coordinator::quota_app_server_child_is_terminated_after_a_successful_snapshot` 单跑约 0.19s，但在全量并发门禁满负载下偶发触发 `APP_SERVER_TIMEOUT`（3s）超时。该用例验证的是「成功拿到快照后子进程被立即终止，不会等到 fake 脚本的 `sleep 30`」，并非测试 3s 超时边界。

**决定**：保持生产代码 `src-tauri/src/quota/mod.rs` 中的 `APP_SERVER_TIMEOUT = Duration::from_secs(3)` 语义完全不变；在 `src-tauri/src/quota/tests/coordinator.rs` 新增测试专用常量 `APP_SERVER_PROCESS_CLEANUP_TEST_TIMEOUT = Duration::from_secs(15)`（远小于 fake 脚本的 `sleep 30`），用于该用例及其紧邻的进程树回收用例 `quota_app_server_kills_wrapper_descendants_that_hold_stdout_open`。

**验证**：`lint:rust:fmt`、`lint:rust:clippy`、`test:rust`（`--test-threads=1`）全量通过。
---

## ADR-ARCH-562 删掉重复编译二十个模块的影子测试包，把七处互相回调的小环拆开

**背景**：`src-tauri/src` 顶层有 15 个模块互相依赖成一个大环（另有扫描与数据库、命令行与 MCP 两个小环）。前面各轮门禁守住了前端分层、文案、契约，却没有一条看 Rust 模块之间的方向，于是领域模块随手 `use crate::commands::…`，改一处要重读整环。`tests/quota_parser.rs` 又用 `#[path]` 把约 20 个生产模块在另一个 crate 里重新编译一遍，生产代码为迁就它写了双份模块清单、`*_for_test` 出口与额外的 `allow`。

**考虑过的做法**：
1. 只登记现有的环、规定不许新增：成本最低，但把最难改的部分永久留下。
2. 每条反向边加一个 trait 或启动时注册的回调：方向变直了，但行为要到运行时才看得出来，漏注册时静默失效。
3. 把被多方需要的概念搬到它真正的归属模块，调用方直接依赖它。

**决定**：选第 3 种；只有「额度变了要刷新托盘」是真正的通知关系，才用一个监听登记。
- 影子测试包删除；它独有的 17 条额度契约用例迁到 `quota/tests/codex_envelope_contract.rs`，其余本来就是库内用例的第二遍。
- `alert_delivery.rs` 拥有系统通知出口（此前在 `quota::alerts`，预算、异常、报表都得依赖额度模块才能弹通知）；四种提醒各写一遍的 `DeliverableAlert` 实现删除。
- `ledger_identity.rs`：模型名清洗与会话根编号，扫描、数据库、项目索引共用。
- `machine_report.rs`：命令行 `--json` 与 MCP 输出的同一份 JSON；`mcp` 不再依赖 `cli`。
- `quota/tightest.rs`：最紧额度归额度模块，托盘只是订阅者。
- `app_windows.rs`：窗口标签与「只允许主窗口调用」收成一份（此前 7 处各写一份比较）。
- Webhook 设置的 4 条命令归 `commands/alert_webhooks.rs`；`alert_webhook` 只管发送，不再反过来读预算、异常、报表的设置。
- 合并本机与云端额度的 2 条命令归 `quota_sync`，`quota` 不再反向依赖同步。
- `budget_publish.rs` 只被 `budget` 使用，收成 `budget/publish.rs`。

命令名、参数、返回值、权限清单与磁盘文件都没有变。

**验证**：库内用例除搬家改名外一条不少；改动前后失败的都是同样 2 条（在云端容器里以 root 运行才失败，未改动的代码上同样失败）。
---

## ADR-ARCH-563 把计价、用量、云端会话、云端汇总与云端同步从命令层里分出来，Rust 顶层模块不再成环并由门禁守住

**背景**：ADR-ARCH-114 与 `commands-split-plan.md` 的结论是「`commands/mod.rs` 已拆到安全上限（10,042 行）」。那个结论成立的前提是**拆出来的文件仍是 `commands` 的子模块**：协调器、同步管线、统计互相引用，在同一个模块里搬来搬去只会多出双向引用。真正的问题在外面——周报、异常提醒、预算、路由快照、挂件、备份、命令行都要 `use crate::commands::…` 才能拿到统计、价格与登录会话，而命令层又依赖它们，于是一万行的命令文件实际上是全库共用的公共库。

**考虑过的做法**：
1. 维持现状，只登记环：不动代码，但每次改统计口径都要在一个 1 万行的文件里找，任何领域模块都能顺手再加一条反向边。
2. 给每个反向调用加 trait 注入：环消失了，但读代码的人找不到实现在哪，15 个模块要多 10 余个只有一个实现的接口。
3. 按「谁拥有这个概念」整块移成顶层模块，命令层只剩 IPC。协调器整块搬，不拆它内部的三件事。

**决定**：选第 3 种。新增 `pricing`、`usage`、`cloud_session`、`cloud_stats`、`cloud_sync`、`wallpaper_update`、`ledger_scan`、`background_scheduler`、`tray_status`；`commands/mod.rs` 从 10,065 行降到约 1,000 行。依赖方向见 `architecture-map.md` §4。
- **登录失效必须同时停掉额度同步**，这是失败即封锁的安全约束，不能改成可能漏登记的回调。于是把额度同步的本机状态与协调器抽成 `quota_sync_state`，放在登录模块之下；发请求的部分留在 `quota_sync`。
- **扫描流程只有一份**：手动刷新、命令行与后台调度各写过一遍「打开账本 → 比较价格表 → 扫描 → 清缓存」，合成 `ledger_scan::scan`。项目索引的入库通知也从扫描器移到这里，扫描器不再依赖索引。
- **账本路径归 `AppContext`**（`app.db_path()`），设备编号模块与数据库模块不再互相依赖。
- 命令名、参数、返回值、权限、磁盘文件、SQL、云端请求都没有变。

**防复发**：新增判据 `findRustModuleCycles`，零豁免：顶层模块不得成环；`commands` 与 `lib.rs` 只能被 `lib.rs` 依赖。架构地图判据同时要求每个顶层**目录**都登记（此前只查 `.rs` 文件）。跨语言的源码断言改为读整个后端目录，不再因为搬文件而失败。

**顺带删除**：`commands-split-plan.md`（计划已完成，结论被本条取代）、任务池里对应的两条结案记录。
---

## ADR-ARCH-564 模块公开面判据按真实引用统计，默认导出只留给整块加载，样式类没人用就报

**背景**：`check:exports` 只问「这个名字在别处出现过吗」。`matches`、`signed`、`cloudReady` 这类常用词总能碰到同名的东西，于是 6 个没有调用方的导出一直通过；`export default` 完全不在检查范围内，44 个组件同时有具名与默认两种导出，默认那份没有一处在用。样式表没有对应的判据：侧栏改版后 `.app-sidebar`、`.nav-item`、旧骨架屏与工具圆环的样式还留着约 170 行，甚至有一条契约测试在断言一个已不存在的组件的样式。

**决定**：
- 调用方按「引用了这个文件、并提到这个名字」统计，`export *` 转手的继续往上找。
- 组件一律具名导出；`export default` 只给 `React.lazy` 整块加载或默认导入的模块。
- 新增样式类判据：类名在 `src/**` 里没人写就报；拼接类名按前缀放行，宁可漏报。
- 全部零豁免。这三类存量一次清完。

**同批清理的 Rust 死代码**：去掉约 20 处 `allow(dead_code / unused_imports)`，编译器随即指出真正没人用的：`cache::age_secs`、备份模块里重复的 `ITERATIONS`、非 macOS 的壁纸窗口空实现、`update_wallpaper_impl`（返回的 JSON 唯一调用方直接丢弃）。`literal_search_matches` 是只有测试在用的第二份搜索规则，契约夹具因此从没验证过真正的 SQL；现在夹具直接跑生产 SQL，那份实现删除。锁屏里未启用的面板（W4）仍待产品拍板，没有动。
---

## ADR-ARCH-565 安卓界面子包单向依赖：共用控件进 ui/controls，预览页移出正式包

**背景**：安卓 `ui/` 按页面分子包，但有 6 对子包互相依赖。起因只有四处：来源身份块 `V2SourceTile` 住在「来源」页，额度、明细都来借；「我的」页的分组行与单选弹窗被首次引导借用，而「我的」又依赖引导；趋势计算 `TrendMath` 住在趋势页，图表画布与根包都要用；只给截图测试用的 `V2ChartQuotaPreview` 放在正式源码里，它引用了几乎每个页面。

**决定**：只搬共用的部分，不重排目录。
- `V2SourceTile` 进 `ui/controls`；分组行与单选弹窗进 `ui/controls/V2RowGroup.kt`，名字去掉 `Me`。
- 系统入口（壁纸、小组件）与它的状态进 `ui/onboarding/V2SystemLinks.kt`：引导靠它判断接入进度，「我的」单向依赖引导。
- `TrendMath.kt` 回到根包，与同类的 `LedgerChartGeometry.kt` 放在一起。
- `V2ChartQuotaPreview` 移到 `src/debug`，与其它预览夹具一致，正式安装包不再带它。

界面、文案、行为都不变。新增判据 `findAndroidUiPackageCycles`，零豁免。

**没做**：根包与 `ui/foundation`、`coordinator`、`widget` 仍互相依赖，因为主题、模型、会话与 `MainActivity` 同在根包。拆开要动约 500 处引用，收益是目录更清楚而不是行为更可靠，记入任务池，等有安卓实机验收时再做。
---

## ADR-ARCH-566 共用的 Rust 机制各有一个主人，写法由一张表守住；原子写保留两种

**背景**：读响应体、算摘要、写状态文件、跨进程加锁都曾各写几份。它们写错不报错：漏一道大小检查、临时文件用固定名字、
少查一次硬链接，只会偶尔丢数据。此前每收拢一种就加一个判据函数，每个函数又各写一遍目录遍历。

**决定**：
- 主人见 `architecture-map.md` §4「每种机制只有一个主人」。
- 「某种写法只许出现在这些文件里」统一写进 `check-architecture.mjs` 的 `PLACEMENT_RULES`：一行规则、一份正反样本。
  注释和测试不算；名单里的文件不再这样写也会报。
- **原子写保留两种**。`write_private_app_data_file` 要求 `0600`、拒绝链接、同步目录，替换时别的进程正开着文件就失败；
  `write_atomic` 沿用默认权限，替换在 Windows 上允许别人正在读。合成一个就得把这三处差异变成参数，
  调用方一旦传错就是泄密或写不进去；用名字区分更不容易选错。
- 改写别的软件的配置不属于这两种，走 `gateway/config_file.rs`：那些文件的权限与内容都不归我们。

---

## ADR-ARCH-567 扫描工具与本机额度来源用静态清单描述，不用 trait

**背景**：加一个扫描工具要改调度、检测、计价、重算名单、项目索引等多处；加一个本机额度来源要改多处按编号的分支。漏一处不报错。

**考虑过的做法**：给每个工具实现一个 trait。方法大多只是返回常量，增量方式又有六种，trait 要么带一堆默认空方法，要么拆成几个；
读代码时还得跳到每个实现里才能横向比较。

**决定**：
- `scanner/catalog.rs` 的 `SCAN_TOOLS` 一行一个工具，写下多处要用的事实；增量方式用枚举表达，扫描函数是函数指针。
- `quota/local_providers.rs` 一行一个来源，只写开关、缓存文件、撤权清理这类共同问题；怎么读取仍在各自的适配模块。
- 调用方遍历或查表，不许再按名字写分支。缺显示名、颜色、兜底价由测试指出。

**代价**：清单文件会随工具变长，但只增加数据行。

---

## ADR-ARCH-568 文档不抄能算出来的数字，门禁清单只有一份，棘轮只记总数，行为用测试守而不是比对源码

**背景**：状态页的数字、门禁步骤清单、按文件记录的敏感词基线、逐字比对源码的契约测试有同一个毛病：
代码没有错，只是搬了家或多了一行，门禁就红。人于是习惯了「改基线让它过」。

**决定**：
- 能从仓库算出的数字不写进文档，只写用什么命令看；必须写的测量值带日期。
- 门禁步骤只在 `scripts/run-checks.mjs` 登记，CI、本机与发布都从它取。
- 存量棘轮只记总数，搬文件不动基线；变多变少都报，保证上限一直贴着现状。
- 能渲染或调用的行为用行为测试守。只有渲染不出来的接线才比对源码，并且读一个目录，不钉死单个文件；契约测试不读别的测试。

---

## ADR-ARCH-569 安卓根包是最底层，整个 mobile 包不成环

**背景**：ADR-ARCH-565 只管住了 `ui/`。根包同时装着入口、ViewModel、主题与模型，和 `ui/foundation`、`coordinator`、`widget`、
`budget` 互相依赖，等于全部包是一个整体。

**决定**：
- 根包只放契约、领域规则、网络与存储，不依赖任何子包。`DashboardViewModel` 归 `coordinator/`，分享归 `share/`，
  只有界面用的主题与控件归 `ui/foundation/`、`ui/controls/`。
- `MainActivity.kt` 留在根包目录（清单与已装快捷方式记着它的类名），但单独算一个节点：它依赖所有人，没有人依赖它。
- 小组件与磁贴用 `MainActivity::class` 打开应用不算依赖：那是告诉系统打开哪一页，不使用它的任何内容。
- 判据 `findAndroidPackageCycles` 看整个 `mobile/`，按 import、写全名的引用、同包内的名字找依赖，零豁免；取代只看 `ui/` 的那条。

---

## ADR-ARCH-570 「一天从几点开始」只有 `DayStart` 一个参数，壁纸与看板读同一条统计查询

**背景**：用户可以把每天的起始时刻调到 0–6 点。看板、明细、预算、壁纸、导出各自读设置、各自算起点，
于是同一时刻在不同页面属于不同的日子；静态壁纸还自己写了一份账本 SQL，合计与看板对不上。

**决定**：
- 「现在属于哪一天、哪个周期」只由 `usage/day_start.rs` 的 `DayStart` 回答，取数函数把它当参数收，不读设置。
- 有意按日历算的地方显式传 `DayStart::CALENDAR`：上传云端的按日分片（异常检测只在读取窗口用日历）。行为分析与异常检测的分天见 ADR-ARCH-578。
- 壁纸不再查账本，调用看板用的那条本机统计查询，只负责画。
- 判据：设置字段只许 `day_start.rs` 与设置、云端缓存键读取；壁纸目录里不许出现查账本的 SQL。
- 本机明细的翻页游标绑定时间窗起点：翻页途中改起始时刻或跨过零点，旧游标按「不匹配」报错，不接着翻，免得一次列出两天的记录。

**代价**：取数函数多一个参数。月、年与热力图仍按日历。
预算的周期标识也改按起始时刻算，起始时刻不是零点的用户升级当天可能就同一次超支再收到一次提醒；只此一次，不为它做迁移。

---

## ADR-ARCH-571 访问用户云端只有一种客户端：不跟随重定向，身份头由一处加

**背景**：登录、看板、同步、额度、快照发布各建各的 HTTP 客户端，超时与重定向规则各不相同。HTTP 库换主机时只摘掉
`Authorization`，`apikey` 与 307/308 的请求体（含刷新令牌）会原样发给新地址。

**决定**：
- 客户端一律来自 `cloud_session/http.rs` 的 `cloud_client_builder`，不跟随重定向；调用方只决定总时限。3xx 按失败上报。
- 登录后的 `apikey` 与令牌由 `authorized` 一起加；登录与刷新还没有令牌，所以 `auth_http.rs`、`refresh.rs` 自己加 `apikey`。
- 只管「用户的云端」。价格表、模型目录、额度来源、对端同步访问的是别人的服务，各有自己的规则，不并进来。

**代价**：自建云端若放在会重定向的反向代理后面，要填最终地址。

---

## ADR-ARCH-572 一套动效语言，「减少动态效果」在一处统一关掉

**背景**：时长与曲线散在几十处样式里，同一种状态变化有好几种快慢；「减少动态效果」也由各组件各关各的，漏掉一处就仍在动。

**决定**：
- 一种状态变化对应一个时长、一条曲线，写成 `src/styles/tokens.css` 的令牌，与安卓的分类一致；别处不许写字面值。
- 画布与脚本读不到样式令牌，它们的时长写在 `src/utils/motion.ts`，同一个文件判断是否减少动态效果。
- 减少动态效果由 `src/index.css` 末尾一处把所有时长压到 1ms，不设成 0：等 `transitionend` 的代码仍会收到事件。组件不再各写一份；
  唯一例外是路由动画，它要换成静止画面而不只是变快。

**代价**：想给某处单独调快慢，得先说清它是哪一种状态变化。

---

## ADR-ARCH-573 跨端规则与接口用共享样本核对，发布方与解析方各读一次；Windows 替换文件时宁可少一次落盘保证也不丢写入

**背景**：同一条规则在桌面、Rust、安卓、编辑器扩展各有一份实现，各自的测试只证明「和自己一致」。云端快照更隐蔽：
发布方与解析方分别用自己写的样本，字段改名时两边测试都绿，真机才读不出来。

**决定**：
- 跨端规则（格式、显示名、额度档位、原因码、默认值）写成 `fixtures/<名字>-v<N>/` 里的一份样本，每一端的测试都从文件读，不内联副本。
- 云端快照也一样：样本里的 `response` 由发布方的测试核对生成结果，由解析方的测试拿来解析。
- 样本的 `consumers` 写明谁在读；横跨两端以上必须登记进 `GOLDEN_FIXTURES`，有一端不再读就报错。
- 只在一端实现的规则不做样本。

**同一次定下的另一条共用机制**：Windows 上替换文件先用「返回时已落盘」的方式；有人正读着目标文件时它会被直接拒绝，
这时退到普通改名。宁可断电时少一层保证，也不让用户的设置没保存上。补充 ADR-ARCH-566 里两种原子写的差异：两种现在都能在别人读着时替换。

---

## ADR-ARCH-574 前端每份共享状态只有一个入口：设置只交改过的字段，统计请求只走 `readStats`，各 hook 自己清自己的状态

**背景**：保存设置原先交整份对象，后端只能靠「和内存里那份哪里不同」猜用户改了什么。界面手里只要有一个字段是旧的，
拖一下滑块就会把托盘刚改的开关写回去。前端保存前再读一次也补不全：读到的那份仍可能早于托盘的改动。统计请求、忙碌态、清空旧账号数据也各有几份写法，漏改一处不报错，只会偶尔显示旧数据。

**决定**：
- **设置**只经 `useSettingsEdits`：`save_settings({ changes })` 只收用户改过的字段，后端在文件锁内叠到磁盘上的最新设置，
  前端读到的旧值不再有机会写回去。有专用命令或只由后端维护的字段（自启、额度同步、模型接入、网关端口与暂停、后台暂停、小组件位置等）和不认识的字段一律拒绝，整次不写。
- **设置文件读不出来**时 `get_settings` 报错，不拿默认值冒充；保存同样报错，不覆盖那份文件。启动与后台任务仍按默认值运行。
- **统计**只经 `utils/readStats.ts` 请求。各调用方只说明「回显对不上怎么办」。
- **清状态**：统计、明细、实体看板各自给出「作废在途读取」与「清掉旧身份数据」两个动作；`useCloudLifecycle` 只安排先后，不拿别人的 setter。
- **忙碌态**：单张卡片用 `useBusyAction`，设置页整窗共享的用 `useBusyTask`。
- **弹窗焦点**：取代 ADR-ARCH-203 里「另外三个弹窗有意不并」。那几条差异用三个参数就能表达，而分开写的结果是两个弹窗会在后台刷新时抢焦点。
  仍然分开的只有模型接入的 `useModalFocus`（背景不可操作、弹层叠放）与原生 `<dialog>`。
- 设置、统计、忙碌态、清状态和「弹窗不自己监听按键」都在 `PLACEMENT_RULES` 里。

**代价**：设置文件一旦损坏，改设置会一直报错，要用户自己修好或移走那份文件；换来的是不会悄悄丢掉原来的设置。

---

## ADR-ARCH-575 公开仓库红线逐行判断、总数变少只提醒；多余导出按语法树核对绑定

**背景**：两条门禁都曾按文字搜索，因而能被绕过。红线检查放行所有「仓库里本来就有」的写法，于是删一处、在别处另写一句也能通过；
多余导出按单词搜索，同名文件、同名变量甚至注释都算「有人用」。

**决定**：
- **红线的新增行只有三种情况能过**：与一条删除行一一对应的搬移；`CONTRACT_NAMES` 登记过、改名就读不了旧数据的名称；
  代码重构时沿用本文件原有的标识或整段字面量。注释、文档、界面文字没有例外，要换成中性说法。
- **总数变多要报错，变少只提醒**（取代 ADR-ARCH-513 的「变少要报错」）。两个 PR 各自清理存量，合到一起会比两份基线都低，
  那时让主干变红没有意义；真正的新增由逐行检查拦。但每个 PR 自己减少的部分必须同步从基线扣掉，由范围检查核对，
  否则留下的余量会让下一次改动悄悄加回来。
  逐行检查放行的多一处调用（沿用的标识、登记过的契约名称）可以把基线改高，提交消息里写明原因。
- **导出必须有人真的引用它**：每条导入解析到具体文件，再按 TypeScript 语法树核对名字；改名转手的，由最终使用者决定算不算。
  只有测试在用的也算没人用，非留不可的写进 `TEST_ONLY_EXPORTS` 并说明原因。

**代价**：改写一行带存量词的注释，必须顺手换掉那个词。

---

## ADR-ARCH-576 云端回应里不可信的字段在客户端归一，「还没部署」只认 `PGRST202`

**背景**：v2 总览直接汇总明细，读到的就是最新数据；服务端却把物化视图的全局刷新进度写进 `meta.stale`，别的账号一上传，
自己的看板就显示「旧快照」。另外，各业务各自猜「云端还没有这个函数」，猜错会把真正的报错当成旧版本，悄悄退回旧接口。

**决定**：
- 桌面与安卓收到成功的 v2 总览，都把 `stale` 改成 `false`、把 `lastRefreshedAt` 留空（它同样来自全局刷新进度，界面改用 `generatedAt`），其余字段原样保留；v1 真的读物化视图，沿用服务端的值。
  等服务端不再写这个字段、旧云端也不再用了，才删掉这一步。
- 「还没部署」只认 PostgREST 的错误码 `PGRST202`，由 `cloud_session/http.rs` 的 `is_function_not_found` 判断。
- 两处契约各自多认一种，写在各自那里、不并进公共判断：看板还认旧版 PostgREST 没有错误码时的英文提示（须是 404 且点名该函数）；
  额度同步除「清除元数据」以外，把任何 404 都当作未部署。
- 地址与错误码只许出现在 `cloud_session/http.rs`，由 `PLACEMENT_RULES` 守住。

---

## ADR-ARCH-577 来源没给的型号只记占位名；工具的占位名、目录与名字各登记一处

**背景**：日志里没写型号时，Trae 与 DeepSeek 桌面版记成价格表里的真实型号，混进型号排行后分不出真假。
九个占位型号没登记，用户会被提示给不存在的型号定价。额度与接管认 `CODEX_HOME`，扫描不认。

**决定**：
- 扫描器取不到型号就写 `…-unknown` 一类的占位名，并登记进 `scanner/catalog.rs` 的 `placeholder_models`；费用仍按这个工具原来的兜底价估。旧记录不改，重扫也不会改写或重复。
- Codex 主目录只由 `codex_home.rs` 解析。扫描同时读 `CODEX_HOME` 与 `~/.codex`，同一个目录经多条路径到达只算一次；不能只读前者，否则改过目录的用户会丢掉以前的历史。整份复制后又在两边各自续写同一会话时，按现有的分叉规则暂不计入该会话的新用量，宁可少算不重算。
- 六个工具补上显示名、图表颜色；Qwen Code 与 Copilot 归属到项目。Cline、Roo Code、Kilo Code 的日志里没有工作目录，不猜。Goose 的工作目录在扫描没读的 `sessions.working_dir`，要做得先扩扫描。
- 「已安装工具」检测没有界面使用，整套删除（命令 `detect_scan_agents`）；将来做设置引导时按扫描实际读的目录重写。

**代价**：旧记录里编出来的型号仍留在排行里，新旧两种写法会同时出现一段时间。

---

## ADR-ARCH-578 行为分析与异常检测按每天的起始时刻分天，上传云端的分片仍按日历

**背景**：起始时刻设成 4 点时，凌晨的用量在「今日」里算昨天，在行为分析里却算今天（ADR-ARCH-570 留下的产品问题，用户已定）。

**决定**：
- 行为分析的今日、本周、每日图与热力格，异常检测的每日基线与「今天」，都跟随起始时刻；小时一律是钟点，不平移。
- 月、年、热力图日历与自定义日期从 0 点起。首日起始时刻之前的记录计入首日，所以每日之和等于总数。
- 已发出的异常提醒记下当时的起始时刻，设置改变或升级后重新换算日期，同一份用量不重复提醒；把起始时刻调早时，凌晨发过的提醒算到新的一天，当天同类发现不再提醒，接受。
- 从行为页的日期或按天的异常进入明细，查询带 `byDayStart`，取的是用户的同一天；当前范围本来就只有这一天时沿用原范围，图上是什么记录就打开什么记录；看板热力图与趋势按日历分天，点进去仍是日历日。
- 一天止于次日真正开始的前一秒，夏令时换挡日也一样，相邻两天不重叠也不留空；同期对比的上一周期用同一条边界。
- 上传云端的按日分片不改：服务端按日整体替换，改边界会让同一天被两种切法各写一次。

**代价**：这类范围的首日柱子含起始时刻之前的记录，点进当天明细时不含这几小时；多日自定义范围的末日只画到 24 点，点进去含次日起始时刻之前的记录。

---

## ADR-ARCH-579 命令行与 MCP 的文字和界面同一种写法，剩余额度分档只有 `quota/level.rs`

**背景**：同一个数在命令行写 `1.23K`、在界面写 `1.2K`；额度剩 45% 时界面已是「偏紧」，命令行还不提醒。

**决定**：
- 给人看的文字都经 `number_format.rs`；`--json` 的字段与数值不变，脚本应当读 `--json`。
- 剩余额度低于 20% 告急、低于 50% 偏紧，后端只在 `quota/level.rs` 写一次，托盘、提醒与 MCP 都用它。MCP `pace_usage` 的档位取值不变，变的是何时进入：`conserve` 是低于阈值（默认 20），`watch` 是低于 50。

**代价**：读取命令行表格文字的脚本要改。

---

## ADR-ARCH-580 含用量或地址的状态文件仅本人可读

**背景**：七处普通状态文件沿用系统默认权限，同机的其他用户能读到用量、服务地址与路由。

**决定**：供应商表、路由、探测状态、外部账本与共享用量、网关云端状态、局域共享状态、导出的请求记录改用 `private_app_data::write_atomic_private`（`0600`）；网关记账与路由决策两份只追加的日志用 `open_append_private`。已有文件在下一次写入时收紧。
公开的价格与型号目录、只含型号和单价的 `prices.json` 仍用 `write_atomic`。

**代价**：Windows 上不另设访问控制，沿用用户目录的继承权限。

---

## ADR-ARCH-581 多账号写「来源 · 账号」，浮层次序只用六个令牌，闲置代码删除

**背景**：任务池里几件「留还是删、要不要统一」的事由用户一次定下，按建议执行。

**决定**：
- 同一额度来源有两个及以上账号时，桌面各处写「来源 · 账号」；只有一个时用短名。安卓维持一直显示后缀。系统通知与托盘的后缀过长会截断，像邮箱、路径或金额的不写。转发到 webhook 的标题只写短名，那边可能是群聊。
- `z-index` 只取 `tokens.css` 的六个 `--z-*`，由 `tests/design-tokens.test.mjs` 守住；叠放次序与原来相同。
- 缓存复用率一律一位小数，为零写 `0.0%`，只有算不出来才写「不可得」。
- 删除：十个没有效果的设置字段（旧文件里的键会被忽略）、只写不读的云端清除标记、三个没接上的锁屏版面、安卓五个没有屏幕使用的组件、分支审计脚本、`tauri.legacy.conf.json`。
- 维持现状并不再讨论：原生壁纸、古典引文与海报固定中文；安卓三个页面的读取失败提示各写一份；「有效 Token」等名字按位置各有文案键；三种样式写法并存。

**代价**：以后想做「可选锁屏版式」要重新画版面。

---

## ADR-ARCH-582 安卓金额带 ≈ 且默认美元，桌面动效缩短，「请求」子页改叫「明细」

**背景**：1.1.0 整体体验评审指出三处两端不一致：同一笔预估费用桌面写 `≈$18.04`、安卓写 `¥129.89`（P5）；图表与数字补间比界面其他动效慢三倍，弹窗与提示关闭时直接消失（V1、V2）；同一页在桌面有「请求」「请求明细」「记录」几种叫法，同一个比率有「缓存命中率」「复用率」两种叫法。所有者 2026-12-24 批准，来源：整体体验评审 P5、V1、V2。此前的规定（T10.154 §4.1「Android 金额不带 ≈」、Android 默认人民币、图表 700ms / 450ms、数字 420ms）由本条取代。

**决定**：
- 安卓预估费用金额与桌面 `formatEstimatedUsd` 同一写法，只差币种符号：`≈$18.04`；0 < v < 0.01 写 `<$0.01`，不带 ≈；已知为 0 写 `≈$0.00`。差值、坐标轴刻度、隐藏费用的掩码不带 ≈；额度页的服务商真实余额不是估算，不带。
- 美元写法继续由三端共用的 `fixtures/estimated-usd-format-v1/cases.json` 守住（ADR-ARCH-410）：安卓测试直接读这份文件并断言全串，不再剥掉 ≈ 前缀。
- 安卓新安装默认美元；从旧版本升级且从未选过币种的保持人民币（首次安装时间与最近更新时间不同即视为升级，结果写回存储）；明确选过的不变。
- 选人民币时，汇率在「我的 › 货币」可见可改，范围 1–20、最多 4 位小数；构建常量 `TOKENLEDGER_CNY_EXCHANGE_RATE`（默认 7.2）只作初始值，不联网更新。小组件、快捷开关、分享海报、待机屏跟随应用的币种与汇率。
- 桌面动效：数字滚动 220ms、图表更新 220ms、图表入场 360ms（`src/utils/motion.ts`）；弹窗、提示、浮层关闭时有退场动画，系统开启减少动态效果时直接关闭。
- 桌面「请求」子页改叫「明细」（Records），统一写「明细记录」「记录数」；指标统一叫「缓存复用率」。契约字段 `requests`、锚点 `#requests` 与内部标识不改；安卓的页签名不在这次改动内。
- 桌面设置里的扫描间隔与壁纸刷新间隔改为分钟档位；存储仍是秒，已保存且不在档位里的值显示为「自定义」，用户改选之前不变。

**代价**：安卓每个金额多一个字符，窄小组件靠已有的缩字与折行吸收，放不下完整金额时整行让位；快捷开关有额度时副行不再带今日费用（单行会被省略号截掉金额），费用留在读屏里；安卓截图基线与桌面明细页基线需要重录。旧截图、旧文章里的「请求」页与「缓存命中率」对不上新界面。

---

## ADR-ARCH-583 查询快照与扫描共用账本文件锁，数据没覆盖到的周期报未知而不是 0

**背景**：模拟用户评审（2026-12-24）发现：过了零点再查「今日」，命令行、MCP 与 VS Code 插件把「还没记到」报成 0；`scan` 之后查不到刚扫进来的记录；MCP `pace_usage` 在额度未知时说充裕；筛选名写错得到静默的 0（U2、U3、U6、U19）。

**决定**：
- `tokenboard.scan.lock` 从扫描专用改为账本读写次序的锁：扫描、发布快照、作废快照后删数据都持有（`cross_process_lock::lock_ledger_across_processes`，快照一侧经 `query_snapshot::writer`）。先进程内互斥，再文件锁；同一进程重复获取会等自己，持有期间不得再扫描或发布。
- 命令行的 `scan` 扫完即发布快照，不再要求桌面端打开过。
- 快照早于所查周期起点时，用量与预算输出 `null`，并给 `snapshot.coversPeriod`；`schemaVersion` 仍为 1，只加可选字段。
- 额度未知是单独一档 `unknown`，不并入充裕；已过期的读数保留数值与时间并标明过期。
- 命令行与 MCP 可以读已授权来源在本机写下的状态栏文件，取观测时间较新的一份；不启动进程、不联网、不写盘。来源关闭后两份都不读。
- 筛选名认大小写与显示名；账本里从没出现过的名字报错并列出已有的。

**代价**：一次长扫描期间，快照发布与清理要排队；把 `null` 当数字用的脚本要改。

---

## ADR-ARCH-584 清理截止日存在账本外，重建丢行时先不清旧备份，恢复按字段保留本机改动

**背景**：清理过的旧记录会被续写的旧会话、丢失的扫描进度或账本重建带回来；账本损坏后静默重建，用户不知道丢了多少；恢复备份选「保留本机的」仍覆盖本机改过的设置（U7–U9）。

**决定**：
- 清理截止日写在账本旁的 `ledger-retention-v1.json`，不进数据库：账本重建后它仍然有效。文件存在但读不出来时停止扫描并说明，不当作「没有截止日」。
- 重建结果写成一条提示：找回多少、丢失多少（数不出来就说未知）、原文件在哪。换入分步进行，每步可重复，中断后下次启动接着做。
- 发现丢行后，丢失前的定期备份暂停轮换，等行数补回、用户恢复或明确说可以清理后才继续；只留住丢失前的那几份，之后的照常轮换，占用不会一直涨。
- 恢复时「保留本机的」逐字段合并。本机没改过的设置由用户勾选是否用备份补上；默认勾不勾看本机有没有自己的用量历史（满 7 天算在用，不勾），值的归属由用户定。

**代价**：账本目录多一个文件，手工搬动账本时要一起带走；丢行期间备份占用会高于平时。

---

## ADR-ARCH-585 路由组按「成员的问题」换下一个，网关停下前说明会断开谁

**背景**：路由组成员 Key 失效、欠费或返回网页时整组失败；改端口、暂停、从托盘退出会让已接入的 Agent 静默断线（U11、U12）。

**决定**：
- 换不换成员看错在谁：401、402、403、404 与状态 2xx 但不是模型结果的回应算成员的问题，换下一个并冷却 5 分钟，供应商设置或 Key 改动后立即解除；请求本身的错误（如 400）不换。全部失败时逐个说明原因。直接指定某个供应商的请求不变。
- 「已接入的 Agent」由接管时的备份清单、本应用写下的标记和指向本机任意端口的地址共同判定，改端口时用同一套带备份的写入逐个换址，并报告哪些没换成。
- 暂停与用户主动退出时，有 Agent 接着才询问；界面 5 秒没有接手就照常退出。系统关机从不询问。

**代价**：某个成员确实不支持该模型（404）时，也会冷却 5 分钟。

---

## ADR-ARCH-586 导出只有一份定义并由后端一次写完，排序先于截断，读到一半不换列表

**背景**：设置页、明细页与命令行各有一套 CSV，同名列 `cost_usd` 含义相反；前端逐页导出有 5 万行上限且会被扫描打断；会话只在 Token 前 100 名里找最贵的；后台来了新记录就跳回顶部（U5、U10、U15）。额度读取失败会退回比最近成功值更旧的窗口（U4）。

**决定**：
- 三处导出共用后端同一份列、同一批行（与看板同一合并规则）与估价，桌面命令只收查询条件。`cost_usd` 改名 `reported_cost_usd`；文件带 BOM，标准输出不带。文件存「下载」目录、重名加序号、不覆盖。
- 排行先按所选指标对全部会话排序再截断；`meta.sessionSort` 说明用的是哪一种。
- 是否换上新数据由列表按读者位置决定：在顶部且没有展开时直接换，否则只提示，手动刷新同此。
- 额度失败时显示最新的已存值并标过期，附真实失败原因；任何来源都不得让读数倒退。

**代价**：读取旧列名的脚本要改（CHANGELOG 标为破坏性变更）。

---

## ADR-ARCH-587 后端直接出字的句子中英写在一处，导出跟随界面语言，MCP 固定中文

**背景**：英文界面里，报告导出、报错、托盘、系统通知与命令行仍是中文（U24）。后端约千句中文，同一句会同时出现在界面、命令行、托盘与网关回应里；全部改成「代码 + 参数」会让每句在几处各有一份译文。

**决定**：
- 后端给人看的句子只用 `language.rs` 的 `msg!` / `pick!` / `Text`，中英写在同一处；`check:copy` 拦下只写中文的句子。前端需要据此分支的才另给稳定代码，不匹配句子内容。
- 语言由主窗口写入 `ui_language.json`（`language_file.rs`）。命令行次序：`--lang`、应用里选的、系统语言、中文。
- 报告与简报的导出跟随界面语言，取代「导出件固定中文」。原生壁纸、古典引文与海报仍固定中文（ADR-ARCH-581）。
- MCP 固定中文：它是给模型读的接口文字，随机器语言变会让同一工具在不同电脑上不一样。`--json` 的字段与数值不变，其中的句子随语言。

**代价**：读取英文环境下 `--json` 里句子的脚本会看到英文；切换语言前已存下的状态文字，刷新前仍是旧语言。

---

## ADR-ARCH-588 改已有价格要选从哪天算起，默认今天，旧价段沿用 `history`

**背景**：改一个型号的单价，全部历史费用立刻跟着变，界面却写历史不变（U18）。

**决定**：
- 已有核过的价格再改时，保存前选「从今天起」（默认）或「全部历史」；是否要问由后端判定（`pricing/effective_from.rs`），保存、恢复默认、导入走同一条提交路径。没核过的价没有旧价可留，首次填写用于全部历史，不问。
- 不新建格式：旧价写成价格表已有的 `history` 段，日期按用户的一天起始时刻。认识 `history` 的旧版本算出相同费用，更早的版本会把新价用于全部历史，等于它原来的行为。
- 默认表在 2026-12-25（`COMPOSED_SINCE`）之后的调价，对自定义过的型号里用户没改的字段也按日期生效；更早的调价照旧，已有自定义价的效果不变。
- 选「从今天起」时只重算今天以来的已存费用（重算意图多一个可选字段 `since`）。

**代价**：云端范围的「缓存净节省」没有逐条时间，仍按现价估算。

---

## ADR-ARCH-589 数字输入只有一份解析并回显读法，第一条预算随之打开提醒，额度用完单独说明

**背景**：预算金额写 `1.500` 会静默存成 1.5；设了预算却默认不提醒，超支时概览也看不见；额度用完只有一个 0%（U16、U17、U20）。

**决定**：
- 金额与 Token 上限只经 `parseNumberInput`：认各国千位与全角写法，两种读法都通时按千位读，并在输入框下写明将保存多少；读不懂就报错，不猜。
- 预算提醒是三态：没选过时，第一条预算打开它并就地给出关闭；存着「关」的一律当作用户的选择。概览直接列出接近或超出的预算，没有就不占地方。
- 「已用完」与恢复时间只在 `quotaDisplay.ts` 判定。同组更长的窗口用完时，较短的窗口不再预测；没到重置时间前，读数过期也仍算用完；没有重置时间写「恢复时间未知」。

**代价**：旧版默认就存「关」，与主动关闭分不开，这些用户要自己打开一次。

---

## ADR-ARCH-590 安卓额度最紧的排最前，后台读取自己续期，跨天写数据日期

**背景**：小组件在打开应用约 55 分钟后不再联网，第二天仍把昨天的数写成「今日」；额度条按固定来源顺序取舍，最紧的可能被藏起来（U21、U23）。

**决定**：
- 额度排序只有 `quotaTightestFirst` 一份，与桌面同一规则：可用百分比低的在前，再看重置早晚，再按稳定键；没有读数的排最后。取代 REQ-WIDGET-02 原先的「先按来源角色偏好」，用户 2026-12-24 同意。
- 后台读取都走前台同一个会话续期入口；续期被拒不登出。瞬时失败最多退避重试 3 次，之后回到 30 分钟周期。
- 缓存早于本期起点时写数据日期，不写「今日」；小组件与快捷磁贴用同一判断。

**代价**：零点后要等下一次重画才换字，约 30 分钟，省电时更久。

---

## ADR-ARCH-591 应用内的报告文档不靠内联样式，不放宽安全策略

**背景**：安装版里报告打印成 PDF 没有版式、每日图是空的，图表悬浮提示粘连。原因是打包时安全策略的 `style-src` 带上了 nonce，浏览器随即忽略内联样式；开发服务器没有这条策略，所以一直没发现（U13）。

**决定**：
- 不放宽策略。应用内打开的字符串 HTML 用样式表对象装样式（`adoptReportStyles`），图形用 SVG 属性画；图表提示的排版在随包样式表里。下载的 HTML 仍是内嵌样式的单文件。
- `e2e/packaged-csp.spec.ts` 在带 nonce 的策略下检查打印版式与悬浮提示。

**代价**：需要 WebKit 16.4 或更新；更旧的 macOS 上打印会报导出失败。

---

## ADR-ARCH-592 安卓动态壁纸跟随系统语言，英文界面由门禁和截图守着

**背景**：系统是英文时，动态壁纸、路由调用的说明、复盘卡的分享说明和筛选入口的 TalkBack 动作名仍是中文；18 条英文译文首尾的空格被打包去掉（ADR-ARCH-254 只写了规矩，没有东西拦），读屏和副标题里的词粘在一起；六个页签等分后，「Overview」被拆成两行；数目不分单复数，只连了一台电脑时写着「1 devices」；手机桌面被译成 desktop，和电脑混在一起。截图基线几乎全是中文，这些都没有露出来过。

**决定**：
- 动态壁纸与路由小组件一样跟随系统语言。ADR-ARCH-581、ADR-ARCH-587 说的「原生壁纸固定中文」指桌面那张，不变；每日一句仍是中文原文。
- 路由的说法只有 `RoutingSnapshots` 一份。小组件存「走哪个组、哪个网关」，不存整句，换了系统语言下一次重画就跟着换；存档版本 1 → 2，旧的一帧当没有，更新后马上重读。
- 字符串资源首尾有空白必须整句加双引号，句中不留没转义的双引号，`check:architecture` 拦。
- 名词跟着数目变的句子用 `<plurals>`，纯逻辑层走 `TextLookup.count`。门禁要求中文只写 `other`、英文写全 `one` 与 `other`，每一条的占位符都和中文一致。数目总大于 1 的句子（「近 12 周」）和 Token 数仍是普通句子。几张卡的汇总行由现成的短语拼成（`count_models`、`recordCountText`），不再各写一份整句模板。
- 月份的名字按 `*_pattern` 资源取，英文写「Jul」，不拼「Month 7」。
- 页签永远一行，放不下就横向滚动，和范围轨道共用 `V2ScrollTrack`。
- 日期选择器跟界面这会儿说的语言走：界面取到哪一套资源（`interface_language`），控件就用哪种。`docs/DESIGN.md` 的「应用日期控件统一中文」写在有英文界面之前，防的是中文界面里冒出英文控件，这一点不变。
- 口径名各有一句整的（`token_label_*`），不再用「%1$s tokens」去拼：英文会拼出「Incl. cache tokens」。放进句子中间用 `inSentence()`，单独起头用 `atLineStart()`。
- 额度的重置时间整句说完，和小组件同用 `formatQuotaBarReset`；详情与读屏里的时间写成手机所在地的时间。
- 筛选入口的动作名从资源取，收掉 ADR-ARCH-354 留下的字面量。那时一改就有五张顶栏预览起不来，原因是预览没指定语言、按英文取到「Open filters」，预览自己的检查却写死了「打开筛选」；现在检查和界面读同一条资源。
- 主要页面各录一张英文截图（`EnglishScreensScreenshotTest`），壁纸另加三张。

**代价**：截图基线多 24 张；壁纸原有的 8 张因为补了 `locale` 换了文件名。

## ADR-ARCH-593 一级导航回到侧栏，概览顺序固定，主图自己画

**背景**：顶栏两级分段把页面、快捷工具、云端状态挤在一行，窄窗口只能逐个藏掉；概览有十几张同样大的卡片，用户要自己拖着排、存布局才能把想看的放到前面。

**决定**（用户 2027-01-01 选「开工，去掉编辑布局」）：
- 一级入口回到侧栏，归成概览、额度、账目、接入、设置与云端。页面的 `Tab` 与锚点不变，分组只在 `utils/usageNavigation.ts` 定义一次。
- 不常用的动作不再占常驻按钮，统一收进「搜索或跳转」，目录只有 `components/appCommands.ts` 一份。
- 概览顺序固定，卡片布局的代码、样式与存储读取整个删除。本机已有的布局存档不读也不删，退回旧版本仍可用。
- 主图是手写 SVG（`components/overview/stageChart.ts`）：拖选要逐帧跟手，换范围、换指标、只看一项时柱子要从原来的样子过渡过去，图表库的重绘做不到随时打断。其余图仍用图表库。
- 逐桶费用由本机统计多给一项 `trendCosts`（契约 §2.1），前端不从 Token 反推费用；没有这项数据时图上照实说明。

**代价**：排过卡片的用户看到的顺序会变；云端没有逐桶费用，对应的图只能换指标看。

## ADR-ARCH-594 额度先说结论，撑不撑得到重置处处同一句

**背景**：额度页、概览和托盘都把剩余百分比摆出来，「够不够用、几点用完、该换谁」要用户自己算；预测只在额度页有一行小字，概览的标题叫「额度还能用多久」却没有回答。

**决定**（用户 2027-01-02 选「合并，接着做额度和托盘」，照样稿做）：
- 结论只由规则层给：`quotaPace.ts` 出句子、先后（`compareQuotaUrgency`）与该少用多少，`quotaHeadline.ts` 把它们拼成额度页的第一句话。概览、额度页、托盘面板不各写一份。
- 消耗线只画来源给过的：起点、现在、重置三个时刻。中间没有历史读数，连平均线，不画假的起伏；样稿里的起伏是示例数据。
- 当前剩余的颜色仍按 D4，预测的颜色只用在虚线和那句话上。
- 托盘面板高 560 → 620，放下费用走势；前端与 Rust 两处尺寸同步。
- 各处仍只在额度可信时才预测（`forecast-and-pace-v1.md`），海报、导出、壁纸照旧不含预测。

**代价**：同一来源的两个窗口从并排改成上下，页面更长；安卓还没有这句话。

## ADR-ARCH-595 账目先说花了多少，再给明细；分析收起来

**背景**：明细页的搜索、筛选、汇总各占一块，第一行记录要滚下去才看得到；会话页先是四张指标卡和五张图，最想找的「哪次会话最贵」排在最后，还默认按 Token 排；报告有跳转链接、解读开关和两组重复的数字。

**决定**（用户 2027-01-02 选「合并，接着做账目」，照样稿做）：
- 三页共用一个开头：一句结论、一行支撑的数、一个口径 ⓘ。数字只写一次。
- 会话排行默认按费用，仍记住用户的选择；没选过的用户会看到顺序变化。后端不传 `sessionSort` 时照旧按 Token 排，契约不变。
- 「更多分析」抽成 `MoreSection`，概览与会话共用一套外观、动效与记忆方式。
- 明细按天分组由前端对已读到的行做，不加查询；所以没读全的那一天不给合计，不拿半天的数冒充一天。
- 会话详情的前后翻只在当前排行里走，没有排行（从明细或报告直接打开）时不出现。

**代价**：平时看图表的用户要多点一次「更多分析」，之后会记住；会话列表按排行而不按天分组。
