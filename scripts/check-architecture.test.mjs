// 架构分层门禁的判据测试。
//
// 门禁本身最容易腐烂的方式是「规则其实没生效，但脚本一直打印通过」。这里用构造出来的
// 小仓库把每条判据钉住：跨层反向依赖、原型泄漏、开发 mock 泄漏、依赖环、注释误报、
// 以及豁免表过期。
//
// 同时跑一遍真实仓库：真实代码必须满足这些判据，否则本文件也红。

import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';

import {
  buildGraph,
  collectSourceFiles,
  collectEnvironmentNames,
  collectRustFiles,
  collectTestFiles,
  collectScriptNames,
  collectStateFileNames,
  documentedEnvironmentNames,
  documentedScriptNames,
  documentedUntestedJudges,
  documentedStateFileNames,
  findEnvironmentDrift,
  findScriptDrift,
  findDocScriptRefs,
  findLayerDocDrift,
  LAYER_ORDER,
  findStatusPageDrift,
  findStatusPageAnchorDrift,
  findSchemaVersionAnchorDrift,
  findPhoneSyncStateDrift,
  findCrossEndUnionDrift,
  findAdrDrift,
  findDocPathDrift,
  findDuplicateDocHeadings,
  findGoldenFormatFixtureDrift,
  findMigrationNumberDrift,
  findAndroidDuplicateResourceKeys,
  findTestCountDrift,
  findSchemaVersionDrift,
  findMapModuleDrift,
  findAndroidCipherDrift,
  findRawErrorTextDrift,
  findAndroidSystemBarsDrift,
  findUnreferencedContracts,
  findDuplicateWireProtocolStructs,
  findUnmappedQuotaReasons,
  findUnmappedFrontendQuotaReasons,
  findCommandRegistryDrift,
  findAndroidUiPackageCycles,
  findRustModuleCycles,
  rustModuleGraph,
  findJudgeWithoutViolationFixture,
  findAndroidStateDrift,
  findGateParityDrift,
  findRequiredGateDrift,
  findDocScriptDrift,
  findCargoTestInvocationDrift,
  findToolchainDrift,
  findAndroidUnusedResourceDrift,
  findAndroidStringLocaleDrift,
  findAndroidStringPlaceholderDrift,
  findDeadDesignTokenDrift,
  findAndroidDirectTableDrift,
  findLatencyPrecisionDrift,
  findMemoWithoutLanguageSubscription,
  findUnwiredGates,
  findUntestedJudges,
  findStateFileDrift,
  findUnanchoredSlices,
  evaluateArchitecture,
  findCycles,
  findDevMockLeaks,
  findLayerViolations,
  findReactInUtils,
  findPrototypeLeaks,
  layerOf,
  resolveLocalImports,
  stripComments,
} from './check-architecture.mjs';

/** 在临时目录里搭一个最小仓库，返回根目录与用于建图的文件清单。 */
function fixture(files) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'arch-gate-'));
  for (const [relative, source] of Object.entries(files)) {
    const full = path.join(root, relative);
    fs.mkdirSync(path.dirname(full), { recursive: true });
    fs.writeFileSync(full, source);
  }
  return root;
}

function graphOf(root) {
  return buildGraph(root, collectSourceFiles(root));
}

test('跨端联合类型在 Rust 与 TS 两端不一致必须报出来', () => {
  const root = fixture({
    // Rust 用 kebab-case 产出 3 个值；TS 少了 auth-required、多了 unknown。
    'src-tauri/src/quota/types.rs': [
      '#[derive(Clone, Serialize)]',
      '#[serde(rename_all = "kebab-case")]',
      'pub enum QuotaWindowStatus {',
      '    Ok,',
      '    Stale,',
      '    AuthRequired,',
      '}',
    ].join(String.fromCharCode(10)),
    'src/types.ts':
      "export type QuotaWindowStatus = 'ok' | 'stale' | 'unknown';",
  });
  const drift = findCrossEndUnionDrift(root);
  assert.deepEqual(drift.map((entry) => entry.kind).sort(), [
    // auth-required 只在 Rust 有；unknown 只在 TS 有。
    'cross-end-union-rust-only',
    'cross-end-union-ts-only',
  ]);
  assert.deepEqual([...new Set(drift.map((entry) => entry.signature))], ['cross-end-union:QuotaWindowStatus']);
});

test('真实仓库的 11 个跨端联合类型两端一致', () => {
  assert.deepEqual(findCrossEndUnionDrift(), []);
});

test('PhoneSyncState 在 Rust 与 TS 两端不一致必须报出来', () => {
  const root = fixture({
    // Rust 产出 5 个值；TS 只声明 4 个（少了 not-deployed）、多了 starting。
    'src-tauri/src/budget/publish.rs': [
      'pub struct PhoneSyncStatus {',
      '    pub state: &\'static str,',
      '}',
      'fn f() {',
      '    let a = PhoneSyncStatus { state: "off" };',
      '    let b = PhoneSyncStatus { state: "signed-out" };',
      '    let c = PhoneSyncStatus { state: "ok" };',
      '    status.state = "error";',
      '    status.state = "not-deployed";',
      '}',
    ].join(String.fromCharCode(10)),
    'src/utils/contracts/budget.ts':
      "export type PhoneSyncState = 'off' | 'signed-out' | 'ok' | 'error' | 'starting';",
  });
  const drift = findPhoneSyncStateDrift(root);
  assert.deepEqual(drift.map((entry) => entry.kind).sort(), [
    // not-deployed 只在 Rust 有；starting 只在 TS 有。
    'phone-sync-state-rust-only',
    'phone-sync-state-ts-only',
  ]);
});

test('真实仓库的 PhoneSyncState 两端一致', () => {
  assert.deepEqual(findPhoneSyncStateDrift(), []);
});

test('DESIGN.md 缺 schema 版本声明的锚点必须报出来', () => {
  const root = fixture({
    // 有版本号语境但没有「v + 数字」——精确正则匹配不到，判据会静默跳过。
    'docs/DESIGN.md': '# 设计' + String.fromCharCode(10) + String.fromCharCode(10) + '本文件的 schema 版本见 db.rs。' + String.fromCharCode(10),
  });
  const drift = findSchemaVersionAnchorDrift(root);
  assert.deepEqual(drift.map((entry) => entry.signature), ['docs/DESIGN.md:schema-version-anchor']);
});

test('真实仓库的 DESIGN.md 有 schema 版本声明', () => {
  assert.deepEqual(findSchemaVersionAnchorDrift(), []);
});

test('状态页缺少某项声明的锚点必须报出来', () => {
  const root = fixture({
    'docs/architecture/README.md': [
      '| 结构决策 | **10 条 ADR** |',
      '| 最大的 Rust 文件 | `commands/mod.rs` **1,234 行** |',
      '| 全量门禁 | `npm run check` 已整段跑通 47 步 |',
      '| 机器判据 | `check-architecture.mjs` 内 **46 条**；`scripts/check-*.mjs` 共 **18 个** |',
      '| 文案棘轮 | → **434 条 / 20 文件** |',
      // 「门禁步数」与「判据条数」之外的锚点都在；这里故意删掉敏感词存量那一行。
    ].join(String.fromCharCode(10)),
  });
  const drift = findStatusPageAnchorDrift(root);
  assert.deepEqual(drift.map((entry) => entry.signature), ['status-anchor-sensitive']);
});

test('真实仓库的状态页七项锚点齐全', () => {
  assert.deepEqual(findStatusPageAnchorDrift(), []);
});

test('注释里的 import 文本不算依赖', () => {
  const root = fixture({
    'src/utils/a.ts': `// 曾经 import { X } from './b'，现在不用了\n/* from './b' */\nexport const a = 1;\n`,
    'src/utils/b.ts': 'export const b = 1;\n',
  });
  assert.deepEqual([...resolveLocalImports(path.join(root, 'src/utils/a.ts'), fs.readFileSync(path.join(root, 'src/utils/a.ts'), 'utf8'))], []);
  assert.equal(stripComments("/**\n * from './b'\n */\nconst x = 1;").includes("'./b'"), false);
});

test('层归属按目录判定，types.ts 与 types/ 都是契约层', () => {
  assert.equal(layerOf('src/types.ts'), 'contract');
  assert.equal(layerOf('src/types/sessionAnalysis.ts'), 'contract');
  assert.equal(layerOf('src/utils/format.ts'), 'utils');
  assert.equal(layerOf('src/hooks/useStats.ts'), 'hooks');
  assert.equal(layerOf('src/components/DashboardTab.tsx'), 'ui');
  assert.equal(layerOf('src/features/gateway/ui.tsx'), 'ui');
  assert.equal(layerOf('src/prototypes/UsagePrototype.tsx'), 'prototypes');
  assert.equal(layerOf('src/i18n/zh.ts'), 'i18n');
  assert.equal(layerOf('src/App.tsx'), 'shell');
  assert.equal(layerOf('src/main.tsx'), 'shell');
  assert.equal(layerOf('src/echartsRuntime.ts'), 'infra');
  assert.equal(layerOf('src/devMockTauri.ts'), 'dev-mock');
});

test('utils 反向依赖 component 或 hook 必须报出来', () => {
  const root = fixture({
    'src/utils/report.ts': `import type { Rule } from '../hooks/useRule';\nimport { label } from '../components/Label';\nexport type X = Rule;\n`,
    'src/hooks/useRule.ts': 'export interface Rule { id: string }\n',
    'src/components/Label.tsx': "export const label = () => 'x';\n",
  });
  const violations = findLayerViolations(root, graphOf(root));
  assert.deepEqual(
    violations.map((violation) => `${violation.from} -> ${violation.to}`).sort(),
    ['src/utils/report.ts -> src/components/Label.tsx', 'src/utils/report.ts -> src/hooks/useRule.ts'],
  );
});

test('契约层与 i18n 不得反向依赖实现层', () => {
  const root = fixture({
    'src/types.ts': `import { helper } from './utils/helper';\nexport interface T { a: number }\n`,
    'src/utils/helper.ts': 'export const helper = 1;\n',
    'src/i18n/index.ts': `import { format } from '../utils/format';\nexport const t = (key: string) => key;\n`,
    'src/utils/format.ts': 'export const format = (value: string) => value;\n',
  });
  const signatures = findLayerViolations(root, graphOf(root)).map((violation) => `${violation.from} -> ${violation.to}`);
  assert.ok(signatures.includes('src/types.ts -> src/utils/helper.ts'));
  assert.ok(signatures.includes('src/i18n/index.ts -> src/utils/format.ts'));
});

test('生产代码依赖 src/prototypes 必须报出来，App.tsx 的懒加载路由例外', () => {
  const root = fixture({
    'src/features/gateway/Page.tsx': `import { Seg } from '../../prototypes/prototypeKit';\nexport const Page = () => Seg;\n`,
    'src/App.tsx': `const Usage = lazy(() => import('./prototypes/UsagePrototype'));\nexport default Usage;\n`,
    'src/prototypes/prototypeKit.tsx': 'export const Seg = () => null;\n',
    'src/prototypes/UsagePrototype.tsx': 'export const Usage = () => null;\n',
  });
  const leaks = findPrototypeLeaks(root, graphOf(root));
  assert.deepEqual(leaks.map((leak) => `${leak.from} -> ${leak.to}`), [
    'src/features/gateway/Page.tsx -> src/prototypes/prototypeKit.tsx',
  ]);
});

test('utils 里不得出现 React hook：hook 一律住 src/hooks', () => {
  const root = fixture({
    'src/utils/themeStore.ts': "import { useState } from 'react';\nexport const useThing = () => useState(0);\n",
    'src/utils/pure.ts': "import { format } from './format';\nexport const value = format;\n",
    'src/utils/format.ts': "export const format = (value: string) => value;\n",
    'src/hooks/useThing.ts': "import { useState } from 'react';\nexport const useThing = () => useState(0);\n",
  });
  const offenders = findReactInUtils(root, graphOf(root));
  assert.deepEqual(offenders.map((offender) => offender.from), ['src/utils/themeStore.ts']);
});

test('开发 mock 只能被 main.tsx 加载', () => {
  const root = fixture({
    'src/main.tsx': `const mock = () => import('./devMockTauri');\nexport default mock;\n`,
    'src/components/Widget.tsx': `import { install } from '../devMockTauri';\nexport const Widget = install;\n`,
    'src/devMockTauri.ts': 'export const install = () => undefined;\n',
  });
  const leaks = findDevMockLeaks(root, graphOf(root));
  assert.deepEqual(leaks.map((leak) => `${leak.from} -> ${leak.to}`), [
    'src/components/Widget.tsx -> src/devMockTauri.ts',
  ]);
});

test('互相 import 的两个模块构成依赖环', () => {
  const root = fixture({
    'src/components/A.ts': `import { b } from './B';\nexport const a = b;\n`,
    'src/components/B.ts': `import { a } from './A';\nexport const b = a;\n`,
  });
  const cycles = findCycles(root, graphOf(root));
  assert.equal(cycles.length, 1);
  assert.deepEqual(cycles[0], ['src/components/A.ts', 'src/components/B.ts']);
});

test('Rust 顶层模块成环、领域依赖命令层或根文件都要报；测试代码不算依赖', () => {
  const root = fixture({
    'src-tauri/src/lib.rs': 'mod commands;\nmod quota;\nmod sync;\nmod usage;\npub(crate) fn refresh_all() {}\n',
    'src-tauri/src/commands/mod.rs': 'use crate::usage::rows;\n',
    'src-tauri/src/usage/mod.rs': 'pub fn rows() { crate::commands::helper(); }\n',
    'src-tauri/src/quota.rs': 'use crate::{sync::{self, usage}, other};\nfn f() { crate::refresh_all(); }\n',
    'src-tauri/src/sync.rs': 'use crate::quota::Reading;\n// crate::usage 只在注释里\n#[cfg(test)]\nmod tests {\n    use crate::usage::rows;\n}\n',
  });
  assert.deepEqual([...rustModuleGraph(root).get('sync')], ['quota']);
  assert.deepEqual(findRustModuleCycles(root).map((entry) => entry.signature).sort(), [
    'rust-cycle:quota -> sync',
    'rust-entry:quota -> lib',
    'rust-entry:usage -> commands',
  ]);
});

test('真实仓库的 Rust 顶层模块没有环，也没有谁依赖命令层', () => {
  assert.deepEqual(findRustModuleCycles(), []);
});

test('安卓界面子包成环要报，单向依赖不报', () => {
  const ui = 'apps/android/app/src/main/java/com/jeidorf/tokenledger/mobile/ui';
  const pkg = 'com.jeidorf.tokenledger.mobile.ui';
  const root = fixture({
    [`${ui}/Screen.kt`]: `import ${pkg}.quota.QuotaCard\n`,
    [`${ui}/quota/QuotaCard.kt`]: `import ${pkg}.sources.Tile\nimport ${pkg}.controls.Toggle\n`,
    [`${ui}/sources/Tile.kt`]: `import ${pkg}.quota.QuotaCard\n`,
    [`${ui}/controls/Toggle.kt`]: `import ${pkg}.foundation.Palette\n`,
  });
  assert.deepEqual(
    findAndroidUiPackageCycles(root).map((entry) => entry.signature),
    ['android-ui-cycle:ui/quota -> ui/sources'],
  );
  assert.deepEqual(findAndroidUiPackageCycles(), []);
});

test('合理方向（UI 依赖 hooks/utils/i18n、hooks 依赖 utils）不报违规', () => {
  const root = fixture({
    'src/components/Panel.tsx': `import { useStats } from '../hooks/useStats';\nimport { format } from '../utils/format';\nimport { t } from '../i18n';\nexport const Panel = [useStats, format, t];\n`,
    'src/hooks/useStats.ts': `import { format } from '../utils/format';\nexport const useStats = () => format('x');\n`,
    'src/utils/format.ts': `import { t } from '../i18n';\nexport const format = (value: string) => t(value);\n`,
    'src/i18n/index.ts': 'export const t = (key: string) => key;\n',
  });
  const result = evaluateArchitecture(root, graphOf(root));
  assert.deepEqual(result.violations, []);
  assert.deepEqual(result.staleExemptions, []);
});

test('登记的豁免必须失效即报，避免白名单腐烂', () => {
  const root = fixture({
    'src/utils/a.ts': `import { b } from '../components/B';\nexport const a = b;\n`,
    'src/components/B.ts': 'export const b = 1;\n',
  });
  const result = evaluateArchitecture(root, graphOf(root), [
    { signature: 'src/utils/a.ts -> src/components/B.ts', owner: '测试', reason: '夹具' },
    { signature: 'src/utils/gone.ts -> src/components/B.ts', owner: '测试', reason: '夹具' },
  ]);
  assert.deepEqual(result.violations, []);
  assert.deepEqual(result.staleExemptions.map((entry) => entry.signature), ['src/utils/gone.ts -> src/components/B.ts']);
});

test('真实仓库满足全部门禁判据', () => {
  const result = evaluateArchitecture();
  assert.deepEqual(result.violations, []);
  assert.deepEqual(result.staleExemptions, []);
});

test('测试里的「先 indexOf 再 slice」定位一律报出，并按行定位', () => {
  const root = fixture({});
  const file = path.join(root, 'tests', 'sample.test.mjs');
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, [
    "const a = css.slice(css.indexOf('.a {'));",
    "const b = html.slice(html.indexOf('x'), html.indexOf('y'));",
    "const ok = html.slice(anchored, anchored + 10);",
  ].join('\n'));
  const offenders = findUnanchoredSlices(root, collectTestFiles(root));
  assert.deepEqual(offenders.map((entry) => entry.line), [1, 2]);
});

test('真实仓库的测试定位不再出现未锚定切片', () => {
  assert.deepEqual(findUnanchoredSlices(process.cwd(), collectTestFiles(process.cwd())), []);
});

test('环境变量判据双向比对：漏登记与过期条目都要报', () => {
  const root = fixture({});
  const rust = path.join(root, 'src-tauri', 'src');
  fs.mkdirSync(rust, { recursive: true });
  fs.writeFileSync(path.join(rust, 'a.rs'), [
    "let home = env::var_os(\"HOME\");",
    "let codex = env::var(\"CODEX_HOME\");",
    "let custom = env_dir(\"MAVIS_DATA_DIR\");",
    "const WORKER: &str = \"TOKENLEDGER_LOCK_WORKER_ROOT\";",
  ].join('\n'));
  const docPath = path.join(root, 'docs', 'architecture', 'environment.md');
  fs.mkdirSync(path.dirname(docPath), { recursive: true });
  fs.writeFileSync(docPath, [
    '# 环境变量',
    '<!-- env-vars:start -->',
    '- `HOME`',
    '- `CODEX_HOME`',
    '- `MAVIS_DATA_DIR`',
    '- `TOKENLEDGER_LOCK_WORKER_ROOT`',
    '- `TOKENLEDGER_GONE`',
    '<!-- env-vars:end -->',
    '',
  ].join('\n'));

  const files = collectRustFiles(root);
  assert.deepEqual([...collectEnvironmentNames(files)].sort(), [
    'CODEX_HOME', 'HOME', 'MAVIS_DATA_DIR', 'TOKENLEDGER_LOCK_WORKER_ROOT',
  ]);
  assert.deepEqual([...documentedEnvironmentNames(fs.readFileSync(docPath, 'utf8'))].sort(), [
    'CODEX_HOME', 'HOME', 'MAVIS_DATA_DIR', 'TOKENLEDGER_GONE', 'TOKENLEDGER_LOCK_WORKER_ROOT',
  ]);

  const drift = findEnvironmentDrift(root, files);
  assert.deepEqual(drift.map((entry) => `${entry.kind}:${entry.signature}`).sort(), ['env-stale:TOKENLEDGER_GONE']);
});

test('环境变量清单缺少标记直接报错，而不是静默通过', () => {
  const root = fixture({});
  const rust = path.join(root, 'src-tauri', 'src');
  fs.mkdirSync(rust, { recursive: true });
  fs.writeFileSync(path.join(rust, 'a.rs'), 'fn f() { let _ = env::var("HOME"); }\n');
  const docPath = path.join(root, 'docs', 'architecture', 'environment.md');
  fs.mkdirSync(path.dirname(docPath), { recursive: true });
  fs.writeFileSync(docPath, '# 没有标记\n');
  const drift = findEnvironmentDrift(root, []);
  assert.equal(drift.length, 1);
  assert.equal(drift[0].kind, 'env-doc-missing');
});

test('线协议类型的第二份 struct 必须报出来，权威定义不报', () => {
  const root = fixture({
    'src-tauri/src/gateway/agent_config.rs': `pub struct AgentBackupView {
    pub created_at: String,
    pub original_existed: bool,
    pub restorable_without_force: bool,
}
`,
    // 备份清单的第二份。
    'src-tauri/src/backup_copy.rs': `pub struct SecondBackupView {
    pub created_at: String,
    pub original_existed: bool,
    pub restorable_without_force: bool,
}
`,
    // 接入结果的第二份（四个字段）。
    'src-tauri/src/apply_copy.rs': `pub struct SecondApplyResult {
    pub config_path: String,
    pub changed: bool,
    pub version: String,
    pub backup_created: bool,
}
`,
    // 恢复结果的第二份（三个字段）。
    'src-tauri/src/restore_copy.rs': `pub struct SecondRestoreResult {
    pub config_path: String,
    pub removed: bool,
    pub version: String,
}
`,
    // 字段不全的 struct 不是这三组指纹，不该被误报。
    'src-tauri/src/unrelated.rs': `pub struct Unrelated {
    pub created_at: String,
    pub original_existed: bool,
    pub other: u8,
}
`,
  });
  const drift = findDuplicateWireProtocolStructs(root);
  assert.deepEqual(drift.map((entry) => entry.signature).sort(), [
    'rust-wire-protocol:src-tauri/src/apply_copy.rs#SecondApplyResult',
    'rust-wire-protocol:src-tauri/src/backup_copy.rs#SecondBackupView',
    'rust-wire-protocol:src-tauri/src/restore_copy.rs#SecondRestoreResult',
  ]);
});

test('新增云端原因码而 Kotlin 映射表没跟必须报出来（基线为 0）', () => {
  const root = fixture({
    'docs/contracts/quota-provider-v1.md': [
      '## 4. Reason code',
      '',
      '| Code | 载体 | 含义 | 呈现 | 阶段 |',
      '|---|---|---|---|---|',
      '| `rate_limited` | envelope | 限流 | 显示 LKG | 已实现 |',
      '| `gap_reason_0` | envelope | 新增 | 待定 | 已实现 |',
      '| `legacy_prefix_timeout` | envelope | 桥接超时 | 显示 LKG | 已实现 |',
      '| `retired_reason` | envelope | 已移除 | 无 | 已实现 |',
      '',
      '## 5. Provider 映射',
    ].join(String.fromCharCode(10)),
    // 旧迁移包含 retired_reason，最新迁移已通过 create or replace function 移除它，不应误报。
    'supabase/migrations/001_init.sql': [
      'create or replace function private.quota_snapshot_reason_valid_v1(p_reason text)',
      "  select p_reason in ('rate_limited', 'retired_reason');",
    ].join(String.fromCharCode(10)),
    'supabase/migrations/002_latest.sql': [
      'create or replace function private.quota_snapshot_reason_valid_v1(p_reason text)',
      "  select p_reason in ('rate_limited', 'gap_reason_0', 'legacy_prefix_timeout', 'ok', 'stale');",
    ].join(String.fromCharCode(10)),
    'apps/android/app/src/main/java/com/jeidorf/tokenledger/mobile/ui/foundation/V2Formatters.kt': [
      'internal fun quotaReasonText(reason: String?) = when (reason) {',
      '    "rate_limited" -> QuotaReasonText.RateLimited',
      '    else -> QuotaReasonText.Unknown',
      '}',
    ].join(String.fromCharCode(10)),
    'apps/android/app/src/main/java/com/jeidorf/tokenledger/mobile/LedgerQuotaCardLogic.kt': [
      'internal fun quotaRecoveryGuide(p: QuotaProviderEnvelope) = when (p.reasonCode) {',
      '    "rate_limited" -> QuotaRecoveryGuide.RateLimited',
      '    else -> QuotaRecoveryGuide.Default',
      '}',
    ].join(String.fromCharCode(10)),
    'apps/android/app/src/main/java/com/jeidorf/tokenledger/mobile/QuotaLabels.kt': [
      'internal const val TEST_BRIDGE_PREFIX = "prefix"',
      'internal fun isBridgeFailure(reason: String?) = reason == "legacy_${TEST_BRIDGE_PREFIX}_timeout"',
    ].join(String.fromCharCode(10)),
  });
  const drift = findUnmappedQuotaReasons(root);
  assert.deepEqual(drift.map((entry) => entry.signature), ['quota-reason:gap_reason_0']);
});

test('回落 base 的白名单迁移不能让历史原因码覆盖悄悄丢失', () => {
  const root = fixture({
    'docs/contracts/quota-provider-v1.md': [
      '## 4. Reason code',
      '',
      '| Code | 载体 | 含义 | 呈现 | 阶段 |',
      '|---|---|---|---|---|',
      '| `rate_limited` | envelope | 限流 | 显示 LKG | 已实现 |',
      '| `gap_reason_0` | envelope | 新增 | 待定 | 已实现 |',
      '| `legacy_prefix_timeout` | envelope | 桥接超时 | 显示 LKG | 已实现 |',
      '',
      '## 5. Provider 映射',
    ].join(String.fromCharCode(10)),
    // 较早迁移完整列出历史白名单。
    'supabase/migrations/001_init.sql': [
      'create or replace function private.quota_snapshot_reason_valid_v1(p_reason text)',
      "  select p_reason in ('rate_limited', 'legacy_prefix_timeout');",
    ].join(String.fromCharCode(10)),
    // 最新迁移改为回落：只在入口列出新增码，历史码交给动态复制的 base。
    'supabase/migrations/002_fallback.sql': [
      'create or replace function private.quota_snapshot_reason_valid_v1(p_reason text)',
      "  select p_reason in ('gap_reason_0') or private.quota_snapshot_reason_base_v1(p_reason);",
    ].join(String.fromCharCode(10)),
    'apps/android/app/src/main/java/com/jeidorf/tokenledger/mobile/ui/foundation/V2Formatters.kt': [
      'internal fun quotaReasonText(reason: String?) = when (reason) {',
      '    "rate_limited" -> QuotaReasonText.RateLimited',
      '    else -> QuotaReasonText.Unknown',
      '}',
    ].join(String.fromCharCode(10)),
    'apps/android/app/src/main/java/com/jeidorf/tokenledger/mobile/LedgerQuotaCardLogic.kt':
      'internal fun quotaRecoveryGuide(p: QuotaProviderEnvelope) = when (p.reasonCode) { else -> QuotaRecoveryGuide.Default }',
  });
  const drift = findUnmappedQuotaReasons(root);
  // 新增码与回落前完整列出的历史码都要被核对，不能只看入口里的三个新码。
  assert.deepEqual(drift.map((entry) => entry.signature), [
    'quota-reason:gap_reason_0',
    'quota-reason:legacy_prefix_timeout',
  ]);
});

test('显式重建 base 的迁移新增原因码也必须被核对到', () => {
  const root = fixture({
    'docs/contracts/quota-provider-v1.md': [
      '## 4. Reason code',
      '',
      '| Code | 载体 | 含义 | 呈现 | 阶段 |',
      '|---|---|---|---|---|',
      '| `rate_limited` | envelope | 限流 | 显示 LKG | 已实现 |',
      '| `gap_reason_0` | envelope | 新增 | 待定 | 已实现 |',
      '| `new_base_code` | envelope | base 新增 | 待定 | 已实现 |',
      '',
      '## 5. Provider 映射',
    ].join(String.fromCharCode(10)),
    'supabase/migrations/001_init.sql': [
      'create or replace function private.quota_snapshot_reason_valid_v1(p_reason text)',
      "  select p_reason in ('rate_limited', 'gap_reason_0');",
    ].join(String.fromCharCode(10)),
    'supabase/migrations/002_base.sql': [
      'create or replace function private.quota_snapshot_reason_base_v1(p_reason text)',
      "  select p_reason in ('rate_limited', 'gap_reason_0', 'new_base_code');",
    ].join(String.fromCharCode(10)),
    'supabase/migrations/003_fallback.sql': [
      'create or replace function private.quota_snapshot_reason_valid_v1(p_reason text)',
      "  select p_reason in ('gap_reason_0') or private.quota_snapshot_reason_base_v1(p_reason);",
    ].join(String.fromCharCode(10)),
    'apps/android/app/src/main/java/com/jeidorf/tokenledger/mobile/ui/foundation/V2Formatters.kt': [
      'internal fun quotaReasonText(reason: String?) = when (reason) {',
      '    "rate_limited" -> QuotaReasonText.RateLimited',
      '    else -> QuotaReasonText.Unknown',
      '}',
    ].join(String.fromCharCode(10)),
    'apps/android/app/src/main/java/com/jeidorf/tokenledger/mobile/LedgerQuotaCardLogic.kt':
      'internal fun quotaRecoveryGuide(p: QuotaProviderEnvelope) = when (p.reasonCode) { else -> QuotaRecoveryGuide.Default }',
  });
  const drift = findUnmappedQuotaReasons(root);
  assert.deepEqual(drift.map((entry) => entry.signature), [
    'quota-reason:gap_reason_0',
    'quota-reason:new_base_code',
  ]);
});

test('全部云端原因码都已映射时不报', () => {
  const root = fixture({
    'docs/contracts/quota-provider-v1.md': [
      '## 4. Reason code',
      '',
      '| Code | 载体 | 含义 | 呈现 | 阶段 |',
      '|---|---|---|---|---|',
      '| `rate_limited` | envelope | 限流 | 显示 LKG | 已实现 |',
      '',
      '## 5. Provider 映射',
    ].join(String.fromCharCode(10)),
    'supabase/migrations/001_init.sql': [
      'create or replace function private.quota_snapshot_reason_valid_v1(p_reason text)',
      "  select p_reason in ('rate_limited');",
    ].join(String.fromCharCode(10)),
    'apps/android/app/src/main/java/com/jeidorf/tokenledger/mobile/ui/foundation/V2Formatters.kt': [
      'internal fun quotaReasonText(reason: String?) = when (reason) {',
      '    "rate_limited" -> QuotaReasonText.RateLimited',
      '    else -> QuotaReasonText.Unknown',
      '}',
    ].join(String.fromCharCode(10)),
    'apps/android/app/src/main/java/com/jeidorf/tokenledger/mobile/LedgerQuotaCardLogic.kt':
      'internal fun quotaRecoveryGuide(p: QuotaProviderEnvelope) = when (p.reasonCode) { else -> QuotaRecoveryGuide.Default }',
  });
  assert.deepEqual(findUnmappedQuotaReasons(root), []);
});

test('契约码在前端映射表里缺失必须报出来（零缺口，不留基线）', () => {
  const root = fixture({
    'docs/contracts/quota-provider-v1.md': [
      '## 4. Reason code',
      '',
      '| Code | 载体 | 含义 | 呈现 | 阶段 |',
      '|---|---|---|---|---|',
      '| `rate_limited` | envelope | 限流 | 显示 LKG | 已实现 |',
      '| `brand_new_reason` | envelope | 新增 | 待定 | 已实现 |',
      '',
      '## 5. Provider 映射',
    ].join(String.fromCharCode(10)),
    'src/utils/quotaDisplay.ts': [
      'const QUOTA_REASON_COPY_KEYS = {',
      "  rate_limited: 'quota.reason.rateLimited',",
      '};',
    ].join(String.fromCharCode(10)),
  });
  const drift = findUnmappedFrontendQuotaReasons(root);
  assert.deepEqual(drift.map((entry) => entry.signature), ['frontend-quota-reason:brand_new_reason']);
});

test('命令缺 devMock 必须报出来', () => {
  const root = fixture({
    'src-tauri/src/lib.rs': [
      'tauri::generate_handler![',
      '    commands::alpha,',
      '    commands::beta,',
      '])',
    ].join(String.fromCharCode(10)),
    // alpha 有 mock；beta 没有。handler↔ACL 的一致性由 tests/tauri-command-acl.test.mjs 守。
    'src/devMockTauri.ts': [
      "    case 'alpha':",
      '      return 1;',
    ].join(String.fromCharCode(10)),
  });
  const drift = findCommandRegistryDrift(root);
  assert.deepEqual(drift.map((entry) => entry.signature), ['command-mock:beta']);
});

test('真实仓库里每个注册的命令都有 devMock', () => {
  assert.deepEqual(findCommandRegistryDrift(), []);
});
test('真实仓库里契约码在前端映射表零缺口', () => {
  assert.deepEqual(findUnmappedFrontendQuotaReasons(), []);
});
test('真实仓库里云端原因码都有 Kotlin 映射（零缺口）', () => {
  assert.deepEqual(findUnmappedQuotaReasons(), []);
});

test('真实仓库里三组线协议类型各只有一份定义', () => {
  assert.deepEqual(findDuplicateWireProtocolStructs(), []);
});

test('真实仓库的环境变量清单与代码一致', () => {
  assert.deepEqual(findEnvironmentDrift(process.cwd()), []);
});

test('持久化文件判据双向比对：漏登记与过期条目都要报', () => {
  const root = fixture({});
  const rust = path.join(root, 'src-tauri', 'src');
  fs.mkdirSync(rust, { recursive: true });
  fs.writeFileSync(path.join(rust, 'a.rs'), [
    'const SETTINGS_FILE: &str = "app_settings.json";',
    'const STATE_FILE: &str = "budget_alert_state.json";',
    'const LOCK_FILE: &str = "app_settings.lock.sqlite3";',
  ].join('\n'));
  const docPath = path.join(root, 'docs', 'architecture', 'state-files.md');
  fs.mkdirSync(path.dirname(docPath), { recursive: true });
  fs.writeFileSync(docPath, [
    '# 持久化文件',
    '<!-- state-files:start -->',
    '- `app_settings.json`',
    '- `budget_alert_state.json`',
    '- `gone.json`',
    '<!-- state-files:end -->',
    '',
  ].join('\n'));

  const files = collectRustFiles(root);
  assert.deepEqual([...collectStateFileNames(files)].sort(), [
    'app_settings.json', 'app_settings.lock.sqlite3', 'budget_alert_state.json',
  ]);
  assert.equal(documentedStateFileNames(fs.readFileSync(docPath, 'utf8')).size, 3);

  const drift = findStateFileDrift(root, files);
  assert.deepEqual(drift.map((entry) => `${entry.kind}:${entry.signature}`).sort(), [
    'state-stale:gone.json',
    'state-undocumented:app_settings.lock.sqlite3',
  ]);
});

test('持久化文件清单缺少标记直接报错', () => {
  const root = fixture({});
  const rust = path.join(root, 'src-tauri', 'src');
  fs.mkdirSync(rust, { recursive: true });
  fs.writeFileSync(path.join(rust, 'a.rs'), 'const A_FILE: &str = "a.json";\n');
  const docPath = path.join(root, 'docs', 'architecture', 'state-files.md');
  fs.mkdirSync(path.dirname(docPath), { recursive: true });
  fs.writeFileSync(docPath, '# 没有标记\n');
  const drift = findStateFileDrift(root, collectRustFiles(root));
  assert.equal(drift.length, 1);
  assert.equal(drift[0].kind, 'state-doc-missing');
});

test('真实仓库的持久化文件清单与代码一致', () => {
  assert.deepEqual(findStateFileDrift(process.cwd()), []);
});

test('脚本索引判据双向比对：新脚本未登记、索引里的旧脚本都要报', () => {
  const root = fixture({});
  const scriptsDir = path.join(root, 'scripts');
  fs.mkdirSync(scriptsDir, { recursive: true });
  fs.writeFileSync(path.join(scriptsDir, 'check-a.mjs'), 'export const a = 1;\n');
  fs.writeFileSync(path.join(scriptsDir, 'helper-b.mjs'), 'export const b = 1;\n');
  fs.writeFileSync(path.join(scriptsDir, '.temp.mjs'), '// 临时文件不该进索引\n');
  const docPath = path.join(root, 'docs', 'architecture', 'scripts.md');
  fs.mkdirSync(path.dirname(docPath), { recursive: true });
  fs.writeFileSync(docPath, [
    '# 脚本索引',
    '<!-- scripts:start -->',
    '- `check-a.mjs`',
    '- `gone.mjs`',
    '<!-- scripts:end -->',
    '',
  ].join('\n'));

  assert.deepEqual(collectScriptNames(root), ['check-a.mjs', 'helper-b.mjs']);
  assert.deepEqual([...documentedScriptNames(fs.readFileSync(docPath, 'utf8'))].sort(), ['check-a.mjs', 'gone.mjs']);
  assert.deepEqual(findScriptDrift(root).map((entry) => `${entry.kind}:${entry.signature}`).sort(), [
    'script-stale:gone.mjs',
    'script-undocumented:helper-b.mjs',
  ]);
});

test('真实仓库的脚本索引与目录一致', () => {
  assert.deepEqual(findScriptDrift(process.cwd()), []);
});

test('判据测试覆盖判据：缺测试且未登记、登记了但已有测试、登记了不存在的脚本，三种都要报', () => {
  const root = fixture({});
  const scriptsDir = path.join(root, 'scripts');
  fs.mkdirSync(scriptsDir, { recursive: true });
  for (const name of ['check-tested.mjs', 'check-tested.test.mjs', 'check-untested.mjs', 'check-exempt.mjs', 'run-other.mjs']) {
  fs.writeFileSync(path.join(scriptsDir, name), 'export const x = 1;\n');
  }
  const docPath = path.join(root, 'docs', 'architecture', 'scripts.md');
  fs.mkdirSync(path.dirname(docPath), { recursive: true });
  fs.writeFileSync(docPath, [
    '# 脚本索引',
    '<!-- scripts:start -->',
    '- `check-tested.mjs`',
    '- `check-tested.test.mjs`',
    '- `check-untested.mjs`',
    '- `check-exempt.mjs`',
    '- `run-other.mjs`',
    '<!-- scripts:end -->',
    '',
    '<!-- untested-judges:start -->',
    '- `check-exempt.mjs`',
    '- `check-tested.mjs`',
    '- `gone-judge.mjs`',
    '<!-- untested-judges:end -->',
    '',
  ].join('\n'));

  const drift = findUntestedJudges(root).map((entry) => `${entry.kind}:${entry.signature}`).sort();
  assert.deepEqual(drift, [
    'judge-exception-stale:check-tested.mjs',
    'judge-exception-unknown:gone-judge.mjs',
    'judge-untested:check-untested.mjs',
  ]);
  assert.deepEqual([...documentedUntestedJudges(fs.readFileSync(docPath, 'utf8'))].sort(), [
    'check-exempt.mjs', 'check-tested.mjs', 'gone-judge.mjs',
  ]);
});

test('真实仓库的判据测试覆盖与索引一致', () => {
  assert.deepEqual(findUntestedJudges(process.cwd()), []);
});
function gateFixture(scripts, workflowText, localOnly = []) {
  const root = fixture({});
  fs.writeFileSync(path.join(root, 'package.json'), JSON.stringify({ scripts }));
  const workflows = path.join(root, '.github', 'workflows');
  fs.mkdirSync(workflows, { recursive: true });
  fs.writeFileSync(path.join(workflows, 'ci.yml'), workflowText);
  const docPath = path.join(root, 'docs', 'architecture', 'scripts.md');
  fs.mkdirSync(path.dirname(docPath), { recursive: true });
  fs.writeFileSync(docPath, [
    '# 脚本索引',
    '<!-- local-only-gates:start -->',
    ...localOnly.map((name) => `- \`${name}\` — 夹具理由`),
    '<!-- local-only-gates:end -->',
    '',
  ].join('\n'));
  return root;
}

test('门禁必须跑在 PR 主路径上：CI 没调用就报，调用了就放行', () => {
  const root = gateFixture({
    'test:wired': 'node --test scripts/check-wired.test.mjs',
    'test:orphan': 'node --test scripts/check-orphan.test.mjs',
    'test:not-a-judge': 'node --test tests/other.test.mjs',
    'check:wired': 'node scripts/check-wired.mjs',
  }, 'run: npm run test:wired\nrun: npm run check:wired\n# 注释里提到 test:orphan 不算接入\n');

  const drift = findUnwiredGates(root).map((entry) => `${entry.kind}:${entry.signature}`);
  // 只报「跑判据但 CI 没调用」的那条；普通测试脚本不在此判据范围内，注释也不算接入。
  assert.deepEqual(drift, ['gate-not-in-ci:test:orphan']);
});

test('登记为本地专用的门禁放行，登记了不存在的门禁要报', () => {
  const root = gateFixture({
    'check:local': 'node scripts/check-local.mjs',
  }, 'run: npm run version:check\n', ['check:local', 'check:gone']);

  const drift = findUnwiredGates(root).map((entry) => `${entry.kind}:${entry.signature}`);
  assert.deepEqual(drift, ['local-only-gate-unknown:check:gone']);
});

test('索引缺登记区时判据要报，不能静默放行', () => {
  const root = fixture({});
  fs.writeFileSync(path.join(root, 'package.json'), JSON.stringify({
    scripts: { 'check:x': 'node scripts/check-x.mjs' },
  }));
  const workflows = path.join(root, '.github', 'workflows');
  fs.mkdirSync(workflows, { recursive: true });
  fs.writeFileSync(path.join(workflows, 'ci.yml'), 'run: echo none\n');
  const docPath = path.join(root, 'docs', 'architecture', 'scripts.md');
  fs.mkdirSync(path.dirname(docPath), { recursive: true });
  fs.writeFileSync(docPath, '# 脚本索引\n');

  const drift = findUnwiredGates(root).map((entry) => entry.kind);
  assert.deepEqual(drift, ['local-only-gates-doc-missing']);
});

test('真实仓库的门禁都在 PR 主路径上或登记为本地专用', () => {
  assert.deepEqual(findUnwiredGates(process.cwd()), []);
});

test('memo 组件调 t() 却没有语言订阅会被报出来', () => {
  const root = fixture({});
  const dir = path.join(root, 'src', 'components');
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'Bad.tsx'), [
    "import { memo } from 'react';",
    "import { t } from '../../i18n';",
    "export const Bad = memo(function Bad() { return <b>{t('a')}</b>; });",
  ].join(String.fromCharCode(10)));
  fs.writeFileSync(path.join(dir, 'Good.tsx'), [
    "import { memo } from 'react';",
    "const Good = memo(function Good() { const translate = useT(); return <b>{translate('a')}</b>; });",
  ].join(String.fromCharCode(10)));
  fs.writeFileSync(path.join(dir, 'Plain.tsx'), [
    "export function Plain() { return <b>{t('a')}</b>; }",
  ].join(String.fromCharCode(10)));

  assert.deepEqual(findMemoWithoutLanguageSubscription(root), ['src/components/Bad.tsx']);
});

test('真实仓库里没有「memo 加 t() 却不订阅语言」的组件', () => {
  assert.deepEqual(findMemoWithoutLanguageSubscription(process.cwd()), []);
});

test('脚本索引里写的 npm run 必须真的存在', () => {
  const root = fixture({});
  fs.writeFileSync(path.join(root, 'package.json'), JSON.stringify({
    scripts: { 'test:copy': 'node --test scripts/x.test.mjs', 'check:copy': 'node scripts/x.mjs' },
  }));
  const docPath = path.join(root, 'docs', 'architecture', 'scripts.md');
  fs.mkdirSync(path.dirname(docPath), { recursive: true });
  fs.writeFileSync(docPath, [
    '# 脚本索引',
    '| `x.mjs` | 说明 | `npm run check:copy` |',
    '| `y.mjs` | 说明 | `npm run check:gone` |',
    '',
  ].join(String.fromCharCode(10)));

  const drift = findDocScriptRefs(root).map((entry) => `${entry.kind}:${entry.signature}`);
  assert.deepEqual(drift, ['doc-script-missing:check:gone']);
});

test('真实仓库的脚本索引没有指向不存在的 npm 脚本', () => {
  assert.deepEqual(findDocScriptRefs(process.cwd()), []);
});

test('状态页上的数字与实测不一致要报出来', () => {
  const root = fixture({});
  const arch = path.join(root, 'docs', 'architecture');
  fs.mkdirSync(arch, { recursive: true });
  fs.writeFileSync(path.join(arch, 'decisions.md'), [
    '## ADR-ARCH-001 甲',
    '## ADR-ARCH-002 乙',
    '',
  ].join(String.fromCharCode(10)));
  fs.writeFileSync(path.join(arch, 'hardcoded-copy-baseline.json'), JSON.stringify({ 'a.ts': 2, 'b.ts': 3 }));
  fs.mkdirSync(path.join(root, 'src-tauri/src/commands'), { recursive: true });
  fs.writeFileSync(
    path.join(root, 'src-tauri/src/commands/mod.rs'),
    ['a', 'b', 'c', ''].join(String.fromCharCode(10)),
  );
  fs.writeFileSync(path.join(arch, 'README.md'), [
    '| 结构决策 | **5 条 ADR** |',
    '| 最大的 Rust 文件 | `commands/mod.rs` **3 行** |',
    '| 文案棘轮 | 起点 → **5 条 / 2 文件** |',
    '',
  ].join(String.fromCharCode(10)));

  const drift = findStatusPageDrift(root).map((entry) => `${entry.kind}:${entry.detail}`);
  // ADR 实测 2 条、mod.rs 实测 3 行（与页面一致）、文案 5 条 / 2 文件（一致）——只有 ADR 那条错。
  assert.deepEqual(drift, ['status-adr-count:状态页写 5，实测 2']);
});

test('状态页里每一处「路径 + 行数」都核，而不只是最大的那个', () => {
  const root = fixture({});
  const arch = path.join(root, 'docs', 'architecture');
  fs.mkdirSync(arch, { recursive: true });
  fs.mkdirSync(path.join(root, 'src-tauri', 'src', 'gateway'), { recursive: true });
  fs.writeFileSync(path.join(arch, 'decisions.md'), ['## ADR-ARCH-001 甲', ''].join(String.fromCharCode(10)));
  fs.writeFileSync(path.join(arch, 'hardcoded-copy-baseline.json'), JSON.stringify({}));
  fs.writeFileSync(path.join(root, 'src-tauri', 'src', 'commands.rs'), ['a', 'b', ''].join(String.fromCharCode(10)));
  fs.writeFileSync(path.join(root, 'src-tauri', 'src', 'gateway', 'server.rs'), ['a', 'b', 'c', ''].join(String.fromCharCode(10)));
  fs.writeFileSync(path.join(arch, 'README.md'), [
    '| 结构决策 | **1 条 ADR** |',
    '| 最大的 Rust 文件 | `commands.rs` **2 行** |',
    '| 其次 | `gateway/server.rs` 9 |',
    '| 通配不算 | `Ledger*.kt` 最大 403 |',
    '',
  ].join(String.fromCharCode(10)));
  const drift = findStatusPageDrift(root).map((entry) => entry.detail);
  // 第一条（最大的那个）对；第二条（其次）错——旧判据只核第一条，会漏掉它。
  assert.deepEqual(drift, ['状态页写 9，实测 3']);
});

test('真实仓库的状态页数字与实测一致', () => {
  assert.deepEqual(findStatusPageDrift(process.cwd()), []);
});

function writeDecisions(root, indexLines, headings) {
  const arch = path.join(root, 'docs', 'architecture');
  fs.mkdirSync(arch, { recursive: true });
  fs.writeFileSync(path.join(arch, 'decisions.md'), [
    '# 结构决策记录',
    '',
    '## 索引',
    '',
    ...indexLines,
    '',
    '---',
    '',
    ...headings.flatMap((heading) => [`## ${heading}`, '', '正文。', '']),
  ].join(String.fromCharCode(10)));
}

test('ADR 没进索引要报出来', () => {
  const root = fixture({});
  writeDecisions(
    root,
    ['- [ADR-ARCH-001](#adr-arch-001) 甲'],
    ['ADR-ARCH-001 甲', 'ADR-ARCH-002 乙'],
  );
  const drift = findAdrDrift(root).map((entry) => `${entry.kind}:${entry.detail}`);
  assert.deepEqual(drift, ['adr-index-missing:1 条 ADR 没进索引：ADR-ARCH-002']);
});

test('引用了不存在的 ADR 编号要报出来', () => {
  const root = fixture({});
  writeDecisions(root, ['- [ADR-ARCH-001](#adr-arch-001) 甲'], ['ADR-ARCH-001 甲']);
  fs.writeFileSync(path.join(root, 'docs', 'architecture', 'notes.md'), [
    '见 ADR-ARCH-001 与 ADR-ARCH-172。',
    '',
  ].join(String.fromCharCode(10)));
  const drift = findAdrDrift(root).map((entry) => `${entry.kind}:${entry.detail}`);
  assert.deepEqual(drift, ['adr-reference-dangling:1 处引用了不存在的 ADR：ADR-ARCH-172（docs/architecture/notes.md）']);
});

test('ADR 的区间标题覆盖区间内的编号', () => {
  const root = fixture({});
  writeDecisions(
    root,
    ['- [ADR-ARCH-088～090](#adr-arch-088-090) 三个大文件'],
    ['ADR-ARCH-088～090 三个大文件'],
  );
  fs.writeFileSync(path.join(root, 'docs', 'architecture', 'notes.md'), [
    '见 ADR-ARCH-089 与 ADR-ARCH-090。',
    '',
  ].join(String.fromCharCode(10)));
  assert.deepEqual(findAdrDrift(root), []);
});

test('ADR 编号比较不区分前导零', () => {
  const root = fixture({});
  writeDecisions(root, ['- [ADR-ARCH-089](#adr-arch-089) 甲'], ['ADR-ARCH-089 甲']);
  fs.writeFileSync(path.join(root, 'docs', 'architecture', 'notes.md'), [
    '见 ADR-ARCH-89。',
    '',
  ].join(String.fromCharCode(10)));
  assert.deepEqual(findAdrDrift(root), []);
});

test('真实仓库的 ADR 索引完整且没有悬空引用', () => {
  assert.deepEqual(findAdrDrift(process.cwd()), []);
});

test('当前事实类文档引用了不存在的路径要报出来', () => {
  const root = fixture({});
  fs.mkdirSync(path.join(root, 'docs', 'architecture'), { recursive: true });
  fs.mkdirSync(path.join(root, 'src', 'utils'), { recursive: true });
  fs.writeFileSync(path.join(root, 'src', 'utils', 'a.ts'), 'export const a = 1;\n');
  fs.writeFileSync(path.join(root, 'docs', 'DESIGN.md'), [
    '现状：规则在 `src/utils/a.ts`。',
    '失效：地图写着 `src/utils/gone.ts`。',
    '拟建：`src/utils/future.ts` 还没落地。',
    '裸名与运行时文件不算：`runner.rs` 与 `prices.overrides-state.json`。',
    '相对链接：[契约](contracts/ok-v1.md) 与 [坏的](contracts/gone-v1.md)。',
    '',
  ].join(String.fromCharCode(10)));
  fs.mkdirSync(path.join(root, 'docs', 'contracts'), { recursive: true });
  fs.writeFileSync(path.join(root, 'docs', 'contracts', 'ok-v1.md'), ['# 甲', ''].join(String.fromCharCode(10)));
  const drift = findDocPathDrift(root).map((entry) => entry.signature);
  // 反引号里的根相对路径与 markdown 相对链接都核；后者按文档所在目录解析。
  assert.deepEqual(drift, ['docs/DESIGN.md:src/utils/gone.ts', 'docs/DESIGN.md:contracts/gone-v1.md']);
});

test('开工必读的三份文档也纳入路径判据', () => {
  const root = fixture({});
  fs.writeFileSync(path.join(root, 'AGENTS.md'), ['见 [协作](CONTRIBUTING-GONE.md)。', ''].join(String.fromCharCode(10)));
  const drift = findDocPathDrift(root).map((entry) => entry.kind);
  assert.deepEqual(drift, ['doc-link-missing']);
});

test('历史性文档（decisions / history）不参与路径判据', () => {
  const root = fixture({});
  fs.mkdirSync(path.join(root, 'docs', 'architecture'), { recursive: true });
  fs.writeFileSync(path.join(root, 'docs', 'architecture', 'history.md'), [
    '| 当时 `src/utils/moved.ts` 长在组件里 | 已迁走 | — |',
    '',
  ].join(String.fromCharCode(10)));
  assert.deepEqual(findDocPathDrift(root), []);
});

test('真实仓库的当前事实类文档没有失效路径', () => {
  assert.deepEqual(findDocPathDrift(process.cwd()), []);
});

test('索引里写的自测条数与测试文件不符要报出来', () => {
  const root = fixture({});
  fs.mkdirSync(path.join(root, 'docs', 'architecture'), { recursive: true });
  fs.mkdirSync(path.join(root, 'scripts'), { recursive: true });
  fs.writeFileSync(path.join(root, 'scripts', 'check-a.test.mjs'), [
    "test('甲', () => {});",
    "test('乙', () => {});",
    '',
  ].join(String.fromCharCode(10)));
  fs.writeFileSync(path.join(root, 'docs', 'architecture', 'scripts.md'), [
    '| 判据 | 配套测试 | 状态 |',
    '| `check-a.mjs` | `check-a.test.mjs` | 3 条 |',
    '| `check-b.mjs` | `check-b.test.mjs` | 4 条 |',
    '',
  ].join(String.fromCharCode(10)));
  const drift = findTestCountDrift(root).map((entry) => `${entry.kind}:${entry.detail}`);
  assert.deepEqual(drift, [
    'test-count-drift:索引写 check-a.mjs 有 3 条自测，check-a.test.mjs 里实际 2 条',
    'test-count-missing:索引列出 check-b.test.mjs，但文件不存在',
  ]);
});

test('真实仓库的脚本索引自测条数与测试文件一致', () => {
  assert.deepEqual(findTestCountDrift(process.cwd()), []);
});

test('设计文档写的「当前 schema 版本」与代码不符要报出来', () => {
  const root = fixture({});
  fs.mkdirSync(path.join(root, 'docs'), { recursive: true });
  fs.mkdirSync(path.join(root, 'src-tauri', 'src'), { recursive: true });
  fs.writeFileSync(path.join(root, 'src-tauri', 'src', 'db.rs'), [
    'const A_SCHEMA_VERSION: i64 = 3;',
    'const B_SCHEMA_VERSION: i64 = 7;',
    '',
  ].join(String.fromCharCode(10)));
  fs.writeFileSync(path.join(root, 'docs', 'DESIGN.md'), [
    '`db.rs`（SQLite 与 schema 迁移，当前 v5）。',
    '',
  ].join(String.fromCharCode(10)));
  const drift = findSchemaVersionDrift(root).map((entry) => entry.detail);
  assert.deepEqual(drift, ['DESIGN.md 写「当前 v5」，db.rs 里最大的是 v7']);
});

test('真实仓库的 schema 版本说法与代码一致', () => {
  assert.deepEqual(findSchemaVersionDrift(process.cwd()), []);
});

test('顶层模块没进架构地图要报出来', () => {
  const root = fixture({});
  fs.mkdirSync(path.join(root, 'docs', 'architecture'), { recursive: true });
  fs.mkdirSync(path.join(root, 'src-tauri', 'src'), { recursive: true });
  for (const name of ['alpha.rs', 'beta.rs', 'main.rs', 'alpha_tests.rs']) {
    fs.writeFileSync(path.join(root, 'src-tauri', 'src', name), '// stub\n');
  }
  fs.writeFileSync(path.join(root, 'docs', 'architecture', 'architecture-map.md'), [
    '| 领域 | `alpha.rs` |',
    '',
  ].join(String.fromCharCode(10)));
  const drift = findMapModuleDrift(root).map((entry) => entry.detail);
  // main.rs 与 *_tests.rs 不算「可以拿来用的模块」。
  assert.deepEqual(drift, ['1 个顶层模块没进架构地图：beta.rs']);
});

test('真实仓库的每个顶层模块都进了架构地图', () => {
  assert.deepEqual(findMapModuleDrift(process.cwd()), []);
});

test('安卓侧的加密信封不允许出现第三份实现', () => {
  const root = fixture({});
  const dir = path.join(root, 'apps', 'android', 'app', 'src', 'main', 'java', 'app');
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'AesGcmPreferenceCipher.kt'), 'val c = Cipher.getInstance("AES/GCM/NoPadding")\n');
  fs.writeFileSync(path.join(dir, 'SessionStore.kt'), 'val c = Cipher.getInstance("AES/GCM/NoPadding")\n');
  fs.writeFileSync(path.join(dir, 'CopyCache.kt'), 'val c = Cipher.getInstance("AES/GCM/NoPadding")\n');
  fs.writeFileSync(path.join(dir, 'Plain.kt'), 'val x = 1\n');
  const drift = findAndroidCipherDrift(root).map((entry) => entry.detail);
  // 共享信封与 SessionStore 是白名单；第三份要报出来。
  assert.equal(drift.length, 1);
  assert.match(drift[0], /CopyCache\.kt/u);
  // 报错正文里会列出白名单两处（说明「哪些是允许的」），所以只断言「违规清单里没有 SessionStore」。
  assert.doesNotMatch(drift[0].split('又写了一遍：')[1] ?? '', /SessionStore/u);
});

test('真实仓库的安卓加密信封只在白名单两处', () => {
  assert.deepEqual(findAndroidCipherDrift(process.cwd()), []);
});

test('没有被任何代码或文档引用的契约要报出来', () => {
  const root = fixture({});
  fs.mkdirSync(path.join(root, 'docs', 'contracts'), { recursive: true });
  fs.mkdirSync(path.join(root, 'docs', 'architecture'), { recursive: true });
  fs.mkdirSync(path.join(root, 'src'), { recursive: true });
  fs.writeFileSync(path.join(root, 'docs', 'contracts', 'used-v1.md'), '# 甲\n');
  fs.writeFileSync(path.join(root, 'docs', 'contracts', 'orphan-v1.md'), '# 乙\n');
  fs.writeFileSync(path.join(root, 'src', 'a.ts'), '// 见 used-v1 的实现\n');
  const drift = findUnreferencedContracts(root).map((entry) => entry.detail);
  assert.equal(drift.length, 1);
  assert.match(drift[0], /orphan-v1/u);
});

test('真实仓库的每份契约都被引用', () => {
  assert.deepEqual(findUnreferencedContracts(process.cwd()), []);
});

test('判据的测试只跑真实仓库、不构造违规样本要报出来', () => {
  const root = fixture({});
  fs.mkdirSync(path.join(root, 'scripts'), { recursive: true });
  fs.writeFileSync(path.join(root, 'scripts', 'check-architecture.mjs'), [
    'export function findAlpha(root) { return []; }',
    'export function findBeta(root) { return []; }',
    '',
  ].join(String.fromCharCode(10)));
  fs.writeFileSync(path.join(root, 'scripts', 'check-architecture.test.mjs'), [
    "test('甲的违规样本', () => {",
    '  const root = fixture({});',
    '  findAlpha(root);',
    '});',
    '',
    "test('乙只跑真实仓库', () => {",
    '  findBeta(process.cwd());',
    '});',
    '',
  ].join(String.fromCharCode(10)));
  const drift = findJudgeWithoutViolationFixture(root).map((entry) => entry.detail);
  assert.equal(drift.length, 1);
  assert.match(drift[0], /findBeta/u);
  assert.doesNotMatch(drift[0], /findAlpha/u);
});

test('真实仓库的每条判据都有构造违规的测试', () => {
  assert.deepEqual(findJudgeWithoutViolationFixture(process.cwd()), []);
});

test('安卓偏好文件没登记进 state-files.md 要报出来', () => {
  const root = fixture({});
  fs.mkdirSync(path.join(root, 'docs', 'architecture'), { recursive: true });
  const dir = path.join(root, 'apps', 'android', 'app', 'src', 'main', 'java', 'app');
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'Store.kt'), [
    'internal object Store {',
    '    private const val PREFS_NAME = "tokenledger_known"',
    '    private const val PREFS = "tokenledger_unknown"',
    '    private val raw = ctx.getSharedPreferences("tokenledger_session", 0)',
    '}',
    '',
  ].join(String.fromCharCode(10)));
  fs.writeFileSync(path.join(root, 'docs', 'architecture', 'state-files.md'), [
    '| `tokenledger_known` | 已登记 |',
    '| `tokenledger_session` | 已登记 |',
    '',
  ].join(String.fromCharCode(10)));
  const drift = findAndroidStateDrift(root).map((entry) => entry.detail);
  assert.equal(drift.length, 1);
  assert.match(drift[0], /tokenledger_unknown/u);
  assert.doesNotMatch(drift[0], /tokenledger_known/u);
});

test('真实仓库的安卓偏好文件都登记在 state-files.md', () => {
  assert.deepEqual(findAndroidStateDrift(process.cwd()), []);
});

test('CI 跑而本地门禁不跑的步骤要报出来（豁免表里的不算）', () => {
  const root = fixture({});
  fs.mkdirSync(path.join(root, '.github', 'workflows'), { recursive: true });
  fs.mkdirSync(path.join(root, 'scripts'), { recursive: true });
  fs.writeFileSync(path.join(root, '.github', 'workflows', 'ci.yml'), [
    'jobs:',
    '  a:',
    '    steps:',
    '      # 注释里提到 npm run check 不算一步',
    '      - run: npm run typecheck',
    '      - run: npm run typecheck:e2e',
    '      - run: npm run test:e2e',
    '      - run: npm run build',
    '',
  ].join(String.fromCharCode(10)));
  fs.writeFileSync(path.join(root, 'scripts', 'run-checks.mjs'), [
    "const steps = [",
    "  ['TypeScript', npm, ['run', 'typecheck']],",
    "];",
    '',
  ].join(String.fromCharCode(10)));
  const drift = findGateParityDrift(root).map((entry) => entry.detail);
  assert.equal(drift.length, 1);
  // typecheck 本地有；test:e2e 与 build 在豁免表里；只剩 typecheck:e2e。
  assert.match(drift[0], /typecheck:e2e/u);
  // 只看「：」后面的清单部分——说明文字里本来就有「npm run check」。
  // 不排除 `check\b`：它会被 `typecheck:` 里的 `check` 命中。真正的假阳性（YAML 注释里的
  // `npm run check`）已由剥注释解决，那条由下面「真实仓库」的用例守着。
  const listed = drift[0].split('步骤：')[1] ?? '';
  assert.doesNotMatch(listed, /test:e2e|build/u);
});

test('真实仓库的本地门禁覆盖了 CI 里不需要外部环境的每一步', () => {
  assert.deepEqual(findGateParityDrift(process.cwd()), []);
});

test('required-gates 点名了不存在的门禁要报出来（伪门禁除外）', () => {
  const root = fixture({});
  fs.mkdirSync(path.join(root, 'scripts'), { recursive: true });
  fs.writeFileSync(path.join(root, 'package.json'), JSON.stringify({
    scripts: { typecheck: 'tsc', 'test:unit': 'vitest run' },
  }));
  fs.writeFileSync(path.join(root, 'scripts', 'check-required-gates.mjs'), [
    'export const RULES = [',
    "  { id: 'a', gates: ['typecheck', 'test:unit'] },",
    "  { id: 'b', gates: ['typecheck:e2e', 'diff-check'] },",
    '];',
    '',
  ].join(String.fromCharCode(10)));
  const drift = findRequiredGateDrift(root).map((entry) => entry.detail);
  assert.equal(drift.length, 1);
  assert.match(drift[0], /typecheck:e2e/u);
  // diff-check 是伪门禁（由 `git diff --check` 承载），不该报。
  assert.doesNotMatch(drift[0].split('门禁：')[1] ?? '', /diff-check/u);
});

test('真实仓库的 required-gates 全部存在（或登记为伪门禁）', () => {
  assert.deepEqual(findRequiredGateDrift(process.cwd()), []);
});

test('文档里写了不存在的 npm 脚本要报出来（历史文档与占位写法除外）', () => {
  const root = fixture({});
  fs.mkdirSync(path.join(root, 'docs', 'architecture'), { recursive: true });
  fs.writeFileSync(path.join(root, 'package.json'), JSON.stringify({
    scripts: { build: 'tauri build', typecheck: 'tsc' },
  }));
  fs.writeFileSync(path.join(root, 'README.md'), [
    '```bash',
    'npm run build',
    'npm run tauri build',
    '```',
    '占位：`npm run X`、`npm run check:`。',
    '',
  ].join(String.fromCharCode(10)));
  fs.writeFileSync(path.join(root, 'docs', 'architecture', 'history.md'), [
    '当时用的是 npm run build:all:local（已删除）',
    '',
  ].join(String.fromCharCode(10)));
  const drift = findDocScriptDrift(root).map((entry) => entry.signature);
  assert.deepEqual(drift, ['npm run tauri']);
});

test('真实仓库的文档只写存在的 npm 脚本', () => {
  assert.deepEqual(findDocScriptDrift(process.cwd()), []);
});

test('cargo test 没带 --test-threads=1 要报出来（脚本、CI、文档都算）', () => {
  const root = fixture({});
  fs.mkdirSync(path.join(root, '.github', 'workflows'), { recursive: true });
  fs.writeFileSync(path.join(root, 'package.json'), JSON.stringify({
    scripts: {
      'test:rust': 'cargo test --manifest-path src-tauri/Cargo.toml -- --test-threads=1',
      'test:rust:loose': 'cargo test --manifest-path src-tauri/Cargo.toml',
    },
  }));
  fs.writeFileSync(path.join(root, '.github', 'workflows', 'ci.yml'), [
    'jobs:',
    '  a:',
    '    steps:',
    '      - run: cargo test --manifest-path src-tauri/Cargo.toml',
    '      - run: cargo test --manifest-path src-tauri/Cargo.toml -- --test-threads=1',
    '',
  ].join(String.fromCharCode(10)));
  fs.writeFileSync(path.join(root, 'AGENTS.md'), [
    '## 本机速查',
    '- Rust 测试：`cargo test --manifest-path src-tauri/Cargo.toml`',
    '- `cargo test` / `cargo clippy` 前先 `mkdir -p dist`。',
    '',
  ].join(String.fromCharCode(10)));
  const drift = findCargoTestInvocationDrift(root).map((entry) => entry.detail);
  assert.equal(drift.length, 1);
  assert.match(drift[0], /package\.json#test:rust:loose/u);
  assert.match(drift[0], /ci\.yml/u);
  assert.match(drift[0], /AGENTS\.md/u);
  // 合规的那个脚本（`test:rust`）不该出现；只数 package.json 的出现次数更稳——标签本身带冒号，
  // 用 `/test:rust:/` 会把 `test:rust:loose` 也算进去。
  assert.equal((drift[0].match(/package\.json#/gu) ?? []).length, 1);
});

test('真实仓库里所有 cargo test 调用都带 --test-threads=1', () => {
  assert.deepEqual(findCargoTestInvocationDrift(process.cwd()), []);
});

test('README 声明的 Node 主版本、engines 与 CI 三者不一致要报出来', () => {
  const root = fixture({});
  fs.mkdirSync(path.join(root, '.github', 'workflows'), { recursive: true });
  fs.writeFileSync(path.join(root, 'package.json'), JSON.stringify({ engines: { node: '>=18' } }));
  fs.writeFileSync(path.join(root, 'rust-toolchain.toml'), ['[toolchain]', 'channel = "1.96.0"', ''].join(String.fromCharCode(10)));
  fs.writeFileSync(path.join(root, 'README.md'), [
    '需要 Node.js 22+、Rust 1.96+。',
    '',
  ].join(String.fromCharCode(10)));
  fs.writeFileSync(path.join(root, '.github', 'workflows', 'ci.yml'), [
    'jobs:',
    '  a:',
    '    steps:',
    '      - uses: actions/setup-node@v4',
    '        with:',
    '          node-version: 20',
    '      - uses: dtolnay/rust-toolchain@1.94.0',
    '',
  ].join(String.fromCharCode(10)));
  const drift = findToolchainDrift(root).map((entry) => entry.kind);
  assert.deepEqual(drift.sort(), ['node-engine-drift', 'node-engine-drift-ci', 'rust-toolchain-drift']);
});

test('真实仓库的 Node 与 Rust 版本在文档、配置与 CI 里一致', () => {
  assert.deepEqual(findToolchainDrift(process.cwd()), []);
});


test('安卓资源没人引用要报出来（字符串与文件资源都算）', () => {
  const root = fixture({});
  const res = path.join(root, 'apps', 'android', 'app', 'src', 'main', 'res');
  fs.mkdirSync(path.join(res, 'values'), { recursive: true });
  fs.mkdirSync(path.join(res, 'drawable'), { recursive: true });
  const code = path.join(root, 'apps', 'android', 'app', 'src', 'main', 'java');
  fs.mkdirSync(code, { recursive: true });
  fs.writeFileSync(path.join(res, 'values', 'strings.xml'), [
    '<resources>',
    '  <string name="used_title">已用</string>',
    '  <string name="dead_title">没人用</string>',
    '</resources>',
    '',
  ].join(String.fromCharCode(10)));
  fs.writeFileSync(path.join(res, 'drawable', 'used_icon.xml'), '<shape />');
  fs.writeFileSync(path.join(res, 'drawable', 'dead_icon.xml'), '<shape />');
  fs.writeFileSync(path.join(code, 'Screen.kt'), [
    'val title = R.string.used_title',
    'val icon = R.drawable.used_icon',
    '',
  ].join(String.fromCharCode(10)));
  const drift = findAndroidUnusedResourceDrift(root).map((entry) => entry.signature).sort();
  assert.deepEqual(drift, ['drawable/dead_icon', 'string/dead_title']);
});

test('真实仓库的安卓资源全部有引用', () => {
  assert.deepEqual(findAndroidUnusedResourceDrift(process.cwd()), []);
});

test('设计令牌没人读要报出来（@theme 里的不算）', () => {
  const root = fixture({});
  const styles = path.join(root, 'src', 'styles');
  fs.mkdirSync(styles, { recursive: true });
  fs.writeFileSync(path.join(styles, 'tokens.css'), [
    ':root {',
    '  --used: 1px;',
    '  --dead: 2px;',
    '  --theme-only: 3px;',
    '}',
    '@theme {',
    '  --color-x: #fff;',
    '}',
    '.a { gap: var(--used); }',
    '',
  ].join(String.fromCharCode(10)));
  const drift = findDeadDesignTokenDrift(root).map((entry) => entry.signature).sort();
  assert.deepEqual(drift, ['--dead', '--theme-only']);
});

test('真实仓库的设计令牌全部有引用', () => {
  assert.deepEqual(findDeadDesignTokenDrift(process.cwd()), []);
});

test('安卓字符串资源缺译文或多译文都要报出来', () => {
  const root = fixture({});
  const res = path.join(root, 'apps', 'android', 'app', 'src', 'main', 'res');
  fs.mkdirSync(path.join(res, 'values'), { recursive: true });
  fs.mkdirSync(path.join(res, 'values-en'), { recursive: true });
  fs.mkdirSync(path.join(res, 'values-night'), { recursive: true });
  fs.writeFileSync(path.join(res, 'values', 'strings.xml'), [
    '<resources>',
    '  <string name="paired">成对</string>',
    '  <string name="only_zh">只有中文</string>',
    '</resources>',
    '',
  ].join(String.fromCharCode(10)));
  fs.writeFileSync(path.join(res, 'values-en', 'strings.xml'), [
    '<resources>',
    '  <string name="paired">paired</string>',
    '  <string name="only_en">only English</string>',
    '</resources>',
    '',
  ].join(String.fromCharCode(10)));
  // 夜间模式只写差异，天然是子集，不该被当成缺译文。
  fs.writeFileSync(path.join(res, 'values-night', 'strings.xml'), [
    '<resources>',
    '  <string name="paired">夜间</string>',
    '</resources>',
    '',
  ].join(String.fromCharCode(10)));
  const drift = findAndroidStringLocaleDrift(root).map((entry) => entry.signature).sort();
  assert.deepEqual(drift, ['values-en:only_en', 'values-en:only_zh']);
});

test('真实仓库的安卓字符串资源中英成对', () => {
  assert.deepEqual(findAndroidStringLocaleDrift(process.cwd()), []);
});

test('安卓字符串里的 Kotlin 插值与跨语言占位符不一致要报出来', () => {
  const root = fixture({});
  const res = path.join(root, 'apps', 'android', 'app', 'src', 'main', 'res');
  fs.mkdirSync(path.join(res, 'values'), { recursive: true });
  fs.mkdirSync(path.join(res, 'values-en'), { recursive: true });
  fs.writeFileSync(path.join(res, 'values', 'strings.xml'), [
    '<resources>',
    '  <string name="ambient">${ambientMode.label} · 墨水屏</string>',
    '  <string name="subtitle">云看板 · v%1$s</string>',
    '  <string name="count">已用 %1$s / %2$s</string>',
    '</resources>',
    '',
  ].join(String.fromCharCode(10)));
  fs.writeFileSync(path.join(res, 'values-en', 'strings.xml'), [
    '<resources>',
    '  <string name="ambient">%1$s · e-ink</string>',
    '  <string name="subtitle">Dashboard · v%1$s</string>',
    '  <string name="count">Used %1$s</string>',
    '</resources>',
    '',
  ].join(String.fromCharCode(10)));
  const drift = findAndroidStringPlaceholderDrift(root).map((entry) => entry.signature).sort();
  assert.deepEqual(drift, ['values-en:count', 'values:ambient']);
});

test('占位符判据要区分转换类型、隐式参数个数与字面百分号', () => {
  const root = fixture({});
  const res = path.join(root, 'apps', 'android', 'app', 'src', 'main', 'res');
  fs.mkdirSync(path.join(res, 'values'), { recursive: true });
  fs.mkdirSync(path.join(res, 'values-en'), { recursive: true });
  fs.writeFileSync(path.join(res, 'values', 'strings.xml'), [
    '<resources>',
    '  <string name="typed">已用 %1$s</string>',
    '  <string name="implicit">已用 %s</string>',
    '  <string name="percent">完成 %1$d%%</string>',
    '  <string name="reordered">占%1$s %2$s</string>',
    '</resources>',
    '',
  ].join(String.fromCharCode(10)));
  fs.writeFileSync(path.join(res, 'values-en', 'strings.xml'), [
    '<resources>',
    '  <string name="typed">%1$d used</string>',
    '  <string name="implicit">%s %s used</string>',
    '  <string name="percent">%1$d%% done</string>',
    '  <string name="reordered">%2$s of %1$s</string>',
    '</resources>',
    '',
  ].join(String.fromCharCode(10)));
  const drift = findAndroidStringPlaceholderDrift(root).map((entry) => entry.signature).sort();
  // `%1$s` 与 `%1$d` 序号相同但转换类型不同；`%s` 与 `%s %s` 隐式参数个数不同。两者都必须报。
  // `reordered` 是英译合法的语序调整：序号集合相同，不该报。
  assert.deepEqual(drift, ['values-en:implicit', 'values-en:typed']);
});

test('真实仓库的安卓字符串占位符跨语言一致且无插值', () => {
  assert.deepEqual(findAndroidStringPlaceholderDrift(process.cwd()), []);
});

test('安卓直连 Supabase 表（而不是走 RPC）要报出来', () => {
  const root = fixture({});
  const dir = path.join(root, 'apps', 'android', 'app', 'src', 'main', 'java', 'com', 'jeidorf', 'tokenledger', 'mobile');
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'Gateway.kt'), [
    'val a = "/rest/v1/rpc/get_dashboard_stats_v2"',
    'val b = "/rest/v1/token_logs?select=*"',
    '',
  ].join(String.fromCharCode(10)));
  const drift = findAndroidDirectTableDrift(root).map((entry) => entry.detail);
  assert.equal(drift.length, 1);
  assert.match(drift[0], /token_logs/u);
  assert.doesNotMatch(drift[0], /rpc\/get_dashboard/u);
});

test('真实仓库的安卓只走 RPC，没有直连表', () => {
  assert.deepEqual(findAndroidDirectTableDrift(process.cwd()), []);
});

test('耗时的两种精度用错了地方要报出来（诊断只进网关页，用户精度不进网关页）', () => {
  const root = fixture({});
  fs.mkdirSync(path.join(root, 'src', 'features', 'gateway'), { recursive: true });
  fs.mkdirSync(path.join(root, 'src', 'components'), { recursive: true });
  fs.writeFileSync(path.join(root, 'src', 'features', 'gateway', 'Logs.tsx'), [
    'const a = formatLatencyDetailed(entry.latencyMs);',
    'const b = formatLatency(entry.latencyMs);',
    '',
  ].join(String.fromCharCode(10)));
  fs.writeFileSync(path.join(root, 'src', 'components', 'Detail.tsx'), [
    'const c = formatLatency(row.latencyMs);',
    'const d = formatLatencyDetailed(row.latencyMs);',
    '',
  ].join(String.fromCharCode(10)));
  const drift = findLatencyPrecisionDrift(root).map((entry) => entry.signature).sort();
  assert.deepEqual(drift, [
    'src/components/Detail.tsx:formatLatencyDetailed',
    'src/features/gateway/Logs.tsx:formatLatency',
  ]);
});

test('真实仓库的耗时精度各就各位', () => {
  assert.deepEqual(findLatencyPrecisionDrift(process.cwd()), []);
});

test('索引的触发列必须真的调用那一份脚本', () => {
  const root = fixture({});
  fs.writeFileSync(path.join(root, 'package.json'), JSON.stringify({
    scripts: {
      'check:right': 'node scripts/right.mjs',
      'check:wrong': 'node scripts/other.mjs',
    },
  }));
  const docPath = path.join(root, 'docs', 'architecture', 'scripts.md');
  fs.mkdirSync(path.dirname(docPath), { recursive: true });
  fs.writeFileSync(docPath, [
    '# 脚本索引',
    '| `right.mjs` | 说明 | `npm run check:right` |',
    '| `right.mjs` | 说明 | `npm run check:wrong` |',
    '',
  ].join(String.fromCharCode(10)));

  const drift = findDocScriptRefs(root).map((entry) => `${entry.kind}:${entry.signature}`);
  assert.deepEqual(drift, ['doc-script-unwired:right.mjs -> check:wrong']);
});

test('架构地图里的分层表必须与判据执行的分层一致', () => {
  const root = fixture({});
  const arch = path.join(root, 'docs', 'architecture');
  fs.mkdirSync(arch, { recursive: true });
  const table = (rows) => [
    '## 2. 前端分层',
    '',
    '| 层 | 位置 | 职责 | 不得依赖 |',
    '|---|---|---|---|',
    ...rows.map((name) => `| ${name} | x | y | z |`),
    '',
  ].join(String.fromCharCode(10));

  fs.writeFileSync(path.join(arch, 'architecture-map.md'), table(['shell', 'ui', 'hooks', 'utils']));
  const drift = findLayerDocDrift(root).map((entry) => entry.kind);
  assert.deepEqual(drift, ['layer-doc-drift']);

  // 与 LAYER_ORDER 一致时不报。
  fs.writeFileSync(path.join(arch, 'architecture-map.md'), table(LAYER_ORDER));
  assert.deepEqual(findLayerDocDrift(root), []);
});

test('真实仓库的架构地图分层表与判据一致', () => {
  assert.deepEqual(findLayerDocDrift(process.cwd()), []);
});

test('同一份文档里同级标题出现两次要报出来（围栏里的 # 不算）', () => {
  const root = fixture({
    'docs/architecture/backlog.md': [
      '# 任务池',
      '',
      '## 已知不稳定用例',
      '',
      '正文',
      '',
      '```bash',
      '# 注释里的井号不是标题',
      '```',
      '',
      '### 判据',
      '',
      '## 已知不稳定用例',
      '',
      '又一份',
      '',
    ].join('\n'),
  });
  const drift = findDuplicateDocHeadings(root);
  assert.equal(drift.length, 1);
  assert.equal(drift[0].kind, 'duplicate-doc-heading');
  assert.match(drift[0].signature, /backlog\.md:已知不稳定用例/u);
  assert.match(drift[0].detail, /第 3 行与第 13 行/u);
});

test('真实仓库的当前事实类文档没有重复标题', () => {
  assert.deepEqual(findDuplicateDocHeadings(process.cwd()), []);
});


test('跨端黄金用例缺失、schema 不符、内容为空或某一端不再读它都要报出来', () => {
  const cases = [{ input: 1, expected: "1" }];
  const names = { codex: "Codex" };
  const base = {
    'fixtures/token-format-v1/cases.json': JSON.stringify({ schema: 'token-format-v1', cases }),
    'fixtures/estimated-usd-format-v1/cases.json': JSON.stringify({ schema: 'estimated-usd-format-v1', cases }),
    'fixtures/tool-display-names-v1/names.json': JSON.stringify({ $schema: 'tool-display-names-v1', names }),
    'fixtures/model-cost-distribution-v1/cases.json': JSON.stringify({ $schema: 'model-cost-distribution-v1', cases }),
    'fixtures/model-cache-split-v1/cases.json': JSON.stringify({ $schema: 'model-cache-split-v1', cases }),
    'fixtures/tool-chart-slots-v1/slots.json': JSON.stringify({ $schema: 'tool-chart-slots-v1', registered: { codex: 2 } }),
    'src/utils/format.test.ts': 'fixtures/token-format-v1/cases.json fixtures/estimated-usd-format-v1/cases.json fixtures/tool-display-names-v1/names.json fixtures/model-cost-distribution-v1/cases.json fixtures/model-cache-split-v1/cases.json',
    'src-tauri/src/widget_window.rs': 'fixtures/token-format-v1/cases.json fixtures/estimated-usd-format-v1/cases.json fixtures/tool-display-names-v1/names.json fixtures/tool-chart-slots-v1/slots.json',
    'apps/android/app/src/test/FormatLayerBoundaryTest.kt': 'fixtures/token-format-v1/cases.json fixtures/estimated-usd-format-v1/cases.json fixtures/model-cost-distribution-v1/cases.json fixtures/model-cache-split-v1/cases.json fixtures/tool-chart-slots-v1/slots.json',
    'tests/frontend-contracts.test.mjs': 'fixtures/tool-chart-slots-v1/slots.json',
  };
  assert.deepEqual(findGoldenFormatFixtureDrift(fixture(base)), []);

  // 安卓端不再读它（改成内联副本）：五份声明了安卓的 fixture 各报一条
  // （token、estimated-usd、model-cost-distribution、model-cache-split、tool-chart-slots）。
  const withoutAndroid = { ...base };
  delete withoutAndroid['apps/android/app/src/test/FormatLayerBoundaryTest.kt'];
  const surfaceDrift = findGoldenFormatFixtureDrift(fixture(withoutAndroid));
  assert.equal(surfaceDrift.filter((entry) => entry.kind === 'golden-fixture-surface').length, 5);
  assert.match(surfaceDrift[0].detail, /apps\/android\/app\/src/u);
  // 工具显示名 fixture 只声明桌面与 Rust 两端：安卓不参与，所以删掉安卓文件不该报它。
  // 工具色槽位 fixture 的桌面读者是 tests/（.mjs），同样不该因删掉安卓文件而报它。
  assert.equal(surfaceDrift.filter((entry) => entry.signature.includes('tool-display-names')).length, 0);

  const wrongSchema = { ...base };
  wrongSchema['fixtures/token-format-v1/cases.json'] = JSON.stringify({ schema: 'token-format-v2', cases });
  assert.equal(findGoldenFormatFixtureDrift(fixture(wrongSchema)).filter((entry) => entry.kind === 'golden-fixture-schema').length, 1);

  // 内容为空（两份 fixture 的字段名不同：cases 与 names）。
  const empty = { ...base };
  empty['fixtures/token-format-v1/cases.json'] = JSON.stringify({ schema: 'token-format-v1', cases: [] });
  empty['fixtures/tool-display-names-v1/names.json'] = JSON.stringify({ $schema: 'tool-display-names-v1', names: {} });
  assert.equal(findGoldenFormatFixtureDrift(fixture(empty)).filter((entry) => entry.kind === 'golden-fixture-empty').length, 2);

  const missing = { ...base };
  delete missing['fixtures/token-format-v1/cases.json'];
  assert.equal(findGoldenFormatFixtureDrift(fixture(missing)).filter((entry) => entry.kind === 'golden-fixture-missing').length, 1);
});

test('真实仓库的跨端黄金用例存在且每一端都在读', () => {
  assert.deepEqual(findGoldenFormatFixtureDrift(process.cwd()), []);
});
test('真实仓库的跨端黄金用例存在且三端都在读', () => {
  assert.deepEqual(findGoldenFormatFixtureDrift(process.cwd()), []);
});

test('迁移编号重复或格式不对要报出来', () => {
  // 建一个带 migrations 目录的合成夹具：判据按目录扫，这样也覆盖「读目录」这条路径。
  const root = fixture({
    'supabase/migrations/20260611033024_a.sql': '-- a',
    'supabase/migrations/20260715001948_b.sql': '-- b',
  });
  const names = (dir) => fs.readdirSync(path.join(dir, 'supabase', 'migrations'));
  assert.deepEqual(findMigrationNumberDrift(names(root)), []);

  const ok = ['20260611033024_a.sql', '20260715001948_b.sql'];
  assert.deepEqual(findMigrationNumberDrift(ok), []);

  const duplicate = [...ok, '20260611033024_c.sql'];
  const dupDrift = findMigrationNumberDrift(duplicate);
  assert.equal(dupDrift.filter((entry) => entry.kind === 'migration-number-duplicate').length, 1);
  assert.match(dupDrift[0].detail, /20260611033024/u);

  const badFormat = [...ok, 'add_index.sql', '2026061_x.sql'];
  assert.equal(findMigrationNumberDrift(badFormat).filter((entry) => entry.kind === 'migration-name-format').length, 2);
});

test('真实仓库的 Supabase 迁移编号唯一且格式正确', () => {
  const names = fs.readdirSync(path.join(process.cwd(), 'supabase', 'migrations'));
  assert.deepEqual(findMigrationNumberDrift(names), []);
});

test('安卓同一个 values 目录里资源键重复要报出来；跨语言同名不算', () => {
  const root = fixture({
    'apps/android/app/src/main/res/values/strings.xml': [
      '<resources>',
      '  <string name="a">甲</string>',
      '  <string name="b">乙</string>',
      '</resources>',
      '',
    ].join('\n'),
    // 同一目录的第二个文件里重复了 a —— 同语言内必须唯一。
    'apps/android/app/src/main/res/values/extra.xml': [
      '<resources>',
      '  <string name="a">甲二</string>',
      '</resources>',
      '',
    ].join('\n'),
    // 英文目录有同名键是要求（中英成对），不算重复。
    'apps/android/app/src/main/res/values-en/strings.xml': [
      '<resources>',
      '  <string name="a">A</string>',
      '  <string name="b">B</string>',
      '</resources>',
      '',
    ].join('\n'),
  });
  const drift = findAndroidDuplicateResourceKeys(root);
  assert.equal(drift.length, 1);
  assert.equal(drift[0].kind, 'android-duplicate-resource-key');
  assert.match(drift[0].signature, /values\/a/u);
  // readdir 的顺序不保证：两个文件名都要在，顺序不挑。
  assert.match(drift[0].detail, /extra\.xml/u);
  assert.match(drift[0].detail, /strings\.xml/u);
});

test('真实仓库的安卓资源键在同语言内唯一', () => {
  assert.deepEqual(findAndroidDuplicateResourceKeys(process.cwd()), []);
});

test('给用户看的错误文案直接 String(cause) 要报出来', () => {
  const root = fixture({});
  const dir = path.join(root, 'src', 'components');
  fs.mkdirSync(dir, { recursive: true });
  // 违规：把 catch 到的值裸转后交给会渲染给用户的 setter。
  fs.writeFileSync(
    path.join(dir, 'Bad.tsx'),
    'export function Bad() { const run = () => { try { go(); } catch (cause) { setError(String(cause)); } }; return null; }',
  );
  // 合法：String() 用在 key、拼接、日志上都不是「显示给用户」。
  fs.writeFileSync(
    path.join(dir, 'Good.tsx'),
    'export function Good() { const key = String(raw); const label = `id-${String(n)}`; return null; }',
  );
  const drift = findRawErrorTextDrift(root);
  assert.equal(drift.length, 1);
  assert.match(drift[0].detail, /Bad\.tsx/u);
  assert.doesNotMatch(drift[0].detail, /Good\.tsx/u);
});

test('真实仓库里给用户看的错误文案不裸转 String', () => {
  assert.deepEqual(findRawErrorTextDrift(process.cwd()), []);
});

test('安卓系统栏图标深浅在权威实现之外手写要报出来', () => {
  const root = fixture({});
  const dir = path.join(root, 'apps', 'android', 'app', 'src', 'main', 'java', 'com', 'jeidorf', 'tokenledger', 'mobile');
  fs.mkdirSync(dir, { recursive: true });
  // 违规：Activity 自己赋值。
  fs.writeFileSync(
    path.join(dir, 'MainActivity.kt'),
    'WindowCompat.getInsetsController(window, view).apply { isAppearanceLightStatusBars = light; isAppearanceLightNavigationBars = light }',
  );
  // 合法：只读取 controller，不赋值。
  fs.writeFileSync(
    path.join(dir, 'LowPowerDisplayScreen.kt'),
    'val controller = activity?.let { WindowCompat.getInsetsController(it.window, view) }',
  );
  // 合法：权威实现本身。
  fs.writeFileSync(
    path.join(dir, 'LedgerMaterialTheme.kt'),
    'isAppearanceLightStatusBars = light',
  );
  const drift = findAndroidSystemBarsDrift(root);
  assert.equal(drift.length, 1);
  assert.match(drift[0].detail, /MainActivity\.kt/u);
  // 报错正文前半句是说明（含权威实现的文件名），只有「又手写了一遍：」之后才是违规清单。
  const offenders = drift[0].detail.split('又手写了一遍：')[1] ?? '';
  assert.match(offenders, /MainActivity\.kt/u);
  assert.doesNotMatch(offenders, /LowPowerDisplayScreen/u);
  assert.doesNotMatch(offenders, /LedgerMaterialTheme/u);
});

test('真实仓库的系统栏图标深浅只在权威实现里设置', () => {
  assert.deepEqual(findAndroidSystemBarsDrift(process.cwd()), []);
});
