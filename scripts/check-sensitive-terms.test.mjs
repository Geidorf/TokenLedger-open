import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import test from 'node:test';

import { TERM_DIGESTS, containsSensitiveTerm, diffRange, normalizeSensitiveLine, patchPath, ratchetViolations, redact, sensitiveRuns, validateBaseline } from './check-sensitive-terms.mjs';

// 名单本身不能以明文出现在仓库里，所以用一个无关的替身词验证匹配规则。
const word = 'zebrafish';
const digests = new Set([createHash('sha256').update(word).digest('hex')]);
const lengths = [word.length];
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

test('ratchet reports new or increased mentions', () => {
  const counts = new Map([['a.md', 3], ['c.md', 2]]);
  const baseline = { 'a.md': 3 };
  // a.md 与基线持平不报；c.md 不在基线里（从 0 变成 2）要报。
  assert.deepEqual(ratchetViolations(counts, baseline), ['c.md：0 → 2']);
});

test('ratchet also reports decreases so the baseline gets tightened', () => {
  const counts = new Map([['a.md', 1]]);
  // 只拦「变多」时，清理存量后基线不会跟着降——下次加回同样数量也不会红，
  // 棘轮就失去持续约束力（ADR-ARCH-513）。
  assert.deepEqual(ratchetViolations(counts, { 'a.md': 5 }), [
    'a.md：存量从 5 降到 1，请把基线收紧到 1（否则下次加回同样数量不会红，棘轮就失去约束力）',
  ]);
});

test('baseline with a malformed key or count fails instead of silently passing', () => {
  // 一次手误把基线的键写成 Object.entries(array) 的产物（`a.md,1`）、值变成 0..7，
  // 棘轮只拦「超过基线」于是照样通过——基线坏了比不装还危险。
  const broken = { 'a.md,1': 3, 'b.md': 0, 'c.md': 1.5, 'd.md': 2 };
  assert.deepEqual(validateBaseline(broken), [
    '基线里的键不像文件路径（疑似 Object.entries 的产物）：a.md,1',
    '基线里的条数必须是正整数：b.md = 0',
    '基线里的条数必须是正整数：c.md = 1.5',
  ]);
  // 合法基线不报。
  assert.deepEqual(validateBaseline({ 'a.md': 1 }), []);
  assert.deepEqual(validateBaseline(null), ['基线必须是一个对象']);
  assert.deepEqual(validateBaseline([]), ['基线必须是一个对象']);
});

test('ratchet reports an increase with both numbers so the diff is self-explaining', () => {
  const counts = new Map([['a.md', 4]]);
  assert.deepEqual(ratchetViolations(counts, { 'a.md': 3 }), ['a.md：3 → 4']);
});
