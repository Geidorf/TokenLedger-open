# 命令行工具 tokenledger-cli

`tokenledger-cli` 在终端里查看 TokenLedger 记下的用量、额度、预算与本机网关，也能触发扫描和导出账本。它和桌面端是同一个 Rust 核心库编出来的另一个可执行文件，读同一个数据目录，所有数字都走桌面端同一套计算：

| 命令 | 数字从哪来 |
|---|---|
| `usage` | 本机看板统计（Stats v2，与看板、托盘、预算同口径，见 [dashboard-stats-v2](contracts/dashboard-stats-v2.md)） |
| `quota` | 桌面端已保存的本机额度快照（见 [quota-provider-v1](contracts/quota-provider-v1.md)） |
| `budget` | 预算页的同一次评估 |
| `gateway` | 本机网关的配置文件与用量账本 |
| `scan` | 桌面端同一个扫描器 |
| `export` | 与桌面「导出 CSV」同一份列、同一批行与逐行估价 |

额度查询只读已授权来源写在本机的文件，沿用原观测时间，不启动进程、不联网：桌面端读额度时保存的快照，以及 Claude 状态栏脚本每次写下的最新读数，同一窗口取观测时间较新的。关掉 Claude 来源后两份都不读。没有可读的额度时请先启动桌面端并刷新额度。扫描只入本机账本，新记录由桌面端下一轮同步带上。

## 构建与安装

桌面安装包已经带上它：Tauri 打包时会把 crate 里的所有可执行文件一起装进去，不用另外配置。装好后位置如下（不会自动加进 `PATH`，需要时自己加或建链接）：

| 安装包 | 位置 |
|---|---|
| Linux deb | `/usr/bin/tokenledger-cli`（已在 `PATH`） |
| Windows NSIS / MSI | 安装目录里与 `tokenledger.exe` 同级的 `tokenledger-cli.exe` |
| macOS DMG | `TokenLedger.app/Contents/MacOS/tokenledger-cli`，可 `ln -s` 到 `/usr/local/bin` |

Linux deb 已在本地打包核对过；Windows 与 macOS 按同一套打包规则，待验收工位装机确认。

单独构建：

```sh
# 在仓库根目录
mkdir -p dist   # 编译期校验 frontendDist，空目录即可
cargo build --release --manifest-path src-tauri/Cargo.toml --bin tokenledger-cli
# 产物：src-tauri/target/release/tokenledger-cli（Windows 为 tokenledger-cli.exe）
```

把它放进 `PATH` 即可，例如 `~/.local/bin`。名字太长可以自己起别名：`alias tl=tokenledger-cli`。

Linux 编译需要和桌面端相同的系统库（`libwebkit2gtk-4.1-dev`、`libgtk-3-dev` 等），因为它链接同一个核心库。

## 用法

```text
tokenledger-cli <命令> [选项] [--json]
```

| 命令 | 说明 |
|---|---|
| `usage [范围] [--by agent\|model\|account] [--agent 名] [--model 名]` | 用量合计，默认今日；`--by` 拆分，`--agent`/`--model` 可重复用来筛选，见「筛选名」 |
| `quota` | 各额度来源的窗口、剩余与重置时间 |
| `budget` | 启用中的预算：已用、上限、比例与状态 |
| `gateway [--limit N]` | 网关是否在运行、供应商与路由组数量、最近 N 条（默认 10，最多 500）经网关的请求与实际路由 |
| `scan` | 立即扫描本机各 Agent 的日志入库，并更新查询用的统计快照；没开过桌面端的机器也可以只用它 |
| `export [范围] [--format csv\|json] [--output 文件]` | 导出账本，默认整本、CSV、写到标准输出 |
| `status [--no-quota]` | 一行摘要，给状态栏插件用 |
| `mcp` | 以 stdio 运行只读 MCP 服务，给 Claude Code、Codex 等 Agent 调用，见 [MCP 文档](mcp.md) |
| `help`、`version` | 帮助与版本 |

范围：`today`、`week`、`month`、`year`、`all`，或 `--from YYYY-MM-DD --to YYYY-MM-DD`（本地日期闭区间）。周从周一开始；`today` 与 `week` 从桌面设置的「每天的起始时刻」算起，都与看板一致。

筛选名：`--agent` 写原名（`claude`）或表格里的显示名（`Qwen Code`）都行，`--model` 写原名，都不分大小写；JSON 的 `filters` 里回的是账本里的原名。用过、但这段时间没有记录的名字得到 0；账本里从没出现过的名字报错（退出码 1），并列出已有的。

语言：任何位置加 `--lang zh` 或 `--lang en` 指定这一次的语言；不写时用应用里选的界面语言；应用没记过语言时看系统的 `LC_ALL`、`LC_MESSAGES`、`LANG`，都认不出按中文。语言只影响给人看的文字，包括 `--json` 里的 `error`、`message`、`snapshotMessage` 这几句；字段名、代码与数值不变，脚本请按字段判断，不要匹配句子。`mcp` 不看语言，见 [MCP 文档](mcp.md)。

数据目录与桌面端相同；环境变量 `TOKENLEDGER_APPDATA` 可指向别的目录（例如测试数据）。

退出码：`0` 成功，`1` 执行失败（`--json` 时标准输出另有 `{"schemaVersion":1,"error":"…"}`），`2` 参数错误。

### 例子

```sh
tokenledger-cli scan && tokenledger-cli usage week --by agent   # 不开桌面端也能查
tokenledger-cli usage month --by model --json | jq '.breakdown.rows[0]'
tokenledger-cli export --from 2026-10-01 --to 2026-10-31 --format csv --output october.csv
tokenledger-cli status            # 今日 1.23M · ≈$4.56 | 预算 82% | Codex 5h 余 37%
```

### 数字的写法

表格与 `status` 的一行摘要和桌面界面写法相同：Token 写成 `1.2K`、`1.23M`、`1.00B`，次数带千分位，预估费用写成 `≈$3.20`、不到一分钱写 `<$0.01`、算不出来写「不可得」，额度剩余取整数。这些文字会随界面调整；脚本请用 `--json`，其中的数值字段是未舍入的原始数值。

### 状态栏插件

`status` 输出一行：今日 Token 与预估费用；有启用的预算时加上比例最高的一项；有可用额度时加上最紧的窗口，与托盘显示的是同一条：只看没过期、还没到重置时间的百分比窗口，剩余最少的优先，相同时取先重置的；公司额度来源只看「今日」和「本月」。额度全部过期时写明最后一次读到的值与时间，如 `Claude 5 小时额度 未知（12-24 00:29 读到余 2%）`。只读本机文件，不会变慢；不想看额度时加 `--no-quota`。过了日界线而数据还停在昨天时，今日写成 `今日 未知（数据到 12-24 23:55）`，不写 0。需要自己排版时用 `status --json`。

## 与桌面端同时运行

- 用量、预算、状态和导出读取统计快照，桌面退出后仍可读取最后一份。桌面端在启动、手动刷新、过日界线时以及运行期间约每 5 分钟发布一次；`scan` 扫完也发布一次，所以扫完马上就能查到。实际时间还受扫描、休眠和磁盘影响。快照时间表示复制时间，源记录的新鲜度取决于最近一次扫描或同步。超过 15 分钟时用量、预算和状态标记过期并提示刷新。快照早于所查周期的起点时（例如关着桌面过了零点再查今日），这段用量没人记过，数字输出 `null`、文字写「数据到 …」，也算过期。快照缺失、损坏或格式不兼容时请启动桌面端，或运行 `scan`。显式指定 `export --output` 时写入导出目标。
- 快照保存在本机应用数据目录，发布者以同目录临时文件构建、同步后原子替换。只复制统计和导出所需的用量元数据，凭据与采样正文留在各自的存储中。Unix 快照权限为 `0600`，Windows 继承应用数据目录的权限。查询使用独立只读快照，SQLite 临时计算在内存中完成。
- 同一份快照包含主账本行和网关会计账本的统计数据，用量、预算和状态沿用桌面统计的跨账本去重。网关账号分组也来自这份快照。导出的行与看板相同，含网关记录、不重复计。
- `scan` 与桌面端的后台扫描可能同时进行。写入走同一个 SQLite 文件的事务，记录按唯一键去重，所以不会重复计数（`src-tauri/tests/cli_concurrent_scan.rs` 用多个真实进程同时扫描验证）；桌面端界面在它下一次刷新时显示新记录。桌面端与命令行的扫描还共用一把跨进程文件锁（数据目录里的 `tokenboard.scan.lock`），同一时刻只有一个进程在读源和落库，流式更新中的记录不会被另一个进程读到的旧快照覆盖。发布快照、清理旧数据也用这把锁，后发布的一定读到更新的账本，清理掉的记录不会被另一个进程重新发布出来。还没有账本时（桌面端从没启动过）两个进程同时首次建库，其中一个可能报 `database is locked`，重跑即可。
- `gateway` 判断「运行中」只请求本机网关的 `/health`（不需要 token）。路由决策的详细过程只存在桌面端进程内存里，命令行看到的是账本里每条请求最终走到的 `供应商/模型`。

## JSON 字段（schemaVersion 1）

所有 `--json` 输出都是一个对象（`export` 写标准输出时除外，见下），带 `schemaVersion` 与 `command`。只做向后兼容的新增，改名或删字段会升 `schemaVersion`。

**数字缺失的约定**：价格不可得的费用、来源无法证明的读写缓存拆分、不可用的账号维度都输出 `null` 或不输出，不会补 0，与看板契约一致。

**数据新旧**：`usage`、`budget`、`status` 都带这两个字段，脚本应先看 `snapshot.stale`。

| 字段 | 含义 |
|---|---|
| `snapshot.capturedAt` | 数据截止时间（RFC 3339） |
| `snapshot.stale` | 超过 15 分钟，或早于所查周期的起点 |
| `snapshot.coversPeriod` | `false` 表示快照早于所查周期的起点，这段用量未知：合计各项为 `null`，拆分 `available: false`；`budget` 里只要有一条预算的周期未知就是 `false`。没有启用预算时 `budget` 不带这一项 |
| `snapshotMessage` | 给人看的一句话 |

`coversPeriod` 是后加的字段；原来就按「数字可能是 `null`」处理的脚本不用改。

### usage

```json
{
  "schemaVersion": 1, "command": "usage",
  "range": "week", "timezone": "Asia/Shanghai", "generatedAt": "2026-10-24T12:00:00+08:00",
  "snapshot": { "capturedAt": "2026-10-24T03:58:00Z", "stale": false, "coversPeriod": true }, "snapshotMessage": "…",
  "start": "2026-10-01", "end": "2026-10-07",
  "filters": { "agents": ["codex"], "models": [] },
  "summary": {
    "totalTokens": 0, "inputTokens": 0, "outputTokens": 0, "cachedTokens": 0,
    "cacheReadTokens": 0, "cacheWriteTokens": 0,
    "totalCost": 0.0, "totalRequests": 0
  },
  "breakdown": {
    "by": "agent", "available": true,
    "rows": [{ "id": "codex", "name": "Codex", "totalTokens": 0, "inputTokens": 0, "outputTokens": 0, "cachedTokens": 0, "cost": 0.0, "requests": 0 }]
  }
}
```

- `start`/`end` 只在 `--from/--to` 时出现；`filters` 只在筛选时出现；`breakdown` 只在 `--by` 时出现。
- `totalTokens` 是有效 Token（输入 + 输出），缓存单列。
- `breakdown.rows` 按 `totalTokens` 从大到小。`by: "account"` 时账号来自本机网关账本，没有网关记录时 `available: false`、`rows: []`；快照早于所查周期时三种拆分都是这样；扫描记录没有账号，所以各账号合计可以小于 `summary`。

### quota

`{ "schemaVersion": 1, "command": "quota", "providers": [ … ] }`，`providers` 每项就是额度契约里的 envelope（`providerId`、`displayName`、`status`、`windows[]` 等），原样输出。没有来源或读数全部过期时另有 `message`，写明原因与最后一次读到的值。

### budget

`{ "schemaVersion": 1, "command": "budget", "generatedAt": "…", "snapshot": { … }, "snapshotMessage": "…", "statuses": [ … ] }`。每项：`ruleId`、`periodStart`、`used`、`limit`、`percent`、`level`（`ok` / `warn` / `over` / `unavailable`），`unavailable` 时 `used` 与 `percent` 为 `null`；以及规则本身的 `period`、`metric`、`scopeKind`、`scopeId`、`warnPercent`。

### gateway

```json
{
  "schemaVersion": 1, "command": "gateway",
  "modelAccessEnabled": true, "running": true, "port": 3462, "baseUrl": "http://127.0.0.1:3462/v1",
  "providerCount": 2, "enabledProviderCount": 2, "routingGroupCount": 1, "configError": null,
  "recent": [{
    "ts": "…", "agent": "codex", "provider": "…", "model": "group/fast", "upstreamModel": "…",
    "group": "fast", "member": "provider/model", "status": 200, "ok": true, "latencyMs": 812,
    "inputTokens": 0, "outputTokens": 0, "cacheReadTokens": 0, "cacheWriteTokens": 0
  }]
}
```

`recent` 从新到旧，不含会话 ID、错误正文与上游地址。

### scan

`{ "schemaVersion": 1, "command": "scan", "inserted": 12, "message": "…", "codexRebuildDeferred": false, "discoveredPriceModels": [], "snapshotPublished": true, "snapshotError": null }`

`snapshotPublished: false` 时记录已经入库、退出码仍是 0，只是查询用的快照没更新，`snapshotError` 写明原因；再运行一次 `scan` 即可。

### export

不带 `--output` 时，标准输出就是导出内容本身：CSV 带表头；JSON 是数组，每项的键与 CSV 表头相同。不可得的值 CSV 写空、JSON 写 `null`。CSV 对以 `=`、`+`、`-`、`@` 开头的单元格加 `'` 防公式注入，JSON 保留原值。写到文件的 CSV 带 BOM，方便 Excel 直接打开；标准输出不带，免得脚本读到的第一个列名多出不可见字符。

| 列 | 含义 |
|---|---|
| `id`、`unique_key`、`sync_status`、`cloud_user_id`、`synced_at` | 账本内部标识；网关记录的 `id` 为负，后四项为空 |
| `tool`、`model`、`session_id`、`machine_id` | 工具、模型、会话、设备 |
| `input_tokens`、`output_tokens`、`cached_tokens`、`cache_write_tokens` | Token；缓存是读写合计，`cache_write_tokens` 是其中的写入，来源没说清读写各多少时留空，不写 0 |
| `cache_read_tokens`、`cache_hit_rate` | 只在读写拆分可证明时有值 |
| `timestamp`、`timezone` | 当地时间 `YYYY-MM-DD HH:MM:SS` 与它的时区，如 `UTC+08:00` |
| `estimated_cost_usd` | 预估费用，相加等于看板 |
| `reported_cost_usd` | 来源自己报的费用，多数工具没有 |
| `provider`、`source` | 账号与来源（`scan`、`gateway` 等） |
| `granularity`、`requests` | 一行代表什么、多少次；本机恒为 `request` 与 1，桌面导出的云端明细是 `hour` |
| `usage_estimated` | Token 用量是否为约数 |
| `latency_ms`、`output_tokens_per_sec`、`context_*_bytes` | 只有网关记录才有的耗时、速度与上下文构成 |

`reported_cost_usd` 原名 `cost_usd`，位置没变，读旧列名的脚本要改。导出的行与看板相同：经网关的请求也在内，同一次请求不会算两遍。

带 `--output` 时写文件，标准输出是 `{ "schemaVersion": 1, "command": "export", "path": "…", "records": 3 }`（`--json`）或一行提示。

### status

`{ "schemaVersion": 1, "command": "status", "text": "今日 … | 预算 … | …", "today": { 同 usage.summary }, "snapshot": { … }, "snapshotMessage": "…", "budget": { 同 budget.statuses 的一项 } | null, "budgetUnknown": 0, "quota": { "provider", "window", "remainingPercent", "resetsAt" } | null, "quotaExpired": [ … ], "quotaMessage": "…" | null }`

- `budgetUnknown`：启用了但现在数不出用量的预算条数。`budget: null` 且它为 0 才是「没设预算」。
- `quota: null` 表示现在剩多少未知，不是充足。`quotaExpired` 列出没有新鲜读数的来源最后一次读到的窗口：`provider`、`window`、`remainingPercent`、`resetsAt`、`observedAt`。`quotaMessage` 是同一件事的一句话。
