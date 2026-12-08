import assert from 'node:assert/strict';
import test from 'node:test';

import { ALLOWED_FILE, inlineEffectiveTokenSums, scanInlineEffectiveTokenSums } from './check-effective-tokens.mjs';

// 有效 Token = 输入 + 输出 是本项目的口径铁律，但它被写过六份。这条判据把「只能有一份」
// 变成可执行约束：加法只允许出现在 src/types.ts。

test('内联的「输入 + 输出」会被找出来', () => {
  const source = [
    'const a = item.inputTokens + item.outputTokens;',
    'const b = tool.input + tool.output;',
  ].join('\n');
  assert.deepEqual(inlineEffectiveTokenSums(source).map((hit) => hit.line), [1, 2]);
});

test('顺序反过来也认', () => {
  assert.equal(inlineEffectiveTokenSums('const a = row.output + row.input;').length, 1);
});

test('混了缓存或其它字段的加法不算', () => {
  const source = [
    'const a = cachedTokens + inputTokens;',
    'const b = inputTokens + requests;',
    'const c = a + b;',
  ].join('\n');
  assert.deepEqual(inlineEffectiveTokenSums(source), []);
});

test('只有一侧是字段访问时不算', () => {
  assert.deepEqual(inlineEffectiveTokenSums('const a = 1 + row.inputTokens;'), []);
});

test('真实仓库里加法只出现在 types.ts', () => {
  const violations = scanInlineEffectiveTokenSums(process.cwd());
  assert.deepEqual(violations.map((hit) => hit.file), []);
  assert.equal(ALLOWED_FILE, 'src/types.ts');
});
