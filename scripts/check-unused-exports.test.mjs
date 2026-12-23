import assert from 'node:assert/strict';
import test from 'node:test';

import {
  findDuplicatedUtilExports, findUnusedClasses, findUnusedDefaultExports, findUnusedExports,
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

test('只被测试或 e2e 引用也算有调用方', () => {
  const unused = findUnusedExports({
    'src/a.ts': 'export const LIMIT = 3;\n',
    'tests/frontend-contracts.test.mjs': "import { LIMIT } from '../src/a.ts';\nLIMIT;\n",
    'e2e/flow.spec.ts': "import { LIMIT } from '../src/a.ts';\nLIMIT;\n",
  });
  assert.deepEqual(unused, []);
});

test('Hook 只被测试引用不算有调用方', () => {
  const unused = findUnusedExports({
    'src/hooks/useOld.ts': 'export function useOld() {}\nexport function useLive() {}\nexport function parse() {}\nconst value = parse();\n',
    'src/hooks/useOld.test.ts': "import { useOld, useLive, parse } from './useOld';\nparse();\nuseOld();\nuseLive();\n",
    'tests/contracts.test.mjs': "import { useOld } from '../src/hooks/useOld.ts';\nuseOld();\n",
    'src/App.tsx': "import { useLive } from './hooks/useOld';\nuseLive();\n",
  });
  assert.deepEqual(unused, [{ file: 'src/hooks/useOld.ts', name: 'useOld' }]);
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

test('没有组件使用的样式类会被报出来，拼接出来的类名放行', () => {
  const unused = findUnusedClasses({
    'src/index.css': '/* .old-note */\n.card, .gone { width: 1.5px; }\n@media (width > 1px) { .chip-warm { color: red; } }',
  }, {
    'src/Card.tsx': 'const view = (tone) => <p className={`card chip-${tone}`} />;',
    'src/Card.test.tsx': "expect(view).toHaveClass('gone');",
  });
  assert.deepEqual(unused, [{ file: 'src/index.css', name: 'gone' }]);
});
