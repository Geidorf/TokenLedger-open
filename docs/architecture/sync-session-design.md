# `SyncSession` 契约设计

> 状态：**三步都已实施**。类型在 `cloud_sync/session.rs`（`SyncSession::begin` 是唯一构造点），
> 编排与各阶段函数在 `cloud_sync/pipeline.rs`。下文的行数与 `commands/mod.rs` 是当时的记录。
> 相关：ADR-ARCH-114（切分到并发边界就该停手）、`concurrency-invariants.md`。

## 1. 现状

云端同步管线当时还在 `commands/mod.rs` 里（10,042 行，管线约 4,000 行）；现在在 `cloud_sync/pipeline.rs`。
文件级拆分已经做过（8 个模块外迁），剩下的部分**再切就是双向依赖**，ADR-ARCH-114 已经论证过。

真正的复杂度集中在 `sync_to_supabase_locked`（约 380 行）这一个函数里，它串起六个阶段：

| # | 阶段 | 依赖的东西 |
|---|---|---|
| 1 | 拿 singleflight | `CLOUD_SYNC_SINGLEFLIGHT` |
| 2 | 拿会话与租约 | `app`、`CloudConfig`、`CloudSessionUseLease` |
| 3 | 载入本机上下文 | `db_path`、`fallback_machine`、`HistoryGuard` |
| 4 | 旧设备行迁移 | `app`、`db_path`、`config`、`session`、`lease` |
| 5 | 对等共享同步 | 同上 + `fallback_machine` |
| 6 | 网关 / 原始行上传 | 全部上面 + `prices` + 能力开关（`include_cache_write` 等） |

同一个「一次同步」的上下文，被拆成 5–7 个位置参数，在 6 个阶段之间反复传递：

```rust
device_cloud_move::move_legacy_cloud_rows(app, &db_path, &config, &session, &session_lease)
peer_shared_cloud::sync(app, &db_path, &config, &session, &lease, device)
gateway_cloud::plan(&gateway_hours, &gateway_state, &session.user_id, &fallback_machine, &|_| 0.0)
```

**这不是「参数太多」的美学问题**：`session_lease` 必须覆盖整个同步生命周期（ADR-ARCH-114），
但它现在是**逐个函数传下去**的——任何一处漏传，编译器不会报错，只会让「租约还在不在」这条
不变量在某条路径上悄悄失效。

## 2. 把「一次同步」变成值

```rust
/// 一次云端同步的完整上下文。构造它就意味着「已经拿到 singleflight 与租约」，
/// 之后所有阶段只接收 `&SyncSession`，不再各自接收 db / session / lease。
pub struct SyncSession {
    db_path: PathBuf,
    config: CloudConfig,
    session: CloudSession,
    /// 会话租约：每次网络等待后都要 `ensure_current`。
    session_lease: CloudSessionUseLease,
    fallback_machine: String,
    history_guard: HistoryGuard,
    /// 单飞守卫：持有到本次同步结束。字段顺序即析构顺序，放最后才最后释放。
    _flight: tokio::sync::MutexGuard<'static, ()>,
}
```

关键点：**`_flight` 是字段，不是参数**。这样一来

- 构造 `SyncSession` 只有一处，单飞与租约不可能只拿一个；
- 阶段函数签名里出现 `&SyncSession` 就意味着「我已经在单飞内部」；
- 忘传租约这种事在类型层面不可表达。

### 2.1 它不该包含什么

| 候选 | 为什么不放进去 |
|---|---|
| `app` | 进程级句柄，按引用传，不属于某一次同步 |
| `prices` | 同步中途会重新 `load_prices`，它不属于「一次同步的身份」，属于「这一步要用的输入」 |
| `gateway_hours` / `gateway_state` | 阶段 3 派生、阶段 6 消费的中间结果，不是上下文 |
| `include_cache_write` 等能力开关 | 由后端能力探测得出，属「传输能力」而非「同步身份」；它们是**输出**而不是输入 |
| 累计计数（`moved_count`、`shared.changed`） | 每次同步从 0 开始，是结果而非上下文 |

**判据：能被两次同步共享的东西才进 `SyncSession`。** 每次同步都重新推导的，不进。

## 3. 不变量（由类型承载，而非注释）

| 不变量 | 现在怎么保证 | 之后怎么保证 |
|---|---|---|
| 单飞覆盖整个生命周期 | 参数传到底 + 代码评审 | 守卫是字段，`SyncSession` 活着就持有 |
| 租约在每次网络等待后仍有效 | 每处手写 `lease.ensure_current(app)?` | 阶段函数只能从 `&SyncSession` 取，取不到 `app` 单独用 |
| 准备阶段在单飞内部 | 靠「函数在 locked 版本里」 | 构造点只有一个 |
| 暂停检查在拿锁之后 | 注释说明 | `background_sync_to_supabase_impl` 在构造后立刻检查，构造与检查相邻 |

## 4. 迁移顺序（每步独立可交付）

**第 1 步：只搬字段，不改签名。**（✅ 已完成）
新增 `SyncSession`，在 `sync_to_supabase_locked` 开头构造，然后把函数体里的 `app` / `db_path` /
`config` / `session` / `session_lease` / `fallback_machine` / `history_guard` 换成 `sync.xxx` 访问。
**阶段函数的签名一个都不动**，调用点传 `&sync.app, &sync.db_path, ...`。

- 收益：单飞与租约变成同一处持有，`_flight` 的字段语义立即可见；
- 风险：低。纯字段搬动，编译器全程盯着；
- 验收：`cargo test` 全绿（含 `sync_revision_tests`、`cloud_local_rows_http_tests`）。
- **完成记录**：84 处引用改为 `sync.xxx`；守卫改为字段并声明在最后；阶段函数签名零改动；
  `cargo check` / `clippy -D warnings` / `fmt --check` / `cargo test`（1731 + 5 + 243）与
  `npm run test:frontend` 335 全绿。`app` 未进结构体（进程级句柄，按引用传）。

**第 2 步：阶段函数收 `&SyncSession`。**（✅ 已完成，只做了两个阶段入口）
逐个把 `peer_shared_cloud::sync`、`device_cloud_move::move_legacy_cloud_rows`、
`gateway_cloud::plan` 的 5–6 个参数换成 `&SyncSession`。

- 收益：签名从 6 个参数降到 1 个，`&SyncSession` 出现即意味着「在单飞内」；
- 风险：中。这几个函数跨模块，需要调整可见性；`gateway_cloud::plan` 还带一个闭包参数
  （价格估算），保持原样——闭包不属于上下文；
- 验收：同上，另加 `cargo clippy --all-targets -D warnings`。
- **完成记录**：只改了 `move_legacy_cloud_rows`（5 → 2 个参数）与 `peer_shared_cloud::sync`
  （6 → 2）。**两处刻意没改**，见下面的判据。

**第 3 步：把 `sync_to_supabase_locked` 的阶段拆成独立函数。**（🟢 主体已收敛到编排：380 → 276 行）
此时每个阶段都只吃 `&SyncSession` 与它自己的输入/输出，拆分不再产生双向依赖。

- 收益：380 行降到 6 个各 40–80 行的阶段函数，`commands/mod.rs` 才能继续瘦；
- 风险：中高。这一步才真正改变控制流，必须**在第 1、2 步合入并观察一段时间之后**再做。
- **第一刀（熵治理 188）**：`collect_raw_sync_logs(app, sync, gateway_hours, gateway_deferred)`
  切出「一个 Immediate 事务里做完快照检查 + 读行 + 登记发送 + 带租约提交」这一段（73 行），
  主体 532 → 437 行。切点选它的理由是**它内部三件事必须同一个事务**，边界由语义给出而不是由行数。
- **第二刀（熵治理 189）**：`upload_sync_logs(app, sync, client, url, sync_logs)`（81 行），
  主体 437 → **366 行**。切点同样由语义给出：三层「云端 schema 缺列就摘掉该列整批重试」的降级
  逻辑与它的重试循环是**同一个状态机**，拆开就得把降级标记传出去。
- **第三刀（熵治理 196）**：`sync_history_guard::UploadHours::collect(&sync)`。切出去的是
  「取网关小时 → 丢掉不完整的小时 → 判断要不要等 Codex 重建」这三行**写成两遍**的代码
  （清库前、清库后各一次，变量名都一样）。这不是省行数：三步的顺序是语义的一部分，漏掉中间
  那一步会把合并后的半份数据推上去，而没有任何测试会变红。
- **第四刀（熵治理 197）**：`aggregate_sync_payloads(...)`（约 105 行），主体 340 → **276 行**。
  切点是「原始行 → 按小时的上传主体」这段**纯数据变换**：分组、累加、算费用、拼 payload，
  与事务、租约、云调用都不相干。顺带把 `format!("agg_{}_{}_{}_{}")` 换成 `Bucket::unique_key()`
  ——那是同一份拼法的第三份副本。
- **契约测试跟着搬**：`project_dimension_guard_tests` 原来只在主体函数里找
  `obj.remove("raw_ids")`；代码搬走后改成扫「管线里的函数」的拼接，下次拆分不会再让它失效。
  第四刀之后 payload 键集合的断言改扫 `aggregate_sync_payloads`，并把它加进那个拼接列表。

**阶段性结论**：`sync_to_supabase_locked` 380 → **276 行**，剩下的主体是「编排」——依次调八个
阶段函数、在两个分支上决定要不要提前返回。再往下切就该切控制流本身了，那属于产品语义变更
（比如「提前返回的条件要不要合并成一个谓词」），不在结构治理范围内。

### 4.1 哪些函数不该收 `&SyncSession`

`gateway_cloud::plan` 与 `move_one` 这类**叶子函数保持显式数据参数**。

`gateway_cloud::plan(hours, state, user_id, machine, 价格闭包)` 是纯规划器：正因为它只吃数据
才好测。让它依赖 `SyncSession`（内含 `MutexGuard<'static>`）会把并发上下文拖进规划和它的
测试里——`SyncSession` 在测试里根本构造不出来。

判据：**阶段入口收上下文（它证明「我在单飞内」），叶子函数收数据（它证明「我可以单测」）。**

这一条修正了本文早先「把四个域的上传都改成接收 `&SyncSession`」的说法——那是过度统一。

## 5. Deletion Test

**问：删掉 `SyncSession` 这一层，复杂性会消失还是扩散？**

- 删掉它：`sync_to_supabase_locked` 仍是 380 行，参数仍在 6 个函数间传递，租约漏传的风险
  原样存在。**复杂性不消失，只是继续散落**。
- 保留它：新增一个 struct 与一个构造点，换掉 6 处参数列表。

结论：**这一层值得留**。它的价值不是「少写几个参数」，而是把「一次同步」这件事变成
**可以在类型层面谈论的东西**——这正是 ADR-ARCH-114 说的「继续要靠抽象重构」。

## 6. 非目标

- **不拆 `CloudSessionCoordinator`**：ADR-ARCH-114 已经论证拆开即双向依赖、接口已足够小。
- **不改 RPC 契约**：`sync_to_supabase` 命令的对外形状不变，前端零改动。
- **不合并 `sync_to_supabase_impl` 与 `background_sync_to_supabase_impl`**：两者的差别
  （是否检查暂停、是否 `nudge`）是真实语义，合并会需要传一个布尔开关——那是把语义差异
  藏进参数。

## 7. 开工前要确认的事

1. `SyncSession` 的生命周期跨 `await`，`tokio::sync::MutexGuard` 是 `Send` 的，但**不能**
   被 `tokio::spawn` 到别的任务——现有实现也要求这样，迁移不引入新约束。
2. ~~`HistoryGuard` 需要可变借用~~ **已核实：不需要。** 读代码后确认
   `retain_complete_hours(&self, hours: &mut ...)` 收的是 `&self`——它改的是**参数**
   （网关小时表），不是自己；`deferred_hours` / `allows` / `pending` / `warning` 也都是
   `&self`。`HistoryGuard` 载入后即不可变，所以放进 `SyncSession` 用 `&` 访问即可，
   第 1 步不会被借用检查挡住。
3. `commands/mod.rs` 的现有测试有 8 个内联模块已外迁到 `commands/tests/`，迁移时留意
   `#[path]` 引用是否受影响。
