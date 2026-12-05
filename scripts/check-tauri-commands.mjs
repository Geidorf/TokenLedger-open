// `#[tauri::command]` 声明与 `generate_handler!` 注册必须一一对应。
//
// 起因（backlog (D)）：`get_usage_details_for_scope` 带着 `#[tauri::command]`，却不在注册表里。
// 它是从命令函数里抽出来给单测直接调用的（收 `Arc<AppContext>` 而不是 `tauri::State`），属性是
// 从原位置**残留下来**的。`#[tauri::command]` 会展开出 `__cmd__xxx` 胶水，没人用的那份就是纯粹的
// 噪音，而读代码的人会以为它是 IPC 入口——**属性在说谎**。
//
// 现有 `tests/tauri-command-acl.test.mjs` 比对的是 `generate_handler` ↔ `APP_COMMANDS` ↔
// capabilities 三者，没有解析声明本身，所以看不见这种情况。
//
// 两个方向都查：
//   1. 声明了却没注册 → 属性是噪音（或忘了注册）。
//   2. 注册了却没声明 → 编译不过，本不该出现；出现就说明解析或代码有问题。

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

/**
 * 已知的「声明了但没注册」，必须逐条写清理由。
 *
 * 这张表只允许变短：条目一旦被注册（或属性被删掉），`staleExceptions` 会让门禁失败，
 * 逼着人把它删掉。
 */
export const KNOWN_UNREGISTERED = {};

// **只认行首的属性**：文档注释里也会出现 `#[tauri::command]` 这段文字（例如解释「这个函数原本是
// 命令函数」），按纯文本搜索会把注释当成声明，再把注释之后的第一个 `fn` 当成它的函数名——这正
// 是本判据第一版犯过的错，它凭空报了一个不存在的违规。ADR-ARCH-144 的同一条教训：判据的输入
// 必须是「会被执行的东西」，不是「提到它的文本」。
const COMMAND_ATTRIBUTE = /^[ \t]*#\[tauri::command\]/gmu;
const FN_AFTER_ATTRIBUTE = /\bfn\s+(\w+)/u;

/**
 * 扫出所有带 `#[tauri::command]` 的函数名。
 *
 * @param {Record<string, string>} sources 相对路径 → 文件文本
 * @returns {Set<string>}
 */
export function declaredCommands(sources) {
  const declared = new Set();
  for (const source of Object.values(sources)) {
    for (const attribute of source.matchAll(COMMAND_ATTRIBUTE)) {
      // 属性之后可能还跟着别的属性或注释，但 `fn` 一定在最近一次属性块内；限一个窗口足够。
      const window = source.slice(attribute.index, attribute.index + 600);
      const fn = FN_AFTER_ATTRIBUTE.exec(window);
      if (fn) declared.add(fn[1]);
    }
  }
  return declared;
}

/**
 * 扫出 `generate_handler!` 里注册的命令名。
 *
 * 条目形如 `commands::foo`；定义在 `lib.rs` 自己的命令则以裸名出现（如 `focus_main_window`），
 * 所以**不能要求含 `::`**——`generate_handler!` 里的每一项都是一个命令。
 *
 * @param {string} libSource `src-tauri/src/lib.rs` 的文本
 * @returns {Set<string>}
 */
export function registeredCommands(libSource) {
  const body = /generate_handler!\[([\s\S]*?)\]/u.exec(libSource);
  if (!body) throw new Error('lib.rs 里找不到 generate_handler![...]');
  const registered = new Set();
  for (const entry of body[1].split(',')) {
    const trimmed = entry.trim();
    if (!trimmed) continue;
    registered.add(trimmed.split('::').at(-1));
  }
  return registered;
}

/**
 * 比对声明与注册。
 *
 * @returns {{unregistered: string[], undeclared: string[], staleExceptions: string[]}}
 */
export function compareCommands(declared, registered, exceptions = KNOWN_UNREGISTERED) {
  const unregistered = [...declared]
    .filter((name) => !registered.has(name) && !(name in exceptions))
    .sort();
  const undeclared = [...registered].filter((name) => !declared.has(name)).sort();
  const staleExceptions = Object.keys(exceptions)
    .filter((name) => registered.has(name) || !declared.has(name))
    .sort();
  return { unregistered, undeclared, staleExceptions };
}

/**
 * 前端 `invoke` 必须传齐命令的**必填参数**（Rust 侧非 `Option` 的那些）。
 *
 * 现有判据只守「声明 ↔ 注册」，不守「调用点是否传齐」。`get_cached_stats` 有 11 个参数、
 * 前端 5 处调用各传不同子集——必填项（`scope` / `range` / `timezone`）一旦在某处漏传，
 * Tauri 会按缺参拒绝或后端拿到 `None`，而**没有判据会红**。
 *
 * 只核必填项：可选参数（`Option<…>`）本来就该按需省略，各处传不同子集是合理的。
 * 跳过的参数按**类型**认，不按名字：`tauri::State` / `tauri::AppHandle` /
 * `tauri::WebviewWindow` 是 Tauri 注入的上下文，前端不传。第一版按名字白名单
 * （`state`/`window`/`app`）漏了 `app_state` / `app_handle` / `std`，误报 23 处。
 */
// 泛型里可能有逗号，按逗号切分会把类型截断成 std，所以用「类型里出现注入类型」判断，
// 而不是要求类型串以它开头。
const INJECTED_TYPES = /(?:tauri::)?(?:State|AppHandle|WebviewWindow|Window)\b/u;

/**
 * 从 `(` 所在位置起取到配平的 `)`，返回括号内的原文。
 *
 * 参数类型里有嵌套括号（`State<'_, Arc<AppContext>>` 之外还有 `Option<(String, i64)>`），
 * 用 `[^)]*` 会在第一个 `)` 处截断，把后面的参数丢掉、把类型截成半截。
 */
function balancedParams(text, openIndex) {
  let depth = 0;
  for (let index = openIndex; index < text.length; index += 1) {
    const char = text[index];
    if (char === '(') depth += 1;
    else if (char === ')') {
      depth -= 1;
      if (depth === 0) return text.slice(openIndex + 1, index);
    }
  }
  return '';
}

/**
 * 命令名 → 必填参数名（snake_case）。
 *
 * @param {Record<string, string>} sources 相对路径 → Rust 源码
 * @returns {Map<string, string[]>}
 */
export function requiredParams(sources) {
  const required = new Map();
  for (const text of Object.values(sources)) {
    for (const match of text.matchAll(/^[ \t]*#\[tauri::command\][\s\S]{0,300}?pub (?:async )?fn ([a-z_0-9]+)\(/gmu)) {
      const raw = balancedParams(text, match.index + match[0].length - 1);
      const names = [];
      // 前瞻要求参数名后是「空白 + 类型」，否则 std::sync::Arc 里的 std 与冒号会被
      // 当成下一个参数——双冒号是路径分隔符，不是参数名与类型的分隔。
      for (const param of raw.matchAll(/(?:^|,)\s*([a-z_0-9]+)\s*:\s*(.*?)(?=(?:,\s*[a-z_0-9]+\s*:\s)|\s*$)/gu)) {
        const [, name, type] = param;
        if (INJECTED_TYPES.test(type)) continue;
        if (/^\s*Option\b/u.test(type)) continue;
        names.push(name);
      }
      required.set(match[1], names);
    }
  }
  return required;
}
/**
 * 前端每个 `invoke(命令, { … })` 是否传齐了必填参数。
 *
 * @param {Record<string, string>} sources 相对路径 → 前端源码
 * @param {Map<string, string[]>} required 命令名 → 必填参数
 * @returns {Array<{command: string, file: string, missing: string[]}>}
 */
const toSnake = (name) => name.replace(/[A-Z]/gu, (char) => `_${char.toLowerCase()}`);

export function missingInvokeParams(sources, required) {
  const problems = [];
  for (const [file, text] of Object.entries(sources)) {
    for (const match of text.matchAll(/invoke(?:<[^>]*>)?\(\s*['"]([a-z_0-9]+)['"]\s*,\s*\{([\s\S]{0,1200}?)\n\s*\}\)/gu)) {
      const command = match[1];
      const needed = required.get(command);
      if (!needed || needed.length === 0) continue;
      // 简写属性（{ query }）也算传了该参数。
      const keys = new Set([
        ...[...match[2].matchAll(/(?:^|[,{\s])([a-zA-Z_][a-zA-Z0-9_]*)\s*[:,]/gu)].map((entry) => toSnake(entry[1])),
        ...[...match[2].matchAll(/(?:^|[,{\s])([a-zA-Z_][a-zA-Z0-9_]*)\s*(?=[,}])/gu)].map((entry) => toSnake(entry[1])),
      ]);
      const missing = needed.filter((name) => !keys.has(name));
      if (missing.length > 0) problems.push({ command, file, missing });
    }
  }
  return problems;
}
function readRustSources(root) {
  const sources = {};
  const walk = (dir) => {
    for (const entry of fs.readdirSync(path.join(root, dir), { withFileTypes: true })) {
      const relative = `${dir}/${entry.name}`;
      if (entry.isDirectory()) { walk(relative); continue; }
      if (!entry.name.endsWith('.rs')) continue;
      sources[relative] = fs.readFileSync(path.join(root, relative), 'utf8');
    }
  };
  walk('src-tauri/src');
  return sources;
}

function readFrontendSources(root) {
  const sources = {};
  const walk = (dir) => {
    for (const entry of fs.readdirSync(path.join(root, dir), { withFileTypes: true })) {
      const relative = `${dir}/${entry.name}`;
      if (entry.isDirectory()) { walk(relative); continue; }
      if (!/\.(ts|tsx)$/u.test(entry.name) || /\.test\./u.test(entry.name)) continue;
      sources[relative] = fs.readFileSync(path.join(root, relative), 'utf8');
    }
  };
  walk('src');
  return sources;
}

function main() {
  const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
  const { unregistered, undeclared, staleExceptions } = compareCommands(
    declaredCommands(readRustSources(root)),
    registeredCommands(fs.readFileSync(path.join(root, 'src-tauri/src/lib.rs'), 'utf8')),
  );
  const missingParams = missingInvokeParams(readFrontendSources(root), requiredParams(readRustSources(root)));
  if (!unregistered.length && !undeclared.length && !staleExceptions.length && !missingParams.length) {
    console.log('Tauri 命令门禁通过：声明与注册一一对应；前端 invoke 传齐了必填参数。');
    return 0;
  }
  for (const problem of missingParams) {
    console.error(`${problem.command}: ${problem.file} 的 invoke 漏传必填参数 ${problem.missing.join('、')}`);
  }
  for (const name of unregistered) {
    console.error(`${name}: 带 #[tauri::command] 但不在 generate_handler! 里`);
  }
  for (const name of undeclared) {
    console.error(`${name}: 注册在 generate_handler! 里但没有 #[tauri::command] 声明`);
  }
  for (const name of staleExceptions) {
    console.error(`${name}: 已知例外已失效（要么已注册、要么已不再声明），请从 KNOWN_UNREGISTERED 删除`);
  }
  console.error('Tauri 命令门禁失败：声明与注册必须一一对应。');
  return 1;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  process.exitCode = main();
}
