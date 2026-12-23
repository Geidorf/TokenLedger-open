# TokenLedger · 智能体工作守则

TokenLedger 是跨平台 AI Token 消耗账本：桌面端负责本地扫描、聚合、同步与壁纸，Android 端负责只读云端看板。项目采用**契约驱动统计、平台原生呈现、证据驱动验收**。

本文件面向在本仓库工作的智能体与自动化工具，列出必须遵守的硬性约束。人手协作流程见 [CONTRIBUTING.md](CONTRIBUTING.md)。

## 开工必读（顺序固定）

1. 读 `docs/REQUIREMENTS.md`（功能语义与验收标准）、`docs/DESIGN.md`（技术设计与跨端约束）。
2. 读 `docs/PROJECT.md` §1.2 权威来源矩阵，先定位你要改的事实归哪个文件；再读 §3.2 状态枚举。
3. 统计/RPC 任务必须读 `docs/contracts/dashboard-stats-v2.md`，额度任务必须读 `docs/contracts/quota-provider-v1.md`。
4. 涉及额度来源时必须读 `docs/design/quota-source-compliance.md` 与 `docs/integrations/quota-provider-capabilities.md`。
5. 改 `src/**` 之前读 `docs/architecture/architecture-map.md`：分层方向、模块所有权与「谁可以依赖谁」都在那里，`npm run check:architecture` 会拦住反向依赖与依赖环。

## 铁律

- **统计口径不可漂移**：有效 Token = 输入 + 输出；缓存读写单列，不得再次并入有效 Token。扫描字段、去重键和估算工具以 README 与 Rust scanner 为准。
- **同一契约跨端一致**：React、Rust、Supabase、Android 的 `StatsData` 必须共同演进；任何字段新增都要兼容旧云端并补契约测试。
- **外部额度不走私有接口**：不得抓取或逆向 ChatGPT/Codex、Claude 等消费者产品的未公开内部接口；只使用官方文档支持的 API、用户显式授权的本地来源或手工配置。唯一例外是实验性来源：默认关闭、需用户逐版本确认风险、只用用户自有 API Key 或同机 127.0.0.1 回环来源，不得抓取消费者产品的网页会话或 Cookie；具体清单以 [docs/design/quota-source-compliance.md](docs/design/quota-source-compliance.md) 为准。
- **竞品信息脱敏**：提交信息、PR 与 Issue、代码注释、日志、文档、分支名、标识符与文件名里不得出现参照或对标产品的名称、仓库与作者；一律用中性描述（见 [docs/COLLABORATION.md](docs/COLLABORATION.md) 第 9 节）。
- **共享文件单写**：`docs/PROJECT.md`、`docs/REQUIREMENTS.md`、`docs/DESIGN.md`、`docs/contracts/**`、Supabase 迁移编号、lockfile 与版本文件，由维护者或派单明确指定的唯一拥有者维护。
- **保护并行改动**：禁止 `git add .`、`git add -A`、`git reset --hard`、`git clean`、`git checkout -- <file>`；只精确暂存自己拥有的文件。
- **提交日志使用中文**：所有新提交（含合并提交）的主题必须包含中文；技术名、任务 ID 和路径可保留原文。每个 worktree 先执行 `git config core.hooksPath .githooks`。历史提交不得为统一语言而改写 SHA。
- **不在构建时隐式发版**：开发验证不得意外修改版本文件。版本提升是显式发布步骤，并与更新日志、安装包和跨端版本一致性一起完成。
- **文档闭环**：用户可感知行为、数据契约、平台限制或运维方式变化，必须同步更新对应事实源。
- **合入即完成**：CI 全绿并合入 `main` 即视为任务完成，任务 Issue 随之关闭；真机、真实云或外部服务验收不再是完成或关闭的前提。集成状态与验证状态仍分别如实记录，取值只来自 `docs/PROJECT.md` §3.2 的闭合枚举；未做真机或外部服务验收时不得写成已验证。关闭 Issue 的评论必须写明：未做真机验收、按维护者决定关闭、后续发现问题另开新 Issue。
- **证据可寻址**：截图不进 Git，日志里记 SHA-256 与外部存放位置；安装包与跨机器 bundle 记录完整 SHA-256、来源提交与环境。
- **搜索限定范围**：禁止以文件系统根为起点的递归搜索，搜索必须限定目录。
- **前台有界命令**：可能超过 60 秒的命令显式带超时并前台收结果；超时、被杀或未返回时如实上报为「未覆盖」，不得静默跳过或宣称完成。

## 提交与分支

- 分支名 `<智能体>-<工位代号>/i<Issue 号>-<slug>`，例如 `minimax-w1/i12-webdav-import`；云端 Claude 线程沿用平台指定的 `claude/project-thread-<短码>`。
- 提交主题用中文动作与范围，例如 `统计：增加上一周期曲线（REQ-COMP-01）`；可用 `npm run check:commits` 检查待交接提交。提交信息末尾加 `Agent: <工位名>`。
- PR 标题就是 squash 后进 `main` 的提交主题，同样必须含中文（CI 校验）。
- worktree 建议放在仓库外，避免共享构建产物与本地配置。
- 一个任务同时只有一个实现者；并行时按路径分配，不共享输出目录、端口、数据库或模拟器。
- 交接只经仓库：任务、认领、问询与结论都在 Issue 与 PR 里，PR 正文「交接」一节写清现状与下一步（本仓库不发布任务日志，发布范围见 `docs/internal-collaboration-materials.md`）。下一个接手的智能体不依赖上一方的对话上下文。

## 多工位并行

多台电脑、多个智能体与订阅账号同时开发时，**以 [docs/COLLABORATION.md](docs/COLLABORATION.md) 为准**。要点：

- **工位名** = `智能体@代号`（如 `claude@v2`、`minimax@w1`）。代号是两位的不透明短码，云端线程取分支短码的最后两位，重复时取三位；不用机器名或用户名。
- **署名**：评论、Issue 与 PR 正文第一行可见文字以 `[工位名]` 开头；没有前缀的视为维护者本人。
- **领任务**：只领带 `可开工`、没有 `进行中`/`阻塞` 的 `任务` Issue；评论 `[工位名] 开工：分支 xxx`，约 1 分钟后重读，最早的一条赢。
- **不碰别人的分支和 PR**；接手先在 Issue 评论 `接手申请`。
- **租约**：3 小时内要有推送，之后每 3 小时推送或更新工位表心跳；停下时去掉 `进行中` 并说明。
- **并行上限**：每个工位名下未合并的 PR 最多 2 个（1 个 draft + 1 个等合并）。
- **合并**：A 级 CI 绿自动 squash；B 级另需他人评审；C 级另需负责人批准。拿不准开 `问询` Issue，非阻塞按推荐继续，阻塞就转做别的。

## Code Review Rules

评审 PR、方案与 ADR 的共同标准，任何智能体或人评审都按这份；意见格式与合并级别见 [docs/COLLABORATION.md](docs/COLLABORATION.md)。

**评审代码，按这个顺序看：**

1. **行为**：标着「治理」「重构」的改动有没有改变功能、界面数字、错误原因码或执行顺序。并发、取消、过期响应、失败回滚和进程中途退出也算行为。
2. **数据与契约**：账本记录键、设置与状态文件、云端 RPC、`docs/contracts/**` 和已发布的旧客户端是否照常读写；「有效 Token」必须只等于输入加输出。改错会让记录重复入账或覆盖来源自己报的费用，按最高严重度报。
3. **密钥与隐私**：密钥、令牌、完整地址有没有进日志、错误文字或跟随重定向；公开仓库红线见「铁律」。
4. **重复与残留**：同一条规则有没有第二份实现，旧代码、旧路径、兼容别名是否删干净。权威位置查 `docs/architecture/architecture-map.md`。
5. **边界**：有没有新的循环依赖、反向依赖或整体转发；平台专属代码（Windows、macOS、Android）能否编译。
6. **门禁是否真的拦得住**：给出一个能绕过新规则的例子，或说明试过哪些绕法；删掉的测试是否有等价的行为测试。
7. **过度抽象**：只有一个实现的接口、只转发一次的层、把语义不同的概念合在一起，都应指出并给出更简单的写法。

**评审方案与 ADR：** 先看方向是否解决真实问题，再看遗漏的场景与迁移步骤，最后给出更简单的替代做法；没有更好的做法也要明说。

**怎么写意见：** 写明评审的提交、文件与行号、触发场景、严重程度、把握大小和最小改法；没有复现的标「未验证」。不报纯风格问题，也不要在评审里直接改别人的分支。

## 最低验证门禁

开发中只跑与改动相关的测试；CI 全绿是合并门槛，CI 全绿并合入 `main` 即视为完成，任务 Issue 随之关闭（见 [docs/COLLABORATION.md](docs/COLLABORATION.md) 第 7 节）。下列全量门禁按改动范围选择在本机运行，能用则跑，不能用较小门禁冒充全量门禁；确实缺少真机或外部服务而跑不了的部分，在 PR 与关闭评论里如实写明「未做真机验收」即可，不阻塞合并与关闭。维护者自己体验每次发布的最终安装包，发现问题另开新 Issue：

```bash
npm run check:docs
npm run check
npm run check:architecture
npm run typecheck
npx vite build
cargo clippy --manifest-path src-tauri/Cargo.toml --all-targets -- -D warnings
cargo test --manifest-path src-tauri/Cargo.toml -- --test-threads=1
node scripts/run-android-gradle.mjs testDebugUnitTest lintDebug assembleDebug
node scripts/run-android-gradle.mjs :app:validateDebugScreenshotTest
git diff --check
```

- React 交互：补自动化测试，并在 1200×800、1280×860 至少各做一次浏览器走查。
- macOS 窗口：实测聚焦/失焦、标题区交互控件、双击、拖动、全屏与多显示器。
- Windows：实测 125%/150% 缩放、半屏 Snap、WebView2 与托盘行为。
- Android：覆盖 320–430dp、390×844、字体 1.0/1.5/2.0、浅色/深色、手势/三键导航、TalkBack；发布物还需 release 签名/R8 门禁。
- Supabase：执行迁移/测试 SQL、验证 RLS/RPC 权限、旧签名兼容与 `EXPLAIN`；客户端不得持有 service role。

以上需要真机、真实云或外部服务的条目，在缺少对应环境时如实记录为「未做真机验收」即可，不作为合并与关闭 Issue 的前提；维护者体验每次发布的最终安装包，发现问题另开新 Issue。

## 本机速查

- 桌面开发：`npm run dev`
- 协作文档门禁：`npm run check:docs`（纯 Node 只读，无工具链依赖，改任何文档后都该跑）
- 架构分层门禁：`npm run check:architecture`（判据跨层反向依赖、原型泄漏、开发 mock 泄漏、依赖环，以及测试定位不得用 `slice(indexOf(…))`；改 `src/**` 或 `tests/**` 后必须跑）
- 中文提交主题批量检查：`npm run check:commits`
- 可重复全量门禁：`npm run check`（完成后会验证已跟踪文件未变化）
- 前端类型检查：`npm run typecheck`
- 前端静态构建：`npx vite build`
- Rust 测试：`cargo test --manifest-path src-tauri/Cargo.toml -- --test-threads=1`（**保留串行的理由是「复现不了的不稳定比多花的时间更贵」**：`real_http_ingress_timeout_and_admission_are_bounded` 与 `settings::tests::model_access_is_only_written…` 历史上并行跑偶发红过；2026-12-01 两次全量并行复跑（各 1,731 条）都通过，所以它**不是确定性冲突**，但也没有证据说不会再来。串行 5 分钟，并行 1.7 分钟）
- Android 门禁：`npm run android:verify`
- Android 390×844 截图回归：`node scripts/run-android-gradle.mjs :app:validateDebugScreenshotTest`
- 版本一致性：`npm run version:check`
- 显式发布升版：`npm run release:bump`（仅发布协调员执行）

## 云端环境速查

- 云端界面用 Vite，不要用 `npm run dev`。`npm run dev` 会拉起原生 Tauri 窗口；没有可用桌面会话的机器上用 `npx vite --host 0.0.0.0 --port 1420`。浏览器里没有 Tauri 时，`src/main.tsx` 会装上开发 mock，总览、明细和设置可以在 `http://127.0.0.1:1420/` 走查。
- Rust 固定 **1.96.0**（含 rustfmt、clippy），与 `.github/workflows/ci.yml` 一致。Linux 编译 Tauri 需要 WebKitGTK 4.1 开发包（`libwebkit2gtk-4.1-dev` 等）。
- `cargo test` / `cargo clippy` 前先 `mkdir -p dist`。`tauri::generate_context!` 会检查 `frontendDist`（`../dist`）目录存在。
- Android 模拟器、Supabase 本地栈和正式签名不在轻量环境里。发布门禁仍在具备 Docker 与 Android SDK 的机器上按仓库脚本执行。
