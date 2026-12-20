import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';

import {
  compareCommands,
  declaredCommands,
  KNOWN_UNREGISTERED,
  registeredCommands,
  requiredParams,
  missingInvokeParams,
} from './check-tauri-commands.mjs';

// 判据的起因：一个函数带着 `#[tauri::command]` 却不在 `generate_handler!` 里，属性在说谎。
// 这些用例钉住两件事：解析要认得两种注册写法（`module::name` 与裸名），比对要两个方向都查。

const lib = (entries) => `tauri::generate_handler![\n${entries}\n]`;

test('声明扫描认得 #[tauri::command] 后面的函数名', () => {
  const declared = declaredCommands({
    'src-tauri/src/commands/mod.rs': [
      '#[tauri::command]',
      'pub async fn get_settings(state: tauri::State<\'_, Arc<AppContext>>) {}',
      '',
      '#[cfg(test)]',
      '#[tauri::command]',
      'fn helper() {}',
    ].join('\n'),
  });
  assert.deepEqual([...declared].sort(), ['get_settings', 'helper']);
});

test('注册扫描认得 module::name 与裸名两种写法', () => {
  const registered = registeredCommands(lib([
    'commands::get_settings,',
    'commands::example_tool::example_run,',
    'focus_main_window,',
  ].join('\n')));
  assert.deepEqual([...registered].sort(), ['example_run', 'focus_main_window', 'get_settings']);
});

test('声明了但没注册要报；注册了但没声明也要报', () => {
  const result = compareCommands(
    new Set(['registered_ok', 'orphan']),
    new Set(['registered_ok', 'ghost']),
    {},
  );
  assert.deepEqual(result.unregistered, ['orphan']);
  assert.deepEqual(result.undeclared, ['ghost']);
  assert.deepEqual(result.staleExceptions, []);
});

test('文档注释里提到 #[tauri::command] 不算声明', () => {
  // 第一版按纯文本搜索，把注释里的这段文字当成声明，再把注释之后的第一个 fn 当成它的函数名，
  // 凭空报了一个不存在的违规。属性只认行首。
  const declared = declaredCommands({
    'src-tauri/src/commands/mod.rs': [
      '/// 这个函数原本是 `#[tauri::command]` 函数，抽出来给单测调用。',
      'async fn helper(app: Arc<AppContext>) {}',
      '',
      '#[tauri::command]',
      'pub async fn real_command() {}',
    ].join(String.fromCharCode(10)),
  });
  assert.deepEqual([...declared], ['real_command']);
});

test('已知例外放行，但例外一旦失效（已注册或不再声明）要报出来', () => {
  const declared = new Set(['exempted', 'fine']);
  const registered = new Set(['fine', 'later_registered']);
  const result = compareCommands(declared, registered, {
    exempted: '还没删属性',
    later_registered: '已经注册了，例外该删了',
    gone: '函数都没了，例外该删了',
  });
  assert.deepEqual(result.unregistered, []);
  assert.deepEqual(result.staleExceptions, ['gone', 'later_registered']);
});

test('真实仓库的声明与注册一一对应（已知例外除外）', async () => {
  const fs = await import('node:fs');
  const path = await import('node:path');
  const root = process.cwd();
  const sources = {};
  const walk = (dir) => {
    for (const entry of fs.readdirSync(path.join(root, dir), { withFileTypes: true })) {
      const relative = `${dir}/${entry.name}`;
      if (entry.isDirectory()) { walk(relative); continue; }
      if (entry.name.endsWith('.rs')) sources[relative] = fs.readFileSync(path.join(root, relative), 'utf8');
    }
  };
  walk('src-tauri/src');
  const result = compareCommands(
    declaredCommands(sources),
    registeredCommands(fs.readFileSync(path.join(root, 'src-tauri/src/lib.rs'), 'utf8')),
  );
  assert.deepEqual(result.unregistered, []);
  assert.deepEqual(result.undeclared, []);
  assert.deepEqual(result.staleExceptions, []);
  // 例外表已清空：这条轴现在是零容忍。
  assert.deepEqual(Object.keys(KNOWN_UNREGISTERED), []);
});

test('必填参数解析：注入类型与 Option 都跳过，泛型逗号不误切', () => {
  const nl = String.fromCharCode(10);
  const sources = {
    'src-tauri/src/commands/mod.rs': [
      '#[tauri::command]',
      'pub async fn get_cached_stats(',
      "    state: tauri::State<'_, Arc<AppContext>>,",
      '    scope: String,',
      '    range: String,',
      '    device_filter: Option<String>,',
      '    timezone: String,',
      '    machines: Option<Vec<String>>,',
      ') -> Result<Value, String> {',
    ].join(nl),
    'src-tauri/src/budget.rs': [
      '#[tauri::command]',
      'pub async fn set_budget_settings(',
      "    app_state: tauri::State<'_, std::sync::Arc<crate::app_paths::AppContext>>,",
      '    app_handle: tauri::AppHandle,',
      '    settings: BudgetSettings,',
      ') -> Result<BudgetSettings, String> {',
    ].join(nl),
  };
  const required = requiredParams(sources);
  assert.deepEqual(required.get('get_cached_stats'), ['scope', 'range', 'timezone']);
  assert.deepEqual(required.get('set_budget_settings'), ['settings']);
});

test('invoke 漏传必填参数要报出来；简写属性与可选参数不算漏', () => {
  const nl = String.fromCharCode(10);
  const required = new Map([['get_cached_stats', ['scope', 'range', 'timezone']]]);
  const sources = {
    'src/hooks/useStats.ts': [
      'const r = await invoke<unknown>(\'get_cached_stats\', {',
      '  scope: dataScope,',
      '  range,',
      '  timezone: canonicalQuery.timezone,',
      '  start: canonicalQuery.start ?? null,',
      '});',
    ].join(nl),
    'src/components/WidgetView.tsx': [
      'const r = await invoke<unknown>(\'get_cached_stats\', {',
      '  scope: \'local\',',
      '  range: nextRange,',
      '  tokenMode: \'effective\',',
      '});',
    ].join(nl),
  };
  const problems = missingInvokeParams(sources, required);
  assert.equal(problems.length, 1);
  assert.equal(problems[0].file, 'src/components/WidgetView.tsx');
  assert.deepEqual(problems[0].missing, ['timezone']);
});

test('真实仓库的前端 invoke 都传齐了必填参数', () => {
  const root = process.cwd();
  const rust = {};
  const walk = (dir) => {
    for (const entry of fs.readdirSync(path.join(root, dir), { withFileTypes: true })) {
      const relative = dir + "/" + entry.name;
      if (entry.isDirectory()) { walk(relative); continue; }
      if (!entry.name.endsWith('.rs')) continue;
      rust[relative] = fs.readFileSync(path.join(root, relative), 'utf8');
    }
  };
  walk('src-tauri/src');
  const frontend = {};
  const walkFrontend = (dir) => {
    for (const entry of fs.readdirSync(path.join(root, dir), { withFileTypes: true })) {
      const relative = dir + "/" + entry.name;
      if (entry.isDirectory()) { walkFrontend(relative); continue; }
      if (!/\.(ts|tsx)$/u.test(entry.name) || /\.test\./u.test(entry.name)) continue;
      frontend[relative] = fs.readFileSync(path.join(root, relative), 'utf8');
    }
  };
  walkFrontend('src');
  assert.deepEqual(missingInvokeParams(frontend, requiredParams(rust)), []);
});
