import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

import { TERM_DIGESTS, containsSensitiveTerm, countTree, diffRange, normalizeSensitiveLine, patchPath, ratchetViolations, redact, sensitiveRuns, validateBaseline } from './check-sensitive-terms.mjs';

// 名单本身不能以明文出现在仓库里，所以用一个无关的替身词验证匹配规则。
const word = 'zebrafish';
const digests = new Set([createHash('sha256').update(word).digest('hex')]);
const lengths = [word.length];
const script = fileURLToPath(new URL('./check-sensitive-terms.mjs', import.meta.url));
const hit = (text) => containsSensitiveTerm(text, digests, lengths);

test('the term list holds only lowercase sha256 digests', () => {
  assert.ok(TERM_DIGESTS.length > 0);
  for (const term of TERM_DIGESTS) {
    assert.match(term.sha256, /^[0-9a-f]{64}$/u);
    assert.ok(Number.isInteger(term.length) && term.length > 0);
  }
});

test('matches the term however it is joined or cased', () => {
  for (const text of [
    'zebrafish',
    'ZebraFish import',
    'ZebrafishImportCard.tsx',
    'commands::zebrafish_import',
    'docs/contracts/zebrafish-sync-v1.md',
    '从zebrafish导入',
    'ZEBRAFISH',
  ]) {
    assert.equal(hit(text), true, text);
  }
});

test('leaves unrelated text alone', () => {
  for (const text of ['zebra fish', 'zebrafis', '斑马鱼', '', undefined]) {
    assert.equal(hit(text), false, String(text));
  }
});

test('diffs from the merge base, so a branch behind main is not blamed for main', () => {
  assert.equal(diffRange('origin/main..abc123'), 'origin/main...abc123');
  assert.equal(diffRange('origin/main...abc123'), 'origin/main...abc123');
});

test('treats indentation-only moves as the same existing line', () => {
  assert.equal(normalizeSensitiveLine('    const label = "zebrafish";'), 'const label = "zebrafish";');
  assert.equal(normalizeSensitiveLine('const label = "zebrafish";'), 'const label = "zebrafish";');
});

test('collects only the runs that hit the term list', () => {
  assert.deepEqual(sensitiveRuns('use zebrafish_import and plain text', digests, lengths), ['zebrafish']);
  assert.deepEqual(sensitiveRuns('plain text', digests, lengths), []);
});

test('reads the new path from a patch header, quoted or not', () => {
  assert.equal(patchPath('b/docs/a.md'), 'docs/a.md');
  assert.equal(patchPath('b/文档/说明.md'), '文档/说明.md');
  assert.equal(patchPath('"b/docs/a\\tb.md"'), 'docs/a\\tb.md');
  assert.equal(patchPath('/dev/null'), null);
});

test('redacts the term out of reported paths', () => {
  assert.equal(
    redact('src/ZebrafishImportCard.tsx:12', digests, lengths),
    'src/***.tsx:12',
  );
  assert.equal(redact('docs/plain.md:3', digests, lengths), 'docs/plain.md:3');
});

test('moving mentions between files leaves the ratchet green', () => {
  const baseline = { total: 5 };
  assert.deepEqual(ratchetViolations(new Map([['a.md', 3], ['b.md', 2]]), baseline), []);
  assert.deepEqual(ratchetViolations(new Map([['new/a.md', 1], ['c.md', 4]]), baseline), []);
});

test('an added mention fails, points to --range and lists the files with most hits', () => {
  const [summary, files, ...rest] = ratchetViolations(new Map([['a.md', 1], ['b.md', 5]]), { total: 5 });
  assert.match(summary, /总数从 5 升到 6，多了 1 处/u);
  assert.match(summary, /--range origin\/main\.\.HEAD/u);
  assert.equal(files, '命中最多的文件：b.md（5）、a.md（1）');
  assert.deepEqual(rest, []);
});

test('a removed mention asks for a tighter baseline', () => {
  // 只拦「变多」时，清理后再加回同样数量不会红（ADR-ARCH-513）。
  const [message, ...rest] = ratchetViolations(new Map([['a.md', 1]]), { total: 5 });
  assert.match(message, /存量从 5 降到 1.*total 改成 1/u);
  assert.deepEqual(rest, []);
});

test('a malformed baseline fails instead of silently passing', () => {
  assert.deepEqual(validateBaseline({ total: 1 }), []);
  assert.deepEqual(validateBaseline({ total: 0 }), []);
  for (const broken of [null, [], {}, { total: -1 }, { total: 1.5 }, { total: '3' }, { 'a.md': 3 }, { total: 3, 'a.md': 3 }]) {
    assert.equal(validateBaseline(broken).length, 1, JSON.stringify(broken));
    assert.equal(ratchetViolations(new Map(), broken).length, 1, JSON.stringify(broken));
  }
});

/** 名单词不能写进测试，所以从仓库现有存量里现取一个；存量清零后返回 undefined。 */
function existingMention() {
  for (const file of countTree().keys()) {
    const [run] = [...sensitiveRuns(file), ...sensitiveRuns(fs.readFileSync(file, 'utf8'))];
    if (run) return run;
  }
  return undefined;
}

test('in a real repository a move passes, an addition fails and a removal asks to tighten', (t) => {
  const mention = existingMention();
  if (!mention) return t.skip('仓库里已经没有存量可以借来做样本');
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'sensitive-ratchet-'));
  const git = (...args) => {
    const result = spawnSync('git', args, { cwd: root, encoding: 'utf8' });
    assert.equal(result.status, 0, result.stderr);
  };
  const write = (name, text) => fs.writeFileSync(path.join(root, name), text);
  const ratchet = () => spawnSync(process.execPath, [script, '--tree-ratchet', 'baseline.json'], { cwd: root, encoding: 'utf8' });
  try {
    git('init', '-q');
    write('a.txt', `${mention}\n${mention}\n`);
    write('baseline.json', JSON.stringify({ total: 2 }));
    git('add', 'a.txt', 'baseline.json');
    assert.equal(ratchet().status, 0);

    git('mv', 'a.txt', 'b.txt');
    assert.equal(ratchet().status, 0, '搬文件不该要求改基线');

    write('b.txt', `${mention}\n${mention}\n${mention}\n`);
    const added = ratchet();
    assert.equal(added.status, 1);
    assert.match(added.stderr, /总数从 2 升到 3/u);
    assert.ok(!added.stderr.toLowerCase().includes(mention), '日志不得回显命中的词');

    write('b.txt', `${mention}\n`);
    const removed = ratchet();
    assert.equal(removed.status, 1);
    assert.match(removed.stderr, /存量从 2 降到 1/u);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
  return undefined;
});
