import assert from 'node:assert/strict';
import test from 'node:test';

import {
  applyTestOnlyList, findDuplicatedUtilExports, findUnusedClasses, findUnusedDefaultExports, findUnusedExports,
} from './check-unused-exports.mjs';

// 判据是零容忍：收干净之后，模块的公开面就等于它真正对外提供的东西。
// 这里有测试是因为「判据自己也可能坏」——例如把「自己文件里的引用」算成外部引用，
// 或者漏掉 tests/ 与 e2e/ 这两个真实调用方目录。

test('只在本文件里出现的导出函数被判为多余', () => {
  const unused = findUnusedExports({
    'src/a.ts': 'export function helper() {}\nconst caller = () => helper();\n',
  });
  assert.deepEqual(unused, [{ file: 'src/a.ts', name: 'helper' }]);
});

test('被别的文件 import 的导出函数不算多余', () => {
  const unused = findUnusedExports({
    'src/a.ts': 'export function helper() {}\n',
    'src/b.ts': "import { helper } from './a';\nhelper();\n",
  });
  assert.deepEqual(unused, []);
});

test('本文件里用着、只被测试或 e2e 引用的也算有调用方', () => {
  const unused = findUnusedExports({
    'src/a.ts': 'export const LIMIT = 3;\nexport const over = (n) => n > LIMIT;\n',
    'src/b.ts': "import { over } from './a';\nover(1);\n",
    'tests/frontend-contracts.test.mjs': "import { LIMIT } from '../src/a.ts';\nLIMIT;\n",
    'e2e/flow.spec.ts': "import { LIMIT } from '../src/a.ts';\nLIMIT;\n",
  });
  assert.deepEqual(unused, []);
});

test('产品没用、只被测试引用的不算有调用方，哪个目录都一样', () => {
  const unused = findUnusedExports({
    'src/hooks/useOld.ts': 'export function useOld() {}\nexport function useLive() {}\nexport function parse() {}\nconst value = parse();\n',
    'src/hooks/useOld.test.ts': "import { useOld, useLive, parse } from './useOld';\nparse();\nuseOld();\nuseLive();\n",
    'tests/contracts.test.mjs': "import { useOld } from '../src/hooks/useOld.ts';\nuseOld();\n",
    'src/App.tsx': "import { useLive } from './hooks/useOld';\nuseLive();\n",
    'src/utils/a.ts': 'export const dead = () => 1;\n',
    'src/utils/a.test.ts': "import { dead } from './a';\ndead();\n",
  });
  assert.deepEqual(unused, [
    { file: 'src/hooks/useOld.ts', name: 'useOld', testOnly: true },
    { file: 'src/utils/a.ts', name: 'dead', testOnly: true },
  ]);
});

test('登记过的只放行「只有测试在用」，条目不成立就要求删掉', () => {
  const entry = { file: 'src/a.ts', name: 'dead' };
  assert.deepEqual(applyTestOnlyList([{ ...entry, testOnly: true }], [entry]), { unused: [], stale: [] });
  assert.deepEqual(applyTestOnlyList([entry], [entry]), { unused: [entry], stale: [entry] });
  assert.deepEqual(applyTestOnlyList([], [entry]), { unused: [], stale: [entry] });
});

test('类型与接口不参与判断：它们未被外部引用无害', () => {
  const unused = findUnusedExports({
    'src/a.ts': 'export interface Props { a: string }\nexport type Id = string;\n',
  });
  assert.deepEqual(unused, []);
});

test('测试文件自身不被检查', () => {
  const unused = findUnusedExports({
    'src/a.test.ts': 'export function onlyHere() {}\n',
  });
  assert.deepEqual(unused, []);
});

test('utils 里的导出函数名在别处再导出一份会被报出来', () => {
  const duplicated = findDuplicatedUtilExports({
    'src/utils/errorText.ts': 'export function errorText(cause, fallback) {}',
    'src/features/gateway/api.ts': 'export function errorText(error) {}',
  });
  assert.deepEqual(duplicated, [{
    name: 'errorText',
    canonical: 'src/utils/errorText.ts',
    duplicates: ['src/features/gateway/api.ts'],
  }]);
});

test('只有 utils 里有、或只有别处有，都不算重复', () => {
  assert.deepEqual(findDuplicatedUtilExports({
    'src/utils/a.ts': 'export function shared() {}',
    'src/features/b.ts': 'export function other() {}',
  }), []);
});

test('两处都在 utils 里不算「第二份实现」（同一层内允许拆分）', () => {
  assert.deepEqual(findDuplicatedUtilExports({
    'src/utils/a.ts': 'export function shared() {}',
    'src/utils/b.ts': 'export function shared() {}',
  }), []);
});

test('别的文件碰巧有同名的东西，不算调用方', () => {
  const unused = findUnusedExports({
    'src/a.ts': 'export function matches() {}\n',
    'src/b.ts': 'const matches = 1;\n',
  });
  assert.deepEqual(unused, [{ file: 'src/a.ts', name: 'matches' }]);
});

test('默认导出只有被默认导入或整块动态加载才算有用', () => {
  const component = (name) => `export function ${name}() {}\nexport default ${name};\n`;
  assert.deepEqual(findUnusedDefaultExports({
    'src/Named.tsx': component('Named'),
    'src/Lazy.tsx': component('Lazy'),
    'src/Picked.tsx': component('Picked'),
    'src/Direct.tsx': component('Direct'),
    'src/App.tsx': [
      "import { Named } from './Named';",
      "import Direct from './Direct.tsx';",
      "const Lazy = lazy(() => import('./Lazy'));",
      "const Picked = lazy(() => import('./Picked').then((module) => ({ default: module.Picked })));",
    ].join('\n'),
  }), ['src/Named.tsx', 'src/Picked.tsx']);
});

test('经 export * 转手的导出，调用方照样算数', () => {
  const unused = findUnusedExports({
    'src/contracts/cloud.ts': 'export function used() {}\nexport function idle() {}\n',
    'src/contracts.ts': "export * from './contracts/cloud';\n",
    'src/b.ts': "import { used } from './contracts';\nused();\n",
  });
  assert.deepEqual(unused, [{ file: 'src/contracts/cloud.ts', name: 'idle' }]);
});

test('两个目录里的同名文件各算各的，不互相顶替', () => {
  const sources = {
    'src/a/Card.tsx': 'export function Card() {}\nexport default Card;\n',
    'src/b/Card.tsx': 'export function Card() {}\nexport default Card;\n',
    'src/App.tsx': "import Page, { Card } from './a/Card';\nPage(Card);\n",
  };
  assert.deepEqual(findUnusedExports(sources), [{ file: 'src/b/Card.tsx', name: 'Card' }]);
  assert.deepEqual(findUnusedDefaultExports(sources), ['src/b/Card.tsx']);
});

test('引用了这个文件、又有同名局部变量或注释，仍不算用到', () => {
  const unused = findUnusedExports({
    'src/a.ts': 'export function used() {}\nexport const total = 1;\n',
    'src/b.ts': "import { used } from './a';\n// total 见 a.ts\nconst total = used();\nvoid total;\n",
  });
  assert.deepEqual(unused, [{ file: 'src/a.ts', name: 'total' }]);
});

test('经 index 具名转手、改名转手、先导入再导出，都由最终引用者决定', () => {
  const unused = findUnusedExports({
    'src/ui/Button.ts': 'export function Button() {}\nexport function Icon() {}\nexport function Link() {}\nexport function Menu() {}\n',
    'src/ui/index.ts': "import { Link, Menu } from './Button';\nexport { Button, Icon as Glyph } from './Button';\nexport { Link, Menu };\n",
    'src/App.ts': "import { Glyph, Link } from './ui';\nGlyph(Link);\n",
  });
  assert.deepEqual(unused, [
    { file: 'src/ui/Button.ts', name: 'Button' },
    { file: 'src/ui/Button.ts', name: 'Menu' },
    { file: 'src/ui/index.ts', name: 'Button' },
    { file: 'src/ui/index.ts', name: 'Menu' },
  ]);
});

test('命名空间与动态导入只算真正读到的成员，整个传走按全部用到算', () => {
  const source = 'export function a() {}\nexport function b() {}\n';
  const unused = findUnusedExports({
    'src/ns.ts': source,
    'src/passed.ts': source,
    'src/awaited.ts': source,
    'src/then.ts': source,
    'src/direct.ts': source,
    'src/App.ts': [
      "import * as ns from './ns';",
      "import * as passed from './passed';",
      'ns.a(passed);',
      "const load = async () => { const { a } = await import('./awaited'); a(); (await import('./direct')).a(); };",
      "import('./then').then(({ a }) => a(load));",
    ].join('\n'),
  });
  assert.deepEqual(unused, ['ns', 'awaited', 'then', 'direct'].map((name) => ({ file: `src/${name}.ts`, name: 'b' })));
});

test('没有组件使用的样式类会被报出来，拼接出来的类名放行', () => {
  const unused = findUnusedClasses({
    'src/index.css': '/* .old-note */\n.card, .gone { width: 1.5px; }\n@media (width > 1px) { .chip-warm { color: red; } }',
  }, {
    'src/Card.tsx': 'const view = (tone) => <p className={`card chip-${tone}`} />;',
    'src/Card.test.tsx': "expect(view).toHaveClass('gone');",
  });
  assert.deepEqual(unused, [{ file: 'src/index.css', name: 'gone' }]);
});
