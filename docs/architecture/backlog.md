# 结构优化任务池

> 更新：2026-12-24 ｜ 先看这张表就够：每行一件事、一个建议。证据在后面，按编号查。
> 只登记**还没做、需要产品或维护者拍板**的事；做完或定了就删掉，长期规则进 `decisions.md`，做过的在 [`history.md`](history.md)。
> 编号不重排，删掉的号不再用。能从仓库算出来的数字看 [`README.md`](README.md)「当前状态」列的命令。

## 人工待拍板清单

| 编号 | 问题 | 不改会怎样 | 建议 |
|---|---|---|---|
| **22. (云端迁移)** | 几处旧账要新迁移才能改，会动线上数据库 | 直传变慢、多余的写入开销 | **分两次**：先做不影响任何旧客户端的三件，再等旧客户端升级后删旧接口 |

已定、还在做：**0. (敏感词)** 先清文档与不落盘的标识；落盘、落库的名字用「新名字 + 两边都写」过渡。

## 证据

### (云端迁移) 一次迁移要做的事

都不改 RPC 签名；先部署迁移，再发客户端。

1. **直传触发器**：`prefer_direct_usage_v1` 每写一行就按 `left(timestamp, 10)` 找当天的代传行，用不上 `(user_id, machine_id, timestamp)`
   索引。改成 `timestamp >= 当天 and timestamp < 次日` 后，在有 2 万行代传数据时每 500 行从 4.3 秒降到 0.14 秒（本轮治理在本地库实测，部署前要重测）。
2. **v2 的 `stale`**：v2 直接读 `token_logs`，却仍写物化视图的刷新代次。桌面与安卓已经不看它（ADR-ARCH-576），用户不受影响；
   服务端改成固定 `false` 后，等旧客户端都升级了，再删客户端那一步。
3. **共享用量的缓存写入来源**：代传 RPC 要求 `cache_write_tokens` 非空，来源没给时只能写 0，看不出「没有」与「不知道」。补一个「已知」标记，沿用 `cache_write_known`。
4. **下线物化视图与 v1 RPC**：五张物化视图、`sync_state`、`request_refresh` 只服务 v1；桌面与安卓在 v2 缺失时才退回 v1。
   先确认没有旧客户端还在用，再删函数、视图和客户端的退路。
5. **不带时区的旧签名重试**：`cloud_stats/queries.rs` 在 v1 也缺签名时，去掉时区参数再试一次；迁移链里的 v1 从第一份起就带时区，这次重试不会成功。随第 4 步一起删。
6. **多余索引**：`token_logs_user_time_idx`、`_user_machine_idx`、`_user_tool_idx`、`_user_tool_model_idx` 都是后加的 `*_time_id_idx` 的前缀；
   `token_logs_date_idx` 不带用户，客户端查询用不上。删前看线上 `pg_stat_user_indexes`。

### (敏感词) 公开仓库红线的存量

`--tree-ratchet` 只锁总数；「删一处、在别处加一处」由 `--range` 按提交差异拦。存量分三类，清理代价差别很大：

| 位置（2026-12-23 实测） | 占比 | 清理代价 |
|---|---|---|
| Rust 与前端的标识符、界面文案、测试 | 近九成，Rust 最多 | 改标识符，测试跟着改；其中设置字段名写在用户的设置文件里，改名要兼容旧文件 |
| 文档 | 约一成 | 改措辞即可，低风险 |
| Supabase 迁移文件名与 `reason_codes` 取值 | 少量 | **动已落库的数据**：迁移文件名不可改，取值要新增枚举并回填 |

用户已定：先清文档与不落盘的标识符，设置字段名与数据库取值用「新增中性取值 + 双写兼容」过渡。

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

## 已知不稳定用例（不是回归）

| 用例 | 现象 | 判定 |
|---|---|---|
| `gateway::server::tests::real_http_ingress_timeout_and_admission_are_bounded` | 全量并行跑 Rust 测试时偶发失败（真实 HTTP 超时/准入），单独跑与重跑均通过 | 用例会占满进程级的 `REQUEST_SLOTS`，与同时起网关的用例互相干扰；门禁因此固定 `--test-threads=1`，并行全量复跑两次未复现 |
| `android:screenshot` 的 `LowPowerDisplayAmbientPulse*`（`AmbientPulse` 预览） | 偶发像素差异（106 px / 20 行或更大），同一提交连跑两次全套 `--rerun-tasks` 均通过 | **动画类预览**：脉冲相位与动画进度跟真实时钟走，layoutlib 渲染不稳定。遇到时先 `--rerun-tasks` 复跑一次确认；不要为它改业务代码 |

**遇到时的处理**：先 `cargo test <name>` 单跑；通过即记为抖动，不要为它改业务代码。
若要根治，需要把该用例的时间断言改成可控时钟或更大的容差——那是独立任务。

## 待平台验收

真机与模拟器上的 instrumented 交互用例（焦点归还、切页滚动复位、选择组无障碍状态）、macOS 窗口与锁屏行为、
需要 Docker 的 Supabase SQL 回归，本机默认都跑不了，改到相关代码时要在具备条件的机器上补跑。
