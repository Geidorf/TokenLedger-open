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
import { checks } from './run-checks.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

/**
 * 分层。依赖只允许从「上层」指向「下层」，同层之间允许互相依赖（UI 是一个宽带）。
 *
 * shell       src/App.tsx 与 src/main.tsx：应用装配，可以依赖任何层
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
export function collectSourceFiles(root = ROOT) {
  return listFiles(root, 'src', /\.tsx?$/u).filter(isSourceFile).map((file) => path.join(root, file));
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

/** 依赖环：返回每组互相依赖的成员路径（升序，便于稳定比较）。 */
export function findCycles(root, graph) {
  return graphCycles(graph, (file) => toRepoPath(root, file));
}

/** 任意「节点 → 依赖集合」图里互相可达的一组组节点；`label` 把节点变成报告里的名字。 */
function graphCycles(graph, label) {
  const order = new Map();
  const lowest = new Map();
  const stack = [];
  const groups = [];
  const visit = (node) => {
    order.set(node, order.size);
    lowest.set(node, order.get(node));
    stack.push(node);
    for (const dep of graph.get(node) ?? []) {
      if (!order.has(dep)) visit(dep);
      if (stack.includes(dep)) lowest.set(node, Math.min(lowest.get(node), lowest.get(dep)));
    }
    if (lowest.get(node) !== order.get(node)) return;
    const group = stack.splice(stack.indexOf(node));
    if (group.length > 1) groups.push(group.map(label).sort());
  };
  for (const node of graph.keys()) if (!order.has(node)) visit(node);
  return groups;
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
 * `scripts/` 里判据、编排、发布、迁移、一次性手工工具混在一起。没有索引时，
 * 「这个脚本还有用吗、谁在跑它」只能靠猜——而删错一个发布脚本的代价很高。
 * 权威索引在 `docs/architecture/scripts.md`，判据双向比对目录与索引表，
 * 表里同一个脚本也不许写两行。
 */
export const SCRIPT_DOC_PATH = 'docs/architecture/scripts.md';
export const SCRIPT_TABLE_HEADER = '| 脚本 | 作用 | 触发 |';

export function collectScriptNames(root = ROOT, readdir = fs.readdirSync) {
  let entries;
  try {
    entries = readdir(path.join(root, 'scripts'));
  } catch {
    return [];
  }
  return entries.filter((name) => name.endsWith('.mjs') && !name.startsWith('.')).sort();
}

/** 索引表第一列的脚本名，按行序返回（保留重复）；找不到表头返回 null。 */
export function documentedScriptNames(docText) {
  const lines = docText.split(/\r?\n/u);
  const header = lines.indexOf(SCRIPT_TABLE_HEADER);
  if (header < 0) return null;
  const names = [];
  for (const line of lines.slice(header + 2)) {
    if (!line.startsWith('|')) break;
    names.push(line.split('|')[1].trim().replace(/^`|`$/gu, ''));
  }
  return names;
}

export function findScriptDrift(root, readFile = (file) => fs.readFileSync(file, 'utf8')) {
  const onDisk = collectScriptNames(root);
  if (onDisk.length === 0) return [];
  const rows = documentedScriptNames(readFile(path.join(root, SCRIPT_DOC_PATH)));
  if (rows === null) {
    return [{ kind: 'scripts-doc-missing', signature: SCRIPT_DOC_PATH, detail: `索引缺少表头「${SCRIPT_TABLE_HEADER}」` }];
  }
  const documented = new Set(rows);
  const drift = [];
  for (const name of documented) {
    const count = rows.filter((row) => row === name).length;
    if (count > 1) {
      drift.push({ kind: 'script-duplicate', signature: name, detail: `${name} 在 ${SCRIPT_DOC_PATH} 的索引里写了 ${count} 行，请合并成一行` });
    }
  }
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
  const files = listFiles(root, 'docs', /\.md$/u);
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
 * 架构地图必须提到 `src-tauri/src/` 的每一个顶层模块。
 *
 * 这张图存在的意义是「下一个人知道有哪些模块可以直接用」。实测它漏了 **10 个**真实模块
 * （`usage_anomaly`、`period_report`、`budget::publish`、`routing_publish`、`peer_live`、
 * `query_snapshot`、`models_dev`、`project_index`、`autostart`、`peer_wire`）——建了共享模块却不
 * 登记，等于让它退回成某个人脑子里的知识。
 *
 * 排除 `main.rs`（启动壳）与 `*_tests.rs`（测试外迁的落点）：它们不是「可以拿来用的模块」。
 */
const ANDROID_MAIN = 'apps/android/app/src/main';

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

/** 目录下名字匹配的文件，返回仓库相对路径；目录不存在时为空。 */
function listFiles(root, relative, pattern) {
  let entries;
  try {
    entries = fs.readdirSync(path.join(root, relative), { withFileTypes: true });
  } catch {
    return [];
  }
  return entries.flatMap((entry) => {
    const next = `${relative}/${entry.name}`;
    if (entry.isDirectory()) return entry.name === 'node_modules' ? [] : listFiles(root, next, pattern);
    return pattern.test(entry.name) ? [next] : [];
  });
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
  /PREF(?:ERENCE)?S_NAME = "([a-z_]+)"/gu,
  /PREFS = "([a-z_]+)"/gu,
];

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
 * 资源文件里每一条要显示的文字。`<plurals>` 的每个数量各算一条，名字写成 `键#数量`，
 * 逐条核的判据（占位符、打包时丢字）就不用各自再认一遍 `<item>`。
 */
function androidTexts(content) {
  const texts = [...content.matchAll(/<string name="([\w.]+)"[^>]*>([\s\S]*?)<\/string>/gu)]
    .map(([, name, value]) => ({ name, value }));
  for (const [, key, items] of content.matchAll(/<plurals name="([\w.]+)"[^>]*>([\s\S]*?)<\/plurals>/gu)) {
    for (const [, quantity, value] of items.matchAll(/<item quantity="(\w+)">([\s\S]*?)<\/item>/gu)) {
      texts.push({ name: `${key}#${quantity}`, value });
    }
  }
  return texts;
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

export function findAndroidUnusedResourceDrift(root = ROOT, readFile = (file) => fs.readFileSync(file, 'utf8')) {
  const resRoot = path.join(root, 'apps', 'android', 'app', 'src', 'main', 'res');
  const text = listFiles(root, 'apps/android/app/src', /\.(kt|xml)$/u).map((file) => readFile(path.join(root, file))).join('\n');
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
      for (const [, kind, name] of content.matchAll(/<(string|plurals) name="([\w.]+)"/gu)) names.add(`${kind}/${name}`);
    }
  }
  for (const entry of names) {
    const [kind, name] = entry.replaceAll('.', '\\.').split('/');
    if (new RegExp(`(R\\.${kind}\\.${name}\\b|@${kind}/${name}\\b)`, 'u').test(text)) continue;
    drift.push({
      kind: 'android-string-unused',
      signature: entry,
      detail: `安卓字符串资源没人引用：${entry}`,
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
 * 核 `<string>` 与 `<plurals>`（与「安卓资源必须被引用」一致）；一边是 `<string>`、另一边是 `<plurals>`
 * 也算没成对，取法不同，运行时会找不到。`string-array` 一条都没有，写进来只会是没被测过的分支。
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
      for (const [, kind, name] of content.matchAll(/<(string|plurals) name="([\w.]+)"/gu)) {
        keys.add(kind === 'plurals' ? `plurals/${name}` : name);
      }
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
 *   `<plurals>` 的每个数量都和 `values/` 的 `other` 比：调用点传的是同一组实参。
 */
export function findAndroidStringPlaceholderDrift(root = ROOT, readFile = (file) => fs.readFileSync(file, 'utf8')) {
  const resRoot = path.join(root, 'apps', 'android', 'app', 'src', 'main', 'res');
  let folders = [];
  try {
    folders = ['values', ...fs.readdirSync(resRoot).filter((name) => /^values-[a-z]{2}(-r[A-Z]{2})?$/u.test(name))];
  } catch {
    return [];
  }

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
      for (const { name, value } of androidTexts(content)) entries.set(name, value);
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
      // 同一个参数在一句里用两次是合法的（英文「7/2026 · through 7/15」的月份），只比用到了哪几个。
      return { text: [...new Set(explicit)].sort().join(','), explicit, implicit, literalPercent: sawLiteralPercent };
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
      const source = base.get(key) ?? base.get(key.replace(/#\w+$/u, '#other')) ?? '';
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
 * 安卓字符串资源里**打包时会被 aapt2 去掉的字**：首尾的空白，和没转义的双引号（ADR-ARCH-254）。
 *
 * 规矩早就写下了，却没有东西拦：后来的英文译文里又有 18 条以空格开头或结尾，分句因此粘在一起，
 * 读成「120K effective tokens;Weekend: …」「12 data pointspoints」这样；另有 2 条在句中直接写 `"`，
 * 引号到了界面上就不见了。中文靠全角标点，看不出来，截图基线也几乎全是中文，所以得由门禁来看。
 *
 * 整句用双引号包着的，那对引号本来就是给 aapt2 看的：第一个字符是 `"`，首尾没有裸空白，天然通过。
 */
export function findAndroidStringLostCharacters(root = ROOT, readFile = (file) => fs.readFileSync(file, 'utf8')) {
  const resRoot = path.join(root, 'apps', 'android', 'app', 'src', 'main', 'res');
  let folders = [];
  try {
    folders = fs.readdirSync(resRoot).filter((name) => /^values(-[a-z]{2}(-r[A-Z]{2})?)?$/u.test(name));
  } catch {
    return [];
  }

  const drift = [];
  for (const folder of folders) {
    for (const file of fs.readdirSync(path.join(resRoot, folder)).filter((name) => name.endsWith('.xml')).sort()) {
      for (const { name, value } of androidTexts(readFile(path.join(resRoot, folder, file)))) {
        if (value !== value.trim()) {
          drift.push({
            kind: 'android-string-edge-space',
            signature: `${folder}:${name}`,
            detail: `安卓字符串 ${folder}/${name} 首尾有空白，打包时会被去掉，前后的词会粘在一起（整句加双引号，或去掉空白）`,
          });
        } else if (/(?<!\\)"/u.test(value.replace(/^"([\s\S]*)"$/u, '$1'))) {
          drift.push({
            kind: 'android-string-bare-quote',
            signature: `${folder}:${name}`,
            detail: `安卓字符串 ${folder}/${name} 里有没转义的双引号，打包时会被去掉（引文用 “ ”，真要写就用 \\"）`,
          });
        }
      }
    }
  }
  return drift;
}

/**
 * 带数目的句子（`<plurals>`）要写全这种语言分得清的数量，也不写用不到的。
 *
 * 英文分 `one` 与 `other`，漏了 `one` 界面上就是「1 devices」；中文名词不随数目变，只有 `other`，
 * 多写的 `one` 系统永远不会取，改文案时却会漏改，成了没人知道的死条目。
 */
const ANDROID_PLURAL_QUANTITIES = new Map([
  ['values', ['other']],
  ['values-en', ['one', 'other']],
]);

export function findAndroidPluralQuantityDrift(root = ROOT, readFile = (file) => fs.readFileSync(file, 'utf8')) {
  const resRoot = path.join(root, 'apps', 'android', 'app', 'src', 'main', 'res');
  const drift = [];
  for (const [folder, expected] of ANDROID_PLURAL_QUANTITIES) {
    let files = [];
    try {
      files = fs.readdirSync(path.join(resRoot, folder)).filter((name) => name.endsWith('.xml')).sort();
    } catch {
      continue;
    }
    for (const file of files) {
      const content = readFile(path.join(resRoot, folder, file));
      for (const [, key, items] of content.matchAll(/<plurals name="([\w.]+)"[^>]*>([\s\S]*?)<\/plurals>/gu)) {
        const actual = [...items.matchAll(/<item quantity="(\w+)"/gu)].map(([, quantity]) => quantity).sort();
        if (actual.join() === expected.join()) continue;
        drift.push({
          kind: 'android-plural-quantity',
          signature: `${folder}:${key}`,
          detail: `安卓带数目的句子 ${folder}/${key} 写了 [${actual.join('、')}]，这种语言要的是 [${expected.join('、')}]`,
        });
      }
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
  const files = listFiles(root, 'src', /\.(css|ts|tsx)$/u);
  if (files.length === 0) return [];

  let corpus = '';
  const cssTexts = [];
  for (const full of files) {
    const text = readFile(path.join(root, full));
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
  const skip = new Set(['docs/architecture/scripts.md', ...NPM_RUN_EXEMPT_DOCS]);
  const files = [...NPM_RUN_DOCS, ...listFiles(root, 'docs', /\.md$/u).filter((file) => !skip.has(file))];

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

export function findAndroidStateDrift(root = ROOT, readFile = (file) => fs.readFileSync(file, 'utf8')) {
  let doc;
  try {
    doc = readFile(path.join(root, 'docs', 'architecture', 'state-files.md'));
  } catch {
    return [];
  }
  const names = new Set();
  for (const file of listFiles(root, ANDROID_MAIN, /\.kt$/u)) {
    const text = readFile(path.join(root, file));
    for (const pattern of ANDROID_PREFS_PATTERNS) {
      for (const match of text.matchAll(pattern)) names.add(match[1]);
    }
  }
  const missing = [...names].filter((name) => !doc.includes(name)).sort();
  if (missing.length === 0) return [];
  return [{
    kind: 'android-state-undocumented',
    signature: 'android:state-files',
    detail: `这些安卓偏好文件没登记进 state-files.md：${missing.join('\u3001')}`,
  }];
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
  const mocked = mockedCommands(listFiles(root, 'src', /\.tsx?$/u).map((file) => readFile(path.join(root, file))));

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
  const read = (file) => readFile(path.join(root, file));
  const rustSources = listFiles(root, 'src-tauri/src', /\.rs$/u).map(read);
  const tsSources = listFiles(root, 'src', /\.tsx?$/u).map(read);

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
const RUST_TEST_MODULE = /^[ \t]*#\[cfg\((?:all\()?\s*test\b[^\]]*\]\s*(?:#\[(?:path\s*=\s*"(?<path>[^"]+)"|[^\]]*)\]\s*)*(?:pub(?:\([^)]*\))?\s+)?mod\s+(?<name>\w+)\s*;/gmu;
const RUST_TEST_ATTRIBUTE = /#\[cfg\((?:all\()?\s*test\b[^\]]*\]/gu;

/**
 * 「是不是测试文件」的判断函数，参数是相对 `src-tauri/src` 的路径。文件名看不出来的，
 * 看父模块里的声明：`#[cfg(test)] mod helper;` 指向的文件与它下面的目录都算。
 */
function rustTestFiles(root, readFile) {
  const source = path.join(root, 'src-tauri', 'src');
  const declared = [];
  for (const file of collectRustFiles(root)) {
    const relative = toRepoPath(source, file);
    const directory = /(?:^|\/)(?:mod|lib|main)\.rs$/u.test(relative) ? path.posix.dirname(relative) : relative.replace(/\.rs$/u, '');
    for (const { groups } of readFile(file).matchAll(RUST_TEST_MODULE)) {
      const target = groups.path ? path.posix.join(path.posix.dirname(relative), groups.path) : `${path.posix.join(directory, groups.name)}.rs`;
      declared.push(target, target.replace(/(?:\/mod)?\.rs$/u, '/'));
    }
  }
  return (relative) => RUST_TEST_FILE.test(relative)
    || declared.some((target) => (target.endsWith('/') ? relative.startsWith(target) : relative === target));
}

/** 从 `open` 处的左括号走到配对的右括号之后；没配上就到文末。 */
function closeBracket(text, open) {
  let depth = 0;
  for (let index = open; index < text.length; index += 1) {
    if ('([{'.includes(text[index])) depth += 1;
    else if (')]}'.includes(text[index]) && (depth -= 1) === 0) return index + 1;
  }
  return text.length;
}

/**
 * 把 `#[cfg(test)]` 管着的那一条（模块、函数、use、字段、语句）换成等长空白，任何缩进、任何嵌套都认。
 * `code` 必须已经去掉注释与字符串，括号才配得上；`text` 与它等长，是真正要清理的那份。
 */
function blankRustTests(text, code = text) {
  let out = '';
  let done = 0;
  for (const match of code.matchAll(RUST_TEST_ATTRIBUTE)) {
    if (match.index < done) continue;
    let end = match.index + match[0].length;
    for (let next; (next = /^\s*#\[/u.exec(code.slice(end, end + 400))); end = closeBracket(code, end + next[0].length - 1));
    const isUse = /^\s*(?:pub(?:\([^)]*\))?\s+)?use\b/u.test(code.slice(end, end + 80));
    const isItem = /^\s*(?:pub(?:\([^)]*\))?\s+)?(?:async|const|enum|extern|fn|impl|let|mod|static|struct|trait|type|unsafe|macro_rules)\b/u.test(code.slice(end, end + 80));
    while (end < code.length) {
      const char = code[end];
      if (')]}'.includes(char)) break;
      if ('([{'.includes(char)) {
        end = closeBracket(code, end);
        if (char === '{' && !isUse) break;
        continue;
      }
      end += 1;
      if (char === ';' || (char === ',' && !isUse && !isItem)) break;
    }
    out += text.slice(done, match.index) + text.slice(match.index, end).replace(/[^\n]/g, ' ');
    done = end;
  }
  return out + text.slice(done);
}

/** 生产代码的 Rust 文件：路径相对 `src-tauri/src`，注释、字符串与测试已去掉；`raw` 只去了注释。 */
export function rustProductionSources(root, readFile) {
  const source = path.join(root, 'src-tauri', 'src');
  const isTestFile = rustTestFiles(root, readFile);
  return collectRustFiles(root)
    .map((file) => ({ file, relative: path.relative(source, file).split(path.sep).join('/') }))
    .filter(({ relative }) => !relative.startsWith('..') && !isTestFile(relative))
    .map(({ file, relative }) => {
      const original = readFile(file);
      const code = maskSource(original, 'rs', { strings: true });
      return { relative, text: blankRustTests(code), raw: blankRustTests(maskSource(original, 'rs'), code) };
    });
}

/** `a::{b, c::{self, d as e}}` 展开成一条条 `{ path, name }`；`name` 是引入后在本模块里的叫法。 */
function rustUseEntries(tree) {
  const open = tree.indexOf('{');
  if (open < 0) {
    const [full, alias] = tree.split(/\bas\b/u);
    const segments = full.split('::').map((part) => part.trim());
    if (segments.length > 1 && segments.at(-1) === 'self') segments.pop();
    return segments.at(-1) ? [{ path: segments, name: alias?.trim() ?? segments.at(-1) }] : [];
  }
  const entries = [];
  let depth = 0;
  let item = '';
  for (const char of `${tree.slice(open + 1, tree.lastIndexOf('}'))},`) {
    if (char === ',' && depth === 0) {
      if (item.trim()) entries.push(...rustUseEntries(tree.slice(0, open) + item.trim()));
      item = '';
      continue;
    }
    if (char === '{') depth += 1;
    if (char === '}') depth -= 1;
    item += char;
  }
  return entries;
}

const RUST_TOKENS = new RegExp([
  String.raw`\bmod\s+(?<inline>\w+)\s*\{`,
  String.raw`(?<usePub>\bpub(?:\([^)]*\))?\s+)?\buse\s+(?<use>[^;]+);`,
  String.raw`(?<itemPub>\bpub(?:\([^)]*\))?\s+)?\b(?:(?:const|async|unsafe|extern(?:\s+"[^"]*")?)\s+)*(?:fn|struct|enum|trait|type|union|const|static(?:\s+mut)?)\s+(?<item>\w+)`,
  String.raw`(?<![\w:.])(?<path>\w+(?:\s*::\s*\w+)*)(?<call>\s*\()?`,
  String.raw`(?<brace>[{}])`,
].join('|'), 'gu');

/**
 * 每个生产文件引用了哪些模块：`[{ module, refs }]`，`refs` 是从 crate 根算起的路径。
 *
 * 同一个引用有很多写法——`crate::a`、按深度数的 `super::`、`self::`、分组导入、表达式里的全路径、
 * `use super::*` 之后的裸名字——只认其中几种，换个写法就绕过了门禁，所以先统一还原成绝对路径。
 * 目标模块由真实文件位置、`#[path]` 与行内 `mod x { … }` 共同决定。
 */
function rustReferences(root, readFile) {
  const files = rustProductionSources(root, readFile);
  const relocated = new Map();
  const moduleOf = (relative) => relocated.get(relative)
    ?? (/^(?:lib|main)\.rs$|^bin\//u.test(relative) ? [] : relative.replace(/(?:\/mod)?\.rs$/u, '').split('/'));
  for (const { relative, raw } of files) {
    for (const [, target, name] of raw.matchAll(/#\[path\s*=\s*"([^"]+)"\]\s*(?:#\[[^\]]*\]\s*)*(?:pub(?:\([^)]*\))?\s+)?mod\s+(\w+)\s*;/gu)) {
      relocated.set(path.posix.join(path.posix.dirname(relative), target), [...moduleOf(relative), name]);
    }
  }
  const modules = new Map();
  const moduleAt = (segments) => {
    const key = segments.join('::');
    if (!modules.has(key)) modules.set(key, { items: new Map(), uses: new Map(), globs: [] });
    return modules.get(key);
  };
  const found = files.map(({ relative, text }) => {
    const module = moduleOf(relative);
    const names = [];
    const scopes = [{ scope: module, depth: 0 }];
    let depth = 0;
    moduleAt(module);
    for (const { groups } of text.matchAll(RUST_TOKENS)) {
      const { scope } = scopes.at(-1);
      if (groups.brace === '{') depth += 1;
      else if (groups.brace === '}') {
        depth -= 1;
        if (scopes.length > 1 && depth < scopes.at(-1).depth) scopes.pop();
      } else if (groups.inline) {
        depth += 1;
        scopes.push({ scope: [...scope, groups.inline], depth });
        moduleAt([...scope, groups.inline]);
      } else if (groups.use) {
        for (const entry of rustUseEntries(groups.use)) {
          const isGlob = entry.path.at(-1) === '*';
          const target = { scope, path: isGlob ? entry.path.slice(0, -1) : entry.path, isPub: groups.usePub !== undefined };
          if (isGlob) moduleAt(scope).globs.push(target);
          else moduleAt(scope).uses.set(entry.name, target);
          names.push({ ...target, imported: true });
        }
      } else if (groups.item) {
        const { items } = moduleAt(scope);
        items.set(groups.item, items.get(groups.item) || groups.itemPub !== undefined);
      }
      else if (groups.path) {
        const segments = groups.path.split('::').map((part) => part.trim());
        // 单独一个小写名字多半是变量；跟着括号的才可能是函数，大写开头的是类型或常量。
        if (segments.length > 1 || groups.call || /^[A-Z]/u.test(segments[0])) names.push({ scope, path: segments });
      }
    }
    return { relative, module, names };
  });

  /** 名字在模块里指向哪条绝对路径；找不到返回 null。`viewer` 是从外面看进来的模块：私有的名字只有它自己和下级看得见。 */
  const lookup = (scope, name, seen = new Set(), viewer = scope) => {
    const inside = viewer.slice(0, scope.length).join('::') === scope.join('::');
    const key = scope.join('::');
    if (seen.has(`${key} ${name}`)) return null;
    seen.add(`${key} ${name}`);
    const own = [...scope, name];
    if (modules.has(own.join('::'))) return own;
    const table = modules.get(key);
    if (!table) return null;
    if (inside ? table.items.has(name) : table.items.get(name)) return own;
    const used = table.uses.get(name);
    if (used && (inside || used.isPub)) return absolute(used, seen);
    for (const glob of table.globs) {
      if (!inside && !glob.isPub) continue;
      const base = absolute(glob, seen);
      const hit = base && lookup(base, name, seen, scope);
      if (hit) return hit;
    }
    return null;
  };
  const absolute = ({ scope, path: segments }, seen = new Set()) => {
    let at = scope;
    let index = 0;
    if (segments[0] === 'crate') { at = []; index = 1; }
    else if (segments[0] === 'self') index = 1;
    else if (segments[0] !== 'super') {
      const base = segments[0] && lookup(scope, segments[0], seen);
      return base ? [...base, ...segments.slice(1)] : null;
    }
    for (; segments[index] === 'super'; index += 1) at = at.slice(0, -1);
    return [...at, ...segments.slice(index)];
  };
  /** 转发链走到底：`super::Reading` 其实由哪个模块定义。 */
  const owner = (target, module) => {
    let at = [];
    let steps = 0;
    for (let index = 0; index < target.length; index += 1) {
      const next = lookup(at, target[index], new Set(), module);
      if (!next || (steps += 1) > 50) return at;
      if (next.join('::') === [...at, target[index]].join('::')) {
        if (!modules.has(next.join('::'))) return at;
        at = next;
      } else {
        target = [...next, ...target.slice(index + 1)];
        at = [];
        index = -1;
      }
    }
    return at;
  };
  return {
    lib: modules.get('') ?? { items: new Map() },
    files: found.map(({ relative, module, names }) => {
      const refs = new Map();
      for (const name of names) {
        const target = absolute(name);
        if (target?.length) refs.set(target.join('::'), target);
      }
      return { relative, module, refs: [...refs.values()].map((target) => ({ target, owner: owner(target, module) })) };
    }),
  };
}

/** Rust 顶层模块之间的依赖图：节点是 `src-tauri/src` 下的一级模块，根文件记作 `lib`。 */
export function rustModuleGraph(root = ROOT, readFile = (file) => fs.readFileSync(file, 'utf8')) {
  const { files, lib } = rustReferences(root, readFile);
  const graph = new Map(files.map(({ module }) => [module[0] ?? 'lib', new Set()]));
  for (const { module, refs } of files) {
    const from = module[0] ?? 'lib';
    for (const { target: [name], owner: [origin] } of refs) {
      if (name === from) continue;
      if (graph.has(name)) graph.get(from).add(name);
      // `crate::函数()` 是在反过来依赖根文件：根只负责组装，谁都不该依赖它。
      else if (from !== 'lib' && lib.items.has(name)) graph.get(from).add('lib');
      // `crate::AppSettings` 只是借根文件的 `use settings::AppSettings` 转一道，依赖的其实是 settings。
      else if (origin !== from && graph.has(origin)) graph.get(from).add(origin);
    }
  }
  return graph;
}

/**
 * 同一个顶层目录里子模块互相依赖的存量：已经清零，不许再加。
 *
 * 目录里的兄弟文件成环比顶层成环轻，但一样会让「只改这个文件」变成「这几个一起改」。经 `use super::*`
 * 或父模块转发拿到的名字会追到真正定义它的文件，所以转发藏不住依赖。
 */
export const KNOWN_RUST_SUBMODULE_CYCLES = [];

export function findRustSubmoduleCycles(
  root = ROOT,
  known = KNOWN_RUST_SUBMODULE_CYCLES,
  readFile = (file) => fs.readFileSync(file, 'utf8'),
) {
  if (!fs.existsSync(path.join(root, 'src-tauri', 'src'))) return [];
  const files = rustReferences(root, readFile).files.filter(({ module }) => module.length > 1);
  const nodeOf = (segments) => segments.slice(0, 2).join('::');
  const graph = new Map(files.map(({ module }) => [nodeOf(module), new Set()]));
  for (const { module, refs } of files) {
    const from = nodeOf(module);
    // 写在代码里的那个模块与真正定义它的模块都算：转发不能藏住依赖。
    for (const to of refs.flatMap(({ target, owner }) => [nodeOf(target), nodeOf(owner)])) {
      if (to !== from && to.startsWith(`${module[0]}::`) && graph.has(to)) graph.get(from).add(to);
    }
  }
  const cycles = graphCycles(graph, (name) => name);
  const drift = cycles
    .filter((members) => !known.some((group) => members.every((name) => group.includes(name))))
    .map((members) => ({
      kind: 'rust-submodule-cycle',
      signature: `rust-submodule-cycle:${members.join(' -> ')}`,
      detail: `子模块互相依赖：${members.join('、')}；把共用的类型或函数放进其中较低的一个，或单独成文件`,
    }));
  for (const signature of known.map((members) => members.join(' -> '))) {
    if (cycles.some((members) => members.join(' -> ') === signature)) continue;
    drift.push({
      kind: 'rust-submodule-cycle-stale',
      signature: `rust-submodule-cycle:${signature}`,
      detail: '这组环已经变小或消失，请同步 KNOWN_RUST_SUBMODULE_CYCLES',
    });
  }
  return drift;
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

const KOTLIN_BASE = 'com.jeidorf.tokenledger.mobile';
const KOTLIN_ENTRY = 'MainActivity';
/** 顶层声明的名字：本仓库的顶层声明都顶格写，`fun <T> Receiver.name(` 取最后一段。 */
const KOTLIN_DECLARATION = /^(?:@[\w.]+(?:\([^)\n]*\))?\s+)*(?:(?:public|internal|private|data|sealed|enum|abstract|open|value|annotation|inline|const|suspend|operator|infix|tailrec|fun|lateinit)\s+)*(?:(?:class|object|interface|typealias)\s+(\w+)|(?:val|var|fun)\s+(?:<[^>\n]*>\s*)?(?:[\w<>?, *]+\.)*(\w+))/gmu;

/**
 * 安卓包之间的依赖图，覆盖整个 main 源码树。节点是 package 声明的包，根包记作 `(root)`，`MainActivity.kt` 单独一个节点。
 *
 * 边来自 import 与写全名的引用，归到真正声明这个名字的那个包；同包互用不需要 import，
 * 所以入口与根包其它文件之间按名字找。清单里登记的组件只被当成跳转目标
 * （`X::class`、`actionStartActivity<X>`）时不算依赖：那是告诉系统打开哪一页。
 */
export function androidPackageGraph(root = ROOT, readFile = (file) => fs.readFileSync(file, 'utf8')) {
  const files = ['java', 'kotlin'].flatMap((sources) => listFiles(root, `${ANDROID_MAIN}/${sources}`, /\.kt$/u)).map((file) => {
    const code = maskSource(readFile(path.join(root, file)), 'kt', { strings: true });
    // 包名以 package 声明为准：Kotlin 不要求它与目录一致，按目录猜会把文件算到别的包里。
    const declared = /^package\s+([\w.]+)/mu.exec(code)?.[1] ?? '';
    const pkg = declared === KOTLIN_BASE ? '' : declared.replace(`${KOTLIN_BASE}.`, '');
    const name = path.posix.basename(file);
    return {
      pkg,
      node: pkg === '' && name === `${KOTLIN_ENTRY}.kt` ? KOTLIN_ENTRY : pkg || '(root)',
      code: code.replace(/^package .*$/mu, ''),
      names: new Set([...code.matchAll(KOTLIN_DECLARATION)].map((match) => match[1] ?? match[2])),
    };
  });
  const owners = new Map();
  for (const { pkg, node, names } of files) {
    if (!owners.has(pkg)) owners.set(pkg, new Map());
    for (const name of names) owners.get(pkg).set(name, node);
  }
  let manifest = '';
  try {
    manifest = readFile(path.join(root, ANDROID_MAIN, 'AndroidManifest.xml'));
  } catch {
    // 夹具可以没有清单：那就没有跳转目标。
  }
  const components = new Set([...manifest.matchAll(/android:name="\.(?:\w+\.)*(\w+)"/gu)].map((match) => match[1]));
  const onlyLaunched = (code, name) => {
    const body = code.replace(/^import .*$/gmu, '').replace(new RegExp(`\\b${name}::class\\b|\\bactionStartActivity<${name}>`, 'gu'), '');
    return components.has(name) && !new RegExp(`\\b${name}\\b`, 'u').test(body);
  };

  const graph = new Map(files.map(({ node }) => [node, new Set()]));
  const link = (from, name, to, code) => {
    if (to !== undefined && to !== from && !onlyLaunched(code, name)) graph.get(from).add(to);
  };
  const reference = new RegExp(`\\b${KOTLIN_BASE.replaceAll('.', '\\.')}((?:\\.\\w+)+)(\\.\\*)?`, 'gu');
  for (const { node, pkg, code, names } of files) {
    for (const [, tail, star] of code.matchAll(reference)) {
      const parts = tail.slice(1).split('.');
      if (parts[0] === 'R' || parts[0] === 'BuildConfig') continue;
      if (star && owners.has(parts.join('.'))) {
        if (parts.join('.') !== node) graph.get(node).add(parts.join('.'));
        continue;
      }
      for (let depth = parts.length - 1; depth >= 0; depth -= 1) {
        const owner = owners.get(parts.slice(0, depth).join('.'))?.get(parts[depth]);
        if (owner === undefined) continue;
        link(node, parts[depth], owner, code);
        break;
      }
    }
    if (pkg !== '') continue;
    for (const name of new Set(code.match(/\b[A-Za-z_]\w*\b/gu))) {
      if (!names.has(name)) link(node, name, owners.get('').get(name), code);
    }
  }
  return graph;
}

/**
 * 安卓包之间不得成环，根包不得依赖任何子包（ADR-ARCH-569）。
 *
 * 根包放契约、领域逻辑与存储，界面、小组件、壁纸、编排层都依赖它；它一旦反过来用其中任何一个，
 * 所有包就连成一片，改一页会牵动全部。
 */
export function findAndroidPackageCycles(root = ROOT, readFile = (file) => fs.readFileSync(file, 'utf8')) {
  const graph = androidPackageGraph(root, readFile);
  const drift = [...graph.get('(root)') ?? []].map((dep) => ({
    kind: 'android-root-dependency',
    signature: `android-root -> ${dep}`,
    detail: `根包反过来依赖 ${dep}：把共用的部分留在根包，或把用到它的代码搬进 ${dep}`,
  }));
  graph.get('(root)')?.clear();
  for (const members of graphCycles(graph, (name) => name)) {
    drift.push({
      kind: 'android-package-cycle',
      signature: `android-cycle:${members.join(' -> ')}`,
      detail: `安卓包互相依赖：${members.join('、')}；共用的控件放 ui/controls 或 ui/foundation，共用的数据与规则放根包`,
    });
  }
  return drift;
}

/** 带引号的整段记号：`${…}` 里的代码要继续看，所以字符串不能只靠一条正则跳过。 */
const STRING_QUOTES = { rs: ['"'], kt: ['"""', '"'], js: ['`', '"', "'"] };
const CHAR_LITERAL = /'(?:\\'|\\[^'\n]+|[^'\\\n])'/y;
const RUST_RAW_STRING = /b?r(#*)"[\s\S]*?"\1/y;
const REGEX_LITERAL = /\/(?![*/])(?:\\.|\[(?:\\.|[^\]\\\n])*\]|[^/\\\n[])+\//y;

/**
 * 把注释（以及可选的字符串内容）换成等长空白：行号不变，剩下的才是「真的写了」的代码。
 * 字符串模板 `${…}` 里的代码保留。
 */
export function maskSource(text, language, { strings = false } = {}) {
  const lang = language in STRING_QUOTES ? language : 'js';
  const quotes = STRING_QUOTES[lang];
  let out = '';
  let index = 0;
  const blank = (length) => {
    out += text.slice(index, index + length).replace(/[^\n]/g, ' ');
    index += length;
  };
  const keep = (length) => {
    out += text.slice(index, index + length);
    index += length;
  };
  const sticky = (pattern) => {
    pattern.lastIndex = index;
    return pattern.exec(text)?.[0].length ?? 0;
  };
  const content = strings ? blank : keep;
  const string = (quote) => {
    keep(quote.length);
    const template = lang === 'kt' || quote === '`';
    const oneLine = lang !== 'rs' && quote !== '"""' && quote !== '`';
    while (index < text.length && !text.startsWith(quote, index)) {
      if (text[index] === '\\' && quote !== '"""') content(2);
      else if (template && text.startsWith('${', index)) {
        keep(2);
        code(true);
      } else if (oneLine && text[index] === '\n') return;
      else content(1);
    }
    keep(quote.length);
  };
  const code = (nested) => {
    let depth = 0;
    while (index < text.length) {
      const char = text[index];
      if (text.startsWith('//', index)) {
        const end = text.indexOf('\n', index);
        blank((end < 0 ? text.length : end) - index);
        continue;
      }
      if (text.startsWith('/*', index)) {
        const end = text.indexOf('*/', index + 2);
        blank((end < 0 ? text.length : end + 2) - index);
        continue;
      }
      if (lang === 'rs' && (char === 'r' || char === 'b') && !/\w/u.test(text[index - 1] ?? '')) {
        const raw = sticky(RUST_RAW_STRING);
        if (raw) { content(raw); continue; }
      }
      if (char === "'" && !quotes.includes("'")) {
        const literal = sticky(CHAR_LITERAL);
        if (literal) { content(literal); continue; }
      }
      if (char === '/' && quotes.includes('`') && /(?:[(,=:[!&|?{;]|=>|return)\s*$/u.test(out.slice(-12))) {
        const regex = sticky(REGEX_LITERAL);
        if (regex) { content(regex); continue; }
      }
      const quote = quotes.find((candidate) => text.startsWith(candidate, index));
      if (quote) { string(quote); continue; }
      if (char === '{') depth += 1;
      if (char === '}') {
        if (nested && depth === 0) { keep(1); return; }
        depth -= 1;
      }
      keep(1);
    }
  };
  code(false);
  return out;
}

const RUST = 'src-tauri/src/';
const KOTLIN = `${ANDROID_MAIN}/java/com/jeidorf/tokenledger/mobile/`;
const RUST_CLOUD = /^src-tauri\/src\/(?:cloud_|quota_sync\/|usage_dimensions_publish\/|routing_publish|budget\/publish\.rs|wallpaper_update\/)/u;

/**
 * 「这种写法只许出现在这几个文件里」：一条规则一行，全部走同一个判定。
 *
 * - `scope`：受约束的文件（仓库相对路径）；测试文件不算，除非 `tests: true`。
 * - `allowed`：可以这样写的文件。里面的文件不再这样写时同样报错，名单不会腐烂。
 * - `code: true`：字符串里出现也不算，只看代码。注释永远不算。
 * - `unless`：同一个文件里出现它就放行。
 * - `max`：存量棘轮。总数多了报错；少了也报，提醒把上限降下来。
 * - `use`：该改用什么。
 */
export const PLACEMENT_RULES = [
  {
    id: 'rust-byte-hex', scope: /^src-tauri\/src\//u, pattern: /:02[xX]\}/gu, allowed: [],
    use: '字节转十六进制用 stable_hash::hex / sha256_hex：大小写与位宽进了落盘与上云的标识，只能有一份',
  },
  {
    // legacy_restore 锁的是旧版程序自己的数据库文件，不是我们的状态锁。
    id: 'rust-exclusive-lock', scope: /^src-tauri\/src\//u, pattern: /BEGIN EXCLUSIVE/gu,
    allowed: [`${RUST}cross_process_lock.rs`, `${RUST}gateway/legacy_restore/mod.rs`],
    use: '跨进程互斥用 cross_process_lock',
  },
  {
    id: 'rust-fixed-temp-name', scope: /^src-tauri\/src\//u, allowed: [],
    pattern: /with_extension\(\s*&?(?:format!\(\s*)?"[^"]*tmp|\b(?:join|with_file_name)\(\s*"[^"{]*\.tmp"/gu,
    use: '固定的临时文件名会被并行写入互相覆盖；原子写用 private_app_data::write_atomic',
  },
  {
    id: 'rust-unbounded-body', scope: /^src-tauri\/src\//u, pattern: /\.chunk\(\)/gu, code: true,
    allowed: [`${RUST}bounded_http.rs`, `${RUST}alert_webhook/mod.rs`],
    use: '读 HTTP 响应体用 bounded_http::read_body（告警投递只读到够判断为止，是另一种语义）',
  },
  {
    // 存量都在云端请求里，响应来自用户自己的项目；改成有上限的读法后把 max 一起降下来。
    id: 'rust-unbounded-read', scope: /^src-tauri\/src\//u, code: true, allowed: [], max: 9,
    pattern: /\.(?:text|json|bytes)(?:::<[^()]*>)?\(\)\s*\.await/gu,
    use: '读 HTTP 响应体用 bounded_http::read_body，再自己解析：对端回多大就占多少内存',
  },
  {
    id: 'rust-budget-routing', scope: /^src-tauri\/src\/budget(?:\/|\.rs$)/u, pattern: /\brouting_publish\b/gu, code: true, allowed: [],
    use: '预算与路由是两份独立的云端契约，各自算设备标识；真正共用的部分放 cloud_rpc',
  },
  {
    id: 'rust-scan-tool-switch', scope: /^src-tauri\/src\/scanner\/runner\.rs$/u, pattern: /is_tool_enabled\(\s*"/gu, allowed: [],
    use: '扫描哪些工具由 scanner/catalog.rs 的目录决定，runner 只遍历',
  },
  {
    id: 'rust-pricing-tool-list', scope: /^src-tauri\/src\/pricing\//u, pattern: /tool IN \('/gu, allowed: [],
    use: '工具名单从 scanner/catalog.rs 取，不在 SQL 里再列一遍',
  },
  {
    id: 'rust-quota-provider-arm', scope: /^src-tauri\/src\//u, code: true, allowed: [],
    pattern: /\b(?:CODEX|CLAUDE|ANTIGRAVITY)_PROVIDER_ID\s*(?:\|[^=;{}]*)?=>/gu,
    use: '本机额度来源的差异写进 quota/local_providers.rs 的描述表，不按编号分支',
  },
  {
    id: 'rust-glob-reexport', scope: /^src-tauri\/src\//u, code: true, allowed: [],
    pattern: /\bpub(?:\([^)]*\))?\s+use\s[^;]*\*/gu,
    use: '写出具体名字：通配转发看不出谁在用，也挡住未使用检查',
  },
  {
    // HTTP 客户端的超时、不跟随重定向、密钥头只有一份：重定向会把密钥带到别的主机。
    id: 'rust-cloud-client', scope: RUST_CLOUD, pattern: /(?<!\w)Client::(?:builder|new)\(/gu, code: true,
    allowed: [`${RUST}cloud_session/http.rs`],
    use: '云端请求用 cloud_session/http.rs 的客户端',
  },
  {
    // cloud_board.rs 还在自己拼请求头，改成共用请求头后从这里删掉。
    id: 'rust-cloud-apikey', scope: RUST_CLOUD, pattern: /"apikey"/gu,
    allowed: ['http', 'auth_http', 'refresh'].map((name) => `${RUST}cloud_session/${name}.rs`),
    use: '带密钥的云端请求用 cloud_session/http.rs 组装请求头',
  },
  {
    // 手里已经有设置的调用方可以直接 DayStart::from_hour(cfg.day_rollover_hour)，不必再读一次文件。
    id: 'rust-day-rollover', scope: /^src-tauri\/src\//u, pattern: /(?<!\bDayStart::from_hour\([\w.\s]*)\bday_rollover_hour\b/gu, code: true,
    allowed: [`${RUST}settings.rs`, `${RUST}usage/day_start.rs`, `${RUST}cloud_stats/cached.rs`],
    use: '「一天从几点开始」用 usage/day_start.rs 的 DayStart，不直接读设置',
  },
  {
    id: 'rust-wallpaper-ledger', scope: /^src-tauri\/src\/wallpaper(?:_update)?\//u, pattern: /\bFROM\s+token_logs\b/giu, allowed: [],
    use: '壁纸与看板读同一份统计查询，不自己写 SQL',
  },
  {
    id: 'rust-week-start', scope: /^src-tauri\/src\/(?:usage\/|budget)/u, pattern: /\bnum_days_from_monday\b/gu, code: true,
    allowed: [`${RUST}usage/day_start.rs`, `${RUST}usage/stats_rows.rs`],
    use: '自然周的起点用 usage/day_start.rs',
  },
  {
    id: 'rust-ignored-random', scope: /^src-tauri\/src\//u, pattern: /\blet _ = getrandom\b/gu, code: true, allowed: [],
    use: '随机数取失败必须报错：忽略它会得到全零的盐或编号',
  },
  {
    id: 'rust-gateway-bearer', scope: /^src-tauri\/src\/gateway\//u, pattern: /\bbearer_auth\(/gu, code: true,
    allowed: [`${RUST}gateway/protocol.rs`],
    use: '上游认证头由 gateway/protocol.rs 按协议加',
  },
  {
    id: 'rust-gateway-sse-limit', scope: /^src-tauri\/src\/gateway\//u, pattern: /\bconst MAX_SSE_/gu, code: true,
    allowed: [`${RUST}gateway/sse.rs`],
    use: '流式解析与大小上限用 gateway/sse.rs',
  },
  {
    id: 'rust-commands-storage', scope: /^src-tauri\/src\/commands\//u, pattern: /\brusqlite\b|\bconn\.|\bquota_\w+_enabled\b/gu, code: true, allowed: [],
    use: '命令层只收参数、调领域模块；查库与额度开关放进拥有它的模块',
  },
  {
    id: 'rust-lib-tray', scope: /^src-tauri\/src\/lib\.rs$/u, pattern: /\b(?:TrayIconBuilder|MenuItemBuilder|TrayIconEvent)\b/gu, code: true, allowed: [],
    use: '根文件只装配；托盘图标与菜单在 tray.rs',
  },
  {
    id: 'ts-quota-provider-id', scope: /^src\/.*\.tsx?$/u, pattern: /['"`](?:openai-codex-local|anthropic-claude-consumer|google-antigravity-consumer)['"`]/gu,
    allowed: ['src/utils/quotaProviders.ts', 'src/devMockTauri.ts', 'src/components/settings/QuotaSection.tsx'],
    use: '内置额度来源从 utils/quotaProviders.ts 的表里取',
  },
  {
    id: 'ts-company-quota-prefix', scope: /^src\/.*\.tsx?$/u, pattern: /company-openapi-/gu,
    allowed: ['src/utils/quotaProviders.ts', 'src/devMockTauri.ts'],
    use: '公司额度来源的编号用 utils/quotaProviders.ts 判断',
  },
  {
    id: 'ts-legacy-switch', scope: /^src\/.*\.(?:tsx?|css)$/u, pattern: /\bmw-switch\b/gu, allowed: [],
    use: '开关用共享组件；这是已删除的旧样式',
  },
  {
    id: 'android-appearance-prefs', scope: /^apps\/android\/app\/src\/main\/.*\.kt$/u, pattern: /"tokenledger_appearance"/gu,
    allowed: [`${KOTLIN}AppearanceStore.kt`],
    use: '外观与动态取色偏好用 AppearanceStore 读写',
  },
  {
    // 信封是落盘格式，两份实现漂开就有一半缓存读不出来。SessionStore 的会话信封不同（两个键、不绑 AAD），见 ADR-ARCH-205。
    id: 'android-cipher', scope: /^apps\/android\/app\/src\/main\/.*\.kt$/u, pattern: /Cipher\.getInstance/gu, code: true,
    allowed: [`${KOTLIN}AesGcmPreferenceCipher.kt`, `${KOTLIN}SessionStore.kt`],
    use: '加密偏好用 AesGcmPreferenceCipher',
  },
  {
    // 只拦赋值，读取不算（ADR-ARCH-443）。
    id: 'android-system-bars', scope: /^apps\/android\/app\/src\/main\/.*\.kt$/u, code: true,
    pattern: /isAppearanceLight(?:Status|Navigation)Bars\s*=(?!=)/gu,
    allowed: [`${KOTLIN}ui/foundation/LedgerMaterialTheme.kt`],
    use: '系统栏图标深浅用 SystemBarsForAppearance，与主题同批生效',
  },
  {
    id: 'android-direct-table', scope: /^apps\/android\/app\/src\/main\/.*\.kt$/u, pattern: /"\/rest\/v1\/(?!rpc\b)/gu, allowed: [],
    use: '安卓是只读看板，只走 /rest/v1/rpc，不直连表',
  },
  {
    id: 'ts-reduced-motion', scope: /^src\/.*\.tsx?$/u, pattern: /prefers-reduced-motion/gu,
    allowed: ['src/utils/motion.ts', 'src/hooks/useCountUp.ts', 'src/features/gateway/RoutingStage.tsx'],
    use: '「减少动态效果」用 utils/motion.ts 判断',
  },
  {
    // useBehaviorAnalysis 要等监听就绪再发请求；LiveWallpaperView 的窗口自己管重连；devMock 是 listen 的实现方。
    id: 'ts-bare-listen', scope: /^src\/(?!(?:.*\/)?devMock).*\.tsx?$/u, code: true,
    pattern: /(?<![.\w])listen\s*(?:<[^()]*>)?\(/gu, unless: /\buseNativeEvents\(/u,
    allowed: ['src/hooks/useBehaviorAnalysis.ts', 'src/components/LiveWallpaperView.tsx'],
    use: '订阅原生事件用 useNativeEvents：卸载早于 listen 返回时它会补上退订',
  },
  {
    // 文件里别处用了 useNativeEvents 也拦：这几种写法都没有把 listen 的结果交回去，退订只能自己管。
    id: 'ts-detached-listen', scope: /^src\/(?!(?:.*\/)?devMock).*\.tsx?$/u, code: true,
    pattern: /(?:\b(?:void|await)\s+|[;{}]\s*|=\s*)listen\s*(?:<[^()]*>)?\(/gu,
    allowed: ['src/hooks/useBehaviorAnalysis.ts', 'src/components/LiveWallpaperView.tsx'],
    use: '写成 useNativeEvents(() => listen(…), [])，由它退订',
  },
  {
    // String() 用在键、日志、拼接上没问题，只拦直接显示给用户的 setter。
    id: 'ts-raw-error-text', scope: /^src\/.*\.tsx?$/u, pattern: /\bset\w*(?:Error|Message|Note)\(\s*String\(/gu, code: true,
    allowed: [],
    use: '用 utils/errorText 的 userFacingErrorText / errorText / causeText：直接转文本会显示 [object Object]，英文界面也会露出中文原文',
  },
  {
    id: 'ts-cjk-separator', scope: /^src\/(?!i18n\/).*\.tsx?$/u, pattern: /\.join\(\s*['"`][、，；]['"`]\s*\)/gu,
    allowed: [],
    use: '分隔符走词表（如 shareCard.listSeparator）：英文界面不该出现中文标点',
  },
  {
    // 诊断精度给网关请求日志，用户精度给其余页面；两种都要，只是不能用错地方。
    id: 'ts-latency-diagnostic', scope: /^src\/(?!features\/gateway\/).*\.tsx?$/u, pattern: /\bformatLatencyDetailed\b/gu, code: true,
    allowed: ['src/utils/format.ts'],
    use: '网关请求日志以外用 formatLatency',
  },
  {
    id: 'ts-latency-user', scope: /^src\/features\/gateway\/.*\.tsx?$/u, pattern: /\bformatLatency\(/gu, code: true, allowed: [],
    use: '网关请求日志用 formatLatencyDetailed，排查要看得出差别',
  },
  {
    // indexOf 找不到返回 -1，slice 会把它当成「倒数第一个字符」，断言于是对着空串或整份文件假通过。
    id: 'test-unanchored-slice', scope: /^(?:tests|src)\/.*\.test\.(?:mjs|js|tsx?)$/u, tests: true, code: true, allowed: [],
    pattern: /\.slice\(\s*[A-Za-z_$][\w.$]*\.indexOf\(/gu,
    use: '先断言锚点存在，用 anchorIndex / between',
  },
  {
    id: 'contract-reads-tests', scope: /^tests\/frontend-contracts\.test\.mjs$/u, tests: true, allowed: [],
    pattern: /['"`][^'"`\n]*\w\.test\.tsx?['"`]/gu,
    use: '契约测试核产品代码；断言别的测试怎么写，等于没有测到行为',
  },
  {
    id: 'rust-short-number', scope: /^src-tauri\/src\//u, pattern: /(?:"|\})[KMB]"/gu,
    allowed: [`${RUST}number_format.rs`],
    use: '带 K / M / B 的数字用 number_format',
  },
  {
    id: 'rust-cloud-rpc-wire', scope: /^src-tauri\/src\//u, pattern: /\bPGRST202\b|\brest\/v1\/rpc\//gu,
    allowed: [`${RUST}cloud_session/http.rs`],
    use: '云端函数的地址与「还没部署」的判断用 cloud_session/http.rs',
  },
  {
    id: 'rust-cache-provenance', scope: /^src-tauri\/src\//u, pattern: /"x-tokenledger-cache-provenance"/gu,
    allowed: [`${RUST}cloud_sync/gateway_cloud.rs`],
    use: '上传缓存来源用 CACHE_PROVENANCE_HEADER，漏了它云端会把「不知道」当成 0',
  },
  {
    // 字段指纹：备份清单、接入结果、恢复结果（ADR-ARCH-496/497）。字段都可缺省，多一份定义漏改时编译与测试都不红。
    id: 'rust-agent-wire-struct', scope: /^src-tauri\/src\//u, code: true, allowed: [`${RUST}gateway/agent_config.rs`],
    pattern: new RegExp(`\\bstruct\\s+\\w+\\s*\\{(?:${[
      ['created_at', 'original_existed', 'restorable_without_force'],
      ['backup_created', 'changed', 'config_path', 'version'],
      ['config_path', 'removed', 'version'],
    ].map((fields) => fields.map((field) => `(?=[^}]*\\b${field}\\s*:)`).join('')).join('|')})`, 'gu'),
    use: '接管 Agent 的返回类型用 gateway/agent_config.rs 的那一份，前端也只认它',
  },
  {
    id: 'ts-react-in-utils', scope: /^src\/utils\/.*\.tsx?$/u, allowed: [],
    pattern: /(?:from\s+|import\(\s*)['"]react(?:-dom|\/jsx-(?:dev-)?runtime)?['"]/gu,
    use: 'src/utils 只放纯逻辑，React hook 住 src/hooks',
  },
  {
    // memo 挡住父组件的重渲染，里面的 t() 就停在旧语言。
    id: 'ts-memo-language', scope: /^src\/.*\.tsx$/u, allowed: [], unless: /\buse(?:Lang|T|LangPreference)\(/u,
    pattern: /(?<![\s\S])(?=[\s\S]*\bmemo\()(?=[\s\S]*\bt\(')/gu,
    use: 'memo 组件调用了 t() 就要自己订阅语言（useLang / useT），否则切换语言后这一块不更新',
  },
  {
    id: 'ts-stats-read', scope: /^src\/(?!devMock).*\.tsx?$/u, pattern: /['"`]get_cached_stats['"`]/gu,
    allowed: ['src/utils/readStats.ts'],
    use: '读统计用 utils/readStats.ts：请求形状、解析与回显核对只在那里',
  },
  {
    id: 'ts-settings-save', scope: /^src\/(?!devMock).*\.tsx?$/u, pattern: /['"`]save_settings['"`]/gu,
    allowed: ['src/hooks/useSettingsEdits.ts'],
    use: '保存设置用 useSettingsEdits：排队、延迟提交与失败回退只在那里',
  },
  {
    id: 'ts-prices-updated', scope: /^src\/(?!devMock).*\.tsx?$/u, pattern: /['"`]prices-updated['"`]/gu,
    allowed: ['src/hooks/usePriceEditor.ts', 'src/components/settings/PriceTableStatusRow.tsx', 'src/components/WidgetView.tsx'],
    use: '价格表更新由 usePriceEditor 与状态行接住，再加一处就会重复读取',
  },
  {
    id: 'ts-own-busy', scope: /^src\/(?:features\/gateway|components\/settings)\//u, pattern: /\bsetBusy\(/gu, code: true, allowed: [],
    use: '忙碌态、防重复点击与报错用 useBusyAction',
  },
  {
    id: 'ts-own-interval', scope: /^src\/(?:features\/gateway|components\/settings)\//u, pattern: /\bsetInterval\(/gu, code: true,
    allowed: ['src/features/gateway/RoutingStage.tsx', 'src/components/settings/QuotaSection.tsx'],
    use: '定时读取用 useVisiblePoll，走表用 useNowTick：窗口看不见时要停',
  },
  {
    id: 'ts-auth-mode', scope: /^src\/.*\.tsx?$/u, pattern: /'key'\s*\|\s*'none'|'none'\s*\|\s*'key'/gu,
    allowed: ['src/features/gateway/types.ts'],
    use: '供应商鉴权方式用 features/gateway/types.ts 的 AuthMode，它与后端逐值对照',
  },
  {
    id: 'ts-modal-keydown', scope: /^src\/.*\.tsx$/u, allowed: [],
    pattern: /\b(?:document|window)\.addEventListener\(\s*'keydown'(?=[\s\S]*\baria-modal="true")|\baria-modal="true"(?=[\s\S]*\b(?:document|window)\.addEventListener\(\s*'keydown')/gu,
    use: '弹窗的 Escape、Tab 环绕与焦点恢复用 useModalDialogFocus 或 ModalDialogShell',
  },
  {
    // 挂件的两处只取「今日 / 本周 / 本月」的短名，没有自定义范围。
    id: 'ts-range-label', scope: /^src\/(?!i18n\/).*\.tsx?$/u, pattern: /'(?:range|rangeName)\.(?:today|week|month|year|all)'/gu,
    allowed: ['src/utils/rangeDisplay.ts', 'src/components/RangeControls.tsx', 'src/utils/widgetConfig.ts', 'src/components/widget/WidgetPreview.tsx'],
    use: '范围名用 utils/rangeDisplay.ts 的 rangeDisplayName / rangeControlLabel',
  },
  {
    // 挂件窗口没有 main，配图脚本只能自己开；另两份要验证带特定参数的首次加载。
    id: 'e2e-own-goto', scope: /^e2e\/.*\.ts$/u, pattern: /\bpage\.goto\(/gu, code: true,
    allowed: ['fixtures', 'guide-screenshots.spec', 'english.spec', 'onboarding.spec'].map((name) => `e2e/${name}.ts`),
    use: '打开页面用 fixtures.ts 的 openPage，它会等主区域渲染完',
  },
  {
    id: 'e2e-page-overflow', scope: /^e2e\/.*\.ts$/u, pattern: /\bdocumentElement\.scrollWidth\b/gu, code: true,
    allowed: ['e2e/fixtures.ts'],
    use: '整页横向溢出用 expectNoHorizontalOverflow',
  },
  {
    // 0 毫秒只是让出一轮事件循环，不算等待。
    id: 'test-real-sleep', scope: /^(?:tests|src)\/.*\.test\.(?:mjs|js|tsx?)$/u, tests: true, code: true, allowed: [],
    pattern: /\bsetTimeout\(\s*\w+\s*,\s*[1-9]/gu,
    use: '等条件用 waitFor，推时间用假时钟：真实等待在满载时会偶发红',
  },
];

const LANGUAGE_OF = /\.(rs|kt|tsx?|mjs|js|css)$/u;
const PLACEMENT_ROOTS = ['src', 'src-tauri/src', 'apps/android/app/src/main', 'tests', 'e2e'];

export function findMisplacedPatterns(
  root = ROOT,
  rules = PLACEMENT_RULES,
  readFile = (file) => fs.readFileSync(file, 'utf8'),
) {
  const files = PLACEMENT_ROOTS.flatMap((relative) => listFiles(root, relative, LANGUAGE_OF));
  const hits = new Map(rules.map((rule) => [rule, []]));
  const isRustTest = rustTestFiles(root, readFile);
  for (const file of files) {
    const language = LANGUAGE_OF.exec(file)[1];
    const isTest = (file.startsWith(RUST) ? isRustTest(file.slice(RUST.length)) : RUST_TEST_FILE.test(file)) || /\.test\.\w+$/u.test(file);
    const applicable = rules.filter((rule) => rule.scope.test(file) && (rule.tests || !isTest));
    if (applicable.length === 0) continue;
    const raw = readFile(path.join(root, file)).replace(/\r\n/gu, '\n');
    const masked = new Map();
    for (const rule of applicable) {
      // 原文都没有，就不必费力去掉注释再找。
      if (raw.search(rule.pattern) < 0) continue;
      const strings = rule.code === true;
      if (!masked.has(strings)) {
        const text = maskSource(raw, language, { strings });
        masked.set(strings, language === 'rs' ? blankRustTests(text, strings ? text : maskSource(raw, language, { strings: true })) : text);
      }
      const text = masked.get(strings);
      if (rule.unless?.test(text)) continue;
      for (const match of text.matchAll(rule.pattern)) {
        hits.get(rule).push({ file, line: text.slice(0, match.index).split('\n').length });
      }
    }
  }
  const drift = [];
  for (const [rule, found] of hits) {
    const outside = found.filter(({ file }) => !rule.allowed.includes(file));
    if (rule.max === undefined) {
      for (const { file, line } of outside) {
        drift.push({ kind: rule.id, signature: `${file}:${line}`, detail: rule.use });
      }
    } else if (outside.length > rule.max) {
      drift.push({ kind: rule.id, signature: `${rule.id}:${outside.length}`, detail: `存量上限 ${rule.max} 处，现在 ${outside.length} 处；${rule.use}。全部位置：${outside.map(({ file, line }) => `${file}:${line}`).join('、')}` });
    } else if (outside.length < rule.max && files.some((file) => rule.scope.test(file))) {
      drift.push({ kind: rule.id, signature: `${rule.id}:${outside.length}`, detail: `存量降到 ${outside.length} 处，请把 PLACEMENT_RULES 里的 max 从 ${rule.max} 改成它` });
    }
    for (const file of rule.allowed) {
      if (found.some((hit) => hit.file === file) || !fs.existsSync(path.join(root, file))) continue;
      drift.push({ kind: rule.id, signature: `${rule.id}:${file}`, detail: '已经不再这样写，请从 allowed 里删掉' });
    }
  }
  return drift;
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
 * 下表每份 fixture 都是**多端共用**的唯一真相（数字格式、显示名、配色槽位、原因码、默认值、云端快照样本）。
 * 这条不变量全靠「每一端都去读那一个文件」成立，而**此前没有任何判据守它**——文件被删、被改名、
 * 或某一端悄悄改成内联副本，都不会立刻红，只会在下一次有人跑那一端的测试时才发现口径已经分叉。
 *
 * 判据核三件事：
 * 1. fixture 文件存在且 `schema` 与目录名一致（目录名是版本号，`schema` 是它自己的声明）；
 * 2. 该 fixture 声明的**每一端**都至少有一个文件真的读它（内联副本会让那一端从这里消失）；
 * 3. 用例不是空的（`cases` / `names` / `slots`——按这份 fixture 自己的字段名）。
 *
 * `consumers` 字段写明「谁该读」。它横跨两端以上的 fixture 必须登记在下表，写到的每一端也都要登记，
 * 否则新加一份共用样本却忘了登记，上面三件事就都不会核。连 `consumers` 也没写、却有两端以上在读的
 * 目录同样要报；某份契约（`docs/contracts/**`）写明归它管的除外——那些样本就是报文本身，加不了字段。
 */
export const GOLDEN_FIXTURES = [
  {
    name: 'token-format-v1',
    file: 'cases.json',
    // 用例字段名：格式化类叫 `cases`，名字表叫 `names`，槽位表叫 `slots`。
    casesKey: 'cases',
    surfaces: ['src', 'src-tauri/src', 'apps/android/app/src', 'extensions/vscode'],
  },
  {
    name: 'estimated-usd-format-v1',
    file: 'cases.json',
    casesKey: 'cases',
    surfaces: ['src', 'src-tauri/src', 'apps/android/app/src', 'extensions/vscode'],
  },
  {
    // 工具显示名：看板与挂件（前端）、静态壁纸（Rust）、安卓 ToolDisplayName.kt。
    name: 'tool-display-names-v1',
    file: 'names.json',
    casesKey: 'names',
    surfaces: ['src', 'src-tauri/src', 'apps/android/app/src'],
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
    // 桌面 types.ts 直接读槽位表，tests/ 核哈希与顺延的结果。
    surfaces: ['src', 'tests', 'src-tauri/src', 'apps/android/app/src'],
  },
  { name: 'quota-display-v1', file: 'cases.json', casesKey: 'cases', surfaces: ['src', 'src-tauri/src', 'apps/android/app/src', 'extensions/vscode'] },
  { name: 'quota-reason-codes-v1', file: 'codes.json', casesKey: 'cloud', surfaces: ['src', 'tests', 'src-tauri/src', 'apps/android/app/src'] },
  { name: 'routing-trace-codes-v1', file: 'codes.json', casesKey: 'codes', surfaces: ['src', 'src-tauri/src'] },
  { name: 'settings-defaults-v1', file: 'defaults.json', casesKey: 'defaults', surfaces: ['src', 'src-tauri/src'] },
  // 发布方写、读取方解析：同一份样本由两端各自核对。
  { name: 'routing-snapshot-v1', file: 'response.json', casesKey: 'response', surfaces: ['src-tauri/src', 'apps/android/app/src'] },
  { name: 'budget-snapshot-v1', file: 'response.json', casesKey: 'response', surfaces: ['src-tauri/src', 'apps/android/app/src'] },
  { name: 'usage-dimension-providers-v1', file: 'names.json', casesKey: 'names', surfaces: ['tests', 'src-tauri/src', 'apps/android/app/src'] },
];

/** 一条 `consumers` 说明（`路径：断言了什么`）属于哪一端。 */
const FIXTURE_SURFACES = [...new Set(GOLDEN_FIXTURES.flatMap(({ surfaces }) => surfaces))];
const FIXTURE_PATH = /\bfixtures(?:\/|['"`]\s*,\s*['"`])([\w.-]+)(?:\/|['"`]\s*,\s*['"`]?)([\w.-]+)?/gu;

/** 每一端真的在读哪些样本：`端 → Set(目录, 目录/文件)`。注释里提到路径不算在读。 */
function fixtureReads(root, readFile) {
  return new Map(FIXTURE_SURFACES.map((surface) => {
    const read = new Set();
    // 契约测试是 .mjs，也要认。
    for (const file of listFiles(root, surface, /\.(ts|tsx|rs|kt|mjs|js)$/u)) {
      const raw = readFile(path.join(root, file));
      if (!raw.includes('fixtures')) continue;
      for (const [, name, entry] of maskSource(raw, file.split('.').pop()).matchAll(FIXTURE_PATH)) {
        read.add(name);
        if (entry) read.add(`${name}/${entry}`);
      }
    }
    return [surface, read];
  }));
}
const consumerSurface = (consumer) => FIXTURE_SURFACES.find((surface) => consumer.startsWith(`${surface}/`));

export function findGoldenFormatFixtureDrift(
  root = ROOT,
  readFile = (file) => fs.readFileSync(file, 'utf8'),
) {
  const drift = [];
  // 与环境变量/持久化文件判据同一条作用域规则：合成夹具（判据自测）通常没有 `fixtures/`，
  // 不该被这条判据牵连。但只要有 `fixtures/` 就照判——违规样本测试靠的就是这个。
  if (!fs.existsSync(path.join(root, 'fixtures'))) return [];
  const reads = fixtureReads(root, readFile);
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
      if (!reads.get(surface).has(`${name}/${file}`)) {
        drift.push({
          kind: 'golden-fixture-surface',
          signature: `golden-fixture:${name}:${surface}`,
          detail: `${surface} 里没有任何文件在读 ${relative}（注释里提到不算）；这一端可能改用了内联副本，跨端口径会分叉`,
        });
      }
    }
  }
  const withConsumers = new Set(GOLDEN_FIXTURES.map(({ name }) => name));
  for (const relative of listFiles(root, 'fixtures', /\.json$/u)) {
    let consumers;
    try {
      consumers = JSON.parse(readFile(path.join(root, relative))).consumers;
    } catch {
      continue; // 登记过的坏文件上面已经报了。
    }
    if (!Array.isArray(consumers)) continue;
    withConsumers.add(relative.split('/')[1]);
    const declared = new Set(consumers.map(consumerSurface).filter(Boolean));
    if (declared.size < 2) continue;
    const row = GOLDEN_FIXTURES.find(({ name, file }) => relative === `fixtures/${name}/${file}`);
    const missing = [...declared].filter((surface) => !row?.surfaces.includes(surface));
    if (missing.length === 0) continue;
    drift.push({
      kind: 'golden-fixture-unregistered',
      signature: `golden-fixture:${relative}`,
      detail: `${relative} 的 consumers 写了 ${missing.join('、')}，但 GOLDEN_FIXTURES 没登记；没登记就没人核那一端还在不在读`,
    });
  }
  const contracts = listFiles(root, 'docs/contracts', /\.md$/u).map((file) => readFile(path.join(root, file))).join('\n');
  for (const { name } of fs.readdirSync(path.join(root, 'fixtures'), { withFileTypes: true }).filter((entry) => entry.isDirectory())) {
    const readers = FIXTURE_SURFACES.filter((surface) => reads.get(surface).has(name));
    if (readers.length < 2 || withConsumers.has(name) || contracts.includes(`fixtures/${name}/`)) continue;
    drift.push({
      kind: 'golden-fixture-undeclared',
      signature: `golden-fixture:${name}`,
      detail: `${readers.join('、')} 都在读 fixtures/${name}，却没写谁该读：给样本加 consumers 并登记进 GOLDEN_FIXTURES；样本就是报文本身的，在它的契约文档里写明目录`,
    });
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
  const files = CONTRACT_REFERENCE_ROOTS.flatMap((relative) => listFiles(root, relative, /\.(rs|ts|tsx|kt|mjs|sql|md|json)$/u));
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
 * `docs/DESIGN.md` 说 db.rs「当前 vN」，这个 N 必须等于 `db.rs` 里最大的 `*_SCHEMA_VERSION`。
 *
 * 「当前 schema 是第几版」是个**能从仓库算出来**的数字，却写在设计文档的模块地图里：加一版迁移就
 * 漂一次，而读文档的人会以为库里还是老版本。本仓库每个迁移都是「一个常量 + 一段 `if user_version <
 * 常量`」，所以「当前版本」就是这些常量的最大值——没有第六处需要维护。
 *
 * 设计文档里找不到「当前 vN」同样报错：匹配不到就跳过，等于改个措辞判据就失效（ADR-ARCH-519）。
 */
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
  if (!claim) {
    return [{
      kind: 'schema-version-missing',
      signature: 'docs/DESIGN.md:schema-version',
      detail: 'DESIGN.md 里找不到「当前 vN」的 schema 版本声明，无法与 db.rs 核对',
    }];
  }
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
 * 门禁是否跑在 PR 主路径上。
 *
 * ADR-ARCH-142/143 的教训：一条门禁如果不在 CI 里跑，就等于不存在——本机能过、CI 不管，
 * 一个 `--no-verify` 或一台没配 hooks 的机器就绕过了。判据自己的测试尤其危险：判据坏掉时
 * 不会让任何产品测试变红，只有它自己的测试能发现。
 *
 * 范围：`package.json` 里调用 `scripts/check-*.mjs`（含 `.test.mjs`）的脚本。要么工作流直接调用，
 * 要么在 `run-checks.mjs` 的清单里、且所在分组被工作流用 `--group` 调用，
 * 要么在脚本索引的「本地专用门禁」区块里写明理由。
 *
 * **注释不算接入**：CI 里真有一条「写法本身由 `npm run check:workflows` 守住」的注释，
 * 而那个步骤当时并不存在。判据只看真正会被跑的命令行。
 */
export function findUnwiredGates(
  root = ROOT,
  readFile = (file) => fs.readFileSync(file, 'utf8'),
  readdir = fs.readdirSync,
  gateList = checks,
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
  const invokedGroups = new Set(
    [...executable.matchAll(/run-checks\.mjs((?:\s+--group\s+[\w-]+)+)/gu)]
      .flatMap((match) => match[1].split('--group').map((group) => group.trim()).filter(Boolean)),
  );
  const listed = new Set(gateList.filter((gate) => invokedGroups.has(gate.group)).flatMap((gate) => gate.args ?? []));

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
    if (documented.has(name) || listed.has(name)) continue;
    const file = (String(command).match(/scripts\/check-[\w.-]+\.mjs/u) || [])[0];
    if (executable.includes(name)) continue;
    if (file && (executable.includes(file) || listed.has(file))) continue;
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
  const devMockLeaks = findDevMockLeaks(root, graph);
  const cycles = findCycles(root, graph);
  const misplacedPatterns = findMisplacedPatterns(root);
  const environmentDrift = findEnvironmentDrift(root);
  const stateFileDrift = findStateFileDrift(root);
  const scriptDrift = findScriptDrift(root);
  const untestedJudges = findUntestedJudges(root);
  const docScriptRefs = findDocScriptRefs(root);
  const adrDrift = findAdrDrift(root);
  const docPathDrift = findDocPathDrift(root);
  const duplicateHeadingDrift = findDuplicateDocHeadings(root);
  const schemaVersionDrift = findSchemaVersionDrift(root);
  const phoneSyncStateDrift = findPhoneSyncStateDrift(root);
  const crossEndUnionDrift = findCrossEndUnionDrift(root);
  const mapModuleDrift = findMapModuleDrift(root);
  const contractDrift = findUnreferencedContracts(root);
  const judgeFixtureDrift = findJudgeWithoutViolationFixture(root);
  const androidStateDrift = findAndroidStateDrift(root);
  const requiredGateDrift = findRequiredGateDrift(root);
  const docScriptDrift = findDocScriptDrift(root);
  const cargoTestDrift = findCargoTestInvocationDrift(root);
  const toolchainDrift = findToolchainDrift(root);
  const androidResourceDrift = findAndroidUnusedResourceDrift(root);
  const androidStringLocaleDrift = findAndroidStringLocaleDrift(root);
  const androidDuplicateKeyDrift = findAndroidDuplicateResourceKeys(root);
  const unmappedQuotaReasonDrift = findUnmappedQuotaReasons(root);
  const unmappedFrontendQuotaReasonDrift = findUnmappedFrontendQuotaReasons(root);
  const commandRegistryDrift = findCommandRegistryDrift(root);
  const rustModuleCycles = findRustModuleCycles(root);
  const rustSubmoduleCycles = findRustSubmoduleCycles(root);
  const androidPackageCycles = findAndroidPackageCycles(root);
  const androidStringPlaceholderDrift = findAndroidStringPlaceholderDrift(root);
  const androidStringLostCharacters = findAndroidStringLostCharacters(root);
  const androidPluralQuantityDrift = findAndroidPluralQuantityDrift(root);
  const deadDesignTokenDrift = findDeadDesignTokenDrift(root);
  const goldenFixtureDrift = findGoldenFormatFixtureDrift(root);
  let migrationDrift = [];
  try {
    migrationDrift = findMigrationNumberDrift(fs.readdirSync(path.join(root, 'supabase', 'migrations')));
  } catch {
    // 没有 migrations 目录（合成夹具）时跳过。
  }
  const layerDocDrift = findLayerDocDrift(root);
  const unwiredGates = findUnwiredGates(root);
  const all = [
    ...misplacedPatterns,
    ...unmappedQuotaReasonDrift,
    ...unmappedFrontendQuotaReasonDrift,
    ...commandRegistryDrift,
    ...rustModuleCycles,
    ...rustSubmoduleCycles,
    ...androidPackageCycles,
    ...layerViolations.map((violation) => ({
      kind: 'layer',
      signature: `${violation.from} -> ${violation.to}`,
      detail: `${violation.fromLayer} 不得依赖 ${violation.toLayer}`,
    })),
    ...devMockLeaks.map((leak) => ({
      kind: 'dev-mock-leak',
      signature: `${leak.from} -> ${leak.to}`,
      detail: '开发 mock 只能在 main.tsx 的 DEV 分支加载',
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
    ...adrDrift,
    ...docPathDrift,
    ...duplicateHeadingDrift,
    ...schemaVersionDrift,
    ...phoneSyncStateDrift,
    ...crossEndUnionDrift,
    ...mapModuleDrift,
    ...contractDrift,
    ...judgeFixtureDrift,
    ...androidStateDrift,
    ...requiredGateDrift,
    ...docScriptDrift,
    ...cargoTestDrift,
    ...toolchainDrift,
    ...androidResourceDrift,
    ...androidStringLocaleDrift,
    ...androidDuplicateKeyDrift,
    ...androidStringPlaceholderDrift,
    ...androidStringLostCharacters,
    ...androidPluralQuantityDrift,
    ...deadDesignTokenDrift,
    ...goldenFixtureDrift,
    ...migrationDrift,
    ...layerDocDrift,
    ...unwiredGates,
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
    // 文案要如实反映核了多少（ADR-ARCH-518）：独立判据加上放置规则。
    const judgeCount = [...new Set(
      [...fs.readFileSync(path.join(ROOT, 'scripts', 'check-architecture.mjs'), 'utf8').matchAll(/export function (find\w+)/gu)].map((match) => match[1]),
    )].length;
    console.log(`架构分层门禁通过：${judgeCount} 条判据与 ${PLACEMENT_RULES.length} 条放置规则全部零违规；${result.graph.size} 个模块、${edges} 条内部依赖，无跨层反向依赖、无依赖环；测试定位 0 处未锚定切片；环境变量、持久化文件、脚本索引、判据测试覆盖与 PR 主路径接入均与代码一致。`);
  } else {
    console.error('架构分层门禁失败：');
    console.error(formatReport(result));
  }
  process.exit(result.violations.length === 0 && result.staleExemptions.length === 0 ? 0 : 1);
}

export { ROOT, pathToFileURL };
