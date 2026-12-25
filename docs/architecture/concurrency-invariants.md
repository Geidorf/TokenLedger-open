# 并发不变量对照表

> 用途：`cloud_sync/pipeline.rs` 是云端同步 pipeline，`cloud_session/coordinator.rs` 是登录/退出协调器，**每一刀都落在
> 并发语义上**。切分之前先把「谁保护什么、按什么顺序拿」写成表，切的时候拿它当验收依据：
> 表里任何一行在切分后说不通，就说明切错了。
>
> 更新：2026-12-23（门禁文件归 `cloud_session/gate.rs`，单飞守卫归 `cloud_sync/session.rs`）。行号会漂，以符号名为准。

## 0. 一句话总则

**跨进程的状态只经由 SQLite 文件锁串行化；进程内的状态只经由本节的四个互斥量串行化；
两者之间不嵌套持有超过一次。**

## 1. 进程内锁

| 锁 | 类型 | 保护什么 | 持有范围 | 归属 |
|---|---|---|---|---|
| `CLOUD_SYNC_SINGLEFLIGHT` | `tokio::sync::Mutex` | **一次完整的云端同步生命周期**（含 purge 与随后的聚合上传） | 整个 `sync_to_supabase` 流程；守卫是 `SyncSession` 的字段 | `cloud_sync/pipeline.rs` 定义，`cloud_sync/session.rs` 持有 |
| `CloudSessionCoordinator::commit` | `std::sync::Mutex` | 会话提交（写钥匙串 + 落盘）与代次推进 | 单次提交 | 登录/退出协调器 |
| `CloudSessionCoordinator::refresh_state` | `std::sync::Mutex` | 刷新单飞与「谁持有刷新权」 | 单次刷新 | 登录/退出协调器 |
| `PRICE_OVERRIDES_LOCK` | `std::sync::Mutex` | 价格覆盖文件的读改写（含原子替换） | 单次价格读写 | 价格域 |
| `WALLPAPER_UPDATE_LOCK` | `OnceLock<Mutex<()>>` | 壁纸更新与历史保留清理 | 单次壁纸更新 | 壁纸域 |
| `quota::alerts::EVALUATION_LOCK` | `std::sync::Mutex` | 额度提醒的一轮评估（读状态→算→写回） | 单轮评估 | 提醒域 |
| `budget::EVALUATION_LOCK` | `std::sync::Mutex` | 预算提醒的一轮评估 | 单轮评估 | 提醒域 |
| `usage_anomaly::EVALUATION_LOCK` | `std::sync::Mutex` | 用量异常提醒的一轮评估 | 单轮评估 | 提醒域 |

**三把提醒锁是分开的，不能合成一把**：额度、预算、异常互不依赖，合并只会让它们互相排队。
它们的执行骨架已收进 `alert_state::run_round(lock, …)`（`lock` 仍由各模块传入）——**合并的是实现，
不是并发度**。

### 为什么 `CLOUD_SYNC_SINGLEFLIGHT` 必须是 `tokio` 的

purge 与其后的聚合上传构成**一次逻辑上的云端变更**。用 `std::sync::Mutex` 会在 `.await`
期间持有跨线程锁；用 `tokio::sync::Mutex` 则是取消安全的，任务提前退出或 panic 也不会毒化
——注释里写明了这一点，切分时必须一起搬走，否则「取消后仍能再次同步」这条性质会悄悄消失。

## 2. 跨进程锁

| 锁文件 | 保护什么 | 超时 | 归属 |
|---|---|---|---|
| `CLOUD_SESSION_GATE_LOCK_FILE` | 「登录态是否被判定为不可用」的门禁状态与钥匙串失败纪元 | 2 秒 | `cloud_session/gate.rs` |
| `SETTINGS_LOCK_FILE` | 设置文件的读改写 | 2 秒 | `settings.rs` |
| `REMOTE_CLEAR_PENDING_LOCK_FILE` | 云端清除没做完的标记 | 2 秒 | `quota_sync_state/local_state.rs` |
| `LOCAL_STATE_LOCK_FILE` | 本机停止标记，以及它与清除标记的先后 | 2 秒 | `quota_sync_state/local_state.rs` |
| `tokenboard.scan.lock` | 账本的读源与落库、查询快照的发布与作废（桌面端与命令行都会做） | 一直等 | `cross_process_lock.rs::lock_ledger_across_processes` |

前四把的实现只有一份 `cross_process_lock.rs`，是**打开文件 + 在它上面起一个 SQLite 连接**（`busy_timeout` 即锁等待）。因此：

- 锁的语义完全由 SQLite 提供，不依赖 OS 文件锁的可移植性；
- Unix 上额外校验 `nlink == 1` 且权限 `0600`，防止符号链接替换；
- 最后一把是普通文件锁（`File::lock`）：扫描可能要几分钟，不能 2 秒就放弃；进程退出时系统自动释放。
  查询快照先拿进程内的 `query_snapshot::WRITER`，再拿它；扫描只拿它。同一进程重复获取会等自己，
  所以扫描期间不得发布快照。
- **锁的获取是阻塞的**，所以持有期间不得再去做可能阻塞很久的网络调用。

## 3. 世代与纪元（generation / epoch）

| 机制 | 作用 | 关键不变量 |
|---|---|---|
| `CloudSessionCoordinator::generation` | 每次会话变更递增，用于让旧请求失效 | 递增有五种时机：`commit`、`begin_auth_change`、退出落定、门禁持久化、`invalidate_claims`。前四种都在 `commit` 里；`invalidate_claims` 故意不持锁——它是「让在途请求立刻失效」的紧急通道，只做一次 `fetch_add`。**任何需要「读旧值再决定」的路径都必须在 `commit` 里做。** |
| `session_blocked` + `CLOUD_SESSION_GATE_NONCE_COUNTER` | 门禁状态与它的非单调编号 | 非一次性编号：跨进程写入门禁时必须带单调号，否则晚到的旧写入会覆盖新状态 |
| `keyring_read_failure` + 失败纪元 | 钥匙串读失败后不再反复弹系统授权 | 失败记录只在**成功读到一次**时清除 |
| `sign_out_attempt` / `next_sign_out_attempt` | 退出尝试编号，用来让晚到的刷新失效 | 退出入口必须**先递增编号再开始 drain** |
| `active_uses` | 正在使用会话的租约数 | 退出必须等它归零；归零后不得再新建租约 |

### 3.1 会话租约的配对（每次网络等待前后各查一次）

`CloudSessionUseLease` 的意义是「这次操作开始时那个账号，现在还是当前账号吗」。所以**每跨过一次
网络等待都要再查一次**：

```
ensure_current(app)?;      // 发送前
let res = …send().await…;
ensure_current(app)?;      // 拿到响应后
```

这条配对只有一处实现：`cloud_session/http.rs::send_with_lease(app, lease, request)`。设备 ID
迁移的四个请求与同步管线里的聚合删除都走它；原始行上传那个循环例外——它失败时会按后端 schema
逐列降级重试，所以必须自己读状态码与响应体。

**漏掉配对不会有任何测试变红**：测试里的 lease 永远有效，只有真机上「请求在飞时切了账号」才暴露。

## 4. 获取顺序（避免死锁）

实际出现的嵌套只有一条，切分后必须保持：

```
CLOUD_SESSION_COORDINATOR.commit  →  with_cloud_session_gate_lock（跨进程）
```

即：**先拿进程内提交锁，再拿跨进程门禁锁**。反过来的路径不存在，也不允许新增——一旦有人
先拿跨进程锁再回头拿 `commit`，两个进程 + 两个线程就能凑出死锁。

其余锁之间**没有任何嵌套**：`PRICE_OVERRIDES_LOCK`、`WALLPAPER_UPDATE_LOCK`、
`CLOUD_SYNC_SINGLEFLIGHT` 互不同时持有。

## 5. 切分时的验收清单

切出任何一块之前，逐条确认：

1. 该块**没有**同时持有两把锁（除了第 4 节那条既有顺序）。
2. 该块持有的 `std::sync::Mutex` 不跨越 `.await`。
3. 该块对 `generation` / `epoch` 的读写都发生在注释写明的那把锁里。
4. 跨进程门禁锁的持有区间里没有新增网络调用。
5. 单飞语义（`CLOUD_SYNC_SINGLEFLIGHT` 覆盖整个同步生命周期）在切分后仍然成立——
   即**不能出现两条都能进入同步流程的路径**。
6. 该块里每个云端请求都走 `cloud_session/http.rs::send_with_lease`（或明确说明为什么不能，例如要读响应体
   做 schema 降级），**租约前后的两次检查一次都不少**。
7. 扫源码的契约测试要跟着搬：`project_dimension_guard_tests` 断言的是「整条管线的签名列表」，
   切出一块就**往那个列表里加一个签名**，否则被搬走的那一半再也没人看（ADR-ARCH-197）。

第 5 条是最容易在切分中破掉的：把「同步前准备」搬到另一个模块后，如果准备阶段也去拿单飞，
就变成了两段式加锁，中间会漏进第二个同步。正确做法是**准备阶段留在单飞内部**。

## 6. 目前不建议切的部分

- `CloudSessionCoordinator` 本体（约 700 行）：世代、刷新单飞、退出 drain 三件事互相引用，
  拆开会产生双向依赖。它的接口已经很小（`acquire` / `commit` / `sign_out`），
  **Deletion Test 的结论是留着**：删掉这一层，复杂性会扩散到每个调用方。
- ~~`sync_to_supabase` 主体~~（**已完成**）：`SyncSession` 收掉了上下文与单飞守卫，两个阶段入口改成
  收 `&SyncSession`；第 3 步的四刀也落完——`collect_raw_sync_logs`（事务边界）、`upload_sync_logs`
  （schema 降级状态机）、`sync_history_guard::UploadHours::collect`（取小时 → 滤不完整 → 判是否等，
  三件成套）、`aggregate_sync_payloads`（纯数据变换）。主体 **380 → 276 行**，剩下的是编排：
  依次调八个阶段函数、在两个分支上决定要不要提前返回。**再往下切就该切控制流本身**，那属于产品
  语义变更，见 [`sync-session-design.md`](sync-session-design.md)。
- 唯一还留着的一点：主体里仍有两处「提前返回」的分支判断（无待办工作 / 清理了云端旧行）。合并成
  一个谓词会改变「什么时候算没事可做」，属于语义决策，不在结构治理范围。

## 7. 这份表怎么用

切分者每完成一批，回来把表里受影响的行改掉并重新核对第 5 节。**表与代码不一致就是 bug**，
而不是文档过期——这正是把它放进 `docs/architecture/` 而不是任务日志的原因。
