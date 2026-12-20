import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';

import { changedTrackedFiles, fingerprint } from './tracked-files.mjs';

/**
 * 这份助手守的是「门禁跑完后受跟踪文件没被改动」，两个门禁脚本（`run-checks` 与
 * `run-release-checks`）共用它。判据有两件事容易漏：文件被**删除**也算改动，
 * 以及内容相同但权限模式不同也算改动。
 */
test('新增、删除、内容变化都算改动', () => {
  const before = new Map([
    ['a.txt', '1:file:aaa'],
    ['b.txt', '1:file:bbb'],
  ]);
  const after = new Map([
    ['a.txt', '1:file:aaa'],
    ['c.txt', '1:file:ccc'],
  ]);
  assert.deepEqual(changedTrackedFiles(before, after), ['b.txt', 'c.txt']);
});

test('快照相同则没有改动', () => {
  const snapshot = new Map([['a.txt', '1:file:aaa']]);
  assert.deepEqual(changedTrackedFiles(snapshot, new Map(snapshot)), []);
});

test('指纹随内容与权限模式变化', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tl-tracked-'));
  const file = path.join(dir, 'sample.txt');
  fs.writeFileSync(file, 'one');
  const first = fingerprint(dir, 'sample.txt');
  assert.match(first, /^[0-7]+:file:[0-9a-f]{64}$/);

  fs.writeFileSync(file, 'two');
  const second = fingerprint(dir, 'sample.txt');
  assert.notEqual(second, first, '内容变化必须改变指纹');

  // Windows 上 chmod 不改权限位（写出来永远是 666），这一半只在类 Unix 平台验证。
  if (process.platform !== 'win32') {
    fs.chmodSync(file, 0o600);
    const third = fingerprint(dir, 'sample.txt');
    assert.notEqual(third, second, '权限模式变化必须改变指纹');
    assert.match(third, /^600:file:/);
  }
});

test('不存在的路径记 missing，不会是空串或被当成未变化', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tl-tracked-'));
  assert.equal(fingerprint(dir, 'gone.txt'), 'missing');
});

test('符号链接按其目标路径记录，不读取链接目标的文件内容', { skip: process.platform === 'win32' }, () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tl-tracked-'));
  fs.writeFileSync(path.join(dir, 'target.txt'), 'payload');
  fs.symlinkSync('target.txt', path.join(dir, 'link.txt'));
  const value = fingerprint(dir, 'link.txt');
  assert.match(value, /:link:/);
  // 链接文本相同 → 指纹相同，即使目标文件内容变化。
  fs.writeFileSync(path.join(dir, 'target.txt'), 'changed');
  assert.equal(fingerprint(dir, 'link.txt'), value);
});
