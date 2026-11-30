import assert from 'node:assert/strict';
import test from 'node:test';

import {
  compareCommands,
  declaredCommands,
  KNOWN_UNREGISTERED,
  registeredCommands,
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
    'commands::magpie_import::magpie_import_run,',
    'focus_main_window,',
  ].join('\n')));
  assert.deepEqual([...registered].sort(), ['focus_main_window', 'get_settings', 'magpie_import_run']);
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
