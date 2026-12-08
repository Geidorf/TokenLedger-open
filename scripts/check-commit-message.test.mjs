// `check-commit-message.mjs` 的判据测试。
//
// 这条判据守的是「所有提交主题（含 squash 后的 PR 标题）必须含中文」——它在 CI 里拦住英文提交，
// 但此前没有任何测试：改坏一次（例如把正则换成 `[\u4e00-\u9fff]` 之外的写法、或把 trim 去掉）
// 只会表现为「不再拦」，而不会有人发现。

import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import test from 'node:test';

import { validateCommitSubject } from './check-commit-message.mjs';

const script = path.resolve('scripts/check-commit-message.mjs');

function runCli(args) {
  return spawnSync(process.execPath, [script, ...args], { encoding: 'utf8', shell: false });
}

function temporaryFile(name, content) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tokenledger-commit-'));
  const file = path.join(dir, name);
  fs.writeFileSync(file, content);
  return { file, cleanup: () => fs.rmSync(dir, { recursive: true, force: true }) };
}

test('空主题与空白主题都不合法', () => {
  assert.equal(validateCommitSubject('').valid, false);
  assert.equal(validateCommitSubject('   ').valid, false);
  assert.equal(validateCommitSubject(undefined).valid, false);
});

test('纯英文主题不合法，且错误信息里带上原主题方便定位', () => {
  const result = validateCommitSubject('fix: align settings gateway');
  assert.equal(result.valid, false);
  assert.match(result.error, /必须包含中文/);
  assert.match(result.error, /fix: align settings gateway/);
});

test('只要出现一个汉字就算通过（技术名与路径可以保留原文）', () => {
  assert.equal(validateCommitSubject('统计：增加上一周期曲线（REQ-COMP-01）').valid, true);
  assert.equal(validateCommitSubject('fix: 修正 WebDAV 导入').valid, true);
  assert.equal(validateCommitSubject('工程：bump version to 2.0.0').valid, true);
});

test('首尾空白会被裁掉后再判断', () => {
  assert.equal(validateCommitSubject('   修复：空白   ').valid, true);
  assert.equal(validateCommitSubject('\n\t修复：换行\n').valid, true);
});

test('--file 只看第一条非注释行（真实提交消息的格式）', () => {
  const { file, cleanup } = temporaryFile('COMMIT_EDITMSG', [
    '# Please enter the commit message for your changes.',
    '',
    '架构：把测试夹具收成一份',
    '',
    '正文可以写英文 fix、PR 编号与路径。',
  ].join('\n'));
  try {
    assert.equal(runCli(['--file', file]).status, 0);
  } finally {
    cleanup();
  }
});

test('--file 在首行是英文时失败，即使正文里有中文', () => {
  const { file, cleanup } = temporaryFile('COMMIT_EDITMSG', [
    'refactor: move fixtures',
    '',
    '正文：这一行是中文，但它不是主题。',
  ].join('\n'));
  try {
    const result = runCli(['--file', file]);
    assert.equal(result.status, 1);
    assert.match(result.stderr, /必须包含中文/);
  } finally {
    cleanup();
  }
});

test('--subject 复用于 PR 标题（squash 后即为主分支提交主题）', () => {
  assert.equal(runCli(['--subject', '统计：补齐口径测试']).status, 0);
  const rejected = runCli(['--subject', 'Add settings gateway alignment']);
  assert.equal(rejected.status, 1);
  assert.match(rejected.stderr, /提交日志检查失败/);
});

test('缺少模式或模式不认识时给出用法并失败', () => {
  for (const args of [[], ['--subject'], ['--unknown', 'x']]) {
    const result = runCli(args);
    assert.equal(result.status, 1, `参数 ${JSON.stringify(args)} 应当失败`);
    assert.match(result.stderr, /用法/);
  }
});
