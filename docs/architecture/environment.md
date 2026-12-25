# 环境变量与目录约定

本文件是**唯一权威清单**：应用读哪些环境变量、每个是谁的约定、哪些只给测试用。
新增或删除一个 `env::var` / `env::var_os` / `env_dir` 读取点，必须同步改这里——
`npm run check:architecture` 会比对代码与本节清单，漏改即失败。

分四类，判断标准只有一条：**这个变量是用户可配的、外部工具自己的约定、只在测试里出现，还是 cargo 在编译期注入的。**

## 1. 用户可配（我们拥有的开关）

| 变量 | 作用 |
|---|---|
| `TOKENLEDGER_APPDATA` | 覆盖数据目录位置（默认用系统 AppData/XDG 路径）。测试与便携部署用。 |
| `TOKENLEDGER_CODEX_BIN` | 指定 Codex 可执行文件路径，跳过 PATH 与打包布局探测。 |
| `TOKENLEDGER_FALLBACK_CLI_BIN` | 指定兜底状态栏 CLI 的路径。 |
| `TOKENLEDGER_CODEXBAR_BIN` | 上一项的旧名，只在新名没设时读取。 |
| `TOKENLEDGER_ANTIGRAVITY_CLI_BIN` | 指定 Antigravity CLI（`agy`）路径。 |
| `TOKENLEDGER_LOG` | 日志级别：`trace` / `debug` / `info` / `warn` / `error` / `off`，默认 `warn`。只在排查时临时抬高，不写进设置页——日志落盘量大，不该成为一个「点了就忘」的开关。 |
| `CODEX_HOME` | Codex 自己的会话目录约定；我们只读，用于本地额度与会话扫描。 |
| `CLAUDE_CONFIG_DIR` | Claude Code 的配置目录约定；只读。 |

`TOKENLEDGER_API_KEY` 与 `TOKENLEDGER_PRICE_DRY_RUN_FILE` 属于 CLI 子命令的输入（见 `docs/cli.md`），
不参与桌面端启动。

## 2. 外部工具自己的目录约定（我们只读，不创建、不改写）

TokenLedger 的原则是**按各工具自己的约定找数据**，不发明新位置，也不做跨工具推断。

| 变量 | 归属 |
|---|---|
| `APPDATA` / `LOCALAPPDATA` / `ProgramFiles` / `SystemRoot` / `ComSpec` / `USERPROFILE` | Windows 系统目录（后者是 POSIX 一致的用户主目录变量，Windows 上也常被设置） |
| `HOME` / `PATH` / `APPIMAGE` | 通用：主目录、可执行搜索路径、AppImage 运行信息 |
| `LC_ALL` / `LC_MESSAGES` / `LANG` | 系统语言。只有命令行读，且只在没写 `--lang`、应用也没记下界面语言时用 |
| `XDG_CONFIG_HOME` / `XDG_DATA_HOME` / `XDG_CACHE_HOME` / `XDG_STATE_HOME` | XDG 目录规范 |
| `COPILOT_HOME` | GitHub Copilot CLI 会话 |
| `CRUSH_GLOBAL_CONFIG` | Crush 配置 |
| `GEMINI_CLI_HOME` | Gemini CLI 会话 |
| `GOOSE_PATH_ROOT` | Goose 数据根 |
| `KIMI_CODE_HOME` | Kimi Code 会话 |
| `MAVIS_DATA_DIR` | Mavis 数据目录 |
| `MINIMAX_DATA_DIR` | MiniMax 数据目录 |
| `OPENCODE_CONFIG` | OpenCode 配置 |
| `PI_CONFIG_DIR` / `PI_CODING_AGENT_DIR` / `PI_CODING_AGENT_SESSION_DIR` | Pi 代理的配置与会话目录 |
| `QWEN_HOME` / `QWEN_RUNTIME_DIR` | Qwen Code 会话与运行时 |

## 3. 测试与诊断开关（生产构建里不存在对应行为）

这些变量只在测试、基准或诊断用例里读取；它们不出现在用户文档里，也不构成对外契约。

| 变量 | 用途 |
|---|---|
| `TOKENLEDGER_RUN_REAL_SCAN_GATE` | 打开需要真机数据的 `#[ignore]` 扫描用例 |
| `TOKENLEDGER_CODEX_REBUILD_DB_COPY` | 扫描用例里重建数据库副本 |
| `TOKENLEDGER_CLAUDE_REAL_ROOT` / `TOKENLEDGER_DSH_REAL_SESSIONS` / `TOKENLEDGER_GEMINI_REAL_HOME` / `TOKENLEDGER_GROK_REAL_HOME` / `TOKENLEDGER_MINIMAX_REAL_HOME` / `TOKENLEDGER_ZCODE_REAL_DB` | 真机数据用例的输入位置 |
| `TOKENLEDGER_WALLPAPER_PREVIEW_EVIDENCE` | 壁纸预览取证输出的位置 |
| `TOKENLEDGER_LEGACY_MIGRATION_TEST_CHILD` | 迁移测试的子进程标记 |
| `TOKENLEDGER_FUZZ_SEED` / `TOKENLEDGER_FUZZ_REPLAY` / `TOKENLEDGER_FUZZ_ITERS` | 模糊测试的种子、回放与迭代次数 |
| `TOKENLEDGER_CLEAR_CRASH_WORKER_ROOT` / `TOKENLEDGER_CLEAR_CRASH_WORKER_ORIGIN` | 崩溃恢复用例的子进程角色 |
| `TOKENLEDGER_SETTINGS_LOCK_WORKER_ROOT` / `TOKENLEDGER_SETTINGS_LOCK_WORKER_ROLE` | 设置文件跨进程锁用例 |
| `TOKENLEDGER_LOCAL_STATE_WORKER_ROOT` / `TOKENLEDGER_LOCAL_STATE_WORKER_ROLE` | 本机状态跨进程锁用例 |
| `TL_CONFIG_TEST_CRASH_DIR` / `TL_CONFIG_TEST_CRASH_PHASE` / `TL_CONFIG_TEST_CRASH_OPERATION` | 网关配置落盘的崩溃注入 |
| `TL_READDRESS_TEST_HOME` | 改端口用例在子进程里使用的临时主目录 |
| `T167_BENCH_RUNS` / `T167_BENCH_VERIFY` / `T167_BENCH_BASELINE` / `T167_BENCH_ONLY` / `T167_BENCH_ROWS` | 统计等价性与性能基准 |
| `BEHAVIOR_BENCH_ROWS` | 行为分析基准的合成账本行数 |

## 4. 构建期（`build.rs`，由 cargo 注入）

只在编译产物生成时存在，运行时不可配置。列在这里是因为「代码读了哪些环境变量」应当一眼可数。

| 变量 | 用途 |
|---|---|
| `CARGO_CFG_TARGET_OS` / `CARGO_CFG_TARGET_ENV` | 目标平台判定（决定写入哪一份平台相关的构建信息） |
| `OUT_DIR` | cargo 提供的产物目录 |

## 机器校验的清单

下面这段是判据读取的权威集合，格式固定为反引号包裹的名字。**不要改格式**，
只增删条目。三类合起来必须与代码里的读取点完全一致（多一个、少一个都失败）。

<!-- env-vars:start -->
- `APPIMAGE`
- `APPDATA`
- `BEHAVIOR_BENCH_ROWS`
- `CARGO_CFG_TARGET_ENV`
- `CARGO_CFG_TARGET_OS`
- `CLAUDE_CONFIG_DIR`
- `CODEX_HOME`
- `COMSPEC`
- `COPILOT_HOME`
- `CRUSH_GLOBAL_CONFIG`
- `ComSpec`
- `GEMINI_CLI_HOME`
- `GOOSE_PATH_ROOT`
- `HOME`
- `KIMI_CODE_HOME`
- `LOCALAPPDATA`
- `MAVIS_DATA_DIR`
- `MINIMAX_DATA_DIR`
- `OPENCODE_CONFIG`
- `OUT_DIR`
- `PATH`
- `PI_CODING_AGENT_DIR`
- `PI_CODING_AGENT_SESSION_DIR`
- `PI_CONFIG_DIR`
- `ProgramFiles`
- `QWEN_HOME`
- `QWEN_RUNTIME_DIR`
- `SystemRoot`
- `T167_BENCH_BASELINE`
- `T167_BENCH_ONLY`
- `T167_BENCH_ROWS`
- `T167_BENCH_RUNS`
- `T167_BENCH_VERIFY`
- `TL_CONFIG_TEST_CRASH_DIR`
- `TL_CONFIG_TEST_CRASH_OPERATION`
- `TL_CONFIG_TEST_CRASH_PHASE`
- `TL_READDRESS_TEST_HOME`
- `TOKENLEDGER_ANTIGRAVITY_CLI_BIN`
- `TOKENLEDGER_API_KEY`
- `TOKENLEDGER_APPDATA`
- `TOKENLEDGER_CLAUDE_REAL_ROOT`
- `TOKENLEDGER_CLEAR_CRASH_WORKER_ORIGIN`
- `TOKENLEDGER_CLEAR_CRASH_WORKER_ROOT`
- `TOKENLEDGER_CODEXBAR_BIN`
- `TOKENLEDGER_CODEX_BIN`
- `TOKENLEDGER_CODEX_REBUILD_DB_COPY`
- `TOKENLEDGER_DSH_REAL_SESSIONS`
- `TOKENLEDGER_FALLBACK_CLI_BIN`
- `TOKENLEDGER_FUZZ_ITERS`
- `TOKENLEDGER_FUZZ_REPLAY`
- `TOKENLEDGER_FUZZ_SEED`
- `TOKENLEDGER_GEMINI_REAL_HOME`
- `TOKENLEDGER_GROK_REAL_HOME`
- `TOKENLEDGER_LEGACY_MIGRATION_TEST_CHILD`
- `TOKENLEDGER_LOCAL_STATE_WORKER_ROLE`
- `TOKENLEDGER_LOCAL_STATE_WORKER_ROOT`
- `TOKENLEDGER_LOG`
- `TOKENLEDGER_MINIMAX_REAL_HOME`
- `TOKENLEDGER_PRICE_DRY_RUN_FILE`
- `TOKENLEDGER_RUN_REAL_SCAN_GATE`
- `TOKENLEDGER_SETTINGS_LOCK_WORKER_ROLE`
- `TOKENLEDGER_SETTINGS_LOCK_WORKER_ROOT`
- `TOKENLEDGER_WALLPAPER_PREVIEW_EVIDENCE`
- `TOKENLEDGER_ZCODE_REAL_DB`
- `USERPROFILE`
- `XDG_CACHE_HOME`
- `XDG_CONFIG_HOME`
- `XDG_DATA_HOME`
- `XDG_STATE_HOME`
<!-- env-vars:end -->

## 已知局限

判据只认三种运行时**字面量**写法（`env::var("X")`、`env::var_os("X")`、`env_dir("X")`）与
`TOKENLEDGER_`/`TL_`/`T167_` 前缀的字面量常量。间接形式（把名字放在变量里再传）无法静态识别；
出现那种写法时，本文件至少保证「名字被登记过」。
