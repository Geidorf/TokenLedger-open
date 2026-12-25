import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';

import { chineseLiterals, compareBaseline, frozenLanguageTables, inlineLocaleTernaries, kotlinChineseLiterals, rustCopyProblems, scanDirectory, scanRustCopy, validateBaseline } from './check-hardcoded-copy.mjs';

// 这个判据是棘轮：基线记录当前每个文件的中文字面量条数，只拦「超过基线」。
// 为什么不是「必须为零」：一次性清零要给 100+ 条文案补英文，不适合与结构治理混在一批；
// 但继续增长必须被拦住。迁移后把基线调低，棘轮就再也退不回去。

// 安卓表面用另一套扫描器：Kotlin 没有 TS 解析器，靠「先剥注释再找字面量」。
test('Kotlin 扫描器：注释里的中文不算，字符串里的算', () => {
  const source = [
    '// 这一整行是注释，里面的中文不算',
    '/** KDoc 里的中文也不算 */',
    'val title = "本月用量"',
    'val english = "Monthly usage"',
    'val inline = "共 " + count + " 条" // 行尾注释',
    'val escaped = "他说 \\"你好\\""',
  ].join(String.fromCharCode(10));
  // 逐条字面量计数：title、inline 的「共 」与「 条」、escaped —— 四条。
  assert.equal(kotlinChineseLiterals(source), 4);
});

test('Kotlin 扫描器：三引号原生串与块注释里的引号不会错配', () => {
  const source = [
    '/* 注释里有一个引号 " 不该配对 */',
    'val raw = """',
    '  多行中文',
    '"""',
    'val plain = "plain text"',
  ].join(String.fromCharCode(10));
  // 只有三引号原生串那一条含中文；块注释里的引号不会把后续内容吞掉。
  assert.equal(kotlinChineseLiterals(source), 1);
});

test('真实仓库的安卓基线完好，且两套基线各自校验前缀与后缀', () => {
  const root = process.cwd();
  const baseline = JSON.parse(fs.readFileSync(path.join(root, 'docs/architecture/android-copy-baseline.json'), 'utf8'));
  assert.deepEqual(validateBaseline(baseline, { prefix: 'apps/android/', extension: /\.kt$/u }), []);
  // 用桌面口径校验安卓基线应当报错——说明前缀/后缀真的参与判定。
  assert.notDeepEqual(validateBaseline(baseline), []);
});

test('只统计含中文的字符串字面量，注释与英文不算', () => {
  const source = [
    'const a = "设置";',
    'const b = "Settings";',
    '// 这是注释，不算',
    '/* 块注释也不算 */',
    'const c = `共 ${n} 条`;',
  ].join('\n');
  assert.deepEqual(chineseLiterals(source, 'x.tsx'), ['设置', '共 ', ' 条']);
});

test('JSX 文本节点里的中文也算', () => {
  const source = 'export const X = () => <p>暂无数据</p>;';
  assert.deepEqual(chineseLiterals(source, 'x.tsx'), ['暂无数据']);
});

test('正则字面量与模板表达式里的代码不算', () => {
  const source = 'const r = /[一-龥]/; const t = `${count}`;';
  assert.deepEqual(chineseLiterals(source, 'x.tsx'), []);
});

test('基线只拦新增：等于基线放行，超过报出，减少记为可收紧', () => {
  const current = { 'src/a.tsx': 2, 'src/b.tsx': 5, 'src/c.tsx': 1 };
  const baseline = { 'src/a.tsx': 2, 'src/b.tsx': 3, 'src/c.tsx': 1, 'src/d.tsx': 4 };
  const { regressions, improvements } = compareBaseline(current, baseline);
  assert.deepEqual(regressions, [{ file: 'src/b.tsx', count: 5, baseline: 3 }]);
  assert.deepEqual(improvements, ['src/d.tsx']);
  // 基线里没有的新文件，任何一条中文都算新增。
  assert.deepEqual(
    compareBaseline({ 'src/new.tsx': 1 }, {}).regressions,
    [{ file: 'src/new.tsx', count: 1, baseline: 0 }],
  );
});

test('目录扫描跳过文案表、测试、开发 mock（含子目录里的）与设计验证页', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'copy-'));
  try {
    fs.mkdirSync(path.join(root, 'src', 'i18n'), { recursive: true });
    fs.mkdirSync(path.join(root, 'src', 'prototypes'), { recursive: true });
    fs.writeFileSync(path.join(root, 'src', 'i18n', 'zh.ts'), 'const a = "设置";\n');
    fs.writeFileSync(path.join(root, 'src', 'prototypes', 'P.tsx'), 'const a = "原型";\n');
    fs.writeFileSync(path.join(root, 'src', 'devMockTauri.ts'), 'const a = "样例";\n');
    fs.writeFileSync(path.join(root, 'src', 'a.test.tsx'), 'const a = "测试";\n');
    fs.writeFileSync(path.join(root, 'src', 'Widget.tsx'), 'const a = "设置";\nconst b = "Settings";\n');
    assert.deepEqual(scanDirectory(root), { 'src/Widget.tsx': 1 });
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('基线键写成数组下标时判为损坏，棘轮不会静默失效', () => {
  // 真出过：`Object.fromEntries(Object.entries(array))` 让键变成 `src/App.tsx,1`、值变成 0..7，
  // 门禁照样通过——因为棘轮只拦「超过基线」，而基线已经被写成了个位数。
  // 两个坏键 + 其中一个条数为 0，共 3 条问题。
  assert.deepEqual(validateBaseline({ 'src/App.tsx,1': 0, 'src/App.tsx,2': 1 }).length, 3);
  assert.deepEqual(validateBaseline({ 'src/a.tsx': 3 }), []);
  assert.deepEqual(validateBaseline({ 'src/a.tsx': 0 }), ['基线里的条数必须是正整数：src/a.tsx = 0']);
  assert.deepEqual(validateBaseline({ 'src/a.tsx': 1.5 }).length, 1);
  assert.deepEqual(validateBaseline(null), ['基线必须是一个对象']);
});

test('仓库当前不超过基线', () => {
  const root = process.cwd();
  const current = scanDirectory(root);
  const baseline = JSON.parse(fs.readFileSync(path.join(root, 'docs/architecture/hardcoded-copy-baseline.json'), 'utf8'));
  assert.deepEqual(compareBaseline(current, baseline).regressions, []);
});

test('模块级表里直接调 t() 会被报出来：语言在加载时就被冻住', () => {
  const source = [
    "import { t } from '../i18n';",
    "const LABELS = { a: t('k.a'), b: t('k.b') };",
    "const LIST = [{ key: 'x', label: t('k.x') }];",
  ].join(String.fromCharCode(10));
  assert.deepEqual(frozenLanguageTables(source).map((hit) => hit.name), ['LABELS', 'LIST']);
});

test('getter、箭头函数与 localized 写法都不算冻结', () => {
  const source = [
    "import { localized, t } from '../i18n';",
    "const TABLE = localized({ a: 'k.a' });",
    "const OBJECTS = [{ key: 'x', get label() { return t('k.x'); } }];",
    "const helper = () => t('k.helper');",
    "const WIDTH = { full: 'All' };",
  ].join(String.fromCharCode(10));
  assert.deepEqual(frozenLanguageTables(source), []);
});

test('自己拼的 en-US / zh-CN 三元组会被找出来', () => {
  const source = "const l = getLang() === 'en' ? 'en-US' : 'zh-CN';";
  assert.equal(inlineLocaleTernaries(source).length, 1);
});

test('排序用的 localeCompare 不报——collation 与界面语言是两件事', () => {
  const source = "items.sort((a, b) => a.name.localeCompare(b.name, 'zh-CN'));";
  assert.deepEqual(inlineLocaleTernaries(source), []);
});

test('Rust 文案必须写成中英两句：只有中文的报出，英文那句里带中文也报出', () => {
  const clean = rustCopyProblems([
    'let a = msg!("找不到 {name}", "{name} was not found");',
    'let b = pick!(\n    "今日",\n    "Today"\n);',
    'const C: Text = Text::new("退出", "Quit");',
    'let d = msg!(r#"叫 "它" 吧"#, r#"call it "it""#, 1);',
    'log::warn!("只写进日志：{error}");',
    'let quote = \'"\'; let e = "plain";',
  ].join('\n'));
  assert.deepEqual(clean, { bare: [], english: [] });
  assert.deepEqual(rustCopyProblems('Err("数据库忙".to_string())').bare, ['"数据库忙"']);
  assert.deepEqual(rustCopyProblems('format!("（{name}）")').bare, ['"（{name}）"']);
  assert.deepEqual(rustCopyProblems('msg!("读取失败：{e}", "Read failed：{e}")').english, ['"Read failed：{e}"']);
  // 参数里的中文也要写成两句。
  assert.deepEqual(rustCopyProblems('msg!("用{}", "Use {}", "这个")').bare, ['"这个"']);
});

test('真实仓库的后端文字都写成了中英两句', () => {
  assert.deepEqual(scanRustCopy(path.resolve(import.meta.dirname, '..')), []);
});
