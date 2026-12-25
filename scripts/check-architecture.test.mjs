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
  GOLDEN_FIXTURES,
  buildGraph,
  collectSourceFiles,
  collectEnvironmentNames,
  collectRustFiles,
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
  findPhoneSyncStateDrift,
  findCrossEndUnionDrift,
  findAdrDrift,
  findDocPathDrift,
  findDuplicateDocHeadings,
  findGoldenFormatFixtureDrift,
  findMigrationNumberDrift,
  findAndroidDuplicateResourceKeys,
  findSchemaVersionDrift,
  findMapModuleDrift,
  findUnreferencedContracts,
  findUnmappedQuotaReasons,
  findUnmappedFrontendQuotaReasons,
  findCommandRegistryDrift,
  findAndroidPackageCycles,
  findMisplacedPatterns,
  PLACEMENT_RULES,
  maskSource,
  findRustModuleCycles,
  findRustSubmoduleCycles,
  rustModuleGraph,
  findJudgeWithoutViolationFixture,
  findAndroidStateDrift,
  findRequiredGateDrift,
  findDocScriptDrift,
  findCargoTestInvocationDrift,
  findToolchainDrift,
  findAndroidUnusedResourceDrift,
  findAndroidStringLocaleDrift,
  findAndroidStringPlaceholderDrift,
  findAndroidStringLostCharacters,
  findAndroidPluralQuantityDrift,
  findDeadDesignTokenDrift,
  findUnwiredGates,
  findUntestedJudges,
  findStateFileDrift,
  evaluateArchitecture,
  findCycles,
  findDevMockLeaks,
  findLayerViolations,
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

test('Rust 引用换任何写法都认得：super 按真实深度、self、分组、全路径、通配引入、#[path]、行内模块', () => {
  const lib = 'mod commands;\nmod pricing;\nmod usage;\nuse std::fmt;\npub const LIMIT: u8 = 1;\n';
  const deps = (file, source, extra = {}) => {
    const root = fixture({
      'src-tauri/src/lib.rs': lib,
      'src-tauri/src/commands/mod.rs': 'pub mod deep;\npub fn helper() {}\n',
      'src-tauri/src/pricing/mod.rs': '',
      'src-tauri/src/usage/mod.rs': '',
      ...extra,
      [`src-tauri/src/${file}`]: source,
    });
    return [...rustModuleGraph(root).get(file.split('/')[0].replace('.rs', ''))].sort();
  };
  // 顶层：同一条依赖的各种写法。
  for (const source of [
    'use crate::commands;',
    'use super::commands;',
    'use super::{usage, commands::deep};',
    'use self::super::commands as api;',
    'fn f() { super::commands::helper(); }',
    'fn f() { let x = crate :: commands :: helper(); }',
    'use super::*;\nfn f() { commands::helper(); }',
    'mod inner {\n    use super::super::commands;\n}',
    'mod inner {\n    use super::*;\n}\nfn f() { crate::commands::helper(); }',
  ]) assert.ok(deps('pricing/mod.rs', source).includes('commands'), source);
  // 嵌套文件与行内模块里 super 少一层，指的是自己人。
  assert.deepEqual(deps('pricing/feed.rs', 'use super::commands;'), []);
  assert.deepEqual(deps('pricing/feed.rs', 'use super::super::{usage, commands};'), ['commands', 'usage']);
  assert.deepEqual(deps('pricing/feed/deep.rs', 'fn f() { super::super::super::commands::helper(); }'), ['commands']);
  assert.deepEqual(deps('pricing/mod.rs', 'mod inner {\n    fn f() { super::commands(); }\n}\nfn commands() {}'), []);
  // 行内模块结束后，深度要退回来。
  assert.deepEqual(deps('pricing/mod.rs', 'mod inner {\n    fn f() { if a { b } }\n}\nuse super::usage;'), ['usage']);
  // #[path] 换了文件位置，模块深度跟着声明走。
  assert.deepEqual(
    deps('pricing/mod.rs', '#[path = "other/place.rs"]\nmod moved;\n', { 'src-tauri/src/pricing/other/place.rs': 'use super::super::commands;' }),
    ['commands'],
  );
  // 根文件里的条目也算依赖根；根文件自己引进来的外部名字不算。
  assert.deepEqual(deps('pricing/mod.rs', 'fn f() { super::LIMIT; }\nuse super::fmt;'), ['lib']);
  // 测试、注释、字符串与外部 crate 的同名路径不算；缩进的测试模块、测试 use 与测试语句也不算。
  for (const source of [
    '#[cfg(test)]\nmod tests {\n    use super::super::commands;\n}',
    'mod inner {\n    #[cfg(test)]\n    mod tests {\n        use crate::commands;\n    }\n}',
    'mod inner {\n    #[cfg(all(test, unix))]\n    #[allow(dead_code)]\n    use crate::commands::{deep, helper};\n}',
    'fn f() {\n    #[cfg(test)]\n    crate::commands::helper();\n}',
    'struct S {\n    #[cfg(test)]\n    hook: crate::commands::Hook,\n    size: u8,\n}',
    '// super::commands\nconst A: &str = "crate::commands";',
    'use other::commands;\nfn f() { value.commands(); }',
  ]) assert.deepEqual(deps('pricing/mod.rs', source), [], source);
  // 借根文件的 use 转一道，依赖的是真正定义它的模块；根文件引进来的外部名字不算。
  const viaLib = { 'src-tauri/src/lib.rs': `${lib}use usage::Rows;\n`, 'src-tauri/src/usage/mod.rs': 'pub struct Rows;' };
  assert.deepEqual(deps('pricing/mod.rs', 'fn f(rows: crate::Rows) { crate::fmt::x(); }', viaLib), ['usage']);
  assert.deepEqual(deps('usage/mod.rs', 'pub struct Rows;\nfn f(rows: crate::Rows) {}', { 'src-tauri/src/lib.rs': viaLib['src-tauri/src/lib.rs'] }), []);
  // 名字看不出是测试的文件，父模块声明成 #[cfg(test)] 就算；它下面的目录与 #[path] 也跟着算。
  const helper = 'use crate::commands;';
  const testFiles = { 'src-tauri/src/pricing/helper.rs': 'mod deep;\n' + helper, 'src-tauri/src/pricing/helper/deep.rs': helper, 'src-tauri/src/pricing/other/dry.rs': helper };
  assert.deepEqual(deps('pricing/mod.rs', '#[cfg(test)]\nmod helper;\n#[cfg(all(test, unix))]\n#[path = "other/dry.rs"]\npub(crate) mod dry;\n', testFiles), []);
  assert.deepEqual(deps('pricing/mod.rs', '// #[cfg(test)]\nmod helper;\n', testFiles), ['commands']);
  // 测试条目后面的生产代码还要继续看。
  assert.deepEqual(deps('pricing/mod.rs', '#[cfg(test)]\nuse crate::usage::{a, b};\nfn f(#[cfg(test)] x: u8) { crate::commands::helper(); }'), ['commands']);
  assert.deepEqual(
    findRustModuleCycles(fixture({
      'src-tauri/src/lib.rs': lib,
      'src-tauri/src/pricing/mod.rs': 'use super::usage;',
      'src-tauri/src/usage/mod.rs': 'use super::*;\nfn f() { pricing::cost(); }',
    })).map((entry) => entry.signature),
    ['rust-cycle:pricing -> usage'],
  );
});

test('真实仓库的 Rust 顶层模块没有环，也没有谁依赖命令层', () => {
  assert.deepEqual(findRustModuleCycles(), []);
});

test('Rust 同目录子模块成环要报，存量名单只许缩小', () => {
  const root = fixture({
    'src-tauri/src/quota/mod.rs': 'mod a;\nmod b;\nmod c;\n',
    'src-tauri/src/quota/a.rs': 'use super::b::read;\n',
    'src-tauri/src/quota/b/mod.rs': 'mod deep;\n',
    'src-tauri/src/quota/b/deep.rs': 'use super::super::{a::write, c::{Kind}};\n',
    'src-tauri/src/quota/c.rs': '// super::a::write 只在注释里\n#[cfg(test)]\nmod tests {\n    use crate::quota::a::write;\n}\n',
  });
  const run = (known) => findRustSubmoduleCycles(root, known).map((entry) => `${entry.kind} ${entry.signature}`);
  const cycle = 'rust-submodule-cycle:quota::a -> quota::b';
  assert.deepEqual(run([]), [`rust-submodule-cycle ${cycle}`]);
  assert.deepEqual(run([['quota::a', 'quota::b']]), []);
  assert.deepEqual(run([['quota::a', 'quota::b', 'quota::c']]), [`rust-submodule-cycle-stale ${cycle} -> quota::c`]);
  // 经父模块转发、或 use super::* 拿到的名字，要追到真正定义它的文件。
  // a.rs 自己私下引进来的名字不会经 `pub use a::*` 露出去，别把它当成定义处。
  const hidden = (a, b, exported = '') => findRustSubmoduleCycles(fixture({
    'src-tauri/src/quota/mod.rs': `mod a;\nmod b;\npub(crate) use a::*;\npub(crate) use self::b::{read as load, Kind};\n${exported}`,
    'src-tauri/src/quota/a.rs': `${a}\npub fn write() {}\n`,
    'src-tauri/src/quota/b.rs': `${b}\npub fn read() {}\npub enum Kind { One }\n`,
  }), []).map((entry) => entry.signature);
  assert.deepEqual(hidden('use super::load;', 'use crate::quota::write;'), [cycle]);
  assert.deepEqual(hidden('use super::*;\nfn f() -> Kind { Kind::One }', 'use super::*;\nfn f() { write(); }'), [cycle]);
  assert.deepEqual(hidden('use super::*;\nfn f() { let read = 1; }', 'use super::write;'), []);
  assert.deepEqual(hidden('use crate::quota::Extra;', 'use super::write;\npub struct Extra;', 'pub(crate) use b::*;\n'), [cycle]);
  assert.deepEqual(findRustSubmoduleCycles(), []);
});

test('安卓包成环、根包依赖子包都要报；只当跳转目标的组件不算', () => {
  const main = 'apps/android/app/src/main';
  const base = `${main}/java/com/jeidorf/tokenledger/mobile`;
  const pkg = 'com.jeidorf.tokenledger.mobile';
  const kotlin = (where, body) => `package ${pkg}${where}\n\n${body}`;
  const clean = {
    [`${main}/AndroidManifest.xml`]: '<activity android:name=".MainActivity" />',
    [`${base}/MainActivity.kt`]: kotlin('', `import ${pkg}.ui.Screen\nclass MainActivity { val stats = Stats() }\nfun openFromLink() {}\n`),
    [`${base}/Models.kt`]: kotlin('', `import ${pkg}.R\n// ${pkg}.widget.Widget 只在注释里\nclass Stats\nval name = "MainActivity"\nfun <T> List<T>.half() = size / 2\n`),
    [`${base}/ui/Screen.kt`]: kotlin('.ui', `import ${pkg}.half\nimport ${pkg}.widget.*\nfun Screen() {}\n`),
    [`${base}/widget/Widget.kt`]: kotlin('.widget', `import ${pkg}.MainActivity\nval open = actionStartActivity<MainActivity>()\nval intent = Intent(this, MainActivity::class.java)\nval label = "\${${pkg}.Stats()}"\n`),
  };
  const run = (extra) => findAndroidPackageCycles(fixture({ ...clean, ...extra })).map((entry) => entry.signature).sort();
  assert.deepEqual(run({}), []);
  // 组件除了跳转还被拿来调用，就是真的依赖。
  assert.deepEqual(
    run({ [`${base}/widget/Extra.kt`]: kotlin('.widget', `fun f() = ${pkg}.MainActivity().stats\n`) }),
    ['android-cycle:MainActivity -> ui -> widget'],
  );
  // 写全名、字符串模板里的引用都算；同包用名字就能引用入口文件。
  assert.deepEqual(
    run({ [`${base}/Helper.kt`]: kotlin('', `val a = "\${${pkg}.ui.Screen()}"\nfun b() = openFromLink()\n`) }),
    ['android-root -> MainActivity', 'android-root -> ui'],
  );
  assert.deepEqual(
    run({ [`${base}/widget/Back.kt`]: kotlin('.widget', `import ${pkg}.ui.Screen\n`) }),
    ['android-cycle:ui -> widget'],
  );
  // 根包 ↔ 编排 ↔ 小组件的环，断点在根包那条边。
  const triangle = {
    [`${base}/Sync.kt`]: kotlin('', `import ${pkg}.coordinator.Coordinator\nclass Sync(val owner: Coordinator)\n`),
    [`${base}/coordinator/Coordinator.kt`]: kotlin('.coordinator', `import ${pkg}.widget.Widget\nclass Coordinator(val widget: Widget)\n`),
    [`${base}/widget/Widget.kt`]: kotlin('.widget', `import ${pkg}.Sync\nclass Widget(val sync: Sync)\n`),
  };
  assert.deepEqual(run(triangle), ['android-root -> coordinator']);
  assert.deepEqual(
    run({ ...triangle, [`${base}/Sync.kt`]: kotlin('', 'class Sync\n'), [`${base}/widget/Back.kt`]: kotlin('.widget', `import ${pkg}.coordinator.Coordinator\n`) }),
    ['android-cycle:coordinator -> widget'],
  );
  // 文件放在别的目录里也按 package 声明归属：挪目录藏不住环。
  assert.deepEqual(
    run({ ...triangle, [`${base}/Sync.kt`]: kotlin('', 'class Sync\n'), [`${base}/ui/Misfiled.kt`]: kotlin('.widget', `import ${pkg}.coordinator.Coordinator\n`) }),
    ['android-cycle:coordinator -> widget'],
  );
  assert.deepEqual(findAndroidPackageCycles(), []);
});

test('去注释去字符串：行号不变，模板里的代码保留', () => {
  const mask = (text, lang) => maskSource(text, lang, { strings: true });
  assert.equal(mask('a("x // y") // z\nb', 'ts'), 'a("      ")     \nb');
  assert.equal(mask('`a${f("b", `c${g}`)}d`', 'ts'), '` ${f(" ", ` ${g}`)} `');
  assert.equal(mask("const q = /['\"]/u; go('x');", 'ts'), "const q =       u; go(' ');");
  assert.equal(mask("fn f<'a>(c: char) { c == '\"' || g(r#\"\"/*\"#) }", 'rs'), "fn f<'a>(c: char) { c ==     || g(        ) }");
  assert.equal(mask('val s = \"\"\"a "b" ${x("c")}\"\"\" + y', 'kt'), 'val s = \"\"\"      ${x(" ")}\"\"\" + y');
  assert.equal(maskSource('"/* 留下 */" /* 去掉 */', 'rs'), '"/* 留下 */"            '.slice(0, '"/* 留下 */" /* 去掉 */'.length));
});

test('合理方向（UI 依赖 hooks/utils/i18n、hooks 依赖 utils）不报违规', () => {
  const root = fixture({
    'src/components/Panel.tsx': `import { useStats } from '../hooks/useStats';\nimport { format } from '../utils/label';\nimport { t } from '../i18n';\nexport const Panel = [useStats, format, t];\n`,
    'src/hooks/useStats.ts': `import { format } from '../utils/label';\nexport const useStats = () => format('x');\n`,
    'src/utils/label.ts': `import { t } from '../i18n';\nexport const format = (value: string) => t(value);\n`,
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

test('脚本索引判据双向比对：新脚本未登记、索引里的旧脚本、重复的行都要报', () => {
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
    '| 脚本 | 作用 | 触发 |',
    '|---|---|---|',
    '| `check-a.mjs` | 甲，引用 `helper-b.mjs` | 手工执行 |',
    '| `gone.mjs` | 乙 | 手工执行 |',
    '| `check-a.mjs` | 又写一遍 | 手工执行 |',
    '',
    '表外提到 `helper-b.mjs` 不算登记。',
  ].join('\n'));

  assert.deepEqual(collectScriptNames(root), ['check-a.mjs', 'helper-b.mjs']);
  assert.deepEqual(documentedScriptNames(fs.readFileSync(docPath, 'utf8')), ['check-a.mjs', 'gone.mjs', 'check-a.mjs']);
  assert.deepEqual(findScriptDrift(root).map((entry) => `${entry.kind}:${entry.signature}`).sort(), [
    'script-duplicate:check-a.mjs',
    'script-stale:gone.mjs',
    'script-undocumented:helper-b.mjs',
  ]);

  fs.writeFileSync(docPath, '# 没有索引表\n');
  assert.deepEqual(findScriptDrift(root).map((entry) => entry.kind), ['scripts-doc-missing']);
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

test('门禁清单里的步骤只有在工作流调用了它的分组时才算接入', () => {
  const scripts = {
    'check:in-web': 'node scripts/check-in-web.mjs',
    'test:by-file': 'node --test scripts/check-by-file.test.mjs',
    'check:in-rust': 'node scripts/check-in-rust.mjs',
  };
  const gateList = [
    { group: 'web', args: ['run', 'check:in-web'] },
    { group: 'docs', args: ['--test', 'scripts/check-by-file.test.mjs'] },
    { group: 'rust', args: ['run', 'check:in-rust'] },
  ];
  const drift = (workflow) => findUnwiredGates(gateFixture(scripts, workflow), undefined, undefined, gateList)
    .map((entry) => entry.signature);
  assert.deepEqual(drift('run: node scripts/run-checks.mjs --group web --group docs\n'), ['check:in-rust']);
  assert.deepEqual(drift('# run: node scripts/run-checks.mjs --group web\nrun: node scripts/run-checks.mjs --group docs\n'), ['check:in-web', 'check:in-rust']);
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

  // 换个措辞让声明匹配不到，也必须报，不能静默跳过。
  fs.writeFileSync(path.join(root, 'docs', 'DESIGN.md'), 'schema 版本见 db.rs。\n');
  assert.deepEqual(findSchemaVersionDrift(root).map((entry) => entry.kind), ['schema-version-missing']);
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
    '    const val PREFERENCES_NAME = "tokenledger_spelled_out"',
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
  assert.match(drift[0], /tokenledger_spelled_out/u);
  assert.doesNotMatch(drift[0], /tokenledger_known/u);
});

test('真实仓库的安卓偏好文件都登记在 state-files.md', () => {
  assert.deepEqual(findAndroidStateDrift(process.cwd()), []);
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
    '  <plurals name="used_count"><item quantity="other">%1$d 个</item></plurals>',
    '  <plurals name="dead_count"><item quantity="other">%1$d 条</item></plurals>',
    '</resources>',
    '',
  ].join(String.fromCharCode(10)));
  fs.writeFileSync(path.join(res, 'drawable', 'used_icon.xml'), '<shape />');
  fs.writeFileSync(path.join(res, 'drawable', 'dead_icon.xml'), '<shape />');
  fs.writeFileSync(path.join(code, 'Screen.kt'), [
    'val title = R.string.used_title',
    'val icon = R.drawable.used_icon',
    'val count = R.plurals.used_count',
    '',
  ].join(String.fromCharCode(10)));
  const drift = findAndroidUnusedResourceDrift(root).map((entry) => entry.signature).sort();
  assert.deepEqual(drift, ['drawable/dead_icon', 'plurals/dead_count', 'string/dead_title']);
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
    '  <string name="records">%1$s 条记录</string>',
    '  <plurals name="days"><item quantity="other">%1$d 天</item></plurals>',
    '</resources>',
    '',
  ].join(String.fromCharCode(10)));
  fs.writeFileSync(path.join(res, 'values-en', 'strings.xml'), [
    '<resources>',
    '  <string name="paired">paired</string>',
    '  <string name="only_en">only English</string>',
    '  <plurals name="records"><item quantity="one">%1$s record</item><item quantity="other">%1$s records</item></plurals>',
    '  <plurals name="days"><item quantity="one">%1$d day</item><item quantity="other">%1$d days</item></plurals>',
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
  // `records` 一边是普通句子、一边是带数目的句子：取法不同，两边都算没成对。
  assert.deepEqual(drift, ['values-en:only_en', 'values-en:only_zh', 'values-en:plurals/records', 'values-en:records']);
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
    '  <string name="twice">%1$d月 · 截至%2$d日</string>',
    '  <plurals name="days"><item quantity="other">%1$d 天</item></plurals>',
    '</resources>',
    '',
  ].join(String.fromCharCode(10)));
  fs.writeFileSync(path.join(res, 'values-en', 'strings.xml'), [
    '<resources>',
    '  <string name="typed">%1$d used</string>',
    '  <string name="implicit">%s %s used</string>',
    '  <string name="percent">%1$d%% done</string>',
    '  <string name="reordered">%2$s of %1$s</string>',
    '  <string name="twice">month %1$d · through %1$d/%2$d</string>',
    '  <plurals name="days"><item quantity="one">%1$s day</item><item quantity="other">%1$d days</item></plurals>',
    '</resources>',
    '',
  ].join(String.fromCharCode(10)));
  const drift = findAndroidStringPlaceholderDrift(root).map((entry) => entry.signature).sort();
  // `%1$s` 与 `%1$d` 序号相同但转换类型不同；`%s` 与 `%s %s` 隐式参数个数不同。两者都必须报。
  // `reordered` 是英译合法的语序调整：序号集合相同，不该报；`twice` 把同一个参数用了两次也不该报。`days` 的单数和中文那一条比，类型不同要报。
  assert.deepEqual(drift, ['values-en:days#one', 'values-en:implicit', 'values-en:typed']);
});

test('真实仓库的安卓字符串占位符跨语言一致且无插值', () => {
  assert.deepEqual(findAndroidStringPlaceholderDrift(process.cwd()), []);
});

test('安卓字符串里打包时会被去掉的空白和引号要报出来', () => {
  const root = fixture({});
  const res = path.join(root, 'apps', 'android', 'app', 'src', 'main', 'res');
  fs.mkdirSync(path.join(res, 'values'), { recursive: true });
  fs.mkdirSync(path.join(res, 'values-en'), { recursive: true });
  fs.writeFileSync(path.join(res, 'values', 'strings.xml'), [
    '<resources>',
    '  <string name="separator">；</string>',
    '  <string name="suffix"> 个数据点</string>',
    '  <string name="hint">打开「同步到手机」</string>',
    '  <plurals name="more"><item quantity="other"> · 另有 %1$d 个</item></plurals>',
    '</resources>',
    '',
  ].join(String.fromCharCode(10)));
  fs.writeFileSync(path.join(res, 'values-en', 'strings.xml'), [
    '<resources>',
    '  <string name="separator">; </string>',
    '  <string name="suffix">" data points"</string>',
    '  <string name="hint">Turn on "Sync to phone"</string>',
    '  <string name="escaped">Turn on \\"Sync to phone\\"</string>',
    '  <plurals name="more"><item quantity="one">" · %1$d more"</item><item quantity="other">" · %1$d more"</item></plurals>',
    '</resources>',
    '',
  ].join(String.fromCharCode(10)));
  const drift = findAndroidStringLostCharacters(root).map((entry) => `${entry.kind} ${entry.signature}`).sort();
  // 整句加了引号的会原样保留，转义过的引号也是，都不该报。
  assert.deepEqual(drift, [
    'android-string-bare-quote values-en:hint',
    'android-string-edge-space values-en:separator',
    'android-string-edge-space values:more#other',
    'android-string-edge-space values:suffix',
  ]);
});

test('真实仓库的安卓字符串没有会被打包去掉的字', () => {
  assert.deepEqual(findAndroidStringLostCharacters(process.cwd()), []);
});

test('带数目的句子要写全这种语言分得清的数量', () => {
  const root = fixture({});
  const res = path.join(root, 'apps', 'android', 'app', 'src', 'main', 'res');
  fs.mkdirSync(path.join(res, 'values'), { recursive: true });
  fs.mkdirSync(path.join(res, 'values-en'), { recursive: true });
  fs.writeFileSync(path.join(res, 'values', 'strings.xml'), [
    '<resources>',
    '  <plurals name="days"><item quantity="other">%1$d 天</item></plurals>',
    '  <plurals name="devices"><item quantity="one">%1$d 台</item><item quantity="other">%1$d 台</item></plurals>',
    '</resources>',
    '',
  ].join(String.fromCharCode(10)));
  fs.writeFileSync(path.join(res, 'values-en', 'strings.xml'), [
    '<resources>',
    '  <plurals name="days"><item quantity="other">%1$d days</item></plurals>',
    '  <plurals name="devices"><item quantity="one">%1$d device</item><item quantity="other">%1$d devices</item></plurals>',
    '</resources>',
    '',
  ].join(String.fromCharCode(10)));
  const drift = findAndroidPluralQuantityDrift(root).map((entry) => entry.signature).sort();
  // 英文漏了单数会显示「1 days」；中文多写的单数永远取不到。
  assert.deepEqual(drift, ['values-en:days', 'values:devices']);
});

test('真实仓库里带数目的句子数量写得正好', () => {
  assert.deepEqual(findAndroidPluralQuantityDrift(process.cwd()), []);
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
  const reader = {
    src: 'src/utils/format.test.ts',
    tests: 'tests/frontend-contracts.test.mjs',
    'src-tauri/src': 'src-tauri/src/widget_window.rs',
    'apps/android/app/src': 'apps/android/app/src/test/FormatTest.kt',
    'extensions/vscode': 'extensions/vscode/test/view.test.js',
  };
  const base = {};
  for (const { name, file, casesKey, surfaces } of GOLDEN_FIXTURES) {
    base[`fixtures/${name}/${file}`] = JSON.stringify({ schema: name, [casesKey]: { sample: 1 } });
    for (const surface of surfaces) base[reader[surface]] = `${base[reader[surface]] ?? ''} fixtures/${name}/${file}`;
  }
  const run = (extra, dropped) => {
    const files = { ...base, ...extra };
    delete files[dropped];
    return findGoldenFormatFixtureDrift(fixture(files)).map((entry) => `${entry.kind} ${entry.signature}`);
  };
  assert.deepEqual(run({}), []);

  // 某一端改成内联副本（不再读文件）：声明了这一端的每份 fixture 各报一条，没声明的不牵连。
  for (const [surface, file] of Object.entries(reader)) {
    assert.deepEqual(
      run({}, file),
      GOLDEN_FIXTURES.filter(({ surfaces }) => surfaces.includes(surface)).map(({ name }) => `golden-fixture-surface golden-fixture:${name}:${surface}`),
    );
  }
  // 依赖目录里恰好有同名路径不算在读。
  assert.equal(
    run({ 'extensions/vscode/node_modules/x/a.js': base[reader['extensions/vscode']] }, reader['extensions/vscode']).length,
    GOLDEN_FIXTURES.filter(({ surfaces }) => surfaces.includes('extensions/vscode')).length,
  );

  const token = 'fixtures/token-format-v1/cases.json';
  assert.deepEqual(run({ [token]: JSON.stringify({ schema: 'token-format-v2', cases: [1] }) }), ['golden-fixture-schema golden-fixture:token-format-v1']);
  assert.deepEqual(run({ [token]: JSON.stringify({ $schema: 'token-format-v1', cases: [] }) }), ['golden-fixture-empty golden-fixture:token-format-v1']);
  assert.deepEqual(run({}, token), ['golden-fixture-missing golden-fixture:token-format-v1']);

  // consumers 横跨两端以上就必须登记，写到的每一端都要在表里；只有一端自己用的不必。
  const shared = 'fixtures/shared-v1/cases.json';
  assert.deepEqual(
    run({ [shared]: JSON.stringify({ consumers: ['src/a.test.ts：a', 'src-tauri/src/a.rs：b'] }) }),
    [`golden-fixture-unregistered golden-fixture:${shared}`],
  );
  assert.deepEqual(run({ [shared]: JSON.stringify({ consumers: ['src/a.test.ts：a', 'src/b.test.ts：b'] }) }), []);
  assert.deepEqual(
    run({ 'fixtures/routing-trace-codes-v1/codes.json': JSON.stringify({ schema: 'routing-trace-codes-v1', codes: [1], consumers: ['src/a.ts：a', 'extensions/vscode/b.js：b'] }) }),
    ['golden-fixture-unregistered golden-fixture:fixtures/routing-trace-codes-v1/codes.json'],
  );

  // 注释里写了路径不算在读。
  const vscode = reader['extensions/vscode'];
  assert.equal(run({ [vscode]: `// ${base[vscode]}` }).length, run({}, vscode).length);

  // 没写 consumers 却有两端在读：要报；契约文档认领了、或只有一端在读则不必。
  const undeclared = {
    'fixtures/loose-v1/cases.json': '{}',
    'src/a.test.ts': "import a from '../fixtures/loose-v1/cases.json';",
    'tests/a.test.mjs': "path.join(root, 'fixtures', 'loose-v1', name);",
  };
  assert.deepEqual(run(undeclared), ['golden-fixture-undeclared golden-fixture:loose-v1']);
  assert.deepEqual(run({ ...undeclared, 'docs/contracts/loose.md': '样本在 `fixtures/loose-v1/`' }), []);
  assert.deepEqual(run({ ...undeclared, 'tests/a.test.mjs': '// fixtures/loose-v1/cases.json' }), []);
});

test('真实仓库的跨端黄金用例存在且每一端都在读', () => {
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

const RS = 'src-tauri/src';
const KT = 'apps/android/app/src/main/java/com/jeidorf/tokenledger/mobile';
/** 每条「只许出现在这里」规则一份违规与一份合法样本：[文件, 内容]。 */
const PLACEMENT_SAMPLES = {
  'rust-byte-hex': { bad: [`${RS}/a.rs`, 'write!(out, "{byte:02x}")'], good: [`${RS}/a.rs`, 'hex(bytes) // {:02x}'] },
  'rust-exclusive-lock': { bad: [`${RS}/a.rs`, 'c.execute("BEGIN EXCLUSIVE")'], good: [`${RS}/cross_process_lock.rs`, 'c.execute("BEGIN EXCLUSIVE")'] },
  'rust-fixed-temp-name': { bad: [`${RS}/a.rs`, 'path.with_extension("json.tmp")'], good: [`${RS}/a.rs`, 'path.with_extension("json");\ndir.join("tmp");\ndir.join(format!("{name}.tmp"));'], also: ['dir.join("x.json.tmp")', 'path.with_file_name("x.tmp")'] },
  'rust-unbounded-body': { bad: [`${RS}/a.rs`, 'while let Some(c) = response\n    .chunk().await {}'], good: [`${RS}/bounded_http.rs`, 'response.chunk().await'] },
  'rust-unbounded-read': { bad: [`${RS}/a.rs`, 'let body: Value = response\n    .json()\n    .await?;'], good: [`${RS}/a.rs`, 'id.bytes().all(ok);\n#[cfg(test)]\nmod tests { async fn f() { r.text().await; } }'], also: ['r.bytes().await', 'r.json::<Vec<Row>>().await'] },
  'rust-budget-routing': { bad: [`${RS}/budget/publish.rs`, 'crate::routing_publish::device_id()'], good: [`${RS}/budget/publish.rs`, '#[cfg(test)]\nmod tests {\n    use crate::routing_publish::device_id;\n}'] },
  'rust-scan-tool-switch': { bad: [`${RS}/scanner/runner.rs`, 'if is_tool_enabled("codex") {}'], good: [`${RS}/scanner/runner.rs`, 'if is_tool_enabled(tool.id) {}'] },
  'rust-pricing-tool-list': { bad: [`${RS}/pricing/feed.rs`, '"WHERE tool IN (\'codex\')"'], good: [`${RS}/pricing/feed.rs`, 'format!("WHERE tool IN ({list})")'] },
  'rust-quota-provider-arm': { bad: [`${RS}/quota/mod.rs`, 'match id { CODEX_PROVIDER_ID | CLAUDE_PROVIDER_ID => 1, _ => 2 }'], good: [`${RS}/quota/mod.rs`, 'provider_id: CODEX_PROVIDER_ID,'] },
  'rust-glob-reexport': { bad: [`${RS}/quota_sync/mod.rs`, 'pub(crate) use upload::*;'], good: [`${RS}/quota_sync/mod.rs`, 'pub(crate) use upload::run;\nuse upload::*;'], also: ['pub use upload::{run, *};'] },
  'rust-cloud-client': { bad: [`${RS}/quota_sync/upload.rs`, 'reqwest::Client::new()'], good: [`${RS}/pricing/feed.rs`, 'reqwest::Client::builder()'], also: ['use reqwest::Client;\nfn f() { Client::new(); }'] },
  'rust-cloud-apikey': { bad: [`${RS}/budget/publish.rs`, '.header("apikey", key)'], good: [`${RS}/gateway/agent_config/preview.rs`, '["apikey"]'] },
  'rust-day-rollover': { bad: [`${RS}/budget.rs`, 'let hour = load_settings(app).day_rollover_hour;'], good: [`${RS}/budget.rs`, 'DayStart::from_hour(cfg.day_rollover_hour);\nmod x {\n    #[cfg(test)]\n    fn t() { AppSettings { day_rollover_hour: 4 } }\n}'] },
  'rust-wallpaper-ledger': { bad: [`${RS}/wallpaper_update/local_board.rs`, '"SELECT 1 from\n  token_logs"'], good: [`${RS}/usage/stats.rs`, '"SELECT 1 FROM token_logs"'] },
  'rust-week-start': { bad: [`${RS}/budget/local_usage.rs`, 'day.weekday().num_days_from_monday()'], good: [`${RS}/period_report.rs`, 'day.weekday().num_days_from_monday()'] },
  'rust-ignored-random': { bad: [`${RS}/a.rs`, 'let _ = getrandom::fill(&mut salt);'], good: [`${RS}/a.rs`, 'getrandom::fill(&mut salt)?;'] },
  'rust-gateway-bearer': { bad: [`${RS}/gateway/upstream.rs`, 'request.bearer_auth(key)'], good: [`${RS}/quota/http.rs`, 'request.bearer_auth(key)'] },
  'rust-gateway-sse-limit': { bad: [`${RS}/gateway/convert.rs`, 'const MAX_SSE_LINE_BYTES: usize = 1;'], good: [`${RS}/gateway/convert.rs`, 'sse::MAX_SSE_LINE_BYTES'] },
  'rust-commands-storage': { bad: [`${RS}/commands/mod.rs`, 'conn.execute(sql, [])'], good: [`${RS}/commands/mod.rs`, 'ledger_scan::run(app) // conn.execute'] },
  'rust-lib-tray': { bad: [`${RS}/lib.rs`, 'TrayIconBuilder::with_id("tray")'], good: [`${RS}/tray.rs`, 'TrayIconBuilder::with_id("tray")'] },
  'ts-quota-provider-id': { bad: ['src/a.tsx', "if (id === 'openai-codex-local') {}"], good: ['src/a.test.tsx', "const id = 'openai-codex-local';"] },
  'ts-company-quota-prefix': { bad: ['src/a.ts', "id.startsWith('company-openapi-')"], good: ['src/a.ts', 'isCompanyQuotaProvider(id) // company-openapi-'] },
  'ts-legacy-switch': { bad: ['src/styles/a.css', '.mw-switch { color: red; }'], good: ['src/a.tsx', '<Switch /> // mw-switch'] },
  'android-appearance-prefs': { bad: [`${KT}/Other.kt`, 'prefs("tokenledger_appearance")'], good: [`${KT}/AppearanceStore.kt`, 'prefs("tokenledger_appearance")'] },
  'android-cipher': { bad: [`${KT}/CopyCache.kt`, 'Cipher.getInstance("AES")'], good: [`${KT}/SessionStore.kt`, 'Cipher.getInstance("AES")'] },
  'android-system-bars': { bad: [`${KT}/MainActivity.kt`, 'c.isAppearanceLightStatusBars = light'], good: [`${KT}/MainActivity.kt`, 'if (c.isAppearanceLightStatusBars == light) {}'] },
  'android-direct-table': { bad: [`${KT}/Gateway.kt`, '"/rest/v1/token_logs?select=*"'], good: [`${KT}/Gateway.kt`, '"/rest/v1/rpc/get_dashboard_stats_v2"'] },
  'ts-reduced-motion': { bad: ['src/a.ts', 'matchMedia("(prefers-reduced-motion: reduce)")'], good: ['src/utils/motion.ts', 'matchMedia("(prefers-reduced-motion: reduce)")'] },
  'ts-bare-listen': { bad: ['src/a.ts', 'return listen<string>("x", run);'], good: ['src/a.ts', 'useNativeEvents(() => listen("x", run), []);\nserver.listen(1);'] },
  'ts-detached-listen': { bad: ['src/a.ts', "useNativeEvents(() => listen('x', run), []);\nvoid listen<string>('y', run);"], good: ['src/a.ts', "useNativeEvents(() => listen('x', run), []);\nuseNativeEvents(() => { if (on) return listen('y', run); return on ? listen('z', run) : undefined; }, []);"], also: ["useNativeEvents(a);\nconst off = listen('y', run);", "useNativeEvents(a);\nlisten('y', run).then(keep);", "useNativeEvents(a);\nconst off = await listen('y', run);"] },
  'ts-raw-error-text': { bad: ['src/a.tsx', 'setError(String(cause))'], good: ['src/a.tsx', 'const key = String(raw); setName(String(raw));'], also: ['setSetupError(String(cause))'] },
  'ts-cjk-separator': { bad: ['src/a.tsx', "names.join('、')"], good: ['src/i18n/zh.ts', "names.join('、')"] },
  'ts-latency-diagnostic': { bad: ['src/a.tsx', 'formatLatencyDetailed(ms)'], good: ['src/features/gateway/Log.tsx', 'formatLatencyDetailed(ms)'] },
  'ts-latency-user': { bad: ['src/features/gateway/Log.tsx', 'formatLatency(ms)'], good: ['src/a.tsx', 'formatLatency(ms)'] },
  'test-unanchored-slice': { bad: ['tests/a.test.mjs', 'const b = html.slice(\n  html.indexOf("x"), 9);'], good: ['tests/a.test.mjs', 'const b = html.slice(anchored, anchored + 10);'] },
  'contract-reads-tests': { bad: ['tests/frontend-contracts.test.mjs', 'read("src/hooks/useStats.test.ts")'], good: ['tests/frontend-contracts.test.mjs', "names.filter((name) => !name.endsWith('.test.ts')) // useStats.test.ts"] },
  'rust-short-number': { bad: [`${RS}/widget_window.rs`, 'format!("{:.1}K", n / 1e3)'], good: [`${RS}/widget_window.rs`, 'number_format::tokens(n) // "1.2K"'] },
  'rust-cloud-rpc-wire': { bad: [`${RS}/cloud_rpc.rs`, 'if code == "PGRST202" {}'], good: [`${RS}/cloud_rpc.rs`, '/// PGRST202\nhttp::is_function_not_found(body)'] },
  'rust-cache-provenance': { bad: [`${RS}/cloud_sync/pipeline.rs`, '.header("x-tokenledger-cache-provenance", v)'], good: [`${RS}/cloud_sync/pipeline.rs`, '.header(CACHE_PROVENANCE_HEADER, v)'] },
  'rust-agent-wire-struct': { bad: [`${RS}/gateway/copy.rs`, 'pub struct View {\n    pub restorable_without_force: bool,\n    pub created_at: String,\n    pub original_existed: bool,\n}'], good: [`${RS}/gateway/copy.rs`, 'struct View {\n    created_at: String,\n    original_existed: bool,\n}'] },
  'ts-react-in-utils': { bad: ['src/utils/a.ts', "import { useState } from 'react';"], good: ['src/hooks/useA.ts', "import { useState } from 'react';"] },
  'ts-memo-language': { bad: ['src/a.tsx', "const A = memo(function A() { return <b>{t('a')}</b>; });"], good: ['src/a.tsx', "const A = memo(function A() { useLang(); return <b>{t('a')}</b>; });"] },
  'ts-stats-read': { bad: ['src/hooks/useA.ts', "invoke('get_cached_stats', {})"], good: ['src/devMockE2e.ts', "case 'get_cached_stats':"] },
  'ts-settings-save': { bad: ['src/a.tsx', "invoke<Result>('save_settings', { changes })"], good: ['src/a.tsx', 'edits.submit(patch) // `save_settings`'] },
  'ts-prices-updated': { bad: ['src/hooks/useSettings.ts', "useNativeEvents(() => listen('prices-updated', reload), []);"], good: ['src/hooks/usePriceEditor.ts', "useNativeEvents(() => listen('prices-updated', reload), []);"] },
  'ts-own-busy': { bad: ['src/components/settings/A.tsx', 'setBusy(true)'], good: ['src/hooks/useBusyAction.ts', 'setBusy(action)'] },
  'ts-own-interval': { bad: ['src/features/gateway/A.tsx', 'window.setInterval(read, 5_000)'], good: ['src/hooks/useVisiblePoll.ts', 'window.setInterval(tick, ms)'] },
  'ts-auth-mode': { bad: ['src/features/gateway/A.tsx', "let mode: 'key' | 'none';"], good: ['src/features/gateway/A.tsx', "let mode: AuthMode = 'key';"] },
  'ts-modal-keydown': { bad: ['src/a.tsx', "document.addEventListener('keydown', close);\nreturn <div role=\"dialog\" aria-modal=\"true\" />;"], good: ['src/a.tsx', "document.addEventListener('keydown', close);\nreturn <div role=\"menu\" />;"] },
  'ts-range-label': { bad: ['src/a.tsx', "t('range.week')"], good: ['src/a.tsx', "rangeControlLabel(range, custom, t('rangeName.custom'))"] },
  'e2e-own-goto': { bad: ['e2e/a.spec.ts', "await page.goto('/#usage');"], good: ['e2e/a.spec.ts', "await openPage(page, 'usage');"] },
  'e2e-page-overflow': { bad: ['e2e/a.spec.ts', 'document.documentElement.scrollWidth'], good: ['e2e/a.spec.ts', 'card.evaluate((element) => element.scrollWidth)'] },
  'test-real-sleep': { bad: ['tests/a.test.mjs', 'new Promise((resolve) => setTimeout(resolve, 15))'], good: ['tests/a.test.mjs', 'new Promise((resolve) => setTimeout(resolve, 0))'] },
};

test('只许出现在指定文件里的写法：每条规则都能拦下违规、放过合法写法', () => {
  assert.deepEqual(Object.keys(PLACEMENT_SAMPLES).sort(), PLACEMENT_RULES.map((rule) => rule.id).sort());
  // 棘轮规则在这里也按零容忍核，看的是写法认不认得。
  const rules = PLACEMENT_RULES.map((rule) => ({ ...rule, max: undefined }));
  for (const [id, { bad, good, also = [] }] of Object.entries(PLACEMENT_SAMPLES)) {
    const kinds = ([file, source]) => findMisplacedPatterns(fixture({ [file]: source }), rules).map((entry) => entry.kind);
    for (const source of [bad[1], ...also]) assert.deepEqual(kinds([bad[0], source]), [id], `${id} 没拦下违规：${source}`);
    assert.deepEqual(kinds(good), [], `${id} 误报`);
  }
});

test('只许出现在指定文件里的写法：按行定位，测试文件不算，名单过期与棘轮两头都报', () => {
  const rule = { id: 'demo', scope: /^src\//u, pattern: /forbidden\(/gu, allowed: ['src/owner.ts'], use: '用 owner' };
  const root = fixture({
    'src/a.ts': 'const x = 1;\nforbidden();\n',
    'src/a.test.ts': 'forbidden();\n',
    'src/owner.ts': 'export const nothing = 1;\n',
  });
  assert.deepEqual(findMisplacedPatterns(root, [rule]).map((entry) => entry.signature), ['src/a.ts:2', 'demo:src/owner.ts']);
  const ratchet = (max) => findMisplacedPatterns(root, [{ ...rule, allowed: [], max }]).map((entry) => entry.detail);
  assert.match(ratchet(0)[0], /存量上限 0 处，现在 1 处；.*src\/a\.ts:2$/u);
  assert.deepEqual(ratchet(1), []);
  assert.match(ratchet(2)[0], /改成它/u);
});

test('真实仓库里这些写法都只在指定文件里', () => {
  assert.deepEqual(findMisplacedPatterns(), []);
});
