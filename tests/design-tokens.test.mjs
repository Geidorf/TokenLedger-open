import assert from 'node:assert/strict';
import { readdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import test from 'node:test';
import { compile } from '@tailwindcss/node';
import { parse } from 'postcss';

test('编译后的设计令牌不产生自引用，圆角保留可解析值', async () => {
  const css = await readFile(path.resolve('src/index.css'), 'utf8');
  const compiler = await compile(css, { base: path.resolve('src'), onDependency: () => {} });
  const output = parse(compiler.build(['rounded-md', 'shadow-sm', 'bg-primary', 'text-secondary', 'text-warning', 'p-4']));
  const cycles = [];
  output.walkDecls(/^--/, (declaration) => {
    if (declaration.value.trim() === `var(${declaration.prop})`) cycles.push(declaration.prop);
  });
  assert.deepEqual(cycles, []);
  const mediumRadius = [];
  output.walkDecls('--radius-md', (declaration) => { mediumRadius.push(declaration.value); });
  assert.equal(mediumRadius.at(-1), '8px');
  const warningColors = [];
  output.walkRules('.text-warning', (rule) => {
    rule.walkDecls('color', (declaration) => warningColors.push(declaration.value));
  });
  assert.deepEqual(warningColors, ['var(--color-warning)'], '主题切换必须在运行时解析语义色');
});

// T10.245: source/token assertions belong in the existing Node contract gate.
// These checks do not prove rendered cascade, disabled colors, or pixel contrast.
function apiPrimaryButtonLuminance(hex) {
  const channels = hex.slice(1).match(/.{2}/g).map((value) => {
    const channel = Number.parseInt(value, 16) / 255;
    return channel <= .04045 ? channel / 12.92 : ((channel + .055) / 1.055) ** 2.4;
  });
  return channels[0] * .2126 + channels[1] * .7152 + channels[2] * .0722;
}

for (const theme of ['dark', 'light']) {
  test(`API 主按钮 ${theme} 启用态 token 对比至少 4.5:1`, async () => {
    const tokens = await readFile(path.resolve('src/styles/tokens.css'), 'utf8');
    const selector = theme === 'dark' ? ':root[data-theme="auto"]' : ':root[data-theme="light"]';
    // 锚点缺失时 `indexOf` 返回 -1，`slice(-1)` 只剩一个字符，随后 `token()` 的 `[1]` 会抛错——
    // 那种失败信息读不出原因。这里显式报出「选择器不存在」。
    const start = tokens.indexOf(selector + ' {');
    assert.ok(start >= 0, `tokens.css 缺少选择器：${selector}`);
    const block = tokens.slice(start).split('}')[0];
    const token = (name) => block.match(new RegExp(`${name}:\\s*(#[0-9a-fA-F]{6})`))[1];
    const fill = apiPrimaryButtonLuminance(token('--color-primary-fill'));
    const foreground = apiPrimaryButtonLuminance(token('--color-text-on-primary'));
    assert.ok((Math.max(fill, foreground) + .05) / (Math.min(fill, foreground) + .05) >= 4.5);
  });
}


test('实体嵌套导航独占header一行，长标题不与导航和操作挤在同一行', async () => {
  const css = await readFile(path.resolve('src/index.css'), 'utf8');
  const block = (selector) => {
    const declarations = [];
    parse(css).walkRules((rule) => {
      if (rule.selector === selector) rule.walkDecls((decl) => declarations.push(`${decl.prop}: ${decl.value}`));
    });
    return declarations.join('; ');
  };
  assert.ok(block('.entity-modal-header').includes('flex-wrap: wrap'));
  assert.ok(block('.entity-modal-header').includes('min-width: 0'));
  assert.ok(block('.entity-breadcrumb-nav').includes('flex: 0 0 100%'));
  assert.ok(block('.entity-breadcrumb-nav').includes('min-width: 0'));
  assert.ok(block('.entity-breadcrumb-nav').includes('max-width: 100%'));
  assert.ok(block('.entity-modal-heading').includes('flex: 1 1 20rem'));
  assert.ok(block('.entity-modal-heading > div').includes('min-width: 0'));
  assert.ok(block('.entity-modal-actions').includes('flex: 0 0 auto'));
  // Desktop flex-basis must not become a tall heading in the existing mobile column.
  let mobileReset = false;
  parse(css).walkAtRules('media', (media) => {
    if (media.params !== '(max-width: 860px)') return;
    media.walkRules((rule) => {
      if (rule.selector.includes('.entity-modal-heading') && rule.selector.includes('.entity-breadcrumb-nav')) {
        rule.walkDecls('flex', (decl) => { if (decl.value === '0 1 auto') mobileReset = true; });
      }
    });
  });
  assert.ok(mobileReset);
});

// 浮层次序只有一处：tokens.css 的六个 --z-* 令牌。
const Z_LAYERS = ['raised', 'sticky', 'popover', 'toast', 'modal', 'tooltip'];
const Z_VALUE = new RegExp(`^(?:auto|-[12]|var\\(--z-(?:${Z_LAYERS.join('|')})\\)|calc\\(var\\(--z-(?:${Z_LAYERS.join('|')})\\) [+-] [1-3]\\))$`);

/** 样式表按声明查；脚本与模板里的内联写法、原子类按文本查。返回不合规的写法。 */
function rawLayers(file, source) {
  const found = [];
  if (file.endsWith('.css')) {
    parse(source).walkDecls((decl) => {
      if (/^z-index$/i.test(decl.prop) && !Z_VALUE.test(decl.value.trim())) found.push(`${file}: z-index: ${decl.value}`);
      if (/^--z-/.test(decl.prop) && !file.endsWith('styles/tokens.css')) found.push(`${file}: ${decl.prop}`);
    });
    for (const [, classes] of source.matchAll(/@apply([^;]*);/g)) {
      if (/(?:^|[\s:!-])z-[\d[(]/.test(classes)) found.push(`${file}: @apply${classes}`);
    }
    return found;
  }
  for (const [, value] of source.matchAll(/(?:\bz-index|(?<![\w])['"]?zIndex['"]?)\s*[:=]\s*([^,;}\n]+)/g)) {
    if (!Z_VALUE.test(value.trim().replace(/^['"`]|['"`]$/g, ''))) found.push(`${file}: z-index ${value.trim()}`);
  }
  for (const [match] of source.matchAll(/(?<=['"`\s:!])-?z-(?:\d+|\[[^\]]+\]|\([^)]+\))(?=['"`\s!])/g)) found.push(`${file}: ${match}`);
  return found;
}

test('浮层次序只用六个令牌，且从低到高不相撞', async () => {
  const tokens = await readFile(path.resolve('src/styles/tokens.css'), 'utf8');
  const values = {};
  parse(tokens).walkDecls(/^--z-/, (decl) => {
    assert.equal(values[decl.prop], undefined, `${decl.prop} 只能定义一次`);
    values[decl.prop] = Number(decl.value);
  });
  assert.deepEqual(Object.keys(values), Z_LAYERS.map((name) => `--z-${name}`));
  Object.values(values).reduce((low, high) => {
    // 每层最多上下微调 3，相邻两层因此至少差 7；最低一层只往上加。
    assert.ok(high - low >= 7, `${low} 与 ${high} 太近`);
    return high;
  });

  const files = (await readdir(path.resolve('src'), { recursive: true, withFileTypes: true }))
    .filter((entry) => entry.isFile() && /\.(?:css|tsx?)$/.test(entry.name) && !/\.test\.tsx?$/.test(entry.name))
    .map((entry) => path.join(entry.parentPath, entry.name));
  const found = [];
  for (const file of files) found.push(...rawLayers(path.relative(process.cwd(), file).replaceAll('\\', '/'), await readFile(file, 'utf8')));
  assert.deepEqual(found, [], '用 tokens.css 的 --z-* 令牌');
});

test('层级门禁拦得住各种直接写数字的写法', () => {
  for (const css of ['.a { z-index: 5; }', '.a { z-index: 999 !important; }', '.a { Z-INDEX: 5; }', '.a { z-index: calc(var(--z-modal) + 40); }', '.a { z-index: var(--mine); }', '.a { --z-mine: 7; }', '.a { @apply z-50; }']) {
    assert.equal(rawLayers('a.css', css).length, 1, css);
  }
  for (const code of ['<i style={{ zIndex: 5 }} />', "node.style.zIndex = '99'", '<i className="flex z-50" />', '<i className="md:z-[60]" />', 'const css = `.a { z-index: 3; }`;']) {
    assert.equal(rawLayers('a.tsx', code).length, 1, code);
  }
  assert.deepEqual(rawLayers('a.css', '.a { z-index: calc(var(--z-modal) + 2); } .b::before { z-index: -1; }'), []);
  assert.deepEqual(rawLayers('a.tsx', "<i style={{ zIndex: 'var(--z-popover)' }} />"), []);
});
