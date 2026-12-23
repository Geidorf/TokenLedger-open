#!/usr/bin/env node
// 架构分层门禁：把「谁可以依赖谁」从口头约定变成机器校验。
//
// 背景：2026-10 的架构降熵复盘发现三类真实退化，它们都不是 bug，因此没有任何测试会红：
//   1. `utils/periodReport.ts` 为了拿预算规则类型反向 import `hooks/useBudget.ts`，
//      纯函数模块因此拖上了 React 侧文件；
//   2. `QuotaPanel.tsx` 与 `settings/QuotaSection.tsx` 互相 import 常量，形成组件环；
//   3. 生产页 `features/gateway/*` 依赖 `prototypes/prototypeKit.tsx`，
//      「原型目录」成了生产设计系统的实际所有者。
// 同类退化每修一次都会在别处重新长出来，所以判据必须机器化。
//
// 本门禁只看 ES 模块的静态 import 关系（含 `import type` 与动态 `import()`），
// 不看运行时行为。注释不参与判定——本仓库的注释里大量引用路径与 import 语句原文。
//
// 用法：
//   node scripts/check-architecture.mjs            校验，失败退出码 1
//   node scripts/check-architecture.mjs --json     以 JSON 输出全部问题

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

/**
 * 分层。依赖只允许从「上层」指向「下层」，同层之间允许互相依赖（UI 是一个宽带）。
 *
 * shell       src/App.tsx 与 src/main.tsx：应用装配，可以依赖任何层
 * prototypes  设计验证页，允许依赖 UI 与 utils，但生产代码不得依赖它
 * components / features  两个 UI 层：组件库与具体业务页面，互有依赖，视为同层
 * hooks       React 状态与副作用
 * utils       纯逻辑与契约解析
 * contract    src/types.ts 与 src/types/**：跨端数据契约
 * i18n        文案表，不允许依赖除自身以外的任何层
 * infra       src 根下的叶子基础设施（图表运行时等），任何层都可以依赖它
 * dev-mock    开发期 Tauri mock，只在 main.tsx 的 DEV 分支加载
 */
export const LAYER_ORDER = ['shell', 'ui', 'hooks', 'utils', 'contract', 'i18n', 'infra', 'dev-mock'];

/** 各层禁止依赖的层。表里没有的组合即允许。 */
export const FORBIDDEN_EDGES = {
  utils: ['ui', 'hooks', 'shell', 'dev-mock'],
  hooks: ['ui', 'shell', 'dev-mock'],
  contract: ['ui', 'hooks', 'shell', 'dev-mock', 'utils'],
  i18n: ['utils', 'contract', 'hooks', 'ui', 'shell', 'dev-mock'],
  ui: ['shell', 'dev-mock'],
  infra: ['ui', 'hooks', 'shell', 'dev-mock'],
};

/**
 * 已知豁免。每条都必须写明归属与理由，修完后连本行一起删除：门禁会在豁免项
 * 「已不存在」或「已不再违反」时主动失败，避免豁免表腐烂成一张没人敢动的白名单。
 */
export const KNOWN_EXEMPTIONS = [];

const SOURCE_EXTENSIONS = ['.ts', '.tsx'];

/** 去掉块注释与整行注释：注释里出现的路径/import 原文不是依赖。 */
export function stripComments(source) {
  return source
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/^[ \t]*\/\/.*$/gm, '');
}

const IMPORT_PATTERN = /(?:from\s+|import\(\s*)['"]([^'"]+)['"]/g;

/** 解析一个文件的相对依赖，返回真实存在的目标文件绝对路径集合。 */
export function resolveLocalImports(file, source, exists = fs.existsSync) {
  const deps = new Set();
  const cleaned = stripComments(source);
  let match;
  IMPORT_PATTERN.lastIndex = 0;
  while ((match = IMPORT_PATTERN.exec(cleaned))) {
    const request = match[1];
    if (!request.startsWith('.')) continue;
    const base = path.resolve(path.dirname(file), request);
    const hit = [
      ...SOURCE_EXTENSIONS.map((extension) => base + extension),
      ...SOURCE_EXTENSIONS.map((extension) => path.join(base, 'index' + extension)),
    ].find((candidate) => exists(candidate));
    if (hit) deps.add(hit);
  }
  return deps;
}

export function isSourceFile(name) {
  return SOURCE_EXTENSIONS.some((extension) => name.endsWith(extension))
    && !/\.test\.(ts|tsx)$/.test(name)
    && !/\.d\.ts$/.test(name);
}

/** 收集 src 下所有参与判定的源文件（不含测试与类型声明）。 */
export function collectSourceFiles(root = ROOT, readdir = fs.readdirSync) {
  const out = [];
  const walk = (dir) => {
    for (const entry of readdir(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) walk(full);
      else if (isSourceFile(entry.name)) out.push(full);
    }
  };
  walk(path.join(root, 'src'));
  return out;
}

/** 仓库内相对路径，统一正斜杠。 */
export function toRepoPath(root, file) {
  return path.relative(root, file).split(path.sep).join('/');
}

/** 文件的层归属。 */
export function layerOf(repoPath) {
  if (!repoPath.startsWith('src/')) return null;
  const parts = repoPath.split('/');
  if (parts.length === 2) {
    if (parts[1] === 'types.ts') return 'contract';
    if (parts[1] === 'App.tsx' || parts[1] === 'main.tsx') return 'shell';
    if (DEV_MOCK_PATTERN.test(repoPath)) return 'dev-mock';
    return 'infra';
  }
  const top = parts[1];
  if (top === 'types') return 'contract';
  if (top === 'i18n') return 'i18n';
  if (top === 'utils') return 'utils';
  if (top === 'hooks') return 'hooks';
  if (top === 'components' || top === 'features') return 'ui';
  if (top === 'prototypes') return 'prototypes';
  return null;
}

/** 建立 file → deps 的依赖图，并附上分层信息。 */
export function buildGraph(root = ROOT, files = collectSourceFiles(root)) {
  const graph = new Map();
  for (const file of files) {
    graph.set(file, resolveLocalImports(file, fs.readFileSync(file, 'utf8')));
  }
  return graph;
}

/**
 * 分层违规：被判为「禁止的跨层依赖」的边。
 */
export function findLayerViolations(root, graph) {
  const violations = [];
  for (const [file, deps] of graph) {
    const from = layerOf(toRepoPath(root, file));
    if (!from) continue;
    const forbidden = FORBIDDEN_EDGES[from] ?? [];
    for (const dep of deps) {
      const to = layerOf(toRepoPath(root, dep));
      if (!to || to === from) continue;
      if (!forbidden.includes(to)) continue;
      violations.push({ from: toRepoPath(root, file), to: toRepoPath(root, dep), fromLayer: from, toLayer: to });
    }
  }
  return violations;
}

/** 生产代码不得依赖设计验证页：只有 prototypes 内部与 App.tsx 的懒加载路由可以引用。 */
export const PROTOTYPE_IMPORTERS_ALLOWED = new Set(['src/App.tsx']);

export function findPrototypeLeaks(root, graph) {
  const leaks = [];
  for (const [file, deps] of graph) {
    const from = toRepoPath(root, file);
    if (layerOf(from) === 'prototypes') continue;
    if (PROTOTYPE_IMPORTERS_ALLOWED.has(from)) continue;
    for (const dep of deps) {
      const to = toRepoPath(root, dep);
      if (layerOf(to) !== 'prototypes') continue;
      leaks.push({ from, to });
    }
  }
  return leaks;
}

/**
 * `src/utils/**` 只放纯逻辑：React hook 一律住 `src/hooks/`。
 *
 * 这条规则是在把 `useTheme`、`useDashboardLayouts`、`useDashboardDisplayPreferences`
 * 从 `utils/` 迁到 `hooks/` 之后才立起来的——之前三个 hook 住在 utils 里，规则无法成立。
 */
export const REACT_PACKAGES = new Set(['react', 'react-dom', 'react/jsx-runtime', 'react/jsx-dev-runtime']);

const EXTERNAL_IMPORT_PATTERN = /(?:from\s+|import\(\s*)['"]([^'"]+)['"]/g;

export function findReactInUtils(root, graph, readFile = (file) => fs.readFileSync(file, 'utf8')) {
  const offenders = [];
  for (const file of graph.keys()) {
    const from = toRepoPath(root, file);
    if (layerOf(from) !== 'utils') continue;
    const requests = [...stripComments(readFile(file)).matchAll(EXTERNAL_IMPORT_PATTERN)].map((match) => match[1]);
    if (requests.some((request) => REACT_PACKAGES.has(request))) offenders.push({ from });
  }
  return offenders;
}

/**
 * 开发 mock 只能在 DEV 且非 Tauri 环境加载，因此只允许 main.tsx 与 devMock 系列互相引用。
 */
export const DEV_MOCK_PATTERN = /(^|\/)devMock[A-Za-z0-9]*\.tsx?$/;

export function findDevMockLeaks(root, graph) {
  const leaks = [];
  for (const [file, deps] of graph) {
    const from = toRepoPath(root, file);
    if (from === 'src/main.tsx' || DEV_MOCK_PATTERN.test(from)) continue;
    for (const dep of deps) {
      const to = toRepoPath(root, dep);
      if (DEV_MOCK_PATTERN.test(to)) leaks.push({ from, to });
    }
  }
  return leaks;
}

/** 依赖环：返回每个环的成员路径（升序去重，便于稳定比较）。 */
export function findCycles(root, graph) {
  return graphCycles(graph, (file) => toRepoPath(root, file));
}

/** 任意「节点 → 依赖集合」图里的环；`label` 把节点变成报告里的名字。 */
function graphCycles(graph, label) {
  const state = new Map();
  const stack = [];
  const cycles = new Map();
  const visit = (file) => {
    state.set(file, 'active');
    stack.push(file);
    for (const dep of graph.get(file) ?? []) {
      const seen = state.get(dep);
      if (seen === 'active') {
        const members = stack.slice(stack.indexOf(dep)).map(label).sort();
        cycles.set(members.join(' -> '), members);
      } else if (!seen) {
        visit(dep);
      }
    }
    stack.pop();
    state.set(file, 'done');
  };
  for (const file of graph.keys()) if (!state.get(file)) visit(file);
  return [...cycles.values()];
}


/**
 * 测试里的「切片定位」不得用 `text.slice(text.indexOf(a), text.indexOf(b))`。
 *
 * `indexOf` 找不到返回 -1，而 `slice(-1, ...)` 会把它当成「从倒数第一个字符开始」，
 * `slice(a, -1)` 则「切到倒数第一个字符」——锚点一改名，切片就悄悄变成空串或整份文件，
 * 后面的 `includes` / `toContain` 断言照样能过。实测踩到过：一条 Android 分享海报的断言
 * 因为终点锚点缩进写错 4 个空格，实际比对的是整份文件，一年多都是假通过。
 *
 * 正确的写法是先 `indexOf` 再断言 `>= 0`（或使用测试里的 `anchorIndex` / `between` 助手）。
 */
export const UNANCHORED_SLICE_PATTERN = /\.slice\(\s*[A-Za-z_$][\w.$]*\.indexOf\(/;

export function collectTestFiles(root = ROOT, readdir = fs.readdirSync) {
  const found = [];
  const walk = (directory) => {
    let entries;
    try {
      entries = readdir(directory, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      if (entry.name === 'node_modules' || entry.name.startsWith('.')) continue;
      const full = path.join(directory, entry.name);
      if (entry.isDirectory()) walk(full);
      else if (/\.test\.(mjs|ts|tsx|js)$/.test(entry.name)) found.push(full);
    }
  };
  for (const relative of ['tests', 'src']) walk(path.join(root, relative));
  return found.sort();
}

export function findUnanchoredSlices(root, files, readFile = (file) => fs.readFileSync(file, 'utf8')) {
  const offenders = [];
  for (const file of files) {
    const source = readFile(file).replace(/\r\n/g, '\n');
    source.split('\n').forEach((line, index) => {
      if (UNANCHORED_SLICE_PATTERN.test(line)) {
        offenders.push({ from: toRepoPath(root, file), line: index + 1 });
      }
    });
  }
  return offenders;
}

/**
 * 环境变量清单必须与代码一致。
 *
 * 应用读 60+ 个环境变量：少数是自己的开关，多数是**外部工具自己的目录约定**（`CODEX_HOME`、
 * `XDG_*`、`GEMINI_CLI_HOME`…），还有一批只在测试里出现。这份名单此前只散落在各文件的
 * `env::var` 调用点里，没人能一次说清「我们到底读哪些变量」——而多读一个来自环境的输入，
 * 就意味着多一条用户看不见的影响路径。
 *
 * 权威清单在 `docs/architecture/environment.md` 的 `<!-- env-vars:start -->` 区间内；
 * 判据双向比对：代码里有、文档里没有 → 漏登记；文档里有、代码里没有 → 过期条目。
 */
export const ENV_DOC_PATH = 'docs/architecture/environment.md';
export const ENV_MARKER_START = '<!-- env-vars:start -->';
export const ENV_MARKER_END = '<!-- env-vars:end -->';
export const ENV_CALL_PATTERN = /env::var(?:_os)?\("([A-Za-z_0-9]+)"\)|env_dir\("([A-Za-z_0-9]+)"\)/g;
export const ENV_CONST_PATTERN = /"((?:TOKENLEDGER_|TL_|T167_)[A-Z_0-9]+)"/g;

export function collectRustFiles(root = ROOT, readdir = fs.readdirSync) {
  const found = [];
  const walk = (directory) => {
    let entries;
    try {
      entries = readdir(directory, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      if (entry.name === 'node_modules' || entry.name.startsWith('.') || entry.name === 'target') continue;
      const full = path.join(directory, entry.name);
      if (entry.isDirectory()) walk(full);
      else if (entry.name.endsWith('.rs')) found.push(full);
    }
  };
  walk(path.join(root, 'src-tauri'));
  return found.sort();
}

export function collectEnvironmentNames(files, readFile = (file) => fs.readFileSync(file, 'utf8')) {
  const names = new Set();
  for (const file of files) {
    const source = readFile(file);
    for (const match of source.matchAll(ENV_CALL_PATTERN)) names.add(match[1] ?? match[2]);
    for (const match of source.matchAll(ENV_CONST_PATTERN)) names.add(match[1]);
  }
  return names;
}

export function documentedEnvironmentNames(docText) {
  const start = docText.indexOf(ENV_MARKER_START);
  const end = docText.indexOf(ENV_MARKER_END);
  if (start < 0 || end < start) return null;
  const block = docText.slice(start + ENV_MARKER_START.length, end);
  return new Set([...block.matchAll(/`([A-Za-z_0-9]+)`/g)].map((match) => match[1]));
}

export function findEnvironmentDrift(root, files = collectRustFiles(root), readFile = (file) => fs.readFileSync(file, 'utf8')) {
  // 只在真实应用仓库里生效：合成夹具（判据自测）没有 `src-tauri`，不该被这条判据牵连。
  if (files.length === 0 && !fs.existsSync(path.join(root, 'src-tauri'))) return [];
  const documented = documentedEnvironmentNames(readFile(path.join(root, ENV_DOC_PATH)));
  if (documented === null) {
    return [{ kind: 'env-doc-missing', signature: ENV_DOC_PATH, detail: `清单缺少 ${ENV_MARKER_START} / ${ENV_MARKER_END} 标记` }];
  }
  const used = collectEnvironmentNames(files, readFile);
  const drift = [];
  for (const name of [...used].sort()) {
    if (!documented.has(name)) {
      drift.push({ kind: 'env-undocumented', signature: name, detail: `代码读取了 ${name}，但 ${ENV_DOC_PATH} 的清单里没有它` });
    }
  }
  for (const name of [...documented].sort()) {
    if (!used.has(name)) {
      drift.push({ kind: 'env-stale', signature: name, detail: `清单里的 ${name} 在代码里已经没有读取点，请删除该条目` });
    }
  }
  return drift;
}

/**
 * 持久化文件清单必须与代码一致。
 *
 * 应用往磁盘写了 59 个文件：设置、缓存、last-good 快照、跨进程锁、外部工具的接管备份……
 * 它们此前只散落在各模块的 `const X_FILE: &str = "..."` 里。谁能写哪个文件、是否需要跨进程锁，
 * 是排查「状态不一致」时最先要回答的问题，而此前没人能一次说清。
 *
 * 权威清单在 `docs/architecture/state-files.md` 的 `<!-- state-files:start -->` 区间内；
 * 判据双向比对：代码里有、文档里没有 → 漏登记；文档里有、代码里没有 → 过期条目。
 */
export const STATE_DOC_PATH = 'docs/architecture/state-files.md';
export const STATE_MARKER_START = '<!-- state-files:start -->';
export const STATE_MARKER_END = '<!-- state-files:end -->';
export const STATE_FILE_PATTERN = /const [A-Z_0-9]+_FILE: &str =\s*"([^"]+)";/g;

export function collectStateFileNames(files, readFile = (file) => fs.readFileSync(file, 'utf8')) {
  const names = new Set();
  for (const file of files) {
    for (const match of readFile(file).matchAll(STATE_FILE_PATTERN)) names.add(match[1]);
  }
  return names;
}

export function documentedStateFileNames(docText) {
  const start = docText.indexOf(STATE_MARKER_START);
  const end = docText.indexOf(STATE_MARKER_END);
  if (start < 0 || end < start) return null;
  const block = docText.slice(start + STATE_MARKER_START.length, end);
  return new Set([...block.matchAll(/`([^`]+)`/g)].map((match) => match[1]));
}

export function findStateFileDrift(root, files = collectRustFiles(root), readFile = (file) => fs.readFileSync(file, 'utf8')) {
  // 只在真实应用仓库里生效（与环境变量判据同一条作用域规则）。
  if (files.length === 0 && !fs.existsSync(path.join(root, 'src-tauri'))) return [];
  const documented = documentedStateFileNames(readFile(path.join(root, STATE_DOC_PATH)));
  if (documented === null) {
    return [{ kind: 'state-doc-missing', signature: STATE_DOC_PATH, detail: `清单缺少 ${STATE_MARKER_START} / ${STATE_MARKER_END} 标记` }];
  }
  const used = collectStateFileNames(files, readFile);
  const drift = [];
  for (const name of [...used].sort()) {
    if (!documented.has(name)) {
      drift.push({ kind: 'state-undocumented', signature: name, detail: `代码写入了 ${name}，但 ${STATE_DOC_PATH} 的清单里没有它` });
    }
  }
  for (const name of [...documented].sort()) {
    if (!used.has(name)) {
      drift.push({ kind: 'state-stale', signature: name, detail: `清单里的 ${name} 在代码里已经没有定义，请删除该条目` });
    }
  }
  return drift;
}

/**
 * 开发脚本索引必须与 `scripts/` 目录一致。
 *
 * 仓库有 60+ 个 Node 脚本：判据、编排、发布、迁移、一次性手工工具混在一起。没有索引时，
 * 「这个脚本还有用吗、谁在跑它」只能靠猜——而删错一个发布脚本的代价很高。
 * 权威索引在 `docs/architecture/scripts.md`，判据双向比对目录与清单。
 */
export const SCRIPT_DOC_PATH = 'docs/architecture/scripts.md';
export const SCRIPT_MARKER_START = '<!-- scripts:start -->';
export const SCRIPT_MARKER_END = '<!-- scripts:end -->';

export function collectScriptNames(root = ROOT, readdir = fs.readdirSync) {
  let entries;
  try {
    entries = readdir(path.join(root, 'scripts'));
  } catch {
    return [];
  }
  return entries.filter((name) => name.endsWith('.mjs') && !name.startsWith('.')).sort();
}

export function documentedScriptNames(docText) {
  const start = docText.indexOf(SCRIPT_MARKER_START);
  const end = docText.indexOf(SCRIPT_MARKER_END);
  if (start < 0 || end < start) return null;
  const block = docText.slice(start + SCRIPT_MARKER_START.length, end);
  return new Set([...block.matchAll(/`([^`]+)`/g)].map((match) => match[1]));
}

export function findScriptDrift(root, readFile = (file) => fs.readFileSync(file, 'utf8')) {
  const onDisk = collectScriptNames(root);
  if (onDisk.length === 0) return [];
  const documented = documentedScriptNames(readFile(path.join(root, SCRIPT_DOC_PATH)));
  if (documented === null) {
    return [{ kind: 'scripts-doc-missing', signature: SCRIPT_DOC_PATH, detail: `索引缺少 ${SCRIPT_MARKER_START} / ${SCRIPT_MARKER_END} 标记` }];
  }
  const drift = [];
  for (const name of onDisk) {
    if (!documented.has(name)) {
      drift.push({ kind: 'script-undocumented', signature: name, detail: `scripts/${name} 不在 ${SCRIPT_DOC_PATH} 的索引里` });
    }
  }
  for (const name of [...documented].sort()) {
    if (!onDisk.includes(name)) {
      drift.push({ kind: 'script-stale', signature: name, detail: `索引里的 ${name} 在 scripts/ 下不存在，请删除该条目` });
    }
  }
  return drift;
}

/**
 * 判据脚本必须有配套测试，除非在索引里逐条说明原因。
 *
 * 判据的价值全在「它还在生效」这一件事上：一条没人守的判据，改坏后只会表现为不再拦，
 * 而不会有人发现。所以约定是「每个 `check-*.mjs` 都有 `<name>.test.mjs`」。
 *
 * 确实无法写测试的（例如 `check-android-kotlin.mjs` 是编译器驱动、靠「能不能编过」自证），
 * 必须在 `docs/architecture/scripts.md` 的 `<!-- untested-judges:start -->` 区间里登记原因。
 * 判据双向比对：缺测试又没登记 → 失败；登记了但已经有了测试 → 过期条目。
 */
export const UNTESTED_JUDGES_MARKER_START = '<!-- untested-judges:start -->';
export const UNTESTED_JUDGES_MARKER_END = '<!-- untested-judges:end -->';

export function documentedUntestedJudges(docText) {
  const start = docText.indexOf(UNTESTED_JUDGES_MARKER_START);
  const end = docText.indexOf(UNTESTED_JUDGES_MARKER_END);
  if (start < 0 || end < start) return null;
  const block = docText.slice(start + UNTESTED_JUDGES_MARKER_START.length, end);
  return new Set([...block.matchAll(/`([^`]+)`/g)].map((match) => match[1]));
}

export function findUntestedJudges(root = ROOT, readFile = (file) => fs.readFileSync(file, 'utf8'), readdir = fs.readdirSync) {
  // 判据脚本本身不是测试文件：`check-x.test.mjs` 是被测对象，不需要再有自己的测试。
  const judges = collectScriptNames(root, readdir).filter((name) => /^check-.*\.mjs$/.test(name) && !name.endsWith('.test.mjs'));
  if (judges.length === 0) return [];
  const documented = documentedUntestedJudges(readFile(path.join(root, SCRIPT_DOC_PATH)));
  if (documented === null) {
    return [{ kind: 'judges-doc-missing', signature: SCRIPT_DOC_PATH, detail: `索引缺少 ${UNTESTED_JUDGES_MARKER_START} / ${UNTESTED_JUDGES_MARKER_END} 标记` }];
  }
  const drift = [];
  for (const judge of judges) {
    const testName = `${judge.replace(/\.mjs$/, '')}.test.mjs`;
    const hasTest = collectScriptNames(root, readdir).includes(testName);
    if (!hasTest && !documented.has(judge)) {
      drift.push({ kind: 'judge-untested', signature: judge, detail: `scripts/${judge} 没有配套 ${testName}，也没在索引里说明原因` });
    }
    if (hasTest && documented.has(judge)) {
      drift.push({ kind: 'judge-exception-stale', signature: judge, detail: `${judge} 已经有测试了，请从「没有配套测试」清单里删除` });
    }
  }
  for (const name of [...documented].sort()) {
    if (!judges.includes(name)) {
      drift.push({ kind: 'judge-exception-unknown', signature: name, detail: `清单里的 ${name} 不是 check-*.mjs 脚本，请删除该条目` });
    }
  }
  return drift;
}

/** 本地专用门禁的登记区：写在脚本索引里，带理由。 */
export const LOCAL_ONLY_GATES_MARKER_START = '<!-- local-only-gates:start -->';
export const LOCAL_ONLY_GATES_MARKER_END = '<!-- local-only-gates:end -->';

export function documentedLocalOnlyGates(docText) {
  const start = docText.indexOf(LOCAL_ONLY_GATES_MARKER_START);
  const end = docText.indexOf(LOCAL_ONLY_GATES_MARKER_END);
  if (start < 0 || end < start) return null;
  const block = docText.slice(start + LOCAL_ONLY_GATES_MARKER_START.length, end);
  return new Set([...block.matchAll(/`([^`]+)`/gu)].map((match) => match[1]));
}

/**
 * 脚本索引里写的 `npm run xxx` 必须真的存在。
 *
 * 索引是这套仓库里读得最多的一份文档（每加一个判据都要登记）。它最容易坏的方式不是漏条目
 * ——那条已有判据——而是**触发列里写着一个早被改名或删掉的脚本名**：读的人照着敲，得到
 * 「Missing script」。本次就是这样发现 `run-build-all-local.mjs` 的触发列还写着
 * `npm run build:all:local`，而实际叫 `build:local`。
 */
export function findDocScriptRefs(root, readFile = (file) => fs.readFileSync(file, 'utf8')) {
  let doc;
  let pkg;
  try {
    doc = readFile(path.join(root, SCRIPT_DOC_PATH));
    pkg = JSON.parse(readFile(path.join(root, 'package.json')));
  } catch {
    // 夹具目录缺这两份文件时没有可核对的对象。
    return [];
  }
  const declared = pkg.scripts || {};
  const drift = [];
  const seen = new Set();
  for (const match of doc.matchAll(/`npm run ([\w:-]+)`/gu)) {
    const name = match[1];
    if (seen.has(name)) continue;
    seen.add(name);
    if (Object.prototype.hasOwnProperty.call(declared, name)) continue;
    drift.push({
      kind: 'doc-script-missing',
      signature: name,
      detail: `${SCRIPT_DOC_PATH} 里写了 \`npm run ${name}\`，但 package.json 没有这个脚本`,
    });
  }
  // 反向：索引的「触发」列说某个 npm 脚本会跑这个文件，那就必须真的跑它。
  // 这条挡的是「换了 npm 别名指向的脚本，索引没跟着改」——读的人以为 `check:copy` 跑的是这一份。
  for (const line of doc.split(String.fromCharCode(10))) {
    if (!line.startsWith('| `')) continue;
    const cells = line.replace(/^\|/u, '').replace(/\|$/u, '').split('|').map((cell) => cell.trim());
    if (cells.length < 3) continue;
    const file = /^`([^`]+)`/u.exec(cells[0]);
    if (!file) continue;
    const script = file[1];
    for (const match of cells[cells.length - 1].matchAll(/`npm run ([\w:-]+)`/gu)) {
      const command = declared[match[1]];
      if (typeof command !== 'string') continue;
      if (command.includes(script)) continue;
      drift.push({
        kind: 'doc-script-unwired',
        signature: `${script} -> ${match[1]}`,
        detail: `${SCRIPT_DOC_PATH} 说 \`npm run ${match[1]}\` 会跑 ${script}，但它实际跑的是 ${command}`,
      });
    }
  }
  return drift;
}

/**
 * 状态页上的数字必须与仓库实测一致。
 *
 * 起因：`README.md` 的「当前状态」表两次滞后几十批——ADR 写 74 条（实际 109）、
 * `commands/mod.rs` 写 17,761 行（实际 10,042，还附着一句早已失效的「等两条分支合入」）。
 * **过期的数字比没有数字更糟**：它会让人对「哪里还有债」形成错误判断。
 *
 * 只核对能**从仓库算出**的四项：ADR 条数、最大 Rust 文件行数、文案棘轮条数与文件数、判据条数。
 * 其余（如「全量门禁通过」）是断言不是测量，机器核不了，不在此判据范围内。
 */
/**
 * ADR 的两条交叉判据。
 *
 * 1. **索引必须完整**：`decisions.md` 自己写着「新增一条 ADR 后必须同时加进索引」，但从来没有
 *    判据管它——实测索引只维护到 072，之后 64 条都没进导航。这个索引是唯一的导航入口，漏进去
 *    的 ADR 等于不存在。
 * 2. **引用必须落地**：文档里写 `ADR-ARCH-172` 却找不到对应标题时，读者点不到、也没法核对论证。
 *    本条判据上线时就抓到 4 条「引用了但没写」（172/177/185/190）。
 *
 * 编号按整数比较，所以 `089` 与 `89` 等价；标题写成 `088～090` 这种区间时按区间展开。
 */
function adrKnownNumbers(headings) {
  const known = new Set();
  for (const heading of headings) {
    const key = heading.replace(/^ADR-ARCH-/u, '');
    if (key.includes('\uFF5E')) {
      const [from, to] = key.split('\uFF5E').map((part) => Number.parseInt(part, 10));
      for (let value = from; value <= to; value += 1) known.add(String(value));
      continue;
    }
    known.add(String(Number.parseInt(key, 10)));
  }
  return known;
}

function markdownDocs(root) {
  const files = [];
  const walk = (relative) => {
    let entries;
    try {
      entries = fs.readdirSync(path.join(root, relative), { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      const next = `${relative}/${entry.name}`;
      if (entry.isDirectory()) walk(next);
      else if (entry.name.endsWith('.md')) files.push(next);
    }
  };
  walk('docs');
  if (fs.existsSync(path.join(root, 'README.md'))) files.push('README.md');
  return files;
}

/**
 * 「当前事实」类文档里引用的仓库路径必须真的存在。
 *
 * 只扫**描述现状**的文档（README / DESIGN / REQUIREMENTS / `docs/architecture/*`，除历史性的
 * `decisions.md` 与 `history.md`——那两份记的是「当时在哪儿」，改成新路径等于篡改记录）。
 *
 * 只认**根相对**写法（`src/…`、`src-tauri/…`、`scripts/…`、`supabase/…`、`apps/…`）：裸文件名
 * （`runner.rs`）与运行时数据文件（`prices.overrides-state.json`）在任何目录下都可能有、也可能
 * 本来就不在仓库里，把它们纳入判据只会制造误报——而误报率决定判据能活多久。
 *
 * 带省略号的写法（`apps/android/…/Foo.kt`）跳过：它本来就不是一个可解析的路径。
 */
const DOC_PATH_EXTENSIONS = ['rs', 'ts', 'tsx', 'mjs', 'kt', 'md', 'json', 'sql', 'css', 'yml', 'toml'];
// 只认仓库根相对、且**一定在仓库里**的前缀。`docs/` 刻意排除：① 公开仓库只发布文档的一个子集，
// `docs/task-logs/…`、`docs/BACKLOG.md` 等是内部溯源标记；② 设计稿会写「建议新建 `docs/contracts/x.md`」，
// 那是提案不是现状。
const DOC_PATH_PATTERN = new RegExp(
  '`((?:src|src-tauri|scripts|supabase|apps|fixtures|tests|e2e)/[A-Za-z0-9_@./-]+\\.(?:' + DOC_PATH_EXTENSIONS.join('|') + '))`',
  'gu',
);

function currentTruthDocs(root) {
  // `AGENTS.md` / `CONTRIBUTING.md` / `CLAUDE.md` 是**开工必读**的三份，链接一断就是「第一份文档就指错」。
  const files = ['README.md', 'AGENTS.md', 'CONTRIBUTING.md', 'CLAUDE.md', 'docs/DESIGN.md', 'docs/REQUIREMENTS.md'];
  // 机器契约描述的是「现在必须成立的东西」，与设计稿（`docs/design/`）不同：后者是提案，
  // 里面写「新文件 X」是计划而不是现状，把提案也纳入只会逼人去改历史方案。
  try {
    for (const name of fs.readdirSync(path.join(root, 'docs', 'contracts'))) {
      if (name.endsWith('.md')) files.push(`docs/contracts/${name}`);
    }
  } catch {
    // 没有 contracts 目录时跳过。
  }
  let entries = [];
  try {
    entries = fs.readdirSync(path.join(root, 'docs', 'architecture'), { withFileTypes: true });
  } catch {
    return files;
  }
  for (const entry of entries) {
    if (!entry.isFile() || !entry.name.endsWith('.md')) continue;
    if (entry.name === 'decisions.md' || entry.name === 'history.md') continue;
    files.push(`docs/architecture/${entry.name}`);
  }
  return files;
}

/**
 * 脚本索引里「每个判据有几条自测」那一列必须等于测试文件里 `test(` 的个数。
 *
 * 这一列是「复述一个能从仓库算出来的数字」（ADR-ARCH-190），而它会随每一次加测试漂移——
 * 实测上线时 `check-tauri-commands` 写着 5 条、实际 6 条。
 *
 * 只核形如 `| \`x.mjs\` | \`x.test.mjs\` | N 条 |` 的行；「工具型」和「—」的行跳过。
 */
const TEST_COUNT_ROW = /^\| `([a-z0-9-]+\.mjs)` \| `([a-z0-9-]+\.test\.mjs)` \| (\d+) \u6761 \|$/gmu;

export function findTestCountDrift(root = ROOT, readFile = (file) => fs.readFileSync(file, 'utf8')) {
  let doc;
  try {
    doc = readFile(path.join(root, 'docs', 'architecture', 'scripts.md'));
  } catch {
    return [];
  }
  const drift = [];
  for (const match of doc.matchAll(TEST_COUNT_ROW)) {
    const [, script, testFile, claimed] = match;
    let source;
    try {
      source = readFile(path.join(root, 'scripts', testFile));
    } catch {
      drift.push({
        kind: 'test-count-missing',
        signature: `scripts/${testFile}`,
        detail: `索引列出 ${testFile}，但文件不存在`,
      });
      continue;
    }
    const actual = (source.match(/^test\(/gmu) || []).length;
    if (actual === Number(claimed)) continue;
    drift.push({
      kind: 'test-count-drift',
      signature: script,
      detail: `索引写 ${script} 有 ${claimed} 条自测，${testFile} 里实际 ${actual} 条`,
    });
  }
  return drift;
}

/**
 * `docs/DESIGN.md` 说 db.rs「当前 vN」，这个 N 必须等于 `db.rs` 里最大的 `*_SCHEMA_VERSION`。
 *
 * 「当前 schema 是第几版」是个**能从仓库算出来**的数字，却写在设计文档的模块地图里：加一版迁移就
 * 漂一次，而读文档的人会以为库里还是老版本。本仓库每个迁移都是「一个常量 + 一段 `if user_version <
 * 常量`」，所以「当前版本」就是这些常量的最大值——没有第六处需要维护。
 */
/**
 * 架构地图必须提到 `src-tauri/src/` 的每一个顶层模块。
 *
 * 这张图存在的意义是「下一个人知道有哪些模块可以直接用」。实测它漏了 **10 个**真实模块
 * （`usage_anomaly`、`period_report`、`budget::publish`、`routing_publish`、`peer_live`、
 * `query_snapshot`、`models_dev`、`project_index`、`autostart`、`peer_wire`）——建了共享模块却不
 * 登记，等于让它退回成某个人脑子里的知识。
 *
 * 排除 `main.rs`（启动壳）与 `*_tests.rs`（测试外迁的落点）：它们不是「可以拿来用的模块」。
 */
/**
 * 安卓侧的加密落盘信封只能有一处实现。
 *
 * `DashboardCache` 与 `QuotaCache` 此前各写一遍 AES-GCM 的 `encrypt` / `decrypt`（`iv.payload` 两段
 * Base64、`AAD = preferenceKey`、128 位标签）。信封是**落盘格式**：三条里任何一条在两个实现之间
 * 漂开，就会有一半缓存读不出来，而没有任何测试比对过两份实现是否一致。
 *
 * 判据只认一个客观事实：`Cipher.getInstance` 在 `apps/android/.../main` 里只允许出现在共享信封
 * 文件里。新增第二处就等于又写了一遍信封。
 */
const ANDROID_CIPHER_FILE = 'AesGcmPreferenceCipher.kt';
const ANDROID_MAIN = 'apps/android/app/src/main';

// `SessionStore.kt` 是**有意保留**的第二处：它存的是会话令牌，信封与偏好项缓存不同——
// 两个独立偏好键（`KEY_IV` + `KEY_PAYLOAD`）而不是一个 `iv.payload` 字符串，且不绑定 AAD。
// 合并会改变已落盘的会话格式，需要迁移，属于数据格式决策而不是机械合并（ADR-ARCH-170 的列差异法）。
// 这条白名单的意思不是「允许两份」，而是「这两份各有理由，第三份不行」。
const ANDROID_CIPHER_ALLOWED = new Set([ANDROID_CIPHER_FILE, 'SessionStore.kt']);

/**
 * 每份契约文档都必须被「契约之外」的东西引用。
 *
 * 审计时发现三份契约（`behavior-analysis-local-v1`、`gateway-safety-v1`、
 * `legacy-codex-restore-v1`）**在全仓库无人提及**：契约写在那里，实现与测试从不引用它，改行为的
 * 人根本不知道有这份契约。契约的价值在于「改之前先看它」，没人知道它存在就等于不存在。
 *
 * 引用面：`src/`、`src-tauri/src/`、`tests/`、`supabase/`、`scripts/`、`docs/architecture/`。
 * 契约目录自身不算（否则每份都「被自己引用」）。
 */
const CONTRACT_REFERENCE_ROOTS = ['src', 'src-tauri/src', 'tests', 'supabase', 'scripts', 'docs/architecture'];

function collectTextFiles(root, relative, out) {
  let entries;
  try {
    entries = fs.readdirSync(path.join(root, relative), { withFileTypes: true });
  } catch {
    return;
  }
  for (const entry of entries) {
    const next = `${relative}/${entry.name}`;
    if (entry.isDirectory()) {
      collectTextFiles(root, next, out);
      continue;
    }
    if (/\.(rs|ts|tsx|kt|mjs|sql|md|json)$/u.test(entry.name)) out.push(next);
  }
}

/**
 * 每条判据的测试必须**构造违规**，不能只断言「真实仓库没有违规」。
 *
 * ADR-ARCH-142 说过「一直存在但从没被执行的判据等于不存在」；这里防的是它的一半：
 * 一个判据的测试如果只跑真实仓库，它证明的是「今天仓库干净」，而不是「判据会报警」。
 * 判据失效（比如正则写错、字段改名）时那种测试照样绿。
 *
 * 规则：`check-architecture.mjs` 里每个导出的 `find*` 都必须有一个测试块同时满足
 * 「调用了它」与「用了 `fixture(` 或 `writeDecisions(` 构造出来的违规样本」。
 */
/**
 * 安卓侧的每个 SharedPreferences 文件都必须登记在 `state-files.md`。
 *
 * 桌面侧的持久文件清单由第 8 条判据双向核对，但安卓是另一套存储（SharedPreferences + Keystore），
 * 此前**完全没有清单**。它的风险与桌面同类：改一个偏好文件名，用户的会话就悄悄丢了。
 *
 * 只核一个方向（代码 → 文档）：文档里多写的行由人维护，代码里新写的文件必须先登记。
 */
const ANDROID_PREFS_PATTERNS = [
  /getSharedPreferences\("([a-z_]+)"/gu,
  /PREFS_NAME = "([a-z_]+)"/gu,
  /PREFS = "([a-z_]+)"/gu,
];

/**
 * CI 里跑的每一步 `npm run X`，本地 `npm run check` 也必须跑——除非它需要外部环境。
 *
 * 起因：`typecheck:e2e` 只在 CI 里跑。于是「本地全量门禁全绿、CI 红」是可能的，而且真的发生了
 * ——一次类型搬迁之后，`e2e/budget.spec.ts` 仍在旧路径 import，本地什么都没报。
 *
 * 需要外部环境的步骤显式列在下面并写明原因。**新加一个 CI 步骤时，这个判据会先红**，
 * 逼人决定「本地也跑」还是「写进豁免表并说明为什么」。
 */
const CI_ONLY_STEPS = new Map([
  ['build', 'Tauri release 构建，需要完整桌面工具链'],
  ['supabase:verify:release', '需要本地 Supabase 容器'],
  ['test:e2e', '需要 Playwright 浏览器与系统依赖'],
]);

/**
 * `check-required-gates.mjs` 里点名的每个门禁，必须真的存在。
 *
 * 那个脚本决定「改了哪类文件，PR 里必须跑哪些门禁」。它按名字引用 npm 脚本——名字一旦被改
 * （比如 `check:architecture` → `check:arch`），引用就指向一个不存在的命令，而**不会有任何东西变红**：
 * 改契约的人会照着它的提示跑一条跑不通的命令，或者干脆跳过。
 *
 * 允许四类**伪门禁**：它们不是 npm 脚本，而是由别处承载的动作。每一条都要说明为什么。
 */
const PSEUDO_GATES = new Map([
  ['android-compile', '由 `npm run android:check:offline` 与 CI 的 gradle 任务承载'],
  ['android-screenshot', '由 `node scripts/run-android-gradle.mjs :app:validateDebugScreenshotTest` 承载'],
  ['diff-check', '由 `git diff --check` 承载（run-checks 里有对应步骤）'],
  ['supabase-regression', '需要本地 Supabase 容器；无容器时按 run-checks 的约定手工回放并记录'],
]);

/**
 * 文档里写的 `npm run X`，X 必须真的存在。
 *
 * 起因：`README.md` 的「从源码构建」写着 `npm run tauri build`，而 `package.json` 里**没有**
 * `tauri` 这个脚本（真正的是 `npm run build`，它先跑版本检查再调 `tauri build`）。照着 README 做的人
 * 会得到 `Missing script: tauri`——而没有任何东西会变红。
 *
 * 历史文档（`decisions.md`、`history.md`）豁免：它们会提到**已经删掉**的脚本，那是记录。
 * 占位写法（`npm run X`、`npm run check:`）跳过：那不是命令。
 */
const NPM_RUN_DOCS = ['README.md', 'CONTRIBUTING.md', 'AGENTS.md', 'CLAUDE.md', 'VERSIONING.md'];
const NPM_RUN_EXEMPT_DOCS = new Set(['docs/architecture/decisions.md', 'docs/architecture/history.md']);

/**
 * `cargo test` 必须带 `-- --test-threads=1`。
 *
 * 两条用例只在并行时互相干扰：`gateway::server::tests::real_http_ingress_timeout_and_admission_are_bounded`
 * （端口/许可分配）与 `settings::tests::model_access_is_only_written…`（跨进程锁）。这条要求此前只活在
 * CI 的 `run:` 行与 `package.json` 里——**没有写在任何一份人读的文档里**，于是新来的 agent 跑一次
 * `cargo test` 会看到两条红，然后花时间怀疑自己的改动。
 *
 * 判据覆盖面：`package.json` 的 scripts、`.github/workflows/*.yml`、以及文档里出现的 `cargo test` 命令。
 */
const CARGO_TEST_CALL = /cargo test[^\n`'"]*/gu;

/**
 * 工具链版本在四处分别写着：README 的支持声明、`package.json` 的 `engines`、`rust-toolchain.toml`、
 * 以及每个 CI 工作流的 `node-version` / `rust-toolchain@X`。
 *
 * 实测到过一次真实分叉：README 写「Node.js 22+」、CI 全用 22，而 `engines.node` 松到 `>=18`——
 * 最松的那处才是 `npm install` 真正照做的，于是坏在别处、报错与原因隔了三层。
 *
 * 判据只比**主版本下限**：Node 比 README 与 `engines`，Rust 比 `toolchain.toml` 与 CI。
 * 各处写法不同（`>=22` / `22` / `1.96.0`），所以统一取第一个数字组。
 */
function workflowsText(root, readFile) {
  let names = [];
  try {
    names = fs.readdirSync(path.join(root, '.github', 'workflows'));
  } catch {
    return '';
  }
  return names
    .filter((name) => name.endsWith('.yml') || name.endsWith('.yaml'))
    .map((name) => {
      try {
        return readFile(path.join(root, '.github', 'workflows', name));
      } catch {
        return '';
      }
    })
    .join(String.fromCharCode(10));
}

/**
 * 安卓侧的每条字符串资源、每个资源文件都必须真的被用到。
 *
 * 桌面早就有这条原则（`check-unused-exports`：导出但没人 import 就是多余接口）。安卓侧的资源是**另一种
 * 「导出」**：`strings.xml` 里加一条、`drawable/` 放一个文件，没人引用就等于一堆没人知道的死资源，
 * 而 Android 编译器不会因为「多一条字符串」报警。
 *
 * 实测（2026-12-01）当前是干净的：33 条字符串、43 个资源文件全部有引用。所以这是**零容忍**而不是基线。
 */
const ANDROID_RESOURCE_KINDS = new Set(['drawable', 'layout', 'font', 'xml', 'mipmap', 'raw', 'anim', 'color', 'menu']);

/**
 * 安卓是**只读云端看板**：它只经 Supabase 的 RPC 读，不直接读写表。
 *
 * 这条是 `architecture-map.md` §7 与 `docs/DESIGN.md` 明写的架构属性，但此前只写在文档里——
 * 谁哪天在 `SupabaseGateway` 里加一条 `/rest/v1/token_logs?...` 就直接读表了，没有任何东西会红。
 *
 * 判据只认一个客观事实：`/rest/v1/` 后面**只能是 `rpc`**。直连表的路径（含 `${...}` 拼接的）都算违规。
 */
/**
 * 耗时有**三种精度**，各有各的读者；判据只拦「用错了那一种」，不逼它们统一。
 *
 * | 函数 | 精度 | 读者 |
 * |---|---|---|
 * | `formatLatency` | 1 秒内写毫秒，否则一位小数秒 | 明细行、会话详情（用户看） |
 * | `formatLatencyDetailed` | 10 秒内两位小数 | 网关请求日志（排查要看差别） |
 * | `formatDuration`（`SessionDetailPage` 内） | 粗到秒/分/小时 | 会话总时长（读起来要顺） |
 *
 * 统一成一套会二选一地牺牲：要么日志丢精度，要么界面变啰嗦；而「会话总时长」根本不是延迟，合并是
 * 把语义不同的东西凑形式。所以这里只断言**诊断精度不出网关页、用户精度不进网关页**。
 */
export function findLatencyPrecisionDrift(root = ROOT, readFile = (file) => fs.readFileSync(file, 'utf8')) {
  const files = [];
  const walk = (dir) => {
    let entries = [];
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) { walk(full); continue; }
      if (!/\.(ts|tsx)$/u.test(entry.name) || /\.test\./u.test(entry.name)) continue;
      files.push(full);
    }
  };
  walk(path.join(root, 'src'));

  const drift = [];
  for (const full of files) {
    const relative = path.relative(root, full).replaceAll('\\', '/');
    if (relative === 'src/utils/format.ts') continue;
    let text;
    try {
      text = readFile(full);
    } catch {
      continue;
    }
    const inGateway = relative.startsWith('src/features/gateway/');
    if (!inGateway && text.includes('formatLatencyDetailed')) {
      drift.push({
        kind: 'latency-precision',
        signature: `${relative}:formatLatencyDetailed`,
        detail: `${relative} 用了诊断精度 formatLatencyDetailed；它只属于网关请求日志（${'src/features/gateway/'}）`,
      });
    }
    if (inGateway && /\bformatLatency\(/u.test(text)) {
      drift.push({
        kind: 'latency-precision',
        signature: `${relative}:formatLatency`,
        detail: `${relative} 用了用户精度 formatLatency；网关请求日志要用 formatLatencyDetailed`,
      });
    }
  }
  return drift;
}

export function findAndroidDirectTableDrift(root = ROOT, readFile = (file) => fs.readFileSync(file, 'utf8')) {
  const gateway = path.join(root, 'apps', 'android', 'app', 'src', 'main', 'java', 'com', 'jeidorf', 'tokenledger', 'mobile');
  const offenders = [];
  const walk = (dir) => {
    let entries = [];
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) { walk(full); continue; }
      if (!entry.name.endsWith('.kt')) continue;
      let text;
      try {
        text = readFile(full);
      } catch {
        continue;
      }
      const relative = path.relative(root, full).replaceAll('\\', '/');
      for (const match of text.matchAll(/"\/rest\/v1\/([^"]*)"/gu)) {
        const rest = match[1];
        if (rest.startsWith('rpc')) continue;
        offenders.push(`${relative}: /rest/v1/${rest}`);
      }
    }
  };
  walk(gateway);
  if (offenders.length === 0) return [];
  return [{
    kind: 'android-direct-table',
    signature: 'android:supabase-direct-table',
    detail: `安卓只读看板只能走 RPC，不得直连表：${offenders.slice(0, 3).join('\u3001')}`,
  }];
}

export function findAndroidUnusedResourceDrift(root = ROOT, readFile = (file) => fs.readFileSync(file, 'utf8')) {
  const resRoot = path.join(root, 'apps', 'android', 'app', 'src', 'main', 'res');
  const corpus = [];
  const collect = (dir) => {
    let entries = [];
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) { collect(full); continue; }
      if (!/\.(kt|xml)$/u.test(entry.name)) continue;
      try {
        corpus.push(readFile(full));
      } catch {
        continue;
      }
    }
  };
  collect(path.join(root, 'apps', 'android', 'app', 'src'));
  const text = corpus.join(String.fromCharCode(10));
  if (text.length === 0) return [];

  const drift = [];
  const walkRes = (dir) => {
    let entries = [];
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        // values* 目录里放的是资源条目（下面按 <string name> 逐条核），不是独立文件资源。
        if (!path.basename(full).startsWith('values')) walkRes(full);
        continue;
      }
      const folder = path.basename(dir);
      const kind = folder.split('-')[0];
      const stem = entry.name.split('.')[0];
      if (folder.startsWith('values')) continue;
      if (!ANDROID_RESOURCE_KINDS.has(kind)) continue;
      const referenced = new RegExp(`(R\\.${kind}\\.${stem}\\b|@${kind}/${stem}\\b)`, 'u').test(text);
      if (!referenced) {
        drift.push({
          kind: 'android-resource-unused',
          signature: `${kind}/${stem}`,
          detail: `安卓资源没人引用：${kind}/${stem}（${path.relative(root, full).replaceAll('\\', '/')}）`,
        });
      }
    }
  };
  walkRes(resRoot);

  // 字符串资源逐条核。
  let stringFiles = [];
  try {
    stringFiles = fs.readdirSync(resRoot).filter((name) => name.startsWith('values'));
  } catch {
    stringFiles = [];
  }
  const names = new Set();
  for (const folder of stringFiles) {
    let files = [];
    try {
      files = fs.readdirSync(path.join(resRoot, folder)).filter((name) => name.endsWith('.xml'));
    } catch {
      continue;
    }
    for (const file of files) {
      let content;
      try {
        content = readFile(path.join(resRoot, folder, file));
      } catch {
        continue;
      }
      for (const match of content.matchAll(/<string name="([\w.]+)"/gu)) names.add(match[1]);
    }
  }
  for (const name of names) {
    const referenced = new RegExp(`(R\\.string\\.${name.replaceAll('.', '\\.')}\\b|@string/${name.replaceAll('.', '\\.')}\\b)`, 'u').test(text);
    if (referenced) continue;
    drift.push({
      kind: 'android-string-unused',
      signature: `string/${name}`,
      detail: `安卓字符串资源没人引用：${name}`,
    });
  }
  return drift;
}

/**
 * 安卓的字符串资源必须**成对**：`values/` 里有的键，`values-en/` 里也必须有；反之亦然。
 *
 * 「翻译了一半」是最常见也最难发现的一类：加一条中文界面文案时顺手只写 `values/strings.xml`，
 * 英文界面下那一条要么退回中文、要么显示成键名。编译器不管，`check:copy` 也不管（它管的是 Kotlin 字面量），
 * 于是它会一直躺在那里，直到某个英文用户截图。
 *
 * 两个方向都要核：
 * - **缺英文**：`values/` 有、`values-en/` 没有 → 英文界面下会掉回中文；
 * - **多英文**：`values-en/` 有、`values/` 没有 → 源文案被删了，译文成了没人知道的死条目。
 *
 * 只核 `<string>`（与「安卓资源必须被引用」一致）；`plurals` / `string-array` 将来加了再说，
 * 现在一条都没有，写进来只会是没被测过的分支。
 */
/**
 * 同一个 values 通配目录里的资源键不得重复定义。
 *
 * Android 的资源键在**一个目录内**必须唯一：同名键出现两次时，aapt 的行为取决于工具链版本
 * （报错或后者静默覆盖前者），而「中英成对」那条判据只核两个目录的键集合是否一致——
 * 两边都写两遍时它照样通过。重复键的典型来源是复制粘贴一个 `<string>` 忘了改名，
 * 后果是**用户看到哪一句取决于构建顺序**。
 *
 * 只核 values 通配目录（同语言内必须唯一）；跨语言同名是**要求**，不是重复。
 */
export function findAndroidDuplicateResourceKeys(root = ROOT, readFile = (file) => fs.readFileSync(file, 'utf8')) {
  const resRoot = path.join(root, 'apps', 'android', 'app', 'src', 'main', 'res');
  let folders = [];
  try {
    folders = fs.readdirSync(resRoot, { withFileTypes: true })
      .filter((entry) => entry.isDirectory() && entry.name.startsWith('values'))
      .map((entry) => entry.name);
  } catch {
    return [];
  }
  const drift = [];
  for (const folder of folders) {
    const seen = new Map();
    let files = [];
    try {
      files = fs.readdirSync(path.join(resRoot, folder)).filter((name) => name.endsWith('.xml'));
    } catch {
      continue;
    }
    for (const file of files) {
      let content;
      try {
        content = readFile(path.join(resRoot, folder, file));
      } catch {
        continue;
      }
      for (const match of content.matchAll(/<(?:string|plurals|string-array) name="([\w.]+)"/gu)) {
        const key = match[1];
        const first = seen.get(key);
        if (first === undefined) {
          seen.set(key, file);
          continue;
        }
        drift.push({
          kind: 'android-duplicate-resource-key',
          signature: `android-resource:${folder}/${key}`,
          detail: `res/${folder} 里资源键 ${key} 定义了两次（${first} 与 ${file}）；同名键在同语言内必须唯一，否则显示哪一句取决于构建顺序`,
        });
      }
    }
  }
  return drift;
}

export function findAndroidStringLocaleDrift(root = ROOT, readFile = (file) => fs.readFileSync(file, 'utf8')) {
  const resRoot = path.join(root, 'apps', 'android', 'app', 'src', 'main', 'res');
  const readKeys = (folder) => {
    const keys = new Set();
    let files = [];
    try {
      files = fs.readdirSync(path.join(resRoot, folder)).filter((name) => name.endsWith('.xml'));
    } catch {
      return keys;
    }
    for (const file of files) {
      let content;
      try {
        content = readFile(path.join(resRoot, folder, file));
      } catch {
        continue;
      }
      for (const match of content.matchAll(/<string name="([\w.]+)"/gu)) keys.add(match[1]);
    }
    return keys;
  };

  let folders = [];
  try {
    // 只比**语言限定符**目录。`values-night` 这类是「夜间模式覆盖，只写差异」，天然是子集，
    // 拿它做「必须成对」的对象会立刻满屏误报——这是这条判据最容易写错的地方。
    folders = fs.readdirSync(resRoot).filter((name) => /^values-[a-z]{2}(-r[A-Z]{2})?$/u.test(name));
  } catch {
    return [];
  }
  const base = readKeys('values');
  if (base.size === 0 && folders.length === 0) return [];

  const drift = [];
  for (const folder of folders) {
    const locale = readKeys(folder);
    for (const key of base) {
      if (locale.has(key)) continue;
      drift.push({
        kind: 'android-string-locale',
        signature: `${folder}:${key}`,
        detail: `安卓字符串缺 ${folder} 译文：${key}（英文界面下会掉回默认语言）`,
      });
    }
    for (const key of locale) {
      if (base.has(key)) continue;
      drift.push({
        kind: 'android-string-locale',
        signature: `${folder}:${key}`,
        detail: `安卓字符串 ${folder} 有、values 没有：${key}（源文案已删，译文成了死条目）`,
      });
    }
  }
  return drift;
}

/**
 * 安卓字符串资源的**占位符**必须跨语言一致，而且不能是 Kotlin 插值。
 *
 * 起因是一处已经上线的文案缺陷：`values/strings.xml` 的 `me_ambient_epaper_meta` 与
 * `me_ambient_charging_meta` 写成了 `${ambientMode.label} · 墨水屏低频刷新`。Android 资源里的 `$`
 * **没有插值语义**，它就是一个字符，于是中文界面上直接显示「`${ambientMode.label} · 墨水屏低频刷新`」；
 * 调用点其实早就老老实实传了 `stringResource(R.string.me_ambient_epaper_meta, ambientMode.label)`，
 * 英文版也一直写着正确的 `%1$s`——两边不一致，却没有任何东西拦。
 *
 * 为什么不能只靠 `lintDebug`：它确实会报
 * 「Inconsistent number of arguments in formatting string」，但 lint 只在装了 Android SDK 的机器上跑，
 * 「编译通过」也从来不等于「资源对」；这条判据是纯 Node、跟着 `check:architecture` 每次都跑。
 *
 * 两类问题都核：
 * - **插值混进资源**：值里出现 `${` 或 `$name`，在任何语言目录都是错的；
 * - **占位符不一致**：同一个键在 `values/` 与语言目录里的 `%1$s` 序号集合必须完全相同。
 *   少一个会让 `getString(id, arg)` 抛 `IllegalFormatException`，多一个则静默丢掉实参。
 */
export function findAndroidStringPlaceholderDrift(root = ROOT, readFile = (file) => fs.readFileSync(file, 'utf8')) {
  const resRoot = path.join(root, 'apps', 'android', 'app', 'src', 'main', 'res');
  let folders = [];
  try {
    folders = ['values', ...fs.readdirSync(resRoot).filter((name) => /^values-[a-z]{2}(-r[A-Z]{2})?$/u.test(name))];
  } catch {
    return [];
  }

  // 只收 `<string>`：`plurals` 的 `quantity` 各写一份，口径不同（与「成对」判据同一条边界）。
  const readStrings = (folder) => {
    const entries = new Map();
    let files = [];
    try {
      files = fs.readdirSync(path.join(resRoot, folder)).filter((name) => name.endsWith('.xml'));
    } catch {
      return entries;
    }
    for (const file of files) {
      let content;
      try {
        content = readFile(path.join(resRoot, folder, file));
      } catch {
        continue;
      }
      for (const match of content.matchAll(/<string name="([\w.]+)"[^>]*>([\s\S]*?)<\/string>/gu)) {
        entries.set(match[1], match[2]);
      }
    }
    return entries;
  };

  // 占位符形状：`%%` 是字面百分号（不消耗参数）、`%1$s`/`%2$d` 是显式带序号的、
  // `%s`/`%d` 是隐式按出现顺序取参的。**三种都要区分**：只比序号会漏掉
  // 「`%1$s` 与 `%1$d`」「`%s` 与 `%s %s`」这两类——它们编译期看不出来，运行时才抛
  // `IllegalFormatException` 或少传参数（每晚评审 §P1-3 就是这么找到漏报的）。
  const formatSignature = (value) => {
    const explicit = [];
    const implicit = [];
    let sawLiteralPercent = false;
    for (const match of value.matchAll(/%(%)|%(?:([1-9]\d*)\$)?([sd])/gu)) {
      if (match[1] === '%') {
        sawLiteralPercent = true;
        continue;
      }
      if (match[2]) explicit.push(`${Number(match[2])}:${match[3]}`);
      else implicit.push(match[3]);
    }
    if (explicit.length && implicit.length) {
      // 显式与隐式混用本身就是错的：运行时无法判断第一个隐式参数该取哪一位。
      return { text: 'mixed', explicit: [], implicit: [], literalPercent: sawLiteralPercent };
    }
    if (explicit.length) {
      return { text: explicit.slice().sort().join(','), explicit, implicit, literalPercent: sawLiteralPercent };
    }
    return { text: implicit.length ? `implicit:${implicit.join(',')}` : '', explicit, implicit, literalPercent: sawLiteralPercent };
  };
  // `%1$s` 里的 `$` 是格式说明符的一部分，不是插值：先剔掉占位符再找 `$`。
  const interpolation = /\$(?:\{|[A-Za-z_])/u;
  const withoutPlaceholders = (value) => value.replaceAll(/%(?:[1-9]\d*\$)?[sd]/gu, '');

  const drift = [];
  const base = readStrings('values');
  for (const folder of folders) {
    const strings = folder === 'values' ? base : readStrings(folder);
    for (const [key, value] of strings) {
      if (interpolation.test(withoutPlaceholders(value))) {
        drift.push({
          kind: 'android-string-interpolation',
          signature: `${folder}:${key}`,
          detail: `安卓字符串 ${folder}/${key} 里有 Kotlin 式插值，资源里的 \`$\` 不会求值（应改成 %1$s 并在调用点传参）`,
        });
        continue;
      }
      if (folder === 'values') continue;
      // `values` 自己那条已经报过插值了，再拿它当基准只会多出一条噪音。
      const source = base.get(key) ?? '';
      if (interpolation.test(withoutPlaceholders(source))) continue;
      const expected = formatSignature(source);
      const actual = formatSignature(value);
      if (expected.text === actual.text && expected.literalPercent === actual.literalPercent) continue;
      drift.push({
        kind: 'android-string-placeholder',
        signature: `${folder}:${key}`,
        detail: `安卓字符串 ${folder}/${key} 的占位符与 values 不一致（values: [${expected.text}]，此处: [${actual.text}]；序号与转换类型都要一致，%% 不计参数）`,
      });
    }
  }
  return drift;
}

/**
 * 设计令牌定义了就必须有人读：`:root` 里一条没人 `var()` 的令牌不是「备用」，是**误导**。
 *
 * 实测（2026-12-01）清掉了 17 个：六档行高、两档字距、`--weight-heavy`、五个动效曲线、
 * 两个玻璃效果参数，以及 `--heatmap-height`——最后这个最典型：它在四个断点各写了一遍
 * （100/120/162/230px），看起来像「响应式驱动的看板高度」，实际高度早就由 JS 算了，
 * 四行声明只剩「读代码的人以为这里有用」这一个作用。
 *
 * 排除 `@theme` 块：那是 Tailwind 的主题表，变量名本身就是给工具类用的，
 * 以 `text-*` / `bg-*` 的形式被消费，不能用 `var()` 计数（ADR-ARCH-198 的同一课：判据的边界）。
 *
 * 「被引用」认两种：CSS/JS 里的 `var(--x)`，以及 JS 直接拿名字用
 * （`setProperty('--x', …)`、内联 `style={{ '--x': … }}`）。两种都算，因为都真的会读它。
 */
export function findDeadDesignTokenDrift(root = ROOT, readFile = (file) => fs.readFileSync(file, 'utf8')) {
  const files = [];
  const walk = (dir) => {
    let entries = [];
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) { walk(full); continue; }
      if (!/\.(css|ts|tsx)$/u.test(entry.name)) continue;
      files.push(full);
    }
  };
  walk(path.join(root, 'src'));
  if (files.length === 0) return [];

  let corpus = '';
  const cssTexts = [];
  for (const full of files) {
    let text;
    try {
      text = readFile(full);
    } catch {
      continue;
    }
    corpus += `${text}${String.fromCharCode(10)}`;
    if (full.endsWith('.css')) cssTexts.push(text);
  }
  const css = cssTexts.join(String.fromCharCode(10));
  if (css.length === 0) return [];

  const blockEnd = (from) => {
    let depth = 0;
    for (let i = from; i < css.length; i += 1) {
      if (css[i] === '{') depth += 1;
      else if (css[i] === '}') {
        depth -= 1;
        if (depth === 0) return i;
      }
    }
    return css.length;
  };

  const themeSpans = [];
  for (const match of css.matchAll(/@theme\s*\{/gu)) {
    themeSpans.push([match.index, blockEnd(match.index + match[0].length - 1)]);
  }
  const insideTheme = (index) => themeSpans.some(([start, end]) => index >= start && index <= end);

  const declarations = new Map();
  for (const match of css.matchAll(/:root\s*\{/gu)) {
    if (insideTheme(match.index)) continue;
    const start = match.index + match[0].length - 1;
    const body = css.slice(start, blockEnd(start));
    for (const declared of body.matchAll(/(--[\w-]+)\s*:/gu)) {
      declarations.set(declared[1], (declarations.get(declared[1]) ?? 0) + 1);
    }
  }

  const drift = [];
  for (const [name, declared] of declarations) {
    const occurrences = corpus.split(name).length - 1;
    if (occurrences > declared) continue;
    drift.push({
      kind: 'dead-design-token',
      signature: name,
      detail: `设计令牌没人读：${name}（声明 ${declared} 次、引用 0 次）`,
    });
  }
  return drift;
}

export function findToolchainDrift(root = ROOT, readFile = (file) => fs.readFileSync(file, 'utf8')) {
  const drift = [];
  let pkg;
  let readme;
  let toolchain;
  try {
    pkg = JSON.parse(readFile(path.join(root, 'package.json')));
    readme = readFile(path.join(root, 'README.md'));
  } catch {
    return [];
  }
  try {
    toolchain = readFile(path.join(root, 'rust-toolchain.toml'));
  } catch {
    toolchain = '';
  }
  const workflows = workflowsText(root, readFile);

  // Node：README 的「Node.js N+」与 engines 的下限。
  const declaredNode = pkg.engines?.node;
  const readmeNode = /Node\.js\s*([0-9]+)\+/u.exec(readme);
  const engineNode = typeof declaredNode === 'string' ? /([0-9]+)/u.exec(declaredNode) : null;
  if (readmeNode && engineNode && readmeNode[1] !== engineNode[1]) {
    drift.push({
      kind: 'node-engine-drift',
      signature: 'engines:node',
      detail: `README 写「Node.js ${readmeNode[1]}+」，而 package.json 的 engines.node 是 ${declaredNode}`,
    });
  }
  // Node：CI 的 `node-version: N` 也必须是同一个主版本。
  const ciNode = [...workflows.matchAll(/node-version:\s*'?([0-9]+)'?/gu)].map((match) => match[1]);
  if (readmeNode) {
    const mismatched = [...new Set(ciNode)].filter((major) => major !== readmeNode[1]);
    if (mismatched.length > 0) {
      drift.push({
        kind: 'node-engine-drift-ci',
        signature: 'engines:node-ci',
        detail: `CI 用的 Node 主版本 ${mismatched.join('\u3001')} 与 README 的「Node.js ${readmeNode[1]}+」不一致`,
      });
    }
  }

  // Rust：toolchain.toml 的 channel 与 CI 的 `rust-toolchain@X`。
  const channel = /channel\s*=\s*"([0-9.]+)"/u.exec(toolchain);
  const ciRust = [...new Set([...workflows.matchAll(/rust-toolchain@([0-9.]+)/gu)].map((match) => match[1]))];
  const mismatchedRust = channel ? ciRust.filter((version) => version !== channel[1]) : [];
  if (mismatchedRust.length > 0) {
    drift.push({
      kind: 'rust-toolchain-drift',
      signature: 'engines:rust',
      detail: `rust-toolchain.toml 是 ${channel[1]}，而 CI 用 ${mismatchedRust.join('\u3001')}`,
    });
  }
  return drift;
}

export function findCargoTestInvocationDrift(root = ROOT, readFile = (file) => fs.readFileSync(file, 'utf8')) {
  const sources = [];
  try {
    const pkg = JSON.parse(readFile(path.join(root, 'package.json')));
    for (const [name, command] of Object.entries(pkg.scripts ?? {})) {
      if (command.includes('cargo test')) sources.push([`package.json#${name}`, command]);
    }
  } catch {
    return [];
  }
  let workflows = [];
  try {
    workflows = fs.readdirSync(path.join(root, '.github', 'workflows'));
  } catch {
    workflows = [];
  }
  for (const name of workflows) {
    if (!name.endsWith('.yml') && !name.endsWith('.yaml')) continue;
    try {
      sources.push([`.github/workflows/${name}`, readFile(path.join(root, '.github', 'workflows', name))]);
    } catch {
      continue;
    }
  }
  for (const doc of ['AGENTS.md', 'CONTRIBUTING.md', 'CLAUDE.md']) {
    try {
      sources.push([doc, readFile(path.join(root, doc))]);
    } catch {
      continue;
    }
  }

  const offenders = [];
  for (const [label, text] of sources) {
    for (const match of text.matchAll(CARGO_TEST_CALL)) {
      const call = match[0].trim();
      // 允许「必须先 mkdir dist」这类说明文字里提到的裸 `cargo test`，只核真正带参数的行。
      if (!call.includes('--manifest-path') && !call.includes('-- --test-threads')) continue;
      if (call.includes('--test-threads=1')) continue;
      offenders.push(`${label}: ${call.slice(0, 80)}`);
    }
  }
  if (offenders.length === 0) return [];
  return [{
    kind: 'cargo-test-not-serial',
    signature: 'gates:cargo-test-threads',
    detail: `cargo test 必须带 -- --test-threads=1（两条用例并行会互相干扰）：${offenders.join('\u3001')}`,
  }];
}

export function findDocScriptDrift(root = ROOT, readFile = (file) => fs.readFileSync(file, 'utf8')) {
  let pkg;
  try {
    pkg = JSON.parse(readFile(path.join(root, 'package.json')));
  } catch {
    return [];
  }
  const scripts = new Set(Object.keys(pkg.scripts ?? {}));
  // `docs/architecture/scripts.md` 由已有的 `findDocScriptRefs` 管，不在这里重复报。
  const files = [...NPM_RUN_DOCS];
  const skip = new Set(['docs/architecture/scripts.md']);
  const walk = (relative) => {
    let entries;
    try {
      entries = fs.readdirSync(path.join(root, relative), { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      const next = `${relative}/${entry.name}`;
      if (entry.isDirectory()) walk(next);
      else if (entry.name.endsWith('.md') && !NPM_RUN_EXEMPT_DOCS.has(next) && !skip.has(next)) files.push(next);
    }
  };
  walk('docs');

  const missing = new Map();
  for (const file of files) {
    let text;
    try {
      text = readFile(path.join(root, file));
    } catch {
      continue;
    }
    for (const match of text.matchAll(/npm run ([A-Za-z0-9:_.-]+)/gu)) {
      const name = match[1].replace(/\.+$/u, '');
      if (scripts.has(name)) continue;
      // 占位写法：单字母、或结尾是冒号（`npm run check:` 是在说「check: 这一族」）。
      if (name.length < 2 || name.endsWith(':')) continue;
      if (!missing.has(name)) missing.set(name, new Set());
      missing.get(name).add(file);
    }
  }
  if (missing.size === 0) return [];
  return [...missing].map(([name, where]) => ({
    kind: 'doc-script-missing',
    signature: `npm run ${name}`,
    detail: `文档里写了 \`npm run ${name}\`，但 package.json 没有这个脚本（${[...where].slice(0, 3).join('\u3001')}）`,
  }));
}

export function findRequiredGateDrift(root = ROOT, readFile = (file) => fs.readFileSync(file, 'utf8')) {
  let required;
  let pkg;
  try {
    required = readFile(path.join(root, 'scripts', 'check-required-gates.mjs'));
    pkg = JSON.parse(readFile(path.join(root, 'package.json')));
  } catch {
    return [];
  }
  const scripts = new Set(Object.keys(pkg.scripts ?? {}));
  const named = new Set();
  for (const match of required.matchAll(/gates: \[([^\]]+)\]/gu)) {
    for (const raw of match[1].split(',')) {
      const name = raw.trim().replaceAll("'", '').replaceAll('"', '');
      if (name) named.add(name);
    }
  }
  const missing = [...named]
    .filter((name) => !scripts.has(name) && !PSEUDO_GATES.has(name))
    .sort();
  if (missing.length === 0) return [];
  return [{
    kind: 'required-gate-missing',
    signature: 'gates:required',
    detail: `check-required-gates 点名了不存在的门禁：${missing.join('\u3001')}（改名后引用会静默失效）`,
  }];
}

export function findGateParityDrift(root = ROOT, readFile = (file) => fs.readFileSync(file, 'utf8')) {
  let ci;
  let local;
  try {
    ci = readFile(path.join(root, '.github', 'workflows', 'ci.yml'));
    local = readFile(path.join(root, 'scripts', 'run-checks.mjs'));
  } catch {
    return [];
  }
  // 先剥掉 YAML 注释：注释里写「本地 `npm run check` 里跑」不是一步，而它会把 `check` 变成假阳性
  // （ADR-ARCH-144 的老教训：判据的输入必须是会被执行的东西）。
  const executable = ci
    .split(String.fromCharCode(10))
    .map((line) => line.replace(/(^|\s)#.*$/u, ''))
    .join(String.fromCharCode(10));
  const ciSteps = new Set();
  for (const match of executable.matchAll(/npm run ([\w:.-]+)/gu)) ciSteps.add(match[1]);
  const localSteps = new Set(
    [...local.matchAll(/\['[^']*',\s*npm,\s*\['run',\s*'([^']+)'/gu)].map((match) => match[1]),
  );
  const missing = [...ciSteps]
    .filter((step) => !localSteps.has(step) && !CI_ONLY_STEPS.has(step))
    .sort();
  if (missing.length === 0) return [];
  return [{
    kind: 'gate-parity-missing',
    signature: 'gate:ci-vs-local',
    detail: `CI 跑、本地 npm run check 不跑的步骤：${missing.join('\u3001')}（要么加进 run-checks，要么写进 CI_ONLY_STEPS 并说明原因）`,
  }];
}

export function findAndroidStateDrift(root = ROOT, readFile = (file) => fs.readFileSync(file, 'utf8')) {
  let doc;
  try {
    doc = readFile(path.join(root, 'docs', 'architecture', 'state-files.md'));
  } catch {
    return [];
  }
  const names = new Set();
  const walk = (relative) => {
    let entries;
    try {
      entries = fs.readdirSync(path.join(root, relative), { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      const next = `${relative}/${entry.name}`;
      if (entry.isDirectory()) {
        walk(next);
        continue;
      }
      if (!entry.name.endsWith('.kt')) continue;
      let text;
      try {
        text = readFile(path.join(root, next));
      } catch {
        continue;
      }
      for (const pattern of ANDROID_PREFS_PATTERNS) {
        for (const match of text.matchAll(pattern)) names.add(match[1]);
      }
    }
  };
  walk(ANDROID_MAIN);
  const missing = [...names].filter((name) => !doc.includes(name)).sort();
  if (missing.length === 0) return [];
  return [{
    kind: 'android-state-undocumented',
    signature: 'android:state-files',
    detail: `这些安卓偏好文件没登记进 state-files.md：${missing.join('\u3001')}`,
  }];
}

/**
 * 后端线协议类型只能有一份 struct 定义。
 *
 * 网关接管 Agent 配置时对外返回三组线协议类型：备份清单、接入结果、恢复结果。
 * 它们曾经在后端各被定义两到三份，而前端一直只认一份
 * （`gateway_codex_apply` 返回的就是 `AgentApplyResult`）。ADR-ARCH-496/497 收拢后各只剩一份。
 *
 * 为什么需要机器守：这类重复的后果是「静默的」——后端加一个字段只改了其中一份，
 * 漏改的那个面板就少一个字段；而字段全是可选语义（缺了只是不展示），
 * 编译不红、测试不红、只有人看面板时才发现。人工复审抓不住。
 *
 * 判定：任何 Rust 文件里出现「这三个字段同时在一个 struct 体里」就报违规。
 * 三个字段同时出现的概率极低，而且它们本身就是这个线协议的识别指纹，所以不需要维护名字白名单。
 */
// 三组线协议字段指纹：备份清单（ADR-ARCH-496）、接入结果与恢复结果（ADR-ARCH-497）。
// 它们都是后端曾经定义过两到三份、而前端只认一份的类型。
export const WIRE_PROTOCOL_FIELDS = [
  ['created_at', 'original_existed', 'restorable_without_force'],
  ['backup_created', 'changed', 'config_path', 'version'],
  ['config_path', 'removed', 'version'],
];
export const WIRE_PROTOCOL_AUTHORITY = 'src-tauri/src/gateway/agent_config.rs';

export function findDuplicateWireProtocolStructs(root = ROOT, files = collectRustFiles(root), readFile = (file) => fs.readFileSync(file, 'utf8')) {
  if (files.length === 0 && !fs.existsSync(path.join(root, 'src-tauri'))) return [];
  const drift = [];
  for (const file of files) {
    const source = readFile(file);
    // 只看 struct 体：从 `struct X {` 到第一个配平的 `}` 为止。
    for (const match of source.matchAll(/(?:pub(?:\(crate\))?\s+)?struct\s+(\w+)\s*\{([^}]*)\}/gu)) {
      const [, name, body] = match;
      const relative = path.relative(root, file).split(path.sep).join('/');
      // 权威定义本身不是违规；要拦的是第二份。
      if (relative === WIRE_PROTOCOL_AUTHORITY) continue;
      const matched = WIRE_PROTOCOL_FIELDS.find((group) => group.every((field) => new RegExp(`\\b${field}\\s*:`, 'u').test(body)));
      if (!matched) continue;
      drift.push({
        kind: 'duplicate-wire-protocol-struct',
        signature: `rust-wire-protocol:${relative}#${name}`,
        detail: `${name} 重新定义了线协议类型（${matched.join(' / ')}）；权威定义在 gateway/agent_config.rs（ADR-ARCH-496/497），前端也只认这一份。字段全是可选语义，漏改一处不会让编译或测试变红。`,
      });
    }
  }
  return drift;
}

/**
 * 安卓可能收到的 quota 原因码，必须在 Kotlin 映射表里有对应分支。
 *
 * 三方清单：契约注册表（第 4 节）、云端 wire 枚举 quota_snapshot_reason_valid_v1（服务端白名单）、
 * Kotlin 的两处 when 映射（V2Formatters.quotaReasonText 与
 * LedgerQuotaCardLogic.quotaRecoveryGuide）。安卓读**云端**快照，所以
 * 「安卓可能收到的集合」= 云端白名单 ∩ 契约注册表。
 *
 * 为什么需要机器守（ADR-ARCH-503）：两处 when 都有 else 兜底
 * （QuotaReasonText.Unknown / QuotaRecoveryGuide.Default），未覆盖的码**不会崩、
 * 不会报错**，只会显示 quota_reason_unknown（「未知」）。契约文档写着「新增 code
 * 必须先在此登记、补 UI 本地化和跨端 fixture」，但这条约定此前没有任何判据守——
 * 新增一个云端原因码而 Kotlin 没跟，用户看到的是「未知」，而所有测试都绿。
 *
 * 12 个桌面本机来源失败码已按任务池 (V) 统一映射到 `QuotaReasonText.UpstreamUnavailable`
 * （`quota_reason_upstream_unavailable`），基线已收紧至 0——任何未映射的云端原因码都会报错。
 */
export const QUOTA_REASON_CONTRACT = 'docs/contracts/quota-provider-v1.md';
export const QUOTA_REASON_KOTLIN_FILES = [
  'apps/android/app/src/main/java/com/jeidorf/tokenledger/mobile/ui/foundation/V2Formatters.kt',
  'apps/android/app/src/main/java/com/jeidorf/tokenledger/mobile/LedgerQuotaCardLogic.kt',
  'apps/android/app/src/main/java/com/jeidorf/tokenledger/mobile/QuotaLabels.kt',
];
export const QUOTA_REASON_MIGRATIONS = 'supabase/migrations';
/** 前端把 reasonCode 映射成 i18n 键的表（桌面端覆盖全部 43 个契约码）。 */
export const QUOTA_REASON_FRONTEND_FILE = 'src/utils/quotaDisplay.ts';
/** 状态 / 窗口类取值不是 reason code（ok / stale / error 等）。 */
const QUOTA_REASON_NOISE = new Set([
  'automatic', 'manual', 'ok', 'error', 'stale', 'stable', 'experimental', 'unsupported',
  'limit', 'remaining', 'credits', 'invalid_payload', 'rate_limits',
]);
/**
 * 已知缺口的基线条数：已从 12 收紧至 0（任务池 (V) 已闭环）。
 * 任何云端白名单 ∩ 契约注册表里的原因码都必须在 Kotlin 映射表中有明确落点。
 */
export const KNOWN_UNMAPPED_QUOTA_REASON_COUNT = 0;

/** 契约注册表里登记的 code（表格第一列）。 */
export function contractReasonCodes(text) {
  const start = text.indexOf('## 4. Reason code');
  if (start < 0) return new Set();
  const end = text.indexOf('## 5.', start);
  const block = text.slice(start, end < 0 ? undefined : end);
  const codes = new Set();
  // 契约表格第一列可能是「`a` / `b` / `c`」这种一格多码（5 行如此），
  // 所以取第一列整段再逐个抓码，而不是只抓第一个。
  for (const match of block.matchAll(/^\|([^|]+)\|/gmu)) {
    for (const code of match[1].matchAll(/`([a-z][a-z0-9_]+)`/gu)) codes.add(code[1]);
  }
  return codes;
}

/** 云端 wire 枚举：quota_snapshot_reason_valid_v1 的函数体里出现的字面量。 */
export function cloudReasonCodes(texts) {
  const codes = new Set();
  for (const text of texts) {
    const start = text.indexOf('quota_snapshot_reason_valid_v1');
    if (start < 0) continue;
    const block = text.slice(start, start + 4000);
    for (const match of block.matchAll(/'([a-z][a-z0-9_]+)'/gu)) codes.add(match[1]);
  }
  return codes;
}

/** Kotlin 映射表里的原因码字面量（含同文件 `const val` 字符串模板展开）。 */
export function kotlinMappedReasons(texts) {
  const codes = new Set();
  for (const text of texts) {
    const consts = new Map();
    for (const match of text.matchAll(/\bconst\s+val\s+([A-Z0-9_]+)\s*=\s*"([a-z0-9_]+)"/gu)) {
      consts.set(match[1], match[2]);
    }
    const expanded = consts.size === 0
      ? text
      : text.replace(/\$\{([A-Z0-9_]+)\}/gu, (full, name) => consts.get(name) ?? full);
    for (const match of expanded.matchAll(/^\s*"?([a-z][a-z0-9_]+)"?(?:\s*,\s*"?[a-z][a-z0-9_]+"?)*\s*->/gmu)) {
      for (const part of match[0].split(/[,\s]+/u)) {
        const code = part.replaceAll('"', '').trim();
        if (/^[a-z][a-z0-9_]+$/u.test(code)) codes.add(code);
      }
    }
    for (const match of expanded.matchAll(/==\s*"([a-z][a-z0-9_]+)"/gu)) {
      codes.add(match[1]);
    }
  }
  return codes;
}

/** 前端映射表里的 reasonCode 键。 */
export function frontendMappedReasons(text) {
  const codes = new Set();
  for (const match of text.matchAll(/^\s+([a-z][a-z0-9_]+):\s*['"]quota\.reason\./gmu)) codes.add(match[1]);
  return codes;
}

/**
 * 前端映射表必须覆盖契约注册表的每一个码（零缺口，不留基线）。
 *
 * 桌面端现在全覆盖（ADR-ARCH-504 实测 43 个码差集为 0），但没有任何判据守它：
 * 新增一个契约码而前端没加映射时，用户会看到**原始 wire 键**（比安卓显示「未知」更糟）。
 * 这里不留基线——差集必须恒为 0。
 */
export function findUnmappedFrontendQuotaReasons(
  root = ROOT,
  readFile = (file) => fs.readFileSync(file, 'utf8'),
) {
  if (!fs.existsSync(path.join(root, QUOTA_REASON_CONTRACT))) return [];
  let contractText;
  let frontendText;
  try {
    contractText = readFile(path.join(root, QUOTA_REASON_CONTRACT));
    frontendText = readFile(path.join(root, QUOTA_REASON_FRONTEND_FILE));
  } catch {
    return [];
  }
  const contract = [...contractReasonCodes(contractText)]
    .filter((code) => !QUOTA_REASON_NOISE.has(code))
    .sort();
  const mapped = frontendMappedReasons(frontendText);
  return contract
    .filter((code) => !mapped.has(code))
    .map((code) => ({
      kind: 'unmapped-frontend-quota-reason',
      signature: 'frontend-quota-reason:' + code,
      detail: '原因码 ' + code + ' 在契约注册表登记，但 src/utils/quotaDisplay.ts 的映射表没有它——桌面端会显示原始 wire 键。新增 code 必须同时补前端映射与中英 i18n 键。',
    }));
}

export function findUnmappedQuotaReasons(
  root = ROOT,
  readFile = (file) => fs.readFileSync(file, 'utf8'),
  readdir = fs.readdirSync,
) {
  if (!fs.existsSync(path.join(root, QUOTA_REASON_CONTRACT))) return [];
  let contractText;
  try {
    contractText = readFile(path.join(root, QUOTA_REASON_CONTRACT));
  } catch {
    return [];
  }
  const migrationNames = (() => {
    try {
      return [...readdir(path.join(root, QUOTA_REASON_MIGRATIONS))]
        .filter((name) => name.endsWith('.sql'))
        .sort();
    } catch {
      return null;
    }
  })();
  if (migrationNames === null) return [];
  let latestDefinitionText = null;
  let latestFallbackText = null;
  let latestExplicitCodes = null;
  let latestBaseCodes = null;
  for (const name of migrationNames) {
    let text;
    try {
      text = readFile(path.join(root, QUOTA_REASON_MIGRATIONS, name));
    } catch {
      return [];
    }
    if (/create\s+or\s+replace\s+function\s+private\.quota_snapshot_reason_valid_v1\b/iu.test(text)) {
      latestDefinitionText = text;
      const isFallback = /quota_snapshot_reason_base_v1/iu.test(text);
      latestFallbackText = isFallback ? text : null;
      // 只有完整列出白名单的入口迁移才算历史码基线；回落型入口只列新增码，不能顶替它。
      if (!isFallback) {
        const codes = cloudReasonCodes([text]);
        if (codes.size > 0) latestExplicitCodes = codes;
      }
    }
    if (/create\s+or\s+replace\s+function\s+private\.quota_snapshot_reason_base_v1\b/iu.test(text)) {
      const start = text.indexOf('quota_snapshot_reason_base_v1');
      const block = start >= 0 ? text.slice(start, start + 4000) : text;
      const codes = new Set([...block.matchAll(/'([a-z][a-z0-9_]+)'/gu)].map((match) => match[1]));
      if (codes.size > 0) latestBaseCodes = codes;
    }
  }
  const kotlinTexts = [];
  for (const relative of QUOTA_REASON_KOTLIN_FILES) {
    try {
      kotlinTexts.push(readFile(path.join(root, relative)));
    } catch {
      // 映射表文件缺失本身由安卓编译暴露，这里不重复报。
    }
  }

  const cloud = new Set();
  if (latestDefinitionText !== null) {
    for (const code of cloudReasonCodes([latestDefinitionText])) cloud.add(code);
  }
  // 回落型入口（引用了 base）的历史码不在迁移文本里，而是首次复制时从旧入口取得：
  // 用最近一份显式重建的 base，否则回退到最近一份完整列出历史码的入口迁移。
  if (latestFallbackText !== null) {
    const historical = latestBaseCodes ?? latestExplicitCodes;
    if (historical !== null) for (const code of historical) cloud.add(code);
  }
  const reachable = [...contractReasonCodes(contractText)]
    .filter((code) => cloud.has(code))
    .filter((code) => !QUOTA_REASON_NOISE.has(code));
  const mapped = kotlinMappedReasons(kotlinTexts);
  const unmapped = reachable.filter((code) => !mapped.has(code)).sort();
  // 缺口比基线多 = 有新增的码没补 Kotlin 映射；少 = 有人修掉了，不报。
  if (unmapped.length <= KNOWN_UNMAPPED_QUOTA_REASON_COUNT) return [];
  const drift = [];
  for (const code of unmapped.slice(KNOWN_UNMAPPED_QUOTA_REASON_COUNT)) {
    drift.push({
      kind: 'unmapped-quota-reason',
      signature: 'quota-reason:' + code,
      detail: '原因码 ' + code + ' 在契约注册表登记、且在云端 wire 枚举里（安卓会收到），但 Kotlin 的 quotaReasonText / quotaRecoveryGuide 都不认它——安卓会显示「未知」。新增 code 必须同时补 Kotlin 映射与中英文案。',
    });
  }
  return drift;
}
/**
 * 每个注册的命令都必须有 devMock case。
 *
 * **与 `tests/tauri-command-acl.test.mjs` 的分工**：那份测试已经核 `generate_handler!` 与
 * `build.rs` 的 `APP_COMMANDS` 逐项相等、逐窗口授权矩阵与权限标识符格式，比这里能做的更强；
 * 但它**不核 devMock**（`rg -c devMockTauri` 在那份文件里是 0）。
 * 所以本判据只守 devMock 这一半，不重复守护 handler↔ACL。
 *
 * 为什么 devMock 缺口要守（ADR-ARCH-508）：漏 mock 时浏览器里（没有 Tauri 的环境）
 * 该功能直接不可用，而所有测试都绿——实测抓到 `peer_sync_import_providers` 与
 * `peer_sync_preview` 两个（`PeerSyncCard.tsx` 在生产代码里调它们）。
 *
 * devMock 可能分散在多个文件（gateway 的在 `features/gateway/devMock.ts`，
 * `devMockTauri.ts` 转发过去），所以扫全仓的 `case '...':`。
 */
export const COMMAND_HANDLER_FILE = 'src-tauri/src/lib.rs';


export function registeredCommands(text) {
  const start = text.indexOf('tauri::generate_handler![');
  if (start < 0) return new Set();
  const end = text.indexOf('])', start);
  const block = text.slice(start, end < 0 ? undefined : end);
  return new Set([...block.matchAll(/([a-z_][a-z0-9_]*)\s*,/gu)].map((match) => match[1]));
}


export function mockedCommands(texts) {
  const codes = new Set();
  for (const text of texts) {
    for (const match of text.matchAll(/case '([a-z_][a-z0-9_]*)':/gu)) codes.add(match[1]);
  }
  return codes;
}

export function findCommandRegistryDrift(
  root = ROOT,
  readFile = (file) => fs.readFileSync(file, 'utf8'),
  readdir = fs.readdirSync,
) {
  // 只在真实应用仓库里生效。
  if (!fs.existsSync(path.join(root, COMMAND_HANDLER_FILE))) return [];
  let handlerText;
  try {
    handlerText = readFile(path.join(root, COMMAND_HANDLER_FILE));
  } catch {
    return [];
  }
  const handler = registeredCommands(handlerText);
  // devMock 可能分散在多个文件（gateway 的在 features/gateway/devMock.ts）。
  const mockTexts = [];
  const walk = (directory) => {
    let entries;
    try {
      entries = readdir(path.join(root, directory), { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      if (entry.name === 'node_modules' || entry.name.startsWith('.')) continue;
      const relative = `${directory}/${entry.name}`;
      if (entry.isDirectory()) {
        walk(relative);
        continue;
      }
      if (!entry.name.endsWith('.ts') && !entry.name.endsWith('.tsx')) continue;
      try {
        mockTexts.push(readFile(path.join(root, relative)));
      } catch {
        // 读不到就跳过：缺文件本身由构建暴露。
      }
    }
  };
  walk('src');
  const mocked = mockedCommands(mockTexts);

  // handler↔ACL 的一致性由 tests/tauri-command-acl.test.mjs 守（那份更强），这里不重复。
  const drift = [];
  for (const command of [...handler].sort()) {
    if (!mocked.has(command)) {
      drift.push({
        kind: 'command-without-dev-mock',
        signature: 'command-mock:' + command,
        detail: '命令 ' + command + ' 没有任何 devMock case——浏览器里（没有 Tauri 时）这个功能不可用，而测试都绿。',
      });
    }
  }

  return drift;
}

/**
 * `PhoneSyncState` 的取值必须在 Rust 与 TS 两端一致。
 *
 * 为什么需要机器守（ADR-ARCH-522）：Rust 侧 `budget/publish.rs` 给
 * `PhoneSyncStatus.state` 赋值，TS 侧 `src/utils/contracts/budget.ts` 声明
 * `PhoneSyncState` 联合类型、`budgetDisplay.phoneSyncHint` 用 `switch` 消费。
 * **新增一个 state 而另一端没跟时**，前端会落到 `default` 分支显示「pending」——
 * 不报错、不崩，只是用户看到的状态说明不对，而所有测试都绿。
 *
 * 与 ADR-ARCH-503 的 quota 原因码判据同型（那条守的是「云端 ∩ 契约 − Kotlin 映射」）。
 * 这条更简单：两侧各读一遍取并集，要求相等。
 */
export const PHONE_SYNC_RUST_FILE = 'src-tauri/src/budget/publish.rs';
export const PHONE_SYNC_TS_FILE = 'src/utils/contracts/budget.ts';

export function rustPhoneSyncStates(text) {
  const states = new Set();
  for (const match of text.matchAll(/state(?::\s*|\s*=\s*)"([a-z][a-z-]*)"/gu)) states.add(match[1]);
  return states;
}

export function tsPhoneSyncStates(text) {
  const union = /export type PhoneSyncState = ([^;]+);/u.exec(text);
  if (!union) return new Set();
  return new Set([...union[1].matchAll(/'([a-z][a-z-]*)'/gu)].map((match) => match[1]));
}

export function findPhoneSyncStateDrift(root = ROOT, readFile = (file) => fs.readFileSync(file, 'utf8')) {
  if (!fs.existsSync(path.join(root, PHONE_SYNC_RUST_FILE))) return [];
  let rustText;
  let tsText;
  try {
    rustText = readFile(path.join(root, PHONE_SYNC_RUST_FILE));
    tsText = readFile(path.join(root, PHONE_SYNC_TS_FILE));
  } catch {
    return [];
  }
  const rust = rustPhoneSyncStates(rustText);
  const ts = tsPhoneSyncStates(tsText);
  if (rust.size === 0 || ts.size === 0) return [];
  const drift = [];
  const onlyRust = [...rust].filter((state) => !ts.has(state)).sort();
  const onlyTs = [...ts].filter((state) => !rust.has(state)).sort();
  if (onlyRust.length > 0) {
    drift.push({
      kind: 'phone-sync-state-rust-only',
      signature: 'phone-sync-state:' + onlyRust.join(','),
      detail: `Rust 侧 budget/publish.rs 产出的 state ${onlyRust.join(' / ')} 在 TS 的 PhoneSyncState 联合类型里没有——phoneSyncHint 会落到 default 分支，用户看到的状态说明不对。`,
    });
  }
  if (onlyTs.length > 0) {
    drift.push({
      kind: 'phone-sync-state-ts-only',
      signature: 'phone-sync-state:' + onlyTs.join(','),
      detail: `TS 的 PhoneSyncState 声明了 ${onlyTs.join(' / ')}，但 Rust 侧 budget/publish.rs 从不产出——phoneSyncHint 里对应的分支是死代码。`,
    });
  }
  return drift;
}

/**
 * 跨端联合类型：Rust enum 的 wire 取值必须等于 TS 的联合类型。
 *
 * 为什么需要机器守（ADR-ARCH-523）：ADR-ARCH-522 给 `PhoneSyncState` 加了守护，
 * 顺着扫发现**同类缺口有 21 个**——这些类型在两端都有定义、当前取值集合完全一致，
 * 但**没有任何判据保证它们继续一致**。任一端加一个值，另一端的 `switch` /
 * 联合类型就会落到 `default` 或编译期不做检查（TS 的 `default` 分支不报错）。
 *
 * **命名不一致的 7 个**（ADR-ARCH-527）：Rust 侧名字与 TS 侧不同（TS 加了业务前缀），
 * 所以不能靠名字匹配，要显式映射：
 * `BalanceVendor`↔`QuotaBalanceVendor`、`CheckState`↔`AnomalyCheckState`、
 * `Granularity`↔`AnomalyGranularity`、`ItemStatus`↔`LocalBackupItemStatus`、
 * `PlanVendor`↔`QuotaExperimentalPlanVendor`、`SamplingMode`↔`ContentSamplingMode`、
 * `Strategy`↔`RoutingStrategy`。
 */
export const CROSS_END_UNION_TYPES = [
  'QuotaScope',
  'QuotaSource',
  'QuotaWindowStatus',
  'QuotaUnit',
  'QuotaMode',
  'QuotaCapability',
  'QuotaActionKind',
  'WireApi',
  'ReportKind',
  'BudgetLevel',
  'EntityKind',
  'AnomalyUnit',
  'CostBillingCycle',
  'CostCurrency',
  'CostProvider',
  // (typeof CONST)[number] 派生：tsUnionValues 会去常量数组里读。
  'AlertKind',
  'AnomalyKind',
  'BudgetMetric',
  'BudgetPeriod',
  'BudgetScopeKind',
  'WebhookPlatform',
];

/** Rust 名 → TS 名（名字不同时的显式映射）。 */
export const CROSS_END_UNION_ALIASES = {
  BalanceVendor: 'QuotaBalanceVendor',
  CheckState: 'AnomalyCheckState',
  Granularity: 'AnomalyGranularity',
  ItemStatus: 'LocalBackupItemStatus',
  PlanVendor: 'QuotaExperimentalPlanVendor',
  SamplingMode: 'ContentSamplingMode',
  Strategy: 'RoutingStrategy',
};

function convertVariant(variant, style) {
  if (style === 'kebab-case') return variant.replace(/([a-z0-9])([A-Z])/gu, '$1-$2').toLowerCase();
  if (style === 'snake_case') return variant.replace(/([a-z0-9])([A-Z])/gu, '$1_$2').toLowerCase();
  if (style === 'camelCase') return variant.charAt(0).toLowerCase() + variant.slice(1);
  if (style === 'lowercase') return variant.toLowerCase();
  return variant;
}

/** 从 Rust 源码里读出某个 enum 的 wire 取值集合；找不到返回 null。 */
export function rustEnumWireValues(sources, name) {
  for (const source of sources) {
    const match = new RegExp('enum\\s+' + name + '\\s*\\{([^}]*)\\}', 'su').exec(source);
    if (!match) continue;
    const body = match[1];
    // enum 上的 rename_all：在 `enum X {` 之前的属性块里（可能隔着 #[derive(...)]），取最近的一个。
    const before = source.slice(0, match.index);
    // 先抓 enum 之前最近的 #[serde(...)] 属性块，再在块内找 rename_all——
    // 比一条大正则可靠（属性里可能有嵌套括号或多个参数）。
    const attributeBlocks = [...before.matchAll(/#\[serde\(([^\]]*)\)\]/gu)];
    const lastBlock = attributeBlocks.length > 0 ? attributeBlocks[attributeBlocks.length - 1][1] : '';
    const styleMatch = /rename_all\s*=\s*"([a-zA-Z_-]+)"/u.exec(lastBlock);
    const style = styleMatch ? styleMatch[1] : null;
    const renames = new Map();
    for (const rename of body.matchAll(/#\[serde\(rename\s*=\s*"([^"]+)"\)\]\s*\n\s*([A-Z][A-Za-z0-9]*)/gu)) {
      renames.set(rename[2], rename[1]);
    }
    const variants = [...body.matchAll(/^\s*([A-Z][A-Za-z0-9]*)\s*,/gmu)].map((entry) => entry[1]);
    return new Set(variants.map((variant) => renames.get(variant) ?? convertVariant(variant, style)));
  }
  return null;
}

/** 从 TS 源码里读出某个 `export type X = 'a' | 'b';` 的取值集合；找不到返回 null。 */
/** TS 侧内联在 interface 字段里的联合（不通过 export type）。 */
export const CROSS_END_UNION_INLINE_FIELDS = {
  // `ProviderDraft.authMode?: 'key' | 'none';`——TS 侧没有 export type，
  // 而是内联在字段上（ADR-ARCH-528 的第四个口径复核找出）。
  AuthMode: 'authMode',
};

/**
 * 从 TS 源码里读出某个类型的取值集合；找不到返回 null。
 *
 * 支持三种写法：
 * 1. `export type X = 'a' | 'b';`（字面量联合）；
 * 2. `export type X = (typeof CONST)[number];`（从 `as const` 常量数组派生）——
 *    `AlertKind` / `AnomalyKind` / `BudgetMetric` / `BudgetPeriod` /
 *    `BudgetScopeKind` / `WebhookPlatform` 都是这种（ADR-ARCH-526）；
 * 3. 内联在 interface 字段上：`field?: 'a' | 'b';`——`AuthMode`↔`authMode`
 *    是这种（ADR-ARCH-528）。
 */
export function tsUnionValues(sources, name) {
  for (const source of sources) {
    const match = new RegExp('export type ' + name + ' = ([^;]+);', 'u').exec(source);
    if (match) {
      const body = match[1];
      const derived = /\(typeof (\w+)\)\[number\]/u.exec(body);
      if (derived) {
        // 派生写法：去常量数组的定义里读取。
        for (const candidate of sources) {
          const array = new RegExp('const ' + derived[1] + ' = \\[([^\\]]*)\\] as const', 'u').exec(candidate);
          if (!array) continue;
          return new Set([...array[1].matchAll(/'([A-Za-z][A-Za-z0-9_-]*)'/gu)].map((entry) => entry[1]));
        }
        // 常量数组找不到定义：结构变了，交给别的判据。
        return null;
      }
      return new Set([...body.matchAll(/'([A-Za-z][A-Za-z0-9_-]*)'/gu)].map((entry) => entry[1]));
    }
    // 内联字段写法。
    const field = CROSS_END_UNION_INLINE_FIELDS[name];
    if (field) {
      const inline = new RegExp('\\b' + field + '\\??\\s*:\\s*([^;\\n]+);', 'u').exec(source);
      if (!inline) continue;
      const values = new Set([...inline[1].matchAll(/'([A-Za-z][A-Za-z0-9_-]*)'/gu)].map((entry) => entry[1]));
      // 单值不是联合类型：别的文件里可能有 `authMode: 'none' }` 这样的窄化，
      // 误当成联合会让判据报假违规（ADR-ARCH-528）。
      if (values.size < 2) continue;
      return values;
    }
  }
  return null;
}

export function findCrossEndUnionDrift(root = ROOT, readFile = (file) => fs.readFileSync(file, 'utf8')) {
  if (!fs.existsSync(path.join(root, 'src-tauri', 'src'))) return [];
  const rustSources = [];
  const walk = (relative) => {
    let entries;
    try {
      entries = fs.readdirSync(path.join(root, relative), { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      const next = relative + '/' + entry.name;
      if (entry.isDirectory()) { walk(next); continue; }
      if (!entry.name.endsWith('.rs')) continue;
      try { rustSources.push(readFile(path.join(root, next))); } catch { /* 读不到就跳过 */ }
    }
  };
  walk('src-tauri/src');
  const tsSources = [];
  const walkTs = (relative) => {
    let entries;
    try {
      entries = fs.readdirSync(path.join(root, relative), { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      const next = relative + '/' + entry.name;
      if (entry.isDirectory()) { walkTs(next); continue; }
      if (!/\.tsx?$/u.test(entry.name)) continue;
      try { tsSources.push(readFile(path.join(root, next))); } catch { /* 读不到就跳过 */ }
    }
  };
  walkTs('src');

  const drift = [];
  const names = [...CROSS_END_UNION_TYPES, ...Object.keys(CROSS_END_UNION_ALIASES), ...Object.keys(CROSS_END_UNION_INLINE_FIELDS)];
  for (const name of names) {
    const rust = rustEnumWireValues(rustSources, name);
    const ts = tsUnionValues(tsSources, CROSS_END_UNION_ALIASES[name] ?? name);
    // 任一侧找不到定义说明结构变了（enum 改成了 struct 等），不该由这条判据报错。
    if (rust === null || ts === null) continue;
    const onlyRust = [...rust].filter((value) => !ts.has(value)).sort();
    const onlyTs = [...ts].filter((value) => !rust.has(value)).sort();
    if (onlyRust.length > 0) {
      drift.push({
        kind: 'cross-end-union-rust-only',
        signature: 'cross-end-union:' + name,
        detail: name + ' 的 Rust enum 产出 ' + onlyRust.join(' / ') + '，但 TS 的联合类型没有——TS 侧会落到 default 分支或类型不匹配。',
      });
    }
    if (onlyTs.length > 0) {
      drift.push({
        kind: 'cross-end-union-ts-only',
        signature: 'cross-end-union:' + name,
        detail: name + ' 的 TS 联合类型声明了 ' + onlyTs.join(' / ') + '，但 Rust enum 从不产出——TS 侧对应的分支是死代码。',
      });
    }
  }
  return drift;
}

/** 测试代码不算依赖：它可以随意引用被测模块。 */
const RUST_TEST_FILE = /(?:^|\/)(?:tests?|\w+_tests?|test_support|\w+_oracle)(?:\/|\.rs$)/u;
const RUST_INLINE_TEST = /^#\[cfg\((?:all\()?test\b[^\]]*\]\s*(?:#\[[^\]]*\]\s*)*(?:pub(?:\([^)]*\))?\s+)?(?:mod \w+;|mod \w+\s*\{[\s\S]*?^\}|use [^;]*;|(?:async )?fn [\s\S]*?^\})/gmu;

/** Rust 顶层模块之间的依赖图：节点是 `src-tauri/src` 下的一级模块，根文件记作 `lib`。 */
export function rustModuleGraph(root = ROOT, readFile = (file) => fs.readFileSync(file, 'utf8')) {
  const source = path.join(root, 'src-tauri', 'src');
  const files = collectRustFiles(root)
    .map((file) => path.relative(source, file).split(path.sep).join('/'))
    .filter((relative) => !relative.startsWith('..'));
  const moduleOf = (relative) => {
    const name = relative.split('/')[0].replace(/\.rs$/u, '');
    return name === 'main' || name === 'bin' ? 'lib' : name;
  };
  const modules = new Set(files.map(moduleOf));
  const graph = new Map([...modules].map((name) => [name, new Set()]));
  for (const relative of files) {
    if (RUST_TEST_FILE.test(relative)) continue;
    const from = moduleOf(relative);
    const text = readFile(path.join(source, relative)).replace(/\/\/.*$/gmu, '').replace(RUST_INLINE_TEST, '');
    const names = [...text.matchAll(/\bcrate::(\w+)/gu)].map((match) => match[1]);
    for (const group of text.matchAll(/\bcrate::\{([\s\S]*?)\};/gu)) {
      // 只取最外层的名字：`{a, b::{c, d}}` 里 c、d 不是顶层模块。
      let depth = 0;
      let outer = '';
      for (const char of group[1]) {
        if (char === '{') depth += 1;
        if (depth === 0) outer += char;
        if (char === '}') depth -= 1;
      }
      names.push(...outer.split(',').map((item) => item.trim().split(/\W/u)[0]));
    }
    for (const name of names) {
      if (name === from) continue;
      // `crate::函数()` 是在反过来依赖根文件：根只负责组装，谁都不该依赖它。
      if (modules.has(name)) graph.get(from).add(name);
      else if (/^[a-z]\w*$/u.test(name) && from !== 'lib' && new RegExp(`\\bfn ${name}\\b`, 'u').test(readRootSource(source, readFile))) graph.get(from).add('lib');
    }
  }
  return graph;
}

function readRootSource(source, readFile) {
  try {
    return readFile(path.join(source, 'lib.rs'));
  } catch {
    return '';
  }
}

/**
 * Rust 顶层模块不得成环，`commands` 与根文件不得被领域模块依赖（ADR-ARCH-563）。
 *
 * 为什么要守：Rust 允许同一个 crate 里的模块随意互相引用，编译器不会提醒。治理前有 15 个模块
 * 连成一个环，起因都是领域模块顺手 `use crate::commands::…`——1 万行的命令文件于是成了公共库。
 * 需要被两处共用的东西，放进真正拥有它的模块，而不是命令层。
 */
export function findRustModuleCycles(root = ROOT, readFile = (file) => fs.readFileSync(file, 'utf8')) {
  const graph = rustModuleGraph(root, readFile);
  const drift = [];
  for (const [from, deps] of graph) {
    for (const entry of ['commands', 'lib']) {
      if (from !== 'lib' && deps.has(entry)) {
        drift.push({
          kind: 'rust-entry-dependency',
          signature: `rust-entry:${from} -> ${entry}`,
          detail: `${from} 反过来依赖${entry === 'lib' ? '根文件 lib.rs' : '命令层 commands'}：把共用的部分搬进拥有它的领域模块`,
        });
        deps.delete(entry);
      }
    }
  }
  for (const members of graphCycles(graph, (name) => name)) {
    drift.push({
      kind: 'rust-module-cycle',
      signature: `rust-cycle:${members.join(' -> ')}`,
      detail: `Rust 顶层模块互相依赖：${members.join('、')}`,
    });
  }
  return drift;
}

/**
 * 安卓 `ui/` 下的子包不得互相依赖成环（ADR-ARCH-565）。
 *
 * 子包按页面分（`ui/quota`、`ui/sources`、`ui/me`…），两页共用的控件若留在其中一页里，另一页就得
 * 反过来依赖它，改一页会牵动另一页。共用控件放 `ui/controls`，更小的原子放 `ui/foundation`。
 */
export function findAndroidUiPackageCycles(root = ROOT, readFile = (file) => fs.readFileSync(file, 'utf8')) {
  const base = `${ANDROID_MAIN}/java/com/jeidorf/tokenledger/mobile/ui`;
  const graph = new Map();
  const walk = (relative) => {
    let entries;
    try {
      entries = fs.readdirSync(path.join(root, base, relative), { withFileTypes: true });
    } catch {
      return;
    }
    const owner = relative ? `ui/${relative}` : 'ui';
    for (const entry of entries) {
      if (entry.isDirectory()) {
        walk(relative ? `${relative}/${entry.name}` : entry.name);
        continue;
      }
      if (!entry.name.endsWith('.kt')) continue;
      const deps = graph.get(owner) ?? new Set();
      graph.set(owner, deps);
      const source = readFile(path.join(root, base, relative, entry.name));
      for (const [, packages] of source.matchAll(/^import com\.jeidorf\.tokenledger\.mobile\.ui\.((?:[a-z]\w*\.)*)/gmu)) {
        const dep = ['ui', ...packages.split('.').filter(Boolean)].join('/');
        if (dep !== owner) deps.add(dep);
      }
    }
  };
  walk('');
  return graphCycles(graph, (name) => name).map((members) => ({
    kind: 'android-ui-package-cycle',
    signature: `android-ui-cycle:${members.join(' -> ')}`,
    detail: `安卓界面子包互相依赖：${members.join('、')}；共用的控件放进 ui/controls 或 ui/foundation`,
  }));
}

export function findJudgeWithoutViolationFixture(root = ROOT, readFile = (file) => fs.readFileSync(file, 'utf8')) {
  let source;
  let tests;
  try {
    source = readFile(path.join(root, 'scripts', 'check-architecture.mjs'));
    tests = readFile(path.join(root, 'scripts', 'check-architecture.test.mjs'));
  } catch {
    return [];
  }
  const judges = [...new Set([...source.matchAll(/export function (find\w+)/gu)].map((match) => match[1]))];
  // 前面补一个换行：否则「文件第一行就是 test(」时，第一块会把整份文件都吞进去。
  const blocks = (String.fromCharCode(10) + tests).split(String.fromCharCode(10) + 'test(').slice(1);
  const offenders = judges.filter((name) => !blocks.some((block) => (
    block.includes(`${name}(`)
    && (block.includes('fixture(') || block.includes('writeDecisions('))
  )));
  if (offenders.length === 0) return [];
  return [{
    kind: 'judge-test-without-violation',
    signature: 'architecture:judge-fixtures',
    detail: `这些判据的测试只跑真实仓库、没有构造违规样本：${offenders.join('\u3001')}`,
  }];
}

/**
 * 跨端「黄金用例」fixture 必须存在、且声明的每一端都在读。
 *
 * 三份 fixture 是**多端共用**的唯一真相：`token-format-v1` / `estimated-usd-format-v1`（前端、Rust 托盘、
 * 安卓三方的格式化口径）、`tool-display-names-v1`（看板、挂件、静态壁纸三处的工具显示名）。
 * 这条不变量全靠「每一端都去读那一个文件」成立，而**此前没有任何判据守它**——文件被删、被改名、
 * 或某一端悄悄改成内联副本，都不会立刻红，只会在下一次有人跑那一端的测试时才发现口径已经分叉。
 *
 * 判据核三件事：
 * 1. fixture 文件存在且 `schema` 与目录名一致（目录名是版本号，`schema` 是它自己的声明）；
 * 2. 该 fixture 声明的**每一端**都至少有一个文件真的读它（内联副本会让那一端从这里消失）；
 * 3. 用例不是空的（`cases` / `names` / `slots`——按这份 fixture 自己的字段名）。
 *
 * `consumers` 字段是给人看的说明，**不参与判定**：它记的是「谁该读」，而这条判据守的是
 * 「谁真的在读」——两者不一致本身就是需要人看一眼的信号，但不该由机器按声明去判对错。
 */
export const GOLDEN_FIXTURES = [
  {
    name: 'token-format-v1',
    file: 'cases.json',
    // 用例字段名：格式化类叫 `cases`，名字表叫 `names`，槽位表叫 `slots`。
    casesKey: 'cases',
    surfaces: ['src', 'src-tauri/src', 'apps/android/app/src'],
  },
  {
    name: 'estimated-usd-format-v1',
    file: 'cases.json',
    casesKey: 'cases',
    surfaces: ['src', 'src-tauri/src', 'apps/android/app/src'],
  },
  {
    // 工具显示名：看板与挂件（前端）+ 静态壁纸（Rust）。安卓不画工具名，不参与。
    name: 'tool-display-names-v1',
    file: 'names.json',
    casesKey: 'names',
    surfaces: ['src', 'src-tauri/src'],
  },
  {
    // 模型成本分布：桌面与安卓是同一业务规则的两套实现（过滤、金额占比、三级排序逐行对应）。
    name: 'model-cost-distribution-v1',
    file: 'cases.json',
    casesKey: 'cases',
    surfaces: ['src', 'apps/android/app/src'],
  },
  {
    // 命中缓存读写拆分：桌面 splitModelCacheRead 与安卓 provenCacheSplit 是同一条判据的两套实现。
    name: 'model-cache-split-v1',
    file: 'cases.json',
    casesKey: 'cases',
    surfaces: ['src', 'apps/android/app/src'],
  },
  {
    // 工具身份色槽位：桌面 types.ts、Rust wallpaper/tool_chart.rs、安卓 AuditPresentation.kt
    // 三端各有一份实现（规范化 → 别名 → 注册表 → FNV-1a 哈希 → 撞槽顺延 → 第 9 名归「其他」）。
    name: 'tool-chart-slots-v1',
    file: 'slots.json',
    // 这份 fixture 的向量不是数组而是几组命名对象，所以只核存在与非空由 casesKey 兜不住；
    // 这里给一个一定存在的键，判定退化为「文件存在 + schema 一致 + 三端都在读」。
    casesKey: 'registered',
    // 桌面侧读它的是 tests/frontend-contracts.test.mjs（契约测试），不是 src/**。
    surfaces: ['tests', 'src-tauri/src', 'apps/android/app/src'],
  },
];

export function findGoldenFormatFixtureDrift(
  root = ROOT,
  readFile = (file) => fs.readFileSync(file, 'utf8'),
  readdir = fs.readdirSync,
) {
  const drift = [];
  // 与环境变量/持久化文件判据同一条作用域规则：合成夹具（判据自测）通常没有 `fixtures/`，
  // 不该被这条判据牵连。但只要有 `fixtures/` 就照判——违规样本测试靠的就是这个。
  if (!fs.existsSync(path.join(root, 'fixtures'))) return [];
  for (const { name, file, casesKey, surfaces } of GOLDEN_FIXTURES) {
    const relative = `fixtures/${name}/${file}`;
    let parsed;
    try {
      parsed = JSON.parse(readFile(path.join(root, relative)));
    } catch {
      drift.push({
        kind: 'golden-fixture-missing',
        signature: `golden-fixture:${name}`,
        detail: `${relative} 读不到或不是 JSON；跨端共用的黄金用例必须存在`,
      });
      continue;
    }
    // 两份格式化 fixture 写 `schema`，工具显示名那份写 `$schema`（JSON Schema 的惯例）。
    const declared = parsed.schema ?? parsed.$schema;
    if (declared !== name) {
      drift.push({
        kind: 'golden-fixture-schema',
        signature: `golden-fixture:${name}`,
        detail: `${relative} 的 schema 写的是「${declared}」，与目录名「${name}」不一致`,
      });
    }
    if (!parsed[casesKey] || Object.keys(parsed[casesKey]).length === 0) {
      drift.push({
        kind: 'golden-fixture-empty',
        signature: `golden-fixture:${name}`,
        detail: `${relative} 的 \`${casesKey}\` 是空的；空文件等于各端各自为政`,
      });
    }
    for (const surface of surfaces) {
      let mentions = false;
      const walk = (dir) => {
        if (mentions) return;
        let entries;
        try {
          entries = readdir(dir, { withFileTypes: true });
        } catch {
          return;
        }
        for (const entry of entries) {
          if (mentions) return;
          const full = path.join(dir, entry.name);
          if (entry.isDirectory()) {
            walk(full);
            continue;
          }
          // 契约测试是 .mjs，也要认——桌面侧读工具色槽位 fixture 的正是 tests/frontend-contracts.test.mjs。
          if (!/\.(ts|tsx|rs|kt|mjs)$/u.test(entry.name)) continue;
          let text;
          try {
            text = readFile(full);
          } catch {
            continue;
          }
          // 只认**真正读它**的文件：路径字符串出现在代码里（`fixtures/<name>/cases.json`）才算，
          // 注释里提一句名字不算——否则一句「见 xxx」的文档注释就能让判据通过，
          // 而这一端实际早已改成内联副本。
          if (text.includes(`fixtures/${name}/${file}`)) mentions = true;
        }
      };
      walk(path.join(root, surface));
      if (!mentions) {
        drift.push({
          kind: 'golden-fixture-surface',
          signature: `golden-fixture:${name}:${surface}`,
          detail: `${surface} 里没有任何文件提到 ${name}；这一端可能改用了内联副本，跨端口径会分叉`,
        });
      }
    }
  }
  return drift;
}
/**
 * Supabase 迁移文件的编号必须唯一、且符合 `YYYYMMDDHHMMSS_<slug>.sql`。
 *
 * `AGENTS.md` 写着「Supabase 迁移编号由唯一拥有者维护」，但**没有判据守它**——
 * 两个迁移撞号只会在部署时炸（Supabase 按文件名排序执行，撞号的那两个顺序不确定），
 * 而那一刻已经太晚：迁移已经进了仓库、可能已经被人拉到本地跑过。
 *
 * 格式也核：编号是时间戳，格式不对说明它不是按约定生成的（手工改名、复制粘贴漏了前缀）。
 */
const MIGRATION_NAME = /^(\d{14})_[a-z0-9_]+\.sql$/u;

export function findMigrationNumberDrift(names) {
  const drift = [];
  const seen = new Map();
  for (const name of names) {
    const match = MIGRATION_NAME.exec(name);
    if (!match) {
      drift.push({
        kind: 'migration-name-format',
        signature: `migration:${name}`,
        detail: `${name} 不符合 \`YYYYMMDDHHMMSS_<slug>.sql\`；迁移编号是时间戳，格式不对说明不是按约定生成的`,
      });
      continue;
    }
    const first = seen.get(match[1]);
    if (first !== undefined) {
      drift.push({
        kind: 'migration-number-duplicate',
        signature: `migration:${match[1]}`,
        detail: `迁移编号 ${match[1]} 重复：${first} 与 ${name}；Supabase 按文件名排序执行，撞号的两个顺序不确定`,
      });
      continue;
    }
    seen.set(match[1], name);
  }
  return drift;
}

export function findUnreferencedContracts(root = ROOT, readFile = (file) => fs.readFileSync(file, 'utf8')) {
  let names;
  try {
    names = fs.readdirSync(path.join(root, 'docs', 'contracts')).filter((name) => name.endsWith('.md'));
  } catch {
    return [];
  }
  const files = [];
  for (const relative of CONTRACT_REFERENCE_ROOTS) collectTextFiles(root, relative, files);
  const corpus = files
    .filter((file) => !file.startsWith('docs/contracts/'))
    .map((file) => {
      try {
        return readFile(path.join(root, file));
      } catch {
        return '';
      }
    })
    .join(String.fromCharCode(10));
  const drift = [];
  for (const name of names) {
    const stem = name.replace(/\.md$/u, '');
    if (corpus.includes(stem)) continue;
    drift.push({
      kind: 'contract-unreferenced',
      signature: `docs/contracts/${name}`,
      detail: `契约 ${stem} 没有被任何代码、测试或架构文档引用——改行为的人不会知道它存在`,
    });
  }
  return drift;
}

export function findAndroidCipherDrift(root = ROOT, readFile = (file) => fs.readFileSync(file, 'utf8')) {
  const offenders = [];
  const walk = (relative) => {
    let entries;
    try {
      entries = fs.readdirSync(path.join(root, relative), { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      const next = `${relative}/${entry.name}`;
      if (entry.isDirectory()) {
        walk(next);
        continue;
      }
      if (!entry.name.endsWith('.kt') || ANDROID_CIPHER_ALLOWED.has(entry.name)) continue;
      let text;
      try {
        text = readFile(path.join(root, next));
      } catch {
        continue;
      }
      if (text.includes('Cipher.getInstance')) offenders.push(next);
    }
  };
  walk(ANDROID_MAIN);
  if (offenders.length === 0) return [];
  return [{
    kind: 'android-cipher-duplicate',
    signature: 'android:cipher',
    detail: `加密信封只允许 ${[...ANDROID_CIPHER_ALLOWED].join(' / ')} 两处（各有理由），这些文件又写了一遍：${offenders.join('\u3001')}`,
  }];
}

/**
 * 前端把 `catch` 到的值直接 `String()` 后显示给用户的写法要报出来。
 *
 * ADR-ARCH-425/426 把「catch 到的 unknown 怎么变成给用户看的话」收进 `utils/errorText.ts`，
 * 并在注释里写明「两处混淆过一次（把 `[object Object]` 显示给用户）」。
 * 但那两批是**逐处手改**的：ADR-ARCH-452 又在 `QuotaBalanceCard` /
 * `QuotaExperimentalPlansCard` / `ModelsDevImportDialog` 找到 5 处漏网。
 * 说明靠人守不住——所以立这条判据。
 *
 * 只拦「显示给用户」的那一类：`setError(String(...))`、`setMessage(String(...))`、
 * `setNote(String(...))` 这三种 setter。`String(x)` 用在日志、key、文件名上是对的，
 * 判据不该拦。
 */
export function findRawErrorTextDrift(root = ROOT, readFile = (file) => fs.readFileSync(file, 'utf8')) {
  const offenders = [];
  const walk = (relative) => {
    let entries;
    try {
      entries = fs.readdirSync(path.join(root, relative), { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      const next = `${relative}/${entry.name}`;
      if (entry.isDirectory()) {
        walk(next);
        continue;
      }
      if (!/\.(ts|tsx)$/.test(entry.name) || /\.test\./.test(entry.name)) continue;
      let text;
      try {
        text = readFile(path.join(root, next));
      } catch {
        continue;
      }
      // 只看真正会显示给用户的三个 setter。
      const hits = text.match(/set(?:Error|Message|Note)\(\s*String\(/g) ?? [];
      if (hits.length > 0) offenders.push(`${next}（${hits.length} 处）`);
    }
  };
  walk('src');
  if (offenders.length === 0) return [];
  return [{
    kind: 'raw-error-text',
    signature: 'frontend:raw-error-text',
    detail: `给用户看的错误文案不能直接 String(cause)：非字符串/非 Error 会显示成 [object Object] 或 null。改用 utils/errorText 的 userFacingErrorText / errorText。违规：${offenders.join('、')}`,
  }];
}
/**
 * 安卓系统栏图标深浅只允许在 `LedgerMaterialTheme.kt` 一处设置。
 *
 * ADR-ARCH-443：`MainActivity` 与 `WidgetConfigureActivity` 此前各写一份逐字相同的
 * `SideEffect` 块，收成 `SystemBarsForAppearance`。这段必须与主题**同批**生效：
 * 漏掉一处，那块表面就会在深色主题下用浅色图标（或反之），而那是「看不清」级别的可见缺陷——
 * 不报错、不崩溃、没有任何单测会红。
 *
 * 判据拦的是「又手写一遍」：`isAppearanceLightStatusBars` / `isAppearanceLightNavigationBars`
 * 这两个赋值只允许出现在权威实现里。
 *
 * `LowPowerDisplayScreen.kt` 只**读取** controller，不赋值，所以不在此列——
 * 判据匹配的是赋值语句，不是 `WindowCompat` 的出现。
 */
export function findAndroidSystemBarsDrift(root = ROOT, readFile = (file) => fs.readFileSync(file, 'utf8')) {
  const allowed = new Set(['LedgerMaterialTheme.kt']);
  const offenders = [];
  const walk = (relative) => {
    let entries;
    try {
      entries = fs.readdirSync(path.join(root, relative), { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      const next = `${relative}/${entry.name}`;
      if (entry.isDirectory()) { walk(next); continue; }
      if (!entry.name.endsWith('.kt') || allowed.has(entry.name)) continue;
      let text;
      try {
        text = readFile(path.join(root, next));
      } catch {
        continue;
      }
      // 只匹配赋值，不匹配读取。
      const hits = text.match(/isAppearanceLight(?:Status|Navigation)Bars\s*=/g) ?? [];
      if (hits.length > 0) offenders.push(`${next}（${hits.length} 处）`);
    }
  };
  walk(ANDROID_MAIN);
  if (offenders.length === 0) return [];
  return [{
    kind: 'android-system-bars-duplicate',
    signature: 'android:system-bars',
    detail: `系统栏图标深浅只允许在 LedgerMaterialTheme.kt 的 SystemBarsForAppearance 里设置（ADR-ARCH-443），这些文件又手写了一遍：${offenders.join('、')}`,
  }];
}
export function findMapModuleDrift(root = ROOT, readFile = (file) => fs.readFileSync(file, 'utf8')) {
  let map;
  let names;
  try {
    map = readFile(path.join(root, 'docs', 'architecture', 'architecture-map.md'));
    names = fs.readdirSync(path.join(root, 'src-tauri', 'src'));
  } catch {
    return [];
  }
  const missing = names
    .filter((name) => name !== 'main.rs' && name !== 'bin' && name !== 'tests' && !name.endsWith('_tests.rs'))
    // 目录写作 `usage/`；同名 .rs 已登记的（`db.rs` 旁边的 `db/`）不重复要求。
    .filter((name) => (name.endsWith('.rs') ? !map.includes(name) : !map.includes(`${name}/`) && !names.includes(`${name}.rs`)))
    .sort();
  if (missing.length === 0) return [];
  return [{
    kind: 'map-module-missing',
    signature: 'architecture-map:modules',
    detail: `${missing.length} 个顶层模块没进架构地图：${missing.join('\u3001')}`,
  }];
}

/**
 * `docs/DESIGN.md` 必须包含「当前 vN」的 schema 版本声明。
 *
 * 为什么需要这一条（ADR-ARCH-519）：`findSchemaVersionDrift` 写成
 * `const claim = /当前 v(\d+)/.exec(design); if (!claim) return [];`——
 * **匹配不到就静默跳过**，与 ADR-ARCH-515 的 `stepClaim` 同型：
 * DESIGN.md 改个说法（「现行版本 v16」「schema v16」）判据就悄悄不再核，
 * 而门禁照样绿。当前它匹配且一致（v16 = db.rs 最大 v16），但没有守护。
 *
 * 这条元判据把「匹配不到」从静默变成报错。锚点用宽松模式
 * （只要求「v + 数字」与版本语境同时出现），比精确正则更宽。
 */
export function findSchemaVersionAnchorDrift(root = ROOT, readFile = (file) => fs.readFileSync(file, 'utf8')) {
  if (!fs.existsSync(path.join(root, 'docs', 'DESIGN.md'))) return [];
  let design;
  try {
    design = readFile(path.join(root, 'docs', 'DESIGN.md'));
  } catch {
    return [];
  }
  // 宽松锚点：版本号语境（schema / 版本 / version）附近出现 v + 数字。
  const anchor = /(?:schema|\u7248\u672c|version)[^\n]{0,40}\bv(\d+)\b/iu;
  if (anchor.test(design)) return [];
  return [{
    kind: 'schema-version-anchor-missing',
    signature: 'docs/DESIGN.md:schema-version-anchor',
    detail: 'DESIGN.md 里找不到 schema 版本声明（形如「当前 v16」）——findSchemaVersionDrift 的正则匹配不到时**静默跳过**，所以「DESIGN.md 的 schema 版本必须等于 db.rs 的最大版本」这条已经失去守护。',
  }];
}

export function findSchemaVersionDrift(root = ROOT, readFile = (file) => fs.readFileSync(file, 'utf8')) {
  let design;
  let dbSource;
  try {
    design = readFile(path.join(root, 'docs', 'DESIGN.md'));
    dbSource = readFile(path.join(root, 'src-tauri', 'src', 'db.rs'));
  } catch {
    return [];
  }
  const claim = /\u5f53\u524d v(\d+)/u.exec(design);
  if (!claim) return [];
  const versions = [...dbSource.matchAll(/[A-Z_]*_SCHEMA_VERSION: i64 = (\d+)/gu)].map((match) => Number(match[1]));
  if (versions.length === 0) return [];
  const latest = Math.max(...versions);
  if (Number(claim[1]) === latest) return [];
  return [{
    kind: 'schema-version-drift',
    signature: 'docs/DESIGN.md:schema-version',
    detail: `DESIGN.md 写「当前 v${claim[1]}」，db.rs 里最大的是 v${latest}`,
  }];
}

export function findDocPathDrift(root = ROOT, readFile = (file) => fs.readFileSync(file, 'utf8')) {
  const drift = [];
  for (const file of currentTruthDocs(root)) {
    let text;
    try {
      text = readFile(path.join(root, file));
    } catch {
      continue;
    }
    const docDir = path.posix.dirname(file);
    for (const line of text.split(String.fromCharCode(10))) {
      // 设计稿里「拟建」的路径还没落地，不算漂移。
      if (line.includes('拟建') || line.includes('待建')) continue;
      for (const match of line.matchAll(DOC_PATH_PATTERN)) {
        const target = match[1];
        if (target.includes('...')) continue;
        if (fs.existsSync(path.join(root, target))) continue;
        drift.push({
          kind: 'doc-path-missing',
          signature: `${file}:${target}`,
          detail: `${file} 引用的路径不存在：${target}`,
        });
      }
      // 相对链接 `[文字](../contracts/x.md)` 也核一层：它按**文档自己所在目录**解析。
      for (const match of line.matchAll(/\]\((\.{0,2}\/?[A-Za-z0-9_@./-]+\.md)\)/gu)) {
        const target = match[1];
        if (/^https?:/u.test(target) || target.includes('...')) continue;
        if (fs.existsSync(path.posix.join(root, docDir, target))) continue;
        drift.push({
          kind: 'doc-link-missing',
          signature: `${file}:${target}`,
          detail: `${file} 里的相对链接指向不存在的文件：${target}`,
        });
      }
    }
  }
  return drift;
}

/**
 * 「当前事实」类文档里，同一级标题不得出现两次。
 *
 * `backlog.md` 曾把「已知不稳定用例 / 归属待纠正 / 死代码审计 / 验收状态 / 工具链遗留 /
 * 文案迁移」六个小节连同正文**逐字抄了两份**（约 90 行），两份还各自漂了一点：第二份少了
 * 一行安卓截图抖动记录。读者按标题跳过去只会看到其中一份，改其中一份也不会有人知道另一份
 * 存在——任务池一旦读不出「还剩什么」，它就不再是任务池（这正是 backlog 自己开头写的话）。
 *
 * 范围沿用 `currentTruthDocs()`：那已经是「哪些文档描述现状」的唯一清单，本条不另立一份。
 * `decisions.md` 与 `history.md` 因此天然不在范围内——每条 ADR 都用同一组小标题
 * （「一条通用判断 / 判据 / 处置」），那里的重复是体例不是熵。
 *
 * 只认 ATX（`#`）标题，且**围栏代码块里的 `# 注释` 不算标题**；同级同文才算重复，
 * 不同级同名（`## 判据` 与 `### 判据`）是两个不同的节，不报。
 */
const ATX_HEADING = /^(#{1,6})\s+(.*?)\s*#*$/u;
const FENCE_MARKER = /^\s{0,3}(`{3,}|~{3,})/u;

export function findDuplicateDocHeadings(root = ROOT, readFile = (file) => fs.readFileSync(file, 'utf8')) {
  const drift = [];
  for (const file of currentTruthDocs(root)) {
    let text;
    try {
      text = readFile(path.join(root, file));
    } catch {
      continue;
    }
    const firstLineOf = new Map();
    let fence = null;
    const lines = text.split('\n');
    for (let index = 0; index < lines.length; index += 1) {
      const line = lines[index];
      const marker = FENCE_MARKER.exec(line);
      if (marker) {
        const symbol = marker[1][0];
        if (fence === null) fence = symbol;
        else if (fence === symbol) fence = null;
        continue;
      }
      if (fence !== null) continue;
      const heading = ATX_HEADING.exec(line);
      if (!heading) continue;
      const key = `${heading[1].length}:${heading[2]}`;
      const first = firstLineOf.get(key);
      if (first === undefined) {
        firstLineOf.set(key, index + 1);
        continue;
      }
      drift.push({
        kind: 'duplicate-doc-heading',
        signature: `${file}:${heading[2]}`,
        detail: `${file} 里「${heading[2]}」出现了两次（第 ${first} 行与第 ${index + 1} 行）`,
      });
    }
  }
  return drift;
}

export function findAdrDrift(root = ROOT, readFile = (file) => fs.readFileSync(file, 'utf8')) {
  let decisions;
  try {
    decisions = readFile(path.join(root, 'docs', 'architecture', 'decisions.md'));
  } catch {
    return [];
  }
  const drift = [];
  const headings = (decisions.match(/^## (ADR-ARCH-[0-9a-z\uFF5E]+) /gmu) || [])
    .map((line) => line.slice(3).trim());

  const indexStart = decisions.indexOf('## 索引');
  const indexEnd = indexStart >= 0 ? decisions.indexOf(String.fromCharCode(10) + '---', indexStart) : -1;
  const indexPart = indexEnd > 0 ? decisions.slice(indexStart, indexEnd) : decisions;
  const listed = new Set((indexPart.match(/^- \[(ADR-ARCH-[0-9a-z\uFF5E]+)\]/gmu) || [])
    .map((line) => /\[([^\]]+)\]/u.exec(line)[1]));
  const missing = headings.filter((heading) => !listed.has(heading));
  if (missing.length > 0) {
    drift.push({
      kind: 'adr-index-missing',
      signature: 'adr-index-missing',
      detail: `${missing.length} 条 ADR 没进索引：${missing.slice(0, 5).join('\u3001')}`,
    });
  }

  const known = adrKnownNumbers(headings);
  const dangling = new Set();
  for (const file of markdownDocs(root)) {
    let text;
    try {
      text = readFile(path.join(root, file));
    } catch {
      continue;
    }
    for (const match of text.matchAll(/ADR-ARCH-(\d+)/gu)) {
      if (!known.has(String(Number.parseInt(match[1], 10)))) dangling.add(`ADR-ARCH-${match[1]}\uFF08${file}\uFF09`);
    }
  }
  if (dangling.size > 0) {
    drift.push({
      kind: 'adr-reference-dangling',
      signature: 'adr-reference-dangling',
      detail: `${dangling.size} 处引用了不存在的 ADR：${[...dangling].slice(0, 5).join('\u3001')}`,
    });
  }
  return drift;
}

/**
 * 状态页的每一项声明都必须能被判据读到。
 *
 * 为什么需要这一条（ADR-ARCH-516）：`findStatusPageDrift` 的八项都写成
 * `if (xxxClaim) expect(...)`——**匹配不到就静默跳过**，于是「文档改了措辞」
 * 会让判据悄悄不再核任何东西，而门禁照样绿。ADR-ARCH-515 的 `stepClaim` 就是这样
 * 失效的：正则只匹配「补入后为 N 步」，README 改成「已整段跑通 N 步」后判据静默失效。
 *
 * 这条元判据把「匹配不到」从静默变成报错：状态页必须同时包含这八个锚点，
 * 缺任何一个就说明某项声明失去了守护。
 *
 * 锚点用**宽松**的模式（只要求关键字与数字同时出现），比 `findStatusPageDrift` 的
 * 精确正则更宽——这样措辞小幅调整不会误报，而整项删掉一定会报。
 */
export const STATUS_PAGE_ANCHORS = [
  { kind: 'status-anchor-adr-count', pattern: /\d+\s*\u6761\s*ADR/u, what: 'ADR 条数' },
  { kind: 'status-anchor-mod-lines', pattern: /commands\/mod\.rs.{0,20}\d/u, what: 'commands/mod.rs 行数' },
  { kind: 'status-anchor-gate-steps', pattern: /(?:\u540e\u4e3a|\u8dd1\u901a).{0,10}\d+\s*\u6b65/u, what: '门禁步数' },
  { kind: 'status-anchor-judge-count', pattern: /check-architecture\.mjs.{0,20}\d+\s*\u6761/u, what: '判据条数' },
  { kind: 'status-anchor-judge-scripts', pattern: /check-\*\.mjs.{0,20}\d+\s*\u4e2a/u, what: '判据脚本数' },
  { kind: 'status-anchor-copy', pattern: /\d+\s*\u6761\s*\/\s*\d+\s*\u6587\u4ef6/u, what: '文案棘轮条数与文件数' },
  { kind: 'status-anchor-sensitive', pattern: /\u5b58\u91cf.{0,10}\d+/u, what: '敏感词存量' },
];

export function findStatusPageAnchorDrift(root = ROOT, readFile = (file) => fs.readFileSync(file, 'utf8')) {
  if (!fs.existsSync(path.join(root, 'docs', 'architecture', 'README.md'))) return [];
  let doc;
  try {
    doc = readFile(path.join(root, 'docs', 'architecture', 'README.md'));
  } catch {
    return [];
  }
  const drift = [];
  for (const { kind, pattern, what } of STATUS_PAGE_ANCHORS) {
    if (pattern.test(doc)) continue;
    drift.push({
      kind,
      signature: kind,
      detail: `状态页里找不到「${what}」的声明——findStatusPageDrift 的对应正则匹配不到时**静默跳过**，所以这项数字已经失去守护。请检查措辞是否还含该锚点。`,
    });
  }
  return drift;
}

export function findStatusPageDrift(root = ROOT, readFile = (file) => fs.readFileSync(file, 'utf8')) {
  let doc;
  try {
    doc = readFile(path.join(root, 'docs', 'architecture', 'README.md'));
  } catch {
    return [];
  }
  const drift = [];
  const expect = (kind, actual, claimed) => {
    if (claimed === actual) return;
    drift.push({ kind, signature: kind, detail: `状态页写 ${claimed}，实测 ${actual}` });
  };

  const adrs = (readFile(path.join(root, 'docs', 'architecture', 'decisions.md')).match(/^## ADR-ARCH-/gmu) || []).length;
  const adrClaim = /\*\*(\d+) 条 ADR\*\*/u.exec(doc);
  if (adrClaim) expect('status-adr-count', adrs, Number(adrClaim[1]));


  const linesOf = (relative) => readFile(path.join(root, relative)).split(String.fromCharCode(10)).length - 1;
  const modClaim = /`commands\/mod\.rs` \*\*([\d,]+) 行\*\*/u.exec(doc);
  if (modClaim) expect('status-mod-lines', linesOf('src-tauri/src/commands/mod.rs'), Number(modClaim[1].replaceAll(',', '')));
  // 词表与契约文件的行数也在这张表里，同样会漂——`i18n/zh.ts` 已经错过两次。
  // `npm run check` 的步数：N 就是 `run-checks.mjs` 的 checks 数组长度。
  // 状态页有两种措辞（「补入后为 **N 步**」与「已整段跑通 N 步」），两种都要核——
  // 此前只匹配前一种，改成后一种措辞时判据静默失效、步数漂到 47（实际 48）才发现（ADR-ARCH-515）。
  const stepClaim = /(?:\u540e\u4e3a|\u8dd1\u901a)\s+\*{0,2}(\d+)\s*\u6b65/u.exec(doc);
  if (stepClaim) {
    try {
      const pipeline = readFile(path.join(root, 'scripts', 'run-checks.mjs'));
      const start = pipeline.indexOf('const checks = [');
      const end = pipeline.indexOf(String.fromCharCode(10) + '];', start);
      const steps = (pipeline.slice(start, end).match(/^\s*\['/gmu) || []).length;
      expect('status-gate-steps', steps, Number(stepClaim[1]));
    } catch {
      // 读不到流水线脚本时跳过（判据不该因为缺文件而红）。
    }
  }

  // 判据条数：`export function find*` 的个数加 1（`evaluateArchitecture` 是汇总函数，
  // 也算一条判据）。此前这个数字没被核，只核了判据脚本的个数（ADR-ARCH-515）。
  const judgeCountClaim = /`check-architecture\.mjs` \u5185 \*\*(\d+) \u6761/u.exec(doc);
  if (judgeCountClaim) {
    try {
      const source = readFile(path.join(root, 'scripts', 'check-architecture.mjs'));
      const finders = new Set([...source.matchAll(/export function (find\w+)/gu)].map((match) => match[1]));
      expect('status-judge-count', finders.size + 1, Number(judgeCountClaim[1]));
    } catch {
      // 读不到判据脚本时跳过。
    }
  }


  // 判据脚本的个数同样能从仓库算出来——它写在「机器判据」那一行，会随新增判据漂。
  const judgeClaim = /`scripts\/check-\*\.mjs` 共 \*\*(\d+) 个\*\*/u.exec(doc);
  if (judgeClaim) {
    const judgeScripts = fs.readdirSync(path.join(root, 'scripts'))
      .filter((name) => name.startsWith('check-') && name.endsWith('.mjs') && !name.endsWith('.test.mjs'));
    expect('status-judge-scripts', judgeScripts.length, Number(judgeClaim[1]));
  }

  // 花括号简写不是真路径，单列一条：`quota_sync/{tests,mod}.rs` 3,289 / 2,246。
  const braceClaim = /`quota_sync\/\{tests,mod\}\.rs` ([\d,]+) \/ ([\d,]+)/u.exec(doc);
  if (braceClaim) {
    expect('status-lines:src-tauri/src/quota_sync/tests.rs', linesOf('src-tauri/src/quota_sync/tests.rs'), Number(braceClaim[1].replaceAll(',', '')));
    expect('status-lines:src-tauri/src/quota_sync/mod.rs', linesOf('src-tauri/src/quota_sync/mod.rs'), Number(braceClaim[2].replaceAll(',', '')));
  }

  // 状态页里所有「反引号路径 + 行数」的说法都核一遍：路径能解析到就比行数，解析不到就跳过
  // （`Ledger*.kt` 这类通配、`quota_sync/{tests,mod}.rs` 这类花括号简写都不是真路径）。
  for (const match of doc.matchAll(/`([A-Za-z0-9_/.-]+\.(?:rs|ts|tsx|kt))`\s*\*{0,2}([\d,]+)/gu)) {
    const [, relative, claimed] = match;
    const candidates = [
      relative,
      `src/${relative}`,
      `src-tauri/src/${relative}`,
      `apps/android/app/src/main/java/com/jeidorf/tokenledger/mobile/${relative}`,
    ];
    const resolved = candidates.find((candidate) => fs.existsSync(path.join(root, candidate)));
    if (!resolved) continue;
    expect(`status-lines:${resolved}`, linesOf(resolved), Number(claimed.replaceAll(',', '')));
  }

  try {
    const baseline = JSON.parse(readFile(path.join(root, 'docs/architecture/hardcoded-copy-baseline.json')));
    const entries = Object.entries(baseline);
    const total = entries.reduce((sum, [, count]) => sum + count, 0);
    const copyClaim = /→ \*\*(\d+) 条 \/ (\d+) 文件\*\*/u.exec(doc);
    if (copyClaim) {
      expect('status-copy-entries', total, Number(copyClaim[1]));
      expect('status-copy-files', entries.length, Number(copyClaim[2]));
    }
  } catch {
    // 基线读不到时有别的判据负责报错，这里不重复。
  }

  // 敏感词基线同理：README 写的「存量 N 文件 / M 处」必须等于基线实际值。
  // ADR-ARCH-513 把它从 535 收紧到 524 时，README 漂了一轮才发现——
  // 「变少要报」只守基线文件，守不住 README 上的数字。
  try {
    const sensitive = JSON.parse(readFile(path.join(root, 'docs/architecture/sensitive-terms-baseline.json')));
    const sensitiveEntries = Object.entries(sensitive);
    const sensitiveTotal = sensitiveEntries.reduce((sum, [, count]) => sum + count, 0);
    const sensitiveClaim = /存量 (\d+) 文件 \/ (\d+) 处/u.exec(doc);
    if (sensitiveClaim) {
      expect('status-sensitive-entries', sensitiveTotal, Number(sensitiveClaim[2]));
      expect('status-sensitive-files', sensitiveEntries.length, Number(sensitiveClaim[1]));
    }
  } catch {
    // 同上：读不到时由 check:sensitive 负责。
  }

  return drift;
}

/**
 * 架构地图里写的层，必须与判据实际执行的层一致。
 *
 * `architecture-map.md` §2 的表格是「人读的分层」，`LAYER_ORDER` 是「机器执行的分层」。两者一旦
 * 分叉，文档就会替一个不存在的规则背书——比如加了一层却没写进表，或者表里留着一层已经不判了。
 *
 * 只比**层名与顺序**：职责描述是给人看的，改措辞不该让门禁红。
 */
export function findLayerDocDrift(root = ROOT, readFile = (file) => fs.readFileSync(file, 'utf8')) {
  let doc;
  try {
    doc = readFile(path.join(root, 'docs', 'architecture', 'architecture-map.md'));
  } catch {
    return [];
  }
  const lines = doc.split(String.fromCharCode(10));
  const header = lines.findIndex((line) => line.startsWith('| 层 |'));
  if (header < 0) {
    return [{
      kind: 'layer-doc-missing',
      signature: 'architecture-map.md',
      detail: '找不到分层表（表头应为 `| 层 |`）',
    }];
  }
  const documented = [];
  for (const line of lines.slice(header + 2)) {
    if (!line.startsWith('|')) break;
    documented.push(line.replace(/^\|/u, '').split('|')[0].trim());
  }
  if (documented.join(',') === LAYER_ORDER.join(',')) return [];
  return [{
    kind: 'layer-doc-drift',
    signature: 'architecture-map.md',
    detail: `文档写 ${documented.join(' / ')}；判据执行 ${LAYER_ORDER.join(' / ')}`,
  }];
}

/**
 * `memo` 组件是否自带语言订阅。
 *
 * `memo` 的作用正是「props 没变就不重渲染」，于是父组件因语言变化重渲染时，它被挡在外面。
 * 组件里又调模块级 `t()` 取文案，结果就是：切到英文后这一块仍是中文，而且看起来像
 * 「翻译没生效」，很难查。`UsageRhythmPanel` 就踩过。
 *
 * 判据只认三件事同时出现：`memo(`、`t('`、以及**没有** `useLang()`/`useT()`/
 * `useLangPreference()`。归一订阅的三个入口都算订阅，不规定用哪个。
 */
export function findMemoWithoutLanguageSubscription(
  root = ROOT,
  readFile = (file) => fs.readFileSync(file, 'utf8'),
  readdir = fs.readdirSync,
) {
  const offenders = [];
  const walk = (dir) => {
    for (const entry of readdir(path.join(root, dir), { withFileTypes: true })) {
      const relative = `${dir}/${entry.name}`;
      if (entry.isDirectory()) { walk(relative); continue; }
      if (!/\.tsx$/u.test(entry.name) || /\.test\.tsx$/u.test(entry.name)) continue;
      let source;
      try {
        source = readFile(path.join(root, relative));
      } catch {
        continue;
      }
      if (!/memo\(/u.test(source)) continue;
      if (!/\bt\('/u.test(source)) continue;
      if (/useLang\(|useT\(|useLangPreference\(/u.test(source)) continue;
      offenders.push(relative);
    }
  };
  walk('src');
  return offenders;
}

/**
 * 门禁是否跑在 PR 主路径上。
 *
 * ADR-ARCH-142/143 的教训：一条门禁如果不在 CI 里跑，就等于不存在——本机能过、CI 不管，
 * 一个 `--no-verify` 或一台没配 hooks 的机器就绕过了。判据自己的测试尤其危险：判据坏掉时
 * 不会让任何产品测试变红，只有它自己的测试能发现。
 *
 * 范围：`package.json` 里调用 `scripts/check-*.mjs`（含 `.test.mjs`）的脚本。要么出现在
 * 工作流里，要么在脚本索引的「本地专用门禁」区块里写明理由。
 *
 * **注释不算接入**：CI 里真有一条「写法本身由 `npm run check:workflows` 守住」的注释，
 * 而那个步骤当时并不存在。判据只看真正会被跑的命令行。
 */
export function findUnwiredGates(
  root = ROOT,
  readFile = (file) => fs.readFileSync(file, 'utf8'),
  readdir = fs.readdirSync,
) {
  let pkgText;
  try {
    pkgText = readFile(path.join(root, 'package.json'));
  } catch {
    // 夹具目录没有 package.json：没有 npm 脚本，也就没有可核对的门禁。
    return [];
  }
  let pkg;
  try {
    pkg = JSON.parse(pkgText);
  } catch {
    return [{ kind: 'gate-wiring-unreadable', signature: 'package.json', detail: 'package.json 解析失败' }];
  }
  const workflowsDir = path.join(root, '.github', 'workflows');
  let workflowNames = [];
  try {
    workflowNames = readdir(workflowsDir).filter((name) => /\.ya?ml$/iu.test(name));
  } catch {
    // 同样：夹具里没有工作流目录，就当没有任何门禁被接入。
    return [];
  }
  const workflows = workflowNames.map((name) => readFile(path.join(workflowsDir, name))).join('\n');
  const executable = workflows
    .split('\n')
    .map((line) => line.replace(/(^|\s)#.*$/u, ''))
    .join('\n');

  let documented = new Set();
  try {
    const doc = documentedLocalOnlyGates(readFile(path.join(root, SCRIPT_DOC_PATH)));
    if (doc === null) {
      return [{
        kind: 'local-only-gates-doc-missing',
        signature: SCRIPT_DOC_PATH,
        detail: `索引缺少 ${LOCAL_ONLY_GATES_MARKER_START} / ${LOCAL_ONLY_GATES_MARKER_END} 标记`,
      }];
    }
    documented = doc;
  } catch {
    return [];
  }

  const gates = Object.entries(pkg.scripts || {})
    .filter(([, command]) => /scripts\/check-[\w.-]+\.mjs/u.test(String(command)));
  const gateNames = new Set(gates.map(([name]) => name));
  const drift = [];
  for (const [name, command] of gates) {
    if (documented.has(name)) continue;
    const file = (String(command).match(/scripts\/check-[\w.-]+\.mjs/u) || [])[0];
    if (executable.includes(name)) continue;
    if (file && executable.includes(file)) continue;
    drift.push({
      kind: 'gate-not-in-ci',
      signature: name,
      detail: `npm run ${name} 跑的是判据，但没有任何工作流调用它，也没在索引里说明为什么只在本地跑`,
    });
  }
  for (const name of [...documented].sort()) {
    if (!gateNames.has(name)) {
      drift.push({ kind: 'local-only-gate-unknown', signature: name, detail: `清单里的 ${name} 不是跑判据的 npm 脚本，请删除该条目` });
    }
  }
  return drift;
}

/**
 * 汇总一次评估：违规 + 豁免使用情况。豁免项失效（问题已消失）也要报出来。
 */
export function evaluateArchitecture(root = ROOT, graph = buildGraph(root), exemptions = KNOWN_EXEMPTIONS) {
  const layerViolations = findLayerViolations(root, graph);
  const prototypeLeaks = findPrototypeLeaks(root, graph);
  const devMockLeaks = findDevMockLeaks(root, graph);
  const reactInUtils = findReactInUtils(root, graph);
  const cycles = findCycles(root, graph);
  const unanchoredSlices = findUnanchoredSlices(root, collectTestFiles(root));
  const environmentDrift = findEnvironmentDrift(root);
  const stateFileDrift = findStateFileDrift(root);
  const scriptDrift = findScriptDrift(root);
  const untestedJudges = findUntestedJudges(root);
  const docScriptRefs = findDocScriptRefs(root);
  const statusPageDrift = findStatusPageDrift(root);
  const statusPageAnchorDrift = findStatusPageAnchorDrift(root);
  const adrDrift = findAdrDrift(root);
  const docPathDrift = findDocPathDrift(root);
  const duplicateHeadingDrift = findDuplicateDocHeadings(root);
  const testCountDrift = findTestCountDrift(root);
  const schemaVersionDrift = findSchemaVersionDrift(root);
  const schemaVersionAnchorDrift = findSchemaVersionAnchorDrift(root);
  const phoneSyncStateDrift = findPhoneSyncStateDrift(root);
  const crossEndUnionDrift = findCrossEndUnionDrift(root);
  const mapModuleDrift = findMapModuleDrift(root);
  const androidCipherDrift = findAndroidCipherDrift(root);
  const rawErrorTextDrift = findRawErrorTextDrift(root);
  const androidSystemBarsDrift = findAndroidSystemBarsDrift(root);
  const contractDrift = findUnreferencedContracts(root);
  const judgeFixtureDrift = findJudgeWithoutViolationFixture(root);
  const androidStateDrift = findAndroidStateDrift(root);
  const gateParityDrift = findGateParityDrift(root);
  const requiredGateDrift = findRequiredGateDrift(root);
  const docScriptDrift = findDocScriptDrift(root);
  const cargoTestDrift = findCargoTestInvocationDrift(root);
  const toolchainDrift = findToolchainDrift(root);
  const androidResourceDrift = findAndroidUnusedResourceDrift(root);
  const androidDirectTableDrift = findAndroidDirectTableDrift(root);
  const androidStringLocaleDrift = findAndroidStringLocaleDrift(root);
  const androidDuplicateKeyDrift = findAndroidDuplicateResourceKeys(root);
  const unmappedQuotaReasonDrift = findUnmappedQuotaReasons(root);
  const unmappedFrontendQuotaReasonDrift = findUnmappedFrontendQuotaReasons(root);
  const commandRegistryDrift = findCommandRegistryDrift(root);
  const rustModuleCycles = findRustModuleCycles(root);
  const androidUiPackageCycles = findAndroidUiPackageCycles(root);
  const duplicateBackupViewDrift = findDuplicateWireProtocolStructs(root);
  const androidStringPlaceholderDrift = findAndroidStringPlaceholderDrift(root);
  const deadDesignTokenDrift = findDeadDesignTokenDrift(root);
  const latencyPrecisionDrift = findLatencyPrecisionDrift(root);
  const goldenFixtureDrift = findGoldenFormatFixtureDrift(root);
  let migrationDrift = [];
  try {
    migrationDrift = findMigrationNumberDrift(fs.readdirSync(path.join(root, 'supabase', 'migrations')));
  } catch {
    // 没有 migrations 目录（合成夹具）时跳过。
  }
  const layerDocDrift = findLayerDocDrift(root);
  const unwiredGates = findUnwiredGates(root);
  const memoWithoutLanguage = findMemoWithoutLanguageSubscription(root);
  const all = [
    ...androidSystemBarsDrift,
    ...unmappedQuotaReasonDrift,
    ...unmappedFrontendQuotaReasonDrift,
    ...commandRegistryDrift,
    ...rustModuleCycles,
    ...androidUiPackageCycles,
    ...duplicateBackupViewDrift,
    ...rawErrorTextDrift,
    ...layerViolations.map((violation) => ({
      kind: 'layer',
      signature: `${violation.from} -> ${violation.to}`,
      detail: `${violation.fromLayer} 不得依赖 ${violation.toLayer}`,
    })),
    ...prototypeLeaks.map((leak) => ({
      kind: 'prototype-leak',
      signature: `${leak.from} -> ${leak.to}`,
      detail: '生产代码不得依赖 src/prototypes/**',
    })),
    ...devMockLeaks.map((leak) => ({
      kind: 'dev-mock-leak',
      signature: `${leak.from} -> ${leak.to}`,
      detail: '开发 mock 只能在 main.tsx 的 DEV 分支加载',
    })),
    ...reactInUtils.map((offender) => ({
      kind: 'react-in-utils',
      signature: `${offender.from} -> react`,
      detail: 'src/utils 只放纯逻辑，React hook 住 src/hooks',
    })),
    ...cycles.map((members) => ({
      kind: 'cycle',
      signature: members.join(' -> '),
      detail: '模块依赖环',
    })),
    ...environmentDrift,
    ...stateFileDrift,
    ...scriptDrift,
    ...untestedJudges,
    ...docScriptRefs,
    ...statusPageDrift,
    ...statusPageAnchorDrift,
    ...adrDrift,
    ...docPathDrift,
    ...duplicateHeadingDrift,
    ...testCountDrift,
    ...schemaVersionDrift,
    ...schemaVersionAnchorDrift,
    ...phoneSyncStateDrift,
    ...crossEndUnionDrift,
    ...mapModuleDrift,
    ...androidCipherDrift,
    ...contractDrift,
    ...judgeFixtureDrift,
    ...androidStateDrift,
    ...gateParityDrift,
    ...requiredGateDrift,
    ...docScriptDrift,
    ...cargoTestDrift,
    ...toolchainDrift,
    ...androidResourceDrift,
    ...androidDirectTableDrift,
    ...androidStringLocaleDrift,
    ...androidDuplicateKeyDrift,
    ...androidStringPlaceholderDrift,
    ...deadDesignTokenDrift,
    ...latencyPrecisionDrift,
    ...goldenFixtureDrift,
    ...migrationDrift,
    ...layerDocDrift,
    ...unwiredGates,
    ...memoWithoutLanguage.map((file) => ({
      kind: 'memo-without-language',
      signature: file,
      detail: 'memo 组件调用了 t() 但没订阅语言——切换语言后这一块不会更新',
    })),
    ...unanchoredSlices.map((offender) => ({
      kind: 'unanchored-slice',
      signature: `${offender.from}:${offender.line}`,
      detail: '测试定位不用 slice(indexOf(...))：锚点缺失会被 slice 吞成空串或整份文件（改用 anchorIndex/between）',
    })),
  ];

  const exempt = new Map(exemptions.map((entry) => [entry.signature, entry]));
  const violations = all.filter((problem) => !exempt.has(problem.signature));
  const usedExemptions = new Set(all.filter((problem) => exempt.has(problem.signature)).map((problem) => problem.signature));
  const staleExemptions = exemptions.filter((entry) => !usedExemptions.has(entry.signature));
  return { violations, staleExemptions, graph };
}

export function formatReport({ violations, staleExemptions }) {
  const lines = [];
  for (const problem of violations) {
    lines.push(`  ✗ [${problem.kind}] ${problem.signature}`);
    lines.push(`      ${problem.detail}`);
  }
  for (const entry of staleExemptions) {
    lines.push(`  ✗ [过期豁免] ${entry.signature}`);
    lines.push(`      ${entry.owner}：问题已消失或已不违规，请删除该豁免（${entry.reason}）`);
  }
  return lines.join('\n');
}

const isMainModule = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);

if (isMainModule) {
  const result = evaluateArchitecture();
  const asJson = process.argv.includes('--json');
  if (asJson) {
    console.log(JSON.stringify({ violations: result.violations, staleExemptions: result.staleExemptions }, null, 2));
  } else if (result.violations.length === 0 && result.staleExemptions.length === 0) {
    const edges = [...result.graph.values()].reduce((total, deps) => total + deps.size, 0);
    // 文案要如实反映核了多少：evaluateArchitecture 汇总 47 条判据，
    // 而下面这句只列举了 8 项——读日志的人会以为门禁只核这 8 项（ADR-ARCH-518）。
    // 列举的 8 项保留（它们是最容易出问题的），但要说明「等 N 条判据全部零违规」。
    const judgeCount = [...new Set(
      [...fs.readFileSync(path.join(ROOT, 'scripts', 'check-architecture.mjs'), 'utf8').matchAll(/export function (find\w+)/gu)].map((match) => match[1]),
    )].length + 1;
    console.log(`架构分层门禁通过：${judgeCount} 条判据全部零违规；${result.graph.size} 个模块、${edges} 条内部依赖，无跨层反向依赖、无依赖环；测试定位 0 处未锚定切片；环境变量、持久化文件、脚本索引、判据测试覆盖、PR 主路径接入与 memo 组件的语言订阅均与代码一致。`);
  } else {
    console.error('架构分层门禁失败：');
    console.error(formatReport(result));
  }
  process.exit(result.violations.length === 0 && result.staleExemptions.length === 0 ? 0 : 1);
}

export { ROOT, pathToFileURL };
