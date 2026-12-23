# 开发脚本索引

`scripts/` 下有 80 个 Node 脚本。**本文件是唯一索引**：每个脚本做什么、由谁触发。
新增或删除脚本必须同步改这里——`npm run check:architecture` 的第 9 条判据会比对目录与本表，
漏改即失败。

## 约定

- **门禁类**脚本一律返回非零退出码表示失败，由 `npm run check` 或 CI 调用；不要写成"打印异常但返回 0"。
- **编排类**脚本（`run-*`）只负责子进程与超时，不实现判据本身。
- **手工类**脚本在文件头写 `用法：` 一行；它们不进任何门禁。
- 判据脚本必须有配套的 `.test.mjs`，且接进 `npm run check`——否则判据失效时没人知道。

## 判据脚本的测试覆盖

约定：**每个 `check-*.mjs` 都必须有配套的 `<name>.test.mjs`**，且该测试要接进 `npm run check`
——否则判据失效时没人知道。第 10 条判据会比对目录，缺测试又没登记的脚本直接失败。

无法写测试的判据必须在下表逐条说明原因，并登记进机器校验块。

| 判据 | 配套测试 | 状态 |
|---|---|---|
| `check-architecture.mjs` | `check-architecture.test.mjs` | 118 条 |
| `check-workflow-runs.mjs` | `check-workflow-runs.test.mjs` | 7 条 |
| `check-hardcoded-copy.mjs` | `check-hardcoded-copy.test.mjs` | 14 条 |
| `check-unused-exports.mjs` | `check-unused-exports.test.mjs` | 12 条 |
| `check-sensitive-terms.mjs` | `check-sensitive-terms.test.mjs` | 12 条 |
| `check-effective-tokens.mjs` | `check-effective-tokens.test.mjs` | 5 条 |
| `check-tauri-commands.mjs` | `check-tauri-commands.test.mjs` | 9 条 |
| `check-commit-message.mjs` | `check-commit-message.test.mjs` | 8 条 |
| `check-version.mjs` | `check-version.test.mjs` | 7 条 |
| `check-widget-preview-assets.mjs` | `check-widget-preview-assets.test.mjs` | 9 条 |
| `check-public-rc-readiness.mjs` | `check-public-rc-readiness.test.mjs` | 12 条 |
| `verify-release-artifact-clean.mjs` | `verify-release-artifact-clean.test.mjs` | 12 条 |
| `check-docs.mjs` | `check-docs.test.mjs` | 22 条 |
| `check-macos-window-launch.mjs` | `check-macos-window-launch.test.mjs` | 31 条 |
| `check-path-length.mjs` | `check-path-length.test.mjs` | 5 条 |
| `check-required-gates.mjs` | `check-required-gates.test.mjs` | 9 条 |
| `check-run-health.mjs` | `check-run-health.test.mjs` | 23 条 |
| `check-android-kotlin.mjs` | —（见下） | 工具型 |
| `check-bundle-budget.mjs` | —（见下） | CLI 包装 |

### 两条没有配套测试的判据（原因）

- **`check-android-kotlin.mjs`** 不是纯判据而是**编译器驱动**：它在本机拼 classpath、直接调
  kotlin-compiler-embeddable 编 `:app` 的 main 源集，靠「编译是否通过」自证。为它写单元测试
  等于再造一套 Gradle 缓存与 Android SDK 夹具；它的真实回归由「跑一次」暴露。
- **`check-bundle-budget.mjs`** 只是 CLI 包装：判据（分组上限、余量计算）在 `bundle-budget.mjs`
  里，已被 `tests/frontend-contracts.test.mjs` 直接调用覆盖；包装层只做打印与退出码。

<!-- untested-judges:start -->
- `check-android-kotlin.mjs`
- `check-bundle-budget.mjs`
<!-- untested-judges:end -->

## 只在本地跑的门禁

下面这些 `npm run check:*` 不进 CI，理由写在这里；没写理由的门禁必须出现在
`.github/workflows/**` 里（由 `check-architecture` 的第 11 条判据核对，注释不算接入）。

<!-- local-only-gates:start -->
- `check:gates` — 按改动范围推导必跑门禁，需要传入 base 范围或证据文件，按需手工执行
- `android:check:offline` — 本机 Gradle 跑不了任何真实 task 时的绕行编译；CI 上 Gradle 正常，不需要它
- `check:native:macos` — 需要真实 macOS 窗口
- `check:native:macos:single-instance` — 需要真实 macOS 窗口
- `check:native:macos:reopen` — 需要真实 macOS 窗口
<!-- local-only-gates:end -->

## 清单

| 脚本 | 作用 | 触发 |
|---|---|---|
| `android-perf-probe.mjs` | 在已开机的模拟器（或真机）上量 Android 性能：冷启动首帧、明细列表滚动掉帧、路由动画帧率。 | CI 工作流、被 android-perf-probe.test.mjs 引用 |
| `android-perf-probe.test.mjs` | android-perf-probe 的解析与统计判据测试 | `npm run test:android-perf-probe`、CI 工作流 |
| `archive-tasks.mjs` | docs/TASKS.md 归档器（T10.211）。 | 手工执行 |
| `archive-tasks.test.mjs` | `archive-tasks.mjs` 的判据测试 | `npm run test:release-security` |
| `branch-audit.mjs` | 无头分支只读审计器（runbook：docs/runbooks/branch-hygiene.md） | `npm run branch:audit`、被 branch-audit.test.mjs 引用 |
| `branch-audit.test.mjs` | `branch-audit.mjs` 的判据测试 | 手工执行 |
| `build-guide-site.mjs` | 把 docs/guide/ 整理成 GitHub Pages 用的 Jekyll 源目录（只发布用户手册，不发布 docs/ 其余内容）。 | CI 工作流、被 build-guide-site.test.mjs 引用 |
| `build-guide-site.test.mjs` | build-guide-site 的链接重写判据测试 | CI 工作流 |
| `bundle-budget.mjs` | 包体预算的判据库（分组上限、余量计算）；CLI 包装是 check-bundle-budget.mjs | CI 工作流、被 check-bundle-budget.mjs、tests/frontend-contracts.test.mjs 引用 |
| `check-android-kotlin.mjs` | 本机 Gradle 跑不了任何真实 task（Windows 上的 AF_UNIX/NIO 全局故障，见 | `npm run android:check:offline` |
| `check-architecture.mjs` | 架构判据（52 条）：分层方向、原型/mock 泄漏、依赖环、**Rust 顶层模块不得成环且不得反向依赖 `commands` 与 `lib.rs`**、**安卓 `ui/` 子包不得成环**、未锚定切片、环境变量与持久化文件清单漂移、脚本索引、判据测试覆盖、门禁接入 CI、状态页数字、架构地图分层表、**ADR 索引完整与引用落地**、**当前事实类文档里的路径必须存在**、**当前事实类文档里同级标题不得重复**、**跨端格式化黄金用例必须存在且三端都在读**、**Supabase 迁移编号必须唯一且格式正确**、**安卓资源键在同语言内必须唯一**、**本表自测条数必须等于测试文件里的 `test(` 个数**、**设计文档里的「当前 schema 版本」必须等于代码里的最大版本**、**每个顶层 Rust 模块都必须进架构地图**、**安卓加密信封只允许白名单两处**、**每份契约都必须被引用**、**每条判据的测试必须构造违规样本**、**安卓偏好文件必须登记**、**本地门禁覆盖 CI 里不需外部环境的每一步**、**required-gates 点名的门禁必须存在**、**文档里点名的 npm 脚本必须存在**、**`cargo test` 必须带 `-- --test-threads=1`**、**工具链版本在 README、`engines`、CI 与 `rust-toolchain.toml` 四处必须一致**、**安卓字符串的占位符必须跨语言一致且不得是 Kotlin 插值**、**给用户看的错误文案不得直接 `String(cause)`**、**安卓系统栏图标深浅只允许在 `LedgerMaterialTheme.kt` 一处设置**、**后端线协议类型（备份清单 / 接入结果 / 恢复结果）只允许定义一份 struct**、**安卓可能收到的 quota 原因码必须在 Kotlin 映射表里**、**契约注册表的每个码必须在前端映射表里（零缺口）**、**每个注册的命令必须有 devMock（handler/ACL 由 tests/tauri-command-acl.test.mjs 守）** | `npm run check:architecture`、被 check-architecture.test.mjs 引用 |
| `check-workflow-runs.mjs` | 工作流写法判据：`run:` 不得是裸多行值（YAML 会把它折叠成一条命令，让后续门禁变成参数） | `npm run check:workflows` |
| `check-workflow-runs.test.mjs` | 上面那条判据的测试 | `npm run test:workflows` |
| `check-hardcoded-copy.mjs` | 文案门禁三条规则：硬编码文案棘轮（**两个表面各一份基线**——桌面 `hardcoded-copy-baseline.json`、安卓 `android-copy-baseline.json`）、模块级表不得直接调 `t()`、不得自己拼 locale 三元组 | `npm run check:copy` |
| `check-hardcoded-copy.test.mjs` | 上面那条判据的测试 | `npm run test:copy` |
| `check-unused-exports.mjs` | 模块公开面判据：多余导出、没人用的默认导出、`utils` 的导出名在别处再导出一份、没有组件使用的样式类 | `npm run check:exports` |
| `check-sensitive-terms.mjs` | 公开仓库红线：名单只存 SHA-256 摘要；`--file` 查提交消息，`--tree-ratchet` 拦新增与变少（变少要求收紧基线）；基线格式坏了也报） | `npm run check:sensitive` |
| `check-effective-tokens.mjs` | 有效 Token 口径：`输入 + 输出` 的加法只能出现在 `src/types.ts` | `npm run check:tokens` |
| `check-tauri-commands.mjs` | `#[tauri::command]` 声明与 `generate_handler!` 注册必须一一对应；已知例外只许变短 | `npm run check:tauri-commands` |
| `check-tauri-commands.test.mjs` | 上面那条判据的测试 | `npm run test:tauri-commands` |
| `check-effective-tokens.test.mjs` | 上面那条判据的测试 | `npm run test:tokens` |
| `check-unused-exports.test.mjs` | 上面那条判据的测试 | `npm run test:exports` |
| `check-architecture.test.mjs` | `check-architecture.mjs` 的判据测试 | `npm run test:architecture` |
| `check-bundle-budget.mjs` | 图表与聚合 chunk 的体积预算（余量低于 5% 时告警） | CI 工作流 |
| `check-commit-message.mjs` | 单条提交信息的中文主题检查（run-checks 前的自检） | `npm run check:commits`、CI 工作流、被 tests/frontend-contracts.test.mjs 引用 |
| `check-commit-message.test.mjs` | `check-commit-message.mjs` 的判据测试：空主题、纯英文、含单个汉字、注释行与首行语义、PR 标题复用、用法错误 | `npm run test:commit-message` |
| `check-docs.mjs` | 协作文档门禁：状态枚举、DoD、台账双向一致 | `npm run check:docs`、CI 工作流、被 archive-tasks.mjs、branch-audit.mjs、check-docs.test.mjs、tests/frontend-contracts.test.mjs 引用 |
| `check-docs.test.mjs` | `check-docs.mjs` 的判据测试 | `npm run test:release-security` |
| `check-macos-window-launch.mjs` | macOS 窗口启动契约检查（CI 的 macOS job） | `npm run check:native:macos`、`npm run check:native:macos:single-instance`、`npm run check:native:macos:reopen`、被 check-macos-window-launch.test.mjs 引用 |
| `check-macos-window-launch.test.mjs` | `check-macos-window-launch.mjs` 的判据测试 | `npm run test:native:contract` |
| `check-path-length.mjs` | 跟踪路径长度门禁。 | `npm run check:paths`、被 check-path-length.test.mjs 引用 |
| `check-path-length.test.mjs` | check-paths 的路径长度判据测试 | `npm run test:paths` |
| `check-public-rc-readiness.mjs` | 公开发布前的就绪检查（版本、安装包与说明） | `npm run release:preflight` |
| `check-public-rc-readiness.test.mjs` | `check-public-rc-readiness.mjs` 的判据测试：tag 与版本、干净 checkout、service role 禁令、HTTPS 与客户端密钥、三平台签名材料、未知平台、台账缺席 | `npm run test:release-readiness` |
| `check-required-gates.mjs` | 按改动范围推导必须跑哪些门禁 | `npm run check:gates`、被 check-required-gates.test.mjs 引用 |
| `check-required-gates.test.mjs` | `check-required-gates.mjs` 的判据测试 | `npm run test:release-security` |
| `check-run-health.mjs` | run 健康探针：把「这条 run 是不是已经不再产出」从人工发现变成可执行判定。 | 被 check-run-health.test.mjs 引用 |
| `check-run-health.test.mjs` | `check-run-health.mjs` 的判据测试 | `npm run test:run-health` |
| `check-sensitive-terms.mjs` | 竞品与敏感词扫描（提交、文档与产物） | CI 工作流、被 check-sensitive-terms.test.mjs 引用 |
| `check-sensitive-terms.test.mjs` | `check-sensitive-terms.mjs` 的判据测试 | CI 工作流 |
| `check-version.mjs` | 跨端版本一致性检查（`npm run version:check`） | `npm run version:check` |
| `check-version.test.mjs` | `check-version.mjs` 的判据测试：六处一致、预发布号、非语义化版本、单处落后、字段缺失、Cargo.lock 只认本包、Android 三条接线 | `npm run test:version` |
| `check-widget-preview-assets.mjs` | Android 挂件预览资源与配置的一致性检查 | `npm run check:android:widget-previews` |
| `check-widget-preview-assets.test.mjs` | `check-widget-preview-assets.mjs` 的判据测试：PNG 比例与 targetCell、布局 src 与 contentDescription、资源引用格式、过期说明 | `npm run test:widget-previews` |
| `codex-config-rpc-smoke.mjs` | 对真实 codex 可执行文件做一次 JSON-RPC 冒烟（手工，需绝对路径） | 手工执行 |
| `apk-zip-entries.mjs` | APK（zip）中央目录的只读遍历；`extract-apk-dex` 与 `list-apk-entries` 共用（二进制格式解析只留一份） | 被这两个脚本引用 |
| `extract-apk-dex.mjs` | 从 APK 提取 dex，用于核对编译进包的实际配置（手工） | 手工执行 |
| `find-private-android-release-run.mjs` | 在 CI 运行记录里找回私有 Android 发布产物的来源 | CI 工作流、被 find-private-android-release-run.test.mjs 引用 |
| `find-private-android-release-run.test.mjs` | find-private-android-release-run 的选择判据测试 | `npm run test:release-security` |
| `generate-app-icons.mjs` | 品牌图标生成（唯一 SVG 源 → 各平台产物） | `npm run icons:generate`、`npm run icons:check`、被 generate-app-icons.test.mjs 引用 |
| `generate-app-icons.test.mjs` | 图标生成器的确定性判据测试 | `npm run test:icons` |
| `increment-version.mjs` | 显式发布升版（含跨端版本一致性） | `npm run release:bump` |
| `increment-version.test.mjs` | `increment-version.mjs` 的判据测试 | `npm run test:version-bump` |
| `list-apk-entries.mjs` | 列出 APK 条目与体积分组，核对产物完整性（手工） | 手工执行 |
| `m10-public-rc-exit.mjs` | M10 公开发布里程碑的退出判据汇总 | 被 check-public-rc-readiness.mjs、m10-public-rc-exit.test.mjs 引用 |
| `m10-public-rc-exit.test.mjs` | `m10-public-rc-exit.mjs` 的判据测试 | `npm run test:release-security` |
| `production-migration-evidence.mjs` | 收集生产迁移证据（哈希与来源提交），供发布记录引用 | `npm run release:production-migration-evidence`、被 production-migration-evidence.test.mjs 引用 |
| `production-migration-evidence.test.mjs` | 生产迁移证据收集的判据测试 | `npm run test:release-security` |
| `release-lineage.mjs` | 发布物的血缘：来源提交、构建环境与哈希记录 | CI 工作流、被 release-lineage.test.mjs、release-manifest.mjs 引用 |
| `release-lineage.test.mjs` | release-lineage 的血缘判据测试 | `npm run test:release-security` |
| `release-manifest.mjs` | 发布清单的生成与校验 | `npm run release:manifest`、CI 工作流、被 release-manifest.test.mjs 引用 |
| `release-manifest.test.mjs` | `release-manifest.mjs` 的判据测试 | `npm run test:release-manifest` |
| `run-android-gradle.mjs` | Android Gradle 门禁的统一入口（固定 JDK/SDK 环境） | `npm run android:build:debug`、`npm run android:gradle`、`npm run android:screenshot`、`npm run android:screenshot:update`、`npm run android:lint`、`npm run android:apk`、`npm run android:test`、`npm run android:verify`、CI 工作流 |
| `run-build-all-local.mjs` | 本机全量构建，不发布 | `npm run build:local`、被 tests/frontend-contracts.test.mjs 引用 |
| `run-checks.mjs` | 全量门禁编排（`npm run check`） | `npm run check`、被 run-checks.test.mjs 引用 |
| `run-checks.test.mjs` | run-checks 的 SQL 容器选择判据测试 | 手工执行 |
| `run-frontend-tests.mjs` | 前端契约测试打包与执行 | `npm run test:frontend` |
| `run-release-checks.mjs` | 发布门禁编排 | `npm run check:release` |
| `run-scan-scale-gate.mjs` | 扫描规模门禁（大账本下的耗时与内存） | 手工执行 |
| `run-supabase-release-gate.mjs` | 发布前 Supabase 迁移与 RLS 门禁 | `npm run supabase:verify:release` |
| `run-supabase-release-gate.test.mjs` | `run-supabase-release-gate.mjs` 的判据测试 | `npm run test:release-security` |
| `supabase-client-key.mjs` | 从 Supabase 配置解出客户端可用的 anon key（只解码，不外发） | 被 check-public-rc-readiness.mjs、supabase-client-key.test.mjs 引用 |
| `supabase-client-key.test.mjs` | Supabase 客户端密钥解码的判据测试 | `npm run test:release-security` |
| `tracked-files.mjs` | 已跟踪文件快照与指纹（供「门禁未改动仓库」校验） | 被 run-checks.mjs、run-release-checks.mjs、tracked-files.test.mjs 引用 |
| `tracked-files.test.mjs` | `tracked-files.mjs` 的判据测试 | `npm run test:tracked-files` |
| `verify-android-upgrade-artifacts.mjs` | Android 升级产物（签名、R8、版本）校验 | `npm run android:verify-upgrade-artifacts`、CI 工作流、被 verify-android-upgrade-artifacts.test.mjs 引用 |
| `verify-android-upgrade-artifacts.test.mjs` | Android 升级产物校验的判据测试 | `npm run test:release-security` |
| `verify-release-artifact-clean.mjs` | 扫描构建产物，确认不含发布前禁止外泄的字符串。 | CI 工作流 |
| `verify-release-artifact-clean.test.mjs` | `verify-release-artifact-clean.mjs` 的判据测试：凭据/用户路径规则、占位符白名单、MSI/DMG/NSIS 判为无法检查、ZIP 解包、清单来源与 --require-list | `npm run test:release-artifact` |

## 机器校验的清单

下面这段是判据读取的权威集合。格式固定为反引号包裹的文件名，**不要改格式**，只增删条目。

<!-- scripts:start -->
- `apk-zip-entries.mjs`
- `android-perf-probe.mjs`
- `android-perf-probe.test.mjs`
- `archive-tasks.mjs`
- `archive-tasks.test.mjs`
- `branch-audit.mjs`
- `branch-audit.test.mjs`
- `build-guide-site.mjs`
- `build-guide-site.test.mjs`
- `bundle-budget.mjs`
- `check-android-kotlin.mjs`
- `check-architecture.mjs`
- `check-architecture.test.mjs`
- `check-bundle-budget.mjs`
- `check-commit-message.mjs`
- `check-commit-message.test.mjs`
- `check-docs.mjs`
- `check-docs.test.mjs`
- `check-macos-window-launch.mjs`
- `check-macos-window-launch.test.mjs`
- `check-path-length.mjs`
- `check-path-length.test.mjs`
- `check-public-rc-readiness.mjs`
- `check-public-rc-readiness.test.mjs`
- `check-required-gates.mjs`
- `check-required-gates.test.mjs`
- `check-run-health.mjs`
- `check-run-health.test.mjs`
- `check-effective-tokens.mjs`
- `check-effective-tokens.test.mjs`
- `check-tauri-commands.mjs`
- `check-tauri-commands.test.mjs`
- `check-sensitive-terms.mjs`
- `check-sensitive-terms.test.mjs`
- `check-version.mjs`
- `check-version.test.mjs`
- `check-widget-preview-assets.mjs`
- `check-widget-preview-assets.test.mjs`
- `check-workflow-runs.mjs`
- `check-workflow-runs.test.mjs`
- `check-hardcoded-copy.mjs`
- `check-hardcoded-copy.test.mjs`
- `check-sensitive-terms.mjs`
- `check-sensitive-terms.test.mjs`
- `check-unused-exports.mjs`
- `check-unused-exports.test.mjs`
- `codex-config-rpc-smoke.mjs`
- `collect-files.mjs`
- `extract-apk-dex.mjs`
- `find-private-android-release-run.mjs`
- `find-private-android-release-run.test.mjs`
- `generate-app-icons.mjs`
- `generate-app-icons.test.mjs`
- `increment-version.mjs`
- `increment-version.test.mjs`
- `list-apk-entries.mjs`
- `m10-public-rc-exit.mjs`
- `m10-public-rc-exit.test.mjs`
- `parse-flag-pairs.mjs`
- `production-migration-evidence.mjs`
- `production-migration-evidence.test.mjs`
- `release-lineage.mjs`
- `release-lineage.test.mjs`
- `release-manifest.mjs`
- `release-manifest.test.mjs`
- `run-android-gradle.mjs`
- `run-build-all-local.mjs`
- `run-checks.mjs`
- `run-checks.test.mjs`
- `run-frontend-tests.mjs`
- `run-release-checks.mjs`
- `run-scan-scale-gate.mjs`
- `run-supabase-release-gate.mjs`
- `run-supabase-release-gate.test.mjs`
- `supabase-client-key.mjs`
- `supabase-client-key.test.mjs`
- `tracked-files.mjs`
- `tracked-files.test.mjs`
- `verify-android-upgrade-artifacts.mjs`
- `verify-android-upgrade-artifacts.test.mjs`
- `verify-release-artifact-clean.mjs`
- `verify-release-artifact-clean.test.mjs`
<!-- scripts:end -->
