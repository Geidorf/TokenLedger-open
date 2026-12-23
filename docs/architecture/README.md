# 架构治理材料

本目录是**工程结构本身**的事实源，与 `docs/DESIGN.md`（技术设计与跨端约束）分工如下：

| 问题 | 看哪里 |
|---|---|
| 某个功能怎么实现、跨端如何一致 | `docs/DESIGN.md`、`docs/contracts/**` |
| 模块怎么分层、谁拥有什么、依赖允许朝哪个方向 | 本目录 `architecture-map.md` |
| 已经做过的结构决策与代价 | 本目录 `decisions.md`（`ADR-ARCH-NNN`） |
| 还没做完的结构债、优先级、为什么排队 | 本目录 `backlog.md` |
| 哪些结构约束已经机器化 | `scripts/check-architecture.mjs`（`npm run check:architecture`） |
| 某条判据为什么存在、同一判断以前在哪出现过 | `decisions.md` 索引里的「同一判断的多处实例」表 |
| 每个判据脚本由谁触发、有没有配套测试 | `scripts.md`（唯一脚本索引，判据双向核对） |

## 与 PROJECT.md 的关系

`docs/PROJECT.md` §7 的 `ADR-NNN` 记录**产品与平台**决策（契约、平台边界、发布门槛）。
`ADR-ARCH-NNN` 只记录**代码结构**决策：分层方向、模块所有权、去重与删除。
两者编号不互相占用；发生冲突时以 PRODUCT 侧的契约为准，结构决策不得改变统计口径。

## 维护方式

- 每完成一批结构调整，更新 `architecture-map.md` 里受影响的层与所有权；做了什么、怎么验证写进提交说明。
- 只有以后也要遵守的规则才在 `decisions.md` 追加一条 `ADR-ARCH-NNN`（只追加，不改写历史结论）。
- `backlog.md` 里每项都要写清「为什么现在不做」，避免下一轮重复论证。
- 结构约束一旦确立，就把它变成 `scripts/check-architecture.mjs` 里的判据；
  只写在文档里的约定会退化。

## 汇报节奏（自定）

本项治理是长期任务，为避免「每批都打扰」与「静默跑很久」两种极端，约定：

| 时机 | 汇报内容 |
|---|---|
| 每完成 **5 个批次**（即 5 个独立 commit） | 一次结构化进度：完成了什么类别、门禁数字、还剩什么 |
| 遇到**需要拍板**的事（产品/设计决策、破坏性迁移） | 立即汇报，并继续做不受影响的工作 |
| 遇到**外部阻塞**（在途分支占用、工具链缺失） | 立即汇报，并转做其它可推进批次 |
| 一个**阶段收敛**（例如某文件跌破阈值、某类重复清零） | 汇报该阶段的收敛证据 |

平时不逐批打扰；每个批次的结论与证据写在对应提交说明里，还要拍板的事进 `backlog.md`。

## 当前状态

日常改动守住下面的不变量和机器判据即可；还没做的事在 `backlog.md`。
本页不抄能从仓库算出来的数字：抄一份就要跟着每次改动手工同步，对不上时门禁变红，但代码并没有错。
要看当前值，直接跑：

| 想知道 | 命令 |
|---|---|
| 分层、依赖环、清单登记等结构判据是否全过，以及判据条数 | `npm run check:architecture` |
| 还有多少硬编码文案（按文件） | `npm run check:copy`；基线在 `hardcoded-copy-baseline.json` 与 `android-copy-baseline.json` |
| 公开仓库红线的存量 | `npm run check:sensitive`；基线在 `sensitive-terms-baseline.json` |
| 有没有多余导出、死样式类 | `npm run check:exports` |
| 有效 Token 的加法有没有写到 `src/types.ts` 以外 | `npm run check:tokens` |
| 门禁有哪些步骤、各属哪个分组 | `node scripts/run-checks.mjs --list` |
| 最大的源文件 | `git ls-files 'src/**' 'src-tauri/src/**' 'apps/android/**/*.kt' \| xargs wc -l \| sort -n \| tail` |
| 结构决策有多少条 | `grep -c '^## ADR-ARCH-' docs/architecture/decisions.md` |

需要外部条件的门禁不在本机默认范围：Tauri 发布构建、Supabase 容器回归、Playwright、安卓截图与真机，见 `scripts.md` 与 `backlog.md`。

**已经稳定的不变量**（改动时不要破坏）：

1. 统计口径：有效 Token = 输入 + 输出，缓存读写单列（`docs/PROJECT.md` 与 scanner 为准）。
2. 跨端契约：`StatsData` / `quota-provider-v1` 的字段在 React、Rust、Supabase、Kotlin 同步演进。
3. 依赖方向：`utils` 不含 React；生产代码不引用 `prototypes/`；模块无环（判据 1–5 守）。
4. 状态与配置：新状态文件与新环境变量必须同时登记进两份权威清单，否则门禁失败。
5. 测试卫生：判据必须有配套测试（缺测试要在 `scripts.md` 逐条说明原因）。

## 目录

| 文件 | 内容 |
|---|---|
| `architecture-map.md` | 分层、模块边界、门禁判据一览 |
| `decisions.md` | 架构决策记录（ADR-ARCH-###） |
| `backlog.md` | 待拍板事项与证据、已知不稳定用例、暂不做的规模问题、待平台验收 |
| `environment.md` | **环境变量与目录约定的唯一权威清单**（判据双向核对） |
| `state-files.md` | **持久化文件与状态所有权**（哪些文件、谁写、是否跨进程锁；判据双向核对） |
| `scripts.md` | **开发脚本索引**（每个 Node 脚本做什么、由谁触发；判据双向核对） |
| `history.md` | **已完成项的留档**（做过什么、为什么；开放事项在 `backlog.md`） |
| `concurrency-invariants.md` | **锁、世代与获取顺序的对照表**（切分云端同步与登录协调器前必须先读） |
| `sync-session-design.md` | **`SyncSession` 契约设计草案**：把「一次同步」变成值，分三步迁移（未实施） |
| `android-split-plan.md` | 安卓剩余三个大文件的拆分方案（同包切分、调用点 0 改动、不可拆清单） |
