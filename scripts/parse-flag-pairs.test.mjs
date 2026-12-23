import assert from 'node:assert/strict';
import test from 'node:test';
import { parseFlagPairs } from './parse-flag-pairs.mjs';

test('成对读取，缺值、不带 -- 与重复的参数一律拒绝', () => {
  assert.deepEqual([...parseFlagPairs(['--a', '1', '--b', '--c'])], [['a', '1'], ['b', '--c']]);
  for (const args of [['--a'], ['a', '1'], ['--a', '1', '--a', '2']]) assert.throws(() => parseFlagPairs(args), /invalid argument/u);
});
